import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleUploadAssetRequest } from '../server/catalogApi.ts';

export default function handler(
  req: IncomingMessage & { query?: { file?: string | string[] } },
  res: ServerResponse
): void {
  const rawFile = req.query?.file;
  const fileName = Array.isArray(rawFile) ? rawFile[0] : rawFile;
  const handled = handleUploadAssetRequest(req, res, fileName);
  if (!handled && !res.writableEnded) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Uploaded asset not found.' }));
  }
}
