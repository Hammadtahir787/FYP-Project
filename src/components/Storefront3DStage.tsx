import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import gsap from 'gsap';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Camera,
  Check,
  Eye,
  LayoutGrid,
  RotateCcw,
  Search,
  ShoppingBag,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { resolveDataTransferToDataUrl } from '../ar/externalGarment';
import {
  Storefront3DScene,
  type StorefrontViewMode,
} from '../ar/storefront3dScene';
import type { CategoryFilter, ColorOption, Product } from '../types/product';
import { GarmentPreview } from './GarmentPreview';
import { ProductCard } from './ProductCard';

export interface BagItem {
  id: string;
  productId: string;
  name: string;
  colorName: string;
  colorHex: string;
  size: string;
  price: number;
}

export type StorefrontLayout = 'rail' | 'grid';
export type CatalogSortOption =
  | 'featured'
  | 'price-asc'
  | 'price-desc'
  | 'name-asc';

interface Storefront3DStageProps {
  products: Product[];
  allProductsCount: number;
  activeCategory: CategoryFilter;
  searchQuery: string;
  selectedColors: Record<string, ColorOption>;
  selectedSizes: Record<string, string>;
  viewLayout: StorefrontLayout;
  bag: BagItem[];
  onAddToBag: (product: Product, color: ColorOption, size: string) => void;
  onRemoveFromBag: (bagItemId: string) => void;
  onChangeViewLayout: (layout: StorefrontLayout) => void;
  onChangeCategory: (category: CategoryFilter) => void;
  onChangeSearchQuery: (query: string) => void;
  onSelectColor: (productId: string, color: ColorOption) => void;
  onSelectSize: (productId: string, size: string) => void;
  onOpenProductDetail: (productId: string) => void;
  onApplyTryOn: (productId: string) => void;
  onOpenDropModal: (initialRawDataUrl?: string | null) => void;
}

const CATEGORIES: { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'tshirt', label: 'T-Shirts' },
  { id: 'shirt', label: 'Shirts' },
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
  viewLayout,
  bag,
  onAddToBag,
  onRemoveFromBag,
  onChangeViewLayout,
  onChangeCategory,
  onChangeSearchQuery,
  onSelectColor,
  onSelectSize,
  onOpenProductDetail,
  onApplyTryOn,
  onOpenDropModal,
}: Storefront3DStageProps) {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const railHudRef = useRef<HTMLDivElement | null>(null);
  const railCardRef = useRef<HTMLDivElement | null>(null);
  const bagDrawerRef = useRef<HTMLDivElement | null>(null);
  const inspectorAsideRef = useRef<HTMLElement | null>(null);
  const backdropParallaxRef = useRef<HTMLDivElement | null>(null);
  const pointerParallaxRef = useRef({ x: 0, y: 0 });
  const railPanRef = useRef(0);
  const sceneRef = useRef<Storefront3DScene | null>(null);
  const transitionAnimRef = useRef<{ mix: number }>({ mix: 0 });
  const isTransitioningRef = useRef(false);

  const [mode, setMode] = useState<StorefrontViewMode>('rail');
  const [activeIndex, setActiveIndex] = useState(0);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [railCardDismissed, setRailCardDismissed] = useState(false);
  const [inspectorCardDismissed, setInspectorCardDismissed] = useState(false);
  const [prevRailProductId, setPrevRailProductId] = useState<string | null>(
    null
  );
  const [prevMode, setPrevMode] = useState<StorefrontViewMode>('rail');
  const [sortBy, setSortBy] = useState<CatalogSortOption>('featured');
  const [showSearch, setShowSearch] = useState(false);
  const [justAddedKey, setJustAddedKey] = useState<string | null>(null);
  const [showBagDrawer, setShowBagDrawer] = useState(false);
  const [isGlobalDragOver, setIsGlobalDragOver] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const [webglFallback, setWebglFallback] = useState(false);

  const applyBackdropTransform = useCallback(() => {
    const el = backdropParallaxRef.current;
    if (!el) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      el.style.transform = 'translate3d(0px, 0px, 0)';
      return;
    }
    const clampedPanX = Math.max(-28, Math.min(28, railPanRef.current * 5.2));
    const totalX = pointerParallaxRef.current.x + clampedPanX;
    const totalY = pointerParallaxRef.current.y;
    el.style.transform = `translate3d(${totalX.toFixed(1)}px, ${totalY.toFixed(1)}px, 0)`;
  }, []);

  const sortedProducts = useMemo(() => {
    if (sortBy === 'featured') return products;
    const copy = [...products];
    if (sortBy === 'price-asc') {
      copy.sort((a, b) => a.price - b.price);
    } else if (sortBy === 'price-desc') {
      copy.sort((a, b) => b.price - a.price);
    } else if (sortBy === 'name-asc') {
      copy.sort((a, b) => a.name.localeCompare(b.name));
    }
    return copy;
  }, [products, sortBy]);

  const safeIndex =
    sortedProducts.length > 0
      ? Math.min(activeIndex, sortedProducts.length - 1)
      : 0;
  const activeProduct = sortedProducts[safeIndex] ?? null;
  const activeColor = activeProduct
    ? (selectedColors[activeProduct.id] ?? activeProduct.colors[0])
    : null;
  const activeSize = activeProduct
    ? (selectedSizes[activeProduct.id] ?? 'M')
    : 'M';
  const currentRailProductId = activeProduct?.id ?? null;
  if (currentRailProductId !== prevRailProductId) {
    setPrevRailProductId(currentRailProductId);
    if (railCardDismissed) {
      setRailCardDismissed(false);
    }
    if (inspectorCardDismissed) {
      setInspectorCardDismissed(false);
    }
  }
  if (mode !== prevMode) {
    setPrevMode(mode);
    if (inspectorCardDismissed) {
      setInspectorCardDismissed(false);
    }
  }

  // Mount Three.js 3D Hanging Product Rail Scene once with graceful low-power fallback
  useEffect(() => {
    const host = stageHostRef.current;
    if (!host) return;

    try {
      const scene = new Storefront3DScene(host, sortedProducts, selectedColors, {
        onSelectIndex: (idx) => {
          setActiveIndex(idx);
        },
        onInspectIndex: (idx) => {
          setActiveIndex(idx);
          setMode('inspector');
        },
        onHoverIndex: (idx) => {
          setHoveredIndex(idx);
        },
        onRailPan: (scrollX) => {
          railPanRef.current = scrollX;
          applyBackdropTransform();
        },
      });
      sceneRef.current = scene;
      return () => {
        scene.dispose();
        sceneRef.current = null;
      };
    } catch {
      queueMicrotask(() => setWebglFallback(true));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    sceneRef.current?.setProducts(sortedProducts, selectedColors);
  }, [sortedProducts, selectedColors]);

  useEffect(() => {
    sceneRef.current?.setActiveIndex(safeIndex);
  }, [safeIndex]);

  useEffect(() => {
    sceneRef.current?.setMode(mode);
  }, [mode]);

  // Smooth GSAP crossfade/lift on floating rail card whenever active garment changes
  useEffect(() => {
    if (viewLayout !== 'rail' || mode !== 'rail' || railCardDismissed) return;
    if (!railCardRef.current) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const tween = gsap.fromTo(
      railCardRef.current,
      { opacity: 0.42, y: 10, scale: 0.985 },
      {
        opacity: 1,
        y: 0,
        scale: 1,
        duration: 0.36,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      }
    );
    return () => {
      tween.kill();
    };
  }, [activeProduct?.id, viewLayout, mode, railCardDismissed]);

  // Smooth GSAP entrance for Slide-Over Bag Drawer
  useEffect(() => {
    if (!showBagDrawer || !bagDrawerRef.current) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const tween = gsap.fromTo(
      bagDrawerRef.current,
      { x: 40, opacity: 0 },
      {
        x: 0,
        opacity: 1,
        duration: 0.32,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      }
    );
    return () => {
      tween.kill();
    };
  }, [showBagDrawer]);

  // Smooth GSAP entrance for 3D Piece Inspector sidebar
  useEffect(() => {
    if (mode !== 'inspector' || !inspectorAsideRef.current) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const tween = gsap.fromTo(
      inspectorAsideRef.current,
      { x: 24, opacity: 0 },
      {
        x: 0,
        opacity: 1,
        duration: 0.36,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      }
    );
    return () => {
      tween.kill();
    };
  }, [mode]);

  // Animate Catalog Grid entrance whenever viewLayout switches to 'grid'
  useEffect(() => {
    if (viewLayout !== 'grid' || !gridContainerRef.current) return;
    const reduced = window.matchMedia?.(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    const cards = gridContainerRef.current.querySelectorAll(
      '[data-catalog-card="true"]'
    );
    if (cards.length === 0 || reduced) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        cards,
        { opacity: 0, y: 34, scale: 0.94 },
        {
          opacity: 1,
          y: 0,
          scale: 1,
          duration: 0.5,
          stagger: 0.06,
          ease: 'power3.out',
          clearProps: 'opacity',
        }
      );
    }, gridContainerRef);

    return () => ctx.revert();
  }, [viewLayout, sortedProducts.length, activeCategory, sortBy]);

  // Cinematic GSAP transition between 3D Rail and 3D Catalog Grid preserving selected product
  const handleSwitchLayout = (targetLayout: StorefrontLayout) => {
    if (targetLayout === viewLayout || isTransitioningRef.current) return;

    const reduced = window.matchMedia?.(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    if (reduced) {
      setMode('rail');
      onChangeViewLayout(targetLayout);
      sceneRef.current?.setGridTransitionMix(targetLayout === 'grid' ? 1 : 0);
      return;
    }

    isTransitioningRef.current = true;

    if (targetLayout === 'grid') {
      setMode('rail');
      const tl = gsap.timeline({
        onComplete: () => {
          onChangeViewLayout('grid');
          isTransitioningRef.current = false;
        },
      });
      if (railHudRef.current) {
        tl.to(
          railHudRef.current,
          { opacity: 0, y: 18, duration: 0.24, ease: 'power2.in' },
          0
        );
      }
      tl.to(
        transitionAnimRef.current,
        {
          mix: 1,
          duration: 0.44,
          ease: 'power3.inOut',
          onUpdate: () => {
            sceneRef.current?.setGridTransitionMix(
              transitionAnimRef.current.mix
            );
          },
        },
        0
      );
    } else {
      const cards = gridContainerRef.current?.querySelectorAll(
        '[data-catalog-card="true"]'
      );
      const exitCards = () => {
        onChangeViewLayout('rail');
        if (railHudRef.current) {
          gsap.fromTo(
            railHudRef.current,
            { opacity: 0, y: 18 },
            { opacity: 1, y: 0, duration: 0.4, delay: 0.16, ease: 'power3.out' }
          );
        }
        gsap.to(transitionAnimRef.current, {
          mix: 0,
          duration: 0.54,
          ease: 'power3.out',
          onUpdate: () => {
            sceneRef.current?.setGridTransitionMix(
              transitionAnimRef.current.mix
            );
          },
          onComplete: () => {
            isTransitioningRef.current = false;
          },
        });
      };

      if (cards && cards.length > 0) {
        gsap.to(cards, {
          opacity: 0,
          y: 22,
          scale: 0.96,
          stagger: 0.025,
          duration: 0.24,
          ease: 'power2.in',
          onComplete: exitCards,
        });
      } else {
        exitCards();
      }
    }
  };

  // Keyboard navigation in 3D rail / inspector
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (viewLayout !== 'rail') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === 'ArrowRight') {
        setActiveIndex((i) => Math.min(sortedProducts.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Escape' && mode === 'inspector') {
        setMode('rail');
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [mode, sortedProducts.length, viewLayout]);

  const handleSelectColorAndSync = (productId: string, color: ColorOption) => {
    onSelectColor(productId, color);
    sceneRef.current?.updateGarmentColor(productId, color.hex);
  };

  const handleInspectorAddToBag = () => {
    if (!activeProduct || !activeColor) return;
    const key = `${activeProduct.id}:${activeColor.hex}:${activeSize}`;
    onAddToBag(activeProduct, activeColor, activeSize);
    setJustAddedKey(key);
    window.setTimeout(() => {
      setJustAddedKey((curr) => (curr === key ? null : curr));
    }, 1500);
  };

  const handleSelectFromGridAndKeep = (productId: string) => {
    const idx = sortedProducts.findIndex((p) => p.id === productId);
    if (idx !== -1) setActiveIndex(idx);
  };

  const handleGlobalDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (
      e.dataTransfer.types.includes('Files') ||
      e.dataTransfer.types.includes('text/uri-list') ||
      e.dataTransfer.types.includes('text/html')
    ) {
      e.preventDefault();
      setIsGlobalDragOver(true);
    }
  };

  const handleGlobalDrop = async (e: DragEvent<HTMLDivElement>) => {
    if (
      !e.dataTransfer.types.includes('Files') &&
      !e.dataTransfer.types.includes('text/uri-list') &&
      !e.dataTransfer.types.includes('text/html')
    ) {
      return;
    }
    e.preventDefault();
    setIsGlobalDragOver(false);
    setDropError(null);
    try {
      const dataUrl = await resolveDataTransferToDataUrl(e.dataTransfer);
      onOpenDropModal(dataUrl);
    } catch (err) {
      setDropError(
        err instanceof Error ? err.message : 'Could not import dropped shirt.'
      );
      onOpenDropModal(null);
    }
  };

  const bagSubtotal = bag.reduce((sum, item) => sum + item.price, 0);
  const currentBagKey =
    activeProduct && activeColor
      ? `${activeProduct.id}:${activeColor.hex}:${activeSize}`
      : '';
  const isJustAdded = justAddedKey === currentBagKey && currentBagKey !== '';

  return (
    <div
      onDragOver={handleGlobalDragOver}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsGlobalDragOver(false);
      }}
      onDrop={handleGlobalDrop}
      onMouseMove={(e) => {
        if (
          viewLayout !== 'rail' ||
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        ) {
          return;
        }
        const px = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * -18;
        const py = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * -12;
        pointerParallaxRef.current = { x: px, y: py };
        applyBackdropTransform();
      }}
      className="relative flex h-dvh min-h-[540px] w-full flex-col overflow-hidden bg-[#0e0f12] text-[#f4f1ea] select-none"
    >
      {/* Living Architectural Showroom Backdrop (Ken Burns + 60fps Parallax + Light Sweeps) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div
          ref={backdropParallaxRef}
          className="h-full w-full transition-transform duration-200 ease-out"
        >
          <img
            src="/showroom-rail-bg.jpg"
            alt=""
            className={`h-full w-full object-cover object-center transition-opacity duration-700 ${
              viewLayout === 'rail'
                ? 'animate-showroom-ken-burns opacity-60'
                : 'scale-105 opacity-20 blur-[2px]'
            }`}
          />
        </div>

        {/* Luxury Charcoal Vignette */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#0e0f12]/80 via-[#0e0f12]/35 to-[#0e0f12]/92" />

        {/* Living Warm Alcove Studio Glow */}
        <div
          className={`animate-alcove-drift absolute inset-x-0 top-12 mx-auto h-56 max-w-4xl rounded-full blur-3xl transition-opacity duration-700 ${
            viewLayout === 'rail' ? 'opacity-100' : 'opacity-40'
          }`}
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(232, 192, 136, 0.16), transparent 72%)',
          }}
        />

        {/* Subtle Moving Volumetric Architectural Spotlight Sweep */}
        <div
          className={`animate-spotlight-sweep absolute -top-24 left-1/4 h-[135%] w-72 rounded-full blur-3xl transition-opacity duration-700 ${
            viewLayout === 'rail' ? 'opacity-100' : 'opacity-0'
          }`}
          style={{
            background:
              'linear-gradient(180deg, rgba(244, 241, 234, 0.14) 0%, rgba(198, 182, 155, 0.08) 48%, transparent 100%)',
          }}
        />
      </div>

      {/* Global Drag & Drop Overlay */}
      {isGlobalDragOver && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[#0e0f12]/80 p-6 backdrop-blur-sm">
          <div className="rounded-3xl border border-dashed border-[#c6b69b] bg-[#15171c]/95 px-8 py-10 text-center text-[#f4f1ea] shadow-2xl">
            <Upload className="mx-auto h-10 w-10 text-[#c6b69b]" />
            <p className="mt-3 font-editorial text-2xl font-semibold">
              Drop Garment to Try On in 3D AR
            </p>
            <p className="mt-1 text-xs text-[#8d9096]">
              Import from your computer or drag any shirt image from another
              website
            </p>
          </div>
        </div>
      )}

      {/* Luxury Minimalist Top Header */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0e0f12]/72 px-3 py-2.5 backdrop-blur-md sm:gap-2.5 sm:px-7 sm:py-3">
        {/* Left: Back to Rail OR Atelier Wordmark + Rail/Catalog Switcher */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2.5">
          {viewLayout === 'rail' && mode === 'inspector' ? (
            <button
              type="button"
              onClick={() => setMode('rail')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#3a3d45] bg-[#16181e]/90 px-3 py-1.5 text-[10px] font-semibold tracking-[0.16em] text-[#f4f1ea] uppercase transition hover:border-[#c6b69b] hover:text-[#c6b69b] sm:gap-2 sm:px-4 sm:text-[11px]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Rail
            </button>
          ) : (
            <>
              <div className="mr-0.5 flex items-center gap-1.5 sm:mr-1 sm:gap-2">
                <span className="h-2 w-2 rounded-full bg-[#9e1b1b]" />
                <span className="font-editorial text-lg font-semibold tracking-[0.12em] text-[#f4f1ea] uppercase sm:text-xl">
                  VTON
                </span>
                <span className="hidden text-[10px] font-semibold tracking-[0.22em] text-[#8d9096] uppercase sm:inline">
                  Atelier
                </span>
              </div>

              {/* 3D Rail vs 3D Catalog Grid Switcher */}
              <div className="inline-flex rounded-full border border-[#2d3039] bg-[#15171c] p-0.5">
                <button
                  type="button"
                  onClick={() => handleSwitchLayout('rail')}
                  className={`cursor-pointer rounded-full px-2.5 py-1 text-[10px] font-semibold tracking-wider uppercase transition sm:px-3 sm:text-[11px] ${
                    viewLayout === 'rail'
                      ? 'bg-[#f4f1ea] text-[#0e0f12]'
                      : 'text-[#8d9096] hover:text-[#f4f1ea]'
                  }`}
                >
                  3D Rail
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchLayout('grid')}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold tracking-wider uppercase transition sm:px-3 sm:text-[11px] ${
                    viewLayout === 'grid'
                      ? 'bg-[#f4f1ea] text-[#0e0f12]'
                      : 'text-[#8d9096] hover:text-[#f4f1ea]'
                  }`}
                >
                  <LayoutGrid className="h-3 w-3" />
                  <span className="hidden sm:inline">Catalog Grid</span>
                  <span className="sm:hidden">Catalog</span>
                </button>
              </div>

              {/* Category Filter Pills (Desktop) */}
              <div className="hidden items-center gap-1 rounded-full border border-[#252831] bg-[#14161b]/80 p-0.5 lg:flex">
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
                      className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                        selected
                          ? 'bg-[#2a2d36] text-[#f4f1ea]'
                          : 'text-[#8d9096] hover:text-[#f4f1ea]'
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
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#2d3039] bg-[#15171c] text-[#8d9096] transition hover:border-[#c6b69b] hover:text-[#f4f1ea]"
              >
                <Search className="h-3.5 w-3.5" />
              </button>

              {showSearch && (
                <input
                  id="showroom-search"
                  name="showroom-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    onChangeSearchQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                  placeholder="Search collection..."
                  className="order-last w-full rounded-full border border-[#383c47] bg-[#15171c] px-3 py-1.5 text-xs text-[#f4f1ea] placeholder-[#6b6f76] focus:border-[#c6b69b] focus:outline-none sm:order-none sm:w-36 sm:py-1"
                />
              )}
            </>
          )}
        </div>

        {/* Right: Drop Shirt + Bag + AR Try-On */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => onOpenDropModal(null)}
            aria-label="Drop External Shirt"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#2f333d] bg-[#15171c]/90 px-2.5 py-1.5 text-[11px] font-semibold tracking-wider text-[#e8e3d9] uppercase transition hover:border-[#c6b69b] hover:text-[#c6b69b] sm:px-3"
          >
            <Upload className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Drop Shirt</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBagDrawer((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#2f333d] bg-[#15171c]/90 px-2.5 py-1.5 font-mono text-[10px] font-semibold tracking-wider text-[#f4f1ea] transition hover:border-[#c6b69b] sm:gap-1.5 sm:px-3 sm:text-[11px]"
          >
            <ShoppingBag className="h-3.5 w-3.5 text-[#c6b69b]" />
            BAG ({bag.length})
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeProduct) onApplyTryOn(activeProduct.id);
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#f4f1ea] px-2.5 py-1.5 text-[10px] font-bold tracking-wider text-[#0e0f12] uppercase transition hover:bg-[#c6b69b] sm:gap-1.5 sm:px-3.5 sm:text-[11px]"
          >
            <Camera className="h-3.5 w-3.5 text-[#9e1b1b]" />
            <span>Try-On AR</span>
          </button>
        </div>
      </header>

      {/* Luxury Slide-Over Shopping Bag Drawer */}
      {showBagDrawer && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowBagDrawer(false);
          }}
          className="fixed inset-0 z-40 flex justify-end bg-black/55 backdrop-blur-xs"
        >
          <div
            ref={bagDrawerRef}
            className="flex h-full w-full max-w-sm flex-col border-l border-[#2a2d36] bg-[#14161b] text-[#f4f1ea] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#252831] px-5 py-4">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-[#c6b69b]" />
                <span className="font-editorial text-xl font-semibold">
                  Your Selection ({bag.length})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowBagDrawer(false)}
                aria-label="Close bag"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-[#1b1e25] text-[#e8e3d9] transition hover:border-[#c6b69b] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-4 sm:p-5">
              {bag.length === 0 ? (
                <div className="py-16 text-center text-xs text-[#8d9096]">
                  Your bag is currently empty. Add a piece from the 3D rail or
                  catalog grid.
                </div>
              ) : (
                bag.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#252831] bg-[#181a20] p-3 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setShowBagDrawer(false);
                        onOpenProductDetail(item.productId);
                      }}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left transition hover:opacity-85"
                    >
                      <span
                        className="h-4 w-4 shrink-0 rounded-full border border-white/25"
                        style={
                          item.colorHex.toLowerCase() === 'original'
                            ? {
                                background:
                                  'conic-gradient(#c6b69b, #f4f1ea, #8d9096, #9e1b1b, #c6b69b)',
                              }
                            : { backgroundColor: item.colorHex }
                        }
                      />
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#f4f1ea]">
                          {item.name}
                        </div>
                        <div className="text-[11px] text-[#8d9096]">
                          {item.colorName} · Size {item.size} · View shirt
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono font-semibold text-[#c6b69b]">
                        PKR {item.price.toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveFromBag(item.id)}
                        aria-label={`Remove ${item.name}`}
                        className="cursor-pointer rounded-full p-1 text-[#8d9096] transition hover:bg-[#9e1b1b]/20 hover:text-[#f4f1ea]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {bag.length > 0 && (
              <div className="border-t border-[#252831] p-5">
                <div className="flex items-center justify-between text-xs">
                  <span className="tracking-wider text-[#8d9096] uppercase">
                    Subtotal
                  </span>
                  <span className="font-mono text-base font-bold text-[#f4f1ea]">
                    PKR {bagSubtotal.toLocaleString()}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowBagDrawer(false);
                    if (bag[0]) onApplyTryOn(bag[0].productId);
                  }}
                  className="mt-4 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#f4f1ea] px-4 py-3 text-xs font-bold tracking-widest text-[#0e0f12] uppercase transition hover:bg-[#c6b69b]"
                >
                  <Camera className="h-4 w-4 text-[#9e1b1b]" />
                  Try Selection in 3D AR
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {dropError && (
        <div className="relative z-20 mx-auto mt-2 rounded-xl border border-[#9e1b1b]/50 bg-[#9e1b1b]/20 px-4 py-1.5 text-xs font-medium text-[#f4f1ea]">
          {dropError}
        </div>
      )}

      {/* VIEW A: 3D Hanging Product Rail + 3D Piece Inspector */}
      <main
        className={
          viewLayout === 'rail' ? 'relative flex-1 overflow-hidden' : 'hidden'
        }
      >
        {/* 3D WebGL Garment Rail Canvas (with fallback on low-power devices) */}
        {!webglFallback ? (
          <div
            ref={stageHostRef}
            className="absolute inset-0 cursor-grab active:cursor-grabbing"
            aria-label="Interactive 3D Garment Rail"
          />
        ) : (
          activeProduct &&
          activeColor && (
            <div className="flex h-full items-center justify-center pb-36">
              <GarmentPreview
                type={activeProduct.category}
                colorHex={activeColor.hex}
                imageUrl={activeProduct.imageUrl}
                preserveOriginalColor={activeProduct.preserveOriginalColor}
                className="h-64 w-64 drop-shadow-2xl"
              />
            </div>
          )
        )}

        {/* Empty filter state */}
        {sortedProducts.length === 0 && (
          <div className="relative z-10 flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="rounded-2xl border border-[#2d3039] bg-[#15171c]/92 p-6 shadow-2xl backdrop-blur-md">
              <p className="font-editorial text-xl font-semibold text-[#f4f1ea]">
                No pieces match &ldquo;{searchQuery}&rdquo;
              </p>
              <button
                type="button"
                onClick={() => {
                  onChangeSearchQuery('');
                  onChangeCategory('all');
                }}
                className="mt-3 cursor-pointer rounded-full bg-[#f4f1ea] px-5 py-2 text-xs font-bold tracking-wider text-[#0e0f12] uppercase hover:bg-[#c6b69b]"
              >
                Show All {allProductsCount} Pieces
              </button>
            </div>
          </div>
        )}

        {/* RAIL VIEW HUD */}
        {mode === 'rail' && activeProduct && (
          <div ref={railHudRef} className="pointer-events-none absolute inset-0">
            {/* Hover indicator chip when hovering another garment */}
            {hoveredIndex !== null &&
              hoveredIndex !== safeIndex &&
              sortedProducts[hoveredIndex] && (
                <div className="absolute top-4 left-1/2 -translate-x-1/2 rounded-full border border-[#3a3d45] bg-[#14161b]/85 px-4 py-1 text-[11px] font-medium tracking-wider text-[#c6b69b] backdrop-blur-md">
                  Click to focus:{' '}
                  <strong className="text-[#f4f1ea]">
                    {sortedProducts[hoveredIndex].name}
                  </strong>
                </div>
              )}

            {/* Left / Right Rail Navigation Buttons */}
            <button
              type="button"
              onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
              disabled={safeIndex === 0}
              aria-label="Previous garment"
              className="pointer-events-auto absolute top-[35%] left-2 z-10 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-[#14161b]/80 text-[#f4f1ea] shadow-lg backdrop-blur-md transition hover:border-[#c6b69b] hover:bg-[#f4f1ea] hover:text-[#0e0f12] disabled:cursor-not-allowed disabled:opacity-25 sm:top-1/2 sm:left-6 sm:h-10 sm:w-10"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() =>
                setActiveIndex((i) =>
                  Math.min(sortedProducts.length - 1, i + 1)
                )
              }
              disabled={safeIndex >= sortedProducts.length - 1}
              aria-label="Next garment"
              className="pointer-events-auto absolute top-[35%] right-2 z-10 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-[#14161b]/80 text-[#f4f1ea] shadow-lg backdrop-blur-md transition hover:border-[#c6b69b] hover:bg-[#f4f1ea] hover:text-[#0e0f12] disabled:cursor-not-allowed disabled:opacity-25 sm:top-1/2 sm:right-6 sm:h-10 sm:w-10"
            >
              <ArrowRight className="h-4 w-4" />
            </button>

            {/* Bottom-center Editorial Selected Garment Pedestal Card */}
            <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex flex-col items-center px-2.5 text-center sm:bottom-3 sm:px-3">
              {!railCardDismissed ? (
                <div
                  ref={railCardRef}
                  className="pointer-events-auto relative flex w-full max-w-lg flex-col items-center rounded-2xl border border-[#2d3039] bg-[#14161b]/88 px-3.5 py-2.5 shadow-[0_24px_60px_rgba(0,0,0,0.75)] backdrop-blur-xl sm:px-6 sm:py-3.5"
                >
                  <button
                    type="button"
                    onClick={() => setRailCardDismissed(true)}
                    aria-label="Hide product details card"
                    title="Hide details card"
                    className="absolute top-2 right-2 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-[#22252e]/95 text-[#e8e3d9] transition hover:border-[#9e1b1b] hover:bg-[#9e1b1b] hover:text-white sm:top-2.5 sm:right-2.5"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>

                  <div className="flex items-center gap-1.5 px-7 font-mono text-[9.5px] font-semibold tracking-[0.16em] text-[#c6b69b] uppercase sm:gap-2 sm:text-[10px] sm:tracking-[0.2em]">
                  <span>{activeProduct.categoryLabel}</span>
                  <span>·</span>
                  <span>
                    {activeProduct.sleeve_type === 'half'
                      ? 'Half Sleeve'
                      : 'Full Sleeve'}
                  </span>
                  <span>·</span>
                  <span>
                    {String(safeIndex + 1).padStart(2, '0')} /{' '}
                    {String(sortedProducts.length).padStart(2, '0')}
                  </span>
                </div>

                <h1 className="mt-0.5 font-editorial text-xl font-semibold tracking-wide text-[#f4f1ea] sm:mt-1 sm:text-3xl">
                  {activeProduct.name}
                </h1>
                <p className="mt-0.5 text-[11px] text-[#8d9096] sm:text-xs">
                  <span className="font-mono font-semibold text-[#e8e3d9]">
                    PKR {activeProduct.price.toLocaleString()}
                  </span>{' '}
                  · {activeProduct.fabric}
                </p>

                {/* 5 Sizes Selector (S / M / L / XL / XXL) */}
                <div className="mt-2 flex flex-wrap items-center justify-center gap-1 sm:mt-2.5 sm:gap-1.5">
                  {activeProduct.sizes.map((size) => {
                    const isSelected = size === activeSize;
                    return (
                      <button
                        key={size}
                        type="button"
                        onClick={() => onSelectSize(activeProduct.id, size)}
                        className={`cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold transition sm:px-2.5 sm:text-[11px] ${
                          isSelected
                            ? 'border-[#f4f1ea] bg-[#f4f1ea] text-[#0e0f12]'
                            : 'border-[#333640] bg-[#1a1c22] text-[#c8c5bd] hover:border-[#c6b69b]'
                        }`}
                      >
                        {size}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2.5 flex w-full flex-wrap items-center justify-center gap-1.5 sm:mt-3 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => setMode('inspector')}
                    className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl border border-[#3a3e49] bg-[#1b1e25] px-2.5 py-1.5 text-[10px] font-semibold tracking-[0.12em] whitespace-nowrap text-[#f4f1ea] uppercase transition hover:border-[#c6b69b] sm:gap-1.5 sm:px-4 sm:py-2 sm:text-[11px] sm:tracking-[0.16em]"
                  >
                    <Eye className="h-3.5 w-3.5 text-[#c6b69b]" />
                    3D Inspect
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenProductDetail(activeProduct.id)}
                    className="cursor-pointer rounded-xl border border-[#3a3e49] bg-transparent px-2.5 py-1.5 text-[10px] font-semibold tracking-[0.1em] whitespace-nowrap text-[#c6b69b] uppercase transition hover:border-[#f4f1ea] hover:text-[#f4f1ea] sm:px-3.5 sm:py-2 sm:text-[11px] sm:tracking-[0.14em]"
                  >
                    View Product
                  </button>
                  <button
                    type="button"
                    onClick={() => onApplyTryOn(activeProduct.id)}
                    className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl bg-[#f4f1ea] px-2.5 py-1.5 text-[10px] font-bold tracking-[0.12em] whitespace-nowrap text-[#0e0f12] uppercase transition hover:bg-[#c6b69b] sm:gap-1.5 sm:px-4 sm:py-2 sm:text-[11px] sm:tracking-[0.16em]"
                  >
                    <Camera className="h-3.5 w-3.5 text-[#9e1b1b]" />
                    Try in AR
                  </button>
                </div>
              </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setRailCardDismissed(false)}
                  className="pointer-events-auto inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#2d3039] bg-[#14161b]/85 px-4 py-2 text-[11px] font-semibold tracking-[0.16em] text-[#e8e3d9] uppercase shadow-xl backdrop-blur-xl transition hover:border-[#c6b69b] hover:text-[#f4f1ea]"
                >
                  <Eye className="h-3.5 w-3.5 text-[#c6b69b]" />
                  Show Details
                </button>
              )}
            </div>
          </div>
        )}

        {/* 3D PIECE INSPECTOR VIEW */}
        {mode === 'inspector' && activeProduct && activeColor && (
          <>
            <div className="pointer-events-none absolute bottom-4 left-4 z-10 hidden items-center gap-2 rounded-full border border-white/15 bg-[#14161b]/85 px-3.5 py-1.5 text-[11px] font-medium text-[#c6b69b] backdrop-blur-md sm:inline-flex">
              <Sparkles className="h-3.5 w-3.5" />
              Drag garment to rotate 360°
              <button
                type="button"
                onClick={() => sceneRef.current?.resetInspectorRotation()}
                className="pointer-events-auto ml-1 inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-[#f4f1ea] hover:bg-white/20"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                Reset
              </button>
            </div>

            {!inspectorCardDismissed ? (
              <aside
                ref={inspectorAsideRef}
                className="absolute right-2.5 bottom-2.5 left-2.5 z-10 mx-auto max-h-[47dvh] max-w-sm overflow-y-auto rounded-2xl border border-[#2d3039] bg-[#14161b]/92 p-3.5 text-[#f4f1ea] shadow-2xl backdrop-blur-xl sm:top-1/2 sm:right-7 sm:bottom-auto sm:left-auto sm:max-h-none sm:w-90 sm:-translate-y-1/2 sm:overflow-visible sm:p-5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2 font-mono text-[10px] font-semibold tracking-[0.18em] text-[#c6b69b] uppercase">
                    <span>
                      {activeProduct.categoryLabel} ·{' '}
                      {activeProduct.sleeve_type === 'half'
                        ? 'Half Sleeve'
                        : 'Full Sleeve'}
                    </span>
                    <span className="text-[#e8e3d9]">
                      PKR {activeProduct.price.toLocaleString()}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectorCardDismissed(true)}
                    aria-label="Hide inspector details"
                    title="Hide details to view full shirt"
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-[#22252e]/95 text-[#e8e3d9] transition hover:border-[#9e1b1b] hover:bg-[#9e1b1b] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <h2 className="mt-1 font-editorial text-2xl font-semibold tracking-wide text-[#f4f1ea] sm:mt-1.5 sm:text-3xl">
                {activeProduct.name}
              </h2>
              <p className="mt-0.5 text-xs text-[#8d9096]">
                {activeColor.name} · {activeProduct.fabric}
              </p>
              <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#b9bcc3]">
                {activeProduct.description}
              </p>

              {/* Color Swatches */}
              <div className="mt-4">
                <div className="flex items-center justify-between text-[10px] font-semibold tracking-widest text-[#8d9096] uppercase">
                  <span>Colorway</span>
                  <span className="text-[#f4f1ea]">{activeColor.name}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {activeProduct.colors.map((color) => {
                    const isSelected = color.hex === activeColor.hex;
                    const isOriginal = color.hex.toLowerCase() === 'original';
                    return (
                      <button
                        key={color.name}
                        type="button"
                        title={color.name}
                        aria-label={`Select color ${color.name}`}
                        onClick={() =>
                          handleSelectColorAndSync(activeProduct.id, color)
                        }
                        className={`h-6 w-6 cursor-pointer rounded-full border border-white/25 transition ${
                          isSelected
                            ? 'scale-115 ring-2 ring-[#c6b69b] ring-offset-2 ring-offset-[#14161b]'
                            : 'hover:scale-105'
                        }`}
                        style={
                          isOriginal
                            ? {
                                background:
                                  'conic-gradient(#c6b69b, #f4f1ea, #8d9096, #9e1b1b, #c6b69b)',
                              }
                            : { backgroundColor: color.hex }
                        }
                      />
                    );
                  })}
                </div>
              </div>

              {/* Size Selector (5 Sizes) */}
              <div className="mt-4">
                <span className="text-[10px] font-semibold tracking-widest text-[#8d9096] uppercase">
                  Select Size
                </span>
                <div
                  className={`mt-2 grid gap-1.5 ${
                    activeProduct.sizes.length >= 5
                      ? 'grid-cols-5'
                      : 'grid-cols-4'
                  }`}
                >
                  {activeProduct.sizes.map((size) => {
                    const isSelected = size === activeSize;
                    return (
                      <button
                        key={size}
                        type="button"
                        onClick={() => onSelectSize(activeProduct.id, size)}
                        className={`cursor-pointer rounded-lg border py-1.5 font-mono text-xs font-semibold transition ${
                          isSelected
                            ? 'border-[#f4f1ea] bg-[#f4f1ea] text-[#0e0f12]'
                            : 'border-[#2e323c] bg-[#1a1c22] text-[#d3d0c8] hover:border-[#c6b69b]'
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
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#f4f1ea] px-4 py-2.5 text-xs font-bold tracking-[0.16em] text-[#0e0f12] uppercase transition hover:bg-[#c6b69b]"
                >
                  <Camera className="h-4 w-4 text-[#9e1b1b]" />
                  Try On in 3D AR
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleInspectorAddToBag}
                    className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-[11px] font-bold tracking-wider uppercase transition ${
                      isJustAdded
                        ? 'border-[#9e1b1b] bg-[#9e1b1b] text-[#f4f1ea]'
                        : 'border-[#333640] bg-[#1b1e25] text-[#f4f1ea] hover:border-[#c6b69b]'
                    }`}
                  >
                    {isJustAdded ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        In Bag
                      </>
                    ) : (
                      <>
                        <ShoppingBag className="h-3.5 w-3.5 text-[#c6b69b]" />
                        Add to Bag
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenProductDetail(activeProduct.id)}
                    className="cursor-pointer rounded-xl border border-[#333640] bg-transparent px-3 py-2 text-[11px] font-semibold tracking-wider text-[#c6b69b] uppercase transition hover:border-[#f4f1ea] hover:text-[#f4f1ea]"
                  >
                    Full Details
                  </button>
                </div>
              </div>

              {/* Piece Pager */}
              <div className="mt-4 flex items-center justify-center gap-4 border-t border-[#242730] pt-3 font-mono text-xs font-semibold text-[#8d9096]">
                <button
                  type="button"
                  onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                  disabled={safeIndex === 0}
                  aria-label="Previous piece"
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#2f333d] text-[#f4f1ea] transition hover:border-[#c6b69b] disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <span className="text-[#f4f1ea]">
                  {String(safeIndex + 1).padStart(2, '0')} /{' '}
                  {String(sortedProducts.length).padStart(2, '0')}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setActiveIndex((i) =>
                      Math.min(sortedProducts.length - 1, i + 1)
                    )
                  }
                  disabled={safeIndex >= sortedProducts.length - 1}
                  aria-label="Next piece"
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[#2f333d] text-[#f4f1ea] transition hover:border-[#c6b69b] disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              </aside>
            ) : (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center sm:justify-end sm:px-7">
                <button
                  type="button"
                  onClick={() => setInspectorCardDismissed(false)}
                  className="pointer-events-auto inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#2d3039] bg-[#14161b]/88 px-4 py-2 text-[11px] font-semibold tracking-[0.16em] text-[#e8e3d9] uppercase shadow-xl backdrop-blur-xl transition hover:border-[#c6b69b] hover:text-[#f4f1ea]"
                >
                  <Eye className="h-3.5 w-3.5 text-[#c6b69b]" />
                  Show Details
                </button>
              </div>
            )}
          </>
        )}
      </main>

      {/* VIEW B: Luxury 3D Perspective Catalog Grid */}
      {viewLayout === 'grid' && (
        <section
          ref={gridContainerRef}
          aria-label="Upper-body garment catalog grid"
          className="relative z-10 flex-1 overflow-y-auto px-4 py-6 sm:px-7"
        >
          <div className="mx-auto max-w-7xl">
            <div className="mb-6 flex flex-col justify-between gap-4 border-b border-white/10 pb-5 sm:flex-row sm:items-end">
              <div>
                <div className="flex items-center gap-2 text-[10px] font-semibold tracking-[0.22em] text-[#c6b69b] uppercase">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#9e1b1b]" />
                  Atelier Showroom · Upper-Body Collection
                </div>
                <h1 className="mt-1 font-editorial text-3xl font-semibold tracking-wide text-[#f4f1ea] sm:text-4xl">
                  Curated Garment Catalog ({sortedProducts.length})
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {/* Mobile Category Filter */}
                <div className="flex flex-wrap gap-1 lg:hidden">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => onChangeCategory(cat.id)}
                      className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium ${
                        activeCategory === cat.id
                          ? 'bg-[#f4f1ea] text-[#0e0f12]'
                          : 'border border-[#2f333d] bg-[#15171c] text-[#8d9096]'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>

                {/* Sorting Dropdown */}
                <label
                  htmlFor="catalog-sort"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#2f333d] bg-[#15171c] px-3 py-1.5 text-xs text-[#8d9096]"
                >
                  <ArrowUpDown className="h-3.5 w-3.5 text-[#c6b69b]" />
                  <select
                    id="catalog-sort"
                    name="catalog-sort"
                    aria-label="Sort garments"
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as CatalogSortOption)
                    }
                    className="cursor-pointer bg-transparent font-medium text-[#f4f1ea] focus:outline-none"
                  >
                    <option value="featured" className="bg-[#15171c]">
                      Sort: Featured
                    </option>
                    <option value="price-asc" className="bg-[#15171c]">
                      Price: Low to High
                    </option>
                    <option value="price-desc" className="bg-[#15171c]">
                      Price: High to Low
                    </option>
                    <option value="name-asc" className="bg-[#15171c]">
                      Name: A to Z
                    </option>
                  </select>
                </label>

                <button
                  type="button"
                  onClick={() => onOpenDropModal(null)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#3a3e49] bg-[#1b1e25] px-3.5 py-2 text-xs font-semibold text-[#f4f1ea] transition hover:border-[#c6b69b]"
                >
                  <Upload className="h-3.5 w-3.5 text-[#c6b69b]" />
                  Drop External Shirt
                </button>
              </div>
            </div>

            {sortedProducts.length > 0 ? (
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                {sortedProducts.map((product) => {
                  const col = selectedColors[product.id] ?? product.colors[0];
                  const sz = selectedSizes[product.id] ?? 'M';
                  return (
                    <ProductCard
                      key={product.id}
                      product={product}
                      selectedColor={col}
                      selectedSize={sz}
                      isSelectedProduct={activeProduct?.id === product.id}
                      onSelectColor={(color) => {
                        handleSelectFromGridAndKeep(product.id);
                        onSelectColor(product.id, color);
                      }}
                      onSelectSize={(size) => {
                        handleSelectFromGridAndKeep(product.id);
                        onSelectSize(product.id, size);
                      }}
                      onQuickAddToBag={() => {
                        handleSelectFromGridAndKeep(product.id);
                        onAddToBag(product, col, sz);
                      }}
                      onViewDetails={() => {
                        handleSelectFromGridAndKeep(product.id);
                        onOpenProductDetail(product.id);
                      }}
                      onApplyTryOn={() => {
                        handleSelectFromGridAndKeep(product.id);
                        onApplyTryOn(product.id);
                      }}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-[#2d3039] bg-[#14161b]/80 py-14 text-center">
                <p className="font-editorial text-xl font-semibold text-[#f4f1ea]">
                  No garments match &ldquo;{searchQuery}&rdquo;
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onChangeSearchQuery('');
                    onChangeCategory('all');
                  }}
                  className="mt-3 cursor-pointer rounded-full bg-[#f4f1ea] px-5 py-2 text-xs font-bold text-[#0e0f12]"
                >
                  Reset Filters
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Subtle Editorial Footer Bar */}
      <footer className="relative z-20 flex items-center justify-between border-t border-white/10 bg-[#0e0f12]/85 px-4 py-2 text-[10px] font-medium tracking-[0.2em] text-[#8d9096] uppercase backdrop-blur-md sm:px-7">
        <span>VTON Atelier · Collection 01</span>
        <span className="hidden sm:inline">
          Drag or Scroll 3D Rail · Drop External Shirt · Smart Tailor AR
        </span>
        <span className="text-[#c6b69b]">Upper-Body FYP-1</span>
      </footer>
    </div>
  );
}
