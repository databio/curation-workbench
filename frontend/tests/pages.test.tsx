import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, type Mock } from 'vitest';
import type { Finding, HistoryRow, ReviewIndex, SubjectIndex, SubjectView, Verdicts } from '../src/api/types';
import { CURATOR, decision, fakeBackend, VOTER } from './fakeBackend';
import { renderAt } from './render';

const REVIEW: ReviewIndex = {
  version: 2, title: 'Proj', schema_fingerprint: 'fp', decisions_next_id: 'H-0010',
  progress: { waiting: 12, percent_settled: 40.5 }, more_links: [{ label: 'Site', url: 'https://example.org' }],
  tracks: [
    { id: 'vocabulary', title: 'Vocabulary', blurb: 'Words.', kinds: ['term'], total: 12, types: [
      { id: 'links', title: 'Links', question: 'Linked?', help: 'Help.', count: 7, sids: [] },
      { id: 'signoff', title: 'Sign-off', question: 'Right?', help: 'Quick.', count: 0, sids: [] },
    ] },
  ],
};

const INDEX: SubjectIndex = {
  'slot:a': { kind: 'slot', name: 'a', label: 'a', slug: 'slot-a', hash: 'ha', container: null, layer: 2, retired: false, state: 'open', score: 1 },
  'term:X': { kind: 'term', name: 'X', label: 'ex', slug: 'term-x', hash: 'hx', container: null, layer: 1, retired: false, state: 'open', score: 1 },
  'term:Y': { kind: 'term', name: 'Y', label: 'why', slug: 'term-y', hash: 'hy', container: null, layer: 1, retired: false, state: 'open', score: 1 },
};
const VERDICTS: Verdicts = {
  term: {
    keep: { label: 'Keep as is', terminal: true },
    merge: { label: 'Merge', terminal: true, operation: { required: { into: 'sid:term', mappings: 'choice:move|drop' } } },
    set_flags: { label: 'Flags', terminal: true, operation: { required: { n: 'int' }, optional: { flag: 'bool', tags: 'str_list', map: 'map?' } } },
    seeded: { label: 'Seed', terminal: true, seed_only: true },
  },
};
const VIEW: SubjectView = {
  subject: { sid: 'term:X', kind: 'term', name: 'X', label: 'ex', slug: 'term-x', hash: 'hx', payload: { label: 'ex', tags: ['a', 'b'] } },
  status: { state: 'open', score: 1.5, open_findings: [] },
  findings: [{ id: 'f:1', rule: 'r', severity: 'warn', subjects: ['term:X'], message: 'msg', text: 'In plain words.', suggested_verdict: 'keep', open: true }],
  decisions: [decision({ id: 'H-0003', subject: 'term:X', status: 'pending' })],
  aliases: { forward: null, former: [] }, prompts: [], panels: [{ title: 'Usage', text: '5 files.' }], browse: null,
};

/** Open the full suggestion form (a dialog) and return it. */
async function openForm(name: string | RegExp = 'Suggest a change') {
  await userEvent.click(await screen.findByRole('button', { name }));
  return screen.findByRole('dialog');
}

/** No boxed cards and nothing that folds open in place. */
function expectNoCardsOrFolds() {
  expect(document.querySelector('.card, .type-card, details')).toBeNull();
}

describe('subject page and decision control', () => {
  it('renders the subject, panels, history; verdict fields come from the schema', async () => {
    const b = fakeBackend(CURATOR, { index: INDEX, subject: VIEW, verdicts: VERDICTS });
    renderAt('/p/proj/subject/term-x', b);
    expect(await screen.findByRole('heading', { name: 'ex' })).toBeInTheDocument();
    expectNoCardsOrFolds();
    expect(screen.getByText('5 files.')).toBeInTheDocument();
    // Decision history is a table; the decision shows its verdict label, not the id.
    const history = within(screen.getByTestId('decision-history'));
    expect(history.getByRole('table')).toBeInTheDocument();
    expect(history.getByText('H-0003')).toBeInTheDocument();
    expect(history.getByText('Keep as is', { selector: '.badge' })).toBeInTheDocument();
    // The finding shows its plain words, not its message.
    expect(screen.getByText('In plain words.')).toBeInTheDocument();
    expect(screen.queryByText('msg')).toBeNull();
    // The form is not on the page: a button opens it in a dialog.
    expect(screen.queryByLabelText('Change')).toBeNull();
    expect(document.querySelector('.decision-control__latest')).toHaveTextContent('Latest decision: Keep as is · pending');
    const dialog = within(await openForm());
    expect(dialog.getByRole('heading', { name: 'Suggest a change: ex' })).toBeInTheDocument();
    // The page says what the latest decision is; the form does not repeat it.
    expect(dialog.queryByTestId('form-latest')).toBeNull();
    const select = dialog.getByLabelText('Change') as HTMLSelectElement;
    expect(select.value).toBe('keep'); // suggested by the finding
    expect([...select.options].map((o) => o.value)).toEqual(['', 'keep', 'merge', 'set_flags']); // seed-only dropped
    await userEvent.selectOptions(select, 'set_flags');
    expect(screen.getByLabelText('n *')).toHaveAttribute('type', 'number');
    expect((screen.getByLabelText('flag') as HTMLSelectElement).tagName).toBe('SELECT');
    expect(screen.getByLabelText('tags').tagName).toBe('TEXTAREA');
    expect(screen.getByLabelText('map')).toHaveAttribute('placeholder', 'JSON');
  });

  it('save sends also_affects from sid fields and supersedes the latest decision', async () => {
    const b = fakeBackend(CURATOR, { index: INDEX, subject: VIEW, verdicts: VERDICTS });
    renderAt('/p/proj/subject/term-x', b);
    await screen.findByRole('heading', { name: 'ex' });
    await openForm();
    await userEvent.selectOptions(screen.getByLabelText('Change'), 'merge');
    await userEvent.type(screen.getByLabelText('into *'), 'term:Y');
    await userEvent.selectOptions(screen.getByLabelText('mappings *'), 'move');
    const save = screen.getByRole('button', { name: 'Decide now' });
    expect(save).toBeDisabled(); // a reason is required
    await userEvent.type(screen.getByLabelText('Reason'), 'Same thing.');
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    await waitFor(() => expect(b.decide).toHaveBeenCalled());
    // Saved: the dialog closes and a toast says so.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Decided (H-0010).')).toBeInTheDocument();
    expect(b.decide.mock.calls[0][0]).toEqual({
      subject: 'term:X', verdict: 'merge', operation: { op: 'merge', into: 'term:Y', mappings: 'move' },
      rationale: 'Same thing.', also_affects: ['term:Y'], evidence: [{ kind: 'finding', id: 'f:1' }],
      subject_hashes: { 'term:X': 'hx', 'term:Y': 'hy' }, supersedes: 'H-0003',
    });
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
  });

  it('voters get Suggest, a vote others can agree with; curators also get Decide now', async () => {
    const b = fakeBackend(VOTER, { index: INDEX, subject: VIEW, verdicts: VERDICTS });
    renderAt('/p/proj/subject/term-x', b);
    await screen.findByRole('heading', { name: 'ex' });
    expect(screen.getByRole('heading', { name: 'Suggest a change' })).toBeInTheDocument();
    await openForm();
    expect(screen.queryByRole('button', { name: /^Decide/ })).toBeNull();
    await userEvent.type(screen.getByLabelText('Reason'), 'Fine.');
    await userEvent.click(screen.getByRole('button', { name: 'Suggest' }));
    await waitFor(() => expect(b.answer).toHaveBeenCalled());
    // A change with no fields: the answer key is the verdict.
    expect(b.answer.mock.calls[0][0]).toMatchObject({ sid: 'term:X', reviewType: 'subject', action: { answer: 'keep' }, hash: 'hx' });
    expect(b.answer.mock.calls[0][1]).toMatchObject({ verdict: 'keep', rationale: 'Fine.' });
    expect(await screen.findByText('Suggestion saved. Others can vote on it in the Review queue.')).toBeInTheDocument();
    cleanup();
    const c = fakeBackend(CURATOR, { index: INDEX, subject: VIEW, verdicts: VERDICTS });
    renderAt('/p/proj/subject/term-x', c);
    await openForm();
    expect(screen.getAllByRole('button', { name: 'Decide now' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Suggest' })).toBeInTheDocument();
  });

  it('a change with fields gets its own answer key; a closed suggestion takes no more', async () => {
    const b = fakeBackend(VOTER, { index: INDEX, subject: VIEW, verdicts: VERDICTS });
    renderAt('/p/proj/subject/term-x', b);
    await screen.findByRole('heading', { name: 'ex' });
    await openForm();
    await userEvent.selectOptions(screen.getByLabelText('Change'), 'merge');
    await userEvent.type(screen.getByLabelText('into *'), 'term:Y');
    await userEvent.selectOptions(screen.getByLabelText('mappings *'), 'move');
    await userEvent.type(screen.getByLabelText('Reason'), 'Same thing.');
    await userEvent.click(screen.getByRole('button', { name: 'Suggest' }));
    await waitFor(() => expect(b.answer).toHaveBeenCalled());
    expect(b.answer.mock.calls[0][0].action.answer).toMatch(/^merge\.[0-9a-f]{8}$/);
    cleanup();
    const questions = [{ sid: 'term:X', review_type: 'subject', state: 'resolved' as const, outcome: 'decision' as const,
      decision_id: 'H-0003', answers: [], total: 1, stale: 0, mine: null }];
    renderAt('/p/proj/subject/term-x', fakeBackend(VOTER, { index: INDEX, subject: VIEW, verdicts: VERDICTS, questions }));
    await screen.findByRole('heading', { name: 'ex' });
    await openForm();
    await userEvent.type(screen.getByLabelText('Reason'), 'Again.');
    expect(screen.getByTestId('form-closed')).toHaveTextContent('takes no new suggestions');
    expect(screen.getByRole('button', { name: 'Suggest' })).toBeDisabled();
  });

  it('keeps the draft when the dialog is closed and opened again', async () => {
    renderAt('/p/proj/subject/term-x', fakeBackend(CURATOR, { index: INDEX, subject: VIEW, verdicts: VERDICTS }));
    await screen.findByRole('heading', { name: 'ex' });
    await openForm();
    await userEvent.type(screen.getByLabelText('Reason'), 'Half done');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await openForm();
    expect(screen.getByLabelText('Reason')).toHaveValue('Half done');
  });
});

describe('subject page: related items', () => {
  const index: SubjectIndex = {
    ...INDEX,
    'class:Geo': { kind: 'class', name: 'Geo', label: 'Geo', slug: 'class-geo', hash: 'hg', container: 'module:geo', layer: 2, retired: false, state: 'open', score: 1 },
    'slot:geo': { kind: 'slot', name: 'geo', label: 'geo', slug: 'slot-geo', hash: 'hs', container: 'module:file', layer: 3, retired: false, state: 'applied', score: 1 },
    'class:File': { kind: 'class', name: 'File', label: 'File', slug: 'class-file', hash: 'hf', container: 'module:file', layer: 3, retired: false, state: 'open', score: 1 },
    'module:geo': { kind: 'module', name: 'geo', label: 'geo', slug: 'module-geo', hash: 'hm', container: null, layer: 2, retired: false, state: 'unreviewed', score: 1 },
  };
  const geo: SubjectView = {
    ...VIEW,
    subject: { sid: 'class:Geo', kind: 'class', name: 'Geo', slug: 'class-geo', hash: 'hg', payload: { description: 'd' },
      module: 'geo', file: 'src/geo.yaml', container: 'module:geo', inherited_by: [], referenced_by: ['slot:geo'] },
    findings: [], decisions: [], panels: [],
  };
  const slot: SubjectView = {
    ...VIEW,
    subject: { sid: 'slot:geo', kind: 'slot', name: 'geo', slug: 'slot-geo', hash: 'hs', payload: {}, module: 'file',
      used_by: ['File'], owner_class: 'File' },
  };

  it('says what kind of thing each link is, drops empty lines and status badges', async () => {
    const b = fakeBackend(CURATOR, { index, verdicts: VERDICTS });
    (b.subject as unknown as Mock<(sid: string) => Promise<SubjectView>>).mockImplementation(async (sid) => (sid === 'slot:geo' ? slot : geo));
    renderAt('/p/proj/subject/class-geo', b);
    await screen.findByRole('heading', { name: 'Geo' });
    const rel = screen.getByTestId('relations');
    expect(rel).not.toHaveTextContent('Inherited by');                         // empty: left out
    await waitFor(() => expect(rel).toHaveTextContent('Used bythe geo field in File'));
    expect(rel).toHaveTextContent('Defined ingeo.yaml');
    expect(within(rel).getByRole('link', { name: 'geo.yaml' })).toHaveAttribute('href', '/p/proj/subject/module-geo');
    expect(within(rel).getByRole('link', { name: 'File' })).toHaveAttribute('href', '/p/proj/subject/class-file');
    expect(rel.querySelector('.state-chip')).toBeNull();                      // no status badges here
    // The module container is not repeated in the header.
    expect(screen.queryByText('Part of')).toBeNull();
  });
});

describe('subject page: open suggestions', () => {
  const queue = (open: string) => `/p/proj?${new URLSearchParams({ q: 'term:X', open })}`;

  it('lists each review that waits on the item, each a link to its row in the Review queue', async () => {
    const review: ReviewIndex = { ...REVIEW, tracks: [{ ...REVIEW.tracks[0], types: [
      { ...REVIEW.tracks[0].types[0], sids: ['term:X'] }, { ...REVIEW.tracks[0].types[1], sids: ['term:Y'] },
    ] }] };
    renderAt('/p/proj/subject/term-x', fakeBackend(CURATOR, { index: INDEX, subject: VIEW, verdicts: VERDICTS, review }));
    await screen.findByRole('heading', { name: 'ex' });
    const list = await screen.findByTestId('open-suggestions');
    await waitFor(() => expect(within(list).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]))
      .toEqual([['Vocabulary: Links', queue('term:X|vocabulary/links')]]));
    expect(list).toHaveTextContent('0 votes');
  });

  it("lists a person's suggestion first, with its votes", async () => {
    const review: ReviewIndex = { ...REVIEW, tracks: [{ ...REVIEW.tracks[0], types: [
      { ...REVIEW.tracks[0].types[0], sids: ['term:X'] }, REVIEW.tracks[0].types[1],
    ] }] };
    const questions = [{ sid: 'term:X', review_type: 'subject', state: 'open' as const, outcome: null, decision_id: null,
      answers: [], total: 1, stale: 0, mine: null }];
    renderAt('/p/proj/subject/term-x', fakeBackend(CURATOR, { index: INDEX, subject: VIEW, verdicts: VERDICTS, review, questions }));
    const list = await screen.findByTestId('open-suggestions');
    await waitFor(() => expect(within(list).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Suggestion from a person', queue('term:X|subject')], ['Vocabulary: Links', queue('term:X|vocabulary/links')],
    ]));
    expect(list).toHaveTextContent('Suggestion from a person · 1 vote');
  });

  it('says when nothing is waiting', async () => {
    renderAt('/p/proj/subject/term-x', fakeBackend(CURATOR, { index: INDEX, subject: VIEW, verdicts: VERDICTS, review: REVIEW }));
    expect(await screen.findByTestId('open-suggestions')).toHaveTextContent('None waiting in the Review queue.');
  });
});

describe('approved page', () => {
  it('lists approved decisions, flags held ones, says how they reach the repository, and edits nothing', async () => {
    const b = fakeBackend(CURATOR, { index: INDEX, verdicts: VERDICTS });
    b.makeRepoKey = vi.fn(async () => 'cwb_secret');
    b.pending.mockResolvedValue({ ok: false, errors: { 'H-0002': ['bad link'] }, decisions: [
      { ...decision({ id: 'H-0001', subject: 'term:X', verdict: 'keep' }), effects: null },
      { ...decision({ id: 'H-0002', subject: 'term:Y', verdict: 'set_flags', operation: { op: 'set_flags', n: 2, flag: false } }), effects: null },
      { ...decision({ id: 'H-0003', subject: 'term:Y', verdict: 'keep', decided_by: 'Ann <a@x>' }), stale: true, effects: null },
    ], applied: [decision({ id: 'H-0000', subject: 'term:X', status: 'applied',
      applied: { on: '2026-10-20', subject_hashes_after: {}, created: [], retired: [], repo_id: 'DEC-0161', commit: 'abc' } })],
    repository: { url: 'https://github.com/o/r', workflow_url: 'https://github.com/o/r/actions/workflows/curate.yml',
      commit: '0123456789abcdef', commit_url: 'https://github.com/o/r/commit/0123456789abcdef', branch: 'master', synced_at: null } });
    renderAt('/p/proj/approved', b);
    expect(await screen.findByRole('heading', { name: 'Approved' })).toBeInTheDocument();
    const waiting = await screen.findByTestId('waiting');
    expectNoCardsOrFolds();
    expect(waiting.tagName).toBe('TABLE');
    expect(within(waiting).getAllByText('Keep as is')).toHaveLength(2);
    expect(within(waiting).queryByText('set_flags')).toBeNull();
    expect(within(waiting).getByText('n:').parentElement).toHaveTextContent('n: 2');
    expect(within(waiting).getByText(/fails the project's checks \(bad link\)/)).toBeInTheDocument();
    expect(within(waiting).getByText(/the item changed since this was decided/)).toBeInTheDocument();
    expect(within(waiting).getByText(/^Ann ·/)).toBeInTheDocument();           // the name, not the email
    // How it works is always shown, after the list.
    const explainer = screen.getByTestId('apply-explainer');
    expect(within(explainer).getByRole('heading', { name: 'How decisions reach the repository' })).toBeInTheDocument();
    expect(waiting.compareDocumentPosition(explainer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('link', { name: /See its runs/ })).toHaveAttribute('href', 'https://github.com/o/r/actions/workflows/curate.yml');
    expect(screen.getByRole('link', { name: '0123456789' })).toHaveAttribute('href', 'https://github.com/o/r/commit/0123456789abcdef');
    expect(within(screen.getByTestId('reached')).getByText('DEC-0161')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Apply|Preview/ })).toBeNull();
    // The key shows once, in a dialog over the page.
    await userEvent.click(screen.getByRole('button', { name: 'Make a key for the repository' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('cwb_secret')).toBeInTheDocument();
    expect(within(dialog).getByTestId('repo-key')).toHaveTextContent('CURATE_API_KEY');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('cwb_secret')).toBeNull();
  });

  it('voters get no key button', async () => {
    renderAt('/p/proj/approved', fakeBackend(VOTER, { index: INDEX, verdicts: VERDICTS }));
    expect(await screen.findByText(/Nothing approved yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make a key for the repository' })).toBeNull();
  });
});

describe('findings', () => {
  const f = (id: string, rule: string, severity: string, subjects: string[]): Finding =>
    ({ id, rule, severity, subjects, message: `m ${id}`, text: `In words ${id}.`, open: true });
  const FINDINGS = [f('1', 'big-check', 'info', ['term:X']), f('2', 'big-check', 'info', ['term:Y']),
    f('3', 'bad-thing', 'warn', ['slot:a']), { ...f('4', 'bad-thing', 'warn', ['slot:a']), open: false }];

  it('lists checks in a table; each check has its own page of findings', async () => {
    const b = fakeBackend(CURATOR, { index: INDEX });
    (b.findings as unknown as Mock<() => Promise<Finding[]>>).mockResolvedValue(FINDINGS);
    const { router } = renderAt('/p/proj/findings', b);
    const checks = await screen.findByTestId('checks');
    expectNoCardsOrFolds();
    expect(within(checks).getAllByRole('row').slice(1).map((r) => r.textContent))
      .toEqual(['Bad thing Warning1', 'Big check Note2']);                     // warnings first; closed findings left out
    await userEvent.click(within(checks).getByRole('link', { name: 'Big check' }));
    expect(router.state.location.pathname).toBe('/p/proj/findings/big-check');
    expect(await screen.findByRole('heading', { name: 'Big check' })).toBeInTheDocument();
    expect(screen.getByText('In words 1.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'why' })).toHaveAttribute('href', '/p/proj/subject/term-y');
    expect(screen.queryByText('In words 3.')).toBeNull();
  });
});

describe('history', () => {
  const rows: HistoryRow[] = [
    { ...decision({ id: 'H-0002', subject: 'term:X', verdict: 'keep', status: 'pending', rationale: 'alpha' }), now: null, name: 'ex', kind: 'term', layer: 1, slug: 'term-x' },
    { ...decision({ id: 'H-0001', subject: 'slot:a', verdict: 'set_cardinality', status: 'applied', rationale: 'beta' }), now: null, name: 'a', kind: 'slot', layer: 2, slug: 'slot-a' },
  ];
  it('filters by kind and status, and searches', async () => {
    const b = fakeBackend(CURATOR, { index: INDEX, verdicts: VERDICTS });
    b.history.mockResolvedValue(rows);
    renderAt('/p/proj/history', b);
    await screen.findByText('H-0002');
    expect(screen.getByTestId('count')).toHaveTextContent('Showing 2 of 2.');
    // Verdicts in words: the label when verdicts.yaml knows the kind, else the id with spaces.
    expect(screen.getByText('Keep as is', { selector: '.badge' })).toBeInTheDocument();
    expect(screen.getByText('set cardinality', { selector: '.badge' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'slot' } });
    expect(screen.getByTestId('count')).toHaveTextContent('Showing 1 of 2.');
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'pending' } });
    expect(screen.getByTestId('count')).toHaveTextContent('Showing 1 of 2.');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'BETA' } });
    expect(screen.getByTestId('count')).toHaveTextContent('Showing 1 of 2.');
    expect(screen.queryByText('H-0002')).toBeNull();
  });
});

describe('team', () => {
  it('superadmins add, change and remove members', async () => {
    const can = { ...CURATOR, adminTeam: true, adminAccounts: true };
    const b = fakeBackend(can, {});
    b.team.mockResolvedValue([{ user_id: 1, name: 'Ann', email: 'a@x', role: 'voter' }]);
    b.approvedUsers.mockResolvedValue([{ id: 1, name: 'Ann', email: 'a@x' }, { id: 2, name: 'Bo', email: 'b@x' }]);
    renderAt('/p/proj/team', b);
    expect(await screen.findByText('Ann')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Role of Ann'), 'curator');
    expect(b.setMember).toHaveBeenCalledWith(1, 'curator');
    const person = screen.getByLabelText('Person') as HTMLSelectElement;
    await waitFor(() => expect([...person.options].map((o) => o.value)).toEqual(['', '2'])); // Ann is already on the team
    await userEvent.selectOptions(person, '2');
    await userEvent.selectOptions(screen.getByLabelText('New role'), 'curator');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(b.setMember).toHaveBeenLastCalledWith(2, 'curator');
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(b.removeMember).toHaveBeenCalledWith(1));
  });

  it('is not shown to anyone else', async () => {
    const b = fakeBackend(CURATOR, { review: REVIEW });
    renderAt('/p/proj/team', b);
    expect(await screen.findByRole('heading', { name: 'Review queue' })).toBeInTheDocument(); // redirected home
    expect(b.team).not.toHaveBeenCalled();
  });
});
