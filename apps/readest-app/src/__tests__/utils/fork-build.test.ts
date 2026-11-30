import { afterEach, describe, expect, test, vi } from 'vitest';

import { applyAppName, isStandaloneBuild } from '@/utils/forkBuild';
import { getTranslators } from '@/services/translators/providers';

afterEach(() => vi.unstubAllEnvs());

describe('fork build switches', () => {
  test('the default build keeps upstream behaviour', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_NAME', '');
    expect(isStandaloneBuild()).toBe(false);
    expect(applyAppName('About Readest')).toBe('About Readest');
  });

  test('a named build replaces the name in UI text', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_NAME', 'Other $& Reader');
    expect(applyAppName('Readest is locked. Open Readest.')).toBe(
      'Other $& Reader is locked. Open Other $& Reader.',
    );
  });

  test('DeepL, which needs a Readest account, is offered by default', () => {
    expect(getTranslators().map((t) => t.name)).toContain('deepl');
  });

  test('a standalone build does not offer DeepL', async () => {
    vi.stubEnv('NEXT_PUBLIC_STANDALONE', '1');
    vi.resetModules();
    const providers = await import('@/services/translators/providers');
    expect(providers.getTranslators().map((t) => t.name)).not.toContain('deepl');
  });
});
