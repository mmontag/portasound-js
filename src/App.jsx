import React from 'react';
import './App.css';
import { parseSysexFile } from './portasound';
import {
  DEFAULT_LAYOUT_KEY,
  DEFAULT_PRESET_ID,
  INIT_PRESET_ID,
  INIT_PRESET_NAME,
  LAYOUT_LIST,
  getLayout,
  getDefaultValues,
  getFactoryPresets,
  findFactoryPreset,
  isFactoryPresetId,
  isPresetDirty,
  loadStore,
  saveStore,
  savePreset,
  deletePreset,
  importSysexVoices,
  toSysexFilename,
} from './presets';
import { PSS480 } from './PSS480';
import { PSSOpll } from './PSSOpll';
import { DSR2000 } from './DSR2000';
import { TestBench } from './TestBench';
import {
  SHARED_PRESET_ID,
  DEFAULT_CHORUS_STATE,
  DEFAULT_PORTAMENTO_STATE,
  encodeUrlSearch,
  decodeUrlSearch,
} from './urlState';
import { ConfirmDialog } from './ConfirmDialog';
import { PianoKeyboard } from './PianoKeyboard';
import {
  BuiltinSynth,
  BUILTIN_SYNTH_ID,
  LIVE_USER_CHANNEL,
  getChipInfoForLayout,
} from './synth/BuiltinSynth';
import {
  DemoMidiPlayer,
  parseMidiArrayBuffer,
  detectMultitimbral,
  detectLeadChannel,
} from './synth/DemoMidiPlayer';
import {
  DEMO_SONGS,
  DEFAULT_DEMO_SONG_ID,
  DROPPED_DEMO_SONG_ID,
  getDemoSong,
  formatDroppedMidiName,
} from './synth/demoSongs';

const MIDI_OUTPUT_ID_KEY = 'midiOutputId';
const DEMO_SONG_ID_KEY = 'demoSongId';
const URL_SYNC_DEBOUNCE_MS = 250;

function valuesEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

const LAYOUT_COMPONENTS = {
  pss480: PSS480,
  pss270: PSSOpll,
  pss140: PSSOpll,
  dsr2000: DSR2000,
  testbench: TestBench,
};

class App extends React.Component {
  constructor(props) {
    super(props);

    this.midiAccess = null; // WebMIDI object for internal access to MIDI devices
    this.midiInputListeners = [];
    this.fileInputRef = React.createRef();
    this.statusTimer = null;
    this.urlSyncTimer = null;
    this.demoBufferCache = new Map();
    this.demoPlayToken = 0;
    this.dragDepth = 0;
    this.demoNoteCounts = new Map();
    this.externalNoteCounts = new Map();

    let initialDemoSongId = DEFAULT_DEMO_SONG_ID;
    try {
      const storedDemoSongId = localStorage.getItem(DEMO_SONG_ID_KEY);
      if (storedDemoSongId && DEMO_SONGS.some((s) => s.id === storedDemoSongId)) {
        initialDemoSongId = storedDemoSongId;
      }
    } catch {
      // Ignore storage failures
    }

    const { store, migratedCount, error } = loadStore();
    const urlState =
      typeof window !== 'undefined' ? decodeUrlSearch(window.location.search) : null;

    // Active model/preset comes from the URL (or clean defaults on '/'), never from localStorage;
    // localStorage only persists the User Presets library and device-local preferences.
    let layoutKey = DEFAULT_LAYOUT_KEY;
    const activePresetByLayout = Object.fromEntries(
      LAYOUT_LIST.map((l) => [
        l.key,
        l.key === DEFAULT_LAYOUT_KEY ? DEFAULT_PRESET_ID : INIT_PRESET_ID,
      ])
    );
    let sharedPreset = null;
    let initialValues = null;
    let chorus = { ...DEFAULT_CHORUS_STATE };
    let portamento = { ...DEFAULT_PORTAMENTO_STATE };

    let statusMessage = '';
    let statusIsError = false;
    if (error) {
      statusMessage = error;
      statusIsError = true;
    } else if (migratedCount > 0) {
      statusMessage = `Migrated ${migratedCount} saved preset${migratedCount === 1 ? '' : 's'} from previous version.`;
    }

    if (urlState) {
      layoutKey = urlState.layoutKey;
      if (urlState.chorus) chorus = urlState.chorus;
      if (urlState.portamento) portamento = urlState.portamento;

      if (urlState.factoryPresetId) {
        const factory = findFactoryPreset(layoutKey, urlState.factoryPresetId);
        activePresetByLayout[layoutKey] = factory ? factory.id : INIT_PRESET_ID;
        initialValues = urlState.values
          ? urlState.values.slice()
          : factory
          ? factory.values.slice()
          : getDefaultValues(layoutKey);
      } else if (urlState.values) {
        const localPresets = store.presets[layoutKey] || [];
        const localMatch = localPresets.find(
          (p) =>
            valuesEqual(p.values, urlState.values) &&
            (!urlState.name || p.name.toLowerCase() === urlState.name.toLowerCase())
        );
        if (localMatch) {
          activePresetByLayout[layoutKey] = localMatch.id;
          initialValues = localMatch.values.slice();
        } else {
          const sharedName = urlState.name || 'Shared Patch';
          sharedPreset = {
            id: SHARED_PRESET_ID,
            layoutKey,
            name: sharedName,
            values: urlState.values.slice(),
          };
          activePresetByLayout[layoutKey] = SHARED_PRESET_ID;
          initialValues = urlState.values.slice();
          if (!statusIsError) {
            statusMessage = `Loaded shared preset "${sharedName}" (click Save As to keep).`;
          }
        }
      }
    }

    if (!initialValues) {
      const activePresetId = activePresetByLayout[layoutKey] || INIT_PRESET_ID;
      const activeFactory = findFactoryPreset(layoutKey, activePresetId);
      const savedPreset = activeFactory
        ? null
        : (store.presets[layoutKey] || []).find((p) => p.id === activePresetId) || null;
      const initialPreset = activeFactory || savedPreset;
      initialValues = initialPreset
        ? initialPreset.values.slice()
        : getDefaultValues(layoutKey);
    }

    this.builtinSynth = new BuiltinSynth();
    this.builtinSynth.setLayout(layoutKey, initialValues);
    this.builtinSynth.setSymphonic(chorus.symphonic);
    this.builtinSynth.setSymphonicRate(chorus.symphonicRate);
    this.builtinSynth.setSymphonicDepth(chorus.symphonicDepth);
    this.builtinSynth.setUnison(chorus.unison);
    this.builtinSynth.setUnisonDetune(chorus.unisonDetune);
    this.builtinSynth.setPortamento(portamento.enabled);
    this.builtinSynth.setPortamentoTime(portamento.time);

    this.demoPlayer = new DemoMidiPlayer({
      onNoteOn: this.handleDemoNoteOn,
      onNoteOff: this.handleDemoNoteOff,
      onEnded: this.handleDemoEnded,
    });
    this.demoPlayer.setTarget(this.builtinSynth, {
      filterDrums: true,
      allowProgramChange: false,
    });

    this.state = {
      midiOutputs: [], // For UI/display only; midiAccess.outputs converted to array
      midiOutputId: '', // Optional hardware MIDI output ('' = None)
      layoutKey,
      presetsByLayout: store.presets,
      activePresetByLayout,
      sharedPreset,
      workingValues: initialValues,
      statusMessage,
      statusIsError,
      confirmDialog: null,
      demoPlaying: false,
      demoSongId: initialDemoSongId,
      droppedDemoSong: null,
      isDragOver: false,
      demoActiveNotes: new Set(),
      externalActiveNotes: new Set(),
      chorus,
      portamento,
    };
  }

  componentDidMount() {
    if (navigator.requestMIDIAccess) {
      navigator
        .requestMIDIAccess({ sysex: true })
        .then(this.onMIDISuccess)
        .catch((err) => {
          console.warn('WebMIDI access unavailable:', err);
        });
    }
    window.addEventListener('dragenter', this.handleWindowDragEnter);
    window.addEventListener('dragover', this.handleWindowDragOver);
    window.addEventListener('dragleave', this.handleWindowDragLeave);
    window.addEventListener('drop', this.handleWindowDrop);
    window.addEventListener('blur', this.handleWindowDragReset);
    window.addEventListener('keydown', this.handleWindowDragKeyDown);
    window.addEventListener('keydown', this.handlePresetHotkey);
    this.scheduleStatusClear();
  }

  componentDidUpdate(prevProps, prevState) {
    if (
      prevState.statusMessage !== this.state.statusMessage ||
      prevState.statusIsError !== this.state.statusIsError
    ) {
      this.scheduleStatusClear();
    }
  }

  componentWillUnmount() {
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    if (this.urlSyncTimer) {
      clearTimeout(this.urlSyncTimer);
      this.urlSyncTimer = null;
    }
    window.removeEventListener('dragenter', this.handleWindowDragEnter);
    window.removeEventListener('dragover', this.handleWindowDragOver);
    window.removeEventListener('dragleave', this.handleWindowDragLeave);
    window.removeEventListener('drop', this.handleWindowDrop);
    window.removeEventListener('blur', this.handleWindowDragReset);
    window.removeEventListener('keydown', this.handleWindowDragKeyDown);
    window.removeEventListener('keydown', this.handlePresetHotkey);
    this.detachMidiInputs();
    if (this.midiAccess) {
      this.midiAccess.onstatechange = null;
    }
    this.demoPlayToken += 1;
    this.demoPlayer.stop();
    this.builtinSynth.dispose();
  }

  scheduleStatusClear = () => {
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    if (this.urlSyncTimer) {
      clearTimeout(this.urlSyncTimer);
      this.urlSyncTimer = null;
    }
    if (this.state.statusMessage && !this.state.statusIsError) {
      this.statusTimer = setTimeout(() => {
        this.statusTimer = null;
        this.setState({ statusMessage: '' });
      }, 3000);
    }
  };

  applyUrlStateNow = () => {
    if (typeof window === 'undefined' || !window.history || !window.history.replaceState) {
      return;
    }
    const { layoutKey, workingValues, chorus, portamento } = this.state;
    const activePresetId = this.getActivePresetId();
    const activePreset = this.getActivePreset();
    const isCustomPreset =
      activePresetId === SHARED_PRESET_ID || !isFactoryPresetId(layoutKey, activePresetId);
    const nextSearch = encodeUrlSearch({
      layoutKey,
      activePresetId,
      activePresetName: activePreset ? activePreset.name : '',
      isCustomPreset,
      isDirty: this.isDirty(),
      workingValues,
      chorus,
      portamento,
    });
    if (window.location.search === nextSearch) return;
    try {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${nextSearch}${window.location.hash}`
      );
    } catch {
      // Ignore History API restrictions
    }
  };

  scheduleUrlSync = (immediate = false) => {
    if (this.urlSyncTimer) {
      clearTimeout(this.urlSyncTimer);
      this.urlSyncTimer = null;
    }
    if (immediate) {
      this.applyUrlStateNow();
      return;
    }
    this.urlSyncTimer = setTimeout(() => {
      this.urlSyncTimer = null;
      this.applyUrlStateNow();
    }, URL_SYNC_DEBOUNCE_MS);
  };

  getActivePresetId = (state = this.state) => {
    return state.activePresetByLayout[state.layoutKey] || INIT_PRESET_ID;
  };

  getSharedPreset = (state = this.state) => {
    return state.sharedPreset && state.sharedPreset.layoutKey === state.layoutKey
      ? state.sharedPreset
      : null;
  };

  getSavedPreset = (state = this.state) => {
    const activeId = this.getActivePresetId(state);
    if (activeId === SHARED_PRESET_ID || isFactoryPresetId(state.layoutKey, activeId)) return null;
    const list = state.presetsByLayout[state.layoutKey] || [];
    return list.find((p) => p.id === activeId) || null;
  };

  getActivePreset = (state = this.state) => {
    const activeId = this.getActivePresetId(state);
    if (activeId === SHARED_PRESET_ID) return this.getSharedPreset(state);
    return findFactoryPreset(state.layoutKey, activeId) || this.getSavedPreset(state);
  };

  isDirty = (state = this.state) => {
    const active = this.getActivePreset(state);
    const baseName = active ? active.name : INIT_PRESET_NAME;
    return isPresetDirty(
      active,
      baseName,
      state.workingValues,
      getDefaultValues(state.layoutKey)
    );
  };

  getMidiOutput = (
    layoutKey = this.state.layoutKey,
    midiOutputId = this.state.midiOutputId
  ) => {
    const layout = getLayout(layoutKey);
    if (!layout.hasHardwareMidi) return null;
    if (!this.midiAccess || !midiOutputId || midiOutputId === BUILTIN_SYNTH_ID) return null;
    return this.midiAccess.outputs.get(midiOutputId) || null;
  };

  sendCurrentSysex = (layoutKey, values, immediate = false, midiOutputOverride = undefined) => {
    const layout = getLayout(layoutKey);
    if (!layout.hasHardwareMidi) return;
    const output =
      midiOutputOverride !== undefined ? midiOutputOverride : this.getMidiOutput(layoutKey);
    if (!output) return;
    if (immediate) {
      layout.sendSysexImmediate(output, values);
    } else {
      layout.sendSysex(output, values);
    }
  };

  syncOutputPatch = (layoutKey, values, { layoutChanged = false } = {}) => {
    if (layoutChanged) {
      this.builtinSynth.setLayout(layoutKey, values);
    } else {
      this.builtinSynth.applyAllParams(layoutKey, values);
    }
    this.sendCurrentSysex(layoutKey, values, true);
  };

  persistStore = (layoutKey, presetsByLayout, activePresetByLayout) => {
    const cleanActive = {};
    for (const [k, v] of Object.entries(activePresetByLayout)) {
      cleanActive[k] = v === SHARED_PRESET_ID ? INIT_PRESET_ID : v;
    }
    const { ok, error } = saveStore({
      activeLayout: layoutKey,
      presets: presetsByLayout,
      activePresetByLayout: cleanActive,
    });
    if (!ok && error) {
      this.setState({ statusMessage: error, statusIsError: true });
    }
  };

  guardUnsavedChanges = (proceed) => {
    if (!this.isDirty()) {
      proceed();
      return;
    }

    const active = this.getActivePreset();
    const label = active ? active.name : INIT_PRESET_NAME;
    this.setState({
      confirmDialog: {
        title: 'Unsaved Changes',
        message: `You have unsaved changes to "${label}". Save before continuing?`,
        actions: [
          { value: 'cancel', label: 'Cancel', variant: 'neutral', safe: true },
          { value: 'discard', label: 'Discard', variant: 'cyan' },
          { value: 'save', label: 'Save', variant: '' },
        ],
        onResolve: (result) => {
          if (result === 'save') {
            this.saveCurrentPreset(() => proceed());
          } else if (result === 'discard') {
            proceed();
          }
        },
      },
    });
  };

  handleDialogResult = (result, inputValue) => {
    const dialog = this.state.confirmDialog;
    this.setState({ confirmDialog: null }, () => {
      if (dialog && typeof dialog.onResolve === 'function') {
        dialog.onResolve(result, inputValue);
      }
    });
  };

  saveCurrentPreset = (afterSave, nameOverride = undefined) => {
    const { layoutKey, presetsByLayout, activePresetByLayout, workingValues } = this.state;
    const activeId = this.getActivePresetId();
    const saved = this.getSavedPreset();
    const active = this.getActivePreset();
    const targetName =
      nameOverride !== undefined
        ? nameOverride
        : saved
        ? saved.name
        : active && active.id !== INIT_PRESET_ID
        ? active.name
        : INIT_PRESET_NAME;
    const currentList = presetsByLayout[layoutKey] || [];
    const effectiveActiveId = activeId === SHARED_PRESET_ID ? INIT_PRESET_ID : activeId;
    const { presets: nextList, savedPreset, created } = savePreset(
      currentList,
      effectiveActiveId,
      targetName,
      workingValues
    );

    const nextPresetsByLayout = { ...presetsByLayout, [layoutKey]: nextList };
    const nextActiveByLayout = { ...activePresetByLayout, [layoutKey]: savedPreset.id };

    this.setState(
      {
        presetsByLayout: nextPresetsByLayout,
        activePresetByLayout: nextActiveByLayout,
        sharedPreset: null,
        workingValues: savedPreset.values.slice(),
        statusMessage: created
          ? `Saved new preset "${savedPreset.name}".`
          : `Saved "${savedPreset.name}".`,
        statusIsError: false,
      },
      () => {
        this.persistStore(layoutKey, nextPresetsByLayout, nextActiveByLayout);
        this.scheduleUrlSync(true);
        if (afterSave) afterSave();
      }
    );
  };

  handleSavePreset = () => {
    const saved = this.getSavedPreset();
    const active = this.getActivePreset();
    const defaultName = saved
      ? saved.name
      : active && active.id !== INIT_PRESET_ID
      ? active.name
      : 'Custom';

    this.setState({
      confirmDialog: {
        title: 'Save Preset',
        message: saved
          ? `Press Enter to overwrite "${saved.name}", or enter a new name to save a copy.`
          : 'Enter a name for the new preset.',
        input: {
          label: 'Preset Name',
          defaultValue: defaultName,
          placeholder: 'Enter preset name',
        },
        actions: [
          { value: 'cancel', label: 'Cancel', variant: 'neutral', safe: true },
          { value: 'save', label: 'Save', variant: '' },
        ],
        onResolve: (result, enteredName) => {
          if (result !== 'save') return;
          this.saveCurrentPreset(undefined, enteredName);
        },
      },
    });
  };

  handleRevertPreset = () => {
    if (!this.isDirty()) return;
    const { layoutKey } = this.state;
    const active = this.getActivePreset();
    const nextName = active ? active.name : INIT_PRESET_NAME;
    const nextValues = active ? active.values.slice() : getDefaultValues(layoutKey);

    this.setState(
      {
        workingValues: nextValues,
        statusMessage: `Reverted "${nextName}".`,
        statusIsError: false,
      },
      () => {
        this.scheduleUrlSync(true);
      }
    );
    this.syncOutputPatch(layoutKey, nextValues);
    if (this.state.demoPlaying) {
      this.builtinSynth.overrideLeadWithLivePatch();
    }
  };

  handleDeletePreset = () => {
    const saved = this.getSavedPreset();
    if (!saved) return;

    this.setState({
      confirmDialog: {
        title: 'Delete Preset',
        message: `Delete "${saved.name}"? This cannot be undone.`,
        actions: [
          { value: 'cancel', label: 'Cancel', variant: 'neutral', safe: true },
          { value: 'delete', label: 'Delete', variant: '' },
        ],
        onResolve: (result) => {
          if (result !== 'delete') return;

          const { layoutKey, presetsByLayout, activePresetByLayout } = this.state;
          const currentList = presetsByLayout[layoutKey] || [];
          const { presets: nextList, nextPresetId, deletedPreset } = deletePreset(
            currentList,
            saved.id
          );
          if (!deletedPreset) return;

          const nextPreset = nextList.find((p) => p.id === nextPresetId) || null;
          const nextValues = nextPreset ? nextPreset.values.slice() : getDefaultValues(layoutKey);
          const nextPresetsByLayout = { ...presetsByLayout, [layoutKey]: nextList };
          const nextActiveByLayout = { ...activePresetByLayout, [layoutKey]: nextPresetId };

          this.setState(
            {
              presetsByLayout: nextPresetsByLayout,
              activePresetByLayout: nextActiveByLayout,
              workingValues: nextValues,
              statusMessage: `Deleted "${deletedPreset.name}".`,
              statusIsError: false,
            },
            () => {
              this.persistStore(layoutKey, nextPresetsByLayout, nextActiveByLayout);
              this.syncOutputPatch(layoutKey, nextValues);
              this.scheduleUrlSync(true);
            }
          );
        },
      },
    });
  };

  selectPresetById = (nextPresetId) => {
    if (nextPresetId === this.getActivePresetId()) return;

    this.guardUnsavedChanges(() => {
      const { layoutKey, presetsByLayout, activePresetByLayout } = this.state;
      const factoryTarget = findFactoryPreset(layoutKey, nextPresetId);
      const list = presetsByLayout[layoutKey] || [];
      const sharedTarget =
        nextPresetId === SHARED_PRESET_ID ? this.getSharedPreset() : null;
      const target =
        sharedTarget || factoryTarget || list.find((p) => p.id === nextPresetId) || null;
      const resolvedId = target ? target.id : INIT_PRESET_ID;
      const nextName = target ? target.name : INIT_PRESET_NAME;
      const nextValues = target ? target.values.slice() : getDefaultValues(layoutKey);
      const nextActiveByLayout = { ...activePresetByLayout, [layoutKey]: resolvedId };

      this.setState(
        {
          activePresetByLayout: nextActiveByLayout,
          sharedPreset: sharedTarget ? this.state.sharedPreset : null,
          workingValues: nextValues,
          statusMessage: `Loaded "${nextName}".`,
          statusIsError: false,
        },
        () => {
          this.persistStore(layoutKey, presetsByLayout, nextActiveByLayout);
          this.syncOutputPatch(layoutKey, nextValues);
          this.scheduleUrlSync(true);
          if (this.state.demoPlaying) {
            this.builtinSynth.overrideLeadWithLivePatch();
          }
        }
      );
    });
  };

  stepPreset = (delta) => {
    const { layoutKey, presetsByLayout } = this.state;
    const shared = this.getSharedPreset();
    const allPresets = [
      ...getFactoryPresets(layoutKey),
      ...(presetsByLayout[layoutKey] || []),
      ...(shared ? [shared] : []),
    ];
    if (allPresets.length <= 1) return;

    const currentId = this.getActivePresetId();
    const currentIndex = allPresets.findIndex((p) => p.id === currentId);
    const startIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex = (((startIndex + delta) % allPresets.length) + allPresets.length) % allPresets.length;
    this.selectPresetById(allPresets[nextIndex].id);
  };

  handlePresetHotkey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector('dialog[open]')) return;

    const target = e.target;
    if (target && target instanceof HTMLElement) {
      if (target.isContentEditable) return;
      const tag = target.tagName;
      if (tag === 'TEXTAREA') return;
      if (tag === 'INPUT' && target.type !== 'range') return;
    }

    if (e.key === '[' || e.code === 'BracketLeft') {
      e.preventDefault();
      this.stepPreset(-1);
    } else if (e.key === ']' || e.code === 'BracketRight') {
      e.preventDefault();
      this.stepPreset(1);
    }
  };

  handlePresetChange = (e) => {
    this.selectPresetById(e.target.value);
  };

  handleLayoutChange = (e) => {
    const nextLayoutKey = e.target.value;
    if (nextLayoutKey === this.state.layoutKey) return;

    this.guardUnsavedChanges(() => {
      const { presetsByLayout, activePresetByLayout } = this.state;
      const nextList = presetsByLayout[nextLayoutKey] || [];
      const storedPresetId = activePresetByLayout[nextLayoutKey] || INIT_PRESET_ID;
      const target =
        findFactoryPreset(nextLayoutKey, storedPresetId) ||
        nextList.find((p) => p.id === storedPresetId) ||
        null;
      const resolvedId = target ? target.id : INIT_PRESET_ID;
      const nextValues = target ? target.values.slice() : getDefaultValues(nextLayoutKey);
      const nextActiveByLayout = { ...activePresetByLayout, [nextLayoutKey]: resolvedId };

      this.setState(
        {
          layoutKey: nextLayoutKey,
          activePresetByLayout: nextActiveByLayout,
          sharedPreset: null,
          workingValues: nextValues,
          statusMessage: '',
          statusIsError: false,
        },
        () => {
          this.persistStore(nextLayoutKey, presetsByLayout, nextActiveByLayout);
          this.syncOutputPatch(nextLayoutKey, nextValues, { layoutChanged: true });
          this.scheduleUrlSync(true);
        }
      );
    });
  };

  handleExportSysex = () => {
    const { layoutKey, workingValues } = this.state;
    const active = this.getActivePreset();
    const layout = getLayout(layoutKey);
    const bytes = Uint8Array.from(layout.buildSysex(workingValues));
    const filename = toSysexFilename(active ? active.name : INIT_PRESET_NAME);
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    this.setState({
      statusMessage: `Exported "${filename}" (${bytes.length} bytes).`,
      statusIsError: false,
    });
  };

  handleImportClick = () => {
    if (this.fileInputRef.current) {
      this.fileInputRef.current.click();
    }
  };

  handleImportFileChange = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    await this.importSysexFile(file);
  };

  importSysexFile = async (file) => {
    let parsed;
    try {
      const buffer = await file.arrayBuffer();
      parsed = parseSysexFile(buffer, this.state.layoutKey);
    } catch (err) {
      this.setState({
        statusMessage: `Import failed: ${err.message}`,
        statusIsError: true,
      });
      return;
    }

    this.guardUnsavedChanges(() => {
      const { layoutKey: prevLayoutKey, presetsByLayout, activePresetByLayout } = this.state;
      const targetLayoutKey = parsed.layoutKey;
      const targetLayout = getLayout(targetLayoutKey);
      const currentList = presetsByLayout[targetLayoutKey] || [];
      const { presets: nextList, importedPresets } = importSysexVoices(
        currentList,
        parsed.voices,
        file.name
      );
      const first = importedPresets[0];
      const nextPresetsByLayout = { ...presetsByLayout, [targetLayoutKey]: nextList };
      const nextActiveByLayout = { ...activePresetByLayout, [targetLayoutKey]: first.id };

      const message =
        importedPresets.length === 1
          ? `Imported "${first.name}" into ${targetLayout.name}.`
          : `Imported ${importedPresets.length} presets into ${targetLayout.name}.`;

      this.setState(
        {
          layoutKey: targetLayoutKey,
          presetsByLayout: nextPresetsByLayout,
          activePresetByLayout: nextActiveByLayout,
          sharedPreset: null,
          workingValues: first.values.slice(),
          statusMessage: message,
          statusIsError: false,
        },
        () => {
          this.persistStore(targetLayoutKey, nextPresetsByLayout, nextActiveByLayout);
          this.syncOutputPatch(targetLayoutKey, first.values, {
            layoutChanged: targetLayoutKey !== prevLayoutKey,
          });
          this.scheduleUrlSync(true);
          if (this.state.demoPlaying) {
            this.builtinSynth.overrideLeadWithLivePatch();
          }
        }
      );
    });
  };

  hasFilesDrag = (e) => {
    const dt = e.dataTransfer;
    if (!dt || !dt.types) return false;
    return Array.from(dt.types).includes('Files');
  };

  handleWindowDragEnter = (e) => {
    if (!this.hasFilesDrag(e)) return;
    e.preventDefault();
    this.dragDepth += 1;
    if (!this.state.isDragOver) {
      this.setState({ isDragOver: true });
    }
  };

  handleWindowDragOver = (e) => {
    if (!this.hasFilesDrag(e)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  handleWindowDragLeave = (e) => {
    if (!this.hasFilesDrag(e)) return;
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0 && this.state.isDragOver) {
      this.setState({ isDragOver: false });
    }
  };

  handleWindowDragReset = () => {
    this.dragDepth = 0;
    if (this.state.isDragOver) {
      this.setState({ isDragOver: false });
    }
  };

  handleWindowDragKeyDown = (e) => {
    if (e.key === 'Escape' && this.state.isDragOver) {
      this.handleWindowDragReset();
    }
  };

  handleWindowDrop = async (e) => {
    if (!this.hasFilesDrag(e)) return;
    e.preventDefault();
    this.dragDepth = 0;
    if (this.state.isDragOver) {
      this.setState({ isDragOver: false });
    }

    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    const name = file.name || '';
    if (/\.syx$/i.test(name)) {
      await this.importSysexFile(file);
    } else if (/\.(mid|midi)$/i.test(name)) {
      await this.handleDroppedMidiFile(file);
    } else {
      this.setState({
        statusMessage: `Unsupported file "${name || 'drop'}". Drop a .mid or .syx file.`,
        statusIsError: true,
      });
    }
  };

  handleDroppedMidiFile = async (file) => {
    try {
      const buffer = await file.arrayBuffer();
      const events = parseMidiArrayBuffer(buffer);
      const hasNotes = events.some((ev) => ev.subtype === 0x9 && (ev.param2 || 0) > 0);
      if (!hasNotes) {
        throw new Error('MIDI file contains no playable notes.');
      }

      const isMultitimbral = detectMultitimbral(events);
      const leadChannel = isMultitimbral ? detectLeadChannel(events) : -1;
      const name = formatDroppedMidiName(file.name);
      const droppedDemoSong = { name, buffer, isMultitimbral, leadChannel };

      this.setState(
        {
          droppedDemoSong,
          demoSongId: DROPPED_DEMO_SONG_ID,
          statusMessage: `Playing "${name}" (${isMultitimbral ? 'Multitimbral' : 'Solo'}).`,
          statusIsError: false,
        },
        () => {
          this.startDemoSong(DROPPED_DEMO_SONG_ID, droppedDemoSong);
        }
      );
    } catch (err) {
      this.setState({
        statusMessage: `MIDI load failed: ${err.message}`,
        statusIsError: true,
      });
    }
  };

  updateMidiOutput = (midiOutputId) => {
    const normalized = !midiOutputId || midiOutputId === BUILTIN_SYNTH_ID ? '' : midiOutputId;
    const rawOutput =
      normalized && this.midiAccess ? this.midiAccess.outputs.get(normalized) || null : null;
    const resolvedId = rawOutput ? normalized : '';

    this.setState({ midiOutputId: resolvedId });

    if (rawOutput && getLayout(this.state.layoutKey).hasHardwareMidi) {
      this.sendCurrentSysex(this.state.layoutKey, this.state.workingValues, true, rawOutput);
    }
  };

  handleMidiOutputChange = (e) => {
    const midiOutputId = e.target.value;
    this.updateMidiOutput(midiOutputId);
    try {
      localStorage.setItem(MIDI_OUTPUT_ID_KEY, midiOutputId);
    } catch {
      // Ignore storage failures
    }
  };

  detachMidiInputs = () => {
    for (const { input, handler } of this.midiInputListeners) {
      input.removeEventListener('midimessage', handler);
    }
    this.midiInputListeners = [];
  };

  attachMidiInputs = (midiAccess) => {
    this.detachMidiInputs();
    for (const entry of midiAccess.inputs) {
      const input = entry[1];
      const handler = (event) => this.handleMidiInputMessage(event);
      input.addEventListener('midimessage', handler);
      this.midiInputListeners.push({ input, handler });
    }
  };

  handleMidiInputMessage = (event) => {
    const data = event.data;
    if (!data || data.length === 0) return;

    // Route live MIDI controller input to LIVE_USER_CHANNEL (ch 15) so it always plays
    // the live editor patch even while a multitimbral demo song occupies channels 0..14.
    const status = data[0];
    if (status >= 0x80 && status <= 0xef) {
      const rerouted = new Uint8Array(data.length);
      rerouted[0] = (status & 0xf0) | LIVE_USER_CHANNEL;
      for (let i = 1; i < data.length; i++) rerouted[i] = data[i];
      this.builtinSynth.send(rerouted);
    } else {
      this.builtinSynth.send(data);
    }

    const statusType = status & 0xf0;
    const note = data[1];
    const vel = data[2] || 0;
    if (statusType === 0x90 && vel > 0) {
      this.externalNoteCounts.set(note, (this.externalNoteCounts.get(note) || 0) + 1);
      this.setState({ externalActiveNotes: new Set(this.externalNoteCounts.keys()) });
    } else if (statusType === 0x80 || (statusType === 0x90 && vel === 0)) {
      const count = (this.externalNoteCounts.get(note) || 1) - 1;
      if (count <= 0) this.externalNoteCounts.delete(note);
      else this.externalNoteCounts.set(note, count);
      this.setState({ externalActiveNotes: new Set(this.externalNoteCounts.keys()) });
    } else if (statusType === 0xb0 && (note === 120 || note === 123)) {
      this.externalNoteCounts.clear();
      this.setState({ externalActiveNotes: new Set() });
    }
  };

  refreshMidiPorts = (midiAccess, initial = false) => {
    const outputs = [];
    for (const entry of midiAccess.outputs) {
      outputs.push(entry[1]);
    }
    this.attachMidiInputs(midiAccess);
    this.setState({ midiOutputs: outputs });

    if (initial) {
      let storedMidiOutputId = '';
      try {
        storedMidiOutputId = localStorage.getItem(MIDI_OUTPUT_ID_KEY) || '';
      } catch {
        // Ignore storage failures
      }

      if (
        storedMidiOutputId &&
        storedMidiOutputId !== BUILTIN_SYNTH_ID &&
        midiAccess.outputs.get(storedMidiOutputId)
      ) {
        this.updateMidiOutput(storedMidiOutputId);
      } else {
        this.updateMidiOutput('');
      }
    } else if (this.state.midiOutputId && !midiAccess.outputs.get(this.state.midiOutputId)) {
      // Clear MIDI Out if the selected hardware MIDI device was unplugged
      this.updateMidiOutput('');
    }
  };

  onMIDISuccess = (midiAccess) => {
    const logMidi = (o) =>
      console.debug(
        `[MIDI ${o.type}] id: ${o.id.padEnd(14, ' ')} ` +
          `manufacturer: ${o.manufacturer.padEnd(20, ' ')} name: ${o.name.padEnd(20, ' ')}`
      );
    for (const entry of midiAccess.inputs) logMidi(entry[1]);
    for (const entry of midiAccess.outputs) logMidi(entry[1]);

    this.midiAccess = midiAccess;
    midiAccess.onstatechange = () => this.refreshMidiPorts(midiAccess, false);
    this.refreshMidiPorts(midiAccess, true);
  };

  handleDemoNoteOn = (note, _vel, ch) => {
    if (ch === 9) return;
    this.demoNoteCounts.set(note, (this.demoNoteCounts.get(note) || 0) + 1);
    this.setState({ demoActiveNotes: new Set(this.demoNoteCounts.keys()) });
  };

  handleDemoNoteOff = (note, ch) => {
    if (ch === 9) return;
    const count = (this.demoNoteCounts.get(note) || 1) - 1;
    if (count <= 0) this.demoNoteCounts.delete(note);
    else this.demoNoteCounts.set(note, count);
    this.setState({ demoActiveNotes: new Set(this.demoNoteCounts.keys()) });
  };

  handleDemoEnded = () => {
    this.builtinSynth.setMultitimbral(false);
    this.demoNoteCounts.clear();
    this.setState({ demoPlaying: false, demoActiveNotes: new Set() });
  };

  resolveSelectedDemoSong = (
    songId = this.state.demoSongId,
    droppedSong = this.state.droppedDemoSong
  ) => {
    if (songId === DROPPED_DEMO_SONG_ID && droppedSong) {
      return {
        id: DROPPED_DEMO_SONG_ID,
        name: droppedSong.name,
        mode: droppedSong.isMultitimbral ? 'multitimbral' : 'solo',
        leadChannel: droppedSong.leadChannel ?? -1,
        buffer: droppedSong.buffer,
      };
    }
    return getDemoSong(songId);
  };

  fetchDemoSongBuffer = async (song) => {
    if (song.buffer) return song.buffer;
    if (!this.demoBufferCache.has(song.url)) {
      const promise = fetch(song.url)
        .then((res) => {
          if (!res.ok) throw new Error(`Failed to fetch demo MIDI (${res.status})`);
          return res.arrayBuffer();
        })
        .catch((err) => {
          this.demoBufferCache.delete(song.url);
          throw err;
        });
      this.demoBufferCache.set(song.url, promise);
    }
    return this.demoBufferCache.get(song.url);
  };

  stopDemoPlayback = () => {
    this.demoPlayToken += 1;
    this.demoPlayer.stop();
    this.builtinSynth.setMultitimbral(false);
    this.demoNoteCounts.clear();
    this.setState({ demoPlaying: false, demoActiveNotes: new Set() });
  };

  startDemoSong = async (songId = this.state.demoSongId, droppedOverride = undefined) => {
    const dropped =
      droppedOverride !== undefined ? droppedOverride : this.state.droppedDemoSong;
    const song = this.resolveSelectedDemoSong(songId, dropped);
    const playToken = ++this.demoPlayToken;

    this.demoPlayer.stop();
    this.demoNoteCounts.clear();

    try {
      await this.builtinSynth.ensureStarted();
      if (playToken !== this.demoPlayToken) return false;
      const isMulti = song.mode === 'multitimbral';
      const leadChannel =
        isMulti && Number.isInteger(song.leadChannel) ? song.leadChannel : -1;
      this.builtinSynth.setMultitimbral(isMulti, { leadChannel });

      const hwOut = this.getMidiOutput();
      const target = hwOut
        ? {
            send: (bytes) => {
              this.builtinSynth.send(bytes);
              hwOut.send(bytes);
            },
          }
        : this.builtinSynth;

      this.demoPlayer.setTarget(target, {
        filterDrums: !isMulti,
        allowProgramChange: isMulti,
      });

      const data = await this.fetchDemoSongBuffer(song);
      if (playToken !== this.demoPlayToken) return false;

      this.demoPlayer.load(data);
      if (this.demoPlayer.play()) {
        this.setState({
          demoPlaying: true,
          demoActiveNotes: new Set(this.demoNoteCounts.keys()),
        });
        return true;
      }

      this.builtinSynth.setMultitimbral(false);
      this.setState({ demoPlaying: false, demoActiveNotes: new Set() });
      return false;
    } catch (err) {
      if (playToken !== this.demoPlayToken) return false;
      this.builtinSynth.setMultitimbral(false);
      this.setState({
        statusMessage: `Demo playback failed: ${err.message}`,
        statusIsError: true,
        demoPlaying: false,
        demoActiveNotes: new Set(),
      });
      return false;
    }
  };

  toggleDemo = async () => {
    if (this.demoPlayer.isPlaying() || this.state.demoPlaying) {
      this.stopDemoPlayback();
      return;
    }
    await this.startDemoSong();
  };

  handleDemoSongChange = (e) => {
    const nextSongId = e.target.value;
    if (nextSongId !== DROPPED_DEMO_SONG_ID) {
      try {
        localStorage.setItem(DEMO_SONG_ID_KEY, nextSongId);
      } catch {
        // Ignore storage failures
      }
    }
    const wasPlaying = this.demoPlayer.isPlaying() || this.state.demoPlaying;
    this.setState({ demoSongId: nextSongId }, () => {
      if (wasPlaying) {
        this.startDemoSong(nextSongId);
      }
    });
  };

  handleKeyboardNoteOn = (note, velocity = 105) => {
    this.builtinSynth.noteOn(note, velocity, LIVE_USER_CHANNEL);
    const output = this.getMidiOutput();
    if (output) output.send([0x90, note & 0x7f, velocity & 0x7f]);
  };

  handleKeyboardNoteOff = (note) => {
    this.builtinSynth.noteOff(note, LIVE_USER_CHANNEL);
    const output = this.getMidiOutput();
    if (output) output.send([0x80, note & 0x7f, 0]);
  };

  handleKeyboardSustain = (on) => {
    const val = on ? 127 : 0;
    this.builtinSynth.controlChange(64, val, LIVE_USER_CHANNEL);
    const output = this.getMidiOutput();
    if (output) output.send([0xb0, 64, val]);
  };

  handleKeyboardAllNotesOff = () => {
    this.builtinSynth.panic();
    const output = this.getMidiOutput();
    if (output) {
      output.send([0xb0, 64, 0]);
      output.send([0xb0, 123, 0]);
    }
    this.externalNoteCounts.clear();
    this.setState({ externalActiveNotes: new Set() });
  };

  handleChorusChange = (key, rawValue) => {
    const limits = {
      symphonic: 1,
      symphonicRate: 40,
      symphonicDepth: 50,
      unison: 1,
      unisonDetune: 50,
    };
    const max = limits[key];
    if (max === undefined) return;
    const value = Math.min(Math.max(Math.round(Number(rawValue) || 0), 0), max);

    const isToggle = key === 'symphonic' || key === 'unison';
    this.setState(
      (prev) => {
        if (prev.chorus[key] === value) return null;
        return { chorus: { ...prev.chorus, [key]: value } };
      },
      () => {
        this.scheduleUrlSync(isToggle);
      }
    );

    if (key === 'symphonic') this.builtinSynth.setSymphonic(value);
    else if (key === 'symphonicRate') this.builtinSynth.setSymphonicRate(value);
    else if (key === 'symphonicDepth') this.builtinSynth.setSymphonicDepth(value);
    else if (key === 'unison') this.builtinSynth.setUnison(value);
    else if (key === 'unisonDetune') this.builtinSynth.setUnisonDetune(value);
  };

  handlePortamentoChange = (key, rawValue) => {
    const limits = { enabled: 1, time: 50 };
    const max = limits[key];
    if (max === undefined) return;
    const value = Math.min(Math.max(Math.round(Number(rawValue) || 0), 0), max);

    const isToggle = key === 'enabled';
    this.setState(
      (prev) => {
        if (prev.portamento[key] === value) return null;
        return { portamento: { ...prev.portamento, [key]: value } };
      },
      () => {
        this.scheduleUrlSync(isToggle);
      }
    );

    if (key === 'enabled') this.builtinSynth.setPortamento(value);
    else if (key === 'time') this.builtinSynth.setPortamentoTime(value);
  };

  handleParamChange = (idx, rawValue) => {
    const { layoutKey, workingValues } = this.state;
    const layout = getLayout(layoutKey);
    const param = layout.params[idx];
    const value = Math.min(Math.max(Number(rawValue), 0), param.range - 1);

    if (value !== workingValues[idx]) {
      const nextValues = workingValues.slice();
      nextValues[idx] = value;
      this.setState({ workingValues: nextValues }, () => {
        this.scheduleUrlSync(false);
      });

      this.builtinSynth.applyParam(layoutKey, idx, value, nextValues);
      if (this.state.demoPlaying) {
        this.builtinSynth.overrideLeadWithLivePatch();
      }
      this.sendCurrentSysex(layoutKey, nextValues, false);
    }
  };

  render() {
    const {
      midiOutputs,
      midiOutputId,
      layoutKey,
      presetsByLayout,
      workingValues,
      statusMessage,
      statusIsError,
      confirmDialog,
      demoPlaying,
      demoSongId,
      droppedDemoSong,
      isDragOver,
      demoActiveNotes,
      externalActiveNotes,
      chorus,
      portamento,
    } = this.state;

    const layout = getLayout(layoutKey);
    const params = layout.params;
    const factoryPresets = getFactoryPresets(layoutKey);
    const userPresets = presetsByLayout[layoutKey] || [];
    const activePresetId = this.getActivePresetId();
    const activePreset = this.getActivePreset();
    const sharedPreset = this.getSharedPreset();
    const savedValues = activePreset ? activePreset.values : getDefaultValues(layoutKey);
    const dirty = this.isDirty();
    const isActiveFactory = isFactoryPresetId(layoutKey, activePresetId);
    const isActiveShared = activePresetId === SHARED_PRESET_ID && Boolean(sharedPreset);
    const canDeletePreset = !isActiveFactory && !isActiveShared;
    const LayoutComponent = LAYOUT_COMPONENTS[layoutKey];
    const chipInfo = getChipInfoForLayout(layoutKey);
    const hasHardwareMidi = Boolean(layout.hasHardwareMidi);
    const activeHardware =
      hasHardwareMidi && midiOutputId
        ? midiOutputs.find((o) => o.id === midiOutputId) || null
        : null;
    const voiceLabel = `${chipInfo.voices}-voice`;
    const keyboardDeviceLabel = activeHardware
      ? `${chipInfo.chipName} · ${voiceLabel} · MIDI: ${activeHardware.name}`
      : `${chipInfo.chipName} · ${voiceLabel}`;

    return (
      <div className="App">
        <div className="app-top">
          <header>
            <a href="/" className="header-logo">
              <img src="/images/portasound-cyan.png" alt="Portasound" />
              <img src="/images/js.png" alt="JS" />
            </a>
            <h1>FM Synthesizer &amp; SysEx Editor for Yamaha PortaSound Keyboards</h1>
          </header>
          <div className={`app-settings${hasHardwareMidi ? ' has-hardware-midi' : ' no-hardware-midi'}`}>
            <div className="app-settings-top">
              <div className="app-settings-model-rows">
                <p className="model-row">
                  <label htmlFor="layout">
                    <span className="label-desktop-only">PortaSound </span>Model:{' '}
                  </label>
                  <select id="layout" value={layoutKey} onChange={this.handleLayoutChange}>
                    {LAYOUT_LIST.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </p>
                <p className={`midi-out-row${hasHardwareMidi ? '' : ' no-hardware-midi'}`}>
                  <label htmlFor="midiOutput">MIDI Out:{' '}</label>
                  <select
                    id="midiOutput"
                    value={hasHardwareMidi ? midiOutputId : ''}
                    disabled={!hasHardwareMidi}
                    onChange={this.handleMidiOutputChange}
                  >
                    {hasHardwareMidi ? (
                      <>
                        <option value="">None</option>
                        {midiOutputs.map((output) => (
                          <option key={output.id} value={output.id}>
                            {output.name}
                          </option>
                        ))}
                      </>
                    ) : (
                      <option value="">None (no hardware MIDI)</option>
                    )}
                  </select>
                </p>
              </div>
              <div className="preset-stepper">
                <span className="preset-stepper-arrow" aria-hidden="true">
                  <svg viewBox="0 0 12 8" width="12" height="8"><polygon points="0,0 12,0 6,8" fill="currentColor" /></svg>
                </span>
                <span className="preset-stepper-title label">Preset</span>
                <span className="preset-stepper-arrow" aria-hidden="true">
                  <svg viewBox="0 0 12 8" width="12" height="8"><polygon points="6,0 12,8 0,8" fill="currentColor" /></svg>
                </span>
                <div className="button-container preset-stepper-dec">
                  <button
                    type="button"
                    className="cyan"
                    title="Previous Preset ([)"
                    onClick={() => this.stepPreset(-1)}
                  />
                </div>
                <div className="button-container preset-stepper-inc">
                  <button
                    type="button"
                    className="cyan"
                    title="Next Preset (])"
                    onClick={() => this.stepPreset(1)}
                  />
                </div>
              </div>
            </div>
            <p className="preset-row">
              <span className="preset-select-wrap">
                <label htmlFor="preset">
                  Preset<span className="label-desktop-only"> Memory</span>:{' '}
                </label>
                <select id="preset" value={activePresetId} onChange={this.handlePresetChange}>
                  <optgroup label="Factory">
                    {factoryPresets.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.name}
                        {preset.id === activePresetId && dirty ? ' *' : ''}
                      </option>
                    ))}
                  </optgroup>
                  {userPresets.length > 0 && (
                    <optgroup label="User Presets">
                      {userPresets.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.name}
                          {preset.id === activePresetId && dirty ? ' *' : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {sharedPreset && (
                    <optgroup label="Shared">
                      <option value={sharedPreset.id}>
                        {sharedPreset.name}
                        {isActiveShared && dirty ? ' *' : ''}
                      </option>
                    </optgroup>
                  )}
                </select>
              </span>{' '}
              <span className={`preset-actions${canDeletePreset ? ' has-delete' : ''}`}>
                <button
                  type="button"
                  className="box-button cyan"
                  onClick={this.handleSavePreset}
                >
                  Save As
                </button>
                {canDeletePreset && (
                  <button
                    type="button"
                    className="box-button"
                    onClick={this.handleDeletePreset}
                  >
                    Delete
                  </button>
                )}
                <button
                  type="button"
                  className="box-button"
                  onClick={this.handleRevertPreset}
                >
                  Revert
                </button>
                <span className="preset-actions-divider" aria-hidden="true" />
                <button
                  type="button"
                  className="box-button neutral"
                  onClick={this.handleExportSysex}
                >
                  Export syx
                </button>
                <button
                  type="button"
                  className="box-button neutral"
                  onClick={this.handleImportClick}
                >
                  Import syx
                </button>
              </span>
              <input
                ref={this.fileInputRef}
                type="file"
                accept=".syx,application/octet-stream"
                hidden
                onChange={this.handleImportFileChange}
              />
            </p>
            <p className="demo-row">
              <label htmlFor="demoSong">
                Demo<span className="label-desktop-only"> Song</span>:{' '}
              </label>
              <select id="demoSong" value={demoSongId} onChange={this.handleDemoSongChange}>
                {Array.from(new Set(DEMO_SONGS.map((song) => song.category))).map((category) => (
                  <optgroup key={category} label={category}>
                    {DEMO_SONGS.filter((song) => song.category === category).map((song) => (
                      <option key={song.id} value={song.id}>
                        {song.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
                {droppedDemoSong && (
                  <optgroup label="Dropped">
                    <option value={DROPPED_DEMO_SONG_ID}>
                      {droppedDemoSong.name} ({droppedDemoSong.isMultitimbral ? 'Multi' : 'Solo'})
                    </option>
                  </optgroup>
                )}
              </select>{' '}
              <button
                type="button"
                className="box-button yellow"
                onClick={this.toggleDemo}
                aria-pressed={demoPlaying}
              >
                {demoPlaying ? 'Stop' : 'Play'}
              </button>
              <span className="demo-drop-hint">or drop .mid / .syx</span>
            </p>
            <p
              role="status"
              aria-live="polite"
              className={`preset-status ${statusIsError ? 'error' : ''}`.trim()}
            >
              {statusMessage}
            </p>
          </div>
        </div>
        {workingValues.length === params.length && (
          <LayoutComponent
            params={params}
            values={workingValues}
            savedValues={savedValues}
            handleParamChange={this.handleParamChange}
            toggleDemo={this.toggleDemo}
            demoPlaying={demoPlaying}
            chorus={chorus}
            onChorusChange={this.handleChorusChange}
            portamento={portamento}
            onPortamentoChange={this.handlePortamentoChange}
          />
        )}
        <PianoKeyboard
          deviceLabel={keyboardDeviceLabel}
          isBuiltinSynth={true}
          externalActiveNotes={externalActiveNotes}
          demoActiveNotes={demoActiveNotes}
          onNoteOn={this.handleKeyboardNoteOn}
          onNoteOff={this.handleKeyboardNoteOff}
          onSustainChange={this.handleKeyboardSustain}
          onAllNotesOff={this.handleKeyboardAllNotesOff}
        />
        <ConfirmDialog config={confirmDialog} onResult={this.handleDialogResult} />
        {isDragOver && (
          <div className="midi-drop-overlay" aria-hidden="true">
            <div className="midi-drop-overlay-box">
              <div className="midi-drop-overlay-title">Drop .mid to play or .syx to import</div>
              <div className="midi-drop-overlay-sub">
                MIDI files trim leading silence and auto-detect multitimbral voices
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
}

export default App;
