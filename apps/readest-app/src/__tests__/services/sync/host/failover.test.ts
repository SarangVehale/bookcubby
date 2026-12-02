import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { LibraryPeer } from '@/types/settings';

const joinDevice = vi.fn();
let settings: Record<string, unknown> = {};

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ settings }) },
}));
vi.mock('@/services/sync/host/libraryHost', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/sync/host/libraryHost')>()),
  joinDevice: (...args: unknown[]) => joinDevice(...args),
}));

const { maybeFailover, resetFailover, FAILOVER_INTERVAL_MS } = await import(
  '@/services/sync/host/failover'
);

const peer = (id: string, url: string): LibraryPeer => ({
  id,
  name: id,
  urls: [url],
  username: 'bookcubby',
  password: 'pw',
  addedAt: 1,
});
const env = {} as Parameters<typeof maybeFailover>[0];

beforeEach(() => {
  joinDevice.mockReset();
  resetFailover();
  settings = {
    webdav: { enabled: true, serverUrl: 'http://100.64.0.2:47321' },
    libraryPeers: [
      peer('laptop', 'http://100.64.0.2:47321'),
      peer('tablet', 'http://100.64.0.9:47321'),
    ],
  };
});

describe('moving to another device when the current one is gone', () => {
  test('tries the others, and only those holding the same library', async () => {
    joinDevice.mockResolvedValue({ success: true, serverUrl: 'http://100.64.0.9:47321' });

    expect(await maybeFailover(env, 1_000_000)).toBe(true);

    expect(joinDevice).toHaveBeenCalledTimes(1);
    expect(joinDevice.mock.calls[0]![0]).toBe(env);
    expect(joinDevice.mock.calls[0]![1]).toMatchObject({ deviceId: 'tablet' });
    expect(joinDevice.mock.calls[0]![2]).toEqual({ automatic: true });
  });

  test('tries the same device by its Tailscale address first when it was on Wi-Fi', async () => {
    settings = {
      webdav: { enabled: true, serverUrl: 'http://192.168.1.5:47321' },
      libraryPeers: [
        {
          ...peer('laptop', 'http://192.168.1.5:47321'),
          urls: ['http://192.168.1.5:47321', 'http://100.64.0.2:47321'],
        },
        peer('tablet', 'http://100.64.0.9:47321'),
      ],
    };
    joinDevice.mockResolvedValue({ success: true, serverUrl: 'http://100.64.0.2:47321' });

    expect(await maybeFailover(env, 1_000_000)).toBe(true);

    expect(joinDevice.mock.calls[0]![1]).toMatchObject({
      deviceId: 'laptop',
      urls: ['http://100.64.0.2:47321'],
    });
  });

  test('tries again only after a while', async () => {
    joinDevice.mockResolvedValue({ success: false, reason: 'unreachable' });

    expect(await maybeFailover(env, 1_000_000)).toBe(false);
    expect(await maybeFailover(env, 1_000_000 + FAILOVER_INTERVAL_MS - 1)).toBe(false);
    expect(joinDevice).toHaveBeenCalledTimes(1);
    await maybeFailover(env, 1_000_000 + FAILOVER_INTERVAL_MS);
    expect(joinDevice).toHaveBeenCalledTimes(2);
  });

  test.each([
    [
      'this device serves its own library',
      { webdav: { enabled: true, serverUrl: 'http://127.0.0.1:47321' } },
    ],
    [
      'the server in use was connected by hand',
      { webdav: { enabled: true, serverUrl: 'https://cloud.example.com' } },
    ],
    ['sync is off', { webdav: { enabled: false, serverUrl: 'http://100.64.0.2:47321' } }],
    [
      'there is nobody else to go to',
      { libraryPeers: [peer('laptop', 'http://100.64.0.2:47321')] },
    ],
  ])('does nothing when %s', async (_name, change) => {
    settings = { ...settings, ...change };

    expect(await maybeFailover(env, 1_000_000)).toBe(false);
    expect(joinDevice).not.toHaveBeenCalled();
  });
});
