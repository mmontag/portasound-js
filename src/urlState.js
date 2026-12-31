import {
  DEFAULT_LAYOUT_KEY,
  DEFAULT_PRESET_ID,
  INIT_PRESET_ID,
  LAYOUTS_BY_KEY,
  findFactoryPreset,
  getLayout,
  sanitizeValues,
} from './presets.js';

export const SHARED_PRESET_ID = '__shared__';
export const URL_STATE_VERSION = 1;
export const MAX_URL_PRESET_NAME_LENGTH = 64;

export const DEFAULT_CHORUS_STATE = {
  symphonic: 0,
  symphonicRate: 20,  // 2.18 Hz (exact PSS-270 IC7 NJM4558 LFO)
  symphonicDepth: 25, // 50% (exact MN3206 1.0..3.74 ms sweep & wet mix)
  unison: 0,
  unisonDetune: 5,    // ±5 cents per side
};

export const DEFAULT_PORTAMENTO_STATE = {
  enabled: 0,
  time: 25, // ~87 ms linear glide
};

const FX_FIELDS = [
  { group: 'chorus', key: 'symphonic', max: 1, bits: 1 },
  { group: 'chorus', key: 'symphonicRate', max: 40, bits: 6 },
  { group: 'chorus', key: 'symphonicDepth', max: 50, bits: 6 },
  { group: 'chorus', key: 'unison', max: 1, bits: 1 },
  { group: 'chorus', key: 'unisonDetune', max: 50, bits: 6 },
  { group: 'portamento', key: 'enabled', max: 1, bits: 1 },
  { group: 'portamento', key: 'time', max: 50, bits: 6 },
];

const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64URL_LOOKUP = new Int8Array(128).fill(-1);
for (let i = 0; i < B64URL_ALPHABET.length; i++) {
  B64URL_LOOKUP[B64URL_ALPHABET.charCodeAt(i)] = i;
}

export function bytesToBase64Url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64URL_ALPHABET[(triple >> 18) & 0x3f];
    out += B64URL_ALPHABET[(triple >> 12) & 0x3f];
    if (has1) out += B64URL_ALPHABET[(triple >> 6) & 0x3f];
    if (has2) out += B64URL_ALPHABET[triple & 0x3f];
  }
  return out;
}

export function base64UrlToBytes(token) {
  if (typeof token !== 'string' || token.length === 0 || token.length % 4 === 1) {
    return null;
  }
  const fullGroups = Math.floor(token.length / 4);
  const rem = token.length % 4;
  const outLen = fullGroups * 3 + (rem === 2 ? 1 : rem === 3 ? 2 : 0);
  const out = new Uint8Array(outLen);

  let outIdx = 0;
  for (let i = 0; i < token.length; i += 4) {
    const c0 = token.charCodeAt(i);
    const c1 = token.charCodeAt(i + 1);
    const c2 = i + 2 < token.length ? token.charCodeAt(i + 2) : -1;
    const c3 = i + 3 < token.length ? token.charCodeAt(i + 3) : -1;

    const v0 = c0 < 128 ? B64URL_LOOKUP[c0] : -1;
    const v1 = c1 < 128 ? B64URL_LOOKUP[c1] : -1;
    const v2 = c2 === -1 ? 0 : c2 < 128 ? B64URL_LOOKUP[c2] : -1;
    const v3 = c3 === -1 ? 0 : c3 < 128 ? B64URL_LOOKUP[c3] : -1;
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null;

    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[outIdx++] = (triple >> 16) & 0xff;
    if (c2 !== -1) out[outIdx++] = (triple >> 8) & 0xff;
    if (c3 !== -1) out[outIdx++] = triple & 0xff;
  }
  return out;
}

function bitsForRange(range) {
  return range > 1 ? Math.ceil(Math.log2(range)) : 0;
}

function packBitFields(fields) {
  let totalBits = 0;
  for (let i = 0; i < fields.length; i++) totalBits += fields[i].bits;
  const bytes = new Uint8Array(Math.ceil(totalBits / 8));
  let bitPos = 0;
  for (let i = 0; i < fields.length; i++) {
    const { value, bits } = fields[i];
    for (let b = bits - 1; b >= 0; b--) {
      if ((value >> b) & 1) {
        bytes[bitPos >> 3] |= 1 << (7 - (bitPos & 7));
      }
      bitPos++;
    }
  }
  return bytes;
}

function createBitReader(bytes) {
  let bitPos = 0;
  const totalBits = bytes.length * 8;
  return {
    read(bits) {
      if (bitPos + bits > totalBits) return -1;
      let val = 0;
      for (let i = 0; i < bits; i++) {
        const bit = (bytes[bitPos >> 3] >> (7 - (bitPos & 7))) & 1;
        val = (val << 1) | bit;
        bitPos++;
      }
      return val;
    },
  };
}

export function encodePatchData(layoutKey, values) {
  if (!LAYOUTS_BY_KEY[layoutKey]) return '';
  const layout = getLayout(layoutKey);
  const sanitized = sanitizeValues(values, layout.params);
  if (!sanitized) return '';

  const fields = [{ value: URL_STATE_VERSION, bits: 4 }];
  for (let i = 0; i < layout.params.length; i++) {
    const bits = bitsForRange(layout.params[i].range);
    if (bits > 0) {
      fields.push({ value: sanitized[i], bits });
    }
  }
  return bytesToBase64Url(packBitFields(fields));
}

export function decodePatchData(layoutKey, token) {
  if (!LAYOUTS_BY_KEY[layoutKey] || typeof token !== 'string' || !token) return null;
  const layout = getLayout(layoutKey);
  const bytes = base64UrlToBytes(token);
  if (!bytes) return null;

  let totalBits = 4;
  for (let i = 0; i < layout.params.length; i++) {
    totalBits += bitsForRange(layout.params[i].range);
  }
  if (bytes.length !== Math.ceil(totalBits / 8)) return null;

  const reader = createBitReader(bytes);
  const version = reader.read(4);
  if (version !== URL_STATE_VERSION) return null;

  const values = new Array(layout.params.length);
  for (let i = 0; i < layout.params.length; i++) {
    const range = layout.params[i].range;
    const bits = bitsForRange(range);
    const val = bits > 0 ? reader.read(bits) : 0;
    if (val < 0 || val >= range) return null;
    values[i] = val;
  }
  return sanitizeValues(values, layout.params);
}

export function isDefaultFxState(chorus = DEFAULT_CHORUS_STATE, portamento = DEFAULT_PORTAMENTO_STATE) {
  const c = chorus || DEFAULT_CHORUS_STATE;
  const p = portamento || DEFAULT_PORTAMENTO_STATE;
  return (
    (c.symphonic ?? DEFAULT_CHORUS_STATE.symphonic) === DEFAULT_CHORUS_STATE.symphonic &&
    (c.symphonicRate ?? DEFAULT_CHORUS_STATE.symphonicRate) === DEFAULT_CHORUS_STATE.symphonicRate &&
    (c.symphonicDepth ?? DEFAULT_CHORUS_STATE.symphonicDepth) === DEFAULT_CHORUS_STATE.symphonicDepth &&
    (c.unison ?? DEFAULT_CHORUS_STATE.unison) === DEFAULT_CHORUS_STATE.unison &&
    (c.unisonDetune ?? DEFAULT_CHORUS_STATE.unisonDetune) === DEFAULT_CHORUS_STATE.unisonDetune &&
    (p.enabled ?? DEFAULT_PORTAMENTO_STATE.enabled) === DEFAULT_PORTAMENTO_STATE.enabled &&
    (p.time ?? DEFAULT_PORTAMENTO_STATE.time) === DEFAULT_PORTAMENTO_STATE.time
  );
}

export function encodeFxData(chorus, portamento) {
  if (isDefaultFxState(chorus, portamento)) return '';
  const state = {
    chorus: { ...DEFAULT_CHORUS_STATE, ...(chorus || {}) },
    portamento: { ...DEFAULT_PORTAMENTO_STATE, ...(portamento || {}) },
  };
  const fields = [{ value: URL_STATE_VERSION, bits: 4 }];
  for (const field of FX_FIELDS) {
    const raw = Number(state[field.group][field.key]);
    const clamped = Number.isFinite(raw) ? Math.min(Math.max(Math.round(raw), 0), field.max) : 0;
    fields.push({ value: clamped, bits: field.bits });
  }
  return bytesToBase64Url(packBitFields(fields));
}

export function decodeFxData(token) {
  if (typeof token !== 'string' || !token) return null;
  const bytes = base64UrlToBytes(token);
  if (!bytes || bytes.length !== 4) return null;

  const reader = createBitReader(bytes);
  const version = reader.read(4);
  if (version !== URL_STATE_VERSION) return null;

  const chorus = { ...DEFAULT_CHORUS_STATE };
  const portamento = { ...DEFAULT_PORTAMENTO_STATE };
  for (const field of FX_FIELDS) {
    const val = reader.read(field.bits);
    if (val < 0 || val > field.max) return null;
    if (field.group === 'chorus') chorus[field.key] = val;
    else portamento[field.key] = val;
  }
  return { chorus, portamento };
}

export function factoryIdToUrlParam(layoutKey, presetId) {
  if (!presetId || presetId === INIT_PRESET_ID) return INIT_PRESET_ID;
  const prefix = `factory:${layoutKey}:`;
  if (!presetId.startsWith(prefix)) return null;
  const rawNum = presetId.slice(prefix.length);
  const n = parseInt(rawNum, 10);
  if (!Number.isFinite(n) || n < 0) return rawNum;
  return String(n);
}

export function urlParamToFactoryId(layoutKey, param) {
  if (typeof param !== 'string' || !param) return null;
  if (param === INIT_PRESET_ID) return INIT_PRESET_ID;
  if (!/^\d{1,3}$/.test(param)) return null;
  const n = parseInt(param, 10);
  const paddedId = `factory:${layoutKey}:${String(n).padStart(2, '0')}`;
  if (findFactoryPreset(layoutKey, paddedId)) return paddedId;
  const directId = `factory:${layoutKey}:${n}`;
  if (findFactoryPreset(layoutKey, directId)) return directId;
  return null;
}

export function encodeUrlSearch({
  layoutKey,
  activePresetId,
  activePresetName = '',
  isCustomPreset = false,
  isDirty = false,
  workingValues,
  chorus,
  portamento,
}) {
  if (!LAYOUTS_BY_KEY[layoutKey]) return '';
  const fx = encodeFxData(chorus, portamento);
  if (
    layoutKey === DEFAULT_LAYOUT_KEY &&
    !isCustomPreset &&
    activePresetId === DEFAULT_PRESET_ID &&
    !isDirty &&
    !fx
  ) {
    return '';
  }

  const params = new URLSearchParams();
  params.set('m', layoutKey);

  if (isCustomPreset) {
    const cleanName = String(activePresetName || '').trim().slice(0, MAX_URL_PRESET_NAME_LENGTH);
    if (cleanName) params.set('n', cleanName);
    const data = encodePatchData(layoutKey, workingValues);
    if (data) params.set('d', data);
  } else {
    const p = factoryIdToUrlParam(layoutKey, activePresetId);
    if (p) params.set('p', p);
    if (isDirty) {
      const data = encodePatchData(layoutKey, workingValues);
      if (data) params.set('d', data);
    }
  }

  if (fx) params.set('fx', fx);

  return `?${params.toString()}`;
}

export function decodeUrlSearch(search) {
  if (typeof search !== 'string' || !search || search === '?') return null;
  const params = new URLSearchParams(search);
  const layoutKey = params.get('m');
  if (!layoutKey || !LAYOUTS_BY_KEY[layoutKey]) return null;

  const rawP = params.get('p');
  const factoryPresetId = rawP != null ? urlParamToFactoryId(layoutKey, rawP) : null;
  const rawD = params.get('d');
  const values = rawD ? decodePatchData(layoutKey, rawD) : null;
  const rawN = params.get('n');
  const name = rawN != null ? rawN.trim().slice(0, MAX_URL_PRESET_NAME_LENGTH) : '';
  const rawFx = params.get('fx');
  const fx = rawFx ? decodeFxData(rawFx) : null;

  return {
    layoutKey,
    factoryPresetId,
    values,
    name,
    chorus: fx ? fx.chorus : null,
    portamento: fx ? fx.portamento : null,
  };
}
