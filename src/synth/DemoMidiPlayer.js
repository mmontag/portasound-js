import MIDIFile from 'midifile';

const SUBTYPE_NOTE_OFF = 0x8;
const SUBTYPE_NOTE_ON = 0x9;
const SUBTYPE_CONTROL_CHANGE = 0xb;
const SUBTYPE_PROGRAM_CHANGE = 0xc;
const SUBTYPE_CHANNEL_PRESSURE = 0xd;
const SUBTYPE_PITCH_BEND = 0xe;

const ONE_PARAM_SUBTYPES = new Set([SUBTYPE_PROGRAM_CHANGE, SUBTYPE_CHANNEL_PRESSURE]);
const TICK_INTERVAL_MS = 10;
const END_TAIL_MS = 400;

/**
 * Finds the timestamp (in ms) of the first playable Note On event so leading silence
 * can be trimmed while still firing preceding setup events (PC, CC7, CC10, etc.) at t = 0.
 */
export function findLeadingSilenceMs(events, { filterDrums = false, singleTimbre = false } = {}) {
  const skipDrums = Boolean(filterDrums || singleTimbre);
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.subtype === SUBTYPE_NOTE_ON && (ev.param2 || 0) > 0) {
      if (skipDrums && (ev.channel & 0x0f) === 9) continue;
      return Math.max(0, ev.playTime || 0);
    }
  }
  return 0;
}

/**
 * Returns true if the MIDI event list uses >= 2 melodic channels with >= 2 distinct GM programs.
 */
export function detectMultitimbral(events) {
  const activeChannels = new Set();
  const channelPrograms = new Map();

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const ch = ev.channel & 0x0f;
    if (ch === 9) continue;
    if (ev.subtype === SUBTYPE_PROGRAM_CHANGE) {
      if (!channelPrograms.has(ch)) {
        channelPrograms.set(ch, ev.param1 & 0x7f);
      }
    } else if (ev.subtype === SUBTYPE_NOTE_ON && (ev.param2 || 0) > 0) {
      activeChannels.add(ch);
    }
  }

  if (activeChannels.size < 2) return false;
  const distinctPrograms = new Set();
  for (const ch of activeChannels) {
    if (channelPrograms.has(ch)) {
      distinctPrograms.add(channelPrograms.get(ch));
    }
  }
  return distinctPrograms.size >= 2;
}

/**
 * Converts a midifile event into raw MIDI wire bytes, or null if unsupported/filtered.
 */
export function midiEventToBytes(
  event,
  { singleTimbre = false, filterDrums = false, allowProgramChange = undefined } = {}
) {
  const subtype = event.subtype;
  const channel = event.channel & 0x0f;
  const dropDrums = Boolean(filterDrums || singleTimbre);
  const keepProgramChange =
    allowProgramChange !== undefined ? Boolean(allowProgramChange) : !singleTimbre;

  if (dropDrums && channel === 9) return null;
  if (!keepProgramChange) {
    if (subtype === SUBTYPE_PROGRAM_CHANGE) return null;
    if (subtype === SUBTYPE_CONTROL_CHANGE && (event.param1 === 0 || event.param1 === 32)) {
      return null;
    }
  } else if (dropDrums && subtype === SUBTYPE_CONTROL_CHANGE && (event.param1 === 0 || event.param1 === 32)) {
    return null;
  }

  const status = ((subtype & 0x0f) << 4) | channel;
  const p1 = (event.param1 || 0) & 0x7f;

  if (ONE_PARAM_SUBTYPES.has(subtype)) {
    return [status, p1];
  }

  const p2 = (event.param2 || 0) & 0x7f;
  if (
    subtype === SUBTYPE_NOTE_OFF ||
    subtype === SUBTYPE_NOTE_ON ||
    subtype === SUBTYPE_CONTROL_CHANGE ||
    subtype === SUBTYPE_PITCH_BEND
  ) {
    return [status, p1, p2];
  }

  return null;
}

export function parseMidiArrayBuffer(arrayBuffer) {
  const midiFile = new MIDIFile(arrayBuffer);
  return midiFile.getMidiEvents();
}

export class DemoMidiPlayer {
  constructor({ onNoteOn, onNoteOff, onEnded } = {}) {
    this.target = null;
    this.filterDrums = true;
    this.allowProgramChange = false;
    this.onNoteOn = onNoteOn || null;
    this.onNoteOff = onNoteOff || null;
    this.onEnded = onEnded || null;

    this.events = [];
    this.position = 0;
    this.trimOffsetMs = 0;
    this.startTime = 0;
    this.timerId = null;
    this.endTimerId = null;
    this.playing = false;
    this.activeNotes = new Map(); // key: `${ch}:${note}` -> { ch, note }
  }

  setTarget(target, { singleTimbre = false, filterDrums = undefined, allowProgramChange = undefined } = {}) {
    if (this.playing) {
      this.stop();
    }
    this.target = target || null;
    this.filterDrums = filterDrums !== undefined ? Boolean(filterDrums) : Boolean(singleTimbre);
    this.allowProgramChange =
      allowProgramChange !== undefined ? Boolean(allowProgramChange) : !singleTimbre;
  }

  load(arrayBuffer) {
    this.stop();
    this.events = parseMidiArrayBuffer(arrayBuffer);
    this.position = 0;
    this.trimOffsetMs = 0;
    return this.events;
  }

  async loadUrl(url) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to load MIDI demo (${response.status})`);
    }
    const data = await response.arrayBuffer();
    return this.load(data);
  }

  play() {
    if (!this.target || this.events.length === 0) {
      return false;
    }
    this.stop();
    this.playing = true;
    this.position = 0;
    this.trimOffsetMs = findLeadingSilenceMs(this.events, { filterDrums: this.filterDrums });
    this.startTime = performance.now();
    this.tick();
    if (this.playing) {
      this.timerId = setInterval(() => this.tick(), TICK_INTERVAL_MS);
    }
    return true;
  }

  tick() {
    if (!this.playing || !this.target) return;

    const elapsed = performance.now() - this.startTime;
    while (this.position < this.events.length) {
      const ev = this.events[this.position];
      const effectiveTime = Math.max(0, (ev.playTime || 0) - this.trimOffsetMs);
      if (effectiveTime > elapsed) break;
      this.position++;

      const bytes = midiEventToBytes(ev, {
        filterDrums: this.filterDrums,
        allowProgramChange: this.allowProgramChange,
      });
      if (!bytes) continue;

      try {
        this.target.send(bytes);
      } catch (err) {
        console.warn('DemoMidiPlayer send failed:', err);
      }

      const statusType = bytes[0] & 0xf0;
      const ch = bytes[0] & 0x0f;
      const note = bytes[1];
      const vel = bytes[2] || 0;
      const key = `${ch}:${note}`;

      if (statusType === 0x90 && vel > 0) {
        this.activeNotes.set(key, { ch, note });
        if (this.onNoteOn) this.onNoteOn(note, vel, ch);
      } else if (statusType === 0x80 || (statusType === 0x90 && vel === 0)) {
        if (this.activeNotes.delete(key) && this.onNoteOff) {
          this.onNoteOff(note, ch);
        }
      }
    }

    if (this.position >= this.events.length) {
      if (this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
      this.endTimerId = setTimeout(() => {
        this.endTimerId = null;
        this.finish();
      }, END_TAIL_MS);
    }
  }

  finish() {
    if (!this.playing) return;
    this.releaseAllActiveNotes();
    this.playing = false;
    this.position = 0;
    if (this.onEnded) {
      this.onEnded();
    }
  }

  releaseAllActiveNotes() {
    for (const { ch, note } of this.activeNotes.values()) {
      if (this.target) {
        try {
          this.target.send([0x80 | ch, note, 0]);
        } catch {
          // Ignore output errors on cleanup
        }
      }
      if (this.onNoteOff) {
        this.onNoteOff(note, ch);
      }
    }
    this.activeNotes.clear();
    if (this.target && typeof this.target.allNotesOff === 'function') {
      this.target.allNotesOff();
    }
  }

  stop() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.endTimerId) {
      clearTimeout(this.endTimerId);
      this.endTimerId = null;
    }
    const wasPlaying = this.playing;
    this.playing = false;
    this.position = 0;
    this.releaseAllActiveNotes();
    return wasPlaying;
  }

  isPlaying() {
    return this.playing;
  }
}
