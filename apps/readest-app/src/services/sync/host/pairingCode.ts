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

export const encodePairingCode = ({ urls, username, password }: Pairing): string =>
  PREFIX + toBase64Url(JSON.stringify({ v: 1, urls, u: username, p: password }));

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

/** `null` for anything that is not a complete setup code. */
export const decodePairingCode = (code: string): Pairing | null => {
  // Messaging apps wrap long text, so line breaks and spaces are ignored.
  const compact = code.replace(/\s+/g, '');
  if (!compact.startsWith(PREFIX)) return null;
  try {
    const data = JSON.parse(fromBase64Url(compact.slice(PREFIX.length)));
    if (data?.v !== 1 || typeof data.u !== 'string' || typeof data.p !== 'string') return null;
    const urls = Array.isArray(data.urls) ? data.urls.filter(isServerUrl) : [];
    if (!urls.length || !data.u || !data.p) return null;
    return { urls, username: data.u, password: data.p };
  } catch {
    return null;
  }
};
