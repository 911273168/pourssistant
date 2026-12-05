import { PaceEvaluation, RecipeStep, ScaledRecipe } from '../types/coffee';

/**
 * Computes the expected cumulative water weight on the recipe's target curve at `tSec`.
 */
export function getExpectedWeightAtTime(
  recipe: ScaledRecipe,
  tSec: number
): number {
  const steps = recipe.steps;
  if (steps.length === 0) return 0;
  if (tSec <= steps[0].startSec) return 0;

  let prevTarget = 0;
  for (const step of steps) {
    if (tSec <= step.endSec) {
      if (step.type !== 'pour') {
        return step.targetWeightG;
      }
      const duration = Math.max(0.5, step.endSec - step.startSec);
      const frac = Math.min(1, Math.max(0, (tSec - step.startSec) / duration));
      return Number((prevTarget + (step.targetWeightG - prevTarget) * frac).toFixed(1));
    }
    prevTarget = step.targetWeightG;
  }
  return steps[steps.length - 1].targetWeightG;
}

/**
 * Generates polyline points [(tSec, targetWeightG)] for plotting the recipe's target curve.
 */
export function buildTargetCurvePoints(
  recipe: ScaledRecipe
): Array<{ tSec: number; weightG: number }> {
  const points: Array<{ tSec: number; weightG: number }> = [{ tSec: 0, weightG: 0 }];
  let prevTarget = 0;

  for (const step of recipe.steps) {
    if (points[points.length - 1].tSec < step.startSec) {
      points.push({ tSec: step.startSec, weightG: prevTarget });
    }
    points.push({ tSec: step.endSec, weightG: step.targetWeightG });
    prevTarget = step.targetWeightG;
  }
  return points;
}

/**
 * Evaluates live pouring pace by combining position on the target weight curve
 * with the required catch-up flow rate for the active recipe phase.
 */
export function evaluatePourPace(
  recipe: ScaledRecipe,
  elapsedSec: number,
  currentWeightG: number,
  flowRateGs: number,
  isRunning: boolean
): PaceEvaluation {
  const steps = recipe.steps;
  if (steps.length === 0) {
    return {
      directive: 'idle',
      headline: 'No steps defined',
      detail: 'Add steps to this recipe to receive pour guidance.',
      activeStep: null,
      stepIndex: -1,
      nextStep: null,
      expectedWeightG: 0,
      targetEndWeightG: recipe.waterG,
      nominalRateGs: 0,
      neededRateGs: 0,
      weightDeltaG: 0,
      stepProgress: 0,
      switchActionRequired: false,
    };
  }

  if (!isRunning) {
    const first = steps[0];
    return {
      directive: 'idle',
      headline: 'Ready to brew',
      detail: `Tare scale and pour ${first.targetWeightG}g to begin (auto-starts on pour).`,
      activeStep: first,
      stepIndex: 0,
      nextStep: steps[1] ?? null,
      expectedWeightG: 0,
      targetEndWeightG: first.targetWeightG,
      nominalRateGs: 0,
      neededRateGs: 0,
      weightDeltaG: currentWeightG,
      stepProgress: 0,
      switchActionRequired:
        recipe.brewer === 'hario-switch' && first.switchState === 'closed',
    };
  }

  let stepIndex = steps.findIndex(
    (s) => elapsedSec >= s.startSec && elapsedSec < s.endSec
  );

  // Overtime drawdown past final scheduled step
  if (stepIndex === -1) {
    const last = steps[steps.length - 1];
    return {
      directive: 'drawdown_overtime',
      headline: 'Drawdown in progress',
      detail: `Target ${last.targetWeightG}g reached — click Finish Brew when dripping stops.`,
      activeStep: last,
      stepIndex: steps.length - 1,
      nextStep: null,
      expectedWeightG: last.targetWeightG,
      targetEndWeightG: last.targetWeightG,
      nominalRateGs: 0,
      neededRateGs: 0,
      weightDeltaG: Number((currentWeightG - last.targetWeightG).toFixed(1)),
      stepProgress: 1,
      switchActionRequired: false,
    };
  }

  const activeStep: RecipeStep = steps[stepIndex];
  const prevStep = stepIndex > 0 ? steps[stepIndex - 1] : null;
  const nextStep = stepIndex + 1 < steps.length ? steps[stepIndex + 1] : null;
  const prevTargetG = prevStep ? prevStep.targetWeightG : 0;
  const switchChanged =
    recipe.brewer === 'hario-switch' &&
    prevStep !== null &&
    prevStep.switchState !== activeStep.switchState;

  const durationSec = Math.max(0.5, activeStep.endSec - activeStep.startSec);
  const stepProgress = Math.min(
    1,
    Math.max(0, (elapsedSec - activeStep.startSec) / durationSec)
  );
  const expectedWeightG = getExpectedWeightAtTime(recipe, elapsedSec);
  const weightDeltaG = Number((currentWeightG - expectedWeightG).toFixed(1));

  if (activeStep.type !== 'pour') {
    const isPouring = flowRateGs > 0.8 && currentWeightG > activeStep.targetWeightG + 2;
    return {
      directive: isPouring ? 'stop_pouring' : 'hold',
      headline: isPouring
        ? 'Stop pouring'
        : activeStep.type === 'drawdown'
          ? 'Let it drain'
          : 'Steep / Wait',
      detail:
        recipe.brewer === 'hario-switch'
          ? `Switch ${activeStep.switchState.toUpperCase()} — hold at ${activeStep.targetWeightG}g.`
          : `Hold at ${activeStep.targetWeightG}g until ${formatSeconds(activeStep.endSec)}.`,
      activeStep,
      stepIndex,
      nextStep,
      expectedWeightG,
      targetEndWeightG: activeStep.targetWeightG,
      nominalRateGs: 0,
      neededRateGs: 0,
      weightDeltaG,
      stepProgress,
      switchActionRequired: switchChanged,
    };
  }

  const waterInStep = Math.max(0, activeStep.targetWeightG - prevTargetG);
  const nominalRateGs = Number((waterInStep / durationSec).toFixed(1));
  const remainingSec = Math.max(0.8, activeStep.endSec - elapsedSec);
  const remainingWaterG = activeStep.targetWeightG - currentWeightG;
  const neededRateGs = Number(Math.max(0, remainingWaterG / remainingSec).toFixed(1));

  // If target for this pour step is already met (within 1.5g)
  if (remainingWaterG <= 1.5) {
    return {
      directive: 'target_reached',
      headline: 'Target reached — pause',
      detail: `Hit ${activeStep.targetWeightG}g. Wait ${Math.ceil(activeStep.endSec - elapsedSec)}s for next step.`,
      activeStep,
      stepIndex,
      nextStep,
      expectedWeightG,
      targetEndWeightG: activeStep.targetWeightG,
      nominalRateGs,
      neededRateGs: 0,
      weightDeltaG,
      stepProgress,
      switchActionRequired: switchChanged,
    };
  }

  const rateTolerance = Math.max(0.6, nominalRateGs * 0.18);
  const weightTolerance = Math.max(3.5, waterInStep * 0.08);

  if (
    flowRateGs < neededRateGs - rateTolerance ||
    (weightDeltaG < -weightTolerance && flowRateGs < neededRateGs * 1.1)
  ) {
    return {
      directive: 'pour_faster',
      headline: 'Pour faster',
      detail: `At ${flowRateGs.toFixed(1)} g/s — aim for ~${neededRateGs.toFixed(1)} g/s to hit ${activeStep.targetWeightG}g.`,
      activeStep,
      stepIndex,
      nextStep,
      expectedWeightG,
      targetEndWeightG: activeStep.targetWeightG,
      nominalRateGs,
      neededRateGs,
      weightDeltaG,
      stepProgress,
      switchActionRequired: switchChanged,
    };
  }

  if (
    flowRateGs > neededRateGs + rateTolerance ||
    (weightDeltaG > weightTolerance && flowRateGs > neededRateGs * 0.85)
  ) {
    return {
      directive: 'pour_slower',
      headline: 'Pour slower',
      detail: `At ${flowRateGs.toFixed(1)} g/s — ease back to ~${neededRateGs.toFixed(1)} g/s (target ${activeStep.targetWeightG}g).`,
      activeStep,
      stepIndex,
      nextStep,
      expectedWeightG,
      targetEndWeightG: activeStep.targetWeightG,
      nominalRateGs,
      neededRateGs,
      weightDeltaG,
      stepProgress,
      switchActionRequired: switchChanged,
    };
  }

  return {
    directive: 'on_pace',
    headline: 'On pace',
    detail: `Steady ${flowRateGs.toFixed(1)} g/s — ${Math.round(remainingWaterG)}g remaining in step.`,
    activeStep,
    stepIndex,
    nextStep,
    expectedWeightG,
    targetEndWeightG: activeStep.targetWeightG,
    nominalRateGs,
    neededRateGs,
    weightDeltaG,
    stepProgress,
    switchActionRequired: switchChanged,
  };
}

export function formatSeconds(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
