// What counts as "left" for a person, and what a click on a question card
// sends: a vote, or (a curator with "My clicks decide") the decision.
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Question, ReviewIndex } from '../src/api/types';
import { doneForMe, leftIn, questionMap, toDecide, topicsOf } from '../src/lib/queue';
import { CURATOR, VOTER, fakeBackend, item, page } from './fakeBackend';
import { renderAt } from './render';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const review: ReviewIndex = {
  version: 2, title: 'Proj', schema_fingerprint: 'x', decisions_next_id: 'H-0010',
  progress: { waiting: 3, percent_settled: 0 },
  tracks: [{
    id: 'vocabulary', title: 'Vocabulary', kinds: ['term'], total: 3,
    types: [{ id: 'signoff', title: 'Sign-off', question: 'Is this right?', count: 3, sids: ['term:T1', 'term:T2', 'term:T3'] }],
  }],
};

const q = (sid: string, over: Partial<Question> = {}): Question => ({
  sid, review_type: 'vocabulary/signoff', state: 'open', outcome: null, decision_id: null, answers: [],
  total: 0, stale: 0, first_voter: null, mine: null, ...over,
});

const mine = { vote_id: 1, answer: 'a', proposal: null, comment: null, stale: false };

describe('what is left', () => {
  const [topic] = topicsOf(review);

  it('drops questions I voted on and closed ones; an out-of-date vote does not count', () => {
    const qs = questionMap([
      q('term:T1', { mine }),
      q('term:T2', { state: 'resolved', outcome: 'no_action' }),
      q('term:T3', { mine: { ...mine, stale: true } }),
    ]);
    expect(leftIn(topic, qs)).toEqual(['term:T3']);
    expect(doneForMe(undefined)).toBe(false);
  });

  it('curators settle open questions that have counted votes, in queue order', () => {
    const qs = questionMap([
      q('term:T3', { total: 2 }),
      q('term:T1', { total: 1 }),
      q('term:T2', { total: 0, stale: 1 }),
    ]);
    expect(toDecide([topic], qs).map((x) => x.sid)).toEqual(['term:T1', 'term:T3']);
    expect(toDecide([topic], questionMap([q('term:T1', { total: 3, state: 'resolved' })]))).toEqual([]);
  });
});

describe('a click on a question card', () => {
  const items = [item(1), item(2)];
  const data = { review, page: page(items) };

  it('is a vote, and the next question shows', async () => {
    const b = fakeBackend(VOTER, data);
    renderAt('/p/proj/q?topic=vocabulary/signoff', b);
    await userEvent.click(await screen.findByRole('button', { name: 'Looks right' }));
    await waitFor(() => expect(b.answer).toHaveBeenCalledTimes(1));
    const [sent, draft] = b.answer.mock.calls[0];
    expect(sent).toMatchObject({ sid: 'term:T1', reviewType: 'vocabulary/signoff', hash: 'h1' });
    expect(draft).toMatchObject({ subject: 'term:T1', verdict: 'keep' });
    expect(b.resolve).not.toHaveBeenCalled();
    expect(await screen.findByRole('heading', { name: 'term 2' })).toBeTruthy();
  });

  it('is the decision when a curator turned on "My clicks decide"', async () => {
    const b = fakeBackend(CURATOR, data);
    renderAt('/p/proj/q?topic=vocabulary/signoff', b);
    await userEvent.click(await screen.findByLabelText('My clicks decide (no vote)'));
    await userEvent.click(await screen.findByRole('button', { name: 'Looks right' }));
    await waitFor(() => expect(b.resolve).toHaveBeenCalledTimes(1));
    expect(b.resolve.mock.calls[0][0]).toMatchObject({
      sid: 'term:T1', reviewType: 'vocabulary/signoff', outcome: 'decision', decision: { subject: 'term:T1', verdict: 'keep' },
    });
    expect(b.answer).not.toHaveBeenCalled();
  });

  it('"Something else is wrong" sends the note, not a vote for a button', async () => {
    const b = fakeBackend(VOTER, data);
    renderAt('/p/proj/q?topic=vocabulary/signoff', b);
    await userEvent.click(await screen.findByRole('button', { name: 'Something else is wrong…' }));
    await userEvent.type(screen.getByLabelText('What is wrong'), 'Wrong list.');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(b.note).toHaveBeenCalledWith({ sid: 'term:T1', reviewType: 'vocabulary/signoff', hash: 'h1', text: 'Wrong list.' }));
    expect(b.answer).not.toHaveBeenCalled();
  });
});
