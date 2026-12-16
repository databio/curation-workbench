// Every page URL in one place; all are project-scoped (/p/:project/...).
export const projectPath = (p: string) => `/p/${encodeURIComponent(p)}`;

/** The question page: one topic, one item's questions, or (curators) the questions with votes. */
export function askPath(p: string, { topic, sid, decide }: { topic?: string; sid?: string; decide?: boolean } = {}): string {
  const s = new URLSearchParams();
  if (topic) s.set('topic', topic);
  if (sid) s.set('sid', sid);
  if (decide) s.set('decide', '1');
  const text = s.toString();
  return `${projectPath(p)}/q${text ? `?${text}` : ''}`;
}

export const decisionsPath = (p: string) => `${projectPath(p)}/decisions`;
export const aboutPath = (p: string) => `${projectPath(p)}/about`;
export const peoplePath = (p: string) => `${projectPath(p)}/people`;
