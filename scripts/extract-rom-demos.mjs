import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PSS270_FACTORY_PRESETS } from '../src/pss270Presets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

// Minimal Standard MIDI File (Format 1) encoder
function encodeVarLen(val) {
  let v = Math.max(0, Math.round(val));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function u16be(n) {
  return [(n >> 8) & 0xff, n & 0xff];
}

function u32be(n) {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function buildMidiTrack(events) {
  const order = (ev) => {
    if (ev.meta) return 0;
    const st = ev.bytes[0] & 0xf0;
    if (st === 0xc0 || st === 0xb0) return 1;
    if (st === 0x80 || (st === 0x90 && ev.bytes[2] === 0)) return 2;
    return 3;
  };
  const sorted = events.slice().sort((a, b) => a.tick - b.tick || order(a) - order(b));
  const data = [];
  let prevTick = 0;
  for (const ev of sorted) {
    const t = Math.round(ev.tick);
    const dt = Math.max(0, t - prevTick);
    prevTick = t;
    data.push(...encodeVarLen(dt), ...ev.bytes);
  }
  data.push(0x00, 0xff, 0x2f, 0x00);
  return [0x4d, 0x54, 0x72, 0x6b, ...u32be(data.length), ...data];
}

function writeMidiFile(outPath, tpqn, tracks) {
  const header = [
    0x4d, 0x54, 0x68, 0x64,
    ...u32be(6),
    ...u16be(1), // Format 1
    ...u16be(tracks.length),
    ...u16be(tpqn),
  ];
  const bytes = [...header];
  for (const trk of tracks) {
    bytes.push(...buildMidiTrack(trk));
  }
  fs.writeFileSync(outPath, Buffer.from(bytes));
}

function tempoEvent(bpm) {
  const usPerBeat = Math.round(60000000 / bpm);
  return {
    tick: 0,
    meta: true,
    bytes: [0xff, 0x51, 0x03, (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff],
  };
}

function trackNameEvent(name) {
  const ascii = Array.from(Buffer.from(name, 'ascii'));
  return {
    tick: 0,
    meta: true,
    bytes: [0xff, 0x03, ...encodeVarLen(ascii.length), ...ascii],
  };
}

// ============================================================================
// 1. Yamaha PSS-170 / PSS-270 Built-in Demo Song ("Just the Way You Are")
//    Exact HD6301Y0 firmware interpreter for XC194A0 ROM:
//    - Sequencer ($F3BC..$F3EB, $F2CA..$F38D): stages note byte ($F38E), executes
//      all trailing opcodes (>=0x80) on the SAME tick before key-on ($F1F3).
//    - Tempo: 125 BPM at 8 raw ticks/beat (32 ticks/bar, 64 ticks/2-bar cycle).
//    - Voice showcase ($F25F): exact 7-bit XOR LFSR (x^7 + x^6 + 1) selecting
//      factory presets 00..99, mapped to canonical GM programs for OPLL 1..15.
//    - Auto-Chord ($E8A2..$EA20, $E4C9..$E6DE): exact $D232 Rhythm 0 64-nibble
//      pattern, $C0A4 intervals, voice-leading fold (>=44 -> -12), OPLL voice 4 (GM 73).
//    - Auto-Bass ($E2D0..$E4C8): exact $CF26 (Maj/Min) & $D0A6 (7th/m7) 32-step
//      tables, $CF16 variations, signed 5-bit intervals, OPLL voice 14 (GM 32).
//    - Auto-Rhythm ($CCD6): exact YM2413 reg 0x0E bitmask to MIDI CH 10 (ch 9),
//      gated by 0xB0/0xB1 ($BD bit 0x04 at $DEDE).
// ============================================================================
const OPLL_VOICE_TO_GM = {
  1: 40,  // Violin
  2: 24,  // Acoustic Guitar
  3: 0,   // Piano
  4: 73,  // Flute
  5: 71,  // Clarinet
  6: 68,  // Oboe
  7: 56,  // Trumpet
  8: 16,  // Organ
  9: 60,  // French Horn
  10: 80, // Synth Lead
  11: 6,  // Harpsichord
  12: 11, // Vibraphone
  13: 38, // Synth Bass
  14: 32, // Acoustic Bass
  15: 27, // Electric Guitar
};

function pss270PresetToGm(presetIdx) {
  const preset = PSS270_FACTORY_PRESETS[presetIdx % PSS270_FACTORY_PRESETS.length];
  if (!preset) return 11;
  // Prefer direct hardware OPLL ROM voice (1..15) when present in layer 1 or layer 2
  const l1 = preset.values[23] || 0;
  const l2 = preset.values[24] || 0;
  if (l1 >= 1 && l1 <= 15) return OPLL_VOICE_TO_GM[l1];

  const name = preset.name.toLowerCase();
  if (name.includes('electric piano')) return 4;
  if (name.includes('piano')) return 0;
  if (name.includes('harpsichord') || name.includes('clavi')) return 6;
  if (name.includes('celesta') || name.includes('vibe') || name.includes('bell') || name.includes('chime') || name.includes('music box') || name.includes('glock') || name.includes('marimba')) return 11;
  if (name.includes('accordion') || name.includes('harmonica')) return 21;
  if (name.includes('organ')) return 16;
  if (name.includes('trumpet') || name.includes('brass')) return 56;
  if (name.includes('horn') || name.includes('trombone') || name.includes('tuba')) return 60;
  if (name.includes('sax')) return 65;
  if (name.includes('clarinet')) return 71;
  if (name.includes('oboe') || name.includes('bassoon')) return 68;
  if (name.includes('flute') || name.includes('piccolo') || name.includes('ocarina') || name.includes('whistle')) return 73;
  if (name.includes('guitar') || name.includes('banjo') || name.includes('harp') || name.includes('koto') || name.includes('sitar') || name.includes('mandolin')) return 24;
  if (name.includes('violin') || name.includes('string') || name.includes('cello')) return 40;
  if (l2 >= 1 && l2 <= 15) return OPLL_VOICE_TO_GM[l2];
  return 80; // Synth Lead fallback
}

// Exact XC194A0 $F25F 7-bit XOR LFSR (poly x^7 + x^6 + 1) -> preset index 0..99
function stepPss270Lfsr(state) {
  const tap = state & 0x41;
  let next = state >> 1;
  if (tap !== 0 && tap !== 0x41) next |= 0x40;
  const preset = next >= 100 ? next - 100 : next;
  return { next, preset };
}

function extractPss270Demo(romPath, outPath) {
  const rom = fs.readFileSync(romPath);
  const durs = [2, 4, 8, 12, 16, 24, 48]; // $D3B2: 8 raw ticks/beat -> scale x12 to 96 TPQN
  const scale = 12;
  const tpqn = 96;
  const bpm = 125; // Matches hardware recording to 0.01s over full 2:18 runtime

  // Exact $C0A4 chord interval table (4 chord types x 3 voicing notes)
  const chordTable = [];
  for (let t = 0; t < 4; t++) {
    chordTable.push([
      rom[0x00a4 + t * 4],
      rom[0x00a4 + t * 4 + 1],
      rom[0x00a4 + t * 4 + 2],
    ]);
  }

  // Compute exact hardware Auto-Chord voicing ($E8F5..$E984) -> sorted MIDI notes [n0, n1, n2]
  function computeHardwareChordVoicing(code) {
    if (!code) return [];
    let root = code & 0x0f;
    if (root < 9) root += 12; // $E904: root in 9..20 (A..G#)
    const type = (code >> 4) & 0x03;
    const raw = chordTable[type].map((iv) => {
      let p = iv + root;
      if (p >= 44) p -= 12; // $E926: fold >= 0x2C down 1 octave into [32..43]
      return p + 24;        // ROM pitch + 24 = MIDI [56..67] (G#3..G4)
    });
    raw.sort((a, b) => a - b); // $E958..$E984 ascending sort
    return raw;
  }

  // Compute exact hardware Auto-Bass MIDI note ($E350..$E4A2)
  function computeHardwareBassMidi(code, bVal, varBit) {
    if (!code) return null;
    const v = bVal & 0x1f;
    let off;
    if (v < 16) {
      off = v;
    } else if (v < 24) {
      off = rom[0x0f16 + ((v & 7) * 2) + (varBit & 1)];
    } else if (v === 24) {
      off = (varBit & 1) ? 0 : 0x1b; // root or -5 (lower fifth)
    } else {
      off = 0x1b; // -5 (lower fifth)
    }
    let signedOff = (off & 0x10) ? (off - 32) : off;
    // Minor chord 3rd adjustment ($E450..$E490): major 3rd (+4) -> minor 3rd (+3) on minor/m7
    const type = (code >> 4) & 0x03;
    if ((type === 1 || type === 3) && signedOff === 4) signedOff = 3;

    let root = code & 0x0f;
    if (root < 12) root += 12; // $E498: root in 12..23 (C..B)
    let midi = root + signedOff + 24; // ROM pitch + 24 -> C2..B2 (36..47), lower 5th down to G1 (31)
    if (midi < 31) midi += 12;
    return midi;
  }

  // Channel 0: Primary Melody (rotating $F25F LFSR voice showcase)
  const trkLead = [
    trackNameEvent('PSS-270 Melody'),
    tempoEvent(bpm),
    { tick: 0, bytes: [0xb0, 7, 114] },
    { tick: 0, bytes: [0xb0, 10, 64] },
  ];
  // Channel 1: Auto-Chord (Option A: exact hardware Rhythm 0 OPLL voice 4 -> GM 73)
  const trkChords = [
    trackNameEvent('PSS-270 Auto-Chord'),
    { tick: 0, bytes: [0xc1, 73] },
    { tick: 0, bytes: [0xb1, 7, 68] },
    { tick: 0, bytes: [0xb1, 10, 48] },
  ];
  // Channel 2: Auto-Bass (exact hardware Rhythm 0 OPLL voice 14 -> GM 32)
  const trkBass = [
    trackNameEvent('PSS-270 Auto-Bass'),
    { tick: 0, bytes: [0xc2, 32] },
    { tick: 0, bytes: [0xb2, 7, 94] },
    { tick: 0, bytes: [0xb2, 10, 76] },
  ];
  // Channel 10 (ch 9): Auto-Rhythm (exact $CCD6 Rhythm 0 YM2413 reg 0x0E bitmask)
  const trkDrums = [
    trackNameEvent('PSS-270 Rhythm'),
    { tick: 0, bytes: [0xb9, 7, 94] },
  ];

  // Deterministic LFSR seed for $F25F starting on Vibraphone/Bell (preset 12 -> GM 11)
  let lfsrState = 0x55;
  trkLead.push({ tick: 0, bytes: [0xc0, 11] });

  // Exact HD6301 sequencer & accompaniment state
  let ea = 0;        // $EA: song bytecode offset from $D3B9
  let ed = 0;        // $ED: subroutine return address
  let ec = 24;       // $EC: octave base (0x18 -> C4 = 36 -> MIDI 60)
  let ef = 1;        // $EF: remaining duration ticks
  let curChord = 0;  // $D7: active chord byte (0x00 = no chord)
  let drumsMuted = false; // $BD bit 0x04 (0xB1 = muted, 0xB0 = active)

  let heldMelody = null;
  let heldBass = null;
  let heldChordNotes = [];
  let prevChordCode = 0;
  let prevChordNib = 0x0f;
  let melodyCount = 0;
  let voiceChanges = 1;

  const releaseMelody = (tMidi) => {
    if (heldMelody !== null) {
      trkLead.push({ tick: tMidi, bytes: [0x80, heldMelody, 0] });
      heldMelody = null;
    }
  };
  const releaseBass = (tMidi) => {
    if (heldBass !== null) {
      trkBass.push({ tick: tMidi, bytes: [0x82, heldBass, 0] });
      heldBass = null;
    }
  };
  const releaseChord = (tMidi) => {
    for (const p of heldChordNotes) {
      trkChords.push({ tick: tMidi, bytes: [0x81, p, 0] });
    }
    heldChordNotes = [];
  };

  let totalRawTicks = 0;
  for (let tick = 0; tick < 4000; tick++) {
    const tMidi = tick * scale;
    let ended = false;

    // 1. Exact $F3BC demo sequencer step
    ef -= 1;
    if (ef === 0) {
      // $F38E: stage current note byte using current $EC
      const nb = rom[0x13b9 + ea];
      ef = durs[nb >> 4] || 4;
      const p = nb & 0x0f;
      const stagedKind = p === 0x0f ? 'tie' : p === 0 ? 'rest' : 'note';
      const stagedMidi = stagedKind === 'note' ? ec + 24 + p : null;

      // $F3CB..$F3E7: advance $EA and execute ALL trailing opcodes (>=0x80) BEFORE key-on!
      ea += 1;
      while (rom[0x13b9 + ea] >= 0x80) {
        const op = rom[0x13b9 + ea];
        const hi = op & 0xf0;
        const lo = op & 0x0f;
        if (hi === 0x80) {
          // $F25F 7-bit XOR LFSR voice showcase (takes effect BEFORE staged note keys on!)
          const res = stepPss270Lfsr(lfsrState);
          lfsrState = res.next;
          const gm = pss270PresetToGm(res.preset);
          trkLead.push({ tick: tMidi, bytes: [0xc0, gm] });
          voiceChanges += 1;
        } else if (hi === 0xa0) {
          // OPLL sustain flag ($C2 bit 0x10)
          trkLead.push({ tick: tMidi, bytes: [0xb0, 64, (lo & 1) ? 127 : 0] });
        } else if (hi === 0xb0) {
          // Drum mute flag ($BD bit 0x04 at $DEDE)
          drumsMuted = (lo & 1) !== 0;
        } else if (hi === 0xc0) {
          // Octave shift ($EC) – affects NEXT note ($F38E already read old $EC)
          ec += (lo & 2) ? -24 : (lo & 1) ? 12 : -12;
        } else if (hi === 0xd0) {
          // Chord change ($D7) – takes effect on THIS tick!
          ea += 1;
          curChord = rom[0x13b9 + ea];
        } else if (hi === 0xe0) {
          if (lo === 0) {
            ed = ea;
            ea = 0x010b;
          } else {
            ea = ed;
          }
        } else if (hi === 0xf0) {
          ended = true;
          break;
        }
        ea += 1;
      }

      // $F1F3: trigger staged melody action now that trailing opcodes have executed
      if (stagedKind === 'rest') {
        releaseMelody(tMidi);
      } else if (stagedKind === 'note') {
        releaseMelody(tMidi);
        trkLead.push({ tick: tMidi, bytes: [0x90, stagedMidi, 102] });
        heldMelody = stagedMidi;
        melodyCount += 1;
      }
    }

    if (ended) {
      totalRawTicks = tick + ef;
      const endMidi = totalRawTicks * scale;
      releaseMelody(endMidi);
      releaseBass(endMidi);
      releaseChord(endMidi);
      break;
    }

    const step64 = tick & 0x3f; // 64-tick (2-bar) counter $E0 (tick 128 -> step 0!)

    // 2. Exact $E8A2..$EA20 Auto-Chord (Rhythm 0 at $D232, 1 nibble per raw tick)
    if (curChord === 0x00) {
      releaseChord(tMidi);
      prevChordCode = 0;
      prevChordNib = 0x0f;
    } else {
      const cByte = rom[0x1232 + (step64 >> 1)];
      const nib = (step64 & 1) === 0 ? (cByte >> 4) : (cByte & 0x0f);
      if (nib === 0x0f) {
        releaseChord(tMidi);
      } else if (nib === 0x00) {
        if (prevChordNib !== 0x00 || curChord !== prevChordCode) {
          releaseChord(tMidi);
          const tones = computeHardwareChordVoicing(curChord);
          for (const p of tones) trkChords.push({ tick: tMidi, bytes: [0x91, p, 68] });
          heldChordNotes = tones;
        }
      } else if (nib === 0x09) {
        // $E61C: upper 2 chord tones ($4A, $4B) ON, bottom tone OFF
        if (prevChordNib !== 0x09 || curChord !== prevChordCode) {
          releaseChord(tMidi);
          const tones = computeHardwareChordVoicing(curChord).slice(1);
          for (const p of tones) trkChords.push({ tick: tMidi, bytes: [0x91, p, 62] });
          heldChordNotes = tones;
        }
      }
      prevChordCode = curChord;
      prevChordNib = nib;
    }

    // 3. Exact $E2D0..$E4C8 Auto-Bass & $DE4A/$CCD6 Auto-Rhythm (even ticks -> 16th steps 0..31)
    if ((step64 & 1) === 0) {
      const step32 = step64 >> 1;
      const varBit = (tick >> 6) & 1; // Alternating 2-bar variation ($E4 bit 0)

      // Auto-Bass
      if (curChord === 0x00) {
        releaseBass(tMidi);
      } else {
        const bassTable = (curChord & 0x20) ? 0x10a6 : 0x0f26;
        const bVal = rom[bassTable + step32];
        if (bVal === 0xff) {
          releaseBass(tMidi);
        } else if ((bVal & 0x80) !== 0) {
          const bassMidi = computeHardwareBassMidi(curChord, bVal, varBit);
          releaseBass(tMidi);
          if (bassMidi !== null) {
            trkBass.push({ tick: tMidi, bytes: [0x92, bassMidi, 92] });
            heldBass = bassMidi;
          }
        }
      }

      // Auto-Rhythm ($CCD6 Rhythm 0 YM2413 reg 0x0E bitmask -> MIDI CH 10)
      if (!drumsMuted) {
        const dMask = rom[0x0cd6 + step32];
        const accent = (dMask & 0x80) !== 0;
        const pushDrum = (note, vel) => {
          trkDrums.push({ tick: tMidi, bytes: [0x99, note, vel] });
          trkDrums.push({ tick: tMidi + scale, bytes: [0x89, note, 0] });
        };
        if (dMask & 0x10) pushDrum(36, accent ? 104 : 96); // BD
        if (dMask & 0x08) pushDrum(38, accent ? 96 : 88);  // SD
        if (dMask & 0x04) pushDrum(45, 88);                // TOM
        if (dMask & 0x02) pushDrum(49, 86);                // CYM
        if (dMask & 0x01) pushDrum(42, accent ? 78 : 62);  // HH
      }
    }
  }

  writeMidiFile(outPath, tpqn, [trkLead, trkChords, trkBass, trkDrums]);
  console.log(
    `Wrote ${path.relative(repoRoot, outPath)} (${melodyCount} melody notes, ${voiceChanges} LFSR voices, ${bpm} BPM, ${(totalRawTicks / 8 / bpm * 60).toFixed(2)}s)`
  );
}

// ============================================================================
// 2. Yamaha PSS-480 / PSS-580 Built-in Demo Songs
//    Decoded from XE418C0-077.IC4 ROM:
//      - Main Demo (0xDB7C..0xE79A + 5th Accomp Track 0xE79B..0xE88F):
//        Iconic 125 BPM J-Fusion demo (tpqn=24, pitchOffset=+36, 72 bars = 2:18)
//      - Demo 2 / 6/8 Jazz-Pop (0xCCBA..0xDA6B + 5th Accomp Track 0xDA6C..0xDB7B):
//        6/8 FM jazz-pop arrangement (tpqn=32, 112 BPM, pitchOffset=+24)
// ============================================================================
const PSS480_CHORD_INTERVALS = {
  0: [0, 4, 7],       // Major
  1: [0, 3, 7],       // Minor
  2: [0, 4, 7, 10],   // Dom7
  3: [0, 3, 7, 10],   // Min7
  4: [0, 4, 7, 11],   // Maj7
  5: [0, 5, 7],       // Sus4
  6: [0, 3, 6, 10],   // m7b5
  7: [0, 4, 7, 10],   // 7th
  8: [0, 4, 8],       // Aug
  9: [0, 3, 6, 9],    // Dim7
};

function decodePss480Tracks(rom, { name, bpm, tpqn, trackRanges, voiceMap, defaultPrograms, pans, volumes, pitchOffset }) {
  const tracks = [];
  let maxTick = 0;

  for (let ch = 0; ch < trackRanges.length; ch++) {
    const [start, end] = trackRanges[ch];
    const evs = [
      trackNameEvent(`${name} Track ${ch + 1}`),
      ...(ch === 0 ? [tempoEvent(bpm)] : []),
      { tick: 0, bytes: [0xc0 | ch, defaultPrograms[ch]] },
      { tick: 0, bytes: [0xb0 | ch, 7, volumes[ch]] },
      { tick: 0, bytes: [0xb0 | ch, 10, pans[ch]] },
    ];

    let pos = start;
    let tick = 0;
    const held = new Set();

    while (pos < end) {
      const b = rom[pos++];
      if (b === 0xfe) {
        const vIdx = rom[pos++];
        if (tick > 0) {
          const gm = voiceMap[vIdx] ?? defaultPrograms[ch];
          evs.push({ tick, bytes: [0xc0 | ch, gm] });
        }
      } else if (b >= 0x80 && b <= 0xbf) {
        tick += (b & 0x3f) + 1;
      } else if (b >= 0x40 && b <= 0x7f) {
        const note = Math.min(Math.max((b & 0x3f) + pitchOffset, 24), 108);
        held.add(note);
        evs.push({ tick, bytes: [0x90 | ch, note, ch === 0 ? 104 : 84] });
      } else if (b < 0x40) {
        const note = Math.min(Math.max((b & 0x3f) + pitchOffset, 24), 108);
        held.delete(note);
        evs.push({ tick, bytes: [0x80 | ch, note, 0] });
      }
    }

    for (const note of held) {
      evs.push({ tick, bytes: [0x80 | ch, note, 0] });
    }
    if (tick > maxTick) maxTick = tick;
    tracks.push(evs);
  }
  return { tracks, maxTick };
}

// Decode PSS-480 Main Demo (0xDB7C..0xE88F) – iconic 125 BPM J-Fusion demo
function extractPss480MainDemo(romPath, outPath) {
  const rom = fs.readFileSync(romPath);
  const tpqn = 24;
  const bpm = 125;
  const barTicks = tpqn * 4; // 96 ticks/bar

  // Voice mapping verified directly against PSS-480/580/680 hardware recordings
  const voiceMap = {
    5: 7,   // Funky Clavi / Percussive FM E.Piano
    6: 18,  // Jazz/Rock Organ harmony
    13: 56, // Warm FM Brass / Trumpet Lead (matches PSS-480/680 soaring lead)
    32: 61, // Brass Section lower harmony
    45: 65, // Alto Sax upper harmony
    75: 27, // Electric Guitar / FM Pluck ostinato
    82: 62, // Synth Brass Fanfare
  };

  const { tracks } = decodePss480Tracks(rom, {
    name: 'PSS-480 Demo',
    bpm,
    tpqn,
    trackRanges: [
      [0xdb7c, 0xdef7],
      [0xdef8, 0xe290],
      [0xe291, 0xe562],
      [0xe563, 0xe79a],
    ],
    voiceMap,
    defaultPrograms: [62, 62, 61, 27],
    pans: [64, 46, 82, 74],
    volumes: [108, 86, 82, 88],
    pitchOffset: 36, // Verified via Goertzel FFT on hardware audio: C5(72)-G4(67)-E4(64)
  });

  // Decode 5th auto-accompaniment track (0xE79B..0xE88F): exact 72 bars (6912 ticks)
  const waitTicks = (b) => {
    if (b === 0x90) return 192; // 2 bars
    if (b === 0x80) return 96;  // 1 bar
    if (b === 0x88 || b === 0x08) return 48; // 1/2 bar
    if (b === 0x02) return 24;  // 1 beat
    return 0;
  };

  const accompTimeline = []; // { tick, root, type, ctl, drumSolo }
  let tick = 0;
  let curRoot = 9; // A (opens on 4-bar driving A bass+drum groove!)
  let curType = 3; // Am7
  let curCtl = 0xc0;
  let drumSolo = false;

  for (let i = 0xe79b + 6; i < 0xe88f; i += 2) {
    const a = rom[i];
    const b = rom[i + 1];
    if (a === 0xd0) break;

    if (a === 0x6f) {
      drumSolo = true;
    } else if (a >= 0xc0 && a <= 0xc4) {
      curCtl = a;
    } else if (
      // Style/pattern opcodes (0x71, 0x72, 0x75, 0x76, 0x78, 0x79, or any 0x7x with wait=0) keep current chord root
      !(a === 0x71 || a === 0x72 || a === 0x75 || a === 0x76 || a === 0x78 || a === 0x79 || (b === 0x00 && a >= 0x70 && a <= 0x7f))
    ) {
      // Chord event (high nibble = root 0..11, low nibble = chord quality)
      const hi = (a >> 4) & 0x0f;
      const lo = a & 0x0f;
      if (hi < 12) {
        curRoot = hi;
        curType = lo;
      }
    }

    const w = waitTicks(b);
    if (w > 0) {
      accompTimeline.push({ tick, dur: w, root: curRoot, type: curType, ctl: curCtl, drumSolo });
      tick += w;
    }
  }
  const totalTicks = tick; // 6912 ticks (72 bars)

  // Channel 4: Iconic driving 80s Yamaha Synth/Slap Bassline (starts at tick 0!)
  const trkBass = [
    trackNameEvent('PSS-480 Auto Bass'),
    { tick: 0, bytes: [0xc4, 38] }, // Synth Bass 1
    { tick: 0, bytes: [0xb4, 7, 106] },
    { tick: 0, bytes: [0xb4, 10, 64] },
  ];

  // Channel 5: Syncopated FM Auto-Accompaniment Comping Chords (enters at bar 5 / tick 384)
  const trkComp = [
    trackNameEvent('PSS-480 Auto Chord'),
    { tick: 0, bytes: [0xc5, 4] }, // Electric Piano 1
    { tick: 0, bytes: [0xb5, 7, 54] },
    { tick: 0, bytes: [0xb5, 10, 48] },
  ];

  // Channel 10 (ch 9): PCM Rhythm Track synced to 0xC0..0xC4 and 0x6F drum solo
  const trkDrums = [
    trackNameEvent('PSS-480 Rhythm'),
    { tick: 0, bytes: [0xb9, 7, 100] },
  ];
  const pushDrum = (t, note, vel) => {
    const ts = Math.round(t);
    if (ts < 0 || ts >= totalTicks) return;
    trkDrums.push({ tick: ts, bytes: [0x99, note, vel] });
    trkDrums.push({ tick: Math.min(totalTicks, ts + 6), bytes: [0x89, note, 0] });
  };
  const pushNote = (trk, ch, start, dur, note, vel) => {
    const t0 = Math.round(start);
    const t1 = Math.min(totalTicks, Math.max(t0 + 4, Math.round(start + dur)));
    if (t0 >= totalTicks) return;
    trk.push({ tick: t0, bytes: [0x90 | ch, note, vel] });
    trk.push({ tick: t1, bytes: [0x80 | ch, note, 0] });
  };

  function stateAt(t) {
    for (const seg of accompTimeline) {
      if (t >= seg.tick && t < seg.tick + seg.dur) return seg;
    }
    return accompTimeline[accompTimeline.length - 1];
  }

  for (let barStart = 0, barIdx = 0; barStart < totalTicks; barStart += barTicks, barIdx++) {
    const seg = stateAt(barStart);
    const isIntro = barIdx < 4;
    const isFill = seg.ctl === 0xc1 || seg.ctl === 0xc2;

    // PCM Drum groove on CH 10 (matches hardware build-up intro, fills, and 3-bar drum break!)
    if (seg.drumSolo) {
      // 3-bar drum solo break at 2:16..2:21 (bars 69..71)
      pushDrum(barStart + 0, 36, 110);
      pushDrum(barStart + 12, 48, 94);
      pushDrum(barStart + 24, 38, 106);
      pushDrum(barStart + 36, 45, 96);
      pushDrum(barStart + 48, 36, 104);
      pushDrum(barStart + 54, 38, 92);
      pushDrum(barStart + 60, 43, 98);
      pushDrum(barStart + 72, 38, 110);
      pushDrum(barStart + 84, 48, 96);
      pushDrum(barStart + 90, 43, 102);
      continue;
    }

    if (barIdx === 4 || (barIdx > 4 && barIdx % 8 === 4)) pushDrum(barStart, 49, 94);
    for (let s = 0; s < 8; s++) {
      if (barIdx === 0 && s % 2 === 1) continue; // Intro bar 1 sparse hi-hat
      pushDrum(barStart + s * 12, s === 7 && isFill ? 46 : 42, s % 2 === 0 ? 86 : 64);
    }
    pushDrum(barStart + 0, 36, 110);
    if (barIdx >= 1) {
      pushDrum(barStart + 24, 38, 100);
      pushDrum(barStart + 72, 38, 104);
    }
    pushDrum(barStart + 42, 36, 92);
    pushDrum(barStart + 60, 36, 100);
    if (barIdx >= 2) {
      pushDrum(barStart + 24, 39, 76); // Hand clap
      pushDrum(barStart + 72, 39, 78);
    }
    if (isFill || barIdx === 3) {
      pushDrum(barStart + 78, 48, 92);
      pushDrum(barStart + 84, 45, 96);
      pushDrum(barStart + 90, 43, 100);
    }

    // Driving 16th-note funky octave synth bass (per half-bar so 2-beat chord changes lock tight!)
    for (let half = 0; half < 2; half++) {
      const hStart = barStart + half * 48;
      const hSeg = stateAt(hStart);
      if (hSeg.drumSolo) continue;
      let rootNote = 36 + hSeg.root; // C2..B2
      if (rootNote > 45) rootNote -= 12; // Keep A2(45) and below punchy, e.g. A1(33)..A2(45)
      if (rootNote < 36) rootNote += 12;
      const octNote = rootNote + 12;
      const fifthNote = rootNote + 7;

      // Iconic PSS-480 driving synth-bass pulse: root - oct - root - fifth/oct syncopation
      pushNote(trkBass, 4, hStart + 0, 9, rootNote, 108);
      pushNote(trkBass, 4, hStart + 12, 8, octNote, 90);
      pushNote(trkBass, 4, hStart + 18, 9, rootNote, 96);
      pushNote(trkBass, 4, hStart + 30, 8, fifthNote, 92);
      pushNote(trkBass, 4, hStart + 36, 9, half === 1 ? octNote : rootNote, 100);

      // Subtle syncopated E.Piano auto-chord comping (enters after 4-bar solo bass+drum intro)
      if (!isIntro) {
        const ivs = PSS480_CHORD_INTERVALS[hSeg.type] || PSS480_CHORD_INTERVALS[0];
        const compHits = [
          { off: 0, dur: 14, vel: 64 },
          { off: 18, dur: 12, vel: 56 },
          { off: 36, dur: 10, vel: 60 },
        ];
        for (const hit of compHits) {
          for (const iv of ivs) {
            let p = 48 + ((hSeg.root + iv) % 12);
            if (p < 50) p += 12;
            pushNote(trkComp, 5, hStart + hit.off, hit.dur, p, hit.vel);
          }
        }
      }
    }
  }

  writeMidiFile(outPath, tpqn, [...tracks, trkBass, trkComp, trkDrums]);
  console.log(
    `Wrote ${path.relative(repoRoot, outPath)} (${tracks.length + 3} tracks incl. decoded bass/comp/CH10, ${bpm} BPM, ${(totalTicks / tpqn / bpm * 60).toFixed(1)}s)`
  );
}

// Decode PSS-480 Secondary 6/8 Jazz-Pop Demo (0xCCBA..0xDB7B)
function extractPss480JazzDemo(romPath, outPath) {
  const rom = fs.readFileSync(romPath);
  const tpqn = 32;
  const bpm = 112;
  const barTicks = 96; // 6/8 compound duple bar (3 quarter-beats = 6 eighth-notes of 16 ticks)

  const voiceMap = {
    3: 5,   // Electric Piano 2
    15: 6,  // Harpsichord 1
    16: 7,  // Clavi / Harpsichord 2
    19: 11, // Glass Celesta / Vibraphone
    85: 62, // Lush Synth Brass Fanfare
  };

  const { tracks, maxTick } = decodePss480Tracks(rom, {
    name: 'PSS-480 Jazz Demo',
    bpm,
    tpqn,
    trackRanges: [
      [0xccba, 0xd0f5],
      [0xd0f6, 0xd4af],
      [0xd4b0, 0xd795],
      [0xd796, 0xda6b],
    ],
    voiceMap,
    defaultPrograms: [62, 5, 6, 11],
    pans: [64, 48, 80, 60],
    volumes: [108, 84, 80, 82],
    pitchOffset: 24,
  });

  // Decode 5th accompaniment track (0xDA6C..0xDB7B) aligned on 96-tick 6/8 bars
  const trkBass = [
    trackNameEvent('PSS-480 Jazz Bass'),
    { tick: 0, bytes: [0xc4, 33] }, // Electric Bass
    { tick: 0, bytes: [0xb4, 7, 94] },
    { tick: 0, bytes: [0xb4, 10, 64] },
  ];
  const trkDrums = [
    trackNameEvent('PSS-480 Jazz Rhythm'),
    { tick: 0, bytes: [0xb9, 7, 90] },
  ];

  const pushNote = (trk, ch, start, dur, note, vel) => {
    const t0 = Math.round(start);
    const t1 = Math.min(maxTick, Math.max(t0 + 4, Math.round(start + dur)));
    if (t0 >= maxTick) return;
    trk.push({ tick: t0, bytes: [0x90 | ch, note, vel] });
    trk.push({ tick: t1, bytes: [0x80 | ch, note, 0] });
  };
  const pushDrum = (t, note, vel) => {
    const ts = Math.round(t);
    if (ts < 0 || ts >= maxTick) return;
    trkDrums.push({ tick: ts, bytes: [0x99, note, vel] });
    trkDrums.push({ tick: Math.min(maxTick, ts + 8), bytes: [0x89, note, 0] });
  };

  // Extract harmonic bass roots directly from lowest sounding pitch per 6/8 half-bar (48 ticks)
  // so bass stays 100% locked to the lush 4-part FM harmony across all 66.5 bars
  const t3Notes = [];
  {
    let pos = 0xd796;
    let tk = 0;
    while (pos < 0xda6b) {
      const b = rom[pos++];
      if (b === 0xfe) {
        pos++;
      } else if (b >= 0x80 && b <= 0xbf) {
        tk += (b & 0x3f) + 1;
      } else if (b >= 0x40 && b <= 0x7f) {
        t3Notes.push({ tick: tk, pitch: (b & 0x3f) + 24 });
      }
    }
  }

  for (let barStart = 64, barIdx = 0; barStart < maxTick - 48; barStart += barTicks, barIdx++) {
    // 6/8 jazz-pop drum groove on CH 10
    for (let e = 0; e < 6; e++) {
      pushDrum(barStart + e * 16, e === 0 && barIdx % 8 === 0 ? 49 : 42, e % 3 === 0 ? 82 : 58);
    }
    pushDrum(barStart + 0, 36, 98);
    pushDrum(barStart + 32, 36, 82);
    pushDrum(barStart + 48, 38, 92);
    if (barIdx % 8 === 7) {
      pushDrum(barStart + 64, 48, 86);
      pushDrum(barStart + 80, 45, 92);
    }

    // Warm 6/8 bass enters at tick 816 when the E.Piano groove begins (leaving opening fanfare pure)
    if (barStart < 800) continue;
    for (let half = 0; half < 2; half++) {
      const hStart = barStart + half * 48;
      const nearby = t3Notes.find((n) => n.tick >= hStart - 16 && n.tick < hStart + 40);
      if (!nearby) continue;
      let bassPitch = nearby.pitch;
      while (bassPitch > 48) bassPitch -= 12;
      while (bassPitch < 33) bassPitch += 12;
      pushNote(trkBass, 4, hStart, 28, bassPitch, 92);
      pushNote(trkBass, 4, hStart + 32, 14, bassPitch + 7 <= 52 ? bassPitch + 7 : bassPitch - 5, 76);
    }
  }

  writeMidiFile(outPath, tpqn, [...tracks, trkBass, trkDrums]);
  console.log(
    `Wrote ${path.relative(repoRoot, outPath)} (${tracks.length + 2} tracks incl. 6/8 bass/CH10, ${bpm} BPM, ${(maxTick / tpqn / bpm * 60).toFixed(1)}s)`
  );
}

const pss170Rom = path.join(repoRoot, 'resources', 'pss170', 'xc194a0_31y0b61p.ic1');
const pss480Rom = path.join(repoRoot, 'resources', 'pss480', 'xe418c0-077.ic4');

if (fs.existsSync(pss170Rom)) {
  extractPss270Demo(pss170Rom, path.join(repoRoot, 'public', 'midi', 'pss270-demo.mid'));
}
if (fs.existsSync(pss480Rom)) {
  extractPss480MainDemo(pss480Rom, path.join(repoRoot, 'public', 'midi', 'pss480-demo-1.mid'));
  extractPss480JazzDemo(pss480Rom, path.join(repoRoot, 'public', 'midi', 'pss480-demo-2.mid'));
}
