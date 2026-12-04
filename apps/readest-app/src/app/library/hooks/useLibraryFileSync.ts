import { useEffect, useMemo, useRef } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useQuotaStats } from '@/hooks/useQuotaStats';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { debounce } from '@/utils/debounce';
import { eventDispatcher } from '@/utils/event';
import { getActiveFileSyncBackends } from '@/services/sync/cloudSyncProvider';
import { runFileLibrarySyncPass } from '@/services/sync/file/runLibrarySync';
import { resetMeshBackoff } from '@/services/sync/host/mesh';
import { isSyncLink } from '@/services/sync/host/syncLink';

/**
 * Library-scoped auto-sync for every enabled third-party cloud backend (#5062) —
 * the parity counterpart of {@link useBooksSync} (native cloud).
 *
 * The reader's per-book `useFileSync` keeps a book's progress/notes in sync while
 * reading, but never touches the shared `library.json` index. This hook fills
 * that gap: it runs a sync pass whenever the library changes — importing,
 * deleting, or closing a book all mutate the library array — so `library.json`
 * (book metadata + tombstones) stays current on every mirror.
 *
 * All the execution (engine construction, transport readiness, device ids,
 * strategy, progress, per-backend failure isolation, the held mutex) lives in
 * {@link runFileLibrarySyncPass}. This hook only decides WHEN to run.
 *
 * Convergence note: a pull that changes the library re-fires this effect, which
 * is exactly what lets a pass that only carried data forward (backend N learns
 * from backends 1..N-1, but not the reverse) converge on the following pass.
 */

/** Quiet window before an auto library sync fires; collapses import bursts. */
const SYNC_DEBOUNCE_MS = 5_000;

/**
 * Devices that belong to a library of the user's own devices write to this
 * device's served copy while its library does not change, so nothing here would
 * notice. Look again now and then, and when the app comes back to the front.
 */
export const DEVICE_SYNC_INTERVAL_MS = 3 * 60_000;

export const useLibraryFileSync = () => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const settings = useSettingsStore((s) => s.settings);
  const library = useLibraryStore((s) => s.library);
  const libraryLoaded = useLibraryStore((s) => s.libraryLoaded);
  const { userProfilePlan } = useQuotaStats();

  const hasBackends = getActiveFileSyncBackends(settings, userProfilePlan ?? 'free').length > 0;

  // Keep one stable debounced trigger that always calls the latest pass (via
  // ref), so it isn't recreated — and lost — on every settings change.
  const passRef = useRef<() => void>(() => {});
  passRef.current = () => void runFileLibrarySyncPass(envConfig, _);
  const debouncedSync = useMemo(() => debounce(() => passRef.current(), SYNC_DEBOUNCE_MS), []);
  useEffect(() => () => debouncedSync.cancel(), [debouncedSync]);

  const pairedDevices = !!settings.libraryId;
  useEffect(() => {
    if (!hasBackends || !libraryLoaded || !pairedDevices) return;
    const look = () => {
      if (document.visibilityState === 'visible') debouncedSync();
    };
    const timer = setInterval(look, DEVICE_SYNC_INTERVAL_MS);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [hasBackends, libraryLoaded, pairedDevices, debouncedSync]);

  // Asked for by name (see isSyncLink): no quiet window, and devices that were
  // unreachable a moment ago are tried again. A link that starts the app needs
  // nothing extra, because loading the library already runs a pass.
  useEffect(() => {
    if (!libraryLoaded) return;
    const onIncoming = (event: CustomEvent) => {
      const { urls } = event.detail as { urls: string[] };
      if (!urls.some(isSyncLink)) return;
      eventDispatcher.dispatch('toast', {
        type: 'info',
        message: hasBackends ? _('Syncing…') : _('Set up sync first, under Settings.'),
      });
      if (!hasBackends) return;
      resetMeshBackoff();
      passRef.current();
    };
    eventDispatcher.on('app-incoming-url', onIncoming);
    return () => eventDispatcher.off('app-incoming-url', onIncoming);
  }, [libraryLoaded, hasBackends, _]);

  // Library changes — import (adds a row), delete (sets deletedAt), book close
  // (bumps updatedAt) — all mutate `library`, so this single effect covers them
  // plus the initial load pull.
  useEffect(() => {
    if (!hasBackends || !libraryLoaded) return;
    debouncedSync();
  }, [library, libraryLoaded, hasBackends, debouncedSync]);
};
