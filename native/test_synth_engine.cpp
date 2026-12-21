#include "fm_synth_engine.h"

#include <cassert>
#include <cmath>
#include <cstdio>
#include <vector>

using namespace portasound;

static float computeRms(const std::vector<float> &buf, size_t start = 0)
{
	double sum = 0.0;
	size_t n = buf.size() - start;
	for (size_t i = start; i < buf.size(); i++)
		sum += static_cast<double>(buf[i]) * static_cast<double>(buf[i]);
	return static_cast<float>(std::sqrt(sum / static_cast<double>(n)));
}

static float estimateFundamentalHz(const std::vector<float> &buf, uint32_t sample_rate, size_t start)
{
	// Positive-going zero-crossing estimator for clean single-sine tuning verification
	std::vector<double> crossings;
	for (size_t i = start + 1; i < buf.size(); i++)
	{
		if (buf[i - 1] <= 0.0f && buf[i] > 0.0f)
		{
			double frac = -buf[i - 1] / (buf[i] - buf[i - 1]);
			crossings.push_back(static_cast<double>(i - 1) + frac);
		}
	}
	assert(crossings.size() >= 10);
	double total_samples = crossings.back() - crossings.front();
	double cycles = static_cast<double>(crossings.size() - 1);
	return static_cast<float>(static_cast<double>(sample_rate) * cycles / total_samples);
}

static void assertFiniteAndBounded(const std::vector<float> &l, const std::vector<float> &r)
{
	for (size_t i = 0; i < l.size(); i++)
	{
		assert(std::isfinite(l[i]) && std::isfinite(r[i]));
		assert(std::fabs(l[i]) <= 1.05f && std::fabs(r[i]) <= 1.05f);
	}
}

static void testOpuAudioAndTuning()
{
	FmSynthEngine synth;
	synth.init(48000);
	synth.setChip(CHIP_OPU);

	// Set clean sine wave (modulator muted, carrier level 99, fast attack, full sustain, vibrato off)
	synth.setParam(5, 0);   // Modulator TL = 0 (muted)
	synth.setParam(6, 99);  // Carrier TL = 99 (max)
	synth.setParam(4, 1);   // Carrier Mult = 1x
	synth.setParam(14, 0);  // Carrier AR = fastest (63 - 0)
	synth.setParam(26, 15); // Carrier Sustain = max (15 - 15 = 0 atten)
	synth.setParam(35, 0);  // Vibrato off

	synth.noteOn(0, 69, 127); // A4 = 440 Hz
	std::vector<float> l(4800), r(4800);
	synth.render(l.data(), r.data(), 4800);
	assertFiniteAndBounded(l, r);

	float rms = computeRms(l, 480);
	assert(rms > 0.05f);

	float hz = estimateFundamentalHz(l, 48000, 960);
	std::printf("  OPU A4 measured frequency: %.2f Hz (rms=%.3f)\n", hz, rms);
	assert(std::fabs(hz - 440.0f) < 2.0f);

	// Live pitch bend up +2 semitones -> B4 (~493.88 Hz)
	synth.pitchBend(0, 0x7F, 0x7F);
	synth.render(l.data(), r.data(), 4800);
	float bent_hz = estimateFundamentalHz(l, 48000, 960);
	std::printf("  OPU A4 +2st pitch bend: %.2f Hz\n", bent_hz);
	assert(std::fabs(bent_hz - 493.88f) < 3.0f);

	// Live modulator level tweak alters harmonic content immediately while held
	synth.pitchBend(0, 0x00, 0x40);
	synth.setParam(5, 85); // Bring modulator in hot
	synth.render(l.data(), r.data(), 2400);
	assertFiniteAndBounded(l, r);
	assert(computeRms(l, 240) > 0.05f);

	// Note off + decay
	synth.noteOff(0, 69);
	assert(synth.getActiveVoiceCount() == 0);
}

static void testOpzAudioTuningChorusAndMono()
{
	FmSynthEngine synth;
	synth.init(48000);
	synth.setChip(CHIP_OPZ);

	// Default DSR-2000 Init uses Alg 7 with Op i=0 at level 48, fast attack
	synth.noteOn(0, 69, 127); // A4 = 440 Hz
	std::vector<float> l(4800), r(4800);
	synth.render(l.data(), r.data(), 4800);
	assertFiniteAndBounded(l, r);

	float rms = computeRms(l, 480);
	assert(rms > 0.02f);
	float hz = estimateFundamentalHz(l, 48000, 960);
	std::printf("  OPZ A4 measured frequency: %.2f Hz (rms=%.3f)\n", hz, rms);
	assert(std::fabs(hz - 440.0f) < 2.0f);

	// Carrier-only CC7 volume attenuation reduces amplitude cleanly
	synth.controlChange(0, 7, 40);
	std::vector<float> l2(2400), r2(2400);
	synth.render(l2.data(), r2.data(), 2400);
	float quiet_rms = computeRms(l2, 240);
	std::printf("  OPZ CC7=40 RMS: %.4f (was %.4f)\n", quiet_rms, rms);
	assert(quiet_rms < rms * 0.5f);
	synth.controlChange(0, 7, 100);

	// Enable DSR-2000 Chorus (param 4 = 1): allocates stereo detuned L/R pair -> L != R
	synth.allNotesOff();
	synth.render(l.data(), r.data(), 4800);
	synth.setParam(4, 1); // Chorus ON
	synth.noteOn(0, 60, 127);
	assert(synth.getActiveVoiceCount() == 2);
	synth.render(l.data(), r.data(), 4800);
	double diff_sq = 0.0;
	for (size_t i = 480; i < l.size(); i++)
	{
		double d = static_cast<double>(l[i]) - static_cast<double>(r[i]);
		diff_sq += d * d;
	}
	float stereo_diff = static_cast<float>(std::sqrt(diff_sq / static_cast<double>(l.size() - 480)));
	std::printf("  OPZ Chorus stereo L-R diff RMS: %.4f\n", stereo_diff);
	assert(stereo_diff > 0.005f);
	synth.setParam(4, 0);

	// DSR-2000 Mono Legato note stack (param 3 = 1)
	synth.panic();
	synth.setParam(3, 1); // Mono ON
	synth.noteOn(0, 60, 127);
	synth.noteOn(0, 69, 127); // Legato jump to A4
	assert(synth.getActiveVoiceCount() == 1);
	synth.render(l.data(), r.data(), 4800);
	float mono_a4 = estimateFundamentalHz(l, 48000, 960);
	assert(std::fabs(mono_a4 - 440.0f) < 2.5f);
	synth.noteOff(0, 69); // Should return legato to C4 (~261.63 Hz)
	assert(synth.getActiveVoiceCount() == 1);
	synth.render(l.data(), r.data(), 4800);
	float mono_c4 = estimateFundamentalHz(l, 48000, 960);
	std::printf("  OPZ Mono legato return C4: %.2f Hz\n", mono_c4);
	assert(std::fabs(mono_c4 - 261.63f) < 2.5f);
	synth.noteOff(0, 60);
	assert(synth.getActiveVoiceCount() == 0);
}

static void testVoiceStealingAndSustain()
{
	FmSynthEngine synth;
	synth.init(48000);
	synth.setChip(CHIP_OPU);

	// Sustain pedal (CC64) holds released notes until pedal up
	synth.controlChange(0, 64, 127);
	synth.noteOn(0, 60, 110);
	synth.noteOn(0, 64, 110);
	synth.noteOff(0, 60);
	synth.noteOff(0, 64);
	assert(synth.getActiveVoiceCount() == 2);

	synth.controlChange(0, 64, 0);
	assert(synth.getActiveVoiceCount() == 0);

	// Exceed 12-voice polyphony -> voice stealing with anti-click damping
	std::vector<float> l(512), r(512);
	for (uint8_t n = 48; n < 66; n++)
	{
		synth.noteOn(0, n, 100);
		synth.render(l.data(), r.data(), 512);
		assertFiniteAndBounded(l, r);
	}
	assert(synth.getActiveVoiceCount() <= OPU_VOICES);

	// Same-note re-trigger reuses slot rather than leaking polyphony
	synth.panic();
	synth.noteOn(0, 60, 100);
	synth.render(l.data(), r.data(), 512);
	synth.noteOn(0, 60, 115);
	synth.render(l.data(), r.data(), 512);
	assert(synth.getActiveVoiceCount() == 1);
}

int main()
{
	std::printf("Running native FmSynthEngine tests...\n");
	testOpuAudioAndTuning();
	testOpzAudioTuningChorusAndMono();
	testVoiceStealingAndSustain();
	std::printf("All native FmSynthEngine tests passed!\n");
	return 0;
}
