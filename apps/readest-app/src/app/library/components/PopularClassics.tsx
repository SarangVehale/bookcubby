import clsx from 'clsx';
import { useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { addClassic } from '@/services/catalog/addClassic';
import {
  CLASSICS,
  GENRES,
  classicCoverUrl,
  genreOf,
  inLibrary,
  mixedByGenre,
  searchClassics,
  type Classic,
  type Genre,
} from '@/services/catalog/classics';

const FIRST_SHOWN = 8;

type Progress = { state: 'adding'; fraction: number } | { state: 'failed' };

/** Free books on many subjects, one tap each. */
export function PopularClassics() {
  const _ = useTranslation();
  const { appService } = useEnv();
  const library = useLibraryStore((s) => s.library);
  const [progress, setProgress] = useState<Record<number, Progress | undefined>>({});
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState<Genre | ''>('');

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

  const narrowed = query.trim() !== '' || genre !== '';
  const books = genre ? CLASSICS.filter((c) => genreOf(c) === genre) : mixedByGenre();
  const matches = searchClassics(query, books);
  const shown = narrowed || showAll ? matches : matches.slice(0, FIRST_SHOWN);

  return (
    <section className='px-4 pb-4' aria-label={_('Free books')}>
      <h3 className='pt-4 font-semibold'>{_('Free books')}</h3>
      <p className='text-base-content/70 pb-2 text-sm leading-relaxed'>
        {_(
          'Classics in the public domain in the United States (rules differ in some countries), and newer books their authors or publishers give away. Covers load from Project Gutenberg’s mirrors, and a book is downloaded only when you add it.',
        )}
      </p>
      <input
        type='search'
        className='input input-bordered input-sm eink-bordered mb-1 w-full'
        placeholder={_('Search by title or author')}
        aria-label={_('Search by title or author')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <select
        className='select select-bordered select-sm eink-bordered mb-1 w-full'
        aria-label={_('Subject')}
        value={genre}
        onChange={(e) => setGenre(e.target.value as Genre | '')}
      >
        <option value=''>{_('All subjects')}</option>
        {GENRES.map((name) => (
          <option key={name} value={name}>
            {_(name)}
          </option>
        ))}
      </select>
      {shown.length === 0 && <p className='text-base-content/70 py-3 text-sm'>{_('No match.')}</p>}
      <ul className='divide-base-200 divide-y'>
        {shown.map((classic) => {
          const state = progress[classic.id];
          const have = inLibrary(classic, library);
          return (
            <li key={classic.id} className='flex items-center gap-3 py-2'>
              {classic.source ? (
                <div className='bg-base-200 flex h-14 w-10 shrink-0 items-center justify-center rounded text-xs uppercase'>
                  {classic.source.format}
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={classicCoverUrl(classic)}
                  alt=''
                  loading='lazy'
                  className='bg-base-200 h-14 w-10 shrink-0 rounded object-cover'
                  onError={(e) => (e.currentTarget.style.visibility = 'hidden')}
                />
              )}
              <div className='min-w-0 flex-1'>
                <div className='truncate font-medium'>{classic.title}</div>
                <div className='text-base-content/70 truncate text-sm'>{classic.author}</div>
                {classic.source && (
                  <div className='text-base-content/70 truncate text-xs'>
                    {classic.source.licence} · {classic.source.megabytes} MB
                  </div>
                )}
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
      {!narrowed && !showAll && CLASSICS.length > FIRST_SHOWN && (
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
