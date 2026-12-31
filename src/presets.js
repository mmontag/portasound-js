import {
  buildSysexPss480,
  buildSysexDsr2000,
  buildSysexTestBench,
  buildSysexOpll,
  sendSysexPss480,
  sendSysexPss480Immediate,
  sendSysexDsr2000,
  sendSysexDsr2000Immediate,
  sendSysexTestBench,
  sendSysexTestBenchImmediate,
  sendSysexOpll,
  sendSysexOpllImmediate,
  paramsPss480,
  paramsDsr2000,
  paramsTestBench,
  paramsOpll,
} from './portasound.js';
import { DSR2000_FACTORY_PRESETS } from './dsr2000Presets.js';
import { PSS480_FACTORY_PRESETS } from './pss480Presets.js';
import { PSS140_FACTORY_PRESETS } from './pss140Presets.js';
import { PSS270_FACTORY_PRESETS } from './pss270Presets.js';

export const STORE_KEY = 'portasound_presets_v2';
export const STORE_VERSION = 2;
export const LEGACY_LAYOUT_KEY = 'parameterLayout';
export const INIT_PRESET_ID = 'init';
export const INIT_PRESET_NAME = 'Init';

export const DEFAULT_LAYOUT_KEY = 'pss270';
export const DEFAULT_PRESET_ID = 'factory:pss270:00';

export const LAYOUT_LIST = [
  {
    key: 'pss140',
    legacyIndex: null,
    name: 'Yamaha PSS-140',
    hasHardwareMidi: false,
    params: paramsOpll,
    buildSysex: buildSysexOpll,
    sendSysex: sendSysexOpll,
    sendSysexImmediate: sendSysexOpllImmediate,
  },
  {
    key: 'pss270',
    legacyIndex: null,
    name: 'Yamaha PSS-170/270',
    hasHardwareMidi: false,
    params: paramsOpll,
    buildSysex: buildSysexOpll,
    sendSysex: sendSysexOpll,
    sendSysexImmediate: sendSysexOpllImmediate,
  },
  {
    key: 'pss480',
    legacyIndex: 0,
    name: 'Yamaha PSS-480/580/680/780',
    hasHardwareMidi: true,
    params: paramsPss480,
    buildSysex: buildSysexPss480,
    sendSysex: sendSysexPss480,
    sendSysexImmediate: sendSysexPss480Immediate,
  },
  {
    key: 'dsr2000',
    legacyIndex: 1,
    name: 'Yamaha DSR-1000/2000',
    hasHardwareMidi: true,
    params: paramsDsr2000,
    buildSysex: buildSysexDsr2000,
    sendSysex: sendSysexDsr2000,
    sendSysexImmediate: sendSysexDsr2000Immediate,
  },
  {
    key: 'testbench',
    legacyIndex: 2,
    name: 'Yamaha DSR-2000 Test Bench',
    hasHardwareMidi: true,
    params: paramsTestBench,
    buildSysex: buildSysexTestBench,
    sendSysex: sendSysexTestBench,
    sendSysexImmediate: sendSysexTestBenchImmediate,
  },
];

export const LAYOUTS_BY_KEY = Object.fromEntries(LAYOUT_LIST.map((l) => [l.key, l]));

export function getLayout(layoutKey) {
  return LAYOUTS_BY_KEY[layoutKey] || LAYOUTS_BY_KEY[DEFAULT_LAYOUT_KEY];
}

export function getDefaultValues(layoutKey) {
  return getLayout(layoutKey).params.map((p) => p.value);
}

const FACTORY_PRESETS_BY_LAYOUT = {
  pss480: PSS480_FACTORY_PRESETS.map((p) => ({ ...p, isFactory: true })),
  pss270: PSS270_FACTORY_PRESETS.map((p) => ({ ...p, isFactory: true })),
  pss140: PSS140_FACTORY_PRESETS.map((p) => ({ ...p, isFactory: true })),
  dsr2000: DSR2000_FACTORY_PRESETS.map((p) => ({ ...p, isFactory: true })),
};

export function getFactoryPresets(layoutKey) {
  const initPreset = {
    id: INIT_PRESET_ID,
    name: INIT_PRESET_NAME,
    values: getDefaultValues(layoutKey),
    isFactory: true,
  };
  const extras = FACTORY_PRESETS_BY_LAYOUT[layoutKey] || [];
  return [initPreset, ...extras];
}

export function findFactoryPreset(layoutKey, presetId) {
  if (!presetId) return null;
  if (presetId === INIT_PRESET_ID) {
    return {
      id: INIT_PRESET_ID,
      name: INIT_PRESET_NAME,
      values: getDefaultValues(layoutKey),
      isFactory: true,
    };
  }
  const extras = FACTORY_PRESETS_BY_LAYOUT[layoutKey];
  if (!extras) return null;
  return extras.find((p) => p.id === presetId) || null;
}

export function isFactoryPresetId(layoutKey, presetId) {
  return Boolean(findFactoryPreset(layoutKey, presetId));
}

export function sanitizeValues(values, params) {
  if (!Array.isArray(values) || values.length !== params.length) {
    return null;
  }
  const result = new Array(params.length);
  for (let i = 0; i < params.length; i++) {
    const n = Number(values[i]);
    if (!Number.isFinite(n)) return null;
    result[i] = Math.min(Math.max(Math.round(n), 0), params[i].range - 1);
  }
  return result;
}

export function createPresetId() {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function makeUniqueName(baseName, existingPresets, ignoreId = null) {
  const cleaned = (baseName || '').trim() || 'Custom';
  const taken = new Set(
    existingPresets
      .filter((p) => p.id !== ignoreId)
      .map((p) => p.name.toLowerCase())
  );
  if (!taken.has(cleaned.toLowerCase())) {
    return cleaned;
  }
  let suffix = 2;
  while (taken.has(`${cleaned} (${suffix})`.toLowerCase())) {
    suffix++;
  }
  return `${cleaned} (${suffix})`;
}

export function isPresetDirty(savedPreset, workingName, workingValues, defaultValues) {
  const baseValues = savedPreset ? savedPreset.values : defaultValues;
  const baseName = savedPreset ? savedPreset.name : INIT_PRESET_NAME;
  if ((workingName || '').trim() !== baseName) {
    return true;
  }
  if (!Array.isArray(workingValues) || workingValues.length !== baseValues.length) {
    return true;
  }
  for (let i = 0; i < baseValues.length; i++) {
    if (workingValues[i] !== baseValues[i]) {
      return true;
    }
  }
  return false;
}

export function createEmptyStore() {
  const presets = {};
  const activePresetByLayout = {};
  for (const layout of LAYOUT_LIST) {
    presets[layout.key] = [];
    activePresetByLayout[layout.key] =
      layout.key === DEFAULT_LAYOUT_KEY ? DEFAULT_PRESET_ID : INIT_PRESET_ID;
  }
  return {
    version: STORE_VERSION,
    activeLayout: DEFAULT_LAYOUT_KEY,
    activePresetByLayout,
    presets,
  };
}

function defaultStorage() {
  try {
    return typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function migrateLegacyStorage(storage) {
  const store = createEmptyStore();
  let migratedCount = 0;

  try {
    const rawLayoutIdx = storage.getItem(LEGACY_LAYOUT_KEY);
    if (rawLayoutIdx != null) {
      const idx = parseInt(rawLayoutIdx, 10);
      const match = LAYOUT_LIST.find((l) => l.legacyIndex === idx);
      if (match) {
        store.activeLayout = match.key;
      }
    }
  } catch {
    // Ignore unreadable legacy layout index
  }

  for (const layout of LAYOUT_LIST) {
    if (layout.legacyIndex == null) continue;
    for (let slot = 0; slot < 10; slot++) {
      let raw = null;
      try {
        raw = storage.getItem(`bank_${layout.legacyIndex}_preset_${slot}`);
      } catch {
        continue;
      }
      if (raw == null) continue;
      try {
        const parsed = JSON.parse(raw);
        const sanitized = sanitizeValues(parsed?.values, layout.params);
        if (!sanitized) continue;
        const name = makeUniqueName(
          typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : `Preset ${slot}`,
          store.presets[layout.key]
        );
        store.presets[layout.key].push({
          id: createPresetId(),
          name,
          values: sanitized,
          updatedAt: Date.now(),
        });
        migratedCount++;
      } catch {
        // Skip corrupt legacy slot
      }
    }
  }

  return { store, migratedCount };
}

function normalizeStore(raw) {
  const store = createEmptyStore();
  if (!raw || typeof raw !== 'object') return store;

  if (typeof raw.activeLayout === 'string' && LAYOUTS_BY_KEY[raw.activeLayout]) {
    store.activeLayout = raw.activeLayout;
  }

  for (const layout of LAYOUT_LIST) {
    const rawList = raw.presets?.[layout.key];
    if (Array.isArray(rawList)) {
      const seenIds = new Set();
      for (const item of rawList) {
        if (!item || typeof item !== 'object') continue;
        const sanitized = sanitizeValues(item.values, layout.params);
        if (!sanitized) continue;
        const id =
          typeof item.id === 'string' &&
          item.id &&
          !isFactoryPresetId(layout.key, item.id) &&
          !seenIds.has(item.id)
            ? item.id
            : createPresetId();
        seenIds.add(id);
        const name =
          typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Untitled';
        store.presets[layout.key].push({
          id,
          name,
          values: sanitized,
          updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : Date.now(),
        });
      }
    }

    const storedActive = raw.activePresetByLayout?.[layout.key];
    if (
      typeof storedActive === 'string' &&
      (isFactoryPresetId(layout.key, storedActive) ||
        store.presets[layout.key].some((p) => p.id === storedActive))
    ) {
      store.activePresetByLayout[layout.key] = storedActive;
    }
  }

  return store;
}

export function loadStore(storage = defaultStorage()) {
  if (!storage) {
    return { store: createEmptyStore(), migratedCount: 0, error: null };
  }

  try {
    const raw = storage.getItem(STORE_KEY);
    if (raw != null) {
      const parsed = JSON.parse(raw);
      return { store: normalizeStore(parsed), migratedCount: 0, error: null };
    }
  } catch (err) {
    return {
      store: createEmptyStore(),
      migratedCount: 0,
      error: `Could not read saved presets from storage: ${err.message}`,
    };
  }

  const { store, migratedCount } = migrateLegacyStorage(storage);
  if (migratedCount > 0) {
    saveStore(store, storage);
  }
  return { store, migratedCount, error: null };
}

export function saveStore(store, storage = defaultStorage()) {
  if (!storage) {
    return { ok: false, error: 'Browser storage is unavailable.' };
  }
  try {
    storage.setItem(STORE_KEY, JSON.stringify({ ...store, version: STORE_VERSION }));
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: `Could not save presets to storage: ${err.message}` };
  }
}

export function savePreset(presets, activePresetId, rawName, values) {
  const trimmed = (rawName || '').trim();
  const now = Date.now();

  if (activePresetId !== INIT_PRESET_ID) {
    const existing = presets.find((p) => p.id === activePresetId);
    if (existing && (!trimmed || trimmed.toLowerCase() === existing.name.toLowerCase())) {
      const savedPreset = {
        ...existing,
        name: trimmed || existing.name,
        values: values.slice(),
        updatedAt: now,
      };
      return {
        presets: presets.map((p) => (p.id === activePresetId ? savedPreset : p)),
        savedPreset,
        created: false,
      };
    }
  }

  const { presets: nextPresets, savedPreset } = savePresetAs(presets, trimmed, values);
  return {
    presets: nextPresets,
    savedPreset,
    created: true,
  };
}

export function savePresetAs(presets, rawName, values) {
  const trimmed = (rawName || '').trim();
  const baseName = !trimmed || trimmed.toLowerCase() === INIT_PRESET_NAME.toLowerCase()
    ? 'Custom'
    : trimmed;
  const savedPreset = {
    id: createPresetId(),
    name: makeUniqueName(baseName, presets),
    values: values.slice(),
    updatedAt: Date.now(),
  };
  return {
    presets: [...presets, savedPreset],
    savedPreset,
  };
}

export function deletePreset(presets, presetId) {
  const index = presets.findIndex((p) => p.id === presetId);
  if (index === -1) {
    return { presets, nextPresetId: INIT_PRESET_ID, deletedPreset: null };
  }
  const deletedPreset = presets[index];
  const nextPresets = [...presets.slice(0, index), ...presets.slice(index + 1)];
  let nextPresetId = INIT_PRESET_ID;
  if (nextPresets.length > 0) {
    const nextIdx = Math.min(index, nextPresets.length - 1);
    nextPresetId = nextPresets[nextIdx].id;
  }
  return { presets: nextPresets, nextPresetId, deletedPreset };
}

export function importSysexVoices(presets, voices, rawBaseName) {
  const baseName = (rawBaseName || '').replace(/\.syx$/i, '').trim() || 'Imported';
  let nextPresets = presets.slice();
  const importedPresets = [];
  const now = Date.now();
  const padWidth = voices.length >= 10 ? String(voices.length).length : 2;

  voices.forEach((voice, i) => {
    const label =
      voices.length === 1
        ? baseName
        : `${baseName} #${String(i + 1).padStart(padWidth, '0')}`;
    const preset = {
      id: createPresetId(),
      name: makeUniqueName(label, nextPresets),
      values: voice.values.slice(),
      updatedAt: now,
    };
    nextPresets.push(preset);
    importedPresets.push(preset);
  });

  return { presets: nextPresets, importedPresets };
}

export function toSysexFilename(presetName) {
  const slug = (presetName || 'preset')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'preset'}.syx`;
}
