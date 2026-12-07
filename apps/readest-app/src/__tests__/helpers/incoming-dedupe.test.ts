import { describe, expect, test } from 'vitest';
import {
  INCOMING_REPEAT_WINDOW_MS,
  incomingKey,
  isRepeatedIncoming,
  rememberIncoming,
} from '@/helpers/incomingDedupe';

describe('incoming URL de-duplication', () => {
  const urls = ['content://media/external/file/4169'];

  test('nothing seen before is not a repeat', () => {
    expect(isRepeatedIncoming(null, urls, 1000)).toBe(false);
  });

  test('the same URLs a moment later are one share', () => {
    const memo = rememberIncoming(urls, 1000);
    expect(isRepeatedIncoming(memo, [...urls], 1000 + 50)).toBe(true);
  });

  test('the same URLs after the window are a new share', () => {
    const memo = rememberIncoming(urls, 1000);
    expect(isRepeatedIncoming(memo, urls, 1000 + INCOMING_REPEAT_WINDOW_MS)).toBe(false);
  });

  test('different URLs are never a repeat', () => {
    const memo = rememberIncoming(urls, 1000);
    expect(isRepeatedIncoming(memo, ['content://media/external/file/4170'], 1001)).toBe(false);
  });

  test('order of several files does not matter', () => {
    expect(incomingKey(['b', 'a'])).toBe(incomingKey(['a', 'b']));
  });
});
