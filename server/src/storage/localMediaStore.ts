import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';

export type MediaScope = 'avatar' | 'conversation' | 'group' | 'status' | 'channel';

export interface StoredFileMeta {
  storageKey: string;
  sizeBytes: number;
  sha256Hex: string;
}

const SAFE_SCOPE_ID_RE = /^[a-zA-Z0-9_-]{1,160}$/;
const SAFE_STORAGE_KEY_RE = /^(avatar|conversation|group|status|channel)\/[a-zA-Z0-9_-]{1,160}\/[0-9a-f-]{36}\.bin$/;

export class MediaStorageError extends Error {
  constructor(
    public readonly code: 'invalid_path' | 'file_too_large' | 'not_found' | 'write_failed',
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Private local filesystem store kept strictly outside any public web root.
 *
 * Security invariants:
 * - Server generates opaque UUID `.bin` filenames; user filenames are never used on disk.
 * - Every resolved path is checked against `baseDir + path.sep` to block Path Traversal.
 * - Streams directly to disk via temp file + atomic rename to keep VPS RAM usage minimal.
 */
export class LocalMediaStore {
  public readonly baseDir: string;
  public readonly maxBytes: number;

  constructor(baseDir: string, maxBytes: number) {
    this.baseDir = path.resolve(baseDir);
    this.maxBytes = maxBytes;
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.baseDir, { recursive: true, mode: 0o700 });
  }

  /**
   * Resolves a storage key strictly inside `this.baseDir`. Throws on any traversal attempt.
   */
  resolveSafePath(storageKey: string): string {
    if (!SAFE_STORAGE_KEY_RE.test(storageKey)) {
      throw new MediaStorageError('invalid_path', 400, 'Invalid storage key format');
    }
    const resolved = path.resolve(this.baseDir, storageKey);
    const boundary = this.baseDir.endsWith(path.sep) ? this.baseDir : this.baseDir + path.sep;
    if (!resolved.startsWith(boundary)) {
      throw new MediaStorageError('invalid_path', 400, 'Storage path escaped base directory');
    }
    return resolved;
  }

  async saveStream(
    scope: MediaScope,
    scopeId: string,
    stream: Readable,
  ): Promise<StoredFileMeta> {
    if (!SAFE_SCOPE_ID_RE.test(scopeId)) {
      throw new MediaStorageError('invalid_path', 400, 'Invalid scope identifier');
    }
    const fileId = crypto.randomUUID();
    const storageKey = `${scope}/${scopeId}/${fileId}.bin`;
    const targetPath = this.resolveSafePath(storageKey);
    const targetDir = path.dirname(targetPath);
    const tmpPath = `${targetPath}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;

    await fsp.mkdir(targetDir, { recursive: true, mode: 0o700 });

    const hash = crypto.createHash('sha256');
    let sizeBytes = 0;

    try {
      const writeStream = fs.createWriteStream(tmpPath, { flags: 'wx', mode: 0o600 });

      stream.on('data', (chunk: Buffer) => {
        sizeBytes += chunk.byteLength;
        if (sizeBytes > this.maxBytes) {
          stream.destroy(new MediaStorageError('file_too_large', 413, 'Uploaded file exceeds size limit'));
          return;
        }
        hash.update(chunk);
      });

      await pipeline(stream, writeStream);
      await fsp.rename(tmpPath, targetPath);

      return {
        storageKey,
        sizeBytes,
        sha256Hex: hash.digest('hex'),
      };
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => {});
      if (err instanceof MediaStorageError) throw err;
      throw new MediaStorageError('write_failed', 500, 'Failed to store media file');
    }
  }

  async openReadStream(storageKey: string): Promise<fs.ReadStream> {
    const targetPath = this.resolveSafePath(storageKey);
    try {
      const stat = await fsp.stat(targetPath);
      if (!stat.isFile()) {
        throw new MediaStorageError('not_found', 404, 'Media file not found');
      }
      return fs.createReadStream(targetPath);
    } catch (err) {
      if (err instanceof MediaStorageError) throw err;
      throw new MediaStorageError('not_found', 404, 'Media file not found');
    }
  }

  async delete(storageKey: string): Promise<boolean> {
    const targetPath = this.resolveSafePath(storageKey);
    try {
      await fsp.unlink(targetPath);
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') return false;
      throw err;
    }
  }
}
