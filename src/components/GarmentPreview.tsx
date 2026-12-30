import { useEffect, useRef, useState } from 'react';
import {
  ensureGarmentPhotoLoaded,
  getBuiltInGarmentUrl,
  getPhotographicGarmentCanvas,
  isGarmentPhotoLoaded,
  preloadGarmentPhotos,
  subscribeGarmentPhotosLoaded,
} from '../ar/garmentPhotoAssets';
import type { GarmentType } from '../types/product';

interface GarmentPreviewProps {
  type: GarmentType;
  colorHex: string;
  imageUrl?: string;
  preserveOriginalColor?: boolean;
  className?: string;
}

function isLightColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.72;
}

export function GarmentPreview({
  type,
  colorHex,
  imageUrl,
  preserveOriginalColor = false,
  className = 'h-48 w-48',
}: GarmentPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [, setLoadTick] = useState(0);
  const photoReady = isGarmentPhotoLoaded(type, imageUrl);

  useEffect(() => {
    preloadGarmentPhotos();
    ensureGarmentPhotoLoaded(imageUrl || getBuiltInGarmentUrl(type));
    return subscribeGarmentPhotosLoaded(() => {
      setLoadTick((t) => t + 1);
    });
  }, [type, imageUrl]);

  useEffect(() => {
    if (!photoReady || !canvasRef.current) return;
    const src = getPhotographicGarmentCanvas(
      type,
      colorHex,
      imageUrl,
      preserveOriginalColor
    );
    const dst = canvasRef.current;
    const ctx = dst.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, dst.width, dst.height);
    ctx.drawImage(src, 0, 0, dst.width, dst.height);
  }, [photoReady, type, colorHex, imageUrl, preserveOriginalColor]);

  if (photoReady) {
    return (
      <canvas
        ref={canvasRef}
        width={480}
        height={480}
        role="img"
        aria-label={`${type} preview`}
        className={`${className} object-contain drop-shadow-sm`}
      />
    );
  }

  const light = isLightColor(colorHex);
  const outline = light ? 'rgba(15, 23, 42, 0.35)' : 'rgba(15, 23, 42, 0.45)';
  const shade = light ? 'rgba(15, 23, 42, 0.10)' : 'rgba(0, 0, 0, 0.18)';
  const highlight = light ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.12)';
  const stitch = light ? 'rgba(15, 23, 42, 0.25)' : 'rgba(255, 255, 255, 0.24)';

  return (
    <svg
      viewBox="0 0 240 240"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label={`${type} preview`}
    >
      {type === 'tshirt' && (
        <g>
          <path
            d="M84 42 C96 55, 144 55, 156 42 L182 54 L212 88 L188 112 L170 96 L170 202 L70 202 L70 96 L52 112 L28 88 L58 54 Z"
            fill={colorHex}
            stroke={outline}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M170 96 L170 202 L145 202 L145 64 L182 54 L212 88 L188 112 Z"
            fill={shade}
          />
          <path d="M72 60 L108 56 L92 140 L72 130 Z" fill={highlight} />
          <path
            d="M84 42 C96 57, 144 57, 156 42 C148 35, 92 35, 84 42 Z"
            fill={shade}
            stroke={outline}
            strokeWidth="1.5"
          />
          <path
            d="M82 46 C96 63, 144 63, 158 46"
            stroke={stitch}
            strokeWidth="1.5"
            strokeDasharray="3 2"
          />
          <line x1="72" y1="194" x2="168" y2="194" stroke={stitch} strokeWidth="1.4" strokeDasharray="3 2" />
        </g>
      )}
      {type === 'hoodie' && (
        <g>
          <path
            d="M86 52 C86 24, 154 24, 154 52 L182 62 L214 146 L192 156 L172 98 L170 198 L70 198 L68 98 L48 156 L26 146 L58 62 Z"
            fill={colorHex}
            stroke={outline}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M92 52 C92 32, 148 32, 148 52 C140 65, 100 65, 92 52 Z"
            fill={shade}
            stroke={outline}
            strokeWidth="1.5"
          />
          <path
            d="M84 142 L156 142 L162 178 L78 178 Z"
            fill={shade}
            stroke={stitch}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </g>
      )}
      {type === 'polo' && (
        <g>
          <path
            d="M86 44 L154 44 L182 56 L210 92 L186 114 L168 96 L168 202 L72 202 L72 96 L54 114 L30 92 L58 56 Z"
            fill={colorHex}
            stroke={outline}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M86 44 L106 68 L120 56 L134 68 L154 44 C142 36, 98 36, 86 44 Z"
            fill={highlight}
            stroke={outline}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </g>
      )}
      {type === 'shirt' && (
        <g>
          <path
            d="M88 44 L152 44 L184 58 L214 148 L190 158 L170 98 L172 198 L68 198 L70 98 L50 158 L26 148 L56 58 Z"
            fill={colorHex}
            stroke={outline}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M86 44 L106 68 L120 56 L134 68 L154 44 C142 36, 98 36, 86 44 Z"
            fill={highlight}
            stroke={outline}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <line x1="120" y1="56" x2="120" y2="196" stroke={stitch} strokeWidth="1.6" strokeDasharray="3 3" />
        </g>
      )}
      {type === 'jacket' && (
        <g>
          <path
            d="M88 44 L152 44 L184 58 L214 148 L190 158 L170 98 L172 198 L68 198 L70 98 L50 158 L26 148 L56 58 Z"
            fill={colorHex}
            stroke={outline}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <line x1="120" y1="51" x2="120" y2="196" stroke={light ? '#334155' : '#CBD5E1'} strokeWidth="2.4" />
        </g>
      )}
    </svg>
  );
}
