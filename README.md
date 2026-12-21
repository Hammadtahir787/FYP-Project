# Virtual Try-On Studio — 3D Storefront & Smart Tailor AR Pipeline

A real-time web Virtual Try-On platform built with **React, TypeScript, Vite, Three.js, and MediaPipe**. It pairs an interactive **3D Garment Rail & 360° Piece Inspector** storefront with a **3-Stage Smart Tailor AR Try-On Studio** (`POSTURE_CHECK` → `BODY_MEASUREMENT` → `TRY_ON`) featuring full-3D volumetric body-fitted garment rendering.

---

## Visual Showcase

### 1. Interactive 3D Garment Rail (Pre-AR Storefront)
Browse garments hanging on a brushed chrome studio rail in Three.js with real-time cursor parallax, category filtering, rail drag/scroll navigation, and swinging 3D price hang-tags.

![3D Garment Rail Storefront](docs/images/3d-garment-rail.png)

### 2. 3D Piece Inspector (360° Rotation, Colorways & Sizing)
Click **VIEW THE PIECE** (or any centered garment) to smoothly zoom the 3D camera in, drag to rotate the garment 360°, switch colorways live, select `S / M / L / XL`, add to bag, or launch directly into AR Try-On.

![3D Piece Inspector](docs/images/3d-piece-inspector.png)

### 3. Smart Tailor 3D Volumetric AR Studio
Click **APPLY / TRY ON IN AR** to launch the webcam stage with 3-stage posture verification, automated shoulder measurement, and **3D Volumetric AR** fitting (Perspective Three.js torso wrap + MediaPipe segmentation occlusion).

![Smart Tailor 3D Volumetric AR Studio](docs/images/smart-tailor-ar-studio.png)

---

## Garment Catalog Assets

| Essential Crewneck T-Shirt (`half`) | Classic Piqué Polo (`half`) | Heavyweight Fleece Hoodie (`full`) | Urban Bomber Jacket (`full`) |
| :---: | :---: | :---: | :---: |
| ![T-Shirt](public/garments/tshirt.png) | ![Polo](public/garments/polo.png) | ![Hoodie](public/garments/hoodie.png) | ![Jacket](public/garments/jacket.png) |

---

## Core Features

### 1. 3-Stage Smart Tailor State Machine
- **`POSTURE_CHECK` (Standing Posture Gate):** Validates live camera frames (`visibility >= 0.65`) to ensure shoulders (`11`, `12`), hips (`23`, `24`), and knees (`25`, `26`) are visible in-frame with upright proportions (`torso_len > 0` and `thigh_len / torso_len >= 0.70`). Blocks garment rendering until the user stands straight in full view.
- **`BODY_MEASUREMENT` (Stabilized 3-Second Scan):** Runs a 3-second (≥30 frames) scan with an on-screen progress bar, resilient to brief tracking dips (`<= 650 ms`). Averages shoulder width, torso height, and pixel-to-centimeter scale (`cm_per_px`).
- **Pre-Try-On Confirmation:** Locks the recommended size and displays `Shoulder Width: <cm> cm | Recommended Size: <size>` before advancing to try-on (automatically after `1.8 s` or immediately via **Dress Me Now**).
- **`TRY_ON` (3D Volumetric & Sleeve-Aware Rendering):** Renders the selected garment in **3D Volumetric AR** (`ThreeGarmentScene` + `LiveClothReplacer` segmentation occlusion + room ambient lighting) while handling frame exit and re-entry gracefully.

### 2. Body Calibration & Sizing Chart
- **Scale Calibration:** Computes `cm_per_px` from nose-to-ankle span using `(user_height_cm * 0.93) / max(visible_height_px, 1.0)` (default height `172.0 cm`, adjustable in the studio UI), with an automatic head/eye-width fallback when ankles are occluded.
- **Shoulder Width Estimation:** `shoulder_cm = round(avg_shoulder_px * cm_per_px * 1.12, 1)`
- **Size Mapping Thresholds:**

| Size | Shoulder Width Range |
| :--- | :--- |
| **XS** | `< 38.0 cm` |
| **S** | `38.0 – 42.5 cm` |
| **M** | `42.5 – 45.5 cm` |
| **L** | `45.5 – 48.5 cm` |
| **XL** | `48.5 – 54.0 cm` |
| **XXL** | `> 54.0 cm` |

### 3. Sleeve-Aware Warping & Fit Simulation
- **Half-Sleeve Garments (`sleeve_type: 'half'`):** Terminates left and right sleeve targets at `shoulder + 0.72 * (elbow - shoulder)` so short sleeves never stretch down to the wrists (`15`, `16`).
  - *Catalog items:* `essential-crew-tshirt`, `classic-pique-polo`
- **Full-Sleeve Garments (`sleeve_type: 'full'`):** Uses two-segment articulated arm warping (`shoulder → elbow` and `elbow → wrist`) in 3D `(X, Y, Z)`.
  - *Catalog items:* `heavyweight-fleece-hoodie`, `urban-bomber-jacket`
- **Size-Proportional Fit Comparison:** Defaults to the user's locked `recommended_size` and allows switching between `S`, `M`, `L`, and `XL` with real-time scale adjustments and fit badges:
  - **Recommended Fit:** `1.08x` outer shoulder width
  - **Loose Fit:** `1.18x` outer shoulder width with extended drop
  - **Too Tight — Recommended: `<size>`:** `0.98x` outer shoulder width with shortened drop

### 4. Studio UI Controls
- 3-stage state HUD with live posture checklist indicators and scan progress bar
- Customizable user height input (`172 cm` default)
- **Re-measure (`R`)** button and keyboard shortcut to reset and re-run body calibration at any time

---

## Running Locally

```powershell
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173/` in your browser.

---

## Project Structure

```text
frontend/
├── docs/
│   └── images/                   # README showcase screenshots
├── public/
│   └── garments/                 # Garment image & normal-map assets (tshirt, polo, hoodie, jacket)
└── src/
    ├── ar/
    │   ├── storefront3dScene.ts  # Three.js 3D garment rail, hangers, hang-tags & 360° inspector
    │   ├── smartTailor.ts        # 3-stage state machine & standing posture evaluator
    │   ├── poseTracker.ts        # Full-body landmark, worldLandmarks 3D yaw/pitch & Z-depth extraction
    │   ├── sizeEstimator.ts      # cm_per_px calibration, shoulder_cm & size chart mapping
    │   ├── garmentFitting.ts     # Sleeve target computation & size-proportional fit profiles
    │   ├── garmentWarp.ts        # Sleeve-aware 2D piecewise-affine warping
    │   ├── liveClothReplacer.ts  # Hybrid old-shirt replacement, 3D WebGL composite & foreground occlusion
    │   ├── overlay2d.ts          # 2D canvas garment & landmark skeleton renderer
    │   ├── garmentMeshes.ts      # 3D volumetric torso/back shell & 3D sleeve deformation
    │   └── threeGarmentScene.ts  # Perspective 3D AR scene & webcam ambient lighting sync
    ├── components/
    │   ├── Storefront3DStage.tsx # 3D garment rail & piece inspector UI
    │   └── TryOnStudioModal.tsx  # AR Try-On Studio UI, HUD, height input & measurement card
    ├── data/
    │   └── products.ts           # Garment catalog with sleeve_type metadata
    └── types/
        └── product.ts            # SleeveType and RecommendedSize TypeScript definitions
```
