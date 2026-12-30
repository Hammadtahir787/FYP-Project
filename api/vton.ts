import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleVtonPost, handleVtonStatusGet } from '../server/vtonProxy.ts';

export default function handler(
  req: IncomingMessage,
  res: ServerResponse
): void {
  if (req.method === 'GET') {
    handleVtonStatusGet(res);
    return;
  }
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed.' }));
    return;
  }
  handleVtonPost(req, res);
}
