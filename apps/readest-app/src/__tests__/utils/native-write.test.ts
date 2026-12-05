import { beforeEach, describe, expect, it, vi } from 'vitest';

const write = vi.fn();
const close = vi.fn(async () => {});
const open = vi.fn(async (..._args: unknown[]) => ({ write, close }));
vi.mock('@tauri-apps/plugin-fs', () => ({ open: (...a: unknown[]) => open(...a) }));

const { IPC_WRITE_CHUNK, writeInChunks } = await import('@/utils/nativeWrite');

const cover = () => Uint8Array.from({ length: IPC_WRITE_CHUNK * 2 + 7 }, (_, i) => i % 251);

describe('writing a large file to the native side', () => {
  let received: number[];
  beforeEach(() => {
    vi.clearAllMocks();
    received = [];
    write.mockImplementation(async (part: Uint8Array) => {
      for (const byte of part) received.push(byte);
      return part.length;
    });
  });

  it('never sends more than one chunk at once, and sends everything', async () => {
    const bytes = cover();
    await writeInChunks('cover.png', bytes);
    expect(write).toHaveBeenCalledTimes(3);
    for (const [part] of write.mock.calls) {
      expect((part as Uint8Array).length).toBeLessThanOrEqual(IPC_WRITE_CHUNK);
    }
    expect(Buffer.from(received).equals(Buffer.from(bytes))).toBe(true);
    expect(open.mock.calls[0]![1]).toMatchObject({ write: true, create: true, truncate: true });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('carries on after a partial write, and closes the file when writing fails', async () => {
    write.mockImplementationOnce(async (part: Uint8Array) => {
      for (const byte of part.subarray(0, 10)) received.push(byte);
      return 10;
    });
    const bytes = cover();
    await writeInChunks('cover.png', bytes);
    expect(Buffer.from(received).equals(Buffer.from(bytes))).toBe(true);

    write.mockResolvedValue(0);
    await expect(writeInChunks('cover.png', bytes)).rejects.toThrow('Could not finish');
    expect(close).toHaveBeenCalledTimes(2);
  });
});
