// The project routes (hosted.tsx adds sign-in, the project list and accounts
// around them):
//
// /                          your one project's home, or the project list
// /projects                  the project list (superadmin: add a project, GitHub)
// /login, /pending-approval  snapgate
// /p/:project                Home: questions left, Start, topics
// /p/:project/q              Questions, one card at a time (?topic=, ?sid=, ?decide=1)
// /p/:project/decisions      Decisions (waiting for GitHub, and earlier ones)
// /p/:project/people         People (superadmin)
// /p/:project/about          How it works, with a figure
// /admin/accounts            snapgate's account admin (superadmin)
// *                          NotFound
import type { RouteObject } from 'react-router';
import About from './pages/About';
import Ask from './pages/Ask';
import Decisions from './pages/Decisions';
import Home from './pages/Home';
import NotFound from './pages/NotFound';
import People from './pages/People';

export const projectChildren: RouteObject[] = [
  { index: true, element: <Home /> },
  { path: 'q', element: <Ask /> },
  { path: 'decisions', element: <Decisions /> },
  { path: 'people', element: <People /> },
  { path: 'about', element: <About /> },
  { path: '*', element: <NotFound /> },
];
