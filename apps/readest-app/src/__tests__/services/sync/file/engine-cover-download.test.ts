// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import type { Book } from '@/types/book';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';

const book = { hash: 'h1', format: 'CBZ', title: 'Comic', author: 'A' } as Book;

const setup = (hasCover: boolean, withStream = true) => {
  const downloadStream = vi.fn(async () => true);
  const provider = {
    rootPath: '/',
    list: vi.fn(async () => [{ name: 'Comic.cbz', path: '/f/Comic.cbz', isDirectory: false }]),
    head: vi.fn(async () => (hasCover ? { size: 6_122_233 } : null)),
    readBinary: vi.fn(async () => (hasCover ? new ArrayBuffer(8) : null)),
    readText: vi.fn(async () => null),
    ...(withStream ? { downloadStream } : {}),
  } as unknown as FileSyncProvider;
  const store = {
    prepareLocalBookPath: vi.fn(async () => '/books/h1/Comic.cbz'),
    prepareLocalCoverPath: vi.fn(async () => '/books/h1/cover.png'),
    saveBookFile: vi.fn(async () => {}),
    saveBookCover: vi.fn(async () => {}),
    loadConfig: vi.fn(async () => null),
    saveBookConfig: vi.fn(async () => {}),
  } as unknown as LocalStore;
  return { provider, store, downloadStream, engine: new FileSyncEngine(provider, store) };
};

// Receiving a full comic page into memory can end a 32-bit Android app.
describe('downloading a cover', () => {
  test('streams it to disk without reading it', async () => {
    const { engine, provider, store, downloadStream } = setup(true);
    expect(await engine.downloadBookFile(book)).toBe(true);
    expect(downloadStream).toHaveBeenCalledWith(
      expect.stringMatching(/cover\.png$/),
      '/books/h1/cover.png',
    );
    expect(provider.readBinary).not.toHaveBeenCalled();
    expect(store.saveBookCover).not.toHaveBeenCalled();
  });

  test('asks for nothing where the remote has no cover', async () => {
    const { engine, downloadStream, store } = setup(false);
    expect(await engine.downloadBookFile(book)).toBe(true);
    expect(downloadStream).toHaveBeenCalledTimes(1);
    expect(store.prepareLocalCoverPath).not.toHaveBeenCalled();
  });

  test('keeps the bytes path where nothing can stream', async () => {
    const { engine, store } = setup(true, false);
    expect(await engine.downloadBookFile(book)).toBe(true);
    expect(store.saveBookCover).toHaveBeenCalledTimes(1);
  });
});
