# Virtual Try-On Studio — Smart Tailor Pipeline

A real-time web Virtual Try-On frontend built with React, TypeScript, Vite, and Three.js. The application uses a 3-stage **Smart Tailor State Machine** (`POSTURE_CHECK` → `BODY_MEASUREMENT` → `TRY_ON`) to verify full-body standing posture, estimate shoulder width and clothing size, and render sleeve-aware, size-proportional garments.

---

## Core Features

### 1. 3-Stage Smart Tailor State Machine
- **`POSTURE_CHECK` (Standing Posture Gate):** Validates live camera frames (`visibility >= 0.65`) to ensure shoulders (`11`, `12`), hips (`23`, `24`), and knees (`25`, `26`) are visible in-frame with upright proportions (`torso_len > 0` and `thigh_len / torso_len >= 0.70`). Blocks premature garment rendering until the user stands straight in full view.
- **`BODY_MEASUREMENT` (Stabilized 3-Second Scan):** Runs a 3-second (≥30 frames) scan with an on-screen progress bar, resilient to brief tracking dips (`<= 650 ms`). Averages shoulder width, torso height, and pixel-to-centimeter scale (`cm_per_px`).
- **Pre-Try-On Confirmation:** Locks the recommended size and displays `Shoulder Width: <cm> cm | Recommended Size: <size>` before advancing to try-on (automatically after `1.8 s` or immediately via **Dress Me Now**).
- **`TRY_ON` (Sleeve-Aware & Size-Proportional Rendering):** Renders the selected garment across 2D overlay, live cloth replacement, and 3D Three.js garment mesh pipelines while handling frame exit and re-entry gracefully.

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
- **Full-Sleeve Garments (`sleeve_type: 'full'`):** Uses two-segment articulated arm warping (`shoulder → elbow` and `elbow → wrist`).
  - *Catalog items:* `heavyweight-fleece-hoodie`, `urban-bomber-jacket`
- **Size-Proportional Fit Comparison:** Defaults to the user's locked `recommended_size` and allows switching between `S`, `M`, `L`, and `XL` with real-time scale adjustments and fit badges:
  - **Recommended Fit:** `1.08x` width
  - **Loose Fit:** `1.18x` width with extended drop
  - **Too Tight — Recommended: `<size>`:** `0.98x` width with shortened drop

### 4. Studio UI Controls
- 3-stage state HUD with live posture checklist indicators and scan progress bar
- Customizable user height input (`172 cm` default)
- **Re-measure (`R`)** button and keyboard shortcut to reset and re-run body calibration at any time

---

## Project Structure

```text
frontend/
├── public/
│   └── garments/                 # Garment image assets (tshirt, polo, hoodie, jacket)
└── src/
    ├── ar/
    │   ├── smartTailor.ts        # 3-stage state machine & standing posture evaluator
    │   ├── poseTracker.ts        # Full-body landmark extraction & frame freshness checks
    │   ├── sizeEstimator.ts      # cm_per_px calibration, shoulder_cm & size chart mapping
    │   ├── garmentFitting.ts     # Sleeve target computation & size-proportional fit profiles
    │   ├── garmentWarp.ts        # Sleeve-aware geometric warping utilities
    │   ├── liveClothReplacer.ts  # Real-time cloth replacement renderer
    │   ├── overlay2d.ts          # 2D canvas garment overlay renderer
    │   ├── garmentMeshes.ts      # 3D garment mesh geometry & deformation
    │   └── threeGarmentScene.ts  # Three.js scene integration
    ├── components/
    │   └── TryOnStudioModal.tsx  # Try-On Studio UI, HUD, height input & measurement card
    ├── data/
    │   └── products.ts           # Garment catalog with sleeve_type metadata
    └── types/
        └── product.ts            # SleeveType and RecommendedSize TypeScript definitions
