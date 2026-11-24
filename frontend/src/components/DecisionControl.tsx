// "Suggest a change" for one subject: any verdict of its kind, with operation
// fields built from the verdict's field schema (verdicts.yaml), and a reason.
// "Suggest" saves it as a vote on the item's `subject` question, which the
// Review queue lists at the top for others to agree or disagree with;
// curators also get "Decide now", a decision that takes effect at once.
// SuggestForm is the dialog on its own (the Review queue opens it from a row
// or the side panel); DecisionControl is the item page's latest-decision line
// and button. The dialog opens over the page, so nothing on the page moves,
// and the draft is kept if it is closed and opened again.
import { useId, useMemo, useState } from 'react';
import { saveErrorMessage, useBackend } from '../api/backend';
import type { Action, Decision, DecisionDraft, SubjectIndex, Verdicts } from '../api/types';
import { useChanged, useQuestions, useSubject } from '../hooks/useData';
import { suggestionAnswer, verdictLabel } from '../lib/draft';
import { fieldSpec, readValue, showValue, type FieldSpec } from '../lib/fields';
import { BaseModal } from './common/BaseModal';
import { nameOf } from './SubjectLink';
import { useToast } from './Toast';

interface Target {
  sid: string;
  kind: string;
  index: SubjectIndex | undefined;
  verdicts: Verdicts | undefined;
  /** The finding the change answers; sent as evidence. */
  findingId?: string | null;
  suggestedVerdict?: string | null;
  suggestedOperation?: Record<string, unknown> | null;
  /** The dialog's title (default: "Suggest a change: <name>"). */
  title?: string;
}

interface SuggestFormProps extends Target {
  isOpen: boolean;
  onClose: () => void;
  /** Say what the latest decision is at the top of the form (default true; off where the page says it). */
  latestLine?: boolean;
}

interface DecisionControlProps extends Target {
  /** The button's words (default "Suggest a change"). */
  label?: string;
  /** Show the latest decision line and the stale warning (default true). */
  showLatest?: boolean;
}

/** The newest non-withdrawn decision on the SID (subject, also_affects or created). */
export function latestFor(sid: string, decisions: Decision[]): Decision | undefined {
  const touching = decisions.filter((d) => d.status !== 'withdrawn'
    && (d.subject === sid || (d.also_affects || []).includes(sid) || (d.applied?.created || []).includes(sid)));
  const key = (id: string) => {
    const m = /^(.*)-(\d+)$/.exec(id);
    return m ? [m[1], Number(m[2])] as const : [id, -1] as const;
  };
  touching.sort((a, b) => {
    const [pa, na] = key(a.id);
    const [pb, nb] = key(b.id);
    return pa === pb ? na - nb : pa.localeCompare(pb);
  });
  return touching[touching.length - 1];
}

/** "Latest decision: Keep as is · applied · DEC-0042", or "No decision yet." */
function LatestLine({ latest, kind, verdicts }: { latest: Decision | undefined; kind: string; verdicts: Verdicts | undefined }) {
  if (!latest) return <>No decision yet.</>;
  return (
    <>
      Latest decision: <span title={latest.verdict}>{verdictLabel(latest.verdict, kind, verdicts)}</span> · {latest.status} ·{' '}
      <span title={latest.decided_by}>{latest.decided_by.split(' <')[0]}</span> · {latest.decided_on} ·{' '}
      <span className="font-mono">{latest.id}</span>
      {latest.rationale ? <span className="decision-control__rationale" title={latest.rationale}>{latest.rationale}</span> : null}
    </>
  );
}

/** The suggestion form, in a dialog. */
export function SuggestForm({
  sid, kind, index, verdicts, findingId, suggestedVerdict, suggestedOperation, title, isOpen, onClose, latestLine = true,
}: SuggestFormProps) {
  const backend = useBackend();
  const { can } = backend;
  const changed = useChanged();
  const { showToast } = useToast();
  const view = useSubject(sid);
  const questions = useQuestions();
  const options = Object.entries(verdicts?.[kind] ?? {}).filter(([, v]) => !v.seed_only);
  const suggested = options.some(([v]) => v === suggestedVerdict) ? suggestedVerdict! : '';
  const [verdict, setVerdict] = useState(suggested);
  const [values, setValues] = useState<Record<string, string>>({});
  const [rationale, setRationale] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const listId = useId();

  const latest = latestFor(sid, view.data?.decisions ?? []);
  // People's suggestions on this item: one vote each, so a new one replaces mine.
  const question = questions.data?.find((q) => q.sid === sid && q.review_type === 'subject');
  const closed = question?.state === 'resolved';
  const mine = question?.mine && !question.mine.stale ? question.mine : null;
  const schema = verdicts?.[kind]?.[verdict]?.operation;
  const specs: FieldSpec[] = useMemo(() => [
    ...Object.entries(schema?.required ?? {}).map(([f, t]) => fieldSpec(f, t, true)),
    ...Object.entries(schema?.optional ?? {}).map(([f, t]) => fieldSpec(f, t, false)),
  ], [schema]);
  const heading = title ?? `Suggest a change: ${nameOf(sid, index)}`;

  const valueOf = (spec: FieldSpec) => values[`${verdict}:${spec.name}`]
    ?? (verdict === suggested ? showValue(spec, suggestedOperation?.[spec.name]) : '');

  function build(): DecisionDraft | null {
    const fields: Record<string, unknown> = {};
    try {
      for (const spec of specs) {
        const v = readValue(spec, valueOf(spec));
        if (v !== undefined) fields[spec.name] = v;
      }
    } catch (e) {
      setMsg(`Bad field value: ${(e as Error).message}`);
      return null;
    }
    const also = new Set<string>();
    for (const spec of specs) {
      if (spec.widget !== 'sid' || fields[spec.name] === undefined) continue;
      for (const s of ([] as string[]).concat(fields[spec.name] as string | string[])) if (s !== sid) also.add(s);
    }
    const hashes: Record<string, string> = {};
    if (index?.[sid]) hashes[sid] = index[sid].hash;
    for (const s of also) if (index?.[s]) hashes[s] = index[s].hash;
    return {
      subject: sid,
      verdict,
      operation: schema && Object.keys(fields).length ? { op: verdict, ...fields } : null,
      rationale: rationale.trim(),
      also_affects: [...also],
      evidence: findingId ? [{ kind: 'finding', id: findingId }] : [],
      subject_hashes: hashes,
      supersedes: latest?.id ?? null,
    };
  }

  async function run(how: 'decide' | 'suggest') {
    const draft = build();
    if (!draft) return;
    setBusy(true);
    setMsg('Saving…');
    try {
      if (how === 'decide') {
        const d = await backend.decide(draft);
        showToast(`Decided (${d.id}).`);
      } else {
        const action: Action = {
          label: verdicts?.[kind]?.[verdict]?.label ?? verdict, verdict, operation: draft.operation,
          rationale: draft.rationale, evidence: findingId ?? null, also: draft.also_affects, tone: null,
          input: null, confirm: null, answer: suggestionAnswer(verdict, draft.operation, draft.also_affects),
        };
        await backend.answer({ sid, reviewType: 'subject', action, hash: draft.subject_hashes[sid] ?? '' }, draft);
        showToast('Suggestion saved. Others can vote on it in the Review queue.');
      }
      setMsg('');
      setRationale('');
      onClose();
      changed();
    } catch (e) {
      setMsg(saveErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const ready = !!verdict && !!rationale.trim() && !busy && !!index;
  const anyRequired = specs.some((s) => s.required);
  const kindOf = (spec: FieldSpec) => Object.entries(index ?? {})
    .filter(([, r]) => !r.retired && (!spec.sidKind || r.kind === spec.sidKind));

  return (
    <BaseModal isOpen={isOpen} onClose={onClose} title={heading} size="md">
      <div className="decision-control__form">
        {latestLine ? (
          <p className="decision-control__latest m-0" data-testid="form-latest">
            <LatestLine latest={latest} kind={kind} verdicts={verdicts} />
          </p>
        ) : null}
        <select className="form__input" aria-label="Change" value={verdict} onChange={(e) => setVerdict(e.target.value)}>
          <option value="">Choose a change…</option>
          {options.map(([v, meta]) => (
            <option key={v} value={v}>
              {meta.label}
            </option>
          ))}
        </select>
        {specs.length > 0 ? (
          <div className="decision-control__fields">
            {specs.map((spec) => {
              const id = `${listId}-${spec.name}`;
              const set = (v: string) => setValues((x) => ({ ...x, [`${verdict}:${spec.name}`]: v }));
              const label = spec.required ? `${spec.name.replace(/_/g, ' ')} *` : spec.name.replace(/_/g, ' ');
              return (
                <label key={spec.name} htmlFor={id}
                  className={`decision-control__field${spec.widget === 'textarea' || spec.widget === 'text' ? ' decision-control__field--wide' : ''}`}>
                  <span>{label}</span>
                  {spec.widget === 'select' ? (
                    <select id={id} className="form__input" value={valueOf(spec)} onChange={(e) => set(e.target.value)}>
                      {['', ...spec.choices].map((c) => (
                        <option key={c} value={c}>
                          {c || '—'}
                        </option>
                      ))}
                    </select>
                  ) : spec.widget === 'textarea' ? (
                    <textarea id={id} className="form__input" rows={2} placeholder={spec.placeholder} value={valueOf(spec)}
                      onChange={(e) => set(e.target.value)} />
                  ) : (
                    <>
                      <input id={id} className="form__input" type={spec.widget === 'number' ? 'number' : 'text'}
                        placeholder={spec.placeholder} value={valueOf(spec)} onChange={(e) => set(e.target.value)}
                        list={spec.widget === 'sid' ? `${id}-list` : undefined} />
                      {spec.widget === 'sid' ? (
                        <datalist id={`${id}-list`}>
                          {kindOf(spec).map(([s, r]) => (
                            <option key={s} value={s} label={r.label} />
                          ))}
                        </datalist>
                      ) : null}
                    </>
                  )}
                </label>
              );
            })}
            {schema?.one_of ? (
              <span className="muted text-xs">Fill in exactly one of: {schema.one_of.map((g) => g.join(' + ')).join(', or ')}</span>
            ) : null}
            {anyRequired ? <span className="muted text-xs">* required</span> : null}
          </div>
        ) : null}
        <textarea className="form__input w-full" rows={3} aria-label="Reason" placeholder="Why? A sentence is enough. (required)"
          value={rationale} onChange={(e) => setRationale(e.target.value)} />
        {closed ? (
          <p className="muted text-xs m-0" data-testid="form-closed">
            A curator already acted on a suggestion for this item, so it takes no new suggestions until a curator reopens it.
          </p>
        ) : mine ? (
          <p className="muted text-xs m-0" data-testid="form-mine">
            You already have a vote on a change to this item. Suggesting replaces it.
          </p>
        ) : null}
        {msg ? <p className="review-item__msg m-0" role="status">{msg}</p> : null}
      </div>
      <BaseModal.Footer>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        {can.vote ? (
          <button type="button" className="btn btn--primary" disabled={!ready || closed} onClick={() => run('suggest')}
            title="Save this as a suggestion. Others can agree or disagree in the Review queue.">
            Suggest
          </button>
        ) : null}
        {can.decide ? (
          <button type="button" className="btn" disabled={!ready} onClick={() => run('decide')}
            title="Make this the decision now, with no vote">
            Decide now
          </button>
        ) : null}
      </BaseModal.Footer>
    </BaseModal>
  );
}

/** The item page's control: the latest decision, then "Suggest a change" (and Withdraw for curators). */
export function DecisionControl({ label = 'Suggest a change', showLatest = true, ...target }: DecisionControlProps) {
  const backend = useBackend();
  const { can } = backend;
  const changed = useChanged();
  const { showToast } = useToast();
  const view = useSubject(target.sid);
  const [open, setOpen] = useState(false);
  const latest = latestFor(target.sid, view.data?.decisions ?? []);
  const stale = view.data?.status.state === 'stale';

  async function withdraw() {
    if (!latest) return;
    try {
      await backend.withdraw(latest);
      showToast(`Withdrew ${latest.id}.`);
      changed();
    } catch (e) {
      showToast(`Not withdrawn: ${(e as Error).message}`, 'error');
    }
  }

  return (
    <div className="decision-control" data-sid={target.sid}>
      {showLatest ? (
        <>
          <div className="decision-control__latest">
            <LatestLine latest={latest} kind={target.kind} verdicts={target.verdicts} />
          </div>
          {stale ? (
            <div className="banner banner--error text-sm">
              Stale: this item changed after {latest?.id ?? 'its last decision'} was recorded. Review it again.
            </div>
          ) : null}
        </>
      ) : null}
      <div className="toolbar">
        <button type="button" className="btn btn--sm btn--primary" onClick={() => setOpen(true)}>
          {label}
        </button>
        {showLatest && can.decide && latest?.status === 'pending' ? (
          <button type="button" className="btn btn--sm" onClick={withdraw}>
            Withdraw
          </button>
        ) : null}
      </div>
      <SuggestForm {...target} isOpen={open} onClose={() => setOpen(false)} latestLine={!showLatest} />
    </div>
  );
}
