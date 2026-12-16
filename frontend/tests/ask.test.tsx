// What counts as "left" for a person, and what a click on a question card
// sends: a vote, or (a curator with "My clicks decide") the decision.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Question, ReviewIndex, Vote } from '../src/api/types';
import { doneForMe, leftIn, questionMap, toDecide, topicsOf } from '../src/lib/queue';
import { CURATOR, VOTER, action, fakeBackend, item, page } from './fakeBackend';
import { renderAt } from './render';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const review: ReviewIndex = {
  version: 2, title: 'Proj', schema_fingerprint: 'x', decisions_next_id: 'H-0010',
  progress: { waiting: 3, percent_settled: 0 },
  tracks: [{
    id: 'vocabulary', title: 'Vocabulary', kinds: ['term'], total: 3,
    types: [{ id: 'signoff', title: 'Sign-off', question: 'Is this right?', count: 3, sids: ['term:T1', 'term:T2', 'term:T3'] }],
  }],
};

const q = (sid: string, over: Partial<Question> = {}): Question => ({
  sid, review_type: 'vocabulary/signoff', state: 'open', outcome: null, decision_id: null, answers: [],
  total: 0, stale: 0, first_voter: null, mine: null, ...over,
});

const mine = { vote_id: 1, answer: 'a', proposal: null, comment: null, stale: false };

describe('what is left', () => {
  const [topic] = topicsOf(review);

  it('drops questions I voted on and closed ones; an out-of-date vote does not count', () => {
    const qs = questionMap([
      q('term:T1', { mine }),
      q('term:T2', { state: 'resolved', outcome: 'no_action' }),
      q('term:T3', { mine: { ...mine, stale: true } }),
    ]);
    expect(leftIn(topic, qs)).toEqual(['term:T3']);
    expect(doneForMe(undefined)).toBe(false);
  });

  it('curators settle open questions that have counted votes, in queue order', () => {
    const qs = questionMap([
      q('term:T3', { total: 2 }),
      q('term:T1', { total: 1 }),
      q('term:T2', { total: 0, stale: 1 }),
    ]);
    expect(toDecide([topic], qs).map((x) => x.sid)).toEqual(['term:T1', 'term:T3']);
    expect(toDecide([topic], questionMap([q('term:T1', { total: 3, state: 'resolved' })]))).toEqual([]);
  });
});

describe('a click on a question card', () => {
  const items = [item(1), item(2)];
  const data = { review, page: page(items) };

  it('is a vote, and the next question shows', async () => {
    const b = fakeBackend(VOTER, data);
    renderAt('/p/proj/q?topic=vocabulary/signoff', b);
    await userEvent.click(await screen.findByRole('button', { name: 'Looks right' }));
    await waitFor(() => expect(b.answer).toHaveBeenCalledTimes(1));
    const [sent, draft] = b.answer.mock.calls[0];
    expect(sent).toMatchObject({ sid: 'term:T1', reviewType: 'vocabulary/signoff', hash: 'h1' });
    expect(draft).toMatchObject({ subject: 'term:T1', verdict: 'keep' });
    expect(b.resolve).not.toHaveBeenCalled();
    expect(await screen.findByRole('heading', { name: 'term 2' })).toBeTruthy();
  });

  it('is the decision when a curator turned on "My clicks decide"', async () => {
    const b = fakeBackend(CURATOR, data);
    renderAt('/p/proj/q?topic=vocabulary/signoff', b);
    await userEvent.click(await screen.findByLabelText('My clicks decide (no vote)'));
    await userEvent.click(await screen.findByRole('button', { name: 'Decide: Looks right' }));
    await waitFor(() => expect(b.resolve).toHaveBeenCalledTimes(1));
    expect(b.resolve.mock.calls[0][0]).toMatchObject({
      sid: 'term:T1', reviewType: 'vocabulary/signoff', outcome: 'decision', decision: { subject: 'term:T1', verdict: 'keep' },
    });
    expect(b.answer).not.toHaveBeenCalled();
  });

  it('"Something else is wrong" sends the note, not a vote for a button', async () => {
    const b = fakeBackend(VOTER, data);
    renderAt('/p/proj/q?topic=vocabulary/signoff', b);
    await userEvent.click(await screen.findByRole('button', { name: 'Something else is wrong…' }));
    await userEvent.type(screen.getByLabelText('What is wrong'), 'Wrong list.');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(b.note).toHaveBeenCalledWith({ sid: 'term:T1', reviewType: 'vocabulary/signoff', hash: 'h1', text: 'Wrong list.' }));
    expect(b.answer).not.toHaveBeenCalled();
  });
});

describe('deciding from votes', () => {
  // Two suggestions with the same button words: the click must use the vote for its own row.
  const fit = (id: string, object: string) => action({
    label: 'Exact fit', verdict: 'adopt_mapping', operation: { object }, evidence: `map:${id}`, answer: id, tone: 'neutral',
  });
  const choice = (text: string, a: ReturnType<typeof action>) => ({ lead: 'Suggested', text, detail: null, actions: [a] });
  const vote = (id: number, answer: string, over: object = {}) => ({
    id, sid: 'term:T1', review_type: 'vocabulary/signoff', answer, proposal: { verdict: 'x' }, comment: null,
    user: { id, name: `Person ${id}` }, subject_hash: 'h1', stale: false, stale_reason: null, rev: 1,
    created_at: '', updated_at: '', former_member: false, ...over,
  }) as Vote;
  const answers = (...vs: Vote[]) => [...new Set(vs.map((v) => v.answer))].map((a) => {
    const mineOnly = vs.filter((v) => v.answer === a);
    return { answer: a, count: mineOnly.length, stale: 0, vote_ids: mineOnly.map((v) => v.id), proposal: mineOnly[0].proposal };
  });

  it('uses the vote for the suggestion whose button was clicked', async () => {
    const vs = [vote(7, 'a'), vote(8, 'b')];
    const b = fakeBackend(CURATOR, {
      review, page: page([item(1, { choices: [choice('first', fit('a', 'X:1')), choice('second', fit('b', 'X:2'))], actions: [] })]),
      questions: [q('term:T1', { total: 2, answers: answers(...vs) })], votes: vs,
    });
    renderAt('/p/proj/q?decide=1', b);
    const row = await screen.findByRole('row', { name: /second/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Decide: Exact fit' }));
    await waitFor(() => expect(b.resolve).toHaveBeenCalledTimes(1));
    expect(b.resolve.mock.calls[0][0]).toMatchObject({ sid: 'term:T1', outcome: 'decision', fromVote: 8 });
  });

  it('shows each proposed definition and uses the one that was picked', async () => {
    const save = action({ label: 'Save definition', verdict: 'edit_description', input: 'description', answer: 'd' });
    const text = (t: string) => ({ proposal: { verdict: 'edit_description', operation: { description: t } } });
    const vs = [vote(7, 'd', text('One way to say it.')), vote(8, 'd', text('Another way.'))];
    const b = fakeBackend(CURATOR, {
      review, page: page([item(1, { actions: [save], editor: { field: 'description', value: 'Old.', placeholder: '' } })]),
      questions: [q('term:T1', { total: 2, answers: answers(...vs) })], votes: vs,
    });
    renderAt('/p/proj/q?decide=1', b);
    const row = (await screen.findByText('Another way.')).closest('[role=group]') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Decide: use this' }));
    await waitFor(() => expect(b.resolve).toHaveBeenCalledTimes(1));
    expect(b.resolve.mock.calls[0][0]).toMatchObject({ outcome: 'decision', fromVote: 8 });
  });
});
