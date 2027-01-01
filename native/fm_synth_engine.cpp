#include "fm_synth_engine.h"

#include <algorithm>
#include <cmath>

namespace portasound
{

namespace
{

static constexpr float kPi = 3.14159265358979323846f;
static constexpr uint16_t kDampDurationMs = 2;
static constexpr double kOpllFxTickSec = 0.009216; // Exact HD6301Y0 Timer2/2 period (36 * 128 us * 2)

// Exact 24-script XC194A0 (HD6301Y0) CPU-FX step table from Yamaha PSS-170/270 ROM (0xC46D..0xC6AC).
// Each step: { b0 (pitch lo), b1 (sign/loop/pitch hi), b2 (keyoff/keyon/vol), b3 (ticks) }.
static constexpr uint16_t kOpllFxOffsets[25] = {
	0, 7, 11, 15, 19, 27, 35, 42, 46, 48, 64, 80, 82, 84, 86, 94, 96, 98, 100, 102, 118, 134, 137, 140, 144
};

static constexpr uint8_t kOpllFxSteps[144][4] = {
	/* FX 0x00 Whisper */          {0x20,0x80,0x00,0x04}, {0x20,0x80,0x00,0x04}, {0x10,0x80,0x00,0x04}, {0x08,0x80,0x00,0x04}, {0x04,0x80,0x00,0x04}, {0x02,0x80,0x00,0x04}, {0x00,0x00,0x00,0x00},
	/* FX 0x01 Oct Fade */         {0x00,0x02,0x00,0x0c}, {0x00,0x00,0x00,0x0c}, {0x00,0x00,0x01,0x0c}, {0x00,0x10,0x00,0x00},
	/* FX 0x02 Marimba 2 */        {0x00,0x00,0x00,0x08}, {0x00,0x02,0x60,0x08}, {0x00,0x10,0x60,0x08}, {0x00,0x00,0x00,0x00},
	/* FX 0x03 Crystal */          {0x00,0x00,0x00,0x08}, {0x00,0x02,0x00,0x08}, {0x00,0x10,0x00,0x08}, {0x00,0x00,0x00,0x00},
	/* FX 0x04 Human Voice */      {0x20,0x80,0x00,0x04}, {0x20,0x80,0x00,0x04}, {0x10,0x80,0x00,0x04}, {0x08,0x80,0x00,0x04}, {0x04,0x80,0x00,0x04}, {0x02,0x80,0x00,0x04}, {0x00,0x00,0x00,0x00}, {0x00,0x00,0x00,0x00},
	/* FX 0x05 Ghost */            {0x00,0x00,0x00,0x08}, {0x02,0x00,0x00,0x08}, {0x02,0x80,0x00,0x08}, {0x08,0x00,0x00,0x08}, {0x08,0x80,0x00,0x08}, {0x10,0x00,0x00,0x08}, {0x10,0x90,0x00,0x08}, {0x00,0x00,0x00,0x00},
	/* FX 0x06 Brass Dip */        {0x00,0x00,0x00,0x01}, {0x08,0x00,0x00,0x01}, {0x08,0x00,0x00,0x01}, {0x04,0x80,0x00,0x01}, {0x04,0x00,0x00,0x01}, {0x01,0x00,0x00,0x01}, {0x00,0x00,0x00,0x00},
	/* FX 0x07 Comet */            {0x00,0x82,0x00,0x0c}, {0x00,0x00,0x00,0x0c}, {0x00,0x22,0x01,0x0c}, {0x00,0x00,0x00,0x00},
	/* FX 0x08 Detune +1 */        {0x01,0x00,0x00,0x0f}, {0x01,0x70,0x00,0x0f},
	/* FX 0x09 Synth Tom 2 */      {0x80,0x00,0x40,0x02}, {0x70,0x00,0x00,0x02}, {0x60,0x00,0x00,0x02}, {0x50,0x00,0x00,0x02}, {0x40,0x00,0x00,0x02}, {0x30,0x00,0x00,0x02}, {0x20,0x00,0x00,0x02}, {0x10,0x00,0x00,0x02}, {0x10,0x80,0x00,0x02}, {0x20,0x80,0x00,0x02}, {0x30,0x80,0x00,0x02}, {0x40,0x80,0x00,0x02}, {0x50,0x80,0x00,0x02}, {0x60,0x80,0x00,0x02}, {0x70,0x80,0x00,0x02}, {0x80,0xf0,0x21,0x02},
	/* FX 0x0A Synth Tom 1 */      {0x80,0x00,0x00,0x02}, {0x70,0x00,0x00,0x02}, {0x60,0x00,0x00,0x02}, {0x50,0x00,0x00,0x02}, {0x40,0x00,0x00,0x02}, {0x30,0x00,0x00,0x02}, {0x20,0x00,0x00,0x02}, {0x10,0x00,0x00,0x02}, {0x10,0x80,0x00,0x02}, {0x20,0x80,0x00,0x02}, {0x30,0x80,0x00,0x02}, {0x40,0x80,0x00,0x02}, {0x50,0x80,0x00,0x02}, {0x60,0x80,0x00,0x02}, {0x70,0x80,0x00,0x02}, {0x80,0x80,0x00,0x00},
	/* FX 0x0B Honky-Tonk */       {0x04,0x00,0x00,0x0c}, {0x02,0x70,0x00,0x0c},
	/* FX 0x0C Oct +1 Detune */    {0x04,0x02,0x00,0x0f}, {0x04,0x72,0x00,0x0f},
	/* FX 0x0D Pipe Organ +1 */    {0x00,0x02,0x02,0x0f}, {0x00,0x72,0x00,0x0f},
	/* FX 0x0E Rise Retrig */      {0x10,0x80,0x00,0x08}, {0x00,0x00,0x60,0x08}, {0x01,0x00,0x40,0x04}, {0x02,0x00,0x00,0x04}, {0x03,0x00,0x00,0x04}, {0x04,0x00,0x00,0x04}, {0x05,0x00,0x00,0x04}, {0x06,0x00,0x00,0x00},
	/* FX 0x0F Telephone A */      {0x00,0x00,0x40,0x04}, {0x00,0x70,0x60,0x04},
	/* FX 0x10 Telephone B */      {0x02,0x00,0x60,0x04}, {0x02,0x70,0x40,0x04},
	/* FX 0x11 Mandolin A */       {0x00,0x00,0x40,0x0a}, {0x00,0x70,0x60,0x0a},
	/* FX 0x12 Mandolin B */       {0x02,0x00,0x60,0x0a}, {0x02,0x70,0x40,0x0a},
	/* FX 0x13 Alarm Siren A */    {0x80,0x80,0x00,0x04}, {0x40,0x80,0x00,0x04}, {0x20,0x80,0x00,0x04}, {0x10,0x80,0x00,0x04}, {0x00,0x00,0x00,0x08}, {0x10,0x00,0x00,0x04}, {0x20,0x00,0x00,0x04}, {0x40,0x00,0x00,0x04}, {0x80,0x00,0x00,0x04}, {0x40,0x00,0x00,0x04}, {0x20,0x00,0x00,0x04}, {0x10,0x00,0x00,0x04}, {0x00,0x00,0x00,0x08}, {0x10,0x80,0x00,0x04}, {0x20,0x80,0x00,0x04}, {0x40,0xf0,0x00,0x04},
	/* FX 0x14 Alarm Siren B */    {0x80,0x00,0x00,0x04}, {0x40,0x00,0x00,0x04}, {0x20,0x00,0x00,0x04}, {0x10,0x00,0x00,0x04}, {0x00,0x00,0x00,0x08}, {0x10,0x80,0x00,0x04}, {0x20,0x80,0x00,0x04}, {0x40,0x80,0x00,0x04}, {0x80,0x80,0x00,0x04}, {0x40,0x80,0x00,0x04}, {0x20,0x80,0x00,0x04}, {0x10,0x80,0x00,0x04}, {0x00,0x00,0x00,0x08}, {0x10,0x00,0x00,0x04}, {0x20,0x00,0x00,0x04}, {0x40,0x70,0x00,0x04},
	/* FX 0x15 Machine Gun */      {0x00,0x00,0x00,0x08}, {0x00,0x00,0x60,0x08}, {0x00,0x10,0x60,0x08},
	/* FX 0x16 Raindrop */         {0x00,0x00,0x00,0x08}, {0x00,0x00,0x60,0x08}, {0x00,0x02,0x00,0x00},
	/* FX 0x17 Whistle */          {0x10,0x80,0x00,0x03}, {0x10,0x80,0x60,0x08}, {0x00,0x00,0x00,0x01}, {0x00,0x00,0x00,0x00},
};

// Default OPLL Init values (PSS-270 Piano 1: $03 $01 $25 $00 $F2 $C4 $11 $23)
static constexpr uint8_t kDefaultOpll[OPLL_PARAM_COUNT] = {
	26, 3, 1, 0, 0, 0, 15, 12, 2, 4, 14, 13, 1, 3, 0, 0,
	0, 0, 0, 0, 0, 0, 0, 0,
	0, 15, 0, 0, 15, 0, 8, 0, 0
};

// Yamaha OPM/OPZ 12-semitone gappy keycode table (C# .. C)
static constexpr uint8_t kOpmNoteTable[12] = {
	0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14
};

// Carrier bitmask per YM2414 algorithm (bit i corresponds to DSR-2000 SysEx op index i = 0..3,
// where hardware slots are: i=0 -> OP4/feedback, i=1 -> OP2, i=2 -> OP3, i=3 -> OP1/main carrier).
static constexpr uint8_t kOpzCarrierMasks[8] = {
	0b1000, // Alg 0: i0 -> i2 -> i1 -> i3
	0b1000, // Alg 1: (i0 + i2) -> i1 -> i3
	0b1000, // Alg 2: (i0 + (i2 -> i1)) -> i3
	0b1000, // Alg 3: ((i0 -> i2) + i1) -> i3
	0b1100, // Alg 4: (i0 -> i2) + (i1 -> i3)
	0b1110, // Alg 5: (i0 -> i2) + (i0 -> i1) + (i0 -> i3)
	0b1110, // Alg 6: (i0 -> i2) + i1 + i3
	0b1111, // Alg 7: i0 + i1 + i2 + i3
};

// Default factory Init values matching src/portasound.js
static constexpr uint8_t kDefaultPss480[PSS480_PARAM_COUNT] = {
	0,  7,  7,  3,  1, 58, 88,  0,  0,  0,
	0,  0,  0,  5,  5,  0,  0,  0,  0, 40,
	48, 0,  0, 59, 59,  3,  3,  5,  5,  0,
	4,  2,  9,  9, 63,  1,  0
};

static constexpr uint8_t kDefaultDsr2000[DSR2000_PARAM_COUNT] = {
	// 14 global params
	7, 5, 0, 0, 0, 0, 2, 192, 10, 10, 0, 0, 0, 0,
	// Op i=0 (UI Op 4): Level=48
	48, 1, 0, 0, 0, 0, 0, 0, 2, 28, 11, 31, 3, 2, 0, 0, 0,
	// Op i=1 (UI Op 2): Level=0
	0,  1, 0, 0, 0, 0, 0, 0, 2, 28, 11, 31, 3, 2, 0, 0, 0,
	// Op i=2 (UI Op 3): Level=0
	0,  1, 0, 0, 0, 0, 0, 0, 2, 28, 11, 31, 3, 2, 0, 0, 0,
	// Op i=3 (UI Op 1): Level=0
	0,  1, 0, 0, 0, 0, 0, 0, 2, 28, 11, 31, 3, 2, 0, 0, 0,
};

inline uint8_t clampU8(int v, int lo, int hi)
{
	if (v < lo) return static_cast<uint8_t>(lo);
	if (v > hi) return static_cast<uint8_t>(hi);
	return static_cast<uint8_t>(v);
}

inline uint8_t encodeFineDetune(uint8_t ui_val)
{
	int centered = int(ui_val) - 7;
	uint8_t sign = (centered < 0) ? 0x08u : 0x00u;
	uint8_t mag = static_cast<uint8_t>(std::min(std::abs(centered), 7));
	return sign | mag;
}

inline float softClip(float x)
{
	// Smooth cubic soft-clipper above +/- 0.85 to protect polyphonic peaks
	if (x > 0.85f)
	{
		float d = x - 0.85f;
		return 0.85f + 0.15f * std::tanh(d / 0.15f);
	}
	if (x < -0.85f)
	{
		float d = x + 0.85f;
		return -0.85f + 0.15f * std::tanh(d / 0.15f);
	}
	return x;
}

} // namespace

// ============================================================================
// Ym2414Synth
// ============================================================================

Ym2414Synth::Ym2414Synth(ymfm::ymfm_interface &intf)
	: ymfm::ym2414(intf)
{
}

void Ym2414Synth::reset_all()
{
	reset();
}

void Ym2414Synth::write_reg(uint8_t addr, uint8_t data)
{
	write_address(addr);
	write_data(data);
}

bool Ym2414Synth::is_channel_active(uint32_t ch) const
{
	if (ch >= OPZ_VOICES_PER_CHIP)
		return false;
	for (uint32_t op = 0; op < 4; op++)
	{
		auto *oper = m_fm.debug_operator(ch + op * 8);
		if (oper && (oper->debug_eg_state() != ymfm::EG_RELEASE || oper->debug_eg_attenuation() < 0x380))
			return true;
	}
	return false;
}

void Ym2414Synth::generate_stereo(const float *pan_left, const float *pan_right, float &out_l, float &out_r)
{
	m_fm.clock(fm_engine::ALL_CHANNELS);

	float sum_l = 0.0f;
	float sum_r = 0.0f;
	output_data ch_out;

	for (uint32_t ch = 0; ch < OPZ_VOICES_PER_CHIP; ch++)
	{
		m_fm.output(ch_out.clear(), 0, 32767, 1u << ch);
		if (ch_out.data[0] == 0)
			continue;
		ch_out.roundtrip_fp();
		// Output 0 carries the mono/left channel signal (with 0x30 bit 0 enabled)
		float sample = static_cast<float>(ch_out.data[0]);
		sum_l += sample * pan_left[ch];
		sum_r += sample * pan_right[ch];
	}

	out_l = sum_l;
	out_r = sum_r;
}

// ============================================================================
// Ym2413Synth (OPLL)
// ============================================================================

Ym2413Synth::Ym2413Synth(ymfm::ymfm_interface &intf)
	: ymfm::ym2413(intf)
{
}

void Ym2413Synth::reset_all()
{
	reset();
}

void Ym2413Synth::write_reg(uint8_t addr, uint8_t data)
{
	write_address(addr);
	write_data(data);
}

bool Ym2413Synth::is_channel_active(uint32_t ch) const
{
	if (ch >= OPLL_VOICES_PER_CHIP)
		return false;
	// OPLL operator layout: modulator = ch*2, carrier = ch*2+1 (check carrier EG)
	auto *carrier = m_fm.debug_operator(ch * 2 + 1);
	if (carrier && (carrier->debug_eg_state() != ymfm::EG_RELEASE || carrier->debug_eg_attenuation() < 0x380))
		return true;
	return false;
}

void Ym2413Synth::generate_stereo(const float *pan_left, const float *pan_right, float &out_l, float &out_r)
{
	m_fm.clock(fm_engine::ALL_CHANNELS);

	float sum_l = 0.0f;
	float sum_r = 0.0f;
	output_data ch_out;

	for (uint32_t ch = 0; ch < OPLL_VOICES_PER_CHIP; ch++)
	{
		// Preserve OPLL's authentic 9-bit DAC (shift=5, clipmax=256) per channel
		m_fm.output(ch_out.clear(), 5, 256, 1u << ch);
		if (ch_out.data[0] == 0)
			continue;
		float sample = static_cast<float>(ch_out.data[0]);
		sum_l += sample * pan_left[ch];
		sum_r += sample * pan_right[ch];
	}

	out_l = sum_l;
	out_r = sum_r;
}

void Ym2413Synth::generate_rhythm(float &out_mono)
{
	m_fm.clock(fm_engine::ALL_CHANNELS);
	output_data ch_out;
	// Channels 6 (BD), 7 (HH+SD), 8 (TOM+CYM) route to YM2413 RO pin (data[1]) in rhythm mode
	m_fm.output(ch_out.clear(), 5, 256, 0x1C0u);
	out_mono = static_cast<float>(ch_out.data[1]);
}

// ============================================================================
// BbdSymphonicChorus (Yamaha PSS-270 MN3206 / MN3102 / NJM4558 Stereo Symphonic)
// ============================================================================

BbdSymphonicChorus::BbdSymphonicChorus()
	: m_delayBuf{},
	  m_writeIdx(0),
	  m_sampleRate(48000),
	  m_sampleRateF(48000.0f),
	  m_preB0(1.0f), m_preB1(0.0f), m_preA1(0.0f),
	  m_preX1(0.0f), m_preY1(0.0f),
	  m_postB0(1.0f), m_postB1(0.0f), m_postB2(0.0f), m_postA1(0.0f), m_postA2(0.0f),
	  m_postX1(0.0f), m_postX2(0.0f), m_postY1(0.0f), m_postY2(0.0f),
	  m_lfoPhase(0.0),
	  m_lfoInc(2.18 / 48000.0),
	  m_wetEnv(0.0f),
	  m_envStep(1.0f / (0.015f * 48000.0f)),
	  m_enabled(false),
	  m_bufferCleared(true),
	  m_rateParam(20),
	  m_depthParam(25)
{
	init(48000);
}

void BbdSymphonicChorus::init(uint32_t sample_rate)
{
	m_sampleRate = (sample_rate >= 8000 && sample_rate <= 192000) ? sample_rate : 48000;
	m_sampleRateF = static_cast<float>(m_sampleRate);
	m_envStep = 1.0f / std::max(1.0f, 0.015f * m_sampleRateF);

	// Pre-BBD 1-pole anti-aliasing LPF: 1.5 kOhm + 0.033 uF -> fc = 3,215.2 Hz
	double pre_fc = std::min(3215.2, 0.45 * static_cast<double>(m_sampleRate));
	double pre_k = std::tan(static_cast<double>(kPi) * pre_fc / static_cast<double>(m_sampleRate));
	double pre_norm = 1.0 / (1.0 + pre_k);
	m_preB0 = static_cast<float>(pre_k * pre_norm);
	m_preB1 = m_preB0;
	m_preA1 = static_cast<float>((pre_k - 1.0) * pre_norm);

	// Post-BBD 2-pole Sallen-Key LPF (IC8): R1=R2=22 kOhm, C1=12 nF, C2=680 pF -> fc = 2,533.1 Hz, Q = 2.1004
	double post_fc = std::min(2533.1, 0.45 * static_cast<double>(m_sampleRate));
	double w0 = 2.0 * static_cast<double>(kPi) * post_fc / static_cast<double>(m_sampleRate);
	double cos_w0 = std::cos(w0);
	double alpha = std::sin(w0) / (2.0 * 2.10042);
	double a0 = 1.0 + alpha;
	double inv_a0 = 1.0 / a0;
	m_postB0 = static_cast<float>((1.0 - cos_w0) * 0.5 * inv_a0);
	m_postB1 = static_cast<float>((1.0 - cos_w0) * inv_a0);
	m_postB2 = m_postB0;
	m_postA1 = static_cast<float>((-2.0 * cos_w0) * inv_a0);
	m_postA2 = static_cast<float>((1.0 - alpha) * inv_a0);

	updateLfoInc();
	reset();
}

void BbdSymphonicChorus::reset()
{
	m_delayBuf.fill(0.0f);
	m_writeIdx = 0;
	m_preX1 = m_preY1 = 0.0f;
	m_postX1 = m_postX2 = m_postY1 = m_postY2 = 0.0f;
	m_lfoPhase = 0.0;
	m_wetEnv = 0.0f;
	m_bufferCleared = true;
}

void BbdSymphonicChorus::updateLfoInc()
{
	// Piecewise log curve centered at exact IC7 NJM4558 hardware frequency (2.18 Hz at param 20):
	//   0 -> 0.30 Hz, 20 -> 2.18 Hz, 40 -> 8.00 Hz
	double freq_hz;
	if (m_rateParam <= 20)
		freq_hz = 0.30 * std::pow(2.18 / 0.30, static_cast<double>(m_rateParam) / 20.0);
	else
		freq_hz = 2.18 * std::pow(8.00 / 2.18, static_cast<double>(m_rateParam - 20) / 20.0);
	m_lfoInc = freq_hz / static_cast<double>(m_sampleRate);
}

void BbdSymphonicChorus::setRateParam(uint8_t value)
{
	m_rateParam = clampU8(value, 0, 40);
	updateLfoInc();
}

void BbdSymphonicChorus::setDepthParam(uint8_t value)
{
	m_depthParam = clampU8(value, 0, 50);
}

void BbdSymphonicChorus::process(float &l, float &r)
{
	if (m_enabled)
	{
		if (m_wetEnv < 1.0f)
			m_wetEnv = std::min(1.0f, m_wetEnv + m_envStep);
	}
	else
	{
		if (m_wetEnv > 0.0f)
			m_wetEnv = std::max(0.0f, m_wetEnv - m_envStep);
	}

	if (!m_enabled && m_wetEnv <= 0.0f)
	{
		if (!m_bufferCleared)
		{
			m_delayBuf.fill(0.0f);
			m_preX1 = m_preY1 = 0.0f;
			m_postX1 = m_postX2 = m_postY1 = m_postY2 = 0.0f;
			m_bufferCleared = true;
		}
		return;
	}
	m_bufferCleared = false;

	// Mono BBD input + 1-pole pre-emphasis/anti-aliasing LPF (3,215.2 Hz)
	float mono = 0.5f * (l + r);
	float pre = m_preB0 * mono + m_preB1 * m_preX1 - m_preA1 * m_preY1;
	m_preX1 = mono;
	m_preY1 = pre;

	m_delayBuf[m_writeIdx] = pre;

	// IC7 NJM4558 RC relaxation oscillator: exact exponential rounded triangle wave in [0, 1]
	m_lfoPhase += m_lfoInc;
	if (m_lfoPhase >= 1.0)
		m_lfoPhase -= 1.0;
	float p = static_cast<float>(m_lfoPhase);
	float lfo;
	if (p < 0.5f)
	{
		float u = p * 2.0f;
		lfo = 2.0f - 2.0f * std::exp(-0.69314718f * u);
	}
	else
	{
		float u = (p - 0.5f) * 2.0f;
		lfo = 2.0f * std::exp(-0.69314718f * u) - 1.0f;
	}

	// MN3206 128-stage BBD delay sweep:
	//   depthParam = 25 (depthNorm = 1.0): exact 1.00 .. 3.74 ms sweep, wetGain = 0.65
	//   depthParam = 50 (depthNorm = 2.0): wide  0.60 .. 6.08 ms sweep, wetGain = 0.90
	float depth_norm = static_cast<float>(m_depthParam) / 25.0f;
	float center_ms = 2.37f + (depth_norm - 1.0f) * 0.97f;
	float half_sweep_ms = 1.37f * depth_norm;
	float delay_ms = center_ms + (lfo * 2.0f - 1.0f) * half_sweep_ms;
	float delay_samples = std::clamp(delay_ms * 0.001f * m_sampleRateF, 2.0f, static_cast<float>(kDelayBufSize - 4));

	// 4-point Hermite cubic fractional-delay interpolation
	uint32_t d_int = static_cast<uint32_t>(delay_samples);
	float frac = delay_samples - static_cast<float>(d_int);
	float ym1 = m_delayBuf[(m_writeIdx - d_int + 1u) & kDelayMask];
	float y0  = m_delayBuf[(m_writeIdx - d_int) & kDelayMask];
	float y1  = m_delayBuf[(m_writeIdx - d_int - 1u) & kDelayMask];
	float y2  = m_delayBuf[(m_writeIdx - d_int - 2u) & kDelayMask];
	float c0 = y0;
	float c1 = 0.5f * (y1 - ym1);
	float c2 = ym1 - 2.5f * y0 + 2.0f * y1 - 0.5f * y2;
	float c3 = 0.5f * (y2 - ym1) + 1.5f * (y0 - y1);
	float delayed = ((c3 * frac + c2) * frac + c1) * frac + c0;
	m_writeIdx = (m_writeIdx + 1u) & kDelayMask;

	// Post-BBD 2-pole Sallen-Key reconstruction LPF (2,533.1 Hz, Q = 2.10)
	float post = m_postB0 * delayed + m_postB1 * m_postX1 + m_postB2 * m_postX2
	           - m_postA1 * m_postY1 - m_postA2 * m_postY2;
	m_postX2 = m_postX1;
	m_postX1 = delayed;
	m_postY2 = m_postY1;
	m_postY1 = post;

	// Inverted-phase stereo matrix (IC8 unity inverter + 8.2k dry / 6.8k wet summing)
	float wet_gain = (depth_norm <= 1.0f) ? (0.65f * depth_norm) : (0.65f + 0.25f * (depth_norm - 1.0f));
	float wet = post * m_wetEnv * wet_gain;
	l = softClip(l - wet);
	r = softClip(r + wet);
}

// ============================================================================
// FmSynthEngine
// ============================================================================

FmSynthEngine::FmSynthEngine()
	: m_opu{ ym3420(m_intf), ym3420(m_intf) },
	  m_opz{ Ym2414Synth(m_intf), Ym2414Synth(m_intf) },
	  m_opll{ Ym2413Synth(m_intf), Ym2413Synth(m_intf), Ym2413Synth(m_intf) },
	  m_opllRhythm(m_intf),
	  m_opllRhythmMask(0),
	  m_opllRhythmAtten{ 0, 2, 0, 1, 2 },
	  m_opllRhythmActive(false),
	  m_activeChip(CHIP_OPU),
	  m_hostSampleRate(48000),
	  m_opuBankLoaded{},
	  m_opzBankLoaded{},
	  m_chipSamplesPerMs(CHIP_SAMPLE_RATE / 1000.0),
	  m_tickSampleAccum(0.0),
	  m_opllFxSampleAccum(0.0),
	  m_lfoDelayTicksLeft(0),
	  m_lfoRampLevel(1.0f),
	  m_lastWrittenPmd(0),
	  m_lastWrittenAmd(0),
	  m_resamplePhase(0.0),
	  m_resampleStep(CHIP_SAMPLE_RATE / 48000.0),
	  m_prevL(0.0f),
	  m_prevR(0.0f),
	  m_currL(0.0f),
	  m_currR(0.0f),
	  m_prevRhyL(0.0f),
	  m_prevRhyR(0.0f),
	  m_currRhyL(0.0f),
	  m_currRhyR(0.0f),
	  m_unisonEnabled(false),
	  m_unisonDetuneCents(5),
	  m_portamentoEnabled(false),
	  m_portamentoTimeParam(25)
{
	initDefaultPatches();
	reset();
}

void FmSynthEngine::initDefaultPatches()
{
	std::copy_n(kDefaultPss480, PSS480_PARAM_COUNT, m_pssParams.begin());
	std::copy_n(kDefaultDsr2000, DSR2000_PARAM_COUNT, m_dsrParams.begin());
	std::copy_n(kDefaultOpll, OPLL_PARAM_COUNT, m_opllParams.begin());
}

void FmSynthEngine::updateSampleRateTiming()
{
	double chip_rate = activeChipSampleRate();
	m_chipSamplesPerMs = chip_rate / 1000.0;
	m_resampleStep = chip_rate / static_cast<double>(m_hostSampleRate);
}

void FmSynthEngine::init(uint32_t host_sample_rate)
{
	m_hostSampleRate = (host_sample_rate >= 8000 && host_sample_rate <= 192000) ? host_sample_rate : 48000;
	m_symphonic.init(m_hostSampleRate);
	m_ryp7.init(m_hostSampleRate);
	updateSampleRateTiming();
	reset();
}

void FmSynthEngine::resetMidiChannels()
{
	for (auto &ch : m_midiChannels)
		ch = MidiChannelState{};
}

void FmSynthEngine::resetVoices()
{
	for (uint32_t i = 0; i < MAX_VOICES; i++)
	{
		m_voices[i] = VoiceSlot{};
		m_panLeft[i] = 0.70710678f;
		m_panRight[i] = 0.70710678f;
		m_chipKeyOn[i] = false;
	}
}

void FmSynthEngine::reset()
{
	for (auto &chip : m_opu) chip.reset();
	for (auto &chip : m_opz) chip.reset_all();
	for (auto &chip : m_opll) chip.reset_all();
	initOpllRhythm();
	m_ryp7.reset();
	resetMidiChannels();
	resetVoices();

	updateSampleRateTiming();
	m_tickSampleAccum = 0.0;
	m_opllFxSampleAccum = 0.0;
	m_lfoDelayTicksLeft = 0;
	m_lfoRampLevel = 1.0f;
	m_lastWrittenPmd = 255;
	m_lastWrittenAmd = 255;
	m_resamplePhase = 0.0;
	m_prevL = m_prevR = m_currL = m_currR = 0.0f;
	m_prevRhyL = m_prevRhyR = m_currRhyL = m_currRhyR = 0.0f;
	m_symphonic.reset();

	applyFullPatchToChip();
}

void FmSynthEngine::setChip(uint32_t chip_id)
{
	uint32_t next_chip = CHIP_OPU;
	if (chip_id == CHIP_OPZ) next_chip = CHIP_OPZ;
	else if (chip_id == CHIP_OPLL) next_chip = CHIP_OPLL;

	if (next_chip != m_activeChip)
	{
		panic();
		m_activeChip = next_chip;
		updateSampleRateTiming();
		m_tickSampleAccum = 0.0;
		m_opllFxSampleAccum = 0.0;
		m_resamplePhase = 0.0;
		m_prevL = m_prevR = m_currL = m_currR = 0.0f;
		m_prevRhyL = m_prevRhyR = m_currRhyL = m_currRhyR = 0.0f;
		for (auto &v : m_voices)
			v.loadedProgram = -2;
	}
	applyFullPatchToChip();
}

void FmSynthEngine::loadBankVoice(uint32_t chip_id, uint32_t voice_idx, const uint8_t *values, uint32_t count)
{
	if (!values || voice_idx >= MAX_BANK_VOICES)
		return;

	if (chip_id == CHIP_OPU)
	{
		std::copy_n(kDefaultPss480, PSS480_PARAM_COUNT, m_opuBank[voice_idx].begin());
		uint32_t n = std::min(count, PSS480_PARAM_COUNT);
		for (uint32_t i = 0; i < n; i++)
			m_opuBank[voice_idx][i] = values[i];
		m_opuBankLoaded[voice_idx] = true;
	}
	else
	{
		std::copy_n(kDefaultDsr2000, DSR2000_PARAM_COUNT, m_opzBank[voice_idx].begin());
		uint32_t n = std::min(count, DSR2000_PARAM_COUNT);
		for (uint32_t i = 0; i < n; i++)
			m_opzBank[voice_idx][i] = values[i];
		m_opzBankLoaded[voice_idx] = true;
	}
}

bool FmSynthEngine::loadRhythmRom(const uint8_t *data, uint32_t size)
{
	return m_ryp7.loadRom(data, size);
}

void FmSynthEngine::programChange(uint8_t midi_ch, int16_t bank_voice_idx, int8_t transpose_semitones)
{
	midi_ch &= 0x0F;
	auto &mc = m_midiChannels[midi_ch];
	if (bank_voice_idx < 0 || bank_voice_idx >= static_cast<int16_t>(MAX_BANK_VOICES))
	{
		mc.program = -1;
		mc.voiceTranspose = 0;
	}
	else
	{
		mc.program = bank_voice_idx;
		mc.voiceTranspose = std::clamp<int8_t>(transpose_semitones, -24, 24);
	}
}

void FmSynthEngine::resetPrograms()
{
	for (auto &mc : m_midiChannels)
	{
		mc.program = -1;
		mc.voiceTranspose = 0;
		mc.volume = 100;
		mc.expression = 127;
		mc.pan = 64;
		mc.modWheel = 0;
		mc.pitchBend = 0;
	}
	for (auto &v : m_voices)
	{
		v.voiceProgram = -1;
		v.loadedProgram = -2;
	}
	applyFullPatchToChip();
}

const uint8_t *FmSynthEngine::getPssPatch(int16_t program) const
{
	if (program >= 0 && program < static_cast<int16_t>(MAX_BANK_VOICES) && m_opuBankLoaded[program])
		return m_opuBank[program].data();
	return m_pssParams.data();
}

const uint8_t *FmSynthEngine::getDsrPatch(int16_t program) const
{
	if (program >= 0 && program < static_cast<int16_t>(MAX_BANK_VOICES) && m_opzBankLoaded[program])
		return m_opzBank[program].data();
	return m_dsrParams.data();
}

void FmSynthEngine::applySlotPatchRegs(uint32_t slot_idx, int16_t program)
{
	if (m_activeChip == CHIP_OPU)
	{
		const uint8_t *patch = getPssPatch(program);
		opuWriteChannelPatchRegs(slot_idx, patch);
		opuWriteOpPatchRegs(slot_idx, 0, patch);
		opuWriteOpPatchRegs(slot_idx, 1, patch);
	}
	else if (m_activeChip == CHIP_OPZ)
	{
		const uint8_t *patch = getDsrPatch(program);
		opzWriteChannelPatchRegs(slot_idx, patch);
		for (uint32_t op = 0; op < 4; op++)
			opzWriteOpPatchRegs(slot_idx, op, patch);
	}
	else
	{
		opllWriteChannelInstVol(slot_idx);
	}
	m_voices[slot_idx].loadedProgram = program;
}

void FmSynthEngine::setPatch(const uint8_t *values, uint32_t count)
{
	if (!values)
		return;

	if (m_activeChip == CHIP_OPU)
	{
		uint32_t n = std::min(count, PSS480_PARAM_COUNT);
		for (uint32_t i = 0; i < n; i++)
			m_pssParams[i] = values[i];
	}
	else if (m_activeChip == CHIP_OPZ)
	{
		uint32_t n = std::min(count, DSR2000_PARAM_COUNT);
		for (uint32_t i = 0; i < n; i++)
			m_dsrParams[i] = values[i];
	}
	else
	{
		uint32_t n = std::min(count, OPLL_PARAM_COUNT);
		for (uint32_t i = 0; i < n; i++)
			m_opllParams[i] = values[i];
		opllWriteCustomPatch();
		for (uint32_t ch = 0; ch < OPLL_VOICES; ch++)
		{
			if (m_voices[ch].state != VoiceState::Free && m_voices[ch].voiceProgram < 0)
			{
				bool is_l2 = (m_voices[ch].opllLayer != 0) && (m_opllParams[27] != 0);
				m_voices[ch].opllInst = is_l2
					? static_cast<uint8_t>((m_opllParams[27] - 1) & 0x0F)
					: static_cast<uint8_t>(m_opllParams[24] & 0x0F);
				m_voices[ch].opllBaseAtten = static_cast<uint8_t>(15 - clampU8(m_opllParams[is_l2 ? 28 : 25], 0, 15));
				opllWriteChannelInstVol(ch);
			}
		}
		return;
	}

	// Update global LFO & every hardware slot currently using the live editor patch (-1)
	m_lastWrittenPmd = 255;
	m_lastWrittenAmd = 255;
	if (m_activeChip == CHIP_OPU)
		opuWriteGlobalRegs();
	else
		opzWriteGlobalRegs();

	uint32_t n = maxVoices();
	for (uint32_t ch = 0; ch < n; ch++)
	{
		if (m_voices[ch].state == VoiceState::Free || m_voices[ch].voiceProgram < 0)
		{
			applySlotPatchRegs(ch, -1);
			updateVoiceLevels(ch);
		}
	}
	writeEffectiveLfoDepth();
}

void FmSynthEngine::setParam(uint32_t param_idx, uint8_t value)
{
	if (m_activeChip == CHIP_OPU)
	{
		if (param_idx >= PSS480_PARAM_COUNT)
			return;
		m_pssParams[param_idx] = value;
		const uint8_t *patch = m_pssParams.data();

		auto forEachLiveSlot = [&](auto &&fn) {
			for (uint32_t slot = 0; slot < OPU_VOICES; slot++)
			{
				if (m_voices[slot].state == VoiceState::Free || m_voices[slot].voiceProgram < 0)
					fn(slot, slot / OPU_VOICES_PER_CHIP, slot % OPU_VOICES_PER_CHIP);
			}
		};

		// Directly update only the affected OPU chip registers on live-patch slots
		switch (param_idx)
		{
		case 0: // Bank Number (hardware storage bank only)
			break;
		case 1: case 3: // Modulator Fine Detune / Multiplier
			forEachLiveSlot([&](uint32_t, uint32_t chip, uint32_t ch) {
				m_opu[chip].write_reg(static_cast<uint16_t>(0x060 + ch),
				                      static_cast<uint8_t>((encodeFineDetune(patch[1]) << 4) | (patch[3] & 0x0F)));
			});
			break;
		case 2: case 4: // Carrier Fine Detune / Multiplier
			forEachLiveSlot([&](uint32_t, uint32_t chip, uint32_t ch) {
				m_opu[chip].write_reg(static_cast<uint16_t>(0x060 + ch + OPU_VOICES_PER_CHIP),
				                      static_cast<uint8_t>((encodeFineDetune(patch[2]) << 4) | (patch[4] & 0x0F)));
			});
			break;
		case 5: case 6: case 7: case 8: case 9: case 10: // Total Level & Level Key Scaling
			forEachLiveSlot([&](uint32_t slot, uint32_t, uint32_t) { updateVoiceLevels(slot); });
			break;
		case 11: case 13: // Modulator RKS / Attack Rate
			forEachLiveSlot([&](uint32_t, uint32_t chip, uint32_t ch) {
				m_opu[chip].write_reg(static_cast<uint16_t>(0x0A0 + ch),
				                      static_cast<uint8_t>(((patch[11] & 0x03) << 6) | ((63 - clampU8(patch[13], 0, 63)) & 0x3F)));
			});
			break;
		case 12: case 14: // Carrier RKS / Attack Rate
			forEachLiveSlot([&](uint32_t, uint32_t chip, uint32_t ch) {
				m_opu[chip].write_reg(static_cast<uint16_t>(0x0A0 + ch + OPU_VOICES_PER_CHIP),
				                      static_cast<uint8_t>(((patch[12] & 0x03) << 6) | ((63 - clampU8(patch[14], 0, 63)) & 0x3F)));
			});
			break;
		case 15: case 17: case 19: // Modulator AM / Coarse Detune / Decay 1
			forEachLiveSlot([&](uint32_t, uint32_t chip, uint32_t ch) {
				m_opu[chip].write_reg(static_cast<uint16_t>(0x0C0 + ch),
				                      static_cast<uint8_t>(((patch[15] & 0x01) << 7) |
				                                           ((patch[17] & 0x01) << 6) |
				                                           ((63 - clampU8(patch[19], 0, 63)) & 0x3F)));
			});
			break;
		case 16: case 18: case 20: // Carrier AM / Coarse Detune / Decay 1
			forEachLiveSlot([&](uint32_t, uint32_t chip, uint32_t ch) {
				m_opu[chip].write_reg(static_cast<uint16_t>(0x0C0 + ch + OPU_VOICES_PER_CHIP),
				                      static_cast<uint8_t>(((patch[16] & 0x01) << 7) |
				                                           ((patch[18] & 0x01) << 6) |
				                                           ((63 - clampU8(patch[20], 0, 63)) & 0x3F)));
			});
			break;
		case 21: case 23: // Modulator Waveform / Decay 2
			forEachLiveSlot([&](uint32_t, uint32_t chip, uint32_t ch) {
				m_opu[chip].write_reg(static_cast<uint16_t>(0x0E0 + ch),
				                      static_cast<uint8_t>(((patch[21] & 0x03) << 6) |
				                                           ((63 - clampU8(patch[23], 0, 63)) & 0x3F)));
			});
			break;
		case 22: case 24: // Carrier Waveform / Decay 2
			forEachLiveSlot([&](uint32_t, uint32_t chip, uint32_t ch) {
				m_opu[chip].write_reg(static_cast<uint16_t>(0x0E0 + ch + OPU_VOICES_PER_CHIP),
				                      static_cast<uint8_t>(((patch[22] & 0x03) << 6) |
				                                           ((63 - clampU8(patch[24], 0, 63)) & 0x3F)));
			});
			break;
		case 25: case 27: case 32: // Modulator Sustain / Release / Sustain Release
			forEachLiveSlot([&](uint32_t slot, uint32_t, uint32_t) {
				bool sustain_rr = (patch[36] != 0) || m_midiChannels[m_voices[slot].midiChannel].sustainPedal;
				opuWriteOpReleaseReg(slot, 0, patch, sustain_rr, m_voices[slot].state == VoiceState::Damping);
			});
			break;
		case 26: case 28: case 33: // Carrier Sustain / Release / Sustain Release
			forEachLiveSlot([&](uint32_t slot, uint32_t, uint32_t) {
				bool sustain_rr = (patch[36] != 0) || m_midiChannels[m_voices[slot].midiChannel].sustainPedal;
				opuWriteOpReleaseReg(slot, 1, patch, sustain_rr, m_voices[slot].state == VoiceState::Damping);
			});
			break;
		case 29: // Feedback
			forEachLiveSlot([&](uint32_t slot, uint32_t chip, uint32_t ch) {
				uint8_t reg = static_cast<uint8_t>((m_chipKeyOn[slot] ? 0x80u : 0x00u) | 0x60u | (patch[29] & 0x07u));
				m_opu[chip].write_reg(static_cast<uint16_t>(0x010 + ch), reg);
			});
			break;
		case 30: case 31: // PMS / AMS
			forEachLiveSlot([&](uint32_t, uint32_t chip, uint32_t ch) {
				m_opu[chip].write_reg(static_cast<uint16_t>(0x040 + ch),
				                      static_cast<uint8_t>(((patch[30] & 0x07) << 4) | (patch[31] & 0x03)));
			});
			break;
		case 34: case 35: // Vibrato Delay / Vibrato Enable
			m_lfoDelayTicksLeft = 0;
			m_lfoRampLevel = 1.0f;
			writeEffectiveLfoDepth();
			break;
		case 36: // Sustain Enable
			forEachLiveSlot([&](uint32_t slot, uint32_t, uint32_t) {
				bool sustain_rr = (patch[36] != 0) || m_midiChannels[m_voices[slot].midiChannel].sustainPedal;
				opuWriteOpReleaseReg(slot, 0, patch, sustain_rr, m_voices[slot].state == VoiceState::Damping);
				opuWriteOpReleaseReg(slot, 1, patch, sustain_rr, m_voices[slot].state == VoiceState::Damping);
			});
			break;
		default:
			break;
		}
		return;
	}

	if (m_activeChip == CHIP_OPLL)
	{
		if (param_idx >= OPLL_PARAM_COUNT)
			return;
		m_opllParams[param_idx] = value;

		if (param_idx < 24)
		{
			opllWriteCustomPatch();
		}
		else if (param_idx == 24 || param_idx == 25 || param_idx == 27 || param_idx == 28)
		{
			for (uint32_t ch = 0; ch < OPLL_VOICES; ch++)
			{
				if (m_voices[ch].state != VoiceState::Free && m_voices[ch].voiceProgram < 0)
				{
					bool is_l2 = (m_voices[ch].opllLayer != 0) && (m_opllParams[27] != 0);
					m_voices[ch].opllInst = is_l2
						? static_cast<uint8_t>((m_opllParams[27] - 1) & 0x0F)
						: static_cast<uint8_t>(m_opllParams[24] & 0x0F);
					m_voices[ch].opllBaseAtten = static_cast<uint8_t>(15 - clampU8(m_opllParams[is_l2 ? 28 : 25], 0, 15));
					opllWriteChannelInstVol(ch);
				}
			}
		}
		else if (param_idx == 31) // Sustain toggle
		{
			for (uint32_t ch = 0; ch < OPLL_VOICES; ch++)
			{
				if (m_voices[ch].state != VoiceState::Free && m_voices[ch].voiceProgram < 0)
				{
					bool sust = (m_opllParams[31] != 0) || m_midiChannels[m_voices[ch].midiChannel & 0x0F].sustainPedal;
					opllWriteChannelPitchAndKey(ch, m_voices[ch].opllCurrPitch12, m_chipKeyOn[ch], sust);
				}
			}
		}
		return;
	}

	// OPZ (DSR-1000/2000)
	if (param_idx >= DSR2000_PARAM_COUNT)
		return;
	m_dsrParams[param_idx] = value;
	const uint8_t *patch = m_dsrParams.data();

	auto forEachLiveSlot = [&](auto &&fn) {
		for (uint32_t ch = 0; ch < OPZ_VOICES; ch++)
		{
			if (m_voices[ch].state == VoiceState::Free || m_voices[ch].voiceProgram < 0)
				fn(ch);
		}
	};

	if (param_idx < 14)
	{
		switch (param_idx)
		{
		case 0: // Algorithm (also changes carrier mask -> recompute voice levels!)
		case 1: // Feedback
			forEachLiveSlot([&](uint32_t ch) {
				opzWriteChannelPatchRegs(ch, patch);
				if (param_idx == 0)
					updateVoiceLevels(ch);
			});
			break;
		case 2: // Global Touch Sensitivity
			forEachLiveSlot([&](uint32_t ch) { updateVoiceLevels(ch); });
			break;
		case 3: // Mono/Poly
		case 4: // Chorus
			for (auto &mc : m_midiChannels)
				mc.monoStackLen = 0;
			break;
		case 5: case 6: case 7: // LFO Sync, Wave, Freq
			opzWriteGlobalRegs();
			break;
		case 8: case 9: case 10: case 11: // LFO Delay, Ramp, PMD, AMD
			m_lfoDelayTicksLeft = 0;
			m_lfoRampLevel = 1.0f;
			writeEffectiveLfoDepth();
			break;
		case 12: case 13: // PMS / AMS
			forEachLiveSlot([&](uint32_t slot) {
				uint32_t chip = slot / OPZ_VOICES_PER_CHIP;
				uint32_t ch = slot % OPZ_VOICES_PER_CHIP;
				m_opz[chip].write_reg(static_cast<uint8_t>(0x38 + ch),
				                      static_cast<uint8_t>(((patch[12] & 0x07) << 4) | (patch[13] & 0x03)));
			});
			break;
		default:
			break;
		}
	}
	else
	{
		uint32_t rel = param_idx - 14;
		uint32_t op_idx = rel / 17;
		uint32_t op_param = rel % 17;
		forEachLiveSlot([&](uint32_t ch) {
			if (op_param == 0 || op_param == 13 || op_param == 14 || op_param == 15)
				updateVoiceLevels(ch);
			else
				opzWriteOpPatchRegs(ch, op_idx, patch);
		});
	}
}

void FmSynthEngine::writeRawReg(uint32_t chip_id, uint16_t addr, uint8_t data)
{
	if (chip_id == CHIP_OPU)
	{
		for (auto &chip : m_opu)
			chip.write_reg(addr, data);
	}
	else if (chip_id == CHIP_OPLL)
	{
		for (auto &chip : m_opll)
			chip.write_reg(static_cast<uint8_t>(addr & 0x3F), data);
	}
	else
	{
		for (auto &chip : m_opz)
			chip.write_reg(static_cast<uint8_t>(addr & 0xFF), data);
	}
}

void FmSynthEngine::setSymphonic(bool enabled)
{
	m_symphonic.setEnabled(enabled);
}

void FmSynthEngine::setSymphonicRate(uint8_t value)
{
	m_symphonic.setRateParam(value);
}

void FmSynthEngine::setSymphonicDepth(uint8_t value)
{
	m_symphonic.setDepthParam(value);
}

void FmSynthEngine::setUnison(bool enabled)
{
	m_unisonEnabled = enabled;
}

void FmSynthEngine::setUnisonDetune(uint8_t cents)
{
	m_unisonDetuneCents = clampU8(cents, 0, 50);
	float detune = static_cast<float>(m_unisonDetuneCents);
	uint32_t n = maxVoices();
	for (uint32_t i = 0; i < n; i++)
	{
		auto &v = m_voices[i];
		if (v.state != VoiceState::Free && v.voiceProgram < 0 && v.panOffset != 0.0f)
		{
			v.detuneCents = (v.panOffset < 0.0f) ? -detune : +detune;
			updateVoicePitch(i);
		}
		if (v.state == VoiceState::Damping && v.pending.valid && v.pending.panOffset != 0.0f)
		{
			v.pending.detuneCents = (v.pending.panOffset < 0.0f) ? -detune : +detune;
		}
	}
}

void FmSynthEngine::setPortamento(bool enabled)
{
	m_portamentoEnabled = enabled;
	if (!enabled)
	{
		uint32_t n = maxVoices();
		for (uint32_t i = 0; i < n; i++)
		{
			auto &v = m_voices[i];
			if (v.state != VoiceState::Free && v.glideSemitones != 0.0f)
			{
				v.glideSemitones = 0.0f;
				v.glideStepPerMs = 0.0f;
				updateVoicePitch(i);
			}
			v.pending.glideSemitones = 0.0f;
			v.pending.glideStepPerMs = 0.0f;
		}
	}
}

void FmSynthEngine::setPortamentoTime(uint8_t value)
{
	m_portamentoTimeParam = clampU8(value, 0, 50);
}

float FmSynthEngine::portamentoTimeMs() const
{
	if (m_portamentoTimeParam == 0)
		return 0.0f;
	// Smooth log curve: 1 -> 5.6 ms, 25 -> 86.6 ms (default), 50 -> 1500 ms
	return static_cast<float>(5.0 * std::pow(300.0, static_cast<double>(m_portamentoTimeParam) / 50.0));
}

void FmSynthEngine::applyFullPatchToChip()
{
	m_lastWrittenPmd = 255;
	m_lastWrittenAmd = 255;

	if (m_activeChip == CHIP_OPU)
		opuWriteGlobalRegs();
	else if (m_activeChip == CHIP_OPZ)
		opzWriteGlobalRegs();
	else
	{
		for (auto &chip : m_opll)
			chip.write_reg(0x0E, 0x00); // Melodic 9-voice mode per chip (rhythm off)
		opllWriteCustomPatch();
		return;
	}

	uint32_t n = maxVoices();
	for (uint32_t ch = 0; ch < n; ch++)
	{
		int16_t prog = (m_voices[ch].state == VoiceState::Free) ? -1 : m_voices[ch].voiceProgram;
		applySlotPatchRegs(ch, prog);
		updateVoiceLevels(ch);
	}
	writeEffectiveLfoDepth();
}

// ============================================================================
// Pitch & Level Scaling Math
// ============================================================================

void FmSynthEngine::encodeMidiPitch(uint8_t midi_note, int8_t transpose_semitones,
                                    float bend_semitones, float detune_cents,
                                    uint8_t &out_kc, uint8_t &out_kf) const
{
	// Yamaha OPM/OPZ: KC=0x40 (block=4, note=0) is C#4 (MIDI 61); MIDI 69 (A4) = 440.0 Hz.
	double total_semitones = static_cast<double>(midi_note) +
	                         static_cast<double>(transpose_semitones) - 13.0 +
	                         static_cast<double>(bend_semitones) +
	                         static_cast<double>(detune_cents) / 100.0;

	if (total_semitones < 0.0)
		total_semitones = 0.0;
	if (total_semitones > 95.984375) // block 7, note 11, kf 63
		total_semitones = 95.984375;

	int whole = static_cast<int>(std::floor(total_semitones));
	int frac = static_cast<int>(std::round((total_semitones - static_cast<double>(whole)) * 64.0));
	if (frac >= 64)
	{
		frac = 0;
		whole++;
	}
	if (whole > 95)
	{
		whole = 95;
		frac = 63;
	}

	uint8_t block = static_cast<uint8_t>(whole / 12);
	uint8_t semi = static_cast<uint8_t>(whole % 12);
	out_kc = static_cast<uint8_t>((block << 4) | kOpmNoteTable[semi]);
	out_kf = static_cast<uint8_t>((frac & 0x3F) << 2);
}

uint16_t FmSynthEngine::encodeOpllPitch12(uint8_t midi_note, int8_t transpose_semitones,
                                          float bend_semitones, float detune_cents) const
{
	// YM2413 (OPLL) at 3,579,545 / 72 = 49,715.90278 Hz (19-bit phase accumulator):
	//   f_out = fnum * f_sam / 2^(19 - block)
	// Normalize fnum into Yamaha XC194A0's octave range [0x0AC .. 0x158] (172..344, where C4 = block 4, fnum 0x0AC)
	// so the ROM FX pitch-offset wrap routine (+/- 0x0156) matches real hardware identically.
	double semis = static_cast<double>(midi_note) +
	               static_cast<double>(transpose_semitones) - 69.0 +
	               static_cast<double>(bend_semitones) +
	               static_cast<double>(detune_cents) / 100.0;
	double freq = 440.0 * std::pow(2.0, semis / 12.0);

	int block = 4;
	double fnum_f = (freq * 32768.0) / CHIP_OPLL_SAMPLE_RATE; // 2^(19 - 4) = 32768
	while (fnum_f > 344.0 && block < 7)
	{
		fnum_f *= 0.5;
		block++;
	}
	while (fnum_f < 172.0 && block > 0)
	{
		fnum_f *= 2.0;
		block--;
	}

	int fnum = std::clamp<int>(static_cast<int>(std::lround(fnum_f)), 0, 511);
	return static_cast<uint16_t>(((block & 0x07) << 9) | (fnum & 0x1FF));
}

uint16_t FmSynthEngine::applyOpllFxPitchOffset(uint16_t base_pitch12, uint8_t b0, uint8_t b1)
{
	// Exact HD6301Y0 XC194A0 routine at $C979..$C9D3:
	// 12-bit pitch = (block << 9) | fnum; offset = ((b1 & 0x0F) << 8) | b0.
	// Bit 7 of b1 selects subtract vs add; lower 9 bits wrap across [0x0AC .. 0x158] via +/- 0x0156.
	int val = static_cast<int>(base_pitch12 & 0x0FFF);
	int off = (static_cast<int>(b1 & 0x0F) << 8) | static_cast<int>(b0);

	if ((b1 & 0x80u) == 0)
	{
		val += off;
		int guard = 0;
		while ((val & 0x1FF) > 0x158 && guard++ < 8)
			val += 0x0156;
	}
	else
	{
		val -= off;
		int guard = 0;
		while ((val & 0x1FF) < 0x0AC && guard++ < 8)
			val -= 0x0156;
	}

	if (val < 0)
		val = 0;
	if (val > 0x0FFF)
		val = 0x0FFF;
	return static_cast<uint16_t>(val);
}

uint8_t FmSynthEngine::computeOpllVolumeAtten(uint32_t slot_idx) const
{
	const auto &v = m_voices[slot_idx];
	// Start from base layer attenuation + FX attenuation (0..15, 3 dB per step)
	int atten = static_cast<int>(v.opllFxAtten);

	// Subtle musical velocity response (0..3 steps = 0..9 dB)
	double vel_inv = static_cast<double>(127 - std::min<uint8_t>(v.velocity, 127)) / 127.0;
	atten += static_cast<int>(std::lround(vel_inv * 3.0));

	// MIDI CC7/CC11 volume attenuation converted from 0.75 dB steps to 3 dB OPLL steps (divide by 4)
	atten += static_cast<int>(computeChannelVolumeAtten(v.midiChannel) >> 2);

	return clampU8(atten, 0, 15);
}

uint8_t FmSynthEngine::opzCarrierMaskForPatch(const uint8_t *patch) const
{
	return kOpzCarrierMasks[patch[0] & 0x07];
}

uint8_t FmSynthEngine::computeChannelVolumeAtten(uint8_t midi_ch) const
{
	const auto &mc = m_midiChannels[midi_ch & 0x0F];
	double vol_norm = (static_cast<double>(mc.volume) / 127.0) * (static_cast<double>(mc.expression) / 127.0);
	if (vol_norm <= 0.0005)
		return 127;
	if (vol_norm >= 0.9999)
		return 0;
	// Standard GM dB curve (-40 * log10(vol)) converted to Yamaha 0.75 dB TL steps
	double atten_db = -40.0 * std::log10(vol_norm);
	return clampU8(static_cast<int>(std::lround(atten_db / 0.75)), 0, 127);
}

uint8_t FmSynthEngine::computeOpuTotalLevel(const uint8_t *patch, uint32_t op_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity) const
{
	// op_idx: 0 = Modulator, 1 = Carrier
	uint8_t ui_level = patch[op_idx == 0 ? 5 : 6];
	if (ui_level == 0)
		return 127; // Hard mute at 0

	int tl = 99 - clampU8(ui_level, 0, 99);

	// Level Key Scaling (Hi / Lo around C4 = MIDI 60)
	uint8_t lks_hi = patch[op_idx == 0 ? 7 : 9];
	uint8_t lks_lo = patch[op_idx == 0 ? 8 : 10];
	if (note > 60 && lks_hi > 0)
		tl += static_cast<int>(std::lround(((note - 60) / 48.0) * lks_hi * 2.5));
	else if (note < 60 && lks_lo > 0)
		tl += static_cast<int>(std::lround(((60 - note) / 48.0) * lks_lo * 2.5));

	// Musical MIDI velocity response
	double vel_inv = static_cast<double>(127 - std::min<uint8_t>(velocity, 127)) / 127.0;
	tl += static_cast<int>(std::lround(vel_inv * (op_idx == 1 ? 18.0 : 6.0)));

	// Carrier-only CC7/CC11 channel volume attenuation (preserves FM timbre)
	if (op_idx == 1)
		tl += computeChannelVolumeAtten(midi_ch);

	return clampU8(tl, 0, 127);
}

uint8_t FmSynthEngine::computeOpzTotalLevel(const uint8_t *patch, uint32_t op_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity) const
{
	uint32_t base = 14 + op_idx * 17;
	uint8_t ui_level = patch[base + 0];
	if (ui_level == 0)
		return 127; // Hard mute at 0 (matches unused operators in Init Alg 7)

	// Yamaha DSR-2000 0..63 level maps 1:1 to 0.75 dB OPZ TL steps (verified on DSR2000_voice_dump.syx)
	int tl = 63 - clampU8(ui_level, 0, 63);

	bool is_carrier = ((opzCarrierMaskForPatch(patch) & (1u << op_idx)) != 0);

	// Level Key Scaling (Low / High around C4 = MIDI 60)
	uint8_t lks_lo = patch[base + 14];
	uint8_t lks_hi = patch[base + 15];
	if (note < 60 && lks_lo > 0)
		tl += static_cast<int>(std::lround(((60 - note) / 48.0) * lks_lo * 2.5));
	else if (note > 60 && lks_hi > 0)
		tl += static_cast<int>(std::lround(((note - 60) / 48.0) * lks_hi * 2.5));

	// Per-operator Key Velocity Sensitivity + global Touch Sensitivity
	uint8_t op_kvs = patch[base + 13];
	uint8_t global_touch = patch[2];
	double vel_inv = static_cast<double>(127 - std::min<uint8_t>(velocity, 127)) / 127.0;
	double vel_scale = static_cast<double>(op_kvs) * 4.5 + (is_carrier ? static_cast<double>(global_touch) * 3.5 : 0.0);
	tl += static_cast<int>(std::lround(vel_inv * vel_scale));

	// Carrier-only CC7/CC11 channel volume attenuation
	if (is_carrier)
		tl += computeChannelVolumeAtten(midi_ch);

	return clampU8(tl, 0, 127);
}

// ============================================================================
// OPU (YM3420) Direct Register Writers
// ============================================================================

void FmSynthEngine::opuWriteGlobalRegs()
{
	// Classic ~5.5 Hz triangle vibrato LFO
	for (auto &chip : m_opu)
	{
		chip.write_reg(0x000, 0xC4);
		chip.write_reg(0x003, 0x02);
	}
}

void FmSynthEngine::opuWriteChannelPatchRegs(uint32_t slot_idx, const uint8_t *patch)
{
	uint32_t chip = slot_idx / OPU_VOICES_PER_CHIP;
	uint32_t ch = slot_idx % OPU_VOICES_PER_CHIP;
	uint8_t key_fb = static_cast<uint8_t>((m_chipKeyOn[slot_idx] ? 0x80u : 0x00u) | 0x60u | (patch[29] & 0x07u));
	m_opu[chip].write_reg(static_cast<uint16_t>(0x010 + ch), key_fb);
	m_opu[chip].write_reg(static_cast<uint16_t>(0x040 + ch),
	                      static_cast<uint8_t>(((patch[30] & 0x07u) << 4) | (patch[31] & 0x03u)));
}

void FmSynthEngine::opuWriteOpReleaseReg(uint32_t slot_idx, uint32_t op_idx, const uint8_t *patch, bool use_sustain_rr, bool force_damp)
{
	uint32_t chip = slot_idx / OPU_VOICES_PER_CHIP;
	uint32_t ch = slot_idx % OPU_VOICES_PER_CHIP;
	uint16_t op_reg = static_cast<uint16_t>(ch + op_idx * OPU_VOICES_PER_CHIP);
	uint8_t d1l = static_cast<uint8_t>(15 - clampU8(patch[op_idx == 0 ? 25 : 26], 0, 15));
	uint8_t rr;
	if (force_damp)
	{
		rr = 15;
	}
	else if (use_sustain_rr)
	{
		rr = static_cast<uint8_t>(15 - clampU8(patch[op_idx == 0 ? 32 : 33], 0, 15));
	}
	else
	{
		rr = static_cast<uint8_t>(15 - clampU8(patch[op_idx == 0 ? 27 : 28], 0, 15));
	}
	m_opu[chip].write_reg(static_cast<uint16_t>(0x100 + op_reg), static_cast<uint8_t>((d1l << 4) | (rr & 0x0F)));
}

void FmSynthEngine::opuWriteOpPatchRegs(uint32_t slot_idx, uint32_t op_idx, const uint8_t *patch)
{
	uint32_t chip = slot_idx / OPU_VOICES_PER_CHIP;
	uint32_t ch = slot_idx % OPU_VOICES_PER_CHIP;
	uint16_t op_reg = static_cast<uint16_t>(ch + op_idx * OPU_VOICES_PER_CHIP);
	uint8_t dt = encodeFineDetune(patch[op_idx == 0 ? 1 : 2]);
	uint8_t mul = patch[op_idx == 0 ? 3 : 4] & 0x0F;
	uint8_t rks = patch[op_idx == 0 ? 11 : 12] & 0x03;
	uint8_t ar = static_cast<uint8_t>(63 - clampU8(patch[op_idx == 0 ? 13 : 14], 0, 63));
	uint8_t am = patch[op_idx == 0 ? 15 : 16] & 0x01;
	uint8_t cdt = patch[op_idx == 0 ? 17 : 18] & 0x01;
	uint8_t d1r = static_cast<uint8_t>(63 - clampU8(patch[op_idx == 0 ? 19 : 20], 0, 63));
	uint8_t wf = patch[op_idx == 0 ? 21 : 22] & 0x03;
	uint8_t d2r = static_cast<uint8_t>(63 - clampU8(patch[op_idx == 0 ? 23 : 24], 0, 63));

	m_opu[chip].write_reg(static_cast<uint16_t>(0x060 + op_reg), static_cast<uint8_t>((dt << 4) | mul));
	m_opu[chip].write_reg(static_cast<uint16_t>(0x0A0 + op_reg), static_cast<uint8_t>((rks << 6) | ar));
	m_opu[chip].write_reg(static_cast<uint16_t>(0x0C0 + op_reg), static_cast<uint8_t>((am << 7) | (cdt << 6) | d1r));
	m_opu[chip].write_reg(static_cast<uint16_t>(0x0E0 + op_reg), static_cast<uint8_t>((wf << 6) | d2r));

	bool sustain_rr = (patch[36] != 0) || m_midiChannels[m_voices[slot_idx].midiChannel].sustainPedal;
	opuWriteOpReleaseReg(slot_idx, op_idx, patch, sustain_rr, m_voices[slot_idx].state == VoiceState::Damping);
}

void FmSynthEngine::opuSetKeyState(uint32_t slot_idx, const uint8_t *patch, bool key_on)
{
	uint32_t chip = slot_idx / OPU_VOICES_PER_CHIP;
	uint32_t ch = slot_idx % OPU_VOICES_PER_CHIP;
	m_chipKeyOn[slot_idx] = key_on;
	uint8_t reg = static_cast<uint8_t>((key_on ? 0x80u : 0x00u) | 0x60u | (patch[29] & 0x07u));
	m_opu[chip].write_reg(static_cast<uint16_t>(0x010 + ch), reg);
}

// ============================================================================
// OPZ (YM2414) Direct Register Writers
// ============================================================================

void FmSynthEngine::opzWriteGlobalRegs()
{
	uint8_t sync = (m_dsrParams[5] & 0x01u) << 4;
	uint8_t wave = m_dsrParams[6] & 0x03u;
	uint8_t reg1b = static_cast<uint8_t>(sync | wave);
	for (auto &chip : m_opz)
	{
		chip.write_reg(0x18, m_dsrParams[7]); // LFO Frequency (0..255)
		chip.write_reg(0x1B, reg1b);
	}
}

void FmSynthEngine::opzWriteChannelPatchRegs(uint32_t slot_idx, const uint8_t *patch)
{
	uint32_t chip = slot_idx / OPZ_VOICES_PER_CHIP;
	uint32_t ch = slot_idx % OPZ_VOICES_PER_CHIP;
	// Preserve key-on state and pan right bit (bit 7 = 1); do NOT touch 0x08 so key-on doesn't retrigger.
	uint8_t reg20 = static_cast<uint8_t>(0x80u |
	                                     (m_chipKeyOn[slot_idx] ? 0x40u : 0x00u) |
	                                     ((patch[1] & 0x07u) << 3) |
	                                     (patch[0] & 0x07u));
	// Ensure 0x08 does not match ch when updating feedback/algorithm live
	m_opz[chip].write_reg(0x08, static_cast<uint8_t>((ch + 1) & 0x07));
	m_opz[chip].write_reg(static_cast<uint8_t>(0x20 + ch), reg20);
	m_opz[chip].write_reg(static_cast<uint8_t>(0x38 + ch),
	                      static_cast<uint8_t>(((patch[12] & 0x07u) << 4) | (patch[13] & 0x03u)));
}

void FmSynthEngine::opzWriteOpWaveAndRelease(uint32_t slot_idx, uint32_t op_idx, const uint8_t *patch, bool force_damp)
{
	uint32_t chip = slot_idx / OPZ_VOICES_PER_CHIP;
	uint32_t ch = slot_idx % OPZ_VOICES_PER_CHIP;
	uint32_t base = 14 + op_idx * 17;
	uint8_t op_slot = static_cast<uint8_t>(ch + op_idx * 8);

	// ymfm_opz invariant: always write 0x40+slot (alt, bit 7=1) immediately BEFORE 0xE0+slot
	// so ymfm's internal preset buffer 0x140+slot stays synchronized when 0x08 is written on key-on.
	uint8_t wave = patch[base + 2] & 0x07;
	m_opz[chip].write_reg(static_cast<uint8_t>(0x40 + op_slot), static_cast<uint8_t>(0x80u | (wave << 4)));

	uint8_t d1l = static_cast<uint8_t>(15 - clampU8(patch[base + 10], 0, 15));
	uint8_t rr = force_damp ? 15u : static_cast<uint8_t>(15 - clampU8(patch[base + 12], 0, 15));
	m_opz[chip].write_reg(static_cast<uint8_t>(0xE0 + op_slot), static_cast<uint8_t>((d1l << 4) | (rr & 0x0F)));
}

void FmSynthEngine::opzWriteOpPatchRegs(uint32_t slot_idx, uint32_t op_idx, const uint8_t *patch)
{
	uint32_t chip = slot_idx / OPZ_VOICES_PER_CHIP;
	uint32_t ch = slot_idx % OPZ_VOICES_PER_CHIP;
	uint32_t base = 14 + op_idx * 17;
	uint8_t op_slot = static_cast<uint8_t>(ch + op_idx * 8);

	uint8_t mul = patch[base + 1] & 0x0F;
	uint8_t fix_range = patch[base + 3] & 0x07;
	uint8_t dt1 = patch[base + 4] & 0x07;
	uint8_t am = patch[base + 5] & 0x01;
	uint8_t fix_mode = patch[base + 7] & 0x01;
	uint8_t ar = static_cast<uint8_t>(31 - clampU8(patch[base + 8], 0, 31));
	uint8_t d1r = static_cast<uint8_t>(31 - clampU8(patch[base + 9], 0, 31));
	uint8_t d2r = static_cast<uint8_t>(31 - clampU8(patch[base + 11], 0, 31));
	uint8_t rks = patch[base + 16] & 0x03;

	// 0x40+slot (bit 7 = 0): DT1/MUL or FixRange/FixFreq
	uint8_t upper40 = fix_mode ? fix_range : dt1;
	m_opz[chip].write_reg(static_cast<uint8_t>(0x40 + op_slot), static_cast<uint8_t>((upper40 << 4) | mul));
	// 0x80+slot: KSR / FixMode / AR
	m_opz[chip].write_reg(static_cast<uint8_t>(0x80 + op_slot), static_cast<uint8_t>((rks << 6) | (fix_mode << 5) | ar));
	// 0xA0+slot: AM / D1R
	m_opz[chip].write_reg(static_cast<uint8_t>(0xA0 + op_slot), static_cast<uint8_t>((am << 7) | d1r));
	// 0xC0+slot (bit 5 = 0): DT2=0 / D2R
	m_opz[chip].write_reg(static_cast<uint8_t>(0xC0 + op_slot), d2r);
	// 0x40+slot (alt, wave) + 0xE0+slot (D1L/RR)
	opzWriteOpWaveAndRelease(slot_idx, op_idx, patch, m_voices[slot_idx].state == VoiceState::Damping);
}

void FmSynthEngine::opzSetKeyState(uint32_t slot_idx, const uint8_t *patch, bool key_on)
{
	uint32_t chip = slot_idx / OPZ_VOICES_PER_CHIP;
	uint32_t ch = slot_idx % OPZ_VOICES_PER_CHIP;
	m_chipKeyOn[slot_idx] = key_on;
	uint8_t reg20 = static_cast<uint8_t>(0x80u |
	                                     (key_on ? 0x40u : 0x00u) |
	                                     ((patch[1] & 0x07u) << 3) |
	                                     (patch[0] & 0x07u));
	// ymfm_opz key-on/key-off sequence: write channel index to 0x08, then 0x20+ch
	m_opz[chip].write_reg(0x08, static_cast<uint8_t>(ch & 0x07));
	m_opz[chip].write_reg(static_cast<uint8_t>(0x20 + ch), reg20);
}

// ============================================================================
// OPLL (YM2413) Direct Register Writers & Exact XC194A0 CPU-FX VM
// ============================================================================

void FmSynthEngine::opllWriteCustomPatch()
{
	const auto &p = m_opllParams;
	uint8_t r0 = static_cast<uint8_t>(((p[16] & 1u) << 7) | ((p[18] & 1u) << 6) |
	                                  ((p[20] & 1u) << 5) | ((p[22] & 1u) << 4) | (p[1] & 0x0Fu));
	uint8_t r1 = static_cast<uint8_t>(((p[17] & 1u) << 7) | ((p[19] & 1u) << 6) |
	                                  ((p[21] & 1u) << 5) | ((p[23] & 1u) << 4) | (p[2] & 0x0Fu));
	uint8_t r2 = static_cast<uint8_t>(((p[14] & 3u) << 6) | ((63 - clampU8(p[0], 0, 63)) & 0x3Fu));
	uint8_t r3 = static_cast<uint8_t>(((p[15] & 3u) << 6) | ((p[4] & 1u) << 4) |
	                                  ((p[3] & 1u) << 3) | (p[5] & 0x07u));
	uint8_t r4 = static_cast<uint8_t>(((p[6] & 0x0Fu) << 4) | (p[8] & 0x0Fu));
	uint8_t r5 = static_cast<uint8_t>(((p[7] & 0x0Fu) << 4) | (p[9] & 0x0Fu));
	uint8_t r6 = static_cast<uint8_t>((((15 - clampU8(p[10], 0, 15)) & 0x0Fu) << 4) | (p[12] & 0x0Fu));
	uint8_t r7 = static_cast<uint8_t>((((15 - clampU8(p[11], 0, 15)) & 0x0Fu) << 4) | (p[13] & 0x0Fu));

	for (auto &chip : m_opll)
	{
		chip.write_reg(0x00, r0);
		chip.write_reg(0x01, r1);
		chip.write_reg(0x02, r2);
		chip.write_reg(0x03, r3);
		chip.write_reg(0x04, r4);
		chip.write_reg(0x05, r5);
		chip.write_reg(0x06, r6);
		chip.write_reg(0x07, r7);
	}
}

void FmSynthEngine::opllWriteChannelPitchAndKey(uint32_t slot_idx, uint16_t pitch12, bool key_on, bool sustain)
{
	uint32_t chip = slot_idx / OPLL_VOICES_PER_CHIP;
	uint32_t ch = slot_idx % OPLL_VOICES_PER_CHIP;
	m_chipKeyOn[slot_idx] = key_on;
	uint8_t fnum_lo = static_cast<uint8_t>(pitch12 & 0xFFu);
	uint8_t hi = static_cast<uint8_t>(((pitch12 >> 8) & 0x0Fu) |
	                                  (key_on ? 0x10u : 0x00u) |
	                                  (sustain ? 0x20u : 0x00u));
	m_opll[chip].write_reg(static_cast<uint8_t>(0x10 + ch), fnum_lo);
	m_opll[chip].write_reg(static_cast<uint8_t>(0x20 + ch), hi);
}

void FmSynthEngine::opllWriteChannelInstVol(uint32_t slot_idx)
{
	uint32_t chip = slot_idx / OPLL_VOICES_PER_CHIP;
	uint32_t ch = slot_idx % OPLL_VOICES_PER_CHIP;
	const auto &v = m_voices[slot_idx];
	uint8_t atten = computeOpllVolumeAtten(slot_idx);
	uint8_t reg30 = static_cast<uint8_t>(((v.opllInst & 0x0Fu) << 4) | (atten & 0x0Fu));
	m_opll[chip].write_reg(static_cast<uint8_t>(0x30 + ch), reg30);
}

void FmSynthEngine::opllFxApplyPitch(uint32_t slot_idx)
{
	auto &v = m_voices[slot_idx];
	if (v.opllFxId < 0 || v.opllFxId >= 24 || (v.opllFxFlags & 0x80u) == 0)
		return;

	uint16_t idx = kOpllFxOffsets[v.opllFxId] + v.opllFxStep;
	if (idx >= kOpllFxOffsets[v.opllFxId + 1])
		return;

	const uint8_t *step = kOpllFxSteps[idx];
	v.opllCurrPitch12 = applyOpllFxPitchOffset(v.opllBasePitch12, step[0], step[1]);
	bool sust = (v.voiceProgram < 0 && m_opllParams[31] != 0) || m_midiChannels[v.midiChannel & 0x0F].sustainPedal;
	opllWriteChannelPitchAndKey(slot_idx, v.opllCurrPitch12, m_chipKeyOn[slot_idx], sust);
}

void FmSynthEngine::opllFxAdvanceStep(uint32_t slot_idx)
{
	// Mirrors XC194A0 $C6E7..$C784
	auto &v = m_voices[slot_idx];
	if (v.opllFxId < 0 || v.opllFxId >= 24)
		return;

	uint16_t idx = kOpllFxOffsets[v.opllFxId] + v.opllFxStep;
	if (idx >= kOpllFxOffsets[v.opllFxId + 1])
	{
		v.opllFxFlags = 0;
		return;
	}

	const uint8_t *step = kOpllFxSteps[idx];
	uint8_t dur = step[3] & 0x3Fu;
	v.opllFxTimer = dur;
	if (step[3] == 0)
	{
		v.opllFxFlags &= 0x3Fu; // End of script
		return;
	}

	uint8_t loop_ctrl = (step[1] >> 4) & 0x07u;
	if (loop_ctrl == 0)
		v.opllFxStep++;
	else if (loop_ctrl == 7)
		v.opllFxStep = 0;
	else
		v.opllFxStep = (v.opllFxStep >= loop_ctrl) ? static_cast<uint8_t>(v.opllFxStep - loop_ctrl) : 0;
}

void FmSynthEngine::opllFxInitSlot(uint32_t slot_idx)
{
	auto &v = m_voices[slot_idx];
	v.opllFxStep = 0;
	v.opllFxTimer = 0;
	v.opllRetrigSamplesLeft = 0;
	v.opllCurrPitch12 = v.opllBasePitch12;
	v.opllFxAtten = v.opllBaseAtten;

	if (v.opllFxId < 0 || v.opllFxId >= 24)
	{
		v.opllFxFlags = 0;
		return;
	}

	// Mirrors $DFC1..$DFC8: step 0's low attenuation nibble is OR'd into initial attenuation
	const uint8_t *step0 = kOpllFxSteps[kOpllFxOffsets[v.opllFxId]];
	v.opllFxAtten = static_cast<uint8_t>((v.opllBaseAtten | (step0[2] & 0x0Fu)) & 0x0Fu);
	v.opllFxFlags = 0xC0u; // bit 7 = pitch active, bit 6 = key/vol active

	// Apply step 0 pitch offset before initial Key-On ($CCC4), then load step 0 timer & advance step ($CCC9)
	v.opllCurrPitch12 = applyOpllFxPitchOffset(v.opllBasePitch12, step0[0], step0[1]);
	opllFxAdvanceStep(slot_idx);
}

void FmSynthEngine::opllFxOnTimerZero(uint32_t slot_idx)
{
	// Mirrors XC194A0 $C7C6..$C8A1
	auto &v = m_voices[slot_idx];
	if (v.opllFxId < 0 || v.opllFxId >= 24)
		return;

	uint16_t idx = kOpllFxOffsets[v.opllFxId] + v.opllFxStep;
	if (idx >= kOpllFxOffsets[v.opllFxId + 1])
	{
		v.opllFxFlags = 0;
		return;
	}

	const uint8_t *step = kOpllFxSteps[idx];
	uint8_t b2 = step[2];
	bool sust = (v.voiceProgram < 0 && m_opllParams[31] != 0) || m_midiChannels[v.midiChannel & 0x0F].sustainPedal;

	// Bit 5 (0x20): Key-Off before updating pitch/volume
	bool did_key_off = false;
	if ((v.opllFxFlags & 0x40u) != 0 && (b2 & 0x20u) != 0)
	{
		opllWriteChannelPitchAndKey(slot_idx, v.opllCurrPitch12, false, false);
		v.opllRetrigSamplesLeft = 0;
		did_key_off = true;
	}

	// Apply this step's pitch offset
	opllFxApplyPitch(slot_idx);

	// Bits 0..4 of b2: absolute or incremental volume attenuation
	if ((v.opllFxFlags & 0x40u) != 0)
	{
		uint8_t vol_cmd = b2 & 0x1Fu;
		if (vol_cmd != 0)
		{
			uint8_t next_atten;
			if ((vol_cmd & 0x10u) != 0)
			{
				next_atten = vol_cmd & 0x0Fu;
			}
			else
			{
				next_atten = static_cast<uint8_t>((v.opllFxAtten + (vol_cmd & 0x0Fu)) & 0x0Fu);
				if (next_atten == 0 || next_atten == 15)
					v.opllFxFlags &= static_cast<uint8_t>(~0x40u);
			}
			v.opllFxAtten = next_atten;
			opllWriteChannelInstVol(slot_idx);
		}

		// Bit 6 (0x40): Key-On retrigger if note is still held.
		// When both 0x20 (Key-Off) and 0x40 (Key-On) are set in the same step, defer Key-On by
		// ~8 YM2413 samples (~160 us, matching the HD6301 gap between $C820 and $C899) so ymfm
		// clocks through key_on=0 and triggers EG_DEPRESS -> EG_ATTACK cleanly.
		if ((b2 & 0x40u) != 0 && (v.state == VoiceState::Active || v.state == VoiceState::Sustained))
		{
			if (did_key_off)
				v.opllRetrigSamplesLeft = 8;
			else
				opllWriteChannelPitchAndKey(slot_idx, v.opllCurrPitch12, true, sust);
		}
	}

	opllFxAdvanceStep(slot_idx);
}

void FmSynthEngine::tickOpllFx()
{
	// Mirrors XC194A0 $C8A2..$C8D6
	for (uint32_t i = 0; i < OPLL_VOICES; i++)
	{
		auto &v = m_voices[i];
		if (v.state == VoiceState::Free || v.state == VoiceState::Damping)
			continue;
		if (v.opllFxId < 0 || (v.opllFxFlags & 0xC0u) == 0)
			continue;

		v.opllFxTimer = static_cast<uint8_t>((v.opllFxTimer - 1u) & 0x3Fu);
		if (v.opllFxTimer == 0)
			opllFxOnTimerZero(i);
		else
			opllFxApplyPitch(i);
	}
}

// ============================================================================
// Voice Parameter Updates (Pitch, Levels, Pan)
// ============================================================================

void FmSynthEngine::updateVoicePitch(uint32_t slot_idx)
{
	auto &v = m_voices[slot_idx];
	const auto &mc = m_midiChannels[v.midiChannel & 0x0F];
	float bend_semis = (static_cast<float>(mc.pitchBend) / 8192.0f) * mc.bendRangeSemitones + v.glideSemitones;

	if (m_activeChip == CHIP_OPLL)
	{
		v.opllBasePitch12 = encodeOpllPitch12(v.midiNote, mc.voiceTranspose, bend_semis, v.detuneCents);
		if (v.opllFxId >= 0 && (v.opllFxFlags & 0x80u) != 0)
		{
			opllFxApplyPitch(slot_idx);
		}
		else
		{
			v.opllCurrPitch12 = v.opllBasePitch12;
			bool sust = (v.voiceProgram < 0 && m_opllParams[31] != 0) || mc.sustainPedal;
			opllWriteChannelPitchAndKey(slot_idx, v.opllCurrPitch12, m_chipKeyOn[slot_idx], sust);
		}
		return;
	}

	uint8_t kc = 0, kf = 0;
	encodeMidiPitch(v.midiNote, mc.voiceTranspose, bend_semis, v.detuneCents, kc, kf);

	if (m_activeChip == CHIP_OPU)
	{
		uint32_t chip = slot_idx / OPU_VOICES_PER_CHIP;
		uint32_t ch = slot_idx % OPU_VOICES_PER_CHIP;
		m_opu[chip].write_reg(static_cast<uint16_t>(0x020 + ch), kc);
		m_opu[chip].write_reg(static_cast<uint16_t>(0x030 + ch), kf);
	}
	else
	{
		uint32_t chip = slot_idx / OPZ_VOICES_PER_CHIP;
		uint32_t ch = slot_idx % OPZ_VOICES_PER_CHIP;
		m_opz[chip].write_reg(static_cast<uint8_t>(0x28 + ch), kc);
		// Preserve bit 0 = 1 on 0x30+ch so ymfm_opz ch_output_0 stays enabled
		m_opz[chip].write_reg(static_cast<uint8_t>(0x30 + ch), static_cast<uint8_t>(kf | 0x01u));
	}
}

void FmSynthEngine::updateVoiceLevels(uint32_t slot_idx)
{
	const auto &v = m_voices[slot_idx];
	if (m_activeChip == CHIP_OPU)
	{
		uint32_t chip = slot_idx / OPU_VOICES_PER_CHIP;
		uint32_t ch = slot_idx % OPU_VOICES_PER_CHIP;
		const uint8_t *patch = getPssPatch(v.voiceProgram);
		uint8_t tl_mod = computeOpuTotalLevel(patch, 0, v.midiChannel, v.midiNote, v.velocity);
		uint8_t tl_car = computeOpuTotalLevel(patch, 1, v.midiChannel, v.midiNote, v.velocity);
		m_opu[chip].write_reg(static_cast<uint16_t>(0x080 + ch), tl_mod);
		m_opu[chip].write_reg(static_cast<uint16_t>(0x080 + ch + OPU_VOICES_PER_CHIP), tl_car);
	}
	else if (m_activeChip == CHIP_OPZ)
	{
		uint32_t chip = slot_idx / OPZ_VOICES_PER_CHIP;
		uint32_t ch = slot_idx % OPZ_VOICES_PER_CHIP;
		const uint8_t *patch = getDsrPatch(v.voiceProgram);
		for (uint32_t op = 0; op < 4; op++)
		{
			uint8_t tl = computeOpzTotalLevel(patch, op, v.midiChannel, v.midiNote, v.velocity);
			m_opz[chip].write_reg(static_cast<uint8_t>(0x60 + ch + op * 8), tl);
		}
	}
	else
	{
		opllWriteChannelInstVol(slot_idx);
	}
}

void FmSynthEngine::updateVoicePan(uint32_t slot_idx)
{
	const auto &v = m_voices[slot_idx];
	const auto &mc = m_midiChannels[v.midiChannel & 0x0F];
	// Combine MIDI CC10 pan (-1..+1) with voice chorus pan offset (-1..+1)
	float cc_pan = (static_cast<float>(mc.pan) - 64.0f) / 63.0f;
	float pan = std::clamp(cc_pan + v.panOffset, -1.0f, 1.0f);
	float angle = (pan + 1.0f) * 0.25f * kPi; // 0 .. pi/2 (constant-power pan)
	m_panLeft[slot_idx] = std::cos(angle);
	m_panRight[slot_idx] = std::sin(angle);
}

void FmSynthEngine::updateChannelVoices(uint8_t midi_ch, bool pitch, bool levels, bool pan)
{
	uint32_t n = maxVoices();
	for (uint32_t i = 0; i < n; i++)
	{
		if (m_voices[i].state == VoiceState::Free)
			continue;
		if (m_voices[i].midiChannel != midi_ch)
			continue;
		if (pitch) updateVoicePitch(i);
		if (levels) updateVoiceLevels(i);
		if (pan) updateVoicePan(i);
	}
}

// ============================================================================
// Firmware Voice Allocation, Anti-Click Damping, Mono Legato & Chorus
// ============================================================================

bool FmSynthEngine::isSlotHwActive(uint32_t slot_idx) const
{
	if (m_activeChip == CHIP_OPU)
		return m_opu[slot_idx / OPU_VOICES_PER_CHIP].is_channel_active(slot_idx % OPU_VOICES_PER_CHIP);
	if (m_activeChip == CHIP_OPZ)
		return m_opz[slot_idx / OPZ_VOICES_PER_CHIP].is_channel_active(slot_idx % OPZ_VOICES_PER_CHIP);
	return m_opll[slot_idx / OPLL_VOICES_PER_CHIP].is_channel_active(slot_idx % OPLL_VOICES_PER_CHIP);
}

bool FmSynthEngine::isChipInstanceActive(uint32_t chip_idx, uint32_t voices_per_chip) const
{
	uint32_t base = chip_idx * voices_per_chip;
	for (uint32_t ch = 0; ch < voices_per_chip; ch++)
	{
		uint32_t slot = base + ch;
		if (m_voices[slot].state != VoiceState::Free)
			return true;
		if (isSlotHwActive(slot))
			return true;
	}
	return false;
}

int FmSynthEngine::allocateVoiceSlot(uint8_t midi_ch, uint8_t note, uint32_t exclude_mask)
{
	uint32_t n = maxVoices();

	// 1. Prefer reusing a slot already holding the exact same (midiChannel, note)
	for (uint32_t i = 0; i < n; i++)
	{
		if ((exclude_mask & (1u << i)) != 0)
			continue;
		if (m_voices[i].state != VoiceState::Free)
		{
			bool use_pending = (m_voices[i].state == VoiceState::Damping && m_voices[i].pending.valid);
			uint8_t slot_ch = use_pending ? m_voices[i].pending.midiChannel : m_voices[i].midiChannel;
			uint8_t slot_note = use_pending ? m_voices[i].pending.midiNote : m_voices[i].midiNote;
			if (slot_ch == midi_ch && slot_note == note)
				return static_cast<int>(i);
		}
	}

	// 2. Prefer any truly Free slot (and among Free slots, prefer one already holding this channel's program)
	int free_fallback = -1;
	int16_t wanted_prog = m_midiChannels[midi_ch & 0x0F].program;
	for (uint32_t i = 0; i < n; i++)
	{
		if ((exclude_mask & (1u << i)) != 0)
			continue;
		if (m_voices[i].state == VoiceState::Free)
		{
			if (m_voices[i].loadedProgram == wanted_prog)
				return static_cast<int>(i);
			if (free_fallback < 0)
				free_fallback = static_cast<int>(i);
		}
	}
	if (free_fallback >= 0)
		return free_fallback;

	// 3. Score remaining slots (libADLMIDI-style priority: Damping > oldest Releasing > Sustained > Active)
	int best_slot = -1;
	int64_t best_score = -1;
	for (uint32_t i = 0; i < n; i++)
	{
		if ((exclude_mask & (1u << i)) != 0)
			continue;
		const auto &v = m_voices[i];
		int64_t score = 0;
		switch (v.state)
		{
		case VoiceState::Free:
			score = 1000000000LL;
			break;
		case VoiceState::Damping:
			score = 500000000LL + static_cast<int64_t>(v.ageTicks);
			break;
		case VoiceState::Releasing:
			score = 200000000LL + static_cast<int64_t>(v.releaseTicks);
			break;
		case VoiceState::Sustained:
			score = 100000000LL + static_cast<int64_t>(v.ageTicks);
			break;
		case VoiceState::Active:
			score = static_cast<int64_t>(v.ageTicks);
			break;
		}
		if (score > best_score)
		{
			best_score = score;
			best_slot = static_cast<int>(i);
		}
	}
	return best_slot;
}

void FmSynthEngine::dampVoiceSlot(uint32_t slot_idx)
{
	int16_t prog = m_voices[slot_idx].voiceProgram;
	if (m_activeChip == CHIP_OPU)
	{
		const uint8_t *patch = getPssPatch(prog);
		opuWriteOpReleaseReg(slot_idx, 0, patch, false, true);
		opuWriteOpReleaseReg(slot_idx, 1, patch, false, true);
		opuSetKeyState(slot_idx, patch, false);
	}
	else if (m_activeChip == CHIP_OPZ)
	{
		const uint8_t *patch = getDsrPatch(prog);
		for (uint32_t op = 0; op < 4; op++)
			opzWriteOpWaveAndRelease(slot_idx, op, patch, true);
		opzSetKeyState(slot_idx, patch, false);
	}
	else
	{
		uint32_t chip = slot_idx / OPLL_VOICES_PER_CHIP;
		uint32_t ch = slot_idx % OPLL_VOICES_PER_CHIP;
		m_voices[slot_idx].opllFxFlags = 0;
		m_voices[slot_idx].opllRetrigSamplesLeft = 0;
		m_opll[chip].write_reg(static_cast<uint8_t>(0x30 + ch),
		                       static_cast<uint8_t>(((m_voices[slot_idx].opllInst & 0x0Fu) << 4) | 0x0Fu));
		opllWriteChannelPitchAndKey(slot_idx, m_voices[slot_idx].opllCurrPitch12, false, false);
	}
}

void FmSynthEngine::startVoiceImmediate(uint32_t slot_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity,
                                        float detune_cents, float pan_offset, uint8_t opll_layer,
                                        float glide_semitones, float glide_step_per_ms)
{
	auto &v = m_voices[slot_idx];
	int16_t prog = m_midiChannels[midi_ch & 0x0F].program;

	v.state = VoiceState::Active;
	v.midiChannel = midi_ch;
	v.midiNote = note;
	v.velocity = velocity;
	v.voiceProgram = prog;
	v.ageTicks = 0;
	v.releaseTicks = 0;
	v.dampTicksLeft = 0;
	v.sostenutoHeld = false;
	v.detuneCents = detune_cents;
	v.panOffset = pan_offset;
	v.glideSemitones = glide_semitones;
	v.glideStepPerMs = glide_step_per_ms;
	v.opllLayer = opll_layer;
	v.pending.valid = false;

	if (m_activeChip == CHIP_OPLL)
	{
		const auto &mc = m_midiChannels[midi_ch & 0x0F];
		if (prog >= 0)
		{
			// Multitimbral demo channel: use YM2413 built-in ROM instrument 1..15
			v.opllInst = clampU8(prog, 1, 15);
			v.opllBaseAtten = 0;
			v.opllFxId = -1;
		}
		else
		{
			bool is_l2 = (opll_layer != 0) && (m_opllParams[27] != 0);
			v.opllInst = is_l2
				? static_cast<uint8_t>((m_opllParams[27] - 1) & 0x0F)
				: static_cast<uint8_t>(m_opllParams[24] & 0x0F);
			v.opllBaseAtten = static_cast<uint8_t>(15 - clampU8(m_opllParams[is_l2 ? 28 : 25], 0, 15));
			uint8_t fx_param = m_opllParams[is_l2 ? 29 : 26];
			v.opllFxId = (fx_param >= 1 && fx_param <= 24) ? static_cast<int8_t>(fx_param - 1) : -1;
		}

		float bend_semis = (static_cast<float>(mc.pitchBend) / 8192.0f) * mc.bendRangeSemitones + v.glideSemitones;
		v.opllBasePitch12 = encodeOpllPitch12(note, mc.voiceTranspose, bend_semis, detune_cents);
		opllFxInitSlot(slot_idx);
		v.loadedProgram = prog;

		opllWriteChannelInstVol(slot_idx);
		updateVoicePan(slot_idx);
		bool sust = (prog < 0 && m_opllParams[31] != 0) || mc.sustainPedal;
		opllWriteChannelPitchAndKey(slot_idx, v.opllCurrPitch12, true, sust);
		return;
	}

	// Program this hardware slot's registers if switching patches (or always refresh live patch)
	if (v.loadedProgram != prog || prog < 0)
	{
		applySlotPatchRegs(slot_idx, prog);
	}
	else
	{
		// Restore normal release rates (clearing any damp RR=15) before Key-On
		if (m_activeChip == CHIP_OPU)
		{
			const uint8_t *patch = getPssPatch(prog);
			bool sustain_rr = (patch[36] != 0) || m_midiChannels[midi_ch & 0x0F].sustainPedal;
			opuWriteOpReleaseReg(slot_idx, 0, patch, sustain_rr, false);
			opuWriteOpReleaseReg(slot_idx, 1, patch, sustain_rr, false);
		}
		else
		{
			const uint8_t *patch = getDsrPatch(prog);
			for (uint32_t op = 0; op < 4; op++)
				opzWriteOpWaveAndRelease(slot_idx, op, patch, false);
		}
	}

	updateVoicePitch(slot_idx);
	updateVoiceLevels(slot_idx);
	updateVoicePan(slot_idx);

	if (m_activeChip == CHIP_OPU)
		opuSetKeyState(slot_idx, getPssPatch(prog), true);
	else
		opzSetKeyState(slot_idx, getDsrPatch(prog), true);
}

void FmSynthEngine::triggerVoiceSlot(uint32_t slot_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity,
                                     float detune_cents, float pan_offset, uint8_t opll_layer,
                                     float glide_semitones, float glide_step_per_ms)
{
	auto &v = m_voices[slot_idx];
	bool hw_active = isSlotHwActive(slot_idx);

	if (v.state == VoiceState::Free && !hw_active)
	{
		startVoiceImmediate(slot_idx, midi_ch, note, velocity, detune_cents, pan_offset, opll_layer,
		                    glide_semitones, glide_step_per_ms);
		return;
	}

	// Anti-click damp window: fast release (RR=15) + key-off for ~2 ms, then trigger queued note cleanly
	v.state = VoiceState::Damping;
	v.dampTicksLeft = kDampDurationMs;
	v.pending.valid = true;
	v.pending.midiChannel = midi_ch;
	v.pending.midiNote = note;
	v.pending.velocity = velocity;
	v.pending.detuneCents = detune_cents;
	v.pending.panOffset = pan_offset;
	v.pending.opllLayer = opll_layer;
	v.pending.glideSemitones = glide_semitones;
	v.pending.glideStepPerMs = glide_step_per_ms;
	dampVoiceSlot(slot_idx);
}

void FmSynthEngine::releaseVoiceSlot(uint32_t slot_idx)
{
	auto &v = m_voices[slot_idx];
	v.state = VoiceState::Releasing;
	v.releaseTicks = 0;
	v.sostenutoHeld = false;

	if (m_activeChip == CHIP_OPU)
	{
		const uint8_t *patch = getPssPatch(v.voiceProgram);
		bool sustain_rr = (patch[36] != 0) || m_midiChannels[v.midiChannel & 0x0F].sustainPedal;
		opuWriteOpReleaseReg(slot_idx, 0, patch, sustain_rr, false);
		opuWriteOpReleaseReg(slot_idx, 1, patch, sustain_rr, false);
		opuSetKeyState(slot_idx, patch, false);
	}
	else if (m_activeChip == CHIP_OPZ)
	{
		const uint8_t *patch = getDsrPatch(v.voiceProgram);
		for (uint32_t op = 0; op < 4; op++)
			opzWriteOpWaveAndRelease(slot_idx, op, patch, false);
		opzSetKeyState(slot_idx, patch, false);
	}
	else
	{
		// Mirrors XC194A0 $E028: clear bit 6 (key/vol FX) on Note Off while pitch FX (bit 7) may trail out
		v.opllFxFlags &= static_cast<uint8_t>(~0x40u);
		v.opllRetrigSamplesLeft = 0;
		bool sust = (v.voiceProgram < 0 && m_opllParams[31] != 0) || m_midiChannels[v.midiChannel & 0x0F].sustainPedal;
		opllWriteChannelPitchAndKey(slot_idx, v.opllCurrPitch12, false, sust);
	}
}

void FmSynthEngine::retriggerLfoEnvelope()
{
	if (m_activeChip == CHIP_OPLL)
		return;

	if (m_activeChip == CHIP_OPU)
	{
		uint8_t delay = m_pssParams[34];
		if (m_pssParams[35] != 0 && delay > 0)
		{
			m_lfoDelayTicksLeft = static_cast<uint32_t>(delay) * 12u;
			m_lfoRampLevel = 0.0f;
		}
		else
		{
			m_lfoDelayTicksLeft = 0;
			m_lfoRampLevel = 1.0f;
		}
	}
	else
	{
		uint8_t delay = m_dsrParams[8];
		uint8_t ramp = m_dsrParams[9];
		if (delay > 0 || ramp > 0)
		{
			m_lfoDelayTicksLeft = static_cast<uint32_t>(delay) * 10u;
			m_lfoRampLevel = 0.0f;
		}
		else
		{
			m_lfoDelayTicksLeft = 0;
			m_lfoRampLevel = 1.0f;
		}
	}
	writeEffectiveLfoDepth();
}

void FmSynthEngine::writeEffectiveLfoDepth()
{
	if (m_activeChip == CHIP_OPLL)
		return;

	// Combine max CC1 mod wheel across active MIDI channels
	uint8_t max_mod = 0;
	for (const auto &mc : m_midiChannels)
	{
		if (mc.modWheel > max_mod)
			max_mod = mc.modWheel;
	}

	uint8_t pmd = 0;
	uint8_t amd = 0;

	if (m_activeChip == CHIP_OPU)
	{
		if (m_pssParams[35] != 0) // Vibrato Enable
		{
			pmd = static_cast<uint8_t>(std::lround(48.0f * m_lfoRampLevel));
			amd = static_cast<uint8_t>(std::lround(48.0f * m_lfoRampLevel));
		}
		pmd = clampU8(static_cast<int>(pmd) + (max_mod >> 1), 0, 127);

		if (pmd != m_lastWrittenPmd)
		{
			for (auto &chip : m_opu) chip.write_reg(0x001, pmd);
			m_lastWrittenPmd = pmd;
		}
		if (amd != m_lastWrittenAmd)
		{
			for (auto &chip : m_opu) chip.write_reg(0x002, amd);
			m_lastWrittenAmd = amd;
		}
	}
	else
	{
		pmd = static_cast<uint8_t>(std::lround(static_cast<float>(m_dsrParams[10] & 0x7F) * m_lfoRampLevel));
		amd = static_cast<uint8_t>(std::lround(static_cast<float>(m_dsrParams[11] & 0x7F) * m_lfoRampLevel));
		pmd = clampU8(static_cast<int>(pmd) + (max_mod >> 1), 0, 127);

		if (pmd != m_lastWrittenPmd)
		{
			for (auto &chip : m_opz) chip.write_reg(0x19, static_cast<uint8_t>(0x80u | pmd));
			m_lastWrittenPmd = pmd;
		}
		if (amd != m_lastWrittenAmd)
		{
			for (auto &chip : m_opz) chip.write_reg(0x19, amd);
			m_lastWrittenAmd = amd;
		}
	}
}

void FmSynthEngine::tickFirmware()
{
	uint32_t n = maxVoices();

	for (uint32_t i = 0; i < n; i++)
	{
		auto &v = m_voices[i];
		if (v.state == VoiceState::Free)
			continue;

		v.ageTicks++;

		if (v.state == VoiceState::Damping)
		{
			if (v.dampTicksLeft > 0)
				v.dampTicksLeft--;
			if (v.dampTicksLeft == 0)
			{
				if (v.pending.valid)
				{
					PendingNote p = v.pending;
					startVoiceImmediate(i, p.midiChannel, p.midiNote, p.velocity, p.detuneCents, p.panOffset, p.opllLayer,
					                    p.glideSemitones, p.glideStepPerMs);
				}
				else
				{
					v.state = VoiceState::Free;
				}
			}
		}
		else
		{
			// Linear portamento glide (1 ms firmware tick)
			if (v.glideSemitones != 0.0f)
			{
				if (!m_portamentoEnabled || v.glideStepPerMs <= 0.0f)
				{
					v.glideSemitones = 0.0f;
					v.glideStepPerMs = 0.0f;
				}
				else if (v.glideSemitones > 0.0f)
				{
					v.glideSemitones = std::max(0.0f, v.glideSemitones - v.glideStepPerMs);
				}
				else
				{
					v.glideSemitones = std::min(0.0f, v.glideSemitones + v.glideStepPerMs);
				}
				updateVoicePitch(i);
			}

			if (v.state == VoiceState::Releasing)
			{
				v.releaseTicks++;
				bool hw_active = isSlotHwActive(i);

				if (!hw_active && v.releaseTicks >= 4)
				{
					v.opllFxFlags = 0;
					v.glideSemitones = 0.0f;
					v.glideStepPerMs = 0.0f;
					v.state = VoiceState::Free;
				}
			}
		}
	}

	// Advance LFO delay and ramp
	if (m_lfoDelayTicksLeft > 0)
	{
		m_lfoDelayTicksLeft--;
	}
	else if (m_lfoRampLevel < 1.0f)
	{
		float ramp_ms = 200.0f;
		if (m_activeChip == CHIP_OPZ)
		{
			uint8_t ramp = m_dsrParams[9];
			ramp_ms = (ramp == 0) ? 1.0f : static_cast<float>(ramp) * 15.0f;
		}
		m_lfoRampLevel = std::min(1.0f, m_lfoRampLevel + (1.0f / ramp_ms));
		writeEffectiveLfoDepth();
	}
}

// ============================================================================
// YM2413 (OPLL) Silicon FM Rhythm Engine (Dedicated Chip Instance)
// ============================================================================

void FmSynthEngine::initOpllRhythm()
{
	m_opllRhythm.reset_all();
	m_opllRhythmMask = 0;
	m_opllRhythmActive = false;
	m_opllRhythmAtten = { 0, 2, 0, 1, 2 }; // BD, HH, SD, TOM, CYM

	// YM2413 Application Manual standard rhythm channel F-num & Block setup:
	//   ch 6 (BD):      F-num = 0x120 (288), Block = 2
	//   ch 7 (HH / SD): F-num = 0x150 (336), Block = 2
	//   ch 8 (TOM/CYM): F-num = 0x1C0 (448), Block = 0
	m_opllRhythm.write_reg(0x16, 0x20);
	m_opllRhythm.write_reg(0x26, 0x05);
	m_opllRhythm.write_reg(0x17, 0x50);
	m_opllRhythm.write_reg(0x27, 0x05);
	m_opllRhythm.write_reg(0x18, 0xC0);
	m_opllRhythm.write_reg(0x28, 0x01);

	m_opllRhythm.write_reg(0x36, m_opllRhythmAtten[0]);
	m_opllRhythm.write_reg(0x37, static_cast<uint8_t>((m_opllRhythmAtten[1] << 4) | m_opllRhythmAtten[2]));
	m_opllRhythm.write_reg(0x38, static_cast<uint8_t>((m_opllRhythmAtten[3] << 4) | m_opllRhythmAtten[4]));
	m_opllRhythm.write_reg(0x0E, 0x20); // Enable 5-voice FM rhythm mode
}

void FmSynthEngine::triggerOpllRhythm(uint8_t gm_note, uint8_t velocity)
{
	uint8_t bit = 0;
	uint8_t vol_idx = 0;
	int tom_fnum = -1;
	int tom_block = 0;

	switch (gm_note)
	{
	case 35:
	case 36:
		bit = 0x10; vol_idx = 0; // Bass Drum
		break;
	case 37:
	case 38:
	case 39:
	case 40:
		bit = 0x08; vol_idx = 2; // Snare / Rim / Clap
		break;
	case 41: bit = 0x04; vol_idx = 3; tom_fnum = 0x150; tom_block = 0; break; // Low Floor Tom
	case 43: bit = 0x04; vol_idx = 3; tom_fnum = 0x180; tom_block = 0; break; // High Floor Tom
	case 45: bit = 0x04; vol_idx = 3; tom_fnum = 0x1C0; tom_block = 0; break; // Low Tom
	case 47: bit = 0x04; vol_idx = 3; tom_fnum = 0x110; tom_block = 1; break; // Low-Mid Tom
	case 48: bit = 0x04; vol_idx = 3; tom_fnum = 0x140; tom_block = 1; break; // Hi-Mid Tom
	case 50: bit = 0x04; vol_idx = 3; tom_fnum = 0x180; tom_block = 1; break; // High Tom
	case 60: case 61: case 62: case 63: case 64:
	case 65: case 66: case 67: case 68: case 75: case 76: case 77:
		bit = 0x04; vol_idx = 3; tom_fnum = 0x160; tom_block = 1; break; // Latin / Percussion -> Tom
	case 49: case 51: case 52: case 53: case 55: case 57: case 59: case 81:
		bit = 0x02; vol_idx = 4; // Top Cymbal / Crash / Ride
		break;
	case 42: case 44: case 46: case 54: case 56: case 69: case 70: case 80:
		bit = 0x01; vol_idx = 1; // High-Hat / Tambourine / Shaker
		break;
	default:
		return;
	}

	if (tom_fnum >= 0)
	{
		m_opllRhythm.write_reg(0x18, static_cast<uint8_t>(tom_fnum & 0xFF));
		m_opllRhythm.write_reg(0x28, static_cast<uint8_t>(((tom_block & 0x07) << 1) | ((tom_fnum >> 8) & 0x01)));
	}

	// Velocity (1..127) -> YM2413 4-bit attenuation (0 = loudest, 7 = softest ghost hit)
	uint8_t atten = clampU8((127 - static_cast<int>(velocity)) / 18, 0, 7);
	if (vol_idx == 1 || vol_idx == 4)
		atten = clampU8(static_cast<int>(atten) + 1, 0, 15); // Keep HH/CYM slightly tamed
	m_opllRhythmAtten[vol_idx] = atten;

	if (vol_idx == 0)
		m_opllRhythm.write_reg(0x36, m_opllRhythmAtten[0]);
	else if (vol_idx == 1 || vol_idx == 2)
		m_opllRhythm.write_reg(0x37, static_cast<uint8_t>((m_opllRhythmAtten[1] << 4) | m_opllRhythmAtten[2]));
	else
		m_opllRhythm.write_reg(0x38, static_cast<uint8_t>((m_opllRhythmAtten[3] << 4) | m_opllRhythmAtten[4]));

	// Pulse bit low->high so rapid consecutive hits always trigger a fresh YM2413 EG attack
	m_opllRhythmMask &= static_cast<uint8_t>(~bit);
	m_opllRhythm.write_reg(0x0E, static_cast<uint8_t>(0x20u | m_opllRhythmMask));
	m_opllRhythmMask |= bit;
	m_opllRhythm.write_reg(0x0E, static_cast<uint8_t>(0x20u | m_opllRhythmMask));
	m_opllRhythmActive = true;
}

void FmSynthEngine::releaseOpllRhythm(uint8_t gm_note)
{
	uint8_t bit = 0;
	switch (gm_note)
	{
	case 35: case 36: bit = 0x10; break;
	case 37: case 38: case 39: case 40: bit = 0x08; break;
	case 41: case 43: case 45: case 47: case 48: case 50:
	case 60: case 61: case 62: case 63: case 64: case 65:
	case 66: case 67: case 68: case 75: case 76: case 77:
		bit = 0x04; break;
	case 49: case 51: case 52: case 53: case 55: case 57: case 59: case 81:
		bit = 0x02; break;
	case 42: case 44: case 46: case 54: case 56: case 69: case 70: case 80:
		bit = 0x01; break;
	default:
		return;
	}
	if (m_opllRhythmMask & bit)
	{
		m_opllRhythmMask &= static_cast<uint8_t>(~bit);
		m_opllRhythm.write_reg(0x0E, static_cast<uint8_t>(0x20u | m_opllRhythmMask));
	}
}

// ============================================================================
// MIDI Event Handlers
// ============================================================================

void FmSynthEngine::noteOn(uint8_t midi_ch, uint8_t note, uint8_t velocity)
{
	midi_ch &= 0x0F;
	note &= 0x7F;
	velocity &= 0x7F;

	if (velocity == 0)
	{
		noteOff(midi_ch, note);
		return;
	}

	if (midi_ch == 9)
	{
		if (m_activeChip == CHIP_OPLL)
			triggerOpllRhythm(note, velocity);
		else
			m_ryp7.triggerGmNote(note, velocity);
		return;
	}

	bool any_active_before = (getActiveVoiceCount() > 0);
	auto &mc = m_midiChannels[midi_ch];

	// Compute linear portamento start pitch & per-ms step for live editor notes
	float porta_glide = 0.0f;
	float porta_step = 0.0f;
	if (m_portamentoEnabled && isChannelLivePatch(midi_ch))
	{
		float time_ms = portamentoTimeMs();
		if (time_ms > 0.5f)
		{
			float from_pitch = mc.lastPitchSemitones;
			uint32_t best_age = 0xFFFFFFFFu;
			uint32_t n = maxVoices();
			for (uint32_t i = 0; i < n; i++)
			{
				const auto &v = m_voices[i];
				if ((v.state == VoiceState::Active || v.state == VoiceState::Sustained) &&
				    v.midiChannel == midi_ch && v.voiceProgram < 0 && v.ageTicks < best_age)
				{
					best_age = v.ageTicks;
					from_pitch = static_cast<float>(v.midiNote) + v.glideSemitones;
				}
			}
			if (from_pitch >= 0.0f)
			{
				float delta = from_pitch - static_cast<float>(note);
				if (std::abs(delta) > 0.01f)
				{
					porta_glide = delta;
					porta_step = std::abs(delta) / time_ms;
				}
			}
		}
	}
	mc.lastPitchSemitones = static_cast<float>(note);

	// DSR-2000 Mono mode (true legato note stack; live editor voice only)
	if (isMonoModeForChannel(midi_ch))
	{
		for (uint8_t i = 0; i < mc.monoStackLen; i++)
		{
			if (mc.monoStack[i] == note)
			{
				for (uint8_t j = i; j + 1 < mc.monoStackLen; j++)
				{
					mc.monoStack[j] = mc.monoStack[j + 1];
					mc.monoVelocities[j] = mc.monoVelocities[j + 1];
				}
				mc.monoStackLen--;
				break;
			}
		}
		if (mc.monoStackLen < MONO_STACK_SIZE)
		{
			mc.monoStack[mc.monoStackLen] = note;
			mc.monoVelocities[mc.monoStackLen] = velocity;
			mc.monoStackLen++;
		}
		else
		{
			mc.monoStack[MONO_STACK_SIZE - 1] = note;
			mc.monoVelocities[MONO_STACK_SIZE - 1] = velocity;
		}

		bool use_unison = isUnisonEnabledForChannel(midi_ch);
		float detune = static_cast<float>(m_unisonDetuneCents);
		bool legato = (mc.monoStackLen > 1) && (m_voices[0].state == VoiceState::Active) &&
		              (m_voices[0].midiChannel == midi_ch);
		if (legato)
		{
			uint32_t pairs = use_unison ? 2u : 1u;
			for (uint32_t s = 0; s < pairs; s++)
			{
				m_voices[s].midiNote = note;
				m_voices[s].velocity = velocity;
				m_voices[s].glideSemitones = porta_glide;
				m_voices[s].glideStepPerMs = porta_step;
				updateVoicePitch(s);
				updateVoiceLevels(s);
			}
			return;
		}

		if (use_unison)
		{
			triggerVoiceSlot(0, midi_ch, note, velocity, -detune, -0.55f, 0, porta_glide, porta_step);
			triggerVoiceSlot(1, midi_ch, note, velocity, +detune, +0.55f, 0, porta_glide, porta_step);
		}
		else
		{
			triggerVoiceSlot(0, midi_ch, note, velocity, 0.0f, 0.0f, 0, porta_glide, porta_step);
		}
		if (!any_active_before)
			retriggerLfoEnvelope();
		return;
	}

	// Polyphonic mode (composable Unison across all chips + OPLL Dual Layer)
	bool use_unison = isUnisonEnabledForChannel(midi_ch);
	float detune = static_cast<float>(m_unisonDetuneCents);
	uint32_t used_mask = 0;

	if (m_activeChip == CHIP_OPLL)
	{
		uint8_t num_layers = isOpllDualLayerForChannel(midi_ch) ? 2u : 1u;
		for (uint8_t layer = 0; layer < num_layers; layer++)
		{
			if (use_unison)
			{
				int slot_a = allocateVoiceSlot(midi_ch, note, used_mask);
				if (slot_a >= 0)
				{
					used_mask |= (1u << static_cast<uint32_t>(slot_a));
					triggerVoiceSlot(static_cast<uint32_t>(slot_a), midi_ch, note, velocity, -detune, -0.55f, layer,
					                 porta_glide, porta_step);
				}
				int slot_b = allocateVoiceSlot(midi_ch, note, used_mask);
				if (slot_b >= 0)
				{
					used_mask |= (1u << static_cast<uint32_t>(slot_b));
					triggerVoiceSlot(static_cast<uint32_t>(slot_b), midi_ch, note, velocity, +detune, +0.55f, layer,
					                 porta_glide, porta_step);
				}
			}
			else
			{
				int slot = allocateVoiceSlot(midi_ch, note, used_mask);
				if (slot >= 0)
				{
					used_mask |= (1u << static_cast<uint32_t>(slot));
					triggerVoiceSlot(static_cast<uint32_t>(slot), midi_ch, note, velocity, 0.0f, 0.0f, layer,
					                 porta_glide, porta_step);
				}
			}
		}
	}
	else if (use_unison)
	{
		int slot_a = allocateVoiceSlot(midi_ch, note, 0);
		if (slot_a >= 0)
		{
			used_mask |= (1u << static_cast<uint32_t>(slot_a));
			triggerVoiceSlot(static_cast<uint32_t>(slot_a), midi_ch, note, velocity, -detune, -0.55f, 0,
			                 porta_glide, porta_step);
		}
		int slot_b = allocateVoiceSlot(midi_ch, note, used_mask);
		if (slot_b >= 0)
			triggerVoiceSlot(static_cast<uint32_t>(slot_b), midi_ch, note, velocity, +detune, +0.55f, 0,
			                 porta_glide, porta_step);
	}
	else
	{
		int slot = allocateVoiceSlot(midi_ch, note, 0);
		if (slot >= 0)
			triggerVoiceSlot(static_cast<uint32_t>(slot), midi_ch, note, velocity, 0.0f, 0.0f, 0,
			                 porta_glide, porta_step);
	}

	if (!any_active_before)
		retriggerLfoEnvelope();
}

void FmSynthEngine::noteOff(uint8_t midi_ch, uint8_t note)
{
	midi_ch &= 0x0F;
	note &= 0x7F;
	if (midi_ch == 9)
	{
		if (m_activeChip == CHIP_OPLL)
			releaseOpllRhythm(note);
		return;
	}
	auto &mc = m_midiChannels[midi_ch];

	if (isMonoModeForChannel(midi_ch))
	{
		for (uint8_t i = 0; i < mc.monoStackLen; i++)
		{
			if (mc.monoStack[i] == note)
			{
				for (uint8_t j = i; j + 1 < mc.monoStackLen; j++)
				{
					mc.monoStack[j] = mc.monoStack[j + 1];
					mc.monoVelocities[j] = mc.monoVelocities[j + 1];
				}
				mc.monoStackLen--;
				break;
			}
		}

		uint32_t pairs = isUnisonEnabledForChannel(midi_ch) ? 2u : 1u;
		if (mc.monoStackLen > 0)
		{
			uint8_t prev_note = mc.monoStack[mc.monoStackLen - 1];
			uint8_t prev_vel = mc.monoVelocities[mc.monoStackLen - 1];
			float time_ms = m_portamentoEnabled ? portamentoTimeMs() : 0.0f;
			for (uint32_t s = 0; s < pairs; s++)
			{
				if (m_voices[s].state == VoiceState::Active && m_voices[s].midiChannel == midi_ch)
				{
					float from_pitch = static_cast<float>(m_voices[s].midiNote) + m_voices[s].glideSemitones;
					m_voices[s].midiNote = prev_note;
					m_voices[s].velocity = prev_vel;
					if (time_ms > 0.5f)
					{
						float delta = from_pitch - static_cast<float>(prev_note);
						m_voices[s].glideSemitones = delta;
						m_voices[s].glideStepPerMs = std::abs(delta) / time_ms;
					}
					else
					{
						m_voices[s].glideSemitones = 0.0f;
						m_voices[s].glideStepPerMs = 0.0f;
					}
					updateVoicePitch(s);
					updateVoiceLevels(s);
				}
			}
			mc.lastPitchSemitones = static_cast<float>(prev_note);
			return;
		}

		for (uint32_t s = 0; s < pairs; s++)
		{
			if (m_voices[s].state == VoiceState::Active && m_voices[s].midiChannel == midi_ch)
			{
				if (mc.sustainPedal || m_voices[s].sostenutoHeld)
					m_voices[s].state = VoiceState::Sustained;
				else
					releaseVoiceSlot(s);
			}
		}
		return;
	}

	uint32_t n = maxVoices();
	for (uint32_t i = 0; i < n; i++)
	{
		auto &v = m_voices[i];
		if (v.state == VoiceState::Damping && v.pending.valid &&
		    v.pending.midiChannel == midi_ch && v.pending.midiNote == note)
		{
			v.pending.valid = false;
			continue;
		}
		if (v.state == VoiceState::Active && v.midiChannel == midi_ch && v.midiNote == note)
		{
			if (mc.sustainPedal || v.sostenutoHeld)
				v.state = VoiceState::Sustained;
			else
				releaseVoiceSlot(i);
		}
	}
}

void FmSynthEngine::controlChange(uint8_t midi_ch, uint8_t cc, uint8_t value)
{
	midi_ch &= 0x0F;
	cc &= 0x7F;
	value &= 0x7F;
	auto &mc = m_midiChannels[midi_ch];

	switch (cc)
	{
	case 1: // Modulation Wheel
		mc.modWheel = value;
		writeEffectiveLfoDepth();
		break;

	case 6: // RPN Data Entry MSB
		if (mc.rpnActive && mc.rpnMsb == 0 && mc.rpnLsb == 0)
		{
			mc.bendRangeSemitones = static_cast<float>(std::clamp<int>(value, 1, 24));
			updateChannelVoices(midi_ch, true, false, false);
		}
		break;

	case 7: // Channel Volume
		mc.volume = value;
		updateChannelVoices(midi_ch, false, true, false);
		break;

	case 10: // Pan
		mc.pan = value;
		updateChannelVoices(midi_ch, false, false, true);
		break;

	case 11: // Expression
		mc.expression = value;
		updateChannelVoices(midi_ch, false, true, false);
		break;

	case 64: // Sustain Pedal
	{
		bool down = (value >= 64);
		if (mc.sustainPedal != down)
		{
			mc.sustainPedal = down;
			if (!down)
			{
				uint32_t n = maxVoices();
				for (uint32_t i = 0; i < n; i++)
				{
					if (m_voices[i].state == VoiceState::Sustained &&
					    m_voices[i].midiChannel == midi_ch &&
					    !m_voices[i].sostenutoHeld)
					{
						releaseVoiceSlot(i);
					}
				}
			}
		}
		break;
	}

	case 66: // Sostenuto Pedal
	{
		bool down = (value >= 64);
		if (mc.sostenutoPedal != down)
		{
			mc.sostenutoPedal = down;
			uint32_t n = maxVoices();
			if (down)
			{
				for (uint32_t i = 0; i < n; i++)
				{
					if (m_voices[i].state == VoiceState::Active && m_voices[i].midiChannel == midi_ch)
						m_voices[i].sostenutoHeld = true;
				}
			}
			else
			{
				for (uint32_t i = 0; i < n; i++)
				{
					if (m_voices[i].midiChannel == midi_ch)
					{
						m_voices[i].sostenutoHeld = false;
						if (m_voices[i].state == VoiceState::Sustained && !mc.sustainPedal)
							releaseVoiceSlot(i);
					}
				}
			}
		}
		break;
	}

	case 98: case 99: // NRPN (disable RPN)
		mc.rpnActive = false;
		break;

	case 100: // RPN LSB
		mc.rpnLsb = value;
		mc.rpnActive = true;
		break;

	case 101: // RPN MSB
		mc.rpnMsb = value;
		mc.rpnActive = true;
		break;

	case 120: // All Sound Off (immediate damp)
	{
		mc.monoStackLen = 0;
		uint32_t n = maxVoices();
		for (uint32_t i = 0; i < n; i++)
		{
			if (m_voices[i].midiChannel == midi_ch && m_voices[i].state != VoiceState::Free)
			{
				m_voices[i].pending.valid = false;
				m_voices[i].state = VoiceState::Damping;
				m_voices[i].dampTicksLeft = kDampDurationMs;
				dampVoiceSlot(i);
			}
		}
		break;
	}

	case 121: // Reset All Controllers
		mc.expression = 127;
		mc.modWheel = 0;
		mc.sustainPedal = false;
		mc.sostenutoPedal = false;
		mc.pitchBend = 0;
		mc.rpnActive = false;
		updateChannelVoices(midi_ch, true, true, true);
		writeEffectiveLfoDepth();
		break;

	case 123: // All Notes Off
	{
		mc.monoStackLen = 0;
		uint32_t n = maxVoices();
		for (uint32_t i = 0; i < n; i++)
		{
			if (m_voices[i].midiChannel == midi_ch &&
			    (m_voices[i].state == VoiceState::Active || m_voices[i].state == VoiceState::Sustained))
			{
				releaseVoiceSlot(i);
			}
		}
		break;
	}

	default:
		break;
	}
}

void FmSynthEngine::pitchBend(uint8_t midi_ch, uint8_t lsb, uint8_t msb)
{
	midi_ch &= 0x0F;
	int val14 = ((msb & 0x7F) << 7) | (lsb & 0x7F);
	m_midiChannels[midi_ch].pitchBend = static_cast<int16_t>(val14 - 8192);
	updateChannelVoices(midi_ch, true, false, false);
}

void FmSynthEngine::allNotesOff()
{
	for (auto &mc : m_midiChannels)
	{
		mc.sustainPedal = false;
		mc.sostenutoPedal = false;
		mc.monoStackLen = 0;
	}
	uint32_t n = maxVoices();
	for (uint32_t i = 0; i < n; i++)
	{
		m_voices[i].pending.valid = false;
		if (m_voices[i].state == VoiceState::Active || m_voices[i].state == VoiceState::Sustained)
			releaseVoiceSlot(i);
	}
	if (m_opllRhythmMask != 0)
	{
		m_opllRhythmMask = 0;
		m_opllRhythm.write_reg(0x0E, 0x20);
	}
	m_ryp7.allNotesOff();
}

void FmSynthEngine::panic()
{
	for (auto &mc : m_midiChannels)
	{
		mc.sustainPedal = false;
		mc.sostenutoPedal = false;
		mc.monoStackLen = 0;
		mc.lastPitchSemitones = -1.0f;
	}
	uint32_t n = maxVoices();
	for (uint32_t i = 0; i < n; i++)
	{
		m_voices[i].pending.valid = false;
		m_voices[i].state = VoiceState::Free;
		dampVoiceSlot(i);
	}
	initOpllRhythm();
	m_ryp7.allNotesOff();
	m_prevRhyL = m_prevRhyR = m_currRhyL = m_currRhyR = 0.0f;
}

uint32_t FmSynthEngine::getActiveVoiceCount() const
{
	uint32_t count = 0;
	uint32_t n = maxVoices();
	for (uint32_t i = 0; i < n; i++)
	{
		if (m_voices[i].state == VoiceState::Active ||
		    m_voices[i].state == VoiceState::Sustained ||
		    (m_voices[i].state == VoiceState::Damping && m_voices[i].pending.valid))
			count++;
	}
	return count;
}

// ============================================================================
// Sample Generation & Linear Resampling
// ============================================================================

void FmSynthEngine::stepChipSample(float &out_l, float &out_r, float &rhy_l, float &rhy_r)
{
	rhy_l = 0.0f;
	rhy_r = 0.0f;

	m_tickSampleAccum += 1.0;
	if (m_tickSampleAccum >= m_chipSamplesPerMs)
	{
		m_tickSampleAccum -= m_chipSamplesPerMs;
		tickFirmware();
	}

	if (m_activeChip == CHIP_OPLL)
	{
		double speed = std::pow(2.0, static_cast<double>(static_cast<int>(clampU8(m_opllParams[30], 0, 16)) - 8) / 4.0);
		double samples_per_fx_tick = (CHIP_OPLL_SAMPLE_RATE * kOpllFxTickSec) / speed;
		m_opllFxSampleAccum += 1.0;
		if (m_opllFxSampleAccum >= samples_per_fx_tick)
		{
			m_opllFxSampleAccum -= samples_per_fx_tick;
			tickOpllFx();
		}
		float total_l = 0.0f;
		float total_r = 0.0f;
		for (uint32_t c = 0; c < OPLL_CHIP_COUNT; c++)
		{
			if (c > 0 && !isChipInstanceActive(c, OPLL_VOICES_PER_CHIP))
				continue;
			float cl = 0.0f, cr = 0.0f;
			uint32_t base = c * OPLL_VOICES_PER_CHIP;
			m_opll[c].generate_stereo(&m_panLeft[base], &m_panRight[base], cl, cr);
			total_l += cl;
			total_r += cr;
		}
		// Match OPU/OPZ loudness scaling (256 / 384 == 8192 / 12288)
		static constexpr float kOpllGain = 1.0f / 384.0f;
		out_l = softClip(total_l * kOpllGain);
		out_r = softClip(total_r * kOpllGain);

		if (m_opllRhythmActive)
		{
			float rm = 0.0f;
			m_opllRhythm.generate_rhythm(rm);
			// OPLL rhythm channels output at 2x scale in ymfm; balance cleanly under melody
			float r = rm * (0.48f / 384.0f);
			rhy_l = r;
			rhy_r = r;
		}

		for (uint32_t i = 0; i < OPLL_VOICES; i++)
		{
			auto &v = m_voices[i];
			if (v.opllRetrigSamplesLeft > 0)
			{
				v.opllRetrigSamplesLeft--;
				if (v.opllRetrigSamplesLeft == 0 &&
				    (v.state == VoiceState::Active || v.state == VoiceState::Sustained))
				{
					bool sust = (v.voiceProgram < 0 && m_opllParams[31] != 0) ||
					            m_midiChannels[v.midiChannel & 0x0F].sustainPedal;
					opllWriteChannelPitchAndKey(i, v.opllCurrPitch12, true, sust);
				}
			}
		}
		return;
	}

	if (m_activeChip == CHIP_OPU)
	{
		float total_l = 0.0f;
		float total_r = 0.0f;
		for (uint32_t c = 0; c < OPU_CHIP_COUNT; c++)
		{
			if (c > 0 && !isChipInstanceActive(c, OPU_VOICES_PER_CHIP))
				continue;
			float cl = 0.0f, cr = 0.0f;
			uint32_t base = c * OPU_VOICES_PER_CHIP;
			m_opu[c].generate_stereo(&m_panLeft[base], &m_panRight[base], cl, cr);
			total_l += cl;
			total_r += cr;
		}
		static constexpr float kGain = 1.0f / 12288.0f;
		out_l = softClip(total_l * kGain);
		out_r = softClip(total_r * kGain);
	}
	else
	{
		float total_l = 0.0f;
		float total_r = 0.0f;
		for (uint32_t c = 0; c < OPZ_CHIP_COUNT; c++)
		{
			if (c > 0 && !isChipInstanceActive(c, OPZ_VOICES_PER_CHIP))
				continue;
			float cl = 0.0f, cr = 0.0f;
			uint32_t base = c * OPZ_VOICES_PER_CHIP;
			m_opz[c].generate_stereo(&m_panLeft[base], &m_panRight[base], cl, cr);
			total_l += cl;
			total_r += cr;
		}
		static constexpr float kGain = 1.0f / 12288.0f;
		out_l = softClip(total_l * kGain);
		out_r = softClip(total_r * kGain);
	}
}

void FmSynthEngine::render(float *out_left, float *out_right, uint32_t num_frames)
{
	const auto &rhy_mc = m_midiChannels[9];
	const float rhy_vol = (static_cast<float>(rhy_mc.volume) / 100.0f) *
	                      (static_cast<float>(rhy_mc.expression) / 127.0f);

	for (uint32_t i = 0; i < num_frames; i++)
	{
		while (m_resamplePhase >= 1.0)
		{
			m_resamplePhase -= 1.0;
			m_prevL = m_currL;
			m_prevR = m_currR;
			m_prevRhyL = m_currRhyL;
			m_prevRhyR = m_currRhyR;
			stepChipSample(m_currL, m_currR, m_currRhyL, m_currRhyR);
		}

		float frac = static_cast<float>(m_resamplePhase);
		float out_l = m_prevL + (m_currL - m_prevL) * frac;
		float out_r = m_prevR + (m_currR - m_prevR) * frac;
		m_symphonic.process(out_l, out_r);

		// Mix rhythm section post-chorus (matches real PSS-270/480 hardware signal path)
		float rl = 0.0f, rr = 0.0f;
		if (m_activeChip == CHIP_OPLL)
		{
			rl = (m_prevRhyL + (m_currRhyL - m_prevRhyL) * frac) * rhy_vol;
			rr = (m_prevRhyR + (m_currRhyR - m_prevRhyR) * frac) * rhy_vol;
		}
		else
		{
			m_ryp7.renderSample(rl, rr);
			float g = 0.62f * rhy_vol;
			rl *= g;
			rr *= g;
		}

		out_left[i] = softClip(out_l + rl);
		out_right[i] = softClip(out_r + rr);

		m_resamplePhase += m_resampleStep;
	}
}

} // namespace portasound
