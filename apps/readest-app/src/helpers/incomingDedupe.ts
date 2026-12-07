/**
 * On Android a shared file reaches the page twice in the same instant: once
 * from the activity and once from the native-bridge plugin. Handling both
 * restarts the library load while the first import is still running, and the
 * shared book never appears. The same list of URLs arriving again within this
 * window is the same share, not a second one.
 */
export const INCOMING_REPEAT_WINDOW_MS = 2000;

export type IncomingMemo = { key: string; at: number } | null;

export const incomingKey = (urls: string[]): string => [...urls].sort().join('\n');

/** True when `urls` repeats the previous delivery. Updates nothing. */
export const isRepeatedIncoming = (memo: IncomingMemo, urls: string[], now: number): boolean =>
  !!memo && memo.key === incomingKey(urls) && now - memo.at < INCOMING_REPEAT_WINDOW_MS;

export const rememberIncoming = (urls: string[], now: number): IncomingMemo => ({
  key: incomingKey(urls),
  at: now,
});
