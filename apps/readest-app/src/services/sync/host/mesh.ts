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
import { getLocalBookFilename } from '@/utils/book';
import { readServerLibraryId } from './libraryIdentity';
import { processInbox } from './sendToDevice';
import {
  isStatsFile,
  ownDays,
  parseStats,
  rememberPeerReading,
  sameDays,
  serializeStats,
  statsFileOwner,
  statsPath,
  type StatsEntry,
} from './statsShare';
import { offloadBooks } from './storageRules';
import { syncVocabulary } from './vocabShare';
import {
  getHostStatus,
  isLocalAddress,
  lanPrefix,
  isPeerUrl,
  isVpnAddress,
  isVpnUrl,
  reachableUrls,
} from './libraryHost';
import {
  MESH_DIR,
  MESH_MAX_PEERS,
  MESH_REFRESH_MS,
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

/** This device's own network addresses, to tell a copy of its own library from another device's. */
let ownAddresses = new Set<string>();
export const isOwnAddress = (url: string): boolean => {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '127.0.0.1' || ownAddresses.has(host);
  } catch {
    return false;
  }
};

/** The home networks this device is on right now, refreshed at the start of each pass. */
let currentLanPrefixes = new Set<string>();
export const setCurrentLanPrefixes = (prefixes: string[]) => {
  currentLanPrefixes = new Set(prefixes);
};
export const refreshLanPrefixes = async () => {
  const status = await getHostStatus().catch(() => null);
  ownAddresses = new Set((status?.addresses ?? []).map((a) => a.ip));
  setCurrentLanPrefixes(
    (status?.addresses ?? [])
      .filter((a) => a.kind === 'lan')
      .map((a) => lanPrefix(`http://${a.ip}`))
      .filter((p): p is string => !!p),
  );
};

/** Addresses of a device that this app may use without anyone looking. */
export const meshUrls = (peer: LibraryPeer): string[] =>
  peer.source === 'gossip'
    ? [
        ...peer.urls.filter(isVpnAddress),
        // Only for a device the person chose to also reach on a home network, and
        // only while this device is on that network.
        ...(peer.trustLan
          ? (peer.lanUrls ?? []).filter((u) => {
              const prefix = lanPrefix(u);
              return (
                isLocalAddress(u) &&
                !!prefix &&
                (peer.lanPrefixes ?? []).includes(prefix) &&
                currentLanPrefixes.has(prefix)
              );
            })
          : []),
      ]
    : peer.urls;

const configOf = (peer: LibraryPeer, serverUrl: string): WebDAVConfig => ({
  serverUrl,
  username: peer.username,
  password: peer.password,
});

/** How many books have a file on this device and how much room they take. */
export interface Inventory {
  held: number;
  bytes: number;
}

let inventoryCache: { key: string; value: Inventory } | null = null;
const INVENTORY_BOOK_CAP = 5000;

/**
 * Counted from the library and the files themselves, and only again when the set
 * of downloaded books changes, so a pass over a large library does not stat every file.
 */
/** This device's reading days as a shareable file, or `null` when there are none to share. */
const ownStatsEntry = async (
  envConfig: EnvConfigType,
  settings: SystemSettings,
): Promise<StatsEntry | null> => {
  const id = settings.libraryHost?.deviceId;
  if (!id) return null;
  try {
    const days = await ownDays(envConfig);
    if (!Object.keys(days).length) return null;
    return { id, at: Date.now(), days };
  } catch {
    return null;
  }
};

export const heldInventory = async (envConfig: EnvConfigType): Promise<Inventory> => {
  const library = useLibraryStore.getState().library;
  const held = library.filter((b) => !b.deletedAt && !!b.downloadedAt).slice(0, INVENTORY_BOOK_CAP);
  const key = `${held.length}:${held.reduce((latest, b) => Math.max(latest, b.downloadedAt ?? 0), 0)}`;
  if (inventoryCache?.key === key) return inventoryCache.value;
  const appService = await envConfig.getAppService();
  let bytes = 0;
  for (const book of held) {
    try {
      bytes += (await appService.stats(getLocalBookFilename(book), 'Books')).size;
    } catch {
      // A book whose file cannot be read is not counted.
    }
  }
  inventoryCache = { key, value: { held: held.length, bytes } };
  return inventoryCache.value;
};

/** This device's own entry, or `null` when it is not serving. */
export const selfEntry = async (
  settings: SystemSettings,
  inventory?: Inventory,
): Promise<MeshEntry | null> => {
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
    held: inventory?.held,
    bytes: inventory?.bytes,
  };
};

/** What a server's `Readest/mesh/` folder holds: device entries and reading-time files. */
export const readMeshDir = async (
  config: WebDAVConfig,
): Promise<{ entries: MeshEntry[]; stats: StatsEntry[] }> => {
  let names: string[];
  try {
    names = (await listDirectory(config, MESH_DIR))
      .filter(
        (e) =>
          !e.isDirectory &&
          (ENTRY_FILE.test(e.name) || isStatsFile(e.name)) &&
          (e.size === undefined || e.size <= (isStatsFile(e.name) ? 32 * 1024 : 4096)),
      )
      .map((e) => e.name);
    // Each kind has its own room, so many reading files cannot hide a device.
    names = [
      ...names.filter((n) => !isStatsFile(n)).slice(0, MAX_ENTRY_FILES),
      ...names.filter((n) => isStatsFile(n)).slice(0, MAX_ENTRY_FILES),
    ];
  } catch (error) {
    // A wrong password is news; a missing folder is just an empty list.
    if (error instanceof WebDAVRequestError && error.code === 'AUTH_FAILED') throw error;
    return { entries: [], stats: [] };
  }
  const entries: MeshEntry[] = [];
  const stats: StatsEntry[] = [];
  for (const name of names) {
    try {
      const text = await getFile(config, `${MESH_DIR}/${name}`);
      if (isStatsFile(name)) {
        const entry = parseStats(text);
        // A file speaks only for the device it is named after.
        if (entry && entry.id === statsFileOwner(name)) stats.push(entry);
      } else {
        const entry = parseMeshEntry(text);
        if (entry && `${entry.id}.json` === name) entries.push(entry);
      }
    } catch {
      // One unreadable file does not hide the others.
    }
  }
  return { entries, stats };
};

/** The devices a server knows about. A server with no list, or an unreadable one, knows none. */
export const readMeshEntries = async (config: WebDAVConfig): Promise<MeshEntry[]> =>
  (await readMeshDir(config)).entries;

/** Put this device's details on a server, unless they are already there. */
export const publishSelf = async (
  config: WebDAVConfig,
  entry: MeshEntry,
  existing: MeshEntry[],
  now: number = Date.now(),
): Promise<void> => {
  const current = existing.find((e) => e.id === entry.id);
  if (current && sameEntryContent(current, entry) && now - current.updatedAt < MESH_REFRESH_MS)
    return;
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
  ownStats: StatsEntry | null = null,
): Promise<void> => {
  const { entries, stats } = await readMeshDir(config);
  // This device's own password is written only where it is not exposed: on this
  // device, over a VPN, or on a network the person allowed for hosting.
  const lan = useSettingsStore.getState().settings.libraryHost?.allowLan;
  if (self && (isOwnPrimary(config.serverUrl) || isVpnUrl(config.serverUrl) || lan)) {
    await publishSelf(config, self, entries).catch(() => {});
  }
  // Reading time: put this device's days there, and take the other devices' days.
  if (ownStats) {
    const there = stats.find((s) => s.id === ownStats.id);
    if (!there || !sameDays(there.days, ownStats.days)) {
      try {
        await ensureDirectory(config, ['/Readest', MESH_DIR]);
        await putFile(config, statsPath(ownStats.id), serializeStats(ownStats));
      } catch {
        // Reading time is a nicety; the sync goes on without it.
      }
    }
  }
  if (stats.length) {
    const current = useSettingsStore.getState().settings;
    const allowed = new Set(
      (current.libraryPeers ?? [])
        .filter(
          (p) =>
            p.id !== current.libraryHost?.deviceId &&
            !(current.libraryForgotten ?? []).includes(p.id) &&
            (p.source !== 'gossip' || p.approved === true),
        )
        .map((p) => p.id),
    );
    await rememberPeerReading(envConfig, stats, allowed).catch(() => {});
  }
  // The word list: merged with this device's, and written back where it differs.
  await syncVocabulary(config).catch((e) =>
    console.warn('[mesh] word list not shared', e instanceof Error ? e.message : ''),
  );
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
          isLocal: isLocalAddress,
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

export const buildEngine = async (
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

/**
 * Engines for the other devices that answer right now, for syncing one book's
 * progress and notes when it is opened, so a position read on another device is
 * found without waiting for the next library pass.
 */
export const meshBookEngines = async (
  envConfig: EnvConfigType,
): Promise<{ peer: LibraryPeer; engine: FileSyncEngine }[]> => {
  const settings = useSettingsStore.getState().settings;
  if (!isTauriAppPlatform() || !settings.libraryId || !settings.webdav?.enabled) return [];
  await refreshLanPrefixes();
  const libraryId = settings.libraryId;
  // All devices asked at once, and none waited for long: opening a book must not
  // stall on a device that is off.
  const asked = meshPeers(settings)
    .filter((peer) => (backoff.get(peer.id) ?? 0) <= Date.now())
    .map(async (peer) => {
      try {
        const reach = await reachPeer(peer, libraryId);
        if (!reach.ok) {
          noteFailure(peer.id);
          return null;
        }
        return { peer, engine: await buildEngine(envConfig, peer, reach.config) };
      } catch {
        noteFailure(peer.id);
        return null;
      }
    });
  const deadline = new Promise<null>((resolve) =>
    setTimeout(() => resolve(null), BOOK_OPEN_WAIT_MS),
  );
  const found: { peer: LibraryPeer; engine: FileSyncEngine }[] = [];
  for (const one of asked) {
    const result = await Promise.race([one, deadline]);
    if (result) found.push(result);
  }
  return found;
};

const BOOK_OPEN_WAIT_MS = 6000;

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
    await refreshLanPrefixes();
    const self = await selfEntry(start, await heldInventory(envConfig).catch(() => undefined));
    const ownStats = await ownStatsEntry(envConfig, start);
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
      await exchange(envConfig, primary, primaryPeer?.id ?? null, self, libraryId, ownStats).catch(
        () => {},
      );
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
            await exchange(envConfig, reach.config, peer.id, self, libraryId, ownStats).catch(
              () => {},
            );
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
    await processInbox(envConfig).catch((e) => console.warn('[mesh] inbox failed', e));
    await freeSpace(envConfig).catch((e) => console.warn('[mesh] freeing space failed', e));

    // This device's own served copy has not seen what the others just taught
    // this device: bring it up to date so the devices that sync with it do too.
    if (changed && isOwnPrimary(primary.serverUrl)) await hooks.syncPrimaryAgain();
  } finally {
    passRunning = false;
  }
  return results;
};

/** Apply the person's storage rules, if they set any, never to a book that is open. */
const freeSpace = async (envConfig: EnvConfigType) => {
  if (!useSettingsStore.getState().settings.storageRules?.enabled) return;
  const { useReaderStore } = await import('@/store/readerStore');
  // Asked again before each book is freed: one may be opened while this runs.
  const open = () => new Set(useReaderStore.getState().bookKeys.map((key) => key.split('-')[0]!));
  await offloadBooks(envConfig, open);
};

export const isOwnPrimary = (serverUrl: string) => /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(serverUrl);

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
  await refreshLanPrefixes();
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
  inventoryCache = null;
  backoff.clear();
  failures.clear();
  recentlyUnreachable.clear();
  passRunning = false;
};
