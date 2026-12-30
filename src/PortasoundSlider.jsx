import React, { PureComponent } from 'react';

const TRANSIENT_BUBBLE_MS = 900;

class PortasoundSlider extends PureComponent {
  constructor(props) {
    super(props);
    this.inputRef = React.createRef();
    this.hideTimer = null;
    this.state = {
      isDragging: false,
      showTransient: false,
    };
  }

  componentDidMount() {
    this.inputRef.current.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  componentWillUnmount() {
    this.inputRef.current.removeEventListener('wheel', this.handleWheel, { passive: false });
    this.clearHideTimer();
    this.detachPointerEnd();
  }

  clearHideTimer = () => {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  };

  attachPointerEnd = () => {
    window.addEventListener('pointerup', this.handlePointerEnd);
    window.addEventListener('pointercancel', this.handlePointerEnd);
  };

  detachPointerEnd = () => {
    window.removeEventListener('pointerup', this.handlePointerEnd);
    window.removeEventListener('pointercancel', this.handlePointerEnd);
  };

  showMomentarily = () => {
    this.clearHideTimer();
    if (!this.state.showTransient) {
      this.setState({ showTransient: true });
    }
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      this.setState({ showTransient: false });
    }, TRANSIENT_BUBBLE_MS);
  };

  handlePointerDown = (e) => {
    if (e.button !== 0) return;
    this.clearHideTimer();
    this.attachPointerEnd();
    this.setState({ isDragging: true, showTransient: false });
  };

  handleContextMenu = (e) => {
    e.preventDefault();
    const { idx, savedValue, defaultValue, handleParamChange } = this.props;
    const resetValue = savedValue !== undefined ? savedValue : defaultValue;
    if (resetValue !== undefined) {
      handleParamChange(idx, resetValue);
      this.showMomentarily();
    }
  };

  handlePointerEnd = () => {
    this.detachPointerEnd();
    if (this.state.isDragging) {
      this.setState({ isDragging: false });
    }
  };

  handleChange = (e) => {
    const { idx, handleParamChange } = this.props;
    handleParamChange(idx, e.target.value);
    if (!this.state.isDragging) {
      this.showMomentarily();
    }
  };

  handleWheel = (e) => {
    e.preventDefault();
    const { idx, value, range, handleParamChange } = this.props;
    const delta = range > 16 ?
      Math.floor(e.deltaY / 4) : // Use wheel acceleration
      e.deltaY > 0 ? 1 : -1;     // Use 1 / -1
    handleParamChange(idx, value - delta);
    this.showMomentarily();
  };

  render() {
    const { value, range, name, shortName, idx, label, formatValue } = this.props;
    const { isDragging, showTransient } = this.state;
    const showBubble = isDragging || showTransient;
    const ratio = range > 1 ? value / (range - 1) : 0;
    const displayValue = formatValue ? formatValue(value) : value;

    let ticks;
    if (range === 100) ticks = 11;
    else if (range === 128) ticks = 9;
    else if (range === 64) ticks = 9;
    else if (range === 32) ticks = 17;
    else if (range > 32) ticks = 8;
    else ticks = range;

    return (
      <div key={'vert' + idx} className='vertical-slider-with-label' title={name}>
        <div className='label'>{ label || shortName}</div>
        <div className='vertical-slider' onContextMenu={this.handleContextMenu}>
          <div className='range-container'>
            <input type='range' min='0' max={range - 1}
                   value={value}
                   ref={this.inputRef}
                   onPointerDown={this.handlePointerDown}
                   onChange={this.handleChange}/>
            <div className='ticks'>
              {[...Array(ticks)].map((_, i) => <span key={i} className='tick'/>)}
              {showBubble && (
                <span
                  className='slider-value-bubble'
                  style={{ left: `${ratio * 100}%` }}
                >
                  {displayValue}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }
}

export default PortasoundSlider;
