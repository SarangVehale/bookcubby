import { describe, expect, test } from 'vitest';

import type { LibraryPeer } from '@/types/settings';
import {
  MESH_MAX_PEERS,
  mergeMeshEntries,
  parseMeshEntry,
  sameEntryContent,
  serializeMeshEntry,
  type MeshEntry,
} from '@/services/sync/host/meshEntry';

const vpn = (url: string) => url.includes('100.64.');
const entry = (over: Partial<MeshEntry> = {}): MeshEntry => ({
  id: 'device-b-0002',
  name: 'Tablet',
  urls: ['http://100.64.0.9:47321'],
  username: 'bookcubby',
  password: 'pw-pw-pw-pw',
  updatedAt: 100,
  ...over,
});
const peer = (over: Partial<LibraryPeer> = {}): LibraryPeer => ({
  id: 'device-b-0002',
  name: 'Tablet',
  urls: ['http://100.64.0.9:47321'],
  username: 'bookcubby',
  password: 'pw-pw-pw-pw',
  addedAt: 1,
  source: 'code',
  updatedAt: 100,
  ...over,
});
const context = (over = {}) => ({
  sourceId: 'device-b-0002' as string | null,
  selfId: 'device-a-0001' as string | undefined,
  forgotten: [] as string[],
  isVpn: vpn,
  now: 500,
  ...over,
});

describe('a device entry file', () => {
  test('round-trips', () => {
    expect(parseMeshEntry(serializeMeshEntry(entry()))).toEqual(entry());
  });

  test('a time far in the future is refused, so it cannot outrank real updates', () => {
    const now = 1_000_000;
    const text = (t: number) =>
      JSON.stringify({
        v: 1,
        id: 'device-b-0002',
        u: 'a',
        p: 'pw-pw-pw-pw',
        urls: ['http://100.64.0.9:1'],
        t,
      });
    expect(parseMeshEntry(text(now + 1000), now)).not.toBeNull();
    expect(parseMeshEntry(text(9e15), now)).toBeNull();
    expect(parseMeshEntry(text(now + 3 * 24 * 3600_000), now)).toBeNull();
  });

  test.each([
    ['not json', 'nope'],
    ['an empty file', ''],
    ['another version', JSON.stringify({ v: 2 })],
    [
      'an id that could name another path',
      JSON.stringify({
        v: 1,
        id: '../etc/passwd',
        u: 'a',
        p: 'pw-pw-pw-pw',
        urls: ['http://100.64.0.9:1'],
      }),
    ],
    [
      'a short password',
      JSON.stringify({
        v: 1,
        id: 'device-b-0002',
        u: 'a',
        p: 'short',
        urls: ['http://100.64.0.9:1'],
      }),
    ],
    [
      'no addresses',
      JSON.stringify({ v: 1, id: 'device-b-0002', u: 'a', p: 'pw-pw-pw-pw', urls: [] }),
    ],
    [
      'an address with a login in it',
      JSON.stringify({
        v: 1,
        id: 'device-b-0002',
        u: 'a',
        p: 'pw-pw-pw-pw',
        urls: ['http://x:y@100.64.0.9:1'],
      }),
    ],
    [
      'a script address',
      JSON.stringify({
        v: 1,
        id: 'device-b-0002',
        u: 'a',
        p: 'pw-pw-pw-pw',
        urls: ['javascript:alert(1)'],
      }),
    ],
    ['a huge file', 'x'.repeat(5000)],
  ])('is refused: %s', (_name, text) => {
    expect(parseMeshEntry(text)).toBeNull();
  });

  test('carries how many books a device holds, and ignores nonsense counts', () => {
    const full = entry({ held: 12, bytes: 3_400_000 });
    expect(parseMeshEntry(serializeMeshEntry(full))).toEqual(full);
    const text = JSON.stringify({
      v: 1,
      id: 'device-b-0002',
      u: 'a',
      p: 'pw-pw-pw-pw',
      urls: ['http://100.64.0.9:1'],
      b: -5,
      s: 'many',
    });
    expect(parseMeshEntry(text)).toMatchObject({ held: undefined, bytes: undefined });
    // A change in what it holds is a change worth writing.
    expect(sameEntryContent(entry({ held: 1 }), entry({ held: 2 }))).toBe(false);
  });

  test('compares content without the time it was written', () => {
    expect(sameEntryContent(entry(), entry({ updatedAt: 999 }))).toBe(true);
    expect(sameEntryContent(entry(), entry({ password: 'other-pw-pw' }))).toBe(false);
    expect(sameEntryContent(entry(), entry({ urls: ['http://100.64.0.10:47321'] }))).toBe(false);
  });
});

describe('learning about devices from another one', () => {
  test('adds a device that was not known, over VPN addresses only', () => {
    const learned = entry({
      id: 'device-c-0003',
      urls: ['http://192.168.1.7:47321', 'http://100.64.0.12:47321'],
    });
    const next = mergeMeshEntries([], [learned], context());
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({
      id: 'device-c-0003',
      urls: ['http://100.64.0.12:47321'],
      source: 'gossip',
      approved: false,
      addedAt: 500,
    });
  });

  test('does not add a device whose entry has not been refreshed for two months', () => {
    const day = 24 * 3600 * 1000;
    const old = entry({ id: 'device-c-0003', updatedAt: 1000 });
    expect(mergeMeshEntries([], [old], context({ now: 1000 + 61 * day }))).toHaveLength(0);
    expect(mergeMeshEntries([], [old], context({ now: 1000 + 59 * day }))).toHaveLength(1);
    const unknownAge = entry({ id: 'device-d-0004', updatedAt: 0 });
    expect(mergeMeshEntries([], [unknownAge], context({ now: 1000 + 90 * day }))).toHaveLength(1);
  });

  test('keeps a Wi-Fi address of a found device aside, unused, and drops public ones', () => {
    const isLocal = (url: string) => url.includes('192.168.');
    const only = entry({ id: 'device-c-0003', urls: ['http://192.168.1.7:47321'] });
    const next = mergeMeshEntries([], [only], { ...context(), isLocal });
    expect(next[0]).toMatchObject({
      urls: [],
      lanUrls: ['http://192.168.1.7:47321'],
      source: 'gossip',
      approved: false,
    });
    // An address that is neither VPN nor private is not kept at all.
    const pub = entry({ id: 'device-d-0004', urls: ['http://203.0.113.9:47321'] });
    expect(mergeMeshEntries([], [pub], { ...context(), isLocal })).toEqual([]);
    // Without a rule for private networks, nothing is kept.
    expect(mergeMeshEntries([], [only], context())).toEqual([]);
  });

  test('never lists this device, or one the user removed', () => {
    const next = mergeMeshEntries(
      [],
      [entry({ id: 'device-a-0001' }), entry({ id: 'device-c-0003' })],
      context({ forgotten: ['device-c-0003'] }),
    );
    expect(next).toEqual([]);
  });

  test('a third device cannot change an address or password already known', () => {
    const known = peer({ id: 'device-c-0003', password: 'real-pw-pw-pw' });
    const lie = entry({
      id: 'device-c-0003',
      urls: ['http://100.64.6.6:47321'],
      password: 'fake-pw-pw-pw',
      updatedAt: 9999,
    });
    const next = mergeMeshEntries([known], [lie], context({ sourceId: 'device-b-0002' }));
    expect(next).toEqual([known]);
  });

  test('a device is believed about itself, when newer', () => {
    const known = peer({ updatedAt: 100 });
    const fresh = entry({
      urls: ['http://100.64.0.77:47321'],
      password: 'new-pw-pw-pw',
      updatedAt: 200,
    });
    const next = mergeMeshEntries([known], [fresh], context());
    expect(next[0]).toMatchObject({
      urls: ['http://100.64.0.77:47321'],
      password: 'new-pw-pw-pw',
      updatedAt: 200,
      addedAt: 1,
      source: 'code',
    });
    // Older news changes nothing.
    expect(
      mergeMeshEntries([known], [entry({ updatedAt: 50, password: 'old-pw-pw-pw' })], context()),
    ).toEqual([known]);
  });

  test('a device may move to new addresses only over VPN, unless the code already had them', () => {
    const known = peer({ urls: ['http://192.168.1.9:47321'], updatedAt: 100 });
    const moved = entry({
      urls: ['http://192.168.1.9:47321', 'http://evil.example:80', 'http://100.64.0.77:47321'],
      updatedAt: 200,
    });
    const next = mergeMeshEntries([known], [moved], context());
    expect(next[0]!.urls).toEqual(['http://192.168.1.9:47321', 'http://100.64.0.77:47321']);
    // Nothing usable left: the device is not changed.
    const gone = entry({ urls: ['http://evil.example:80'], updatedAt: 300 });
    expect(mergeMeshEntries([known], [gone], context())).toEqual([known]);
  });

  test('a device paired with an old code is not listed twice once it announces itself', () => {
    const old = peer({ id: 'http://100.64.0.9:47321', updatedAt: undefined });
    const next = mergeMeshEntries([old], [entry({ updatedAt: 200 })], context());
    expect(next).toHaveLength(1);
    expect(next[0]!.id).toBe('device-b-0002');
  });

  test('few devices can wait for approval at once', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      entry({ id: `device-w-${String(i).padStart(4, '0')}`, urls: [`http://100.64.2.${i}:47321`] }),
    );
    expect(mergeMeshEntries([], many, context({ sourceId: null }))).toHaveLength(8);
  });

  test('keeps the list bounded', () => {
    const known = Array.from({ length: 10 }, (_, i) =>
      peer({ id: `device-k-${String(i).padStart(4, '0')}`, urls: [`http://100.64.3.${i}:47321`] }),
    );
    const many = Array.from({ length: MESH_MAX_PEERS }, (_, i) =>
      entry({ id: `device-x-${String(i).padStart(4, '0')}`, urls: [`http://100.64.1.${i}:47321`] }),
    );
    expect(mergeMeshEntries(known, many, context({ sourceId: null }))).toHaveLength(MESH_MAX_PEERS);
  });
});
