import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Question, ReviewIndex, SubjectIndex, SubjectRow, Verdicts, Vote, VoteProposal } from '../src/api/types';
import { action, CURATOR, fakeBackend, item, page, VOTER } from './fakeBackend';
import { triggerIntersection } from './io';
import { renderAt } from './render';

const subject = (over: Partial<SubjectRow> & Pick<SubjectRow, 'kind' | 'name'>): SubjectRow => ({
  label: over.name, slug: `${over.kind}-${over.name.toLowerCase()}`, hash: `h-${over.name}`, container: null, layer: 1,
  retired: false, state: 'open', score: 1, ...over,
});

const INDEX: SubjectIndex = {
  'module:track_geometry': subject({ kind: 'module', name: 'track_geometry', score: 0.5 }),
  'class:TrackGeometry': subject({ kind: 'class', name: 'TrackGeometry', container: 'module:track_geometry', score: 5 }),
  'slot:has_edges': subject({ kind: 'slot', name: 'has_edges', container: 'module:track_geometry', state: 'unreviewed', score: 3 }),
  'enum:E': subject({ kind: 'enum', name: 'E' }),
  'term:T1': subject({ kind: 'term', name: 'T1', label: 'term one', container: 'enum:E', score: 9 }),
};

const REVIEW: ReviewIndex = {
  version: 2, title: 'Proj', schema_fingerprint: 'fp', decisions_next_id: 'H-0010',
  progress: { waiting: 4, percent_settled: 40.5 }, more_links: [],
  tracks: [
    { id: 'vocabulary', title: 'Vocabulary', kinds: ['term'], total: 1, types: [
      { id: 'links', title: 'Links', question: 'Linked?', count: 1, sids: ['term:T1'], sources: { 'term:T1': 'ai' } },
    ] },
    { id: 'schema', title: 'Schema', kinds: ['class', 'slot'], total: 3, types: [
      { id: 'links', title: 'Outside standards', question: 'Standard?', count: 2, sids: ['class:TrackGeometry', 'slot:has_edges'],
        sources: { 'class:TrackGeometry': 'check', 'slot:has_edges': 'ai' } },
      { id: 'signoff', title: 'Sign-off', question: 'Right?', count: 1, sids: ['class:TrackGeometry'],
        sources: { 'class:TrackGeometry': 'none' } },
    ] },
  ],
};

const GEOMETRY = 'class:TrackGeometry|schema/links';
const SIGNOFF = 'class:TrackGeometry|schema/signoff';
const T1 = 'term:T1|vocabulary/links';

const keys = () => [...document.querySelectorAll('tr.review-table__row')].map((tr) => tr.getAttribute('data-key'));
const rowOf = (key: string) => document.querySelector(`tr[data-key="${key}"]`) as HTMLElement;
const cells = (key: string) => [...rowOf(key).children] as HTMLElement[];
const search = (value: string) => fireEvent.change(screen.getByLabelText('Search'), { target: { value } });
const panel = () => document.getElementById('review-panel');
const openParam = (router: { state: { location: { search: string } } }) => new URLSearchParams(router.state.location.search).get('open');
/** Text a person sees: without the aria-hidden short forms a phone shows instead. */
const visible = (el: Element) => {
  const c = el.cloneNode(true) as Element;
  for (const h of c.querySelectorAll('[aria-hidden="true"]')) h.remove();
  return c.textContent;
};

describe('review queue', () => {
  it('is one table: a row per suggestion, highest priority first', async () => {
    renderAt('/p/proj', fakeBackend(VOTER, { review: REVIEW, index: INDEX }));
    const table = await screen.findByRole('table');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Review queue');
    expect(document.querySelector('.page__lede')).toHaveTextContent(/Each row is a suggested change to the schema/);
    expect(screen.getByTestId('progress').textContent).toBe('4 waiting · 41% settled');
    // No cards: the filters and the table are plain.
    expect(document.querySelector('.card')).toBeNull();
    expect(within(table).getAllByRole('columnheader').map(visible))
      .toEqual(['Item', 'Type', 'Suggested by', 'Status', 'Votes', 'Priority', '']);
    expect(keys()).toEqual([T1, GEOMETRY, SIGNOFF, 'slot:has_edges|schema/links']);
    const first = within(rowOf(T1));
    expect(first.getByRole('link', { name: 'term one' })).toHaveAttribute('href', '/p/proj/subject/term-t1');
    expect(first.getByRole('link', { name: 'Vocabulary: Links' })).toHaveAttribute('href', '/p/proj/review/vocabulary/links');
    expect(first.getByText('open')).toBeInTheDocument();
    expect(first.getByText('9.00')).toBeInTheDocument();
    expect(screen.getByTestId('count')).toHaveTextContent('Showing 4 of 4 suggestions');
    expect([...(screen.getByLabelText('Type') as HTMLSelectElement).options].map((o) => o.textContent))
      .toEqual(['All', 'Suggestion from a person (0)', 'Vocabulary: Links (1)', 'Schema: Outside standards (2)', 'Schema: Sign-off (1)']);
    expect([...(screen.getByLabelText('Status') as HTMLSelectElement).options].map((o) => o.value)).toEqual(['', 'open', 'unreviewed']);
  });

  it('shows each row on one line: kind and module beside the name, the full text as its tooltip', async () => {
    renderAt('/p/proj', fakeBackend(VOTER, { review: REVIEW, index: INDEX }));
    await screen.findByRole('table');
    for (const key of keys()) expect(rowOf(key!).querySelector('div, p, br')).toBeNull();
    const [itemCell] = cells(T1);
    expect(itemCell).toHaveClass('review-table__item');
    expect(within(itemCell).getByText('term · E')).toHaveClass('muted');
    expect(itemCell.title).toBe('term one · term · E\nterm:T1');
    expect(cells(GEOMETRY)[1].title).toBe('Schema: Outside standards');
  });

  it('tints each review type its own way', async () => {
    renderAt('/p/proj', fakeBackend(VOTER, { review: REVIEW, index: INDEX }));
    await screen.findByRole('table');
    expect(rowOf(T1).dataset.tint).toBe('1');
    expect(rowOf(GEOMETRY).dataset.tint).toBe('2');
    expect(rowOf('slot:has_edges|schema/links').dataset.tint).toBe('2');
    expect(rowOf(SIGNOFF).dataset.tint).toBe('3');
  });

  it('says who suggested each row: AI, a check, or nothing flagged', async () => {
    renderAt('/p/proj', fakeBackend(VOTER, { review: REVIEW, index: INDEX }));
    await screen.findByRole('table');
    const by = (key: string) => cells(key)[2];
    expect(within(by(T1)).getByText('AI')).toHaveClass('badge', 'review-table__ai');
    expect(within(by(T1)).getByText('AI').title).toMatch(/^Suggested by AI/);
    expect(by(GEOMETRY)).toHaveTextContent(/^Check$/);
    expect(within(by(SIGNOFF)).getByText('—')).toHaveAttribute('title', 'Nothing flagged; asks for a sign-off');
    // The same item can come from different places in different review types.
    expect(by('slot:has_edges|schema/links')).toHaveTextContent('AI');
    // An index without sources (an older server) shows the dash.
    const old: ReviewIndex = { ...REVIEW, tracks: REVIEW.tracks.map((t) => ({ ...t, types: t.types.map(({ sources: _s, ...ty }) => ty) })) };
    renderAt('/p/proj', fakeBackend(VOTER, { review: old, index: INDEX }));
    await waitFor(() => expect(document.querySelectorAll('table')).toHaveLength(2));
    const second = document.querySelectorAll('table')[1];
    expect([...second.querySelectorAll('td.review-table__by')].map((td) => td.textContent)).toEqual(['—', '—', '—', '—']);
  });

  it('shows the votes on each question, blank when there are none', async () => {
    const questions: Question[] = [{
      sid: 'class:TrackGeometry', review_type: 'schema/links', state: 'open', outcome: null, decision_id: null,
      answers: [], total: 3, stale: 0, mine: null,
    }];
    renderAt('/p/proj', fakeBackend(VOTER, { review: REVIEW, index: INDEX, questions }));
    await screen.findByRole('table');
    await waitFor(() => expect(cells(GEOMETRY)[4]).toHaveTextContent('3'));
    expect(cells(GEOMETRY)[4]).toHaveAttribute('title', '3 votes');
    expect(cells(SIGNOFF)[4].textContent).toBe('');
    expect(cells(T1)[4].textContent).toBe('');
  });

  it('search ignores case, spaces, _ and -, and matches the name, id and module', async () => {
    renderAt('/p/proj', fakeBackend(VOTER, { review: REVIEW, index: INDEX }));
    await screen.findByRole('table');
    const geometry = [GEOMETRY, SIGNOFF, 'slot:has_edges|schema/links'];
    for (const q of ['TrackGeometry', 'trackgeometry', 'track_geometry', 'Track Geometry']) {
      search(q);
      // The class and its field (by its module), then the module, which has nothing waiting.
      expect(keys()).toEqual([...geometry, 'module:track_geometry|none']);
    }
    search('class:trackgeometry');
    expect(keys()).toEqual(geometry.slice(0, 2));
    search('has-edges');
    expect(keys()).toEqual(['slot:has_edges|schema/links']);
    search('zzz');
    expect(screen.getByTestId('empty')).toHaveTextContent('Nothing matches these filters.');
    expect(screen.getByTestId('empty')).not.toHaveClass('card');
    expect(screen.getByTestId('count')).toHaveTextContent('Showing 0 of 4 suggestions');
  });

  it('keeps the filters in the URL, so a filtered view can be linked', async () => {
    const { router } = renderAt('/p/proj?type=schema%2Flinks&status=unreviewed', fakeBackend(VOTER, { review: REVIEW, index: INDEX }));
    await screen.findByRole('table');
    expect(keys()).toEqual(['slot:has_edges|schema/links']);
    expect(screen.getByLabelText('Type')).toHaveValue('schema/links');
    expect(screen.getByLabelText('Status')).toHaveValue('unreviewed');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: '' } });
    expect(keys()).toHaveLength(2);
    expect(router.state.location.search).toBe('?type=schema%2Flinks');
    search('geo');
    expect(new URLSearchParams(router.state.location.search).get('q')).toBe('geo');
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(router.state.location.search).toBe('');
    expect(keys()).toHaveLength(4);
  });

  it('an old link to a type that is gone shows everything', async () => {
    renderAt('/p/proj?type=gone%2Faway', fakeBackend(VOTER, { review: REVIEW, index: INDEX }));
    await screen.findByRole('table');
    expect(keys()).toHaveLength(4);
    expect(screen.getByLabelText('Type')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('shows 100 rows, then more as the end comes into view', async () => {
    const sids = Array.from({ length: 250 }, (_, i) => `term:T${i}`);
    const index: SubjectIndex = Object.fromEntries(sids.map((s, i) => [s, subject({ kind: 'term', name: `T${i}`, score: i })]));
    const review: ReviewIndex = { ...REVIEW, tracks: [{ ...REVIEW.tracks[0], types: [{ ...REVIEW.tracks[0].types[0], sids }] }] };
    renderAt('/p/proj', fakeBackend(VOTER, { review, index }));
    await screen.findByRole('table');
    expect(keys()).toHaveLength(100);
    expect(keys()[0]).toBe('term:T249|vocabulary/links');
    act(() => triggerIntersection());
    await waitFor(() => expect(keys()).toHaveLength(200));
  });
});

describe('answering from the side panel', () => {
  const looksRight = action({ label: 'Looks right' });
  const removeIt = action({ label: 'Remove it', tone: 'danger', confirm: 'Remove this class?' });
  const geometry = item(1, {
    sid: 'class:TrackGeometry', kind: 'class', slug: 'class-trackgeometry', title: 'TrackGeometry', hash: 'h-TrackGeometry',
    container: 'module:track_geometry', container_label: 'track_geometry', actions: [looksRight, removeIt],
  });
  const pages = {
    'schema/links': page([geometry], {
      track: { id: 'schema', title: 'Schema', kinds: ['class'], total: 1 },
      type: { id: 'links', title: 'Outside standards', question: 'Standard?', count: 1 },
    }),
  };
  const votes = [
    { id: 1, sid: 'class:TrackGeometry', review_type: 'schema/links', answer: looksRight.answer, proposal: { verdict: 'keep' },
      comment: 'fine by me', user: { id: 7, name: 'Ada' }, stale: false, former_member: false },
    { id: 2, sid: 'class:TrackGeometry', review_type: 'schema/links', answer: 'gone', proposal: { verdict: 'retire' },
      comment: null, user: { id: 8, name: 'Bo' }, stale: true, former_member: false },
  ] as Vote[];

  it('a row opens its question in a panel at the side; the table does not change', async () => {
    const b = fakeBackend(VOTER, { review: REVIEW, index: INDEX, pages, votes });
    const { router } = renderAt('/p/proj', b);
    await screen.findByRole('table');
    const rowsBefore = document.querySelectorAll('tbody tr').length;
    const answer = within(rowOf(GEOMETRY)).getByRole('button', { name: 'Answer' });
    expect(answer).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(answer);
    const side = await screen.findByRole('complementary', { name: 'Standard?' });
    expect(side).toBe(panel());
    expect(openParam(router)).toBe(GEOMETRY);
    expect(rowOf(GEOMETRY)).toHaveClass('review-table__row--selected');
    expect(answer).toHaveAttribute('aria-expanded', 'true');
    expect(answer).toHaveAttribute('aria-controls', 'review-panel');
    // Nothing is added to the table: the panel is outside it.
    expect(document.querySelectorAll('tbody tr')).toHaveLength(rowsBefore);
    expect(side.closest('table')).toBeNull();
    expect(within(side).getByRole('link', { name: 'Schema: Outside standards' })).toHaveAttribute('href', '/p/proj/review/schema/links');
    expect(b.reviewType).toHaveBeenCalledWith('schema', 'links');
    // Who voted, and what each said, in the words of the buttons.
    const voters = await within(side).findByTestId('voters');
    expect(b.votes).toHaveBeenCalledWith('class:TrackGeometry', 'schema/links');
    expect([...voters.querySelectorAll('li')].map((li) => li.textContent))
      .toEqual(['Ada: Looks right · fine by me', 'Bo: retire (out of date)']);
  });

  it('the panel also offers "Suggest a change", for something none of the buttons say', async () => {
    renderAt(`/p/proj?open=${encodeURIComponent(GEOMETRY)}`, fakeBackend(VOTER, { review: REVIEW, index: INDEX, pages, verdicts: VERDICTS }));
    const side = await screen.findByRole('complementary', { name: 'Standard?' });
    await userEvent.click(within(side).getByRole('button', { name: 'Suggest a change' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Suggest a change: TrackGeometry' })).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Suggest' })).toBeInTheDocument();
  });

  it('the panel lists the voters once: its row has the tally but no "Who voted" of its own', async () => {
    const questions: Question[] = [{
      sid: 'class:TrackGeometry', review_type: 'schema/links', state: 'open', outcome: null, decision_id: null,
      answers: [{ answer: 'a1', count: 2, stale: 0, vote_ids: [1, 2], proposal: { verdict: 'keep', rationale: 'r' } }],
      total: 2, stale: 0, mine: null,
    }];
    renderAt('/p/proj', fakeBackend(VOTER, { review: REVIEW, index: INDEX, pages, votes, questions }));
    await screen.findByRole('table');
    await userEvent.click(within(rowOf(GEOMETRY)).getByRole('button', { name: 'Answer' }));
    const side = await screen.findByRole('complementary', { name: 'Standard?' });
    expect(await within(side).findByTestId('voters')).toBeInTheDocument();
    expect(side.querySelector('.tally')).toHaveTextContent('Votes:');
    expect(within(side).queryByRole('button', { name: 'Who voted' })).toBeNull();
  });

  it('a click in the panel is a vote; the row and the voter list follow', async () => {
    const b = fakeBackend(VOTER, { review: REVIEW, index: INDEX, pages });
    renderAt(`/p/proj?open=${encodeURIComponent(GEOMETRY)}`, b);
    const side = await screen.findByRole('complementary', { name: 'Standard?' });
    expect(await within(side).findByText('No votes yet.')).toBeInTheDocument();
    const loads = b.votes.mock.calls.length;
    await userEvent.click(await within(side).findByRole('button', { name: 'Looks right' }));
    await waitFor(() => expect(b.answer).toHaveBeenCalledTimes(1));
    expect(b.answer.mock.calls[0][0]).toMatchObject({ sid: 'class:TrackGeometry', reviewType: 'schema/links', hash: 'h-TrackGeometry' });
    expect(await within(side).findByText(/Your vote: Looks right/)).toBeInTheDocument();
    // The row says so too, and only for this review type.
    await waitFor(() => expect(rowOf(GEOMETRY).querySelector('.review-table__done')?.textContent).toBe('✓ You voted'));
    expect(rowOf(SIGNOFF).querySelector('.review-table__done')).toBeNull();
    await waitFor(() => expect(b.votes.mock.calls.length).toBeGreaterThan(loads));
  });

  it('one panel at a time: another row replaces it, the same row closes it', async () => {
    const { router } = renderAt('/p/proj', fakeBackend(VOTER, { review: REVIEW, index: INDEX, pages }));
    await screen.findByRole('table');
    await userEvent.click(within(rowOf(GEOMETRY)).getByText('5.00'));
    expect(await screen.findByRole('complementary', { name: 'Standard?' })).toBeInTheDocument();
    await userEvent.click(rowOf(T1).querySelector('td.review-table__by')!);
    expect(await screen.findByRole('complementary', { name: 'Linked?' })).toBeInTheDocument();
    expect(screen.getAllByRole('complementary')).toHaveLength(1);
    expect(document.querySelectorAll('.review-table__row--selected')).toHaveLength(1);
    expect(openParam(router)).toBe(T1);
    await userEvent.click(rowOf(T1).querySelector('td.review-table__by')!);
    expect(panel()).toBeNull();
    expect(openParam(router)).toBeNull();
  });

  it('Esc or the close button closes it; Esc in a confirm closes only the confirm', async () => {
    const { router } = renderAt(`/p/proj?open=${encodeURIComponent(GEOMETRY)}&q=geo`, fakeBackend(VOTER, { review: REVIEW, index: INDEX, pages }));
    const side = await screen.findByRole('complementary', { name: 'Standard?' });
    expect(rowOf(GEOMETRY)).toHaveClass('review-table__row--selected');          // a reload keeps the open row
    await userEvent.click(await within(side).findByRole('button', { name: 'Remove it' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(panel()).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(panel()).toBeNull();
    expect(router.state.location.search).toBe('?q=geo');                         // the filters stay
    await userEvent.click(within(rowOf(GEOMETRY)).getByRole('button', { name: 'Answer' }));
    await userEvent.click(within(await screen.findByRole('complementary')).getByRole('button', { name: 'Close' }));
    expect(panel()).toBeNull();
  });

  it('the filters and the open row are independent', async () => {
    const { router } = renderAt(`/p/proj?open=${encodeURIComponent(GEOMETRY)}`, fakeBackend(VOTER, { review: REVIEW, index: INDEX, pages }));
    await screen.findByRole('complementary', { name: 'Standard?' });
    search('term one');                                                           // the open row is filtered out
    expect(keys()).toEqual([T1]);
    expect(panel()).not.toBeNull();
    expect(openParam(router)).toBe(GEOMETRY);
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(router.state.location.search).toBe(`?open=${encodeURIComponent(GEOMETRY)}`);
  });

  it('clicking a link in a row follows it and opens nothing', async () => {
    const { router } = renderAt('/p/proj', fakeBackend(VOTER, { review: REVIEW, index: INDEX, pages }));
    await screen.findByRole('table');
    await userEvent.click(within(rowOf(T1)).getByRole('link', { name: 'Vocabulary: Links' }));
    expect(router.state.location.pathname).toBe('/p/proj/review/vocabulary/links');
    expect(panel()).toBeNull();
  });
});

const VERDICTS: Verdicts = {
  enum: {
    keep: { label: 'Keep as is', terminal: true },
    edit_description: { label: 'Edit description', terminal: true, operation: { required: { description: 'str' } } },
    rename_enum: { label: 'Rename enum', terminal: true, operation: { required: { name: 'str' } } },
  },
  class: { keep: { label: 'Keep as is', terminal: true } },
};
const PERSON = 'enum:E|subject';
const DESC: VoteProposal = { verdict: 'edit_description', operation: { op: 'edit_description', description: 'Better words.' }, rationale: 'clearer' };
const RENAME: VoteProposal = { verdict: 'rename_enum', operation: { op: 'rename_enum', name: 'Ee' }, rationale: 'shorter' };
const KEEP: VoteProposal = { verdict: 'keep', rationale: 'Leave it as it is.' };
const SUGGESTED: Question = {
  sid: 'enum:E', review_type: 'subject', state: 'open', outcome: null, decision_id: null,
  answers: [
    { answer: 'edit_description.0000abcd', count: 2, stale: 0, vote_ids: [11, 12], proposal: DESC },
    { answer: 'keep', count: 1, stale: 0, vote_ids: [13], proposal: KEEP },
    { answer: 'rename_enum.0000beef', count: 1, stale: 0, vote_ids: [14], proposal: RENAME },
  ],
  total: 4, stale: 0, first_voter: { id: 7, name: 'Ada' }, mine: null,
};
const vote = (id: number, name: string, answer: string, proposal: VoteProposal, comment: string | null = null) => ({
  id, sid: 'enum:E', review_type: 'subject', answer, proposal, comment, user: { id, name }, stale: false, former_member: false,
}) as Vote;
const SUGGESTION_VOTES = [
  vote(11, 'Ada', 'edit_description.0000abcd', DESC),
  vote(12, 'Bo', 'edit_description.0000abcd', DESC),
  vote(13, 'Cy', 'keep', KEEP, 'fine as is'),
  vote(14, 'Di', 'rename_enum.0000beef', RENAME),
];

describe("people's suggestions in the queue", () => {
  const closed: Question = { ...SUGGESTED, sid: 'term:T1', state: 'resolved', outcome: 'decision', decision_id: 'H-0001' };

  it('each open one is a row at the top, with who suggested it and the votes', async () => {
    const { router } = renderAt('/p/proj', fakeBackend(VOTER, { review: REVIEW, index: INDEX, questions: [SUGGESTED, closed] }));
    await screen.findByRole('table');
    expect(keys()).toEqual([PERSON, T1, GEOMETRY, SIGNOFF, 'slot:has_edges|schema/links']);   // a closed one has no row
    const [, type, by, , votes] = cells(PERSON);
    expect(type.textContent).toBe('Suggestion from a person');
    expect(within(type).queryByRole('link')).toBeNull();
    expect(by).toHaveTextContent(/^Ada$/);
    expect(within(by).getByText('Ada')).toHaveAttribute('title', 'Suggested by Ada');
    expect(votes.textContent).toBe('4');
    expect(rowOf(PERSON).dataset.tint).toBe('person');
    expect(screen.getByTestId('count')).toHaveTextContent('Showing 5 of 5 suggestions');
    expect([...(screen.getByLabelText('Type') as HTMLSelectElement).options][1].textContent).toBe('Suggestion from a person (1)');
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'subject' } });
    expect(keys()).toEqual([PERSON]);
    expect(new URLSearchParams(router.state.location.search).get('type')).toBe('subject');
  });

  it('search also lists items with nothing waiting; a click suggests a change, which then tops the queue', async () => {
    const b = fakeBackend(VOTER, { review: REVIEW, index: INDEX, verdicts: VERDICTS });
    renderAt('/p/proj', b);
    await screen.findByRole('table');
    search('enum:e');
    const E = 'enum:E|none';
    expect(keys()).toEqual([T1, E]);                                   // the queue's rows come first
    expect(screen.getByTestId('count')).toHaveTextContent('Showing 1 of 4 suggestions, and 1 other item with no open suggestions');
    expect(cells(E)[1].textContent).toBe('No open suggestions');
    expect(rowOf(E).dataset.tint).toBe('none');
    // Its button, or a click anywhere on it, opens the form; no side panel.
    await userEvent.click(cells(E)[3]);
    const dialog = within(await screen.findByRole('dialog'));
    expect(panel()).toBeNull();
    expect(dialog.getByRole('heading', { name: 'Suggest a change: E' })).toBeInTheDocument();
    expect(dialog.getByTestId('form-latest')).toHaveTextContent('No decision yet.');
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(within(rowOf(E)).getByRole('button', { name: 'Suggest a change' }));
    await userEvent.selectOptions(screen.getByLabelText('Change'), 'edit_description');
    await userEvent.type(screen.getByLabelText('description *'), 'Better words.');
    await userEvent.type(screen.getByLabelText('Reason'), 'clearer');
    await userEvent.click(screen.getByRole('button', { name: 'Suggest' }));
    await waitFor(() => expect(b.answer).toHaveBeenCalledTimes(1));
    expect(b.answer.mock.calls[0][0]).toMatchObject({ sid: 'enum:E', reviewType: 'subject', hash: 'h-E' });
    expect(b.answer.mock.calls[0][0].action.answer).toMatch(/^edit_description\.[0-9a-f]{8}$/);
    expect(b.answer.mock.calls[0][1]).toMatchObject({
      verdict: 'edit_description', operation: { op: 'edit_description', description: 'Better words.' }, rationale: 'clearer',
    });
    await waitFor(() => expect(keys()).toEqual([PERSON, T1]));
    expect(cells(PERSON)[2]).toHaveTextContent('Tester');
  });

  it('a type filter leaves out items with nothing waiting; the status filter applies to them', async () => {
    renderAt('/p/proj?q=enum:e&type=vocabulary%2Flinks', fakeBackend(VOTER, { review: REVIEW, index: INDEX }));
    await screen.findByRole('table');
    expect(keys()).toEqual([T1]);
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'unreviewed' } });
    expect(screen.getByTestId('empty')).toHaveTextContent('Nothing matches these filters.');
  });
});

describe("the side panel for a person's suggestion", () => {
  const open = (b: ReturnType<typeof fakeBackend>) => renderAt(`/p/proj?open=${encodeURIComponent(PERSON)}`, b);

  it('shows each change in plain words, who suggested it and why; Agree repeats it, Disagree keeps the item', async () => {
    const b = fakeBackend(VOTER, { review: REVIEW, index: INDEX, verdicts: VERDICTS, questions: [SUGGESTED], votes: SUGGESTION_VOTES });
    open(b);
    const side = await screen.findByRole('complementary', { name: 'Should we make this change?' });
    expect(within(side).getByText('Suggestion from a person')).toBeInTheDocument();
    expect(within(side).getByRole('link', { name: 'E' })).toHaveAttribute('href', '/p/proj/subject/enum-e');
    const list = await within(side).findByTestId('suggestions');
    const [first, second] = [...list.querySelectorAll('li')];
    expect(first).toHaveTextContent('Suggestion 1: Edit description');
    expect(first).toHaveTextContent('2 votes');
    expect(first).toHaveTextContent('description: Better words.');
    expect(first).toHaveTextContent('Suggested by Ada: clearer');
    expect(second).toHaveTextContent('Suggestion 2: Rename enum');
    expect(second).toHaveTextContent('Suggested by Di: shorter');
    // Keep-as-is is not a change: it is the one Disagree.
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(within(side).getAllByRole('button', { name: 'Agree' })).toHaveLength(2);
    expect(within(side).queryByRole('button', { name: /^Decide/ })).toBeNull();          // not a curator
    expect(within(side).queryByRole('button', { name: 'Close, nothing to do' })).toBeNull();
    const voters = within(side).getByTestId('voters');
    expect([...voters.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Ada: Suggested Edit description (suggestion 1)', 'Bo: Agrees with Edit description (suggestion 1)',
      'Cy: Disagrees: leave it as it is · fine as is', 'Di: Suggested Rename enum (suggestion 2)',
    ]);

    await userEvent.click(within(first).getByRole('button', { name: 'Agree' }));
    await waitFor(() => expect(b.answer).toHaveBeenCalledTimes(1));
    expect(b.answer.mock.calls[0][0]).toMatchObject({
      sid: 'enum:E', reviewType: 'subject', hash: 'h-E', action: { answer: 'edit_description.0000abcd' },
    });
    expect(b.answer.mock.calls[0][1]).toMatchObject({
      subject: 'enum:E', verdict: 'edit_description', operation: DESC.operation, rationale: 'clearer', subject_hashes: { 'enum:E': 'h-E' },
    });
    // My vote is marked on its button, with Retract beside it.
    await waitFor(() => expect(within(first).getByRole('button', { name: 'Agree' })).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.click(within(side).getByRole('button', { name: 'Disagree' }));
    await waitFor(() => expect(b.answer).toHaveBeenCalledTimes(2));
    expect(b.answer.mock.calls[1][0]).toMatchObject({ action: { answer: 'keep' } });
    expect(b.answer.mock.calls[1][1]).toMatchObject({ verdict: 'keep', operation: null });
    await waitFor(() => expect(within(side).getByRole('button', { name: 'Disagree' })).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.click(within(side).getByRole('button', { name: 'Retract' }));
    await waitFor(() => expect(b.undo).toHaveBeenCalledTimes(1));
    expect(b.undo.mock.calls[0][0]).toMatchObject({ vote: { sid: 'enum:E', review_type: 'subject' } });
  });

  it('curators decide the leading change, or another, or close it with nothing to do', async () => {
    const b = fakeBackend(CURATOR, { review: REVIEW, index: INDEX, verdicts: VERDICTS, questions: [SUGGESTED], votes: SUGGESTION_VOTES });
    open(b);
    const side = await screen.findByRole('complementary', { name: 'Should we make this change?' });
    await within(side).findByTestId('suggestions');
    // The leader gets the one primary button; the others a small Decide each.
    expect(within(side).getAllByRole('button', { name: 'Decide' })).toHaveLength(2);
    await userEvent.click(within(side).getByRole('button', { name: 'Decide: Edit description' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Edit description')).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Decide' }));
    await waitFor(() => expect(b.resolve).toHaveBeenCalledTimes(1));
    expect(b.resolve.mock.calls[0][0]).toEqual({ sid: 'enum:E', reviewType: 'subject', outcome: 'decision', fromVote: 11 });
    await userEvent.click(within(side).getByRole('button', { name: 'Close, nothing to do' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByText('Close', { selector: 'button' }));
    await waitFor(() => expect(b.resolve).toHaveBeenCalledTimes(2));
    expect(b.resolve.mock.calls[1][0]).toMatchObject({ sid: 'enum:E', reviewType: 'subject', outcome: 'no_action' });
  });

  it('a decided suggestion says so and takes no more votes', async () => {
    const decided: Question = { ...SUGGESTED, state: 'resolved', outcome: 'decision', decision_id: 'H-0011' };
    const b = fakeBackend(CURATOR, { review: REVIEW, index: INDEX, verdicts: VERDICTS, questions: [decided], votes: SUGGESTION_VOTES,
      decisions: [{ id: 'H-0011', subject: 'enum:E', verdict: 'edit_description', operation: DESC.operation!, rationale: 'clearer',
        also_affects: [], evidence: [], subject_hashes: {}, supersedes: null, decided_by: 'Cora <c@x>', decided_on: '2026-11-18',
        status: 'pending' }] });
    open(b);
    const side = await screen.findByRole('complementary', { name: 'Should we make this change?' });
    expect(await within(side).findByText(/Decided: Edit description \(H-0011\)/)).toBeInTheDocument();
    for (const btn of within(side).getAllByRole('button', { name: /^(Agree|Disagree)$/ })) expect(btn).toBeDisabled();
    expect(within(side).queryByRole('button', { name: 'Close, nothing to do' })).toBeNull();
    expect(within(side).queryByRole('button', { name: 'Suggest a different change' })).toBeNull();
    expect(within(side).getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
  });

  it('another change opens the suggestion form', async () => {
    const b = fakeBackend(VOTER, { review: REVIEW, index: INDEX, verdicts: VERDICTS, questions: [SUGGESTED], votes: SUGGESTION_VOTES });
    open(b);
    const side = await screen.findByRole('complementary', { name: 'Should we make this change?' });
    await userEvent.click(within(side).getByRole('button', { name: 'Suggest a different change' }));
    expect(within(await screen.findByRole('dialog')).getByRole('heading', { name: 'Suggest a change: E' })).toBeInTheDocument();
    // Esc closes the form, not the panel.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(panel()).not.toBeNull();
  });
});

describe('All items is gone', () => {
  it('has no page and no link under More', async () => {
    renderAt('/p/proj/more', fakeBackend(VOTER, { review: REVIEW, index: INDEX }));
    expect(await screen.findByRole('heading', { name: 'More' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'All items' })).toBeNull();
    renderAt('/p/proj/all', fakeBackend(VOTER, { review: REVIEW, index: INDEX }));
    expect(await screen.findByRole('heading', { name: 'Not found' })).toBeInTheDocument();
  });
});
