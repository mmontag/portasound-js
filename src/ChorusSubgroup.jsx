import React from 'react';
import PortasoundButton from './PortasoundButton';
import PortasoundSlider from './PortasoundSlider';

export const DEFAULT_CHORUS_STATE = {
  symphonic: 0,
  symphonicRate: 20,  // 2.18 Hz (exact PSS-270 IC7 NJM4558 LFO)
  symphonicDepth: 25, // 50% (exact MN3206 1.0..3.74 ms sweep & wet mix)
  unison: 0,
  unisonDetune: 5,    // ±5 cents per side
};

function formatSymphonicRate(v) {
  const n = Number(v);
  const hz =
    n <= 20
      ? 0.3 * Math.pow(2.18 / 0.3, n / 20)
      : 2.18 * Math.pow(8.0 / 2.18, (n - 20) / 20);
  return `${hz.toFixed(hz < 1 ? 2 : 1)} Hz`;
}

function formatSymphonicDepth(v) {
  return `${Math.round((Number(v) / 50) * 100)}%`;
}

function formatUnisonDetune(v) {
  return `±${Number(v)}¢`;
}

export function ChorusSubgroup({ chorus, onChorusChange, presetUnison }) {
  const state = chorus || DEFAULT_CHORUS_STATE;
  const unisonValue = presetUnison ? presetUnison.value : state.unison;
  const unisonLabel = presetUnison?.label || 'Unison';

  const handleUnisonToggle = (_idx, val) => {
    if (presetUnison) {
      presetUnison.onChange(val);
    } else {
      onChorusChange('unison', val);
    }
  };

  return (
    <div className="param-subgroup">
      <h3 className="label">Chorus</h3>
      <PortasoundSlider
        idx="chorus-symp-rate"
        name="Stereo Symphonic LFO Rate"
        shortName="Symph Rate"
        range={41}
        value={state.symphonicRate}
        savedValue={DEFAULT_CHORUS_STATE.symphonicRate}
        formatValue={formatSymphonicRate}
        handleParamChange={(_idx, val) => onChorusChange('symphonicRate', val)}
      />
      <PortasoundSlider
        idx="chorus-symp-depth"
        name="Stereo Symphonic Depth"
        shortName="Symph Depth"
        range={51}
        value={state.symphonicDepth}
        savedValue={DEFAULT_CHORUS_STATE.symphonicDepth}
        formatValue={formatSymphonicDepth}
        handleParamChange={(_idx, val) => onChorusChange('symphonicDepth', val)}
      />
      <PortasoundSlider
        idx="chorus-unison-detune"
        name="Unison Detune"
        shortName="Unison Detune"
        range={51}
        value={state.unisonDetune}
        savedValue={DEFAULT_CHORUS_STATE.unisonDetune}
        formatValue={formatUnisonDetune}
        handleParamChange={(_idx, val) => onChorusChange('unisonDetune', val)}
      />
      <div className="button-column">
        <PortasoundButton
          idx="chorus-symphonic"
          shortName="Symphonic"
          value={state.symphonic}
          handleParamChange={(_idx, val) => onChorusChange('symphonic', val)}
        />
        <PortasoundButton
          idx="chorus-unison"
          shortName={unisonLabel}
          value={unisonValue}
          handleParamChange={handleUnisonToggle}
        />
      </div>
    </div>
  );
}
