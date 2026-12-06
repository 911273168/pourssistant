import {
  BrewLlmReview,
  BrewRecord,
  BrewSample,
  PourFeelTag,
  ScaledRecipe,
  TasteTag,
} from '../types/coffee';
import { formatSeconds } from './pacing';

const GEMINI_KEY_STORAGE = 'pourcast_gemini_api_key';

export interface StepTelemetry {
  label: string;
  type: string;
  targetWeightG: number;
  actualWeightG: number | null;
  weightDeltaG: number | null;
  nominalFlowGs: number;
  avgFlowGs: number;
  tempC: number;
}

export interface BrewTelemetry {
  waterDeltaG: number;
  scheduledDurationSec: number;
  durationDeltaSec: number;
  avgPourFlowGs: number;
  peakFlowGs: number;
  stepTelemetry: StepTelemetry[];
}

export function getSavedGeminiApiKey(): string {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(GEMINI_KEY_STORAGE) ?? '';
}

export function saveGeminiApiKey(key: string): void {
  if (typeof window === 'undefined') return;
  const trimmed = key.trim();
  if (trimmed) {
    window.localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
  } else {
    window.localStorage.removeItem(GEMINI_KEY_STORAGE);
  }
}

export function computeBrewTelemetry(
  recipe: ScaledRecipe,
  samples: BrewSample[],
  durationSec: number,
  actualWaterG: number
): BrewTelemetry {
  const scheduledDurationSec =
    recipe.steps[recipe.steps.length - 1]?.endSec ?? 0;
  const waterDeltaG = Number((actualWaterG - recipe.waterG).toFixed(1));
  const durationDeltaSec = Math.round(durationSec - scheduledDurationSec);

  const pourFlows = samples
    .filter((s) => s.flowRateGs > 0.3)
    .map((s) => s.flowRateGs);
  const avgPourFlowGs =
    pourFlows.length > 0
      ? Number(
          (pourFlows.reduce((a, b) => a + b, 0) / pourFlows.length).toFixed(1)
        )
      : 0;
  const peakFlowGs =
    pourFlows.length > 0 ? Number(Math.max(...pourFlows).toFixed(1)) : 0;

  let prevTarget = 0;
  const stepTelemetry: StepTelemetry[] = recipe.steps.map((step) => {
    const stepSamples = samples.filter(
      (s) => s.tSec >= step.startSec && s.tSec <= step.endSec
    );
    const endSample = stepSamples[stepSamples.length - 1] ?? null;
    const actualWeightG = endSample ? endSample.weightG : null;
    const weightDeltaG =
      actualWeightG !== null
        ? Number((actualWeightG - step.targetWeightG).toFixed(1))
        : null;
    const dur = Math.max(1, step.endSec - step.startSec);
    const nominalFlowGs =
      step.type === 'pour'
        ? Number(((step.targetWeightG - prevTarget) / dur).toFixed(1))
        : 0;
    const stepFlows = stepSamples
      .filter((s) => s.flowRateGs > 0.2)
      .map((s) => s.flowRateGs);
    const avgFlowGs =
      stepFlows.length > 0
        ? Number(
            (stepFlows.reduce((a, b) => a + b, 0) / stepFlows.length).toFixed(1)
          )
        : 0;

    prevTarget = step.targetWeightG;
    return {
      label: step.label,
      type: step.type,
      targetWeightG: step.targetWeightG,
      actualWeightG,
      weightDeltaG,
      nominalFlowGs,
      avgFlowGs,
      tempC: step.tempC ?? recipe.tempC,
    };
  });

  return {
    waterDeltaG,
    scheduledDurationSec,
    durationDeltaSec,
    avgPourFlowGs,
    peakFlowGs,
    stepTelemetry,
  };
}

export interface ReviewContext {
  brew: Pick<
    BrewRecord,
    | 'recipeName'
    | 'brewer'
    | 'beanName'
    | 'actualDoseG'
    | 'brewStyle'
    | 'iceG'
    | 'targetWaterG'
    | 'actualWaterG'
    | 'grinderType'
    | 'c40Clicks'
    | 'encoreSetting'
    | 'grindNote'
    | 'durationSec'
    | 'rating'
    | 'tasteTag'
    | 'pourFeel'
    | 'notes'
  >;
  recipe: ScaledRecipe;
  telemetry: BrewTelemetry;
}

export function generateLocalBrewReview(
  ctx: ReviewContext,
  errorNote?: string
): BrewLlmReview {
  const { brew, telemetry } = ctx;
  const highlights: string[] = [];
  const watchouts: string[] = [];
  const nextTimeSuggestions: string[] = [];

  if (Math.abs(telemetry.waterDeltaG) <= 3) {
    highlights.push(
      `Total water hit ${brew.actualWaterG.toFixed(1)}g (within ${Math.abs(
        telemetry.waterDeltaG
      ).toFixed(1)}g of ${brew.targetWaterG}g target).`
    );
  } else {
    const dir = telemetry.waterDeltaG > 0 ? 'over' : 'under';
    watchouts.push(
      `Final water finished ${Math.abs(telemetry.waterDeltaG).toFixed(
        1
      )}g ${dir} target (${brew.actualWaterG.toFixed(1)}g vs ${
        brew.targetWaterG
      }g).`
    );
    nextTimeSuggestions.push(
      telemetry.waterDeltaG > 0
        ? 'Stop pouring 3–4g earlier to account for kettle tail-off.'
        : 'Top up final pour smoothly to hit full brew ratio.'
    );
  }

  if (Math.abs(telemetry.durationDeltaSec) <= 10) {
    highlights.push(
      `Total drawdown finished in ${formatSeconds(
        brew.durationSec
      )}, right on schedule (${formatSeconds(telemetry.scheduledDurationSec)}).`
    );
  } else if (telemetry.durationDeltaSec > 10) {
    watchouts.push(
      `Drawdown ran +${telemetry.durationDeltaSec}s slower than target (${formatSeconds(
        brew.durationSec
      )}).`
    );
    nextTimeSuggestions.push(
      'Go 1–2 clicks coarser on your grinder or reduce agitation/swirling to speed up drawdown.'
    );
  } else {
    watchouts.push(
      `Drawdown finished ${Math.abs(
        telemetry.durationDeltaSec
      )}s faster than target (${formatSeconds(brew.durationSec)}).`
    );
    nextTimeSuggestions.push(
      'Grind 1–2 clicks finer to build slightly more bed resistance and sweetness.'
    );
  }

  if (telemetry.peakFlowGs > 9.5) {
    watchouts.push(
      `Pour rate spiked to ${telemetry.peakFlowGs.toFixed(
        1
      )} g/s, which can disturb the coffee bed and cause channeling.`
    );
    nextTimeSuggestions.push(
      'Keep peak flow below 7–8 g/s with a gentler kettle tilt.'
    );
  } else if (telemetry.avgPourFlowGs > 0) {
    highlights.push(
      `Controlled pouring flow (avg ${telemetry.avgPourFlowGs.toFixed(
        1
      )} g/s, peak ${telemetry.peakFlowGs.toFixed(1)} g/s).`
    );
  }

  const bigPhaseMiss = telemetry.stepTelemetry.find(
    (s) => s.weightDeltaG !== null && Math.abs(s.weightDeltaG) > 10
  );
  if (bigPhaseMiss && bigPhaseMiss.weightDeltaG !== null) {
    watchouts.push(
      `${bigPhaseMiss.label} ended ${
        bigPhaseMiss.weightDeltaG > 0 ? '+' : ''
      }${bigPhaseMiss.weightDeltaG.toFixed(1)}g vs target.`
    );
  }

  let suggestedGrindAdjustment = 'Keep current grind setting';
  const grinder = brew.grinderType ?? 'comandante-c40';
  const isEncore = grinder === 'baratza-encore';
  const currentGrindNum = isEncore ? brew.encoreSetting : brew.c40Clicks;
  const grinderName = isEncore ? 'Baratza Encore' : 'Comandante C40';
  const unitLabel = isEncore ? 'setting' : 'clicks';
  const minBound = isEncore ? 1 : 8;
  const maxBound = isEncore ? 40 : 45;

  const finerLabel =
    typeof currentGrindNum === 'number'
      ? `Try ${Math.max(minBound, currentGrindNum - 1)}–${Math.max(minBound, currentGrindNum - 2)} ${unitLabel} on ${grinderName} (1–2 finer)`
      : 'Grind 1–2 steps finer';
  const coarserLabel =
    typeof currentGrindNum === 'number'
      ? `Try ${Math.min(maxBound, currentGrindNum + 1)}–${Math.min(maxBound, currentGrindNum + 2)} ${unitLabel} on ${grinderName} (1–2 coarser)`
      : 'Grind 1–2 steps coarser';
  const taste: TasteTag = brew.tasteTag;
  const feel: PourFeelTag = brew.pourFeel ?? '';

  if (taste === 'sour' || taste === 'weak') {
    suggestedGrindAdjustment = finerLabel;
    nextTimeSuggestions.push(
      `Cup tasted under-extracted/sour — ${finerLabel} or increase water temp by +2°C.`
    );
  } else if (taste === 'bitter' || taste === 'strong') {
    suggestedGrindAdjustment = coarserLabel;
    nextTimeSuggestions.push(
      `Cup leaned bitter/heavy — ${coarserLabel} or drop water temp by 2°C.`
    );
  } else if (taste === 'balanced' && brew.rating >= 4) {
    nextTimeSuggestions.push(
      typeof currentGrindNum === 'number'
        ? `Extraction tasted balanced — lock in ${grinderName} at ${currentGrindNum} ${unitLabel}.`
        : 'Extraction tasted balanced — lock in this grind size and repeat.'
    );
  }

  if (feel === 'channeling' || feel === 'uneven_bed') {
    nextTimeSuggestions.push(
      'Pour in tighter concentric spirals and give a gentle Rao spin after bloom to flatten the bed.'
    );
  } else if (feel === 'slow_drawdown') {
    suggestedGrindAdjustment = coarserLabel;
    nextTimeSuggestions.push(
      `Slow/stalled drawdown noted — ${coarserLabel} and avoid aggressive swirling.`
    );
  }

  if (nextTimeSuggestions.length === 0) {
    nextTimeSuggestions.push(
      'Add your tasting rating & feedback to get targeted grind/temp tweaks for next time.'
    );
  }

  const grindText =
    typeof currentGrindNum === 'number'
      ? `${isEncore ? 'Encore' : 'C40'} ${currentGrindNum}${isEncore ? '' : ' clicks'}`
      : brew.grindNote || 'grind not set';
  const styleText =
    brew.brewStyle === 'iced' && brew.iceG
      ? ` [Iced: ${brew.iceG}g ice + ${brew.actualWaterG.toFixed(1)}g hot pour]`
      : '';
  const summary = `Brewed ${brew.actualDoseG}g → ${brew.actualWaterG.toFixed(
    1
  )}g in ${formatSeconds(brew.durationSec)} (${grindText})${styleText}. ${
    watchouts.length === 0
      ? 'Clean execution with tight weight and timing control.'
      : watchouts[0]
  }`;

  return {
    source: 'local',
    summary,
    highlights:
      highlights.length > 0
        ? highlights
        : ['Brew completed and telemetry recorded cleanly.'],
    watchouts,
    nextTimeSuggestions,
    suggestedGrindAdjustment,
    errorNote,
    generatedAt: Date.now(),
  };
}

export async function generateBrewReviewWithLlm(
  ctx: ReviewContext,
  apiKey?: string
): Promise<BrewLlmReview> {
  const key = (apiKey ?? getSavedGeminiApiKey()).trim();
  if (!key) {
    return generateLocalBrewReview(ctx);
  }

  const promptPayload = {
    recipe: ctx.brew.recipeName,
    brewer: ctx.brew.brewer,
    bean: ctx.brew.beanName || 'Not specified',
    brewStyle: ctx.brew.brewStyle ?? 'hot',
    iceInServerG: ctx.brew.iceG ?? 0,
    doseG: ctx.brew.actualDoseG,
    targetWaterG: ctx.brew.targetWaterG,
    actualWaterG: ctx.brew.actualWaterG,
    grinder: ctx.brew.grinderType ?? 'comandante-c40',
    comandanteC40Clicks: ctx.brew.c40Clicks,
    baratzaEncoreSetting: ctx.brew.encoreSetting,
    grindSetting: ctx.brew.grindNote,
    durationSec: ctx.brew.durationSec,
    scheduledDurationSec: ctx.telemetry.scheduledDurationSec,
    avgFlowGs: ctx.telemetry.avgPourFlowGs,
    peakFlowGs: ctx.telemetry.peakFlowGs,
    steps: ctx.telemetry.stepTelemetry,
    userFeedback: {
      rating: ctx.brew.rating,
      tasteTag: ctx.brew.tasteTag || 'not provided yet',
      pourFeel: ctx.brew.pourFeel || 'not provided yet',
      notes: ctx.brew.notes || '',
    },
  };

  const systemPrompt =
    'You are an expert specialty filter coffee barista coach (V60 & Hario Switch). ' +
    'Analyze the brew telemetry and user feedback, then return concise JSON with fields: ' +
    'summary (string, 1-2 sentences), highlights (string[], 1-3 items), watchouts (string[], 0-3 items), ' +
    'nextTimeSuggestions (string[], 2-3 specific actionable tweaks referencing grind, water temp, pour speed, or Switch timing), ' +
    'and suggestedGrindAdjustment (short string like "1-2 clicks finer" or "Keep current").';

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        key
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `${systemPrompt}\n\nBrew Data:\n${JSON.stringify(
                    promptPayload,
                    null,
                    2
                  )}`,
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.4,
          },
        }),
      }
    );

    if (!response.ok) {
      throw new Error(`Gemini API HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Empty Gemini response');
    }

    const parsed = JSON.parse(rawText) as Partial<BrewLlmReview>;
    return {
      source: 'gemini',
      summary: parsed.summary || 'Brew analyzed by Gemini.',
      highlights: Array.isArray(parsed.highlights) ? parsed.highlights : [],
      watchouts: Array.isArray(parsed.watchouts) ? parsed.watchouts : [],
      nextTimeSuggestions: Array.isArray(parsed.nextTimeSuggestions)
        ? parsed.nextTimeSuggestions
        : [],
      suggestedGrindAdjustment: parsed.suggestedGrindAdjustment,
      generatedAt: Date.now(),
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Gemini request failed';
    return generateLocalBrewReview(
      ctx,
      `Gemini unavailable (${msg}) — used built-in barista analyzer.`
    );
  }
}
