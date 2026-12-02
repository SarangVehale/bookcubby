/**
 * The setup code one device shows and another pastes. It carries the server's
 * addresses and password, so it is as sensitive as the password itself.
 */

const PREFIX = 'BCPAIR1.';

export interface Pairing {
  /** Addresses to try, best first. */
  urls: string[];
  username: string;
  password: string;
  /** The serving device's id and name, for the other devices' lists. */
  deviceId?: string;
  name?: string;
}

const toBase64Url = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (text: string) => {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
};

export const encodePairingCode = ({ urls, username, password, deviceId, name }: Pairing): string =>
  PREFIX +
  toBase64Url(JSON.stringify({ v: 1, urls, u: username, p: password, i: deviceId, n: name }));

const isServerUrl = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
    );
  } catch {
    return false;
  }
};

const LINK_PREFIX = 'readest://pair?code=';

/** The link a QR code carries: a phone camera opens the app with the code filled in. */
export const pairingLinkFromCode = (code: string): string => LINK_PREFIX + code;

/** The setup code inside a pairing link, or `null` if `url` is not one. */
export const parsePairingLink = (url: string): string | null => {
  const compact = url.replace(/\s+/g, '');
  if (!compact.startsWith(LINK_PREFIX)) return null;
  const code = compact.slice(LINK_PREFIX.length);
  return decodePairingCode(code) ? code : null;
};

/** `null` for anything that is not a complete setup code. A pasted link works too. */
export const decodePairingCode = (code: string): Pairing | null => {
  // Messaging apps wrap long text, so line breaks and spaces are ignored.
  let compact = code.replace(/\s+/g, '');
  if (compact.startsWith(LINK_PREFIX)) compact = compact.slice(LINK_PREFIX.length);
  if (!compact.startsWith(PREFIX)) return null;
  try {
    const data = JSON.parse(fromBase64Url(compact.slice(PREFIX.length)));
    if (data?.v !== 1 || typeof data.u !== 'string' || typeof data.p !== 'string') return null;
    const urls = Array.isArray(data.urls) ? data.urls.filter(isServerUrl) : [];
    if (!urls.length || !data.u || !data.p) return null;
    const text = (value: unknown, max: number) =>
      typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;
    return {
      urls,
      username: data.u,
      password: data.p,
      deviceId: text(data.i, 64),
      name: text(data.n, 60),
    };
  } catch {
    return null;
  }
};
