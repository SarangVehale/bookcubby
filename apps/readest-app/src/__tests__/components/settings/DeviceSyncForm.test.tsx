import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import DeviceSyncForm from '@/components/settings/integrations/DeviceSyncForm';
import { encodePairingCode } from '@/services/sync/host/pairingCode';

const joinDevice = vi.fn();
const { runFileLibrarySyncPass } = vi.hoisted(() => ({
  runFileLibrarySyncPass: vi.fn(async () => {}),
}));
const ask = vi.fn<(message: string) => Promise<boolean>>(async () => true);
let webdav: { enabled: boolean; serverUrl: string } | undefined;
let android = false;
let addresses: { ip: string; kind: 'lan' | 'vpn' }[] = [];
const invoke = vi.fn();
const startHosting = vi.fn();

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    envConfig: {},
    appService: { ask, isIOSApp: !android, isAndroidApp: android, isMobileApp: android },
  }),
}));
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  invoke: (...args: unknown[]) => invoke(...args),
}));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => android,
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (text: string) => text,
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) => select({ settings: { webdav } }),
}));
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: { getState: () => ({ library: [] }) },
}));
vi.mock('@/services/sync/host/mesh', () => ({ resetMeshBackoff: vi.fn() }));
vi.mock('@/services/sync/file/runLibrarySync', () => ({ runFileLibrarySyncPass }));
vi.mock('@/services/sync/host/libraryHost', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/host/libraryHost')>()),
  joinDevice: () => joinDevice(),
  getHostStatus: async () => ({ running: false, port: null, addresses }),
  startHosting: (...args: unknown[]) => startHosting(...args),
  reachableUrls: () => [],
}));

const join = () => {
  render(<DeviceSyncForm />);
  const code = encodePairingCode({ urls: ['http://h:1'], username: 'u', password: 'p' });
  fireEvent.change(screen.getByLabelText('Setup code'), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  webdav = undefined;
  android = false;
  addresses = [];
});

describe('joining a device', () => {
  // Found on a real phone: with sync already on, nothing else starts a sync.
  test('syncs straight away', async () => {
    webdav = { enabled: true, serverUrl: 'http://127.0.0.1:47321' };
    joinDevice.mockResolvedValue({ success: true, serverUrl: 'http://h:1' });

    join();

    await waitFor(() => expect(runFileLibrarySyncPass).toHaveBeenCalledTimes(1));
    expect(ask.mock.calls[0]![0]).toContain('keep serving');
    // No books would be left behind, so nothing is said about it.
    expect(ask.mock.calls[0]![0]).not.toContain('will not move');
  });

  test('does not sync when the connection fails', async () => {
    joinDevice.mockResolvedValue({ success: false, reason: 'unreachable' });

    join();

    await waitFor(() => expect(joinDevice).toHaveBeenCalled());
    expect(runFileLibrarySyncPass).not.toHaveBeenCalled();
  });

  // A code can arrive in a link from anyone.
  test('names the address and connects only if the reader agrees', async () => {
    ask.mockResolvedValueOnce(false);

    join();

    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(ask.mock.calls[0]![0]).toContain('Connect to {{server}}?');
    expect(joinDevice).not.toHaveBeenCalled();
  });
});

describe('sharing on Android', () => {
  const start = () => {
    android = true;
    startHosting.mockResolvedValue({ running: true, urls: [] });
    render(<DeviceSyncForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Start hosting' }));
  };

  test('asks for the notification, and says so when it is refused', async () => {
    invoke
      .mockResolvedValueOnce({ postNotification: 'prompt' })
      .mockResolvedValueOnce({ postNotification: 'denied' });

    start();

    await waitFor(() => expect(screen.getByText(/Notifications are off/)).toBeTruthy());
    expect(invoke).toHaveBeenLastCalledWith('plugin:native-tts|requestPermissions', {
      permissions: ['postNotification'],
    });
    expect(startHosting).toHaveBeenCalledTimes(1);
  });

  test('says nothing when notifications are allowed', async () => {
    invoke.mockResolvedValue({ postNotification: 'granted' });

    start();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop hosting' })).toBeTruthy());
    expect(screen.queryByText(/Notifications are off/)).toBeNull();
  });
});

describe('sharing with one press', () => {
  const press = () => {
    android = true;
    startHosting.mockResolvedValue({ running: true, addresses });
    invoke.mockResolvedValue({ postNotification: 'granted' });
    render(<DeviceSyncForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Start hosting' }));
  };

  test('asks before sharing over plain Wi-Fi, and stops at a no', async () => {
    addresses = [{ ip: '10.0.0.2', kind: 'lan' }];
    ask.mockResolvedValueOnce(false);

    press();

    await waitFor(() => expect(ask).toHaveBeenCalled());
    expect(ask.mock.calls[0]![0]).toContain('not encrypted');
    expect(startHosting).not.toHaveBeenCalled();
  });

  test('starts straight away when Tailscale can carry it', async () => {
    addresses = [{ ip: '100.64.0.1', kind: 'vpn' }];

    press();

    await waitFor(() => expect(startHosting).toHaveBeenCalledTimes(1));
    expect(ask).not.toHaveBeenCalled();
    expect(startHosting.mock.calls[0]![1]).toEqual({ allowLan: false });
  });
});
