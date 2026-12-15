import { useMemo, useState } from 'react';
import { Camera, Search, Shirt, Sparkles } from 'lucide-react';
import { ProductCard } from './components/ProductCard';
import { TryOnStudioModal } from './components/TryOnStudioModal';
import { PRODUCTS } from './data/products';
import type { CategoryFilter, ColorOption } from './types/product';

const CATEGORIES: { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'All Items' },
  { id: 'tshirt', label: 'T-Shirts' },
  { id: 'hoodie', label: 'Hoodies' },
  { id: 'polo', label: 'Polos' },
  { id: 'jacket', label: 'Jackets' },
];

export function App() {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('all');

  const [selectedColors, setSelectedColors] = useState<Record<string, ColorOption>>(() =>
    Object.fromEntries(PRODUCTS.map((p) => [p.id, p.colors[0]]))
  );

  const [selectedSizes, setSelectedSizes] = useState<Record<string, string>>(() =>
    Object.fromEntries(PRODUCTS.map((p) => [p.id, 'M']))
  );

  const [tryOnProductId, setTryOnProductId] = useState<string | null>(null);

  const filteredProducts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return PRODUCTS.filter((product) => {
      const matchesCategory =
        activeCategory === 'all' || product.category === activeCategory;
      const matchesQuery =
        query === '' ||
        product.name.toLowerCase().includes(query) ||
        product.categoryLabel.toLowerCase().includes(query) ||
        product.fabric.toLowerCase().includes(query);
      return matchesCategory && matchesQuery;
    });
  }, [activeCategory, searchQuery]);

  const activeTryOnProduct = useMemo(
    () => PRODUCTS.find((p) => p.id === tryOnProductId) ?? null,
    [tryOnProductId]
  );

  const handleSelectColor = (productId: string, color: ColorOption) => {
    setSelectedColors((prev) => ({ ...prev, [productId]: color }));
  };

  const handleSelectSize = (productId: string, size: string) => {
    setSelectedSizes((prev) => ({ ...prev, [productId]: size }));
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Shirt className="h-5 w-5" />
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-slate-900">
                VTON Studio
              </span>
              <span className="block text-[11px] font-medium text-slate-500">
                Web AR Virtual Try-On MVP
              </span>
            </div>
          </div>

          <div className="flex flex-1 items-center justify-end gap-3 sm:max-w-md">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search T-shirt, hoodie, polo..."
                aria-label="Search clothing products"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder-slate-400 transition focus:border-teal-600 focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setTryOnProductId(PRODUCTS[0].id)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-teal-600 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-teal-700"
            >
              <Camera className="h-4 w-4" />
              <span className="hidden sm:inline">Try-On Studio</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
        {/* Hero / Header Strip */}
        <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-6 md:flex-row md:items-end">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-700 ring-1 ring-teal-600/20">
              <Sparkles className="h-3.5 w-3.5" />
              Browser-Based AR · Zero App Install
            </div>
            <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Select a Garment &amp; Try It On Live
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              Pick a clothing item, customize its color and size, and click{' '}
              <span className="font-semibold text-slate-800">Apply / Try On</span> to launch
              the in-browser camera stage.
            </p>
          </div>

          {/* Category Filter Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {CATEGORIES.map((category) => {
              const count =
                category.id === 'all'
                  ? PRODUCTS.length
                  : PRODUCTS.filter((p) => p.category === category.id).length;
              const isSelected = activeCategory === category.id;
              return (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => setActiveCategory(category.id)}
                  className={`cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    isSelected
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {category.label} ({count})
                </button>
              );
            })}
          </div>
        </section>

        {/* Product Grid */}
        {filteredProducts.length > 0 ? (
          <section
            aria-label="Clothing catalog"
            className="mt-7 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4"
          >
            {filteredProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                selectedColor={selectedColors[product.id] ?? product.colors[0]}
                selectedSize={selectedSizes[product.id] ?? 'M'}
                isActiveInTryOn={tryOnProductId === product.id}
                onSelectColor={(color) => handleSelectColor(product.id, color)}
                onSelectSize={(size) => handleSelectSize(product.id, size)}
                onApplyTryOn={() => setTryOnProductId(product.id)}
              />
            ))}
          </section>
        ) : (
          <div className="mt-12 rounded-2xl border border-dashed border-slate-300 bg-white py-14 text-center">
            <p className="text-sm font-semibold text-slate-800">
              No garments match &ldquo;{searchQuery}&rdquo;
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setActiveCategory('all');
              }}
              className="mt-3 cursor-pointer rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Reset Filters
            </button>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 py-4 text-xs text-slate-500 sm:flex-row sm:px-6">
          <span>DHA Suffa University · BS Artificial Intelligence FYP MVP</span>
          <span>Step 1: Mini Storefront &amp; Live Camera Stage</span>
        </div>
      </footer>

      {/* Live Try-On Studio Modal */}
      {activeTryOnProduct && (
        <TryOnStudioModal
          products={PRODUCTS}
          activeProduct={activeTryOnProduct}
          selectedColors={selectedColors}
          selectedSizes={selectedSizes}
          onSelectProduct={(id) => setTryOnProductId(id)}
          onSelectColor={handleSelectColor}
          onSelectSize={handleSelectSize}
          onClose={() => setTryOnProductId(null)}
        />
      )}
    </div>
  );
}

export default App;
