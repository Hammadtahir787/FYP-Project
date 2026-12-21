import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  RotateCcw,
  Search,
  ShoppingBag,
  Sparkles,
  X,
} from 'lucide-react';
import {
  Storefront3DScene,
  type StorefrontViewMode,
} from '../ar/storefront3dScene';
import type { CategoryFilter, ColorOption, Product } from '../types/product';

interface BagItem {
  productId: string;
  name: string;
  colorName: string;
  colorHex: string;
  size: string;
  price: number;
}

interface Storefront3DStageProps {
  products: Product[];
  allProductsCount: number;
  activeCategory: CategoryFilter;
  searchQuery: string;
  selectedColors: Record<string, ColorOption>;
  selectedSizes: Record<string, string>;
  onChangeCategory: (category: CategoryFilter) => void;
  onChangeSearchQuery: (query: string) => void;
  onSelectColor: (productId: string, color: ColorOption) => void;
  onSelectSize: (productId: string, size: string) => void;
  onApplyTryOn: (productId: string) => void;
}

const CATEGORIES: { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'tshirt', label: 'T-Shirts' },
  { id: 'hoodie', label: 'Hoodies' },
  { id: 'polo', label: 'Polos' },
  { id: 'jacket', label: 'Jackets' },
];

export function Storefront3DStage({
  products,
  allProductsCount,
  activeCategory,
  searchQuery,
  selectedColors,
  selectedSizes,
  onChangeCategory,
  onChangeSearchQuery,
  onSelectColor,
  onSelectSize,
  onApplyTryOn,
}: Storefront3DStageProps) {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<Storefront3DScene | null>(null);

  const [mode, setMode] = useState<StorefrontViewMode>('rail');
  const [activeIndex, setActiveIndex] = useState(0);
  const [showSearch, setShowSearch] = useState(false);
  const [bag, setBag] = useState<BagItem[]>([]);
  const [justAddedKey, setJustAddedKey] = useState<string | null>(null);
  const [showBagDrawer, setShowBagDrawer] = useState(false);

  const safeIndex =
    products.length > 0 ? Math.min(activeIndex, products.length - 1) : 0;
  const activeProduct = products[safeIndex] ?? null;
  const activeColor = activeProduct
    ? (selectedColors[activeProduct.id] ?? activeProduct.colors[0])
    : null;
  const activeSize = activeProduct
    ? (selectedSizes[activeProduct.id] ?? 'M')
    : 'M';

  // Mount Three.js 3D Storefront Scene once
  useEffect(() => {
    const host = stageHostRef.current;
    if (!host) return;

    const scene = new Storefront3DScene(host, products, selectedColors, {
      onSelectIndex: (idx) => {
        setActiveIndex(idx);
      },
      onInspectIndex: (idx) => {
        setActiveIndex(idx);
        setMode('inspector');
      },
    });
    sceneRef.current = scene;

    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
    // Initial mount creates the WebGL context; subsequent updates sync via methods below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync filtered products & colors to Three.js scene
  useEffect(() => {
    sceneRef.current?.setProducts(products, selectedColors);
  }, [products, selectedColors]);

  useEffect(() => {
    sceneRef.current?.setActiveIndex(safeIndex);
  }, [safeIndex]);

  useEffect(() => {
    sceneRef.current?.setMode(mode);
  }, [mode]);

  // Keyboard navigation in 3D rail / inspector
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if (e.key === 'ArrowRight') {
        setActiveIndex((i) => Math.min(products.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Escape' && mode === 'inspector') {
        setMode('rail');
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [mode, products.length]);

  const handleSelectColorAndSync = (productId: string, color: ColorOption) => {
    onSelectColor(productId, color);
    sceneRef.current?.updateGarmentColor(productId, color.hex);
  };

  const handleAddToBag = () => {
    if (!activeProduct || !activeColor) return;
    const key = `${activeProduct.id}:${activeColor.hex}:${activeSize}`;
    setBag((prev) => [
      ...prev,
      {
        productId: activeProduct.id,
        name: activeProduct.name,
        colorName: activeColor.name,
        colorHex: activeColor.hex,
        size: activeSize,
        price: activeProduct.price,
      },
    ]);
    setJustAddedKey(key);
    window.setTimeout(() => {
      setJustAddedKey((curr) => (curr === key ? null : curr));
    }, 1500);
  };

  const currentBagKey =
    activeProduct && activeColor
      ? `${activeProduct.id}:${activeColor.hex}:${activeSize}`
      : '';
  const isJustAdded = justAddedKey === currentBagKey && currentBagKey !== '';

  const tickerText =
    'COLLECTION 01  •  3D GARMENT RAIL  •  SMART TAILOR AR TRY-ON  •  DRAG TO ROTATE 360°  •  LIVE POSTURE & SIZE FIT  •  ';

  return (
    <div className="relative flex h-screen w-full flex-col overflow-hidden bg-gradient-to-b from-[#f3f5f8] via-[#ebeff4] to-[#dfe5ee] text-slate-950 select-none">
      {/* Subtle architectural floor horizon gradient */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-8 h-[34%] bg-gradient-to-t from-slate-300/45 via-slate-200/20 to-transparent"
      />

      {/* Top Editorial Navigation Bar */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-3 px-4 pt-3.5 pb-2 sm:px-7">
        {/* Left: Back to Rail OR Collection + Category Filter */}
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          {mode === 'inspector' ? (
            <button
              type="button"
              onClick={() => setMode('rail')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white/85 px-3.5 py-1.5 font-mono text-xs font-semibold tracking-wider text-slate-900 shadow-xs ring-1 ring-slate-900/15 backdrop-blur-md transition hover:bg-slate-950 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              BACK TO RAIL
            </button>
          ) : (
            <>
              <span className="font-mono text-[11px] font-bold tracking-[0.18em] text-slate-700 uppercase">
                COLLECTION 01
              </span>
              <div className="hidden items-center gap-1 rounded-full bg-white/75 p-1 ring-1 ring-slate-900/10 backdrop-blur-md md:flex">
                {CATEGORIES.map((cat) => {
                  const selected = activeCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        onChangeCategory(cat.id);
                        setActiveIndex(0);
                      }}
                      className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                        selected
                          ? 'bg-slate-950 text-white'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setShowSearch((v) => !v)}
                aria-label="Search garments"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/80 text-slate-700 ring-1 ring-slate-900/10 backdrop-blur-md transition hover:bg-white hover:text-slate-950"
              >
                <Search className="h-3.5 w-3.5" />
              </button>

              {showSearch && (
                <div className="relative">
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => {
                      onChangeSearchQuery(e.target.value);
                      setActiveIndex(0);
                    }}
                    placeholder="Filter pieces..."
                    className="w-40 rounded-full border border-slate-300 bg-white/95 px-3 py-1 text-xs text-slate-900 placeholder-slate-400 focus:border-slate-950 focus:outline-none"
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Center: Tilted Acid-Lime Brand Badge (OVERT-inspired streetwear mark) */}
        <div className="pointer-events-none hidden sm:block">
          <div className="-rotate-6 rounded-[50%] border-2 border-slate-950 bg-[#C8F904] px-5 py-1 shadow-sm">
            <span className="font-sans text-lg font-black tracking-tight text-slate-950 italic">
              VTON
            </span>
          </div>
        </div>

        {/* Right: Bag Counter + Direct AR Studio Launch */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowBagDrawer((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-950/80 bg-white/85 px-3.5 py-1.5 font-mono text-[11px] font-bold tracking-wider text-slate-950 backdrop-blur-md transition hover:bg-white"
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              BAG ({bag.length})
            </button>

            {showBagDrawer && (
              <div className="absolute top-11 right-0 z-40 w-72 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="font-mono text-xs font-bold tracking-wider uppercase">
                    Shopping Bag ({bag.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowBagDrawer(false)}
                    className="cursor-pointer rounded p-1 text-slate-400 hover:text-slate-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {bag.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-500">
                    Your bag is empty. Inspect a 3D piece to add it.
                  </p>
                ) : (
                  <div className="mt-2 max-h-56 space-y-2 overflow-y-auto">
                    {bag.map((item, idx) => (
                      <div
                        key={`${item.productId}-${idx}`}
                        className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-slate-300"
                            style={{ backgroundColor: item.colorHex }}
                          />
                          <div>
                            <div className="font-semibold text-slate-900">
                              {item.name}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {item.colorName} · Size {item.size}
                            </div>
                          </div>
                        </div>
                        <span className="font-semibold text-slate-900">
                          {item.price.toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              if (activeProduct) onApplyTryOn(activeProduct.id);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-slate-950 px-4 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-teal-700"
          >
            <Camera className="h-3.5 w-3.5 text-[#C8F904]" />
            <span>Try-On AR</span>
          </button>
        </div>
      </header>

      {/* Main Interactive 3D Stage */}
      <main className="relative flex-1 overflow-hidden">
        {/* 3D WebGL Garment Rail Canvas */}
        <div
          ref={stageHostRef}
          className="absolute inset-0 cursor-grab active:cursor-grabbing"
          aria-label="Interactive 3D Garment Showcase"
        />

        {/* Empty filter state */}
        {products.length === 0 && (
          <div className="relative z-10 flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="rounded-2xl border border-slate-200 bg-white/90 p-6 shadow-xl backdrop-blur-md">
              <p className="text-sm font-bold text-slate-900">
                No pieces match &ldquo;{searchQuery}&rdquo;
              </p>
              <button
                type="button"
                onClick={() => {
                  onChangeSearchQuery('');
                  onChangeCategory('all');
                }}
                className="mt-3 cursor-pointer rounded-full bg-slate-950 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Show All {allProductsCount} Pieces
              </button>
            </div>
          </div>
        )}

        {/* RAIL VIEW HUD (Bottom-centered title + VIEW THE PIECE) */}
        {mode === 'rail' && activeProduct && (
          <>
            {/* Left / Right Rail Navigation Buttons */}
            <button
              type="button"
              onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
              disabled={safeIndex === 0}
              aria-label="Previous garment"
              className="absolute top-1/2 left-4 z-10 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/85 text-slate-900 shadow-md ring-1 ring-slate-900/10 backdrop-blur-md transition hover:bg-slate-950 hover:text-white disabled:cursor-not-allowed disabled:opacity-30 sm:left-7"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() =>
                setActiveIndex((i) => Math.min(products.length - 1, i + 1))
              }
              disabled={safeIndex >= products.length - 1}
              aria-label="Next garment"
              className="absolute top-1/2 right-4 z-10 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/85 text-slate-900 shadow-md ring-1 ring-slate-900/10 backdrop-blur-md transition hover:bg-slate-950 hover:text-white disabled:cursor-not-allowed disabled:opacity-30 sm:right-7"
            >
              <ArrowRight className="h-4 w-4" />
            </button>

            {/* Bottom-center Garment Caption & CTA */}
            <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex flex-col items-center px-4 text-center">
              <div className="pointer-events-auto flex flex-col items-center rounded-2xl bg-white/75 px-6 py-3.5 shadow-lg ring-1 ring-slate-900/10 backdrop-blur-md">
                <div className="flex items-center gap-2 font-mono text-[10px] font-bold tracking-[0.18em] text-slate-500 uppercase">
                  <span>{activeProduct.categoryLabel}</span>
                  <span>·</span>
                  <span>
                    {activeProduct.sleeve_type === 'half'
                      ? 'Half Sleeve'
                      : 'Full Sleeve'}
                  </span>
                  <span>·</span>
                  <span>
                    0{safeIndex + 1} / 0{products.length}
                  </span>
                </div>

                <h1 className="mt-1 text-lg font-extrabold tracking-tight text-slate-950 sm:text-2xl">
                  {activeProduct.name}
                </h1>
                <p className="mt-0.5 font-mono text-xs font-medium text-slate-600">
                  PKR {activeProduct.price.toLocaleString()} ·{' '}
                  {activeProduct.fabric}
                </p>

                <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMode('inspector')}
                    className="cursor-pointer border border-slate-950 bg-white px-5 py-2 font-mono text-[11px] font-bold tracking-widest text-slate-950 uppercase transition hover:bg-slate-950 hover:text-white"
                  >
                    VIEW THE PIECE
                  </button>
                  <button
                    type="button"
                    onClick={() => onApplyTryOn(activeProduct.id)}
                    className="inline-flex cursor-pointer items-center gap-1.5 border border-slate-950 bg-[#C8F904] px-5 py-2 font-mono text-[11px] font-bold tracking-widest text-slate-950 uppercase transition hover:bg-lime-300"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    TRY ON IN AR
                  </button>
                </div>
              </div>

              <span className="mt-2 font-mono text-[10px] tracking-wider text-slate-500">
                DRAG OR SCROLL RAIL · CLICK GARMENT TO INSPECT IN 3D
              </span>
            </div>
          </>
        )}

        {/* INSPECTOR VIEW HUD (Right-side floating garment configurator) */}
        {mode === 'inspector' && activeProduct && activeColor && (
          <>
            <div className="pointer-events-none absolute bottom-4 left-4 z-10 hidden items-center gap-2 rounded-full bg-white/80 px-3.5 py-1.5 font-mono text-[11px] font-medium text-slate-700 ring-1 ring-slate-900/10 backdrop-blur-md sm:inline-flex">
              <Sparkles className="h-3.5 w-3.5 text-teal-600" />
              Drag garment to rotate 360°
              <button
                type="button"
                onClick={() => sceneRef.current?.resetInspectorRotation()}
                className="pointer-events-auto ml-1 inline-flex cursor-pointer items-center gap-1 rounded-full bg-slate-900/10 px-2 py-0.5 text-[10px] font-bold text-slate-900 hover:bg-slate-900/20"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                Reset
              </button>
            </div>

            <aside className="absolute right-4 bottom-4 left-4 z-10 mx-auto max-w-sm rounded-2xl border border-slate-900/10 bg-white/88 p-5 shadow-2xl backdrop-blur-lg sm:top-1/2 sm:right-7 sm:bottom-auto sm:left-auto sm:w-88 sm:-translate-y-1/2">
              <div className="flex items-center justify-between font-mono text-[10px] font-bold tracking-[0.16em] text-slate-500 uppercase">
                <span>
                  {activeProduct.categoryLabel} ·{' '}
                  {activeProduct.sleeve_type === 'half'
                    ? 'Half Sleeve'
                    : 'Full Sleeve'}
                </span>
                <span>PKR {activeProduct.price.toLocaleString()}</span>
              </div>

              <h2 className="mt-1.5 text-2xl font-extrabold tracking-tight text-slate-950">
                {activeProduct.name}
              </h2>
              <p className="mt-0.5 text-xs font-medium text-slate-600">
                {activeColor.name} · {activeProduct.fabric}
              </p>

              {/* Color Swatches */}
              <div className="mt-4">
                <div className="flex items-center justify-between font-mono text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                  <span>Colorway</span>
                  <span className="text-slate-900">{activeColor.name}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {activeProduct.colors.map((color) => {
                    const isSelected = color.hex === activeColor.hex;
                    return (
                      <button
                        key={color.name}
                        type="button"
                        title={color.name}
                        aria-label={`Select color ${color.name}`}
                        onClick={() =>
                          handleSelectColorAndSync(activeProduct.id, color)
                        }
                        className={`h-7 w-7 cursor-pointer rounded-full border border-slate-300 transition ${
                          isSelected
                            ? 'scale-110 ring-2 ring-slate-950 ring-offset-2'
                            : 'hover:scale-105'
                        }`}
                        style={{ backgroundColor: color.hex }}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Size Selector */}
              <div className="mt-4">
                <span className="font-mono text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                  Select Size
                </span>
                <div className="mt-2 grid grid-cols-4 gap-2">
                  {activeProduct.sizes.map((size) => {
                    const isSelected = size === activeSize;
                    return (
                      <button
                        key={size}
                        type="button"
                        onClick={() => onSelectSize(activeProduct.id, size)}
                        className={`cursor-pointer border py-2 font-mono text-xs font-bold transition ${
                          isSelected
                            ? 'border-slate-950 bg-slate-950 text-white'
                            : 'border-slate-300 bg-white text-slate-800 hover:border-slate-950'
                        }`}
                      >
                        {size}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Action CTAs */}
              <div className="mt-5 space-y-2">
                <button
                  type="button"
                  onClick={() => onApplyTryOn(activeProduct.id)}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 border border-slate-950 bg-slate-950 px-4 py-3 font-mono text-xs font-bold tracking-widest text-white uppercase transition hover:bg-teal-700 hover:border-teal-700"
                >
                  <Camera className="h-4 w-4 text-[#C8F904]" />
                  APPLY / TRY ON IN AR
                </button>

                <button
                  type="button"
                  onClick={handleAddToBag}
                  className={`inline-flex w-full cursor-pointer items-center justify-center gap-2 border px-4 py-2.5 font-mono text-xs font-bold tracking-widest uppercase transition ${
                    isJustAdded
                      ? 'border-slate-950 bg-[#C8F904] text-slate-950'
                      : 'border-slate-950 bg-white text-slate-950 hover:bg-slate-100'
                  }`}
                >
                  {isJustAdded ? (
                    <>
                      <Check className="h-4 w-4" />
                      IN THE BAG
                    </>
                  ) : (
                    <>
                      <ShoppingBag className="h-3.5 w-3.5" />
                      ADD TO BAG
                    </>
                  )}
                </button>
              </div>

              {/* Piece Pager */}
              <div className="mt-4 flex items-center justify-center gap-4 border-t border-slate-200 pt-3 font-mono text-xs font-bold text-slate-700">
                <button
                  type="button"
                  onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                  disabled={safeIndex === 0}
                  aria-label="Previous piece"
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-slate-300 transition hover:border-slate-950 hover:bg-slate-950 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <span>
                  0{safeIndex + 1} / 0{products.length}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setActiveIndex((i) => Math.min(products.length - 1, i + 1))
                  }
                  disabled={safeIndex >= products.length - 1}
                  aria-label="Next piece"
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-slate-300 transition hover:border-slate-950 hover:bg-slate-950 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </aside>
          </>
        )}
      </main>

      {/* Bottom Acid-Lime Streetwear Ticker Strip */}
      <footer className="relative z-20 overflow-hidden border-t border-slate-950 bg-[#C8F904] py-1.5 font-mono text-[11px] font-bold tracking-[0.2em] text-slate-950 uppercase">
        <div className="animate-vton-marquee whitespace-nowrap">
          <span>{tickerText.repeat(4)}</span>
          <span aria-hidden="true">{tickerText.repeat(4)}</span>
        </div>
      </footer>
    </div>
  );
}
