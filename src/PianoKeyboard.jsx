import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './PianoKeyboard.css';

const COLLAPSED_STORAGE_KEY = 'portasound_keyboard_collapsed';
const NUM_OCTAVES = 3;
const TOTAL_KEYS = NUM_OCTAVES * 12 + 1; // 37 keys (3 octaves + top C)
const MIN_BASE_OCTAVE = 1;
const MAX_BASE_OCTAVE = 5;
const DEFAULT_BASE_OCTAVE = 3; // Displays C3..C6; QWERTY maps to middle octave C4..F5

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);

// Physical key codes -> semitone offset from QWERTY root (baseOctave + 1)
const QWERTY_CODE_TO_SEMITONE = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11,
  KeyK: 12,
  KeyO: 13,
  KeyL: 14,
  KeyP: 15,
  Semicolon: 16,
  Quote: 17,
};

const SEMITONE_TO_LABEL = [
  'A', 'W', 'S', 'E', 'D', 'F', 'T', 'G', 'Y', 'H', 'U', 'J', 'K', 'O', 'L', 'P', ';', "'",
];

function formatMidiNote(midi) {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}

function shouldIgnoreKeyEvent(event) {
  if (event.metaKey || event.ctrlKey || event.altKey) return true;
  if (document.querySelector('dialog[open]')) return true;

  const target = event.target;
  if (!target || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;

  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT' && target.type !== 'range') return true;
  return false;
}

function loadCollapsedPreference() {
  try {
    return localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function PianoKeyboard({
  deviceLabel,
  isBuiltinSynth,
  externalActiveNotes,
  demoActiveNotes,
  onNoteOn,
  onNoteOff,
  onSustainChange,
  onAllNotesOff,
}) {
  const [baseOctave, setBaseOctave] = useState(DEFAULT_BASE_OCTAVE);
  const [collapsed, setCollapsed] = useState(loadCollapsedPreference);
  const [sustainLatched, setSustainLatched] = useState(false);
  const [sustainSpaceHeld, setSustainSpaceHeld] = useState(false);
  const [userActiveNotes, setUserActiveNotes] = useState(() => new Set());

  const dockRef = useRef(null);
  const qwertyNotesRef = useRef(new Map()); // code -> midiNote
  const pointerNotesRef = useRef(new Map()); // pointerId -> midiNote
  const sustainLatchedRef = useRef(sustainLatched);
  const sustainSpaceRef = useRef(sustainSpaceHeld);
  sustainLatchedRef.current = sustainLatched;
  sustainSpaceRef.current = sustainSpaceHeld;

  const callbacksRef = useRef({ onNoteOn, onNoteOff, onSustainChange, onAllNotesOff });
  callbacksRef.current = { onNoteOn, onNoteOff, onSustainChange, onAllNotesOff };

  const baseMidi = (baseOctave + 1) * 12; // e.g. baseOctave 3 -> MIDI 48 (C3)
  const qwertyBaseMidi = (baseOctave + 2) * 12; // Middle octave on the 3-octave bed (C4 = 60)

  const syncUserActiveNotes = useCallback(() => {
    const next = new Set();
    for (const note of qwertyNotesRef.current.values()) next.add(note);
    for (const note of pointerNotesRef.current.values()) next.add(note);
    setUserActiveNotes(next);
  }, []);

  const triggerNoteOn = useCallback((note, velocity = 105) => {
    if (callbacksRef.current.onNoteOn) {
      callbacksRef.current.onNoteOn(note, velocity);
    }
  }, []);

  const triggerNoteOff = useCallback((note) => {
    // Only emit noteOff if neither QWERTY nor another pointer is still holding this exact note
    for (const held of qwertyNotesRef.current.values()) {
      if (held === note) return;
    }
    for (const held of pointerNotesRef.current.values()) {
      if (held === note) return;
    }
    if (callbacksRef.current.onNoteOff) {
      callbacksRef.current.onNoteOff(note);
    }
  }, []);

  const releaseAllQwertyNotes = useCallback(() => {
    if (qwertyNotesRef.current.size === 0) return;
    const notes = Array.from(qwertyNotesRef.current.values());
    qwertyNotesRef.current.clear();
    for (const note of notes) {
      triggerNoteOff(note);
    }
    syncUserActiveNotes();
  }, [syncUserActiveNotes, triggerNoteOff]);

  const releaseAllPointerNotes = useCallback(() => {
    if (pointerNotesRef.current.size === 0) return;
    const notes = Array.from(pointerNotesRef.current.values());
    pointerNotesRef.current.clear();
    for (const note of notes) {
      triggerNoteOff(note);
    }
    syncUserActiveNotes();
  }, [syncUserActiveNotes, triggerNoteOff]);

  const updateEffectiveSustain = useCallback((latched, spaceHeld) => {
    if (callbacksRef.current.onSustainChange) {
      callbacksRef.current.onSustainChange(Boolean(latched || spaceHeld));
    }
  }, []);

  const shiftOctave = useCallback(
    (delta) => {
      releaseAllQwertyNotes();
      setBaseOctave((prev) => Math.min(Math.max(prev + delta, MIN_BASE_OCTAVE), MAX_BASE_OCTAVE));
    },
    [releaseAllQwertyNotes]
  );

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage failures
      }
      return next;
    });
  }, []);

  const toggleSustainLatch = useCallback(() => {
    setSustainLatched((prev) => {
      const next = !prev;
      updateEffectiveSustain(next, sustainSpaceRef.current);
      return next;
    });
  }, [updateEffectiveSustain]);

  const handlePanic = useCallback(() => {
    qwertyNotesRef.current.clear();
    pointerNotesRef.current.clear();
    setUserActiveNotes(new Set());
    setSustainLatched(false);
    setSustainSpaceHeld(false);
    updateEffectiveSustain(false, false);
    if (callbacksRef.current.onAllNotesOff) {
      callbacksRef.current.onAllNotesOff();
    }
  }, [updateEffectiveSustain]);

  // Keep --keyboard-height CSS variable synced with actual dock height so body/scroll padding stays exact
  useEffect(() => {
    const el = dockRef.current;
    if (!el) return;

    const applyHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      document.documentElement.style.setProperty('--keyboard-height', `${h}px`);
    };

    applyHeight();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(applyHeight);
      ro.observe(el);
      return () => {
        ro.disconnect();
        document.documentElement.style.removeProperty('--keyboard-height');
      };
    }

    window.addEventListener('resize', applyHeight);
    return () => {
      window.removeEventListener('resize', applyHeight);
      document.documentElement.style.removeProperty('--keyboard-height');
    };
  }, [collapsed]);

  // Global pointer release so dragging off keys never leaves stuck notes
  useEffect(() => {
    const handlePointerEnd = (e) => {
      const note = pointerNotesRef.current.get(e.pointerId);
      if (note === undefined) return;
      pointerNotesRef.current.delete(e.pointerId);
      triggerNoteOff(note);
      syncUserActiveNotes();
    };

    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    return () => {
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [syncUserActiveNotes, triggerNoteOff]);

  // QWERTY keyboard playing + octave shift + momentary sustain + window blur cleanup
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.repeat || shouldIgnoreKeyEvent(e)) return;

      if (e.code === 'KeyZ') {
        e.preventDefault();
        shiftOctave(-1);
        return;
      }
      if (e.code === 'KeyX') {
        e.preventDefault();
        shiftOctave(1);
        return;
      }

      if (e.code === 'Space') {
        // Only treat Space as momentary sustain when not focused on an interactive button/control
        const active = document.activeElement;
        const onControl =
          active &&
          active !== document.body &&
          ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A'].includes(active.tagName);
        if (!onControl) {
          e.preventDefault();
          if (!sustainSpaceRef.current) {
            setSustainSpaceHeld(true);
            updateEffectiveSustain(sustainLatchedRef.current, true);
          }
        }
        return;
      }

      const semitone = QWERTY_CODE_TO_SEMITONE[e.code];
      if (semitone === undefined) return;
      if (qwertyNotesRef.current.has(e.code)) return;

      const note = qwertyBaseMidi + semitone;
      if (note < 0 || note > 127) return;

      e.preventDefault();
      qwertyNotesRef.current.set(e.code, note);
      triggerNoteOn(note, 105);
      syncUserActiveNotes();
    };

    const handleKeyUp = (e) => {
      if (e.code === 'Space' && sustainSpaceRef.current) {
        setSustainSpaceHeld(false);
        updateEffectiveSustain(sustainLatchedRef.current, false);
        return;
      }

      const note = qwertyNotesRef.current.get(e.code);
      if (note === undefined) return;
      qwertyNotesRef.current.delete(e.code);
      triggerNoteOff(note);
      syncUserActiveNotes();
    };

    const handleBlur = () => {
      releaseAllQwertyNotes();
      releaseAllPointerNotes();
      if (sustainSpaceRef.current) {
        setSustainSpaceHeld(false);
        updateEffectiveSustain(sustainLatchedRef.current, false);
      }
    };

    const handleVisibility = () => {
      if (document.hidden) handleBlur();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    qwertyBaseMidi,
    releaseAllPointerNotes,
    releaseAllQwertyNotes,
    shiftOctave,
    syncUserActiveNotes,
    triggerNoteOff,
    triggerNoteOn,
    updateEffectiveSustain,
  ]);

  const { whiteKeys, blackKeys } = useMemo(() => {
    const whites = [];
    const blacks = [];
    let whiteIndex = 0;

    for (let i = 0; i < TOTAL_KEYS; i++) {
      const midi = baseMidi + i;
      const semi = midi % 12;
      const isBlack = BLACK_SEMITONES.has(semi);
      const qwertyOffset = midi - qwertyBaseMidi;
      const qwertyLabel =
        qwertyOffset >= 0 && qwertyOffset < SEMITONE_TO_LABEL.length
          ? SEMITONE_TO_LABEL[qwertyOffset]
          : '';
      const noteName = formatMidiNote(midi);

      if (isBlack) {
        blacks.push({
          midi,
          noteName,
          qwertyLabel,
          whiteIndexBefore: whiteIndex - 1,
        });
      } else {
        whites.push({
          midi,
          noteName,
          isC: semi === 0,
          qwertyLabel,
          whiteIndex,
        });
        whiteIndex++;
      }
    }

    return { whiteKeys: whites, blackKeys: blacks };
  }, [baseMidi, qwertyBaseMidi]);

  const handleKeyPointerDown = (midi, e) => {
    e.preventDefault();
    const prev = pointerNotesRef.current.get(e.pointerId);
    if (prev !== undefined && prev !== midi) {
      pointerNotesRef.current.delete(e.pointerId);
      triggerNoteOff(prev);
    }
    pointerNotesRef.current.set(e.pointerId, midi);
    triggerNoteOn(midi, 108);
    syncUserActiveNotes();
  };

  const handleKeyPointerEnter = (midi, e) => {
    if ((e.buttons & 1) === 0 && !pointerNotesRef.current.has(e.pointerId)) return;
    const prev = pointerNotesRef.current.get(e.pointerId);
    if (prev === midi) return;
    if (prev !== undefined) {
      pointerNotesRef.current.delete(e.pointerId);
      triggerNoteOff(prev);
    }
    pointerNotesRef.current.set(e.pointerId, midi);
    triggerNoteOn(midi, 105);
    syncUserActiveNotes();
  };

  const sustainActive = sustainLatched || sustainSpaceHeld;
  const rangeLabel = `${formatMidiNote(baseMidi)}–${formatMidiNote(baseMidi + TOTAL_KEYS - 1)}`;

  return (
    <section
      ref={dockRef}
      className={`piano-dock ${collapsed ? 'collapsed' : ''}`.trim()}
      aria-label="On-screen synthesizer keyboard"
    >
      <div className="piano-toolbar">
        <div className="piano-toolbar-group piano-status">
          <span
            className={`piano-status-dot ${isBuiltinSynth ? 'builtin' : 'midi'}`}
            aria-hidden="true"
          />
          <span className="piano-device-label">{deviceLabel}</span>
          <span className="piano-qwerty-hint">
            QWERTY: A–&apos; ({formatMidiNote(qwertyBaseMidi)}–{formatMidiNote(qwertyBaseMidi + 17)}) &middot; Z/X: Oct
          </span>
        </div>

        <div className="piano-toolbar-group piano-controls">
          <button
            type="button"
            className="piano-btn"
            onClick={() => shiftOctave(-1)}
            disabled={baseOctave <= MIN_BASE_OCTAVE}
            title="Shift keyboard down one octave (Z)"
            aria-label="Octave down"
          >
            Oct &minus;
          </button>
          <span className="piano-octave-readout" aria-live="polite">
            {rangeLabel}
          </span>
          <button
            type="button"
            className="piano-btn"
            onClick={() => shiftOctave(1)}
            disabled={baseOctave >= MAX_BASE_OCTAVE}
            title="Shift keyboard up one octave (X)"
            aria-label="Octave up"
          >
            Oct +
          </button>

          <button
            type="button"
            className={`piano-btn ${sustainActive ? 'active' : ''}`.trim()}
            onClick={toggleSustainLatch}
            aria-pressed={sustainActive}
            title="Toggle sustain pedal (hold Space)"
          >
            <span className={`button-lamp ${sustainActive ? 'on' : 'off'}`} aria-hidden="true" />
            Sustain
          </button>

          <button
            type="button"
            className="piano-btn"
            onClick={handlePanic}
            title="Silence all active notes"
          >
            All Off
          </button>

          <button
            type="button"
            className="piano-btn piano-collapse-btn"
            onClick={toggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Show keyboard' : 'Hide keyboard'}
          >
            {collapsed ? 'Show Keys' : 'Hide Keys'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div
          className="piano-keybed-scroll"
          role="region"
          tabIndex={0}
          aria-label={`Piano keyboard ${rangeLabel}`}
        >
          <div className="piano-keys" style={{ '--white-count': whiteKeys.length }}>
            {whiteKeys.map((key) => {
              const isUser =
                userActiveNotes.has(key.midi) ||
                (externalActiveNotes && externalActiveNotes.has(key.midi));
              const isDemo = demoActiveNotes && demoActiveNotes.has(key.midi);
              const stateClass = isUser ? 'active-user' : isDemo ? 'active-demo' : '';
              return (
                <button
                  key={key.midi}
                  type="button"
                  tabIndex={-1}
                  className={`piano-key white ${stateClass}`.trim()}
                  aria-label={key.noteName}
                  onPointerDown={(e) => handleKeyPointerDown(key.midi, e)}
                  onPointerEnter={(e) => handleKeyPointerEnter(key.midi, e)}
                >
                  {key.qwertyLabel && <span className="key-qwerty">{key.qwertyLabel}</span>}
                  {key.isC && <span className="key-note">{key.noteName}</span>}
                </button>
              );
            })}

            {blackKeys.map((key) => {
              const isUser =
                userActiveNotes.has(key.midi) ||
                (externalActiveNotes && externalActiveNotes.has(key.midi));
              const isDemo = demoActiveNotes && demoActiveNotes.has(key.midi);
              const stateClass = isUser ? 'active-user' : isDemo ? 'active-demo' : '';
              const leftPct = ((key.whiteIndexBefore + 1) / whiteKeys.length) * 100;
              return (
                <button
                  key={key.midi}
                  type="button"
                  tabIndex={-1}
                  className={`piano-key black ${stateClass}`.trim()}
                  style={{ left: `${leftPct}%` }}
                  aria-label={key.noteName}
                  onPointerDown={(e) => handleKeyPointerDown(key.midi, e)}
                  onPointerEnter={(e) => handleKeyPointerEnter(key.midi, e)}
                >
                  {key.qwertyLabel && <span className="key-qwerty">{key.qwertyLabel}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

export default PianoKeyboard;
