import { BaseDirectory, open } from '@tauri-apps/plugin-fs';

/**
 * The most bytes sent to the native side in one message. Android has no binary
 * channel for them: each byte arrives as a number in a list and costs some two
 * dozen bytes of native memory, so a few megabytes at once end a 32-bit app.
 */
export const IPC_WRITE_CHUNK = 512 * 1024;

export const writeInChunks = async (path: string, bytes: Uint8Array, baseDir?: BaseDirectory) => {
  const file = await open(path, {
    write: true,
    create: true,
    truncate: true,
    baseDir: baseDir || undefined,
  });
  try {
    for (let at = 0; at < bytes.length; ) {
      const written = await file.write(bytes.subarray(at, at + IPC_WRITE_CHUNK));
      if (written <= 0) throw new Error(`Could not finish writing ${path}`);
      at += written;
    }
  } finally {
    await file.close();
  }
};
