import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { Client, handle_file } from '@gradio/client';
import type { Plugin } from 'vite';

// Force IPv4 resolution first to avoid broken IPv6 routes on Hugging Face hosts
dns.setDefaultResultOrder('ipv4first');

const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 24;

interface CachedVtonEntry {
  imageDataUrl: string;
  modelUsed: string;
  cropTop4x3: boolean;
  createdAt: number;
}

const vtonResponseCache = new Map<string, CachedVtonEntry>();

function readEnvFileVar(filePath: string, keyNames: string[]): string {
  try {
    if (!fs.existsSync(filePath)) return '';
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      if (!keyNames.includes(k)) continue;
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1).trim();
      }
      if (val) return val;
    }
  } catch {
    // Ignore local env read errors
  }
  return '';
}

export function getServerHfToken(): string {
  const fromEnv = (
    process.env.HF_TOKEN ||
    process.env.HUGGINGFACE_TOKEN ||
    ''
  ).trim();
  if (fromEnv) return fromEnv;

  const cwd = process.cwd();
  return (
    readEnvFileVar(path.resolve(cwd, '.env.local'), [
      'HF_TOKEN',
      'HUGGINGFACE_TOKEN',
    ]) ||
    readEnvFileVar(path.resolve(cwd, '.env'), ['HF_TOKEN', 'HUGGINGFACE_TOKEN'])
  );
}

function normalizeGpuServerUrl(raw?: string): string | null {
  const cwd = process.cwd();
  const fromEnv =
    (process.env.VTON_GPU_SERVER_URL || '').trim() ||
    readEnvFileVar(path.resolve(cwd, '.env.local'), ['VTON_GPU_SERVER_URL']) ||
    readEnvFileVar(path.resolve(cwd, '.env'), ['VTON_GPU_SERVER_URL']);
  const candidate = (raw || fromEnv || '').trim();
  if (!candidate || !/^https?:\/\//i.test(candidate)) return null;
  return candidate.replace(/\/+$/, '');
}

export function handleVtonStatusGet(res: ServerResponse): void {
  sendJson(res, 200, {
    ok: true,
    serverHasToken: Boolean(getServerHfToken()),
    serverHasGpuUrl: Boolean(normalizeGpuServerUrl()),
  });
}

type ProxyProviderId =
  | 'auto'
  | 'colab-gpu'
  | 'fashn-vton'
  | 'idm-vton'
  | 'leffa'
  | 'nymbo-vton'
  | 'qwen-lightning'
  | 'flux-kontext';

interface VtonProxyBody {
  action?: 'tryon' | 'health';
  gpuServerUrl?: string;
  person4x3Base64?: string;
  personPadded3x4Base64?: string;
  isLandscapeWebcam?: boolean;
  garmentCatalogBase64?: string;
  editPrompt?: string;
  garmentDescription?: string;
  provider?: ProxyProviderId;
  hfToken?: string;
}

interface ProviderDef {
  id: Exclude<ProxyProviderId, 'auto' | 'colab-gpu'>;
  spaceUrl: string;
  label: string;
  mode: 'vton-4x3' | 'vton-3x4' | 'image-edit';
}

const PROVIDERS: Record<
  Exclude<ProxyProviderId, 'auto' | 'colab-gpu'>,
  ProviderDef
> = {
  'fashn-vton': {
    id: 'fashn-vton',
    spaceUrl: 'https://fashn-ai-fashn-vton-1-5.hf.space',
    label: 'FASHN VTON v1.5 (Apache-2.0)',
    mode: 'vton-4x3',
  },
  'idm-vton': {
    id: 'idm-vton',
    spaceUrl: 'https://yisol-idm-vton.hf.space',
    label: 'IDM-VTON (ECCV 2024)',
    mode: 'vton-3x4',
  },
  leffa: {
    id: 'leffa',
    spaceUrl: 'https://franciszzj-leffa.hf.space',
    label: 'Leffa (CVPR 2025)',
    mode: 'vton-3x4',
  },
  'nymbo-vton': {
    id: 'nymbo-vton',
    spaceUrl: 'https://nymbo-virtual-try-on.hf.space',
    label: 'IDM-VTON Mirror (ZeroGPU)',
    mode: 'vton-3x4',
  },
  'qwen-lightning': {
    id: 'qwen-lightning',
    spaceUrl: 'https://akhaliq-qwen-image-edit-2511-lightning.hf.space',
    label: 'Qwen-Image-Edit Lightning',
    mode: 'image-edit',
  },
  'flux-kontext': {
    id: 'flux-kontext',
    spaceUrl: 'https://black-forest-labs-flux-1-kontext-dev.hf.space',
    label: 'FLUX.1 Kontext [dev]',
    mode: 'image-edit',
  },
};

function base64ToBlob(dataOrBase64: string, mimeType: string): Blob {
  const clean = dataOrBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const buf = Buffer.from(clean, 'base64');
  return new Blob([buf], { type: mimeType });
}

function readJsonBody(req: IncomingMessage): Promise<VtonProxyBody> {
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (preParsed !== undefined) {
    if (typeof preParsed === 'string') {
      try {
        return Promise.resolve(JSON.parse(preParsed) as VtonProxyBody);
      } catch {
        return Promise.reject(new Error('Invalid JSON request body.'));
      }
    }
    if (typeof preParsed === 'object' && preParsed !== null) {
      return Promise.resolve(preParsed as VtonProxyBody);
    }
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 25 * 1024 * 1024;

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        reject(new Error('Request payload exceeds 25 MB limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw) as VtonProxyBody);
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function extractResultUrl(item: unknown, spaceRoot?: string): string | null {
  if (!item) return null;
  if (Array.isArray(item)) {
    for (const entry of item) {
      const found = extractResultUrl(entry, spaceRoot);
      if (found) return found;
    }
    return null;
  }
  if (typeof item === 'string') {
    if (item.startsWith('http://') || item.startsWith('https://')) {
      return item;
    }
    if (spaceRoot) {
      return `${spaceRoot.replace(/\/$/, '')}/file=${item.replace(/^\//, '')}`;
    }
    return item;
  }
  if (typeof item === 'object') {
    const rec = item as Record<string, unknown>;
    if (rec.image) {
      const nested = extractResultUrl(rec.image, spaceRoot);
      if (nested) return nested;
    }
    if (typeof rec.url === 'string' && rec.url.length > 0) {
      return rec.url;
    }
    if (typeof rec.path === 'string' && rec.path.length > 0) {
      if (rec.path.startsWith('http')) return rec.path;
      if (spaceRoot) {
        return `${spaceRoot.replace(/\/$/, '')}/file=${rec.path.replace(/^\//, '')}`;
      }
      return rec.path;
    }
  }
  return null;
}

async function downloadAsDataUrl(
  remoteUrl: string,
  hfToken?: string
): Promise<string> {
  const headers: Record<string, string> = {};
  if (hfToken && hfToken.startsWith('hf_')) {
    headers.Authorization = `Bearer ${hfToken}`;
  }
  const resp = await fetch(remoteUrl, { headers });
  if (!resp.ok) {
    throw new Error(`Failed to fetch generated image (${resp.status}).`);
  }
  const contentType = resp.headers.get('content-type') || 'image/png';
  const arrBuf = await resp.arrayBuffer();
  const b64 = Buffer.from(arrBuf).toString('base64');
  return `data:${contentType};base64,${b64}`;
}

function formatErr(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return 'Unknown error';
  }
}

async function checkColabGpuHealth(
  gpuUrl: string
): Promise<{ ok: boolean; model?: string; gpu?: string; latencyMs?: number; error?: string }> {
  const t0 = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await fetch(`${gpuUrl}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    const latencyMs = Date.now() - t0;
    if (!resp.ok) {
      return { ok: false, error: `GPU server returned HTTP ${resp.status}.`, latencyMs };
    }
    const data = (await resp.json()) as {
      ok?: boolean;
      model?: string;
      gpu?: string;
    };
    if (!data.ok) {
      return { ok: false, error: 'GPU server reported not ready.', latencyMs };
    }
    return {
      ok: true,
      model: data.model || 'FASHN VTON v1.5 (Colab GPU)',
      gpu: data.gpu || 'GPU',
      latencyMs,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Connection timed out after 6s.'
          : formatErr(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function invokeColabGpu(
  gpuUrl: string,
  body: VtonProxyBody
): Promise<{ imageDataUrl: string; modelUsed: string; cropTop4x3: boolean }> {
  const resp = await fetch(`${gpuUrl}/tryon`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      personBase64: body.person4x3Base64,
      garmentBase64: body.garmentCatalogBase64,
      category: 'tops',
      garmentPhotoType: 'flat-lay',
      numTimesteps: 24,
      guidanceScale: 1.5,
      seed: 42,
      segmentationFree: true,
    }),
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`Colab GPU HTTP ${resp.status}${text ? `: ${text.slice(0, 180)}` : ''}`);
  }
  const payload = (await resp.json()) as {
    ok?: boolean;
    imageDataUrl?: string;
    modelUsed?: string;
    error?: string;
  };
  if (!payload.ok || !payload.imageDataUrl) {
    throw new Error(payload.error || 'Colab GPU returned an empty image payload.');
  }
  return {
    imageDataUrl: payload.imageDataUrl,
    modelUsed: payload.modelUsed || 'FASHN VTON v1.5 (Colab GPU)',
    cropTop4x3: false,
  };
}

async function invokeProvider(
  def: ProviderDef,
  body: VtonProxyBody,
  person4x3Blob: Blob,
  personPadded3x4Blob: Blob,
  garmentBlob: Blob,
  hfToken?: string
): Promise<{ imageDataUrl: string; modelUsed: string; cropTop4x3: boolean }> {
  const connectOpts: NonNullable<Parameters<typeof Client.connect>[1]> = {};
  if (hfToken && hfToken.startsWith('hf_')) {
    connectOpts.token = hfToken as `hf_${string}`;
  }

  const client = await Client.connect(def.spaceUrl, connectOpts);
  try {
    let endpoint = '/tryon';
    let args: unknown[];

    if (def.id === 'fashn-vton') {
      endpoint = '/try_on';
      args = [
        handle_file(person4x3Blob),
        handle_file(garmentBlob),
        'tops',
        'flat-lay',
        30,
        1.5,
        42,
        true,
      ];
    } else if (def.id === 'idm-vton' || def.id === 'nymbo-vton') {
      endpoint = '/tryon';
      args = [
        {
          background: handle_file(personPadded3x4Blob),
          layers: [],
          composite: null,
        },
        handle_file(garmentBlob),
        body.garmentDescription,
        true,
        false,
        36,
        42,
      ];
    } else if (def.id === 'leffa') {
      endpoint = '/leffa_predict_vt';
      args = [
        handle_file(personPadded3x4Blob),
        handle_file(garmentBlob),
        false,
        36,
        2.5,
        42,
        'viton_hd',
        'upper_body',
        false,
      ];
    } else if (def.id === 'qwen-lightning') {
      endpoint = '/infer';
      args = [handle_file(person4x3Blob), body.editPrompt, 42, false, 1.0, 4];
    } else {
      endpoint = '/infer';
      args = [handle_file(person4x3Blob), body.editPrompt, 42, false, 2.5, 24];
    }

    const res = await client.predict(endpoint, args);
    const data = Array.isArray(res.data) ? res.data : [];
    const rawUrl = extractResultUrl(data[0], client.config?.root ?? def.spaceUrl);
    if (!rawUrl) {
      throw new Error(`${def.label} returned an empty image payload.`);
    }

    const imageDataUrl = await downloadAsDataUrl(rawUrl, hfToken);
    return {
      imageDataUrl,
      modelUsed: def.label,
      cropTop4x3: def.mode === 'vton-3x4' && Boolean(body.isLandscapeWebcam),
    };
  } finally {
    client.close();
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function saveToCache(
  cacheKey: string,
  result: { imageDataUrl: string; modelUsed: string; cropTop4x3: boolean }
): void {
  if (vtonResponseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = vtonResponseCache.keys().next().value;
    if (oldestKey) vtonResponseCache.delete(oldestKey);
  }
  vtonResponseCache.set(cacheKey, {
    ...result,
    createdAt: Date.now(),
  });
}

export function handleVtonPost(
  req: IncomingMessage,
  res: ServerResponse
): void {
  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  });

  const start = Date.now();

  void (async () => {
    try {
      const body = await readJsonBody(req);
      const gpuUrl = normalizeGpuServerUrl(body.gpuServerUrl);

      if (body.action === 'health') {
        if (!gpuUrl) {
          sendJson(res, 400, {
            ok: false,
            error: 'Enter a valid http:// or https:// Colab tunnel URL.',
          });
          return;
        }
        const health = await checkColabGpuHealth(gpuUrl);
        sendJson(res, health.ok ? 200 : 502, health);
        return;
      }

      if (
        !body.person4x3Base64 ||
        !body.personPadded3x4Base64 ||
        !body.garmentCatalogBase64
      ) {
        sendJson(res, 400, {
          ok: false,
          error: 'Missing required image payloads for try-on.',
        });
        return;
      }

      const chosen = body.provider ?? 'auto';
      const cacheKey = crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            p4: body.person4x3Base64,
            p3: body.personPadded3x4Base64,
            g: body.garmentCatalogBase64,
            d: body.garmentDescription,
            e: body.editPrompt,
            c: chosen,
            gpu: gpuUrl ?? '',
            l: Boolean(body.isLandscapeWebcam),
          })
        )
        .digest('hex');

      const cached = vtonResponseCache.get(cacheKey);
      if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
        if (!clientClosed) {
          sendJson(res, 200, {
            ok: true,
            imageDataUrl: cached.imageDataUrl,
            modelUsed: cached.modelUsed,
            cropTop4x3: cached.cropTop4x3,
            elapsedSeconds: 0.2,
          });
        }
        return;
      }

      const errors: string[] = [];

      if (chosen === 'colab-gpu') {
        if (!gpuUrl) {
          sendJson(res, 400, {
            ok: false,
            error:
              'Colab T4 GPU Server URL is not set. Run colab/FASHN_VTON_Colab_Server.ipynb and paste the trycloudflare.com URL.',
          });
          return;
        }
        try {
          const result = await invokeColabGpu(gpuUrl, body);
          if (clientClosed) return;
          saveToCache(cacheKey, result);
          const elapsedSeconds = Math.max(
            0.1,
            Math.round((Date.now() - start) / 100) / 10
          );
          sendJson(res, 200, { ok: true, ...result, elapsedSeconds });
          return;
        } catch (err) {
          sendJson(res, 502, {
            ok: false,
            error: `Colab GPU failed: ${formatErr(err)}`,
          });
          return;
        }
      }

      if (chosen === 'auto' && gpuUrl) {
        try {
          const result = await invokeColabGpu(gpuUrl, body);
          if (clientClosed) return;
          saveToCache(cacheKey, result);
          const elapsedSeconds = Math.max(
            0.1,
            Math.round((Date.now() - start) / 100) / 10
          );
          sendJson(res, 200, { ok: true, ...result, elapsedSeconds });
          return;
        } catch (err) {
          errors.push(`Colab GPU: ${formatErr(err)}`);
        }
      }

      const person4x3Blob = base64ToBlob(body.person4x3Base64, 'image/jpeg');
      const personPadded3x4Blob = base64ToBlob(
        body.personPadded3x4Base64,
        'image/jpeg'
      );
      const garmentBlob = base64ToBlob(body.garmentCatalogBase64, 'image/png');
      const trimmedToken = body.hfToken?.trim() || getServerHfToken();

      // Always prioritize real garment-conditioned VTON models (FASHN v1.5 / IDM-VTON / Leffa)
      const queue: ProviderDef[] =
        chosen === 'auto'
          ? [
              PROVIDERS['fashn-vton'],
              PROVIDERS['idm-vton'],
              PROVIDERS.leffa,
              PROVIDERS['nymbo-vton'],
              PROVIDERS['qwen-lightning'],
              PROVIDERS['flux-kontext'],
            ]
          : [PROVIDERS[chosen]];

      for (const def of queue) {
        if (clientClosed) return;
        try {
          const result = await invokeProvider(
            def,
            body,
            person4x3Blob,
            personPadded3x4Blob,
            garmentBlob,
            trimmedToken
          );
          if (clientClosed) return;
          saveToCache(cacheKey, result);
          const elapsedSeconds = Math.max(
            1,
            Math.round((Date.now() - start) / 100) / 10
          );
          sendJson(res, 200, {
            ok: true,
            ...result,
            elapsedSeconds,
          });
          return;
        } catch (err) {
          errors.push(`${def.label}: ${formatErr(err)}`);
        }
      }

      if (!clientClosed) {
        sendJson(res, 502, {
          ok: false,
          error: `All open-source AI endpoints failed. ${errors.join(' | ')}`,
        });
      }
    } catch (err) {
      if (!clientClosed) {
        sendJson(res, 400, {
          ok: false,
          error: formatErr(err),
        });
      }
    }
  })();
}

function attachVtonMiddleware(
  middlewares: {
    use: (
      path: string,
      fn: (
        req: IncomingMessage,
        res: ServerResponse,
        next: (err?: unknown) => void
      ) => void
    ) => void;
  }
): void {
  middlewares.use('/api/vton', (req, res, next) => {
    if (req.method === 'GET') {
      handleVtonStatusGet(res);
      return;
    }
    if (req.method !== 'POST') {
      next();
      return;
    }
    handleVtonPost(req, res);
  });
}

export function vtonProxyPlugin(): Plugin {
  return {
    name: 'vton-ipv4-proxy',
    configureServer(server) {
      attachVtonMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachVtonMiddleware(server.middlewares);
    },
  };
}
