import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import createYmfmSynth from '../src/synth/ymfm-synth.js';
import { parseSysexFile, paramsPss480, paramsDsr2000, paramsOpll } from '../src/portasound.js';
import { DSR2000_FACTORY_PRESETS } from '../src/dsr2000Presets.js';
import { PSS480_FACTORY_PRESETS } from '../src/pss480Presets.js';
import { PSS140_FACTORY_PRESETS } from '../src/pss140Presets.js';
import { PSS270_FACTORY_PRESETS } from '../src/pss270Presets.js';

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

  it('handles sustain pedal, virtual multi-chip polyphony, voice stealing, and same-note reuse cleanly', async () => {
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

    // Virtual 2x OPU (24 voices): 24 simultaneous notes play without stealing
    for (let note = 48; note < 72; note++) {
      mod._synth_note_on(0, note, 100);
    }
    assert.equal(mod._synth_get_active_voices(), 24);
    const opu24 = renderStereo(mod, 512);
    assert.ok(rms(opu24.left, 64) > 0.05);

    // Trigger beyond 24 voices -> steals cleanly, bounded finite output
    for (let note = 72; note < 80; note++) {
      mod._synth_note_on(0, note, 100);
      const { left, right } = renderStereo(mod, 256);
      for (let i = 0; i < left.length; i++) {
        assert.ok(Number.isFinite(left[i]) && Math.abs(left[i]) <= 1.05);
        assert.ok(Number.isFinite(right[i]) && Math.abs(right[i]) <= 1.05);
      }
    }
    assert.ok(mod._synth_get_active_voices() <= 24);

    // Virtual 2x OPZ (16 voices): 8 DSR-2000 Chorus notes hold all 16 voices without stealing
    mod._synth_set_chip(1);
    loadPatch(mod, paramsDsr2000.map((p) => p.value));
    mod._synth_set_param(4, 1); // DSR-2000 Chorus ON
    for (let note = 48; note < 56; note++) {
      mod._synth_note_on(0, note, 100);
    }
    assert.equal(mod._synth_get_active_voices(), 16);
    const opz16 = renderStereo(mod, 512);
    assert.ok(rms(opz16.left, 64) > 0.05);
    mod._synth_set_param(4, 0);

    // Virtual 3x OPLL (27 voices): 13 dual-layer notes hold 26 voices without stealing
    mod._synth_set_chip(2);
    loadPatch(mod, PSS270_FACTORY_PRESETS[2].values); // 02 Honky-Tonk Piano (dual-layer)
    for (let note = 48; note < 61; note++) {
      mod._synth_note_on(15, note, 100);
    }
    assert.equal(mod._synth_get_active_voices(), 26);
    const opll26 = renderStereo(mod, 512);
    assert.ok(rms(opll26.left, 64) > 0.05);

    // Re-triggering same note reuses voice slot
    mod._synth_set_chip(0);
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

    // Overriding lead channel (ch 0) to live patch (-1) switches ch 0 to live editor while ch 1 stays on ROM
    mod._synth_panic();
    mod._synth_set_chip(2); // OPLL
    loadPatch(mod, PSS270_FACTORY_PRESETS[2].values); // 02 Honky-Tonk Piano (dual-layer = 2 slots/note)
    mod._synth_program_change(0, 4, 0); // ROM Electric Piano (1 slot)
    mod._synth_program_change(1, 6, 0); // ROM Bass (1 slot)
    mod._synth_note_on(0, 64, 110);
    mod._synth_note_on(1, 40, 110);
    assert.equal(mod._synth_get_active_voices(), 2, 'ROM lead + ROM bass use 1 slot each');

    mod._synth_panic();
    mod._synth_program_change(0, -1, 0); // Override lead ch 0 with live dual-layer editor patch
    mod._synth_note_on(0, 64, 110);
    mod._synth_note_on(1, 40, 110);
    assert.equal(mod._synth_get_active_voices(), 3, 'Overridden lead ch 0 uses 2 dual-layer slots while ch 1 stays 1 ROM slot');
    const overrideMix = renderStereo(mod, 4800);
    assert.ok(rms(overrideMix.left, 480) > 0.05, 'Lead override mix should be audible');

    mod._synth_reset_programs();
    mod._synth_panic();
    assert.equal(mod._synth_get_active_voices(), 0);
  });

  it('synthesizes tuned A4 (440 Hz), Fireworks, Comet with HD6301 FX Speed, dual-layer voices, and Stereo Symphonic on OPLL (YM2413)', async () => {
    const mod = await createTestSynth(48000);
    mod._synth_set_chip(2); // CHIP_OPLL (YM2413 / YM2420)

    // 1. Concert pitch A4 (440 Hz) pure sine carrier check
    const sine = paramsOpll.map((p) => p.value);
    sine[0] = 0;   // Modulator Level = 0
    sine[2] = 1;   // Carrier Mult = 1x
    sine[4] = 0;   // Carrier Wave = Sine
    sine[7] = 15;  // Carrier Attack = fastest
    sine[9] = 0;   // Carrier Decay = hold
    sine[11] = 15; // Carrier Sustain = max
    sine[21] = 1;  // Carrier Hold EG = sustained
    loadPatch(mod, sine);

    mod._synth_note_on(15, 69, 127); // A4
    const a4 = renderStereo(mod, 4800);
    assert.ok(rms(a4.left, 480) > 0.1, 'OPLL A4 should produce audible signal');
    const hz = estimateHz(a4.left, 48000, 960);
    assert.ok(Math.abs(hz - 440.0) < 2.5, `OPLL A4 frequency out of tune: ${hz} Hz`);

    // Pitch bend +2 semitones -> B4 (~493.88 Hz)
    mod._synth_pitch_bend(15, 0x7f, 0x7f);
    const bent = renderStereo(mod, 4800);
    const bentHz = estimateHz(bent.left, 48000, 960);
    assert.ok(Math.abs(bentHz - 493.88) < 3.5, `OPLL bent frequency out of range: ${bentHz} Hz`);
    mod._synth_pitch_bend(15, 0x00, 0x40);
    mod._synth_panic();

    // 2. Fireworks (#26 PSS-140 == #87 PSS-270 custom FM bytes): pure OPLL chaotic feedback ramp
    const fw140 = PSS140_FACTORY_PRESETS[26];
    const fw270 = PSS270_FACTORY_PRESETS[87];
    assert.equal(fw140.name, '26 Fireworks');
    assert.equal(fw270.name, '87 Fireworks');
    assert.deepEqual(fw140.values.slice(0, 24), fw270.values.slice(0, 24));

    loadPatch(mod, fw270.values);
    mod._synth_note_on(15, 60, 127);
    const fwBuf = renderStereo(mod, 48000 * 1.5); // 1.5 seconds
    const earlyRms = rms(fwBuf.left.subarray(2400, 7200));
    const midRms = rms(fwBuf.left.subarray(24000, 48000));
    assert.ok(earlyRms > 0.01 && midRms > 0.03, `Fireworks should evolve audibly (early=${earlyRms}, mid=${midRms})`);

    // Count zero-crossings density increase as Mod AR=1 ramps into FB=7 chaotic FM crackle
    const zcRate = (buf, s, e) => {
      let c = 0;
      for (let i = s + 1; i < e; i++) if (buf[i - 1] <= 0 && buf[i] > 0) c++;
      return c;
    };
    const earlyZc = zcRate(fwBuf.left, 2400, 7200);
    const lateZc = zcRate(fwBuf.left, 48000, 52800);
    assert.ok(lateZc > earlyZc * 1.5, `Fireworks should build into denser chaotic FM harmonics (early=${earlyZc}, late=${lateZc})`);
    mod._synth_panic();

    // 3. Comet (#86 PSS-270): exact HD6301 FX 0x07 octave cycling + fade-out, and FX Speed 0.5x scaling
    const comet = PSS270_FACTORY_PRESETS[86];
    assert.equal(comet.name, '86 Comet');
    assert.equal(comet.values[26], 8); // FX 0x07 + 1

    loadPatch(mod, comet.values);
    mod._synth_note_on(15, 60, 127); // C4
    // Render 500 ms at 1.0x FX speed (step duration = 12 * 9.216 ms = 110.6 ms)
    const comet1x = renderStereo(mod, 24000);
    // Window A (40..90ms = Step 1: block 0), Window B (150..200ms = Step 2: block +1 -> ~2x freq), Window C (260..310ms = Step 0: block -1 -> ~0.5x freq)
    const zcA = zcRate(comet1x.left, 1920, 4320);
    const zcB = zcRate(comet1x.left, 7200, 9600);
    const zcC = zcRate(comet1x.left, 12480, 14880);
    assert.ok(zcB > zcA * 1.5, `Comet step 2 should jump up an octave (zcA=${zcA}, zcB=${zcB})`);
    assert.ok(zcC < zcA * 0.7, `Comet step 0 should drop an octave below center (zcA=${zcA}, zcC=${zcC})`);
    mod._synth_panic();

    // Slow HD6301 FX Speed to 0.5x (param 30 = 4): Window B (150..200ms) is STILL in Step 1 (center octave)!
    const slowComet = comet.values.slice();
    slowComet[30] = 4; // 0.5x -> 221.2 ms per step
    loadPatch(mod, slowComet);
    mod._synth_note_on(15, 60, 127);
    const cometHalf = renderStereo(mod, 24000);
    const slowZcA = zcRate(cometHalf.left, 1920, 4320);
    const slowZcB = zcRate(cometHalf.left, 7200, 9600);
    assert.ok(
      Math.abs(slowZcB - slowZcA) < slowZcA * 0.25,
      `At 0.5x FX speed, Comet should still be on step 1 at 150..200ms (slowZcA=${slowZcA}, slowZcB=${slowZcB})`
    );
    mod._synth_panic();

    // 4. Retriggering FX presets (b2 = 0x60: Telephone Bell #83 & Machine Gun #98 must keep retriggering while held)
    loadPatch(mod, PSS270_FACTORY_PRESETS[83].values); // Telephone Bell (dual antiphase 36.9 ms ring)
    mod._synth_note_on(15, 60, 127);
    const phone = renderStereo(mod, 24000); // 500 ms
    const phoneLateRms = rms(phone.left.subarray(14400, 24000));
    assert.ok(phoneLateRms > 0.08, `Telephone Bell should keep ringing continuously while held (lateRms=${phoneLateRms})`);
    mod._synth_note_off(15, 60);
    renderStereo(mod, 24000); // 500 ms release -> should decay cleanly without retriggering after noteOff
    const phoneAfterOff = renderStereo(mod, 4800);
    assert.ok(rms(phoneAfterOff.left) < 0.02, `Telephone Bell should stop retriggering after noteOff`);
    mod._synth_panic();

    loadPatch(mod, PSS270_FACTORY_PRESETS[98].values); // Machine Gun (73.7 ms bursts)
    mod._synth_note_on(15, 60, 127);
    const mg = renderStereo(mod, 24000); // 500 ms
    const mgLateRms = rms(mg.left.subarray(14400, 24000));
    assert.ok(mgLateRms > 0.03, `Machine Gun should keep firing bursts while held (lateRms=${mgLateRms})`);
    mod._synth_panic();

    // 5. Dual-layer voices (Emergency Alarm #84 & Oboe + Vibraphone #62) & Stereo Symphonic
    loadPatch(mod, PSS270_FACTORY_PRESETS[84].values); // Emergency Alarm (2 layers: FX 0x13 + FX 0x14)
    mod._synth_note_on(15, 60, 127);
    assert.equal(mod._synth_get_active_voices(), 2);
    const alarm = renderStereo(mod, 4800);
    assert.ok(rms(alarm.left, 480) > 0.05);
    mod._synth_panic();

    loadPatch(mod, PSS270_FACTORY_PRESETS[62].values); // Oboe & Vibraphone (ROM 6 + ROM 12)
    mod._synth_note_on(15, 64, 127);
    assert.equal(mod._synth_get_active_voices(), 2);
    const dualRom = renderStereo(mod, 4800);
    assert.ok(rms(dualRom.left, 480) > 0.03);
    mod._synth_panic();

    // 6. Authentic MN3206 Stereo Symphonic (zero voice cost, inverted-phase stereo matrix) & Unison
    loadPatch(mod, PSS270_FACTORY_PRESETS[0].values);
    mod._synth_set_symphonic(1);
    mod._synth_set_symphonic_rate(20);  // 2.18 Hz hardware LFO
    mod._synth_set_symphonic_depth(25); // 50% hardware MN3206 sweep
    mod._synth_note_on(15, 60, 127);
    assert.equal(mod._synth_get_active_voices(), 1, 'MN3206 Stereo Symphonic must consume zero extra voices');
    const symphOut = renderStereo(mod, 9600);
    let symphDiffSq = 0;
    for (let i = 1440; i < symphOut.left.length; i++) {
      const d = symphOut.left[i] - symphOut.right[i];
      symphDiffSq += d * d;
    }
    assert.ok(
      Math.sqrt(symphDiffSq / (symphOut.left.length - 1440)) > 0.02,
      'MN3206 Stereo Symphonic should generate strong inverted-phase L-R stereo width'
    );
    mod._synth_set_symphonic(0);
    mod._synth_panic();

    // Verify exact mono-sum wet cancellation (L = Dry - Wet, R = Dry + Wet => (L + R)/2 == Dry)
    const dryMod = await createTestSynth(48000);
    dryMod._synth_set_chip(2);
    loadPatch(dryMod, sine);
    dryMod._synth_note_on(15, 69, 96);
    const dryRef = renderStereo(dryMod, 4800);

    const wetMod = await createTestSynth(48000);
    wetMod._synth_set_chip(2);
    loadPatch(wetMod, sine);
    wetMod._synth_set_symphonic(1);
    wetMod._synth_set_symphonic_depth(25);
    wetMod._synth_note_on(15, 69, 96);
    const wetRef = renderStereo(wetMod, 4800);
    let monoErrSq = 0;
    let wetSideSq = 0;
    for (let i = 1440; i < 4800; i++) {
      const monoSum = 0.5 * (wetRef.left[i] + wetRef.right[i]);
      const err = monoSum - dryRef.left[i];
      monoErrSq += err * err;
      const side = wetRef.right[i] - wetRef.left[i];
      wetSideSq += side * side;
    }
    assert.ok(
      Math.sqrt(monoErrSq / (4800 - 1440)) < 1e-6,
      'Inverted-phase Stereo Symphonic matrix should cancel wet cleanly in mono sum'
    );
    assert.ok(
      Math.sqrt(wetSideSq / (4800 - 1440)) > 0.05,
      'Stereo Symphonic should produce strong side channel (R - L = 2*Wet)'
    );

    // Symphonic Depth = 0 suppresses wet signal; higher depth increases side energy
    wetMod._synth_set_symphonic_depth(0);
    const depthZero = renderStereo(wetMod, 4800);
    let depthZeroSideSq = 0;
    for (let i = 1440; i < 4800; i++) {
      const side = depthZero.right[i] - depthZero.left[i];
      depthZeroSideSq += side * side;
    }
    assert.ok(Math.sqrt(depthZeroSideSq / (4800 - 1440)) < 1e-5, 'Symphonic Depth=0 should produce zero wet side signal');

    wetMod._synth_set_symphonic_depth(50);
    wetMod._synth_set_symphonic_rate(38);
    const depthMax = renderStereo(wetMod, 4800);
    let depthMaxSideSq = 0;
    for (let i = 1440; i < 4800; i++) {
      const side = depthMax.right[i] - depthMax.left[i];
      depthMaxSideSq += side * side;
    }
    assert.ok(
      Math.sqrt(depthMaxSideSq / (4800 - 1440)) > Math.sqrt(wetSideSq / (4800 - 1440)),
      'Symphonic Depth=50 should exceed nominal hardware Depth=25 side energy'
    );

    // Unison composes cleanly with OPLL dual-layer (4 slots/note, 6 notes = 24 voices without stealing)
    mod._synth_set_unison(1);
    mod._synth_set_unison_detune(0);
    loadPatch(mod, sine);
    mod._synth_reset();
    mod._synth_set_chip(2);
    loadPatch(mod, sine);
    mod._synth_set_unison(1);
    mod._synth_set_unison_detune(0);
    mod._synth_note_on(15, 60, 110);
    assert.equal(mod._synth_get_active_voices(), 2);
    const uniZero = renderStereo(mod, 4800);
    let uniZeroDiffSq = 0;
    for (let i = 480; i < uniZero.left.length; i++) {
      const d = uniZero.left[i] - uniZero.right[i];
      uniZeroDiffSq += d * d;
    }
    assert.ok(Math.sqrt(uniZeroDiffSq / (uniZero.left.length - 480)) < 1e-4, 'Unison Detune=0 should have identical L/R');

    // Live Unison detune update widens held voices immediately
    mod._synth_set_unison_detune(25);
    const uniWide = renderStereo(mod, 4800);
    let uniWideDiffSq = 0;
    for (let i = 480; i < uniWide.left.length; i++) {
      const d = uniWide.left[i] - uniWide.right[i];
      uniWideDiffSq += d * d;
    }
    assert.ok(Math.sqrt(uniWideDiffSq / (uniWide.left.length - 480)) > 0.02, 'Live Unison Detune=25 should widen held voices');
    mod._synth_panic();

    // 6 Dual-Layer + Unison notes on 3x OPLL -> 24 voices without stealing
    loadPatch(mod, PSS270_FACTORY_PRESETS[2].values); // 02 Honky-Tonk Piano (dual-layer)
    for (let note = 48; note < 54; note++) {
      mod._synth_note_on(15, note, 100);
    }
    assert.equal(mod._synth_get_active_voices(), 24);
    mod._synth_set_unison(0);
    mod._synth_set_unison_detune(5);
    mod._synth_panic();

    // Unison also works on OPU (2x YM3420 = 24 voices -> 12 Unison notes without stealing)
    mod._synth_set_chip(0);
    loadPatch(mod, paramsPss480.map((p) => p.value));
    mod._synth_set_unison(1);
    mod._synth_set_unison_detune(12);
    for (let note = 48; note < 60; note++) {
      mod._synth_note_on(15, note, 100);
    }
    assert.equal(mod._synth_get_active_voices(), 24);
    const opuUni = renderStereo(mod, 1024);
    assert.ok(rms(opuUni.left, 128) > 0.05);
    mod._synth_set_unison(0);
    mod._synth_set_unison_detune(5);
    mod._synth_set_chip(2);
    mod._synth_panic();

    // 5. Multitimbral OPLL demo (channels 0..14 use YM2413 built-in ROM 1..15 while ch 15 stays custom)
    loadPatch(mod, PSS140_FACTORY_PRESETS[26].values);
    mod._synth_program_change(0, 3, 0); // ROM 3 Piano
    mod._synth_program_change(1, 14, 0); // ROM 14 Acoustic Bass
    mod._synth_program_change(15, -1, 0); // Live editor
    mod._synth_note_on(0, 64, 110);
    mod._synth_note_on(1, 40, 110);
    mod._synth_note_on(15, 60, 110);
    assert.equal(mod._synth_get_active_voices(), 3);
    const opllMix = renderStereo(mod, 4800);
    assert.ok(rms(opllMix.left, 480) > 0.05);

    mod._synth_reset_programs();
    mod._synth_panic();
    assert.equal(mod._synth_get_active_voices(), 0);
  });

  it('glides pitch linearly with Portamento and Porta Time across OPU, OPZ, and OPLL', async () => {
    const mod = await createTestSynth(48000);
    mod._synth_set_chip(2); // OPLL
    const sine = paramsOpll.map((p) => p.value);
    sine[0] = 0;
    sine[2] = 1;
    sine[4] = 0;
    sine[7] = 15;
    sine[9] = 0;
    sine[11] = 15;
    sine[21] = 1;
    loadPatch(mod, sine);

    mod._synth_set_portamento(1);
    mod._synth_set_portamento_time(30); // ~153 ms linear glide
    // Seed starting pitch at A3 (220 Hz)
    mod._synth_note_on(15, 57, 127);
    renderStereo(mod, 1200);
    mod._synth_note_off(15, 57);
    renderStereo(mod, 1200);

    // Trigger A4 (440 Hz): should glide smoothly upward from 220 Hz through ~311 Hz midpoint to 440 Hz
    mod._synth_note_on(15, 69, 127);
    const glide = renderStereo(mod, 14400); // 300 ms
    const earlyHz = estimateHz(glide.left.subarray(480, 2400), 48000, 0);    // 10..50 ms
    const midHz = estimateHz(glide.left.subarray(3360, 5280), 48000, 0);     // 70..110 ms
    const lateHz = estimateHz(glide.left.subarray(10000, 14400), 48000, 0);  // 210..300 ms
    assert.ok(earlyHz > 215 && earlyHz < 290, `Expected early-glide frequency in 215..290 Hz, got ${earlyHz}`);
    assert.ok(midHz > earlyHz + 40 && midHz < 420, `Expected mid-glide frequency rising smoothly, got ${midHz}`);
    assert.ok(Math.abs(lateHz - 440.0) < 3.0, `Expected settled target 440 Hz after glide, got ${lateHz}`);

    // Disabling portamento snaps immediately to target pitch
    mod._synth_set_portamento(0);
    mod._synth_note_off(15, 69);
    renderStereo(mod, 1200);
    mod._synth_note_on(15, 57, 127);
    const instant = renderStereo(mod, 4800);
    const instantHz = estimateHz(instant.left, 48000, 960);
    assert.ok(Math.abs(instantHz - 220.0) < 3.0, `Expected instant 220 Hz with portamento off, got ${instantHz}`);
  });

  it('synthesizes YM2413 (OPLL) silicon FM rhythm and YM3419 (RYP7) 8-bit/12-bit PCM rhythm on MIDI CH 10', async () => {
    const mod = await createTestSynth(48000);

    // 1. OPLL (YM2413) built-in 5-voice silicon FM rhythm (no ROM needed, zero melodic voice stealing)
    mod._synth_set_chip(2);
    for (const gmDrum of [36, 38, 42, 45, 49]) {
      mod._synth_panic();
      mod._synth_note_on(9, gmDrum, 115);
      assert.equal(mod._synth_get_active_voices(), 0, 'CH 10 rhythm should not steal melodic voices');
      const out = renderStereo(mod, 4800);
      let maxAbs = 0;
      for (let i = 0; i < out.left.length; i++) {
        assert.ok(Number.isFinite(out.left[i]) && Number.isFinite(out.right[i]));
        maxAbs = Math.max(maxAbs, Math.abs(out.left[i]));
      }
      assert.ok(rms(out.left, 0) > 0.005, `Expected audible OPLL FM rhythm for GM ${gmDrum}`);
      assert.ok(maxAbs <= 1.0, `Expected soft-clipped OPLL rhythm peak <= 1.0, got ${maxAbs}`);
      mod._synth_note_off(9, gmDrum);
    }

    // 2. YM3419 (RYP7) PCM rhythm from bundled 128 KB PSS-480 ROM on OPU & OPZ
    const romPath = path.join(repoRoot, 'public', 'synth', 'pss480-ryp7.bin');
    const romBytes = fs.readFileSync(romPath);
    const romPtr = mod._malloc(romBytes.length);
    mod.HEAPU8.set(romBytes, romPtr);
    const loaded = mod._synth_load_rhythm_rom(romPtr, romBytes.length);
    mod._free(romPtr);
    assert.equal(loaded, 1, 'pss480-ryp7.bin should load cleanly into YM3419 RYP7 engine');

    for (const chipId of [0, 1]) {
      mod._synth_set_chip(chipId);
      for (const gmDrum of [36, 37, 38, 42, 45, 48, 49, 51]) {
        mod._synth_panic();
        mod._synth_note_on(9, gmDrum, 115);
        assert.equal(mod._synth_get_active_voices(), 0);
        const out = renderStereo(mod, 4800);
        let maxAbs = 0;
        for (let i = 0; i < out.left.length; i++) {
          assert.ok(Number.isFinite(out.left[i]) && Number.isFinite(out.right[i]));
          maxAbs = Math.max(maxAbs, Math.abs(out.left[i]), Math.abs(out.right[i]));
        }
        assert.ok(
          rms(out.left, 0) > 0.015 || rms(out.right, 0) > 0.015,
          `Expected audible RYP7 PCM drum for GM ${gmDrum} on chip ${chipId}`
        );
        assert.ok(maxAbs <= 1.0);
      }
    }

    // 3. Hi-hat choke group: Closed HH (42) chokes ringing Open HH (46)
    mod._synth_set_chip(0);
    mod._synth_panic();
    mod._synth_note_on(9, 46, 120); // Open HH (~0.45s tail)
    renderStereo(mod, 2400);        // 50 ms
    mod._synth_note_on(9, 42, 120); // Closed HH (~0.09s) chokes Open HH
    renderStereo(mod, 7200);        // 150 ms -> both choked Open HH and short Closed HH finished
    const tail = renderStereo(mod, 2400);
    assert.ok(rms(tail.left, 0) < 0.002, `Expected choked hi-hat tail to be silent, got ${rms(tail.left, 0)}`);
  });
});
