import { beforeEach, describe, expect, test, vi } from 'vitest';

import { decodePairingCode, encodePairingCode } from '@/services/sync/host/pairingCode';

const invoke = vi.fn();
const checkConnection = vi.fn();
const persisted: Array<{ enabled: boolean; webdav: Record<string, unknown> }> = [];
let settings: Record<string, unknown> = {};

vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@/services/sync/providers/webdav/client', () => ({
  checkConnection: (...args: unknown[]) => checkConnection(...args),
}));
vi.mock('@/services/sync/cloudSyncActivation', () => ({
  persistCloudProviderEnabled: async (
    _env: unknown,
    _kind: string,
    enabled: boolean,
    mutate: (s: Record<string, unknown>) => { webdav: Record<string, unknown> } = (s) => s as never,
  ) => {
    const next = mutate(settings) as { webdav: Record<string, unknown> };
    settings = next;
    persisted.push({ enabled, webdav: next.webdav });
  },
}));
const forgetServerCopies = vi.fn(async () => {});
vi.mock('@/services/sync/webdavSwitch', () => ({ forgetServerCopies }));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: {
    getState: () => ({
      settings,
      setSettings: (next: Record<string, unknown>) => (settings = next),
      saveSettings: async () => {},
    }),
  },
}));

const host = await import('@/services/sync/host/libraryHost');
const env = {} as Parameters<typeof host.joinDevice>[0];
const pairing = {
  urls: ['http://100.64.0.2:47321', 'http://192.168.1.4:47321'],
  username: 'bookcubby',
  password: 'abc',
};

beforeEach(() => {
  invoke.mockReset();
  checkConnection.mockReset();
  persisted.length = 0;
  forgetServerCopies.mockClear();
  settings = { webdav: {} };
});

describe('setup code', () => {
  test('survives being wrapped by a messaging app', () => {
    const code = encodePairingCode(pairing);
    const wrapped = code.replace(/(.{20})/g, '$1\n ');
    expect(decodePairingCode(wrapped)).toEqual(pairing);
  });

  test.each([
    ['empty text', ''],
    ['another kind of text', 'https://example.com'],
    ['a cut-off code', encodePairingCode(pairing).slice(0, 40)],
    ['no usable address', encodePairingCode({ ...pairing, urls: ['file:///etc/passwd'] })],
    ['a login inside an address', encodePairingCode({ ...pairing, urls: ['http://a:b@host'] })],
    ['no password', encodePairingCode({ ...pairing, password: '' })],
  ])('rejects %s', (_name, code) => {
    expect(decodePairingCode(code)).toBeNull();
  });
});

describe('joining a device', () => {
  test('uses the first address that answers, with book upload on', async () => {
    settings = { webdav: { syncBooks: false, strategy: 'receive' } };
    checkConnection
      .mockResolvedValueOnce({ success: false, code: 'NETWORK' })
      .mockResolvedValueOnce({ success: true });

    const result = await host.joinDevice(env, pairing);

    expect(result).toEqual({ success: true, serverUrl: pairing.urls[1] });
    expect(persisted).toHaveLength(1);
    expect(persisted[0]!.webdav).toMatchObject({
      serverUrl: pairing.urls[1],
      syncBooks: true,
      strategy: 'silent',
    });
    expect(persisted[0]!.webdav['ignoreDeletionsBefore']).toEqual(expect.any(Number));
    expect(forgetServerCopies).toHaveBeenCalledTimes(1);

    // The same library again: backup status and the cutoff both stay.
    checkConnection.mockReset().mockResolvedValue({ success: true });
    await host.joinDevice(env, { ...pairing, urls: [pairing.urls[1]!] });
    expect(forgetServerCopies).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['AUTH_FAILED', 'password'],
    ['NETWORK', 'unreachable'],
  ])('changes nothing when every address fails with %s', async (code, reason) => {
    checkConnection.mockResolvedValue({ success: false, code });

    expect(await host.joinDevice(env, pairing)).toEqual({ success: false, reason });
    expect(persisted).toEqual([]);
    expect(forgetServerCopies).not.toHaveBeenCalled();
  });
});

describe('hosting', () => {
  const status = {
    running: true,
    port: 47321,
    addresses: [
      { ip: '100.64.0.2', kind: 'vpn' as const },
      { ip: '192.168.1.4', kind: 'lan' as const },
    ],
  };

  test('the code carries a Wi-Fi address only when that was allowed', () => {
    const base = { enabled: true, password: 'pw', port: 47321 };
    const without = host.hostPairingCode(status, { ...base, allowLan: false })!;
    expect(decodePairingCode(without)!.urls).toEqual(['http://100.64.0.2:47321']);
    const withLan = host.hostPairingCode(status, { ...base, allowLan: true })!;
    expect(decodePairingCode(withLan)!.urls).toHaveLength(2);
    expect(
      host.hostPairingCode(
        { ...status, addresses: [status.addresses[1]!] },
        { ...base, allowLan: false },
      ),
    ).toBeNull();
  });

  test('keeps the password across restarts and makes one only when needed', async () => {
    invoke.mockImplementation(async (command: string) =>
      command === 'library_server_new_password' ? 'generated' : status,
    );

    await host.startHosting(env, { allowLan: false });
    await host.startHosting(env, { allowLan: true });

    expect(invoke.mock.calls.filter(([c]) => c === 'library_server_new_password')).toHaveLength(1);
    expect(settings['libraryHost']).toMatchObject({ password: 'generated', allowLan: true });
    expect(persisted.at(-1)!.webdav['serverUrl']).toBe('http://127.0.0.1:47321');
  });

  test('saves nothing when the server cannot start', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'library_server_new_password') return 'generated';
      throw new Error('Port 47321 is already in use');
    });

    await expect(host.startHosting(env, { allowLan: false })).rejects.toThrow('already in use');
    expect(settings['libraryHost']).toBeUndefined();
    expect(persisted).toEqual([]);
  });
});
