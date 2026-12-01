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

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { ask, isIOSApp: true } }),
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
vi.mock('@/services/sync/file/runLibrarySync', () => ({ runFileLibrarySyncPass }));
vi.mock('@/services/sync/host/libraryHost', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/host/libraryHost')>()),
  joinDevice: () => joinDevice(),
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
});

describe('joining a device', () => {
  // Found on a real phone: with sync already on, nothing else starts a sync.
  test('syncs straight away', async () => {
    webdav = { enabled: true, serverUrl: 'http://127.0.0.1:47321' };
    joinDevice.mockResolvedValue({ success: true, serverUrl: 'http://h:1' });

    join();

    await waitFor(() => expect(runFileLibrarySyncPass).toHaveBeenCalledTimes(1));
    expect(ask.mock.calls[0]![0]).toContain('serving its own library');
    // No books would be left behind, so nothing is said about it.
    expect(ask.mock.calls[0]![0]).not.toContain('will not move');
  });

  test('does not sync when the connection fails', async () => {
    joinDevice.mockResolvedValue({ success: false, reason: 'unreachable' });

    join();

    await waitFor(() => expect(joinDevice).toHaveBeenCalled());
    expect(runFileLibrarySyncPass).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });
});
