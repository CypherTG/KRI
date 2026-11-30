import { put, del, get } from '@vercel/blob';
import type { VercelResponse } from '@vercel/node';

/**
 * Thin wrapper around Vercel Blob.
 *
 * The SPFx app stored company briefs in a SharePoint document library
 * (`KRI_AcumenFiles/{companyKey}/{fileName}`) and contact photos as list-item
 * attachments. Both now land in Blob under an equivalent path so the
 * database and the storage stay easy to reason about.
 *
 * Supports both Private (`kri-blob`) and Public Vercel Blob stores, falling back
 * cleanly to inline Postgres `data:` URLs when `BLOB_READ_WRITE_TOKEN` is unset.
 */

export function blobEnabled(): boolean {
  return true;
}

export function blobAccessMode(): 'public' | 'private' {
  return process.env.BLOB_ACCESS?.trim().toLowerCase() === 'public' ? 'public' : 'private';
}

export class BlobUnavailableError extends Error {
  constructor() {
    super('File storage is not configured. Set BLOB_READ_WRITE_TOKEN in your environment.');
    this.name = 'BlobUnavailableError';
  }
}

export interface StoredFile {
  url: string;
  pathname: string;
  size: number;
  contentType: string;
}

export async function storeFile(
  path: string,
  body: Buffer,
  contentType: string,
): Promise<StoredFile> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    const safeType = contentType || 'application/octet-stream';
    return {
      url: `data:${safeType};base64,${body.toString('base64')}`,
      pathname: `inline:${path}`,
      size: body.length,
      contentType: safeType,
    };
  }
  const result = await put(path, body, {
    access: blobAccessMode(),
    contentType,
    addRandomSuffix: false,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
  return {
    url: result.url,
    pathname: result.pathname,
    size: body.length,
    contentType,
  };
}

export async function removeFile(urlOrPath: string | null | undefined): Promise<void> {
  if (!process.env.BLOB_READ_WRITE_TOKEN || !urlOrPath) return;
  if (String(urlOrPath).startsWith('inline:') || String(urlOrPath).startsWith('data:')) return;
  try {
    await del(urlOrPath, { token: process.env.BLOB_READ_WRITE_TOKEN });
  } catch (error) {
    console.warn('[blob] delete failed', error);
  }
}

async function readStreamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/**
 * Loads raw file bytes from either an inline `data:` URL or a Vercel Blob
 * (Private or Public) and returns `{ buffer, contentType }`, or `null` if unavailable.
 */
export async function readStoredFile(
  urlOrPath: string | null | undefined,
  fallbackContentType = 'application/octet-stream',
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const rawVal = String(urlOrPath || '').trim();
  if (!rawVal) return null;

  if (rawVal.startsWith('data:')) {
    const match = rawVal.match(/^data:([^;,]+)?(?:;[^,]*)?,(.*)$/);
    if (!match) return null;
    const isBase64 = /^data:[^,]*;base64,/i.test(rawVal);
    const buffer = isBase64
      ? Buffer.from(match[2], 'base64')
      : Buffer.from(decodeURIComponent(match[2]), 'utf8');
    return {
      buffer,
      contentType: match[1] || fallbackContentType,
    };
  }

  const cleanTarget = rawVal.startsWith('inline:') ? rawVal.slice('inline:'.length) : rawVal;
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();

  if (token && !rawVal.startsWith('inline:')) {
    const primaryAccess = rawVal.includes('.public.blob.vercel-storage.com') ? 'public' : blobAccessMode();
    const fallbackAccess = primaryAccess === 'private' ? 'public' : 'private';
    for (const access of [primaryAccess, fallbackAccess] as const) {
      try {
        const res = await get(cleanTarget, { access, token, useCache: false });
        if (res && res.statusCode === 200 && res.stream) {
          return {
            buffer: await readStreamToBuffer(res.stream),
            contentType: res.blob.contentType || fallbackContentType,
          };
        }
      } catch {
        // Try alternate access mode or direct fetch below
      }
    }
  }

  if (/^https?:\/\//i.test(cleanTarget)) {
    const resp = await fetch(cleanTarget);
    if (resp.ok) {
      const arrayBuf = await resp.arrayBuffer();
      return {
        buffer: Buffer.from(arrayBuf),
        contentType: resp.headers.get('content-type') || fallbackContentType,
      };
    }
  }

  return null;
}

/**
 * Streams a stored document/image through our authenticated API endpoint with
 * safe `inline` or `attachment` headers so Private Blob URLs and inline `data:`
 * files open reliably inside the app.
 */
export async function streamStoredFile(
  res: VercelResponse,
  opts: {
    urlOrPath: string | null | undefined;
    fileName?: string | null;
    contentType?: string | null;
    download?: boolean;
  },
): Promise<boolean> {
  const loaded = await readStoredFile(
    opts.urlOrPath,
    opts.contentType || 'application/octet-stream',
  );
  if (!loaded) return false;

  const safeName = sanitizeFileName(opts.fileName || 'document');
  const disposition = opts.download ? 'attachment' : 'inline';
  res.status(200);
  res.setHeader('Content-Type', loaded.contentType);
  res.setHeader('Content-Length', String(loaded.buffer.length));
  res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(safeName)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.end(loaded.buffer);
  return true;
}

/** Replaces spaces with dashes so the path is URL-safe (matches the old flow). */
export function sanitizeFileName(name: string): string {
  return String(name || 'file').trim().replace(/\s+/g, '-');
}
