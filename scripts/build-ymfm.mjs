import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const isDebug = process.argv.includes('--debug');
const compiler = process.env.EMPP_BIN || 'em++';

const objDir = path.join(repoRoot, 'build', 'wasm');
const jsOutFile = path.join(repoRoot, 'src', 'synth', 'ymfm-synth.js');
const wasmOutDir = path.join(repoRoot, 'public', 'synth');
const wasmOutFile = path.join(wasmOutDir, 'ymfm-synth.wasm');

fs.mkdirSync(objDir, { recursive: true });
fs.mkdirSync(path.dirname(jsOutFile), { recursive: true });
fs.mkdirSync(wasmOutDir, { recursive: true });

const optFlags = isDebug ? ['-g'] : ['-O3', '-flto'];

const sources = [
  {
    src: path.join(repoRoot, 'third_party', 'ymfm', 'src', 'ymfm_opz.cpp'),
    obj: path.join(objDir, 'ymfm_opz.o'),
    extraFlags: ['-Wno-unused-parameter'],
  },
  {
    src: path.join(repoRoot, 'third_party', 'ymfm', 'src', 'ymfm_opl.cpp'),
    obj: path.join(objDir, 'ymfm_opl.o'),
    extraFlags: ['-Wno-unused-parameter'],
  },
  {
    src: path.join(repoRoot, 'native', 'ym3419_ryp7.cpp'),
    obj: path.join(objDir, 'ym3419_ryp7.o'),
    extraFlags: ['-Wall', '-Wextra', '-Werror'],
  },
  {
    src: path.join(repoRoot, 'native', 'ym3420_opu.cpp'),
    obj: path.join(objDir, 'ym3420_opu.o'),
    extraFlags: ['-Wall', '-Wextra', '-Werror'],
  },
  {
    src: path.join(repoRoot, 'native', 'fm_synth_engine.cpp'),
    obj: path.join(objDir, 'fm_synth_engine.o'),
    extraFlags: ['-Wall', '-Wextra', '-Werror'],
  },
  {
    src: path.join(repoRoot, 'native', 'ymfm_synth_bridge.cpp'),
    obj: path.join(objDir, 'ymfm_synth_bridge.o'),
    extraFlags: ['-Wall', '-Wextra', '-Werror'],
  },
];

function run(cmd, args) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, { stdio: 'inherit', cwd: repoRoot });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    process.exit(res.status || 1);
  }
}

const includeFlags = ['-isystem', path.join(repoRoot, 'third_party', 'ymfm', 'src')];

for (const unit of sources) {
  run(compiler, [
    '-c',
    unit.src,
    '-o',
    unit.obj,
    '-std=c++17',
    ...includeFlags,
    ...optFlags,
    ...unit.extraFlags,
  ]);
}

const exportedFunctions = [
  '_synth_init',
  '_synth_reset',
  '_synth_set_chip',
  '_synth_load_bank_voice',
  '_synth_load_rhythm_rom',
  '_synth_program_change',
  '_synth_reset_programs',
  '_synth_set_patch',
  '_synth_set_param',
  '_synth_write_reg',
  '_synth_set_symphonic',
  '_synth_set_symphonic_rate',
  '_synth_set_symphonic_depth',
  '_synth_set_unison',
  '_synth_set_unison_detune',
  '_synth_set_portamento',
  '_synth_set_portamento_time',
  '_synth_note_on',
  '_synth_note_off',
  '_synth_control_change',
  '_synth_pitch_bend',
  '_synth_all_notes_off',
  '_synth_panic',
  '_synth_get_active_voices',
  '_synth_render',
  '_malloc',
  '_free',
];

const linkFlags = [
  ...sources.map((u) => u.obj),
  '-o',
  jsOutFile,
  '-std=c++17',
  ...optFlags,
  '-sSTRICT',
  '-sEXPORT_ES6',
  '-sENVIRONMENT=web,worker',
  '-sALLOW_MEMORY_GROWTH',
  '-sMALLOC=emmalloc',
  '-sINCOMING_MODULE_JS_API=wasmBinary,instantiateWasm',
  `-sEXPORTED_FUNCTIONS=${exportedFunctions.join(',')}`,
  '-sEXPORTED_RUNTIME_METHODS=HEAPF32,HEAPU8',
];

if (isDebug) {
  linkFlags.push('-sASSERTIONS');
}

run(compiler, linkFlags);

// Move emitted .wasm alongside public/synth/ so main thread can fetch it reliably
// and transfer the ArrayBuffer into the AudioWorklet (where fetch/URL may be unavailable).
const emittedWasm = jsOutFile.replace(/\.js$/, '.wasm');
if (fs.existsSync(emittedWasm)) {
  fs.renameSync(emittedWasm, wasmOutFile);
}

const jsSize = fs.statSync(jsOutFile).size;
const wasmSize = fs.statSync(wasmOutFile).size;
console.log(
  `Built ymfm synth (${isDebug ? 'debug' : 'release'}): ` +
    `${path.relative(repoRoot, jsOutFile)} (${(jsSize / 1024).toFixed(1)} KB), ` +
    `${path.relative(repoRoot, wasmOutFile)} (${(wasmSize / 1024).toFixed(1)} KB)`
);
