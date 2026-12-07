import { useEffect } from 'react';

/** How often a hosting device looks at its own library for changes. */
export const HOST_SELF_SYNC_MS = 20_000;

/**
 * A device that is hosting is also the server, so what it changes only reaches
 * the other devices once a sync pass copies it into the served library. The
 * pass otherwise runs when the library changes or someone taps Check now, so a
 * page turned on the host sat unseen by the others. While hosting, run it on a
 * timer.
 */
export function useHostSelfSync(hosting: boolean, pass: () => unknown) {
  useEffect(() => {
    if (!hosting) return;
    const timer = setInterval(() => void pass(), HOST_SELF_SYNC_MS);
    return () => clearInterval(timer);
    // `pass` is rebuilt on every render; the timer only needs to follow `hosting`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hosting]);
}
