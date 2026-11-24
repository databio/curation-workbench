// Browse: the whole schema, to look through and follow links. With no
// search, its structure: the modules (the schema's files), grouped by layer,
// one row each with the classes and value lists it defines. A search (by
// name or id, matched as the Review queue matches) or a Kind filter lists
// the items instead, each with its status, its open suggestions in the
// queue, and a "Suggest a change" button that opens the form in a dialog.
// Search and filter are in the URL.
import '../styles/review-queue.css';
import { memo, useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useBackend } from '../api/backend';
import type { SubjectIndex } from '../api/types';
import { SuggestForm } from '../components/DecisionControl';
import { joinWords } from '../components/ItemContents';
import { LazyList } from '../components/LazyList';
import { QueryState } from '../components/QueryState';
import { StateChip } from '../components/StateChip';
import { nameOf, SubjectLink } from '../components/SubjectLink';
import { useQuestions, useReview, useSubjectIndex, useVerdicts } from '../hooks/useData';
import { KIND_ORDER, kindWord, type LayerGroup, moduleLayers, openSuggestions } from '../lib/browse';
import { kindOfSid } from '../lib/draft';
import { queuePath } from '../lib/paths';
import { searchItems } from '../lib/search';

const COLUMNS = 6;
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Layer 2", from the number the snapshot gives each module. */
const layerTitle = (layer: number | null, any: boolean) => (layer === null ? (any ? 'No layer' : 'Modules') : `Layer ${layer}`);

/**
 * Every module in one table, so the columns line up: a heading row per
 * layer, then a row per module with its classes and value lists as links
 * and how many fields (and subsets, when any module has some) it defines.
 */
function ModuleTable({ layers, index }: { layers: LayerGroup[]; index: SubjectIndex }) {
  const anyLayer = layers.some((g) => g.layer !== null);
  const withSubsets = layers.some((g) => g.modules.some((m) => m.subsets.length));
  const columns = withSubsets ? 5 : 4;
  const links = (sids: string[]) => (sids.length
    ? joinWords(sids.map((s) => <SubjectLink key={s} sid={s} index={index} />))
    : <span className="muted">—</span>);
  return (
    <div className="overflow-x-auto">
      <table className="table" data-testid="modules">
        <thead>
          <tr>
            <th className="browse-modules__fit">Module</th>
            <th>Classes</th>
            <th>Value lists</th>
            {withSubsets ? <th className="table__num browse-modules__fit">Subsets</th> : null}
            <th className="table__num browse-modules__fit">Fields</th>
          </tr>
        </thead>
        {layers.map((g) => (
          <tbody key={String(g.layer)} data-testid={`layer-${g.layer ?? 'none'}`}>
            {layers.length > 1 || anyLayer ? (
              <tr className="browse-modules__layer">
                <th colSpan={columns} scope="colgroup">
                  {layerTitle(g.layer, anyLayer)}
                  <span className="muted text-sm font-normal"> {g.modules.length} module{g.modules.length === 1 ? '' : 's'}</span>
                </th>
              </tr>
            ) : null}
            {g.modules.map((m) => (
              <tr key={m.sid} className="align-top" data-sid={m.sid}>
                <td className="browse-modules__fit"><SubjectLink sid={m.sid} index={index} className="font-semibold" /></td>
                <td>{links(m.classes)}</td>
                <td>{links(m.enums)}</td>
                {withSubsets ? <td className="table__num tabular">{m.subsets.length || ''}</td> : null}
                <td className="table__num tabular">{m.fields || ''}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

const ResultRow = memo(function ResultRow({ sid, index, open, canSuggest, onSuggest }: {
  sid: string;
  index: SubjectIndex;
  open: number;
  canSuggest: boolean;
  onSuggest: (sid: string) => void;
}) {
  const { project } = useBackend();
  const r = index[sid];
  const retired = !!r?.retired;
  return (
    <tr data-sid={sid}>
      <td className="browse-results__item" title={`${nameOf(sid, index)}\n${sid}`}>
        <SubjectLink sid={sid} index={index} className="font-semibold" />
      </td>
      <td className="muted nowrap">{kindWord(r?.kind ?? kindOfSid(sid))}</td>
      <td className="browse-results__item hidden sm:table-cell">
        {r?.container ? <SubjectLink sid={r.container} index={index} /> : <span className="muted">—</span>}
      </td>
      <td className="review-table__fit">
        <StateChip sid={sid} index={index} />
        {retired ? <span className="muted text-xs"> retired</span> : null}
      </td>
      <td className="table__num review-table__fit tabular">
        {open ? (
          <Link to={queuePath(project.slug, { q: sid })} title="See them in the Review queue">{open}</Link>
        ) : <span className="muted" title="No open suggestions">0</span>}
      </td>
      <td className="table__num review-table__fit">
        <button type="button" className="btn btn--sm" disabled={!canSuggest || retired}
          title={retired ? 'Retired items take no new suggestions' : canSuggest ? undefined : 'Only team members can suggest changes'}
          onClick={() => onSuggest(sid)}>
          <span className="review-table__wide">Suggest a change</span>
          <span className="review-table__narrow" aria-hidden="true">Suggest</span>
        </button>
      </td>
    </tr>
  );
});

export default function Browse() {
  const { can } = useBackend();
  const index = useSubjectIndex();
  const review = useReview();
  const questions = useQuestions();
  const verdicts = useVerdicts();
  const [params, setParams] = useSearchParams();
  // The item the suggestion form is for; kept after the dialog closes, so its draft stays.
  const [suggest, setSuggest] = useState<{ sid: string; open: boolean } | null>(null);
  const canSuggest = can.vote || can.decide;
  const idx = index.data;

  const kinds = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of Object.values(idx ?? {})) n.set(r.kind, (n.get(r.kind) ?? 0) + 1);
    const rank = (k: string) => (KIND_ORDER.includes(k) ? KIND_ORDER.indexOf(k) : KIND_ORDER.length);
    return [...n.entries()].sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : 1));
  }, [idx]);
  const q = params.get('q') ?? '';
  const kindParam = params.get('kind') ?? '';
  // A kind in the URL that no longer exists (an old link) counts as "All".
  const kind = kinds.some(([k]) => k === kindParam) ? kindParam : '';
  const searching = !!(q.trim() || kind);
  const found = useMemo(() => searchItems(idx, q, kind), [idx, q, kind]);
  const layers = useMemo(() => moduleLayers(idx), [idx]);
  const anyLayer = layers.some((g) => g.layer !== null);
  const open = useMemo(() => openSuggestions(review.data, questions.data), [review.data, questions.data]);
  const onSuggest = useCallback((sid: string) => setSuggest({ sid, open: true }), []);

  const setFilter = (k: 'q' | 'kind') => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = e.target.value;
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (value) next.set(k, value);
      else next.delete(k);
      return next;
    }, { replace: true });
  };

  const modules = layers.reduce((n, g) => n + g.modules.length, 0);
  const suggestRec = suggest ? idx?.[suggest.sid] : undefined;

  return (
    <QueryState isPending={index.isPending} error={index.error} onRetry={() => void index.refetch()}>
      {idx ? (
        <div className="page">
          <div>
            <h1 className="m-0">Browse</h1>
            <p className="page__lede mt-2 mb-0">
              Every item in the schema. Start from a module (one of the schema&apos;s files) and follow the links, or search
              for any item by name or id. Every page has a &ldquo;Suggest a change&rdquo; button.
            </p>
          </div>

          <form className="filters review-queue__filters" role="search" onSubmit={(e) => e.preventDefault()}>
            <label className="filters__field filters__field--grow">
              <span className="muted text-xs">Search</span>
              <input type="search" className="form__input" aria-label="Search" placeholder="Name or id"
                value={q} onChange={setFilter('q')} />
            </label>
            <label className="filters__field">
              <span className="muted text-xs">Kind</span>
              <select className="form__input" aria-label="Kind" value={kind} onChange={setFilter('kind')}>
                <option value="">All</option>
                {kinds.map(([k, n]) => <option key={k} value={k}>{capitalize(kindWord(k, 2))} ({n})</option>)}
              </select>
            </label>
          </form>

          {searching ? (
            <>
              <p className="muted text-sm m-0 tabular" data-testid="count">
                {found.length} item{found.length === 1 ? '' : 's'}
                {' · '}
                <button type="button" className="link-button" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
                  Clear search
                </button>
              </p>
              {found.length === 0 ? (
                <p className="query-state m-0" data-testid="empty">Nothing matches.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="table review-table" data-testid="results">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Kind</th>
                        <th className="hidden sm:table-cell">Part of</th>
                        <th>Status</th>
                        <th className="table__num" title="Rows waiting in the Review queue">
                          <span className="review-table__wide">Open suggestions</span>
                          <span className="review-table__narrow" aria-hidden="true">Open</span>
                        </th>
                        <th aria-label="Suggest a change" />
                      </tr>
                    </thead>
                    <LazyList as="tbody" columns={COLUMNS} pageSize={100} items={found} keyOf={(s) => s} resetKey={`${q}|${kind}`}
                      render={(s) => (
                        <ResultRow sid={s} index={idx} open={open.get(s)?.length ?? 0} canSuggest={canSuggest} onSuggest={onSuggest} />
                      )} />
                  </table>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="muted text-sm m-0 tabular" data-testid="count">
                {modules} module{modules === 1 ? '' : 's'}
                {anyLayer ? `, in ${layers.filter((g) => g.layer !== null).length} layers` : ''}
              </p>
              <ModuleTable layers={layers} index={idx} />
            </>
          )}

          {suggest ? (
            <SuggestForm key={suggest.sid} sid={suggest.sid} kind={suggestRec?.kind ?? kindOfSid(suggest.sid)} index={idx}
              verdicts={verdicts.data} isOpen={suggest.open} onClose={() => setSuggest((s) => s && { ...s, open: false })} />
          ) : null}
        </div>
      ) : null}
    </QueryState>
  );
}
