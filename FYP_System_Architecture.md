# FYP System Architecture — VTON Atelier

## 1. Architectural Overview (End-to-End Flow)

VTON Atelier uses a **hybrid edge-first architecture**: real-time Computer Vision (MediaPipe Pose & Multiclass Segmentation) and 3D WebGL garment rendering run **100% client-side in the browser** for low latency and privacy, while **catalog persistence, SSRF-hardened external image fetching/processing, and generative AI Space RPCs** execute on a **Node.js Vite middleware backend**.

```mermaid
flowchart TB
  subgraph Client["Browser Client (React 19 + TypeScript + Three.js + MediaPipe WASM)"]
    direction LR
    UI["3D Showroom Rail / Catalog Grid / Detail / Drop Modal / /admin"]
    SmartTailor["Smart Tailor State Machine\n(POSTURE_CHECK → BODY_MEASUREMENT → TRY_ON)"]
    Vision["MediaPipe WASM/WebGL\n(PoseLandmarker + Selfie ImageSegmenter)"]
    Renderer["Three.js Volumetric AR + LiveClothReplacer Composite"]
    UI --> SmartTailor
    Vision --> SmartTailor
    SmartTailor --> Renderer
  end

  subgraph Server["Node.js Backend Middleware (Vite Server / Preview)"]
    direction LR
    CatalogAPI["/api/catalog & /api/admin/verify\n& GET /uploads/*"]
    ImageProxy["/api/image-proxy & /api/fetch-image\n(SSRF Guard + DNS Pinning + Sharp PNG)"]
    VtonProxy["/api/vton\n(IPv4 Gradio RPC Client)"]
  end

  subgraph Persistence["Local Disk & Remote Cloud"]
    direction LR
    Disk["data/catalog.json · public/uploads/\ndata/image-cache/ (SHA-256 TTL)"]
    ExternalCDNs["Public Image CDNs / Google Images"]
    HFSpaces["Hugging Face Gradio Spaces\n(IDM-VTON, Leffa, Qwen, FLUX)"]
  end

  UI -- "HTTP JSON" --> CatalogAPI
  CatalogAPI <--> Disk
  UI -- "POST /api/image-proxy" --> ImageProxy
  ImageProxy <--> Disk
  ImageProxy -- "Pinned HTTPS/HTTP" --> ExternalCDNs
  UI -- "POST /api/vton" --> VtonProxy
  VtonProxy -- "Gradio RPC" --> HFSpaces
```

---

## 2. Subsystem Breakdown

### A. User & Storefront Navigation Layer
- **`/` (Public Storefront — [Storefront3DStage.tsx](file:///d:/FYP/frontend/src/components/Storefront3DStage.tsx))**:
  - **3D Hanging Rail**: Driven by `Storefront3DScene` (Three.js), supporting pointer drag/wheel inertia, hover raycasting, 360° Piece Inspector, floating details card (dismissible + auto-restore), and live background atmosphere (Ken Burns, mouse/rail counter-parallax, volumetric sweep, 3D dust motes).
  - **Catalog Grid & Product Detail**: Mouse-tilt perspective [ProductCard.tsx](file:///d:/FYP/frontend/src/components/ProductCard.tsx), category/search/sort controls, Shopping Bag drawer, and GSAP [ProductDetailModal.tsx](file:///d:/FYP/frontend/src/components/ProductDetailModal.tsx).
  - **External Shirt Importer ([DropGarmentModal.tsx](file:///d:/FYP/frontend/src/components/DropGarmentModal.tsx))**: Accepts local files, browser drag-and-drop, clipboard `Ctrl+V` images/URLs, or external image URLs across 8 upper-body garment labels, followed by automatic/manual boundary trimming and white-background removal (`normalizeExternalGarmentImage`).
- **`/admin` (Restricted Route — [App.tsx](file:///d:/FYP/frontend/src/App.tsx) & [AdminPanelModal.tsx](file:///d:/FYP/frontend/src/components/AdminPanelModal.tsx))**:
  - Hidden from storefront UI (`vercel.json` + Vite preview SPA fallback rewrite `/admin` → `/index.html`).
  - Passcode-gated via `POST /api/admin/verify`; enables Add / Edit / Delete of upper-body catalog garments.

### B. Client-Side Smart Tailor & Real-Time AR Pipeline
1. **Input Acquisition & Tracking ([poseTracker.ts](file:///d:/FYP/frontend/src/ar/poseTracker.ts))**:
   - Captures `256x192` downsampled video frames and runs `PoseLandmarker` (`pose_landmarker_lite.task`) to obtain 33 body landmarks + `worldLandmarks` 3D yaw/pitch/Z-depth, smoothed by `PoseSmoother`.
2. **3-Stage State Machine ([smartTailor.ts](file:///d:/FYP/frontend/src/ar/smartTailor.ts))**:
   - **Stage 1 (`POSTURE_CHECK`)**: Evaluates shoulders (`11`, `12` vis ≥ `0.55`), waist (`23`, `24` vis ≥ `0.45`), frame containment, and upright torso angle (`|sin(rollAngle)| < 0.42`, torso ≥ `0.55 × shoulderWidth`). Knees are not required.
   - **Stage 2 (`BODY_MEASUREMENT`)**: Accumulates `30` frames over `3.0 s` (with `650 ms` dip grace window), calibrates `cm_per_px` via Nose-to-Ankle or Head/Ear/Eye fallback ([sizeEstimator.ts](file:///d:/FYP/frontend/src/ar/sizeEstimator.ts)), computes `shoulder_cm = round(avg_shoulder_px * cm_per_px * 1.12, 1)`, and locks `XS–XXL` size.
   - **Stage 3 (`TRY_ON`)**: Applies sleeve target constraints (`half`: `0.72` upper-arm vector; `full`: articulated shoulder→elbow→wrist) and width/drop multipliers (`1.08x` / `1.18x` / `0.98x`) via [garmentFitting.ts](file:///d:/FYP/frontend/src/ar/garmentFitting.ts).
3. **3D Volumetric Rendering & Occlusion ([threeGarmentScene.ts](file:///d:/FYP/frontend/src/ar/threeGarmentScene.ts), [liveClothReplacer.ts](file:///d:/FYP/frontend/src/ar/liveClothReplacer.ts))**:
   - Renders deformed front/back/inner collar Three.js cloth meshes tinted with photographic textures and normal maps (`*_normal.png`) plus ambient webcam brightness matching.
   - Runs `ImageSegmenter` (`selfie_multiclass_256x256.tflite`) at `320x240` to re-light/erase the user's original shirt underlayer and composite hair, face, neck, and forward-reaching arms strictly in front of the virtual garment.

### C. Server-Side Middleware & Security Layer
- **`POST /api/image-proxy` ([imageProxy.ts](file:///d:/FYP/frontend/server/imageProxy.ts))**:
  - Unwraps Google Images `/imgres` & Bing `/images` URLs → checks protocol (`http/https`), ports (`80/443`), hostname blocklist, DNS resolution, private/loopback/cloud-metadata IPv4/IPv6 ranges → executes IP-pinned HTTP/HTTPS request (`12s` timeout, `≤ 5` re-validated redirects, `15 MB` stream limit) → inspects magic bytes (`JPEG/PNG/WebP/GIF/AVIF`) & decodes via `sharp` (`limitInputPixels: 40M`, auto EXIF rotation, metadata strip, `sRGB` PNG) → caches in RAM + `data/image-cache/`.
- **`POST /api/vton` ([vtonProxy.ts](file:///d:/FYP/frontend/server/vtonProxy.ts))**:
  - Forces IPv4 DNS order (`ipv4first`), connects to Hugging Face Spaces via `@gradio/client`, tries selected/auto provider waterfall (`IDM-VTON`, `Leffa`, `Qwen-Image-Edit Lightning`, `FLUX.1 Kontext`), and returns a clean `dataUrl` image.
- **`/api/catalog` & `/api/admin/verify` ([catalogApi.ts](file:///d:/FYP/frontend/server/catalogApi.ts))**:
  - Seeds/reads/writes `data/catalog.json`, validates categories (`tshirt | hoodie | polo | jacket`), saves/deletes images in `public/uploads/`, and serves `/uploads/:filename` in both dev and `vite preview` (`render.yaml`).
