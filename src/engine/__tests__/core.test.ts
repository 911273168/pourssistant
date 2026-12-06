import { describe, expect, it } from 'vitest';
import { recognizeScaleDigits } from '../../cv/scaleOcr';
import { PRESET_BEANS, PRESET_RECIPES } from '../../data/presets';
import { createBackupPayload, parseBackupPayload } from '../../storage/db';
import { computeBrewTelemetry, generateLocalBrewReview } from '../brewReview';
import { recommendLocalBeanAndRecipe } from '../dailyRecommender';
import { evaluatePourPace } from '../pacing';
import { adjustRecipeForBeanLocal } from '../recipeAdjuster';
import { scaleRecipe } from '../scaling';
import { WeightSignalFilter } from '../weightFilter';

const SEGMENT_MAP: Record<string, [number, number, number, number, number, number, number]> = {
  '0': [1, 1, 1, 1, 1, 1, 0],
  '1': [0, 1, 1, 0, 0, 0, 0],
  '2': [1, 1, 0, 1, 1, 0, 1],
  '3': [1, 1, 1, 1, 0, 0, 1],
  '4': [0, 1, 1, 0, 0, 1, 1],
  '5': [1, 0, 1, 1, 0, 1, 1],
  '6': [1, 0, 1, 1, 1, 1, 1],
  '7': [1, 1, 1, 0, 0, 0, 0],
  '8': [1, 1, 1, 1, 1, 1, 1],
  '9': [1, 1, 1, 1, 0, 1, 1],
};

function renderSevenSegBuffer(text: string, darkOnLight: boolean) {
  const width = 260;
  const height = 96;
  const data = new Uint8ClampedArray(width * height * 4);
  const bg = darkOnLight ? [210, 220, 200] : [14, 18, 26];
  const fg = darkOnLight ? [18, 22, 28] : [245, 250, 255];

  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }

  const fillRect = (rx: number, ry: number, rw: number, rh: number) => {
    const x0 = Math.max(0, Math.round(rx));
    const y0 = Math.max(0, Math.round(ry));
    const x1 = Math.min(width, Math.round(rx + rw));
    const y1 = Math.min(height, Math.round(ry + rh));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = fg[0];
        data[idx + 1] = fg[1];
        data[idx + 2] = fg[2];
      }
    }
  };

  let cx = 20;
  const cy = 14;
  const dw = 34;
  const dh = 66;
  const t = 6;

  for (const ch of text) {
    if (ch === '.') {
      fillRect(cx, cy + dh - t, 7, t);
      cx += 14;
      continue;
    }
    const mask = SEGMENT_MAP[ch];
    if (!mask) continue;
    if (mask[0]) fillRect(cx + t, cy, dw - 2 * t, t);
    if (mask[1]) fillRect(cx + dw - t, cy + t * 0.5, t, dh / 2 - t);
    if (mask[2]) fillRect(cx + dw - t, cy + dh / 2 + t * 0.5, t, dh / 2 - t);
    if (mask[3]) fillRect(cx + t, cy + dh - t, dw - 2 * t, t);
    if (mask[4]) fillRect(cx, cy + dh / 2 + t * 0.5, t, dh / 2 - t);
    if (mask[5]) fillRect(cx, cy + t * 0.5, t, dh / 2 - t);
    if (mask[6]) fillRect(cx + t, cy + dh / 2 - t / 2, dw - 2 * t, t);
    cx += dw + 10;
  }

  return { width, height, data };
}

describe('scaleRecipe', () => {
  it('scales weights proportionally while preserving fixed timings by default', () => {
    const hoffmann = PRESET_RECIPES[0]; // 15g -> 250g, C40 20 clicks
    const scaled = scaleRecipe(hoffmann, 12, { scalePourDurations: false });

    expect(scaled.doseG).toBe(12);
    expect(scaled.waterG).toBe(200);
    expect(scaled.recommendedC40Clicks).toBe(19);
    expect(scaled.steps[0].targetWeightG).toBe(40);
    expect(scaled.steps[scaled.steps.length - 1].targetWeightG).toBe(200);
    expect(scaled.steps[0].startSec).toBe(hoffmann.steps[0].startSec);
    expect(scaled.steps[0].endSec).toBe(hoffmann.steps[0].endSec);
  });

  it('scales pour durations when scalePourDurations is enabled', () => {
    const kasuyaSwitch = PRESET_RECIPES[1]; // 20g -> 280g
    const scaled = scaleRecipe(kasuyaSwitch, 30, { scalePourDurations: true });

    expect(scaled.waterG).toBe(420);
    // First step is a 30s pour -> scaled 1.5x to 45s
    expect(scaled.steps[0].endSec - scaled.steps[0].startSec).toBe(45);
    // Steep step keeps base 30s duration while remaining contiguous
    const steepStep = scaled.steps[3];
    expect(steepStep.type).toBe('steep');
    expect(steepStep.endSec - steepStep.startSec).toBe(30);
    expect(steepStep.startSec).toBe(scaled.steps[2].endSec);
    expect(scaled.steps[0].tempC).toBe(90);
    expect(steepStep.tempC).toBe(70);
  });

  it('adjusts water split, temperature, and Comandante C40 clicks for iced flash brew', () => {
    const hoffmann = PRESET_RECIPES[0]; // 15g -> 250g, 96C, C40 20 clicks
    const iced = scaleRecipe(hoffmann, 15, {
      scalePourDurations: false,
      brewStyle: 'iced',
      icePercent: 40,
    });

    expect(iced.brewStyle).toBe('iced');
    expect(iced.totalLiquidG).toBe(250);
    expect(iced.iceG).toBe(100);
    expect(iced.hotWaterG).toBe(150);
    expect(iced.waterG).toBe(150);
    expect(iced.tempC).toBe(98);
    expect(iced.steps[0].tempC).toBe(98);
    expect(iced.steps[iced.steps.length - 1].targetWeightG).toBe(150);
    expect(iced.c40AdjustmentDelta).toBe(-2);
    expect(iced.recommendedC40Clicks).toBe(18);
    expect(iced.recommendedEncoreSetting).toBe(12);

    // Combined dose down-scale (12g) + iced (40%) => -1 dose + -2 iced = -3 clicks
    const smallIced = scaleRecipe(hoffmann, 12, {
      scalePourDurations: false,
      brewStyle: 'iced',
      icePercent: 40,
    });
    expect(smallIced.iceG).toBe(80);
    expect(smallIced.hotWaterG).toBe(120);
    expect(smallIced.recommendedC40Clicks).toBe(17);
    expect(smallIced.recommendedEncoreSetting).toBe(11);
  });
});

describe('WeightSignalFilter', () => {
  it('ignores single-frame OCR glitches and avoids false auto-start on jitter', () => {
    const filter = new WeightSignalFilter();

    // Resting scale jitter around 0.0g (+/- 0.5g) should NOT trigger auto-start.
    const jitter = [0.0, 0.4, -0.2, 0.5, 0.1, -0.3, 0.3];
    for (let i = 0; i < jitter.length; i++) {
      const state = filter.push(jitter[i], 0.9, i * 150, true);
      expect(state.autoStartTriggered).toBe(false);
    }

    // Single-frame +80g OCR glitch is rejected.
    const glitch = filter.push(80.0, 0.9, 1200, true);
    expect(glitch.rejectedSpike).toBe(true);
    expect(glitch.filteredWeightG).toBeLessThan(2);
    expect(glitch.autoStartTriggered).toBe(false);
  });

  it('auto-starts cleanly after sustained pouring and estimates flow rate', () => {
    const filter = new WeightSignalFilter();
    let triggered = false;
    let lastFlow = 0;

    // Pouring at ~5g/s across 1 second (every 125ms)
    for (let i = 0; i <= 8; i++) {
      const tMs = i * 125;
      const weight = (tMs / 1000) * 5;
      const state = filter.push(weight, 0.95, tMs, true);
      if (state.autoStartTriggered) triggered = true;
      lastFlow = state.flowRateGs;
    }

    expect(triggered).toBe(true);
    expect(lastFlow).toBeGreaterThan(3.5);
    expect(lastFlow).toBeLessThan(6.5);
  });
});

describe('evaluatePourPace', () => {
  it('reports pour_faster, on_pace, pour_slower, and target_reached appropriately', () => {
    const recipe = scaleRecipe(PRESET_RECIPES[0], 15);

    // Step 1: 0-10s to 50g (nominal 5 g/s). At t=5s, expected 25g.
    const slow = evaluatePourPace(recipe, 5, 15, 2.0, true);
    expect(slow.directive).toBe('pour_faster');

    const fast = evaluatePourPace(recipe, 5, 38, 8.5, true);
    expect(fast.directive).toBe('pour_slower');

    const steady = evaluatePourPace(recipe, 5, 25, 5.0, true);
    expect(steady.directive).toBe('on_pace');

    const done = evaluatePourPace(recipe, 7, 49.5, 0.2, true);
    expect(done.directive).toBe('target_reached');
  });
});

describe('recognizeScaleDigits', () => {
  it('reads 7-segment LED and LCD decimal weights accurately', () => {
    const ledBuf = renderSevenSegBuffer('14.5', false);
    const ledOut = recognizeScaleDigits(ledBuf, 'auto');
    expect(ledOut.result.weightG).toBe(14.5);
    expect(ledOut.result.detectedPolarity).toBe('light-on-dark');
    expect(ledOut.result.confidence).toBeGreaterThan(0.7);

    const lcdBuf = renderSevenSegBuffer('250.8', true);
    const lcdOut = recognizeScaleDigits(lcdBuf, 'auto');
    expect(lcdOut.result.weightG).toBe(250.8);
    expect(lcdOut.result.detectedPolarity).toBe('dark-on-light');
    expect(lcdOut.result.confidence).toBeGreaterThan(0.7);
  });

  it('ignores leading baseline dust specks before digits', () => {
    const ledBuf = renderSevenSegBuffer('14.5', false);
    // Paint a small 4x4 bright speck near the baseline at x=6 (before first digit at x=20)
    for (let y = 74; y < 78; y++) {
      for (let x = 6; x < 10; x++) {
        const idx = (y * ledBuf.width + x) * 4;
        ledBuf.data[idx] = 250;
        ledBuf.data[idx + 1] = 250;
        ledBuf.data[idx + 2] = 250;
      }
    }
    const out = recognizeScaleDigits(ledBuf, 'auto');
    expect(out.result.weightG).toBe(14.5);
  });
});

describe('brewReview', () => {
  it('computes telemetry and generates actionable next-time suggestions', () => {
    const recipe = scaleRecipe(PRESET_RECIPES[0], 15);
    const samples = [
      { tSec: 5, weightG: 25, targetWeightG: 25, flowRateGs: 5, phaseLabel: 'Bloom Pour', switchState: 'open' as const },
      { tSec: 50, weightG: 70, targetWeightG: 67, flowRateGs: 4.2, phaseLabel: 'Pour 2 (40%)', switchState: 'open' as const },
      { tSec: 120, weightG: 251, targetWeightG: 250, flowRateGs: 3.5, phaseLabel: 'Final Pour (100%)', switchState: 'open' as const },
    ];
    const telemetry = computeBrewTelemetry(recipe, samples, 210, 251);
    expect(telemetry.waterDeltaG).toBe(1);
    expect(telemetry.durationDeltaSec).toBe(30);

    const review = generateLocalBrewReview({
      brew: {
        recipeName: recipe.name,
        brewer: recipe.brewer,
        actualDoseG: 15,
        targetWaterG: 250,
        actualWaterG: 251,
        c40Clicks: 20,
        grindNote: '20 clicks',
        durationSec: 210,
        rating: 3,
        tasteTag: 'bitter',
        pourFeel: 'slow_drawdown',
        notes: 'Finished slightly astringent',
      },
      recipe,
      telemetry,
    });

    expect(review.source).toBe('local');
    expect(review.watchouts.length).toBeGreaterThan(0);
    expect(review.nextTimeSuggestions.length).toBeGreaterThan(0);
    expect(review.suggestedGrindAdjustment).toContain('21–22 clicks');
  });
});

describe('recommendLocalBeanAndRecipe', () => {
  it('prioritizes finishing low bean bags and matches flavor/iced preferences', () => {
    const lowBagRec = recommendLocalBeanAndRecipe(
      PRESET_BEANS,
      PRESET_RECIPES,
      {
        flavorGoal: 'bright_floral',
        tempPref: 'hot',
        brewerPref: 'v60',
        prioritizeLowBag: true,
        cravingNote: '',
      }
    );

    // Kenya Nyeri has 12.8g remaining -> should suggest finishing all 12.8g
    expect(lowBagRec.beanId).toBe('bean-kenya-end-of-bag');
    expect(lowBagRec.recommendedDoseG).toBe(12.8);
    expect(lowBagRec.recommendedStyle).toBe('hot');

    const fruityIcedRec = recommendLocalBeanAndRecipe(
      PRESET_BEANS,
      PRESET_RECIPES,
      {
        flavorGoal: 'fruity_funky',
        tempPref: 'iced',
        brewerPref: 'hario-switch',
        prioritizeLowBag: false,
        cravingNote: 'strawberry',
      }
    );

    expect(fruityIcedRec.beanId).toBe('bean-colombia-pink-bourbon');
    expect(fruityIcedRec.recommendedStyle).toBe('iced');
  });
});

describe('backupPayload', () => {
  it('round-trips recipes, beans, and brews through JSON backup/restore validation', () => {
    const payload = createBackupPayload(PRESET_RECIPES, PRESET_BEANS, []);
    const serialized = JSON.stringify(payload);
    const parsed = parseBackupPayload(serialized);

    expect(parsed.app).toBe('pourssistant');
    expect(parsed.recipes.length).toBe(PRESET_RECIPES.length);
    expect(parsed.beans.length).toBe(PRESET_BEANS.length);
    expect(parsed.brews.length).toBe(0);
    expect(() => parseBackupPayload('{"invalid": true}')).toThrow();
  });
});

describe('adjustRecipeForBeanLocal', () => {
  it('adapts a preset recipe for anaerobic natural beans and Baratza Encore', () => {
    const hoffmann = PRESET_RECIPES[0]; // 15g, 250g, 96C, C40 20, Encore 14
    const res = adjustRecipeForBeanLocal({
      baseRecipe: hoffmann,
      bean: null,
      customBeanText: 'Anaerobic Natural Colombia',
      twistGoal: 'sweet syrupy cup',
      grinder: 'baratza-encore',
    });

    expect(res.source).toBe('local');
    expect(res.adjustedRecipe.tempC).toBeLessThan(hoffmann.tempC);
    expect(res.adjustedRecipe.encoreSetting).toBeGreaterThan(
      hoffmann.encoreSetting!
    );
    expect(res.adjustedRecipe.steps[0].tempC).toBe(res.adjustedRecipe.tempC);
    expect(res.changesSummary.some((c) => c.includes('Baratza Encore'))).toBe(
      true
    );
  });
});
