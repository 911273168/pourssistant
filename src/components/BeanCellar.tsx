import React, { useMemo, useState } from 'react';
import {
  Calendar,
  ExternalLink,
  PackagePlus,
  Play,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { calculateDaysOffRoast } from '../engine/scaling';
import { researchCoffeeBag } from '../services/brewAiClient';
import {
  BeanProcess,
  BeanRoastLevel,
  BrewRecord,
  CoffeeBean,
} from '../types/coffee';

interface BeanCellarProps {
  beans: CoffeeBean[];
  brews?: BrewRecord[];
  onSaveBean: (bean: CoffeeBean) => Promise<void>;
  onDeleteBean: (id: string) => Promise<void>;
  onBrewBean: (beanId: string) => void;
}

function makeBeanUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `bean-${crypto.randomUUID()}`;
  }
  return `bean-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyBean(): CoffeeBean {
  const now = Date.now();
  return {
    id: makeBeanUuid(),
    name: '',
    roaster: '',
    origin: '',
    varietal: '',
    process: 'Washed',
    roastLevel: 'Light',
    roastDate: new Date().toISOString().slice(0, 10),
    tastingNotes: '',
    initialG: 250,
    remainingG: 250,
    createdAt: now,
    updatedAt: now,
  };
}

export const BeanCellar: React.FC<BeanCellarProps> = ({
  beans,
  brews = [],
  onSaveBean,
  onDeleteBean,
  onBrewBean,
}) => {
  const [editing, setEditing] = useState<CoffeeBean | null>(null);
  const [filterInStock, setFilterInStock] = useState<boolean>(true);
  const [restockById, setRestockById] = useState<Record<string, string>>({});
  const [researchOnSave, setResearchOnSave] = useState<boolean>(true);
  const [researchingId, setResearchingId] = useState<string | null>(null);
  const [researchError, setResearchError] = useState<string>('');

  const restockSuggestions = useMemo(() => {
    const brewStatsByBean = new Map<
      string,
      { count: number; avgRating: number }
    >();
    for (const b of brews) {
      if (!b.beanId) continue;
      const cur = brewStatsByBean.get(b.beanId) ?? { count: 0, avgRating: 0 };
      const total = cur.avgRating * cur.count + b.rating;
      brewStatsByBean.set(b.beanId, {
        count: cur.count + 1,
        avgRating: total / (cur.count + 1),
      });
    }

    return beans
      .filter((b) => b.remainingG <= 25)
      .map((bean) => {
        const stats = brewStatsByBean.get(bean.id);
        const daysLeftEstimate =
          bean.remainingG <= 0 ? 'Empty' : `${bean.remainingG.toFixed(1)}g left`;
        const score =
          (bean.remainingG === 0 ? 2 : 1) +
          (stats && stats.avgRating >= 4 ? stats.avgRating : 3);
        const reason =
          stats && stats.count > 0
            ? `${stats.avgRating.toFixed(1)}★ across ${stats.count} brew${
                stats.count > 1 ? 's' : ''
              } · ${daysLeftEstimate}`
            : `${daysLeftEstimate} · ${bean.process} ${bean.origin || ''}`.trim();
        return { bean, reason, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  }, [beans, brews]);

  const handleResearchBag = async (bean: CoffeeBean) => {
    setResearchingId(bean.id);
    setResearchError('');
    try {
      const ctx = await researchCoffeeBag(bean);
      const updated: CoffeeBean = {
        ...bean,
        lookupContext: ctx,
        updatedAt: Date.now(),
      };
      await onSaveBean(updated);
      if (editing?.id === bean.id) {
        setEditing(updated);
      }
    } catch (err) {
      setResearchError(
        err instanceof Error ? err.message : 'Bag research lookup failed.'
      );
    } finally {
      setResearchingId(null);
    }
  };

  const visibleBeans = filterInStock
    ? beans.filter((b) => b.remainingG > 0)
    : beans;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;
    const isNew = !beans.some((b) => b.id === editing.id);
    const saved: CoffeeBean = {
      ...editing,
      name: editing.name.trim(),
      varietal: editing.varietal?.trim() || undefined,
      roastDate: editing.roastDate?.trim() || undefined,
      initialG: Math.max(editing.remainingG, editing.initialG),
      remainingG: Number(Math.max(0, editing.remainingG).toFixed(1)),
      updatedAt: Date.now(),
    };
    await onSaveBean(saved);
    setEditing(null);
    if (isNew && researchOnSave && !saved.lookupContext) {
      void handleResearchBag(saved);
    }
  };

  return (
    <div className="recipes-layout">
      <div className="recipes-toolbar panel">
        <div className="segmented-tabs">
          <button
            type="button"
            className={filterInStock ? 'active' : ''}
            onClick={() => setFilterInStock(true)}
          >
            In Stock ({beans.filter((b) => b.remainingG > 0).length})
          </button>
          <button
            type="button"
            className={!filterInStock ? 'active' : ''}
            onClick={() => setFilterInStock(false)}
          >
            All Bags ({beans.length})
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setEditing(createEmptyBean())}
        >
          <Plus size={16} /> Add Coffee Bean
        </button>
      </div>

      {editing ? (
        <form className="panel recipe-editor" onSubmit={(e) => void handleSubmit(e)}>
          <div className="panel-header">
            <span className="panel-title">
              {beans.some((b) => b.id === editing.id)
                ? 'Edit Coffee Bean'
                : 'Add New Coffee Bean'}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEditing(null)}
            >
              Cancel
            </button>
          </div>

          <div className="editor-grid">
            <div className="form-group">
              <label>Coffee Name</label>
              <input
                type="text"
                required
                placeholder="e.g. Ethiopia Guji Uraga"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Roaster</label>
              <input
                type="text"
                placeholder="e.g. Tim Wendelboe"
                value={editing.roaster}
                onChange={(e) =>
                  setEditing({ ...editing, roaster: e.target.value })
                }
              />
            </div>
            <div className="form-group">
              <label>Origin / Region</label>
              <input
                type="text"
                placeholder="e.g. Ethiopia, Colombia"
                value={editing.origin}
                onChange={(e) =>
                  setEditing({ ...editing, origin: e.target.value })
                }
              />
            </div>
            <div className="form-group">
              <label>Varietal</label>
              <input
                type="text"
                placeholder="e.g. Pink Bourbon, Gesha, Heirloom"
                value={editing.varietal ?? ''}
                onChange={(e) =>
                  setEditing({ ...editing, varietal: e.target.value })
                }
              />
            </div>
            <div className="form-group">
              <label>Roast Date</label>
              <input
                type="date"
                value={editing.roastDate ?? ''}
                onChange={(e) =>
                  setEditing({ ...editing, roastDate: e.target.value })
                }
              />
            </div>
            <div className="form-group">
              <label>Process</label>
              <select
                value={editing.process}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    process: e.target.value as BeanProcess,
                  })
                }
              >
                <option value="Washed">Washed</option>
                <option value="Natural">Natural</option>
                <option value="Honey">Honey</option>
                <option value="Anaerobic">Anaerobic</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div className="form-group">
              <label>Roast Level</label>
              <select
                value={editing.roastLevel}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    roastLevel: e.target.value as BeanRoastLevel,
                  })
                }
              >
                <option value="Light">Light</option>
                <option value="Medium-Light">Medium-Light</option>
                <option value="Medium">Medium</option>
                <option value="Medium-Dark">Medium-Dark</option>
              </select>
            </div>
            <div className="form-group">
              <label>Remaining Mass (g)</label>
              <input
                type="number"
                min="0"
                max="2000"
                step="0.1"
                required
                value={editing.remainingG}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    remainingG: Number(e.target.value),
                  })
                }
              />
            </div>
            <div className="form-group">
              <label>Bag Size (g)</label>
              <input
                type="number"
                min="1"
                max="2000"
                step="1"
                required
                value={editing.initialG}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    initialG: Number(e.target.value),
                  })
                }
              />
            </div>
            <div className="form-group">
              <label>Tasting Notes</label>
              <input
                type="text"
                placeholder="e.g. Jasmine, peach, bergamot"
                value={editing.tastingNotes}
                onChange={(e) =>
                  setEditing({ ...editing, tastingNotes: e.target.value })
                }
              />
            </div>
          </div>

          <div className="modal-actions">
            {!beans.some((b) => b.id === editing.id) && (
              <label className="checkbox-inline" style={{ marginRight: 'auto' }}>
                <input
                  type="checkbox"
                  checked={researchOnSave}
                  onChange={(e) => setResearchOnSave(e.target.checked)}
                />
                <span>One-time web lookup for roaster guide &amp; resting window on save</span>
              </label>
            )}
            <button type="submit" className="btn btn-primary">
              <Save size={15} /> Save Bean
            </button>
          </div>
        </form>
      ) : (
        <>
          {researchError && (
            <div className="save-toast error-toast">
              <span>{researchError}</span>
            </div>
          )}

          {restockSuggestions.length > 0 && (
            <div className="panel smart-restock-banner">
              <div className="panel-header" style={{ marginBottom: 8 }}>
                <span className="panel-title">
                  <Sparkles size={15} /> Smart Restock Suggestions
                </span>
                <span className="micro-hint">
                  Final micro-doses (&le;25g) &amp; finished favorites ready to reorder or restock
                </span>
              </div>
              <div className="restock-suggestion-chips">
                {restockSuggestions.map(({ bean, reason }) => (
                  <div key={`rs-${bean.id}`} className="restock-chip-card">
                    <div>
                      <strong>{bean.name}</strong>
                      <div className="micro-hint">{reason}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        void onSaveBean({
                          ...bean,
                          remainingG: Number((bean.remainingG + 250).toFixed(1)),
                          initialG: Math.max(bean.initialG, bean.remainingG + 250),
                          updatedAt: Date.now(),
                        })
                      }
                    >
                      <PackagePlus size={13} /> +250g Bag
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {visibleBeans.length === 0 ? (
            <div className="panel empty-state">
              <h3>No beans in stock</h3>
              <p>Add a coffee bag or restock an empty bag to track usage automatically.</p>
            </div>
          ) : (
            <div className="recipes-grid">
              {visibleBeans.map((bean) => {
                const pct =
                  bean.initialG > 0
                    ? Math.min(100, Math.round((bean.remainingG / bean.initialG) * 100))
                    : 0;
                const isLow = bean.remainingG > 0 && bean.remainingG <= 25;
                const daysOffRoast = calculateDaysOffRoast(bean.roastDate);
                const isResearching = researchingId === bean.id;
                return (
                  <article key={bean.id} className="panel recipe-card">
                    <div className="recipe-card-top">
                      <span className="brewer-tag v60">{bean.process}</span>
                      <span className="badge-soft">{bean.roastLevel}</span>
                      {daysOffRoast !== null && (
                        <span className="badge-soft rest-badge" title={`Roasted ${bean.roastDate}`}>
                          <Calendar size={11} /> {daysOffRoast}d off roast
                        </span>
                      )}
                    </div>
                    <h3>{bean.name}</h3>
                    <div className="micro-hint">
                      {[bean.origin, bean.varietal, bean.roaster]
                        .filter(Boolean)
                        .join(' · ') || 'Single origin'}
                    </div>
                    <p className="recipe-desc">
                      {bean.tastingNotes || 'No tasting notes added.'}
                    </p>

                    <div className="bean-stock-box">
                      <div className="label-action-row">
                        <span className="micro-label">Remaining Mass</span>
                        <strong className={isLow ? 'low-stock-text' : ''}>
                          {bean.remainingG.toFixed(1)}g / {bean.initialG}g
                        </strong>
                      </div>
                      <div className="stock-bar">
                        <div
                          className={`stock-fill ${isLow ? 'low' : ''}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      {isLow && (
                        <span className="micro-hint low-stock-text">
                          Final micro-dose ({bean.remainingG.toFixed(1)}g) — scale or split brew in Studio!
                        </span>
                      )}
                    </div>

                    {bean.lookupContext && (
                      <div className="bean-lookup-box">
                        <div className="label-action-row">
                          <span className="micro-label">Saved Bag Research</span>
                          <span className="micro-hint">
                            Rest: {bean.lookupContext.restingWindowDays} · {bean.lookupContext.altitude}
                          </span>
                        </div>
                        <p className="micro-hint">{bean.lookupContext.roasterGuide}</p>
                        {bean.lookupContext.communityNotes && (
                          <p className="micro-hint">{bean.lookupContext.communityNotes}</p>
                        )}
                        {bean.lookupContext.sources.length > 0 && (
                          <div className="lookup-sources">
                            {bean.lookupContext.sources.slice(0, 3).map((src, i) => (
                              <a
                                key={`${bean.id}-src-${i}`}
                                href={src.uri}
                                target="_blank"
                                rel="noreferrer"
                                className="lookup-source-link"
                              >
                                <ExternalLink size={10} /> {src.title}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="recipe-card-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={bean.remainingG <= 0}
                        onClick={() => onBrewBean(bean.id)}
                      >
                        <Play size={14} /> Brew
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={isResearching}
                        onClick={() => void handleResearchBag(bean)}
                        title="Run one-time bag lookup for roaster brew guide & resting window"
                      >
                        <Search size={13} />{' '}
                        {isResearching
                          ? 'Researching...'
                          : bean.lookupContext
                            ? 'Refresh Research'
                            : 'Research Bag'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setEditing(bean)}
                      >
                        Edit
                      </button>
                      <div className="restock-inline">
                        <input
                          type="number"
                          min="1"
                          max="5000"
                          step="1"
                          placeholder="Restock g"
                          value={restockById[bean.id] ?? ''}
                          onChange={(e) =>
                            setRestockById((prev) => ({
                              ...prev,
                              [bean.id]: e.target.value,
                            }))
                          }
                          aria-label={`Restock amount in grams for ${bean.name}`}
                        />
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Add entered grams to remaining bag mass"
                          onClick={() => {
                            const addG = Number.parseFloat(restockById[bean.id] ?? '');
                            if (!Number.isFinite(addG) || addG <= 0) return;
                            const nextRemaining = Number(
                              (bean.remainingG + addG).toFixed(1)
                            );
                            setRestockById((prev) => ({ ...prev, [bean.id]: '' }));
                            void onSaveBean({
                              ...bean,
                              remainingG: nextRemaining,
                              initialG: Math.max(bean.initialG, nextRemaining),
                              updatedAt: Date.now(),
                            });
                          }}
                        >
                          <PackagePlus size={14} /> Add
                        </button>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void onDeleteBean(bean.id)}
                        title="Delete bean"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
