import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const PSS270_NAMES = [
  'Piano 1',
  'Piano 2',
  'Honky-Tonk Piano',
  'Electric Piano 1',
  'Electric Piano 2',
  'Harpsichord 1',
  'Harpsichord 2',
  'Harpsichord 3',
  'Honky-Tonk Clavi',
  'Glass Celesta',
  'Reed Organ',
  'Pipe Organ 1',
  'Pipe Organ 2',
  'Electronic Organ 1',
  'Electronic Organ 2',
  'Jazz Organ',
  'Accordion',
  'Vibraphone',
  'Marimba 1',
  'Marimba 2',
  'Trumpet',
  'Mute Trumpet',
  'Trombone',
  'Soft Trombone',
  'Horn',
  'Alpenhorn',
  'Tuba',
  'Brass Ensemble 1',
  'Brass Ensemble 2',
  'Brass Ensemble 3',
  'Flute',
  'Panflute',
  'Piccolo',
  'Clarinet',
  'Bass Clarinet',
  'Oboe',
  'Bassoon',
  'Saxophone',
  'Bagpipe',
  'Woodwinds',
  'Violin 1',
  'Violin 2',
  'Cello',
  'Strings',
  'Electric Bass',
  'Slap Bass',
  'Wood Bass',
  'Synth Bass',
  'Banjo',
  'Mandolin',
  'Classic Guitar',
  'Jazz Guitar',
  'Folk Guitar',
  'Hawaiian Guitar',
  'Ukulele',
  'Koto',
  'Shamisen',
  'Harp',
  'Harmonica',
  'Music Box',
  'Brass & Marimba',
  'Flute & Harpsichord',
  'Oboe & Vibraphone',
  'Clarinet & Harp',
  'Violin & Steel Drum',
  'Handsaw',
  'Synth Brass',
  'Metallic Synth',
  'Sine Wave',
  'Reverse',
  'Human Voice 1',
  'Human Voice 2',
  'Human Voice 3',
  'Whisper',
  'Whistle',
  'Gurgle',
  'Bubble',
  'Raindrop',
  'Popcorn',
  'Drip',
  'Dog Pianist',
  'Duck',
  'Baby Doll',
  'Telephone Bell',
  'Emergency Alarm',
  'Leaf Spring',
  'Comet',
  'Fireworks',
  'Crystal',
  'Ghost',
  'Hand Bell',
  'Chimes',
  'Bell',
  'Steel Drum',
  'Cowbell',
  'Synth Tom 1',
  'Synth Tom 2',
  'Snare Drum',
  'Machine Gun',
  'Wave',
];

/**
 * Unpacks 8 YM2413 custom patch bytes (regs 0x00..0x07) plus layer/FX metadata
 * into the 33-value paramsOpll array.
 */
function packOpllParams(regs, opts = {}) {
  const [r0, r1, r2, r3, r4, r5, r6, r7] = regs;
  const layer1Inst = opts.layer1Inst ?? 0;       // 0 = Custom, 1..15 = YM2413 ROM
  const layer1Atten = opts.layer1Atten ?? 0;     // 0..15 (0 = loudest)
  const layer1Fx = opts.layer1Fx ?? 0;           // 0 = Off, 1..24 = FX 0x00..0x17
  const layer2Inst = opts.layer2Inst ?? 0;       // 0 = Off, 1 = Custom, 2..16 = YM2413 ROM 1..15
  const layer2Atten = opts.layer2Atten ?? 0;     // 0..15
  const layer2Fx = opts.layer2Fx ?? 0;           // 0 = Off, 1..24 = FX 0x00..0x17
  const fxSpeed = opts.fxSpeed ?? 8;             // 8 = 1.0x (9.216 ms HD6301 tick)
  const sustain = opts.sustain ?? 0;
  const stereoSymphonic = opts.stereoSymphonic ?? 0;

  return [
    63 - (r2 & 0x3f),           // 0: Modulator Level (63 - TL)
    r0 & 0x0f,                  // 1: Modulator Freq Mult
    r1 & 0x0f,                  // 2: Carrier Freq Mult
    (r3 >> 3) & 0x01,           // 3: Modulator Wave (0=Sine, 1=Half-Sine)
    (r3 >> 4) & 0x01,           // 4: Carrier Wave (0=Sine, 1=Half-Sine)
    r3 & 0x07,                  // 5: Feedback
    (r4 >> 4) & 0x0f,           // 6: Modulator Attack Rate
    (r5 >> 4) & 0x0f,           // 7: Carrier Attack Rate
    r4 & 0x0f,                  // 8: Modulator Decay Rate
    r5 & 0x0f,                  // 9: Carrier Decay Rate
    15 - ((r6 >> 4) & 0x0f),    // 10: Modulator Sustain Level (15 - SL)
    15 - ((r7 >> 4) & 0x0f),    // 11: Carrier Sustain Level (15 - SL)
    r6 & 0x0f,                  // 12: Modulator Release Rate
    r7 & 0x0f,                  // 13: Carrier Release Rate
    (r2 >> 6) & 0x03,           // 14: Modulator KSL
    (r3 >> 6) & 0x03,           // 15: Carrier KSL
    (r0 >> 7) & 0x01,           // 16: Modulator AM
    (r1 >> 7) & 0x01,           // 17: Carrier AM
    (r0 >> 6) & 0x01,           // 18: Modulator Vibrato
    (r1 >> 6) & 0x01,           // 19: Carrier Vibrato
    (r0 >> 5) & 0x01,           // 20: Modulator Hold EG (sustained vs percussive)
    (r1 >> 5) & 0x01,           // 21: Carrier Hold EG (sustained vs percussive)
    (r0 >> 4) & 0x01,           // 22: Modulator KSR
    (r1 >> 4) & 0x01,           // 23: Carrier KSR
    layer1Inst,                 // 24: Layer 1 Instrument (0=Custom, 1..15=ROM)
    15 - (layer1Atten & 0x0f),  // 25: Layer 1 Level (15 - atten)
    layer1Fx,                   // 26: Layer 1 CPU FX (0=Off, 1..24=FX 0x00..0x17)
    layer2Inst,                 // 27: Layer 2 Instrument (0=Off, 1=Custom, 2..16=ROM 1..15)
    15 - (layer2Atten & 0x0f),  // 28: Layer 2 Level (15 - atten)
    layer2Fx,                   // 29: Layer 2 CPU FX (0=Off, 1..24=FX 0x00..0x17)
    fxSpeed,                    // 30: CPU FX Speed (0..16, 8=1.0x)
    sustain,                    // 31: Sustain
    stereoSymphonic,            // 32: Stereo Symphonic
  ];
}

function extractPss270FromRom(romPath) {
  const rom = fs.readFileSync(romPath);
  if (rom.length !== 16384) {
    throw new Error(`Expected 16384-byte XC194A0 ROM, got ${rom.length} bytes.`);
  }

  const voiceBase = 0x1518;
  const offTable = 0x18fe;
  const volTable = 0x1a32;
  const presets = [];

  for (let i = 0; i < 100; i++) {
    const bcd = Math.floor(i / 10) * 16 + (i % 10);
    const off = (rom[offTable + bcd * 2] << 8) | rom[offTable + bcd * 2 + 1];
    let pos = voiceBase + off;

    const volByte = rom[volTable + bcd];
    const layer1Atten = volByte & 0x0f;
    const layer2Atten = (volByte >> 4) & 0x0f;

    // Layer 1
    const h1 = rom[pos++];
    const inst1 = h1 & 0x0f;
    const dual = (h1 & 0x10) !== 0;
    const hasFx1 = (h1 & 0x80) !== 0;
    let customRegs = [0x03, 0x01, 0x25, 0x00, 0xf2, 0xc4, 0x11, 0x23];
    if (inst1 === 0) {
      customRegs = Array.from(rom.subarray(pos, pos + 8));
      pos += 8;
    }
    let fx1 = 0;
    if (hasFx1) {
      fx1 = rom[pos++] + 1;
    }

    // Optional Layer 2
    let inst2Param = 0;
    let fx2 = 0;
    if (dual) {
      const h2 = rom[pos++];
      const inst2 = h2 & 0x0f;
      const hasFx2 = (h2 & 0x80) !== 0;
      if (inst2 === 0) {
        // Hardware overwrites YM2413 custom patch registers 0x00..0x07 with layer 2's bytes
        customRegs = Array.from(rom.subarray(pos, pos + 8));
        pos += 8;
        inst2Param = 1; // Custom patch
      } else {
        inst2Param = inst2 + 1; // ROM 1..15 -> param 2..16
      }
      if (hasFx2) {
        fx2 = rom[pos++] + 1;
      }
    }

    const numStr = String(i).padStart(2, '0');
    presets.push({
      id: `factory:pss270:${numStr}`,
      name: `${numStr} ${PSS270_NAMES[i]}`,
      voiceNum: i,
      values: packOpllParams(customRegs, {
        layer1Inst: inst1,
        layer1Atten,
        layer1Fx: fx1,
        layer2Inst: inst2Param,
        layer2Atten: dual ? layer2Atten : 0,
        layer2Fx: fx2,
      }),
    });
  }

  // Also extract the 24 CPU FX scripts for verification / C++ table generation
  const fxOffTbl = 0x06ad;
  const fxBase = 0x046d;
  const fxScripts = [];
  for (let i = 0; i < 24; i++) {
    const off = (rom[fxOffTbl + i * 2] << 8) | rom[fxOffTbl + i * 2 + 1];
    const nextOff = i < 23 ? ((rom[fxOffTbl + (i + 1) * 2] << 8) | rom[fxOffTbl + (i + 1) * 2 + 1]) : (fxOffTbl - fxBase);
    const steps = [];
    for (let p = fxBase + off; p < fxBase + nextOff; p += 4) {
      steps.push([rom[p], rom[p + 1], rom[p + 2], rom[p + 3]]);
    }
    fxScripts.push(steps);
  }

  return { presets, fxScripts };
}

async function fetchPss140Presets() {
  const baseUrl = 'https://raw.githubusercontent.com/plgDavid/misc/master/OPLL%20Synth%20Patches/';
  const [patchesTxt, namesTxt] = await Promise.all([
    fetch(`${baseUrl}pss140_patches.txt`).then((r) => {
      if (!r.ok) throw new Error(`Failed to fetch pss140_patches.txt (${r.status})`);
      return r.text();
    }),
    fetch(`${baseUrl}pss140_patches_names.txt`).then((r) => {
      if (!r.ok) throw new Error(`Failed to fetch pss140_patches_names.txt (${r.status})`);
      return r.text();
    }),
  ]);

  const patchLines = patchesTxt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const nameLines = namesTxt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (patchLines.length !== 100 || nameLines.length !== 100) {
    throw new Error(`Expected 100 PSS-140 patches & names, got ${patchLines.length}/${nameLines.length}`);
  }

  return patchLines.map((line, i) => {
    const regs = line.split(/\s+/).map((tok) => parseInt(tok.replace(/^\$/, ''), 16));
    if (regs.length !== 8 || regs.some((b) => !Number.isFinite(b))) {
      throw new Error(`Invalid PSS-140 patch line ${i}: ${line}`);
    }
    const numStr = String(i).padStart(2, '0');
    return {
      id: `factory:pss140:${numStr}`,
      name: `${numStr} ${nameLines[i]}`,
      voiceNum: i,
      values: packOpllParams(regs),
    };
  });
}

function formatPresetModule(headerComment, exportName, presets) {
  const lines = [
    headerComment,
    `export const ${exportName} = [`,
  ];
  for (const p of presets) {
    lines.push('  {');
    lines.push(`    id: ${JSON.stringify(p.id)},`);
    lines.push(`    name: ${JSON.stringify(p.name)},`);
    lines.push(`    voiceNum: ${p.voiceNum},`);
    lines.push(`    values: [${p.values.join(', ')}],`);
    lines.push('  },');
  }
  lines.push('];');
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const romPath = path.join(repoRoot, 'resources', 'xc194a0_31y0b61p.ic1');
  const { presets: pss270, fxScripts } = extractPss270FromRom(romPath);
  const pss140 = await fetchPss140Presets();

  fs.writeFileSync(
    path.join(repoRoot, 'src', 'pss270Presets.js'),
    formatPresetModule(
      '// Extracted from Yamaha PSS-170/270 XC194A0 (HD6301Y0) ROM (factory voices 00-99).',
      'PSS270_FACTORY_PRESETS',
      pss270
    )
  );
  fs.writeFileSync(
    path.join(repoRoot, 'src', 'pss140Presets.js'),
    formatPresetModule(
      '// Extracted from plgDavid hardware YM2420 bus captures of Yamaha PSS-140 (factory voices 00-99).\n// Source: https://github.com/plgDavid/misc (shared for study / non-commercial use).',
      'PSS140_FACTORY_PRESETS',
      pss140
    )
  );

  console.log(`Generated src/pss140Presets.js (${pss140.length} voices) and src/pss270Presets.js (${pss270.length} voices).`);

  if (process.argv.includes('--dump-fx')) {
    console.log('\n// C++ FX step table (exact XC194A0 ROM 0xC46D..0xC6AC):');
    const offsets = [];
    const allSteps = [];
    for (let i = 0; i < fxScripts.length; i++) {
      offsets.push(allSteps.length);
      for (const s of fxScripts[i]) {
        allSteps.push(s);
      }
    }
    offsets.push(allSteps.length);
    console.log(`static constexpr uint16_t kOpllFxOffsets[25] = { ${offsets.join(', ')} };`);
    console.log(`static constexpr uint8_t kOpllFxSteps[${allSteps.length}][4] = {`);
    for (let i = 0; i < fxScripts.length; i++) {
      const formatted = fxScripts[i]
        .map((s) => `{0x${s[0].toString(16).padStart(2, '0')},0x${s[1].toString(16).padStart(2, '0')},0x${s[2].toString(16).padStart(2, '0')},0x${s[3].toString(16).padStart(2, '0')}}`)
        .join(', ');
      console.log(`\t/* FX 0x${i.toString(16).padStart(2, '0')} */ ${formatted},`);
    }
    console.log('};');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
