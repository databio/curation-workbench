// How it works: a figure of the whole loop, then each step in a few sentences.
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useBackend } from '../api/backend';
import type { SuggestedBy } from '../api/types';
import { Fact, Facts } from '../components/Facts';
import { useReview } from '../hooks/useData';
import { projectPath } from '../lib/paths';
import { topicsOf } from '../lib/queue';

export default function About() {
  const { project } = useBackend();
  const review = useReview();
  // How many open questions each source raised (nothing is shown until they load).
  const counts = useMemo(() => {
    const n: Record<SuggestedBy, number> = { ai: 0, check: 0, none: 0 };
    for (const t of topicsOf(review.data)) for (const sid of t.sids) n[t.sources[sid] ?? 'none'] += 1;
    return n;
  }, [review.data]);
  const now = (k: SuggestedBy) => (review.data ? <strong className="tabular">{counts[k]} open now. </strong> : null);

  return (
    <div className="page">
      <div className="stack">
        <h1 className="m-0">How it works</h1>
        <p className="lede">
          {project.title} is kept as files on GitHub. This site finds things in it worth checking, asks people about
          them, and sends what they decide back to GitHub.
        </p>
      </div>

      <figure className="flow" aria-label="The curation loop, in five steps">
        <ol className="flow__steps">
          <Step title={project.title} who="On GitHub">The terms, definitions and fields.</Step>
          <Step title="Questions" who="AI and automatic checks">They look for anything worth checking.</Step>
          <Step title="Votes" who="Voters and curators">Each person answers. Each answer is a vote.</Step>
          <Step title="Decision" who="A curator">Reads the votes and notes, then decides.</Step>
          <Step title="Pull request" who="A GitHub Action, daily">Collects the decisions and edits the files.</Step>
        </ol>
        <p className="flow__loop">Once it is merged, {project.title} is updated, and the loop starts again.</p>
      </figure>

      <section className="stack">
        <h2 className="m-0">What is a question?</h2>
        <p className="lede">
          A question points at one thing in {project.title}, such as a term, a definition or a field, and asks
          something you can answer with a click. Some ask for your judgment: "Is this definition clear and complete?"
          Others make a suggestion you can accept or turn down, such as a matching term in another ontology.
        </p>
      </section>

      <section className="stack">
        <h2 className="m-0">Where do questions come from?</h2>
        <Facts>
          <Fact label="AI matcher">
            {now('ai')}An AI model compares the meaning of each term with other terms and with outside ontologies, and
            suggests likely matches and duplicates. It can be wrong, which is why people check.
          </Fact>
          <Fact label="Automatic checks">
            {now('check')}Fixed rules look for gaps, such as a very short definition or a field with no example.
          </Fact>
          <Fact label="First look">
            {now('none')}Nothing was flagged, but nobody has checked the item yet.
          </Fact>
          <Fact label="People">
            If you see a different problem, click "Something else is wrong…" on any question. Your note goes to the
            curators with the votes.
          </Fact>
        </Facts>
      </section>

      <section className="stack">
        <h2 className="m-0">Who decides?</h2>
        <p className="lede">
          A curator does, after reading the votes and notes. Votes guide the decision; they never change{' '}
          {project.title} on their own. You can take back your answer until a curator decides.
        </p>
      </section>

      <section className="stack">
        <h2 className="m-0">How does a decision get into {project.title}?</h2>
        <p className="lede">
          Each decision is saved in this site's database. Once a day, a GitHub Action picks up the new ones, edits the
          files, runs the project's checks and opens a pull request. When someone merges it, {project.title} is
          updated, and this site loads the new version a few minutes later.
        </p>
      </section>

      <p className="m-0"><Link to={projectPath(project.slug)} className="btn btn--primary">See the questions</Link></p>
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
