/** Spec of step 2, E9: the key a device keeps to take its name back after a reload. */
export interface IssuedSeatKey {
  /** Handed to the device only, never stored. */
  readonly key: string;
  /** What the database keeps. */
  readonly hash: string;
}

export interface SeatKeys {
  issue(): IssuedSeatKey;
  hashOf(key: string): string;
}
