// One question about one item: what the item is, why we ask, and the
// answers as buttons. A click is a vote (or, for a curator who turned on
// "My clicks decide", the decision). "Something else is wrong" sends a note
// instead. Curators also see the votes and settle the question from them.
import { useState } from 'react';
import { saveErrorMessage, useBackend } from '../api/backend';
import { OTHER_ANSWER } from '../api/hosted';
import type { Action, Item, Question, Vote } from '../api/types';
import { useChanged, useDecisions, useVerdicts } from '../hooks/useData';
import { useResource } from '../hooks/useResource';
import { actionFor, actionForDecision, buildDraft, verdictLabel } from '../lib/draft';
import { whatItIs, type Topic } from '../lib/queue';
import { ConfirmDialog } from './ConfirmDialog';
import { DecideOther } from './DecideOther';

/** What a click did, for the line that confirms it. */
export interface Outcome {
  sid: string;
  title: string;
  topic: Topic;
  label: string;
  how: 'vote' | 'decision' | 'note';
}

const TONE: Record<string, string> = { primary: 'btn btn--primary', neutral: 'btn', danger: 'btn btn--danger-outline' };

/** A run of buttons; consecutive actions that share a `group` ("Accept") show the word once. */
function Buttons({ actions, render }: { actions: Action[]; render: (a: Action) => React.ReactNode }) {
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < actions.length) {
    const g = actions[i].group;
    if (!g) {
      out.push(render(actions[i]));
      i += 1;
      continue;
    }
    const run: Action[] = [];
    while (i < actions.length && actions[i].group === g) run.push(actions[i++]);
    out.push(
      <span key={`g-${g}-${i}`} className="btn-group">
        <span className="btn-group__lead">{g}:</span>
        {run.map(render)}
      </span>,
    );
  }
  return <>{out}</>;
}

export function QuestionCard({ item, topic, question, decideClicks, showQuestion = false, onDone, onSkip }: {
  item: Item;
  topic: Topic;
  question: Question | undefined;
  /** A curator's clicks make the decision at once instead of a vote. */
  decideClicks: boolean;
  /** Show the topic's question above the item (where the page does not). */
  showQuestion?: boolean;
  onDone: (o: Outcome) => void;
  /** Move on without answering (absent: no Skip button). */
  onSkip?: () => void;
}) {
  const backend = useBackend();
  const { can, project } = backend;
  const changed = useChanged();
  const verdicts = useVerdicts();
  const [editor, setEditor] = useState(item.editor?.value ?? '');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<Action | null>(null);
  const [noting, setNoting] = useState(false);

  const resolved = question?.state === 'resolved';
  const mine = question?.mine && !question.mine.stale ? question.mine : null;
  const canAnswer = (can.vote || can.decide) && !resolved;
  const decides = decideClicks && can.decide;
  const done = (label: string, how: Outcome['how']) => onDone({ sid: item.sid, title: item.title, topic, label, how });
  const labelOf = (answer: string, verdict?: string) => (answer === OTHER_ANSWER ? 'Something else'
    : actionFor(item, answer)?.label ?? (verdict ? verdictLabel(verdict, item.kind, verdicts.data) : answer));

  async function save(action: Action) {
    const index = action.also?.length ? await backend.subjectIndex().catch(() => undefined) : undefined;
    const built = buildDraft(item, action, '', editor, index);
    if ('error' in built) {
      setMsg(built.error);
      return;
    }
    setBusy(true);
    setMsg('Saving…');
    try {
      if (decides) {
        await backend.resolve({ sid: item.sid, reviewType: topic.id, outcome: 'decision', decision: built.draft });
      } else {
        await backend.answer({ sid: item.sid, reviewType: topic.id, action, hash: item.hash }, built.draft);
      }
      setMsg('');
      changed();
      done(action.label, decides ? 'decision' : 'vote');
    } catch (e) {
      setMsg(saveErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const button = (a: Action) => {
    const chosen = !!mine && mine.answer === a.answer;
    return (
      <button key={a.answer + a.label} type="button" className={`${TONE[a.tone ?? 'neutral']}${chosen ? ' btn--chosen' : ''}`}
        disabled={busy || !canAnswer} aria-pressed={mine ? chosen : undefined} title={a.rationale}
        onClick={() => (a.confirm ? setConfirming(a) : void save(a))}>
        {a.label}
      </button>
    );
  };

  return (
    <article className="question" data-sid={item.sid}>
      {showQuestion ? <p className="question__ask">{topic.question}</p> : null}
      <h2 className="question__name">{item.title}</h2>
      <p className="question__what">{whatItIs(item)}</p>

      {item.description && item.editor?.field !== 'description' ? <p className="question__desc">{item.description}</p> : null}

      <p className="question__why">
        <span className="question__why-lead">Why we ask:</span> {item.reasons.length ? item.reasons.join(' ') : topic.help}
      </p>

      <Status item={item} question={question} mine={mine} labelOf={labelOf} />

      {item.choices.map((c) => (
        <div key={c.text} className="question__choice">
          <div className="min-w-0">
            {c.lead ? <span className="question__lead">{c.lead}</span> : null}
            <span className="font-medium">{c.text}</span>
            {c.detail ? <div className="question__detail">{c.detail}</div> : null}
          </div>
          <div className="question__buttons">
            <Buttons actions={c.actions} render={button} />
          </div>
        </div>
      ))}

      {item.editor ? (
        <textarea className="form__input question__editor" rows={item.editor.field === 'description' ? 3 : 2}
          aria-label={item.editor.field === 'description' ? 'Definition' : 'Examples'} placeholder={item.editor.placeholder}
          value={editor} disabled={!canAnswer} onChange={(e) => setEditor(e.target.value)} />
      ) : null}

      {item.actions.length ? (
        <div className="question__buttons question__row">
          <Buttons actions={item.actions} render={button} />
        </div>
      ) : null}

      <div className="question__foot">
        {onSkip ? <button type="button" className="btn btn--sm" onClick={onSkip}>Skip</button> : null}
        {canAnswer && !decides ? (
          <button type="button" className="link-button" onClick={() => setNoting(true)}>Something else is wrong…</button>
        ) : null}
        {item.browse ? (
          <a href={item.browse} target="_blank" rel="noreferrer" className="question__site">See it on the {project.title} site ↗</a>
        ) : null}
        {msg ? <span className="question__msg" role="status">{msg}</span> : null}
      </div>

      {can.decide && question && !resolved && question.total + question.stale > 0 ? (
        <Votes item={item} topic={topic} question={question} labelOf={labelOf} onDone={done} />
      ) : null}

      <ConfirmDialog isOpen={!!confirming} title="Are you sure?" message={confirming?.confirm ?? ''}
        confirmLabel={confirming?.label ?? 'Confirm'} destructive={confirming?.tone === 'danger'}
        onCancel={() => setConfirming(null)}
        onConfirm={async () => {
          const a = confirming!;
          setConfirming(null);
          await save(a);
        }} />
      <ConfirmDialog isOpen={noting} title="Something else is wrong"
        message={<span className="muted">Say what is wrong in a sentence or two. A curator reads it.</span>}
        confirmLabel="Send" textarea={{ label: 'What is wrong', maxLength: 2000 }}
        onCancel={() => setNoting(false)}
        onConfirm={async (text) => {
          setNoting(false);
          if (!text.trim()) return;
          try {
            await backend.note({ sid: item.sid, reviewType: topic.id, hash: item.hash, text: text.trim() });
            changed();
            done('Something else (your note)', 'note');
          } catch (e) {
            setMsg(saveErrorMessage(e));
          }
        }} />
    </article>
  );
}

/** "Your answer: X" or "Decided: X", with a way to take it back. */
function Status({ item, question, mine, labelOf }: {
  item: Item;
  question: Question | undefined;
  mine: Question['mine'];
  labelOf: (answer: string, verdict?: string) => string;
}) {
  const backend = useBackend();
  const changed = useChanged();
  const decisions = useDecisions();
  const [msg, setMsg] = useState('');
  if (question?.state === 'resolved') {
    const d = (decisions.data ?? []).find((x) => x.id === question.decision_id);
    const what = question.outcome === 'no_action' ? 'Closed, no change'
      : `Decided: ${d ? actionForDecision(item, d)?.label ?? labelOf('', d.verdict) : 'yes'}`;
    const undo = async () => {
      try {
        if (d && d.status === 'pending') await backend.withdraw(d);
        await backend.reopen(question.sid, question.review_type);
        changed();
      } catch (e) {
        setMsg(saveErrorMessage(e));
      }
    };
    const undoable = backend.can.decide && (question.outcome === 'no_action' || d?.status === 'pending');
    return (
      <p className="question__status">
        ✓ {what}
        {undoable ? <> · <button type="button" className="link-button" onClick={() => void undo()}>Undo</button></> : null}
        {msg ? <span className="question__msg"> {msg}</span> : null}
      </p>
    );
  }
  if (!mine) return null;
  return (
    <p className="question__status">
      ✓ Your answer: {labelOf(mine.answer, mine.proposal?.verdict)}
      {mine.comment ? <span className="muted"> ("{mine.comment}")</span> : null} ·{' '}
      <button type="button" className="link-button" onClick={async () => {
        await backend.undo({ kind: 'vote', vote: { sid: question!.sid, review_type: question!.review_type } as Vote });
        changed();
      }}>
        Take it back
      </button>
    </p>
  );
}

/** Curators: the votes and notes so far, and the buttons that settle the question. */
function Votes({ item, topic, question, labelOf, onDone }: {
  item: Item;
  topic: Topic;
  question: Question;
  labelOf: (answer: string, verdict?: string) => string;
  onDone: (label: string, how: Outcome['how']) => void;
}) {
  const backend = useBackend();
  const changed = useChanged();
  const votes = useResource([backend.project.slug, 'votes', item.sid, topic.id], () => backend.votes(item.sid, topic.id));
  const [closing, setClosing] = useState(false);
  const [other, setOther] = useState(false);
  const [msg, setMsg] = useState('');
  const sorted = [...question.answers].sort((a, b) => b.count - a.count);
  const lead = sorted[0];
  const tie = sorted.length > 1 && sorted[1].count === lead?.count;
  const notes = (votes.data ?? []).filter((v) => v.comment);
  const names = (answer: string) => (votes.data ?? []).filter((v) => v.answer === answer && !v.stale).map((v) => v.user.name).join(', ');

  const decide = async (a: (typeof sorted)[number]) => {
    try {
      await backend.resolve({ sid: item.sid, reviewType: topic.id, outcome: 'decision', fromVote: a.vote_ids[0] });
      changed();
      onDone(labelOf(a.answer, a.proposal?.verdict), 'decision');
    } catch (e) {
      setMsg(saveErrorMessage(e));
    }
  };

  return (
    <section className="question__votes" aria-label="Votes">
      <p className="m-0">
        <span className="muted">Votes: </span>
        {sorted.map((a, i) => (
          <span key={a.answer} title={names(a.answer)}>
            {i ? ' · ' : ''}{labelOf(a.answer, a.proposal?.verdict)} <span className="question__count">{a.count}</span>
          </span>
        ))}
        {question.stale ? <span className="muted"> ({question.stale} out of date)</span> : null}
      </p>
      {notes.length ? (
        <ul className="question__notes">
          {notes.map((v) => <li key={v.id}><span className="font-medium">{v.user.name}:</span> {v.comment}</li>)}
        </ul>
      ) : null}
      <div className="question__buttons">
        {lead?.proposal && !tie ? (
          <button type="button" className="btn btn--primary" onClick={() => void decide(lead)}>
            Decide: {labelOf(lead.answer, lead.proposal.verdict)}
          </button>
        ) : null}
        {sorted.filter((a) => a.proposal && (tie || a !== lead)).map((a) => (
          <button key={a.answer} type="button" className="btn" onClick={() => void decide(a)}>
            Decide: {labelOf(a.answer, a.proposal?.verdict)}
          </button>
        ))}
        <button type="button" className="btn" onClick={() => setOther(true)}>Another decision…</button>
        <button type="button" className="btn" onClick={() => setClosing(true)}>Close, no change</button>
        {msg ? <span className="question__msg" role="status">{msg}</span> : null}
      </div>
      <DecideOther item={item} reviewType={topic.id} isOpen={other} onClose={() => setOther(false)}
        onDecided={(label) => onDone(label, 'decision')} />
      <ConfirmDialog isOpen={closing} title="Close with no change"
        message="Close this question without changing anything? The votes stay on record."
        confirmLabel="Close" textarea={{ label: 'Note (optional)', maxLength: 2000 }}
        onCancel={() => setClosing(false)}
        onConfirm={async (note) => {
          setClosing(false);
          try {
            await backend.resolve({ sid: item.sid, reviewType: topic.id, outcome: 'no_action', note: note.trim() || undefined });
            changed();
            onDone('Closed, no change', 'decision');
          } catch (e) {
            setMsg(saveErrorMessage(e));
          }
        }} />
    </section>
  );
}
