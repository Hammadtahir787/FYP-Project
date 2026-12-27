import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp, { type Metadata } from 'sharp';
import type { Plugin } from 'vite';

export type ImageProxyErrorCode =
  | 'INVALID_URL'
  | 'BLOCKED_HOST'
  | 'SOURCE_UNAVAILABLE'
  | 'IMAGE_NOT_FOUND'
  | 'NOT_AN_IMAGE'
  | 'UNSUPPORTED_FORMAT'
  | 'IMAGE_TOO_LARGE'
  | 'FETCH_TIMEOUT'
  | 'IMAGE_PROCESSING_FAILED'
  | 'RATE_LIMIT_EXCEEDED';

export interface ImageProxySuccessPayload {
  ok: true;
  dataUrl: string;
  cachedUrl: string;
  cacheKey: string;
  mimeType: string;
  sourceFormat: string;
  width: number;
  height: number;
  originalBytes: number;
  processedBytes: number;
  cached: boolean;
}

export interface ImageProxyErrorPayload {
  ok: false;
  code: ImageProxyErrorCode;
  error: string;
}

export class ImageProxyError extends Error {
  readonly code: ImageProxyErrorCode;
  readonly statusCode: number;

  constructor(
    code: ImageProxyErrorCode,
    message: string,
    statusCode: number
  ) {
    super(message);
    this.name = 'ImageProxyError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_JSON_BODY_BYTES = 64 * 1024; // 64 KB
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 5;
const MAX_CONCURRENT_FETCHES = 6;
const MAX_INPUT_PIXELS = 40_000_000; // Decompression bomb protection (~6324x6324)
const MAX_DIMENSION_PX = 12_000;
const MAX_OUTPUT_DIMENSION_PX = 1400;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;

const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const CACHE_MAX_ENTRIES = 120;
const CACHE_MAX_TOTAL_BYTES = 80 * 1024 * 1024; // 80 MB
const MEMORY_CACHE_LIMIT = 32;

const ALLOWED_PORTS = new Set(['', '80', '443']);
const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif']);

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'instance-data',
]);

interface CacheIndexEntry {
  cacheKey: string;
  mimeType: string;
  sourceFormat: string;
  width: number;
  height: number;
  originalBytes: number;
  processedBytes: number;
  createdAt: number;
  lastAccessedAt: number;
}

const memoryCache = new Map<
  string,
  { meta: CacheIndexEntry; buffer: Buffer }
>();
const inFlightRequests = new Map<string, Promise<ImageProxySuccessPayload>>();
const rateLimitBuckets = new Map<string, number[]>();

let activeFetches = 0;
const fetchWaiters: Array<() => void> = [];

function getCacheDir(): string {
  if (process.env.VERCEL || process.env.VERCEL_ENV) {
    return path.join(os.tmpdir(), 'vton-image-cache');
  }
  return path.resolve(process.cwd(), 'data', 'image-cache');
}

function ensureCacheDir(): string {
  const dir = getCacheDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

async function acquireFetchSlot(): Promise<void> {
  if (activeFetches < MAX_CONCURRENT_FETCHES) {
    activeFetches += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    fetchWaiters.push(resolve);
  });
  activeFetches += 1;
}

function releaseFetchSlot(): void {
  activeFetches = Math.max(0, activeFetches - 1);
  const next = fetchWaiters.shift();
  if (next) next();
}

function getClientIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'local';
}

function enforceRateLimit(clientKey: string): void {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const existing = rateLimitBuckets.get(clientKey) ?? [];
  const recent = existing.filter((ts) => ts > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitBuckets.set(clientKey, recent);
    throw new ImageProxyError(
      'RATE_LIMIT_EXCEEDED',
      'Too many image requests. Please wait a moment and try again.',
      429
    );
  }
  recent.push(now);
  rateLimitBuckets.set(clientKey, recent);
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  const [a, b, c] = parts;

  if (a === 0) return true; // 0.0.0.0/8 (this network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local + cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast

  return false;
}

function parseIpv6Groups(rawIp: string): number[] | null {
  if (rawIp.includes('%')) {
    // Zone identifiers denote local interfaces (e.g., fe80::1%eth0)
    return null;
  }

  let ip = rawIp.toLowerCase();
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const ipv4Tail = ip.slice(lastColon + 1);
    const octets = ipv4Tail.split('.').map((p) => Number(p));
    if (
      octets.length !== 4 ||
      octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
    ) {
      return null;
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];

  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && left.length + right.length >= 8) return null;

  const zerosCount = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  const fullParts = [
    ...left,
    ...Array.from({ length: zerosCount }, () => '0'),
    ...right,
  ];
  if (fullParts.length !== 8) return null;

  const groups: number[] = [];
  for (const part of fullParts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

function groupsToIpv4(hiGroup: number, loGroup: number): string {
  return [
    (hiGroup >> 8) & 0xff,
    hiGroup & 0xff,
    (loGroup >> 8) & 0xff,
    loGroup & 0xff,
  ].join('.');
}

function isBlockedIpv6(ip: string): boolean {
  const groups = parseIpv6Groups(ip);
  if (!groups) return true;

  const allZero = groups.every((g) => g === 0);
  if (allZero) return true; // ::

  const isLoopback =
    groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
  if (isLoopback) return true; // ::1

  // ::ffff:0:0/96 (IPv4-mapped) and ::/96 (IPv4-compatible)
  const prefixZero5 = groups.slice(0, 5).every((g) => g === 0);
  if (prefixZero5 && (groups[5] === 0xffff || groups[5] === 0)) {
    return isBlockedIpv4(groupsToIpv4(groups[6], groups[7]));
  }

  // 64:ff9b::/96 (NAT64)
  if (
    groups[0] === 0x0064 &&
    groups[1] === 0xff9b &&
    groups.slice(2, 6).every((g) => g === 0)
  ) {
    return isBlockedIpv4(groupsToIpv4(groups[6], groups[7]));
  }

  // 2002::/16 (6to4)
  if (groups[0] === 0x2002) {
    return isBlockedIpv4(groupsToIpv4(groups[1], groups[2]));
  }

  // fc00::/7 (Unique Local Addresses - includes fd00:ec2::254 metadata)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (Link-local)
  if ((groups[0] & 0xffc0) === 0xfe80) return true;

  // fec0::/10 (Site-local)
  if ((groups[0] & 0xffc0) === 0xfec0) return true;

  // ff00::/8 (Multicast)
  if ((groups[0] & 0xff00) === 0xff00) return true;

  // 2001:db8::/32 (Documentation)
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;

  // 100::/64 (Discard-only)
  if (
    groups[0] === 0x0100 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0
  ) {
    return true;
  }

  return false;
}

export function isBlockedIp(rawIp: string): boolean {
  const clean = rawIp.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(clean);
  if (version === 4) return isBlockedIpv4(clean);
  if (version === 6) return isBlockedIpv6(clean);
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const norm = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!norm) return true;
  if (BLOCKED_HOSTNAMES.has(norm)) return true;
  if (
    norm.endsWith('.localhost') ||
    norm.endsWith('.local') ||
    norm.endsWith('.internal') ||
    norm.endsWith('.localdomain') ||
    norm.endsWith('.home.arpa') ||
    norm.endsWith('.arpa')
  ) {
    return true;
  }

  // Non-IP single-label hostnames (e.g. "http://redis/..." or "http://app/")
  const bare = norm.replace(/^\[|\]$/g, '');
  if (net.isIP(bare) === 0 && !bare.includes('.')) {
    return true;
  }

  return false;
}

function cleanRawUrlString(rawInput: string): string {
  let cleaned = rawInput.trim();
  if (
    (cleaned.startsWith('<') && cleaned.endsWith('>')) ||
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

export function unwrapSearchEngineImageUrl(parsed: URL): URL {
  const host = parsed.hostname.toLowerCase();
  const pathLower = parsed.pathname.toLowerCase();

  // Google Images result links (?imgurl=https%3A%2F%2F...&ved=...) and Google image redirect links (/url?sa=i&url=...)
  if (/(^|\.)google\.[a-z.]+$/.test(host)) {
    const rawCandidate =
      pathLower === '/imgres'
        ? parsed.searchParams.get('imgurl')
        : pathLower === '/url'
          ? parsed.searchParams.get('url') ?? parsed.searchParams.get('q')
          : null;
    if (rawCandidate) {
      const normalizedCandidate = /^https?%3a/i.test(rawCandidate)
        ? decodeURIComponent(rawCandidate)
        : rawCandidate;
      try {
        const candidate = new URL(normalizedCandidate);
        if (candidate.protocol === 'http:' || candidate.protocol === 'https:') {
          return candidate;
        }
      } catch {
        // Ignore malformed nested URL and validate original URL normally
      }
    }
  }

  // Bing Images detail links (?mediaurl=https%3A%2F%2F...)
  if (/(^|\.)bing\.com$/.test(host) && pathLower.startsWith('/images/')) {
    const nested = parsed.searchParams.get('mediaurl');
    if (nested) {
      try {
        const candidate = new URL(nested);
        if (candidate.protocol === 'http:' || candidate.protocol === 'https:') {
          return candidate;
        }
      } catch {
        // Ignore malformed nested mediaurl
      }
    }
  }

  return parsed;
}

export function validateExternalUrl(rawInput: string): URL {
  const cleaned = cleanRawUrlString(rawInput);
  if (!cleaned) {
    throw new ImageProxyError('INVALID_URL', 'Please enter an image URL.', 400);
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new ImageProxyError(
      'INVALID_URL',
      'URL is not valid. Please check the web address and try again.',
      400
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ImageProxyError(
      'INVALID_URL',
      'URL is not valid. Only HTTP and HTTPS links are supported.',
      400
    );
  }

  if (parsed.username || parsed.password) {
    throw new ImageProxyError(
      'BLOCKED_HOST',
      'URLs containing embedded credentials are not allowed.',
      403
    );
  }

  parsed = unwrapSearchEngineImageUrl(parsed);

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ImageProxyError(
      'INVALID_URL',
      'URL is not valid. Only HTTP and HTTPS links are supported.',
      400
    );
  }

  if (!ALLOWED_PORTS.has(parsed.port)) {
    throw new ImageProxyError(
      'BLOCKED_HOST',
      'Blocked non-standard network port. Only ports 80 and 443 are permitted.',
      403
    );
  }

  const rawHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(rawHost)) {
    throw new ImageProxyError(
      'BLOCKED_HOST',
      'Source host is blocked for security reasons.',
      403
    );
  }

  if (net.isIP(rawHost) !== 0 && isBlockedIp(rawHost)) {
    throw new ImageProxyError(
      'BLOCKED_HOST',
      'Private, loopback, and internal network addresses are blocked.',
      403
    );
  }

  return parsed;
}

interface ResolvedTarget {
  url: URL;
  pinnedIp: string;
  family: 4 | 6;
}

async function resolveAndVerifyTarget(targetUrl: URL): Promise<ResolvedTarget> {
  const bareHost = targetUrl.hostname.replace(/^\[|\]$/g, '');
  const literalFamily = net.isIP(bareHost);
  if (literalFamily === 4 || literalFamily === 6) {
    if (isBlockedIp(bareHost)) {
      throw new ImageProxyError(
        'BLOCKED_HOST',
        'Private, loopback, and cloud metadata IP addresses are blocked.',
        403
      );
    }
    return {
      url: targetUrl,
      pinnedIp: bareHost,
      family: literalFamily,
    };
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(bareHost, { all: true, verbatim: true });
  } catch {
    throw new ImageProxyError(
      'SOURCE_UNAVAILABLE',
      'Could not resolve the source website hostname.',
      502
    );
  }

  if (!records || records.length === 0) {
    throw new ImageProxyError(
      'SOURCE_UNAVAILABLE',
      'Could not resolve the source website hostname.',
      502
    );
  }

  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new ImageProxyError(
        'BLOCKED_HOST',
        'Source hostname resolved to a blocked private or internal network address.',
        403
      );
    }
  }

  // Prefer IPv4 first for reliable connectivity while pinning the exact resolved IP
  const preferred =
    records.find((r) => r.family === 4) ?? records[0];

  return {
    url: targetUrl,
    pinnedIp: preferred.address,
    family: preferred.family === 6 ? 6 : 4,
  };
}

interface HttpFetchResult {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

async function performPinnedRequest(
  target: ResolvedTarget,
  deadlineMs: number
): Promise<HttpFetchResult> {
  const remainingMs = deadlineMs - Date.now();
  if (remainingMs <= 0) {
    throw new ImageProxyError(
      'FETCH_TIMEOUT',
      'Network timeout while fetching the image.',
      504
    );
  }

  const isHttps = target.url.protocol === 'https:';
  const port = target.url.port
    ? Number(target.url.port)
    : isHttps
      ? 443
      : 80;
  const hostname = target.url.hostname.replace(/^\[|\]$/g, '');

  const customLookup: http.RequestOptions['lookup'] = (
    _hostname,
    options,
    callback
  ) => {
    const opts = typeof options === 'object' && options !== null ? options : {};
    if (opts.all) {
      callback(null, [{ address: target.pinnedIp, family: target.family }]);
      return;
    }
    callback(null, target.pinnedIp, target.family);
  };

  const requestHeaders: http.OutgoingHttpHeaders = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept:
      'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.9,*/*;q=0.5',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br',
    'Sec-Fetch-Dest': 'image',
    'Sec-Fetch-Mode': 'no-cors',
  };

  return new Promise<HttpFetchResult>((resolve, reject) => {
    let settled = false;
    const finishErr = (err: ImageProxyError) => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(err);
    };

    const reqOptions: https.RequestOptions = {
      protocol: target.url.protocol,
      hostname,
      port,
      path: `${target.url.pathname}${target.url.search}`,
      method: 'GET',
      headers: requestHeaders,
      lookup: customLookup,
      timeout: remainingMs,
      ...(isHttps
        ? {
            servername: hostname,
            rejectUnauthorized: true,
          }
        : {}),
    };

    const req = isHttps
      ? https.request(reqOptions)
      : http.request(reqOptions);

    req.setTimeout(remainingMs, () => {
      finishErr(
        new ImageProxyError(
          'FETCH_TIMEOUT',
          'Network timeout while fetching the image.',
          504
        )
      );
    });

    req.on('error', (err) => {
      if (settled) return;
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') {
        finishErr(
          new ImageProxyError(
            'FETCH_TIMEOUT',
            'Network timeout while fetching the image.',
            504
          )
        );
        return;
      }
      if (
        code === 'CERT_HAS_EXPIRED' ||
        code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
        code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
        code === 'ERR_TLS_CERT_ALTNAME_INVALID'
      ) {
        finishErr(
          new ImageProxyError(
            'SOURCE_UNAVAILABLE',
            'Source website has an invalid or untrusted SSL certificate.',
            502
          )
        );
        return;
      }
      finishErr(
        new ImageProxyError(
          'SOURCE_UNAVAILABLE',
          'Source website could not be reached.',
          502
        )
      );
    });

    req.on('response', (res) => {
      const statusCode = res.statusCode ?? 0;

      // Redirect responses carry no image body we need to download
      if (
        statusCode === 301 ||
        statusCode === 302 ||
        statusCode === 303 ||
        statusCode === 307 ||
        statusCode === 308
      ) {
        res.resume();
        if (!settled) {
          settled = true;
          resolve({
            statusCode,
            headers: res.headers,
            body: Buffer.alloc(0),
          });
        }
        return;
      }

      const contentLengthHeader = res.headers['content-length'];
      if (typeof contentLengthHeader === 'string') {
        const declaredLen = Number(contentLengthHeader);
        if (Number.isFinite(declaredLen) && declaredLen > MAX_IMAGE_BYTES) {
          res.destroy();
          finishErr(
            new ImageProxyError(
              'IMAGE_TOO_LARGE',
              'Image exceeds the 15 MB size limit.',
              413
            )
          );
          return;
        }
      }

      const encoding = String(res.headers['content-encoding'] ?? '')
        .trim()
        .toLowerCase();

      let wireBytes = 0;
      res.on('data', (chunk: Buffer) => {
        wireBytes += chunk.length;
        if (wireBytes > MAX_IMAGE_BYTES) {
          res.destroy();
          finishErr(
            new ImageProxyError(
              'IMAGE_TOO_LARGE',
              'Image exceeds the 15 MB size limit.',
              413
            )
          );
        }
      });

      let bodyStream: NodeJS.ReadableStream = res;
      if (encoding === 'gzip') {
        const gunzip = zlib.createGunzip();
        res.pipe(gunzip);
        bodyStream = gunzip;
      } else if (encoding === 'deflate') {
        const inflate = zlib.createInflate();
        res.pipe(inflate);
        bodyStream = inflate;
      } else if (encoding === 'br') {
        const brotli = zlib.createBrotliDecompress();
        res.pipe(brotli);
        bodyStream = brotli;
      }

      const chunks: Buffer[] = [];
      let decodedBytes = 0;

      res.on('error', () => {
        finishErr(
          new ImageProxyError(
            'SOURCE_UNAVAILABLE',
            'Connection error while downloading image.',
            502
          )
        );
      });

      res.on('aborted', () => {
        finishErr(
          new ImageProxyError(
            'SOURCE_UNAVAILABLE',
            'Connection was closed early by the source website.',
            502
          )
        );
      });

      bodyStream.on('data', (chunk: Buffer) => {
        decodedBytes += chunk.length;
        if (decodedBytes > MAX_IMAGE_BYTES) {
          res.destroy();
          finishErr(
            new ImageProxyError(
              'IMAGE_TOO_LARGE',
              'Image exceeds the 15 MB size limit.',
              413
            )
          );
          return;
        }
        chunks.push(chunk);
      });

      bodyStream.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({
          statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });

      bodyStream.on('error', () => {
        finishErr(
          new ImageProxyError(
            'SOURCE_UNAVAILABLE',
            'Failed while receiving image data from source website.',
            502
          )
        );
      });
    });

    req.end();
  });
}

function sniffImageSignature(buf: Buffer): string | null {
  if (buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // GIF: GIF87a / GIF89a
  const head6 = buf.subarray(0, 6).toString('ascii');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') {
    return 'gif';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  // AVIF/HEIF ISOBMFF box: ....ftypavif / ....ftypavis or ....ftypmif1 with avif compatible brand
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis') {
      return 'avif';
    }
    const ftypEnd = Math.min(buf.length, Math.max(16, buf.readUInt32BE(0)));
    if (brand === 'mif1' || brand === 'msf1') {
      for (let off = 16; off + 4 <= ftypEnd; off += 4) {
        const compat = buf.subarray(off, off + 4).toString('ascii');
        if (compat === 'avif' || compat === 'avis') {
          return 'avif';
        }
      }
    }
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1') {
      return 'heif';
    }
  }
  return null;
}

function looksLikeHtmlOrText(buf: Buffer): boolean {
  const sample = buf
    .subarray(0, 512)
    .toString('utf8')
    .trimStart()
    .toLowerCase();
  return (
    sample.startsWith('<!doctype') ||
    sample.startsWith('<html') ||
    sample.startsWith('<head') ||
    sample.startsWith('<body') ||
    sample.startsWith('<script') ||
    sample.startsWith('<?xml') ||
    sample.startsWith('<svg') ||
    sample.startsWith('{')
  );
}

function looksLikeExecutableOrDocument(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  // Windows PE/MZ executable, PDF, ZIP/DOCX, ELF binary
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true; // MZ
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') return true;
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)
    return true;
  if (
    buf[0] === 0x7f &&
    buf[1] === 0x45 &&
    buf[2] === 0x4c &&
    buf[3] === 0x46
  ) {
    return true;
  }
  return false;
}

async function fetchWithSafeRedirects(initialUrl: URL): Promise<{
  buffer: Buffer;
  contentType: string;
}> {
  const deadlineMs = Date.now() + REQUEST_TIMEOUT_MS;
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const resolved = await resolveAndVerifyTarget(currentUrl);
    const res = await performPinnedRequest(resolved, deadlineMs);

    if (
      res.statusCode === 301 ||
      res.statusCode === 302 ||
      res.statusCode === 303 ||
      res.statusCode === 307 ||
      res.statusCode === 308
    ) {
      const location = res.headers.location;
      if (!location || typeof location !== 'string') {
        throw new ImageProxyError(
          'SOURCE_UNAVAILABLE',
          'Source website returned an incomplete redirect.',
          502
        );
      }
      if (hop === MAX_REDIRECTS) {
        throw new ImageProxyError(
          'SOURCE_UNAVAILABLE',
          'Too many redirects while following the image link.',
          502
        );
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        throw new ImageProxyError(
          'INVALID_URL',
          'Redirect destination URL is not valid.',
          400
        );
      }
      currentUrl = validateExternalUrl(nextUrl.toString());
      continue;
    }

    if (res.statusCode === 404 || res.statusCode === 410) {
      throw new ImageProxyError(
        'IMAGE_NOT_FOUND',
        `Image was not found at that URL (HTTP ${res.statusCode}).`,
        404
      );
    }
    if (
      res.statusCode === 401 ||
      res.statusCode === 403 ||
      res.statusCode === 429
    ) {
      throw new ImageProxyError(
        'SOURCE_UNAVAILABLE',
        `Source website blocked access (HTTP ${res.statusCode}). Try saving the image locally or using another link.`,
        502
      );
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new ImageProxyError(
        'SOURCE_UNAVAILABLE',
        `Source website returned HTTP ${res.statusCode}.`,
        502
      );
    }

    const contentType = String(res.headers['content-type'] ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    return { buffer: res.body, contentType };
  }

  throw new ImageProxyError(
    'SOURCE_UNAVAILABLE',
    'Too many redirects while following the image link.',
    502
  );
}

async function decodeAndOptimizeImage(
  rawBuffer: Buffer,
  contentType: string
): Promise<{
  processedBuffer: Buffer;
  sourceFormat: string;
  width: number;
  height: number;
}> {
  if (rawBuffer.length === 0) {
    throw new ImageProxyError(
      'NOT_AN_IMAGE',
      'The link returned an empty response instead of an image.',
      415
    );
  }

  if (looksLikeExecutableOrDocument(rawBuffer)) {
    throw new ImageProxyError(
      'NOT_AN_IMAGE',
      'Link does not point to a supported image file.',
      415
    );
  }

  const sniffed = sniffImageSignature(rawBuffer);

  // Reject HTML pages / JSON / XML / SVG clearly (unless valid raster signature matched)
  if (
    !sniffed &&
    (contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml') ||
      contentType.includes('application/json') ||
      contentType.startsWith('text/') ||
      looksLikeHtmlOrText(rawBuffer))
  ) {
    throw new ImageProxyError(
      'NOT_AN_IMAGE',
      'Link points to a webpage or non-image content instead of an image.',
      415
    );
  }

  if (contentType === 'image/svg+xml') {
    throw new ImageProxyError(
      'UNSUPPORTED_FORMAT',
      'Unsupported image format (SVG). Please use JPEG, PNG, WebP, GIF, or AVIF.',
      415
    );
  }

  if (sniffed && !ALLOWED_SHARP_FORMATS.has(sniffed)) {
    throw new ImageProxyError(
      'UNSUPPORTED_FORMAT',
      `Unsupported image format (${sniffed.toUpperCase()}). Please use JPEG, PNG, WebP, GIF, or AVIF.`,
      415
    );
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(rawBuffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: 'error',
      animated: false,
    }).metadata();
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('pixel limit')) {
      throw new ImageProxyError(
        'IMAGE_TOO_LARGE',
        'Image dimensions exceed the safety pixel limit.',
        413
      );
    }
    if (!sniffed && !contentType.startsWith('image/')) {
      throw new ImageProxyError(
        'NOT_AN_IMAGE',
        'Link does not point to a valid image file.',
        415
      );
    }
    throw new ImageProxyError(
      'IMAGE_PROCESSING_FAILED',
      'Downloaded file could not be decoded as a valid image.',
      422
    );
  }

  const rawFormat = metadata.format ?? '';
  const compression = (metadata as { compression?: string }).compression;
  const format =
    rawFormat === 'heif' && (sniffed === 'avif' || compression === 'av1')
      ? 'avif'
      : rawFormat || sniffed || '';
  if (!ALLOWED_SHARP_FORMATS.has(format)) {
    throw new ImageProxyError(
      'UNSUPPORTED_FORMAT',
      `Unsupported image format${format ? ` (${format.toUpperCase()})` : ''}. Please use JPEG, PNG, WebP, GIF, or AVIF.`,
      415
    );
  }

  const srcWidth = metadata.width ?? 0;
  const srcHeight = metadata.height ?? 0;
  if (
    srcWidth <= 0 ||
    srcHeight <= 0 ||
    srcWidth > MAX_DIMENSION_PX ||
    srcHeight > MAX_DIMENSION_PX ||
    srcWidth * srcHeight > MAX_INPUT_PIXELS
  ) {
    throw new ImageProxyError(
      'IMAGE_TOO_LARGE',
      'Image dimensions exceed safe limits.',
      413
    );
  }

  try {
    // Rotate via EXIF (and strip all EXIF/XMP/IPTC metadata by default), convert CMYK/wide gamut to sRGB,
    // preserve alpha channel & aspect ratio, and output a clean high-quality PNG for browser canvas & 3D AR.
    const { data, info } = await sharp(rawBuffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: 'error',
      animated: false,
    })
      .rotate()
      .toColourspace('srgb')
      .resize({
        width: MAX_OUTPUT_DIMENSION_PX,
        height: MAX_OUTPUT_DIMENSION_PX,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .png({ compressionLevel: 7, palette: false })
      .toBuffer({ resolveWithObject: true });

    return {
      processedBuffer: data,
      sourceFormat: format,
      width: info.width,
      height: info.height,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('pixel limit')) {
      throw new ImageProxyError(
        'IMAGE_TOO_LARGE',
        'Image dimensions exceed safe limits.',
        413
      );
    }
    throw new ImageProxyError(
      'IMAGE_PROCESSING_FAILED',
      'Failed to decode or normalize the downloaded image.',
      422
    );
  }
}

function canonicalCacheKey(normalizedUrl: URL): string {
  const withoutHash = new URL(normalizedUrl.toString());
  withoutHash.hash = '';
  return crypto
    .createHash('sha256')
    .update(withoutHash.toString())
    .digest('hex');
}

function setMemoryCacheEntry(
  cacheKey: string,
  meta: CacheIndexEntry,
  buffer: Buffer
): void {
  if (memoryCache.has(cacheKey)) {
    memoryCache.delete(cacheKey);
  }
  memoryCache.set(cacheKey, { meta, buffer });
  while (memoryCache.size > MEMORY_CACHE_LIMIT) {
    const oldestKey = memoryCache.keys().next().value;
    if (!oldestKey) break;
    memoryCache.delete(oldestKey);
  }
}

function readCachedImage(
  cacheKey: string
): { meta: CacheIndexEntry; buffer: Buffer } | null {
  const now = Date.now();
  const inMem = memoryCache.get(cacheKey);
  if (inMem) {
    if (now - inMem.meta.createdAt <= CACHE_TTL_MS) {
      inMem.meta.lastAccessedAt = now;
      return inMem;
    }
    memoryCache.delete(cacheKey);
  }

  const dir = getCacheDir();
  const metaPath = path.join(dir, `${cacheKey}.json`);
  const binPath = path.join(dir, `${cacheKey}.png`);
  if (!fs.existsSync(metaPath) || !fs.existsSync(binPath)) {
    return null;
  }

  try {
    const meta = JSON.parse(
      fs.readFileSync(metaPath, 'utf8')
    ) as CacheIndexEntry;
    if (now - meta.createdAt > CACHE_TTL_MS) {
      fs.rmSync(metaPath, { force: true });
      fs.rmSync(binPath, { force: true });
      return null;
    }
    const buffer = fs.readFileSync(binPath);
    meta.lastAccessedAt = now;
    setMemoryCacheEntry(cacheKey, meta, buffer);
    return { meta, buffer };
  } catch {
    return null;
  }
}

function pruneDiskCache(dir: string): void {
  try {
    const now = Date.now();
    const files = fs.readdirSync(dir);
    const entries: Array<{ key: string; meta: CacheIndexEntry }> = [];
    let totalBytes = 0;

    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const key = file.slice(0, -5);
      const metaPath = path.join(dir, file);
      const binPath = path.join(dir, `${key}.png`);
      try {
        const meta = JSON.parse(
          fs.readFileSync(metaPath, 'utf8')
        ) as CacheIndexEntry;
        if (now - meta.createdAt > CACHE_TTL_MS || !fs.existsSync(binPath)) {
          fs.rmSync(metaPath, { force: true });
          fs.rmSync(binPath, { force: true });
          continue;
        }
        entries.push({ key, meta });
        totalBytes += meta.processedBytes;
      } catch {
        fs.rmSync(metaPath, { force: true });
        fs.rmSync(binPath, { force: true });
      }
    }

    if (
      entries.length <= CACHE_MAX_ENTRIES &&
      totalBytes <= CACHE_MAX_TOTAL_BYTES
    ) {
      return;
    }

    entries.sort((a, b) => a.meta.lastAccessedAt - b.meta.lastAccessedAt);
    while (
      entries.length > 0 &&
      (entries.length > CACHE_MAX_ENTRIES || totalBytes > CACHE_MAX_TOTAL_BYTES)
    ) {
      const victim = entries.shift();
      if (!victim) break;
      totalBytes -= victim.meta.processedBytes;
      memoryCache.delete(victim.key);
      fs.rmSync(path.join(dir, `${victim.key}.json`), { force: true });
      fs.rmSync(path.join(dir, `${victim.key}.png`), { force: true });
    }
  } catch {
    // Cache pruning errors should not fail a valid image response
  }
}

function writeCachedImage(
  meta: CacheIndexEntry,
  buffer: Buffer
): void {
  const dir = ensureCacheDir();
  fs.writeFileSync(path.join(dir, `${meta.cacheKey}.png`), buffer);
  fs.writeFileSync(
    path.join(dir, `${meta.cacheKey}.json`),
    JSON.stringify(meta),
    'utf8'
  );
  setMemoryCacheEntry(meta.cacheKey, meta, buffer);
  pruneDiskCache(dir);
}

function buildSuccessPayload(
  meta: CacheIndexEntry,
  buffer: Buffer,
  cached: boolean
): ImageProxySuccessPayload {
  return {
    ok: true,
    dataUrl: `data:${meta.mimeType};base64,${buffer.toString('base64')}`,
    cachedUrl: `/api/image-proxy/cache/${meta.cacheKey}`,
    cacheKey: meta.cacheKey,
    mimeType: meta.mimeType,
    sourceFormat: meta.sourceFormat,
    width: meta.width,
    height: meta.height,
    originalBytes: meta.originalBytes,
    processedBytes: meta.processedBytes,
    cached,
  };
}

export async function proxyAndProcessImageUrl(
  rawUrl: string
): Promise<ImageProxySuccessPayload> {
  const validatedUrl = validateExternalUrl(rawUrl);
  const cacheKey = canonicalCacheKey(validatedUrl);

  const cachedHit = readCachedImage(cacheKey);
  if (cachedHit) {
    return buildSuccessPayload(cachedHit.meta, cachedHit.buffer, true);
  }

  const inflight = inFlightRequests.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const task = (async (): Promise<ImageProxySuccessPayload> => {
    await acquireFetchSlot();
    try {
      const { buffer, contentType } = await fetchWithSafeRedirects(validatedUrl);
      const processed = await decodeAndOptimizeImage(buffer, contentType);
      const now = Date.now();
      const meta: CacheIndexEntry = {
        cacheKey,
        mimeType: 'image/png',
        sourceFormat: processed.sourceFormat,
        width: processed.width,
        height: processed.height,
        originalBytes: buffer.length,
        processedBytes: processed.processedBuffer.length,
        createdAt: now,
        lastAccessedAt: now,
      };
      writeCachedImage(meta, processed.processedBuffer);
      return buildSuccessPayload(meta, processed.processedBuffer, false);
    } finally {
      releaseFetchSlot();
    }
  })();

  inFlightRequests.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

function readJsonRequestBody(
  req: IncomingMessage
): Promise<{ url?: string }> {
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (preParsed !== undefined) {
    if (typeof preParsed === 'string') {
      try {
        return Promise.resolve(
          (preParsed ? JSON.parse(preParsed) : {}) as { url?: string }
        );
      } catch {
        return Promise.reject(
          new ImageProxyError('INVALID_URL', 'Invalid JSON request body.', 400)
        );
      }
    }
    if (typeof preParsed === 'object' && preParsed !== null) {
      return Promise.resolve(preParsed as { url?: string });
    }
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        reject(
          new ImageProxyError(
            'INVALID_URL',
            'Request payload is too large.',
            413
          )
        );
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve((raw ? JSON.parse(raw) : {}) as { url?: string });
      } catch {
        reject(
          new ImageProxyError('INVALID_URL', 'Invalid JSON request body.', 400)
        );
      }
    });

    req.on('error', () => {
      reject(
        new ImageProxyError('INVALID_URL', 'Failed to read request body.', 400)
      );
    });
  });
}

function sendProxyJson(
  res: ServerResponse,
  status: number,
  payload: ImageProxySuccessPayload | ImageProxyErrorPayload
): void {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export async function handleImageProxyPost(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  try {
    enforceRateLimit(getClientIp(req));
    const body = await readJsonRequestBody(req);
    const rawUrl = typeof body.url === 'string' ? body.url : '';
    const result = await proxyAndProcessImageUrl(rawUrl);
    sendProxyJson(res, 200, result);
  } catch (err) {
    if (err instanceof ImageProxyError) {
      if (err.code === 'RATE_LIMIT_EXCEEDED') {
        res.setHeader('Retry-After', '60');
      }
      sendProxyJson(res, err.statusCode, {
        ok: false,
        code: err.code,
        error: err.message,
      });
      return;
    }
    sendProxyJson(res, 502, {
      ok: false,
      code: 'SOURCE_UNAVAILABLE',
      error: 'Failed to fetch and process external image.',
    });
  }
}

export function handleImageCacheGet(
  res: ServerResponse,
  cacheKey: string
): void {
  if (!/^[a-f0-9]{64}$/.test(cacheKey)) {
    sendProxyJson(res, 404, {
      ok: false,
      code: 'IMAGE_NOT_FOUND',
      error: 'Invalid cache key.',
    });
    return;
  }
  const hit = readCachedImage(cacheKey);
  if (!hit) {
    sendProxyJson(res, 404, {
      ok: false,
      code: 'IMAGE_NOT_FOUND',
      error: 'Cached image expired or was not found.',
    });
    return;
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', hit.meta.mimeType);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(hit.buffer);
}

function attachImageProxyMiddleware(middlewares: {
  use: (
    path: string,
    fn: (
      req: IncomingMessage,
      res: ServerResponse,
      next: (err?: unknown) => void
    ) => void
  ) => void;
}): void {
  middlewares.use('/api/image-proxy', (req, res, next) => {
    const reqUrl = (req.url ?? '/').split('?')[0];

    // GET /api/image-proxy/cache/:key
    const cacheMatch = /^\/cache\/([a-f0-9]{64})$/.exec(reqUrl);
    if (req.method === 'GET' && cacheMatch) {
      handleImageCacheGet(res, cacheMatch[1]);
      return;
    }

    if (req.method === 'POST' && (reqUrl === '/' || reqUrl === '')) {
      void handleImageProxyPost(req, res);
      return;
    }

    next();
  });
}

export function imageProxyPlugin(): Plugin {
  return {
    name: 'vton-image-proxy',
    configureServer(server) {
      attachImageProxyMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachImageProxyMiddleware(server.middlewares);
    },
  };
}
