import { useEffect, useState } from 'react';
import Dialog from '@/components/Dialog';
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
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    eventDispatcher.on(OPEN_FREE_LIBRARY, show);
    return () => eventDispatcher.off(OPEN_FREE_LIBRARY, show);
  }, []);

  if (!open) return null;
  return (
    <Dialog isOpen title={_('Free Library')} onClose={() => setOpen(false)}>
      <PopularClassics />
    </Dialog>
  );
}
