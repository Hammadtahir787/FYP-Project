import { useMemo, useState } from 'react';
import { Storefront3DStage } from './components/Storefront3DStage';
import { TryOnStudioModal } from './components/TryOnStudioModal';
import { PRODUCTS } from './data/products';
import type { CategoryFilter, ColorOption } from './types/product';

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
    <>
      <Storefront3DStage
        products={filteredProducts}
        allProductsCount={PRODUCTS.length}
        activeCategory={activeCategory}
        searchQuery={searchQuery}
        selectedColors={selectedColors}
        selectedSizes={selectedSizes}
        onChangeCategory={setActiveCategory}
        onChangeSearchQuery={setSearchQuery}
        onSelectColor={handleSelectColor}
        onSelectSize={handleSelectSize}
        onApplyTryOn={(productId) => setTryOnProductId(productId)}
      />

      {/* Live AR Try-On Studio Modal (Stage 2) */}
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
    </>
  );
}

export default App;
