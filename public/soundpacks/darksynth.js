/* ============================================================================
 * SANCTUM SOUNDPACK 2 — NIGHTCRYPT (Darksynth / Cyber-Gothic)
 * Key: C Natural/Harmonic Minor (combat/title) / C Phrygian (boss)
 * Signature: Relentless 16th-note rolling octave synthwave bass, huge gated-80s
 * snare, detuned gothic choir/organ pads, and soaring minor-key brassy leads.
 * ============================================================================ */

const _ = null;

// 16-bar Darksynth Combat Lead (256 steps) — Cinematic, brooding, soaring 80s horror-synth hooks
const COMBAT_LEAD = [
  // --- SECTION A (i - VI - III - VII | iv - i - VI - V) ---
  // Bar 1 (Cm): dramatic sustained darksynth opening
  4, _, _, _, _, _, 5, _, 4, _, 2, _, 0, _, _, _,
  // Bar 2 (Ab): sweeping answer
  5, _, _, _, _, _, 4, _, 2, _, _, _, _, _, _, _,
  // Bar 3 (Eb): soaring heroic-dark lift
  6, _, _, _, 7, _, 6, _, 4, _, 2, _, 4, _, _, _,
  // Bar 4 (Bb): tense hold + breath
  3, _, _, _, 2, _, 1, _, 2, _, _, _, _, _, _, _,
  // Bar 5 (Fm): deeper gothic turn
  3, _, _, _, 5, _, 7, _, 5, _, 3, _, 2, _, _, _,
  // Bar 6 (Cm): driving pulse motif
  4, _, _, 4, 2, _, 0, _, 4, _, 2, _, 0, _, 2, _,
  // Bar 7 (Ab): building tension
  5, _, _, _, 7, _, 5, _, 4, _, 2, _, 5, _, 4, _,
  // Bar 8 (G7): sharp harmonic-minor dominant pull
  6, _, _, _, 4, _, 6, _, 7, _, _, _, _, _, _, _,

  // --- SECTION B (High Cyber-Gothic Climax) ---
  // Bar 9 (Cm): octave-up soaring theme
  11, _, _, _, 9, _, 7, _, 9, _, 7, _, 5, _, 4, _,
  // Bar 10 (Ab): wide synthwave interval leap
  12, _, _, _, 11, _, 9, _, 7, _, _, _, 5, _, _, _,
  // Bar 11 (Fm): relentless gothic melody
  10, _, _, 10, 9, _, 7, _, 5, _, 7, _, 9, _, 7, _,
  // Bar 12 (G): dramatic sustained cry
  8, _, _, _, 6, _, 8, _, 11, _, _, _, 8, _, _, _,
  // Bar 13 (Cm): peak hook
  14, _, _, 14, 12, _, 11, _, 9, _, 11, _, 12, _, 11, _,
  // Bar 14 (Ab): cascading dark arpeggio line
  12, _, 9, _, 7, _, 9, _, 12, _, 11, _, 9, _, 7, _,
  // Bar 15 (Fm): brooding descent
  10, _, 9, _, 7, _, 5, _, 7, _, 9, _, 7, _, 5, _,
  // Bar 16 (G7): dramatic climb back to A
  6, _, _, 8, 11, _, 8, _, 6, _, 8, _, 11, _, _, _
];

// 16-bar Boss Lead (256 steps) — Crushing Industrial-Gothic Darksynth (C Phrygian)
const BOSS_LEAD = [
  // --- SECTION A ---
  // Bar 1 (Cm): ominous industrial stomp
  7, _, _, 8, 7, _, _, _, 4, _, 5, _, 4, _, 1, _,
  // Bar 2 (Db): sinister Phrygian bII grind
  8, _, _, 7, 5, _, _, _, 3, _, 5, _, 8, _, 7, _,
  // Bar 3 (Cm): relentless power riff
  7, _, 10, _, 8, _, 7, _, 5, _, 4, _, 3, _, 1, _,
  // Bar 4 (Bbm): heavy descent
  6, _, _, _, 5, _, 3, _, 1, _, _, _, 3, _, 5, _,
  // Bar 5 (Ab): gothic cathedral swell
  5, _, _, 7, 8, _, 7, _, 5, _, 3, _, 5, _, 7, _,
  // Bar 6 (G): razor dominant
  4, _, _, 6, 7, _, 6, _, 4, _, 1, _, 4, _, 6, _,
  // Bar 7 (Db): towering menace
  8, _, _, 10, 12, _, 10, _, 8, _, 7, _, 5, _, 3, _,
  // Bar 8 (G): slam turnaround
  6, _, 4, _, 6, _, 8, _, 6, _, 4, _, 1, _, _, _,

  // --- SECTION B ---
  // Bar 9 (Cm): screaming synth lead
  14, _, _, 15, 14, _, 11, _, 10, _, 11, _, 14, _, 11, _,
  // Bar 10 (Db): dark industrial counter
  15, _, _, 14, 12, _, 10, _, 8, _, 10, _, 12, _, 10, _,
  // Bar 11 (Cm): rapid gothic climb
  11, _, 12, _, 14, _, 15, _, 14, _, 12, _, 11, _, 8, _,
  // Bar 12 (Bbm): heavy break
  10, _, _, _, 8, _, 6, _, 5, _, _, _, 6, _, 8, _,
  // Bar 13 (Ab): cathedral climax
  12, _, _, 14, 12, _, 10, _, 8, _, 10, _, 12, _, 10, _,
  // Bar 14 (G): piercing lead
  11, _, _, 13, 11, _, 8, _, 6, _, 8, _, 11, _, 13, _,
  // Bar 15 (Db): apocalyptic swell
  15, _, 14, _, 12, _, 10, _, 12, _, 14, _, 15, _, 14, _,
  // Bar 16 (G): full reset
  13, _, 11, _, 8, _, 6, _, 8, _, 11, _, 13, _, _, _
];

// 8-bar Title Lead (128 steps) — Neon-cathedral nocturnal synthwave atmosphere
const TITLE_LEAD = [
  // Bar 1 (Cm)
  7, _, _, _, _, _, 4, _, 5, _, _, _, 4, _, _, _,
  // Bar 2 (Ab)
  2, _, _, _, _, _, 0, _, 2, _, _, _, _, _, _, _,
  // Bar 3 (Fm)
  3, _, _, _, _, _, 5, _, 4, _, _, _, 2, _, _, _,
  // Bar 4 (G)
  1, _, _, _, _, _, 4, _, 6, _, _, _, _, _, _, _,
  // Bar 5 (Cm)
  7, _, _, _, 9, _, 7, _, 5, _, _, _, 4, _, _, _,
  // Bar 6 (Eb)
  6, _, _, _, 7, _, 6, _, 4, _, _, _, 2, _, _, _,
  // Bar 7 (Ab)
  5, _, _, _, 4, _, 2, _, 3, _, _, _, 2, _, _, _,
  // Bar 8 (G)
  1, _, _, _, 4, _, _, _, 6, _, _, _, _, _, _, _
];

export default {
  id: 'darksynth',
  name: 'NIGHTCRYPT',
  tagline: 'Driving cyber-gothic darksynth & choir pads',
  gainTrim: 1.26,
  sfx: {
    style: 'nightcrypt',
    leadWave: 'sawtooth',
    accentWave: 'pulse25',
    bodyWave: 'triangle',
    filterHz: 7200,
    grit: 0.30,
    pitchMult: 0.93,
    fxWet: 0.26,
    gatedTail: true,
    gainTrim: 1.04
  },
  synth: {
    grit: 0.22,
    filterCutoff: 13800,
    sidechainAmount: 0.62,
    swing: 0.0,
    leadDelayWet: 0.24,
    leadDelaySteps: 3,
    snareStyle: 'gated-80s',
    padStyle: 'choir-organ',
    leadVibratoHz: 5.4,
    leadVibratoCents: 10
  },
  tracks: {
    title: {
      bpm: 100,
      rootKey: 'C',
      scale: 'harmonicMinor',
      bassStyle: 'pluck',
      leadWave: 'sawtooth',
      arpWave: 'pulse25',
      bars: 8,
      chords: [0, 5, 3, 4, 0, 2, 5, 4],
      bassRhythm: [0, 2, 4, 6, 8, 10, 12, 14], // signature rolling darksynth pulse!
      lead: TITLE_LEAD,
      arp: [0, 4, 7, 4],
      kickBarsFrom: 4,
      kickSteps: [0, 8],
      hatSteps: [4, 12],
      bellBars: [0, 4]
    },
    entering: {
      bpm: 138,
      rootKey: 'C',
      scale: 'harmonicMinor',
      arpPattern: [0, 2, 4, 7],
      chordDegs: [0, 4],
      riserStartHz: 260,
      riserEndHz: 4800
    },
    combat: {
      bpm: 138,
      rootKey: 'C',
      scale: 'harmonicMinor',
      bassStyle: 'pluck', // punchy 16th-note driving synthwave bass!
      leadWave: 'sawtooth',
      harmonyOffset: 2,
      arpWave: 'pulse25',
      arpPattern: [0, 4, 7, 9, 7, 4, 2, 4],
      arpRate: '1/16',
      bars: 16,
      chords: [
        0, 5, 2, 6, 3, 0, 5, 4,
        0, 5, 3, 4, 0, 5, 3, 4
      ],
      kick: [0, 4, 8, 12],
      snare: [4, 12],
      hat: [0, 2, 4, 6, 8, 10, 12, 14],
      hatBusy: [0, 2, 3, 4, 6, 8, 10, 11, 12, 14, 15],
      openHat: [6, 14],
      // Relentless 16th-note darksynth octave bass!
      bassRhythm: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      bassOctaveSteps: [1, 3, 5, 7, 9, 11, 13, 15],
      lead: COMBAT_LEAD,
      fillBars: [7, 15],
      riserBars: [7, 15]
    },
    boss: {
      bpm: 146,
      rootKey: 'C',
      scale: 'phrygian',
      bassStyle: 'reese',
      leadWave: 'sawtooth',
      harmonyOffset: 4,
      arpWave: 'pulse12',
      arpPattern: [0, 1, 4, 7, 4, 1, 3, 7],
      arpRate: '1/16',
      bars: 16,
      chords: [
        0, 1, 0, 6, 5, 4, 1, 4,
        0, 1, 0, 6, 5, 4, 1, 4
      ],
      kick: [0, 3, 6, 8, 10, 12],
      snare: [4, 12],
      hat: [0, 2, 4, 6, 8, 10, 12, 14],
      hatBusy: [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 14, 15],
      openHat: [2, 10, 14],
      bassRhythm: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      bassOctaveSteps: [2, 6, 10, 14],
      lead: BOSS_LEAD,
      fillBars: [3, 7, 11, 15],
      riserBars: [7, 15]
    }
  },
  stingers: {
    waveClear: {
      rootKey: 'C',
      scale: 'harmonicMinor',
      notes: [[0, 4, 0.0, 0.14], [2, 4, 0.12, 0.14], [4, 4, 0.24, 0.16], [7, 4, 0.38, 0.56]],
      milestoneNotes: [[0, 4, 0.0, 0.12], [2, 4, 0.10, 0.12], [4, 4, 0.20, 0.14], [7, 4, 0.34, 0.16], [9, 4, 0.48, 0.72]],
      chordDeg: 0
    },
    gameOver: {
      rootKey: 'C',
      scale: 'harmonicMinor',
      // Tragic gothic synth-choir requiem
      notes: [
        [4, 4, 0.0, 0.56],
        [5, 4, 0.54, 0.44],
        [4, 4, 0.96, 0.52],
        [2, 4, 1.48, 0.58],
        [1, 4, 2.06, 0.64],
        [0, 4, 2.70, 2.20]
      ],
      bassNotes: [
        [0, 2, 0.0, 1.48],
        [5, 1, 1.48, 0.58],
        [4, 1, 2.06, 0.64],
        [0, 1, 2.70, 2.40]
      ],
      padChord: 0,
      bell: true
    }
  }
};
