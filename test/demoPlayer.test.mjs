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
    assert.equal(DEFAULT_DEMO_SONG_ID, 'portasound-bossa');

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
});
