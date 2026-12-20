import type { AppService } from '@/types/system';
import type { Book } from '@/types/book';
import { downloadFile } from '@/libs/storage';
import { useLibraryStore } from '@/store/libraryStore';
import { uniqueId } from '@/utils/misc';
import { classicDownloads, inLibrary, type Classic } from './classics';

export type AddClassicResult =
  | { status: 'added'; book: Book }
  | { status: 'exists' }
  | { status: 'failed' };

// Books download side by side but join the library one at a time: each one
// reads the list, adds to it and writes it back, so two at once lose a book.
let lastImport: Promise<unknown> = Promise.resolve();

const importInTurn = (appService: AppService, classic: Classic, file: string) => {
  const next = lastImport.then(async () => {
    const { library, setLibrary } = useLibraryStore.getState();
    const book = await appService.importBook(file, library);
    if (!book) return null;
    // Files from elsewhere often carry a file name or nothing as their title.
    if (classic.source) {
      book.title = classic.title;
      book.author = classic.author;
    }
    // A new array: importBook adds to the one it was given, and the same array
    // set again would show nothing new on the shelf and start no sync.
    setLibrary([...library]);
    await appService.saveLibraryBooks(library);
    return book;
  });
  // One bad file must not stop the books waiting behind it.
  lastImport = next.catch(() => {});
  return next;
};

/**
 * Download one of the free books and put it in the library. Each place it can
 * come from is tried in turn: a file that fails to download or is not a readable
 * book (a mirror's error page, a cut-off file) counts as a miss, not a book.
 */
export const addClassic = async (
  appService: AppService,
  classic: Classic,
  onProgress?: (fraction: number) => void,
): Promise<AddClassicResult> => {
  if (inLibrary(classic, useLibraryStore.getState().library)) return { status: 'exists' };

  for (const url of classicDownloads(classic)) {
    const format = classic.source?.format ?? 'epub';
    const dst = await appService.resolveFilePath(`${uniqueId()}.${format}`, 'Cache');
    try {
      await downloadFile({
        appService,
        dst,
        cfp: '',
        url,
        headers: { 'User-Agent': 'BookCubby/1.0 (free books)', Accept: '*/*' },
        singleThreaded: true,
        onProgress: ({ progress, total }) => onProgress?.(total ? progress / total : 0),
      });
      const book = await importInTurn(appService, classic, dst);
      if (!book) continue;
      return { status: 'added', book };
    } catch (error) {
      console.warn('[classics] download failed', url, error instanceof Error ? error.message : '');
    } finally {
      await appService.deleteFile(dst, 'None').catch(() => {});
    }
  }
  return { status: 'failed' };
};
