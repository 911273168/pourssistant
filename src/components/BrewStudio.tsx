import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bean,
  CheckCircle2,
  Clock,
  Coffee,
  Droplets,
  Flame,
  KeyRound,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  ShieldAlert,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Square,
  Star,
  Thermometer,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import { audioGuidance } from '../engine/audio';
import {
  computeBrewTelemetry,
  generateBrewReviewWithLlm,
  getSavedGeminiApiKey,
  saveGeminiApiKey,
} from '../engine/brewReview';
import { recommendDailyBrewWithLlm } from '../engine/dailyRecommender';
import {
  evaluatePourPace,
  formatSeconds,
  getExpectedWeightAtTime,
} from '../engine/pacing';
import { adjustRecipeForBeanWithLlm } from '../engine/recipeAdjuster';
import { formatGrinderSetting, formatRatio, scaleRecipe } from '../engine/scaling';
import { WeightSignalFilter } from '../engine/weightFilter';
import {
  BrewerType,
  BrewLlmReview,
  BrewRecord,
  BrewSample,
  BrewStyle,
  CoffeeBean,
  DailyFlavorGoal,
  DailyRecommendation,
  FilteredWeightState,
  FunkyAdjustmentResult,
  GrinderType,
  PourFeelTag,
  Recipe,
  ScaleOcrResult,
  TasteTag,
} from '../types/coffee';
import { PourChart } from './PourChart';
import { ScaleCameraPanel } from './ScaleCameraPanel';

interface BrewStudioProps {
  recipes: Recipe[];
  beans: CoffeeBean[];
  selectedRecipeId: string;
  selectedBeanId: string;
  onSelectRecipe: (id: string) => void;
  onSelectBean: (id: string) => void;
  onSaveBrew: (brew: BrewRecord) => Promise<void>;
  onUpdateRecipe: (recipe: Recipe) => Promise<void>;
  onDeductBeanMass: (beanId: string, usedG: number) => Promise<number | null>;
}

export const BrewStudio: React.FC<BrewStudioProps> = ({
  recipes,
  beans,
  selectedRecipeId,
  selectedBeanId,
  onSelectRecipe,
  onSelectBean,
  onSaveBrew,
  onUpdateRecipe,
  onDeductBeanMass,
}) => {
  const baseRecipe = useMemo(
    () => recipes.find((r) => r.id === selectedRecipeId) ?? recipes[0],
    [recipes, selectedRecipeId]
  );

  const selectedBean = useMemo(
    () => beans.find((b) => b.id === selectedBeanId) ?? null,
    [beans, selectedBeanId]
  );

  // Daily AI Matchmaker ("What's today's vibes?") state
  const [showMatchmaker, setShowMatchmaker] = useState<boolean>(false);
  const [flavorGoal, setFlavorGoal] = useState<DailyFlavorGoal>('bright_floral');
  const [tempPref, setTempPref] = useState<'any' | 'hot' | 'iced'>('any');
  const [brewerPref, setBrewerPref] = useState<'any' | BrewerType>('any');
  const [prioritizeLowBag, setPrioritizeLowBag] = useState<boolean>(true);
  const [cravingNote, setCravingNote] = useState<string>('');
  const [dailyRec, setDailyRec] = useState<DailyRecommendation | null>(null);
  const [recLoading, setRecLoading] = useState<boolean>(false);
  const [deductBeanOnSave, setDeductBeanOnSave] = useState<boolean>(true);

  // "Feeling funky?" recipe preset adjuster state
  const [showFunky, setShowFunky] = useState<boolean>(false);
  const [funkyCustomBean, setFunkyCustomBean] = useState<string>('');
  const [funkyTwist, setFunkyTwist] = useState<string>('');
  const [funkyResult, setFunkyResult] = useState<FunkyAdjustmentResult | null>(null);
  const [funkyLoading, setFunkyLoading] = useState<boolean>(false);
  const [funkySaveName, setFunkySaveName] = useState<string>('');

  const [targetDoseInput, setTargetDoseInput] = useState<string>(
    () => String(baseRecipe?.doseG ?? 15)
  );
  const [brewStyle, setBrewStyle] = useState<BrewStyle>('hot');
  const [icePercent, setIcePercent] = useState<number>(40);
  const [grinderType, setGrinderType] = useState<GrinderType>(() => {
    if (typeof window === 'undefined') return 'comandante-c40';
    const saved = window.localStorage.getItem('pourssistant_grinder');
    return saved === 'baratza-encore' ? 'baratza-encore' : 'comandante-c40';
  });
  const [c40Clicks, setC40Clicks] = useState<number>(
    () => baseRecipe?.c40Clicks ?? 22
  );
  const [encoreSetting, setEncoreSetting] = useState<number>(
    () => baseRecipe?.encoreSetting ?? 16
  );
  const [grindInput, setGrindInput] = useState<string>(
    () => baseRecipe?.grindNote ?? ''
  );
  const [scalePourDurations, setScalePourDurations] = useState<boolean>(false);
  const pendingDoseOverrideRef = useRef<string | null>(null);
  const prevRecipeIdRef = useRef<string | undefined>(baseRecipe?.id);

  // Sync dose & grind note only when switching to a different recipe ID
  useEffect(() => {
    if (baseRecipe && baseRecipe.id !== prevRecipeIdRef.current) {
      prevRecipeIdRef.current = baseRecipe.id;
      if (pendingDoseOverrideRef.current !== null) {
        setTargetDoseInput(pendingDoseOverrideRef.current);
        pendingDoseOverrideRef.current = null;
      } else {
        setTargetDoseInput(String(baseRecipe.doseG));
      }
      setGrindInput(baseRecipe.grindNote);
    }
  }, [baseRecipe]);

  const parsedDose = useMemo(() => {
    const val = Number.parseFloat(targetDoseInput);
    return Number.isFinite(val) && val > 0 ? val : baseRecipe?.doseG ?? 15;
  }, [targetDoseInput, baseRecipe]);

  const scaledRecipe = useMemo(
    () =>
      scaleRecipe(baseRecipe, parsedDose, {
        scalePourDurations,
        brewStyle,
        icePercent,
      }),
    [baseRecipe, parsedDose, scalePourDurations, brewStyle, icePercent]
  );

  // Automatically apply scaled grinder settings when recipe, bean dose, or hot/iced changes
  useEffect(() => {
    if (typeof scaledRecipe.recommendedC40Clicks === 'number') {
      setC40Clicks(scaledRecipe.recommendedC40Clicks);
    }
    if (typeof scaledRecipe.recommendedEncoreSetting === 'number') {
      setEncoreSetting(scaledRecipe.recommendedEncoreSetting);
    }
  }, [
    baseRecipe?.id,
    baseRecipe?.c40Clicks,
    baseRecipe?.encoreSetting,
    scaledRecipe.recommendedC40Clicks,
    scaledRecipe.recommendedEncoreSetting,
  ]);

  // Brew session state
  const [isRunning, setIsRunning] = useState(false);
  const [autoStartArmed, setAutoStartArmed] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [samples, setSamples] = useState<BrewSample[]>([]);
  const [simResetSignal, setSimResetSignal] = useState(0);

  // Audio controls
  const [chimesEnabled, setChimesEnabled] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(false);

  // Signal filter & live reading
  const filterRef = useRef(new WeightSignalFilter());
  const [weightState, setWeightState] = useState<FilteredWeightState>({
    rawWeightG: 0,
    filteredWeightG: 0,
    flowRateGs: 0,
    isStable: true,
    rejectedSpike: false,
    autoStartTriggered: false,
    confidence: 1,
  });
  const [spikeNoticeUntil, setSpikeNoticeUntil] = useState<number>(0);

  // Post-brew review & feedback drawer
  const [pendingBrew, setPendingBrew] = useState<BrewRecord | null>(null);
  const [rating, setRating] = useState(5);
  const [tasteTag, setTasteTag] = useState<TasteTag>('balanced');
  const [pourFeel, setPourFeel] = useState<PourFeelTag>('smooth');
  const [notes, setNotes] = useState('');
  const [nextTimeChanges, setNextTimeChanges] = useState('');
  const [nextC40Clicks, setNextC40Clicks] = useState<number>(22);
  const [nextEncoreSetting, setNextEncoreSetting] = useState<number>(16);
  const [nextGrindSetting, setNextGrindSetting] = useState('');
  const [saveGrindToRecipe, setSaveGrindToRecipe] = useState(false);
  const [llmReview, setLlmReview] = useState<BrewLlmReview | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [showKeyConfig, setShowKeyConfig] = useState(false);
  const [geminiKeyInput, setGeminiKeyInput] = useState<string>(() =>
    getSavedGeminiApiKey()
  );
  const [saveBanner, setSaveBanner] = useState('');

  const startEpochRef = useRef<number | null>(null);
  const lastStepIdxRef = useRef<number>(-1);
  const lastSampleSecRef = useRef<number>(-1);
  const latestWeightRef = useRef<FilteredWeightState>(weightState);
  latestWeightRef.current = weightState;

  const startBrew = useCallback(() => {
    if (isRunning) return;
    startEpochRef.current = performance.now();
    lastStepIdxRef.current = 0;
    lastSampleSecRef.current = 0;
    filterRef.current.markBrewStarted();
    const firstStep = scaledRecipe.steps[0];
    setSamples([
      {
        tSec: 0,
        weightG: latestWeightRef.current.filteredWeightG,
        targetWeightG: 0,
        flowRateGs: latestWeightRef.current.flowRateGs,
        phaseLabel: firstStep?.label ?? 'Start',
        switchState: firstStep?.switchState ?? 'open',
      },
    ]);
    setElapsedSec(0);
    setPendingBrew(null);
    setSaveBanner('');
    setIsRunning(true);
    audioGuidance.reset();
    if (chimesEnabled) {
      audioGuidance.playPhaseChime(false);
    }
  }, [isRunning, chimesEnabled, scaledRecipe]);

  const resetBrew = useCallback(() => {
    setIsRunning(false);
    startEpochRef.current = null;
    lastStepIdxRef.current = -1;
    lastSampleSecRef.current = -1;
    filterRef.current.reset(false);
    audioGuidance.reset();
    setElapsedSec(0);
    setSamples([]);
    setPendingBrew(null);
    setSimResetSignal((n) => n + 1);
    setWeightState({
      rawWeightG: 0,
      filteredWeightG: 0,
      flowRateGs: 0,
      isStable: true,
      rejectedSpike: false,
      autoStartTriggered: false,
      confidence: 1,
    });
  }, []);

  // Brew timer loop (10Hz) + sample recording (2Hz)
  useEffect(() => {
    if (!isRunning) return;

    let wakeLock: { release: () => Promise<void> } | null = null;
    const navWithWakeLock = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (navWithWakeLock.wakeLock) {
      void navWithWakeLock.wakeLock
        .request('screen')
        .then((wl) => {
          wakeLock = wl;
        })
        .catch(() => {});
    }

    const id = window.setInterval(() => {
      if (startEpochRef.current === null) return;
      const nowSec = (performance.now() - startEpochRef.current) / 1000;
      setElapsedSec(nowSec);

      if (nowSec - lastSampleSecRef.current >= 0.45) {
        lastSampleSecRef.current = nowSec;
        const w = latestWeightRef.current;
        const expected = getExpectedWeightAtTime(scaledRecipe, nowSec);
        const step =
          scaledRecipe.steps.find(
            (s) => nowSec >= s.startSec && nowSec < s.endSec
          ) ?? scaledRecipe.steps[scaledRecipe.steps.length - 1];

        setSamples((prev) => [
          ...prev,
          {
            tSec: Number(nowSec.toFixed(1)),
            weightG: w.filteredWeightG,
            targetWeightG: expected,
            flowRateGs: w.flowRateGs,
            phaseLabel: step?.label ?? 'Drawdown',
            switchState: step?.switchState ?? 'open',
          },
        ]);
      }
    }, 100);
    return () => {
      window.clearInterval(id);
      if (wakeLock) {
        void wakeLock.release().catch(() => {});
      }
    };
  }, [isRunning, scaledRecipe]);

  const pace = useMemo(
    () =>
      evaluatePourPace(
        scaledRecipe,
        elapsedSec,
        weightState.filteredWeightG,
        weightState.flowRateGs,
        isRunning
      ),
    [
      scaledRecipe,
      elapsedSec,
      weightState.filteredWeightG,
      weightState.flowRateGs,
      isRunning,
    ]
  );

  // Phase transition cues & voice coaching
  useEffect(() => {
    if (!isRunning) return;
    if (pace.stepIndex !== lastStepIdxRef.current && pace.stepIndex >= 0) {
      const prevIdx = lastStepIdxRef.current;
      lastStepIdxRef.current = pace.stepIndex;
      if (prevIdx >= 0) {
        if (chimesEnabled) {
          audioGuidance.playPhaseChime(pace.switchActionRequired);
        }
        if (voiceEnabled && pace.activeStep) {
          const prevStep = prevIdx >= 0 ? scaledRecipe.steps[prevIdx] : null;
          const stepTemp = pace.activeStep.tempC ?? scaledRecipe.tempC;
          const prevTemp = prevStep?.tempC ?? scaledRecipe.tempC;
          const tempMsg =
            stepTemp !== prevTemp ? `, at ${stepTemp} degrees` : '';
          const switchMsg = pace.switchActionRequired
            ? `, ${pace.activeStep.switchState === 'closed' ? 'close switch' : 'open switch'}`
            : '';
          audioGuidance.speak(
            `${pace.activeStep.label}${tempMsg}${switchMsg}`,
            true
          );
        }
      }
    }
    audioGuidance.announceDirective(pace.directive, voiceEnabled);
  }, [isRunning, pace, chimesEnabled, voiceEnabled]);

  const handleManualTare = useCallback((resetPhysicalZero?: boolean) => {
    if (resetPhysicalZero) {
      filterRef.current.reset(false);
    } else {
      filterRef.current.tare();
    }
  }, []);

  const handleOcrReading = useCallback(
    (ocr: ScaleOcrResult, timestampMs: number) => {
      const next = filterRef.current.push(
        ocr.weightG,
        ocr.confidence,
        timestampMs,
        autoStartArmed && !isRunning
      );
      setWeightState(next);
      if (next.rejectedSpike) {
        setSpikeNoticeUntil(Date.now() + 2200);
      }
      if (next.autoStartTriggered && !isRunning) {
        startBrew();
      }
    },
    [autoStartArmed, isRunning, startBrew]
  );

  const runLlmReview = useCallback(
    async (
      brewDraft: BrewRecord,
      currentRating: number,
      currentTaste: TasteTag,
      currentFeel: PourFeelTag,
      currentNotes: string
    ) => {
      setReviewLoading(true);
      const telemetry = computeBrewTelemetry(
        scaledRecipe,
        brewDraft.samples,
        brewDraft.durationSec,
        brewDraft.actualWaterG
      );
      const review = await generateBrewReviewWithLlm({
        brew: {
          ...brewDraft,
          rating: currentRating,
          tasteTag: currentTaste,
          pourFeel: currentFeel,
          notes: currentNotes,
        },
        recipe: scaledRecipe,
        telemetry,
      });
      setLlmReview(review);
      setReviewLoading(false);
    },
    [scaledRecipe]
  );

  const handleFinishBrew = () => {
    setIsRunning(false);
    audioGuidance.reset();
    const activeGrind = grindInput.trim() || scaledRecipe.grindNote;
    const finalRecord: BrewRecord = {
      id: `brew-${Date.now()}`,
      recipeId: scaledRecipe.id,
      recipeName: scaledRecipe.name,
      brewer: scaledRecipe.brewer,
      beanId: selectedBean?.id,
      beanName: selectedBean
        ? `${selectedBean.name}${selectedBean.origin ? ` (${selectedBean.origin})` : ''}`
        : undefined,
      baseDoseG: scaledRecipe.baseDoseG,
      actualDoseG: scaledRecipe.doseG,
      brewStyle: scaledRecipe.brewStyle,
      iceG: scaledRecipe.iceG,
      targetWaterG: scaledRecipe.waterG,
      actualWaterG: weightState.filteredWeightG,
      tempC: scaledRecipe.tempC,
      grinderType,
      c40Clicks,
      encoreSetting,
      grindNote: activeGrind,
      durationSec: Math.round(elapsedSec),
      startedAt: Date.now(),
      samples,
      rating: 5,
      tasteTag: 'balanced',
      pourFeel: 'smooth',
      notes: '',
      nextTimeChanges: '',
    };
    setRating(5);
    setTasteTag('balanced');
    setPourFeel('smooth');
    setNotes('');
    setNextTimeChanges('');
    setNextC40Clicks(c40Clicks);
    setNextEncoreSetting(encoreSetting);
    setNextGrindSetting(activeGrind);
    setSaveGrindToRecipe(false);
    setDeductBeanOnSave(Boolean(selectedBean));
    setLlmReview(null);
    setPendingBrew(finalRecord);
    void runLlmReview(finalRecord, 5, 'balanced', 'smooth', '');
  };

  const handleGetDailySuggestion = async () => {
    setRecLoading(true);
    const rec = await recommendDailyBrewWithLlm(beans, recipes, {
      flavorGoal,
      tempPref,
      brewerPref,
      prioritizeLowBag,
      cravingNote,
    });
    setDailyRec(rec);
    setRecLoading(false);
  };

  const handleApplyRecommendation = (rec: DailyRecommendation) => {
    const nextDose = String(rec.recommendedDoseG);
    if (rec.beanId) onSelectBean(rec.beanId);
    setBrewStyle(rec.recommendedStyle);
    if (rec.recipeId && rec.recipeId !== baseRecipe?.id) {
      pendingDoseOverrideRef.current = nextDose;
      onSelectRecipe(rec.recipeId);
    } else {
      setTargetDoseInput(nextDose);
    }
    setShowMatchmaker(false);
  };

  const handleConfirmSaveBrew = async () => {
    if (!pendingBrew) return;
    await onSaveBrew({
      ...pendingBrew,
      rating,
      tasteTag,
      pourFeel,
      notes,
      nextTimeChanges,
      llmReview: llmReview ?? undefined,
    });
    let remainingAfter: number | null = null;
    if (deductBeanOnSave && pendingBrew.beanId) {
      remainingAfter = await onDeductBeanMass(
        pendingBrew.beanId,
        pendingBrew.actualDoseG
      );
    }
    if (saveGrindToRecipe && baseRecipe) {
      await onUpdateRecipe({
        ...baseRecipe,
        c40Clicks:
          grinderType === 'comandante-c40' ? nextC40Clicks : baseRecipe.c40Clicks,
        encoreSetting:
          grinderType === 'baratza-encore'
            ? nextEncoreSetting
            : baseRecipe.encoreSetting,
        grindNote:
          nextGrindSetting.trim() ||
          `${grinderType === 'baratza-encore' ? 'Encore' : 'C40'} ${
            grinderType === 'baratza-encore' ? nextEncoreSetting : nextC40Clicks
          }`,
        updatedAt: Date.now(),
      });
    }
    setPendingBrew(null);
    setSaveBanner(
      remainingAfter !== null
        ? `Brew saved! Updated bean bag: ${remainingAfter.toFixed(1)}g remaining.`
        : 'Brew, AI review & feedback saved to History!'
    );
  };

  const handleGetFunkyAdjustment = async () => {
    if (!baseRecipe) return;
    setFunkyLoading(true);
    const res = await adjustRecipeForBeanWithLlm({
      baseRecipe,
      bean: selectedBean,
      customBeanText: funkyCustomBean,
      twistGoal: funkyTwist,
      grinder: grinderType,
    });
    setFunkyResult(res);
    setFunkySaveName(res.adjustedRecipe.name);
    setFunkyLoading(false);
  };

  const handleSaveAndLoadFunky = async () => {
    if (!funkyResult) return;
    const saved: Recipe = {
      ...funkyResult.adjustedRecipe,
      id: `recipe-funky-${Date.now()}`,
      name: funkySaveName.trim() || funkyResult.adjustedRecipe.name,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await onUpdateRecipe(saved);
    onSelectRecipe(saved.id);
    setShowFunky(false);
    setFunkyResult(null);
    setSaveBanner(`Saved & loaded "${saved.name}"!`);
  };

  const showSpikeBadge = Date.now() < spikeNoticeUntil || weightState.rejectedSpike;

  if (!baseRecipe) {
    return <div className="panel">No recipes available. Create one in Recipes.</div>;
  }

  const paceClass = `pace-banner pace-${pace.directive}`;
  const isEncore = grinderType === 'baratza-encore';
  const activeGrindVal = isEncore ? encoreSetting : c40Clicks;
  const baseGrindVal = isEncore
    ? baseRecipe.encoreSetting
    : baseRecipe.c40Clicks;
  const minGrind = isEncore ? 1 : 8;
  const maxGrind = isEncore ? 40 : 45;
  const stepActiveGrind = (delta: number) => {
    if (isEncore) {
      setEncoreSetting((v) => Math.min(40, Math.max(1, v + delta)));
    } else {
      setC40Clicks((v) => Math.min(45, Math.max(8, v + delta)));
    }
  };
  const nextActiveGrindVal = isEncore ? nextEncoreSetting : nextC40Clicks;
  const stepNextGrind = (delta: number) => {
    if (isEncore) {
      setNextEncoreSetting((v) => Math.min(40, Math.max(1, v + delta)));
    } else {
      setNextC40Clicks((v) => Math.min(45, Math.max(8, v + delta)));
    }
  };

  return (
    <div className="studio-root">
      {/* Top AI Bars: "What's today's vibes?" & "Feeling funky?" */}
      <section className="panel matchmaker-bar">
        <div className="matchmaker-top">
          <div className="ai-bar-titles">
            <button
              type="button"
              className={`ai-pill-btn ${showMatchmaker ? 'active' : ''}`}
              disabled={isRunning}
              onClick={() => {
                setShowMatchmaker((v) => !v);
                setShowFunky(false);
              }}
            >
              <Wand2 size={15} /> What&apos;s today&apos;s vibes?
            </button>
            <button
              type="button"
              className={`ai-pill-btn funky ${showFunky ? 'active' : ''}`}
              disabled={isRunning}
              onClick={() => {
                setShowFunky((v) => !v);
                setShowMatchmaker(false);
              }}
            >
              <SlidersHorizontal size={15} /> Feeling funky? <span className="micro-hint">Adjust recipe for bean</span>
            </button>
          </div>
          <div className="audio-buttons">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowKeyConfig((v) => !v)}
              title="Optional Gemini API key for live LLM recommendations"
            >
              <KeyRound size={14} /> Gemini Key
            </button>
          </div>
        </div>

        {showKeyConfig && !pendingBrew && (
          <div className="key-config-bar" style={{ marginTop: 10 }}>
            <input
              type="password"
              value={geminiKeyInput}
              placeholder="Optional Gemini API key (stored locally in browser)"
              onChange={(e) => setGeminiKeyInput(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                saveGeminiApiKey(geminiKeyInput);
                setShowKeyConfig(false);
              }}
            >
              Save Key
            </button>
          </div>
        )}

        {showMatchmaker && (
          <div className="matchmaker-body">
            <div className="matchmaker-controls">
              <div className="form-group">
                <label>Mood / Flavor Today</label>
                <select
                  value={flavorGoal}
                  onChange={(e) =>
                    setFlavorGoal(e.target.value as DailyFlavorGoal)
                  }
                >
                  <option value="bright_floral">Bright, Floral &amp; Tea-like</option>
                  <option value="sweet_balanced">Sweet, Round &amp; Balanced</option>
                  <option value="fruity_funky">Juicy, Fruity / Funky</option>
                  <option value="rich_body">Rich Body &amp; Comforting</option>
                  <option value="refreshing_iced">Crisp &amp; Refreshing Iced</option>
                </select>
              </div>

              <div className="form-group">
                <label>Temperature</label>
                <select
                  value={tempPref}
                  onChange={(e) =>
                    setTempPref(e.target.value as 'any' | 'hot' | 'iced')
                  }
                >
                  <option value="any">Either Hot or Iced</option>
                  <option value="hot">Hot Only</option>
                  <option value="iced">Iced Flash Brew</option>
                </select>
              </div>

              <div className="form-group">
                <label>Brewer</label>
                <select
                  value={brewerPref}
                  onChange={(e) =>
                    setBrewerPref(e.target.value as 'any' | BrewerType)
                  }
                >
                  <option value="any">Any (V60 or Switch)</option>
                  <option value="v60">Hario V60</option>
                  <option value="hario-switch">Hario Switch</option>
                </select>
              </div>

              <div className="form-group">
                <label>Specific Craving (Optional)</label>
                <input
                  type="text"
                  value={cravingNote}
                  placeholder="e.g. peach, afternooniced, clean finish..."
                  onChange={(e) => setCravingNote(e.target.value)}
                />
              </div>
            </div>

            <div className="matchmaker-actions-row">
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={prioritizeLowBag}
                  onChange={(e) => setPrioritizeLowBag(e.target.checked)}
                />
                <span>Prioritize finishing low bean bags (&le;25g left)</span>
              </label>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={recLoading || beans.length === 0}
                onClick={() => void handleGetDailySuggestion()}
              >
                <Sparkles size={14} />{' '}
                {recLoading ? 'Matching...' : 'Suggest Today’s Brew'}
              </button>
            </div>

            {dailyRec && (
              <div className="daily-rec-card">
                <div className="daily-rec-main">
                  <div className="review-panel-top">
                    <strong>
                      {dailyRec.beanName} × {dailyRec.recipeName} (
                      {dailyRec.recommendedDoseG}g ·{' '}
                      {dailyRec.recommendedStyle.toUpperCase()})
                    </strong>
                    <span className="badge-soft">
                      {dailyRec.source === 'gemini'
                        ? 'Gemini 2.5 Flash'
                        : 'Local Barista Matchmaker'}
                    </span>
                  </div>
                  {dailyRec.errorNote && (
                    <div className="micro-hint">{dailyRec.errorNote}</div>
                  )}
                  <p className="review-summary">{dailyRec.rationale}</p>
                  <div className="micro-hint">{dailyRec.brewTip}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => handleApplyRecommendation(dailyRec)}
                >
                  Load Setup
                </button>
              </div>
            )}
          </div>
        )}

        {showFunky && (
          <div className="matchmaker-body">
            <div className="matchmaker-controls">
              <div className="form-group">
                <label>Base Recipe to Adjust</label>
                <select
                  value={baseRecipe.id}
                  onChange={(e) => onSelectRecipe(e.target.value)}
                >
                  {recipes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({formatRatio(r.doseG, r.waterG)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label>Specific Bean Type (or uses selected bag)</label>
                <input
                  type="text"
                  value={funkyCustomBean}
                  placeholder={
                    selectedBean
                      ? `${selectedBean.name} (${selectedBean.process}, ${selectedBean.roastLevel})`
                      : 'e.g. Anaerobic Natural Gesha, Dark Sumatra, Decaf...'
                  }
                  onChange={(e) => setFunkyCustomBean(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label>Desired Twist (Optional)</label>
                <input
                  type="text"
                  value={funkyTwist}
                  placeholder="e.g. sweeter syrupy body, tame astringency, floral clarity"
                  onChange={(e) => setFunkyTwist(e.target.value)}
                />
              </div>
            </div>

            <div className="matchmaker-actions-row">
              <span className="micro-hint">
                Adjusts temperature, ratio, and {isEncore ? 'Baratza Encore' : 'Comandante C40'} grind for your bean.
              </span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={funkyLoading}
                onClick={() => void handleGetFunkyAdjustment()}
              >
                <Sparkles size={14} />{' '}
                {funkyLoading ? 'Adjusting...' : 'Adjust Preset with AI'}
              </button>
            </div>

            {funkyResult && (
              <div className="daily-rec-card">
                <div className="daily-rec-main">
                  <div className="review-panel-top">
                    <strong>{funkyResult.beanSummary}</strong>
                    <span className="badge-soft">
                      {funkyResult.source === 'gemini'
                        ? 'Gemini 2.5 Flash'
                        : 'Local Bean Adjuster'}
                    </span>
                  </div>
                  {funkyResult.errorNote && (
                    <div className="micro-hint">{funkyResult.errorNote}</div>
                  )}
                  <p className="review-summary">{funkyResult.rationale}</p>
                  <ul className="funky-changes-list">
                    {funkyResult.changesSummary.map((c, idx) => (
                      <li key={`fc-${idx}`}>{c}</li>
                    ))}
                  </ul>
                  <div className="funky-save-row">
                    <input
                      type="text"
                      value={funkySaveName}
                      onChange={(e) => setFunkySaveName(e.target.value)}
                      placeholder="New recipe name"
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleSaveAndLoadFunky()}
                    >
                      <Save size={14} /> Save As &amp; Load
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Top Recipe, Bean & Dose Scaling Strip */}
      <section className="panel setup-bar">
        <div className="setup-field recipe-picker">
          <div className="label-action-row">
            <label className="micro-label">
              <Coffee size={13} /> Recipe &amp; Bean Bag
            </label>
            <button
              type="button"
              className={`fav-inline-btn ${baseRecipe.isFavorite ? 'on' : ''}`}
              disabled={isRunning}
              title={baseRecipe.isFavorite ? 'Unfavorite recipe' : 'Favorite recipe'}
              onClick={() =>
                void onUpdateRecipe({
                  ...baseRecipe,
                  isFavorite: !baseRecipe.isFavorite,
                  updatedAt: Date.now(),
                })
              }
            >
              <Star size={13} fill={baseRecipe.isFavorite ? 'currentColor' : 'none'} />
              <span>{baseRecipe.isFavorite ? 'Favorited' : 'Favorite'}</span>
            </button>
          </div>
          <select
            value={baseRecipe.id}
            onChange={(e) => onSelectRecipe(e.target.value)}
            disabled={isRunning}
          >
            {recipes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.isFavorite ? '★ ' : ''}[{r.brewer === 'hario-switch' ? 'Switch' : 'V60'}] {r.name} ({r.doseG}g : {r.waterG}g · {formatRatio(r.doseG, r.waterG)})
              </option>
            ))}
          </select>
          <div className="bean-select-row">
            <Bean size={13} className="muted-icon" />
            <select
              value={selectedBeanId}
              onChange={(e) => {
                const nextId = e.target.value;
                onSelectBean(nextId);
                const chosen = beans.find((b) => b.id === nextId);
                if (chosen && chosen.remainingG > 0 && chosen.remainingG < parsedDose) {
                  setTargetDoseInput(String(chosen.remainingG));
                }
              }}
              disabled={isRunning}
            >
              <option value="">— Unlisted / Loose Beans —</option>
              {beans.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.process} · {b.remainingG.toFixed(1)}g left)
                </option>
              ))}
            </select>
            {selectedBean && selectedBean.remainingG > 0 && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isRunning}
                title="Scale recipe to finish all remaining grams in this bag"
                onClick={() =>
                  setTargetDoseInput(String(selectedBean.remainingG))
                }
              >
                Use {selectedBean.remainingG.toFixed(1)}g
              </button>
            )}
          </div>
        </div>

        <div className="setup-field dose-scaler">
          <div className="label-action-row">
            <label className="micro-label">
              <Scale size={13} /> Remaining Beans (g)
            </label>
            <div className="style-toggle-pills">
              <button
                type="button"
                disabled={isRunning}
                className={brewStyle === 'hot' ? 'active' : ''}
                onClick={() => setBrewStyle('hot')}
              >
                <Flame size={12} /> Hot
              </button>
              <button
                type="button"
                disabled={isRunning}
                className={brewStyle === 'iced' ? 'active iced' : ''}
                onClick={() => setBrewStyle('iced')}
              >
                <Snowflake size={12} /> Iced
              </button>
            </div>
          </div>
          <div className="dose-input-row">
            <input
              type="number"
              min="5"
              max="80"
              step="0.1"
              value={targetDoseInput}
              onChange={(e) => setTargetDoseInput(e.target.value)}
              disabled={isRunning}
            />
            <span className="scaled-summary">
              {brewStyle === 'iced' ? (
                <>
                  → <strong>{scaledRecipe.iceG}g</strong> ice +{' '}
                  <strong>{scaledRecipe.hotWaterG}g</strong> hot (
                  {scaledRecipe.totalLiquidG}g total,{' '}
                  {formatRatio(scaledRecipe.doseG, scaledRecipe.totalLiquidG)})
                </>
              ) : (
                <>
                  → <strong>{scaledRecipe.waterG}g</strong> water (
                  {formatRatio(scaledRecipe.doseG, scaledRecipe.waterG)})
                </>
              )}
            </span>
          </div>
          {brewStyle === 'iced' && (
            <div className="iced-prep-row">
              <span>Ice split:</span>
              {[30, 40, 50].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  disabled={isRunning}
                  className={`ice-pct-btn ${icePercent === pct ? 'active' : ''}`}
                  onClick={() => setIcePercent(pct)}
                >
                  {pct}%
                </button>
              ))}
              <span className="micro-hint">Add ice to server, then tare</span>
            </div>
          )}
        </div>

        <div className="setup-field grind-field">
          <div className="label-action-row">
            <label className="micro-label">Grinder</label>
            <select
              className="compact-select"
              value={grinderType}
              disabled={isRunning}
              onChange={(e) => {
                const next = e.target.value as GrinderType;
                setGrinderType(next);
                if (typeof window !== 'undefined') {
                  window.localStorage.setItem('pourssistant_grinder', next);
                }
              }}
            >
              <option value="comandante-c40">Comandante C40</option>
              <option value="baratza-encore">Baratza Encore</option>
            </select>
          </div>
          <div className="c40-row">
            <div className="c40-stepper">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isRunning || activeGrindVal <= minGrind}
                onClick={() => stepActiveGrind(-1)}
                title="1 step finer"
              >
                −
              </button>
              <span className="c40-readout">
                <strong>{formatGrinderSetting(grinderType, activeGrindVal)}</strong>
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isRunning || activeGrindVal >= maxGrind}
                onClick={() => stepActiveGrind(1)}
                title="1 step coarser"
              >
                +
              </button>
            </div>
            {scaledRecipe.c40AdjustmentDelta !== 0 && (
              <span className="c40-delta-badge" title="Auto-adjusted from recipe base">
                {scaledRecipe.c40AdjustmentDelta > 0
                  ? `+${scaledRecipe.c40AdjustmentDelta}`
                  : scaledRecipe.c40AdjustmentDelta}{' '}
                scaled
              </span>
            )}
            {activeGrindVal !== baseGrindVal && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isRunning}
                title="Save current grind setting as recipe base"
                onClick={() =>
                  void onUpdateRecipe({
                    ...baseRecipe,
                    c40Clicks: isEncore ? baseRecipe.c40Clicks : c40Clicks,
                    encoreSetting: isEncore
                      ? encoreSetting
                      : baseRecipe.encoreSetting,
                    grindNote:
                      grindInput.trim() ||
                      `${isEncore ? 'Encore' : 'C40'} ${activeGrindVal}`,
                    updatedAt: Date.now(),
                  })
                }
              >
                Save Base
              </button>
            )}
          </div>
          <div className="grind-extra-row">
            <input
              type="text"
              value={grindInput}
              placeholder="Grind note (e.g. washed light roast)"
              onChange={(e) => setGrindInput(e.target.value)}
              disabled={isRunning}
            />
            <label className="checkbox-inline" title="By default only water targets scale; enable for large batch changes">
              <input
                type="checkbox"
                checked={scalePourDurations}
                onChange={(e) => setScalePourDurations(e.target.checked)}
                disabled={isRunning}
              />
              <span>Scale durations</span>
            </label>
          </div>
        </div>
      </section>

      {saveBanner && (
        <div className="save-toast">
          <CheckCircle2 size={16} />
          <span>{saveBanner}</span>
        </div>
      )}

      {/* Main 2-column workspace */}
      <div className="studio-grid">
        {/* Left Column: Camera/Simulator & Controls */}
        <div className="studio-col">
          <ScaleCameraPanel
            onOcrReading={handleOcrReading}
            targetPourRateHint={
              pace.neededRateGs > 0 ? pace.neededRateGs : pace.nominalRateGs
            }
            isBrewRunning={isRunning}
            simResetSignal={simResetSignal}
            onManualTare={handleManualTare}
          />

          <div className="panel session-controls">
            <div className="readout-trio">
              <div className="stat-box">
                <span className="micro-label">Filtered Mass</span>
                <span className="stat-val">{weightState.filteredWeightG.toFixed(1)}g</span>
              </div>
              <div className="stat-box">
                <span className="micro-label">Flow Rate</span>
                <span className="stat-val">{weightState.flowRateGs.toFixed(1)} g/s</span>
              </div>
              <div className="stat-box">
                <span className="micro-label">Signal</span>
                <span className={`stat-pill ${showSpikeBadge ? 'warn' : weightState.isStable ? 'ok' : 'jitter'}`}>
                  {showSpikeBadge ? (
                    <>
                      <ShieldAlert size={13} /> Spike Filtered
                    </>
                  ) : weightState.isStable ? (
                    'Stable'
                  ) : (
                    'Smoothing'
                  )}
                </span>
              </div>
            </div>

            <div className="action-row">
              {!isRunning ? (
                <button type="button" className="btn btn-primary btn-lg" onClick={startBrew}>
                  <Play size={16} /> Start Brew Timer
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-amber btn-lg"
                  onClick={handleFinishBrew}
                >
                  <Square size={16} /> Finish Brew
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={resetBrew}
              >
                <RotateCcw size={16} /> Reset
              </button>
            </div>

            <div className="toggle-row">
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={autoStartArmed}
                  onChange={(e) => setAutoStartArmed(e.target.checked)}
                />
                <span>Smart auto-start on sustained pour</span>
              </label>

              <div className="audio-buttons">
                <button
                  type="button"
                  className={`btn btn-sm ${chimesEnabled ? 'btn-secondary' : 'btn-ghost'}`}
                  onClick={() => setChimesEnabled((v) => !v)}
                  title="Phase chimes"
                >
                  {chimesEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />} Chimes
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${voiceEnabled ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setVoiceEnabled((v) => !v)}
                  title="Spoken pour faster/slower guidance"
                >
                  Voice {voiceEnabled ? 'On' : 'Off'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Live Guidance, Chart & Timeline */}
        <div className="studio-col">
          {/* Hero Timer & Pace Gauge */}
          <div className="panel guidance-hero">
            <div className="hero-top">
              <div className="timer-block">
                <span className="micro-label">
                  <Clock size={13} /> Brew Timer
                </span>
                <div className="timer-digits">{formatSeconds(elapsedSec)}</div>
              </div>

              <div className="weight-progress-block">
                <span className="micro-label">
                  <Droplets size={13} /> Target Progress
                </span>
                <div className="weight-fraction">
                  <strong>{weightState.filteredWeightG.toFixed(1)}</strong>
                  <span> / {scaledRecipe.waterG}g</span>
                </div>
                <span className="micro-hint">
                  Expected now: {pace.expectedWeightG.toFixed(0)}g
                </span>
              </div>

              <div className="temp-badge">
                <span className="micro-label">
                  <Thermometer size={13} /> Water Temp
                </span>
                <strong>{pace.activeStep?.tempC ?? scaledRecipe.tempC}°C</strong>
              </div>

              {scaledRecipe.brewStyle === 'iced' && (
                <div className="iced-badge">
                  <span className="micro-label">
                    <Snowflake size={13} /> Server Ice
                  </span>
                  <strong>{scaledRecipe.iceG}g</strong>
                </div>
              )}

              {scaledRecipe.brewer === 'hario-switch' && pace.activeStep && (
                <div
                  className={`switch-badge ${
                    pace.activeStep.switchState === 'closed' ? 'closed' : 'open'
                  }`}
                >
                  <span className="micro-label">Switch Valve</span>
                  <strong>{pace.activeStep.switchState.toUpperCase()}</strong>
                </div>
              )}
            </div>

            <div className={paceClass}>
              <div className="pace-main">
                <Flame size={22} />
                <div>
                  <div className="pace-headline">{pace.headline}</div>
                  <div className="pace-detail">{pace.detail}</div>
                </div>
              </div>
              {pace.activeStep && (
                <div className="pace-rate-chip">
                  <span>Target Rate</span>
                  <strong>
                    {(pace.neededRateGs || pace.nominalRateGs).toFixed(1)} g/s
                  </strong>
                </div>
              )}
            </div>
          </div>

          {/* Target vs Actual Chart */}
          <div className="panel">
            <PourChart
              recipe={scaledRecipe}
              samples={samples}
              currentTimeSec={elapsedSec}
            />
          </div>

          {/* Scaled Phase Timeline */}
          <div className="panel timeline-panel">
            <div className="panel-header">
              <span className="panel-title">
                Recipe Phases ({scaledRecipe.doseG}g : {scaledRecipe.waterG}g ·{' '}
                {formatRatio(scaledRecipe.doseG, scaledRecipe.waterG)}
                {scaledRecipe.brewStyle === 'iced'
                  ? ` + ${scaledRecipe.iceG}g ice`
                  : ''}
                )
              </span>
              {(scaledRecipe.scaleFactor !== 1 ||
                scaledRecipe.brewStyle === 'iced') && (
                <span className="badge-soft">
                  {scaledRecipe.brewStyle === 'iced' ? 'Iced Flash · ' : ''}
                  Scaled {(scaledRecipe.scaleFactor * 100).toFixed(0)}%
                </span>
              )}
            </div>
            <div className="steps-list">
              {scaledRecipe.brewer === 'hario-switch' && (
                <div className="step-row-header has-switch">
                  <span>Time</span>
                  <span>Switch</span>
                  <span>Phase</span>
                  <span style={{ textAlign: 'right' }}>Target</span>
                </div>
              )}
              {scaledRecipe.steps.map((step, idx) => {
                const isActive = isRunning && idx === pace.stepIndex;
                const isDone =
                  isRunning && (pace.stepIndex === -1 || idx < pace.stepIndex);
                const stepTemp = step.tempC ?? scaledRecipe.tempC;
                const prevTemp =
                  idx > 0
                    ? (scaledRecipe.steps[idx - 1].tempC ?? scaledRecipe.tempC)
                    : scaledRecipe.tempC;
                const tempChanged =
                  stepTemp !== scaledRecipe.tempC || (idx > 0 && stepTemp !== prevTemp);
                const isSwitch = scaledRecipe.brewer === 'hario-switch';
                return (
                  <div
                    key={step.id}
                    className={`step-row ${isSwitch ? 'has-switch' : ''} ${
                      isActive ? 'active' : ''
                    } ${isDone ? 'done' : ''}`}
                  >
                    <div className="step-time">
                      {formatSeconds(step.startSec)}–{formatSeconds(step.endSec)}
                    </div>
                    {isSwitch && (
                      <div className="step-valve-col">
                        <span className={`valve-col-badge ${step.switchState}`}>
                          {step.switchState.toUpperCase()}
                        </span>
                      </div>
                    )}
                    <div className="step-info">
                      <div className="step-name">
                        <span>{step.label}</span>
                        <span className={`phase-pill ${step.type}`}>
                          {step.type}
                        </span>
                        <span className={`temp-pill ${tempChanged ? 'changed' : ''}`}>
                          {stepTemp}°C
                        </span>
                      </div>
                      {step.note && <div className="step-note">{step.note}</div>}
                    </div>
                    <div className="step-target">{step.targetWeightG}g</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Post-Brew LLM Review & Feedback Modal */}
      {pendingBrew && (
        <div className="modal-backdrop">
          <div className="modal-card modal-wide">
            <div className="modal-header-row">
              <div>
                <h3>Pour Review & Next-Time Plan</h3>
                <p className="micro-hint">
                  {pendingBrew.recipeName} · {pendingBrew.actualDoseG}g beans →{' '}
                  {pendingBrew.actualWaterG.toFixed(1)}g water in{' '}
                  {formatSeconds(pendingBrew.durationSec)} · Grind:{' '}
                  <strong>{pendingBrew.grindNote || 'Not set'}</strong>
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowKeyConfig((v) => !v)}
                title="Configure Gemini API key for live LLM reviews"
              >
                <KeyRound size={14} /> Gemini Key
              </button>
            </div>

            {showKeyConfig && (
              <div className="key-config-bar">
                <input
                  type="password"
                  value={geminiKeyInput}
                  placeholder="Optional Gemini API key (stored locally in browser)"
                  onChange={(e) => setGeminiKeyInput(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    saveGeminiApiKey(geminiKeyInput);
                    setShowKeyConfig(false);
                    void runLlmReview(
                      pendingBrew,
                      rating,
                      tasteTag,
                      pourFeel,
                      notes
                    );
                  }}
                >
                  Save & Re-review
                </button>
              </div>
            )}

            <div className="review-modal-grid">
              {/* Left: LLM Pour Review */}
              <div className="review-panel">
                <div className="review-panel-top">
                  <span className="panel-title">
                    <Sparkles size={15} /> LLM Pour Review
                  </span>
                  <span className="badge-soft">
                    {reviewLoading
                      ? 'Analyzing...'
                      : llmReview?.source === 'gemini'
                        ? 'Gemini 2.5 Flash'
                        : 'Local Barista Engine'}
                  </span>
                </div>

                {reviewLoading ? (
                  <p className="micro-hint">Analyzing flow rate, phase weights, and drawdown...</p>
                ) : llmReview ? (
                  <div className="review-body">
                    {llmReview.errorNote && (
                      <div className="micro-hint">{llmReview.errorNote}</div>
                    )}
                    <p className="review-summary">{llmReview.summary}</p>

                    {llmReview.highlights.length > 0 && (
                      <div className="review-list">
                        <span className="micro-label">What Went Well</span>
                        <ul>
                          {llmReview.highlights.map((item, i) => (
                            <li key={`h-${i}`}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {llmReview.watchouts.length > 0 && (
                      <div className="review-list warn">
                        <span className="micro-label">Deviations</span>
                        <ul>
                          {llmReview.watchouts.map((item, i) => (
                            <li key={`w-${i}`}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {llmReview.suggestedGrindAdjustment && (
                      <div className="grind-hint-pill">
                        Grind suggestion: <strong>{llmReview.suggestedGrindAdjustment}</strong>
                      </div>
                    )}

                    {llmReview.nextTimeSuggestions.length > 0 && (
                      <div className="review-list">
                        <span className="micro-label">Suggested Changes (click to add)</span>
                        <div className="suggestion-chips">
                          {llmReview.nextTimeSuggestions.map((s, i) => (
                            <button
                              key={`sug-${i}`}
                              type="button"
                              className="suggestion-chip"
                              onClick={() =>
                                setNextTimeChanges((prev) =>
                                  prev.includes(s) ? prev : prev ? `${prev}\n• ${s}` : `• ${s}`
                                )
                              }
                            >
                              + {s}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              {/* Right: User Feedback & Next-Time Changes */}
              <div className="feedback-panel">
                <div className="feedback-row-2">
                  <div className="form-group">
                    <label>Rating</label>
                    <div className="star-row">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={`star-btn ${rating >= n ? 'on' : ''}`}
                          onClick={() => setRating(n)}
                        >
                          ★
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="form-group">
                    <label>Taste Balance</label>
                    <select
                      value={tasteTag}
                      onChange={(e) => setTasteTag(e.target.value as TasteTag)}
                    >
                      <option value="balanced">Balanced / Sweet</option>
                      <option value="sour">Sour / Under-extracted</option>
                      <option value="bitter">Bitter / Over-extracted</option>
                      <option value="weak">Weak / Tea-like</option>
                      <option value="strong">Strong / Heavy</option>
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <label>How Did the Pour Feel?</label>
                  <select
                    value={pourFeel}
                    onChange={(e) => setPourFeel(e.target.value as PourFeelTag)}
                  >
                    <option value="smooth">Smooth pour & flat bed</option>
                    <option value="fast_drawdown">Too fast / watery</option>
                    <option value="slow_drawdown">Slow / stalled drawdown</option>
                    <option value="channeling">Channeling / splashing</option>
                    <option value="uneven_bed">Uneven coffee bed</option>
                  </select>
                </div>

                <div className="form-group">
                  <label>Your Tasting & Pour Feedback</label>
                  <textarea
                    rows={2}
                    value={notes}
                    placeholder="Flavors, mouthfeel, kettle control, drawdown observations..."
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <div className="label-action-row">
                    <label>Potential Changes for Next Time</label>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={reviewLoading}
                      onClick={() =>
                        void runLlmReview(
                          pendingBrew,
                          rating,
                          tasteTag,
                          pourFeel,
                          notes
                        )
                      }
                    >
                      <RefreshCw size={12} /> Update AI Suggestions
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={nextTimeChanges}
                    placeholder="What will you change next time (grind, temp, pour speed, Switch timing)?"
                    onChange={(e) => setNextTimeChanges(e.target.value)}
                  />
                </div>

                <div className="next-grind-box">
                  {pendingBrew.beanId && (
                    <label className="checkbox-inline">
                      <input
                        type="checkbox"
                        checked={deductBeanOnSave}
                        onChange={(e) => setDeductBeanOnSave(e.target.checked)}
                      />
                      <span>
                        Deduct <strong>{pendingBrew.actualDoseG}g</strong> from{' '}
                        <strong>{pendingBrew.beanName}</strong> inventory
                      </span>
                    </label>
                  )}
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={saveGrindToRecipe}
                      onChange={(e) => setSaveGrindToRecipe(e.target.checked)}
                    />
                    <span>
                      Update recipe {isEncore ? 'Baratza Encore' : 'Comandante C40'} setting for next time:
                    </span>
                  </label>
                  <div className="c40-stepper">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={!saveGrindToRecipe || nextActiveGrindVal <= minGrind}
                      onClick={() => stepNextGrind(-1)}
                    >
                      −1 Finer
                    </button>
                    <span className="c40-readout">
                      <strong>{formatGrinderSetting(grinderType, nextActiveGrindVal)}</strong>
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={!saveGrindToRecipe || nextActiveGrindVal >= maxGrind}
                      onClick={() => stepNextGrind(1)}
                    >
                      +1 Coarser
                    </button>
                  </div>
                  <input
                    type="text"
                    value={nextGrindSetting}
                    disabled={!saveGrindToRecipe}
                    placeholder="e.g. Medium-fine (Comandante C40 ~19 clicks)"
                    onChange={(e) => setNextGrindSetting(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPendingBrew(null)}
              >
                Discard
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleConfirmSaveBrew()}
              >
                <Save size={15} /> Save Brew & Review
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
