import { beforeEach, describe, expect, it, vi } from 'vitest';

const { check, ask, relaunch, state, system } = vi.hoisted(() => ({
  system: { os: 'linux', minimized: false },
  check: vi.fn(),
  ask: vi.fn(),
  relaunch: vi.fn(),
  state: { settings: {} as { autoInstallUpdates?: boolean } },
}));

vi.mock('@tauri-apps/plugin-updater', () => ({ check }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: () => system.os }));
vi.mock('@tauri-apps/api/window', () => ({
  getAllWindows: async () => [
    { isVisible: async () => true, isMinimized: async () => system.minimized },
  ],
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch }));
vi.mock('@/store/settingsStore', () => ({ useSettingsStore: { getState: () => state } }));

const _ = (text: string) => text;
const load = async () => (await import('@/services/selfUpdate')).checkSelfUpdate;
const newVersion = () => ({ version: '9.9.9', downloadAndInstall: vi.fn() });

describe('checkSelfUpdate', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    state.settings = {};
    system.os = 'linux';
    system.minimized = false;
  });

  it('installs nothing without a yes', async () => {
    const update = newVersion();
    check.mockResolvedValue(update);
    ask.mockResolvedValue(false);
    expect(await (await load())(_, false)).toBe(true);
    expect(update.downloadAndInstall).not.toHaveBeenCalled();
  });

  it('installs and restarts when the person agrees to both', async () => {
    const update = newVersion();
    check.mockResolvedValue(update);
    ask.mockResolvedValue(true);
    await (await load())(_, false);
    expect(update.downloadAndInstall).toHaveBeenCalledOnce();
    expect(relaunch).toHaveBeenCalledOnce();
  });

  it('installs without asking when told to, and does not restart mid-use', async () => {
    state.settings = { autoInstallUpdates: true };
    const update = newVersion();
    check.mockResolvedValue(update);
    const run = await load();
    await run(_, false);
    await run(_, false);
    expect(update.downloadAndInstall).toHaveBeenCalledOnce();
    expect(ask).not.toHaveBeenCalled();
    expect(relaunch).not.toHaveBeenCalled();
  });

  // Installing on Windows closes the app.
  it('asks on Windows while a window is in front, and not otherwise', async () => {
    state.settings = { autoInstallUpdates: true };
    system.os = 'windows';
    const update = newVersion();
    check.mockResolvedValue(update);
    ask.mockResolvedValue(false);
    await (await load())(_, false);
    expect(ask).toHaveBeenCalledOnce();
    expect(update.downloadAndInstall).not.toHaveBeenCalled();

    system.minimized = true;
    await (await load())(_, false);
    expect(ask).toHaveBeenCalledOnce();
    expect(update.downloadAndInstall).toHaveBeenCalledOnce();
  });

  it('reports a failure only when the person asked', async () => {
    check.mockRejectedValue(new Error('offline'));
    const run = await load();
    expect(await run(_, false)).toBe(false);
    await expect(run(_, true)).rejects.toThrow('offline');
  });
});
