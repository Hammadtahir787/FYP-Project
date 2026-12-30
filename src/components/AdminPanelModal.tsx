import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent } from 'react';
import {
  Check,
  Edit3,
  ImagePlus,
  Lock,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  processDataUrlBackground,
  readFileAsDataUrl,
} from '../ar/externalGarment';
import { DEFAULT_CATALOG_SIZES } from '../data/products';
import type {
  ColorOption,
  GarmentType,
  Product,
  SleeveType,
} from '../types/product';
import { GarmentPreview } from './GarmentPreview';

interface AdminPanelModalProps {
  products: Product[];
  onCatalogUpdated: (nextProducts: Product[]) => void;
  onClose: () => void;
}

const DEFAULT_EXTRA_SWATCHES: ColorOption[] = [
  { name: 'Midnight Black', hex: '#18181B' },
  { name: 'Crisp White', hex: '#F8FAFC' },
  { name: 'Ocean Navy', hex: '#1E3A5F' },
  { name: 'Olive Moss', hex: '#4B5E40' },
];

export function AdminPanelModal({
  products,
  onCatalogUpdated,
  onClose,
}: AdminPanelModalProps) {
  const [unlocked, setUnlocked] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [verifyingAuth, setVerifyingAuth] = useState(false);

  // Form state (create or edit)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<GarmentType>('tshirt');
  const [sleeveType, setSleeveType] = useState<SleeveType>('half');
  const [price, setPrice] = useState('2990');
  const [fabric, setFabric] = useState('100% Cotton');
  const [fit, setFit] = useState('Regular Fit');
  const [sizes, setSizes] = useState<string[]>([...DEFAULT_CATALOG_SIZES]);
  const [preserveOriginalColor, setPreserveOriginalColor] = useState(true);
  const [rawUploadUrl, setRawUploadUrl] = useState<string | null>(null);
  const [processedUploadUrl, setProcessedUploadUrl] = useState<string | null>(
    null
  );
  const effectiveProcessedUploadUrl = rawUploadUrl ? processedUploadUrl : null;
  const [removeWhiteBg, setRemoveWhiteBg] = useState(true);
  const [existingImageUrl, setExistingImageUrl] = useState<string | undefined>(
    undefined
  );

  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const resetForm = useCallback(() => {
    setEditingId(null);
    setName('');
    setCategory('tshirt');
    setSleeveType('half');
    setPrice('2990');
    setFabric('100% Cotton');
    setFit('Regular Fit');
    setSizes([...DEFAULT_CATALOG_SIZES]);
    setPreserveOriginalColor(true);
    setRawUploadUrl(null);
    setProcessedUploadUrl(null);
    setRemoveWhiteBg(true);
    setExistingImageUrl(undefined);
    setFormError(null);
  }, []);

  useEffect(() => {
    if (!rawUploadUrl) {
      return;
    }
    let cancelled = false;
    void processDataUrlBackground(rawUploadUrl, removeWhiteBg)
      .then((processed) => {
        if (!cancelled) setProcessedUploadUrl(processed);
      })
      .catch((err) => {
        if (!cancelled) {
          setFormError(
            err instanceof Error ? err.message : 'Could not process image.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rawUploadUrl, removeWhiteBg]);

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setVerifyingAuth(true);
    setAuthError(null);
    try {
      const resp = await fetch('/api/admin/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setAuthError(
          `Admin auth endpoint returned HTTP ${resp.status} instead of JSON.`
        );
        return;
      }
      const data = (await resp.json()) as { ok: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setAuthError(data.error || 'Incorrect passcode.');
        return;
      }
      setUnlocked(true);
      setPasscode('');
    } catch {
      setAuthError('Could not verify passcode with Vite catalog server.');
    } finally {
      setVerifyingAuth(false);
    }
  };

  const handleStartEdit = (item: Product) => {
    setEditingId(item.id);
    setName(item.name);
    setCategory(item.category);
    setSleeveType(item.sleeve_type);
    setPrice(String(item.price));
    setFabric(item.fabric);
    setFit(item.fit);
    setSizes(
      item.sizes.length > 0 ? [...item.sizes] : [...DEFAULT_CATALOG_SIZES]
    );
    setPreserveOriginalColor(Boolean(item.preserveOriginalColor));
    setRawUploadUrl(null);
    setProcessedUploadUrl(null);
    setExistingImageUrl(item.imageUrl);
    setFormError(null);
    setStatusMsg(null);
  };

  const handleCategoryChange = (nextCat: GarmentType) => {
    setCategory(nextCat);
    setSleeveType(nextCat === 'tshirt' || nextCat === 'polo' ? 'half' : 'full');
  };

  const handleToggleSize = (size: string) => {
    setSizes((prev) =>
      prev.includes(size)
        ? prev.length > 1
          ? prev.filter((s) => s !== size)
          : prev
        : [...prev, size]
    );
  };

  const handleFileSelected = async (file: File) => {
    setFormError(null);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setRawUploadUrl(dataUrl);
      if (!name.trim()) {
        const base = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
        setName(base.charAt(0).toUpperCase() + base.slice(1));
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to load image file.'
      );
    }
  };

  const handleInputFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void handleFileSelected(file);
  };

  const handleDropFile = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = Array.from(e.dataTransfer.files).find((f) =>
      f.type.startsWith('image/')
    );
    if (file) void handleFileSelected(file);
  };

  const handleSaveGarment = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Please enter a garment name.');
      return;
    }

    setSaving(true);
    setFormError(null);
    setStatusMsg(null);

    const colors: ColorOption[] = preserveOriginalColor
      ? [{ name: 'Original Print', hex: 'original' }]
      : DEFAULT_EXTRA_SWATCHES;

    const payload = {
      name: name.trim(),
      category,
      sleeve_type: sleeveType,
      price: Number(price) || 2990,
      fabric: fabric.trim() || 'Cotton Blend',
      fit: fit.trim() || 'Regular Fit',
      sizes,
      colors,
      preserveOriginalColor,
      imageDataUrl: effectiveProcessedUploadUrl || undefined,
    };

    try {
      const endpoint = editingId
        ? `/api/catalog/${encodeURIComponent(editingId)}`
        : '/api/catalog';
      const method = editingId ? 'PUT' : 'POST';
      const resp = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const resData = (await resp.json()) as {
        ok: boolean;
        products?: Product[];
        error?: string;
      };
      if (!resp.ok || !resData.ok || !resData.products) {
        throw new Error(resData.error || 'Failed to save garment.');
      }
      onCatalogUpdated(resData.products);
      setStatusMsg(
        editingId
          ? `Updated "${payload.name}" in catalog.`
          : `Added "${payload.name}" to catalog.`
      );
      resetForm();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to save garment.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteGarment = async (item: Product) => {
    if (products.length <= 1) {
      setFormError('Keep at least 1 garment in the catalog.');
      return;
    }
    setDeletingId(item.id);
    setFormError(null);
    setStatusMsg(null);
    try {
      const resp = await fetch(`/api/catalog/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
      });
      const resData = (await resp.json()) as {
        ok: boolean;
        products?: Product[];
        error?: string;
      };
      if (!resp.ok || !resData.ok || !resData.products) {
        throw new Error(resData.error || 'Failed to delete garment.');
      }
      onCatalogUpdated(resData.products);
      if (editingId === item.id) {
        resetForm();
      }
      setStatusMsg(`Deleted "${item.name}" from catalog.`);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to delete garment.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-2 backdrop-blur-xs sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Admin Catalog Panel"
    >
      <div className="flex max-h-[95dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#14161b] text-[#C6B69B]">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-950 sm:text-base">
                Admin Panel · Upper-Body Garment Catalog
              </h2>
              <p className="text-xs text-slate-500">
                Add, edit, or delete upper-body shirts saved to local disk (FYP-1)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {unlocked && (
              <button
                type="button"
                onClick={() => setUnlocked(false)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Lock className="h-3.5 w-3.5" />
                Lock Admin
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Panel"
              className="cursor-pointer rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Passcode Gate OR Management Workspace */}
        {!unlocked ? (
          <form
            onSubmit={handleUnlock}
            className="mx-auto flex w-full max-w-sm flex-col items-center px-6 py-12 text-center"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#14161b] text-[#C6B69B]">
              <Lock className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-base font-bold text-slate-950">
              Admin Passcode Required
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Enter the admin passcode to add, edit, or remove catalog garments.
              Default demo passcode: <code className="font-bold">admin123</code>
            </p>

            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter admin passcode"
              autoFocus
              className="mt-4 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-950 focus:outline-none"
            />
            {authError && (
              <p className="mt-2 text-xs font-medium text-rose-600">
                {authError}
              </p>
            )}

            <button
              type="submit"
              disabled={verifyingAuth || !passcode.trim()}
              className="mt-4 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-700 disabled:opacity-50"
            >
              <Unlock className="h-4 w-4 text-[#C6B69B]" />
              {verifyingAuth ? 'Verifying...' : 'Unlock Admin Panel'}
            </button>
          </form>
        ) : (
          <div className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12">
            {/* Left: Existing Catalog Items */}
            <div className="border-b border-slate-200 bg-slate-50 p-4 lg:col-span-5 lg:border-r lg:border-b-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Catalog Items ({products.length})
                </span>
                <button
                  type="button"
                  onClick={resetForm}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-slate-950 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-700"
                >
                  <Plus className="h-3 w-3" />
                  New Shirt
                </button>
              </div>

              <div className="mt-3 space-y-2">
                {products.map((item) => {
                  const firstColor = item.colors[0]?.hex ?? '#18181B';
                  const isEditing = editingId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 transition ${
                        isEditing
                          ? 'border-teal-600 bg-white ring-2 ring-teal-600/20'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <GarmentPreview
                          type={item.category}
                          colorHex={firstColor}
                          imageUrl={item.imageUrl}
                          preserveOriginalColor={item.preserveOriginalColor}
                          className="h-12 w-12 shrink-0 rounded-lg bg-slate-100 p-1"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-slate-900">
                            {item.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {item.categoryLabel} ·{' '}
                            {item.sleeve_type === 'half' ? 'Half' : 'Full'} · PKR{' '}
                            {item.price.toLocaleString()}
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-400">
                            Sizes: {item.sizes.join(', ')}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(item)}
                          title="Edit garment"
                          aria-label={`Edit ${item.name}`}
                          className="cursor-pointer rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-950"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteGarment(item)}
                          disabled={deletingId === item.id}
                          title="Delete garment"
                          aria-label={`Delete ${item.name}`}
                          className="cursor-pointer rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Create / Edit Garment Form */}
            <form
              onSubmit={handleSaveGarment}
              className="space-y-4 p-5 lg:col-span-7"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-950">
                  {editingId ? 'Edit Garment' : 'Add New Upper-Body Garment'}
                </h3>
                <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
                  Upper-Body Only (FYP-1)
                </span>
              </div>

              {statusMsg && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
                  <Check className="h-4 w-4 text-emerald-600" />
                  {statusMsg}
                </div>
              )}

              {formError && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                  {formError}
                </div>
              )}

              {/* Image Upload / Drop Box */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <label
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={handleDropFile}
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-4 text-center transition sm:col-span-7 ${
                    isDraggingFile
                      ? 'border-teal-600 bg-teal-50'
                      : 'border-slate-300 bg-slate-50 hover:border-slate-400'
                  }`}
                >
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleInputFileChange}
                    className="hidden"
                  />
                  <ImagePlus className="h-6 w-6 text-slate-500" />
                  <span className="mt-1.5 text-xs font-semibold text-slate-800">
                    Click or drag shirt photo here
                  </span>
                  <span className="mt-0.5 text-[11px] text-slate-500">
                    PNG, JPG, or WebP (optional for built-in templates)
                  </span>
                </label>

                <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-100 p-2 sm:col-span-5">
                  {effectiveProcessedUploadUrl || existingImageUrl ? (
                    <img
                      src={effectiveProcessedUploadUrl || existingImageUrl}
                      alt="Garment preview"
                      className="h-24 w-24 object-contain"
                    />
                  ) : (
                    <GarmentPreview
                      type={category}
                      colorHex="#18181B"
                      className="h-24 w-24"
                    />
                  )}
                  {rawUploadUrl && (
                    <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={removeWhiteBg}
                        onChange={(e) => setRemoveWhiteBg(e.target.checked)}
                        className="accent-teal-600"
                      />
                      Auto remove white BG
                    </label>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-xs font-medium text-slate-700">
                  Garment Name
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Graphic Streetwear Tee"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-slate-950 focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Price (PKR)
                  <input
                    type="number"
                    min={0}
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-slate-950 focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Upper-Body Category
                  <select
                    value={category}
                    onChange={(e) =>
                      handleCategoryChange(e.target.value as GarmentType)
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-950 focus:outline-none"
                  >
                    <option value="tshirt">T-Shirt (Upper Body)</option>
                    <option value="shirt">Shirt (Upper Body)</option>
                    <option value="polo">Polo Shirt (Upper Body)</option>
                    <option value="hoodie">Hoodie (Upper Body)</option>
                    <option value="jacket">Jacket (Upper Body)</option>
                  </select>
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Sleeve Type
                  <select
                    value={sleeveType}
                    onChange={(e) =>
                      setSleeveType(e.target.value as SleeveType)
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-950 focus:outline-none"
                  >
                    <option value="half">Half Sleeve (72% Upper Arm)</option>
                    <option value="full">Full Sleeve (Wrist Articulated)</option>
                  </select>
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Fabric
                  <input
                    type="text"
                    value={fabric}
                    onChange={(e) => setFabric(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-slate-950 focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Fit Label
                  <input
                    type="text"
                    value={fit}
                    onChange={(e) => setFit(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-slate-950 focus:outline-none"
                  />
                </label>
              </div>

              {/* Available Sizes */}
              <div>
                <span className="text-xs font-medium text-slate-700">
                  Listed Sizes
                </span>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {DEFAULT_CATALOG_SIZES.map((sz) => {
                    const active = sizes.includes(sz);
                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => handleToggleSize(sz)}
                        className={`cursor-pointer rounded-lg border px-3 py-1 text-xs font-bold transition ${
                          active
                            ? 'border-slate-950 bg-slate-950 text-white'
                            : 'border-slate-300 bg-white text-slate-600'
                        }`}
                      >
                        {sz}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Color Preservation Toggle */}
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={preserveOriginalColor}
                  onChange={(e) => setPreserveOriginalColor(e.target.checked)}
                  className="accent-teal-600"
                />
                <span>
                  <strong className="text-slate-900">
                    Preserve original uploaded photo colors/print
                  </strong>{' '}
                  (recommended for graphic/multi-color shirts)
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                {editingId && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="cursor-pointer rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel Edit
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-slate-950 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-teal-700 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#C6B69B]" />
                  {saving
                    ? 'Saving...'
                    : editingId
                      ? 'Save Changes'
                      : 'Add to Catalog'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
