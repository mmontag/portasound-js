#include "ym3419_ryp7.h"

#include <algorithm>
#include <cmath>

namespace portasound
{

namespace
{

struct DrumVoiceSpec
{
	uint8_t sampleIdx;
	float pitchRatio;
	float gain;
	float pan;        // -1.0 (left) .. +1.0 (right)
	uint8_t chokeGrp; // 0 = none, 1 = hi-hat choke group
};

// Map General MIDI Channel 10 note (35..81) to YM3419 (RYP7) ROM sample & tuning.
// Hardware-verified xe402a0-611.ic3 sample map (from PSS-480 firmware $C3F7/$C402/$C40D/$C418):
//   0: Kick (12b)       1: Snare (8b)       2: Closed HH (8b)    3: Open HH (8b)
//   4: Ride (12b)       5: Crash (8b)       6: Hi Conga/Tom (12b) 7: Mid Conga/Tom (12b)
//   8: High Tom (12b)   9: Low Tom (12b, 0.5x via $1002=0x49)   10: Rimshot/Clave (8b)
bool lookupGmDrum(uint8_t gm_note, DrumVoiceSpec &out)
{
	switch (gm_note)
	{
	// Kicks (S0 12-bit, hardware atten=0, pan=4 center)
	case 35: out = { 0, 0.94f, 0.96f,  0.00f, 0 }; return true; // Acoustic Bass Drum
	case 36: out = { 0, 1.00f, 1.00f,  0.00f, 0 }; return true; // Bass Drum 1 (PSS-480 0x0D)
	// Rim / Snares / Clap (S10 8-bit rim atten=2, S1 8-bit snare atten=0)
	case 37: out = { 10, 1.00f, 0.72f, -0.15f, 0 }; return true; // Side Stick / Rimshot (PSS-480 0x13)
	case 38: out = {  1, 1.00f, 1.00f, -0.15f, 0 }; return true; // Acoustic Snare (PSS-480 0x14)
	case 39: out = {  1, 1.32f, 0.74f,  0.18f, 0 }; return true; // Hand Clap
	case 40: out = {  1, 1.08f, 1.00f, -0.15f, 0 }; return true; // Electric Snare
	// Toms (hardware: 0x15 Hi Tom = S8 @ 1.0x, 0x12 Lo Tom = S9 @ 0.5x via $1002=0x49)
	case 41: out = { 9, 0.44f, 1.00f, -0.55f, 0 }; return true; // Low Floor Tom
	case 43: out = { 9, 0.48f, 1.00f, -0.50f, 0 }; return true; // High Floor Tom
	case 45: out = { 9, 0.50f, 1.00f, -0.55f, 0 }; return true; // Low Tom (PSS-480 0x12 -> $1002=0x49)
	case 47: out = { 8, 0.88f, 1.00f, -0.30f, 0 }; return true; // Low-Mid Tom
	case 48: out = { 8, 1.00f, 1.00f, -0.15f, 0 }; return true; // Hi-Mid Tom (PSS-480 0x15 -> $1002=0x08)
	case 50: out = { 7, 1.00f, 0.76f,  0.00f, 0 }; return true; // High Tom (12-bit ROM S7)
	// Hi-Hats (S2/S3 8-bit, hardware atten=6/7 -> ~0.34/0.30, pan=6, choke group 1)
	case 42: out = { 2, 1.00f, 0.36f,  0.50f, 1 }; return true; // Closed Hi-Hat (PSS-480 0x19)
	case 44: out = { 2, 0.88f, 0.32f,  0.50f, 1 }; return true; // Pedal Hi-Hat
	case 46: out = { 3, 1.00f, 0.34f,  0.50f, 1 }; return true; // Open Hi-Hat (PSS-480 0x1B)
	// Cymbals (S5 8-bit Crash atten=5 pan=2, S4 12-bit Ride atten=2 pan=1)
	case 49: out = { 5, 1.00f, 0.50f, -0.35f, 0 }; return true; // Crash Cymbal 1 (PSS-480 0x1C)
	case 51: out = { 4, 1.00f, 0.80f, -0.55f, 0 }; return true; // Ride Cymbal 1 (PSS-480 0x1F)
	case 52: out = { 5, 1.12f, 0.48f,  0.35f, 0 }; return true; // Chinese Cymbal
	case 53: out = { 4, 1.18f, 0.78f, -0.55f, 0 }; return true; // Ride Bell
	case 54: out = { 2, 1.22f, 0.38f,  0.30f, 0 }; return true; // Tambourine
	case 55: out = { 5, 1.24f, 0.46f, -0.30f, 0 }; return true; // Splash Cymbal
	case 57: out = { 5, 0.92f, 0.48f,  0.35f, 0 }; return true; // Crash Cymbal 2
	case 59: out = { 4, 0.94f, 0.76f,  0.40f, 0 }; return true; // Ride Cymbal 2
	// Cowbell / Latin / Percussion (12-bit S6/S7 hand drums + 8-bit S10 rim/clave)
	case 56: out = { 10, 1.08f, 0.70f,  0.20f, 0 }; return true; // Cowbell
	case 60: out = {  6, 1.18f, 0.72f,  0.35f, 0 }; return true; // Hi Bongo
	case 61: out = {  7, 1.05f, 0.72f,  0.15f, 0 }; return true; // Low Bongo
	case 62: out = {  6, 1.00f, 0.70f,  0.45f, 0 }; return true; // Mute Hi Conga
	case 63: out = {  6, 0.94f, 0.72f,  0.45f, 0 }; return true; // Open Hi Conga
	case 64: out = {  7, 0.94f, 0.72f,  0.00f, 0 }; return true; // Low Conga
	case 65: out = {  6, 1.12f, 0.72f, -0.24f, 0 }; return true; // High Timbale
	case 66: out = {  7, 0.96f, 0.72f,  0.24f, 0 }; return true; // Low Timbale
	case 67: out = { 10, 1.32f, 0.66f,  0.22f, 0 }; return true; // High Agogo
	case 68: out = { 10, 1.00f, 0.66f,  0.22f, 0 }; return true; // Low Agogo
	case 69: out = {  2, 1.26f, 0.36f,  0.26f, 0 }; return true; // Cabasa
	case 70: out = {  2, 1.14f, 0.36f, -0.26f, 0 }; return true; // Maracas
	case 75: out = { 10, 1.28f, 0.68f,  0.15f, 0 }; return true; // Claves
	case 76: out = { 10, 1.20f, 0.68f, -0.15f, 0 }; return true; // Hi Wood Block
	case 77: out = { 10, 0.95f, 0.68f,  0.15f, 0 }; return true; // Low Wood Block
	case 80: out = { 10, 1.45f, 0.46f,  0.25f, 1 }; return true; // Mute Triangle
	case 81: out = {  4, 1.40f, 0.55f,  0.25f, 0 }; return true; // Open Triangle
	default:
		return false;
	}
}

} // namespace

Ym3419Ryp7Synth::Ym3419Ryp7Synth()
	: m_hostSampleRate(48000),
	  m_loaded(false),
	  m_ageCounter(0)
{
}

void Ym3419Ryp7Synth::init(uint32_t host_sample_rate)
{
	m_hostSampleRate = (host_sample_rate >= 8000 && host_sample_rate <= 192000) ? host_sample_rate : 48000;
	allNotesOff();
}

void Ym3419Ryp7Synth::reset()
{
	allNotesOff();
}

bool Ym3419Ryp7Synth::loadRom(const uint8_t *data, uint32_t size)
{
	if (!data || size < 131072)
		return false;

	// Parse 12 little-endian 16-bit pointers (* 8 bytes) at 0x0000..0x0017
	uint32_t ptrs[kNumSamples + 1];
	for (uint32_t i = 0; i <= kNumSamples; i++)
	{
		uint32_t p = (static_cast<uint32_t>(data[i * 2]) | (static_cast<uint32_t>(data[i * 2 + 1]) << 8)) * 8u;
		if (p > size)
			return false;
		ptrs[i] = p;
	}

	for (uint32_t s = 0; s < kNumSamples; s++)
	{
		uint32_t a = ptrs[s];
		uint32_t b = ptrs[s + 1];
		if (b <= a || b > size)
			return false;

		auto &buf = m_samples[s];
		buf.clear();

		// Samples 0, 4, 6..9 use YM3419 12-bit packed PCM (3 bytes -> 2 signed 12-bit samples).
		// Samples 1, 2, 3, 5, 10 use 8-bit signed linear PCM.
		const bool is12Bit = (s == 0 || s == 4 || (s >= 6 && s <= 9));
		if (is12Bit)
		{
			uint32_t pairs = (b - a) / 3u;
			buf.resize(pairs * 2u);
			for (uint32_t i = 0; i < pairs; i++)
			{
				uint8_t b0 = data[a + i * 3u];
				uint8_t b1 = data[a + i * 3u + 1u];
				uint8_t b2 = data[a + i * 3u + 2u];
				int32_t s0 = (static_cast<int32_t>(b0) << 4) | (b2 >> 4);
				int32_t s1 = (static_cast<int32_t>(b1) << 4) | (b2 & 0x0F);
				if (s0 >= 2048) s0 -= 4096;
				if (s1 >= 2048) s1 -= 4096;
				buf[i * 2u] = static_cast<float>(s0) * (1.0f / 2048.0f);
				buf[i * 2u + 1u] = static_cast<float>(s1) * (1.0f / 2048.0f);
			}
		}
		else
		{
			uint32_t len = b - a;
			buf.resize(len);
			for (uint32_t i = 0; i < len; i++)
			{
				int8_t s8 = static_cast<int8_t>(data[a + i]);
				buf[i] = static_cast<float>(s8) * (1.0f / 128.0f);
			}
		}
	}

	m_loaded = true;
	allNotesOff();
	return true;
}

void Ym3419Ryp7Synth::triggerGmNote(uint8_t gm_note, uint8_t velocity)
{
	if (!m_loaded || velocity == 0)
		return;

	DrumVoiceSpec spec{};
	if (!lookupGmDrum(gm_note, spec))
		return;
	if (spec.sampleIdx >= kNumSamples || m_samples[spec.sampleIdx].empty())
		return;

	// Choke any active voices in the same choke group (e.g., Closed/Pedal HH chokes Open HH)
	if (spec.chokeGrp != 0)
	{
		float fade = 1.0f / std::max(1.0f, static_cast<float>(m_hostSampleRate) * 0.004f);
		for (auto &v : m_voices)
		{
			if (v.active && v.chokeGroup == spec.chokeGrp)
				v.fadeStep = fade;
		}
	}

	// Allocate a free voice slot, or steal the oldest active voice
	uint32_t chosen = 0;
	uint32_t oldest_age = 0xFFFFFFFFu;
	for (uint32_t i = 0; i < kMaxVoices; i++)
	{
		if (!m_voices[i].active)
		{
			chosen = i;
			break;
		}
		if (m_voices[i].age < oldest_age)
		{
			oldest_age = m_voices[i].age;
			chosen = i;
		}
	}

	float vel_norm = static_cast<float>(velocity) / 127.0f;
	// Gentle musical velocity curve so soft ghost notes remain audible while accents punch
	float amp = spec.gain * (0.28f + 0.72f * vel_norm * vel_norm);
	float pan_angle = (spec.pan * 0.5f + 0.5f) * 1.57079632679f;

	Voice &v = m_voices[chosen];
	v.active = true;
	v.sampleIdx = spec.sampleIdx;
	v.chokeGroup = spec.chokeGrp;
	v.pos = 0.0f;
	v.step = (kBaseSampleRate * spec.pitchRatio) / static_cast<float>(m_hostSampleRate);
	v.gainL = amp * std::cos(pan_angle);
	v.gainR = amp * std::sin(pan_angle);
	v.env = 1.0f;
	v.fadeStep = 0.0f;
	v.age = ++m_ageCounter;
}

void Ym3419Ryp7Synth::allNotesOff()
{
	for (auto &v : m_voices)
		v.active = false;
}

void Ym3419Ryp7Synth::renderSample(float &out_l, float &out_r)
{
	if (!m_loaded)
	{
		out_l = 0.0f;
		out_r = 0.0f;
		return;
	}

	float sum_l = 0.0f;
	float sum_r = 0.0f;

	for (auto &v : m_voices)
	{
		if (!v.active)
			continue;

		const auto &buf = m_samples[v.sampleIdx];
		uint32_t idx = static_cast<uint32_t>(v.pos);
		if (idx >= buf.size())
		{
			v.active = false;
			continue;
		}

		float frac = v.pos - static_cast<float>(idx);
		float s0 = buf[idx];
		float s1 = (idx + 1u < buf.size()) ? buf[idx + 1u] : 0.0f;
		float sample = (s0 + (s1 - s0) * frac) * v.env;

		sum_l += sample * v.gainL;
		sum_r += sample * v.gainR;

		v.pos += v.step;
		if (v.fadeStep > 0.0f)
		{
			v.env -= v.fadeStep;
			if (v.env <= 0.0f)
				v.active = false;
		}
	}

	out_l = sum_l;
	out_r = sum_r;
}

} // namespace portasound
