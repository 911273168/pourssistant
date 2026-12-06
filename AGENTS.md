# AGENTS.md — Developer & AI Handoff Guide

This document provides complete architectural and domain context so any developer or AI coding agent (across any Google account, IDE, or future session) can immediately understand, extend, and maintain **Pourssistant** without needing prior conversation history.

---

## 1. Tech Stack & Commands
- **Framework**: React 19 + TypeScript + Vite 6 (pure client-side SPA, zero backend required)
- **Icons**: `lucide-react`
- **Persistence**: Browser `IndexedDB` (`pourcast_coffee_db`, v2) + `localStorage` (optional Gemini API key & seed flags)
- **Testing**: `vitest` (`npm test` runs `src/engine/__tests__/core.test.ts`)
- **Build**: `npm run build` (`tsc -b && vite build`)

---

## 2. Project Directory Map

```text
src/
├── types/
│   └── coffee.ts              # All TypeScript interfaces (Recipe, RecipeStep, ScaledRecipe, CoffeeBean, BrewRecord, etc.)
├── data/
│   └── presets.ts             # Seeded V60 & Hario Switch recipes (with per-step tempC & C40 clicks) + starter CoffeeBean bags
├── cv/
│   └── scaleOcr.ts            # Local 7-segment OCR (BT.601 integer luma, Otsu threshold, perimeter polarity, skew-aware 7-seg classifier)
├── engine/
│   ├── weightFilter.ts        # WeightSignalFilter: spike rejection, 3-pt median + EMA, linear-regression flow rate (g/s), smart auto-start
│   ├── scaling.ts             # scaleRecipe: dose scaling, Japanese Iced Flash-Brew split, +2°C boost, Comandante C40 + Red Clix math
│   ├── pacing.ts              # evaluatePourPace & buildTargetCurvePoints: curve + catch-up g/s coaching & Hario Switch valve transitions
│   ├── audio.ts               # Web Audio API phase/switch chimes + Web Speech API voice coaching
│   ├── brewReview.ts          # Post-brew telemetry computation + Gemini 2.5 Flash JSON review (with deterministic local fallback)
│   ├── dailyRecommender.ts    # "What's today's vibes?" bean + recipe + dose + style recommender (Gemini 2.5 Flash + local fallback)
│   └── __tests__/
│       └── core.test.ts       # Unit tests covering scaling, iced adjustments, OCR, speck rejection, signal filter, pacing, review, recommender
├── storage/
│   └── db.ts                  # Singleton IndexedDB wrapper (recipes, beans, brews), CSV export, and full JSON Backup/Restore
├── components/
│   ├── BrewStudio.tsx         # Main brewing workspace, vibes matchmaker, setup/scaling bar, live guidance hero, and post-brew modal
│   ├── ScaleCameraPanel.tsx   # Mock Scale (LED/LCD) + Webcam + Video upload stage with draggable/resizable ROI & CV threshold preview
│   ├── PourChart.tsx          # Memoized SVG chart (Target curve, Actual weight, Flow rate g/s, and Hario Switch closed-valve shading)
│   ├── BeanCellar.tsx         # Coffee bean bag inventory CRUD, stock progress bars, +250g restock, and 1-click Brew
│   ├── RecipeManager.tsx      # V60 & Hario Switch recipe library and custom multi-step editor (time, target g, step temp °C, valve state)
│   └── HistoryView.tsx        # Past brew chart inspector, LLM review viewer, debounced tasting/next-time notes editor, CSV/JSON export
├── App.tsx                    # Top-level navigation, state orchestration, bean mass deduction, and full JSON Backup/Restore actions
└── styles.css                 # Dark specialty-coffee studio theme & responsive layout
```

---

## 3. Core Domain & Algorithm Details

### A. Scale Vision & Fluctuation Filtering (`scaleOcr.ts` + `weightFilter.ts`)
1. **ROI Capture**: `ScaleCameraPanel` samples the user-positioned ROI at `8 Hz` (`125ms`), scaling crop height to `~96px` without reallocating canvas backing stores unless dimensions change.
2. **7-Segment OCR**: `recognizeScaleDigits` computes integer BT.601 luma, Otsu threshold, perimeter-based polarity (`light-on-dark` LED vs `dark-on-light` LCD), column-projection blobs, baseline decimal-point detection (ignoring leading dust specks before the first digit), and `[0, 0.14]` italic-skew 7-segment template scoring.
3. **Fluctuation & Glitch Rejection**: `WeightSignalFilter` rejects single-frame jumps `> 25g` unless confirmed by 3 mutually consistent readings (`<= 4g` spread), smooths jitter with a 3-sample median + EMA (`0.3 / 0.7`), estimates flow rate (`g/s`) via 1.2s sliding linear regression, and triggers **auto-start** only after sustained positive gain (`>= 1.2g`, `>= 0.45 g/s`, `>= 3` samples over `>= 300ms`).

### B. Dose Scaling, Iced Flash Brew & Comandante C40 (`scaling.ts`)
- **Hot Mode**: Scales step cumulative weights proportionally by `targetDoseG / recipe.doseG`. Keeps step timings fixed by default (standard pour-over practice), or scales `pour` durations (clamped `0.6x–1.75x`) when `scalePourDurations` is checked while keeping `steep`/`drawdown` durations fixed.
- **Iced Mode (Japanese Flash Brew)**: Splits `totalLiquidG` into `iceG` (`30%–50%` in server) and `hotWaterG` (poured through dripper). Step targets scale to `hotWaterG` (so taring with ice in the server tracks `0 -> hotWaterG`), step temperatures increase by `+2°C` (max `99°C`), and Comandante C40 clicks adjust `-2` (`<45%` ice) or `-3` (`>=45%` ice) finer.
- **Comandante C40 Dose Offset**: Applies `-1` click (`<= 0.85x` dose), `+1` click (`>= 1.25x` dose), or `+2` clicks (`>= 1.6x` dose), summed with any iced offset. Red Clix is a pure `2×` display multiplier.

### C. Pour Pacing Engine (`pacing.ts`)
- Compares live filtered weight against linear-interpolated `expectedWeightG` and live `flowRateGs` against catch-up `neededRateGs = remainingWaterG / remainingSec`.
- Emits `pour_faster`, `on_pace`, `pour_slower`, `target_reached` (within `1.5g` of step target), `hold`, `stop_pouring`, or `drawdown_overtime` (after final scheduled step until user clicks **Finish Brew**).

---

## 4. Security & Privacy Notes
- **No hardcoded secrets**: Never commit `.env` files or API keys. Optional Gemini API keys are stored solely in the user's browser `localStorage` (`pourcast_gemini_api_key`).
- **Offline-first**: Every LLM feature (`brewReview.ts`, `dailyRecommender.ts`) has a complete, deterministic local engine fallback when no key is configured or network is unavailable.

---

## 5. Potential Next Enhancements
- **Gemini Live API Two-Way Voice**: Stream mic audio + state deltas over WebSockets (using a short-lived ephemeral token backend) for hands-free spoken commands (*"Tare scale"*, *"Finish brew"*).
- **WebBluetooth Smart Scale Support**: Optional direct BLE weight streaming (Acaia, Felicita, Decent, Timemore) feeding into the same `evaluatePourPace` pipeline alongside camera OCR.
- **Mobile PWA**: Add `manifest.webmanifest` + service worker for full-screen mobile phone mounting on a coffee stand.
