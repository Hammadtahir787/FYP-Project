import type { GarmentType, Product } from '../types/product.ts';

export const DEFAULT_CATALOG_SIZES = ['S', 'M', 'L', 'XL', 'XXL'];

export const UPPER_BODY_CATEGORY_LABELS: Record<GarmentType, string> = {
  tshirt: 'T-Shirt',
  shirt: 'Shirt',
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
  { id: 'shirt', label: 'Shirt', baseCategory: 'shirt', defaultSleeve: 'full' },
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
    id: 'oxford-button-shirt',
    name: 'Oxford Button-Down Shirt',
    category: 'shirt',
    categoryLabel: 'Shirt',
    sleeve_type: 'full',
    price: 4490,
    fabric: '100% Cotton Oxford Weave',
    fit: 'Tailored Fit',
    description:
      'Crisp long-sleeve button-down Oxford shirt with a structured spread collar, chest pocket, and tailored cuffs.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'New',
    imageUrl: '/garments/shirt.png',
    preserveOriginalColor: false,
    colors: [
      { name: 'Crisp White', hex: '#F8FAFC' },
      { name: 'Powder Blue', hex: '#93C5FD' },
      { name: 'Charcoal Slate', hex: '#334155' },
      { name: 'Sage Olive', hex: '#5C6F58' },
      { name: 'Navy Ink', hex: '#1E293B' },
    ],
  },
  {
    id: 'cuban-camp-shirt',
    name: 'Relaxed Cuban Camp Shirt',
    category: 'shirt',
    categoryLabel: 'Shirt',
    sleeve_type: 'half',
    price: 3690,
    fabric: 'Linen-Cotton Resort Slub',
    fit: 'Relaxed Fit',
    description:
      'Warm-weather short-sleeve camp-collar shirt featuring an effortless open neckline, full button front, and straight hem.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'Popular',
    imageUrl: '/garments/camp-shirt.png',
    preserveOriginalColor: false,
    colors: [
      { name: 'Sand Ecru', hex: '#DFD3C3' },
      { name: 'Onyx Black', hex: '#1C1917' },
      { name: 'Terracotta Clay', hex: '#9A4A35' },
      { name: 'Coastal Slate', hex: '#475569' },
      { name: 'Olive Leaf', hex: '#4B5E40' },
    ],
  },
  {
    id: 'waffle-henley-shirt',
    name: 'Waffle-Knit Henley Shirt',
    category: 'shirt',
    categoryLabel: 'Shirt',
    sleeve_type: 'full',
    price: 3490,
    fabric: 'Textured Cotton Waffle',
    fit: 'Slim Regular Fit',
    description:
      'Breathable textured waffle-knit long sleeve finished with a signature three-button Henley placket and ribbed cuffs.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'AR Ready',
    imageUrl: '/garments/henley-shirt.png',
    preserveOriginalColor: false,
    colors: [
      { name: 'Charcoal Heather', hex: '#3F444E' },
      { name: 'Stone Oatmeal', hex: '#D6CFC4' },
      { name: 'Navy Marine', hex: '#1E3A5F' },
      { name: 'Forest Moss', hex: '#2F4838' },
      { name: 'Burgundy Wine', hex: '#7F1D1D' },
    ],
  },
  {
    id: 'heavyweight-pocket-tee',
    name: 'Heavyweight Boxy Pocket Tee',
    category: 'tshirt',
    categoryLabel: 'T-Shirt',
    sleeve_type: 'half',
    price: 2890,
    fabric: '290 GSM Ring-Spun Jersey',
    fit: 'Boxy Drop Fit',
    description:
      'Substantial boxy-cut jersey tee elevated with a bar-tacked chest patch pocket and structured collar rib.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'New',
    imageUrl: '/garments/pocket-tee.png',
    preserveOriginalColor: false,
    colors: [
      { name: 'Smoked Charcoal', hex: '#27272A' },
      { name: 'Bone Cream', hex: '#EFECE6' },
      { name: 'Espresso Brown', hex: '#4A3728' },
      { name: 'Steel Slate', hex: '#475569' },
      { name: 'Oxblood Red', hex: '#7F1D1D' },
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
    id: 'french-terry-sweatshirt',
    name: 'French Terry Crew Sweatshirt',
    category: 'hoodie',
    categoryLabel: 'Sweatshirt',
    sleeve_type: 'full',
    price: 4690,
    fabric: '360 GSM Loopback Terry',
    fit: 'Relaxed Fit',
    description:
      'Clean crewneck pullover crafted from loopback French terry with heritage V-stitch neck gusset and ribbed hem.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'AR Ready',
    imageUrl: '/garments/crewneck-sweatshirt.png',
    preserveOriginalColor: false,
    colors: [
      { name: 'Ash Heather', hex: '#9CA3AF' },
      { name: 'Pitch Black', hex: '#18181B' },
      { name: 'Midnight Navy', hex: '#172554' },
      { name: 'Sage Green', hex: '#526352' },
      { name: 'Warm Cocoa', hex: '#5C4438' },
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
    id: 'heavy-twill-overshirt',
    name: 'Heavy Twill Work Overshirt',
    category: 'jacket',
    categoryLabel: 'Overshirt',
    sleeve_type: 'full',
    price: 6490,
    fabric: 'Brushed Cotton Twill',
    fit: 'Structured Fit',
    description:
      'Layered outerwear shirt-jacket featuring matte horn buttons, twin flap utility chest pockets, and structured cuffs.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'New',
    imageUrl: '/garments/twill-overshirt.png',
    preserveOriginalColor: false,
    colors: [
      { name: 'Field Khaki', hex: '#9C8D74' },
      { name: 'Slate Charcoal', hex: '#27292E' },
      { name: 'Deep Navy', hex: '#1E293B' },
      { name: 'Olive Drab', hex: '#3F4F3A' },
      { name: 'Rust Brown', hex: '#7C3E26' },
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
