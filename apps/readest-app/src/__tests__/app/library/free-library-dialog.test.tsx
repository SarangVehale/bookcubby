import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FreeLibraryDialog, OPEN_FREE_LIBRARY } from '@/app/library/components/FreeLibraryDialog';
import { eventDispatcher } from '@/utils/event';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: { hasSafeAreaInset: true } }),
}));
vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({
    safeAreaInsets: { top: 24, right: 0, bottom: 0, left: 0 },
    navigationBarBottom: 48,
  }),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/app/library/components/PopularClassics', () => ({
  PopularClassics: () => <p>books</p>,
}));

afterEach(cleanup);

describe('Free Library dialog', () => {
  it('leaves room under its list for the navigation bar', async () => {
    render(<FreeLibraryDialog />);
    await act(async () => {
      await eventDispatcher.dispatch(OPEN_FREE_LIBRARY);
    });
    expect(screen.getByText('books').parentElement!.style.paddingBottom).toBe('64px');
  });
});
