import React, { useState } from 'react';
import { PackagePlus, Play, Plus, Save, Trash2 } from 'lucide-react';
import {
  BeanProcess,
  BeanRoastLevel,
  CoffeeBean,
} from '../types/coffee';

interface BeanCellarProps {
  beans: CoffeeBean[];
  onSaveBean: (bean: CoffeeBean) => Promise<void>;
  onDeleteBean: (id: string) => Promise<void>;
  onBrewBean: (beanId: string) => void;
}

function createEmptyBean(): CoffeeBean {
  const now = Date.now();
  return {
    id: `bean-${now}`,
    name: '',
    roaster: '',
    origin: '',
    process: 'Washed',
    roastLevel: 'Light',
    tastingNotes: '',
    initialG: 250,
    remainingG: 250,
    createdAt: now,
    updatedAt: now,
  };
}

export const BeanCellar: React.FC<BeanCellarProps> = ({
  beans,
  onSaveBean,
  onDeleteBean,
  onBrewBean,
}) => {
  const [editing, setEditing] = useState<CoffeeBean | null>(null);
  const [filterInStock, setFilterInStock] = useState<boolean>(true);
  const [restockById, setRestockById] = useState<Record<string, string>>({});

  const visibleBeans = filterInStock
    ? beans.filter((b) => b.remainingG > 0)
    : beans;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;
    await onSaveBean({
      ...editing,
      name: editing.name.trim(),
      initialG: Math.max(editing.remainingG, editing.initialG),
      remainingG: Number(Math.max(0, editing.remainingG).toFixed(1)),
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
            <button type="submit" className="btn btn-primary">
              <Save size={15} /> Save Bean
            </button>
          </div>
        </form>
      ) : visibleBeans.length === 0 ? (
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
            return (
              <article key={bean.id} className="panel recipe-card">
                <div className="recipe-card-top">
                  <span className="brewer-tag v60">{bean.process}</span>
                  <span className="badge-soft">{bean.roastLevel}</span>
                </div>
                <h3>{bean.name}</h3>
                <div className="micro-hint">
                  {[bean.origin, bean.roaster].filter(Boolean).join(' · ') ||
                    'Single origin'}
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
                      Low bag — great for single-dose scaling!
                    </span>
                  )}
                </div>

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
    </div>
  );
};
