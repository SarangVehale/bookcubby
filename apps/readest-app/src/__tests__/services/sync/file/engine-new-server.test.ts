// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import type { Book } from '@/types/book';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';

/** A device that starts using another server: older deletions stay where they are. */

const HASH = 'h1';
const JOINED = 1000;

const book = (overrides: Partial<Book>): Book => ({
  hash: HASH,
  format: 'EPUB',
  title: 'Book',
  sourceTitle: 'Book',
  author: 'A',
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

const live = (at: number) => book({ updatedAt: at, downloadedAt: at });
const deletion = (at: number) =>
  book({ updatedAt: at, deletedAt: at, fileSyncDeletionRequestedAt: at });

const run = async (local: Book, remote: Book, times = 1) => {
  const writes: string[] = [];
  const deletedDirs: string[] = [];
  let published: Book[] | null = null;
  const provider: FileSyncProvider = {
    rootPath: '/',
    readText: async (path) =>
      path.endsWith('library.json')
        ? JSON.stringify({ schemaVersion: 1, updatedAt: 1, books: [remote] })
        : null,
    readBinary: async () => null,
    head: async () => null,
    list: async (path) =>
      path.endsWith('/books')
        ? [{ name: HASH, path: `${path}/${HASH}`, isDirectory: true }]
        : [{ name: 'Book.epub', path: `${path}/Book.epub`, isDirectory: false, size: 3 }],
    writeText: async (path, body) => {
      writes.push(path);
      if (path.endsWith('library.json')) published = JSON.parse(body).books;
    },
    writeBinary: async (path) => void writes.push(path),
    ensureDir: async () => {},
    deleteDir: async (path) => void deletedDirs.push(path),
  };
  const deleteBookLocally = vi.fn(async () => {});
  const saveBookConfig = vi.fn(async () => {});
  const addBookToLibrary = vi.fn(async () => {});
  const store: LocalStore = {
    loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
    saveBookConfig,
    loadBookFile: async () => ({ bytes: new ArrayBuffer(3), size: 3 }),
    resolveLocalBookPath: async () => null,
    saveBookFile: async () => {},
    prepareLocalBookPath: async () => '/local/dst',
    loadBookCover: async () => null,
    saveBookCover: async () => {},
    addBookToLibrary,
    updateBookMetadata: async () => {},
    deleteBookLocally,
    markBooksUploaded: async () => {},
  };
  const engine = new FileSyncEngine(provider, store);
  let added = 0;
  for (let i = 0; i < times; i++) {
    const result = await engine.syncLibrary([local], {
      strategy: 'silent',
      syncBooks: true,
      deviceId: 'd',
      ignoreDeletionsBefore: JOINED,
    });
    added += result.booksAdded;
  }
  const row = (published as Book[] | null)?.find((b) => b.hash === HASH) ?? remote;
  return { writes, deletedDirs, deleteBookLocally, row, added, saveBookConfig, addBookToLibrary };
};

describe('joining another server', () => {
  test('an older deletion on this device removes nothing from the server', async () => {
    const result = await run(deletion(500), live(100));

    expect(result.deletedDirs).toEqual([]);
    expect(result.row.deletedAt).toBeFalsy();
  });

  test('an older deletion on the server keeps the copy on this device', async () => {
    const result = await run(live(100), deletion(500));

    expect(result.deleteBookLocally).not.toHaveBeenCalled();
    expect(result.row.deletedAt).toBe(500);
    expect(result.writes.filter((p) => p.includes('/books/'))).toEqual([]);
  });

  // Found in review: setting the row aside let discovery treat the server's
  // book as new, overwriting this device's kept notes on every run.
  test.each([
    ['when the server still has it', live(100)],
    ['when the server deleted it too', book({ updatedAt: 700, deletedAt: 700 })],
  ])('an older deletion is not rediscovered, %s', async (_name, remote) => {
    const result = await run(deletion(500), remote, 2);

    expect(result.added).toBe(0);
    expect(result.addBookToLibrary).not.toHaveBeenCalled();
    expect(result.saveBookConfig).not.toHaveBeenCalled();
    expect(result.writes.filter((p) => p.includes('/books/'))).toEqual([]);
    expect(result.deletedDirs).toEqual([]);
  });

  test("an older file deletion is not added to the server's own deletion", async () => {
    const serverRow = book({ updatedAt: 300, deletedAt: 300 });
    const result = await run(deletion(500), serverRow);

    expect(result.row.fileSyncDeletionRequestedAt).toBeUndefined();
    expect(result.deletedDirs).toEqual([]);
  });

  test('a deletion made after joining still reaches the server', async () => {
    const result = await run(deletion(2000), live(100));

    expect(result.row.deletedAt).toBe(2000);
    expect(result.deletedDirs).toEqual(['/Readest/books/h1']);
  });

  test('a deletion made on the server after joining still removes the copy', async () => {
    const result = await run(live(100), deletion(2000));

    expect(result.deleteBookLocally).toHaveBeenCalled();
  });
});

// Found in review: a book brought back by the server replaced the notes and
// cover this device had kept when the book was deleted here.
describe('a deleted book that the server brings back', () => {
  test("keeps this device's notes and cover", async () => {
    const note = (id: string) => ({ id, type: 'annotation', cfi: id, updatedAt: 1 });
    const saved: Array<{ booknotes?: Array<{ id: string }> }> = [];
    const saveBookCover = vi.fn(async () => {});
    const provider: FileSyncProvider = {
      rootPath: '/',
      readText: async (path) => {
        if (path.endsWith('library.json')) {
          return JSON.stringify({ schemaVersion: 1, updatedAt: 1, books: [live(900)] });
        }
        return path.endsWith('config.json')
          ? JSON.stringify({
              schemaVersion: 1,
              bookHash: HASH,
              updatedAt: 900,
              writerDeviceId: 'other',
              config: { updatedAt: 900 },
              booknotes: [note('theirs')],
            })
          : null;
      },
      readBinary: async () => new ArrayBuffer(2),
      head: async () => null,
      list: async (path) =>
        path.endsWith('/books')
          ? [{ name: HASH, path: `${path}/${HASH}`, isDirectory: true }]
          : [{ name: 'Book.epub', path: `${path}/Book.epub`, isDirectory: false, size: 3 }],
      writeText: async () => {},
      writeBinary: async () => {},
      ensureDir: async () => {},
      deleteDir: async () => {},
    };
    const store: LocalStore = {
      loadConfig: async () => null,
      loadStoredConfig: async () => ({ updatedAt: 100, booknotes: [note('mine')] }) as never,
      saveBookConfig: async (_book, config) => void saved.push(config as never),
      loadBookFile: async () => null,
      resolveLocalBookPath: async () => null,
      saveBookFile: async () => {},
      prepareLocalBookPath: async () => '/local/dst',
      loadBookCover: async () => ({ bytes: new ArrayBuffer(1), size: 1 }),
      saveBookCover,
      addBookToLibrary: async () => {},
      updateBookMetadata: async () => {},
      deleteBookLocally: async () => {},
      markBooksUploaded: async () => {},
    };

    await new FileSyncEngine(provider, store).syncLibrary([deletion(500)], {
      strategy: 'silent',
      syncBooks: false,
      deviceId: 'd',
      ignoreDeletionsBefore: JOINED,
    });

    expect(saved[0]!.booknotes!.map((n) => n.id).sort()).toEqual(['mine', 'theirs']);
    expect(saveBookCover).not.toHaveBeenCalled();
  });
});

vi.spyOn(console, 'warn').mockImplementation(() => {});
