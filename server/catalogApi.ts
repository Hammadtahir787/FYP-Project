import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Plugin } from 'vite';
import {
  DEFAULT_CATALOG_SIZES,
  PRODUCTS,
  UPPER_BODY_CATEGORY_LABELS,
} from '../src/data/products.ts';
import type { GarmentType, Product, SleeveType } from '../src/types/product.ts';
import { handleImageProxyPost } from './imageProxy.ts';

const VALID_CATEGORIES = new Set<GarmentType>([
  'tshirt',
  'shirt',
  'hoodie',
  'polo',
  'jacket',
]);
const VALID_SLEEVE_TYPES = new Set<SleeveType>(['half', 'full']);
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const IS_VERCEL = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);

function getDataFilePath(): string {
  if (IS_VERCEL) {
    return path.join(os.tmpdir(), 'vton-data', 'catalog.json');
  }
  return path.resolve(process.cwd(), 'data', 'catalog.json');
}

function getUploadsDir(): string {
  if (IS_VERCEL) {
    return path.join(os.tmpdir(), 'vton-data', 'uploads');
  }
  return path.resolve(process.cwd(), 'public', 'uploads');
}

function readBundledSeedProducts(): Product[] {
  try {
    const bundledPath = path.resolve(process.cwd(), 'data', 'catalog.json');
    if (fs.existsSync(bundledPath)) {
      const raw = fs.readFileSync(bundledPath, 'utf8');
      const parsed = JSON.parse(raw) as Product[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((item) => ({
          ...item,
          sizes:
            Array.isArray(item.sizes) && item.sizes.length > 0
              ? item.sizes
              : [...DEFAULT_CATALOG_SIZES],
        }));
      }
    }
  } catch {
    // Fall back to static PRODUCTS
  }
  return PRODUCTS.map((p) => ({ ...p }));
}

function ensureCatalogSeeded(): Product[] {
  const filePath = getDataFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (!fs.existsSync(filePath)) {
    const seed = IS_VERCEL ? readBundledSeedProducts() : PRODUCTS.map((p) => ({ ...p }));
    fs.writeFileSync(filePath, JSON.stringify(seed, null, 2), 'utf8');
    return seed;
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Product[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((item) => ({
        ...item,
        sizes:
          Array.isArray(item.sizes) && item.sizes.length > 0
            ? item.sizes
            : [...DEFAULT_CATALOG_SIZES],
      }));
    }
  } catch {
    // Fall back to default products if catalog.json was corrupted
  }
  const fallback = PRODUCTS.map((p) => ({ ...p }));
  fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2), 'utf8');
  return fallback;
}

function writeCatalog(items: Product[]): void {
  const filePath = getDataFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(items, null, 2), 'utf8');
}

function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (preParsed !== undefined) {
    if (typeof preParsed === 'string') {
      try {
        return Promise.resolve((preParsed ? JSON.parse(preParsed) : {}) as T);
      } catch {
        return Promise.reject(new Error('Invalid JSON request body.'));
      }
    }
    if (typeof preParsed === 'object' && preParsed !== null) {
      return Promise.resolve(preParsed as T);
    }
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_UPLOAD_BYTES) {
        reject(new Error('Request payload exceeds 15 MB limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve((raw ? JSON.parse(raw) : {}) as T);
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });

    req.on('error', (err) => reject(err));
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function saveBase64Upload(slugBase: string, dataUrl: string): string {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i.exec(
    dataUrl.trim()
  );
  if (!match) {
    throw new Error('Image must be a valid PNG, JPEG, or WebP data URL.');
  }

  const mime = match[1].toLowerCase();
  const ext =
    mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length === 0 || buf.length > MAX_UPLOAD_BYTES) {
    throw new Error('Uploaded image size is invalid or exceeds 15 MB.');
  }

  const uploadsDir = getUploadsDir();
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  const safeSlug =
    slugBase
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 40) || 'garment';
  const filename = `${safeSlug}-${Date.now()}.${ext}`;
  const fullPath = path.join(uploadsDir, filename);
  fs.writeFileSync(fullPath, buf);
  return `/uploads/${filename}`;
}

function deleteUploadIfOwned(imageUrl?: string): void {
  if (!imageUrl || !imageUrl.startsWith('/uploads/')) return;
  const filename = path.basename(imageUrl);
  const fullPath = path.join(getUploadsDir(), filename);
  if (fs.existsSync(fullPath)) {
    try {
      fs.unlinkSync(fullPath);
    } catch {
      // Ignore cleanup errors
    }
  }
}

interface CatalogUpsertPayload {
  name?: string;
  category?: GarmentType;
  sleeve_type?: SleeveType;
  price?: number;
  fabric?: string;
  fit?: string;
  description?: string;
  sizes?: string[];
  colors?: Array<{ name: string; hex: string }>;
  badge?: string;
  preserveOriginalColor?: boolean;
  imageDataUrl?: string;
  imageUrl?: string;
}

function sanitizeProductInput(
  payload: CatalogUpsertPayload,
  existing?: Product
): Product {
  const name = (payload.name ?? existing?.name ?? '').trim();
  if (!name) {
    throw new Error('Garment name is required.');
  }

  const category = payload.category ?? existing?.category ?? 'tshirt';
  if (!VALID_CATEGORIES.has(category)) {
    throw new Error(
      'FYP-1 supports upper-body categories only: tshirt, shirt, hoodie, polo, jacket.'
    );
  }

  const sleeveType =
    payload.sleeve_type ??
    existing?.sleeve_type ??
    (category === 'tshirt' || category === 'polo' ? 'half' : 'full');
  if (!VALID_SLEEVE_TYPES.has(sleeveType)) {
    throw new Error('sleeve_type must be "half" or "full".');
  }

  const priceNum = Number(payload.price ?? existing?.price ?? 2990);
  const price =
    Number.isFinite(priceNum) && priceNum >= 0 ? Math.round(priceNum) : 2990;

  const sizes =
    Array.isArray(payload.sizes) && payload.sizes.length > 0
      ? payload.sizes.map((s) => String(s).trim().toUpperCase()).filter(Boolean)
      : existing?.sizes ?? [...DEFAULT_CATALOG_SIZES];

  let nextImageUrl = payload.imageUrl ?? existing?.imageUrl;
  if (payload.imageDataUrl) {
    const savedUrl = saveBase64Upload(name, payload.imageDataUrl);
    if (existing?.imageUrl && existing.imageUrl !== savedUrl) {
      deleteUploadIfOwned(existing.imageUrl);
    }
    nextImageUrl = savedUrl;
  }

  const preserveOriginalColor =
    typeof payload.preserveOriginalColor === 'boolean'
      ? payload.preserveOriginalColor
      : existing?.preserveOriginalColor ?? Boolean(nextImageUrl);

  const fallbackColors = preserveOriginalColor
    ? [{ name: 'Original Print', hex: 'original' }]
    : [{ name: 'Midnight Black', hex: '#18181B' }];

  const colors =
    Array.isArray(payload.colors) && payload.colors.length > 0
      ? payload.colors
      : existing?.colors ?? fallbackColors;

  const id =
    existing?.id ??
    `${name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 36) || 'garment'}-${Date.now().toString(36)}`;

  return {
    id,
    name,
    category,
    categoryLabel: UPPER_BODY_CATEGORY_LABELS[category],
    sleeve_type: sleeveType,
    price,
    fabric: (payload.fabric ?? existing?.fabric ?? 'Cotton Blend').trim(),
    fit: (payload.fit ?? existing?.fit ?? 'Regular Fit').trim(),
    description: (
      payload.description ??
      existing?.description ??
      `${name} calibrated for upper-body 3D AR virtual try-on.`
    ).trim(),
    sizes,
    colors,
    badge: payload.badge ?? existing?.badge ?? 'Custom',
    imageUrl: nextImageUrl,
    preserveOriginalColor,
  };
}

export function handleUploadAssetRequest(
  req: IncomingMessage,
  res: ServerResponse,
  rawFilePath?: string
): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return false;
  }
  const cleanUrl = (rawFilePath ?? req.url ?? '/').split('?')[0];
  const reqPath = decodeURIComponent(cleanUrl);
  const fileName = path.basename(reqPath);
  if (
    !fileName ||
    fileName === '.' ||
    fileName === '..' ||
    (reqPath !== fileName && reqPath !== `/${fileName}`)
  ) {
    return false;
  }
  const fullPath = path.join(getUploadsDir(), fileName);
  const fallbackBundled = path.resolve(
    process.cwd(),
    'public',
    'uploads',
    fileName
  );
  const resolvedPath = fs.existsSync(fullPath)
    ? fullPath
    : fs.existsSync(fallbackBundled)
      ? fallbackBundled
      : null;

  if (!resolvedPath) {
    return false;
  }
  const ext = path.extname(fileName).toLowerCase();
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
        ? 'image/webp'
        : 'image/jpeg';
  res.statusCode = 200;
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.end(fs.readFileSync(resolvedPath));
  return true;
}

export async function handleAdminVerifyRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
    return;
  }
  try {
    const body = await readJsonBody<{ passcode?: string }>(req);
    const expected = process.env.VTON_ADMIN_PASSCODE || 'admin123';
    const valid = (body.passcode ?? '').trim() === expected;
    sendJson(res, valid ? 200 : 401, {
      ok: valid,
      error: valid ? undefined : 'Incorrect admin passcode.',
    });
  } catch (err) {
    sendJson(res, 400, {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid request.',
    });
  }
}

export async function handleCatalogRequest(
  req: IncomingMessage,
  res: ServerResponse,
  itemId: string | null
): Promise<boolean> {
  if (req.method === 'GET' && !itemId) {
    const items = ensureCatalogSeeded();
    sendJson(res, 200, { ok: true, products: items });
    return true;
  }

  if (req.method === 'POST' && !itemId) {
    try {
      const payload = await readJsonBody<CatalogUpsertPayload>(req);
      const items = ensureCatalogSeeded();
      const created = sanitizeProductInput(payload);
      const updated = [created, ...items];
      writeCatalog(updated);
      sendJson(res, 201, { ok: true, product: created, products: updated });
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to create garment.',
      });
    }
    return true;
  }

  if (req.method === 'PUT' && itemId) {
    try {
      const payload = await readJsonBody<CatalogUpsertPayload>(req);
      const items = ensureCatalogSeeded();
      const idx = items.findIndex((p) => p.id === itemId);
      if (idx === -1) {
        sendJson(res, 404, { ok: false, error: 'Garment not found.' });
        return true;
      }
      const updatedItem = sanitizeProductInput(payload, items[idx]);
      items[idx] = updatedItem;
      writeCatalog(items);
      sendJson(res, 200, {
        ok: true,
        product: updatedItem,
        products: items,
      });
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to update garment.',
      });
    }
    return true;
  }

  if (req.method === 'DELETE' && itemId) {
    const items = ensureCatalogSeeded();
    const idx = items.findIndex((p) => p.id === itemId);
    if (idx === -1) {
      sendJson(res, 404, { ok: false, error: 'Garment not found.' });
      return true;
    }
    const [removed] = items.splice(idx, 1);
    deleteUploadIfOwned(removed.imageUrl);
    writeCatalog(items);
    sendJson(res, 200, { ok: true, deletedId: itemId, products: items });
    return true;
  }

  return false;
}

function attachCatalogMiddleware(middlewares: {
  use: (
    path: string,
    fn: (
      req: IncomingMessage,
      res: ServerResponse,
      next: (err?: unknown) => void
    ) => void
  ) => void;
}): void {
  // 0. Serve uploaded custom garment images from public/uploads in both dev and preview
  middlewares.use('/uploads', (req, res, next) => {
    if (!handleUploadAssetRequest(req, res)) {
      next();
    }
  });

  // 1. Admin passcode verification
  middlewares.use('/api/admin/verify', (req, res, next) => {
    if (req.method !== 'POST') {
      next();
      return;
    }
    void handleAdminVerifyRequest(req, res);
  });

  // 2. External image fetch proxy (delegates to hardened /api/image-proxy handler)
  middlewares.use('/api/fetch-image', (req, res, next) => {
    if (req.method !== 'POST') {
      next();
      return;
    }
    void handleImageProxyPost(req, res);
  });

  // 3. Catalog CRUD (/api/catalog & /api/catalog/:id)
  middlewares.use('/api/catalog', (req, res, next) => {
    const reqUrl = (req.url ?? '/').split('?')[0];
    const idMatch = /^\/([^/]+)$/.exec(reqUrl);
    const itemId = idMatch ? decodeURIComponent(idMatch[1]) : null;

    void handleCatalogRequest(req, res, itemId).then((handled) => {
      if (!handled) next();
    });
  });
}

export function catalogApiPlugin(): Plugin {
  return {
    name: 'vton-catalog-api',
    configureServer(server) {
      ensureCatalogSeeded();
      attachCatalogMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      ensureCatalogSeeded();
      attachCatalogMiddleware(server.middlewares);
    },
  };
}
