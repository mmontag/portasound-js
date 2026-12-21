import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import MIDIFile from 'midifile';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const archiveRoot = '/Users/montag/Music/Chip Archive';
const outDir = path.join(repoRoot, 'public', 'midi');

const SOURCES = [
  {
    src: path.join(archiveRoot, 'Jazz MIDI', 'CentralParkWest.mid'),
    dest: path.join(outDir, 'central-park-west.mid'),
  },
  {
    src: path.join(archiveRoot, 'Jazz MIDI', 'misty.MID'),
    dest: path.join(outDir, 'misty.mid'),
  },
  {
    src: path.join(archiveRoot, 'Jazz MIDI', 'OpFunk.mid'),
    dest: path.join(outDir, 'opus-de-funk.mid'),
  },
  {
    src: path.join(
      archiveRoot,
      'Classical MIDI',
      'Vivaldi',
      'Oboe and Bassoon Concerto in C, RV545 - II. Adagio.mid'
    ),
    dest: path.join(outDir, 'vivaldi-rv545.mid'),
  },
  {
    src: path.join(archiveRoot, 'Classical MIDI', 'Debussy', 'Arabesque No. 1 (Oguri).mid'),
    dest: path.join(outDir, 'debussy-arabesque-1.mid'),
  },
];

function encodeVlq(value) {
  let v = Math.max(0, Math.round(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function uint16BE(n) {
  return [(n >> 8) & 0xff, n & 0xff];
}

function uint32BE(n) {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function buildTrackChunk(eventsWithTicks) {
  eventsWithTicks.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const data = [];
  let prevTick = 0;

  for (const ev of eventsWithTicks) {
    const delta = Math.max(0, ev.tick - prevTick);
    prevTick = ev.tick;
    data.push(...encodeVlq(delta), ...ev.bytes);
  }
  // End-of-track meta event
  data.push(0x00, 0xff, 0x2f, 0x00);

  return [
    0x4d, 0x54, 0x72, 0x6b, // "MTrk"
    ...uint32BE(data.length),
    ...data,
  ];
}

function preprocessMidiFile(srcPath, destPath) {
  const buf = fs.readFileSync(srcPath);
  const mf = new MIDIFile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const ticksPerBeat = mf.header.getTicksPerBeat();
  const trackCount = mf.header.getTracksCount();

  // Gather absolute-tick events across all tracks, stripping drum ch 9, SysEx, and non-tempo meta spam
  const tempoEvents = [];
  const channelTracks = new Map(); // channel -> array of { tick, order, bytes, isNoteOn }
  let firstMelodicNoteTick = Infinity;

  for (let t = 0; t < trackCount; t++) {
    const evs = mf.getTrackEvents(t);
    let absTick = 0;
    for (let idx = 0; idx < evs.length; idx++) {
      const e = evs[idx];
      absTick += e.delta || 0;

      // Keep tempo (0x51) and time signature (0x58) meta events on conductor track
      if (e.type === 0xff && (e.subtype === 0x51 || e.subtype === 0x58) && e.data) {
        tempoEvents.push({
          tick: absTick,
          order: e.subtype === 0x58 ? 0 : 1,
          bytes: [0xff, e.subtype, ...encodeVlq(e.data.length), ...Array.from(e.data)],
        });
        continue;
      }

      // Keep standard MIDI channel voice events (type === 8), skip drums (channel 9)
      if (e.type !== 0x08) continue;
      const ch = e.channel & 0x0f;
      if (ch === 9) continue;

      const sub = e.subtype;
      let bytes = null;
      let order = 5;
      let isNoteOn = false;

      if (sub === 0x0c) {
        // Program Change
        bytes = [0xc0 | ch, (e.param1 || 0) & 0x7f];
        order = 2;
      } else if (sub === 0x0b) {
        // Control Change: keep musical CCs, drop Bank Select (0, 32) and GM reset noise
        const cc = (e.param1 || 0) & 0x7f;
        if (cc === 0 || cc === 32) continue;
        bytes = [0xb0 | ch, cc, (e.param2 || 0) & 0x7f];
        order = 3;
      } else if (sub === 0x0e) {
        // Pitch Bend
        bytes = [0xe0 | ch, (e.param1 || 0) & 0x7f, (e.param2 || 0) & 0x7f];
        order = 4;
      } else if (sub === 0x08) {
        // Note Off
        bytes = [0x80 | ch, (e.param1 || 0) & 0x7f, (e.param2 || 0) & 0x7f];
        order = 5;
      } else if (sub === 0x09) {
        // Note On
        const vel = (e.param2 || 0) & 0x7f;
        bytes = [0x90 | ch, (e.param1 || 0) & 0x7f, vel];
        order = vel > 0 ? 6 : 5;
        if (vel > 0) {
          isNoteOn = true;
          if (absTick < firstMelodicNoteTick) {
            firstMelodicNoteTick = absTick;
          }
        }
      }

      if (!bytes) continue;
      if (!channelTracks.has(ch)) channelTracks.set(ch, []);
      channelTracks.get(ch).push({ tick: absTick, order, bytes, isNoteOn });
    }
  }

  const trimTick = Number.isFinite(firstMelodicNoteTick) ? firstMelodicNoteTick : 0;

  // Build conductor track with trimmed tempo events (keeping latest tempo before trimTick at tick 0)
  const shiftedTempo = [];
  let lastPreTempo = null;
  for (const te of tempoEvents) {
    if (te.tick <= trimTick && te.bytes[1] === 0x51) {
      lastPreTempo = { ...te, tick: 0 };
    } else if (te.tick <= trimTick) {
      shiftedTempo.push({ ...te, tick: 0 });
    } else {
      shiftedTempo.push({ ...te, tick: te.tick - trimTick });
    }
  }
  if (lastPreTempo) shiftedTempo.unshift(lastPreTempo);

  const trackChunks = [buildTrackChunk(shiftedTempo)];

  // Build one clean track per active melodic channel (ignoring channels with zero Note Ons)
  const sortedChannels = [...channelTracks.keys()].sort((a, b) => a - b);
  for (const ch of sortedChannels) {
    const evs = channelTracks.get(ch);
    if (!evs.some((e) => e.isNoteOn)) continue;

    // Preserve pre-trim Program Change and CC setup at tick 0, shift all events by trimTick
    const shifted = [];
    for (const e of evs) {
      shifted.push({
        tick: Math.max(0, e.tick - trimTick),
        order: e.order,
        bytes: e.bytes,
      });
    }
    trackChunks.push(buildTrackChunk(shifted));
  }

  const header = [
    0x4d, 0x54, 0x68, 0x64, // "MThd"
    0x00, 0x00, 0x00, 0x06, // header len = 6
    ...uint16BE(1), // SMF Format 1
    ...uint16BE(trackChunks.length),
    ...uint16BE(ticksPerBeat),
  ];

  const outBytes = Uint8Array.from([...header, ...trackChunks.flat()]);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, outBytes);

  // Verify round-trip with midifile
  const checkMf = new MIDIFile(outBytes.buffer);
  const checkEvs = checkMf.getMidiEvents();
  const firstNote = checkEvs.find((e) => e.subtype === 9 && e.param2 > 0);
  const progs = [...new Set(checkEvs.filter((e) => e.subtype === 12).map((e) => `${e.channel}:${e.param1}`))];
  console.log(
    `${path.basename(destPath).padEnd(26)} ${(outBytes.length / 1024).toFixed(1).padStart(5)} KB  ` +
      `firstNote=${Math.round(firstNote?.playTime ?? -1)}ms  progs=[${progs.join(', ')}]`
  );
}

for (const item of SOURCES) {
  preprocessMidiFile(item.src, item.dest);
}
