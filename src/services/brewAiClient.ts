import {
  AppSettings,
  BeanLookupContext,
  BrewRecord,
  CoffeeBean,
  DrinkerProfile,
  GearItem,
  GrinderType,
  Recipe,
  RecipeStep,
  ScaledRecipe,
  SensoryScores,
  SensoryTuneResult,
  SwitchState,
} from '../types/coffee';
import { calculateDaysOffRoast, formatRatio } from '../engine/scaling';
import { getAppSettings } from '../storage/db';

export class AiServiceError extends Error {
  code: 'missing_key' | 'invalid_key' | 'quota' | 'model_not_found' | 'network' | 'unknown';

  constructor(
    message: string,
    code: AiServiceError['code'] = 'unknown'
  ) {
    super(message);
    this.name = 'AiServiceError';
    this.code = code;
  }
}

interface GenerateContentOptions {
  model: string;
  systemInstruction?: string;
  prompt: string;
  responseMimeType?: string;
  responseSchema?: Record<string, unknown>;
  useGoogleSearch?: boolean;
  temperature?: number;
  settings?: AppSettings;
}

interface RawGeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    groundingMetadata?: {
      groundingChunks?: Array<{
        web?: { uri?: string; title?: string };
      }>;
    };
  }>;
  error?: { code?: number; message?: string; status?: string };
}

function classifyHttpError(status: number, bodyText: string, model: string): AiServiceError {
  const lower = bodyText.toLowerCase();
  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid')
  ) {
    return new AiServiceError(
      'Invalid or unauthorized API key. Verify your Google AI Studio key in Settings.',
      'invalid_key'
    );
  }
  if (status === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return new AiServiceError(
      'API quota or rate limit exceeded (429). Check your Google AI Studio quota or try again shortly.',
      'quota'
    );
  }
  if (status === 404 || lower.includes('not found')) {
    return new AiServiceError(
      `Model "${model}" was not found or is not enabled for this API key. You can update the model ID in Settings.`,
      'model_not_found'
    );
  }
  return new AiServiceError(
    `Gemini request failed (HTTP ${status}): ${bodyText.slice(0, 180)}`,
    'unknown'
  );
}

/**
 * Provider-agnostic request dispatcher supporting BYOK (Google AI Studio) and
 * future Hosted Proxy endpoints without changing any UI components.
 */
export async function callGeminiGenerateContent(
  opts: GenerateContentOptions
): Promise<{ text: string; sources: Array<{ title: string; uri: string }> }> {
  const settings = opts.settings ?? getAppSettings();

  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts: [{ text: opts.prompt }] }],
    generationConfig: {
      temperature: opts.temperature ?? 0.35,
      ...(opts.responseMimeType ? { responseMimeType: opts.responseMimeType } : {}),
      ...(opts.responseSchema ? { responseSchema: opts.responseSchema } : {}),
    },
  };

  if (opts.systemInstruction) {
    body.systemInstruction = { parts: [{ text: opts.systemInstruction }] };
  }
  if (opts.useGoogleSearch) {
    body.tools = [{ google_search: {} }];
  }

  let url: string;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (settings.authMode === 'hosted') {
    if (!settings.hostedEndpoint?.trim()) {
      throw new AiServiceError(
        'Hosted mode selected, but no hosted proxy URL is configured in Settings.',
        'missing_key'
      );
    }
    url = settings.hostedEndpoint.trim();
    body.model = opts.model;
  } else {
    const key = settings.apiKey.trim();
    if (!key) {
      throw new AiServiceError(
        'No Google AI Studio API key saved. Add your key in Settings to enable live AI.',
        'missing_key'
      );
    }
    url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      opts.model
    )}:generateContent?key=${encodeURIComponent(key)}`;
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new AiServiceError(
      err instanceof Error ? `Network error: ${err.message}` : 'Network error reaching Gemini API.',
      'network'
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw classifyHttpError(res.status, errText, opts.model);
  }

  const json = (await res.json()) as RawGeminiResponse;
  const candidate = json.candidates?.[0];
  const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  if (!text.trim()) {
    throw new AiServiceError('Empty response returned by Gemini model.', 'unknown');
  }

  const rawChunks = candidate?.groundingMetadata?.groundingChunks ?? [];
  const sources = rawChunks
    .map((c) => c.web)
    .filter((w): w is { uri: string; title?: string } => Boolean(w?.uri))
    .map((w) => ({ title: w.title || w.uri, uri: w.uri }));

  return { text, sources };
}

function extractJsonObject<T>(rawText: string): T {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  const slice =
    firstBrace !== -1 && lastBrace > firstBrace
      ? cleaned.slice(firstBrace, lastBrace + 1)
      : cleaned;
  return JSON.parse(slice) as T;
}

export async function testAiConnection(
  settings: AppSettings
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const t0 = performance.now();
  try {
    const targetModel = settings.lookupModel || 'gemini-2.5-flash-lite';
    const { text } = await callGeminiGenerateContent({
      model: targetModel,
      prompt: 'Reply with strictly the word: OK',
      temperature: 0,
      settings,
    });
    const latencyMs = Math.round(performance.now() - t0);
    return {
      ok: true,
      latencyMs,
      message: `Connected to ${targetModel} (${latencyMs}ms): "${text.trim().slice(0, 40)}"`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - t0);
    return {
      ok: false,
      latencyMs,
      message: err instanceof Error ? err.message : 'Connection test failed.',
    };
  }
}

/**
 * One-time web-grounded bag research using gemini-2.5-flash-lite + google_search.
 */
export async function researchCoffeeBag(
  bean: CoffeeBean,
  settings?: AppSettings
): Promise<BeanLookupContext> {
  const activeSettings = settings ?? getAppSettings();
  const prompt =
    `Look up specialty coffee info and roaster brew guides for this coffee bag:\n` +
    `Name: ${bean.name}\nRoaster: ${bean.roaster || 'Unknown'}\nOrigin: ${
      bean.origin || 'Unknown'
    }\nVarietal: ${bean.varietal || 'Unknown'}\nProcess: ${
      bean.process
    }\nRoast Level: ${bean.roastLevel}\n\n` +
    `Return ONLY valid JSON with keys: roasterGuide (string), altitude (string), ` +
    `restingWindowDays (string, e.g. "10–14 days off roast"), recommendedRestMinDays (number), ` +
    `recommendedRestMaxDays (number), communityNotes (string).`;

  const { text, sources } = await callGeminiGenerateContent({
    model: activeSettings.lookupModel || 'gemini-2.5-flash-lite',
    prompt,
    useGoogleSearch: true,
    temperature: 0.2,
    settings: activeSettings,
  });

  const parsed = extractJsonObject<Partial<BeanLookupContext>>(text);
  return {
    roasterGuide:
      parsed.roasterGuide ||
      'Start around 1:16 ratio, 92–95°C for light/washed or 89–92°C for natural/anaerobic.',
    altitude: parsed.altitude || 'Highland / unknown',
    restingWindowDays: parsed.restingWindowDays || '7–14 days off roast',
    recommendedRestMinDays:
      typeof parsed.recommendedRestMinDays === 'number'
        ? parsed.recommendedRestMinDays
        : 7,
    recommendedRestMaxDays:
      typeof parsed.recommendedRestMaxDays === 'number'
        ? parsed.recommendedRestMaxDays
        : 14,
    communityNotes: parsed.communityNotes || '',
    sources,
    lookedUpAt: Date.now(),
  };
}

export interface SensoryTuneParams {
  recipe: ScaledRecipe;
  baseRecipe: Recipe;
  bean: CoffeeBean | null;
  profile: DrinkerProfile | null;
  activeGear: {
    grinder: GearItem | null;
    brewer: GearItem | null;
    filter: GearItem | null;
  };
  recentBrews: BrewRecord[];
  latestBrew: {
    durationSec: number;
    bedHitTimeSec?: number;
    actualWaterG: number;
    actualDoseG: number;
    grinderType: GrinderType;
    c40Clicks: number;
    encoreSetting: number;
    rating: number;
    tasteTag: string;
    pourFeel: string;
    sensory: SensoryScores;
    notes: string;
  };
}

const SENSORY_TUNE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    diagnosis: { type: 'STRING' },
    leversChanged: { type: 'ARRAY', items: { type: 'STRING' } },
    grindLockedReason: { type: 'STRING' },
    tempC: { type: 'NUMBER' },
    waterG: { type: 'NUMBER' },
    c40Clicks: { type: 'NUMBER' },
    encoreSetting: { type: 'NUMBER' },
    stepAdjustments: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          label: { type: 'STRING' },
          tempC: { type: 'NUMBER' },
          targetWeightG: { type: 'NUMBER' },
          startSec: { type: 'NUMBER' },
          endSec: { type: 'NUMBER' },
          switchState: { type: 'STRING' },
        },
      },
    },
  },
  required: ['diagnosis', 'leversChanged', 'grindLockedReason', 'tempC', 'waterG'],
};

function buildTunedSteps(
  base: Recipe,
  newWaterG: number,
  tempDelta: number,
  stepAdjustments?: Array<{
    label?: string;
    tempC?: number;
    targetWeightG?: number;
    startSec?: number;
    endSec?: number;
    switchState?: string;
  }>
): RecipeStep[] {
  const ratio = newWaterG / Math.max(1, base.waterG);
  let prevTarget = 0;

  return base.steps.map((step, idx) => {
    const patch = stepAdjustments?.[idx];
    const isLast = idx === base.steps.length - 1;
    let targetWeightG =
      typeof patch?.targetWeightG === 'number' && patch.targetWeightG > 0
        ? Math.round(patch.targetWeightG)
        : isLast
          ? newWaterG
          : Math.round(step.targetWeightG * ratio);

    targetWeightG = Math.max(prevTarget, targetWeightG);
    if (!isLast) targetWeightG = Math.min(newWaterG, targetWeightG);
    prevTarget = targetWeightG;

    const baseStepTemp = step.tempC ?? base.tempC;
    const tempC =
      typeof patch?.tempC === 'number'
        ? Math.min(99, Math.max(65, Math.round(patch.tempC)))
        : Math.min(99, Math.max(65, Math.round(baseStepTemp + tempDelta)));

    const startSec =
      typeof patch?.startSec === 'number' && patch.startSec >= 0
        ? Math.round(patch.startSec)
        : step.startSec;
    const endSec =
      typeof patch?.endSec === 'number' && patch.endSec > startSec
        ? Math.round(patch.endSec)
        : step.endSec;

    const switchState: SwitchState =
      patch?.switchState === 'closed' || patch?.switchState === 'open'
        ? patch.switchState
        : step.switchState;

    return {
      ...step,
      id: `${step.id}-t`,
      targetWeightG,
      tempC,
      startSec,
      endSec,
      switchState,
    };
  });
}

export function generateLocalSensoryTune(
  params: SensoryTuneParams,
  errorNote?: string
): SensoryTuneResult {
  const { baseRecipe, latestBrew, profile, bean } = params;
  const scheduledEnd = baseRecipe.steps[baseRecipe.steps.length - 1]?.endSec ?? 180;
  const bedHit = latestBrew.bedHitTimeSec;
  const bedHitInWindow =
    typeof bedHit === 'number' ? bedHit >= 25 && bedHit <= 155 : Math.abs(latestBrew.durationSec - scheduledEnd) <= 15;

  const isEncore = latestBrew.grinderType === 'baratza-encore';
  let newC40 = latestBrew.c40Clicks;
  let newEncore = latestBrew.encoreSetting;
  let newTempC = baseRecipe.tempC;
  let newWaterG = baseRecipe.waterG;
  const leversChanged: string[] = [];

  const { acidity, sweetness, bitterness, body } = latestBrew.sensory;

  // Empirical rule: lock grind clicks when bed_hit_time / drawdown is cleanly in window
  let grindLockedReason = '';
  if (bedHitInWindow) {
    grindLockedReason =
      typeof bedHit === 'number'
        ? `Grind locked (${isEncore ? `Encore ${newEncore}` : `C40 ${newC40} clicks`}): bed hit time (${bedHit}s) landed cleanly in the target extraction window.`
        : `Grind locked (${isEncore ? `Encore ${newEncore}` : `C40 ${newC40} clicks`}): drawdown (${latestBrew.durationSec}s) matched target window.`;
  } else if (
    (typeof bedHit === 'number' && bedHit > 155) ||
    latestBrew.durationSec > scheduledEnd + 18 ||
    latestBrew.pourFeel === 'slow_drawdown'
  ) {
    newC40 = Math.min(45, newC40 + 1);
    newEncore = Math.min(40, newEncore + 1);
    grindLockedReason = `Adjusted grind +1 step coarser because drawdown/bed-hit ran slow.`;
    leversChanged.push(
      `Grind: ${isEncore ? `Encore ${latestBrew.encoreSetting} → ${newEncore}` : `C40 ${latestBrew.c40Clicks} → ${newC40}`}`
    );
  } else {
    newC40 = Math.max(8, newC40 - 1);
    newEncore = Math.max(1, newEncore - 1);
    grindLockedReason = `Adjusted grind -1 step finer because drawdown finished ahead of schedule.`;
    leversChanged.push(
      `Grind: ${isEncore ? `Encore ${latestBrew.encoreSetting} → ${newEncore}` : `C40 ${latestBrew.c40Clicks} → ${newC40}`}`
    );
  }

  // Max 2 levers total: adjust temp or ratio/Switch based on sensory feedback
  if (leversChanged.length < 2) {
    if (bitterness >= 4 || latestBrew.tasteTag === 'bitter') {
      newTempC = Math.max(84, baseRecipe.tempC - 3);
      leversChanged.push(`Temperature: ${baseRecipe.tempC}°C → ${newTempC}°C (tame astringency/bitterness)`);
    } else if (acidity >= 4 && sweetness <= 2 || latestBrew.tasteTag === 'sour') {
      newTempC = Math.min(98, baseRecipe.tempC + 2);
      leversChanged.push(`Temperature: ${baseRecipe.tempC}°C → ${newTempC}°C (boost sweetness & balance bright acidity)`);
    }
  }

  if (leversChanged.length < 2) {
    if (
      (profile?.targetBody === 'syrupy' && body <= 2) ||
      latestBrew.tasteTag === 'weak'
    ) {
      newWaterG = Math.round(baseRecipe.doseG * Math.max(14.5, (baseRecipe.waterG / baseRecipe.doseG) - 1));
      leversChanged.push(
        `Ratio: ${formatRatio(baseRecipe.doseG, baseRecipe.waterG)} → ${formatRatio(baseRecipe.doseG, newWaterG)}`
      );
    } else if (
      (profile?.targetBody === 'tea-like' && body >= 4) ||
      latestBrew.tasteTag === 'strong'
    ) {
      newWaterG = Math.round(baseRecipe.doseG * Math.min(17.5, (baseRecipe.waterG / baseRecipe.doseG) + 1));
      leversChanged.push(
        `Ratio: ${formatRatio(baseRecipe.doseG, baseRecipe.waterG)} → ${formatRatio(baseRecipe.doseG, newWaterG)}`
      );
    }
  }

  if (leversChanged.length === 0) {
    leversChanged.push('Keep recipe locked — extraction hit palate & timing targets cleanly.');
  }

  const daysOffRoast = calculateDaysOffRoast(bean?.roastDate);
  const restContext =
    daysOffRoast !== null ? ` (${daysOffRoast} days off roast)` : '';

  const now = Date.now();
  const tunedRecipe: Recipe = {
    ...baseRecipe,
    id: `recipe-tuned-${now}`,
    name: `${baseRecipe.name} · Tuned`,
    waterG: newWaterG,
    tempC: newTempC,
    c40Clicks: newC40,
    encoreSetting: newEncore,
    grindNote: `C40 ${newC40} / Encore ${newEncore}`,
    description: `Sensory-tuned for ${bean?.name || 'current bean'}${restContext}.`,
    isPreset: false,
    steps: buildTunedSteps(baseRecipe, newWaterG, newTempC - baseRecipe.tempC),
    createdAt: now,
    updatedAt: now,
  };

  return {
    source: 'local',
    diagnosis: `${grindLockedReason} ${
      leversChanged[0] ? `Next adjustment: ${leversChanged.join('; ')}.` : ''
    }`.trim(),
    leversChanged,
    grindLockedReason,
    tunedRecipe,
    errorNote,
    generatedAt: now,
  };
}

/**
 * Stateless sensory tuning using gemini-4-hydrogen (JSON schema, no web search).
 */
export async function generateStatelessTune(
  params: SensoryTuneParams,
  settings?: AppSettings
): Promise<SensoryTuneResult> {
  const activeSettings = settings ?? getAppSettings();
  if (activeSettings.authMode === 'byok' && !activeSettings.apiKey.trim()) {
    return generateLocalSensoryTune(params);
  }

  const daysOffRoast = calculateDaysOffRoast(params.bean?.roastDate);
  const systemInstruction =
    'You are an empirical specialty filter coffee barista tuning a V60 or Hario Switch recipe. ' +
    'Follow strict single-variable / max 2-lever adjustments per brew. ' +
    'GRIND LOCK RULE: If bed_hit_time (or total drawdown) landed cleanly in the recipe target window, LOCK grind clicks/setting and explain why in grindLockedReason. ' +
    'Once grind is locked, steer water temperature (including temperature-surfing splits across steps), dose-to-water ratio, or Hario Switch OPEN/CLOSED timings based on sensory scores (1-5) and drinker palate profile.';

  const payload = {
    active_gear: {
      grinder: params.activeGear.grinder,
      brewer: params.activeGear.brewer,
      filter: params.activeGear.filter,
    },
    selected_profile: params.profile,
    current_bean: params.bean
      ? {
          name: params.bean.name,
          roaster: params.bean.roaster,
          origin: params.bean.origin,
          varietal: params.bean.varietal,
          process: params.bean.process,
          roastLevel: params.bean.roastLevel,
          daysOffRoast,
          tastingNotes: params.bean.tastingNotes,
          lookupContext: params.bean.lookupContext,
        }
      : null,
    base_recipe: params.baseRecipe,
    latest_brew: params.latestBrew,
    recent_brew_logs: params.recentBrews.slice(0, 5).map((b) => ({
      recipeName: b.recipeName,
      doseG: b.actualDoseG,
      waterG: b.actualWaterG,
      tempC: b.tempC,
      c40Clicks: b.c40Clicks,
      encoreSetting: b.encoreSetting,
      durationSec: b.durationSec,
      bedHitTimeSec: b.bedHitTimeSec,
      rating: b.rating,
      tasteTag: b.tasteTag,
      sensory: b.sensory,
      notes: b.notes,
    })),
  };

  try {
    const { text } = await callGeminiGenerateContent({
      model: activeSettings.tuningModel || 'gemini-4-hydrogen',
      systemInstruction,
      prompt: `Diagnose this brew and propose max 2 concrete adjustments:\n${JSON.stringify(
        payload
      )}`,
      responseMimeType: 'application/json',
      responseSchema: SENSORY_TUNE_RESPONSE_SCHEMA,
      useGoogleSearch: false,
      temperature: 0.3,
      settings: activeSettings,
    });

    const parsed = extractJsonObject<{
      diagnosis?: string;
      leversChanged?: string[];
      grindLockedReason?: string;
      tempC?: number;
      waterG?: number;
      c40Clicks?: number;
      encoreSetting?: number;
      stepAdjustments?: Array<{
        label?: string;
        tempC?: number;
        targetWeightG?: number;
        startSec?: number;
        endSec?: number;
        switchState?: string;
      }>;
    }>(text);

    const newTempC = Math.min(
      99,
      Math.max(80, Math.round(parsed.tempC ?? params.baseRecipe.tempC))
    );
    const minW = Math.round(params.baseRecipe.doseG * 13);
    const maxW = Math.round(params.baseRecipe.doseG * 19);
    const newWaterG = Math.min(
      maxW,
      Math.max(minW, Math.round(parsed.waterG ?? params.baseRecipe.waterG))
    );
    const newC40 = Math.min(
      45,
      Math.max(
        8,
        Math.round(parsed.c40Clicks ?? params.latestBrew.c40Clicks ?? 22)
      )
    );
    const newEncore = Math.min(
      40,
      Math.max(
        1,
        Math.round(parsed.encoreSetting ?? params.latestBrew.encoreSetting ?? 16)
      )
    );

    const now = Date.now();
    const tunedRecipe: Recipe = {
      ...params.baseRecipe,
      id: `recipe-tuned-${now}`,
      name: `${params.baseRecipe.name} · Tuned`,
      waterG: newWaterG,
      tempC: newTempC,
      c40Clicks: newC40,
      encoreSetting: newEncore,
      grindNote: `C40 ${newC40} / Encore ${newEncore}`,
      description: `Tuned via ${activeSettings.tuningModel} for ${
        params.bean?.name || 'current bean'
      }.`,
      isPreset: false,
      steps: buildTunedSteps(
        params.baseRecipe,
        newWaterG,
        newTempC - params.baseRecipe.tempC,
        parsed.stepAdjustments
      ),
      createdAt: now,
      updatedAt: now,
    };

    return {
      source: 'gemini',
      diagnosis: parsed.diagnosis || 'Brew analyzed and tuned.',
      leversChanged: Array.isArray(parsed.leversChanged)
        ? parsed.leversChanged.slice(0, 2)
        : [],
      grindLockedReason:
        parsed.grindLockedReason || 'Evaluated bed-hit & drawdown timing.',
      tunedRecipe,
      generatedAt: now,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Tuning request failed';
    return generateLocalSensoryTune(
      params,
      `${msg} — used local empirical tuner.`
    );
  }
}
