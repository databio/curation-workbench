// The review queue's side panel. For a machine suggestion: the row's question
// and answer buttons (the review type page's ReviewItem, as it is), a "Suggest
// a change" button for anything else, then who voted and what each person
// answered. For a person's suggestion (a question on `subject`): each
// proposed change in plain words with who suggested it and why, Agree on
// each, one Disagree (keep it as it is), the curator's Decide and Close, and
// the voters. It is fixed over the right of the screen (all of it on a
// phone), so opening it never moves the table behind it. Esc or the close
// button closes it.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { saveErrorMessage, useBackend } from '../api/backend';
import type { Action, Answer, DecisionDraft, Item, Question, SubjectIndex, Vote, VoteProposal } from '../api/types';
import { useReviewType, useSubject, useVerdicts } from '../hooks/useData';
import { useResource } from '../hooks/useResource';
import { actionFor, keepVerdict, kindOfSid, verdictLabel } from '../lib/draft';
import { typePath } from '../lib/paths';
import { SuggestForm } from './DecisionControl';
import { QueryState } from './QueryState';
import { type DecideTarget, OperationSummary, ResolveDialogs, ReviewItem, type RowState } from './ReviewItem';
import { nameOf, SubjectLink } from './SubjectLink';

/** The review type of a person's suggestion: a vote on the item itself. */
export const SUBJECT = 'subject';
export const PERSON_TITLE = 'Suggestion from a person';
export const PERSON_QUESTION = 'Should we make this change?';

/** The row the panel shows: an item and one of its review types (or `subject`). */
export interface PanelRow {
  sid: string;
  track: string;
  type: string;
  /** `"<track>/<type>"`, or `"subject"` for a person's suggestion. */
  reviewType: string;
  /** `"<track title>: <type title>"`, or "Suggestion from a person". */
  typeTitle: string;
  /** The type's question ("Is this definition clear and complete?"). */
  question?: string;
}

export function ReviewPanel({ row, index, state, onChanged, onClose }: {
  row: PanelRow;
  index: SubjectIndex | undefined;
  state: RowState;
  onChanged: (sid: string, answer: Answer | null) => void;
  onClose: () => void;
}) {
  const { project } = useBackend();
  const ref = useRef<HTMLElement>(null);
  const person = row.reviewType === SUBJECT;

  // Focus moves into the panel when it opens or shows another row, without
  // scrolling the page.
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [row.sid, row.reviewType]);

  // Esc closes the panel, unless a dialog (a confirm) is open over it: that
  // Esc is the dialog's. Capture runs before the dialog's own handler.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[aria-modal="true"]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <aside ref={ref} id="review-panel" className="review-panel" tabIndex={-1} aria-labelledby="review-panel-title">
      <header className="review-panel__head">
        <div className="min-w-0">
          <p className="review-panel__type">
            {person ? row.typeTitle : <Link to={typePath(project.slug, row.track, row.type)}>{row.typeTitle}</Link>}
          </p>
          <h2 id="review-panel-title" className="review-panel__question">{row.question || row.typeTitle}</h2>
        </div>
        <button type="button" className="modal__close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          &times;
        </button>
      </header>
      <div className="review-panel__body">
        {person ? <SuggestionBody sid={row.sid} index={index} state={state} onChanged={onChanged} />
          : <MachineBody row={row} index={index} state={state} onChanged={onChanged} />}
      </div>
    </aside>
  );
}

function MachineBody({ row, index, state, onChanged }: {
  row: PanelRow;
  index: SubjectIndex | undefined;
  state: RowState;
  onChanged: (sid: string, answer: Answer | null) => void;
}) {
  const page = useReviewType(row.track, row.type);
  const item = page.data?.items.find((it) => it.sid === row.sid);
  return (
    <>
      <QueryState isPending={page.isPending} error={page.error} onRetry={page.refetch} isEmpty={!!page.data && !item}
        empty="This item is no longer waiting for this review.">
        {item ? (
          <ul className="review-list">
            <ReviewItem item={item} reviewType={row.reviewType} index={index} state={state} onChanged={onChanged}
              showVoters={false} />
          </ul>
        ) : null}
      </QueryState>
      <SuggestButton sid={row.sid} index={index} lead="None of these fit?" />
      <Voters sid={row.sid} reviewType={row.reviewType} item={item}
        count={(state.question?.total ?? 0) + (state.question?.stale ?? 0)} />
    </>
  );
}

/** "Suggest a change" (or `label`), opening the suggestion form in a dialog. Team members only. */
function SuggestButton({ sid, index, lead, label = 'Suggest a change' }: {
  sid: string;
  index: SubjectIndex | undefined;
  lead?: string;
  label?: string;
}) {
  const { can } = useBackend();
  const verdicts = useVerdicts();
  const [open, setOpen] = useState(false);
  const rec = index?.[sid];
  if (!(can.vote || can.decide) || rec?.retired) return null;
  return (
    <div className="review-panel__suggest">
      {lead ? <span className="muted">{lead}</span> : null}
      <button type="button" className="btn btn--sm" onClick={() => setOpen(true)}>{label}</button>
      <SuggestForm sid={sid} kind={rec?.kind ?? kindOfSid(sid)} index={index} verdicts={verdicts.data}
        isOpen={open} onClose={() => setOpen(false)} />
    </div>
  );
}

/** One proposed change on a `subject` question, with its votes. */
export interface Proposal {
  answer: string;
  proposal: VoteProposal | null;
  /** Who suggested it first (their vote), and their reason. */
  firstVoteId: number;
  by: string;
  reason: string;
  /** Counted votes (current, by team members). */
  count: number;
  stale: number;
  /** Its oldest counted vote: what Decide uses. */
  voteId: number | null;
}

/**
 * The votes on a person's suggestion, as one entry per answer, oldest first
 * (so the order does not change when someone votes). Counts come from the
 * question, which counts the way the server does.
 */
export function proposalsOf(votes: Vote[], question: Question | null | undefined): Proposal[] {
  const groups = new Map<string, Vote[]>();
  for (const v of votes) groups.set(v.answer, [...(groups.get(v.answer) ?? []), v]);
  return [...groups.entries()].map(([answer, vs]) => {
    const first = vs[0];
    const qa = question?.answers.find((a) => a.answer === answer);
    return {
      answer,
      proposal: qa?.proposal ?? first.proposal,
      firstVoteId: first.id,
      by: first.user.name,
      reason: first.proposal?.rationale || first.comment || '',
      count: qa?.count ?? 0,
      stale: qa?.stale ?? vs.filter((v) => v.stale).length,
      voteId: qa?.vote_ids[0] ?? null,
    };
  });
}

/** A person's suggestion: the changes proposed, Agree / Disagree, the curator's choices, and the voters. */
function SuggestionBody({ sid, index, state, onChanged }: {
  sid: string;
  index: SubjectIndex | undefined;
  state: RowState;
  onChanged: (sid: string, answer: Answer | null) => void;
}) {
  const backend = useBackend();
  const { can } = backend;
  const verdicts = useVerdicts();
  const view = useSubject(sid);
  const votes = useResource([backend.project.slug, 'votes', sid, SUBJECT], () => backend.votes(sid, SUBJECT));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [deciding, setDeciding] = useState<DecideTarget | null>(null);
  const [closing, setClosing] = useState(false);

  const rec = index?.[sid];
  const kind = rec?.kind ?? kindOfSid(sid);
  const question = state.question ?? null;
  const resolved = !!state.resolved || question?.state === 'resolved';
  const mine = question?.mine && !question.mine.stale ? question.mine.answer : null;
  const keep = keepVerdict(kind, verdicts.data);
  const all = proposalsOf(votes.data ?? [], question);
  const isKeep = (p: Proposal) => !!keep && p.proposal?.verdict === keep && !p.proposal.operation;
  const changes = all.filter((p) => !isKeep(p));
  const keeping = all.find(isKeep);
  const canVote = (can.vote || can.decide) && !resolved && !!rec && !busy;
  const description = view.data?.subject.payload.description;

  // The leading answer (by counted votes) gets the one primary Decide; the
  // others, and every answer on a tie, get a small Decide of their own.
  const ranked = [...all].filter((p) => p.count > 0 && p.proposal).sort((a, b) => b.count - a.count);
  const lead = ranked.length && !(ranked.length > 1 && ranked[1].count === ranked[0].count) ? ranked[0] : null;
  const curator = can.decide && !resolved;
  const label = (p: Proposal) => (p.proposal ? verdictLabel(p.proposal.verdict, kind, verdicts.data) : p.answer);
  const number = (p: Proposal) => (changes.length > 1 ? `Suggestion ${changes.indexOf(p) + 1}` : 'The suggestion');
  const decideTarget = (p: Proposal): DecideTarget => ({ answer: p.answer, voteId: p.voteId!, proposal: p.proposal });

  async function vote(answer: string, proposal: VoteProposal) {
    if (!rec) return;
    const also = proposal.also_affects ?? [];
    const hashes: Record<string, string> = { [sid]: rec.hash };
    for (const s of also) if (index?.[s]) hashes[s] = index[s].hash;
    const draft: DecisionDraft = {
      subject: sid, verdict: proposal.verdict, operation: proposal.operation ?? null, rationale: proposal.rationale ?? '',
      also_affects: also, evidence: proposal.evidence ?? [], subject_hashes: hashes, supersedes: null,
    };
    const action: Action = {
      label: verdictLabel(proposal.verdict, kind, verdicts.data), verdict: proposal.verdict, operation: draft.operation,
      rationale: draft.rationale, evidence: null, also, tone: null, input: null, confirm: null, answer,
    };
    // No "Voting…" line: the buttons are disabled meanwhile, and a line that comes and goes would move what is below.
    setBusy(true);
    setMsg('');
    try {
      const a = await backend.answer({ sid, reviewType: SUBJECT, action, hash: rec.hash }, draft);
      setMsg('');
      onChanged(sid, a);
    } catch (e) {
      setMsg(saveErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function retract() {
    setBusy(true);
    try {
      await backend.undo({ kind: 'vote', vote: { sid, review_type: SUBJECT } as Vote });
      setMsg('');
      onChanged(sid, null);
    } catch (e) {
      setMsg(`Not retracted: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const disagree = () => vote(keeping?.answer ?? keep!, keeping?.proposal ?? { verdict: keep!, rationale: 'Leave it as it is.' });

  /** The vote button for one answer: marked when it holds my vote, with Retract beside it. */
  const voteButton = (text: string, answer: string, onClick: () => void, title: string) => {
    const chosen = mine === answer;
    return (
      <>
        <button type="button" className={`btn btn--sm${chosen ? ' btn--chosen' : ''}`}
          aria-pressed={mine ? chosen : undefined} disabled={!canVote} title={chosen ? 'Your vote' : title} onClick={onClick}>
          {text}
        </button>
        {chosen && !resolved ? (
          <button type="button" className="link-button review-item__quiet" disabled={busy} onClick={retract}>Retract</button>
        ) : null}
      </>
    );
  };

  return (
    <>
      <div className="review-item" data-sid={sid}>
        <div className="review-item__head">
          <div className="min-w-0">
            <SubjectLink sid={sid} index={index} className="review-item__title">{nameOf(sid, index)}</SubjectLink>
            <span className="review-item__where">
              {kind}
              {rec?.container ? <> · {nameOf(rec.container, index)}</> : null}
            </span>
          </div>
        </div>
        {typeof description === 'string' && description ? <p className="review-item__desc">Now: {description}</p> : null}
      </div>

      {votes.error ? (
        <p className="muted text-sm m-0" role="alert">
          The suggestions did not load: {votes.error.message}{' '}
          <button type="button" className="link-button" onClick={() => void votes.refetch()}>Retry</button>
        </p>
      ) : votes.isPending && !votes.data ? (
        <p className="muted text-sm m-0" role="status">Loading...</p>
      ) : (
        <section aria-labelledby="suggestions-title">
          <h3 id="suggestions-title" className="review-panel__votes-title">
            {changes.length > 1 ? `${changes.length} suggested changes` : 'Suggested change'}
          </h3>
          {changes.length === 0 ? <p className="muted text-sm m-0">No change is suggested now.</p> : (
            <ol className="suggestion-list" data-testid="suggestions">
              {changes.map((p) => (
                <li key={p.answer} className="suggestion" data-answer={p.answer}>
                  <div className="suggestion__head">
                    <span>
                      {changes.length > 1 ? <span className="muted">{number(p)}: </span> : null}
                      <strong>{label(p)}</strong>
                    </span>
                    <span className="muted tabular" title="Votes for this change">
                      {p.count} vote{p.count === 1 ? '' : 's'}{p.stale ? ` (${p.stale} out of date)` : ''}
                    </span>
                  </div>
                  <OperationSummary op={p.proposal?.operation} className="suggestion__op" />
                  <p className="suggestion__by">
                    Suggested by <span className="font-medium">{p.by}</span>
                    {p.reason ? <>: <q>{p.reason}</q></> : null}
                  </p>
                  <div className="suggestion__buttons">
                    {p.proposal ? voteButton('Agree', p.answer, () => void vote(p.answer, p.proposal!),
                      'Vote for this change') : null}
                    {curator && p.voteId !== null && p !== lead ? (
                      <button type="button" className="link-button review-item__quiet" onClick={() => setDeciding(decideTarget(p))}>
                        Decide
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {keep ? (
            <div className="suggestion__keep">
              {voteButton('Disagree', keeping?.answer ?? keep, () => void disagree(), 'Vote to leave the item as it is')}
              <span className="muted text-sm">
                Leave it as it is
                {keeping ? ` · ${keeping.count} vote${keeping.count === 1 ? '' : 's'}` : ''}
              </span>
              {curator && keeping && keeping.voteId !== null && keeping !== lead ? (
                <button type="button" className="link-button review-item__quiet" onClick={() => setDeciding(decideTarget(keeping))}>
                  Decide
                </button>
              ) : null}
            </div>
          ) : null}
        </section>
      )}

      {resolved || curator || msg ? (
        <div className="review-item__actions" data-testid="suggestion-actions">
          {resolved ? (
            <ResolvedLine state={state} kind={kind} onChanged={() => onChanged(sid, null)} />
          ) : curator ? (
            <>
              {lead ? (
                <button type="button" className="btn btn--sm btn--primary" title="Make the leading answer the decision"
                  onClick={() => setDeciding(decideTarget(lead))}>
                  Decide: {label(lead)}
                </button>
              ) : null}
              <button type="button" className="btn btn--sm" title="Close this question without a decision" onClick={() => setClosing(true)}>
                Close, nothing to do
              </button>
            </>
          ) : null}
          {msg ? <span className="review-item__msg" role="status">{msg}</span> : null}
        </div>
      ) : null}

      {!resolved ? <SuggestButton sid={sid} index={index} lead="Want something else?" label="Suggest a different change" /> : null}

      <Voters sid={sid} reviewType={SUBJECT} item={undefined} count={-1} votes={votes.data}
        label={(v) => {
          const p = all.find((x) => x.answer === v.answer);
          if (!p) return v.answer;
          if (isKeep(p)) return 'Disagrees: leave it as it is';
          const what = changes.length > 1 ? `${label(p)} (${number(p).toLowerCase()})` : label(p);
          return v.id === p.firstVoteId ? `Suggested ${what}` : `Agrees with ${what}`;
        }} />

      {rec ? (
        <ResolveDialogs subject={{ sid, hash: rec.hash, kind }} reviewType={SUBJECT} index={index} deciding={deciding} closing={closing}
          onCancel={() => {
            setDeciding(null);
            setClosing(false);
          }}
          onDone={() => onChanged(sid, null)} onError={setMsg} />
      ) : null}
    </>
  );
}

/** What a curator did with the suggestion: decided (Withdraw while pending) or closed. */
function ResolvedLine({ state, kind, onChanged }: { state: RowState; kind: string; onChanged: () => void }) {
  const backend = useBackend();
  const verdicts = useVerdicts();
  const d = state.resolved;
  if (d) {
    return (
      <span className="review-item__done" title={`${d.id} · ${d.verdict}`}>
        ✓ Decided: {verdictLabel(d.verdict, kind, verdicts.data)} ({d.id}){d.status === 'withdrawn' ? ', withdrawn' : ''}
        {backend.can.decide && d.status === 'pending' ? (
          <>
            {' '}·{' '}
            <button type="button" className="link-button" onClick={async () => {
              await backend.withdraw(d);
              onChanged();
            }}>
              Withdraw
            </button>
          </>
        ) : null}
      </span>
    );
  }
  return <span className="review-item__done">{state.question?.outcome === 'no_action' ? '✓ Closed, nothing to do' : '✓ Decided'}</span>;
}

/** Who voted on the row's question, and what each person answered. */
function Voters({ sid, reviewType, item, count, votes: given, label: labelOf }: {
  sid: string;
  reviewType: string;
  item: Item | undefined;
  /** The question's vote count: a new count loads the list again. */
  count: number;
  /** The votes, when the caller has loaded them already. */
  votes?: Vote[];
  /** An answer in words (default: the words of the button that makes it). */
  label?: (v: Vote) => string;
}) {
  const backend = useBackend();
  const verdicts = useVerdicts();
  const loaded = useResource([backend.project.slug, 'votes', sid, reviewType, count], () => backend.votes(sid, reviewType),
    { enabled: given === undefined });
  // An answer in the words of the button that makes it, as ReviewItem says it.
  const label = labelOf ?? ((v: Vote) => (item ? actionFor(item, v.answer)?.label : undefined)
    ?? (v.proposal?.verdict ? verdictLabel(v.proposal.verdict, item?.kind ?? kindOfSid(sid), verdicts.data) : v.answer));
  const list = given ?? loaded.data ?? [];
  const pending = given === undefined && loaded.isPending;
  return (
    <section aria-labelledby="review-panel-votes">
      <h3 id="review-panel-votes" className="review-panel__votes-title">Votes</h3>
      {given === undefined && loaded.error ? (
        <p className="muted text-sm m-0" role="alert">
          Votes did not load: {loaded.error.message}{' '}
          <button type="button" className="link-button" onClick={() => void loaded.refetch()}>Retry</button>
        </p>
      ) : pending ? (
        <p className="muted text-sm m-0" role="status">Loading...</p>
      ) : list.length === 0 ? (
        <p className="muted text-sm m-0">No votes yet.</p>
      ) : (
        <ul className="review-panel__voters" data-testid="voters">
          {list.map((v) => (
            <li key={v.id}>
              <span className="font-medium">{v.user.name}</span>: {label(v)}
              {v.former_member ? <span className="muted"> (no longer on the team)</span> : null}
              {v.stale ? <span className="muted"> (out of date)</span> : null}
              {v.comment ? <span className="muted"> · {v.comment}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
