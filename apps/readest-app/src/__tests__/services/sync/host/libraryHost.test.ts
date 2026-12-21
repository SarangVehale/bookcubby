import { beforeEach, describe, expect, test, vi } from 'vitest';

import { decodePairingCode, encodePairingCode } from '@/services/sync/host/pairingCode';

const invoke = vi.fn();
const checkConnection = vi.fn();
const persisted: Array<{ enabled: boolean; webdav: Record<string, unknown> }> = [];
let settings: Record<string, unknown> = {};

vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
// Each server's files, by address: the library id lives here.
const serverFiles = new Map<string, string>();
vi.mock('@/services/sync/providers/webdav/client', () => ({
  checkConnection: (...args: unknown[]) => checkConnection(...args),
  getFile: async (config: { serverUrl: string }, path: string) =>
    serverFiles.get(config.serverUrl + path) ?? null,
  putFile: async (config: { serverUrl: string }, path: string, body: string) =>
    void serverFiles.set(config.serverUrl + path, body),
  ensureDirectory: async () => {},
  deleteDirectory: async (config: { serverUrl: string }, path: string) => {
    for (const key of [...serverFiles.keys()])
      if (key.startsWith(`${config.serverUrl}${path}/`)) serverFiles.delete(key);
  },
}));
vi.mock('@/services/localsend/devicePrefs', () => ({ getLocalSendAlias: () => 'Test device' }));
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
  serverFiles.clear();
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

  describe('which library the other device holds', () => {
    const server = (url: string, id: string | null) => {
      if (id) serverFiles.set(`${url}/Readest/library-id.json`, JSON.stringify({ id }));
    };
    const one = {
      ...pairing,
      urls: ['http://100.64.0.2:47321'],
      deviceId: 'dev-a',
      name: 'Laptop',
    };
    const two = { ...pairing, urls: ['http://100.64.0.9:47321'], deviceId: 'dev-b', name: 'Phone' };

    test('reconnecting to the same device, same library, resets nothing', async () => {
      checkConnection.mockResolvedValue({ success: true });
      settings = {
        libraryId: 'shared-library-id',
        webdav: { serverUrl: 'http://100.64.0.2:47321', ignoreDeletionsBefore: 5000 },
      };
      server(one.urls[0]!, 'shared-library-id');

      await host.joinDevice(env, one);

      expect(forgetServerCopies).not.toHaveBeenCalled();
      expect(persisted[0]!.webdav['ignoreDeletionsBefore']).toBe(5000);
    });

    test('another library counts as a new server and is adopted', async () => {
      checkConnection.mockResolvedValue({ success: true });
      settings = { libraryId: 'my-own-library-id', webdav: { ignoreDeletionsBefore: 5000 } };
      server(one.urls[0]!, 'someone-elses-library');

      await host.joinDevice(env, one);

      expect(forgetServerCopies).toHaveBeenCalledTimes(1);
      expect(persisted[0]!.webdav['ignoreDeletionsBefore']).toBeGreaterThan(5000);
      expect(settings['libraryId']).toBe('someone-elses-library');
    });

    test("an empty server is given this device's library, and holds none of its books yet", async () => {
      checkConnection.mockResolvedValue({ success: true });
      settings = { libraryId: 'shared-library-id' };

      await host.joinDevice(env, one);

      expect(serverFiles.get(`${one.urls[0]}/Readest/library-id.json`)).toContain(
        'shared-library-id',
      );
      expect(forgetServerCopies).toHaveBeenCalledTimes(1);
    });

    test('paired devices are remembered by their own id, newest address first', async () => {
      checkConnection.mockResolvedValue({ success: true });
      await host.joinDevice(env, one);
      await host.joinDevice(env, two);
      await host.joinDevice(env, { ...one, urls: ['http://192.168.1.4:47321', ...one.urls] });

      const peers = settings['libraryPeers'] as Array<{ id: string; name: string; urls: string[] }>;
      expect(peers.map((p) => p.id).sort()).toEqual(['dev-a', 'dev-b']);
      expect(peers.find((p) => p.id === 'dev-a')!.urls[0]).toBe('http://192.168.1.4:47321');
    });

    test('moving to another device of the same library still forgets what the last one confirmed', async () => {
      checkConnection.mockResolvedValue({ success: true });
      settings = {
        libraryId: 'shared-library-id',
        webdav: { serverUrl: 'http://100.64.0.2:47321', ignoreDeletionsBefore: 5000 },
      };
      server(two.urls[0]!, 'shared-library-id');

      await host.joinDevice(env, two);

      expect(forgetServerCopies).toHaveBeenCalledTimes(1);
      expect(persisted[0]!.webdav['ignoreDeletionsBefore']).toBe(5000);
    });

    test("this device's own server is another library when it carries a different id", async () => {
      invoke.mockImplementation(async (command: string) =>
        command === 'library_server_new_password'
          ? 'generated'
          : { running: true, port: 47321, addresses: [] },
      );
      settings = { libraryId: 'joined-library-id', webdav: { ignoreDeletionsBefore: 5000 } };
      server('http://127.0.0.1:47321', 'stale-hosted-library');

      await host.startHosting(env, { allowLan: false });

      expect(forgetServerCopies).toHaveBeenCalledTimes(1);
      expect(persisted.at(-1)!.webdav['ignoreDeletionsBefore']).toBeGreaterThan(5000);
    });

    test('a hosted copy left from an earlier library is not adopted silently after a manual connect', async () => {
      invoke.mockImplementation(async (command: string) =>
        command === 'library_server_new_password'
          ? 'generated'
          : { running: true, port: 47321, addresses: [] },
      );
      // The device connected a server by hand, which cleared its library id.
      settings = { webdav: { ignoreDeletionsBefore: 5000 } };
      server('http://127.0.0.1:47321', 'earlier-hosted-library');

      await host.startHosting(env, { allowLan: false });

      expect(forgetServerCopies).toHaveBeenCalledTimes(1);
      expect(persisted.at(-1)!.webdav['ignoreDeletionsBefore']).toBeGreaterThan(5000);
    });

    test('hosting for the first time on an empty copy needs no safeguards of its own', async () => {
      invoke.mockImplementation(async (command: string) =>
        command === 'library_server_new_password'
          ? 'generated'
          : { running: true, port: 47321, addresses: [] },
      );
      settings = { webdav: { ignoreDeletionsBefore: 5000 } };

      await host.startHosting(env, { allowLan: false });

      expect(persisted.at(-1)!.webdav['ignoreDeletionsBefore']).toBe(5000);
      expect(settings['libraryId']).toEqual(expect.any(String));
    });

    test('an automatic switch uses only VPN addresses and leaves the sync choices alone', async () => {
      checkConnection.mockResolvedValue({ success: true });
      settings = {
        libraryId: 'shared-library-id',
        webdav: { syncBooks: false, strategy: 'receive' },
      };
      const both = { ...two, urls: ['http://192.168.1.9:47321', 'http://100.64.0.9:47321'] };
      server('http://100.64.0.9:47321', 'shared-library-id');

      const result = await host.joinDevice(env, both, { automatic: true });

      expect(result).toEqual({ success: true, serverUrl: 'http://100.64.0.9:47321' });
      // The password never went to the Wi-Fi address.
      expect(checkConnection).toHaveBeenCalledTimes(1);
      expect(persisted[0]!.webdav).toMatchObject({ syncBooks: false, strategy: 'receive' });
    });

    test('recognises VPN addresses and nothing else', () => {
      for (const ok of [
        'http://100.64.0.1:1',
        'http://100.127.255.1:1',
        'http://box.tail1234.ts.net:1',
        'http://[fd7a:115c:a1e0::1]:1',
      ]) {
        expect(host.isVpnUrl(ok), ok).toBe(true);
      }
      for (const bad of [
        'http://100.128.0.1:1',
        'http://100.63.9.9:1',
        'http://192.168.1.1:1',
        'http://10.0.0.5:1',
        'http://example.com',
        'http://100.64.evil.com:1',
        'http://100.64.1.1.evil.com',
        'http://100.64.0.999',
        'nonsense',
      ]) {
        expect(host.isVpnUrl(bad), bad).toBe(false);
      }
    });

    test('switching on its own never goes to a different library', async () => {
      checkConnection.mockResolvedValue({ success: true });
      settings = { libraryId: 'my-own-library-id' };
      server(one.urls[0]!, 'someone-elses-library');
      server(two.urls[0]!, 'my-own-library-id');

      expect(await host.joinDevice(env, one, { automatic: true })).toMatchObject({
        success: false,
      });
      expect(persisted).toEqual([]);
      expect(await host.joinDevice(env, two, { automatic: true })).toMatchObject({
        success: true,
      });
    });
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

  test('a device keeps its own name, and the generic one is replaced by one that tells devices apart', async () => {
    invoke.mockImplementation(async (command: string) =>
      command === 'library_server_new_password' ? 'generated' : status,
    );
    settings = {
      webdav: {},
      libraryHost: { deviceId: 'abcd1234-0000', name: 'This device', password: 'p', port: 47321 },
    };
    await host.startHosting(env, { allowLan: false });
    // The test alias stands in for a name the person chose.
    expect((settings['libraryHost'] as { name: string }).name).toBe('Test device');

    settings = {
      webdav: {},
      libraryHost: {
        deviceId: 'abcd1234-0000',
        name: 'Kitchen tablet',
        password: 'p',
        port: 47321,
      },
    };
    await host.startHosting(env, { allowLan: false });
    expect((settings['libraryHost'] as { name: string }).name).toBe('Kitchen tablet');
  });

  test('keeps the server alive in the background while hosting, and stops that when hosting stops', async () => {
    settings['keepSharing'] = true;
    invoke.mockImplementation(async (command: string) =>
      command === 'library_server_new_password' ? 'generated' : status,
    );
    const service = () =>
      invoke.mock.calls
        .filter(([c]) => c === 'plugin:native-bridge|set_library_host_service')
        .map(([, args]) => (args as { payload: { enabled: boolean } }).payload.enabled);

    const tray = () =>
      invoke.mock.calls
        .filter(([c]) => c === 'set_background_hosting')
        .map(([, args]) => (args as { enabled: boolean }).enabled);

    await host.startHosting(env, { allowLan: false });
    expect(service()).toEqual([true]);
    expect(tray()).toEqual([true]);

    await host.stopHosting(env);
    expect(service()).toEqual([true, false]);
    expect(tray()).toEqual([true, false]);
  });

  test('a background service that cannot start does not stop hosting', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'plugin:native-bridge|set_library_host_service') throw new Error('refused');
      return command === 'library_server_new_password' ? 'generated' : status;
    });
    await expect(host.startHosting(env, { allowLan: false })).resolves.toBeDefined();
    expect((settings['libraryHost'] as { enabled: boolean }).enabled).toBe(true);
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

describe('syncing with several devices at once', () => {
  const OWN = 'http://127.0.0.1:47321';
  const hosting = (libraryId = 'library-0001') => {
    settings = {
      libraryId,
      libraryHost: {
        enabled: true,
        deviceId: 'device-a-0001',
        password: 'pw',
        port: 47321,
        allowLan: false,
      },
      webdav: { enabled: true, serverUrl: OWN, username: 'bookcubby', password: 'pw' },
      libraryPeers: [],
    };
  };

  test('a device that is serving keeps its own connection when it joins another', async () => {
    hosting();
    serverFiles.set(
      'http://100.64.0.2:47321/Readest/library-id.json',
      JSON.stringify({ id: 'library-0001' }),
    );
    checkConnection.mockResolvedValue({ success: true });

    const result = await host.joinDevice(
      env,
      { ...pairing, deviceId: 'device-b-0002', name: 'Tablet' },
      { keepHosting: true },
    );

    expect(result.success).toBe(true);
    const next = settings as {
      webdav: { serverUrl: string };
      libraryPeers: { id: string; source: string }[];
    };
    expect(next.webdav.serverUrl).toBe(OWN);
    expect(next.libraryPeers).toMatchObject([{ id: 'device-b-0002', source: 'code' }]);
    expect(persisted).toHaveLength(0);
    expect(forgetServerCopies).not.toHaveBeenCalled();
  });

  test('joining a different library moves this device and its own copy to it, and drops the old devices', async () => {
    hosting('library-0001');
    (settings as { libraryPeers: unknown[] }).libraryPeers = [
      {
        id: 'device-z-0009',
        name: 'Old',
        urls: ['http://100.64.0.9:47321'],
        username: 'b',
        password: 'p',
        addedAt: 1,
      },
    ];
    serverFiles.set(
      'http://100.64.0.2:47321/Readest/library-id.json',
      JSON.stringify({ id: 'library-0002' }),
    );
    serverFiles.set(`${OWN}/Readest/library.json`, '{"old":"tombstones"}');
    checkConnection.mockResolvedValue({ success: true });

    await host.joinDevice(env, { ...pairing, deviceId: 'device-b-0002' }, { keepHosting: true });

    const next = settings as {
      libraryId: string;
      libraryPeers: { id: string }[];
      webdav: { ignoreDeletionsBefore?: number };
    };
    expect(next.libraryId).toBe('library-0002');
    expect(next.libraryPeers.map((p) => p.id)).toEqual(['device-b-0002']);
    expect(next.webdav.ignoreDeletionsBefore).toEqual(expect.any(Number));
    expect(JSON.parse(serverFiles.get(`${OWN}/Readest/library-id.json`)!)).toEqual({
      id: 'library-0002',
    });
    // Nothing of the old library stays on the served copy.
    expect(serverFiles.has(`${OWN}/Readest/library.json`)).toBe(false);
    expect(forgetServerCopies).toHaveBeenCalledTimes(1);
  });

  test('a server with no library of its own is not joined while serving', async () => {
    hosting();
    checkConnection.mockResolvedValue({ success: true });
    const result = await host.joinDevice(env, pairing, { keepHosting: true });
    expect(result).toEqual({ success: false, reason: 'unreachable' });
  });

  test('forgetting a device keeps it off the list, until its code is entered again', async () => {
    hosting();
    (settings as { libraryPeers: unknown[] }).libraryPeers = [
      {
        id: 'device-b-0002',
        name: 'Tablet',
        urls: ['http://100.64.0.2:47321'],
        username: 'b',
        password: 'p',
        addedAt: 1,
      },
    ];
    await host.forgetPeer(env, 'device-b-0002');
    let next = settings as { libraryPeers: unknown[]; libraryForgotten: string[] };
    expect(next.libraryPeers).toEqual([]);
    expect(next.libraryForgotten).toEqual(['device-b-0002']);

    serverFiles.set(
      'http://100.64.0.2:47321/Readest/library-id.json',
      JSON.stringify({ id: 'library-0001' }),
    );
    checkConnection.mockResolvedValue({ success: true });
    await host.joinDevice(env, { ...pairing, deviceId: 'device-b-0002' }, { keepHosting: true });
    next = settings as { libraryPeers: unknown[]; libraryForgotten: string[] };
    expect(next.libraryForgotten).toEqual([]);
    expect(next.libraryPeers).toHaveLength(1);
  });

  test('an automatic switch keeps what is known about a device found through another', async () => {
    settings = {
      libraryId: 'library-0001',
      webdav: { enabled: true, serverUrl: 'http://100.64.0.9:47321' },
      libraryPeers: [
        {
          id: 'device-b-0002',
          name: 'Tablet',
          urls: ['http://100.64.0.2:47321', 'http://192.168.9.9:47321'],
          username: 'b',
          password: 'p',
          addedAt: 7,
          source: 'gossip',
        },
      ],
    };
    serverFiles.set(
      'http://100.64.0.2:47321/Readest/library-id.json',
      JSON.stringify({ id: 'library-0001' }),
    );
    checkConnection.mockResolvedValue({ success: true });

    await host.joinDevice(
      env,
      {
        urls: ['http://100.64.0.2:47321'],
        username: 'b',
        password: 'p',
        deviceId: 'device-b-0002',
      },
      { automatic: true },
    );

    const next = settings as { libraryPeers: { source: string; addedAt: number }[] };
    expect(next.libraryPeers[0]).toMatchObject({ source: 'gossip', addedAt: 7 });
  });

  test('choosing a device found through another approves it, and keeps it a found device', async () => {
    settings = {
      libraryId: 'library-0001',
      webdav: { enabled: true, serverUrl: 'http://100.64.0.9:47321' },
      libraryPeers: [
        {
          id: 'device-b-0002',
          name: 'Tablet',
          urls: ['http://100.64.0.2:47321'],
          username: 'b',
          password: 'p',
          addedAt: 7,
          source: 'gossip',
          approved: false,
          updatedAt: 5,
        },
      ],
    };
    serverFiles.set(
      'http://100.64.0.2:47321/Readest/library-id.json',
      JSON.stringify({ id: 'library-0001' }),
    );
    checkConnection.mockResolvedValue({ success: true });

    await host.joinDevice(
      env,
      {
        urls: ['http://100.64.0.2:47321'],
        username: 'b',
        password: 'p',
        deviceId: 'device-b-0002',
      },
      { existing: true },
    );

    const next = settings as {
      libraryPeers: { source: string; approved: boolean; updatedAt: number }[];
    };
    expect(next.libraryPeers[0]).toMatchObject({ source: 'gossip', approved: true, updatedAt: 5 });
  });

  test('approving a device found through another allows it', async () => {
    settings = {
      libraryPeers: [
        {
          id: 'device-b-0002',
          name: 'T',
          urls: ['http://100.64.0.2:1'],
          username: 'b',
          password: 'p',
          addedAt: 1,
          source: 'gossip',
          approved: false,
        },
      ],
    };
    await host.approvePeer(env, 'device-b-0002');
    expect((settings as { libraryPeers: { approved: boolean }[] }).libraryPeers[0]!.approved).toBe(
      true,
    );
  });

  test('only numeric VPN addresses count for a device found through another', () => {
    expect(host.isVpnAddress('http://100.64.1.2:47321')).toBe(true);
    expect(host.isVpnAddress('http://[fd7a:115c:a1e0::1]:47321')).toBe(true);
    expect(host.isVpnAddress('https://anyone.tail1234.ts.net')).toBe(false);
    expect(host.isVpnAddress('http://100.64.evil.com')).toBe(false);
    expect(host.isVpnAddress('http://192.168.1.2:47321')).toBe(false);
  });

  test('knows a private-network address from a public one, and never trusts a name or a link-local address', () => {
    for (const url of [
      'http://192.168.1.2:1',
      'http://10.0.0.5:1',
      'http://172.20.1.1:1',
      'http://[fd12:3456::1]:1',
    ]) {
      expect(host.isLocalAddress(url)).toBe(true);
    }
    for (const url of [
      'http://203.0.113.9:1',
      'http://172.32.0.1:1',
      'http://192.169.1.1:1',
      'http://100.64.0.2:1',
      'http://[fd7a:115c:a1e0::1]:1',
      'http://evil.example.com:1',
      'http://192.168.1.2.evil.com:1',
      'http://phone.local:1',
      'http://169.254.1.1:1',
      'http://[fe80::1]:1',
    ]) {
      expect(host.isLocalAddress(url)).toBe(false);
    }
  });

  test('works out which home networks a found device shares with this one', () => {
    expect(host.lanPrefix('http://192.168.1.7:47321')).toBe('192.168.1.');
    expect(host.lanPrefix('http://phone.local:1')).toBeNull();
    expect(host.lanPrefix('http://[fd12::1]:1')).toBeNull();
    const own = [
      { ip: '192.168.1.8', kind: 'lan' },
      { ip: '100.64.0.1', kind: 'vpn' },
    ];
    expect(host.sharedLanPrefixes(['http://192.168.1.7:1', 'http://10.0.0.5:1'], own)).toEqual([
      '192.168.1.',
    ]);
    expect(host.sharedLanPrefixes(['http://10.0.0.5:1'], own)).toEqual([]);
    expect(host.sharedLanPrefixes(undefined, own)).toEqual([]);
  });

  test('allowing a device can include its Wi-Fi networks, and plain allowing does not', async () => {
    const peers = () => [
      {
        id: 'device-b-0002',
        name: 'T',
        urls: [],
        username: 'b',
        password: 'p',
        addedAt: 1,
        source: 'gossip',
        approved: false,
        lanUrls: ['http://192.168.1.2:1'],
      },
    ];
    const first = () => (settings as { libraryPeers: Record<string, unknown>[] }).libraryPeers[0];
    settings = { libraryPeers: peers() };
    await host.approvePeer(env, 'device-b-0002');
    expect(first()).toMatchObject({ approved: true, trustLan: false });
    settings = { libraryPeers: peers() };
    await host.approvePeer(env, 'device-b-0002', { trustLan: true, lanPrefixes: ['192.168.1.'] });
    expect(first()).toMatchObject({ approved: true, trustLan: true, lanPrefixes: ['192.168.1.'] });
    // Trust with no network to tie it to is not trust.
    settings = { libraryPeers: peers() };
    await host.approvePeer(env, 'device-b-0002', { trustLan: true, lanPrefixes: [] });
    expect(first()).toMatchObject({ approved: true, trustLan: false });
  });

  test('Wi-Fi use can be switched on later for the networks this device is on, and off again', async () => {
    const base = {
      id: 'device-b-0002',
      name: 'T',
      urls: [],
      username: 'b',
      password: 'p',
      addedAt: 1,
      source: 'gossip',
      approved: true,
      lanUrls: ['http://192.168.1.2:1'],
    };
    const first = () => (settings as { libraryPeers: Record<string, unknown>[] }).libraryPeers[0];
    settings = { libraryPeers: [{ ...base }] };
    await host.setPeerLanTrust(env, 'device-b-0002', true, ['192.168.1.']);
    expect(first()).toMatchObject({ trustLan: true, lanPrefixes: ['192.168.1.'] });
    await host.setPeerLanTrust(env, 'device-b-0002', false);
    expect(first()).toMatchObject({ trustLan: false });
    expect(first()!['lanPrefixes']).toBeUndefined();
    // On no known network, trust is not given.
    await host.setPeerLanTrust(env, 'device-b-0002', true, []);
    expect(first()).toMatchObject({ trustLan: false });
  });

  test('a device still named generically gets a name that tells devices apart when hosting is restored', async () => {
    invoke.mockImplementation(async () => status);
    const saved: Record<string, unknown>[] = [];
    const store = {
      saveSettings: async (next: unknown) => void saved.push(next as Record<string, unknown>),
    };
    const generic = {
      libraryHost: {
        enabled: true,
        deviceId: 'abcd1234-0000',
        name: 'This device',
        password: 'p',
        port: 47321,
      },
    };
    settings = generic;
    await host.restoreHosting(generic as never, store);
    expect(saved).toHaveLength(1);
    expect((saved[0]!['libraryHost'] as { name: string }).name).toMatch(
      /^(Test device|Device abcd)$/,
    );

    saved.length = 0;
    const named = { libraryHost: { ...generic.libraryHost, name: 'Kitchen tablet' } };
    settings = named;
    await host.restoreHosting(named as never, store);
    expect(saved).toHaveLength(0);
  });
});
