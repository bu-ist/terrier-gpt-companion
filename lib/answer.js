/**
 * One answer's lifecycle in the side panel, in one place.
 *
 *   idle -> asking -> streaming -> answered -> posting -> posted
 *                 \-> error <-/          \<- (post failed)
 *
 * A post starts only from `answered` (armed or not), never while asking, and
 * uses the answer's own url and ticket. Restoring a saved answer or clearing
 * the panel replaces the whole object, and only when no ask is running.
 */

export const ANSWER_PHASES = ['idle', 'asking', 'streaming', 'answered', 'error', 'posting', 'posted'];

/** Each phase and the phases it may move to. Anything else is refused. */
export const ANSWER_TRANSITIONS = {
  idle: ['asking'],
  asking: ['streaming', 'answered', 'error'],
  streaming: ['answered', 'error'],
  answered: ['asking', 'posting'],
  error: ['asking'],
  // A question asked while a post is in flight starts a new answer; the post's result is then dropped.
  posting: ['posted', 'answered', 'asking'],
  posted: ['asking'],
};

export function emptyAnswer() {
  return { phase: 'idle', askId: '', url: '', ticket: '', actionId: '', note: '', armed: false, armedAt: 0 };
}

export function canMove(from, to) {
  return Boolean(ANSWER_TRANSITIONS[from]?.includes(to));
}

/** The answer in its next phase, or null if that move is not allowed. Never mutates. */
export function moveAnswer(answer, to, patch = {}) {
  if (!canMove(answer?.phase, to)) return null;
  return { ...answer, ...patch, phase: to, armed: false, armedAt: 0 };
}

export function isAsking(answer) {
  return answer?.phase === 'asking' || answer?.phase === 'streaming';
}

/** A saved answer, restored as answered or posted. Refused (null) while an ask runs. */
export function restoredAnswer(current, saved, url) {
  if (isAsking(current)) return null;
  return {
    ...emptyAnswer(),
    phase: saved?.posted === true ? 'posted' : 'answered',
    askId: saved?.id || '',
    url: url || '',
    ticket: saved?.ticketNumber || '',
    actionId: saved?.actionId || '',
    note: typeof saved?.note === 'string' ? saved.note : '',
  };
}
