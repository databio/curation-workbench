// One item: the browser's page for it. A trail up its container chain, its
// description, what it holds as a table (per kind: a module's items, a
// class's fields and rules, a value list's values, a field's range and
// classes), related items, links to other ontologies, plugin panels,
// findings, votes, decision history, and every raw field at the bottom.
// "Suggest a change" and the item's open suggestions sit beside the content
// (above it on a phone). Every name that is an item in the schema links to
// it. Plain sections, no boxes; lists of records are tables.
import type { ReactNode } from 'react';
import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useBackend } from '../api/backend';
import type { Decision, Panel, SubjectIndex, SubjectRecord, SubjectView } from '../api/types';
import { BaseModal } from '../components/common/BaseModal';
import { DecisionControl } from '../components/DecisionControl';
import { descriptionOf, ItemContents, joinWords, Ref } from '../components/ItemContents';
import { QueryState } from '../components/QueryState';
import { OperationSummary, personName } from '../components/ReviewItem';
import { PERSON_TITLE, SUBJECT } from '../components/ReviewPanel';
import { Section } from '../components/Section';
import { StateChip } from '../components/StateChip';
import { nameOf, SubjectLink } from '../components/SubjectLink';
import { useQuestions, useReview, useSubject, useSubjectIndex, useVerdicts } from '../hooks/useData';
import { kindWord, openSuggestions, refKinds, refSid, trail } from '../lib/browse';
import { kindOfSid, verdictLabel } from '../lib/draft';
import { queuePath } from '../lib/paths';

export { kindWord };

const isScalar = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
const isScalarList = (v: unknown): v is unknown[] => Array.isArray(v) && v.every(isScalar);

/** Payload lists shown elsewhere on the page in a friendlier form (links to other ontologies; values). */
const SHOWN_ELSEWHERE = new Set(['sssom', 'members']);

const asSid = (kind: string) => (v: string) => (v.includes(':') ? v : `${kind}:${v}`);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v === undefined || v === null || v === '' ? [] : [String(v)]);
const fileName = (path: string) => path.split('/').pop()!;

/** One raw value, with any name of another item as a link to it. */
function RawValue({ v, kinds, index }: { v: unknown; kinds: string[] | null; index: SubjectIndex | undefined }) {
  if (isScalar(v)) {
    if (v === '' || v === null) return <span className="muted">none</span>;
    const sid = refSid(v, kinds, index);
    return sid ? <code><SubjectLink sid={sid} index={index} /></code> : <span className="pre-wrap">{String(v)}</span>;
  }
  if (isScalarList(v)) {
    if (v.length === 0) return <span className="muted">none</span>;
    return (
      <ul className="tag-list">
        {v.map((x, i) => {
          const sid = refSid(x, kinds, index);
          return (
            <li key={i} className="tag">
              {sid ? <SubjectLink sid={sid} index={index} /> : String(x)}
            </li>
          );
        })}
      </ul>
    );
  }
  return <pre className="code-block code-block--wrap">{JSON.stringify(v)}</pre>;
}

/** Every raw field of the item, for completeness: what a decision is tied to. */
export function Payload({ payload, hash, kind, index }: {
  payload: Record<string, unknown>;
  hash: string;
  kind: string;
  index: SubjectIndex | undefined;
}) {
  const rows = Object.entries(payload).filter(([k]) => !SHOWN_ELSEWHERE.has(k) || !Array.isArray(payload[k]));
  return (
    <Section title="All fields" testId="all-fields"
      hint={`What the schema says about this ${kindWord(kind)}. A decision is tied to this content (id ${hash.slice(0, 8)}): if it changes later, the decision is marked stale.`}>
      {rows.length === 0 ? <p className="muted text-sm m-0">None.</p> : (
        <dl className="payload">
          {rows.map(([k, v]) => (
            <div key={k} className="payload__row">
              <dt className="muted">{k.replace(/_/g, ' ')}</dt>
              <dd><RawValue v={v} kinds={refKinds(k, kind)} index={index} /></dd>
            </div>
          ))}
        </dl>
      )}
    </Section>
  );
}

function PanelView({ panel, index }: { panel: Panel; index: SubjectIndex | undefined }) {
  return (
    <Section title={panel.title}>
      {panel.text ? <p className="m-0 text-sm">{panel.text}</p> : null}
      {panel.links?.length ? (
        <ul className="text-sm m-0">
          {panel.links.map((l, i) => (
            <li key={i}>
              {l.sid ? <SubjectLink sid={l.sid} index={index}>{l.label}</SubjectLink>
                : l.href ? <a href={l.href} target="_blank" rel="noreferrer">{l.label}</a> : l.label}
            </li>
          ))}
        </ul>
      ) : null}
      {panel.table ? (
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>{panel.table.columns.map((c) => <th key={c}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {panel.table.rows.map((r, i) => (
                <tr key={i}>{r.map((c, j) => <td key={j}>{String(c ?? '')}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Section>
  );
}

/** Decisions as a table, newest last (the order the store gives). */
export function DecisionTable({ decisions, sid, label }: { decisions: Decision[]; sid: string; label: (d: Decision) => string }) {
  return (
    <div className="overflow-x-auto">
      <table className="table">
        <thead>
          <tr><th>Decision</th><th>Status</th><th>Who / when</th><th>Id</th><th>Why</th></tr>
        </thead>
        <tbody>
          {decisions.map((d) => (
            <tr key={d.id} className="align-top" data-id={d.id}>
              <td>
                <span className="badge badge--neutral badge--wrap" title={d.verdict}>{label(d)}</span>
                <OperationSummary op={d.operation} className="block text-xs mt-1" />
                {d.subject !== sid ? (
                  <div className="muted text-xs">on <span className="font-mono">{d.subject}</span></div>
                ) : null}
              </td>
              <td><span className={`badge status-badge--${d.status}`}>{d.status}</span></td>
              <td className="text-xs muted nowrap" title={d.decided_by}>{personName(d.decided_by)}<br />{d.decided_on}</td>
              <td className="font-mono text-xs nowrap">{d.id}</td>
              <td>{d.rationale}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The container chain, `file.yaml › ValueType › integer`: every part but
 * the last a link. A module shows as its file.
 */
function Trail({ rec, index }: { rec: SubjectRecord; index: SubjectIndex | undefined }) {
  const parts = trail(rec.sid, index);
  const label = (sid: string) => {
    const r = index?.[sid];
    if (r?.kind !== 'module' && kindOfSid(sid) !== 'module') return nameOf(sid, index);
    const name = r?.name ?? sid.slice('module:'.length);
    return rec.file && rec.module === name ? fileName(rec.file) : `${name}.yaml`;
  };
  return (
    <nav className="crumbs" aria-label="Where this is" data-testid="trail">
      {parts.map((sid, i) => (
        <Fragment key={sid}>
          {i > 0 ? <span aria-hidden="true"> › </span> : null}
          {i < parts.length - 1
            ? <SubjectLink sid={sid} index={index}>{label(sid)}</SubjectLink>
            : <span aria-current="page">{label(sid)}</span>}
        </Fragment>
      ))}
    </nav>
  );
}

/**
 * The item's description, cut to a few lines; when it is longer, "Read all"
 * opens the whole text in a dialog (nothing on the page moves).
 */
function Description({ text, name }: { text: string; name: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    setCut(!!el && el.scrollHeight > el.clientHeight + 1);
  }, [text]);
  return (
    <div className="mt-2">
      <p ref={ref} className="subject-description pre-wrap m-0" data-testid="description">{text}</p>
      {cut ? (
        <button type="button" className="link-button text-sm" onClick={() => setOpen(true)}>Read all</button>
      ) : null}
      <BaseModal isOpen={open} onClose={() => setOpen(false)} title={name} size="lg">
        <p className="pre-wrap m-0">{text}</p>
      </BaseModal>
    </div>
  );
}

/** The item's rows in the Review queue, each a link to it there (the queue searched for the item, its panel open). */
function OpenSuggestions({ sid }: { sid: string }) {
  const { project } = useBackend();
  const review = useReview();
  const questions = useQuestions();
  const list = openSuggestions(review.data, questions.data).get(sid) ?? [];
  return (
    <Section title="Open suggestions" count={list.length} testId="open-suggestions">
      {list.length === 0 ? (
        <p className="muted text-sm m-0">None waiting in the Review queue.</p>
      ) : (
        <ul className="plain-list text-sm open-suggestions">
          {list.map((s) => (
            <li key={s.key}>
              <Link to={queuePath(project.slug, { q: sid, open: s.key })}>{s.title ?? PERSON_TITLE}</Link>
              <span className="muted"> · {s.votes} vote{s.votes === 1 ? '' : 's'}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export default function Subject() {
  const { slug = '' } = useParams();
  const { can } = useBackend();
  const index = useSubjectIndex();
  const sid = index.data ? Object.entries(index.data).find(([, r]) => r.slug === slug)?.[0] : undefined;
  const view = useSubject(sid);
  const verdicts = useVerdicts();
  const review = useReview();
  const notFound = index.data && !sid;
  const v = view.data;
  const rec = v?.subject;
  const suggested = v?.findings.find((f) => f.suggested_verdict && f.open !== false);
  const name = rec ? (rec.kind === 'term' ? rec.label ?? rec.name : rec.name) : '';
  // A review type id (`track/type`) in words, for the votes list.
  const typeTitle = (id: string) => {
    if (id === SUBJECT) return PERSON_TITLE;
    const [tr, ty] = id.split('/');
    const t = review.data?.tracks.find((x) => x.id === tr);
    const y = t?.types.find((x) => x.id === ty);
    return t && y ? `${t.title}: ${y.title}` : id;
  };
  const sssom = Array.isArray(rec?.payload.sssom) ? (rec!.payload.sssom as Record<string, string>[]) : [];
  const description = rec ? descriptionOf(rec.payload) : '';
  const title = rec?.kind === 'module' && typeof rec.payload.title === 'string' ? rec.payload.title : '';

  return (
    <QueryState isPending={(index.isPending || view.isPending) && !notFound} error={index.error || view.error}
      isEmpty={!!notFound} empty={`There is no item called ${slug}.`}>
      {v && rec ? (
        <div className="page">
          <Trail rec={rec} index={index.data} />
          <header>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="eyebrow" title={rec.kind}>{kindWord(rec.kind)}</div>
                <h1 className="m-0 break-all">{name}</h1>
                <div className="font-mono text-xs muted mt-1">{rec.sid}</div>
              </div>
              <div className="flex flex-col items-end gap-2">
                <StateChip sid={rec.sid} index={index.data} />
                <div className="muted text-sm tabular" title="Priority: higher comes first in the Review queue">
                  priority <span className="font-semibold">{v.status.score.toFixed(2)}</span>
                </div>
              </div>
            </div>
            {title ? <p className="text-sm mt-2 mb-0 font-medium">{title}</p> : null}
            {description ? <Description text={description} name={name} /> : null}
            <p className="muted text-sm mt-2 mb-0 break-all" data-testid="meta">
              Layer {rec.layer ?? '—'}
              {v.browse ? (
                <>
                  {' · '}
                  <a href={v.browse} target="_blank" rel="noreferrer">{v.browse.replace(/^https?:\/\//, '')} ↗</a>
                </>
              ) : null}
            </p>
            {rec.retired ? (
              <div className="banner mt-3 mb-0 text-sm">
                Retired: this {kindWord(rec.kind)} no longer exists in the schema. Its page is kept so its history still reads.
                {v.aliases.forward ? (
                  <>
                    {' '}It is now <SubjectLink sid={v.aliases.forward} index={index.data}>{nameOf(v.aliases.forward, index.data)}</SubjectLink>.
                  </>
                ) : null}
              </div>
            ) : null}
            {v.aliases.former.length > 0 ? (
              <div className="muted text-xs mt-3">
                Formerly: <span className="font-mono">{v.aliases.former.join(', ')}</span>
              </div>
            ) : null}
          </header>

          <div className="subject-grid">
            <aside className="sections subject-grid__suggest">
              <Section title="Suggest a change">
                {rec.retired ? (
                  <p className="muted text-sm m-0">Retired items take no new decisions.</p>
                ) : can.decide || can.vote ? (
                  <DecisionControl sid={rec.sid} kind={rec.kind} index={index.data} verdicts={verdicts.data}
                    findingId={suggested?.id} suggestedVerdict={suggested?.suggested_verdict} title={`Suggest a change: ${name}`} />
                ) : (
                  <p className="muted text-sm m-0">You can read this project but not suggest changes to it.</p>
                )}
              </Section>
              <OpenSuggestions sid={rec.sid} />
            </aside>

            <div className="sections subject-grid__main">
              <ItemContents rec={rec} index={index.data} linked={v.linked} />
              <Relations rec={rec} index={index.data} linked={v.linked} />
              {sssom.length > 0 ? (
                <Section title="Links to other ontologies">
                  <div className="overflow-x-auto">
                    <table className="table">
                      <thead>
                        <tr><th>Relation</th><th>Linked term</th><th>Modifier</th><th>Source</th><th>Comment</th></tr>
                      </thead>
                      <tbody>
                        {sssom.map((m, i) => (
                          <tr key={i}>
                            <td className="font-mono text-xs">{m.predicate}</td>
                            <td className="font-mono text-xs">{m.object}</td>
                            <td className="text-xs">{m.modifier || ''}</td>
                            <td className="font-mono text-xs">{m.justification}</td>
                            <td className="text-xs">{m.comment}{m.fit ? ` (fit: ${m.fit})` : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Section>
              ) : null}
              {v.panels.map((p, i) => <PanelView key={i} panel={p} index={index.data} />)}
              <Section title="Findings" count={v.findings.length} hint={`What the automatic checks flagged about this ${kindWord(rec.kind)}.`}>
                {v.findings.length === 0 ? <p className="muted text-sm m-0">Nothing flagged.</p> : (
                  <ul className="finding-list">
                    {v.findings.map((f) => (
                      <li key={f.id} title={`${f.rule} · ${f.severity} · ${f.id} · ${f.message}`}>
                        <span className={`sev-dot sev-dot--${f.severity}`} />
                        <span className="flex-1 min-w-0">{f.text ?? f.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              {v.votes ? (
                <Section title="Votes" count={v.votes.length} testId="votes">
                  {v.votes.length === 0 ? <p className="muted text-sm m-0">No votes yet.</p> : (
                    <div className="overflow-x-auto">
                      <table className="table">
                        <thead>
                          <tr><th>Who</th><th>Vote</th><th>Where</th><th>Note</th></tr>
                        </thead>
                        <tbody>
                          {v.votes.map((x) => (
                            <tr key={x.id}>
                              <td className="nowrap">{x.user.name}</td>
                              <td>
                                {x.proposal ? verdictLabel(x.proposal.verdict, rec.kind, verdicts.data) : x.answer}
                                {x.stale ? <span className="muted"> (out of date)</span> : null}
                              </td>
                              <td className="muted">{typeTitle(x.review_type)}</td>
                              <td className="muted">{x.comment ?? ''}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Section>
              ) : null}
              <Section title="Decision history" count={v.decisions.length} testId="decision-history">
                {v.decisions.length === 0 ? <p className="muted text-sm m-0">No decisions yet.</p> : (
                  <DecisionTable decisions={v.decisions} sid={rec.sid}
                    label={(d) => verdictLabel(d.verdict, kindOfSid(d.subject), verdicts.data)} />
                )}
              </Section>
              <Payload payload={rec.payload} hash={rec.hash} kind={rec.kind} index={index.data} />
            </div>

            {v.prompts.length > 0 ? (
              <aside className="sections subject-grid__actions">
                <Section title="Suggested actions">
                  <ul className="prompt-list">
                    {v.prompts.map((p, i) => {
                      const onOwner = p.decide_on === 'owner_class' && rec.owner_class;
                      const target = onOwner ? `class:${rec.owner_class}` : rec.sid;
                      return (
                        <li key={p.id ?? i} className="prompt">
                          <div className="font-medium">{p.title}</div>
                          <p className="text-sm mt-1 mb-1">{p.text}</p>
                          {p.source ? <div className="muted text-xs">{p.source}</div> : null}
                          {p.suggested_verdict && !rec.retired && (can.decide || can.vote) ? (
                            <div className="mt-2">
                              {onOwner ? (
                                <div className="muted text-xs mb-1">
                                  Decided on the owner class, <SubjectLink sid={target} index={index.data}>{nameOf(target, index.data)}</SubjectLink>:
                                </div>
                              ) : null}
                              <DecisionControl sid={target} kind={index.data?.[target]?.kind ?? rec.kind} index={index.data}
                                verdicts={verdicts.data} suggestedVerdict={p.suggested_verdict}
                                suggestedOperation={p.suggested_operation ?? undefined} title={p.title} showLatest={!!onOwner}
                                label="Suggest this change" />
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </Section>
              </aside>
            ) : null}
          </div>
        </div>
      ) : null}
    </QueryState>
  );
}

/** "the `name` field in A and B": a field that points at this item, and the classes that list it. */
function FieldUse({ sid, index, linked }: { sid: string; index: SubjectIndex | undefined; linked: SubjectView['linked'] }) {
  const kind = kindOfSid(sid);
  const known = linked?.[sid];
  // An older server sends no linked records: ask for the field's own.
  const view = useSubject(kind === 'slot' && !known ? sid : undefined);
  const users = strings((known ?? view.data?.subject)?.used_by);
  return (
    <>
      the {kind === 'slot' ? null : `${kindWord(kind)} `}
      <code><SubjectLink sid={sid} index={index}>{nameOf(sid, index)}</SubjectLink></code>
      {kind === 'slot' ? ' field' : null}
      {users.length ? (
        <> in {joinWords(users.map((c) => <SubjectLink key={c} sid={asSid('class')(c)} index={index}>{c}</SubjectLink>))}</>
      ) : null}
    </>
  );
}

/** "the class A" or "the classes A and B". */
function Things({ sids, index }: { sids: string[]; index: SubjectIndex | undefined }) {
  const kinds = new Set(sids.map(kindOfSid));
  const word = kinds.size === 1 ? kindWord([...kinds][0], sids.length) : 'items';
  return (
    <>
      the {word} {joinWords(sids.map((s) => <SubjectLink key={s} sid={s} index={index}>{nameOf(s, index)}</SubjectLink>))}
    </>
  );
}

/** Names from the payload as links (plain code where no item has the name), joined in words. */
function Names({ names, kinds, index }: { names: string[]; kinds: string[]; index: SubjectIndex | undefined }) {
  return <>{joinWords(names.map((n) => <Ref key={n} name={n} kinds={kinds} index={index} />))}</>;
}

/**
 * What this item is tied to, each link said in plain words with what kind of
 * thing it is. What the contents table above already lists (a module's,
 * value list's or subset's members; a field's classes) is left out, and so
 * are empty lines.
 */
function Relations({ rec, index, linked }: { rec: SubjectRecord; index: SubjectIndex | undefined; linked: SubjectView['linked'] }) {
  const rows: [string, ReactNode][] = [];
  const p = rec.payload;
  const parents = strings(p.is_a);
  if (parents.length) rows.push(['Is a kind of', <Names names={parents} kinds={[rec.kind]} index={index} />]);
  const mixins = strings(p.mixins);
  if (mixins.length) rows.push(['Also takes from', <Names names={mixins} kinds={[rec.kind]} index={index} />]);
  if (rec.kind === 'term') {
    if (rec.container) rows.push(['Value list', <code><SubjectLink sid={rec.container} index={index} /></code>]);
    const subsets = strings(p.in_subset);
    if (subsets.length) rows.push(['In subsets', <Names names={subsets} kinds={['subset']} index={index} />]);
    const seeAlso = strings(p.see_also);
    if (seeAlso.length) rows.push(['See also', <Names names={seeAlso} kinds={['term']} index={index} />]);
  }
  if (rec.kind === 'module') {
    const imports = strings(p.imports);
    if (imports.length) rows.push(['Imports', <Names names={imports} kinds={['module']} index={index} />]);
  }
  if (rec.kind !== 'slot') {
    const usedIn = strings(rec.used_by).map(asSid('class'));
    if (usedIn.length) rows.push(['Used in', <Things sids={usedIn} index={index} />]);
  }
  const usedBy = strings(rec.referenced_by);
  if (usedBy.length) {
    rows.push(['Used by', (
      <ul className="plain-list">
        {usedBy.map((s) => <li key={s}><FieldUse sid={s} index={index} linked={linked} /></li>)}
      </ul>
    )]);
  }
  const inherited = strings(rec.inherited_by).map(asSid('class'));
  if (inherited.length) {
    rows.push(['Inherited by', <Things sids={inherited} index={index} />]);
  }
  const module = rec.module ? `module:${String(rec.module)}` : null;
  if (module) {
    const file = rec.file ? fileName(rec.file) : `${String(rec.module)}.yaml`;
    rows.push([module === rec.sid ? 'File' : 'Defined in', (
      <code title={rec.file ?? undefined}>
        {module === rec.sid ? rec.file ?? file : <SubjectLink sid={module} index={index}>{file}</SubjectLink>}
      </code>
    )]);
  }
  if (!rows.length) return null;
  return (
    <Section title="Related items" testId="relations">
      <dl className="kv text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="kv__row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
