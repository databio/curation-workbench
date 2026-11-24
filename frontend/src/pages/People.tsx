// Superadmin: who is on this project's team, and as what. New sign-ups wait
// here too; giving one a role approves the account and adds it to the team in
// one step. "Remove" takes a person off the team (their votes stay, uncounted).
import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { saveErrorMessage, useBackend } from '../api/backend';
import type { TeamMember } from '../api/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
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
      <option value="voter">Voter (answers questions)</option>
      <option value="curator">Curator (also decides)</option>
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
        <p className="page__lede text-sm mt-1">Voters answer questions. Curators also decide.</p>
      </div>

      {(waiting.data?.users ?? []).length ? (
        <section className="section">
          <h2 className="section__title">New sign-ups</h2>
          <table className="table">
            <tbody>
              {(waiting.data?.users ?? []).map((u) => (
                <tr key={u.id}>
                  <td className="font-medium">{u.name}</td>
                  <td className="muted">{u.email}</td>
                  <td>
                    <RoleMenu label={`Role for ${u.name}`} value="" placeholder="Let in as…"
                      onChange={(r) => void act(async () => {
                        await admin.approveUser(u.id);
                        await backend.setMember!(u.id, r);
                      }, `${u.name} can now sign in.`)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      <section className="section">
        <h2 className="section__title">Team</h2>
        <QueryState isPending={team.isPending} error={team.error} onRetry={team.refetch}
          isEmpty={members.length === 0} empty="No one is on this team yet.">
          <div className="overflow-x-auto">
            <table className="table">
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
