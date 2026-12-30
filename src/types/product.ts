export type GarmentType = 'tshirt' | 'shirt' | 'hoodie' | 'polo' | 'jacket';

export type SleeveType = 'half' | 'full';

export type RecommendedSize = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL';

export type CategoryFilter = 'all' | GarmentType;

export interface ColorOption {
  name: string;
  hex: string;
}

export interface Product {
  id: string;
  name: string;
  category: GarmentType;
  categoryLabel: string;
  sleeve_type: SleeveType;
  price: number;
  fabric: string;
  fit: string;
  description: string;
  sizes: string[];
  colors: ColorOption[];
  badge?: string;
  imageUrl?: string;
  preserveOriginalColor?: boolean;
  isTemporaryDrop?: boolean;
}
