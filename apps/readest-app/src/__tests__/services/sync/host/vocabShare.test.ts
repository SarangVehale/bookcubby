import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VocabularyEntry } from '@/services/vocabulary/types';

const headFile = vi.fn();
const getFile = vi.fn();
const putFile = vi.fn(async (..._args: unknown[]) => {});
vi.mock('@/services/sync/providers/webdav/client', () => ({
  headFile: (...a: unknown[]) => headFile(...a),
  getFile: (...a: unknown[]) => getFile(...a),
  putFile: (...a: unknown[]) => putFile(...a),
  ensureDirectory: vi.fn(async () => {}),
}));

const { useVocabularyStore } = await import('@/store/vocabularyStore');
const mod = await import('@/services/sync/host/vocabShare');

const config = { serverUrl: 'http://100.64.0.2:47321', username: 'u', password: 'p' };
const entry = (word: string, over: Partial<VocabularyEntry> = {}): VocabularyEntry => ({
  id: `en:${word}`,
  lang: 'en',
  key: word,
  word,
  state: 'none',
  occurrences: [],
  createdAt: 1,
  modifiedAt: 0,
  deletedAt: null,
  ...over,
});
const setLocal = (entries: VocabularyEntry[], loaded = true) =>
  useVocabularyStore.setState({
    loaded,
    entries: Object.fromEntries(entries.map((e) => [e.id, e])),
  });
const local = () => Object.values(useVocabularyStore.getState().entries);
const file = (entries: unknown[]) => JSON.stringify({ version: 1, entries });
const written = () =>
  JSON.parse(putFile.mock.calls.at(-1)![2] as string).entries as VocabularyEntry[];

beforeEach(() => {
  vi.clearAllMocks();
  mod.resetVocabShare();
  setLocal([]);
});

describe('a shared entry', () => {
  it('keeps well-formed entries and drops the rest', () => {
    const text = file([
      entry('ok'),
      { ...entry('wrongid'), id: 'en:other' },
      { ...entry('badstate'), state: 'weird' },
      { ...entry('noword'), word: '' },
      'nonsense',
      null,
    ]);
    expect(mod.parseSharedVocabulary(text)?.map((e) => e.id)).toEqual(['en:ok']);
  });

  it('carries only a few sentences per word, and no local flags', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ sentence: `s${i}`, at: i + 1 }));
    const body = JSON.parse(
      mod.serializeSharedVocabulary([{ ...entry('w', { occurrences: many }), dirty: true }]),
    );
    expect(body.entries[0].occurrences).toHaveLength(mod.SHARED_OCCURRENCES);
    expect(body.entries[0].dirty).toBeUndefined();
  });

  it('refuses a file that is not a word list, or is too big', () => {
    expect(mod.parseSharedVocabulary(null)).toBeNull();
    expect(mod.parseSharedVocabulary('nope')).toBeNull();
    expect(mod.parseSharedVocabulary(JSON.stringify({ version: 2, entries: [] }))).toBeNull();
    expect(mod.parseSharedVocabulary('x'.repeat(mod.MAX_VOCAB_BYTES + 1))).toBeNull();
  });
});

describe('sharing the word list with a device', () => {
  it('takes the words another device has and writes the union back', async () => {
    setLocal([entry('apple')]);
    headFile.mockResolvedValue({ etag: '"v1"' });
    getFile.mockResolvedValue(file([entry('banana', { state: 'learning', modifiedAt: 5 })]));
    expect(await mod.syncVocabulary(config)).toBe('written');
    expect(
      local()
        .map((e) => e.id)
        .sort(),
    ).toEqual(['en:apple', 'en:banana']);
    expect(written().map((e) => e.id)).toEqual(['en:apple', 'en:banana']);
    // Only over the version that was read.
    expect(putFile.mock.calls[0]![4]).toBe('"v1"');
  });

  it('starts the other device’s list when it has none', async () => {
    setLocal([entry('apple')]);
    headFile.mockResolvedValue(null);
    expect(await mod.syncVocabulary(config)).toBe('written');
    expect(putFile.mock.calls[0]![4]).toBeUndefined();
    expect(written().map((e) => e.id)).toEqual(['en:apple']);
  });

  it('takes a change made elsewhere: the newest edit wins', async () => {
    setLocal([entry('apple', { state: 'learning', modifiedAt: 10 })]);
    headFile.mockResolvedValue({ etag: '"v1"' });
    getFile.mockResolvedValue(file([entry('apple', { state: 'mastered', modifiedAt: 20 })]));
    await mod.syncVocabulary(config);
    expect(local()[0]).toMatchObject({ state: 'mastered', modifiedAt: 20 });
  });

  it('carries a deletion to this device', async () => {
    setLocal([entry('apple', { state: 'learning', modifiedAt: 10 })]);
    headFile.mockResolvedValue({ etag: '"v1"' });
    getFile.mockResolvedValue(file([entry('apple', { modifiedAt: 30, deletedAt: 30 })]));
    await mod.syncVocabulary(config);
    expect(local()[0]).toMatchObject({ deletedAt: 30 });
  });

  it('does nothing when neither side has anything new, and does not read the file again', async () => {
    setLocal([entry('apple')]);
    headFile.mockResolvedValue({ etag: '"v1"' });
    getFile.mockResolvedValue(file([entry('apple')]));
    expect(await mod.syncVocabulary(config)).toBe('merged');
    getFile.mockClear();
    expect(await mod.syncVocabulary(config)).toBe('unchanged');
    expect(getFile).not.toHaveBeenCalled();
    expect(putFile).not.toHaveBeenCalled();
  });

  it('leaves the other device’s list alone when its copy changed since it was read', async () => {
    setLocal([entry('apple')]);
    headFile.mockResolvedValue({ etag: '"v1"' });
    getFile.mockResolvedValue(file([]));
    putFile.mockRejectedValueOnce(Object.assign(new Error('changed'), { status: 412 }));
    expect(await mod.syncVocabulary(config)).toBe('conflict');
  });

  it('does not merge into a list that has not been loaded from disk yet', async () => {
    setLocal([], false);
    headFile.mockResolvedValue({ etag: '"v1"' });
    expect(await mod.syncVocabulary(config)).toBe('skipped');
    expect(getFile).not.toHaveBeenCalled();
    expect(putFile).not.toHaveBeenCalled();
  });

  it('ignores a damaged file instead of replacing this device’s list with it', async () => {
    setLocal([entry('apple')]);
    headFile.mockResolvedValue({ etag: '"v1"' });
    getFile.mockResolvedValue('{not json');
    await mod.syncVocabulary(config);
    expect(local().map((e) => e.id)).toEqual(['en:apple']);
    expect(written().map((e) => e.id)).toEqual(['en:apple']);
  });

  it('does not rewrite the other device’s list again and again when words have many sentences', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ sentence: `s${i}`, at: i + 1 }));
    setLocal([entry('apple', { occurrences: many })]);
    headFile.mockResolvedValue({ etag: '"v1"' });
    // The other device already holds what this one would write: five sentences.
    getFile.mockResolvedValue(
      mod.serializeSharedVocabulary([entry('apple', { occurrences: many })]),
    );
    expect(await mod.syncVocabulary(config)).toBe('merged');
    expect(putFile).not.toHaveBeenCalled();
  });

  it('does not believe times far ahead of the clock', () => {
    const now = 1_000_000_000_000;
    const future = now + 30 * 24 * 3600_000;
    const cleaned = mod.cleanEntry(
      entry('apple', {
        modifiedAt: future,
        deletedAt: future,
        occurrences: [
          { sentence: 'from the future', at: future },
          { sentence: 'from now', at: now },
        ],
      }),
      now,
    )!;
    expect(cleaned.modifiedAt).toBeLessThanOrEqual(now);
    expect(cleaned.deletedAt).toBeLessThanOrEqual(now);
    expect(cleaned.occurrences.map((o) => o.sentence)).toEqual(['from now']);
  });

  it('keeps deletions when there are too many words to share them all', () => {
    const total = mod.MAX_VOCAB_ENTRIES + 10;
    const many = Array.from({ length: total }, (_, i) =>
      i < 5
        ? entry(`gone${i}`, { modifiedAt: 1, deletedAt: 1 })
        : entry(`word${i}`, { modifiedAt: 1000 + i }),
    );
    const body = JSON.parse(mod.serializeSharedVocabulary(many)).entries as { id: string }[];
    expect(body).toHaveLength(mod.MAX_VOCAB_ENTRIES);
    expect(body.filter((e) => e.id.startsWith('en:gone'))).toHaveLength(5);
  });

  it('writes a file back clean when it held times from the future, so it settles', async () => {
    const future = Date.now() + 30 * 24 * 3600_000;
    setLocal([entry('apple')]);
    headFile.mockResolvedValue({ etag: '"v1"' });
    getFile.mockResolvedValue(file([entry('apple', { modifiedAt: future })]));
    expect(await mod.syncVocabulary(config)).toBe('written');
    expect(written()[0]!.modifiedAt).toBeLessThanOrEqual(Date.now());
  });

  it('does not take turns rewriting with another device when there are too many words', async () => {
    const total = mod.MAX_VOCAB_ENTRIES + 20;
    const many = Array.from({ length: total }, (_, i) => entry(`w${i}`, { modifiedAt: 1000 + i }));
    setLocal(many);
    headFile.mockResolvedValue({ etag: '"v1"' });
    // The other device already holds exactly the capped list this one would write.
    getFile.mockResolvedValue(mod.serializeSharedVocabulary(many));
    expect(await mod.syncVocabulary(config)).toBe('merged');
    expect(putFile).not.toHaveBeenCalled();
  });
});
