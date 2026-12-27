import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleImageProxyPost } from '../server/imageProxy.ts';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed.' }));
    return;
  }
  await handleImageProxyPost(req, res);
}
