import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outDir = path.join(repoRoot, 'public', 'midi');

const TPQN = 96; // 96 ticks/beat (24 = 16th, 48 = 8th, 96 = quarter)

// ---------------------------------------------------------------------------
// Minimal Standard MIDI File (Format 1) Writer
// ---------------------------------------------------------------------------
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

function writeMidiFile(filename, tracks) {
  const header = [
    0x4d, 0x54, 0x68, 0x64,
    ...u32be(6),
    ...u16be(1),
    ...u16be(tracks.length),
    ...u16be(TPQN),
  ];
  const bytes = [...header];
  for (const trk of tracks) bytes.push(...buildMidiTrack(trk));
  const outPath = path.join(outDir, filename);
  fs.writeFileSync(outPath, Buffer.from(bytes));
  return outPath;
}

function tempoEvent(bpm) {
  const us = Math.round(60000000 / bpm);
  return {
    tick: 0,
    meta: true,
    bytes: [0xff, 0x51, 0x03, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff],
  };
}

function trackName(name) {
  const ascii = Array.from(Buffer.from(name, 'ascii'));
  return { tick: 0, meta: true, bytes: [0xff, 0x03, ...encodeVarLen(ascii.length), ...ascii] };
}

function makeTrack({ name, ch, program, volume = 100, pan = 64, bpm = null }) {
  const evs = [trackName(name)];
  if (bpm !== null) evs.push(tempoEvent(bpm));
  evs.push({ tick: 0, bytes: [0xc0 | ch, program & 0x7f] });
  evs.push({ tick: 0, bytes: [0xb0 | ch, 7, volume & 0x7f] });
  evs.push({ tick: 0, bytes: [0xb0 | ch, 10, pan & 0x7f] });
  return { ch, evs };
}

function addNote(trk, beatStart, beatDur, pitch, vel = 96, gate = 0.88) {
  if (pitch == null) return;
  const t0 = Math.round(beatStart * TPQN);
  const t1 = Math.max(t0 + 6, Math.round((beatStart + beatDur * gate) * TPQN));
  const p = Math.min(Math.max(Math.round(pitch), 24), 108);
  const v = Math.min(Math.max(Math.round(vel), 1), 127);
  trk.evs.push({ tick: t0, bytes: [0x90 | trk.ch, p, v] });
  trk.evs.push({ tick: t1, bytes: [0x80 | trk.ch, p, 0] });
}

function addChord(trk, beatStart, beatDur, pitches, vel = 76, gate = 0.85, strumBeats = 0) {
  pitches.forEach((p, idx) => {
    addNote(trk, beatStart + idx * strumBeats, Math.max(0.08, beatDur - idx * strumBeats), p, vel, gate);
  });
}

function makeDrumTrack(name, volume = 96) {
  return {
    ch: 9,
    evs: [trackName(name), { tick: 0, bytes: [0xb9, 7, volume & 0x7f] }],
  };
}

function addDrum(trk, beatStart, note, vel = 96) {
  const t0 = Math.round(beatStart * TPQN);
  const t1 = t0 + 18;
  trk.evs.push({ tick: t0, bytes: [0x99, note & 0x7f, Math.min(Math.max(Math.round(vel), 1), 127)] });
  trk.evs.push({ tick: t1, bytes: [0x89, note & 0x7f, 0] });
}

function takeBeats(steps, targetBeats) {
  const out = [];
  let sum = 0;
  for (const step of steps) {
    if (sum + step[1] > targetBeats + 1e-6) break;
    out.push(step);
    sum += step[1];
    if (Math.abs(sum - targetBeats) < 1e-6) break;
  }
  if (Math.abs(sum - targetBeats) > 1e-6) {
    throw new Error(`takeBeats got ${sum}, expected ${targetBeats}`);
  }
  return out;
}

// Parse note strings like "F5", "Bb4", "C#5", "R" (rest)
const NOTE_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function n(str) {
  if (!str || str === 'R') return null;
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(str);
  if (!m) throw new Error(`Bad note: ${str}`);
  let semi = NOTE_SEMITONES[m[1]];
  if (m[2] === '#') semi += 1;
  if (m[2] === 'b') semi -= 1;
  return (parseInt(m[3], 10) + 1) * 12 + semi;
}

// Write a compact melody list: [[noteStr, durBeats, vel?, gate?], ...] starting at startBeat
function addMelody(trk, startBeat, steps, expectedBeats = null, defaultVel = 104, defaultGate = 0.86) {
  let cursor = startBeat;
  for (const step of steps) {
    const [noteStr, dur, vel = defaultVel, gate = defaultGate] = step;
    if (noteStr && noteStr !== 'R') {
      addNote(trk, cursor, dur, n(noteStr), vel, gate);
    }
    cursor += dur;
  }
  if (expectedBeats !== null && Math.abs((cursor - startBeat) - expectedBeats) > 1e-6) {
    throw new Error(`Melody beat mismatch: got ${cursor - startBeat}, expected ${expectedBeats}`);
  }
  return cursor;
}

// ===========================================================================
// 1. PortaSound Bossa (126 BPM, F Major / D Minor, 28 bars = ~53s)
//    Classic 1980s Yamaha showroom lounge-bossa demo
// ===========================================================================
function buildPortasoundBossa() {
  const bpm = 126;
  const lead = makeTrack({ name: 'Flute Lead', ch: 0, program: 73, volume: 114, pan: 64, bpm });
  const ep = makeTrack({ name: 'FM E.Piano Bossa', ch: 1, program: 5, volume: 82, pan: 44 });
  const bass = makeTrack({ name: 'Electric Bass', ch: 2, program: 33, volume: 98, pan: 66 });
  const pad = makeTrack({ name: 'Warm Strings', ch: 3, program: 48, volume: 62, pan: 84 });
  const drums = makeDrumTrack('Bossa Rhythm', 94);

  // 28-bar progression: A(8) -> A'(8) -> B(8) -> Coda(4)
  const prog = [
    // Section A (bars 0..7): Fmaj9 - Dm9 - Gm9 - C13 - Fmaj9 - D7b9 - Gm9 - C13
    { root: 'F2', fifth: 'C3', chord: ['A3', 'C4', 'E4', 'G4'], pad: ['E4', 'A4'] },
    { root: 'D2', fifth: 'A2', chord: ['F3', 'A3', 'C4', 'E4'], pad: ['F4', 'A4'] },
    { root: 'G2', fifth: 'D3', chord: ['F3', 'A3', 'Bb3', 'D4'], pad: ['F4', 'Bb4'] },
    { root: 'C2', fifth: 'G2', chord: ['E3', 'A3', 'Bb3', 'D4'], pad: ['E4', 'Bb4'] },
    { root: 'F2', fifth: 'C3', chord: ['A3', 'C4', 'E4', 'G4'], pad: ['E4', 'A4'] },
    { root: 'D2', fifth: 'A2', chord: ['F#3', 'C4', 'Eb4', 'A4'], pad: ['F#4', 'C5'] },
    { root: 'G2', fifth: 'D3', chord: ['F3', 'A3', 'Bb3', 'D4'], pad: ['F4', 'A4'] },
    { root: 'C2', fifth: 'G2', chord: ['E3', 'G3', 'Bb3', 'D4'], pad: ['E4', 'G4'] },

    // Section A' (bars 8..15): Fmaj9 - Am7 - Dm9 - G13 - Gm9 - C13 - Fmaj9 - Cm7/F7
    { root: 'F2', fifth: 'C3', chord: ['A3', 'C4', 'E4', 'G4'], pad: ['E4', 'A4'] },
    { root: 'A2', fifth: 'E3', chord: ['G3', 'C4', 'E4', 'A4'], pad: ['G4', 'C5'] },
    { root: 'D2', fifth: 'A2', chord: ['F3', 'A3', 'C4', 'E4'], pad: ['F4', 'A4'] },
    { root: 'G2', fifth: 'D3', chord: ['F3', 'B3', 'E4', 'A4'], pad: ['F4', 'B4'] },
    { root: 'G2', fifth: 'D3', chord: ['F3', 'A3', 'Bb3', 'D4'], pad: ['F4', 'Bb4'] },
    { root: 'C2', fifth: 'G2', chord: ['E3', 'A3', 'Bb3', 'D4'], pad: ['E4', 'A4'] },
    { root: 'F2', fifth: 'C3', chord: ['A3', 'C4', 'E4', 'G4'], pad: ['E4', 'A4'] },
    { root: 'F2', fifth: 'C3', chord: ['A3', 'C4', 'Eb4', 'G4'], pad: ['Eb4', 'A4'] },

    // Section B Bridge (bars 16..23): Bbmaj9 - Bbm9 - Am7 - Dm9 - Gm9 - C13 - Am7/D7 - Gm9/C13
    { root: 'Bb2', fifth: 'F2', chord: ['A3', 'C4', 'D4', 'F4'], pad: ['A4', 'D5'] },
    { root: 'Bb2', fifth: 'F2', chord: ['Ab3', 'C4', 'Db4', 'F4'], pad: ['Ab4', 'Db5'] },
    { root: 'A2', fifth: 'E3', chord: ['G3', 'C4', 'E4', 'A4'], pad: ['G4', 'C5'] },
    { root: 'D2', fifth: 'A2', chord: ['F3', 'A3', 'C4', 'E4'], pad: ['F4', 'A4'] },
    { root: 'G2', fifth: 'D3', chord: ['F3', 'A3', 'Bb3', 'D4'], pad: ['F4', 'Bb4'] },
    { root: 'C2', fifth: 'G2', chord: ['E3', 'A3', 'Bb3', 'D4'], pad: ['E4', 'A4'] },
    { root: 'D2', fifth: 'A2', chord: ['F#3', 'C4', 'E4', 'A4'], pad: ['F#4', 'C5'] },
    { root: 'C2', fifth: 'G2', chord: ['E3', 'G3', 'Bb3', 'D4'], pad: ['E4', 'Bb4'] },

    // Coda (bars 24..27): Fmaj9 - Gm9 - C13 - Fmaj9
    { root: 'F2', fifth: 'C3', chord: ['A3', 'C4', 'E4', 'G4'], pad: ['E4', 'A4'] },
    { root: 'G2', fifth: 'D3', chord: ['F3', 'A3', 'Bb3', 'D4'], pad: ['F4', 'Bb4'] },
    { root: 'C2', fifth: 'G2', chord: ['E3', 'A3', 'Bb3', 'D4'], pad: ['E4', 'A4'] },
    { root: 'F2', fifth: 'C3', chord: ['A3', 'C4', 'E4', 'G4'], pad: ['A4', 'C5', 'E5'] },
  ];

  // Bossa accompaniment across all 28 bars
  prog.forEach((bar, i) => {
    const b0 = i * 4;
    const isFinal = i === prog.length - 1;
    const chordNotes = bar.chord.map(n);
    const padNotes = bar.pad.map(n);
    const r = n(bar.root);
    const f = n(bar.fifth);

    if (isFinal) {
      addChord(ep, b0, 3.6, chordNotes, 78, 0.94, 0.04);
      addNote(bass, b0, 3.6, r, 96, 0.94);
      addChord(pad, b0, 3.8, padNotes, 64, 0.95);
      addDrum(drums, b0, 36, 102);
      addDrum(drums, b0, 49, 92); // Final crash
      return;
    }

    // Authentic Bossa Nova CH 10 rhythm (dotted-quarter kick, bossa clave rimshot, steady shaker/hi-hat)
    if (i === 0 || i === 16 || i === 24) addDrum(drums, b0, 49, 86);
    for (let s = 0; s < 8; s++) {
      addDrum(drums, b0 + s * 0.5, 42, s % 2 === 0 ? 74 : 54);
      addDrum(drums, b0 + s * 0.5, 70, s % 2 === 0 ? 68 : 48); // Cabasa/Maracas
    }
    addDrum(drums, b0 + 0.0, 36, 98);
    addDrum(drums, b0 + 1.5, 36, 82);
    addDrum(drums, b0 + 2.0, 36, 94);
    addDrum(drums, b0 + 3.5, 36, 80);
    if (i % 2 === 0) {
      addDrum(drums, b0 + 0.0, 37, 88); // Rimshot bossa clave bar 1
      addDrum(drums, b0 + 1.5, 37, 84);
      addDrum(drums, b0 + 3.0, 37, 86);
    } else {
      addDrum(drums, b0 + 0.5, 37, 84); // Rimshot bossa clave bar 2
      addDrum(drums, b0 + 2.0, 37, 88);
    }
    if (i === 7 || i === 15 || i === 23) {
      addDrum(drums, b0 + 3.25, 48, 82);
      addDrum(drums, b0 + 3.5, 45, 86);
      addDrum(drums, b0 + 3.75, 43, 90);
    }

    // 2-bar bossa clave comping pattern
    if (i % 2 === 0) {
      addChord(ep, b0 + 0.0, 0.9, chordNotes, 74, 0.72);
      addChord(ep, b0 + 1.5, 1.0, chordNotes, 66, 0.75);
      addChord(ep, b0 + 3.0, 0.85, chordNotes, 72, 0.72);
    } else {
      addChord(ep, b0 + 0.5, 0.95, chordNotes, 68, 0.74);
      addChord(ep, b0 + 2.0, 0.95, chordNotes, 74, 0.75);
      addChord(ep, b0 + 3.5, 0.48, chordNotes, 64, 0.70);
    }

    // Classic bossa bass (dotted quarter, eighth, dotted quarter, eighth)
    addNote(bass, b0 + 0.0, 1.4, r, 96, 0.88);
    addNote(bass, b0 + 1.5, 0.45, f, 80, 0.78);
    addNote(bass, b0 + 2.0, 1.4, f, 90, 0.88);
    addNote(bass, b0 + 3.5, 0.45, r, 78, 0.78);

    // Gentle string pad on even bars or bridge
    if (i >= 16 || i % 2 === 0) {
      addChord(pad, b0, 3.85, padNotes, i >= 16 ? 62 : 52, 0.96);
    }
  });

  // Primary Melody (Ch 0): breezy, lyrical 80s Yamaha bossa flute melody
  const melodyA = [
    // Bar 0 (Fmaj9)
    ['R', 0.5], ['C5', 0.5, 96], ['E5', 0.5, 102], ['G5', 1.0, 108, 0.9], ['A5', 0.5, 110], ['G5', 1.0, 104, 0.92],
    // Bar 1 (Dm9)
    ['F5', 0.5, 100], ['E5', 0.5, 98], ['C5', 1.5, 102, 0.92], ['A4', 0.5, 92], ['C5', 1.0, 98],
    // Bar 2 (Gm9)
    ['D5', 1.0, 104, 0.9], ['F5', 0.5, 106], ['A5', 1.0, 112, 0.9], ['G5', 0.5, 104], ['F5', 1.0, 100],
    // Bar 3 (C13)
    ['E5', 1.5, 106, 0.94], ['D5', 0.5, 96], ['C5', 1.0, 98], ['R', 1.0],
    // Bar 4 (Fmaj9)
    ['R', 0.5], ['C5', 0.5, 96], ['F5', 0.5, 102], ['A5', 1.0, 110], ['G5', 0.5, 104], ['E5', 1.0, 102],
    // Bar 5 (D7b9)
    ['Eb5', 1.0, 106, 0.92], ['C5', 0.5, 98], ['A4', 1.0, 96], ['C5', 0.5, 98], ['Eb5', 1.0, 104],
    // Bar 6 (Gm9)
    ['D5', 0.5, 102], ['F5', 0.5, 106], ['A5', 1.0, 112], ['G5', 0.5, 104], ['F5', 0.5, 100], ['D5', 1.0, 98],
    // Bar 7 (C13)
    ['E5', 1.5, 106, 0.92], ['G5', 1.0, 108, 0.9], ['D5', 0.5, 96], ['C5', 1.0, 94],
  ];

  const melodyA2 = [
    // Bar 8 (Fmaj9)
    ['R', 0.5], ['A4', 0.5, 94], ['C5', 0.5, 100], ['E5', 1.0, 106], ['G5', 0.5, 110], ['A5', 1.0, 114, 0.92],
    // Bar 9 (Am7)
    ['C6', 1.0, 114, 0.9], ['B5', 0.5, 106], ['A5', 0.5, 104], ['G5', 1.0, 102], ['E5', 1.0, 98],
    // Bar 10 (Dm9)
    ['F5', 0.5, 102], ['A5', 0.5, 108], ['G5', 0.5, 104], ['F5', 0.5, 100], ['E5', 1.0, 102], ['C5', 1.0, 96],
    // Bar 11 (G13)
    ['D5', 1.0, 104], ['E5', 0.5, 106], ['F5', 0.5, 108], ['A5', 1.5, 112, 0.92], ['G5', 0.5, 102],
    // Bar 12 (Gm9)
    ['F5', 1.0, 104], ['D5', 0.5, 98], ['Bb4', 0.5, 94], ['D5', 0.5, 98], ['F5', 0.5, 104], ['A5', 1.0, 110],
    // Bar 13 (C13)
    ['G5', 1.0, 108], ['E5', 0.5, 102], ['D5', 0.5, 98], ['E5', 1.0, 104], ['G5', 1.0, 106],
    // Bar 14 (Fmaj9)
    ['A5', 2.0, 112, 0.94], ['G5', 1.0, 104, 0.9], ['F5', 1.0, 100],
    // Bar 15 (F7 turnaround)
    ['Eb5', 1.5, 104, 0.92], ['F5', 0.5, 106], ['G5', 1.0, 108], ['A5', 1.0, 112],
  ];

  const melodyB = [
    // Bar 16 (Bbmaj9)
    ['C6', 1.5, 114, 0.92], ['A5', 0.5, 106], ['F5', 1.0, 104], ['D5', 0.5, 98], ['F5', 0.5, 102],
    // Bar 17 (Bbm9)
    ['Ab5', 1.5, 110, 0.92], ['G5', 0.5, 104], ['F5', 1.0, 102], ['Db5', 1.0, 98],
    // Bar 18 (Am7)
    ['E5', 1.0, 104], ['G5', 0.5, 108], ['C6', 1.0, 114], ['B5', 0.5, 106], ['A5', 1.0, 104],
    // Bar 19 (Dm9)
    ['G5', 0.5, 102], ['F5', 0.5, 100], ['E5', 1.5, 104, 0.92], ['D5', 0.5, 98], ['C5', 1.0, 96],
    // Bar 20 (Gm9)
    ['D5', 0.5, 100], ['F5', 0.5, 104], ['A5', 1.0, 110], ['Bb5', 0.5, 114], ['A5', 0.5, 108], ['G5', 1.0, 104],
    // Bar 21 (C13)
    ['E5', 1.0, 104], ['G5', 0.5, 108], ['A5', 1.0, 110], ['G5', 0.5, 104], ['E5', 1.0, 100],
    // Bar 22 (D7)
    ['F#5', 1.0, 106], ['A5', 0.5, 110], ['C6', 1.0, 114], ['A5', 0.5, 106], ['F#5', 1.0, 102],
    // Bar 23 (C13)
    ['G5', 1.5, 110, 0.92], ['F5', 0.5, 104], ['E5', 1.0, 102], ['D5', 1.0, 98],
  ];

  const melodyCoda = [
    // Bar 24 (Fmaj9)
    ['C5', 0.5, 100], ['E5', 0.5, 104], ['G5', 1.0, 110], ['A5', 1.0, 114], ['G5', 1.0, 106],
    // Bar 25 (Gm9)
    ['F5', 1.0, 104], ['A5', 0.5, 110], ['G5', 0.5, 104], ['F5', 1.0, 102], ['D5', 1.0, 98],
    // Bar 26 (C13)
    ['E5', 1.0, 106], ['G5', 0.5, 110], ['Bb5', 0.5, 112], ['A5', 1.0, 110], ['G5', 1.0, 104],
    // Bar 27 (Fmaj9 resolve)
    ['F5', 0.5, 106], ['A5', 0.5, 110], ['C6', 2.8, 116, 0.96],
  ];

  addMelody(lead, 0, [...melodyA, ...melodyA2, ...melodyB, ...melodyCoda], 28 * 4 - 0.2);
  writeMidiFile('portasound-bossa.mid', [lead.evs, ep.evs, bass.evs, pad.evs, drums.evs]);
}

// ===========================================================================
// 2. Tokyo FM Breeze (118 BPM, Ab Major, 24 bars = ~49s)
//    Sparkling 1980s Japanese city-pop keyboard showroom demo
// ===========================================================================
function buildTokyoFmBreeze() {
  const bpm = 118;
  const lead = makeTrack({ name: 'Synth Brass Lead', ch: 0, program: 62, volume: 112, pan: 64, bpm });
  const ep = makeTrack({ name: 'FM E.Piano Sparkle', ch: 1, program: 4, volume: 82, pan: 42 });
  const bass = makeTrack({ name: 'Synth Bass', ch: 2, program: 38, volume: 100, pan: 64 });
  const bell = makeTrack({ name: 'Marimba Counter', ch: 3, program: 12, volume: 78, pan: 88 });
  const drums = makeDrumTrack('City-Pop Rhythm', 98);

  // Classic city-pop Royal Road (IVmaj7 - V7 - IIIm7 - VIm7 - IIm7 - V7 - Imaj7)
  const prog = [
    // A (bars 0..7)
    { root: 'Db2', chord: ['F3', 'Ab3', 'C4', 'Eb4'], arp: ['F4', 'Ab4', 'C5', 'Eb5'] },
    { root: 'Eb2', chord: ['G3', 'Bb3', 'Db4', 'F4'], arp: ['G4', 'Bb4', 'Db5', 'F5'] },
    { root: 'C2',  chord: ['G3', 'Bb3', 'Eb4', 'G4'], arp: ['G4', 'Bb4', 'Eb5', 'G5'] },
    { root: 'F2',  chord: ['Ab3', 'C4', 'Eb4', 'G4'], arp: ['Ab4', 'C5', 'Eb5', 'G5'] },
    { root: 'Bb2', chord: ['Ab3', 'C4', 'Db4', 'F4'], arp: ['Ab4', 'C5', 'Db5', 'F5'] },
    { root: 'Eb2', chord: ['G3', 'Bb3', 'Db4', 'F4'], arp: ['G4', 'Bb4', 'Db5', 'F5'] },
    { root: 'Ab2', chord: ['G3', 'Bb3', 'C4', 'Eb4'], arp: ['G4', 'Bb4', 'C5', 'Eb5'] },
    { root: 'Ab2', chord: ['Gb3', 'Bb3', 'C4', 'Eb4'], arp: ['Gb4', 'Bb4', 'C5', 'Eb5'] },

    // B (bars 8..15)
    { root: 'Db2', chord: ['F3', 'Ab3', 'C4', 'Eb4'], arp: ['F4', 'Ab4', 'C5', 'Eb5'] },
    { root: 'Db2', chord: ['Fb3', 'Ab3', 'Cb4', 'Eb4'], arp: ['Fb4', 'Ab4', 'Cb5', 'Eb5'] },
    { root: 'C2',  chord: ['G3', 'Bb3', 'Eb4', 'G4'], arp: ['G4', 'Bb4', 'Eb5', 'G5'] },
    { root: 'F2',  chord: ['A3', 'C4', 'Eb4', 'G4'], arp: ['A4', 'C5', 'Eb5', 'G5'] },
    { root: 'Bb2', chord: ['Ab3', 'C4', 'Db4', 'F4'], arp: ['Ab4', 'C5', 'Db5', 'F5'] },
    { root: 'C2',  chord: ['G3', 'Bb3', 'Eb4', 'G4'], arp: ['G4', 'Bb4', 'Eb5', 'G5'] },
    { root: 'Db2', chord: ['F3', 'Ab3', 'C4', 'Eb4'], arp: ['F4', 'Ab4', 'C5', 'Eb5'] },
    { root: 'Eb2', chord: ['G3', 'Bb3', 'Db4', 'F4'], arp: ['G4', 'Bb4', 'Db5', 'F5'] },

    // A' Finale (bars 16..23)
    { root: 'Db2', chord: ['F3', 'Ab3', 'C4', 'Eb4'], arp: ['F4', 'Ab4', 'C5', 'Eb5'] },
    { root: 'Eb2', chord: ['G3', 'Bb3', 'Db4', 'F4'], arp: ['G4', 'Bb4', 'Db5', 'F5'] },
    { root: 'C2',  chord: ['G3', 'Bb3', 'Eb4', 'G4'], arp: ['G4', 'Bb4', 'Eb5', 'G5'] },
    { root: 'F2',  chord: ['Ab3', 'C4', 'Eb4', 'G4'], arp: ['Ab4', 'C5', 'Eb5', 'G5'] },
    { root: 'Bb2', chord: ['Ab3', 'C4', 'Db4', 'F4'], arp: ['Ab4', 'C5', 'Db5', 'F5'] },
    { root: 'Eb2', chord: ['G3', 'Bb3', 'Db4', 'F4'], arp: ['G4', 'Bb4', 'Db5', 'F5'] },
    { root: 'Ab2', chord: ['G3', 'Bb3', 'C4', 'Eb4'], arp: ['G4', 'Bb4', 'C5', 'Eb5'] },
    { root: 'Ab2', chord: ['G3', 'Bb3', 'C4', 'Eb4'], arp: ['C5', 'Eb5', 'G5', 'Ab5'] },
  ];

  prog.forEach((bar, i) => {
    const b0 = i * 4;
    const isFinal = i === prog.length - 1;
    const chNotes = bar.chord.map(n);
    const arpNotes = bar.arp.map(n);
    const r = n(bar.root);

    if (isFinal) {
      addChord(ep, b0, 3.6, chNotes, 84, 0.94, 0.03);
      addNote(bass, b0, 3.5, r, 102, 0.92);
      arpNotes.forEach((p, k) => addNote(bell, b0 + k * 0.25, 0.9, p, 84 + k * 4, 0.85));
      addDrum(drums, b0, 36, 110);
      addDrum(drums, b0, 49, 98);
      return;
    }

    // 80s City-Pop CH 10 drum groove (kick, snare+clap on 2&4, crisp 16th hi-hats, fills)
    if (i % 8 === 0) addDrum(drums, b0, 49, 92);
    for (let s = 0; s < 16; s++) {
      const isOpen = s === 14 && i % 2 === 1;
      addDrum(drums, b0 + s * 0.25, isOpen ? 46 : 42, s % 4 === 0 ? 84 : s % 2 === 0 ? 68 : 50);
    }
    addDrum(drums, b0 + 0.0, 36, 108);
    addDrum(drums, b0 + 1.0, 38, 100);
    addDrum(drums, b0 + 1.0, 39, 82);
    addDrum(drums, b0 + 1.75, 36, 90);
    addDrum(drums, b0 + 2.5, 36, 100);
    addDrum(drums, b0 + 3.0, 38, 104);
    addDrum(drums, b0 + 3.0, 39, 84);
    if (i === 7 || i === 15 || i === 22) {
      addDrum(drums, b0 + 3.25, 48, 90);
      addDrum(drums, b0 + 3.5, 45, 94);
      addDrum(drums, b0 + 3.75, 43, 98);
    }

    // Glossy 80s E.Piano comping with syncopated pushes
    addChord(ep, b0 + 0.0, 1.3, chNotes, 78, 0.84, 0.02);
    addChord(ep, b0 + 1.5, 0.85, chNotes, 68, 0.78);
    addChord(ep, b0 + 2.5, 1.3, chNotes, 76, 0.84, 0.02);

    // Bouncy 80s octave synth bass
    addNote(bass, b0 + 0.0, 0.45, r, 102, 0.82);
    addNote(bass, b0 + 0.5, 0.45, r + 12, 86, 0.75);
    addNote(bass, b0 + 1.0, 0.45, r, 94, 0.80);
    addNote(bass, b0 + 1.5, 0.45, r + 12, 84, 0.75);
    addNote(bass, b0 + 2.0, 0.70, r, 100, 0.85);
    addNote(bass, b0 + 2.75, 0.45, r + 7, 88, 0.78);
    addNote(bass, b0 + 3.25, 0.65, r + 12, 92, 0.80);

    // Sparkling marimba counter-pattern on beats 2 & 4
    addNote(bell, b0 + 1.0, 0.25, arpNotes[0], 72, 0.72);
    addNote(bell, b0 + 1.25, 0.25, arpNotes[2], 78, 0.72);
    addNote(bell, b0 + 1.5, 0.4, arpNotes[3], 82, 0.76);
    addNote(bell, b0 + 3.0, 0.25, arpNotes[1], 74, 0.72);
    addNote(bell, b0 + 3.25, 0.25, arpNotes[2], 78, 0.72);
    addNote(bell, b0 + 3.5, 0.4, arpNotes[3], 84, 0.76);
  });

  const leadA = [
    // Bar 0 (Dbmaj7)
    ['R', 0.5], ['Eb5', 0.5, 102], ['F5', 0.5, 106], ['Ab5', 1.0, 112], ['G5', 0.5, 106], ['F5', 1.0, 104],
    // Bar 1 (Eb7)
    ['G5', 1.0, 110], ['Bb5', 0.5, 114], ['Ab5', 0.5, 108], ['G5', 1.0, 106], ['F5', 1.0, 102],
    // Bar 2 (Cm7)
    ['Eb5', 1.5, 108, 0.9], ['G5', 0.5, 110], ['Bb5', 1.0, 114], ['G5', 1.0, 106],
    // Bar 3 (Fm7)
    ['Ab5', 1.0, 112], ['G5', 0.5, 106], ['F5', 0.5, 102], ['Eb5', 1.5, 106, 0.9], ['C5', 0.5, 96],
    // Bar 4 (Bbm7)
    ['Db5', 0.5, 100], ['F5', 0.5, 106], ['Ab5', 1.0, 112], ['G5', 0.5, 106], ['F5', 0.5, 102], ['Db5', 1.0, 98],
    // Bar 5 (Eb7)
    ['Eb5', 0.5, 102], ['G5', 0.5, 108], ['Bb5', 1.0, 114], ['C6', 0.5, 116], ['Bb5', 0.5, 110], ['G5', 1.0, 106],
    // Bar 6 (Abmaj7)
    ['Ab5', 2.0, 114, 0.94], ['G5', 0.5, 106], ['Eb5', 1.5, 106, 0.92],
    // Bar 7 (Ab7)
    ['Gb5', 1.0, 108], ['Ab5', 0.5, 110], ['Bb5', 1.0, 114], ['Ab5', 0.5, 108], ['Gb5', 1.0, 104],
  ];

  const leadB = [
    // Bar 8 (Dbmaj7)
    ['F5', 1.0, 108], ['Ab5', 0.5, 112], ['C6', 1.5, 118, 0.92], ['Bb5', 0.5, 110], ['Ab5', 0.5, 106],
    // Bar 9 (Dbm7)
    ['Cb6', 1.5, 116, 0.92], ['Bb5', 0.5, 108], ['Ab5', 1.0, 106], ['Eb5', 1.0, 102],
    // Bar 10 (Cm7)
    ['G5', 1.0, 108], ['Bb5', 0.5, 112], ['Eb6', 1.0, 118], ['D6', 0.5, 112], ['C6', 1.0, 110],
    // Bar 11 (F7)
    ['A5', 1.0, 110], ['C6', 0.5, 114], ['Eb6', 1.0, 116], ['C6', 0.5, 110], ['A5', 1.0, 106],
    // Bar 12 (Bbm7)
    ['Bb5', 1.5, 114, 0.92], ['Ab5', 0.5, 108], ['F5', 1.0, 106], ['Db5', 1.0, 100],
    // Bar 13 (Cm7)
    ['Eb5', 0.5, 102], ['G5', 0.5, 108], ['Bb5', 1.0, 114], ['G5', 1.0, 108], ['Eb5', 1.0, 102],
    // Bar 14 (Dbmaj7)
    ['F5', 0.5, 106], ['Ab5', 0.5, 110], ['C6', 1.0, 116], ['Bb5', 1.0, 112], ['Ab5', 1.0, 108],
    // Bar 15 (Eb7)
    ['Bb5', 1.5, 116, 0.9], ['Ab5', 0.5, 108], ['G5', 1.0, 108], ['F5', 1.0, 104],
  ];

  const leadA2 = [
    ...takeBeats(leadA, 24), // exact bars 16..21 (24 beats)
    // Bar 22 (Abmaj7 build)
    ['C6', 1.0, 116], ['Bb5', 0.5, 110], ['Ab5', 0.5, 108], ['G5', 1.0, 108], ['Eb5', 1.0, 104],
    // Bar 23 (Abmaj9 resolve)
    ['Ab5', 0.5, 110], ['Bb5', 0.5, 114], ['C6', 2.8, 118, 0.96],
  ];

  addMelody(lead, 0, [...leadA, ...leadB, ...leadA2], 24 * 4 - 0.2);
  writeMidiFile('tokyo-fm-breeze.mid', [lead.evs, ep.evs, bass.evs, bell.evs, drums.evs]);
}

// ===========================================================================
// 3. FM Fusion Showcase (132 BPM, D Minor / F Major, 24 bars = ~44s)
//    Punchy 1980s Casiopea / Yamaha showroom FM jazz-fusion demo
// ===========================================================================
function buildFmFusionShowcase() {
  const bpm = 132;
  const lead = makeTrack({ name: 'Trumpet Lead', ch: 0, program: 56, volume: 114, pan: 64, bpm });
  const ep = makeTrack({ name: 'Rhodes Comp', ch: 1, program: 4, volume: 84, pan: 46 });
  const bass = makeTrack({ name: 'Slap Synth Bass', ch: 2, program: 36, volume: 102, pan: 64 });
  const brass = makeTrack({ name: 'Brass Stabs', ch: 3, program: 61, volume: 88, pan: 84 });
  const drums = makeDrumTrack('Fusion Rhythm', 100);

  const prog = [
    // A (bars 0..7): Dm9 - G13 - Bbmaj7 - A7#9 - Dm9 - Gm9 - C13 - A7#5
    { root: 'D2', chord: ['F3', 'A3', 'C4', 'E4'], stab: ['A4', 'C5', 'E5'] },
    { root: 'G2', chord: ['F3', 'A3', 'B3', 'E4'], stab: ['B4', 'E5', 'A5'] },
    { root: 'Bb2', chord: ['A3', 'C4', 'D4', 'F4'], stab: ['A4', 'D5', 'F5'] },
    { root: 'A2', chord: ['G3', 'C#4', 'F4', 'C5'], stab: ['G4', 'C#5', 'F5'] },
    { root: 'D2', chord: ['F3', 'A3', 'C4', 'E4'], stab: ['A4', 'C5', 'E5'] },
    { root: 'G2', chord: ['F3', 'A3', 'Bb3', 'D4'], stab: ['A4', 'Bb4', 'D5'] },
    { root: 'C2', chord: ['E3', 'A3', 'Bb3', 'D4'], stab: ['E4', 'A4', 'D5'] },
    { root: 'A2', chord: ['G3', 'C#4', 'F4', 'A4'], stab: ['G4', 'C#5', 'F5'] },

    // B (bars 8..15): Fmaj9 - E7#9 - Am9 - D9 - Gm9 - C13 - Bbmaj7 - A7#9
    { root: 'F2', chord: ['A3', 'C4', 'E4', 'G4'], stab: ['A4', 'E5', 'G5'] },
    { root: 'E2', chord: ['G#3', 'D4', 'G4', 'B4'], stab: ['G#4', 'D5', 'G5'] },
    { root: 'A2', chord: ['G3', 'B3', 'C4', 'E4'], stab: ['G4', 'B4', 'E5'] },
    { root: 'D2', chord: ['F#3', 'C4', 'E4', 'A4'], stab: ['F#4', 'C5', 'E5'] },
    { root: 'G2', chord: ['F3', 'A3', 'Bb3', 'D4'], stab: ['F4', 'A4', 'D5'] },
    { root: 'C2', chord: ['E3', 'A3', 'Bb3', 'D4'], stab: ['E4', 'A4', 'D5'] },
    { root: 'Bb2', chord: ['A3', 'C4', 'D4', 'F4'], stab: ['A4', 'D5', 'F5'] },
    { root: 'A2', chord: ['G3', 'C#4', 'F4', 'C5'], stab: ['G4', 'C#5', 'F5'] },

    // A' (bars 16..23): Dm9 - G13 - Bbmaj7 - C9 - Dm9 - Gm9 - A7#9 - Dm9
    { root: 'D2', chord: ['F3', 'A3', 'C4', 'E4'], stab: ['A4', 'C5', 'E5'] },
    { root: 'G2', chord: ['F3', 'A3', 'B3', 'E4'], stab: ['B4', 'E5', 'A5'] },
    { root: 'Bb2', chord: ['A3', 'C4', 'D4', 'F4'], stab: ['A4', 'D5', 'F5'] },
    { root: 'C2', chord: ['E3', 'G3', 'Bb3', 'D4'], stab: ['G4', 'Bb4', 'D5'] },
    { root: 'D2', chord: ['F3', 'A3', 'C4', 'E4'], stab: ['A4', 'C5', 'E5'] },
    { root: 'G2', chord: ['F3', 'A3', 'Bb3', 'D4'], stab: ['A4', 'Bb4', 'D5'] },
    { root: 'A2', chord: ['G3', 'C#4', 'F4', 'C5'], stab: ['G4', 'C#5', 'F5'] },
    { root: 'D2', chord: ['F3', 'A3', 'C4', 'E4'], stab: ['F4', 'A4', 'C5', 'E5'] },
  ];

  prog.forEach((bar, i) => {
    const b0 = i * 4;
    const isFinal = i === prog.length - 1;
    const chNotes = bar.chord.map(n);
    const stabNotes = bar.stab.map(n);
    const r = n(bar.root);

    if (isFinal) {
      addChord(ep, b0, 3.4, chNotes, 88, 0.92);
      addNote(bass, b0, 0.4, r, 108, 0.78);
      addNote(bass, b0 + 0.5, 2.8, r + 12, 104, 0.90);
      addChord(brass, b0, 0.45, stabNotes, 96, 0.75);
      addChord(brass, b0 + 0.5, 2.8, stabNotes, 100, 0.92);
      addDrum(drums, b0, 36, 110);
      addDrum(drums, b0 + 0.5, 36, 112);
      addDrum(drums, b0 + 0.5, 49, 102);
      return;
    }

    // Driving 80s FM jazz-fusion CH 10 drum groove
    if (i % 8 === 0) addDrum(drums, b0, 49, 96);
    const hatNote = i >= 8 && i < 16 ? 51 : 42; // Ride cymbal in B bridge
    for (let s = 0; s < 8; s++) {
      addDrum(drums, b0 + s * 0.5, s === 7 && i % 2 === 1 ? 46 : hatNote, s % 2 === 0 ? 86 : 66);
    }
    addDrum(drums, b0 + 0.0, 36, 110);
    addDrum(drums, b0 + 0.75, 36, 92);
    addDrum(drums, b0 + 1.0, 38, 104);
    addDrum(drums, b0 + 1.75, 38, 62); // Ghost snare
    addDrum(drums, b0 + 2.0, 36, 100);
    addDrum(drums, b0 + 2.75, 36, 94);
    addDrum(drums, b0 + 3.0, 38, 106);
    if (i === 7 || i === 15 || i === 22) {
      addDrum(drums, b0 + 3.25, 48, 94);
      addDrum(drums, b0 + 3.5, 45, 98);
      addDrum(drums, b0 + 3.75, 43, 102);
    }

    // Syncopated funk-fusion Rhodes comping
    addChord(ep, b0 + 0.0, 0.45, chNotes, 82, 0.72);
    addChord(ep, b0 + 0.75, 0.45, chNotes, 74, 0.70);
    addChord(ep, b0 + 1.5, 0.70, chNotes, 80, 0.76);
    addChord(ep, b0 + 2.75, 0.45, chNotes, 76, 0.70);
    addChord(ep, b0 + 3.5, 0.45, chNotes, 84, 0.74);

    // Driving 16th-syncopated fusion bassline
    addNote(bass, b0 + 0.0, 0.45, r, 106, 0.80);
    addNote(bass, b0 + 0.5, 0.22, r + 12, 92, 0.68);
    addNote(bass, b0 + 0.75, 0.45, r, 98, 0.76);
    addNote(bass, b0 + 1.5, 0.45, r + 7, 94, 0.78);
    addNote(bass, b0 + 2.0, 0.45, r + 10, 96, 0.78);
    addNote(bass, b0 + 2.5, 0.22, r + 12, 90, 0.68);
    addNote(bass, b0 + 2.75, 0.45, r + 7, 94, 0.76);
    addNote(bass, b0 + 3.5, 0.40, r + 5, 92, 0.75);

    // Punchy brass stabs on every 2nd bar
    if (i % 2 === 1) {
      addChord(brass, b0 + 2.5, 0.35, stabNotes, 86, 0.68);
      addChord(brass, b0 + 3.0, 0.65, stabNotes, 94, 0.80);
    }
  });

  const leadA = [
    // Bar 0 (Dm9)
    ['D5', 0.5, 110, 0.78], ['F5', 0.25, 104, 0.75], ['A5', 0.75, 114, 0.86], ['G5', 0.5, 106], ['F5', 0.5, 104], ['E5', 0.5, 102], ['D5', 1.0, 106, 0.85],
    // Bar 1 (G13)
    ['E5', 0.5, 108], ['G5', 0.5, 112], ['B5', 1.0, 116, 0.86], ['A5', 0.5, 108], ['G5', 0.5, 104], ['R', 1.0],
    // Bar 2 (Bbmaj7)
    ['F5', 0.5, 106], ['A5', 0.5, 112], ['C6', 0.75, 118, 0.85], ['Bb5', 0.25, 108], ['A5', 0.5, 106], ['F5', 0.5, 102], ['D5', 1.0, 104],
    // Bar 3 (A7#9)
    ['E5', 0.5, 106], ['G5', 0.5, 110], ['Bb5', 0.5, 114], ['A5', 0.5, 110], ['G5', 0.5, 106], ['E5', 0.5, 102], ['C#5', 1.0, 104],
    // Bar 4 (Dm9)
    ['D5', 0.5, 110], ['A5', 0.5, 116], ['G5', 0.5, 110], ['F5', 0.5, 106], ['E5', 0.5, 104], ['F5', 0.5, 108], ['A5', 1.0, 114],
    // Bar 5 (Gm9)
    ['Bb5', 0.75, 116, 0.84], ['A5', 0.25, 108], ['G5', 0.5, 106], ['F5', 0.5, 102], ['D5', 1.0, 104], ['R', 1.0],
    // Bar 6 (C13)
    ['E5', 0.5, 106], ['G5', 0.5, 110], ['A5', 0.5, 114], ['C6', 0.5, 118], ['Bb5', 1.0, 114], ['G5', 1.0, 108],
    // Bar 7 (A7#5)
    ['A5', 0.5, 114], ['G5', 0.5, 108], ['F5', 0.5, 106], ['E5', 0.5, 104], ['C#5', 1.0, 106], ['R', 1.0],
  ];

  const leadB = [
    // Bar 8 (Fmaj9)
    ['C5', 0.5, 104], ['F5', 0.5, 108], ['A5', 1.0, 114], ['G5', 0.5, 108], ['A5', 0.5, 112], ['C6', 1.0, 118],
    // Bar 9 (E7#9)
    ['B5', 1.0, 116], ['G5', 0.5, 110], ['E5', 0.5, 106], ['G#5', 1.0, 112], ['B5', 1.0, 114],
    // Bar 10 (Am9)
    ['C6', 0.75, 118], ['B5', 0.25, 110], ['A5', 0.5, 108], ['G5', 0.5, 104], ['E5', 1.0, 106], ['G5', 1.0, 108],
    // Bar 11 (D9)
    ['F#5', 0.5, 108], ['A5', 0.5, 112], ['C6', 1.0, 116], ['A5', 0.5, 110], ['F#5', 0.5, 106], ['E5', 1.0, 104],
    // Bar 12 (Gm9)
    ['D5', 0.5, 104], ['G5', 0.5, 110], ['Bb5', 1.0, 116], ['A5', 0.5, 110], ['G5', 0.5, 106], ['F5', 1.0, 104],
    // Bar 13 (C13)
    ['E5', 0.5, 106], ['G5', 0.5, 110], ['Bb5', 0.5, 114], ['A5', 0.5, 110], ['G5', 1.0, 108], ['E5', 1.0, 104],
    // Bar 14 (Bbmaj7)
    ['F5', 1.0, 110], ['A5', 0.5, 114], ['D6', 1.0, 120], ['C6', 0.5, 114], ['A5', 1.0, 110],
    // Bar 15 (A7#9)
    ['G5', 0.5, 110], ['A5', 0.5, 114], ['C6', 0.5, 118], ['Bb5', 0.5, 114], ['A5', 1.0, 112], ['G5', 1.0, 106],
  ];

  const leadA2 = [
    ...takeBeats(leadA, 24), // exact bars 16..21 (24 beats)
    // Bar 22 (A7#9)
    ['G5', 0.5, 110], ['A5', 0.5, 114], ['C#6', 0.5, 118], ['E6', 0.5, 120], ['C#6', 1.0, 116], ['A5', 1.0, 112],
    // Bar 23 (Dm9 hit)
    ['D6', 0.45, 118, 0.72], ['R', 0.05], ['D6', 2.8, 122, 0.94],
  ];

  addMelody(lead, 0, [...leadA, ...leadB, ...leadA2], 24 * 4 - 0.7);
  writeMidiFile('fm-fusion-showcase.mid', [lead.evs, ep.evs, bass.evs, brass.evs, drums.evs]);
}

// ===========================================================================
// 4. Showroom Ragtime (128 BPM, C Major, 24 bars = ~45s)
//    Jaunty 1980s PortaSound showroom parlor ragtime showcase
// ===========================================================================
function buildShowroomRagtime() {
  const bpm = 128;
  const lead = makeTrack({ name: 'Clarinet Lead', ch: 0, program: 71, volume: 112, pan: 64, bpm });
  const harp = makeTrack({ name: 'Stride Harpsichord', ch: 1, program: 6, volume: 82, pan: 46 });
  const bass = makeTrack({ name: 'Oom-Pah Bass', ch: 2, program: 32, volume: 98, pan: 64 });
  const bells = makeTrack({ name: 'Glockenspiel Echo', ch: 3, program: 9, volume: 78, pan: 84 });
  const drums = makeDrumTrack('Ragtime Rhythm', 92);

  const prog = [
    // A (bars 0..7): C - C - F - F#dim7 - C/G - G7 - C - G7
    { b1: 'C2', b3: 'G2', chord: ['E3', 'G3', 'C4'], bell: ['C6', 'G5'] },
    { b1: 'C2', b3: 'E2', chord: ['G3', 'C4', 'E4'], bell: ['E6', 'C6'] },
    { b1: 'F2', b3: 'C3', chord: ['A3', 'C4', 'F4'], bell: ['F6', 'C6'] },
    { b1: 'F#2', b3: 'C3', chord: ['A3', 'C4', 'Eb4'], bell: ['Eb6', 'A5'] },
    { b1: 'G2', b3: 'E2', chord: ['G3', 'C4', 'E4'], bell: ['E6', 'C6'] },
    { b1: 'G2', b3: 'D2', chord: ['F3', 'G3', 'B3'], bell: ['D6', 'B5'] },
    { b1: 'C2', b3: 'G2', chord: ['E3', 'G3', 'C4'], bell: ['C6', 'G5'] },
    { b1: 'G2', b3: 'D2', chord: ['F3', 'B3', 'D4'], bell: ['G6', 'D6'] },

    // B (bars 8..15): F - F - C - A7 - D7 - G7 - C - G7
    { b1: 'F2', b3: 'C3', chord: ['A3', 'C4', 'F4'], bell: ['F6', 'A5'] },
    { b1: 'F2', b3: 'A2', chord: ['C4', 'F4', 'A4'], bell: ['A6', 'F6'] },
    { b1: 'C2', b3: 'G2', chord: ['E3', 'G3', 'C4'], bell: ['G6', 'E6'] },
    { b1: 'A2', b3: 'E2', chord: ['G3', 'C#4', 'E4'], bell: ['E6', 'C#6'] },
    { b1: 'D2', b3: 'A2', chord: ['F#3', 'A3', 'C4'], bell: ['F#6', 'D6'] },
    { b1: 'G2', b3: 'D2', chord: ['F3', 'G3', 'B3'], bell: ['G6', 'D6'] },
    { b1: 'C2', b3: 'G2', chord: ['E3', 'G3', 'C4'], bell: ['E6', 'C6'] },
    { b1: 'G2', b3: 'D2', chord: ['F3', 'B3', 'D4'], bell: ['D6', 'B5'] },

    // A' Finale (bars 16..23): C - E7 - Am - F - C/G - D7 - G7 - C
    { b1: 'C2', b3: 'G2', chord: ['E3', 'G3', 'C4'], bell: ['C6', 'G5'] },
    { b1: 'E2', b3: 'B2', chord: ['G#3', 'B3', 'D4'], bell: ['E6', 'B5'] },
    { b1: 'A2', b3: 'E2', chord: ['A3', 'C4', 'E4'], bell: ['E6', 'C6'] },
    { b1: 'F2', b3: 'C3', chord: ['A3', 'C4', 'F4'], bell: ['F6', 'C6'] },
    { b1: 'G2', b3: 'E2', chord: ['G3', 'C4', 'E4'], bell: ['G6', 'E6'] },
    { b1: 'D2', b3: 'A2', chord: ['F#3', 'A3', 'C4'], bell: ['F#6', 'D6'] },
    { b1: 'G2', b3: 'D2', chord: ['F3', 'G3', 'B3'], bell: ['G6', 'D6'] },
    { b1: 'C2', b3: 'G2', chord: ['E3', 'G3', 'C4', 'E4'], bell: ['C6', 'E6', 'G6'] },
  ];

  prog.forEach((bar, i) => {
    const b0 = i * 4;
    const isFinal = i === prog.length - 1;
    const chNotes = bar.chord.map(n);
    const bellNotes = bar.bell.map(n);

    if (isFinal) {
      addNote(bass, b0, 0.75, n(bar.b1), 104, 0.75);
      addNote(bass, b0 + 1.0, 0.5, n(bar.b3), 96, 0.72);
      addNote(bass, b0 + 1.5, 2.0, n(bar.b1) + 12, 108, 0.90);
      addChord(harp, b0 + 1.5, 2.0, chNotes, 90, 0.88, 0.02);
      bellNotes.forEach((p, k) => addNote(bells, b0 + 1.5 + k * 0.25, 1.2, p, 88, 0.85));
      addDrum(drums, b0, 36, 100);
      addDrum(drums, b0 + 1.0, 38, 96);
      addDrum(drums, b0 + 1.5, 36, 108);
      addDrum(drums, b0 + 1.5, 49, 96);
      return;
    }

    // Parlor ragtime CH 10 rhythm (oom-pah kick/snare + crisp woodblock syncopations)
    addDrum(drums, b0 + 0.0, 36, 98);
    addDrum(drums, b0 + 1.0, 38, 90);
    addDrum(drums, b0 + 1.0, 42, 72);
    addDrum(drums, b0 + 2.0, 36, 92);
    addDrum(drums, b0 + 3.0, 38, 92);
    addDrum(drums, b0 + 3.0, 42, 72);
    addDrum(drums, b0 + 0.5, 76, 74); // Hi Woodblock
    addDrum(drums, b0 + 1.5, 77, 68); // Lo Woodblock
    addDrum(drums, b0 + 2.5, 76, 74);
    if (i === 7 || i === 15) {
      addDrum(drums, b0 + 3.5, 38, 86);
      addDrum(drums, b0 + 3.75, 38, 94);
    }

    // Classic oom-pah bass on beats 1 & 3, stride harpsichord on beats 2 & 4
    addNote(bass, b0 + 0.0, 0.85, n(bar.b1), 102, 0.78);
    addChord(harp, b0 + 1.0, 0.75, chNotes, 82, 0.66);
    addNote(bass, b0 + 2.0, 0.85, n(bar.b3), 94, 0.78);
    addChord(harp, b0 + 3.0, 0.75, chNotes, 80, 0.66);

    // Playful glockenspiel bell chime on even bars
    if (i % 2 === 1) {
      addNote(bells, b0 + 2.5, 0.45, bellNotes[0], 78, 0.76);
      addNote(bells, b0 + 3.0, 0.65, bellNotes[1], 74, 0.78);
    }
  });

  const leadA = [
    // Bar 0 (C) – jaunty ragtime syncopation
    ['E5', 0.5, 108, 0.76], ['G5', 0.5, 110, 0.76], ['A5', 0.5, 112, 0.76], ['C6', 1.0, 116, 0.84], ['A5', 0.5, 108], ['G5', 1.0, 106],
    // Bar 1 (C)
    ['E5', 0.5, 104], ['D#5', 0.5, 102], ['E5', 0.5, 106], ['G5', 1.0, 112], ['E5', 0.5, 104], ['C5', 1.0, 102],
    // Bar 2 (F)
    ['A5', 0.5, 110], ['C6', 0.5, 114], ['A5', 0.5, 110], ['F5', 1.0, 108], ['G5', 0.5, 108], ['A5', 1.0, 112],
    // Bar 3 (F#dim7)
    ['Eb5', 0.5, 106], ['F#5', 0.5, 110], ['A5', 0.5, 114], ['C6', 1.0, 116], ['A5', 0.5, 110], ['F#5', 1.0, 106],
    // Bar 4 (C/G)
    ['G5', 0.5, 110], ['C6', 0.5, 114], ['E6', 0.5, 118], ['C6', 1.0, 114], ['A5', 0.5, 108], ['G5', 1.0, 106],
    // Bar 5 (G7)
    ['F5', 0.5, 106], ['G5', 0.5, 108], ['B5', 0.5, 112], ['D6', 1.0, 116], ['B5', 0.5, 110], ['G5', 1.0, 106],
    // Bar 6 (C)
    ['E5', 0.5, 106], ['G5', 0.5, 110], ['C6', 1.5, 116, 0.88], ['G5', 0.5, 106], ['E5', 1.0, 104],
    // Bar 7 (G7 turnaround)
    ['D5', 0.5, 102], ['F5', 0.5, 106], ['G5', 0.5, 110], ['B5', 0.5, 114], ['G5', 1.0, 110], ['R', 1.0],
  ];

  const leadB = [
    // Bar 8 (F)
    ['A5', 0.5, 110], ['C6', 0.5, 114], ['D6', 0.5, 116], ['C6', 1.0, 114], ['A5', 0.5, 108], ['F5', 1.0, 106],
    // Bar 9 (F)
    ['C6', 0.5, 114], ['A5', 0.5, 110], ['F5', 0.5, 106], ['G5', 0.5, 108], ['A5', 1.0, 112], ['C6', 1.0, 114],
    // Bar 10 (C)
    ['E6', 0.5, 118], ['D6', 0.5, 114], ['C6', 0.5, 112], ['G5', 1.0, 110], ['A5', 0.5, 110], ['C6', 1.0, 114],
    // Bar 11 (A7)
    ['E5', 0.5, 106], ['G5', 0.5, 110], ['A5', 0.5, 112], ['C#6', 1.0, 116], ['A5', 0.5, 110], ['G5', 1.0, 106],
    // Bar 12 (D7)
    ['F#5', 0.5, 108], ['A5', 0.5, 112], ['C6', 0.5, 116], ['D6', 1.0, 118], ['C6', 0.5, 112], ['A5', 1.0, 108],
    // Bar 13 (G7)
    ['B5', 0.5, 112], ['G5', 0.5, 108], ['D5', 0.5, 104], ['F5', 0.5, 108], ['G5', 1.0, 112], ['B5', 1.0, 114],
    // Bar 14 (C)
    ['C6', 0.5, 116], ['G5', 0.5, 110], ['E5', 0.5, 106], ['G5', 0.5, 110], ['C6', 1.0, 116], ['E6', 1.0, 118],
    // Bar 15 (G7)
    ['D6', 0.5, 116], ['B5', 0.5, 112], ['G5', 0.5, 108], ['F5', 0.5, 106], ['D5', 1.0, 104], ['G5', 1.0, 108],
  ];

  const leadA2 = [
    // Bar 16 (C)
    ['E5', 0.5, 108], ['G5', 0.5, 112], ['C6', 0.5, 116], ['E6', 1.0, 118], ['C6', 0.5, 112], ['G5', 1.0, 108],
    // Bar 17 (E7)
    ['G#5', 0.5, 110], ['B5', 0.5, 114], ['D6', 0.5, 116], ['E6', 1.0, 118], ['D6', 0.5, 114], ['B5', 1.0, 110],
    // Bar 18 (Am)
    ['C6', 0.5, 114], ['A5', 0.5, 110], ['E5', 0.5, 106], ['A5', 1.0, 112], ['C6', 0.5, 114], ['E6', 1.0, 118],
    // Bar 19 (F)
    ['F6', 0.5, 118], ['D6', 0.5, 114], ['C6', 0.5, 112], ['A5', 1.0, 110], ['F5', 0.5, 106], ['A5', 1.0, 110],
    // Bar 20 (C/G)
    ['G5', 0.5, 110], ['C6', 0.5, 114], ['E6', 0.5, 118], ['G6', 1.0, 120], ['E6', 0.5, 114], ['C6', 1.0, 112],
    // Bar 21 (D7)
    ['D6', 0.5, 114], ['C6', 0.5, 112], ['A5', 0.5, 110], ['F#5', 1.0, 108], ['A5', 0.5, 110], ['C6', 1.0, 114],
    // Bar 22 (G7)
    ['B5', 0.5, 114], ['D6', 0.5, 116], ['G6', 0.5, 120], ['F6', 0.5, 116], ['D6', 0.5, 114], ['B5', 0.5, 110], ['G5', 1.0, 108],
    // Bar 23 (C classic shave-and-a-haircut tag)
    ['C6', 0.5, 116, 0.72], ['G5', 0.5, 110, 0.72], ['E5', 0.5, 108, 0.72], ['C6', 2.2, 120, 0.94],
  ];

  addMelody(lead, 0, [...leadA, ...leadB, ...leadA2], 24 * 4 - 0.3);
  writeMidiFile('showroom-ragtime.mid', [lead.evs, harp.evs, bass.evs, bells.evs, drums.evs]);
}

buildPortasoundBossa();
buildTokyoFmBreeze();
buildFmFusionShowcase();
buildShowroomRagtime();
console.log('Generated 4 PortaSound keyboard demo MIDI files in public/midi/');
