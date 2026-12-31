import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  // Sort by tick, keeping meta/PC/CC before noteOff before noteOn at equal ticks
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
    const dt = Math.max(0, Math.round(ev.tick) - prevTick);
    prevTick = Math.round(ev.tick);
    data.push(...encodeVarLen(dt), ...ev.bytes);
  }
  data.push(0x00, 0xff, 0x2f, 0x00); // End of Track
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
//    Decoded from XC194A0 HD6301Y0 ROM ($D3B2..$D517, player at $F2CA..$F3EA)
// ============================================================================
function extractPss270Demo(romPath, outPath) {
  const rom = fs.readFileSync(romPath);
  const durs = [2, 4, 8, 12, 16, 24, 48]; // at 16 ticks/beat -> scale x6 to 96 TPQN
  const scale = 6;
  const tpqn = 96;

  // Decode exact melody + chord timeline from $D3B9
  let pos = 0;
  let ret = 0;
  let oct = 60; // Concert pitch C4 base (ROM $EC starts at C4)
  let tick = 0;
  const melodyNotes = []; // { start, end, note, vel }
  const chordChanges = []; // { tick, code }

  let activeNote = null;
  const rhythmEvents = []; // { tick, code } from 0xB0/0xB1 ROM rhythm opcodes

  for (let steps = 0; steps < 1000; steps++) {
    const b = rom[0x13b9 + pos];
    if (b >= 0x80) {
      const hi = b & 0xf0;
      const lo = b & 0x0f;
      if (hi === 0x80 || hi === 0xa0) {
        pos++;
      } else if (hi === 0xb0) {
        rhythmEvents.push({ tick, code: b });
        pos++;
      } else if (hi === 0xc0) {
        oct += (lo & 2) ? -24 : (lo & 1) ? 12 : -12;
        pos++;
      } else if (hi === 0xd0) {
        pos++;
        const code = rom[0x13b9 + pos];
        chordChanges.push({ tick, code });
        pos++;
      } else if (hi === 0xe0) {
        if (lo === 0) {
          ret = pos + 1;
          pos = 0x10c;
        } else {
          pos = ret;
        }
      } else if (hi === 0xf0) {
        break;
      } else {
        pos++;
      }
    } else {
      const dur = (durs[b >> 4] || 0) * scale;
      const p = b & 0x0f;
      if (p === 0x0f) {
        // Tie previous note
        if (activeNote) activeNote.end += dur;
      } else if (p === 0) {
        // Rest
        activeNote = null;
      } else {
        const midiNote = oct + p;
        activeNote = { start: tick, end: tick + dur, note: midiNote, vel: 102 };
        melodyNotes.push(activeNote);
      }
      tick += dur;
      pos++;
    }
  }
  const totalTicks = tick;

  // Chord intervals matching XC194A0 $E3D0..$E490: 0=Maj, 1=Min, 2=Dom7, 3=Min7
  const chordIntervals = {
    0: [0, 4, 7],
    1: [0, 3, 7],
    2: [0, 4, 7, 10],
    3: [0, 3, 7, 10],
  };

  function chordAt(t) {
    let cur = chordChanges[0]?.code ?? 0x00;
    for (const c of chordChanges) {
      if (c.tick <= t) cur = c.code;
      else break;
    }
    return cur;
  }

  // Channel 0: Primary Melody (GM 4 Electric Piano / Vibraphone feel)
  const trkLead = [
    trackNameEvent('PSS-270 Melody'),
    tempoEvent(120),
    { tick: 0, bytes: [0xc0, 4] },       // Electric Piano 1
    { tick: 0, bytes: [0xb0, 7, 114] },
    { tick: 0, bytes: [0xb0, 10, 64] },
  ];
  for (const n of melodyNotes) {
    const gate = Math.max(12, Math.round((n.end - n.start) * 0.92));
    trkLead.push({ tick: n.start, bytes: [0x90, n.note, n.vel] });
    trkLead.push({ tick: n.start + gate, bytes: [0x80, n.note, 0] });
  }

  // Channel 1: Auto-Bass-Chord Accompaniment Chords (GM 5 Bright E.Piano / Comping)
  const trkChords = [
    trackNameEvent('PSS-270 Chords'),
    { tick: 0, bytes: [0xc1, 5] },       // Electric Piano 2
    { tick: 0, bytes: [0xb1, 7, 74] },
    { tick: 0, bytes: [0xb1, 10, 46] },
  ];
  // Channel 2: Auto-Bass-Chord Bassline (GM 33 Electric Bass)
  const trkBass = [
    trackNameEvent('PSS-270 Bass'),
    { tick: 0, bytes: [0xc2, 33] },      // Electric Bass
    { tick: 0, bytes: [0xb2, 7, 94] },
    { tick: 0, bytes: [0xb2, 10, 78] },
  ];
  // Channel 10 (ch 9): Auto-Rhythm 8-Beat Pop Drum Track (silent on FM-only synth; ready for rhythm engine)
  const trkDrums = [
    trackNameEvent('PSS-270 Rhythm'),
    { tick: 0, bytes: [0xb9, 7, 96] },
  ];
  const pushDrum = (t, note, vel) => {
    const ts = Math.round(t);
    if (ts < 0 || ts >= totalTicks) return;
    trkDrums.push({ tick: ts, bytes: [0x99, note, vel] });
    trkDrums.push({ tick: Math.min(totalTicks, ts + 24), bytes: [0x89, note, 0] });
  };
  const fillBars = new Set(
    rhythmEvents.filter((e) => e.code === 0xb1).map((e) => Math.floor(e.tick / (tpqn * 4)))
  );

  // Classic Yamaha PSS-270 8-beat pop accompaniment pattern driven by exact ROM chord changes
  const barTicks = tpqn * 4;
  const beatTicks = tpqn;
  const firstChordTick = chordChanges[0]?.tick ?? 0;

  for (let barStart = firstChordTick; barStart < totalTicks - beatTicks; barStart += barTicks) {
    const barIdx = Math.floor(barStart / barTicks);
    const isFill = fillBars.has(barIdx);

    // 8-beat pop drum groove on MIDI CH 10 (ch 9)
    for (let e = 0; e < 8; e++) {
      pushDrum(barStart + e * (beatTicks / 2), e === 7 && isFill ? 46 : 42, e % 2 === 0 ? 84 : 64);
    }
    pushDrum(barStart + 0.0 * beatTicks, 36, 104); // Kick
    pushDrum(barStart + 1.0 * beatTicks, 38, 94);  // Snare
    pushDrum(barStart + 1.5 * beatTicks, 36, 86);  // Kick syncopation
    pushDrum(barStart + 2.5 * beatTicks, 36, 96);  // Kick
    pushDrum(barStart + 3.0 * beatTicks, 38, 98);  // Snare
    if (isFill) {
      pushDrum(barStart + 3.25 * beatTicks, 48, 88); // High Tom
      pushDrum(barStart + 3.5 * beatTicks, 45, 92);  // Mid Tom
      pushDrum(barStart + 3.75 * beatTicks, 43, 96); // Low Tom
    } else if (barIdx === 0 || fillBars.has(barIdx - 1)) {
      pushDrum(barStart, 49, 88); // Crash on section downbeat
    }

    // 4-beat bar with gentle 80s pop-ballad comping & root-fifth bass
    const chordHits = [
      { off: 0, dur: beatTicks * 1.4, vel: 72 },
      { off: beatTicks * 1.5, dur: beatTicks * 0.9, vel: 60 },
      { off: beatTicks * 2.5, dur: beatTicks * 1.2, vel: 68 },
    ];
    for (const h of chordHits) {
      const t = Math.round(barStart + h.off);
      if (t >= totalTicks - 24) continue;
      const code = chordAt(t);
      const root = (code & 0x0f) % 12;
      const type = (code >> 4) & 0x03;
      const ivs = chordIntervals[type] || chordIntervals[0];
      const endT = Math.min(totalTicks, Math.round(t + h.dur));
      for (const iv of ivs) {
        let pitch = 48 + ((root + iv) % 12);
        if (pitch < 50) pitch += 12; // Keep comping voicings smoothly in D3..C#4
        trkChords.push({ tick: t, bytes: [0x91, pitch, h.vel] });
        trkChords.push({ tick: endT, bytes: [0x81, pitch, 0] });
      }
    }

    const bassHits = [
      { off: 0, dur: beatTicks * 1.35, fifth: false, vel: 92 },
      { off: beatTicks * 1.5, dur: beatTicks * 0.45, fifth: false, vel: 76 },
      { off: beatTicks * 2.0, dur: beatTicks * 1.35, fifth: true, vel: 84 },
      { off: beatTicks * 3.5, dur: beatTicks * 0.42, fifth: false, vel: 74 },
    ];
    for (const h of bassHits) {
      const t = Math.round(barStart + h.off);
      if (t >= totalTicks - 24) continue;
      const code = chordAt(t);
      const root = (code & 0x0f) % 12;
      const pitch = 36 + ((root + (h.fifth ? 7 : 0)) % 12);
      const endT = Math.min(totalTicks, Math.round(t + h.dur));
      trkBass.push({ tick: t, bytes: [0x92, pitch, h.vel] });
      trkBass.push({ tick: endT, bytes: [0x82, pitch, 0] });
    }
  }

  writeMidiFile(outPath, tpqn, [trkLead, trkChords, trkBass, trkDrums]);
  console.log(`Wrote ${path.relative(repoRoot, outPath)} (${melodyNotes.length} melody notes, ${chordChanges.length} ROM chords, CH 10 rhythm)`);
}

// ============================================================================
// 2. Yamaha PSS-480 Built-in Demo Songs 1 & 2
//    Decoded from XE418C0-077.IC4 ROM (Song 1: 0xCCBA..0xDA6B, Song 2: 0xDB7C..0xE79A)
// ============================================================================
const PSS480_DEMO_VOICE_TO_GM = {
  3: 5,    // Electric Piano 2
  5: 4,    // Toy Piano / Electric Piano
  6: 16,   // Reed Organ / Drawbar Organ
  13: 18,  // Jazz Organ
  15: 6,   // Harpsichord 1
  16: 7,   // Harpsichord 2 / Clavi
  19: 11,  // Glass Celesta / Vibraphone
  32: 65,  // Alto Sax
  45: 22,  // Harmonica
  75: 38,  // Synth Bass / Ostinato
  82: 81,  // Synth Brass / Lead
  85: 62,  // Brass / Synth Fanfare
};

function extractPss480Song(romPath, outPath, { name, bpm, tpqn = 24, trackRanges, defaultPrograms, pans, volumes, pitchOffset, rhythmStyle = 'pop' }) {
  const rom = fs.readFileSync(romPath);
  const tracks = [];
  let maxTick = 0;
  let firstNoteTick = Infinity;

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
          const gm = PSS480_DEMO_VOICE_TO_GM[vIdx] ?? defaultPrograms[ch];
          evs.push({ tick, bytes: [0xc0 | ch, gm] });
        }
      } else if (b >= 0x80 && b <= 0xbf) {
        tick += (b & 0x3f) + 1;
      } else if (b >= 0x40 && b <= 0x7f) {
        const note = Math.min(Math.max((b & 0x3f) + pitchOffset, 24), 108);
        held.add(note);
        if (tick < firstNoteTick) firstNoteTick = tick;
        evs.push({ tick, bytes: [0x90 | ch, note, ch === 0 ? 104 : 88] });
      } else if (b < 0x40) {
        const note = Math.min(Math.max((b & 0x3f) + pitchOffset, 24), 108);
        held.delete(note);
        evs.push({ tick, bytes: [0x80 | ch, note, 0] });
      }
      // 0xE0..0xE4 single-byte expression/channel flags skipped cleanly
    }

    for (const note of held) {
      evs.push({ tick, bytes: [0x80 | ch, note, 0] });
    }
    if (tick > maxTick) maxTick = tick;
    tracks.push(evs);
  }

  // Channel 10 (ch 9): PCM Rhythm Track (matched to PSS-480 demo tempo & bar grid)
  const trkDrums = [
    trackNameEvent(`${name} Rhythm`),
    { tick: 0, bytes: [0xb9, 7, 98] },
  ];
  const pushDrum = (t, note, vel) => {
    const ts = Math.round(t);
    if (ts < 0 || ts >= maxTick) return;
    trkDrums.push({ tick: ts, bytes: [0x99, note, vel] });
    trkDrums.push({ tick: Math.min(maxTick, ts + Math.max(4, Math.round(tpqn / 4))), bytes: [0x89, note, 0] });
  };
  const barTicks = tpqn * 4;
  const startBar = Math.floor((Number.isFinite(firstNoteTick) ? firstNoteTick : 0) / barTicks) * barTicks;
  for (let barStart = startBar, barIdx = 0; barStart < maxTick - tpqn; barStart += barTicks, barIdx++) {
    const isFill = (barIdx % 8) === 7;
    if (barIdx % 8 === 0) pushDrum(barStart, 49, 92); // Crash
    if (rhythmStyle === 'synthpop') {
      // 80s Yamaha synth-pop/funk groove (kick, snare+clap, 8th/16th hi-hats, cowbell accents)
      for (let s = 0; s < 8; s++) {
        pushDrum(barStart + s * (tpqn / 2), s === 7 ? 46 : 42, s % 2 === 0 ? 86 : 66);
      }
      pushDrum(barStart + 0.0 * tpqn, 36, 108);
      pushDrum(barStart + 1.0 * tpqn, 38, 98);
      pushDrum(barStart + 1.0 * tpqn, 39, 78); // Hand Clap
      pushDrum(barStart + 1.75 * tpqn, 36, 88);
      pushDrum(barStart + 2.5 * tpqn, 36, 98);
      pushDrum(barStart + 3.0 * tpqn, 38, 102);
      pushDrum(barStart + 3.0 * tpqn, 39, 80);
      if (barIdx % 2 === 1) pushDrum(barStart + 2.5 * tpqn, 56, 72); // Cowbell
    } else {
      // 80s Yamaha pop-rock 8-beat groove
      for (let s = 0; s < 8; s++) {
        pushDrum(barStart + s * (tpqn / 2), s === 6 && isFill ? 46 : 42, s % 2 === 0 ? 84 : 64);
      }
      pushDrum(barStart + 0.0 * tpqn, 36, 106);
      pushDrum(barStart + 1.0 * tpqn, 38, 96);
      pushDrum(barStart + 2.0 * tpqn, 36, 96);
      pushDrum(barStart + 2.5 * tpqn, 36, 88);
      pushDrum(barStart + 3.0 * tpqn, 38, 100);
    }
    if (isFill) {
      pushDrum(barStart + 3.25 * tpqn, 48, 90);
      pushDrum(barStart + 3.5 * tpqn, 45, 94);
      pushDrum(barStart + 3.75 * tpqn, 43, 98);
    }
  }
  tracks.push(trkDrums);

  writeMidiFile(outPath, tpqn, tracks);
  console.log(`Wrote ${path.relative(repoRoot, outPath)} (${tracks.length} tracks incl. CH 10 rhythm, ${bpm} BPM)`);
}

const pss170Rom = path.join(repoRoot, 'resources', 'pss170', 'xc194a0_31y0b61p.ic1');
const pss480Rom = path.join(repoRoot, 'resources', 'pss480', 'xe418c0-077.ic4');

if (fs.existsSync(pss170Rom)) {
  extractPss270Demo(pss170Rom, path.join(repoRoot, 'public', 'midi', 'pss270-demo.mid'));
}
if (fs.existsSync(pss480Rom)) {
  extractPss480Song(pss480Rom, path.join(repoRoot, 'public', 'midi', 'pss480-demo-1.mid'), {
    name: 'PSS-480 Demo 1',
    bpm: 110,
    tpqn: 32,
    trackRanges: [
      [0xccba, 0xd0f5],
      [0xd0f6, 0xd4af],
      [0xd4b0, 0xd795],
      [0xd796, 0xda6b],
    ],
    defaultPrograms: [62, 5, 6, 33],
    pans: [64, 48, 80, 64],
    volumes: [112, 86, 82, 88],
    pitchOffset: 24,
    rhythmStyle: 'pop',
  });

  extractPss480Song(pss480Rom, path.join(repoRoot, 'public', 'midi', 'pss480-demo-2.mid'), {
    name: 'PSS-480 Demo 2',
    bpm: 112,
    tpqn: 48,
    trackRanges: [
      [0xdb7c, 0xdef7],
      [0xdef8, 0xe290],
      [0xe291, 0xe562],
      [0xe563, 0xe79a],
    ],
    defaultPrograms: [81, 4, 18, 38],
    pans: [64, 44, 84, 64],
    volumes: [112, 88, 82, 96],
    pitchOffset: 24,
    rhythmStyle: 'synthpop',
  });
}
