/**
 * Moving a device to another WebDAV library. Everything that records "the
 * server has this" belongs to the old one.
 */
import type { Book } from '@/types/book';
import type { EnvConfigType } from '@/services/environment';
import { useLibraryStore } from '@/store/libraryStore';

/** Books whose only copy is on the current server: they do not move. */
export const countServerOnlyBooks = (library: Book[]): number =>
  library.filter((b) => !b.deletedAt && !!b.uploadedAt && !b.downloadedAt).length;

/** Held books carrying a "the server has this" mark, without it. */
export const withoutServerCopies = (library: Book[]): Book[] =>
  library
    .filter((b) => !!b.uploadedAt && !!b.downloadedAt && !b.deletedAt)
    .map((b) => ({ ...b, uploadedAt: null }));

/**
 * Stop treating books held on this device as backed up, until the new server
 * confirms them. Otherwise "Remove from Device Only" could remove the one copy.
 */
export const forgetServerCopies = async (envConfig: EnvConfigType): Promise<void> => {
  const appService = await envConfig.getAppService();
  const store = useLibraryStore.getState();
  if (!store.libraryLoaded) store.setLibrary(await appService.loadLibraryBooks());
  const changed = withoutServerCopies(useLibraryStore.getState().library);
  if (changed.length) await useLibraryStore.getState().updateBooks(envConfig, changed);
};
