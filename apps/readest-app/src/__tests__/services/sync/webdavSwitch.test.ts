import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Book } from '@/types/book';

const updateBooks = vi.fn(async (_env: unknown, _books: Book[]) => {});
let library: Book[] = [];

vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: {
    getState: () => ({ library, libraryLoaded: true, setLibrary: () => {}, updateBooks }),
  },
}));

const { countServerOnlyBooks, forgetServerCopies } = await import('@/services/sync/webdavSwitch');

const book = (hash: string, overrides: Partial<Book>) => ({ hash, ...overrides }) as Book;
const env = { getAppService: async () => ({}) } as unknown as Parameters<
  typeof forgetServerCopies
>[0];

beforeEach(() => {
  updateBooks.mockClear();
  library = [
    book('held-and-backed-up', { downloadedAt: 1, uploadedAt: 2 }),
    book('server-only', { uploadedAt: 2 }),
    book('held-only', { downloadedAt: 1 }),
    book('deleted', { downloadedAt: 1, uploadedAt: 2, deletedAt: 3 }),
  ];
});

describe('moving to another server', () => {
  test('counts the books that would be left behind', () => {
    expect(countServerOnlyBooks(library)).toBe(1);
  });

  test('only held books stop counting as backed up', async () => {
    await forgetServerCopies(env);

    expect(updateBooks.mock.calls[0]![1]).toEqual([
      { hash: 'held-and-backed-up', downloadedAt: 1, uploadedAt: null },
    ]);
  });
});
