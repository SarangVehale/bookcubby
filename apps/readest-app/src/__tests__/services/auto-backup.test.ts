import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BACKUP_INTERVAL_MS,
  backupDue,
  backupFileName,
  backupsToRemove,
  folderLabel,
  joinFolder,
  runAutoBackup,
  type AutoBackup,
} from '@/services/autoBackup';

const backupFolder = vi.fn(async (_r: { action: string; name?: string }) => [] as string[]);
vi.mock('@/utils/bridge', () => ({
  backupFolder: (r: { action: string; name?: string }) => backupFolder(r),
}));

const createBackupZipToFile = vi.fn(async (..._a: unknown[]) => {});
vi.mock('@/services/backupService', () => ({
  createBackupZipToFile: (...a: unknown[]) => createBackupZipToFile(...a),
}));

const rule = (over: Partial<AutoBackup> = {}): AutoBackup => ({
  enabled: true,
  folder: '/storage/backups',
  keep: 3,
  ...over,
});
const NOW = 2_000_000_000_000;

describe('when a backup is due', () => {
  it('only when switched on, with a folder, and a day has passed', () => {
    expect(backupDue(undefined, NOW)).toBe(false);
    expect(backupDue(rule({ enabled: false }), NOW)).toBe(false);
    expect(backupDue(rule({ folder: '' }), NOW)).toBe(false);
    expect(backupDue(rule(), NOW)).toBe(true);
    expect(backupDue(rule({ lastBackupAt: NOW - 3_600_000 }), NOW)).toBe(false);
    expect(backupDue(rule({ lastBackupAt: NOW - BACKUP_INTERVAL_MS }), NOW)).toBe(true);
  });
});

describe('file names and folders', () => {
  it('names a backup by local date and time, so names sort by age', () => {
    expect(backupFileName(new Date(2026, 11, 4, 9, 5))).toBe(
      'bookcubby-backup-2026-12-04-0905.zip',
    );
    expect(
      backupFileName(new Date(2026, 11, 4, 9, 5)) < backupFileName(new Date(2026, 11, 4, 18, 0)),
    ).toBe(true);
  });

  it('joins a folder and a name with its own kind of separator', () => {
    expect(joinFolder('/a/b', 'x.zip')).toBe('/a/b/x.zip');
    expect(joinFolder('/a/b/', 'x.zip')).toBe('/a/b/x.zip');
    expect(joinFolder('C:\\Backups', 'x.zip')).toBe('C:\\Backups\\x.zip');
    expect(joinFolder('C:\\Backups\\', 'x.zip')).toBe('C:\\Backups\\x.zip');
  });
});

describe('which old backups go', () => {
  const names = [
    'bookcubby-backup-2026-12-01-0900.zip',
    'bookcubby-backup-2026-12-02-0900.zip',
    'bookcubby-backup-2026-12-03-0900.zip',
    'bookcubby-backup-2026-12-04-0900.zip',
    'bookcubby-backup-2026-12-05-0900.zip',
  ];

  it('removes the oldest beyond how many to keep', () => {
    expect(backupsToRemove(names, 3)).toEqual([names[0], names[1]]);
    expect(backupsToRemove(names, 5)).toEqual([]);
    expect(backupsToRemove(names, 30)).toEqual([]);
  });

  it('never touches a file it did not make, never keeps fewer than one, and reads nonsense as the default', () => {
    const mixed = [
      ...names,
      'holiday-photos.zip',
      'bookcubby-backup-notes.zip',
      'bookcubby-backup-2020-01-01.zip',
      'readest-backup-2020-01-01.zip',
    ];
    expect(backupsToRemove(mixed, 3)).toEqual([names[0], names[1]]);
    expect(backupsToRemove(names, 1)).toHaveLength(4);
    expect(backupsToRemove(names, -5)).toHaveLength(4);
    expect(backupsToRemove(names, 0)).toEqual([]);
    expect(backupsToRemove(names, Number.NaN)).toEqual([]);
  });
});

describe('making a backup', () => {
  const appService = {
    exists: vi.fn(async () => true),
    copyFile: vi.fn(async () => {}),
    deleteFile: vi.fn(async (..._a: unknown[]) => {}),
    readDirectory: vi.fn(),
  };
  const when = new Date(2026, 11, 6, 9, 0);

  beforeEach(() => {
    vi.clearAllMocks();
    appService.exists.mockResolvedValue(true);
    appService.readDirectory.mockResolvedValue(
      ['01', '02', '03', '04', '05', '06'].map((d) => ({
        path: `/storage/backups/bookcubby-backup-2026-12-${d}-0900.zip`,
      })),
    );
  });

  it('writes beside the others without credentials, gives it its name only when done, and prunes', async () => {
    const result = await runAutoBackup(appService as never, rule(), when);
    expect(result).toMatchObject({ ok: true, file: 'bookcubby-backup-2026-12-06-0900.zip' });
    const [, partial, options] = createBackupZipToFile.mock.calls[0]!;
    expect(partial).toBe('/storage/backups/bookcubby-backup-2026-12-06-0900.zip.partial');
    expect(options).toEqual({ includeCredentials: false });
    expect(appService.copyFile).toHaveBeenCalledWith(
      '/storage/backups/bookcubby-backup-2026-12-06-0900.zip.partial',
      'None',
      '/storage/backups/bookcubby-backup-2026-12-06-0900.zip',
      'None',
    );
    // 6 listed, keep 3: the three oldest go (the new one is among the newest).
    const removed = appService.deleteFile.mock.calls
      .map(([p]) => p as string)
      .filter((p) => !p.endsWith('.partial'));
    expect(removed).toEqual([
      '/storage/backups/bookcubby-backup-2026-12-01-0900.zip',
      '/storage/backups/bookcubby-backup-2026-12-02-0900.zip',
      '/storage/backups/bookcubby-backup-2026-12-03-0900.zip',
    ]);
  });

  it('removes nothing when the new backup fails, and leaves no half file', async () => {
    createBackupZipToFile.mockRejectedValueOnce(new Error('disk full'));
    const result = await runAutoBackup(appService as never, rule(), when);
    expect(result).toEqual({ ok: false, reason: 'failed' });
    expect(appService.copyFile).not.toHaveBeenCalled();
    expect(appService.readDirectory).not.toHaveBeenCalled();
    const deleted = appService.deleteFile.mock.calls.map(([p]) => p as string);
    expect(deleted).toEqual(['/storage/backups/bookcubby-backup-2026-12-06-0900.zip.partial']);
  });

  it('says when the folder is gone or was never chosen, without trying', async () => {
    appService.exists.mockResolvedValue(false);
    expect(await runAutoBackup(appService as never, rule(), when)).toEqual({
      ok: false,
      reason: 'folder',
    });
    expect(await runAutoBackup(appService as never, rule({ folder: '' }), when)).toEqual({
      ok: false,
      reason: 'folder',
    });
    expect(createBackupZipToFile).not.toHaveBeenCalled();
  });

  it('still succeeds when an old backup cannot be removed', async () => {
    appService.deleteFile.mockImplementation(async (p: unknown) => {
      if (String(p).includes('12-01')) throw new Error('locked');
    });
    const result = await runAutoBackup(appService as never, rule(), when);
    expect(result.ok && result.removed).toEqual([
      'bookcubby-backup-2026-12-02-0900.zip',
      'bookcubby-backup-2026-12-03-0900.zip',
    ]);
  });
});

describe('an Android folder', () => {
  const folder =
    'content://com.android.providers.downloads.documents/tree/raw%3A%2Fstorage%2Femulated%2F0%2FDownload%2FBackups';
  const deleted: string[] = [];
  const appService = {
    resolveFilePath: vi.fn(async (name: string) => `/cache/${name}`),
    deleteFile: vi.fn(async (path: string) => void deleted.push(path)),
    exists: vi.fn(async () => false),
  } as unknown as Parameters<typeof runAutoBackup>[0];

  beforeEach(() => {
    vi.clearAllMocks();
    deleted.length = 0;
    backupFolder.mockImplementation(async () => []);
  });

  it('is shown by its readable name', () => {
    expect(folderLabel(folder)).toBe('Download/Backups');
    expect(
      folderLabel('content://com.android.externalstorage.documents/tree/primary%3ABooks'),
    ).toBe('Books');
    expect(folderLabel('/home/x/backups')).toBe('/home/x/backups');
  });

  it('is written through the folder access, then pruned, never through file paths', async () => {
    const old = [1, 2, 3, 4].map((d) => `bookcubby-backup-2026-12-0${d}-0900.zip`);
    backupFolder.mockImplementation(async (r) => (r.action === 'list' ? old : []));
    const result = await runAutoBackup(appService, rule({ folder }), new Date(2026, 11, 9, 9, 0));
    expect(result).toEqual({
      ok: true,
      file: 'bookcubby-backup-2026-12-09-0900.zip',
      removed: old.slice(0, 1),
    });
    expect(backupFolder).toHaveBeenCalledWith({
      treeUri: folder,
      action: 'write',
      name: 'bookcubby-backup-2026-12-09-0900.zip',
      sourcePath: '/cache/bookcubby-backup-2026-12-09-0900.zip',
    });
    expect(appService.exists).not.toHaveBeenCalled();
    expect(deleted).toEqual(['/cache/bookcubby-backup-2026-12-09-0900.zip']);
  });

  it('reports a folder it can no longer reach without making a backup', async () => {
    backupFolder.mockRejectedValue(new Error('no permission'));
    expect(await runAutoBackup(appService, rule({ folder }))).toEqual({
      ok: false,
      reason: 'folder',
    });
    expect(createBackupZipToFile).not.toHaveBeenCalled();
  });

  it('removes nothing when the copy fails, and clears the cache', async () => {
    backupFolder.mockImplementation(async (r) => {
      if (r.action === 'write') throw new Error('full');
      return [];
    });
    expect(await runAutoBackup(appService, rule({ folder }))).toEqual({
      ok: false,
      reason: 'failed',
    });
    expect(backupFolder.mock.calls.some(([r]) => r.action === 'delete')).toBe(false);
    expect(deleted).toHaveLength(1);
  });
});
