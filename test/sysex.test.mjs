import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSysexPss480,
  buildSysexDsr2000,
  buildSysexTestBench,
  buildSysexOpll,
  parseSysexFile,
  sendSysexPss480Immediate,
  sendSysexDsr2000Immediate,
  sendSysexTestBenchImmediate,
  sendSysexOpllImmediate,
  paramsPss480,
  paramsDsr2000,
  paramsTestBench,
  paramsOpll,
} from '../src/portasound.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

describe('PSS-480 SysEx round-trip', () => {
  it('round-trips factory default values exactly', () => {
    const defaults = paramsPss480.map((p) => p.value);
    const bytes = buildSysexPss480(defaults);
    assert.equal(bytes.length, 72);
    assert.equal(bytes[0], 0xF0);
    assert.equal(bytes[71], 0xF7);

    const parsed = parseSysexFile(bytes);
    assert.equal(parsed.layoutKey, 'pss480');
    assert.equal(parsed.voices.length, 1);
    assert.deepEqual(parsed.voices[0].values, defaults);
  });

  it('round-trips min, max, and all fineDetune values (0..14)', () => {
    const mins = paramsPss480.map(() => 0);
    const maxs = paramsPss480.map((p) => p.range - 1);

    assert.deepEqual(parseSysexFile(buildSysexPss480(mins)).voices[0].values, mins);
    assert.deepEqual(parseSysexFile(buildSysexPss480(maxs)).voices[0].values, maxs);

    for (let detune = 0; detune <= 14; detune++) {
      const vals = paramsPss480.map((p) => p.value);
      vals[1] = detune; // Fine Detune (Modulator)
      vals[2] = 14 - detune; // Fine Detune (Carrier)
      const parsed = parseSysexFile(buildSysexPss480(vals));
      assert.equal(parsed.voices[0].values[1], detune);
      assert.equal(parsed.voices[0].values[2], 14 - detune);
    }
  });

  it('parses concatenated multi-voice PSS-480 .syx files', () => {
    const v1 = paramsPss480.map((p) => p.value);
    const v2 = paramsPss480.map((p, i) => (i === 0 ? 3 : (p.value + 1) % p.range));
    const combined = new Uint8Array([...buildSysexPss480(v1), ...buildSysexPss480(v2)]);

    const parsed = parseSysexFile(combined);
    assert.equal(parsed.layoutKey, 'pss480');
    assert.equal(parsed.voices.length, 2);
    assert.deepEqual(parsed.voices[0].values, v1);
    assert.deepEqual(parsed.voices[1].values, v2);
  });

  it('parses real PSS-480 example voice sysex', () => {
    const hex =
      'f0 43 76 00 00 00 00 01 00 01 01 0c 01 04 04 07 00 00 02 07 02 0f 00 0b ' +
      '01 05 00 00 00 00 01 07 00 0a 07 08 02 00 09 0f 00 0b 02 0e 00 03 00 06 ' +
      '00 00 00 00 08 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 4f f7';
    const bytes = Uint8Array.from(hex.split(/\s+/).map((h) => parseInt(h, 16)));
    const parsed = parseSysexFile(bytes);
    assert.equal(parsed.layoutKey, 'pss480');
    assert.equal(parsed.voices.length, 1);
    assert.equal(parsed.voices[0].values.length, paramsPss480.length);
    parsed.voices[0].values.forEach((v, idx) => {
      assert.ok(v >= 0 && v < paramsPss480[idx].range, `param ${idx} out of range: ${v}`);
    });
  });
});

describe('DSR-2000 & TestBench SysEx round-trip', () => {
  it('round-trips DSR-2000 defaults, mins, and maxs', () => {
    const defaults = paramsDsr2000.map((p) => p.value);
    const mins = paramsDsr2000.map(() => 0);
    const maxs = paramsDsr2000.map((p) => p.range - 1);

    for (const vals of [defaults, mins, maxs]) {
      const bytes = buildSysexDsr2000(vals);
      assert.equal(bytes.length, 177);
      const parsed = parseSysexFile(bytes);
      assert.equal(parsed.layoutKey, 'dsr2000');
      assert.equal(parsed.voices.length, 1);
      assert.deepEqual(parsed.voices[0].values, vals);
    }
  });

  it('round-trips TestBench 162 nibbles when preferredLayoutKey is testbench', () => {
    const defaults = paramsTestBench.map((p) => p.value);
    const bytes = buildSysexTestBench(defaults);
    assert.equal(bytes.length, 177);

    const parsed = parseSysexFile(bytes, 'testbench');
    assert.equal(parsed.layoutKey, 'testbench');
    assert.equal(parsed.voices.length, 1);
    assert.deepEqual(parsed.voices[0].values, defaults);
  });

  it('parses real 40-voice DSR2000_voice_dump.syx hardware bulk dump', () => {
    const dumpPath = path.join(repoRoot, 'resources', 'DSR2000_voice_dump.syx');
    const bytes = fs.readFileSync(dumpPath);
    const parsed = parseSysexFile(bytes);
    assert.equal(parsed.layoutKey, 'dsr2000');
    assert.equal(parsed.voices.length, 40);
    parsed.voices.forEach((voice, i) => {
      assert.equal(voice.voiceNum, i);
      assert.equal(voice.values.length, paramsDsr2000.length);
      voice.values.forEach((v, idx) => {
        assert.ok(v >= 0 && v < paramsDsr2000[idx].range, `voice ${i} param ${idx} out of range: ${v}`);
      });
    });
  });
});

describe('SysEx validation and null-safe MIDI sending', () => {
  it('rejects empty, unknown, truncated, and bad-checksum buffers', () => {
    assert.throws(() => parseSysexFile(new Uint8Array([])), /No valid MIDI SysEx/);
    assert.throws(() => parseSysexFile(new Uint8Array([0xF0, 0x41, 0x10, 0xF7])), /Unrecognized SysEx/);

    const validPss = buildSysexPss480(paramsPss480.map((p) => p.value));
    const badChecksum = Uint8Array.from(validPss);
    badChecksum[70] ^= 0x01;
    assert.throws(() => parseSysexFile(badChecksum), /checksum/i);

    const truncatedPss = Uint8Array.from([...validPss.slice(0, 40), 0xF7]);
    assert.throws(() => parseSysexFile(truncatedPss), /Invalid PSS-480 SysEx length/);

    const validDsr = buildSysexDsr2000(paramsDsr2000.map((p) => p.value));
    const badDsrOuter = Uint8Array.from(validDsr);
    badDsrOuter[175] ^= 0x01;
    assert.throws(() => parseSysexFile(badDsrOuter), /outer checksum/i);
  });

  it('does not throw when MIDI output is null or undefined', () => {
    assert.doesNotThrow(() => sendSysexPss480Immediate(null, paramsPss480.map((p) => p.value)));
    assert.doesNotThrow(() => sendSysexDsr2000Immediate(undefined, paramsDsr2000.map((p) => p.value)));
    assert.doesNotThrow(() => sendSysexTestBenchImmediate(null, paramsTestBench.map((p) => p.value)));
    assert.doesNotThrow(() => sendSysexOpllImmediate(null, paramsOpll.map((p) => p.value)));
  });

  it('round-trips OPLL (PSS-140 / PSS-270) patch SysEx container cleanly', () => {
    const defaults = paramsOpll.map((p) => p.value);
    const mins = paramsOpll.map(() => 0);
    const maxs = paramsOpll.map((p) => p.range - 1);

    for (const vals of [defaults, mins, maxs]) {
      const bytes = buildSysexOpll(vals);
      assert.equal(bytes.length, 4 + paramsOpll.length + 2);
      const parsed = parseSysexFile(bytes);
      assert.equal(parsed.layoutKey, 'pss270');
      assert.deepEqual(parsed.voices[0].values, vals);

      const parsed140 = parseSysexFile(bytes, 'pss140');
      assert.equal(parsed140.layoutKey, 'pss140');
      assert.deepEqual(parsed140.voices[0].values, vals);
    }

    const bad = Uint8Array.from(buildSysexOpll(defaults));
    bad[bad.length - 2] ^= 0x01;
    assert.throws(() => parseSysexFile(bad), /checksum/i);
  });
});
