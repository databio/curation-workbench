// How curation works: a figure of the process, then each step in a few sentences.
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useBackend } from '../api/backend';
import { usePending, useReview } from '../hooks/useData';
import { projectPath } from '../lib/paths';
import { topicsOf } from '../lib/queue';

export default function About() {
  const { project } = useBackend();
  const review = useReview();
  const repo = usePending().data?.repository?.url;
  const site = window.location.host;
  // Open questions per source (not shown until they load). Items nothing was
  // found wrong with ('none') are queued by the same automated checks.
  const counts = useMemo(() => {
    const n = { matching: 0, checks: 0 };
    for (const t of topicsOf(review.data)) for (const sid of t.sids) n[t.sources[sid] === 'ai' ? 'matching' : 'checks'] += 1;
    return n;
  }, [review.data]);
  const open = (n: number) => (review.data ? ` There are ${n} of these open right now.` : '');

  return (
    <div className="page">
      <div className="stack">
        <h1 className="m-0">How {project.title} curation works</h1>
        <p className="lede">
          We keep {project.title} in a GitHub repository, and you can help us improve it at {site}. The site shows you
          questions about individual terms and fields, and your answers help us decide what to change.
        </p>
      </div>

      <figure className="flow" aria-label="Steps in the curation process">
        <ol className="flow__steps">
          <Step title={project.title} who="GitHub repository">The current terms and schema</Step>
          <Step title="Questions" who="Automated, or from people">Each one is about a single term or field</Step>
          <Step title="Votes" who="Voters and curators">Anyone on the team can answer</Step>
          <Step title="Decision" who="Curators">A curator reviews the votes and decides</Step>
          <Step title="Pull request" who="GitHub Action">Runs once a day to update the files</Step>
        </ol>
        <p className="flow__loop">After we merge the pull request, the site updates to the new version of {project.title}</p>
      </figure>

      <section className="stack">
        <h2 className="m-0">What is a question?</h2>
        <p className="lede">
          A question asks about one specific thing in {project.title}, like a term or a field. For example, it might
          ask whether a definition is clear, or whether a term matches one that already exists in another ontology.
          You answer by clicking a button.
        </p>
      </section>

      <section className="stack">
        <h2 className="m-0">Where questions come from</h2>
        <p className="lede">Most questions are generated automatically, but people can also raise them.</p>
        <h3 className="m-0">Automated questions</h3>
        <ul className="lede">
          <li>
            <strong>AI matching.</strong> We use an AI model to compare each term to our other terms and to terms in
            other ontologies. If two terms look similar, we ask you whether they really match, because the model is
            sometimes wrong.{open(counts.matching)}
          </li>
          <li>
            <strong>Automated checks.</strong> A script looks for problems like a very short definition or a field
            with no example. It also adds a question for anything that no one has reviewed yet.{open(counts.checks)}
          </li>
        </ul>
        <h3 className="m-0">Questions from people</h3>
        <p className="lede">
          If you notice a problem while you're answering, you can click "Something else is wrong…" and write a note. A
          curator will read it along with the votes. You can also open an issue or a pull request{' '}
          {repo ? <a href={repo} target="_blank" rel="noreferrer">on GitHub</a> : 'on GitHub'}. For now, we review
          those on GitHub, and they don't show up here as questions.
        </p>
      </section>

      <section className="stack">
        <h2 className="m-0">Voting and deciding</h2>
        <p className="lede">
          If you're on the team, your answer counts as a vote. You can skip a question if you're not sure, and you can
          take back your answer any time before a curator decides. The curator reads the votes and notes and then makes
          the final decision, which doesn't have to follow the majority.
        </p>
      </section>

      <section className="stack">
        <h2 className="m-0">Updating {project.title} on GitHub</h2>
        <p className="lede">
          Decisions are stored in a database at {site}. Once a day, a GitHub Action checks for new decisions, makes
          the changes in the {project.title} repository, and opens a pull request. After we merge it, the new version
          shows up here within a few minutes.
        </p>
      </section>

      <p className="m-0"><Link to={projectPath(project.slug)} className="btn btn--primary">Go to the questions</Link></p>
    </div>
  );
}

function Step({ title, who, children }: { title: string; who: string; children: React.ReactNode }) {
  return (
    <li className="flow__step">
      <strong>{title}</strong>
      <span className="flow__who">{who}</span>
      <span className="text-sm">{children}</span>
    </li>
  );
}
