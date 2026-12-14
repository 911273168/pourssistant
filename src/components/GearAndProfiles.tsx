import React, { useState } from 'react';
import {
  Coffee,
  Filter,
  Plus,
  Save,
  Settings2,
  Trash2,
  User,
} from 'lucide-react';
import {
  BodyPreference,
  BrewerType,
  BrewStyle,
  DrinkerProfile,
  GearCategory,
  GearItem,
  GrinderType,
} from '../types/coffee';

interface GearAndProfilesProps {
  gear: GearItem[];
  profiles: DrinkerProfile[];
  onSaveGear: (item: GearItem) => Promise<void>;
  onDeleteGear: (id: string) => Promise<void>;
  onSaveProfile: (profile: DrinkerProfile) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
}

function makeUuid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyGear(category: GearCategory): GearItem {
  const now = Date.now();
  if (category === 'grinder') {
    return {
      id: makeUuid('gear'),
      name: '',
      category: 'grinder',
      brand: '',
      grinderFamily: 'comandante-c40',
      clickMultiplier: 1,
      minSetting: 8,
      maxSetting: 45,
      notes: '',
      createdAt: now,
      updatedAt: now,
    };
  }
  if (category === 'brewer') {
    return {
      id: makeUuid('gear'),
      name: '',
      category: 'brewer',
      brand: 'Hario',
      brewerType: 'v60',
      notes: '',
      createdAt: now,
      updatedAt: now,
    };
  }
  return {
    id: makeUuid('gear'),
    name: '',
    category: 'filter',
    brand: 'Hario',
    flowRateNote: '',
    absorptionNote: '',
    notes: '',
    createdAt: now,
    updatedAt: now,
  };
}

function createEmptyProfile(): DrinkerProfile {
  const now = Date.now();
  return {
    id: makeUuid('profile'),
    name: '',
    targetBody: 'balanced',
    preferredNotes: '',
    dislikedNotes: '',
    preferredStyle: 'hot',
    createdAt: now,
    updatedAt: now,
  };
}

const CATEGORY_LABELS: Record<GearCategory, string> = {
  grinder: 'Grinders',
  brewer: 'Brewers',
  filter: 'Filter Papers',
};

export const GearAndProfiles: React.FC<GearAndProfilesProps> = ({
  gear,
  profiles,
  onSaveGear,
  onDeleteGear,
  onSaveProfile,
  onDeleteProfile,
}) => {
  const [editingGear, setEditingGear] = useState<GearItem | null>(null);
  const [editingProfile, setEditingProfile] = useState<DrinkerProfile | null>(null);
  const [gearFilter, setGearFilter] = useState<'all' | GearCategory>('all');

  const visibleGear =
    gearFilter === 'all' ? gear : gear.filter((g) => g.category === gearFilter);

  const handleSaveGearSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGear || !editingGear.name.trim()) return;
    await onSaveGear({
      ...editingGear,
      name: editingGear.name.trim(),
      updatedAt: Date.now(),
    });
    setEditingGear(null);
  };

  const handleSaveProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProfile || !editingProfile.name.trim()) return;
    await onSaveProfile({
      ...editingProfile,
      name: editingProfile.name.trim(),
      updatedAt: Date.now(),
    });
    setEditingProfile(null);
  };

  return (
    <div className="recipes-layout">
      {/* Drinker Palate Profiles Section */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <span className="panel-title">
              <User size={16} /> Drinker Palate Profiles ({profiles.length})
            </span>
            <p className="micro-hint">
              Customize target body, favorite notes, dislikes, and default Hot vs. Japanese Iced mode for AI tuning.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setEditingProfile(createEmptyProfile())}
          >
            <Plus size={14} /> New Profile
          </button>
        </div>

        {editingProfile && (
          <form
            className="sub-editor-card"
            onSubmit={(e) => void handleSaveProfileSubmit(e)}
          >
            <div className="editor-grid-3">
              <div className="form-group">
                <label>Profile Name</label>
                <input
                  type="text"
                  required
                  value={editingProfile.name}
                  placeholder="e.g. Morning Clarity"
                  onChange={(e) =>
                    setEditingProfile({ ...editingProfile, name: e.target.value })
                  }
                />
              </div>

              <div className="form-group">
                <label>Target Body</label>
                <select
                  value={editingProfile.targetBody}
                  onChange={(e) =>
                    setEditingProfile({
                      ...editingProfile,
                      targetBody: e.target.value as BodyPreference,
                    })
                  }
                >
                  <option value="tea-like">Tea-like / High Clarity</option>
                  <option value="balanced">Sweet &amp; Balanced</option>
                  <option value="syrupy">Syrupy / Textured Body</option>
                </select>
              </div>

              <div className="form-group">
                <label>Preferred Serving Style</label>
                <select
                  value={editingProfile.preferredStyle}
                  onChange={(e) =>
                    setEditingProfile({
                      ...editingProfile,
                      preferredStyle: e.target.value as BrewStyle,
                    })
                  }
                >
                  <option value="hot">Hot Filter</option>
                  <option value="iced">Japanese Iced Flash</option>
                </select>
              </div>

              <div className="form-group">
                <label>Preferred Tasting Notes</label>
                <input
                  type="text"
                  value={editingProfile.preferredNotes}
                  placeholder="e.g. jasmine, bergamot, white peach"
                  onChange={(e) =>
                    setEditingProfile({
                      ...editingProfile,
                      preferredNotes: e.target.value,
                    })
                  }
                />
              </div>

              <div className="form-group">
                <label>Notes to Avoid</label>
                <input
                  type="text"
                  value={editingProfile.dislikedNotes}
                  placeholder="e.g. roasty, ash, astringent dryness"
                  onChange={(e) =>
                    setEditingProfile({
                      ...editingProfile,
                      dislikedNotes: e.target.value,
                    })
                  }
                />
              </div>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setEditingProfile(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm">
                <Save size={14} /> Save Profile
              </button>
            </div>
          </form>
        )}

        <div className="recipes-grid">
          {profiles.map((profile) => (
            <article key={profile.id} className="panel recipe-card gear-subcard">
              <div className="recipe-card-top">
                <span className="brewer-tag v60">{profile.targetBody}</span>
                <span className="badge-soft">
                  {profile.preferredStyle === 'iced' ? 'Japanese Iced' : 'Hot'}
                </span>
              </div>
              <h3>{profile.name}</h3>
              <p className="micro-hint">
                <strong>Likes:</strong> {profile.preferredNotes || 'Any clean aromatics'}
              </p>
              <p className="micro-hint">
                <strong>Avoids:</strong> {profile.dislikedNotes || 'None specified'}
              </p>
              <div className="recipe-card-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setEditingProfile(profile)}
                >
                  Edit
                </button>
                {profiles.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void onDeleteProfile(profile.id)}
                    title="Delete profile"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Gear Inventory Section */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <span className="panel-title">
              <Settings2 size={16} /> Gear Inventory ({gear.length})
            </span>
            <p className="micro-hint">
              Track grinders (with custom click multipliers like StarWave 2x), brewers, and filter papers so AI tuning respects flow rate and calibration.
            </p>
          </div>
          <div className="toolbar-right">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setEditingGear(createEmptyGear('grinder'))}
            >
              <Plus size={14} /> Add Gear
            </button>
          </div>
        </div>

        <div className="segmented-tabs" style={{ marginBottom: 14 }}>
          {(['all', 'grinder', 'brewer', 'filter'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              className={gearFilter === cat ? 'active' : ''}
              onClick={() => setGearFilter(cat)}
            >
              {cat === 'all' ? `All (${gear.length})` : CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>

        {editingGear && (
          <form
            className="sub-editor-card"
            onSubmit={(e) => void handleSaveGearSubmit(e)}
          >
            <div className="editor-grid-3">
              <div className="form-group">
                <label>Category</label>
                <select
                  value={editingGear.category}
                  onChange={(e) => {
                    const nextCat = e.target.value as GearCategory;
                    const blank = createEmptyGear(nextCat);
                    setEditingGear({
                      ...blank,
                      id: editingGear.id,
                      name: editingGear.name,
                      brand: editingGear.brand,
                      notes: editingGear.notes,
                    });
                  }}
                >
                  <option value="grinder">Grinder</option>
                  <option value="brewer">Brewer</option>
                  <option value="filter">Filter Paper</option>
                </select>
              </div>

              <div className="form-group">
                <label>Gear Name</label>
                <input
                  type="text"
                  required
                  value={editingGear.name}
                  placeholder={
                    editingGear.category === 'grinder'
                      ? 'e.g. Comandante C40 (StarWave 2x)'
                      : editingGear.category === 'brewer'
                        ? 'e.g. Hario Switch 02 Glass'
                        : 'e.g. Sibarist FAST Abaca 02'
                  }
                  onChange={(e) =>
                    setEditingGear({ ...editingGear, name: e.target.value })
                  }
                />
              </div>

              <div className="form-group">
                <label>Brand / Model</label>
                <input
                  type="text"
                  value={editingGear.brand ?? ''}
                  placeholder="e.g. Comandante, Hario, Cafec"
                  onChange={(e) =>
                    setEditingGear({ ...editingGear, brand: e.target.value })
                  }
                />
              </div>

              {editingGear.category === 'grinder' && (
                <>
                  <div className="form-group">
                    <label>Calibration Family</label>
                    <select
                      value={editingGear.grinderFamily ?? 'comandante-c40'}
                      onChange={(e) => {
                        const fam = e.target.value as GrinderType | 'custom';
                        setEditingGear({
                          ...editingGear,
                          grinderFamily: fam,
                          minSetting: fam === 'baratza-encore' ? 1 : 8,
                          maxSetting: fam === 'baratza-encore' ? 40 : 45,
                        });
                      }}
                    >
                      <option value="comandante-c40">Comandante C40 Scale</option>
                      <option value="baratza-encore">Baratza Encore Scale</option>
                      <option value="custom">Custom Click / Step Scale</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Click Multiplier (e.g. 2 for 2x dial)</label>
                    <input
                      type="number"
                      min="0.5"
                      max="10"
                      step="0.5"
                      value={editingGear.clickMultiplier ?? 1}
                      onChange={(e) =>
                        setEditingGear({
                          ...editingGear,
                          clickMultiplier: Number(e.target.value) || 1,
                        })
                      }
                    />
                  </div>
                </>
              )}

              {editingGear.category === 'brewer' && (
                <div className="form-group">
                  <label>Brewer Mechanics</label>
                  <select
                    value={editingGear.brewerType ?? 'v60'}
                    onChange={(e) =>
                      setEditingGear({
                        ...editingGear,
                        brewerType: e.target.value as BrewerType,
                      })
                    }
                  >
                    <option value="v60">Conical Percolation (V60)</option>
                    <option value="hario-switch">Immersion Valve (Hario Switch)</option>
                  </select>
                </div>
              )}

              {editingGear.category === 'filter' && (
                <>
                  <div className="form-group">
                    <label>Flow-Rate Behavior</label>
                    <input
                      type="text"
                      value={editingGear.flowRateNote ?? ''}
                      placeholder="e.g. Fast drawdown; resists fines stalling"
                      onChange={(e) =>
                        setEditingGear({
                          ...editingGear,
                          flowRateNote: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label>Paper Absorption &amp; Rinse Note</label>
                    <input
                      type="text"
                      value={editingGear.absorptionNote ?? ''}
                      placeholder="e.g. Unbleached kraft: rinse 80g hot water"
                      onChange={(e) =>
                        setEditingGear({
                          ...editingGear,
                          absorptionNote: e.target.value,
                        })
                      }
                    />
                  </div>
                </>
              )}

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label>Notes</label>
                <input
                  type="text"
                  value={editingGear.notes ?? ''}
                  placeholder="Optional calibration or workflow notes..."
                  onChange={(e) =>
                    setEditingGear({ ...editingGear, notes: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setEditingGear(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm">
                <Save size={14} /> Save Gear
              </button>
            </div>
          </form>
        )}

        <div className="recipes-grid">
          {visibleGear.map((item) => {
            const categoryCount = gear.filter((g) => g.category === item.category).length;
            return (
              <article key={item.id} className="panel recipe-card gear-subcard">
                <div className="recipe-card-top">
                  <span
                    className={`brewer-tag ${
                      item.brewerType === 'hario-switch' ? 'switch' : 'v60'
                    }`}
                  >
                    {item.category === 'grinder' && <Settings2 size={12} />}
                    {item.category === 'brewer' && <Coffee size={12} />}
                    {item.category === 'filter' && <Filter size={12} />}{' '}
                    {item.category.toUpperCase()}
                  </span>
                  {item.category === 'grinder' && item.clickMultiplier && item.clickMultiplier !== 1 && (
                    <span className="badge-soft">{item.clickMultiplier}x click dial</span>
                  )}
                  {item.brand && <span className="badge-soft">{item.brand}</span>}
                </div>
                <h3>{item.name}</h3>
                {item.flowRateNote && (
                  <p className="micro-hint">
                    <strong>Flow:</strong> {item.flowRateNote}
                  </p>
                )}
                {item.absorptionNote && (
                  <p className="micro-hint">
                    <strong>Absorption:</strong> {item.absorptionNote}
                  </p>
                )}
                {item.notes && <p className="recipe-desc">{item.notes}</p>}

                <div className="recipe-card-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setEditingGear(item)}
                  >
                    Edit
                  </button>
                  {categoryCount > 1 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void onDeleteGear(item.id)}
                      title="Delete gear item"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
