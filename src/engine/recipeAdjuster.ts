import {
  CoffeeBean,
  DrinkerProfile,
  FunkyAdjustmentResult,
  GrinderType,
  Recipe,
} from '../types/coffee';
import { callGeminiGenerateContent } from '../services/brewAiClient';
import { getAppSettings } from '../storage/db';
import { formatGrinderSetting, formatRatio } from './scaling';

export interface FunkyAdjustmentInput {
  baseRecipe: Recipe;
  bean: CoffeeBean | null;
  customBeanText: string;
  twistGoal: string;
  grinder: GrinderType;
  palateProfile?: DrinkerProfile | null;
}

function buildAdjustedSteps(
  base: Recipe,
  newWaterG: number,
  tempDelta: number
): Recipe['steps'] {
  const waterRatio = newWaterG / Math.max(1, base.waterG);
  let prevTarget = 0;

  return base.steps.map((step, idx) => {
    const isLast = idx === base.steps.length - 1;
    let targetWeightG = isLast
      ? newWaterG
      : Math.round(step.targetWeightG * waterRatio);
    targetWeightG = Math.max(prevTarget, targetWeightG);
    if (!isLast) targetWeightG = Math.min(newWaterG, targetWeightG);
    prevTarget = targetWeightG;

    const baseStepTemp = step.tempC ?? base.tempC;
    const adjustedStepTemp = Math.min(99, Math.max(65, baseStepTemp + tempDelta));

    return {
      ...step,
      id: `${step.id}-fx`,
      targetWeightG,
      tempC: adjustedStepTemp,
    };
  });
}

export function adjustRecipeForBeanLocal(
  input: FunkyAdjustmentInput,
  errorNote?: string
): FunkyAdjustmentResult {
  const { baseRecipe, bean, customBeanText, twistGoal, grinder } = input;
  const beanDesc =
    customBeanText.trim() ||
    (bean
      ? `${bean.name} (${bean.origin}, ${bean.process}, ${bean.roastLevel} roast — ${bean.tastingNotes})`
      : 'Specialty single-origin filter coffee');

  const text = `${beanDesc} ${twistGoal}`.toLowerCase();

  let tempDelta = 0;
  let grindDelta = 0;
  let ratioTarget: number | null = null;
  const reasons: string[] = [];

  if (
    text.includes('anaerobic') ||
    text.includes('ferment') ||
    text.includes('natural') ||
    text.includes('co-ferment') ||
    text.includes('funky')
  ) {
    tempDelta -= 3;
    grindDelta += 1;
    ratioTarget = 15.5;
    reasons.push(
      'Dropped water temperature by 3°C and opened grind +1 step to curb over-extracted ferment bitterness while keeping juicy fruit sweetness.'
    );
  } else if (text.includes('dark') || text.includes('medium-dark')) {
    tempDelta -= 5;
    grindDelta += 2;
    ratioTarget = 15.0;
    reasons.push(
      'Lowered temperature by 5°C, coarsened grind +2, and tightened ratio to ~1:15 to keep body chocolatey without roast astringency.'
    );
  } else if (text.includes('decaf')) {
    tempDelta -= 2;
    grindDelta += 2;
    reasons.push(
      'Coarsened grind +2 and lowered temp 2°C since decaf beans fracture into more fines and extract quickly.'
    );
  } else if (
    text.includes('light') ||
    text.includes('washed') ||
    text.includes('gesha') ||
    text.includes('geisha') ||
    text.includes('ethiopia') ||
    text.includes('kenya')
  ) {
    tempDelta += 1;
    grindDelta -= 1;
    ratioTarget = 16.7;
    reasons.push(
      'Nudged temperature +1°C and refined grind -1 step to boost floral clarity and sweet acidity on dense light-roast beans.'
    );
  } else if (text.includes('honey')) {
    tempDelta -= 1;
    ratioTarget = 16.0;
    reasons.push(
      'Set a balanced 1:16 ratio and -1°C temperature tweak to highlight honey-process caramel sweetness.'
    );
  }

  if (text.includes('sweet') || text.includes('syrup')) {
    ratioTarget = Math.min(ratioTarget ?? 16.0, 15.5);
    reasons.push('Tightened ratio slightly for a rounder, sweeter cup.');
  } else if (text.includes('clean') || text.includes('tea') || text.includes('clarity')) {
    ratioTarget = Math.max(ratioTarget ?? 16.5, 17.0);
    reasons.push('Opened ratio toward 1:17 for tea-like clarity.');
  } else if (text.includes('bitter') || text.includes('astringen')) {
    tempDelta -= 2;
    grindDelta += 1;
    reasons.push('Extra -2°C & +1 coarser step to smooth out finish.');
  }

  const newTempC = Math.min(99, Math.max(82, baseRecipe.tempC + tempDelta));
  const baseRatio = baseRecipe.waterG / Math.max(1, baseRecipe.doseG);
  const effectiveRatio = ratioTarget ?? baseRatio;
  const newWaterG = Math.round(baseRecipe.doseG * effectiveRatio);

  const baseC40 = baseRecipe.c40Clicks ?? 22;
  const baseEncore = baseRecipe.encoreSetting ?? 16;
  const newC40 = Math.max(8, Math.min(45, baseC40 + grindDelta));
  const newEncore = Math.max(1, Math.min(40, baseEncore + grindDelta));

  const changesSummary: string[] = [];
  if (newTempC !== baseRecipe.tempC) {
    changesSummary.push(`Temp: ${baseRecipe.tempC}°C → ${newTempC}°C`);
  }
  if (newWaterG !== baseRecipe.waterG) {
    changesSummary.push(
      `Water / Ratio: ${baseRecipe.waterG}g (${formatRatio(
        baseRecipe.doseG,
        baseRecipe.waterG
      )}) → ${newWaterG}g (${formatRatio(baseRecipe.doseG, newWaterG)})`
    );
  }
  const activeBaseGrind = grinder === 'baratza-encore' ? baseEncore : baseC40;
  const activeNewGrind = grinder === 'baratza-encore' ? newEncore : newC40;
  if (activeNewGrind !== activeBaseGrind) {
    changesSummary.push(
      `${grinder === 'baratza-encore' ? 'Baratza Encore' : 'Comandante C40'}: ${formatGrinderSetting(
        grinder,
        activeBaseGrind
      )} → ${formatGrinderSetting(grinder, activeNewGrind)}`
    );
  }
  if (changesSummary.length === 0) {
    changesSummary.push('Preset parameters already fit this bean profile closely.');
  }

  const now = Date.now();
  const shortTag = (customBeanText.trim() || bean?.name || 'Bean Remix').slice(0, 22);
  const adjustedRecipe: Recipe = {
    ...baseRecipe,
    id: `recipe-funky-${now}`,
    name: `${baseRecipe.name} · ${shortTag}`,
    waterG: newWaterG,
    tempC: newTempC,
    c40Clicks: newC40,
    encoreSetting: newEncore,
    grindNote: `C40 ${newC40} / Encore ${newEncore}`,
    description: `Adjusted for ${beanDesc}.`,
    isPreset: false,
    isFavorite: false,
    steps: buildAdjustedSteps(baseRecipe, newWaterG, tempDelta),
    createdAt: now,
    updatedAt: now,
  };

  return {
    source: 'local',
    beanSummary: beanDesc,
    adjustedRecipe,
    changesSummary,
    rationale:
      reasons.join(' ') ||
      'Balanced defaults kept for this bean profile with clean extraction targets.',
    errorNote,
  };
}

export async function adjustRecipeForBeanWithLlm(
  input: FunkyAdjustmentInput,
  apiKey?: string
): Promise<FunkyAdjustmentResult> {
  const settings = getAppSettings();
  const effectiveSettings = apiKey ? { ...settings, apiKey: apiKey.trim() } : settings;
  if (effectiveSettings.authMode === 'byok' && !effectiveSettings.apiKey.trim()) {
    return adjustRecipeForBeanLocal(input);
  }

  const { baseRecipe, bean, customBeanText, twistGoal, grinder, palateProfile } = input;
  const beanDesc =
    customBeanText.trim() ||
    (bean
      ? `${bean.name} (${bean.origin}, ${bean.process}, ${bean.roastLevel} roast — ${bean.tastingNotes})`
      : 'Specialty filter bean');

  const payload = {
    beanProfile: beanDesc,
    desiredTwist: twistGoal || 'Best balanced extraction for this bean',
    drinkerPalateProfile: palateProfile
      ? {
          name: palateProfile.name,
          targetBody: palateProfile.targetBody,
          preferredNotes: palateProfile.preferredNotes,
          dislikedNotes: palateProfile.dislikedNotes,
          preferredStyle: palateProfile.preferredStyle,
        }
      : undefined,
    grinder,
    baseRecipe: {
      name: baseRecipe.name,
      brewer: baseRecipe.brewer,
      doseG: baseRecipe.doseG,
      waterG: baseRecipe.waterG,
      tempC: baseRecipe.tempC,
      c40Clicks: baseRecipe.c40Clicks,
      encoreSetting: baseRecipe.encoreSetting,
      steps: baseRecipe.steps.map((s) => ({
        label: s.label,
        type: s.type,
        startSec: s.startSec,
        endSec: s.endSec,
        targetWeightG: s.targetWeightG,
        tempC: s.tempC ?? baseRecipe.tempC,
        switchState: s.switchState,
      })),
    },
  };

  const prompt =
    'You are an expert specialty coffee barista (V60 & Hario Switch). ' +
    'Adjust the baseRecipe to get the best cup out of beanProfile, desiredTwist, and drinkerPalateProfile (if provided). ' +
    'Return strict JSON with: tempC (number, 80-99), waterG (number, reasonable 1:14 to 1:18 ratio for doseG), ' +
    'c40Clicks (integer 16-90 for Comandante C40 StarWave), encoreSetting (integer 1-40), tempDeltaPerStep (number, -8 to +5), ' +
    'changesSummary (string[], 2-4 concise bullet changes), rationale (string, 1-2 sentences).';

  try {
    const { text: raw } = await callGeminiGenerateContent({
      model: effectiveSettings.tuningModel || 'gemini-4-hydrogen',
      systemInstruction: prompt,
      prompt: `Input:\n${JSON.stringify(payload)}`,
      responseMimeType: 'application/json',
      temperature: 0.4,
      settings: effectiveSettings,
    });

    const parsed = JSON.parse(raw) as {
      tempC?: number;
      waterG?: number;
      c40Clicks?: number;
      encoreSetting?: number;
      tempDeltaPerStep?: number;
      changesSummary?: string[];
      rationale?: string;
    };

    const newTempC = Math.min(
      99,
      Math.max(80, Math.round(parsed.tempC ?? baseRecipe.tempC))
    );
    const minWater = Math.round(baseRecipe.doseG * 13);
    const maxWater = Math.round(baseRecipe.doseG * 19);
    const newWaterG = Math.min(
      maxWater,
      Math.max(minWater, Math.round(parsed.waterG ?? baseRecipe.waterG))
    );
    const newC40 = Math.min(
      90,
      Math.max(16, Math.round(parsed.c40Clicks ?? baseRecipe.c40Clicks ?? 35))
    );
    const newEncore = Math.min(
      40,
      Math.max(1, Math.round(parsed.encoreSetting ?? baseRecipe.encoreSetting ?? 16))
    );
    const stepDelta =
      typeof parsed.tempDeltaPerStep === 'number'
        ? parsed.tempDeltaPerStep
        : newTempC - baseRecipe.tempC;

    const now = Date.now();
    const shortTag = (customBeanText.trim() || bean?.name || 'AI Remix').slice(0, 22);
    const adjustedRecipe: Recipe = {
      ...baseRecipe,
      id: `recipe-funky-${now}`,
      name: `${baseRecipe.name} · ${shortTag}`,
      waterG: newWaterG,
      tempC: newTempC,
      c40Clicks: newC40,
      encoreSetting: newEncore,
      grindNote: `C40 ${newC40} / Encore ${newEncore}`,
      description: `AI adjusted for ${beanDesc}.`,
      isPreset: false,
      isFavorite: false,
      steps: buildAdjustedSteps(baseRecipe, newWaterG, stepDelta),
      createdAt: now,
      updatedAt: now,
    };

    return {
      source: 'gemini',
      beanSummary: beanDesc,
      adjustedRecipe,
      changesSummary: Array.isArray(parsed.changesSummary)
        ? parsed.changesSummary
        : [`Temp ${newTempC}°C`, `Water ${newWaterG}g`],
      rationale: parsed.rationale || `Adjusted ${baseRecipe.name} for ${beanDesc}.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gemini request failed';
    return adjustRecipeForBeanLocal(
      input,
      `Gemini unavailable (${msg}) — used built-in bean adjuster.`
    );
  }
}
