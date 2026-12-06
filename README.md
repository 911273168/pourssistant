# Pourssistant — Filter Coffee Scale Vision & Pour Coach

**Pourssistant** is a browser-based filter coffee companion for **Hario V60** and **Hario Switch** brewers. It reads real-time mass from any digital coffee scale using local computer vision (7-segment OCR), filters out scale jitter and single-frame glitches, coaches your pouring speed (`Pour faster` / `On pace` / `Pour slower`), scales recipes to exact remaining bean weights (hot or Japanese iced flash-brew) with **Comandante C40** and **Baratza Encore** grinder click adjustments, manages your bean cellar inventory, and reviews completed pours with **Gemini 2.5 Flash** (or a built-in offline barista engine).

---

## Key Features

- **Real-Time Camera Scale Tracking & Mock Simulator**
  - **3 Input Modes**: Live **Webcam**, uploaded **Brew Video**, or an interactive **Mock Scale** (7-segment LED & LCD simulator with adjustable g/s pour speed, `±0.2g` jitter, and `+80g` glitch injection for demos).
  - **Interactive ROI Calibration**: Drag and resize the Region-of-Interest box over your scale's weight digits with live Otsu binary threshold preview and auto/manual polarity (`LED Light-on-Dark` / `LCD Dark-on-Light`).
  - **Fluctuation-Aware Signal Filter**: Rejects single-frame OCR spikes, smooths jitter via 3-sample median + EMA, computes linear-regression flow rate (`g/s`), and triggers **smart auto-start** only on sustained weight gain.
- **Live V60 & Hario Switch Coaching**
  - Phase-based recipes (`Pour`, `Steep`, `Drawdown`) with per-step **water temperature (`°C`)** and **Hario Switch valve state (`Open` / `Closed`)**.
  - Smart curve + catch-up flow rate evaluation with high-contrast visual banners, live target-vs-actual SVG chart, Web Audio phase chimes, and optional Web Speech voice prompts.
  - Overtime-aware timer keeps counting past the final scheduled step until you click **Finish Brew** so true drawdown time is recorded.
- **Zero-Leftover Dose Scaling, Iced Flash Brew & Comandante C40**
  - Scale any recipe proportionally to your exact remaining coffee beans (e.g. `12.8g` left in a bag), with optional pour-duration scaling.
  - **Hot / Iced Toggle**: Adapts any recipe for Japanese Iced Flash Brew (`30%` / `40%` / `50%` ice in server + scaled hot pour targets, `+2°C` water temp boost, and `-2` to `-3` finer C40 clicks).
  - **Comandante C40 Integration**: Built-in click stepper, **Red Clix (2×)** display toggle, and automatic click offsets when scaling dose or switching to iced.
- **Bean Cellar & "What's today's vibes?" Advisor**
  - Track available coffee bags (origin, roaster, process, roast level, tasting notes, and live remaining grams) with automatic mass deduction when saving a brew.
  - Get daily bean + recipe + dose + hot/iced recommendations based on your mood and low-bag priority using **Gemini 2.5 Flash** (with offline local fallback).
- **Post-Brew AI Review, History & Full JSON Backup**
  - End-of-pour telemetry analysis with actionable grind/temp/pouring tweaks, user tasting & pour-feel feedback, next-time change planning, CSV/JSON brew exports, and 1-click **Backup / Restore** of all app data.

---

## Quick Start

### Prerequisites
- **Node.js** `>= 18` and `npm`

### Install & Run
```bash
npm install
npm run dev
```
Open `http://localhost:5173/` in Chrome, Edge, or Safari.

### Run Unit Tests & Production Build
```bash
npm test
npm run build
```

---

## Optional Gemini API Key
Pourssistant works **100% offline** out of the box using its local CV/OCR engine, local barista review engine, and local daily matchmaker.  
To enable live **Gemini 2.5 Flash** reviews and daily vibe recommendations:
1. Click **Gemini Key** in **Brew Studio** (or inside the post-brew review modal).
2. Paste your Gemini API key — it is saved strictly in your browser's `localStorage` (`pourcast_gemini_api_key`) and is never committed or sent anywhere except `generativelanguage.googleapis.com`.

---

## Moving Between Accounts, Browsers, or Machines
1. **Code & Context**: Clone this repository (or unzip the exported project archive). See [AGENTS.md](./AGENTS.md) for full architecture and AI handoff context.
2. **Your App Data (Recipes, Beans & History)**: Click **Backup** in the top navigation bar to download `pourssistant-backup-YYYY-MM-DD.json`, then click **Restore** on any other browser/account to import everything into IndexedDB.
