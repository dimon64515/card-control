import fs from 'node:fs';
import path from 'node:path';

/**
 * In-process per-file async lock (mutex queue) preventing interleaved
 * read-modify-write races when multiple LAN clients (Operator + Manager)
 * save data concurrently.
 */
const fileQueues = new Map<string, Promise<unknown>>();

export async function withFileLock<T>(fileKey: string, task: () => Promise<T> | T): Promise<T> {
  const key = path.resolve(fileKey);
  const previous = fileQueues.get(key) ?? Promise.resolve();

  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const nextTail = previous.then(() => gate, () => gate);
  fileQueues.set(key, nextTail);

  try {
    await previous.catch(() => undefined);
    return await task();
  } finally {
    release();
    if (fileQueues.get(key) === nextTail) {
      fileQueues.delete(key);
    }
  }
}

/**
 * Atomic JSON write using unique temporary file + rename so concurrent readers
 * never observe a half-written JSON file.
 */
export function writeJsonAtomicSync(
  filePath: string,
  payload: unknown,
  options?: { pretty?: boolean; maxBytes?: number }
): number {
  const serialized = options?.pretty ? JSON.stringify(payload, null, 2) : JSON.stringify(payload);
  const byteLength = Buffer.byteLength(serialized, 'utf-8');
  if (options?.maxBytes && byteLength > options.maxBytes) {
    throw new Error(
      `Размер файла превышает допустимый предел (${Math.round(options.maxBytes / (1024 * 1024))} МБ).`
    );
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, serialized, 'utf-8');
  fs.renameSync(tmpPath, filePath);
  return byteLength;
}
