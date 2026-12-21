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
 * While serving, keep the app alive for the other devices: always on Android,
 * and on a computer when the person has switched `keepSharing` on.
 */
export const keepServing = async (
  enabled: boolean,
  keep: boolean | undefined = useSettingsStore.getState().settings.keepSharing,
): Promise<void> => {
  const stay = enabled && !!keep;
  // Two independent helpers, so one failing does not stop the other.
  const attempts: [string, Record<string, unknown>][] = [
    ['plugin:native-bridge|set_library_host_service', { payload: { enabled } }],
    // On a computer, closing the window then only hides it. Android decides by itself.
    ['set_background_hosting', { enabled: isAndroidDevice() ? enabled : stay }],
  ];
  for (const [command, args] of attempts) {
    try {
      await invoke(command, args);
    } catch (error) {
      console.warn('library host: background helper failed', command, error);
    }
  }
  await startAtLogin(stay);
};

const isAndroidDevice = () => /android/i.test(navigator.userAgent);

/** Start the app at sign-in, or stop doing so. Does nothing where it cannot. */
const startAtLogin = async (enabled: boolean): Promise<void> => {
  if (/android|iphone|ipad/i.test(navigator.userAgent)) return;
  try {
    const autostart = await import('@tauri-apps/plugin-autostart');
    await (enabled ? autostart.enable() : autostart.disable());
  } catch (error) {
    // Switching off something that was never on is an error to the system.
    if (enabled) console.warn('library host: could not start at sign-in', error);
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
export const restoreHosting = async (
  settings: SystemSettings,
  store?: { saveSettings: (settings: SystemSettings) => Promise<void> },
): Promise<void> => {
  const host = settings.libraryHost;
  if (!host?.enabled) return;
  // A device still carrying the old generic name gets one that tells devices apart.
  if (store && host.deviceId && host.name === GENERIC_NAME) {
    const next = { ...settings, libraryHost: { ...host, name: hostName(host, host.deviceId) } };
    await store.saveSettings(next).catch(() => {});
    useSettingsStore.getState().setSettings(next);
  }
  // Another window of this app may already be serving.
  if ((await getHostStatus()).running) {
    void keepServing(true, settings.keepSharing);
    return;
  }
  await startServer(host);
  void keepServing(true, settings.keepSharing);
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

/** An address on a private network (home Wi-Fi), never a public one. */
export const isLocalAddress = (url: string): boolean => {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    // A name or a link-local address can be claimed by anyone on a network: not trusted.
    if (/^f[cd][0-9a-f]{2}:/.test(host) && !host.startsWith('fd7a:115c:a1e0:')) return true;
    const o = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
    if (!o || o.some((n) => n > 255)) return false;
    return (
      o[0] === 10 || (o[0] === 192 && o[1] === 168) || (o[0] === 172 && o[1]! >= 16 && o[1]! <= 31)
    );
  } catch {
    return false;
  }
};

/** `192.168.1.` for `http://192.168.1.7:47321`, and `null` for anything that is not a dotted address. */
export const lanPrefix = (url: string): string | null => {
  try {
    const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(new URL(url).hostname);
    return m ? `${m[1]}.` : null;
  } catch {
    return null;
  }
};

/** The home networks this device is on right now that a device's announced addresses are also on. */
export const sharedLanPrefixes = (
  peerLanUrls: string[] | undefined,
  ownAddresses: { ip: string; kind: string }[],
): string[] => {
  const mine = new Set(
    ownAddresses
      .filter((a) => a.kind === 'lan')
      .map((a) => lanPrefix(`http://${a.ip}`))
      .filter((p): p is string => !!p),
  );
  const shared = new Set<string>();
  for (const url of peerLanUrls ?? []) {
    const prefix = lanPrefix(url);
    if (prefix && mine.has(prefix)) shared.add(prefix);
  }
  return [...shared];
};

/** Turn Wi-Fi use on or off for a device the person already allowed. */
export const setPeerLanTrust = async (
  envConfig: EnvConfigType,
  id: string,
  trust: boolean,
  lanPrefixes: string[] = [],
) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const next = {
    ...settings,
    libraryPeers: (settings.libraryPeers ?? []).map((p) =>
      p.id === id
        ? {
            ...p,
            trustLan: trust && lanPrefixes.length > 0,
            lanPrefixes: trust && lanPrefixes.length > 0 ? lanPrefixes : undefined,
          }
        : p,
    ),
  };
  setSettings(next);
  await saveSettings(envConfig, next);
};

/** Let a device that was learned through another sync with this one. */
export const approvePeer = async (
  envConfig: EnvConfigType,
  id: string,
  options: { trustLan?: boolean; lanPrefixes?: string[] } = {},
) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const next = {
    ...settings,
    libraryPeers: (settings.libraryPeers ?? []).map((p) =>
      p.id === id
        ? {
            ...p,
            approved: true,
            // Trusted only on the networks the person was on when they chose it.
            trustLan: !!options.trustLan && (options.lanPrefixes?.length ?? 0) > 0,
            lanPrefixes: options.trustLan ? options.lanPrefixes : undefined,
          }
        : p,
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
