import {
  PRESET_BEANS,
  PRESET_GEAR,
  PRESET_PROFILES,
  PRESET_RECIPES,
} from '../data/presets';
import {
  AppSettings,
  BrewRecord,
  CoffeeBean,
  DrinkerProfile,
  GearItem,
  Recipe,
} from '../types/coffee';

const DB_NAME = 'pourcast_coffee_db';
const DB_VERSION = 3;
const RECIPES_STORE = 'recipes';
const BREWS_STORE = 'brews';
const BEANS_STORE = 'beans';
const GEAR_STORE = 'gear';
const PROFILES_STORE = 'profiles';

const BEANS_SEEDED_FLAG = 'pourcast_beans_seeded_v1';
const GEAR_SEEDED_FLAG = 'pourssistant_gear_seeded_v1';
const PROFILES_SEEDED_FLAG = 'pourssistant_profiles_seeded_v1';
const SETTINGS_STORAGE_KEY = 'pourssistant_settings_v1';
const LEGACY_GEMINI_KEY = 'pourcast_gemini_api_key';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  authMode: 'byok',
  apiKey: '',
  lookupModel: 'gemini-2.5-flash-lite',
  tuningModel: 'gemini-4-hydrogen',
  hostedEndpoint: '',
};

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
      if (!db.objectStoreNames.contains(GEAR_STORE)) {
        db.createObjectStore(GEAR_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(PROFILES_STORE)) {
        db.createObjectStore(PROFILES_STORE, { keyPath: 'id' });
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

export function getAppSettings(): AppSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_APP_SETTINGS };
  const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
  const legacyKey = window.localStorage.getItem(LEGACY_GEMINI_KEY) ?? '';
  if (!raw) {
    return {
      ...DEFAULT_APP_SETTINGS,
      apiKey: legacyKey,
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      authMode: parsed.authMode === 'hosted' ? 'hosted' : 'byok',
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : legacyKey,
      lookupModel: parsed.lookupModel?.trim() || DEFAULT_APP_SETTINGS.lookupModel,
      tuningModel: parsed.tuningModel?.trim() || DEFAULT_APP_SETTINGS.tuningModel,
      hostedEndpoint: parsed.hostedEndpoint ?? '',
    };
  } catch {
    return { ...DEFAULT_APP_SETTINGS, apiKey: legacyKey };
  }
}

export function saveAppSettings(settings: AppSettings): void {
  if (typeof window === 'undefined') return;
  const cleaned: AppSettings = {
    authMode: settings.authMode === 'hosted' ? 'hosted' : 'byok',
    apiKey: settings.apiKey.trim(),
    lookupModel: settings.lookupModel.trim() || DEFAULT_APP_SETTINGS.lookupModel,
    tuningModel: settings.tuningModel.trim() || DEFAULT_APP_SETTINGS.tuningModel,
    hostedEndpoint: settings.hostedEndpoint?.trim() ?? '',
  };
  window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(cleaned));
  if (cleaned.apiKey) {
    window.localStorage.setItem(LEGACY_GEMINI_KEY, cleaned.apiKey);
  } else {
    window.localStorage.removeItem(LEGACY_GEMINI_KEY);
  }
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

export async function ensureSeedGear(): Promise<GearItem[]> {
  const db = await openDb();
  const existing = await getAllGear(db);
  const alreadySeeded =
    typeof window !== 'undefined' &&
    window.localStorage.getItem(GEAR_SEEDED_FLAG) === '1';

  if (existing.length === 0 && !alreadySeeded) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(GEAR_STORE, 'readwrite');
      const store = tx.objectStore(GEAR_STORE);
      PRESET_GEAR.forEach((g) => store.put(g));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(GEAR_SEEDED_FLAG, '1');
    }
    return getAllGear(db);
  }
  return existing;
}

export async function getAllGear(existingDb?: IDBDatabase): Promise<GearItem[]> {
  const db = existingDb ?? (await openDb());
  return new Promise((resolve, reject) => {
    const tx = db.transaction(GEAR_STORE, 'readonly');
    const req = tx.objectStore(GEAR_STORE).getAll();
    req.onsuccess = () => {
      const list = (req.result as GearItem[]).sort((a, b) => {
        if (a.category !== b.category) return a.category.localeCompare(b.category);
        return Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault));
      });
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveGearItem(item: GearItem): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(GEAR_STORE, 'readwrite');
    tx.objectStore(GEAR_STORE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteGearItem(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(GEAR_STORE, 'readwrite');
    tx.objectStore(GEAR_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function ensureSeedProfiles(): Promise<DrinkerProfile[]> {
  const db = await openDb();
  const existing = await getAllProfiles(db);
  const alreadySeeded =
    typeof window !== 'undefined' &&
    window.localStorage.getItem(PROFILES_SEEDED_FLAG) === '1';

  if (existing.length === 0 && !alreadySeeded) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PROFILES_STORE, 'readwrite');
      const store = tx.objectStore(PROFILES_STORE);
      PRESET_PROFILES.forEach((p) => store.put(p));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(PROFILES_SEEDED_FLAG, '1');
    }
    return getAllProfiles(db);
  }
  return existing;
}

export async function getAllProfiles(
  existingDb?: IDBDatabase
): Promise<DrinkerProfile[]> {
  const db = existingDb ?? (await openDb());
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROFILES_STORE, 'readonly');
    const req = tx.objectStore(PROFILES_STORE).getAll();
    req.onsuccess = () => {
      const list = (req.result as DrinkerProfile[]).sort(
        (a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault))
      );
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveProfile(profile: DrinkerProfile): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROFILES_STORE, 'readwrite');
    tx.objectStore(PROFILES_STORE).put(profile);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteProfile(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROFILES_STORE, 'readwrite');
    tx.objectStore(PROFILES_STORE).delete(id);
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
  gear?: GearItem[];
  profiles?: DrinkerProfile[];
}

export function createBackupPayload(
  recipes: Recipe[],
  beans: CoffeeBean[],
  brews: BrewRecord[],
  gear: GearItem[] = [],
  profiles: DrinkerProfile[] = []
): PourCastBackup {
  return {
    app: 'pourssistant',
    version: 2,
    exportedAt: new Date().toISOString(),
    recipes,
    beans,
    brews,
    gear,
    profiles,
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
  const validGear = Array.isArray(obj.gear)
    ? obj.gear.filter(
        (g): g is GearItem =>
          Boolean(g && typeof g.id === 'string' && typeof g.category === 'string')
      )
    : [];
  const validProfiles = Array.isArray(obj.profiles)
    ? obj.profiles.filter(
        (p): p is DrinkerProfile =>
          Boolean(p && typeof p.id === 'string' && typeof p.name === 'string')
      )
    : [];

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
    gear: validGear,
    profiles: validProfiles,
  };
}

export async function restoreFullBackup(
  backup: PourCastBackup,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{
  recipes: Recipe[];
  beans: CoffeeBean[];
  brews: BrewRecord[];
  gear: GearItem[];
  profiles: DrinkerProfile[];
}> {
  const db = await openDb();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [RECIPES_STORE, BEANS_STORE, BREWS_STORE, GEAR_STORE, PROFILES_STORE],
      'readwrite'
    );
    const recipeStore = tx.objectStore(RECIPES_STORE);
    const beanStore = tx.objectStore(BEANS_STORE);
    const brewStore = tx.objectStore(BREWS_STORE);
    const gearStore = tx.objectStore(GEAR_STORE);
    const profileStore = tx.objectStore(PROFILES_STORE);

    if (mode === 'replace') {
      recipeStore.clear();
      beanStore.clear();
      brewStore.clear();
      gearStore.clear();
      profileStore.clear();
    }

    backup.recipes.forEach((r) => recipeStore.put(r));
    backup.beans.forEach((b) => beanStore.put(b));
    backup.brews.forEach((br) => brewStore.put(br));
    (backup.gear ?? []).forEach((g) => gearStore.put(g));
    (backup.profiles ?? []).forEach((p) => profileStore.put(p));

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  if (typeof window !== 'undefined') {
    window.localStorage.setItem(BEANS_SEEDED_FLAG, '1');
    if ((backup.gear ?? []).length > 0) {
      window.localStorage.setItem(GEAR_SEEDED_FLAG, '1');
    }
    if ((backup.profiles ?? []).length > 0) {
      window.localStorage.setItem(PROFILES_SEEDED_FLAG, '1');
    }
  }

  const [recipes, beans, brews, gear, profiles] = await Promise.all([
    getAllRecipes(db),
    getAllBeans(db),
    getAllBrews(),
    getAllGear(db),
    getAllProfiles(db),
  ]);

  return { recipes, beans, brews, gear, profiles };
}
