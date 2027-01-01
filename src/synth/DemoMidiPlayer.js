import MIDIFile from 'midifile';

const SUBTYPE_NOTE_OFF = 0x8;
const SUBTYPE_NOTE_ON = 0x9;
const SUBTYPE_CONTROL_CHANGE = 0xb;
const SUBTYPE_PROGRAM_CHANGE = 0xc;
const SUBTYPE_CHANNEL_PRESSURE = 0xd;
const SUBTYPE_PITCH_BEND = 0xe;

const ONE_PARAM_SUBTYPES = new Set([SUBTYPE_PROGRAM_CHANGE, SUBTYPE_CHANNEL_PRESSURE]);
const TICK_INTERVAL_MS = 20;
const AUDIO_LOOKAHEAD_SEC = 0.12;
const AUDIO_START_LEAD_SEC = 0.04;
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
 * Heuristically identifies the primary melody MIDI channel (0..15, excluding drums ch 9)
 * for a multitimbral MIDI event list, returning -1 if no melodic notes are present.
 */
export function detectLeadChannel(events) {
  const stats = new Map();

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const ch = ev.channel & 0x0f;
    if (ch === 9) continue;

    if (ev.subtype === SUBTYPE_PROGRAM_CHANGE) {
      let s = stats.get(ch);
      if (!s) {
        s = { ch, program: -1, noteCount: 0, pitchSum: 0, onsetTimes: new Set() };
        stats.set(ch, s);
      }
      if (s.program < 0) s.program = ev.param1 & 0x7f;
    } else if (ev.subtype === SUBTYPE_NOTE_ON && (ev.param2 || 0) > 0) {
      let s = stats.get(ch);
      if (!s) {
        s = { ch, program: -1, noteCount: 0, pitchSum: 0, onsetTimes: new Set() };
        stats.set(ch, s);
      }
      s.noteCount += 1;
      s.pitchSum += ev.param1 & 0x7f;
      s.onsetTimes.add(Math.round((ev.playTime || 0) / 10));
    }
  }

  const active = Array.from(stats.values()).filter((s) => s.noteCount > 0);
  if (active.length === 0) return -1;

  const substantive = active.filter((s) => s.noteCount >= 8);
  const pool = substantive.length > 0 ? substantive : active;
  const nonBass = pool.filter((s) => !(s.program >= 32 && s.program <= 39));
  const candidates = nonBass.length > 0 ? nonBass : pool;

  const programScore = (gm) => {
    if (gm < 0) return 0;
    if (gm >= 32 && gm <= 39) return -40; // Bass
    if ((gm >= 56 && gm <= 87) || gm === 40 || (gm >= 52 && gm <= 54)) return 20; // Brass/Reed/Pipe/Synth Lead/Violin/Voice
    if (gm >= 48 && gm <= 51) return -8; // String ensemble / pads
    if (gm >= 88 && gm <= 103) return -8; // Synth pads / FX
    if (gm >= 0 && gm <= 31) return 6; // Piano/Keys/Organ/Guitar
    return 0;
  };

  let bestCh = -1;
  let bestScore = -Infinity;
  for (const s of candidates) {
    const avgPitch = s.pitchSum / s.noteCount;
    const monoRatio = s.onsetTimes.size / s.noteCount;
    const activityBonus = Math.min(s.noteCount, 200) * 0.08;
    const ch0TieBreak = s.ch === 0 ? 2 : 0;
    const score =
      programScore(s.program) +
      (avgPitch - 55) * 0.8 +
      monoRatio * 24 +
      activityBonus +
      ch0TieBreak;
    if (score > bestScore) {
      bestScore = score;
      bestCh = s.ch;
    }
  }
  return bestCh;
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
    this.useAudioClock = false;
    this.startAudioTime = 0;
    this.lastScheduledAudioTime = 0;
    this.visualQueue = [];
    this.timerId = null;
    this.rafId = null;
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

    const audioNow =
      typeof this.target.getAudioTime === 'function' &&
      typeof this.target.sendAtAudioTime === 'function'
        ? this.target.getAudioTime()
        : null;

    if (typeof audioNow === 'number' && Number.isFinite(audioNow)) {
      this.useAudioClock = true;
      this.startAudioTime = audioNow + AUDIO_START_LEAD_SEC;
      this.lastScheduledAudioTime = this.startAudioTime;
    } else {
      this.useAudioClock = false;
      this.startTime = performance.now();
    }

    this.tick();
    if (this.playing) {
      this.timerId = setInterval(() => this.tick(), TICK_INTERVAL_MS);
      if (this.useAudioClock && typeof requestAnimationFrame === 'function') {
        this.scheduleVisualFrame();
      }
    }
    return true;
  }

  scheduleVisualFrame() {
    if (!this.playing || !this.useAudioClock) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.flushVisualQueue();
      if (this.playing && this.useAudioClock) {
        this.scheduleVisualFrame();
      }
    });
  }

  flushVisualQueue() {
    if (!this.useAudioClock || !this.target || this.visualQueue.length === 0) return;
    const now = this.target.getAudioTime();
    if (typeof now !== 'number' || !Number.isFinite(now)) return;

    while (this.visualQueue.length > 0 && this.visualQueue[0].atTime <= now) {
      const cue = this.visualQueue.shift();
      this.applyVisualNote(cue.isOn, cue.ch, cue.note, cue.vel);
    }
  }

  applyVisualNote(isOn, ch, note, vel) {
    const key = `${ch}:${note}`;
    if (isOn) {
      this.activeNotes.set(key, { ch, note });
      if (this.onNoteOn) this.onNoteOn(note, vel, ch);
    } else if (this.activeNotes.delete(key) && this.onNoteOff) {
      this.onNoteOff(note, ch);
    }
  }

  tick() {
    if (!this.playing || !this.target) return;

    if (this.useAudioClock) {
      const nowAudio = this.target.getAudioTime();
      if (typeof nowAudio !== 'number' || !Number.isFinite(nowAudio)) return;
      const horizonMs = (nowAudio - this.startAudioTime + AUDIO_LOOKAHEAD_SEC) * 1000;

      while (this.position < this.events.length) {
        const ev = this.events[this.position];
        const effectiveTime = Math.max(0, (ev.playTime || 0) - this.trimOffsetMs);
        if (effectiveTime > horizonMs) break;
        this.position++;

        const bytes = midiEventToBytes(ev, {
          filterDrums: this.filterDrums,
          allowProgramChange: this.allowProgramChange,
        });
        if (!bytes) continue;

        const eventAudioTime = this.startAudioTime + effectiveTime / 1000;
        if (eventAudioTime > this.lastScheduledAudioTime) {
          this.lastScheduledAudioTime = eventAudioTime;
        }

        try {
          this.target.sendAtAudioTime(bytes, eventAudioTime);
        } catch (err) {
          console.warn('DemoMidiPlayer sendAtAudioTime failed:', err);
        }

        const statusType = bytes[0] & 0xf0;
        const ch = bytes[0] & 0x0f;
        const note = bytes[1];
        const vel = bytes[2] || 0;

        if (statusType === 0x90 && vel > 0) {
          this.visualQueue.push({ atTime: eventAudioTime, isOn: true, ch, note, vel });
        } else if (statusType === 0x80 || (statusType === 0x90 && vel === 0)) {
          this.visualQueue.push({ atTime: eventAudioTime, isOn: false, ch, note, vel: 0 });
        }
      }

      this.flushVisualQueue();

      if (this.position >= this.events.length) {
        if (this.timerId) {
          clearInterval(this.timerId);
          this.timerId = null;
        }
        const remainingMs = Math.max(0, (this.lastScheduledAudioTime - nowAudio) * 1000);
        this.endTimerId = setTimeout(() => {
          this.endTimerId = null;
          this.finish();
        }, remainingMs + END_TAIL_MS);
      }
      return;
    }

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

      if (statusType === 0x90 && vel > 0) {
        this.applyVisualNote(true, ch, note, vel);
      } else if (statusType === 0x80 || (statusType === 0x90 && vel === 0)) {
        this.applyVisualNote(false, ch, note, 0);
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
    if (this.rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.endTimerId) {
      clearTimeout(this.endTimerId);
      this.endTimerId = null;
    }
    this.visualQueue.length = 0;
    if (this.target && typeof this.target.clearScheduled === 'function') {
      this.target.clearScheduled();
    }
    const wasPlaying = this.playing;
    this.playing = false;
    this.useAudioClock = false;
    this.position = 0;
    this.releaseAllActiveNotes();
    return wasPlaying;
  }

  isPlaying() {
    return this.playing;
  }
}
