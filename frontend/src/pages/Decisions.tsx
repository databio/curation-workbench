// Decisions: the ones waiting to go to GitHub (a curator can undo them),
// then every earlier decision, newest first. How decisions travel to the
// repository, and the key its GitHub Action needs, sit in a closed fold.
import { useState } from 'react';
import { saveErrorMessage, useBackend } from '../api/backend';
import type { Decision, HistoryRow, SubjectIndex } from '../api/types';
import { BaseModal } from '../components/common/BaseModal';
import { QueryState } from '../components/QueryState';
import { useToast } from '../components/Toast';
import { useChanged, useHistory, usePending, useQuestions, useSubjectIndex, useVerdicts } from '../hooks/useData';
import { kindOfSid, verdictLabel } from '../lib/draft';

const PAGE = 50;

/** The person's name from a `Name <email>` string. */
const personName = (who: string) => who.split(' <')[0];

/** An item's name from the subject index, else its id. */
const nameOf = (sid: string, index: SubjectIndex | undefined) => index?.[sid]?.label || index?.[sid]?.name || sid;

/** Why a decision will not be sent yet, in plain words (null: it will be). */
export function heldReason(d: Decision, errors: Record<string, string[] | string>): string | null {
  if (d.stale) return 'Held back: the item changed after this was decided. Decide it again.';
  const errs = errors[d.id];
  if (errs && (!Array.isArray(errs) || errs.length)) {
    return `Held back: it fails the project's checks (${Array.isArray(errs) ? errs.join('; ') : errs}).`;
  }
  return null;
}

export default function Decisions() {
  const { can } = useBackend();
  const pending = usePending();
  const history = useHistory();
  const index = useSubjectIndex();
  const verdicts = useVerdicts();
  const questions = useQuestions();
  const changed = useChanged();
  const { showToast } = useToast();
  const backend = useBackend();
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(PAGE);
  const p = pending.data;
  const waiting = p?.decisions ?? [];
  const label = (d: Decision, kind?: string) => verdictLabel(d.verdict, kind ?? kindOfSid(d.subject), verdicts.data);
  const needle = q.trim().toLowerCase();
  const past = (history.data ?? [])
    .filter((r) => r.status === 'applied')
    .filter((r) => !needle || `${r.name} ${label(r, r.kind)} ${r.rationale ?? ''} ${r.decided_by}`.toLowerCase().includes(needle));

  return (
    <div className="page">
      <h1 className="m-0">Decisions</h1>

      <section className="section">
        <h2 className="section__title">Waiting to go to GitHub <span className="muted tabular">({waiting.length})</span></h2>
        <QueryState isPending={pending.isPending} error={pending.error} onRetry={pending.refetch}
          isEmpty={waiting.length === 0} empty="Nothing is waiting.">
          <div className="overflow-x-auto">
            <table className="table" data-testid="waiting">
              <thead><tr><th>Item</th><th>Decision</th><th>Who</th><th /></tr></thead>
              <tbody>
                {waiting.map((d) => {
                  const held = heldReason(d, p?.errors ?? {});
                  return (
                    <tr key={d.id} className="align-top">
                      <td className="font-medium">{nameOf(d.subject, index.data)}</td>
                      <td>
                        {label(d)}
                        {d.rationale ? <div className="muted text-sm clamp" title={d.rationale}>{d.rationale}</div> : null}
                        {held ? <div className="repo-error text-sm">{held}</div> : null}
                      </td>
                      <td className="muted text-sm nowrap">{personName(d.decided_by)}, {d.decided_on}</td>
                      <td>
                        {can.decide ? (
                          <button type="button" className="btn btn--sm" onClick={async () => {
                            try {
                              await backend.withdraw(d);
                              // Reopen the question it settled, so it is asked again.
                              const q = (questions.data ?? []).find((x) => x.decision_id === d.id);
                              if (q) await backend.reopen(q.sid, q.review_type);
                              changed();
                            } catch (e) {
                              showToast(saveErrorMessage(e), 'error');
                            }
                          }}>
                            Undo
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </QueryState>
      </section>

      <section className="section">
        <h2 className="section__title">Already in the schema <span className="muted tabular">({past.length})</span></h2>
        <div className="toolbar">
          <input type="search" className="form__input" aria-label="Search decisions" placeholder="Search"
            value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} />
        </div>
        <QueryState isPending={history.isPending} error={history.error} onRetry={history.refetch}
          isEmpty={past.length === 0} empty={needle ? 'No match.' : 'None yet.'}>
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Item</th><th>Decision</th><th>Why</th><th>Who</th></tr></thead>
              <tbody>
                {past.slice(0, shown).map((r: HistoryRow) => (
                  <tr key={r.id} className="align-top">
                    <td className="font-medium">{r.name}</td>
                    <td>{label(r, r.kind)}</td>
                    <td className="text-sm"><span className="clamp" title={r.rationale}>{r.rationale}</span></td>
                    <td className="muted text-sm nowrap">{personName(r.decided_by)}, {r.decided_on}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {past.length > shown ? (
            <button type="button" className="btn btn--sm" onClick={() => setShown((n) => n + PAGE)}>
              Show more ({past.length - shown} left)
            </button>
          ) : null}
        </QueryState>
      </section>

      <details className="fold">
        <summary>How decisions reach GitHub</summary>
        <div className="stack text-sm">
          <p className="m-0">
            This site never edits the schema. Once a day, a GitHub Action in the project's repository picks up the
            decisions waiting here, applies them, runs the project's checks, and opens a pull request. When someone
            merges it, the decisions move to "Already in the schema".
          </p>
          <p className="m-0">
            {p?.repository?.workflow_url ? <a href={p.repository.workflow_url} target="_blank" rel="noreferrer">See the Action's runs ↗</a> : null}
            {p?.repository?.commit ? (
              <>
                {p.repository.workflow_url ? ' · ' : ''}Last read from GitHub:{' '}
                {p.repository.commit_url ? (
                  <a href={p.repository.commit_url} target="_blank" rel="noreferrer"><code>{p.repository.commit.slice(0, 10)}</code></a>
                ) : <code>{p.repository.commit.slice(0, 10)}</code>}
              </>
            ) : null}
          </p>
          <RepoKey />
        </div>
      </details>
    </div>
  );
}

/** Curators: make the read-only key the repository's Action needs; it shows once, in a dialog. */
function RepoKey() {
  const backend = useBackend();
  const { showToast } = useToast();
  const [key, setKey] = useState<string | null>(null);
  if (!backend.makeRepoKey) return null;
  return (
    <div>
      <button type="button" className="btn btn--sm" onClick={async () => {
        try {
          setKey(await backend.makeRepoKey!());
        } catch (e) {
          showToast(`No key made: ${(e as Error).message}`, 'error');
        }
      }}>
        Make a key for the GitHub Action
      </button>
      <BaseModal isOpen={!!key} onClose={() => setKey(null)} title="Key for the GitHub Action" size="md">
        <div className="stack" data-testid="repo-key">
          <p className="m-0">
            Copy this key now; it is shown only once. In the repository on GitHub, add it under Settings → Secrets
            and variables → Actions as <code>CURATE_API_KEY</code>.
          </p>
          <pre className="apply-log">{key}</pre>
        </div>
        <BaseModal.Footer>
          <button type="button" className="btn btn--primary" onClick={() => setKey(null)}>Done</button>
        </BaseModal.Footer>
      </BaseModal>
    </div>
  );
}
