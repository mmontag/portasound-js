import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSysexFile } from '../src/portasound.js';
import {
  INIT_PRESET_ID,
  INIT_PRESET_NAME,
  STORE_KEY,
  LEGACY_LAYOUT_KEY,
  getDefaultValues,
  getFactoryPresets,
  findFactoryPreset,
  isFactoryPresetId,
  isPresetDirty,
  loadStore,
  saveStore,
  savePreset,
  savePresetAs,
  deletePreset,
  importSysexVoices,
  toSysexFilename,
} from '../src/presets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val)),
    removeItem: (key) => map.delete(key),
    _map: map,
  };
}

describe('Preset store persistence & legacy migration', () => {
  it('migrates legacy parameterLayout and bank_*_preset_* entries into v2 store', () => {
    const pssDefaults = getDefaultValues('pss480');
    const dsrDefaults = getDefaultValues('dsr2000');
    pssDefaults[5] = 42;
    dsrDefaults[0] = 3;

    const storage = createMemoryStorage({
      [LEGACY_LAYOUT_KEY]: '1',
      bank_0_preset_0: JSON.stringify({ name: 'Brass Lead', values: pssDefaults }),
      bank_0_preset_1: JSON.stringify({ name: 'Wrong Length', values: [1, 2, 3] }),
      bank_0_preset_2: '{not valid json',
      bank_1_preset_4: JSON.stringify({ name: 'DX Bell', values: dsrDefaults }),
    });

    const { store, migratedCount, error } = loadStore(storage);
    assert.equal(error, null);
    assert.equal(migratedCount, 2);
    assert.equal(store.activeLayout, 'dsr2000');
    assert.equal(store.presets.pss480.length, 1);
    assert.equal(store.presets.pss480[0].name, 'Brass Lead');
    assert.deepEqual(store.presets.pss480[0].values, pssDefaults);
    assert.equal(store.presets.dsr2000.length, 1);
    assert.equal(store.presets.dsr2000[0].name, 'DX Bell');
    assert.deepEqual(store.presets.dsr2000[0].values, dsrDefaults);
    assert.ok(storage.getItem(STORE_KEY), 'migrated store should be persisted under v2 key');
  });

  it('recovers gracefully from corrupt v2 storage JSON and write failures', () => {
    const corrupt = createMemoryStorage({ [STORE_KEY]: '{broken' });
    const loaded = loadStore(corrupt);
    assert.ok(loaded.error);
    assert.equal(loaded.store.activeLayout, 'pss480');
    assert.deepEqual(loaded.store.presets.pss480, []);

    const throwingStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const res = saveStore(loaded.store, throwingStorage);
    assert.equal(res.ok, false);
    assert.match(res.error, /QuotaExceededError/);
  });
});

describe('Preset CRUD and derived dirty state', () => {
  it('overwrites on same name and creates a new preset on different name or from Init', () => {
    const defaults = getDefaultValues('pss480');
    const edited = defaults.slice();
    edited[5] = 77;

    // Saving from Init with default "Init" name creates "Custom"
    const r1 = savePreset([], INIT_PRESET_ID, INIT_PRESET_NAME, edited);
    assert.equal(r1.created, true);
    assert.equal(r1.savedPreset.name, 'Custom');
    assert.equal(r1.presets.length, 1);

    // Same name overwrites the selected user preset in place
    const edited2 = edited.slice();
    edited2[6] = 55;
    const r2 = savePreset(r1.presets, r1.savedPreset.id, 'Custom', edited2);
    assert.equal(r2.created, false);
    assert.equal(r2.presets.length, 1);
    assert.equal(r2.savedPreset.id, r1.savedPreset.id);
    assert.equal(r2.savedPreset.values[6], 55);

    // Different name creates a new preset without modifying the original
    const r3 = savePreset(r2.presets, r2.savedPreset.id, 'Warm Pad', edited2);
    assert.equal(r3.created, true);
    assert.equal(r3.presets.length, 2);
    assert.equal(r3.savedPreset.name, 'Warm Pad');
    assert.equal(r3.presets[0].name, 'Custom');

    // Entering a different existing preset's name auto-suffixes instead of clobbering it
    const r4 = savePreset(r3.presets, r3.savedPreset.id, 'Custom', edited2);
    assert.equal(r4.created, true);
    assert.equal(r4.savedPreset.name, 'Custom (2)');

    // Blank name overwrites existing preset keeping its name
    const r5 = savePreset(r4.presets, r3.savedPreset.id, '   ', edited2);
    assert.equal(r5.created, false);
    assert.equal(r5.savedPreset.name, 'Warm Pad');
  });

  it('deduplicates names on Save As', () => {
    const defaults = getDefaultValues('pss480');
    const r1 = savePresetAs([], 'Acid Bass', defaults);
    const r2 = savePresetAs(r1.presets, 'Acid Bass', defaults);
    const r3 = savePresetAs(r2.presets, 'Acid Bass', defaults);
    assert.deepEqual(
      r3.presets.map((p) => p.name),
      ['Acid Bass', 'Acid Bass (2)', 'Acid Bass (3)']
    );
  });

  it('deletes presets and picks neighbor or Init fallback', () => {
    const defaults = getDefaultValues('pss480');
    const r1 = savePresetAs([], 'One', defaults);
    const r2 = savePresetAs(r1.presets, 'Two', defaults);
    const r3 = savePresetAs(r2.presets, 'Three', defaults);

    const d1 = deletePreset(r3.presets, r2.savedPreset.id);
    assert.equal(d1.deletedPreset.name, 'Two');
    assert.equal(d1.nextPresetId, r3.savedPreset.id);

    const d2 = deletePreset(d1.presets, r3.savedPreset.id);
    assert.equal(d2.nextPresetId, r1.savedPreset.id);

    const d3 = deletePreset(d2.presets, r1.savedPreset.id);
    assert.equal(d3.presets.length, 0);
    assert.equal(d3.nextPresetId, INIT_PRESET_ID);
  });

  it('derives isDirty accurately for values and names', () => {
    const defaults = getDefaultValues('pss480');
    assert.equal(isPresetDirty(null, INIT_PRESET_NAME, defaults, defaults), false);

    const tweaked = defaults.slice();
    tweaked[3] = (tweaked[3] + 1) % 16;
    assert.equal(isPresetDirty(null, INIT_PRESET_NAME, tweaked, defaults), true);

    // Moving slider back clears dirty
    tweaked[3] = defaults[3];
    assert.equal(isPresetDirty(null, INIT_PRESET_NAME, tweaked, defaults), false);

    // Renaming marks dirty
    const saved = { id: 'p1', name: 'Bass', values: defaults };
    assert.equal(isPresetDirty(saved, 'Bass', defaults, defaults), false);
    assert.equal(isPresetDirty(saved, 'Sub Bass', defaults, defaults), true);
    assert.equal(isPresetDirty(saved, '  Bass  ', defaults, defaults), false);
  });

  it('imports single and multi-voice sysex batches with unique names', () => {
    const defaults = getDefaultValues('dsr2000');
    const single = importSysexVoices([], [{ voiceNum: 0, values: defaults }], 'my-patch.syx');
    assert.equal(single.importedPresets.length, 1);
    assert.equal(single.importedPresets[0].name, 'my-patch');

    const batch = importSysexVoices(
      single.presets,
      [
        { voiceNum: 0, values: defaults },
        { voiceNum: 1, values: defaults },
      ],
      'DSR2000_voice_dump.syx'
    );
    assert.deepEqual(
      batch.importedPresets.map((p) => p.name),
      ['DSR2000_voice_dump #01', 'DSR2000_voice_dump #02']
    );
  });

  it('sanitizes exported .syx filenames', () => {
    assert.equal(toSysexFilename('Warm Brass!'), 'warm-brass.syx');
    assert.equal(toSysexFilename('   '), 'preset.syx');
    assert.equal(toSysexFilename('DX_Bell 2'), 'dx_bell-2.syx');
  });

  it('exposes all 40 DSR-2000 factory voices matching DSR2000_voice_dump.syx and persists selection', () => {
    const factoryList = getFactoryPresets('dsr2000');
    assert.equal(factoryList.length, 41); // Init + 40 voices (00..39)
    assert.equal(factoryList[0].id, INIT_PRESET_ID);
    assert.equal(factoryList[1].id, 'factory:dsr2000:00');
    assert.equal(factoryList[1].name, '00 Bright E. Piano');
    assert.equal(factoryList[40].id, 'factory:dsr2000:39');
    assert.equal(factoryList[40].name, '39 Inharmony');

    const dump = parseSysexFile(
      fs.readFileSync(path.join(repoRoot, 'resources', 'DSR2000_voice_dump.syx'))
    );
    assert.equal(dump.voices.length, 40);
    for (let i = 0; i < 40; i++) {
      assert.deepEqual(factoryList[i + 1].values, dump.voices[i].values);
    }

    assert.equal(isFactoryPresetId('dsr2000', 'factory:dsr2000:11'), true);
    assert.equal(isFactoryPresetId('pss480', 'factory:dsr2000:11'), false);

    // Persisting and reloading an active factory preset ID preserves selection
    const storage = createMemoryStorage();
    const { store } = loadStore(storage);
    store.activeLayout = 'dsr2000';
    store.activePresetByLayout.dsr2000 = 'factory:dsr2000:11';
    saveStore(store, storage);

    const reloaded = loadStore(storage);
    assert.equal(reloaded.store.activePresetByLayout.dsr2000, 'factory:dsr2000:11');

    // Saving from a factory preset creates a new User Preset rather than modifying the factory bank
    const vib = findFactoryPreset('dsr2000', 'factory:dsr2000:11');
    const saved = savePreset([], vib.id, vib.name, vib.values);
    assert.equal(saved.created, true);
    assert.equal(saved.savedPreset.name, '11 Vibraphone');
    assert.notEqual(saved.savedPreset.id, vib.id);
  });

  it('exposes all 100 PSS-480/780 factory ROM voices with valid parameter ranges', () => {
    const pssFactory = getFactoryPresets('pss480');
    assert.equal(pssFactory.length, 101); // Init + 100 ROM voices (00..99)
    assert.equal(pssFactory[0].id, INIT_PRESET_ID);
    assert.equal(pssFactory[1].id, 'factory:pss480:00');
    assert.equal(pssFactory[1].name, '00 Piano 1');
    assert.equal(pssFactory[100].id, 'factory:pss480:99');
    assert.equal(pssFactory[100].name, '99 Sine Wave');

    const pssDefaults = getDefaultValues('pss480');
    for (let i = 1; i < pssFactory.length; i++) {
      assert.equal(pssFactory[i].values.length, pssDefaults.length);
    }

    assert.equal(isFactoryPresetId('pss480', 'factory:pss480:91'), true);
    assert.equal(isFactoryPresetId('dsr2000', 'factory:pss480:91'), false);
  });

  it('exposes all 100 PSS-140 and 100 PSS-170/270 OPLL factory voices including Fireworks and Comet', () => {
    const pss140Factory = getFactoryPresets('pss140');
    assert.equal(pss140Factory.length, 101);
    assert.equal(pss140Factory[27].id, 'factory:pss140:26');
    assert.equal(pss140Factory[27].name, '26 Fireworks');

    const pss270Factory = getFactoryPresets('pss270');
    assert.equal(pss270Factory.length, 101);
    assert.equal(pss270Factory[87].id, 'factory:pss270:86');
    assert.equal(pss270Factory[87].name, '86 Comet');
    assert.equal(pss270Factory[88].id, 'factory:pss270:87');
    assert.equal(pss270Factory[88].name, '87 Fireworks');

    const opllDefaults = getDefaultValues('pss270');
    for (const list of [pss140Factory, pss270Factory]) {
      for (let i = 1; i < list.length; i++) {
        assert.equal(list[i].values.length, opllDefaults.length);
      }
    }

    assert.equal(isFactoryPresetId('pss270', 'factory:pss270:86'), true);
    assert.equal(isFactoryPresetId('pss140', 'factory:pss270:86'), false);
  });
});
