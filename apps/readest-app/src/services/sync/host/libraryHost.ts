/**
 * "Use this device as the server" and "join another device".
 *
 * Both end as an ordinary WebDAV connection, so the sync engine is unchanged:
 * the host connects to its own server on 127.0.0.1, other devices to the
 * host's address. See selfhosted/design/SYNC_SETUP.md.
 */
import { invoke } from '@tauri-apps/api/core';

import type { EnvConfigType } from '@/services/environment';
import type { LibraryHostSettings, LibraryPeer, SystemSettings } from '@/types/settings';
import { persistCloudProviderEnabled } from '@/services/sync/cloudSyncActivation';
import { checkConnection } from '@/services/sync/providers/webdav/client';
import { getLocalSendAlias } from '@/services/localsend/devicePrefs';
import { buildWebDAVConnectSettings } from '@/services/sync/providers/webdav/connectSettings';
import { readServerLibraryId, relateToServer } from './libraryIdentity';
import { forgetServerCopies } from '@/services/sync/webdavSwitch';
import { useSettingsStore } from '@/store/settingsStore';
import { encodePairingCode, type Pairing } from './pairingCode';

export const HOST_USERNAME = 'bookcubby';
export const DEFAULT_HOST_PORT = 47321;

export interface HostAddress {
  ip: string;
  kind: 'vpn' | 'lan';
}

export interface HostStatus {
  running: boolean;
  port: number | null;
  addresses: HostAddress[];
}

export const getHostStatus = () => invoke<HostStatus>('library_server_status');

const startServer = (host: LibraryHostSettings) =>
  invoke<HostStatus>('library_server_start', {
    password: host.password,
    port: host.port,
    allowLan: host.allowLan,
  });

const localUrl = (port: number) => `http://127.0.0.1:${port}`;

/** Whether the WebDAV settings point at this device's own server. */
export const isOwnServer = (serverUrl: string | undefined) =>
  !!serverUrl && /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(serverUrl);

/** The addresses another device may use, best first. */
export const reachableUrls = (status: HostStatus, allowLan: boolean): string[] =>
  status.addresses
    .filter((a) => a.kind === 'vpn' || allowLan)
    .map((a) => `http://${a.ip}:${status.port}`);

/** The setup code for a running server, or `null` when nothing could reach it. */
export const hostPairingCode = (status: HostStatus, host: LibraryHostSettings): string | null => {
  const urls = reachableUrls(status, host.allowLan);
  if (!status.running || !urls.length) return null;
  return encodePairingCode({
    urls,
    username: HOST_USERNAME,
    password: host.password,
    deviceId: host.deviceId,
    name: host.name,
  });
};

const saveHostSettings = async (envConfig: EnvConfigType, libraryHost: LibraryHostSettings) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const next = { ...settings, libraryHost };
  setSettings(next);
  await saveSettings(envConfig, next);
};

/** The paired devices on this device, as a pairing. */
export const peerPairing = (peer: LibraryPeer): Pairing => ({
  urls: peer.urls,
  username: peer.username,
  password: peer.password,
  deviceId: peer.id,
  name: peer.name,
});

const savePeers = async (envConfig: EnvConfigType, libraryPeers: LibraryPeer[]) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const next = { ...settings, libraryPeers };
  setSettings(next);
  await saveSettings(envConfig, next);
};

/** Remember a device, replacing an older entry for the same one. */
const rememberPeer = async (envConfig: EnvConfigType, pairing: Pairing) => {
  const id = pairing.deviceId ?? pairing.urls[0]!;
  const others = (useSettingsStore.getState().settings.libraryPeers ?? []).filter(
    (p) => p.id !== id,
  );
  const peer: LibraryPeer = {
    id,
    name: pairing.name ?? 'Device',
    urls: pairing.urls,
    username: pairing.username,
    password: pairing.password,
    addedAt: Date.now(),
  };
  await savePeers(envConfig, [...others, peer]);
};

export const forgetPeer = async (envConfig: EnvConfigType, id: string) =>
  savePeers(
    envConfig,
    (useSettingsStore.getState().settings.libraryPeers ?? []).filter((p) => p.id !== id),
  );

/** Whether `serverUrl` is one of this paired device's addresses. */
export const isPeerUrl = (peer: LibraryPeer, serverUrl: string | undefined) =>
  !!serverUrl && peer.urls.some((u) => u.replace(/\/+$/, '') === serverUrl.replace(/\/+$/, ''));

const sameAddress = (a: string | undefined, b: string) =>
  !!a && a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

const connect = async (
  envConfig: EnvConfigType,
  serverUrl: string,
  pairing: Omit<Pairing, 'urls'>,
  options: { own?: boolean; automatic?: boolean } = {},
) => {
  const config = { serverUrl, username: pairing.username, password: pairing.password };
  const current = useSettingsStore.getState().settings;
  const relation = await relateToServer(config, current.libraryId, !!options.own);
  // Before the new connection can sync anything. Each device's server is its
  // own copy, so whatever was confirmed by the last one says nothing about this
  // one, even for the same library; and another library confirms nothing at all.
  if (!relation.same || relation.fresh || !sameAddress(current.webdav?.serverUrl, serverUrl)) {
    await forgetServerCopies(envConfig);
  }
  await persistCloudProviderEnabled(envConfig, 'webdav', true, (settings) => ({
    ...settings,
    libraryId: relation.libraryId,
    webdav: {
      ...buildWebDAVConnectSettings(
        settings.webdav,
        {
          serverUrl,
          username: pairing.username,
          password: pairing.password,
          rootPath: '/',
        },
        Date.now(),
        relation.same,
      ),
      // Pairing is for sharing books, whatever an earlier connection chose. An
      // automatic switch keeps the user's choices as they were.
      ...(options.automatic ? {} : { syncBooks: true, strategy: 'silent' as const }),
    },
  }));
};

/** Start hosting, or restart it with new options, and sync this device with it. */
export const startHosting = async (
  envConfig: EnvConfigType,
  options: { allowLan: boolean; newPassword?: boolean },
): Promise<HostStatus> => {
  const previous = useSettingsStore.getState().settings.libraryHost;
  const password =
    !options.newPassword && previous?.password
      ? previous.password
      : await invoke<string>('library_server_new_password');
  const host: LibraryHostSettings = {
    deviceId: previous?.deviceId ?? crypto.randomUUID(),
    name: previous?.name ?? (getLocalSendAlias() || 'This device'),
    enabled: true,
    password,
    port: previous?.port || DEFAULT_HOST_PORT,
    allowLan: options.allowLan,
  };
  const status = await startServer(host);
  await saveHostSettings(envConfig, host);
  await connect(
    envConfig,
    localUrl(host.port),
    { username: HOST_USERNAME, password },
    { own: true },
  );
  return status;
};

export const stopHosting = async (envConfig: EnvConfigType): Promise<HostStatus> => {
  const status = await invoke<HostStatus>('library_server_stop');
  const { settings } = useSettingsStore.getState();
  if (settings.libraryHost) {
    await saveHostSettings(envConfig, { ...settings.libraryHost, enabled: false });
  }
  if (isOwnServer(settings.webdav?.serverUrl)) {
    await persistCloudProviderEnabled(envConfig, 'webdav', false);
  }
  return status;
};

/** Restart hosting after the app starts, if it was left on. */
export const restoreHosting = async (settings: SystemSettings): Promise<void> => {
  const host = settings.libraryHost;
  if (!host?.enabled) return;
  // Another window of this app may already be serving.
  if ((await getHostStatus()).running) return;
  await startServer(host);
};

export type JoinResult =
  | { success: true; serverUrl: string }
  | { success: false; reason: 'unreachable' | 'password' };

/**
 * Stop serving without touching the sync connection, for a host that has just
 * joined another device.
 */
export const stopServingOnly = async (envConfig: EnvConfigType): Promise<HostStatus> => {
  const status = await invoke<HostStatus>('library_server_stop');
  const { settings } = useSettingsStore.getState();
  if (settings.libraryHost) {
    await saveHostSettings(envConfig, { ...settings.libraryHost, enabled: false });
  }
  return status;
};

/** Whether an address is on a VPN (Tailscale), where a password is not exposed. */
export const isVpnUrl = (url: string): boolean => {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (host.endsWith('.ts.net') || host.startsWith('fd7a:115c:a1e0:')) return true;
    // A real IPv4 address; a name that merely starts with numbers is not one.
    const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
    return (
      !!octets &&
      octets.every((o) => o <= 255) &&
      octets[0] === 100 &&
      octets[1]! >= 64 &&
      octets[1]! < 128
    );
  } catch {
    return false;
  }
};

/**
 * Connect to the first of the code's addresses that answers. An `automatic`
 * switch (the device in use has gone away) stays on VPN addresses, so a password
 * is never offered to whatever holds an address on some other network, leaves a
 * server holding any other library alone, and keeps the user's sync choices.
 */
export const joinDevice = async (
  envConfig: EnvConfigType,
  pairing: Pairing,
  options: { automatic?: boolean } = {},
): Promise<JoinResult> => {
  let wrongPassword = false;
  for (const serverUrl of pairing.urls) {
    if (options.automatic && !isVpnUrl(serverUrl)) continue;
    const config = { serverUrl, username: pairing.username, password: pairing.password };
    const result = await checkConnection(config, '/');
    if (result.success) {
      if (options.automatic) {
        const device = useSettingsStore.getState().settings.libraryId;
        const server = await readServerLibraryId(config).catch(() => null);
        if (!device || server !== device) continue;
      }
      await connect(envConfig, serverUrl, pairing, { automatic: options.automatic });
      await rememberPeer(envConfig, {
        ...pairing,
        urls: [serverUrl, ...pairing.urls.filter((u) => u !== serverUrl)],
      });
      return { success: true, serverUrl };
    }
    if (result.code === 'AUTH_FAILED') wrongPassword = true;
  }
  return { success: false, reason: wrongPassword ? 'password' : 'unreachable' };
};
