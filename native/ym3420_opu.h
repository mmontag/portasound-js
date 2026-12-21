#ifndef PORTASOUND_YM3420_OPU_H
#define PORTASOUND_YM3420_OPU_H

#pragma once

#include <cstdint>
#include <string>

#include "ymfm.h"
#include "ymfm_fm.h"

namespace portasound
{

// Direct register layout for the Yamaha YM3420 (OPU) 12-voice, 2-operator FM core.
//
// Global registers:
//   0x000: LFO rate (0..255)
//   0x001: LFO PM depth (0..127)
//   0x002: LFO AM depth (0..127)
//   0x003: bits 1..0 = LFO waveform (0=saw, 1=square, 2=tri, 3=noise), bit 4 = LFO key sync
//
// Per-channel registers (ch = 0..11):
//   0x010 + ch: bit 7 = Key On (1=on, 0=off), bit 6 = Pan Left, bit 5 = Pan Right, bits 2..0 = Feedback (0..7)
//   0x020 + ch: bits 6..0 = Key Code (OPM/OPZ format: BBBNNNN)
//   0x030 + ch: bits 7..2 = Key Fraction (0..63)
//   0x040 + ch: bits 6..4 = LFO PM sensitivity (0..7), bits 1..0 = LFO AM sensitivity (0..3)
//
// Per-operator registers (op = 0..23; 0..11 = Modulator, 12..23 = Carrier):
//   0x060 + op: bits 7..4 = Fine Detune (sign+mag, bit 7=neg, bits 6..4=0..7), bits 3..0 = Multiplier (0..15)
//   0x080 + op: bits 6..0 = Total Level (0..127, 0.75 dB steps)
//   0x0A0 + op: bits 7..6 = Rate Key Scaling (0..3), bits 5..0 = Attack Rate (0..63)
//   0x0C0 + op: bit 7 = AM Enable, bit 6 = Coarse Detune Enable, bits 5..0 = Decay 1 Rate (0..63)
//   0x0E0 + op: bits 7..6 = Waveform (0..3: Sine, Sin^2, Half-Sine, Half-Sin^2), bits 5..0 = Decay 2 Rate (0..63)
//   0x100 + op: bits 7..4 = Decay 1 Level / Sustain (0..15), bits 3..0 = Release Rate (0..15)
class opu_registers : public ymfm::fm_registers_base
{
	static constexpr uint32_t LFO_WAVEFORM_LENGTH = 256;

public:
	static constexpr uint32_t OUTPUTS = 2;
	static constexpr uint32_t CHANNELS = 12;
	static constexpr uint32_t ALL_CHANNELS = (1u << CHANNELS) - 1u;
	static constexpr uint32_t OPERATORS = CHANNELS * 2;
	static constexpr uint32_t WAVEFORMS = 4;
	static constexpr uint32_t REGISTERS = 0x120;
	static constexpr uint32_t DEFAULT_PRESCALE = 2;
	static constexpr uint32_t EG_CLOCK_DIVIDER = 3;
	static constexpr uint32_t CSM_TRIGGER_MASK = 0;
	static constexpr uint32_t REG_MODE = 0x004;
	static constexpr uint8_t STATUS_TIMERA = 0x01;
	static constexpr uint8_t STATUS_TIMERB = 0x02;
	static constexpr uint8_t STATUS_BUSY = 0x80;
	static constexpr uint8_t STATUS_IRQ = 0;

	opu_registers();

	void reset();
	void save_restore(ymfm::ymfm_saved_state &state);

	static constexpr uint32_t channel_offset(uint32_t chnum) { return chnum; }
	static constexpr uint32_t operator_offset(uint32_t opnum) { return opnum; }

	struct operator_mapping
	{
		uint32_t chan[CHANNELS];
	};
	void operator_map(operator_mapping &dest) const;

	bool write(uint16_t index, uint8_t data, uint32_t &chan, uint32_t &opmask);
	int32_t clock_noise_and_lfo();
	uint32_t lfo_am_offset(uint32_t choffs) const;
	uint32_t noise_state() const { return m_noise_state; }
	void cache_operator_data(uint32_t choffs, uint32_t opoffs, ymfm::opdata_cache &cache);
	uint32_t compute_phase_step(uint32_t choffs, uint32_t opoffs, ymfm::opdata_cache const &cache, int32_t lfo_raw_pm);
	std::string log_keyon(uint32_t choffs, uint32_t opoffs);

	// System-wide registers
	uint32_t timer_a_value() const { return 0; }
	uint32_t timer_b_value() const { return 0; }
	uint32_t csm() const { return 0; }
	uint32_t reset_timer_b() const { return 0; }
	uint32_t reset_timer_a() const { return 0; }
	uint32_t enable_timer_b() const { return 0; }
	uint32_t enable_timer_a() const { return 0; }
	uint32_t load_timer_b() const { return 0; }
	uint32_t load_timer_a() const { return 0; }

	uint32_t lfo_rate() const { return byte(0x000, 0, 8); }
	uint32_t lfo_pm_depth() const { return byte(0x001, 0, 7); }
	uint32_t lfo_am_depth() const { return byte(0x002, 0, 7); }
	uint32_t lfo_waveform() const { return byte(0x003, 0, 2); }
	uint32_t lfo_sync() const { return byte(0x003, 4, 1); }

	// Per-channel registers
	uint32_t ch_output_any(uint32_t choffs) const { return byte(0x010, 5, 2, choffs); }
	uint32_t ch_output_0(uint32_t choffs) const { return byte(0x010, 6, 1, choffs); }
	uint32_t ch_output_1(uint32_t choffs) const { return byte(0x010, 5, 1, choffs); }
	uint32_t ch_output_2(uint32_t choffs) const { (void)choffs; return 0; }
	uint32_t ch_output_3(uint32_t choffs) const { (void)choffs; return 0; }
	uint32_t ch_key_on(uint32_t choffs) const { return byte(0x010, 7, 1, choffs); }
	uint32_t ch_feedback(uint32_t choffs) const { return byte(0x010, 0, 3, choffs); }
	uint32_t ch_algorithm(uint32_t choffs) const { (void)choffs; return 0; } // Series 2-op FM: Mod -> Car
	uint32_t ch_block_freq(uint32_t choffs) const { return word(0x020, 0, 7, 0x030, 2, 6, choffs); }
	uint32_t ch_lfo_pm_sens(uint32_t choffs) const { return byte(0x040, 4, 3, choffs); }
	uint32_t ch_lfo_am_sens(uint32_t choffs) const { return byte(0x040, 0, 2, choffs); }

	// Per-operator registers
	uint32_t op_fine_detune(uint32_t opoffs) const { return byte(0x060, 4, 4, opoffs); }
	uint32_t op_multiple(uint32_t opoffs) const { return byte(0x060, 0, 4, opoffs); }
	uint32_t op_total_level(uint32_t opoffs) const { return byte(0x080, 0, 7, opoffs); }
	uint32_t op_ksr(uint32_t opoffs) const { return byte(0x0A0, 6, 2, opoffs); }
	uint32_t op_attack_rate(uint32_t opoffs) const { return byte(0x0A0, 0, 6, opoffs); }
	uint32_t op_lfo_am_enable(uint32_t opoffs) const { return byte(0x0C0, 7, 1, opoffs); }
	uint32_t op_coarse_detune(uint32_t opoffs) const { return byte(0x0C0, 6, 1, opoffs); }
	uint32_t op_decay1_rate(uint32_t opoffs) const { return byte(0x0C0, 0, 6, opoffs); }
	uint32_t op_waveform(uint32_t opoffs) const { return byte(0x0E0, 6, 2, opoffs); }
	uint32_t op_decay2_rate(uint32_t opoffs) const { return byte(0x0E0, 0, 6, opoffs); }
	uint32_t op_sustain_level(uint32_t opoffs) const { return byte(0x100, 4, 4, opoffs); }
	uint32_t op_release_rate(uint32_t opoffs) const { return byte(0x100, 0, 4, opoffs); }

protected:
	uint32_t byte(uint32_t offset, uint32_t start, uint32_t count, uint32_t extra_offset = 0) const
	{
		return ymfm::bitfield(m_regdata[offset + extra_offset], start, count);
	}

	uint32_t word(uint32_t offset1, uint32_t start1, uint32_t count1,
	              uint32_t offset2, uint32_t start2, uint32_t count2, uint32_t extra_offset = 0) const
	{
		return (byte(offset1, start1, count1, extra_offset) << count2) |
		       byte(offset2, start2, count2, extra_offset);
	}

	uint32_t m_lfo_counter;
	uint32_t m_noise_lfsr;
	uint8_t m_noise_state;
	uint8_t m_lfo_am;
	uint8_t m_regdata[REGISTERS];
	int16_t m_lfo_waveform[4][LFO_WAVEFORM_LENGTH];
	uint16_t m_waveform[WAVEFORMS][WAVEFORM_LENGTH];
};

class ym3420
{
public:
	using fm_engine = ymfm::fm_engine_base<opu_registers>;
	static constexpr uint32_t OUTPUTS = fm_engine::OUTPUTS;
	static constexpr uint32_t CHANNELS = fm_engine::CHANNELS;
	using output_data = fm_engine::output_data;

	explicit ym3420(ymfm::ymfm_interface &intf);

	void reset();
	void write_reg(uint16_t addr, uint8_t data);
	void generate(output_data *output, uint32_t numsamples = 1);
	uint32_t active_channels() const { return m_active_channels; }
	bool is_channel_active(uint32_t ch) const { return (m_active_channels & (1u << ch)) != 0; }

private:
	fm_engine m_fm;
	uint32_t m_active_channels;
};

} // namespace portasound

#endif // PORTASOUND_YM3420_OPU_H
