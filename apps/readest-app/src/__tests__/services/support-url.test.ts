import { describe, it, expect } from 'vitest';
import { SUPPORT_URL } from '@/services/constants';

describe('support link', () => {
  it('points at the maintainer’s page over HTTPS', () => {
    const url = new URL(SUPPORT_URL);
    expect(url.protocol).toBe('https:');
    expect(url.hostname).toBe('buymeacoffee.com');
    expect(url.pathname).toBe('/sarangvehale');
  });
});
