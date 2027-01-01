#ifndef PORTASOUND_FM_SYNTH_ENGINE_H
#define PORTASOUND_FM_SYNTH_ENGINE_H

#pragma once

#include <array>
#include <cstdint>

#include "ym3419_ryp7.h"
#include "ym3420_opu.h"
#include "ymfm.h"
#include "ymfm_opl.h"
#include "ymfm_opz.h"

namespace portasound
{

enum ChipId : uint32_t
{
	CHIP_OPU  = 0, // Yamaha YM3420 (PSS-480/580/680/780) - 12 voices, 2-op
	CHIP_OPZ  = 1, // Yamaha YM2414 (DSR-1000/2000)       - 8 voices, 4-op
	CHIP_OPLL = 2, // Yamaha YM2413/YM2420 (PSS-140/170/270) - 9 voices, 2-op
};

static constexpr uint32_t PSS480_PARAM_COUNT = 37;
static constexpr uint32_t DSR2000_PARAM_COUNT = 82;
static constexpr uint32_t OPLL_PARAM_COUNT = 33;
static constexpr uint32_t MAX_BANK_VOICES = 100;
static constexpr uint32_t OPU_VOICES_PER_CHIP = 12;
static constexpr uint32_t OPZ_VOICES_PER_CHIP = 8;
static constexpr uint32_t OPLL_VOICES_PER_CHIP = 9;
static constexpr uint32_t OPU_CHIP_COUNT = 2;
static constexpr uint32_t OPZ_CHIP_COUNT = 2;
static constexpr uint32_t OPLL_CHIP_COUNT = 3;
static constexpr uint32_t OPU_VOICES = OPU_VOICES_PER_CHIP * OPU_CHIP_COUNT;    // 24
static constexpr uint32_t OPZ_VOICES = OPZ_VOICES_PER_CHIP * OPZ_CHIP_COUNT;    // 16
static constexpr uint32_t OPLL_VOICES = OPLL_VOICES_PER_CHIP * OPLL_CHIP_COUNT; // 27
static constexpr uint32_t MAX_VOICES = OPLL_VOICES;                             // 27
static constexpr uint32_t NUM_MIDI_CHANNELS = 16;
static constexpr uint32_t MONO_STACK_SIZE = 16;

// Nominal FM sample rates at 3,579,545 Hz master clock:
//   OPU/OPZ: clock / 64 = 55,930.390625 Hz
//   OPLL:    clock / 72 = 49,715.902778 Hz
static constexpr double CHIP_SAMPLE_RATE = 3579545.0 / 64.0;
static constexpr double CHIP_OPLL_SAMPLE_RATE = 3579545.0 / 72.0;

// Minimal ymfm_interface implementation for standalone real-time synthesis.
class SynthYmfmInterface : public ymfm::ymfm_interface
{
public:
	~SynthYmfmInterface() override = default;
};

// Subclass of ymfm::ym2414 exposing per-channel stereo mixing and live EG active mask
// without modifying the upstream ymfm submodule.
class Ym2414Synth : public ymfm::ym2414
{
public:
	explicit Ym2414Synth(ymfm::ymfm_interface &intf);

	void reset_all();
	void write_reg(uint8_t addr, uint8_t data);
	void generate_stereo(const float *pan_left, const float *pan_right, float &out_l, float &out_r);
	void generate_rhythm(float &out_mono);
	bool is_channel_active(uint32_t ch) const;
};

// Subclass of ymfm::ym2413 exposing per-channel stereo mixing (preserving 9-bit DAC)
// and live EG active mask without modifying upstream ymfm.
class Ym2413Synth : public ymfm::ym2413
{
public:
	explicit Ym2413Synth(ymfm::ymfm_interface &intf);

	void reset_all();
	void write_reg(uint8_t addr, uint8_t data);
	void generate_stereo(const float *pan_left, const float *pan_right, float &out_l, float &out_r);
	void generate_rhythm(float &out_mono);
	bool is_channel_active(uint32_t ch) const;
};

// Authentic Yamaha PSS-270 Stereo Symphonic analog BBD chorus (IC5 MN3206 128-stage BBD,
// IC6 MN3102 clock, IC7 NJM4558 2.18 Hz rounded-triangle LFO, IC8 2.53 kHz Q=2.1 Sallen-Key
// reconstruction LPF + inverted-phase stereo matrix).
class BbdSymphonicChorus
{
public:
	static constexpr uint32_t kDelayBufSize = 2048;
	static constexpr uint32_t kDelayMask = kDelayBufSize - 1u;

	BbdSymphonicChorus();

	void init(uint32_t sample_rate);
	void reset();
	void setEnabled(bool enabled) { m_enabled = enabled; }
	void setRateParam(uint8_t value);  // 0..40, 20 = exact 2.18 Hz hardware LFO
	void setDepthParam(uint8_t value); // 0..50, 25 = exact MN3206 1.0..3.74 ms sweep & wet mix
	bool isEnabled() const { return m_enabled; }

	void process(float &l, float &r);

private:
	void updateLfoInc();

	std::array<float, kDelayBufSize> m_delayBuf;
	uint32_t m_writeIdx;
	uint32_t m_sampleRate;
	float m_sampleRateF;

	// Pre-BBD 1-pole anti-aliasing LPF (1.5 kOhm + 0.033 uF -> 3,215.2 Hz)
	float m_preB0, m_preB1, m_preA1;
	float m_preX1, m_preY1;

	// Post-BBD 2-pole Sallen-Key reconstruction LPF (22k/22k/12nF/680pF -> 2,533.1 Hz, Q = 2.1004)
	float m_postB0, m_postB1, m_postB2, m_postA1, m_postA2;
	float m_postX1, m_postX2, m_postY1, m_postY2;

	// LFO & smooth bypass crossfade
	double m_lfoPhase;
	double m_lfoInc;
	float m_wetEnv;
	float m_envStep;
	bool m_enabled;
	bool m_bufferCleared;
	uint8_t m_rateParam;
	uint8_t m_depthParam;
};

// Firmware-equivalent 16-channel multitimbral MIDI synthesizer engine for YM3420 (OPU), YM2414 (OPZ), and YM2413 (OPLL).
class FmSynthEngine
{
public:
	FmSynthEngine();

	void init(uint32_t host_sample_rate);
	void reset();
	void setChip(uint32_t chip_id);
	uint32_t activeChip() const { return m_activeChip; }

	// Multitimbral ROM bank & per-channel program assignment
	// bank_voice_idx < 0 selects the live editor patch (-1).
	void loadBankVoice(uint32_t chip_id, uint32_t voice_idx, const uint8_t *values, uint32_t count);
	bool loadRhythmRom(const uint8_t *data, uint32_t size);
	void programChange(uint8_t midi_ch, int16_t bank_voice_idx, int8_t transpose_semitones);
	void resetPrograms();

	// Direct live editor patch / parameter updates (immediate, no SysEx debounce)
	void setPatch(const uint8_t *values, uint32_t count);
	void setParam(uint32_t param_idx, uint8_t value);
	void writeRawReg(uint32_t chip_id, uint16_t addr, uint8_t data);

	// Built-in Chorus & Portamento controls
	void setSymphonic(bool enabled);
	void setSymphonicRate(uint8_t value);
	void setSymphonicDepth(uint8_t value);
	void setUnison(bool enabled);
	void setUnisonDetune(uint8_t cents);
	void setPortamento(bool enabled);
	void setPortamentoTime(uint8_t value);

	// Standard MIDI channel voice & mode events
	void noteOn(uint8_t midi_ch, uint8_t note, uint8_t velocity);
	void noteOff(uint8_t midi_ch, uint8_t note);
	void controlChange(uint8_t midi_ch, uint8_t cc, uint8_t value);
	void pitchBend(uint8_t midi_ch, uint8_t lsb, uint8_t msb);
	void allNotesOff();
	void panic();

	// Telemetry
	uint32_t getActiveVoiceCount() const;

	// Render stereo float audio at the configured host sample rate
	void render(float *out_left, float *out_right, uint32_t num_frames);

private:
	enum class VoiceState : uint8_t
	{
		Free = 0,
		Damping = 1,
		Active = 2,
		Sustained = 3,
		Releasing = 4,
	};

	struct PendingNote
	{
		bool valid = false;
		uint8_t midiChannel = 0;
		uint8_t midiNote = 60;
		uint8_t velocity = 100;
		float detuneCents = 0.0f;
		float panOffset = 0.0f; // -1..+1 stereo offset (used by DSR-2000 Chorus & PSS-270 Stereo Symphonic)
		uint8_t opllLayer = 0;  // 0 = Layer 1, 1 = Layer 2 (OPLL dual-layer voices)
		float glideSemitones = 0.0f;
		float glideStepPerMs = 0.0f;
	};

	struct VoiceSlot
	{
		VoiceState state = VoiceState::Free;
		uint8_t midiChannel = 0;
		uint8_t midiNote = 60;
		uint8_t velocity = 100;
		int16_t voiceProgram = -1;  // -1 = live editor patch, 0..99 = ROM bank voice (OPLL: 1..15 = built-in ROM)
		int16_t loadedProgram = -2; // -2 = uninitialized chip registers
		uint32_t ageTicks = 0;
		uint32_t releaseTicks = 0;
		uint16_t dampTicksLeft = 0;
		bool sostenutoHeld = false;
		float detuneCents = 0.0f;
		float panOffset = 0.0f;
		float glideSemitones = 0.0f;
		float glideStepPerMs = 0.0f;

		// OPLL (YM2413) & XC194A0 HD6301 CPU-FX VM state
		uint8_t opllLayer = 0;
		uint8_t opllInst = 0;        // 0 = custom 0x00..0x07, 1..15 = built-in YM2413 ROM
		uint8_t opllBaseAtten = 0;   // 0..15 layer attenuation
		uint8_t opllFxAtten = 0;     // 0..15 live FX-modified attenuation
		uint16_t opllBasePitch12 = 0; // (block << 9) | fnum in Yamaha 0x0AC..0x158 range
		uint16_t opllCurrPitch12 = 0; // FX-adjusted 12-bit pitch
		int8_t opllFxId = -1;        // -1 = Off, 0..23 = XC194A0 FX script ID
		uint8_t opllFxStep = 0;
		uint8_t opllFxFlags = 0;     // bit 7 = pitch active, bit 6 = key/vol active
		uint8_t opllFxTimer = 0;     // ticks remaining in current step (0..63)
		uint16_t opllRetrigSamplesLeft = 0; // chip samples between key-off & key-on for b2=0x60 retriggers

		PendingNote pending;
	};

	struct MidiChannelState
	{
		int16_t program = -1;        // -1 = live editor patch, >= 0 = ROM bank index
		int8_t voiceTranspose = 0;   // Concert-pitch octave compensation (semitones)
		uint8_t volume = 100;        // CC7
		uint8_t expression = 127;    // CC11
		uint8_t pan = 64;            // CC10
		uint8_t modWheel = 0;        // CC1
		bool sustainPedal = false;   // CC64
		bool sostenutoPedal = false; // CC66
		int16_t pitchBend = 0;       // -8192..+8191
		float bendRangeSemitones = 2.0f;
		uint8_t rpnMsb = 127;
		uint8_t rpnLsb = 127;
		bool rpnActive = false;

		// Mono-mode held note stack (live editor voice only)
		uint8_t monoStack[MONO_STACK_SIZE] = {};
		uint8_t monoVelocities[MONO_STACK_SIZE] = {};
		uint8_t monoStackLen = 0;
		float lastPitchSemitones = -1.0f;
	};

	uint32_t maxVoices() const
	{
		if (m_activeChip == CHIP_OPU) return OPU_VOICES;
		if (m_activeChip == CHIP_OPZ) return OPZ_VOICES;
		return OPLL_VOICES;
	}
	double activeChipSampleRate() const
	{
		return (m_activeChip == CHIP_OPLL) ? CHIP_OPLL_SAMPLE_RATE : CHIP_SAMPLE_RATE;
	}
	void updateSampleRateTiming();
	bool isChannelLivePatch(uint8_t midi_ch) const { return m_midiChannels[midi_ch & 0x0F].program < 0; }
	bool isMonoModeForChannel(uint8_t midi_ch) const
	{
		return m_activeChip == CHIP_OPZ && isChannelLivePatch(midi_ch) && m_dsrParams[3] != 0;
	}
	bool isUnisonEnabledForChannel(uint8_t midi_ch) const
	{
		if (!isChannelLivePatch(midi_ch))
			return false;
		if (m_activeChip == CHIP_OPZ)
			return m_dsrParams[4] != 0;
		return m_unisonEnabled;
	}
	bool isOpllDualLayerForChannel(uint8_t midi_ch) const
	{
		return m_activeChip == CHIP_OPLL && isChannelLivePatch(midi_ch) && (m_opllParams[27] != 0);
	}

	const uint8_t *getPssPatch(int16_t program) const;
	const uint8_t *getDsrPatch(int16_t program) const;

	void initDefaultPatches();
	void resetMidiChannels();
	void resetVoices();
	void applyFullPatchToChip();
	void applySlotPatchRegs(uint32_t slot_idx, int16_t program);

	// Voice management
	float portamentoTimeMs() const;
	bool isSlotHwActive(uint32_t slot_idx) const;
	bool isChipInstanceActive(uint32_t chip_idx, uint32_t voices_per_chip) const;
	int allocateVoiceSlot(uint8_t midi_ch, uint8_t note, uint32_t exclude_mask);
	void triggerVoiceSlot(uint32_t slot_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity,
	                      float detune_cents, float pan_offset, uint8_t opll_layer = 0,
	                      float glide_semitones = 0.0f, float glide_step_per_ms = 0.0f);
	void startVoiceImmediate(uint32_t slot_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity,
	                         float detune_cents, float pan_offset, uint8_t opll_layer = 0,
	                         float glide_semitones = 0.0f, float glide_step_per_ms = 0.0f);
	void releaseVoiceSlot(uint32_t slot_idx);
	void dampVoiceSlot(uint32_t slot_idx);
	void updateVoicePitch(uint32_t slot_idx);
	void updateVoiceLevels(uint32_t slot_idx);
	void updateVoicePan(uint32_t slot_idx);
	void updateChannelVoices(uint8_t midi_ch, bool pitch, bool levels, bool pan);

	// Firmware 1 kHz tick & HD6301 9.216 ms OPLL FX tick
	void tickFirmware();
	void tickOpllFx();
	void retriggerLfoEnvelope();
	void writeEffectiveLfoDepth();

	// Chip register helpers
	void encodeMidiPitch(uint8_t midi_note, int8_t transpose_semitones, float bend_semitones, float detune_cents,
	                     uint8_t &out_kc, uint8_t &out_kf) const;
	uint16_t encodeOpllPitch12(uint8_t midi_note, int8_t transpose_semitones, float bend_semitones, float detune_cents) const;
	static uint16_t applyOpllFxPitchOffset(uint16_t base_pitch12, uint8_t b0, uint8_t b1);
	uint8_t opzCarrierMaskForPatch(const uint8_t *patch) const;
	uint8_t computeChannelVolumeAtten(uint8_t midi_ch) const;
	uint8_t computeOpuTotalLevel(const uint8_t *patch, uint32_t op_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity) const;
	uint8_t computeOpzTotalLevel(const uint8_t *patch, uint32_t op_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity) const;
	uint8_t computeOpllVolumeAtten(uint32_t slot_idx) const;

	// OPU (YM3420) register writers
	void opuWriteGlobalRegs();
	void opuWriteChannelPatchRegs(uint32_t ch, const uint8_t *patch);
	void opuWriteOpPatchRegs(uint32_t ch, uint32_t op_idx, const uint8_t *patch);
	void opuWriteOpReleaseReg(uint32_t ch, uint32_t op_idx, const uint8_t *patch, bool use_sustain_rr, bool force_damp);
	void opuSetKeyState(uint32_t ch, const uint8_t *patch, bool key_on);

	// OPZ (YM2414) register writers
	void opzWriteGlobalRegs();
	void opzWriteChannelPatchRegs(uint32_t ch, const uint8_t *patch);
	void opzWriteOpPatchRegs(uint32_t ch, uint32_t op_idx, const uint8_t *patch);
	void opzWriteOpWaveAndRelease(uint32_t ch, uint32_t op_idx, const uint8_t *patch, bool force_damp);
	void opzSetKeyState(uint32_t ch, const uint8_t *patch, bool key_on);

	// OPLL (YM2413) register writers & XC194A0 FX VM helpers
	void opllWriteCustomPatch();
	void opllWriteChannelPitchAndKey(uint32_t ch, uint16_t pitch12, bool key_on, bool sustain);
	void opllWriteChannelInstVol(uint32_t ch);
	void opllFxInitSlot(uint32_t slot_idx);
	void opllFxApplyPitch(uint32_t slot_idx);
	void opllFxAdvanceStep(uint32_t slot_idx);
	void opllFxOnTimerZero(uint32_t slot_idx);

	// OPLL (YM2413) silicon FM rhythm helpers (dedicated chip instance)
	void initOpllRhythm();
	void triggerOpllRhythm(uint8_t gm_note, uint8_t velocity);
	void releaseOpllRhythm(uint8_t gm_note);

	// Resampler step
	void stepChipSample(float &out_l, float &out_r, float &rhy_l, float &rhy_r);

	SynthYmfmInterface m_intf;
	std::array<ym3420, OPU_CHIP_COUNT> m_opu;
	std::array<Ym2414Synth, OPZ_CHIP_COUNT> m_opz;
	std::array<Ym2413Synth, OPLL_CHIP_COUNT> m_opll;
	Ym2413Synth m_opllRhythm;
	Ym3419Ryp7Synth m_ryp7;
	uint8_t m_opllRhythmMask;
	std::array<uint8_t, 5> m_opllRhythmAtten; // 0=BD, 1=HH, 2=SD, 3=TOM, 4=CYM
	bool m_opllRhythmActive;

	uint32_t m_activeChip;
	uint32_t m_hostSampleRate;

	// Live editor patches
	std::array<uint8_t, PSS480_PARAM_COUNT> m_pssParams;
	std::array<uint8_t, DSR2000_PARAM_COUNT> m_dsrParams;
	std::array<uint8_t, OPLL_PARAM_COUNT> m_opllParams;

	// Multitimbral Factory ROM banks (persist across reset/setChip like hardware ROM)
	std::array<std::array<uint8_t, PSS480_PARAM_COUNT>, MAX_BANK_VOICES> m_opuBank;
	std::array<std::array<uint8_t, DSR2000_PARAM_COUNT>, MAX_BANK_VOICES> m_opzBank;
	std::array<bool, MAX_BANK_VOICES> m_opuBankLoaded;
	std::array<bool, MAX_BANK_VOICES> m_opzBankLoaded;

	std::array<MidiChannelState, NUM_MIDI_CHANNELS> m_midiChannels;
	std::array<VoiceSlot, MAX_VOICES> m_voices;
	std::array<float, MAX_VOICES> m_panLeft;
	std::array<float, MAX_VOICES> m_panRight;
	std::array<bool, MAX_VOICES> m_chipKeyOn;

	// Sample-accurate 1 kHz firmware tick & HD6301 9.216 ms OPLL FX tick state
	double m_chipSamplesPerMs;
	double m_tickSampleAccum;
	double m_opllFxSampleAccum;
	uint32_t m_lfoDelayTicksLeft;
	float m_lfoRampLevel; // 0.0 .. 1.0
	uint8_t m_lastWrittenPmd;
	uint8_t m_lastWrittenAmd;

	// Linear resampler state (activeChipSampleRate -> hostSampleRate)
	double m_resamplePhase;
	double m_resampleStep;
	float m_prevL;
	float m_prevR;
	float m_currL;
	float m_currR;
	float m_prevRhyL;
	float m_prevRhyR;
	float m_currRhyL;
	float m_currRhyR;

	// Post-synth MN3206 Stereo Symphonic BBD, Unison, and Portamento settings
	BbdSymphonicChorus m_symphonic;
	bool m_unisonEnabled;
	uint8_t m_unisonDetuneCents;
	bool m_portamentoEnabled;
	uint8_t m_portamentoTimeParam;
};

} // namespace portasound

#endif // PORTASOUND_FM_SYNTH_ENGINE_H
