import { useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { isTauriAppPlatform } from '@/services/environment';
import {
  KEEP_CHOICES,
  DEFAULT_KEEP,
  runAutoBackup,
  folderLabel,
  type AutoBackup,
} from '@/services/autoBackup';
import { selectDirectory } from '@/utils/bridge';

/** Choose a folder and how many copies, and a backup is made there every day. */
export function AutoBackupSection() {
  const _ = useTranslation();
  const { appService, envConfig } = useEnv();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  // Needs a folder this app may write to: computers and Android phones.
  if (!appService || !isTauriAppPlatform() || appService.isIOSApp) return null;

  const rule: AutoBackup = settings.autoBackup ?? {
    enabled: false,
    folder: '',
    keep: DEFAULT_KEEP,
  };
  const save = async (next: AutoBackup) => {
    const merged = { ...useSettingsStore.getState().settings, autoBackup: next };
    setSettings(merged);
    await saveSettings(envConfig, merged);
  };

  const chooseFolder = async () => {
    let folder: string;
    if (appService.isAndroidApp) {
      const picked = await selectDirectory();
      folder = picked.cancelled ? '' : (picked.uri ?? '');
    } else {
      folder = (await appService.selectDirectory('write')) ?? '';
    }
    if (!folder) return;
    setNote(''); // What was said about the earlier folder no longer applies.
    await save({ ...rule, folder, enabled: true, lastError: undefined });
  };

  const toggle = async () => {
    if (rule.enabled) return save({ ...rule, enabled: false });
    if (!rule.folder) return chooseFolder();
    return save({ ...rule, enabled: true });
  };

  const backUpNow = async () => {
    setBusy(true);
    setNote('');
    const result = await runAutoBackup(appService, rule);
    if (result.ok) {
      await save({ ...rule, lastBackupAt: Date.now(), lastError: undefined });
      setNote(_('Saved {{file}}', { file: result.file }));
    } else {
      await save({ ...rule, lastError: result.reason });
      setNote(
        result.reason === 'folder'
          ? _('That folder is not available. Choose it again.')
          : _('The backup could not be made.'),
      );
    }
    setBusy(false);
  };

  return (
    <div className='border-base-300 space-y-3 border-t pt-4'>
      <h3 className='font-semibold'>{_('Automatic backups')}</h3>
      <p className='text-base-content/70 text-sm'>
        {_(
          'Save a backup to a folder every day, and keep the newest few. The backup does not include account credentials.',
        )}
      </p>
      <label className='flex cursor-pointer items-center justify-between gap-2'>
        <span>{_('Back up automatically')}</span>
        <input
          type='checkbox'
          className='toggle'
          checked={rule.enabled}
          onChange={() => void toggle()}
        />
      </label>
      {rule.folder && (
        <div className='text-base-content/70 break-all text-sm'>
          {_('Folder')}: {folderLabel(rule.folder)}
        </div>
      )}
      <div className='flex flex-wrap items-center gap-2'>
        <button className='btn btn-outline btn-sm' onClick={() => void chooseFolder()}>
          {rule.folder ? _('Change folder') : _('Choose folder')}
        </button>
        <label className='flex items-center gap-2 text-sm'>
          {_('Keep')}
          <select
            className='select select-bordered select-sm'
            aria-label={_('Backups to keep')}
            value={rule.keep}
            onChange={(e) => void save({ ...rule, keep: Number(e.target.value) })}
          >
            {KEEP_CHOICES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button
          className='btn btn-outline btn-sm'
          disabled={busy || !rule.folder}
          onClick={() => void backUpNow()}
        >
          {busy ? _('Backing up…') : _('Back up now')}
        </button>
      </div>
      {rule.lastBackupAt && !note && (
        <div className='text-base-content/70 text-sm'>
          {_('Last backup: {{time}}', { time: new Date(rule.lastBackupAt).toLocaleString() })}
        </div>
      )}
      {rule.lastError && !note && (
        <div className='text-warning text-sm'>
          {rule.lastError === 'folder'
            ? _('The folder was not available at the last try.')
            : _('The last backup could not be made.')}
        </div>
      )}
      {note && <div className='text-sm'>{note}</div>}
    </div>
  );
}
