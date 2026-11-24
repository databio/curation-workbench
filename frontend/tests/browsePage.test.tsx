// Browse and the item pages as a browser: modules by layer, search and Kind
// in the URL, a row's "Suggest a change" dialog, the trail, contents tables
// whose names are links, rules in plain words, and related items before the
// raw fields.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { BackendContext, type Backend } from '../src/api/backend';
import type { Question, ReviewIndex, SubjectIndex, SubjectRecord, SubjectView, Verdicts } from '../src/api/types';
import { NavBar } from '../src/components/NavBar';
import { ToastProvider } from '../src/components/Toast';
import { projectChildren } from '../src/router';
import { createResourceCache, NO_RETRY } from '../src/services/resourceCache';
import { ResourceCacheContext } from '../src/services/resourceCacheContext';
import { CURATOR, fakeBackend, VOTER } from './fakeBackend';
import { renderAt } from './render';

// The account menu needs a signed-in snapgate session; the nav is what these tests read.
vi.mock('../src/snapgate', async (importOriginal) => ({ ...(await importOriginal<object>()), UserMenu: () => null }));

/** The project routes under the nav bar, as the app lays them out. */
function renderWithNav(path: string, backend: Backend) {
  const router = createMemoryRouter([{ path: '/p/:project', element: <><NavBar /><Outlet /></>, children: projectChildren }],
    { initialEntries: [path] });
  render(
    <ToastProvider>
      <ResourceCacheContext.Provider value={createResourceCache({ staleTime: 0, retry: NO_RETRY })}>
        <BackendContext.Provider value={backend}><RouterProvider router={router} /></BackendContext.Provider>
      </ResourceCacheContext.Provider>
    </ToastProvider>,
  );
  return router;
}

const row = (kind: string, name: string, container: string | null, layer: number | null = 2, over = {}) =>
  ({ kind, name, label: name, slug: `${kind}-${name}`.toLowerCase().replace(/_/g, '-'), hash: `h-${name}`, container, layer,
    retired: false, state: 'open' as const, score: 1, ...over });

const INDEX: SubjectIndex = {
  'module:geo': row('module', 'geo', null),
  'module:file': row('module', 'file', null, 3),
  'class:Geo': row('class', 'Geo', 'module:geo'),
  'class:File': row('class', 'File', 'module:file', 3),
  'class:Track': row('class', 'Track', 'module:file', 3),
  'slot:has_edges': row('slot', 'has_edges', 'module:geo'),
  'slot:has_weights': row('slot', 'has_weights', 'module:geo'),
  'slot:value_type': row('slot', 'value_type', 'module:geo'),
  'slot:geo': row('slot', 'geo', 'module:file', 3),
  'slot:file_id': row('slot', 'file_id', 'module:file', 3),
  'enum:ValueType': row('enum', 'ValueType', 'module:geo'),
  'term:T_1': row('term', 'T_1', 'enum:ValueType', 2, { label: 'integer' }),
  'term:T_2': row('term', 'T_2', 'enum:ValueType', 2, { label: 'peaks called', state: 'settled' }),
  'term:T_9': row('term', 'T_9', null, null, { label: 'old peaks', retired: true }),
};

const REVIEW: ReviewIndex = {
  version: 2, title: 'Proj', schema_fingerprint: 'fp', decisions_next_id: 'H-0001', progress: { waiting: 1, percent_settled: 0 },
  more_links: [], tracks: [{ id: 'vocabulary', title: 'Vocabulary', kinds: ['term'], total: 1, types: [
    { id: 'links', title: 'Links', count: 1, sids: ['term:T_2'], sources: { 'term:T_2': 'ai' } },
  ] }],
};
const QUESTIONS: Question[] = [{ sid: 'term:T_2', review_type: 'subject', state: 'open', outcome: null, decision_id: null,
  answers: [], total: 2, stale: 0, mine: null }];
const VERDICTS: Verdicts = {
  term: { keep: { label: 'Keep as is', terminal: true } },
  class: { keep: { label: 'Keep as is', terminal: true } },
};

const rec = (sid: string, payload: Record<string, unknown>, over: Partial<SubjectRecord> = {}): SubjectRecord => {
  const r = INDEX[sid];
  return { sid, kind: r.kind, name: r.name, label: r.label, slug: r.slug!, hash: r.hash, container: r.container, layer: r.layer,
    module: r.container?.startsWith('module:') ? r.container.slice(7) : sid.startsWith('module:') ? r.name : 'geo',
    file: `src/${r.container?.startsWith('module:') ? r.container.slice(7) : 'geo'}.yaml`, payload, ...over };
};
const view = (subject: SubjectRecord, over: Partial<SubjectView> = {}): SubjectView => ({
  subject, status: { state: 'open', score: 1, open_findings: [] }, findings: [], decisions: [],
  aliases: { forward: null, former: [] }, prompts: [], panels: [], browse: null, votes: [], ...over,
});

const RULE = { preconditions: { slot_conditions: { has_edges: { equals_number: true } } },
  postconditions: { slot_conditions: { has_weights: { required: true } } } };
const GEO = view(rec('class:Geo', {
  description: 'Shape of the track.', slots: ['has_edges', 'has_weights', 'value_type'], rules: [RULE, { postconditions: { none_of: [] } }],
}, { referenced_by: ['slot:geo'], inherited_by: [] }), {
  linked: {
    'slot:has_edges': rec('slot:has_edges', { range: 'boolean', required: true, description: 'Linked across positions.' }),
    'slot:has_weights': rec('slot:has_weights', { range: 'boolean' }),
    'slot:value_type': rec('slot:value_type', { range: 'ValueType', recommended: true }),
    'slot:geo': rec('slot:geo', { range: 'Geo' }, { used_by: ['Track'] }),
  },
});
const TRACK = view(rec('class:Track', { is_a: 'File', slots: ['geo'] }), {
  linked: {
    'class:File': rec('class:File', { slots: ['file_id'] }),
    'slot:geo': rec('slot:geo', { range: 'Geo', recommended: true }, { used_by: ['Track'] }),
    'slot:file_id': rec('slot:file_id', { range: 'string', required: true, identifier: true }),
  },
});
const VALUES = view(rec('enum:ValueType', { description: 'Kinds of value.', members: ['T_1', 'T_2'] },
  { members: ['term:T_1', 'term:T_2'], referenced_by: ['slot:value_type'] }), {
  linked: {
    'term:T_1': rec('term:T_1', { label: 'integer', description: 'Whole numbers.' }),
    'term:T_2': rec('term:T_2', { label: 'peaks called' }),
    'slot:value_type': rec('slot:value_type', { range: 'ValueType' }, { used_by: ['Geo'] }),
  },
});
const TERM = view(rec('term:T_1', { label: 'integer', enum: 'ValueType', description: 'Whole numbers.', see_also: ['T_2', 'x:1'] }));
const MODULE = view(rec('module:geo', { title: 'Geometry', imports: ['linkml:types', 'file'] },
  { members: ['class:Geo', 'enum:ValueType', 'slot:has_edges', 'slot:has_weights', 'slot:value_type'] }), {
  linked: { 'class:Geo': GEO.subject, 'slot:has_edges': GEO.linked!['slot:has_edges'] },
});
const SLOT = view(rec('slot:value_type', { range: 'ValueType', multivalued: true, description: 'The kind of value.' },
  { used_by: ['Geo'], inherited_by: [] }), { linked: { 'enum:ValueType': VALUES.subject } });
const VIEWS: Record<string, SubjectView> = {
  'class:Geo': GEO, 'class:Track': TRACK, 'enum:ValueType': VALUES, 'term:T_1': TERM, 'module:geo': MODULE, 'slot:value_type': SLOT,
};

function backend(can = CURATOR) {
  const b = fakeBackend(can, { index: INDEX, review: REVIEW, questions: QUESTIONS, verdicts: VERDICTS });
  (b.subject as unknown as Mock<(sid: string) => Promise<SubjectView>>).mockImplementation(async (sid) => VIEWS[sid] ?? view(rec(sid, {})));
  return b;
}

const hrefs = (el: HTMLElement) => within(el).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);
/** No boxed cards and nothing that folds open in place, on the page (the nav's More menu is a dropdown). */
const noCardsOrFolds = () => expect(document.querySelector('.page')!.querySelector('.card, .type-card, details')).toBeNull();

describe('browse page', () => {
  it('is in the nav between the Review queue and Approved, and lists modules by layer', async () => {
    renderWithNav('/p/proj/browse', backend());
    expect(await screen.findByRole('heading', { name: 'Browse' })).toBeInTheDocument();
    const words = within(document.querySelector<HTMLElement>('.nav__links')!).getAllByRole('link').map((a) => a.textContent);
    expect(words.indexOf('Browse')).toBe(words.indexOf('Review queue') + 1);
    expect(words[words.indexOf('Browse') + 1]).toMatch(/^Approved/);
    noCardsOrFolds();
    const table = screen.getByTestId('modules');
    expect([...table.querySelectorAll('tbody')].map((t) => t.querySelector('th')?.textContent)).toEqual(['Layer 2 1 module', 'Layer 3 1 module']);
    const geo = within(table.querySelector<HTMLElement>('tr[data-sid="module:geo"]')!);
    expect(hrefs(geo.getAllByRole('cell')[0])).toEqual([['geo', '/p/proj/subject/module-geo']]);
    expect(hrefs(geo.getAllByRole('cell')[1])).toEqual([['Geo', '/p/proj/subject/class-geo']]);
    expect(hrefs(geo.getAllByRole('cell')[2])).toEqual([['ValueType', '/p/proj/subject/enum-valuetype']]);
    expect(geo.getAllByRole('cell')[3]).toHaveTextContent('3');                 // fields
    expect(within(table.querySelector<HTMLElement>('tr[data-sid="module:file"]')!).getAllByRole('cell')[1])
      .toHaveTextContent('File and Track');
  });

  it('searches like the queue, filters by kind, and keeps both in the URL', async () => {
    const { router } = renderAt('/p/proj/browse?q=peaks', backend());
    const results = await screen.findByTestId('results');
    expect(screen.queryByTestId('modules')).toBeNull();
    const rows = within(results).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.dataset.sid)).toEqual(['term:T_2', 'term:T_9']);   // "peaks called" starts with the search
    const [called] = rows.map((r) => within(r));
    expect(called.getAllByRole('cell').map((c) => c.textContent)).toEqual(
      ['peaks called', 'value', 'ValueType', 'settled', '2', 'Suggest a changeSuggest']);
    expect(called.getByRole('link', { name: 'ValueType' })).toHaveAttribute('href', '/p/proj/subject/enum-valuetype');
    // A person's suggestion and a review type: 2 rows in the queue, filtered to the item.
    expect(called.getByRole('link', { name: '2' })).toHaveAttribute('href', `/p/proj?${new URLSearchParams({ q: 'term:T_2' })}`);
    // A retired item takes no suggestions.
    expect(within(rows[1]).getByRole('button', { name: /Suggest/ })).toBeDisabled();
    expect(rows[1]).toHaveTextContent('retired');
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'class' } });
    expect(router.state.location.search).toBe('?q=peaks&kind=class');
    expect(await screen.findByTestId('empty')).toHaveTextContent('Nothing matches.');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: '' } });
    await waitFor(() => expect(within(screen.getByTestId('results')).getAllByRole('row').slice(1).map((r) => r.dataset.sid))
      .toEqual(['class:File', 'class:Geo', 'class:Track']));
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(router.state.location.search).toBe('');
    expect(await screen.findByTestId('modules')).toBeInTheDocument();
  });

  it('opens "Suggest a change" in a dialog over the page, from a row', async () => {
    const b = backend(VOTER);
    const { router } = renderAt('/p/proj/browse?q=integer', b);
    const results = await screen.findByTestId('results');
    await userEvent.click(within(results).getByRole('button', { name: /Suggest/ }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Suggest a change: integer' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/p/proj/browse');               // still on Browse
    await userEvent.selectOptions(dialog.getByLabelText('Change'), 'keep');
    await userEvent.type(dialog.getByLabelText('Reason'), 'Fine.');
    await userEvent.click(dialog.getByRole('button', { name: 'Suggest' }));
    await waitFor(() => expect(b.answer).toHaveBeenCalled());
    expect(b.answer.mock.calls[0][0]).toMatchObject({ sid: 'term:T_1', reviewType: 'subject', hash: 'h-T_1' });
  });
});

describe('item pages as a browser', () => {
  it('a class: trail, its fields as a table of links, rules in words, related items before all fields', async () => {
    const { router } = renderAt('/p/proj/subject/class-geo', backend());
    expect(await screen.findByRole('heading', { name: 'Geo' })).toBeInTheDocument();
    noCardsOrFolds();
    expect(screen.getByTestId('trail')).toHaveTextContent('geo.yaml › Geo');
    expect(hrefs(screen.getByTestId('trail'))).toEqual([['geo.yaml', '/p/proj/subject/module-geo']]);
    expect(screen.getByTestId('description')).toHaveTextContent('Shape of the track.');
    const fields = screen.getByTestId('contents');
    const rows = within(fields).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(rows).toEqual([
      ['has_edgesLinked across positions.', 'boolean', 'required'],
      ['has_weights', 'boolean', 'optionalrule 1 can require it'],
      ['value_type', 'ValueType', 'recommended'],
    ]);
    expect(within(fields).getByRole('link', { name: 'has_edges' })).toHaveAttribute('href', '/p/proj/subject/slot-has-edges');
    expect(within(fields).getByRole('link', { name: 'ValueType' })).toHaveAttribute('href', '/p/proj/subject/enum-valuetype');
    const rules = screen.getByTestId('rules');
    const items = within(rules).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent(/^has_weights is required when has_edges is true\.$/);
    expect(within(items[0]).getByRole('link', { name: 'has_edges' })).toHaveAttribute('href', '/p/proj/subject/slot-has-edges');
    expect(items[1]).toHaveTextContent('{"postconditions":{"none_of":[]}}');      // no words for it: compact data
    // Related items come before All fields; the field that points here is a link, its class too (from `linked`).
    const rel = screen.getByTestId('relations');
    expect(rel).toHaveTextContent('Used bythe geo field in Track');
    expect(rel.compareDocumentPosition(screen.getByTestId('all-fields')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fields.compareDocumentPosition(rel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // All fields: the slot names are links too.
    const all = screen.getByTestId('all-fields');
    expect(within(all).getByRole('link', { name: 'has_weights' })).toHaveAttribute('href', '/p/proj/subject/slot-has-weights');
    // Follow a field to its page.
    await userEvent.click(within(fields).getByRole('link', { name: 'value_type' }));
    expect(router.state.location.pathname).toBe('/p/proj/subject/slot-value-type');
    expect(await screen.findByRole('heading', { name: 'value_type' })).toBeInTheDocument();
  });

  it('a class that builds on another lists the inherited fields under it', async () => {
    renderAt('/p/proj/subject/class-track', backend());
    await screen.findByRole('heading', { name: 'Track' });
    const fields = screen.getByTestId('contents');
    expect(within(fields).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual([
      'geoGeorecommended', 'From File, which this class builds on', 'file_idstringrequired, identifier',
    ]);
    expect(within(screen.getByTestId('relations')).getByRole('link', { name: 'File' })).toHaveAttribute('href', '/p/proj/subject/class-file');
  });

  it('a field: its range, whether it is required, and the classes that use it', async () => {
    renderAt('/p/proj/subject/slot-value-type', backend());
    await screen.findByRole('heading', { name: 'value_type' });
    const field = screen.getByTestId('contents');
    expect(within(field).getAllByRole('row').map((r) => r.textContent)).toEqual([
      'Rangelist of ValueTypevalue list: Kinds of value.', 'Required?optional', 'How manya list of values', 'Used inGeo',
    ]);
    expect(within(field).getByRole('link', { name: 'Geo' })).toHaveAttribute('href', '/p/proj/subject/class-geo');
    expect(screen.getByTestId('relations')).not.toHaveTextContent('Used in');    // said above, not again
  });

  it('a value list: its values with label, id and description; a value: its trail and links', async () => {
    renderAt('/p/proj/subject/enum-valuetype', backend());
    await screen.findByRole('heading', { name: 'ValueType' });
    const values = screen.getByTestId('contents');
    expect(within(values).getAllByRole('row').slice(1).map((r) => r.textContent))
      .toEqual(['integerT_1Whole numbers.', 'peaks calledT_2—']);
    await userEvent.click(within(values).getByRole('link', { name: 'integer' }));
    expect(await screen.findByRole('heading', { name: 'integer' })).toBeInTheDocument();
    expect(hrefs(screen.getByTestId('trail'))).toEqual([['geo.yaml', '/p/proj/subject/module-geo'], ['ValueType', '/p/proj/subject/enum-valuetype']]);
    expect(screen.getByTestId('trail')).toHaveTextContent('geo.yaml › ValueType › integer');
    const rel = screen.getByTestId('relations');
    expect(rel).toHaveTextContent('See alsopeaks called and x:1');
    expect(within(rel).getByRole('link', { name: 'peaks called' })).toHaveAttribute('href', '/p/proj/subject/term-t-2');
    expect(screen.queryByTestId('contents')).toBeNull();
  });

  it('a module: what it defines, and its imports as links', async () => {
    renderAt('/p/proj/subject/module-geo', backend());
    await screen.findByRole('heading', { name: 'geo' });
    expect(screen.getByRole('banner')).toHaveTextContent('Geometry');
    const contents = screen.getByTestId('contents');
    expect(within(contents).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual([
      'GeoclassShape of the track.', 'ValueTypevalue list—', 'has_edgesfieldLinked across positions.', 'has_weightsfield—',
      'value_typefield—',
    ]);
    const rel = screen.getByTestId('relations');
    expect(rel).toHaveTextContent('Importslinkml:types and file');
    expect(within(rel).getByRole('link', { name: 'file' })).toHaveAttribute('href', '/p/proj/subject/module-file');
    expect(rel).not.toHaveTextContent('Contains');
  });

  it('keeps "Suggest a change" first and lists open suggestions with links to the queue', async () => {
    renderAt('/p/proj/subject/term-t-2', backend());
    await screen.findByRole('heading', { name: 'peaks called' });
    const suggest = screen.getByRole('button', { name: 'Suggest a change' });
    const open = screen.getByTestId('open-suggestions');
    expect(suggest.compareDocumentPosition(screen.getByTestId('all-fields')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(hrefs(open)).toEqual([
      ['Suggestion from a person', `/p/proj?${new URLSearchParams({ q: 'term:T_2', open: 'term:T_2|subject' })}`],
      ['Vocabulary: Links', `/p/proj?${new URLSearchParams({ q: 'term:T_2', open: 'term:T_2|vocabulary/links' })}`],
    ]));
    await userEvent.click(suggest);
    expect(within(await screen.findByRole('dialog')).getByRole('heading', { name: 'Suggest a change: peaks called' })).toBeInTheDocument();
  });

  it('lights Browse in the nav on item pages', async () => {
    renderWithNav('/p/proj/subject/class-geo', backend());
    await screen.findByRole('heading', { name: 'Geo' });
    expect(screen.getByRole('link', { name: 'Browse' })).toHaveClass('nav__link--active');
    expect(screen.getByRole('link', { name: 'Review queue' })).not.toHaveClass('nav__link--active');
  });
});
