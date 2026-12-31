/* ============================================================================
 * SANCTUM — Procedural EDM / Retro-Gritty Web Audio Soundtrack Engine
 * Zero-dependency vanilla ES module. Data-driven & live-tweakable (for Music Lab).
 * 100% original patterns. Local-only (never synced in co-op).
 * ============================================================================ */

export const ROOT_NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export const SCALES = {
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10]
};

export const DRUM_PATTERNS = {
  'four-on-floor': {
    label: 'Four-on-Floor',
    snare: [4, 12],
    clap: [4, 12],
    hat: [0, 2, 4, 6, 8, 10, 12, 14],
    hatBusy: [2, 3, 6, 10, 11, 14, 15],
    openHat: [2, 6, 10, 14]
  },
  breakbeat: {
    label: 'Breakbeat',
    snare: [4, 12],
    clap: [4, 12],
    hat: [0, 2, 4, 6, 8, 10, 12, 14],
    hatBusy: [1, 3, 7, 9, 11, 15],
    openHat: [6, 14]
  },
  halftime: {
    label: 'Half-Time',
    snare: [8],
    clap: [8],
    hat: [0, 2, 4, 6, 8, 10, 12, 14],
    hatBusy: [3, 6, 7, 11, 14, 15],
    openHat: [4, 12]
  },
  dnb: {
    label: 'DnB / Double',
    snare: [4, 12],
    clap: [4, 12],
    hat: [0, 2, 4, 6, 8, 10, 12, 14],
    hatBusy: [1, 3, 5, 7, 9, 11, 13, 15],
    openHat: [6, 14]
  }
};

export const KICK_PATTERNS = {
  '4/4': [0, 4, 8, 12],
  breakbeat: [0, 6, 10],
  syncopated: [0, 3, 6, 10, 12],
  double: [0, 2, 8, 10, 14]
};

export const ARP_PATTERNS = {
  gothic: [0, 2, 4, 7, 4, 2, 5, 4],
  up: [0, 2, 4, 7],
  down: [7, 4, 2, 0],
  updown: [0, 2, 4, 7, 4, 2],
  octaves: [0, 7, 0, 7, 2, 9, 4, 11]
};

export const LAYER_NAMES = ['kick', 'snare', 'hats', 'bass', 'lead', 'arp', 'pads', 'riser'];

/**
 * Single source of truth for SANCTUM's default soundtrack settings.
 * Both game.js and lab/music-lab.html consume this preset.
 */
export const DEFAULT_MUSIC_PRESET = Object.freeze({
  bpm: 152,
  titleBpm: 112,
  bossBpm: 162,
  rootKey: 'D',
  scale: 'harmonicMinor',
  bossScale: 'phrygianDominant',
  drumPattern: 'four-on-floor',
  kickPattern: '4/4',
  bassStyle: 'reese', // 'wobble' | 'reese' | 'pluck'
  leadWaveform: 'sawtooth', // 'sawtooth' | 'pulse25' | 'pulse12' | 'square'
  arpPattern: 'gothic', // 'gothic' | 'up' | 'down' | 'updown' | 'octaves'
  arpRate: '1/16', // '1/8' | '1/16' | '1/16t'
  sidechainAmount: 0.72,
  grit: 0.34,
  filterCutoff: 14500,
  swing: 0.06,
  intensity: 1, // 1..4
  lowHpThreshold: 0.30,
  lowHpMinCutoff: 720,
  lowHpMinGain: 0.55,
  heartbeatEnabled: true
});

// Scale-degree compositions (transposed live by rootKey + scale)
// Degree 0..6 = scale degrees; >=7 wraps octave up; null = rest.
const TRACK_PATTERNS = {
  title: {
    bars: 8,
    // 8 bar root degrees (minor progression: i -> VI -> iv -> V -> i -> VII -> VI -> V)
    chords: [0, 5, 3, 4, 0, 6, 5, 4],
    // 16 steps/bar x 8 bars = 128 steps (sparse brooding dark-EDM pulse)
    lead: [
      // Bar 1
      4, null, null, null, 5, null, 4, null, 2, null, null, null, null, null, null, null,
      // Bar 2
      0, null, null, null, null, null, 2, null, 3, null, null, null, null, null, null, null,
      // Bar 3
      4, null, null, null, 3, null, 2, null, 1, null, null, null, null, null, null, null,
      // Bar 4
      1, null, null, null, null, null, -1, null, 0, null, null, null, null, null, null, null,
      // Bar 5
      0, null, 2, null, 4, null, 7, null, 6, null, null, 5, 4, null, null, null,
      // Bar 6
      3, null, null, null, 4, null, 5, null, 4, null, 2, null, null, null, null, null,
      // Bar 7
      2, null, 3, null, 4, null, 2, null, 1, null, null, null, null, null, null, null,
      // Bar 8
      1, null, null, null, 4, null, null, null, 6, null, null, null, null, null, null, null
    ],
    bassRhythm: [0, 8, 12]
  },
  combat: {
    bars: 8,
    // Driving dark EDM progression: i -> VI -> VII -> V -> i -> iv -> VI -> V
    chords: [0, 5, 6, 4, 0, 3, 5, 4],
    // 128 steps (16th notes) — energetic, punchy battle lead
    lead: [
      // Bar 1
      7, null, 4, null, 2, null, 4, 5, 4, null, 3, null, 2, null, 1, null,
      // Bar 2
      2, null, 0, null, 5, null, 4, null, 3, null, 2, null, 0, null, 2, null,
      // Bar 3
      1, null, 3, null, 6, null, 5, null, 4, null, 3, null, 1, null, 3, null,
      // Bar 4
      4, null, null, 4, 1, null, 4, null, 6, null, null, 6, 4, null, 3, null,
      // Bar 5
      7, null, 9, null, 8, null, 7, null, 6, null, 5, null, 4, null, 2, null,
      // Bar 6
      3, null, 5, null, 7, null, 6, null, 5, null, 4, null, 3, null, 2, null,
      // Bar 7
      2, null, 5, null, 7, null, 6, 5, 4, null, 3, null, 2, null, 0, null,
      // Bar 8
      1, null, 4, null, 6, null, 8, null, 6, null, 4, null, 3, null, 1, null
    ],
    bassRhythm: [0, 2, 3, 4, 6, 8, 10, 11, 12, 14]
  },
  boss: {
    bars: 8,
    // Heavy Phrygian Dominant boss drop: I -> bII -> I -> bVII -> bVI -> V -> bII -> V
    chords: [0, 1, 0, 6, 5, 4, 1, 4],
    lead: [
      // Bar 1: heavy angular drop riff
      7, null, 7, 8, 7, null, 4, null, 2, null, 4, null, 7, null, 6, null,
      // Bar 2
      5, null, 5, 4, 3, null, 1, null, 3, null, 5, null, 8, null, 7, null,
      // Bar 3
      7, null, 9, null, 8, null, 7, null, 6, null, 5, null, 4, null, 2, null,
      // Bar 4
      3, null, 6, null, 8, null, 7, null, 6, null, 4, null, 3, null, 1, null,
      // Bar 5
      7, null, 9, null, 7, null, 5, null, 2, null, 5, null, 7, null, 6, null,
      // Bar 6
      6, null, 8, null, 6, null, 4, null, 1, null, 4, null, 6, null, 8, null,
      // Bar 7
      10, null, 9, null, 8, null, 7, null, 5, null, 3, null, 8, null, 7, null,
      // Bar 8
      6, null, 6, null, 4, null, 8, null, 6, null, 4, null, 3, null, 1, null
    ],
    bassRhythm: [0, 1, 3, 4, 6, 8, 9, 11, 12, 14]
  }
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function rootIndex(rootKey) {
  const idx = ROOT_NOTES.indexOf(rootKey);
  return idx >= 0 ? idx : 2; // Default D
}

function degreeToFreq(rootKey, scaleName, degree, baseOctave = 4) {
  if (degree === null || degree === undefined) return 0;
  const intervals = SCALES[scaleName] || SCALES.harmonicMinor;
  const len = intervals.length;
  const octShift = Math.floor(degree / len);
  const idx = ((degree % len) + len) % len;
  const midi = (baseOctave + 1 + octShift) * 12 + rootIndex(rootKey) + intervals[idx];
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function createPulseWave(ctx, duty) {
  const harmonics = 28;
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  for (let k = 1; k <= harmonics; k++) {
    imag[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

function createGritCurve(amount) {
  const n = 512;
  const curve = new Float32Array(n);
  const amt = clamp(Number(amount) || 0, 0, 1);
  if (amt <= 0.001) {
    for (let i = 0; i < n; i++) curve[i] = (i * 2) / (n - 1) - 1;
    return curve;
  }
  // Hybrid soft-clip overdrive + retro bitcrush quantization
  const drive = 1 + amt * 4.5;
  const steps = Math.max(6, Math.round(64 - amt * 52));
  const crushMix = amt * 0.65;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    const sat = Math.tanh(x * drive) / Math.tanh(drive);
    const quant = Math.round(sat * steps) / steps;
    curve[i] = sat * (1 - crushMix) + quant * crushMix;
  }
  return curve;
}

function createNoiseBuffer(ctx, durationSec = 0.4, holdSamples = 2) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let seed = 0x4f1bbcdc;
  let held = 0;
  for (let i = 0; i < len; i++) {
    if (i % holdSamples === 0) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      held = ((seed >>> 24) / 127.5) - 1;
    }
    data[i] = held;
  }
  return buf;
}

/**
 * Shared low-HP muffle math (used by both MusicEngine and SoundEngine in game.js).
 * Starts at threshold (default 30% HP) and ramps progressively toward 0% HP.
 */
export function computeLowHealthAudioCurve(hpFraction, threshold = 0.30, minCutoff = 720, minGain = 0.55) {
  const hp = clamp(Number.isFinite(hpFraction) ? hpFraction : 1, 0, 1);
  if (hp >= threshold) {
    return { factor: 0, cutoff: 20000, gain: 1.0, heartbeat: 0 };
  }
  const t = clamp((threshold - hp) / Math.max(0.01, threshold), 0, 1);
  // Smooth ease-in-out curve for natural feel
  const shaped = t * t * (3 - 2 * t);
  const cutoff = Math.round(20000 * Math.pow(minCutoff / 20000, shaped));
  const gain = 1.0 - (1.0 - minGain) * shaped;
  const heartbeat = hp <= 0.24 ? clamp((0.24 - hp) / 0.24, 0, 1) : 0;
  return { factor: shaped, cutoff, gain, heartbeat };
}

export class MusicEngine {
  constructor(options = {}) {
    this.getAudioContext = typeof options.getAudioContext === 'function' ? options.getAudioContext : null;
    this.ctx = null;

    // Live-tweakable parameters (cloned from DEFAULT_MUSIC_PRESET)
    this.params = { ...DEFAULT_MUSIC_PRESET };
    this._labMode = Boolean(options.labMode);

    // Per-layer mute/solo state
    this.layerMute = Object.fromEntries(LAYER_NAMES.map((k) => [k, false]));
    this.layerSolo = Object.fromEntries(LAYER_NAMES.map((k) => [k, false]));

    // Audio nodes (separate music bus)
    this.musicGain = null;      // user MUSIC volume + mute
    this.lowHpFilter = null;    // master low-pass for low HP + pause + user filterCutoff
    this.lowHpGain = null;      // low-HP & pause ducking
    this.gritShaper = null;     // retro bitcrush / waveshaper
    this.sidechainBus = null;   // pads + bass route here for kick-triggered pumping
    this.dryBus = null;         // drums + lead + arp + riser route here
    this.stingerGain = null;    // stingers bypass sidechain
    this.heartbeatGain = null;  // critical-HP heartbeat bus

    this.waves = null;
    this.snareNoiseBuf = null;
    this.hatNoiseBuf = null;
    this.riserNoiseBuf = null;

    this.volume = 0.6;
    this.muted = false;
    this.paused = false;
    this.tabHidden = false;
    this.unlocked = false;

    this.hpFraction = 1.0;
    this.desiredTrack = 'title';
    this.activeTrack = null;
    this.bossMajor = false;

    // Build / Drop performance state
    this._buildStepsRemaining = 0;
    this._buildTotalSteps = 16;
    this._dropAccentSteps = 0;

    // Scheduler state
    this._timerId = null;
    this._stepIndex = 0;
    this._nextNoteTime = 0;
    this._nextHeartbeatTime = 0;
    this._stingerDuckUntil = 0;
    this._autoUnlockBound = false;
  }

  _initGraph(ctx) {
    if (this.ctx === ctx && this.musicGain) return true;
    if (!ctx) return false;
    this.ctx = ctx;

    // Separate Music Bus:
    // (sidechainBus + dryBus) -> gritShaper -> lowHpFilter -> lowHpGain -> musicGain -> destination
    this.sidechainBus = ctx.createGain();
    this.sidechainBus.gain.value = 1.0;

    this.dryBus = ctx.createGain();
    this.dryBus.gain.value = 1.0;

    this.gritShaper = ctx.createWaveShaper();
    this.gritShaper.curve = createGritCurve(this.params.grit);
    this.gritShaper.oversample = 'none'; // intentionally raw retro aliasing

    this.lowHpFilter = ctx.createBiquadFilter();
    this.lowHpFilter.type = 'lowpass';
    this.lowHpFilter.frequency.value = this._effectiveFilterCutoff();
    this.lowHpFilter.Q.value = 0.75;

    this.lowHpGain = ctx.createGain();
    this.lowHpGain.gain.value = this._effectiveDuckGain();

    this.stingerGain = ctx.createGain();
    this.stingerGain.gain.value = 1.0;

    this.heartbeatGain = ctx.createGain();
    this.heartbeatGain.gain.value = 1.0;

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = this._effectiveMasterGain();

    // Soft safety limiter on music bus so stacked EDM drops never clip harshly
    const comp = typeof ctx.createDynamicsCompressor === 'function' ? ctx.createDynamicsCompressor() : null;
    if (comp) {
      comp.threshold.value = -10;
      comp.knee.value = 8;
      comp.ratio.value = 5;
      comp.attack.value = 0.004;
      comp.release.value = 0.12;
    }

    this.sidechainBus.connect(this.gritShaper);
    this.dryBus.connect(this.gritShaper);
    this.gritShaper.connect(this.lowHpFilter);
    this.lowHpFilter.connect(this.lowHpGain);
    this.lowHpGain.connect(this.musicGain);
    this.stingerGain.connect(this.musicGain);
    this.heartbeatGain.connect(this.musicGain);

    if (comp) {
      this.musicGain.connect(comp).connect(ctx.destination);
    } else {
      this.musicGain.connect(ctx.destination);
    }

    this.waves = {
      pulse25: createPulseWave(ctx, 0.25),
      pulse12: createPulseWave(ctx, 0.125)
    };
    this.snareNoiseBuf = createNoiseBuffer(ctx, 0.28, 3);
    this.hatNoiseBuf = createNoiseBuffer(ctx, 0.16, 1);
    this.riserNoiseBuf = createNoiseBuffer(ctx, 2.5, 2);
    return true;
  }

  _ensureContext() {
    if (this.ctx && this.musicGain) return this.ctx;
    let ctx = this.getAudioContext ? this.getAudioContext() : null;
    if (!ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx) this._initGraph(ctx);
    return this.ctx;
  }

  _effectiveMasterGain() {
    if (this.muted || this.tabHidden || this.volume <= 0.0001) return 0;
    return 0.46 * this.volume;
  }

  _effectiveDuckGain() {
    if (this.tabHidden) return 0;
    const hpCurve = computeLowHealthAudioCurve(
      this.hpFraction,
      this.params.lowHpThreshold,
      this.params.lowHpMinCutoff,
      this.params.lowHpMinGain
    );
    const pauseMult = this.paused ? 0.36 : 1.0;
    return hpCurve.gain * pauseMult;
  }

  _effectiveFilterCutoff() {
    const hpCurve = computeLowHealthAudioCurve(
      this.hpFraction,
      this.params.lowHpThreshold,
      this.params.lowHpMinCutoff,
      this.params.lowHpMinGain
    );
    const baseCutoff = clamp(Number(this.params.filterCutoff) || 14500, 350, 20000);
    const pauseCutoff = this.paused ? 1050 : 20000;
    return Math.min(baseCutoff, hpCurve.cutoff, pauseCutoff);
  }

  _applyGains(fadeSec = 0.09) {
    if (!this.ctx || !this.musicGain || !this.lowHpGain || !this.lowHpFilter) return;
    const now = this.ctx.currentTime;
    const tau = Math.max(0.015, fadeSec * 0.35);

    this.musicGain.gain.cancelScheduledValues(now);
    this.musicGain.gain.setTargetAtTime(this._effectiveMasterGain(), now, tau);

    if (now >= this._stingerDuckUntil) {
      this.lowHpGain.gain.cancelScheduledValues(now);
      this.lowHpGain.gain.setTargetAtTime(this._effectiveDuckGain(), now, tau);
    }

    this.lowHpFilter.frequency.cancelScheduledValues(now);
    this.lowHpFilter.frequency.setTargetAtTime(this._effectiveFilterCutoff(), now, tau);
  }

  // ==========================================================================
  // LIVE PARAMETER & LAB API (No Restart Required)
  // ==========================================================================

  setParams(partial = {}) {
    let gritChanged = false;
    let filterChanged = false;
    for (const [k, v] of Object.entries(partial)) {
      if (!(k in this.params)) continue;
      if (this.params[k] === v) continue;
      this.params[k] = v;
      if (k === 'grit') gritChanged = true;
      if (k === 'filterCutoff' || k === 'lowHpThreshold' || k === 'lowHpMinCutoff' || k === 'lowHpMinGain') {
        filterChanged = true;
      }
    }
    if (gritChanged && this.gritShaper) {
      this.gritShaper.curve = createGritCurve(this.params.grit);
    }
    if (filterChanged) {
      this._applyGains(0.08);
    }
  }

  getPresetJSON() {
    return JSON.stringify(
      {
        ...this.params,
        track: this.activeTrack || this.desiredTrack,
        layerMute: { ...this.layerMute },
        layerSolo: { ...this.layerSolo }
      },
      null,
      2
    );
  }

  setLayerMute(layer, muted) {
    if (layer in this.layerMute) this.layerMute[layer] = Boolean(muted);
  }

  setLayerSolo(layer, solo) {
    if (layer in this.layerSolo) this.layerSolo[layer] = Boolean(solo);
  }

  isLayerActive(layer) {
    if (this.layerMute[layer]) return false;
    const anySolo = LAYER_NAMES.some((k) => this.layerSolo[k]);
    if (anySolo && !this.layerSolo[layer]) return false;
    return true;
  }

  triggerBuild(bars = 1) {
    this.unlock();
    this._buildTotalSteps = Math.max(8, Math.round(bars * 16));
    this._buildStepsRemaining = this._buildTotalSteps;
    if (this.ctx && this.isLayerActive('riser')) {
      const bpm = this._currentBpm();
      const dur = (60 / bpm / 4) * this._buildTotalSteps;
      this._playRiserSweep(this.dryBus, this.ctx.currentTime + 0.02, dur, 0.24);
    }
  }

  triggerDrop() {
    this.unlock();
    this._buildStepsRemaining = 0;
    this._dropAccentSteps = 16;
    if (this.activeTrack === 'title' || this.activeTrack === 'entering' || !this.activeTrack) {
      this.setTrack('combat');
    } else {
      // Snap to bar downbeat on next step for immediate drop impact
      this._stepIndex = Math.floor(this._stepIndex / 16) * 16;
    }
    if (this.ctx) {
      this._playDropImpact(this.dryBus, this.ctx.currentTime + 0.015);
    }
  }

  setTrack(trackName) {
    this.desiredTrack = trackName;
    if (this.unlocked && this.ctx) {
      this._switchTrack(trackName);
    }
  }

  setPlayerHealth(hpFraction) {
    const next = clamp(Number.isFinite(hpFraction) ? hpFraction : 1, 0, 1);
    if (Math.abs(this.hpFraction - next) < 0.002) return;
    this.hpFraction = next;
    this._applyGains(0.14);
  }

  getLowHealthState() {
    return computeLowHealthAudioCurve(
      this.hpFraction,
      this.params.lowHpThreshold,
      this.params.lowHpMinCutoff,
      this.params.lowHpMinGain
    );
  }

  // ==========================================================================
  // LIFECYCLE, AUTOPLAY, VISIBILITY, GAME SYNC
  // ==========================================================================

  bindAutoUnlock() {
    if (this._autoUnlockBound || typeof window === 'undefined') return;
    this._autoUnlockBound = true;
    const onGesture = () => {
      this.unlock();
      if (this.unlocked) {
        window.removeEventListener('pointerdown', onGesture, true);
        window.removeEventListener('keydown', onGesture, true);
        window.removeEventListener('touchstart', onGesture, true);
        window.removeEventListener('click', onGesture, true);
      }
    };
    window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onGesture, { capture: true, passive: true });
    window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
    window.addEventListener('click', onGesture, { capture: true, passive: true });
  }

  unlock() {
    const ctx = this._ensureContext();
    if (!ctx) return;
    this.unlocked = true;
    if (ctx.state === 'suspended' && !this.tabHidden) {
      ctx.resume().catch(() => {});
    }
    this._applyGains(0.08);
    if (this.desiredTrack && this.desiredTrack !== 'none' && this.desiredTrack !== 'gameover') {
      if (this.activeTrack !== this.desiredTrack) {
        this._switchTrack(this.desiredTrack);
      } else {
        this._syncSchedulerState();
      }
    }
  }

  stop() {
    this.activeTrack = null;
    this._buildStepsRemaining = 0;
    this._stopScheduler();
  }

  setVolume(normVol) {
    this.volume = clamp(Number(normVol) || 0, 0, 1);
    this._applyGains(0.06);
    this._syncSchedulerState();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this._applyGains(0.05);
    this._syncSchedulerState();
  }

  setPaused(paused) {
    const next = Boolean(paused);
    if (this.paused === next) return;
    this.paused = next;
    this._applyGains(0.16);
  }

  setTabHidden(hidden) {
    const next = Boolean(hidden);
    if (this.tabHidden === next) return;
    this.tabHidden = next;
    if (next) {
      this._stopScheduler();
      this._applyGains(0.04);
      if (this.ctx && this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
        this.ctx.suspend().catch(() => {});
      }
    } else {
      if (this.ctx && this.ctx.state === 'suspended' && this.unlocked && typeof this.ctx.resume === 'function') {
        this.ctx.resume().catch(() => {});
      }
      if (this.ctx) {
        this._nextNoteTime = this.ctx.currentTime + 0.08;
        this._nextHeartbeatTime = this.ctx.currentTime + 0.3;
      }
      this._applyGains(0.14);
      this._syncSchedulerState();
    }
  }

  syncGameState(info = {}) {
    const mode = info.mode || 'title';
    const waveIdx = Math.max(0, Math.floor(Number(info.waveIndex) || 0));
    const isBoss = Boolean(info.isBoss);
    const isWarden = Boolean(info.isWarden);
    const isPaused = Boolean(info.paused || mode === 'paused');

    this.setPaused(isPaused);

    if (mode === 'playing' && typeof info.hpFraction === 'number') {
      this.setPlayerHealth(info.hpFraction);
    } else if (mode !== 'paused') {
      this.setPlayerHealth(1.0);
    }

    if (!this._labMode) {
      // Wave intensity layers 1..4
      if (waveIdx >= 9) this.params.intensity = 4;
      else if (waveIdx >= 5) this.params.intensity = 3;
      else if (waveIdx >= 2) this.params.intensity = 2;
      else this.params.intensity = 1;
    }
    this.bossMajor = isBoss;

    let target = 'title';
    if (mode === 'title') target = 'title';
    else if (mode === 'entering') target = 'entering';
    else if (mode === 'playing' || mode === 'paused') target = isBoss || isWarden ? 'boss' : 'combat';
    else if (mode === 'gameover') target = 'gameover';

    if (target !== this.desiredTrack) {
      const prev = this.desiredTrack;
      this.desiredTrack = target;
      if (this.unlocked && this.ctx) {
        this._switchTrack(target, prev);
      }
    }
  }

  _switchTrack(trackName, prevTrack = this.activeTrack) {
    if (!this.ctx) return;
    if (this.activeTrack === trackName) {
      this._syncSchedulerState();
      return;
    }
    const now = this.ctx.currentTime;
    this.activeTrack = trackName;

    if (trackName === 'gameover' || trackName === 'none') {
      this._stopScheduler();
      return;
    }

    // Entering track plays a 1-bar riser straight into the combat drop
    if (trackName === 'entering') {
      this._stepIndex = 0;
      this._buildTotalSteps = 16;
      this._buildStepsRemaining = 16;
      if (this.isLayerActive('riser')) {
        this._playRiserSweep(this.dryBus, now + 0.02, 1.65, 0.25);
      }
    } else if (prevTrack === 'entering' && (trackName === 'combat' || trackName === 'boss')) {
      // Seamless drop impact when gate opens!
      this._stepIndex = 0;
      this._buildStepsRemaining = 0;
      this._dropAccentSteps = 16;
      this._playDropImpact(this.dryBus, now + 0.02);
    } else if (trackName === 'boss' && prevTrack === 'combat') {
      this._stepIndex = 0;
      this._dropAccentSteps = 16;
      this._playDropImpact(this.dryBus, now + 0.02);
    } else {
      this._stepIndex = 0;
      this._buildStepsRemaining = 0;
    }

    this._nextNoteTime = now + 0.04;
    this._syncSchedulerState();
  }

  _currentBpm(trackName = this.activeTrack) {
    if (this._labMode) return clamp(Number(this.params.bpm) || 152, 80, 210);
    if (trackName === 'title') return clamp(Number(this.params.titleBpm) || 112, 70, 160);
    if (trackName === 'boss') return clamp(Number(this.params.bossBpm) || 162, 110, 200);
    return clamp(Number(this.params.bpm) || 152, 100, 200);
  }

  _currentScale(trackName = this.activeTrack) {
    if (!this._labMode && trackName === 'boss') {
      return this.params.bossScale || 'phrygianDominant';
    }
    return this.params.scale || 'harmonicMinor';
  }

  _shouldRunScheduler() {
    return Boolean(
      this.unlocked &&
      this.ctx &&
      !this.muted &&
      !this.tabHidden &&
      this.volume > 0.0001 &&
      this.activeTrack &&
      this.activeTrack !== 'gameover' &&
      this.activeTrack !== 'none'
    );
  }

  _syncSchedulerState() {
    if (this._shouldRunScheduler()) {
      if (this._timerId === null) {
        this._nextNoteTime = Math.max(this._nextNoteTime, this.ctx.currentTime + 0.04);
        this._nextHeartbeatTime = Math.max(this._nextHeartbeatTime, this.ctx.currentTime + 0.15);
        this._timerId = setInterval(() => this._schedulerTick(), 25);
      }
    } else {
      this._stopScheduler();
    }
  }

  _stopScheduler() {
    if (this._timerId !== null) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
  }

  _schedulerTick() {
    if (!this._shouldRunScheduler()) {
      this._stopScheduler();
      return;
    }
    const lookahead = 0.13;
    const now = this.ctx.currentTime;
    if (this._nextNoteTime < now - 0.25) {
      this._nextNoteTime = now + 0.04;
    }

    while (this._nextNoteTime < now + lookahead) {
      const bpm = this._currentBpm(this.activeTrack);
      const stepDur = 60 / bpm / 4; // 16th-note grid
      const swingOffset = (this._stepIndex % 2 === 1) ? stepDur * clamp(this.params.swing || 0, 0, 0.45) : 0;
      this._scheduleStep(this.activeTrack, this._stepIndex, this._nextNoteTime + swingOffset, stepDur);
      this._nextNoteTime += stepDur;
      this._stepIndex = (this._stepIndex + 1) % 128;
    }

    // Critical-HP heartbeat thump (lub-dub)
    if (this.params.heartbeatEnabled && !this.paused) {
      const hpState = this.getLowHealthState();
      if (hpState.heartbeat > 0.01) {
        if (this._nextHeartbeatTime < now - 0.3) this._nextHeartbeatTime = now + 0.05;
        while (this._nextHeartbeatTime < now + lookahead) {
          this._playHeartbeat(this.heartbeatGain, this._nextHeartbeatTime, 0.22 * hpState.heartbeat);
          // Faster pulse as HP approaches 0 (0.90s -> 0.62s)
          this._nextHeartbeatTime += 0.90 - hpState.heartbeat * 0.28;
        }
      }
    }
  }

  // ==========================================================================
  // CORE STEP SCHEDULER
  // ==========================================================================

  _scheduleStep(trackName, step, time, stepDur) {
    const inBar = step % 16;
    const bar = Math.floor(step / 16) % 8;
    const intensity = clamp(Math.round(this.params.intensity || 1), 1, 4);
    const root = this.params.rootKey || 'D';
    const scale = this._currentScale(trackName);

    // 1. GATE ENTERING / ACTIVE BUILD RISER
    if (trackName === 'entering' || this._buildStepsRemaining > 0) {
      const total = Math.max(8, this._buildTotalSteps);
      const progress = clamp(1 - this._buildStepsRemaining / total, 0, 1);
      if (this._buildStepsRemaining > 0) this._buildStepsRemaining--;

      // Accelerating EDM snare/clap build roll
      const hitSnare =
        (progress < 0.45 && inBar % 4 === 0) ||
        (progress >= 0.45 && progress < 0.78 && inBar % 2 === 0) ||
        (progress >= 0.78);
      if (hitSnare && this.isLayerActive('snare')) {
        this._playSnareClap(this.dryBus, time, 0.14 + progress * 0.16, 1400 + progress * 1600);
      }
      if (inBar % 4 === 0 && progress < 0.75 && this.isLayerActive('kick')) {
        this._playKick(this.dryBus, time, 0.26, 150);
        this._triggerSidechain(time, stepDur * 2.2);
      }
      // Rising synth arp
      if (this.isLayerActive('arp')) {
        const arpDeg = [0, 2, 4, 7][step % 4] + (progress > 0.5 ? 7 : 0);
        const f = degreeToFreq(root, scale, arpDeg, 4);
        this._playLeadVoice(this.dryBus, f, time, stepDur * 0.75, 0.13 + progress * 0.08, 'pulse12', 1800 + progress * 3500);
      }
      // Rising pad fifths
      if (inBar % 8 === 0 && this.isLayerActive('pads')) {
        const chordDeg = progress < 0.5 ? 0 : 4;
        this._playPadChord(this.sidechainBus, root, scale, chordDeg, time, stepDur * 7.8, 0.17, 1200 + progress * 2200);
      }
      // If build finishes during live combat/boss, auto-drop!
      if (trackName !== 'entering' && this._buildStepsRemaining === 0) {
        this._dropAccentSteps = 16;
        this._playDropImpact(this.dryBus, time + stepDur);
      }
      return;
    }

    const pat = TRACK_PATTERNS[trackName] || TRACK_PATTERNS.combat;
    const chordDeg = pat.chords[bar];

    // 2. TITLE THEME (Dark, moody dark-synth/EDM pulse that leads into the drop)
    if (trackName === 'title') {
      if (inBar === 0 && this.isLayerActive('pads')) {
        this._playPadChord(this.sidechainBus, root, scale, chordDeg, time, stepDur * 15.5, 0.18, 1050);
      }
      if (pat.bassRhythm.includes(inBar) && this.isLayerActive('bass')) {
        const bf = degreeToFreq(root, scale, chordDeg, 2);
        this._playBass(this.sidechainBus, bf, time, stepDur * 3.5, 0.25, 'reese', stepDur);
      }
      const lDeg = pat.lead[step];
      if (lDeg !== null && lDeg !== undefined && this.isLayerActive('lead')) {
        const lf = degreeToFreq(root, scale, lDeg, 4);
        this._playLeadVoice(this.dryBus, lf, time, stepDur * 2.8, 0.15, 'pulse25', 1850);
      }
      if (inBar % 4 === 2 && this.isLayerActive('arp')) {
        const af = degreeToFreq(root, scale, chordDeg + ((step / 4) % 2 === 0 ? 4 : 7), 4);
        this._playLeadVoice(this.dryBus, af, time, stepDur * 0.7, 0.06, 'pulse12', 1400);
      }
      if (bar >= 4 && (inBar === 0 || inBar === 8) && this.isLayerActive('kick')) {
        this._playKick(this.dryBus, time, 0.20, 115);
        this._triggerSidechain(time, stepDur * 2.8);
      }
      if (bar >= 4 && inBar % 4 === 2 && this.isLayerActive('hats')) {
        this._playHat(this.dryBus, time, 0.04, false);
      }
      return;
    }

    // 3. COMBAT & BOSS (Fast-paced EDM battle track!)
    const isBoss = trackName === 'boss';
    const drumPreset = DRUM_PATTERNS[this.params.drumPattern] || DRUM_PATTERNS['four-on-floor'];
    const kickSteps = KICK_PATTERNS[this.params.kickPattern] || KICK_PATTERNS['4/4'];
    const isFillBar = bar === 3 || bar === 7;
    const isDropAccent = this._dropAccentSteps > 0;
    if (this._dropAccentSteps > 0) this._dropAccentSteps--;

    // Auto mini-riser at end of bar 8 (last 8 steps) on intensity >= 3 or boss
    if (bar === 7 && inBar === 8 && (intensity >= 3 || isBoss) && this.isLayerActive('riser')) {
      this._playRiserSweep(this.dryBus, time, stepDur * 8, 0.15);
    }

    // KICK + SIDECHAIN PUMPING
    const kickHit =
      kickSteps.includes(inBar) ||
      (isBoss && inBar === 14 && (this.bossMajor || intensity >= 3)) ||
      (intensity >= 4 && isFillBar && inBar === 14);
    if (kickHit && this.isLayerActive('kick')) {
      this._playKick(this.dryBus, time, isBoss ? 0.38 : 0.34, isBoss ? 165 : 155);
      this._triggerSidechain(time, stepDur * 2.6);
    }

    // SNARE / CLAP
    const snareHit =
      drumPreset.snare.includes(inBar) ||
      (isFillBar && (intensity >= 3 || isBoss) && (inBar === 14 || inBar === 15));
    if (snareHit && this.isLayerActive('snare')) {
      const amp = (inBar === 14 || inBar === 15) ? 0.18 : (isBoss ? 0.28 : 0.24);
      this._playSnareClap(this.dryBus, time, amp, isBoss ? 2200 : 2000);
    } else if (intensity >= 2 && inBar === 15 && !isFillBar && this.isLayerActive('snare')) {
      this._playSnareClap(this.dryBus, time, 0.10, 2600); // ghost clap
    }

    // HATS (Layer 2+ gets busier)
    if (this.isLayerActive('hats')) {
      const hatHit =
        drumPreset.hat.includes(inBar) ||
        ((intensity >= 2 || isBoss) && drumPreset.hatBusy.includes(inBar));
      if (hatHit) {
        const isOpen = (intensity >= 2 || isBoss) && drumPreset.openHat.includes(inBar);
        this._playHat(this.dryBus, time, isOpen ? 0.085 : 0.055, isOpen);
      }
    }

    // BASS (Wobble / Reese / Pluck routed through sidechainBus!)
    if (this.isLayerActive('bass') && pat.bassRhythm.includes(inBar)) {
      const octaveBoost = (intensity >= 4 || isBoss) && (inBar === 3 || inBar === 11) ? 1 : 0;
      const bf = degreeToFreq(root, scale, chordDeg, 2 + octaveBoost);
      const durMult = inBar % 4 === 0 ? 2.0 : 1.35;
      this._playBass(
        this.sidechainBus,
        bf,
        time,
        stepDur * durMult,
        isBoss ? 0.34 : 0.30,
        this.params.bassStyle || 'reese',
        stepDur
      );
    }

    // SIDECHAINED PADS (Layer 3+, or always on Boss / Drop accent)
    if (inBar === 0 && (intensity >= 3 || isBoss || isDropAccent) && this.isLayerActive('pads')) {
      this._playPadChord(
        this.sidechainBus,
        root,
        scale,
        chordDeg,
        time,
        stepDur * 15.6,
        isBoss ? 0.21 : 0.17,
        isBoss ? 1900 : 1600
      );
    }

    // GRITTY LEAD (Always on in combat/boss)
    const lDeg = pat.lead[step];
    if (lDeg !== null && lDeg !== undefined && this.isLayerActive('lead')) {
      const lf = degreeToFreq(root, scale, lDeg, 4);
      this._playLeadVoice(
        this.dryBus,
        lf,
        time,
        stepDur * 1.65,
        isBoss ? 0.21 : 0.19,
        this.params.leadWaveform || 'sawtooth',
        isBoss ? 3800 : 3200
      );
    }

    // ARPEGGIO (Layer 2+ or Boss)
    if ((intensity >= 2 || isBoss) && this.isLayerActive('arp')) {
      const arpSeq = ARP_PATTERNS[this.params.arpPattern] || ARP_PATTERNS.gothic;
      const rate = this.params.arpRate || '1/16';
      if (rate === '1/8') {
        if (step % 2 === 0) {
          const deg = chordDeg + arpSeq[(step / 2) % arpSeq.length];
          const af = degreeToFreq(root, scale, deg, 4);
          this._playLeadVoice(this.dryBus, af, time, stepDur * 1.4, 0.10, 'pulse12', 2900);
        }
      } else if (rate === '1/16t') {
        // Rapid 3-note triplet burst every 2 sixteenth steps
        if (step % 2 === 0) {
          const subDur = (stepDur * 2) / 3;
          for (let k = 0; k < 3; k++) {
            const deg = chordDeg + arpSeq[(step + k) % arpSeq.length];
            const af = degreeToFreq(root, scale, deg, 4);
            this._playLeadVoice(this.dryBus, af, time + k * subDur, subDur * 0.78, 0.085, 'pulse12', 3000);
          }
        }
      } else {
        const deg = chordDeg + arpSeq[step % arpSeq.length];
        const af = degreeToFreq(root, scale, deg, 4);
        this._playLeadVoice(this.dryBus, af, time, stepDur * 0.72, 0.095, 'pulse12', 2800);
      }
    }
  }

  _triggerSidechain(time, releaseSec) {
    if (!this.sidechainBus) return;
    const amt = clamp(Number(this.params.sidechainAmount) || 0, 0, 1);
    if (amt <= 0.01) return;
    const duckTo = Math.max(0.06, 1.0 - amt * 0.88);
    const g = this.sidechainBus.gain;
    g.cancelScheduledValues(time);
    g.setValueAtTime(1.0, time);
    g.linearRampToValueAtTime(duckTo, time + 0.008);
    g.exponentialRampToValueAtTime(1.0, time + Math.max(0.07, releaseSec));
  }

  // ==========================================================================
  // STINGERS
  // ==========================================================================

  playWaveClearStinger(isMilestone = false, atTime = null) {
    if (atTime === null) {
      if (!this.unlocked || this.muted || this.tabHidden || this.volume <= 0.0001) return;
      if (!this._ensureContext()) return;
    }
    const ctx = this.ctx;
    if (!ctx || !this.stingerGain) return;
    const t0 = atTime !== null ? atTime : ctx.currentTime + 0.02;
    const root = this.params.rootKey || 'D';
    const scale = this.params.scale || 'harmonicMinor';

    const duckDur = isMilestone ? 1.2 : 0.8;
    if (atTime === null) this._stingerDuckUntil = t0 + duckDur;
    if (this.lowHpGain) {
      const base = this._effectiveDuckGain();
      this.lowHpGain.gain.cancelScheduledValues(t0);
      this.lowHpGain.gain.setValueAtTime(base, t0);
      this.lowHpGain.gain.linearRampToValueAtTime(base * 0.35, t0 + 0.05);
      this.lowHpGain.gain.setValueAtTime(base * 0.35, t0 + duckDur - 0.25);
      this.lowHpGain.gain.linearRampToValueAtTime(base, t0 + duckDur);
    }

    const seq = isMilestone
      ? [[0, 0.0, 0.12], [2, 0.10, 0.12], [4, 0.20, 0.14], [6, 0.32, 0.14], [7, 0.44, 0.65]]
      : [[0, 0.0, 0.12], [4, 0.10, 0.13], [7, 0.22, 0.45]];

    for (const [deg, off, dur] of seq) {
      this._playLeadVoice(this.stingerGain, degreeToFreq(root, scale, deg, 4), t0 + off, dur, 0.22, 'sawtooth', 3600);
    }
    this._playPadChord(this.stingerGain, root, scale, 0, t0 + (isMilestone ? 0.42 : 0.20), isMilestone ? 0.78 : 0.50, 0.20, 2200);
  }

  playGameOverStinger(atTime = null) {
    if (atTime === null) {
      this.desiredTrack = 'gameover';
      if (!this.unlocked || this.muted || this.tabHidden || this.volume <= 0.0001) {
        this._stopScheduler();
        return;
      }
      if (!this._ensureContext()) return;
      this._switchTrack('gameover');
    }
    const ctx = this.ctx;
    if (!ctx || !this.stingerGain) return;
    const t0 = atTime !== null ? atTime : ctx.currentTime + 0.04;
    const root = this.params.rootKey || 'D';
    const scale = this.params.scale || 'harmonicMinor';

    // Dark descending synth power-down + solemn minor cadence
    const seq = [[4, 0.0, 0.38], [3, 0.36, 0.38], [2, 0.72, 0.42], [1, 1.12, 0.44], [0, 1.56, 1.65]];
    for (const [deg, off, dur] of seq) {
      this._playLeadVoice(this.stingerGain, degreeToFreq(root, scale, deg, 4), t0 + off, dur, 0.20, 'pulse25', 1650);
    }
    this._playBass(this.stingerGain, degreeToFreq(root, scale, 0, 2), t0, 1.5, 0.26, 'reese', 0.1);
    this._playBass(this.stingerGain, degreeToFreq(root, scale, 0, 1), t0 + 1.56, 2.0, 0.30, 'reese', 0.1);
    this._playPadChord(this.stingerGain, root, scale, 0, t0 + 1.54, 2.2, 0.22, 900);
  }

  // ==========================================================================
  // SYNTHESIS VOICES
  // ==========================================================================

  _playKick(dest, time, amp = 0.34, startHz = 155) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, time);
    osc.frequency.exponentialRampToValueAtTime(44, time + 0.075);

    const g = ctx.createGain();
    g.gain.setValueAtTime(amp, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.14);

    osc.connect(g).connect(dest);
    osc.start(time);
    osc.stop(time + 0.15);

    // Punchy click transient
    const click = ctx.createOscillator();
    click.type = 'triangle';
    click.frequency.setValueAtTime(900, time);
    click.frequency.exponentialRampToValueAtTime(160, time + 0.015);
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(amp * 0.42, time);
    cg.gain.exponentialRampToValueAtTime(0.0001, time + 0.018);
    click.connect(cg).connect(dest);
    click.start(time);
    click.stop(time + 0.022);
  }

  _playSnareClap(dest, time, amp = 0.24, cutoff = 2100) {
    const ctx = this.ctx;
    // Layered clap + snare noise
    for (const off of [0, 0.011]) {
      const src = ctx.createBufferSource();
      src.buffer = this.snareNoiseBuf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(cutoff, time + off);
      filt.Q.value = 0.9;
      const g = ctx.createGain();
      g.gain.setValueAtTime(amp * (off === 0 ? 0.85 : 0.65), time + off);
      g.gain.exponentialRampToValueAtTime(0.0001, time + off + 0.12);
      src.connect(filt).connect(g).connect(dest);
      src.start(time + off);
      src.stop(time + off + 0.13);
    }
    // Snappy drum body
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, time);
    osc.frequency.exponentialRampToValueAtTime(115, time + 0.045);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(amp * 0.55, time);
    bg.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
    osc.connect(bg).connect(dest);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  _playHat(dest, time, amp = 0.06, open = false) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.hatNoiseBuf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.setValueAtTime(7200, time);
    const dur = open ? 0.11 : 0.032;
    const g = ctx.createGain();
    g.gain.setValueAtTime(amp, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(filt).connect(g).connect(dest);
    src.start(time);
    src.stop(time + dur + 0.01);
  }

  _playBass(dest, freq, time, dur, amp, style = 'reese', stepDur = 0.1) {
    if (!freq || freq <= 0) return;
    const ctx = this.ctx;

    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(amp, time + 0.006);
    g.gain.setValueAtTime(amp * 0.85, time + Math.max(0.015, dur * 0.72));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.02);

    filt.connect(g).connect(dest);

    if (style === 'wobble') {
      filt.Q.value = 5.2;
      filt.frequency.setValueAtTime(280, time);
      // Wobble LFO synced to tempo
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(1 / Math.max(0.06, stepDur * 2), time);
      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(620, time);
      lfo.connect(lfoGain).connect(filt.frequency);
      lfo.start(time);
      lfo.stop(time + dur + 0.03);

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, time);
      osc.connect(filt);
      osc.start(time);
      osc.stop(time + dur + 0.03);
    } else if (style === 'pluck') {
      filt.Q.value = 2.6;
      filt.frequency.setValueAtTime(2100, time);
      filt.frequency.exponentialRampToValueAtTime(190, time + Math.min(0.11, dur * 0.8));

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, time);
      osc.connect(filt);
      osc.start(time);
      osc.stop(time + dur + 0.03);
    } else {
      // Reese: detuned dual sawtooth + clean sub triangle
      filt.Q.value = 1.6;
      filt.frequency.setValueAtTime(640, time);
      for (const dt of [-11, 11]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, time);
        osc.detune.setValueAtTime(dt, time);
        const og = ctx.createGain();
        og.gain.value = 0.45;
        osc.connect(og).connect(filt);
        osc.start(time);
        osc.stop(time + dur + 0.03);
      }
      const sub = ctx.createOscillator();
      sub.type = 'triangle';
      sub.frequency.setValueAtTime(freq, time);
      const sg = ctx.createGain();
      sg.gain.value = 0.45;
      sub.connect(sg).connect(g);
      sub.start(time);
      sub.stop(time + dur + 0.03);
    }
  }

  _playLeadVoice(dest, freq, time, dur, amp, waveform = 'sawtooth', cutoff = 3200) {
    if (!freq || freq <= 0) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    if (waveform === 'pulse25' || waveform === 'pulse12') {
      osc.setPeriodicWave(this.waves[waveform]);
    } else {
      osc.type = waveform === 'square' ? 'square' : 'sawtooth';
    }
    osc.frequency.setValueAtTime(freq, time);

    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(cutoff, time);
    filt.Q.value = 1.1;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(amp, time + 0.005);
    g.gain.setValueAtTime(amp * 0.78, time + Math.max(0.01, dur * 0.65));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.02);

    osc.connect(filt).connect(g).connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.03);
  }

  _playPadChord(dest, root, scale, chordDeg, time, dur, amp = 0.17, cutoff = 1500) {
    const ctx = this.ctx;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(cutoff, time);
    filt.Q.value = 0.8;

    const g = ctx.createGain();
    const atk = Math.min(0.16, dur * 0.2);
    const rel = Math.min(0.28, dur * 0.3);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(amp, time + atk);
    g.gain.setValueAtTime(amp * 0.82, time + Math.max(atk, dur - rel));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.04);

    filt.connect(g).connect(dest);

    const degrees = [chordDeg, chordDeg + 2, chordDeg + 4];
    const per = 1 / (degrees.length * 1.4);
    const mix = ctx.createGain();
    mix.gain.value = per;
    mix.connect(filt);

    for (let i = 0; i < degrees.length; i++) {
      const f = degreeToFreq(root, scale, degrees[i], 3);
      if (!f) continue;
      for (const dt of (i === 0 ? [-7, 7] : [i === 1 ? 5 : -5])) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, time);
        osc.detune.setValueAtTime(dt, time);
        osc.connect(mix);
        osc.start(time);
        osc.stop(time + dur + 0.05);
      }
    }
  }

  _playRiserSweep(dest, time, dur, amp = 0.22) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.riserNoiseBuf;
    src.loop = true;

    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = 2.4;
    filt.frequency.setValueAtTime(320, time);
    filt.frequency.exponentialRampToValueAtTime(5200, time + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(amp, time + Math.max(0.05, dur - 0.04));
    g.gain.linearRampToValueAtTime(0.0001, time + dur + 0.02);

    src.connect(filt).connect(g).connect(dest);
    src.start(time);
    src.stop(time + dur + 0.03);
  }

  _playDropImpact(dest, time) {
    const ctx = this.ctx;
    // Sub boom + bright crash noise
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, time);
    sub.frequency.exponentialRampToValueAtTime(34, time + 0.35);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.42, time);
    sg.gain.exponentialRampToValueAtTime(0.0001, time + 0.42);
    sub.connect(sg).connect(dest);
    sub.start(time);
    sub.stop(time + 0.45);

    const src = ctx.createBufferSource();
    src.buffer = this.snareNoiseBuf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.setValueAtTime(3400, time);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.18, time);
    ng.gain.exponentialRampToValueAtTime(0.0001, time + 0.26);
    src.connect(filt).connect(ng).connect(dest);
    src.start(time);
    src.stop(time + 0.28);
  }

  _playHeartbeat(dest, time, amp = 0.20) {
    const ctx = this.ctx;
    // Subtle lub-dub double thump
    for (const [off, level, hz] of [[0, amp, 72], [0.16, amp * 0.68, 60]]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, time + off);
      osc.frequency.exponentialRampToValueAtTime(34, time + off + 0.11);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time + off);
      g.gain.linearRampToValueAtTime(level, time + off + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, time + off + 0.15);
      osc.connect(g).connect(dest);
      osc.start(time + off);
      osc.stop(time + off + 0.17);
    }
  }

  // ==========================================================================
  // OFFLINE TIMELINE RENDERER (for deterministic preview MP3 capture)
  // ==========================================================================

  renderOfflineTimeline(offlineCtx, segments, volume = 0.85) {
    this.volume = clamp(volume, 0, 1);
    this.muted = false;
    this.paused = false;
    this.tabHidden = false;
    this.hpFraction = 1.0;
    this._initGraph(offlineCtx);
    this.musicGain.gain.setValueAtTime(this._effectiveMasterGain(), 0);
    this.lowHpGain.gain.setValueAtTime(1.0, 0);
    this.lowHpFilter.frequency.setValueAtTime(this.params.filterCutoff, 0);

    for (const seg of segments) {
      if (seg.stinger === 'waveClear') {
        this.playWaveClearStinger(false, seg.start);
        continue;
      }
      if (seg.stinger === 'bossClear') {
        this.playWaveClearStinger(true, seg.start);
        continue;
      }
      if (seg.stinger === 'gameOver') {
        this.playGameOverStinger(seg.start);
        continue;
      }

      if (seg.params) this.setParams(seg.params);
      if (typeof seg.bossMajor === 'boolean') this.bossMajor = seg.bossMajor;
      if (seg.dropImpact) this._playDropImpact(this.dryBus, seg.start);
      if (seg.riser) {
        this._buildTotalSteps = Math.max(8, Math.round((seg.end - seg.start) / (60 / this._currentBpm(seg.track) / 4)));
        this._buildStepsRemaining = this._buildTotalSteps;
        this._playRiserSweep(this.dryBus, seg.start, seg.end - seg.start, 0.25);
      } else {
        this._buildStepsRemaining = 0;
      }

      // Low-HP muffle automation curve for previewing low health
      if (seg.hpKeyframes) {
        for (const [t, hp] of seg.hpKeyframes) {
          const c = computeLowHealthAudioCurve(hp, this.params.lowHpThreshold, this.params.lowHpMinCutoff, this.params.lowHpMinGain);
          const cutoff = Math.min(this.params.filterCutoff, c.cutoff);
          this.lowHpFilter.frequency.linearRampToValueAtTime(cutoff, t);
          this.lowHpGain.gain.linearRampToValueAtTime(c.gain, t);
        }
        // Schedule faint heartbeat during critical HP window
        if (seg.heartbeatWindow) {
          let ht = seg.heartbeatWindow[0];
          while (ht < seg.heartbeatWindow[1]) {
            this._playHeartbeat(this.heartbeatGain, ht, 0.19);
            ht += 0.72;
          }
        }
      }

      const bpm = this._currentBpm(seg.track);
      const stepDur = 60 / bpm / 4;
      let t = seg.start;
      let step = seg.startStep || 0;
      while (t < seg.end - 0.004) {
        if (typeof seg.intensityAt === 'function') {
          this.params.intensity = seg.intensityAt(t);
        } else if (typeof seg.intensity === 'number') {
          this.params.intensity = seg.intensity;
        }
        const swingOffset = (step % 2 === 1) ? stepDur * clamp(this.params.swing || 0, 0, 0.45) : 0;
        this._scheduleStep(seg.track, step % 128, t + swingOffset, stepDur);
        t += stepDur;
        step++;
      }
    }
  }
}
