/**
 * When the device this one syncs with cannot be reached, move to another of the
 * user's devices that holds the same library. Never to a different library:
 * that would apply a switch's safeguards without anyone having chosen it.
 */
import type { EnvConfigType } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { isOwnServer, isPeerUrl, isVpnUrl, joinDevice, peerPairing } from './libraryHost';

/** One attempt per this long, so a device that is simply off costs little. */
export const FAILOVER_INTERVAL_MS = 5 * 60_000;

let lastAttempt = 0;
let running = false;

export const maybeFailover = async (
  envConfig: EnvConfigType,
  now: number = Date.now(),
): Promise<boolean> => {
  const { webdav, libraryPeers = [] } = useSettingsStore.getState().settings;
  if (running || now - lastAttempt < FAILOVER_INTERVAL_MS) return false;
  // This device's own server is always the one it is talking to; nothing to leave.
  if (!webdav?.enabled || isOwnServer(webdav.serverUrl)) return false;
  // Only from a paired device: a server the user connected by hand is no
  // device of this library, and its deletions must not follow into another.
  if (!libraryPeers.some((peer) => isPeerUrl(peer, webdav.serverUrl))) return false;
  // The same device first, by another address (a phone that left home Wi-Fi
  // reaches it over Tailscale), then the others.
  const candidates = libraryPeers
    .filter((peer) => peer.source !== 'gossip' || peer.approved === true)
    .map((peer) =>
      isPeerUrl(peer, webdav.serverUrl)
        ? {
            ...peer,
            urls: peer.urls.filter(
              (u) => isVpnUrl(u) && !isPeerUrl({ ...peer, urls: [u] }, webdav.serverUrl),
            ),
          }
        : peer,
    )
    .sort(
      (a, b) =>
        Number(isPeerUrl(b, webdav.serverUrl) || 0) - Number(isPeerUrl(a, webdav.serverUrl) || 0),
    )
    .filter((peer) => peer.urls.length > 0);
  if (!candidates.length) return false;
  running = true;
  lastAttempt = now;
  try {
    for (const peer of candidates) {
      const result = await joinDevice(envConfig, peerPairing(peer), { automatic: true });
      if (result.success) return true;
    }
    return false;
  } finally {
    running = false;
  }
};

/** For tests. */
export const resetFailover = () => {
  lastAttempt = 0;
  running = false;
};
