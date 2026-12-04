import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryPeer } from '@/types/settings';

let settings: Record<string, unknown> = {};
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ settings }) },
}));
let library: Record<string, unknown>[] = [];
const updateBook = vi.fn(async (..._args: unknown[]) => {});
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: { getState: () => ({ library, updateBook }) },
}));
vi.mock('@/utils/book', () => ({ isPreviewRow: (b: { previewedAt?: number }) => !!b.previewedAt }));

const reachPeer = vi.fn();
const holds = vi.fn();
vi.mock('@/services/sync/host/mesh', () => ({
  reachPeer: (...a: unknown[]) => reachPeer(...a),
  meshPeers: (s: { libraryPeers?: LibraryPeer[] }) =>
    (s.libraryPeers ?? []).filter((p) => p.source !== 'gossip' || p.approved),
  isOwnAddress: (url: string) => url.includes('100.64.0.99'),
  buildEngine: async (_env: unknown, peer: LibraryPeer) => ({
    remoteHoldsBookFile: (book: unknown) => holds(peer.id, book),
  }),
}));

const mod = await import('@/services/sync/host/storageRules');

const deleteBook = vi.fn(async (..._args: unknown[]) => {});
const env = { getAppService: async () => ({ deleteBook }) } as never;
const none = new Set<string>();

const book = (n: number, over: Record<string, unknown> = {}) => ({
  hash: `hash${String(n).padStart(8, '0')}`,
  title: `Book ${n}`,
  downloadedAt: n,
  updatedAt: n,
  ...over,
});
/** Books 1..count, 1 the least recently read. */
const shelf = (count: number) => Array.from({ length: count }, (_, i) => book(i + 1));
const peer = (over: Partial<LibraryPeer> = {}): LibraryPeer => ({
  id: 'device-b-0002',
  name: 'Tablet',
  urls: ['http://100.64.0.2:47321'],
  username: 'bookcubby',
  password: 'pw-pw-pw-pw',
  addedAt: 1,
  source: 'code',
  lastSyncedAt: 1000,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  library = shelf(15);
  settings = {
    libraryId: 'library-0001',
    webdav: { enabled: true },
    storageRules: { enabled: true, keepRecent: 10 },
    libraryPeers: [peer()],
  };
  reachPeer.mockResolvedValue({ ok: true, config: {} });
  holds.mockResolvedValue(true);
});

describe('which books could be freed', () => {
  it('leaves the most recently read ones, and offers the oldest first', () => {
    const plan = mod.planOffload(shelf(15) as never, 10, none);
    expect(plan.map((b) => b.title)).toEqual(['Book 1', 'Book 2', 'Book 3', 'Book 4', 'Book 5']);
  });

  it('never offers a book that is open, deleted, without a file, read in place, or a preview', () => {
    const books = [
      ...shelf(12),
      book(100, { deletedAt: 5, updatedAt: 0, downloadedAt: 0 }),
      book(101, { downloadedAt: null, updatedAt: 0 }),
      book(102, { filePath: '/sdcard/x.epub', updatedAt: 0, downloadedAt: 0.5 }),
      book(103, { previewedAt: 1, updatedAt: 0, downloadedAt: 0.4 }),
    ];
    const open = new Set([books[0]!.hash]);
    const titles = mod.planOffload(books as never, 10, open).map((b) => b.title);
    expect(titles).toEqual(['Book 2']);
  });

  it('never keeps fewer than the minimum, and treats a nonsense rule as the default', () => {
    expect(mod.planOffload(shelf(5) as never, 1, none)).toHaveLength(2);
    expect(mod.planOffload(shelf(3) as never, 1, none)).toHaveLength(0);
    expect(mod.planOffload(shelf(12) as never, 0, none)).toHaveLength(2);
    expect(mod.planOffload(shelf(12) as never, Number.NaN, none)).toHaveLength(2);
  });
});

describe('freeing books', () => {
  it('does nothing unless the person turned it on', async () => {
    settings = { ...settings, storageRules: { enabled: false, keepRecent: 10 } };
    expect((await mod.offloadBooks(env, none)).freed).toEqual([]);
    settings = { ...settings, storageRules: undefined };
    expect((await mod.offloadBooks(env, none)).freed).toEqual([]);
    expect(deleteBook).not.toHaveBeenCalled();
  });

  it('removes a file only after another device shows it holds the same bytes', async () => {
    const result = await mod.offloadBooks(env, none);
    expect(result.freed).toHaveLength(5);
    expect(deleteBook).toHaveBeenCalledTimes(5);
    expect(deleteBook.mock.calls.every(([, action]) => action === 'local')).toBe(true);
    expect(holds).toHaveBeenCalledTimes(5);
    expect(updateBook).toHaveBeenCalledTimes(5);
    const freed = updateBook.mock.calls.map(([, b]) => b as { downloadedAt: unknown });
    expect(freed.every((b) => b.downloadedAt === null)).toBe(true);
  });

  it('removes nothing when no other device answers', async () => {
    reachPeer.mockResolvedValue({ ok: false, reason: 'unreachable' });
    const result = await mod.offloadBooks(env, none);
    expect(result.freed).toEqual([]);
    expect(result.kept).toBe(5);
    expect(deleteBook).not.toHaveBeenCalled();
  });

  it('removes nothing when the other device does not hold the file', async () => {
    holds.mockResolvedValue(false);
    const result = await mod.offloadBooks(env, none);
    expect(result.freed).toEqual([]);
    expect(deleteBook).not.toHaveBeenCalled();
  });

  it('does not count this device’s own copy, which is on the same disk', async () => {
    settings = { ...settings, libraryPeers: [] };
    const result = await mod.offloadBooks(env, none);
    expect(result.freed).toEqual([]);
    expect(reachPeer).not.toHaveBeenCalled();
    expect(deleteBook).not.toHaveBeenCalled();
  });

  it('does not trust a device that has not synced since the book last changed', async () => {
    library = shelf(15).map((b) => ({ ...b, updatedAt: 5000 }));
    // Every book changed after that device last synced; the 5 oldest by touch order are candidates.
    const result = await mod.offloadBooks(env, none);
    expect(result.freed).toEqual([]);
    expect(holds).not.toHaveBeenCalled();
    expect(deleteBook).not.toHaveBeenCalled();
  });

  it('ignores a device waiting for approval, and one that has never synced', async () => {
    settings = {
      ...settings,
      libraryPeers: [
        peer({ id: 'device-c-0003', source: 'gossip', approved: false }),
        peer({ id: 'device-d-0004', lastSyncedAt: undefined }),
      ],
    };
    expect((await mod.offloadBooks(env, none)).freed).toEqual([]);
    expect(reachPeer).not.toHaveBeenCalled();
  });

  it('leaves a book that was opened while this ran', async () => {
    const original = library.map((b) => ({ ...b }));
    holds.mockImplementation(async () => {
      // The person opens the oldest book in the middle of the pass.
      library = library.map((b) =>
        (b as { title: string }).title === 'Book 2'
          ? { ...b, updatedAt: 99999, downloadedAt: 99999 }
          : b,
      );
      return true;
    });
    library = original;
    const result = await mod.offloadBooks(env, none);
    expect(result.freed).not.toContain('hash00000002');
  });

  it('works through a long list a few at a time', async () => {
    library = shelf(40);
    expect((await mod.offloadBooks(env, none)).freed).toHaveLength(mod.OFFLOAD_PER_PASS);
    expect(deleteBook).toHaveBeenCalledTimes(mod.OFFLOAD_PER_PASS);
  });

  it('keeps a book when freeing it fails', async () => {
    deleteBook.mockRejectedValueOnce(new Error('disk'));
    const result = await mod.offloadBooks(env, none);
    expect(result.freed).toHaveLength(4);
    expect(updateBook).toHaveBeenCalledTimes(4);
  });

  it('asks again which books are open right before each one is freed', async () => {
    let calls = 0;
    // The oldest book is opened after the plan was made.
    const open = () => (++calls > 2 ? new Set(['hash00000001']) : new Set<string>());
    const result = await mod.offloadBooks(env, open);
    expect(result.freed).not.toContain('hash00000001');
    expect(deleteBook).not.toHaveBeenCalledWith(
      expect.objectContaining({ hash: 'hash00000001' }),
      'local',
    );
  });

  it('never counts a device that is really this one at another address', async () => {
    settings = { ...settings, libraryPeers: [peer({ urls: ['http://100.64.0.99:47321'] })] };
    const result = await mod.offloadBooks(env, none);
    expect(result.freed).toEqual([]);
    expect(reachPeer).not.toHaveBeenCalled();
    expect(deleteBook).not.toHaveBeenCalled();
  });
});
