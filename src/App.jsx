import React from 'react';
import './App.css';
import { parseSysexFile } from './portasound';
import {
  INIT_PRESET_ID,
  INIT_PRESET_NAME,
  LAYOUT_LIST,
  getLayout,
  getDefaultValues,
  isPresetDirty,
  loadStore,
  saveStore,
  savePreset,
  savePresetAs,
  deletePreset,
  importSysexVoices,
  toSysexFilename,
} from './presets';
import MIDIPlayer from 'midiplayer';
import MIDIFile from 'midifile';
import { PSS480 } from './PSS480';
import { DSR2000 } from './DSR2000';
import { TestBench } from './TestBench';
import { ConfirmDialog } from './ConfirmDialog';

const MIDI_OUTPUT_ID_KEY = 'midiOutputId';

const LAYOUT_COMPONENTS = {
  pss480: PSS480,
  dsr2000: DSR2000,
  testbench: TestBench,
};

class App extends React.Component {
  constructor(props) {
    super(props);

    this.midiAccess = null; // WebMIDI object for internal access to MIDI devices
    this.midiPlayer = new MIDIPlayer(); // Init with null player
    this.fileInputRef = React.createRef();
    this.demoPlaying = false;

    const { store, migratedCount, error } = loadStore();
    const layoutKey = store.activeLayout;
    const activePresetId = store.activePresetByLayout[layoutKey] || INIT_PRESET_ID;
    const savedPreset =
      (store.presets[layoutKey] || []).find((p) => p.id === activePresetId) || null;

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
      midiOutputId: '',
      layoutKey,
      presetsByLayout: store.presets,
      activePresetByLayout: store.activePresetByLayout,
      workingName: savedPreset ? savedPreset.name : INIT_PRESET_NAME,
      workingValues: savedPreset ? savedPreset.values.slice() : getDefaultValues(layoutKey),
      statusMessage,
      statusIsError,
      confirmDialog: null,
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
  }

  getActivePresetId = (state = this.state) => {
    return state.activePresetByLayout[state.layoutKey] || INIT_PRESET_ID;
  };

  getSavedPreset = (state = this.state) => {
    const activeId = this.getActivePresetId(state);
    if (activeId === INIT_PRESET_ID) return null;
    const list = state.presetsByLayout[state.layoutKey] || [];
    return list.find((p) => p.id === activeId) || null;
  };

  isDirty = (state = this.state) => {
    const saved = this.getSavedPreset(state);
    return isPresetDirty(
      saved,
      state.workingName,
      state.workingValues,
      getDefaultValues(state.layoutKey)
    );
  };

  getMidiOutput = (midiOutputId = this.state.midiOutputId) => {
    if (!this.midiAccess || !midiOutputId) return null;
    return this.midiAccess.outputs.get(midiOutputId) || null;
  };

  sendCurrentSysex = (layoutKey, values, immediate = false, midiOutputOverride = undefined) => {
    const layout = getLayout(layoutKey);
    const output = midiOutputOverride !== undefined ? midiOutputOverride : this.getMidiOutput();
    if (immediate) {
      layout.sendSysexImmediate(output, values);
    } else {
      layout.sendSysex(output, values);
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

    const saved = this.getSavedPreset();
    const label = saved ? saved.name : INIT_PRESET_NAME;
    this.setState({
      confirmDialog: {
        title: 'Unsaved Changes',
        message: `You have unsaved changes to "${label}". Save before continuing?`,
        actions: [
          { value: 'cancel', label: 'Cancel', variant: 'neutral', safe: true },
          { value: 'discard', label: 'Discard', variant: 'cyan' },
          { value: 'save', label: 'Save & Continue', variant: '' },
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

  handleDialogResult = (result) => {
    const dialog = this.state.confirmDialog;
    this.setState({ confirmDialog: null }, () => {
      if (dialog && typeof dialog.onResolve === 'function') {
        dialog.onResolve(result);
      }
    });
  };

  saveCurrentPreset = (afterSave) => {
    const { layoutKey, presetsByLayout, activePresetByLayout, workingName, workingValues } = this.state;
    const activeId = this.getActivePresetId();
    const currentList = presetsByLayout[layoutKey] || [];
    const { presets: nextList, savedPreset, created } = savePreset(
      currentList,
      activeId,
      workingName,
      workingValues
    );

    const nextPresetsByLayout = { ...presetsByLayout, [layoutKey]: nextList };
    const nextActiveByLayout = { ...activePresetByLayout, [layoutKey]: savedPreset.id };

    this.setState(
      {
        presetsByLayout: nextPresetsByLayout,
        activePresetByLayout: nextActiveByLayout,
        workingName: savedPreset.name,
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
    this.saveCurrentPreset();
  };

  handleSaveAsPreset = () => {
    const { layoutKey, presetsByLayout, activePresetByLayout, workingName, workingValues } = this.state;
    const currentList = presetsByLayout[layoutKey] || [];
    const { presets: nextList, savedPreset } = savePresetAs(
      currentList,
      workingName,
      workingValues
    );

    const nextPresetsByLayout = { ...presetsByLayout, [layoutKey]: nextList };
    const nextActiveByLayout = { ...activePresetByLayout, [layoutKey]: savedPreset.id };

    this.setState(
      {
        presetsByLayout: nextPresetsByLayout,
        activePresetByLayout: nextActiveByLayout,
        workingName: savedPreset.name,
        workingValues: savedPreset.values.slice(),
        statusMessage: `Saved new preset "${savedPreset.name}".`,
        statusIsError: false,
      },
      () => {
        this.persistStore(layoutKey, nextPresetsByLayout, nextActiveByLayout);
      }
    );
  };

  handleRevertPreset = () => {
    const { layoutKey } = this.state;
    const saved = this.getSavedPreset();
    const nextName = saved ? saved.name : INIT_PRESET_NAME;
    const nextValues = saved ? saved.values.slice() : getDefaultValues(layoutKey);

    this.setState({
      workingName: nextName,
      workingValues: nextValues,
      statusMessage: `Reverted "${nextName}".`,
      statusIsError: false,
    });
    this.sendCurrentSysex(layoutKey, nextValues, true);
  };

  handleInitPreset = () => {
    const { layoutKey } = this.state;
    const defaults = getDefaultValues(layoutKey);
    const activeId = this.getActivePresetId();

    this.setState({
      workingName: activeId === INIT_PRESET_ID ? INIT_PRESET_NAME : this.state.workingName,
      workingValues: defaults,
      statusMessage: 'Loaded Init parameters.',
      statusIsError: false,
    });
    this.sendCurrentSysex(layoutKey, defaults, true);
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
          const nextName = nextPreset ? nextPreset.name : INIT_PRESET_NAME;
          const nextValues = nextPreset ? nextPreset.values.slice() : getDefaultValues(layoutKey);
          const nextPresetsByLayout = { ...presetsByLayout, [layoutKey]: nextList };
          const nextActiveByLayout = { ...activePresetByLayout, [layoutKey]: nextPresetId };

          this.setState(
            {
              presetsByLayout: nextPresetsByLayout,
              activePresetByLayout: nextActiveByLayout,
              workingName: nextName,
              workingValues: nextValues,
              statusMessage: `Deleted "${deletedPreset.name}".`,
              statusIsError: false,
            },
            () => {
              this.persistStore(layoutKey, nextPresetsByLayout, nextActiveByLayout);
              this.sendCurrentSysex(layoutKey, nextValues, true);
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
      const list = presetsByLayout[layoutKey] || [];
      const target = list.find((p) => p.id === nextPresetId) || null;
      const resolvedId = target ? target.id : INIT_PRESET_ID;
      const nextName = target ? target.name : INIT_PRESET_NAME;
      const nextValues = target ? target.values.slice() : getDefaultValues(layoutKey);
      const nextActiveByLayout = { ...activePresetByLayout, [layoutKey]: resolvedId };

      this.setState(
        {
          activePresetByLayout: nextActiveByLayout,
          workingName: nextName,
          workingValues: nextValues,
          statusMessage: `Loaded "${nextName}".`,
          statusIsError: false,
        },
        () => {
          this.persistStore(layoutKey, presetsByLayout, nextActiveByLayout);
          this.sendCurrentSysex(layoutKey, nextValues, true);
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
      const target = nextList.find((p) => p.id === storedPresetId) || null;
      const resolvedId = target ? target.id : INIT_PRESET_ID;
      const nextName = target ? target.name : INIT_PRESET_NAME;
      const nextValues = target ? target.values.slice() : getDefaultValues(nextLayoutKey);
      const nextActiveByLayout = { ...activePresetByLayout, [nextLayoutKey]: resolvedId };

      this.setState(
        {
          layoutKey: nextLayoutKey,
          activePresetByLayout: nextActiveByLayout,
          workingName: nextName,
          workingValues: nextValues,
          statusMessage: '',
          statusIsError: false,
        },
        () => {
          this.persistStore(nextLayoutKey, presetsByLayout, nextActiveByLayout);
          this.sendCurrentSysex(nextLayoutKey, nextValues, true);
        }
      );
    });
  };

  handlePresetNameChange = (e) => {
    this.setState({ workingName: e.target.value });
  };

  handlePresetNameKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // IME-safe check (including Safari's keyCode 229 fallback)
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      this.handleSavePreset();
    }
  };

  handleExportSysex = () => {
    const { layoutKey, workingName, workingValues } = this.state;
    const layout = getLayout(layoutKey);
    const bytes = Uint8Array.from(layout.buildSysex(workingValues));
    const filename = toSysexFilename(workingName);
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
      const { presetsByLayout, activePresetByLayout } = this.state;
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
          workingName: first.name,
          workingValues: first.values.slice(),
          statusMessage: message,
          statusIsError: false,
        },
        () => {
          this.persistStore(targetLayoutKey, nextPresetsByLayout, nextActiveByLayout);
          this.sendCurrentSysex(targetLayoutKey, first.values, true);
        }
      );
    });
  };

  updateMidiOutput = (midiOutputId) => {
    const output = this.getMidiOutput(midiOutputId);
    this.setState({ midiOutputId });
    this.midiPlayer.stop();
    this.midiPlayer = new MIDIPlayer({ output });
    if (output) {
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

  onMIDISuccess = (midiAccess) => {
    const logMidi = (o) =>
      console.debug(
        `[MIDI ${o.type}] id: ${o.id.padEnd(14, ' ')} ` +
          `manufacturer: ${o.manufacturer.padEnd(20, ' ')} name: ${o.name.padEnd(20, ' ')}`
      );
    for (let entry of midiAccess.inputs) logMidi(entry[1]);
    for (let entry of midiAccess.outputs) logMidi(entry[1]);

    const outputs = [];
    for (let entry of midiAccess.outputs) {
      outputs.push(entry[1]);
    }

    this.midiAccess = midiAccess;
    this.setState({ midiOutputs: outputs });

    let storedMidiOutputId = null;
    try {
      storedMidiOutputId = localStorage.getItem(MIDI_OUTPUT_ID_KEY);
    } catch {
      // Ignore storage failures
    }

    if (storedMidiOutputId != null && midiAccess.outputs.get(storedMidiOutputId)) {
      this.updateMidiOutput(storedMidiOutputId);
    } else if (outputs.length > 0) {
      this.updateMidiOutput(outputs[0].id);
    }
  };

  toggleDemo = () => {
    if (this.demoPlaying) {
      this.midiStop();
    } else {
      this.midiPlay('/midi/polkadot.mid');
    }
    this.demoPlaying = !this.demoPlaying;
  };

  midiPlay = (filename) => {
    fetch(filename, { responseType: 'arraybuffer' })
      .then((response) => response.arrayBuffer())
      .then((data) => {
        console.log('Loaded %d bytes.', data.byteLength);
        const midiFile = new MIDIFile(data);
        this.midiPlayer.load(midiFile);
        this.midiPlayer.play(function () {
          console.log('MIDI file playback ended.');
        });
      });
  };

  midiStop = () => {
    this.midiPlayer.stop();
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
      this.sendCurrentSysex(layoutKey, nextValues, false);
    }
  };

  render() {
    const {
      midiOutputs,
      midiOutputId,
      layoutKey,
      presetsByLayout,
      workingName,
      workingValues,
      statusMessage,
      statusIsError,
      confirmDialog,
    } = this.state;

    const layout = getLayout(layoutKey);
    const params = layout.params;
    const userPresets = presetsByLayout[layoutKey] || [];
    const activePresetId = this.getActivePresetId();
    const dirty = this.isDirty();
    const isFactoryInit = activePresetId === INIT_PRESET_ID;
    const LayoutComponent = LAYOUT_COMPONENTS[layoutKey];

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
                {midiOutputs.length === 0 && <option value="">No MIDI devices detected</option>}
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
                  <option value={INIT_PRESET_ID}>
                    {INIT_PRESET_NAME}
                    {isFactoryInit && dirty ? ' *' : ''}
                  </option>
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
              <label htmlFor="presetName" className="visually-hidden">
                Preset Name
              </label>
              <input
                id="presetName"
                type="text"
                placeholder="Preset name"
                value={workingName}
                onChange={this.handlePresetNameChange}
                onKeyDown={this.handlePresetNameKeyDown}
              />
            </p>
            <div className="preset-actions">
              <span className="preset-actions-spacer" aria-hidden="true" />
              <div className="preset-actions-buttons">
                <button
                  type="button"
                  className={`box-button ${dirty ? 'dirty' : ''}`.trim()}
                  onClick={this.handleSavePreset}
                  disabled={!dirty}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="box-button cyan"
                  onClick={this.handleSaveAsPreset}
                >
                  Save As
                </button>
                <button
                  type="button"
                  className="box-button neutral"
                  onClick={this.handleRevertPreset}
                  disabled={!dirty}
                >
                  Revert
                </button>
                <button
                  type="button"
                  className="box-button yellow"
                  onClick={this.handleInitPreset}
                >
                  Init
                </button>
                <button
                  type="button"
                  className="box-button danger"
                  onClick={this.handleDeletePreset}
                  disabled={isFactoryInit}
                >
                  Delete
                </button>
                <span className="preset-actions-divider" aria-hidden="true" />
                <button
                  type="button"
                  className="box-button neutral"
                  onClick={this.handleExportSysex}
                >
                  Export .syx
                </button>
                <button
                  type="button"
                  className="box-button neutral"
                  onClick={this.handleImportClick}
                >
                  Import .syx
                </button>
                <input
                  ref={this.fileInputRef}
                  type="file"
                  accept=".syx,application/octet-stream"
                  hidden
                  onChange={this.handleImportFileChange}
                />
              </div>
            </div>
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
          />
        )}
        <ConfirmDialog config={confirmDialog} onResult={this.handleDialogResult} />
      </div>
    );
  }
}

export default App;
