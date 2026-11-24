// Approved decisions waiting to reach the project's repository. The site never
// edits the repository: a GitHub Action in the repo (or `cwb pull` on a
// laptop) fetches these with a read-only key, applies them and opens a pull
// request. The table comes first; how it works follows, always shown.
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useBackend } from '../api/backend';
import type { Decision, PendingDecision } from '../api/types';
import { BaseModal } from '../components/common/BaseModal';
import { QueryState } from '../components/QueryState';
import { SubjectLink } from '../components/SubjectLink';
import { OperationSummary, personName } from '../components/ReviewItem';
import { useToast } from '../components/Toast';
import { usePending, useSubjectIndex, useVerdicts } from '../hooks/useData';
import { kindOfSid, verdictLabel } from '../lib/draft';
import { projectPath } from '../lib/paths';

/** Why a decision will not be sent yet, in plain words (null: it will be). */
export function heldReason(d: Decision, errors: Record<string, string[] | string>): string | null {
  if (d.stale) return 'Held back: the item changed since this was decided. A curator should decide again.';
  const errs = errors[d.id];
  if (errs && (!Array.isArray(errs) || errs.length)) {
    return `Held back: it fails the project's checks (${Array.isArray(errs) ? errs.join('; ') : errs}).`;
  }
  return null;
}

/** Curators: make a read-only key for the repository's Action; the key shows once, in a dialog. */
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
        Make a key for the repository
      </button>
      <BaseModal isOpen={!!key} onClose={() => setKey(null)} title="Key for the repository" size="md">
        <div className="stack" data-testid="repo-key">
          <p className="m-0">
            Copy this key now; it is shown only once. In the repository on GitHub, add it under Settings → Secrets
            and variables → Actions as <code>CURATE_API_KEY</code>.
          </p>
          <pre className="apply-log">{key}</pre>
        </div>
        <BaseModal.Footer>
          <button type="button" className="btn btn--primary" onClick={() => setKey(null)}>
            Done
          </button>
        </BaseModal.Footer>
      </BaseModal>
    </div>
  );
}

export default function Approved() {
  const { project } = useBackend();
  const pending = usePending();
  const index = useSubjectIndex();
  const verdicts = useVerdicts();
  const p = pending.data;
  const repo = p?.repository;
  const errors = p?.errors ?? {};

  const table = (rows: (PendingDecision | Decision)[], lastHead: string, last: (d: PendingDecision | Decision) => ReactNode, testId: string) => (
    <div className="overflow-x-auto">
      <table className="table" data-testid={testId}>
        <thead>
          <tr><th>Item</th><th>Decision</th><th>Who / when</th><th>{lastHead}</th></tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id} className="align-top">
              <td title={d.subject}><SubjectLink sid={d.subject} index={index.data} className="font-semibold" /></td>
              <td>
                <span title={d.verdict}>{verdictLabel(d.verdict, kindOfSid(d.subject), verdicts.data)}</span>
                <OperationSummary op={d.operation} className="block text-xs mt-1" />
              </td>
              <td className="muted text-xs nowrap" title={`${d.id} · ${d.decided_by}`}>{personName(d.decided_by)} · {d.decided_on}</td>
              <td>{last(d)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="page">
      <div>
        <h1 className="m-0">Approved</h1>
        {p ? (
          <p className="page__lede text-sm mt-1 tabular">
            {p.decisions.length} waiting to reach the repository.
          </p>
        ) : null}
      </div>

      <QueryState isPending={pending.isPending} error={pending.error} onRetry={pending.refetch}
        isEmpty={!!p && p.decisions.length === 0 && !(p.applied ?? []).length}
        empty={<>Nothing approved yet. Votes become decisions in the <Link to={projectPath(project.slug)}>Review queue</Link>.</>}>
        {p && p.decisions.length > 0 ? table(p.decisions, 'Note', (d) => {
          const held = heldReason(d, errors);
          return held ? <span className="review-item__stale">{held}</span> : <span className="muted">Ready to send</span>;
        }, 'waiting') : null}
        {p && (p.applied ?? []).length > 0 ? (
          <section className="section" data-testid="reached">
            <h2 className="section__title">Reached the repository</h2>
            {table(p.applied ?? [], 'Now', (d) => (
              <span className="muted text-xs">
                <span className="font-mono">{d.applied?.repo_id ?? d.id}</span>
                {d.applied?.on ? <> · {d.applied.on}</> : null}
              </span>
            ), 'reached-table')}
          </section>
        ) : null}
      </QueryState>

      <section className="section text-sm" data-testid="apply-explainer">
        <h2 className="section__title">How decisions reach the repository</h2>
        <p className="m-0">
          The schema lives in the project's git repository; this site never edits it.
        </p>
        <ol className="steps">
          <li>
            The repository's <strong>curate</strong> GitHub Action fetches the approved decisions (daily, or when
            someone runs it), applies them, runs the project's checks, and opens a pull request.
            {repo?.workflow_url ? <> <a href={repo.workflow_url} target="_blank" rel="noreferrer">See its runs ↗</a></> : null}
          </li>
          <li>Someone reviews and merges the pull request.</li>
          <li>This site sees the new commit and moves the decisions to "Reached the repository".</li>
        </ol>
        <p className="m-0">
          On a laptop, <code>cwb pull {project.slug}</code> in a checkout does step 1 without the pull request.
          {repo?.commit ? (
            <>
              {' '}Last synced commit:{' '}
              {repo.commit_url ? (
                <a href={repo.commit_url} target="_blank" rel="noreferrer"><code>{repo.commit.slice(0, 10)}</code></a>
              ) : <code>{repo.commit.slice(0, 10)}</code>}
              {repo.branch ? <> on <code>{repo.branch}</code></> : null}.
            </>
          ) : null}
        </p>
        <RepoKey />
      </section>
    </div>
  );
}
