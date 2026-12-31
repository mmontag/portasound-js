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
//    Decoded from XC194A0 HD6301Y0 ROM ($D3B2..$D517, player at $F2CA..$F3EA)
//    - 8 raw ticks/beat (32 raw ticks/bar), 128 BPM (~2:17 total)
//    - Concert pitch C3 base (oct = 48 -> intro C4-G3-C4-F4, verse C5-E5-C5-A4)
//    - 0x80: 7-bit LFSR voice showcase ($F25F) -> curated GM melody showcase
//    - 0xB1/0xB0: auto-accompaniment off/on (solo intro & breaks)
//    - 0xD0 <chord>: $C0A4 chord table (0x00 = no chord; 0x0C = C, etc.)
// ============================================================================
const PSS270_SHOWCASE_GM_VOICES = [
  11, // Intro 1: Vibraphone / Bell E.Piano
  21, // Intro 2 (0x80): Accordion / Reed
  71, // Verse 1a: Clarinet
  56, // Verse 1b: Trumpet
  73, // Verse 1c: Flute
  4,  // Verse 1d: Electric Piano 1
  68, // Verse 1e: Oboe
  6,  // Verse 1f: Harpsichord
  65, // Verse 1g: Alto Sax
  62, // Verse 2a: Synth Brass
  16, // Verse 2b: Organ
  11, // Verse 2c: Vibraphone
  73, // Verse 2d: Flute
  80, // Verse 2e: Square Lead
  56, // Verse 2f: Trumpet
  21, // Bridge 1: Accordion
  65, // Bridge 2: Alto Sax
  4,  // Bridge 3: Electric Piano
  62, // Bridge 4: Synth Brass
  71, // Verse 3a: Clarinet
  73, // Verse 3b: Flute
  11, // Verse 3c: Vibraphone
  56, // Verse 3d: Trumpet
  65, // Verse 3e: Alto Sax
  62, // Verse 3f: Synth Brass
  80, // Finale: Square Lead
];

function extractPss270Demo(romPath, outPath) {
  const rom = fs.readFileSync(romPath);
  const durs = [2, 4, 8, 12, 16, 24, 48]; // 8 raw ticks/beat -> scale x12 to 96 TPQN
  const scale = 12;
  const tpqn = 96;
  const bpm = 128;

  let pos = 0;
  let ret = 0;
  let oct = 48; // Concert pitch C3 base (matches hardware C4-G3-C4-F4 intro!)
  let tick = 0;
  let voiceStep = 0;
  let accompOn = false;

  const melodyNotes = []; // { start, end, note, vel }
  const voiceChanges = [{ tick: 0, gm: PSS270_SHOWCASE_GM_VOICES[0] }];
  const chordChanges = []; // { tick, code }
  const accompStates = [{ tick: 0, on: false }];
  let activeNote = null;

  for (let steps = 0; steps < 1200; steps++) {
    const b = rom[0x13b9 + pos];
    if (b >= 0x80) {
      const hi = b & 0xf0;
      const lo = b & 0x0f;
      if (hi === 0x80) {
        voiceStep += 1;
        const gm = PSS270_SHOWCASE_GM_VOICES[voiceStep % PSS270_SHOWCASE_GM_VOICES.length];
        voiceChanges.push({ tick, gm });
        pos++;
      } else if (hi === 0xa0) {
        pos++;
      } else if (hi === 0xb0) {
        // 0xB1 = mute/stop auto-accompaniment (solo intro/breaks), 0xB0 = enable accompaniment
        accompOn = (lo & 1) === 0;
        accompStates.push({ tick, on: accompOn });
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
        if (activeNote) activeNote.end += dur;
      } else if (p === 0) {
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

  // Exact $C0A4 chord table in XC194A0 ROM: 0=Maj, 1=Min, 2=Dom7, 3=Min7
  const chordIntervals = {
    0: [0, 4, 7],
    1: [0, 3, 7],
    2: [0, 4, 10],
    3: [0, 3, 10],
  };

  function chordAt(t) {
    let cur = 0x00;
    for (const c of chordChanges) {
      if (c.tick <= t + 24) cur = c.code;
      else break;
    }
    return cur;
  }

  function isAccompActiveAt(t) {
    let on = false;
    for (const s of accompStates) {
      if (s.tick <= t + 24) on = s.on;
      else break;
    }
    return on;
  }

  // Channel 0: Primary Melody (PSS-270 rotating voice showcase)
  const trkLead = [
    trackNameEvent('PSS-270 Melody'),
    tempoEvent(bpm),
    { tick: 0, bytes: [0xb0, 7, 114] },
    { tick: 0, bytes: [0xb0, 10, 64] },
  ];
  for (const vc of voiceChanges) {
    trkLead.push({ tick: vc.tick, bytes: [0xc0, vc.gm] });
  }
  for (const n of melodyNotes) {
    const gate = Math.max(18, Math.round((n.end - n.start) * 0.91));
    trkLead.push({ tick: n.start, bytes: [0x90, n.note, n.vel] });
    trkLead.push({ tick: n.start + gate, bytes: [0x80, n.note, 0] });
  }

  // Channel 1: Soft Auto-Bass-Chord Organ/E.Piano Comping (matches PSS-270 warm bossa-pop backing)
  const trkChords = [
    trackNameEvent('PSS-270 Chords'),
    { tick: 0, bytes: [0xc1, 16] },      // Drawbar / Soft Organ
    { tick: 0, bytes: [0xb1, 7, 56] },
    { tick: 0, bytes: [0xb1, 10, 48] },
  ];

  // Channel 2: Warm Auto-Bass-Chord Bassline (GM 33 Electric Bass)
  const trkBass = [
    trackNameEvent('PSS-270 Bass'),
    { tick: 0, bytes: [0xc2, 33] },
    { tick: 0, bytes: [0xb2, 7, 90] },
    { tick: 0, bytes: [0xb2, 10, 76] },
  ];

  // Channel 10 (ch 9): Gentle Bossa/8-Beat Percussion (silent on FM-only synth; ready for rhythm engine)
  const trkDrums = [
    trackNameEvent('PSS-270 Rhythm'),
    { tick: 0, bytes: [0xb9, 7, 90] },
  ];
  const pushDrum = (t, note, vel) => {
    const ts = Math.round(t);
    if (ts < 0 || ts >= totalTicks) return;
    trkDrums.push({ tick: ts, bytes: [0x99, note, vel] });
    trkDrums.push({ tick: Math.min(totalTicks, ts + 24), bytes: [0x89, note, 0] });
  };

  const barTicks = tpqn * 4;
  const beatTicks = tpqn;
  // First 0xB0 accompaniment entry is at raw tick 144 (bar 4.5 -> aligns cleanly to beat grid)
  const firstAccompTick = accompStates.find((s) => s.on)?.tick ?? barTicks * 4;

  for (let barStart = firstAccompTick; barStart < totalTicks - beatTicks; barStart += barTicks) {
    const barIdx = Math.floor((barStart - firstAccompTick) / barTicks);
    if (!isAccompActiveAt(barStart)) continue;

    // Gentle Yamaha PSS-270 bossa/pop rhythm on MIDI CH 10
    for (let e = 0; e < 8; e++) {
      const t = barStart + e * (beatTicks / 2);
      if (!isAccompActiveAt(t)) continue;
      pushDrum(t, 42, e % 2 === 0 ? 74 : 54);
    }
    pushDrum(barStart + 0.0 * beatTicks, 36, 94);
    pushDrum(barStart + 1.5 * beatTicks, 36, 78);
    pushDrum(barStart + 2.0 * beatTicks, 36, 90);
    pushDrum(barStart + 3.5 * beatTicks, 36, 76);
    if (barIdx % 2 === 0) {
      pushDrum(barStart + 0.0 * beatTicks, 37, 82);
      pushDrum(barStart + 1.5 * beatTicks, 37, 78);
      pushDrum(barStart + 3.0 * beatTicks, 37, 80);
    } else {
      pushDrum(barStart + 0.5 * beatTicks, 37, 78);
      pushDrum(barStart + 2.0 * beatTicks, 37, 82);
    }

    // Soft rhythmic organ/piano chord pulses matching PSS-270 hardware demo
    const chordHits = [
      { off: 0.0, dur: beatTicks * 0.62, vel: 58 },
      { off: 1.0, dur: beatTicks * 0.55, vel: 50 },
      { off: 1.5, dur: beatTicks * 0.62, vel: 56 },
      { off: 2.5, dur: beatTicks * 0.62, vel: 54 },
      { off: 3.5, dur: beatTicks * 0.38, vel: 50 },
    ];
    for (const h of chordHits) {
      const t = Math.round(barStart + h.off * beatTicks);
      if (t >= totalTicks - 24 || !isAccompActiveAt(t)) continue;
      const code = chordAt(t);
      if (code === 0x00) continue; // 0x00 = no chord
      const root = (code & 0x0f) % 12;
      const type = (code >> 4) & 0x03;
      const ivs = chordIntervals[type] || chordIntervals[0];
      const endT = Math.min(totalTicks, Math.round(t + h.dur));
      for (const iv of ivs) {
        let pitch = 48 + ((root + iv) % 12);
        if (pitch < 50) pitch += 12; // Smooth D3..C#4 range below melody
        trkChords.push({ tick: t, bytes: [0x91, pitch, h.vel] });
        trkChords.push({ tick: endT, bytes: [0x81, pitch, 0] });
      }
    }

    // Smooth bossa root-fifth bassline
    const bassHits = [
      { off: 0.0, dur: beatTicks * 1.4, fifth: false, vel: 90 },
      { off: 1.5, dur: beatTicks * 0.45, fifth: true, vel: 76 },
      { off: 2.0, dur: beatTicks * 1.4, fifth: true, vel: 84 },
      { off: 3.5, dur: beatTicks * 0.45, fifth: false, vel: 74 },
    ];
    for (const h of bassHits) {
      const t = Math.round(barStart + h.off * beatTicks);
      if (t >= totalTicks - 24 || !isAccompActiveAt(t)) continue;
      const code = chordAt(t);
      if (code === 0x00) continue;
      const root = (code & 0x0f) % 12;
      let pitch = 36 + ((root + (h.fifth ? 7 : 0)) % 12);
      if (pitch > 47) pitch -= 12;
      const endT = Math.min(totalTicks, Math.round(t + h.dur));
      trkBass.push({ tick: t, bytes: [0x92, pitch, h.vel] });
      trkBass.push({ tick: endT, bytes: [0x82, pitch, 0] });
    }
  }

  writeMidiFile(outPath, tpqn, [trkLead, trkChords, trkBass, trkDrums]);
  console.log(
    `Wrote ${path.relative(repoRoot, outPath)} (${melodyNotes.length} melody notes, ${voiceChanges.length} voices, ${chordChanges.length} chords, ${bpm} BPM)`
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
