// One question about one item, as label | value rows: what the item is, why we
// ask, then one row per thing you can answer, with its buttons.
//
// A click is a vote. When a curator is deciding (the "questions with votes"
// list, "My clicks decide", or this card's own "Decide now") the same buttons
// read "Decide: ..." and close the question. There is never a second set.
import { useState } from 'react';
import { saveErrorMessage, useBackend } from '../api/backend';
import { OTHER_ANSWER } from '../api/hosted';
import type { Action, Choice, Item, Question, Vote } from '../api/types';
import { useChanged, useDecisions, useVerdicts } from '../hooks/useData';
import { useResource } from '../hooks/useResource';
import { actionFor, actionForDecision, buildDraft, verdictLabel } from '../lib/draft';
import type { Topic } from '../lib/queue';
import { ConfirmDialog } from './ConfirmDialog';
import { DecideOther } from './DecideOther';
import { Fact, Facts, ItemFacts, RefText, Row } from './Facts';

/** What a click did, for the line that confirms it. */
export interface Outcome {
  sid: string;
  title: string;
  topic: Topic;
  label: string;
  how: 'vote' | 'decision' | 'note';
}

const TONE: Record<string, string> = { primary: 'btn btn--primary', neutral: 'btn', danger: 'btn btn--danger-outline' };

/**
 * An answer said in full, away from its row: "DNA_loop_anchor: Exact fit".
 * Several rows can hold a button with the same words.
 */
export function answerName(item: Pick<Item, 'choices'>, a: Action): string {
  const row = item.choices.find((c) => c.actions.includes(a));
  const about = row?.text || row?.lead;
  return !about || a.label.includes(about) ? a.label : `${about}: ${a.label}`;
}

/** The text a vote proposes (a new definition, or example values), if it proposes one. */
function proposedText(v: Vote): string | null {
  const op = v.proposal?.operation ?? {};
  if (typeof op.description === 'string') return op.description;
  if (Array.isArray(op.examples)) return op.examples.map((e) => String((e as { value: unknown }).value)).join('\n');
  return null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function QuestionCard({ item, topic, question, decideClicks, settle = false, bare = false, onDone, onSkip }: {
  item: Item;
  topic: Topic;
  question: Question | undefined;
  /** A curator's clicks make the decision at once instead of a vote. */
  decideClicks: boolean;
  /** The page is the curator's list of questions with votes: open ready to decide. */
  settle?: boolean;
  /** The page already shows what the item is: show the question instead. */
  bare?: boolean;
  onDone: (o: Outcome) => void;
  /** Move on without answering (absent: no Skip button). */
  onSkip?: () => void;
}) {
  const backend = useBackend();
  const { can } = backend;
  const changed = useChanged();
  const verdicts = useVerdicts();
  const [editor, setEditor] = useState(item.editor?.value ?? '');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<Action | null>(null);
  const [noting, setNoting] = useState(false);
  const [decidingHere, setDecidingHere] = useState(false);
  const [other, setOther] = useState(false);
  const [closing, setClosing] = useState(false);

  const resolved = question?.state === 'resolved';
  const mine = question?.mine && !question.mine.stale ? question.mine : null;
  const canAnswer = (can.vote || can.decide) && !resolved;
  const decides = can.decide && !resolved && (settle || decideClicks || decidingHere);
  // Curators see the votes; everyone else answers without seeing them.
  const hasVotes = can.decide && !resolved && !!question && question.total + question.stale > 0;
  const voteList = useResource([backend.project.slug, 'votes', item.sid, topic.id], () => backend.votes(item.sid, topic.id), { enabled: hasVotes });
  const votes = hasVotes ? voteList.data ?? [] : [];
  const counted = votes.filter((v) => !v.stale && !v.former_member);

  const done = (label: string, how: Outcome['how']) => onDone({ sid: item.sid, title: item.title, topic, label, how });
  const labelOf = (answer: string, verdict?: string) => {
    if (answer === OTHER_ANSWER) return 'Something else';
    const a = actionFor(item, answer);
    return a ? answerName(item, a) : verdict ? verdictLabel(verdict, item.kind, verdicts.data) : answer;
  };

  /** Run a save, with the busy state and the message around it. */
  async function run(fn: () => Promise<unknown>, label: string, how: Outcome['how']) {
    setBusy(true);
    setMsg('Saving…');
    try {
      await fn();
      setMsg('');
      changed();
      done(label, how);
    } catch (e) {
      setMsg(saveErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const resolve = (what: Partial<Parameters<typeof backend.resolve>[0]>) =>
    backend.resolve({ sid: item.sid, reviewType: topic.id, outcome: 'decision', ...what });
  const decideFromVote = (vote: number, label: string) => run(() => resolve({ fromVote: vote }), label, 'decision');

  async function save(action: Action) {
    const label = answerName(item, action);
    // Deciding what people voted for keeps their vote as the decision's source.
    const voted = decides && !action.input ? question?.answers.find((a) => a.answer === action.answer && a.vote_ids.length) : undefined;
    if (voted) return decideFromVote(voted.vote_ids[0], label);
    const index = action.also?.length ? await backend.subjectIndex().catch(() => undefined) : undefined;
    const built = buildDraft(item, action, '', editor, index);
    if ('error' in built) return setMsg(built.error);
    return decides
      ? run(() => resolve({ decision: built.draft }), label, 'decision')
      : run(() => backend.answer({ sid: item.sid, reviewType: topic.id, action, hash: item.hash }, built.draft), label, 'vote');
  }

  // Deciding: the answer with the most votes, when there is one, is the blue button.
  const ranked = [...(question?.answers ?? [])].sort((a, b) => b.count - a.count);
  const leading = ranked[0]?.count && ranked[0].count !== ranked[1]?.count ? ranked[0].answer : null;

  const button = (a: Action) => {
    // While deciding, the tally above says who voted for what; a tick would look like a decision.
    const chosen = !decides && !!mine && mine.answer === a.answer;
    const tone = decides && a.answer === leading && a.tone !== 'danger' ? 'primary' : decides && a.tone === 'primary' && leading ? 'neutral' : a.tone ?? 'neutral';
    return (
      <button key={a.answer + a.label} type="button" className={`${TONE[tone]}${chosen ? ' btn--chosen' : ''}`}
        disabled={busy || !canAnswer} aria-pressed={mine && !decides ? chosen : undefined} title={a.rationale}
        onClick={() => (a.confirm ? setConfirming(a) : void save(a))}>
        {decides ? `Decide: ${a.label}` : a.label}
      </button>
    );
  };

  /** "2 votes for Exact fit (Ada, Ben)", for the answers in one row. */
  const tally = (actions: Action[]) => {
    const rows = actions
      .map((a) => ({ a, who: counted.filter((v) => v.answer === a.answer).map((v) => v.user.name) }))
      .filter((x) => x.who.length);
    return rows.length ? (
      <p className="question__tally">
        {rows.map(({ a, who }) => `${plural(who.length, 'vote')} for ${a.label} (${who.join(', ')})`).join(' · ')}
      </p>
    ) : null;
  };

  const inputs = item.actions.filter((a) => a.input);
  const plain = item.actions.filter((a) => !a.input);
  // A lone edit box keeps its "Fine as is" beside "Save"; next to other rows it goes in the last one.
  const besideEditor = item.editor && !item.choices.length ? plain : [];
  const last = plain.filter((a) => !besideEditor.includes(a));
  const editorLabel = item.editor?.field === 'examples' ? 'Examples' : item.labels.description;
  const proposals = [...new Map(counted.filter((v) => inputs.some((a) => a.answer === v.answer) && proposedText(v))
    .map((v) => [proposedText(v)!, v])).entries()];
  const notes = votes.filter((v) => v.comment);
  // Votes whose button is gone (the question changed since): still shown, still usable.
  const orphans = (question?.answers ?? []).filter((a) => a.count && a.answer !== OTHER_ANSWER && !actionFor(item, a.answer));

  // Things with a name go in the table; "Make this field" is only a label and its buttons.
  const offered = item.choices.filter((c) => c.text);
  const bareChoices = item.choices.filter((c) => !c.text);
  const lastButtons = last.length || decides ? (
    <>
      {last.map(button)}
      {decides ? (
        <>
          <button type="button" className="btn" disabled={busy} onClick={() => setOther(true)}>Another decision…</button>
          <button type="button" className="btn" disabled={busy} onClick={() => setClosing(true)}>Close, no change</button>
        </>
      ) : null}
    </>
  ) : null;

  return (
    <article className="question" data-sid={item.sid}>
      {bare ? <h2 className="question__ask">{topic.question}</h2> : null}
      <Facts>
        {bare ? null : <ItemFacts item={item} hideDescription={item.editor?.field === 'description'} />}
        <Fact label="Why we ask">{item.reasons.length ? item.reasons.join(' ') : topic.help}</Fact>
        <Status item={item} question={question} mine={mine} labelOf={labelOf} />
      </Facts>

      {bareChoices.map((c) => (
        <Row key={c.lead} label={c.lead || 'Answer'}>
          {hasVotes ? tally(c.actions) : null}
          <div className="question__buttons">{c.actions.map(button)}</div>
        </Row>
      ))}

      {offered.length ? (
        <Suggestions choices={offered} tally={hasVotes ? tally : undefined} button={button}
          or={item.editor ? null : lastButtons} orTally={hasVotes ? tally(last) : null} />
      ) : null}

      {decides ? proposals.map(([text, v]) => (
        <Row key={v.id} label="Proposed" name={v.user.name}>
          <p className="prewrap m-0">{text}</p>
          <p className="question__tally">
            From {counted.filter((x) => proposedText(x) === text).map((x) => x.user.name).join(', ')}
          </p>
          <div className="question__buttons">
            <button type="button" className={proposals.length === 1 ? TONE.primary : TONE.neutral} disabled={busy}
              onClick={() => void decideFromVote(v.id, `${editorLabel}: ${text}`)}>
              Decide: use this
            </button>
          </div>
        </Row>
      )) : null}

      {item.editor ? (
        <Row label={editorLabel}>
          <textarea className="form__input question__editor" rows={item.editor.field === 'description' ? 3 : 2}
            aria-label={editorLabel} placeholder={item.editor.placeholder}
            value={editor} disabled={!canAnswer} onChange={(e) => setEditor(e.target.value)} />
          {hasVotes ? tally([...inputs, ...besideEditor]) : null}
          <div className="question__buttons">{[...inputs, ...besideEditor].map(button)}</div>
        </Row>
      ) : null}

      {lastButtons && (item.editor || !offered.length) ? (
        <Row label={item.choices.length || item.editor ? 'Or' : 'Answer'}>
          {hasVotes ? tally(last) : null}
          <div className="question__buttons">{lastButtons}</div>
        </Row>
      ) : null}

      {hasVotes && orphans.length ? (
        <Row label="Other votes">
          <div className="question__buttons">
            {orphans.map((a) => (
              <button key={a.answer} type="button" className="btn" disabled={busy || !decides || !a.proposal}
                onClick={() => void decideFromVote(a.vote_ids[0], labelOf(a.answer, a.proposal?.verdict))}>
                {decides ? 'Decide: ' : ''}{labelOf(a.answer, a.proposal?.verdict)} ({plural(a.count, 'vote')})
              </button>
            ))}
          </div>
        </Row>
      ) : null}

      {notes.length ? (
        <Row label="Notes">
          {notes.map((v) => <p key={v.id} className="m-0">{v.user.name}: {v.comment}</p>)}
        </Row>
      ) : null}

      {hasVotes && !decides ? (
        <Row label="Curators">
          <div className="question__buttons">
            <button type="button" className="btn" onClick={() => setDecidingHere(true)}>Decide now…</button>
            <span className="muted text-sm">{plural(question!.total, 'vote')} so far</span>
          </div>
        </Row>
      ) : null}

      {question?.stale && hasVotes ? (
        <p className="question__tally">{plural(question.stale, 'vote')} not counted: the item changed after {question.stale === 1 ? 'it was' : 'they were'} cast.</p>
      ) : null}

      {onSkip || (canAnswer && !decides) || msg ? (
        <div className="question__foot">
          {onSkip ? <button type="button" className="btn btn--sm" onClick={onSkip}>Skip</button> : null}
          {canAnswer && !decides ? (
            <button type="button" className="link-button" onClick={() => setNoting(true)}>Something else is wrong…</button>
          ) : null}
          {msg ? <span className="question__msg" role="status">{msg}</span> : null}
        </div>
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
          await run(() => backend.note({ sid: item.sid, reviewType: topic.id, hash: item.hash, text: text.trim() }), 'Something else (your note)', 'note');
        }} />
      {decides ? (
        <>
          <DecideOther item={item} reviewType={topic.id} isOpen={other} onClose={() => setOther(false)}
            onDecided={(label) => done(label, 'decision')} />
          <ConfirmDialog isOpen={closing} title="Close with no change"
            message="Close this question without changing anything? The votes stay on record."
            confirmLabel="Close" textarea={{ label: 'Note (optional)', maxLength: 2000 }}
            onCancel={() => setClosing(false)}
            onConfirm={async (note) => {
              setClosing(false);
              await run(() => resolve({ outcome: 'no_action', note: note.trim() || undefined }), 'Closed, no change', 'decision');
            }} />
        </>
      ) : null}
    </article>
  );
}

/** What is offered, numbered, closest first: one line each, with its answers in the last column. */
function Suggestions({ choices, button, tally, or, orTally }: {
  choices: Choice[];
  button: (a: Action) => React.ReactNode;
  tally?: (actions: Action[]) => React.ReactNode;
  /** The buttons for none of them, on the last line. */
  or: React.ReactNode;
  orTally: React.ReactNode;
}) {
  const leads = new Set(choices.map((c) => c.lead));
  const head = leads.size > 1 || leads.has('Suggested') ? 'Suggestion' : choices[0].lead || 'Suggestion';
  const details = choices.some((c) => c.detail);
  return (
    <table className="suggestions">
      <thead>
        <tr><th>#</th><th>{head}</th>{details ? <th>Definition</th> : null}<th>Match</th><th>Answer</th></tr>
      </thead>
      <tbody>
        {choices.map((c, i) => (
          <tr key={`${c.lead}${c.text}`}>
            <td className="suggestions__n">{i + 1}</td>
            <td>
              {leads.size > 1 ? <div className="question__detail">{c.lead}</div> : null}
              <RefText text={c.text} href={c.href} />
              {c.id ? <div><code className="muted">{c.id}</code></div> : null}
            </td>
            {details ? <td className="text-sm">{c.detail}</td> : null}
            <td className="text-sm">{c.note}</td>
            <td className="suggestions__answers">
              {tally?.(c.actions)}
              <div className="question__buttons">{c.actions.map(button)}</div>
            </td>
          </tr>
        ))}
        {or ? (
          <tr>
            <td className="suggestions__n" />
            <td className="muted" colSpan={details ? 3 : 2}>Or, if none of these is right</td>
            <td className="suggestions__answers">{orTally}<div className="question__buttons">{or}</div></td>
          </tr>
        ) : null}
      </tbody>
    </table>
  );
}

/** "You answered: X" or "Decided: X", with a way to take it back. */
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
    const a = d ? actionForDecision(item, d) : undefined;
    const what = question.outcome === 'no_action' ? 'Closed, no change'
      : a ? answerName(item, a) : d ? labelOf('', d.verdict) : 'Yes';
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
      <Fact label="Decided">
        <span className="question__status">✓ {what}</span>
        {undoable ? <> · <button type="button" className="link-button" onClick={() => void undo()}>Undo</button></> : null}
        {msg ? <span className="question__msg"> {msg}</span> : null}
      </Fact>
    );
  }
  if (!mine) return null;
  return (
    <Fact label="You answered">
      <span className="question__status">✓ {labelOf(mine.answer, mine.proposal?.verdict)}</span>
      {mine.comment ? <span className="muted"> ("{mine.comment}")</span> : null} ·{' '}
      <button type="button" className="link-button" onClick={async () => {
        try {
          await backend.undo({ kind: 'vote', vote: { sid: question!.sid, review_type: question!.review_type } as Vote });
          changed();
        } catch (e) {
          setMsg(saveErrorMessage(e));
        }
      }}>
        Take it back
      </button>
      {msg ? <span className="question__msg"> {msg}</span> : null}
    </Fact>
  );
}
