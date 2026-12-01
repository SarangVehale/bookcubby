// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import type { Book } from '@/types/book';
import { FileSyncEngine } from '@/services/sync/file/engine';
import { FileSyncError, type FileSyncProvider } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';

/**
 * A book deleted with "delete the file too" is added back on another device
 * while a device holding the deletion syncs. Two devices share one in-memory
 * server here, so the folder clean-up really removes the other one's upload.
 */

const HASH = 'h1';
const LIBRARY = '/Readest/library.json';
const BOOK_DIR = `/Readest/books/${HASH}`;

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

const deletion = () => book({ updatedAt: 400, deletedAt: 400, fileSyncDeletionRequestedAt: 400 });
const readded = () => book({ updatedAt: 500, downloadedAt: 500 });

type Server = {
  files: Map<string, { body: string; version: number }>;
  // Like WebDAV, a write into a folder that was not created is refused.
  dirs: Set<string>;
  version: number;
};

const makeServer = (): Server => {
  const server: Server = { files: new Map(), dirs: new Set(), version: 0 };
  put(server, LIBRARY, JSON.stringify({ schemaVersion: 1, updatedAt: 400, books: [deletion()] }));
  return server;
};

const put = (server: Server, path: string, body: string) => {
  server.files.set(path, { body, version: ++server.version });
};

const bookFiles = (server: Server) =>
  [...server.files.keys()].filter((p) => p.startsWith(`${BOOK_DIR}/`) && p.endsWith('.epub'));

const removeDir = (server: Server, dir: string) => {
  server.dirs.delete(dir.replace(/\/$/, ''));
  for (const path of [...server.files.keys()]) {
    if (path.startsWith(`${dir}/`)) server.files.delete(path);
  }
};

type Hook = (path: string) => Promise<void>;

const makeProvider = (server: Server, afterPut?: Hook): FileSyncProvider => {
  const write = async (path: string, body: string) => {
    const parent = path.slice(0, path.lastIndexOf('/'));
    if (parent === BOOK_DIR && !server.dirs.has(parent)) {
      throw new FileSyncError('Conflict', 'UNKNOWN', 409);
    }
    put(server, path, body);
    await afterPut?.(path);
  };
  return {
    rootPath: '/',
    readText: async (path) => server.files.get(path)?.body ?? null,
    readBinary: async () => null,
    head: async (path) => {
      const file = server.files.get(path);
      return file ? { size: file.body.length, etag: String(file.version) } : null;
    },
    list: async (path) => {
      const children = new Map<string, boolean>();
      for (const file of server.files.keys()) {
        if (!file.startsWith(`${path}/`)) continue;
        const [name, ...rest] = file.slice(path.length + 1).split('/');
        children.set(name!, rest.length > 0);
      }
      return [...children].map(([name, isDirectory]) => ({
        name,
        path: `${path}/${name}`,
        isDirectory,
      }));
    },
    writeText: write,
    writeBinary: async (path, bytes) => write(path, 'x'.repeat(bytes.byteLength)),
    ensureDir: async (paths) => {
      for (const path of paths) server.dirs.add(path.replace(/\/$/, ''));
    },
    deleteDir: async (path) => removeDir(server, path),
  };
};

const makeStore = (hasFile: boolean): LocalStore => ({
  loadConfig: async () => ({ updatedAt: 500, booknotes: [] }),
  saveBookConfig: async () => {},
  loadBookFile: async () => (hasFile ? { bytes: new ArrayBuffer(3), size: 3 } : null),
  resolveLocalBookPath: async () => null,
  saveBookFile: async () => {},
  prepareLocalBookPath: async () => '/local/dst',
  loadBookCover: async () => null,
  saveBookCover: async () => {},
  addBookToLibrary: async () => {},
  updateBookMetadata: async () => {},
  deleteBookLocally: async () => {},
  markBooksUploaded: async () => {},
});

const makeDevice = (server: Server, row: Book, hasFile: boolean, afterPut?: Hook) => {
  const engine = new FileSyncEngine(makeProvider(server, afterPut), makeStore(hasFile));
  return () => engine.syncLibrary([row], { strategy: 'silent', syncBooks: true, deviceId: 'd' });
};

const publishedRow = (server: Server): Book => JSON.parse(server.files.get(LIBRARY)!.body).books[0];

describe('re-adding a deleted book while a deletion holder syncs', () => {
  test.each([
    ['its book file', '.epub'],
    ['only its reading config', 'config.json'],
  ])('keeps the upload when the other device syncs after %s lands', async (_name, suffix) => {
    const server = makeServer();
    const deleter = makeDevice(server, deletion(), false);
    let raced = false;
    const adder = makeDevice(server, readded(), true, async (path) => {
      if (raced || !path.endsWith(suffix)) return;
      raced = true;
      await deleter();
    });

    await adder();
    expect(raced).toBe(true);
    // Restored within the same run, without waiting for another sync.
    expect(bookFiles(server)).toHaveLength(1);
    expect(server.files.has(`${BOOK_DIR}/config.json`)).toBe(true);
    await deleter();
    await adder();
    await deleter();
    await adder();

    expect(bookFiles(server)).toHaveLength(1);
    expect(server.files.has(`${BOOK_DIR}/config.json`)).toBe(true);
    expect(publishedRow(server).deletedAt).toBeFalsy();
  });

  // An older client (or upstream Readest) can still remove the folder at any
  // moment, so the device that holds the file has to notice and restore it.
  test('uploads again when the folder of a recorded book disappears', async () => {
    const server = makeServer();
    const adder = makeDevice(server, readded(), true);
    await adder();
    expect(bookFiles(server)).toHaveLength(1);

    removeDir(server, BOOK_DIR);
    await adder();

    expect(bookFiles(server)).toHaveLength(1);
  });

  // Only the device that holds the file may repair: anyone else would publish
  // its own stale config into the empty folder.
  test('a device without the file leaves a missing upload alone', async () => {
    const server = makeServer();
    const adder = makeDevice(server, readded(), true);
    await adder();
    removeDir(server, BOOK_DIR);

    await makeDevice(server, book({ updatedAt: 500 }), false)();
    expect([...server.files.keys()]).toEqual([LIBRARY]);

    await adder();
    expect(bookFiles(server)).toHaveLength(1);
    expect(server.files.has(`${BOOK_DIR}/config.json`)).toBe(true);
  });

  test('the deleting device does not upload its old config for a re-added book', async () => {
    const server = makeServer();
    const adder = makeDevice(server, readded(), true);
    await adder();
    removeDir(server, BOOK_DIR);

    await makeDevice(server, deletion(), false)();

    expect([...server.files.keys()]).toEqual([LIBRARY]);
  });

  test('a listing that omits a folder does not upload anything again', async () => {
    const server = makeServer();
    await makeDevice(server, readded(), true)();
    const puts: string[] = [];
    const provider = makeProvider(server, async (path) => void puts.push(path));
    provider.list = async () => [];

    await new FileSyncEngine(provider, makeStore(true)).syncLibrary([readded()], {
      strategy: 'silent',
      syncBooks: true,
      deviceId: 'd',
    });

    expect(puts.filter((p) => p.startsWith(BOOK_DIR))).toEqual([]);
  });

  test('retries the config after a re-add was interrupted', async () => {
    const server = makeServer();
    let failures = 1;
    const adder = makeDevice(server, readded(), true, async (path) => {
      if (path.endsWith('config.json') && failures-- > 0) {
        server.files.delete(path);
        throw new Error('connection dropped');
      }
    });

    await adder();
    await adder();

    expect(bookFiles(server)).toHaveLength(1);
    expect(server.files.has(`${BOOK_DIR}/config.json`)).toBe(true);
    expect(publishedRow(server).deletedAt).toBeFalsy();
  });

  test('uploads the file for a re-add even when a stale record claims it is there', async () => {
    const server = makeServer();
    put(
      server,
      LIBRARY,
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: 400,
        books: [deletion()],
        uploadedHashes: [HASH],
      }),
    );
    server.dirs.add(BOOK_DIR);
    put(server, `${BOOK_DIR}/config.json`, '{}');

    await makeDevice(server, readded(), true)();

    expect(bookFiles(server)).toHaveLength(1);
  });
});

vi.spyOn(console, 'warn').mockImplementation(() => {});
