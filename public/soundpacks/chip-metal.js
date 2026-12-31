/* ============================================================================
 * SANCTUM SOUNDPACK 3 — IRON 8-BIT (Hard Chiptune / 8-Bit Thrash Metal)
 * Key: E Natural/Harmonic Minor (combat/title) / E Phrygian (boss)
 * Signature: Blistering 168 BPM double-kick thrash, 25%/12.5% pulse shred leads
 * with harmonized twin-guitar layers, palm-muted power-chord fifths bass, and
 * neoclassical 16th-note arpeggios.
 * ============================================================================ */

const _ = null;

// 16-bar 8-Bit Metal Combat Lead (256 steps) — Castlevania/NES-metal shred hooks!
const COMBAT_LEAD = [
  // --- SECTION A (Galloping Thrash Riff + Hook) ---
  // Bar 1 (Em): razor-sharp neoclassical motif
  7, _, 6, 7, 9, _, 7, _, 4, _, 6, 7, 4, _, _, _,
  // Bar 2 (C): heroic-dark answer
  5, _, 4, 5, 7, _, 5, _, 2, _, 4, 5, 2, _, _, _,
  // Bar 3 (D): climbing shred run
  3, _, 4, 5, 6, _, 7, _, 9, _, 7, _, 6, _, 4, _,
  // Bar 4 (B7): sharp harmonic-minor sting
  6, _, _, _, 4, _, 6, _, 8, _, _, _, 6, _, _, _,
  // Bar 5 (Em): galloping hook variation
  7, _, 9, 10, 11, _, 9, _, 7, _, 6, 7, 4, _, _, _,
  // Bar 6 (Am): biting minor turn
  5, _, 7, 8, 10, _, 8, _, 7, _, 5, _, 3, _, 5, _,
  // Bar 7 (C): soaring pre-chorus
  7, _, 9, _, 11, _, 9, 7, 5, _, 7, _, 9, _, 7, _,
  // Bar 8 (B7): rapid neoclassical turnaround
  6, 7, 8, 9, 11, _, 8, _, 6, _, 4, _, 6, _, 8, _,

  // --- SECTION B (Twin-Guitar Shred Chorus) ---
  // Bar 9 (Em): blazing high motif
  14, _, 11, _, 12, _, 14, _, 11, _, 9, _, 7, _, 9, _,
  // Bar 10 (C): counter-shred
  12, _, 9, _, 11, _, 12, _, 9, _, 7, _, 5, _, 7, _,
  // Bar 11 (Am): descending neoclassical sweep
  10, 9, 8, 7, 10, _, 8, _, 7, 6, 5, 4, 7, _, 5, _,
  // Bar 12 (B7): high dominant shriek
  11, _, _, 11, 8, _, 11, _, 13, _, _, _, 11, _, _, _,
  // Bar 13 (Em): climax shred peak
  14, _, 16, _, 15, _, 14, _, 12, _, 11, _, 9, _, 11, _,
  // Bar 14 (C): anthemic octave drop
  12, _, 14, _, 12, _, 9, _, 7, _, 9, _, 12, _, 9, _,
  // Bar 15 (Am): driving final push
  10, _, 12, _, 10, _, 8, _, 7, _, 8, _, 10, _, 8, _,
  // Bar 16 (B7): shred scale turnaround
  8, 9, 11, 13, 11, _, 8, _, 6, 8, 11, 13, 14, _, _, _
];

// 16-bar 8-Bit Boss Lead (256 steps) — Blistering 176 BPM Phrygian Thrash Boss!
const BOSS_LEAD = [
  // --- SECTION A ---
  // Bar 1 (Em): fast Phrygian thrash riff
  7, 8, 7, _, 4, _, 7, 8, 7, _, 5, _, 4, _, 1, _,
  // Bar 2 (F): crushing bII answer
  8, 9, 8, _, 5, _, 8, 9, 8, _, 7, _, 5, _, 3, _,
  // Bar 3 (Em): relentless shred
  7, _, 11, _, 10, _, 8, _, 7, 8, 7, 5, 4, _, 1, _,
  // Bar 4 (Dm): double-kick breakdown stab
  6, _, _, 6, 5, _, 3, _, 1, _, _, _, 3, _, 5, _,
  // Bar 5 (C): soaring boss lead
  9, _, 10, _, 12, _, 10, _, 9, _, 7, _, 5, _, 7, _,
  // Bar 6 (B): razor dominant shred
  8, _, 10, _, 11, _, 10, _, 8, _, 6, _, 4, _, 6, _,
  // Bar 7 (F): screaming Phrygian climb
  8, 10, 11, 12, 14, _, 12, _, 11, _, 8, _, 7, _, 5, _,
  // Bar 8 (B): brutal reset
  6, _, 8, _, 11, _, 8, _, 6, _, 4, _, 1, _, _, _,

  // --- SECTION B ---
  // Bar 9 (Em): high shred fury
  14, 15, 14, _, 11, _, 14, 15, 14, _, 12, _, 11, _, 8, _,
  // Bar 10 (F): Phrygian terror
  15, 16, 15, _, 12, _, 15, 16, 15, _, 14, _, 12, _, 10, _,
  // Bar 11 (Em): neoclassical arpeggio assault
  14, 11, 9, 11, 14, 11, 9, 11, 15, 12, 10, 12, 14, _, 11, _,
  // Bar 12 (Dm): heavy syncopation
  10, _, _, 10, 8, _, 7, _, 6, _, _, _, 8, _, 10, _,
  // Bar 13 (C): epic climax
  12, _, 14, _, 15, _, 14, _, 12, _, 10, _, 9, _, 10, _,
  // Bar 14 (B): twin-lead ascent
  11, _, 13, _, 15, _, 13, _, 11, _, 8, _, 11, _, 13, _,
  // Bar 15 (F): final boss frenzy
  15, 14, 12, 10, 12, 14, 15, 14, 12, 10, 8, 10, 12, _, 14, _,
  // Bar 16 (B): slam back to bar 1
  13, _, 11, _, 8, _, 6, _, 8, 11, 13, 15, 14, _, _, _
];

// 8-bar Title Lead (128 steps) — Dark 8-bit Gothic Castle / Harpsichord theme
const TITLE_LEAD = [
  // Bar 1 (Em)
  4, _, 7, _, 6, _, 4, _, 2, _, _, _, 4, _, _, _,
  // Bar 2 (C)
  5, _, 7, _, 5, _, 4, _, 2, _, _, _, _, _, _, _,
  // Bar 3 (Am)
  3, _, 5, _, 7, _, 5, _, 3, _, 2, _, 1, _, _, _,
  // Bar 4 (B)
  1, _, 4, _, 6, _, 4, _, 1, _, _, _, _, _, _, _,
  // Bar 5 (Em)
  7, _, 9, _, 11, _, 9, _, 7, _, 6, _, 4, _, _, _,
  // Bar 6 (D)
  6, _, 7, _, 9, _, 7, _, 6, _, 4, _, 3, _, _, _,
  // Bar 7 (C)
  5, _, 7, _, 9, _, 7, _, 5, _, 4, _, 2, _, _, _,
  // Bar 8 (B)
  1, _, 4, _, 6, _, 8, _, 6, _, _, _, _, _, _, _
];

export default {
  id: 'chip-metal',
  name: 'IRON 8-BIT',
  tagline: '8-bit chiptune thrash metal & shred leads',
  gainTrim: 1.62,
  sfx: {
    style: 'iron-8bit',
    leadWave: 'pulse25',
    accentWave: 'pulse12',
    bodyWave: 'triangle',
    filterHz: 11500,
    grit: 0.26,
    pitchMult: 1.0,
    fxWet: 0.0,
    gatedTail: false,
    gainTrim: 1.0
  },
  synth: {
    grit: 0.34,
    filterCutoff: 16500,
    sidechainAmount: 0.38,
    swing: 0.0,
    leadDelayWet: 0.14,
    leadDelaySteps: 2,
    snareStyle: 'chip-snare',
    padStyle: 'pulse-pad',
    leadVibratoHz: 6.2,
    leadVibratoCents: 14
  },
  tracks: {
    title: {
      bpm: 118,
      rootKey: 'E',
      scale: 'harmonicMinor',
      bassStyle: 'power-chord',
      leadWave: 'pulse25',
      arpWave: 'pulse12',
      bars: 8,
      chords: [0, 5, 3, 4, 0, 6, 5, 4],
      bassRhythm: [0, 4, 8, 12],
      lead: TITLE_LEAD,
      arp: [0, 2, 4, 7, 4, 2, 0, 4],
      kickBarsFrom: 4,
      kickSteps: [0, 6, 8, 14],
      hatSteps: [2, 6, 10, 14],
      bellBars: [0, 4]
    },
    entering: {
      bpm: 168,
      rootKey: 'E',
      scale: 'harmonicMinor',
      arpPattern: [0, 2, 4, 7],
      chordDegs: [0, 4],
      riserStartHz: 380,
      riserEndHz: 6200
    },
    combat: {
      bpm: 168,
      rootKey: 'E',
      scale: 'harmonicMinor',
      bassStyle: 'power-chord', // chugging palm-muted power-chord fifths!
      leadWave: 'pulse25',
      harmonyOffset: 2, // harmonized twin-guitar 3rds on layer 4!
      arpWave: 'pulse12',
      arpPattern: [0, 2, 4, 7, 4, 2, 0, 4],
      arpRate: '1/16',
      bars: 16,
      chords: [
        0, 5, 6, 4, 0, 3, 5, 4,
        0, 5, 3, 4, 0, 5, 3, 4
      ],
      // Double-kick thrash feel!
      kick: [0, 2, 6, 8, 10, 14],
      snare: [4, 12],
      hat: [0, 2, 4, 6, 8, 10, 12, 14],
      hatBusy: [0, 1, 2, 3, 4, 6, 8, 9, 10, 11, 12, 14, 15],
      openHat: [0, 8],
      bassRhythm: [0, 2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15],
      bassOctaveSteps: [3, 7, 11, 15],
      lead: COMBAT_LEAD,
      fillBars: [7, 15],
      riserBars: [7, 15]
    },
    boss: {
      bpm: 176,
      rootKey: 'E',
      scale: 'phrygian',
      bassStyle: 'power-chord',
      leadWave: 'pulse12',
      harmonyOffset: 4, // screaming fifth harmony!
      arpWave: 'pulse25',
      arpPattern: [0, 1, 4, 7, 4, 1, 0, 4],
      arpRate: '1/16',
      bars: 16,
      chords: [
        0, 1, 0, 6, 5, 4, 1, 4,
        0, 1, 0, 6, 5, 4, 1, 4
      ],
      kick: [0, 1, 2, 6, 8, 9, 10, 14],
      snare: [4, 12],
      hat: [0, 2, 4, 6, 8, 10, 12, 14],
      hatBusy: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      openHat: [0, 4, 8, 12],
      bassRhythm: [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 14, 15],
      bassOctaveSteps: [3, 7, 11, 15],
      lead: BOSS_LEAD,
      fillBars: [3, 7, 11, 15],
      riserBars: [7, 15]
    }
  },
  stingers: {
    waveClear: {
      rootKey: 'E',
      scale: 'harmonicMinor',
      notes: [[0, 4, 0.0, 0.10], [2, 4, 0.08, 0.10], [4, 4, 0.16, 0.11], [7, 4, 0.26, 0.44]],
      milestoneNotes: [[0, 4, 0.0, 0.09], [2, 4, 0.08, 0.09], [4, 4, 0.16, 0.10], [6, 4, 0.25, 0.11], [7, 4, 0.35, 0.65]],
      chordDeg: 0
    },
    gameOver: {
      rootKey: 'E',
      scale: 'harmonicMinor',
      // Heroic-tragic 8-bit funeral cadence
      notes: [
        [7, 4, 0.0, 0.34],
        [6, 4, 0.34, 0.34],
        [4, 4, 0.68, 0.44],
        [2, 4, 1.12, 0.44],
        [1, 4, 1.56, 0.56],
        [0, 4, 2.12, 2.00]
      ],
      bassNotes: [
        [0, 2, 0.0, 0.68],
        [5, 1, 0.68, 0.88],
        [4, 1, 1.56, 0.56],
        [0, 1, 2.12, 2.10]
      ],
      padChord: 0,
      bell: true
    }
  }
};
