// The project's name (its home), then Decisions (curators) and People
// (superadmins); the person's account menu on the right.
import { Link, NavLink } from 'react-router';
import { useBackend } from '../api/backend';
import { UserMenu } from '../snapgate';
import { decisionsPath, peoplePath, projectPath } from '../lib/paths';

const navClass = ({ isActive }: { isActive: boolean }) => `nav__link${isActive ? ' nav__link--active' : ''}`;

export function NavBar() {
  const { project, can } = useBackend();
  return (
    <nav className="nav">
      <Link to={projectPath(project.slug)} className="nav__brand">{project.title}</Link>
      <div className="nav__links">
        {can.decide ? <NavLink to={decisionsPath(project.slug)} className={navClass}>Decisions</NavLink> : null}
        {can.adminTeam ? <NavLink to={peoplePath(project.slug)} className={navClass}>People</NavLink> : null}
      </div>
      <span className="nav__spacer" />
      <UserMenu badge={null} />
    </nav>
  );
}

/** Hosted pages outside a project: brand and account only. */
export function PlainNav() {
  return (
    <nav className="nav">
      <Link to="/projects" className="nav__brand">Curation review</Link>
      <span className="nav__spacer" />
      <UserMenu badge={null} />
    </nav>
  );
}
