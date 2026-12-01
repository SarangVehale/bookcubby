import { describe, expect, test, vi } from 'vitest';

import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import type { SystemSettings } from '@/types/settings';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import { createAppLocalStore } from '@/services/sync/file/appLocalStore';

/**
 * The app's loader answers a missing config with defaults stamped "now". Built
 * on those, a newly discovered book would claim a newer reading position than
 * the device it came from.
 */

const book = { hash: 'h1', format: 'EPUB', title: 'Book', author: 'A' } as Book;

const storeFor = (file: string | null) =>
  createAppLocalStore({
    appService: {
      exists: async () => file !== null,
      readFile: async () => file,
      loadBookConfig: async () => ({ updatedAt: Date.now(), booknotes: [] }),
    } as unknown as AppService,
    settings: {} as SystemSettings,
    envConfig: {} as never,
  });

describe('the config actually saved on this device', () => {
  test.each([
    ['there is no file', null],
    ['the file is unreadable', '{ half'],
  ])('is none when %s', async (_name, file) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await storeFor(file).loadStoredConfig!(book)).toBeNull();
  });

  test('keeps the time it was saved with, not the time it was read', async () => {
    const config = await storeFor('{"updatedAt":100}').loadStoredConfig!(book);

    expect(config!.updatedAt).toBe(100);
  });

  test("a newly discovered book keeps the sender's reading time", async () => {
    const provider = {
      rootPath: '/',
      readText: async () =>
        JSON.stringify({
          schemaVersion: 1,
          bookHash: 'h1',
          updatedAt: 500,
          writerDeviceId: 'other',
          config: { updatedAt: 500 },
          booknotes: [],
        }),
    } as unknown as FileSyncProvider;
    const store = storeFor(null);
    const engine = new FileSyncEngine(provider, store);

    const base = (await store.loadStoredConfig!(book)) ?? { updatedAt: 0, booknotes: [] };
    const pulled = await engine.pullBookConfig(book, base);

    expect(pulled.mergedConfig!.updatedAt).toBe(500);
  });
});
