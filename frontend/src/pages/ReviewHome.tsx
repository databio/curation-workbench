// Review queue: one short sentence, one progress line, filters (kept in the
// URL), then one table with a line per item and review type, each row tinted
// by its type. People's suggestions (open questions on `subject`) come first,
// then the machine's, highest priority first. A search also lists the items it
// matches that have no row (settled ones), each with a "Suggest a change"
// button, so any item can be found and a change suggested. A row opens the
// side panel (ReviewPanel) with its question and answers; the open row is in
// the URL too (`?open=<key>`).
import '../styles/review-queue.css';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useBackend } from '../api/backend';
import type { Answer, Decision, Question, ReviewIndex, SubjectIndex, SuggestedBy } from '../api/types';
import { SuggestForm } from '../components/DecisionControl';
import { LazyList } from '../components/LazyList';
import { QueryState } from '../components/QueryState';
import type { RowState } from '../components/ReviewItem';
import { type PanelRow, PERSON_QUESTION, PERSON_TITLE, ReviewPanel, SUBJECT } from '../components/ReviewPanel';
import { StateChip } from '../components/StateChip';
import { nameOf, SubjectLink } from '../components/SubjectLink';
import { useChanged, useDecisions, useQuestions, useReview, useSubjectIndex, useVerdicts } from '../hooks/useData';
import { useInvalidateResources } from '../hooks/useResource';
import { kindOfSid } from '../lib/draft';
import { browsePath, typePath } from '../lib/paths';
import { fold, hayOf } from '../lib/search';

/** The Type of a row the search found that has nothing waiting. */
export const NO_SUGGESTIONS = 'No open suggestions';

/** One table row: an item and one kind of review it needs. */
export interface HomeRow extends PanelRow {
  /** `<sid>|<track>/<type>`, `<sid>|subject` (a person's suggestion) or `<sid>|none` (found by search). */
  key: string;
  kind: string;
  container: string | null;
  state: string;
  score: number;
  /** Who suggested the change: from the row's findings, or a person. */
  source: SuggestedBy | 'person';
  /** The person who first suggested it (`source: 'person'`). */
  by?: string;
  /** The row's background tint: 1 to 10 for a review type, `person`, or `none`. */
  tint: number | 'person' | 'none';
  /** Name, SID and container, lowercased with spaces, `_` and `-` removed. */
  hay: string;
  /** Found by search, with nothing waiting: its button suggests a change. */
  extra?: boolean;
}

/** How many different review type tints there are (tokens.css `--tint-1` to `--tint-10`). */
export const TINTS = 10;

export { fold };

/** The fields every row of one item shares. */
function itemFields(sid: string, index: SubjectIndex | undefined) {
  const r = index?.[sid];
  const container = r?.container ?? null;
  return { sid, kind: r?.kind ?? kindOfSid(sid), container, state: r?.state ?? 'unknown', score: r?.score ?? 0, hay: hayOf(sid, index) };
}

const byScore = (a: HomeRow, b: HomeRow) => b.score - a.score || (a.sid < b.sid ? -1 : a.sid > b.sid ? 1 : 0);

/** Every (item, review type) pair in the review index, highest priority first. */
export function homeRows(review: ReviewIndex, index: SubjectIndex | undefined): HomeRow[] {
  const out: HomeRow[] = [];
  let n = 0;
  for (const t of review.tracks) {
    for (const ty of t.types) {
      const tint = (n++ % TINTS) + 1;
      for (const sid of ty.sids ?? []) {
        out.push({
          ...itemFields(sid, index), key: `${sid}|${t.id}/${ty.id}`,
          track: t.id, type: ty.id, reviewType: `${t.id}/${ty.id}`, typeTitle: `${t.title}: ${ty.title}`,
          question: ty.question, source: ty.sources?.[sid] ?? 'none', tint,
        });
      }
    }
  }
  // Stable: an item's rows stay together, in the index's type order.
  return out.sort(byScore);
}

/** The panel row of a person's suggestion on `sid`. */
const personPanel = (sid: string): PanelRow => ({
  sid, track: '', type: '', reviewType: SUBJECT, typeTitle: PERSON_TITLE, question: PERSON_QUESTION,
});

/** One row per open question on `subject` (people's suggestions), highest priority first. */
export function personRows(questions: Question[] | undefined, index: SubjectIndex | undefined): HomeRow[] {
  return (questions ?? [])
    .filter((q) => q.review_type === SUBJECT && q.state === 'open' && q.total + q.stale > 0)
    .map((q): HomeRow => ({
      ...itemFields(q.sid, index), ...personPanel(q.sid), key: `${q.sid}|${SUBJECT}`,
      source: 'person', by: q.first_voter?.name ?? '', tint: 'person',
    }))
    .sort(byScore);
}

/**
 * The items `q` matches that have no row (`have`): settled ones the queue
 * leaves out. A name that is the search, then one that starts with it, then
 * the rest, by name. Retired items take no suggestions, so they are left out.
 */
export function extraRows(index: SubjectIndex | undefined, have: Set<string>, q: string): HomeRow[] {
  const f = fold(q);
  if (!f || !index) return [];
  const out: (HomeRow & { rank: number; name: string })[] = [];
  for (const [sid, r] of Object.entries(index)) {
    if (r.retired || have.has(sid)) continue;
    const fields = itemFields(sid, index);
    if (!fields.hay.includes(f)) continue;
    const name = fold(nameOf(sid, index));
    out.push({
      ...fields, key: `${sid}|none`, track: '', type: '', reviewType: '', typeTitle: NO_SUGGESTIONS,
      source: 'none', tint: 'none', extra: true, name, rank: name === f ? 0 : name.startsWith(f) ? 1 : 2,
    });
  }
  return out.sort((a, b) => a.rank - b.rank || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(({ rank: _r, name: _n, ...row }) => row);
}

export interface HomeFilters {
  q: string;
  type: string;
  status: string;
}

export function filterRows(rows: HomeRow[], f: HomeFilters): HomeRow[] {
  const q = fold(f.q);
  return rows.filter((r) => (!f.type || r.reviewType === f.type) && (!f.status || r.state === f.status) && (!q || r.hay.includes(q)));
}

const COLUMNS = 7;
const EMPTY: RowState = {};

/** What I (or a curator) did on this row's question, in a few words. */
function doneText(q: Question | undefined): string {
  if (!q) return '';
  if (q.state === 'resolved') return q.outcome === 'no_action' ? 'Closed' : 'Decided';
  return q.mine && !q.mine.stale ? 'You voted' : '';
}

/**
 * The "Suggested by" cell: a flagged AI badge, "Check" (a fixed rule in the
 * code), the name of the person who suggested it, or a dash when nothing was
 * flagged.
 */
export function SuggestedByCell({ source, by }: { source: SuggestedBy | 'person'; by?: string }) {
  switch (source) {
    case 'ai':
      return (
        <span className="badge review-table__ai" title="Suggested by AI: matched by meaning (embedding similarity). Check it with care.">
          AI
        </span>
      );
    case 'check':
      return <span title="Suggested by a check: a fixed rule in the code">Check</span>;
    case 'person':
      return <span className="review-table__person" title={`Suggested by ${by || 'a person'}`}>{by || 'A person'}</span>;
    case 'none':
      return <span className="muted" title="Nothing flagged; asks for a sign-off">—</span>;
    default:
      return <span className="review-table__person" title={`Suggested by ${String(source)}`}>{String(source)}</span>;
  }
}

const Row = memo(function Row({ row, index, selected, done, votes, canSuggest, onToggle, onSuggest }: {
  row: HomeRow;
  index: SubjectIndex | undefined;
  selected: boolean;
  done: string;
  votes: number;
  /** A team member: the row's "Suggest a change" works. */
  canSuggest: boolean;
  onToggle: (key: string) => void;
  onSuggest: (sid: string) => void;
}) {
  const { project } = useBackend();
  const where = [row.kind, row.container ? nameOf(row.container, index) : ''].filter(Boolean).join(' · ');
  const open = () => {
    if (!row.extra) onToggle(row.key);
    else if (canSuggest) onSuggest(row.sid);
  };
  return (
    <tr className={`review-table__row${selected ? ' review-table__row--selected' : ''}`} data-key={row.key} data-tint={row.tint}
      onClick={(e) => {
        // Links and buttons do their own thing; selecting text is not a click.
        if ((e.target as HTMLElement).closest('a, button, input, select, textarea')) return;
        if (window.getSelection?.()?.toString()) return;
        open();
      }}>
      <td className="review-table__item" title={`${nameOf(row.sid, index)} · ${where}\n${row.sid}`}>
        <SubjectLink sid={row.sid} index={index} className="font-semibold" />
        <span className="review-table__where muted">{where}</span>
      </td>
      <td className="review-table__type hidden sm:table-cell" title={row.typeTitle}>
        {row.extra ? <span className="muted">{row.typeTitle}</span>
          : row.source === 'person' ? row.typeTitle
            : <Link to={typePath(project.slug, row.track, row.type)}>{row.typeTitle}</Link>}
      </td>
      <td className="review-table__fit review-table__by" data-source={row.source}>
        {row.extra ? <span className="muted">—</span> : <SuggestedByCell source={row.source} by={row.by} />}
      </td>
      <td className="review-table__fit">
        <span className="review-table__status">
          <StateChip sid={row.sid} index={index} />
          {/* On a phone, just the tick (the words are its tooltip). */}
          {done ? <span className="review-table__done" title={done}>✓<span className="review-table__wide"> {done}</span></span> : null}
        </span>
      </td>
      <td className="table__num review-table__fit tabular hidden sm:table-cell" title={votes ? `${votes} vote${votes === 1 ? '' : 's'}` : 'No votes yet'}>
        {votes || ''}
      </td>
      <td className="table__num review-table__fit tabular hidden sm:table-cell"
        title={row.source === 'person' ? 'Priority: higher comes first. Suggestions from people come before the rest.' : 'Priority: higher comes first'}>
        {row.score.toFixed(2)}
      </td>
      <td className="table__num review-table__fit">
        {row.extra ? (
          <button type="button" className="btn btn--sm" disabled={!canSuggest}
            title={canSuggest ? undefined : 'Only team members can suggest changes'} onClick={() => onSuggest(row.sid)}>
            <span className="review-table__wide">Suggest a change</span>
            <span className="review-table__narrow" aria-hidden="true">Suggest</span>
          </button>
        ) : (
          <button type="button" className="btn btn--sm" aria-label="Answer" aria-expanded={selected}
            aria-controls={selected ? 'review-panel' : undefined} onClick={() => onToggle(row.key)}>
            <span className="review-table__wide">Answer</span>
            <span className="review-table__narrow" aria-hidden="true">›</span>
          </button>
        )}
      </td>
    </tr>
  );
});

/** `<sid>|<track>/<type>` back into its parts (SIDs may hold `/`, not `|`). */
function parseKey(key: string): { sid: string; track: string; type: string } | null {
  const bar = key.lastIndexOf('|');
  const slash = key.indexOf('/', bar + 1);
  if (bar <= 0 || slash < 0) return null;
  return { sid: key.slice(0, bar), track: key.slice(bar + 1, slash), type: key.slice(slash + 1) };
}

export default function ReviewHome() {
  const { project, can } = useBackend();
  const review = useReview();
  const index = useSubjectIndex();
  const questions = useQuestions();
  const decisions = useDecisions();
  const verdicts = useVerdicts();
  const changed = useChanged();
  const invalidate = useInvalidateResources();
  const [params, setParams] = useSearchParams();
  // The item the suggestion form is for; kept after the dialog closes, so its draft stays.
  const [suggest, setSuggest] = useState<{ sid: string; open: boolean } | null>(null);
  // setParams changes on every navigation; the rows' callbacks must not.
  const setParamsRef = useRef(setParams);
  setParamsRef.current = setParams;
  const rv = review.data;
  const canSuggest = can.vote || can.decide;

  const machine = useMemo(() => (rv ? homeRows(rv, index.data) : []), [rv, index.data]);
  const people = useMemo(() => personRows(questions.data, index.data), [questions.data, index.data]);
  const rows = useMemo(() => [...people, ...machine], [people, machine]);
  const have = useMemo(() => new Set(rows.map((r) => r.sid)), [rows]);
  const typeOptions = useMemo(() => [
    { value: SUBJECT, label: PERSON_TITLE, count: people.length },
    ...(rv?.tracks ?? []).flatMap((t) => t.types.map((ty) => ({
      value: `${t.id}/${ty.id}`, label: `${t.title}: ${ty.title}`, count: ty.sids?.length ?? ty.count,
    }))),
  ], [rv, people.length]);

  const q = params.get('q') ?? '';
  const found = useMemo(() => extraRows(index.data, have, q), [index.data, have, q]);
  const states = useMemo(() => [...new Set([...rows, ...found].map((r) => r.state))].sort(), [rows, found]);

  // A value in the URL that no longer exists (an old link) counts as "All".
  const typeParam = params.get('type') ?? '';
  const statusParam = params.get('status') ?? '';
  const f: HomeFilters = {
    q,
    type: typeOptions.some((o) => o.value === typeParam) ? typeParam : '',
    status: states.includes(statusParam) ? statusParam : '',
  };
  const shown = filterRows(rows, f);
  // Items with nothing waiting belong to no type: a type filter leaves them out.
  const extras = f.type ? [] : found.filter((r) => !f.status || r.state === f.status);
  const listed = [...shown, ...extras];
  const filtered = !!(f.q || f.type || f.status);

  const setFilter = (k: keyof HomeFilters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = e.target.value;
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (value) next.set(k, value);
      else next.delete(k);
      return next;
    }, { replace: true });
  };
  const clearFilters = () => setParams((p) => {
    const next = new URLSearchParams();
    const open = p.get('open');
    if (open) next.set('open', open);
    return next;
  }, { replace: true });

  // The row open in the side panel: one at a time, kept in the URL.
  const openKey = params.get('open') ?? '';
  const panelRow = useMemo((): PanelRow | null => {
    const row = rows.find((r) => r.key === openKey);
    if (row) return row;
    // Not in the table (decided since the queue was built): still show it.
    if (openKey.endsWith(`|${SUBJECT}`)) return personPanel(openKey.slice(0, -SUBJECT.length - 1));
    const k = parseKey(openKey);
    const t = rv?.tracks.find((x) => x.id === k?.track);
    const ty = t?.types.find((x) => x.id === k?.type);
    if (!k || !t || !ty) return null;
    return { ...k, reviewType: `${t.id}/${ty.id}`, typeTitle: `${t.title}: ${ty.title}`, question: ty.question };
  }, [rows, rv, openKey]);

  const onToggle = useCallback((key: string) => setParamsRef.current((p) => {
    const next = new URLSearchParams(p);
    if (p.get('open') === key) next.delete('open');
    else next.set('open', key);
    return next;
  }, { replace: true }), []);
  const onClose = useCallback(() => {
    let closed = '';
    setParamsRef.current((p) => {
      closed = p.get('open') ?? '';
      const next = new URLSearchParams(p);
      next.delete('open');
      return next;
    }, { replace: true });
    // Back to the row's Answer button, if it is on screen.
    const tr = [...document.querySelectorAll<HTMLElement>('tr.review-table__row')].find((el) => el.dataset.key === closed);
    tr?.querySelector('button')?.focus({ preventScroll: true });
  }, []);
  const onSuggest = useCallback((sid: string) => setSuggest({ sid, open: true }), []);

  const byKey = useMemo(() => {
    const m = new Map<string, Question>();
    for (const x of questions.data ?? []) m.set(`${x.sid}|${x.review_type}`, x);
    return m;
  }, [questions.data]);
  const decisionById = useMemo(() => new Map<string, Decision>((decisions.data ?? []).map((d) => [d.id, d])), [decisions.data]);
  // Built once per load of questions and decisions, not on every render (ReviewItem is memoized).
  const rowStates = useMemo(() => {
    const m = new Map<string, RowState>();
    for (const [k, x] of byKey) m.set(k, { question: x, mine: x.mine ?? null, resolved: x.decision_id ? decisionById.get(x.decision_id) ?? null : null });
    return m;
  }, [byKey, decisionById]);

  const onChanged = useCallback((_sid: string, _a: Answer | null) => {
    changed();
    invalidate([project.slug, 'votes']);
  }, [changed, invalidate, project.slug]);

  const suggestRec = suggest ? index.data?.[suggest.sid] : undefined;

  return (
    // Wait for the questions too: people's suggestions go at the top, and
    // must not push the table down once it is showing.
    <QueryState isPending={review.isPending || index.isPending || questions.isPending} error={review.error || index.error}
      onRetry={() => { void review.refetch(); void index.refetch(); }}>
      {rv ? (
        <div className="page">
          <div>
            <h1 className="m-0">Review queue</h1>
            <p className="page__lede mt-2 mb-0">
              Each row is a suggested change to the schema, from a person or a machine: you answer it, and a curator decides.
              Search finds every item, so you can suggest a change to any of them. To look through the whole
              schema, use <Link to={browsePath(project.slug)}>Browse</Link>.
            </p>
            <p className="muted text-sm mt-1 mb-0 tabular" data-testid="progress">
              {rv.progress.waiting} waiting · {Math.round(rv.progress.percent_settled)}% settled
            </p>
          </div>

          <form className="filters review-queue__filters" role="search" onSubmit={(e) => e.preventDefault()}>
            <label className="filters__field filters__field--grow">
              <span className="muted text-xs">Search</span>
              <input type="search" className="form__input" aria-label="Search" placeholder="Name, id or module"
                value={f.q} onChange={setFilter('q')} />
            </label>
            <label className="filters__field">
              <span className="muted text-xs">Type</span>
              <select className="form__input" aria-label="Type" value={f.type} onChange={setFilter('type')}>
                <option value="">All</option>
                {typeOptions.map((o) => <option key={o.value} value={o.value}>{o.label} ({o.count})</option>)}
              </select>
            </label>
            <label className="filters__field">
              <span className="muted text-xs">Status</span>
              <select className="form__input" aria-label="Status" value={f.status} onChange={setFilter('status')}>
                <option value="">All</option>
                {states.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </form>

          <p className="muted text-sm m-0 tabular">
            <span data-testid="count">
              Showing {shown.length} of {rows.length} suggestions
              {extras.length ? `, and ${extras.length} other item${extras.length === 1 ? '' : 's'} with no open suggestions` : ''}
            </span>
            {filtered ? (
              <>
                {' · '}
                <button type="button" className="link-button" onClick={clearFilters}>
                  Clear filters
                </button>
              </>
            ) : null}
          </p>

          {listed.length === 0 ? (
            <p className="query-state m-0" data-testid="empty">
              {rows.length === 0 && !filtered ? 'Nothing is waiting for review.' : 'Nothing matches these filters.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="table review-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="hidden sm:table-cell">Type</th>
                    <th title="Who suggested this change">
                      <span className="review-table__wide">Suggested by</span>
                      <span className="review-table__narrow" aria-hidden="true">By</span>
                    </th>
                    <th>Status</th>
                    <th className="table__num hidden sm:table-cell" title="Votes on this question">Votes</th>
                    <th className="table__num hidden sm:table-cell">Priority</th>
                    <th aria-label="Answer" />
                  </tr>
                </thead>
                <LazyList as="tbody" columns={COLUMNS} pageSize={100} items={listed} keyOf={(r) => r.key}
                  resetKey={`${f.q}|${f.type}|${f.status}`}
                  render={(r) => (
                    <Row row={r} index={index.data} selected={r.key === openKey} done={doneText(byKey.get(r.key))}
                      votes={byKey.get(r.key)?.total ?? 0} canSuggest={canSuggest} onToggle={onToggle} onSuggest={onSuggest} />
                  )} />
              </table>
            </div>
          )}

          {panelRow ? (
            <ReviewPanel key={openKey} row={panelRow} index={index.data} state={rowStates.get(openKey) ?? EMPTY}
              onChanged={onChanged} onClose={onClose} />
          ) : null}
          {suggest ? (
            <SuggestForm key={suggest.sid} sid={suggest.sid} kind={suggestRec?.kind ?? kindOfSid(suggest.sid)} index={index.data}
              verdicts={verdicts.data} isOpen={suggest.open} onClose={() => setSuggest((s) => s && { ...s, open: false })} />
          ) : null}
        </div>
      ) : null}
    </QueryState>
  );
}
