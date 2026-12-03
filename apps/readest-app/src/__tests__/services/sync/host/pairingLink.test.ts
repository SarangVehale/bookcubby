import { describe, it, expect } from 'vitest';
import {
  decodePairingCode,
  encodePairingCode,
  pairingLinkFromCode,
  parsePairingLink,
} from '@/services/sync/host/pairingCode';
import {
  onPendingPairing,
  setPendingPairing,
  takePendingPairing,
} from '@/services/sync/host/pendingPairing';

const pairing = {
  urls: ['http://100.64.0.9:7421'],
  username: 'reader',
  password: 'abcDEF123',
  deviceId: 'dev-1',
  name: 'Phone',
};
const code = encodePairingCode(pairing);

describe('pairing links', () => {
  it('round-trips a setup code through a link', () => {
    const link = pairingLinkFromCode(code);
    expect(link.startsWith('readest://pair?code=BCPAIR1.')).toBe(true);
    expect(parsePairingLink(link)).toBe(code);
  });

  it('accepts a link that a messaging app wrapped over several lines', () => {
    const link = pairingLinkFromCode(code);
    const wrapped = `${link.slice(0, 40)}\n ${link.slice(40, 90)}\n${link.slice(90)}`;
    expect(parsePairingLink(wrapped)).toBe(code);
  });

  it('lets the join box take a whole link as well as a bare code', () => {
    expect(decodePairingCode(pairingLinkFromCode(code))).toEqual(pairing);
    expect(decodePairingCode(code)).toEqual(pairing);
  });

  it('refuses everything that is not a complete pairing link', () => {
    for (const url of [
      'readest://pair?code=',
      'readest://pair?code=BCPAIR1.notbase64!!',
      'readest://pair?code=BCPAIR1.' + 'e30', // {}
      'readest://link?code=' + code,
      'https://example.com/pair?code=' + code,
      'readest://pair?other=' + code,
      'not a url',
      '',
    ]) {
      expect(parsePairingLink(url)).toBeNull();
    }
  });

  it('keeps a pending code in memory for one reading only', () => {
    expect(takePendingPairing()).toBeNull();
    setPendingPairing(code);
    expect(takePendingPairing()).toBe(code);
    expect(takePendingPairing()).toBeNull();
  });

  it('tells a screen that is already open when a link arrives', () => {
    let seen: string | null = null;
    const stop = onPendingPairing(() => {
      seen = takePendingPairing();
    });
    setPendingPairing(code);
    expect(seen).toBe(code);
    stop();
    seen = null;
    setPendingPairing(code);
    expect(seen).toBeNull();
    takePendingPairing();
  });
});
