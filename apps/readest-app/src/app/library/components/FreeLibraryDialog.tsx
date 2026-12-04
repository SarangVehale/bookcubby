import { useEffect, useState } from 'react';
import Dialog from '@/components/Dialog';
import { useEnv } from '@/context/EnvContext';
import { useThemeStore } from '@/store/themeStore';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { PopularClassics } from './PopularClassics';

export const OPEN_FREE_LIBRARY = 'open-free-library';

/**
 * Free books to add if the reader wants them. An extra: nothing is preinstalled,
 * and nothing is fetched until this screen is opened from the menu.
 */
export function FreeLibraryDialog() {
  const _ = useTranslation();
  const { appService } = useEnv();
  const { safeAreaInsets, navigationBarBottom } = useThemeStore();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    eventDispatcher.on(OPEN_FREE_LIBRARY, show);
    return () => eventDispatcher.off(OPEN_FREE_LIBRARY, show);
  }, []);

  if (!open) return null;
  // The sheet reaches the bottom edge of the screen, under any navigation bar.
  const navigationBar = appService?.hasSafeAreaInset
    ? Math.max(safeAreaInsets?.bottom || 0, navigationBarBottom || 0)
    : 0;
  return (
    <Dialog isOpen title={_('Free Library')} onClose={() => setOpen(false)}>
      <div style={{ paddingBottom: `${navigationBar + 16}px` }}>
        <PopularClassics />
      </div>
    </Dialog>
  );
}
