import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryPeer } from '@/types/settings';

let settings: Record<string, unknown> = {};
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ settings }) },
}));
let library: Record<string, unknown>[] = [];
const updateBook = vi.fn(async () => {});
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: { getState: () => ({ library, libraryLoaded: true, updateBook }) },
}));

const listDirectory = vi.fn();
const getFile = vi.fn();
const putFile = vi.fn();
const deleteFile = vi.fn(async (..._args: unknown[]) => {});
const ensureDirectory = vi.fn(async (..._args: unknown[]) => {});
vi.mock('@/services/sync/providers/webdav/client', () => ({
  listDirectory: (...a: unknown[]) => listDirectory(...a),
  getFile: (...a: unknown[]) => getFile(...a),
  putFile: (...a: unknown[]) => putFile(...a),
  deleteFile: (...a: unknown[]) => deleteFile(...a),
  ensureDirectory: (...a: unknown[]) => ensureDirectory(...a),
}));
const runFileBookDownload = vi.fn();
vi.mock('@/services/sync/file/runLibrarySync', () => ({
  runFileBookDownload: (...a: unknown[]) => runFileBookDownload(...a),
}));
const reachPeer = vi.fn();
const pushBookFile = vi.fn();
const pushBookCover = vi.fn(async () => ({ uploaded: true }));
vi.mock('@/services/sync/host/mesh', () => ({
  reachPeer: (...a: unknown[]) => reachPeer(...a),
  meshPeers: (s: { libraryPeers?: LibraryPeer[] }) =>
    (s.libraryPeers ?? []).filter((p) => p.source !== 'gossip' || p.approved),
  buildEngine: async () => ({ pushBookFile, pushBookCover }),
  isOwnPrimary: (url: string) => /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url),
}));

const mod = await import('@/services/sync/host/sendToDevice');
const env = {} as never;
const NOW = 5_000_000_000;
const HASH = 'abcdef0123456789';
const peer = (over: Partial<LibraryPeer> = {}): LibraryPeer => ({
  id: 'device-b-0002',
  name: 'Tablet',
  urls: ['http://100.64.0.2:47321'],
  username: 'bookcubby',
  password: 'pw-pw-pw-pw',
  addedAt: 1,
  source: 'code',
  ...over,
});
const book = (over: Record<string, unknown> = {}) =>
  ({ hash: HASH, title: 'A book', downloadedAt: 1, ...over }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  library = [];
  settings = {
    libraryId: 'library-0001',
    libraryHost: { name: 'Phone' },
    libraryPeers: [peer()],
    webdav: { enabled: true, serverUrl: 'http://127.0.0.1:47321', username: 'u', password: 'p' },
  };
  reachPeer.mockResolvedValue({
    ok: true,
    config: { serverUrl: 'http://100.64.0.2:47321', username: 'u', password: 'p' },
  });
  pushBookFile.mockResolvedValue({ uploaded: true });
});

describe('a marker', () => {
  it('round-trips and refuses anything else', () => {
    const marker = { hash: HASH, from: 'Phone', at: 12 };
    expect(mod.parseMarker(mod.serializeMarker(marker))).toEqual(marker);
    for (const text of [
      null,
      '',
      'x',
      '{}',
      JSON.stringify({ v: 1, h: '../x', t: 1 }),
      JSON.stringify({ v: 1, h: HASH, t: -1 }),
      'x'.repeat(2000),
    ]) {
      expect(mod.parseMarker(text)).toBeNull();
    }
  });
});

describe('sending books to a device', () => {
  it('puts the file and a marker into that device’s copy', async () => {
    const result = await mod.sendBooksToDevice(env, [book()], 'device-b-0002', NOW);
    expect(result).toEqual({ ok: true, sent: 1, skipped: 0 });
    expect(pushBookFile).toHaveBeenCalledTimes(1);
    expect(putFile.mock.calls[0]![1]).toBe(`/Readest/inbox/${HASH}.json`);
    expect(mod.parseMarker(putFile.mock.calls[0]![2] as string)).toEqual({
      hash: HASH,
      from: 'Phone',
      at: NOW,
    });
  });

  it('skips books with no file here, and deleted ones, and sends nothing for them', async () => {
    const result = await mod.sendBooksToDevice(
      env,
      [book({ downloadedAt: null }), book({ hash: 'bbbbbbbb11111111', deletedAt: 5 })],
      'device-b-0002',
    );
    expect(result).toEqual({ ok: true, sent: 0, skipped: 2 });
    expect(putFile).not.toHaveBeenCalled();
  });

  it('leaves no marker for a book whose file did not go through', async () => {
    pushBookFile.mockResolvedValue({ uploaded: false, reason: 'no-source' });
    const result = await mod.sendBooksToDevice(env, [book()], 'device-b-0002');
    expect(result).toEqual({ ok: true, sent: 0, skipped: 1 });
    expect(putFile).not.toHaveBeenCalled();
  });

  it('sends only a bounded number at once', async () => {
    const many = Array.from({ length: mod.MAX_SEND + 20 }, (_, i) =>
      book({ hash: `hash${String(i).padStart(8, '0')}` }),
    );
    const result = await mod.sendBooksToDevice(env, many, 'device-b-0002');
    expect(result).toMatchObject({ ok: true, sent: mod.MAX_SEND });
  });

  it('refuses a device that is unknown, waiting for approval, or not answering', async () => {
    expect(await mod.sendBooksToDevice(env, [book()], 'nobody')).toEqual({
      ok: false,
      reason: 'unknown-device',
    });
    settings = { ...settings, libraryPeers: [peer({ source: 'gossip', approved: false })] };
    expect(await mod.sendBooksToDevice(env, [book()], 'device-b-0002')).toEqual({
      ok: false,
      reason: 'unknown-device',
    });
    settings = { ...settings, libraryPeers: [peer()] };
    reachPeer.mockResolvedValue({ ok: false, reason: 'unreachable' });
    expect(await mod.sendBooksToDevice(env, [book()], 'device-b-0002')).toEqual({
      ok: false,
      reason: 'unreachable',
    });
    expect(putFile).not.toHaveBeenCalled();
  });
});

describe('receiving books other devices sent', () => {
  const marker = (hash = HASH, at = NOW) => mod.serializeMarker({ hash, from: 'Phone', at });
  const inbox = (...names: string[]) =>
    listDirectory.mockResolvedValue(names.map((name) => ({ name, isDirectory: false })));

  it('downloads the book, saves it, and removes the marker', async () => {
    library = [{ hash: HASH, title: 'A book' }];
    inbox(`${HASH}.json`);
    getFile.mockResolvedValue(marker());
    runFileBookDownload.mockResolvedValue(true);
    expect(await mod.processInbox(env, NOW)).toBe(1);
    expect(runFileBookDownload).toHaveBeenCalledTimes(1);
    expect(updateBook).toHaveBeenCalledTimes(1);
    expect(deleteFile.mock.calls.map((c) => c[1])).toEqual([`/Readest/inbox/${HASH}.json`]);
  });

  it('waits for the book’s row to arrive and keeps the marker meanwhile', async () => {
    inbox(`${HASH}.json`);
    getFile.mockResolvedValue(marker());
    expect(await mod.processInbox(env, NOW)).toBe(0);
    expect(runFileBookDownload).not.toHaveBeenCalled();
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('keeps the marker when the download fails, to try again', async () => {
    library = [{ hash: HASH, title: 'A book' }];
    inbox(`${HASH}.json`);
    getFile.mockResolvedValue(marker());
    runFileBookDownload.mockResolvedValue(false);
    expect(await mod.processInbox(env, NOW)).toBe(0);
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('removes markers for a book already here, one deleted, an old one, and one named for another book', async () => {
    library = [
      { hash: HASH, title: 'Here', downloadedAt: 1 },
      { hash: 'cccccccc22222222', title: 'Gone', deletedAt: 3 },
    ];
    inbox(
      `${HASH}.json`,
      'cccccccc22222222.json',
      'dddddddd33333333.json',
      'eeeeeeee44444444.json',
    );
    getFile.mockImplementation(async (_c: unknown, path: string) => {
      if (path.includes('dddddddd'))
        return marker('dddddddd33333333', NOW - mod.INBOX_EXPIRY_MS - 1);
      if (path.includes('eeeeeeee')) return marker(HASH);
      return marker(path.includes('cccccccc') ? 'cccccccc22222222' : HASH);
    });
    expect(await mod.processInbox(env, NOW)).toBe(0);
    expect(deleteFile).toHaveBeenCalledTimes(4);
    expect(runFileBookDownload).not.toHaveBeenCalled();
  });

  it('ignores files that are not markers, and looks only in this device’s own copy', async () => {
    inbox('notes.txt', '../x.json');
    expect(await mod.processInbox(env, NOW)).toBe(0);
    expect(getFile).not.toHaveBeenCalled();

    settings = {
      ...settings,
      webdav: { enabled: true, serverUrl: 'http://100.64.0.2:47321', username: 'u', password: 'p' },
    };
    listDirectory.mockClear();
    expect(await mod.processInbox(env, NOW)).toBe(0);
    expect(listDirectory).not.toHaveBeenCalled();
  });

  it('drops a marker dated far in the future, which would never expire', async () => {
    library = [{ hash: HASH, title: 'A book' }];
    inbox(`${HASH}.json`);
    getFile.mockResolvedValue(marker(HASH, NOW + 3 * 24 * 3600_000));
    expect(await mod.processInbox(env, NOW)).toBe(0);
    expect(runFileBookDownload).not.toHaveBeenCalled();
    expect(deleteFile).toHaveBeenCalledTimes(1);
  });

  it('is not blocked by many markers whose books have not arrived', async () => {
    const waiting = Array.from(
      { length: mod.MAX_INBOX + 10 },
      (_, i) => `waiting${String(i).padStart(8, '0')}.json`,
    );
    library = [{ hash: HASH, title: 'A book' }];
    inbox(...waiting, `${HASH}.json`);
    getFile.mockImplementation(async (_c: unknown, path: string) =>
      marker(path.split('/').pop()!.replace('.json', '')),
    );
    runFileBookDownload.mockResolvedValue(true);
    expect(await mod.processInbox(env, NOW)).toBe(1);
  });
});
