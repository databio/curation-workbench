// Open findings: a table of checks (rules) with their counts; each check has
// its own page listing its findings (FindingsCheck).
import { useMemo } from 'react';
import { Link, useParams } from 'react-router';
import { useBackend } from '../api/backend';
import type { Finding } from '../api/types';
import { LazyList } from '../components/LazyList';
import { QueryState } from '../components/QueryState';
import { SubjectLink } from '../components/SubjectLink';
import { useFindings, useSubjectIndex } from '../hooks/useData';
import { findingsCheckPath, findingsPath } from '../lib/paths';

const SEVERITY_ORDER: Record<string, number> = { error: 0, warn: 1, info: 2 };

/** A severity in words. */
export const SEVERITY_WORDS: Record<string, string> = { error: 'Error', warn: 'Warning', info: 'Note' };

export function groupFindings(findings: Finding[]): [string, Finding[]][] {
  const by = new Map<string, Finding[]>();
  for (const f of findings) if (f.open !== false) by.set(f.rule, [...(by.get(f.rule) ?? []), f]);
  return [...by.entries()].sort((a, b) => (SEVERITY_ORDER[a[1][0].severity] ?? 3) - (SEVERITY_ORDER[b[1][0].severity] ?? 3)
    || b[1].length - a[1].length || a[0].localeCompare(b[0]));
}

/** A rule id in words: `missing-thing` -> "Missing thing". */
export const ruleName = (rule: string) => {
  const words = rule.replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function Severity({ severity }: { severity: string }) {
  return (
    <span className="nowrap">
      <span className={`sev-dot sev-dot--${severity}`} /> {SEVERITY_WORDS[severity] ?? severity}
    </span>
  );
}

export default function Findings() {
  const { project } = useBackend();
  const findings = useFindings();
  const groups = useMemo(() => groupFindings(findings.data ?? []), [findings.data]);
  return (
    <div className="page">
      <div>
        <h1 className="m-0">Findings</h1>
        <p className="page__lede text-sm mt-1">
          What the automatic checks flagged and nobody has settled, by check. Pick a check to see its items.
        </p>
      </div>
      <QueryState isPending={findings.isPending} error={findings.error} onRetry={findings.refetch} isEmpty={groups.length === 0}
        empty="No open findings.">
        <div className="overflow-x-auto">
          <table className="table" data-testid="checks">
            <thead>
              <tr><th>Check</th><th>Level</th><th className="table__num">Open</th></tr>
            </thead>
            <tbody>
              {groups.map(([rule, list]) => (
                <tr key={rule}>
                  <td title={rule}><Link to={findingsCheckPath(project.slug, rule)}>{ruleName(rule)}</Link></td>
                  <td><Severity severity={list[0].severity} /></td>
                  <td className="table__num tabular">{list.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </QueryState>
    </div>
  );
}

/** One check's open findings, one row each, with the items they are about. */
export function FindingsCheck() {
  const { rule = '' } = useParams();
  const { project } = useBackend();
  const findings = useFindings();
  const index = useSubjectIndex();
  const list = useMemo(() => (findings.data ?? []).filter((f) => f.rule === rule && f.open !== false), [findings.data, rule]);
  return (
    <div className="page">
      <div>
        <nav className="crumbs">
          <Link to={findingsPath(project.slug)}>Findings</Link> › {ruleName(rule)}
        </nav>
        <h1 className="m-0">{ruleName(rule)}</h1>
        {list.length ? (
          <p className="page__lede text-sm mt-1 tabular">
            <Severity severity={list[0].severity} /> · {list.length} open
          </p>
        ) : null}
      </div>
      <QueryState isPending={findings.isPending} error={findings.error} onRetry={findings.refetch} isEmpty={list.length === 0}
        empty="Nothing open for this check.">
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr><th>What was found</th><th>Items</th></tr>
            </thead>
            <LazyList as="tbody" columns={2} pageSize={100} items={list} keyOf={(f) => f.id} resetKey={rule}
              render={(f) => (
                <tr className="align-top" title={f.message}>
                  <td>{f.text ?? f.message}</td>
                  <td>
                    <span className="flex flex-wrap gap-2">
                      {f.subjects.map((s) => <SubjectLink key={s} sid={s} index={index.data} />)}
                    </span>
                  </td>
                </tr>
              )} />
          </table>
        </div>
      </QueryState>
    </div>
  );
}
