#ifndef PORTASOUND_FM_SYNTH_ENGINE_H
#define PORTASOUND_FM_SYNTH_ENGINE_H

#pragma once

#include <array>
#include <cstdint>

#include "ym3420_opu.h"
#include "ymfm.h"
#include "ymfm_opz.h"

namespace portasound
{

enum ChipId : uint32_t
{
	CHIP_OPU = 0, // Yamaha YM3420 (PSS-480/580/680/780) - 12 voices, 2-op
	CHIP_OPZ = 1, // Yamaha YM2414 (DSR-1000/2000)       - 8 voices, 4-op
};

static constexpr uint32_t PSS480_PARAM_COUNT = 37;
static constexpr uint32_t DSR2000_PARAM_COUNT = 82;
static constexpr uint32_t MAX_VOICES = 12;
static constexpr uint32_t OPU_VOICES = 12;
static constexpr uint32_t OPZ_VOICES = 8;
static constexpr uint32_t NUM_MIDI_CHANNELS = 16;
static constexpr uint32_t MONO_STACK_SIZE = 16;

// Nominal FM sample rate for Yamaha OPM/OPZ at 3,579,545 Hz master clock (clock / 64).
static constexpr double CHIP_SAMPLE_RATE = 3579545.0 / 64.0;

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
	bool is_channel_active(uint32_t ch) const;
};

// Firmware-equivalent MIDI synthesizer engine for YM3420 (OPU) and YM2414 (OPZ).
class FmSynthEngine
{
public:
	FmSynthEngine();

	void init(uint32_t host_sample_rate);
	void reset();
	void setChip(uint32_t chip_id);
	uint32_t activeChip() const { return m_activeChip; }

	// Direct patch / parameter updates (immediate, no SysEx debounce)
	void setPatch(const uint8_t *values, uint32_t count);
	void setParam(uint32_t param_idx, uint8_t value);
	void writeRawReg(uint32_t chip_id, uint16_t addr, uint8_t data);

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
		float panOffset = 0.0f; // -1..+1 stereo offset (used by DSR-2000 Chorus)
	};

	struct VoiceSlot
	{
		VoiceState state = VoiceState::Free;
		uint8_t midiChannel = 0;
		uint8_t midiNote = 60;
		uint8_t velocity = 100;
		uint32_t ageTicks = 0;
		uint32_t releaseTicks = 0;
		uint16_t dampTicksLeft = 0;
		bool sostenutoHeld = false;
		float detuneCents = 0.0f;
		float panOffset = 0.0f;
		PendingNote pending;
	};

	struct MidiChannelState
	{
		uint8_t volume = 100;      // CC7
		uint8_t expression = 127;  // CC11
		uint8_t pan = 64;          // CC10
		uint8_t modWheel = 0;      // CC1
		bool sustainPedal = false; // CC64
		bool sostenutoPedal = false; // CC66
		int16_t pitchBend = 0;     // -8192..+8191
		float bendRangeSemitones = 2.0f;
		uint8_t rpnMsb = 127;
		uint8_t rpnLsb = 127;
		bool rpnActive = false;

		// Mono-mode held note stack
		uint8_t monoStack[MONO_STACK_SIZE] = {};
		uint8_t monoVelocities[MONO_STACK_SIZE] = {};
		uint8_t monoStackLen = 0;
	};

	uint32_t maxVoices() const { return (m_activeChip == CHIP_OPU) ? OPU_VOICES : OPZ_VOICES; }
	bool isMonoMode() const { return m_activeChip == CHIP_OPZ && m_dsrParams[3] != 0; }
	bool isChorusEnabled() const { return m_activeChip == CHIP_OPZ && m_dsrParams[4] != 0; }

	void initDefaultPatches();
	void resetMidiChannels();
	void resetVoices();
	void applyFullPatchToChip();

	// Voice management
	int allocateVoiceSlot(uint8_t midi_ch, uint8_t note, int exclude_slot);
	void triggerVoiceSlot(uint32_t slot_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity,
	                      float detune_cents, float pan_offset);
	void startVoiceImmediate(uint32_t slot_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity,
	                         float detune_cents, float pan_offset);
	void releaseVoiceSlot(uint32_t slot_idx);
	void dampVoiceSlot(uint32_t slot_idx);
	void updateVoicePitch(uint32_t slot_idx);
	void updateVoiceLevels(uint32_t slot_idx);
	void updateVoicePan(uint32_t slot_idx);
	void updateChannelVoices(uint8_t midi_ch, bool pitch, bool levels, bool pan);

	// Firmware 1 kHz tick (LFO delay/ramp, damping completion, EG silence reaping)
	void tickFirmware();
	void retriggerLfoEnvelope();
	void writeEffectiveLfoDepth();

	// Chip register helpers
	void encodeMidiPitch(uint8_t midi_note, float bend_semitones, float detune_cents,
	                     uint8_t &out_kc, uint8_t &out_kf) const;
	uint8_t opzCarrierMask() const;
	uint8_t computeChannelVolumeAtten(uint8_t midi_ch) const;
	uint8_t computeOpuTotalLevel(uint32_t op_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity) const;
	uint8_t computeOpzTotalLevel(uint32_t op_idx, uint8_t midi_ch, uint8_t note, uint8_t velocity) const;

	// OPU (YM3420) register writers
	void opuWriteGlobalRegs();
	void opuWriteChannelPatchRegs(uint32_t ch);
	void opuWriteOpPatchRegs(uint32_t ch, uint32_t op_idx);
	void opuWriteOpReleaseReg(uint32_t ch, uint32_t op_idx, bool use_sustain_rr, bool force_damp);
	void opuSetKeyState(uint32_t ch, bool key_on);

	// OPZ (YM2414) register writers
	void opzWriteGlobalRegs();
	void opzWriteChannelPatchRegs(uint32_t ch);
	void opzWriteOpPatchRegs(uint32_t ch, uint32_t op_idx);
	void opzWriteOpWaveAndRelease(uint32_t ch, uint32_t op_idx, bool force_damp);
	void opzSetKeyState(uint32_t ch, bool key_on);

	// Resampler step
	void stepChipSample(float &out_l, float &out_r);

	SynthYmfmInterface m_intf;
	ym3420 m_opu;
	Ym2414Synth m_opz;

	uint32_t m_activeChip;
	uint32_t m_hostSampleRate;

	std::array<uint8_t, PSS480_PARAM_COUNT> m_pssParams;
	std::array<uint8_t, DSR2000_PARAM_COUNT> m_dsrParams;
	std::array<MidiChannelState, NUM_MIDI_CHANNELS> m_midiChannels;
	std::array<VoiceSlot, MAX_VOICES> m_voices;
	std::array<float, MAX_VOICES> m_panLeft;
	std::array<float, MAX_VOICES> m_panRight;
	std::array<bool, MAX_VOICES> m_chipKeyOn;

	// Sample-accurate 1 kHz firmware tick state
	double m_tickSampleAccum;
	uint32_t m_lfoDelayTicksLeft;
	float m_lfoRampLevel; // 0.0 .. 1.0
	uint8_t m_lastWrittenPmd;
	uint8_t m_lastWrittenAmd;

	// Linear resampler state (55,930.39 Hz -> hostSampleRate)
	double m_resamplePhase;
	double m_resampleStep;
	float m_prevL;
	float m_prevR;
	float m_currL;
	float m_currR;
};

} // namespace portasound

#endif // PORTASOUND_FM_SYNTH_ENGINE_H
