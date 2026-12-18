import { describe, expect, it } from 'vitest';
import { forgetSeatKey, keepSeatKey, readSeatKey, type SeatKeyStore } from './seat-key-storage.js';

function memoryStore(): SeatKeyStore & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => { entries.set(key, value); },
    removeItem: (key) => { entries.delete(key); },
  };
}

const broken: SeatKeyStore = {
  getItem: () => { throw new Error('storage blocked'); },
  setItem: () => { throw new Error('storage blocked'); },
  removeItem: () => { throw new Error('storage blocked'); },
};

/** Spec of step 2, E9: the key lives in the tab, per session, and a blocked storage never breaks the page. */
describe('seat key storage', () => {
  it('keeps one key per session, reads it back, and forgets it', () => {
    const store = memoryStore();
    keepSeatKey(store, 'session-1', 'key-1');
    keepSeatKey(store, 'session-2', 'key-2');
    expect(readSeatKey(store, 'session-1')).toBe('key-1');
    forgetSeatKey(store, 'session-1');
    expect([readSeatKey(store, 'session-1'), readSeatKey(store, 'session-2')]).toEqual([null, 'key-2']);
  });

  it('reads nothing and throws nothing when the storage is blocked or missing', () => {
    expect(readSeatKey(broken, 'session-1')).toBeNull();
    expect(() => keepSeatKey(broken, 'session-1', 'key-1')).not.toThrow();
    expect(() => forgetSeatKey(broken, 'session-1')).not.toThrow();
    expect(readSeatKey(null, 'session-1')).toBeNull();
  });
});
