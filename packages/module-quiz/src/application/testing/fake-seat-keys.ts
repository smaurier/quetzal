import type { IssuedSeatKey, SeatKeys } from '../../domain/ports/seat-keys.js';

/** Predictable keys for the tests: `key-1`, `key-2`…, hashed as `hash(key-1)`. */
export class FakeSeatKeys implements SeatKeys {
  private issued = 0;

  issue(): IssuedSeatKey {
    this.issued += 1;
    const key = `key-${String(this.issued)}`;
    return { key, hash: this.hashOf(key) };
  }

  hashOf(key: string): string {
    return `hash(${key})`;
  }
}
