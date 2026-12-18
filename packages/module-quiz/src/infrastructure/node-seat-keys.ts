import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { IssuedSeatKey, SeatKeys } from '../domain/ports/seat-keys.js';

/** 24 bytes: 192 random bits, above the 128 the spec asks for (E9). */
const KEY_BYTES = 24;

@Injectable()
export class NodeSeatKeys implements SeatKeys {
  issue(): IssuedSeatKey {
    const key = randomBytes(KEY_BYTES).toString('base64url');
    return { key, hash: this.hashOf(key) };
  }

  hashOf(key: string): string {
    return createHash('sha256').update(key).digest('hex');
  }
}
