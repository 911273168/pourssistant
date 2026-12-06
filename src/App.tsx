import React, { useEffect, useState } from 'react';
import { Bean, BookOpen, CheckCircle2, Coffee, Download, History, Upload } from 'lucide-react';
import { BeanCellar } from './components/BeanCellar';
import { BrewStudio } from './components/BrewStudio';
import { HistoryView } from './components/HistoryView';
import { RecipeManager } from './components/RecipeManager';
import { PRESET_BEANS, PRESET_RECIPES } from './data/presets';
import {
  createBackupPayload,
  deleteBean,
  deleteBrew,
  deleteRecipe,
  downloadTextFile,
  ensureSeedBeans,
  ensureSeedRecipes,
  getAllBrews,
  parseBackupPayload,
  restoreFullBackup,
  saveBean,
  saveBrew,
  saveRecipe,
} from './storage/db';
import { BrewRecord, CoffeeBean, Recipe } from './types/coffee';

type Tab = 'studio' | 'beans' | 'recipes' | 'history';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>('studio');
  const [recipes, setRecipes] = useState<Recipe[]>(PRESET_RECIPES);
  const [beans, setBeans] = useState<CoffeeBean[]>(PRESET_BEANS);
  const [brews, setBrews] = useState<BrewRecord[]>([]);
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>(
    PRESET_RECIPES[0].id
  );
  const [selectedBeanId, setSelectedBeanId] = useState<string>(
    PRESET_BEANS[0].id
  );
  const [backupNotice, setBackupNotice] = useState<string>('');
  const [backupError, setBackupError] = useState<string>('');

  useEffect(() => {
    void (async () => {
      try {
        const [loadedRecipes, loadedBeans, loadedBrews] = await Promise.all([
          ensureSeedRecipes(),
          ensureSeedBeans(),
          getAllBrews(),
        ]);
        if (loadedRecipes.length > 0) {
          setRecipes(loadedRecipes);
        }
        setBeans(loadedBeans);
        if (loadedBeans.length > 0) {
          const firstInStock =
            loadedBeans.find((b) => b.remainingG > 0) ?? loadedBeans[0];
          setSelectedBeanId(firstInStock.id);
        } else {
          setSelectedBeanId('');
        }
        setBrews(loadedBrews);
      } catch (err) {
        console.error('IndexedDB init failed, using in-memory defaults:', err);
      }
    })();
  }, []);

  const handleSaveRecipe = async (recipe: Recipe) => {
    await saveRecipe(recipe);
    setRecipes((prev) => {
      const exists = prev.some((r) => r.id === recipe.id);
      return exists
        ? prev.map((r) => (r.id === recipe.id ? recipe : r))
        : [recipe, ...prev];
    });
    setSelectedRecipeId(recipe.id);
  };

  const handleDeleteRecipe = async (id: string) => {
    await deleteRecipe(id);
    setRecipes((prev) => {
      const next = prev.filter((r) => r.id !== id);
      if (selectedRecipeId === id && next[0]) {
        setSelectedRecipeId(next[0].id);
      }
      return next;
    });
  };

  const handleSaveBean = async (bean: CoffeeBean) => {
    await saveBean(bean);
    setBeans((prev) => {
      const exists = prev.some((b) => b.id === bean.id);
      return exists
        ? prev.map((b) => (b.id === bean.id ? bean : b))
        : [bean, ...prev];
    });
    if (!selectedBeanId) {
      setSelectedBeanId(bean.id);
    }
  };

  const handleDeleteBean = async (id: string) => {
    await deleteBean(id);
    setBeans((prev) => {
      const next = prev.filter((b) => b.id !== id);
      if (selectedBeanId === id) {
        setSelectedBeanId(next[0]?.id ?? '');
      }
      return next;
    });
  };

  const handleDeductBeanMass = async (
    beanId: string,
    usedG: number
  ): Promise<number | null> => {
    const target = beans.find((b) => b.id === beanId);
    if (!target) return null;
    const nextRemaining = Number(
      Math.max(0, target.remainingG - Math.max(0, usedG)).toFixed(1)
    );
    const updated: CoffeeBean = {
      ...target,
      remainingG: nextRemaining,
      updatedAt: Date.now(),
    };
    await saveBean(updated);
    setBeans((prev) => prev.map((b) => (b.id === beanId ? updated : b)));
    return nextRemaining;
  };

  const handleSaveBrew = async (brew: BrewRecord) => {
    await saveBrew(brew);
    setBrews((prev) => {
      const exists = prev.some((b) => b.id === brew.id);
      return exists
        ? prev.map((b) => (b.id === brew.id ? brew : b))
        : [brew, ...prev];
    });
  };

  const handleDeleteBrew = async (id: string) => {
    await deleteBrew(id);
    setBrews((prev) => prev.filter((b) => b.id !== id));
  };

  const handleExportAllData = () => {
    setBackupError('');
    const payload = createBackupPayload(recipes, beans, brews);
    const dateSlug = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      `pourssistant-backup-${dateSlug}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    setBackupNotice(
      `Exported ${recipes.length} recipes, ${beans.length} bean bags, and ${brews.length} brews.`
    );
    window.setTimeout(() => setBackupNotice(''), 4000);
  };

  const handleImportAllData = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupError('');
    setBackupNotice('');
    try {
      const rawText = await file.text();
      const backup = parseBackupPayload(rawText);
      const restored = await restoreFullBackup(backup, 'merge');
      if (restored.recipes.length > 0) {
        setRecipes(restored.recipes);
        if (!restored.recipes.some((r) => r.id === selectedRecipeId)) {
          setSelectedRecipeId(restored.recipes[0].id);
        }
      }
      setBeans(restored.beans);
      if (
        restored.beans.length > 0 &&
        !restored.beans.some((b) => b.id === selectedBeanId)
      ) {
        setSelectedBeanId(restored.beans[0].id);
      }
      setBrews(restored.brews);
      setBackupNotice(
        `Restored backup (${backup.recipes.length} recipes, ${backup.beans.length} beans, ${backup.brews.length} brews).`
      );
      window.setTimeout(() => setBackupNotice(''), 4500);
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'Failed to import backup JSON.'
      );
    }
  };

  return (
    <div className="app-shell">
      <header className="top-nav">
        <div className="brand">
          <div className="brand-icon">
            <Coffee size={20} />
          </div>
          <div>
            <h1>Pourssistant</h1>
            <span>V60 & Hario Switch Vision Coach</span>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="Primary navigation">
          <button
            type="button"
            className={activeTab === 'studio' ? 'active' : ''}
            onClick={() => setActiveTab('studio')}
          >
            <Coffee size={16} /> Brew Studio
          </button>
          <button
            type="button"
            className={activeTab === 'beans' ? 'active' : ''}
            onClick={() => setActiveTab('beans')}
          >
            <Bean size={16} /> Beans ({beans.filter((b) => b.remainingG > 0).length})
          </button>
          <button
            type="button"
            className={activeTab === 'recipes' ? 'active' : ''}
            onClick={() => setActiveTab('recipes')}
          >
            <BookOpen size={16} /> Recipes ({recipes.length})
          </button>
          <button
            type="button"
            className={activeTab === 'history' ? 'active' : ''}
            onClick={() => setActiveTab('history')}
          >
            <History size={16} /> History ({brews.length})
          </button>
        </nav>

        <div className="backup-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleExportAllData}
            title="Download all recipes, beans, and brew logs as a portable JSON file"
          >
            <Download size={14} /> Backup
          </button>
          <label
            className="btn btn-secondary btn-sm backup-upload-label"
            title="Restore or merge recipes, beans, and brew logs from a JSON backup"
          >
            <Upload size={14} /> Restore
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => void handleImportAllData(e)}
              style={{ display: 'none' }}
            />
          </label>
        </div>
      </header>

      {backupNotice && (
        <div className="save-toast">
          <CheckCircle2 size={16} />
          <span>{backupNotice}</span>
        </div>
      )}
      {backupError && (
        <div className="save-toast error-toast">
          <span>{backupError}</span>
        </div>
      )}

      <main className="main-content">
        {activeTab === 'studio' && (
          <BrewStudio
            recipes={recipes}
            beans={beans}
            selectedRecipeId={selectedRecipeId}
            selectedBeanId={selectedBeanId}
            onSelectRecipe={setSelectedRecipeId}
            onSelectBean={setSelectedBeanId}
            onSaveBrew={handleSaveBrew}
            onUpdateRecipe={handleSaveRecipe}
            onDeductBeanMass={handleDeductBeanMass}
          />
        )}
        {activeTab === 'beans' && (
          <BeanCellar
            beans={beans}
            onSaveBean={handleSaveBean}
            onDeleteBean={handleDeleteBean}
            onBrewBean={(beanId) => {
              setSelectedBeanId(beanId);
              setActiveTab('studio');
            }}
          />
        )}
        {activeTab === 'recipes' && (
          <RecipeManager
            recipes={recipes}
            onSaveRecipe={handleSaveRecipe}
            onDeleteRecipe={handleDeleteRecipe}
            onUseRecipe={(id) => {
              setSelectedRecipeId(id);
              setActiveTab('studio');
            }}
          />
        )}
        {activeTab === 'history' && (
          <HistoryView
            brews={brews}
            recipes={recipes}
            onUpdateBrew={handleSaveBrew}
            onDeleteBrew={handleDeleteBrew}
          />
        )}
      </main>
    </div>
  );
};
