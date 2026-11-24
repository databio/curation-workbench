// Which questions are left for a person, and in what order. A topic is one
// review type ("vocabulary/links"); a question is one item in one topic. The
// order is the review index's queue order (highest priority first).
import type { Item, Question, ReviewIndex } from '../api/types';

export interface Topic {
  /** The review type, `"<track>/<type>"`: also the question's `review_type`. */
  id: string;
  track: string;
  type: string;
  title: string;
  question: string;
  help: string;
  trackTitle: string;
  trackBlurb: string;
  /** The topic's items, in queue order. */
  sids: string[];
}

export function topicsOf(index: ReviewIndex | undefined): Topic[] {
  return (index?.tracks ?? []).flatMap((t) => t.types.map((ty) => ({
    id: `${t.id}/${ty.id}`,
    track: t.id,
    type: ty.id,
    title: ty.title,
    question: ty.question ?? ty.title,
    help: ty.help ?? '',
    trackTitle: t.title,
    trackBlurb: t.blurb ?? '',
    sids: ty.sids ?? [],
  })));
}

export const questionKey = (sid: string, reviewType: string) => `${reviewType}|${sid}`;

export function questionMap(questions: Question[] | undefined): Map<string, Question> {
  return new Map((questions ?? []).map((q) => [questionKey(q.sid, q.review_type), q]));
}

/** Nothing left for this person: their vote counts, or the question is closed. */
export function doneForMe(q: Question | undefined): boolean {
  return !!q && (q.state === 'resolved' || (!!q.mine && !q.mine.stale));
}

/** The topic's items this person still has to answer, in queue order. */
export function leftIn(topic: Topic, questions: Map<string, Question>): string[] {
  return topic.sids.filter((sid) => !doneForMe(questions.get(questionKey(sid, topic.id))));
}

/** Curators: open questions that have counted votes, topic by topic in queue order. */
export function toDecide(topics: Topic[], questions: Map<string, Question>): { topic: Topic; sid: string }[] {
  return topics.flatMap((topic) => topic.sids
    .filter((sid) => {
      const q = questions.get(questionKey(sid, topic.id));
      return !!q && q.state === 'open' && q.total > 0;
    })
    .map((sid) => ({ topic, sid })));
}

/** The topics that list this item (an item can sit under several questions). */
export function topicsFor(topics: Topic[], sid: string): Topic[] {
  return topics.filter((t) => t.sids.includes(sid));
}

const KIND_WORD: Record<string, string> = {
  term: 'A term',
  slot: 'A field',
  class: 'A record type',
  enum: 'A list of terms',
  subset: 'A group of terms',
  usage: 'A field setting',
  module: 'A section of the schema',
};

/** "A term in the FeatureType list." / "A field in track geometry." from the item's kind and container. */
export function whatItIs(item: Pick<Item, 'kind' | 'container' | 'container_label'>): string {
  const head = KIND_WORD[item.kind] ?? `A ${item.kind}`;
  const label = item.container_label?.replace(/_/g, ' ');
  if (!label) return `${head}.`;
  const containerKind = item.container?.split(':', 1)[0];
  if (containerKind === 'enum') return `${head} in the ${label} list.`;
  if (containerKind === 'class') return `${head} of ${label}.`;
  return `${head} in ${label}.`;
}
