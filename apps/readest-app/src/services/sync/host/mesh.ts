/**
 * Every device syncs with every device it can reach.
 *
 * A pass first runs the device's own connection (see runLibrarySync.ts), then
 * this: for each other device of the same library, find an address that
 * answers, read which devices it knows, put this device's own details there,
 * and run the ordinary sync between this device's library and that device's
 * copy. This device's library is the meeting point, so a change made on one
 * device reaches a third one through any device both can reach: the devices
 * only need to form a connected graph, not all see each other.
 *
 * Passwords go to addresses without anyone looking, so only to addresses the
 * person's own code carried, or to VPN addresses for devices learned through
 * another. Other libraries are never touched. See selfhosted/design/SYNC_SETUP.md.
 */
import { v4 as uuidv4 } from 'uuid';

import type { EnvConfigType } from '@/services/environment';
import type { TranslationFunc } from '@/hooks/useTranslation';
import type { Book } from '@/types/book';
import type { LibraryPeer, SystemSettings } from '@/types/settings';
import type { ProgressHandler } from '@/utils/transfer';
import { isTauriAppPlatform } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import {
  checkConnection,
  ensureDirectory,
  getFile,
  listDirectory,
  putFile,
  WebDAVRequestError,
  type WebDAVConfig,
} from '@/services/sync/providers/webdav/client';
import { createWebDAVProvider } from '@/services/sync/providers/webdav/WebDAVProvider';
import { createAppLocalStore } from '@/services/sync/file/appLocalStore';
import { FileSyncEngine, type SyncLibraryResult } from '@/services/sync/file/engine';
import { FileSyncError, type FileSyncProvider } from '@/services/sync/file/provider';
import { recordLibraryPass, recordLibraryPassFailure } from '@/services/sync/file/runLibrarySync';
import { readServerLibraryId } from './libraryIdentity';
import { getHostStatus, isPeerUrl, isVpnAddress, isVpnUrl, reachableUrls } from './libraryHost';
import {
  MESH_DIR,
  MESH_MAX_PEERS,
  meshEntryPath,
  mergeMeshEntries,
  parseMeshEntry,
  sameEntryContent,
  serializeMeshEntry,
  type MeshEntry,
} from './meshEntry';

const ENTRY_FILE = /^([A-Za-z0-9-]{8,64})\.json$/;
const MAX_ENTRY_FILES = 32;

/** The devices to sync with in this pass, besides the one the connection already uses. */
export const meshPeers = (settings: SystemSettings): LibraryPeer[] => {
  const selfId = settings.libraryHost?.deviceId;
  const forgotten = settings.libraryForgotten ?? [];
  return (settings.libraryPeers ?? []).filter(
    (peer) =>
      peer.id !== selfId &&
      !forgotten.includes(peer.id) &&
      // Nothing is sent to a device found through another until the user allows it.
      (peer.source !== 'gossip' || peer.approved === true) &&
      !isPeerUrl(peer, settings.webdav?.serverUrl),
  );
};

/** Addresses of a device that this app may use without anyone looking. */
export const meshUrls = (peer: LibraryPeer): string[] =>
  peer.source === 'gossip' ? peer.urls.filter(isVpnAddress) : peer.urls;

const configOf = (peer: LibraryPeer, serverUrl: string): WebDAVConfig => ({
  serverUrl,
  username: peer.username,
  password: peer.password,
});

/** This device's own entry, or `null` when it is not serving. */
export const selfEntry = async (settings: SystemSettings): Promise<MeshEntry | null> => {
  const host = settings.libraryHost;
  if (!host?.enabled || !host.deviceId || !isTauriAppPlatform()) return null;
  const status = await getHostStatus().catch(() => null);
  if (!status?.running) return null;
  const urls = reachableUrls(status, host.allowLan);
  if (!urls.length) return null;
  return {
    id: host.deviceId,
    name: host.name ?? 'This device',
    urls,
    username: 'bookcubby',
    password: host.password,
    updatedAt: 0,
  };
};

/** The devices a server knows about. A server with no list, or an unreadable one, knows none. */
export const readMeshEntries = async (config: WebDAVConfig): Promise<MeshEntry[]> => {
  let names: { name: string; size?: number }[];
  try {
    names = (await listDirectory(config, MESH_DIR))
      .filter(
        (e) =>
          !e.isDirectory && ENTRY_FILE.test(e.name) && (e.size === undefined || e.size <= 4096),
      )
      .slice(0, MAX_ENTRY_FILES);
  } catch (error) {
    // A wrong password is news; a missing folder is just an empty list.
    if (error instanceof WebDAVRequestError && error.code === 'AUTH_FAILED') throw error;
    return [];
  }
  const entries: MeshEntry[] = [];
  for (const { name } of names) {
    try {
      const entry = parseMeshEntry(await getFile(config, `${MESH_DIR}/${name}`));
      // A file speaks only for the device it is named after.
      if (entry && `${entry.id}.json` === name) entries.push(entry);
    } catch {
      // One unreadable file does not hide the others.
    }
  }
  return entries;
};

/** Put this device's details on a server, unless they are already there. */
export const publishSelf = async (
  config: WebDAVConfig,
  entry: MeshEntry,
  existing: MeshEntry[],
  now: number = Date.now(),
): Promise<void> => {
  const current = existing.find((e) => e.id === entry.id);
  if (current && sameEntryContent(current, entry)) return;
  await ensureDirectory(config, ['/Readest', MESH_DIR]);
  await putFile(config, meshEntryPath(entry.id), serializeMeshEntry({ ...entry, updatedAt: now }));
};

const savePeers = async (
  envConfig: EnvConfigType,
  change: (peers: LibraryPeer[], settings: SystemSettings) => LibraryPeer[],
) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const before = settings.libraryPeers ?? [];
  const after = change(before, settings);
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  const next = { ...settings, libraryPeers: after };
  setSettings(next);
  await saveSettings(envConfig, next);
};

/** Read what `config`'s server knows, and tell it about this device. */
const exchange = async (
  envConfig: EnvConfigType,
  config: WebDAVConfig,
  sourceId: string | null,
  self: MeshEntry | null,
  libraryId: string,
): Promise<void> => {
  const entries = await readMeshEntries(config);
  // This device's own password is written only where it is not exposed: on this
  // device, over a VPN, or on a network the person allowed for hosting.
  const lan = useSettingsStore.getState().settings.libraryHost?.allowLan;
  if (self && (isOwnPrimary(config.serverUrl) || isVpnUrl(config.serverUrl) || lan)) {
    await publishSelf(config, self, entries).catch(() => {});
  }
  if (!entries.length) return;
  await savePeers(envConfig, (peers, settings) =>
    // Not into a list that has since become another library's.
    settings.libraryId !== libraryId
      ? peers
      : mergeMeshEntries(peers, entries, {
          sourceId,
          selfId: settings.libraryHost?.deviceId,
          forgotten: settings.libraryForgotten ?? [],
          isVpn: isVpnAddress,
          now: Date.now(),
        }),
  );
};

type Reach =
  | { ok: true; config: WebDAVConfig }
  | { ok: false; reason: 'password' | 'unreachable' | 'other-library' };

/** The first address that answers with this library. */
export const reachPeer = async (peer: LibraryPeer, libraryId: string): Promise<Reach> => {
  let reason: 'password' | 'unreachable' | 'other-library' = 'unreachable';
  for (const serverUrl of meshUrls(peer)) {
    const config = configOf(peer, serverUrl);
    const result = await checkConnection(config, '/');
    if (!result.success) {
      if (result.code === 'AUTH_FAILED') reason = 'password';
      continue;
    }
    const theirs = await readServerLibraryId(config).catch(() => null);
    // A server with another library, or none yet, is never adopted silently.
    if (theirs !== libraryId) {
      reason = 'other-library';
      continue;
    }
    return { ok: true, config };
  }
  return { ok: false, reason };
};

const describe = (reason: 'password' | 'unreachable' | 'other-library' | 'failed'): string =>
  ({
    password: 'password',
    unreachable: 'unreachable',
    'other-library': 'other-library',
    failed: 'failed',
  })[reason];

const providers = new Map<string, FileSyncProvider>();

/**
 * A device that does not answer is left alone for longer each time, so a switched
 * off device does not hold up every pass. Looking again by hand clears this.
 */
const backoff = new Map<string, number>();
const failures = new Map<string, number>();
const noteFailure = (id: string) => {
  const n = (failures.get(id) ?? 0) + 1;
  failures.set(id, n);
  backoff.set(id, Date.now() + Math.min(15 * 60_000, 2 ** n * 30_000));
};
export const resetMeshBackoff = () => {
  backoff.clear();
  failures.clear();
};
let manual = false;

const providerFor = (peer: LibraryPeer, config: WebDAVConfig): FileSyncProvider => {
  const key = `${peer.id}|${config.serverUrl}|${config.password}`;
  let provider = providers.get(key);
  if (!provider) {
    for (const stale of providers.keys())
      if (stale.startsWith(`${peer.id}|`)) providers.delete(stale);
    provider = createWebDAVProvider(
      {
        enabled: true,
        serverUrl: config.serverUrl,
        username: config.username,
        password: config.password,
        rootPath: '/',
      },
      { conditionalWrites: true },
    );
    providers.set(key, provider);
  }
  return provider;
};

const buildEngine = async (
  envConfig: EnvConfigType,
  peer: LibraryPeer,
  config: WebDAVConfig,
): Promise<FileSyncEngine> => {
  const appService = await envConfig.getAppService();
  const settings = useSettingsStore.getState().settings;
  const store = createAppLocalStore({ appService, settings, envConfig });
  return new FileSyncEngine(providerFor(peer, config), store);
};

const changedSomething = (r: SyncLibraryResult) =>
  (r.booksAdded ?? 0) +
    (r.booksDeleted ?? 0) +
    (r.metadataUpdated ?? 0) +
    (r.configsDownloaded ?? 0) >
  0;

/** Devices that did not answer in the last minute are not asked again for each book. */
const recentlyUnreachable = new Map<string, number>();
const UNREACHABLE_MS = 60_000;

let passRunning = false;

/**
 * Sync with the other devices. Failure is per device: one that is off or has
 * changed its password costs a few seconds and nothing else.
 */
export const runMeshPass = async (
  envConfig: EnvConfigType,
  _: TranslationFunc,
  hooks: { syncPrimaryAgain: () => Promise<unknown>; manual?: boolean },
): Promise<SyncLibraryResult[]> => {
  manual = !!hooks.manual;
  const start = useSettingsStore.getState().settings;
  if (!isTauriAppPlatform() || passRunning) return [];
  if (!start.libraryId || !start.webdav?.enabled || !start.webdav.serverUrl) return [];
  passRunning = true;
  const results: SyncLibraryResult[] = [];
  try {
    const libraryId = start.libraryId;
    const self = await selfEntry(start);
    const primary: WebDAVConfig = {
      serverUrl: start.webdav.serverUrl,
      username: start.webdav.username,
      password: start.webdav.password,
    };
    // What the device in use already knows: other devices may have joined it.
    const primaryPeer = (start.libraryPeers ?? []).find((p) => isPeerUrl(p, primary.serverUrl));
    // Only a device of this app: another WebDAV server is not told anything about
    // this device, and its folders are not read.
    if (isOwnPrimary(primary.serverUrl) || primaryPeer) {
      await exchange(envConfig, primary, primaryPeer?.id ?? null, self, libraryId).catch(() => {});
    }

    if (!useLibraryStore.getState().libraryLoaded) return results;
    let changed = false;
    // Devices learned along the way are synced with in the same pass.
    const done = new Set<string>();
    const nextPeers = () =>
      meshPeers(useSettingsStore.getState().settings).filter((p) => !done.has(p.id));
    for (
      let peers = nextPeers();
      peers.length > 0 && done.size < MESH_MAX_PEERS;
      peers = nextPeers()
    ) {
      for (const peer of peers) {
        done.add(peer.id);
        // Joined another library while this pass ran: nothing more is sent to the old one's devices.
        if (useSettingsStore.getState().settings.libraryId !== libraryId) return results;
        if (!manual && (backoff.get(peer.id) ?? 0) > Date.now()) continue;
        const outcome: Partial<LibraryPeer> = {};
        try {
          const reach = await reachPeer(peer, libraryId);
          if (!reach.ok) {
            outcome.lastError = describe(reach.reason);
            // A device that is off, or has another library, is not asked again at once.
            noteFailure(peer.id);
          } else {
            backoff.delete(peer.id);
            failures.delete(peer.id);
            await exchange(envConfig, reach.config, peer.id, self, libraryId).catch(() => {});
            const engine = await buildEngine(envConfig, peer, reach.config);
            const now = useSettingsStore.getState().settings;
            const options = {
              strategy: 'silent' as const,
              syncBooks: now.webdav?.syncBooks ?? true,
              fullSync: false,
              concurrency: 3,
              deviceId: now.webdav?.deviceId ?? uuidv4(),
              ignoreDeletionsBefore: now.webdav?.ignoreDeletionsBefore,
            };
            let result = await engine.syncLibrary(useLibraryStore.getState().library, options);
            // Somebody else wrote the index while this device was working on it.
            if (result.indexConflict) {
              result = await engine.syncLibrary(useLibraryStore.getState().library, options);
            }
            recordLibraryPass('webdav', result);
            results.push(result);
            changed = changed || changedSomething(result);
            if (result.failures || result.indexPushFailed) outcome.lastError = describe('failed');
            else {
              outcome.lastError = undefined;
              outcome.lastSyncedAt = Date.now();
            }
          }
        } catch (e) {
          const auth = e instanceof FileSyncError && e.code === 'AUTH_FAILED';
          outcome.lastError = describe(auth ? 'password' : 'failed');
          recordLibraryPassFailure('webdav', outcome.lastError);
          console.warn(
            '[mesh] sync with a device failed',
            peer.name,
            e instanceof FileSyncError ? e.code : '',
          );
        }
        await savePeers(envConfig, (all) =>
          all.map((p) => (p.id === peer.id ? { ...p, ...outcome } : p)),
        );
      }
    }
    // This device's own served copy has not seen what the others just taught
    // this device: bring it up to date so the devices that sync with it do too.
    if (changed && isOwnPrimary(primary.serverUrl)) await hooks.syncPrimaryAgain();
  } finally {
    passRunning = false;
  }
  return results;
};

const isOwnPrimary = (serverUrl: string) => /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(serverUrl);

/**
 * Fetch a book's file from whichever other device holds it. Used when the
 * device in use does not, so any device can be the one that has the file.
 */
export const downloadBookFromPeers = async (
  envConfig: EnvConfigType,
  book: Book,
  onProgress?: ProgressHandler,
): Promise<boolean> => {
  const settings = useSettingsStore.getState().settings;
  if (!isTauriAppPlatform() || !settings.libraryId || !settings.webdav?.enabled) return false;
  for (const peer of meshPeers(settings)) {
    const asked = recentlyUnreachable.get(peer.id);
    if (asked && Date.now() - asked < UNREACHABLE_MS) continue;
    try {
      const reach = await reachPeer(peer, settings.libraryId);
      if (!reach.ok) {
        recentlyUnreachable.set(peer.id, Date.now());
        continue;
      }
      const engine = await buildEngine(envConfig, peer, reach.config);
      if (await engine.downloadBookFile(book, onProgress)) return true;
    } catch (e) {
      console.warn(
        '[mesh] book download from a device failed',
        peer.name,
        e instanceof FileSyncError ? e.code : '',
      );
    }
  }
  return false;
};

/** For tests. */
export const resetMesh = () => {
  providers.clear();
  backoff.clear();
  failures.clear();
  recentlyUnreachable.clear();
  passRunning = false;
};
