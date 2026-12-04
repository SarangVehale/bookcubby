/**
 * Export the notes and highlights of many books at once: one Markdown file per
 * book and one JSON file with everything, in a single zip. The reader's own
 * export groups notes by chapter and needs the book open; this one works from
 * the library, so chapters are not named and notes follow their order in the book.
 */
import type { Book, BookNote } from '@/types/book';
import type { AppService } from '@/types/system';
import type { SystemSettings } from '@/types/settings';
import { makeSafeFilename } from '@/utils/misc';
import { configureZip } from '@/utils/zip';

export const NOTES_EXPORT_MIME = 'application/zip';

const EXPORTED_TYPES: BookNote['type'][] = ['annotation', 'excerpt', 'bookmark'];

/** Notes worth exporting: live, of a kind that carries something to read. */
export const exportableNotes = (notes: BookNote[] | undefined): BookNote[] =>
  (notes ?? [])
    .filter((n) => !n.deletedAt && EXPORTED_TYPES.includes(n.type) && (n.text || n.note))
    .sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.createdAt - b.createdAt);

const quote = (text: string) =>
  text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

const date = (ms: number | undefined) =>
  ms && Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : '';

/** One book's notes as Markdown. */
export const notesToMarkdown = (
  book: Pick<Book, 'title' | 'author'>,
  notes: BookNote[],
): string => {
  const lines = [`# ${book.title}`, ''];
  if (book.author) lines.push(`*${book.author}*`, '');
  for (const note of notes) {
    const where = note.page ? `p. ${note.page}` : '';
    const when = date(note.createdAt);
    const meta = [where, when].filter(Boolean).join(' · ');
    if (note.text) lines.push(quote(note.text));
    if (note.note) lines.push('', note.text ? `**Note:** ${note.note}` : note.note);
    if (meta) lines.push('', `<sub>${meta}</sub>`);
    lines.push('', '---', '');
  }
  return (
    lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd() + '\n'
  );
};

export interface NotesExportJson {
  version: 1;
  exportedAt: string;
  books: {
    hash: string;
    title: string;
    author: string;
    notes: Pick<
      BookNote,
      | 'id'
      | 'type'
      | 'cfi'
      | 'page'
      | 'text'
      | 'note'
      | 'color'
      | 'style'
      | 'createdAt'
      | 'updatedAt'
    >[];
  }[];
}

export interface NotesExportResult {
  filename: string;
  data: ArrayBuffer;
  books: number;
  notes: number;
}

/** A zip of every selected book's notes, or `null` when none has any. */
export const exportNotesZip = async (
  appService: AppService,
  settings: SystemSettings,
  books: Book[],
  now: Date = new Date(),
): Promise<NotesExportResult | null> => {
  await configureZip();
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter(NOTES_EXPORT_MIME));
  const json: NotesExportJson = { version: 1, exportedAt: now.toISOString(), books: [] };
  const used = new Set<string>();
  let noteCount = 0;

  for (const book of books) {
    if (book.deletedAt) continue;
    let config;
    try {
      config = await appService.loadBookConfig(book, settings);
    } catch {
      continue;
    }
    const notes = exportableNotes(config?.booknotes);
    if (!notes.length) continue;

    let name = makeSafeFilename(book.title || book.hash) || book.hash;
    while (used.has(name.toLowerCase())) name = `${name}-${book.hash.slice(0, 6)}`;
    used.add(name.toLowerCase());

    await writer.add(`${name}.md`, new TextReader(notesToMarkdown(book, notes)));
    json.books.push({
      hash: book.hash,
      title: book.title,
      author: book.author,
      notes: notes.map(
        ({ id, type, cfi, page, text, note, color, style, createdAt, updatedAt }) => ({
          id,
          type,
          cfi,
          page,
          text,
          note,
          color,
          style,
          createdAt,
          updatedAt,
        }),
      ),
    });
    noteCount += notes.length;
  }
  if (!json.books.length) {
    await writer.close();
    return null;
  }
  await writer.add('notes.json', new TextReader(JSON.stringify(json, null, 2)));
  const blob = await writer.close();
  return {
    filename: `notes-${now.toISOString().slice(0, 10)}.zip`,
    data: await blob.arrayBuffer(),
    books: json.books.length,
    notes: noteCount,
  };
};

/** Build the zip, offer it for saving, and tell the person what happened. */
export const runNotesExport = async (
  appService: AppService,
  settings: SystemSettings,
  books: Book[],
  say: (
    type: 'info' | 'warning' | 'success' | 'error',
    key: 'none' | 'saved' | 'failed',
    params?: { filename?: string; books?: number; notes?: number },
  ) => void,
): Promise<void> => {
  try {
    const result = await exportNotesZip(appService, settings, books);
    if (!result) return say('warning', 'none');
    const saved = await appService.saveFile(result.filename, result.data, {
      mimeType: NOTES_EXPORT_MIME,
    });
    if (saved)
      say('success', 'saved', {
        filename: result.filename,
        books: result.books,
        notes: result.notes,
      });
  } catch (error) {
    console.error('Failed to export notes:', error);
    say('error', 'failed');
  }
};

const MAX_NOTES_JSON_BYTES = 50 * 1024 * 1024;

export interface NotesImportResult {
  /** Books that received notes. */
  books: number;
  /** Notes added. */
  added: number;
  /** Books in the file that are not in this library. */
  missing: number;
}

/** A colour or style name or code, never anything longer or stranger. */
const token = (value: unknown) =>
  typeof value === 'string' && /^[#A-Za-z0-9_-]{1,20}$/.test(value) ? value : undefined;

const importedNote = (hash: string, raw: Record<string, unknown>): BookNote | null => {
  if (typeof raw['id'] !== 'string' || !raw['id'] || typeof raw['cfi'] !== 'string') return null;
  const type = raw['type'];
  if (type !== 'annotation' && type !== 'excerpt' && type !== 'bookmark') return null;
  const text = typeof raw['text'] === 'string' ? raw['text'] : undefined;
  const note = typeof raw['note'] === 'string' ? raw['note'] : '';
  if (!text && !note) return null;
  const when = (value: unknown) =>
    Number.isFinite(value) && (value as number) > 0 ? (value as number) : Date.now();
  return {
    bookHash: hash,
    id: raw['id'],
    type,
    cfi: raw['cfi'],
    page: Number.isFinite(raw['page']) ? (raw['page'] as number) : undefined,
    text,
    note,
    color: token(raw['color']) as BookNote['color'],
    style: token(raw['style']) as BookNote['style'],
    createdAt: when(raw['createdAt']),
    updatedAt: when(raw['updatedAt']),
  };
};

/**
 * Put the notes from an export zip back into the books of this library, by book.
 * Notes a book already has (same id) are left alone, so importing twice adds nothing.
 */
export const importNotesZip = async (
  appService: AppService,
  settings: SystemSettings,
  zipFile: Blob,
  library: Book[],
): Promise<NotesImportResult> => {
  await configureZip();
  const { BlobReader, ZipReader } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(zipFile));
  let parsed: unknown;
  try {
    const entry = (await reader.getEntries()).find(
      (e) => !e.directory && e.filename === 'notes.json',
    );
    if (!entry || entry.directory || entry.uncompressedSize > MAX_NOTES_JSON_BYTES) {
      throw new Error('not a notes export');
    }
    // Stop reading at the limit however small the file claims to be.
    const chunks: Uint8Array[] = [];
    let size = 0;
    await entry.getData({
      writable: new WritableStream<Uint8Array>({
        write(chunk) {
          size += chunk.length;
          if (size > MAX_NOTES_JSON_BYTES) throw new Error('not a notes export');
          chunks.push(chunk);
        },
      }),
    });
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } finally {
    await reader.close();
  }
  const books = (parsed as { version?: number; books?: unknown })?.books;
  if ((parsed as { version?: number })?.version !== 1 || !Array.isArray(books)) {
    throw new Error('not a notes export');
  }

  const byHash = new Map(library.filter((b) => !b.deletedAt).map((b) => [b.hash, b] as const));
  const result: NotesImportResult = { books: 0, added: 0, missing: 0 };
  for (const item of books as { hash?: unknown; notes?: unknown }[]) {
    const book = typeof item?.hash === 'string' ? byHash.get(item.hash) : undefined;
    if (!book) {
      result.missing++;
      continue;
    }
    if (!Array.isArray(item.notes)) continue;
    const config = await appService.loadBookConfig(book, settings);
    const have = new Set((config.booknotes ?? []).map((n) => n.id));
    const added = (item.notes as Record<string, unknown>[])
      .map((raw) => importedNote(book.hash, raw ?? {}))
      .filter((n): n is BookNote => {
        // The same id twice in one file is added once.
        if (!n || have.has(n.id)) return false;
        have.add(n.id);
        return true;
      });
    if (!added.length) continue;
    await appService.saveBookConfig(
      book,
      { ...config, booknotes: [...(config.booknotes ?? []), ...added], updatedAt: Date.now() },
      settings,
    );
    result.books++;
    result.added += added.length;
  }
  return result;
};
