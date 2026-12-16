// Superadmin: what each role can do (hosted/service/roles.py), and who is on
// this project's team in which role. New sign-ups wait
// here too; giving one a role approves the account and adds it to the team in
// one step. "Remove" takes a person off the team (their votes stay, uncounted).
import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { saveErrorMessage, useBackend } from '../api/backend';
import type { TeamMember } from '../api/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Fact, Facts } from '../components/Facts';
import { QueryState } from '../components/QueryState';
import { useToast } from '../components/Toast';
import { useInvalidateResources, useResource } from '../hooks/useResource';
import { projectPath } from '../lib/paths';
import { useUserAdminAPI } from '../snapgate';

type Role = 'voter' | 'curator';

function RoleMenu({ label, value, onChange, placeholder }: {
  label: string;
  value: Role | '';
  onChange: (r: Role) => void;
  placeholder?: string;
}) {
  return (
    <select className="form__input" aria-label={label} value={value} onChange={(e) => e.target.value && onChange(e.target.value as Role)}>
      {placeholder ? <option value="">{placeholder}</option> : null}
      <option value="voter">Voter</option>
      <option value="curator">Curator</option>
    </select>
  );
}

export default function People() {
  const backend = useBackend();
  const { project, can } = backend;
  const admin = useUserAdminAPI();
  const invalidate = useInvalidateResources();
  const { showToast } = useToast();
  const team = useResource([project.slug, 'team'], () => backend.team!(), { enabled: can.adminTeam && !!backend.team });
  const approved = useResource([project.slug, 'approvedUsers'], () => backend.approvedUsers!(), {
    enabled: can.adminTeam && !!backend.approvedUsers,
  });
  const waiting = useResource(['pendingUsers'], () => admin.listUsers({ status: 'pending' }), { enabled: can.adminAccounts });
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const [adding, setAdding] = useState('');

  if (!can.adminTeam) return <Navigate to={projectPath(project.slug)} replace />;

  const members = team.data ?? [];
  const others = (approved.data ?? []).filter((u) => !members.some((m) => m.user_id === u.id));
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      for (const k of [[project.slug, 'team'], [project.slug, 'approvedUsers'], ['pendingUsers']]) invalidate(k);
      if (done) showToast(done);
    } catch (e) {
      showToast(saveErrorMessage(e), 'error');
    }
  };

  return (
    <div className="page">
      <div>
        <h1 className="m-0">People</h1>
        <p className="m-0 mt-1">Each person on the {project.title} team has a role, which controls what they can do at {window.location.host}.</p>
      </div>

      <Facts>
        <Fact label="Voter">Voters answer questions, and each answer counts as a vote.</Fact>
        <Fact label="Curator">
          Curators can vote, and they also make the final decision on each question. They can undo a decision until it
          gets merged into {project.title} on GitHub.
        </Fact>
        <Fact label="Superadmin">
          Superadmins approve new accounts, assign roles and add projects. A superadmin who also wants to vote needs one
          of the other two roles.
        </Fact>
      </Facts>

      {(waiting.data?.users ?? []).length ? (
        <section className="section">
          <h2 className="section__title">New sign-ups</h2>
          <p className="muted text-sm m-0">These people have signed up, but they can't see anything until you give them a role.</p>
          <div className="overflow-x-auto">
            <table className="table people-table">
              <thead><tr><th>Name</th><th>Email</th><th>Role</th></tr></thead>
              <tbody>
                {(waiting.data?.users ?? []).map((u) => (
                  <tr key={u.id}>
                    <td className="font-medium">{u.name}</td>
                    <td className="muted">{u.email}</td>
                    <td>
                      <RoleMenu label={`Role for ${u.name}`} value="" placeholder="Choose a role…"
                        onChange={(r) => void act(async () => {
                          await admin.approveUser(u.id);
                          await backend.setMember!(u.id, r);
                        }, `${u.name} can now sign in.`)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="section">
        <h2 className="section__title">Team</h2>
        <QueryState isPending={team.isPending} error={team.error} onRetry={team.refetch}
          isEmpty={members.length === 0} empty="No one is on this team yet.">
          <div className="overflow-x-auto">
            <table className="table people-table">
              <thead><tr><th>Name</th><th>Email</th><th>Role</th><th aria-label="Remove from team" /></tr></thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.user_id}>
                    <td className="font-medium">{m.name}</td>
                    <td className="muted">{m.email}</td>
                    <td><RoleMenu label={`Role of ${m.name}`} value={m.role} onChange={(r) => void act(() => backend.setMember!(m.user_id, r))} /></td>
                    <td><button type="button" className="btn btn--sm" onClick={() => setRemoving(m)}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </QueryState>
        {others.length ? (
          <div className="toolbar">
            <select className="form__input" aria-label="Add someone" value={adding} onChange={(e) => setAdding(e.target.value)}>
              <option value="">Add someone who has an account…</option>
              {others.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
            </select>
            <button type="button" className="btn btn--sm" disabled={!adding}
              onClick={() => void act(() => backend.setMember!(Number(adding), 'voter')).then(() => setAdding(''))}>
              Add as voter
            </button>
          </div>
        ) : null}
      </section>

      {can.adminAccounts ? (
        <p className="text-sm m-0">
          <Link to="/projects">All projects</Link> · <Link to="/admin/accounts">All accounts</Link>
        </p>
      ) : null}

      <ConfirmDialog isOpen={!!removing} title="Remove from team"
        message={removing ? `Take ${removing.name} off this project's team? Their votes stay but stop counting.` : ''}
        confirmLabel="Remove" destructive onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          const m = removing!;
          setRemoving(null);
          await act(() => backend.removeMember!(m.user_id));
        }} />
    </div>
  );
}
