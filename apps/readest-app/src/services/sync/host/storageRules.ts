/**
 * Free room on this device by removing the files of books read long ago, when
 * another of the person's devices holds them. Off unless the person turns it on.
 *
 * The rule that matters: a file is never removed unless a different device,
 * reached just now, holds a copy of the same size. This device's own served
 * copy does not count (it is on the same disk), and neither does a device that
 * has not synced since the book last changed here. The book stays in the library
 * and downloads again from that device when opened.
 */
import type { EnvConfigType } from '@/services/environment';
import type { Book } from '@/types/book';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { isPreviewRow } from '@/utils/book';
import { buildEngine, isOwnAddress, meshPeers, reachPeer } from './mesh';

export const DEFAULT_KEEP_RECENT = 10;
export const MIN_KEEP_RECENT = 3;
/** Removed per pass, so a long list is worked through over a few passes and can be stopped. */
export const OFFLOAD_PER_PASS = 5;

const lastTouched = (book: Book) => Math.max(book.updatedAt ?? 0, book.downloadedAt ?? 0);

/** The books that could be freed, least recently read first. Nothing is removed here. */
export const planOffload = (
  library: Book[],
  keepRecent: number,
  openHashes: ReadonlySet<string>,
): Book[] => {
  const keep = Math.max(MIN_KEEP_RECENT, Math.floor(keepRecent) || DEFAULT_KEEP_RECENT);
  const held = library
    .filter((b) => !b.deletedAt && !!b.downloadedAt && !b.filePath && !isPreviewRow(b))
    .sort((a, b) => lastTouched(b) - lastTouched(a));
  return held
    .slice(keep)
    .filter((b) => !openHashes.has(b.hash))
    .reverse();
};

export interface OffloadResult {
  freed: string[];
  /** Candidates left alone because no other device was shown to hold the file. */
  kept: number;
}

export const offloadBooks = async (
  envConfig: EnvConfigType,
  openHashes: ReadonlySet<string> | (() => ReadonlySet<string>),
  limit: number = OFFLOAD_PER_PASS,
): Promise<OffloadResult> => {
  const settings = useSettingsStore.getState().settings;
  const rules = settings.storageRules;
  const result: OffloadResult = { freed: [], kept: 0 };
  if (!rules?.enabled || !settings.libraryId || !settings.webdav?.enabled) return result;

  const openNow = () => (typeof openHashes === 'function' ? openHashes() : openHashes);
  const candidates = planOffload(useLibraryStore.getState().library, rules.keepRecent, openNow());
  if (!candidates.length) return result;

  // Other devices only, each asked once, and only if it answers right now.
  const reachable: { lastSyncedAt: number; engine: Awaited<ReturnType<typeof buildEngine>> }[] = [];
  for (const peer of meshPeers(settings)) {
    if (!peer.lastSyncedAt) continue;
    // Never this device's own copy under another name: it is on the same disk.
    if (peer.urls.some(isOwnAddress)) continue;
    const reach = await reachPeer(peer, settings.libraryId).catch(() => null);
    if (reach?.ok) {
      reachable.push({
        lastSyncedAt: peer.lastSyncedAt,
        engine: await buildEngine(envConfig, peer, reach.config),
      });
    }
  }
  if (!reachable.length) {
    result.kept = candidates.length;
    return result;
  }

  const appService = await envConfig.getAppService();
  for (const book of candidates) {
    if (result.freed.length >= limit) break;
    // Re-read: the book may have been opened or changed while this ran.
    const current = useLibraryStore.getState().library.find((b) => b.hash === book.hash);
    if (
      !current ||
      current.deletedAt ||
      !current.downloadedAt ||
      lastTouched(current) !== lastTouched(book)
    ) {
      continue;
    }
    let held = false;
    // Opened since the pass began: left alone.
    if (openNow().has(current.hash)) continue;
    for (const { lastSyncedAt, engine } of reachable) {
      // That device has seen this book's latest state, notes and progress included.
      if (lastSyncedAt < (current.updatedAt ?? 0)) continue;
      if (await engine.remoteHoldsBookFile(current)) {
        held = true;
        break;
      }
    }
    if (!held) {
      result.kept++;
      continue;
    }
    // Once more right before removing: the checks above took a while.
    if (openNow().has(current.hash)) continue;
    try {
      await appService.deleteBook(current, 'local');
      current.downloadedAt = null;
      current.fileSyncDeletionRequestedAt = null;
      await useLibraryStore.getState().updateBook(envConfig, current);
      result.freed.push(current.hash);
    } catch (e) {
      console.warn('[storage] could not free a book', e instanceof Error ? e.message : '');
    }
  }
  return result;
};
