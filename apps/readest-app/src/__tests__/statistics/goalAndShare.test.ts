// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { combineDaily, getGoalStreaks } from '@/services/statistics/readingStats';
import {
  isStatsFile,
  parseStats,
  recentDays,
  sameDays,
  serializeStats,
  statsFileOwner,
  statsPath,
  STATS_DAYS,
} from '@/services/sync/host/statsShare';

const days = (entries: Record<string, number>) => new Map(Object.entries(entries));
const TODAY = new Date('2026-12-04T12:00:00');

describe('goal streaks', () => {
  const goal = 30 * 60;

  it('counts consecutive days that met the goal, to today', () => {
    const daily = days({
      '2026-12-04': 1900,
      '2026-12-03': 1800,
      '2026-12-02': 600,
      '2026-12-01': 2000,
    });
    expect(getGoalStreaks(daily, goal, TODAY)).toEqual({ current: 2, longest: 2 });
  });

  it('keeps the run alive until today has been read, and ends it when a day was missed', () => {
    expect(
      getGoalStreaks(days({ '2026-12-03': 2000, '2026-12-02': 2000 }), goal, TODAY).current,
    ).toBe(2);
    expect(
      getGoalStreaks(days({ '2026-12-02': 2000, '2026-12-01': 2000 }), goal, TODAY).current,
    ).toBe(0);
  });

  it('finds the longest run in the past', () => {
    const daily = days({
      '2026-11-01': 2000,
      '2026-11-02': 2000,
      '2026-11-03': 2000,
      '2026-11-05': 2000,
    });
    expect(getGoalStreaks(daily, goal, TODAY).longest).toBe(3);
  });

  it('has no streak without a goal', () => {
    expect(getGoalStreaks(days({ '2026-12-04': 99999 }), 0, TODAY)).toEqual({
      current: 0,
      longest: 0,
    });
  });
});

describe('reading on all devices', () => {
  it('adds the other devices’ days to this device’s', () => {
    const total = combineDaily(days({ '2026-12-04': 600, '2026-12-03': 100 }), {
      b: { days: { '2026-12-04': 900, '2026-12-02': 50 } },
      c: { days: { '2026-12-04': 60 } },
    });
    expect(Object.fromEntries(total)).toEqual({
      '2026-12-04': 1560,
      '2026-12-03': 100,
      '2026-12-02': 50,
    });
  });

  it('leaves this device’s own days untouched', () => {
    const own = days({ '2026-12-04': 600 });
    combineDaily(own, { b: { days: { '2026-12-04': 900 } } });
    expect(own.get('2026-12-04')).toBe(600);
    expect(combineDaily(own, undefined).get('2026-12-04')).toBe(600);
  });
});

describe('the shared reading-time file', () => {
  const id = 'device-b-0002';

  it('round-trips and is named for its device', () => {
    const entry = { id, at: 1234, days: { '2026-12-04': 900 } };
    expect(parseStats(serializeStats(entry))).toEqual(entry);
    expect(statsPath(id)).toBe('/Readest/mesh/stats.device-b-0002.json');
    expect(isStatsFile('stats.device-b-0002.json')).toBe(true);
    expect(statsFileOwner('stats.device-b-0002.json')).toBe(id);
    for (const bad of ['device-b-0002.json', 'stats.json', 'stats.../x.json', 'stats.short.json']) {
      expect(isStatsFile(bad)).toBe(false);
    }
  });

  it('keeps sane days only and caps a day at 24 hours', () => {
    const text = JSON.stringify({
      v: 1,
      id,
      t: 5,
      d: {
        '2026-12-04': 999999,
        'not-a-day': 5,
        '2026-12-03': -4,
        '2026-12-02': 'x',
        '2026-12-01': 60,
      },
    });
    expect(parseStats(text)?.days).toEqual({ '2026-12-04': 86400, '2026-12-01': 60 });
  });

  it('refuses nonsense and giant files, and a time far in the future', () => {
    for (const text of [
      null,
      '',
      'nope',
      '{}',
      JSON.stringify({ v: 2 }),
      JSON.stringify({ v: 1, id: '../x', d: {} }),
      JSON.stringify({ v: 1, id, d: [] }),
      'x'.repeat(40000),
    ]) {
      expect(parseStats(text)).toBeNull();
    }
    expect(parseStats(JSON.stringify({ v: 1, id, t: 9e15, d: {} }), 1000)?.at).toBeLessThan(
      1000 + 864e5 + 1,
    );
  });

  it('keeps about a year of days, and compares two sets without regard to order', () => {
    const old = new Map([
      ['2020-01-01', 600],
      ['2026-12-01', 600],
      ['2026-12-02', 0],
    ]);
    expect(recentDays(old, TODAY)).toEqual({ '2026-12-01': 600 });
    expect(STATS_DAYS).toBeGreaterThanOrEqual(366);
    expect(sameDays({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameDays({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameDays({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  });
});
