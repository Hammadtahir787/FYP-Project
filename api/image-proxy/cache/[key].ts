import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleImageCacheGet } from '../../../server/imageProxy.ts';

export default function handler(
  req: IncomingMessage & { query?: { key?: string | string[] } },
  res: ServerResponse
): void {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed.' }));
    return;
  }
  const rawKey = req.query?.key;
  let cacheKey = Array.isArray(rawKey) ? rawKey[0] : rawKey;
  if (!cacheKey) {
    const cleanPath = (req.url ?? '/').split('?')[0];
    const m = /\/([a-f0-9]{64})$/.exec(cleanPath);
    cacheKey = m?.[1];
  }
  handleImageCacheGet(res, cacheKey ?? '');
}
