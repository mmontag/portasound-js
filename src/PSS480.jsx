import PortasoundSlider from './PortasoundSlider';
import PortasoundButton from './PortasoundButton';
import { ChorusSubgroup } from './ChorusSubgroup';
import { PortaTimeSlider, PortamentoButton } from './PortamentoControls';
import React from 'react';

export function PSS480(p) {
  return <>
    <div className="param-group">
      <h2 className="param-group-label label">Global</h2>
      <div className="param-subgroup">
        <h3 className="label">&nbsp;</h3>
        {[0, 29].map(idx =>
          <PortasoundSlider key={idx} {...p.params[idx]} value={p.values[idx]} savedValue={p.savedValues[idx]} handleParamChange={p.handleParamChange}/>
        )}
        <PortaTimeSlider portamento={p.portamento} onPortamentoChange={p.onPortamentoChange} />
        <div className="button-column">
          <PortasoundButton {...p.params[35]} value={p.values[35]} handleParamChange={p.handleParamChange}/>
          <PortamentoButton portamento={p.portamento} onPortamentoChange={p.onPortamentoChange} />
          <PortasoundButton {...p.params[36]} value={p.values[36]} handleParamChange={p.handleParamChange}/>
        </div>
      </div>
      <div className="param-subgroup">
        <h3 className="label">Low Freq Oscillator</h3>
        {[30, 31, 34].map(idx =>
          <PortasoundSlider key={idx} {...p.params[idx]} value={p.values[idx]} savedValue={p.savedValues[idx]} handleParamChange={p.handleParamChange}/>
        )}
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
      <h2 className="param-group-label label">Carrier</h2>
      <div className="param-subgroup">
        <h3 className="label">Oscillator</h3>
        {[6, 4, 2, 22].map(idx =>
          <PortasoundSlider {...p.params[idx]} value={p.values[idx]} savedValue={p.savedValues[idx]} handleParamChange={p.handleParamChange}/>
        )}
        <div className="button-column">
          {[16, 18].map(idx => <>
            <PortasoundButton {...p.params[idx]} value={p.values[idx]} handleParamChange={p.handleParamChange}/>
          </>)}
        </div>
      </div>
      <div className="param-subgroup">
        <h3 className="label">Envelope</h3>
        {[14, 20, 26, 24, 28, 33].map(idx =>
          <PortasoundSlider {...p.params[idx]} value={p.values[idx]} savedValue={p.savedValues[idx]} handleParamChange={p.handleParamChange}/>
        )}
      </div>
      <div className="param-subgroup">
        <h3 className="label">Key Scaling</h3>
        {[10, 9, 12].map(idx =>
          <PortasoundSlider {...p.params[idx]} value={p.values[idx]} savedValue={p.savedValues[idx]} handleParamChange={p.handleParamChange}/>
        )}
      </div>
    </div>
    <div className="param-group">
      <h2 className="param-group-label label">Modulator</h2>
      <div className="param-subgroup">
        <h3 className="label">Oscillator</h3>
        {[5, 3, 1, 21].map(idx =>
          <PortasoundSlider {...p.params[idx]} value={p.values[idx]} savedValue={p.savedValues[idx]} handleParamChange={p.handleParamChange}/>
        )}
        <div className="button-column">
          {[15, 17].map(idx => <>
            <PortasoundButton {...p.params[idx]} value={p.values[idx]} handleParamChange={p.handleParamChange}/>
          </>)}
        </div>
      </div>
      <div className="param-subgroup">
        <h3 className="label">Envelope</h3>
        {[13, 19, 25, 23, 27, 32].map(idx =>
          <PortasoundSlider {...p.params[idx]} value={p.values[idx]} savedValue={p.savedValues[idx]} handleParamChange={p.handleParamChange}/>
        )}
      </div>
      <div className="param-subgroup">
        <h3 className="label">Key Scaling</h3>
        {[8, 7, 11].map(idx =>
          <PortasoundSlider {...p.params[idx]} value={p.values[idx]} savedValue={p.savedValues[idx]} handleParamChange={p.handleParamChange}/>
        )}
      </div>
    </div>
  </>;
}
