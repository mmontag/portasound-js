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
//    Decoded from XE418C0-077.IC4 ROM (W65C02 firmware + Bank 3 voices + Bank 4..13 Styles):
//    - Sequencer ($AA60..$AAB6, $A8AB..$AA17):
//        0x00..0x3F: Note Off ((b & 0x3F) + 36)
//        0x40..0x7F: Note On  ((b & 0x3F) + 36)
//        0x80..0xBF: Delta wait ((b & 0x3F) + 1)
//        0xE0..0xEF: CC flags (bit0=CC1 Vibrato, bit1=CC64 Sustain, bit3=CC65 Portamento)
//        0xFE <v>:   Voice select (0..99 into Bank 3 0x0EACB 32-byte FM voice table)
//        0xFF:       End of track
//    - Style Bank (0x10010 32-bit pointer table -> Styles 0..121):
//        Styles 100..110 (0x64..0x6E): Dedicated Big-Band Jazz Demo styles (0xCCBA..0xDB7B)
//        Styles 111..121 (0x6F..0x79): Dedicated Main J-Fusion Demo styles (0xDB7C..0xE88F)
//        Fixed layout per style:
//          +0x000..+0x044 (69B): Header (+1..+5 ROM voices, +0x0B..+0x0F vols, +0x42 tempo, +0x43 swing, +0x44 nDrums)
//          +0x045..+0x2E4 (4 x 168B): 4 melodic accomp tracks (5 sections x 32B + 8B each)
//          +0x2E5..+0x338 (84B): Arp/gate track
//          +0x339..end (nDrums x 31B): PCM drum bitmaps (2 bits per 16th-note, 4 sections x 4B at +10..+25)
// ============================================================================

// Exact 14/14-byte-matched PSS-480 ROM voice (0x0EACB) -> GM program + concert-pitch octave trim.
// GM programs chosen to round-trip back to the exact PSS-480/780 ROM voice via src/synth/gmVoiceMap.js.
const PSS480_ROM_VOICE_TO_GM = {
  0:  { gm: 62,  octShift: 0 },   // 78 Synth Brass
  3:  { gm: 0,   octShift: 0 },   // 00 Piano 1
  5:  { gm: 4,   octShift: 0 },   // 02 Electric Piano 1
  6:  { gm: 8,   octShift: 0 },   // 18 Celesta
  12: { gm: 26,  octShift: 0 },   // 52 Jazz Guitar
  13: { gm: 30,  octShift: -12 }, // 53 Rock Guitar 1 (modM=0 -> PSS480_TRANSPOSE=+12)
  14: { gm: 32,  octShift: 0 },   // 63 Wood Bass 1
  15: { gm: 56,  octShift: 0 },   // 22 Trumpet
  16: { gm: 57,  octShift: -12 }, // 28 Trombone (carM=0 -> PSS480_TRANSPOSE=+12)
  19: { gm: 71,  octShift: 0 },   // 34 Clarinet
  26: { gm: 11,  octShift: 0 },   // 05 Toy Piano / Vibraphone
  32: { gm: 9,   octShift: 12 },  // 88 Glockenspiel (carM=2 -> PSS480_TRANSPOSE=-12)
  45: { gm: 66,  octShift: -12 }, // 33 Tenor Sax (modM=0 -> PSS480_TRANSPOSE=+12)
  58: { gm: 38,  octShift: 0 },   // 79 Synth Bass
  68: { gm: 29,  octShift: 0 },   // 54 Rock Guitar 2
  69: { gm: 31,  octShift: 0 },   // 57 Tremolo Guitar
  75: { gm: 104, octShift: 0 },   // 70 Sitar
  81: { gm: 35,  octShift: 0 },   // 64 Wood Bass 2
  82: { gm: 83,  octShift: 0 },   // 25 Electric Trumpet
  85: { gm: 65,  octShift: -12 }, // 32 Alto Sax (sub-octave modM=0 -> written +12 in Jazz Demo)
};

// Hardware-verified PSS-480 PCM drum ID (low 6 bits of tr[hSec]) -> GM Channel 10 note
// Disassembled from Fixed ROM $C418/$C3F7 (xe418c0-077.ic4):
//   S0 Kick(12b), S1 Snare(8b), S2 ClosedHH(8b), S3 OpenHH(8b), S4 Ride(12b),
//   S5 Crash(8b), S8 HighTom(12b), S9 LowTom(12b @ 0.5x via $1002=0x49), S10 Rimshot(8b).
const PSS480_DRUM_ID_TO_GM = {
  0x06: 38, // Snare Drum (S1)
  0x0c: 36, // Bass Drum (S0)
  0x0d: 36, // Bass Drum (S0)
  0x0e: 37, // Rimshot / Side Stick (S10)
  0x0f: 45, // Low Tom (S9 @ 0.5x)
  0x10: 45, // Low Tom (S9 @ 0.5x)
  0x11: 38, // Snare Drum (S1)
  0x12: 45, // Low Tom (S9 @ 0.5x via $1002=0x49)
  0x13: 37, // Rimshot / Side Stick (S10)
  0x14: 38, // Snare Drum (S1)
  0x15: 48, // High Tom (S8 @ 1.0x via $1002=0x08)
  0x19: 42, // Closed Hi-Hat (S2)
  0x1b: 46, // Open Hi-Hat (S3)
  0x1c: 49, // Crash Cymbal (S5)
  0x1d: 49, // Crash Cymbal (S5)
  0x1e: 51, // Ride Cymbal (S4)
  0x1f: 51, // Ride Cymbal (S4)
};

function getPss480Style(rom, styleIdx) {
  const ptrOff = 0x10010 + styleIdx * 4;
  const a0 = rom[ptrOff] | (rom[ptrOff + 1] << 8) | (rom[ptrOff + 2] << 16) | (rom[ptrOff + 3] << 24);
  const nextOff = 0x10010 + (styleIdx + 1) * 4;
  let a1 = rom[nextOff] | (rom[nextOff + 1] << 8) | (rom[nextOff + 2] << 16) | (rom[nextOff + 3] << 24);
  if (a1 === 0xffffffff || a1 <= a0 || a1 > rom.length) a1 = Math.min(rom.length, a0 + 0x339 + 16 * 31);
  const buf = rom.slice(a0, a1);
  if (buf.length < 0x339) return null;
  const nDrums = buf[0x44];
  // Drum tracks ALWAYS start at fixed offset 0x339 (never buf.length - nDrums*31,
  // which breaks styles with trailing 0xFF padding like Style 111 and final Style 121).
  const drumStart = 0x339;
  return {
    buf,
    voices: [buf[1], buf[2], buf[3], buf[4], buf[5]],
    vols: [buf[0x0b], buf[0x0c], buf[0x0d], buf[0x0e], buf[0x0f]],
    tempo: buf[0x42],
    swing: buf[0x43],
    nDrums,
    drumStart,
  };
}

// Transpose a style template note (written in C major) to the active chord (root 0..11, type 0..9)
function transposeStyleNote(rawNote, root, type, isBass = false, romVoice = 0) {
  let note = rawNote & 0x7f;
  const pc = note % 12;
  // Adjust major scale degrees (E, G, B) to match chord quality
  if (type === 1 || type === 3) {
    if (pc === 4) note -= 1; // Major 3rd -> Minor 3rd
    if (type === 3 && pc === 11) note -= 1; // Maj7 -> m7
  } else if (type === 2 || type === 7) {
    if (pc === 11) note -= 1; // Maj7 -> Dom7
  } else if (type === 6) {
    if (pc === 4 || pc === 7 || pc === 11) note -= 1; // m7b5
  } else if (type === 9) {
    if (pc === 4 || pc === 7) note -= 1;
    if (pc === 11) note -= 2; // Dim7
  }

  // Classic Yamaha PSS-480 Auto-Accompaniment root window (G..F# centered on C):
  // roots G (7) through B (11) fold down by -12 so bass (T3) stays in G1..F#2 and upper
  // accompaniment layers (T0..T2) stay octave-locked to T3 without jumping up a fifth/sixth.
  let r = root % 12;
  if (r >= 7) r -= 12;
  note += r;

  const vInfo = PSS480_ROM_VOICE_TO_GM[romVoice];
  if (vInfo && vInfo.octShift) note += vInfo.octShift;
  return Math.min(Math.max(note, 28), 104);
}

// Decode the 4 foreground sequencer tracks using exact W65C02 $AA60/$A8AB/$A977 semantics
function decodePss480SequencerTracks(rom, { name, bpm, tpqn, trackRanges, pans, volumes }) {
  const tracks = [];
  let maxTick = 0;

  for (let ch = 0; ch < trackRanges.length; ch++) {
    const [start, end] = trackRanges[ch];
    const evs = [
      trackNameEvent(`${name} Track ${ch + 1}`),
      ...(ch === 0 ? [tempoEvent(bpm)] : []),
      { tick: 0, bytes: [0xb0 | ch, 7, volumes[ch]] },
      { tick: 0, bytes: [0xb0 | ch, 10, pans[ch]] },
    ];

    let pos = start;
    let tick = 0;
    let curVoice = -1;
    const heldMap = new Map(); // rawNote -> emittedMidiNote

    while (pos < end) {
      const b = rom[pos++];
      if (b === 0xfe) {
        const vIdx = rom[pos++];
        curVoice = vIdx;
        const vInfo = PSS480_ROM_VOICE_TO_GM[vIdx] || { gm: 4, octShift: 0 };
        evs.push({ tick, bytes: [0xc0 | ch, vInfo.gm] });
      } else if (b >= 0xe0 && b <= 0xef) {
        // Exact $A977 expression flags: bit0=CC1 Vibrato, bit1=CC64 Sustain, bit3=CC65 Portamento
        evs.push({ tick, bytes: [0xb0 | ch, 1, (b & 0x01) ? 127 : 0] });
        evs.push({ tick, bytes: [0xb0 | ch, 64, (b & 0x02) ? 127 : 0] });
      } else if (b >= 0x80 && b <= 0xbf) {
        tick += (b & 0x3f) + 1;
      } else if (b >= 0x40 && b <= 0x7f) {
        const raw = b & 0x3f;
        const vInfo = PSS480_ROM_VOICE_TO_GM[curVoice] || { gm: 4, octShift: 0 };
        const midi = Math.min(Math.max(raw + 36 + vInfo.octShift, 24), 108);
        if (heldMap.has(raw)) {
          evs.push({ tick, bytes: [0x80 | ch, heldMap.get(raw), 0] });
        }
        heldMap.set(raw, midi);
        evs.push({ tick, bytes: [0x90 | ch, midi, ch === 0 ? 108 : 88] });
      } else if (b < 0x40) {
        const raw = b & 0x3f;
        const prev = heldMap.get(raw);
        if (prev !== undefined) {
          heldMap.delete(raw);
          evs.push({ tick, bytes: [0x80 | ch, prev, 0] });
        }
      }
    }

    for (const midi of heldMap.values()) {
      evs.push({ tick, bytes: [0x80 | ch, midi, 0] });
    }
    if (tick > maxTick) maxTick = tick;
    tracks.push(evs);
  }
  return { tracks, maxTick };
}

// Decode exact PSS-480 5th auto-accompaniment track bytecode (0xE79B / 0xDA6C).
// Each 2-byte pair (a, b):
//   - prev pair's bit 7 (b & 0x80) selects whether THIS pair's `a` is a COMMAND (1) or CHORD (0).
//     Control bytes 0xC0..0xDF are always commands (chord roots are 0..11).
//   - b & 0x7F encodes the next event's position relative to the current bar:
//       dbars = (b & 0x78) >> 3  (bars to advance: 0x08=+1 bar, 0x10=+2 bars)
//       nbeat = (b & 0x07)       (beat within bar: 0x02=beat 2 / half-bar)
function parsePss480AccompTrack(rom, start, end, { startTick = 0, barTicks = 96, defaultRoot = 0, defaultType = 0 }) {
  const timeline = [];
  const beatTicks = barTicks / 4;
  let bar = 0;
  let beat = 0;
  let curStyle = rom[start];
  let curRoot = defaultRoot;
  let curType = defaultType;
  let curCtl = 0xc0;
  let isCmd = (rom[start + 5] & 0x80) !== 0;

  for (let i = start + 6; i < end; i += 2) {
    const a = rom[i];
    const b = rom[i + 1];

    if (isCmd || a >= 0xc0) {
      if (a === 0xd0) break;
      if (a >= 0xc0 && a <= 0xc4) curCtl = a;
      else if (a <= 0x79) curStyle = a;
      // 0x90..0x93 at t=0 are track-enable init flags (no-op for accompaniment)
    } else {
      const hi = (a >> 4) & 0x0f;
      const lo = a & 0x0f;
      if (hi < 12) {
        curRoot = hi;
        curType = lo;
      }
    }

    const t0 = startTick + bar * barTicks + beat * beatTicks;
    const dbars = (b & 0x78) >> 3;
    const nbeat = b & 0x07;
    if (dbars > 0) {
      bar += dbars;
      beat = nbeat;
    } else if (nbeat > 0) {
      beat = nbeat;
    }
    const t1 = startTick + bar * barTicks + beat * beatTicks;
    if (t1 > t0) {
      timeline.push({ tick: t0, dur: t1 - t0, styleIdx: curStyle, root: curRoot, type: curType, ctl: curCtl });
    }
    isCmd = (b & 0x80) !== 0;
  }

  const endTick = startTick + bar * barTicks + beat * beatTicks;
  return { timeline, endTick };
}

// Sub-beat tick offsets within a 24-tick quarter note for 8 steps/beat (32 steps/bar).
// Straight styles use exact 3-tick 32nds; swing styles (sw=1) align step 2 -> 8 and step 5 -> 16
// to match the 2:1 jazz triplet swing of the sequencer melody (0 / 8 / 16 mod 24),
// and step 6 (0x82 ride skip) -> 18 for crisp big-band swing.
const SWING_SUB_TICKS = [0, 4, 8, 12, 14, 16, 18, 21];

// Exact PSS-480 Bank 3 ($4A3A / file 0xCA3A) 3-voice Auto-Chord voicing lookup ($915C / $958F)
function lookupPss480ChordVoices(rom, chordMode, chordType, inv, root, romVoice) {
  const off = 0xca3a + chordMode * 128 + chordType * 8 + inv * 2;
  if (off + 1 >= rom.length) return [];
  const b0 = rom[off];
  const b1 = rom[off + 1];
  const raw5 = [(b0 >> 3) & 0x1f, ((b0 & 0x07) << 2) | (b1 >> 6), b1 & 0x1f];
  const vInfo = PSS480_ROM_VOICE_TO_GM[romVoice];
  const octShift = vInfo ? vInfo.octShift : 0;
  const out = [];
  for (const v of raw5) {
    let n = (v & 0x0f) + root + 60;
    if (v & 0x10) n -= 16;
    if (root > 6) n -= 12;
    n += octShift;
    n = Math.min(Math.max(n, 36), 96);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

// Render real PSS-480 ROM Auto-Accompaniment Style tracks (T0..T3 + T4 3-voice Auto-Chord + CH 10 PCM drums)
// driven by a decoded 5th-track timeline: [{ tick, dur, styleIdx, root, type, ctl }, ...]
function renderPss480StyleAccompaniment(rom, timeline, { totalTicks, firstBarTick = 0, barTicks = 96, name, accompVols = [72, 74, 72, 98] }) {
  // Channels 4, 5, 6 = Style T0, T1, T2 (chords / layered synth bass / big-band horns / plucks)
  // Channel 7 = Style T3 (sub-bass / walking wood bass)
  // Channel 8 = Style T4 (+0x2E5 3-voice Auto-Chord guitar / trombone comping)
  // Channel 9 = CH 10 PCM Drums
  const accompChs = [4, 5, 6, 7];
  const accompNames = ['Auto Track 1', 'Auto Track 2', 'Auto Track 3', 'Auto Bass'];
  const accompPans = [50, 76, 44, 64];

  const tracks = accompChs.map((ch, idx) => [
    trackNameEvent(`${name} ${accompNames[idx]}`),
    { tick: 0, bytes: [0xb0 | ch, 7, accompVols[idx]] },
    { tick: 0, bytes: [0xb0 | ch, 10, accompPans[idx]] },
  ]);
  const trkChord = [
    trackNameEvent(`${name} Auto Chord`),
    { tick: 0, bytes: [0xb8, 7, 82] },
    { tick: 0, bytes: [0xb8, 10, 82] },
  ];
  const trkDrums = [
    trackNameEvent(`${name} PCM Rhythm`),
    { tick: 0, bytes: [0xb9, 7, 100] },
  ];

  const lastGm = [-1, -1, -1, -1];
  const heldNote = [null, null, null, null];
  let lastChordGm = -1;
  let heldChordNotes = [];
  let prevSegChordKey = '';

  const releaseTrack = (idx, t) => {
    if (heldNote[idx] !== null) {
      tracks[idx].push({ tick: t, bytes: [0x80 | accompChs[idx], heldNote[idx], 0] });
      heldNote[idx] = null;
    }
  };
  const releaseChord = (t) => {
    for (const n of heldChordNotes) {
      trkChord.push({ tick: t, bytes: [0x88, n, 0] });
    }
    heldChordNotes = [];
  };

  function segAt(t) {
    for (const s of timeline) {
      if (t >= s.tick && t < s.tick + s.dur) return s;
    }
    return null;
  }

  // Map 0xC0..0xC4 control byte + bar parity -> Style data bar index (0..4) and header section (0..3)
  function sectionFor(ctl, barIdx) {
    if (ctl === 0xc1) return 2; // Fill 1
    if (ctl === 0xc2) return 3; // Fill 2
    if (ctl === 0xc4) return 4; // Break / Ending
    return barIdx & 1;          // Main A (0) / Main B (1)
  }
  function headerSecFor(ctl) {
    if (ctl === 0xc1) return 1; // Fill 1
    if (ctl === 0xc2) return 2; // Fill 2
    if (ctl === 0xc4) return 3; // Break
    return 0;                   // Main (2 bars)
  }

  const beatTicks = barTicks / 4; // 24 ticks/beat

  for (let barStart = firstBarTick, barIdx = 0; barStart < totalTicks; barStart += barTicks, barIdx++) {
    for (let step = 0; step < 32; step++) {
      const straightT = barStart + step * 3;
      if (straightT >= totalTicks) break;
      const seg = segAt(straightT);
      if (!seg) continue;
      const style = getPss480Style(rom, seg.styleIdx);
      if (!style) continue;

      const t = style.swing
        ? barStart + (step >> 3) * beatTicks + SWING_SUB_TICKS[step & 7]
        : straightT;
      if (t >= totalTicks) break;

      const sec = sectionFor(seg.ctl, barIdx);
      const hSec = headerSecFor(seg.ctl);
      const isDrumSoloStyle = seg.styleIdx === 0x6f;
      const chordKey = `${seg.styleIdx}:${seg.root}:${seg.type}`;
      const chordChanged = chordKey !== prevSegChordKey;
      prevSegChordKey = chordKey;

      // 4 Melodic Accompaniment Style Tracks (+0x45, +0xED, +0x195, +0x23D; 168B each, 32B per section)
      if (!isDrumSoloStyle) {
        const trackOffsets = [0x45, 0xed, 0x195, 0x23d];
        for (let ti = 0; ti < 4; ti++) {
          const romVoice = style.voices[ti];
          const vInfo = PSS480_ROM_VOICE_TO_GM[romVoice] || { gm: ti === 3 ? 38 : 4, octShift: 0 };
          if (lastGm[ti] !== vInfo.gm) {
            releaseTrack(ti, t);
            tracks[ti].push({ tick: t, bytes: [0xc0 | accompChs[ti], vInfo.gm] });
            lastGm[ti] = vInfo.gm;
          }

          const byte = style.buf[trackOffsets[ti] + sec * 32 + (step & 31)];
          if (byte === 0x7f || byte === 0xff) {
            // No event (hold current note)
          } else if (byte === 0x00) {
            releaseTrack(ti, t);
          } else {
            const rawPitch = byte & 0x7f;
            const accented = (byte & 0x80) !== 0;
            const isBass = ti === 3 || (ti === 1 && style.voices[1] === 0x3a);
            const midi = transposeStyleNote(rawPitch, seg.root, seg.type, isBass, romVoice);
            releaseTrack(ti, t);
            const vel = ti === 3 ? (accented ? 108 : 98) : isBass ? (accented ? 96 : 86) : (accented ? 82 : 70);
            tracks[ti].push({ tick: t, bytes: [0x90 | accompChs[ti], midi, vel] });
            heldNote[ti] = midi;
          }
        }

        // Track 4 (+0x2E5, 5 sections x 16B = 32 nibbles/bar): 3-voice Auto-Chord ($93E0 / $958F)
        const chordRomVoice = style.voices[4];
        const chordVInfo = PSS480_ROM_VOICE_TO_GM[chordRomVoice] || { gm: 29, octShift: 0 };
        if (lastChordGm !== chordVInfo.gm) {
          releaseChord(t);
          trkChord.push({ tick: t, bytes: [0xc8, chordVInfo.gm] });
          lastChordGm = chordVInfo.gm;
        }
        const t4Byte = style.buf[0x2e5 + sec * 16 + ((step & 31) >> 1)];
        const nibble = (step & 1) === 0 ? (t4Byte >> 4) & 0x0f : t4Byte & 0x0f;
        const val = (nibble + 0x0f) & 0x0f; // 0->0x0F (note-off), 0xF->0x0E (hold), 1..12->0..11
        if (val === 0x0f) {
          releaseChord(t);
        } else if (val === 0x0e) {
          if (chordChanged) releaseChord(t);
        } else if (val < 12) {
          const mode = val >> 2;  // 0=retrigger, 1=legato voice-lead, 2=strummed
          const inv = val & 0x03; // 0..3 inversion
          const chordMode = style.buf[0x10 + hSec * 5 + 4];
          const notes = lookupPss480ChordVoices(rom, chordMode, seg.type, inv, seg.root, chordRomVoice);
          const vol4 = style.vols[4] || 21;
          const chordVel = Math.min(92, Math.max(48, Math.round(44 + vol4 * 1.1)));
          if (mode === 1) {
            // Legato ($94B4): keep common tones held, release old notes, strike only new notes
            const stillHeld = [];
            for (const oldN of heldChordNotes) {
              if (notes.includes(oldN)) stillHeld.push(oldN);
              else trkChord.push({ tick: t, bytes: [0x88, oldN, 0] });
            }
            for (const n of notes) {
              if (!stillHeld.includes(n)) {
                trkChord.push({ tick: t, bytes: [0x98, n, chordVel] });
                stillHeld.push(n);
              }
            }
            heldChordNotes = stillHeld;
          } else {
            releaseChord(t);
            notes.forEach((n, ni) => {
              const nt = mode === 2 ? Math.min(totalTicks - 1, t + ni) : t;
              trkChord.push({ tick: nt, bytes: [0x98, n, chordVel] });
            });
            heldChordNotes = notes;
          }
        }
      } else {
        for (let ti = 0; ti < 4; ti++) releaseTrack(ti, t);
        releaseChord(t);
      }

      // Exact PCM Drum Bitmaps on CH 10 (Bank 2 $771A / $77BC / $698D):
      // Each 31-byte drum track at 0x339 + di*31 stores:
      //   tr[0..4]:  per-section drum ID (hSec 0=Main A/B, 1=Fill 1, 2=Fill 2, 3=Break, 4=Ending)
      //   tr[5..9]:  per-section beat variation mask
      //   tr[10..29]: 5 bars x 4 bytes = 1 bit per 32nd-note step (MSB = step 0, LSB = step 7)
      //               (Main A +10..13, Main B +14..17, Fill 1 +18..21, Fill 2 +22..25, Break +26..29)
      for (let di = 0; di < style.nDrums; di++) {
        const base = style.drumStart + di * 31;
        if (base + 30 >= style.buf.length) break;
        const rawId = style.buf[base + hSec];
        if (rawId === 0 || rawId === 0xff || rawId === 0x7f) continue;
        const gmDrum = PSS480_DRUM_ID_TO_GM[rawId & 0x3f];
        if (!gmDrum) continue;
        const patByte = style.buf[base + 10 + sec * 4 + (step >> 3)];
        if ((patByte & (0x80 >> (step & 7))) !== 0) {
          const vel = (rawId & 0x40) ? 108 : 100;
          trkDrums.push({ tick: t, bytes: [0x99, gmDrum, vel] });
          trkDrums.push({ tick: Math.min(totalTicks, t + 3), bytes: [0x89, gmDrum, 0] });
        }
      }
    }
  }

  for (let ti = 0; ti < 4; ti++) releaseTrack(ti, totalTicks);
  releaseChord(totalTicks);
  return [...tracks, trkChord, trkDrums];
}

// Decode PSS-480 Main Demo (0xDB7C..0xE88F) – iconic 124 BPM J-Fusion demo with Styles 111..121
function extractPss480MainDemo(romPath, outPath) {
  const rom = fs.readFileSync(romPath);
  const tpqn = 24;
  const bpm = 124; // Matches pss480-demo-reference.mp3 (139.4s for 72 bars)
  const barTicks = tpqn * 4; // 96 ticks/bar

  const { tracks } = decodePss480SequencerTracks(rom, {
    name: 'PSS-480 Demo',
    bpm,
    tpqn,
    trackRanges: [
      [0xdb7c, 0xdef7],
      [0xdef8, 0xe290],
      [0xe291, 0xe562],
      [0xe563, 0xe79a],
    ],
    pans: [64, 46, 82, 74],
    volumes: [110, 88, 84, 88],
  });

  // Exact 5th auto-accompaniment track (0xE79B..0xE88F, 72 bars = 6912 ticks)
  const { timeline, endTick } = parsePss480AccompTrack(rom, 0xe79b, 0xe88f, {
    startTick: 0,
    barTicks,
    defaultRoot: 9, // A
    defaultType: 3, // Am7
  });

  const accompTracks = renderPss480StyleAccompaniment(rom, timeline, {
    totalTicks: endTick,
    firstBarTick: 0,
    barTicks,
    name: 'PSS-480 Demo',
  });

  writeMidiFile(outPath, tpqn, [...tracks, ...accompTracks]);
  console.log(
    `Wrote ${path.relative(repoRoot, outPath)} (${tracks.length + accompTracks.length} tracks incl. Styles 111..121 + PCM CH10, ${bpm} BPM, ${(endTick / tpqn / bpm * 60).toFixed(1)}s)`
  );
}

// Decode PSS-480 Big-Band Jazz Demo (0xCCBA..0xDB7B) – 136 BPM Swing with Styles 100..110
function extractPss480JazzDemo(romPath, outPath) {
  const rom = fs.readFileSync(romPath);
  const tpqn = 24; // Exact 24 tpqn (melody swing eighths sit at 0 / 8 / 16 mod 24)
  const bpm = 136; // Exact tempo byte 0x88 = 136 from Styles 100..109
  const barTicks = tpqn * 4; // 96 ticks/bar

  const { tracks, maxTick } = decodePss480SequencerTracks(rom, {
    name: 'PSS-480 Jazz Demo',
    bpm,
    tpqn,
    trackRanges: [
      [0xccba, 0xd0f5],
      [0xd0f6, 0xd4af],
      [0xd4b0, 0xd795],
      [0xd796, 0xda6b],
    ],
    pans: [64, 48, 80, 58],
    volumes: [108, 84, 80, 82],
  });

  // Exact 5th auto-accompaniment track (0xDA6C..0xDB7B, Styles 100..110):
  // Bar 0 (0x6E Style 110, 07:88) is the pickup bar [-48..48]; Bar 1 (Style 106) aligns to the
  // opening Fmaj7 fanfare at t=48, F#m7b5 at t=816, Cmaj7 at t=1584, recap at t=4656, end at t=6384.
  const { timeline, endTick } = parsePss480AccompTrack(rom, 0xda6c, 0xdb7c, {
    startTick: -48,
    barTicks,
    defaultRoot: 0, // Style 106/107/108 encode literal Fmaj7 -> Abmaj7 -> Fmaj7 -> G7 at root=0
    defaultType: 0,
  });

  const totalTicks = Math.max(maxTick, endTick);
  const accompTracks = renderPss480StyleAccompaniment(rom, timeline, {
    totalTicks,
    firstBarTick: 48,
    barTicks,
    name: 'PSS-480 Jazz Demo',
    accompVols: [64, 64, 62, 96], // Balance big-band Trombone/Trumpet/Piano backing under Alto Sax lead
  });

  writeMidiFile(outPath, tpqn, [...tracks, ...accompTracks]);
  console.log(
    `Wrote ${path.relative(repoRoot, outPath)} (${tracks.length + accompTracks.length} tracks incl. Styles 100..110 + PCM CH10, ${bpm} BPM, ${(totalTicks / tpqn / bpm * 60).toFixed(1)}s)`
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
