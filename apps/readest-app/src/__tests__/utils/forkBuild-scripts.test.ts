import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowsBookScripts } from '@/utils/forkBuild';

describe('allowsBookScripts', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('follows the setting outside BookCubby builds', () => {
    vi.stubEnv('NEXT_PUBLIC_STANDALONE', '');
    expect(allowsBookScripts({ allowScript: true })).toBe(true);
    expect(allowsBookScripts({ allowScript: false })).toBe(false);
  });

  it('never runs book scripts in a BookCubby build', () => {
    vi.stubEnv('NEXT_PUBLIC_STANDALONE', '1');
    expect(allowsBookScripts({ allowScript: true })).toBe(false);
  });
});
