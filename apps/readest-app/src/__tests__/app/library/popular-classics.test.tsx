import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import type { ReactNode } from 'react';

let library: { title: string }[] = [];
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: (select: (s: { library: typeof library }) => unknown) => select({ library }),
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, params?: Record<string, unknown>) =>
    key.replace(/\{\{(\w+)\}\}/g, (_m, name) => String(params?.[name] ?? '')),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
const addClassic = vi.fn();
vi.mock('@/services/catalog/addClassic', () => ({
  addClassic: (...a: unknown[]) => addClassic(...a),
}));

const { PopularClassics } = await import('@/app/library/components/PopularClassics');
const { FreeLibraryDialog, OPEN_FREE_LIBRARY } = await import(
  '@/app/library/components/FreeLibraryDialog'
);
const { eventDispatcher } = await import('@/utils/event');

beforeEach(() => {
  vi.clearAllMocks();
  library = [];
});

afterEach(cleanup);

describe('Popular classics', () => {
  it('shows the first few and the rest on request', () => {
    render(<PopularClassics />);
    expect(screen.getAllByRole('button', { name: 'Add' })).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: /Show all/ }));
    // By text: a search by role takes seconds across the whole list.
    expect(screen.getAllByText('Add', { selector: 'button' }).length).toBeGreaterThan(8);
  });

  it('marks a book already in the library and does not offer it again', () => {
    library = [{ title: 'Pride and Prejudice' }];
    render(<PopularClassics />);
    const done = screen.getByRole('button', { name: 'In library' }) as HTMLButtonElement;
    expect(done.disabled).toBe(true);
  });

  it('adds a book when asked, and offers another try when it fails', async () => {
    addClassic.mockResolvedValueOnce({ status: 'failed' });
    render(<PopularClassics />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]!);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy());
    expect(addClassic).toHaveBeenCalledTimes(1);
  });

  it('contacts nothing until a book is added', () => {
    render(<PopularClassics />);
    expect(addClassic).not.toHaveBeenCalled();
  });
});

describe('Free Library', () => {
  it('narrows the list by title or author, accents aside', () => {
    render(<PopularClassics />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'miserables hugo' } });
    expect(screen.getByText('Les Mis\u00e9rables')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Add' })).toHaveLength(1);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzzz' } });
    expect(screen.getByText('No match.')).toBeTruthy();
  });

  it('lists one subject when asked, with the licence of books from elsewhere', () => {
    render(<PopularClassics />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Self-help' } });
    expect(screen.getByText('Focus')).toBeTruthy();
    expect(screen.getByText(/Uncopyrighted/)).toBeTruthy();
    expect(screen.queryByText('Frankenstein')).toBeNull();
  });

  it('is shown only when opened', async () => {
    render(<FreeLibraryDialog />);
    expect(screen.queryByRole('searchbox')).toBeNull();
    await act(async () => {
      await eventDispatcher.dispatch(OPEN_FREE_LIBRARY);
    });
    expect(screen.getByRole('searchbox')).toBeTruthy();
  });
});
