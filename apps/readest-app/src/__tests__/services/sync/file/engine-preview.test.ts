// @vitest-environment node
import { describe, expect, test } from 'vitest';

import type { Book } from '@/types/book';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';
import type { RemoteLibraryIndex } from '@/services/sync/file/wire';

/**
 * A file opened without importing it is stored as a row with `deletedAt` set.
 * It is not a deletion, so it must never reach the shared index, where other
 * devices would hide their own copy of that book.
 */

const book = (overrides: Partial<Book>): Book => ({
  hash: 'h1',
  format: 'EPUB',
  title: 'Book',
  sourceTitle: 'Book',
  author: 'A',
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

const preview = () =>
  book({ previewedAt: 900, createdAt: 900, updatedAt: 900, deletedAt: 900, downloadedAt: 900 });

const run = async (remoteBooks: Book[], local: Book = preview()) => {
  let index = JSON.stringify({
    schemaVersion: 1,
    updatedAt: 1,
    books: remoteBooks,
  } satisfies RemoteLibraryIndex);
  const added: Book[] = [];
  const provider = {
    rootPath: '/',
    readText: async (path: string) => (path.endsWith('library.json') ? index : null),
    readBinary: async () => null,
    head: async () => null,
    list: async (path: string) => {
      if (!remoteBooks.length) return [];
      return path.endsWith('/books')
        ? [{ name: 'h1', path: `${path}/h1`, isDirectory: true }]
        : [{ name: 'Book.epub', path: `${path}/Book.epub`, isDirectory: false }];
    },
    writeText: async (path: string, body: string) => {
      if (path.endsWith('library.json')) index = body;
    },
    writeBinary: async () => {},
    ensureDir: async () => {},
    deleteDir: async () => {},
  } as FileSyncProvider;
  const store = {
    loadConfig: async () => null,
    saveBookConfig: async () => {},
    loadBookCover: async () => null,
    saveBookCover: async () => {},
    addBookToLibrary: async (b: Book) => void added.push(b),
    updateBookMetadata: async () => {},
    deleteBookLocally: async () => {},
    markBooksUploaded: async () => {},
  } as unknown as LocalStore;

  await new FileSyncEngine(provider, store).syncLibrary([local], {
    strategy: 'silent',
    syncBooks: true,
    deviceId: 'd',
  });
  return { published: (JSON.parse(index) as RemoteLibraryIndex).books, added };
};

describe('previewed files and the shared index', () => {
  test('a preview of a new file is not published', async () => {
    const { published } = await run([]);
    expect(published).toEqual([]);
  });

  test('a preview does not hide the same book in the library, and that book arrives', async () => {
    const { published, added } = await run([book({ updatedAt: 500 })]);
    expect(published.map((b) => b.deletedAt ?? null)).toEqual([null]);
    expect(added.map((b) => b.hash)).toEqual(['h1']);
  });

  // A backup restore or a cloud merge can leave the mark on a row that is later
  // deleted for real. The mark is tied to one timestamp, so it stops counting.
  test('a real deletion syncs even if an old preview mark is left on the row', async () => {
    const deleted = book({ previewedAt: 900, updatedAt: 950, deletedAt: 950 });
    const { published } = await run([book({ updatedAt: 500 })], deleted);
    expect(published.map((b) => b.deletedAt)).toEqual([950]);
  });

  test('the preview mark is never published', async () => {
    const live = book({ previewedAt: 900, updatedAt: 950 });
    const { published } = await run([], live);
    expect(published).toHaveLength(1);
    expect(published[0]).not.toHaveProperty('previewedAt');
  });
});
