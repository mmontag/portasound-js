import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  midiEventToBytes,
  parseMidiArrayBuffer,
  findLeadingSilenceMs,
  detectMultitimbral,
  detectLeadChannel,
  DemoMidiPlayer,
} from '../src/synth/DemoMidiPlayer.js';
import { DEMO_SONGS, DEFAULT_DEMO_SONG_ID } from '../src/synth/demoSongs.js';
import { mapGmToDsr2000Voice, mapGmToPss480Voice, mapGmToOpllVoice } from '../src/synth/gmVoiceMap.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

describe('DemoMidiPlayer, silence trimming & GM voice mapping', () => {
  it('preserves real velocity (param2) and filters drum channel 10 and program changes cleanly', () => {
    const noteOn = { subtype: 0x9, channel: 0, param1: 60, param2: 96 };
    assert.deepEqual(midiEventToBytes(noteOn, { singleTimbre: true }), [0x90, 60, 96]);

    const drumNote = { subtype: 0x9, channel: 9, param1: 36, param2: 120 };
    assert.equal(midiEventToBytes(drumNote, { singleTimbre: true }), null);
    assert.equal(midiEventToBytes(drumNote, { filterDrums: true, allowProgramChange: true }), null);
    assert.deepEqual(midiEventToBytes(drumNote, { singleTimbre: false }), [0x99, 36, 120]);

    const progChange = { subtype: 0xc, channel: 1, param1: 42 };
    assert.equal(midiEventToBytes(progChange, { singleTimbre: true }), null);
    assert.deepEqual(midiEventToBytes(progChange, { filterDrums: true, allowProgramChange: true }), [0xc1, 42]);
    assert.deepEqual(midiEventToBytes(progChange, { singleTimbre: false }), [0xc1, 42]);

    const bankSelect = { subtype: 0xb, channel: 0, param1: 0, param2: 1 };
    assert.equal(midiEventToBytes(bankSelect, { singleTimbre: true }), null);
    assert.equal(midiEventToBytes(bankSelect, { filterDrums: true, allowProgramChange: true }), null);

    const volumeCc = { subtype: 0xb, channel: 2, param1: 7, param2: 100 };
    assert.deepEqual(midiEventToBytes(volumeCc, { singleTimbre: true }), [0xb2, 7, 100]);

    const pitchBend = { subtype: 0xe, channel: 3, param1: 0, param2: 64 };
    assert.deepEqual(midiEventToBytes(pitchBend, { singleTimbre: true }), [0xe3, 0, 64]);
  });

  it('trims leading silence while firing pre-note Program Change and CC setup events immediately at t=0', () => {
    const events = [
      { playTime: 0, subtype: 0xc, channel: 0, param1: 66 },     // Tenor Sax PC
      { playTime: 100, subtype: 0xb, channel: 0, param1: 7, param2: 110 }, // CC7 Volume
      { playTime: 500, subtype: 0x9, channel: 9, param1: 37, param2: 90 }, // Drum count-in
      { playTime: 4000, subtype: 0x9, channel: 0, param1: 64, param2: 95 }, // First melodic note
      { playTime: 9000, subtype: 0x8, channel: 0, param1: 64, param2: 0 },
    ];

    assert.equal(findLeadingSilenceMs(events, { filterDrums: true }), 4000);
    assert.equal(findLeadingSilenceMs(events, { filterDrums: false }), 500);

    const sent = [];
    const player = new DemoMidiPlayer();
    player.setTarget({ send: (b) => sent.push(b) }, { filterDrums: true, allowProgramChange: true });
    player.events = events;

    assert.equal(player.play(), true);
    // Setup PC, CC7, AND the first melodic note (originally at 4000 ms) all fire immediately at t = 0
    assert.deepEqual(sent, [
      [0xc0, 66],
      [0xb0, 7, 110],
      [0x90, 64, 95],
    ]);
    player.stop();
  });

  it('parses all 13 curated demo MIDI files cleanly and classifies multitimbral, leadChannel, and CH 10 rhythm tracks accurately', () => {
    assert.equal(DEMO_SONGS.length, 13);
    assert.equal(DEFAULT_DEMO_SONG_ID, 'pss270-demo');

    for (const song of DEMO_SONGS) {
      const filePath = path.join(repoRoot, 'public', song.url.replace(/^\//, ''));
      const buf = fs.readFileSync(filePath);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const events = parseMidiArrayBuffer(ab);
      assert.ok(events.length > 200, `${song.id} should have >200 MIDI events`);

      const drumNotes = events.filter((e) => e.subtype === 0x9 && e.param2 > 0 && e.channel === 9);
      if (song.category === 'Keyboard Demos') {
        assert.ok(drumNotes.length > 0, `${song.id} should include MIDI CH 10 rhythm track`);
        // Verify DemoMidiPlayer drum filter drops every CH 10 event for the FM-only synth
        for (const ev of drumNotes) {
          assert.equal(
            midiEventToBytes(ev, { filterDrums: true, allowProgramChange: true }),
            null
          );
        }
      } else {
        assert.equal(drumNotes.length, 0, `${song.id} should have 0 drum notes`);
      }

      const isMulti = detectMultitimbral(events);
      assert.equal(
        isMulti,
        song.mode === 'multitimbral',
        `${song.id} expected mode=${song.mode}, detectMultitimbral=${isMulti}`
      );

      if (song.mode === 'multitimbral') {
        assert.ok(
          Number.isInteger(song.leadChannel) && song.leadChannel >= 0 && song.leadChannel < 15 && song.leadChannel !== 9,
          `${song.id} should declare a valid melodic leadChannel`
        );
        const leadNotes = events.filter(
          (e) => e.subtype === 0x9 && e.param2 > 0 && (e.channel & 0x0f) === song.leadChannel
        );
        assert.ok(leadNotes.length >= 20, `${song.id} leadChannel ${song.leadChannel} should have playable melody notes`);
        assert.equal(
          detectLeadChannel(events),
          song.leadChannel,
          `${song.id} detectLeadChannel should match curated leadChannel ${song.leadChannel}`
        );
      }
    }

    // polkadot.mid has ~3.16s leading silence that findLeadingSilenceMs detects for trimming
    const polkaBuf = fs.readFileSync(path.join(repoRoot, 'public', 'midi', 'polkadot.mid'));
    const polkaEvents = parseMidiArrayBuffer(
      polkaBuf.buffer.slice(polkaBuf.byteOffset, polkaBuf.byteOffset + polkaBuf.byteLength)
    );
    assert.ok(findLeadingSilenceMs(polkaEvents, { filterDrums: true }) > 3000);
  });

  it('aligns PSS-170/270 ROM demo voice changes and accompaniment to exact HD6301 bar boundaries', () => {
    const buf = fs.readFileSync(path.join(repoRoot, 'public', 'midi', 'pss270-demo.mid'));
    const events = parseMidiArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));

    // First mid-song Program Change on ch 0 must land cleanly between note 9 and note 10 (bar 2 beat 1 = 3.840s)
    const ch0 = events.filter((e) => e.channel === 0 && (e.subtype === 0xc || (e.subtype === 0x9 && e.param2 > 0)));
    let noteCount = 0;
    let firstMidPcNoteCount = -1;
    let firstMidPcTimeMs = -1;
    for (const ev of ch0) {
      if (ev.subtype === 0x9) {
        noteCount++;
      } else if (ev.subtype === 0xc && ev.playTime > 0 && firstMidPcNoteCount < 0) {
        firstMidPcNoteCount = noteCount;
        firstMidPcTimeMs = ev.playTime;
      }
    }
    assert.equal(firstMidPcNoteCount, 9, 'first mid-song PC should occur after note 9 and before note 10');
    assert.ok(Math.abs(firstMidPcTimeMs - 3840) < 5, `expected first PC at 3840ms, got ${firstMidPcTimeMs}ms`);

    // Auto-Chord (ch 1) and Auto-Bass (ch 2) must enter together on exact bar 4 beat 1 (7.680s)
    const firstChord = events.find((e) => e.channel === 1 && e.subtype === 0x9 && e.param2 > 0);
    const firstBass = events.find((e) => e.channel === 2 && e.subtype === 0x9 && e.param2 > 0);
    assert.ok(firstChord && Math.abs(firstChord.playTime - 7680) < 5);
    assert.ok(firstBass && Math.abs(firstBass.playTime - 7680) < 5);
  });

  it('extracts PSS-480 ROM demos with exact Style 100..121 accompaniment, voices, and zero-drift alignment', () => {
    const buf1 = fs.readFileSync(path.join(repoRoot, 'public', 'midi', 'pss480-demo-1.mid'));
    const ev1 = parseMidiArrayBuffer(buf1.buffer.slice(buf1.byteOffset, buf1.byteOffset + buf1.byteLength));
    // Demo 1 opens at t=0 with Style 112 doubled octave bass: A1 (33) on ch 7 + A2 (45) on ch 5/6
    const bassStart1 = ev1.find((e) => e.channel === 7 && e.subtype === 0x9 && e.param2 > 0);
    const upperBass1 = ev1.find((e) => e.channel === 5 && e.subtype === 0x9 && e.param2 > 0);
    assert.ok(bassStart1 && bassStart1.playTime === 0 && bassStart1.param1 === 33, 'Demo 1 low bass should start on A1 (33) at t=0');
    assert.ok(upperBass1 && upperBass1.playTime === 0 && upperBass1.param1 === 45, 'Demo 1 upper bass should double on A2 (45) at t=0');
    // Style 112 T4 Auto-Chord (ch 8, 54 Rock Guitar 2) enters on Bar 2 offbeat (~4.11s) with A3/C4/G4 (57/60/67)
    const firstChord1 = ev1.filter((e) => e.channel === 8 && e.subtype === 0x9 && e.param2 > 0).slice(0, 3);
    assert.equal(firstChord1.length, 3, 'Style 112 T4 Auto-Chord should strike 3-voice Am7 voicing');
    assert.ok(Math.abs(firstChord1[0].playTime - 4113) < 10, `expected T4 chord at ~4113ms, got ${firstChord1[0].playTime}`);
    assert.deepEqual(firstChord1.map((e) => e.param1).sort((a, b) => a - b), [57, 60, 67]);
    const drums1 = ev1.filter((e) => e.channel === 9 && e.subtype === 0x9 && e.param2 > 0);
    assert.ok(drums1.length > 1000, `expected >1000 PCM drum hits in Demo 1, got ${drums1.length}`);
    // Lead Electric Trumpet (GM 83 on ch 0) enters at bar 4 (16 beats @ 124 BPM = 7741.9 ms)
    const leadStart1 = ev1.find((e) => e.channel === 0 && e.subtype === 0x9 && e.param2 > 0);
    assert.ok(leadStart1 && Math.abs(leadStart1.playTime - 7742) < 10, `expected lead at ~7742ms, got ${leadStart1?.playTime}`);
    // Bar 64..67 (123.8s..131.6s) Style 119/120 trombone stabs stay anchored at root=C (<= A5 = MIDI 81)
    const soloStabs = ev1.filter(
      (e) => e.channel === 4 && e.subtype === 0x9 && e.param2 > 0 && e.playTime >= 123800 && e.playTime <= 131600
    );
    assert.ok(soloStabs.length >= 10, 'Style 119/120 bass solo should include trombone stabs on ch 4');
    assert.ok(Math.max(...soloStabs.map((e) => e.param1)) <= 81, 'Style 119/120 trombone stabs should not transpose up +7');

    const buf2 = fs.readFileSync(path.join(repoRoot, 'public', 'midi', 'pss480-demo-2.mid'));
    const ev2 = parseMidiArrayBuffer(buf2.buffer.slice(buf2.byteOffset, buf2.byteOffset + buf2.byteLength));
    // Demo 2 runs at 136 BPM (66.5 bars = 117.35s): Big-Band Style 106 enters at t=882ms (tick 48),
    // Alto Sax lead enters on the swing upbeat at t=1176ms (tick 64)
    const leadStart2 = ev2.find((e) => e.channel === 0 && e.subtype === 0x9 && e.param2 > 0);
    const bassStart2 = ev2.find((e) => e.channel === 7 && e.subtype === 0x9 && e.param2 > 0);
    assert.ok(bassStart2 && Math.abs(bassStart2.playTime - 882) < 15, `expected Jazz bass at ~882ms, got ${bassStart2?.playTime}`);
    assert.ok(leadStart2 && Math.abs(leadStart2.playTime - 1176) < 15, `expected Jazz lead at ~1176ms, got ${leadStart2?.playTime}`);
    // Walking bass should stay active right up to the final recap/ending (~113..117s) with zero drift
    const lastBass2 = ev2.filter((e) => e.channel === 7 && e.subtype === 0x9 && e.param2 > 0).at(-1);
    const lastLead2 = ev2.filter((e) => e.channel === 0 && e.subtype === 0x9 && e.param2 > 0).at(-1);
    assert.ok(lastBass2 && lastLead2 && Math.abs(lastBass2.playTime - lastLead2.playTime) < 3000);
  });

  it('detectLeadChannel ignores drums and bass and selects monophonic melody over chord comping', () => {
    assert.equal(detectLeadChannel([]), -1);
    const drumOnly = [
      { playTime: 0, subtype: 0x9, channel: 9, param1: 36, param2: 100 },
      { playTime: 250, subtype: 0x9, channel: 9, param1: 38, param2: 100 },
    ];
    assert.equal(detectLeadChannel(drumOnly), -1);

    // Ch 0: Bass (GM 33), Ch 1: Block-chord E.Piano (GM 4), Ch 2: Flute melody (GM 73), Ch 9: Drums
    const synthEvents = [
      { playTime: 0, subtype: 0xc, channel: 0, param1: 33 },
      { playTime: 0, subtype: 0xc, channel: 1, param1: 4 },
      { playTime: 0, subtype: 0xc, channel: 2, param1: 73 },
    ];
    for (let i = 0; i < 12; i++) {
      const t = i * 250;
      synthEvents.push({ playTime: t, subtype: 0x9, channel: 0, param1: 40 + (i % 5), param2: 96 });
      synthEvents.push({ playTime: t, subtype: 0x9, channel: 1, param1: 60, param2: 72 });
      synthEvents.push({ playTime: t, subtype: 0x9, channel: 1, param1: 64, param2: 72 });
      synthEvents.push({ playTime: t, subtype: 0x9, channel: 1, param1: 67, param2: 72 });
      synthEvents.push({ playTime: t, subtype: 0x9, channel: 2, param1: 74 + (i % 7), param2: 108 });
      synthEvents.push({ playTime: t, subtype: 0x9, channel: 9, param1: 36, param2: 100 });
    }
    assert.equal(detectLeadChannel(synthEvents), 2);
  });

  it('maps all 128 General MIDI programs to valid DSR-2000 (0..39) and PSS-480 (0..99) ROM voices', () => {
    for (let gm = 0; gm < 128; gm++) {
      const dsr = mapGmToDsr2000Voice(gm);
      assert.ok(dsr.voiceIndex >= 0 && dsr.voiceIndex < 40, `GM ${gm} -> invalid DSR voice ${dsr.voiceIndex}`);
      assert.ok(dsr.transpose >= -24 && dsr.transpose <= 24);

      const pss = mapGmToPss480Voice(gm);
      assert.ok(pss.voiceIndex >= 0 && pss.voiceIndex < 100, `GM ${gm} -> invalid PSS voice ${pss.voiceIndex}`);
      assert.ok(pss.transpose >= -24 && pss.transpose <= 24);

      const opll = mapGmToOpllVoice(gm);
      assert.ok(opll.voiceIndex >= 1 && opll.voiceIndex <= 15, `GM ${gm} -> invalid OPLL ROM voice ${opll.voiceIndex}`);
      assert.equal(opll.transpose, 0);
    }
  });

  it('dispatches notes and releases all active notes cleanly on stop()', () => {
    const sent = [];
    const lit = new Set();
    let allNotesOffCalled = false;

    const player = new DemoMidiPlayer({
      onNoteOn: (note) => lit.add(note),
      onNoteOff: (note) => lit.delete(note),
    });
    player.setTarget(
      {
        send: (bytes) => sent.push(bytes),
        allNotesOff: () => {
          allNotesOffCalled = true;
        },
      },
      { singleTimbre: true }
    );

    player.events = [
      { playTime: 0, subtype: 0x9, channel: 0, param1: 60, param2: 100 },
      { playTime: 0, subtype: 0x9, channel: 0, param1: 64, param2: 90 },
      { playTime: 5000, subtype: 0x8, channel: 0, param1: 60, param2: 0 },
    ];

    assert.equal(player.play(), true);
    assert.equal(player.isPlaying(), true);
    assert.deepEqual(sent.slice(0, 2), [
      [0x90, 60, 100],
      [0x90, 64, 90],
    ]);
    assert.ok(lit.has(60) && lit.has(64));

    assert.equal(player.stop(), true);
    assert.equal(player.isPlaying(), false);
    assert.equal(lit.size, 0);
    assert.equal(allNotesOffCalled, true);
    const noteOffs = sent.filter((b) => (b[0] & 0xf0) === 0x80).map((b) => b[1]).sort();
    assert.deepEqual(noteOffs, [60, 64]);
  });

  it('uses AudioContext lookahead scheduling when target provides getAudioTime/sendAtAudioTime', () => {
    let audioClock = 10.0;
    const scheduled = [];
    const lit = new Set();
    let cleared = false;

    const player = new DemoMidiPlayer({
      onNoteOn: (note) => lit.add(note),
      onNoteOff: (note) => lit.delete(note),
    });
    player.setTarget(
      {
        getAudioTime: () => audioClock,
        sendAtAudioTime: (bytes, atTime) => scheduled.push({ bytes, atTime }),
        clearScheduled: () => {
          cleared = true;
        },
        send: () => {},
        allNotesOff: () => {},
      },
      { filterDrums: false, allowProgramChange: true }
    );

    player.events = [
      { playTime: 0, subtype: 0x9, channel: 9, param1: 36, param2: 100 },
      { playTime: 60, subtype: 0x9, channel: 9, param1: 42, param2: 96 },
      { playTime: 500, subtype: 0x9, channel: 0, param1: 60, param2: 110 },
      { playTime: 600, subtype: 0x8, channel: 0, param1: 60, param2: 0 },
    ];

    assert.equal(player.play(), true);
    try {
      // At t=10.0 (startAudioTime=10.04, lookahead=0.12 -> horizon 80ms), events at 0ms and 60ms are pre-scheduled
      assert.equal(scheduled.length, 2);
      assert.ok(Math.abs(scheduled[0].atTime - 10.04) < 1e-6);
      assert.ok(Math.abs(scheduled[1].atTime - 10.10) < 1e-6);
      // Visual highlight waits until audioClock reaches the scheduled time
      assert.equal(lit.size, 0);

      // Advance audio clock to 10.55 (horizon 630ms) -> 500ms & 600ms events are pre-scheduled with exact timestamps
      audioClock = 10.55;
      player.tick();
      assert.equal(scheduled.length, 4);
      assert.ok(Math.abs(scheduled[2].atTime - 10.54) < 1e-6);
      assert.ok(Math.abs(scheduled[3].atTime - 10.64) < 1e-6);
      assert.ok(lit.has(36) && lit.has(42) && lit.has(60));
    } finally {
      player.stop();
    }
    assert.equal(cleared, true);
    assert.equal(lit.size, 0);
  });
});
