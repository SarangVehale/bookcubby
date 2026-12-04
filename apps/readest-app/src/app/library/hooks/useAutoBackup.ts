import { useEffect, useRef } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { isTauriAppPlatform } from '@/services/environment';
import { backupDue, runAutoBackup } from '@/services/autoBackup';
import { eventDispatcher } from '@/utils/event';
import { useTranslation } from '@/hooks/useTranslation';

/** Wait this long after the library opens, so the first screen is not slowed. */
const SETTLE_MS = 30_000;

/**
 * Make the daily backup, if the person turned it on and one is due. Runs at most
 * once per start of the app, and says something only if it failed.
 */
export function useAutoBackup() {
  const _ = useTranslation();
  const { appService, envConfig } = useEnv();
  const libraryLoaded = useLibraryStore((s) => s.libraryLoaded);
  const started = useRef(false);

  useEffect(() => {
    if (!appService || !libraryLoaded || started.current || !isTauriAppPlatform()) return;
    if (!backupDue(useSettingsStore.getState().settings.autoBackup, Date.now())) return;
    const timer = setTimeout(async () => {
      const { settings, setSettings, saveSettings } = useSettingsStore.getState();
      const rule = settings.autoBackup;
      // Checked again: it may have been switched off in the meantime.
      if (started.current || !backupDue(rule, Date.now()) || !rule) return;
      started.current = true;
      const result = await runAutoBackup(appService, rule);
      const latest = useSettingsStore.getState().settings;
      const next = {
        ...latest,
        autoBackup: {
          ...(latest.autoBackup ?? rule),
          lastBackupAt: result.ok ? Date.now() : latest.autoBackup?.lastBackupAt,
          lastError: result.ok ? undefined : result.reason,
        },
      };
      setSettings(next);
      await saveSettings(envConfig, next);
      if (!result.ok) {
        eventDispatcher.dispatch('toast', {
          type: 'warning',
          timeout: 6000,
          message:
            result.reason === 'folder'
              ? _(
                  'The automatic backup folder is not available. Choose it again in Backup & Restore.',
                )
              : _('The automatic backup could not be made. It will try again next time.'),
        });
      }
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [appService, envConfig, libraryLoaded, _]);
}
