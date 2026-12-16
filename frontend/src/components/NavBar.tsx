// The project's name, then Questions (the project's home and the question
// pages), Decisions (curators), People (superadmins) and About; the person's
// account menu on the right.
import { Link, NavLink, useLocation } from 'react-router';
import { useBackend } from '../api/backend';
import { UserMenu } from '../snapgate';
import { aboutPath, decisionsPath, peoplePath, projectPath } from '../lib/paths';

const navClass = ({ isActive }: { isActive: boolean }) => `nav__link${isActive ? ' nav__link--active' : ''}`;

export function NavBar() {
  const { project, can } = useBackend();
  const { pathname } = useLocation();
  const home = projectPath(project.slug);
  const onQuestions = [home, `${home}/q`].includes(pathname.replace(/\/$/, ''));
  return (
    <nav className="nav">
      <Link to={home} className="nav__brand">{project.title}</Link>
      <div className="nav__links">
        <Link to={home} className={navClass({ isActive: onQuestions })} aria-current={onQuestions ? 'page' : undefined}>Questions</Link>
        {can.decide ? <NavLink to={decisionsPath(project.slug)} className={navClass}>Decisions</NavLink> : null}
        {can.adminTeam ? <NavLink to={peoplePath(project.slug)} className={navClass}>People</NavLink> : null}
        <NavLink to={aboutPath(project.slug)} className={navClass}>About</NavLink>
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
