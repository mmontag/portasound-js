// General MIDI (0..127) -> Yamaha Factory ROM voice mappings with concert-pitch octave trim.
// Each entry is [voiceIndex, transposeSemitones].

const DSR2000_TRANSPOSE = {
  0: 0,    // 00 Bright E. Piano (M1)
  1: 12,   // 01 Classical Brass (M0 -> 0.5x)
  2: 0,    // 02 Soft Guitar (M1)
  4: 0,    // 04 Elec Bass (M1)
  5: 0,    // 05 Old Organ (M1)
  6: -12,  // 06 Synth Bells (M2 -> 2x)
  7: -12,  // 07 Bassoon (M2 -> 2x)
  8: 12,   // 08 Oriental Lute (M0)
  9: 12,   // 09 Easy Synth (M0)
  10: 0,   // 10 Synth Choir (M1)
  11: 0,   // 11 Vibraphone (M1)
  13: 0,   // 13 Reed Organ (M1)
  14: 12,  // 14 Cosmic (M0)
  15: 0,   // 15 Slow Attack (M1)
  16: 0,   // 16 Clarinet (M1)
  17: 0,   // 17 Space Trip
  19: 12,  // 19 Classical Ens. (M0 -> 0.5x)
  20: -12, // 20 Glass Organ (M2 -> 2x)
  21: 0,   // 21 Bright Koto (M1)
  23: 0,   // 23 Upright Piano (M1)
  24: 0,   // 24 Synth Vox (M1)
  25: 0,   // 25 Brass Ensemble (M1)
  26: 0,   // 26 Bright Trumpet (M1)
  27: 12,  // 27 Sitar (M0)
  28: -12, // 28 Formant (M4)
  29: 0,   // 29 Water Drop
  30: 0,   // 30 Elec. Bell (M1)
  31: -12, // 31 Clay Bell (M4)
  32: 12,  // 32 Fuzz Bass (M0)
  33: 0,   // 33 Steel Drums (M1)
  34: 12,  // 34 Heavy Metal (M0)
  35: -12, // 35 Female Chorus (M2)
  36: -12, // 36 Synth Flute (M2 -> 2x)
  37: 0,   // 37 Echo Drums
};

// 128 GM programs -> DSR-2000 factory voice index (0..39)
const GM_TO_DSR2000_INDEX = [
  // 0-7 Piano
  23, 23, 0, 23, 0, 0, 21, 21,
  // 8-15 Chromatic Percussion
  30, 6, 6, 11, 11, 11, 6, 21,
  // 16-23 Organ
  5, 5, 5, 20, 13, 13, 13, 13,
  // 24-31 Guitar
  2, 2, 2, 2, 2, 34, 34, 2,
  // 32-39 Bass
  4, 4, 4, 4, 4, 32, 32, 32,
  // 40-47 Strings Solo
  19, 19, 19, 4, 19, 8, 21, 31,
  // 48-55 Ensemble
  19, 15, 15, 15, 10, 35, 24, 25,
  // 56-63 Brass
  26, 1, 1, 26, 1, 25, 25, 25,
  // 64-71 Reed
  16, 16, 16, 7, 16, 16, 7, 16,
  // 72-79 Pipe
  36, 36, 36, 36, 36, 36, 36, 36,
  // 80-87 Synth Lead
  9, 9, 36, 9, 28, 24, 9, 9,
  // 88-95 Synth Pad
  15, 15, 14, 10, 15, 15, 14, 15,
  // 96-103 Synth FX
  29, 17, 6, 14, 30, 14, 17, 17,
  // 104-111 Ethnic
  27, 8, 8, 21, 11, 13, 19, 16,
  // 112-119 Percussive
  30, 31, 33, 31, 37, 37, 37, 37,
  // 120-127 Sound FX
  2, 36, 17, 29, 30, 17, 17, 37,
];

const PSS480_TRANSPOSE = {
  28: 12,  // 28 Trombone (carM=0, modM=0)
  29: 12,  // 29 Tuba (carM=0, modM=0)
  32: 12,  // 32 Alto Sax (modM=0 -> 0.5x fundamental)
  33: 12,  // 33 Tenor Sax (modM=0 -> 0.5x fundamental)
  35: 12,  // 35 Bass Clarinet (carM=0)
  37: 12,  // 37 Bassoon (modM=0 -> 0.5x fundamental)
  38: -12, // 38 Piccolo (carM=4, modM=4)
  39: -12, // 39 Flute (carM=2, modM=2)
  41: -12, // 41 Recorder (carM=2, modM=2)
  42: -12, // 42 Ocarina (carM=2, modM=2)
  53: 12,  // 53 Rock Guitar 1 (modM=0)
  60: 12,  // 60 Mute Bass (carM=0)
  71: 12,  // 71 Shamisen (modM=0)
  76: 12,  // 76 Cello (modM=0 -> 0.5x fundamental)
  80: 12,  // 80 Synth Tom (modM=0)
  85: 12,  // 85 Timpani (carM=0)
  88: -12, // 88 Glockenspiel (carM=2, modM=10)
  92: 12,  // 92 Human Chorus (modM=0)
  95: -12, // 95 Whistle (carM=2, modM=1 -> bright)
  98: -12, // 98 Music Box (carM=4)
};

// 128 GM programs -> PSS-480/780 factory ROM voice index (0..99)
const GM_TO_PSS480_INDEX = [
  // 0-7 Piano
  0, 1, 0, 4, 2, 3, 15, 17,
  // 8-15 Chromatic Percussion
  18, 88, 98, 91, 89, 90, 84, 19,
  // 16-23 Organ
  10, 13, 11, 7, 6, 20, 45, 21,
  // 24-31 Guitar
  50, 49, 52, 51, 58, 54, 53, 57,
  // 32-39 Bass
  63, 59, 61, 64, 62, 60, 79, 79,
  // 40-47 Strings Solo
  74, 75, 76, 65, 77, 68, 69, 85,
  // 48-55 Ensemble
  77, 77, 77, 77, 92, 93, 94, 30,
  // 56-63 Brass
  22, 28, 29, 23, 26, 30, 78, 78,
  // 64-71 Reed
  31, 32, 33, 35, 36, 36, 37, 34,
  // 72-79 Pipe
  38, 39, 41, 40, 46, 40, 95, 42,
  // 80-87 Synth Lead
  97, 78, 40, 25, 53, 93, 78, 79,
  // 88-95 Synth Pad
  77, 77, 19, 92, 77, 77, 96, 77,
  // 96-103 Synth FX
  96, 82, 81, 96, 83, 92, 82, 99,
  // 104-111 Ethnic
  70, 66, 71, 73, 89, 44, 74, 36,
  // 112-119 Percussive
  83, 89, 86, 90, 80, 80, 80, 80,
  // 120-127 Sound FX
  50, 40, 95, 95, 81, 80, 80, 80,
];

// 128 GM programs -> YM2413 (OPLL) built-in ROM instrument (1..15)
// 1=Violin, 2=Guitar, 3=Piano, 4=Flute, 5=Clarinet, 6=Oboe, 7=Trumpet, 8=Organ,
// 9=Horn, 10=Synthesizer, 11=Harpsichord, 12=Vibraphone, 13=Synth Bass, 14=Acoustic Bass, 15=Elec Guitar
const GM_TO_OPLL_ROM = [
  // 0-7 Piano
  3, 3, 3, 3, 3, 3, 11, 11,
  // 8-15 Chromatic Percussion
  12, 12, 12, 12, 12, 12, 12, 11,
  // 16-23 Organ
  8, 8, 8, 8, 8, 8, 8, 8,
  // 24-31 Guitar
  2, 2, 2, 15, 15, 15, 15, 2,
  // 32-39 Bass
  14, 14, 14, 14, 13, 13, 13, 13,
  // 40-47 Strings Solo
  1, 1, 1, 14, 1, 2, 2, 14,
  // 48-55 Ensemble
  1, 1, 10, 10, 10, 10, 10, 7,
  // 56-63 Brass
  7, 9, 9, 7, 9, 7, 10, 10,
  // 64-71 Reed
  5, 5, 5, 6, 6, 6, 6, 5,
  // 72-79 Pipe
  4, 4, 4, 4, 4, 4, 4, 4,
  // 80-87 Synth Lead
  10, 10, 4, 10, 15, 10, 10, 10,
  // 88-95 Synth Pad
  10, 1, 10, 10, 1, 10, 10, 10,
  // 96-103 Synth FX
  12, 10, 12, 10, 12, 10, 10, 10,
  // 104-111 Ethnic
  2, 2, 2, 11, 12, 8, 1, 6,
  // 112-119 Percussive
  12, 12, 12, 12, 14, 14, 14, 14,
  // 120-127 Sound FX
  2, 4, 10, 4, 12, 10, 10, 14,
];

export function mapGmToOpllVoice(gmProgram) {
  const inst = GM_TO_OPLL_ROM[(gmProgram || 0) & 0x7f];
  return {
    voiceIndex: inst,
    transpose: 0,
  };
}

export function mapGmToDsr2000Voice(gmProgram) {
  const idx = GM_TO_DSR2000_INDEX[(gmProgram || 0) & 0x7f];
  return {
    voiceIndex: idx,
    transpose: DSR2000_TRANSPOSE[idx] || 0,
  };
}

export function mapGmToPss480Voice(gmProgram) {
  const idx = GM_TO_PSS480_INDEX[(gmProgram || 0) & 0x7f];
  return {
    voiceIndex: idx,
    transpose: PSS480_TRANSPOSE[idx] || 0,
  };
}

export function mapGmProgramForChip(chipId, gmProgram) {
  if (chipId === 0) return mapGmToPss480Voice(gmProgram);
  if (chipId === 2) return mapGmToOpllVoice(gmProgram);
  return mapGmToDsr2000Voice(gmProgram);
}
