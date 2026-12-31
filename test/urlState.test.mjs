import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LAYOUT_KEY,
  DEFAULT_PRESET_ID,
  INIT_PRESET_ID,
  LAYOUT_LIST,
  getDefaultValues,
  getFactoryPresets,
} from '../src/presets.js';
import {
  DEFAULT_CHORUS_STATE,
  DEFAULT_PORTAMENTO_STATE,
  MAX_URL_PRESET_NAME_LENGTH,
  bytesToBase64Url,
  base64UrlToBytes,
  encodePatchData,
  decodePatchData,
  encodeFxData,
  decodeFxData,
  isDefaultFxState,
  factoryIdToUrlParam,
  urlParamToFactoryId,
  encodeUrlSearch,
  decodeUrlSearch,
} from '../src/urlState.js';

describe('URL state bit-packed codec & query serialization', () => {
  it('round-trips arbitrary byte buffers through unpadded base64url cleanly', () => {
    for (const len of [1, 2, 3, 4, 13, 18, 37, 82]) {
      const input = new Uint8Array(len);
      for (let i = 0; i < len; i++) input[i] = (i * 73 + 19) & 0xff;
      const b64 = bytesToBase64Url(input);
      assert.match(b64, /^[A-Za-z0-9_-]+$/);
      assert.deepEqual(base64UrlToBytes(b64), input);
    }
    assert.equal(base64UrlToBytes(''), null);
    assert.equal(base64UrlToBytes('A'), null);
    assert.equal(base64UrlToBytes('abc+def'), null);
    assert.equal(base64UrlToBytes('abc='), null);
  });

  it('round-trips min, default, max, and varied values losslessly for every PortaSound model', () => {
    const maxLenByModel = {
      pss140: 18,
      pss270: 18,
      pss480: 24,
      dsr2000: 50,
      testbench: 110,
    };

    for (const layout of LAYOUT_LIST) {
      const mins = layout.params.map(() => 0);
      const defs = getDefaultValues(layout.key);
      const maxs = layout.params.map((p) => p.range - 1);
      const varied = layout.params.map((p, i) => (i * 17 + 5) % p.range);

      for (const sample of [mins, defs, maxs, varied]) {
        const token = encodePatchData(layout.key, sample);
        assert.ok(token.length > 0, `${layout.key} should produce non-empty token`);
        assert.ok(
          token.length <= maxLenByModel[layout.key],
          `${layout.key} token length ${token.length} exceeded ${maxLenByModel[layout.key]}`
        );
        assert.deepEqual(decodePatchData(layout.key, token), sample);
      }

      // Also verify real factory presets round-trip identically
      const factories = getFactoryPresets(layout.key);
      for (const preset of [factories[0], factories[factories.length - 1]]) {
        const token = encodePatchData(layout.key, preset.values);
        assert.deepEqual(decodePatchData(layout.key, token), preset.values);
      }
    }
  });

  it('encodes Global Chorus & Portamento in 6 base64url chars and omits when at defaults', () => {
    assert.equal(isDefaultFxState(DEFAULT_CHORUS_STATE, DEFAULT_PORTAMENTO_STATE), true);
    assert.equal(encodeFxData(DEFAULT_CHORUS_STATE, DEFAULT_PORTAMENTO_STATE), '');

    const customChorus = {
      symphonic: 1,
      symphonicRate: 37,
      symphonicDepth: 48,
      unison: 1,
      unisonDetune: 23,
    };
    const customPorta = { enabled: 1, time: 42 };
    const token = encodeFxData(customChorus, customPorta);
    assert.equal(token.length, 6);
    assert.deepEqual(decodeFxData(token), {
      chorus: customChorus,
      portamento: customPorta,
    });

    // Edge bounds: all zeros & all maximums
    const minChorus = { symphonic: 0, symphonicRate: 0, symphonicDepth: 0, unison: 0, unisonDetune: 0 };
    const minPorta = { enabled: 0, time: 0 };
    assert.deepEqual(decodeFxData(encodeFxData(minChorus, minPorta)), {
      chorus: minChorus,
      portamento: minPorta,
    });

    const maxChorus = { symphonic: 1, symphonicRate: 40, symphonicDepth: 50, unison: 1, unisonDetune: 50 };
    const maxPorta = { enabled: 1, time: 50 };
    assert.deepEqual(decodeFxData(encodeFxData(maxChorus, maxPorta)), {
      chorus: maxChorus,
      portamento: maxPorta,
    });
  });

  it('maps factory preset IDs to compact URL parameters and back', () => {
    assert.equal(factoryIdToUrlParam('pss140', INIT_PRESET_ID), 'init');
    assert.equal(factoryIdToUrlParam('pss140', 'factory:pss140:26'), '26');
    assert.equal(factoryIdToUrlParam('pss480', 'factory:pss480:02'), '2');
    assert.equal(factoryIdToUrlParam('dsr2000', 'factory:dsr2000:00'), '0');

    assert.equal(urlParamToFactoryId('pss140', 'init'), INIT_PRESET_ID);
    assert.equal(urlParamToFactoryId('pss140', '26'), 'factory:pss140:26');
    assert.equal(urlParamToFactoryId('pss480', '2'), 'factory:pss480:02');
    assert.equal(urlParamToFactoryId('pss480', '02'), 'factory:pss480:02');
    assert.equal(urlParamToFactoryId('dsr2000', '99'), null);
    assert.equal(urlParamToFactoryId('testbench', '0'), null);
  });

  it('builds compact query strings for clean factory, dirty factory, and named custom presets', () => {
    const fw = getFactoryPresets('pss140').find((p) => p.id === 'factory:pss140:26');
    assert.ok(fw);

    // 0. Clean default state (PSS-170/270 + 01 Piano 2 + default FX) collapses to bare '/'
    const defaultPreset = getFactoryPresets(DEFAULT_LAYOUT_KEY).find((p) => p.id === DEFAULT_PRESET_ID);
    assert.ok(defaultPreset);
    assert.equal(
      encodeUrlSearch({
        layoutKey: DEFAULT_LAYOUT_KEY,
        activePresetId: defaultPreset.id,
        activePresetName: defaultPreset.name,
        isCustomPreset: false,
        isDirty: false,
        workingValues: defaultPreset.values,
        chorus: DEFAULT_CHORUS_STATE,
        portamento: DEFAULT_PORTAMENTO_STATE,
      }),
      ''
    );
    // Adding non-default FX on the default preset emits ?m=pss270&p=1&fx=...
    const defaultWithFx = encodeUrlSearch({
      layoutKey: DEFAULT_LAYOUT_KEY,
      activePresetId: defaultPreset.id,
      activePresetName: defaultPreset.name,
      isCustomPreset: false,
      isDirty: false,
      workingValues: defaultPreset.values,
      chorus: { ...DEFAULT_CHORUS_STATE, symphonic: 1 },
      portamento: DEFAULT_PORTAMENTO_STATE,
    });
    assert.match(defaultWithFx, /^\?m=pss270&p=1&fx=[A-Za-z0-9_-]{6}$/);

    // 1. Clean factory preset: only m & p
    const cleanSearch = encodeUrlSearch({
      layoutKey: 'pss140',
      activePresetId: fw.id,
      activePresetName: fw.name,
      isCustomPreset: false,
      isDirty: false,
      workingValues: fw.values,
      chorus: DEFAULT_CHORUS_STATE,
      portamento: DEFAULT_PORTAMENTO_STATE,
    });
    assert.equal(cleanSearch, '?m=pss140&p=26');
    const cleanDecoded = decodeUrlSearch(cleanSearch);
    assert.equal(cleanDecoded.layoutKey, 'pss140');
    assert.equal(cleanDecoded.factoryPresetId, 'factory:pss140:26');
    assert.equal(cleanDecoded.values, null);
    assert.equal(cleanDecoded.name, '');
    assert.equal(cleanDecoded.chorus, null);
    assert.equal(cleanDecoded.portamento, null);

    // 2. Dirty factory preset: m, p, and compact d (no n)
    const tweaked = fw.values.slice();
    tweaked[30] = 12; // FX Speed slider (range 31)
    const dirtySearch = encodeUrlSearch({
      layoutKey: 'pss140',
      activePresetId: fw.id,
      activePresetName: fw.name,
      isCustomPreset: false,
      isDirty: true,
      workingValues: tweaked,
      chorus: DEFAULT_CHORUS_STATE,
      portamento: DEFAULT_PORTAMENTO_STATE,
    });
    assert.match(dirtySearch, /^\?m=pss140&p=26&d=[A-Za-z0-9_-]{18}$/);
    const dirtyDecoded = decodeUrlSearch(dirtySearch);
    assert.equal(dirtyDecoded.factoryPresetId, 'factory:pss140:26');
    assert.deepEqual(dirtyDecoded.values, tweaked);
    assert.equal(dirtyDecoded.name, '');

    // 3. Saved / shared custom preset with non-default FX: m, n, d, fx (no p)
    const customChorus = { ...DEFAULT_CHORUS_STATE, symphonic: 1, symphonicRate: 12 };
    const customPorta = { enabled: 1, time: 30 };
    const customSearch = encodeUrlSearch({
      layoutKey: 'pss140',
      activePresetId: 'user-uuid-123',
      activePresetName: 'Slow Fireworks',
      isCustomPreset: true,
      isDirty: false,
      workingValues: tweaked,
      chorus: customChorus,
      portamento: customPorta,
    });
    const customParams = new URLSearchParams(customSearch);
    assert.equal(customParams.get('m'), 'pss140');
    assert.equal(customParams.get('p'), null);
    assert.equal(customParams.get('n'), 'Slow Fireworks');
    assert.equal(customParams.get('d').length, 18);
    assert.equal(customParams.get('fx').length, 6);

    const customDecoded = decodeUrlSearch(customSearch);
    assert.equal(customDecoded.layoutKey, 'pss140');
    assert.equal(customDecoded.factoryPresetId, null);
    assert.equal(customDecoded.name, 'Slow Fireworks');
    assert.deepEqual(customDecoded.values, tweaked);
    assert.deepEqual(customDecoded.chorus, customChorus);
    assert.deepEqual(customDecoded.portamento, customPorta);
  });

  it('rejects malformed, wrong-version, truncated, and out-of-range URL payloads safely', () => {
    assert.equal(decodeUrlSearch(''), null);
    assert.equal(decodeUrlSearch('?utm_source=twitter'), null);
    assert.equal(decodeUrlSearch('?m=unknown'), null);

    // Wrong version nibble (2 instead of 1)
    const valid = encodePatchData('pss480', getDefaultValues('pss480'));
    const validBytes = base64UrlToBytes(valid);
    const badVerBytes = validBytes.slice();
    badVerBytes[0] = (badVerBytes[0] & 0x0f) | (2 << 4);
    assert.equal(decodePatchData('pss480', bytesToBase64Url(badVerBytes)), null);

    // Truncated & oversized tokens
    assert.equal(decodePatchData('pss480', valid.slice(0, -2)), null);
    assert.equal(decodePatchData('pss480', `${valid}AA`), null);

    // Corrupt FX token (rate = 63 > max 40)
    const badFxBytes = new Uint8Array([0x1f, 0xff, 0xff, 0xff]);
    assert.equal(decodeFxData(bytesToBase64Url(badFxBytes)), null);

    // Oversized name is clamped gracefully, corrupt optional params degrade cleanly
    const longName = 'A'.repeat(120);
    const decoded = decodeUrlSearch(`?m=pss480&p=999&d=corrupt!&fx=bad!&n=${longName}`);
    assert.equal(decoded.layoutKey, 'pss480');
    assert.equal(decoded.factoryPresetId, null);
    assert.equal(decoded.values, null);
    assert.equal(decoded.chorus, null);
    assert.equal(decoded.portamento, null);
    assert.equal(decoded.name.length, MAX_URL_PRESET_NAME_LENGTH);
  });
});
