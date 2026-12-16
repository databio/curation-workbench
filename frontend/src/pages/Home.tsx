// A project's home: what the project is, what a question is, what is left for
// you, your role, then the two ways in: start with the next question, or choose
// a topic. Curators also see how many questions have votes to decide on.
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useBackend } from '../api/backend';
import { Fact, Facts } from '../components/Facts';
import { QueryState } from '../components/QueryState';
import { useQuestions, useReview } from '../hooks/useData';
import { aboutPath, askPath, peoplePath } from '../lib/paths';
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
  const onTeam = can.vote || can.decide;
  // "331 about Vocabulary and 144 about Schema", from the tracks with questions left.
  const perTrack = tracks
    .map((head) => ({
      title: head.trackTitle,
      n: topics.filter((t) => t.track === head.track).reduce((sum, t) => sum + (left.get(t.id) ?? 0), 0),
    }))
    .filter((t) => t.n)
    .map((t) => `${t.n} about ${t.title}`)
    .join(' and ');

  return (
    <div className="page">
      <QueryState isPending={loading} error={review.error ?? questions.error}
        onRetry={() => { void review.refetch(); void questions.refetch(); }}>
        <div className="stack">
          <h1 className="m-0">Help us review {project.title}</h1>
          <p className="lede">
            {review.data?.description ? `${review.data.description} ` : ''}
            You can help us improve it by answering questions about individual terms and fields, like whether a
            definition is clear or whether two terms mean the same thing.
          </p>
          <p className="lede">
            Most of the questions are generated automatically, and then people review them. You can read more about{' '}
            <Link to={aboutPath(project.slug)}>how curation works</Link>.
          </p>
          <Facts>
            {onTeam ? (
              <Fact label="Your questions">
                {total ? <><strong className="tabular">{total}</strong> left to answer: {perTrack}.</> : 'All answered. Thank you!'}
              </Fact>
            ) : null}
            <Fact label="Your role"><MyRole /></Fact>
          </Facts>
        </div>

        {onTeam && (first || toSettle) ? (
          <section className="stack">
            <h2 className="m-0">Answer the next question</h2>
            <p className="lede">
              If you just want to get started, this takes you through all of the topics below in order. Each topic
              starts with its highest-priority questions.
            </p>
            <div className="toolbar">
              {first ? (
                <Link to={askPath(project.slug, { topic: first.id })} className="btn btn--primary btn--lg">Start answering</Link>
              ) : null}
              {toSettle ? (
                <Link to={askPath(project.slug, { decide: true })} className="btn btn--lg">
                  Decide {toSettle} question{toSettle === 1 ? '' : 's'} with votes
                </Link>
              ) : null}
            </div>
          </section>
        ) : null}

        <section className="stack">
          <h2 className="m-0">Choose a topic</h2>
          <p className="lede">If you'd rather work on one type of question, you can pick a topic here.</p>
        {tracks.map((head) => (
          <section key={head.track} className="track">
            <div>
              <h3 className="track__title">{head.trackTitle}</h3>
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
        </section>
      </QueryState>
    </div>
  );
}

/** The person's role on this project and what it lets them do. */
function MyRole() {
  const { project, can } = useBackend();
  const people = <Link to={peoplePath(project.slug)}>People page</Link>;
  if (!can.vote && !can.decide) {
    return can.adminTeam
      ? <><strong>Superadmin.</strong> You can add people and change roles. If you also want to vote, give yourself a role on the {people}.</>
      : <><strong>None.</strong> You're not on the team yet, so you can look around but you can't answer questions.</>;
  }
  return (
    <>
      {can.decide
        ? <><strong>Curator.</strong> You can vote on questions and make the final decisions.</>
        : <><strong>Voter.</strong> You can vote on questions, and then a curator makes the final decision.</>}
      {can.adminTeam ? <> You're also a superadmin, so you can add people and change roles on the {people}.</> : null}
    </>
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
