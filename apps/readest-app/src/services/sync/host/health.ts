/**
 * What is wrong with syncing between this person's devices, in plain words,
 * from state the app already has. Nothing here contacts anything.
 */
import type { LibraryPeer, SystemSettings } from '@/types/settings';
import type { HostStatus } from './libraryHost';

export type HealthLevel = 'ok' | 'info' | 'warning' | 'problem';

export interface HealthItem {
  level: HealthLevel;
  /** A stable key for tests and for the screen's list. */
  id: string;
  text: string;
  /** Values for `{{name}}` style placeholders in `text`, for the translation function. */
  params?: Record<string, string | number>;
}

/** How long without a pass before it is worth saying so, while devices are paired. */
export const STALE_PASS_MS = 15 * 60_000;

export const diagnoseSync = (input: {
  settings: SystemSettings;
  hostStatus: HostStatus | null;
  /** The platform can host (not iPhone or iPad, not the web). */
  canHost: boolean;
  now?: number;
}): HealthItem[] => {
  const { settings, hostStatus, canHost } = input;
  const now = input.now ?? Date.now();
  const items: HealthItem[] = [];
  const host = settings.libraryHost;
  const peers = (settings.libraryPeers ?? []).filter(
    (p) => p.id !== host?.deviceId && !(settings.libraryForgotten ?? []).includes(p.id),
  );

  if (canHost && host?.enabled) {
    if (!hostStatus?.running) {
      items.push({
        id: 'host-stopped',
        level: 'problem',
        text: 'This device is set to share its library but is not doing so. Open the app on this screen, or turn sharing off and on.',
      });
    } else if (!hostStatus.addresses.length) {
      items.push({
        id: 'host-no-address',
        level: 'problem',
        text: 'No other device can reach this one: it has no network address it shares. Turn on Tailscale, or allow this Wi-Fi network.',
      });
    } else if (!hostStatus.addresses.some((a) => a.kind === 'vpn') && !host.allowLan) {
      items.push({
        id: 'host-no-vpn',
        level: 'warning',
        text: 'Tailscale is not on for this device, so only devices on this Wi-Fi network can reach it, and Wi-Fi sharing is off.',
      });
    } else {
      items.push({
        id: 'host-ok',
        level: 'ok',
        text: 'Sharing this library on {{count}} network address(es).',
        params: { count: hostStatus.addresses.length },
      });
    }
  } else if (canHost) {
    items.push({
      id: 'host-off',
      level: 'info',
      text: 'This device is not sharing its library. Other devices can still sync with it only if it is turned on.',
    });
  }

  if (!peers.length) {
    items.push({
      id: 'no-devices',
      level: 'info',
      // A device that joined with this one's code is not listed here.
      text: hostStatus?.running
        ? 'No other devices are listed here. Devices that joined with this device’s code can still sync with it.'
        : 'No other devices are paired yet. Show this device’s code on one and enter it on another.',
    });
  }

  const waiting = (peer: LibraryPeer) => peer.source === 'gossip' && peer.approved !== true;
  for (const peer of peers) {
    if (waiting(peer)) {
      items.push({
        id: `waiting-${peer.id}`,
        level: 'info',
        text: '{{name}} was found through another device and is waiting for you to allow it.',
        params: { name: peer.name },
      });
    } else if (peer.lastError === 'password') {
      items.push({
        id: `password-${peer.id}`,
        level: 'problem',
        text: '{{name}} no longer accepts this device’s password. Enter its current code under Join another device.',
        params: { name: peer.name },
      });
    } else if (peer.lastError === 'other-library') {
      items.push({
        id: `library-${peer.id}`,
        level: 'problem',
        text: '{{name}} belongs to a different library, so nothing is sent to it. Join it again to move this device into its library.',
        params: { name: peer.name },
      });
    } else if (peer.lastError === 'unreachable') {
      items.push({
        id: `unreachable-${peer.id}`,
        level: 'warning',
        text: '{{name}} did not answer. It may be asleep, closed, or on another network.',
        params: { name: peer.name },
      });
    } else if (peer.lastError) {
      items.push({
        id: `failed-${peer.id}`,
        level: 'warning',
        text: 'The last sync with {{name}} had problems. It will try again.',
        params: { name: peer.name },
      });
    } else if (peer.lastSyncedAt) {
      items.push({
        id: `ok-${peer.id}`,
        level: 'ok',
        text: '{{name}} is in sync.',
        params: { name: peer.name },
      });
    }
  }

  const reachable = peers.filter((p) => !waiting(p));
  const last = Math.max(0, ...reachable.map((p) => p.lastSyncedAt ?? 0));
  if (reachable.length && now - last > STALE_PASS_MS) {
    items.push({
      id: 'stale',
      level: 'warning',
      text: last ? 'No device has synced in a while.' : 'No device has synced with this one yet.',
    });
  }
  return items;
};

/** What to try when a device does not show up. Shown under the findings. */
export const HEALTH_CHECKLIST = [
  'Both devices are awake, with the app open (Android keeps sharing in the background while sharing is on).',
  'Both are on the same Wi-Fi network, or both have Tailscale on.',
  'Android runs only one VPN at a time: another VPN app can stop Tailscale, and can block the local network.',
  'After a reboot, or a system or WebView update, open the app once so it can share again.',
  'If a password changed, enter the device’s new code under Join another device.',
] as const;
