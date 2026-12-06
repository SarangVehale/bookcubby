import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { LibraryPeer } from '@/types/settings';

let settings: Record<string, unknown> = {};
const saveSettings = vi.fn(async () => {});
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: {
    getState: () => ({
      settings,
      setSettings: (next: Record<string, unknown>) => {
        settings = next;
      },
      saveSettings,
    }),
  },
}));
let libraryRows: Record<string, unknown>[] = [];
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: { getState: () => ({ library: libraryRows, libraryLoaded: true }) },
}));
vi.mock('@/services/environment', () => ({ isTauriAppPlatform: () => true }));

const checkConnection = vi.fn();
const listDirectory = vi.fn();
const getFile = vi.fn();
const putFile = vi.fn();
vi.mock('@/services/sync/providers/webdav/client', () => ({
  checkConnection: (...a: unknown[]) => checkConnection(...a),
  listDirectory: (...a: unknown[]) => listDirectory(...a),
  getFile: (...a: unknown[]) => getFile(...a),
  putFile: (...a: unknown[]) => putFile(...a),
  ensureDirectory: vi.fn(async () => {}),
  WebDAVRequestError: class extends Error {
    code?: string;
  },
}));
vi.mock('@/services/sync/providers/webdav/WebDAVProvider', () => ({
  createWebDAVProvider: () => ({}),
}));
vi.mock('@/services/sync/file/appLocalStore', () => ({ createAppLocalStore: () => ({}) }));
const syncLibrary = vi.fn();
vi.mock('@/services/sync/file/engine', () => ({
  FileSyncEngine: class {
    syncLibrary = (...a: unknown[]) => syncLibrary(...a);
    downloadBookFile = vi.fn(async () => true);
  },
}));
vi.mock('@/services/sync/file/runLibrarySync', () => ({
  recordLibraryPass: vi.fn(),
  recordLibraryPassFailure: vi.fn(),
}));
const readServerLibraryId = vi.fn();
vi.mock('@/services/sync/host/libraryIdentity', () => ({
  readServerLibraryId: (...a: unknown[]) => readServerLibraryId(...a),
}));
vi.mock('@/services/sync/host/libraryHost', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/host/libraryHost')>()),
  getHostStatus: async () => ({
    running: true,
    port: 47321,
    addresses: [{ ip: '100.64.0.1', kind: 'vpn' }],
  }),
}));

const mesh = await import('@/services/sync/host/mesh');

const peer = (id: string, urls: string[], over: Partial<LibraryPeer> = {}): LibraryPeer => ({
  id,
  name: id,
  urls,
  username: 'bookcubby',
  password: `password-${id}`,
  addedAt: 1,
  source: 'code',
  ...over,
});
const result = (over = {}) => ({
  booksSynced: 0,
  booksAdded: 0,
  booksDeleted: 0,
  metadataUpdated: 0,
  configsDownloaded: 0,
  failures: 0,
  failedBooks: [],
  indexPushFailed: false,
  ...over,
});
const env = { getAppService: async () => ({}) } as never;
const tr = ((s: string) => s) as never;

beforeEach(() => {
  mesh.resetMesh();
  vi.clearAllMocks();
  checkConnection.mockResolvedValue({ success: true });
  listDirectory.mockResolvedValue([]);
  readServerLibraryId.mockResolvedValue('library-0001');
  syncLibrary.mockResolvedValue(result());
  settings = {
    libraryId: 'library-0001',
    libraryHost: {
      enabled: true,
      deviceId: 'device-a-0001',
      name: 'Phone',
      password: 'host-password',
      port: 47321,
      allowLan: false,
    },
    webdav: {
      enabled: true,
      serverUrl: 'http://127.0.0.1:47321',
      username: 'bookcubby',
      password: 'host-password',
      deviceId: 'w',
    },
    libraryPeers: [
      peer('device-b-0002', ['http://100.64.0.2:47321']),
      peer('device-c-0003', ['http://100.64.0.3:47321']),
    ],
  };
});

describe('which devices a pass syncs with', () => {
  test('all of them except this one, forgotten ones and the one already in use', () => {
    settings = {
      ...settings,
      libraryHost: { deviceId: 'device-a-0001' },
      webdav: { enabled: true, serverUrl: 'http://100.64.0.2:47321' },
      libraryForgotten: ['device-d-0004'],
      libraryPeers: [
        peer('device-a-0001', ['http://100.64.0.1:47321']),
        peer('device-b-0002', ['http://100.64.0.2:47321']),
        peer('device-c-0003', ['http://100.64.0.3:47321']),
        peer('device-d-0004', ['http://100.64.0.4:47321']),
      ],
    };
    expect(mesh.meshPeers(settings as never).map((p) => p.id)).toEqual(['device-c-0003']);
  });

  test('Wi-Fi addresses of a found device are used only when trusted, and only on the network it was trusted on', () => {
    const found = peer('device-c-0003', ['http://100.64.0.3:47321'], {
      source: 'gossip',
      approved: true,
      lanUrls: ['http://192.168.1.3:47321', 'http://203.0.113.9:47321', 'http://10.0.0.3:47321'],
    });
    const vpn = ['http://100.64.0.3:47321'];
    mesh.setCurrentLanPrefixes(['192.168.1.']);
    // Not trusted: never.
    expect(mesh.meshUrls(found)).toEqual(vpn);
    // Trusted on the home network, and this device is on it.
    const trusted = { ...found, trustLan: true, lanPrefixes: ['192.168.1.'] };
    expect(mesh.meshUrls(trusted)).toEqual([...vpn, 'http://192.168.1.3:47321']);
    // Trusted, but this device is on another network now (a café).
    mesh.setCurrentLanPrefixes(['192.168.0.']);
    expect(mesh.meshUrls(trusted)).toEqual(vpn);
    // On a network it was never trusted on, and with no network known at all.
    mesh.setCurrentLanPrefixes(['10.0.0.']);
    expect(mesh.meshUrls(trusted)).toEqual(vpn);
    mesh.setCurrentLanPrefixes([]);
    expect(mesh.meshUrls(trusted)).toEqual(vpn);
  });

  test('a device learned from another is only reached over numeric VPN addresses', () => {
    const learned = peer(
      'device-c-0003',
      [
        'http://192.168.1.3:47321',
        'http://funnel.tail1234.ts.net:47321',
        'http://100.64.0.3:47321',
      ],
      { source: 'gossip', approved: true },
    );
    expect(mesh.meshUrls(learned)).toEqual(['http://100.64.0.3:47321']);
    const entered = peer('device-c-0003', ['http://192.168.1.3:47321', 'http://100.64.0.3:47321']);
    expect(mesh.meshUrls(entered)).toEqual(['http://192.168.1.3:47321', 'http://100.64.0.3:47321']);
  });
});

describe('reaching a device', () => {
  test('never sends a password to a Wi-Fi address of a device learned from another', async () => {
    const learned = peer('device-c-0003', ['http://192.168.1.3:47321'], { source: 'gossip' });
    const reach = await mesh.reachPeer(learned, 'library-0001');
    expect(reach.ok).toBe(false);
    expect(checkConnection).not.toHaveBeenCalled();
  });

  test.each([
    ['another library', 'library-9999'],
    ['no library yet', null],
  ])('refuses a device with %s', async (_name, theirs) => {
    readServerLibraryId.mockResolvedValue(theirs);
    const reach = await mesh.reachPeer(
      peer('device-b-0002', ['http://100.64.0.2:47321']),
      'library-0001',
    );
    expect(reach).toEqual({ ok: false, reason: 'other-library' });
  });

  test('says when the password no longer works', async () => {
    checkConnection.mockResolvedValue({ success: false, code: 'AUTH_FAILED' });
    const reach = await mesh.reachPeer(
      peer('device-b-0002', ['http://100.64.0.2:47321']),
      'library-0001',
    );
    expect(reach).toEqual({ ok: false, reason: 'password' });
  });

  test('tries the next address when the first does not answer', async () => {
    checkConnection
      .mockResolvedValueOnce({ success: false, code: 'NETWORK' })
      .mockResolvedValueOnce({ success: true });
    const reach = await mesh.reachPeer(
      peer('device-b-0002', ['http://192.168.1.2:47321', 'http://100.64.0.2:47321']),
      'library-0001',
    );
    expect(reach.ok && reach.config.serverUrl).toBe('http://100.64.0.2:47321');
  });
});

describe('reading and writing device entries', () => {
  test('only reads files named for a device, and only believes a file about its own device', async () => {
    const good = JSON.stringify({
      v: 1,
      id: 'device-c-0003',
      n: 'C',
      urls: ['http://100.64.0.3:47321'],
      u: 'bookcubby',
      p: 'password-ccc',
      t: 5,
    });
    listDirectory.mockResolvedValue([
      { name: 'device-c-0003.json', isDirectory: false },
      { name: 'device-b-0002.json', isDirectory: false },
      { name: 'notes.txt', isDirectory: false },
      { name: 'sub', isDirectory: true },
    ]);
    getFile.mockResolvedValue(good);
    const entries = await mesh.readMeshEntries({
      serverUrl: 'http://x',
      username: 'u',
      password: 'p',
    });
    // The file named for device B holds C's entry: it is not B's to write.
    expect(entries.map((e) => e.id)).toEqual(['device-c-0003']);
    expect(getFile).toHaveBeenCalledTimes(2);
  });

  test('publishes nothing when the server already has the same details', async () => {
    const self = (await mesh.selfEntry(settings as never))!;
    await mesh.publishSelf(
      { serverUrl: 'http://x', username: 'u', password: 'p' },
      self,
      [{ ...self, updatedAt: 3 }],
      4,
    );
    expect(putFile).not.toHaveBeenCalled();
    await mesh.publishSelf({ serverUrl: 'http://x', username: 'u', password: 'p' }, self, [], 77);
    expect(putFile).toHaveBeenCalledTimes(1);
    expect(putFile.mock.calls[0]![1]).toBe('/Readest/mesh/device-a-0001.json');
  });

  test('an entry that has not been rewritten for half a day is refreshed', async () => {
    const self = (await mesh.selfEntry(settings as never))!;
    const config = { serverUrl: 'http://x', username: 'u', password: 'p' };
    await mesh.publishSelf(config, self, [{ ...self, updatedAt: 3 }], 3 + 13 * 3600 * 1000);
    expect(putFile).toHaveBeenCalledTimes(1);
  });

  test('a device that is not serving publishes nothing', async () => {
    expect(
      await mesh.selfEntry({ ...settings, libraryHost: { enabled: false } } as never),
    ).toBeNull();
  });
});

describe('a pass over the other devices', () => {
  test('does nothing for a device without a library of its own devices', async () => {
    settings = { ...settings, libraryId: undefined };
    expect(await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() })).toEqual([]);
    expect(checkConnection).not.toHaveBeenCalled();
  });

  test('a device that is off does not stop the others, and is noted', async () => {
    checkConnection.mockImplementation(async (config: { serverUrl: string }) =>
      config.serverUrl.includes('100.64.0.2')
        ? { success: false, code: 'NETWORK' }
        : { success: true },
    );
    const results = await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });

    expect(results).toHaveLength(1);
    const peers = settings['libraryPeers'] as LibraryPeer[];
    expect(peers.find((p) => p.id === 'device-b-0002')?.lastError).toBe('unreachable');
    expect(peers.find((p) => p.id === 'device-c-0003')?.lastError).toBeUndefined();
    expect(peers.find((p) => p.id === 'device-c-0003')?.lastSyncedAt).toBeGreaterThan(0);
  });

  test('a failing sync with one device is noted without a password in it', async () => {
    syncLibrary.mockRejectedValueOnce(new Error('http://100.64.0.2:47321 password-device-b-0002'));
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    const noted = (settings['libraryPeers'] as LibraryPeer[]).find(
      (p) => p.id === 'device-b-0002',
    )!;
    expect(noted.lastError).toBe('failed');
  });

  test('runs a device again once when the shared index changed under it', async () => {
    syncLibrary
      .mockResolvedValueOnce(result({ indexPushFailed: true, indexConflict: true }))
      .mockResolvedValue(result());
    settings = { ...settings, libraryPeers: [peer('device-b-0002', ['http://100.64.0.2:47321'])] };
    const results = await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    expect(syncLibrary).toHaveBeenCalledTimes(2);
    expect(results[0]!.indexPushFailed).toBe(false);
  });

  test('brings this device’s own copy up to date only when something arrived', async () => {
    const again = vi.fn(async () => {});
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: again });
    expect(again).not.toHaveBeenCalled();

    syncLibrary.mockResolvedValue(result({ booksAdded: 1 }));
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: again });
    expect(again).toHaveBeenCalledTimes(1);
  });

  test('does not touch the copy of a device that is the one in use', async () => {
    settings = {
      ...settings,
      webdav: {
        enabled: true,
        serverUrl: 'http://100.64.0.2:47321',
        username: 'bookcubby',
        password: 'password-device-b-0002',
        deviceId: 'w',
      },
    };
    syncLibrary.mockResolvedValue(result({ booksAdded: 1 }));
    const again = vi.fn(async () => {});
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: again });
    expect(again).not.toHaveBeenCalled();
    const contacted = checkConnection.mock.calls.map(
      (c) => (c[0] as { serverUrl: string }).serverUrl,
    );
    expect(contacted.filter((u) => u.includes('100.64.0.3'))).toHaveLength(1);
  });

  const learnedFromB = () => {
    settings = { ...settings, libraryPeers: [peer('device-b-0002', ['http://100.64.0.2:47321'])] };
    listDirectory.mockImplementation(async (config: { serverUrl: string }) =>
      config.serverUrl.includes('100.64.0.2')
        ? [{ name: 'device-c-0003.json', isDirectory: false }]
        : [],
    );
    getFile.mockResolvedValue(
      JSON.stringify({
        v: 1,
        id: 'device-c-0003',
        n: 'C',
        urls: ['http://100.64.0.3:47321'],
        u: 'bookcubby',
        p: 'password-ccc',
        t: Date.now(),
      }),
    );
  };

  test('a device found through another is listed, and nothing is sent to it until allowed', async () => {
    learnedFromB();
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });

    const found = (settings['libraryPeers'] as LibraryPeer[]).find((p) => p.id === 'device-c-0003');
    expect(found).toMatchObject({ source: 'gossip', approved: false });
    // Only B was synced with; C was never asked, and nobody was given a password for it.
    expect(syncLibrary).toHaveBeenCalledTimes(1);
    const contacted = checkConnection.mock.calls.map(
      (c) => (c[0] as { serverUrl: string }).serverUrl,
    );
    expect(contacted.some((u) => u.includes('100.64.0.3'))).toBe(false);
    expect(
      putFile.mock.calls.some((c) =>
        (c[0] as { serverUrl: string }).serverUrl.includes('100.64.0.3'),
      ),
    ).toBe(false);
  });

  test('once allowed, a device found through another is synced with in the same pass', async () => {
    learnedFromB();
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    settings = {
      ...settings,
      libraryPeers: (settings['libraryPeers'] as LibraryPeer[]).map((p) =>
        p.id === 'device-c-0003' ? { ...p, approved: true } : p,
      ),
    };
    syncLibrary.mockClear();
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    expect(syncLibrary).toHaveBeenCalledTimes(2);
  });

  test('another WebDAV server as the connection is not told about this device', async () => {
    settings = {
      ...settings,
      webdav: {
        enabled: true,
        serverUrl: 'https://cloud.example.com/dav',
        username: 'u',
        password: 'p',
        deviceId: 'w',
      },
    };
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    const touched = [...listDirectory.mock.calls, ...putFile.mock.calls].map(
      (c) => (c[0] as { serverUrl: string }).serverUrl,
    );
    expect(touched.some((u) => u.includes('cloud.example.com'))).toBe(false);
  });

  test('this device’s password is not written over a Wi-Fi address unless Wi-Fi was allowed', async () => {
    settings = {
      ...settings,
      libraryPeers: [peer('device-b-0002', ['http://192.168.1.2:47321'])],
    };
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    const wroteToWifi = () =>
      putFile.mock.calls.some((c) =>
        (c[0] as { serverUrl: string }).serverUrl.includes('192.168.1.2'),
      );
    expect(wroteToWifi()).toBe(false);

    putFile.mockClear();
    (settings['libraryHost'] as { allowLan: boolean }).allowLan = true;
    mesh.resetMeshBackoff();
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    expect(wroteToWifi()).toBe(true);
  });

  test('stops sending to the old library’s devices when another library was joined mid-pass', async () => {
    syncLibrary.mockImplementationOnce(async () => {
      settings = { ...settings, libraryId: 'library-0002', libraryPeers: [] };
      return result();
    });
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    // The first device was synced; the second never was.
    expect(syncLibrary).toHaveBeenCalledTimes(1);
  });

  test('a device that did not answer is left alone for a while, until looked for by hand', async () => {
    checkConnection.mockImplementation(async (config: { serverUrl: string }) =>
      config.serverUrl.includes('100.64.0.2')
        ? { success: false, code: 'NETWORK' }
        : { success: true },
    );
    const asked = () =>
      checkConnection.mock.calls.filter((c) =>
        (c[0] as { serverUrl: string }).serverUrl.includes('100.64.0.2'),
      ).length;
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    const first = asked();
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    expect(asked()).toBe(first);
    mesh.resetMeshBackoff();
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    expect(asked()).toBe(first * 2);
  });

  test('counts the books a device holds and how much room they take, only again when that changes', async () => {
    const stats = vi.fn(async () => ({ size: 1000 }));
    const envWith = { getAppService: async () => ({ stats }) } as never;
    libraryRows = [
      { hash: 'a', title: 'A', downloadedAt: 5 },
      { hash: 'b', title: 'B', downloadedAt: 6 },
      { hash: 'c', title: 'C' },
      { hash: 'd', title: 'D', downloadedAt: 7, deletedAt: 9 },
    ];
    expect(await mesh.heldInventory(envWith)).toEqual({ held: 2, bytes: 2000 });
    await mesh.heldInventory(envWith);
    expect(stats).toHaveBeenCalledTimes(2);
    libraryRows = [...libraryRows, { hash: 'e', title: 'E', downloadedAt: 8 }];
    expect(await mesh.heldInventory(envWith)).toEqual({ held: 3, bytes: 3000 });
  });

  test('takes the reading days another allowed device published, and only that device’s own file', async () => {
    const file = (id: string, days: Record<string, number>) =>
      JSON.stringify({ v: 1, id, t: 5, d: days });
    listDirectory.mockResolvedValue([
      { name: 'stats.device-b-0002.json', isDirectory: false },
      { name: 'stats.device-z-0009.json', isDirectory: false },
      { name: 'stats.device-c-0003.json', isDirectory: false },
    ]);
    getFile.mockImplementation(async (_c: unknown, path: string) =>
      path.includes('device-b-0002')
        ? file('device-b-0002', { '2026-12-04': 900 })
        : path.includes('device-z-0009')
          ? file('device-z-0009', { '2026-12-04': 111 })
          : // A file named for device C that claims to be device B's.
            file('device-b-0002', { '2026-12-04': 5 }),
    );
    await mesh.runMeshPass(env, tr, { syncPrimaryAgain: vi.fn() });
    const reading = settings['peerReading'] as Record<string, { days: Record<string, number> }>;
    expect(Object.keys(reading)).toEqual(['device-b-0002']);
    expect(reading['device-b-0002']!.days).toEqual({ '2026-12-04': 900 });
  });

  test('knows this device’s own addresses, so its copy is never taken for another device’s', async () => {
    mesh.setCurrentLanPrefixes([]);
    await mesh.refreshLanPrefixes();
    expect(mesh.isOwnAddress('http://127.0.0.1:47321')).toBe(true);
    expect(mesh.isOwnAddress('http://localhost:47321')).toBe(true);
    expect(mesh.isOwnAddress('http://100.64.0.1:47321')).toBe(true);
    expect(mesh.isOwnAddress('http://100.64.0.2:47321')).toBe(false);
    expect(mesh.isOwnAddress('not a url')).toBe(false);
  });

  test('many reading files do not hide the devices', async () => {
    const stats = Array.from({ length: 40 }, (_, i) => ({
      name: `stats.device-s-${String(i).padStart(4, '0')}.json`,
      isDirectory: false,
    }));
    const entry = { name: 'device-c-0003.json', isDirectory: false };
    listDirectory.mockResolvedValue([...stats, entry]);
    getFile.mockImplementation(async (_c: unknown, path: string) =>
      path.endsWith('device-c-0003.json')
        ? JSON.stringify({
            v: 1,
            id: 'device-c-0003',
            n: 'C',
            urls: ['http://100.64.0.3:47321'],
            u: 'bookcubby',
            p: 'password-ccc',
            t: 5,
          })
        : null,
    );
    const { entries } = await mesh.readMeshDir({
      serverUrl: 'http://x',
      username: 'u',
      password: 'p',
    });
    expect(entries.map((e) => e.id)).toEqual(['device-c-0003']);
  });
});
