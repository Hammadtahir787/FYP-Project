import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleCatalogRequest } from '../../server/catalogApi.ts';

export default async function handler(
  req: IncomingMessage & { query?: { id?: string | string[] } },
  res: ServerResponse
): Promise<void> {
  const rawQueryId = req.query?.id;
  let itemId = Array.isArray(rawQueryId) ? rawQueryId[0] : rawQueryId;
  if (!itemId) {
    const cleanPath = (req.url ?? '/').split('?')[0];
    const m = /\/([^/]+)$/.exec(cleanPath);
    itemId = m ? decodeURIComponent(m[1]) : undefined;
  }

  const handled = await handleCatalogRequest(req, res, itemId ?? null);
  if (!handled && !res.writableEnded) {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed.' }));
  }
}
