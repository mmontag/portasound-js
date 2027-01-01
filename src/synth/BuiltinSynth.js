import { paramsDsr2000 } from '../portasound.js';
import { DSR2000_FACTORY_PRESETS } from '../dsr2000Presets.js';
import { PSS480_FACTORY_PRESETS } from '../pss480Presets.js';
import { mapGmProgramForChip } from './gmVoiceMap.js';
import workletUrl from './synth-worklet.js?worker&url';

export const BUILTIN_SYNTH_ID = '__builtin_synth__';
export const CHIP_OPU = 0;
export const CHIP_OPZ = 1;
export const CHIP_OPLL = 2;
export const LIVE_USER_CHANNEL = 15;

export function getChipInfoForLayout(layoutKey) {
  if (layoutKey === 'pss480') {
    return {
      chipId: CHIP_OPU,
      chipName: 'YM3420 OPU',
      voices: 24,
      label: 'Built-in Synth (YM3420 OPU)',
    };
  }
  if (layoutKey === 'pss140') {
    return {
      chipId: CHIP_OPLL,
      chipName: 'YM2420 OPLL',
      voices: 27,
      label: 'Built-in Synth (YM2420 OPLL)',
    };
  }
  if (layoutKey === 'pss270') {
    return {
      chipId: CHIP_OPLL,
      chipName: 'YM2413 OPLL',
      voices: 27,
      label: 'Built-in Synth (YM2413 OPLL)',
    };
  }
  return {
    chipId: CHIP_OPZ,
    chipName: 'YM2414 OPZ',
    voices: 16,
    label: 'Built-in Synth (YM2414 OPZ)',
  };
}

/**
 * Unpacks the 162-nibble Test Bench array into the 82 DSR-2000 parameter values
 * so Test Bench sliders can be auditioned live on the YM2414 (OPZ) chip.
 */
export function convertTestBenchToDsrValues(nibbles) {
  const dataBytes = new Uint8Array(81);
  for (let i = 0; i < 81; i++) {
    const hi = (nibbles[i * 2] || 0) & 0x0f;
    const lo = (nibbles[i * 2 + 1] || 0) & 0x0f;
    dataBytes[i] = (hi << 4) | lo;
  }
  return paramsDsr2000.map((param) => {
    const bits = Math.ceil(Math.log2(param.range));
    const mask = (1 << bits) - 1;
    const raw = ((dataBytes[param.sysexByte] || 0) >> param.sysexBit) & mask;
    const decoded = param.parseValueFn ? param.parseValueFn(raw) : raw;
    return Math.min(Math.max(decoded, 0), param.range - 1);
  });
}

function resolvePatchValues(layoutKey, values) {
  if (layoutKey === 'testbench') {
    return Uint8Array.from(convertTestBenchToDsrValues(values));
  }
  return Uint8Array.from(values);
}

export class BuiltinSynth {
  constructor() {
    this.audioContext = null;
    this.workletNode = null;
    this.initPromise = null;
    this.isReady = false;
    this.layoutKey = 'pss480';
    this.currentValues = null;
    this.pendingQueue = [];
    this.multitimbral = false;
    this.leadChannel = -1;
    this.leadOverrideActive = false;
    this.channelGmPrograms = new Int16Array(16).fill(-1);
    this.chorusState = {
      symphonic: 0,
      symphonicRate: 20,
      symphonicDepth: 25,
      unison: 0,
      unisonDetune: 5,
    };
    this.portamentoState = {
      enabled: 0,
      time: 25,
    };
  }

  postOrQueue(msg) {
    if (this.workletNode) {
      this.workletNode.port.postMessage(msg);
    } else {
      this.pendingQueue.push(msg);
    }
  }

  uploadFactoryRomBanks(node) {
    for (let i = 0; i < PSS480_FACTORY_PRESETS.length; i++) {
      node.port.postMessage({
        type: 'loadBankVoice',
        chipId: CHIP_OPU,
        voiceIdx: i,
        values: Uint8Array.from(PSS480_FACTORY_PRESETS[i].values),
      });
    }
    for (let i = 0; i < DSR2000_FACTORY_PRESETS.length; i++) {
      node.port.postMessage({
        type: 'loadBankVoice',
        chipId: CHIP_OPZ,
        voiceIdx: i,
        values: Uint8Array.from(DSR2000_FACTORY_PRESETS[i].values),
      });
    }
  }

  async ensureStarted() {
    if (this.audioContext) {
      if (this.audioContext.state === 'suspended') {
        await this.audioContext.resume();
      }
      return this.initPromise;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Web Audio API is not supported in this browser.');
    }

    const ctx = new AudioCtx({ latencyHint: 'interactive' });
    this.audioContext = ctx;

    this.initPromise = (async () => {
      if (!ctx.audioWorklet) {
        throw new Error('AudioWorklet is not supported in this browser.');
      }

      const base = (import.meta.env && import.meta.env.BASE_URL) || '/';
      const synthBase = `${base.replace(/\/$/, '')}/synth`;
      const wasmUrl = `${synthBase}/ymfm-synth.wasm`;
      const rhythmRomUrl = `${synthBase}/pss480-ryp7.bin`;

      const [wasmResponse, rhythmRomResponse] = await Promise.all([
        fetch(wasmUrl),
        fetch(rhythmRomUrl).catch(() => null),
        ctx.audioWorklet.addModule(workletUrl),
      ]);

      if (!wasmResponse.ok) {
        throw new Error(`Failed to load synth WASM (${wasmResponse.status})`);
      }
      const [wasmBinary, rhythmRom] = await Promise.all([
        wasmResponse.arrayBuffer(),
        rhythmRomResponse && rhythmRomResponse.ok ? rhythmRomResponse.arrayBuffer() : Promise.resolve(null),
      ]);

      const node = new AudioWorkletNode(ctx, 'ymfm-synth-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });

      node.connect(ctx.destination);
      this.workletNode = node;

      const readyPromise = new Promise((resolve, reject) => {
        node.port.onmessage = (event) => {
          const msg = event.data;
          if (msg?.type === 'ready') {
            this.isReady = true;
            resolve();
          } else if (msg?.type === 'error') {
            reject(new Error(msg.message || 'Synth worklet initialization error'));
          }
        };
      });

      const transferables = [wasmBinary];
      if (rhythmRom) transferables.push(rhythmRom);
      node.port.postMessage({ type: 'init', wasmBinary, rhythmRom }, transferables);

      // Load both keyboards' factory ROM voice banks into WASM once
      this.uploadFactoryRomBanks(node);

      // Push current chip & live patch immediately so the first note uses the right sound
      const { chipId } = getChipInfoForLayout(this.layoutKey);
      node.port.postMessage({ type: 'setChip', chipId });
      if (this.currentValues) {
        const patch = resolvePatchValues(this.layoutKey, this.currentValues);
        node.port.postMessage({ type: 'setPatch', values: patch });
      }
      this.syncChorusState(node);
      this.syncActiveChannelPrograms(node, chipId);

      while (this.pendingQueue.length > 0) {
        node.port.postMessage(this.pendingQueue.shift());
      }

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      await readyPromise;
    })().catch((err) => {
      console.error('BuiltinSynth init failed:', err);
      this.initPromise = null;
      throw err;
    });

    return this.initPromise;
  }

  syncActiveChannelPrograms(node, chipId) {
    if (!node) return;
    if (!this.multitimbral) {
      node.port.postMessage({ type: 'resetPrograms' });
      return;
    }
    for (let ch = 0; ch < 16; ch++) {
      if (ch === LIVE_USER_CHANNEL || (this.leadOverrideActive && ch === this.leadChannel)) {
        node.port.postMessage({ type: 'programChange', channel: ch, voiceIndex: -1, transpose: 0 });
        continue;
      }
      const gm = this.channelGmPrograms[ch];
      if (gm >= 0) {
        const { voiceIndex, transpose } = mapGmProgramForChip(chipId, gm);
        node.port.postMessage({ type: 'programChange', channel: ch, voiceIndex, transpose });
      }
    }
  }

  setMultitimbral(enabled, { leadChannel = -1 } = {}) {
    this.multitimbral = Boolean(enabled);
    this.leadChannel =
      this.multitimbral &&
      Number.isInteger(leadChannel) &&
      leadChannel >= 0 &&
      leadChannel < 16 &&
      leadChannel !== LIVE_USER_CHANNEL
        ? leadChannel
        : -1;
    this.leadOverrideActive = false;
    this.resetPrograms();
    if (this.multitimbral) {
      // Reserve channel 15 for live user keyboard playing over multitimbral demos
      this.channelGmPrograms[LIVE_USER_CHANNEL] = -1;
      this.postOrQueue({
        type: 'programChange',
        channel: LIVE_USER_CHANNEL,
        voiceIndex: -1,
        transpose: 0,
      });
    }
  }

  overrideLeadWithLivePatch() {
    if (!this.multitimbral || this.leadChannel < 0) return false;
    this.leadOverrideActive = true;
    this.postOrQueue({
      type: 'programChange',
      channel: this.leadChannel,
      voiceIndex: -1,
      transpose: 0,
    });
    return true;
  }

  resetPrograms() {
    this.channelGmPrograms.fill(-1);
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'resetPrograms' });
    }
  }

  programChange(channel, gmProgram, atTime = undefined) {
    const ch = channel & 0x0f;
    if (!this.multitimbral || ch === LIVE_USER_CHANNEL) return;
    const gm = gmProgram & 0x7f;
    this.channelGmPrograms[ch] = gm;
    if (this.leadOverrideActive && ch === this.leadChannel) {
      return;
    }
    const { chipId } = getChipInfoForLayout(this.layoutKey);
    const { voiceIndex, transpose } = mapGmProgramForChip(chipId, gm);
    const msg = { type: 'programChange', channel: ch, voiceIndex, transpose };
    if (atTime !== undefined) msg.atTime = atTime;
    this.postOrQueue(msg);
  }

  setLayout(layoutKey, values) {
    this.layoutKey = layoutKey;
    this.currentValues = values ? values.slice() : null;
    if (!this.workletNode) return;

    const { chipId } = getChipInfoForLayout(layoutKey);
    this.workletNode.port.postMessage({ type: 'setChip', chipId });
    if (values) {
      const patch = resolvePatchValues(layoutKey, values);
      this.workletNode.port.postMessage({ type: 'setPatch', values: patch });
    }
    // Re-map active multitimbral channels cleanly to the newly selected keyboard's ROM bank
    if (this.multitimbral) {
      this.syncActiveChannelPrograms(this.workletNode, chipId);
    }
  }

  applyAllParams(layoutKey, values) {
    this.layoutKey = layoutKey;
    this.currentValues = values ? values.slice() : null;
    if (!this.workletNode || !values) return;

    const patch = resolvePatchValues(layoutKey, values);
    this.workletNode.port.postMessage({ type: 'setPatch', values: patch });
  }

  applyParam(layoutKey, paramIdx, value, fullValues) {
    this.layoutKey = layoutKey;
    this.currentValues = fullValues ? fullValues.slice() : this.currentValues;
    if (!this.workletNode) return;

    if (layoutKey === 'testbench') {
      if (fullValues) {
        const patch = resolvePatchValues(layoutKey, fullValues);
        this.workletNode.port.postMessage({ type: 'setPatch', values: patch });
      }
      return;
    }

    this.workletNode.port.postMessage({
      type: 'setParam',
      paramIdx,
      value,
    });
  }

  syncChorusState(node = this.workletNode) {
    if (!node) return;
    node.port.postMessage({ type: 'setSymphonic', enabled: Boolean(this.chorusState.symphonic) });
    node.port.postMessage({ type: 'setSymphonicRate', value: this.chorusState.symphonicRate });
    node.port.postMessage({ type: 'setSymphonicDepth', value: this.chorusState.symphonicDepth });
    node.port.postMessage({ type: 'setUnison', enabled: Boolean(this.chorusState.unison) });
    node.port.postMessage({ type: 'setUnisonDetune', cents: this.chorusState.unisonDetune });
    node.port.postMessage({ type: 'setPortamento', enabled: Boolean(this.portamentoState.enabled) });
    node.port.postMessage({ type: 'setPortamentoTime', value: this.portamentoState.time });
  }

  setSymphonic(enabled) {
    const val = enabled ? 1 : 0;
    this.chorusState.symphonic = val;
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'setSymphonic', enabled: Boolean(val) });
    }
  }

  setSymphonicRate(value) {
    this.chorusState.symphonicRate = Math.min(Math.max(Number(value) || 0, 0), 40);
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'setSymphonicRate', value: this.chorusState.symphonicRate });
    }
  }

  setSymphonicDepth(value) {
    this.chorusState.symphonicDepth = Math.min(Math.max(Number(value) || 0, 0), 50);
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'setSymphonicDepth', value: this.chorusState.symphonicDepth });
    }
  }

  setUnison(enabled) {
    const val = enabled ? 1 : 0;
    this.chorusState.unison = val;
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'setUnison', enabled: Boolean(val) });
    }
  }

  setUnisonDetune(cents) {
    this.chorusState.unisonDetune = Math.min(Math.max(Number(cents) || 0, 0), 50);
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'setUnisonDetune', cents: this.chorusState.unisonDetune });
    }
  }

  setPortamento(enabled) {
    const val = enabled ? 1 : 0;
    this.portamentoState.enabled = val;
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'setPortamento', enabled: Boolean(val) });
    }
  }

  setPortamentoTime(value) {
    this.portamentoState.time = Math.min(Math.max(Number(value) || 0, 0), 50);
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'setPortamentoTime', value: this.portamentoState.time });
    }
  }

  writeRawReg(chipId, addr, data) {
    if (!this.workletNode) return;
    this.workletNode.port.postMessage({ type: 'writeReg', chipId, addr, data });
  }

  getAudioTime() {
    return this.audioContext ? this.audioContext.currentTime : null;
  }

  clearScheduled() {
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'clearScheduled' });
    }
  }

  noteOn(note, velocity = 100, channel = LIVE_USER_CHANNEL, atTime = undefined) {
    this.ensureStarted().catch(() => {});
    const msg = { type: 'noteOn', channel, note, velocity };
    if (atTime !== undefined) msg.atTime = atTime;
    this.postOrQueue(msg);
  }

  noteOff(note, channel = LIVE_USER_CHANNEL, atTime = undefined) {
    if (!this.workletNode && this.pendingQueue.length === 0) return;
    const msg = { type: 'noteOff', channel, note };
    if (atTime !== undefined) msg.atTime = atTime;
    this.postOrQueue(msg);
  }

  controlChange(cc, value, channel = LIVE_USER_CHANNEL, atTime = undefined) {
    if (!this.workletNode && cc !== 64 && cc !== 66) return;
    const msg = { type: 'cc', channel, cc, value };
    if (atTime !== undefined) msg.atTime = atTime;
    this.postOrQueue(msg);
  }

  pitchBend(lsb, msb, channel = LIVE_USER_CHANNEL, atTime = undefined) {
    if (!this.workletNode) return;
    const msg = { type: 'pitchBend', channel, lsb, msb };
    if (atTime !== undefined) msg.atTime = atTime;
    this.postOrQueue(msg);
  }

  allNotesOff() {
    if (!this.workletNode) {
      this.pendingQueue = [];
      return;
    }
    this.workletNode.port.postMessage({ type: 'allNotesOff' });
  }

  panic() {
    if (!this.workletNode) {
      this.pendingQueue = [];
      return;
    }
    this.workletNode.port.postMessage({ type: 'panic' });
  }

  /**
   * Sample-accurate AudioContext-clocked MIDI dispatch used by DemoMidiPlayer.
   */
  sendAtAudioTime(data, audioTime) {
    this._dispatchMidiBytes(data, audioTime);
  }

  /**
   * Virtual MIDIOutput-compatible send(bytes) method for DemoMidiPlayer & WebMIDI input forwarding.
   */
  send(data) {
    this._dispatchMidiBytes(data, undefined);
  }

  _dispatchMidiBytes(data, atTime) {
    if (!data || data.length === 0) return;
    const status = data[0];
    if (status >= 0xf0) return; // Ignore SysEx / system messages

    const msgType = status & 0xf0;
    const channel = status & 0x0f;
    const d1 = data[1] || 0;
    const d2 = data[2] || 0;

    switch (msgType) {
      case 0x90: // Note On (vel 0 == Note Off)
        if (d2 > 0) {
          this.noteOn(d1, d2, channel, atTime);
        } else {
          this.noteOff(d1, channel, atTime);
        }
        break;
      case 0x80: // Note Off
        this.noteOff(d1, channel, atTime);
        break;
      case 0xb0: // Control Change
        this.controlChange(d1, d2, channel, atTime);
        break;
      case 0xc0: // Program Change
        this.programChange(channel, d1, atTime);
        break;
      case 0xe0: // Pitch Bend
        this.pitchBend(d1, d2, channel, atTime);
        break;
      default:
        break;
    }
  }

  dispose() {
    this.panic();
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    this.initPromise = null;
    this.isReady = false;
  }
}
