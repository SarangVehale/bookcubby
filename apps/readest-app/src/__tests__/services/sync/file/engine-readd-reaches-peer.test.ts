// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import type { Book } from '@/types/book';
import { FileSyncEngine } from '@/services/sync/file/engine';
import { FileSyncError, type FileSyncProvider } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';

/**
 * One device adds a book, deletes it with its file, and adds it back. A second
 * device that syncs between those steps has to end up with it again.
 */

const HASH = 'h1';

type Server = {
  files: Map<string, { body: string; version: number }>;
  dirs: Set<string>;
  version: number;
};

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));

const makeProvider = (server: Server): FileSyncProvider => {
  const write = async (path: string, body: string) => {
    if (parentOf(path).includes('/books/') && !server.dirs.has(parentOf(path))) {
      throw new FileSyncError('Conflict', 'UNKNOWN', 409);
    }
    server.files.set(path, { body, version: ++server.version });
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
      const add = (full: string, isDir: boolean) => {
        if (!full.startsWith(`${path}/`)) return;
        const [name, ...rest] = full.slice(path.length + 1).split('/');
        children.set(name!, children.get(name!) || isDir || rest.length > 0);
      };
      for (const file of server.files.keys()) add(file, false);
      for (const dir of server.dirs) add(dir, true);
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
    deleteDir: async (path) => {
      const dir = path.replace(/\/$/, '');
      server.dirs.delete(dir);
      for (const file of [...server.files.keys()]) {
        if (file.startsWith(`${dir}/`)) server.files.delete(file);
      }
    },
  };
};

const makeDevice = (server: Server, deviceId: string) => {
  const rows = new Map<string, Book>();
  const local = new Set<string>();
  const provider = makeProvider(server);
  const store: LocalStore = {
    loadConfig: async () => ({ updatedAt: 1, booknotes: [] }),
    saveBookConfig: async () => {},
    loadBookFile: async (b) => (local.has(b.hash) ? { bytes: new ArrayBuffer(3), size: 3 } : null),
    resolveLocalBookPath: async () => null,
    saveBookFile: async () => {},
    prepareLocalBookPath: async () => '/local/dst',
    loadBookCover: async () => null,
    saveBookCover: async () => {},
    addBookToLibrary: async (b) => void rows.set(b.hash, { ...b }),
    updateBookMetadata: async (b) => void rows.set(b.hash, { ...b }),
    deleteBookLocally: async (b) => void rows.set(b.hash, { ...b }),
    markBooksUploaded: async (hashes, at) => {
      for (const h of hashes) rows.set(h, { ...rows.get(h)!, uploadedAt: at });
    },
  };
  return {
    rows,
    sync: () =>
      new FileSyncEngine(provider, store).syncLibrary([...rows.values()], {
        strategy: 'silent',
        syncBooks: true,
        deviceId,
      }),
    add(at: number) {
      const old = rows.get(HASH);
      rows.set(HASH, {
        ...old,
        hash: HASH,
        format: 'EPUB',
        title: 'Book',
        sourceTitle: 'Book',
        author: 'A',
        createdAt: at,
        updatedAt: at,
        downloadedAt: at,
        deletedAt: null,
        fileSyncDeletionRequestedAt: null,
      });
      local.add(HASH);
    },
    remove(at: number) {
      rows.set(HASH, {
        ...rows.get(HASH)!,
        updatedAt: at,
        deletedAt: at,
        fileSyncDeletionRequestedAt: at,
        downloadedAt: null,
        uploadedAt: null,
      });
      local.delete(HASH);
    },
    shows: () => !!rows.get(HASH) && !rows.get(HASH)!.deletedAt,
  };
};

const server = (): Server => ({ files: new Map(), dirs: new Set(), version: 0 });

describe('a book added back reaches the other device', () => {
  test('which only synced while it was deleted', async () => {
    const s = server();
    const a = makeDevice(s, 'a');
    const b = makeDevice(s, 'b');
    a.add(100);
    await a.sync();
    a.remove(200);
    await a.sync();
    await b.sync();
    a.add(300);
    await a.sync();
    await b.sync();
    expect(b.shows()).toBe(true);
  });

  test('which had it, and took the deletion', async () => {
    const s = server();
    const a = makeDevice(s, 'a');
    const b = makeDevice(s, 'b');
    a.add(100);
    await a.sync();
    await b.sync();
    a.remove(200);
    await a.sync();
    await b.sync();
    a.add(300);
    await a.sync();
    await b.sync();
    expect(b.shows()).toBe(true);
  });

  test('after two rounds, syncing in between each step', async () => {
    const s = server();
    const a = makeDevice(s, 'a');
    const b = makeDevice(s, 'b');
    for (const at of [100, 300]) {
      a.add(at);
      await a.sync();
      a.remove(at + 100);
      await a.sync();
      await b.sync();
      await a.sync();
    }
    a.add(500);
    await b.sync();
    await a.sync();
    await b.sync();
    await a.sync();
    await b.sync();
    expect(b.shows()).toBe(true);
  });
});

vi.spyOn(console, 'warn').mockImplementation(() => {});
