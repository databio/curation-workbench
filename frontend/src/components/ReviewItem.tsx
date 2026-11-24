// One row of a review type's page: the item in plain terms (name, where it
// lives, its text, why it is here) and the type's ready-made answers as
// buttons. A click is a vote; curators also see the tally and can turn it
// into a decision. Nothing opens in place: the buttons stay put after a vote
// (the chosen one is marked, a click on another changes it), and the note,
// the voter list and the decision forms open as dialogs over the page.
import { memo, useState } from 'react';
import { Link } from 'react-router';
import { saveErrorMessage, useBackend } from '../api/backend';
import type { Action, Answer, Decision, DecisionDraft, Item, MyVote, Question, SubjectIndex, Vote, VoteProposal } from '../api/types';
import { useVerdicts } from '../hooks/useData';
import { actionFor, actionForDecision, buildDraft, describeOperation, verdictLabel } from '../lib/draft';
import { subjectPath } from '../lib/paths';
import { BaseModal } from './common/BaseModal';
import { ConfirmDialog } from './ConfirmDialog';

export interface RowState {
  /** My vote on this row's question. */
  mine?: MyVote | null;
  /** The row's question (tally), when it has votes or a resolution. */
  question?: Question | null;
  /** The decision a curator made from the question. */
  resolved?: Decision | null;
}

interface ReviewItemProps {
  item: Item;
  reviewType: string;
  index: SubjectIndex | undefined;
  state: RowState;
  /** Called after any change this row made (saved, undone, voted, resolved). */
  onChanged: (sid: string, answer: Answer | null) => void;
  /** Show the tally's "Who voted" control (default true; off where the voters are listed already). */
  showVoters?: boolean;
}

const TONE: Record<string, string> = { primary: 'btn btn--sm btn--primary', neutral: 'btn btn--sm', danger: 'btn btn--sm btn--danger-outline' };

/** Is the row answered (by my current vote, or a curator's resolution)? */
export function rowDone(s: RowState): boolean {
  return !!((s.mine && !s.mine.stale) || s.resolved || s.question?.state === 'resolved');
}

/** The person's name from a `Name <email>` string. */
export const personName = (who: string) => who.split(' <')[0];

/** `{field: value}` pairs of an operation as a short inline list. */
export function OperationSummary({ op, className = '' }: { op: Record<string, unknown> | null | undefined; className?: string }) {
  const pairs = describeOperation(op);
  if (!pairs.length) return null;
  return (
    <span className={`op-list ${className}`.trim()}>
      {pairs.map(([k, v]) => (
        <span key={k} className="op-list__pair">
          <span className="muted">{k}:</span> {v}
        </span>
      ))}
    </span>
  );
}

/**
 * A run of buttons. Consecutive actions that share a `group` ("Accept") are
 * drawn as one group with the word shown once before them.
 */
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

function ReviewItemInner({ item, reviewType, index, state, onChanged, showVoters = true }: ReviewItemProps) {
  const backend = useBackend();
  const { can, project } = backend;
  const verdicts = useVerdicts();
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [editor, setEditor] = useState(item.editor?.value ?? '');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState<Action | null>(null);
  const href = item.slug ? subjectPath(project.slug, item.slug) : null;

  const done = rowDone(state);
  // A resolved question takes no more votes (a curator must reopen it).
  const closed = !!state.resolved || state.question?.state === 'resolved';
  const chosen = state.mine && !state.mine.stale ? state.mine.answer : null;

  async function save(action: Action) {
    // Hashes of the other subjects an answer touches come from the subject
    // index; fetch it now if the page has not loaded it yet.
    const idx = index ?? (action.also?.length ? await backend.subjectIndex().catch(() => undefined) : undefined);
    const built = buildDraft(item, action, note, editor, idx);
    if ('error' in built) {
      setMsg(built.error);
      return;
    }
    setSaving(true);
    setMsg('Voting…');
    try {
      const answer = await backend.answer(
        { sid: item.sid, reviewType, action, hash: item.hash, comment: note.trim() || undefined },
        built.draft,
      );
      setMsg('');
      onChanged(item.sid, answer);
    } catch (e) {
      setMsg(saveErrorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  function click(action: Action) {
    if (action.confirm) setConfirming(action);
    else void save(action);
  }

  async function undo() {
    try {
      if (state.mine) await backend.undo({ kind: 'vote', vote: { sid: item.sid, review_type: reviewType } as Vote });
      onChanged(item.sid, null);
    } catch (e) {
      setMsg(`Not undone: ${(e as Error).message}`);
    }
  }

  const button = (a: Action) => {
    const mine = !!chosen && a.answer === chosen;
    return (
      <button key={a.answer + a.label} type="button" className={`${TONE[a.tone ?? 'neutral']}${mine ? ' btn--chosen' : ''}`}
        disabled={saving || closed || !(can.decide || can.vote)} aria-pressed={chosen ? mine : undefined}
        title={closed ? 'Already decided' : mine ? `Your vote. ${a.rationale}` : a.rationale} onClick={() => click(a)}>
        {a.label}
      </button>
    );
  };

  /** A vote's or decision's answer in the words of the button that makes it. */
  const voteLabel = (answer: string, verdict?: string) =>
    actionFor(item, answer)?.label ?? (verdict ? verdictLabel(verdict, item.kind, verdicts.data) : answer);
  const decisionLabel = (d: Decision) => actionForDecision(item, d)?.label ?? verdictLabel(d.verdict, item.kind, verdicts.data);

  return (
    <li className={`review-item${done ? ' review-item--done' : ''}`} data-sid={item.sid}>
      <div className="review-item__head">
        <div className="min-w-0">
          {href ? (
            <Link to={href} className="review-item__title" title="Open this item's page">
              {item.title}
            </Link>
          ) : (
            <span className="review-item__title">{item.title}</span>
          )}
          <span className="review-item__where">
            {item.kind}
            {item.container_label ? <> · {item.container_label}</> : null}
          </span>
          {item.browse ? (
            <a href={item.browse} className="review-item__browse" target="_blank" rel="noreferrer" title="Open on the project's site">
              site ↗
            </a>
          ) : null}
        </div>
        <DoneLine state={state} voteLabel={voteLabel} decisionLabel={decisionLabel} onUndo={undo}
          canDecide={can.decide} onWithdrawn={() => onChanged(item.sid, null)} />
      </div>

      {item.description && item.editor?.field !== 'description' ? <p className="review-item__desc">{item.description}</p> : null}

      {item.reasons.length > 0 ? (
        <ul className="review-item__reasons">
          {item.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}

      {state.mine?.stale ? <p className="review-item__stale">Your vote is out of date: the item changed. Vote again.</p> : null}

      {item.choices.map((c) => (
        // A choice with a detail line (a suggestion) stacks its buttons under the
        // text so they sit in the same place on every row; a bare question keeps
        // its buttons on the same line.
        <div key={c.text} className={`review-item__choice${c.detail ? ' review-item__choice--stacked' : ''}`}>
          <div className="min-w-0 text-sm">
            <div>
              {c.lead ? <span className="review-item__lead">{c.lead}</span> : null}
              <span className="font-medium">{c.text}</span>
            </div>
            {c.detail ? (
              <div className="review-item__detail" title={c.detail}>
                {c.detail}
              </div>
            ) : null}
          </div>
          <div className="review-item__buttons">
            <Buttons actions={c.actions} render={button} />
          </div>
        </div>
      ))}

      {item.editor ? (
        <textarea
          className="form__input review-item__editor"
          aria-label={item.editor.field === 'description' ? 'New definition' : 'Examples'}
          rows={item.editor.field === 'description' ? 3 : 2}
          placeholder={item.editor.placeholder}
          value={editor}
          disabled={closed}
          onChange={(e) => setEditor(e.target.value)}
        />
      ) : null}

      <div className="review-item__actions">
        <Buttons actions={item.actions} render={button} />
        {!closed && (can.decide || can.vote) ? (
          <button type="button" className="link-button review-item__quiet review-item__note" title={note || undefined}
            onClick={() => setNoteOpen(true)}>
            {note ? `Note: ${note}` : 'Add a note'}
          </button>
        ) : null}
        {href ? (
          <Link to={href} className="review-item__quiet" title="Every choice for this item is on its page">
            Other choices
          </Link>
        ) : null}
        {msg ? <span className="review-item__msg" role="status">{msg}</span> : null}
        {state.question && state.question.total + state.question.stale > 0 ? (
          <Tally item={item} reviewType={reviewType} index={index} question={state.question} voteLabel={voteLabel}
            resolved={closed} showVoters={showVoters} onChanged={() => onChanged(item.sid, null)} />
        ) : null}
      </div>

      <ConfirmDialog
        isOpen={noteOpen}
        title="Add a note"
        message={<span className="muted">Your note goes with your vote, as its reason.</span>}
        confirmLabel="Save note"
        textarea={{ label: 'Note', maxLength: 2000, initial: note }}
        onCancel={() => setNoteOpen(false)}
        onConfirm={(text) => {
          setNote(text.trim());
          setNoteOpen(false);
        }}
      />
      <ConfirmDialog
        isOpen={!!confirming}
        title="Are you sure?"
        message={confirming?.confirm ?? ''}
        confirmLabel={confirming?.label ?? 'Confirm'}
        destructive={confirming?.tone === 'danger'}
        onCancel={() => setConfirming(null)}
        onConfirm={async () => {
          const a = confirming!;
          setConfirming(null);
          await save(a);
        }}
      />
    </li>
  );
}

function DoneLine({ state, voteLabel, decisionLabel, onUndo, canDecide, onWithdrawn }: {
  state: RowState;
  voteLabel: (answer: string, verdict?: string) => string;
  decisionLabel: (d: Decision) => string;
  onUndo: () => void;
  canDecide: boolean;
  onWithdrawn: () => void;
}) {
  const backend = useBackend();
  if (state.resolved) {
    const d = state.resolved;
    return (
      <span className="review-item__done" title={`${d.id} · ${d.verdict} · by ${personName(d.decided_by)}`}>
        ✓ Decided: {decisionLabel(d)}
        {canDecide && d.status === 'pending' ? (
          <>
            {' '}·{' '}
            <button type="button" className="link-button" onClick={async () => {
              await backend.withdraw(d);
              onWithdrawn();
            }}>
              Withdraw
            </button>
          </>
        ) : null}
      </span>
    );
  }
  if (state.question?.state === 'resolved' && state.question.outcome === 'no_action') {
    return <span className="review-item__done">✓ Closed, nothing to do</span>;
  }
  if (state.mine) {
    return (
      <span className="review-item__done">
        ✓ Your vote: {voteLabel(state.mine.answer, state.mine.proposal?.verdict)} ·{' '}
        <button type="button" className="link-button" onClick={onUndo}>
          Retract
        </button>
      </span>
    );
  }
  return null;
}

/** The answer a curator is turning into a decision: its oldest counted vote and that vote's proposal. */
export interface DecideTarget {
  answer: string;
  voteId: number;
  proposal: VoteProposal | null;
}

/**
 * The two dialogs that close a question (curators): "Decide" turns one
 * answer's proposal into a decision (the reason can be edited first), and
 * "Close, nothing to do" closes it with no decision. Used by the tally here
 * and by the Review queue's panel for a person's suggestion.
 */
export function ResolveDialogs({ subject, reviewType, index, deciding, closing, onCancel, onDone, onError }: {
  subject: Pick<Item, 'sid' | 'hash' | 'kind'>;
  reviewType: string;
  index: SubjectIndex | undefined;
  /** The answer being decided; its dialog is open while set. */
  deciding: DecideTarget | null;
  /** The "Close, nothing to do" dialog is open. */
  closing: boolean;
  /** Close whichever dialog is open. */
  onCancel: () => void;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const backend = useBackend();
  const verdicts = useVerdicts();

  const draftFrom = (proposal: VoteProposal, rationale: string): DecisionDraft => {
    const also = proposal.also_affects ?? [];
    const hashes: Record<string, string> = { [subject.sid]: subject.hash };
    for (const s of also) if (index?.[s]) hashes[s] = index[s].hash;
    return {
      subject: subject.sid,
      verdict: proposal.verdict,
      operation: proposal.operation ?? null,
      rationale,
      also_affects: also,
      evidence: proposal.evidence ?? [],
      subject_hashes: hashes,
      supersedes: null,
    };
  };

  return (
    <>
      <ConfirmDialog
        isOpen={!!deciding}
        title="Decide"
        message={deciding?.proposal ? (
          <div className="stack">
            <div>
              <strong>{verdictLabel(deciding.proposal.verdict, subject.kind, verdicts.data)}</strong>
              <OperationSummary op={deciding.proposal.operation} className="block text-sm mt-1" />
            </div>
            <div className="muted">Reason: {deciding.proposal.rationale}</div>
          </div>
        ) : ''}
        confirmLabel="Decide"
        textarea={{ label: 'Reason (edit if needed)', maxLength: 2000, placeholder: deciding?.proposal?.rationale ?? '' }}
        onCancel={onCancel}
        onConfirm={async (text) => {
          const d = deciding!;
          onCancel();
          try {
            const edited = text.trim();
            await backend.resolve({
              sid: subject.sid,
              reviewType,
              outcome: 'decision',
              ...(edited && d.proposal ? { decision: draftFrom(d.proposal, edited) } : { fromVote: d.voteId }),
            });
            onDone();
          } catch (e) {
            onError(saveErrorMessage(e));
          }
        }}
      />
      <ConfirmDialog
        isOpen={closing}
        title="Close without deciding"
        message="Close this question with no decision? The votes stay on record."
        confirmLabel="Close"
        textarea={{ label: 'Note (optional)', maxLength: 2000 }}
        onCancel={onCancel}
        onConfirm={async (note) => {
          onCancel();
          try {
            await backend.resolve({ sid: subject.sid, reviewType, outcome: 'no_action', note: note.trim() || undefined });
            onDone();
          } catch (e) {
            onError(saveErrorMessage(e));
          }
        }}
      />
    </>
  );
}

/**
 * The votes on this row's question, on the row's button line, and (for
 * curators) turning them into a decision. Who voted opens in a dialog.
 */
function Tally({ item, reviewType, index, question, voteLabel, resolved, showVoters, onChanged }: {
  item: Item;
  reviewType: string;
  index: SubjectIndex | undefined;
  question: Question;
  voteLabel: (answer: string, verdict?: string) => string;
  resolved: boolean;
  showVoters: boolean;
  onChanged: () => void;
}) {
  const backend = useBackend();
  const [votes, setVotes] = useState<Vote[] | null>(null);
  const [showVotes, setShowVotes] = useState(false);
  const [deciding, setDeciding] = useState<DecideTarget | null>(null);
  const [noAction, setNoAction] = useState(false);
  const [msg, setMsg] = useState('');
  const sorted = [...question.answers].sort((a, b) => b.count - a.count);
  const lead = sorted[0];
  const tie = sorted.length > 1 && sorted[1].count === lead?.count;
  const deciding_ = backend.can.decide && !resolved;
  // The leading answer gets the one primary button; every other answer (and
  // every answer on a tie) gets a small "Decide" beside its count.
  const leadButton = deciding_ && lead?.proposal && !tie;

  async function openVotes() {
    setShowVotes(true);
    setVotes(null);
    try {
      setVotes(await backend.votes(item.sid, reviewType));
    } catch (e) {
      setShowVotes(false);
      setMsg((e as Error).message);
    }
  }

  return (
    <>
      <span className="tally">
        <span className="muted">Votes:</span>
        {sorted.map((a) => (
          <span key={a.answer} className={`tally__answer${question.mine?.answer === a.answer ? ' tally__answer--mine' : ''}`}>
            {voteLabel(a.answer, a.proposal?.verdict)} <span className="tally__count">{a.count}</span>
            {a.stale ? <span className="muted"> ({a.stale} out of date)</span> : null}
            {deciding_ && a.proposal && !(leadButton && a === lead) ? (
              <button type="button" className="link-button ml-1" onClick={() => setDeciding({ answer: a.answer, voteId: a.vote_ids[0], proposal: a.proposal })}>
                Decide
              </button>
            ) : null}
          </span>
        ))}
        {showVoters ? (
          <button type="button" className="link-button" onClick={openVotes}>
            Who voted
          </button>
        ) : null}
        {deciding_ && leadButton ? (
          <button type="button" className="btn btn--sm btn--primary" title="Make the leading answer the decision"
            onClick={() => setDeciding({ answer: lead.answer, voteId: lead.vote_ids[0], proposal: lead.proposal })}>
            Decide: {voteLabel(lead.answer, lead.proposal?.verdict)}
          </button>
        ) : null}
        {deciding_ ? (
          <button type="button" className="btn btn--sm" title="Close this question without a decision" onClick={() => setNoAction(true)}>
            Close, nothing to do
          </button>
        ) : null}
        {msg ? <span className="review-item__msg" role="status">{msg}</span> : null}
      </span>
      <BaseModal isOpen={showVotes} onClose={() => setShowVotes(false)} title="Who voted" size="sm">
        {votes === null ? (
          <p className="muted m-0">Loading…</p>
        ) : votes.length === 0 ? (
          <p className="muted m-0">No votes.</p>
        ) : (
          <table className="table">
            <thead>
              <tr><th>Who</th><th>Vote</th><th>Note</th></tr>
            </thead>
            <tbody>
              {votes.map((v) => (
                <tr key={v.id}>
                  <td>{v.user.name}</td>
                  <td>{voteLabel(v.answer, v.proposal?.verdict)}{v.stale ? <span className="muted"> (out of date)</span> : null}</td>
                  <td className="muted">{v.comment ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </BaseModal>
      <ResolveDialogs subject={item} reviewType={reviewType} index={index} deciding={deciding} closing={noAction}
        onCancel={() => {
          setDeciding(null);
          setNoAction(false);
        }}
        onDone={onChanged} onError={setMsg} />
    </>
  );
}

export const ReviewItem = memo(ReviewItemInner);
