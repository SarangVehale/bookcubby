// @vitest-environment node
import { describe, expect, test } from 'vitest';

import type { Book, BookConfig } from '@/types/book';
import { FileSyncEngine } from '@/services/sync/file/engine';
import { FileSyncError, type FileSyncProvider } from '@/services/sync/file/provider';
import type { LocalStore } from '@/services/sync/file/localStore';
import { buildBookFilePath } from '@/services/sync/file/layout';

/**
 * Three devices, each with its own served copy of the library, syncing with one
 * another the way a mesh pass does: this device's library against one device's
 * copy at a time. Real engine, in-memory servers.
 */

class Copy {
  files = new Map<string, string | ArrayBuffer>();
  dirs = new Set<string>(['/']);
  writes = 0;
  /** Refuse any conditional write made while this is set (a writer got in first). */
  version = new Map<string, number>();
  provider(): FileSyncProvider {
    const etag = (p: string) => `"${p}-${this.version.get(p) ?? 0}"`;
    const bump = (p: string) => this.version.set(p, (this.version.get(p) ?? 0) + 1);
    const children = (path: string) => {
      const prefix = path.endsWith('/') ? path : `${path}/`;
      const names = new Map<string, boolean>();
      for (const key of [...this.files.keys(), ...this.dirs]) {
        if (!key.startsWith(prefix) || key === prefix) continue;
        const rest = key.slice(prefix.length);
        const [head, ...tail] = rest.split('/');
        names.set(head!, names.get(head!) || tail.length > 0 || this.dirs.has(key));
      }
      return [...names].map(([name, isDirectory]) => ({
        name,
        path: `${prefix}${name}`,
        isDirectory,
        size: this.files.has(`${prefix}${name}`)
          ? (this.files.get(`${prefix}${name}`) as string | ArrayBuffer) instanceof ArrayBuffer
            ? (this.files.get(`${prefix}${name}`) as ArrayBuffer).byteLength
            : (this.files.get(`${prefix}${name}`) as string).length
          : undefined,
      }));
    };
    return {
      rootPath: '/',
      readText: async (p) => (this.files.has(p) ? (this.files.get(p) as string) : null),
      readBinary: async (p) => (this.files.has(p) ? (this.files.get(p) as ArrayBuffer) : null),
      head: async (p) => (this.files.has(p) ? { etag: etag(p) } : null),
      list: async (p) => children(p),
      writeText: async (p, body, _type, options) => {
        if (options?.ifMatch && options.ifMatch !== etag(p)) {
          throw new FileSyncError('changed', 'PRECONDITION', 412);
        }
        this.files.set(p, body);
        bump(p);
        this.writes++;
      },
      writeBinary: async (p, body) => {
        this.files.set(p, body);
        bump(p);
      },
      ensureDir: async (paths) => paths.forEach((d) => this.dirs.add(d)),
      deleteDir: async (path) => {
        for (const key of [...this.files.keys()])
          if (key.startsWith(`${path}/`)) this.files.delete(key);
        this.dirs.delete(path);
      },
    };
  }
}

class Device {
  library: Book[] = [];
  held = new Map<string, ArrayBuffer>();
  configs = new Map<string, BookConfig>();
  constructor(readonly id: string) {}

  store(): LocalStore {
    return {
      loadConfig: async (b) => this.configs.get(b.hash) ?? { updatedAt: 0, booknotes: [] },
      loadStoredConfig: async (b) => this.configs.get(b.hash) ?? null,
      saveBookConfig: async (b, c) => void this.configs.set(b.hash, c),
      loadBookFile: async (b) => {
        const bytes = this.held.get(b.hash);
        return bytes ? { bytes, size: bytes.byteLength } : null;
      },
      resolveLocalBookPath: async () => null,
      saveBookFile: async (b, bytes) => void this.held.set(b.hash, bytes),
      prepareLocalBookPath: async () => '/x',
      loadBookCover: async () => null,
      saveBookCover: async () => {},
      addBookToLibrary: async (b) => {
        if (!this.library.some((x) => x.hash === b.hash)) this.library.push(b);
      },
      updateBookMetadata: async (b) => {
        this.library = this.library.map((x) => (x.hash === b.hash ? { ...x, ...b } : x));
      },
      markBooksUploaded: async (hashes, at) => {
        this.library = this.library.map((x) =>
          hashes.includes(x.hash) && !x.uploadedAt ? { ...x, uploadedAt: at } : x,
        );
      },
      deleteBookLocally: async (b) => {
        this.held.delete(b.hash);
        this.library = this.library.map((x) =>
          x.hash === b.hash
            ? { ...x, deletedAt: b.deletedAt ?? Date.now(), downloadedAt: null }
            : x,
        );
      },
    };
  }

  add(hash: string, title: string, at: number) {
    this.library.push({
      hash,
      format: 'EPUB',
      title,
      sourceTitle: title,
      author: 'A',
      createdAt: at,
      updatedAt: at,
      downloadedAt: at,
    });
    this.held.set(hash, new ArrayBuffer(4));
  }

  remove(hash: string, at: number) {
    this.library = this.library.map((b) =>
      b.hash === hash
        ? {
            ...b,
            deletedAt: at,
            updatedAt: at,
            fileSyncDeletionRequestedAt: at,
            downloadedAt: null,
          }
        : b,
    );
    this.held.delete(hash);
  }

  /** Move a book into a shelf (group) or rename its tags, as the library menu does. */
  regroup(hash: string, groupName: string, at: number, tags: string[] = []) {
    this.library = this.library.map((b) =>
      b.hash === hash
        ? { ...b, groupId: `g-${groupName}`, groupName, groupUpdatedAt: at, tags, updatedAt: at }
        : b,
    );
  }

  shelfOf(hash: string) {
    const b = this.library.find((x) => x.hash === hash);
    return { groupName: b?.groupName, tags: b?.tags };
  }

  progress(hash: string, location: string, at: number) {
    this.configs.set(hash, { updatedAt: at, booknotes: [], location } as unknown as BookConfig);
    this.library = this.library.map((b) => (b.hash === hash ? { ...b, updatedAt: at } : b));
  }

  async syncWith(copy: Copy) {
    const engine = new FileSyncEngine(copy.provider(), this.store());
    const options = {
      strategy: 'silent' as const,
      syncBooks: true,
      fullSync: false,
      concurrency: 2,
      deviceId: this.id,
    };
    let result = await engine.syncLibrary(
      this.library.map((b) => ({ ...b })),
      options,
    );
    if (result.indexConflict) {
      result = await engine.syncLibrary(
        this.library.map((b) => ({ ...b })),
        options,
      );
    }
    return result;
  }

  titles() {
    return this.library
      .filter((b) => !b.deletedAt)
      .map((b) => b.title)
      .sort();
  }
}

/** One pass of a device: its own copy, then each other device's, then its own again. */
const pass = async (device: Device, own: Copy, others: Copy[]) => {
  await device.syncWith(own);
  for (const copy of others) await device.syncWith(copy);
  await device.syncWith(own);
};

const setup = () => {
  const a = new Device('device-a-0001');
  const b = new Device('device-b-0002');
  const c = new Device('device-c-0003');
  const copies = { a: new Copy(), b: new Copy(), c: new Copy() };
  const round = async () => {
    await pass(a, copies.a, [copies.b, copies.c]);
    await pass(b, copies.b, [copies.a, copies.c]);
    await pass(c, copies.c, [copies.a, copies.b]);
  };
  return { a, b, c, copies, round };
};

describe('three devices syncing with each other', () => {
  test('a file that arrives before its index entry does not rename the book', async () => {
    const { a, b, copies } = setup();
    a.add('hash-dddd', 'South: The Story', 10);
    // The file lands on B's copy before A has written the index, and B looks right then.
    const file = buildBookFilePath('/', a.library[0]!);
    copies.b.dirs.add(file.slice(0, file.lastIndexOf('/')));
    copies.b.dirs.add(file.slice(0, file.lastIndexOf('/', file.lastIndexOf('/') - 1)));
    copies.b.files.set(file, new ArrayBuffer(4));
    await b.syncWith(copies.b);
    expect(b.library).toHaveLength(1);

    await a.syncWith(copies.b);
    await b.syncWith(copies.b);
    await a.syncWith(copies.b);

    for (const device of [a, b]) {
      expect(device.titles()).toEqual(['South: The Story']);
      expect(device.library[0]!.author).toBe('A');
    }
  });

  test('a book added on each device reaches all of them', async () => {
    const { a, b, c, round } = setup();
    a.add('hash-aaaa', 'From A', 10);
    b.add('hash-bbbb', 'From B', 11);
    c.add('hash-cccc', 'From C', 12);

    await round();
    await round();

    for (const device of [a, b, c]) {
      expect(device.titles()).toEqual(['From A', 'From B', 'From C']);
    }
  });

  test('a device that was off catches up from any other one', async () => {
    const { a, b, c, copies, round } = setup();
    a.add('hash-aaaa', 'Early', 10);
    await round();
    await round();

    // C is away. A and B carry on without it.
    a.add('hash-a002', 'While C was away', 20);
    await pass(a, copies.a, [copies.b]);
    await pass(b, copies.b, [copies.a]);
    expect(c.titles()).toEqual(['Early']);

    // C comes back and can only reach B.
    await pass(c, copies.c, [copies.b]);
    expect(c.titles()).toEqual(['Early', 'While C was away']);
    expect(b.titles()).toEqual(['Early', 'While C was away']);
  });

  test('devices that cannot reach each other still converge through a third', async () => {
    const { a, b, c, copies } = setup();
    a.add('hash-aaaa', 'From A', 10);
    c.add('hash-cccc', 'From C', 12);

    // A and C both reach only B.
    for (let i = 0; i < 3; i++) {
      await pass(a, copies.a, [copies.b]);
      await pass(c, copies.c, [copies.b]);
      await pass(b, copies.b, []);
    }

    expect(a.titles()).toEqual(['From A', 'From C']);
    expect(b.titles()).toEqual(['From A', 'From C']);
    expect(c.titles()).toEqual(['From A', 'From C']);
  });

  test('a deletion reaches every device and the book does not come back', async () => {
    const { a, b, c, round } = setup();
    a.add('hash-aaaa', 'Keep', 10);
    a.add('hash-a002', 'Remove', 11);
    await round();
    await round();
    expect(c.titles()).toEqual(['Keep', 'Remove']);

    a.remove('hash-a002', 50);
    await round();
    await round();
    await round();

    for (const device of [a, b, c]) expect(device.titles()).toEqual(['Keep']);
  });

  test('the newest reading position wins everywhere', async () => {
    const { a, b, c, round } = setup();
    a.add('hash-aaaa', 'Book', 10);
    await round();
    await round();

    a.progress('hash-aaaa', 'chapter-3', 100);
    b.progress('hash-aaaa', 'chapter-9', 200);
    await round();
    await round();
    await round();

    for (const device of [a, b, c]) {
      expect((device.configs.get('hash-aaaa') as unknown as { location: string }).location).toBe(
        'chapter-9',
      );
    }
  });
});

describe('shelves', () => {
  test('a book moved to a shelf, with its tags, shows there on every device', async () => {
    const { a, b, c, round } = setup();
    a.add('hash-aaaa', 'Sorted', 10);
    await round();
    await round();

    a.regroup('hash-aaaa', 'Sci-fi', 100, ['space', 'favourite']);
    await round();
    await round();

    for (const device of [b, c]) {
      expect(device.shelfOf('hash-aaaa')).toEqual({
        groupName: 'Sci-fi',
        tags: ['space', 'favourite'],
      });
    }
  });

  test('the newest regrouping wins when two devices disagree', async () => {
    const { a, b, c, round } = setup();
    a.add('hash-aaaa', 'Sorted', 10);
    await round();
    await round();

    a.regroup('hash-aaaa', 'Old shelf', 100);
    b.regroup('hash-aaaa', 'New shelf', 200);
    await round();
    await round();
    await round();

    for (const device of [a, b, c]) expect(device.shelfOf('hash-aaaa').groupName).toBe('New shelf');
  });
});

describe('writing the shared index', () => {
  test('a write over an index that changed since it was read is refused, and run again', async () => {
    const copy = new Copy();
    const a = new Device('device-a-0001');
    a.add('hash-aaaa', 'One', 10);
    await a.syncWith(copy);

    // Another device writes between this one reading the index and writing it.
    const provider = copy.provider();
    const racing: FileSyncProvider = {
      ...provider,
      head: async (p) => {
        const head = await provider.head(p);
        if (p.endsWith('library.json')) {
          copy.files.set(p, copy.files.get(p) as string);
          copy.version.set(p, (copy.version.get(p) ?? 0) + 1);
        }
        return head;
      },
    };
    a.add('hash-a002', 'Two', 20);
    const result = await new FileSyncEngine(racing, a.store()).syncLibrary(a.library, {
      strategy: 'silent',
      syncBooks: true,
      fullSync: false,
      concurrency: 2,
      deviceId: a.id,
    });

    expect(result.indexPushFailed).toBe(true);
    expect(result.indexConflict).toBe(true);

    // The retry reads the current index and succeeds.
    const again = await a.syncWith(copy);
    expect(again.indexPushFailed).toBe(false);
    const index = JSON.parse(copy.files.get('/Readest/library.json') as string);
    expect(index.books.map((b: Book) => b.title).sort()).toEqual(['One', 'Two']);
  });
});
