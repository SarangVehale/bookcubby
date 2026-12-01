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

const run = async (local: Book, remote: Book) => {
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
  const store: LocalStore = {
    loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
    saveBookConfig: async () => {},
    loadBookFile: async () => ({ bytes: new ArrayBuffer(3), size: 3 }),
    resolveLocalBookPath: async () => null,
    saveBookFile: async () => {},
    prepareLocalBookPath: async () => '/local/dst',
    loadBookCover: async () => null,
    saveBookCover: async () => {},
    addBookToLibrary: async () => {},
    updateBookMetadata: async () => {},
    deleteBookLocally,
    markBooksUploaded: async () => {},
  };
  await new FileSyncEngine(provider, store).syncLibrary([local], {
    strategy: 'silent',
    syncBooks: true,
    deviceId: 'd',
    ignoreDeletionsBefore: JOINED,
  });
  const row = (published as Book[] | null)?.find((b) => b.hash === HASH) ?? remote;
  return { writes, deletedDirs, deleteBookLocally, row };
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

vi.spyOn(console, 'warn').mockImplementation(() => {});
