import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileJson, Trash2 } from 'lucide-react';
import { formatSeconds } from '../engine/pacing';
import { formatRatio, scaleRecipe } from '../engine/scaling';
import { brewToCsv, downloadTextFile } from '../storage/db';
import { BrewRecord, PourFeelTag, Recipe, TasteTag } from '../types/coffee';
import { PourChart } from './PourChart';

interface HistoryViewProps {
  brews: BrewRecord[];
  recipes: Recipe[];
  onUpdateBrew: (brew: BrewRecord) => Promise<void>;
  onDeleteBrew: (id: string) => Promise<void>;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  brews,
  recipes,
  onUpdateBrew,
  onDeleteBrew,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(
    brews[0]?.id ?? null
  );

  const [drinkerFilter, setDrinkerFilter] = useState<string>('all');

  const availableDrinkers = useMemo(
    () =>
      Array.from(
        new Set(
          brews
            .map((b) => b.drinkerNickname?.trim())
            .filter((n): n is string => Boolean(n))
        )
      ),
    [brews]
  );

  const filteredBrews = useMemo(() => {
    if (drinkerFilter === 'all') return brews;
    if (drinkerFilter === '__unassigned__') {
      return brews.filter((b) => !b.drinkerNickname?.trim());
    }
    return brews.filter((b) => b.drinkerNickname?.trim() === drinkerFilter);
  }, [brews, drinkerFilter]);

  const selectedBrew = useMemo(
    () =>
      filteredBrews.find((b) => b.id === selectedId) ??
      filteredBrews[0] ??
      null,
    [filteredBrews, selectedId]
  );

  

  const [draftNotes, setDraftNotes] = useState<string>(
    selectedBrew?.notes ?? ''
  );
  const [draftNextChanges, setDraftNextChanges] = useState<string>(
    selectedBrew?.nextTimeChanges ?? ''
  );
  const debounceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setDraftNotes(selectedBrew?.notes ?? '');
    setDraftNextChanges(selectedBrew?.nextTimeChanges ?? '');
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [selectedBrew?.id]);

  const scheduleTextSave = (
    brew: BrewRecord,
    nextNotes: string,
    nextChanges: string
  ) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      void onUpdateBrew({
        ...brew,
        notes: nextNotes,
        nextTimeChanges: nextChanges,
      });
    }, 350);
  };

  const chartRecipe = useMemo(() => {
    if (!selectedBrew) return null;
    const base =
      recipes.find((r) => r.id === selectedBrew.recipeId) ?? recipes[0];
    if (!base) return null;

    const isIced = selectedBrew.brewStyle === 'iced';
    const iceG = selectedBrew.iceG ?? 0;
    const totalTarget = selectedBrew.targetWaterG + iceG;
    const icePercent =
      isIced && totalTarget > 0
        ? Math.round((iceG / totalTarget) * 100)
        : 40;

    return scaleRecipe(base, selectedBrew.actualDoseG, {
      scalePourDurations: false,
      brewStyle: isIced ? 'iced' : 'hot',
      icePercent,
    });
  }, [selectedBrew, recipes]);

  if (brews.length === 0) {
    return (
      <div className="panel empty-state">
        <h3>No brews recorded yet</h3>
        <p>
          Complete a brew in <strong>Brew Studio</strong> (live webcam or Mock
          Scale) and click <strong>Finish Brew</strong> to log your weight curve
          and tasting notes.
        </p>
      </div>
    );
  }

  const totalBeverageWater = selectedBrew
    ? selectedBrew.actualWaterG +
      (selectedBrew.brewStyle === 'iced' ? (selectedBrew.iceG ?? 0) : 0)
    : 0;

  return (
    <div className="history-layout">
      <aside className="panel history-list">
        <div className="panel-header" style={{ gap: '8px', flexWrap: 'wrap' }}>
          <span className="panel-title">Brew Logs ({filteredBrews.length})</span>
          {availableDrinkers.length > 0 && (
            <select
              value={drinkerFilter}
              aria-label="Filter by Drinker"
              onChange={(e) => setDrinkerFilter(e.target.value)}
              style={{ maxWidth: '150px', fontSize: '0.8rem', padding: '4px 8px' }}
            >
              <option value="all">All Drinkers ({brews.length})</option>
              {availableDrinkers.map((nick) => (
                <option key={nick} value={nick}>
                  {nick}
                </option>
              ))}
              <option value="__unassigned__">Unassigned</option>
            </select>
          )}
        </div>
        <div className="brew-items">
          {filteredBrews.map((b) => (
            <button
              key={b.id}
              type="button"
              className={`brew-item ${
                selectedBrew?.id === b.id ? 'active' : ''
              }`}
              onClick={() => setSelectedId(b.id)}
            >
              <div className="brew-item-top">
                <strong>{b.recipeName}</strong>
                <span className="stars-mini">{'★'.repeat(b.rating)}</span>
              </div>
              <div className="brew-item-meta">
                <span>
                  {b.actualDoseG}g → {b.actualWaterG.toFixed(0)}g
                  {b.brewStyle === 'iced' && b.iceG ? ` (+${b.iceG}g ice)` : ''}
                </span>
                {b.drinkerNickname && (
                  <span className="badge-soft">{b.drinkerNickname}</span>
                )}
                <span>{formatSeconds(b.durationSec)}</span>
                <span>{new Date(b.startedAt).toLocaleDateString()}</span>
              </div>
            </button>
          ))}
        </div>
      </aside>

      {selectedBrew && (
        <section className="panel history-detail">
          <div className="detail-header">
            <div>
              <h2>{selectedBrew.recipeName}</h2>
              <p className="micro-hint">
                {new Date(selectedBrew.startedAt).toLocaleString()} ·{' '}
                {selectedBrew.brewer === 'hario-switch' ? 'Hario Switch' : 'V60'}
                {selectedBrew.beanName ? ` · Bean: ${selectedBrew.beanName}` : ''}
                {selectedBrew.brewStyle === 'iced'
                  ? ` · Iced Flash (${selectedBrew.iceG ?? 0}g ice)`
                  : ''}{' '}
                {selectedBrew.drinkerNickname
                  ? ` · Drinker: ${selectedBrew.drinkerNickname}`
                  : ''}
                {selectedBrew.profileName
                  ? ` · Profile: ${selectedBrew.profileName}`
                  : ''}
                {typeof selectedBrew.bedHitTimeSec === 'number'
                  ? ` · Bed Hit ${formatSeconds(selectedBrew.bedHitTimeSec)}`
                  : ''}{' '}
                · {selectedBrew.actualDoseG}g beans →{' '}
                {selectedBrew.actualWaterG.toFixed(1)}g hot water (
                {formatRatio(selectedBrew.actualDoseG, totalBeverageWater)})
                · Drawdown {formatSeconds(selectedBrew.durationSec)} ·{' '}
                {selectedBrew.grinderType === 'baratza-encore' &&
                typeof selectedBrew.encoreSetting === 'number'
                  ? `Encore ${selectedBrew.encoreSetting}`
                  : typeof selectedBrew.c40Clicks === 'number'
                    ? `C40 ${selectedBrew.c40Clicks} clicks`
                    : `Grind: ${selectedBrew.grindNote || 'Not set'}`}
              </p>
            </div>
            <div className="detail-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  downloadTextFile(
                    `${selectedBrew.id}.csv`,
                    brewToCsv(selectedBrew),
                    'text/csv'
                  )
                }
              >
                <Download size={14} /> CSV
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  downloadTextFile(
                    `${selectedBrew.id}.json`,
                    JSON.stringify(selectedBrew, null, 2),
                    'application/json'
                  )
                }
              >
                <FileJson size={14} /> JSON
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void onDeleteBrew(selectedBrew.id)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          {chartRecipe && (
            <PourChart
              recipe={chartRecipe}
              samples={selectedBrew.samples}
              currentTimeSec={selectedBrew.durationSec}
              height={260}
            />
          )}

          {selectedBrew.sensory && (
            <div className="sensory-summary-strip">
              <span className="micro-label">Sensory Scores</span>
              <div className="sensory-chip-list">
                <span>Acidity {selectedBrew.sensory.acidity}/5</span>
                <span>Sweetness {selectedBrew.sensory.sweetness}/5</span>
                <span>Bitterness {selectedBrew.sensory.bitterness}/5</span>
                <span>Body {selectedBrew.sensory.body}/5</span>
                <span>Clarity {selectedBrew.sensory.clarity}/5</span>
              </div>
            </div>
          )}

          {selectedBrew.sensoryTune && (
            <div className="history-review-box">
              <div className="review-panel-top">
                <strong>AI Next-Brew Tune</strong>
                <span className="badge-soft">
                  {selectedBrew.sensoryTune.source === 'gemini'
                    ? 'Stateless Tune (Gemini)'
                    : 'Deterministic Barista Tune'}
                </span>
              </div>
              <p className="review-summary">{selectedBrew.sensoryTune.diagnosis}</p>
              <div className="micro-hint">
                {selectedBrew.sensoryTune.grindLockedReason} · Levers:{' '}
                {selectedBrew.sensoryTune.leversChanged.join(', ') || 'No change'}
              </div>
            </div>
          )}

          {selectedBrew.llmReview && (
            <div className="history-review-box">
              <div className="review-panel-top">
                <strong>LLM Pour Review</strong>
                <span className="badge-soft">
                  {selectedBrew.llmReview.source === 'gemini'
                    ? 'Gemini 2.5 Flash'
                    : 'Local Barista Engine'}
                </span>
              </div>
              <p className="review-summary">{selectedBrew.llmReview.summary}</p>
              {selectedBrew.llmReview.watchouts.length > 0 && (
                <ul className="history-bullets">
                  {selectedBrew.llmReview.watchouts.map((w, i) => (
                    <li key={`hw-${i}`}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="tasting-editor">
            <div className="form-group">
              <label>Rating</label>
              <div className="star-row">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`star-btn ${selectedBrew.rating >= n ? 'on' : ''}`}
                    onClick={() =>
                      void onUpdateBrew({ ...selectedBrew, rating: n })
                    }
                  >
                    ★
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <label>Taste Tag</label>
              <select
                value={selectedBrew.tasteTag}
                onChange={(e) =>
                  void onUpdateBrew({
                    ...selectedBrew,
                    tasteTag: e.target.value as TasteTag,
                  })
                }
              >
                <option value="balanced">Balanced / Sweet</option>
                <option value="sour">Sour / Under-extracted</option>
                <option value="bitter">Bitter / Over-extracted</option>
                <option value="weak">Weak / Tea-like</option>
                <option value="strong">Strong / Heavy</option>
              </select>
            </div>

            <div className="form-group">
              <label>Pour Feel</label>
              <select
                value={selectedBrew.pourFeel ?? ''}
                onChange={(e) =>
                  void onUpdateBrew({
                    ...selectedBrew,
                    pourFeel: e.target.value as PourFeelTag,
                  })
                }
              >
                <option value="">Not set</option>
                <option value="smooth">Smooth pour & flat bed</option>
                <option value="fast_drawdown">Too fast / watery</option>
                <option value="slow_drawdown">Slow / stalled drawdown</option>
                <option value="channeling">Channeling / splashing</option>
                <option value="uneven_bed">Uneven coffee bed</option>
              </select>
            </div>

            <div className="form-group notes-col">
              <label>Tasting Notes</label>
              <textarea
                rows={2}
                value={draftNotes}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftNotes(val);
                  scheduleTextSave(selectedBrew, val, draftNextChanges);
                }}
              />
            </div>

            <div className="form-group notes-col">
              <label>Changes for Next Time</label>
              <textarea
                rows={2}
                value={draftNextChanges}
                placeholder="Adjustments to try on the next brew..."
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftNextChanges(val);
                  scheduleTextSave(selectedBrew, draftNotes, val);
                }}
              />
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
