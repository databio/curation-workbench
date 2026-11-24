// The question page, one card at a time.
//
//   ?topic=<track>/<type>   the topic's questions you have not answered, in order
//   ?sid=<sid>              every open question about one item (links from the project site)
//   ?decide=1               curators: questions with votes, to settle
//   (none)                  the first topic with questions left
import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { useBackend } from '../api/backend';
import { QueryState } from '../components/QueryState';
import { QuestionCard, type Outcome } from '../components/QuestionCard';
import { useToast } from '../components/Toast';
import { useQuestions, useReview, useReviewType } from '../hooks/useData';
import { askPath, projectPath } from '../lib/paths';
import { leftIn, questionKey, questionMap, toDecide, topicsFor, topicsOf, type Topic } from '../lib/queue';
import type { Question } from '../api/types';

const DECIDE_CLICKS_KEY = 'cwb.decideClicks';

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // Private windows: the setting lasts for this page only.
  }
}

export default function Ask() {
  const { project, can } = useBackend();
  const [params] = useSearchParams();
  const review = useReview();
  const questions = useQuestions();
  const topics = useMemo(() => topicsOf(review.data), [review.data]);
  const qmap = useMemo(() => questionMap(questions.data), [questions.data]);
  const [decideClicks, setDecideClicks] = useState(() => readFlag(DECIDE_CLICKS_KEY));
  const topicId = params.get('topic');
  const sid = params.get('sid');
  const deciding = params.get('decide') === '1' && can.decide;

  const loading = review.isPending || questions.isPending;
  if (loading || review.error || questions.error) {
    return <QueryState isPending={loading} error={review.error ?? questions.error} onRetry={() => { void review.refetch(); void questions.refetch(); }}>{null}</QueryState>;
  }

  if (sid) return <ItemQuestions sid={sid} topics={topicsFor(topics, sid)} qmap={qmap} decideClicks={decideClicks} />;

  const toggle = can.decide && !deciding ? (
    <label className="question-page__toggle">
      <input type="checkbox" checked={decideClicks} onChange={(e) => {
        setDecideClicks(e.target.checked);
        writeFlag(DECIDE_CLICKS_KEY, e.target.checked);
      }} />
      My clicks decide (no vote)
    </label>
  ) : null;

  if (deciding) {
    const queue = toDecide(topics, qmap);
    return <Queue key="decide" items={queue} qmap={qmap} decideClicks={false} heading="Questions with votes"
      lede={(n) => (n ? `${n} to settle` : '')} empty="Nothing is waiting for a decision." showQuestion />;
  }

  const topic = topics.find((t) => t.id === topicId);
  if (!topic) {
    const next = topics.find((t) => leftIn(t, qmap).length > 0);
    return next ? <Navigate to={askPath(project.slug, { topic: next.id })} replace /> : <Navigate to={projectPath(project.slug)} replace />;
  }
  const items = leftIn(topic, qmap).map((s) => ({ topic, sid: s }));
  return <Queue key={topic.id} items={items} qmap={qmap} decideClicks={decideClicks} topic={topic} toggle={toggle}
    heading={topic.question} lede={(n) => `${n} left`} empty="You have answered every question here." nextTopic={
      topics.find((t) => t.id !== topic.id && leftIn(t, qmap).length > 0)
    } />;
}

/** One card at a time from `items`; a click (or Skip) moves to the next. */
function Queue({ items, qmap, decideClicks, topic, toggle, heading, lede, empty, nextTopic, showQuestion = false }: {
  items: { topic: Topic; sid: string }[];
  qmap: Map<string, Question>;
  decideClicks: boolean;
  topic?: Topic;
  toggle?: React.ReactNode;
  heading: string;
  lede: (left: number) => string;
  empty: string;
  nextTopic?: Topic;
  showQuestion?: boolean;
}) {
  const { project } = useBackend();
  // Answered or skipped here, so the next card shows before the server's
  // answer comes back; `back` reopens one of them.
  const [passed, setPassed] = useState<Set<string>>(() => new Set());
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const [back, setBack] = useState<{ topic: Topic; sid: string } | null>(null);
  const [last, setLast] = useState<Outcome | null>(null);
  const key = (x: { topic: Topic; sid: string }) => questionKey(x.sid, x.topic.id);
  const waiting = items.filter((x) => !passed.has(key(x)));
  const current = back ?? waiting.find((x) => !skipped.has(key(x)));

  const pass = (x: { topic: Topic; sid: string }) => {
    setPassed((s) => new Set(s).add(key(x)));
    setBack(null);
  };

  return (
    <div className="page question-page">
      <div className="question-page__head">
        <Link to={projectPath(project.slug)} className="text-sm">← All questions</Link>
        {topic ? <p className="eyebrow m-0">{topic.trackTitle} · {topic.title}</p> : null}
        <h1 className="question-page__title">{heading}</h1>
        <div className="question-page__meta">
          <span className="muted tabular">{lede(waiting.length)}</span>
          {toggle}
        </div>
      </div>

      {last ? (
        <p className="question-page__saved" role="status">
          {last.how === 'decision' ? 'Decided' : 'Saved'} for <strong>{last.title}</strong>: {last.label} ·{' '}
          <button type="button" className="link-button" onClick={() => {
            setBack({ topic: last.topic, sid: last.sid });
            setLast(null);
          }}>
            Go back
          </button>
        </p>
      ) : null}

      {current ? (
        <TopicItem key={key(current)} topic={current.topic} sid={current.sid} question={qmap.get(key(current))}
          decideClicks={decideClicks} showQuestion={showQuestion}
          onDone={(o) => {
            setLast(o);
            pass(current);
          }}
          onSkip={() => {
            setSkipped((s) => new Set(s).add(key(current)));
            setBack(null);
          }} />
      ) : (
        <div className="question-page__end">
          <p className="m-0">{waiting.length ? `You skipped ${waiting.length}.` : empty}</p>
          <div className="toolbar">
            {waiting.length ? <button type="button" className="btn" onClick={() => setSkipped(new Set())}>Show the skipped ones</button> : null}
            {nextTopic ? (
              <Link to={askPath(project.slug, { topic: nextTopic.id })} className="btn btn--primary">Next: {nextTopic.title}</Link>
            ) : null}
            <Link to={projectPath(project.slug)} className="btn">All questions</Link>
          </div>
        </div>
      )}
    </div>
  );
}

/** Every open question about one item, each with its topic's question above it. */
function ItemQuestions({ sid, topics, qmap, decideClicks }: {
  sid: string;
  topics: Topic[];
  qmap: Map<string, Question>;
  decideClicks: boolean;
}) {
  const { project } = useBackend();
  const { showToast } = useToast();
  return (
    <div className="page question-page">
      <div className="question-page__head">
        <Link to={projectPath(project.slug)} className="text-sm">← All questions</Link>
        <h1 className="question-page__title">{topics.length ? `${topics.length} open question${topics.length === 1 ? '' : 's'}` : 'No open questions'}</h1>
      </div>
      {topics.length === 0 ? <p className="muted m-0">Nothing to answer about this item right now.</p> : null}
      {topics.map((t) => (
        <TopicItem key={t.id} topic={t} sid={sid} question={qmap.get(questionKey(sid, t.id))} decideClicks={decideClicks}
          showQuestion onDone={(o) => showToast(`${o.how === 'decision' ? 'Decided' : 'Saved'}: ${o.label}`)} />
      ))}
    </div>
  );
}

/** Loads the topic's items and shows the card for one of them. */
function TopicItem({ topic, sid, question, decideClicks, showQuestion, onDone, onSkip }: {
  topic: Topic;
  sid: string;
  question: Question | undefined;
  decideClicks: boolean;
  showQuestion: boolean;
  onDone: (o: Outcome) => void;
  onSkip?: () => void;
}) {
  const page = useReviewType(topic.track, topic.type);
  const item = page.data?.items.find((i) => i.sid === sid);
  // An item that left the topic (the schema changed) is passed over.
  useEffect(() => {
    if (page.data && !item) onSkip?.();
  }, [page.data, item, onSkip]);
  return (
    <QueryState isPending={page.isPending} error={page.error} onRetry={page.refetch}>
      {item ? (
        <QuestionCard item={item} topic={topic} question={question} decideClicks={decideClicks}
          showQuestion={showQuestion} onDone={onDone} onSkip={onSkip} />
      ) : null}
    </QueryState>
  );
}
