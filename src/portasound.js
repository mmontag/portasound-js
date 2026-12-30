import { debounce } from 'lodash-es';

const paramsPss480 = [
  {
    name: 'Bank Number',
    shortName: 'Bank',
    range: 5,
    sysexByte: 0,
    sysexBit: 0,
    value: 0,
  },
  {
    name: 'Fine Detune (Modulator)',
    shortName: 'Detune',
    range: 15,
    sysexByte: 1,
    sysexBit: 4,
    value: 7,
    valueFn: fineDetuneFn,
    parseValueFn: parseFineDetuneFn,
  },
  {
    name: 'Fine Detune (Carrier)',
    shortName: 'Detune',
    range: 15,
    sysexByte: 2,
    sysexBit: 4,
    value: 7,
    valueFn: fineDetuneFn,
    parseValueFn: parseFineDetuneFn,
  },
  {
    name: 'Multiplier (Modulator)',
    shortName: 'Freq',
    range: 16,
    sysexByte: 1,
    sysexBit: 0,
    value: 3,
  },
  {
    name: 'Multiplier (Carrier)',
    shortName: 'Freq',
    range: 16,
    sysexByte: 2,
    sysexBit: 0,
    value: 1,
  },
  {
    name: 'Total Level (Modulator)',
    shortName: 'Level',
    range: 100,
    sysexByte: 3,
    sysexBit: 0,
    value: 58,
    valueFn: levelFn,
    parseValueFn: levelFn,
  },
  {
    name: 'Total Level (Carrier)',
    shortName: 'Level',
    range: 100,
    sysexByte: 4,
    sysexBit: 0,
    value: 88,
    valueFn: levelFn,
    parseValueFn: levelFn,
  },
  { // TODO: map to linear scaling; 0 is middle value
    name: 'Level Key Scaling (Hi) (Modulator)',
    shortName: 'Level (Hi)',
    range: 16,
    sysexByte: 5,
    sysexBit: 4,
    value: 0,
  },
  {
    name: 'Level Key Scaling (Lo) (Modulator)',
    shortName: 'Level (Lo)',
    range: 16,
    sysexByte: 5,
    sysexBit: 0,
    value: 0,
  },
  {
    name: 'Level Key Scaling (Hi) (Carrier)',
    shortName: 'Level (Hi)',
    range: 16,
    sysexByte: 6,
    sysexBit: 4,
    value: 0,
  },
  {
    name: 'Level Key Scaling (Lo) (Carrier)',
    shortName: 'Level (Lo)',
    range: 16,
    sysexByte: 6,
    sysexBit: 0,
    value: 0,
  },
  {
    name: 'Rate Key Scaling (Modulator)',
    shortName: 'Rate',
    range: 4,
    sysexByte: 7,
    sysexBit: 6,
    value: 0,
  },
  {
    name: 'Rate Key Scaling (Carrier)',
    shortName: 'Rate',
    range: 4,
    sysexByte: 8,
    sysexBit: 6,
    value: 0,
  },
  {
    name: 'Attack Rate (Modulator)',
    shortName: 'Attack',
    range: 64,
    sysexByte: 7,
    sysexBit: 0,
    value: 5,
    valueFn: invert64Fn,
    parseValueFn: invert64Fn,
  },
  {
    name: 'Attack Rate (Carrier)',
    shortName: 'Attack',
    range: 64,
    sysexByte: 8,
    sysexBit: 0,
    value: 5,
    valueFn: invert64Fn,
    parseValueFn: invert64Fn,
  },
  {
    name: 'Amplitude Modulation Enable (Modulator)',
    shortName: 'Amp. Mod. Enable',
    range: 2,
    sysexByte: 9,
    sysexBit: 7,
    value: 0,
  },
  {
    name: 'Amplitude Modulation Enable (Carrier)',
    shortName: 'Amp. Mod. Enable',
    range: 2,
    sysexByte: 10,
    sysexBit: 7,
    value: 0,
  },
  {
    name: 'Coarse Detune Enable (Modulator)',
    shortName: 'Coarse Det. Enable',
    range: 2,
    sysexByte: 9,
    sysexBit: 6,
    value: 0,
  },
  {
    name: 'Coarse Detune Enable (Carrier)',
    shortName: 'Coarse Det. Enable',
    range: 2,
    sysexByte: 10,
    sysexBit: 6,
    value: 0,
  },
  {
    name: 'Decay 1 Rate (Modulator)',
    shortName: 'Decay 1',
    range: 64,
    sysexByte: 9,
    sysexBit: 0,
    value: 40,
    valueFn: invert64Fn,
    parseValueFn: invert64Fn,
  },
  {
    name: 'Decay 1 Rate (Carrier)',
    shortName: 'Decay 1',
    range: 64,
    sysexByte: 10,
    sysexBit: 0,
    value: 48,
    valueFn: invert64Fn,
    parseValueFn: invert64Fn,
  },
  {
    name: 'Sine Table Form (Modulator)',
    shortName: 'Waveform',
    range: 4,
    sysexByte: 11,
    sysexBit: 6,
    value: 0,
  },
  {
    name: 'Sine Table Form (Carrier)',
    shortName: 'Waveform',
    range: 4,
    sysexByte: 12,
    sysexBit: 6,
    value: 0,
  },
  {
    name: 'Decay 2 Rate (Modulator)',
    shortName: 'Decay 2',
    range: 64,
    sysexByte: 11,
    sysexBit: 0,
    value: 59,
    valueFn: invert64Fn,
    parseValueFn: invert64Fn,
  },
  {
    name: 'Decay 2 Rate (Carrier)',
    shortName: 'Decay 2',
    range: 64,
    sysexByte: 12,
    sysexBit: 0,
    value: 59,
    valueFn: invert64Fn,
    parseValueFn: invert64Fn,
  },

  {
    name: 'Decay 1 Level (Modulator)',
    shortName: 'Sustain',
    range: 16,
    sysexByte: 13,
    sysexBit: 4,
    value: 3,
    valueFn: invert16Fn,
    parseValueFn: invert16Fn,
  },
  {
    name: 'Decay 1 Level (Carrier)',
    shortName: 'Sustain',
    range: 16,
    sysexByte: 14,
    sysexBit: 4,
    value: 3,
    valueFn: invert16Fn,
    parseValueFn: invert16Fn,
  },

  {
    name: 'Release Rate (Modulator)',
    shortName: 'Release',
    range: 16,
    sysexByte: 13,
    sysexBit: 0,
    value: 5,
    valueFn: invert16Fn,
    parseValueFn: invert16Fn,
  },
  {
    name: 'Release Rate (Carrier)',
    shortName: 'Release',
    range: 16,
    sysexByte: 14,
    sysexBit: 0,
    value: 5,
    valueFn: invert16Fn,
    parseValueFn: invert16Fn,
  },
  {
    name: 'Feedback',
    shortName: 'Feedback',
    range: 8,
    sysexByte: 15,
    sysexBit: 3,
    value: 0,
  },
  {
    name: 'Pitch Modulation Sensitivity (Vibrato)',
    shortName: 'Pitch Depth',
    range: 8,
    sysexByte: 16,
    sysexBit: 4,
    value: 4,
  },
  {
    name: 'Amplitude Modulation Sensitivity (Tremolo)',
    shortName: 'Level Depth',
    range: 4,
    sysexByte: 16,
    sysexBit: 0,
    value: 2,
  },
  {
    name: 'Sustain Release Rate (Modulator)',
    shortName: 'Sustain Release',
    range: 16,
    sysexByte: 20,
    sysexBit: 0,
    value: 9,
    valueFn: invert16Fn,
    parseValueFn: invert16Fn,
  },
  {
    name: 'Sustain Release Rate (Carrier)',
    shortName: 'Sustain Release',
    range: 16,
    sysexByte: 21,
    sysexBit: 0,
    value: 9,
    valueFn: invert16Fn,
    parseValueFn: invert16Fn,
  },
  {
    name: 'Vibrato Delay Time',
    shortName: 'Delay',
    range: 128,
    sysexByte: 22,
    sysexBit: 0,
    value: 63,
  },
  {
    name: 'Vibrato Enable',
    shortName: 'Vibrato',
    range: 2,
    sysexByte: 24,
    sysexBit: 7,
    value: 1,
  },
  {
    name: 'Sustain Enable',
    shortName: 'Sustain',
    range: 2,
    sysexByte: 24,
    sysexBit: 6,
    value: 0,
  },
].map((p, i) => { p.idx = i; return p });

const paramsDsr2000 =[];

// Global params
paramsDsr2000.push(
  {
    name: 'Algorithm',
    shortName: 'Algorithm',
    range: 8,
    sysexByte: 0,
    sysexBit: 0,
    value: 7,
  },
  {
    name: 'Feedback',
    shortName: 'Feedback',
    range: 8,
    sysexByte: 0,
    sysexBit: 3,
    value: 5,
  },
  {
    name: 'Touch Sensitivity',
    shortName: 'Touch Sens',
    range: 8,
    sysexByte: 79,
    sysexBit: 0,
    value: 0,
  },
  {
    name: 'Mono/Poly',
    shortName: 'Mono',
    range: 2,
    sysexByte: 77,
    sysexBit: 4,
    value: 0,
  },
  {
    name: 'Chorus',
    shortName: 'Chorus',
    range: 2,
    sysexByte: 77,
    sysexBit: 0,
    value: 0,
  },
  {
    name: 'LFO Key Sync',
    shortName: 'Key Sync',
    range: 2,
    sysexByte: 0,
    sysexBit: 6,
    value: 0,
  },
  {
    name: 'LFO Waveform',
    shortName: 'Wave',
    range: 4,
    sysexByte: 43,
    sysexBit: 0,
    value: 2,
  },
  {
    name: 'LFO Frequency',
    shortName: 'Freq',
    range: 256,
    sysexByte: 39,
    sysexBit: 0,
    value: 192,
  },
  {
    name: 'LFO Delay 2',
    shortName: 'Delay',
    range: 128,
    sysexByte: 41,
    sysexBit: 0,
    value: 10,
  },
  {
    name: 'LFO Delay',
    shortName: 'Ramp',
    range: 128,
    sysexByte: 42,
    sysexBit: 0,
    value: 10,
  },
  {
    name: 'Pitch Modulation Depth',
    shortName: 'Pitch Depth',
    range: 128,
    sysexByte: 37,
    sysexBit: 0,
    value: 0,
  },
  {
    name: 'Amplitude Modulation Depth',
    shortName: 'Amp Depth',
    range: 128,
    sysexByte: 38,
    sysexBit: 0,
    value: 0,
  },
  {
    name: 'Pitch Modulation Sensitivity',
    shortName: 'Pitch Sens',
    range: 8,
    sysexByte: 40,
    sysexBit: 4,
    value: 0,
  },
  {
    name: 'Amplitude Modulation Sensitivity',
    shortName: 'Amp Sens',
    range: 4,
    sysexByte: 40,
    sysexBit: 0,
    value: 0,
  },
);

// Per-operator params
for (let i = 0; i < 4; i++) {
  paramsDsr2000.push(
    {
      name: 'Total Level',
      shortName: 'Level',
      range: 64,
      sysexByte: 5 + i,
      sysexBit: 0,
      value: i === 0 ? 48 : 0,
      valueFn: invert64Fn,
      parseValueFn: invert64Fn,
    },
    {
      name: 'Frequency Multiplier',
      shortName: 'Freq',
      range: 16,
      sysexByte: 1 + i,
      sysexBit: 0,
      value: 1,
    },
    {
      name: 'Wave Select',
      shortName: 'Wave',
      range: 8,
      sysexByte: 33 + i,
      sysexBit: 4,
      value: 0,
      valueFn: v => v | 0b1000, // Wave Select Enable bit
      parseValueFn: v => v & 0b0111,
    },
    {
      name: 'Fixed Range',
      shortName: 'Fixed Octave',
      range: 8,
      sysexByte: 1 + i,
      sysexBit: 4,
      value: 0,
    },
    {
      name: 'Detune 1',
      shortName: 'Detune 1',
      range: 8,
      sysexByte: 29 + i,
      sysexBit: 4,
      value: 0,
    },
    // {
    //   name: 'Detune 2',
    //   shortName: 'Detune 2',
    //   range: 8,
    //   sysexByte: 17 + i,
    //   sysexBit: 5,
    //   value: 0,
    // },
    {
      name: 'Amp Mod Enable',
      shortName: 'Amp Mod Enable',
      range: 2,
      sysexByte: 13 + i,
      sysexBit: 7,
      value: 0,
    },
    {
      name: 'Unknown',
      shortName: 'Unknown',
      range: 2,
      sysexByte: 1 + i,
      sysexBit: 7,
      value: 0,
    },
    {
      name: 'Fixed Frequency',
      shortName: 'Fixed Frequency',
      range: 2,
      sysexByte: 9 + i,
      sysexBit: 5,
      value: 0,
    },
    {
      name: 'Attack Rate',
      shortName: 'Attack',
      range: 32,
      sysexByte: 9 + i,
      sysexBit: 0,
      value: 2,
      valueFn: invert32Fn,
      parseValueFn: invert32Fn,
    },
    {
      name: 'Decay 1 Rate',
      shortName: 'Decay 1',
      range: 32,
      sysexByte: 13 + i,
      sysexBit: 0,
      value: 28,
      valueFn: invert32Fn,
      parseValueFn: invert32Fn,
    },
    {
      name: 'Decay 1 Level',
      shortName: 'Sustain',
      range: 16,
      sysexByte: 21 + i,
      sysexBit: 4,
      value: 11,
      valueFn: invert16Fn,
      parseValueFn: invert16Fn,
    },
    {
      name: 'Decay 2 Rate',
      shortName: 'Decay 2',
      range: 32,
      sysexByte: 17 + i,
      sysexBit: 0,
      value: 31,
      valueFn: invert32Fn,
      parseValueFn: invert32Fn,
    },
    {
      name: 'Release Rate',
      shortName: 'Release',
      range: 16,
      sysexByte: 21 + i,
      sysexBit: 0,
      value: 3,
      valueFn: invert16Fn,
      parseValueFn: invert16Fn,
    },
    {
      name: 'Key Velocity Sensitivity',
      shortName: 'Touch Sens',
      range: 8,
      sysexByte: 29 + i,
      sysexBit: 0,
      value: 2,
    },
    {
      name: 'Level Key Scaling (Low)',
      shortName: 'Level (Low)',
      range: 16,
      sysexByte: 25 + i,
      sysexBit: 0,
      value: 0,
    },
    {
      name: 'Level Key Scaling (High)',
      shortName: 'Level (High)',
      range: 16,
      sysexByte: 25 + i,
      sysexBit: 4,
      value: 0,
    },
    {
      name: 'Rate Key Scaling',
      shortName: 'Rate',
      range: 4,
      sysexByte: 9 + i,
      sysexBit: 6,
      value: 0,
    },
  );
}
paramsDsr2000.forEach((p, i) => p.idx = i);

// Test Bench setup
const paramsTestBench = [];
let nibs;
// 02
nibs = hexToBytes('01080409000100030001010c020b03020004090f010b050f090f000f0009000908090009000000040006040f0f0203020107000601000200030000070000000200030e00090008000800000f010e0c08000000000000000200000000000000000000030d04060004010a0300020100000603000000000000000502070005000507070406000502070005000508090006060903000202060e 0002 00 00 0000 0007 0000');

// 01
// nibs = hexToBytes('030b0700040003010200010f0108020600000501000f040f0501000f0006000c080600000000000900000605020202020f08000600020201020000040003000400040901080008000b00000f010e0c08000002070001000200000000000000000000030800070000000f0207030205020500000002040003000500050005000508070e07000507070e0704070a0704060005030002010b04 0002 00 01 0000 0007 0000');
for (let i = 0; i < 162; i++) {
  paramsTestBench.push({
    idx: i,
    name: 'Param ' + i,
    shortName: ((i%2)?'':((i/2)|0)),
    range: 16,
    sysexByte: (i/2)|0,
    sysexBit: ((i+1)%2) * 4,
    value: nibs[i],
  });
}



function clamp(val, min, max) {
  return Math.min(Math.max(val, min), max);
}

function fineDetuneFn(val) {
  return ((val - 7 < 0) ? 0b1000 : 0) | Math.abs(val - 7);
}

function parseFineDetuneFn(raw) {
  const sign = (raw & 0b1000) ? -1 : 1;
  const mag = raw & 0b0111;
  return clamp(7 + sign * mag, 0, 14);
}

function levelFn(val) {
  return 99 - val;
}

function invert16Fn(val) {
  return 15 - val;
}

function invert32Fn(val) {
  return 31 - val;
}

function invert64Fn(val) {
  return 63 - val;
}

function hexToBytes(text) {
  const bytes = [];
  let hex = text.toLowerCase().replace(/[^abcdef0123456789]/gi, '');
  if (hex.length % 2 !== 0) throw new Error('Hex char length must be multiple of 2.');
  for (let i = 0; i < hex.length; i += 2) {
    bytes.push(parseInt(hex.substr(i, 2), 16));
  }
  return bytes;
}

function buildSysexDsr2000(values, params = paramsDsr2000, voiceNum = 0x01) {
  const header = [
    // Yamaha DSR-2000 voice bulk dump sysex header
    0xF0, 0x43, 0x73, 0x0d, 0x06, 0x50, 0x00, 0x00
  ];
  const length = [ 0x0a, 0x05 ];

  const data = new Array(81).fill(0);
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    const value = param.valueFn ? param.valueFn(values[i]) : values[i];
    data[param.sysexByte] |= (value << param.sysexBit);
  }
  if (params === paramsDsr2000) {
    data[51] = 16; // Total Level attenuation
  }

  const splitData = data.map(splitByte).flat();
  const innerChecksum = splitByte(checksum(data));
  const outerChecksum = yamahaChecksum([voiceNum, ...splitData, ...innerChecksum]);
  const bytes = [...header, ...length, voiceNum, ...splitData, ...innerChecksum, outerChecksum, 0xf7];
  return bytes;
}

function buildSysexTestBench(values, voiceNum = 0x01) {
  return buildSysexDsr2000(values, paramsTestBench, voiceNum);
}

function splitByte(byte) {
  if (byte < 0) byte += 256;
  return [(byte >> 4) & 0x0f, byte & 0x0f];
}

function yamahaChecksum(bytes) {
  // http://www.muzines.co.uk/articles/everything-you-ever-wanted-to-know-about-system-exclusive/5722
  // checksum = ((NOT(sum AND 255)) AND 127)+1
  let checksum = 0;
  for (let i = 0; i < bytes.length; i++) {
    checksum += bytes[i] || 0;
  }
  checksum = (~(checksum & 0xFF) + 1) & 0x7F;
  return checksum;
}

function checksum(bytes) {
  let checksum = 0;
  for (let i = 0; i < bytes.length; i++) {
    checksum += bytes[i] || 0;
  }
  // checksum = (~(checksum & 0xFF) + 1) & 0x7F;
  checksum = ~(checksum & 0xFF);
  return checksum;
}

function buildSysexPss480(values) {
  const params = paramsPss480;
  const bytes = [
    // Yamaha sysex header
    0xF0, 0x43, 0x76, 0x00,
  ];

  let data = [
    // Data contents: 33 bytes
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x00,
  ];

  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    const value = param.valueFn ? param.valueFn(values[i]) : values[i];
    data[param.sysexByte] |= (value << param.sysexBit);
  }

  // Split bytes
  for (let i = 0; i < 33; i++) {
    const byte = data[i] || 0;
    const nibble1 = (byte >> 4) & 0x0F;
    const nibble2 = (byte >> 0) & 0x0F;
    bytes.push(nibble1, nibble2);
  }

  // Checksum on split bytes
  // http://www.muzines.co.uk/articles/everything-you-ever-wanted-to-know-about-system-exclusive/5722
  // checksum = ((NOT(sum AND 255)) AND 127)+1
  let checksum = 0;
  for (let i = 4; i < 70; i++) {
    checksum += bytes[i] || 0;
  }
  checksum = (~(checksum & 0xFF) + 1) & 0x7F;
  bytes.push(checksum);

  // End sysex
  bytes.push(0xF7);

  return bytes;
}

function bytesToHex(bytes) {
  if (!Array.isArray(bytes)) bytes = [bytes];
  for (var hex = [], i = 0; i < bytes.length; i++) {
    var current = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    hex.push((current >>> 4).toString(16));
    hex.push((current & 0xF).toString(16));
  }
  return hex.join('');
}

function bytesToString(data) {
  return ('[' + data.map(n => ('0' + n.toString(16)).slice(-2)).join(' ') + ']').toUpperCase();
}

function joinNibbles(nibbles) {
  if (nibbles.length % 2 !== 0) {
    throw new Error('SysEx nibble payload must have an even number of bytes.');
  }
  const data = new Array(nibbles.length / 2);
  for (let i = 0; i < data.length; i++) {
    const hi = nibbles[i * 2];
    const lo = nibbles[i * 2 + 1];
    if (hi > 0x0F || lo > 0x0F) {
      throw new Error('SysEx nibble payload contains a byte outside 0x00–0x0F.');
    }
    data[i] = (hi << 4) | lo;
  }
  return data;
}

function unpackParams(dataBytes, params) {
  return params.map((param) => {
    const bits = Math.ceil(Math.log2(param.range));
    const mask = (1 << bits) - 1;
    const raw = ((dataBytes[param.sysexByte] || 0) >> param.sysexBit) & mask;
    const decoded = param.parseValueFn ? param.parseValueFn(raw) : raw;
    return clamp(decoded, 0, param.range - 1);
  });
}

function extractSysexMessages(bytes) {
  const messages = [];
  let start = -1;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0xF0) {
      start = i;
    } else if (bytes[i] === 0xF7 && start !== -1) {
      messages.push(bytes.subarray(start, i + 1));
      start = -1;
    }
  }
  return messages;
}

function parsePss480Message(msg) {
  if (msg.length !== 72) {
    throw new Error(`Invalid PSS-480 SysEx length: expected 72 bytes, got ${msg.length}.`);
  }
  const expectedChecksum = yamahaChecksum(msg.subarray(4, 70));
  if (msg[70] !== expectedChecksum) {
    throw new Error(
      `Invalid PSS-480 SysEx checksum: expected 0x${expectedChecksum.toString(16)}, got 0x${msg[70].toString(16)}.`
    );
  }
  const data = joinNibbles(msg.subarray(4, 70));
  const values = unpackParams(data, paramsPss480);
  return { voiceNum: values[0], values };
}

function parseDsr2000Message(msg, targetParams) {
  const voices = [];
  let offset = 5;
  const end = msg.length - 1; // exclude trailing 0xF7

  while (offset < end) {
    if (offset + 5 > end) {
      throw new Error('Truncated DSR-2000 SysEx block header.');
    }
    const blockType = msg[offset];
    if (msg[offset + 1] !== 0x00 || msg[offset + 2] !== 0x00) {
      throw new Error(`Unexpected DSR-2000 SysEx block marker at offset ${offset}.`);
    }
    const count = ((msg[offset + 3] & 0x0F) << 4) + (msg[offset + 4] & 0x0F);
    const blockEnd = offset + 5 + count + 1;
    if (blockEnd > end) {
      throw new Error(`Truncated DSR-2000 SysEx block at offset ${offset}.`);
    }

    if (blockType === 0x50) {
      if (count !== 165) {
        throw new Error(`Unexpected DSR-2000 voice byte count: expected 165, got ${count}.`);
      }
      const payload = msg.subarray(offset + 5, offset + 5 + 165);
      const outerChecksum = msg[offset + 5 + 165];
      const expectedOuter = yamahaChecksum(payload);
      if (outerChecksum !== expectedOuter) {
        throw new Error(
          `Invalid DSR-2000 outer checksum on voice ${payload[0]}: expected 0x${expectedOuter.toString(16)}, got 0x${outerChecksum.toString(16)}.`
        );
      }
      const voiceNum = payload[0];
      const data = joinNibbles(payload.subarray(1, 163));
      const [innerChecksumByte] = joinNibbles(payload.subarray(163, 165));
      const expectedInner = checksum(data) & 0xFF;
      if (innerChecksumByte !== expectedInner) {
        throw new Error(
          `Invalid DSR-2000 inner checksum on voice ${voiceNum}: expected 0x${expectedInner.toString(16)}, got 0x${innerChecksumByte.toString(16)}.`
        );
      }
      voices.push({ voiceNum, values: unpackParams(data, targetParams) });
    } else if (blockType !== 0x51) {
      throw new Error(`Unknown DSR-2000 SysEx block type 0x${blockType.toString(16)} at offset ${offset}.`);
    }

    offset = blockEnd;
  }

  return voices;
}

function buildSysexOpll(values) {
  // Compact non-hardware SysEx container for saving/sharing custom OPLL patches:
  // F0 43 76 7F <33 7-bit param values> <checksum> F7
  const payload = paramsOpll.map((p, i) => {
    const v = Number.isFinite(Number(values[i])) ? Math.round(Number(values[i])) : p.value;
    return Math.min(Math.max(v, 0), p.range - 1) & 0x7f;
  });
  return [0xf0, 0x43, 0x76, 0x7f, ...payload, checksum(payload) & 0x7f, 0xf7];
}

function parseOpllMessage(msg) {
  const expectedLen = 4 + paramsOpll.length + 2;
  if (msg.length !== expectedLen) {
    throw new Error(`Invalid OPLL SysEx length: expected ${expectedLen} bytes, got ${msg.length}.`);
  }
  const payload = msg.subarray(4, 4 + paramsOpll.length);
  const receivedChecksum = msg[4 + paramsOpll.length];
  const expectedChecksum = checksum(payload) & 0x7f;
  if (receivedChecksum !== expectedChecksum) {
    throw new Error(
      `Invalid OPLL SysEx checksum: expected 0x${expectedChecksum.toString(16)}, got 0x${receivedChecksum.toString(16)}.`
    );
  }
  const values = paramsOpll.map((p, i) => Math.min(Math.max(payload[i], 0), p.range - 1));
  return { voiceNum: 0, values };
}

function parseSysexFile(input, preferredLayoutKey = null) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const messages = extractSysexMessages(bytes);
  if (messages.length === 0) {
    throw new Error('No valid MIDI SysEx messages (F0 ... F7) found in file.');
  }

  const first = messages[0];
  const isPss480 = first.length >= 4 &&
    first[1] === 0x43 && first[2] === 0x76 && first[3] === 0x00;
  const isOpll = first.length >= 4 &&
    first[1] === 0x43 && first[2] === 0x76 && first[3] === 0x7f;
  const isDsr2000 = first.length >= 5 &&
    first[1] === 0x43 && first[2] === 0x73 && first[3] === 0x0D && first[4] === 0x06;

  if (isOpll) {
    const targetLayoutKey = preferredLayoutKey === 'pss140' ? 'pss140' : 'pss270';
    const voices = [];
    for (const msg of messages) {
      if (msg.length >= 4 && msg[1] === 0x43 && msg[2] === 0x76 && msg[3] === 0x7f) {
        voices.push(parseOpllMessage(msg));
      }
    }
    if (voices.length === 0) {
      throw new Error('No valid OPLL voices found in SysEx file.');
    }
    return { layoutKey: targetLayoutKey, voices };
  }

  if (isPss480) {
    const voices = [];
    for (const msg of messages) {
      if (msg.length >= 4 && msg[1] === 0x43 && msg[2] === 0x76 && msg[3] === 0x00) {
        voices.push(parsePss480Message(msg));
      }
    }
    if (voices.length === 0) {
      throw new Error('No valid PSS-480 voices found in SysEx file.');
    }
    return { layoutKey: 'pss480', voices };
  }

  if (isDsr2000) {
    const targetLayoutKey = preferredLayoutKey === 'testbench' ? 'testbench' : 'dsr2000';
    const targetParams = targetLayoutKey === 'testbench' ? paramsTestBench : paramsDsr2000;
    const voices = [];
    for (const msg of messages) {
      if (msg.length >= 5 && msg[1] === 0x43 && msg[2] === 0x73 && msg[3] === 0x0D && msg[4] === 0x06) {
        voices.push(...parseDsr2000Message(msg, targetParams));
      }
    }
    if (voices.length === 0) {
      throw new Error('No valid DSR-2000 voices found in SysEx file.');
    }
    return { layoutKey: targetLayoutKey, voices };
  }

  throw new Error('Unrecognized SysEx format. Expected Yamaha PSS-480/580/680/780 or DSR-1000/2000 voice data.');
}

function sendSysexPss480Raw(midiOutput, values) {
  if (!midiOutput) return;
  // TODO: move bank num out of preset/params
  const bankNum = parseInt(values[0], 10) || 0;
  const bytes = buildSysexPss480(values);
  console.log('Sending...', bytesToString(bytes));
  midiOutput.send(bytes);
  // Program Change to force refresh (0 to 4)
  midiOutput.send([0xC0, bankNum]);
}
const sendSysexPss480 = debounce(sendSysexPss480Raw, 500, { leading: false, trailing: true });
function sendSysexPss480Immediate(midiOutput, values) {
  sendSysexPss480.cancel();
  sendSysexPss480Raw(midiOutput, values);
}

function sendSysexDsr2000Raw(midiOutput, values) {
  if (!midiOutput) return;
  const bytes = buildSysexDsr2000(values);
  console.log('Sending...', bytesToString(bytes));
  midiOutput.send(bytes);

  // TODO: fix hardcoded dsr 2000 voice number
  midiOutput.send([0xC0, 0x01]);
}
const sendSysexDsr2000 = debounce(sendSysexDsr2000Raw, 500, { leading: false, trailing: true });
function sendSysexDsr2000Immediate(midiOutput, values) {
  sendSysexDsr2000.cancel();
  sendSysexDsr2000Raw(midiOutput, values);
}

function sendSysexTestBenchRaw(midiOutput, values) {
  if (!midiOutput) return;
  const bytes = buildSysexTestBench(values);
  console.log('Sending...', bytesToString(bytes));
  midiOutput.send(bytes);
  midiOutput.send([0xC0, 0x01]);
}
const sendSysexTestBench = debounce(sendSysexTestBenchRaw, 500, { leading: false, trailing: true });
function sendSysexTestBenchImmediate(midiOutput, values) {
  sendSysexTestBench.cancel();
  sendSysexTestBenchRaw(midiOutput, values);
}

const OPLL_ROM_INSTRUMENT_NAMES = [
  'Custom Patch',
  'ROM 01 Violin',
  'ROM 02 Guitar',
  'ROM 03 Piano',
  'ROM 04 Flute',
  'ROM 05 Clarinet',
  'ROM 06 Oboe',
  'ROM 07 Trumpet',
  'ROM 08 Organ',
  'ROM 09 Horn',
  'ROM 10 Synthesizer',
  'ROM 11 Harpsichord',
  'ROM 12 Vibraphone',
  'ROM 13 Synth Bass',
  'ROM 14 Acoustic Bass',
  'ROM 15 Elec Guitar',
];

const OPLL_FX_NAMES = [
  'Off',
  '00 Whisper',
  '01 Oct Fade',
  '02 Marimba 2',
  '03 Crystal',
  '04 Human Voice',
  '05 Ghost',
  '06 Brass Dip',
  '07 Comet',
  '08 Detune +1',
  '09 Synth Tom 2',
  '0A Synth Tom 1',
  '0B Honky-Tonk',
  '0C Oct +1 Detune',
  '0D Pipe Organ +1',
  '0E Rise Retrig',
  '0F Telephone A',
  '10 Telephone B',
  '11 Mandolin A',
  '12 Mandolin B',
  '13 Alarm Siren A',
  '14 Alarm Siren B',
  '15 Machine Gun',
  '16 Raindrop',
  '17 Whistle',
];

function formatOpllFxSpeed(v) {
  const mult = Math.pow(2, (Number(v) - 8) / 4);
  if (Math.abs(mult - Math.round(mult)) < 0.01) return `${Math.round(mult)}x`;
  return `${mult.toFixed(2).replace(/0$/, '')}x`;
}

const paramsOpll = [
  { name: 'Total Level (Modulator)', shortName: 'Level', range: 64, value: 26 },
  { name: 'Multiplier (Modulator)', shortName: 'Freq', range: 16, value: 3 },
  { name: 'Multiplier (Carrier)', shortName: 'Freq', range: 16, value: 1 },
  { name: 'Waveform (Modulator)', shortName: 'Half-Sine', range: 2, value: 0 },
  { name: 'Waveform (Carrier)', shortName: 'Half-Sine', range: 2, value: 0 },
  { name: 'Feedback', shortName: 'Feedback', range: 8, value: 0 },
  { name: 'Attack Rate (Modulator)', shortName: 'Attack', range: 16, value: 15 },
  { name: 'Attack Rate (Carrier)', shortName: 'Attack', range: 16, value: 12 },
  { name: 'Decay Rate (Modulator)', shortName: 'Decay', range: 16, value: 2 },
  { name: 'Decay Rate (Carrier)', shortName: 'Decay', range: 16, value: 4 },
  { name: 'Sustain Level (Modulator)', shortName: 'Sustain', range: 16, value: 14 },
  { name: 'Sustain Level (Carrier)', shortName: 'Sustain', range: 16, value: 13 },
  { name: 'Release Rate (Modulator)', shortName: 'Release', range: 16, value: 1 },
  { name: 'Release Rate (Carrier)', shortName: 'Release', range: 16, value: 3 },
  { name: 'Key Scale Level (Modulator)', shortName: 'Level KSL', range: 4, value: 0 },
  { name: 'Key Scale Level (Carrier)', shortName: 'Level KSL', range: 4, value: 0 },
  { name: 'Amplitude Modulation (Modulator)', shortName: 'AM', range: 2, value: 0 },
  { name: 'Amplitude Modulation (Carrier)', shortName: 'AM', range: 2, value: 0 },
  { name: 'Vibrato (Modulator)', shortName: 'Vibrato', range: 2, value: 0 },
  { name: 'Vibrato (Carrier)', shortName: 'Vibrato', range: 2, value: 0 },
  { name: 'Sustained EG (Modulator)', shortName: 'Hold EG', range: 2, value: 0 },
  { name: 'Sustained EG (Carrier)', shortName: 'Hold EG', range: 2, value: 0 },
  { name: 'Key Scale Rate (Modulator)', shortName: 'Rate KSR', range: 2, value: 0 },
  { name: 'Key Scale Rate (Carrier)', shortName: 'Rate KSR', range: 2, value: 0 },
  { name: 'Layer 1 Instrument', shortName: 'Layer 1', range: 16, value: 0 },
  { name: 'Layer 1 Level', shortName: 'L1 Level', range: 16, value: 15 },
  { name: 'Layer 1 HD6301 CPU FX', shortName: 'L1 FX', range: 25, value: 0 },
  { name: 'Layer 2 Instrument', shortName: 'Layer 2', range: 17, value: 0 },
  { name: 'Layer 2 Level', shortName: 'L2 Level', range: 16, value: 15 },
  { name: 'Layer 2 HD6301 CPU FX', shortName: 'L2 FX', range: 25, value: 0 },
  { name: 'HD6301 CPU FX Speed', shortName: 'FX Speed', range: 17, value: 8, formatValue: formatOpllFxSpeed },
  { name: 'Sustain', shortName: 'Sustain', range: 2, value: 0 },
  { name: 'Stereo Symphonic', shortName: 'Symphonic', range: 2, value: 0 },
].map((p, idx) => ({ ...p, idx }));

function sendSysexOpll() {
  // PSS-140 and PSS-170/270 have no hardware MIDI SysEx interface
}
function sendSysexOpllImmediate() {
  // No-op for external MIDI outputs
}

export {
  buildSysexPss480,
  buildSysexDsr2000,
  buildSysexTestBench,
  buildSysexOpll,
  parseSysexFile,
  sendSysexPss480,
  sendSysexPss480Immediate,
  sendSysexDsr2000,
  sendSysexDsr2000Immediate,
  sendSysexTestBench,
  sendSysexTestBenchImmediate,
  sendSysexOpll,
  sendSysexOpllImmediate,
  paramsPss480,
  paramsDsr2000,
  paramsTestBench,
  paramsOpll,
  OPLL_ROM_INSTRUMENT_NAMES,
  OPLL_FX_NAMES,
  formatOpllFxSpeed,
};
