// @vitest-environment node
import { describe, expect, test } from 'vitest';

import type { Book } from '@/types/book';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { FileHead, FileSyncProvider } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';

const book = { hash: 'abc123', format: 'EPUB', title: 'T', sourceTitle: 'T', author: 'A' } as Book;

const engine = (head: () => Promise<FileHead | null>, local: { size: number } | null) =>
  new FileSyncEngine(
    { rootPath: '/', head } as unknown as FileSyncProvider,
    {
      resolveLocalBookPath: async () => (local ? { path: '/x', ...local } : null),
    } as unknown as LocalStore,
  );

describe('whether a server holds the same file as this device', () => {
  test('only when the sizes match', async () => {
    expect(await engine(async () => ({ size: 100 }), { size: 100 }).remoteHoldsBookFile(book)).toBe(
      true,
    );
    expect(await engine(async () => ({ size: 99 }), { size: 100 }).remoteHoldsBookFile(book)).toBe(
      false,
    );
  });

  test.each([
    ['the server has no such file', async () => null, { size: 100 }],
    ['the server reports no size', async () => ({}), { size: 100 }],
    ['an empty file', async () => ({ size: 0 }), { size: 0 }],
    ['this device has no file to compare', async () => ({ size: 100 }), null],
    [
      'the request fails',
      async (): Promise<FileHead | null> => {
        throw new Error('network');
      },
      { size: 100 },
    ],
  ])('is no when %s', async (_name, head, local) => {
    expect(await engine(head, local).remoteHoldsBookFile(book)).toBe(false);
  });
});
