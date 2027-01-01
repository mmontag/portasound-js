#include "fm_synth_engine.h"

#include <cstdint>

namespace
{

portasound::FmSynthEngine g_engine;

} // namespace

extern "C"
{

void synth_init(uint32_t sample_rate)
{
	g_engine.init(sample_rate);
}

void synth_reset()
{
	g_engine.reset();
}

void synth_set_chip(uint32_t chip_id)
{
	g_engine.setChip(chip_id);
}

void synth_load_bank_voice(uint32_t chip_id, uint32_t voice_idx, const uint8_t *values, uint32_t count)
{
	g_engine.loadBankVoice(chip_id, voice_idx, values, count);
}

uint32_t synth_load_rhythm_rom(const uint8_t *data, uint32_t size)
{
	return g_engine.loadRhythmRom(data, size) ? 1u : 0u;
}

void synth_program_change(uint32_t midi_ch, int32_t bank_voice_idx, int32_t transpose_semitones)
{
	g_engine.programChange(
		static_cast<uint8_t>(midi_ch),
		static_cast<int16_t>(bank_voice_idx),
		static_cast<int8_t>(transpose_semitones));
}

void synth_reset_programs()
{
	g_engine.resetPrograms();
}

void synth_set_patch(const uint8_t *values, uint32_t count)
{
	g_engine.setPatch(values, count);
}

void synth_set_param(uint32_t param_idx, uint32_t value)
{
	g_engine.setParam(param_idx, static_cast<uint8_t>(value & 0xFF));
}

void synth_write_reg(uint32_t chip_id, uint32_t addr, uint32_t data)
{
	g_engine.writeRawReg(chip_id, static_cast<uint16_t>(addr & 0xFFFF), static_cast<uint8_t>(data & 0xFF));
}

void synth_set_symphonic(uint32_t enabled)
{
	g_engine.setSymphonic(enabled != 0);
}

void synth_set_symphonic_rate(uint32_t value)
{
	g_engine.setSymphonicRate(static_cast<uint8_t>(value & 0xFF));
}

void synth_set_symphonic_depth(uint32_t value)
{
	g_engine.setSymphonicDepth(static_cast<uint8_t>(value & 0xFF));
}

void synth_set_unison(uint32_t enabled)
{
	g_engine.setUnison(enabled != 0);
}

void synth_set_unison_detune(uint32_t cents)
{
	g_engine.setUnisonDetune(static_cast<uint8_t>(cents & 0xFF));
}

void synth_set_portamento(uint32_t enabled)
{
	g_engine.setPortamento(enabled != 0);
}

void synth_set_portamento_time(uint32_t value)
{
	g_engine.setPortamentoTime(static_cast<uint8_t>(value & 0xFF));
}

void synth_note_on(uint32_t midi_ch, uint32_t note, uint32_t velocity)
{
	g_engine.noteOn(static_cast<uint8_t>(midi_ch), static_cast<uint8_t>(note), static_cast<uint8_t>(velocity));
}

void synth_note_off(uint32_t midi_ch, uint32_t note)
{
	g_engine.noteOff(static_cast<uint8_t>(midi_ch), static_cast<uint8_t>(note));
}

void synth_control_change(uint32_t midi_ch, uint32_t cc, uint32_t value)
{
	g_engine.controlChange(static_cast<uint8_t>(midi_ch), static_cast<uint8_t>(cc), static_cast<uint8_t>(value));
}

void synth_pitch_bend(uint32_t midi_ch, uint32_t lsb, uint32_t msb)
{
	g_engine.pitchBend(static_cast<uint8_t>(midi_ch), static_cast<uint8_t>(lsb), static_cast<uint8_t>(msb));
}

void synth_all_notes_off()
{
	g_engine.allNotesOff();
}

void synth_panic()
{
	g_engine.panic();
}

uint32_t synth_get_active_voices()
{
	return g_engine.getActiveVoiceCount();
}

void synth_render(float *out_left, float *out_right, uint32_t num_frames)
{
	g_engine.render(out_left, out_right, num_frames);
}

} // extern "C"
