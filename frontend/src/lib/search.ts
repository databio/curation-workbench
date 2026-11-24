// Finding items by name or id: the Review queue's search and Browse's use
// the same matching.
import type { SubjectIndex } from '../api/types';
import { nameOf } from '../components/SubjectLink';

/** Lowercase, without spaces, `_` or `-`: "track_geometry" and "TrackGeometry" match. */
export const fold = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');

/** What a search looks in: the SID, the name, the label and the container (SID and name), each folded. */
export function hayOf(sid: string, index: SubjectIndex | undefined): string {
  const r = index?.[sid];
  const container = r?.container ?? '';
  const words = [sid, nameOf(sid, index), r?.name ?? '', container, container ? nameOf(container, index) : ''];
  return words.map(fold).join('|');
}

/**
 * The SIDs `q` matches (and of `kind`, when given): a name that is the
 * search, then one that starts with it, then the rest, each by name. No
 * search lists every item of the kind, by name.
 */
export function searchItems(index: SubjectIndex | undefined, q: string, kind = ''): string[] {
  const f = fold(q);
  if (!index || (!f && !kind)) return [];
  const out: { sid: string; rank: number; name: string }[] = [];
  for (const [sid, r] of Object.entries(index)) {
    if (kind && r.kind !== kind) continue;
    if (f && !hayOf(sid, index).includes(f)) continue;
    const name = fold(nameOf(sid, index));
    out.push({ sid, name, rank: !f ? 0 : name === f ? 0 : name.startsWith(f) ? 1 : 2 });
  }
  return out.sort((a, b) => a.rank - b.rank || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.sid < b.sid ? -1 : 1))
    .map((x) => x.sid);
}
