import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CLASSICS,
  CLASSICS_MIRRORS,
  GENRES,
  classicCoverUrl,
  classicDownloads,
  classicEpubUrl,
  genreOf,
  inLibrary,
  mixedByGenre,
} from '@/services/catalog/classics';

const downloadFile = vi.fn();
vi.mock('@/libs/storage', () => ({ downloadFile: (...a: unknown[]) => downloadFile(...a) }));
let library: { title: string; deletedAt?: number | null }[] = [];
const setLibrary = vi.fn();
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: { getState: () => ({ library, setLibrary }) },
}));

const { addClassic } = await import('@/services/catalog/addClassic');

const dracula = CLASSICS.find((c) => c.title === 'Dracula')!;
const pride = CLASSICS.find((c) => c.id === 1342)!;

describe('the list', () => {
  it('has well-formed, unique entries', () => {
    expect(CLASSICS.length).toBeGreaterThanOrEqual(30);
    const ids = CLASSICS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const titles = CLASSICS.map((c) => c.title.toLowerCase());
    expect(new Set(titles).size).toBe(titles.length);
    // No subject is left looking empty.
    for (const genre of GENRES.filter((g) => g !== 'Comics')) {
      expect(CLASSICS.filter((c) => genreOf(c) === genre).length).toBeGreaterThanOrEqual(3);
    }
    for (const c of CLASSICS) {
      expect(Number.isInteger(c.id) && c.id > 0).toBe(true);
      expect(c.title.length).toBeGreaterThan(1);
      expect(c.author.length).toBeGreaterThan(1);
    }
  });

  it('points at the mirrors, with the lighter edition for the huge illustrated ones', () => {
    expect(classicEpubUrl(dracula)).toBe(
      'https://gutenberg.pglaf.org/cache/epub/345/pg345-images.epub',
    );
    expect(classicEpubUrl(pride)).toBe('https://gutenberg.pglaf.org/cache/epub/1342/pg1342.epub');
    expect(classicEpubUrl(dracula, 'https://aleph.pglaf.org')).toContain('aleph.pglaf.org');
    expect(classicCoverUrl(dracula)).toBe(
      'https://gutenberg.pglaf.org/cache/epub/345/pg345.cover.medium.jpg',
    );
    expect(CLASSICS_MIRRORS.length).toBeGreaterThanOrEqual(2);
  });
});

describe('subjects and other sources', () => {
  it('offers many subjects, mixed at the top of the list', () => {
    expect(new Set(CLASSICS.map(genreOf))).toEqual(new Set(GENRES));
    const mixed = mixedByGenre();
    expect(mixed).toHaveLength(CLASSICS.length);
    expect(new Set(mixed.slice(0, 8).map(genreOf)).size).toBe(8);
  });

  it('fetches a book from elsewhere only from where it is given away', () => {
    for (const c of CLASSICS.filter((c) => c.source)) {
      expect(classicDownloads(c)).toEqual([c.source!.url]);
      expect(c.source!.url.startsWith('https://')).toBe(true);
      expect(c.source!.url.endsWith(`.${c.source!.format}`)).toBe(true);
      expect(c.source!.licence.length).toBeGreaterThan(1);
    }
    expect(classicDownloads(dracula)).toHaveLength(CLASSICS_MIRRORS.length);
  });
});

describe('recognising a book already owned', () => {
  it('matches on the title however it is written', () => {
    expect(inLibrary(dracula, [{ title: 'Dracula' }])).toBe(true);
    expect(inLibrary(dracula, [{ title: 'DRACULA!' }])).toBe(true);
    expect(inLibrary(pride, [{ title: 'Pride and Prejudice' }])).toBe(true);
    const moby = CLASSICS.find((c) => c.id === 2701)!;
    expect(inLibrary(moby, [{ title: 'Moby Dick; Or, The Whale' }])).toBe(true);
    const odyssey = CLASSICS.find((c) => c.id === 1727)!;
    expect(inLibrary(odyssey, [{ title: 'The Odyssey' }])).toBe(true);
  });

  it('does not match other books, or one that was deleted', () => {
    expect(inLibrary(dracula, [{ title: 'Dracula’s Guest and Other Stories' }])).toBe(false);
    expect(inLibrary(dracula, [{ title: 'Frankenstein' }])).toBe(false);
    expect(inLibrary(dracula, [{ title: 'Dracula', deletedAt: 5 }])).toBe(false);
    expect(inLibrary(dracula, [])).toBe(false);
  });
});

describe('adding a classic', () => {
  const book = { hash: 'abc', title: 'Dracula' };
  const importBook = vi.fn();
  const saveLibraryBooks = vi.fn(async () => {});
  const deleteFile = vi.fn(async () => {});
  const appService = {
    resolveFilePath: async (name: string) => `/cache/${name}`,
    importBook,
    saveLibraryBooks,
    deleteFile,
  } as never;

  beforeEach(() => {
    vi.clearAllMocks();
    library = [];
    downloadFile.mockResolvedValue({});
    importBook.mockResolvedValue(book);
  });

  it('downloads from the first mirror, imports, saves, and cleans up', async () => {
    const fractions: number[] = [];
    downloadFile.mockImplementation(
      async (args: { onProgress: (p: { progress: number; total: number }) => void }) => {
        args.onProgress({ progress: 50, total: 100 });
      },
    );
    const result = await addClassic(appService, dracula, (f) => fractions.push(f));
    expect(result).toEqual({ status: 'added', book });
    expect(downloadFile).toHaveBeenCalledTimes(1);
    expect((downloadFile.mock.calls[0]![0] as { url: string }).url).toBe(classicEpubUrl(dracula));
    expect(fractions).toEqual([0.5]);
    expect(setLibrary).toHaveBeenCalledTimes(1);
    // The shelf and sync notice a change only through a new array.
    expect(setLibrary.mock.calls[0]![0]).not.toBe(library);
    expect(saveLibraryBooks).toHaveBeenCalledTimes(1);
    expect(deleteFile).toHaveBeenCalledTimes(1);
  });

  it('tries the next mirror when a download fails or the file is not a book', async () => {
    downloadFile.mockRejectedValueOnce(new Error('503'));
    const result = await addClassic(appService, dracula);
    expect(result.status).toBe('added');
    expect(downloadFile).toHaveBeenCalledTimes(2);
    expect((downloadFile.mock.calls[1]![0] as { url: string }).url).toContain('aleph.pglaf.org');

    vi.clearAllMocks();
    importBook.mockRejectedValueOnce(new Error('End of central directory not found'));
    importBook.mockResolvedValueOnce(book);
    expect((await addClassic(appService, dracula)).status).toBe('added');
    expect(downloadFile).toHaveBeenCalledTimes(2);
  });

  it('fails, adding nothing, when every mirror fails', async () => {
    downloadFile.mockRejectedValue(new Error('down'));
    expect(await addClassic(appService, dracula)).toEqual({ status: 'failed' });
    expect(setLibrary).not.toHaveBeenCalled();
    expect(saveLibraryBooks).not.toHaveBeenCalled();
    expect(deleteFile).toHaveBeenCalledTimes(CLASSICS_MIRRORS.length);
  });

  // Found on an emulator: of three quick taps, one book never reached the shelf.
  it('keeps every book when several are added at once', async () => {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const moby = CLASSICS.find((c) => c.id === 2701)!;
    const alice = CLASSICS.find((c) => c.title.startsWith('Alice'))!;
    // [download, import] times that make one add finish inside another.
    const times = new Map([
      [moby.id, [0, 30]],
      [pride.id, [0, 5]],
      [alice.id, [10, 40]],
    ]);
    const idOf = (text: string) => [...times.keys()].find((id) => text.includes(`/${id}/`))!;
    const fetched = new Map<string, number>();
    downloadFile.mockImplementation(async (args: { url: string; dst: string }) => {
      fetched.set(args.dst, idOf(args.url));
      await wait(times.get(idOf(args.url))![0]!);
    });
    importBook.mockImplementation(async (dst: string, books: unknown[]) => {
      const id = fetched.get(dst)!;
      await wait(times.get(id)![1]!);
      const added = { hash: String(id), title: String(id) };
      books.push(added);
      return added;
    });
    setLibrary.mockImplementation((books: unknown[]) => {
      library = books as typeof library;
    });

    await Promise.all([moby, pride, alice].map((c) => addClassic(appService, c)));

    expect(library.map((b) => b.title).sort()).toEqual(
      [moby.id, pride.id, alice.id].map(String).sort(),
    );
  });

  it('does not download a book that is already there', async () => {
    library = [{ title: 'Dracula' }];
    expect(await addClassic(appService, dracula)).toEqual({ status: 'exists' });
    expect(downloadFile).not.toHaveBeenCalled();
  });
});
