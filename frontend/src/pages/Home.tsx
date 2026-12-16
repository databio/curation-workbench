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
          <h1 className="m-0">Help review {project.title}</h1>
          <p className="lede">
            {review.data?.description ? `${review.data.description} ` : ''}
            People improve it here by answering questions.
          </p>
          <p className="lede">
            A question points at one term or field and asks something specific, such as "Is this definition clear?"
            An AI matcher and automatic checks raise the questions. People answer them.{' '}
            <Link to={aboutPath(project.slug)} className="nowrap">How it works</Link>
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
            <h2 className="m-0">Start with the next question</h2>
            <p className="lede">This goes through every topic below in order, with the most important questions first.</p>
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
          <h2 className="m-0">Or choose a topic</h2>
          <p className="lede">Each topic asks one kind of question. Click a topic to answer only that kind.</p>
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
      ? <><strong>Superadmin.</strong> You manage the team. To vote or decide, give yourself a role on the {people}.</>
      : <><strong>None yet.</strong> You can look around, but only team members can answer.</>;
  }
  return (
    <>
      {can.decide
        ? <><strong>Curator.</strong> You can vote, and you can also decide.</>
        : <><strong>Voter.</strong> You answer questions. Curators decide.</>}
      {can.adminTeam ? <> You are also a superadmin: you choose the team on the {people}.</> : null}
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
