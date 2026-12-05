import React, { useMemo } from 'react';
import { buildTargetCurvePoints, formatSeconds } from '../engine/pacing';
import { BrewSample, ScaledRecipe } from '../types/coffee';

interface PourChartProps {
  recipe: ScaledRecipe;
  samples: BrewSample[];
  currentTimeSec?: number;
  height?: number;
}

export const PourChart: React.FC<PourChartProps> = React.memo(
  ({ recipe, samples, currentTimeSec = 0, height = 240 }) => {
    const width = 680;
    const padLeft = 44;
    const padRight = 18;
    const padTop = 18;
    const padBottom = 30;
    const innerW = width - padLeft - padRight;
    const innerH = height - padTop - padBottom;

    const targetPoints = useMemo(() => buildTargetCurvePoints(recipe), [recipe]);

    // Quantize currentTimeSec to 5s steps so overtime ticks don't invalidate polylines at 10Hz
    const quantizedTimeSec = Math.ceil(currentTimeSec / 5) * 5;

    const maxTimeSec = useMemo(() => {
      const recipeEnd = recipe.steps[recipe.steps.length - 1]?.endSec ?? 180;
      const sampleEnd = samples[samples.length - 1]?.tSec ?? 0;
      return Math.max(recipeEnd, quantizedTimeSec, sampleEnd, 60);
    }, [recipe, samples, quantizedTimeSec]);

    const maxWeightG = useMemo(() => {
      const sampleMax = samples.reduce((m, s) => Math.max(m, s.weightG), 0);
      return Math.max(recipe.waterG * 1.1, sampleMax * 1.08, 50);
    }, [recipe.waterG, samples]);

    const { targetPolyline, actualPolyline, flowPolyline } = useMemo(() => {
      const xOf = (t: number) => padLeft + (t / maxTimeSec) * innerW;
      const yOf = (w: number) =>
        padTop + innerH - (Math.max(0, w) / maxWeightG) * innerH;
      const flowMax = 15;

      return {
        targetPolyline: targetPoints
          .map((p) => `${xOf(p.tSec).toFixed(1)},${yOf(p.weightG).toFixed(1)}`)
          .join(' '),
        actualPolyline: samples
          .map((s) => `${xOf(s.tSec).toFixed(1)},${yOf(s.weightG).toFixed(1)}`)
          .join(' '),
        flowPolyline: samples
          .map((s) => {
            const clampedFlow = Math.max(0, Math.min(flowMax, s.flowRateGs));
            const y = padTop + innerH - (clampedFlow / flowMax) * (innerH * 0.35);
            return `${xOf(s.tSec).toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' '),
      };
    }, [targetPoints, samples, maxTimeSec, maxWeightG, innerW, innerH]);

    const xOf = (t: number) => padLeft + (t / maxTimeSec) * innerW;
    const yOf = (w: number) =>
      padTop + innerH - (Math.max(0, w) / maxWeightG) * innerH;

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxWeightG * f));
    const xTickCount = 5;
    const xTicks = Array.from({ length: xTickCount + 1 }, (_, i) =>
      Math.round((maxTimeSec * i) / xTickCount)
    );

    const lastSample = samples[samples.length - 1];

    return (
      <div className="chart-shell">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="pour-chart-svg"
          role="img"
          aria-label="Target versus actual pour weight chart"
        >
          {/* Closed switch shaded zones for Hario Switch */}
          {recipe.brewer === 'hario-switch' &&
            recipe.steps.map((step) =>
              step.switchState === 'closed' ? (
                <rect
                  key={`closed-${step.id}`}
                  x={xOf(step.startSec)}
                  y={padTop}
                  width={Math.max(1, xOf(step.endSec) - xOf(step.startSec))}
                  height={innerH}
                  fill="rgba(245, 158, 11, 0.1)"
                />
              ) : null
            )}

          {/* Horizontal grid */}
          {yTicks.map((val, idx) => (
            <g key={`y-${idx}-${val}`}>
              <line
                x1={padLeft}
                y1={yOf(val)}
                x2={width - padRight}
                y2={yOf(val)}
                stroke="rgba(255,255,255,0.08)"
                strokeDasharray="3 4"
              />
              <text
                x={padLeft - 6}
                y={yOf(val) + 3}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="10"
              >
                {val}g
              </text>
            </g>
          ))}

          {/* Vertical time ticks */}
          {xTicks.map((sec, idx) => (
            <g key={`x-${idx}-${sec}`}>
              <line
                x1={xOf(sec)}
                y1={padTop}
                x2={xOf(sec)}
                y2={padTop + innerH}
                stroke="rgba(255,255,255,0.05)"
              />
              <text
                x={xOf(sec)}
                y={height - 8}
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="10"
              >
                {formatSeconds(sec)}
              </text>
            </g>
          ))}

          {/* Target curve */}
          <polyline
            fill="none"
            stroke="#f59e0b"
            strokeWidth="2.2"
            strokeDasharray="6 4"
            points={targetPolyline}
          />

          {/* Flow rate curve */}
          {samples.length > 1 && (
            <polyline
              fill="none"
              stroke="#34d399"
              strokeWidth="1.4"
              strokeOpacity="0.6"
              points={flowPolyline}
            />
          )}

          {/* Actual weight curve */}
          {samples.length > 1 && (
            <polyline
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={actualPolyline}
            />
          )}

          {/* Current cursor */}
          {lastSample && (
            <circle
              cx={xOf(lastSample.tSec)}
              cy={yOf(lastSample.weightG)}
              r="4.5"
              fill="#38bdf8"
              stroke="#0f172a"
              strokeWidth="2"
            />
          )}
        </svg>
        <div className="chart-legend">
          <span className="legend-item">
            <i className="legend-swatch target" /> Target (g)
          </span>
          <span className="legend-item">
            <i className="legend-swatch actual" /> Actual (g)
          </span>
          <span className="legend-item">
            <i className="legend-swatch flow" /> Flow Rate (g/s)
          </span>
          {recipe.brewer === 'hario-switch' && (
            <span className="legend-item">
              <i className="legend-swatch switch" /> Switch Closed
            </span>
          )}
        </div>
      </div>
    );
  }
);
