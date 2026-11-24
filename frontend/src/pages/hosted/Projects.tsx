// The projects you are on (all of them for a superadmin), as one table. At
// `/` a person on exactly one project goes straight to it. A superadmin's rows also show where the project comes from on GitHub
// and a "Check now" button, and an "Add a project" button opens the add form.
// Results show as toasts, so nothing on the page moves.
import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { saveErrorMessage } from '../../api/backend';
import {
  adminCreateProject, adminListProjects, adminSyncProject, listHostedProjects,
  type AdminProject, type HostedProject, type NewProject,
} from '../../api/hosted';
import { BaseModal } from '../../components/common/BaseModal';
import { QueryState } from '../../components/QueryState';
import { useToast } from '../../components/Toast';
import { useInvalidateResources, useResource } from '../../hooks/useResource';
import { projectPath } from '../../lib/paths';
import { useHostedSession } from './session';

const ROLE: Record<string, { label: string; hint: string }> = {
  curator: { label: 'Curator', hint: 'You vote and make the decisions.' },
  voter: { label: 'Voter', hint: 'You vote; curators make the decisions.' },
};

/** "Nov 18, 2026" from an ISO timestamp. */
function day(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** "owner/repo" and a link for a GitHub URL; dev sources have no link. */
function repoLink(repo: string): { text: string; href: string | null } {
  const m = repo.match(/^https?:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/);
  return m ? { text: m[1], href: repo } : { text: repo, href: null };
}

export default function Projects({ openOnlyOne = false }: { openOnlyOne?: boolean }) {
  const { me } = useHostedSession();
  const superadmin = me?.site_role === 'superadmin';
  const projects = useResource(['projects'], () => listHostedProjects());
  const admin = useResource(['adminProjects'], () => adminListProjects(), { enabled: superadmin });
  const [adding, setAdding] = useState(false);
  const list = projects.data ?? [];
  if (openOnlyOne && list.length === 1) return <Navigate to={projectPath(list[0].slug)} replace />;
  const bySlug = new Map((admin.data ?? []).map((a) => [a.slug, a]));
  return (
    <div className="page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="m-0">Projects</h1>
          <p className="page__lede text-sm mt-1">Pick a project to review.</p>
        </div>
        {superadmin ? (
          <button type="button" className="btn" onClick={() => setAdding(true)}>Add a project</button>
        ) : null}
      </div>
      <QueryState isPending={projects.isPending} error={projects.error} onRetry={projects.refetch} isEmpty={list.length === 0}
        empty={superadmin ? 'No projects yet.' : "You are not on any project's team yet. Ask an admin to add you."}>
        <div className="overflow-x-auto">
          <table className="table" data-testid="projects">
            <thead>
              <tr>
                <th>Project</th>
                <th>Your role</th>
                <th>Updated</th>
                {superadmin ? <><th>GitHub</th><th /></> : null}
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <ProjectRow key={p.slug} p={p} admin={superadmin ? bySlug.get(p.slug) : undefined} superadmin={superadmin} />
              ))}
            </tbody>
          </table>
        </div>
      </QueryState>
      {superadmin ? <AddProject isOpen={adding} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function ProjectRow({ p, admin, superadmin }: { p: HostedProject; admin: AdminProject | undefined; superadmin: boolean }) {
  const role = p.role ? ROLE[p.role] : undefined;
  return (
    <tr>
      <td><Link to={projectPath(p.slug)} className="font-semibold">{p.name}</Link></td>
      <td title={role?.hint}>{role ? role.label : <span className="muted">Not on the team</span>}</td>
      <td className="muted nowrap">{p.synced_at ? day(p.synced_at) : 'Not loaded yet'}</td>
      {superadmin ? <AdminCells p={p} admin={admin} /> : null}
    </tr>
  );
}

/** Superadmin: the project's GitHub repository (or its last fetch error) and "Check now". */
function AdminCells({ p, admin }: { p: HostedProject; admin: AdminProject | undefined }) {
  const invalidate = useInvalidateResources();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!admin?.repo) return <><td className="muted">-</td><td /></>;
  const link = repoLink(admin.repo);
  const check = async () => {
    setBusy(true);
    try {
      const r = await adminSyncProject(p.slug);
      if (r.last_error) showToast(`${p.name}: ${r.last_error}`, 'error');
      else showToast(`${p.name} is up to date.`);
      invalidate(['adminProjects']);
      invalidate(['projects']);
    } catch (e) {
      showToast(saveErrorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <td>
        <span title={`Branch: ${admin.branch ?? '-'}`}>
          {link.href ? <a href={link.href} target="_blank" rel="noreferrer">{link.text}</a> : link.text}
        </span>
        {admin.last_error ? <div className="repo-error text-sm">{admin.last_error}</div> : null}
      </td>
      <td>
        {!admin.repo.startsWith('dev:') ? (
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void check()}
            title="Load the newest version from GitHub now (the site also checks every few minutes)">
            Check now
          </button>
        ) : null}
      </td>
    </>
  );
}

const EMPTY: NewProject = { slug: '', name: '', repo: '', branch: 'master' };

/** Superadmin: the add-a-project form, in a dialog. */
function AddProject({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const invalidate = useInvalidateResources();
  const { showToast } = useToast();
  const [form, setForm] = useState<NewProject>(EMPTY);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof NewProject) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const submit = async () => {
    setBusy(true);
    try {
      const p = await adminCreateProject(form);
      if (p.last_error) showToast(`${p.name}: ${p.last_error}`, 'error');
      else showToast(`Added ${p.name}. Put people on its team from the project's Team page.`);
      invalidate(['adminProjects']);
      invalidate(['projects']);
      setForm(EMPTY);
      onClose();
    } catch (e) {
      showToast(saveErrorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <BaseModal isOpen={isOpen} onClose={onClose} title="Add a project" size="md">
      <form className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="text-sm m-0">The repository must be public on GitHub and commit its snapshot file (<code>snapshot:</code> in its workbench.yaml).</p>
        <div className="form__row">
          <label className="form__label" htmlFor="np-name">Name</label>
          <input id="np-name" className="form__input" required placeholder="My schema" value={form.name} onChange={set('name')} />
        </div>
        <div className="form__row">
          <label className="form__label" htmlFor="np-slug">Short name (in links)</label>
          <input id="np-slug" className="form__input" required pattern="[a-z0-9][a-z0-9-]{1,40}" placeholder="my-schema" value={form.slug} onChange={set('slug')} />
        </div>
        <div className="form__row">
          <label className="form__label" htmlFor="np-repo">GitHub repository</label>
          <input id="np-repo" className="form__input" required placeholder="https://github.com/owner/repo" value={form.repo} onChange={set('repo')} />
        </div>
        <div className="form__row">
          <label className="form__label" htmlFor="np-branch">Branch</label>
          <input id="np-branch" className="form__input" required value={form.branch} onChange={set('branch')} />
        </div>
        <BaseModal.Footer>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={busy}>Add project</button>
        </BaseModal.Footer>
      </form>
    </BaseModal>
  );
}
