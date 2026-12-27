# FYP Workflow Diagram Prompt Specification

Create a crisp, ultra-high-resolution, publication-ready 3:2 landscape system architecture and workflow infographic diagram titled **"VTON Atelier – Workflow Diagram"** with subtitle **"High-Level End-to-End System Architecture & Technology Stack"** on a clean pure white (`#FFFFFF`) background.

## Visual Style & Layout
- Clean academic IEEE / SRS software architecture infographic style with crisp dark navy (`#0F172A`) typography, rounded rectangular cards with thin colored borders, subtle pastel tint fills, numbered step badges, directional orthogonal arrows connecting inputs to outputs, clean technical icons, and official recognizable framework logos at the bottom.
- Left column features bold vertical rotated colored section banners labeling 6 horizontal swimlanes, plus a bottom Technology Stack & Legend footer band:

1. **Swimlane 1 — USER WORKFLOW (Navy Blue `#1E3A8A`, `#EFF6FF` fill)**:
   - `[1] Launch 3D Showroom`: User opens React/Three.js 3D Hanging Rail or Catalog Grid (`/`), browses shirts, inspects 360°, selects colorway & `S–XXL` size.
   - `[2] Import / Select Garment`: Picks built-in catalog item OR opens Drop Shirt Modal (local file, web drag-drop, clipboard `Ctrl+V`, Google Images / CDN URL).
   - `[3] Smart Tailor Calibration`: Grants webcam (`getUserMedia`) or uploads photo, sets optional height (`172 cm` default), runs Stage 1 Waist-Up Check & 3s scan.
   - `[4] Live 3D AR / AI Try-On`: Tries fitted garment live in 3D Volumetric AR (or triggers Cloud HD AI Photo), compares fit badges, saves Bag or PNG screenshot.

2. **Swimlane 2 — SYSTEM PROCESSING (Cyan/Blue `#0284C7`, `#ECFEFF` fill)**:
   - `Input Acquisition & Gate`: Capture `256×192` video frame / image upload / external URL (`DropGarmentModal` + `TryOnStudioModal`).
   - `External Image & Crop Pipeline`: SSRF-checked proxy fetch (`POST /api/image-proxy`), manual boundary trim, flood-fill studio white background removal.
   - `3-Stage State Machine`: `POSTURE_CHECK` (Shoulders `11/12` + Waist `23/24`, upright angle) → `BODY_MEASUREMENT` (`30` frames / `3.0s`) → `TRY_ON`.
   - `Sizing & Fit Engine`: `cm_per_px` calibration (Nose-Ankle `0.93` or Head/Eye fallback) → `shoulder_cm` (`×1.12`) → `XS–XXL` size & half (`72%`) / full sleeve fit rules.

3. **Swimlane 3 — AI & COMPUTER VISION (Teal `#0D9488`, `#F0FDFA` fill)**:
   - `PoseLandmarker (MediaPipe WASM/WebGL)`: `pose_landmarker_lite.task` extracts 33 2D keypoints + 3D `worldLandmarks` yaw, pitch & Z-depth (`PoseSmoother`).
   - `ImageSegmenter (MediaPipe)`: `selfie_multiclass_256x256.tflite` generates 6-class masks (`clothes`, `body-skin`, `face-skin`, `hair`, `accessories`) for old-shirt removal & arm/chin occlusion.
   - `3D Volumetric Cloth Composite`: Deformed Three.js front/back/collar meshes + normal maps (`*_normal.png`) + `LiveClothReplacer` ambient relighting.
   - `Cloud Generative VTON (Optional)`: `@gradio/client` waterfall to `IDM-VTON`, `Leffa`, `Qwen-Image-Edit Lightning`, `FLUX.1 Kontext` Spaces + `aiGarmentExtractor`.

4. **Swimlane 4 — FRONTEND ARCHITECTURE (Indigo `#4338CA`, `#EEF2FF` fill)** & **BACKEND SERVICES (Green `#15803D`, `#F0FDF4` fill)**:
   - **Frontend**: React `19.3.1` + TypeScript + Tailwind CSS v4 + Three.js `0.187.0` + GSAP `3.15.1` + HTML5 Canvas; REST calls via `fetch()` (`HTTP/JSON`) to Vite server endpoints.
   - **Backend (Node.js Vite Middleware)**: `POST /api/image-proxy` (SSRF IPv4/IPv6 block, DNS pinning, redirect guard, rate limit, `sharp` decoding/EXIF/sRGB), `POST /api/vton` (IPv4 proxy), `/api/catalog` CRUD & `/api/admin/verify`, `GET /uploads/*`.

5. **Swimlane 5 — STORAGE & SECURITY (Orange `#EA580C`, `#FFF7ED` fill)**:
   - `data/catalog.json` (persistent upper-body catalog) + `public/uploads/` (custom shirt PNG/JPG/WebP assets).
   - `data/image-cache/` (SHA-256 disk/RAM LRU cache, 1h TTL, 80 MB cap) + browser `localStorage` (`vton_hf_token`).
   - TLS strict verification, `60 req/min` rate limiter, `15 MB` / `40M px` bomb limits, `render.yaml` & `vercel.json` SPA rewrites (purely software web + camera system; no custom embedded hardware).

6. **Swimlane 6 — ADMIN & OUTPUTS (Purple `#7C3AED`, `#F5F3FF` fill)**:
   - Direct `/admin` route (hidden from public storefront navbar) → Passcode authentication (`admin123` / `VTON_ADMIN_PASSCODE`).
   - Admin CRUD Dashboard (Add / Edit / Delete upper-body shirts, upload studio images) & Planned FYP-2 note (Lower-body try-on).
   - Final User Outputs: Live 3D AR Try-On Video, Tailored Size Recommendation Card, HD AI Photo Output, Downloadable Screenshot, Bag Summary.

7. **Bottom Panel — COMPLETE TECHNOLOGY STACK & LEGEND**:
   - Organized columns with icons/logos for **FRONTEND** (`React 19`, `TypeScript`, `Three.js`, `GSAP`, `Tailwind CSS`, `Vite`), **BACKEND** (`Node.js`, `Vite Middleware`, `Sharp`, `Gradio Client`), **AI & COMPUTER VISION** (`MediaPipe PoseLandmarker`, `ImageSegmenter`, `IDM-VTON`, `Leffa`, `Qwen-Edit`, `FLUX.1`), **STORAGE & SECURITY** (`JSON Catalog`, `Disk Cache`, `SSRF Guard`), and **DEVELOPMENT TOOLS** (`Google Antigravity`, `oxlint`, `Git/GitHub`, `Render`, `Vercel`).
   - Small bottom-right **Arrow & Color Legend** explaining User Flow, Data Processing, AI Inference, API Requests, Persistence, and Admin/Output streams.

## Strict Quality Guardrails
- 3:2 landscape proportions, full margin clearance around every edge, zero overlapping boxes or truncated labels, large sharp legible headings, no fake accuracy percentages or unverified technologies.
