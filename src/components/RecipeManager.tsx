import React, { useState } from 'react';
import { Copy, Play, Plus, Save, Trash2 } from 'lucide-react';
import { formatSeconds } from '../engine/pacing';
import { formatRatio } from '../engine/scaling';
import { BrewerType, PhaseType, Recipe, RecipeStep, SwitchState } from '../types/coffee';

interface RecipeManagerProps {
  recipes: Recipe[];
  onSaveRecipe: (recipe: Recipe) => Promise<void>;
  onDeleteRecipe: (id: string) => Promise<void>;
  onUseRecipe: (id: string) => void;
}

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
    grindNote: 'Medium-fine (Comandante C40 22 clicks)',
    description: '',
    isPreset: false,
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
        switchState: 'open',
      },
      {
        id: `s-${now}-2`,
        label: 'Main Pour',
        type: 'pour',
        startSec: 45,
        endSec: 120,
        targetWeightG: 250,
        switchState: 'open',
      },
      {
        id: `s-${now}-3`,
        label: 'Drawdown',
        type: 'drawdown',
        startSec: 120,
        endSec: 165,
        targetWeightG: 250,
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
  const [editing, setEditing] = useState<Recipe | null>(null);

  const visibleRecipes = recipes.filter(
    (r) => filterBrewer === 'all' || r.brewer === filterBrewer
  );

  const handleDuplicate = (recipe: Recipe) => {
    const now = Date.now();
    setEditing({
      ...recipe,
      id: `recipe-${now}`,
      name: `${recipe.name} (Copy)`,
      isPreset: false,
      createdAt: now,
      updatedAt: now,
      steps: recipe.steps.map((s, idx) => ({ ...s, id: `s-${now}-${idx}` })),
    });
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
      switchState: editing.brewer === 'hario-switch' ? 'open' : 'open',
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const sortedSteps = [...editing.steps].sort((a, b) => a.startSec - b.startSec);
    const finalWater =
      sortedSteps[sortedSteps.length - 1]?.targetWeightG ?? editing.waterG;
    await onSaveRecipe({
      ...editing,
      waterG: finalWater,
      steps: sortedSteps,
      updatedAt: Date.now(),
    });
    setEditing(null);
  };

  return (
    <div className="recipes-layout">
      <div className="recipes-toolbar panel">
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
          className="btn btn-primary"
          onClick={() => setEditing(createBlankRecipe())}
        >
          <Plus size={16} /> New Recipe
        </button>
      </div>

      {editing ? (
        <form className="panel recipe-editor" onSubmit={(e) => void handleSave(e)}>
          <div className="panel-header">
            <span className="panel-title">
              {editing.isPreset ? 'Customize Recipe' : 'Edit Recipe'}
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
              <label>Grind Note</label>
              <input
                type="text"
                placeholder="e.g. Medium-fine (Comandante C40 ~20 clicks)"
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
                {editing.brewer === 'hario-switch' && (
                  <select
                    value={step.switchState}
                    onChange={(e) =>
                      updateStep(idx, {
                        switchState: e.target.value as SwitchState,
                      })
                    }
                  >
                    <option value="open">Switch Open</option>
                    <option value="closed">Switch Closed</option>
                  </select>
                )}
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
            <button type="submit" className="btn btn-primary">
              <Save size={15} /> Save Recipe
            </button>
          </div>
        </form>
      ) : (
        <div className="recipes-grid">
          {visibleRecipes.map((recipe) => {
            const totalDuration =
              recipe.steps[recipe.steps.length - 1]?.endSec ?? 0;
            return (
              <article key={recipe.id} className="panel recipe-card">
                <div className="recipe-card-top">
                  <span className={`brewer-tag ${recipe.brewer}`}>
                    {recipe.brewer === 'hario-switch' ? 'Hario Switch' : 'V60'}
                  </span>
                  {recipe.isPreset && <span className="badge-soft">Preset</span>}
                </div>
                <h3>{recipe.name}</h3>
                <p className="recipe-desc">{recipe.description}</p>
                <div className="recipe-grind-line">
                  Comandante C40:{' '}
                  <strong>
                    {typeof recipe.c40Clicks === 'number'
                      ? `${recipe.c40Clicks} clicks`
                      : 'Not set'}
                  </strong>
                  {recipe.grindNote ? ` · ${recipe.grindNote}` : ''}
                </div>
                <div className="recipe-metrics">
                  <span>
                    {recipe.doseG}g → {recipe.waterG}g ({formatRatio(recipe.doseG, recipe.waterG)})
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
                    onClick={() => handleDuplicate(recipe)}
                  >
                    <Copy size={14} /> Customize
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
