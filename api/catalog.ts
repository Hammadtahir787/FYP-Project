import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleCatalogRequest } from '../server/catalogApi.ts';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const handled = await handleCatalogRequest(req, res, null);
  if (!handled && !res.writableEnded) {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed.' }));
  }
}
