/**
 * When the device this one syncs with cannot be reached, move to another of the
 * user's devices that holds the same library. Never to a different library:
 * that would apply a switch's safeguards without anyone having chosen it.
 */
import type { EnvConfigType } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { isOwnServer, isPeerUrl, joinDevice, peerPairing } from './libraryHost';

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
  const others = libraryPeers.filter((peer) => !isPeerUrl(peer, webdav.serverUrl));
  if (!others.length) return false;
  running = true;
  lastAttempt = now;
  try {
    for (const peer of others) {
      const result = await joinDevice(envConfig, peerPairing(peer), { onlySameLibrary: true });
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
