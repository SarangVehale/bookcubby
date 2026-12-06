import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  applyAppName,
  canTransferBooks,
  getPrivacyPolicyUrl,
  isStandaloneBuild,
  isUnencryptedServerUrl,
  prettifyFileTitle,
} from '@/utils/forkBuild';
import { migrateToFlatLibrary } from '@/services/settingsService';
import { getCloudSyncProviders, isReadestCloudEnabled } from '@/services/sync/cloudSyncProvider';
import type { SystemSettings } from '@/types/settings';
import { getTranslators } from '@/services/translators/providers';

afterEach(() => vi.unstubAllEnvs());

describe('fork build switches', () => {
  test('the default build is not standalone and says BookCubby', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_NAME', '');
    expect(isStandaloneBuild()).toBe(false);
    expect(applyAppName('About Readest')).toBe('About BookCubby');
  });

  test('wording about upstream services is left as written', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_NAME', '');
    expect(applyAppName('Sync with Readest Cloud')).toBe('Sync with Readest Cloud');
    expect(applyAppName('Upgrade to Readest Premium')).toBe('Upgrade to Readest Premium');
    expect(applyAppName('Get Readest')).toBe('Get Readest');
    expect(applyAppName('Readest is open. Your Readest account.')).toBe(
      'BookCubby is open. Your Readest account.',
    );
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

describe('flat library', () => {
  const settings = (over: Partial<SystemSettings>) => ({ ...over }) as SystemSettings;

  test('the default build leaves grouping alone', () => {
    const s = settings({ libraryGroupBy: 'group' });
    migrateToFlatLibrary(s);
    expect(s.libraryGroupBy).toBe('group');
    expect(s.flatLibraryDefaultApplied).toBeUndefined();
  });

  test('a standalone build switches the old default once', () => {
    vi.stubEnv('NEXT_PUBLIC_STANDALONE', '1');
    const s = settings({ libraryGroupBy: 'group' });
    migrateToFlatLibrary(s);
    expect(s.libraryGroupBy).toBe('none');
    // The user picks folders again: that choice must survive the next start.
    s.libraryGroupBy = 'group';
    migrateToFlatLibrary(s);
    expect(s.libraryGroupBy).toBe('group');
  });

  test('another grouping the user chose is kept', () => {
    vi.stubEnv('NEXT_PUBLIC_STANDALONE', '1');
    const s = settings({ libraryGroupBy: 'author' });
    migrateToFlatLibrary(s);
    expect(s.libraryGroupBy).toBe('author');
  });
});

describe('titles and server addresses', () => {
  test('a dashed file name becomes a readable title in a standalone build', () => {
    expect(prettifyFileTitle('a-dictionary-of-color')).toBe('a-dictionary-of-color');
    vi.stubEnv('NEXT_PUBLIC_STANDALONE', '1');
    expect(prettifyFileTitle('a-dictionary-of-color')).toBe('A dictionary of color');
    expect(prettifyFileTitle('Atomic_Habits__Tiny')).toBe('Atomic Habits Tiny');
    expect(prettifyFileTitle('Spider-Man: a history')).toBe('Spider-Man: a history');
    expect(prettifyFileTitle('Dune')).toBe('Dune');
    expect(prettifyFileTitle('Moby-Dick')).toBe('Moby-Dick');
    expect(prettifyFileTitle('978-0-14-143951-8')).toBe('978-0-14-143951-8');
    expect(prettifyFileTitle('---')).toBe('---');
  });

  test('only plain http is flagged', () => {
    expect(isUnencryptedServerUrl(' HTTP://nas.local/dav')).toBe(true);
    expect(isUnencryptedServerUrl('https://dav.example.com')).toBe(false);
    expect(isUnencryptedServerUrl('')).toBe(false);
  });
});

describe('Readest Cloud in a standalone build', () => {
  const settings = (over: object) => over as SystemSettings;

  test('stays on by default elsewhere', () => {
    expect(isReadestCloudEnabled(settings({}))).toBe(true);
  });

  test('is off even when a saved setting says on', () => {
    vi.stubEnv('NEXT_PUBLIC_STANDALONE', '1');
    expect(isReadestCloudEnabled(settings({}))).toBe(false);
    expect(isReadestCloudEnabled(settings({ readestCloud: { enabled: true } }))).toBe(false);
    expect(getCloudSyncProviders(settings({ webdav: { enabled: true } }))).toEqual(['webdav']);
  });
});

describe('transfers and the privacy link', () => {
  test('a standalone build offers transfers only with a server switched on', () => {
    expect(canTransferBooks(0)).toBe(true);
    vi.stubEnv('NEXT_PUBLIC_STANDALONE', '1');
    expect(canTransferBooks(0)).toBe(false);
    expect(canTransferBooks(1)).toBe(true);
  });

  test('the policy link prefers the hosted one and never guesses without a source', () => {
    vi.stubEnv('NEXT_PUBLIC_PRIVACY_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SOURCE_URL', '');
    expect(getPrivacyPolicyUrl()).toBe('');
    vi.stubEnv('NEXT_PUBLIC_SOURCE_URL', 'https://host/o/r/tree/abc');
    expect(getPrivacyPolicyUrl()).toBe('https://host/o/r/blob/abc/selfhosted/store/PRIVACY.md');
    vi.stubEnv('NEXT_PUBLIC_SOURCE_URL', 'https://host/o/r/');
    expect(getPrivacyPolicyUrl()).toBe('https://host/o/r/blob/HEAD/selfhosted/store/PRIVACY.md');
    vi.stubEnv('NEXT_PUBLIC_PRIVACY_URL', 'https://host/privacy');
    expect(getPrivacyPolicyUrl()).toBe('https://host/privacy');
  });
});
