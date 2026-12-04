/**
 * Send books to one of the person's other devices.
 *
 * The sender puts each book's file into that device's copy of the library and
 * leaves a small marker beside it. The receiving device finds the marker on its
 * next pass, downloads the book and removes the marker. Nothing is shown to the
 * receiver but the book arriving; it has already been paired and trusted.
 */
import type { EnvConfigType } from '@/services/environment';
import type { Book } from '@/types/book';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import {
  deleteFile,
  ensureDirectory,
  getFile,
  listDirectory,
  putFile,
  type WebDAVConfig,
} from '@/services/sync/providers/webdav/client';
import { runFileBookDownload } from '@/services/sync/file/runLibrarySync';
import { buildEngine, isOwnPrimary, meshPeers, reachPeer } from './mesh';

export const INBOX_DIR = '/Readest/inbox';
/** Books in one send, and markers read in one pass: a send is a deliberate act, not a bulk copy. */
export const MAX_SEND = 50;
export const MAX_INBOX = 50;
/** Markers looked at in one pass, so ones waiting for a book do not hide later ones. */
const MAX_INBOX_LISTED = 200;
/** A marker dated this far ahead of this device's clock is not believed. */
const MAX_AHEAD_MS = 24 * 60 * 60 * 1000;
/** A marker whose book never arrived is dropped after this long. */
export const INBOX_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

const HASH = /^[A-Za-z0-9]{8,64}$/;
const MARKER_FILE = /^([A-Za-z0-9]{8,64})\.json$/;

export interface InboxMarker {
  hash: string;
  from: string;
  at: number;
}

export const markerPath = (hash: string) => `${INBOX_DIR}/${hash}.json`;

export const serializeMarker = (marker: InboxMarker) =>
  JSON.stringify({ v: 1, h: marker.hash, f: marker.from, t: marker.at });

/** `null` for anything that is not a complete marker. */
export const parseMarker = (text: string | null): InboxMarker | null => {
  if (!text || text.length > 1024) return null;
  try {
    const data = JSON.parse(text);
    if (data?.v !== 1 || typeof data.h !== 'string' || !HASH.test(data.h)) return null;
    if (!Number.isFinite(data.t) || data.t <= 0) return null;
    const from = typeof data.f === 'string' ? data.f.slice(0, 60) : '';
    return { hash: data.h, from, at: Math.floor(data.t) };
  } catch {
    return null;
  }
};

export type SendOutcome =
  | { ok: true; sent: number; skipped: number }
  | { ok: false; reason: 'unknown-device' | 'password' | 'unreachable' | 'other-library' };

/** Put books into another device's copy and tell it to fetch them. */
export const sendBooksToDevice = async (
  envConfig: EnvConfigType,
  books: Book[],
  deviceId: string,
  now: number = Date.now(),
): Promise<SendOutcome> => {
  const settings = useSettingsStore.getState().settings;
  const peer = meshPeers(settings).find((p) => p.id === deviceId);
  if (!peer || !settings.libraryId) return { ok: false, reason: 'unknown-device' };
  const reach = await reachPeer(peer, settings.libraryId);
  if (!reach.ok) return { ok: false, reason: reach.reason };

  const engine = await buildEngine(envConfig, peer, reach.config);
  const from = settings.libraryHost?.name ?? 'Another device';
  let sent = 0;
  let skipped = 0;
  for (const book of books.slice(0, MAX_SEND)) {
    if (book.deletedAt || !book.downloadedAt) {
      skipped++;
      continue;
    }
    try {
      const result = await engine.pushBookFile(book);
      if (!result.uploaded && result.reason !== 'remote-matches') {
        skipped++;
        continue;
      }
      await engine.pushBookCover(book).catch(() => {});
      await ensureDirectory(reach.config, ['/Readest', INBOX_DIR]);
      await putFile(
        reach.config,
        markerPath(book.hash),
        serializeMarker({ hash: book.hash, from, at: now }),
      );
      sent++;
    } catch (e) {
      console.warn('[mesh] sending a book failed', e instanceof Error ? e.message : '');
      skipped++;
    }
  }
  return { ok: true, sent, skipped };
};

/**
 * Download the books other devices sent here. Only this device's own served
 * copy has an inbox, since that is where a sender writes.
 */
export const processInbox = async (
  envConfig: EnvConfigType,
  now: number = Date.now(),
): Promise<number> => {
  const { webdav } = useSettingsStore.getState().settings;
  if (!webdav?.enabled || !isOwnPrimary(webdav.serverUrl)) return 0;
  const config: WebDAVConfig = {
    serverUrl: webdav.serverUrl,
    username: webdav.username,
    password: webdav.password,
  };
  let files: string[];
  try {
    files = (await listDirectory(config, INBOX_DIR))
      .filter((e) => !e.isDirectory && MARKER_FILE.test(e.name))
      .slice(0, MAX_INBOX_LISTED)
      .map((e) => e.name);
  } catch {
    return 0;
  }
  let fetched = 0;
  let attempts = 0;
  for (const name of files) {
    if (attempts >= MAX_INBOX) break;
    const path = `${INBOX_DIR}/${name}`;
    const marker = parseMarker(await getFile(config, path).catch(() => null));
    if (
      !marker ||
      `${marker.hash}.json` !== name ||
      now - marker.at > INBOX_EXPIRY_MS ||
      marker.at - now > MAX_AHEAD_MS
    ) {
      await deleteFile(config, path).catch(() => {});
      continue;
    }
    const book = useLibraryStore.getState().library.find((b) => b.hash === marker.hash);
    // The book's row arrives with the library index; until then the marker waits.
    if (!book || book.deletedAt) {
      if (book?.deletedAt) await deleteFile(config, path).catch(() => {});
      continue;
    }
    if (book.downloadedAt) {
      await deleteFile(config, path).catch(() => {});
      continue;
    }
    attempts++;
    try {
      if (await runFileBookDownload(envConfig, book)) {
        await useLibraryStore.getState().updateBook(envConfig, book);
        await deleteFile(config, path).catch(() => {});
        fetched++;
      }
    } catch (e) {
      console.warn('[mesh] fetching a sent book failed', e instanceof Error ? e.message : '');
    }
  }
  return fetched;
};
