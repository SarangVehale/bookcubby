/**
 * What a device publishes so its other devices can find it: one small file per
 * device, in the `Readest/mesh/` folder of every device it syncs with. A device
 * only ever writes its own file, so two devices never overwrite each other.
 *
 * The files hold a password, and are served only to devices that already know
 * the serving device's own password.
 */
import type { LibraryPeer } from '@/types/settings';

export const MESH_DIR = '/Readest/mesh';
export const MESH_MAX_PEERS = 16;
const MAX_FILE_BYTES = 4096;
const MAX_URLS = 8;
const MAX_CLOCK_AHEAD_MS = 24 * 60 * 60 * 1000;
/** Devices waiting for the user's approval; more would only crowd out real ones. */
const MAX_WAITING = 8;

const VALID_ID = /^[A-Za-z0-9-]{8,64}$/;

export interface MeshEntry {
  id: string;
  name: string;
  urls: string[];
  username: string;
  password: string;
  /** The publishing device's clock when its details last changed. */
  updatedAt: number;
  /** Books with a file on that device, and their size in bytes. */
  held?: number;
  bytes?: number;
}

export const meshEntryPath = (id: string) => `${MESH_DIR}/${id}.json`;

const isServerUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 200) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
    );
  } catch {
    return false;
  }
};

/** `null` for anything that is not a complete entry. */
export const parseMeshEntry = (text: string | null, now: number = Date.now()): MeshEntry | null => {
  if (!text || text.length > MAX_FILE_BYTES) return null;
  try {
    const data = JSON.parse(text);
    if (data?.v !== 1) return null;
    if (typeof data.id !== 'string' || !VALID_ID.test(data.id)) return null;
    if (typeof data.u !== 'string' || !data.u || data.u.length > 64) return null;
    if (typeof data.p !== 'string' || data.p.length < 8 || data.p.length > 128) return null;
    const urls = Array.isArray(data.urls) ? data.urls.filter(isServerUrl).slice(0, MAX_URLS) : [];
    if (!urls.length) return null;
    const name =
      typeof data.n === 'string' && data.n.length > 0 && data.n.length <= 60 ? data.n : 'Device';
    // A time far ahead would outrank every real update from that device.
    if (Number.isFinite(data.t) && data.t > now + MAX_CLOCK_AHEAD_MS) return null;
    const updatedAt = Number.isFinite(data.t) && data.t > 0 ? Math.floor(data.t) : 0;
    const count = (value: unknown) =>
      Number.isFinite(value) && (value as number) >= 0 && (value as number) < 1e15
        ? Math.floor(value as number)
        : undefined;
    return {
      id: data.id,
      name,
      urls,
      username: data.u,
      password: data.p,
      updatedAt,
      held: count(data.b),
      bytes: count(data.s),
    };
  } catch {
    return null;
  }
};

/** The file's text. `t` is left out of the comparison in {@link sameEntryContent}. */
export const serializeMeshEntry = (entry: MeshEntry): string =>
  JSON.stringify({
    v: 1,
    id: entry.id,
    n: entry.name,
    urls: entry.urls,
    u: entry.username,
    p: entry.password,
    t: entry.updatedAt,
    b: entry.held,
    s: entry.bytes,
  });

/** A serving device rewrites its entry this often, so a live device can be told from a gone one. */
export const MESH_REFRESH_MS = 12 * 60 * 60 * 1000;
/** A device learned through another is not added when its entry is older than this. */
export const MESH_EXPIRE_MS = 60 * 24 * 60 * 60 * 1000;

export const sameEntryContent = (a: MeshEntry, b: MeshEntry): boolean =>
  a.id === b.id &&
  a.name === b.name &&
  a.username === b.username &&
  a.password === b.password &&
  a.held === b.held &&
  a.bytes === b.bytes &&
  a.urls.length === b.urls.length &&
  a.urls.every((u, i) => u === b.urls[i]);

/**
 * Fold entries read from `sourceId`'s server into the paired devices.
 *
 * What a device says about itself is believed, since it holds its own password.
 * What it says about a third device only adds one that was missing: it never
 * changes an address or password already known, so a server cannot redirect
 * another device's login. Those addresses are limited to `isVpn` ones, because
 * a password is sent to them without anyone having looked.
 */
export const mergeMeshEntries = (
  peers: LibraryPeer[],
  entries: MeshEntry[],
  context: {
    sourceId: string | null;
    selfId: string | undefined;
    forgotten: string[];
    /** Addresses a device learned through another may be contacted at (numeric VPN addresses). */
    isVpn: (url: string) => boolean;
    /** Addresses on a private network: kept for a device, but used only if the person trusts it. */
    isLocal?: (url: string) => boolean;
    now: number;
  },
): LibraryPeer[] => {
  const next = [...peers];
  for (const entry of entries) {
    if (entry.id === context.selfId || context.forgotten.includes(entry.id)) continue;
    // A device paired with an old code has its first address as its id: it is the
    // same device when the entry shares an address, so it is not listed twice.
    const legacy = next.findIndex(
      (p) =>
        /^https?:\/\//.test(p.id) &&
        p.id !== entry.id &&
        p.urls.some((u) => entry.urls.includes(u)) &&
        !next.some((q) => q.id === entry.id),
    );
    if (legacy >= 0) next[legacy] = { ...next[legacy]!, id: entry.id };
    const index = next.findIndex((p) => p.id === entry.id);
    const selfReported = entry.id === context.sourceId;
    if (index >= 0) {
      const known = next[index]!;
      if (!selfReported || entry.updatedAt <= (known.updatedAt ?? 0)) continue;
      // New addresses are held to the same rule as a device learned through
      // another, unless this device already knew them from the person's own code.
      const urls = entry.urls.filter((u) => context.isVpn(u) || known.urls.includes(u));
      const lanUrls = (context.isLocal ? entry.urls.filter(context.isLocal) : []).slice(0, 6);
      if (!urls.length && !lanUrls.length) continue;
      next[index] = {
        ...known,
        held: entry.held,
        bytes: entry.bytes,
        name: entry.name,
        urls: urls.length ? urls : known.urls,
        lanUrls: known.source === 'gossip' ? lanUrls : known.lanUrls,
        username: entry.username,
        password: entry.password,
        updatedAt: entry.updatedAt,
      };
      continue;
    }
    if (entry.updatedAt > 0 && context.now - entry.updatedAt > MESH_EXPIRE_MS) continue;
    if (next.length >= MESH_MAX_PEERS) continue;
    if (next.filter((p) => p.source === 'gossip' && p.approved !== true).length >= MAX_WAITING)
      continue;
    const urls = entry.urls.filter(context.isVpn);
    const lanUrls = (context.isLocal ? entry.urls.filter(context.isLocal) : []).slice(0, 6);
    if (!urls.length && !lanUrls.length) continue;
    next.push({
      id: entry.id,
      name: entry.name,
      urls,
      username: entry.username,
      password: entry.password,
      addedAt: context.now,
      source: 'gossip',
      approved: false,
      lanUrls: lanUrls.length ? lanUrls : undefined,
      updatedAt: entry.updatedAt,
      held: entry.held,
      bytes: entry.bytes,
    });
  }
  return next;
};
