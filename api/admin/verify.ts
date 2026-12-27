import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAdminVerifyRequest } from '../../server/catalogApi.ts';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  await handleAdminVerifyRequest(req, res);
}
