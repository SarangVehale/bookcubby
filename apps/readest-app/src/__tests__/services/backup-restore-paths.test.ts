// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { restoreFromBackupZip } from '@/services/backupService';
import type { AppService } from '@/types/system';

const HASH = '6afdd0136531fbe028e0503a14ba234c';
const book = (hash: string) => ({ hash, title: hash, format: 'EPUB', updatedAt: 1, createdAt: 1 });

describe('restoring a hostile backup', () => {
  it('writes nothing outside the folder of a book', async () => {
    const zip = new ZipWriter(new BlobWriter());
    await zip.add('library.json', new TextReader(JSON.stringify([book(HASH), book('..')])));
    await zip.add(`${HASH}/cover.png`, new TextReader('cover'));
    await zip.add(`${HASH}/../../outside`, new TextReader('no'));
    await zip.add(`${HASH}/..\\..\\outside`, new TextReader('no'));
    await zip.add('../outside', new TextReader('no'));
    const blob = await zip.close();

    const written: string[] = [];
    const createDir = vi.fn(async () => {});
    const saveLibraryBooks = vi.fn(async (_books: { hash: string }[]) => {});
    const appService = {
      loadLibraryBooks: async () => [],
      saveLibraryBooks,
      exists: async () => false,
      createDir,
      writeFile: async (name: string) => {
        written.push(name);
      },
    } as unknown as AppService;

    await restoreFromBackupZip(appService, blob);

    expect(written).toEqual([`${HASH}/cover.png`]);
    expect(createDir.mock.calls).toEqual([[HASH, 'Books']]);
    expect(saveLibraryBooks.mock.calls[0]![0].map((b) => b.hash)).toEqual([HASH]);
  });
});
