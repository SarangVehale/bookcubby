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
import { checkConnection, deleteDirectory } from '@/services/sync/providers/webdav/client';
import { getLocalSendAlias } from '@/services/localsend/devicePrefs';
import { buildWebDAVConnectSettings } from '@/services/sync/providers/webdav/connectSettings';
import { readServerLibraryId, relateToServer, writeServerLibraryId } from './libraryIdentity';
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

/**
 * On Android, keep the process alive while serving, so the other devices can
 * still sync when the app is not in front. Other platforms ignore this.
 */
const keepServing = async (enabled: boolean): Promise<void> => {
  try {
    await invoke('plugin:native-bridge|set_library_host_service', { payload: { enabled } });
  } catch (error) {
    console.warn('library host: background service failed', error);
  }
};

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

/**
 * Remember a device, replacing an older entry for the same one. A device the
 * user entered by code is trusted at all the code's addresses; an automatic
 * switch only reorders what is already known.
 */
const rememberPeer = async (
  envConfig: EnvConfigType,
  pairing: Pairing,
  options: { automatic?: boolean; existing?: boolean } = {},
) => {
  const id = pairing.deviceId ?? pairing.urls[0]!;
  const all = useSettingsStore.getState().settings.libraryPeers ?? [];
  const known = all.find((p) => p.id === id);
  const others = all.filter((p) => p.id !== id);
  const peer: LibraryPeer =
    (options.automatic || options.existing) && known
      ? // Not a code typed in: what is known about the device stays as it was.
        // Choosing it by hand is a decision to trust it.
        { ...known, urls: pairing.urls, ...(options.existing ? { approved: true } : {}) }
      : {
          id,
          name: pairing.name ?? 'Device',
          urls: pairing.urls,
          username: pairing.username,
          password: pairing.password,
          addedAt: known?.addedAt ?? Date.now(),
          source: 'code',
          lastSyncedAt: known?.lastSyncedAt,
        };
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const next = {
    ...settings,
    libraryPeers: [...others, peer],
    // Entering a device's code again is a decision to have it back.
    libraryForgotten: (settings.libraryForgotten ?? []).filter((f) => f !== id),
  };
  setSettings(next);
  await saveSettings(envConfig, next);
};

/** Remove a device, and keep other devices from bringing it back into this list. */
export const forgetPeer = async (envConfig: EnvConfigType, id: string) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const next = {
    ...settings,
    libraryPeers: (settings.libraryPeers ?? []).filter((p) => p.id !== id),
    libraryForgotten: Array.from(new Set([...(settings.libraryForgotten ?? []), id])).slice(-64),
  };
  setSettings(next);
  await saveSettings(envConfig, next);
};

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
    // Devices of the library this one just left are no part of the new one.
    ...(!relation.same && !relation.fresh ? { libraryPeers: [], libraryForgotten: [] } : {}),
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

const GENERIC_NAME = 'This device';

/** The name other devices list this one by: the person's own, or one that tells devices apart. */
const hostName = (previous: LibraryHostSettings | undefined, deviceId: string): string => {
  if (previous?.name && previous.name !== GENERIC_NAME) return previous.name;
  const alias = getLocalSendAlias();
  if (alias && alias !== GENERIC_NAME) return alias;
  return `Device ${deviceId.slice(0, 4)}`;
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
  const deviceId = previous?.deviceId ?? crypto.randomUUID();
  const host: LibraryHostSettings = {
    deviceId,
    name: hostName(previous, deviceId),
    enabled: true,
    password,
    port: previous?.port || DEFAULT_HOST_PORT,
    allowLan: options.allowLan,
  };
  const status = await startServer(host);
  void keepServing(true);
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
  void keepServing(false);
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
  if ((await getHostStatus()).running) {
    void keepServing(true);
    return;
  }
  await startServer(host);
  void keepServing(true);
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
  void keepServing(false);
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
 * A numeric VPN address. A name is not enough: Tailscale names can be made
 * public, and a password must not follow a name the person never saw.
 */
export const isVpnAddress = (url: string): boolean => {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return !host.endsWith('.ts.net') && isVpnUrl(url);
  } catch {
    return false;
  }
};

/** Let a device that was learned through another sync with this one. */
export const approvePeer = async (envConfig: EnvConfigType, id: string) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const next = {
    ...settings,
    libraryPeers: (settings.libraryPeers ?? []).map((p) =>
      p.id === id ? { ...p, approved: true } : p,
    ),
  };
  setSettings(next);
  await saveSettings(envConfig, next);
};

/**
 * Take on another library's id while this device keeps serving its own copy.
 * The copy becomes one of the new library, and nothing from before is applied
 * (see `ignoreDeletionsBefore`). A no-op for the library this device is in.
 */
const adoptLibrary = async (envConfig: EnvConfigType, libraryId: string) => {
  const current = useSettingsStore.getState().settings;
  if (current.libraryId === libraryId) return;
  const own = current.webdav;
  if (own && isOwnServer(own.serverUrl)) {
    const config = { serverUrl: own.serverUrl, username: own.username, password: own.password };
    // Nothing of the old library stays on the served copy: its deletions would
    // reach devices of the new one, which have no cutoff for them. It is rebuilt
    // from this device's library by the next pass.
    await deleteDirectory(config, '/Readest').catch(() => {});
    await writeServerLibraryId(config, libraryId);
  }
  await forgetServerCopies(envConfig);
  await persistCloudProviderEnabled(envConfig, 'webdav', true, (settings) => ({
    ...settings,
    libraryId,
    libraryPeers: [],
    libraryForgotten: [],
    webdav: { ...settings.webdav, ignoreDeletionsBefore: Date.now() },
  }));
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
  options: { automatic?: boolean; keepHosting?: boolean; existing?: boolean } = {},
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
      const ordered = {
        ...pairing,
        urls: [serverUrl, ...pairing.urls.filter((u) => u !== serverUrl)],
      };
      if (options.keepHosting) {
        // This device keeps its own server and syncs with the other one on the side.
        const theirs = await readServerLibraryId(config).catch(() => null);
        if (!theirs) continue;
        await adoptLibrary(envConfig, theirs);
        await rememberPeer(envConfig, ordered, { existing: options.existing });
        return { success: true, serverUrl };
      }
      await connect(envConfig, serverUrl, pairing, { automatic: options.automatic });
      await rememberPeer(envConfig, ordered, {
        automatic: options.automatic,
        existing: options.existing,
      });
      return { success: true, serverUrl };
    }
    if (result.code === 'AUTH_FAILED') wrongPassword = true;
  }
  return { success: false, reason: wrongPassword ? 'password' : 'unreachable' };
};
