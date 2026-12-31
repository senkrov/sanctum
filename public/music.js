/* ============================================================================
 * SANCTUM — Procedural Soundpack Web Audio Engine
 * Zero-dependency vanilla ES module. Supports multiple selectable soundpacks
 * with seamless state blending, tight bus EQ, synced lead echo, sidechain
 * pumping, and engine-wide low-health audio muffling.
 * ============================================================================ */

import bloodRave from './soundpacks/blood-rave.js';
import darksynth from './soundpacks/darksynth.js';
import chipMetal from './soundpacks/chip-metal.js';

export const SOUNDPACKS = Object.freeze([bloodRave, darksynth, chipMetal]);
export const SOUNDPACK_MAP = Object.freeze(
  Object.fromEntries(SOUNDPACKS.map((p) => [p.id, p]))
);
export const DEFAULT_SOUNDPACK_ID = 'chip-metal';

const ROOT_NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const SCALES = {
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10]
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function rootIndex(rootKey) {
  const idx = ROOT_NOTES.indexOf(rootKey);
  return idx >= 0 ? idx : 2;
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
  const harmonics = 26;
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  for (let k = 1; k <= harmonics; k++) {
    imag[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

function createChoirOrganWave(ctx) {
  const real = new Float32Array(13);
  const imag = new Float32Array([
    0, 1.0, 0.52, 0.34, 0.24, 0.12, 0.15, 0.04, 0.09, 0.02, 0.04, 0.01, 0.02
  ]);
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
  const drive = 1 + amt * 3.2;
  const steps = Math.max(8, Math.round(72 - amt * 54));
  const crushMix = amt * 0.45;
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
 * Shared low-HP muffle curve (applies to ALL soundpacks AND SFX bus in game.js).
 * Starts at 30% HP and progressively muffles toward 0% HP.
 */
export function computeLowHealthAudioCurve(hpFraction, threshold = 0.30, minCutoff = 720, minGain = 0.55) {
  const hp = clamp(Number.isFinite(hpFraction) ? hpFraction : 1, 0, 1);
  if (hp >= threshold) {
    return { factor: 0, cutoff: 20000, gain: 1.0, heartbeat: 0 };
  }
  const t = clamp((threshold - hp) / Math.max(0.01, threshold), 0, 1);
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

    this.pack = SOUNDPACK_MAP[options.soundpack] || SOUNDPACK_MAP[DEFAULT_SOUNDPACK_ID];
    this.soundpackId = this.pack.id;

    // Audio buses (strictly separate from SFX)
    this.musicGain = null;
    this.lowHpFilter = null;
    this.lowHpGain = null;
    this.packFadeGain = null;
    this.gritShaper = null;
    this.sidechainBus = null;
    this.drumBus = null;
    this.bassBus = null;
    this.padBus = null;
    this.leadBus = null;
    this.leadDelay = null;
    this.leadDelayWet = null;
    this.stingerGain = null;
    this.heartbeatGain = null;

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
    this.intensity = 1; // 1..4
    this.bossMajor = false;
    this.desiredTrack = 'title';
    this.activeTrack = null;

    this._buildStepsRemaining = 0;
    this._buildTotalSteps = 16;
    this._dropAccentSteps = 0;

    this._timerId = null;
    this._stepIndex = 0;
    this._nextNoteTime = 0;
    this._nextHeartbeatTime = 0;
    this._stingerDuckUntil = 0;
    this._packSwapTimer = null;
    this._autoUnlockBound = false;
  }

  _initGraph(ctx) {
    if (this.ctx === ctx && this.musicGain) return true;
    if (!ctx) return false;
    this.ctx = ctx;

    // Sub-buses with clean EQ separation (prevents mud & harshness)
    this.drumBus = ctx.createGain();
    this.drumBus.gain.value = 1.0;

    this.bassBus = ctx.createGain();
    this.bassBus.gain.value = 1.0;
    const bassHpf = ctx.createBiquadFilter();
    bassHpf.type = 'highpass';
    bassHpf.frequency.value = 34;
    const bassLpf = ctx.createBiquadFilter();
    bassLpf.type = 'lowpass';
    bassLpf.frequency.value = 2300;

    this.padBus = ctx.createGain();
    this.padBus.gain.value = 1.0;
    const padHpf = ctx.createBiquadFilter();
    padHpf.type = 'highpass';
    padHpf.frequency.value = 230; // keep pads out of the kick/bass sub zone!

    this.leadBus = ctx.createGain();
    this.leadBus.gain.value = 1.0;
    const leadHpf = ctx.createBiquadFilter();
    leadHpf.type = 'highpass';
    leadHpf.frequency.value = 250;
    const leadLpf = ctx.createBiquadFilter();
    leadLpf.type = 'lowpass';
    leadLpf.frequency.value = 6400; // tame digital harshness

    // Subtle tempo-synced lead echo (high-passed + low-passed so it stays airy, never muddy)
    this.leadDelay = ctx.createDelay(1.0);
    this.leadDelay.delayTime.value = 0.28;
    const delayFb = ctx.createGain();
    delayFb.gain.value = 0.26;
    const delayFilt = ctx.createBiquadFilter();
    delayFilt.type = 'bandpass';
    delayFilt.frequency.value = 1600;
    delayFilt.Q.value = 0.6;
    this.leadDelayWet = ctx.createGain();
    this.leadDelayWet.gain.value = this.pack.synth.leadDelayWet || 0.16;

    this.sidechainBus = ctx.createGain();
    this.sidechainBus.gain.value = 1.0;

    this.gritShaper = ctx.createWaveShaper();
    this.gritShaper.curve = createGritCurve(this.pack.synth.grit);
    this.gritShaper.oversample = 'none';

    this.packFadeGain = ctx.createGain();
    this.packFadeGain.gain.value = 1.0;

    this.lowHpFilter = ctx.createBiquadFilter();
    this.lowHpFilter.type = 'lowpass';
    this.lowHpFilter.frequency.value = this._effectiveFilterCutoff();
    this.lowHpFilter.Q.value = 0.72;

    this.lowHpGain = ctx.createGain();
    this.lowHpGain.gain.value = this._effectiveDuckGain();

    this.stingerGain = ctx.createGain();
    this.stingerGain.gain.value = 1.0;

    this.heartbeatGain = ctx.createGain();
    this.heartbeatGain.gain.value = 1.0;

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = this._effectiveMasterGain();

    const comp = typeof ctx.createDynamicsCompressor === 'function' ? ctx.createDynamicsCompressor() : null;
    if (comp) {
      comp.threshold.value = -9;
      comp.knee.value = 8;
      comp.ratio.value = 5;
      comp.attack.value = 0.004;
      comp.release.value = 0.11;
    }

    // Wire EQ sub-buses
    this.bassBus.connect(bassHpf).connect(bassLpf).connect(this.sidechainBus);
    this.padBus.connect(padHpf).connect(this.sidechainBus);
    this.sidechainBus.connect(this.gritShaper);

    this.leadBus.connect(leadHpf).connect(leadLpf);
    leadLpf.connect(this.gritShaper);
    leadLpf.connect(this.leadDelay);
    this.leadDelay.connect(delayFilt).connect(delayFb).connect(this.leadDelay);
    delayFilt.connect(this.leadDelayWet).connect(this.packFadeGain);

    this.drumBus.connect(this.packFadeGain);
    this.gritShaper.connect(this.packFadeGain);

    this.packFadeGain.connect(this.lowHpFilter).connect(this.lowHpGain).connect(this.musicGain);
    this.stingerGain.connect(this.musicGain);
    this.stingerGain.connect(this.leadDelay);
    this.heartbeatGain.connect(this.musicGain);

    if (comp) {
      this.musicGain.connect(comp).connect(ctx.destination);
    } else {
      this.musicGain.connect(ctx.destination);
    }

    this.waves = {
      pulse25: createPulseWave(ctx, 0.25),
      pulse12: createPulseWave(ctx, 0.125),
      organ: createChoirOrganWave(ctx)
    };
    this.snareNoiseBuf = createNoiseBuffer(ctx, 0.32, 3);
    this.hatNoiseBuf = createNoiseBuffer(ctx, 0.16, 1);
    this.riserNoiseBuf = createNoiseBuffer(ctx, 2.6, 2);

    this._syncPackNodes();
    return true;
  }

  _syncPackNodes() {
    if (!this.ctx) return;
    const s = this.pack.synth;
    if (this.gritShaper) this.gritShaper.curve = createGritCurve(s.grit);
    if (this.leadDelayWet) this.leadDelayWet.gain.setTargetAtTime(s.leadDelayWet ?? 0.16, this.ctx.currentTime, 0.05);
    this._syncDelayTime();
  }

  _syncDelayTime() {
    if (!this.ctx || !this.leadDelay) return;
    const bpm = this._currentBpm(this.activeTrack || 'combat');
    const stepDur = 60 / bpm / 4;
    const delaySec = clamp(stepDur * (this.pack.synth.leadDelaySteps || 3), 0.08, 0.6);
    this.leadDelay.delayTime.setTargetAtTime(delaySec, this.ctx.currentTime, 0.06);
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
    const trim = Number(this.pack.gainTrim) || 1.0;
    return 0.48 * trim * this.volume;
  }

  _effectiveDuckGain() {
    if (this.tabHidden) return 0;
    const hpCurve = computeLowHealthAudioCurve(this.hpFraction);
    const pauseMult = this.paused ? 0.36 : 1.0;
    return hpCurve.gain * pauseMult;
  }

  _effectiveFilterCutoff() {
    const hpCurve = computeLowHealthAudioCurve(this.hpFraction);
    const baseCutoff = clamp(Number(this.pack.synth.filterCutoff) || 15000, 400, 20000);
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
  // SOUNDPACK SELECTION WITH SEAMLESS CROSSFADE
  // ==========================================================================

  setSoundpack(packId) {
    const nextPack = SOUNDPACK_MAP[packId] || SOUNDPACK_MAP[DEFAULT_SOUNDPACK_ID];
    if (nextPack.id === this.pack.id) return;

    if (this._packSwapTimer !== null) {
      clearTimeout(this._packSwapTimer);
      this._packSwapTimer = null;
    }

    // If not playing yet, swap immediately
    if (!this.ctx || !this.packFadeGain || !this.unlocked || !this.activeTrack || this.activeTrack === 'gameover') {
      this.pack = nextPack;
      this.soundpackId = nextPack.id;
      this._syncPackNodes();
      this._applyGains(0.06);
      return;
    }

    // Smooth crossfade mid-screen to the exact same state in the new pack!
    const now = this.ctx.currentTime;
    this.packFadeGain.gain.cancelScheduledValues(now);
    this.packFadeGain.gain.setValueAtTime(this.packFadeGain.gain.value, now);
    this.packFadeGain.gain.linearRampToValueAtTime(0.001, now + 0.14);

    this._packSwapTimer = setTimeout(() => {
      this._packSwapTimer = null;
      this.pack = nextPack;
      this.soundpackId = nextPack.id;
      this._syncPackNodes();
      this._stepIndex = 0;
      if (this.ctx) {
        const t = this.ctx.currentTime;
        this._nextNoteTime = t + 0.04;
        this._applyGains(0.12);
        this.packFadeGain.gain.cancelScheduledValues(t);
        this.packFadeGain.gain.setValueAtTime(0.001, t);
        this.packFadeGain.gain.linearRampToValueAtTime(1.0, t + 0.22);
      }
      this._syncSchedulerState();
    }, 145);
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

  setPlayerHealth(hpFraction) {
    const next = clamp(Number.isFinite(hpFraction) ? hpFraction : 1, 0, 1);
    if (Math.abs(this.hpFraction - next) < 0.002) return;
    this.hpFraction = next;
    this._applyGains(0.14);
  }

  getLowHealthState() {
    return computeLowHealthAudioCurve(this.hpFraction);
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

    if (waveIdx >= 9) this.intensity = 4;
    else if (waveIdx >= 5) this.intensity = 3;
    else if (waveIdx >= 2) this.intensity = 2;
    else this.intensity = 1;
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
    this._syncDelayTime();

    if (trackName === 'gameover' || trackName === 'none') {
      this._stopScheduler();
      return;
    }

    if (trackName === 'entering') {
      const ent = this.pack.tracks.entering;
      this._stepIndex = 0;
      this._buildTotalSteps = 16;
      this._buildStepsRemaining = 16;
      this._playRiserSweep(this.drumBus, now + 0.02, 1.65, 0.24, ent.riserStartHz, ent.riserEndHz);
    } else if ((prevTrack === 'entering' || prevTrack === 'combat') && (trackName === 'combat' || trackName === 'boss')) {
      this._stepIndex = 0;
      this._buildStepsRemaining = 0;
      this._dropAccentSteps = 16;
      this._playDropImpact(this.drumBus, now + 0.02);
    } else {
      this._stepIndex = 0;
      this._buildStepsRemaining = 0;
    }

    this._nextNoteTime = now + 0.04;
    this._syncSchedulerState();
  }

  _currentBpm(trackName = this.activeTrack) {
    const tr = this.pack.tracks[trackName] || this.pack.tracks.combat;
    return clamp(Number(tr.bpm) || 150, 70, 200);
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

    const tr = this.pack.tracks[this.activeTrack] || this.pack.tracks.combat;
    const totalSteps = (tr.bars || 16) * 16;

    while (this._nextNoteTime < now + lookahead) {
      const bpm = this._currentBpm(this.activeTrack);
      const stepDur = 60 / bpm / 4;
      const swingOffset = (this._stepIndex % 2 === 1) ? stepDur * clamp(this.pack.synth.swing || 0, 0, 0.4) : 0;
      this._scheduleStep(this.activeTrack, this._stepIndex % totalSteps, this._nextNoteTime + swingOffset, stepDur);
      this._nextNoteTime += stepDur;
      this._stepIndex = (this._stepIndex + 1) % totalSteps;
    }

    // Critical-HP heartbeat thump (applies across all soundpacks)
    if (!this.paused) {
      const hpState = this.getLowHealthState();
      if (hpState.heartbeat > 0.01) {
        if (this._nextHeartbeatTime < now - 0.3) this._nextHeartbeatTime = now + 0.05;
        while (this._nextHeartbeatTime < now + lookahead) {
          this._playHeartbeat(this.heartbeatGain, this._nextHeartbeatTime, 0.22 * hpState.heartbeat);
          this._nextHeartbeatTime += 0.90 - hpState.heartbeat * 0.28;
        }
      }
    }
  }

  // ==========================================================================
  // STEP SCHEDULER
  // ==========================================================================

  _scheduleStep(trackName, step, time, stepDur) {
    const synth = this.pack.synth;

    // 1. GATE ENTERING RISER
    if (trackName === 'entering') {
      const ent = this.pack.tracks.entering;
      const total = Math.max(8, this._buildTotalSteps);
      const progress = clamp(1 - this._buildStepsRemaining / total, 0, 1);
      if (this._buildStepsRemaining > 0) this._buildStepsRemaining--;
      const inBar = step % 16;

      const hitSnare =
        (progress < 0.45 && inBar % 4 === 0) ||
        (progress >= 0.45 && progress < 0.78 && inBar % 2 === 0) ||
        (progress >= 0.78);
      if (hitSnare) {
        this._playSnare(this.drumBus, time, 0.14 + progress * 0.15, synth.snareStyle);
      }
      if (inBar % 4 === 0 && progress < 0.75) {
        this._playKick(this.drumBus, time, 0.28, 150);
        this._triggerSidechain(time, stepDur * 2.2);
      }
      const arpDeg = ent.arpPattern[step % ent.arpPattern.length] + (progress > 0.5 ? 7 : 0);
      const af = degreeToFreq(ent.rootKey, ent.scale, arpDeg, 4);
      this._playLeadVoice(this.leadBus, af, time, stepDur * 0.75, 0.13 + progress * 0.08, 'pulse12', 2000 + progress * 3200);
      if (inBar % 8 === 0) {
        const cd = ent.chordDegs[progress < 0.5 ? 0 : 1];
        this._playPadChord(this.padBus, ent.rootKey, ent.scale, cd, time, stepDur * 7.8, 0.18, 1200 + progress * 2000, synth.padStyle);
      }
      return;
    }

    // 2. TITLE THEME
    if (trackName === 'title') {
      const tr = this.pack.tracks.title;
      const inBar = step % 16;
      const bar = Math.floor(step / 16) % tr.bars;
      const chordDeg = tr.chords[bar];

      if (inBar === 0) {
        this._playPadChord(this.padBus, tr.rootKey, tr.scale, chordDeg, time, stepDur * 15.5, 0.19, 1150, synth.padStyle);
        if (tr.bellBars && tr.bellBars.includes(bar)) {
          this._playBell(this.leadBus, degreeToFreq(tr.rootKey, tr.scale, chordDeg, 4), time, 1.8, 0.10);
        }
      }
      if (tr.bassRhythm.includes(inBar)) {
        const bf = degreeToFreq(tr.rootKey, tr.scale, chordDeg, 2);
        this._playBass(this.bassBus, bf, time, stepDur * (tr.bassRhythm.length > 4 ? 1.5 : 3.4), 0.25, tr.bassStyle, stepDur);
      }
      const lDeg = tr.lead[step];
      if (lDeg !== null && lDeg !== undefined) {
        const lf = degreeToFreq(tr.rootKey, tr.scale, lDeg, 4);
        this._playLeadVoice(this.leadBus, lf, time, stepDur * 2.6, 0.16, tr.leadWave, 2200, synth.leadVibratoHz, synth.leadVibratoCents);
      }
      if (inBar % 4 === 2 && tr.arp) {
        const af = degreeToFreq(tr.rootKey, tr.scale, chordDeg + tr.arp[(step / 4) % tr.arp.length], 4);
        this._playLeadVoice(this.leadBus, af, time, stepDur * 0.72, 0.065, tr.arpWave || 'pulse12', 1700);
      }
      if (bar >= (tr.kickBarsFrom ?? 4) && tr.kickSteps.includes(inBar)) {
        this._playKick(this.drumBus, time, 0.21, 120);
        this._triggerSidechain(time, stepDur * 2.6);
      }
      if (bar >= (tr.kickBarsFrom ?? 4) && tr.hatSteps.includes(inBar)) {
        this._playHat(this.drumBus, time, 0.045, false);
      }
      return;
    }

    // 3. COMBAT & BOSS (16-bar A/B phrases with phrase-boundary fills & risers)
    const tr = this.pack.tracks[trackName] || this.pack.tracks.combat;
    const isBoss = trackName === 'boss';
    const inBar = step % 16;
    const bar = Math.floor(step / 16) % tr.bars;
    const chordDeg = tr.chords[bar];
    const intensity = clamp(Math.round(this.intensity || 1), 1, 4);
    const isFillBar = tr.fillBars && tr.fillBars.includes(bar);
    const isRiserBar = tr.riserBars && tr.riserBars.includes(bar);
    const isDropAccent = this._dropAccentSteps > 0;
    if (this._dropAccentSteps > 0) this._dropAccentSteps--;

    // Phrase-boundary riser on bar 8 / bar 16 (last 8 steps)
    if (isRiserBar && inBar === 8 && (intensity >= 3 || isBoss)) {
      this._playRiserSweep(this.drumBus, time, stepDur * 8, 0.14, 340, 4400);
    }

    // Phrase-boundary crash accent on bar 0 & bar 8 (Section A & Section B downbeats!)
    if ((bar === 0 || bar === 8) && inBar === 0) {
      this._playCrash(this.drumBus, time, isBoss ? 0.15 : 0.11);
    }

    // KICK + SIDECHAIN
    const kickHit =
      tr.kick.includes(inBar) ||
      (isBoss && this.bossMajor && inBar === 14) ||
      (intensity >= 4 && isFillBar && inBar === 14);
    if (kickHit) {
      this._playKick(this.drumBus, time, isBoss ? 0.37 : 0.33, isBoss ? 165 : 155);
      this._triggerSidechain(time, stepDur * 2.5);
    }

    // SNARE / CLAP (phrase-boundary turnaround fills on bar 8 & bar 16)
    const fillSnare = isFillBar && (inBar === 13 || inBar === 14 || inBar === 15) && (intensity >= 2 || isBoss);
    if (tr.snare.includes(inBar) || fillSnare) {
      const amp = fillSnare && !tr.snare.includes(inBar) ? 0.17 : (isBoss ? 0.27 : 0.24);
      this._playSnare(this.drumBus, time, amp, synth.snareStyle);
    } else if (intensity >= 2 && inBar === 15 && !isFillBar) {
      this._playSnare(this.drumBus, time, 0.09, synth.snareStyle);
    }

    // HATS
    const hatHit = tr.hat.includes(inBar) || ((intensity >= 2 || isBoss) && tr.hatBusy.includes(inBar));
    if (hatHit) {
      const isOpen = (intensity >= 2 || isBoss) && tr.openHat.includes(inBar);
      this._playHat(this.drumBus, time, isOpen ? 0.075 : 0.048, isOpen);
    }

    // BASS (through EQ'd bassBus -> sidechainBus)
    if (tr.bassRhythm.includes(inBar)) {
      const octUp = (intensity >= 3 || isBoss) && tr.bassOctaveSteps && tr.bassOctaveSteps.includes(inBar) ? 1 : 0;
      const bf = degreeToFreq(tr.rootKey, tr.scale, chordDeg, 2 + octUp);
      const durMult = tr.bassRhythm.length >= 14 ? 0.92 : (inBar % 4 === 0 ? 1.9 : 1.3);
      this._playBass(this.bassBus, bf, time, stepDur * durMult, isBoss ? 0.34 : 0.30, tr.bassStyle, stepDur);
    }

    // SIDECHAINED PADS (Layer 3+, Boss, or Drop accent)
    if (inBar === 0 && (intensity >= 3 || isBoss || isDropAccent)) {
      this._playPadChord(
        this.padBus,
        tr.rootKey,
        tr.scale,
        chordDeg,
        time,
        stepDur * 15.6,
        isBoss ? 0.21 : 0.17,
        isBoss ? 1900 : 1650,
        synth.padStyle
      );
    }

    // LEAD (+ Twin-Lead Harmony on Layer 4 or Major Boss!)
    const lDeg = tr.lead[step];
    if (lDeg !== null && lDeg !== undefined) {
      const lf = degreeToFreq(tr.rootKey, tr.scale, lDeg, 4);
      this._playLeadVoice(
        this.leadBus,
        lf,
        time,
        stepDur * 1.7,
        isBoss ? 0.20 : 0.18,
        tr.leadWave,
        isBoss ? 4000 : 3400,
        synth.leadVibratoHz,
        synth.leadVibratoCents
      );
      if ((intensity >= 4 || (isBoss && this.bossMajor)) && tr.harmonyOffset) {
        const hf = degreeToFreq(tr.rootKey, tr.scale, lDeg - tr.harmonyOffset, 4);
        this._playLeadVoice(this.leadBus, hf, time, stepDur * 1.6, 0.085, tr.leadWave, 2800);
      }
    }

    // ARPEGGIO (Layer 2+ or Boss)
    if (intensity >= 2 || isBoss) {
      const arpSeq = tr.arpPattern || [0, 2, 4, 7];
      const deg = chordDeg + arpSeq[step % arpSeq.length];
      const af = degreeToFreq(tr.rootKey, tr.scale, deg, 4);
      this._playLeadVoice(this.leadBus, af, time, stepDur * 0.72, 0.085, tr.arpWave || 'pulse12', 2900);
    }
  }

  _triggerSidechain(time, releaseSec) {
    if (!this.sidechainBus) return;
    const amt = clamp(Number(this.pack.synth.sidechainAmount) || 0, 0, 1);
    if (amt <= 0.01) return;
    const duckTo = Math.max(0.08, 1.0 - amt * 0.86);
    const g = this.sidechainBus.gain;
    g.cancelScheduledValues(time);
    g.setValueAtTime(1.0, time);
    g.linearRampToValueAtTime(duckTo, time + 0.008);
    g.exponentialRampToValueAtTime(1.0, time + Math.max(0.07, releaseSec));
  }

  // ==========================================================================
  // STINGERS (Pack-Specific Wave Clear & Emotional Game Over)
  // ==========================================================================

  playWaveClearStinger(isMilestone = false, atTime = null) {
    if (atTime === null) {
      if (!this.unlocked || this.muted || this.tabHidden || this.volume <= 0.0001) return;
      if (!this._ensureContext()) return;
    }
    const ctx = this.ctx;
    if (!ctx || !this.stingerGain) return;
    const t0 = atTime !== null ? atTime : ctx.currentTime + 0.02;
    const st = this.pack.stingers.waveClear;

    const duckDur = isMilestone ? 1.25 : 0.85;
    if (atTime === null) this._stingerDuckUntil = t0 + duckDur;
    if (this.lowHpGain) {
      const base = this._effectiveDuckGain();
      this.lowHpGain.gain.cancelScheduledValues(t0);
      this.lowHpGain.gain.setValueAtTime(base, t0);
      this.lowHpGain.gain.linearRampToValueAtTime(base * 0.34, t0 + 0.05);
      this.lowHpGain.gain.setValueAtTime(base * 0.34, t0 + duckDur - 0.25);
      this.lowHpGain.gain.linearRampToValueAtTime(base, t0 + duckDur);
    }

    const seq = isMilestone ? st.milestoneNotes : st.notes;
    const wave = this.pack.tracks.combat.leadWave || 'sawtooth';
    for (const [deg, oct, off, dur] of seq) {
      this._playLeadVoice(this.stingerGain, degreeToFreq(st.rootKey, st.scale, deg, oct), t0 + off, dur, 0.20, wave, 3600);
    }
    const last = seq[seq.length - 1];
    this._playPadChord(this.stingerGain, st.rootKey, st.scale, st.chordDeg, t0 + last[2], last[3] + 0.15, 0.19, 2200, this.pack.synth.padStyle);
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
    const st = this.pack.stingers.gameOver;
    const synth = this.pack.synth;

    for (const [deg, oct, off, dur] of st.notes) {
      const f = degreeToFreq(st.rootKey, st.scale, deg, oct);
      this._playLeadVoice(this.stingerGain, f, t0 + off, dur, 0.19, 'pulse25', 1750, synth.leadVibratoHz || 4.8, 8);
    }
    for (const [deg, oct, off, dur] of st.bassNotes) {
      const f = degreeToFreq(st.rootKey, st.scale, deg, oct);
      this._playBass(this.stingerGain, f, t0 + off, dur, 0.26, 'reese', 0.1);
    }
    const last = st.notes[st.notes.length - 1];
    this._playPadChord(this.stingerGain, st.rootKey, st.scale, st.padChord, t0 + last[2], last[3] + 0.35, 0.22, 1050, synth.padStyle);
    if (st.bell) {
      this._playBell(this.stingerGain, degreeToFreq(st.rootKey, st.scale, 0, 4), t0, 1.6, 0.13);
      this._playBell(this.stingerGain, degreeToFreq(st.rootKey, st.scale, 0, 3), t0 + last[2], 2.2, 0.16);
    }
  }

  // ==========================================================================
  // SYNTHESIS VOICES
  // ==========================================================================

  _playKick(dest, time, amp = 0.34, startHz = 155) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, time);
    osc.frequency.exponentialRampToValueAtTime(43, time + 0.072);

    const g = ctx.createGain();
    g.gain.setValueAtTime(amp, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.14);

    osc.connect(g).connect(dest);
    osc.start(time);
    osc.stop(time + 0.15);

    const click = ctx.createOscillator();
    click.type = 'triangle';
    click.frequency.setValueAtTime(1050, time);
    click.frequency.exponentialRampToValueAtTime(170, time + 0.014);
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(amp * 0.40, time);
    cg.gain.exponentialRampToValueAtTime(0.0001, time + 0.018);
    click.connect(cg).connect(dest);
    click.start(time);
    click.stop(time + 0.022);
  }

  _playSnare(dest, time, amp = 0.24, style = 'edm-clap') {
    const ctx = this.ctx;
    // 1. Punchy tone body
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const startHz = style === 'chip-snare' ? 240 : style === 'gated-80s' ? 185 : 210;
    const endHz = style === 'chip-snare' ? 130 : style === 'gated-80s' ? 92 : 108;
    osc.frequency.setValueAtTime(startHz, time);
    osc.frequency.exponentialRampToValueAtTime(endHz, time + 0.05);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(amp * 0.62, time);
    bg.gain.exponentialRampToValueAtTime(0.0001, time + 0.065);
    osc.connect(bg).connect(dest);
    osc.start(time);
    osc.stop(time + 0.072);

    // 2. Layered noise / clap / gated tail
    if (style === 'gated-80s') {
      // Classic 80s darksynth gated snare (flat loud tail that gates shut sharply at 165ms)
      const src = ctx.createBufferSource();
      src.buffer = this.snareNoiseBuf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(1550, time);
      filt.Q.value = 0.65;
      const g = ctx.createGain();
      g.gain.setValueAtTime(amp * 0.85, time);
      g.gain.setValueAtTime(amp * 0.55, time + 0.13);
      g.gain.exponentialRampToValueAtTime(0.0001, time + 0.175);
      src.connect(filt).connect(g).connect(dest);
      src.start(time);
      src.stop(time + 0.19);
    } else if (style === 'chip-snare') {
      const src = ctx.createBufferSource();
      src.buffer = this.snareNoiseBuf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'highpass';
      filt.frequency.setValueAtTime(1400, time);
      const g = ctx.createGain();
      g.gain.setValueAtTime(amp * 0.80, time);
      g.gain.exponentialRampToValueAtTime(0.0001, time + 0.095);
      src.connect(filt).connect(g).connect(dest);
      src.start(time);
      src.stop(time + 0.105);
    } else {
      // Layered EDM snare crack + multi-tap clap burst
      for (const [off, level, hz, dur] of [
        [0.0, 0.82, 2300, 0.115],
        [0.010, 0.52, 1750, 0.095],
        [0.021, 0.44, 2900, 0.085]
      ]) {
        const src = ctx.createBufferSource();
        src.buffer = this.snareNoiseBuf;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(hz, time + off);
        filt.Q.value = 0.95;
        const g = ctx.createGain();
        g.gain.setValueAtTime(amp * level, time + off);
        g.gain.exponentialRampToValueAtTime(0.0001, time + off + dur);
        src.connect(filt).connect(g).connect(dest);
        src.start(time + off);
        src.stop(time + off + dur + 0.01);
      }
    }
  }

  _playHat(dest, time, amp = 0.055, open = false) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.hatNoiseBuf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.setValueAtTime(7400, time);
    const dur = open ? 0.11 : 0.030;
    const g = ctx.createGain();
    g.gain.setValueAtTime(amp, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(filt).connect(g).connect(dest);
    src.start(time);
    src.stop(time + dur + 0.01);
  }

  _playCrash(dest, time, amp = 0.12) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.snareNoiseBuf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.setValueAtTime(4200, time);
    const g = ctx.createGain();
    g.gain.setValueAtTime(amp, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.30);
    src.connect(filt).connect(g).connect(dest);
    src.start(time);
    src.stop(time + 0.32);
  }

  _playBass(dest, freq, time, dur, amp, style = 'reese', stepDur = 0.1) {
    if (!freq || freq <= 0) return;
    const ctx = this.ctx;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(amp, time + 0.005);
    g.gain.setValueAtTime(amp * 0.85, time + Math.max(0.014, dur * 0.72));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.02);
    filt.connect(g).connect(dest);

    if (style === 'wobble') {
      filt.Q.value = 4.6;
      filt.frequency.setValueAtTime(290, time);
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(1 / Math.max(0.06, stepDur * 2), time);
      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(580, time);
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
      filt.Q.value = 2.4;
      filt.frequency.setValueAtTime(2200, time);
      filt.frequency.exponentialRampToValueAtTime(210, time + Math.min(0.095, dur * 0.85));

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, time);
      osc.connect(filt);
      osc.start(time);
      osc.stop(time + dur + 0.03);

      const sub = ctx.createOscillator();
      sub.type = 'triangle';
      sub.frequency.setValueAtTime(freq, time);
      const sg = ctx.createGain();
      sg.gain.value = 0.42;
      sub.connect(sg).connect(g);
      sub.start(time);
      sub.stop(time + dur + 0.03);
    } else if (style === 'power-chord') {
      // Palm-muted chugging 8-bit metal power-chord fifths!
      filt.Q.value = 1.8;
      filt.frequency.setValueAtTime(1750, time);
      filt.frequency.exponentialRampToValueAtTime(420, time + Math.min(0.09, dur * 0.8));

      for (const [ratio, level] of [[1.0, 0.58], [1.498, 0.42]]) {
        const osc = ctx.createOscillator();
        osc.setPeriodicWave(this.waves.pulse25);
        osc.frequency.setValueAtTime(freq * ratio, time);
        const og = ctx.createGain();
        og.gain.value = level;
        osc.connect(og).connect(filt);
        osc.start(time);
        osc.stop(time + dur + 0.03);
      }
    } else {
      // Reese: detuned dual saw + clean triangle sub
      filt.Q.value = 1.5;
      filt.frequency.setValueAtTime(660, time);
      for (const dt of [-10, 10]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, time);
        osc.detune.setValueAtTime(dt, time);
        const og = ctx.createGain();
        og.gain.value = 0.42;
        osc.connect(og).connect(filt);
        osc.start(time);
        osc.stop(time + dur + 0.03);
      }
      const sub = ctx.createOscillator();
      sub.type = 'triangle';
      sub.frequency.setValueAtTime(freq, time);
      const sg = ctx.createGain();
      sg.gain.value = 0.48;
      sub.connect(sg).connect(g);
      sub.start(time);
      sub.stop(time + dur + 0.03);
    }
  }

  _playLeadVoice(dest, freq, time, dur, amp, waveform = 'sawtooth', cutoff = 3400, vibHz = 0, vibCents = 0) {
    if (!freq || freq <= 0) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    if (waveform === 'pulse25' || waveform === 'pulse12') {
      osc.setPeriodicWave(this.waves[waveform]);
    } else {
      osc.type = waveform === 'square' ? 'square' : 'sawtooth';
    }
    osc.frequency.setValueAtTime(freq, time);

    if (vibHz > 0 && vibCents > 0 && dur > 0.14) {
      const vib = ctx.createOscillator();
      vib.type = 'sine';
      vib.frequency.setValueAtTime(vibHz, time);
      const vg = ctx.createGain();
      vg.gain.setValueAtTime(0, time);
      vg.gain.linearRampToValueAtTime(vibCents, time + Math.min(0.12, dur * 0.4));
      vib.connect(vg).connect(osc.detune);
      vib.start(time);
      vib.stop(time + dur + 0.03);
    }

    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(cutoff, time);
    filt.Q.value = 1.0;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(amp, time + 0.005);
    g.gain.setValueAtTime(amp * 0.78, time + Math.max(0.01, dur * 0.65));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.02);

    osc.connect(filt).connect(g).connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.03);
  }

  _playPadChord(dest, root, scale, chordDeg, time, dur, amp = 0.18, cutoff = 1600, padStyle = 'supersaw') {
    const ctx = this.ctx;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(cutoff, time);
    filt.Q.value = 0.7;

    const g = ctx.createGain();
    const atk = Math.min(0.16, dur * 0.2);
    const rel = Math.min(0.28, dur * 0.3);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(amp, time + atk);
    g.gain.setValueAtTime(amp * 0.84, time + Math.max(atk, dur - rel));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.04);
    filt.connect(g).connect(dest);

    const degrees = [chordDeg, chordDeg + 2, chordDeg + 4];
    const mix = ctx.createGain();
    mix.gain.value = 1 / (degrees.length * 1.45);
    mix.connect(filt);

    for (let i = 0; i < degrees.length; i++) {
      const f = degreeToFreq(root, scale, degrees[i], 3);
      if (!f) continue;
      for (const dt of (i === 0 ? [-7, 7] : [i === 1 ? 5 : -5])) {
        const osc = ctx.createOscillator();
        if (padStyle === 'choir-organ') osc.setPeriodicWave(this.waves.organ);
        else if (padStyle === 'pulse-pad') osc.setPeriodicWave(this.waves.pulse25);
        else osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, time);
        osc.detune.setValueAtTime(dt, time);
        osc.connect(mix);
        osc.start(time);
        osc.stop(time + dur + 0.05);
      }
    }
  }

  _playBell(dest, freq, time, dur, amp) {
    if (!freq) return;
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(amp, time + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    g.connect(dest);
    for (const [ratio, level] of [[1.0, 0.72], [2.756, 0.28]]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq * ratio, time);
      const vg = ctx.createGain();
      vg.gain.value = level;
      osc.connect(vg).connect(g);
      osc.start(time);
      osc.stop(time + dur + 0.03);
    }
  }

  _playRiserSweep(dest, time, dur, amp = 0.22, startHz = 320, endHz = 5200) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.riserNoiseBuf;
    src.loop = true;

    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = 2.3;
    filt.frequency.setValueAtTime(startHz, time);
    filt.frequency.exponentialRampToValueAtTime(endHz, time + dur);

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
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(112, time);
    sub.frequency.exponentialRampToValueAtTime(34, time + 0.34);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.42, time);
    sg.gain.exponentialRampToValueAtTime(0.0001, time + 0.40);
    sub.connect(sg).connect(dest);
    sub.start(time);
    sub.stop(time + 0.44);

    this._playCrash(dest, time, 0.16);
  }

  _playHeartbeat(dest, time, amp = 0.20) {
    const ctx = this.ctx;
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
  // OFFLINE TIMELINE RENDERER (for per-pack MP3 previews)
  // ==========================================================================

  renderOfflineTimeline(offlineCtx, segments, volume = 0.88) {
    this.volume = clamp(volume, 0, 1);
    this.muted = false;
    this.paused = false;
    this.tabHidden = false;
    this.hpFraction = 1.0;
    this._initGraph(offlineCtx);
    this.musicGain.gain.setValueAtTime(this._effectiveMasterGain(), 0);
    this.lowHpGain.gain.setValueAtTime(1.0, 0);
    this.lowHpFilter.frequency.setValueAtTime(this.pack.synth.filterCutoff, 0);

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

      if (typeof seg.bossMajor === 'boolean') this.bossMajor = seg.bossMajor;
      if (seg.dropImpact) this._playDropImpact(this.drumBus, seg.start);
      if (seg.riser) {
        const ent = this.pack.tracks.entering;
        this._buildTotalSteps = Math.max(8, Math.round((seg.end - seg.start) / (60 / this._currentBpm(seg.track) / 4)));
        this._buildStepsRemaining = this._buildTotalSteps;
        this._playRiserSweep(this.drumBus, seg.start, seg.end - seg.start, 0.24, ent.riserStartHz, ent.riserEndHz);
      } else {
        this._buildStepsRemaining = 0;
      }

      if (seg.hpKeyframes) {
        for (const [t, hp] of seg.hpKeyframes) {
          const c = computeLowHealthAudioCurve(hp);
          const cutoff = Math.min(this.pack.synth.filterCutoff, c.cutoff);
          this.lowHpFilter.frequency.linearRampToValueAtTime(cutoff, t);
          this.lowHpGain.gain.linearRampToValueAtTime(c.gain, t);
        }
        if (seg.heartbeatWindow) {
          let ht = seg.heartbeatWindow[0];
          while (ht < seg.heartbeatWindow[1]) {
            this._playHeartbeat(this.heartbeatGain, ht, 0.20);
            ht += 0.72;
          }
        }
      }

      const tr = this.pack.tracks[seg.track] || this.pack.tracks.combat;
      const totalSteps = (tr.bars || 16) * 16;
      const bpm = this._currentBpm(seg.track);
      const stepDur = 60 / bpm / 4;
      let t = seg.start;
      let step = seg.startStep || 0;
      while (t < seg.end - 0.004) {
        if (typeof seg.intensityAt === 'function') this.intensity = seg.intensityAt(t);
        else if (typeof seg.intensity === 'number') this.intensity = seg.intensity;
        const swingOffset = (step % 2 === 1) ? stepDur * clamp(this.pack.synth.swing || 0, 0, 0.4) : 0;
        this._scheduleStep(seg.track, step % totalSteps, t + swingOffset, stepDur);
        t += stepDur;
        step++;
      }
    }
  }
}
