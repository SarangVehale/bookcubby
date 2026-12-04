import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';

let settings: Record<string, unknown> = {};
const setSettings = vi.fn((next: Record<string, unknown>) => {
  settings = next;
});
const saveSettings = vi.fn(async () => {});
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(() => ({ settings, setSettings, saveSettings }), {
    getState: () => ({ settings, setSettings, saveSettings }),
  }),
}));
const selectDirectory = vi.fn();
let appService: Record<string, unknown> | null = null;
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService, envConfig: {} }),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, params?: Record<string, unknown>) =>
    key.replace(/\{\{(\w+)\}\}/g, (_m, name) => String(params?.[name] ?? '')),
}));
let tauri = true;
vi.mock('@/services/environment', () => ({ isTauriAppPlatform: () => tauri }));
const runAutoBackup = vi.fn();
vi.mock('@/services/autoBackup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/autoBackup')>()),
  runAutoBackup: (...a: unknown[]) => runAutoBackup(...a),
}));

const { AutoBackupSection } = await import('@/app/library/components/AutoBackupSection');

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  settings = {};
  tauri = true;
  appService = { isIOSApp: false, selectDirectory };
});

describe('Automatic backups', () => {
  it('is not offered on the web or on iPhone, which cannot write to a chosen folder', () => {
    tauri = false;
    const { container } = render(<AutoBackupSection />);
    expect(container.innerHTML).toBe('');
    tauri = true;
    appService = { isIOSApp: true, selectDirectory };
    const again = render(<AutoBackupSection />);
    expect(again.container.innerHTML).toBe('');
  });

  it('asks for a folder when switched on for the first time, and turns on with it', async () => {
    selectDirectory.mockResolvedValue('/storage/Backups');
    render(<AutoBackupSection />);
    fireEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(setSettings).toHaveBeenCalled());
    expect(selectDirectory).toHaveBeenCalledWith('write');
    expect(settings['autoBackup']).toMatchObject({
      enabled: true,
      folder: '/storage/Backups',
      keep: 7,
    });
  });

  it('stays off when no folder is chosen', async () => {
    selectDirectory.mockResolvedValue('');
    render(<AutoBackupSection />);
    fireEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(selectDirectory).toHaveBeenCalled());
    expect(setSettings).not.toHaveBeenCalled();
  });

  it('backs up now, records when, and says what was saved', async () => {
    settings = { autoBackup: { enabled: true, folder: '/b', keep: 3 } };
    runAutoBackup.mockResolvedValue({
      ok: true,
      file: 'bookcubby-backup-2026-12-06-0900.zip',
      removed: [],
    });
    render(<AutoBackupSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }));
    await waitFor(() => expect(screen.getByText(/Saved bookcubby-backup/)).toBeTruthy());
    expect((settings['autoBackup'] as { lastBackupAt?: number }).lastBackupAt).toBeGreaterThan(0);
  });

  it('says so when the folder is not available', async () => {
    settings = { autoBackup: { enabled: true, folder: '/gone', keep: 3 } };
    runAutoBackup.mockResolvedValue({ ok: false, reason: 'folder' });
    render(<AutoBackupSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }));
    await waitFor(() =>
      expect(screen.getByText('That folder is not available. Choose it again.')).toBeTruthy(),
    );
    expect((settings['autoBackup'] as { lastError?: string }).lastError).toBe('folder');
  });
});
