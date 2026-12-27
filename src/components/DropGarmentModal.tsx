import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ClipboardEvent, DragEvent, FormEvent } from 'react';
import gsap from 'gsap';
import {
  Camera,
  Crop,
  ImagePlus,
  Link2,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  buildDroppedTryOnProduct,
  fetchRemoteImage,
  processDataUrlBackground,
  readFileAsDataUrl,
  resolveDataTransferToDataUrl,
  type RemoteImageFetchResult,
} from '../ar/externalGarment';
import type { BoundaryCropInsets } from '../ar/garmentPhotoAssets';
import {
  UPPER_BODY_DROPDOWN_OPTIONS,
  type UpperBodyDropdownOption,
} from '../data/products';
import type { Product, SleeveType } from '../types/product';

interface DropGarmentModalProps {
  initialRawDataUrl?: string | null;
  onApplyDroppedGarment: (product: Product) => void;
  onClose: () => void;
}

const DEFAULT_CROP_INSETS: BoundaryCropInsets = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

export function DropGarmentModal({
  initialRawDataUrl = null,
  onApplyDroppedGarment,
  onClose,
}: DropGarmentModalProps) {
  const modalCardRef = useRef<HTMLDivElement | null>(null);
  const [rawDataUrl, setRawDataUrl] = useState<string | null>(
    initialRawDataUrl
  );
  const [processedDataUrl, setProcessedDataUrl] = useState<string | null>(null);
  const effectiveProcessedUrl = rawDataUrl ? processedDataUrl : null;
  const [removeBg, setRemoveBg] = useState(true);
  const [cropInsets, setCropInsets] =
    useState<BoundaryCropInsets>(DEFAULT_CROP_INSETS);
  const [showCropControls, setShowCropControls] = useState(false);

  const [name, setName] = useState('External Shirt');
  const [selectedTypeId, setSelectedTypeId] =
    useState<UpperBodyDropdownOption['id']>('tshirt');
  const [sleeveType, setSleeveType] = useState<SleeveType>('half');

  const [urlInput, setUrlInput] = useState('');
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [imageMeta, setImageMeta] = useState<Omit<
    RemoteImageFetchResult,
    'dataUrl'
  > | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const selectedOption =
    UPPER_BODY_DROPDOWN_OPTIONS.find((opt) => opt.id === selectedTypeId) ??
    UPPER_BODY_DROPDOWN_OPTIONS[0];

  useEffect(() => {
    if (!modalCardRef.current) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const tween = gsap.fromTo(
      modalCardRef.current,
      { opacity: 0, y: 14, scale: 0.96 },
      {
        opacity: 1,
        y: 0,
        scale: 1,
        duration: 0.28,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      }
    );
    return () => {
      tween.kill();
    };
  }, []);

  useEffect(() => {
    if (!rawDataUrl) {
      return;
    }
    let cancelled = false;
    void processDataUrlBackground(rawDataUrl, removeBg, cropInsets)
      .then((res) => {
        if (!cancelled) setProcessedDataUrl(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Failed to process image.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rawDataUrl, removeBg, cropInsets]);

  const loadFromRemoteUrl = useCallback(async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      setError('Please paste an image URL.');
      return;
    }
    setLoadingUrl(true);
    setError(null);
    try {
      const result = await fetchRemoteImage(trimmed);
      setRawDataUrl(result.dataUrl);
      setCropInsets(DEFAULT_CROP_INSETS);
      setImageMeta({
        cachedUrl: result.cachedUrl,
        sourceFormat: result.sourceFormat,
        width: result.width,
        height: result.height,
        cached: result.cached,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not fetch garment image from URL.'
      );
    } finally {
      setLoadingUrl(false);
    }
  }, []);

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    setError(null);
    setLoadingUrl(true);
    try {
      const dataUrl = await resolveDataTransferToDataUrl(e.dataTransfer);
      setRawDataUrl(dataUrl);
      setCropInsets(DEFAULT_CROP_INSETS);
      setImageMeta(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not load dropped garment.'
      );
    } finally {
      setLoadingUrl(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setRawDataUrl(dataUrl);
      setCropInsets(DEFAULT_CROP_INSETS);
      setImageMeta(null);
      const base = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
      if (base.trim()) {
        setName(base.charAt(0).toUpperCase() + base.slice(1));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid image file.');
    }
  };

  const handleFetchUrl = async (e: FormEvent) => {
    e.preventDefault();
    await loadFromRemoteUrl(urlInput);
  };

  const handleRemoveImage = () => {
    setRawDataUrl(null);
    setProcessedDataUrl(null);
    setImageMeta(null);
    setCropInsets(DEFAULT_CROP_INSETS);
    setShowCropControls(false);
    setError(null);
  };

  const handlePaste = async (e: ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData.items);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file) {
        e.preventDefault();
        setError(null);
        try {
          const dataUrl = await readFileAsDataUrl(file);
          setRawDataUrl(dataUrl);
          setCropInsets(DEFAULT_CROP_INSETS);
          setImageMeta(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Invalid clipboard image.');
        }
        return;
      }
    }

    // If pasted outside text inputs and clipboard contains a URL, load it directly
    const targetTag = (e.target as HTMLElement | null)?.tagName;
    if (targetTag !== 'INPUT' && targetTag !== 'TEXTAREA') {
      const pastedText = e.clipboardData.getData('text/plain')?.trim();
      if (pastedText && /^(https?:\/\/|data:image\/)/i.test(pastedText)) {
        e.preventDefault();
        setUrlInput(pastedText);
        await loadFromRemoteUrl(pastedText);
      }
    }
  };

  const handleLaunchTryOn = () => {
    if (!effectiveProcessedUrl) return;
    const product = buildDroppedTryOnProduct({
      name,
      category: selectedOption.baseCategory,
      categoryLabel: selectedOption.label,
      sleeveType,
      processedDataUrl: effectiveProcessedUrl,
    });
    onApplyDroppedGarment(product);
  };

  const hasCustomCrop =
    cropInsets.top > 0 ||
    cropInsets.bottom > 0 ||
    cropInsets.left > 0 ||
    cropInsets.right > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-2 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Drag and Drop External Shirt"
      onPaste={handlePaste}
    >
      <div
        ref={modalCardRef}
        className="max-h-[95dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#14161b] text-[#C6B69B]">
              <Upload className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-950">
                Drag &amp; Drop External Shirt
              </h2>
              <p className="text-[11px] text-slate-500">
                Drop a file, drag an image from Google Images / websites, or paste URL
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Drag and Drop Modal"
            className="cursor-pointer rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Drop & Preview Area */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            className={`relative flex min-h-44 flex-col items-center justify-center rounded-2xl border-2 border-dashed p-4 text-center transition ${
              isDragOver
                ? 'border-teal-600 bg-teal-50'
                : 'border-slate-300 bg-slate-50'
            }`}
          >
            {loadingUrl && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center rounded-2xl bg-white/85 backdrop-blur-xs">
                <Loader2 className="h-7 w-7 animate-spin text-slate-900" />
                <p className="mt-2 text-xs font-semibold text-slate-800">
                  Fetching &amp; validating image...
                </p>
              </div>
            )}

            {effectiveProcessedUrl ? (
              <div className="flex w-full flex-col items-center">
                <img
                  src={effectiveProcessedUrl}
                  alt="Dropped shirt preview"
                  className="h-36 w-36 object-contain drop-shadow-sm"
                />
                {imageMeta?.width && imageMeta?.height && (
                  <p className="mt-1 text-[10px] font-medium text-slate-500">
                    {imageMeta.sourceFormat?.toUpperCase() || 'IMAGE'} &middot;{' '}
                    {imageMeta.width}&times;{imageMeta.height}px
                    {imageMeta.cached ? ' · Cached' : ''}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center justify-center gap-3 text-xs">
                  <label className="inline-flex cursor-pointer items-center gap-1 font-medium text-teal-700 hover:underline">
                    <ImagePlus className="h-3.5 w-3.5" />
                    Replace image
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleRemoveImage}
                    className="inline-flex cursor-pointer items-center gap-1 font-medium text-rose-600 hover:underline"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove image
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCropControls((s) => !s)}
                    className={`inline-flex cursor-pointer items-center gap-1 font-medium ${
                      showCropControls || hasCustomCrop
                        ? 'text-slate-950 underline'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Crop className="h-3.5 w-3.5" />
                    Adjust boundaries
                  </button>
                </div>
              </div>
            ) : (
              <>
                <ImagePlus className="h-8 w-8 text-slate-400" />
                <p className="mt-2 text-xs font-semibold text-slate-800">
                  Drop shirt image from computer or another browser tab
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  You can also press Ctrl+V to paste an image or image URL
                </p>
                <label className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-slate-950 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700">
                  Browse File
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
              </>
            )}
          </div>

          {/* Optional Manual Clothing Boundary Controls */}
          {effectiveProcessedUrl && showCropControls && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-700">
                  Manual Garment Boundary Trim (%)
                </span>
                <button
                  type="button"
                  onClick={() => setCropInsets(DEFAULT_CROP_INSETS)}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-950"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[11px] text-slate-600">
                {(['top', 'bottom', 'left', 'right'] as const).map((edge) => (
                  <label key={edge} className="flex items-center justify-between gap-2 capitalize">
                    <span className="w-12">{edge}</span>
                    <input
                      type="range"
                      min={0}
                      max={30}
                      step={1}
                      value={Math.round(cropInsets[edge] * 100)}
                      onChange={(e) => {
                        const pct = Number(e.target.value) / 100;
                        setCropInsets((prev) => ({ ...prev, [edge]: pct }));
                      }}
                      className="h-1.5 flex-1 accent-slate-900"
                    />
                    <span className="w-7 text-right tabular-nums">
                      {Math.round(cropInsets[edge] * 100)}%
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Paste Image URL from Google Images / websites */}
          <form onSubmit={handleFetchUrl} className="space-y-1.5">
            <label
              htmlFor="external-image-url"
              className="block text-xs font-semibold text-slate-700"
            >
              Paste Image URL
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Link2 className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  id="external-image-url"
                  name="external-image-url"
                  type="text"
                  inputMode="url"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Paste Google Images link or any shirt image URL..."
                  className="w-full rounded-xl border border-slate-300 py-2 pr-3 pl-8 text-xs text-slate-900 placeholder-slate-400 focus:border-slate-950 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={loadingUrl || !urlInput.trim()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-950 bg-slate-950 px-3.5 py-2 text-xs font-bold whitespace-nowrap text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {loadingUrl ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading...
                  </>
                ) : (
                  'Load Image'
                )}
              </button>
            </div>
          </form>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              {error}
            </div>
          )}

          {/* Upper-body options */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label
              htmlFor="external-garment-label"
              className="block text-xs font-medium text-slate-700"
            >
              Label
              <input
                id="external-garment-label"
                name="external-garment-label"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
              />
            </label>

            <label
              htmlFor="external-garment-type"
              className="block text-xs font-medium text-slate-700"
            >
              Upper-Body Type
              <select
                id="external-garment-type"
                name="external-garment-type"
                value={selectedTypeId}
                onChange={(e) => {
                  const nextId = e.target.value as UpperBodyDropdownOption['id'];
                  setSelectedTypeId(nextId);
                  const found = UPPER_BODY_DROPDOWN_OPTIONS.find(
                    (o) => o.id === nextId
                  );
                  if (found) {
                    setSleeveType(found.defaultSleeve);
                  }
                }}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
              >
                {UPPER_BODY_DROPDOWN_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setSleeveType('half')}
                className={`cursor-pointer rounded-lg px-3 py-1 transition ${
                  sleeveType === 'half'
                    ? 'bg-slate-950 text-white'
                    : 'text-slate-600'
                }`}
              >
                Half Sleeve
              </button>
              <button
                type="button"
                onClick={() => setSleeveType('full')}
                className={`cursor-pointer rounded-lg px-3 py-1 transition ${
                  sleeveType === 'full'
                    ? 'bg-slate-950 text-white'
                    : 'text-slate-600'
                }`}
              >
                Full Sleeve
              </button>
            </div>

            <label
              htmlFor="external-remove-bg"
              className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-700"
            >
              <input
                id="external-remove-bg"
                name="external-remove-bg"
                type="checkbox"
                checked={removeBg}
                onChange={(e) => setRemoveBg(e.target.checked)}
                className="accent-teal-600"
              />
              <Sparkles className="h-3.5 w-3.5 text-teal-600" />
              Remove white background
            </label>
          </div>

          <button
            type="button"
            disabled={!effectiveProcessedUrl || loadingUrl}
            onClick={handleLaunchTryOn}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-xs font-bold tracking-wider text-white uppercase transition hover:bg-teal-700 disabled:opacity-40"
          >
            <Camera className="h-4 w-4 text-[#C6B69B]" />
            Try On Dropped Shirt in 3D AR
          </button>
        </div>
      </div>
    </div>
  );
}
