/**
 * A setup code that arrived in a link and waits for the user to look at it.
 * Kept in memory only: it carries the server's password, and a link must never
 * connect anything by itself.
 */
let pending: string | null = null;
const listeners = new Set<() => void>();

export const setPendingPairing = (code: string) => {
  pending = code;
  listeners.forEach((listener) => listener());
};

/** For a screen that is already open when a link arrives. Returns how to stop listening. */
export const onPendingPairing = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Returns the waiting code once, then forgets it. */
export const takePendingPairing = (): string | null => {
  const code = pending;
  pending = null;
  return code;
};
