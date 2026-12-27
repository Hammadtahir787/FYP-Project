# FYP Project Analysis — VTON Atelier

> **Single Source of Truth:** Every module, technology, model, endpoint, and behavior documented below is extracted strictly from the current workspace source code (`src/`, `server/`, `package.json`, `vite.config.ts`, `render.yaml`, `vercel.json`, `README.md`, and `data/catalog.json`).

---

## 1. Project Identity & Scope

| Attribute | Verified Value |
| :--- | :--- |
| **Official Project Name** | **VTON Atelier** (*Virtual Try-On Studio — 3D Fashion Showroom & Smart Tailor AR*) |
| **Package / Project Scope** | `frontend` (FYP-1: Upper-Body Garments Only — `tshirt`, `polo`, `hoodie`, `jacket`) |
| **Project Objective** | Deliver a browser-based luxury 3D fashion showroom and real-time virtual garment try-on platform combining interactive Three.js 3D garment presentation, automated waist-up body sizing (**Smart Tailor**), live WebGL/MediaPipe cloth overlay, external garment image importing via a hardened SSRF-safe proxy, and optional cloud generative AI try-on. |
| **Target Users** | 1. **Online Apparel Shoppers** (browsing in 3D, checking tailored size recommendations, trying shirts via live webcam or uploaded photo)<br>2. **Store / Catalog Administrators** (managing upper-body catalog entries and custom images via the passcode-protected `/admin` route) |

---

## 2. Core Functionality (Implemented vs. Planned)

### Implemented Modules
1. **Interactive 3D Showroom Storefront** ([Storefront3DStage.tsx](file:///d:/FYP/frontend/src/components/Storefront3DStage.tsx), [storefront3dScene.ts](file:///d:/FYP/frontend/src/ar/storefront3dScene.ts)):
   - **3D Hanging Product Rail**: Brushed gunmetal rail, curved hangers, depth-projected garments, hanging swing & tag spring physics, hover raycasting, drag/wheel navigation, and a living architectural backdrop (Ken Burns breathing, cursor + rail counter-parallax, volumetric spotlight sweep, 3D champagne dust motes). Dismissible floating garment details card with automatic restore on garment change.
   - **360° Piece Inspector**: Zoomed Three.js garment inspection with manual 360° drag rotation, colorway swatch updates, size selection (`S`–`XXL`), Bag addition, and direct AR launch.
   - **3D Perspective Catalog Grid & Product Detail Dossier** ([ProductCard.tsx](file:///d:/FYP/frontend/src/components/ProductCard.tsx), [ProductDetailModal.tsx](file:///d:/FYP/frontend/src/components/ProductDetailModal.tsx)): Mouse-following 3D card tilt, GSAP rail-to-grid transitions, category filter (`All`, `T-Shirts`, `Hoodies`, `Polos`, `Jackets`), sorting (`Featured`, `Price`, `Name`), search, slide-over Shopping Bag drawer, and detailed modal with related pieces.
2. **3-Stage Smart Tailor AR Try-On Studio** ([TryOnStudioModal.tsx](file:///d:/FYP/frontend/src/components/TryOnStudioModal.tsx), [smartTailor.ts](file:///d:/FYP/frontend/src/ar/smartTailor.ts)):
   - **Stage 1 (`POSTURE_CHECK`)**: Waist-up upper-body posture gate checking visibility of Shoulders (`11`, `12` ≥ 0.55) and Waist (`23`, `24` ≥ 0.45), in-frame bounds, and upright upper-body alignment (`rollAngle`, torso height).
   - **Stage 2 (`BODY_MEASUREMENT`)**: Stabilized 3-second (`≥ 30` frames, `650 ms` dip tolerance) averaging of shoulder span, torso height, and `cm_per_px` calibration (Nose-to-Ankle `0.93` scale or Head/Eye-width fallback) → locks `recommended_size` (`XS`, `S`, `M`, `L`, `XL`, `XXL`) using `1.12x` outer-deltoid correction.
   - **Stage 3 (`TRY_ON`)**: Sleeve-aware (`half` terminates at `72%` upper-arm vector; `full` bends at `shoulder → elbow → wrist`) & size-proportional (`1.08x` tailored, `1.18x` loose, `0.98x` snug warning) live garment rendering via **3D Volumetric WebGL** ([ThreeGarmentScene](file:///d:/FYP/frontend/src/ar/threeGarmentScene.ts), [garmentMeshes.ts](file:///d:/FYP/frontend/src/ar/garmentMeshes.ts)) or **2D Piecewise Affine Warp** ([garmentWarp.ts](file:///d:/FYP/frontend/src/ar/garmentWarp.ts), [overlay2d.ts](file:///d:/FYP/frontend/src/ar/overlay2d.ts)) composited with **MediaPipe Image Segmentation** foreground occlusion & lighting matching ([liveClothReplacer.ts](file:///d:/FYP/frontend/src/ar/liveClothReplacer.ts)).
3. **HD Generative AI Photo Try-On** ([openSourceVton.ts](file:///d:/FYP/frontend/src/ar/openSourceVton.ts), [vtonProxy.ts](file:///d:/FYP/frontend/server/vtonProxy.ts), [aiGarmentExtractor.ts](file:///d:/FYP/frontend/src/ar/aiGarmentExtractor.ts)):
   - Captures person webcam/photo frame + catalog garment image and invokes Hugging Face Gradio Spaces (`IDM-VTON`, `Leffa`, `Qwen-Image-Edit Lightning`, `FLUX.1 Kontext`) via IPv4-preferred server proxy (`POST /api/vton`). Can also extract & bake the AI-synthesized garment back into live 3D tracking (`extractAiGarmentLayer`).
4. **Universal External Garment Importer & Secure Proxy** ([DropGarmentModal.tsx](file:///d:/FYP/frontend/src/components/DropGarmentModal.tsx), [externalGarment.ts](file:///d:/FYP/frontend/src/ar/externalGarment.ts), [imageProxy.ts](file:///d:/FYP/frontend/server/imageProxy.ts)):
   - Supports file upload, drag-and-drop from external sites, `Ctrl+V` clipboard bitmap/URL paste, and URL loading (including Google Images `/imgres` unwrapping) across 8 upper-body clothing styles.
   - Server-side `POST /api/image-proxy` enforces SSRF blocking, DNS pinning, redirect validation, decompression-bomb protection, `sharp` decoding/EXIF rotation/sRGB PNG conversion, and SHA-256 disk/memory caching.
   - Client-side edge flood-fill background removal and manual boundary trim sliders (`normalizeExternalGarmentImage`).
5. **Direct-Route Catalog Administration (`/admin`)** ([AdminPanelModal.tsx](file:///d:/FYP/frontend/src/components/AdminPanelModal.tsx), [catalogApi.ts](file:///d:/FYP/frontend/server/catalogApi.ts)):
   - Accessible exclusively via direct URL navigation to `/admin` (hidden from all storefront UI navbars/menus).
   - Passcode authentication (`POST /api/admin/verify`), full CRUD (`GET/POST/PUT/DELETE /api/catalog`) persisted in `data/catalog.json` with local image uploads saved to `public/uploads/`.

### Planned / Out-of-Scope Components (Explicitly Documented in Repo)
- **Lower-Body Virtual Try-On (Pants / Trousers)**: Explicitly deferred to **FYP-2** inside [catalogApi.ts](file:///d:/FYP/frontend/server/catalogApi.ts) validation error messages and FYP-1 project scope.
- **Persistent Cloud Database / Object Storage**: Currently persisted locally via JSON (`data/catalog.json`) and local filesystem (`public/uploads/`, `data/image-cache/`).

---

## 3. Input Sources & Output Results

- **Input Sources**:
  - Live WebRTC webcam stream (`getUserMedia`, client-side only) or uploaded person photo
  - User height parameter (`172.0 cm` default, `120–220 cm`) & selected size/color/category
  - Catalog garment assets (`/garments/*.png` + `*_normal.png`) or external garment files/URLs/clipboard (`JPEG`, `PNG`, `WebP`, `GIF`, `AVIF`) + custom GLB 3D models (`GLTFLoader`)
  - Admin credentials (`VTON_ADMIN_PASSCODE`) and catalog CRUD payloads
- **Output Results**:
  - Interactive 3D Hanging Showroom, 360° Garment Inspector, and Product Detail views
  - Quantized **Smart Tailor** measurement report (`Shoulder Width (cm)` + locked `Recommended Size`)
  - Live composited AR Try-On video feed (with hair/face/hand occlusion & lighting match) or HD AI photo render
  - Downloadable AR screenshot PNG & updated persistent garment catalog
