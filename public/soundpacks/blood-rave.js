/* ============================================================================
 * SANCTUM SOUNDPACK 1 — BLOOD RAVE (Refined Retro-Gritty EDM Battle)
 * Key: D Harmonic Minor (combat/title) / D Phrygian Dominant (boss)
 * Structure: Proper 16-bar A/B phrases with melodic hooks, phrase-boundary fills
 * & risers, punchy four-on-the-floor + layered clap-snare, and emotional death.
 * ============================================================================ */

const _ = null;

// 16-bar Combat Lead (256 steps):
// Section A (bars 1-8): i - VI - III - VII | i - iv - VI - V (driving, catchy rave hook)
// Section B (bars 9-16): higher anthem lift with rhythmic call-and-response + bar-16 turnaround
const COMBAT_LEAD = [
  // --- SECTION A ---
  // Bar 1 (Dm): punchy syncopated hook
  7, _, 7, _, 9, _, 7, _, 4, _, 5, _, 4, _, _, _,
  // Bar 2 (Bb): answering phrase
  5, _, 5, _, 7, _, 5, _, 4, _, 2, _, 0, _, _, _,
  // Bar 3 (F): uplifting dark-rave climb
  2, _, 4, _, 5, _, 7, _, 9, _, 7, _, 5, _, 4, _,
  // Bar 4 (C -> A): crisp resolution + breath
  4, _, _, _, 3, _, 2, _, 4, _, _, _, _, _, _, _,
  // Bar 5 (Dm): hook returns with variation
  7, _, 7, 9, 11, _, 9, _, 7, _, 5, _, 4, _, _, _,
  // Bar 6 (Gm): darker tension drop
  3, _, 5, _, 7, _, 5, _, 3, _, 2, _, 3, _, 5, _,
  // Bar 7 (Bb): soaring pre-cadence
  5, _, 7, _, 9, _, 7, 5, 4, _, 2, _, 5, _, 4, _,
  // Bar 8 (A7): dominant turnaround into Section B
  4, _, 6, _, 8, _, 6, _, 4, _, _, _, 6, _, 7, _,

  // --- SECTION B (Anthem Lift) ---
  // Bar 9 (Dm): high octave anthem call
  11, _, _, 11, 9, _, 7, _, 9, _, 7, _, 5, _, 4, _,
  // Bar 10 (Bb): syncopated counter-answer
  9, _, _, 9, 7, _, 5, _, 7, _, 5, _, 4, _, 2, _,
  // Bar 11 (Gm): driving climb
  7, _, 5, _, 7, _, 9, _, 11, _, 9, _, 7, _, 5, _,
  // Bar 12 (A7): urgent dominant stab
  8, _, _, _, 6, _, 8, _, 11, _, _, _, 8, _, _, _,
  // Bar 13 (Dm): climax peak
  14, _, 11, _, 9, _, 11, _, 12, _, 11, _, 9, _, 7, _,
  // Bar 14 (Bb): descending rave cascade
  9, _, 7, _, 5, _, 7, _, 9, _, 7, _, 5, _, 4, _,
  // Bar 15 (Gm): tension lock
  7, _, 5, _, 3, _, 5, _, 7, _, 9, _, 7, _, 5, _,
  // Bar 16 (A7): big riser turnaround back to Bar 1
  6, _, 8, _, 11, _, 8, _, 6, _, 8, _, 11, _, 13, _
];

// 16-bar Boss Lead (256 steps) — Heavy D Phrygian Dominant stomp & aggressive drop
const BOSS_LEAD = [
  // --- SECTION A (Heavy Phrygian Drop) ---
  // Bar 1 (D): menacing half-step Phrygian bite (0 -> 1 -> 0)
  7, _, 7, 8, 7, _, 4, _, 7, _, 8, _, 7, _, _, _,
  // Bar 2 (Eb): crushing answer
  8, _, 8, 7, 5, _, 4, _, 5, _, 7, _, 8, _, 7, _,
  // Bar 3 (D): angular rave-boss stab
  7, _, 11, _, 10, _, 8, _, 7, _, 5, _, 4, _, 2, _,
  // Bar 4 (Cm): heavy syncopated drop
  3, _, 6, _, 8, _, 7, _, 6, _, _, _, 4, _, _, _,
  // Bar 5 (Bb): relentless pulse
  5, _, 7, _, 8, _, 7, _, 5, _, 4, _, 2, _, 5, _,
  // Bar 6 (A): chromatic tension
  4, _, 6, _, 7, _, 6, _, 4, _, 1, _, 4, _, 6, _,
  // Bar 7 (Eb): towering boss cry
  8, _, 10, _, 11, _, 10, _, 8, _, 7, _, 5, _, 4, _,
  // Bar 8 (A7): brutal turnaround
  6, _, 6, _, 4, _, 8, _, 6, _, 4, _, 1, _, _, _,

  // --- SECTION B (Boss Climax) ---
  // Bar 9 (D): high urgent motif
  14, _, 14, 15, 14, _, 11, _, 14, _, 11, _, 10, _, 8, _,
  // Bar 10 (Eb): heavy drop-down
  15, _, 14, _, 12, _, 10, _, 8, _, 10, _, 12, _, 10, _,
  // Bar 11 (D): razor arpeggio riff
  14, _, 11, _, 9, _, 11, _, 14, _, 15, _, 14, _, 11, _,
  // Bar 12 (Cm): slamming syncopation
  10, _, _, 10, 8, _, 7, _, 6, _, _, _, 8, _, 7, _,
  // Bar 13 (Bb): dark triumphant swell
  12, _, 11, _, 9, _, 7, _, 9, _, 11, _, 12, _, 11, _,
  // Bar 14 (A): screaming dominant
  11, _, 13, _, 11, _, 8, _, 6, _, 8, _, 11, _, 13, _,
  // Bar 15 (Eb): final lunge
  15, _, 14, _, 12, _, 10, _, 12, _, 14, _, 15, _, 14, _,
  // Bar 16 (A7): slam back into drop
  13, _, 11, _, 8, _, 6, _, 8, _, 11, _, 13, _, _, _
];

// 8-bar Title Lead (128 steps) — Dark, brooding, melodic electro-gothic hook
const TITLE_LEAD = [
  // Bar 1 (Dm)
  4, _, _, _, 5, _, 4, _, 2, _, _, _, _, _, _, _,
  // Bar 2 (Bb)
  0, _, _, _, _, _, 2, _, 3, _, _, _, 2, _, _, _,
  // Bar 3 (Gm)
  4, _, _, _, 3, _, 2, _, 1, _, _, _, 2, _, _, _,
  // Bar 4 (A)
  1, _, _, _, _, _, -1, _, 0, _, _, _, _, _, _, _,
  // Bar 5 (Dm)
  7, _, _, _, 5, _, 4, _, 2, _, 4, _, 5, _, _, _,
  // Bar 6 (C)
  6, _, _, _, 5, _, 4, _, 3, _, _, _, 2, _, _, _,
  // Bar 7 (Bb)
  2, _, 3, _, 4, _, 5, _, 4, _, 2, _, 0, _, _, _,
  // Bar 8 (A7)
  1, _, _, _, 4, _, _, _, 6, _, _, _, _, _, _, _
];

export default {
  id: 'blood-rave',
  name: 'BLOOD RAVE',
  tagline: 'Fast-paced retro-gritty EDM battle',
  gainTrim: 1.28,
  sfx: {
    style: 'blood-rave',
    leadWave: 'sawtooth',
    accentWave: 'square',
    bodyWave: 'sine',
    filterHz: 9400,
    grit: 0.44,
    pitchMult: 0.98,
    fxWet: 0.14,
    gatedTail: false,
    gainTrim: 0.98
  },
  synth: {
    grit: 0.26,
    filterCutoff: 15500,
    sidechainAmount: 0.78,
    swing: 0.04,
    leadDelayWet: 0.16,
    leadDelaySteps: 3,
    snareStyle: 'edm-clap',
    padStyle: 'supersaw',
    leadVibratoHz: 0,
    leadVibratoCents: 0
  },
  tracks: {
    title: {
      bpm: 112,
      rootKey: 'D',
      scale: 'harmonicMinor',
      bassStyle: 'reese',
      leadWave: 'pulse25',
      arpWave: 'pulse12',
      bars: 8,
      chords: [0, 5, 3, 4, 0, 6, 5, 4],
      bassRhythm: [0, 8, 12],
      lead: TITLE_LEAD,
      arp: [0, 2, 4, 7],
      kickBarsFrom: 4,
      kickSteps: [0, 8],
      hatSteps: [2, 6, 10, 14],
      bellBars: [0, 4]
    },
    entering: {
      bpm: 152,
      rootKey: 'D',
      scale: 'harmonicMinor',
      arpPattern: [0, 2, 4, 7],
      chordDegs: [0, 4],
      riserStartHz: 320,
      riserEndHz: 5600
    },
    combat: {
      bpm: 152,
      rootKey: 'D',
      scale: 'harmonicMinor',
      bassStyle: 'reese',
      leadWave: 'sawtooth',
      harmonyOffset: 2, // 3rd harmony on layer 4
      arpWave: 'pulse12',
      arpPattern: [0, 2, 4, 7, 4, 2, 5, 4],
      arpRate: '1/16',
      bars: 16,
      chords: [
        0, 5, 2, 6, 0, 3, 5, 4, // Section A: Dm - Bb - F - C | Dm - Gm - Bb - A
        0, 5, 3, 4, 0, 5, 3, 4  // Section B: Dm - Bb - Gm - A | Dm - Bb - Gm - A
      ],
      kick: [0, 4, 8, 12],
      snare: [4, 12],
      hat: [2, 6, 10, 14],
      hatBusy: [0, 2, 3, 6, 8, 10, 11, 14, 15],
      openHat: [2, 10, 14],
      bassRhythm: [0, 2, 3, 4, 6, 8, 10, 11, 12, 14],
      bassOctaveSteps: [3, 11, 15],
      lead: COMBAT_LEAD,
      fillBars: [7, 15],
      riserBars: [7, 15]
    },
    boss: {
      bpm: 160,
      rootKey: 'D',
      scale: 'phrygianDominant',
      bassStyle: 'wobble',
      leadWave: 'sawtooth',
      harmonyOffset: 4, // heavy 5th harmony
      arpWave: 'pulse12',
      arpPattern: [0, 4, 2, 7, 1, 5, 3, 7],
      arpRate: '1/16',
      bars: 16,
      chords: [
        0, 1, 0, 6, 5, 4, 1, 4,
        0, 1, 0, 6, 5, 4, 1, 4
      ],
      kick: [0, 2, 8, 10, 12],
      snare: [4, 12],
      hat: [0, 2, 4, 6, 8, 10, 12, 14],
      hatBusy: [0, 1, 2, 3, 6, 8, 9, 10, 11, 14, 15],
      openHat: [6, 14],
      bassRhythm: [0, 1, 3, 4, 6, 8, 9, 11, 12, 14],
      bassOctaveSteps: [3, 11],
      lead: BOSS_LEAD,
      fillBars: [3, 7, 11, 15],
      riserBars: [7, 15]
    }
  },
  stingers: {
    waveClear: {
      rootKey: 'D',
      scale: 'harmonicMinor',
      notes: [[0, 4, 0.0, 0.12], [4, 4, 0.10, 0.13], [7, 4, 0.21, 0.48]],
      milestoneNotes: [[0, 4, 0.0, 0.11], [2, 4, 0.09, 0.11], [4, 4, 0.18, 0.13], [6, 4, 0.30, 0.14], [7, 4, 0.42, 0.72]],
      chordDeg: 0
    },
    gameOver: {
      rootKey: 'D',
      scale: 'harmonicMinor',
      // Emotional descending minor lament with tender suspension (4 -> 3 -> 2 -> 1 -> 0)
      notes: [
        [7, 4, 0.0, 0.48],
        [5, 4, 0.46, 0.48],
        [4, 4, 0.92, 0.56],
        [2, 4, 1.48, 0.56],
        [1, 4, 2.04, 0.62],
        [0, 4, 2.66, 2.10]
      ],
      bassNotes: [
        [0, 2, 0.0, 0.92],
        [5, 1, 0.92, 1.12],
        [4, 1, 2.04, 0.62],
        [0, 1, 2.66, 2.30]
      ],
      padChord: 0,
      bell: true
    }
  }
};
