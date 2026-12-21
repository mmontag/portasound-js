#include "ym3420_opu.h"

#include <algorithm>
#include <cstdio>

#include "ymfm_fm.ipp"

namespace portasound
{

opu_registers::opu_registers()
	: m_lfo_counter(0),
	  m_noise_lfsr(1),
	  m_noise_state(0),
	  m_lfo_am(0)
{
	std::fill_n(&m_regdata[0], REGISTERS, uint8_t(0));

	// YM3420 (OPU) 4 operator waveforms (SIN TBL 0..3):
	//   0: Sine
	//   1: Squared sine (sin^2; 2x log attenuation in Yamaha log-sin table)
	//   2: Half-wave sine (negative half muted)
	//   3: Half-wave squared sine
	for (uint32_t index = 0; index < WAVEFORM_LENGTH; index++)
		m_waveform[0][index] = ymfm::abs_sin_attenuation(index) | (ymfm::bitfield(index, 9) << 15);

	uint16_t const zeroval = m_waveform[0][0];
	for (uint32_t index = 0; index < WAVEFORM_LENGTH; index++)
		m_waveform[1][index] = std::min<uint16_t>(2 * (m_waveform[0][index] & 0x7fff), zeroval) | (ymfm::bitfield(index, 9) << 15);

	for (uint32_t index = 0; index < WAVEFORM_LENGTH; index++)
	{
		m_waveform[2][index] = ymfm::bitfield(index, 9) ? zeroval : m_waveform[0][index];
		m_waveform[3][index] = ymfm::bitfield(index, 9) ? zeroval : m_waveform[1][index];
	}

	// LFO waveforms (matching OPM/OPZ: AM in low 8 bits, signed PM in upper 8 bits)
	for (uint32_t index = 0; index < LFO_WAVEFORM_LENGTH; index++)
	{
		// 0: Sawtooth
		uint8_t am = static_cast<uint8_t>(index ^ 0xff);
		uint8_t pm = static_cast<uint8_t>(index);
		m_lfo_waveform[0][index] = static_cast<int16_t>(am | (pm << 8));

		// 1: Square
		am = ymfm::bitfield(index, 7) ? 0x00 : 0xff;
		pm = static_cast<uint8_t>(am ^ 0x80);
		m_lfo_waveform[1][index] = static_cast<int16_t>(am | (pm << 8));

		// 2: Triangle
		am = static_cast<uint8_t>(ymfm::bitfield(index, 7) ? (index << 1) : ((index ^ 0xff) << 1));
		pm = static_cast<uint8_t>(ymfm::bitfield(index, 6) ? am : ~am);
		m_lfo_waveform[2][index] = static_cast<int16_t>(am | (pm << 8));

		// 3: Noise (updated dynamically)
		m_lfo_waveform[3][index] = 0;
	}
}

void opu_registers::reset()
{
	std::fill_n(&m_regdata[0], REGISTERS, uint8_t(0));
	m_lfo_counter = 0;
	m_noise_lfsr = 1;
	m_noise_state = 0;
	m_lfo_am = 0;

	// Default stereo output enabled (L+R) on all 12 channels, triangle LFO waveform
	m_regdata[0x003] = 0x02;
	for (uint32_t ch = 0; ch < CHANNELS; ch++)
		m_regdata[0x010 + ch] = 0x60;
}

void opu_registers::save_restore(ymfm::ymfm_saved_state &state)
{
	state.save_restore(m_lfo_counter);
	state.save_restore(m_noise_lfsr);
	state.save_restore(m_noise_state);
	state.save_restore(m_lfo_am);
	state.save_restore(m_regdata);
	state.save_restore(m_lfo_waveform[3]);
}

void opu_registers::operator_map(operator_mapping &dest) const
{
	// 12 channels, 2 operators per channel: op 0..11 = Modulator, op 12..23 = Carrier
	static const operator_mapping s_fixed_map = { {
		operator_list(0, 12),
		operator_list(1, 13),
		operator_list(2, 14),
		operator_list(3, 15),
		operator_list(4, 16),
		operator_list(5, 17),
		operator_list(6, 18),
		operator_list(7, 19),
		operator_list(8, 20),
		operator_list(9, 21),
		operator_list(10, 22),
		operator_list(11, 23),
	} };
	dest = s_fixed_map;
}

bool opu_registers::write(uint16_t index, uint8_t data, uint32_t &channel, uint32_t &opmask)
{
	if (index >= REGISTERS)
		return false;

	uint8_t prev = m_regdata[index];
	m_regdata[index] = data;

	// Writes to 0x010..0x01B trigger key-on/key-off when bit 7 transitions (or is explicitly written on key-on)
	if (index >= 0x010 && index < 0x010 + CHANNELS)
	{
		bool prev_on = (prev & 0x80) != 0;
		bool now_on = (data & 0x80) != 0;
		if (prev_on != now_on)
		{
			channel = index - 0x010;
			opmask = now_on ? 0x03u : 0x00u;
			if (now_on && lfo_sync())
				m_lfo_counter = 0;
			return true;
		}
	}
	return false;
}

int32_t opu_registers::clock_noise_and_lfo()
{
	m_noise_lfsr <<= 1;
	m_noise_lfsr |= ymfm::bitfield(m_noise_lfsr, 17) ^ ymfm::bitfield(m_noise_lfsr, 14) ^ 1;
	m_noise_state = static_cast<uint8_t>(ymfm::bitfield(m_noise_lfsr, 17));

	uint32_t rate = lfo_rate();
	m_lfo_counter += (0x10u | ymfm::bitfield(rate, 0, 4)) << ymfm::bitfield(rate, 4, 4);
	uint32_t lfo = ymfm::bitfield(m_lfo_counter, 22, 8);

	uint32_t lfo_noise = ymfm::bitfield(m_noise_lfsr, 17, 8);
	m_lfo_waveform[3][(lfo + 1) & 0xff] = static_cast<int16_t>(lfo_noise | (lfo_noise << 8));

	int32_t ampm = m_lfo_waveform[lfo_waveform()][lfo];
	m_lfo_am = static_cast<uint8_t>(((ampm & 0xff) * lfo_am_depth()) >> 7);
	int32_t pm = ((ampm >> 8) * int32_t(lfo_pm_depth())) >> 7;
	return pm;
}

uint32_t opu_registers::lfo_am_offset(uint32_t choffs) const
{
	uint32_t am_sensitivity = ch_lfo_am_sens(choffs);
	if (am_sensitivity == 0)
		return 0;
	return uint32_t(m_lfo_am) << (am_sensitivity - 1);
}

void opu_registers::cache_operator_data(uint32_t choffs, uint32_t opoffs, ymfm::opdata_cache &cache)
{
	cache.waveform = &m_waveform[op_waveform(opoffs)][0];

	uint32_t block_freq = cache.block_freq = ch_block_freq(choffs);
	uint32_t keycode = ymfm::bitfield(block_freq, 8, 5);

	// 4-bit sign+magnitude fine detune (-7..+7): extend Yamaha's 3-bit detune table cleanly
	uint32_t raw_dt = op_fine_detune(opoffs);
	int32_t dt_mag = int32_t(raw_dt & 0x07);
	int32_t base_dt = 0;
	if (dt_mag <= 3)
	{
		base_dt = ymfm::detune_adjustment(uint32_t(dt_mag), keycode);
	}
	else
	{
		// Extrapolate smoothly beyond DT=3 using Yamaha's keycode scaling
		int32_t dt3 = ymfm::detune_adjustment(3, keycode);
		base_dt = (dt3 * dt_mag) / 3;
	}
	cache.detune = (raw_dt & 0x08) ? -base_dt : base_dt;

	// Multiplier: 0 means 0.5x, 1..15 means 1x..15x (stored as 2x)
	cache.multiple = op_multiple(opoffs) * 2;
	if (cache.multiple == 0)
		cache.multiple = 1;

	if (lfo_pm_depth() == 0 || ch_lfo_pm_sens(choffs) == 0)
		cache.phase_step = compute_phase_step(choffs, opoffs, cache, 0);
	else
		cache.phase_step = ymfm::opdata_cache::PHASE_STEP_DYNAMIC;

	// Total level in 0.75 dB steps (0..127 -> 4.6 format)
	cache.total_level = op_total_level(opoffs) << 3;

	// 4-bit sustain level (15 -> 31 for full attenuation)
	cache.eg_sustain = op_sustain_level(opoffs);
	cache.eg_sustain |= (cache.eg_sustain + 1) & 0x10;
	cache.eg_sustain <<= 5;

	// Full 6-bit envelope rates (0..63) directly from YM3420 parameters
	uint32_t ksrval = keycode >> (op_ksr(opoffs) ^ 3);
	cache.eg_rate[ymfm::EG_ATTACK] = effective_rate(op_attack_rate(opoffs), ksrval);
	cache.eg_rate[ymfm::EG_DECAY] = effective_rate(op_decay1_rate(opoffs), ksrval);
	cache.eg_rate[ymfm::EG_SUSTAIN] = effective_rate(op_decay2_rate(opoffs), ksrval);
	cache.eg_rate[ymfm::EG_RELEASE] = effective_rate(op_release_rate(opoffs) * 4 + 2, ksrval);
	cache.eg_shift = 0;
}

uint32_t opu_registers::compute_phase_step(uint32_t choffs, uint32_t opoffs, ymfm::opdata_cache const &cache, int32_t lfo_raw_pm)
{
	// Coarse detune adds an inharmonic pitch shift (~+600 cents, matching Yamaha DT2 step 1)
	int32_t delta = op_coarse_detune(opoffs) ? ((600 * 64 + 50) / 100) : 0;

	uint32_t pm_sensitivity = ch_lfo_pm_sens(choffs);
	if (pm_sensitivity != 0 && lfo_raw_pm != 0)
	{
		if (pm_sensitivity < 6)
			delta += int8_t(lfo_raw_pm) >> (6 - pm_sensitivity);
		else
			delta += int8_t(lfo_raw_pm) << (pm_sensitivity - 5);
	}

	uint32_t phase_step = ymfm::opm_key_code_to_phase_step(cache.block_freq, delta);
	phase_step = static_cast<uint32_t>(std::max<int32_t>(0, int32_t(phase_step) + cache.detune));
	return (phase_step * cache.multiple) >> 1;
}

std::string opu_registers::log_keyon(uint32_t choffs, uint32_t opoffs)
{
	char buffer[128];
	std::snprintf(buffer, sizeof(buffer), "opu %u.%u tl=%02X mul=%X wf=%u",
	              choffs, opoffs, op_total_level(opoffs), op_multiple(opoffs), op_waveform(opoffs));
	return buffer;
}

ym3420::ym3420(ymfm::ymfm_interface &intf)
	: m_fm(intf)
{
}

void ym3420::reset()
{
	m_fm.reset();
}

void ym3420::write_reg(uint16_t addr, uint8_t data)
{
	m_fm.write(addr, data);
}

bool ym3420::is_channel_active(uint32_t ch) const
{
	if (ch >= CHANNELS)
		return false;
	auto *car = m_fm.debug_operator(ch + CHANNELS);
	if (!car)
		return false;
	return car->debug_eg_state() != ymfm::EG_RELEASE || car->debug_eg_attenuation() < 0x380;
}

void ym3420::generate(output_data *output, uint32_t numsamples)
{
	for (uint32_t samp = 0; samp < numsamples; samp++, output++)
	{
		m_fm.clock(fm_engine::ALL_CHANNELS);
		m_fm.output(output->clear(), 0, 32767, fm_engine::ALL_CHANNELS);
		output->roundtrip_fp();
	}
}

void ym3420::generate_stereo(const float *pan_left, const float *pan_right, float &out_l, float &out_r)
{
	m_fm.clock(fm_engine::ALL_CHANNELS);

	float sum_l = 0.0f;
	float sum_r = 0.0f;
	output_data ch_out;

	for (uint32_t ch = 0; ch < CHANNELS; ch++)
	{
		m_fm.output(ch_out.clear(), 0, 32767, 1u << ch);
		if (ch_out.data[0] == 0)
			continue;
		ch_out.roundtrip_fp();
		float sample = static_cast<float>(ch_out.data[0]);
		sum_l += sample * pan_left[ch];
		sum_r += sample * pan_right[ch];
	}

	out_l = sum_l;
	out_r = sum_r;
}

} // namespace portasound
