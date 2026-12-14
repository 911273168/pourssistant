import {
  BrewStyle,
  CoffeeBean,
  DailyPreference,
  DailyRecommendation,
  DrinkerProfile,
  Recipe,
} from '../types/coffee';
import { callGeminiGenerateContent } from '../services/brewAiClient';
import { getAppSettings } from '../storage/db';
import { scaleRecipe } from './scaling';

function pickDoseForBean(
  bean: CoffeeBean,
  recipe: Recipe,
  prioritizeLowBag: boolean
): number {
  const avail = Math.max(0, Number(bean.remainingG.toFixed(1)));
  if (avail <= 0) return recipe.doseG;
  if (avail <= 24 && (prioritizeLowBag || Math.abs(avail - recipe.doseG) <= 6)) {
    return avail;
  }
  return Number(Math.min(avail, recipe.doseG).toFixed(1));
}

export function recommendLocalBeanAndRecipe(
  beans: CoffeeBean[],
  recipes: Recipe[],
  pref: DailyPreference,
  errorNote?: string
): DailyRecommendation {
  const inStock = beans.filter((b) => b.remainingG >= 5);
  const candidateBeans = inStock.length > 0 ? inStock : beans;
  const candidateRecipes =
    pref.brewerPref === 'any'
      ? recipes
      : recipes.filter((r) => r.brewer === pref.brewerPref);
  const poolRecipes = candidateRecipes.length > 0 ? candidateRecipes : recipes;

  const noteLower = pref.cravingNote.toLowerCase();

  const recommendedStyle: BrewStyle =
    pref.tempPref === 'iced' ||
    (pref.tempPref === 'any' &&
      (pref.flavorGoal === 'refreshing_iced' || noteLower.includes('iced')))
      ? 'iced'
      : 'hot';

  let bestScore = -Infinity;
  let bestBean = candidateBeans[0];
  let bestRecipe = poolRecipes[0];

  for (const bean of candidateBeans) {
    for (const recipe of poolRecipes) {
      let score = 0;
      const notesAndOrigin =
        `${bean.name} ${bean.origin} ${bean.tastingNotes} ${bean.process}`.toLowerCase();

      if (pref.prioritizeLowBag && bean.remainingG > 0 && bean.remainingG <= 25) {
        score += 35 + (25 - bean.remainingG);
      }

      if (pref.flavorGoal === 'bright_floral') {
        if (bean.process === 'Washed') score += 18;
        if (bean.roastLevel === 'Light') score += 12;
        if (recipe.brewer === 'v60') score += 10;
      } else if (pref.flavorGoal === 'sweet_balanced') {
        if (bean.process === 'Honey' || bean.roastLevel === 'Medium-Light') {
          score += 18;
        }
        if (recipe.id.includes('chronicler') || recipe.id.includes('hoffmann')) {
          score += 10;
        }
      } else if (pref.flavorGoal === 'fruity_funky') {
        if (bean.process === 'Natural' || bean.process === 'Anaerobic') {
          score += 22;
        }
        if (recipe.brewer === 'hario-switch') score += 8;
      } else if (pref.flavorGoal === 'rich_body') {
        if (bean.roastLevel === 'Medium' || bean.roastLevel === 'Medium-Dark') {
          score += 18;
        }
        if (recipe.brewer === 'hario-switch') score += 14;
      } else if (pref.flavorGoal === 'refreshing_iced') {
        if (bean.roastLevel === 'Light') score += 14;
        if (bean.process === 'Washed' || bean.process === 'Natural') score += 12;
        if (recipe.brewer === 'v60') score += 8;
      }

      if (noteLower.trim()) {
        const words = noteLower.split(/\s+/).filter((w) => w.length >= 3);
        for (const w of words) {
          if (notesAndOrigin.includes(w)) score += 10;
          if (recipe.name.toLowerCase().includes(w)) score += 10;
        }
        if (noteLower.includes('iced') && recommendedStyle === 'iced') score += 5;
      }

      if (score > bestScore) {
        bestScore = score;
        bestBean = bean;
        bestRecipe = recipe;
      }
    }
  }

  const recommendedDoseG = pickDoseForBean(
    bestBean,
    bestRecipe,
    pref.prioritizeLowBag
  );
  const scaled = scaleRecipe(bestRecipe, recommendedDoseG, {
    scalePourDurations: false,
    brewStyle: recommendedStyle,
    icePercent: 40,
  });

  const lowBagReason =
    bestBean.remainingG <= 24
      ? ` Uses all remaining ${bestBean.remainingG.toFixed(1)}g so nothing is left behind.`
      : '';

  const styleReason =
    recommendedStyle === 'iced'
      ? ` Brewed as Iced Flash (${scaled.iceG}g ice + ${scaled.hotWaterG}g hot pour at ${scaled.tempC}°C).`
      : ` Brewed hot at ${scaled.tempC}°C.`;

  const rationale =
    `${bestBean.name} (${bestBean.origin}, ${bestBean.process}, ${bestBean.roastLevel}) ` +
    `pairs well with ${bestRecipe.name} for your preference (${bestBean.tastingNotes}).` +
    lowBagReason +
    styleReason;

  const c40Text =
    typeof scaled.recommendedC40Clicks === 'number'
      ? `Set Comandante C40 to ${scaled.recommendedC40Clicks} clicks`
      : bestRecipe.grindNote;

  return {
    source: 'local',
    beanId: bestBean.id,
    beanName: bestBean.name,
    recipeId: bestRecipe.id,
    recipeName: bestRecipe.name,
    recommendedDoseG,
    recommendedStyle,
    recommendedC40Clicks: scaled.recommendedC40Clicks,
    rationale,
    brewTip: `${c40Text} · ${scaled.doseG}g dose → ${scaled.waterG}g ${
      recommendedStyle === 'iced' ? `hot pour over ${scaled.iceG}g ice` : 'water'
    }.`,
    errorNote,
  };
}

export async function recommendDailyBrewWithLlm(
  beans: CoffeeBean[],
  recipes: Recipe[],
  pref: DailyPreference,
  apiKey?: string,
  palateProfile?: DrinkerProfile | null
): Promise<DailyRecommendation> {
  const inStock = beans.filter((b) => b.remainingG >= 5);
  if (inStock.length === 0 || recipes.length === 0) {
    return recommendLocalBeanAndRecipe(beans, recipes, pref);
  }

  const settings = getAppSettings();
  const effectiveSettings = apiKey ? { ...settings, apiKey: apiKey.trim() } : settings;
  if (effectiveSettings.authMode === 'byok' && !effectiveSettings.apiKey.trim()) {
    return recommendLocalBeanAndRecipe(beans, recipes, pref);
  }

  const payload = {
    todayPreference: pref,
    drinkerPalateProfile: palateProfile
      ? {
          name: palateProfile.name,
          targetBody: palateProfile.targetBody,
          preferredNotes: palateProfile.preferredNotes,
          dislikedNotes: palateProfile.dislikedNotes,
          preferredStyle: palateProfile.preferredStyle,
        }
      : undefined,
    availableBeans: inStock.map((b) => ({
      id: b.id,
      name: b.name,
      origin: b.origin,
      process: b.process,
      roastLevel: b.roastLevel,
      tastingNotes: b.tastingNotes,
      remainingG: b.remainingG,
    })),
    availableRecipes: recipes.map((r) => ({
      id: r.id,
      name: r.name,
      brewer: r.brewer,
      baseDoseG: r.doseG,
      baseWaterG: r.waterG,
      tempC: r.tempC,
      c40Clicks: r.c40Clicks,
      description: r.description,
    })),
  };

  const prompt =
    'You are a specialty pour-over barista recommending today’s coffee bean and recipe (V60 or Hario Switch). ' +
    'Pick ONE bean from availableBeans and ONE recipe from availableRecipes matching todayPreference and drinkerPalateProfile (if provided). ' +
    'If todayPreference.flavorGoal is "any", treat mood as open and lean on cravingNote, other preferences, and drinkerPalateProfile. ' +
    'If prioritizeLowBag is true or a bag has <=22g left and fits, suggest finishing it to avoid small leftovers. ' +
    'Return strict JSON with keys: beanId (string), recipeId (string), recommendedDoseG (number), ' +
    'recommendedStyle ("hot" | "iced"), rationale (string, 1-2 sentences), brewTip (string, 1 practical tip).';

  try {
    const { text: raw } = await callGeminiGenerateContent({
      model: effectiveSettings.tuningModel || 'gemini-4-hydrogen',
      systemInstruction: prompt,
      prompt: `Data:\n${JSON.stringify(payload)}`,
      responseMimeType: 'application/json',
      temperature: 0.35,
      settings: effectiveSettings,
    });

    const parsed = JSON.parse(raw) as Partial<DailyRecommendation>;
    const chosenBean =
      inStock.find((b) => b.id === parsed.beanId) ?? inStock[0];
    const chosenRecipe =
      recipes.find((r) => r.id === parsed.recipeId) ?? recipes[0];

    const doseRaw =
      typeof parsed.recommendedDoseG === 'number' && parsed.recommendedDoseG > 0
        ? parsed.recommendedDoseG
        : chosenRecipe.doseG;
    const clampedDose = Number(
      Math.max(5, Math.min(chosenBean.remainingG, doseRaw)).toFixed(1)
    );
    const style: BrewStyle =
      parsed.recommendedStyle === 'iced' ? 'iced' : 'hot';
    const scaled = scaleRecipe(chosenRecipe, clampedDose, {
      scalePourDurations: false,
      brewStyle: style,
      icePercent: 40,
    });

    return {
      source: 'gemini',
      beanId: chosenBean.id,
      beanName: chosenBean.name,
      recipeId: chosenRecipe.id,
      recipeName: chosenRecipe.name,
      recommendedDoseG: clampedDose,
      recommendedStyle: style,
      recommendedC40Clicks: scaled.recommendedC40Clicks,
      rationale:
        parsed.rationale ||
        `${chosenBean.name} paired with ${chosenRecipe.name}.`,
      brewTip:
        parsed.brewTip ||
        `C40 ${scaled.recommendedC40Clicks ?? chosenRecipe.c40Clicks ?? 22} clicks.`,
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Gemini request failed';
    return recommendLocalBeanAndRecipe(
      beans,
      recipes,
      pref,
      `Gemini unavailable (${msg}) — used built-in barista matchmaker.`
    );
  }
}
