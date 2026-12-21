import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { midiEventToBytes, parseMidiArrayBuffer, DemoMidiPlayer } from '../src/synth/DemoMidiPlayer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

describe('DemoMidiPlayer & MIDI event translation', () => {
  it('preserves real velocity (param2) and filters drum channel 10 and program changes in single-timbre mode', () => {
    const noteOn = { subtype: 0x9, channel: 0, param1: 60, param2: 96 };
    assert.deepEqual(midiEventToBytes(noteOn, { singleTimbre: true }), [0x90, 60, 96]);

    const drumNote = { subtype: 0x9, channel: 9, param1: 36, param2: 120 };
    assert.equal(midiEventToBytes(drumNote, { singleTimbre: true }), null);
    assert.deepEqual(midiEventToBytes(drumNote, { singleTimbre: false }), [0x99, 36, 120]);

    const progChange = { subtype: 0xc, channel: 1, param1: 42 };
    assert.equal(midiEventToBytes(progChange, { singleTimbre: true }), null);
    assert.deepEqual(midiEventToBytes(progChange, { singleTimbre: false }), [0xc1, 42]);

    const bankSelect = { subtype: 0xb, channel: 0, param1: 0, param2: 1 };
    assert.equal(midiEventToBytes(bankSelect, { singleTimbre: true }), null);

    const volumeCc = { subtype: 0xb, channel: 2, param1: 7, param2: 100 };
    assert.deepEqual(midiEventToBytes(volumeCc, { singleTimbre: true }), [0xb2, 7, 100]);

    const pitchBend = { subtype: 0xe, channel: 3, param1: 0, param2: 64 };
    assert.deepEqual(midiEventToBytes(pitchBend, { singleTimbre: true }), [0xe3, 0, 64]);
  });

  it('parses public/midi/polkadot.mid cleanly with valid melodic note events', () => {
    const buf = fs.readFileSync(path.join(repoRoot, 'public', 'midi', 'polkadot.mid'));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const events = parseMidiArrayBuffer(ab);
    assert.ok(events.length > 500, `Expected >500 events in polkadot.mid, got ${events.length}`);

    const melodicNotes = events
      .map((e) => midiEventToBytes(e, { singleTimbre: true }))
      .filter((b) => b && (b[0] & 0xf0) === 0x90 && b[2] > 0);
    assert.ok(melodicNotes.length > 400);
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

    // Inject a tiny synthetic event list: immediate Note On, delayed Note Off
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

    // Stop must release both active notes and clear visual state
    assert.equal(player.stop(), true);
    assert.equal(player.isPlaying(), false);
    assert.equal(lit.size, 0);
    assert.equal(allNotesOffCalled, true);
    const noteOffs = sent.filter((b) => (b[0] & 0xf0) === 0x80).map((b) => b[1]).sort();
    assert.deepEqual(noteOffs, [60, 64]);
  });
});
