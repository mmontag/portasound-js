import React from 'react';
import PortasoundSlider from './PortasoundSlider';
import PortasoundButton from './PortasoundButton';
import { ChorusSubgroup } from './ChorusSubgroup';
import { PortaTimeSlider, PortamentoButton } from './PortamentoControls';
import { OPLL_ROM_INSTRUMENT_NAMES, OPLL_FX_NAMES } from './portasound';

const LAYER2_INSTRUMENT_NAMES = ['Off', ...OPLL_ROM_INSTRUMENT_NAMES];

export function PSSOpll(p) {
  const layer2Enabled = p.values[27] > 0;

  return (
    <>
      <div className="param-group">
        <h2 className="param-group-label label">Global</h2>
        <div className="param-subgroup">
          <h3 className="label">&nbsp;</h3>
          {[5].map((idx) => (
            <PortasoundSlider
              key={idx}
              {...p.params[idx]}
              value={p.values[idx]}
              savedValue={p.savedValues[idx]}
              handleParamChange={p.handleParamChange}
            />
          ))}
          <PortaTimeSlider portamento={p.portamento} onPortamentoChange={p.onPortamentoChange} />
          <div className="button-column">
            <PortamentoButton portamento={p.portamento} onPortamentoChange={p.onPortamentoChange} />
            {[31].map((idx) => (
              <PortasoundButton
                key={idx}
                {...p.params[idx]}
                value={p.values[idx]}
                handleParamChange={p.handleParamChange}
              />
            ))}
          </div>
        </div>
        <div className="param-subgroup">
          <h3 className="label">Layer &amp; CPU</h3>
          <div className="opll-select-column">
            <div className="opll-select-row">
              <label htmlFor="opll-l1-inst" className="label">Layer 1 Voice</label>
              <select
                id="opll-l1-inst"
                value={p.values[24]}
                onChange={(e) => p.handleParamChange(24, Number(e.target.value))}
              >
                {OPLL_ROM_INSTRUMENT_NAMES.map((name, i) => (
                  <option key={i} value={i}>{name}</option>
                ))}
              </select>
            </div>
            <div className="opll-select-row">
              <label htmlFor="opll-l1-fx" className="label">Layer 1 CPU FX</label>
              <select
                id="opll-l1-fx"
                value={p.values[26]}
                onChange={(e) => p.handleParamChange(26, Number(e.target.value))}
              >
                {OPLL_FX_NAMES.map((name, i) => (
                  <option key={i} value={i}>{name}</option>
                ))}
              </select>
            </div>
            <div className="opll-select-row">
              <label htmlFor="opll-l2-inst" className="label">Layer 2 Voice</label>
              <select
                id="opll-l2-inst"
                value={p.values[27]}
                onChange={(e) => p.handleParamChange(27, Number(e.target.value))}
              >
                {LAYER2_INSTRUMENT_NAMES.map((name, i) => (
                  <option key={i} value={i}>{name}</option>
                ))}
              </select>
            </div>
            <div className="opll-select-row">
              <label htmlFor="opll-l2-fx" className="label">Layer 2 CPU FX</label>
              <select
                id="opll-l2-fx"
                value={p.values[29]}
                disabled={!layer2Enabled}
                onChange={(e) => p.handleParamChange(29, Number(e.target.value))}
              >
                {OPLL_FX_NAMES.map((name, i) => (
                  <option key={i} value={i}>{name}</option>
                ))}
              </select>
            </div>
          </div>
          {[25, 28, 30].map((idx) => (
            <PortasoundSlider
              key={idx}
              {...p.params[idx]}
              value={p.values[idx]}
              savedValue={p.savedValues[idx]}
              handleParamChange={p.handleParamChange}
            />
          ))}
        </div>
        <ChorusSubgroup chorus={p.chorus} onChorusChange={p.onChorusChange} />
        <div className="param-subgroup">
          <div className="button-column">
            <div className="button-container">
              <label htmlFor="demo" className="label">
                <span className={`button-lamp ${p.demoPlaying ? 'on' : 'off'}`} aria-hidden="true" />
                Demonstration Start/Stop
              </label>
              <button id="demo" className="yellow" onClick={p.toggleDemo} aria-pressed={Boolean(p.demoPlaying)} />
            </div>
          </div>
        </div>
      </div>

      <div className="param-group">
        <h2 className="param-group-label label">Carrier (Custom Patch)</h2>
        <div className="param-subgroup">
          <h3 className="label">Oscillator</h3>
          {[2, 15].map((idx) => (
            <PortasoundSlider
              key={idx}
              {...p.params[idx]}
              value={p.values[idx]}
              savedValue={p.savedValues[idx]}
              handleParamChange={p.handleParamChange}
            />
          ))}
          <div className="button-column">
            {[4, 17, 19, 21, 23].map((idx) => (
              <PortasoundButton
                key={idx}
                {...p.params[idx]}
                value={p.values[idx]}
                handleParamChange={p.handleParamChange}
              />
            ))}
          </div>
        </div>
        <div className="param-subgroup">
          <h3 className="label">Envelope</h3>
          {[7, 9, 11, 13].map((idx) => (
            <PortasoundSlider
              key={idx}
              {...p.params[idx]}
              value={p.values[idx]}
              savedValue={p.savedValues[idx]}
              handleParamChange={p.handleParamChange}
            />
          ))}
        </div>
      </div>

      <div className="param-group">
        <h2 className="param-group-label label">Modulator (Custom Patch)</h2>
        <div className="param-subgroup">
          <h3 className="label">Oscillator</h3>
          {[0, 1, 14].map((idx) => (
            <PortasoundSlider
              key={idx}
              {...p.params[idx]}
              value={p.values[idx]}
              savedValue={p.savedValues[idx]}
              handleParamChange={p.handleParamChange}
            />
          ))}
          <div className="button-column">
            {[3, 16, 18, 20, 22].map((idx) => (
              <PortasoundButton
                key={idx}
                {...p.params[idx]}
                value={p.values[idx]}
                handleParamChange={p.handleParamChange}
              />
            ))}
          </div>
        </div>
        <div className="param-subgroup">
          <h3 className="label">Envelope</h3>
          {[6, 8, 10, 12].map((idx) => (
            <PortasoundSlider
              key={idx}
              {...p.params[idx]}
              value={p.values[idx]}
              savedValue={p.savedValues[idx]}
              handleParamChange={p.handleParamChange}
            />
          ))}
        </div>
      </div>
    </>
  );
}
