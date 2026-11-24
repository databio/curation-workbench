// Every page URL in one place; all are project-scoped (/p/:project/...).
export const projectPath = (p: string) => `/p/${encodeURIComponent(p)}`;
export const typePath = (p: string, track: string, type: string) =>
  `${projectPath(p)}/review/${encodeURIComponent(track)}/${encodeURIComponent(type)}`;
export const subjectPath = (p: string, slug: string) => `${projectPath(p)}/subject/${encodeURIComponent(slug)}`;
export const browsePath = (p: string) => `${projectPath(p)}/browse`;
/** The Review queue searched for `q`, with the row `open` (`<sid>|<review type>`) in its side panel. */
export function queuePath(p: string, { q, open }: { q?: string; open?: string }): string {
  const s = new URLSearchParams();
  if (q) s.set('q', q);
  if (open) s.set('open', open);
  const text = s.toString();
  return text ? `${projectPath(p)}?${text}` : projectPath(p);
}
export const approvedPath = (p: string) => `${projectPath(p)}/approved`;
export const morePath = (p: string) => `${projectPath(p)}/more`;
export const historyPath = (p: string) => `${projectPath(p)}/history`;
export const findingsPath = (p: string) => `${projectPath(p)}/findings`;
export const findingsCheckPath = (p: string, rule: string) => `${findingsPath(p)}/${encodeURIComponent(rule)}`;
export const teamPath = (p: string) => `${projectPath(p)}/team`;
