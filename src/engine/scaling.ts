import {
  GearItem,
  GrinderType,
  Recipe,
  RecipeStep,
  ScaledRecipe,
  ScalingOptions,
  StepRoundingMode,
} from '../types/coffee';

function roundWeight(value: number): number {
  return Math.max(0, Math.round(value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export interface IcedSplitResult {
  totalLiquidG: number;
  iceG: number;
  hotWaterG: number;
  icePercent: number;
}

/**
 * Deterministic Japanese iced flash-brew split between server ice and hot pour water.
 */
export function calculateIcedSplit(
  totalLiquidG: number,
  icePercent = 40
): IcedSplitResult {
  const safeTotal = Math.max(10, roundWeight(totalLiquidG));
  const safeIcePct = clamp(icePercent, 20, 55);
  const iceG = roundWeight((safeTotal * safeIcePct) / 100);
  const hotWaterG = Math.max(10, safeTotal - iceG);
  return {
    totalLiquidG: safeTotal,
    iceG,
    hotWaterG,
    icePercent: safeIcePct,
  };
}

/**
 * Calculates integer days elapsed since `roastDate` (YYYY-MM-DD).
 */
export function calculateDaysOffRoast(
  roastDate?: string,
  referenceDate: Date = new Date()
): number | null {
  if (!roastDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(roastDate.trim());
  if (!match) return null;

  const roastUtc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3])
  );
  const refUtc = Date.UTC(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  return Math.max(0, Math.round((refUtc - roastUtc) / 86400000));
}

export interface MicroBrewSplitOption {
  label: string;
  cups: number;
  dosePerCupG: number;
  leftoverG: number;
}

/**
 * Suggests practical single-cup or split micro-brew doses for awkward leftover bean weights.
 */
export function suggestMicroBrewSplits(
  remainingG: number,
  targetDoseG = 15
): MicroBrewSplitOption[] {
  const safeRemaining = Number(Math.max(0, remainingG).toFixed(1));
  if (safeRemaining < 5) return [];

  const options: MicroBrewSplitOption[] = [];

  if (safeRemaining <= 26) {
    options.push({
      label: `All-in 1 cup (${safeRemaining.toFixed(1)}g)`,
      cups: 1,
      dosePerCupG: safeRemaining,
      leftoverG: 0,
    });
  }

  if (safeRemaining >= 18) {
    const half = Number((safeRemaining / 2).toFixed(1));
    if (half >= 9 && half <= 24) {
      options.push({
        label: `2 even micro-cups (${half.toFixed(1)}g each)`,
        cups: 2,
        dosePerCupG: half,
        leftoverG: Number((safeRemaining - half * 2).toFixed(1)),
      });
    }
  }

  if (safeRemaining > targetDoseG && safeRemaining - targetDoseG < 9) {
    const scaledSingle = safeRemaining;
    if (!options.some((o) => o.dosePerCupG === scaledSingle)) {
      options.push({
        label: `Zero-waste single cup (${scaledSingle.toFixed(1)}g)`,
        cups: 1,
        dosePerCupG: scaledSingle,
        leftoverG: 0,
      });
    }
  }

  return options;
}

/**
 * Resolves a grinder's step pitch in microns (falling back cleanly from clickMultiplier).
 */
export function getGrinderMicronsPerStep(grinder?: GearItem | null): number {
  if (!grinder) return 30;
  if (typeof grinder.micronsPerStep === 'number' && grinder.micronsPerStep > 0) {
    return grinder.micronsPerStep;
  }
  if (grinder.grinderFamily === 'baratza-encore') {
    return 35;
  }
  const mult = Math.max(0.25, grinder.clickMultiplier ?? 1);
  return 30 / mult;
}

export function getGrinderBaseMicrons(grinder?: GearItem | null): number {
  if (!grinder) return 0;
  if (typeof grinder.baseMicrons === 'number') return grinder.baseMicrons;
  return grinder.grinderFamily === 'baratza-encore' ? 200 : 0;
}

/**
 * Converts a native grinder dial setting into physical target microns.
 */
export function settingToMicrons(
  setting: number,
  grinder?: GearItem | null
): number {
  const base = getGrinderBaseMicrons(grinder);
  const pitch = getGrinderMicronsPerStep(grinder);
  return Math.round(base + setting * pitch);
}

/**
 * Converts physical target microns into a discrete dial setting for a given grinder,
 * honoring explicit rounding mode ('round' = nearest, 'floor' = finer, 'ceil' = coarser).
 */
export function micronsToSetting(
  microns: number,
  grinder?: GearItem | null,
  rounding: StepRoundingMode = 'round'
): number {
  const base = getGrinderBaseMicrons(grinder);
  const pitch = getGrinderMicronsPerStep(grinder);
  const rawSteps = (microns - base) / pitch;

  let snapped: number;
  if (rounding === 'floor') {
    snapped = Math.floor(rawSteps);
  } else if (rounding === 'ceil') {
    snapped = Math.ceil(rawSteps);
  } else {
    snapped = Math.round(rawSteps);
  }

  const min = grinder?.minSetting ?? 1;
  const max = grinder?.maxSetting ?? 120;
  return clamp(snapped, min, max);
}

/**
 * Legacy helper kept for backward compatibility.
 */
export function convertGrinderClicks(
  baseSetting: number,
  multiplier = 1
): number {
  return Math.round(baseSetting * Math.max(0.25, multiplier));
}

/**
 * Scales a stored recipe proportionally to a new coffee bean dose, adapts it for
 * Japanese flash-brew iced coffee, and computes grinder adjustments in physical microns.
 */
export function scaleRecipe(
  recipe: Recipe,
  targetDoseG: number,
  options: ScalingOptions = {
    scalePourDurations: false,
    brewStyle: 'hot',
    icePercent: 40,
  }
): ScaledRecipe {
  const safeDose = Math.max(1, targetDoseG);
  const safeBaseDose = Math.max(1, recipe.doseG);
  const scaleFactor = safeDose / safeBaseDose;

  const brewStyle = options.brewStyle ?? 'hot';
  const totalLiquidG = roundWeight(recipe.waterG * scaleFactor);
  const split =
    brewStyle === 'iced'
      ? calculateIcedSplit(totalLiquidG, options.icePercent ?? 40)
      : {
          totalLiquidG,
          iceG: 0,
          hotWaterG: Math.max(10, totalLiquidG),
          icePercent: 0,
        };

  const { iceG, hotWaterG, icePercent } = split;
  const waterRatioToBase = hotWaterG / Math.max(1, recipe.waterG);

  const tempBoost = brewStyle === 'iced' ? 2 : 0;
  const adjustedRecipeTemp = Math.min(99, recipe.tempC + tempBoost);

  let cursorSec = recipe.steps[0]?.startSec ?? 0;
  let prevTargetWeight = 0;

  const scaledSteps: RecipeStep[] = recipe.steps.map((step, idx) => {
    const isLast = idx === recipe.steps.length - 1;
    let targetWeightG = isLast
      ? hotWaterG
      : roundWeight(step.targetWeightG * waterRatioToBase);

    targetWeightG = Math.max(prevTargetWeight, targetWeightG);
    if (!isLast) {
      targetWeightG = Math.min(hotWaterG, targetWeightG);
    }
    prevTargetWeight = targetWeightG;

    const baseStepTemp = step.tempC ?? recipe.tempC;
    const adjustedStepTemp = Math.min(99, baseStepTemp + tempBoost);

    if (!options.scalePourDurations) {
      return {
        ...step,
        targetWeightG,
        tempC: adjustedStepTemp,
      };
    }

    const baseDuration = Math.max(1, step.endSec - step.startSec);
    const effectiveFactor =
      brewStyle === 'iced' ? waterRatioToBase : scaleFactor;
    const durationMultiplier =
      step.type === 'pour' ? clamp(effectiveFactor, 0.6, 1.75) : 1;
    const newDuration = Math.max(3, Math.round(baseDuration * durationMultiplier));
    const startSec = cursorSec;
    const endSec = startSec + newDuration;
    cursorSec = endSec;

    return {
      ...step,
      startSec,
      endSec,
      targetWeightG,
      tempC: adjustedStepTemp,
    };
  });

  // Compute physical grind shift in microns (1 standard C40 step = 30 µm).
  let doseMicronDelta = 0;
  if (scaleFactor <= 0.85) doseMicronDelta = -30;
  else if (scaleFactor >= 1.6) doseMicronDelta = 60;
  else if (scaleFactor >= 1.25) doseMicronDelta = 30;

  const icedMicronDelta =
    brewStyle === 'iced' ? (icePercent >= 45 ? -90 : -60) : 0;
  const totalMicronDelta = doseMicronDelta + icedMicronDelta;

  // Base recipe clicks are stored in standard 30 µm units unless overridden.
  const baseRecipeMicrons =
    typeof recipe.c40Clicks === 'number' ? recipe.c40Clicks * 30 : 600;
  const targetMicrons = Math.max(200, baseRecipeMicrons + totalMicronDelta);

  const rounding: StepRoundingMode = options.stepRounding ?? 'round';
  const activeGrinder = options.grinder ?? null;

  const recommendedC40Clicks =
    typeof recipe.c40Clicks === 'number'
      ? micronsToSetting(
          targetMicrons,
          activeGrinder?.grinderFamily === 'baratza-encore' ? null : activeGrinder,
          rounding
        )
      : undefined;

  const recommendedEncoreSetting =
    typeof recipe.encoreSetting === 'number'
      ? clamp(
          Math.round(recipe.encoreSetting + totalMicronDelta / 35),
          1,
          40
        )
      : undefined;

  const c40AdjustmentDelta = Math.round(
    totalMicronDelta / getGrinderMicronsPerStep(activeGrinder)
  );

  return {
    ...recipe,
    baseDoseG: recipe.doseG,
    baseWaterG: recipe.waterG,
    doseG: Number(safeDose.toFixed(1)),
    waterG: hotWaterG,
    tempC: adjustedRecipeTemp,
    scaleFactor,
    scalePourDurations: options.scalePourDurations,
    brewStyle,
    totalLiquidG,
    iceG,
    hotWaterG,
    c40AdjustmentDelta,
    recommendedC40Clicks,
    recommendedEncoreSetting,
    steps: scaledSteps,
  };
}

export function formatGrinderSetting(
  grinder: GrinderType | 'custom',
  value: number,
  multiplier = 1,
  grinderGear?: GearItem | null
): string {
  const rounded = Math.round(value);
  const microns = grinderGear ? settingToMicrons(rounded, grinderGear) : null;
  const micronSuffix = microns !== null ? ` · ~${microns} µm` : '';

  if (grinder === 'baratza-encore') {
    return `Setting ${rounded}${micronSuffix}`;
  }
  if (grinder === 'custom') {
    return `Step ${rounded}${micronSuffix}`;
  }
  const multLabel = multiplier > 1 ? ` (${multiplier}×)` : '';
  return `${rounded} clicks${multLabel}${micronSuffix}`;
}

export function formatRatio(doseG: number, waterG: number): string {
  if (doseG <= 0) return '1:0';
  return `1:${(waterG / doseG).toFixed(1)}`;
}