/**
 * One save in flight at a time; only the latest waits behind it (independent review of 18/12).
 * The server handles messages concurrently: two saves sent together could land out of order.
 */
export interface AnswerQueue {
  readonly inFlight: boolean;
  readonly pending: unknown;
}

export const EMPTY_QUEUE: AnswerQueue = { inFlight: false, pending: null };

export function enqueue(queue: AnswerQueue, message: unknown): { queue: AnswerQueue; send: unknown } {
  if (queue.inFlight) return { queue: { inFlight: true, pending: message }, send: null };
  return { queue: { inFlight: true, pending: null }, send: message };
}

/** An acknowledgement, a refusal, or a reconnection that lost the one in flight. */
export function settle(queue: AnswerQueue): { queue: AnswerQueue; send: unknown } {
  if (queue.pending === null) return { queue: EMPTY_QUEUE, send: null };
  return { queue: { inFlight: true, pending: null }, send: queue.pending };
}
