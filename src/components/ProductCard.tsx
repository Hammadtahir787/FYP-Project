import { Camera, Check } from 'lucide-react';
import type { ColorOption, Product } from '../types/product';
import { GarmentPreview } from './GarmentPreview';

interface ProductCardProps {
  product: Product;
  selectedColor: ColorOption;
  selectedSize: string;
  isActiveInTryOn: boolean;
  onSelectColor: (color: ColorOption) => void;
  onSelectSize: (size: string) => void;
  onApplyTryOn: () => void;
}

export function ProductCard({
  product,
  selectedColor,
  selectedSize,
  isActiveInTryOn,
  onSelectColor,
  onSelectSize,
  onApplyTryOn,
}: ProductCardProps) {
  return (
    <article
      className={`group flex flex-col overflow-hidden rounded-2xl border bg-white transition duration-200 ${
        isActiveInTryOn
          ? 'border-teal-600 ring-2 ring-teal-600/20 shadow-md'
          : 'border-slate-200 hover:border-slate-300 hover:shadow-md'
      }`}
    >
      {/* Visual Garment Stage */}
      <div className="relative flex h-56 items-center justify-center bg-gradient-to-b from-slate-100 to-slate-50 px-4 pt-6 pb-4">
        {product.badge && (
          <span className="absolute top-3 left-3 rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-slate-700 shadow-xs ring-1 ring-slate-200/80">
            {product.badge}
          </span>
        )}
        {isActiveInTryOn && (
          <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-teal-600 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-xs">
            <Check className="h-3 w-3" />
            Active
          </span>
        )}
        <GarmentPreview
          type={product.category}
          colorHex={selectedColor.hex}
          className="h-44 w-44 transition-transform duration-300 group-hover:scale-105"
        />
      </div>

      {/* Product Info & Controls */}
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-center justify-between text-xs font-medium text-slate-500">
          <span className="uppercase tracking-wider">{product.categoryLabel}</span>
          <span className="font-semibold text-slate-900">
            PKR {product.price.toLocaleString()}
          </span>
        </div>

        <h3 className="mt-1 text-base font-semibold text-slate-900">
          {product.name}
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          {product.fabric} · {product.fit}
        </p>

        {/* Color Swatches */}
        <div className="mt-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-600">Color</span>
            <span className="text-slate-500">{selectedColor.name}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {product.colors.map((color) => {
              const isSelected = color.hex === selectedColor.hex;
              return (
                <button
                  key={color.name}
                  type="button"
                  title={color.name}
                  aria-label={`Select color ${color.name}`}
                  onClick={() => onSelectColor(color)}
                  className={`h-6 w-6 cursor-pointer rounded-full border border-slate-300 transition ${
                    isSelected
                      ? 'scale-110 ring-2 ring-slate-900 ring-offset-2'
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
          <span className="text-xs font-medium text-slate-600">Size</span>
          <div className="mt-1.5 grid grid-cols-4 gap-1.5">
            {product.sizes.map((size) => {
              const isSelected = size === selectedSize;
              return (
                <button
                  key={size}
                  type="button"
                  onClick={() => onSelectSize(size)}
                  className={`cursor-pointer rounded-lg border py-1 text-xs font-semibold transition ${
                    isSelected
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
                  }`}
                >
                  {size}
                </button>
              );
            })}
          </div>
        </div>

        {/* Apply / Try On CTA */}
        <button
          type="button"
          onClick={onApplyTryOn}
          className="mt-5 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-700 active:scale-[0.99]"
        >
          <Camera className="h-4 w-4" />
          Apply / Try On
        </button>
      </div>
    </article>
  );
}
