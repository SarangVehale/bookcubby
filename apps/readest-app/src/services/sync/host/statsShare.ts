/**
 * Reading time by day, shared between the person's devices so streaks and goals
 * count reading on all of them. The account-based statistics sync needs a
 * server these builds do not have, so each device publishes only its own daily
 * totals in a small file in `Readest/mesh/` and reads the others' there.
 */
import type { EnvConfigType } from '@/services/environment';
import { toDateKey, getDailySeconds } from '@/services/statistics/readingStats';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import { useSettingsStore } from '@/store/settingsStore';

/** Days kept: enough for a year's heat map and the streaks. */
export const STATS_DAYS = 400;
const MAX_FILE_BYTES = 32 * 1024;
const STATS_FILE = /^stats\.([A-Za-z0-9-]{8,64})\.json$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const statsPath = (id: string) => `/Readest/mesh/stats.${id}.json`;
export const isStatsFile = (name: string) => STATS_FILE.test(name);
export const statsFileOwner = (name: string) => STATS_FILE.exec(name)?.[1] ?? null;

export interface StatsEntry {
  id: string;
  /** The publishing device's clock when it last read. */
  at: number;
  /** Local day → seconds read. */
  days: Record<string, number>;
}

export const serializeStats = (entry: StatsEntry) =>
  JSON.stringify({ v: 1, id: entry.id, t: entry.at, d: entry.days });

/** `null` for anything that is not a complete, sane file. */
export const parseStats = (text: string | null, now: number = Date.now()): StatsEntry | null => {
  if (!text || text.length > MAX_FILE_BYTES) return null;
  try {
    const data = JSON.parse(text);
    if (data?.v !== 1 || typeof data.id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(data.id)) {
      return null;
    }
    if (!data.d || typeof data.d !== 'object' || Array.isArray(data.d)) return null;
    const days: Record<string, number> = {};
    for (const [key, seconds] of Object.entries(data.d as Record<string, unknown>)) {
      // A day cannot hold more than a day, and the file cannot be from far ahead.
      if (!DAY.test(key) || !Number.isFinite(seconds) || (seconds as number) <= 0) continue;
      days[key] = Math.min(Math.floor(seconds as number), 86_400);
      if (Object.keys(days).length >= STATS_DAYS + 5) break;
    }
    const at =
      Number.isFinite(data.t) && data.t > 0 ? Math.min(Math.floor(data.t), now + 864e5) : 0;
    return { id: data.id, at, days };
  } catch {
    return null;
  }
};

/** Keep the last STATS_DAYS days of a day map. */
export const recentDays = (days: Map<string, number>, today: Date = new Date()) => {
  const cutoff = new Date(today);
  cutoff.setDate(cutoff.getDate() - STATS_DAYS);
  const from = toDateKey(cutoff);
  const out: Record<string, number> = {};
  for (const [key, seconds] of days) if (key >= from && seconds > 0) out[key] = Math.round(seconds);
  return out;
};

/** This device's own daily totals, from its statistics database. */
export const ownDays = async (envConfig: EnvConfigType): Promise<Record<string, number>> => {
  const appService = await envConfig.getAppService();
  const db = await StatisticsDb.open(appService);
  return recentDays(getDailySeconds(await db.getQuarterHourDurations()));
};

export const sameDays = (a: Record<string, number>, b: Record<string, number>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

/**
 * Remember what another device reported, when it is a device of this library
 * that the person has allowed, and newer than what is held.
 */
export const rememberPeerReading = async (
  envConfig: EnvConfigType,
  entries: StatsEntry[],
  allowedIds: ReadonlySet<string>,
) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const held = { ...(settings.peerReading ?? {}) };
  let changed = false;
  for (const entry of entries) {
    if (!allowedIds.has(entry.id)) continue;
    const known = held[entry.id];
    if (known && known.at >= entry.at && sameDays(known.days, entry.days)) continue;
    if (known && entry.at < known.at) continue;
    held[entry.id] = { at: entry.at, days: entry.days };
    changed = true;
  }
  // Nothing is kept for devices no longer listed.
  for (const id of Object.keys(held)) {
    if (!allowedIds.has(id)) {
      delete held[id];
      changed = true;
    }
  }
  if (!changed) return;
  const next = { ...settings, peerReading: held };
  setSettings(next);
  await saveSettings(envConfig, next);
};
