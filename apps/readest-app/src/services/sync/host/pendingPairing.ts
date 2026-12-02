/**
 * A setup code that arrived in a link and waits for the user to look at it.
 * Kept in memory only: it carries the server's password, and a link must never
 * connect anything by itself.
 */
let pending: string | null = null;

export const setPendingPairing = (code: string) => {
  pending = code;
};

/** Returns the waiting code once, then forgets it. */
export const takePendingPairing = (): string | null => {
  const code = pending;
  pending = null;
  return code;
};
