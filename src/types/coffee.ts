export type BrewerType = 'v60' | 'hario-switch';
export type PhaseType = 'pour' | 'steep' | 'drawdown';
export type SwitchState = 'open' | 'closed';
export type BrewStyle = 'hot' | 'iced';
export type GrinderType = 'comandante-c40' | 'baratza-encore';
export type StepRoundingMode = 'round' | 'floor' | 'ceil';

export type GearCategory = 'grinder' | 'brewer' | 'filter';

export interface GearItem {
  id: string;
  name: string;
  category: GearCategory;
  brand?: string;
  /** For grinders: maps to built-in calibration family or custom. */
  grinderFamily?: GrinderType | 'custom';
  /** Click/step multiplier relative to standard scale (e.g. 2 for StarWave 2x resolution). */
  clickMultiplier?: number;
  /** Optional explicit step pitch in microns (overrides 30 / clickMultiplier). */
  micronsPerStep?: number;
  /** Optional zero-offset baseline in microns (default 0 for C40, 200 for Encore). */
  baseMicrons?: number;
  minSetting?: number;
  maxSetting?: number;
  /** For brewers: maps to V60 or Hario Switch mechanics. */
  brewerType?: BrewerType;
  /** For filter papers: flow-rate description (e.g., fast/abaca vs slower unbleached). */
  flowRateNote?: string;
  /** For filter papers: paper absorption & rinse notes. */
  absorptionNote?: string;
  notes?: string;
  isDefault?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type BodyPreference = 'tea-like' | 'balanced' | 'syrupy';

export interface DrinkerProfile {
  id: string;
  name: string;
  targetBody: BodyPreference;
  preferredNotes: string;
  dislikedNotes: string;
  preferredStyle: BrewStyle;
  isDefault?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type BeanProcess =
  | 'Washed'
  | 'Natural'
  | 'Honey'
  | 'Anaerobic'
  | 'Other';

export type BeanRoastLevel =
  | 'Light'
  | 'Medium-Light'
  | 'Medium'
  | 'Medium-Dark';

export interface BeanLookupContext {
  roasterGuide: string;
  altitude: string;
  restingWindowDays: string;
  recommendedRestMinDays?: number;
  recommendedRestMaxDays?: number;
  communityNotes: string;
  sources: Array<{ title: string; uri: string }>;
  lookedUpAt: number;
}

export interface CoffeeBean {
  id: string;
  name: string;
  roaster: string;
  origin: string;
  varietal?: string;
  process: BeanProcess;
  roastLevel: BeanRoastLevel;
  /** ISO date YYYY-MM-DD for auto-calculating resting days off roast. */
  roastDate?: string;
  tastingNotes: string;
  initialG: number;
  remainingG: number;
  lookupContext?: BeanLookupContext;
  createdAt: number;
  updatedAt: number;
}

export type AuthMode = 'byok' | 'hosted';

export interface AppSettings {
  authMode: AuthMode;
  apiKey: string;
  lookupModel: string;
  tuningModel: string;
  hostedEndpoint?: string;
}

export type DailyFlavorGoal =
  | 'any'
  | 'bright_floral'
  | 'sweet_balanced'
  | 'fruity_funky'
  | 'rich_body'
  | 'refreshing_iced';

export interface DailyPreference {
  flavorGoal: DailyFlavorGoal;
  tempPref: 'any' | 'hot' | 'iced';
  brewerPref: 'any' | BrewerType;
  prioritizeLowBag: boolean;
  cravingNote: string;
}

export interface DailyRecommendation {
  source: 'gemini' | 'local';
  beanId: string;
  beanName: string;
  recipeId: string;
  recipeName: string;
  recommendedDoseG: number;
  recommendedStyle: BrewStyle;
  recommendedC40Clicks?: number;
  rationale: string;
  brewTip: string;
  errorNote?: string;
}

export interface RecipeStep {
  id: string;
  label: string;
  type: PhaseType;
  startSec: number;
  endSec: number;
  /** Cumulative water weight target (grams) by the end of this step. */
  targetWeightG: number;
  /** Optional per-step water temperature (°C); falls back to recipe.tempC. */
  tempC?: number;
  /** Relevant for Hario Switch; V60 steps remain 'open'. */
  switchState: SwitchState;
  note?: string;
}

export interface Recipe {
  id: string;
  name: string;
  brewer: BrewerType;
  /** Base coffee bean dose in grams. */
  doseG: number;
  /** Base total water target in grams. */
  waterG: number;
  tempC: number;
  /** Standard Comandante C40 clicks from zero. */
  c40Clicks?: number;
  /** Baratza Encore setting (1-40). */
  encoreSetting?: number;
  grindNote: string;
  description: string;
  isPreset?: boolean;
  isFavorite?: boolean;
  steps: RecipeStep[];
  createdAt: number;
  updatedAt: number;
}

export interface ScalingOptions {
  /** If true, pour durations scale proportionally (clamped) to keep flow rate near nominal. */
  scalePourDurations: boolean;
  /** 'hot' (default) or 'iced' (Japanese flash-brew with ice in server). */
  brewStyle?: BrewStyle;
  /** Percentage of total liquid placed as ice in the server (default 40 when iced). */
  icePercent?: number;
  grinder?: GearItem | null;
  stepRounding?: StepRoundingMode; // 'round' (Nearest) | 'floor' (Finer) | 'ceil' (Coarser)
}

export interface ScaledRecipe extends Recipe {
  baseDoseG: number;
  baseWaterG: number;
  scaleFactor: number;
  scalePourDurations: boolean;
  brewStyle: BrewStyle;
  /** Total beverage liquid target (hotWaterG + iceG). */
  totalLiquidG: number;
  /** Ice mass placed in the server before brewing (0 for hot). */
  iceG: number;
  /** Hot water poured through the dripper (equals waterG). */
  hotWaterG: number;
  /** Click/step offset applied from dose scaling and iced adjustment. */
  c40AdjustmentDelta: number;
  recommendedC40Clicks?: number;
  recommendedEncoreSetting?: number;
}

export interface FunkyAdjustmentResult {
  source: 'gemini' | 'local';
  beanSummary: string;
  adjustedRecipe: Recipe;
  changesSummary: string[];
  rationale: string;
  errorNote?: string;
}

export type PolarityMode = 'auto' | 'light-on-dark' | 'dark-on-light';

export interface RoiBox {
  /** Normalized coordinates (0..1) relative to video/canvas dimensions. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScaleOcrResult {
  weightG: number | null;
  rawText: string;
  confidence: number;
  detectedPolarity: 'light-on-dark' | 'dark-on-light';
  digitCount: number;
}

export interface FilteredWeightState {
  rawWeightG: number | null;
  filteredWeightG: number;
  flowRateGs: number;
  isStable: boolean;
  rejectedSpike: boolean;
  autoStartTriggered: boolean;
  confidence: number;
}

export type PaceDirective =
  | 'idle'
  | 'pour_faster'
  | 'on_pace'
  | 'pour_slower'
  | 'target_reached'
  | 'hold'
  | 'stop_pouring'
  | 'drawdown_overtime';

export interface PaceEvaluation {
  directive: PaceDirective;
  headline: string;
  detail: string;
  activeStep: RecipeStep | null;
  stepIndex: number;
  nextStep: RecipeStep | null;
  expectedWeightG: number;
  targetEndWeightG: number;
  nominalRateGs: number;
  neededRateGs: number;
  weightDeltaG: number;
  stepProgress: number;
  switchActionRequired: boolean;
}

export interface BrewSample {
  tSec: number;
  weightG: number;
  targetWeightG: number;
  flowRateGs: number;
  phaseLabel: string;
  switchState: SwitchState;
}

export type TasteTag = 'balanced' | 'sour' | 'bitter' | 'weak' | 'strong' | '';

export type PourFeelTag =
  | 'smooth'
  | 'fast_drawdown'
  | 'slow_drawdown'
  | 'channeling'
  | 'uneven_bed'
  | '';

export interface SensoryScores {
  acidity: number;
  sweetness: number;
  bitterness: number;
  body: number;
  clarity: number;
}

export interface BrewLlmReview {
  source: 'gemini' | 'local';
  summary: string;
  highlights: string[];
  watchouts: string[];
  nextTimeSuggestions: string[];
  suggestedGrindAdjustment?: string;
  errorNote?: string;
  generatedAt: number;
}

export interface SensoryTuneResult {
  source: 'gemini' | 'local';
  diagnosis: string;
  leversChanged: string[];
  grindLockedReason: string;
  tunedRecipe: Recipe;
  errorNote?: string;
  generatedAt: number;
}

export interface BrewRecord {
  id: string;
  recipeId: string;
  recipeName: string;
  brewer: BrewerType;
  beanId?: string;
  beanName?: string;
  profileId?: string;
  profileName?: string;
  /** Optional drinker nickname for quick grouping in History (e.g. "Guest"). */
  drinkerNickname?: string;
  gearIds?: string[];
  baseDoseG: number;
  actualDoseG: number;
  brewStyle?: BrewStyle;
  iceG?: number;
  targetWaterG: number;
  actualWaterG: number;
  tempC: number;
  grinderType?: GrinderType;
  c40Clicks?: number;
  encoreSetting?: number;
  grindNote: string;
  durationSec: number;
  /** Elapsed seconds when water reached the top of the coffee bed. */
  bedHitTimeSec?: number;
  startedAt: number;
  samples: BrewSample[];
  rating: number;
  tasteTag: TasteTag;
  pourFeel?: PourFeelTag;
  sensory?: SensoryScores;
  notes: string;
  nextTimeChanges?: string;
  llmReview?: BrewLlmReview;
  sensoryTune?: SensoryTuneResult;
}
