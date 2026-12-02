/**
 * Which library a server holds. Every library carries an id, kept beside its
 * index on the server and mirrored on each device that belongs to it. Two
 * devices on servers with the same id share one library, so moving between
 * them (another address, another of the user's devices) is safe. A different id
 * is somebody else's library: nothing from before the join is applied
 * (see `ignoreDeletionsBefore`).
 */
import {
  ensureDirectory,
  getFile,
  putFile,
  type WebDAVConfig,
} from '@/services/sync/providers/webdav/client';

export const LIBRARY_ID_PATH = '/Readest/library-id.json';

const VALID_ID = /^[A-Za-z0-9-]{8,64}$/;

export const parseLibraryId = (text: string | null): string | null => {
  if (!text) return null;
  try {
    const id = JSON.parse(text)?.id;
    return typeof id === 'string' && VALID_ID.test(id) ? id : null;
  } catch {
    return null;
  }
};

/** `null` when the server has none (or it cannot be read as one). */
export const readServerLibraryId = async (config: WebDAVConfig): Promise<string | null> =>
  parseLibraryId(await getFile(config, LIBRARY_ID_PATH));

export const writeServerLibraryId = async (config: WebDAVConfig, id: string): Promise<void> => {
  await ensureDirectory(config, ['/Readest']);
  await putFile(config, LIBRARY_ID_PATH, JSON.stringify({ id }));
};

export interface LibraryRelation {
  /** The id this device should now carry. */
  libraryId: string;
  /** True when the server already held this device's library. */
  same: boolean;
  /** True when the server had no library yet, so holds none of this device's books. */
  fresh: boolean;
}

/**
 * Decide how a device relates to the server it is connecting to, and give an
 * empty server the library's id. `own` is the device's own hosted copy, which is
 * its library by definition.
 */
export const relateToServer = async (
  config: WebDAVConfig,
  deviceLibraryId: string | undefined,
  own: boolean,
  makeId: () => string = () => crypto.randomUUID(),
): Promise<LibraryRelation> => {
  const server = await readServerLibraryId(config);
  if (server) return { libraryId: server, same: own || server === deviceLibraryId, fresh: false };
  const libraryId = deviceLibraryId ?? makeId();
  await writeServerLibraryId(config, libraryId);
  return { libraryId, same: own, fresh: true };
};
