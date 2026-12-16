// hosted.ts against plan 2's routes (hosted/API.md): every method sends
// exactly the documented method, path, headers and body, and unwraps the
// documented response key.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CurationError } from '../src/api/backend';
import {
  ANSWER_TIMEOUT_MS, adminCreateProject, adminListProjects, adminSyncProject, canFor, createHostedBackend, createHostedClient,
  type HostedProject, type Me,
} from '../src/api/hosted';
import type { Action, Decision, DecisionDraft } from '../src/api/types';
import { ACCESS_TOKEN_KEY } from '../src/snapgate';

const ME: Me = { user: { id: 1, name: 'Ann', email: 'a@x' }, site_role: null, memberships: { onga: 'curator' } };
const PROJECT: HostedProject = { slug: 'onga', name: 'ONGA proj', role: 'curator', commit: 'abc', schema_fingerprint: 'fp', synced_at: null };
const BASE = '/api/v1/projects/onga';

interface Call { method: string; path: string; headers: Headers; body: unknown }

function setup(responses: Record<string, { status?: number; body?: unknown }>) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (path: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    calls.push({ method, path, headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) : undefined });
    const r = responses[`${method} ${path}`] ?? { status: 404, body: { detail: `no ${method} ${path}`, code: 'not_found' } };
    const status = r.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(r.body ?? {}), { status, headers: { 'Content-Type': 'application/json' } });
  });
  const backend = createHostedBackend(ME, PROJECT, fetchImpl as unknown as typeof fetch);
  return { backend, calls };
}

const draft: DecisionDraft = {
  subject: 'term:A', verdict: 'keep', operation: null, rationale: 'r', also_affects: ['term:B'],
  evidence: [{ kind: 'finding', id: 'f:1' }], subject_hashes: { 'term:A': 'h' }, supersedes: null,
};
const action: Action = {
  label: 'Keep', verdict: 'keep', operation: null, rationale: 'r', evidence: 'f:1', also: ['term:B'], tone: 'primary',
  input: null, confirm: null, answer: '0123456789ab',
};

beforeEach(() => localStorage.setItem(ACCESS_TOKEN_KEY, 'tok'));

describe('hosted backend', () => {
  it('reads: same-named routes, bearer token, unwrapped keys', async () => {
    const { backend, calls } = setup({
      [`GET ${BASE}/review`]: { body: { tracks: [] } },
      [`GET ${BASE}/review/vocabulary/links`]: { body: { items: [] } },
      [`GET ${BASE}/subject_index`]: { body: { 'term:A': {} } },
      [`GET ${BASE}/subject?sid=term%3AA%2Fx`]: { body: { subject: {} } },
      [`GET ${BASE}/verdicts`]: { body: { term: {} } },
      [`GET ${BASE}/history`]: { body: { history: [{ id: 'H-0001' }] } },
      [`GET ${BASE}/pending`]: { body: { decisions: [] } },
      [`GET ${BASE}/decisions`]: { body: { version: 1, next_id: 'H-0002', decisions: [{ id: 'H-0001' }], token: 't' } },
      [`GET ${BASE}/questions?review_type=vocabulary%2Flinks&sid=term%3AA`]: { body: { questions: [{ sid: 'term:A' }] } },
      [`GET ${BASE}/votes?sid=term%3AA&review_type=vocabulary%2Flinks`]: { body: { votes: [{ id: 3 }] } },
      [`GET ${BASE}/team`]: { body: { members: [{ user_id: 2 }] } },
      ['GET /auth/admin/users?status=approved']: { body: { users: [{ id: 2 }], total: 1 } },
    });
    expect(await backend.review()).toEqual({ tracks: [] });
    expect(await backend.reviewType('vocabulary', 'links')).toEqual({ items: [] });
    expect(await backend.subjectIndex()).toEqual({ 'term:A': {} });
    expect(await backend.subject('term:A/x')).toEqual({ subject: {} });
    expect(await backend.verdicts()).toEqual({ term: {} });
    expect(await backend.history()).toEqual([{ id: 'H-0001' }]);
    expect(await backend.pending()).toEqual({ decisions: [] });
    expect(await backend.decisions()).toEqual([{ id: 'H-0001' }]);
    expect(await backend.questions('vocabulary/links', 'term:A')).toEqual([{ sid: 'term:A' }]);
    expect(await backend.votes('term:A', 'vocabulary/links')).toEqual([{ id: 3 }]);
    expect(await backend.team!()).toEqual([{ user_id: 2 }]);
    expect(await backend.approvedUsers!()).toEqual([{ id: 2 }]);
    expect(calls.every((c) => c.method === 'GET' && c.headers.get('Authorization') === 'Bearer tok' && c.body === undefined)).toBe(true);
  });

  it('note: PUT votes with answer "other", the note as comment, and no proposal', async () => {
    const { backend, calls } = setup({ [`PUT ${BASE}/votes`]: { body: { vote: { id: 6, sid: 'term:A' } } } });
    await backend.note({ sid: 'term:A', reviewType: 'vocabulary/links', hash: 'h', text: 'Wrong list.' });
    expect(calls[0].body).toEqual({ sid: 'term:A', review_type: 'vocabulary/links', answer: 'other', subject_hash: 'h', comment: 'Wrong list.' });
  });

  it('answer: PUT votes with the action answer key, the item hash and the proposal', async () => {
    const { backend, calls } = setup({ [`PUT ${BASE}/votes`]: { body: { vote: { id: 5, sid: 'term:A' } } } });
    const out = await backend.answer({ sid: 'term:A', reviewType: 'vocabulary/links', action, hash: 'h', comment: 'why' }, draft);
    expect(out).toEqual({ kind: 'vote', vote: { id: 5, sid: 'term:A' } });
    expect(calls[0].body).toEqual({
      sid: 'term:A', review_type: 'vocabulary/links', answer: '0123456789ab', subject_hash: 'h',
      proposal: { verdict: 'keep', operation: null, rationale: 'r', also_affects: ['term:B'], evidence: [{ kind: 'finding', id: 'f:1' }] },
      comment: 'why',
    });
    expect(calls[0].headers.get('Content-Type')).toBe('application/json');
    await backend.answer({ sid: 'term:A', reviewType: 'subject', action: { ...action, answer: 'keep' }, hash: 'h' }, draft);
    expect(calls[1].body).toMatchObject({ review_type: 'subject', answer: 'keep' });
    expect(calls[1].body).not.toHaveProperty('comment');
  });

  it('undo: DELETE votes?sid=&review_type= (204)', async () => {
    const { backend, calls } = setup({ [`DELETE ${BASE}/votes?sid=term%3AA&review_type=vocabulary%2Flinks`]: { status: 204 } });
    await backend.undo({ kind: 'vote', vote: { sid: 'term:A', review_type: 'vocabulary/links' } as never });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toBeUndefined();
  });

  it('decide, resolve, withdraw (If-Match)', async () => {
    const d = { id: 'H-0003', rev: 4 } as Decision;
    const { backend, calls } = setup({
      [`POST ${BASE}/decisions`]: { status: 201, body: { decision: { id: 'H-0003' } } },
      [`POST ${BASE}/questions/resolve`]: { body: { question: {}, decision: { id: 'H-0004' } } },
      [`DELETE ${BASE}/decisions/H-0003`]: { body: { decision: { id: 'H-0003', status: 'withdrawn' } } },
    });
    expect(await backend.decide(draft)).toEqual({ id: 'H-0003' });
    expect(calls[0].body).toEqual(draft);
    expect(await backend.resolve({ sid: 'term:A', reviewType: 'v/l', outcome: 'decision', fromVote: 7 })).toEqual({ id: 'H-0004' });
    expect(calls[1].body).toEqual({ sid: 'term:A', review_type: 'v/l', outcome: 'decision', from_vote: 7 });
    await backend.resolve({ sid: 'term:A', reviewType: 'v/l', outcome: 'decision', decision: draft, note: 'n' });
    expect(calls[2].body).toEqual({ sid: 'term:A', review_type: 'v/l', outcome: 'decision', decision: draft, note: 'n' });
    await backend.resolve({ sid: 'term:A', reviewType: 'v/l', outcome: 'no_action' });
    expect(calls[3].body).toEqual({ sid: 'term:A', review_type: 'v/l', outcome: 'no_action' });
    await backend.withdraw(d);
    expect(calls[4].method).toBe('DELETE');
    expect(calls[4].headers.get('If-Match')).toBe('4');
  });

  it('makeRepoKey: curators only; POST /auth/api-keys with the read scope', async () => {
    const { backend, calls } = setup({ ['POST /auth/api-keys']: { status: 201, body: { api_key: 'cwb_x', key_info: {} } } });
    expect(await backend.makeRepoKey!()).toBe('cwb_x');
    expect(calls[0].body).toMatchObject({ scopes: ['curation:read'] });
    const voter = createHostedBackend({ ...ME, memberships: { onga: 'voter' } }, PROJECT, vi.fn() as never);
    expect(voter.makeRepoKey).toBeUndefined();
  });

  it('team admin: PUT/DELETE /api/v1/admin/projects/{slug}/team/{user_id}', async () => {
    const { backend, calls } = setup({
      ['PUT /api/v1/admin/projects/onga/team/2']: { body: { member: {} } },
      ['DELETE /api/v1/admin/projects/onga/team/2']: { status: 204 },
    });
    await backend.setMember!(2, 'curator');
    expect(calls[0].body).toEqual({ role: 'curator' });
    await backend.removeMember!(2);
    expect(calls[1].method).toBe('DELETE');
  });

  it('errors {detail, code, errors?} become CurationError', async () => {
    const { backend } = setup({
      [`PUT ${BASE}/votes`]: { status: 409, body: { detail: 'subject changed', code: 'conflict', errors: ['subject changed', 'x'], current: {} } },
      [`POST ${BASE}/decisions`]: { status: 403, body: { detail: 'curators only', code: 'not_curator' } },
    });
    const e1 = await backend.answer({ sid: 'term:A', reviewType: 'v/l', action, hash: 'h' }, draft).catch((e) => e);
    expect(e1).toBeInstanceOf(CurationError);
    expect(e1).toMatchObject({ status: 409, code: 'conflict', messages: ['subject changed', 'x'] });
    const e2 = await backend.decide(draft).catch((e) => e);
    expect(e2).toMatchObject({ status: 403, code: 'not_curator', messages: ['curators only'] });
  });

  it('can comes from /api/v1/me', () => {
    expect(canFor(ME, 'onga')).toEqual({ vote: true, decide: true, adminTeam: false, adminAccounts: false });
    expect(canFor({ ...ME, memberships: { onga: 'voter' } }, 'onga')).toMatchObject({ vote: true, decide: false });
    expect(canFor({ ...ME, memberships: {}, site_role: 'superadmin' }, 'onga')).toMatchObject({ vote: false, decide: false, adminTeam: true, adminAccounts: true });
  });
});

describe('admin projects', () => {
  it('registers a project with its repo, and fetches it now', async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const row = { slug: 'p', name: 'P', archived_at: null, repo: 'o/r', branch: 'master', commit: 'c', synced_at: null,
      last_checked_at: null, last_error: null, members: 0 };
    const fetchImpl = vi.fn(async (path: string, init: RequestInit) => {
      calls.push({ method: init.method ?? 'GET', path, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const body = path === '/api/v1/admin/projects' && init.method === 'GET' ? { projects: [row] } : { project: row };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    const p = { slug: 'p', name: 'P', repo: 'https://github.com/o/r', branch: 'master' };
    expect(await adminCreateProject(p, fetchImpl)).toEqual(row);
    expect(await adminSyncProject('p', fetchImpl)).toEqual(row);
    expect(await adminListProjects(fetchImpl)).toEqual([row]);
    expect(calls).toEqual([
      { method: 'POST', path: '/api/v1/admin/projects', body: p },
      { method: 'POST', path: '/api/v1/admin/projects/p/sync', body: undefined },
      { method: 'GET', path: '/api/v1/admin/projects', body: undefined },
    ]);
  });
});

describe('a request that never gets an answer', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** Hangs (until aborted) for the first `lost` sends, then answers. */
  const losing = (lost: number) => {
    let n = 0;
    return vi.fn((_path: string, init: RequestInit) => {
      n += 1;
      if (n > lost) return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
      return new Promise<Response>((_res, rej) => {
        init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
      });
    });
  };
  const client = (f: ReturnType<typeof losing>) => createHostedClient(f as unknown as typeof fetch);

  it('is sent again, and the second answer is used', async () => {
    const f = losing(1);
    const out = client(f).request('GET', '/x');
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS);
    expect(await out).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('ends in an error after three sends instead of waiting forever', async () => {
    const f = losing(99);
    const out = client(f).request('GET', '/x').catch((e) => e);
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS * 3);
    expect(await out).toMatchObject({ status: 0, code: 'no_answer' });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('a POST is never sent twice (it could decide a question twice)', async () => {
    const f = losing(1);
    void client(f).request('POST', '/x', {}).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS * 5);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
