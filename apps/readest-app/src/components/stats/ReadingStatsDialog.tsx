import React, { useEffect, useState } from 'react';
import Dialog from '@/components/Dialog';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import { isSyncCategoryEnabled } from '@/services/sync/syncCategories';
import {
  combineDaily,
  getDailySeconds,
  getGoalStreaks,
  getStreaks,
  toDateKey,
} from '@/services/statistics/readingStats';
import { useSettingsStore } from '@/store/settingsStore';
import { BoxedList, SettingsRow } from '@/components/settings/primitives';
import { formatDuration } from '@/utils/duration';
import { getLocale } from '@/utils/misc';
import ReadingTimeChart from './ReadingTimeChart';
import ReadingHeatmap from './ReadingHeatmap';

export const setReadingStatsDialogVisible = (visible: boolean) => {
  const dialog = document.getElementById('reading_stats_window');
  if (dialog) {
    const event = new CustomEvent('setDialogVisibility', {
      detail: { visible },
    });
    dialog.dispatchEvent(event);
  }
};

interface ReadingStats {
  daily: Map<string, number>;
  totals: { seconds: number; books: number; pages: number };
}

const ReadingStatsContent: React.FC = () => {
  const _ = useTranslation();
  const { appService, envConfig } = useEnv();
  const { user } = useAuth();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const [stats, setStats] = useState<ReadingStats | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!appService) return;
    let cancelled = false;
    const load = async (db: StatisticsDb) => {
      const [quarters, totals] = await Promise.all([
        db.getQuarterHourDurations(),
        db.getReadingTotals(),
      ]);
      if (!cancelled) setStats({ daily: getDailySeconds(quarters), totals });
    };
    StatisticsDb.open(appService)
      .then(async (db) => {
        await load(db);
        // Only an open book pulls stats, so from the library this device may
        // not have the account's other devices yet: show what's here, then pull.
        if (user && isSyncCategoryEnabled('stats')) {
          // Loaded here so the menus that import this dialog don't pull the
          // sync client (and its API base URL) into their module graph.
          const [{ SyncClient }, { pullStats }] = await Promise.all([
            import('@/libs/sync'),
            import('@/services/statistics/statsSync'),
          ]);
          await pullStats(db, new SyncClient()).catch((err) =>
            console.warn('Failed to pull reading stats:', err),
          );
          await load(db);
        }
      })
      .catch((err) => {
        console.error('Failed to load reading stats:', err);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [appService, user]);

  if (failed) {
    return (
      <p className='text-base-content/70 py-10 text-center'>
        {_('Failed to load reading statistics')}
      </p>
    );
  }
  if (!stats) return null;

  const { totals } = stats;
  // Reading on the person's other devices counts toward the days and streaks.
  const others = Object.keys(settings.peerReading ?? {}).length;
  const daily = combineDaily(stats.daily, settings.peerReading);
  const streaks = getStreaks(daily);
  const goalMinutes = settings.readingGoalMinutes ?? 0;
  const goalStreaks = getGoalStreaks(daily, goalMinutes * 60);
  const todaySeconds = daily.get(toDateKey(new Date())) ?? 0;
  const setGoal = async (minutes: number) => {
    const next = { ...settings, readingGoalMinutes: minutes };
    setSettings(next);
    await saveSettings(envConfig, next);
  };
  const time = (seconds: number) => formatDuration(Math.floor(seconds / 60), _);
  const days = (count: number) => _('{{count}} days', { count });

  return (
    <div className='flex flex-col gap-6 pb-6'>
      <BoxedList title={_('Reading Time')} innerClassName='pe-4 py-4'>
        <ReadingTimeChart daily={daily} />
      </BoxedList>
      <BoxedList title={_('Activity')} innerClassName='pe-4 py-4'>
        <ReadingHeatmap daily={daily} />
      </BoxedList>
      <BoxedList title={_('Overview')}>
        <SettingsRow label={_('Today')}>
          <span className='tabular-nums'>{time(daily.get(toDateKey(new Date())) ?? 0)}</span>
        </SettingsRow>
        {others > 0 && (
          <SettingsRow label={_('Other devices')}>
            <span className='text-base-content/70 text-sm'>
              {_('Reading on {{count}} other device(s) is included', { count: others })}
            </span>
          </SettingsRow>
        )}
        <SettingsRow label={_('Daily goal')}>
          <select
            className='select select-bordered select-sm eink-bordered'
            value={goalMinutes}
            aria-label={_('Daily goal')}
            onChange={(e) => void setGoal(Number(e.target.value))}
          >
            <option value={0}>{_('Off')}</option>
            {[10, 15, 20, 30, 45, 60, 90, 120].map((m) => (
              <option key={m} value={m}>
                {_('{{count}} min', { count: m })}
              </option>
            ))}
          </select>
        </SettingsRow>
        {goalMinutes > 0 && (
          <>
            <SettingsRow label={_('Goal today')}>
              <span className='tabular-nums'>
                {_('{{done}} of {{goal}} min', {
                  done: Math.floor(todaySeconds / 60),
                  goal: goalMinutes,
                })}
                {todaySeconds >= goalMinutes * 60 ? ' ✓' : ''}
              </span>
            </SettingsRow>
            <SettingsRow label={_('Goal streak')}>
              <span className='tabular-nums'>{days(goalStreaks.current)}</span>
            </SettingsRow>
          </>
        )}
        <SettingsRow label={_('Current Streak')}>
          <span className='tabular-nums'>{days(streaks.current)}</span>
        </SettingsRow>
        <SettingsRow label={_('Longest Streak')}>
          <span className='tabular-nums'>{days(streaks.longest)}</span>
        </SettingsRow>
      </BoxedList>
      <BoxedList title={_('All Time')}>
        <SettingsRow label={_('Reading Time')}>
          <span className='tabular-nums'>{time(totals.seconds)}</span>
        </SettingsRow>
        <SettingsRow label={_('Books')}>
          <span className='tabular-nums'>{totals.books.toLocaleString(getLocale())}</span>
        </SettingsRow>
        <SettingsRow label={_('Pages')}>
          <span className='tabular-nums'>{totals.pages.toLocaleString(getLocale())}</span>
        </SettingsRow>
      </BoxedList>
    </div>
  );
};

export const ReadingStatsDialog: React.FC = () => {
  const _ = useTranslation();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const handleCustomEvent = (event: CustomEvent) => {
      setIsOpen(event.detail.visible);
    };

    const el = document.getElementById('reading_stats_window');
    if (el) {
      el.addEventListener('setDialogVisibility', handleCustomEvent as EventListener);
    }

    return () => {
      if (el) {
        el.removeEventListener('setDialogVisibility', handleCustomEvent as EventListener);
      }
    };
  }, []);

  return (
    <Dialog
      id='reading_stats_window'
      isOpen={isOpen}
      title={_('Reading Statistics')}
      onClose={() => setIsOpen(false)}
      useOverlayScroll
      boxClassName='sm:h-[85%]! sm:w-[560px]! sm:max-w-(--breakpoint-sm)!'
      contentClassName='px-4! sm:px-6!'
    >
      {isOpen && <ReadingStatsContent />}
    </Dialog>
  );
};

export default ReadingStatsDialog;
