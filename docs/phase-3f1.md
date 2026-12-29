# DEEPER — Phase 3F.1: Production Mantle Environment Integration (The Obsidian Cathedral)

## 1. Overview & Authoritative Asset Provenance
Phase 3F.1 replaces the procedural Mantle fallback with the approved **Batch 03C.2.1 — The Obsidian Cathedral V01.1** production environment (`35,000 m <= depth < 2,900,000 m`), while preserving Crust V03 (`< 35,000 m`) pixel-identically and keeping the procedural fallback for Core (`>= 2,900,000 m`) until Phase 3F.2.

- **Authoritative Runtime Archive**: `deeper-batch-03c21-mantle-v011-runtime.zip`
  - **Size**: `1,943,345` bytes
  - **SHA-256**: `1a203d9078d4ab3cfc9dd0451f5312e6720845b2c177aa68eba39363d862cb44`
  - **Internal Checksums**: `44 / 44` `SHA256SUMS.txt` entries verified (`41` production PNGs + `2` manifests + integration guide)
- **Importer**: `scripts/import-mantle.py` validates the archive size, SHA-256, all 44 internal checksums, PNG headers/dimensions, and `criticalAssets` (`18`) / `optionalAssets` (`23`) partition, copying all 41 PNGs byte-for-byte into `public/assets/deeper/environments/mantle/` and generating `src/rendering/mantle.json` and `tests/mantle-checksums.json`.
- **Companion Registration**: Uses the existing manifest-driven character renderer (`56 × 48` frames, original pivot `(34, 42)`, mirrored pivot `(22, 42)` for left companion Mole) with approved `minerFeet` anchors (`(±143, -65)` portrait, `(±143, -42)` tablet `768×1024`, `(±150, -17)` landscape).

---

## 2. Environment Selection Architecture
Replaced the Crust-only `isCrust: () => boolean` flag with `LayerSelector = () => LayerId | boolean` across `src/components/GameCanvas.tsx`, `src/rendering/renderer.ts`, and `src/rendering/scene.ts`:

- `GameCanvas.tsx` passes `() => getLayerForDepth(useGameStore.getState().confirmedGlobalDepthMeters).id` (authoritative confirmed global depth only — never personal depth, pending contributions, or estimates).
- `renderer.ts` tracks `paintedLayer: LayerId | undefined` so a cached First Descent frame for `crust` is never reused for `mantle`, and a cached `mantle` frame is never reused for `core`.
- `viewport.ts` extends `camera(width, height, env: EnvironmentId = 'crust')` to load either `crust.json` or `mantle.json` with identical responsive camera and intermediate viewport mathematics.

---

## 3. Layer-Aware Asset Loading & Fallback Behavior
- **Lazy by Layer**: Crust startup requests **zero** Mantle assets. Mantle textures (`public/assets/deeper/environments/mantle/*.png`) are only requested when the active confirmed layer is `mantle`.
- **Namespace Isolation**: `envAssetKey(env, id)` keys Crust assets by `id` (preserving 100% backwards compatibility) and Mantle assets by `mantle:<id>`.
- **Resilience**:
  - **Critical assets (`18`)**: `far-cavern`, `upper-vault`, `midground`, `wall-left`, `wall-right`, `buttress-left`, `buttress-right`, `ledge-left`, `ledge-right`, `excavation`, `fault`, `excavation-bed`, `support-left`, `support-right`, `contact-rock-left`, `contact-rock-right`, `scree`, `foreground`. If any critical asset fails to load, Mantle remains on the procedural cavern fallback (never renders a broken or blank canvas).
  - **Optional assets (`23`)**: Includes `industrial-far`, `lift`, `rope`, `track-shadow`, `chain`, `lantern`, `crystals`, `rubble`, `shards`, and all `07 - Lighting and Animation` effects. Failed optional assets are tracked in `art.failed` and cleanly omitted without blocking Mantle readiness.

---

## 4. Rendering Order, Physical Grounding & Environmental Animation
- **Template Structure**: `73` portrait layers (`externalCastBeforeZ = 57`, lower-left `rubble` removed from all portrait/tablet views per V01.1) and `77` landscape layers (`externalCastBeforeZ = 61`).
- **Base Fill & Impact Shake**: `#0c0812` fills both the `2×` stage and output canvas, covering the 1 px downward impact shake edge on registered cameras where `cropTop = 0`.
- **Physical Grounding (Verified with Effects OFF)**:
  - Left tread support: **`99 / 99`** source columns (all 4 track frames)
  - Right tread support: **`98 / 98`** source columns (all 4 track frames)
  - Total tread support: **`197 / 197`**
  - Flat-sole support: **`130 / 130`**
  - Unsupported tread columns: **`0`**
  - Foreground drill burial: exact **`13` source px** across all **12/12** auger frames (`[13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13]`)
- **Environmental Animation (`src/rendering/mantle.ts`)**:
  - `10,560 ms` loop period; smoothstep `lift` travel (`0..54 px`) with continuously extending `rope` (`height = repeatY + travel`, `0 px` gap) and shared horizontal drift with `beacon[4]`.
  - Exact millisecond phase offsets for `fissure-emission` (`[0, 660, 1320, 1980]`, `660 ms` frames + `4,400 ms` sine opacity pulse), `lava-flow` (`[0, 1100]`, `550 ms` frames), `steam` (`[0, 960]`, `480 ms` frames, `1,920 ms` cycle, `-8 px` rise), `ember` (`j * 352`, `240 ms` frames, `3,520 ms` cycle, `-26 px` rise, `±3 px` sway), `dust`, `flame`, `lighting`, `glint`, `contact`, `impact-light`, `strike`, and `chip`.
  - **`prefers-reduced-motion`**: freezes lift at `travel = 0`, freezes drift to `0`, freezes environmental strips on frame `0`, hides `ember`, `steam`, `dust`, and `glint`, and performs a direct Crust-to-Mantle switch.

---

## 5. Crust-to-Mantle Transition
- When confirmed global depth crosses `35,000 m` from Crust into Mantle during gameplay, Crust remains visible until Mantle's required assets load (never flashing a blank canvas).
- Once ready, `scene.ts` runs a `900 ms` crossfade blending the behind-layers of Crust and Mantle while rendering the drilling machine, pilot, and companions **once** (no double-rendering, no recoil/auger phase reset, no Canvas remount, no Hold-to-Dig interruption, no duplicate notifications).
- Upon transition completion (or immediately under reduced motion), the outgoing Crust stage reference is cleared so offscreen buffers can be garbage-collected.

---

## 6. Performance, Bundle & Memory Measurements
- **Mantle Asset Footprint**:
  - Encoded PNGs (41 files): **`1,912,226 B` (`1.824 MiB`)**
  - Total Decoded RGBA (41 files): **`10,185,804 B` (`9.714 MiB`)** (`8.497 MiB` critical, `1.217 MiB` optional)
  - Client JS bundle delta (`vite build`): `525.31 kB` → `546.54 kB` (**`+21.23 kB` raw / `+2.91 kB` gzipped**); `Launch.js` and CSS unchanged (`+0.00 kB`).
- **15-Second Sustained Hold-to-Dig Benchmarks (Headless Chromium, after 1.2s warm-up)**:

| Environment | Viewport & DPR | Frames | FPS | Median (ms) | p95 (ms) | Worst (ms) | Frames > 50 ms |
|---|---|---:|---:|---:|---:|---:|---:|
| Crust V03 | `390×844 @ 1×` | 901 | 60.03 | 16.7 | 16.7 | 16.8 | 0 |
| Mantle V01.1 | `390×844 @ 1×` | 901 | 60.04 | 16.7 | 16.7 | 16.8 | 0 |
| Crust V03 | `390×844 @ 3×` | 901 | 60.05 | 16.7 | 16.7 | 16.8 | 0 |
| Mantle V01.1 | `390×844 @ 3×` | 902 | 60.07 | 16.7 | 16.8 | 16.8 | 0 |
| Crust V03 | `1440×900 @ 1×` | 901 | 60.04 | 16.7 | 16.7 | 16.8 | 0 |
| Mantle V01.1 | `1440×900 @ 1×` | 901 | 60.06 | 16.7 | 16.7 | 16.8 | 0 |
| Crust V03 | `2560×1080 @ 1×` | 901 | 60.04 | 16.7 | 16.8 | 16.8 | 0 |
| Mantle V01.1 | `2560×1080 @ 1×` | 901 | 60.06 | 16.7 | 16.7 | 16.8 | 0 |

---

## 7. Verification Commands
```bash
npm test                                  # 18 test files, 293 tests (includes tests/mantle.test.ts)
npm run typecheck                         # Client + server TypeScript checks
npm run build                             # Production Vite + server build
node scripts/guards.mjs                   # Production startup configuration guards
node scripts/mantle-e2e.mjs               # Headless Chromium grounding, lifecycle & fallback proofs
node scripts/mantle-e2e.mjs --bench       # Includes 15-second Hold-to-Dig benchmarks
```

---

## 8. Future Core Integration Points (Phase 3F.2) & Remaining Limitations
- **Phase 3F.2 Readiness**: Adding Core requires only `scripts/import-core.py`, `src/rendering/core.json`, `src/rendering/core.ts`, registering `'core'` in `EnvironmentId` / `environmentTextures` / `manifests`, and wiring `buildEnvironment('core', ...)` in `src/rendering/scene.ts`.
- **Remaining Limitations**:
  - Benchmarks and visual captures were executed in headless Chromium on Linux; physical iOS Safari / mobile GPU frame timing remains to be confirmed on physical hardware.
  - Full `npm run test:e2e` (Docker PostgreSQL + Firebase Auth Emulator) was not run in parallel to avoid colliding with shared local Docker/port infrastructure.
