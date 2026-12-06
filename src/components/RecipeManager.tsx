import React, { useMemo, useState } from 'react';
import { Copy, Play, Plus, Save, Search, Star, Trash2 } from 'lucide-react';
import { formatSeconds } from '../engine/pacing';
import { formatRatio } from '../engine/scaling';
import {
  BrewerType,
  PhaseType,
  Recipe,
  RecipeStep,
  SwitchState,
} from '../types/coffee';

interface RecipeManagerProps {
  recipes: Recipe[];
  onSaveRecipe: (recipe: Recipe) => Promise<void>;
  onDeleteRecipe: (id: string) => Promise<void>;
  onUseRecipe: (id: string) => void;
}

type RatioFilter = 'all' | 'tight' | 'balanced' | 'long';

function createBlankRecipe(): Recipe {
  const now = Date.now();
  return {
    id: `recipe-${now}`,
    name: 'Custom Filter Recipe',
    brewer: 'v60',
    doseG: 15,
    waterG: 250,
    tempC: 94,
    c40Clicks: 22,
    encoreSetting: 15,
    grindNote: 'Medium-fine (C40 22 / Encore 15)',
    description: '',
    isPreset: false,
    isFavorite: false,
    createdAt: now,
    updatedAt: now,
    steps: [
      {
        id: `s-${now}-1`,
        label: 'Bloom',
        type: 'pour',
        startSec: 0,
        endSec: 45,
        targetWeightG: 45,
        tempC: 94,
        switchState: 'open',
      },
      {
        id: `s-${now}-2`,
        label: 'Main Pour',
        type: 'pour',
        startSec: 45,
        endSec: 120,
        targetWeightG: 250,
        tempC: 94,
        switchState: 'open',
      },
      {
        id: `s-${now}-3`,
        label: 'Drawdown',
        type: 'drawdown',
        startSec: 120,
        endSec: 165,
        targetWeightG: 250,
        tempC: 94,
        switchState: 'open',
      },
    ],
  };
}

export const RecipeManager: React.FC<RecipeManagerProps> = ({
  recipes,
  onSaveRecipe,
  onDeleteRecipe,
  onUseRecipe,
}) => {
  const [filterBrewer, setFilterBrewer] = useState<'all' | BrewerType>('all');
  const [favoritesOnly, setFavoritesOnly] = useState<boolean>(false);
  const [ratioFilter, setRatioFilter] = useState<RatioFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [editing, setEditing] = useState<Recipe | null>(null);
  const [editingIsExistingCustom, setEditingIsExistingCustom] =
    useState<boolean>(false);

  const visibleRecipes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recipes
      .filter((r) => filterBrewer === 'all' || r.brewer === filterBrewer)
      .filter((r) => !favoritesOnly || Boolean(r.isFavorite))
      .filter((r) => {
        if (ratioFilter === 'all') return true;
        const ratio = r.waterG / Math.max(1, r.doseG);
        if (ratioFilter === 'tight') return ratio < 15.5;
        if (ratioFilter === 'balanced') return ratio >= 15.5 && ratio <= 16.5;
        return ratio > 16.5;
      })
      .filter((r) => {
        if (!q) return true;
        const hay =
          `${r.name} ${r.description} ${r.grindNote}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)));
  }, [recipes, filterBrewer, favoritesOnly, ratioFilter, searchQuery]);

  const handleCustomize = (recipe: Recipe) => {
    const now = Date.now();
    if (recipe.isPreset) {
      setEditingIsExistingCustom(false);
      setEditing({
        ...recipe,
        id: `recipe-${now}`,
        name: `${recipe.name} (Copy)`,
        isPreset: false,
        isFavorite: false,
        createdAt: now,
        updatedAt: now,
        steps: recipe.steps.map((s, idx) => ({ ...s, id: `s-${now}-${idx}` })),
      });
    } else {
      setEditingIsExistingCustom(true);
      setEditing({
        ...recipe,
        steps: recipe.steps.map((s) => ({ ...s })),
      });
    }
  };

  const handleAddStep = () => {
    if (!editing) return;
    const last = editing.steps[editing.steps.length - 1];
    const startSec = last ? last.endSec : 0;
    const newStep: RecipeStep = {
      id: `step-${Date.now()}`,
      label: 'Pour',
      type: 'pour',
      startSec,
      endSec: startSec + 30,
      targetWeightG: last ? last.targetWeightG : editing.waterG,
      tempC: last?.tempC ?? editing.tempC,
      switchState: 'open',
    };
    setEditing({ ...editing, steps: [...editing.steps, newStep] });
  };

  const updateStep = (index: number, patch: Partial<RecipeStep>) => {
    if (!editing) return;
    const nextSteps = editing.steps.map((s, idx) =>
      idx === index ? { ...s, ...patch } : s
    );
    setEditing({ ...editing, steps: nextSteps });
  };

  const removeStep = (index: number) => {
    if (!editing || editing.steps.length <= 1) return;
    setEditing({
      ...editing,
      steps: editing.steps.filter((_, idx) => idx !== index),
    });
  };

  const buildCleanedRecipe = (source: Recipe, saveAsNew: boolean): Recipe => {
    const now = Date.now();
    const sortedSteps = [...source.steps].sort((a, b) => a.startSec - b.startSec);
    const finalWater =
      sortedSteps[sortedSteps.length - 1]?.targetWeightG ?? source.waterG;
    const baseName = source.name.trim() || 'Custom Filter Recipe';
    return {
      ...source,
      id: saveAsNew ? `recipe-${now}` : source.id,
      name:
        saveAsNew && editingIsExistingCustom && !baseName.endsWith('(Copy)')
          ? `${baseName} (Copy)`
          : baseName,
      isPreset: false,
      waterG: finalWater,
      steps: sortedSteps.map((s, idx) =>
        saveAsNew ? { ...s, id: `s-${now}-${idx}` } : s
      ),
      createdAt: saveAsNew ? now : source.createdAt,
      updatedAt: now,
    };
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    await onSaveRecipe(buildCleanedRecipe(editing, false));
    setEditing(null);
  };

  const handleSaveAsNew = async () => {
    if (!editing) return;
    await onSaveRecipe(buildCleanedRecipe(editing, true));
    setEditing(null);
  };

  const editorFinalWater = editing
    ? editing.steps[editing.steps.length - 1]?.targetWeightG ?? editing.waterG
    : 0;

  return (
    <div className="recipes-layout">
      <div className="recipes-toolbar panel">
        <div className="recipes-filters-group">
          <div className="segmented-tabs">
            <button
              type="button"
              className={filterBrewer === 'all' ? 'active' : ''}
              onClick={() => setFilterBrewer('all')}
            >
              All ({recipes.length})
            </button>
            <button
              type="button"
              className={filterBrewer === 'v60' ? 'active' : ''}
              onClick={() => setFilterBrewer('v60')}
            >
              V60
            </button>
            <button
              type="button"
              className={filterBrewer === 'hario-switch' ? 'active' : ''}
              onClick={() => setFilterBrewer('hario-switch')}
            >
              Hario Switch
            </button>
          </div>

          <button
            type="button"
            className={`btn btn-sm ${favoritesOnly ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setFavoritesOnly((f) => !f)}
          >
            <Star size={14} fill={favoritesOnly ? 'currentColor' : 'none'} /> Favorites (
            {recipes.filter((r) => r.isFavorite).length})
          </button>

          <select
            className="compact-select"
            value={ratioFilter}
            onChange={(e) => setRatioFilter(e.target.value as RatioFilter)}
            aria-label="Filter by bean to water ratio"
          >
            <option value="all">All Ratios</option>
            <option value="tight">Tight (&lt; 1:15.5)</option>
            <option value="balanced">Balanced (1:15.5–16.5)</option>
            <option value="long">Long (&gt; 1:16.5)</option>
          </select>

          <div className="search-input-wrap">
            <Search size={14} />
            <input
              type="text"
              value={searchQuery}
              placeholder="Search recipes..."
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setEditingIsExistingCustom(false);
            setEditing(createBlankRecipe());
          }}
        >
          <Plus size={16} /> New Recipe
        </button>
      </div>

      {editing ? (
        <form className="panel recipe-editor" onSubmit={(e) => void handleSave(e)}>
          <div className="panel-header">
            <span className="panel-title">
              {editingIsExistingCustom ? 'Edit Recipe' : 'Customize / Create Recipe'}
              <span className="badge-soft">
                Bean:Water {formatRatio(editing.doseG, editorFinalWater)} ({editing.doseG}g : {editorFinalWater}g)
              </span>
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
              <label>Recipe Name</label>
              <input
                type="text"
                required
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Brewer</label>
              <select
                value={editing.brewer}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    brewer: e.target.value as BrewerType,
                  })
                }
              >
                <option value="v60">Hario V60</option>
                <option value="hario-switch">Hario Switch</option>
              </select>
            </div>
            <div className="form-group">
              <label>Base Bean Dose (g)</label>
              <input
                type="number"
                min="5"
                max="100"
                step="0.5"
                required
                value={editing.doseG}
                onChange={(e) =>
                  setEditing({ ...editing, doseG: Number(e.target.value) })
                }
              />
            </div>
            <div className="form-group">
              <label>Water Temp (°C)</label>
              <input
                type="number"
                min="75"
                max="100"
                required
                value={editing.tempC}
                onChange={(e) =>
                  setEditing({ ...editing, tempC: Number(e.target.value) })
                }
              />
            </div>
            <div className="form-group">
              <label>Comandante C40 (Clicks)</label>
              <input
                type="number"
                min="8"
                max="45"
                value={editing.c40Clicks ?? ''}
                placeholder="e.g. 20"
                onChange={(e) => {
                  const val = e.target.value;
                  setEditing({
                    ...editing,
                    c40Clicks: val === '' ? undefined : Number(val),
                  });
                }}
              />
            </div>
            <div className="form-group">
              <label>Baratza Encore (1–40)</label>
              <input
                type="number"
                min="1"
                max="40"
                value={editing.encoreSetting ?? ''}
                placeholder="e.g. 14"
                onChange={(e) => {
                  const val = e.target.value;
                  setEditing({
                    ...editing,
                    encoreSetting: val === '' ? undefined : Number(val),
                  });
                }}
              />
            </div>
            <div className="form-group">
              <label>Grind Note</label>
              <input
                type="text"
                placeholder="e.g. Medium-fine (C40 ~20 / Encore ~14)"
                value={editing.grindNote}
                onChange={(e) =>
                  setEditing({ ...editing, grindNote: e.target.value })
                }
              />
            </div>
            <div className="form-group">
              <label>Description</label>
              <input
                type="text"
                value={editing.description}
                onChange={(e) =>
                  setEditing({ ...editing, description: e.target.value })
                }
              />
            </div>
          </div>

          <div className="steps-editor-header">
            <h4>Recipe Steps</h4>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleAddStep}
            >
              <Plus size={14} /> Add Step
            </button>
          </div>

          <div className="steps-editor-list">
            {editing.steps.map((step, idx) => (
              <div key={step.id} className="step-edit-row">
                <input
                  type="text"
                  value={step.label}
                  onChange={(e) => updateStep(idx, { label: e.target.value })}
                  placeholder="Step label"
                />
                <select
                  value={step.type}
                  onChange={(e) =>
                    updateStep(idx, { type: e.target.value as PhaseType })
                  }
                >
                  <option value="pour">Pour</option>
                  <option value="steep">Steep / Pause</option>
                  <option value="drawdown">Drawdown</option>
                </select>
                {editing.brewer === 'hario-switch' && (
                  <label className="mini-num">
                    Switch Valve
                    <select
                      value={step.switchState}
                      onChange={(e) =>
                        updateStep(idx, {
                          switchState: e.target.value as SwitchState,
                        })
                      }
                    >
                      <option value="open">OPEN</option>
                      <option value="closed">CLOSED</option>
                    </select>
                  </label>
                )}
                <label className="mini-num">
                  Start (s)
                  <input
                    type="number"
                    min="0"
                    value={step.startSec}
                    onChange={(e) =>
                      updateStep(idx, { startSec: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="mini-num">
                  End (s)
                  <input
                    type="number"
                    min="1"
                    value={step.endSec}
                    onChange={(e) =>
                      updateStep(idx, { endSec: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="mini-num">
                  Target (g)
                  <input
                    type="number"
                    min="0"
                    value={step.targetWeightG}
                    onChange={(e) =>
                      updateStep(idx, { targetWeightG: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="mini-num">
                  Temp (°C)
                  <input
                    type="number"
                    min="50"
                    max="100"
                    placeholder={String(editing.tempC)}
                    value={step.tempC ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateStep(idx, {
                        tempC: val === '' ? undefined : Number(val),
                      });
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => removeStep(idx)}
                  title="Remove step"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleSaveAsNew()}
            >
              <Copy size={15} /> Save As New Recipe
            </button>
            <button type="submit" className="btn btn-primary">
              <Save size={15} /> Save Recipe
            </button>
          </div>
        </form>
      ) : visibleRecipes.length === 0 ? (
        <div className="panel empty-state">
          <h3>No matching recipes</h3>
          <p>Try clearing your search, ratio, or Favorites filter.</p>
        </div>
      ) : (
        <div className="recipes-grid">
          {visibleRecipes.map((recipe) => {
            const totalDuration =
              recipe.steps[recipe.steps.length - 1]?.endSec ?? 0;
            const ratioText = formatRatio(recipe.doseG, recipe.waterG);
            return (
              <article key={recipe.id} className="panel recipe-card">
                <div className="recipe-card-top">
                  <div className="recipe-card-badges">
                    <span className={`brewer-tag ${recipe.brewer}`}>
                      {recipe.brewer === 'hario-switch' ? 'Hario Switch' : 'V60'}
                    </span>
                    <span className="ratio-pill">Ratio {ratioText}</span>
                    {recipe.isPreset && <span className="badge-soft">Preset</span>}
                  </div>
                  <button
                    type="button"
                    className={`fav-icon-btn ${recipe.isFavorite ? 'on' : ''}`}
                    title={
                      recipe.isFavorite
                        ? 'Remove from favorites'
                        : 'Add to favorites'
                    }
                    onClick={() =>
                      void onSaveRecipe({
                        ...recipe,
                        isFavorite: !recipe.isFavorite,
                        updatedAt: Date.now(),
                      })
                    }
                  >
                    <Star
                      size={17}
                      fill={recipe.isFavorite ? 'currentColor' : 'none'}
                    />
                  </button>
                </div>
                <h3>{recipe.name}</h3>
                <p className="recipe-desc">{recipe.description}</p>
                <div className="recipe-grind-line">
                  C40:{' '}
                  <strong>
                    {typeof recipe.c40Clicks === 'number'
                      ? `${recipe.c40Clicks} clicks`
                      : '—'}
                  </strong>{' '}
                  · Encore:{' '}
                  <strong>
                    {typeof recipe.encoreSetting === 'number'
                      ? recipe.encoreSetting
                      : '—'}
                  </strong>
                </div>
                <div className="recipe-metrics">
                  <span>
                    {recipe.doseG}g : {recipe.waterG}g ({ratioText})
                  </span>
                  <span>{recipe.tempC}°C</span>
                  <span>{formatSeconds(totalDuration)}</span>
                </div>
                <div className="recipe-card-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onUseRecipe(recipe.id)}
                  >
                    <Play size={14} /> Brew
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleCustomize(recipe)}
                  >
                    <Copy size={14} /> {recipe.isPreset ? 'Customize' : 'Edit'}
                  </button>
                  {!recipe.isPreset && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void onDeleteRecipe(recipe.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
