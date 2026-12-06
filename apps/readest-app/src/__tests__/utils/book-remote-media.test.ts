import { describe, expect, test } from 'vitest';

import { sanitizerTransformer, sanitizeSvg } from '@/services/transformers/sanitizer';
import type { TransformContext } from '@/services/transformers/types';

const run = (content: string) =>
  sanitizerTransformer.transform({
    content,
    viewSettings: { allowScript: false },
  } as unknown as TransformContext);

// A remote picture tells its sender when the book is opened.
describe('pictures a book asks the network for', () => {
  test('a section only loads media the app holds', async () => {
    const out = await run(
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head>' +
        '<body><img src="http://tracker.invalid/p.png"/></body></html>',
    );
    const doc = new DOMParser().parseFromString(out, 'text/html');
    const policy = doc.head.firstElementChild!;
    expect(policy.getAttribute('http-equiv')).toBe('Content-Security-Policy');
    const content = policy.getAttribute('content')!;
    expect(content).toMatch(/img-src 'self' blob: data:/);
    expect(content).toMatch(/media-src 'self' blob: data:/);
    expect(content).toMatch(/font-src 'self' blob: data:/);
    expect(content).toMatch(/style-src 'unsafe-inline' 'self' blob: data:/);
    expect(content).not.toMatch(/ https?:(?!\/\/asset\.localhost)| \*/);
  });

  test('a section without a head still gets one with the policy', async () => {
    const out = await run('<html xmlns="http://www.w3.org/1999/xhtml"><body>x</body></html>');
    expect(out).toContain('Content-Security-Policy');
  });

  test('an SVG page loses remote pictures and keeps its own', () => {
    const out = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
        '<image xlink:href="http://tracker.invalid/a.png"/><image href="//tracker.invalid/b.png"/>' +
        '<image href="blob:keep"/></svg>',
    );
    expect(out).not.toContain('tracker.invalid');
    expect(out).toContain('blob:keep');
  });
});
