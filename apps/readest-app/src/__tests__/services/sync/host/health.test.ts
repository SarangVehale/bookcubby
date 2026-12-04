import { describe, expect, it } from 'vitest';

import type { LibraryPeer, SystemSettings } from '@/types/settings';
import { diagnoseSync, STALE_PASS_MS } from '@/services/sync/host/health';
import type { HostStatus } from '@/services/sync/host/libraryHost';

const NOW = 10_000_000;
const peer = (over: Partial<LibraryPeer> = {}): LibraryPeer => ({
  id: 'device-b-0002',
  name: 'Tablet',
  urls: ['http://100.64.0.2:47321'],
  username: 'bookcubby',
  password: 'pw-pw-pw-pw',
  addedAt: 1,
  source: 'code',
  ...over,
});
const settings = (over: Record<string, unknown> = {}) =>
  ({
    libraryHost: {
      enabled: true,
      deviceId: 'device-a-0001',
      password: 'p',
      port: 1,
      allowLan: false,
    },
    libraryPeers: [],
    ...over,
  }) as unknown as SystemSettings;
const running = (...kinds: ('vpn' | 'lan')[]): HostStatus => ({
  running: true,
  port: 47321,
  addresses: kinds.map((kind, i) => ({ ip: `100.64.0.${i + 1}`, kind })),
});
const ids = (items: { id: string }[]) => items.map((i) => i.id);
const run = (s: SystemSettings, hostStatus: HostStatus | null = running('vpn'), canHost = true) =>
  diagnoseSync({ settings: s, hostStatus, canHost, now: NOW });

describe('sync health', () => {
  it('says so when sharing is on but nothing is running', () => {
    const items = run(settings(), { running: false, port: null, addresses: [] });
    expect(items[0]).toMatchObject({ id: 'host-stopped', level: 'problem' });
  });

  it('explains a device nobody can reach, and the Wi-Fi-only case', () => {
    expect(ids(run(settings(), running()))).toContain('host-no-address');
    expect(ids(run(settings(), running('lan')))).toContain('host-no-vpn');
    expect(
      ids(
        run(
          settings({ libraryHost: { enabled: true, deviceId: 'a', allowLan: true } }),
          running('lan'),
        ),
      ),
    ).toContain('host-ok');
  });

  it('keeps an iPhone or iPad out of the hosting messages', () => {
    const items = run(settings(), null, false);
    expect(ids(items).some((id) => id.startsWith('host-'))).toBe(false);
  });

  it('tells a person with no paired devices what to do next', () => {
    expect(ids(run(settings()))).toContain('no-devices');
  });

  it.each([
    ['password', 'password-', 'problem'],
    ['other-library', 'library-', 'problem'],
    ['unreachable', 'unreachable-', 'warning'],
    ['failed', 'failed-', 'warning'],
  ])('reports a device with the error "%s"', (lastError, prefix, level) => {
    const items = run(settings({ libraryPeers: [peer({ lastError, lastSyncedAt: NOW })] }));
    const found = items.find((i) => i.id.startsWith(prefix));
    expect(found).toMatchObject({ level, params: { name: 'Tablet' } });
  });

  it('shows a device in sync, and one waiting for approval', () => {
    const items = run(
      settings({
        libraryPeers: [
          peer({ lastSyncedAt: NOW }),
          peer({ id: 'device-c-0003', name: 'Laptop', source: 'gossip', approved: false }),
        ],
      }),
    );
    expect(ids(items)).toEqual(
      expect.arrayContaining(['ok-device-b-0002', 'waiting-device-c-0003']),
    );
  });

  it('notes when nothing has synced in a while, but not when it just did', () => {
    const old = run(settings({ libraryPeers: [peer({ lastSyncedAt: NOW - STALE_PASS_MS - 1 })] }));
    expect(ids(old)).toContain('stale');
    const fresh = run(settings({ libraryPeers: [peer({ lastSyncedAt: NOW - 1000 })] }));
    expect(ids(fresh)).not.toContain('stale');
  });

  it('ignores devices the person removed and this device’s own entry', () => {
    const items = run(
      settings({
        libraryForgotten: ['device-b-0002'],
        libraryPeers: [
          peer({ lastError: 'password' }),
          peer({ id: 'device-a-0001', lastError: 'password' }),
        ],
      }),
    );
    expect(ids(items).some((id) => id.startsWith('password-'))).toBe(false);
  });
});
