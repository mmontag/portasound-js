import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import createYmfmSynth from '../src/synth/ymfm-synth.js';
import { parseSysexFile, paramsPss480, paramsDsr2000 } from '../src/portasound.js';
import { DSR2000_FACTORY_PRESETS } from '../src/dsr2000Presets.js';
import { PSS480_FACTORY_PRESETS } from '../src/pss480Presets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const wasmBytes = fs.readFileSync(path.join(repoRoot, 'public', 'synth', 'ymfm-synth.wasm'));

async function createTestSynth(sampleRate = 48000) {
  const mod = await createYmfmSynth({
    instantiateWasm(imports, receiveInstance) {
      WebAssembly.instantiate(wasmBytes, imports).then((res) => receiveInstance(res.instance));
      return {};
    },
  });
  mod._synth_init(sampleRate);
  return mod;
}

function renderStereo(mod, numFrames) {
  const lp = mod._malloc(numFrames * 4);
  const rp = mod._malloc(numFrames * 4);
  try {
    mod._synth_render(lp, rp, numFrames);
    const left = new Float32Array(mod.HEAPF32.buffer, lp, numFrames).slice();
    const right = new Float32Array(mod.HEAPF32.buffer, rp, numFrames).slice();
    return { left, right };
  } finally {
    mod._free(lp);
    mod._free(rp);
  }
}

function loadPatch(mod, values) {
  const ptr = mod._malloc(values.length);
  try {
    mod.HEAPU8.set(values, ptr);
    mod._synth_set_patch(ptr, values.length);
  } finally {
    mod._free(ptr);
  }
}

function loadBankVoice(mod, chipId, voiceIdx, values) {
  const ptr = mod._malloc(values.length);
  try {
    mod.HEAPU8.set(values, ptr);
    mod._synth_load_bank_voice(chipId, voiceIdx, ptr, values.length);
  } finally {
    mod._free(ptr);
  }
}

function rms(buf, start = 0) {
  let sum = 0;
  for (let i = start; i < buf.length; i++) {
    sum += buf[i] * buf[i];
  }
  return Math.sqrt(sum / (buf.length - start));
}

function estimateHz(buf, sampleRate, start = 0) {
  const crossings = [];
  for (let i = start + 1; i < buf.length; i++) {
    if (buf[i - 1] <= 0 && buf[i] > 0) {
      const frac = -buf[i - 1] / (buf[i] - buf[i - 1]);
      crossings.push(i - 1 + frac);
    }
  }
  assert.ok(crossings.length >= 10, `expected >= 10 zero crossings, got ${crossings.length}`);
  const span = crossings[crossings.length - 1] - crossings[0];
  return (sampleRate * (crossings.length - 1)) / span;
}

describe('Built-in ymfm WASM Synth (OPU YM3420 & OPZ YM2414)', () => {
  it('synthesizes tuned A4 (440 Hz) and responds to live pitch bend and slider tweaks on OPU', async () => {
    const mod = await createTestSynth(48000);
    mod._synth_set_chip(0); // OPU (YM3420)
    loadPatch(mod, paramsPss480.map((p) => p.value));

    // Isolate carrier sine for tuning measurement
    mod._synth_set_param(5, 0);   // Modulator Level = 0
    mod._synth_set_param(6, 99);  // Carrier Level = max
    mod._synth_set_param(4, 1);   // Carrier Mult = 1x
    mod._synth_set_param(14, 0);  // Carrier Attack = fastest
    mod._synth_set_param(26, 15); // Carrier Sustain = max
    mod._synth_set_param(35, 0);  // Vibrato off

    mod._synth_note_on(0, 69, 127); // A4
    const { left, right } = renderStereo(mod, 4800);
    assert.ok(rms(left, 480) > 0.1, 'OPU A4 should produce audible signal');
    assert.ok(rms(right, 480) > 0.1, 'OPU A4 right channel should match');

    const hz = estimateHz(left, 48000, 960);
    assert.ok(Math.abs(hz - 440.0) < 2.0, `OPU A4 frequency out of tune: ${hz} Hz`);

    // Pitch bend +2 semitones -> B4 (~493.88 Hz)
    mod._synth_pitch_bend(0, 0x7F, 0x7F);
    const bent = renderStereo(mod, 4800);
    const bentHz = estimateHz(bent.left, 48000, 960);
    assert.ok(Math.abs(bentHz - 493.88) < 3.0, `OPU bent frequency out of range: ${bentHz} Hz`);

    // Live modulator tweak alters harmonic timbre immediately
    mod._synth_pitch_bend(0, 0x00, 0x40);
    mod._synth_set_param(5, 88);
    const fm = renderStereo(mod, 2400);
    assert.ok(rms(fm.left, 240) > 0.05);

    mod._synth_note_off(0, 69);
    assert.equal(mod._synth_get_active_voices(), 0);
  });

  it('synthesizes tuned A4, CC7 volume, stereo Chorus, and Mono legato on OPZ (YM2414)', async () => {
    const mod = await createTestSynth(48000);
    mod._synth_set_chip(1); // OPZ (YM2414)
    loadPatch(mod, paramsDsr2000.map((p) => p.value));

    mod._synth_note_on(0, 69, 127);
    const base = renderStereo(mod, 4800);
    const baseRms = rms(base.left, 480);
    assert.ok(baseRms > 0.03, `OPZ Init should be audible, got RMS ${baseRms}`);
    const hz = estimateHz(base.left, 48000, 960);
    assert.ok(Math.abs(hz - 440.0) < 2.0, `OPZ A4 frequency out of tune: ${hz} Hz`);

    // CC7 channel volume attenuation
    mod._synth_control_change(0, 7, 40);
    const quiet = renderStereo(mod, 2400);
    assert.ok(rms(quiet.left, 240) < baseRms * 0.4, 'CC7=40 should attenuate carrier');
    mod._synth_control_change(0, 7, 100);

    // DSR-2000 Chorus allocates stereo L/R detuned pair
    mod._synth_panic();
    mod._synth_set_param(4, 1); // Chorus ON
    mod._synth_note_on(0, 60, 127);
    assert.equal(mod._synth_get_active_voices(), 2);
    const chorus = renderStereo(mod, 4800);
    let diffSq = 0;
    for (let i = 480; i < chorus.left.length; i++) {
      const d = chorus.left[i] - chorus.right[i];
      diffSq += d * d;
    }
    assert.ok(Math.sqrt(diffSq / (chorus.left.length - 480)) > 0.005, 'Chorus should produce stereo L/R width');
    mod._synth_set_param(4, 0);

    // DSR-2000 Mono legato note stack
    mod._synth_panic();
    mod._synth_set_param(3, 1); // Mono ON
    mod._synth_note_on(0, 60, 127);
    mod._synth_note_on(0, 69, 127);
    assert.equal(mod._synth_get_active_voices(), 1);
    const hi = renderStereo(mod, 4800);
    assert.ok(Math.abs(estimateHz(hi.left, 48000, 960) - 440.0) < 2.5);
    mod._synth_note_off(0, 69); // Return legato to C4
    assert.equal(mod._synth_get_active_voices(), 1);
    const lo = renderStereo(mod, 4800);
    assert.ok(Math.abs(estimateHz(lo.left, 48000, 960) - 261.63) < 2.5);
    mod._synth_note_off(0, 60);
    assert.equal(mod._synth_get_active_voices(), 0);
  });

  it('handles sustain pedal, voice stealing beyond 12 voices, and same-note reuse cleanly', async () => {
    const mod = await createTestSynth(48000);
    mod._synth_set_chip(0);

    // Sustain pedal holds released notes
    mod._synth_control_change(0, 64, 127);
    mod._synth_note_on(0, 60, 110);
    mod._synth_note_on(0, 64, 110);
    mod._synth_note_off(0, 60);
    mod._synth_note_off(0, 64);
    assert.equal(mod._synth_get_active_voices(), 2);
    mod._synth_control_change(0, 64, 0);
    assert.equal(mod._synth_get_active_voices(), 0);

    // Trigger 18 simultaneous notes (>12 OPU voices) -> steals cleanly, bounded finite output
    for (let note = 48; note < 66; note++) {
      mod._synth_note_on(0, note, 100);
      const { left, right } = renderStereo(mod, 256);
      for (let i = 0; i < left.length; i++) {
        assert.ok(Number.isFinite(left[i]) && Math.abs(left[i]) <= 1.05);
        assert.ok(Number.isFinite(right[i]) && Math.abs(right[i]) <= 1.05);
      }
    }
    assert.ok(mod._synth_get_active_voices() <= 12);

    // Re-triggering same note reuses voice slot
    mod._synth_panic();
    mod._synth_note_on(0, 60, 100);
    renderStereo(mod, 256);
    mod._synth_note_on(0, 60, 120);
    renderStereo(mod, 256);
    assert.equal(mod._synth_get_active_voices(), 1);
  });

  it('loads and renders real hardware patches from DSR2000_voice_dump.syx without silence or NaN', async () => {
    const dumpPath = path.join(repoRoot, 'resources', 'DSR2000_voice_dump.syx');
    const parsed = parseSysexFile(fs.readFileSync(dumpPath));
    const mod = await createTestSynth(48000);
    mod._synth_set_chip(1);

    let audibleVoices = 0;
    for (let i = 0; i < 10; i++) {
      mod._synth_panic();
      loadPatch(mod, parsed.voices[i].values);
      mod._synth_note_on(0, 60, 110);
      const { left, right } = renderStereo(mod, 2400);
      for (let s = 0; s < left.length; s++) {
        assert.ok(Number.isFinite(left[s]) && Number.isFinite(right[s]));
        assert.ok(Math.abs(left[s]) <= 1.05 && Math.abs(right[s]) <= 1.05);
      }
      if (rms(left, 240) > 0.005) {
        audibleVoices++;
      }
    }
    assert.ok(audibleVoices >= 8, `Expected >= 8/10 real DSR-2000 voices audible, got ${audibleVoices}`);
  });

  it('plays independent multitimbral ROM voices across MIDI channels with octave transpose and isolated live ch15', async () => {
    const mod = await createTestSynth(48000);
    // Load DSR-2000 ROM voices into OPZ bank and PSS-780 ROM voices into OPU bank
    loadBankVoice(mod, 1, 0, DSR2000_FACTORY_PRESETS[0].values);   // 00 Bright E. Piano (M1)
    loadBankVoice(mod, 1, 4, DSR2000_FACTORY_PRESETS[4].values);   // 04 Elec Bass (M1)
    loadBankVoice(mod, 1, 36, DSR2000_FACTORY_PRESETS[36].values); // 36 Synth Flute (M2 -> needs -12 transpose)
    loadBankVoice(mod, 0, 0, PSS480_FACTORY_PRESETS[0].values);    // 00 Piano 1
    loadBankVoice(mod, 0, 63, PSS480_FACTORY_PRESETS[63].values);  // 63 Wood Bass 1

    // OPZ multitimbral check: Flute (ch 0, -12 transpose), Bass (ch 1), Live editor patch (ch 15 = -1)
    mod._synth_set_chip(1);
    mod._synth_program_change(0, 36, -12);
    mod._synth_program_change(1, 4, 0);
    mod._synth_program_change(15, -1, 0);

    // Note on ch 0 (ROM voice 36 has Chorus=1 in patch, but ROM voices stay single-slot for full polyphony!)
    mod._synth_note_on(0, 69, 110);
    mod._synth_note_on(1, 45, 110);
    mod._synth_note_on(15, 60, 110);
    assert.equal(mod._synth_get_active_voices(), 3);

    // Tweaking live editor patch must not silence or break ROM channels
    mod._synth_set_param(14, 0); // Mute live op 0
    const mix = renderStereo(mod, 4800);
    assert.ok(rms(mix.left, 480) > 0.02, 'ROM voices on ch 0/1 should remain audible when live patch muted');

    // OPU multitimbral check
    mod._synth_set_chip(0);
    mod._synth_program_change(0, 0, 0);
    mod._synth_program_change(1, 63, 0);
    mod._synth_note_on(0, 64, 110);
    mod._synth_note_on(1, 40, 110);
    assert.equal(mod._synth_get_active_voices(), 2);
    const opuMix = renderStereo(mod, 4800);
    assert.ok(rms(opuMix.left, 480) > 0.05, 'OPU multitimbral ROM voices should produce audible mix');

    mod._synth_reset_programs();
    mod._synth_panic();
    assert.equal(mod._synth_get_active_voices(), 0);
  });
});
