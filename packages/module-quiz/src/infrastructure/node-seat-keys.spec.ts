import { describe, it, expect } from 'vitest';
import { NodeSeatKeys } from './node-seat-keys.js';

/** Spec of step 2, E9: a random key of at least 128 bits, of which the database keeps only a SHA-256. */
describe('NodeSeatKeys', () => {
  const keys = new NodeSeatKeys();

  it('issues a key of at least 128 random bits, different each time', () => {
    const issued = new Set(Array.from({ length: 50 }, () => keys.issue().key));
    expect(issued.size).toBe(50);
    for (const key of issued) expect(Buffer.from(key, 'base64url').length).toBeGreaterThanOrEqual(16);
  });

  it('keeps only the SHA-256 of the key, as 64 hexadecimal characters', () => {
    const { key, hash } = keys.issue();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(key);
    expect(keys.hashOf(key)).toBe(hash);
  });

  it('gives a different hash to a different key', () => {
    expect(keys.hashOf('une-clé')).not.toBe(keys.hashOf('une-autre-clé'));
  });
});
