/**
 * "Use this device as the server" and "join another device".
 *
 * Both end as an ordinary WebDAV connection, so the sync engine is unchanged:
 * the host connects to its own server on 127.0.0.1, other devices to the
 * host's address. See selfhosted/design/SYNC_SETUP.md.
 */
import { invoke } from '@tauri-apps/api/core';

import type { EnvConfigType } from '@/services/environment';
import type { LibraryHostSettings, SystemSettings } from '@/types/settings';
import { persistCloudProviderEnabled } from '@/services/sync/cloudSyncActivation';
import { checkConnection } from '@/services/sync/providers/webdav/client';
import {
  buildWebDAVConnectSettings,
  isSameWebDAVLibrary,
} from '@/services/sync/providers/webdav/connectSettings';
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
  return encodePairingCode({ urls, username: HOST_USERNAME, password: host.password });
};

const saveHostSettings = async (envConfig: EnvConfigType, libraryHost: LibraryHostSettings) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const next = { ...settings, libraryHost };
  setSettings(next);
  await saveSettings(envConfig, next);
};

const connect = async (
  envConfig: EnvConfigType,
  serverUrl: string,
  pairing: Omit<Pairing, 'urls'>,
) => {
  const previous = useSettingsStore.getState().settings.webdav;
  const next = { serverUrl, username: pairing.username, rootPath: '/' };
  // Before the new connection can sync anything.
  if (!isSameWebDAVLibrary(previous, next)) await forgetServerCopies(envConfig);
  await persistCloudProviderEnabled(envConfig, 'webdav', true, (settings) => ({
    ...settings,
    webdav: {
      ...buildWebDAVConnectSettings(settings.webdav, {
        serverUrl,
        username: pairing.username,
        password: pairing.password,
        rootPath: '/',
      }),
      // Pairing is for sharing books, whatever an earlier connection chose.
      syncBooks: true,
      strategy: 'silent' as const,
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
    enabled: true,
    password,
    port: previous?.port || DEFAULT_HOST_PORT,
    allowLan: options.allowLan,
  };
  const status = await startServer(host);
  await saveHostSettings(envConfig, host);
  await connect(envConfig, localUrl(host.port), { username: HOST_USERNAME, password });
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

/** Connect to the first of the code's addresses that answers. */
export const joinDevice = async (
  envConfig: EnvConfigType,
  pairing: Pairing,
): Promise<JoinResult> => {
  let wrongPassword = false;
  for (const serverUrl of pairing.urls) {
    const result = await checkConnection(
      { serverUrl, username: pairing.username, password: pairing.password },
      '/',
    );
    if (result.success) {
      await connect(envConfig, serverUrl, pairing);
      return { success: true, serverUrl };
    }
    if (result.code === 'AUTH_FAILED') wrongPassword = true;
  }
  return { success: false, reason: wrongPassword ? 'password' : 'unreachable' };
};
