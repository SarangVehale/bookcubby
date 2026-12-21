/**
 * Updates for this fork's own desktop builds: Tauri's updater against the
 * signed manifest attached to the latest stable release. Store installs, .deb
 * installs and Android have no updater here (`hasUpdater` is false).
 */
import { ask } from '@tauri-apps/plugin-dialog';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';

import { useSettingsStore } from '@/store/settingsStore';
import type { TranslationFunc } from '@/hooks/useTranslation';
import { getAppDisplayName } from '@/utils/forkBuild';
import { eventDispatcher } from '@/utils/event';

let busy = false;
/** Set once an update is in place, so later checks do not fetch it again. */
let installed: string | null = null;

const toast = (message: string) =>
  eventDispatcher.dispatch('toast', { type: 'info', message, timeout: 8000 });

/**
 * Returns whether there is a newer version. `manual` is the user asking: only
 * then is "nothing new" said, and a failure thrown.
 */
export const checkSelfUpdate = async (_: TranslationFunc, manual: boolean): Promise<boolean> => {
  if (busy) return false;
  busy = true;
  const app = getAppDisplayName();
  try {
    if (installed) {
      if (manual) await offerRestart(_, installed);
      return true;
    }
    const update = await check();
    if (!update) return false;
    const auto = !!useSettingsStore.getState().settings.autoInstallUpdates;
    const version = update.version;
    // Installing on Windows closes the app. Without a question, only do that
    // while nobody has a window in front of them.
    const quiet = auto && !manual && !((await isWindows()) && (await isInUse()));
    if (!quiet) {
      const question = _('{{app}} {{version}} is available. Install it now?', { app, version });
      if (!(await ask(question))) return true;
    }
    toast(_('Downloading {{app}} {{version}}…', { app, version }));
    // On Windows the installer closes the app and starts it again itself.
    await update.downloadAndInstall();
    installed = version;
    if (quiet) {
      toast(
        _('{{app}} {{version}} is installed. It starts the next time you open the app.', {
          app,
          version,
        }),
      );
    } else {
      await offerRestart(_, version);
    }
    return true;
  } catch (error) {
    console.warn('update failed', error);
    if (manual) throw error;
    return false;
  } finally {
    busy = false;
  }
};

const isWindows = async () => (await import('@tauri-apps/plugin-os')).type() === 'windows';

const isInUse = async () => {
  const { getAllWindows } = await import('@tauri-apps/api/window');
  for (const window of await getAllWindows()) {
    if ((await window.isVisible()) && !(await window.isMinimized())) return true;
  }
  return false;
};

const offerRestart = async (_: TranslationFunc, version: string) => {
  const app = getAppDisplayName();
  const question = _('{{app}} {{version}} is installed. Restart now?', { app, version });
  if (await ask(question)) await relaunch();
};
