// A project's home: how many questions are left for you, a Start button, and
// the topics. Curators also see how many questions have votes to settle.
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useBackend } from '../api/backend';
import { QueryState } from '../components/QueryState';
import { useQuestions, useReview } from '../hooks/useData';
import { askPath } from '../lib/paths';
import { leftIn, questionMap, toDecide, topicsOf, type Topic } from '../lib/queue';

export default function Home() {
  const { project, can } = useBackend();
  const review = useReview();
  const questions = useQuestions();
  const topics = useMemo(() => topicsOf(review.data), [review.data]);
  const qmap = useMemo(() => questionMap(questions.data), [questions.data]);
  const loading = review.isPending || questions.isPending;
  const left = new Map(topics.map((t) => [t.id, leftIn(t, qmap).length]));
  const total = [...left.values()].reduce((a, b) => a + b, 0);
  const first = topics.find((t) => (left.get(t.id) ?? 0) > 0);
  const toSettle = can.decide ? toDecide(topics, qmap).length : 0;
  const tracks = [...new Map(topics.map((t) => [t.track, t])).values()];

  return (
    <div className="page">
      <QueryState isPending={loading} error={review.error ?? questions.error}
        onRetry={() => { void review.refetch(); void questions.refetch(); }}>
        <div className="home__start">
          <h1 className="m-0">{project.title}</h1>
          {!can.vote && !can.decide ? (
            <p className="m-0">You can look around, but you are not on this project's team, so you cannot answer.</p>
          ) : total ? (
            <p className="home__count m-0">You have <strong className="tabular">{total}</strong> question{total === 1 ? '' : 's'} left.</p>
          ) : (
            <p className="home__count m-0">You have answered every question. Thank you!</p>
          )}
          <div className="toolbar">
            {first && (can.vote || can.decide) ? (
              <Link to={askPath(project.slug, { topic: first.id })} className="btn btn--primary btn--lg">Start answering</Link>
            ) : null}
            {toSettle ? (
              <Link to={askPath(project.slug, { decide: true })} className="btn btn--lg">
                Settle {toSettle} question{toSettle === 1 ? '' : 's'} with votes
              </Link>
            ) : null}
          </div>
        </div>

        {tracks.map((head) => (
          <section key={head.track} className="track">
            <div>
              <h2 className="track__title">{head.trackTitle}</h2>
              {head.trackBlurb ? <p className="muted m-0">{head.trackBlurb}</p> : null}
            </div>
            <table className="topic-table">
              <thead><tr><th>Topic</th><th>Question</th><th className="topic-table__left">To answer</th></tr></thead>
              <tbody>
                {topics.filter((t) => t.track === head.track).map((t) => (
                  <TopicRow key={t.id} topic={t} left={left.get(t.id) ?? 0} />
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </QueryState>
    </div>
  );
}

function TopicRow({ topic, left }: { topic: Topic; left: number }) {
  const { project } = useBackend();
  return (
    <tr>
      <td className="topic-table__name">
        {left ? <Link to={askPath(project.slug, { topic: topic.id })}>{topic.title}</Link> : topic.title}
      </td>
      <td className="muted">{topic.question}</td>
      <td className="topic-table__left tabular">{left ? left : 'Done ✓'}</td>
    </tr>
  );
}
