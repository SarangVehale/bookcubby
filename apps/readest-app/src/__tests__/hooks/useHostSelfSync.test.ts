import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

import { HOST_SELF_SYNC_MS, useHostSelfSync } from '@/hooks/useHostSelfSync';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('a hosting device syncs with its own library', () => {
  test('runs a pass on every tick while hosting', () => {
    const pass = vi.fn();
    renderHook(() => useHostSelfSync(true, pass));
    vi.advanceTimersByTime(HOST_SELF_SYNC_MS * 3);
    expect(pass).toHaveBeenCalledTimes(3);
  });

  test('does nothing when not hosting', () => {
    const pass = vi.fn();
    renderHook(() => useHostSelfSync(false, pass));
    vi.advanceTimersByTime(HOST_SELF_SYNC_MS * 3);
    expect(pass).not.toHaveBeenCalled();
  });

  test('stops when hosting stops or the screen closes', () => {
    const pass = vi.fn();
    const { rerender, unmount } = renderHook(({ on }) => useHostSelfSync(on, pass), {
      initialProps: { on: true },
    });
    vi.advanceTimersByTime(HOST_SELF_SYNC_MS);
    rerender({ on: false });
    vi.advanceTimersByTime(HOST_SELF_SYNC_MS * 2);
    expect(pass).toHaveBeenCalledTimes(1);

    rerender({ on: true });
    unmount();
    vi.advanceTimersByTime(HOST_SELF_SYNC_MS * 2);
    expect(pass).toHaveBeenCalledTimes(1);
  });
});
