import type { GarmentType, Product } from '../types/product.ts';

export const DEFAULT_CATALOG_SIZES = ['S', 'M', 'L', 'XL', 'XXL'];

export const UPPER_BODY_CATEGORY_LABELS: Record<GarmentType, string> = {
  tshirt: 'T-Shirt',
  hoodie: 'Hoodie',
  polo: 'Polo',
  jacket: 'Jacket',
};

export interface UpperBodyDropdownOption {
  id:
    | 'tshirt'
    | 'shirt'
    | 'jacket'
    | 'hoodie'
    | 'sweatshirt'
    | 'sweater'
    | 'polo'
    | 'other';
  label: string;
  baseCategory: GarmentType;
  defaultSleeve: 'half' | 'full';
}

export const UPPER_BODY_DROPDOWN_OPTIONS: UpperBodyDropdownOption[] = [
  { id: 'tshirt', label: 'T-Shirt', baseCategory: 'tshirt', defaultSleeve: 'half' },
  { id: 'shirt', label: 'Shirt', baseCategory: 'polo', defaultSleeve: 'full' },
  { id: 'jacket', label: 'Jacket', baseCategory: 'jacket', defaultSleeve: 'full' },
  { id: 'hoodie', label: 'Hoodie', baseCategory: 'hoodie', defaultSleeve: 'full' },
  {
    id: 'sweatshirt',
    label: 'Sweatshirt',
    baseCategory: 'tshirt',
    defaultSleeve: 'full',
  },
  { id: 'sweater', label: 'Sweater', baseCategory: 'tshirt', defaultSleeve: 'full' },
  { id: 'polo', label: 'Polo Shirt', baseCategory: 'polo', defaultSleeve: 'half' },
  {
    id: 'other',
    label: 'Other Upper-Body Clothing',
    baseCategory: 'tshirt',
    defaultSleeve: 'half',
  },
];

export const PRODUCTS: Product[] = [
  {
    id: 'essential-crew-tshirt',
    name: 'Essential Crewneck T-Shirt',
    category: 'tshirt',
    categoryLabel: 'T-Shirt',
    sleeve_type: 'half',
    price: 2490,
    fabric: '100% Combed Cotton',
    fit: 'Regular Fit',
    description:
      'Everyday heavyweight tee with a structured ribbed neckline and clean drape calibrated for upper-body AR overlay.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'AR Ready',
    colors: [
      { name: 'Midnight Black', hex: '#18181B' },
      { name: 'Crisp White', hex: '#F8FAFC' },
      { name: 'Ocean Navy', hex: '#1E3A5F' },
      { name: 'Olive Moss', hex: '#4B5E40' },
      { name: 'Crimson Red', hex: '#991B1B' },
    ],
  },
  {
    id: 'heavyweight-fleece-hoodie',
    name: 'Heavyweight Fleece Hoodie',
    category: 'hoodie',
    categoryLabel: 'Hoodie',
    sleeve_type: 'full',
    price: 5490,
    fabric: '380 GSM Brushed Fleece',
    fit: 'Relaxed Fit',
    description:
      'Structured double-lined hood, kangaroo pocket, and ribbed cuffs for cozy streetwear try-on.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'Popular',
    colors: [
      { name: 'Charcoal Slate', hex: '#334155' },
      { name: 'Heather Gray', hex: '#94A3B8' },
      { name: 'Deep Emerald', hex: '#065F46' },
      { name: 'Burgundy Wine', hex: '#7F1D1D' },
      { name: 'Sand Beige', hex: '#D6C7B2' },
    ],
  },
  {
    id: 'classic-pique-polo',
    name: 'Classic Piqué Polo',
    category: 'polo',
    categoryLabel: 'Polo',
    sleeve_type: 'half',
    price: 3290,
    fabric: 'Breathable Cotton Piqué',
    fit: 'Tailored Fit',
    description:
      'Smart-casual collared silhouette with a two-button placket and clean shoulder line.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'AR Ready',
    colors: [
      { name: 'Royal Navy', hex: '#1E3A8A' },
      { name: 'Ivory White', hex: '#FAF8F5' },
      { name: 'Pine Green', hex: '#14532D' },
      { name: 'Terracotta', hex: '#B45309' },
      { name: 'Sky Blue', hex: '#38BDF8' },
    ],
  },
  {
    id: 'urban-bomber-jacket',
    name: 'Urban Bomber Jacket',
    category: 'jacket',
    categoryLabel: 'Jacket',
    sleeve_type: 'full',
    price: 7990,
    fabric: 'Water-Repellent Nylon Twill',
    fit: 'Structured Fit',
    description:
      'Clean-cut bomber featuring ribbed stand collar, full front zipper, and angled welt pockets.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'New',
    colors: [
      { name: 'Jet Black', hex: '#111827' },
      { name: 'Army Olive', hex: '#3F4F3A' },
      { name: 'Espresso Brown', hex: '#4A3728' },
      { name: 'Steel Blue', hex: '#334E68' },
    ],
  },
];
