#ifndef PORTASOUND_YM3419_RYP7_H
#define PORTASOUND_YM3419_RYP7_H

#pragma once

#include <array>
#include <cstdint>
#include <vector>

namespace portasound
{

// Yamaha YM3419 (RYP7) 12-voice 8-bit/12-bit PCM rhythm generator
// backed by the PSS-480/580/680/780 128 KB waveform ROM (xe402a0-611.ic3).
class Ym3419Ryp7Synth
{
public:
	static constexpr uint32_t kNumSamples = 11;
	static constexpr uint32_t kMaxVoices = 12;
	static constexpr float kBaseSampleRate = 23864.0f; // 3.579545 MHz / 150 (measured 0.945 corr vs hardware)

	Ym3419Ryp7Synth();

	void init(uint32_t host_sample_rate);
	void reset();
	bool loadRom(const uint8_t *data, uint32_t size);
	bool isLoaded() const { return m_loaded; }

	void triggerGmNote(uint8_t gm_note, uint8_t velocity);
	void allNotesOff();
	void renderSample(float &out_l, float &out_r);

private:
	struct Voice
	{
		bool active = false;
		uint8_t sampleIdx = 0;
		uint8_t chokeGroup = 0;
		float pos = 0.0f;
		float step = 1.0f;
		float gainL = 0.0f;
		float gainR = 0.0f;
		float env = 1.0f;
		float fadeStep = 0.0f; // > 0 when choking/stopping smoothly
		uint32_t age = 0;
	};

	uint32_t m_hostSampleRate;
	bool m_loaded;
	uint32_t m_ageCounter;
	std::array<std::vector<float>, kNumSamples> m_samples;
	std::array<Voice, kMaxVoices> m_voices;
};

} // namespace portasound

#endif // PORTASOUND_YM3419_RYP7_H
