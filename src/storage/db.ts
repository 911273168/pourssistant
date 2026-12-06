import { PRESET_BEANS, PRESET_RECIPES } from '../data/presets';
import { BrewRecord, CoffeeBean, Recipe } from '../types/coffee';

const DB_NAME = 'pourcast_coffee_db';
const DB_VERSION = 2;
const RECIPES_STORE = 'recipes';
const BREWS_STORE = 'brews';
const BEANS_STORE = 'beans';
const BEANS_SEEDED_FLAG = 'pourcast_beans_seeded_v1';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RECIPES_STORE)) {
        db.createObjectStore(RECIPES_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(BREWS_STORE)) {
        const brewStore = db.createObjectStore(BREWS_STORE, { keyPath: 'id' });
        brewStore.createIndex('startedAt', 'startedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(BEANS_STORE)) {
        db.createObjectStore(BEANS_STORE, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

export async function ensureSeedRecipes(): Promise<Recipe[]> {
  const db = await openDb();
  const existing = await getAllRecipes(db);
  const existingById = new Map(existing.map((r) => [r.id, r]));

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(RECIPES_STORE, 'readwrite');
    const store = tx.objectStore(RECIPES_STORE);
    PRESET_RECIPES.forEach((preset) => {
      const prev = existingById.get(preset.id);
      if (!prev) {
        store.put(preset);
      } else {
        // Preserve user-adjusted grind settings & favorites while ensuring new preset fields exist.
        store.put({
          ...preset,
          c40Clicks: prev.c40Clicks ?? preset.c40Clicks,
          encoreSetting: prev.encoreSetting ?? preset.encoreSetting,
          grindNote: prev.grindNote || preset.grindNote,
          isFavorite: prev.isFavorite ?? preset.isFavorite,
          updatedAt: prev.updatedAt,
        });
      }
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return getAllRecipes(db);
}

export async function getAllRecipes(existingDb?: IDBDatabase): Promise<Recipe[]> {
  const db = existingDb ?? (await openDb());
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECIPES_STORE, 'readonly');
    const req = tx.objectStore(RECIPES_STORE).getAll();
    req.onsuccess = () => {
      const list = (req.result as Recipe[]).sort((a, b) => {
        if (Boolean(a.isPreset) !== Boolean(b.isPreset)) {
          return a.isPreset ? -1 : 1;
        }
        return b.updatedAt - a.updatedAt;
      });
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveRecipe(recipe: Recipe): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECIPES_STORE, 'readwrite');
    tx.objectStore(RECIPES_STORE).put(recipe);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteRecipe(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECIPES_STORE, 'readwrite');
    tx.objectStore(RECIPES_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllBrews(): Promise<BrewRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BREWS_STORE, 'readonly');
    const req = tx.objectStore(BREWS_STORE).getAll();
    req.onsuccess = () => {
      const list = (req.result as BrewRecord[]).sort(
        (a, b) => b.startedAt - a.startedAt
      );
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveBrew(brew: BrewRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BREWS_STORE, 'readwrite');
    tx.objectStore(BREWS_STORE).put(brew);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteBrew(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BREWS_STORE, 'readwrite');
    tx.objectStore(BREWS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function ensureSeedBeans(): Promise<CoffeeBean[]> {
  const db = await openDb();
  const existing = await getAllBeans(db);
  const alreadySeeded =
    typeof window !== 'undefined' &&
    window.localStorage.getItem(BEANS_SEEDED_FLAG) === '1';

  if (existing.length === 0 && !alreadySeeded) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BEANS_STORE, 'readwrite');
      const store = tx.objectStore(BEANS_STORE);
      PRESET_BEANS.forEach((bean) => store.put(bean));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(BEANS_SEEDED_FLAG, '1');
    }
    return getAllBeans(db);
  }
  return existing;
}

export async function getAllBeans(existingDb?: IDBDatabase): Promise<CoffeeBean[]> {
  const db = existingDb ?? (await openDb());
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BEANS_STORE, 'readonly');
    const req = tx.objectStore(BEANS_STORE).getAll();
    req.onsuccess = () => {
      const list = (req.result as CoffeeBean[]).sort(
        (a, b) => b.updatedAt - a.updatedAt
      );
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveBean(bean: CoffeeBean): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BEANS_STORE, 'readwrite');
    tx.objectStore(BEANS_STORE).put(bean);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteBean(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BEANS_STORE, 'readwrite');
    tx.objectStore(BEANS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function brewToCsv(brew: BrewRecord): string {
  const header = [
    'time_s',
    'weight_g',
    'target_g',
    'flow_gs',
    'phase',
    'switch_state',
  ].join(',');
  const rows = brew.samples.map((s) =>
    [
      s.tSec.toFixed(1),
      s.weightG.toFixed(1),
      s.targetWeightG.toFixed(1),
      s.flowRateGs.toFixed(1),
      `"${s.phaseLabel.replace(/"/g, '""')}"`,
      s.switchState,
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export interface PourCastBackup {
  app: 'pourssistant' | 'pourcast-coffee';
  version: number;
  exportedAt: string;
  recipes: Recipe[];
  beans: CoffeeBean[];
  brews: BrewRecord[];
}

export function createBackupPayload(
  recipes: Recipe[],
  beans: CoffeeBean[],
  brews: BrewRecord[]
): PourCastBackup {
  return {
    app: 'pourssistant',
    version: 1,
    exportedAt: new Date().toISOString(),
    recipes,
    beans,
    brews,
  };
}

export function parseBackupPayload(rawJson: string): PourCastBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON file.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Backup file must contain a JSON object.');
  }

  const obj = parsed as Partial<PourCastBackup>;
  if (
    !Array.isArray(obj.recipes) ||
    !Array.isArray(obj.beans) ||
    !Array.isArray(obj.brews)
  ) {
    throw new Error(
      'Invalid Pourssistant backup format (missing recipes, beans, or brews arrays).'
    );
  }

  const validRecipes = obj.recipes.filter(
    (r): r is Recipe => Boolean(r && typeof r.id === 'string' && Array.isArray(r.steps))
  );
  const validBeans = obj.beans.filter(
    (b): b is CoffeeBean =>
      Boolean(b && typeof b.id === 'string' && typeof b.remainingG === 'number')
  );
  const validBrews = obj.brews.filter(
    (br): br is BrewRecord =>
      Boolean(br && typeof br.id === 'string' && Array.isArray(br.samples))
  );

  return {
    app: 'pourssistant',
    version: typeof obj.version === 'number' ? obj.version : 1,
    exportedAt:
      typeof obj.exportedAt === 'string'
        ? obj.exportedAt
        : new Date().toISOString(),
    recipes: validRecipes,
    beans: validBeans,
    brews: validBrews,
  };
}

export async function restoreFullBackup(
  backup: PourCastBackup,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{ recipes: Recipe[]; beans: CoffeeBean[]; brews: BrewRecord[] }> {
  const db = await openDb();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [RECIPES_STORE, BEANS_STORE, BREWS_STORE],
      'readwrite'
    );
    const recipeStore = tx.objectStore(RECIPES_STORE);
    const beanStore = tx.objectStore(BEANS_STORE);
    const brewStore = tx.objectStore(BREWS_STORE);

    if (mode === 'replace') {
      recipeStore.clear();
      beanStore.clear();
      brewStore.clear();
    }

    backup.recipes.forEach((r) => recipeStore.put(r));
    backup.beans.forEach((b) => beanStore.put(b));
    backup.brews.forEach((br) => brewStore.put(br));

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  if (typeof window !== 'undefined') {
    window.localStorage.setItem(BEANS_SEEDED_FLAG, '1');
  }

  const [recipes, beans, brews] = await Promise.all([
    getAllRecipes(db),
    getAllBeans(db),
    getAllBrews(),
  ]);

  return { recipes, beans, brews };
}
