/**
 * The person's word list, shared between their devices. The account-based
 * vocabulary sync needs a server these builds do not have, so the list travels
 * the way the library does: a copy sits on each device, and a pass merges this
 * device's list with the other device's, then writes the merged list back.
 *
 * Entries merge one by one with the rules the account sync already uses (the
 * newest change wins, sentences are unioned, a delete drops older sentences), so
 * merging in any order, any number of times, gives the same list.
 */
import { mergeEntries } from '@/services/vocabulary/entry';
import type { VocabularyEntry, VocabularyState } from '@/services/vocabulary/types';
import { useVocabularyStore } from '@/store/vocabularyStore';
import {
  getFile,
  headFile,
  putFile,
  ensureDirectory,
  type WebDAVConfig,
} from '@/services/sync/providers/webdav/client';

export const VOCABULARY_PATH = '/Readest/vocabulary.json';
/** A list is capped so a damaged or hostile file cannot fill a device. */
export const MAX_VOCAB_ENTRIES = 50_000;
export const MAX_VOCAB_BYTES = 12 * 1024 * 1024;
/** Sentences travelling with each word; the full set stays on the device that looked it up. */
export const SHARED_OCCURRENCES = 5;

const STATES: VocabularyState[] = ['none', 'learning', 'mastered'];

/** A well-formed entry from a file, or `null`. Anything unexpected is dropped, not repaired. */
export const cleanEntry = (raw: unknown, now: number = Date.now()): VocabularyEntry | null => {
  const e = raw as Partial<VocabularyEntry> | null;
  if (!e || typeof e !== 'object') return null;
  if (typeof e.id !== 'string' || typeof e.lang !== 'string' || typeof e.key !== 'string')
    return null;
  if (typeof e.word !== 'string' || !e.word || e.word.length > 200 || e.key.length > 200)
    return null;
  if (e.id !== `${e.lang}:${e.key}`) return null;
  const state = STATES.includes(e.state as VocabularyState) ? (e.state as VocabularyState) : null;
  if (!state) return null;
  // A time far ahead would win every later edit, or bring back a deleted word.
  const num = (v: unknown) =>
    Number.isFinite(v) && (v as number) >= 0 ? Math.min(v as number, now) : 0;
  const occurrences = (Array.isArray(e.occurrences) ? e.occurrences : [])
    .filter(
      (o) =>
        o &&
        typeof o.sentence === 'string' &&
        o.sentence.length <= 600 &&
        Number.isFinite(o.at) &&
        o.at <= now,
    )
    .slice(0, SHARED_OCCURRENCES)
    .map((o) => ({
      sentence: o.sentence,
      at: o.at,
      bookHash: typeof o.bookHash === 'string' ? o.bookHash : undefined,
      bookTitle: typeof o.bookTitle === 'string' ? o.bookTitle.slice(0, 200) : undefined,
      bookAuthor: typeof o.bookAuthor === 'string' ? o.bookAuthor.slice(0, 200) : undefined,
      cfi: typeof o.cfi === 'string' ? o.cfi : undefined,
    }));
  return {
    id: e.id,
    lang: e.lang,
    key: e.key,
    word: e.word,
    state,
    hint: typeof e.hint === 'string' ? e.hint.slice(0, 500) : undefined,
    occurrences,
    createdAt: num(e.createdAt),
    modifiedAt: num(e.modifiedAt),
    deletedAt: e.deletedAt ? num(e.deletedAt) : null,
  };
};

export interface ParsedVocabulary {
  entries: VocabularyEntry[];
  /** Something was dropped or corrected, so the file is worth writing back clean. */
  repaired: boolean;
}

export const parseSharedVocabularyDetailed = (
  text: string | null,
  now: number = Date.now(),
): ParsedVocabulary | null => {
  if (!text || text.length > MAX_VOCAB_BYTES) return null;
  try {
    const data = JSON.parse(text);
    if (data?.version !== 1 || !Array.isArray(data.entries)) return null;
    const out: VocabularyEntry[] = [];
    let repaired = data.entries.length > MAX_VOCAB_ENTRIES;
    for (const raw of data.entries.slice(0, MAX_VOCAB_ENTRIES)) {
      const entry = cleanEntry(raw, now);
      if (!entry) {
        repaired = true;
        continue;
      }
      if (
        raw.modifiedAt !== entry.modifiedAt ||
        (raw.deletedAt ?? null) !== (entry.deletedAt ?? null) ||
        (Array.isArray(raw.occurrences) && raw.occurrences.length > entry.occurrences.length)
      ) {
        // Times corrected to now, or sentences left out. Files this app writes carry
        // at most SHARED_OCCURRENCES, so more than that is only the other side's habit.
        if (
          raw.modifiedAt !== entry.modifiedAt ||
          (raw.deletedAt ?? null) !== (entry.deletedAt ?? null)
        ) {
          repaired = true;
        }
      }
      out.push(entry);
    }
    return { entries: out, repaired };
  } catch {
    return null;
  }
};

export const parseSharedVocabulary = (text: string | null): VocabularyEntry[] | null =>
  parseSharedVocabularyDetailed(text)?.entries ?? null;

/** When there are too many, deletions stay (a missed one would bring a word back) and the oldest edits go. */
const bounded = (entries: VocabularyEntry[]) =>
  entries.length <= MAX_VOCAB_ENTRIES
    ? entries
    : [...entries]
        .sort(
          (a, b) => Number(!!b.deletedAt) - Number(!!a.deletedAt) || b.modifiedAt - a.modifiedAt,
        )
        .slice(0, MAX_VOCAB_ENTRIES);

export const serializeSharedVocabulary = (entries: VocabularyEntry[]): string =>
  JSON.stringify({
    version: 1,
    entries: bounded(entries)
      .map(({ dirty: _dirty, ...rest }) => ({
        ...rest,
        occurrences: rest.occurrences.slice(0, SHARED_OCCURRENCES),
      }))
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
  });

/** What the merged list looks like, to tell whether the server's copy needs writing. */
const digest = (entries: VocabularyEntry[]) =>
  entries
    .map(
      (e) =>
        `${e.id}|${e.state}|${e.hint ?? ''}|${e.modifiedAt}|${e.deletedAt ?? 0}|${Math.min(e.occurrences.length, SHARED_OCCURRENCES)}`,
    )
    .sort()
    .join('\n');

const lastSeen = new Map<string, { etag: string; digest: string }>();

/** For tests. */
export const resetVocabShare = () => lastSeen.clear();

export type VocabSyncOutcome = 'skipped' | 'unchanged' | 'merged' | 'written' | 'conflict';

/** Merge the word list with one device's, and write the result back when it differs. */
export const syncVocabulary = async (config: WebDAVConfig): Promise<VocabSyncOutcome> => {
  const store = useVocabularyStore.getState();
  // The local list is read from disk first; merging into a partial one would lose words.
  if (!store.loaded) return 'skipped';

  const head = await headFile(config, VOCABULARY_PATH);
  const localBefore = digest(Object.values(store.entries));
  const seen = lastSeen.get(config.serverUrl);
  if (head?.etag && seen && seen.etag === head.etag && seen.digest === localBefore) {
    return 'unchanged';
  }

  let remote: VocabularyEntry[] = [];
  let repaired = false;
  if (head) {
    const parsed = parseSharedVocabularyDetailed(await getFile(config, VOCABULARY_PATH));
    if (parsed) {
      remote = parsed.entries;
      repaired = parsed.repaired;
    }
  }
  if (remote.length) useVocabularyStore.getState().applyRemote(remote);

  // What would be shared: the same capped list that gets written.
  const shared = bounded(Object.values(useVocabularyStore.getState().entries));
  const merged = shared;
  const mergedDigest = digest(shared);
  const remoteMerged = (() => {
    // What the server's copy would be if it took this device's changes.
    const byId = new Map(remote.map((e) => [e.id, e] as const));
    return digest(
      bounded(
        merged.map((e) => {
          const there = byId.get(e.id);
          return there ? mergeEntries(there, e) : e;
        }),
      ),
    );
  })();
  const remoteNow = digest(remote);
  if (head && !repaired && remoteNow === remoteMerged && remoteNow === mergedDigest) {
    if (head.etag) lastSeen.set(config.serverUrl, { etag: head.etag, digest: mergedDigest });
    return remote.length ? 'merged' : 'unchanged';
  }
  if (!merged.length) return 'unchanged';

  const body = serializeSharedVocabulary(merged);
  if (body.length > MAX_VOCAB_BYTES) return 'skipped';
  try {
    await ensureDirectory(config, ['/Readest']);
    // Only over the version just read: another device may have written since.
    await putFile(config, VOCABULARY_PATH, body, undefined, head?.etag);
    const after = await headFile(config, VOCABULARY_PATH).catch(() => null);
    if (after?.etag) lastSeen.set(config.serverUrl, { etag: after.etag, digest: mergedDigest });
    return 'written';
  } catch (error) {
    if (
      error instanceof Error &&
      'status' in error &&
      (error as { status?: number }).status === 412
    ) {
      return 'conflict';
    }
    throw error;
  }
};
