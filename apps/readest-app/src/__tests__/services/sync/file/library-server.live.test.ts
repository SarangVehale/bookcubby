// @vitest-environment node
/**
 * The app's own WebDAV client and sync engine against the real "this device is
 * the server" implementation. Skipped unless a server is running:
 * selfhosted/test_library_server.sh builds one, starts it and runs this.
 */
import { describe, expect, test, vi } from 'vitest';

import type { Book, BookConfig } from '@/types/book';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { LocalStore } from '@/services/sync/file/localStore';
import { createWebDAVProvider } from '@/services/sync/providers/webdav/WebDAVProvider';
import type { WebDAVSettings } from '@/types/settings';

// Outside the app there is no window or native HTTP bridge; Node's fetch stands in.
vi.hoisted(() => vi.stubGlobal('window', { fetch: globalThis.fetch.bind(globalThis) }));
vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
}));

const url = process.env['LIBRARY_SERVER_URL'];
const password = process.env['LIBRARY_SERVER_PASSWORD'] ?? '';

const settings = (overrides: Partial<WebDAVSettings> = {}) =>
  ({
    serverUrl: url!,
    username: 'bookcubby',
    password,
    rootPath: '/',
    ...overrides,
  }) as WebDAVSettings;

const HASH = 'a1b2c3';
const book = (overrides: Partial<Book> = {}): Book => ({
  hash: HASH,
  format: 'EPUB',
  title: 'Émile & the “Moon” <draft> 100%',
  sourceTitle: 'Émile & the “Moon” <draft> 100%',
  author: 'A',
  createdAt: 1,
  updatedAt: 100,
  downloadedAt: 100,
  ...overrides,
});

const content = new TextEncoder().encode('not really an epub '.repeat(100_000));

const store = (hasFile: boolean, events: string[] = []): LocalStore => ({
  loadConfig: async () => ({ updatedAt: 100, booknotes: [] }),
  saveBookConfig: async () => {},
  loadBookFile: async () =>
    hasFile ? { bytes: content.slice().buffer, size: content.byteLength } : null,
  resolveLocalBookPath: async () => null,
  saveBookFile: async () => {},
  prepareLocalBookPath: async () => '/local/dst',
  loadBookCover: async () => null,
  saveBookCover: async () => {},
  addBookToLibrary: async (b) => void events.push(`add:${b.hash}`),
  updateBookMetadata: async () => {},
  deleteBookLocally: async (b) => void events.push(`delete:${b.hash}`),
  markBooksUploaded: async () => {},
});

const sync = async (
  row: Book[],
  local: LocalStore,
  provider = createWebDAVProvider(settings()),
) => {
  const started = Date.now();
  const result = await new FileSyncEngine(provider, local).syncLibrary(row, {
    strategy: 'silent',
    syncBooks: true,
    deviceId: 'd',
  });
  process.stdout.write(`sync took ${Date.now() - started} ms\n`);
  return result;
};

const bookDir = `/Readest/books/${HASH}`;

describe.skipIf(!url)('the built-in library server', () => {
  test('upload, deliver to a second device, delete with its files', async () => {
    const provider = createWebDAVProvider(settings());
    const first = await sync([book()], store(true));
    expect(first.failures).toBe(0);
    expect(first.booksSynced).toBe(1);

    const files = (await provider.list(bookDir)).filter((e) => !e.isDirectory);
    const uploaded = files.find((e) => e.name.endsWith('.epub'))!;
    expect(uploaded.size).toBe(content.byteLength);
    expect((await provider.head(uploaded.path))?.size).toBe(content.byteLength);
    const downloaded = Buffer.from((await provider.readBinary(uploaded.path))!);
    expect(downloaded.equals(Buffer.from(content))).toBe(true);

    const events: string[] = [];
    const second = await sync([], store(false, events));
    expect(second.failures).toBe(0);
    expect(events).toContain(`add:${HASH}`);

    const deleted = book({ updatedAt: 300, deletedAt: 300, fileSyncDeletionRequestedAt: 300 });
    await sync([deleted], store(false));
    await sync([deleted], store(false));
    expect(await provider.list('/Readest/books')).toEqual([]);

    const later: string[] = [];
    await sync([book()], store(true, later));
    expect(later).toContain(`delete:${HASH}`);
  });

  // Two devices sharing one library: where each stopped reading follows the
  // other, newest wins, in both directions.
  test('reading progress moves between devices both ways', async () => {
    const id = 'progress1';
    const row = (updatedAt: number, overrides: Partial<Book> = {}) =>
      book({ hash: id, updatedAt, downloadedAt: updatedAt, ...overrides });
    const saved = { a: [] as BookConfig[], b: [] as BookConfig[] };
    const device = (name: 'a' | 'b', config: BookConfig, hasFile: boolean): LocalStore => ({
      ...store(hasFile),
      loadConfig: async () => config,
      saveBookConfig: async (_book, merged) => void saved[name].push(merged),
    });
    const provider = createWebDAVProvider(settings());

    // A reads to page 5 and syncs; B has never seen the book.
    await sync(
      [row(100)],
      device('a', { updatedAt: 100, progress: [5, 100], booknotes: [] }, true),
    );
    await sync([], device('b', { updatedAt: 0, booknotes: [] }, false));
    expect(saved.b.at(-1)?.progress).toEqual([5, 100]);

    // B continues to page 9 later, A has not moved: A learns it.
    await sync(
      [row(200)],
      device('b', { updatedAt: 200, progress: [9, 100], booknotes: [] }, false),
    );
    await sync(
      [row(100)],
      device('a', { updatedAt: 100, progress: [5, 100], booknotes: [] }, true),
    );
    expect(saved.a.at(-1)?.progress).toEqual([9, 100]);

    // And the reverse: A, now newer, moves on and B follows.
    await sync(
      [row(300)],
      device('a', { updatedAt: 300, progress: [20, 100], booknotes: [] }, true),
    );
    await sync(
      [row(200)],
      device('b', { updatedAt: 200, progress: [9, 100], booknotes: [] }, false),
    );
    expect(saved.b.at(-1)?.progress).toEqual([20, 100]);
    await provider.deleteDir(`/Readest/books/${id}`);
  });

  test('behaves like WebDAV where the client depends on it', async () => {
    const provider = createWebDAVProvider(settings());
    await expect(provider.writeText('/missing/parent/x.json', '{}')).rejects.toMatchObject({
      status: 409,
    });
    await provider.ensureDir(['/etag-test']);
    await provider.ensureDir(['/etag-test']);

    await provider.writeText('/etag-test/library.json', '{"a":1}');
    const before = (await provider.head('/etag-test/library.json'))!.etag;
    await provider.writeText('/etag-test/library.json', '{"a":2}');
    const after = (await provider.head('/etag-test/library.json'))!.etag;
    expect(before).toBeTruthy();
    expect(after).not.toBe(before);
    expect(await provider.readText('/etag-test/library.json')).toBe('{"a":2}');

    expect(await provider.readText('/etag-test/none')).toBeNull();
    expect(await provider.head('/etag-test/none')).toBeNull();
    await provider.deleteDir('/etag-test');
    await provider.deleteDir('/etag-test');
  });

  test('rejects a wrong password', async () => {
    const provider = createWebDAVProvider(settings({ password: 'wrong' }));
    await expect(provider.readText('/Readest/library.json')).rejects.toMatchObject({
      code: 'AUTH_FAILED',
    });
  });

  test('never offers ranged downloads, and ignores a range request', async () => {
    const auth = `Basic ${Buffer.from(`bookcubby:${password}`).toString('base64')}`;
    await fetch(`${url}/ranged.bin`, {
      method: 'PUT',
      headers: { Authorization: auth },
      body: '0123456789',
    });
    const response = await fetch(`${url}/ranged.bin`, {
      headers: { Authorization: auth, Range: 'bytes=0-0' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('accept-ranges')).toBeNull();
    expect(await response.text()).toBe('0123456789');
  });

  test('an upload that is cut off leaves nothing behind', async () => {
    const auth = `Basic ${Buffer.from(`bookcubby:${password}`).toString('base64')}`;
    const { connect } = await import('node:net');
    const { hostname, port } = new URL(url!);
    await new Promise<void>((resolve) => {
      const socket = connect(Number(port), hostname, () => {
        socket.write(
          `PUT /cut.bin HTTP/1.1\r\nHost: ${hostname}:${port}\r\nAuthorization: ${auth}\r\n` +
            'Content-Length: 1000\r\n\r\nonly this much',
          () =>
            setTimeout(() => {
              socket.destroy();
              resolve();
            }, 300),
        );
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const provider = createWebDAVProvider(settings());
    expect(await provider.head('/cut.bin')).toBeNull();
    expect((await provider.list('/')).map((e) => e.name)).not.toContain('cut.bin');
  });

  test('a conditional write is refused when the file changed, and only one of two racing writers wins', async () => {
    const provider = createWebDAVProvider(settings(), { conditionalWrites: true });
    await provider.ensureDir(['/cond-test']);
    const path = '/cond-test/library.json';
    await provider.writeText(path, '{"v":0}');
    const read = (await provider.head(path))!.etag!;

    // The version that was read is replaced.
    await provider.writeText(path, '{"v":1}', undefined, { ifMatch: read });
    // The same ETag again is now stale.
    await expect(
      provider.writeText(path, '{"v":2}', undefined, { ifMatch: read }),
    ).rejects.toMatchObject({ code: 'PRECONDITION', status: 412 });
    expect(await provider.readText(path)).toBe('{"v":1}');

    // Two writers that both read the same version: exactly one gets in.
    const current = (await provider.head(path))!.etag!;
    const outcomes = await Promise.allSettled(
      ['a', 'b', 'c', 'd'].map((who) =>
        provider.writeText(path, JSON.stringify({ who }), undefined, { ifMatch: current }),
      ),
    );
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((o) => o.status === 'rejected')).toHaveLength(3);

    // A server that is not one of this app's devices is never sent the header.
    const plain = createWebDAVProvider(settings());
    await plain.writeText(path, '{"plain":true}', undefined, { ifMatch: '"stale"' });
    expect(await plain.readText(path)).toBe('{"plain":true}');

    // Nothing to compare with: a missing file is not "unchanged".
    await expect(
      provider.writeText('/cond-test/none.json', '{}', undefined, { ifMatch: '"x"' }),
    ).rejects.toMatchObject({ code: 'PRECONDITION' });
    await provider.deleteDir('/cond-test');
  });

  test('two devices syncing this server at the same moment lose nothing', async () => {
    const provider = () => createWebDAVProvider(settings(), { conditionalWrites: true });
    const device = (hash: string, title: string) => {
      const mine = { ...book({ hash, title, sourceTitle: title }), updatedAt: 200 };
      const engine = new FileSyncEngine(provider(), store(true));
      return () =>
        engine.syncLibrary([mine], {
          strategy: 'silent',
          syncBooks: true,
          fullSync: false,
          concurrency: 2,
          deviceId: `device-${hash}`,
        });
    };
    const runs = [
      device('race0001', 'One'),
      device('race0002', 'Two'),
      device('race0003', 'Three'),
    ];
    // Conflicts are refused, then each runs again, as a pass does.
    const first = await Promise.all(runs.map((run) => run()));
    for (let i = 0; i < runs.length; i++) {
      if (first[i]!.indexConflict) await runs[i]!();
    }
    await runs[0]!();
    const index = JSON.parse((await provider().readText('/Readest/library.json'))!);
    const titles = index.books.map((b: Book) => b.title);
    for (const title of ['One', 'Two', 'Three']) expect(titles).toContain(title);
  });

  test('device entries are written, listed and read back through the real server', async () => {
    const { parseMeshEntry, serializeMeshEntry, MESH_DIR, meshEntryPath } = await import(
      '@/services/sync/host/meshEntry'
    );
    const { listDirectory, getFile, putFile, ensureDirectory } = await import(
      '@/services/sync/providers/webdav/client'
    );
    const config = { serverUrl: url!, username: 'bookcubby', password };
    const entry = {
      id: 'device-live-0001',
      name: 'Live “device” 100%',
      urls: ['http://100.64.0.5:47321'],
      username: 'bookcubby',
      password: 'live-password-123',
      updatedAt: 42,
    };
    await ensureDirectory(config, ['/Readest', MESH_DIR]);
    await putFile(config, meshEntryPath(entry.id), serializeMeshEntry(entry));
    const names = (await listDirectory(config, MESH_DIR)).map((e) => e.name);
    expect(names).toContain('device-live-0001.json');
    expect(parseMeshEntry(await getFile(config, meshEntryPath(entry.id)))).toEqual(entry);
  });
});
