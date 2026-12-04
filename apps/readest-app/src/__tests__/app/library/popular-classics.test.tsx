import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

let library: { title: string }[] = [];
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: (select: (s: { library: typeof library }) => unknown) => select({ library }),
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, params?: Record<string, unknown>) =>
    key.replace(/\{\{(\w+)\}\}/g, (_m, name) => String(params?.[name] ?? '')),
}));
const addClassic = vi.fn();
vi.mock('@/services/catalog/addClassic', () => ({
  addClassic: (...a: unknown[]) => addClassic(...a),
}));

const { PopularClassics } = await import('@/app/library/components/PopularClassics');

beforeEach(() => {
  vi.clearAllMocks();
  library = [];
});

describe('Popular classics', () => {
  it('shows the first few and the rest on request', () => {
    render(<PopularClassics />);
    expect(screen.getAllByRole('button', { name: 'Add' })).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: /Show all/ }));
    expect(screen.getAllByRole('button', { name: 'Add' }).length).toBeGreaterThan(8);
  });

  it('marks a book already in the library and does not offer it again', () => {
    library = [{ title: 'Frankenstein' }];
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
