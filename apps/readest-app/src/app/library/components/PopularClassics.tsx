import clsx from 'clsx';
import { useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { addClassic } from '@/services/catalog/addClassic';
import { CLASSICS, classicCoverUrl, inLibrary, type Classic } from '@/services/catalog/classics';

const FIRST_SHOWN = 8;

type Progress = { state: 'adding'; fraction: number } | { state: 'failed' };

/** Well-loved books in the public domain, one tap each, ahead of the catalogs. */
export function PopularClassics() {
  const _ = useTranslation();
  const { appService } = useEnv();
  const library = useLibraryStore((s) => s.library);
  const [progress, setProgress] = useState<Record<number, Progress | undefined>>({});
  const [showAll, setShowAll] = useState(false);

  const add = async (classic: Classic) => {
    if (!appService) return;
    setProgress((p) => ({ ...p, [classic.id]: { state: 'adding', fraction: 0 } }));
    const result = await addClassic(appService, classic, (fraction) =>
      setProgress((p) => ({ ...p, [classic.id]: { state: 'adding', fraction } })),
    );
    setProgress((p) => ({
      ...p,
      [classic.id]: result.status === 'failed' ? { state: 'failed' } : undefined,
    }));
  };

  const shown = showAll ? CLASSICS : CLASSICS.slice(0, FIRST_SHOWN);

  return (
    <section className='px-4 pb-4' aria-label={_('Popular classics')}>
      <h3 className='pt-4 font-semibold'>{_('Popular classics')}</h3>
      <p className='text-base-content/70 pb-2 text-sm leading-relaxed'>
        {_(
          'Well-loved books in the public domain, from Project Gutenberg’s mirrors. Nothing is contacted until you add one.',
        )}
      </p>
      <ul className='divide-base-200 divide-y'>
        {shown.map((classic) => {
          const state = progress[classic.id];
          const have = inLibrary(classic, library);
          return (
            <li key={classic.id} className='flex items-center gap-3 py-2'>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={classicCoverUrl(classic)}
                alt=''
                loading='lazy'
                className='bg-base-200 h-14 w-10 shrink-0 rounded object-cover'
                onError={(e) => (e.currentTarget.style.visibility = 'hidden')}
              />
              <div className='min-w-0 flex-1'>
                <div className='truncate font-medium'>{classic.title}</div>
                <div className='text-base-content/70 truncate text-sm'>{classic.author}</div>
              </div>
              <button
                type='button'
                className={clsx(
                  'btn btn-sm eink-bordered shrink-0 normal-case',
                  !have && state?.state !== 'adding' && 'btn-primary',
                )}
                disabled={have || state?.state === 'adding'}
                onClick={() => void add(classic)}
              >
                {have
                  ? _('In library')
                  : state?.state === 'adding'
                    ? `${Math.round(state.fraction * 100)}%`
                    : state?.state === 'failed'
                      ? _('Try again')
                      : _('Add')}
              </button>
            </li>
          );
        })}
      </ul>
      {!showAll && CLASSICS.length > FIRST_SHOWN && (
        <button
          type='button'
          className='btn btn-sm eink-bordered mt-2 normal-case'
          onClick={() => setShowAll(true)}
        >
          {_('Show all {{count}}', { count: CLASSICS.length })}
        </button>
      )}
    </section>
  );
}
