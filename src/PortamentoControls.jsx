import React from 'react';
import PortasoundButton from './PortasoundButton';
import PortasoundSlider from './PortasoundSlider';

export const DEFAULT_PORTAMENTO_STATE = {
  enabled: 0,
  time: 25, // ~87 ms linear glide
};

export function formatPortaTime(v) {
  const n = Number(v);
  if (n <= 0) return '0 ms';
  const ms = 5 * Math.pow(300, n / 50);
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

export function PortaTimeSlider({ portamento, onPortamentoChange }) {
  const state = portamento || DEFAULT_PORTAMENTO_STATE;
  return (
    <PortasoundSlider
      idx="portamento-time"
      name="Portamento Time"
      shortName="Porta Time"
      range={51}
      value={state.time}
      savedValue={DEFAULT_PORTAMENTO_STATE.time}
      formatValue={formatPortaTime}
      handleParamChange={(_idx, val) => onPortamentoChange('time', val)}
    />
  );
}

export function PortamentoButton({ portamento, onPortamentoChange }) {
  const state = portamento || DEFAULT_PORTAMENTO_STATE;
  return (
    <PortasoundButton
      idx="portamento-enable"
      shortName="Portamento"
      value={state.enabled}
      handleParamChange={(_idx, val) => onPortamentoChange('enabled', val)}
    />
  );
}
