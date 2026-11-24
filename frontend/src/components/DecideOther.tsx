// Curators: decide a question with a change that is not one of its buttons
// (any verdict of the item's kind, with the verdict's fields from
// verdicts.yaml, and a reason). It closes the question with that decision.
import { useId, useMemo, useState } from 'react';
import { saveErrorMessage, useBackend } from '../api/backend';
import type { DecisionDraft, Item } from '../api/types';
import { useChanged, useSubject, useSubjectIndex, useVerdicts } from '../hooks/useData';
import { latestFor } from '../lib/draft';
import { fieldSpec, readValue, type FieldSpec } from '../lib/fields';
import { BaseModal } from './common/BaseModal';

export function DecideOther({ item, reviewType, isOpen, onClose, onDecided }: {
  item: Pick<Item, 'sid' | 'kind' | 'title'>;
  reviewType: string;
  isOpen: boolean;
  onClose: () => void;
  onDecided: (label: string) => void;
}) {
  const backend = useBackend();
  const changed = useChanged();
  const verdicts = useVerdicts();
  const index = useSubjectIndex();
  const view = useSubject(isOpen ? item.sid : undefined);
  const options = Object.entries(verdicts.data?.[item.kind] ?? {}).filter(([, v]) => !v.seed_only);
  const [verdict, setVerdict] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [rationale, setRationale] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const listId = useId();
  const schema = verdicts.data?.[item.kind]?.[verdict]?.operation;
  const specs: FieldSpec[] = useMemo(() => [
    ...Object.entries(schema?.required ?? {}).map(([f, t]) => fieldSpec(f, t, true)),
    ...Object.entries(schema?.optional ?? {}).map(([f, t]) => fieldSpec(f, t, false)),
  ], [schema]);
  const valueOf = (spec: FieldSpec) => values[`${verdict}:${spec.name}`] ?? '';
  // The newest decision on this item, which a new one replaces.
  const latest = latestFor(item.sid, view.data?.decisions ?? []);

  function build(): DecisionDraft | null {
    const fields: Record<string, unknown> = {};
    try {
      for (const spec of specs) {
        const v = readValue(spec, valueOf(spec));
        if (v !== undefined) fields[spec.name] = v;
      }
    } catch (e) {
      setMsg(`Bad value: ${(e as Error).message}`);
      return null;
    }
    const also = new Set<string>();
    for (const spec of specs) {
      if (spec.widget !== 'sid' || fields[spec.name] === undefined) continue;
      for (const s of ([] as string[]).concat(fields[spec.name] as string | string[])) if (s !== item.sid) also.add(s);
    }
    const hashes: Record<string, string> = {};
    const idx = index.data;
    if (idx?.[item.sid]) hashes[item.sid] = idx[item.sid].hash;
    for (const s of also) if (idx?.[s]) hashes[s] = idx[s].hash;
    return {
      subject: item.sid,
      verdict,
      operation: schema && Object.keys(fields).length ? { op: verdict, ...fields } : null,
      rationale: rationale.trim(),
      also_affects: [...also],
      evidence: [],
      subject_hashes: hashes,
      supersedes: latest?.id ?? null,
    };
  }

  async function decide() {
    const draft = build();
    if (!draft) return;
    setBusy(true);
    setMsg('Saving…');
    try {
      await backend.resolve({ sid: item.sid, reviewType, outcome: 'decision', decision: draft });
      setMsg('');
      setRationale('');
      changed();
      onDecided(verdicts.data?.[item.kind]?.[verdict]?.label ?? verdict);
      onClose();
    } catch (e) {
      setMsg(saveErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const ready = !!verdict && !!rationale.trim() && !busy && !!index.data;
  const candidates = (spec: FieldSpec) => Object.entries(index.data ?? {})
    .filter(([, r]) => !r.retired && (!spec.sidKind || r.kind === spec.sidKind));

  return (
    <BaseModal isOpen={isOpen} onClose={onClose} title={`Another decision: ${item.title}`} size="md">
      <div className="decision-control__form">
        <select className="form__input" aria-label="Change" value={verdict} onChange={(e) => setVerdict(e.target.value)}>
          <option value="">Choose a change…</option>
          {options.map(([v, meta]) => <option key={v} value={v}>{meta.label}</option>)}
        </select>
        {specs.length > 0 ? (
          <div className="decision-control__fields">
            {specs.map((spec) => {
              const id = `${listId}-${spec.name}`;
              const set = (v: string) => setValues((x) => ({ ...x, [`${verdict}:${spec.name}`]: v }));
              const label = `${spec.name.replace(/_/g, ' ')}${spec.required ? ' *' : ''}`;
              return (
                <label key={spec.name} htmlFor={id}
                  className={`decision-control__field${spec.widget === 'textarea' || spec.widget === 'text' ? ' decision-control__field--wide' : ''}`}>
                  <span>{label}</span>
                  {spec.widget === 'select' ? (
                    <select id={id} className="form__input" value={valueOf(spec)} onChange={(e) => set(e.target.value)}>
                      {['', ...spec.choices].map((c) => <option key={c} value={c}>{c || '—'}</option>)}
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
                          {candidates(spec).map(([s, r]) => <option key={s} value={s} label={r.label} />)}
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
          </div>
        ) : null}
        <textarea className="form__input w-full" rows={3} aria-label="Reason" placeholder="Why? A sentence is enough."
          value={rationale} onChange={(e) => setRationale(e.target.value)} />
        {msg ? <p className="question__msg m-0" role="status">{msg}</p> : null}
      </div>
      <BaseModal.Footer>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn--primary" disabled={!ready} onClick={() => void decide()}>Decide</button>
      </BaseModal.Footer>
    </BaseModal>
  );
}
