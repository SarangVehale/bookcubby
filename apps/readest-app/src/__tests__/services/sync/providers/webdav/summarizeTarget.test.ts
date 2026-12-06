import { describe, expect, test } from 'vitest';

import { summarizeWebDAVTarget } from '@/services/sync/providers/webdav/connectSettings';

describe('summarizeWebDAVTarget', () => {
  test('shows address, folder and account', () => {
    expect(
      summarizeWebDAVTarget({
        serverUrl: 'https://dav.example.com:8443/files/',
        rootPath: '/Books',
        username: 'reader',
        password: 'secret',
      }),
    ).toEqual({
      address: 'https://dav.example.com:8443/files',
      folder: '/Books',
      username: 'reader',
    });
  });

  test('never carries a login, query or fragment from the address', () => {
    const shown = summarizeWebDAVTarget({
      serverUrl: 'https://user:hunter2@dav.example.com/x?token=abc#frag',
    });
    expect(shown.address).toBe('https://dav.example.com/x');
    expect(JSON.stringify(shown)).not.toMatch(/hunter2|token|frag/);
  });

  test('strips a login even when the address does not parse', () => {
    expect(
      summarizeWebDAVTarget({ serverUrl: 'https://user:hunter2@bad host/x?y=1' }).address,
    ).not.toMatch(/hunter2|y=1/);
  });

  test('keeps a bare host and defaults the folder', () => {
    expect(summarizeWebDAVTarget({ serverUrl: 'https://dav.example.com' })).toEqual({
      address: 'https://dav.example.com',
      folder: '/',
      username: '',
    });
  });

  test('empty settings give empty address', () => {
    expect(summarizeWebDAVTarget(undefined).address).toBe('');
  });
});
