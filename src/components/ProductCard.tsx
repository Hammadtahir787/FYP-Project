import { useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { Camera, Check, Eye, ShoppingBag } from 'lucide-react';
import type { ColorOption, Product } from '../types/product';
import { GarmentPreview } from './GarmentPreview';

interface ProductCardProps {
  product: Product;
  selectedColor: ColorOption;
  selectedSize: string;
  isSelectedProduct?: boolean;
  onSelectColor: (color: ColorOption) => void;
  onSelectSize: (size: string) => void;
  onQuickAddToBag: () => void;
  onViewDetails: () => void;
  onApplyTryOn: () => void;
}

export function ProductCard({
  product,
  selectedColor,
  selectedSize,
  isSelectedProduct = false,
  onSelectColor,
  onSelectSize,
  onQuickAddToBag,
  onViewDetails,
  onApplyTryOn,
}: ProductCardProps) {
  const cardRef = useRef<HTMLElement | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50, hovered: false });
  const [addedFlash, setAddedFlash] = useState(false);

  const handleMouseMove = (e: MouseEvent<HTMLElement>) => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / Math.max(1, rect.width);
    const py = (e.clientY - rect.top) / Math.max(1, rect.height);
    const ry = (px - 0.5) * 11;
    const rx = (0.5 - py) * 10;
    setTilt({
      rx,
      ry,
      gx: px * 100,
      gy: py * 100,
      hovered: true,
    });
  };

  const handleMouseLeave = () => {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 50, hovered: false });
  };

  const handleQuickAdd = () => {
    onQuickAddToBag();
    setAddedFlash(true);
    window.setTimeout(() => setAddedFlash(false), 1400);
  };

  return (
    <article
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      data-catalog-card="true"
      data-product-id={product.id}
      style={{
        transform: tilt.hovered
          ? `perspective(1050px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateY(-6px)`
          : 'perspective(1050px) rotateX(0deg) rotateY(0deg) translateY(0px)',
        transition: tilt.hovered
          ? 'transform 120ms ease-out, box-shadow 220ms ease, border-color 220ms ease'
          : 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 300ms ease, border-color 300ms ease',
      }}
      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-[#15171c] text-[#f4f1ea] will-change-transform ${
        isSelectedProduct
          ? 'border-[#c6b69b] shadow-[0_24px_48px_-18px_rgba(0,0,0,0.85)] ring-1 ring-[#c6b69b]/40'
          : 'border-[#272a32] hover:border-[#c6b69b]/60 hover:shadow-[0_28px_54px_-18px_rgba(0,0,0,0.9)]'
      }`}
    >
      {/* Subtle dynamic luxury sheen tracking cursor */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(244, 241, 234, 0.08), transparent 58%)`,
        }}
      />

      {/* Visual Garment Pedestal Stage */}
      <div
        onClick={onViewDetails}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onViewDetails();
          }
        }}
        aria-label={`View details for ${product.name}`}
        className="relative flex h-60 cursor-pointer items-center justify-center overflow-hidden bg-gradient-to-b from-[#1f2229] via-[#181a20] to-[#131519] px-4 pt-4 pb-8"
      >
        {/* Subtle warm top spotlight glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-8 top-0 h-20 rounded-full bg-[#e6c99b]/10 blur-2xl"
        />

        {product.badge && (
          <span className="absolute top-3 left-3 rounded-full border border-[#3a3d45] bg-[#121418]/90 px-2.5 py-0.5 text-[10px] font-semibold tracking-[0.16em] text-[#c6b69b] uppercase">
            {product.badge}
          </span>
        )}
        {isSelectedProduct && (
          <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-[#9e1b1b] px-2.5 py-0.5 text-[10px] font-semibold tracking-wider text-[#f4f1ea] uppercase">
            Selected
          </span>
        )}

        <GarmentPreview
          type={product.category}
          colorHex={selectedColor.hex}
          imageUrl={product.imageUrl}
          preserveOriginalColor={product.preserveOriginalColor}
          className="relative z-1 h-40 w-40 transition-transform duration-500 ease-out group-hover:scale-108"
        />

        {/* Quick View hint pill */}
        <span className="pointer-events-none absolute bottom-2 inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#0e0f12]/80 px-3 py-1 text-[10px] font-medium tracking-wider text-[#e8e3d9] uppercase opacity-0 backdrop-blur-md transition-opacity duration-300 group-hover:opacity-100">
          <Eye className="h-3 w-3 text-[#c6b69b]" />
          Inspect Piece
        </span>
      </div>

      {/* Product Metadata & Interactive Controls */}
      <div className="relative z-1 flex flex-1 flex-col border-t border-[#23262e] p-4">
        <div className="flex items-center justify-between text-[10px] font-semibold tracking-[0.18em] text-[#8d9096] uppercase">
          <span>
            {product.categoryLabel} ·{' '}
            {product.sleeve_type === 'half' ? 'Half Sleeve' : 'Full Sleeve'}
          </span>
          <span className="font-mono text-xs font-semibold tracking-normal text-[#f4f1ea]">
            PKR {product.price.toLocaleString()}
          </span>
        </div>

        <button
          type="button"
          onClick={onViewDetails}
          className="mt-1.5 cursor-pointer text-left font-editorial text-xl font-semibold tracking-wide text-[#f4f1ea] transition hover:text-[#c6b69b]"
        >
          {product.name}
        </button>
        <p className="mt-0.5 text-xs text-[#8d9096]">
          {product.fabric} · {product.fit}
        </p>

        {/* Color Swatches */}
        <div className="mt-4">
          <div className="flex items-center justify-between text-[11px]">
            <span className="tracking-wider text-[#8d9096] uppercase">
              Finish
            </span>
            <span className="font-medium text-[#e8e3d9]">
              {selectedColor.name}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {product.colors.map((color) => {
              const isSelected = color.hex === selectedColor.hex;
              const isOriginal = color.hex.toLowerCase() === 'original';
              return (
                <button
                  key={color.name}
                  type="button"
                  title={color.name}
                  aria-label={`Select color ${color.name}`}
                  onClick={() => onSelectColor(color)}
                  className={`h-5 w-5 cursor-pointer rounded-full border border-white/25 transition ${
                    isSelected
                      ? 'scale-115 ring-2 ring-[#c6b69b] ring-offset-2 ring-offset-[#15171c]'
                      : 'hover:scale-110'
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

        {/* Size Selector (5 Sizes: S - XXL) */}
        <div className="mt-4">
          <span className="text-[11px] tracking-wider text-[#8d9096] uppercase">
            Size
          </span>
          <div
            className={`mt-1.5 grid gap-1.5 ${
              product.sizes.length >= 5 ? 'grid-cols-5' : 'grid-cols-4'
            }`}
          >
            {product.sizes.map((size) => {
              const isSelected = size === selectedSize;
              return (
                <button
                  key={size}
                  type="button"
                  onClick={() => onSelectSize(size)}
                  className={`cursor-pointer rounded-lg border py-1 font-mono text-[11px] font-semibold transition ${
                    isSelected
                      ? 'border-[#f4f1ea] bg-[#f4f1ea] text-[#0e0f12]'
                      : 'border-[#2d3039] bg-[#1a1c22] text-[#c8c5bd] hover:border-[#c6b69b]'
                  }`}
                >
                  {size}
                </button>
              );
            })}
          </div>
        </div>

        {/* Actions: Quick Add to Bag + AR Try-On */}
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleQuickAdd}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
              addedFlash
                ? 'border-[#9e1b1b] bg-[#9e1b1b] text-[#f4f1ea]'
                : 'border-[#333640] bg-[#1b1d24] text-[#f4f1ea] hover:border-[#c6b69b]'
            }`}
          >
            {addedFlash ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Added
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
            onClick={onApplyTryOn}
            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#f4f1ea] px-3 py-2.5 text-xs font-bold text-[#0e0f12] transition hover:bg-[#c6b69b]"
          >
            <Camera className="h-3.5 w-3.5 text-[#9e1b1b]" />
            Try in AR
          </button>
        </div>
      </div>
    </article>
  );
}
