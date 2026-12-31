/* ============================================================================
 * SANCTUM — Cohesive Electronic / Chiptune Procedural SFX Engine
 * Hero theme: IRON 8-BIT (clean, punchy, high-tempo pulse/triangle/noise)
 * Themeable per soundpack: IRON 8-BIT, BLOOD RAVE (EDM grit), NIGHTCRYPT
 * (darksynth gated tail). Includes voice caps, priority ducking, carved EQ,
 * per-sound pitch variation, and shared low-HP muffle.
 * ============================================================================ */

import {
  SOUNDPACK_MAP,
  DEFAULT_SOUNDPACK_ID,
  computeLowHealthAudioCurve
} from './music.js';

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function createPulseWave(ctx, duty) {
  const harmonics = 24;
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  for (let k = 1; k <= harmonics; k++) {
    imag[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

function createBitCrunchCurve(amount) {
  const n = 512;
  const curve = new Float32Array(n);
  const amt = clamp(Number(amount) || 0, 0, 1);
  if (amt <= 0.01) {
    for (let i = 0; i < n; i++) curve[i] = (i * 2) / (n - 1) - 1;
    return curve;
  }
  const drive = 1 + amt * 2.8;
  const steps = Math.max(10, Math.round(64 - amt * 44));
  const mix = amt * 0.42;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    const sat = Math.tanh(x * drive) / Math.tanh(drive);
    const quant = Math.round(sat * steps) / steps;
    curve[i] = sat * (1 - mix) + quant * mix;
  }
  return curve;
}

function createRetroNoiseBuffer(ctx, durationSec = 0.5, holdSamples = 2, seedInit = 0x9e3779b9) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let seed = seedInit >>> 0;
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

function createGatedImpulse(ctx, durSec = 0.19) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * durSec));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  let seed = 0x517cc1b7;
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const n = ((seed >>> 24) / 127.5) - 1;
      const frac = i / len;
      // Flat body then sharp 80s gate drop in the last 22%
      const env = frac < 0.78 ? 0.85 * (1 - frac * 0.25) : 0.68 * Math.pow(1 - (frac - 0.78) / 0.22, 2.2);
      d[i] = n * env;
    }
  }
  return buf;
}

export class SoundEngine {
  constructor(options = {}) {
    this.ctx = null;
    this.out = null;          // standard SFX bus (subject to priority ducking)
    this.priorityOut = null;  // hero cue bus (parry, hurt, unblockable, boss)
    this.masterGain = null;
    this.lowHpFilter = null;
    this.lowHpGain = null;
    this.priorityDuckGain = null;
    this.themeFilter = null;
    this.themeShaper = null;
    this.fxSend = null;
    this.fxDelay = null;
    this.fxConvolver = null;
    this.fxGatedWet = null;
    this.fxDelayWet = null;

    this.muted = false;
    this.masterVolume = 1.0;
    this.sfxVolume = 1.0;
    this._lastHealthFrac = 1.0;
    this._lastPlayAt = Object.create(null);

    const pack = SOUNDPACK_MAP[options.soundpack] || SOUNDPACK_MAP[DEFAULT_SOUNDPACK_ID];
    this.soundpackId = pack.id;
    this.theme = pack.sfx || SOUNDPACK_MAP[DEFAULT_SOUNDPACK_ID].sfx;

    // Polyphony / voice capping
    this.maxVoices = 14;
    this.activeVoices = 0;
    this.peakActiveVoices = 0;
    this.droppedVoices = 0;
    this._catVoices = Object.create(null);
    this._activeChargeNodes = null;
    this._waves = null;
    this._noise = null;
    this._jitterStep = 0;
    this._eventLog = null; // optional array when verifying in headless tests
  }

  _initGraph(ctx) {
    if (this.ctx === ctx && this.out) return ctx;
    this.ctx = ctx;

    // Standard SFX bus -> carved EQ (HPF 85Hz so music kick/sub stay clean + presence boost @ 2.8kHz)
    const out = ctx.createGain();
    out.gain.value = 1.0;

    const priorityOut = ctx.createGain();
    priorityOut.gain.value = 1.0;

    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = 85;
    hpf.Q.value = 0.7;

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2850;
    presence.Q.value = 1.0;
    presence.gain.value = 2.0;

    const priorityDuck = ctx.createGain();
    priorityDuck.gain.value = 1.0;

    const themeFilter = ctx.createBiquadFilter();
    themeFilter.type = 'lowpass';
    themeFilter.frequency.value = this.theme.filterHz || 11500;
    themeFilter.Q.value = 0.65;

    const themeShaper = ctx.createWaveShaper();
    themeShaper.curve = createBitCrunchCurve(this.theme.grit);
    themeShaper.oversample = 'none';

    // Optional pack FX return (Blood Rave tight slapback / Nightcrypt 80s gated tail)
    const fxSend = ctx.createGain();
    fxSend.gain.value = 1.0;

    const fxDelay = ctx.createDelay(0.5);
    fxDelay.delayTime.value = 0.085;
    const fxDelayFilt = ctx.createBiquadFilter();
    fxDelayFilt.type = 'bandpass';
    fxDelayFilt.frequency.value = 1800;
    fxDelayFilt.Q.value = 0.7;
    const fxDelayWet = ctx.createGain();
    fxDelayWet.gain.value = 0;

    const fxConvolver = typeof ctx.createConvolver === 'function' ? ctx.createConvolver() : null;
    const fxGatedWet = ctx.createGain();
    fxGatedWet.gain.value = 0;
    if (fxConvolver) {
      fxConvolver.buffer = createGatedImpulse(ctx, 0.18);
      const gateFilt = ctx.createBiquadFilter();
      gateFilt.type = 'bandpass';
      gateFilt.frequency.value = 1550;
      gateFilt.Q.value = 0.55;
      fxSend.connect(fxConvolver).connect(gateFilt).connect(fxGatedWet);
    }

    const lowHpFilter = ctx.createBiquadFilter();
    lowHpFilter.type = 'lowpass';
    lowHpFilter.frequency.value = 20000;
    lowHpFilter.Q.value = 0.7;

    const lowHpGain = ctx.createGain();
    lowHpGain.gain.value = 1.0;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this._effectiveMasterGain();

    // Wire graph
    out.connect(hpf).connect(presence).connect(priorityDuck).connect(themeShaper);
    priorityOut.connect(themeShaper);
    themeShaper.connect(themeFilter);

    themeFilter.connect(lowHpFilter);
    themeFilter.connect(fxSend);
    fxSend.connect(fxDelay).connect(fxDelayFilt).connect(fxDelayWet).connect(lowHpFilter);
    if (fxConvolver) fxGatedWet.connect(lowHpFilter);

    lowHpFilter.connect(lowHpGain).connect(masterGain);

    if (typeof ctx.createDynamicsCompressor === 'function') {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 8;
      comp.ratio.value = 6;
      comp.attack.value = 0.002;
      comp.release.value = 0.10;
      masterGain.connect(comp).connect(ctx.destination);
    } else {
      masterGain.connect(ctx.destination);
    }

    this.out = out;
    this.priorityOut = priorityOut;
    this.priorityDuckGain = priorityDuck;
    this.themeFilter = themeFilter;
    this.themeShaper = themeShaper;
    this.fxSend = fxSend;
    this.fxDelay = fxDelay;
    this.fxDelayWet = fxDelayWet;
    this.fxConvolver = fxConvolver;
    this.fxGatedWet = fxGatedWet;
    this.lowHpFilter = lowHpFilter;
    this.lowHpGain = lowHpGain;
    this.masterGain = masterGain;

    this._waves = {
      pulse25: createPulseWave(ctx, 0.25),
      pulse12: createPulseWave(ctx, 0.125)
    };
    this._noise = {
      crisp: createRetroNoiseBuffer(ctx, 0.65, 1, 0x9e3779b9),
      retro: createRetroNoiseBuffer(ctx, 0.65, 3, 0x4f1bbcdc),
      crunch: createRetroNoiseBuffer(ctx, 0.85, 6, 0x85ebca6b)
    };

    this._applyThemeNodes();
    return ctx;
  }

  attachOfflineContext(offlineCtx, packId = null) {
    if (packId) this.setSoundpack(packId);
    this._lastPlayAt = Object.create(null);
    this.activeVoices = 0;
    this.peakActiveVoices = 0;
    this.droppedVoices = 0;
    this._catVoices = Object.create(null);
    return this._initGraph(offlineCtx);
  }

  _effectiveMasterGain() {
    if (this.muted) return 0;
    const trim = Number(this.theme?.gainTrim) || 1.0;
    return 0.82 * trim * this.masterVolume * this.sfxVolume;
  }

  _applyThemeNodes() {
    if (!this.ctx) return;
    const t = this.theme;
    const now = this.ctx.currentTime;
    if (this.themeFilter) this.themeFilter.frequency.setTargetAtTime(t.filterHz || 11500, now, 0.03);
    if (this.themeShaper) this.themeShaper.curve = createBitCrunchCurve(t.grit);
    if (this.fxDelayWet) this.fxDelayWet.gain.setTargetAtTime(!t.gatedTail && t.fxWet ? t.fxWet : 0, now, 0.03);
    if (this.fxGatedWet) this.fxGatedWet.gain.setTargetAtTime(t.gatedTail && t.fxWet ? t.fxWet : 0, now, 0.03);
    if (this.masterGain) this.masterGain.gain.setTargetAtTime(this._effectiveMasterGain(), now, 0.03);
  }

  setSoundpack(packId) {
    const pack = SOUNDPACK_MAP[packId] || SOUNDPACK_MAP[DEFAULT_SOUNDPACK_ID];
    this.soundpackId = pack.id;
    this.theme = pack.sfx || SOUNDPACK_MAP[DEFAULT_SOUNDPACK_ID].sfx;
    this._applyThemeNodes();
  }

  getContext() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this._initGraph(new AC());
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  ensure() {
    if (this.muted) return null;
    return this.getContext();
  }

  setVolumes(master, sfxVol) {
    this.masterVolume = clamp(Number(master) || 0, 0, 1);
    this.sfxVolume = clamp(Number(sfxVol) || 0, 0, 1);
    if (this.masterGain) {
      this.masterGain.gain.value = this._effectiveMasterGain();
    }
  }

  setHealthMuffle(hpFraction, atTime = null) {
    const next = clamp(Number.isFinite(hpFraction) ? hpFraction : 1, 0, 1);
    if (atTime === null && Math.abs(this._lastHealthFrac - next) < 0.003) return;
    this._lastHealthFrac = next;
    if (!this.ctx || !this.lowHpFilter || !this.lowHpGain) return;
    const curve = computeLowHealthAudioCurve(next);
    const t = atTime !== null ? atTime : this.ctx.currentTime;
    if (atTime !== null) {
      this.lowHpFilter.frequency.linearRampToValueAtTime(curve.cutoff, t);
      this.lowHpGain.gain.linearRampToValueAtTime(curve.gain, t);
    } else {
      this.lowHpFilter.frequency.cancelScheduledValues(t);
      this.lowHpFilter.frequency.setTargetAtTime(curve.cutoff, t, 0.06);
      this.lowHpGain.gain.cancelScheduledValues(t);
      this.lowHpGain.gain.setTargetAtTime(curve.gain, t, 0.06);
    }
  }

  // ==========================================================================
  // VOICE CAP, RATE LIMITING, PITCH VARIATION & PRIORITY DUCKING
  // ==========================================================================

  _canPlay(tag, minGapSec, atTime = null) {
    if (atTime !== null) return true; // offline scheduled board/mix bypasses real-time clock throttle
    const actx = this.ctx;
    const now = actx && actx.currentTime > 0 ? actx.currentTime : performance.now() * 0.001;
    const prev = this._lastPlayAt[tag];
    if (prev !== undefined && now >= prev && now - prev < minGapSec) return false;
    this._lastPlayAt[tag] = now;
    return true;
  }

  _acquireVoice(category = 'fx', catCap = 4, priority = false) {
    const curCat = this._catVoices[category] || 0;
    if (!priority && (this.activeVoices >= this.maxVoices || curCat >= catCap)) {
      this.droppedVoices++;
      return false;
    }
    this.activeVoices++;
    this._catVoices[category] = curCat + 1;
    if (this.activeVoices > this.peakActiveVoices) {
      this.peakActiveVoices = this.activeVoices;
    }
    return true;
  }

  _releaseVoice(category = 'fx') {
    this.activeVoices = Math.max(0, this.activeVoices - 1);
    this._catVoices[category] = Math.max(0, (this._catVoices[category] || 1) - 1);
  }

  _duckForPriority(t0, durSec = 0.20, duckTo = 0.52) {
    if (!this.priorityDuckGain) return;
    const g = this.priorityDuckGain.gain;
    g.cancelScheduledValues(t0);
    g.setValueAtTime(1.0, t0);
    g.linearRampToValueAtTime(duckTo, t0 + 0.012);
    g.setValueAtTime(duckTo, t0 + Math.max(0.03, durSec - 0.07));
    g.linearRampToValueAtTime(1.0, t0 + durSec);
  }

  _jitter(pct = 0.05) {
    this._jitterStep = (this._jitterStep + 1) % 7;
    const offsets = [-0.85, 0.35, -0.25, 0.9, -0.55, 0.15, 0.65];
    return 1 + offsets[this._jitterStep] * pct;
  }

  _pm() {
    return this.theme?.pitchMult || 1.0;
  }

  _log(name) {
    if (this._eventLog) this._eventLog.push(name);
  }

  // ==========================================================================
  // CORE SYNTH PRIMITIVES
  // ==========================================================================

  _tone(dest, opts) {
    const ctx = this.ctx;
    const {
      t0,
      dur = 0.1,
      f0 = 440,
      f1 = f0,
      amp = 0.2,
      wave = this.theme.leadWave || 'pulse25',
      atk = 0.003,
      filterHz = 0,
      filterEndHz = 0,
      q = 1.0,
      cat = 'fx',
      catCap = 5,
      priority = false
    } = opts;

    if (!this._acquireVoice(cat, catCap, priority)) return null;

    const osc = ctx.createOscillator();
    if (wave === 'pulse25' || wave === 'pulse12') {
      osc.setPeriodicWave(this._waves[wave]);
    } else {
      osc.type = wave;
    }
    const pm = this._pm();
    osc.frequency.setValueAtTime(Math.max(24, f0 * pm), t0);
    if (f1 !== f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(24, f1 * pm), t0 + dur);
    }

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(amp, t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    if (filterHz > 0) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(filterHz, t0);
      if (filterEndHz > 0 && filterEndHz !== filterHz) {
        f.frequency.exponentialRampToValueAtTime(Math.max(60, filterEndHz), t0 + dur);
      }
      f.Q.value = q;
      osc.connect(f).connect(g).connect(dest);
    } else {
      osc.connect(g).connect(dest);
    }

    osc.onended = () => this._releaseVoice(cat);
    osc.start(t0);
    osc.stop(t0 + dur + 0.015);
    return osc;
  }

  _noiseBurst(dest, opts) {
    const ctx = this.ctx;
    const {
      t0,
      dur = 0.08,
      amp = 0.16,
      bufKey = 'retro',
      filterType = 'bandpass',
      f0 = 2200,
      f1 = f0,
      q = 1.0,
      atk = 0.002,
      cat = 'fx',
      catCap = 5,
      priority = false
    } = opts;

    if (!this._acquireVoice(cat, catCap, priority)) return null;

    const src = ctx.createBufferSource();
    src.buffer = this._noise[bufKey] || this._noise.retro;

    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(Math.max(60, f0), t0);
    if (f1 !== f0) {
      f.frequency.exponentialRampToValueAtTime(Math.max(60, f1), t0 + dur);
    }
    f.Q.value = q;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(amp, t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(f).connect(g).connect(dest);
    src.onended = () => this._releaseVoice(cat);
    src.start(t0);
    src.stop(t0 + dur + 0.015);
    return src;
  }

  _time(atTime) {
    return atTime !== null && atTime !== undefined ? atTime : this.ctx.currentTime;
  }

  // ==========================================================================
  // 1. PLAYER SFX
  // ==========================================================================

  footstep(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('footstep', 0.19, atTime)) return;
    this._log('footstep');
    const t0 = this._time(atTime);
    const j = this._jitter(0.09);
    this._noiseBurst(this.out, {
      t0, dur: 0.026, amp: 0.055, bufKey: 'crisp',
      filterType: 'bandpass', f0: 1400 * j, f1: 720 * j, q: 1.6, cat: 'step', catCap: 2
    });
    this._tone(this.out, {
      t0, dur: 0.024, f0: 185 * j, f1: 95, amp: 0.045,
      wave: 'triangle', cat: 'step', catCap: 2
    });
  }

  slash(stage = 1, pitchScale = 1.0, isBackhand = false, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('slash', 0.055, atTime)) return;
    this._log(`slash_${stage}`);
    const t0 = this._time(atTime);
    const s = clamp(Math.round(stage) || 1, 1, 3);
    const ps = clamp(Number(pitchScale) || 1, 0.7, 1.5) * this._jitter(0.05) * (isBackhand ? 1.06 : 1.0);

    // Distinct crisp pitch & length across Slash 1, Slash 2, and Finisher (Slash 3)
    const freqs = s === 1 ? [980, 310] : s === 2 ? [1180, 390] : [1480, 210];
    const dur = s === 3 ? 0.155 : 0.105;
    const amp = s === 3 ? 0.24 : 0.18;

    this._noiseBurst(this.out, {
      t0, dur: dur * 0.92, amp: amp * 0.85, bufKey: s === 3 ? 'retro' : 'crisp',
      filterType: 'bandpass', f0: 3600 * ps, f1: 900 * ps, q: 1.3, cat: 'slash', catCap: 3
    });
    this._tone(this.out, {
      t0, dur, f0: freqs[0] * ps, f1: freqs[1] * ps, amp,
      wave: s === 3 ? this.theme.accentWave : this.theme.leadWave,
      filterHz: 5200, filterEndHz: 1100, cat: 'slash', catCap: 3
    });
    if (s === 3) {
      // Finisher punch sub-snap + high glint
      this._tone(this.out, {
        t0: t0 + 0.012, dur: 0.11, f0: 240, f1: 88, amp: 0.22,
        wave: 'triangle', cat: 'slash', catCap: 3
      });
      this._tone(this.out, {
        t0: t0 + 0.018, dur: 0.09, f0: 1960 * ps, f1: 1320 * ps, amp: 0.11,
        wave: 'pulse12', cat: 'slash', catCap: 3
      });
    }
  }

  dashStrike(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('dashStrike', 0.07, atTime)) return;
    this._log('dashStrike');
    const t0 = this._time(atTime);
    const j = this._jitter(0.04);
    this._tone(this.out, {
      t0, dur: 0.13, f0: 420 * j, f1: 1680 * j, amp: 0.21,
      wave: this.theme.accentWave, cat: 'slash', catCap: 3
    });
    this._noiseBurst(this.out, {
      t0: t0 + 0.01, dur: 0.11, amp: 0.18, bufKey: 'retro',
      filterType: 'highpass', f0: 2400, f1: 950, cat: 'slash', catCap: 3
    });
  }

  iaijutsuSheathe(chargeDur = 0.88, atTime = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    this.stopIaijutsuCharge();
    this._log('iaijutsuSheathe');
    const t0 = this._time(atTime);
    const d = clamp(Number(chargeDur) || 0.88, 0.3, 1.5);

    // Crisp click-in + rising electronic charge hum (windup/hold)
    this._tone(this.out, { t0, dur: 0.06, f0: 1240, f1: 780, amp: 0.16, wave: 'pulse12', cat: 'charge', catCap: 2 });

    const osc = ctx.createOscillator();
    osc.setPeriodicWave(this._waves.pulse25);
    osc.frequency.setValueAtTime(196 * this._pm(), t0 + 0.03);
    osc.frequency.exponentialRampToValueAtTime(587 * this._pm(), t0 + d);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0 + 0.03);
    g.gain.linearRampToValueAtTime(0.11, t0 + 0.14);
    g.gain.setValueAtTime(0.13, t0 + d - 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.04);

    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(750, t0 + 0.03);
    f.frequency.exponentialRampToValueAtTime(3400, t0 + d);

    osc.connect(f).connect(g).connect(this.out);
    osc.start(t0 + 0.03);
    osc.stop(t0 + d + 0.05);
    this._activeChargeNodes = { osc, g };
  }

  stopIaijutsuCharge() {
    if (!this._activeChargeNodes || !this.ctx) return;
    const { osc, g } = this._activeChargeNodes;
    this._activeChargeNodes = null;
    try {
      const now = this.ctx.currentTime;
      g.gain.cancelScheduledValues(now);
      g.gain.setTargetAtTime(0.0001, now, 0.015);
      osc.stop(now + 0.04);
    } catch {}
  }

  iaijutsuMidTick(atTime = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    this._log('iaijutsuMidTick');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.065, f0: 880, f1: 1175, amp: 0.14, wave: 'pulse12', cat: 'charge', catCap: 2 });
  }

  iaijutsuReady(atTime = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    this._log('iaijutsuReady');
    const t0 = this._time(atTime);
    this._tone(this.priorityOut, { t0, dur: 0.08, f0: 1175, f1: 1175, amp: 0.18, wave: 'pulse12', priority: true });
    this._tone(this.priorityOut, { t0: t0 + 0.055, dur: 0.14, f0: 1760, f1: 1760, amp: 0.21, wave: 'pulse12', priority: true });
  }

  iaijutsuSlash(chargeRatio = 1.0, atTime = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    this.stopIaijutsuCharge();
    this._log('iaijutsuSlash');
    const t0 = this._time(atTime);
    const cr = clamp(Number(chargeRatio) || 1, 0.3, 1.2);
    this._duckForPriority(t0, 0.18, 0.62);
    this._noiseBurst(this.priorityOut, {
      t0, dur: 0.17, amp: 0.24 * cr, bufKey: 'retro',
      filterType: 'bandpass', f0: 4600, f1: 750, q: 0.9, priority: true
    });
    this._tone(this.priorityOut, {
      t0, dur: 0.18, f0: 2093, f1: 294, amp: 0.26 * cr,
      wave: this.theme.accentWave, priority: true
    });
    this._tone(this.priorityOut, {
      t0: t0 + 0.02, dur: 0.15, f0: 330, f1: 82, amp: 0.25 * cr,
      wave: 'triangle', priority: true
    });
  }

  dash(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('dash', 0.08, atTime)) return;
    this._log('dash');
    const t0 = this._time(atTime);
    const j = this._jitter(0.06);
    this._noiseBurst(this.out, {
      t0, dur: 0.095, amp: 0.15, bufKey: 'crisp',
      filterType: 'bandpass', f0: 2800 * j, f1: 900 * j, q: 1.4, cat: 'move', catCap: 2
    });
    this._tone(this.out, {
      t0, dur: 0.085, f0: 660 * j, f1: 260 * j, amp: 0.14,
      wave: 'triangle', cat: 'move', catCap: 2
    });
  }

  parryStance(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('shieldUp', 0.08, atTime)) return;
    this._log('parryStance');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.055, f0: 392, f1: 659, amp: 0.14, wave: 'pulse25', cat: 'shield', catCap: 2 });
    this._tone(this.out, { t0: t0 + 0.035, dur: 0.065, f0: 784, f1: 988, amp: 0.12, wave: 'pulse12', cat: 'shield', catCap: 2 });
  }

  shieldDown(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('shieldDown', 0.09, atTime)) return;
    this._log('shieldDown');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.06, f0: 520, f1: 260, amp: 0.10, wave: 'triangle', cat: 'shield', catCap: 2 });
  }

  shieldBlock(heavy = false, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('shieldBlock', 0.05, atTime)) return;
    this._log('shieldBlock');
    const t0 = this._time(atTime);
    const j = this._jitter(0.05);
    this._tone(this.out, {
      t0, dur: heavy ? 0.11 : 0.075, f0: (heavy ? 460 : 620) * j, f1: 190 * j,
      amp: heavy ? 0.24 : 0.18, wave: 'pulse25', cat: 'shield', catCap: 3
    });
    this._noiseBurst(this.out, {
      t0, dur: 0.055, amp: heavy ? 0.18 : 0.12, bufKey: 'retro',
      filterType: 'bandpass', f0: 2600, f1: 1200, cat: 'shield', catCap: 3
    });
  }

  shieldDeflect(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('shieldDeflect', 0.05, atTime)) return;
    this._log('shieldDeflect');
    const t0 = this._time(atTime);
    const j = this._jitter(0.06);
    this._tone(this.out, { t0, dur: 0.09, f0: 1320 * j, f1: 2100 * j, amp: 0.17, wave: 'pulse12', cat: 'shield', catCap: 3 });
  }

  shieldBreak(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('shieldBreak', 0.12, atTime)) return;
    this._log('shieldBreak');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.22, 0.55);
    this._noiseBurst(this.priorityOut, {
      t0, dur: 0.22, amp: 0.28, bufKey: 'crunch',
      filterType: 'bandpass', f0: 2800, f1: 420, q: 0.8, priority: true
    });
    this._tone(this.priorityOut, { t0, dur: 0.20, f0: 620, f1: 110, amp: 0.24, wave: 'sawtooth', priority: true });
  }

  /** HERO SIGNATURE: Bright, rewarding, ringing dual-octave harmonic chime + metallic snap */
  parry(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('parry', 0.06, atTime)) return;
    this._log('parry');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.24, 0.48);

    // Metallic snap transient
    this._noiseBurst(this.priorityOut, {
      t0, dur: 0.045, amp: 0.20, bufKey: 'crisp',
      filterType: 'highpass', f0: 4200, f1: 2600, priority: true
    });
    // Ringing E5 -> B5 -> E6 heroic electronic chime
    this._tone(this.priorityOut, { t0, dur: 0.22, f0: 659.25, f1: 659.25, amp: 0.22, wave: 'pulse12', priority: true });
    this._tone(this.priorityOut, { t0: t0 + 0.025, dur: 0.26, f0: 987.77, f1: 987.77, amp: 0.22, wave: 'pulse12', priority: true });
    this._tone(this.priorityOut, { t0: t0 + 0.05, dur: 0.34, f0: 1318.5, f1: 1318.5, amp: 0.24, wave: 'triangle', priority: true });
    this._tone(this.priorityOut, { t0: t0 + 0.05, dur: 0.28, f0: 2637.0, f1: 2637.0, amp: 0.10, wave: 'sine', priority: true });
  }

  /** HERO SIGNATURE: Sharp, unmistakable damage crunch + pitch drop */
  hurt(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('hurt', 0.07, atTime)) return;
    this._log('hurt');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.20, 0.50);

    this._tone(this.priorityOut, { t0, dur: 0.14, f0: 340, f1: 92, amp: 0.30, wave: 'sawtooth', filterHz: 2400, priority: true });
    this._tone(this.priorityOut, { t0: t0 + 0.015, dur: 0.12, f0: 220, f1: 68, amp: 0.24, wave: 'pulse25', priority: true });
    this._noiseBurst(this.priorityOut, {
      t0, dur: 0.09, amp: 0.22, bufKey: 'crunch',
      filterType: 'bandpass', f0: 1900, f1: 520, q: 1.0, priority: true
    });
  }

  lowHpWarn(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('lowHpWarn', 0.9, atTime)) return;
    this._log('lowHpWarn');
    const t0 = this._time(atTime);
    this._tone(this.priorityOut, { t0, dur: 0.07, f0: 880, f1: 740, amp: 0.15, wave: 'pulse12', priority: true });
    this._tone(this.priorityOut, { t0: t0 + 0.10, dur: 0.09, f0: 660, f1: 520, amp: 0.15, wave: 'pulse12', priority: true });
  }

  playerDowned(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('playerDowned', 0.25, atTime)) return;
    this._log('playerDowned');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.32, 0.50);
    for (const [off, f0, f1, dur] of [
      [0.0, 523.25, 440, 0.11],
      [0.09, 392.0, 311.1, 0.13],
      [0.19, 261.6, 130.8, 0.22]
    ]) {
      this._tone(this.priorityOut, { t0: t0 + off, dur, f0, f1, amp: 0.22, wave: 'pulse25', priority: true });
    }
  }

  playerRevive(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('playerRevive', 0.25, atTime)) return;
    this._log('playerRevive');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.28, 0.62);
    for (const [off, f] of [[0, 392], [0.055, 523.25], [0.11, 659.25], [0.165, 1046.5]]) {
      this._tone(this.priorityOut, { t0: t0 + off, dur: 0.16, f0: f, f1: f, amp: 0.19, wave: 'pulse12', priority: true });
    }
  }

  playerDeath(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('playerDeath', 0.4, atTime)) return;
    this._log('playerDeath');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.45, 0.40);
    this._noiseBurst(this.priorityOut, {
      t0, dur: 0.32, amp: 0.28, bufKey: 'crunch',
      filterType: 'bandpass', f0: 2200, f1: 240, q: 0.7, priority: true
    });
    this._tone(this.priorityOut, { t0, dur: 0.38, f0: 440, f1: 72, amp: 0.26, wave: 'sawtooth', priority: true });
    this._tone(this.priorityOut, { t0: 0.08 + t0, dur: 0.34, f0: 293.7, f1: 58, amp: 0.22, wave: 'pulse25', priority: true });
  }

  // ==========================================================================
  // 2. ENEMIES & PROJECTILES
  // ==========================================================================

  spawnRift(isElite = false, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('spawnRift', 0.09, atTime)) return;
    this._log(isElite ? 'eliteSpawn' : 'spawnRift');
    const t0 = this._time(atTime);
    const j = this._jitter(0.06);
    this._tone(this.out, {
      t0, dur: 0.12, f0: 220 * j, f1: (isElite ? 1180 : 840) * j,
      amp: isElite ? 0.17 : 0.12, wave: 'pulse12', cat: 'spawn', catCap: 3
    });
    this._noiseBurst(this.out, {
      t0: t0 + 0.02, dur: 0.08, amp: 0.09, bufKey: 'crisp',
      filterType: 'bandpass', f0: 1400, f1: 3200, cat: 'spawn', catCap: 3
    });
    if (isElite) {
      this._tone(this.priorityOut, { t0: t0 + 0.06, dur: 0.14, f0: 587.3, f1: 880, amp: 0.18, wave: 'pulse25', priority: true });
    }
  }

  eliteSpawn(atTime = null) {
    this.spawnRift(true, atTime);
  }

  hit(heavy = false, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('hit', 0.038, atTime)) return;
    this._log(heavy ? 'hit_heavy' : 'hit');
    const t0 = this._time(atTime);
    const j = this._jitter(0.08);
    this._tone(this.out, {
      t0, dur: heavy ? 0.095 : 0.062, f0: (heavy ? 290 : 380) * j, f1: 78 * j,
      amp: heavy ? 0.26 : 0.19, wave: 'triangle', cat: 'hit', catCap: 4
    });
    this._noiseBurst(this.out, {
      t0, dur: heavy ? 0.065 : 0.042, amp: heavy ? 0.20 : 0.14, bufKey: 'retro',
      filterType: 'bandpass', f0: (heavy ? 2200 : 3100) * j, f1: 950, q: 1.2, cat: 'hit', catCap: 4
    });
  }

  enemyDeath(isElite = false, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('enemyDeath', 0.05, atTime)) return;
    this._log(isElite ? 'enemyDeath_elite' : 'enemyDeath');
    const t0 = this._time(atTime);
    const j = this._jitter(0.08);
    this._tone(this.out, {
      t0, dur: isElite ? 0.19 : 0.12, f0: (isElite ? 520 : 620) * j, f1: (isElite ? 96 : 140) * j,
      amp: isElite ? 0.22 : 0.16, wave: 'pulse25', cat: 'death', catCap: 3
    });
    this._noiseBurst(this.out, {
      t0: t0 + 0.015, dur: isElite ? 0.14 : 0.085, amp: isElite ? 0.18 : 0.12, bufKey: 'crunch',
      filterType: 'bandpass', f0: 2100 * j, f1: 540, cat: 'death', catCap: 3
    });
  }

  heavyWarn(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('heavyWarn', 0.14, atTime)) return;
    this._log('heavyWarn');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.11, f0: 440, f1: 740, amp: 0.17, wave: 'pulse12', cat: 'warn', catCap: 3 });
  }

  bomberFuse(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('bomberFuse', 0.10, atTime)) return;
    this._log('bomberFuse');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.045, f0: 1560, f1: 1120, amp: 0.14, wave: 'pulse12', cat: 'enemy', catCap: 4 });
    this._noiseBurst(this.out, {
      t0, dur: 0.04, amp: 0.09, bufKey: 'crisp', filterType: 'highpass', f0: 4800, cat: 'enemy', catCap: 4
    });
  }

  explode(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('explode', 0.08, atTime)) return;
    this._log('explode');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.24, f0: 195, f1: 48, amp: 0.28, wave: 'triangle', cat: 'boom', catCap: 3 });
    this._noiseBurst(this.out, {
      t0, dur: 0.26, amp: 0.26, bufKey: 'crunch',
      filterType: 'lowpass', f0: 2600, f1: 280, cat: 'boom', catCap: 3
    });
  }

  sniperLock(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('sniperLock', 0.14, atTime)) return;
    this._log('sniperLock');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.055, f0: 1480, f1: 1975, amp: 0.13, wave: 'pulse12', cat: 'enemy', catCap: 4 });
  }

  sniperFire(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('sniperFire', 0.08, atTime)) return;
    this._log('sniperFire');
    const t0 = this._time(atTime);
    const j = this._jitter(0.05);
    this._tone(this.out, { t0, dur: 0.11, f0: 1850 * j, f1: 360 * j, amp: 0.19, wave: 'pulse12', cat: 'proj', catCap: 4 });
    this._noiseBurst(this.out, {
      t0, dur: 0.05, amp: 0.13, bufKey: 'crisp', filterType: 'highpass', f0: 3200, cat: 'proj', catCap: 4
    });
  }

  crossbowShot(atTime = null) {
    this.sniperFire(atTime);
  }

  chanterCast(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('chanterCast', 0.12, atTime)) return;
    this._log('chanterCast');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.14, f0: 494, f1: 988, amp: 0.14, wave: 'pulse25', cat: 'enemy', catCap: 4 });
    this._tone(this.out, { t0: t0 + 0.04, dur: 0.12, f0: 740, f1: 1480, amp: 0.10, wave: 'triangle', cat: 'enemy', catCap: 4 });
  }

  lancerCharge(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('lancerCharge', 0.12, atTime)) return;
    this._log('lancerCharge');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.16, f0: 310, f1: 1120, amp: 0.18, wave: 'sawtooth', filterHz: 3200, cat: 'enemy', catCap: 4 });
    this._noiseBurst(this.out, {
      t0, dur: 0.14, amp: 0.12, bufKey: 'crisp', filterType: 'bandpass', f0: 1400, f1: 3800, cat: 'enemy', catCap: 4
    });
  }

  shieldbearerBlock(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('shieldbearerBlock', 0.07, atTime)) return;
    this._log('shieldbearerBlock');
    const t0 = this._time(atTime);
    const j = this._jitter(0.06);
    this._tone(this.out, { t0, dur: 0.085, f0: 840 * j, f1: 420 * j, amp: 0.18, wave: 'pulse25', cat: 'enemy', catCap: 4 });
    this._tone(this.out, { t0, dur: 0.07, f0: 1260 * j, f1: 940 * j, amp: 0.11, wave: 'pulse12', cat: 'enemy', catCap: 4 });
  }

  executionerSlam(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('executionerSlam', 0.10, atTime)) return;
    this._log('executionerSlam');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.20, f0: 180, f1: 52, amp: 0.28, wave: 'triangle', cat: 'boom', catCap: 3 });
    this._noiseBurst(this.out, {
      t0, dur: 0.16, amp: 0.22, bufKey: 'crunch', filterType: 'lowpass', f0: 1800, f1: 300, cat: 'boom', catCap: 3
    });
  }

  projectileFire(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('projectileFire', 0.065, atTime)) return;
    this._log('projectileFire');
    const t0 = this._time(atTime);
    const j = this._jitter(0.08);
    this._tone(this.out, { t0, dur: 0.075, f0: 1120 * j, f1: 440 * j, amp: 0.13, wave: 'pulse12', cat: 'proj', catCap: 4 });
  }

  projectileImpact(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('projectileImpact', 0.055, atTime)) return;
    this._log('projectileImpact');
    const t0 = this._time(atTime);
    const j = this._jitter(0.08);
    this._noiseBurst(this.out, {
      t0, dur: 0.045, amp: 0.11, bufKey: 'retro', filterType: 'bandpass', f0: 2100 * j, f1: 700, cat: 'proj', catCap: 4
    });
  }

  blink(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('blink', 0.10, atTime)) return;
    this._log('blink');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.11, f0: 1480, f1: 380, amp: 0.14, wave: 'pulse12', cat: 'enemy', catCap: 3 });
  }

  bloodSweep(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('bloodSweep', 0.09, atTime)) return;
    this._log('bloodSweep');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.15, f0: 760, f1: 210, amp: 0.18, wave: 'sawtooth', filterHz: 2800, cat: 'enemy', catCap: 3 });
    this._noiseBurst(this.out, {
      t0, dur: 0.12, amp: 0.14, bufKey: 'retro', filterType: 'bandpass', f0: 2400, f1: 680, cat: 'enemy', catCap: 3
    });
  }

  chainWhip(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('chainWhip', 0.08, atTime)) return;
    this._log('chainWhip');
    const t0 = this._time(atTime);
    this._noiseBurst(this.out, {
      t0, dur: 0.09, amp: 0.17, bufKey: 'crisp', filterType: 'bandpass', f0: 4200, f1: 1400, q: 1.8, cat: 'enemy', catCap: 3
    });
    this._tone(this.out, { t0: t0 + 0.015, dur: 0.08, f0: 1240, f1: 520, amp: 0.13, wave: 'pulse12', cat: 'enemy', catCap: 3 });
  }

  tetherHum(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('tetherHum', 0.18, atTime)) return;
    this._log('tetherHum');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.16, f0: 330, f1: 440, amp: 0.12, wave: 'pulse25', filterHz: 1500, cat: 'enemy', catCap: 3 });
  }

  tetherShatter(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('tetherShatter', 0.12, atTime)) return;
    this._log('tetherShatter');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.13, f0: 1560, f1: 620, amp: 0.18, wave: 'pulse12', cat: 'enemy', catCap: 3 });
    this._noiseBurst(this.out, {
      t0, dur: 0.10, amp: 0.15, bufKey: 'crisp', filterType: 'highpass', f0: 3400, cat: 'enemy', catCap: 3
    });
  }

  miasmaWave(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('miasmaWave', 0.16, atTime)) return;
    this._log('miasmaWave');
    const t0 = this._time(atTime);
    this._noiseBurst(this.out, {
      t0, dur: 0.20, amp: 0.14, bufKey: 'retro', filterType: 'bandpass', f0: 950, f1: 420, q: 2.2, cat: 'enemy', catCap: 3
    });
    this._tone(this.out, { t0, dur: 0.18, f0: 260, f1: 185, amp: 0.12, wave: 'triangle', cat: 'enemy', catCap: 3 });
  }

  groundFissure(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('groundFissure', 0.12, atTime)) return;
    this._log('groundFissure');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.19, f0: 165, f1: 58, amp: 0.23, wave: 'sawtooth', filterHz: 900, cat: 'boom', catCap: 3 });
    this._noiseBurst(this.out, {
      t0, dur: 0.16, amp: 0.18, bufKey: 'crunch', filterType: 'lowpass', f0: 1350, f1: 320, cat: 'boom', catCap: 3
    });
  }

  // ==========================================================================
  // 3. WARDENS & BOSSES
  // ==========================================================================

  bossIntro(isMajor = false, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('bossIntro', 0.5, atTime)) return;
    this._log(isMajor ? 'bossIntro_major' : 'bossIntro_warden');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.45, 0.45);
    const root = isMajor ? 164.8 : 196.0;
    this._tone(this.priorityOut, { t0, dur: 0.36, f0: root, f1: root * 0.96, amp: 0.24, wave: 'sawtooth', filterHz: 1800, priority: true });
    this._tone(this.priorityOut, { t0: t0 + 0.08, dur: 0.34, f0: root * 1.498, f1: root * 1.498, amp: 0.20, wave: 'pulse25', priority: true });
    this._tone(this.priorityOut, { t0: t0 + 0.16, dur: 0.36, f0: root * 2.0, f1: root * 1.88, amp: 0.22, wave: 'pulse12', priority: true });
  }

  bossTelegraph(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('bossTelegraph', 0.18, atTime)) return;
    this._log('bossTelegraph');
    const t0 = this._time(atTime);
    this._tone(this.priorityOut, { t0, dur: 0.22, f0: 260, f1: 880, amp: 0.20, wave: 'pulse25', priority: true });
  }

  /** HERO SIGNATURE: Ominous rising dual-pulse unblockable alarm */
  oneShotSiren(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('oneShotSiren', 0.25, atTime)) return;
    this._log('oneShotSiren');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.34, 0.42);
    // Double rising urgent electronic alarm
    this._tone(this.priorityOut, { t0, dur: 0.12, f0: 587, f1: 1175, amp: 0.24, wave: 'pulse12', priority: true });
    this._tone(this.priorityOut, { t0: t0 + 0.13, dur: 0.16, f0: 698, f1: 1568, amp: 0.26, wave: 'pulse12', priority: true });
    this._tone(this.priorityOut, { t0, dur: 0.28, f0: 196, f1: 311, amp: 0.16, wave: 'sawtooth', filterHz: 1100, priority: true });
  }

  bossPhaseChange(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('bossPhaseChange', 0.4, atTime)) return;
    this._log('bossPhaseChange');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.42, 0.45);
    this._noiseBurst(this.priorityOut, {
      t0, dur: 0.26, amp: 0.22, bufKey: 'retro', filterType: 'bandpass', f0: 600, f1: 4200, priority: true
    });
    for (const [off, f] of [[0, 220], [0.07, 330], [0.14, 440], [0.21, 659.25]]) {
      this._tone(this.priorityOut, { t0: t0 + off, dur: 0.20, f0: f, f1: f * 1.12, amp: 0.22, wave: 'pulse25', priority: true });
    }
  }

  bossSlam(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('bossSlam', 0.09, atTime)) return;
    this._log('bossSlam');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.26, f0: 155, f1: 42, amp: 0.30, wave: 'triangle', cat: 'boom', catCap: 3 });
    this._noiseBurst(this.out, {
      t0, dur: 0.20, amp: 0.24, bufKey: 'crunch', filterType: 'lowpass', f0: 2100, f1: 260, cat: 'boom', catCap: 3
    });
  }

  bossDeath(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('bossDeath', 0.5, atTime)) return;
    this._log('bossDeath');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.55, 0.42);
    for (const [off, f0, amp] of [[0, 240, 0.24], [0.11, 200, 0.26], [0.23, 170, 0.30]]) {
      this._tone(this.priorityOut, { t0: t0 + off, dur: 0.18, f0, f1: 44, amp, wave: 'triangle', priority: true });
      this._noiseBurst(this.priorityOut, {
        t0: t0 + off, dur: 0.18, amp: amp * 0.9, bufKey: 'crunch',
        filterType: 'lowpass', f0: 2600, f1: 260, priority: true
      });
    }
    this._tone(this.priorityOut, { t0: t0 + 0.30, dur: 0.28, f0: 880, f1: 1318.5, amp: 0.19, wave: 'pulse12', priority: true });
  }

  // ==========================================================================
  // 4. PICKUPS, WAVES, COMBO & CO-OP
  // ==========================================================================

  dropSpawn(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('dropSpawn', 0.10, atTime)) return;
    this._log('dropSpawn');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.08, f0: 660, f1: 990, amp: 0.12, wave: 'pulse12', cat: 'pick', catCap: 3 });
  }

  pickupOrb(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('pickup', 0.06, atTime)) return;
    this._log('pickupOrb');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.075, f0: 659.25, f1: 659.25, amp: 0.16, wave: 'pulse12', cat: 'pick', catCap: 3 });
    this._tone(this.out, { t0: t0 + 0.055, dur: 0.11, f0: 987.77, f1: 987.77, amp: 0.18, wave: 'pulse12', cat: 'pick', catCap: 3 });
  }

  pickupVial(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('pickupVial', 0.08, atTime)) return;
    this._log('pickupVial');
    const t0 = this._time(atTime);
    for (const [off, f] of [[0, 587.3], [0.05, 880], [0.10, 1174.7]]) {
      this._tone(this.out, { t0: t0 + off, dur: 0.11, f0: f, f1: f, amp: 0.18, wave: 'pulse25', cat: 'pick', catCap: 3 });
    }
  }

  crimsonMastery(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('crimsonMastery', 0.15, atTime)) return;
    this._log('pickupHeart');
    const t0 = this._time(atTime);
    this._duckForPriority(t0, 0.30, 0.62);
    for (const [off, f] of [[0, 523.25], [0.055, 659.25], [0.11, 783.99], [0.165, 1046.5]]) {
      this._tone(this.priorityOut, { t0: t0 + off, dur: 0.17, f0: f, f1: f, amp: 0.21, wave: 'pulse12', priority: true });
    }
  }

  pickupHeart(atTime = null) {
    this.crimsonMastery(atTime);
  }

  pickup(isWeapon = false, atTime = null) {
    if (isWeapon) this.pickupVial(atTime);
    else this.pickupOrb(atTime);
  }

  waveStart(isBossWave = false, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('waveStart', 0.25, atTime)) return;
    this._log(isBossWave ? 'waveStart_boss' : 'waveStart');
    const t0 = this._time(atTime);
    if (isBossWave) {
      this.bossIntro(true, t0);
      return;
    }
    this._tone(this.out, { t0, dur: 0.10, f0: 329.6, f1: 329.6, amp: 0.17, wave: 'pulse25', cat: 'wave', catCap: 2 });
    this._tone(this.out, { t0: t0 + 0.08, dur: 0.18, f0: 493.9, f1: 659.25, amp: 0.19, wave: 'pulse12', cat: 'wave', catCap: 2 });
  }

  waveClear(isMilestone = false, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('waveClear', 0.25, atTime)) return;
    this._log('waveClear');
    const t0 = this._time(atTime);
    const notes = isMilestone ? [523.25, 659.25, 783.99, 1046.5, 1318.5] : [493.9, 659.25, 987.77];
    notes.forEach((f, i) => {
      this._tone(this.priorityOut, {
        t0: t0 + i * 0.06, dur: i === notes.length - 1 ? 0.24 : 0.11,
        f0: f, f1: f, amp: 0.19, wave: 'pulse12', priority: true
      });
    });
  }

  comboStreak(count = 5, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('comboStreak', 0.18, atTime)) return;
    this._log('comboStreak');
    const t0 = this._time(atTime);
    const semi = clamp(Math.floor((Number(count) || 5) / 5), 0, 7);
    const base = 587.3 * Math.pow(2, semi / 12);
    this._tone(this.out, { t0, dur: 0.075, f0: base, f1: base * 1.25, amp: 0.15, wave: 'pulse12', cat: 'pick', catCap: 2 });
  }

  coopJoin(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('coopJoin', 0.2, atTime)) return;
    this._log('coopJoin');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.09, f0: 523.25, f1: 523.25, amp: 0.15, wave: 'pulse12', cat: 'ui', catCap: 2 });
    this._tone(this.out, { t0: t0 + 0.07, dur: 0.14, f0: 783.99, f1: 783.99, amp: 0.17, wave: 'pulse12', cat: 'ui', catCap: 2 });
  }

  coopLeave(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('coopLeave', 0.2, atTime)) return;
    this._log('coopLeave');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.09, f0: 659.25, f1: 659.25, amp: 0.14, wave: 'triangle', cat: 'ui', catCap: 2 });
    this._tone(this.out, { t0: t0 + 0.07, dur: 0.14, f0: 440, f1: 392, amp: 0.14, wave: 'triangle', cat: 'ui', catCap: 2 });
  }

  reviveRingTick(progress = 0.5, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('reviveRing', 0.22, atTime)) return;
    this._log('reviveRingTick');
    const t0 = this._time(atTime);
    const f = 440 + clamp(Number(progress) || 0, 0, 1) * 520;
    this._tone(this.out, { t0, dur: 0.06, f0: f, f1: f * 1.12, amp: 0.12, wave: 'pulse12', cat: 'ui', catCap: 2 });
  }

  // ==========================================================================
  // 5. UI & GATE
  // ==========================================================================

  uiHover(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('uiHover', 0.045, atTime)) return;
    this._log('uiHover');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.028, f0: 920, f1: 1080, amp: 0.075, wave: 'pulse12', cat: 'ui', catCap: 2 });
  }

  uiSelect(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('uiSelect', 0.05, atTime)) return;
    this._log('uiSelect');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.05, f0: 659.25, f1: 987.77, amp: 0.14, wave: 'pulse12', cat: 'ui', catCap: 2 });
  }

  uiBack(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('uiBack', 0.05, atTime)) return;
    this._log('uiBack');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.055, f0: 620, f1: 370, amp: 0.13, wave: 'pulse25', cat: 'ui', catCap: 2 });
  }

  uiToggle(on = true, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('uiToggle', 0.05, atTime)) return;
    this._log('uiToggle');
    const t0 = this._time(atTime);
    this._tone(this.out, {
      t0, dur: 0.055, f0: on ? 520 : 740, f1: on ? 880 : 440,
      amp: 0.14, wave: 'pulse12', cat: 'ui', catCap: 2
    });
  }

  uiSliderTick(normVal = 0.5, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('uiSlider', 0.04, atTime)) return;
    this._log('uiSliderTick');
    const t0 = this._time(atTime);
    const f = 420 + clamp(Number(normVal) || 0, 0, 1) * 680;
    this._tone(this.out, { t0, dur: 0.032, f0: f, f1: f * 1.05, amp: 0.10, wave: 'pulse12', cat: 'ui', catCap: 2 });
  }

  uiPause(paused = true, atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('uiPause', 0.08, atTime)) return;
    this._log(paused ? 'uiPause' : 'uiResume');
    const t0 = this._time(atTime);
    if (paused) {
      this._tone(this.priorityOut, { t0, dur: 0.06, f0: 784, f1: 784, amp: 0.15, wave: 'pulse12', priority: true });
      this._tone(this.priorityOut, { t0: t0 + 0.055, dur: 0.08, f0: 523.25, f1: 523.25, amp: 0.15, wave: 'pulse12', priority: true });
    } else {
      this._tone(this.priorityOut, { t0, dur: 0.06, f0: 523.25, f1: 523.25, amp: 0.15, wave: 'pulse12', priority: true });
      this._tone(this.priorityOut, { t0: t0 + 0.055, dur: 0.09, f0: 784, f1: 1046.5, amp: 0.16, wave: 'pulse12', priority: true });
    }
  }

  gateSealShatter(atTime = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    this._log('gateSealShatter');
    const t0 = this._time(atTime);
    this._noiseBurst(this.priorityOut, {
      t0, dur: 0.14, amp: 0.22, bufKey: 'crisp', filterType: 'highpass', f0: 3200, f1: 1400, priority: true
    });
    for (const [off, f] of [[0, 1318.5], [0.03, 1760], [0.06, 987.8]]) {
      this._tone(this.priorityOut, { t0: t0 + off, dur: 0.14, f0: f, f1: f * 0.72, amp: 0.16, wave: 'pulse12', priority: true });
    }
  }

  gateDoorGrind(atTime = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    this._log('gateDoorGrind');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: 0.75, f0: 112, f1: 72, amp: 0.18, wave: 'sawtooth', filterHz: 340, cat: 'gate', catCap: 2 });
    this._noiseBurst(this.out, {
      t0, dur: 0.72, amp: 0.15, bufKey: 'crunch', filterType: 'bandpass', f0: 420, f1: 220, q: 1.5, cat: 'gate', catCap: 2
    });
  }

  gateOpen(atTime = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = this._time(atTime);
    this.gateSealShatter(t0);
    this.gateDoorGrind(t0 + 0.14);
  }

  gameOver(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('gameOver', 0.3, atTime)) return;
    this._log('gameOver');
    const t0 = this._time(atTime);
    for (const [off, f, dur] of [[0, 440, 0.16], [0.16, 392, 0.16], [0.32, 329.6, 0.28]]) {
      this._tone(this.priorityOut, { t0: t0 + off, dur, f0: f, f1: f * 0.96, amp: 0.19, wave: 'pulse25', priority: true });
    }
  }

  leaderboardSubmit(atTime = null) {
    const ctx = this.ensure();
    if (!ctx || !this._canPlay('leaderboardSubmit', 0.2, atTime)) return;
    this._log('leaderboardSubmit');
    const t0 = this._time(atTime);
    for (const [off, f] of [[0, 659.25], [0.06, 783.99], [0.12, 987.77], [0.18, 1318.5]]) {
      this._tone(this.priorityOut, { t0: t0 + off, dur: 0.15, f0: f, f1: f, amp: 0.18, wave: 'pulse12', priority: true });
    }
  }

  hudLockIn(fast = false, atTime = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    this._log('hudLockIn');
    const t0 = this._time(atTime);
    this._tone(this.out, { t0, dur: fast ? 0.05 : 0.09, f0: 520, f1: 1040, amp: 0.12, wave: 'pulse12', cat: 'ui', catCap: 2 });
  }
}
