// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { BlobReader, TextWriter, ZipReader, type FileEntry } from '@zip.js/zip.js';

import type { Book, BookNote } from '@/types/book';
import {
  exportableNotes,
  exportNotesZip,
  importNotesZip,
  notesToMarkdown,
  runNotesExport,
} from '@/services/export/notesExport';

const note = (over: Partial<BookNote> = {}): BookNote =>
  ({
    id: 'n1',
    type: 'annotation',
    cfi: 'epubcfi(/6/2)',
    text: 'The quick brown fox',
    note: '',
    createdAt: Date.UTC(2026, 11, 1),
    updatedAt: 1,
    ...over,
  }) as BookNote;
const book = (over: Partial<Book> = {}): Book =>
  ({ hash: 'abcdef0123456789', title: 'Fox Tales', author: 'A. Writer', ...over }) as Book;

describe('which notes are exported', () => {
  it('keeps live highlights, notes and bookmarks in book order, and drops the rest', () => {
    const notes = [
      note({ id: 'late', page: 9 }),
      note({ id: 'early', page: 2 }),
      note({ id: 'deleted', deletedAt: 5 }),
      note({ id: 'empty', text: '', note: '' }),
      note({ id: 'notebook', type: 'notebook' }),
      note({ id: 'ink', type: 'ink' }),
    ];
    expect(exportableNotes(notes).map((n) => n.id)).toEqual(['early', 'late']);
    expect(exportableNotes(undefined)).toEqual([]);
  });
});

describe('a book’s notes as Markdown', () => {
  it('quotes the text, adds the note, and says where and when', () => {
    const md = notesToMarkdown(book(), [
      note({ text: 'Line one\nLine two', note: 'Remember this', page: 12 }),
    ]);
    expect(md).toContain('# Fox Tales');
    expect(md).toContain('*A. Writer*');
    expect(md).toContain('> Line one\n> Line two');
    expect(md).toContain('**Note:** Remember this');
    expect(md).toContain('p. 12 · 2026-12-01');
    expect(md.endsWith('\n')).toBe(true);
  });

  it('shows a note with no highlighted text on its own', () => {
    const md = notesToMarkdown(book(), [note({ text: '', note: 'Just a thought' })]);
    expect(md).toContain('Just a thought');
    expect(md).not.toContain('**Note:**');
  });
});

describe('the zip of many books', () => {
  const settings = {} as never;
  const configs: Record<string, BookNote[]> = {
    a1: [note({ id: 'x', text: 'From A' })],
    b2: [],
    c3: [note({ id: 'y', text: 'From C', note: 'mine' })],
  };
  const appService = {
    loadBookConfig: async (b: Book) => {
      if (b.hash === 'bad') throw new Error('unreadable');
      return { booknotes: configs[b.hash] ?? [] };
    },
  } as never;
  const books = [
    book({ hash: 'a1', title: 'Same Title' }),
    book({ hash: 'b2', title: 'No Notes' }),
    book({ hash: 'c3', title: 'Same Title' }),
    book({ hash: 'bad', title: 'Broken' }),
    book({ hash: 'del', title: 'Deleted', deletedAt: 4 }),
  ];

  it('holds one Markdown file per book with notes and one JSON with all of them', async () => {
    const result = await exportNotesZip(
      appService,
      settings,
      books,
      new Date('2026-12-04T10:00:00Z'),
    );
    expect(result).toMatchObject({ filename: 'notes-2026-12-04.zip', books: 2, notes: 2 });
    const reader = new ZipReader(new BlobReader(new Blob([result!.data])));
    const entries = await reader.getEntries();
    const names = entries.map((e) => e.filename).sort();
    expect(names).toHaveLength(3);
    expect(names).toContain('notes.json');
    expect(names.filter((n) => n.endsWith('.md'))).toHaveLength(2);
    const json = JSON.parse(
      await (entries.find((e) => e.filename === 'notes.json') as FileEntry).getData(
        new TextWriter(),
      ),
    );
    expect(json.books.map((b: { hash: string }) => b.hash)).toEqual(['a1', 'c3']);
    await reader.close();
  });

  it('returns nothing when no selected book has notes', async () => {
    expect(await exportNotesZip(appService, settings, [books[1]!, books[3]!])).toBeNull();
  });

  it('tells the person when there is nothing to export, and when it is saved', async () => {
    const said: unknown[][] = [];
    const say = (...args: unknown[]) => void said.push(args);
    await runNotesExport(appService, settings, [books[1]!], say as never);
    expect(said[0]).toEqual(['warning', 'none']);

    const saveFile = async () => true;
    await runNotesExport(
      { ...(appService as object), saveFile } as never,
      settings,
      [books[0]!],
      say as never,
    );
    expect(said[1]![1]).toBe('saved');
  });
});

describe('putting notes back from an export', () => {
  const books = [book({ hash: 'a1', title: 'One' }), book({ hash: 'c3', title: 'Three' })];
  const configs: Record<string, { booknotes: BookNote[]; updatedAt: number }> = {
    a1: { booknotes: [note({ id: 'x', text: 'From A' })], updatedAt: 1 },
    c3: { booknotes: [note({ id: 'y', text: 'From C', note: 'mine' })], updatedAt: 1 },
  };
  const source = {
    loadBookConfig: async (b: Book) => configs[b.hash],
  } as never;

  const fresh = () => {
    const stored: Record<string, { booknotes: BookNote[] }> = {
      a1: { booknotes: [] },
      c3: { booknotes: [note({ id: 'y', text: 'From C', note: 'mine' })] },
    };
    const target = {
      loadBookConfig: async (b: Book) => stored[b.hash] ?? { booknotes: [] },
      saveBookConfig: async (b: Book, c: { booknotes: BookNote[] }) => void (stored[b.hash] = c),
    } as never;
    return { stored, target };
  };

  it('adds the notes a book is missing, once, and leaves what it has', async () => {
    const zip = await exportNotesZip(source, {} as never, books);
    const { stored, target } = fresh();
    const first = await importNotesZip(target, {} as never, new Blob([zip!.data]), books);
    expect(first).toEqual({ books: 1, added: 1, missing: 0 });
    expect(stored['a1']!.booknotes.map((n) => n.id)).toEqual(['x']);
    expect(stored['c3']!.booknotes).toHaveLength(1);
    const again = await importNotesZip(target, {} as never, new Blob([zip!.data]), books);
    expect(again).toEqual({ books: 0, added: 0, missing: 0 });
    expect(stored['a1']!.booknotes).toHaveLength(1);
  });

  it('counts books it does not have, and refuses a zip that is not an export', async () => {
    const zip = await exportNotesZip(source, {} as never, books);
    const { target } = fresh();
    const result = await importNotesZip(target, {} as never, new Blob([zip!.data]), [books[0]!]);
    expect(result).toMatchObject({ missing: 1 });
    await expect(
      importNotesZip(target, {} as never, new Blob(['not a zip']), books),
    ).rejects.toThrow();
  });

  it('adds a note that appears twice in the file once, and ignores odd colour names', async () => {
    const zip = await exportNotesZip(source, {} as never, books);
    const { BlobReader, BlobWriter, TextReader, TextWriter, ZipReader, ZipWriter } = await import(
      '@zip.js/zip.js'
    );
    const reader = new ZipReader(new BlobReader(new Blob([zip!.data])));
    const entry = (await reader.getEntries()).find(
      (e) => e.filename === 'notes.json',
    ) as import('@zip.js/zip.js').FileEntry;
    const json = JSON.parse(await entry.getData(new TextWriter()));
    await reader.close();
    const dup = { ...json.books[0].notes[0], id: 'twice', color: '<script>alert(1)</script>' };
    json.books[0].notes = [dup, dup];
    const writer = new ZipWriter(new BlobWriter('application/zip'));
    await writer.add('notes.json', new TextReader(JSON.stringify(json)));
    const blob = await writer.close();

    const { stored, target } = fresh();
    const done = await importNotesZip(target, {} as never, blob, books);
    expect(done).toEqual({ books: 1, added: 1, missing: 0 });
    expect(stored['a1']!.booknotes).toHaveLength(1);
    expect(stored['a1']!.booknotes[0]!.color).toBeUndefined();
  });
});
