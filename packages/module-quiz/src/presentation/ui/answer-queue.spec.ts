import { describe, expect, it } from 'vitest';
import { EMPTY_QUEUE, enqueue, settle } from './answer-queue.js';

/**
 * Independent review of 18/12: two saves in quick succession (two taps on the radios, a blur and the
 * typing pause) could reach the server out of order, and the older value stay. One save at a time,
 * and only the latest waits.
 */
describe('answer queue', () => {
  it('sends the first save at once', () => {
    expect(enqueue(EMPTY_QUEUE, 'a')).toEqual({ queue: { inFlight: true, pending: null }, send: 'a' });
  });

  it('keeps only the latest save while one is in flight, and sends it once acknowledged', () => {
    const first = enqueue(EMPTY_QUEUE, 'a');
    const second = enqueue(first.queue, 'b');
    const third = enqueue(second.queue, 'c');
    expect([second.send, third.send]).toEqual([null, null]);
    const acked = settle(third.queue);
    expect(acked).toEqual({ queue: { inFlight: true, pending: null }, send: 'c' });
    expect(settle(acked.queue)).toEqual({ queue: EMPTY_QUEUE, send: null });
  });
});
