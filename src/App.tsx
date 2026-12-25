import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminPanelModal } from './components/AdminPanelModal';
import { DropGarmentModal } from './components/DropGarmentModal';
import { ProductDetailModal } from './components/ProductDetailModal';
import {
  Storefront3DStage,
  type BagItem,
  type StorefrontLayout,
} from './components/Storefront3DStage';
import { TryOnStudioModal } from './components/TryOnStudioModal';
import { PRODUCTS } from './data/products';
import type { CategoryFilter, ColorOption, Product } from './types/product';

function isAdminPathname(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return normalized === '/admin';
}

export function App() {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  const [catalogProducts, setCatalogProducts] = useState<Product[]>(PRODUCTS);
  const [droppedGarment, setDroppedGarment] = useState<Product | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('all');
  const [viewLayout, setViewLayout] = useState<StorefrontLayout>('rail');
  const [bag, setBag] = useState<BagItem[]>([]);

  const [showDropModal, setShowDropModal] = useState(false);
  const [dropInitialDataUrl, setDropInitialDataUrl] = useState<string | null>(
    null
  );
  const [detailProductId, setDetailProductId] = useState<string | null>(null);

  const [selectedColors, setSelectedColors] = useState<
    Record<string, ColorOption>
  >(() => Object.fromEntries(PRODUCTS.map((p) => [p.id, p.colors[0]])));

  const [selectedSizes, setSelectedSizes] = useState<Record<string, string>>(
    () => Object.fromEntries(PRODUCTS.map((p) => [p.id, 'M']))
  );

  const [tryOnProductId, setTryOnProductId] = useState<string | null>(null);

  const syncSelectionsForCatalog = useCallback((items: Product[]) => {
    setSelectedColors((prev) => {
      const next = { ...prev };
      for (const item of items) {
        const current = next[item.id];
        const valid =
          current && item.colors.some((c) => c.hex === current.hex);
        if (!valid) {
          next[item.id] = item.colors[0] ?? {
            name: 'Original Print',
            hex: 'original',
          };
        }
      }
      return next;
    });

    setSelectedSizes((prev) => {
      const next = { ...prev };
      for (const item of items) {
        if (!next[item.id] || !item.sizes.includes(next[item.id])) {
          next[item.id] = item.sizes.includes('M')
            ? 'M'
            : (item.sizes[0] ?? 'M');
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Load persisted catalog from Vite catalog API on startup
  useEffect(() => {
    let cancelled = false;
    void fetch('/api/catalog')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; products?: Product[] } | null) => {
        if (cancelled || !data?.ok || !Array.isArray(data.products)) return;
        setCatalogProducts(data.products);
        syncSelectionsForCatalog(data.products);
      })
      .catch(() => {
        // Fall back gracefully to bundled PRODUCTS
      });
    return () => {
      cancelled = true;
    };
  }, [syncSelectionsForCatalog]);

  const filteredProducts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return catalogProducts.filter((product) => {
      const matchesCategory =
        activeCategory === 'all' || product.category === activeCategory;
      const matchesQuery =
        query === '' ||
        product.name.toLowerCase().includes(query) ||
        product.categoryLabel.toLowerCase().includes(query) ||
        product.fabric.toLowerCase().includes(query);
      return matchesCategory && matchesQuery;
    });
  }, [activeCategory, catalogProducts, searchQuery]);

  const studioProducts = useMemo(() => {
    return droppedGarment
      ? [droppedGarment, ...catalogProducts]
      : catalogProducts;
  }, [catalogProducts, droppedGarment]);

  const activeDetailProduct = useMemo(
    () => studioProducts.find((p) => p.id === detailProductId) ?? null,
    [detailProductId, studioProducts]
  );

  const relatedForDetail = useMemo(() => {
    if (!activeDetailProduct) return [];
    return catalogProducts.filter((p) => p.id !== activeDetailProduct.id);
  }, [activeDetailProduct, catalogProducts]);

  const activeTryOnProduct = useMemo(
    () => studioProducts.find((p) => p.id === tryOnProductId) ?? null,
    [studioProducts, tryOnProductId]
  );

  const handleSelectColor = (productId: string, color: ColorOption) => {
    setSelectedColors((prev) => ({ ...prev, [productId]: color }));
  };

  const handleSelectSize = (productId: string, size: string) => {
    setSelectedSizes((prev) => ({ ...prev, [productId]: size }));
  };

  const handleAddToBag = (
    product: Product,
    color: ColorOption,
    size: string
  ) => {
    setBag((prev) => [
      ...prev,
      {
        id: `${product.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        productId: product.id,
        name: product.name,
        colorName: color.name,
        colorHex: color.hex,
        size,
        price: product.price,
      },
    ]);
  };

  const handleRemoveFromBag = (bagItemId: string) => {
    setBag((prev) => prev.filter((item) => item.id !== bagItemId));
  };

  const handleCatalogUpdated = (nextProducts: Product[]) => {
    setCatalogProducts(nextProducts);
    syncSelectionsForCatalog(nextProducts);
  };

  const handleOpenDropModal = (initialRawDataUrl?: string | null) => {
    setDropInitialDataUrl(initialRawDataUrl ?? null);
    setShowDropModal(true);
  };

  const handleApplyDroppedGarment = (product: Product) => {
    setDroppedGarment(product);
    setSelectedColors((prev) => ({
      ...prev,
      [product.id]: product.colors[0],
    }));
    setSelectedSizes((prev) => ({
      ...prev,
      [product.id]: 'M',
    }));
    setShowDropModal(false);
    setDropInitialDataUrl(null);
    setTryOnProductId(product.id);
  };

  const handleExitAdminRoute = () => {
    window.history.pushState(null, '', '/');
    setPathname('/');
  };

  if (isAdminPathname(pathname)) {
    return (
      <div className="min-h-screen bg-[#0e0f12]">
        <AdminPanelModal
          products={catalogProducts}
          onCatalogUpdated={handleCatalogUpdated}
          onClose={handleExitAdminRoute}
        />
      </div>
    );
  }

  return (
    <>
      <Storefront3DStage
        products={filteredProducts}
        allProductsCount={catalogProducts.length}
        activeCategory={activeCategory}
        searchQuery={searchQuery}
        selectedColors={selectedColors}
        selectedSizes={selectedSizes}
        viewLayout={viewLayout}
        bag={bag}
        onAddToBag={handleAddToBag}
        onRemoveFromBag={handleRemoveFromBag}
        onChangeViewLayout={setViewLayout}
        onChangeCategory={setActiveCategory}
        onChangeSearchQuery={setSearchQuery}
        onSelectColor={handleSelectColor}
        onSelectSize={handleSelectSize}
        onOpenProductDetail={(productId) => setDetailProductId(productId)}
        onApplyTryOn={(productId) => setTryOnProductId(productId)}
        onOpenDropModal={handleOpenDropModal}
      />

      {/* Immersive Product Detail View */}
      {activeDetailProduct && (
        <ProductDetailModal
          product={activeDetailProduct}
          relatedProducts={relatedForDetail}
          selectedColors={selectedColors}
          selectedSizes={selectedSizes}
          onSelectProduct={(id) => setDetailProductId(id)}
          onSelectColor={handleSelectColor}
          onSelectSize={handleSelectSize}
          onAddToBag={handleAddToBag}
          onApplyTryOn={(id) => setTryOnProductId(id)}
          onClose={() => setDetailProductId(null)}
        />
      )}

      {/* Drag & Drop External Shirt Modal */}
      {showDropModal && (
        <DropGarmentModal
          initialRawDataUrl={dropInitialDataUrl}
          onApplyDroppedGarment={handleApplyDroppedGarment}
          onClose={() => {
            setShowDropModal(false);
            setDropInitialDataUrl(null);
          }}
        />
      )}

      {/* Live AR Try-On Studio Modal (Stage 2) */}
      {activeTryOnProduct && (
        <TryOnStudioModal
          products={studioProducts}
          activeProduct={activeTryOnProduct}
          selectedColors={selectedColors}
          selectedSizes={selectedSizes}
          onSelectProduct={(id) => setTryOnProductId(id)}
          onSelectColor={handleSelectColor}
          onSelectSize={handleSelectSize}
          onApplyDroppedGarment={handleApplyDroppedGarment}
          onOpenDropModal={() => handleOpenDropModal(null)}
          onClose={() => setTryOnProductId(null)}
        />
      )}
    </>
  );
}

export default App;
