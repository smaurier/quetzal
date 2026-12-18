/** The part of `sessionStorage` the seat key needs: the tests give a map, the page gives the tab's. */
export interface SeatKeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const slot = (sessionId: string): string => `quetzal:quiz:seat-key:${sessionId}`;

/**
 * Spec of step 2, E9. A private window, cleared site data or a blocked storage make every access
 * throw: the key is then lost, and the teacher releases the name as in step 1.
 */
export function readSeatKey(store: SeatKeyStore | null, sessionId: string): string | null {
  try {
    return store?.getItem(slot(sessionId)) ?? null;
  } catch {
    return null;
  }
}

export function keepSeatKey(store: SeatKeyStore | null, sessionId: string, seatKey: string): void {
  try {
    store?.setItem(slot(sessionId), seatKey);
  } catch {
    // A key that cannot be kept only costs the reload its shortcut.
  }
}

export function forgetSeatKey(store: SeatKeyStore | null, sessionId: string): void {
  try {
    store?.removeItem(slot(sessionId));
  } catch {
    // Nothing kept, nothing to forget.
  }
}
