/**
 * Backups to a folder, made without being asked. Each is the same zip the
 * Backup button makes (books, notes, progress, settings without credentials),
 * written beside the earlier ones; the oldest beyond how many to keep are
 * removed, and only after a new one is complete.
 */
import type { AppService } from '@/types/system';
import type { SystemSettings } from '@/types/settings';
import { createBackupZipToFile } from '@/services/backupService';
import { backupFolder } from '@/utils/bridge';

export const BACKUP_PREFIX = 'bookcubby-backup-';
export const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_KEEP = 7;
export const KEEP_CHOICES = [3, 7, 14, 30] as const;

const FILE = /^bookcubby-backup-\d{4}-\d{2}-\d{2}-\d{4}\.zip$/;

export type AutoBackup = NonNullable<SystemSettings['autoBackup']>;

/** Whether a backup should be made now. */
export const backupDue = (rule: AutoBackup | undefined, now: number): boolean =>
  !!rule?.enabled && !!rule.folder && now - (rule.lastBackupAt ?? 0) >= BACKUP_INTERVAL_MS - 60_000;

const pad = (n: number) => String(n).padStart(2, '0');

/** `bookcubby-backup-2026-12-04-1530.zip`, in local time. */
export const backupFileName = (date: Date) =>
  `${BACKUP_PREFIX}${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.zip`;

export const joinFolder = (folder: string, name: string) =>
  `${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') && !folder.includes('/') ? '\\' : '/'}${name}`;

/** The backups to remove: ours only, oldest first, leaving `keep` newest. */
export const backupsToRemove = (names: string[], keep: number): string[] => {
  const ours = names.filter((n) => FILE.test(n)).sort();
  const excess = ours.length - Math.max(1, Math.floor(keep) || DEFAULT_KEEP);
  return excess > 0 ? ours.slice(0, excess) : [];
};

/** An Android folder is held as the reference the picker returned, not a path. */
export const isTreeUri = (folder: string) => folder.startsWith('content://');

/** What to show for a chosen folder: `Download/Backups` rather than the reference. */
export const folderLabel = (folder: string): string => {
  if (!isTreeUri(folder)) return folder;
  try {
    const id = decodeURIComponent(folder.split('/tree/')[1] ?? '');
    return id.replace(/^raw:\/storage\/emulated\/0\//, '').replace(/^[^:/]+:/, '') || id;
  } catch {
    return folder;
  }
};

export type AutoBackupResult =
  | { ok: true; file: string; removed: string[] }
  | { ok: false; reason: 'folder' | 'failed' };

export const runAutoBackup = async (
  appService: AppService,
  rule: AutoBackup,
  now: Date = new Date(),
  onProgress?: (current: number, total: number) => void,
): Promise<AutoBackupResult> => {
  if (!rule.folder) return { ok: false, reason: 'folder' };
  if (isTreeUri(rule.folder)) return runTreeBackup(appService, rule, now, onProgress);
  const name = backupFileName(now);
  const final = joinFolder(rule.folder, name);
  const partial = `${final}.partial`;
  try {
    if (!(await appService.exists(rule.folder, 'None'))) return { ok: false, reason: 'folder' };
    await createBackupZipToFile(appService, partial, { includeCredentials: false }, (c, t) =>
      onProgress?.(c, t),
    );
    // Only a finished file gets a backup's name.
    await appService.copyFile(partial, 'None', final, 'None');
    await appService.deleteFile(partial, 'None').catch(() => {});
    const items = await appService.readDirectory(rule.folder, 'None', ['zip']);
    const removed: string[] = [];
    for (const old of backupsToRemove(
      items.map((i) => i.path.split(/[\\/]/).pop() ?? ''),
      rule.keep,
    )) {
      if (old === name) continue;
      try {
        await appService.deleteFile(joinFolder(rule.folder, old), 'None');
        removed.push(old);
      } catch {
        // A file that cannot be removed is left; the next run tries again.
      }
    }
    return { ok: true, file: name, removed };
  } catch (error) {
    console.warn('[backup] automatic backup failed', error instanceof Error ? error.message : '');
    await appService.deleteFile(partial, 'None').catch(() => {});
    return { ok: false, reason: 'failed' };
  }
};

/** The same, into an Android folder: made in the cache, then copied in by the system. */
const runTreeBackup = async (
  appService: AppService,
  rule: AutoBackup,
  now: Date,
  onProgress?: (current: number, total: number) => void,
): Promise<AutoBackupResult> => {
  const treeUri = rule.folder;
  const name = backupFileName(now);
  try {
    await backupFolder({ treeUri, action: 'list' });
  } catch {
    return { ok: false, reason: 'folder' };
  }
  let made = '';
  try {
    made = await appService.resolveFilePath(name, 'Cache');
    await createBackupZipToFile(appService, made, { includeCredentials: false }, (c, t) =>
      onProgress?.(c, t),
    );
    await backupFolder({ treeUri, action: 'write', name, sourcePath: made });
    const removed: string[] = [];
    const names = await backupFolder({ treeUri, action: 'list' });
    for (const old of backupsToRemove(names, rule.keep)) {
      if (old === name) continue;
      try {
        await backupFolder({ treeUri, action: 'delete', name: old });
        removed.push(old);
      } catch {
        // Left for the next run.
      }
    }
    return { ok: true, file: name, removed };
  } catch (error) {
    console.warn(
      '[backup] automatic backup failed',
      error instanceof Error ? error.message : error,
    );
    return { ok: false, reason: 'failed' };
  } finally {
    if (made) await appService.deleteFile(made, 'None').catch(() => {});
  }
};
