import { paramsDsr2000 } from '../portasound.js';
import workletUrl from './synth-worklet.js?worker&url';

export const BUILTIN_SYNTH_ID = '__builtin_synth__';
export const CHIP_OPU = 0;
export const CHIP_OPZ = 1;

export function getChipInfoForLayout(layoutKey) {
  if (layoutKey === 'pss480') {
    return {
      chipId: CHIP_OPU,
      chipName: 'YM3420 OPU',
      voices: 12,
      label: 'Built-in Synth (YM3420 OPU)',
    };
  }
  return {
    chipId: CHIP_OPZ,
    chipName: 'YM2414 OPZ',
    voices: 8,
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
  }

  postOrQueue(msg) {
    if (this.workletNode) {
      this.workletNode.port.postMessage(msg);
    } else {
      this.pendingQueue.push(msg);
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
      const wasmUrl = `${base.replace(/\/$/, '')}/synth/ymfm-synth.wasm`;

      const [wasmResponse] = await Promise.all([
        fetch(wasmUrl),
        ctx.audioWorklet.addModule(workletUrl),
      ]);

      if (!wasmResponse.ok) {
        throw new Error(`Failed to load synth WASM (${wasmResponse.status})`);
      }
      const wasmBinary = await wasmResponse.arrayBuffer();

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

      node.port.postMessage({ type: 'init', wasmBinary }, [wasmBinary]);

      // Push current chip & patch immediately so the first note uses the right sound
      const { chipId } = getChipInfoForLayout(this.layoutKey);
      node.port.postMessage({ type: 'setChip', chipId });
      if (this.currentValues) {
        const patch = resolvePatchValues(this.layoutKey, this.currentValues);
        node.port.postMessage({ type: 'setPatch', values: patch });
      }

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

  writeRawReg(chipId, addr, data) {
    if (!this.workletNode) return;
    this.workletNode.port.postMessage({ type: 'writeReg', chipId, addr, data });
  }

  noteOn(note, velocity = 100, channel = 0) {
    this.ensureStarted().catch(() => {});
    this.postOrQueue({ type: 'noteOn', channel, note, velocity });
  }

  noteOff(note, channel = 0) {
    if (!this.workletNode && this.pendingQueue.length === 0) return;
    this.postOrQueue({ type: 'noteOff', channel, note });
  }

  controlChange(cc, value, channel = 0) {
    if (!this.workletNode && cc !== 64 && cc !== 66) return;
    this.postOrQueue({ type: 'cc', channel, cc, value });
  }

  pitchBend(lsb, msb, channel = 0) {
    if (!this.workletNode) return;
    this.postOrQueue({ type: 'pitchBend', channel, lsb, msb });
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
   * Virtual MIDIOutput-compatible send(bytes) method for DemoMidiPlayer & WebMIDI input forwarding.
   */
  send(data) {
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
          this.noteOn(d1, d2, channel);
        } else {
          this.noteOff(d1, channel);
        }
        break;
      case 0x80: // Note Off
        this.noteOff(d1, channel);
        break;
      case 0xb0: // Control Change
        this.controlChange(d1, d2, channel);
        break;
      case 0xe0: // Pitch Bend
        this.pitchBend(d1, d2, channel);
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
