import React from 'react';
import './App.css';
import { parseSysexFile } from './portasound';
import {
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
import { DSR2000 } from './DSR2000';
import { TestBench } from './TestBench';
import { ConfirmDialog } from './ConfirmDialog';
import { PianoKeyboard } from './PianoKeyboard';
import { BuiltinSynth, BUILTIN_SYNTH_ID, getChipInfoForLayout } from './synth/BuiltinSynth';
import { DemoMidiPlayer } from './synth/DemoMidiPlayer';

const MIDI_OUTPUT_ID_KEY = 'midiOutputId';
const DEMO_MIDI_URL = '/midi/polkadot.mid';

const LAYOUT_COMPONENTS = {
  pss480: PSS480,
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
    this.demoBufferPromise = null;
    this.demoNoteCounts = new Map();
    this.externalNoteCounts = new Map();

    const { store, migratedCount, error } = loadStore();
    const layoutKey = store.activeLayout;
    const activePresetId = store.activePresetByLayout[layoutKey] || INIT_PRESET_ID;
    const activeFactory = findFactoryPreset(layoutKey, activePresetId);
    const savedPreset = activeFactory
      ? null
      : (store.presets[layoutKey] || []).find((p) => p.id === activePresetId) || null;
    const initialPreset = activeFactory || savedPreset;
    const initialValues = initialPreset
      ? initialPreset.values.slice()
      : getDefaultValues(layoutKey);

    this.builtinSynth = new BuiltinSynth();
    this.builtinSynth.setLayout(layoutKey, initialValues);

    this.demoPlayer = new DemoMidiPlayer({
      onNoteOn: this.handleDemoNoteOn,
      onNoteOff: this.handleDemoNoteOff,
      onEnded: this.handleDemoEnded,
    });
    this.demoPlayer.setTarget(this.builtinSynth, { singleTimbre: true });

    let statusMessage = '';
    let statusIsError = false;
    if (error) {
      statusMessage = error;
      statusIsError = true;
    } else if (migratedCount > 0) {
      statusMessage = `Migrated ${migratedCount} saved preset${migratedCount === 1 ? '' : 's'} from previous version.`;
    }

    this.state = {
      midiOutputs: [], // For UI/display only; midiAccess.outputs converted to array
      midiOutputId: BUILTIN_SYNTH_ID,
      layoutKey,
      presetsByLayout: store.presets,
      activePresetByLayout: store.activePresetByLayout,
      workingValues: initialValues,
      statusMessage,
      statusIsError,
      confirmDialog: null,
      demoPlaying: false,
      demoActiveNotes: new Set(),
      externalActiveNotes: new Set(),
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
    this.detachMidiInputs();
    if (this.midiAccess) {
      this.midiAccess.onstatechange = null;
    }
    this.demoPlayer.stop();
    this.builtinSynth.dispose();
  }

  scheduleStatusClear = () => {
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    if (this.state.statusMessage && !this.state.statusIsError) {
      this.statusTimer = setTimeout(() => {
        this.statusTimer = null;
        this.setState({ statusMessage: '' });
      }, 3000);
    }
  };

  isBuiltinSynthActive = (midiOutputId = this.state.midiOutputId) => {
    return midiOutputId === BUILTIN_SYNTH_ID;
  };

  getActivePresetId = (state = this.state) => {
    return state.activePresetByLayout[state.layoutKey] || INIT_PRESET_ID;
  };

  getSavedPreset = (state = this.state) => {
    const activeId = this.getActivePresetId(state);
    if (isFactoryPresetId(state.layoutKey, activeId)) return null;
    const list = state.presetsByLayout[state.layoutKey] || [];
    return list.find((p) => p.id === activeId) || null;
  };

  getActivePreset = (state = this.state) => {
    const activeId = this.getActivePresetId(state);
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

  getMidiOutput = (midiOutputId = this.state.midiOutputId) => {
    if (this.isBuiltinSynthActive(midiOutputId)) return null;
    if (!this.midiAccess || !midiOutputId) return null;
    return this.midiAccess.outputs.get(midiOutputId) || null;
  };

  sendCurrentSysex = (layoutKey, values, immediate = false, midiOutputOverride = undefined) => {
    const layout = getLayout(layoutKey);
    const output = midiOutputOverride !== undefined ? midiOutputOverride : this.getMidiOutput();
    if (!output) return;
    if (immediate) {
      layout.sendSysexImmediate(output, values);
    } else {
      layout.sendSysex(output, values);
    }
  };

  syncOutputPatch = (layoutKey, values, { layoutChanged = false } = {}) => {
    if (this.isBuiltinSynthActive()) {
      if (layoutChanged) {
        this.builtinSynth.setLayout(layoutKey, values);
      } else {
        this.builtinSynth.applyAllParams(layoutKey, values);
      }
    } else {
      this.sendCurrentSysex(layoutKey, values, true);
    }
  };

  persistStore = (layoutKey, presetsByLayout, activePresetByLayout) => {
    const { ok, error } = saveStore({
      activeLayout: layoutKey,
      presets: presetsByLayout,
      activePresetByLayout,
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
    const targetName =
      nameOverride !== undefined ? nameOverride : saved ? saved.name : INIT_PRESET_NAME;
    const currentList = presetsByLayout[layoutKey] || [];
    const { presets: nextList, savedPreset, created } = savePreset(
      currentList,
      activeId,
      targetName,
      workingValues
    );

    const nextPresetsByLayout = { ...presetsByLayout, [layoutKey]: nextList };
    const nextActiveByLayout = { ...activePresetByLayout, [layoutKey]: savedPreset.id };

    this.setState(
      {
        presetsByLayout: nextPresetsByLayout,
        activePresetByLayout: nextActiveByLayout,
        workingValues: savedPreset.values.slice(),
        statusMessage: created
          ? `Saved new preset "${savedPreset.name}".`
          : `Saved "${savedPreset.name}".`,
        statusIsError: false,
      },
      () => {
        this.persistStore(layoutKey, nextPresetsByLayout, nextActiveByLayout);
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

    this.setState({
      workingValues: nextValues,
      statusMessage: `Reverted "${nextName}".`,
      statusIsError: false,
    });
    this.syncOutputPatch(layoutKey, nextValues);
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
            }
          );
        },
      },
    });
  };

  handlePresetChange = (e) => {
    const nextPresetId = e.target.value;
    if (nextPresetId === this.getActivePresetId()) return;

    this.guardUnsavedChanges(() => {
      const { layoutKey, presetsByLayout, activePresetByLayout } = this.state;
      const factoryTarget = findFactoryPreset(layoutKey, nextPresetId);
      const list = presetsByLayout[layoutKey] || [];
      const target = factoryTarget || list.find((p) => p.id === nextPresetId) || null;
      const resolvedId = target ? target.id : INIT_PRESET_ID;
      const nextName = target ? target.name : INIT_PRESET_NAME;
      const nextValues = target ? target.values.slice() : getDefaultValues(layoutKey);
      const nextActiveByLayout = { ...activePresetByLayout, [layoutKey]: resolvedId };

      this.setState(
        {
          activePresetByLayout: nextActiveByLayout,
          workingValues: nextValues,
          statusMessage: `Loaded "${nextName}".`,
          statusIsError: false,
        },
        () => {
          this.persistStore(layoutKey, presetsByLayout, nextActiveByLayout);
          this.syncOutputPatch(layoutKey, nextValues);
        }
      );
    });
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
          workingValues: nextValues,
          statusMessage: '',
          statusIsError: false,
        },
        () => {
          this.persistStore(nextLayoutKey, presetsByLayout, nextActiveByLayout);
          this.syncOutputPatch(nextLayoutKey, nextValues, { layoutChanged: true });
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
          workingValues: first.values.slice(),
          statusMessage: message,
          statusIsError: false,
        },
        () => {
          this.persistStore(targetLayoutKey, nextPresetsByLayout, nextActiveByLayout);
          this.syncOutputPatch(targetLayoutKey, first.values, {
            layoutChanged: targetLayoutKey !== prevLayoutKey,
          });
        }
      );
    });
  };

  updateMidiOutput = (midiOutputId) => {
    const wasPlaying = this.demoPlayer.stop();
    if (wasPlaying) {
      this.demoNoteCounts.clear();
      this.setState({ demoPlaying: false, demoActiveNotes: new Set() });
    }

    const useBuiltin = this.isBuiltinSynthActive(midiOutputId);
    const output = useBuiltin ? null : this.getMidiOutput(midiOutputId);
    const resolvedId = useBuiltin || output ? midiOutputId : BUILTIN_SYNTH_ID;
    const isBuiltin = resolvedId === BUILTIN_SYNTH_ID;

    this.setState({ midiOutputId: resolvedId });

    if (isBuiltin) {
      this.demoPlayer.setTarget(this.builtinSynth, { singleTimbre: true });
      this.builtinSynth.setLayout(this.state.layoutKey, this.state.workingValues);
    } else {
      this.builtinSynth.panic();
      this.demoPlayer.setTarget(output, { singleTimbre: false });
      this.sendCurrentSysex(this.state.layoutKey, this.state.workingValues, true, output);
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
    if (!this.isBuiltinSynthActive()) return;
    const data = event.data;
    if (!data || data.length === 0) return;

    this.builtinSynth.send(data);

    const statusType = data[0] & 0xf0;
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
      let storedMidiOutputId = null;
      try {
        storedMidiOutputId = localStorage.getItem(MIDI_OUTPUT_ID_KEY);
      } catch {
        // Ignore storage failures
      }

      if (storedMidiOutputId === BUILTIN_SYNTH_ID) {
        this.updateMidiOutput(BUILTIN_SYNTH_ID);
      } else if (storedMidiOutputId && midiAccess.outputs.get(storedMidiOutputId)) {
        this.updateMidiOutput(storedMidiOutputId);
      } else {
        this.updateMidiOutput(BUILTIN_SYNTH_ID);
      }
    } else if (
      !this.isBuiltinSynthActive() &&
      !midiAccess.outputs.get(this.state.midiOutputId)
    ) {
      // Fall back to Built-in Synth if the selected hardware MIDI device was unplugged
      this.updateMidiOutput(BUILTIN_SYNTH_ID);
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

  handleDemoNoteOn = (note) => {
    this.demoNoteCounts.set(note, (this.demoNoteCounts.get(note) || 0) + 1);
    this.setState({ demoActiveNotes: new Set(this.demoNoteCounts.keys()) });
  };

  handleDemoNoteOff = (note) => {
    const count = (this.demoNoteCounts.get(note) || 1) - 1;
    if (count <= 0) this.demoNoteCounts.delete(note);
    else this.demoNoteCounts.set(note, count);
    this.setState({ demoActiveNotes: new Set(this.demoNoteCounts.keys()) });
  };

  handleDemoEnded = () => {
    this.demoNoteCounts.clear();
    this.setState({ demoPlaying: false, demoActiveNotes: new Set() });
  };

  toggleDemo = async () => {
    if (this.demoPlayer.isPlaying()) {
      this.demoPlayer.stop();
      this.demoNoteCounts.clear();
      this.setState({ demoPlaying: false, demoActiveNotes: new Set() });
      return;
    }

    try {
      const useBuiltin = this.isBuiltinSynthActive();
      if (useBuiltin) {
        await this.builtinSynth.ensureStarted();
        this.demoPlayer.setTarget(this.builtinSynth, { singleTimbre: true });
      } else {
        const output = this.getMidiOutput();
        if (!output) {
          this.setState({
            statusMessage: 'No active MIDI device selected.',
            statusIsError: true,
          });
          return;
        }
        this.demoPlayer.setTarget(output, { singleTimbre: false });
      }

      if (!this.demoBufferPromise) {
        this.demoBufferPromise = fetch(DEMO_MIDI_URL).then((res) => {
          if (!res.ok) throw new Error(`Failed to fetch demo MIDI (${res.status})`);
          return res.arrayBuffer();
        });
      }
      const data = await this.demoBufferPromise;
      this.demoPlayer.load(data);
      if (this.demoPlayer.play()) {
        this.setState({ demoPlaying: true });
      }
    } catch (err) {
      this.demoBufferPromise = null;
      this.setState({
        statusMessage: `Demo playback failed: ${err.message}`,
        statusIsError: true,
        demoPlaying: false,
      });
    }
  };

  handleKeyboardNoteOn = (note, velocity = 105) => {
    if (this.isBuiltinSynthActive()) {
      this.builtinSynth.noteOn(note, velocity, 0);
    } else {
      const output = this.getMidiOutput();
      if (output) output.send([0x90, note & 0x7f, velocity & 0x7f]);
    }
  };

  handleKeyboardNoteOff = (note) => {
    if (this.isBuiltinSynthActive()) {
      this.builtinSynth.noteOff(note, 0);
    } else {
      const output = this.getMidiOutput();
      if (output) output.send([0x80, note & 0x7f, 0]);
    }
  };

  handleKeyboardSustain = (on) => {
    const val = on ? 127 : 0;
    if (this.isBuiltinSynthActive()) {
      this.builtinSynth.controlChange(64, val, 0);
    } else {
      const output = this.getMidiOutput();
      if (output) output.send([0xb0, 64, val]);
    }
  };

  handleKeyboardAllNotesOff = () => {
    if (this.isBuiltinSynthActive()) {
      this.builtinSynth.panic();
    } else {
      const output = this.getMidiOutput();
      if (output) {
        output.send([0xb0, 64, 0]);
        output.send([0xb0, 123, 0]);
      }
    }
    this.externalNoteCounts.clear();
    this.setState({ externalActiveNotes: new Set() });
  };

  handleParamChange = (idx, rawValue) => {
    const { layoutKey, workingValues } = this.state;
    const layout = getLayout(layoutKey);
    const param = layout.params[idx];
    const value = Math.min(Math.max(Number(rawValue), 0), param.range - 1);

    if (value !== workingValues[idx]) {
      const nextValues = workingValues.slice();
      nextValues[idx] = value;
      this.setState({ workingValues: nextValues });

      if (this.isBuiltinSynthActive()) {
        this.builtinSynth.applyParam(layoutKey, idx, value, nextValues);
      } else {
        this.sendCurrentSysex(layoutKey, nextValues, false);
      }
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
      demoActiveNotes,
      externalActiveNotes,
    } = this.state;

    const layout = getLayout(layoutKey);
    const params = layout.params;
    const factoryPresets = getFactoryPresets(layoutKey);
    const userPresets = presetsByLayout[layoutKey] || [];
    const activePresetId = this.getActivePresetId();
    const dirty = this.isDirty();
    const isActiveFactory = isFactoryPresetId(layoutKey, activePresetId);
    const LayoutComponent = LAYOUT_COMPONENTS[layoutKey];
    const chipInfo = getChipInfoForLayout(layoutKey);
    const isBuiltin = this.isBuiltinSynthActive();
    const selectedHardware = !isBuiltin
      ? midiOutputs.find((o) => o.id === midiOutputId)
      : null;
    const keyboardDeviceLabel = isBuiltin
      ? `${chipInfo.chipName} · ${chipInfo.voices}-voice`
      : selectedHardware
      ? `MIDI: ${selectedHardware.name}`
      : 'MIDI Device';

    return (
      <div className="App">
        <div className="app-top">
          <header>
            <div>
              <img src="/images/portasound-cyan.png" alt="Portasound" />
              <img src="/images/js.png" alt="JS" />
            </div>
            <h1>Sysex Editor for Portasound Series Keyboards</h1>
          </header>
          <div className="app-settings">
            <p>
              <label htmlFor="midiOutput">MIDI Device:{' '}</label>
              <select id="midiOutput" value={midiOutputId} onChange={this.handleMidiOutputChange}>
                <option value={BUILTIN_SYNTH_ID}>{chipInfo.label}</option>
                {midiOutputs.map((output) => (
                  <option key={output.id} value={output.id}>
                    {output.name}
                  </option>
                ))}
              </select>
            </p>
            <p>
              <label htmlFor="layout">Parameter Set:{' '}</label>
              <select id="layout" value={layoutKey} onChange={this.handleLayoutChange}>
                {LAYOUT_LIST.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.name}
                  </option>
                ))}
              </select>
            </p>
            <p className="preset-row">
              <label htmlFor="preset">Preset Memory:{' '}</label>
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
              </select>{' '}
              <button
                type="button"
                className="box-button cyan"
                onClick={this.handleSavePreset}
              >
                Save As
              </button>
              <button
                type="button"
                className="box-button neutral"
                onClick={this.handleRevertPreset}
              >
                Revert
              </button>
              <button
                type="button"
                className="box-button"
                onClick={this.handleDeletePreset}
                disabled={isActiveFactory}
              >
                Delete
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
              <input
                ref={this.fileInputRef}
                type="file"
                accept=".syx,application/octet-stream"
                hidden
                onChange={this.handleImportFileChange}
              />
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
            handleParamChange={this.handleParamChange}
            toggleDemo={this.toggleDemo}
            demoPlaying={demoPlaying}
          />
        )}
        <PianoKeyboard
          deviceLabel={keyboardDeviceLabel}
          isBuiltinSynth={isBuiltin}
          externalActiveNotes={externalActiveNotes}
          demoActiveNotes={demoActiveNotes}
          onNoteOn={this.handleKeyboardNoteOn}
          onNoteOff={this.handleKeyboardNoteOff}
          onSustainChange={this.handleKeyboardSustain}
          onAllNotesOff={this.handleKeyboardAllNotesOff}
        />
        <ConfirmDialog config={confirmDialog} onResult={this.handleDialogResult} />
      </div>
    );
  }
}

export default App;
