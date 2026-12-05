// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import type { Book } from '@/types/book';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';

const book = { hash: 'h1', format: 'CBZ', title: 'Comic', author: 'A' } as Book;
const SIZE = 6_122_233;

const setup = (remoteSize: number | null, withStream = true) => {
  const uploadStream = vi.fn(async () => true);
  const provider = {
    rootPath: '/',
    head: vi.fn(async () => (remoteSize === null ? null : { size: remoteSize })),
    writeBinary: vi.fn(async () => {}),
    ensureDir: vi.fn(async () => {}),
    ...(withStream ? { uploadStream } : {}),
  } as unknown as FileSyncProvider;
  const store = {
    loadBookCover: vi.fn(async () => ({ bytes: new ArrayBuffer(8), size: 8 })),
    resolveLocalCoverPath: vi.fn(async () => ({ path: '/books/h1/cover.png', size: SIZE })),
  } as unknown as LocalStore;
  return { provider, store, uploadStream, engine: new FileSyncEngine(provider, store) };
};

// A full comic page held in memory and sent as a request body ends a 32-bit
// Android app, again at every sync until the upload gets through.
describe('uploading a cover', () => {
  test('streams it from disk without reading it', async () => {
    const { engine, provider, store, uploadStream } = setup(null);
    expect(await engine.pushBookCover(book)).toEqual({ uploaded: true });
    expect(uploadStream).toHaveBeenCalledWith(
      expect.stringMatching(/cover\.png$/),
      '/books/h1/cover.png',
    );
    expect(store.loadBookCover).not.toHaveBeenCalled();
    expect(provider.writeBinary).not.toHaveBeenCalled();
  });

  test('leaves a matching remote cover alone', async () => {
    const { engine, uploadStream } = setup(SIZE);
    expect(await engine.pushBookCover(book)).toEqual({ uploaded: false, reason: 'remote-matches' });
    expect(uploadStream).not.toHaveBeenCalled();
  });

  test('tries once more, then reports the failure', async () => {
    const { engine, uploadStream } = setup(null);
    uploadStream.mockResolvedValueOnce(false);
    expect(await engine.pushBookCover(book)).toEqual({ uploaded: true });
    uploadStream.mockResolvedValue(false);
    await expect(engine.pushBookCover(book)).rejects.toThrow('Streaming upload failed');
  });

  test('sends the bytes where nothing can stream', async () => {
    const { engine, provider } = setup(null, false);
    expect(await engine.pushBookCover(book)).toEqual({ uploaded: true });
    expect(provider.writeBinary).toHaveBeenCalledTimes(1);
  });
});
