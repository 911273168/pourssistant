import { FilteredWeightState } from '../types/coffee';

interface SamplePoint {
  tMs: number;
  weightG: number;
}

export interface WeightFilterConfig {
  minConfidence: number;
  /** Maximum instantaneous jump (g) accepted in a single frame without confirmation. */
  spikeJumpThresholdG: number;
  /** Minimum sustained gain (g) above baseline to auto-start the brew timer. */
  autoStartThresholdG: number;
  /** Minimum consecutive rising samples required before auto-start fires. */
  autoStartConfirmCount: number;
  /** Minimum elapsed ms of sustained gain before auto-start fires. */
  autoStartConfirmMs: number;
}

const DEFAULT_CONFIG: WeightFilterConfig = {
  minConfidence: 0.45,
  spikeJumpThresholdG: 25,
  autoStartThresholdG: 1.2,
  autoStartConfirmCount: 3,
  autoStartConfirmMs: 300,
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Fluctuation-aware signal filter for camera-read scale weights.
 * Rejects single-frame OCR glitches, smooths scale jitter via rolling median + EMA,
 * computes linear-regression flow rate (g/s), and detects sustained pouring for auto-start.
 */
export class WeightSignalFilter {
  private config: WeightFilterConfig;
  private medianWindow: number[] = [];
  private history: SamplePoint[] = [];
  private pendingJumpBuffer: number[] = [];
  private emaWeight: number | null = null;
  private tareOffsetG = 0;

  private baselineWeightG: number | null = null;
  private riseStreakCount = 0;
  private riseStartMs: number | null = null;
  private autoStarted = false;

  constructor(config: Partial<WeightFilterConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  reset(keepTare = false): void {
    this.medianWindow = [];
    this.history = [];
    this.pendingJumpBuffer = [];
    this.emaWeight = null;
    if (!keepTare) {
      this.tareOffsetG = 0;
    }
    this.baselineWeightG = null;
    this.riseStreakCount = 0;
    this.riseStartMs = null;
    this.autoStarted = false;
  }

  tare(): void {
    if (this.emaWeight !== null) {
      this.tareOffsetG += this.emaWeight;
      this.emaWeight = 0;
      this.history = [];
      this.medianWindow = [0];
      this.baselineWeightG = 0;
      this.riseStreakCount = 0;
      this.riseStartMs = null;
    }
  }

  markBrewStarted(): void {
    this.autoStarted = true;
  }

  push(
    rawScaleWeightG: number | null,
    confidence: number,
    tMs: number,
    armedForAutoStart: boolean
  ): FilteredWeightState {
    if (rawScaleWeightG === null || confidence < this.config.minConfidence) {
      const current = this.emaWeight ?? 0;
      return {
        rawWeightG: rawScaleWeightG,
        filteredWeightG: Number(current.toFixed(1)),
        flowRateGs: this.computeFlowRate(tMs),
        isStable: this.checkStability(),
        rejectedSpike: false,
        autoStartTriggered: false,
        confidence,
      };
    }

    const zeroedRaw = rawScaleWeightG - this.tareOffsetG;
    let rejectedSpike = false;

    if (this.emaWeight !== null) {
      const jump = Math.abs(zeroedRaw - this.emaWeight);
      if (jump > this.config.spikeJumpThresholdG) {
        // Require 3 mutually consistent readings before accepting a large step change
        // (e.g. placing/removing server) vs rejecting a single-frame OCR glitch.
        this.pendingJumpBuffer.push(zeroedRaw);
        const recent = this.pendingJumpBuffer.slice(-3);
        const isConsistentStep =
          recent.length === 3 &&
          Math.max(...recent) - Math.min(...recent) <= 4.0;

        if (!isConsistentStep) {
          rejectedSpike = true;
          return {
            rawWeightG: rawScaleWeightG,
            filteredWeightG: Number(this.emaWeight.toFixed(1)),
            flowRateGs: this.computeFlowRate(tMs),
            isStable: false,
            rejectedSpike: true,
            autoStartTriggered: false,
            confidence,
          };
        }
        this.pendingJumpBuffer = [];
        this.medianWindow = [...recent];
      } else {
        this.pendingJumpBuffer = [];
      }
    }

    this.medianWindow.push(zeroedRaw);
    if (this.medianWindow.length > 3) {
      this.medianWindow.shift();
    }

    const med = median(this.medianWindow);
    this.emaWeight =
      this.emaWeight === null ? med : this.emaWeight * 0.3 + med * 0.7;

    this.history.push({ tMs, weightG: this.emaWeight });
    const cutoff = tMs - 1800;
    while (this.history.length > 2 && this.history[0].tMs < cutoff) {
      this.history.shift();
    }

    const flowRateGs = this.computeFlowRate(tMs);
    const isStable = this.checkStability();

    let autoStartTriggered = false;
    if (armedForAutoStart && !this.autoStarted) {
      if (this.baselineWeightG === null) {
        this.baselineWeightG = this.emaWeight;
      }
      const gain = this.emaWeight - this.baselineWeightG;

      // Update resting baseline slowly if fluctuations stay within +/- 0.8g.
      if (Math.abs(gain) < 0.8 && flowRateGs < 0.4) {
        this.baselineWeightG = this.baselineWeightG * 0.85 + this.emaWeight * 0.15;
        this.riseStreakCount = 0;
        this.riseStartMs = null;
      } else if (
        gain >= this.config.autoStartThresholdG &&
        gain <= 45 &&
        flowRateGs >= 0.45
      ) {
        if (this.riseStartMs === null) {
          this.riseStartMs = tMs;
        }
        this.riseStreakCount++;
        if (
          this.riseStreakCount >= this.config.autoStartConfirmCount &&
          tMs - this.riseStartMs >= this.config.autoStartConfirmMs
        ) {
          this.autoStarted = true;
          autoStartTriggered = true;
        }
      } else if (gain < 0.5) {
        this.riseStreakCount = 0;
        this.riseStartMs = null;
      }
    }

    return {
      rawWeightG: rawScaleWeightG,
      filteredWeightG: Number(this.emaWeight.toFixed(1)),
      flowRateGs,
      isStable,
      rejectedSpike,
      autoStartTriggered,
      confidence,
    };
  }

  private computeFlowRate(nowMs: number): number {
    const windowSamples = this.history.filter((s) => nowMs - s.tMs <= 1200);
    if (windowSamples.length < 2) return 0;

    const t0 = windowSamples[0].tMs;
    const spanSec = (windowSamples[windowSamples.length - 1].tMs - t0) / 1000;
    if (spanSec < 0.15) return 0;

    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    const n = windowSamples.length;

    for (const s of windowSamples) {
      const x = (s.tMs - t0) / 1000;
      const y = s.weightG;
      sumX += x;
      sumY += y;
      sumXY += x * y;
      sumXX += x * x;
    }

    const denom = n * sumXX - sumX * sumX;
    if (Math.abs(denom) < 1e-6) return 0;

    const slope = (n * sumXY - sumX * sumY) / denom;
    if (Math.abs(slope) < 0.15) return 0;
    return Number(slope.toFixed(1));
  }

  private checkStability(): boolean {
    if (this.medianWindow.length < 3) return true;
    const spread =
      Math.max(...this.medianWindow) - Math.min(...this.medianWindow);
    return spread <= 1.2;
  }
}
