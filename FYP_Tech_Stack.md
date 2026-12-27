# FYP Technology Stack — VTON Atelier

> Extracted directly from `package.json`, `vite.config.ts`, `server/`, `src/`, `render.yaml`, and `vercel.json`.

| Category | Actual Technology | Version / Identifier | Verified Purpose in Project |
| :--- | :--- | :--- | :--- |
| **Frontend** | React | `19.3.1` | Component UI state, views, modals, Shopping Bag, and direct `/admin` routing |
| **Frontend** | Three.js | `0.187.0` | 3D Showroom Rail, 360° Inspector, volumetric torso/sleeve shell, dust motes, and `GLTFLoader` |
| **Frontend** | GSAP | `3.15.1` | Smooth Rail ↔ Catalog Grid choreography, rail card transitions, drawer and modal entrances |
| **Frontend** | Tailwind CSS & Vite Plugin | `4.3.5` (`@tailwindcss/vite`) | Responsive luxury editorial styling and CSS keyframe animations |
| **Frontend** | Lucide React | `1.84.0` | UI iconography across storefront, Studio HUD, Drop modal, and Admin panel |
| **Frontend** | HTML5 Canvas 2D & WebRTC | Browser Native (`getUserMedia`, Canvas) | Camera capture, piecewise-affine warping, segmentation compositing, white-BG flood fill |
| **Backend** | Vite Dev/Preview Server Middleware | Vite `8.4.0` (`configureServer` / `configurePreviewServer`) | Serves SPA + mounts REST API middleware (`/api/catalog`, `/api/admin/verify`, `/api/image-proxy`, `/api/fetch-image`, `/api/vton`, `/uploads`) |
| **Backend** | Node.js Core Runtime Modules | Node `v24.19.0` (`node:http`, `https`, `dns`, `net`, `fs`, `crypto`, `zlib`, `path`) | SSRF-safe external HTTP requests, DNS pinning, rate/concurrency limiting, JSON catalog & image cache I/O |
| **Backend** | Sharp | `0.35.6` | Magic-byte / format decoding (`JPEG/PNG/WebP/GIF/AVIF`), decompression bomb cap, EXIF rotation, sRGB PNG output |
| **Backend** | `@gradio/client` | `2.8.0` | IPv4-enforced RPC client calling remote Hugging Face Gradio Spaces for AI try-on |
| **Programming Language** | TypeScript | `~7.0.2` | Strict static typing across frontend (`tsconfig.app.json`) and Node middleware (`tsconfig.node.json`) |
| **AI / Computer Vision (Client)** | `@mediapipe/tasks-vision` | `1.2.3` (WASM + GPU/CPU delegate) | In-browser AI inference runtime loaded from `/mediapipe/wasm` |
| **Computer Vision (Model)** | MediaPipe `PoseLandmarker` | `pose_landmarker_lite.task` (float16) | 33-point full-body 2D landmarks & 3D `worldLandmarks` for posture gate, sizing, and garment pose tracking |
| **Computer Vision (Model)** | MediaPipe `ImageSegmenter` | `selfie_multiclass_256x256.tflite` (float32) | 6-class segmentation (`background`, `hair`, `body-skin`, `face-skin`, `clothes`, `accessories`) for live foreground occlusion & garment extraction |
| **Artificial Intelligence (Cloud)** | IDM-VTON / Leffa / Qwen-Image-Edit / FLUX.1 Kontext | `yisol-idm-vton`, `franciszzj-leffa`, `akhaliq-qwen-image-edit-2511-lightning`, `black-forest-labs-flux-1-kontext-dev` (`.hf.space`) | Remote generative AI virtual try-on & instruction-based image editing via `/api/vton` |
| **Artificial Intelligence (Logic)** | Smart Tailor Anthropometric Engine | Custom TS (`smartTailor.ts`, `sizeEstimator.ts`, `garmentFitting.ts`) | Waist-up posture gate, 3-second (`≥30` frame) scan smoothing, `cm/px` calibration, `XS–XXL` size mapping, fit profiles |
| **Storage & Persistence** | Local JSON Store & Disk Cache | `data/catalog.json`, `public/uploads/`, `data/image-cache/` | Persistent upper-body garment catalog, custom uploaded assets, SHA-256 cached proxy PNGs (1h TTL / 80 MB cap) |
| **Storage & Persistence** | Browser `localStorage` | Web Storage API | Persists optional user Hugging Face API token (`vton_hf_token`) |
| **Communication & Security** | HTTP/HTTPS REST + TLS + SSRF Guard | JSON REST, TLS certificate check, DNS pinning, IP blocklist | Browser↔Vite API transport, external image fetch security, passcode check (`VTON_ADMIN_PASSCODE`) |
| **Hardware (Input Only)** | Standard User Webcam (Optional) | WebRTC `navigator.mediaDevices` | Real-time video frames for client-side MediaPipe pose/segmentation (purely software project; zero custom hardware) |
| **Development Tools & Hosting** | Google Antigravity, oxlint, Git/GitHub, Render, Vercel | `oxlint 1.94.0`, `render.yaml`, `vercel.json` | Agentic AI IDE development, fast static linting, GitHub VCS, Render Node Blueprint (`npm start`), Vercel SPA rewrite |
