import createYmfmSynth from './ymfm-synth.js';

class YmfmSynthProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mod = null;
    this.ready = false;
    this.pendingMessages = [];
    this.leftPtr = 0;
    this.rightPtr = 0;
    this.bufFrames = 0;
    this.patchPtr = 0;
    this.patchCapacity = 0;
    this.scheduledQueue = [];
    this.eventSeq = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'init') {
        this.initWasm(msg.wasmBinary, msg.rhythmRom);
      } else if (this.ready) {
        this.enqueueOrHandle(msg);
      } else {
        this.pendingMessages.push(msg);
      }
    };
  }

  enqueueOrHandle(msg) {
    if (typeof msg.atTime === 'number' && Number.isFinite(msg.atTime)) {
      const targetFrame = Math.round(msg.atTime * sampleRate);
      if (targetFrame > currentFrame) {
        const entry = { frame: targetFrame, seq: ++this.eventSeq, msg };
        const q = this.scheduledQueue;
        let idx = q.length;
        while (idx > 0 && q[idx - 1].frame > targetFrame) {
          idx--;
        }
        q.splice(idx, 0, entry);
        return;
      }
    }
    this.handleCommand(msg);
  }

  async initWasm(wasmBinary, rhythmRom) {
    try {
      const mod = await createYmfmSynth({
        instantiateWasm(imports, receiveInstance) {
          WebAssembly.instantiate(wasmBinary, imports)
            .then((result) => receiveInstance(result.instance))
            .catch((err) => {
              this.port.postMessage({ type: 'error', message: String(err) });
            });
          return {};
        },
      });

      this.mod = mod;
      this.ensureRenderBuffers(128);
      mod._synth_init(Math.round(sampleRate));
      if (rhythmRom && rhythmRom.byteLength > 0) {
        const romBytes = new Uint8Array(rhythmRom);
        const romPtr = mod._malloc(romBytes.length);
        mod.HEAPU8.set(romBytes, romPtr);
        mod._synth_load_rhythm_rom(romPtr, romBytes.length);
        mod._free(romPtr);
      }
      this.ready = true;

      while (this.pendingMessages.length > 0) {
        this.enqueueOrHandle(this.pendingMessages.shift());
      }

      this.port.postMessage({ type: 'ready' });
    } catch (err) {
      this.port.postMessage({ type: 'error', message: String(err) });
    }
  }

  ensureRenderBuffers(numFrames) {
    if (numFrames <= this.bufFrames || !this.mod) return;
    if (this.leftPtr) this.mod._free(this.leftPtr);
    if (this.rightPtr) this.mod._free(this.rightPtr);
    this.leftPtr = this.mod._malloc(numFrames * 4);
    this.rightPtr = this.mod._malloc(numFrames * 4);
    this.bufFrames = numFrames;
  }

  ensurePatchBuffer(length) {
    if (length <= this.patchCapacity || !this.mod) return;
    if (this.patchPtr) this.mod._free(this.patchPtr);
    this.patchPtr = this.mod._malloc(length);
    this.patchCapacity = length;
  }

  handleCommand(msg) {
    const mod = this.mod;
    if (!mod) return;

    switch (msg.type) {
      case 'setChip':
        mod._synth_set_chip(msg.chipId | 0);
        break;
      case 'loadBankVoice': {
        const values = msg.values;
        if (values && values.length > 0) {
          this.ensurePatchBuffer(values.length);
          mod.HEAPU8.set(values, this.patchPtr);
          mod._synth_load_bank_voice(msg.chipId | 0, msg.voiceIdx | 0, this.patchPtr, values.length);
        }
        break;
      }
      case 'programChange': {
        const ch = msg.channel & 0x0f;
        const voiceIdx = msg.voiceIndex | 0;
        if (voiceIdx < 0 && msg.atTime === undefined && this.scheduledQueue.length > 0) {
          // Live lead-voice override cancels any lookahead program changes already queued on this channel
          this.scheduledQueue = this.scheduledQueue.filter(
            (e) => !(e.msg.type === 'programChange' && (e.msg.channel & 0x0f) === ch)
          );
        }
        mod._synth_program_change(ch, voiceIdx, msg.transpose | 0);
        break;
      }
      case 'resetPrograms':
        mod._synth_reset_programs();
        break;
      case 'setPatch': {
        const values = msg.values;
        if (values && values.length > 0) {
          this.ensurePatchBuffer(values.length);
          mod.HEAPU8.set(values, this.patchPtr);
          mod._synth_set_patch(this.patchPtr, values.length);
        }
        break;
      }
      case 'setParam':
        mod._synth_set_param(msg.paramIdx | 0, msg.value & 0xff);
        break;
      case 'writeReg':
        mod._synth_write_reg(msg.chipId | 0, msg.addr & 0xffff, msg.data & 0xff);
        break;
      case 'setSymphonic':
        mod._synth_set_symphonic(msg.enabled ? 1 : 0);
        break;
      case 'setSymphonicRate':
        mod._synth_set_symphonic_rate(msg.value & 0xff);
        break;
      case 'setSymphonicDepth':
        mod._synth_set_symphonic_depth(msg.value & 0xff);
        break;
      case 'setUnison':
        mod._synth_set_unison(msg.enabled ? 1 : 0);
        break;
      case 'setUnisonDetune':
        mod._synth_set_unison_detune(msg.cents & 0xff);
        break;
      case 'setPortamento':
        mod._synth_set_portamento(msg.enabled ? 1 : 0);
        break;
      case 'setPortamentoTime':
        mod._synth_set_portamento_time(msg.value & 0xff);
        break;
      case 'noteOn':
        mod._synth_note_on(msg.channel & 0x0f, msg.note & 0x7f, msg.velocity & 0x7f);
        break;
      case 'noteOff':
        mod._synth_note_off(msg.channel & 0x0f, msg.note & 0x7f);
        break;
      case 'cc':
        mod._synth_control_change(msg.channel & 0x0f, msg.cc & 0x7f, msg.value & 0x7f);
        break;
      case 'pitchBend':
        mod._synth_pitch_bend(msg.channel & 0x0f, msg.lsb & 0x7f, msg.msb & 0x7f);
        break;
      case 'clearScheduled':
        this.scheduledQueue.length = 0;
        break;
      case 'allNotesOff':
        this.scheduledQueue.length = 0;
        mod._synth_all_notes_off();
        break;
      case 'panic':
        this.scheduledQueue.length = 0;
        mod._synth_panic();
        break;
      case 'reset':
        this.scheduledQueue.length = 0;
        mod._synth_reset();
        break;
      default:
        break;
    }
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] || outL;
    const frames = outL.length;

    if (!this.ready || !this.mod) {
      outL.fill(0);
      if (outR !== outL) outR.fill(0);
      return true;
    }

    this.ensureRenderBuffers(frames);

    const q = this.scheduledQueue;
    if (q.length === 0 || q[0].frame >= currentFrame + frames) {
      this.mod._synth_render(this.leftPtr, this.rightPtr, frames);
      const heap = this.mod.HEAPF32;
      const leftOffset = this.leftPtr >> 2;
      const rightOffset = this.rightPtr >> 2;
      outL.set(heap.subarray(leftOffset, leftOffset + frames));
      if (outR !== outL) {
        outR.set(heap.subarray(rightOffset, rightOffset + frames));
      }
      return true;
    }

    // Sub-block sample-accurate dispatch across all scheduled events within [currentFrame, blockEnd)
    const blockStart = currentFrame;
    const blockEnd = blockStart + frames;
    let cursor = 0;

    while (q.length > 0 && q[0].frame < blockEnd) {
      const evOffset = Math.max(0, q[0].frame - blockStart);
      if (evOffset > cursor) {
        const chunk = evOffset - cursor;
        this.mod._synth_render(this.leftPtr, this.rightPtr, chunk);
        const heap = this.mod.HEAPF32;
        const leftOffset = this.leftPtr >> 2;
        const rightOffset = this.rightPtr >> 2;
        outL.set(heap.subarray(leftOffset, leftOffset + chunk), cursor);
        if (outR !== outL) {
          outR.set(heap.subarray(rightOffset, rightOffset + chunk), cursor);
        }
        cursor = evOffset;
      }

      const targetFrame = q[0].frame;
      while (q.length > 0 && q[0].frame <= targetFrame) {
        this.handleCommand(q.shift().msg);
      }
    }

    if (cursor < frames) {
      const tail = frames - cursor;
      this.mod._synth_render(this.leftPtr, this.rightPtr, tail);
      const heap = this.mod.HEAPF32;
      const leftOffset = this.leftPtr >> 2;
      const rightOffset = this.rightPtr >> 2;
      outL.set(heap.subarray(leftOffset, leftOffset + tail), cursor);
      if (outR !== outL) {
        outR.set(heap.subarray(rightOffset, rightOffset + tail), cursor);
      }
    }

    return true;
  }
}

registerProcessor('ymfm-synth-processor', YmfmSynthProcessor);
