import { GrinderType, Recipe, RecipeStep, ScaledRecipe, ScalingOptions } from '../types/coffee';

function roundWeight(value: number): number {
  return Math.max(0, Math.round(value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Scales a stored recipe proportionally to a new coffee bean dose and optionally
 * adapts it for Japanese flash-brew iced coffee (splitting total liquid into
 * server ice + hot pour water, boosting brew temp, and grinding finer on C40).
 */
export function scaleRecipe(
  recipe: Recipe,
  targetDoseG: number,
  options: ScalingOptions = { scalePourDurations: false, brewStyle: 'hot', icePercent: 40 }
): ScaledRecipe {
  const safeDose = Math.max(1, targetDoseG);
  const safeBaseDose = Math.max(1, recipe.doseG);
  const scaleFactor = safeDose / safeBaseDose;

  const brewStyle = options.brewStyle ?? 'hot';
  const icePercent =
    brewStyle === 'iced' ? clamp(options.icePercent ?? 40, 20, 55) : 0;

  const totalLiquidG = roundWeight(recipe.waterG * scaleFactor);
  const iceG =
    brewStyle === 'iced' ? roundWeight((totalLiquidG * icePercent) / 100) : 0;
  const hotWaterG = Math.max(10, totalLiquidG - iceG);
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

    // Maintain monotonic non-decreasing cumulative targets.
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

  // Compute Comandante C40 click adjustment from dose scaling + iced flash-brew offset.
  let doseDelta = 0;
  if (scaleFactor <= 0.85) doseDelta = -1;
  else if (scaleFactor >= 1.6) doseDelta = 2;
  else if (scaleFactor >= 1.25) doseDelta = 1;

  const icedDelta =
    brewStyle === 'iced' ? (icePercent >= 45 ? -3 : -2) : 0;
  const c40AdjustmentDelta = doseDelta + icedDelta;

  const recommendedC40Clicks =
    typeof recipe.c40Clicks === 'number'
      ? Math.max(8, recipe.c40Clicks + c40AdjustmentDelta)
      : undefined;

  const recommendedEncoreSetting =
    typeof recipe.encoreSetting === 'number'
      ? Math.min(40, Math.max(1, recipe.encoreSetting + c40AdjustmentDelta))
      : undefined;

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
  grinder: GrinderType,
  value: number
): string {
  return grinder === 'baratza-encore'
    ? `Setting ${value}`
    : `${value} clicks`;
}

export function formatRatio(doseG: number, waterG: number): string {
  if (doseG <= 0) return '1:0';
  return `1:${(waterG / doseG).toFixed(1)}`;
}
