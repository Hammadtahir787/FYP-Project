import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import gsap from 'gsap';
import { Camera, Check, ShoppingBag, Sparkles, X } from 'lucide-react';
import type { ColorOption, Product } from '../types/product';
import { GarmentPreview } from './GarmentPreview';

interface ProductDetailModalProps {
  product: Product;
  relatedProducts: Product[];
  selectedColors: Record<string, ColorOption>;
  selectedSizes: Record<string, string>;
  onSelectProduct: (productId: string) => void;
  onSelectColor: (productId: string, color: ColorOption) => void;
  onSelectSize: (productId: string, size: string) => void;
  onAddToBag: (product: Product, color: ColorOption, size: string) => void;
  onApplyTryOn: (productId: string) => void;
  onClose: () => void;
}

export function ProductDetailModal({
  product,
  relatedProducts,
  selectedColors,
  selectedSizes,
  onSelectProduct,
  onSelectColor,
  onSelectSize,
  onAddToBag,
  onApplyTryOn,
  onClose,
}: ProductDetailModalProps) {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [addedFlash, setAddedFlash] = useState(false);

  const activeColor = selectedColors[product.id] ?? product.colors[0];
  const activeSize = selectedSizes[product.id] ?? 'M';

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        backdropRef.current,
        { opacity: 0 },
        { opacity: 1, duration: 0.28, ease: 'power2.out' }
      );
      gsap.fromTo(
        panelRef.current,
        { opacity: 0, y: 28, scale: 0.96 },
        { opacity: 1, y: 0, scale: 1, duration: 0.38, ease: 'power3.out' }
      );
    });
    return () => ctx.revert();
  }, [product.id]);

  const handleAnimatedClose = () => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !panelRef.current || !backdropRef.current) {
      onClose();
      return;
    }
    gsap.to(panelRef.current, {
      opacity: 0,
      y: 20,
      scale: 0.97,
      duration: 0.22,
      ease: 'power2.in',
    });
    gsap.to(backdropRef.current, {
      opacity: 0,
      duration: 0.24,
      ease: 'power2.in',
      onComplete: onClose,
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleAnimatedClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStageMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
    const py = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
    setTilt({ rx: -py * 12, ry: px * 16 });
  };

  const handleAdd = () => {
    onAddToBag(product, activeColor, activeSize);
    setAddedFlash(true);
    window.setTimeout(() => setAddedFlash(false), 1500);
  };

  return (
    <div
      ref={backdropRef}
      onClick={(e) => {
        if (e.target === backdropRef.current) handleAnimatedClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 backdrop-blur-md sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Product details for ${product.name}`}
    >
      <div
        ref={panelRef}
        className="flex h-[100dvh] max-h-[100dvh] w-full max-w-5xl flex-col overflow-hidden rounded-none border-0 border-[#2a2d36] bg-[#14161b] text-[#f4f1ea] shadow-2xl sm:h-auto sm:max-h-[92dvh] sm:rounded-3xl sm:border"
      >
        {/* Top Bar */}
        <div className="flex items-center justify-between border-b border-[#242730] px-4 py-3 sm:px-7 sm:py-3.5">
          <div className="flex items-center gap-2.5 text-[11px] font-semibold tracking-[0.2em] text-[#c6b69b] uppercase">
            <span className="h-1.5 w-1.5 rounded-full bg-[#9e1b1b]" />
            <span>Atelier Dossier · {product.categoryLabel}</span>
          </div>
          <button
            type="button"
            onClick={handleAnimatedClose}
            aria-label="Close product details"
            className="cursor-pointer rounded-full border border-[#2d3039] p-1.5 text-[#8d9096] transition hover:border-[#c6b69b] hover:text-[#f4f1ea]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Detail Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-7">
          <div className="grid grid-cols-1 gap-5 sm:gap-8 lg:grid-cols-12">
            {/* Left: Large Interactive Studio Photography Stage */}
            <div
              onMouseMove={handleStageMouseMove}
              onMouseLeave={() => setTilt({ rx: 0, ry: 0 })}
              className="relative flex min-h-[230px] items-center justify-center overflow-hidden rounded-2xl border border-[#252831] bg-gradient-to-b from-[#21242c] via-[#17191f] to-[#111317] px-4 pt-4 pb-12 sm:min-h-[300px] sm:px-6 sm:pt-6 sm:pb-12 lg:col-span-6"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-12 top-0 h-28 rounded-full bg-[#e6c99b]/12 blur-3xl"
              />
              <div
                style={{
                  transform: `perspective(900px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
                  transition: 'transform 160ms ease-out',
                }}
                className="relative z-1"
              >
                <GarmentPreview
                  type={product.category}
                  colorHex={activeColor.hex}
                  imageUrl={product.imageUrl}
                  preserveOriginalColor={product.preserveOriginalColor}
                  className="h-44 w-44 drop-shadow-[0_24px_34px_rgba(0,0,0,0.65)] sm:h-80 sm:w-80"
                />
              </div>

              <div className="pointer-events-none absolute bottom-3 left-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0e0f12]/90 px-3 py-1 text-[10px] tracking-widest text-[#c6b69b] uppercase shadow-lg backdrop-blur-md">
                <Sparkles className="h-3 w-3" />
                Studio 3D Tilt View
              </div>
            </div>

            {/* Right: Editorial Details & Controls */}
            <div className="flex flex-col justify-between lg:col-span-6">
              <div>
                <div className="flex items-center justify-between text-[11px] font-semibold tracking-[0.18em] text-[#8d9096] uppercase">
                  <span>
                    {product.categoryLabel} ·{' '}
                    {product.sleeve_type === 'half'
                      ? 'Half Sleeve'
                      : 'Full Sleeve'}
                  </span>
                  <span className="rounded-full border border-[#323640] px-2.5 py-0.5 text-[10px] text-[#c6b69b]">
                    {product.fit}
                  </span>
                </div>

                <h2 className="mt-2 font-editorial text-3xl font-semibold tracking-wide text-[#f4f1ea] sm:text-4xl">
                  {product.name}
                </h2>
                <p className="mt-2 font-mono text-lg font-semibold text-[#c6b69b]">
                  PKR {product.price.toLocaleString()}
                </p>

                <p className="mt-4 text-sm leading-relaxed text-[#b9bcc3]">
                  {product.description}
                </p>

                <div className="mt-4 flex flex-wrap gap-3 border-y border-[#242730] py-3 text-xs text-[#8d9096]">
                  <span>
                    Fabric:{' '}
                    <strong className="font-medium text-[#f4f1ea]">
                      {product.fabric}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    Tailoring:{' '}
                    <strong className="font-medium text-[#f4f1ea]">
                      Upper-Body Smart Tailor Ready
                    </strong>
                  </span>
                </div>

                {/* Color Selection */}
                <div className="mt-5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold tracking-widest text-[#8d9096] uppercase">
                      Colorway
                    </span>
                    <span className="font-medium text-[#f4f1ea]">
                      {activeColor.name}
                    </span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2.5">
                    {product.colors.map((color) => {
                      const isSelected = color.hex === activeColor.hex;
                      const isOriginal = color.hex.toLowerCase() === 'original';
                      return (
                        <button
                          key={color.name}
                          type="button"
                          title={color.name}
                          aria-label={`Select color ${color.name}`}
                          onClick={() => onSelectColor(product.id, color)}
                          className={`h-7 w-7 cursor-pointer rounded-full border border-white/25 transition ${
                            isSelected
                              ? 'scale-110 ring-2 ring-[#c6b69b] ring-offset-2 ring-offset-[#14161b]'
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

                {/* Size Selection */}
                <div className="mt-5">
                  <span className="text-xs font-semibold tracking-widest text-[#8d9096] uppercase">
                    Select Size
                  </span>
                  <div
                    className={`mt-2 grid gap-2 ${
                      product.sizes.length >= 5 ? 'grid-cols-5' : 'grid-cols-4'
                    }`}
                  >
                    {product.sizes.map((size) => {
                      const isSelected = size === activeSize;
                      return (
                        <button
                          key={size}
                          type="button"
                          onClick={() => onSelectSize(product.id, size)}
                          className={`cursor-pointer rounded-xl border py-2 font-mono text-xs font-bold transition ${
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
              </div>

              {/* CTAs */}
              <div className="mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={handleAdd}
                  className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 py-3 text-xs font-bold tracking-widest uppercase transition ${
                    addedFlash
                      ? 'border-[#9e1b1b] bg-[#9e1b1b] text-[#f4f1ea]'
                      : 'border-[#3a3e49] bg-[#1b1e25] text-[#f4f1ea] hover:border-[#c6b69b]'
                  }`}
                >
                  {addedFlash ? (
                    <>
                      <Check className="h-4 w-4" />
                      Added to Bag
                    </>
                  ) : (
                    <>
                      <ShoppingBag className="h-4 w-4 text-[#c6b69b]" />
                      Add to Bag
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onApplyTryOn(product.id);
                  }}
                  className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#f4f1ea] px-4 py-3 text-xs font-bold tracking-widest text-[#0e0f12] uppercase transition hover:bg-[#c6b69b]"
                >
                  <Camera className="h-4 w-4 text-[#9e1b1b]" />
                  Try On in 3D AR
                </button>
              </div>
            </div>
          </div>

          {/* Related Products */}
          {relatedProducts.length > 0 && (
            <div className="mt-8 border-t border-[#242730] pt-5">
              <h3 className="text-xs font-semibold tracking-[0.2em] text-[#8d9096] uppercase">
                Curated Pairings · Related Pieces
              </h3>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {relatedProducts.slice(0, 3).map((rel) => {
                  const relColor = selectedColors[rel.id] ?? rel.colors[0];
                  return (
                    <button
                      key={rel.id}
                      type="button"
                      onClick={() => onSelectProduct(rel.id)}
                      className="flex cursor-pointer items-center gap-3 rounded-2xl border border-[#252831] bg-[#181a20] p-3 text-left transition hover:border-[#c6b69b]/60 hover:bg-[#1d2027]"
                    >
                      <GarmentPreview
                        type={rel.category}
                        colorHex={relColor.hex}
                        imageUrl={rel.imageUrl}
                        preserveOriginalColor={rel.preserveOriginalColor}
                        className="h-14 w-14 shrink-0 rounded-xl bg-[#111317] p-1"
                      />
                      <div className="min-w-0">
                        <div className="truncate font-editorial text-base font-semibold text-[#f4f1ea]">
                          {rel.name}
                        </div>
                        <div className="text-[11px] text-[#8d9096]">
                          {rel.categoryLabel} · PKR {rel.price.toLocaleString()}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
