/* ============================================================================
 * SANCTUM (v1.0.0) — Co-op Squad Director, Tangential Corner-Slide Physics,
 * 1:1 Multi-Player Geometric Hurtboxes, Sustain Drops & Archetype Registry
 * Zero-dependency ES Module (public/enemies.js)
 * ============================================================================ */

import {
  emitBulletRing,
  emitSpiralStep,
  emitAimedBurstPellet,
  emitShotgunFan,
  emitBulletWallWithGaps,
  emitSlowBigOrbs,
  emitBoomerangVolley,
  emitSplittingOrb,
  emitSineWaveFan,
  resolveProjectileEffect,
  isProjectileParryable,
  isProjectileUnblockable,
  stepProjectileMotion,
  applyPlayerStatusEffect,
  tickPlayerStatusEffects,
  getProjectileSparkColor
} from './projectiles.js';

export const TAU = Math.PI * 2;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

// Deterministic Mulberry32 PRNG when seeded via seedEnemyRng(ctxOrState, seed)
let activeSimRngHolder = null;
export function hashSeedString(str, baseSeed = 0x811c9dc5) {
  let h = (baseSeed >>> 0) || 0x811c9dc5;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) || 1;
}

function stepMulberry32(holder) {
  let t = (holder._simRngState = (holder._simRngState + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function seedEnemyRng(ctxOrState, seed = 1337) {
  const target =
    ctxOrState && typeof ctxOrState === 'object'
      ? ctxOrState.state && typeof ctxOrState.state === 'object'
        ? ctxOrState.state
        : ctxOrState
      : null;
  if (seed === null || seed === undefined || seed === false) {
    if (target) {
      delete target._simRngState;
      delete target.rngSeed;
    }
    activeSimRngHolder = null;
    return null;
  }
  const cleanSeed = (Math.trunc(Number(seed) || 1) >>> 0) || 0x9e3779b9;
  if (target) {
    target.rngSeed = cleanSeed;
    target._simRngState = cleanSeed;
    activeSimRngHolder = target;
  } else {
    activeSimRngHolder = { rngSeed: cleanSeed, _simRngState: cleanSeed };
  }
  return cleanSeed;
}

export function simRandom(stateOverride = null) {
  const holder =
    stateOverride && typeof stateOverride._simRngState === 'number'
      ? stateOverride
      : activeSimRngHolder && typeof activeSimRngHolder._simRngState === 'number'
      ? activeSimRngHolder
      : null;
  return holder ? stepMulberry32(holder) : Math.random();
}

const rand = (a, b) => a + simRandom() * (b - a);
const normAngle = (a) => {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
};

export const BOSS_PER_HIT_CAP_FRAC = 0.08;
export const BOSS_INVULN_DURATION = 2.2;
export const WARDEN_INVULN_DURATION = 1.25;
export const BOSS_PARTY_HP_STEP = 0.65;

export function computeBossPartyHpScale(partySize = 1) {
  const p = clamp(Math.round(Number(partySize) || 1), 1, 4);
  return 1 + (p - 1) * BOSS_PARTY_HP_STEP;
}

export const BOSS_PHASE_THRESHOLDS = Object.freeze({
  boss_warden: Object.freeze([0.66, 0.33]),
  boss_archon: Object.freeze([0.66, 0.33]),
  boss_twinblade: Object.freeze([0.66, 0.33]),
  boss_reaper: Object.freeze([0.66, 0.33]),
  boss_sovereign: Object.freeze([0.75, 0.50, 0.25]),
  midboss_gatekeeper: Object.freeze([0.50]),
  midboss_prior: Object.freeze([0.50]),
  midboss_inquisitor: Object.freeze([0.50]),
  midboss_crimson_hand: Object.freeze([0.50])
});

export function getBossPhaseThresholds(type) {
  return BOSS_PHASE_THRESHOLDS[type] || null;
}

export function computeBossThresholdHps(maxHp, type) {
  const fracs = getBossPhaseThresholds(type);
  if (!fracs || !(maxHp > 0)) return [];
  return fracs.map((f) => Math.max(1, Math.round(maxHp * f)));
}

export function getBossPerHitCap(enemy) {
  if (!enemy || !(enemy.maxHp > 0)) return Infinity;
  if (!enemy.isMajorBoss) return Infinity;
  return Math.max(1, Math.round(enemy.maxHp * BOSS_PER_HIT_CAP_FRAC));
}

export function isBossInvulnerable(enemy) {
  if (!enemy) return false;
  return Boolean(
    enemy.invulnerable ||
      (enemy.invulnTimer || 0) > 0 ||
      (enemy.phaseRoarTimer || 0) > 0
  );
}

export function getCurrentBossPhaseFloorHp(enemy) {
  if (!enemy || !enemy.isBoss || !(enemy.maxHp > 0)) return 0;
  const thresholds =
    Array.isArray(enemy.phaseThresholdHps) && enemy.phaseThresholdHps.length > 0
      ? enemy.phaseThresholdHps
      : computeBossThresholdHps(enemy.maxHp, enemy.type);
  if (!thresholds.length) return 0;
  const curPhase = Math.max(1, Math.trunc(enemy.phase || 1));
  const idx = curPhase - 1;
  return idx >= 0 && idx < thresholds.length ? thresholds[idx] : 0;
}

// ----------------------------------------------------------------------------
// 1. CANONICAL HOSTILE & SUSTAIN DROP REGISTRIES
// ----------------------------------------------------------------------------
export const ENEMY_ROLES = Object.freeze([
  'rusher',
  'flanker',
  'kiter',
  'shielder',
  'summoner'
]);

export const MELEE_ATTACK_TYPES = Object.freeze([
  'lunge',
  'wide_sweep',
  'ground_slam',
  'multi_combo',
  'charge'
]);

export const ENEMY_IDS = [
  'ghoul',
  'acolyte',
  'knight',
  'shieldbearer',
  'bomber',
  'crossbow',
  'wraith',
  'flagellant',
  'chanter',
  'lancer',
  'censer',
  'executioner'
];

export const WARDEN_IDS = [
  'midboss_gatekeeper',
  'midboss_prior',
  'midboss_sentinels',
  'midboss_inquisitor',
  'midboss_crimson_hand'
];

export const BOSS_IDS = [
  'boss_warden',
  'boss_archon',
  'boss_twinblade',
  'boss_reaper',
  'boss_sovereign'
];

export const DEFAULT_ARENA = Object.freeze({
  w: 1440,
  h: 920,
  wallPad: 56,
  pillars: Object.freeze([
    Object.freeze({ x: 390, y: 265, r: 26 }),
    Object.freeze({ x: 1050, y: 265, r: 26 }),
    Object.freeze({ x: 390, y: 655, r: 26 }),
    Object.freeze({ x: 1050, y: 655, r: 26 })
  ])
});

export const POTION_DROP_CONFIG = Object.freeze({
  maxFloorPotions: 30,
  regularSmallChance: 0.14,
  eliteSmallChance: 0.65,
  eliteLargeChance: 0.15,
  wardenGuaranteedLarge: true,
  bossGuaranteedLarge: true
});

const SMALL_POTION_DEF = Object.freeze({
  id: 'small_potion',
  kind: 'health',
  healAmount: 25,
  healFull: false,
  label: '+25 HP',
  healthIconIndex: 0,
  color: '#ff4f6d',
  defaultLife: Infinity,
  persistent: true
});

const LARGE_POTION_DEF = Object.freeze({
  id: 'large_potion',
  kind: 'health',
  healAmount: 100,
  healFull: true,
  label: 'FULL HP',
  healthIconIndex: 1,
  color: '#f4cc7a',
  defaultLife: Infinity,
  persistent: true
});

export const PICKUP_DEFS = Object.freeze({
  small_potion: SMALL_POTION_DEF,
  large_potion: LARGE_POTION_DEF,
  // Backward-compatible aliases for any legacy callers/snapshots
  hp_orb: SMALL_POTION_DEF,
  hp_vial: SMALL_POTION_DEF,
  hp_small: SMALL_POTION_DEF,
  hp_heart: LARGE_POTION_DEF,
  hp_large: LARGE_POTION_DEF
});

export const ARCHETYPE_DEFS = Object.freeze({
  // 12 Regular Archetypes (mapped cleanly across the 5 tactical roles)
  ghoul: {
    id: 'ghoul',
    role: 'rusher',
    title: 'GHOUL THRALL',
    category: 'regular',
    tier: 'light',
    ring: 'inner',
    baseHp: 42,
    speedMin: 230,
    speedMax: 252,
    radius: 14,
    weight: 1.0,
    initialState: 'chase',
    windupDuration: 0.42,
    lockDuration: 0.30,
    tokenCost: 1.0,
    spriteGroup: 'enemy_ghoul',
    spriteTint: null,
    spriteScale: 2
  },
  acolyte: {
    id: 'acolyte',
    role: 'kiter',
    title: 'SANGUINE ACOLYTE',
    category: 'regular',
    tier: 'light',
    ring: 'outer',
    baseHp: 56,
    speed: 148,
    radius: 15,
    weight: 1.25,
    initialState: 'orbit',
    windupDuration: 0.60,
    lockDuration: 0.34,
    tokenCost: 1.0,
    spriteGroup: 'enemy_acolyte',
    spriteTint: null,
    spriteScale: 2
  },
  knight: {
    id: 'knight',
    role: 'rusher',
    title: 'IRON HALBERDIER',
    category: 'regular',
    tier: 'heavy',
    ring: 'mid',
    baseHp: 114,
    speed: 152,
    radius: 18,
    weight: 2.8,
    bullCharger: true,
    initialState: 'chase',
    windupDuration: 0.68,
    lockDuration: 0.36,
    tokenCost: 1.5,
    spriteGroup: 'enemy_knight',
    spriteTint: null,
    spriteScale: 2
  },
  shieldbearer: {
    id: 'shieldbearer',
    role: 'shielder',
    title: 'OSSUARY BULWARK',
    category: 'regular',
    tier: 'heavy',
    ring: 'inner',
    baseHp: 95,
    speed: 134,
    radius: 18,
    weight: 3.1,
    frontalShieldHalfArc: (75 * Math.PI) / 180,
    backstabMult: 1.45,
    parryStaggerDuration: 2.2,
    initialState: 'chase',
    windupDuration: 0.50,
    lockDuration: 0.32,
    tokenCost: 1.0,
    spriteGroup: 'enemy_shieldbearer',
    spriteTint: null,
    spriteScale: 2
  },
  bomber: {
    id: 'bomber',
    role: 'kiter',
    title: 'CINDER ALCHEMIST',
    category: 'regular',
    tier: 'aoe',
    ring: 'outer',
    baseHp: 64,
    speed: 142,
    radius: 16,
    weight: 1.45,
    initialState: 'keep_range',
    windupDuration: 0.62,
    lockDuration: 0.34,
    tokenCost: 1.5,
    spriteGroup: 'enemy_bomber',
    spriteTint: null,
    spriteScale: 2
  },
  crossbow: {
    id: 'crossbow',
    role: 'kiter',
    title: 'PENITENT MARKSMAN',
    category: 'regular',
    tier: 'medium',
    ring: 'outer',
    baseHp: 68,
    speed: 146,
    radius: 15,
    weight: 1.2,
    initialState: 'orbit',
    windupDuration: 0.68,
    lockDuration: 0.36,
    tokenCost: 1.5,
    spriteGroup: 'enemy_crossbow',
    spriteTint: null,
    spriteScale: 2
  },
  wraith: {
    id: 'wraith',
    role: 'flanker',
    title: 'WRAITH STALKER',
    category: 'regular',
    tier: 'medium',
    ring: 'inner',
    baseHp: 68,
    speed: 218,
    radius: 15,
    weight: 0.85,
    initialState: 'prowl',
    windupDuration: 0.44,
    lockDuration: 0.30,
    tokenCost: 1.0,
    spriteGroup: 'enemy_wraith',
    spriteTint: null,
    spriteScale: 2
  },
  flagellant: {
    id: 'flagellant',
    role: 'rusher',
    title: 'CHAIN FLAGELLANT',
    category: 'regular',
    tier: 'medium',
    ring: 'mid',
    baseHp: 95,
    speed: 192,
    radius: 15,
    weight: 1.35,
    initialState: 'chase',
    windupDuration: 0.52,
    lockDuration: 0.32,
    tokenCost: 1.0,
    spriteGroup: 'enemy_flagellant',
    spriteTint: null,
    spriteScale: 2
  },
  chanter: {
    id: 'chanter',
    role: 'summoner',
    title: 'BLOOD CHANTER',
    category: 'regular',
    tier: 'support',
    ring: 'outer',
    baseHp: 68,
    speed: 144,
    radius: 15,
    weight: 1.2,
    initialState: 'orbit',
    windupDuration: 0.58,
    lockDuration: 0.32,
    tokenCost: 1.0,
    spriteGroup: 'enemy_chanter',
    spriteTint: null,
    spriteScale: 2
  },
  lancer: {
    id: 'lancer',
    role: 'flanker',
    title: 'DUSK REVENANT',
    category: 'regular',
    tier: 'medium',
    ring: 'mid',
    baseHp: 90,
    speed: 190,
    radius: 16,
    weight: 1.75,
    initialState: 'chase',
    windupDuration: 0.46,
    lockDuration: 0.30,
    tokenCost: 1.0,
    spriteGroup: 'enemy_lancer',
    spriteTint: null,
    spriteScale: 2
  },
  censer: {
    id: 'censer',
    role: 'kiter',
    title: 'PLAGUE THURIFER',
    category: 'regular',
    tier: 'aoe',
    ring: 'mid',
    baseHp: 125,
    speed: 144,
    radius: 17,
    weight: 2.0,
    initialState: 'chase',
    windupDuration: 0.68,
    lockDuration: 0.36,
    tokenCost: 1.5,
    spriteGroup: 'enemy_censer',
    spriteTint: null,
    spriteScale: 2
  },
  executioner: {
    id: 'executioner',
    role: 'rusher',
    title: 'SANCTUM EXECUTIONER',
    category: 'regular',
    tier: 'heavy',
    ring: 'mid',
    baseHp: 165,
    speed: 128,
    radius: 20,
    weight: 3.5,
    stuckAxeMult: 1.45,
    initialState: 'chase',
    windupDuration: 0.72,
    lockDuration: 0.38,
    tokenCost: 1.5,
    spriteGroup: 'enemy_executioner',
    spriteTint: null,
    spriteScale: 2
  },

  // 5 Mid-Boss Wardens
  midboss_gatekeeper: {
    id: 'midboss_gatekeeper',
    bossKind: 'midboss_gatekeeper',
    title: 'THE OSSUARY GATEKEEPER',
    category: 'warden',
    tier: 'heavy',
    ring: 'mid',
    baseHp: 560,
    speed: 152,
    radius: 24,
    weight: 6.5,
    bullCharger: true,
    frontalShieldHalfArc: (65 * Math.PI) / 180,
    backstabMult: 1.25,
    parryStaggerDuration: 2.1,
    initialState: 'stalk',
    windupDuration: 0.74,
    lockDuration: 0.38,
    tokenCost: 1.5,
    spriteGroup: 'midboss_gatekeeper',
    spriteTint: null,
    spriteScale: 2
  },
  midboss_prior: {
    id: 'midboss_prior',
    bossKind: 'midboss_prior',
    title: 'THE SANGUINE PRIOR',
    category: 'warden',
    tier: 'heavy',
    ring: 'outer',
    baseHp: 540,
    speed: 142,
    radius: 23,
    weight: 5.5,
    initialState: 'stalk',
    windupDuration: 0.74,
    lockDuration: 0.38,
    tokenCost: 1.5,
    spriteGroup: 'midboss_prior',
    spriteTint: null,
    spriteScale: 2
  },
  midboss_sentinels: {
    id: 'midboss_sentinels',
    bossKind: 'midboss_sentinels',
    title: 'THE ASHEN SENTINELS',
    category: 'warden',
    tier: 'heavy',
    ring: 'mid',
    baseHp: 340,
    speed: 176,
    radius: 22,
    weight: 4.8,
    initialState: 'stalk',
    windupDuration: 0.72,
    lockDuration: 0.36,
    tokenCost: 1.5,
    spriteGroup: 'midboss_sentinels',
    spriteTint: null,
    spriteScale: 2
  },
  midboss_inquisitor: {
    id: 'midboss_inquisitor',
    bossKind: 'midboss_inquisitor',
    title: 'THE GRAND INQUISITOR',
    category: 'warden',
    tier: 'heavy',
    ring: 'mid',
    baseHp: 560,
    speed: 158,
    radius: 23,
    weight: 5.8,
    initialState: 'stalk',
    windupDuration: 0.76,
    lockDuration: 0.38,
    tokenCost: 1.5,
    spriteGroup: 'midboss_inquisitor',
    spriteTint: null,
    spriteScale: 2
  },
  midboss_crimson_hand: {
    id: 'midboss_crimson_hand',
    bossKind: 'midboss_crimson_hand',
    title: 'THE CRIMSON HAND',
    category: 'warden',
    tier: 'heavy',
    ring: 'inner',
    baseHp: 640,
    speed: 166,
    radius: 25,
    weight: 6.8,
    stuckAxeMult: 1.45,
    initialState: 'stalk',
    windupDuration: 0.76,
    lockDuration: 0.38,
    tokenCost: 1.5,
    spriteGroup: 'midboss_crimson_hand',
    spriteTint: null,
    spriteScale: 2
  },

  // 5 Major Act Bosses
  boss_warden: {
    id: 'boss_warden',
    bossKind: 'warden',
    title: 'THE IRON WARDEN',
    category: 'boss',
    tier: 'heavy',
    ring: 'mid',
    baseHp: 2350,
    speed: 154,
    radius: 28,
    weight: 10.0,
    bullCharger: true,
    initialState: 'stalk',
    windupDuration: 0.72,
    lockDuration: 0.38,
    tokenCost: 1.5,
    spriteGroup: 'boss_warden',
    spriteTint: null,
    spriteScale: 2
  },
  boss_archon: {
    id: 'boss_archon',
    bossKind: 'archon',
    title: 'THE BLOOD ARCHON',
    category: 'boss',
    tier: 'heavy',
    ring: 'outer',
    baseHp: 2350,
    speed: 144,
    radius: 26,
    weight: 7.5,
    initialState: 'stalk',
    windupDuration: 0.76,
    lockDuration: 0.38,
    tokenCost: 1.5,
    spriteGroup: 'boss_archon',
    spriteTint: null,
    spriteScale: 2
  },
  boss_twinblade: {
    id: 'boss_twinblade',
    bossKind: 'twinblade',
    title: 'THE PALE TWIN-BLADE',
    category: 'boss',
    tier: 'heavy',
    ring: 'inner',
    baseHp: 2450,
    speed: 202,
    radius: 26,
    weight: 6.5,
    initialState: 'stalk',
    windupDuration: 0.68,
    lockDuration: 0.35,
    tokenCost: 1.5,
    spriteGroup: 'boss_twinblade',
    spriteTint: null,
    spriteScale: 2
  },
  boss_reaper: {
    id: 'boss_reaper',
    bossKind: 'reaper',
    title: 'THE SKULL-REAPER',
    category: 'boss',
    tier: 'heavy',
    ring: 'mid',
    baseHp: 2550,
    speed: 164,
    radius: 30,
    weight: 9.5,
    initialState: 'stalk',
    windupDuration: 0.74,
    lockDuration: 0.38,
    tokenCost: 1.5,
    spriteGroup: 'boss_idle',
    spriteTint: null,
    spriteScale: 2
  },
  boss_sovereign: {
    id: 'boss_sovereign',
    bossKind: 'sovereign',
    title: 'THE ECLIPSE SOVEREIGN',
    category: 'boss',
    tier: 'heavy',
    ring: 'mid',
    baseHp: 2650,
    speed: 172,
    radius: 32,
    weight: 10.5,
    initialState: 'stalk',
    windupDuration: 0.80,
    lockDuration: 0.42,
    tokenCost: 1.5,
    spriteGroup: 'boss_sovereign',
    spriteTint: null,
    spriteScale: 2
  }
});

// ----------------------------------------------------------------------------
// 2. STRICT ARENA POPUP SANITIZER GUARD
// ----------------------------------------------------------------------------
export const ARENA_POPUP_REGEX = /^(-\d+|\+\d+(?: (?:MAX )?HP)?)$/;

export function assertValidArenaPopupText(text) {
  const str = String(text ?? '');
  if (!ARENA_POPUP_REGEX.test(str)) {
    throw new Error(
      `Invalid arena floating popup "${str}": must match /^(-\\d+|\\+\\d+(?: (?:MAX )?HP)?)$/`
    );
  }
  return str;
}

export function emitArenaPopup(ctx, x, y, text, color = '#f2eadf', size = 12) {
  const validText = assertValidArenaPopupText(text);
  const nctx = normalizeCtx(ctx);
  if (nctx._rawSpawnText) {
    nctx._rawSpawnText(x, y, validText, color, size);
    return;
  }
  if (nctx.state.floatingTexts.length >= 48) {
    nctx.state.floatingTexts.shift();
  }
  nctx.state.floatingTexts.push({
    x: Math.round(x + rand(-6, 6)),
    y: Math.round(y - 14),
    vy: -38,
    text: validText,
    color,
    size,
    life: 0.62,
    maxLife: 0.62
  });
}

// ----------------------------------------------------------------------------
// 3. FLEXIBLE HEADLESS / ENGINE CONTEXT NORMALIZATION & LIVING PLAYERS
// ----------------------------------------------------------------------------
const damagePlayerConventionCache = new WeakMap();
const fallbackDirectorMap = new WeakMap();
let enemyIdCounter = 0;
let pickupIdCounter = 0;
let sentinelDuoIdCounter = 0;

function detectExpectsTargetFirst(fn) {
  if (typeof fn !== 'function') return false;
  if (damagePlayerConventionCache.has(fn)) {
    return damagePlayerConventionCache.get(fn);
  }
  let expectsTarget = false;
  try {
    const src = Function.prototype.toString.call(fn);
    const m = src.match(/^(?:async\s+)?(?:function\s*\w*\s*)?\(\s*([A-Za-z_$][\w$]*)/);
    const firstArg = m ? m[1] : '';
    if (/^(p|pl|target|targetPlayer|victim|hero|entity|ent|unit|player\w*)$/i.test(firstArg)) {
      expectsTarget = true;
    }
  } catch {
    expectsTarget = false;
  }
  damagePlayerConventionCache.set(fn, expectsTarget);
  return expectsTarget;
}

function defaultSpawnPixels(state, x, y, count, color, speed = 150, angleCenter = null, spread = Math.PI) {
  if (!Array.isArray(state.particles)) state.particles = [];
  const curLen = state.particles.length;
  if (curLen >= 180) return;
  const capCount = Math.min(
    180 - curLen,
    curLen > 95 ? Math.min(count, 3) : count
  );
  for (let i = 0; i < capCount; i++) {
    const ang = angleCenter === null ? rand(0, TAU) : angleCenter + rand(-spread, spread);
    const spd = rand(speed * 0.3, speed);
    state.particles.push({
      x,
      y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      size: simRandom(state) < 0.35 ? 4 : 2,
      color,
      life: rand(0.16, 0.32),
      maxLife: 0.32
    });
  }
}

export function normalizeCtx(rawCtx = {}) {
  if (rawCtx && rawCtx.__isNormalizedEnemyCtx) {
    if (typeof rawCtx.state?._simRngState === 'number') {
      activeSimRngHolder = rawCtx.state;
    }
    return rawCtx;
  }

  const safeRaw = rawCtx && typeof rawCtx === 'object' ? rawCtx : {};
  const hasStateObj = Boolean(safeRaw.state && typeof safeRaw.state === 'object');
  const state = hasStateObj ? safeRaw.state : safeRaw;
  if (typeof state._simRngState === 'number') {
    activeSimRngHolder = state;
  }

  if (!Array.isArray(state.players)) state.players = [];
  if (!Array.isArray(state.enemies)) state.enemies = [];
  if (!Array.isArray(state.spawnRifts)) state.spawnRifts = [];
  if (!Array.isArray(state.pickups)) state.pickups = [];
  if (!Array.isArray(state.projectiles)) state.projectiles = [];
  if (!Array.isArray(state.mortars)) state.mortars = [];
  if (!Array.isArray(state.hazardZones)) state.hazardZones = [];
  if (!Array.isArray(state.shockwaves)) state.shockwaves = [];
  if (!Array.isArray(state.blinkTrails)) state.blinkTrails = [];
  if (!Array.isArray(state.slashArcs)) state.slashArcs = [];
  if (!Array.isArray(state.particles)) state.particles = [];
  if (!Array.isArray(state.floatingTexts)) state.floatingTexts = [];
  if (!Array.isArray(state.immunePings)) state.immunePings = [];
  if (!Array.isArray(state.enemyArenaEffects)) state.enemyArenaEffects = [];
  if (!Array.isArray(state.miasmaWaves)) state.miasmaWaves = [];
  if (typeof state.time !== 'number') state.time = 0;
  if (typeof state.kills !== 'number') state.kills = 0;
  if (typeof state.waveIndex !== 'number') state.waveIndex = 0;

  const srcArena = safeRaw.arena || state.arena || DEFAULT_ARENA;
  const arena = {
    w: srcArena.w ?? DEFAULT_ARENA.w,
    h: srcArena.h ?? DEFAULT_ARENA.h,
    wallPad: srcArena.wallPad ?? DEFAULT_ARENA.wallPad,
    pillars: Array.isArray(srcArena.pillars) ? srcArena.pillars : DEFAULT_ARENA.pillars
  };

  const rawSpawnText = typeof safeRaw.spawnText === 'function' ? safeRaw.spawnText : null;
  const rawSpawnPixels = typeof safeRaw.spawnPixels === 'function' ? safeRaw.spawnPixels : null;
  const rawDamagePlayer = typeof safeRaw.damagePlayer === 'function' ? safeRaw.damagePlayer : null;
  const rawKillEnemy = typeof safeRaw.killEnemy === 'function' ? safeRaw.killEnemy : null;
  const rawDamageEnemy = typeof safeRaw.damageEnemy === 'function' ? safeRaw.damageEnemy : null;

  const nctx = {
    __isNormalizedEnemyCtx: true,
    raw: safeRaw,
    state,
    arena,
    sfx: safeRaw.sfx || null,
    atlas: safeRaw.atlas || null,
    ui: safeRaw.ui || null,
    _rawSpawnText: rawSpawnText,
    _rawDamagePlayer: rawDamagePlayer,
    _rawKillEnemy: rawKillEnemy,
    _rawDamageEnemy: rawDamageEnemy,
    addShake:
      typeof safeRaw.addShake === 'function'
        ? safeRaw.addShake
        : (amount) => {
            state.shake = Math.max(state.shake || 0, Math.min(6, amount));
          },
    addHitstop:
      typeof safeRaw.addHitstop === 'function'
        ? safeRaw.addHitstop
        : (duration) => {
            state.hitstop = Math.max(state.hitstop || 0, duration);
          },
    stampPixelBlood:
      typeof safeRaw.stampPixelBlood === 'function' ? safeRaw.stampPixelBlood : () => {},
    spawnPixels: (x, y, count, color, speed = 150, angleCenter = null, spread = Math.PI) => {
      if (rawSpawnPixels) {
        rawSpawnPixels(x, y, count, color, speed, angleCenter, spread);
      } else {
        defaultSpawnPixels(state, x, y, count, color, speed, angleCenter, spread);
      }
    },
    spawnText: (x, y, text, color = '#f2eadf', size = 12) => {
      emitArenaPopup(nctx, x, y, text, color, size);
    },
    spawnPickup: (itemId, rawX, rawY, customLife = null, ownerOpts = null) =>
      spawnSustainPickup(nctx, itemId, rawX, rawY, customLife, ownerOpts),
    collectPickup: (pickup, collector = null) =>
      collectSustainPickup(nctx, pickup, collector),
    killEnemy: (enemy) => {
      if (rawKillEnemy) {
        rawKillEnemy(enemy);
        handleEnemyDeathEffects(nctx, enemy);
      } else {
        defaultKillEnemy(nctx, enemy);
      }
    },
    damagePlayer: (targetOrAmount, ...rest) => {
      if (targetOrAmount && typeof targetOrAmount === 'object') {
        return applyDamageToPlayer(nctx, targetOrAmount, ...rest);
      }
      const fallbackTarget = getLivingPlayers(nctx)[0] || null;
      return applyDamageToPlayer(nctx, fallbackTarget, targetOrAmount, ...rest);
    }
  };

  return nctx;
}

export const REVIVE_RING_RADIUS = 64;
export const REVIVE_SOLO_SECONDS = 2.0;
export const REVIVE_DUO_SECONDS = 1.3;
export const REVIVE_DECAY_PER_SEC = 0.25;
export const REVIVE_HP_FRACTION = 0.40;
export const REVIVE_MERCY_IFRAMES = 1.2;
export const WAVE_CLEAR_RESPAWN_HP_FRACTION = 0.30;

const EMPTY_PLAYERS = Object.freeze([]);

export function getActivePartyPlayers(ctx) {
  const state = ctx && ctx.__isNormalizedEnemyCtx ? ctx.state : normalizeCtx(ctx).state;
  const players = state.players;
  if (!Array.isArray(players) || players.length === 0) return EMPTY_PLAYERS;

  let cache = state._partyPlayersCache;
  if (cache && state._partyPlayersSrc === players) {
    let cIdx = 0;
    let match = true;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p && p.connected !== false) {
        if (cache[cIdx] !== p) {
          match = false;
          break;
        }
        cIdx++;
      }
    }
    if (match && cIdx === cache.length) return cache;
  }

  cache = [];
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p && p.connected !== false) cache.push(p);
  }
  state._partyPlayersSrc = players;
  state._partyPlayersCache = cache;
  return cache;
}

export function getLivingPlayers(ctx) {
  const state = ctx && ctx.__isNormalizedEnemyCtx ? ctx.state : normalizeCtx(ctx).state;
  const players = state.players;
  if (!Array.isArray(players) || players.length === 0) return EMPTY_PLAYERS;

  let cache = state._livingPlayersCache;
  if (cache && state._livingPlayersSrc === players) {
    let cIdx = 0;
    let match = true;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p && p.connected !== false && !p.downed && p.hp > 0) {
        if (cache[cIdx] !== p) {
          match = false;
          break;
        }
        cIdx++;
      }
    }
    if (match && cIdx === cache.length) return cache;
  }

  cache = [];
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p && p.connected !== false && !p.downed && p.hp > 0) cache.push(p);
  }
  state._livingPlayersSrc = players;
  state._livingPlayersCache = cache;
  return cache;
}

export function dropAggroOnPlayer(ctx, targetPlayer) {
  if (!targetPlayer) return;
  const nctx = normalizeCtx(ctx);
  const director = getSquadDirector(nctx);
  const tKey = director.getPlayerKey(targetPlayer);

  for (const e of nctx.state.enemies) {
    if (!e || e.dead) continue;
    if (
      e.currentTarget === targetPlayer ||
      (targetPlayer.id !== undefined &&
        targetPlayer.id !== null &&
        e.targetPlayerId === targetPlayer.id)
    ) {
      e.currentTarget = null;
      e.targetPlayerId = null;
    }
    if (tKey && e.threatByPlayer && typeof e.threatByPlayer === 'object') {
      delete e.threatByPlayer[tKey];
    }
  }
}

export function isFullPartyWipe(ctx) {
  const party = getActivePartyPlayers(ctx);
  if (party.length === 0) return false;
  return party.every((p) => Boolean(p.downed || p.hp <= 0));
}

export function updateDownedPlayersAndRevives(ctx, dt, onRevived = null) {
  if (!(dt > 0)) return [];
  const nctx = normalizeCtx(ctx);
  const party = getActivePartyPlayers(nctx);
  if (party.length <= 1) return [];

  const living = party.filter((p) => !p.downed && p.hp > 0);
  if (living.length === 0) return [];

  const revivedNow = [];
  for (const p of party) {
    if (!p.downed && p.hp > 0) {
      p.reviveProgress = 0;
      p.reviveRescuers = 0;
      continue;
    }

    p.downed = true;
    p.hp = 0;

    let rescuers = 0;
    for (const r of living) {
      if (r === p) continue;
      if (Math.hypot(r.x - p.x, r.y - p.y) <= REVIVE_RING_RADIUS) {
        rescuers++;
      }
    }

    p.reviveRescuers = rescuers;
    const prevProg = Number(p.reviveProgress) || 0;
    let nextProg = prevProg;

    if (rescuers >= 2) {
      nextProg = prevProg + dt / REVIVE_DUO_SECONDS;
    } else if (rescuers === 1) {
      nextProg = prevProg + dt / REVIVE_SOLO_SECONDS;
    } else if (prevProg > 0) {
      nextProg = Math.max(0, prevProg - dt * REVIVE_DECAY_PER_SEC);
    }

    if (nextProg >= 1.0) {
      const maxHp = Math.max(1, Math.round(p.maxHp || 100));
      const reviveHp = Math.max(1, Math.round(maxHp * REVIVE_HP_FRACTION));
      p.downed = false;
      p.hp = reviveHp;
      p.hpTrail = reviveHp;
      p.reviveProgress = 0;
      p.reviveRescuers = 0;
      p.iframes = Math.max(p.iframes || 0, REVIVE_MERCY_IFRAMES);
      p.shieldLockoutTimer = 0;
      p.shieldEndurance = Math.max(p.shieldEndurance || 0, 50);
      nctx.spawnPixels(p.x, p.y - 8, 14, '#7df4a8', 180);
      emitArenaPopup(nctx, p.x, p.y - 24, `+${reviveHp} HP`, '#7df4a8', 13);
      revivedNow.push(p);
      if (typeof onRevived === 'function') {
        onRevived(p, reviveHp, false);
      }
    } else {
      p.reviveProgress = clamp(nextProg, 0, 1);
    }
  }

  return revivedNow;
}

export function respawnDownedPlayersOnWaveClear(ctx, onRevived = null) {
  const nctx = normalizeCtx(ctx);
  const party = getActivePartyPlayers(nctx);
  const revivedNow = [];

  for (const p of party) {
    if (!p.downed && p.hp > 0) continue;
    const maxHp = Math.max(1, Math.round(p.maxHp || 100));
    const respawnHp = Math.max(1, Math.round(maxHp * WAVE_CLEAR_RESPAWN_HP_FRACTION));
    p.downed = false;
    p.hp = respawnHp;
    p.hpTrail = respawnHp;
    p.reviveProgress = 0;
    p.reviveRescuers = 0;
    p.iframes = Math.max(p.iframes || 0, REVIVE_MERCY_IFRAMES);
    p.shieldLockoutTimer = 0;
    p.shieldEndurance = Math.max(p.shieldEndurance || 0, 50);
    nctx.spawnPixels(p.x, p.y - 8, 12, '#7df4a8', 165);
    emitArenaPopup(nctx, p.x, p.y - 24, `+${respawnHp} HP`, '#7df4a8', 12);
    revivedNow.push(p);
    if (typeof onRevived === 'function') {
      onRevived(p, respawnHp, true);
    }
  }

  return revivedNow;
}

export function applyDamageToPlayer(ctx, targetEnt, amount, srcX, srcY, opts = {}) {
  if (!targetEnt || targetEnt.downed || targetEnt.hp <= 0) return false;
  const nctx = normalizeCtx(ctx);
  const dmg = Math.max(0, Math.round(amount));

  if (nctx._rawDamagePlayer) {
    if (detectExpectsTargetFirst(nctx._rawDamagePlayer)) {
      return nctx._rawDamagePlayer(targetEnt, dmg, srcX, srcY, opts);
    }
    const mergedOpts =
      opts && typeof opts === 'object'
        ? { ...opts, targetPlayer: targetEnt }
        : { canParry: Boolean(opts), targetPlayer: targetEnt };
    return nctx._rawDamagePlayer(dmg, srcX, srcY, mergedOpts);
  }

  // Standalone headless fallback damage resolution
  if ((targetEnt.dashTimer || 0) > 0 && (targetEnt.iframes || 0) > 0) return false;

  const canParry = opts?.canParry !== false && !opts?.unblockable;
  const canShield = opts?.canShield !== false && !opts?.unblockable;
  const attacker = opts?.attacker || null;

  if (canParry && ((targetEnt.shieldPowerWindow || 0) > 0 || (targetEnt.parryDeflectGrace || 0) > 0)) {
    nctx.sfx?.parry?.();
    targetEnt.empowered = true;
    targetEnt.iframes = Math.max(targetEnt.iframes || 0, 0.28);
    if (attacker && (!attacker.isBoss || (attacker.staggerImmuneTimer || 0) <= 0)) {
      attacker.aiState = 'stagger';
      attacker.staggerTimer =
        attacker.parryStaggerDuration ||
        (attacker.isBoss ? 1.4 : attacker.type === 'wraith' ? 2.6 : 2.1);
      attacker.parryable = false;
      attacker.isBullCharging = false;
      attacker.chainsLeft = 0;
      attacker.hitDone = true;
      getSquadDirector(nctx).releaseAttackToken(attacker);
    }
    nctx.spawnPixels((targetEnt.x + srcX) * 0.5, (targetEnt.y + srcY) * 0.5, 8, '#7df4ff', 195);
    return false;
  }

  let hpDmg = dmg;
  if (opts?.unblockable && targetEnt.shieldActive) {
    targetEnt.shieldActive = false;
    targetEnt.shieldEndurance = 0;
    targetEnt.shieldLockoutTimer = 4.0;
    nctx.sfx?.shieldBreak?.();
  } else if (canShield && targetEnt.shieldActive && (targetEnt.shieldEndurance || 0) > 0) {
    if (targetEnt.shieldEndurance < dmg) {
      // Guard break: shield shatters and the FULL hit lands!
      targetEnt.shieldActive = false;
      targetEnt.shieldEndurance = 0;
      targetEnt.shieldLockoutTimer = 4.0;
      nctx.sfx?.shieldBreak?.();
      hpDmg = dmg;
    } else {
      targetEnt.shieldEndurance = Math.max(0, targetEnt.shieldEndurance - dmg);
      nctx.sfx?.shieldBlock?.(dmg >= 40);
      if (targetEnt.shieldEndurance <= 0) {
        targetEnt.shieldActive = false;
        targetEnt.shieldLockoutTimer = 4.0;
        targetEnt.iframes = Math.max(targetEnt.iframes || 0, 0.25);
        nctx.sfx?.shieldBreak?.();
      }
      return false;
    }
  }

  if ((targetEnt.iframes || 0) > 0) return false;

  targetEnt.hp = Math.max(0, targetEnt.hp - hpDmg);
  if (typeof targetEnt.damageTakenTotal === 'number') {
    targetEnt.damageTakenTotal += hpDmg;
  }
  targetEnt.iframes = 0.22;
  targetEnt.hurtFlash = 0.24;
  if (opts?.effect === 'slow' || opts?.effect === 'poison') {
    applyPlayerStatusEffect(targetEnt, opts.effect, opts);
  }
  if (hpDmg > 0) {
    const popCol =
      opts?.unblockable
        ? '#f7d884'
        : opts?.effect === 'poison'
        ? '#7ae858'
        : opts?.effect === 'slow'
        ? '#c79bff'
        : '#ff4f6d';
    emitArenaPopup(
      nctx,
      targetEnt.x,
      targetEnt.y - 14,
      `-${hpDmg}`,
      popCol,
      hpDmg >= 45 ? 14 : 12
    );
  }
  const kbAng = Math.atan2(targetEnt.y - srcY, targetEnt.x - srcX);
  const kbMag = hpDmg >= 45 ? 270 : 225;
  if (typeof targetEnt.vx === 'number') targetEnt.vx += Math.cos(kbAng) * kbMag;
  if (typeof targetEnt.vy === 'number') targetEnt.vy += Math.sin(kbAng) * kbMag;
  if (targetEnt.hp <= 0) {
    targetEnt.hp = 0;
    targetEnt.downed = true;
    targetEnt.reviveProgress = 0;
    targetEnt.reviveRescuers = 0;
    targetEnt.shieldActive = false;
    dropAggroOnPlayer(nctx, targetEnt);
  }
  return true;
}

function defaultKillEnemy(nctx, enemy) {
  if (!enemy || enemy.dead) return;
  enemy.dead = true;
  nctx.state.kills = (nctx.state.kills || 0) + 1;
  nctx.stampPixelBlood(enemy.x, enemy.y, enemy.isBoss ? 10 : 4);
  nctx.spawnPixels(
    enemy.x,
    enemy.y - 8,
    enemy.isBoss ? 22 : 9,
    '#e02443',
    enemy.isBoss ? 240 : 165
  );
  handleEnemyDeathEffects(nctx, enemy);
  if (enemy.isBoss) {
    nctx.sfx?.bossSlam?.();
    nctx.addHitstop(0.11);
    nctx.addShake(6);
    const anyLivingBoss = nctx.state.enemies.some(
      (o) => o && o !== enemy && !o.dead && o.hp > 0 && o.isBoss
    );
    if (!anyLivingBoss) {
      nctx.ui?.bossHud?.classList?.add?.('hidden');
    }
  } else {
    nctx.addHitstop(0.022);
  }
}

// ----------------------------------------------------------------------------
// 4. SMOOTH TANGENTIAL CORNER-SLIDING OBSTACLE PHYSICS
// ----------------------------------------------------------------------------
export function resolveArenaBoundsAndPillars(ent, arena = DEFAULT_ARENA) {
  const effArena = arena || DEFAULT_ARENA;
  const r = ent.radius || 14;
  const pad = effArena.wallPad ?? 56;
  const minX = pad + r;
  const maxX = effArena.w - pad - r;
  const minY = pad + r;
  const maxY = effArena.h - pad - r;

  let hitWall = false;
  let wallNormalX = 0;
  let wallNormalY = 0;

  if (ent.x < minX) {
    ent.x = minX;
    hitWall = true;
    wallNormalX = 1;
    if (typeof ent.vx === 'number' && ent.vx < 0) ent.vx = 0;
    if (typeof ent.moveVelX === 'number' && ent.moveVelX < 0) ent.moveVelX = 0;
  } else if (ent.x > maxX) {
    ent.x = maxX;
    hitWall = true;
    wallNormalX = -1;
    if (typeof ent.vx === 'number' && ent.vx > 0) ent.vx = 0;
    if (typeof ent.moveVelX === 'number' && ent.moveVelX > 0) ent.moveVelX = 0;
  }

  if (ent.y < minY) {
    ent.y = minY;
    hitWall = true;
    wallNormalY = 1;
    if (typeof ent.vy === 'number' && ent.vy < 0) ent.vy = 0;
    if (typeof ent.moveVelY === 'number' && ent.moveVelY < 0) ent.moveVelY = 0;
  } else if (ent.y > maxY) {
    ent.y = maxY;
    hitWall = true;
    wallNormalY = -1;
    if (typeof ent.vy === 'number' && ent.vy > 0) ent.vy = 0;
    if (typeof ent.moveVelY === 'number' && ent.moveVelY > 0) ent.moveVelY = 0;
  }

  const result = {
    hitPillar: false,
    pillar: null,
    normalX: 0,
    normalY: 0,
    impactDot: 0,
    hitWall,
    wallNormalX,
    wallNormalY
  };

  if ((ent.z || 0) > 20) {
    return result;
  }

  const pillars = effArena.pillars || DEFAULT_ARENA.pillars;
  for (const pil of pillars) {
    const dx = ent.x - pil.x;
    const dy = ent.y - pil.y;
    const dist = Math.hypot(dx, dy);
    const minD = r + pil.r;

    if (dist < minD) {
      let nx = 1;
      let ny = 0;
      if (dist > 1e-6) {
        nx = dx / dist;
        ny = dy / dist;
      } else {
        const avx = (ent.vx || 0) + (ent.moveVelX || 0) + (ent._approachVx || 0);
        const avy = (ent.vy || 0) + (ent.moveVelY || 0) + (ent._approachVy || 0);
        const aLen = Math.hypot(avx, avy);
        if (aLen > 1e-6) {
          nx = -avx / aLen;
          ny = -avy / aLen;
        }
      }

      // Push cleanly onto circular tangent boundary
      ent.x = pil.x + nx * minD;
      ent.y = pil.y + ny * minD;

      const vx = typeof ent.vx === 'number' ? ent.vx : 0;
      const vy = typeof ent.vy === 'number' ? ent.vy : 0;
      const mvx = typeof ent.moveVelX === 'number' ? ent.moveVelX : 0;
      const mvy = typeof ent.moveVelY === 'number' ? ent.moveVelY : 0;

      let tvx = vx + mvx;
      let tvy = vy + mvy;
      if (Math.hypot(tvx, tvy) <= 1e-5 && (ent._approachVx || ent._approachVy)) {
        tvx = ent._approachVx || 0;
        tvy = ent._approachVy || 0;
      }

      const speed = Math.hypot(tvx, tvy);
      const tvn = tvx * nx + tvy * ny;
      const impactDot = speed > 1e-5 && tvn < 0 ? clamp(-tvn / speed, 0, 1) : 0;

      const vn = vx * nx + vy * ny;
      if (vn < 0 && typeof ent.vx === 'number' && typeof ent.vy === 'number') {
        ent.vx -= vn * nx;
        ent.vy -= vn * ny;
      }

      const mvn = mvx * nx + mvy * ny;
      if (mvn < 0 && typeof ent.moveVelX === 'number' && typeof ent.moveVelY === 'number') {
        ent.moveVelX -= mvn * nx;
        ent.moveVelY -= mvn * ny;
      }

      if (!result.hitPillar || impactDot >= result.impactDot) {
        result.hitPillar = true;
        result.pillar = pil;
        result.normalX = nx;
        result.normalY = ny;
        result.impactDot = impactDot;
      }
    }
  }

  if (result.hitPillar) {
    ent.x = clamp(ent.x, minX, maxX);
    ent.y = clamp(ent.y, minY, maxY);
  }

  return result;
}

export function moveAndSlideEntity(ent, dx, dy, arena = DEFAULT_ARENA) {
  const effArena = arena || DEFAULT_ARENA;
  const totalStep = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.min(16, Math.ceil(totalStep / 6)));

  let remX = dx;
  let remY = dy;

  ent._approachVx = dx;
  ent._approachVy = dy;

  const aggregate = {
    hitPillar: false,
    pillar: null,
    normalX: 0,
    normalY: 0,
    impactDot: 0,
    hitWall: false,
    wallNormalX: 0,
    wallNormalY: 0
  };

  for (let i = 0; i < steps; i++) {
    const stepsLeft = steps - i;
    const stepX = remX / stepsLeft;
    const stepY = remY / stepsLeft;
    remX -= stepX;
    remY -= stepY;

    ent.x += stepX;
    ent.y += stepY;

    const res = resolveArenaBoundsAndPillars(ent, effArena);

    if (res.hitWall) {
      aggregate.hitWall = true;
      if (res.wallNormalX !== 0) {
        aggregate.wallNormalX = res.wallNormalX;
        if (remX * res.wallNormalX < 0) remX = 0;
      }
      if (res.wallNormalY !== 0) {
        aggregate.wallNormalY = res.wallNormalY;
        if (remY * res.wallNormalY < 0) remY = 0;
      }
    }

    if (res.hitPillar) {
      if (!aggregate.hitPillar || res.impactDot > aggregate.impactDot) {
        aggregate.hitPillar = true;
        aggregate.pillar = res.pillar;
        aggregate.normalX = res.normalX;
        aggregate.normalY = res.normalY;
        aggregate.impactDot = res.impactDot;
      }
      // Project remaining displacement smoothly along circular pillar tangent
      const rn = remX * res.normalX + remY * res.normalY;
      if (rn < 0) {
        remX -= rn * res.normalX;
        remY -= rn * res.normalY;
      }
    }
  }

  delete ent._approachVx;
  delete ent._approachVy;
  return aggregate;
}

// ----------------------------------------------------------------------------
// 5. LINE-OF-SIGHT & 1:1 MULTI-PLAYER GEOMETRIC HURTBOX PRIMITIVES
// ----------------------------------------------------------------------------
export function hasLineOfSight(x0, y0, x1, y1, arena = DEFAULT_ARENA, clearance = 0) {
  const effArena = arena || DEFAULT_ARENA;
  const pillars = effArena.pillars || DEFAULT_ARENA.pillars;
  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = vx * vx + vy * vy;
  const extra = Math.max(0, clearance);

  for (const pil of pillars) {
    const effR = pil.r + extra;
    if (lenSq < 1e-8) {
      if (Math.hypot(x0 - pil.x, y0 - pil.y) < effR) return false;
      continue;
    }
    const t = clamp(((pil.x - x0) * vx + (pil.y - y0) * vy) / lenSq, 0, 1);
    const cx = x0 + t * vx;
    const cy = y0 + t * vy;
    if (Math.hypot(pil.x - cx, pil.y - cy) < effR) {
      return false;
    }
  }
  return true;
}

function raycastArenaAndPillars(
  ox,
  oy,
  angle,
  maxLen,
  arena = DEFAULT_ARENA,
  boltRadius = 8
) {
  const effArena = arena || DEFAULT_ARENA;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let bestLen = Math.max(0, Number(maxLen) || 0);
  let hitPillar = false;
  let hitPillarRef = null;

  const pad = effArena.wallPad ?? 56;
  const minX = pad;
  const maxX = effArena.w - pad;
  const minY = pad;
  const maxY = effArena.h - pad;

  if (dx > 1e-6) {
    const tx = (maxX - ox) / dx;
    if (tx >= 0 && tx < bestLen) bestLen = tx;
  } else if (dx < -1e-6) {
    const tx = (minX - ox) / dx;
    if (tx >= 0 && tx < bestLen) bestLen = tx;
  }

  if (dy > 1e-6) {
    const ty = (maxY - oy) / dy;
    if (ty >= 0 && ty < bestLen) bestLen = ty;
  } else if (dy < -1e-6) {
    const ty = (minY - oy) / dy;
    if (ty >= 0 && ty < bestLen) bestLen = ty;
  }

  const extra = Math.max(0, Number(boltRadius) || 0) * 0.6;
  const pillars = effArena.pillars || DEFAULT_ARENA.pillars;
  for (const pil of pillars) {
    const effR = pil.r + extra;
    const fx = pil.x - ox;
    const fy = pil.y - oy;
    const distSq = fx * fx + fy * fy;
    const rSq = effR * effR;

    if (distSq <= rSq) {
      bestLen = 0;
      hitPillar = true;
      hitPillarRef = pil;
      break;
    }

    const proj = fx * dx + fy * dy;
    if (proj < 0) continue;

    const perpSq = distSq - proj * proj;
    if (perpSq >= rSq) continue;

    const thc = Math.sqrt(Math.max(0, rSq - perpSq));
    const tHit = proj - thc;
    if (tHit >= 0 && tHit < bestLen) {
      bestLen = tHit;
      hitPillar = true;
      hitPillarRef = pil;
    }
  }

  return {
    length: bestLen,
    hitPillar,
    pillar: hitPillarRef,
    endX: ox + dx * bestLen,
    endY: oy + dy * bestLen
  };
}

export function computePillarClippedRayLength(
  ox,
  oy,
  angle,
  maxLen,
  arena = DEFAULT_ARENA,
  boltRadius = 8
) {
  return raycastArenaAndPillars(ox, oy, angle, maxLen, arena, boltRadius).length;
}

export function isEntityInCone(ent, ox, oy, angle, maxRadius, halfAngle, pad = null) {
  if (!ent) return false;
  const effPad =
    pad !== null && pad !== undefined ? Number(pad) : (ent.radius ?? 14);
  const dx = ent.x - ox;
  const dy = ent.y - oy;
  const dist = Math.hypot(dx, dy);
  if (dist > maxRadius + effPad) return false;
  if (dist <= Math.max(0, effPad) + 6) return true;
  const diff = Math.abs(normAngle(Math.atan2(dy, dx) - angle));
  const bodySpan = effPad > 0 && dist > 1e-4 ? Math.asin(clamp(effPad / dist, 0, 0.95)) : 0;
  return diff <= halfAngle + bodySpan;
}

export function isEntityInOrientedBox(
  ent,
  ox,
  oy,
  angle,
  length,
  halfWidth,
  backOffset = 0,
  pad = null
) {
  if (!ent) return false;
  const effPad =
    pad !== null && pad !== undefined ? Number(pad) : (ent.radius ?? 14);
  const dx = ent.x - ox;
  const dy = ent.y - oy;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const fwd = dx * c + dy * s;
  const lat = Math.abs(-dx * s + dy * c);
  return fwd >= -backOffset - effPad && fwd <= length + effPad && lat <= halfWidth + effPad;
}

export function isEntityInRing(ent, cx, cy, innerR, outerR, pad = null) {
  if (!ent) return false;
  const effPad =
    pad !== null && pad !== undefined ? Number(pad) : (ent.radius ?? 14);
  const d = Math.hypot(ent.x - cx, ent.y - cy);
  return d >= Math.max(0, innerR - effPad) && d <= outerR + effPad;
}

export function getEnemyRole(typeOrEnemy) {
  const type = typeof typeOrEnemy === 'string' ? typeOrEnemy : typeOrEnemy?.type;
  if (!type) return null;
  if (typeof typeOrEnemy === 'object' && typeOrEnemy && typeOrEnemy.role) {
    return typeOrEnemy.role;
  }
  return ARCHETYPE_DEFS[type]?.role || null;
}

export function isEntityInCircle(ent, cx, cy, radius, pad = null) {
  if (!ent) return false;
  const effPad =
    pad !== null && pad !== undefined ? Number(pad) : (ent.radius ?? 14);
  return Math.hypot(ent.x - cx, ent.y - cy) <= radius + effPad;
}

// Single source of truth for the 5 distinct telegraphed melee attack geometries:
// lunge (narrow piercing OBB), wide_sweep (broad sector arc), ground_slam (circle AoE),
// multi_combo (2-3 beat alternating slash cone), charge (long wide bull-rush OBB lane).
// All 5 melee attacks are parryable and shieldable under the existing 6-frame parry & guard-break rules.
export function getMeleeAttackShape(e) {
  if (!e) return null;
  const st = String(e.aiState || '');
  let atk = e.meleeAttackType || '';
  if (!atk) {
    if (st === 'slam_windup' || st === 'slam_strike') atk = 'ground_slam';
    else if (st === 'sweep_windup' || st === 'sweep_strike' || st === 'cleave_windup' || st === 'cleave_strike') atk = 'wide_sweep';
    else if (st === 'combo_windup' || st === 'combo_strike') atk = 'multi_combo';
    else if (st === 'charge_windup' || st === 'charge_strike' || (e.type === 'knight' && (st === 'windup' || st === 'strike'))) atk = 'charge';
    else if (st === 'lunge_windup' || st === 'lunge_strike' || st === 'bash_windup' || st === 'bash_strike' || st === 'thrust1_windup' || st === 'thrust1_strike' || st === 'thrust2_windup' || st === 'thrust2_strike' || st === 'thrust3_windup' || st === 'thrust3_strike') atk = 'lunge';
    else return null;
  }

  const isStriking = st.includes('strike') || st.endsWith('_act');
  const useLock = Boolean(isStriking || e.telegraphLocked || (e.aiTimer || 0) <= (e.lockDuration || 0.32));
  const ox = useLock && typeof e.lockX === 'number' ? e.lockX : e.x;
  const oy = useLock && typeof e.lockY === 'number' ? e.lockY : e.y;
  const angle = Number.isFinite(e.strikeAngle) ? e.strikeAngle : (e.facing || 1) >= 0 ? 0 : Math.PI;

  if (atk === 'lunge') {
    let length = 88;
    let halfWidth = 15;
    if (e.type === 'wraith') {
      length = 88;
      halfWidth = 14;
    } else if (e.type === 'shieldbearer') {
      length = 84;
      halfWidth = 20;
    } else if (e.type === 'lancer') {
      length = 142;
      halfWidth = 16;
    }
    return {
      attackType: 'lunge',
      shape: 'obb',
      ox,
      oy,
      angle,
      length,
      halfWidth,
      backOffset: 0,
      parryable: true
    };
  }

  if (atk === 'wide_sweep') {
    let radius = 112;
    let halfAngle = (72 * Math.PI) / 180; // 144° broad sweep
    if (e.type === 'flagellant') {
      radius = 104;
      halfAngle = (88 * Math.PI) / 180; // 176° chain sweep
    } else if (e.type === 'executioner') {
      radius = 116;
      halfAngle = Math.PI * 0.5; // 180° cleaver sweep
    }
    return {
      attackType: 'wide_sweep',
      shape: 'cone',
      ox,
      oy,
      angle,
      radius,
      halfAngle,
      sweepDir: e.sweepDir === -1 ? -1 : 1,
      parryable: true
    };
  }

  if (atk === 'ground_slam') {
    const offset = e.type === 'midboss_gatekeeper' ? 40 : 36;
    const radius = e.type === 'midboss_gatekeeper' ? 96 : 82;
    return {
      attackType: 'ground_slam',
      shape: 'circle',
      ox,
      oy,
      angle,
      offset,
      cx: ox + Math.cos(angle) * offset,
      cy: oy + Math.sin(angle) * offset,
      radius,
      parryable: true
    };
  }

  if (atk === 'multi_combo') {
    const step = Math.max(1, Math.trunc(e.meleeComboStep || 1));
    const total = Math.max(step, Math.trunc(e.meleeComboTotal || 3));
    const isFinisher = step >= total;
    let radius = isFinisher ? 90 : 78;
    let halfAngle = isFinisher ? 0.74 : 0.60;
    if (e.type === 'wraith') {
      radius = isFinisher ? 92 : 80;
      halfAngle = isFinisher ? 0.74 : 0.60;
    } else if (e.type === 'ghoul') {
      radius = isFinisher ? 86 : 76;
      halfAngle = isFinisher ? 0.72 : 0.58;
    } else if (e.type === 'lancer') {
      radius = isFinisher ? 118 : 104;
      halfAngle = isFinisher ? 0.56 : 0.44;
    }
    return {
      attackType: 'multi_combo',
      shape: 'cone',
      ox,
      oy,
      angle,
      radius,
      halfAngle,
      step,
      total,
      isFinisher,
      parryable: true
    };
  }

  if (atk === 'charge') {
    let length = 204;
    let halfWidth = 22;
    if (e.type === 'midboss_gatekeeper') {
      length = 245;
      halfWidth = 26;
    } else if (e.type === 'boss_warden') {
      length = 265;
      halfWidth = 28;
    }
    return {
      attackType: 'charge',
      shape: 'obb',
      ox,
      oy,
      angle,
      length,
      halfWidth,
      backOffset: 0,
      parryable: true
    };
  }

  return null;
}

export function isEntityInMeleeAttackShape(ent, shape, reachLimit = null, pad = null) {
  if (!ent || !shape) return false;
  if (shape.shape === 'obb') {
    const effLen =
      reachLimit !== null && reachLimit !== undefined
        ? clamp(reachLimit, 24, shape.length)
        : shape.length;
    return isEntityInOrientedBox(
      ent,
      shape.ox,
      shape.oy,
      shape.angle,
      effLen,
      shape.halfWidth,
      shape.backOffset || 0,
      pad
    );
  }
  if (shape.shape === 'cone') {
    return isEntityInCone(
      ent,
      shape.ox,
      shape.oy,
      shape.angle,
      shape.radius,
      shape.halfAngle,
      pad
    );
  }
  if (shape.shape === 'circle') {
    return isEntityInCircle(ent, shape.cx, shape.cy, shape.radius, pad);
  }
  return false;
}

// ----------------------------------------------------------------------------
// 6. 300-450MS HARD-LOCKED TELEGRAPH HELPERS
// ----------------------------------------------------------------------------
function snapshotWindupGeometry(enemy) {
  enemy._frozenLockX = enemy.lockX ?? enemy.x;
  enemy._frozenLockY = enemy.lockY ?? enemy.y;
  enemy._frozenAnchorX = enemy.anchorX ?? enemy.x;
  enemy._frozenAnchorY = enemy.anchorY ?? enemy.y;
  enemy._frozenStrikeAngle = enemy.strikeAngle ?? 0;
  enemy._frozenSafeAngle = enemy.safeAngle ?? 0;
  enemy._frozenTargetX = enemy.targetX ?? enemy.x;
  enemy._frozenTargetY = enemy.targetY ?? enemy.y;
  enemy._frozenLeapTargetX = enemy.leapTargetX ?? enemy.x;
  enemy._frozenLeapTargetY = enemy.leapTargetY ?? enemy.y;
}

function restoreFrozenWindupGeometry(enemy) {
  if (enemy._frozenLockX !== undefined) enemy.lockX = enemy._frozenLockX;
  if (enemy._frozenLockY !== undefined) enemy.lockY = enemy._frozenLockY;
  if (enemy._frozenAnchorX !== undefined) enemy.anchorX = enemy._frozenAnchorX;
  if (enemy._frozenAnchorY !== undefined) enemy.anchorY = enemy._frozenAnchorY;
  if (enemy._frozenStrikeAngle !== undefined) enemy.strikeAngle = enemy._frozenStrikeAngle;
  if (enemy._frozenSafeAngle !== undefined) enemy.safeAngle = enemy._frozenSafeAngle;
  if (enemy._frozenTargetX !== undefined) enemy.targetX = enemy._frozenTargetX;
  if (enemy._frozenTargetY !== undefined) enemy.targetY = enemy._frozenTargetY;
  if (enemy._frozenLeapTargetX !== undefined) enemy.leapTargetX = enemy._frozenLeapTargetX;
  if (enemy._frozenLeapTargetY !== undefined) enemy.leapTargetY = enemy._frozenLeapTargetY;
}

export function beginWindup(enemy, windupDuration, lockDuration = null) {
  const lockDur = clamp(
    lockDuration !== null && lockDuration !== undefined ? lockDuration : windupDuration * 0.5,
    0.30,
    0.45
  );
  const totalDur = Math.max(windupDuration, lockDur);
  enemy.windupDuration = totalDur;
  enemy.lockDuration = lockDur;
  enemy.aiTimer = totalDur;
  enemy.telegraphLocked = false;
  enemy.lockX = enemy.x;
  enemy.lockY = enemy.y;
  snapshotWindupGeometry(enemy);
  enemy.hitDone = false;
  if (enemy.hitTargets instanceof Set) {
    enemy.hitTargets.clear();
  } else {
    enemy.hitTargets = new Set();
  }
}

export function updateWindupLock(enemy, dt, trackFn = null, onLockFn = null) {
  const lockDur = clamp(
    typeof enemy.lockDuration === 'number'
      ? enemy.lockDuration
      : (enemy.windupDuration || 0.6) * 0.5,
    0.30,
    0.45
  );
  enemy.lockDuration = lockDur;

  if (dt > 0) {
    enemy.aiTimer -= dt;
  }

  if (!enemy.telegraphLocked && enemy.aiTimer > lockDur) {
    enemy.telegraphLocked = false;
    if (typeof trackFn === 'function') {
      trackFn(enemy, dt);
    }
    enemy.lockX = enemy.x;
    enemy.lockY = enemy.y;
    snapshotWindupGeometry(enemy);
  } else {
    if (!enemy.telegraphLocked) {
      enemy.telegraphLocked = true;
      enemy.lockX = enemy.x;
      enemy.lockY = enemy.y;
      snapshotWindupGeometry(enemy);
      if (typeof onLockFn === 'function') {
        onLockFn(enemy);
      }
      snapshotWindupGeometry(enemy);
    } else {
      // Zero rotation, anchor, safe-pocket, or target drift during the 300-450ms lock window
      restoreFrozenWindupGeometry(enemy);
    }
  }

  return {
    locked: enemy.telegraphLocked,
    finished: enemy.aiTimer <= 0,
    remaining: enemy.aiTimer
  };
}

// ----------------------------------------------------------------------------
// 7. CO-OP SQUAD DIRECTOR (MULTI-TARGET AGGRO, SURROUND RINGS & TOKEN GOVERNOR)
// ----------------------------------------------------------------------------
const SURROUND_RING_SPECS = Object.freeze({
  inner: Object.freeze({ slots: 8, radius: 60, phase: 0 }),
  mid: Object.freeze({ slots: 8, radius: 102, phase: Math.PI / 8 }),
  outer: Object.freeze({ slots: 10, radius: 255, phase: Math.PI / 10 })
});

export class SquadDirector {
  constructor() {
    this.playerKinematics = new Map();
    this.lastMeleeWindupByTarget = new Map();
    this.anonPlayerKeys = new WeakMap();
    this.anonSeq = 0;
    this.activeTokens = 0;
    this.maxTokens = 3.5;
    this._slotScratch = new Int32Array(12);
  }

  claimMeleeWindupBeat(targetEnt, nowTime, minGap = 0.26) {
    const key = this.getPlayerKey(targetEnt);
    if (!key) return true;
    const prev = this.lastMeleeWindupByTarget.get(key);
    if (prev !== undefined && nowTime >= prev && nowTime - prev < minGap) {
      return false;
    }
    this.lastMeleeWindupByTarget.set(key, nowTime);
    return true;
  }

  getPlayerKey(targetEnt) {
    if (!targetEnt || typeof targetEnt !== 'object') return '';
    if (targetEnt.id !== undefined && targetEnt.id !== null) {
      return `id:${String(targetEnt.id)}`;
    }
    if (!this.anonPlayerKeys.has(targetEnt)) {
      this.anonPlayerKeys.set(targetEnt, `anon:${++this.anonSeq}`);
    }
    return this.anonPlayerKeys.get(targetEnt);
  }

  getMaxTokens(ctx) {
    const nctx = normalizeCtx(ctx);
    const living = getLivingPlayers(nctx);
    const wave = Math.max(1, nctx.state.wave || 1);
    let base;
    if (wave <= 2) base = 2.2;
    else if (wave <= 4) base = 2.6;
    else if (wave <= 7) base = 3.1;
    else base = Math.min(4.6, 3.1 + (wave - 7) * 0.12);
    return base + Math.max(0, living.length - 1) * 1.15;
  }

  computeActiveTokens(ctx, excludeEnemy = null) {
    const nctx = normalizeCtx(ctx);
    let sum = 0;
    for (const e of nctx.state.enemies) {
      if (!e || e === excludeEnemy) continue;
      if (
        e.dead ||
        e.hp <= 0 ||
        e.aiState === 'stagger' ||
        e.aiState === 'recover' ||
        e.aiState === 'axe_stuck' ||
        e.aiState === 'whiff_backstep' ||
        e.aiState === 'sidestep' ||
        e.aiState === 'chase' ||
        e.aiState === 'orbit' ||
        e.aiState === 'keep_range' ||
        e.aiState === 'prowl' ||
        e.aiState === 'stalk'
      ) {
        e.tokenHeld = 0;
        continue;
      }
      if (e.tokenHeld > 0) {
        sum += e.tokenHeld;
      }
    }
    return sum;
  }

  beginFrame(ctx, dt) {
    const nctx = normalizeCtx(ctx);
    const living = getLivingPlayers(nctx);
    const alpha = Math.min(1, Math.max(0, dt) * 14);

    // 1. Exponentially smooth living player velocities for lead prediction
    for (const p of nctx.state.players) {
      if (!p) continue;
      const key = this.getPlayerKey(p);
      let rec = this.playerKinematics.get(key);
      if (!rec) {
        rec = { smoothedVx: 0, smoothedVy: 0, lastX: p.x, lastY: p.y, hasPrev: false };
        this.playerKinematics.set(key, rec);
      }

      if (!living.includes(p)) {
        rec.smoothedVx = 0;
        rec.smoothedVy = 0;
        rec.lastX = p.x;
        rec.lastY = p.y;
        rec.hasPrev = false;
        continue;
      }

      let instVx = (p.moveVelX || 0) + (p.vx || 0);
      let instVy = (p.moveVelY || 0) + (p.vy || 0);
      if (Math.hypot(instVx, instVy) <= 0.5 && rec.hasPrev && dt > 1e-5) {
        const dx = (p.x - rec.lastX) / dt;
        const dy = (p.y - rec.lastY) / dt;
        if (Math.hypot(dx, dy) < 1800) {
          instVx = dx;
          instVy = dy;
        }
      }

      if (Math.hypot(instVx, instVy) < 4) {
        const zeroDecay = Math.exp(-28 * Math.max(0, dt));
        rec.smoothedVx *= zeroDecay;
        rec.smoothedVy *= zeroDecay;
        if (Math.hypot(rec.smoothedVx, rec.smoothedVy) < 10) {
          rec.smoothedVx = 0;
          rec.smoothedVy = 0;
        }
      } else {
        rec.smoothedVx = lerp(rec.smoothedVx, instVx, alpha);
        rec.smoothedVy = lerp(rec.smoothedVy, instVy, alpha);
      }
      rec.lastX = p.x;
      rec.lastY = p.y;
      rec.hasPrev = true;
    }

    // 2. Decay per-enemy threat & immediately drop aggro on downed/dead players
    const threatDecay = Math.exp(-0.35 * Math.max(0, dt));
    for (const e of nctx.state.enemies) {
      if (!e || e.dead || e.hp <= 0) {
        if (e) e.tokenHeld = 0;
        continue;
      }

      if (e.threatByPlayer && typeof e.threatByPlayer === 'object') {
        for (const k in e.threatByPlayer) {
          const nextVal = e.threatByPlayer[k] * threatDecay;
          if (nextVal < 0.05) {
            delete e.threatByPlayer[k];
          } else {
            e.threatByPlayer[k] = nextVal;
          }
        }
      }

      if (
        !e.currentTarget ||
        e.currentTarget.downed ||
        e.currentTarget.hp <= 0 ||
        !living.includes(e.currentTarget)
      ) {
        e.currentTarget = null;
        e.targetPlayerId = null;
      }

      if (
        e.aiState === 'stagger' ||
        e.aiState === 'recover' ||
        e.aiState === 'axe_stuck' ||
        e.aiState === 'whiff_backstep' ||
        e.aiState === 'sidestep' ||
        e.aiState === 'chase' ||
        e.aiState === 'orbit' ||
        e.aiState === 'keep_range' ||
        e.aiState === 'prowl' ||
        e.aiState === 'stalk'
      ) {
        e.tokenHeld = 0;
      }
    }

    // 3. Reconcile active tokens from living enemies so tokens can NEVER leak
    this.maxTokens = this.getMaxTokens(nctx);
    this.activeTokens = this.computeActiveTokens(nctx, null);
  }

  getSmoothedVelocity(targetEnt) {
    if (!targetEnt) return { vx: 0, vy: 0 };
    const rec = this.playerKinematics.get(this.getPlayerKey(targetEnt));
    if (rec && rec.hasPrev) {
      return { vx: rec.smoothedVx, vy: rec.smoothedVy };
    }
    return {
      vx: (targetEnt.moveVelX || 0) + (targetEnt.vx || 0),
      vy: (targetEnt.moveVelY || 0) + (targetEnt.vy || 0)
    };
  }

  isTargetStationary(targetEnt) {
    if (!targetEnt) return true;
    const rawVx = (targetEnt.moveVelX || 0) + (targetEnt.vx || 0);
    const rawVy = (targetEnt.moveVelY || 0) + (targetEnt.vy || 0);
    const rawSpd = Math.hypot(rawVx, rawVy);
    const rec = this.playerKinematics.get(this.getPlayerKey(targetEnt));
    const svx = rec && rec.hasPrev ? rec.smoothedVx : rawVx;
    const svy = rec && rec.hasPrev ? rec.smoothedVy : rawVy;
    const smoothSpd = Math.hypot(svx, svy);
    return smoothSpd < 12 || (rawSpd < 6 && smoothSpd < 24);
  }

  predictTargetPos(targetEnt, leadSeconds = 0.25, arena = DEFAULT_ARENA, wallMargin = 48) {
    const effArena = arena || DEFAULT_ARENA;
    if (!targetEnt) {
      return { x: effArena.w * 0.5, y: effArena.h * 0.5 };
    }
    // Zero phantom offset when target velocity is near zero: lock dead-center on (player.x, player.y)
    if (this.isTargetStationary(targetEnt)) {
      return { x: targetEnt.x, y: targetEnt.y };
    }
    const vel = this.getSmoothedVelocity(targetEnt);
    const pad = (effArena.wallPad ?? 56) + Math.max(0, wallMargin);
    const minX = Math.min(effArena.w * 0.5, pad);
    const maxX = Math.max(effArena.w * 0.5, effArena.w - pad);
    const minY = Math.min(effArena.h * 0.5, pad);
    const maxY = Math.max(effArena.h * 0.5, effArena.h - pad);

    let x = clamp(targetEnt.x + vel.vx * leadSeconds, minX, maxX);
    let y = clamp(targetEnt.y + vel.vy * leadSeconds, minY, maxY);

    const entR = targetEnt.radius || 14;
    for (const pil of effArena.pillars || DEFAULT_ARENA.pillars) {
      const dx = x - pil.x;
      const dy = y - pil.y;
      const d = Math.hypot(dx, dy);
      const clearR = pil.r + entR + 4;
      if (d < clearR) {
        const ang = d > 1e-4 ? Math.atan2(dy, dx) : 0;
        x = clamp(pil.x + Math.cos(ang) * clearR, minX, maxX);
        y = clamp(pil.y + Math.sin(ang) * clearR, minY, maxY);
      }
    }

    return { x, y };
  }

  recordThreat(enemy, attackerEnt, damage) {
    if (!enemy || !attackerEnt || !(damage > 0)) return;
    if (!enemy.threatByPlayer || typeof enemy.threatByPlayer !== 'object') {
      enemy.threatByPlayer = Object.create(null);
    }
    const key = this.getPlayerKey(attackerEnt);
    if (!key) return;
    enemy.threatByPlayer[key] = (enemy.threatByPlayer[key] || 0) + damage;
  }

  threatFrom(enemy, targetEnt) {
    if (!enemy || !enemy.threatByPlayer || !targetEnt) return 0;
    const key = this.getPlayerKey(targetEnt);
    return enemy.threatByPlayer[key] || 0;
  }

  assignedAttackersExcludingSelf(ctx, targetEnt, selfEnemy) {
    const nctx = normalizeCtx(ctx);
    let count = 0;
    for (const o of nctx.state.enemies) {
      if (!o || o === selfEnemy || o.dead || o.hp <= 0) continue;
      if (
        o.currentTarget === targetEnt ||
        (targetEnt.id !== undefined &&
          targetEnt.id !== null &&
          o.targetPlayerId === targetEnt.id)
      ) {
        count++;
      }
    }
    return count;
  }

  selectTarget(ctx, enemy) {
    const nctx = normalizeCtx(ctx);
    const living = getLivingPlayers(nctx);
    if (!enemy || living.length === 0) {
      if (enemy) {
        enemy.currentTarget = null;
        enemy.targetPlayerId = null;
      }
      return null;
    }

    if (
      enemy.currentTarget &&
      (enemy.currentTarget.downed ||
        enemy.currentTarget.hp <= 0 ||
        !living.includes(enemy.currentTarget))
    ) {
      enemy.currentTarget = null;
      enemy.targetPlayerId = null;
    }

    let bestTarget = null;
    let bestScore = Infinity;

    for (const p of living) {
      const dist = Math.hypot(p.x - enemy.x, p.y - enemy.y);
      const assigned = this.assignedAttackersExcludingSelf(nctx, p, enemy);
      const threatPull = Math.min(145, this.threatFrom(enemy, p) * 1.4);
      const isCurrent =
        enemy.currentTarget === p ||
        (p.id !== undefined && p.id !== null && enemy.targetPlayerId === p.id);
      const hysteresis = isCurrent ? 65 : 0;
      const score = dist + assigned * 95 - threatPull - hysteresis;

      if (score < bestScore) {
        bestScore = score;
        bestTarget = p;
      }
    }

    enemy.currentTarget = bestTarget;
    enemy.targetPlayerId =
      bestTarget && bestTarget.id !== undefined ? bestTarget.id : null;
    return bestTarget;
  }

  getSurroundSlotPos(ctx, enemy, target, ring = 'inner', desiredRadius = null) {
    const nctx = normalizeCtx(ctx);
    const effTarget =
      target && !target.downed && target.hp > 0 ? target : this.selectTarget(nctx, enemy);
    if (!effTarget) {
      return { x: enemy.x, y: enemy.y, slotIndex: -1, angle: 0, radius: 0 };
    }

    const spec = SURROUND_RING_SPECS[ring] || SURROUND_RING_SPECS.inner;
    const slotCount = spec.slots;
    const radius =
      desiredRadius !== null && desiredRadius !== undefined ? desiredRadius : spec.radius;
    const arena = nctx.arena;
    const entR = enemy.radius || 15;
    const minX = (arena.wallPad ?? 56) + entR + 2;
    const maxX = arena.w - (arena.wallPad ?? 56) - entR - 2;
    const minY = (arena.wallPad ?? 56) + entR + 2;
    const maxY = arena.h - (arena.wallPad ?? 56) - entR - 2;

    const slotOccupancy =
      this._slotScratch.length >= slotCount
        ? this._slotScratch.fill(0, 0, slotCount)
        : (this._slotScratch = new Int32Array(slotCount));
    for (const o of nctx.state.enemies) {
      if (!o || o === enemy || o.dead || o.hp <= 0) continue;
      if (o.currentTarget === effTarget && o.surroundRing === ring) {
        const s = o.surroundSlot;
        if (typeof s === 'number' && s >= 0 && s < slotCount) {
          slotOccupancy[s]++;
        }
      }
    }

    let bestSlot = 0;
    let bestCost = Infinity;
    let bestX = effTarget.x;
    let bestY = effTarget.y;
    let bestAng = 0;

    for (let s = 0; s < slotCount; s++) {
      const ang = spec.phase + (s * TAU) / slotCount;
      const rawX = effTarget.x + Math.cos(ang) * radius;
      const rawY = effTarget.y + Math.sin(ang) * radius;

      let cost = Math.hypot(rawX - enemy.x, rawY - enemy.y);

      // Slot occupancy + neighbor spacing
      cost += slotOccupancy[s] * 240;
      const prevSlot = (s + slotCount - 1) % slotCount;
      const nextSlot = (s + 1) % slotCount;
      cost += (slotOccupancy[prevSlot] + slotOccupancy[nextSlot]) * 36;

      // Sticky slot hysteresis prevents angular oscillation
      if (enemy.surroundRing === ring && enemy.surroundSlot === s) {
        cost -= 28;
      }

      // Outer wall blockage penalty
      const oobX = rawX < minX ? minX - rawX : rawX > maxX ? rawX - maxX : 0;
      const oobY = rawY < minY ? minY - rawY : rawY > maxY ? rawY - maxY : 0;
      if (oobX > 0 || oobY > 0) {
        cost += 320 + (oobX + oobY) * 2.5;
      }

      // Pillar overlap penalty
      let cx = clamp(rawX, minX, maxX);
      let cy = clamp(rawY, minY, maxY);
      for (const pil of arena.pillars || DEFAULT_ARENA.pillars) {
        const dx = cx - pil.x;
        const dy = cy - pil.y;
        const d = Math.hypot(dx, dy);
        const clearD = pil.r + entR + 6;
        if (d < clearD) {
          cost += 440 + (clearD - d) * 4;
          const pushAng = d > 1e-4 ? Math.atan2(dy, dx) : ang;
          cx = clamp(pil.x + Math.cos(pushAng) * clearD, minX, maxX);
          cy = clamp(pil.y + Math.sin(pushAng) * clearD, minY, maxY);
        }
      }

      // Pillar Line-of-Sight penalty (critical for ranged/outer & mid reach units)
      if (!hasLineOfSight(cx, cy, effTarget.x, effTarget.y, arena, Math.min(8, entR * 0.45))) {
        cost += ring === 'outer' ? 390 : ring === 'mid' ? 230 : 110;
      }

      if (cost < bestCost) {
        bestCost = cost;
        bestSlot = s;
        bestX = cx;
        bestY = cy;
        bestAng = ang;
      }
    }

    enemy.surroundRing = ring;
    enemy.surroundSlot = bestSlot;
    return {
      x: bestX,
      y: bestY,
      slotIndex: bestSlot,
      angle: bestAng,
      radius
    };
  }

  requestAttackToken(ctx, enemy, cost = 1.0, isBossPriority = false) {
    if (!enemy || enemy.dead || enemy.hp <= 0) return false;
    const nctx = normalizeCtx(ctx);
    const effCost = Math.max(0, Number(cost) || 1.0);
    const maxT = this.getMaxTokens(nctx);
    const otherTokens = this.computeActiveTokens(nctx, enemy);
    const priority = Boolean(
      isBossPriority || enemy.isBoss || enemy.isWarden || enemy.isMajorBoss
    );

    this.maxTokens = maxT;

    if (priority) {
      enemy.tokenHeld = effCost;
      this.activeTokens = otherTokens + effCost;
      return true;
    }

    if (otherTokens + effCost <= maxT + 1e-6) {
      enemy.tokenHeld = effCost;
      this.activeTokens = otherTokens + effCost;
      return true;
    }

    this.activeTokens = otherTokens;
    return false;
  }

  releaseAttackToken(enemy) {
    if (!enemy) return;
    const held = enemy.tokenHeld || 0;
    enemy.tokenHeld = 0;
    this.activeTokens = Math.max(0, (this.activeTokens || 0) - held);
  }

  beginWindup(enemy, windupDuration, lockDuration = null) {
    beginWindup(enemy, windupDuration, lockDuration);
  }

  updateWindupLock(enemy, dt, trackFn = null, onLockFn = null) {
    return updateWindupLock(enemy, dt, trackFn, onLockFn);
  }
}

export function getSquadDirector(ctx) {
  const nctx = normalizeCtx(ctx);
  if (nctx.raw && nctx.raw.director instanceof SquadDirector) {
    return nctx.raw.director;
  }
  if (nctx.state.squadDirector instanceof SquadDirector) {
    return nctx.state.squadDirector;
  }
  if (fallbackDirectorMap.has(nctx.state)) {
    return fallbackDirectorMap.get(nctx.state);
  }
  const director = new SquadDirector();
  try {
    nctx.state.squadDirector = director;
  } catch {
    fallbackDirectorMap.set(nctx.state, director);
  }
  return director;
}

// ----------------------------------------------------------------------------
// 8. SUSTAIN DROPS, CRIMSON MASTERY & OWNER-TAGGED PERSISTENT AUTO-COLLECT
// ----------------------------------------------------------------------------
export function spawnSustainPickup(
  ctx,
  itemId,
  rawX,
  rawY,
  customLife = null,
  ownerOpts = null
) {
  const def = PICKUP_DEFS[itemId];
  if (!def) return null;

  const nctx = normalizeCtx(ctx);
  const arena = nctx.arena;
  const pad = (arena.wallPad ?? 56) + 28;
  let x = clamp(rawX, pad, arena.w - pad);
  let y = clamp(rawY, pad, arena.h - pad);

  const pillars = arena.pillars || DEFAULT_ARENA.pillars;
  for (let pass = 0; pass < 3; pass++) {
    let pushed = false;
    for (const pil of pillars) {
      const dx = x - pil.x;
      const dy = y - pil.y;
      const d = Math.hypot(dx, dy);
      if (d < pil.r + 22) {
        const fallbackAng = Math.atan2(arena.h * 0.5 - pil.y, arena.w * 0.5 - pil.x);
        const ang = d > 0.1 && pass === 0 ? Math.atan2(dy, dx) : fallbackAng;
        x = clamp(pil.x + Math.cos(ang) * (pil.r + 24), pad, arena.w - pad);
        y = clamp(pil.y + Math.sin(ang) * (pil.r + 24), pad, arena.h - pad);
        pushed = true;
      }
    }
    if (!pushed) break;
  }

  // Enforce sensible floor cap (30 potions) so perf never degrades across endless waves
  const list = nctx.state.pickups;
  const cap = POTION_DROP_CONFIG.maxFloorPotions;
  if (list.length >= cap) {
    const evictIdx = list.findIndex((p) => p && p.itemId === 'small_potion');
    if (evictIdx >= 0) {
      list.splice(evictIdx, 1);
    } else if (def.id === 'small_potion') {
      return null;
    } else {
      list.shift();
    }
  }

  // Physical pop/bounce arc from dying mob's exact spot
  const popAng = rand(0, TAU);
  const popSpd = rand(38, 86);
  const pickup = {
    id: (ownerOpts && ownerOpts.id) || `pot_${++pickupIdCounter}`,
    itemId: def.id,
    def,
    x,
    y,
    vx: Math.cos(popAng) * popSpd,
    vy: Math.sin(popAng) * popSpd,
    z: 10,
    vz: rand(145, 195),
    bounces: 0,
    grace: 0.24,
    life: Infinity,
    maxLife: Infinity,
    persistent: true,
    collected: false,
    bobSeed: rand(0, TAU),
    ownerId: null,
    ownerSlot: null,
    ownerColor: null,
    waveIndex: nctx.state.waveIndex ?? 0
  };

  list.push(pickup);
  nctx.sfx?.dropSpawn?.();
  nctx.spawnPixels(x, y - 6, 7, def.color, 120);
  return pickup;
}

export function isPickupOwnerTagged() {
  return false;
}

export function canPlayerCollectPickup(pickup, candidatePlayer) {
  if (!pickup || pickup.collected) return false;
  if (
    !candidatePlayer ||
    (candidatePlayer.isRemote && candidatePlayer.connected === false) ||
    candidatePlayer.downed ||
    candidatePlayer.hp <= 0
  ) {
    return false;
  }
  const maxHp = typeof candidatePlayer.maxHp === 'number' && candidatePlayer.maxHp > 0 ? candidatePlayer.maxHp : 100;
  // Never consume a potion when already at full HP — leave it on the floor for co-op or later!
  if ((candidatePlayer.hp || 0) >= maxHp - 0.01) {
    return false;
  }
  return true;
}

export function collectSustainPickup(ctx, pickup, collectorPlayer) {
  if (!pickup || pickup.collected) return false;
  const nctx = normalizeCtx(ctx);
  const collector = collectorPlayer || null;
  if (!collector || !canPlayerCollectPickup(pickup, collector)) {
    return false;
  }

  const def = pickup.def || PICKUP_DEFS[pickup.itemId];
  if (!def) return false;

  pickup.collected = true;
  if (typeof collector.maxHp !== 'number' || collector.maxHp <= 0) {
    collector.maxHp = 100;
  }
  if (typeof collector.hp !== 'number') {
    collector.hp = collector.maxHp;
  }

  const prevHp = Math.max(0, collector.hp);
  const maxHp = collector.maxHp;
  const fxX = pickup.x ?? collector.x;
  const fxY = (pickup.y ?? collector.y) - 8;
  const isLarge = Boolean(def.healFull || def.id === 'large_potion');
  const potValue = isLarge ? maxHp : Math.max(0, Number(def.healAmount) || 25);
  const actualHeal = Math.max(0, Math.min(potValue, maxHp - prevHp));
  const healed = Math.max(0, Math.round(actualHeal));

  collector.hp = Math.min(maxHp, prevHp + actualHeal);
  collector.hpTrail = Math.max(collector.hpTrail || 0, collector.hp);
  pickup.healedAmount = healed;

  if (isLarge) {
    if (typeof nctx.sfx?.pickupVial === 'function') nctx.sfx.pickupVial();
    else nctx.sfx?.pickup?.(true);
    nctx.spawnPixels(fxX, fxY, 14, '#f4cc7a', 180);
    nctx.spawnPixels(fxX, fxY, 10, '#62f088', 155);
  } else {
    if (typeof nctx.sfx?.pickupOrb === 'function') nctx.sfx.pickupOrb();
    else nctx.sfx?.pickup?.(false);
    nctx.spawnPixels(fxX, fxY, 10, '#62f088', 155);
  }

  if (healed > 0) {
    const isCoop = Array.isArray(nctx.state?.players) && nctx.state.players.length > 1;
    emitArenaPopup(nctx, collector.x, collector.y - (isCoop ? 54 : 26), `+${healed}`, '#62f088', 16);
  }
  return true;
}

export function autoCollectPersistentDrops() {
  // Potions never auto-collect or disappear; players physically walk over them when injured.
  return 0;
}

// ----------------------------------------------------------------------------
// 9. ARCHETYPE DISPATCH REGISTRY & ENEMY SPAWNER
// ----------------------------------------------------------------------------
export const ARCHETYPE_HANDLERS = Object.create(null);

Object.defineProperties(ARCHETYPE_HANDLERS, {
  get: {
    value(type) {
      return this[type];
    }
  },
  set: {
    value(type, handler) {
      this[type] = handler;
      return this;
    }
  },
  has: {
    value(type) {
      return Object.prototype.hasOwnProperty.call(this, type) && Boolean(this[type]);
    }
  },
  delete: {
    value(type) {
      if (Object.prototype.hasOwnProperty.call(this, type)) {
        delete this[type];
        return true;
      }
      return false;
    }
  }
});

export function registerArchetypeHandler(type, handler) {
  if (!type || (typeof handler !== 'function' && (!handler || typeof handler !== 'object'))) {
    throw new Error(`Invalid archetype handler registration for "${String(type)}"`);
  }
  const normalized = typeof handler === 'function' ? { update: handler } : handler;
  ARCHETYPE_HANDLERS[type] = normalized;
  return normalized;
}

function resolveCanonicalEnemyType(rawType) {
  if (ARCHETYPE_DEFS[rawType]) return rawType;
  if (rawType === 'boss') return 'boss_reaper';
  if (ARCHETYPE_DEFS[`boss_${rawType}`]) return `boss_${rawType}`;
  if (ARCHETYPE_DEFS[`midboss_${rawType}`]) return `midboss_${rawType}`;
  return 'ghoul';
}

export function spawnEnemy(ctx, type, pos = { x: 720, y: 200 }, opts = {}) {
  const nctx = normalizeCtx(ctx);
  const safeOpts = opts && typeof opts === 'object' ? opts : {};
  const canonicalType = resolveCanonicalEnemyType(type);
  const cfg = ARCHETYPE_DEFS[canonicalType];

  const isWarden = WARDEN_IDS.includes(canonicalType);
  const isMajorBoss = BOSS_IDS.includes(canonicalType);
  const isBoss = isWarden || isMajorBoss;
  const isElite = Boolean(safeOpts.elite) && !isBoss;

  const activeParty = getActivePartyPlayers(nctx);
  const partySize = clamp(
    Math.round(
      Number(
        safeOpts.partySize ??
          nctx.state.partySize ??
          (activeParty.length > 0 ? activeParty.length : 1)
      ) || 1
    ),
    1,
    4
  );

  const waveIdx = Math.max(0, Number(nctx.state.waveIndex || 0));
  const campaignScale = 1 + Math.min(19, waveIdx) * 0.025;
  const endlessScale = nctx.state.endless ? 1 + Math.max(0, waveIdx - 19) * 0.12 : 1;
  const waveMult = safeOpts.ignoreWaveScale
    ? 1
    : isMajorBoss
    ? endlessScale * (waveIdx >= 20 ? 1.25 : 1)
    : campaignScale * endlessScale;

  const partyScale = safeOpts.partyHpApplied
    ? 1
    : isBoss
    ? computeBossPartyHpScale(partySize)
    : 1 + (partySize - 1) * 0.15;
  const eliteScale = isElite ? 1.35 : 1.0;
  const rawHpMult =
    safeOpts.hpMult !== undefined && safeOpts.hpMult !== null ? Number(safeOpts.hpMult) : 1;
  const explicitMult = Number.isFinite(rawHpMult) && rawHpMult > 0 ? rawHpMult : 1;

  const normalHp = Math.max(1, Math.round(cfg.baseHp * waveMult * partyScale));
  const eliteOrNormalHp = isElite ? Math.max(1, Math.round(normalHp * eliteScale)) : normalHp;
  const hp =
    explicitMult !== 1
      ? Math.max(1, Math.round(eliteOrNormalHp * explicitMult))
      : eliteOrNormalHp;
  const baseSpeed =
    cfg.speedMin !== undefined ? rand(cfg.speedMin, cfg.speedMax) : cfg.speed;
  const speed = Math.round(baseSpeed * (isElite ? 1.1 : 1.0));
  const spawnDur = isBoss ? 0.50 : 0.30;

  const isSentinelAutoDuoAlpha =
    canonicalType === 'midboss_sentinels' &&
    safeOpts._isDuoPartner !== true &&
    safeOpts.spawnDuo !== false;
  const sentinelDuoGroupId =
    canonicalType === 'midboss_sentinels'
      ? safeOpts.duoGroupId || `sentinel_duo_${++sentinelDuoIdCounter}`
      : null;
  const sentinelRole =
    canonicalType === 'midboss_sentinels'
      ? safeOpts.sentinelRole || (safeOpts._isDuoPartner ? 'beta' : 'alpha')
      : null;
  const spawnX = isSentinelAutoDuoAlpha ? pos.x - 52 : pos.x;
  const spawnY = pos.y;

  const phaseThresholdFracs = getBossPhaseThresholds(canonicalType);
  const phaseThresholdHps = computeBossThresholdHps(hp, canonicalType);
  const maxPhases = phaseThresholdFracs ? phaseThresholdFracs.length + 1 : 1;

  const enemy = {
    id: `enemy_${++enemyIdCounter}`,
    type: canonicalType,
    role: cfg.role || null,
    category: cfg.category,
    title: cfg.title,
    bossTitle: isBoss ? cfg.title : null,
    bossKind: cfg.bossKind || null,
    isBoss,
    isWarden,
    isMajorBoss,
    isElite,
    bloodCrowned: isElite,
    isBossMinion: Boolean(safeOpts.isBossMinion),
    summonerBossId: safeOpts.summonerBossId || null,
    isSummonedMinion: Boolean(safeOpts.isSummonedMinion),
    summonerId: safeOpts.summonerId || null,
    summonCooldown: 0,
    summonTargets: [],
    summonsCreated: 0,
    meleeAttackType: '',
    meleeComboStep: 0,
    meleeComboTotal: 0,
    sweepDir: 1,
    shieldBlockFlash: 0,
    partySizeAtSpawn: partySize,
    tier: cfg.tier,
    surroundRing: cfg.ring,
    surroundSlot: -1,
    weight: cfg.weight * (isElite ? 1.35 : 1.0),
    x: spawnX,
    y: spawnY,
    vx: 0,
    vy: 0,
    z: 0,
    radius: cfg.radius + (isElite ? 2 : 0),
    hp,
    maxHp: hp,
    hpTrail: hp,
    enraged: false,
    enrageSpeed: null,
    phase: 1,
    maxPhases,
    phaseThresholds: phaseThresholdFracs ? [...phaseThresholdFracs] : [],
    phaseThresholdHps,
    pendingPhase: 0,
    invulnerable: false,
    invulnTimer: 0,
    invulnMaxTimer: isMajorBoss ? BOSS_INVULN_DURATION : WARDEN_INVULN_DURATION,
    immuneFlashTimer: 0,
    immuneHitAngle: 0,
    _lastImmunePingAt: -99,
    minionSummonCooldown: isMajorBoss ? 15.0 : 0,
    minionWaveSeq: 0,
    minionDropsSpawned: 0,
    _patternSeed: hashSeedString(
      `${canonicalType}:${partySize}:${nctx.state.rngSeed ?? 0}`,
      nctx.state.rngSeed ?? 0x811c9dc5
    ),
    phaseSpeedMult: 1.0,
    avenging: false,
    avengingSpeedMult: 1.0,
    sentinelRole,
    duoGroupId: sentinelDuoGroupId,
    duoPartner: null,
    speed,
    baseSpeed: speed,
    facing: 1,
    spawnTimer: safeOpts.instantSpawn ? 0 : spawnDur,
    maxSpawnTimer: spawnDur,
    aiState: cfg.initialState,
    aiTimer: isBoss ? 0.72 : 0.35,
    windupDuration: cfg.windupDuration,
    lockDuration: cfg.lockDuration,
    telegraphLocked: false,
    lockX: spawnX,
    lockY: spawnY,
    targetX: spawnX,
    targetY: spawnY,
    chargeOriginX: spawnX,
    chargeOriginY: spawnY,
    anchorX: spawnX,
    anchorY: spawnY,
    leapStartX: spawnX,
    leapStartY: spawnY,
    leapTargetX: spawnX,
    leapTargetY: spawnY,
    leapDuration: 0.7,
    attackCooldown: isBoss ? 0.55 : rand(0.06, 0.30),
    blinkCooldown: rand(0.55, 1.15),
    approachTimer: 0,
    pendingAttack: '',
    strikeAngle: 0,
    safeAngle: 0,
    guardAngle: 0,
    guillotineCount: 3,
    frontalShieldHalfArc: cfg.frontalShieldHalfArc || 0,
    backstabMult: cfg.backstabMult || 1.0,
    parryStaggerDuration:
      cfg.parryStaggerDuration ||
      (canonicalType === 'wraith' ? 2.6 : isMajorBoss ? 1.4 : 2.1),
    stuckAxeMult: cfg.stuckAxeMult || 1.45,
    axeStuckTimer: 0,
    bullCharger: Boolean(cfg.bullCharger),
    isBullCharging: false,
    tokenCost: cfg.tokenCost || 1.0,
    tokenHeld: 0,
    currentTarget: null,
    targetPlayerId: null,
    threatByPlayer: Object.create(null),
    tetherTarget: null,
    tetherTargets: [],
    tetheredBy: null,
    chanterTethered: false,
    tetherHumCooldown: 0,
    miasmaParity: 1,
    mortarTargets: [],
    orbOffsets: [0],
    orbitingMoons: [],
    activeFissures: [],
    chainsLeft: 0,
    smashChainsLeft: 0,
    moveCounter: 0,
    curtainTick: 0,
    curtainAngle: 0,
    boltTick: 0,
    sidestepCooldown: 0,
    afterimageTimer: 0,
    sidestepOriginX: spawnX,
    sidestepOriginY: spawnY,
    lastMove: '',
    _lastOneShotKind: '',
    hitDone: false,
    hitTargets: new Set(),
    parryable: false,
    unblockableMove: false,
    oneShotFlashTimer: 0,
    shadowGlyphTimer: 0,
    blinkOriginX: spawnX,
    blinkOriginY: spawnY,
    blinkDestX: spawnX,
    blinkDestY: spawnY,
    staggerTimer: 0,
    steerVx: 0,
    steerVy: 0,
    gaitPhase: rand(0, TAU),
    phaseRoarTimer: 0,
    punishTimer: 0,
    patternStep: 0,
    staggerImmuneTimer: 0,
    hurtFlash: 0,
    animTime: isBoss ? 0 : rand(0, 5),
    strafeSeed: simRandom() < 0.5 ? -1 : 1,
    crownSeed: rand(0, TAU),
    spriteGroup: cfg.spriteGroup,
    spriteTint: cfg.spriteTint,
    spriteScale: cfg.spriteScale || 2
  };

  resolveArenaBoundsAndPillars(enemy, nctx.arena);
  enemy.lockX = enemy.x;
  enemy.lockY = enemy.y;
  enemy.anchorX = enemy.x;
  enemy.anchorY = enemy.y;
  enemy.chargeOriginX = enemy.x;
  enemy.chargeOriginY = enemy.y;
  enemy.leapStartX = enemy.x;
  enemy.leapStartY = enemy.y;

  const handler = ARCHETYPE_HANDLERS[canonicalType];
  if (handler && typeof handler.init === 'function') {
    handler.init(nctx, enemy, safeOpts);
  }

  nctx.state.enemies.push(enemy);
  nctx.spawnPixels(enemy.x, enemy.y, isBoss ? 10 : 6, isElite ? '#f4cc7a' : '#e02443', 85);

  if (isBoss && nctx.ui?.bossHud) {
    if (nctx.ui.bossName) nctx.ui.bossName.textContent = cfg.title;
    nctx.ui.bossHud.classList?.remove?.('hidden');
    if (nctx.ui.bossHpFill) nctx.ui.bossHpFill.style.width = '100%';
    if (nctx.ui.bossHpTrail) nctx.ui.bossHpTrail.style.width = '100%';
  }

  if (isSentinelAutoDuoAlpha) {
    const partner = spawnEnemy(
      nctx,
      'midboss_sentinels',
      { x: pos.x + 52, y: pos.y },
      {
        ...safeOpts,
        _isDuoPartner: true,
        spawnDuo: false,
        duoGroupId: enemy.duoGroupId,
        sentinelRole: 'beta'
      }
    );
    enemy.duoPartner = partner;
    partner.duoPartner = enemy;
  }

  return enemy;
}

// ----------------------------------------------------------------------------
// 10. DAMAGE MODIFIERS & DEATH COUNTERPLAY / DROP HOOKS
// ----------------------------------------------------------------------------
function computeEffectiveEnemySpeed(e, isTethered) {
  let spd = e.baseSpeed || 140;
  if (e.isBoss && e.enraged && typeof e.enrageSpeed === 'number' && e.enrageSpeed > 0) {
    spd = e.enrageSpeed;
  } else if (typeof e.phaseSpeedMult === 'number' && e.phaseSpeedMult > 1) {
    spd *= e.phaseSpeedMult;
  } else if (e.isBoss && e.enraged) {
    spd *= 1.15;
  }
  if (typeof e.avengingSpeedMult === 'number' && e.avengingSpeedMult > 1) {
    spd *= e.avengingSpeedMult;
  }
  if (isTethered) {
    spd *= 1.25;
  }
  return Math.round(spd);
}

export function isEnemyChanterTethered(ctx, enemy) {
  if (!enemy || enemy.type === 'chanter' || enemy.type === 'midboss_prior') return false;
  if (enemy._explicitChanterTether) return true;
  const nctx = normalizeCtx(ctx);

  for (const c of nctx.state.enemies) {
    if (
      c &&
      c !== enemy &&
      !c.dead &&
      c.hp > 0 &&
      (c.type === 'chanter' || c.type === 'midboss_prior') &&
      (c.tetherTarget === enemy ||
        (Array.isArray(c.tetherTargets) && c.tetherTargets.includes(enemy)))
    ) {
      return true;
    }
  }

  if (
    enemy.tetheredBy &&
    !enemy.tetheredBy.dead &&
    enemy.tetheredBy.hp > 0 &&
    (enemy.tetheredBy.tetherTarget === enemy ||
      (Array.isArray(enemy.tetheredBy.tetherTargets) &&
        enemy.tetheredBy.tetherTargets.includes(enemy)))
  ) {
    return true;
  }

  if (!enemy._managedTetherState && enemy.chanterTethered) {
    return true;
  }

  return false;
}

export function triggerBossImmuneFeedback(ctx, enemy, hitAngle = 0, opts = {}) {
  if (!enemy) return;
  const nctx = normalizeCtx(ctx);
  const now = Number(nctx.state.time) || 0;
  enemy.immuneFlashTimer = 0.18;
  enemy.immuneHitAngle = Number(hitAngle) || 0;

  const incomingAng =
    opts && opts.attacker && typeof opts.attacker.x === 'number'
      ? Math.atan2(opts.attacker.y - enemy.y, opts.attacker.x - enemy.x)
      : normAngle((Number(hitAngle) || 0) + Math.PI);
  const rimR = (enemy.radius || 28) + 12;
  const sx = enemy.x + Math.cos(incomingAng) * rimR;
  const sy = enemy.y - 8 + Math.sin(incomingAng) * (rimR * 0.78);
  nctx.spawnPixels(sx, sy, 5, '#f8f4f4', 175, incomingAng, 0.72);
  nctx.spawnPixels(sx, sy, 4, '#8a8086', 130, incomingAng, 0.52);

  if (!Array.isArray(nctx.state.immunePings)) {
    nctx.state.immunePings = [];
  }
  if (now - (enemy._lastImmunePingAt ?? -99) >= 0.22) {
    enemy._lastImmunePingAt = now;
    if (nctx.state.immunePings.length >= 10) {
      nctx.state.immunePings.shift();
    }
    const jx = (((Math.round(now * 60) + (enemy.moveCounter || 0)) % 5) - 2) * 4;
    nctx.state.immunePings.push({
      x: Math.round(enemy.x + Math.cos(incomingAng) * 14 + jx),
      y: Math.round(enemy.y - (enemy.radius || 28) - 48),
      vy: -24,
      life: 0.48,
      maxLife: 0.48,
      phase: enemy.pendingPhase || enemy.phase || 2
    });
  }
}

export function evaluateEnemyDamageModifiers(
  ctx,
  enemy,
  rawDamage,
  hitAngle = 0,
  options = {}
) {
  const nctx = normalizeCtx(ctx);
  const safeOpts = options && typeof options === 'object' ? options : {};
  if (!enemy || enemy.dead) {
    return {
      finalDamage: 0,
      multiplier: 0,
      knockbackMult: 0,
      deflected: false,
      immune: false,
      capped: false,
      phaseClamped: false,
      backstab: false,
      tetheredDR: false,
      stuckAxePunish: false,
      staggered: false,
      popupColor: '#f2eadf'
    };
  }

  let mult = 1.0;
  let knockbackMult = 1.0;
  let deflected = false;
  let backstab = false;
  let tetheredDR = false;
  let stuckAxePunish = false;
  let staggered = false;

  // Invulnerable during Boss/Warden phase-transition ward shield: 0 damage + gritty pixel immune feedback
  if (isBossInvulnerable(enemy)) {
    if (!safeOpts.dryRun) {
      triggerBossImmuneFeedback(nctx, enemy, hitAngle, safeOpts);
    }
    return {
      finalDamage: 0,
      multiplier: 0,
      knockbackMult: 0,
      deflected: true,
      immune: true,
      capped: false,
      phaseClamped: false,
      backstab: false,
      tetheredDR: false,
      stuckAxePunish: false,
      staggered: false,
      popupColor: '#d0c8cc'
    };
  }

  const isStaggered = enemy.aiState === 'stagger';
  const shieldArc = enemy.frontalShieldHalfArc || 0;

  // 1. Frontal Shield Deflection (±70°) & Flank/Rear Backstab Multiplier (1.35x)
  if (shieldArc > 0 && !isStaggered && !enemy.shieldBroken) {
    const guardAng =
      typeof enemy.guardAngle === 'number'
        ? enemy.guardAngle
        : enemy.facing >= 0
        ? 0
        : Math.PI;
    const incomingFromAng =
      safeOpts.attacker && typeof safeOpts.attacker.x === 'number'
        ? Math.atan2(safeOpts.attacker.y - enemy.y, safeOpts.attacker.x - enemy.x)
        : typeof safeOpts.srcX === 'number' && typeof safeOpts.srcY === 'number'
        ? Math.atan2(safeOpts.srcY - enemy.y, safeOpts.srcX - enemy.x)
        : normAngle(hitAngle + Math.PI);
    const angFromFront = Math.abs(normAngle(incomingFromAng - guardAng));

    if (
      angFromFront <= shieldArc &&
      !safeOpts.isProjectile &&
      !safeOpts.pierceShield &&
      !safeOpts.cyan
    ) {
      deflected = true;
      mult = 0;
      knockbackMult = 0.2;
      if (!safeOpts.dryRun) {
        enemy.shieldBlockFlash = 0.24;
        const shieldDist = (enemy.radius || 18) + 5;
        const sx = enemy.x + Math.cos(guardAng) * shieldDist;
        const sy = enemy.y - 6 + Math.sin(guardAng) * shieldDist;
        (nctx.sfx?.shieldbearerBlock ? nctx.sfx.shieldbearerBlock() : nctx.sfx?.shieldDeflect?.());
        nctx.spawnPixels(sx, sy, 7, '#f4cc7a', 175, incomingFromAng, 0.82);
        nctx.spawnPixels(sx, sy, 5, '#d8e2ec', 145, incomingFromAng, 0.58);
      }
    } else if (angFromFront > shieldArc) {
      backstab = true;
      mult *= enemy.backstabMult > 1 ? enemy.backstabMult : 1.35;
      knockbackMult = 1.25;
    }
  } else if (enemy.backstabMult > 1 && !isStaggered) {
    const facingAng =
      typeof enemy.guardAngle === 'number'
        ? enemy.guardAngle
        : enemy.facing >= 0
        ? 0
        : Math.PI;
    const incomingFromAng =
      safeOpts.attacker && typeof safeOpts.attacker.x === 'number'
        ? Math.atan2(safeOpts.attacker.y - enemy.y, safeOpts.attacker.x - enemy.x)
        : normAngle(hitAngle + Math.PI);
    if (Math.abs(normAngle(incomingFromAng - facingAng)) >= Math.PI * 0.62) {
      backstab = true;
      mult *= enemy.backstabMult;
    }
  }

  // 2. Chanter Blood-Tether 25% Damage Reduction
  if (!deflected && isEnemyChanterTethered(nctx, enemy)) {
    tetheredDR = true;
    mult *= 0.75;
  }

  // 3. Executioner Stuck-Axe Punish Window
  if (
    !deflected &&
    (enemy.aiState === 'axe_stuck' || (enemy.axeStuckTimer || 0) > 0 || enemy.axeStuck)
  ) {
    stuckAxePunish = true;
    mult *= enemy.stuckAxeMult || 1.45;
  }

  // 3b. Boss/Warden Punish Window after big signature attacks (+25% bonus damage)
  if (!deflected && !isStaggered && (enemy.punishTimer || 0) > 0) {
    stuckAxePunish = true;
    mult *= 1.25;
  }

  // 4. Stagger Bonus
  if (!deflected && isStaggered) {
    staggered = true;
    mult *= enemy.isBoss ? 1.4 : 1.5;
  }

  const modState = {
    mult,
    knockbackMult,
    deflected,
    backstab,
    tetheredDR,
    stuckAxePunish,
    staggered
  };

  const handler = ARCHETYPE_HANDLERS[enemy.type];
  if (handler && typeof handler.onModifyDamage === 'function') {
    handler.onModifyDamage(nctx, enemy, modState, hitAngle, safeOpts);
  }

  let finalDamage =
    modState.deflected || rawDamage <= 0
      ? 0
      : Math.max(1, Math.round(rawDamage * modState.mult));

  let capped = false;
  let phaseClamped = false;

  if (finalDamage > 0 && enemy.isBoss) {
    // 1. Per-hit damage cap (~8% of boss max HP) on Major Bosses
    const hitCap = getBossPerHitCap(enemy);
    if (finalDamage > hitCap) {
      finalDamage = hitCap;
      capped = true;
    }

    // 2. Hard Phase-Threshold Lock: discard any damage past the current phase threshold
    //    until the invulnerable transition finishes and the next phase begins!
    const phaseFloorHp = getCurrentBossPhaseFloorHp(enemy);
    if (phaseFloorHp > 0 && enemy.hp >= phaseFloorHp && enemy.hp - finalDamage <= phaseFloorHp) {
      const allowedToThreshold = Math.max(0, Math.round(enemy.hp - phaseFloorHp));
      if (allowedToThreshold < finalDamage) {
        phaseClamped = true;
      }
      finalDamage = allowedToThreshold;
      if (finalDamage === 0 && !safeOpts.dryRun) {
        checkAndTriggerBossPhaseTransition(nctx, enemy);
        triggerBossImmuneFeedback(nctx, enemy, hitAngle, safeOpts);
      }
    }
  }

  if (safeOpts.attacker) {
    getSquadDirector(nctx).recordThreat(
      enemy,
      safeOpts.attacker,
      modState.deflected ? Math.max(4, rawDamage * 0.3) : finalDamage
    );
  }

  const popupColor = modState.deflected || finalDamage <= 0
    ? '#9aa8b8'
    : modState.backstab || modState.stuckAxePunish || modState.staggered
    ? '#f4cc7a'
    : safeOpts.cyan
    ? '#7df4ff'
    : modState.tetheredDR
    ? '#ff8fa3'
    : '#f2eadf';

  return {
    finalDamage,
    multiplier: modState.deflected || finalDamage <= 0 ? 0 : modState.mult,
    knockbackMult: finalDamage <= 0 ? 0 : modState.knockbackMult,
    deflected: modState.deflected || (enemy.isBoss && finalDamage <= 0),
    immune: Boolean(enemy.isBoss && finalDamage <= 0 && !modState.deflected),
    capped,
    phaseClamped,
    backstab: modState.backstab,
    tetheredDR: modState.tetheredDR,
    stuckAxePunish: modState.stuckAxePunish,
    staggered: modState.staggered,
    popupColor
  };
}

function applyDirectEnemyHpLoss(nctx, enemy, rawLoss) {
  if (!enemy || enemy.dead || rawLoss <= 0) return 0;
  if (isBossInvulnerable(enemy)) {
    triggerBossImmuneFeedback(nctx, enemy, 0, {});
    return 0;
  }
  let loss = Math.max(1, Math.round(rawLoss));
  if (enemy.isBoss) {
    loss = Math.min(loss, getBossPerHitCap(enemy));
    const phaseFloorHp = getCurrentBossPhaseFloorHp(enemy);
    if (phaseFloorHp > 0 && enemy.hp > phaseFloorHp && enemy.hp - loss <= phaseFloorHp) {
      loss = Math.max(0, Math.round(enemy.hp - phaseFloorHp));
    }
  }
  if (loss <= 0) {
    if (enemy.isBoss) checkAndTriggerBossPhaseTransition(nctx, enemy);
    return 0;
  }
  enemy.hp -= loss;
  enemy.hurtFlash = Math.max(enemy.hurtFlash || 0, 0.16);
  if (enemy.isBoss) {
    checkAndTriggerBossPhaseTransition(nctx, enemy);
  }
  return loss;
}

function shatterBloodTethers(nctx, sourceEnemy) {
  if (!sourceEnemy) return;
  const director = getSquadDirector(nctx);
  const tetheredAllies = [];
  for (const o of nctx.state.enemies) {
    if (!o || o === sourceEnemy || o.dead || o.hp <= 0) continue;
    if (
      sourceEnemy.tetherTarget === o ||
      (Array.isArray(sourceEnemy.tetherTargets) && sourceEnemy.tetherTargets.includes(o)) ||
      o.tetheredBy === sourceEnemy
    ) {
      tetheredAllies.push(o);
    }
  }

  sourceEnemy.tetherTarget = null;
  sourceEnemy.tetherTargets = [];

  if (tetheredAllies.length === 0) return;

  nctx.sfx?.tetherShatter?.();

  for (const ally of tetheredAllies) {
    if (ally.tetheredBy === sourceEnemy) ally.tetheredBy = null;
    const stillTethered = isEnemyChanterTethered(nctx, ally);
    ally.chanterTethered = stillTethered;
    ally.speed = computeEffectiveEnemySpeed(ally, stillTethered);

    // Shattering crimson-gold sparks along each broken tether line
    for (const s of [0.22, 0.48, 0.74]) {
      const sx = lerp(sourceEnemy.x, ally.x, s);
      const sy = lerp(sourceEnemy.y - 12, ally.y - 12, s);
      nctx.spawnPixels(sx, sy, 3, s === 0.48 ? '#f4cc7a' : '#ff4f6d', 150);
    }

    const appliedLoss = applyDirectEnemyHpLoss(nctx, ally, 25);

    if (!ally.isBoss || (!isBossInvulnerable(ally) && (ally.staggerImmuneTimer || 0) <= 0)) {
      ally.aiState = 'stagger';
      ally.staggerTimer = Math.max(ally.staggerTimer || 0, 1.1);
      ally.parryable = false;
      director.releaseAttackToken(ally);
    }

    nctx.spawnPixels(ally.x, ally.y - 10, 8, '#ff4f6d', 165);
    nctx.spawnPixels(ally.x, ally.y - 10, 4, '#f4cc7a', 145);
    if (appliedLoss > 0) {
      emitArenaPopup(nctx, ally.x, ally.y - (ally.radius || 16), `-${appliedLoss}`, '#ff4f6d', 12);
    }

    if (ally.hp <= 0) {
      nctx.killEnemy(ally);
    }
  }
}

export function handleEnemyDeathEffects(ctx, enemy) {
  if (!enemy || enemy._deathEffectsHandled) return;
  enemy._deathEffectsHandled = true;
  enemy.dead = true;

  const nctx = normalizeCtx(ctx);
  const director = getSquadDirector(nctx);
  director.releaseAttackToken(enemy);

  // 1. Chanter & Sanguine Prior Death Backlash: -25 damage + 1.1s stagger to tethered allies
  if (enemy.type === 'chanter' || enemy.type === 'midboss_prior') {
    shatterBloodTethers(nctx, enemy);
  }
  if (
    enemy.type === 'chanter' &&
    Array.isArray(nctx.state.spawnRifts) &&
    nctx.state.spawnRifts.length > 0
  ) {
    nctx.state.spawnRifts = nctx.state.spawnRifts.filter(
      (r) => !(r && r.spawnSpec && r.spawnSpec.summonerId === enemy.id)
    );
  }

  // Detach if this enemy was tethered by a Chanter or Sanguine Prior
  if (enemy.tetheredBy) {
    const ch = enemy.tetheredBy;
    if (ch.tetherTarget === enemy) ch.tetherTarget = null;
    if (Array.isArray(ch.tetherTargets)) {
      ch.tetherTargets = ch.tetherTargets.filter((t) => t !== enemy);
    }
    enemy.tetheredBy = null;
    enemy.chanterTethered = false;
  }

  // 2. Bomber Volatile Death Flask
  if (enemy.type === 'bomber' && !enemy._deathMortarSpawned) {
    enemy._deathMortarSpawned = true;
    nctx.state.mortars.push({
      startX: enemy.x,
      startY: enemy.y,
      x: enemy.x,
      y: enemy.y,
      targetX: enemy.x,
      targetY: enemy.y,
      z: 6,
      elapsed: 0,
      duration: 0.78,
      blastRadius: 68,
      playerDamage: 45,
      enemyDamage: 52,
      droppedOnDeath: true,
      mortarKind: 'lit_bomb'
    });
  }

  // 3. Archetype-Specific Custom Death Hook
  const handler = ARCHETYPE_HANDLERS[enemy.type];
  if (handler && typeof handler.onDeath === 'function') {
    handler.onDeath(nctx, enemy);
  }

  // 4. Deterministic Per-Player Sustain Drops (At Most 1 Per Player Per Boss Wave)
  const activeParty = getActivePartyPlayers(nctx).slice(0, 4);
  const fallbackPartyCount = clamp(
    Math.round(
      Number(enemy.partySizeAtSpawn ?? nctx.state.partySize) ||
        (activeParty.length > 0 ? activeParty.length : 1)
    ),
    1,
    4
  );

  const waveKey = Math.max(0, Math.trunc(Number(nctx.state.waveIndex) || 0));
  if (!nctx.state._bossDropWaveLedger || nctx.state._bossDropWaveLedger.waveIndex !== waveKey) {
    nctx.state._bossDropWaveLedger = {
      waveIndex: waveKey,
      hearts: new Set(),
      vials: new Set()
    };
  }
  const dropLedger = nctx.state._bossDropWaveLedger;

  const buildBossDropDescriptors = (claimedSet) => {
    const list = [];
    if (activeParty.length > 0) {
      for (let i = 0; i < activeParty.length; i++) {
        const pl = activeParty[i];
        const slot = typeof pl.slot === 'number' ? pl.slot : i;
        const ownerKey = pl.id ? `id:${pl.id}` : `slot:${slot}`;
        if (claimedSet.has(ownerKey)) continue;
        claimedSet.add(ownerKey);
        list.push({
          ownerId: pl.id ?? null,
          ownerSlot: slot,
          ownerColor: pl.paletteColor ?? pl.color ?? null,
          waveIndex: waveKey
        });
      }
    } else {
      for (let s = 0; s < fallbackPartyCount; s++) {
        const ownerKey = `slot:${s}`;
        if (claimedSet.has(ownerKey)) continue;
        claimedSet.add(ownerKey);
        list.push({
          ownerId: null,
          ownerSlot: s,
          ownerColor: null,
          waveIndex: waveKey
        });
      }
    }
    return list;
  };

  const isMajorBoss = BOSS_IDS.includes(enemy.type) || Boolean(enemy.isMajorBoss);
  const isWarden =
    !isMajorBoss && (WARDEN_IDS.includes(enemy.type) || Boolean(enemy.isWarden));

  if (isMajorBoss) {
    // Banish any remaining boss-summoned minions & pending summon rifts belonging to this slain Major Boss
    if (Array.isArray(nctx.state.spawnRifts) && nctx.state.spawnRifts.length > 0) {
      nctx.state.spawnRifts = nctx.state.spawnRifts.filter(
        (r) => !(r && r.spawnSpec && r.spawnSpec.summonerBossId === enemy.id)
      );
    }
    for (const m of nctx.state.enemies) {
      if (m && m !== enemy && !m.dead && m.isBossMinion && m.summonerBossId === enemy.id) {
        m._noDropsOnBanish = true;
        m.hp = 0;
        m.dead = true;
        director.releaseAttackToken(m);
        nctx.spawnPixels(m.x, m.y - 8, 7, '#e02443', 145);
      }
    }
  }

  if (enemy._noDropsOnBanish || enemy.isSummonedMinion) {
    return;
  }

  if (isMajorBoss && POTION_DROP_CONFIG.bossGuaranteedLarge) {
    const count = Math.max(1, activeParty.length || fallbackPartyCount);
    const spreadR = count > 1 ? 26 : 0;
    for (let i = 0; i < count; i++) {
      const ang = (i * TAU) / count;
      spawnSustainPickup(
        nctx,
        'large_potion',
        enemy.x + Math.cos(ang) * spreadR,
        enemy.y + Math.sin(ang) * spreadR
      );
    }
  } else if (isWarden && POTION_DROP_CONFIG.wardenGuaranteedLarge) {
    const hasLivingSentinelSibling =
      enemy.type === 'midboss_sentinels' &&
      nctx.state.enemies.some(
        (o) =>
          o &&
          o !== enemy &&
          !o.dead &&
          o.hp > 0 &&
          o.type === 'midboss_sentinels' &&
          (!enemy.duoGroupId || o.duoGroupId === enemy.duoGroupId)
      );
    if (!hasLivingSentinelSibling) {
      const count = Math.max(1, activeParty.length || fallbackPartyCount);
      const spreadR = count > 1 ? 24 : 0;
      for (let i = 0; i < count; i++) {
        const ang = (i * TAU) / count;
        spawnSustainPickup(
          nctx,
          'large_potion',
          enemy.x + Math.cos(ang) * spreadR,
          enemy.y + Math.sin(ang) * spreadR
        );
      }
    }
  } else if (enemy.isBossMinion) {
    const summoner = enemy.summonerBossId
      ? nctx.state.enemies.find((o) => o && o.id === enemy.summonerBossId)
      : null;
    const prevMinionDrops = summoner ? summoner.minionDropsSpawned || 0 : 0;
    if (prevMinionDrops < 2 && simRandom() < 0.22) {
      if (summoner) summoner.minionDropsSpawned = prevMinionDrops + 1;
      spawnSustainPickup(nctx, 'small_potion', enemy.x, enemy.y);
    }
  } else if (enemy.isElite) {
    const roll = simRandom();
    if (roll < POTION_DROP_CONFIG.eliteLargeChance) {
      spawnSustainPickup(nctx, 'large_potion', enemy.x, enemy.y);
    } else if (roll < POTION_DROP_CONFIG.eliteLargeChance + POTION_DROP_CONFIG.eliteSmallChance) {
      spawnSustainPickup(nctx, 'small_potion', enemy.x, enemy.y);
    }
  } else if (simRandom() < POTION_DROP_CONFIG.regularSmallChance) {
    spawnSustainPickup(nctx, 'small_potion', enemy.x, enemy.y);
  }
}

// ----------------------------------------------------------------------------
// 11. BASELINE CO-OP ARCHETYPE HANDLERS (OVERRIDABLE VIA registerArchetypeHandler)
// ----------------------------------------------------------------------------
// Per-archetype movement physics: acceleration, deceleration, mass (knockback & separation),
// weighty knockback decay, and gait cadence (stride rhythm).
const ARCHETYPE_PHYSICS = Object.freeze({
  ghoul:               { accel: 760, decel: 920, mass: 0.72, kbDamp: 7.2,  gaitAmp: 0.14, gaitFreq: 10.5 },
  acolyte:             { accel: 560, decel: 720, mass: 0.85, kbDamp: 7.8,  gaitAmp: 0.06, gaitFreq: 6.2 },
  knight:              { accel: 480, decel: 660, mass: 1.45, kbDamp: 10.2, gaitAmp: 0.09, gaitFreq: 6.4 },
  shieldbearer:        { accel: 380, decel: 580, mass: 1.95, kbDamp: 11.8, gaitAmp: 0.07, gaitFreq: 5.2 },
  bomber:              { accel: 520, decel: 680, mass: 0.92, kbDamp: 8.2,  gaitAmp: 0.11, gaitFreq: 7.8 },
  crossbow:            { accel: 540, decel: 700, mass: 0.90, kbDamp: 8.0,  gaitAmp: 0.07, gaitFreq: 6.8 },
  wraith:              { accel: 820, decel: 620, mass: 0.78, kbDamp: 6.8,  gaitAmp: 0.04, gaitFreq: 4.5 },
  flagellant:          { accel: 840, decel: 880, mass: 0.86, kbDamp: 7.5,  gaitAmp: 0.16, gaitFreq: 11.4 },
  chanter:             { accel: 500, decel: 680, mass: 0.95, kbDamp: 8.4,  gaitAmp: 0.05, gaitFreq: 5.6 },
  lancer:              { accel: 620, decel: 720, mass: 1.38, kbDamp: 9.8,  gaitAmp: 0.10, gaitFreq: 7.6 },
  censer:              { accel: 440, decel: 620, mass: 1.30, kbDamp: 9.6,  gaitAmp: 0.08, gaitFreq: 5.8 },
  executioner:         { accel: 330, decel: 540, mass: 2.15, kbDamp: 12.2, gaitAmp: 0.12, gaitFreq: 4.6 },
  midboss_gatekeeper:  { accel: 440, decel: 620, mass: 3.4,  kbDamp: 13.0, gaitAmp: 0.08, gaitFreq: 5.4 },
  midboss_prior:       { accel: 480, decel: 640, mass: 3.0,  kbDamp: 12.5, gaitAmp: 0.05, gaitFreq: 5.0 },
  midboss_sentinels:   { accel: 560, decel: 680, mass: 3.1,  kbDamp: 12.6, gaitAmp: 0.09, gaitFreq: 6.8 },
  midboss_inquisitor:  { accel: 460, decel: 620, mass: 3.3,  kbDamp: 12.8, gaitAmp: 0.07, gaitFreq: 5.6 },
  midboss_crimson_hand:{ accel: 580, decel: 700, mass: 3.2,  kbDamp: 12.8, gaitAmp: 0.09, gaitFreq: 7.0 },
  boss_warden:         { accel: 420, decel: 600, mass: 5.2,  kbDamp: 14.0, gaitAmp: 0.08, gaitFreq: 4.8 },
  boss_archon:         { accel: 500, decel: 640, mass: 4.8,  kbDamp: 13.6, gaitAmp: 0.04, gaitFreq: 4.4 },
  boss_twinblade:      { accel: 760, decel: 780, mass: 4.5,  kbDamp: 13.2, gaitAmp: 0.09, gaitFreq: 8.2 },
  boss_reaper:         { accel: 480, decel: 620, mass: 5.0,  kbDamp: 13.8, gaitAmp: 0.07, gaitFreq: 5.2 },
  boss_sovereign:      { accel: 520, decel: 660, mass: 5.6,  kbDamp: 14.4, gaitAmp: 0.04, gaitFreq: 4.2 }
});

const DEFAULT_PHYSICS = Object.freeze({
  accel: 540,
  decel: 700,
  mass: 1.0,
  kbDamp: 8.5,
  gaitAmp: 0.08,
  gaitFreq: 7.0
});

function getArchetypePhysics(e) {
  return ARCHETYPE_PHYSICS[e.type] || DEFAULT_PHYSICS;
}

// Zero-allocation reusable spatial hash grid for O(n) enemy separation,
// bounded neighbor queries, and friendly-bullet avoidance steering.
class ArenaSpatialGrid {
  constructor(cellSize = 72, maxW = 1440, maxH = 920) {
    this.cellSize = cellSize;
    this.invCell = 1 / cellSize;
    this.cols = Math.ceil(maxW / cellSize) + 1;
    this.rows = Math.ceil(maxH / cellSize) + 1;
    this.cellHead = new Int32Array(this.cols * this.rows);
    this.nextIdx = new Int32Array(256);
    this.items = null;
    this.count = 0;
  }

  rebuild(list, filterFn = null) {
    this.cellHead.fill(-1);
    this.items = list;
    const n = Array.isArray(list) ? list.length : 0;
    this.count = n;
    if (n > this.nextIdx.length) {
      let cap = this.nextIdx.length;
      while (cap < n) cap *= 2;
      this.nextIdx = new Int32Array(cap);
    }
    const cols = this.cols;
    const rows = this.rows;
    const inv = this.invCell;
    const heads = this.cellHead;
    const next = this.nextIdx;
    for (let i = 0; i < n; i++) {
      const item = list[i];
      if (!item || (filterFn && !filterFn(item))) {
        next[i] = -1;
        continue;
      }
      let cx = Math.floor((item.x || 0) * inv);
      let cy = Math.floor((item.y || 0) * inv);
      if (cx < 0) cx = 0;
      else if (cx >= cols) cx = cols - 1;
      if (cy < 0) cy = 0;
      else if (cy >= rows) cy = rows - 1;
      const cell = cy * cols + cx;
      next[i] = heads[cell];
      heads[cell] = i;
    }
  }
}

const enemySpatialGrid = new ArenaSpatialGrid(72, 1440, 920);
const hostileProjSpatialGrid = new ArenaSpatialGrid(96, 1440, 920);
const bulletAvoidScratch = { x: 0, y: 0, urgency: 0 };
let activeEnemyUpdateCtx = null;
const MAX_NEIGHBOR_CHECKS = 20;
const MAX_BULLET_AVOID_CHECKS = 12;

function isEnemyActiveForGrid(e) {
  return Boolean(e && !e.dead && e.hp > 0 && (e.z || 0) <= 20);
}

function isHostileProjForGrid(p) {
  return Boolean(p && !p.dead && !p.friendly);
}

// Steers regular enemies laterally away from nearby allies' bullets using the spatial grid.
// Zero per-frame heap allocations; bounded to at most MAX_BULLET_AVOID_CHECKS projectiles.
function computeFriendlyBulletAvoidance(enemy, speedHint, arena, out) {
  out.x = 0;
  out.y = 0;
  out.urgency = 0;
  const nctx = activeEnemyUpdateCtx;
  if (!nctx || nctx.state._disableBulletAvoidance) return out;
  if (!enemy || enemy.isBoss || enemy.isBossMinion || (enemy.z || 0) > 20 || hostileProjSpatialGrid.count <= 0) {
    return out;
  }

  const projs = hostileProjSpatialGrid.items;
  if (!projs) return out;
  const heads = hostileProjSpatialGrid.cellHead;
  const next = hostileProjSpatialGrid.nextIdx;
  const cols = hostileProjSpatialGrid.cols;
  const rows = hostileProjSpatialGrid.rows;
  const inv = hostileProjSpatialGrid.invCell;

  let baseCx = Math.floor((enemy.x || 0) * inv);
  let baseCy = Math.floor((enemy.y || 0) * inv);
  if (baseCx < 0) baseCx = 0;
  else if (baseCx >= cols) baseCx = cols - 1;
  if (baseCy < 0) baseCy = 0;
  else if (baseCy >= rows) baseCy = rows - 1;

  const r = enemy.radius || 15;
  const effArena = arena || DEFAULT_ARENA;
  const pad = (effArena.wallPad ?? 56) + r + 16;
  const baseSpd = Math.max(speedHint || enemy.speed || 180, 210);
  let checks = 0;
  let ax = 0;
  let ay = 0;
  let maxUrg = 0;

  for (let dy = -1; dy <= 1; dy++) {
    const cy = baseCy + dy;
    if (cy < 0 || cy >= rows) continue;
    const rowOff = cy * cols;
    for (let dx = -1; dx <= 1; dx++) {
      const cx = baseCx + dx;
      if (cx < 0 || cx >= cols) continue;
      let idx = heads[rowOff + cx];
      while (idx !== -1) {
        const p = projs[idx];
        idx = next[idx];
        if (!p || p.dead || p.friendly || p.owner === enemy) continue;
        // Boss-summoned minions march through their master boss's bullet curtains instead of fleeing to corners
        if (enemy.isBossMinion && p.owner && p.owner.isMajorBoss) continue;
        checks++;
        if (checks > MAX_BULLET_AVOID_CHECKS) break;

        const pvx = p.vx || 0;
        const pvy = p.vy || 0;
        const pSpdSq = pvx * pvx + pvy * pvy;
        if (pSpdSq < 625) continue;

        const rx = enemy.x - p.x;
        const ry = enemy.y - p.y;
        const distSq = rx * rx + ry * ry;
        if (distSq > 225 * 225) continue;

        const tClosest = (rx * pvx + ry * pvy) / pSpdSq;
        if (tClosest < -0.04 || tClosest > 0.78) continue;

        const tc = tClosest < 0 ? 0 : tClosest;
        const cpx = rx - pvx * tc;
        const cpy = ry - pvy * tc;
        const closestDist = Math.hypot(cpx, cpy);
        const dangerR = r + (p.radius || 9) + 28;
        if (closestDist >= dangerR) continue;

        const pSpd = Math.sqrt(pSpdSq);
        const bux = pvx / pSpd;
        const buy = pvy / pSpd;
        const perpX = -buy;
        const perpY = bux;
        const side = cpx * perpX + cpy * perpY;

        let dodgeSign;
        if (Math.abs(side) > 1.5) {
          dodgeSign = side > 0 ? 1 : -1;
        } else {
          const testAx = enemy.x + perpX * 48;
          const testAy = enemy.y + perpY * 48;
          const testBx = enemy.x - perpX * 48;
          const testBy = enemy.y - perpY * 48;
          const aWall = testAx < pad || testAx > effArena.w - pad || testAy < pad || testAy > effArena.h - pad;
          const bWall = testBx < pad || testBx > effArena.w - pad || testBy < pad || testBy > effArena.h - pad;
          if (aWall && !bWall) dodgeSign = -1;
          else if (bWall && !aWall) dodgeSign = 1;
          else dodgeSign = enemy.strafeSeed || 1;
        }

        const timeFactor = clamp(1.18 - tc / 0.78, 0.38, 1.0);
        const radialFactor = clamp((dangerR - closestDist) / dangerR, 0.15, 1.0);
        const urg = radialFactor * timeFactor;
        if (urg > maxUrg) maxUrg = urg;

        const pushSpd = baseSpd * (1.25 + 0.85 * urg);
        ax += perpX * dodgeSign * pushSpd;
        ay += perpY * dodgeSign * pushSpd;
        if (tc < 0.12 && closestDist < r + (p.radius || 9) + 6) {
          ax += bux * baseSpd * 0.22;
          ay += buy * baseSpd * 0.22;
        }
      }
      if (checks > MAX_BULLET_AVOID_CHECKS) break;
    }
    if (checks > MAX_BULLET_AVOID_CHECKS) break;
  }

  out.x = ax;
  out.y = ay;
  out.urgency = maxUrg;
  return out;
}

// Smooth steering with acceleration/deceleration, pillar lookahead avoidance,
// friendly-bullet avoidance, and per-archetype gait cadence. Zero per-frame heap allocations.
function steerMoveEntity(enemy, desiredVx, desiredVy, dt, arena = DEFAULT_ARENA, maxSpeedOverride = 0) {
  const phys = getArchetypePhysics(enemy);
  const effArena = arena || DEFAULT_ARENA;
  const desSpeed = Math.hypot(desiredVx, desiredVy);

  let adjVx = desiredVx;
  let adjVy = desiredVy;

  // Friendly-bullet avoidance steering (regular enemies weave out of allies' projectile lanes)
  const bAvoid = computeFriendlyBulletAvoidance(
    enemy,
    maxSpeedOverride > 0 ? maxSpeedOverride : Math.max(desSpeed, enemy.speed || 160),
    effArena,
    bulletAvoidScratch
  );
  let dodgingBullet = false;
  if (bAvoid.urgency > 0.05) {
    dodgingBullet = true;
    const intentKeep = clamp(1 - bAvoid.urgency * 0.55, 0.35, 1.0);
    adjVx = adjVx * intentKeep + bAvoid.x;
    adjVy = adjVy * intentKeep + bAvoid.y;
    const dodgeCap =
      Math.max(maxSpeedOverride > 0 ? maxSpeedOverride : desSpeed, enemy.speed || 160) * 1.24;
    const lenAfter = Math.hypot(adjVx, adjVy);
    if (lenAfter > dodgeCap && lenAfter > 1e-5) {
      const sc = dodgeCap / lenAfter;
      adjVx *= sc;
      adjVy *= sc;
    }
  }

  // Pillar lookahead avoidance whisker so enemies arc smoothly around stone pillars instead of scraping
  const steerSpeed = Math.hypot(adjVx, adjVy);
  if (steerSpeed > 6 && (enemy.z || 0) <= 20) {
    const ux = adjVx / steerSpeed;
    const uy = adjVy / steerSpeed;
    const r = enemy.radius || 15;
    const lookAhead = r + 38;
    const pillars = effArena.pillars || DEFAULT_ARENA.pillars;
    let avoidX = 0;
    let avoidY = 0;
    for (let i = 0; i < pillars.length; i++) {
      const pil = pillars[i];
      const toPx = pil.x - enemy.x;
      const toPy = pil.y - enemy.y;
      const proj = toPx * ux + toPy * uy;
      if (proj < -pil.r || proj > lookAhead + pil.r) continue;
      const perpX = toPx - ux * proj;
      const perpY = toPy - uy * proj;
      const perpD = Math.hypot(perpX, perpY);
      const clearance = r + pil.r + 14;
      if (perpD < clearance) {
        const urgency = (clearance - perpD) / clearance;
        // Pick tangent side consistently using strafeSeed when head-on
        let tx, ty;
        if (perpD > 0.5) {
          tx = -perpX / perpD;
          ty = -perpY / perpD;
        } else {
          const s = enemy.strafeSeed || 1;
          tx = -uy * s;
          ty = ux * s;
        }
        avoidX += tx * steerSpeed * urgency * 1.15;
        avoidY += ty * steerSpeed * urgency * 1.15;
      }
    }
    if (avoidX !== 0 || avoidY !== 0) {
      adjVx += avoidX;
      adjVy += avoidY;
      const cap =
        (maxSpeedOverride > 0 ? maxSpeedOverride : steerSpeed) * (dodgingBullet ? 1.24 : 1.0);
      const adjLen = Math.hypot(adjVx, adjVy);
      if (adjLen > cap && adjLen > 1e-5) {
        const sc = cap / adjLen;
        adjVx *= sc;
        adjVy *= sc;
      }
    }
  }

  // Smooth acceleration/deceleration toward target velocity
  const svx = enemy.steerVx || 0;
  const svy = enemy.steerVy || 0;
  const dvx = adjVx - svx;
  const dvy = adjVy - svy;
  const dLen = Math.hypot(dvx, dvy);
  const adjMag = Math.hypot(adjVx, adjVy);
  let rate = adjMag > Math.hypot(svx, svy) ? phys.accel : phys.decel;
  if (dodgingBullet) rate *= 2.35;
  const maxDelta = rate * dt;
  let nvx, nvy;
  if (dLen <= maxDelta || dLen <= 1e-5) {
    nvx = adjVx;
    nvy = adjVy;
  } else {
    const f = maxDelta / dLen;
    nvx = svx + dvx * f;
    nvy = svy + dvy * f;
  }
  enemy.steerVx = nvx;
  enemy.steerVy = nvy;

  // Per-archetype stride cadence (subtle rhythmic gait speed modulation while moving)
  const moveMag = Math.hypot(nvx, nvy);
  let gaitMult = 1.0;
  if (moveMag > 12) {
    enemy.gaitPhase = ((enemy.gaitPhase || 0) + dt * phys.gaitFreq) % TAU;
    gaitMult = 1 + Math.sin(enemy.gaitPhase) * phys.gaitAmp;
  }

  const slide = moveAndSlideEntity(enemy, nvx * gaitMult * dt, nvy * gaitMult * dt, effArena);

  // Project steering velocity along wall/pillar tangent on contact to eliminate corner jitter
  if (slide.hitWall) {
    if (slide.wallNormalX !== 0 && nvx * slide.wallNormalX < 0) enemy.steerVx = 0;
    if (slide.wallNormalY !== 0 && nvy * slide.wallNormalY < 0) enemy.steerVy = 0;
  }
  if (slide.hitPillar) {
    const vn = enemy.steerVx * slide.normalX + enemy.steerVy * slide.normalY;
    if (vn < 0) {
      enemy.steerVx -= vn * slide.normalX;
      enemy.steerVy -= vn * slide.normalY;
    }
  }
  return slide;
}

function getTargetFrontAngle(target) {
  if (!target) return 0;
  if (typeof target.aimAngle === 'number' && Number.isFinite(target.aimAngle)) {
    return target.aimAngle;
  }
  if (typeof target.lastMoveAngle === 'number' && Number.isFinite(target.lastMoveAngle)) {
    return target.lastMoveAngle;
  }
  return (target.facing || 1) >= 0 ? 0 : Math.PI;
}

// Flanker steering: actively circles around the player's blind spot (rear hemisphere opposite frontAngle)
// instead of charging head-on into the player's blade. Returns angleOffFront in radians [0..PI].
function stepFlankerCircleBehind(nctx, enemy, target, orbitRadius, speed, dt) {
  const frontAng = getTargetFrontAngle(target);
  const rearAng = normAngle(frontAng + Math.PI);
  const dxFromPl = enemy.x - target.x;
  const dyFromPl = enemy.y - target.y;
  const dist = Math.hypot(dxFromPl, dyFromPl) || 1;
  const angFromPl = Math.atan2(dyFromPl, dxFromPl);
  const angleOffFront = Math.abs(normAngle(angFromPl - frontAng));
  const deltaToRear = normAngle(rearAng - angFromPl);

  const arena = nctx.arena || DEFAULT_ARENA;
  const entR = enemy.radius || 15;
  const pad = (arena.wallPad ?? 56) + entR + 22;

  let turnDir;
  if (Math.abs(deltaToRear) > 2.85) {
    turnDir = enemy.strafeSeed || 1;
  } else {
    turnDir = deltaToRear >= 0 ? 1 : -1;
  }

  const probeAng = angFromPl + turnDir * 0.55;
  const probeX = target.x + Math.cos(probeAng) * orbitRadius;
  const probeY = target.y + Math.sin(probeAng) * orbitRadius;
  if (probeX < pad || probeX > arena.w - pad || probeY < pad || probeY > arena.h - pad) {
    const altAng = angFromPl - turnDir * 0.55;
    const altX = target.x + Math.cos(altAng) * orbitRadius;
    const altY = target.y + Math.sin(altAng) * orbitRadius;
    if (altX >= pad && altX <= arena.w - pad && altY >= pad && altY <= arena.h - pad) {
      turnDir = -turnDir;
      enemy.strafeSeed = turnDir;
    }
  }

  const stepArc = Math.min(Math.abs(deltaToRear), 0.78) * turnDir;
  const desiredAng = angleOffFront >= 2.15 ? rearAng + turnDir * 0.14 : angFromPl + stepArc;
  const effRadius = angleOffFront >= 2.15 ? Math.max(66, orbitRadius * 0.68) : orbitRadius;
  const rawDestX = target.x + Math.cos(desiredAng) * effRadius;
  const rawDestY = target.y + Math.sin(desiredAng) * effRadius;
  const dest = clampPointOutsideArenaObstacles(rawDestX, rawDestY, entR + 4, arena);

  const toDx = dest.x - enemy.x;
  const toDy = dest.y - enemy.y;
  const toDist = Math.hypot(toDx, toDy) || 1;
  const flankSpeed = angleOffFront < 2.0 ? speed * 1.08 : speed * 1.02;
  const slide = steerMoveEntity(
    enemy,
    (toDx / toDist) * flankSpeed,
    (toDy / toDist) * flankSpeed,
    dt,
    arena,
    flankSpeed
  );
  if (slide.hitWall) {
    enemy.strafeSeed = -(enemy.strafeSeed || 1);
  }
  enemy.facing = target.x >= enemy.x ? 1 : -1;
  return { angleOffFront, dist, rearAng };
}

function stepTowardPoint(enemy, destX, destY, speed, dt, arena) {
  const dx = destX - enemy.x;
  const dy = destY - enemy.y;
  const d = Math.hypot(dx, dy);
  if (d <= 2) {
    return steerMoveEntity(enemy, 0, 0, dt, arena, speed);
  }
  const arriveScale = d < 28 ? clamp(d / 28, 0.25, 1) : 1;
  const targetSpd = speed * arriveScale;
  return steerMoveEntity(enemy, (dx / d) * targetSpd, (dy / d) * targetSpd, dt, arena, speed);
}

// Spatial-grid helper for bounded local ally flank bias (O(1) capped checks)
function computeLocalAllyFlankBias(enemy, ux, uy, maxRange, extraPad, biasMag) {
  const list = enemySpatialGrid.items;
  if (!list || enemySpatialGrid.count <= 1) return 0;
  const heads = enemySpatialGrid.cellHead;
  const next = enemySpatialGrid.nextIdx;
  const cols = enemySpatialGrid.cols;
  const rows = enemySpatialGrid.rows;
  const inv = enemySpatialGrid.invCell;
  let bcx = Math.floor((enemy.x || 0) * inv);
  let bcy = Math.floor((enemy.y || 0) * inv);
  if (bcx < 0) bcx = 0;
  else if (bcx >= cols) bcx = cols - 1;
  if (bcy < 0) bcy = 0;
  else if (bcy >= rows) bcy = rows - 1;

  let checks = 0;
  for (let dy = -1; dy <= 1; dy++) {
    const cy = bcy + dy;
    if (cy < 0 || cy >= rows) continue;
    const rowOff = cy * cols;
    for (let dx = -1; dx <= 1; dx++) {
      const cx = bcx + dx;
      if (cx < 0 || cx >= cols) continue;
      let idx = heads[rowOff + cx];
      while (idx !== -1) {
        const o = list[idx];
        idx = next[idx];
        if (!o || o === enemy || o.dead || o.hp <= 0) continue;
        checks++;
        if (checks > MAX_NEIGHBOR_CHECKS) return 0;
        const ox = o.x - enemy.x;
        const oy = o.y - enemy.y;
        const proj = ox * ux + oy * uy;
        if (proj > 6 && proj < maxRange) {
          const side = ox * -uy + oy * ux;
          if (Math.abs(side) < (enemy.radius || 15) + (o.radius || 15) + extraPad) {
            return side >= 0 ? -biasMag : biasMag;
          }
        }
      }
    }
  }
  return 0;
}

// Active non-token pressure movement: closes to tighter surround slot AND actively circles/flanks instead of conga-lining
function stepPressureOrbit(nctx, enemy, target, director, ring, desiredRadius, speed, dt) {
  const slot = director.getSurroundSlotPos(nctx, enemy, target, ring, desiredRadius);
  const toSlotX = slot.x - enemy.x;
  const toSlotY = slot.y - enemy.y;
  const slotDist = Math.hypot(toSlotX, toSlotY);

  const dx = target.x - enemy.x;
  const dy = target.y - enemy.y;
  const dist = Math.hypot(dx, dy) || 1;
  const toTargetAng = Math.atan2(dy, dx);
  const tangentAng = toTargetAng + (enemy.strafeSeed || 1) * Math.PI * 0.5;

  // Bounded O(1) spatial-grid anti-conga-line check
  const ux = dx / dist;
  const uy = dy / dist;
  const flankBias = computeLocalAllyFlankBias(enemy, ux, uy, Math.min(dist - 10, 92), 12, 0.68);

  if (slotDist > 18) {
    const mx =
      (toSlotX / slotDist) * 0.84 +
      Math.cos(tangentAng) * (0.34 + Math.abs(flankBias) * 0.45) +
      -uy * flankBias;
    const my =
      (toSlotY / slotDist) * 0.84 +
      Math.sin(tangentAng) * (0.34 + Math.abs(flankBias) * 0.45) +
      ux * flankBias;
    const mlen = Math.hypot(mx, my) || 1;
    const slide = steerMoveEntity(
      enemy,
      (mx / mlen) * speed,
      (my / mlen) * speed,
      dt,
      nctx.arena,
      speed
    );
    if (slide.hitWall) {
      enemy.strafeSeed = -(enemy.strafeSeed || 1);
    }
  } else {
    const radialPull = dist > desiredRadius * 0.9 ? 0.35 : dist < desiredRadius * 0.6 ? -0.25 : 0.1;
    const mx = Math.cos(toTargetAng) * radialPull + Math.cos(tangentAng) * 0.85;
    const my = Math.sin(toTargetAng) * radialPull + Math.sin(tangentAng) * 0.85;
    const mlen = Math.hypot(mx, my) || 1;
    const slide = steerMoveEntity(
      enemy,
      (mx / mlen) * speed * 0.76,
      (my / mlen) * speed * 0.76,
      dt,
      nctx.arena,
      speed
    );
    if (slide.hitWall) {
      enemy.strafeSeed = -(enemy.strafeSeed || 1);
    }
  }
}

// Token-holding attacker ignores surround-slot radius and advances smoothly to hit range (with slight flank weave if blocked)
function stepDirectApproach(nctx, enemy, target, commitDist, speed, dt) {
  const dx = target.x - enemy.x;
  const dy = target.y - enemy.y;
  const dist = Math.hypot(dx, dy);
  enemy.facing = dx >= 0 ? 1 : -1;
  if (dist <= commitDist) {
    steerMoveEntity(enemy, 0, 0, dt, nctx.arena, speed);
    return true;
  }
  const ux = dx / dist;
  const uy = dy / dist;
  let vx = ux * speed;
  let vy = uy * speed;
  // Bounded O(1) spatial-grid side-step around allies blocking direct approach
  const dodge = computeLocalAllyFlankBias(enemy, ux, uy, Math.min(dist - 8, 68), 6, 0.45);
  if (dodge !== 0) {
    vx = (ux + -uy * dodge) * speed;
    vy = (uy + ux * dodge) * speed;
  }
  steerMoveEntity(enemy, vx, vy, dt, nctx.arena, speed);
  return Math.hypot(target.x - enemy.x, target.y - enemy.y) <= commitDist;
}

// Returns true if a living ally stands inside the firing corridor between shooter and target
function isShotBlockedByAlly(nctx, shooter, target, clearance = 14) {
  const dx = target.x - shooter.x;
  const dy = target.y - shooter.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 24) return false;
  const ux = dx / dist;
  const uy = dy / dist;
  const enemies = nctx.state.enemies;
  const limit = Math.min(enemies.length, 32);
  for (let i = 0; i < limit; i++) {
    const o = enemies[i];
    if (!o || o === shooter || o.dead || o.hp <= 0 || (o.spawnTimer || 0) > 0) continue;
    const ox = o.x - shooter.x;
    const oy = o.y - shooter.y;
    const proj = ox * ux + oy * uy;
    if (proj <= 10 || proj >= dist - 14) continue;
    const perp = Math.abs(ox * -uy + oy * ux);
    if (perp < (o.radius || 15) + clearance) {
      return true;
    }
  }
  return false;
}

const KITE_ESCAPE_OFFSETS = Object.freeze([0, 0.55, -0.55, 1.12, -1.12, 1.65, -1.65, 2.05, -2.05]);

// Smart ranged kiting, strafing, corner/pillar escape, and lateral repositioning around allies
function stepRangedKiteAndStrafe(
  nctx,
  enemy,
  target,
  director,
  minPrefDist,
  idealDist,
  maxPrefDist,
  speed,
  dt,
  blocked = false
) {
  const dx = target.x - enemy.x;
  const dy = target.y - enemy.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const side = enemy.strafeSeed || 1;
  const tx = -uy * side;
  const ty = ux * side;
  const arena = nctx.arena || DEFAULT_ARENA;
  const pad = (arena.wallPad ?? 56) + (enemy.radius || 15);
  const minX = pad + 4;
  const maxX = arena.w - pad - 4;
  const minY = pad + 4;
  const maxY = arena.h - pad - 4;
  const pillars = arena.pillars || DEFAULT_ARENA.pillars;

  let vx = 0;
  let vy = 0;
  let speedCap = enemy.isBossMinion ? speed * 1.2 : speed * 1.24;
  if (enemy.isBossMinion) {
    if (blocked) {
      const radial = dist < minPrefDist ? -0.25 : dist > maxPrefDist ? 0.25 : 0;
      vx = (tx * 0.96 + ux * radial) * speed * 1.18;
      vy = (ty * 0.96 + uy * radial) * speed * 1.18;
    } else if (dist < minPrefDist) {
      vx = (-ux * 0.82 + tx * 0.57) * speed * 1.05;
      vy = (-uy * 0.82 + ty * 0.57) * speed * 1.05;
    } else if (dist > maxPrefDist) {
      vx = (ux * 0.86 + tx * 0.35) * speed * 1.1;
      vy = (uy * 0.86 + ty * 0.35) * speed * 1.1;
    } else {
      const pull = clamp((dist - idealDist) / 140, -0.35, 0.35);
      vx = (ux * pull + tx * 0.92) * speed * 0.88;
      vy = (uy * pull + ty * 0.92) * speed * 0.88;
    }
  } else if (blocked) {
    const radial = dist < minPrefDist ? -0.45 : dist > maxPrefDist ? 0.25 : 0;
    vx = (tx * 0.90 + ux * radial) * speed * 1.24;
    vy = (ty * 0.90 + uy * radial) * speed * 1.24;
  } else if (dist < minPrefDist) {
    const awayAng = Math.atan2(-uy, -ux);
    const lookD = 125;
    let bestDirX = -ux;
    let bestDirY = -uy;
    let bestScore = -1e9;
    for (let k = 0; k < KITE_ESCAPE_OFFSETS.length; k++) {
      const off = KITE_ESCAPE_OFFSETS[k] * side;
      const ca = awayAng + off;
      const cdx = Math.cos(ca);
      const cdy = Math.sin(ca);
      const px = clamp(enemy.x + cdx * lookD, minX, maxX);
      const py = clamp(enemy.y + cdy * lookD, minY, maxY);
      const movedDist = Math.hypot(px - enemy.x, py - enemy.y);
      const nextTargetDist = Math.hypot(px - target.x, py - target.y);

      const wallMarginX = Math.min(px - minX, maxX - px);
      const wallMarginY = Math.min(py - minY, maxY - py);
      const cornerX = wallMarginX < 140 ? 140 - wallMarginX : 0;
      const cornerY = wallMarginY < 140 ? 140 - wallMarginY : 0;
      const cornerTrapPen = cornerX > 0 && cornerY > 0 ? cornerX * cornerY * 0.028 : 0;
      const wallPen =
        (wallMarginX < 70 ? (70 - wallMarginX) * 1.5 : 0) +
        (wallMarginY < 70 ? (70 - wallMarginY) * 1.5 : 0);
      let pilPen = 0;
      for (let p = 0; p < pillars.length; p++) {
        const pil = pillars[p];
        const pd = Math.hypot(px - pil.x, py - pil.y);
        if (pd < pil.r + 36) pilPen += (pil.r + 36 - pd) * 2.5;
      }

      // Momentum hysteresis keeps corner-rounding smooth without flipping back into dead ends
      const prevDot =
        Number.isFinite(enemy._kiteDirX) && Number.isFinite(enemy._kiteDirY)
          ? cdx * enemy._kiteDirX + cdy * enemy._kiteDirY
          : 0;
      const score =
        nextTargetDist * 1.25 +
        movedDist * 0.45 -
        wallPen -
        cornerTrapPen -
        pilPen -
        Math.abs(off) * 10 +
        prevDot * 28;
      if (score > bestScore) {
        bestScore = score;
        bestDirX = cdx;
        bestDirY = cdy;
      }
    }
    enemy._kiteDirX = bestDirX;
    enemy._kiteDirY = bestDirY;
    const kiteSpd = speed * (dist < minPrefDist * 0.90 ? 1.58 : 1.32);
    vx = bestDirX * kiteSpd;
    vy = bestDirY * kiteSpd;
    speedCap = kiteSpd;
  } else if (dist > maxPrefDist) {
    vx = (ux * 0.86 + tx * 0.35) * speed * 1.1;
    vy = (uy * 0.86 + ty * 0.35) * speed * 1.1;
  } else {
    const pull = clamp((dist - idealDist) / 140, -0.38, 0.38);
    vx = (ux * pull + tx * 0.92) * speed * 0.92;
    vy = (uy * pull + ty * 0.92) * speed * 0.92;
  }

  const slide = steerMoveEntity(enemy, vx, vy, dt, arena, speedCap);
  if (slide.hitWall) {
    enemy.strafeSeed = -side;
  }
  return slide;
}

// Shieldbearer ally-guard lookup: finds nearest vulnerable ranged/caster ally to interpose in front of
function findAllyToGuard(nctx, shieldbearer, target) {
  let best = null;
  let bestScore = 1e9;
  const enemies = nctx.state.enemies;
  for (let i = 0; i < enemies.length; i++) {
    const o = enemies[i];
    if (!o || o === shieldbearer || o.dead || o.hp <= 0 || (o.spawnTimer || 0) > 0) continue;
    if (
      o.type !== 'acolyte' &&
      o.type !== 'crossbow' &&
      o.type !== 'chanter' &&
      o.type !== 'bomber'
    ) {
      continue;
    }
    const dToAlly = Math.hypot(o.x - shieldbearer.x, o.y - shieldbearer.y);
    if (dToAlly > 340) continue;
    const dAllyToTarget = Math.hypot(target.x - o.x, target.y - o.y);
    if (dAllyToTarget < 70 || dAllyToTarget > 560) continue;
    const score = dToAlly + dAllyToTarget * 0.35;
    if (score < bestScore) {
      bestScore = score;
      best = o;
    }
  }
  return best;
}

function rotateAngleToward(cur, target, maxStep) {
  const diff = normAngle(target - cur);
  if (Math.abs(diff) <= maxStep) return normAngle(target);
  return normAngle(cur + (diff < 0 ? -maxStep : maxStep));
}

function clampPointOutsideArenaObstacles(rawX, rawY, radius, arena = DEFAULT_ARENA) {
  const probe = { x: rawX, y: rawY, radius: radius || 15 };
  resolveArenaBoundsAndPillars(probe, arena);
  return { x: probe.x, y: probe.y };
}

function tryHitPlayersInShape(nctx, enemy, damage, opts, shapePredicate) {
  const living = getLivingPlayers(nctx);
  if (!(enemy.hitTargets instanceof Set)) enemy.hitTargets = new Set();
  const srcX = typeof opts?.srcX === 'number' ? opts.srcX : enemy.x;
  const srcY = typeof opts?.srcY === 'number' ? opts.srcY : enemy.y;

  for (const p of living) {
    if (enemy.dead || enemy.aiState === 'stagger') break;
    if (enemy.hitTargets.has(p)) continue;
    if (shapePredicate(p)) {
      if ((p.dashTimer || 0) > 0 && (p.iframes || 0) > 0) {
        continue;
      }
      // Do not consume strike target record while target is still in mercy hurt i-frames (unless actively parrying/shielding)
      if (
        (p.iframes || 0) > 0 &&
        !p.shieldActive &&
        (p.shieldPowerWindow || 0) <= 0 &&
        (p.parryDeflectGrace || 0) <= 0
      ) {
        continue;
      }
      enemy.hitTargets.add(p);
      enemy.hitDone = true;
      applyDamageToPlayer(nctx, p, damage, srcX, srcY, {
        canParry: opts?.canParry !== false,
        canShield: opts?.canShield !== false,
        unblockable: Boolean(opts?.unblockable),
        attacker: enemy
      });
    }
  }
  return Boolean(enemy.dead || enemy.aiState === 'stagger');
}

function handleCommonStaggerAndRecover(director, enemy, dt, resumeState) {
  if (enemy.aiState === 'stagger') {
    enemy.parryable = false;
    enemy.unblockableMove = false;
    enemy.isBullCharging = false;
    enemy.chainsLeft = 0;
    enemy.meleeAttackType = '';
    enemy.meleeComboStep = 0;
    enemy.meleeComboTotal = 0;
    if (Array.isArray(enemy.summonTargets) && enemy.summonTargets.length > 0) {
      enemy.summonTargets = [];
    }
    enemy.eliteFollowupQueued = false;
    director.releaseAttackToken(enemy);
    enemy.staggerTimer -= dt;
    if (enemy.staggerTimer <= 0) {
      enemy.aiState = resumeState;
    }
    return true;
  }
  if (enemy.aiState === 'recover') {
    enemy.parryable = false;
    enemy.isBullCharging = false;
    enemy.meleeAttackType = '';
    enemy.meleeComboStep = 0;
    enemy.meleeComboTotal = 0;
    if (Array.isArray(enemy.summonTargets) && enemy.summonTargets.length > 0) {
      enemy.summonTargets = [];
    }
    director.releaseAttackToken(enemy);
    // Open a learnable vulnerable Punish Window after big boss/warden signature attacks
    if (
      enemy.isBoss &&
      !enemy._punishGrantedForRecover &&
      BOSS_PUNISH_MOVES.has(enemy.lastMove || '')
    ) {
      enemy._punishGrantedForRecover = true;
      const pDur = (enemy.phase || 1) >= 3 ? 0.85 : (enemy.phase || 1) === 2 ? 0.98 : 1.12;
      enemy.punishTimer = Math.max(enemy.punishTimer || 0, pDur);
      enemy.aiTimer = Math.max(enemy.aiTimer || 0, pDur);
    }
    enemy.aiTimer -= dt;
    if (enemy.aiTimer <= 0) {
      enemy._punishGrantedForRecover = false;
      enemy.punishTimer = 0;
      enemy.aiState = resumeState;
    }
    return true;
  }
  enemy._punishGrantedForRecover = false;
  return false;
}

export function getEnemySpriteFrame(e) {
  if (!e) return 0;
  const st = String(e.aiState || '');
  if (e.isBoss) {
    const inWindup =
      st.includes('windup') || st === 'leap_crouch' || st === 'blink_pre' || st === 'stagger';
    const inAct =
      st.includes('strike') || st.endsWith('_act') || st === 'leap_air' || st === 'axe_stuck';
    if (inWindup) return 2;
    if (inAct) return 3;
    return Math.floor((e.animTime || 0) * 5) % 2;
  }
  if (st.includes('windup') || st === 'blink_pre') return 4;
  if (st.includes('strike') || st === 'axe_stuck') return 5;
  return Math.floor((e.animTime || 0) * 8) % 4;
}

export function getBossSpriteDescriptor(e) {
  if (!e) return { group: 'boss_idle', idx: 0 };
  const st = String(e.aiState || '');
  const animT = Number(e.animTime) || 0;

  if (e.type === 'boss_reaper' || e.bossKind === 'reaper') {
    if (st === 'stagger') {
      return { group: 'boss_stagger', idx: 0 };
    }
    if (st === 'leap_crouch' || st === 'leap_air') {
      return { group: 'boss_leap', idx: st === 'leap_air' ? 1 : 0 };
    }
    if (st === 'execute_windup' || st === 'celestial_act') {
      return {
        group: 'boss_sweep',
        idx: st === 'execute_windup' ? 0 : Math.floor(animT * 8) % 2
      };
    }
    if (st === 'smash_windup' || st === 'smash_act') {
      return { group: 'boss_smash', idx: st === 'smash_windup' ? 0 : 1 };
    }
    return { group: 'boss_idle', idx: Math.floor(animT * 6) % 4 };
  }

  let group = 'boss_warden';
  if (e.spriteGroup && e.spriteGroup !== 'boss_idle') {
    group = e.spriteGroup;
  } else if (e.type && ARCHETYPE_DEFS[e.type]?.spriteGroup) {
    group = ARCHETYPE_DEFS[e.type].spriteGroup;
  } else if (e.bossKind) {
    const bk = String(e.bossKind);
    group = bk.startsWith('midboss_') || bk.startsWith('boss_') ? bk : `boss_${bk}`;
  }

  return { group, idx: getEnemySpriteFrame(e) };
}

function getWindupTelegraphMeta(e) {
  const prog =
    e.windupDuration > 0 ? clamp(1 - e.aiTimer / e.windupDuration, 0, 1) : 1;
  const isLocked = Boolean(e.telegraphLocked || e.aiTimer <= (e.lockDuration || 0.35));
  const isParryNow = Boolean(e.parryable);
  const ox = isLocked && typeof e.lockX === 'number' ? e.lockX : e.x;
  const oy = isLocked && typeof e.lockY === 'number' ? e.lockY : e.y;
  return { prog, isLocked, isParryNow, ox, oy };
}

// Baseline handler retained for non-melee zone units (e.g., censer until overridden)
function updateRegularMeleeArchetype(nctx, e, dt, director) {
  const resumeState = ARCHETYPE_DEFS[e.type]?.initialState || 'chase';
  if (handleCommonStaggerAndRecover(director, e, dt, resumeState)) return;

  const target = e.telegraphLocked
    ? e.currentTarget || director.selectTarget(nctx, e)
    : director.selectTarget(nctx, e);
  if (!target) return;

  const dx = target.x - e.x;
  const dy = target.y - e.y;
  const dist = Math.hypot(dx, dy);
  const toTarget = Math.atan2(dy, dx);

  if (e.aiState === 'chase') {
    e.facing = dx >= 0 ? 1 : -1;
    const slot = director.getSurroundSlotPos(nctx, e, target, e.surroundRing || 'mid');
    stepTowardPoint(e, slot.x, slot.y, e.speed, dt, nctx.arena);

    const triggerRange = e.type === 'censer' ? 112 : 86;
    if (dist <= triggerRange && e.attackCooldown <= 0) {
      if (director.requestAttackToken(nctx, e, e.tokenCost || 1.0, false)) {
        e.aiState = 'windup';
        e.strikeAngle = toTarget;
        const cfg = ARCHETYPE_DEFS[e.type];
        beginWindup(e, cfg.windupDuration, cfg.lockDuration);
        if (e.tokenCost >= 1.5) nctx.sfx?.heavyWarn?.();
      }
    }
  } else if (e.aiState === 'windup') {
    const lockState = updateWindupLock(e, dt, () => {
      const curTarget = e.currentTarget || target;
      if (!curTarget) return;
      const pred = director.predictTargetPos(curTarget, 0.14, nctx.arena, 36);
      e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
      e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
    });
    e.parryable = e.aiTimer < 0.24;
    if (lockState.finished) {
      e.aiState = 'strike';
      e.parryable = true;
      e.aiTimer = 0.20;
      if (e.type === 'censer') nctx.sfx?.miasmaWave?.();
      else if (e.type === 'bomber') nctx.sfx?.bomberFuse?.();
      else if (e.type === 'chanter') nctx.sfx?.chanterCast?.();
      else if (e.type === 'lancer') nctx.sfx?.lancerCharge?.();
    }
  } else if (e.aiState === 'strike') {
    e.aiTimer -= dt;
    if (e.type === 'censer') {
      tryHitPlayersInShape(nctx, e, 28, { canParry: true, canShield: true }, (p) =>
        isEntityInRing(p, e.lockX, e.lockY, 34, 108, 6)
      );
    } else {
      tryHitPlayersInShape(nctx, e, 20, { canParry: true, canShield: true }, (p) =>
        isEntityInCone(p, e.lockX, e.lockY, e.strikeAngle, 62, 0.62)
      );
    }
    if (e.aiState === 'stagger' || e.dead) return;
    if (e.aiTimer <= 0) {
      e.parryable = false;
      director.releaseAttackToken(e);
      if (e.type === 'censer') {
        nctx.state.hazardZones.push({
          x: e.x,
          y: e.y,
          r: 68,
          life: 3.2,
          maxLife: 3.2,
          tickTimer: 0.45,
          damage: 16
        });
      }
      e.aiState = 'recover';
      e.aiTimer = 0.48;
      e.attackCooldown = rand(0.95, 1.5);
    }
  }
}

// ============================================================================
// 11A. 7 MELEE, SHIELD & HEAVY REGULAR ARCHETYPE STATE MACHINES
// ============================================================================

// 1. GHOUL THRALL (~42 HP, role: rusher) — Fast high-speed pack rusher that alternates
//    distinct 'lunge' (narrow piercing OBB) and 'multi_combo' (2-3 beat feral claw flurry).
const GHOUL_LUNGE_COMMIT = 64;
const GHOUL_COMBO_COMMIT = 56;

const ghoulArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'inner';
    e.tokenCost = 1.0;
    e.chainsLeft = 0;
  },
  update(nctx, e, dt, director) {
    if (e.aiState === 'whiff_backstep') {
      e.parryable = false;
      e.meleeAttackType = '';
      e.meleeComboStep = 0;
      e.meleeComboTotal = 0;
      director.releaseAttackToken(e);
      e.aiState = 'chase';
    }

    if (handleCommonStaggerAndRecover(director, e, dt, 'chase')) return;

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;

    const beginGhoulAttack = () => {
      const aimAng = Math.atan2(target.y - e.y, target.x - e.x);
      const useCombo = e.pendingAttack === 'multi_combo';
      e.moveCounter = (e.moveCounter || 0) + 1;
      e.facing = Math.cos(aimAng) >= 0 ? 1 : -1;
      if (useCombo) {
        e.meleeAttackType = 'multi_combo';
        e.meleeComboTotal = e.isElite ? 3 : 2;
        e.meleeComboStep = 1;
        e.chainsLeft = e.meleeComboTotal - 1;
        e.strikeAngle = aimAng - 0.14;
        e.aiState = 'combo_windup';
        beginWindup(e, 0.40, 0.30);
      } else {
        e.meleeAttackType = 'lunge';
        e.meleeComboStep = 0;
        e.meleeComboTotal = 0;
        e.chainsLeft = 0;
        e.strikeAngle = aimAng;
        e.aiState = 'lunge_windup';
        beginWindup(e, 0.42, 0.30);
      }
    };

    if (e.aiState === 'chase') {
      e.facing = dx >= 0 ? 1 : -1;

      if (e.attackCooldown <= 0) {
        if (director.requestAttackToken(nctx, e, 1.0, false)) {
          e.pendingAttack = (e.moveCounter || 0) % 2 === 1 ? 'multi_combo' : 'lunge';
          e.aiState = 'approach';
          e.approachTimer = 2.8;
          const commitD = e.pendingAttack === 'multi_combo' ? GHOUL_COMBO_COMMIT : GHOUL_LUNGE_COMMIT;
          if (
            stepDirectApproach(nctx, e, target, commitD, e.speed * 1.14, dt) &&
            director.claimMeleeWindupBeat(target, nctx.state.time || 0, 0.24)
          ) {
            beginGhoulAttack();
          }
          return;
        }
      }

      const distNow = Math.hypot(dx, dy);
      if (distNow > 120) {
        stepDirectApproach(nctx, e, target, 76, e.speed * 1.04, dt);
      } else {
        stepPressureOrbit(nctx, e, target, director, 'inner', 56, e.speed, dt);
      }
    } else if (e.aiState === 'approach') {
      e.approachTimer = (e.approachTimer || 2.8) - dt;
      if (e.approachTimer <= 0) {
        director.releaseAttackToken(e);
        e.aiState = 'chase';
        e.attackCooldown = 0.18;
        return;
      }
      const commitD = e.pendingAttack === 'multi_combo' ? GHOUL_COMBO_COMMIT : GHOUL_LUNGE_COMMIT;
      if (
        stepDirectApproach(nctx, e, target, commitD, e.speed * 1.14, dt) &&
        director.claimMeleeWindupBeat(target, nctx.state.time || 0, 0.24)
      ) {
        beginGhoulAttack();
      }
    } else if (e.aiState === 'lunge_windup' || e.aiState === 'windup') {
      e.meleeAttackType = 'lunge';
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.10, nctx.arena, 32);
        e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });

      e.parryable = e.aiTimer <= 0.24;

      if (lockState.finished) {
        e.aiState = 'lunge_strike';
        e.aiTimer = 0.16;
        e.parryable = true;
        e.vx = Math.cos(e.strikeAngle) * 420;
        e.vy = Math.sin(e.strikeAngle) * 420;
        nctx.sfx?.slash?.(1, 1.18);
      }
    } else if (e.aiState === 'lunge_strike' || e.aiState === 'strike') {
      e.meleeAttackType = 'lunge';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);

      if (
        tryHitPlayersInShape(
          nctx,
          e,
          24,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        e.meleeAttackType = '';
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.22;
        e.attackCooldown = rand(0.22, 0.36);
      }
    } else if (e.aiState === 'combo_windup') {
      e.meleeAttackType = 'multi_combo';
      const step = Math.max(1, e.meleeComboStep || 1);
      const total = Math.max(step, e.meleeComboTotal || 2);
      const stepOff = step >= total && total >= 3 ? 0 : step % 2 === 1 ? -0.14 : 0.14;
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.08, nctx.arena, 30);
        e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x) + stepOff;
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });

      e.parryable = e.aiTimer <= 0.24;

      if (lockState.finished) {
        e.aiState = 'combo_strike';
        e.aiTimer = 0.14;
        e.parryable = true;
        const stepSpd = step >= total ? 340 : 260;
        e.vx = Math.cos(e.strikeAngle) * stepSpd;
        e.vy = Math.sin(e.strikeAngle) * stepSpd;
        nctx.sfx?.slash?.(1, 1.12 + step * 0.08);
      }
    } else if (e.aiState === 'combo_strike') {
      e.meleeAttackType = 'multi_combo';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);
      const beatDmg = shape?.isFinisher ? 24 : 16;

      if (
        tryHitPlayersInShape(
          nctx,
          e,
          beatDmg,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        if (e.chainsLeft > 0) {
          e.chainsLeft--;
          e.meleeComboStep = (e.meleeComboStep || 1) + 1;
          const nextTgt = director.selectTarget(nctx, e) || target;
          const total = Math.max(2, e.meleeComboTotal || 2);
          const nextOff = e.meleeComboStep >= total && total >= 3 ? 0 : e.meleeComboStep % 2 === 1 ? -0.14 : 0.14;
          if (nextTgt) {
            e.strikeAngle = Math.atan2(nextTgt.y - e.y, nextTgt.x - e.x) + nextOff;
            e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
          }
          e.aiState = 'combo_windup';
          beginWindup(e, 0.38, 0.30);
          return;
        }

        e.meleeAttackType = '';
        e.meleeComboStep = 0;
        e.meleeComboTotal = 0;
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.26;
        e.attackCooldown = rand(0.28, 0.44);
      }
    }
  },
  drawTelegraph(nctx, e, g) {
    const time = nctx.state.time || 0;
    if (e.aiState === 'lunge_windup' || e.aiState === 'combo_windup' || e.aiState === 'windup') {
      drawMeleeAttackTelegraph(g, e, time);
    } else if (e.aiState === 'lunge_strike' || e.aiState === 'combo_strike' || e.aiState === 'strike') {
      drawMeleeStrikeHitShape(g, e, time);
    }
  }
};

// 2. IRON HALBERDIER (~114 HP, role: rusher) — Heavy shock vanguard alternating
//    'charge' (204x44px bull-rush lane, pillar-crash self-stun) and 'wide_sweep' (144° halberd arc).
const KNIGHT_CHARGE_REACH = 204;
const KNIGHT_CHARGE_COMMIT = KNIGHT_CHARGE_REACH * 0.65;
const KNIGHT_SWEEP_REACH = 114;
const KNIGHT_SWEEP_COMMIT = KNIGHT_SWEEP_REACH * 0.72;
const KNIGHT_SWEEP_HALF_ANG = (72 * Math.PI) / 180;

const knightArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'mid';
    e.tokenCost = 1.5;
    e.bullCharger = true;
    e.eliteFollowupQueued = false;
  },
  update(nctx, e, dt, director) {
    if (handleCommonStaggerAndRecover(director, e, dt, 'chase')) return;

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const dist = Math.hypot(dx, dy);
    const toTarget = Math.atan2(dy, dx);

    if (e.aiState === 'chase') {
      e.facing = dx >= 0 ? 1 : -1;

      if (e.attackCooldown <= 0) {
        if (director.requestAttackToken(nctx, e, 1.5, false)) {
          const useSweep = dist <= 102 || (e.moveCounter || 0) % 2 === 1;
          e.pendingAttack = useSweep ? 'wide_sweep' : 'charge';
          e.aiState = 'approach';
          e.approachTimer = 3.0;
          return;
        }
      }

      if (dist > 145) {
        stepDirectApproach(nctx, e, target, 112, e.speed * 1.06, dt);
      } else {
        stepPressureOrbit(nctx, e, target, director, 'mid', 102, e.speed, dt);
      }
    } else if (e.aiState === 'approach') {
      e.approachTimer = (e.approachTimer || 3.0) - dt;
      if (e.approachTimer <= 0) {
        director.releaseAttackToken(e);
        e.aiState = 'chase';
        e.attackCooldown = 0.25;
        return;
      }

      const useSweep = e.pendingAttack === 'wide_sweep';
      if (!useSweep) {
        const losClear = hasLineOfSight(e.x, e.y, target.x, target.y, nctx.arena, 12);
        if (!losClear) {
          const peekAng = toTarget + (e.strafeSeed || 1) * Math.PI * 0.42;
          const slideRes = steerMoveEntity(
            e,
            Math.cos(peekAng) * e.speed * 1.15,
            Math.sin(peekAng) * e.speed * 1.15,
            dt,
            nctx.arena,
            e.speed * 1.15
          );
          if (slideRes.hitWall) e.strafeSeed = -(e.strafeSeed || 1);
          e.facing = dx >= 0 ? 1 : -1;
          return;
        }
      }

      const commitD = useSweep ? KNIGHT_SWEEP_COMMIT : KNIGHT_CHARGE_COMMIT;
      if (stepDirectApproach(nctx, e, target, commitD, e.speed * 1.18, dt)) {
        const aimAng = Math.atan2(target.y - e.y, target.x - e.x);
        e.moveCounter = (e.moveCounter || 0) + 1;
        e.strikeAngle = aimAng;
        e.facing = Math.cos(aimAng) >= 0 ? 1 : -1;

        if (useSweep) {
          e.meleeAttackType = 'wide_sweep';
          e.sweepDir = e.moveCounter % 2 === 0 ? 1 : -1;
          e.aiState = 'sweep_windup';
          nctx.sfx?.heavyWarn?.();
          beginWindup(e, 0.56, 0.34);
        } else {
          e.meleeAttackType = 'charge';
          e.aiState = 'charge_windup';
          e.chargeOriginX = e.x;
          e.chargeOriginY = e.y;
          e.eliteFollowupQueued = Boolean(e.isElite);
          nctx.sfx?.heavyWarn?.();
          beginWindup(e, 0.68, 0.36);
        }
      }
    } else if (e.aiState === 'charge_windup' || e.aiState === 'windup') {
      e.meleeAttackType = 'charge';
      const lockState = updateWindupLock(e, dt, (_enemy, stepDt) => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.16, nctx.arena, 38);
        const desiredAng = Math.atan2(pred.y - e.y, pred.x - e.x);
        e.strikeAngle = rotateAngleToward(e.strikeAngle, desiredAng, 4.0 * stepDt);
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
        e.chargeOriginX = e.x;
        e.chargeOriginY = e.y;
      });

      e.parryable = e.aiTimer <= 0.24;

      if (lockState.finished) {
        e.aiState = 'charge_strike';
        e.aiTimer = 0.28;
        e.parryable = true;
        e.isBullCharging = true;
        e.vx = Math.cos(e.strikeAngle) * 700;
        e.vy = Math.sin(e.strikeAngle) * 700;
        nctx.sfx?.dash?.();
      }
    } else if (e.aiState === 'charge_strike' || e.aiState === 'strike') {
      e.meleeAttackType = 'charge';
      e.aiTimer -= dt;
      e.isBullCharging = true;
      e.vx = Math.cos(e.strikeAngle) * 700;
      e.vy = Math.sin(e.strikeAngle) * 700;

      const shape = getMeleeAttackShape(e);
      const traveled = Math.hypot(e.x - e.lockX, e.y - e.lockY);
      const currentReach = clamp(traveled + 32, 32, shape.length);
      if (
        tryHitPlayersInShape(nctx, e, 48, { canParry: true, canShield: true }, (p) =>
          isEntityInMeleeAttackShape(p, shape, currentReach)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        e.isBullCharging = false;
        e.vx *= 0.22;
        e.vy *= 0.22;

        if (e.isElite && e.eliteFollowupQueued) {
          e.eliteFollowupQueued = false;
          const nextTgt = director.selectTarget(nctx, e) || target;
          if (nextTgt) {
            e.strikeAngle = Math.atan2(nextTgt.y - e.y, nextTgt.x - e.x);
            e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
          }
          e.meleeAttackType = 'wide_sweep';
          e.sweepDir = 1;
          e.aiState = 'sweep_windup';
          nctx.sfx?.heavyWarn?.();
          beginWindup(e, 0.48, 0.32);
          return;
        }

        e.meleeAttackType = '';
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.50;
        e.attackCooldown = rand(0.85, 1.30);
      }
    } else if (e.aiState === 'sweep_windup') {
      e.meleeAttackType = 'wide_sweep';
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        e.strikeAngle = Math.atan2(curTarget.y - e.y, curTarget.x - e.x);
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });
      e.parryable = e.aiTimer <= 0.24;

      if (lockState.finished) {
        e.aiState = 'sweep_strike';
        e.aiTimer = 0.16;
        e.parryable = true;
        e.vx = Math.cos(e.strikeAngle) * 200;
        e.vy = Math.sin(e.strikeAngle) * 200;
        nctx.sfx?.bloodSweep?.();
        nctx.addShake(3.2);
        nctx.spawnPixels(
          e.lockX + Math.cos(e.strikeAngle) * 56,
          e.lockY + Math.sin(e.strikeAngle) * 56,
          8,
          '#ff9836',
          165,
          e.strikeAngle,
          KNIGHT_SWEEP_HALF_ANG
        );
      }
    } else if (e.aiState === 'sweep_strike') {
      e.meleeAttackType = 'wide_sweep';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);
      if (
        tryHitPlayersInShape(
          nctx,
          e,
          36,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        e.meleeAttackType = '';
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.48;
        e.attackCooldown = rand(0.85, 1.35);
      }
    }
  },
  drawTelegraph(nctx, e, g) {
    const time = nctx.state.time || 0;
    if (e.aiState === 'charge_windup' || e.aiState === 'windup' || e.aiState === 'sweep_windup') {
      drawMeleeAttackTelegraph(g, e, time);
    } else if (e.aiState === 'charge_strike' || e.aiState === 'strike' || e.aiState === 'sweep_strike') {
      drawMeleeStrikeHitShape(g, e, time);
    }
  }
};

// 3. WRAITH STALKER (~68 HP, role: flanker) — Circles around player's rear blind spot (>115°),
//    blinks directly behind their back, and punishes with 'multi_combo' (3-beat) & 'lunge'.
const WRAITH_LUNGE_COMMIT = 64;
const WRAITH_COMBO_COMMIT = 62;

const wraithArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'inner';
    e.tokenCost = 1.0;
    e._wasBlinkAmbush = false;
    e.chainsLeft = 0;
  },
  update(nctx, e, dt, director) {
    if (handleCommonStaggerAndRecover(director, e, dt, 'prowl')) return;

    if (e.blinkCooldown > 0) {
      e.blinkCooldown = Math.max(0, e.blinkCooldown - dt);
    }

    const target =
      e.telegraphLocked || e.aiState === 'blink_pre'
        ? e.currentTarget || director.selectTarget(nctx, e)
        : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const dist = Math.hypot(dx, dy);
    const toTarget = Math.atan2(dy, dx);

    const startWraithComboOrLunge = (forceLunge = false) => {
      const curTgt = e.currentTarget || target;
      const aimAng = curTgt ? Math.atan2(curTgt.y - e.y, curTgt.x - e.x) : toTarget;
      const useCombo = !forceLunge && !e.isBossMinion && (e.pendingAttack === 'multi_combo' || (e.moveCounter || 0) % 2 === 0);
      e.moveCounter = (e.moveCounter || 0) + 1;
      e.facing = Math.cos(aimAng) >= 0 ? 1 : -1;

      if (useCombo) {
        e.meleeAttackType = 'multi_combo';
        e.meleeComboTotal = e.isBossMinion ? 2 : 3;
        e.meleeComboStep = 1;
        e.chainsLeft = e.meleeComboTotal - 1;
        e.strikeAngle = aimAng - 0.18;
        e.aiState = 'combo_windup';
        beginWindup(e, 0.44, 0.30);
      } else {
        e.meleeAttackType = 'lunge';
        e.meleeComboStep = 0;
        e.meleeComboTotal = 0;
        e.chainsLeft = 0;
        e.strikeAngle = aimAng;
        e.aiState = 'lunge_windup';
        beginWindup(e, 0.44, 0.30);
      }
    };

    if (e.aiState === 'prowl' || e.aiState === 'chase') {
      e.facing = dx >= 0 ? 1 : -1;

      if (e.blinkCooldown <= 0 && dist >= 105 && dist <= 450) {
        if (director.requestAttackToken(nctx, e, 1.0, false)) {
          e.blinkOriginX = e.x;
          e.blinkOriginY = e.y;
          const frontAng = getTargetFrontAngle(target);
          const rearAng = normAngle(frontAng + Math.PI + (e.strafeSeed || 1) * 0.26);
          e.strafeSeed *= -1;
          const rawDestX = target.x + Math.cos(rearAng) * 48;
          const rawDestY = target.y + Math.sin(rearAng) * 48;
          const clamped = clampPointOutsideArenaObstacles(
            rawDestX,
            rawDestY,
            e.radius || 15,
            nctx.arena
          );
          e.blinkDestX = clamped.x;
          e.blinkDestY = clamped.y;
          e.shadowGlyphTimer = 0.25;
          e.aiState = 'blink_pre';
          e.aiTimer = 0.25;
          e._wasBlinkAmbush = true;
          e.vx = 0;
          e.vy = 0;
          e.blinkCooldown = rand(2.4, 3.4);
          nctx.sfx?.blink?.();
          nctx.spawnPixels(e.x, e.y - 10, 6, '#c79bff', 110);
          return;
        }
      }

      if (e.isBossMinion) {
        stepPressureOrbit(nctx, e, target, director, 'inner', 78, e.speed, dt);
        if (e.attackCooldown <= 0) {
          if (director.requestAttackToken(nctx, e, 1.0, false)) {
            e._wasBlinkAmbush = false;
            e.pendingAttack = 'lunge';
            e.aiState = 'approach';
            e.approachTimer = 2.2;
            return;
          }
        }
      } else {
        const flank = stepFlankerCircleBehind(nctx, e, target, 102, e.speed, dt);
        if (e.attackCooldown <= 0 && flank.angleOffFront >= 2.05) {
          if (director.requestAttackToken(nctx, e, 1.0, false)) {
            e._wasBlinkAmbush = false;
            e.pendingAttack = (e.moveCounter || 0) % 2 === 0 ? 'multi_combo' : 'lunge';
            e.aiState = 'approach';
            e.approachTimer = 2.2;
            return;
          }
        }
      }
    } else if (e.aiState === 'approach') {
      e.approachTimer = (e.approachTimer || 2.2) - dt;
      if (e.approachTimer <= 0) {
        director.releaseAttackToken(e);
        e.aiState = 'prowl';
        e.attackCooldown = 0.2;
        return;
      }

      if (!e.isBossMinion) {
        const frontAng = getTargetFrontAngle(target);
        const angFromPl = Math.atan2(e.y - target.y, e.x - target.x);
        const angleOffFront = Math.abs(normAngle(angFromPl - frontAng));

        if (angleOffFront < 2.05 && e.approachTimer > 0.75) {
          stepFlankerCircleBehind(nctx, e, target, 96, e.speed * 1.12, dt);
          return;
        }
      }

      const commitD = e.isBossMinion
        ? 52
        : e.pendingAttack === 'multi_combo'
          ? WRAITH_COMBO_COMMIT
          : WRAITH_LUNGE_COMMIT;
      if (stepDirectApproach(nctx, e, target, commitD, e.speed * 1.18, dt)) {
        startWraithComboOrLunge(false);
      }
    } else if (e.aiState === 'blink_pre') {
      e.aiTimer -= dt;
      e.vx = 0;
      e.vy = 0;
      e.shadowGlyphTimer = Math.max(0.01, e.aiTimer);

      if (e.aiTimer <= 0) {
        const oldX = e.blinkOriginX ?? e.x;
        const oldY = e.blinkOriginY ?? e.y;
        e.x = e.blinkDestX;
        e.y = e.blinkDestY;
        resolveArenaBoundsAndPillars(e, nctx.arena);
        e.shadowGlyphTimer = 0;

        nctx.state.blinkTrails.push({
          x0: oldX,
          y0: oldY - 12,
          x1: e.x,
          y1: e.y - 12,
          life: 0.28,
          maxLife: 0.28
        });
        nctx.spawnPixels(oldX, oldY - 10, 6, '#c79bff', 125);
        nctx.spawnPixels(e.x, e.y - 10, 8, '#ff4f6d', 135);

        const curTgt = e.currentTarget || director.selectTarget(nctx, e) || target;
        if (curTgt && Math.hypot(curTgt.x - e.x, curTgt.y - e.y) > WRAITH_LUNGE_COMMIT + 12) {
          e.pendingAttack = 'lunge';
          e.aiState = 'approach';
          e.approachTimer = 1.6;
        } else {
          startWraithComboOrLunge(true);
        }
      }
    } else if (e.aiState === 'lunge_windup' || e.aiState === 'windup') {
      e.meleeAttackType = 'lunge';
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.10, nctx.arena, 32);
        e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });

      e.parryable = e.aiTimer <= 0.24;

      if (lockState.finished) {
        e.aiState = 'lunge_strike';
        e.aiTimer = 0.16;
        e.parryable = true;
        e.vx = Math.cos(e.strikeAngle) * 165;
        e.vy = Math.sin(e.strikeAngle) * 165;
        nctx.sfx?.slash?.(1, 1.22);

        if (e._wasBlinkAmbush) {
          const wWave = nctx.state.wave ?? 1;
          const shardCount = e.isElite || wWave >= 26 ? 6 : 4;
          const spinDir = e.strafeSeed || 1;
          const spd = 245;
          for (let k = 0; k < shardCount; k++) {
            const dang = e.strikeAngle + (k * TAU) / shardCount;
            nctx.state.projectiles.push({
              kind: 'orb',
              subKind: 'wraith_shard',
              shape: 'spiral',
              effect: 'parryable',
              moveType: 'curve',
              parryable: true,
              tier: 'standard',
              friendly: false,
              owner: e,
              x: e.lockX + Math.cos(dang) * 18,
              y: e.lockY + Math.sin(dang) * 18,
              vx: Math.cos(dang) * spd,
              vy: Math.sin(dang) * spd,
              angle: dang,
              curveRate: 0.34 * spinDir,
              radius: 8,
              damage: 20,
              life: 1.75,
              maxLife: 1.75
            });
          }
        }
      }
    } else if (e.aiState === 'lunge_strike' || e.aiState === 'strike') {
      e.meleeAttackType = 'lunge';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);
      if (
        tryHitPlayersInShape(
          nctx,
          e,
          25,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        e._wasBlinkAmbush = false;
        e.meleeAttackType = '';
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.30;
        e.attackCooldown = rand(0.45, 0.80);
      }
    } else if (e.aiState === 'combo_windup') {
      e.meleeAttackType = 'multi_combo';
      const step = Math.max(1, e.meleeComboStep || 1);
      const total = Math.max(step, e.meleeComboTotal || 3);
      const stepOff = step >= total ? 0 : step % 2 === 1 ? -0.18 : 0.18;
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.08, nctx.arena, 30);
        e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x) + stepOff;
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });
      e.parryable = e.aiTimer <= 0.24;

      if (lockState.finished) {
        e.aiState = 'combo_strike';
        e.aiTimer = 0.14;
        e.parryable = true;
        const stepSpd = step >= total ? 140 : 95;
        e.vx = Math.cos(e.strikeAngle) * stepSpd;
        e.vy = Math.sin(e.strikeAngle) * stepSpd;
        nctx.sfx?.slash?.(1, 1.18 + step * 0.09);
      }
    } else if (e.aiState === 'combo_strike') {
      e.meleeAttackType = 'multi_combo';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);
      const beatDmg = shape?.isFinisher ? 26 : 16;
      if (
        tryHitPlayersInShape(
          nctx,
          e,
          beatDmg,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        if (e.chainsLeft > 0) {
          e.chainsLeft--;
          e.meleeComboStep = (e.meleeComboStep || 1) + 1;
          const total = Math.max(2, e.meleeComboTotal || 3);
          const nextOff = e.meleeComboStep >= total && total >= 3 ? 0 : e.meleeComboStep % 2 === 1 ? -0.18 : 0.18;
          const nextTgt = director.selectTarget(nctx, e) || target;
          if (nextTgt) {
            e.strikeAngle = Math.atan2(nextTgt.y - e.y, nextTgt.x - e.x) + nextOff;
            e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
          }
          e.aiState = 'combo_windup';
          beginWindup(e, e.meleeComboStep >= total ? 0.44 : 0.38, 0.30);
          return;
        }

        e.meleeAttackType = '';
        e.meleeComboStep = 0;
        e.meleeComboTotal = 0;
        e._wasBlinkAmbush = false;
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.34;
        e.attackCooldown = rand(0.50, 0.85);
      }
    }
  },
  drawTelegraph(nctx, e, g) {
    const time = nctx.state.time || 0;
    if (e.aiState === 'blink_pre') {
      drawWraithPreArrivalGlyph(
        g,
        time,
        e.blinkOriginX ?? e.x,
        e.blinkOriginY ?? e.y,
        e.blinkDestX ?? e.x,
        e.blinkDestY ?? e.y,
        clamp(1 - e.aiTimer / 0.25, 0, 1)
      );
      return;
    }
    if (e.aiState === 'lunge_windup' || e.aiState === 'combo_windup' || e.aiState === 'windup') {
      drawMeleeAttackTelegraph(g, e, time);
      if (e.isElite && e._wasBlinkAmbush) {
        const { isParryNow, ox, oy } = getWindupTelegraphMeta(e);
        g.save();
        g.translate(Math.round(ox), Math.round(oy));
        g.strokeStyle = isParryNow ? '#7df4ff' : 'rgba(199, 155, 255, 0.72)';
        g.lineWidth = 1.5;
        g.setLineDash([5, 4]);
        for (const side of [-1, 1]) {
          const a = e.strikeAngle + side * 0.24;
          g.beginPath();
          g.moveTo(Math.cos(a) * 22, Math.sin(a) * 22);
          g.lineTo(Math.cos(a) * 140, Math.sin(a) * 140);
          g.stroke();
        }
        g.restore();
      }
    } else if (e.aiState === 'lunge_strike' || e.aiState === 'combo_strike' || e.aiState === 'strike') {
      drawMeleeStrikeHitShape(g, e, time);
    }
  }
};

// 4. OSSUARY BULWARK / SHIELDBEARER (~95 HP, role: shielder) — ±75° frontal tower shield
//    blocking frontal hits (punishable from side/back at 1.45x; freezes guardAngle on attack),
//    interposes in front of ranged/summoner allies, alternates 'ground_slam' AoE & shield-bash 'lunge'.
const SHIELDBEARER_TURN_RATE = 4.8;
const SHIELDBEARER_BASH_COMMIT = 58;
const SHIELDBEARER_SLAM_OFFSET = 36;
const SHIELDBEARER_SLAM_RADIUS = 82;
const SHIELDBEARER_SLAM_COMMIT = (SHIELDBEARER_SLAM_OFFSET + SHIELDBEARER_SLAM_RADIUS) * 0.65;

const shieldbearerArchetypeHandler = {
  init(nctx, e) {
    e.surroundRing = 'inner';
    e.frontalShieldHalfArc = (75 * Math.PI) / 180;
    e.backstabMult = 1.45;
    e.parryStaggerDuration = 2.2;
    e._wasParryableBash = false;
    const tgt = getLivingPlayers(nctx)[0];
    if (tgt) {
      e.guardAngle = Math.atan2(tgt.y - e.y, tgt.x - e.x);
      e.facing = Math.cos(e.guardAngle) >= 0 ? 1 : -1;
    }
  },
  update(nctx, e, dt, director) {
    if (e.aiState === 'stagger' && e._wasParryableBash) {
      e.staggerTimer = Math.max(e.staggerTimer || 0, e.parryStaggerDuration || 2.2);
      e._wasParryableBash = false;
    }

    // Note: guardAngle stays 100% frozen during stagger & recover so flanks/backstabs punish cleanly!
    if (handleCommonStaggerAndRecover(director, e, dt, 'chase')) return;

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const toTarget = Math.atan2(dy, dx);

    if (e.aiState === 'chase' || e.aiState === 'guard') {
      e.guardAngle = rotateAngleToward(e.guardAngle, toTarget, SHIELDBEARER_TURN_RATE * dt);
      e.facing = Math.cos(e.guardAngle) >= 0 ? 1 : -1;

      if (e.attackCooldown <= 0) {
        const useHeavySlam = (e.moveCounter || 0) % 2 === 0;
        const reqTokens = useHeavySlam ? 1.5 : 1.0;

        if (director.requestAttackToken(nctx, e, reqTokens, false)) {
          e.pendingAttack = useHeavySlam ? 'ground_slam' : 'lunge';
          e.aiState = 'approach';
          e.approachTimer = 3.0;
          return;
        }
      }

      const guardAlly = findAllyToGuard(nctx, e, target);
      if (guardAlly) {
        const gdx = target.x - guardAlly.x;
        const gdy = target.y - guardAlly.y;
        const gd = Math.hypot(gdx, gdy) || 1;
        const postX = guardAlly.x + (gdx / gd) * 68;
        const postY = guardAlly.y + (gdy / gd) * 68;
        stepTowardPoint(e, postX, postY, e.speed * 1.05, dt, nctx.arena);
      } else {
        stepPressureOrbit(nctx, e, target, director, 'inner', 66, e.speed, dt);
      }
    } else if (e.aiState === 'approach') {
      e.approachTimer = (e.approachTimer || 3.0) - dt;
      if (e.approachTimer <= 0) {
        director.releaseAttackToken(e);
        e.aiState = 'chase';
        e.attackCooldown = 0.25;
        return;
      }

      e.guardAngle = rotateAngleToward(e.guardAngle, toTarget, 5.6 * dt);
      e.facing = Math.cos(e.guardAngle) >= 0 ? 1 : -1;
      const useHeavySlam = e.pendingAttack === 'ground_slam' || e.pendingAttack === 'slam';
      const commitDist = useHeavySlam ? SHIELDBEARER_SLAM_COMMIT : SHIELDBEARER_BASH_COMMIT;
      const inRange = stepDirectApproach(nctx, e, target, commitDist, e.speed * 1.18, dt);
      const freshAng = Math.atan2(target.y - e.y, target.x - e.x);
      const aligned = Math.abs(normAngle(freshAng - e.guardAngle)) <= 0.48;

      if (inRange && aligned) {
        e.moveCounter = (e.moveCounter || 0) + 1;
        e.guardAngle = freshAng;
        e.strikeAngle = e.guardAngle;
        e.facing = Math.cos(e.guardAngle) >= 0 ? 1 : -1;

        if (useHeavySlam) {
          e.meleeAttackType = 'ground_slam';
          e.aiState = 'slam_windup';
          e.parryable = false;
          e._wasParryableBash = false;
          nctx.sfx?.heavyWarn?.();
          beginWindup(e, 0.66, 0.36);
        } else {
          e.meleeAttackType = 'lunge';
          e.aiState = 'bash_windup';
          e._wasParryableBash = false;
          beginWindup(e, 0.50, 0.32);
        }
      }
    } else if (e.aiState === 'bash_windup') {
      e.meleeAttackType = 'lunge';
      const lockState = updateWindupLock(e, dt, () => {
        e.strikeAngle = e.guardAngle;
      });

      e.parryable = e.aiTimer <= 0.24;
      if (e.parryable) e._wasParryableBash = true;

      if (lockState.finished) {
        e.aiState = 'bash_strike';
        e.aiTimer = 0.16;
        e.parryable = true;
        e._wasParryableBash = true;
        e.vx = Math.cos(e.strikeAngle) * 340;
        e.vy = Math.sin(e.strikeAngle) * 340;
        nctx.sfx?.shieldBlock?.(false);
      }
    } else if (e.aiState === 'bash_strike') {
      e.meleeAttackType = 'lunge';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);
      if (
        tryHitPlayersInShape(
          nctx,
          e,
          25,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        if (e.aiState === 'stagger' && e._wasParryableBash) {
          e.staggerTimer = Math.max(e.staggerTimer || 0, e.parryStaggerDuration || 2.2);
          e._wasParryableBash = false;
        }
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        e._wasParryableBash = false;
        e.meleeAttackType = '';
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.40;
        e.attackCooldown = rand(0.58, 0.95);
      }
    } else if (e.aiState === 'slam_windup') {
      e.meleeAttackType = 'ground_slam';
      const lockState = updateWindupLock(e, dt, () => {
        e.strikeAngle = e.guardAngle;
      });
      e.parryable = e.aiTimer <= 0.24;

      if (lockState.finished) {
        const shape = getMeleeAttackShape(e);
        const slamCx = shape.cx;
        const slamCy = shape.cy;
        e.targetX = slamCx;
        e.targetY = slamCy;
        e.vx = Math.cos(e.strikeAngle) * 190;
        e.vy = Math.sin(e.strikeAngle) * 190;
        e.aiState = 'slam_strike';
        e.aiTimer = 0.18;
        e.parryable = true;
        nctx.sfx?.bossSlam?.();
        nctx.addShake(3.8);
        nctx.spawnPixels(slamCx, slamCy, 12, '#ff9836', 175);
        nctx.spawnPixels(slamCx, slamCy, 6, '#f4cc7a', 135);

        if (e.isElite) {
          nctx.state.shockwaves.push({
            x: slamCx,
            y: slamCy,
            r: 52,
            curR: 52,
            maxR: 128,
            color: '#ff9836',
            width: 3,
            life: 0.36,
            maxLife: 0.36,
            friendly: false,
            hitPlayer: true,
            _enemiesCoopHit: true,
            hitTargets: new Set(),
            damage: 40,
            owner: e
          });
        }
      }
    } else if (e.aiState === 'slam_strike') {
      e.meleeAttackType = 'ground_slam';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);

      if (
        tryHitPlayersInShape(
          nctx,
          e,
          45,
          { canParry: true, canShield: true, srcX: shape.cx, srcY: shape.cy },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        e.meleeAttackType = '';
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.48;
        e.attackCooldown = rand(0.75, 1.15);
      }
    }
  },
  drawTelegraph(nctx, e, g) {
    const time = nctx.state.time || 0;
    if (e.aiState === 'bash_windup' || e.aiState === 'slam_windup') {
      drawMeleeAttackTelegraph(g, e, time);
    } else if (e.aiState === 'bash_strike' || e.aiState === 'slam_strike') {
      drawMeleeStrikeHitShape(g, e, time);
    }
  }
};

// 5. CHAIN FLAGELLANT (~95 HP, role: rusher) — Canonical 'wide_sweep' chain arc (176°),
//    or clean mid-ring [72..124px] Amber Annular Ring Whip (55..145px / 162px Elite)
const FLAGELLANT_SWEEP_REACH = 104;
const FLAGELLANT_SWEEP_COMMIT = FLAGELLANT_SWEEP_REACH * 0.65;
const FLAGELLANT_RING_INNER = 55;

const flagellantArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'mid';
  },
  update(nctx, e, dt, director) {
    if (handleCommonStaggerAndRecover(director, e, dt, 'chase')) return;

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const dist = Math.hypot(dx, dy);
    const toTarget = Math.atan2(dy, dx);
    const zealSpeed =
      e.speed * (1 + clamp(1 - e.hp / Math.max(1, e.maxHp), 0, 0.85) * 0.28);

    if (e.aiState === 'chase') {
      e.facing = dx >= 0 ? 1 : -1;

      if (e.attackCooldown <= 0) {
        const canImmediateRing =
          dist >= 72 && dist <= 124 && (e.moveCounter || 0) % 2 === 1;
        if (canImmediateRing) {
          if (director.requestAttackToken(nctx, e, 1.5, false)) {
            e.moveCounter = (e.moveCounter || 0) + 1;
            e.strikeAngle = toTarget;
            e.facing = Math.cos(toTarget) >= 0 ? 1 : -1;
            e.meleeAttackType = '';
            e.aiState = 'ring_windup';
            e.parryable = false;
            nctx.sfx?.chainWhip?.();
            beginWindup(e, 0.68, 0.36);
            return;
          }
        } else if (director.requestAttackToken(nctx, e, 1.0, false)) {
          e.aiState = 'approach';
          e.approachTimer = 2.8;
          if (stepDirectApproach(nctx, e, target, FLAGELLANT_SWEEP_COMMIT, zealSpeed * 1.15, dt)) {
            const aimAng = Math.atan2(target.y - e.y, target.x - e.x);
            e.moveCounter = (e.moveCounter || 0) + 1;
            e.strikeAngle = aimAng;
            e.facing = Math.cos(aimAng) >= 0 ? 1 : -1;
            e.meleeAttackType = 'wide_sweep';
            e.sweepDir = e.moveCounter % 2 === 0 ? 1 : -1;
            e.aiState = 'sweep_windup';
            beginWindup(e, 0.52, 0.32);
          }
          return;
        }
      }

      stepPressureOrbit(nctx, e, target, director, 'mid', 96, zealSpeed, dt);
    } else if (e.aiState === 'approach') {
      e.approachTimer = (e.approachTimer || 2.8) - dt;
      if (e.approachTimer <= 0) {
        director.releaseAttackToken(e);
        e.aiState = 'chase';
        e.attackCooldown = 0.2;
        return;
      }
      if (stepDirectApproach(nctx, e, target, FLAGELLANT_SWEEP_COMMIT, zealSpeed * 1.15, dt)) {
        const aimAng = Math.atan2(target.y - e.y, target.x - e.x);
        e.moveCounter = (e.moveCounter || 0) + 1;
        e.strikeAngle = aimAng;
        e.facing = Math.cos(aimAng) >= 0 ? 1 : -1;
        e.meleeAttackType = 'wide_sweep';
        e.sweepDir = e.moveCounter % 2 === 0 ? 1 : -1;
        e.aiState = 'sweep_windup';
        beginWindup(e, 0.52, 0.32);
      }
    } else if (e.aiState === 'sweep_windup') {
      e.meleeAttackType = 'wide_sweep';
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.12, nctx.arena, 34);
        e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });

      e.parryable = e.aiTimer <= 0.24;

      if (lockState.finished) {
        e.aiState = 'sweep_strike';
        e.aiTimer = 0.16;
        e.parryable = true;
        e.vx = Math.cos(e.strikeAngle) * 260;
        e.vy = Math.sin(e.strikeAngle) * 260;
        nctx.sfx?.chainWhip?.();
      }
    } else if (e.aiState === 'sweep_strike') {
      e.meleeAttackType = 'wide_sweep';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);
      if (
        tryHitPlayersInShape(
          nctx,
          e,
          30,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        e.meleeAttackType = '';
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.36;
        e.attackCooldown = rand(0.55, 0.90);
      }
    } else if (e.aiState === 'ring_windup') {
      e.parryable = false;
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        e.facing = curTarget.x >= e.x ? 1 : -1;
      });

      if (lockState.finished) {
        const outerR = e.isElite ? 162 : 145;
        e.aiState = 'ring_strike';
        e.aiTimer = 0.18;
        nctx.sfx?.chainWhip?.();
        nctx.addShake(3.6);
        for (let k = 0; k < 8; k++) {
          const a = (k * TAU) / 8;
          const mr = (FLAGELLANT_RING_INNER + outerR) * 0.5;
          nctx.spawnPixels(
            e.lockX + Math.cos(a) * mr,
            e.lockY + Math.sin(a) * mr,
            3,
            '#ff9836',
            150,
            a,
            0.4
          );
        }

        // Elite Twist: outer ring expands to 162px + leaves 1.6s smoldering chain-scorch ring hazard
        if (e.isElite) {
          nctx.state.enemyArenaEffects.push({
            kind: 'chain_scorch_ring',
            owner: e,
            bornTime: nctx.state.time || 0,
            ox: e.lockX,
            oy: e.lockY,
            innerR: FLAGELLANT_RING_INNER,
            outerR: 162,
            life: 1.6,
            maxLife: 1.6,
            tickTimer: 0.42,
            damage: 16
          });
        }
      }
    } else if (e.aiState === 'ring_strike') {
      e.aiTimer -= dt;
      const outerR = e.isElite ? 162 : 145;
      tryHitPlayersInShape(
        nctx,
        e,
        45,
        { canParry: false, canShield: true, srcX: e.lockX, srcY: e.lockY },
        (p) => isEntityInRing(p, e.lockX, e.lockY, FLAGELLANT_RING_INNER, outerR)
      );

      if (e.aiTimer <= 0) {
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.44;
        e.attackCooldown = rand(0.75, 1.15);
      }
    }
  },
  drawTelegraph(nctx, e, g) {
    const time = nctx.state.time || 0;
    if (e.aiState === 'sweep_windup') {
      drawMeleeAttackTelegraph(g, e, time);
    } else if (e.aiState === 'sweep_strike') {
      drawMeleeStrikeHitShape(g, e, time);
    } else if (e.aiState === 'ring_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(e);
      drawAmberAnnularTelegraph(
        g,
        ox,
        oy,
        FLAGELLANT_RING_INNER,
        e.isElite ? 162 : 145,
        prog,
        isLocked
      );
    }
  }
};

// 6. DUSK REVENANT / LANCER (~90 HP) — Direct commit to <=92px (0.65 * 142px),
//    lateral sidestep-hop against idle player pokes, 2-beat 25 HP lunge pike thrust OBB (142x32px),
//    zero phantom offset on stationary targets, Elite 3rd reflectable dusk-pike finisher
const LANCER_PIKE_LENGTH = 142;
const LANCER_PIKE_HALF_W = 16;
const LANCER_PIKE_COMMIT = LANCER_PIKE_LENGTH * 0.65;

const lancerArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'mid';
    e.tokenCost = 1.0;
    e.sidestepCooldown = 0;
    e.afterimageTimer = 0;
  },
  update(nctx, e, dt, director) {
    if (e.sidestepCooldown > 0) e.sidestepCooldown = Math.max(0, e.sidestepCooldown - dt);
    if (e.afterimageTimer > 0) e.afterimageTimer = Math.max(0, e.afterimageTimer - dt);

    if (e.aiState === 'sidestep') {
      e.parryable = false;
      director.releaseAttackToken(e);
      e.aiTimer -= dt;
      e.vx = Math.cos(e.sidestepAngle || 0) * 420;
      e.vy = Math.sin(e.sidestepAngle || 0) * 420;
      const curTgt = e.currentTarget || director.selectTarget(nctx, e);
      if (curTgt) e.facing = curTgt.x >= e.x ? 1 : -1;
      if (e.aiTimer <= 0) {
        e.vx *= 0.25;
        e.vy *= 0.25;
        e.aiState = 'chase';
        e.attackCooldown = Math.min(e.attackCooldown || 0, 0.12);
      }
      return;
    }

    if (handleCommonStaggerAndRecover(director, e, dt, 'chase')) return;

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;

    if (e.aiState === 'chase') {
      e.facing = dx >= 0 ? 1 : -1;

      // Reactive lateral sidestep-hop against idle player pokes
      if (e.sidestepCooldown <= 0) {
        for (const p of getLivingPlayers(nctx)) {
          const dToP = Math.hypot(e.x - p.x, e.y - p.y);
          if (dToP >= 68 && dToP <= 175 && p.attackState === 'active') {
            const pToLancer = Math.atan2(e.y - p.y, e.x - p.x);
            const slashAng =
              typeof p.attackAngle === 'number' ? p.attackAngle : p.aimAngle ?? pToLancer;
            if (Math.abs(normAngle(slashAng - pToLancer)) <= 0.72) {
              const candA = slashAng + Math.PI * 0.5 * e.strafeSeed;
              const candB = slashAng - Math.PI * 0.5 * e.strafeSeed;
              const probeA = clampPointOutsideArenaObstacles(
                e.x + Math.cos(candA) * 64,
                e.y + Math.sin(candA) * 64,
                e.radius || 16,
                nctx.arena
              );
              const probeB = clampPointOutsideArenaObstacles(
                e.x + Math.cos(candB) * 64,
                e.y + Math.sin(candB) * 64,
                e.radius || 16,
                nctx.arena
              );
              const clearA = Math.hypot(probeA.x - e.x, probeA.y - e.y);
              const clearB = Math.hypot(probeB.x - e.x, probeB.y - e.y);
              const hopAng = clearB > clearA + 6 ? candB : candA;

              e.strafeSeed *= -1;
              e.sidestepOriginX = e.x;
              e.sidestepOriginY = e.y;
              e.afterimageTimer = 0.24;
              e.sidestepAngle = hopAng;
              e.sidestepCooldown = 2.2;
              e.aiState = 'sidestep';
              e.aiTimer = 0.16;
              e.vx = Math.cos(hopAng) * 420;
              e.vy = Math.sin(hopAng) * 420;
              nctx.sfx?.dash?.();
              nctx.spawnPixels(e.x, e.y - 10, 7, '#c79bff', 145);
              return;
            }
          }
        }
      }

      if (e.attackCooldown <= 0) {
        if (director.requestAttackToken(nctx, e, 1.0, false)) {
          e.aiState = 'approach';
          e.approachTimer = 2.8;
          if (stepDirectApproach(nctx, e, target, LANCER_PIKE_COMMIT, e.speed * 1.15, dt)) {
            const flair = director.isTargetStationary(target) ? 0 : e.strafeSeed * 0.04;
            e.meleeAttackType = 'lunge';
            e.aiState = 'thrust1_windup';
            e.strikeAngle = Math.atan2(target.y - e.y, target.x - e.x) + flair;
            e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
            beginWindup(e, 0.46, 0.30);
          }
          return;
        }
      }

      if (e.isBossMinion) {
        stepPressureOrbit(nctx, e, target, director, 'mid', 94, e.speed, dt);
      } else {
        stepFlankerCircleBehind(nctx, e, target, 100, e.speed, dt);
      }
    } else if (e.aiState === 'approach') {
      e.approachTimer = (e.approachTimer || 2.8) - dt;
      if (e.approachTimer <= 0) {
        director.releaseAttackToken(e);
        e.aiState = 'chase';
        e.attackCooldown = 0.2;
        return;
      }
      if (stepDirectApproach(nctx, e, target, LANCER_PIKE_COMMIT, e.speed * 1.15, dt)) {
        const flair = director.isTargetStationary(target) ? 0 : e.strafeSeed * 0.04;
        e.meleeAttackType = 'lunge';
        e.aiState = 'thrust1_windup';
        e.strikeAngle = Math.atan2(target.y - e.y, target.x - e.x) + flair;
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
        beginWindup(e, 0.46, 0.30);
      }
    } else if (e.aiState === 'thrust1_windup') {
      e.meleeAttackType = 'lunge';
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.12, nctx.arena, 34);
        const flair = director.isTargetStationary(curTarget) ? 0 : e.strafeSeed * 0.04;
        e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x) + flair;
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });
      e.parryable = e.aiTimer <= 0.24;

      if (lockState.finished) {
        e.aiState = 'thrust1_strike';
        e.aiTimer = 0.15;
        e.parryable = true;
        e.vx = Math.cos(e.strikeAngle) * 440;
        e.vy = Math.sin(e.strikeAngle) * 440;
        nctx.sfx?.slash?.(1, 1.18);
      }
    } else if (e.aiState === 'thrust1_strike') {
      e.meleeAttackType = 'lunge';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);
      if (
        tryHitPlayersInShape(
          nctx,
          e,
          25,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        const diagAng = e.strikeAngle + e.strafeSeed * 1.1;
        moveAndSlideEntity(e, Math.cos(diagAng) * 20, Math.sin(diagAng) * 20, nctx.arena);
        e.strafeSeed *= -1;
        const nextTgt = director.selectTarget(nctx, e) || target;
        if (nextTgt) {
          const flair = director.isTargetStationary(nextTgt) ? 0 : e.strafeSeed * 0.04;
          e.strikeAngle = Math.atan2(nextTgt.y - e.y, nextTgt.x - e.x) + flair;
          e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
        }
        e.meleeAttackType = 'lunge';
        e.aiState = 'thrust2_windup';
        beginWindup(e, 0.42, 0.30);
      }
    } else if (e.aiState === 'thrust2_windup') {
      e.meleeAttackType = 'lunge';
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.11, nctx.arena, 34);
        const flair = director.isTargetStationary(curTarget) ? 0 : e.strafeSeed * 0.04;
        e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x) + flair;
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });
      e.parryable = e.aiTimer <= 0.23;

      if (lockState.finished) {
        e.aiState = 'thrust2_strike';
        e.aiTimer = 0.15;
        e.parryable = true;
        e.vx = Math.cos(e.strikeAngle) * 440;
        e.vy = Math.sin(e.strikeAngle) * 440;
        nctx.sfx?.slash?.(1, 1.28);
      }
    } else if (e.aiState === 'thrust2_strike') {
      e.meleeAttackType = 'lunge';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);
      if (
        tryHitPlayersInShape(
          nctx,
          e,
          25,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        if (e.isElite) {
          const nextTgt = director.selectTarget(nctx, e) || target;
          if (nextTgt) {
            e.strikeAngle = Math.atan2(nextTgt.y - e.y, nextTgt.x - e.x);
            e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
          }
          e.meleeAttackType = 'lunge';
          e.aiState = 'thrust3_windup';
          beginWindup(e, 0.42, 0.30);
          return;
        }

        e.meleeAttackType = '';
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.38;
        e.attackCooldown = rand(0.60, 0.95);
      }
    } else if (e.aiState === 'thrust3_windup') {
      e.meleeAttackType = 'lunge';
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.14, nctx.arena, 36);
        e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });
      e.parryable = e.aiTimer <= 0.23;

      if (lockState.finished) {
        e.aiState = 'thrust3_strike';
        e.aiTimer = 0.16;
        e.parryable = true;
        e.vx = Math.cos(e.strikeAngle) * 380;
        e.vy = Math.sin(e.strikeAngle) * 380;
        nctx.sfx?.slash?.(1, 1.35);

        // Elite Twist: 25 HP reflectable accelerating dusk-pike shard
        nctx.sfx?.projectileFire?.();
        nctx.state.projectiles.push({
          kind: 'glaive_lance',
          subKind: 'glaive_lance',
          shape: 'shard',
          effect: 'parryable',
          moveType: 'accelerating',
          parryable: true,
          accel: 280,
          maxSpeed: 560,
          tier: 'standard',
          friendly: false,
          owner: e,
          x: e.lockX + Math.cos(e.strikeAngle) * 24,
          y: e.lockY + Math.sin(e.strikeAngle) * 24,
          vx: Math.cos(e.strikeAngle) * 300,
          vy: Math.sin(e.strikeAngle) * 300,
          angle: e.strikeAngle,
          radius: 11,
          damage: 25,
          life: 2.1,
          maxLife: 2.1
        });
        if (e.isElite || (nctx.state.wave ?? 1) >= 32) {
          for (const side of [-1, 1]) {
            const rang = e.strikeAngle + side * 0.32;
            nctx.state.projectiles.push({
              kind: 'orb',
              subKind: 'ricochet_shard',
              shape: 'shard',
              effect: 'parryable',
              moveType: 'straight',
              parryable: true,
              tier: 'standard',
              friendly: false,
              owner: e,
              bounces: 1,
              x: e.lockX + Math.cos(rang) * 20,
              y: e.lockY + Math.sin(rang) * 20,
              vx: Math.cos(rang) * 320,
              vy: Math.sin(rang) * 320,
              angle: rang,
              radius: 8,
              damage: 20,
              life: 2.6,
              maxLife: 2.6
            });
          }
        }
      }
    } else if (e.aiState === 'thrust3_strike') {
      e.meleeAttackType = 'lunge';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);
      if (
        tryHitPlayersInShape(
          nctx,
          e,
          25,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        e.meleeAttackType = '';
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.42;
        e.attackCooldown = rand(0.70, 1.05);
      }
    }
  },
  drawTelegraph(nctx, e, g) {
    const time = nctx.state.time || 0;
    if (
      e.aiState === 'thrust1_windup' ||
      e.aiState === 'thrust2_windup' ||
      e.aiState === 'thrust3_windup'
    ) {
      drawMeleeAttackTelegraph(g, e, time);
      if (e.aiState === 'thrust3_windup') {
        const { isParryNow, ox, oy } = getWindupTelegraphMeta(e);
        g.save();
        g.translate(Math.round(ox), Math.round(oy));
        g.rotate(e.strikeAngle);
        g.strokeStyle = isParryNow ? '#7df4ff' : '#c79bff';
        g.lineWidth = 2;
        g.setLineDash([6, 5]);
        g.beginPath();
        g.moveTo(LANCER_PIKE_LENGTH + 4, 0);
        g.lineTo(315, 0);
        g.stroke();
        g.restore();
      }
    } else if (
      e.aiState === 'thrust1_strike' ||
      e.aiState === 'thrust2_strike' ||
      e.aiState === 'thrust3_strike'
    ) {
      drawMeleeStrikeHitShape(g, e, time);
    }
  },
  drawExtraVfx(_nctx, e, g) {
    if ((e.afterimageTimer || 0) > 0) {
      const a = clamp(e.afterimageTimer / 0.24, 0, 1);
      const ax = Math.round(e.sidestepOriginX ?? e.x);
      const ay = Math.round(e.sidestepOriginY ?? e.y);
      g.save();
      g.globalAlpha = 0.48 * a;
      g.fillStyle = '#c79bff';
      g.fillRect(ax - 7, ay - 30, 14, 26);
      g.fillStyle = '#7df4ff';
      g.fillRect(ax - 4, ay - 34, 8, 6);
      g.restore();
    }
  }
};

// 7. SANCTUM EXECUTIONER (~165 HP) — Direct commit to <=75px (cleave) or <=214px (fissure),
//    55 HP Amber 180° Cleaver Slam w/ lunge (116px hemisphere; 0.95s axe_stuck 1.45x whiff punish!),
//    80 HP Delayed Linear Ground Rupture Fissure (330x48px OBB; Elite 3-prong Y-fork)
const EXECUTIONER_CLEAVE_REACH = 116;
const EXECUTIONER_CLEAVE_COMMIT = EXECUTIONER_CLEAVE_REACH * 0.65;
const EXECUTIONER_FISSURE_LENGTH = 330;
const EXECUTIONER_FISSURE_COMMIT = EXECUTIONER_FISSURE_LENGTH * 0.65;
const EXECUTIONER_FISSURE_HALF_W = 24;

const executionerArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'mid';
    e.tokenCost = 1.5;
    e.stuckAxeMult = 1.45;
    e.activeFissures = [];
  },
  update(nctx, e, dt, director) {
    if (e.aiState === 'axe_stuck') {
      e.parryable = false;
      director.releaseAttackToken(e);
      e.axeStuckTimer -= dt;
      if (e.axeStuckTimer <= 0) {
        e.axeStuckTimer = 0;
        e.aiState = 'chase';
        e.attackCooldown = rand(0.80, 1.25);
      }
      return;
    }

    if (handleCommonStaggerAndRecover(director, e, dt, 'chase')) return;

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const dist = Math.hypot(dx, dy);

    if (e.aiState === 'chase') {
      e.facing = dx >= 0 ? 1 : -1;

      if (e.attackCooldown <= 0) {
        const useFissure = dist > 120 || (e.moveCounter || 0) % 2 === 1;
        if (director.requestAttackToken(nctx, e, 1.5, false)) {
          e.pendingAttack = useFissure ? 'fissure' : 'cleave';
          e.aiState = 'approach';
          e.approachTimer = 3.2;
          return;
        }
      }

      stepPressureOrbit(nctx, e, target, director, 'mid', 96, e.speed, dt);
    } else if (e.aiState === 'approach') {
      e.approachTimer = (e.approachTimer || 3.2) - dt;
      if (e.approachTimer <= 0) {
        director.releaseAttackToken(e);
        e.aiState = 'chase';
        e.attackCooldown = 0.25;
        return;
      }

      const useFissure = e.pendingAttack === 'fissure';
      const commitDist = useFissure ? EXECUTIONER_FISSURE_COMMIT : EXECUTIONER_CLEAVE_COMMIT;
      if (stepDirectApproach(nctx, e, target, commitDist, e.speed * 1.18, dt)) {
        const aimAng = Math.atan2(target.y - e.y, target.x - e.x);
        e.moveCounter = (e.moveCounter || 0) + 1;
        e.strikeAngle = aimAng;
        e.facing = Math.cos(aimAng) >= 0 ? 1 : -1;
        e.parryable = false;

        if (useFissure) {
          e.meleeAttackType = '';
          e.aiState = 'fissure_windup';
          nctx.sfx?.groundFissure?.();
          beginWindup(e, 0.72, 0.38);
        } else {
          e.meleeAttackType = 'wide_sweep';
          e.sweepDir = e.moveCounter % 2 === 0 ? 1 : -1;
          e.aiState = 'cleave_windup';
          nctx.sfx?.heavyWarn?.();
          beginWindup(e, 0.72, 0.38);
        }
      }
    } else if (e.aiState === 'cleave_windup') {
      e.meleeAttackType = 'wide_sweep';
      const lockState = updateWindupLock(e, dt, (_enemy, stepDt) => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.14, nctx.arena, 38);
        const desiredAng = Math.atan2(pred.y - e.y, pred.x - e.x);
        e.strikeAngle = rotateAngleToward(e.strikeAngle, desiredAng, 3.0 * stepDt);
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });
      e.parryable = e.aiTimer <= 0.24;

      if (lockState.finished) {
        e.aiState = 'cleave_strike';
        e.aiTimer = 0.18;
        e.parryable = true;
        e.vx = Math.cos(e.strikeAngle) * 240;
        e.vy = Math.sin(e.strikeAngle) * 240;
        nctx.sfx?.bossSlam?.();
        nctx.addShake(4.8);
        nctx.spawnPixels(
          e.lockX + Math.cos(e.strikeAngle) * 52,
          e.lockY + Math.sin(e.strikeAngle) * 52,
          12,
          '#ff9836',
          180,
          e.strikeAngle,
          Math.PI * 0.45
        );
      }
    } else if (e.aiState === 'cleave_strike') {
      e.meleeAttackType = 'wide_sweep';
      e.aiTimer -= dt;
      const shape = getMeleeAttackShape(e);
      if (
        tryHitPlayersInShape(
          nctx,
          e,
          55,
          { canParry: true, canShield: true, srcX: e.lockX, srcY: e.lockY },
          (p) => isEntityInMeleeAttackShape(p, shape)
        )
      ) {
        return;
      }

      if (e.aiTimer <= 0) {
        e.parryable = false;
        e.meleeAttackType = '';
        director.releaseAttackToken(e);
        // CRITICAL WHIFF PUNISH: 0.95s stuck-axe 1.45x vulnerability window if whiffed!
        if (e.hitTargets.size === 0) {
          e.aiState = 'axe_stuck';
          e.axeStuckTimer = 0.95;
          e.stuckAxeMult = 1.45;
          nctx.sfx?.groundFissure?.();
          nctx.spawnPixels(
            e.lockX + Math.cos(e.strikeAngle) * 34,
            e.lockY + Math.sin(e.strikeAngle) * 34,
            8,
            '#f4cc7a',
            130
          );
        } else {
          e.aiState = 'recover';
          e.aiTimer = 0.48;
          e.attackCooldown = rand(0.85, 1.30);
        }
      }
    } else if (e.aiState === 'fissure_windup') {
      e.parryable = false;
      const lockState = updateWindupLock(e, dt, (_enemy, stepDt) => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.20, nctx.arena, 42);
        const desiredAng = Math.atan2(pred.y - e.y, pred.x - e.x);
        e.strikeAngle = rotateAngleToward(e.strikeAngle, desiredAng, 3.0 * stepDt);
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });

      if (lockState.finished) {
        e.aiState = 'fissure_strike';
        e.aiTimer = 0.20;
        nctx.sfx?.bossSlam?.();
        nctx.addShake(4.5);

        const fissure = {
          kind: 'tectonic_fissure',
          owner: e,
          bornTime: nctx.state.time || 0,
          ox: e.lockX,
          oy: e.lockY,
          angle: e.strikeAngle,
          prongs: e.isElite ? [0, -0.34, 0.34] : [0],
          length: EXECUTIONER_FISSURE_LENGTH,
          halfWidth: EXECUTIONER_FISSURE_HALF_W,
          damage: 80,
          delay: 0.34,
          maxDelay: 0.34,
          erupted: false,
          flashTimer: 0,
          maxFlash: 0.22,
          hitTargets: new Set()
        };
        nctx.state.enemyArenaEffects.push(fissure);
        if (!Array.isArray(e.activeFissures)) e.activeFissures = [];
        e.activeFissures.push(fissure);
      }
    } else if (e.aiState === 'fissure_strike') {
      e.aiTimer -= dt;
      if (e.aiTimer <= 0) {
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.52;
        e.attackCooldown = rand(0.95, 1.45);
      }
    }
  },
  drawTelegraph(nctx, e, g) {
    const time = nctx.state.time || 0;
    if (e.aiState === 'cleave_windup') {
      drawMeleeAttackTelegraph(g, e, time);
    } else if (e.aiState === 'cleave_strike') {
      drawMeleeStrikeHitShape(g, e, time);
    } else if (e.aiState === 'fissure_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(e);
      const prongs = e.isElite ? [0, -0.34, 0.34] : [0];
      for (const off of prongs) {
        drawAmberDoubleObbTelegraph(
          g,
          ox,
          oy,
          e.strikeAngle + off,
          EXECUTIONER_FISSURE_LENGTH,
          EXECUTIONER_FISSURE_HALF_W,
          prog,
          isLocked,
          false
        );
      }
    }
  }
};

// ============================================================================
// 11B. 5 RANGED, SUPPORT & ZONE-CONTROL REGULAR ARCHETYPE STATE MACHINES
// ============================================================================
let miasmaCastIdCounter = 0;

function drawCrimsonAimRaysTelegraph(
  g,
  ox,
  oy,
  baseAngle,
  offsets,
  maxLen,
  prog,
  isLocked,
  arena
) {
  const list = Array.isArray(offsets) && offsets.length > 0 ? offsets : [0];
  for (const off of list) {
    const ang = baseAngle + off;
    const clippedLen = Math.max(
      20,
      computePillarClippedRayLength(ox, oy, ang, maxLen, arena, 10)
    );
    const fillLen = Math.max(18, Math.round(clippedLen * (0.35 + 0.65 * prog)));

    g.save();
    g.translate(Math.round(ox), Math.round(oy));
    g.rotate(ang);

    if (isLocked) {
      g.strokeStyle = 'rgba(255, 79, 109, 0.28)';
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(14, 0);
      g.lineTo(clippedLen, 0);
      g.stroke();

      g.strokeStyle = '#ff4f6d';
      g.lineWidth = 2.2;
      g.beginPath();
      g.moveTo(14, 0);
      g.lineTo(clippedLen, 0);
      g.stroke();

      g.fillStyle = '#fff2b8';
      g.fillRect(14, -2, 4, 4);
    } else {
      g.strokeStyle = 'rgba(255, 79, 109, 0.56)';
      g.lineWidth = 1.6;
      g.setLineDash([6, 4]);
      g.beginPath();
      g.moveTo(14, 0);
      g.lineTo(fillLen, 0);
      g.stroke();
    }

    g.restore();
  }
}

// 8. SANGUINE ACOLYTE (~56 HP, 1.0 token) — Outer crossfire spacing (~295px),
//    1.15x lateral pillar-peeking when LoS occluded, 360ms locked crimson aim ray(s),
//    20 HP Tier 1 reflectable crimson orbs (1 early, 2 wave >= 6),
//    Elite 3-orb staggered crimson crossfire fan (-0.24, 0, +0.24 rad) + faster cooldown
const acolyteArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'outer';
    e.tokenCost = 1.0;
    e.orbOffsets = [0];
  },
  update(nctx, e, dt, director) {
    if (handleCommonStaggerAndRecover(director, e, dt, 'orbit')) return;

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const dist = Math.hypot(dx, dy);
    const toTarget = Math.atan2(dy, dx);

    if (e.aiState === 'orbit') {
      e.facing = dx >= 0 ? 1 : -1;

      // Kiter discipline: retreat to safe standoff range BEFORE peeking around pillars!
      const minCastDist = e.isBossMinion ? 165 : 330;
      if (dist < minCastDist) {
        stepRangedKiteAndStrafe(nctx, e, target, director, 330, 395, 520, e.speed, dt, false);
        return;
      }

      const losClear = hasLineOfSight(e.x, e.y, target.x, target.y, nctx.arena, 10);
      const allyBlocked = losClear && isShotBlockedByAlly(nctx, e, target, 12);

      if (!losClear || allyBlocked) {
        stepRangedKiteAndStrafe(nctx, e, target, director, 320, 385, 510, e.speed, dt, true);
        return;
      }

      const aPad = (nctx.arena?.wallPad ?? 56) + (e.radius || 15);
      const wallClear = Math.min(
        e.x - aPad,
        (nctx.arena?.w ?? 1440) - aPad - e.x,
        e.y - aPad,
        (nctx.arena?.h ?? 920) - aPad - e.y
      );
      const pinnedAtWall = !e.isBossMinion && wallClear < 95 && dist < 350;

      if (!pinnedAtWall && e.attackCooldown <= 0 && dist <= 560 && dist >= minCastDist) {
        if (director.requestAttackToken(nctx, e, 1.0, false)) {
          e.aiState = 'windup';
          e._castCount = (e._castCount || 0) + 1;
          const aWave = nctx.state.wave ?? 1;
          if (e.isElite) {
            e.orbOffsets = [-0.24, 0, 0.24];
          } else if (aWave >= 5) {
            e.orbOffsets = [-0.24, 0, 0.24];
          } else if (aWave >= 3 && e._castCount % 2 === 0) {
            e.orbOffsets = [-0.22, 0, 0.22];
          } else {
            e.orbOffsets = [0];
          }
          e._ricochetOuter = e.isElite || (aWave >= 7 && e._castCount % 3 === 0);
          e.strafeSeed = -(e.strafeSeed || 1);
          e.volleyCount = e.orbOffsets.length;
          const pred = director.predictTargetPos(target, 0.20, nctx.arena, 42);
          e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
          e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
          beginWindup(e, 0.60, 0.34);
          return;
        }
      }

      stepRangedKiteAndStrafe(nctx, e, target, director, 320, 385, 510, e.speed, dt, false);
    } else if (e.aiState === 'windup') {
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const curDist = Math.hypot(curTarget.x - e.x, curTarget.y - e.y);
        if (!e.isBossMinion && curDist < 310) {
          stepRangedKiteAndStrafe(nctx, e, curTarget, director, 320, 385, 510, e.speed * 0.42, dt, false);
        }
        const pred = director.predictTargetPos(curTarget, 0.20, nctx.arena, 42);
        e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });

      if (lockState.finished) {
        const ox = e.lockX ?? e.x;
        const oy = e.lockY ?? e.y;
        const offsets =
          Array.isArray(e.orbOffsets) && e.orbOffsets.length > 0 ? e.orbOffsets : [0];
        const spd = 315;

        for (let k = 0; k < offsets.length; k++) {
          const off = offsets[k];
          const ang = e.strikeAngle + off;
          // Staggered chevron muzzle offset for Elite 3-orb crossfire fan
          const muzzleDist = e.isElite && off === 0 ? 25 : 16;
          nctx.sfx?.projectileFire?.();
          const isRicochet = Boolean(e._ricochetOuter && off !== 0);
          nctx.state.projectiles.push({
            kind: 'orb',
            subKind: isRicochet ? 'ricochet_shard' : 'blood_bolt',
            shape: isRicochet ? 'shard' : 'orb',
            effect: 'parryable',
            moveType: 'straight',
            parryable: true,
            tier: 'standard',
            pierce: false,
            friendly: false,
            owner: e,
            bounces: isRicochet ? 1 : 0,
            x: ox + Math.cos(ang) * muzzleDist,
            y: oy + Math.sin(ang) * muzzleDist,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            angle: ang,
            radius: 8,
            damage: 20,
            life: isRicochet ? 3.5 : 3.1,
            maxLife: isRicochet ? 3.5 : 3.1
          });
        }

        nctx.sfx?.slash?.(1, 1.24);
        nctx.spawnPixels(
          ox + Math.cos(e.strikeAngle) * 16,
          oy + Math.sin(e.strikeAngle) * 16,
          5,
          '#ff4f6d',
          120,
          e.strikeAngle,
          0.45
        );
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = e.isElite ? 0.20 : 0.26;
        e.attackCooldown = e.isElite ? rand(0.75, 1.15) : rand(0.95, 1.45);
      }
    }
  },
  drawTelegraph(nctx, e, g) {
    if (e.aiState !== 'windup') return;
    const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(e);
    drawCrimsonAimRaysTelegraph(
      g,
      ox,
      oy,
      e.strikeAngle,
      e.orbOffsets,
      195,
      prog,
      isLocked,
      nctx.arena
    );
  }
};

// 9. CINDER ALCHEMIST / BOMBER (~64 HP, 1.5 heavy token) — Outer spacing (~270px),
//    predictive escape-cutoff 45 HP mortars (0.44s lead, 360ms Bold Amber ground lock,
//    0.86s flight, 64px blast -> 2.1s smoldering cinder hazardZone r: 49, tickDamage: 10),
//    volatile death flask preserved, Elite twin bracketed escape-cutoff flasks (±44px perp)
function clampMortarTargetPoint(rawX, rawY, arena = DEFAULT_ARENA, wallMargin = 52) {
  const effArena = arena || DEFAULT_ARENA;
  const pad = (effArena.wallPad ?? 56) + Math.max(0, wallMargin);
  const minX = Math.min(effArena.w * 0.5, pad);
  const maxX = Math.max(effArena.w * 0.5, effArena.w - pad);
  const minY = Math.min(effArena.h * 0.5, pad);
  const maxY = Math.max(effArena.h * 0.5, effArena.h - pad);

  let x = clamp(rawX, minX, maxX);
  let y = clamp(rawY, minY, maxY);

  for (const pil of effArena.pillars || DEFAULT_ARENA.pillars) {
    const dx = x - pil.x;
    const dy = y - pil.y;
    const d = Math.hypot(dx, dy);
    const clearR = pil.r + 22;
    if (d < clearR) {
      const ang = d > 1e-4 ? Math.atan2(dy, dx) : 0;
      x = clamp(pil.x + Math.cos(ang) * clearR, minX, maxX);
      y = clamp(pil.y + Math.sin(ang) * clearR, minY, maxY);
    }
  }
  return { x, y };
}

function computeBomberMortarTargets(nctx, director, e, target) {
  const pred = director.predictTargetPos(target, 0.44, nctx.arena, 52);
  e.targetX = pred.x;
  e.targetY = pred.y;

  if (!e.isElite) {
    e.mortarTargets = [{ x: pred.x, y: pred.y }];
  } else {
    const vel = director.getSmoothedVelocity(target);
    const moveSpd = Math.hypot(vel.vx, vel.vy);
    const refAng =
      moveSpd > 12
        ? Math.atan2(vel.vy, vel.vx)
        : typeof target.lastMoveAngle === 'number'
        ? target.lastMoveAngle
        : typeof target.aimAngle === 'number'
        ? target.aimAngle
        : Math.atan2(target.y - e.y, target.x - e.x);
    const perpAng = refAng + Math.PI * 0.5;
    const bx = Math.cos(perpAng) * 44;
    const by = Math.sin(perpAng) * 44;
    e.mortarTargets = [
      clampMortarTargetPoint(pred.x - bx, pred.y - by, nctx.arena, 52),
      clampMortarTargetPoint(pred.x + bx, pred.y + by, nctx.arena, 52)
    ];
  }

  e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
  e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
}

const bomberArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'outer';
    e.tokenCost = 1.5;
    e.mortarTargets = [];
  },
  update(nctx, e, dt, director) {
    if (handleCommonStaggerAndRecover(director, e, dt, 'keep_range')) return;

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const dist = Math.hypot(dx, dy);

    if (e.aiState === 'keep_range' || e.aiState === 'orbit') {
      e.facing = dx >= 0 ? 1 : -1;

      if (e.attackCooldown <= 0 && dist <= 520 && dist >= 145) {
        if (director.requestAttackToken(nctx, e, 1.5, false)) {
          e.aiState = 'windup';
          e.parryable = false;
          e._frozenMortarTargets = null;
          computeBomberMortarTargets(nctx, director, e, target);
          nctx.sfx?.heavyWarn?.();
          beginWindup(e, 0.62, 0.34);
          return;
        }
      }

      if (e.isBossMinion) {
        stepRangedKiteAndStrafe(nctx, e, target, director, 205, 290, 460, e.speed, dt, false);
      } else {
        stepRangedKiteAndStrafe(nctx, e, target, director, 235, 315, 470, e.speed, dt, false);
      }
    } else if (e.aiState === 'windup') {
      e.parryable = false;
      const lockState = updateWindupLock(
        e,
        dt,
        () => {
          const curTarget = e.currentTarget || target;
          if (!curTarget) return;
          computeBomberMortarTargets(nctx, director, e, curTarget);
        },
        () => {
          const srcList =
            Array.isArray(e.mortarTargets) && e.mortarTargets.length > 0
              ? e.mortarTargets
              : [{ x: e.targetX, y: e.targetY }];
          e._frozenMortarTargets = srcList.map((pt) => ({ x: pt.x, y: pt.y }));
        }
      );

      if (e.telegraphLocked && Array.isArray(e._frozenMortarTargets)) {
        e.mortarTargets = e._frozenMortarTargets;
      }

      if (lockState.finished) {
        const launchList =
          Array.isArray(e._frozenMortarTargets) && e._frozenMortarTargets.length > 0
            ? e._frozenMortarTargets
            : Array.isArray(e.mortarTargets) && e.mortarTargets.length > 0
            ? e.mortarTargets
            : [{ x: e.targetX, y: e.targetY }];

        for (const pt of launchList) {
          nctx.state.mortars.push({
            startX: e.x,
            startY: e.y - 12,
            x: e.x,
            y: e.y - 12,
            targetX: pt.x,
            targetY: pt.y,
            z: 14,
            elapsed: 0,
            duration: 0.76,
            blastRadius: 68,
            playerDamage: 45,
            enemyDamage: 0,
            hazardRadius: 50,
            hazardLife: 2.1,
            tickDamage: 10,
            owner: e,
            droppedOnDeath: false,
            mortarKind: 'lit_bomb'
          });
        }

        nctx.sfx?.slash?.(1, 0.92);
        nctx.spawnPixels(e.x, e.y - 14, 6, '#ff9836', 120);
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.36;
        e.attackCooldown = e.isElite ? rand(1.15, 1.65) : rand(1.30, 1.90);
      }
    }
  },
  drawTelegraph(_nctx, e, g) {
    if (e.aiState !== 'windup') return;
    const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(e);
    const targets =
      Array.isArray(e.mortarTargets) && e.mortarTargets.length > 0
        ? e.mortarTargets
        : [{ x: e.targetX, y: e.targetY }];

    for (const pt of targets) {
      g.save();
      g.strokeStyle = isLocked ? 'rgba(255, 226, 138, 0.45)' : 'rgba(255, 152, 54, 0.30)';
      g.lineWidth = 1.5;
      g.setLineDash([5, 5]);
      g.beginPath();
      g.moveTo(Math.round(ox), Math.round(oy - 12));
      g.lineTo(Math.round(pt.x), Math.round(pt.y));
      g.stroke();
      g.restore();

      drawAmberCircleTelegraph(g, pt.x, pt.y, 64, prog, isLocked, 0);

      // Crisp Bold Amber escape-cutoff reticle crosshairs
      const tx = Math.round(pt.x);
      const ty = Math.round(pt.y);
      g.save();
      g.fillStyle = isLocked ? '#ffe28a' : '#ff9836';
      g.fillRect(tx - 9, ty - 1, 6, 2);
      g.fillRect(tx + 3, ty - 1, 6, 2);
      g.fillRect(tx - 1, ty - 9, 2, 6);
      g.fillRect(tx - 1, ty + 3, 2, 6);
      g.restore();
    }
  }
};

// 10. PENITENT MARKSMAN / CROSSBOW (~68 HP, 1.5 heavy token) — Outer sniper ring (~340px),
//     strict LoS check + pillar raycast clipping, 0.76s windup w/ exact 380ms Bold Amber
//     double-line laser sightline lock (sniperLock -> sniperFire),
//     45 HP Tier 2 Heavy bolt (780 px/s, radius 9, pierce: false),
//     Elite 2-bolt rapid double-tap (bolt 2 0.14s later along locked sightline)
function fireCrossbowHeavyBolt(nctx, e, ox, oy, angle, isLeadLight = false) {
  nctx.sfx?.sniperFire?.();
  e.vx = (e.vx || 0) - Math.cos(angle) * (isLeadLight ? 90 : 145);
  e.vy = (e.vy || 0) - Math.sin(angle) * (isLeadLight ? 90 : 145);
  nctx.spawnPixels(
    ox + Math.cos(angle) * 18,
    oy + Math.sin(angle) * 18,
    6,
    isLeadLight ? '#f22038' : '#ffe28a',
    155,
    angle,
    0.32
  );

  const spd = isLeadLight ? 480 : 580;
  nctx.state.projectiles.push({
    kind: 'boss_wave',
    subKind: 'crossbow_bolt',
    shape: 'shard',
    effect: isLeadLight ? 'parryable' : 'damage',
    moveType: 'accelerating',
    parryable: Boolean(isLeadLight),
    accel: 340,
    maxSpeed: isLeadLight ? 700 : 840,
    tier: isLeadLight ? 'standard' : 'heavy',
    pierce: false,
    friendly: false,
    owner: e,
    x: ox + Math.cos(angle) * 16,
    y: oy + Math.sin(angle) * 16,
    vx: Math.cos(angle) * spd,
    vy: Math.sin(angle) * spd,
    angle,
    radius: isLeadLight ? 8 : 14,
    damage: isLeadLight ? 24 : 45,
    life: 1.9,
    maxLife: 1.9
  });
}

const crossbowArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'outer';
    e.tokenCost = 1.5;
  },
  update(nctx, e, dt, director) {
    if (handleCommonStaggerAndRecover(director, e, dt, 'orbit')) return;

    if (e.aiState === 'double_tap') {
      e.parryable = false;
      e.aiTimer -= dt;
      e.strikeAngle = e._doubleTapAngle ?? e.strikeAngle;
      e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      if (e.aiTimer <= 0) {
        fireCrossbowHeavyBolt(nctx, e, e.x, e.y, e.strikeAngle);
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.52;
        e.attackCooldown = rand(1.75, 2.45);
      }
      return;
    }

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const dist = Math.hypot(dx, dy);
    const toTarget = Math.atan2(dy, dx);

    if (e.aiState === 'orbit') {
      e.facing = dx >= 0 ? 1 : -1;
      const losClear = hasLineOfSight(e.x, e.y, target.x, target.y, nctx.arena, 8);
      const allyBlocked = losClear && isShotBlockedByAlly(nctx, e, target, 12);

      if (!losClear || allyBlocked) {
        stepRangedKiteAndStrafe(nctx, e, target, director, 285, 380, 560, e.speed, dt, true);
        return;
      }

      if (e.attackCooldown <= 0 && dist <= 660 && dist >= 185) {
        if (director.requestAttackToken(nctx, e, 1.5, false)) {
          e.aiState = 'windup';
          e.parryable = false;
          const leadT = clamp(dist / 780, 0.08, 0.34);
          const pred = director.predictTargetPos(target, leadT, nctx.arena, 36);
          e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
          e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
          beginWindup(e, 0.68, 0.36);
          return;
        }
      }

      stepRangedKiteAndStrafe(nctx, e, target, director, 275, 365, 560, e.speed, dt, false);
    } else if (e.aiState === 'windup') {
      e.parryable = false;
      const lockState = updateWindupLock(
        e,
        dt,
        (_enemy, stepDt) => {
          const curTarget = e.currentTarget || target;
          if (!curTarget) return;
          const d = Math.hypot(curTarget.x - e.x, curTarget.y - e.y);
          const pred = director.predictTargetPos(
            curTarget,
            clamp(d / 780, 0.08, 0.34),
            nctx.arena,
            36
          );
          const desired = Math.atan2(pred.y - e.y, pred.x - e.x);
          e.strikeAngle = rotateAngleToward(e.strikeAngle, desired, 6.0 * stepDt);
          e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
        },
        () => {
          nctx.sfx?.sniperLock?.();
        }
      );

      if (lockState.finished) {
        const ox = e.lockX ?? e.x;
        const oy = e.lockY ?? e.y;
        const xWave = nctx.state.wave ?? 1;
        const doVolley = e.isElite || xWave >= 18;
        fireCrossbowHeavyBolt(nctx, e, ox, oy, e.strikeAngle, doVolley && !e.isElite);

        if (doVolley) {
          e._doubleTapAngle = e.strikeAngle;
          e.aiState = 'double_tap';
          e.aiTimer = e.isElite ? 0.14 : 0.18;
        } else {
          director.releaseAttackToken(e);
          e.aiState = 'recover';
          e.aiTimer = 0.36;
          e.attackCooldown = rand(1.20, 1.75);
        }
      }
    }
  },
  drawTelegraph(nctx, e, g) {
    if (e.aiState !== 'windup' && e.aiState !== 'double_tap') return;
    const isDoubleTap = e.aiState === 'double_tap';
    const meta = isDoubleTap
      ? { isLocked: true, ox: e.x, oy: e.y }
      : getWindupTelegraphMeta(e);
    const { isLocked, ox, oy } = meta;
    const ang = isDoubleTap ? e._doubleTapAngle ?? e.strikeAngle : e.strikeAngle;
    const ray = raycastArenaAndPillars(ox, oy, ang, 980, nctx.arena, 9);
    const len = Math.max(16, ray.length);

    g.save();
    g.translate(Math.round(ox), Math.round(oy));
    g.rotate(ang);

    if (!isLocked) {
      // Early 380ms tracking: thin dashed crimson-amber laser ray
      g.strokeStyle = 'rgba(255, 132, 74, 0.72)';
      g.lineWidth = 1.6;
      g.setLineDash([7, 5]);
      g.beginPath();
      g.moveTo(14, 0);
      g.lineTo(len, 0);
      g.stroke();
    } else {
      // Locked 380ms (+ 140ms Elite double-tap): solid Bold Amber double-line laser sightline
      g.fillStyle = 'rgba(255, 152, 54, 0.18)';
      g.fillRect(14, -4, Math.max(2, Math.round(len - 14)), 8);

      g.strokeStyle = '#ff9836';
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(14, -2.5);
      g.lineTo(len, -2.5);
      g.moveTo(14, 2.5);
      g.lineTo(len, 2.5);
      g.stroke();

      g.strokeStyle = '#ffe28a';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(14, 0);
      g.lineTo(len, 0);
      g.stroke();
    }
    g.restore();

    // Crisp amber spark dot right at the occluding stone pillar surface
    if (ray.hitPillar) {
      const sx = Math.round(ray.endX);
      const sy = Math.round(ray.endY);
      g.save();
      g.fillStyle = '#ff9836';
      g.fillRect(sx - 4, sy - 1, 8, 2);
      g.fillRect(sx - 1, sy - 4, 2, 8);
      g.fillStyle = isLocked ? '#ffffff' : '#ffe28a';
      g.fillRect(sx - 2, sy - 2, 4, 4);
      g.restore();
    }
  }
};

// 11. BLOOD CHANTER (~68 HP, 1.0 token) — Tactical rear-guard positioning behind tethered
//     frontliner (130-195px from ally, 270-360px from players), visible crimson pixel tethers
//     to up to 2 allies within 340px (3 within 380px for Elite) granting +25% speed & 25% DR,
//     -25 HP + 1.1s stagger death backlash, 20 HP defensive orb (2-orb pair for Elite)
function refreshChanterTether(nctx, chanter, dt = 0) {
  if (!chanter) return;
  if (dt > 0 && (chanter.tetherHumCooldown || 0) > 0) {
    chanter.tetherHumCooldown = Math.max(0, chanter.tetherHumCooldown - dt);
  }
  if (chanter.dead || chanter.hp <= 0 || (chanter.spawnTimer || 0) > 0) return;

  const isPrior = chanter.type === 'midboss_prior';
  if (chanter.aiState === 'stagger') {
    if (
      isPrior &&
      ((Array.isArray(chanter.tetherTargets) && chanter.tetherTargets.length > 0) ||
        chanter.tetherTarget)
    ) {
      shatterBloodTethers(nctx, chanter);
    }
    return;
  }

  const maxTargets = isPrior ? 2 : chanter.isElite ? 3 : 2;
  const maxRange = isPrior ? 400 : chanter.isElite ? 380 : 340;

  const prevList = Array.isArray(chanter.tetherTargets)
    ? chanter.tetherTargets.slice()
    : chanter.tetherTarget
    ? [chanter.tetherTarget]
    : [];
  const prevSet = new Set(prevList);

  const candidates = [];
  for (const o of nctx.state.enemies) {
    if (
      !o ||
      o === chanter ||
      o.dead ||
      o.hp <= 0 ||
      o.type === 'chanter' ||
      o.type === 'midboss_prior' ||
      (o.spawnTimer || 0) > 0
    ) {
      continue;
    }
    const d = Math.hypot(o.x - chanter.x, o.y - chanter.y);
    if (d > maxRange) continue;

    const tetheredElsewhere = nctx.state.enemies.some(
      (c) =>
        c &&
        c !== chanter &&
        !c.dead &&
        c.hp > 0 &&
        (c.type === 'chanter' || c.type === 'midboss_prior') &&
        ((Array.isArray(c.tetherTargets) && c.tetherTargets.includes(o)) ||
          c.tetherTarget === o)
    );
    const isFrontliner =
      o.surroundRing === 'inner' || o.surroundRing === 'mid' || o.tier === 'heavy';
    const score =
      d +
      (tetheredElsewhere ? 1200 : 0) -
      (o.isBoss ? 220 : 0) -
      (o.isElite ? 140 : 0) -
      (isFrontliner ? 110 : 0) -
      (o.weight || 1) * 20 -
      (prevSet.has(o) ? 45 : 0);

    candidates.push({ ally: o, score });
  }

  candidates.sort((a, b) => a.score - b.score);
  const chosen = candidates.slice(0, maxTargets).map((c) => c.ally);
  const chosenSet = new Set(chosen);

  for (const oldAlly of prevList) {
    if (oldAlly && !chosenSet.has(oldAlly)) {
      if (oldAlly.tetheredBy === chanter) {
        oldAlly.tetheredBy = null;
      }
      oldAlly._managedTetherState = true;
    }
  }

  let establishedNewLink = false;
  for (const ally of chosen) {
    if (!prevSet.has(ally)) {
      establishedNewLink = true;
    }
    if (!ally.tetheredBy || ally.tetheredBy.dead || ally.tetheredBy.hp <= 0) {
      ally.tetheredBy = chanter;
    }
    ally.chanterTethered = true;
    ally._managedTetherState = true;
  }

  chanter.tetherTargets = chosen;
  chanter.tetherTarget = chosen[0] || null;

  if (establishedNewLink && (chanter.tetherHumCooldown || 0) <= 0) {
    nctx.sfx?.tetherHum?.();
    chanter.tetherHumCooldown = 1.8;
  }
}

function computeChanterRearGuardPos(nctx, director, e, target) {
  const anchorAlly =
    Array.isArray(e.tetherTargets) && e.tetherTargets.length > 0
      ? e.tetherTargets[0]
      : e.tetherTarget;
  const living = getLivingPlayers(nctx);

  if (!anchorAlly || anchorAlly.dead || anchorAlly.hp <= 0 || living.length === 0) {
    return director.getSurroundSlotPos(nctx, e, target, 'outer', 315);
  }

  let nearestPlayer = target || living[0];
  let nearestAllyToPlayer = Infinity;
  for (const p of living) {
    const dp = Math.hypot(p.x - anchorAlly.x, p.y - anchorAlly.y);
    if (dp < nearestAllyToPlayer) {
      nearestAllyToPlayer = dp;
      nearestPlayer = p;
    }
  }

  const awayAng = Math.atan2(
    anchorAlly.y - nearestPlayer.y,
    anchorAlly.x - nearestPlayer.x
  );
  const desiredAllyDist = clamp(315 - nearestAllyToPlayer, 138, 190);
  const seed = e.strafeSeed || 1;
  const candidateOffsets = [
    0,
    0.26 * seed,
    -0.26 * seed,
    0.58 * seed,
    -0.58 * seed,
    0.96 * seed,
    -0.96 * seed
  ];

  let bestPos = { x: e.x, y: e.y };
  let bestCost = Infinity;

  for (const off of candidateOffsets) {
    const ang = awayAng + off;
    const rawX = anchorAlly.x + Math.cos(ang) * desiredAllyDist;
    const rawY = anchorAlly.y + Math.sin(ang) * desiredAllyDist;
    const clamped = clampPointOutsideArenaObstacles(
      rawX,
      rawY,
      (e.radius || 15) + 4,
      nctx.arena
    );

    const dToAlly = Math.hypot(clamped.x - anchorAlly.x, clamped.y - anchorAlly.y);
    let minPlayerDist = Infinity;
    for (const p of living) {
      const dp = Math.hypot(clamped.x - p.x, clamped.y - p.y);
      if (dp < minPlayerDist) minPlayerDist = dp;
    }

    let cost = 0;
    if (dToAlly < 130) cost += (130 - dToAlly) * 4.2;
    else if (dToAlly > 195) cost += (dToAlly - 195) * 4.2;
    else cost += Math.abs(dToAlly - 162) * 0.4;

    if (minPlayerDist < 270) cost += (270 - minPlayerDist) * 5.0;
    else if (minPlayerDist > 360) cost += (minPlayerDist - 360) * 1.8;
    else cost += Math.abs(minPlayerDist - 315) * 0.3;

    cost += Math.abs(off) * 32 + Math.hypot(clamped.x - e.x, clamped.y - e.y) * 0.12;

    if (cost < bestCost) {
      bestCost = cost;
      bestPos = clamped;
    }
  }

  return bestPos;
}

function countActiveSummonerMinions(nctx, summonerId) {
  let count = 0;
  for (const o of nctx.state.enemies) {
    if (o && !o.dead && o.hp > 0 && o.isSummonedMinion && o.summonerId === summonerId) {
      count++;
    }
  }
  if (Array.isArray(nctx.state.spawnRifts)) {
    for (const r of nctx.state.spawnRifts) {
      if (r && r.spawnSpec && r.spawnSpec.isSummonedMinion && r.spawnSpec.summonerId === summonerId) {
        count++;
      }
    }
  }
  return count;
}

const chanterArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'outer';
    e.tokenCost = 1.0;
    e.tetherTargets = [];
    e.tetherHumCooldown = 0;
    e.orbOffsets = [0];
    e.summonTargets = [];
    if (typeof e.summonCooldown !== 'number' || e.summonCooldown <= 0) {
      e.summonCooldown = e.isBossMinion ? 999 : rand(1.6, 2.4);
    }
  },
  update(nctx, e, dt, director) {
    refreshChanterTether(nctx, e, 0);
    if (e.summonCooldown > 0 && !e.isBossMinion) {
      e.summonCooldown = Math.max(0, e.summonCooldown - dt);
    }

    if (handleCommonStaggerAndRecover(director, e, dt, 'orbit')) return;

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const dist = Math.hypot(dx, dy);
    const toTarget = Math.atan2(dy, dx);

    if (e.aiState === 'orbit') {
      e.facing = dx >= 0 ? 1 : -1;

      // Summoner Ritual: channels a telegraphed occult circle to raise Risen Thralls via rifts
      const maxOwnedMinions = e.isElite ? 3 : 2;
      const totalActiveHostiles =
        nctx.state.enemies.length + (Array.isArray(nctx.state.spawnRifts) ? nctx.state.spawnRifts.length : 0);
      if (
        !e.isBossMinion &&
        e.summonCooldown <= 0 &&
        dist >= 165 &&
        totalActiveHostiles < 18 &&
        countActiveSummonerMinions(nctx, e.id) < maxOwnedMinions
      ) {
        if (director.requestAttackToken(nctx, e, 1.0, false)) {
          const room = Math.min(
            e.isElite ? 2 : 1 + ((e.summonsCreated || 0) % 2 === 1 ? 1 : 0),
            maxOwnedMinions - countActiveSummonerMinions(nctx, e.id),
            Math.max(1, 18 - totalActiveHostiles)
          );
          const pts = [];
          for (let k = 0; k < room; k++) {
            const sideOff = room === 1 ? (e.strafeSeed || 1) * 0.42 : k === 0 ? -0.58 : 0.58;
            const sang = toTarget + sideOff;
            const rawX = e.x + Math.cos(sang) * 74;
            const rawY = e.y + Math.sin(sang) * 74;
            pts.push(clampPointOutsideArenaObstacles(rawX, rawY, 18, nctx.arena));
          }
          e.summonTargets = pts;
          e.strikeAngle = toTarget;
          e.aiState = 'summon_windup';
          e.parryable = false;
          nctx.sfx?.chanterCast?.();
          beginWindup(e, 0.90, 0.40);
          return;
        }
      }

      const losClear = hasLineOfSight(e.x, e.y, target.x, target.y, nctx.arena, 8);
      const allyBlocked = losClear && isShotBlockedByAlly(nctx, e, target, 12);

      if (e.attackCooldown <= 0 && dist <= 540 && dist >= 165) {
        if (director.requestAttackToken(nctx, e, 1.0, false)) {
          e.aiState = 'windup';
          e.orbOffsets = e.isElite ? [-0.16, 0, 0.16] : [0];
          const pred = director.predictTargetPos(target, 0.18, nctx.arena, 40);
          e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
          e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
          beginWindup(e, 0.58, 0.32);
          return;
        }
      }

      if (!losClear || allyBlocked || (!e.isBossMinion && dist < 245)) {
        const minD = e.isBossMinion ? 185 : 265;
        const idealD = e.isBossMinion ? 255 : 340;
        const maxD = e.isBossMinion ? 440 : 490;
        stepRangedKiteAndStrafe(nctx, e, target, director, minD, idealD, maxD, e.speed, dt, !losClear || allyBlocked);
        return;
      }

      if (dist > 490) {
        stepDirectApproach(nctx, e, target, 440, e.speed * 1.15, dt);
      } else {
        const rearPos = computeChanterRearGuardPos(nctx, director, e, target);
        stepTowardPoint(e, rearPos.x, rearPos.y, e.speed, dt, nctx.arena);
      }
    } else if (e.aiState === 'summon_windup') {
      e.parryable = false;
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (curTarget) e.facing = curTarget.x >= e.x ? 1 : -1;
      });

      if (lockState.finished) {
        const pts =
          Array.isArray(e.summonTargets) && e.summonTargets.length > 0
            ? e.summonTargets
            : [clampPointOutsideArenaObstacles(e.x + Math.cos(toTarget) * 72, e.y + Math.sin(toTarget) * 72, 18, nctx.arena)];
        if (!Array.isArray(nctx.state.spawnRifts)) nctx.state.spawnRifts = [];
        for (let k = 0; k < pts.length; k++) {
          const pt = pts[k];
          nctx.state.spawnRifts.push({
            x: pt.x,
            y: pt.y,
            timer: 0.42,
            maxTimer: 0.42,
            spawnSpec: {
              type: 'ghoul',
              elite: false,
              hpMult: 0.62,
              partySize: e.partySizeAtSpawn || 1,
              ignoreWaveScale: true,
              partyHpApplied: true,
              isSummonedMinion: true,
              summonerId: e.id
            }
          });
          nctx.spawnPixels(pt.x, pt.y, 7, '#c79bff', 135);
          nctx.spawnPixels(pt.x, pt.y, 5, '#ff4f6d', 110);
          e.summonsCreated = (e.summonsCreated || 0) + 1;
        }
        e.summonTargets = [];
        e.summonCooldown = e.isElite ? 4.8 : 5.8;
        nctx.sfx?.spawnRift?.(false);
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.34;
        e.attackCooldown = Math.max(e.attackCooldown || 0, 0.75);
      }
    } else if (e.aiState === 'windup') {
      const lockState = updateWindupLock(e, dt, () => {
        const curTarget = e.currentTarget || target;
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.18, nctx.arena, 40);
        e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
        e.facing = Math.cos(e.strikeAngle) >= 0 ? 1 : -1;
      });

      if (lockState.finished) {
        const ox = e.lockX ?? e.x;
        const oy = e.lockY ?? e.y;
        e._castCount = (e._castCount || 0) + 1;
        const offsets =
          Array.isArray(e.orbOffsets) && e.orbOffsets.length > 0 ? e.orbOffsets : [0];
        const castHoming = e.isElite || e._castCount % 2 === 0;

        for (const off of offsets) {
          const ang = e.strikeAngle + off;
          const isHoming = castHoming && off === 0;
          const spd = isHoming ? 185 : 305;
          nctx.state.projectiles.push({
            kind: 'orb',
            subKind: isHoming ? 'homing_hex' : 'hex_sigil',
            shape: isHoming ? 'homing' : 'spiral',
            effect: isHoming ? 'slow' : 'parryable',
            moveType: isHoming ? 'homing' : 'curve',
            parryable: !isHoming,
            tier: isHoming ? 'heavy' : 'standard',
            pierce: false,
            friendly: false,
            owner: e,
            homingRate: isHoming ? 1.55 : 0,
            homingDuration: 2.1,
            curveRate: isHoming ? 0 : 0.24,
            x: ox + Math.cos(ang) * 16,
            y: oy + Math.sin(ang) * 16,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            angle: ang,
            radius: 8,
            damage: 20,
            life: isHoming ? 2.6 : 3.1,
            maxLife: isHoming ? 2.6 : 3.1
          });
        }

        nctx.sfx?.slash?.(1, 1.15);
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.28;
        e.attackCooldown = e.isElite ? rand(1.05, 1.55) : rand(1.20, 1.80);
      }
    }
  },
  drawTelegraph(nctx, e, g) {
    if (e.aiState === 'summon_windup') {
      drawSummonerRitualTelegraph(g, e, nctx.state.time || 0);
      return;
    }
    if (e.aiState !== 'windup') return;
    const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(e);
    drawCrimsonAimRaysTelegraph(
      g,
      ox,
      oy,
      e.strikeAngle,
      e.orbOffsets,
      175,
      prog,
      isLocked,
      nctx.arena
    );
  }
};

// 12. PLAGUE THURIFER / CENSER (~125 HP, 1.5 heavy token) — Mid-arena anchor (~165px),
//     target-aligned 4-sector 40 HP Amber miasma waves (r: 24->460 @ 215 px/s,
//     thickness: 24px, halfAngle: 0.30 rad, clean 55° safe quadrants with zero permanent blind spots),
//     Elite rotating spiral corridors (angularVel: 0.32 * e.strafeSeed rad/s)
const CENSER_WAVE_HALF_ANGLE = 0.30;
const CENSER_WAVE_START_R = 24;
const CENSER_WAVE_MAX_R = 460;
const CENSER_WAVE_SPEED = 215;
const CENSER_WAVE_THICKNESS = 24;
const CENSER_COMMIT_RANGE = CENSER_WAVE_MAX_R * 0.65;

const censerArchetypeHandler = {
  init(_nctx, e) {
    e.surroundRing = 'mid';
    e.tokenCost = 1.5;
    e.miasmaParity = 1;
  },
  update(nctx, e, dt, director) {
    if (handleCommonStaggerAndRecover(director, e, dt, 'chase')) return;

    const target = e.telegraphLocked
      ? e.currentTarget || director.selectTarget(nctx, e)
      : director.selectTarget(nctx, e);
    if (!target) return;

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const toTarget = Math.atan2(dy, dx);

    if (e.aiState === 'chase') {
      e.facing = dx >= 0 ? 1 : -1;

      if (e.attackCooldown <= 0) {
        if (director.requestAttackToken(nctx, e, 1.5, false)) {
          e.aiState = 'approach';
          e.approachTimer = 3.0;
          if (stepDirectApproach(nctx, e, target, CENSER_COMMIT_RANGE, e.speed * 1.15, dt)) {
            e.miasmaParity = (e.miasmaParity ?? 1) ^ 1;
            e.strikeAngle = Math.atan2(target.y - e.y, target.x - e.x);
            e.aiState = 'windup';
            e.parryable = false;
            nctx.sfx?.heavyWarn?.();
            beginWindup(e, 0.68, 0.36);
          }
          return;
        }
      }

      stepPressureOrbit(nctx, e, target, director, 'mid', 165, e.speed, dt);
    } else if (e.aiState === 'approach') {
      e.approachTimer = (e.approachTimer || 3.0) - dt;
      if (e.approachTimer <= 0) {
        director.releaseAttackToken(e);
        e.aiState = 'chase';
        e.attackCooldown = 0.25;
        return;
      }
      if (stepDirectApproach(nctx, e, target, CENSER_COMMIT_RANGE, e.speed * 1.15, dt)) {
        e.miasmaParity = (e.miasmaParity ?? 1) ^ 1;
        e.strikeAngle = Math.atan2(target.y - e.y, target.x - e.x);
        e.aiState = 'windup';
        e.parryable = false;
        nctx.sfx?.heavyWarn?.();
        beginWindup(e, 0.68, 0.36);
      }
    } else if (e.aiState === 'windup') {
      e.parryable = false;
      const lockState = updateWindupLock(
        e,
        dt,
        () => {
          const curTarget = e.currentTarget || target;
          if (curTarget) {
            const pred = director.predictTargetPos(curTarget, 0.14, nctx.arena, 38);
            e.strikeAngle = Math.atan2(pred.y - e.y, pred.x - e.x);
            e.facing = curTarget.x >= e.x ? 1 : -1;
          }
        },
        () => {
          nctx.sfx?.miasmaWave?.();
        }
      );

      if (lockState.finished) {
        const ox = e.lockX ?? e.x;
        const oy = e.lockY ?? e.y;
        const sharedHitTargets = new Set();
        const castId = ++miasmaCastIdCounter;
        const angVel = e.isElite ? 0.32 * (e.strafeSeed || 1) : 0;

        for (let k = 0; k < 4; k++) {
          const sectorAng = normAngle(e.strikeAngle + k * (Math.PI * 0.5));
          nctx.state.miasmaWaves.push({
            id: `miasma_${castId}_${k}`,
            castId,
            owner: e,
            x: ox,
            y: oy,
            angle: sectorAng,
            halfAngle: CENSER_WAVE_HALF_ANGLE,
            r: CENSER_WAVE_START_R,
            maxR: CENSER_WAVE_MAX_R,
            speed: CENSER_WAVE_SPEED,
            thickness: CENSER_WAVE_THICKNESS,
            damage: 40,
            angularVel: angVel,
            parity: e.miasmaParity,
            bornTime: nctx.state.time || 0,
            hitTargets: sharedHitTargets,
            _justSpawned: true
          });
          nctx.spawnPixels(
            ox + Math.cos(sectorAng) * 26,
            oy + Math.sin(sectorAng) * 26,
            5,
            '#ff9836',
            145,
            sectorAng,
            CENSER_WAVE_HALF_ANGLE
          );
        }

        // Lob 2 (or 3 for Elite) arcing ember clusters leaving short-lived floor embers
        const emberCount = e.isElite ? 3 : 2;
        const cTgt = e.currentTarget || target;
        for (let m = 0; m < emberCount; m++) {
          const sideOff = (m - (emberCount - 1) * 0.5) * 0.55;
          const lobAng = e.strikeAngle + sideOff;
          const baseDist = cTgt ? clamp(Math.hypot(cTgt.x - ox, cTgt.y - oy), 110, 280) : 185;
          const tx = clamp(ox + Math.cos(lobAng) * baseDist, nctx.arena.wallPad + 48, nctx.arena.w - nctx.arena.wallPad - 48);
          const ty = clamp(oy + Math.sin(lobAng) * baseDist, nctx.arena.wallPad + 48, nctx.arena.h - nctx.arena.wallPad - 48);
          nctx.state.mortars.push({
            startX: ox,
            startY: oy - 10,
            x: ox,
            y: oy - 10,
            targetX: tx,
            targetY: ty,
            z: 14,
            elapsed: -m * 0.10,
            duration: 0.88,
            blastRadius: 44,
            playerDamage: 22,
            enemyDamage: 0,
            hazardRadius: 36,
            hazardLife: 2.4,
            hazardTickDamage: 8,
            owner: e,
            droppedOnDeath: false,
            mortarKind: 'censer_ember'
          });
        }
        for (const side of [-1, 1]) {
          const eang = e.strikeAngle + side * 0.28;
          const isSplit = Boolean(e.isElite && side === 1);
          nctx.state.projectiles.push({
            kind: 'orb',
            subKind: 'ember_cluster',
            shape: 'orb',
            effect: 'poison',
            moveType: isSplit ? 'splitting' : 'straight',
            parryable: false,
            tier: 'heavy',
            friendly: false,
            owner: e,
            x: ox + Math.cos(eang) * 20,
            y: oy + Math.sin(eang) * 20,
            vx: Math.cos(eang) * 210,
            vy: Math.sin(eang) * 210,
            angle: eang,
            radius: 8,
            damage: 18,
            life: 1.55,
            maxLife: 1.55,
            splitCount: isSplit ? 3 : 0,
            splitTime: 0.72,
            splitChildDamage: 14,
            splitChildSpeed: 230,
            splitChildEffect: 'poison',
            splitChildShape: 'orb'
          });
        }

        nctx.addShake(3.2);
        director.releaseAttackToken(e);
        e.aiState = 'recover';
        e.aiTimer = 0.45;
        e.attackCooldown = e.isElite ? rand(1.25, 1.8) : rand(1.40, 2.0);
      }
    }
  },
  drawTelegraph(_nctx, e, g) {
    if (e.aiState !== 'windup') return;
    const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(e);
    const previewOuterR = 195;
    const curFillR = Math.round(lerp(CENSER_WAVE_START_R + 10, previewOuterR, prog));

    for (let k = 0; k < 4; k++) {
      const ang = e.strikeAngle + k * (Math.PI * 0.5);
      const a0 = ang - CENSER_WAVE_HALF_ANGLE;
      const a1 = ang + CENSER_WAVE_HALF_ANGLE;

      g.save();
      g.translate(Math.round(ox), Math.round(oy));

      g.fillStyle = isLocked ? 'rgba(255, 152, 54, 0.25)' : 'rgba(255, 152, 54, 0.14)';
      g.beginPath();
      g.arc(0, 0, curFillR, a0, a1, false);
      g.arc(0, 0, CENSER_WAVE_START_R, a1, a0, true);
      g.closePath();
      g.fill();

      g.strokeStyle = isLocked ? '#ffe28a' : '#ff9836';
      g.lineWidth = isLocked ? 3 : 2;
      if (!isLocked) g.setLineDash([7, 5]);
      g.beginPath();
      g.arc(0, 0, previewOuterR, a0, a1, false);
      g.arc(0, 0, CENSER_WAVE_START_R, a1, a0, true);
      g.closePath();
      g.stroke();

      g.setLineDash([5, 6]);
      g.strokeStyle = 'rgba(255, 180, 92, 0.48)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(Math.cos(a0) * previewOuterR, Math.sin(a0) * previewOuterR);
      g.lineTo(Math.cos(a0) * 265, Math.sin(a0) * 265);
      g.moveTo(Math.cos(a1) * previewOuterR, Math.sin(a1) * previewOuterR);
      g.lineTo(Math.cos(a1) * 265, Math.sin(a1) * 265);
      g.stroke();

      // Elite spiral-rotation cue arrow on each quadrant wave telegraph
      if (e.isElite) {
        const dir = e.strafeSeed || 1;
        const arcStart = ang;
        const arcEnd = ang + dir * 0.28;
        g.setLineDash([]);
        g.strokeStyle = '#ffe28a';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(0, 0, previewOuterR + 12, arcStart, arcEnd, dir < 0);
        g.stroke();
      }

      g.restore();
    }
  }
};

// ============================================================================
// 11C. SHARED BOSS & WARDEN MULTI-PLAYER HELPERS & TIER-3 LETHAL SKULL BADGE
// ============================================================================
export function drawLethalSkullBadge(g, time, cx, cy, label = '100 · DODGE') {
  if (!g) return;
  const ix = Math.round(cx);
  const iy = Math.round(cy);
  const pulse = Math.floor((time || 0) * 16) % 2 === 0;
  const text = String(label || '100 · DODGE');
  const plateW = Math.max(82, text.length * 6 + 24);
  const halfW = Math.round(plateW * 0.5);

  g.save();
  g.fillStyle = 'rgba(8, 4, 14, 0.90)';
  g.fillRect(ix - halfW, iy - 10, plateW, 18);
  g.strokeStyle = pulse ? '#ffffff' : '#d966ff';
  g.lineWidth = 2;
  g.strokeRect(ix - halfW, iy - 10, plateW, 18);

  const sx = ix - halfW + 7;
  const sy = iy - 5;
  g.fillStyle = pulse ? '#ffffff' : '#f0b8ff';
  g.fillRect(sx + 1, sy, 6, 5);
  g.fillRect(sx, sy + 1, 8, 4);
  g.fillRect(sx + 2, sy + 5, 4, 3);
  g.fillStyle = '#12061c';
  g.fillRect(sx + 1, sy + 2, 2, 2);
  g.fillRect(sx + 5, sy + 2, 2, 2);

  if (typeof g.fillText === 'function') {
    g.font = '10px "SanctumPixel", monospace';
    g.textAlign = 'left';
    g.fillStyle = pulse ? '#ffffff' : '#f0b8ff';
    g.fillText(text, sx + 12, iy + 3);
  }
  g.restore();
}

function selectBossTarget(nctx, director, b) {
  if (b.currentTarget && (b.currentTarget.downed || b.currentTarget.hp <= 0)) {
    b.currentTarget = null;
    b.targetPlayerId = null;
  }
  if (b.telegraphLocked) {
    return b.currentTarget || director.selectTarget(nctx, b);
  }
  return director.selectTarget(nctx, b);
}

/* ============================================================================
 * ROTMG-STYLE BOSS PHASE DIRECTOR, INVULNERABLE WARD TRANSITIONS, MINION
 * SUMMONING & LEARNABLE ROTATING PATTERN SCHEDULES (3–4 PHASES PER BOSS)
 * ============================================================================ */
const BOSS_PATTERNS = Object.freeze({
  boss_warden: Object.freeze({
    1: ['slam', 'charge', 'curtain'],
    2: ['wall', 'charge', 'curtain', 'slam', 'cataclysm'],
    3: ['wall', 'curtain', 'charge', 'slam', 'cataclysm']
  }),
  boss_archon: Object.freeze({
    1: ['spiral', 'fan', 'rain'],
    2: ['wall', 'fan', 'spiral', 'rain', 'judgment'],
    3: ['wall', 'spiral', 'fan', 'rain', 'judgment']
  }),
  boss_twinblade: Object.freeze({
    1: ['flurry', 'lattice', 'xdash'],
    2: ['wall', 'flurry', 'lattice', 'xdash', 'guillotine'],
    3: ['wall', 'lattice', 'flurry', 'xdash', 'guillotine']
  }),
  boss_reaper: Object.freeze({
    1: ['leap', 'smash', 'celestial'],
    2: ['wall', 'smash', 'leap', 'celestial', 'execute'],
    3: ['wall', 'celestial', 'leap', 'smash', 'execute']
  }),
  midboss_gatekeeper: Object.freeze({
    1: ['charge', 'combo', 'quake'],
    2: ['quake', 'charge', 'combo']
  }),
  midboss_prior: Object.freeze({
    1: ['rosary', 'mortars', 'benediction'],
    2: ['mortars', 'rosary', 'benediction']
  }),
  midboss_sentinels: Object.freeze({
    1: ['pike', 'scissor', 'donut'],
    2: ['scissor', 'pike', 'donut']
  }),
  midboss_inquisitor: Object.freeze({
    1: ['arbalest', 'stakes', 'sweep'],
    2: ['stakes', 'arbalest', 'sweep']
  }),
  midboss_crimson_hand: Object.freeze({
    1: ['trident', 'cleave', 'lash'],
    2: ['lash', 'trident', 'cleave']
  })
});

const BOSS_PUNISH_MOVES = new Set([
  'slam',
  'charge',
  'wall',
  'flurry',
  'lattice',
  'smash',
  'twin_lunge',
  'gravity_collapse',
  'cataclysm',
  'judgment',
  'guillotine',
  'execute',
  'leap',
  'eclipse_supernova',
  'lunar_guillotine',
  'quake',
  'benediction',
  'donut',
  'sweep',
  'lash'
]);

export const BOSS_MINION_WAVES = Object.freeze({
  boss_warden: Object.freeze({
    2: Object.freeze([
      { type: 'ghoul', count: 2 },
      { type: 'shieldbearer', count: 1 }
    ]),
    3: Object.freeze([
      { type: 'knight', count: 2 },
      { type: 'acolyte', count: 1 }
    ]),
    reinforce: Object.freeze([{ type: 'ghoul', count: 2 }])
  }),
  boss_archon: Object.freeze({
    2: Object.freeze([
      { type: 'acolyte', count: 2 },
      { type: 'crossbow', count: 1 }
    ]),
    3: Object.freeze([
      { type: 'wraith', count: 2 },
      { type: 'acolyte', count: 2 }
    ]),
    reinforce: Object.freeze([
      { type: 'acolyte', count: 1 },
      { type: 'ghoul', count: 1 }
    ])
  }),
  boss_twinblade: Object.freeze({
    2: Object.freeze([
      { type: 'wraith', count: 2 },
      { type: 'flagellant', count: 1 }
    ]),
    3: Object.freeze([
      { type: 'flagellant', count: 2 },
      { type: 'chanter', count: 1 }
    ]),
    reinforce: Object.freeze([
      { type: 'wraith', count: 1 },
      { type: 'flagellant', count: 1 }
    ])
  }),
  boss_reaper: Object.freeze({
    2: Object.freeze([
      { type: 'lancer', count: 2 },
      { type: 'censer', count: 1 }
    ]),
    3: Object.freeze([
      { type: 'executioner', count: 1 },
      { type: 'bomber', count: 2 }
    ]),
    reinforce: Object.freeze([
      { type: 'lancer', count: 1 },
      { type: 'bomber', count: 1 }
    ])
  }),
  boss_sovereign: Object.freeze({
    2: Object.freeze([
      { type: 'wraith', count: 2 },
      { type: 'chanter', count: 1 }
    ]),
    3: Object.freeze([
      { type: 'lancer', count: 2 },
      { type: 'censer', count: 1 }
    ]),
    4: Object.freeze([
      { type: 'executioner', count: 1 },
      { type: 'crossbow', count: 2 },
      { type: 'chanter', count: 1 }
    ]),
    reinforce: Object.freeze([
      { type: 'wraith', count: 1 },
      { type: 'crossbow', count: 1 }
    ])
  })
});

function countActiveBossMinions(nctx, bossId = null) {
  let count = 0;
  for (const e of nctx.state.enemies) {
    if (!e || e.dead || e.hp <= 0 || !e.isBossMinion) continue;
    if (!bossId || e.summonerBossId === bossId) count++;
  }
  if (Array.isArray(nctx.state.spawnRifts)) {
    for (const r of nctx.state.spawnRifts) {
      if (!r || !r.spawnSpec || !r.spawnSpec.isBossMinion) continue;
      if (!bossId || r.spawnSpec.summonerBossId === bossId) count++;
    }
  }
  return count;
}

function computeBossMinionSpawnPoint(nctx, b, slotIdx, totalSlots) {
  const arena = nctx.arena || DEFAULT_ARENA;
  const pad = (arena.wallPad ?? 56) + 46;
  const living = getLivingPlayers(nctx);
  const seedOff = ((b._patternSeed || 1) % 360) * (Math.PI / 180);
  const waveSeq = b.minionWaveSeq || 0;
  const baseAng = seedOff + waveSeq * 1.15 + (slotIdx * TAU) / Math.max(1, totalSlots);

  for (let ringTry = 0; ringTry < 4; ringTry++) {
    const dist = 165 + ringTry * 48;
    const ang = baseAng + ringTry * 0.42;
    const rawX = clamp(b.x + Math.cos(ang) * dist, pad, arena.w - pad);
    const rawY = clamp(b.y + Math.sin(ang) * dist, pad, arena.h - pad);
    const clamped = clampPointOutsideArenaObstacles(rawX, rawY, 18, arena);

    let tooClose = false;
    for (const p of living) {
      if (Math.hypot(clamped.x - p.x, clamped.y - p.y) < 125) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose || ringTry === 3) {
      return clamped;
    }
  }
  return clampPointOutsideArenaObstacles(arena.w * 0.5, pad + 30, 18, arena);
}

export function summonBossMinionWave(nctx, b, waveKey) {
  const table = BOSS_MINION_WAVES[b.type];
  if (!table) return 0;
  const entries = table[waveKey];
  if (!Array.isArray(entries) || entries.length === 0) return 0;

  const partySize = clamp(
    Math.round(Number(b.partySizeAtSpawn ?? nctx.state.partySize) || getActivePartyPlayers(nctx).length || 1),
    1,
    4
  );
  const maxActive = 5 + (partySize - 1) * 2;
  let curActive = countActiveBossMinions(nctx, b.id);
  if (curActive >= maxActive) return 0;

  const specs = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const extraCoop = i === 0 && partySize >= 2 ? (partySize >= 4 ? 2 : 1) : 0;
    const want = entry.count + extraCoop;
    for (let c = 0; c < want; c++) {
      if (curActive + specs.length >= maxActive) break;
      specs.push(entry.type);
    }
  }
  if (specs.length === 0) return 0;

  b.minionWaveSeq = (b.minionWaveSeq || 0) + 1;
  if (!Array.isArray(nctx.state.spawnRifts)) nctx.state.spawnRifts = [];

  for (let sIdx = 0; sIdx < specs.length; sIdx++) {
    const pos = computeBossMinionSpawnPoint(nctx, b, sIdx, specs.length);
    nctx.state.spawnRifts.push({
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      timer: 0.55,
      maxTimer: 0.55,
      spawnSpec: {
        type: specs[sIdx],
        elite: false,
        hpMult: 1 + (partySize - 1) * 0.15,
        partySize,
        ignoreWaveScale: true,
        partyHpApplied: true,
        isBossMinion: true,
        summonerBossId: b.id
      }
    });
    nctx.spawnPixels(pos.x, pos.y, 6, '#e02443', 120);
  }
  nctx.sfx?.spawnRift?.(false);
  return specs.length;
}

function spawnPhaseTransitionHazards(nctx, b, phaseNum) {
  const arena = nctx.arena || DEFAULT_ARENA;
  const cx = arena.w * 0.5;
  const cy = arena.h * 0.5;
  const count = b.isMajorBoss ? (phaseNum >= 3 ? 3 : 2) : 2;
  const nowTime = nctx.state.time || 0;
  const baseAng = Math.atan2(b.y - cy, b.x - cx) + Math.PI * 0.25;
  for (let k = 0; k < count; k++) {
    const ang = baseAng + (k * TAU) / count;
    const dist = b.isMajorBoss ? 245 : 200;
    const hx = clamp(cx + Math.cos(ang) * dist, 150, arena.w - 150);
    const hy = clamp(cy + Math.sin(ang) * dist, 140, arena.h - 140);
    nctx.state.enemyArenaEffects.push({
      kind: 'chain_scorch_ring',
      ox: hx,
      oy: hy,
      innerR: 26,
      outerR: 62,
      damage: b.isMajorBoss ? 14 : 12,
      life: b.isMajorBoss ? 13.0 : 10.0,
      maxLife: b.isMajorBoss ? 13.0 : 10.0,
      tickTimer: 0.75,
      bornTime: nowTime,
      owner: b
    });
  }
}

function enterBossPhaseTransition(nctx, b, nextPhase) {
  if (!b || b.dead || isBossInvulnerable(b)) return false;
  const director = getSquadDirector(nctx);

  // Cleanly interrupt any active windup, leap, charge, or stagger immediately so phases can NEVER be skipped!
  if ((b.z || 0) > 0) {
    b.z = 0;
    resolveArenaBoundsAndPillars(b, nctx.arena);
  }
  b._deferredPhaseBurstOpts = null;
  b.unblockableMove = false;
  b.parryable = false;
  b.isBullCharging = false;
  b.telegraphLocked = false;
  b.chainsLeft = 0;
  b.smashChainsLeft = 0;
  b.vx = 0;
  b.vy = 0;
  b.steerVx = 0;
  b.steerVy = 0;
  b.punishTimer = 0;
  b.staggerTimer = 0;
  b.pendingAttack = '';
  b.aiState = 'stalk';
  b.aiTimer = 0;
  b.patternStep = 0;
  director.releaseAttackToken(b);

  const dur = b.isMajorBoss ? BOSS_INVULN_DURATION : WARDEN_INVULN_DURATION;
  b.pendingPhase = nextPhase;
  b.invulnerable = true;
  b.invulnTimer = dur;
  b.invulnMaxTimer = dur;
  b.phaseRoarTimer = dur;
  b.enraged = true;
  b.staggerImmuneTimer = Math.max(b.staggerImmuneTimer || 0, dur + 1.2);
  b.hurtFlash = Math.max(b.hurtFlash || 0, 0.20);
  b.minionSummonCooldown = 16.0;

  // Knock back point-blank attackers when the ward barrier slams up
  for (const p of getLivingPlayers(nctx)) {
    const pd = Math.hypot(p.x - b.x, p.y - b.y);
    if (pd < 165 && pd > 1) {
      const pa = Math.atan2(p.y - b.y, p.x - b.x);
      if (typeof p.vx === 'number') p.vx += Math.cos(pa) * 320;
      if (typeof p.vy === 'number') p.vy += Math.sin(pa) * 320;
    }
  }

  const col = nextPhase >= 4 ? '#f4cc7a' : nextPhase === 3 ? '#c79bff' : '#e02443';
  nctx.sfx?.bossPhaseChange?.();
  nctx.sfx?.bloodSweep?.();
  nctx.addShake(nextPhase >= 3 ? 6.2 : 5.5);
  nctx.spawnPixels(b.x, b.y - 16, 20, col, 225);
  nctx.spawnPixels(b.x, b.y - 16, 10, '#d0c8cc', 180);
  nctx.state.shockwaves.push({
    x: b.x,
    y: b.y,
    r: 24,
    curR: 24,
    maxR: nextPhase >= 3 ? 250 : 215,
    color: col,
    width: 3,
    life: 0.46,
    maxLife: 0.46,
    friendly: true
  });

  spawnPhaseTransitionHazards(nctx, b, nextPhase);

  if (b.isMajorBoss) {
    summonBossMinionWave(nctx, b, nextPhase);
  }
  return true;
}

function completeBossPhaseTransition(nctx, b) {
  if (!b || b.dead) return;
  const nextPhase = Math.max((b.phase || 1) + 1, b.pendingPhase || (b.phase || 1) + 1);
  b.phase = Math.min(b.maxPhases || 3, nextPhase);
  b.pendingPhase = 0;
  b.invulnerable = false;
  b.invulnTimer = 0;
  b.phaseRoarTimer = 0;
  b.enraged = true;
  b.patternStep = 0;
  b.attackCooldown = 0.32;

  if (b.isMajorBoss) {
    const speedStep = b.type === 'boss_sovereign' ? 0.08 : 0.10;
    b.phaseSpeedMult = Math.max(b.phaseSpeedMult || 1, 1 + (b.phase - 1) * speedStep);
    if (b.enrageSpeed) {
      b.enrageSpeed = Math.round((ARCHETYPE_DEFS[b.type]?.speed || b.baseSpeed) * b.phaseSpeedMult);
    }
    // Ward-shatter RotMG radial ring burst announcing the new phase!
    const ringCount = b.phase >= 4 ? 16 : b.phase === 3 ? 14 : 12;
    const baseAng = ((b._patternSeed || 0) % 100) * 0.0628 + b.phase * 0.4;
    emitBulletRing(nctx.state.projectiles, b, b.x, b.y, {
      count: ringCount,
      baseAngle: baseAng,
      speed: 225 + b.phase * 14,
      heavySpeed: 205 + b.phase * 12,
      damage: 24,
      heavyDamage: 38,
      heavyEvery: 2,
      heavyParity: b.phase % 2
    });
  } else {
    b.phaseSpeedMult = Math.max(b.phaseSpeedMult || 1, 1.10);
  }

  b.speed = computeEffectiveEnemySpeed(b, Boolean(b.chanterTethered));
  nctx.sfx?.shieldBreak?.();
  nctx.spawnPixels(b.x, b.y - 14, 16, '#f8f4f4', 210);
  if (b.type === 'boss_sovereign') {
    updateSovereignOrbitingMoons(b, 0);
  }
}

export function checkAndTriggerBossPhaseTransition(ctx, enemy) {
  if (!enemy || enemy.dead || !enemy.isBoss || !(enemy.maxHp > 0)) return false;
  if (isBossInvulnerable(enemy)) return false;
  const nctx = normalizeCtx(ctx);
  if (!Array.isArray(enemy.phaseThresholdHps) || enemy.phaseThresholdHps.length === 0) {
    enemy.phaseThresholdHps = computeBossThresholdHps(enemy.maxHp, enemy.type);
    enemy.maxPhases = enemy.phaseThresholdHps.length + 1;
  }
  const floorHp = getCurrentBossPhaseFloorHp(enemy);
  if (floorHp > 0 && enemy.hp <= floorHp && (enemy.phase || 1) < (enemy.maxPhases || 1)) {
    enemy.hp = floorHp;
    return enterBossPhaseTransition(nctx, enemy, (enemy.phase || 1) + 1);
  }
  return false;
}

function computeBossWallGapSlot(b, slots, subWave = 0) {
  const margin = 2;
  const usable = Math.max(1, slots - margin * 2);
  const h = Math.abs(
    Math.imul((b._patternSeed || 17) ^ ((b.moveCounter || 1) * 131 + subWave * 977 + (b.phase || 1) * 37), 0x45d9f3b)
  );
  return margin + (h % usable);
}

function tickBossStalkAimedBurst(nctx, director, b, target, dt, baseCooldown = 2.4) {
  if (!target || (b.phase || 1) < 2) return;
  b._stalkBurstTimer = (b._stalkBurstTimer ?? baseCooldown * 0.7) - dt;
  if ((b._stalkBurstShotsLeft || 0) > 0) {
    b._stalkBurstStepTimer = (b._stalkBurstStepTimer || 0) - dt;
    if (b._stalkBurstStepTimer <= 0) {
      b._stalkBurstStepTimer = 0.11;
      b._stalkBurstShotsLeft--;
      const pred = director.predictTargetPos(target, 0.18, nctx.arena, 38);
      const aimAng = Math.atan2(pred.y - b.y, pred.x - b.x);
      const isLastHeavy = b._stalkBurstShotsLeft === 0 && (b.phase || 1) >= 3;
      emitAimedBurstPellet(nctx.state.projectiles, b, b.x, b.y, aimAng, {
        speed: isLastHeavy ? 330 : 355,
        damage: isLastHeavy ? 36 : 22,
        effect: isLastHeavy ? (b.type === 'boss_sovereign' ? 'slow' : 'damage') : 'parryable',
        moveType: 'accelerating'
      });
      nctx.sfx?.slash?.(1, 1.15);
    }
    return;
  }
  if (b._stalkBurstTimer <= 0) {
    b._stalkBurstTimer = (b.phase || 1) >= 3 ? baseCooldown * 0.78 : baseCooldown;
    b._stalkBurstShotsLeft = (b.phase || 1) >= 3 ? 4 : 3;
    b._stalkBurstStepTimer = 0.02;
  }
}

function spawnCoopShockwave(
  nctx,
  owner,
  x,
  y,
  startR,
  maxR,
  damage,
  color = '#ff9836',
  life = 0.50
) {
  nctx.state.shockwaves.push({
    x,
    y,
    r: startR,
    curR: startR,
    prevR: startR,
    maxR,
    color,
    width: 3,
    life,
    maxLife: life,
    friendly: false,
    hitPlayer: true,
    _enemiesCoopHit: true,
    hitTargets: new Set(),
    damage,
    owner
  });
}

const BOSS_ONESHOT_MOVES = new Set([
  'cataclysm',
  'judgment',
  'guillotine',
  'execute',
  'lunar_guillotine',
  'eclipse_supernova'
]);

function isAnotherBossInOneShot(nctx, selfBoss) {
  const enemies = nctx?.state?.enemies;
  if (!Array.isArray(enemies)) return false;
  for (let i = 0; i < enemies.length; i++) {
    const other = enemies[i];
    if (!other || other === selfBoss || other.dead || other.hp <= 0 || !other.isBoss) continue;
    if (
      other.unblockableMove ||
      (other.oneShotFlashTimer || 0) > 0 ||
      (other.pendingAttack && BOSS_ONESHOT_MOVES.has(other.pendingAttack))
    ) {
      return true;
    }
  }
  return false;
}

function pickBossMove(b, normalMoves, oneShotMove = null, forceMove = null, nctx = null) {
  b.moveCounter = (b.moveCounter || 0) + 1;
  const phase = b.phase || (b.enraged ? 2 : 1);
  const patternMap = BOSS_PATTERNS[b.type];
  const allowedSet = new Set(normalMoves);
  if (oneShotMove) allowedSet.add(oneShotMove);

  // Follow fixed learnable rotating pattern schedule when defined for this boss/warden
  if (patternMap) {
    const seq = patternMap[phase] || patternMap[2] || patternMap[1];
    if (Array.isArray(seq) && seq.length > 0) {
      if (forceMove && b.moveCounter === 1 && allowedSet.has(forceMove)) {
        b.lastMove = forceMove;
        return forceMove;
      }
      for (let attempt = 0; attempt < seq.length; attempt++) {
        const idx = ((b.patternStep || 0) + attempt) % seq.length;
        const candidate = seq[idx];
        if (!allowedSet.has(candidate)) continue;
        if (BOSS_ONESHOT_MOVES.has(candidate) && nctx && isAnotherBossInOneShot(nctx, b)) {
          continue;
        }
        b.patternStep = (idx + 1) % seq.length;
        b.lastMove = candidate;
        return candidate;
      }
    }
  }

  // Fallback (e.g., boss_sovereign dynamic pools): deterministic fixed rotation instead of random
  if (oneShotMove) {
    const cadence = phase >= 2 ? 3 : 4;
    const dueNow = Boolean(b._oneShotDeferred || b.moveCounter % cadence === 0);
    if (dueNow && b.lastMove !== oneShotMove) {
      if (nctx && isAnotherBossInOneShot(nctx, b)) {
        b._oneShotDeferred = true;
      } else {
        b._oneShotDeferred = false;
        b.lastMove = oneShotMove;
        return oneShotMove;
      }
    }
  }
  if (forceMove && b.lastMove !== forceMove) {
    b.lastMove = forceMove;
    return forceMove;
  }
  const idx = (b.patternStep || 0) % normalMoves.length;
  b.patternStep = (idx + 1) % normalMoves.length;
  const pick = normalMoves[idx];
  b.lastMove = pick;
  return pick;
}

function computeDistributedMortarTargets(
  nctx,
  director,
  b,
  count,
  leadSec = 0.36,
  ringOffset = 92
) {
  const living = getLivingPlayers(nctx);
  const results = [];
  if (living.length === 0) {
    for (let k = 0; k < count; k++) {
      const ang = (k * TAU) / Math.max(1, count);
      results.push(
        clampMortarTargetPoint(
          b.x + Math.cos(ang) * 110,
          b.y + Math.sin(ang) * 110,
          nctx.arena,
          54
        )
      );
    }
    return results;
  }

  const perPlayerSlot = new Map();
  const baseIdx = b.moveCounter || 0;

  for (let k = 0; k < count; k++) {
    const pl = living[(k + baseIdx) % living.length];
    const occ = perPlayerSlot.get(pl) || 0;
    perPlayerSlot.set(pl, occ + 1);
    const pred = director.predictTargetPos(pl, leadSec, nctx.arena, 54);
    const ang = (k * TAU) / Math.max(1, count) + 0.38 + occ * 1.15;
    const offDist = occ === 0 ? 18 : ringOffset;
    results.push(
      clampMortarTargetPoint(
        pred.x + Math.cos(ang) * offDist,
        pred.y + Math.sin(ang) * offDist,
        nctx.arena,
        54
      )
    );
  }
  return results;
}

function drawLockedMortarReticles(g, ox, oy, mortarTargets, radius, prog, isLocked) {
  const list = Array.isArray(mortarTargets) ? mortarTargets : [];
  for (const pt of list) {
    g.save();
    g.strokeStyle = isLocked ? 'rgba(255, 226, 138, 0.44)' : 'rgba(255, 152, 54, 0.28)';
    g.lineWidth = 1.5;
    g.setLineDash([5, 5]);
    g.beginPath();
    g.moveTo(Math.round(ox), Math.round(oy - 14));
    g.lineTo(Math.round(pt.x), Math.round(pt.y));
    g.stroke();
    g.restore();

    drawAmberCircleTelegraph(g, pt.x, pt.y, radius, prog, isLocked, 0);

    const tx = Math.round(pt.x);
    const ty = Math.round(pt.y);
    g.save();
    g.fillStyle = isLocked ? '#ffe28a' : '#ff9836';
    g.fillRect(tx - 9, ty - 1, 6, 2);
    g.fillRect(tx + 3, ty - 1, 6, 2);
    g.fillRect(tx - 1, ty - 9, 2, 6);
    g.fillRect(tx - 1, ty + 3, 2, 6);
    g.restore();
  }
}

function warpBossToSpot(nctx, b, rawDestX, rawDestY, trailColorA = '#ff4f6d', trailColorB = '#f4cc7a') {
  const oldX = b.x;
  const oldY = b.y;
  const clamped = clampPointOutsideArenaObstacles(
    rawDestX,
    rawDestY,
    b.radius || 26,
    nctx.arena
  );
  b.x = clamped.x;
  b.y = clamped.y;
  b.lockX = b.x;
  b.lockY = b.y;
  nctx.state.blinkTrails.push({
    x0: oldX,
    y0: oldY - 18,
    x1: b.x,
    y1: b.y - 18,
    life: 0.32,
    maxLife: 0.32
  });
  nctx.spawnPixels(oldX, oldY - 16, 8, trailColorA, 140);
  nctx.spawnPixels(b.x, b.y - 16, 8, trailColorB, 140);
  nctx.sfx?.blink?.();
}

function drawBulletWallTelegraph(g, ox, oy, angle, slots, spacing, prog, isLocked) {
  const nx = -Math.sin(angle);
  const ny = Math.cos(angle);
  const halfSpan = ((slots - 1) * spacing) * 0.5;
  const x0 = Math.round(ox - nx * halfSpan);
  const y0 = Math.round(oy - ny * halfSpan);
  const x1 = Math.round(ox + nx * halfSpan);
  const y1 = Math.round(oy + ny * halfSpan);
  g.save();
  g.strokeStyle = '#09070b';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
  if (!isLocked) g.setLineDash([6, 4]);
  g.strokeStyle = isLocked ? '#ffe28a' : '#ff9836';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
  // Short pixel march arrows showing wall travel direction
  g.setLineDash([]);
  const arrowLen = Math.round(28 + 26 * prog);
  for (const frac of [-0.65, 0, 0.65]) {
    const ax = Math.round(ox + nx * halfSpan * frac);
    const ay = Math.round(oy + ny * halfSpan * frac);
    const bx = Math.round(ax + Math.cos(angle) * arrowLen);
    const by = Math.round(ay + Math.sin(angle) * arrowLen);
    g.strokeStyle = isLocked ? '#ffe28a' : 'rgba(255, 152, 54, 0.72)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(ax, ay);
    g.lineTo(bx, by);
    g.stroke();
    g.fillStyle = '#09070b';
    g.fillRect(bx - 3, by - 3, 6, 6);
    g.fillStyle = isLocked ? '#fff4d6' : '#ff9836';
    g.fillRect(bx - 2, by - 2, 4, 4);
  }
  g.restore();
}

// ============================================================================
// 11D. 5 MAJOR ACT BOSSES — ROTMG MULTI-PHASE BULLET-HELL & SIGNATURE KITS
// ============================================================================

// 1. THE IRON WARDEN (boss_warden, Wave 10, 3 Phases: 100% -> 66% -> 33% -> 0%)
//    - Signature rotating behaviors: Colossus Slam + Ring/Shotgun, Bull-Charge Chain + Buckshot,
//      Bastion Shield-Wall Spiral + Slow Big Dread-Orbs, Advancing Bastion Wall-with-Gaps (P2+), Earthshatter Cross (P2+)
const bossWardenHandler = {
  init(_nctx, b) {
    b.bullCharger = true;
    b.enrageSpeed = 172;
  },
  update(nctx, b, dt, director) {
    if (handleCommonStaggerAndRecover(director, b, dt, 'stalk')) return;

    const phase = b.phase || 1;
    const target = selectBossTarget(nctx, director, b);

    if (b.aiState === 'stalk') {
      b.unblockableMove = false;
      if (!target) return;
      const dx = target.x - b.x;
      const dy = target.y - b.y;
      const dist = Math.hypot(dx, dy);
      const toTarget = Math.atan2(dy, dx);
      b.facing = dx >= 0 ? 1 : -1;

      tickBossStalkAimedBurst(nctx, director, b, target, dt, 2.5);

      if (b.attackCooldown <= 0) {
        const normalPool = phase >= 2 ? ['wall', 'charge', 'curtain', 'slam'] : ['slam', 'charge', 'curtain'];
        const oneShot = phase >= 2 ? 'cataclysm' : null;
        if (!b.pendingAttack) {
          b.pendingAttack = pickBossMove(
            b,
            normalPool,
            oneShot,
            dist > 280 ? 'charge' : null,
            nctx
          );
        }
        let pick = b.pendingAttack;
        if (BOSS_ONESHOT_MOVES.has(pick) && isAnotherBossInOneShot(nctx, b)) {
          b._oneShotDeferred = true;
          pick = pickBossMove(b, normalPool, null, null, nctx);
          b.pendingAttack = pick;
        }
        const commitDist = pick === 'slam' ? 135 : pick === 'charge' ? 210 : Infinity;
        if (dist > commitDist) {
          stepDirectApproach(nctx, b, target, commitDist, b.speed * 1.25, dt);
          return;
        }

        b.pendingAttack = '';
        director.requestAttackToken(nctx, b, 1.5, true);

        if (pick === 'cataclysm') {
          nctx.sfx?.oneShotSiren?.();
          b.unblockableMove = true;
          b.aiState = 'cataclysm_windup';
          b.strikeAngle = toTarget;
          b.anchorX = b.x;
          b.anchorY = b.y;
          beginWindup(b, 0.86, 0.42);
        } else if (pick === 'wall') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'wall_windup';
          b.strikeAngle = toTarget;
          b.chainsLeft = phase >= 3 ? 3 : 2;
          beginWindup(b, 0.56, 0.30);
        } else if (pick === 'charge') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'charge_windup';
          b.chainsLeft = phase >= 3 ? 3 : 2;
          b.strikeAngle = toTarget;
          b.chargeOriginX = b.x;
          b.chargeOriginY = b.y;
          beginWindup(b, phase >= 2 ? 0.64 : 0.72, 0.36);
        } else if (pick === 'curtain') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'curtain_act';
          b.aiTimer = phase >= 3 ? 1.80 : phase === 2 ? 1.60 : 1.40;
          b.curtainTick = 0.06;
          b.boltTick = 0;
          b.curtainAngle = toTarget;
        } else {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'slam_windup';
          b.strikeAngle = toTarget;
          beginWindup(b, phase >= 2 ? 0.64 : 0.72, 0.36);
        }
      } else {
        stepTowardPoint(b, target.x, target.y, b.speed, dt, nctx.arena);
      }
    } else if (b.aiState === 'wall_windup') {
      b.vx *= 0.55;
      b.vy *= 0.55;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const desired = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 3.2 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      if (lockState.finished) {
        b.aiState = 'wall_act';
        b.aiTimer = phase >= 3 ? 1.10 : 0.76;
        b.boltTick = 0;
        b.curtainTick = 0;
      }
    } else if (b.aiState === 'wall_act') {
      b.aiTimer -= dt;
      b.curtainTick -= dt;
      if (b.curtainTick <= 0 && b.chainsLeft > 0) {
        b.curtainTick = 0.42;
        const waveIdx = (b.boltTick = (b.boltTick || 0) + 1);
        b.chainsLeft--;
        const slots = 11;
        const gapSlot = computeBossWallGapSlot(b, slots, waveIdx);
        emitBulletWallWithGaps(
          nctx.state.projectiles,
          b,
          b.lockX ?? b.x,
          b.lockY ?? b.y,
          b.strikeAngle,
          nctx.arena,
          {
            slots,
            spacing: 48,
            gapSlot,
            gapWidthSlots: 2,
            speed: phase >= 3 ? 230 : 210,
            damage: 26
          }
        );
        nctx.sfx?.bossSlam?.();
        nctx.addShake(3.5);
      }
      if (b.aiTimer <= 0 && b.chainsLeft <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.66;
        b.attackCooldown = phase >= 3 ? 0.50 : 0.68;
      }
    } else if (b.aiState === 'charge_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.14, nctx.arena, 38);
        const desired = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 3.8 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
        b.chargeOriginX = b.x;
        b.chargeOriginY = b.y;
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'charge_act';
        b.aiTimer = 0.28;
        b.boltTick = 0.07;
        b.parryable = true;
        b.isBullCharging = true;
        b.vx = Math.cos(b.strikeAngle) * 760;
        b.vy = Math.sin(b.strikeAngle) * 760;
        nctx.sfx?.dash?.();
      }
    } else if (b.aiState === 'charge_act') {
      b.aiTimer -= dt;
      b.boltTick -= dt;
      b.isBullCharging = true;
      b.vx = Math.cos(b.strikeAngle) * 760;
      b.vy = Math.sin(b.strikeAngle) * 760;

      if (b.boltTick <= 0) {
        b.boltTick = 0.10;
        for (const side of [-1, 1]) {
          const bang = b.strikeAngle + side * (Math.PI * 0.5);
          emitAimedBurstPellet(nctx.state.projectiles, b, b.x, b.y, bang, {
            speed: 245,
            damage: 20,
            subKind: 'boss_ring_spark'
          });
        }
      }

      const traveled = Math.hypot(b.x - b.lockX, b.y - b.lockY);
      const currentReach = clamp(traveled + 30, 30, 248);
      if (
        tryHitPlayersInShape(nctx, b, 38, { canParry: true, canShield: true }, (p) =>
          isEntityInOrientedBox(p, b.lockX, b.lockY, b.strikeAngle, currentReach, 26, 10)
        )
      ) {
        b.isBullCharging = false;
        return;
      }

      if (b.aiTimer <= 0) {
        b.parryable = false;
        b.isBullCharging = false;
        b.vx *= 0.25;
        b.vy *= 0.25;
        const nextTgt = selectBossTarget(nctx, director, b);
        const shotAng = nextTgt ? Math.atan2(nextTgt.y - b.y, nextTgt.x - b.x) : b.strikeAngle;
        // RotMG Iron Buckshot Shotgun burst at charge stop!
        emitShotgunFan(nctx.state.projectiles, b, b.x, b.y, shotAng, {
          count: phase >= 3 ? 7 : 5,
          spreadAngle: phase >= 3 ? 1.05 : 0.85,
          speed: 305,
          damage: 20,
          heavyDamage: 30,
          doubleRow: phase >= 3
        });
        b.chainsLeft--;
        if (b.chainsLeft > 0) {
          if (nextTgt) {
            b.strikeAngle = shotAng;
            b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
          }
          b.aiState = 'charge_windup';
          b.chargeOriginX = b.x;
          b.chargeOriginY = b.y;
          beginWindup(b, 0.58, 0.34);
        } else {
          director.releaseAttackToken(b);
          b.aiState = 'recover';
          b.aiTimer = 0.70;
          b.attackCooldown = phase >= 3 ? 0.52 : 0.74;
        }
      }
    } else if (b.aiState === 'curtain_act') {
      b.aiTimer -= dt;
      b.curtainTick -= dt;
      if (target) b.facing = target.x >= b.x ? 1 : -1;

      if (b.curtainTick <= 0) {
        b.curtainTick = phase >= 3 ? 0.22 : phase === 2 ? 0.25 : 0.28;
        b.curtainAngle += 0.34;
        b.boltTick = (b.boltTick || 0) + 1;
        nctx.sfx?.slash?.(1, 0.85);
        const spokes = phase >= 3 ? 7 : 6;
        emitSpiralStep(nctx.state.projectiles, b, b.x, b.y, {
          arms: spokes,
          angle: b.curtainAngle,
          speed: 255,
          damage: b.boltTick % 2 === 0 ? 26 : 20,
          effect: b.boltTick % 2 === 0 ? 'damage' : 'parryable',
          curveRate: phase >= 2 ? 0.22 : 0.12,
          dualCounter: phase >= 3,
          counterSpeed: 220,
          counterDamage: 28,
          counterEffect: 'damage'
        });
        // Periodic Slow Big Iron Splitting Dread-Orb pushing players off stationary spots!
        if (b.boltTick === 1 || (phase >= 2 && b.boltTick === 4)) {
          const aimAng = target ? Math.atan2(target.y - b.y, target.x - b.x) : b.curtainAngle;
          emitSlowBigOrbs(nctx.state.projectiles, b, b.x, b.y, aimAng, {
            count: phase >= 3 ? 3 : phase === 2 ? 2 : 1,
            spreadAngle: 0.78,
            speed: 138,
            damage: 34,
            effect: 'damage',
            splitCount: phase >= 2 ? 4 : 0,
            splitTime: 1.45,
            splitChildDamage: 18,
            splitChildEffect: 'parryable'
          });
        }
      }

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.62;
        b.attackCooldown = phase >= 3 ? 0.52 : 0.74;
      }
    } else if (b.aiState === 'slam_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, () => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (curTarget) {
          b.strikeAngle = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
          b.facing = curTarget.x >= b.x ? 1 : -1;
        }
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'slam_strike';
        b.aiTimer = 0.16;
        b.parryable = true;
        nctx.sfx?.bossSlam?.();
        nctx.addShake(5);
        nctx.spawnPixels(b.lockX, b.lockY, 14, '#ff9836', 185);
        spawnCoopShockwave(
          nctx,
          b,
          b.lockX,
          b.lockY,
          30,
          phase >= 2 ? 235 : 195,
          32,
          '#ff9836',
          0.50
        );
        // RotMG Expanding Bullet Ring + Close Shotgun Fan on Colossus Slam!
        emitBulletRing(nctx.state.projectiles, b, b.lockX, b.lockY, {
          count: phase >= 3 ? 16 : phase === 2 ? 14 : 12,
          baseAngle: b.strikeAngle,
          speed: 235,
          heavySpeed: 210,
          damage: 20,
          heavyDamage: 30,
          heavyEvery: 2
        });
        if (phase >= 2) {
          emitShotgunFan(nctx.state.projectiles, b, b.lockX, b.lockY, b.strikeAngle, {
            count: phase >= 3 ? 7 : 5,
            spreadAngle: 0.92,
            speed: 315,
            damage: 20,
            heavyDamage: 32,
            heavyCrescent: true
          });
        }
      }
    } else if (b.aiState === 'slam_strike') {
      b.aiTimer -= dt;
      if (
        tryHitPlayersInShape(
          nctx,
          b,
          38,
          { canParry: true, canShield: true, srcX: b.lockX, srcY: b.lockY },
          (p) => isEntityInCircle(p, b.lockX, b.lockY, 92)
        )
      ) {
        return;
      }
      if (b.aiTimer <= 0) {
        b.parryable = false;
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.68;
        b.attackCooldown = phase >= 3 ? 0.54 : 0.76;
      }
    } else if (b.aiState === 'cataclysm_windup') {
      b.vx = 0;
      b.vy = 0;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (curTarget) {
          const desired = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
          b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 2.2 * stepDt);
          b.facing = curTarget.x >= b.x ? 1 : -1;
        }
        b.anchorX = b.x;
        b.anchorY = b.y;
      });

      if (lockState.finished) {
        b.unblockableMove = false;
        b.oneShotFlashTimer = 0.26;
        nctx.sfx?.bossSlam?.();
        nctx.sfx?.explode?.();
        nctx.addShake(6);

        for (let arm = 0; arm < 4; arm++) {
          const armAng = b.strikeAngle + (arm * TAU) / 4;
          for (let d = 48; d <= 520; d += 64) {
            nctx.spawnPixels(
              b.anchorX + Math.cos(armAng) * d,
              b.anchorY + Math.sin(armAng) * d,
              3,
              '#e59eff',
              160
            );
          }
        }

        // 4 Diagonal Unparryable White/Gold Dread-Orbs splitting the safe quadrants!
        emitSlowBigOrbs(
          nctx.state.projectiles,
          b,
          b.anchorX,
          b.anchorY,
          b.strikeAngle + Math.PI * 0.25,
          {
            count: 4,
            radial: true,
            speed: 132,
            damage: 50,
            effect: 'unparryable',
            unblockable: true
          }
        );

        tryHitPlayersInShape(
          nctx,
          b,
          100,
          {
            unblockable: true,
            canParry: false,
            canShield: false,
            srcX: b.anchorX,
            srcY: b.anchorY
          },
          (p) => {
            if (isEntityInCircle(p, b.anchorX, b.anchorY, 46, 5)) return true;
            for (let arm = 0; arm < 4; arm++) {
              const armAng = b.strikeAngle + (arm * TAU) / 4;
              if (isEntityInOrientedBox(p, b.anchorX, b.anchorY, armAng, 960, 32, 0, 5)) {
                return true;
              }
            }
            return false;
          }
        );

        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.86;
        b.attackCooldown = phase >= 3 ? 0.56 : 0.78;
      }
    }
  },
  drawTelegraph(nctx, b, g) {
    const time = nctx.state.time || 0;
    if (b.oneShotFlashTimer > 0) {
      for (let arm = 0; arm < 4; arm++) {
        drawVioletCorridor(
          g,
          time,
          b.anchorX,
          b.anchorY,
          b.strikeAngle + (arm * TAU) / 4,
          960,
          0,
          32,
          1,
          true
        );
      }
    }

    if (b.aiState === 'wall_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawBulletWallTelegraph(g, ox, oy, b.strikeAngle, 11, 48, prog, isLocked);
    } else if (b.aiState === 'charge_windup') {
      const { prog, isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      drawAmberDoubleObbTelegraph(g, ox, oy, b.strikeAngle, 248, 26, prog, isLocked, isParryNow);
    } else if (b.aiState === 'slam_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawAmberCircleTelegraph(
        g,
        ox,
        oy,
        92,
        prog,
        isLocked,
        (b.phase || 1) >= 2 ? 235 : 195
      );
    } else if (b.aiState === 'cataclysm_windup') {
      const { prog, isLocked } = getWindupTelegraphMeta(b);
      const ax = isLocked ? b.anchorX : b.x;
      const ay = isLocked ? b.anchorY : b.y;
      for (let arm = 0; arm < 4; arm++) {
        drawVioletCorridor(
          g,
          time,
          ax,
          ay,
          b.strikeAngle + (arm * TAU) / 4,
          960,
          0,
          32,
          prog,
          false
        );
      }
      g.save();
      g.translate(Math.round(ax), Math.round(ay));
      g.strokeStyle = Math.floor(time * 18) % 2 === 0 ? '#ffffff' : '#d966ff';
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(0, 0, 46, 0, TAU);
      g.stroke();
      g.restore();
      drawLethalSkullBadge(g, time, ax, ay - 68, '100 · DODGE');
    }
  }
};

// 2. THE BLOOD ARCHON (boss_archon, Wave 20, 3 Phases: 100% -> 66% -> 33% -> 0%)
//    - Signature rotating behaviors: Anchor Hex-Sigil Spiral + Ring pulses, Sanguine Crescent Shotgun + Slow Big Orb,
//      Cinder-Sun Mortar Rain + Predictive Aimed Bursts, Cathedral Bullet Walls-with-Gaps (P2+), Eclipse Judgment (P2+)
function pickOptimalArchonAnchor(nctx, target) {
  const arena = nctx.arena;
  const spots = [
    { x: arena.w * 0.5, y: arena.h * 0.5 },
    { x: arena.w * 0.34, y: arena.h * 0.5 },
    { x: arena.w * 0.66, y: arena.h * 0.5 }
  ];
  if (!target) return spots[0];
  spots.sort(
    (s1, s2) =>
      Math.abs(Math.hypot(s1.x - target.x, s1.y - target.y) - 220) -
      Math.abs(Math.hypot(s2.x - target.x, s2.y - target.y) - 220)
  );
  return spots[0];
}

const bossArchonHandler = {
  init(_nctx, b) {
    b.enrageSpeed = 166;
    b.mortarTargets = [];
  },
  update(nctx, b, dt, director) {
    if (handleCommonStaggerAndRecover(director, b, dt, 'stalk')) return;

    const phase = b.phase || 1;
    const target = selectBossTarget(nctx, director, b);

    if (b.aiState === 'stalk') {
      b.unblockableMove = false;
      if (!target) return;
      const dx = target.x - b.x;
      const dy = target.y - b.y;
      const dist = Math.hypot(dx, dy);
      const toTarget = Math.atan2(dy, dx);
      b.facing = dx >= 0 ? 1 : -1;

      let radial = 0;
      if (dist < 195) radial = -0.8;
      else if (dist > 305) radial = 0.9;
      const mx = Math.cos(toTarget) * radial - Math.sin(toTarget) * 0.75 * (b.strafeSeed || 1);
      const my = Math.sin(toTarget) * radial + Math.cos(toTarget) * 0.75 * (b.strafeSeed || 1);
      const len = Math.hypot(mx, my) || 1;
      moveAndSlideEntity(b, (mx / len) * b.speed * dt, (my / len) * b.speed * dt, nctx.arena);

      // Archon fires aimed blood-bolt bursts even in Phase 1 while kiting!
      b._archonBurstTimer = (b._archonBurstTimer ?? 1.45) - dt;
      if ((b._archonBurstLeft || 0) > 0) {
        b._archonBurstStep = (b._archonBurstStep || 0) - dt;
        if (b._archonBurstStep <= 0) {
          b._archonBurstStep = 0.11;
          b._archonBurstLeft--;
          const pred = director.predictTargetPos(target, 0.20, nctx.arena, 38);
          const aimAng = Math.atan2(pred.y - b.y, pred.x - b.x);
          emitAimedBurstPellet(nctx.state.projectiles, b, b.x, b.y, aimAng, {
            speed: 350,
            damage: b._archonBurstLeft === 0 && phase >= 2 ? 32 : 23,
            effect: b._archonBurstLeft === 0 && phase >= 2 ? 'damage' : 'parryable',
            moveType: 'accelerating'
          });
        }
      } else if (b._archonBurstTimer <= 0) {
        b._archonBurstTimer = phase >= 3 ? 1.55 : phase === 2 ? 1.85 : 2.15;
        b._archonBurstLeft = phase >= 3 ? 5 : phase === 2 ? 4 : 3;
        b._archonBurstStep = 0.02;
      }

      if (b.attackCooldown <= 0) {
        director.requestAttackToken(nctx, b, 1.5, true);
        const normalPool = phase >= 2 ? ['wall', 'fan', 'spiral', 'rain'] : ['spiral', 'fan', 'rain'];
        const pick = pickBossMove(b, normalPool, phase >= 2 ? 'judgment' : null, null, nctx);

        if (pick === 'spiral' || pick === 'judgment') {
          const spot = pickOptimalArchonAnchor(nctx, target);
          warpBossToSpot(
            nctx,
            b,
            spot.x,
            spot.y,
            '#ff4f6d',
            pick === 'judgment' ? '#e59eff' : '#f4cc7a'
          );
          const freshAng = Math.atan2(target.y - b.y, target.x - b.x);
          b.facing = Math.cos(freshAng) >= 0 ? 1 : -1;

          if (pick === 'judgment') {
            nctx.sfx?.oneShotSiren?.();
            b.unblockableMove = true;
            b.aiState = 'judgment_windup';
            b.strikeAngle = freshAng;
            b.anchorX = b.x;
            b.anchorY = b.y;
            beginWindup(b, 0.88, 0.44);
          } else {
            b.aiState = 'spiral_act';
            b.aiTimer = phase >= 3 ? 1.85 : phase === 2 ? 1.68 : 1.50;
            b.curtainTick = 0.06;
            b.boltTick = 0;
            b.curtainAngle = freshAng;
          }
        } else if (pick === 'wall') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'wall_windup';
          b.strikeAngle = toTarget;
          b.chainsLeft = phase >= 3 ? 3 : 2;
          beginWindup(b, 0.56, 0.30);
        } else if (pick === 'fan') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'beam_windup';
          b.beamCount = phase >= 3 ? 7 : 5;
          b.strikeAngle = toTarget;
          beginWindup(b, phase >= 2 ? 0.64 : 0.72, 0.36);
        } else {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'rain_windup';
          b._frozenMortarTargets = null;
          b.mortarTargets = computeDistributedMortarTargets(
            nctx,
            director,
            b,
            phase >= 2 ? 5 : 4,
            0.36,
            96
          );
          beginWindup(b, 0.68, 0.36);
        }
      }
    } else if (b.aiState === 'wall_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const desired = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 3.4 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      if (lockState.finished) {
        b.aiState = 'wall_act';
        b.aiTimer = phase >= 3 ? 1.05 : 0.74;
        b.boltTick = 0;
        b.curtainTick = 0;
      }
    } else if (b.aiState === 'wall_act') {
      b.aiTimer -= dt;
      b.curtainTick -= dt;
      if (b.curtainTick <= 0 && b.chainsLeft > 0) {
        b.curtainTick = 0.40;
        const waveIdx = (b.boltTick = (b.boltTick || 0) + 1);
        b.chainsLeft--;
        const slots = 11;
        const gapSlot = computeBossWallGapSlot(b, slots, waveIdx);
        emitBulletWallWithGaps(
          nctx.state.projectiles,
          b,
          b.lockX ?? b.x,
          b.lockY ?? b.y,
          b.strikeAngle,
          nctx.arena,
          {
            slots,
            spacing: 46,
            gapSlot,
            gapWidthSlots: 2,
            speed: phase >= 3 ? 235 : 215,
            damage: 34,
            palette: 'crimson'
          }
        );
        nctx.sfx?.slash?.(2, 0.92);
      }
      if (b.aiTimer <= 0 && b.chainsLeft <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.64;
        b.attackCooldown = phase >= 3 ? 0.50 : 0.70;
      }
    } else if (b.aiState === 'spiral_act') {
      b.aiTimer -= dt;
      b.curtainTick -= dt;
      if (target) b.facing = target.x >= b.x ? 1 : -1;

      if (b.curtainTick <= 0) {
        b.curtainTick = phase >= 3 ? 0.16 : 0.19;
        b.curtainAngle += 0.31;
        b.boltTick = (b.boltTick || 0) + 1;
        const isAmberRing = b.boltTick % 3 === 0;
        emitSpiralStep(nctx.state.projectiles, b, b.x, b.y, {
          arms: phase >= 3 ? 5 : 4,
          angle: b.curtainAngle,
          speed: isAmberRing ? 235 : 275,
          damage: isAmberRing ? 38 : 22,
          effect: isAmberRing ? 'slow' : 'parryable',
          curveRate: isAmberRing ? 0.14 : 0.24,
          dualCounter: phase >= 2 && b.boltTick % 2 === 0,
          counterSpeed: 230,
          counterDamage: 34,
          counterEffect: 'damage'
        });
        if (b.boltTick === 4) {
          emitBulletRing(nctx.state.projectiles, b, b.x, b.y, {
            count: phase >= 3 ? 14 : 10,
            baseAngle: b.curtainAngle + 0.2,
            speed: 225,
            damage: 23,
            heavyEvery: 2,
            heavyDamage: 36,
            heavyEffect: 'damage'
          });
        }
      }

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.66;
        b.attackCooldown = phase >= 3 ? 0.52 : 0.76;
      }
    } else if (b.aiState === 'beam_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.16, nctx.arena, 38);
        const desired = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 4.2 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.parryable = false;
        nctx.sfx?.slash?.(3);
        const count = b.beamCount || (phase >= 3 ? 7 : 5);
        const ox = b.lockX ?? b.x;
        const oy = b.lockY ?? b.y;
        // RotMG Layered Crescent Shotgun + Slow Big Blood Dread-Orb!
        emitShotgunFan(nctx.state.projectiles, b, ox, oy, b.strikeAngle, {
          count,
          spreadAngle: phase >= 3 ? 1.24 : 1.04,
          speed: 350,
          damage: 25,
          heavyDamage: 46,
          heavyCrescent: true,
          doubleRow: phase >= 2
        });
        emitSlowBigOrbs(nctx.state.projectiles, b, ox, oy, b.strikeAngle, {
          count: phase >= 2 ? 2 : 1,
          spreadAngle: 0.58,
          speed: 142,
          damage: 48,
          effect: 'slow',
          shape: 'homing',
          moveType: 'homing',
          homingRate: 0.55
        });
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.62;
        b.attackCooldown = phase >= 3 ? 0.54 : 0.78;
      }
    } else if (b.aiState === 'rain_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const count = phase >= 2 ? 5 : 4;
      const lockState = updateWindupLock(
        b,
        dt,
        () => {
          b.mortarTargets = computeDistributedMortarTargets(
            nctx,
            director,
            b,
            count,
            0.36,
            96
          );
          if (target) b.facing = target.x >= b.x ? 1 : -1;
        },
        () => {
          b._frozenMortarTargets = (b.mortarTargets || []).map((pt) => ({
            x: pt.x,
            y: pt.y
          }));
        }
      );

      if (b.telegraphLocked && Array.isArray(b._frozenMortarTargets)) {
        b.mortarTargets = b._frozenMortarTargets;
      }

      if (lockState.finished) {
        const launchList =
          Array.isArray(b._frozenMortarTargets) && b._frozenMortarTargets.length > 0
            ? b._frozenMortarTargets
            : b.mortarTargets || [];

        for (let k = 0; k < launchList.length; k++) {
          const pt = launchList[k];
          nctx.state.mortars.push({
            startX: b.x,
            startY: b.y - 22,
            x: b.x,
            y: b.y - 22,
            targetX: pt.x,
            targetY: pt.y,
            z: 20,
            elapsed: -k * 0.08,
            duration: 0.88,
            blastRadius: 64,
            playerDamage: 45,
            enemyDamage: 0,
            hazardRadius: 48,
            hazardLife: 2.1,
            tickDamage: 10,
            owner: b,
            droppedOnDeath: false
          });
        }
        // Accompany mortar rain with an expanding sine-wave venom & parryable ring!
        emitBulletRing(nctx.state.projectiles, b, b.x, b.y, {
          count: phase >= 3 ? 14 : 10,
          baseAngle: (b.moveCounter || 0) * 0.35,
          speed: 220,
          damage: 23,
          heavyEvery: 2,
          heavyDamage: 34,
          heavyEffect: 'poison',
          shape: 'wave',
          moveType: 'sine',
          sineAmp: 28,
          sineFreq: 6.2
        });

        nctx.sfx?.slash?.(1, 0.92);
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.66;
        b.attackCooldown = phase >= 3 ? 0.54 : 0.80;
      }
    } else if (b.aiState === 'judgment_windup') {
      b.vx = 0;
      b.vy = 0;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (curTarget) {
          const desired = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
          b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 2.2 * stepDt);
          b.facing = curTarget.x >= b.x ? 1 : -1;
        }
        b.anchorX = b.x;
        b.anchorY = b.y;
      });

      if (lockState.finished) {
        b.unblockableMove = false;
        b.oneShotFlashTimer = 0.28;
        nctx.sfx?.bossSlam?.();
        nctx.sfx?.bloodSweep?.();
        nctx.addShake(6);

        const axes = phase >= 3
          ? [b.strikeAngle, b.strikeAngle + Math.PI * 0.5]
          : [b.strikeAngle];

        for (const axAng of axes) {
          for (let d = -560; d <= 560; d += 70) {
            nctx.spawnPixels(
              b.anchorX + Math.cos(axAng) * d,
              b.anchorY + Math.sin(axAng) * d,
              3,
              '#f0b8ff',
              170
            );
          }
        }

        emitSlowBigOrbs(
          nctx.state.projectiles,
          b,
          b.anchorX,
          b.anchorY,
          b.strikeAngle + Math.PI * 0.25,
          {
            count: phase >= 3 ? 4 : 2,
            radial: true,
            speed: 135,
            damage: 50,
            effect: 'unparryable',
            unblockable: true
          }
        );

        tryHitPlayersInShape(
          nctx,
          b,
          100,
          {
            unblockable: true,
            canParry: false,
            canShield: false,
            srcX: b.anchorX,
            srcY: b.anchorY
          },
          (p) =>
            axes.some((axAng) =>
              isEntityInOrientedBox(p, b.anchorX, b.anchorY, axAng, 1100, 38, 1100, 5)
            )
        );

        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.86;
        b.attackCooldown = phase >= 3 ? 0.56 : 0.80;
      }
    }
  },
  drawTelegraph(nctx, b, g) {
    const time = nctx.state.time || 0;
    const phase = b.phase || 1;
    if (b.oneShotFlashTimer > 0) {
      const axes = phase >= 3
        ? [b.strikeAngle, b.strikeAngle + Math.PI * 0.5]
        : [b.strikeAngle];
      for (const axAng of axes) {
        drawVioletCorridor(g, time, b.anchorX, b.anchorY, axAng, 1100, 1100, 38, 1, true);
      }
    }

    if (b.aiState === 'wall_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawBulletWallTelegraph(g, ox, oy, b.strikeAngle, 11, 46, prog, isLocked);
    } else if (b.aiState === 'beam_windup') {
      const { isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      const count = b.beamCount || (phase >= 3 ? 7 : 5);
      g.save();
      if (!isLocked) g.setLineDash([7, 5]);
      for (let k = 0; k < count; k++) {
        const isHeavyCenter = k === Math.floor(count / 2);
        const ang = b.strikeAngle + ((k - (count - 1) / 2) / Math.max(1, (count - 1) / 2)) * 0.52;
        g.strokeStyle =
          isParryNow && !isHeavyCenter
            ? '#7df4ff'
            : isHeavyCenter
            ? isLocked
              ? '#ffe28a'
              : '#ff9836'
            : isLocked
            ? '#ff4f6d'
            : 'rgba(255, 79, 109, 0.72)';
        g.lineWidth = isHeavyCenter ? 3 : 2;
        g.beginPath();
        g.moveTo(Math.round(ox), Math.round(oy));
        g.lineTo(Math.round(ox + Math.cos(ang) * 285), Math.round(oy + Math.sin(ang) * 285));
        g.stroke();
      }
      g.restore();
    } else if (b.aiState === 'rain_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawLockedMortarReticles(g, ox, oy, b.mortarTargets, 64, prog, isLocked);
    } else if (b.aiState === 'judgment_windup') {
      const { prog, isLocked } = getWindupTelegraphMeta(b);
      const ax = isLocked ? b.anchorX : b.x;
      const ay = isLocked ? b.anchorY : b.y;
      const axes = phase >= 3
        ? [b.strikeAngle, b.strikeAngle + Math.PI * 0.5]
        : [b.strikeAngle];
      for (const axAng of axes) {
        drawVioletCorridor(g, time, ax, ay, axAng, 1100, 1100, 38, prog, false);
      }
      drawLethalSkullBadge(g, time, ax, ay - 72, '100 · DODGE');
    }
  }
};

// 3. THE PALE TWIN-BLADE (boss_twinblade, Wave 30, 3 Phases: 100% -> 66% -> 33% -> 0%)
//    - Signature rotating behaviors: Chained Flank-Blink Shotgun Flurry, Counter-Rotating Diamond-Lattice Rings,
//      Razor Lance Dash + Slow Big Dread-Orbs, Scissor Bullet Walls-with-Gaps (P2+), Crimson X-Guillotine (P2+)
function performTwinbladeFlankBlink(nctx, director, b) {
  const living = getLivingPlayers(nctx);
  let tgt = selectBossTarget(nctx, director, b);
  if (living.length > 1) {
    b._blinkRr = ((b._blinkRr || 0) + 1) % living.length;
    tgt = living[b._blinkRr] || tgt;
    b.currentTarget = tgt;
    b.targetPlayerId = tgt && tgt.id !== undefined ? tgt.id : null;
  }

  if (tgt) {
    const behindAng =
      typeof tgt.lastMoveAngle === 'number'
        ? tgt.lastMoveAngle + Math.PI + (b.strafeSeed || 1) * 0.45
        : Math.atan2(b.y - tgt.y, b.x - tgt.x) + Math.PI + (b.strafeSeed || 1) * 0.55;
    b.strafeSeed = -(b.strafeSeed || 1);
    warpBossToSpot(
      nctx,
      b,
      tgt.x + Math.cos(behindAng) * 78,
      tgt.y + Math.sin(behindAng) * 78,
      '#f2eadf',
      '#ff4f6d'
    );
    b.strikeAngle = Math.atan2(tgt.y - b.y, tgt.x - b.x);
    b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
  }

  b.aiState = 'flurry_windup';
  beginWindup(b, (b.phase || 1) >= 2 ? 0.54 : 0.60, 0.32);
}

const bossTwinbladeHandler = {
  init(_nctx, b) {
    b.enrageSpeed = 228;
  },
  update(nctx, b, dt, director) {
    if (handleCommonStaggerAndRecover(director, b, dt, 'stalk')) return;

    const phase = b.phase || 1;
    const target = selectBossTarget(nctx, director, b);

    if (b.aiState === 'stalk') {
      b.unblockableMove = false;
      if (!target) return;
      const dx = target.x - b.x;
      const dy = target.y - b.y;
      const toTarget = Math.atan2(dy, dx);
      b.facing = dx >= 0 ? 1 : -1;

      const flank = toTarget + Math.sin((b.animTime || 0) * 2.5) * 0.65;
      moveAndSlideEntity(
        b,
        Math.cos(flank) * b.speed * dt,
        Math.sin(flank) * b.speed * dt,
        nctx.arena
      );

      tickBossStalkAimedBurst(nctx, director, b, target, dt, 2.2);

      if (b.attackCooldown <= 0) {
        const normalPool = phase >= 2 ? ['wall', 'flurry', 'lattice', 'xdash'] : ['flurry', 'lattice', 'xdash'];
        if (!b.pendingAttack) {
          b.pendingAttack = pickBossMove(
            b,
            normalPool,
            phase >= 2 ? 'guillotine' : null,
            null,
            nctx
          );
        }
        let pick = b.pendingAttack;
        if (BOSS_ONESHOT_MOVES.has(pick) && isAnotherBossInOneShot(nctx, b)) {
          b._oneShotDeferred = true;
          pick = pickBossMove(b, normalPool, null, null, nctx);
          b.pendingAttack = pick;
        }
        const dist = Math.hypot(dx, dy);
        if (pick === 'xdash' && dist > 190) {
          stepDirectApproach(nctx, b, target, 190, b.speed * 1.15, dt);
          return;
        }
        b.pendingAttack = '';
        director.requestAttackToken(nctx, b, 1.5, true);

        if (pick === 'guillotine') {
          nctx.sfx?.oneShotSiren?.();
          b.unblockableMove = true;
          b.aiState = 'guillotine_windup';
          const pad = (nctx.arena.wallPad ?? 56) + 140;
          b.anchorX = clamp(target.x, pad, nctx.arena.w - pad);
          b.anchorY = clamp(target.y, pad, nctx.arena.h - pad);
          beginWindup(b, 0.88, 0.43);
        } else if (pick === 'wall') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'wall_windup';
          b.strikeAngle = toTarget;
          b.chainsLeft = phase >= 3 ? 3 : 2;
          beginWindup(b, 0.54, 0.30);
        } else if (pick === 'flurry') {
          b.chainsLeft = phase >= 2 ? 3 : 2;
          performTwinbladeFlankBlink(nctx, director, b);
        } else if (pick === 'lattice') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'lattice_windup';
          b.strikeAngle = toTarget;
          beginWindup(b, 0.62, 0.34);
        } else {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'charge_windup';
          b.strikeAngle = toTarget;
          b.chargeOriginX = b.x;
          b.chargeOriginY = b.y;
          beginWindup(b, phase >= 2 ? 0.60 : 0.66, 0.35);
        }
      }
    } else if (b.aiState === 'wall_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const desired = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 3.6 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      if (lockState.finished) {
        b.aiState = 'wall_act';
        b.aiTimer = phase >= 3 ? 1.02 : 0.72;
        b.boltTick = 0;
        b.curtainTick = 0;
      }
    } else if (b.aiState === 'wall_act') {
      b.aiTimer -= dt;
      b.curtainTick -= dt;
      if (b.curtainTick <= 0 && b.chainsLeft > 0) {
        b.curtainTick = 0.38;
        const waveIdx = (b.boltTick = (b.boltTick || 0) + 1);
        b.chainsLeft--;
        const slots = 11;
        const gapSlot = computeBossWallGapSlot(b, slots, waveIdx);
        // Angled Scissor Wall marching across the arena!
        const scissorOff = (waveIdx % 2 === 0 ? 1 : -1) * 0.14;
        emitBulletWallWithGaps(
          nctx.state.projectiles,
          b,
          b.lockX ?? b.x,
          b.lockY ?? b.y,
          b.strikeAngle + scissorOff,
          nctx.arena,
          {
            slots,
            spacing: 46,
            gapSlot,
            gapWidthSlots: 2,
            speed: phase >= 3 ? 245 : 225,
            damage: 34
          }
        );
        nctx.sfx?.slash?.(2, 1.2);
      }
      if (b.aiTimer <= 0 && b.chainsLeft <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.62;
        b.attackCooldown = phase >= 3 ? 0.48 : 0.68;
      }
    } else if (b.aiState === 'flurry_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, () => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.10, nctx.arena, 34);
        b.strikeAngle = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'flurry_act';
        b.aiTimer = 0.18;
        b.parryable = true;
        b.vx = Math.cos(b.strikeAngle) * 520;
        b.vy = Math.sin(b.strikeAngle) * 520;
        nctx.sfx?.slash?.(2, 1.25);

        const ox = b.lockX ?? b.x;
        const oy = b.lockY ?? b.y;
        // Close-quarters RotMG Razor Shotgun!
        emitShotgunFan(nctx.state.projectiles, b, ox, oy, b.strikeAngle, {
          count: phase >= 2 ? 7 : 5,
          spreadAngle: phase >= 2 ? 1.02 : 0.84,
          speed: 310,
          damage: 22,
          heavyDamage: 35,
          doubleRow: phase >= 3
        });
      }
    } else if (b.aiState === 'flurry_act') {
      b.aiTimer -= dt;
      if (
        tryHitPlayersInShape(
          nctx,
          b,
          28,
          { canParry: true, canShield: true, srcX: b.lockX, srcY: b.lockY },
          (p) =>
            isEntityInCone(p, b.lockX, b.lockY, b.strikeAngle, 118, 0.46) ||
            isEntityInCone(p, b.x, b.y, b.strikeAngle, 76, 0.46)
        )
      ) {
        return;
      }

      if (b.aiTimer <= 0) {
        b.parryable = false;
        b.chainsLeft--;
        if (b.chainsLeft > 0) {
          performTwinbladeFlankBlink(nctx, director, b);
        } else {
          director.releaseAttackToken(b);
          b.aiState = 'recover';
          b.aiTimer = 0.78;
          b.attackCooldown = phase >= 3 ? 0.62 : 0.86;
        }
      }
    } else if (b.aiState === 'lattice_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, () => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        b.strikeAngle = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
        b.facing = curTarget.x >= b.x ? 1 : -1;
      });

      if (lockState.finished) {
        nctx.sfx?.slash?.(3, 1.18);
        const count = phase >= 3 ? 12 : phase === 2 ? 10 : 8;
        const ox = b.lockX ?? b.x;
        const oy = b.lockY ?? b.y;
        // Counter-Rotating Diamond-Lattice Spirals + Returning Boomerang Blades!
        emitBulletRing(nctx.state.projectiles, b, ox, oy, {
          count,
          baseAngle: b.strikeAngle + Math.PI / count,
          speed: 250,
          damage: 36,
          tier: 'heavy',
          effect: 'slow',
          heavyEffect: 'slow',
          shape: 'spiral',
          curveRate: 0.66
        });
        emitBulletRing(nctx.state.projectiles, b, ox, oy, {
          count,
          baseAngle: b.strikeAngle,
          speed: 285,
          damage: 24,
          tier: 'standard',
          effect: 'parryable',
          shape: 'spiral',
          curveRate: -0.66
        });
        emitBoomerangVolley(nctx.state.projectiles, b, ox, oy, b.strikeAngle, {
          count: phase >= 3 ? 4 : 2,
          spreadAngle: 0.92,
          speed: 340,
          damage: 28,
          effect: 'parryable',
          boomerangTime: 0.82
        });
        if (phase >= 2) {
          emitSlowBigOrbs(nctx.state.projectiles, b, ox, oy, b.strikeAngle, {
            count: phase >= 3 ? 3 : 2,
            spreadAngle: 0.85,
            speed: 145,
            damage: 48,
            effect: 'damage'
          });
        }
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.66;
        b.attackCooldown = phase >= 3 ? 0.48 : 0.72;
      }
    } else if (b.aiState === 'charge_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.14, nctx.arena, 38);
        const desired = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 4.4 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
        b.chargeOriginX = b.x;
        b.chargeOriginY = b.y;
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'charge_act';
        b.aiTimer = 0.24;
        b.parryable = true;
        b.vx = Math.cos(b.strikeAngle) * 840;
        b.vy = Math.sin(b.strikeAngle) * 840;
        nctx.sfx?.slash?.(3, 1.3);
      }
    } else if (b.aiState === 'charge_act') {
      b.aiTimer -= dt;
      b.vx = Math.cos(b.strikeAngle) * 840;
      b.vy = Math.sin(b.strikeAngle) * 840;
      const traveled = Math.hypot(b.x - b.lockX, b.y - b.lockY);
      const currentReach = clamp(traveled + 30, 30, 248);
      if (
        tryHitPlayersInShape(nctx, b, 55, { canParry: true, canShield: true }, (p) =>
          isEntityInOrientedBox(p, b.lockX, b.lockY, b.strikeAngle, currentReach, 24, 10)
        )
      ) {
        return;
      }

      if (b.aiTimer <= 0) {
        b.parryable = false;
        b.vx *= 0.25;
        b.vy *= 0.25;
        const curTarget = selectBossTarget(nctx, director, b);
        const aimAng = curTarget ? Math.atan2(curTarget.y - b.y, curTarget.x - b.x) : b.strikeAngle;
        emitSlowBigOrbs(nctx.state.projectiles, b, b.x, b.y, aimAng, {
          count: phase >= 3 ? 2 : 1,
          spreadAngle: 0.55,
          speed: 148,
          damage: 48
        });
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.62;
        b.attackCooldown = phase >= 3 ? 0.48 : 0.72;
      }
    } else if (b.aiState === 'guillotine_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const pad = (nctx.arena.wallPad ?? 56) + 140;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        b.anchorX = lerp(b.anchorX, clamp(curTarget.x, pad, nctx.arena.w - pad), stepDt * 3.6);
        b.anchorY = lerp(b.anchorY, clamp(curTarget.y, pad, nctx.arena.h - pad), stepDt * 3.6);
        b.facing = curTarget.x >= b.x ? 1 : -1;
      });

      if (lockState.finished) {
        b.unblockableMove = false;
        b.oneShotFlashTimer = 0.28;
        const ax = b.anchorX;
        const ay = b.anchorY;
        warpBossToSpot(nctx, b, ax, ay, '#f2eadf', '#e59eff');
        b.anchorX = ax;
        b.anchorY = ay;

        nctx.sfx?.bossSlam?.();
        nctx.sfx?.slash?.(3, 1.35);
        nctx.addShake(6);

        const diag1 = Math.PI * 0.25;
        const diag2 = Math.PI * 0.75;
        for (const a of [diag1, diag2]) {
          for (let d = -380; d <= 380; d += 64) {
            nctx.spawnPixels(ax + Math.cos(a) * d, ay + Math.sin(a) * d, 3, '#f0b8ff', 170);
          }
        }

        // 4 Cardinal Unparryable White/Gold Dread-Orbs bisecting the X-Guillotine safe lanes!
        emitSlowBigOrbs(nctx.state.projectiles, b, ax, ay, 0, {
          count: 4,
          radial: true,
          speed: 136,
          damage: 50,
          effect: 'unparryable',
          unblockable: true
        });

        tryHitPlayersInShape(
          nctx,
          b,
          100,
          {
            unblockable: true,
            canParry: false,
            canShield: false,
            srcX: ax,
            srcY: ay
          },
          (p) =>
            isEntityInOrientedBox(p, ax, ay, diag1, 780, 28, 780, 5) ||
            isEntityInOrientedBox(p, ax, ay, diag2, 780, 28, 780, 5) ||
            isEntityInRing(p, ax, ay, 232, 286, 5)
        );

        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.86;
        b.attackCooldown = phase >= 3 ? 0.52 : 0.76;
      }
    }
  },
  drawTelegraph(nctx, b, g) {
    const time = nctx.state.time || 0;
    if (b.oneShotFlashTimer > 0) {
      drawVioletCorridor(g, time, b.anchorX, b.anchorY, Math.PI * 0.25, 780, 780, 28, 1, true);
      drawVioletCorridor(g, time, b.anchorX, b.anchorY, Math.PI * 0.75, 780, 780, 28, 1, true);
    }

    if (b.aiState === 'wall_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawBulletWallTelegraph(g, ox, oy, b.strikeAngle, 11, 46, prog, isLocked);
    } else if (b.aiState === 'flurry_windup') {
      const { prog, isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      drawConeTelegraph(g, ox, oy, b.strikeAngle, 118, 0.46, prog, isLocked, isParryNow);
    } else if (b.aiState === 'lattice_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      g.save();
      g.translate(Math.round(ox), Math.round(oy));
      if (!isLocked) g.setLineDash([6, 5]);
      g.strokeStyle = isLocked ? '#ffe28a' : '#ff9836';
      g.lineWidth = isLocked ? 3 : 2;
      g.beginPath();
      g.arc(0, 0, Math.round(52 + 24 * prog), 0, TAU);
      g.stroke();
      g.restore();
    } else if (b.aiState === 'charge_windup') {
      const { prog, isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      drawAmberDoubleObbTelegraph(g, ox, oy, b.strikeAngle, 248, 24, prog, isLocked, isParryNow);
    } else if (b.aiState === 'guillotine_windup') {
      const { prog } = getWindupTelegraphMeta(b);
      drawVioletCorridor(g, time, b.anchorX, b.anchorY, Math.PI * 0.25, 780, 780, 28, prog, false);
      drawVioletCorridor(g, time, b.anchorX, b.anchorY, Math.PI * 0.75, 780, 780, 28, prog, false);

      const pulse = Math.floor(time * 18) % 2 === 0;
      g.save();
      g.translate(Math.round(b.anchorX), Math.round(b.anchorY));
      g.strokeStyle = pulse ? '#ffffff' : '#d966ff';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(0, 0, 232, 0, TAU);
      g.stroke();
      g.beginPath();
      g.arc(0, 0, 286, 0, TAU);
      g.stroke();

      g.fillStyle = pulse ? 'rgba(217, 102, 255, 0.28)' : 'rgba(180, 42, 255, 0.20)';
      const curOuter = Math.round(lerp(232, 286, prog));
      g.beginPath();
      g.arc(0, 0, curOuter, 0, TAU, false);
      g.arc(0, 0, 232, 0, TAU, true);
      g.fill();
      g.restore();

      drawLethalSkullBadge(g, time, b.anchorX, b.anchorY - 14, '100 · DODGE');
    }
  }
};

// 4. THE SKULL-REAPER (boss_reaper, Wave 40, 3 Phases: 100% -> 66% -> 33% -> 0%)
//    - Signature rotating behaviors: Celestial Scythe Spiral + Aimed Bursts, Meteor Shockwave Leap + Ring + Slow Big Orbs,
//      Chained Heavy Mace Smash + Crescent Shotgun, Phalanx Bullet Walls-with-Gaps (P2+), 180° Sanctum Execution (P2+)
const bossReaperHandler = {
  init(_nctx, b) {
    b.enrageSpeed = 190;
  },
  update(nctx, b, dt, director) {
    if (b.aiState === 'stagger') {
      b.z = 0;
    }
    if (handleCommonStaggerAndRecover(director, b, dt, 'stalk')) return;

    const phase = b.phase || 1;
    const target = selectBossTarget(nctx, director, b);

    if (b.aiState === 'stalk') {
      b.unblockableMove = false;
      b.z = 0;
      if (!target) return;
      const dx = target.x - b.x;
      const dy = target.y - b.y;
      const dist = Math.hypot(dx, dy);
      const toTarget = Math.atan2(dy, dx);
      b.facing = dx >= 0 ? 1 : -1;
      stepTowardPoint(b, target.x, target.y, b.speed, dt, nctx.arena);

      tickBossStalkAimedBurst(nctx, director, b, target, dt, 2.3);

      if (b.attackCooldown <= 0) {
        const normalPool = phase >= 2 ? ['wall', 'smash', 'leap', 'celestial'] : ['leap', 'smash', 'celestial'];
        if (!b.pendingAttack) {
          b.pendingAttack = pickBossMove(
            b,
            normalPool,
            phase >= 2 ? 'execute' : null,
            dist > 290 ? 'leap' : null,
            nctx
          );
        }
        let pick = b.pendingAttack;
        if (BOSS_ONESHOT_MOVES.has(pick) && isAnotherBossInOneShot(nctx, b)) {
          b._oneShotDeferred = true;
          pick = pickBossMove(b, normalPool, null, null, nctx);
          b.pendingAttack = pick;
        }
        const commitDist = pick === 'smash' ? 110 : pick === 'execute' ? 190 : Infinity;
        if (dist > commitDist) {
          stepDirectApproach(nctx, b, target, commitDist, b.speed * 1.15, dt);
          return;
        }
        b.pendingAttack = '';
        director.requestAttackToken(nctx, b, 1.5, true);

        if (pick === 'execute') {
          const execPad = (nctx.arena.wallPad ?? 56) + 135;
          if (
            b.x < execPad ||
            b.x > nctx.arena.w - execPad ||
            b.y < execPad ||
            b.y > nctx.arena.h - execPad
          ) {
            warpBossToSpot(
              nctx,
              b,
              clamp(b.x, execPad, nctx.arena.w - execPad),
              clamp(b.y, execPad, nctx.arena.h - execPad),
              '#e02443',
              '#d966ff'
            );
          }
          nctx.sfx?.oneShotSiren?.();
          b.unblockableMove = true;
          b.aiState = 'execute_windup';
          b.strikeAngle = Math.atan2(target.y - b.y, target.x - b.x);
          b.anchorX = b.x;
          b.anchorY = b.y;
          beginWindup(b, 0.88, 0.44);
        } else if (pick === 'wall') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'wall_windup';
          b.strikeAngle = toTarget;
          b.chainsLeft = phase >= 3 ? 3 : 2;
          beginWindup(b, 0.56, 0.30);
        } else if (pick === 'celestial') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'celestial_act';
          b.aiTimer = phase >= 3 ? 1.80 : phase === 2 ? 1.62 : 1.45;
          b.curtainTick = 0.08;
          b.boltTick = 0;
          b.curtainAngle = toTarget;
        } else if (pick === 'leap') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'leap_crouch';
          const pad = (nctx.arena.wallPad ?? 56) + 54;
          b.leapStartX = b.x;
          b.leapStartY = b.y;
          b.leapTargetX = clamp(target.x, pad, nctx.arena.w - pad);
          b.leapTargetY = clamp(target.y, pad, nctx.arena.h - pad);
          beginWindup(b, 0.38, 0.30);
        } else {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'smash_windup';
          b.smashChainsLeft = phase >= 2 ? 2 : 1;
          b.strikeAngle = toTarget;
          beginWindup(b, phase >= 2 ? 0.60 : 0.68, 0.35);
        }
      }
    } else if (b.aiState === 'wall_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const desired = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 3.3 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      if (lockState.finished) {
        b.aiState = 'wall_act';
        b.aiTimer = phase >= 3 ? 1.08 : 0.76;
        b.boltTick = 0;
        b.curtainTick = 0;
      }
    } else if (b.aiState === 'wall_act') {
      b.aiTimer -= dt;
      b.curtainTick -= dt;
      if (b.curtainTick <= 0 && b.chainsLeft > 0) {
        b.curtainTick = 0.40;
        const waveIdx = (b.boltTick = (b.boltTick || 0) + 1);
        b.chainsLeft--;
        const slots = 12;
        const gapSlot = computeBossWallGapSlot(b, slots, waveIdx);
        emitBulletWallWithGaps(
          nctx.state.projectiles,
          b,
          b.lockX ?? b.x,
          b.lockY ?? b.y,
          b.strikeAngle,
          nctx.arena,
          {
            slots,
            spacing: 46,
            gapSlot,
            gapWidthSlots: 2,
            speed: phase >= 3 ? 235 : 215,
            damage: 36
          }
        );
        if (waveIdx === 1) {
          emitSlowBigOrbs(nctx.state.projectiles, b, b.lockX ?? b.x, b.lockY ?? b.y, b.strikeAngle, {
            count: phase >= 3 ? 2 : 1,
            spreadAngle: 0.64,
            speed: 138,
            damage: 48,
            effect: 'poison',
            splitCount: 4,
            splitTime: 1.35,
            splitChildDamage: 16,
            splitChildEffect: 'poison'
          });
        }
        nctx.sfx?.bossSlam?.();
      }
      if (b.aiTimer <= 0 && b.chainsLeft <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.66;
        b.attackCooldown = phase >= 3 ? 0.50 : 0.70;
      }
    } else if (b.aiState === 'celestial_act') {
      b.aiTimer -= dt;
      b.curtainTick -= dt;
      if (target) b.facing = target.x >= b.x ? 1 : -1;

      if (b.curtainTick <= 0) {
        b.curtainTick = phase >= 3 ? 0.22 : phase === 2 ? 0.25 : 0.28;
        b.curtainAngle += 0.36;
        b.boltTick = (b.boltTick || 0) + 1;
        nctx.sfx?.slash?.(2, 0.9);

        const orbs = phase >= 3 ? 10 : phase === 2 ? 9 : 8;
        emitSpiralStep(nctx.state.projectiles, b, b.x, b.y, {
          arms: orbs,
          angle: b.curtainAngle,
          speed: 265,
          damage: 24,
          effect: 'parryable',
          curveRate: phase >= 2 ? 0.18 : 0.10,
          dualCounter: phase >= 3 && b.boltTick % 2 === 0,
          counterSpeed: 225,
          counterDamage: 34,
          counterEffect: 'poison'
        });

        const living = getLivingPlayers(nctx);
        if (b.boltTick % 2 === 1 && living.length > 0) {
          const aimPl = living[b.boltTick % living.length] || target;
          const aimAng = aimPl ? Math.atan2(aimPl.y - b.y, aimPl.x - b.x) : b.curtainAngle;
          for (const off of [-0.26, 0, 0.26]) {
            if (off === 0 && phase < 2) continue;
            emitAimedBurstPellet(nctx.state.projectiles, b, b.x, b.y, aimAng + off, {
              speed: 355,
              damage: off === 0 ? 24 : 44,
              effect: off === 0 ? 'parryable' : 'damage',
              shape: off === 0 ? 'shard' : 'wave',
              moveType: off === 0 ? 'accelerating' : 'straight'
            });
          }
        }
      }

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.66;
        b.attackCooldown = phase >= 3 ? 0.50 : 0.74;
      }
    } else if (b.aiState === 'leap_crouch') {
      b.vx = 0;
      b.vy = 0;
      const pad = (nctx.arena.wallPad ?? 56) + 54;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        b.leapTargetX = lerp(b.leapTargetX, clamp(curTarget.x, pad, nctx.arena.w - pad), stepDt * 4.5);
        b.leapTargetY = lerp(b.leapTargetY, clamp(curTarget.y, pad, nctx.arena.h - pad), stepDt * 4.5);
        b.facing = curTarget.x >= b.x ? 1 : -1;
      });

      if (lockState.finished) {
        b.aiState = 'leap_air';
        b.leapDuration = phase >= 2 ? 0.66 : 0.72;
        b.leapStartX = b.x;
        b.leapStartY = b.y;
        nctx.sfx?.dash?.();
        beginWindup(b, b.leapDuration, 0.38);
      }
    } else if (b.aiState === 'leap_air') {
      b.vx = 0;
      b.vy = 0;
      const pad = (nctx.arena.wallPad ?? 56) + 54;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.14, nctx.arena, 54);
        b.leapTargetX = lerp(
          b.leapTargetX,
          clamp(pred.x, pad, nctx.arena.w - pad),
          stepDt * 3.2
        );
        b.leapTargetY = lerp(
          b.leapTargetY,
          clamp(pred.y, pad, nctx.arena.h - pad),
          stepDt * 3.2
        );
        b.facing = b.leapTargetX >= b.x ? 1 : -1;
      });

      const dur = Math.max(0.1, b.leapDuration || 0.72);
      const t = clamp(1 - b.aiTimer / dur, 0, 1);
      b.x = lerp(b.leapStartX, b.leapTargetX, t);
      b.y = lerp(b.leapStartY, b.leapTargetY, t);
      b.z = Math.sin(t * Math.PI) * 140;
      b.parryable = b.aiTimer <= 0.18;

      if (lockState.finished) {
        const craterX = b.leapTargetX;
        const craterY = b.leapTargetY;
        b.z = 0;
        b.x = craterX;
        b.y = craterY;
        resolveArenaBoundsAndPillars(b, nctx.arena);
        nctx.sfx?.bossSlam?.();
        nctx.addShake(6);

        const parriedLanding = tryHitPlayersInShape(
          nctx,
          b,
          55,
          { canParry: true, canShield: true, srcX: craterX, srcY: craterY },
          (p) => isEntityInCircle(p, craterX, craterY, 86)
        );
        b.parryable = false;
        if (parriedLanding) {
          director.releaseAttackToken(b);
          return;
        }

        spawnCoopShockwave(
          nctx,
          b,
          craterX,
          craterY,
          34,
          phase >= 2 ? 260 : 215,
          45,
          '#ff9836',
          0.52
        );

        // Meteor Leap Expanding Venom/Parryable Wave Ring + Splitting Poison Dread-Orbs!
        emitBulletRing(nctx.state.projectiles, b, craterX, craterY, {
          count: phase >= 3 ? 16 : phase === 2 ? 14 : 12,
          baseAngle: (b.moveCounter || 0) * 0.26,
          speed: 265,
          heavySpeed: 230,
          damage: 24,
          heavyDamage: 36,
          heavyEffect: 'poison',
          heavyEvery: 2
        });
        const curTarget = selectBossTarget(nctx, director, b);
        const aimAng = curTarget ? Math.atan2(curTarget.y - craterY, curTarget.x - craterX) : 0;
        emitSlowBigOrbs(nctx.state.projectiles, b, craterX, craterY, aimAng, {
          count: phase >= 3 ? 4 : 2,
          radial: phase >= 3,
          spreadAngle: 0.72,
          speed: 138,
          damage: 48,
          effect: 'poison',
          splitCount: 4,
          splitTime: 1.35,
          splitChildDamage: 16,
          splitChildEffect: 'poison'
        });

        nctx.spawnPixels(craterX, craterY, 14, '#ff9836', 210);
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = phase >= 2 ? 0.60 : 0.70;
        b.attackCooldown = phase >= 3 ? 0.52 : 0.76;
      }
    } else if (b.aiState === 'smash_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.14, nctx.arena, 38);
        const desired = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 3.8 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'smash_act';
        b.aiTimer = 0.22;
        b.parryable = true;
        nctx.sfx?.bossSlam?.();
        nctx.addShake(5);
        const ox = b.lockX ?? b.x;
        const oy = b.lockY ?? b.y;
        b.vx = Math.cos(b.strikeAngle) * 240;
        b.vy = Math.sin(b.strikeAngle) * 240;

        // Heavy Mace Crescent Shotgun Fan!
        emitShotgunFan(nctx.state.projectiles, b, ox, oy, b.strikeAngle, {
          count: phase >= 2 ? 7 : 5,
          spreadAngle: phase >= 2 ? 1.04 : 0.86,
          speed: 330,
          damage: 24,
          heavyDamage: 40,
          heavyCrescent: true,
          doubleRow: phase >= 3
        });
      }
    } else if (b.aiState === 'smash_act') {
      b.aiTimer -= dt;
      const hitX = (b.lockX ?? b.x) + Math.cos(b.strikeAngle) * 44;
      const hitY = (b.lockY ?? b.y) + Math.sin(b.strikeAngle) * 44;
      if (
        tryHitPlayersInShape(
          nctx,
          b,
          50,
          { canParry: true, canShield: true, srcX: hitX, srcY: hitY },
          (p) => isEntityInCircle(p, hitX, hitY, 66)
        )
      ) {
        return;
      }

      if (b.aiTimer <= 0) {
        b.parryable = false;
        b.smashChainsLeft = (b.smashChainsLeft || 1) - 1;
        if (b.smashChainsLeft > 0) {
          const nextTgt = selectBossTarget(nctx, director, b);
          if (nextTgt) {
            b.strikeAngle = Math.atan2(nextTgt.y - b.y, nextTgt.x - b.x);
            b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
          }
          b.aiState = 'smash_windup';
          beginWindup(b, 0.60, 0.35);
        } else {
          director.releaseAttackToken(b);
          b.aiState = 'recover';
          b.aiTimer = phase >= 2 ? 0.74 : 0.82;
          b.attackCooldown = phase >= 3 ? 0.62 : 0.84;
        }
      }
    } else if (b.aiState === 'execute_windup') {
      b.vx = 0;
      b.vy = 0;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (curTarget) {
          const desired = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
          b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 2.8 * stepDt);
          b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
        }
        b.anchorX = b.x;
        b.anchorY = b.y;
      });

      if (lockState.finished) {
        b.unblockableMove = false;
        b.oneShotFlashTimer = 0.28;
        const ax = b.anchorX;
        const ay = b.anchorY;
        nctx.sfx?.bossSlam?.();
        nctx.sfx?.bloodSweep?.();
        nctx.addShake(6);

        tryHitPlayersInShape(
          nctx,
          b,
          100,
          {
            unblockable: true,
            canParry: false,
            canShield: false,
            srcX: ax,
            srcY: ay
          },
          (p) =>
            isEntityInCone(p, ax, ay, b.strikeAngle, 285, Math.PI * 0.5, 5) ||
            isEntityInCircle(p, ax, ay, 56, 5)
        );

        for (let k = 0; k < 5; k++) {
          const ang = b.strikeAngle + (k - 2) * 0.36;
          nctx.state.projectiles.push({
            kind: 'boss_wave',
            shape: 'wave',
            effect: 'unparryable',
            moveType: 'straight',
            tier: 'lethal',
            unblockable: true,
            parryable: false,
            friendly: false,
            owner: b,
            x: ax + Math.cos(ang) * 38,
            y: ay + Math.sin(ang) * 38,
            vx: Math.cos(ang) * 370,
            vy: Math.sin(ang) * 370,
            angle: ang,
            radius: 16,
            damage: 100,
            life: 2.4,
            maxLife: 2.4
          });
        }

        nctx.spawnPixels(
          ax + Math.cos(b.strikeAngle) * 70,
          ay + Math.sin(b.strikeAngle) * 70,
          18,
          '#f0b8ff',
          230
        );
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.88;
        b.attackCooldown = phase >= 3 ? 0.54 : 0.78;
      }
    }
  },
  drawTelegraph(nctx, b, g) {
    const time = nctx.state.time || 0;
    if (b.oneShotFlashTimer > 0) {
      g.save();
      g.translate(Math.round(b.anchorX), Math.round(b.anchorY));
      g.rotate(b.strikeAngle);
      g.fillStyle = 'rgba(245, 200, 255, 0.58)';
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, 285, -Math.PI * 0.5, Math.PI * 0.5);
      g.closePath();
      g.fill();
      g.restore();
    }

    if (b.aiState === 'wall_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawBulletWallTelegraph(g, ox, oy, b.strikeAngle, 12, 46, prog, isLocked);
    } else if (b.aiState === 'leap_crouch' || b.aiState === 'leap_air') {
      const dur = b.aiState === 'leap_air' ? b.leapDuration || 0.72 : b.windupDuration || 0.38;
      const prog =
        b.aiState === 'leap_air'
          ? clamp(1 - b.aiTimer / dur, 0.15, 1)
          : clamp((1 - b.aiTimer / dur) * 0.18, 0.05, 0.18);
      const isLocked = Boolean(b.aiState === 'leap_air' && b.telegraphLocked);
      drawAmberCircleTelegraph(
        g,
        b.leapTargetX,
        b.leapTargetY,
        86,
        prog,
        isLocked,
        (b.phase || 1) >= 2 ? 260 : 215
      );
    } else if (b.aiState === 'smash_windup') {
      const { prog, isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      const hx = Math.round(ox + Math.cos(b.strikeAngle) * 44);
      const hy = Math.round(oy + Math.sin(b.strikeAngle) * 44);
      if (isParryNow) {
        g.save();
        g.fillStyle = 'rgba(125, 244, 255, 0.22)';
        g.beginPath();
        g.arc(hx, hy, Math.round(66 * prog), 0, TAU);
        g.fill();
        g.strokeStyle = '#7df4ff';
        g.lineWidth = 3;
        g.beginPath();
        g.arc(hx, hy, 66, 0, TAU);
        g.stroke();
        g.restore();
      } else {
        drawAmberCircleTelegraph(g, hx, hy, 66, prog, isLocked, 0);
      }
      g.save();
      g.setLineDash([8, 6]);
      g.strokeStyle = isLocked ? '#ffe28a' : '#ff9836';
      g.lineWidth = 2;
      for (const off of [-0.43, 0, 0.43]) {
        const fang = b.strikeAngle + off;
        g.beginPath();
        g.moveTo(hx, hy);
        g.lineTo(
          Math.round(hx + Math.cos(fang) * 215),
          Math.round(hy + Math.sin(fang) * 215)
        );
        g.stroke();
      }
      g.restore();
    } else if (b.aiState === 'execute_windup') {
      const { prog, isLocked } = getWindupTelegraphMeta(b);
      const ax = isLocked ? b.anchorX : b.x;
      const ay = isLocked ? b.anchorY : b.y;
      const pulse = Math.floor(time * 18) % 2 === 0;
      const maxR = 285;

      g.save();
      g.translate(Math.round(ax), Math.round(ay));
      g.rotate(b.strikeAngle);

      g.fillStyle = 'rgba(180, 42, 255, 0.16)';
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, maxR, -Math.PI * 0.5, Math.PI * 0.5);
      g.closePath();
      g.fill();

      g.fillStyle = pulse ? 'rgba(235, 148, 255, 0.34)' : 'rgba(205, 88, 255, 0.26)';
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, Math.max(8, Math.round(maxR * prog)), -Math.PI * 0.5, Math.PI * 0.5);
      g.closePath();
      g.fill();

      g.strokeStyle = pulse ? '#ffffff' : '#d966ff';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, maxR, -Math.PI * 0.5, Math.PI * 0.5);
      g.closePath();
      g.stroke();

      g.beginPath();
      g.arc(0, 0, 56, 0, TAU);
      g.stroke();
      g.restore();

      drawLethalSkullBadge(g, time, ax, ay - 78, '100 · BEHIND!');
    }
  }
};

// 5. THE ECLIPSE SOVEREIGN (boss_sovereign, Wave 50, 4 PHASES: 100% -> 75% -> 50% -> 25% -> 0%)
//    - Orbiting Blood Moons: 2 (P1), 3 (P2), 4 (P3), 4 Overdrive (P4) at orbitRadius: 92px
//    - Signature rotating behaviors: Orbiting-Moon Cross-Spirals + Slow Big Eclipse Orbs,
//      Eclipse Twin-Crescent Shotgun Lunge, Penumbra Gravity Collapse + Expanding Bullet Rings,
//      Eclipse Horizon Bullet Walls-with-Gaps (P2+), plus Lunar Guillotine & Eclipse Supernova
const SOVEREIGN_MOON_ORBIT_R = 92;
const SUPERNOVA_RADIUS = 335;
const SUPERNOVA_SAFE_INNER_R = 88;
const SUPERNOVA_SAFE_OUTER_R = 235;
const SUPERNOVA_SAFE_HALF_ARC = 0.66;
const SUPERNOVA_UMBRA_DIST = 150;
const LUNAR_GUILLOTINE_SPACING = 145;
const LUNAR_GUILLOTINE_HALF_W = 28;

function updateSovereignOrbitingMoons(b, dt) {
  const phase = b.phase || 1;
  const moonCount = phase >= 3 ? 4 : phase === 2 ? 3 : 2;
  const angSpeed = phase >= 4 ? 2.75 : phase === 3 ? 2.35 : phase === 2 ? 2.0 : 1.65;
  b.moonPhase = (b.moonPhase || 0) + dt * angSpeed;
  const moons = [];
  for (let m = 0; m < moonCount; m++) {
    const ang = b.moonPhase + (m * TAU) / moonCount;
    moons.push({
      x: b.x + Math.cos(ang) * SOVEREIGN_MOON_ORBIT_R,
      y: b.y + Math.sin(ang) * SOVEREIGN_MOON_ORBIT_R,
      r: 12,
      angle: ang,
      phase
    });
  }
  b.orbitingMoons = moons;
}

function getLunarGuillotineCorridors(b) {
  const count = b.guillotineCount || ((b.phase || 1) >= 2 ? 4 : 3);
  const ang = b.strikeAngle || 0;
  const nx = -Math.sin(ang);
  const ny = Math.cos(ang);
  const ax = b.anchorX ?? b.x;
  const ay = b.anchorY ?? b.y;
  const corridors = [];

  for (let k = 0; k < count; k++) {
    const off = (k - (count - 1) * 0.5) * LUNAR_GUILLOTINE_SPACING;
    corridors.push({
      ox: ax + nx * off,
      oy: ay + ny * off,
      angle: ang,
      fwdLen: 1100,
      backLen: 1100,
      halfW: LUNAR_GUILLOTINE_HALF_W
    });
  }
  return corridors;
}

function isPointInSupernovaSafeCrescent(px, py, anchorX, anchorY, safeAngle) {
  const dx = px - anchorX;
  const dy = py - anchorY;
  const dist = Math.hypot(dx, dy);
  if (dist < SUPERNOVA_SAFE_INNER_R || dist > SUPERNOVA_SAFE_OUTER_R) return false;
  const angToPlayer = Math.atan2(dy, dx);
  return Math.abs(normAngle(angToPlayer - safeAngle)) <= SUPERNOVA_SAFE_HALF_ARC;
}

function drawEclipseSupernovaTelegraph(g, time, anchorX, anchorY, safeAngle, prog, isFlash = false) {
  const ax = Math.round(anchorX);
  const ay = Math.round(anchorY);
  const pulse = Math.floor(time * 18) % 2 === 0;
  const a0 = safeAngle - SUPERNOVA_SAFE_HALF_ARC;
  const a1 = safeAngle + SUPERNOVA_SAFE_HALF_ARC;

  g.save();
  g.translate(ax, ay);

  if (isFlash) {
    g.fillStyle = 'rgba(245, 200, 255, 0.72)';
    g.beginPath();
    g.arc(0, 0, SUPERNOVA_RADIUS, 0, TAU, false);
    g.moveTo(Math.cos(a1) * SUPERNOVA_SAFE_OUTER_R, Math.sin(a1) * SUPERNOVA_SAFE_OUTER_R);
    g.arc(0, 0, SUPERNOVA_SAFE_OUTER_R, a1, a0, true);
    g.arc(0, 0, SUPERNOVA_SAFE_INNER_R, a0, a1, false);
    g.closePath();
    g.fill();
    g.restore();
    return;
  }

  g.fillStyle = 'rgba(180, 42, 255, 0.16)';
  g.beginPath();
  g.arc(0, 0, SUPERNOVA_RADIUS, 0, TAU, false);
  g.moveTo(Math.cos(a1) * SUPERNOVA_SAFE_OUTER_R, Math.sin(a1) * SUPERNOVA_SAFE_OUTER_R);
  g.arc(0, 0, SUPERNOVA_SAFE_OUTER_R, a1, a0, true);
  g.arc(0, 0, SUPERNOVA_SAFE_INNER_R, a0, a1, false);
  g.closePath();
  g.fill();

  const curR = Math.max(18, Math.round(SUPERNOVA_RADIUS * prog));
  g.fillStyle = pulse ? 'rgba(235, 148, 255, 0.34)' : 'rgba(205, 88, 255, 0.25)';
  g.beginPath();
  g.arc(0, 0, curR, 0, TAU, false);
  if (curR > SUPERNOVA_SAFE_INNER_R) {
    const holeOuter = Math.min(curR, SUPERNOVA_SAFE_OUTER_R);
    g.moveTo(Math.cos(a1) * holeOuter, Math.sin(a1) * holeOuter);
    g.arc(0, 0, holeOuter, a1, a0, true);
    g.arc(0, 0, SUPERNOVA_SAFE_INNER_R, a0, a1, false);
    g.closePath();
  }
  g.fill();

  g.strokeStyle = pulse ? '#ffffff' : '#d966ff';
  g.lineWidth = 3;
  g.beginPath();
  g.arc(0, 0, SUPERNOVA_RADIUS, 0, TAU);
  g.stroke();

  g.setLineDash([10, 8]);
  g.strokeStyle = pulse ? '#d966ff' : '#ffffff';
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(0, 0, SUPERNOVA_RADIUS - 6, 0, TAU);
  g.stroke();

  g.setLineDash([]);
  g.fillStyle = 'rgba(12, 28, 36, 0.42)';
  g.beginPath();
  g.arc(0, 0, SUPERNOVA_SAFE_OUTER_R, a0, a1, false);
  g.arc(0, 0, SUPERNOVA_SAFE_INNER_R, a1, a0, true);
  g.closePath();
  g.fill();

  g.strokeStyle = pulse ? '#7df4ff' : '#7df4a8';
  g.lineWidth = 3;
  g.beginPath();
  g.arc(0, 0, SUPERNOVA_SAFE_OUTER_R, a0, a1, false);
  g.arc(0, 0, SUPERNOVA_SAFE_INNER_R, a1, a0, true);
  g.closePath();
  g.stroke();

  const umx = Math.round(Math.cos(safeAngle) * SUPERNOVA_UMBRA_DIST);
  const umy = Math.round(Math.sin(safeAngle) * SUPERNOVA_UMBRA_DIST);

  g.setLineDash([5, 5]);
  g.strokeStyle = 'rgba(125, 244, 255, 0.55)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(Math.round(Math.cos(a0) * SUPERNOVA_SAFE_OUTER_R), Math.round(Math.sin(a0) * SUPERNOVA_SAFE_OUTER_R));
  g.moveTo(0, 0);
  g.lineTo(Math.round(Math.cos(a1) * SUPERNOVA_SAFE_OUTER_R), Math.round(Math.sin(a1) * SUPERNOVA_SAFE_OUTER_R));
  g.stroke();

  g.setLineDash([]);
  g.fillStyle = pulse ? '#7df4ff' : '#d966ff';
  g.beginPath();
  g.arc(umx, umy, 20, 0, TAU);
  g.fill();

  g.fillStyle = '#07040b';
  g.beginPath();
  g.arc(umx, umy, 16, 0, TAU);
  g.fill();

  g.strokeStyle = '#7df4a8';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(umx, umy, 12, safeAngle - 1.1, safeAngle + 1.1);
  g.stroke();

  g.restore();
}

const bossSovereignHandler = {
  init(_nctx, b) {
    b.phase = 1;
    b.maxPhases = 4;
    b.phaseSpeedMult = 1.0;
    b.moonPhase = 0;
    b._oneShotToggle = 0;
    updateSovereignOrbitingMoons(b, 0);
  },
  update(nctx, b, dt, director) {
    updateSovereignOrbitingMoons(b, dt);

    if (handleCommonStaggerAndRecover(director, b, dt, 'stalk')) return;

    const phase = b.phase || 1;
    const target = selectBossTarget(nctx, director, b);

    if (b.aiState === 'stalk') {
      b.unblockableMove = false;
      if (!target) return;
      const dx = target.x - b.x;
      const dy = target.y - b.y;
      const dist = Math.hypot(dx, dy);
      const toTarget = Math.atan2(dy, dx);
      b.facing = dx >= 0 ? 1 : -1;

      const orbitBias = dist < 150 ? -0.55 : dist > 260 ? 0.95 : 0.35;
      const mx = Math.cos(toTarget) * orbitBias - Math.sin(toTarget) * 0.65 * (b.strafeSeed || 1);
      const my = Math.sin(toTarget) * orbitBias + Math.cos(toTarget) * 0.65 * (b.strafeSeed || 1);
      const len = Math.hypot(mx, my) || 1;
      moveAndSlideEntity(b, (mx / len) * b.speed * dt, (my / len) * b.speed * dt, nctx.arena);

      // Sovereign fires aimed lunar bursts across all 4 phases while orbiting!
      b._sovBurstTimer = (b._sovBurstTimer ?? 1.65) - dt;
      if ((b._sovBurstLeft || 0) > 0) {
        b._sovBurstStep = (b._sovBurstStep || 0) - dt;
        if (b._sovBurstStep <= 0) {
          b._sovBurstStep = 0.10;
          b._sovBurstLeft--;
          const pred = director.predictTargetPos(target, 0.20, nctx.arena, 38);
          const aimAng = Math.atan2(pred.y - b.y, pred.x - b.x);
          emitAimedBurstPellet(nctx.state.projectiles, b, b.x, b.y, aimAng, {
            speed: 355,
            damage: b._sovBurstLeft === 0 && phase >= 2 ? 34 : 24,
            effect: b._sovBurstLeft === 0 && phase >= 2 ? 'slow' : 'parryable',
            moveType: 'accelerating'
          });
        }
      } else if (b._sovBurstTimer <= 0) {
        b._sovBurstTimer = phase >= 4 ? 1.45 : phase === 3 ? 1.70 : 2.05;
        b._sovBurstLeft = phase >= 4 ? 5 : phase >= 2 ? 4 : 3;
        b._sovBurstStep = 0.02;
      }

      if (b.attackCooldown <= 0) {
        director.requestAttackToken(nctx, b, 1.5, true);
        const normalPool =
          phase >= 2
            ? ['wall', 'cross_spiral', 'twin_lunge', 'gravity_collapse']
            : ['cross_spiral', 'twin_lunge'];

        let oneShotChoice = 'lunar_guillotine';
        if (phase >= 3) {
          oneShotChoice =
            (b._oneShotToggle || 0) % 2 === 0 ? 'eclipse_supernova' : 'lunar_guillotine';
        }

        const pick = pickBossMove(b, normalPool, oneShotChoice, null, nctx);

        if (pick === 'eclipse_supernova') {
          b._oneShotToggle = (b._oneShotToggle || 0) + 1;
          warpBossToSpot(
            nctx,
            b,
            nctx.arena.w * 0.5,
            nctx.arena.h * 0.5,
            '#e02443',
            '#d966ff'
          );
          updateSovereignOrbitingMoons(b, 0);
          b.anchorX = b.x;
          b.anchorY = b.y;
          const angToTgt = Math.atan2(target.y - b.y, target.x - b.x);
          b.safeAngle = normAngle(angToTgt + (b.strafeSeed || 1) * 1.12);
          b.strafeSeed = -(b.strafeSeed || 1);
          b._lastOneShotKind = 'supernova';
          b.unblockableMove = true;
          b.aiState = 'supernova_windup';
          nctx.sfx?.oneShotSiren?.();
          beginWindup(b, 0.92, 0.44);
        } else if (pick === 'lunar_guillotine') {
          if (phase >= 3) b._oneShotToggle = (b._oneShotToggle || 0) + 1;
          b.guillotineCount = phase >= 2 ? 4 : 3;
          b.strikeAngle = toTarget;
          const nx = -Math.sin(toTarget);
          const ny = Math.cos(toTarget);
          const laneShift =
            b.guillotineCount === 4 ? (b.strafeSeed || 1) * (LUNAR_GUILLOTINE_SPACING * 0.5) : 0;
          const pad = (nctx.arena.wallPad ?? 56) + 90;
          b.anchorX = clamp(target.x + nx * laneShift, pad, nctx.arena.w - pad);
          b.anchorY = clamp(target.y + ny * laneShift, pad, nctx.arena.h - pad);
          b._lastOneShotKind = 'guillotine_grid';
          b.unblockableMove = true;
          b.aiState = 'guillotine_grid_windup';
          nctx.sfx?.oneShotSiren?.();
          beginWindup(b, 0.88, 0.42);
        } else if (pick === 'wall') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'wall_windup';
          b.strikeAngle = toTarget;
          b.chainsLeft = phase >= 4 ? 3 : 2;
          beginWindup(b, 0.54, 0.30);
        } else if (pick === 'cross_spiral') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'cross_spiral_act';
          b.aiTimer = phase >= 4 ? 1.85 : phase === 3 ? 1.72 : phase === 2 ? 1.58 : 1.45;
          b.curtainTick = 0.08;
          b.boltTick = 0;
          b.curtainAngle = toTarget;
        } else if (pick === 'gravity_collapse') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'collapse_windup';
          beginWindup(b, 0.78, 0.40);
        } else {
          const flankAng = toTarget + Math.PI + (b.strafeSeed || 1) * 0.65;
          b.strafeSeed = -(b.strafeSeed || 1);
          warpBossToSpot(
            nctx,
            b,
            target.x + Math.cos(flankAng) * 86,
            target.y + Math.sin(flankAng) * 86,
            '#e02443',
            '#c79bff'
          );
          updateSovereignOrbitingMoons(b, 0);
          b.strikeAngle = Math.atan2(target.y - b.y, target.x - b.x);
          b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
          b.aiState = 'lunge_windup';
          beginWindup(b, 0.66, 0.35);
        }
      }
    } else if (b.aiState === 'wall_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const desired = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 3.6 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      if (lockState.finished) {
        b.aiState = 'wall_act';
        b.aiTimer = phase >= 4 ? 1.05 : 0.74;
        b.boltTick = 0;
        b.curtainTick = 0;
      }
    } else if (b.aiState === 'wall_act') {
      b.aiTimer -= dt;
      b.curtainTick -= dt;
      if (b.curtainTick <= 0 && b.chainsLeft > 0) {
        b.curtainTick = 0.38;
        const waveIdx = (b.boltTick = (b.boltTick || 0) + 1);
        b.chainsLeft--;
        const slots = 12;
        const gapSlot = computeBossWallGapSlot(b, slots, waveIdx);
        emitBulletWallWithGaps(
          nctx.state.projectiles,
          b,
          b.lockX ?? b.x,
          b.lockY ?? b.y,
          b.strikeAngle,
          nctx.arena,
          {
            slots,
            spacing: 46,
            gapSlot,
            secondGapSlot: phase >= 4 ? (gapSlot + 6) % slots : -999,
            gapWidthSlots: 2,
            speed: phase >= 4 ? 245 : 225,
            damage: 36,
            effect: phase >= 4 ? 'unparryable' : 'damage',
            unblockable: phase >= 4
          }
        );
        nctx.sfx?.slash?.(2, 1.05);
      }
      if (b.aiTimer <= 0 && b.chainsLeft <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.64;
        b.attackCooldown = phase >= 4 ? 0.44 : 0.64;
      }
    } else if (b.aiState === 'cross_spiral_act') {
      b.aiTimer -= dt;
      b.curtainTick -= dt;
      if (target) b.facing = target.x >= b.x ? 1 : -1;

      if (b.curtainTick <= 0) {
        b.curtainTick = phase >= 4 ? 0.19 : phase >= 3 ? 0.22 : 0.26;
        b.curtainAngle += 0.32;
        b.boltTick = (b.boltTick || 0) + 1;
        nctx.sfx?.slash?.(2, 0.96);

        const moons = Array.isArray(b.orbitingMoons) ? b.orbitingMoons : [];
        const emitAmber = b.boltTick % 2 === 0;
        for (let m = 0; m < moons.length; m++) {
          const moon = moons[m];
          const outAng = moon.angle + b.curtainAngle * 0.35;
          nctx.state.projectiles.push({
            kind: 'orb',
            subKind: 'boss_hex_sigil',
            shape: 'spiral',
            effect: 'parryable',
            moveType: 'curve',
            parryable: true,
            tier: 'standard',
            friendly: false,
            owner: b,
            x: moon.x,
            y: moon.y,
            vx: Math.cos(outAng) * 275,
            vy: Math.sin(outAng) * 275,
            angle: outAng,
            curveRate: 0.34,
            radius: 9,
            damage: 24,
            life: 3.1,
            maxLife: 3.1
          });

          if (emitAmber) {
            const counterAng = moon.angle - b.curtainAngle * 0.35 + 0.42;
            nctx.state.projectiles.push({
              kind: 'boss_wave',
              subKind: 'boss_crescent',
              shape: 'spiral',
              effect: 'slow',
              moveType: 'curve',
              parryable: false,
              tier: 'heavy',
              friendly: false,
              owner: b,
              x: moon.x,
              y: moon.y,
              vx: Math.cos(counterAng) * 240,
              vy: Math.sin(counterAng) * 240,
              angle: counterAng,
              curveRate: -0.28,
              radius: 13,
              damage: 40,
              life: 3.0,
              maxLife: 3.0
            });
          }
        }

        if (b.boltTick === 1 || (phase >= 3 && b.boltTick === 4)) {
          const aimAng = target ? Math.atan2(target.y - b.y, target.x - b.x) : b.curtainAngle;
          emitSlowBigOrbs(nctx.state.projectiles, b, b.x, b.y, aimAng, {
            count: phase >= 4 ? 4 : phase >= 3 ? 2 : 1,
            radial: phase >= 4,
            spreadAngle: 0.68,
            speed: 140,
            damage: 50,
            effect: 'slow',
            shape: 'homing',
            moveType: 'homing',
            homingRate: 0.55
          });
        }
      }

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.64;
        b.attackCooldown = phase >= 4 ? 0.44 : phase >= 3 ? 0.50 : 0.68;
      }
    } else if (b.aiState === 'lunge_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.12, nctx.arena, 38);
        const desired = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 4.2 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'lunge_act';
        b.aiTimer = 0.18;
        b.parryable = true;
        b.vx = Math.cos(b.strikeAngle) * 520;
        b.vy = Math.sin(b.strikeAngle) * 520;
        nctx.sfx?.slash?.(3, 1.16);

        const ox = b.lockX ?? b.x;
        const oy = b.lockY ?? b.y;
        emitShotgunFan(nctx.state.projectiles, b, ox, oy, b.strikeAngle, {
          count: phase >= 3 ? 7 : 5,
          spreadAngle: phase >= 3 ? 1.18 : 0.96,
          speed: 345,
          damage: 25,
          heavyDamage: 45,
          heavyCrescent: true,
          doubleRow: phase >= 3
        });
      }
    } else if (b.aiState === 'lunge_act') {
      b.aiTimer -= dt;
      if (
        tryHitPlayersInShape(
          nctx,
          b,
          32,
          { canParry: true, canShield: true, srcX: b.lockX, srcY: b.lockY },
          (p) =>
            isEntityInCone(p, b.lockX, b.lockY, b.strikeAngle, 136, 0.88) ||
            isEntityInCone(p, b.x, b.y, b.strikeAngle, 86, 0.88)
        )
      ) {
        return;
      }

      if (b.aiTimer <= 0) {
        b.parryable = false;
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.60;
        b.attackCooldown = phase >= 4 ? 0.44 : phase >= 3 ? 0.50 : 0.68;
      }
    } else if (b.aiState === 'collapse_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, () => {
        if (target) b.facing = target.x >= b.x ? 1 : -1;
      });
      b.parryable = false;

      if (lockState.finished) {
        b.aiState = 'collapse_strike';
        b.aiTimer = 0.18;
        nctx.sfx?.bossSlam?.();
        nctx.addShake(5);
        spawnCoopShockwave(nctx, b, b.lockX, b.lockY, 135, 275, 45, '#ff9836', 0.46);
        emitBulletRing(nctx.state.projectiles, b, b.lockX, b.lockY, {
          count: phase >= 4 ? 16 : 14,
          baseAngle: (b.moveCounter || 0) * 0.3,
          speed: 245,
          heavySpeed: 215,
          damage: 24,
          heavyDamage: 38,
          heavyEffect: 'poison',
          shape: 'wave',
          moveType: 'sine',
          sineAmp: 26,
          sineFreq: 6.0,
          heavyEvery: 2
        });
      }
    } else if (b.aiState === 'collapse_strike') {
      b.aiTimer -= dt;
      tryHitPlayersInShape(
        nctx,
        b,
        50,
        { canParry: false, canShield: true, srcX: b.lockX, srcY: b.lockY },
        (p) => isEntityInRing(p, b.lockX, b.lockY, 135, 285)
      );

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.66;
        b.attackCooldown = phase >= 4 ? 0.46 : 0.68;
      }
    } else if (b.aiState === 'guillotine_grid_windup') {
      b.vx = 0;
      b.vy = 0;
      const pad = (nctx.arena.wallPad ?? 56) + 90;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const desiredAng = Math.atan2(curTarget.y - b.y, curTarget.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desiredAng, 2.4 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
        const nx = -Math.sin(b.strikeAngle);
        const ny = Math.cos(b.strikeAngle);
        const count = b.guillotineCount || (phase >= 2 ? 4 : 3);
        const laneShift =
          count === 4 ? (b.strafeSeed || 1) * (LUNAR_GUILLOTINE_SPACING * 0.5) : 0;
        b.anchorX = lerp(
          b.anchorX,
          clamp(curTarget.x + nx * laneShift, pad, nctx.arena.w - pad),
          stepDt * 4.0
        );
        b.anchorY = lerp(
          b.anchorY,
          clamp(curTarget.y + ny * laneShift, pad, nctx.arena.h - pad),
          stepDt * 4.0
        );
      });

      if (lockState.finished) {
        b.unblockableMove = false;
        b._lastOneShotKind = 'guillotine_grid';
        b.oneShotFlashTimer = 0.28;
        nctx.sfx?.bossSlam?.();
        nctx.sfx?.slash?.(3, 1.32);
        nctx.addShake(6);

        const corridors = getLunarGuillotineCorridors(b);
        for (const c of corridors) {
          for (let d = -360; d <= 360; d += 90) {
            nctx.spawnPixels(
              c.ox + Math.cos(c.angle) * d,
              c.oy + Math.sin(c.angle) * d,
              3,
              '#f0b8ff',
              175
            );
          }
        }

        tryHitPlayersInShape(
          nctx,
          b,
          100,
          {
            unblockable: true,
            canParry: false,
            canShield: false,
            srcX: b.anchorX,
            srcY: b.anchorY
          },
          (p) =>
            corridors.some((c) =>
              isEntityInOrientedBox(p, c.ox, c.oy, c.angle, c.fwdLen, c.halfW, c.backLen, 5)
            )
        );

        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.86;
        b.attackCooldown = phase >= 4 ? 0.48 : 0.72;
      }
    } else if (b.aiState === 'supernova_windup') {
      b.vx = 0;
      b.vy = 0;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        if (typeof b.anchorX !== 'number') b.anchorX = b.x;
        if (typeof b.anchorY !== 'number') b.anchorY = b.y;
        b.safeAngle = normAngle((b.safeAngle || 0) + 0.18 * stepDt);
        b.facing = Math.cos(b.safeAngle) >= 0 ? 1 : -1;
      });

      if (lockState.finished) {
        b.unblockableMove = false;
        b._lastOneShotKind = 'supernova';
        b.oneShotFlashTimer = 0.30;
        const ax = b.anchorX ?? b.x;
        const ay = b.anchorY ?? b.y;
        const safeAng = b.safeAngle || 0;

        nctx.sfx?.bossSlam?.();
        nctx.sfx?.explode?.();
        nctx.sfx?.bloodSweep?.();
        nctx.addShake(6);

        for (let k = 0; k < 16; k++) {
          const ang = (k * TAU) / 16;
          if (Math.abs(normAngle(ang - safeAng)) > SUPERNOVA_SAFE_HALF_ARC) {
            nctx.spawnPixels(
              ax + Math.cos(ang) * 195,
              ay + Math.sin(ang) * 195,
              4,
              '#f0b8ff',
              220
            );
          }
        }

        tryHitPlayersInShape(
          nctx,
          b,
          100,
          {
            unblockable: true,
            canParry: false,
            canShield: false,
            srcX: ax,
            srcY: ay
          },
          (p) => {
            const dist = Math.hypot(p.x - ax, p.y - ay);
            if (dist > SUPERNOVA_RADIUS) return false;
            return !isPointInSupernovaSafeCrescent(p.x, p.y, ax, ay, safeAng);
          }
        );

        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.88;
        b.attackCooldown = phase >= 4 ? 0.50 : 0.74;
      }
    }
  },
  drawTelegraph(nctx, b, g) {
    const time = nctx.state.time || 0;
    if (b.oneShotFlashTimer > 0) {
      if (b._lastOneShotKind === 'supernova') {
        drawEclipseSupernovaTelegraph(
          g,
          time,
          b.anchorX ?? b.x,
          b.anchorY ?? b.y,
          b.safeAngle || 0,
          1,
          true
        );
      } else {
        const corridors = getLunarGuillotineCorridors(b);
        for (const c of corridors) {
          drawVioletCorridor(g, time, c.ox, c.oy, c.angle, c.fwdLen, c.backLen, c.halfW, 1, true);
        }
      }
    }

    if (b.aiState === 'wall_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawBulletWallTelegraph(g, ox, oy, b.strikeAngle, 12, 46, prog, isLocked);
    } else if (b.aiState === 'lunge_windup') {
      const { prog, isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      drawConeTelegraph(g, ox, oy, b.strikeAngle, 136, 0.88, prog, isLocked, isParryNow);
    } else if (b.aiState === 'collapse_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawAmberAnnularTelegraph(g, ox, oy, 135, 285, prog, isLocked);
    } else if (b.aiState === 'guillotine_grid_windup') {
      const { prog } = getWindupTelegraphMeta(b);
      const corridors = getLunarGuillotineCorridors(b);
      for (const c of corridors) {
        drawVioletCorridor(
          g,
          time,
          c.ox,
          c.oy,
          c.angle,
          c.fwdLen,
          c.backLen,
          c.halfW,
          prog,
          false
        );
      }
      drawLethalSkullBadge(g, time, b.anchorX, b.anchorY - 58, '100 · DODGE');
    } else if (b.aiState === 'supernova_windup') {
      const { prog } = getWindupTelegraphMeta(b);
      const ax = b.anchorX ?? b.x;
      const ay = b.anchorY ?? b.y;
      drawEclipseSupernovaTelegraph(g, time, ax, ay, b.safeAngle || 0, prog, false);
      drawLethalSkullBadge(g, time, ax, ay - 76, '100 · CRESCENT');
    }
  }
};

// ============================================================================
// 11E. 5 DISTINCT MID-BOSS WARDENS (WARDEN_IDS)
// ============================================================================

// 1. THE OSSUARY GATEKEEPER (midboss_gatekeeper, baseHp: 560)
//    - Frontal portcullis greatshield (±65°, 1.25x flank/rear backstab; freezes guardAngle on attack/recover/stagger)
//    - Siege Portcullis Charge (50 HP Bold Amber OBB 230x48px, lockDuration: 0.38s, -45 pillar-crash stun for 2.1s)
//    - Ossuary Quake Slam (45 HP 84px Amber slam + 40 HP shockwave + 6-way 22 HP bone orbs, lockDuration: 0.38s)
//    - 2-Beat Shield Bash (28 HP parryable 86x48px, lock: 0.34s) -> Overhead Maul (48 HP Amber 74px, lock: 0.36s)
const GATEKEEPER_SHIELD_TURN_RATE = 2.8;
const GATEKEEPER_MAUL_OFFSET = 42;
const GATEKEEPER_MAUL_RADIUS = 74;

const midbossGatekeeperHandler = {
  init(nctx, b) {
    b.bullCharger = true;
    b.frontalShieldHalfArc = (65 * Math.PI) / 180;
    b.backstabMult = 1.25;
    b.parryStaggerDuration = 2.1;
    const tgt = getLivingPlayers(nctx)[0];
    if (tgt) {
      b.guardAngle = Math.atan2(tgt.y - b.y, tgt.x - b.x);
      b.facing = Math.cos(b.guardAngle) >= 0 ? 1 : -1;
    }
  },
  update(nctx, b, dt, director) {
    // guardAngle remains 100% frozen during stagger & recover!
    if (handleCommonStaggerAndRecover(director, b, dt, 'stalk')) return;

    const target = selectBossTarget(nctx, director, b);

    if (b.aiState === 'stalk') {
      if (!target) return;
      const dx = target.x - b.x;
      const dy = target.y - b.y;
      const dist = Math.hypot(dx, dy);
      const toTarget = Math.atan2(dy, dx);

      b.guardAngle = rotateAngleToward(b.guardAngle, toTarget, GATEKEEPER_SHIELD_TURN_RATE * dt);
      b.facing = Math.cos(b.guardAngle) >= 0 ? 1 : -1;
      stepTowardPoint(b, target.x, target.y, b.speed, dt, nctx.arena);

      if (b.attackCooldown <= 0) {
        if (!b.pendingAttack) {
          b.pendingAttack = pickBossMove(
            b,
            ['charge', 'quake', 'combo'],
            null,
            dist > 225 ? 'charge' : null
          );
        }
        const pick = b.pendingAttack;
        const commitDist = pick === 'combo' ? 56 : pick === 'quake' ? 80 : 150;
        if (dist > commitDist) {
          stepDirectApproach(nctx, b, target, commitDist, b.speed * 1.15, dt);
          return;
        }

        b.pendingAttack = '';
        director.requestAttackToken(nctx, b, 1.5, true);
        // Align and freeze guardAngle at move commitment!
        b.guardAngle = toTarget;
        b.strikeAngle = b.guardAngle;
        b.facing = Math.cos(b.guardAngle) >= 0 ? 1 : -1;

        if (pick === 'charge') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'charge_windup';
          b.chargeOriginX = b.x;
          b.chargeOriginY = b.y;
          beginWindup(b, 0.76, 0.38);
        } else if (pick === 'quake') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'quake_windup';
          beginWindup(b, 0.74, 0.38);
        } else {
          b.aiState = 'bash_windup';
          beginWindup(b, 0.56, 0.34);
        }
      }
    } else if (b.aiState === 'charge_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      // guardAngle stays frozen throughout windup; strikeAngle matches frozen shield front!
      const lockState = updateWindupLock(b, dt, () => {
        b.strikeAngle = b.guardAngle;
        b.chargeOriginX = b.x;
        b.chargeOriginY = b.y;
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'charge_act';
        b.aiTimer = 0.28;
        b.parryable = true;
        b.isBullCharging = true;
        b.vx = Math.cos(b.strikeAngle) * 690;
        b.vy = Math.sin(b.strikeAngle) * 690;
        nctx.sfx?.dash?.();
      }
    } else if (b.aiState === 'charge_act') {
      b.aiTimer -= dt;
      b.isBullCharging = true;
      b.vx = Math.cos(b.strikeAngle) * 690;
      b.vy = Math.sin(b.strikeAngle) * 690;

      const traveled = Math.hypot(b.x - b.lockX, b.y - b.lockY);
      const currentReach = clamp(traveled + 28, 28, 230);
      if (
        tryHitPlayersInShape(nctx, b, 22, { canParry: true, canShield: true }, (p) =>
          isEntityInOrientedBox(p, b.lockX, b.lockY, b.strikeAngle, currentReach, 24, 8)
        )
      ) {
        b.isBullCharging = false;
        return;
      }

      if (b.aiTimer <= 0) {
        b.parryable = false;
        b.isBullCharging = false;
        b.vx *= 0.24;
        b.vy *= 0.24;
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.64;
        b.attackCooldown = b.enraged ? 0.72 : 1.05;
      }
    } else if (b.aiState === 'quake_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      b.parryable = false;
      const lockState = updateWindupLock(b, dt, () => {
        b.strikeAngle = b.guardAngle;
      });

      if (lockState.finished) {
        b.aiState = 'quake_strike';
        b.aiTimer = 0.18;
        nctx.sfx?.bossSlam?.();
        nctx.addShake(4.8);
        nctx.spawnPixels(b.lockX, b.lockY, 12, '#ff9836', 180);

        spawnCoopShockwave(
          nctx,
          b,
          b.lockX,
          b.lockY,
          30,
          b.enraged ? 215 : 190,
          15,
          '#ff9836',
          0.46
        );

        const ringCount = b.enraged ? 8 : 6;
        for (let k = 0; k < ringCount; k++) {
          const ang = b.guardAngle + (k * TAU) / ringCount;
          const isRic = Boolean(b.enraged && k % 2 === 1);
          nctx.state.projectiles.push({
            kind: 'orb',
            subKind: isRic ? 'ricochet_shard' : 'boss_orb',
            shape: isRic ? 'shard' : 'wave',
            effect: 'parryable',
            moveType: 'straight',
            parryable: true,
            tier: 'standard',
            friendly: false,
            owner: b,
            bounces: isRic ? 1 : 0,
            x: b.lockX + Math.cos(ang) * 24,
            y: b.lockY + Math.sin(ang) * 24,
            vx: Math.cos(ang) * 255,
            vy: Math.sin(ang) * 255,
            angle: ang,
            radius: 8,
            damage: 12,
            life: isRic ? 3.0 : 2.6,
            maxLife: isRic ? 3.0 : 2.6
          });
        }
      }
    } else if (b.aiState === 'quake_strike') {
      b.aiTimer -= dt;
      tryHitPlayersInShape(
        nctx,
        b,
        18,
        { canParry: false, canShield: true, srcX: b.lockX, srcY: b.lockY },
        (p) => isEntityInCircle(p, b.lockX, b.lockY, 84)
      );

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.62;
        b.attackCooldown = b.enraged ? 0.72 : 1.05;
      }
    } else if (b.aiState === 'bash_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, () => {
        b.strikeAngle = b.guardAngle;
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'bash_strike';
        b.aiTimer = 0.16;
        b.parryable = true;
        b.vx = Math.cos(b.strikeAngle) * 350;
        b.vy = Math.sin(b.strikeAngle) * 350;
        nctx.sfx?.shieldBlock?.(false);
      }
    } else if (b.aiState === 'bash_strike') {
      b.aiTimer -= dt;
      if (
        tryHitPlayersInShape(
          nctx,
          b,
          12,
          { canParry: true, canShield: true, srcX: b.lockX, srcY: b.lockY },
          (p) =>
            isEntityInOrientedBox(p, b.lockX, b.lockY, b.strikeAngle, 86, 24, 6) ||
            isEntityInOrientedBox(p, b.x, b.y, b.strikeAngle, 60, 24, 12)
        )
      ) {
        return;
      }

      if (b.aiTimer <= 0) {
        b.parryable = false;
        nctx.sfx?.heavyWarn?.();
        b.aiState = 'maul_windup';
        beginWindup(b, 0.66, 0.36);
      }
    } else if (b.aiState === 'maul_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      b.parryable = false;
      // guardAngle remains frozen along Beat 1's shield face!
      const lockState = updateWindupLock(b, dt, () => {
        b.strikeAngle = b.guardAngle;
      });

      if (lockState.finished) {
        b.aiState = 'maul_strike';
        b.aiTimer = 0.18;
        const cx = b.lockX + Math.cos(b.strikeAngle) * GATEKEEPER_MAUL_OFFSET;
        const cy = b.lockY + Math.sin(b.strikeAngle) * GATEKEEPER_MAUL_OFFSET;
        nctx.sfx?.bossSlam?.();
        nctx.addShake(4.4);
        nctx.spawnPixels(cx, cy, 12, '#ff9836', 175);
      }
    } else if (b.aiState === 'maul_strike') {
      b.aiTimer -= dt;
      const cx = b.lockX + Math.cos(b.strikeAngle) * GATEKEEPER_MAUL_OFFSET;
      const cy = b.lockY + Math.sin(b.strikeAngle) * GATEKEEPER_MAUL_OFFSET;
      tryHitPlayersInShape(
        nctx,
        b,
        18,
        { canParry: false, canShield: true, srcX: cx, srcY: cy },
        (p) => isEntityInCircle(p, cx, cy, GATEKEEPER_MAUL_RADIUS)
      );

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.62;
        b.attackCooldown = b.enraged ? 0.74 : 1.05;
      }
    }
  },
  drawTelegraph(_nctx, b, g) {
    if (b.aiState === 'charge_windup') {
      const { prog, isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      drawAmberDoubleObbTelegraph(g, ox, oy, b.strikeAngle, 230, 24, prog, isLocked, isParryNow);
    } else if (b.aiState === 'quake_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawAmberCircleTelegraph(g, ox, oy, 84, prog, isLocked, b.enraged ? 215 : 190);
    } else if (b.aiState === 'bash_windup') {
      const { prog, isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      drawParryBoxTelegraph(g, ox, oy, b.strikeAngle, 86, 24, prog, isLocked, isParryNow);
    } else if (b.aiState === 'maul_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      const cx = ox + Math.cos(b.strikeAngle) * GATEKEEPER_MAUL_OFFSET;
      const cy = oy + Math.sin(b.strikeAngle) * GATEKEEPER_MAUL_OFFSET;
      drawAmberCircleTelegraph(g, cx, cy, GATEKEEPER_MAUL_RADIUS, prog, isLocked, 0);
    }
  }
};

// 2. THE SANGUINE PRIOR (midboss_prior, baseHp: 540)
//    - Channels High Crimson Tethers to up to 2 nearby non-chanter allies (+25% speed, 25% DR;
//      staggering or slaying Prior shatters tethers w/ tetherShatter() + -25 backlash + 1.1s stagger)
//    - Chalice Cross-Rosary (rotating 4-arm alternating 22 HP crimson / 42 HP amber blood-orb cross)
//    - Sanguine Benediction Ring (45 HP Bold Amber annular ring 68..185px w/ safe 68px inner eye, lockDuration: 0.40s)
//    - Martyr Blood-Boil Mortars (3-4 predictive 45 HP mortars targeting living players, lockDuration: 0.36s)
const midbossPriorHandler = {
  init(_nctx, b) {
    b.tetherTargets = [];
    b.mortarTargets = [];
  },
  update(nctx, b, dt, director) {
    if (b.aiState === 'stagger') {
      if (
        (Array.isArray(b.tetherTargets) && b.tetherTargets.length > 0) ||
        b.tetherTarget
      ) {
        shatterBloodTethers(nctx, b);
      }
    } else {
      refreshChanterTether(nctx, b, 0);
    }

    if (handleCommonStaggerAndRecover(director, b, dt, 'stalk')) return;

    const target = selectBossTarget(nctx, director, b);

    if (b.aiState === 'stalk') {
      if (!target) return;
      const dx = target.x - b.x;
      const dy = target.y - b.y;
      const dist = Math.hypot(dx, dy);
      const toTarget = Math.atan2(dy, dx);
      b.facing = dx >= 0 ? 1 : -1;

      const rearPos = computeChanterRearGuardPos(nctx, director, b, target);
      stepTowardPoint(b, rearPos.x, rearPos.y, b.speed, dt, nctx.arena);

      if (b.attackCooldown <= 0) {
        director.requestAttackToken(nctx, b, 1.5, true);
        const priorPool = dist <= 170 ? ['rosary', 'benediction', 'mortars'] : ['rosary', 'mortars'];
        const pick = pickBossMove(
          b,
          priorPool,
          null,
          dist <= 165 ? 'benediction' : null
        );

        if (pick === 'rosary') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'rosary_act';
          b.aiTimer = b.enraged ? 1.55 : 1.35;
          b.curtainTick = 0.06;
          b.boltTick = 0;
          b.curtainAngle = toTarget;
        } else if (pick === 'benediction') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'ring_windup';
          beginWindup(b, 0.78, 0.40);
        } else {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'mortar_windup';
          b._frozenMortarTargets = null;
          b.mortarTargets = computeDistributedMortarTargets(
            nctx,
            director,
            b,
            b.enraged ? 4 : 3,
            0.38,
            84
          );
          beginWindup(b, 0.70, 0.36);
        }
      }
    } else if (b.aiState === 'rosary_act') {
      b.aiTimer -= dt;
      b.curtainTick -= dt;
      if (target) b.facing = target.x >= b.x ? 1 : -1;

      if (b.curtainTick <= 0) {
        b.curtainTick = b.enraged ? 0.22 : 0.26;
        b.boltTick = ((b.boltTick || 0) + 1) % 2;
        nctx.sfx?.slash?.(1, 0.95);
        for (let k = 0; k < 4; k++) {
          const ang = b.curtainAngle + (k * TAU) / 4;
          const isAmber = (k + b.boltTick) % 2 === 0;
          nctx.state.projectiles.push({
            kind: 'orb',
            subKind: 'boss_hex_sigil',
            shape: 'spiral',
            effect: isAmber ? 'slow' : 'parryable',
            moveType: 'curve',
            parryable: !isAmber,
            curveRate: isAmber ? -0.18 : 0.22,
            tier: isAmber ? 'heavy' : 'standard',
            friendly: false,
            owner: b,
            x: b.x + Math.cos(ang) * 24,
            y: b.y + Math.sin(ang) * 24,
            vx: Math.cos(ang) * (isAmber ? 255 : 295),
            vy: Math.sin(ang) * (isAmber ? 255 : 295),
            angle: ang,
            radius: isAmber ? 13 : 8,
            damage: isAmber ? 38 : 22,
            life: 3.1,
            maxLife: 3.1
          });
        }
        b.curtainAngle += 0.30;
      }

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.56;
        b.attackCooldown = b.enraged ? 0.65 : 0.92;
      }
    } else if (b.aiState === 'ring_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      b.parryable = false;
      const lockState = updateWindupLock(b, dt, () => {
        if (target) b.facing = target.x >= b.x ? 1 : -1;
      });

      if (lockState.finished) {
        b.aiState = 'ring_strike';
        b.aiTimer = 0.18;
        nctx.sfx?.bloodSweep?.();
        nctx.addShake(4.2);
      }
    } else if (b.aiState === 'ring_strike') {
      b.aiTimer -= dt;
      tryHitPlayersInShape(
        nctx,
        b,
        45,
        { canParry: false, canShield: true, srcX: b.lockX, srcY: b.lockY },
        (p) => isEntityInRing(p, b.lockX, b.lockY, 68, 185)
      );

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.58;
        b.attackCooldown = b.enraged ? 0.65 : 0.92;
      }
    } else if (b.aiState === 'mortar_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const count = b.enraged ? 4 : 3;
      const lockState = updateWindupLock(
        b,
        dt,
        () => {
          b.mortarTargets = computeDistributedMortarTargets(
            nctx,
            director,
            b,
            count,
            0.38,
            84
          );
          if (target) b.facing = target.x >= b.x ? 1 : -1;
        },
        () => {
          b._frozenMortarTargets = (b.mortarTargets || []).map((pt) => ({
            x: pt.x,
            y: pt.y
          }));
        }
      );

      if (b.telegraphLocked && Array.isArray(b._frozenMortarTargets)) {
        b.mortarTargets = b._frozenMortarTargets;
      }

      if (lockState.finished) {
        const launchList =
          Array.isArray(b._frozenMortarTargets) && b._frozenMortarTargets.length > 0
            ? b._frozenMortarTargets
            : b.mortarTargets || [];

        for (let k = 0; k < launchList.length; k++) {
          const pt = launchList[k];
          nctx.state.mortars.push({
            startX: b.x,
            startY: b.y - 18,
            x: b.x,
            y: b.y - 18,
            targetX: pt.x,
            targetY: pt.y,
            z: 18,
            elapsed: -k * 0.08,
            duration: 0.86,
            blastRadius: 62,
            playerDamage: 45,
            enemyDamage: 0,
            hazardRadius: 46,
            hazardLife: 2.0,
            tickDamage: 10,
            owner: b,
            droppedOnDeath: false
          });
        }

        nctx.sfx?.slash?.(1, 0.94);
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.60;
        b.attackCooldown = b.enraged ? 0.68 : 0.95;
      }
    }
  },
  drawTelegraph(_nctx, b, g) {
    if (b.aiState === 'ring_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawAmberAnnularTelegraph(g, ox, oy, 68, 185, prog, isLocked);
    } else if (b.aiState === 'mortar_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawLockedMortarReticles(g, ox, oy, b.mortarTargets, 62, prog, isLocked);
    }
  }
};

// 3. THE ASHEN SENTINELS (midboss_sentinels, Synchronized Duo, baseHp: 340 each = 680 duo)
//    - Auto-spawns alpha & beta ±52px apart w/ shared duoGroupId & linked duoPartner
//    - Twin Scissor X-Lunge (simultaneous intersecting 45 HP Amber / 28 HP parryable 220x40px OBBs, lock: 0.38s)
//    - Pincer Donut & Pike (one casts 75..175px 45 HP Amber annular ring while partner thrusts 28 HP 170x32px pike, lock: 0.36s)
//    - Avenging Synchrony (when partner dies, survivor gains +24% speed & emits 4 diagonal 24 HP orbs after every lunge)
//    - Drops livingOrPartyCount +25 HP vials ONLY when the final surviving Sentinel of duoGroupId dies
function getLivingSentinelPartner(nctx, b) {
  if (b.duoPartner && !b.duoPartner.dead && b.duoPartner.hp > 0) {
    return b.duoPartner;
  }
  for (const o of nctx.state.enemies) {
    if (
      o &&
      o !== b &&
      !o.dead &&
      o.hp > 0 &&
      o.type === 'midboss_sentinels' &&
      b.duoGroupId &&
      o.duoGroupId === b.duoGroupId
    ) {
      b.duoPartner = o;
      o.duoPartner = b;
      return o;
    }
  }
  return null;
}

function activateSentinelAvenging(nctx, survivor) {
  if (!survivor || survivor.avenging || survivor.dead || survivor.hp <= 0) return;
  survivor.avenging = true;
  survivor.avengingSpeedMult = 1.24;
  survivor.speed = computeEffectiveEnemySpeed(survivor, Boolean(survivor.chanterTethered));
  nctx.sfx?.bloodSweep?.();
  nctx.addShake(4.5);
  nctx.spawnPixels(survivor.x, survivor.y - 14, 14, '#ff4f6d', 185);
  nctx.state.shockwaves.push({
    x: survivor.x,
    y: survivor.y,
    r: 18,
    curR: 18,
    maxR: 165,
    color: '#ff4f6d',
    width: 3,
    life: 0.36,
    maxLife: 0.36,
    friendly: true
  });
}

function emitAvengingDiagonalOrbs(nctx, b) {
  if (!b.avenging) return;
  for (let k = 0; k < 4; k++) {
    const ang = Math.PI * 0.25 + (k * TAU) / 4;
    nctx.state.projectiles.push({
      kind: 'orb',
      shape: 'wave',
      effect: 'parryable',
      moveType: 'straight',
      parryable: true,
      tier: 'standard',
      friendly: false,
      owner: b,
      x: b.x + Math.cos(ang) * 20,
      y: b.y + Math.sin(ang) * 20,
      vx: Math.cos(ang) * 275,
      vy: Math.sin(ang) * 275,
      angle: ang,
      radius: 8,
      damage: 24,
      life: 2.4,
      maxLife: 2.4
    });
  }
  nctx.spawnPixels(b.x, b.y - 10, 8, '#ff4f6d', 150);
}

const midbossSentinelsHandler = {
  init(_nctx, b, opts = {}) {
    if (!b.sentinelRole) {
      b.sentinelRole = opts._isDuoPartner ? 'beta' : 'alpha';
    }
    b._heavyScissorRole = b.sentinelRole === 'alpha';
  },
  onDeath(nctx, b) {
    const survivor = getLivingSentinelPartner(nctx, b);
    if (survivor) {
      activateSentinelAvenging(nctx, survivor);
    }
  },
  update(nctx, b, dt, director) {
    const partner = getLivingSentinelPartner(nctx, b);
    if (!partner && !b.avenging && b.duoPartner) {
      activateSentinelAvenging(nctx, b);
    }

    if (handleCommonStaggerAndRecover(director, b, dt, 'stalk')) return;

    const target = selectBossTarget(nctx, director, b);

    if (b.aiState === 'stalk') {
      if (!target) return;
      // Opposite-flank choreography around focus target!
      const focusTarget =
        partner && partner.currentTarget && !partner.currentTarget.downed && partner.currentTarget.hp > 0
          ? b.sentinelRole === 'beta'
            ? partner.currentTarget
            : target
          : target;

      const baseFlankAng = (b.animTime || 0) * 1.15;
      const desiredFlankAng =
        b.sentinelRole === 'beta' ? baseFlankAng + Math.PI : baseFlankAng;
      const desiredPos = clampPointOutsideArenaObstacles(
        focusTarget.x + Math.cos(desiredFlankAng) * 108,
        focusTarget.y + Math.sin(desiredFlankAng) * 108,
        b.radius || 22,
        nctx.arena
      );

      const distToFocus = Math.hypot(focusTarget.x - b.x, focusTarget.y - b.y);
      b.facing = focusTarget.x >= b.x ? 1 : -1;
      stepTowardPoint(
        b,
        desiredPos.x,
        desiredPos.y,
        distToFocus > 180 ? b.speed * 1.3 : b.speed,
        dt,
        nctx.arena
      );

      if (b.attackCooldown <= 0 && distToFocus <= 155) {
        if (partner && partner.aiState === 'stalk' && (partner.attackCooldown || 0) <= 0.35) {
          // Beta yields slight window so Alpha conducts simultaneous duo choreography
          if (b.sentinelRole === 'beta' && (partner.attackCooldown || 0) <= 0.15) {
            return;
          }
          director.requestAttackToken(nctx, b, 1.0, true);
          director.requestAttackToken(nctx, partner, 1.0, true);
          b.moveCounter = (b.moveCounter || 0) + 1;
          partner.moveCounter = b.moveCounter;
          partner.currentTarget = focusTarget;
          partner.targetPlayerId =
            focusTarget.id !== undefined ? focusTarget.id : null;

          const useScissor = b.moveCounter % 2 === 1;
          nctx.sfx?.heavyWarn?.();

          if (useScissor) {
            const alphaHeavy = b.moveCounter % 4 === 1;
            b._heavyScissorRole = b.sentinelRole === 'alpha' ? alphaHeavy : !alphaHeavy;
            partner._heavyScissorRole = !b._heavyScissorRole;

            b.aiState = 'scissor_windup';
            b.strikeAngle = Math.atan2(focusTarget.y - b.y, focusTarget.x - b.x);
            b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
            beginWindup(b, 0.72, 0.38);

            partner.aiState = 'scissor_windup';
            partner.strikeAngle = Math.atan2(
              focusTarget.y - partner.y,
              focusTarget.x - partner.x
            );
            partner.facing = Math.cos(partner.strikeAngle) >= 0 ? 1 : -1;
            beginWindup(partner, 0.72, 0.38);
          } else {
            const bIsDonut =
              Math.hypot(focusTarget.x - b.x, focusTarget.y - b.y) <=
              Math.hypot(focusTarget.x - partner.x, focusTarget.y - partner.y);
            const donutUnit = bIsDonut ? b : partner;
            const pikeUnit = bIsDonut ? partner : b;

            donutUnit.aiState = 'donut_windup';
            donutUnit.parryable = false;
            beginWindup(donutUnit, 0.72, 0.36);

            pikeUnit.aiState = 'pike_windup';
            pikeUnit.strikeAngle = Math.atan2(
              focusTarget.y - pikeUnit.y,
              focusTarget.x - pikeUnit.x
            );
            pikeUnit.facing = Math.cos(pikeUnit.strikeAngle) >= 0 ? 1 : -1;
            beginWindup(pikeUnit, 0.72, 0.36);
          }
        } else if (!partner || partner.aiState === 'stagger') {
          // Solo / Avenging Sentinel rotation
          director.requestAttackToken(nctx, b, 1.5, true);
          const pick = pickBossMove(b, ['scissor', 'donut', 'pike']);
          const toTgt = Math.atan2(focusTarget.y - b.y, focusTarget.x - b.x);
          b.strikeAngle = toTgt;
          b.facing = Math.cos(toTgt) >= 0 ? 1 : -1;
          nctx.sfx?.heavyWarn?.();

          if (pick === 'scissor') {
            b._heavyScissorRole = (b.moveCounter || 0) % 2 === 0;
            b.aiState = 'scissor_windup';
            beginWindup(b, 0.72, 0.38);
          } else if (pick === 'donut') {
            b.aiState = 'donut_windup';
            beginWindup(b, 0.72, 0.36);
          } else {
            b.aiState = 'pike_windup';
            beginWindup(b, 0.72, 0.36);
          }
        }
      }
    } else if (b.aiState === 'scissor_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const isHeavy = Boolean(b._heavyScissorRole);
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.14, nctx.arena, 36);
        const desired = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 3.8 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      b.parryable = !isHeavy && b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'lunge_act';
        b.aiTimer = 0.24;
        b.parryable = !isHeavy;
        b.vx = Math.cos(b.strikeAngle) * 680;
        b.vy = Math.sin(b.strikeAngle) * 680;
        nctx.sfx?.slash?.(2, 1.24);
      }
    } else if (b.aiState === 'lunge_act') {
      b.aiTimer -= dt;
      b.vx = Math.cos(b.strikeAngle) * 680;
      b.vy = Math.sin(b.strikeAngle) * 680;
      const isHeavy = Boolean(b._heavyScissorRole);
      const traveled = Math.hypot(b.x - b.lockX, b.y - b.lockY);
      const currentReach = clamp(traveled + 24, 24, 220);

      if (
        tryHitPlayersInShape(
          nctx,
          b,
          isHeavy ? 45 : 28,
          { canParry: !isHeavy, canShield: true, srcX: b.lockX, srcY: b.lockY },
          (p) => isEntityInOrientedBox(p, b.lockX, b.lockY, b.strikeAngle, currentReach, 20, 4)
        )
      ) {
        return;
      }

      if (b.aiTimer <= 0) {
        b.parryable = false;
        b.vx *= 0.25;
        b.vy *= 0.25;
        emitAvengingDiagonalOrbs(nctx, b);
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.56;
        b.attackCooldown = b.avenging ? 0.58 : 0.86;
      }
    } else if (b.aiState === 'donut_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      b.parryable = false;
      const lockState = updateWindupLock(b, dt, () => {
        if (target) b.facing = target.x >= b.x ? 1 : -1;
      });

      if (lockState.finished) {
        b.aiState = 'donut_strike';
        b.aiTimer = 0.18;
        nctx.sfx?.bloodSweep?.();
        nctx.addShake(4);
      }
    } else if (b.aiState === 'donut_strike') {
      b.aiTimer -= dt;
      tryHitPlayersInShape(
        nctx,
        b,
        45,
        { canParry: false, canShield: true, srcX: b.lockX, srcY: b.lockY },
        (p) => isEntityInRing(p, b.lockX, b.lockY, 75, 175)
      );

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.56;
        b.attackCooldown = b.avenging ? 0.58 : 0.86;
      }
    } else if (b.aiState === 'pike_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.12, nctx.arena, 36);
        const desired = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 4.2 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'pike_act';
        b.aiTimer = 0.18;
        b.parryable = true;
        b.vx = Math.cos(b.strikeAngle) * 520;
        b.vy = Math.sin(b.strikeAngle) * 520;
        nctx.sfx?.slash?.(1, 1.28);
      }
    } else if (b.aiState === 'pike_act') {
      b.aiTimer -= dt;
      if (
        tryHitPlayersInShape(
          nctx,
          b,
          28,
          { canParry: true, canShield: true, srcX: b.lockX, srcY: b.lockY },
          (p) => isEntityInOrientedBox(p, b.lockX, b.lockY, b.strikeAngle, 170, 16, 0)
        )
      ) {
        return;
      }

      if (b.aiTimer <= 0) {
        b.parryable = false;
        b.vx *= 0.25;
        b.vy *= 0.25;
        emitAvengingDiagonalOrbs(nctx, b);
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.56;
        b.attackCooldown = b.avenging ? 0.58 : 0.86;
      }
    }
  },
  drawTelegraph(_nctx, b, g) {
    if (b.aiState === 'scissor_windup') {
      const { prog, isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      if (b._heavyScissorRole) {
        drawAmberDoubleObbTelegraph(g, ox, oy, b.strikeAngle, 220, 20, prog, isLocked, false);
      } else {
        drawParryBoxTelegraph(g, ox, oy, b.strikeAngle, 220, 20, prog, isLocked, isParryNow);
      }
    } else if (b.aiState === 'donut_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawAmberAnnularTelegraph(g, ox, oy, 75, 175, prog, isLocked);
    } else if (b.aiState === 'pike_windup') {
      const { prog, isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      drawParryBoxTelegraph(g, ox, oy, b.strikeAngle, 170, 16, prog, isLocked, isParryNow);
    }
  },
  drawExtraVfx(nctx, b, g) {
    const time = nctx.state.time || 0;
    if (b.avenging) {
      const pulse = Math.floor(time * 14) % 2 === 0;
      g.save();
      g.strokeStyle = pulse ? '#ff4f6d' : '#c79bff';
      g.lineWidth = 2;
      g.beginPath();
      g.ellipse(Math.round(b.x), Math.round(b.y + 6), 26, 11, 0, 0, TAU);
      g.stroke();
      g.restore();
    } else if (b.sentinelRole === 'alpha') {
      const partner = getLivingSentinelPartner(nctx, b);
      if (partner && String(b.aiState).includes('windup') && String(partner.aiState).includes('windup')) {
        g.save();
        g.strokeStyle = 'rgba(199, 155, 255, 0.45)';
        g.lineWidth = 1.5;
        g.setLineDash([5, 5]);
        g.beginPath();
        g.moveTo(Math.round(b.x), Math.round(b.y - 16));
        g.lineTo(Math.round(partner.x), Math.round(partner.y - 16));
        g.stroke();
        g.restore();
      }
    }
  }
};

// 4. THE GRAND INQUISITOR (midboss_inquisitor, baseHp: 560)
//    - Triple Laser Siege Arbalest (3 fan-angled sightlines 0, -0.24, +0.24 rad clipping against arena.pillars,
//      hard-locking Bold Amber for 0.38s w/ sniperLock() -> 3 fast 45 HP 760 px/s pillar-occluded heavy bolts w/ sniperFire())
//    - Caltrop Stake Volley (3 42 HP escape-cutoff mortars leaving 2.4s smoldering stake hazardZones, lock: 0.36s)
//    - Hook-Step Retreat + 30 HP Parryable Branding Sweep (115px 160° cone, lockDuration: 0.34s)
const INQUISITOR_FAN_OFFSETS = Object.freeze([-0.24, 0, 0.24]);
const INQUISITOR_SWEEP_HALF_ANG = (80 * Math.PI) / 180;

const midbossInquisitorHandler = {
  init(_nctx, b) {
    b.orbOffsets = [-0.24, 0, 0.24];
    b.mortarTargets = [];
  },
  update(nctx, b, dt, director) {
    if (handleCommonStaggerAndRecover(director, b, dt, 'stalk')) return;

    const target = selectBossTarget(nctx, director, b);

    if (b.aiState === 'stalk') {
      if (!target) return;
      const dx = target.x - b.x;
      const dy = target.y - b.y;
      const dist = Math.hypot(dx, dy);
      const toTarget = Math.atan2(dy, dx);
      b.facing = dx >= 0 ? 1 : -1;

      const losClear = hasLineOfSight(b.x, b.y, target.x, target.y, nctx.arena, 9);
      if (!losClear) {
        const peekAng = toTarget + (b.strafeSeed || 1) * Math.PI * 0.5;
        const slideRes = moveAndSlideEntity(
          b,
          Math.cos(peekAng) * b.speed * 1.12 * dt,
          Math.sin(peekAng) * b.speed * 1.12 * dt,
          nctx.arena
        );
        if (slideRes.hitWall) b.strafeSeed = -(b.strafeSeed || 1);
      } else {
        const slot = director.getSurroundSlotPos(nctx, b, target, 'outer', 295);
        stepTowardPoint(b, slot.x, slot.y, b.speed, dt, nctx.arena);
      }

      if (b.attackCooldown <= 0) {
        if (!b.pendingAttack) {
          const inqPool = dist <= 180 ? ['arbalest', 'stakes', 'sweep'] : ['arbalest', 'stakes'];
          b.pendingAttack = pickBossMove(
            b,
            inqPool,
            null,
            dist <= 135 ? 'sweep' : null
          );
        }
        const pick = b.pendingAttack;
        if (pick === 'arbalest' && !losClear) {
          return;
        }
        if (pick === 'sweep' && dist > 75) {
          stepDirectApproach(nctx, b, target, 75, b.speed * 1.15, dt);
          return;
        }
        b.pendingAttack = '';
        director.requestAttackToken(nctx, b, 1.5, true);

        if (pick === 'arbalest') {
          b.aiState = 'arbalest_windup';
          b.parryable = false;
          const leadT = clamp(dist / 760, 0.08, 0.32);
          const pred = director.predictTargetPos(target, leadT, nctx.arena, 38);
          b.strikeAngle = Math.atan2(pred.y - b.y, pred.x - b.x);
          b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
          beginWindup(b, 0.78, 0.38);
        } else if (pick === 'stakes') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'stake_windup';
          b.parryable = false;
          b._frozenMortarTargets = null;
          b.mortarTargets = computeDistributedMortarTargets(
            nctx,
            director,
            b,
            b.enraged ? 4 : 3,
            0.38,
            82
          );
          beginWindup(b, 0.70, 0.36);
        } else {
          b.aiState = 'sweep_windup';
          b.strikeAngle = toTarget;
          b.facing = Math.cos(toTarget) >= 0 ? 1 : -1;
          beginWindup(b, 0.64, 0.34);
        }
      }
    } else if (b.aiState === 'arbalest_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      b.parryable = false;
      const lockState = updateWindupLock(
        b,
        dt,
        (_enemy, stepDt) => {
          const curTarget = selectBossTarget(nctx, director, b);
          if (!curTarget) return;
          const d = Math.hypot(curTarget.x - b.x, curTarget.y - b.y);
          const pred = director.predictTargetPos(
            curTarget,
            clamp(d / 760, 0.08, 0.32),
            nctx.arena,
            38
          );
          const desired = Math.atan2(pred.y - b.y, pred.x - b.x);
          b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 4.8 * stepDt);
          b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
        },
        () => {
          nctx.sfx?.sniperLock?.();
        }
      );

      if (lockState.finished) {
        const ox = b.lockX ?? b.x;
        const oy = b.lockY ?? b.y;
        nctx.sfx?.sniperFire?.();
        b.vx = -Math.cos(b.strikeAngle) * 180;
        b.vy = -Math.sin(b.strikeAngle) * 180;

        for (const off of INQUISITOR_FAN_OFFSETS) {
          const ang = b.strikeAngle + off;
          nctx.spawnPixels(
            ox + Math.cos(ang) * 20,
            oy + Math.sin(ang) * 20,
            4,
            '#ffe28a',
            155,
            ang,
            0.25
          );
          nctx.state.projectiles.push({
            kind: 'boss_wave',
            subKind: 'crossbow_bolt',
            shape: 'shard',
            effect: 'unparryable',
            moveType: 'accelerating',
            unblockable: true,
            parryable: false,
            accel: 340,
            maxSpeed: 840,
            bounces: b.enraged ? 1 : 0,
            tier: 'lethal',
            pierce: false,
            friendly: false,
            owner: b,
            x: ox + Math.cos(ang) * 18,
            y: oy + Math.sin(ang) * 18,
            vx: Math.cos(ang) * 580,
            vy: Math.sin(ang) * 580,
            angle: ang,
            radius: 14,
            damage: 45,
            life: 1.9,
            maxLife: 1.9
          });
        }

        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.56;
        b.attackCooldown = b.enraged ? 0.68 : 0.96;
      }
    } else if (b.aiState === 'stake_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const count = b.enraged ? 4 : 3;
      const lockState = updateWindupLock(
        b,
        dt,
        () => {
          b.mortarTargets = computeDistributedMortarTargets(
            nctx,
            director,
            b,
            count,
            0.38,
            82
          );
          if (target) b.facing = target.x >= b.x ? 1 : -1;
        },
        () => {
          b._frozenMortarTargets = (b.mortarTargets || []).map((pt) => ({
            x: pt.x,
            y: pt.y
          }));
        }
      );

      if (b.telegraphLocked && Array.isArray(b._frozenMortarTargets)) {
        b.mortarTargets = b._frozenMortarTargets;
      }

      if (lockState.finished) {
        const launchList =
          Array.isArray(b._frozenMortarTargets) && b._frozenMortarTargets.length > 0
            ? b._frozenMortarTargets
            : b.mortarTargets || [];

        for (let k = 0; k < launchList.length; k++) {
          const pt = launchList[k];
          nctx.state.mortars.push({
            startX: b.x,
            startY: b.y - 18,
            x: b.x,
            y: b.y - 18,
            targetX: pt.x,
            targetY: pt.y,
            z: 16,
            elapsed: -k * 0.07,
            duration: 0.84,
            blastRadius: 60,
            playerDamage: 42,
            enemyDamage: 0,
            hazardRadius: 50,
            hazardLife: 2.4,
            tickDamage: 12,
            owner: b,
            droppedOnDeath: false
          });
        }

        nctx.sfx?.slash?.(1, 0.96);
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.56;
        b.attackCooldown = b.enraged ? 0.68 : 0.96;
      }
    } else if (b.aiState === 'sweep_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      const lockState = updateWindupLock(b, dt, () => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.10, nctx.arena, 34);
        b.strikeAngle = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });
      b.parryable = b.aiTimer <= 0.24;

      if (lockState.finished) {
        b.aiState = 'sweep_strike';
        b.aiTimer = 0.18;
        b.parryable = true;
        // Hook-step backward retreat while branding sweep cleaves the front arc!
        b.vx = -Math.cos(b.strikeAngle) * 440;
        b.vy = -Math.sin(b.strikeAngle) * 440;
        nctx.sfx?.slash?.(2, 1.15);
      }
    } else if (b.aiState === 'sweep_strike') {
      b.aiTimer -= dt;
      if (
        tryHitPlayersInShape(
          nctx,
          b,
          30,
          { canParry: true, canShield: true, srcX: b.lockX, srcY: b.lockY },
          (p) =>
            isEntityInCone(p, b.lockX, b.lockY, b.strikeAngle, 115, INQUISITOR_SWEEP_HALF_ANG)
        )
      ) {
        return;
      }

      if (b.aiTimer <= 0) {
        b.parryable = false;
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.48;
        b.attackCooldown = b.enraged ? 0.60 : 0.85;
      }
    }
  },
  drawTelegraph(nctx, b, g) {
    if (b.aiState === 'arbalest_windup') {
      const { isLocked, ox, oy } = getWindupTelegraphMeta(b);
      for (const off of INQUISITOR_FAN_OFFSETS) {
        const ang = b.strikeAngle + off;
        const ray = raycastArenaAndPillars(ox, oy, ang, 980, nctx.arena, 9);
        const len = Math.max(18, ray.length);

        g.save();
        g.translate(Math.round(ox), Math.round(oy));
        g.rotate(ang);
        if (!isLocked) {
          g.strokeStyle = 'rgba(255, 142, 74, 0.72)';
          g.lineWidth = 1.6;
          g.setLineDash([7, 5]);
          g.beginPath();
          g.moveTo(16, 0);
          g.lineTo(len, 0);
          g.stroke();
        } else {
          g.fillStyle = 'rgba(255, 152, 54, 0.18)';
          g.fillRect(16, -4, Math.max(2, Math.round(len - 16)), 8);

          g.strokeStyle = '#ff9836';
          g.lineWidth = 1.6;
          g.beginPath();
          g.moveTo(16, -2.5);
          g.lineTo(len, -2.5);
          g.moveTo(16, 2.5);
          g.lineTo(len, 2.5);
          g.stroke();

          g.strokeStyle = '#ffe28a';
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(16, 0);
          g.lineTo(len, 0);
          g.stroke();
        }
        g.restore();

        if (ray.hitPillar) {
          const sx = Math.round(ray.endX);
          const sy = Math.round(ray.endY);
          g.save();
          g.fillStyle = '#ff9836';
          g.fillRect(sx - 4, sy - 1, 8, 2);
          g.fillRect(sx - 1, sy - 4, 2, 8);
          g.fillStyle = isLocked ? '#ffffff' : '#ffe28a';
          g.fillRect(sx - 2, sy - 2, 4, 4);
          g.restore();
        }
      }
    } else if (b.aiState === 'stake_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawLockedMortarReticles(g, ox, oy, b.mortarTargets, 60, prog, isLocked);
    } else if (b.aiState === 'sweep_windup') {
      const { prog, isLocked, isParryNow, ox, oy } = getWindupTelegraphMeta(b);
      drawConeTelegraph(
        g,
        ox,
        oy,
        b.strikeAngle,
        115,
        INQUISITOR_SWEEP_HALF_ANG,
        prog,
        isLocked,
        isParryNow
      );
    }
  }
};

// 5. THE CRIMSON HAND (midboss_crimson_hand, baseHp: 640)
//    - Tectonic Trident Rupture (lockDuration: 0.40s + groundFissure(), 3 fan-angled 0, -0.32, +0.32 rad 80 HP fissures 350x48px)
//    - Executioner's 180° Guillotine Cleave (55 HP Bold Amber 126px front hemisphere, lock: 0.40s; 0.85s axe_stuck punish on whiff!)
//    - Hooked Chain Annular Lash (45 HP Bold Amber 62..172px annular ring w/ chainWhip(), lockDuration: 0.38s)
const CRIMSON_HAND_TRIDENT_PRONGS = Object.freeze([0, -0.32, 0.32]);
const CRIMSON_HAND_FISSURE_LEN = 350;
const CRIMSON_HAND_FISSURE_HALF_W = 24;

const midbossCrimsonHandHandler = {
  init(_nctx, b) {
    b.stuckAxeMult = 1.45;
    b.activeFissures = [];
  },
  update(nctx, b, dt, director) {
    if (b.aiState === 'axe_stuck') {
      b.parryable = false;
      director.releaseAttackToken(b);
      b.axeStuckTimer -= dt;
      if (b.axeStuckTimer <= 0) {
        b.axeStuckTimer = 0;
        b.aiState = 'stalk';
        b.attackCooldown = b.enraged ? 0.65 : 0.90;
      }
      return;
    }

    if (handleCommonStaggerAndRecover(director, b, dt, 'stalk')) return;

    const target = selectBossTarget(nctx, director, b);

    if (b.aiState === 'stalk') {
      if (!target) return;
      const dx = target.x - b.x;
      const dy = target.y - b.y;
      const dist = Math.hypot(dx, dy);
      const toTarget = Math.atan2(dy, dx);
      b.facing = dx >= 0 ? 1 : -1;
      stepTowardPoint(b, target.x, target.y, b.speed, dt, nctx.arena);

      if (b.attackCooldown <= 0) {
        if (!b.pendingAttack) {
          b.pendingAttack = pickBossMove(
            b,
            ['trident', 'cleave', 'lash'],
            null,
            dist > 190 ? 'trident' : null
          );
        }
        const pick = b.pendingAttack;
        const commitDist = pick === 'cleave' ? 82 : pick === 'lash' ? 145 : 228;
        if (dist > commitDist) {
          stepDirectApproach(nctx, b, target, commitDist, b.speed * 1.15, dt);
          return;
        }

        b.pendingAttack = '';
        director.requestAttackToken(nctx, b, 1.5, true);
        b.strikeAngle = toTarget;
        b.facing = Math.cos(toTarget) >= 0 ? 1 : -1;
        b.parryable = false;

        if (pick === 'trident') {
          nctx.sfx?.groundFissure?.();
          b.aiState = 'trident_windup';
          beginWindup(b, 0.78, 0.40);
        } else if (pick === 'cleave') {
          nctx.sfx?.heavyWarn?.();
          b.aiState = 'cleave_windup';
          beginWindup(b, 0.78, 0.40);
        } else {
          nctx.sfx?.chainWhip?.();
          b.aiState = 'lash_windup';
          beginWindup(b, 0.74, 0.38);
        }
      }
    } else if (b.aiState === 'trident_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      b.parryable = false;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.20, nctx.arena, 42);
        const desired = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 2.8 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });

      if (lockState.finished) {
        b.aiState = 'trident_strike';
        b.aiTimer = 0.20;
        nctx.sfx?.bossSlam?.();
        nctx.sfx?.groundFissure?.();
        nctx.addShake(5.0);

        const fissure = {
          kind: 'tectonic_fissure',
          owner: b,
          bornTime: nctx.state.time || 0,
          ox: b.lockX,
          oy: b.lockY,
          angle: b.strikeAngle,
          prongs: [0, -0.32, 0.32],
          length: CRIMSON_HAND_FISSURE_LEN,
          halfWidth: CRIMSON_HAND_FISSURE_HALF_W,
          damage: 80,
          delay: 0.36,
          maxDelay: 0.36,
          erupted: false,
          flashTimer: 0,
          maxFlash: 0.24,
          hitTargets: new Set()
        };
        nctx.state.enemyArenaEffects.push(fissure);
        if (!Array.isArray(b.activeFissures)) b.activeFissures = [];
        b.activeFissures.push(fissure);
      }
    } else if (b.aiState === 'trident_strike') {
      b.aiTimer -= dt;
      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.62;
        b.attackCooldown = b.enraged ? 0.65 : 0.92;
      }
    } else if (b.aiState === 'cleave_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      b.parryable = false;
      const lockState = updateWindupLock(b, dt, (_enemy, stepDt) => {
        const curTarget = selectBossTarget(nctx, director, b);
        if (!curTarget) return;
        const pred = director.predictTargetPos(curTarget, 0.14, nctx.arena, 38);
        const desired = Math.atan2(pred.y - b.y, pred.x - b.x);
        b.strikeAngle = rotateAngleToward(b.strikeAngle, desired, 2.6 * stepDt);
        b.facing = Math.cos(b.strikeAngle) >= 0 ? 1 : -1;
      });

      if (lockState.finished) {
        b.aiState = 'cleave_strike';
        b.aiTimer = 0.18;
        b.vx = Math.cos(b.strikeAngle) * 240;
        b.vy = Math.sin(b.strikeAngle) * 240;
        nctx.sfx?.bossSlam?.();
        nctx.addShake(5.0);
        nctx.spawnPixels(
          b.lockX + Math.cos(b.strikeAngle) * 58,
          b.lockY + Math.sin(b.strikeAngle) * 58,
          14,
          '#ff9836',
          185,
          b.strikeAngle,
          Math.PI * 0.45
        );
      }
    } else if (b.aiState === 'cleave_strike') {
      b.aiTimer -= dt;
      tryHitPlayersInShape(
        nctx,
        b,
        55,
        { canParry: false, canShield: true, srcX: b.lockX, srcY: b.lockY },
        (p) =>
          isEntityInCone(p, b.lockX, b.lockY, b.strikeAngle, 126, Math.PI * 0.5) ||
          isEntityInCone(p, b.x, b.y, b.strikeAngle, 86, Math.PI * 0.5)
      );

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        if (b.hitTargets.size === 0) {
          b.aiState = 'axe_stuck';
          b.axeStuckTimer = 0.85;
          b.stuckAxeMult = 1.45;
          nctx.sfx?.groundFissure?.();
          nctx.spawnPixels(
            b.lockX + Math.cos(b.strikeAngle) * 38,
            b.lockY + Math.sin(b.strikeAngle) * 38,
            8,
            '#f4cc7a',
            135
          );
        } else {
          b.aiState = 'recover';
          b.aiTimer = 0.60;
          b.attackCooldown = b.enraged ? 0.65 : 0.92;
        }
      }
    } else if (b.aiState === 'lash_windup') {
      b.vx *= 0.6;
      b.vy *= 0.6;
      b.parryable = false;
      const lockState = updateWindupLock(b, dt, () => {
        if (target) b.facing = target.x >= b.x ? 1 : -1;
      });

      if (lockState.finished) {
        b.aiState = 'lash_strike';
        b.aiTimer = 0.18;
        nctx.sfx?.chainWhip?.();
        nctx.addShake(4.2);
      }
    } else if (b.aiState === 'lash_strike') {
      b.aiTimer -= dt;
      tryHitPlayersInShape(
        nctx,
        b,
        45,
        { canParry: false, canShield: true, srcX: b.lockX, srcY: b.lockY },
        (p) => isEntityInRing(p, b.lockX, b.lockY, 62, 172)
      );

      if (b.aiTimer <= 0) {
        director.releaseAttackToken(b);
        b.aiState = 'recover';
        b.aiTimer = 0.58;
        b.attackCooldown = b.enraged ? 0.65 : 0.90;
      }
    }
  },
  drawTelegraph(_nctx, b, g) {
    if (b.aiState === 'trident_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      for (const off of CRIMSON_HAND_TRIDENT_PRONGS) {
        drawAmberDoubleObbTelegraph(
          g,
          ox,
          oy,
          b.strikeAngle + off,
          CRIMSON_HAND_FISSURE_LEN,
          CRIMSON_HAND_FISSURE_HALF_W,
          prog,
          isLocked,
          false
        );
      }
    } else if (b.aiState === 'cleave_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawAmberConeTelegraph(g, ox, oy, b.strikeAngle, 126, Math.PI * 0.5, prog, isLocked);
    } else if (b.aiState === 'lash_windup') {
      const { prog, isLocked, ox, oy } = getWindupTelegraphMeta(b);
      drawAmberAnnularTelegraph(g, ox, oy, 62, 172, prog, isLocked);
    }
  }
};

// Register dedicated deep state-machine handlers for all 12 regular archetypes, 5 Wardens & 5 Major Bosses
for (const id of ENEMY_IDS) {
  registerArchetypeHandler(id, { update: updateRegularMeleeArchetype });
}

// 7 Melee, Shield & Heavy Regular Archetypes
registerArchetypeHandler('ghoul', ghoulArchetypeHandler);
registerArchetypeHandler('knight', knightArchetypeHandler);
registerArchetypeHandler('wraith', wraithArchetypeHandler);
registerArchetypeHandler('shieldbearer', shieldbearerArchetypeHandler);
registerArchetypeHandler('flagellant', flagellantArchetypeHandler);
registerArchetypeHandler('lancer', lancerArchetypeHandler);
registerArchetypeHandler('executioner', executionerArchetypeHandler);

// 5 Ranged, Support & Zone-Control Regular Archetypes
registerArchetypeHandler('acolyte', acolyteArchetypeHandler);
registerArchetypeHandler('bomber', bomberArchetypeHandler);
registerArchetypeHandler('crossbow', crossbowArchetypeHandler);
registerArchetypeHandler('chanter', chanterArchetypeHandler);
registerArchetypeHandler('censer', censerArchetypeHandler);

// 5 Mid-Boss Wardens
registerArchetypeHandler('midboss_gatekeeper', midbossGatekeeperHandler);
registerArchetypeHandler('midboss_prior', midbossPriorHandler);
registerArchetypeHandler('midboss_sentinels', midbossSentinelsHandler);
registerArchetypeHandler('midboss_inquisitor', midbossInquisitorHandler);
registerArchetypeHandler('midboss_crimson_hand', midbossCrimsonHandHandler);

// 5 Major Act Bosses
registerArchetypeHandler('boss_warden', bossWardenHandler);
registerArchetypeHandler('boss_archon', bossArchonHandler);
registerArchetypeHandler('boss_twinblade', bossTwinbladeHandler);
registerArchetypeHandler('boss_reaper', bossReaperHandler);
registerArchetypeHandler('boss_sovereign', bossSovereignHandler);

// ----------------------------------------------------------------------------
// 12. ENEMY SIMULATION LOOP & TELEGRAPH / EXTRA VFX RENDERING
// ----------------------------------------------------------------------------
function updateEnemyArenaEffects(nctx, dt) {
  const effects = nctx.state.enemyArenaEffects;
  if (!Array.isArray(effects) || effects.length === 0) return;

  const living = getLivingPlayers(nctx);
  const nowTime = nctx.state.time || 0;
  let writeIdx = 0;

  for (let i = 0; i < effects.length; i++) {
    const eff = effects[i];
    if (!eff) continue;
    // Drop stale effects if run clock was reset
    if (typeof eff.bornTime === 'number' && nowTime + 0.05 < eff.bornTime) {
      continue;
    }

    if (eff.kind === 'tectonic_fissure') {
      if (!eff.erupted) {
        eff.delay -= dt;
        if (eff.delay <= 0) {
          eff.erupted = true;
          eff.flashTimer = eff.maxFlash || 0.22;
          nctx.sfx?.groundFissure?.();
          nctx.addShake(5.5);

          for (const off of eff.prongs) {
            const ang = eff.angle + off;
            for (const stepD of [65, 145, 225, 305]) {
              nctx.spawnPixels(
                eff.ox + Math.cos(ang) * stepD,
                eff.oy + Math.sin(ang) * stepD,
                5,
                '#ff9836',
                185
              );
            }
          }

          for (const p of living) {
            if (eff.hitTargets.has(p)) continue;
            if ((p.dashTimer || 0) > 0 && (p.iframes || 0) > 0) continue;
            const hitAnyProng = eff.prongs.some((off) =>
              isEntityInOrientedBox(
                p,
                eff.ox,
                eff.oy,
                eff.angle + off,
                eff.length,
                eff.halfWidth,
                0
              )
            );
            if (hitAnyProng) {
              eff.hitTargets.add(p);
              applyDamageToPlayer(nctx, p, eff.damage, eff.ox, eff.oy, {
                canParry: false,
                canShield: true,
                attacker: eff.owner || null
              });
            }
          }
        }
        effects[writeIdx++] = eff;
      } else {
        eff.flashTimer -= dt;
        if (eff.flashTimer > 0) {
          effects[writeIdx++] = eff;
        } else if (eff.owner && Array.isArray(eff.owner.activeFissures)) {
          eff.owner.activeFissures = eff.owner.activeFissures.filter((f) => f !== eff);
        }
      }
    } else if (eff.kind === 'chain_scorch_ring') {
      eff.life -= dt;
      eff.tickTimer -= dt;
      if (eff.life > 0) {
        if (eff.tickTimer <= 0) {
          eff.tickTimer = 0.42;
          for (const p of living) {
            if ((p.dashTimer || 0) > 0 && (p.iframes || 0) > 0) continue;
            if (isEntityInRing(p, eff.ox, eff.oy, eff.innerR, eff.outerR)) {
              applyDamageToPlayer(nctx, p, eff.damage || 16, eff.ox, eff.oy, {
                canParry: false,
                canShield: true,
                attacker: eff.owner || null
              });
            }
          }
        }
        effects[writeIdx++] = eff;
      }
    }
  }

  effects.length = writeIdx;
}

function updateMiasmaWaves(nctx, dt) {
  const waves = nctx.state.miasmaWaves;
  if (!Array.isArray(waves) || waves.length === 0) return;

  const living = getLivingPlayers(nctx);
  const nowTime = nctx.state.time || 0;
  let writeIdx = 0;

  for (let i = 0; i < waves.length; i++) {
    const w = waves[i];
    if (!w) continue;
    if (typeof w.bornTime === 'number' && nowTime + 0.05 < w.bornTime) {
      continue;
    }

    if (w._justSpawned) {
      w._justSpawned = false;
    } else if (dt > 0) {
      w.r += (w.speed || CENSER_WAVE_SPEED) * dt;
      if (w.angularVel) {
        w.angle = normAngle(w.angle + w.angularVel * dt);
      }
    }

    const maxR = w.maxR || CENSER_WAVE_MAX_R;
    if (w.r >= maxR) {
      continue;
    }

    if (!(w.hitTargets instanceof Set)) {
      w.hitTargets = new Set();
    }

    const halfThick = (w.thickness || CENSER_WAVE_THICKNESS) * 0.5;
    const halfAng = w.halfAngle || CENSER_WAVE_HALF_ANGLE;

    for (const p of living) {
      if (w.hitTargets.has(p)) continue;
      if ((p.dashTimer || 0) > 0 && (p.iframes || 0) > 0) continue;

      const dx = p.x - w.x;
      const dy = p.y - w.y;
      const d = Math.hypot(dx, dy);
      const effPad = Number(p.radius ?? 14);
      if (d < Math.max(0, w.r - halfThick - effPad) || d > w.r + halfThick + effPad) {
        continue;
      }

      const angDiff = Math.abs(normAngle(Math.atan2(dy, dx) - w.angle));
      const bodySpan = d > 1e-4 ? Math.asin(clamp(effPad / d, 0, 0.85)) : 0;
      if (angDiff <= halfAng + bodySpan) {
        w.hitTargets.add(p);
        applyDamageToPlayer(nctx, p, w.damage || 40, w.x, w.y, {
          canParry: false,
          canShield: true,
          attacker: w.owner || null
        });
      }
    }

    waves[writeIdx++] = w;
  }

  waves.length = writeIdx;
}

function updateHeadlessBallistics(nctx, dt) {
  if (!(dt > 0)) return;
  const living = getLivingPlayers(nctx);
  const arena = nctx.arena;
  const pad = arena.wallPad ?? 56;
  const minX = pad;
  const maxX = arena.w - pad;
  const minY = pad;
  const maxY = arena.h - pad;

  // 0. Telegraphed summon rifts (for boss minion waves & sub-waves in headless Node sims)
  const rifts = nctx.state.spawnRifts;
  if (Array.isArray(rifts) && rifts.length > 0) {
    let rWrite = 0;
    for (let i = 0; i < rifts.length; i++) {
      const rift = rifts[i];
      if (!rift) continue;
      rift.timer = (rift.timer ?? 0.4) - dt;
      if (rift.timer <= 0) {
        const sp = rift.spawnSpec || {};
        spawnEnemy(
          nctx,
          sp.type || 'ghoul',
          { x: rift.x, y: rift.y },
          {
            elite: Boolean(sp.elite),
            hpMult: sp.hpMult,
            partySize: sp.partySize,
            ignoreWaveScale: sp.ignoreWaveScale !== false,
            partyHpApplied: sp.partyHpApplied !== false,
            isBossMinion: Boolean(sp.isBossMinion),
            summonerBossId: sp.summonerBossId || null,
            isSummonedMinion: Boolean(sp.isSummonedMinion),
            summonerId: sp.summonerId || null
          }
        );
      } else {
        rifts[rWrite++] = rift;
      }
    }
    rifts.length = rWrite;
  }

  // 1. Arcing mortars & volatile death flasks
  const mortars = nctx.state.mortars;
  if (Array.isArray(mortars) && mortars.length > 0) {
    let mWrite = 0;
    for (let i = 0; i < mortars.length; i++) {
      const m = mortars[i];
      if (!m || m.done) continue;

      m.elapsed = (m.elapsed || 0) + dt;
      if (m.elapsed >= 0) {
        const dur = Math.max(0.05, m.duration || 0.86);
        const t = clamp(m.elapsed / dur, 0, 1);
        if (!m.droppedOnDeath) {
          m.x = lerp(m.startX ?? m.x, m.targetX, t);
          m.y = lerp(m.startY ?? m.y, m.targetY, t);
          m.z = Math.sin(t * Math.PI) * 95;
        } else {
          m.z = 4 + Math.abs(Math.sin(t * Math.PI * 3)) * 8;
        }

        if (t >= 1) {
          m.done = true;
          nctx.sfx?.explode?.();
          nctx.addShake(4);
          nctx.spawnPixels(m.targetX, m.targetY, 12, '#ff9836', 190);

          const blastR = m.blastRadius || 64;
          for (const pl of living) {
            const pRad = pl.bulletRadius ?? pl.radius ?? 9;
            if (Math.hypot(pl.x - m.targetX, pl.y - m.targetY) <= blastR + pRad) {
              applyDamageToPlayer(nctx, pl, m.playerDamage ?? 45, m.targetX, m.targetY, {
                canParry: false,
                canShield: !m.unblockable,
                unblockable: Boolean(m.unblockable),
                attacker: m.owner || null
              });
            }
          }

          if ((m.enemyDamage || 0) > 0) {
            for (const en of nctx.state.enemies) {
              if (
                en &&
                !en.dead &&
                en.hp > 0 &&
                Math.hypot(en.x - m.targetX, en.y - m.targetY) <= blastR + (en.radius || 15)
              ) {
                if (nctx._rawDamageEnemy) {
                  const ang = Math.atan2(en.y - m.targetY, en.x - m.targetX);
                  nctx._rawDamageEnemy(en, m.enemyDamage, 190, ang, {
                    heavy: true,
                    noBloodGain: true
                  });
                } else {
                  const loss = applyDirectEnemyHpLoss(nctx, en, m.enemyDamage);
                  if (loss > 0) {
                    emitArenaPopup(nctx, en.x, en.y - 18, `-${loss}`, '#ff9836', 12);
                  }
                  if (en.hp <= 0) nctx.killEnemy(en);
                }
              }
            }
          }

          const hazLife = m.hazardLife ?? 2.1;
          const hazR = m.hazardRadius ?? Math.round(blastR * 0.76);
          const hazDmg = m.tickDamage ?? 10;
          nctx.state.hazardZones.push({
            x: m.targetX,
            y: m.targetY,
            r: hazR,
            life: hazLife,
            maxLife: hazLife,
            tickTimer: 0.38,
            tickDamage: hazDmg,
            damage: hazDmg
          });
          continue;
        }
      }
      mortars[mWrite++] = m;
    }
    mortars.length = mWrite;
  }

  // 2. Lingering smoldering cinder hazardZones
  const hazards = nctx.state.hazardZones;
  if (Array.isArray(hazards) && hazards.length > 0) {
    let hWrite = 0;
    for (let i = 0; i < hazards.length; i++) {
      const hz = hazards[i];
      if (!hz) continue;
      hz.life -= dt;
      if (hz.life <= 0) continue;

      hz.tickTimer = (hz.tickTimer ?? 0.38) - dt;
      if (hz.tickTimer <= 0) {
        hz.tickTimer = 0.45;
        const tickDmg = hz.tickDamage ?? hz.damage ?? 10;
        for (const pl of living) {
          if ((pl.iframes || 0) <= 0 && Math.hypot(pl.x - hz.x, pl.y - hz.y) <= hz.r) {
            applyDamageToPlayer(nctx, pl, tickDmg, hz.x, hz.y, {
              canParry: false,
              canShield: false
            });
          }
        }
      }
      hazards[hWrite++] = hz;
    }
    hazards.length = hWrite;
  }

  // 2b. Tick player Slow & Poison DOT status effects in standalone headless mode
  for (let i = 0; i < living.length; i++) {
    const pl = living[i];
    if (!pl || pl.downed || pl.hp <= 0) continue;
    tickPlayerStatusEffects(
      pl,
      dt,
      (targetPl, tickDmg) => {
        targetPl.hp = Math.max(0, targetPl.hp - tickDmg);
        if (typeof targetPl.damageTakenTotal === 'number') {
          targetPl.damageTakenTotal += tickDmg;
        }
        if (typeof targetPl.poisonDotDamageTotal === 'number') {
          targetPl.poisonDotDamageTotal += tickDmg;
        }
        if (Array.isArray(targetPl.dotTickLog)) {
          targetPl.dotTickLog.push({
            t: Number((nctx.state.time || 0).toFixed(3)),
            dmg: tickDmg,
            hpAfter: targetPl.hp
          });
        }
        emitArenaPopup(nctx, targetPl.x, targetPl.y - 14, `-${tickDmg}`, '#7ae858', 11);
        nctx.spawnPixels(targetPl.x, targetPl.y - 6, 3, '#7ae858', 90);
        if (targetPl.hp <= 0) {
          targetPl.hp = 0;
          targetPl.downed = true;
          targetPl.reviveProgress = 0;
          targetPl.reviveRescuers = 0;
          targetPl.shieldActive = false;
          dropAggroOnPlayer(nctx, targetPl);
        }
      },
      true
    );
  }

  // 3. Linear & patterned projectiles with swept pillar occlusion & unified visual-language parry/effect rules
  const projs = nctx.state.projectiles;
  if (Array.isArray(projs) && projs.length > 0) {
    const initLen = projs.length;
    const pushSplitChild = (child) => projs.push(child);
    let pWrite = 0;
    for (let i = 0; i < initLen; i++) {
      const p = projs[i];
      if (!p || p.dead) continue;

      const prevX = p.x;
      const prevY = p.y;
      const didSplit = stepProjectileMotion(p, dt, living, pushSplitChild, false);
      if (didSplit) {
        nctx.spawnPixels(p.x, p.y, 6, getProjectileSparkColor(p), 130);
        continue;
      }

      if (p.life <= 0) {
        p.dead = true;
        continue;
      }

      const hitLeft = p.x < minX;
      const hitRight = p.x > maxX;
      const hitTop = p.y < minY;
      const hitBottom = p.y > maxY;
      if (hitLeft || hitRight || hitTop || hitBottom) {
        if ((p.bounces || 0) > 0) {
          if (hitLeft) { p.x = minX + 1; p.vx = Math.abs(p.vx); }
          else if (hitRight) { p.x = maxX - 1; p.vx = -Math.abs(p.vx); }
          if (hitTop) { p.y = minY + 1; p.vy = Math.abs(p.vy); }
          else if (hitBottom) { p.y = maxY - 1; p.vy = -Math.abs(p.vy); }
          p.angle = Math.atan2(p.vy, p.vx);
          p.baseAngle = p.angle;
          p.bounces--;
        } else {
          p.dead = true;
          continue;
        }
      }

      const pRad = p.radius || 9;
      if (!p.pierce && !hasLineOfSight(prevX, prevY, p.x, p.y, arena, pRad * 0.6)) {
        p.dead = true;
        p.blockedByPillar = true;
        nctx.spawnPixels(p.x, p.y, 4, getProjectileSparkColor(p), 100);
        continue;
      }

      if (p.friendly) {
        for (const en of nctx.state.enemies) {
          if (!en || en.dead || en.hp <= 0 || (en.isBoss && (en.z || 0) > 28)) continue;
          if (p.hitIds instanceof Set && p.hitIds.has(en)) continue;
          if (Math.hypot(en.x - p.x, en.y - p.y) <= (en.radius || 15) + pRad) {
            if (nctx._rawDamageEnemy) {
              nctx._rawDamageEnemy(en, p.damage, p.knockback || 150, Math.atan2(p.vy, p.vx), {
                heavy: true,
                isProjectile: true,
                cyan: Boolean(p.deflected || p.kind === 'crimson_wave')
              });
            } else {
              const mod = evaluateEnemyDamageModifiers(nctx, en, p.damage, Math.atan2(p.vy, p.vx), {
                isProjectile: true,
                heavy: true,
                cyan: Boolean(p.deflected || p.kind === 'crimson_wave')
              });
              if (!mod.deflected && mod.finalDamage > 0) {
                en.hp -= mod.finalDamage;
                en.hurtFlash = 0.16;
                emitArenaPopup(nctx, en.x, en.y - 18, `-${mod.finalDamage}`, '#7df4ff', 12);
                if (en.isBoss) checkAndTriggerBossPhaseTransition(nctx, en);
                if (en.hp <= 0) nctx.killEnemy(en);
              }
            }
            if (p.pierce) {
              if (!(p.hitIds instanceof Set)) p.hitIds = new Set();
              p.hitIds.add(en);
            } else {
              p.dead = true;
              break;
            }
          }
        }
      } else {
        const projEffect = resolveProjectileEffect(p);
        const projUnblockable = isProjectileUnblockable(p);
        const canDeflect = isProjectileParryable(p);
        for (const pl of living) {
          if ((pl.dashTimer || 0) > 0 && (pl.iframes || 0) > 0) continue;
          const dToPl = Math.hypot(pl.x - p.x, pl.y - p.y);

          if (
            canDeflect &&
            ((pl.shieldActive && (pl.shieldPowerWindow || 0) > 0) || (pl.parryDeflectGrace || 0) > 0) &&
            dToPl <= (pl.radius || 14) + pRad + 36
          ) {
            p.friendly = true;
            p.deflected = true;
            p.attacker = pl;
            p.moveType = 'straight';
            p.homingRate = 0;
            p.curveRate = 0;
            p.sineAmp = 0;
            p.boomerangTime = 0;
            p.splitCount = 0;
            let reflAng = Math.atan2(-(p.vy || 0), -(p.vx || 1));
            if (p.owner && !p.owner.dead) {
              reflAng = Math.atan2(p.owner.y - p.y, p.owner.x - p.x);
            }
            const reflSpd = Math.max(540, Math.hypot(p.vx || 0, p.vy || 0) * 1.85);
            p.vx = Math.cos(reflAng) * reflSpd;
            p.vy = Math.sin(reflAng) * reflSpd;
            p.angle = reflAng;
            p.damage = Math.round((p.damage || 24) * 3.0);
            p.life = Math.max(p.life, 2.0);
            pl.empowered = true;
            pl.parryAttemptOpen = false;
            pl.shieldPowerWindow = 0;
            pl.iframes = Math.max(pl.iframes || 0, 0.28);
            nctx.sfx?.parry?.();
            break;
          } else if (
            pl.shieldActive &&
            (pl.shieldEndurance || 0) > 0 &&
            !projUnblockable &&
            dToPl <= 28 + pRad * 0.72
          ) {
            applyDamageToPlayer(nctx, pl, p.damage, p.x, p.y, {
              canParry: false,
              canShield: true,
              unblockable: false,
              effect: projEffect,
              attacker: p.owner || null
            });
            p.dead = true;
            break;
          } else if (dToPl <= (pl.bulletRadius ?? pl.radius ?? 9) + pRad * 0.82) {
            applyDamageToPlayer(nctx, pl, p.damage, p.x, p.y, {
              canParry: canDeflect,
              canShield: !projUnblockable,
              unblockable: projUnblockable,
              effect: projEffect,
              attacker: p.owner || null
            });
            p.dead = true;
            break;
          }
        }
      }

      if (!p.dead) {
        projs[pWrite++] = p;
      }
    }
    for (let i = initLen; i < projs.length; i++) {
      const child = projs[i];
      if (child && !child.dead) projs[pWrite++] = child;
    }
    projs.length = pWrite;
  }
}

export function updateEnemiesSystem(ctx, dt) {
  const nctx = normalizeCtx(ctx);
  const director = getSquadDirector(nctx);
  director.beginFrame(nctx, dt);

  const hasExternalEngineLoop = Boolean(
    nctx.raw?.externalBallistics ||
      nctx.atlas ||
      nctx.ui ||
      typeof nctx.state.mode === 'string'
  );
  if (!hasExternalEngineLoop) {
    updateHeadlessBallistics(nctx, dt);
  }

  const living = getLivingPlayers(nctx);
  let anyParryWindowNear = false;

  const enemies = nctx.state.enemies;
  // Build zero-allocation spatial hash grids once per frame for O(n) neighbor queries & bullet avoidance
  enemySpatialGrid.rebuild(enemies, isEnemyActiveForGrid);
  hostileProjSpatialGrid.rebuild(nctx.state.projectiles, isHostileProjForGrid);
  const prevUpdateCtx = activeEnemyUpdateCtx;
  activeEnemyUpdateCtx = nctx;

  let sepCount = enemies.length;
  try {
  // Pre-refresh active Chanter / Prior blood tethers so tethered speed buffs apply deterministically
  let hasActiveTetherCaster = false;
  for (let i = 0; i < enemies.length; i++) {
    const c = enemies[i];
    if (
      c &&
      !c.dead &&
      c.hp > 0 &&
      (c.type === 'chanter' || c.type === 'midboss_prior')
    ) {
      hasActiveTetherCaster = true;
      if ((c.spawnTimer || 0) <= 0) {
        refreshChanterTether(nctx, c, dt);
      }
    }
  }

  // Decay compact gritty pixel IMMUNE micro-popups
  if (Array.isArray(nctx.state.immunePings) && nctx.state.immunePings.length > 0) {
    let imWrite = 0;
    for (let i = 0; i < nctx.state.immunePings.length; i++) {
      const ip = nctx.state.immunePings[i];
      if (!ip) continue;
      ip.life -= dt;
      if (ip.life <= 0) continue;
      ip.y += (ip.vy || -24) * dt;
      nctx.state.immunePings[imWrite++] = ip;
    }
    nctx.state.immunePings.length = imWrite;
  }

  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!e || e.dead) continue;
    e._frameStartX = e.x;
    e._frameStartY = e.y;

    e.animTime = (e.animTime || 0) + dt;
    if (e.hurtFlash > 0) e.hurtFlash = Math.max(0, e.hurtFlash - dt);
    if (e.shieldBlockFlash > 0) e.shieldBlockFlash = Math.max(0, e.shieldBlockFlash - dt);
    if (e.immuneFlashTimer > 0) e.immuneFlashTimer = Math.max(0, e.immuneFlashTimer - dt);
    if (e.flinchTimer > 0) e.flinchTimer = Math.max(0, e.flinchTimer - dt);
    if (e.attackCooldown > 0) e.attackCooldown = Math.max(0, e.attackCooldown - dt);
    if (e.staggerImmuneTimer > 0) e.staggerImmuneTimer = Math.max(0, e.staggerImmuneTimer - dt);
    if (e.oneShotFlashTimer > 0) e.oneShotFlashTimer = Math.max(0, e.oneShotFlashTimer - dt);
    if (e.shadowGlyphTimer > 0) e.shadowGlyphTimer = Math.max(0, e.shadowGlyphTimer - dt);

    if (e.isBoss) {
      e.hpTrail = lerp(e.hpTrail ?? e.hp, Math.max(0, e.hp), Math.min(1, dt * 4.5));
    }

    if (e.spawnTimer > 0) {
      e.spawnTimer = Math.max(0, e.spawnTimer - dt);
      const tgt = director.selectTarget(nctx, e);
      if (tgt) e.facing = tgt.x >= e.x ? 1 : -1;
      if (e.type === 'boss_sovereign') updateSovereignOrbitingMoons(e, dt);
      continue;
    }

    // Dynamic Chanter Blood-Tether +25% Speed Buff & Phase/Avenging Speed enforcement
    e._managedTetherState = true;
    const isTethered =
      hasActiveTetherCaster || e._explicitChanterTether
        ? isEnemyChanterTethered(nctx, e)
        : false;
    e.chanterTethered = isTethered;
    const baseEffSpeed = computeEffectiveEnemySpeed(e, isTethered);
    const flinchDamp =
      !e.isBoss &&
      (e.flinchTimer || 0) > 0 &&
      !e.telegraphLocked &&
      !String(e.aiState || '').includes('strike')
        ? 0.32
        : 1.0;
    e.speed = baseEffSpeed * flinchDamp;

    if (e.punishTimer > 0) e.punishTimer = Math.max(0, e.punishTimer - dt);

    // Unified RotMG phase progression + invulnerable ward shield state machine
    if (e.isBoss && !isBossInvulnerable(e)) {
      checkAndTriggerBossPhaseTransition(nctx, e);
    }

    if (isBossInvulnerable(e)) {
      const rem = Math.max(e.invulnTimer || 0, e.phaseRoarTimer || 0) - dt;
      if (rem <= 0) {
        completeBossPhaseTransition(nctx, e);
      } else {
        e.invulnTimer = Math.max(0, rem);
        e.phaseRoarTimer = Math.max(0, rem);
        e.invulnerable = true;
        e.vx = 0;
        e.vy = 0;
        e.steerVx = 0;
        e.steerVy = 0;
        if (e.type === 'boss_sovereign') updateSovereignOrbitingMoons(e, dt);
        continue;
      }
    }

    // Periodic mid-phase reinforcement minion call on Major Bosses if arena minions are depleted
    if (e.isMajorBoss && living.length > 0) {
      e.minionSummonCooldown = (e.minionSummonCooldown ?? 16.0) - dt;
      if (e.minionSummonCooldown <= 0) {
        e.minionSummonCooldown = (e.phase || 1) >= 3 ? 15.0 : 17.5;
        if (countActiveBossMinions(nctx, e.id) < 2) {
          summonBossMinionWave(nctx, e, 'reinforce');
        }
      }
    }

    const handler = ARCHETYPE_HANDLERS[e.type];
    if (handler) {
      if (typeof handler === 'function') {
        handler(nctx, e, dt, director);
      } else if (typeof handler.update === 'function') {
        handler.update(nctx, e, dt, director);
      }
    }

    if (e.dead) continue;

    // Weighty per-archetype knockback integration & damping
    const phys = getArchetypePhysics(e);
    const kbSpeed = Math.hypot(e.vx || 0, e.vy || 0);
    const slideRes = moveAndSlideEntity(
      e,
      (e.vx || 0) * dt,
      (e.vy || 0) * dt,
      nctx.arena
    );
    const damp = Math.exp(-phys.kbDamp * dt);
    e.vx = (e.vx || 0) * damp;
    e.vy = (e.vy || 0) * damp;
    if (Math.abs(e.vx) < 1.5) e.vx = 0;
    if (Math.abs(e.vy) < 1.5) e.vy = 0;
    // Crisp pixel dust skid sparks on weighty knockback slide
    if (kbSpeed > 185 && simRandom() < dt * 16) {
      nctx.spawnPixels(e.x, e.y + (e.radius || 14) * 0.5, 1, '#9c8f96', 48);
    }
    if (e.type === 'boss_sovereign') {
      updateSovereignOrbitingMoons(e, 0);
    }

    // Head-on Pillar-Crash Stun Counterplay (impactDot >= 0.45)
    const isChargingNow =
      Boolean(e.isBullCharging) ||
      (e.type === 'knight' && (e.aiState === 'strike' || e.aiState === 'charge_strike')) ||
      (e.type === 'boss_warden' && e.aiState === 'charge_act') ||
      (e.type === 'midboss_gatekeeper' &&
        (e.aiState === 'charge_act' || e.aiState === 'strike'));

    if (slideRes.hitPillar && slideRes.impactDot >= 0.45 && isChargingNow) {
      const crashDmg = e.isMajorBoss ? 48 : e.isWarden ? 45 : 40;
      e.aiState = 'stagger';
      e.staggerTimer = e.isMajorBoss ? 2.0 : 2.1;
      e.chainsLeft = 0;
      e.eliteFollowupQueued = false;
      e.parryable = false;
      e.isBullCharging = false;
      director.releaseAttackToken(e);
      e.vx = -(e.vx || 0) * 0.3;
      e.vy = -(e.vy || 0) * 0.3;
      const appliedCrash = applyDirectEnemyHpLoss(nctx, e, crashDmg);
      nctx.sfx?.bossSlam?.();
      nctx.addShake(5);
      nctx.spawnPixels(e.x, e.y, 12, '#f4cc7a', 180);
      if (appliedCrash > 0) {
        emitArenaPopup(nctx, e.x, e.y - 24, `-${appliedCrash}`, '#f4cc7a', 12);
      }
      if (e.hp <= 0) {
        nctx.killEnemy(e);
      }
    }

    if (e.parryable && !e.dead) {
      for (const p of living) {
        if (Math.hypot(e.x - p.x, e.y - p.y) < 250) {
          anyParryWindowNear = true;
          break;
        }
      }
    }
  }

  // Four-pass spatial-grid mass-weighted enemy-enemy separation + final strict zero-overlap pass
  sepCount = enemies.length;
  const gridCols = enemySpatialGrid.cols;
  const gridRows = enemySpatialGrid.rows;
  const gridInv = enemySpatialGrid.invCell;
  const sepPad = nctx.arena?.wallPad ?? 56;
  const arenaW = nctx.arena?.w ?? 1440;
  const arenaH = nctx.arena?.h ?? 920;

  for (let pass = 0; pass < 4; pass++) {
    enemySpatialGrid.rebuild(enemies, isEnemyActiveForGrid);
    const heads = enemySpatialGrid.cellHead;
    const next = enemySpatialGrid.nextIdx;
    const stiffness = pass === 0 ? 0.85 : pass === 1 ? 0.85 : pass === 2 ? 0.90 : 1.0;

    for (let i = 0; i < sepCount; i++) {
      const a = enemies[i];
      if (!a || a.dead || a.hp <= 0 || (a.z || 0) > 20) continue;
      const aPhys = getArchetypePhysics(a);
      const aSt = String(a.aiState || '');
      const aAtk = Boolean(
        a.isBoss ||
          (a.tokenHeld || 0) > 0 ||
          aSt === 'approach' ||
          aSt.includes('windup') ||
          aSt.includes('strike') ||
          aSt.endsWith('_act')
      );

      let bcx = Math.floor((a.x || 0) * gridInv);
      let bcy = Math.floor((a.y || 0) * gridInv);
      if (bcx < 0) bcx = 0;
      else if (bcx >= gridCols) bcx = gridCols - 1;
      if (bcy < 0) bcy = 0;
      else if (bcy >= gridRows) bcy = gridRows - 1;

      let checked = 0;
      for (let dcy = -1; dcy <= 1; dcy++) {
        const cy = bcy + dcy;
        if (cy < 0 || cy >= gridRows) continue;
        const rowOff = cy * gridCols;
        for (let dcx = -1; dcx <= 1; dcx++) {
          const cx = bcx + dcx;
          if (cx < 0 || cx >= gridCols) continue;
          let j = heads[rowOff + cx];
          while (j !== -1) {
            const nextJ = next[j];
            if (j > i) {
              const b = enemies[j];
              if (b && !b.dead && b.hp > 0 && (b.z || 0) <= 20) {
                checked++;
                if (checked > MAX_NEIGHBOR_CHECKS) break;
                const dx = a.x - b.x;
                const dy = a.y - b.y;
                const minD = (a.radius || 15) + (b.radius || 15) + 4;
                const distSq = dx * dx + dy * dy;
                if (distSq < minD * minD) {
                  let nx, ny, d;
                  if (distSq > 1e-4) {
                    d = Math.sqrt(distSq);
                    nx = dx / d;
                    ny = dy / d;
                  } else {
                    const ang = (i * 2.39996 + j * 1.61803) % TAU;
                    d = 0;
                    nx = Math.cos(ang);
                    ny = Math.sin(ang);
                  }

                  const overlap = minD - d;
                  const bPhys = getArchetypePhysics(b);
                  const bSt = String(b.aiState || '');
                  const bAtk = Boolean(
                    b.isBoss ||
                      (b.tokenHeld || 0) > 0 ||
                      bSt === 'approach' ||
                      bSt.includes('windup') ||
                      bSt.includes('strike') ||
                      bSt.endsWith('_act')
                  );

                  let wA = bPhys.mass / (aPhys.mass + bPhys.mass);
                  let wB = aPhys.mass / (aPhys.mass + bPhys.mass);
                  if (a.isBoss && !b.isBoss) { wA = 0; wB = 1; }
                  else if (b.isBoss && !a.isBoss) { wA = 1; wB = 0; }
                  else if (aAtk && !bAtk) { wA *= 0.25; wB = 1 - wA; }
                  else if (bAtk && !aAtk) { wB *= 0.25; wA = 1 - wB; }

                  const push = overlap * stiffness;
                  let tx = 0;
                  let ty = 0;
                  if (pass >= 2 && overlap > 1.5) {
                    const nearWallX = a.x <= sepPad + 26 || a.x >= arenaW - sepPad - 26;
                    const nearWallY = a.y <= sepPad + 26 || a.y >= arenaH - sepPad - 26;
                    if (nearWallX) ty = (i % 2 === 0 ? 1 : -1) * overlap * 0.55;
                    if (nearWallY) tx = (i % 2 === 0 ? 1 : -1) * overlap * 0.55;
                    if (!nearWallX && !nearWallY) {
                      tx = -ny * (i % 2 === 0 ? 1 : -1) * overlap * 0.35;
                      ty = nx * (i % 2 === 0 ? 1 : -1) * overlap * 0.35;
                    }
                  }
                  if (wA > 0) {
                    a.x += nx * push * wA + tx * wA;
                    a.y += ny * push * wA + ty * wA;
                  }
                  if (wB > 0) {
                    b.x -= nx * push * wB + tx * wB;
                    b.y -= ny * push * wB + ty * wB;
                  }
                }
              }
            }
            j = nextJ;
          }
          if (checked > MAX_NEIGHBOR_CHECKS) break;
        }
        if (checked > MAX_NEIGHBOR_CHECKS) break;
      }
    }
    for (let i = 0; i < sepCount; i++) {
      const e = enemies[i];
      if (!e || e.dead || e.hp <= 0 || (e.z || 0) > 20) continue;
      resolveArenaBoundsAndPillars(e, nctx.arena);
    }
  }

  // Final strict zero-overlap resolution pass (d >= rA + rB)
  enemySpatialGrid.rebuild(enemies, isEnemyActiveForGrid);
  {
    const heads = enemySpatialGrid.cellHead;
    const next = enemySpatialGrid.nextIdx;
    for (let i = 0; i < sepCount; i++) {
      const a = enemies[i];
      if (!a || a.dead || a.hp <= 0 || (a.z || 0) > 20) continue;
      let bcx = Math.floor((a.x || 0) * gridInv);
      let bcy = Math.floor((a.y || 0) * gridInv);
      if (bcx < 0) bcx = 0;
      else if (bcx >= gridCols) bcx = gridCols - 1;
      if (bcy < 0) bcy = 0;
      else if (bcy >= gridRows) bcy = gridRows - 1;
      for (let dcy = -1; dcy <= 1; dcy++) {
        const cy = bcy + dcy;
        if (cy < 0 || cy >= gridRows) continue;
        const rowOff = cy * gridCols;
        for (let dcx = -1; dcx <= 1; dcx++) {
          const cx = bcx + dcx;
          if (cx < 0 || cx >= gridCols) continue;
          let j = heads[rowOff + cx];
          while (j !== -1) {
            const nextJ = next[j];
            if (j > i) {
              const b = enemies[j];
              if (b && !b.dead && b.hp > 0 && (b.z || 0) <= 20) {
                const dx = a.x - b.x;
                const dy = a.y - b.y;
                const minD = (a.radius || 15) + (b.radius || 15);
                const distSq = dx * dx + dy * dy;
                if (distSq < minD * minD) {
                  let nx, ny, d;
                  if (distSq > 1e-4) {
                    d = Math.sqrt(distSq);
                    nx = dx / d;
                    ny = dy / d;
                  } else {
                    const ang = (i * 2.39996 + j * 1.61803) % TAU;
                    d = 0;
                    nx = Math.cos(ang);
                    ny = Math.sin(ang);
                  }
                  const overlap = minD - d + 0.25;
                  let wA = 0.5;
                  let wB = 0.5;
                  if (a.isBoss && !b.isBoss) { wA = 0; wB = 1; }
                  else if (b.isBoss && !a.isBoss) { wA = 1; wB = 0; }
                  if (wA > 0) {
                    a.x += nx * overlap * wA;
                    a.y += ny * overlap * wA;
                  }
                  if (wB > 0) {
                    b.x -= nx * overlap * wB;
                    b.y -= ny * overlap * wB;
                  }
                }
              }
            }
            j = nextJ;
          }
        }
      }
    }
    for (let i = 0; i < sepCount; i++) {
      const e = enemies[i];
      if (!e || e.dead || e.hp <= 0 || (e.z || 0) > 20) continue;
      resolveArenaBoundsAndPillars(e, nctx.arena);
    }
  }
  } finally {
    activeEnemyUpdateCtx = prevUpdateCtx;
  }

  // Record true post-movement, post-separation instantaneous velocity for smooth co-op extrapolation
  if (dt > 1e-4) {
    for (let i = 0; i < sepCount; i++) {
      const e = enemies[i];
      if (!e || e.dead || !Number.isFinite(e._frameStartX)) continue;
      const dx = e.x - e._frameStartX;
      const dy = e.y - e._frameStartY;
      if (dx * dx + dy * dy <= 14400) {
        e._netVx = dx / dt;
        e._netVy = dy / dt;
      } else {
        e._netVx = 0;
        e._netVy = 0;
      }
    }
  }

    // Update delayed tectonic fissures, smoldering chain-scorch rings & Plague Thurifer miasma waves
  updateEnemyArenaEffects(nctx, dt);
  updateMiasmaWaves(nctx, dt);

  // Multi-player co-op collision for enemy shockwaves (swept ring check so fast rings never tunnel)
  for (const sw of nctx.state.shockwaves) {
    if (!sw || !sw._enemiesCoopHit) continue;
    const prevR = typeof sw.curR === 'number' ? sw.curR : sw.r;
    if (!hasExternalEngineLoop) {
      sw.life -= dt;
    }
    if (sw.life <= 0) continue;
    const t = 1 - clamp(sw.life / (sw.maxLife || 0.36), 0, 1);
    const curR = lerp(sw.r, sw.maxR, t);
    sw.prevR = prevR;
    sw.curR = curR;
    const minBand = Math.min(prevR, curR) - 14;
    const maxBand = Math.max(prevR, curR) + 14;
    if (!(sw.hitTargets instanceof Set)) sw.hitTargets = new Set();
    for (const p of living) {
      if (sw.hitTargets.has(p)) continue;
      if ((p.dashTimer || 0) > 0 && (p.iframes || 0) > 0) continue;
      const d = Math.hypot(p.x - sw.x, p.y - sw.y);
      if (d >= minBand && d <= maxBand) {
        sw.hitTargets.add(p);
        applyDamageToPlayer(nctx, p, sw.damage, sw.x, sw.y, {
          canParry: false,
          canShield: true,
          attacker: sw.owner || null
        });
      }
    }
  }
  if (!hasExternalEngineLoop) {
    const swArr = nctx.state.shockwaves;
    let swWrite = 0;
    for (let i = 0; i < swArr.length; i++) {
      const s = swArr[i];
      if (s && s.life > 0) swArr[swWrite++] = s;
    }
    swArr.length = swWrite;
  }

  for (const proj of nctx.state.projectiles) {
    if (!proj || proj.dead || !isProjectileParryable(proj)) {
      continue;
    }
    for (const p of living) {
      if (Math.hypot(proj.x - p.x, proj.y - p.y) < 150) {
        anyParryWindowNear = true;
        break;
      }
    }
    if (anyParryWindowNear) break;
  }

  nctx.state.parryAlertActive = anyParryWindowNear;
  let enWrite = 0;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e && !e.dead) enemies[enWrite++] = e;
  }
  enemies.length = enWrite;
}

function drawVioletCorridor(g, time, ox, oy, angle, fwdLen, backLen, halfW, prog, isFlash = false) {
  g.save();
  g.translate(Math.round(ox), Math.round(oy));
  g.rotate(angle);
  const totalLen = fwdLen + backLen;
  const pulse = Math.floor(time * 18) % 2 === 0;

  if (isFlash) {
    g.fillStyle = 'rgba(245, 200, 255, 0.72)';
    g.fillRect(-backLen, -halfW, totalLen, halfW * 2);
    g.fillStyle = '#ffffff';
    g.fillRect(-backLen, -Math.round(halfW * 0.45), totalLen, Math.round(halfW * 0.9));
    g.restore();
    return;
  }

  g.fillStyle = 'rgba(180, 42, 255, 0.16)';
  g.fillRect(-backLen, -halfW, totalLen, halfW * 2);

  const curHalf = Math.max(2, Math.round(halfW * prog));
  g.fillStyle = pulse ? 'rgba(235, 148, 255, 0.36)' : 'rgba(205, 88, 255, 0.28)';
  g.fillRect(-backLen, -curHalf, totalLen, curHalf * 2);

  g.strokeStyle = pulse ? '#ffffff' : '#d966ff';
  g.lineWidth = 3;
  g.strokeRect(-backLen, -halfW, totalLen, halfW * 2);

  g.setLineDash([10, 8]);
  g.strokeStyle = pulse ? '#d966ff' : '#ffffff';
  g.lineWidth = 1.5;
  g.strokeRect(-backLen + 3, -halfW + 4, totalLen - 6, halfW * 2 - 8);
  g.restore();
}

function drawConeTelegraph(g, ox, oy, angle, maxR, halfAng, prog, isLocked, isParryNow) {
  g.save();
  g.translate(Math.round(ox), Math.round(oy));
  g.rotate(angle);
  g.fillStyle = isParryNow
    ? 'rgba(125, 244, 255, 0.22)'
    : isLocked
    ? 'rgba(255, 79, 109, 0.24)'
    : 'rgba(224, 36, 67, 0.15)';
  g.beginPath();
  g.moveTo(0, 0);
  g.arc(0, 0, Math.max(4, Math.round(maxR * prog)), -halfAng, halfAng);
  g.closePath();
  g.fill();

  g.strokeStyle = isParryNow
    ? '#7df4ff'
    : isLocked
    ? '#ff4f6d'
    : 'rgba(255, 110, 136, 0.72)';
  g.lineWidth = isLocked ? 2.5 : 2;
  g.beginPath();
  g.moveTo(0, 0);
  g.arc(0, 0, maxR, -halfAng, halfAng);
  g.closePath();
  g.stroke();
  g.restore();
}

function drawParryBoxTelegraph(g, ox, oy, angle, fwdLen, halfW, prog, isLocked, isParryNow) {
  g.save();
  g.translate(Math.round(ox), Math.round(oy));
  g.rotate(angle);
  g.fillStyle = isParryNow
    ? 'rgba(125, 244, 255, 0.22)'
    : isLocked
    ? 'rgba(255, 79, 109, 0.24)'
    : 'rgba(224, 36, 67, 0.14)';
  g.fillRect(0, -halfW, Math.max(4, Math.round(fwdLen * prog)), halfW * 2);

  g.strokeStyle = isParryNow
    ? '#7df4ff'
    : isLocked
    ? '#ff4f6d'
    : 'rgba(255, 110, 136, 0.72)';
  g.lineWidth = isLocked ? 2.5 : 2;
  if (!isLocked) g.setLineDash([6, 4]);
  g.strokeRect(0, -halfW, fwdLen, halfW * 2);
  g.restore();
}

function drawAmberDoubleObbTelegraph(
  g,
  ox,
  oy,
  angle,
  fwdLen,
  halfW,
  prog,
  isLocked,
  isParryNow = false
) {
  g.save();
  g.translate(Math.round(ox), Math.round(oy));
  g.rotate(angle);
  g.fillStyle = isParryNow
    ? 'rgba(125, 244, 255, 0.20)'
    : isLocked
    ? 'rgba(255, 152, 54, 0.24)'
    : 'rgba(255, 152, 54, 0.13)';
  g.fillRect(0, -halfW, Math.max(4, Math.round(fwdLen * prog)), halfW * 2);

  g.strokeStyle = isParryNow ? '#7df4ff' : isLocked ? '#ffe28a' : '#ff9836';
  g.lineWidth = isLocked ? 3 : 2;
  if (!isLocked) g.setLineDash([7, 4]);
  g.strokeRect(0, -halfW, fwdLen, halfW * 2);

  if (fwdLen > 16 && halfW > 6) {
    g.setLineDash([6, 5]);
    g.strokeStyle = isParryNow ? '#ffffff' : '#ff9836';
    g.lineWidth = 1.5;
    g.strokeRect(3, -halfW + 3, fwdLen - 6, (halfW - 3) * 2);
  }
  g.restore();
}

function drawAmberConeTelegraph(g, ox, oy, angle, maxR, halfAng, prog, isLocked) {
  g.save();
  g.translate(Math.round(ox), Math.round(oy));
  g.rotate(angle);
  g.fillStyle = isLocked ? 'rgba(255, 152, 54, 0.25)' : 'rgba(255, 152, 54, 0.14)';
  g.beginPath();
  g.moveTo(0, 0);
  g.arc(0, 0, Math.max(4, Math.round(maxR * prog)), -halfAng, halfAng);
  g.closePath();
  g.fill();

  g.strokeStyle = isLocked ? '#ffe28a' : '#ff9836';
  g.lineWidth = isLocked ? 3 : 2;
  g.beginPath();
  g.moveTo(0, 0);
  g.arc(0, 0, maxR, -halfAng, halfAng);
  g.closePath();
  g.stroke();

  if (maxR > 16) {
    g.setLineDash([6, 5]);
    g.strokeStyle = '#ff9836';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(0, 0, maxR - 5, -halfAng, halfAng);
    g.stroke();
  }
  g.restore();
}

function drawAmberCircleTelegraph(g, cx, cy, radius, prog, isLocked, shockwavePreviewR = 0) {
  g.save();
  g.translate(Math.round(cx), Math.round(cy));
  g.fillStyle = isLocked ? 'rgba(255, 152, 54, 0.25)' : 'rgba(255, 152, 54, 0.13)';
  g.beginPath();
  g.arc(0, 0, Math.max(4, Math.round(radius * prog)), 0, TAU);
  g.fill();

  g.strokeStyle = isLocked ? '#ffe28a' : '#ff9836';
  g.lineWidth = isLocked ? 3 : 2;
  g.beginPath();
  g.arc(0, 0, radius, 0, TAU);
  g.stroke();

  g.setLineDash([6, 5]);
  g.strokeStyle = '#ff9836';
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(0, 0, Math.max(6, radius - 5), 0, TAU);
  g.stroke();

  if (shockwavePreviewR > radius) {
    g.setLineDash([4, 6]);
    g.strokeStyle = 'rgba(255, 180, 92, 0.52)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(0, 0, shockwavePreviewR, 0, TAU);
    g.stroke();
  }
  g.restore();
}

function drawAmberAnnularTelegraph(g, cx, cy, innerR, outerR, prog, isLocked) {
  g.save();
  g.translate(Math.round(cx), Math.round(cy));
  const curOuter = Math.round(lerp(innerR, outerR, prog));

  // Progressive Amber danger donut fill (strictly outside innerR safe eye!)
  g.fillStyle = isLocked ? 'rgba(255, 152, 54, 0.26)' : 'rgba(255, 152, 54, 0.15)';
  g.beginPath();
  g.arc(0, 0, curOuter, 0, TAU, false);
  g.arc(0, 0, innerR, 0, TAU, true);
  g.fill();

  // Outer Bold Amber double hazard ring
  g.strokeStyle = isLocked ? '#ffe28a' : '#ff9836';
  g.lineWidth = isLocked ? 3 : 2;
  g.beginPath();
  g.arc(0, 0, outerR, 0, TAU);
  g.stroke();

  g.setLineDash([7, 5]);
  g.strokeStyle = '#ff9836';
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(0, 0, outerR - 5, 0, TAU);
  g.stroke();

  // Crisp inner 55px safe-eye border signaling inward dash safety
  g.setLineDash([]);
  g.strokeStyle = isLocked ? '#9ef7d8' : '#ffe28a';
  g.lineWidth = 2.5;
  g.beginPath();
  g.arc(0, 0, innerR, 0, TAU);
  g.stroke();

  g.setLineDash([4, 4]);
  g.strokeStyle = 'rgba(158, 247, 216, 0.65)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(0, 0, Math.max(8, innerR - 5), 0, TAU);
  g.stroke();
  g.restore();
}

function drawWraithPreArrivalGlyph(g, time, x0, y0, x1, y1, prog) {
  const pulse = Math.floor(time * 24) % 2 === 0;
  const gx = Math.round(x1);
  const gy = Math.round(y1 + 4);

  g.save();
  // Dashed shadow tether from blink origin to arrival glyph
  g.strokeStyle = pulse ? 'rgba(224, 36, 67, 0.72)' : 'rgba(199, 155, 255, 0.68)';
  g.lineWidth = 2;
  g.setLineDash([6, 5]);
  g.beginPath();
  g.moveTo(Math.round(x0), Math.round(y0 - 6));
  g.lineTo(gx, gy - 8);
  g.stroke();

  // Pulsing dark-crimson/violet Shadow Arrival Glyph
  g.setLineDash([]);
  const r = Math.round(lerp(24, 15, prog));
  g.fillStyle = 'rgba(148, 34, 96, 0.24)';
  g.beginPath();
  g.moveTo(gx, gy - r);
  g.lineTo(gx + Math.round(r * 1.25), gy);
  g.lineTo(gx, gy + r);
  g.lineTo(gx - Math.round(r * 1.25), gy);
  g.closePath();
  g.fill();

  g.strokeStyle = pulse ? '#ff4f6d' : '#c79bff';
  g.lineWidth = 2.5;
  g.stroke();

  g.strokeStyle = '#ffffff';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(gx - 6, gy);
  g.lineTo(gx + 6, gy);
  g.moveTo(gx, gy - 6);
  g.lineTo(gx, gy + 6);
  g.stroke();
  g.restore();
}

function drawEnemyArenaEffectsTelegraphs(nctx, g, time) {
  const effects = nctx.state.enemyArenaEffects;
  if (!Array.isArray(effects) || effects.length === 0) return;

  for (const eff of effects) {
    if (!eff) continue;
    if (eff.kind === 'tectonic_fissure') {
      const pulse = Math.floor(time * 22) % 2 === 0;
      const prog = eff.erupted
        ? 1
        : clamp(1 - eff.delay / (eff.maxDelay || 0.36), 0, 1);

      for (const off of eff.prongs) {
        g.save();
        g.translate(Math.round(eff.ox), Math.round(eff.oy));
        g.rotate(eff.angle + off);

        if (eff.erupted) {
          const a = clamp(eff.flashTimer / (eff.maxFlash || 0.22), 0, 1);
          g.fillStyle = `rgba(255, 172, 68, ${0.65 * a})`;
          g.fillRect(0, -eff.halfWidth, eff.length, eff.halfWidth * 2);
          g.fillStyle = `rgba(255, 244, 198, ${0.85 * a})`;
          g.fillRect(0, -Math.round(eff.halfWidth * 0.42), eff.length, Math.round(eff.halfWidth * 0.84));
        } else {
          g.fillStyle = pulse ? 'rgba(255, 152, 54, 0.28)' : 'rgba(255, 120, 36, 0.20)';
          g.fillRect(0, -eff.halfWidth, eff.length, eff.halfWidth * 2);

          g.strokeStyle = pulse ? '#ffe28a' : '#ff9836';
          g.lineWidth = 3;
          g.strokeRect(0, -eff.halfWidth, eff.length, eff.halfWidth * 2);

          g.setLineDash([7, 5]);
          g.strokeStyle = '#ff9836';
          g.lineWidth = 1.5;
          g.strokeRect(3, -eff.halfWidth + 4, eff.length - 6, (eff.halfWidth - 4) * 2);

          // Locked glowing jagged seismic crack down center spine
          g.setLineDash([]);
          g.strokeStyle = pulse ? '#ffffff' : '#ffe28a';
          g.lineWidth = 2.5;
          const crackLen = Math.max(24, Math.round(eff.length * (0.35 + 0.65 * prog)));
          g.beginPath();
          g.moveTo(0, 0);
          for (let x = 22; x <= crackLen; x += 22) {
            const zig = ((x / 22) % 2 === 0 ? 1 : -1) * 5;
            g.lineTo(x, zig);
          }
          g.stroke();
        }
        g.restore();
      }
    } else if (eff.kind === 'chain_scorch_ring') {
      const a = clamp(eff.life / (eff.maxLife || 1.6), 0, 1);
      g.save();
      g.translate(Math.round(eff.ox), Math.round(eff.oy));
      g.fillStyle = `rgba(255, 118, 38, ${0.14 * a})`;
      g.beginPath();
      g.arc(0, 0, eff.outerR, 0, TAU, false);
      g.arc(0, 0, eff.innerR, 0, TAU, true);
      g.fill();

      g.setLineDash([8, 6]);
      g.strokeStyle = `rgba(255, 168, 76, ${0.62 * a})`;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(0, 0, eff.outerR, 0, TAU);
      g.stroke();
      g.beginPath();
      g.arc(0, 0, eff.innerR, 0, TAU);
      g.stroke();
      g.restore();
    }
  }
}

function drawBoxTelegraph(g, ox, oy, angle, fwdLen, backLen, halfW, prog, isLocked, isParryNow) {
  const totalLen = fwdLen + backLen;
  g.save();
  g.translate(Math.round(ox), Math.round(oy));
  g.rotate(angle);
  g.fillStyle = isParryNow
    ? 'rgba(125, 244, 255, 0.20)'
    : isLocked
    ? 'rgba(255, 152, 54, 0.24)'
    : 'rgba(255, 152, 54, 0.13)';
  g.fillRect(-backLen, -halfW, Math.max(4, Math.round(totalLen * prog)), halfW * 2);

  g.strokeStyle = isParryNow ? '#7df4ff' : isLocked ? '#ffe28a' : '#ff9836';
  g.lineWidth = isLocked ? 2.5 : 2;
  if (!isLocked) g.setLineDash([6, 4]);
  g.strokeRect(-backLen, -halfW, totalLen, halfW * 2);
  g.restore();
}

function drawRingTelegraph(g, cx, cy, innerR, outerR, prog, isLocked, isParryNow) {
  g.save();
  g.translate(Math.round(cx), Math.round(cy));
  const curOuter = Math.round(lerp(innerR, outerR, prog));
  g.strokeStyle = isParryNow ? '#7df4ff' : isLocked ? '#c79bff' : 'rgba(199, 155, 255, 0.72)';
  g.lineWidth = isLocked ? 2.5 : 2;
  g.beginPath();
  g.arc(0, 0, outerR, 0, TAU);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, innerR, 0, TAU);
  g.stroke();

  g.fillStyle = isParryNow ? 'rgba(125, 244, 255, 0.18)' : 'rgba(199, 155, 255, 0.18)';
  g.beginPath();
  g.arc(0, 0, curOuter, 0, TAU, false);
  g.arc(0, 0, innerR, 0, TAU, true);
  g.fill();
  g.restore();
}

function drawMiasmaWaves(nctx, g, time) {
  const waves = nctx.state.miasmaWaves;
  if (!Array.isArray(waves) || waves.length === 0) return;

  const pulse = Math.floor(time * 16) % 2 === 0;
  for (const w of waves) {
    if (!w) continue;
    const maxR = w.maxR || CENSER_WAVE_MAX_R;
    if (w.r >= maxR) continue;

    const halfThick = (w.thickness || CENSER_WAVE_THICKNESS) * 0.5;
    const innerR = Math.max(8, w.r - halfThick);
    const outerR = w.r + halfThick;
    const halfAng = w.halfAngle || CENSER_WAVE_HALF_ANGLE;
    const a0 = w.angle - halfAng;
    const a1 = w.angle + halfAng;
    const fade = w.r > maxR - 64 ? clamp((maxR - w.r) / 64, 0.16, 1) : 1;

    g.save();
    g.globalAlpha = fade;
    g.translate(Math.round(w.x), Math.round(w.y));

    // Multi-layered Bold Amber miasma sector band
    g.fillStyle = pulse ? 'rgba(255, 152, 54, 0.30)' : 'rgba(255, 130, 42, 0.24)';
    g.beginPath();
    g.arc(0, 0, outerR, a0, a1, false);
    g.arc(0, 0, innerR, a1, a0, true);
    g.closePath();
    g.fill();

    // Hot leading crest arc
    g.strokeStyle = '#ffe28a';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(0, 0, outerR, a0, a1, false);
    g.stroke();

    // Secondary mid-band & trailing dashed miasma arcs
    g.strokeStyle = '#ff9836';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(0, 0, w.r, a0, a1, false);
    g.stroke();

    g.setLineDash([6, 4]);
    g.beginPath();
    g.arc(0, 0, innerR, a0, a1, false);
    g.stroke();

    // Crisp integer pixel miasma fume embers along the expanding front
    g.setLineDash([]);
    for (let s = -2; s <= 2; s++) {
      const sa = w.angle + (s * halfAng) / 2.3;
      const sr = w.r + ((s + (pulse ? 1 : 0)) % 2 === 0 ? 4 : -4);
      const px = Math.round(Math.cos(sa) * sr);
      const py = Math.round(Math.sin(sa) * sr);
      g.fillStyle = s % 2 === 0 ? '#ffe28a' : '#ff9836';
      g.fillRect(px - 2, py - 2, 4, 4);
    }

    g.restore();
  }
}

// ============================================================================
// P4 DISTINCT MELEE ATTACK TELEGRAPHS & 1:1 HIT-SHAPE IMPACT RENDERERS
// Gritty bare-bones pixel art (#09070b hard outlines, zero smooth gradients/blur).
// Every attack shape comes directly from getMeleeAttackShape(e) for strict 1:1 parity.
// ============================================================================
function drawPixelChevron(g, cx, cy, halfH, thick, col) {
  const x = Math.round(cx);
  const y = Math.round(cy);
  const h = Math.max(4, Math.round(halfH));
  g.fillStyle = '#09070b';
  g.fillRect(x - thick - 1, y - h - 1, thick + 3, 4);
  g.fillRect(x - thick - 1, y + h - 3, thick + 3, 4);
  g.fillStyle = col;
  const steps = Math.max(3, Math.round(h / 2));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const px = Math.round(x - h * 0.65 * (1 - t));
    const pyOff = Math.round(h * (1 - t));
    g.fillRect(px, y - pyOff - 1, thick, 2);
    g.fillRect(px, y + pyOff - 1, thick, 2);
  }
}

export function drawMeleeAttackTelegraph(g, e, time = 0) {
  const shape = getMeleeAttackShape(e);
  if (!shape) return;
  const { prog, isLocked, isParryNow } = getWindupTelegraphMeta(e);
  const pulse = Math.floor(time * 20) % 2 === 0;

  if (shape.attackType === 'lunge') {
    const len = shape.length;
    const hw = shape.halfWidth;
    const fillLen = Math.max(8, Math.round(len * prog));
    const rimCol = isParryNow ? '#7df4ff' : isLocked ? '#ff4f6d' : '#e02443';
    const fillCol = isParryNow
      ? 'rgba(92, 225, 255, 0.24)'
      : isLocked
      ? 'rgba(255, 79, 109, 0.24)'
      : 'rgba(224, 36, 67, 0.14)';

    g.save();
    g.translate(Math.round(shape.ox), Math.round(shape.oy));
    g.rotate(shape.angle);

    g.fillStyle = fillCol;
    g.fillRect(0, -hw, fillLen, hw * 2);

    g.strokeStyle = '#09070b';
    g.lineWidth = 4;
    g.strokeRect(0, -hw, len, hw * 2);

    g.strokeStyle = rimCol;
    g.lineWidth = isLocked ? 2.5 : 2;
    if (!isLocked) g.setLineDash([6, 4]);
    g.strokeRect(0, -hw, len, hw * 2);
    g.setLineDash([]);

    g.fillStyle = isParryNow ? '#e8fdff' : '#ffd8de';
    g.fillRect(6, -1, Math.max(4, Math.round(len - 18)), 2);
    const march = Math.round((time * 95) % 28);
    for (let x = 22 + march; x < len - 10; x += 28) {
      drawPixelChevron(g, x, 0, Math.min(10, hw - 4), 2, isParryNow ? '#7df4ff' : '#fff2b8');
    }

    g.fillStyle = isParryNow ? '#ffffff' : '#ff4f6d';
    g.fillRect(len - 8, -hw + 2, 3, (hw - 2) * 2);
    g.fillRect(len - 5, -Math.max(3, Math.round(hw * 0.55)), 3, Math.max(6, Math.round(hw * 1.1)));
    g.fillRect(len - 2, -2, 3, 4);
    g.restore();
    return;
  }

  if (shape.attackType === 'wide_sweep') {
    const rad = shape.radius;
    const ha = shape.halfAngle;
    const dir = shape.sweepDir || 1;
    const rimCol = isParryNow
      ? '#7df4ff'
      : isLocked
      ? '#ff6b4a'
      : '#ff9836';
    const fillCol = isParryNow
      ? 'rgba(92, 225, 255, 0.22)'
      : isLocked
      ? 'rgba(255, 140, 54, 0.24)'
      : 'rgba(255, 140, 54, 0.14)';

    g.save();
    g.translate(Math.round(shape.ox), Math.round(shape.oy));
    g.rotate(shape.angle);

    g.fillStyle = fillCol;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, Math.max(8, Math.round(rad * (0.28 + 0.72 * prog))), -ha, ha);
    g.closePath();
    g.fill();

    g.strokeStyle = '#09070b';
    g.lineWidth = 4.5;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, rad, -ha, ha);
    g.closePath();
    g.stroke();

    g.strokeStyle = rimCol;
    g.lineWidth = isLocked ? 2.5 : 2;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, rad, -ha, ha);
    g.closePath();
    g.stroke();

    g.setLineDash([7, 5]);
    g.strokeStyle = isParryNow ? '#e8fdff' : '#ff9836';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(0, 0, Math.round(rad * 0.72), -ha, ha);
    g.stroke();
    g.setLineDash([]);

    const tickCount = 7;
    for (let k = 0; k <= tickCount; k++) {
      const ta = -ha + (k / tickCount) * ha * 2;
      const tx = Math.round(Math.cos(ta) * rad);
      const ty = Math.round(Math.sin(ta) * rad);
      g.fillStyle = '#09070b';
      g.fillRect(tx - 2, ty - 2, 5, 5);
      g.fillStyle = rimCol;
      g.fillRect(tx - 1, ty - 1, 3, 3);
    }

    const startA = -ha * dir;
    const endA = ha * dir;
    const curWiper = lerp(startA, endA, prog);
    g.strokeStyle = isParryNow ? '#ffffff' : '#ffe28a';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(Math.round(Math.cos(curWiper) * rad), Math.round(Math.sin(curWiper) * rad));
    g.stroke();
    g.restore();
    return;
  }

  if (shape.attackType === 'ground_slam') {
    const cx = Math.round(shape.cx);
    const cy = Math.round(shape.cy);
    const rad = shape.radius;
    const fillR = Math.max(8, Math.round(rad * prog));
    const rimCol = isParryNow ? '#7df4ff' : isLocked ? '#ffe28a' : '#ff9836';

    g.save();
    g.translate(cx, cy);

    g.fillStyle = isParryNow
      ? 'rgba(92, 225, 255, 0.24)'
      : isLocked
      ? 'rgba(255, 136, 42, 0.28)'
      : 'rgba(255, 152, 54, 0.15)';
    g.beginPath();
    g.arc(0, 0, fillR, 0, TAU);
    g.fill();

    g.strokeStyle = '#09070b';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(0, 0, rad, 0, TAU);
    g.stroke();

    g.strokeStyle = rimCol;
    g.lineWidth = isLocked ? 3 : 2;
    g.beginPath();
    g.arc(0, 0, rad, 0, TAU);
    g.stroke();

    g.setLineDash([6, 4]);
    g.strokeStyle = isParryNow ? '#e8fdff' : '#ff7224';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(0, 0, Math.max(10, rad - 7), 0, TAU);
    g.stroke();
    g.setLineDash([]);

    const crackR = Math.round(rad * (0.35 + 0.62 * prog));
    g.strokeStyle = isParryNow ? '#e8fdff' : isLocked && pulse ? '#ffffff' : '#ffe28a';
    g.lineWidth = 2;
    for (let k = 0; k < 8; k++) {
      const a = (k * TAU) / 8 + 0.2;
      const midR = Math.round(crackR * 0.55);
      const zig = (k % 2 === 0 ? 1 : -1) * 0.12;
      g.beginPath();
      g.moveTo(Math.round(Math.cos(a) * 8), Math.round(Math.sin(a) * 8));
      g.lineTo(Math.round(Math.cos(a + zig) * midR), Math.round(Math.sin(a + zig) * midR));
      g.lineTo(Math.round(Math.cos(a) * crackR), Math.round(Math.sin(a) * crackR));
      g.stroke();
    }

    g.fillStyle = '#09070b';
    g.fillRect(-10, -2, 20, 4);
    g.fillRect(-2, -10, 4, 20);
    g.fillStyle = isParryNow ? '#7df4ff' : isLocked ? '#ffffff' : '#ffe28a';
    g.fillRect(-8, -1, 16, 2);
    g.fillRect(-1, -8, 2, 16);

    if (e.isElite && e.type === 'shieldbearer') {
      g.setLineDash([4, 6]);
      g.strokeStyle = 'rgba(255, 180, 92, 0.52)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(0, 0, 128, 0, TAU);
      g.stroke();
    }
    g.restore();
    return;
  }

  if (shape.attackType === 'multi_combo') {
    const rad = shape.radius;
    const ha = shape.halfAngle;
    const step = shape.step || 1;
    const total = shape.total || 3;
    const isFin = Boolean(shape.isFinisher);
    const rimCol = isParryNow ? '#7df4ff' : isFin ? '#ff3558' : isLocked ? '#ff6484' : '#e02443';
    const fillCol = isParryNow
      ? 'rgba(92, 225, 255, 0.24)'
      : isFin
      ? 'rgba(255, 53, 88, 0.28)'
      : 'rgba(224, 36, 67, 0.18)';

    g.save();
    g.translate(Math.round(shape.ox), Math.round(shape.oy));
    g.rotate(shape.angle);

    g.fillStyle = fillCol;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, Math.max(8, Math.round(rad * (0.35 + 0.65 * prog))), -ha, ha);
    g.closePath();
    g.fill();

    g.strokeStyle = '#09070b';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, rad, -ha, ha);
    g.closePath();
    g.stroke();

    g.strokeStyle = rimCol;
    g.lineWidth = isFin ? 3 : 2.2;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, rad, -ha, ha);
    g.closePath();
    g.stroke();

    const midX = Math.round(rad * 0.56);
    const span = Math.round(rad * 0.34);
    g.strokeStyle = isParryNow ? '#ffffff' : isFin ? '#ffe28a' : '#ffd8de';
    g.lineWidth = isFin ? 3 : 2.5;
    if (isFin || step % 2 === 1) {
      g.beginPath();
      g.moveTo(midX - Math.round(span * 0.5), -span);
      g.lineTo(midX + Math.round(span * 0.5), span);
      g.stroke();
    }
    if (isFin || step % 2 === 0) {
      g.beginPath();
      g.moveTo(midX - Math.round(span * 0.5), span);
      g.lineTo(midX + Math.round(span * 0.5), -span);
      g.stroke();
    }

    for (let b = 0; b < total; b++) {
      const ba = total === 1 ? 0 : lerp(-ha * 0.48, ha * 0.48, b / (total - 1));
      const bx = Math.round(Math.cos(ba) * (rad + 7));
      const by = Math.round(Math.sin(ba) * (rad + 7));
      const active = b < step;
      g.fillStyle = '#09070b';
      g.fillRect(bx - 4, by - 4, 8, 8);
      g.fillStyle = active ? (isParryNow ? '#7df4ff' : isFin ? '#ffe28a' : '#ff4f6d') : '#2a2232';
      g.fillRect(bx - 3, by - 3, 6, 6);
    }
    g.restore();
    return;
  }

  if (shape.attackType === 'charge') {
    const len = shape.length;
    const hw = shape.halfWidth;
    const fillLen = Math.max(10, Math.round(len * prog));
    const railCol = isParryNow ? '#7df4ff' : isLocked ? '#ffe28a' : '#ff9836';
    const fillCol = isParryNow
      ? 'rgba(92, 225, 255, 0.22)'
      : isLocked
      ? 'rgba(255, 152, 54, 0.26)'
      : 'rgba(255, 152, 54, 0.14)';

    g.save();
    g.translate(Math.round(shape.ox), Math.round(shape.oy));
    g.rotate(shape.angle);

    g.fillStyle = fillCol;
    g.fillRect(0, -hw, fillLen, hw * 2);

    g.strokeStyle = '#09070b';
    g.lineWidth = 5;
    g.strokeRect(0, -hw, len, hw * 2);

    g.strokeStyle = railCol;
    g.lineWidth = isLocked ? 3 : 2;
    if (!isLocked) g.setLineDash([8, 4]);
    g.strokeRect(0, -hw, len, hw * 2);

    g.setLineDash([6, 5]);
    g.strokeStyle = isParryNow ? '#ffffff' : '#ff6b2b';
    g.lineWidth = 1.5;
    g.strokeRect(3, -hw + 5, Math.max(4, len - 6), Math.max(4, (hw - 5) * 2));
    g.setLineDash([]);

    const scroll = Math.round((time * 130) % 38);
    for (let x = 28 + scroll; x < len - 14; x += 38) {
      drawPixelChevron(g, x, 0, hw - 7, 3, isParryNow ? '#e8fdff' : '#ffe28a');
    }

    g.fillStyle = '#09070b';
    g.fillRect(len - 5, -hw - 3, 8, hw * 2 + 6);
    g.fillStyle = isParryNow ? '#7df4ff' : '#ffe28a';
    g.fillRect(len - 3, -hw - 1, 4, hw * 2 + 2);
    g.restore();
  }
}

export function drawMeleeStrikeHitShape(g, e, time = 0) {
  const shape = getMeleeAttackShape(e);
  if (!shape) return;
  const flash = Math.floor(time * 30) % 2 === 0;

  if (shape.attackType === 'lunge') {
    const len = shape.length;
    const hw = shape.halfWidth;
    g.save();
    g.translate(Math.round(shape.ox), Math.round(shape.oy));
    g.rotate(shape.angle);
    g.fillStyle = 'rgba(255, 79, 109, 0.36)';
    g.fillRect(0, -hw, len, hw * 2);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2.5;
    g.strokeRect(0, -hw, len, hw * 2);
    g.fillStyle = '#09070b';
    g.fillRect(4, -5, len - 6, 10);
    g.fillStyle = flash ? '#ffffff' : '#ff4f6d';
    g.fillRect(6, -3, len - 10, 6);
    g.fillStyle = '#7df4ff';
    g.fillRect(10, -1, Math.max(4, len - 16), 2);
    g.restore();
    return;
  }

  if (shape.attackType === 'wide_sweep') {
    const rad = shape.radius;
    const ha = shape.halfAngle;
    g.save();
    g.translate(Math.round(shape.ox), Math.round(shape.oy));
    g.rotate(shape.angle);
    g.fillStyle = 'rgba(255, 168, 72, 0.36)';
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, rad, -ha, ha);
    g.closePath();
    g.fill();
    g.strokeStyle = '#09070b';
    g.lineWidth = 9;
    g.beginPath();
    g.arc(0, 0, rad - 3, -ha, ha);
    g.stroke();
    g.strokeStyle = flash ? '#ffffff' : '#ffe28a';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(0, 0, rad - 3, -ha, ha);
    g.stroke();
    g.strokeStyle = '#ff6b4a';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, rad, -ha, ha);
    g.closePath();
    g.stroke();
    g.restore();
    return;
  }

  if (shape.attackType === 'ground_slam') {
    const cx = Math.round(shape.cx);
    const cy = Math.round(shape.cy);
    const rad = shape.radius;
    g.save();
    g.translate(cx, cy);
    g.fillStyle = 'rgba(255, 152, 54, 0.42)';
    g.beginPath();
    g.arc(0, 0, rad, 0, TAU);
    g.fill();
    g.strokeStyle = '#09070b';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(0, 0, rad, 0, TAU);
    g.stroke();
    g.strokeStyle = flash ? '#ffffff' : '#ffe28a';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(0, 0, rad, 0, TAU);
    g.stroke();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2.5;
    for (let k = 0; k < 8; k++) {
      const a = (k * TAU) / 8 + 0.2;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.round(Math.cos(a) * rad), Math.round(Math.sin(a) * rad));
      g.stroke();
    }
    g.restore();
    return;
  }

  if (shape.attackType === 'multi_combo') {
    const rad = shape.radius;
    const ha = shape.halfAngle;
    const step = shape.step || 1;
    const isFin = Boolean(shape.isFinisher);
    g.save();
    g.translate(Math.round(shape.ox), Math.round(shape.oy));
    g.rotate(shape.angle);
    g.fillStyle = isFin ? 'rgba(255, 79, 109, 0.44)' : 'rgba(255, 104, 136, 0.34)';
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, rad, -ha, ha);
    g.closePath();
    g.fill();
    g.strokeStyle = flash ? '#ffffff' : isFin ? '#ffe28a' : '#ff4f6d';
    g.lineWidth = isFin ? 3.5 : 2.5;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, rad, -ha, ha);
    g.closePath();
    g.stroke();
    const midX = Math.round(rad * 0.56);
    const span = Math.round(rad * 0.42);
    g.strokeStyle = '#ffffff';
    g.lineWidth = isFin ? 5 : 3.5;
    if (isFin || step % 2 === 1) {
      g.beginPath();
      g.moveTo(midX - Math.round(span * 0.55), -span);
      g.lineTo(midX + Math.round(span * 0.55), span);
      g.stroke();
    }
    if (isFin || step % 2 === 0) {
      g.beginPath();
      g.moveTo(midX - Math.round(span * 0.55), span);
      g.lineTo(midX + Math.round(span * 0.55), -span);
      g.stroke();
    }
    g.restore();
    return;
  }

  if (shape.attackType === 'charge') {
    const len = shape.length;
    const hw = shape.halfWidth;
    const traveled = Math.hypot((e.x || shape.ox) - shape.ox, (e.y || shape.oy) - shape.oy);
    const sweptLen = clamp(Math.round(traveled + 32), 40, len);
    g.save();
    g.translate(Math.round(shape.ox), Math.round(shape.oy));
    g.rotate(shape.angle);
    g.strokeStyle = 'rgba(255, 226, 138, 0.65)';
    g.lineWidth = 2;
    g.strokeRect(0, -hw, len, hw * 2);
    g.fillStyle = 'rgba(255, 152, 54, 0.44)';
    g.fillRect(0, -hw, sweptLen, hw * 2);
    g.strokeStyle = flash ? '#ffffff' : '#ffe28a';
    g.lineWidth = 3;
    g.strokeRect(0, -hw, sweptLen, hw * 2);
    g.fillStyle = '#ffffff';
    g.fillRect(Math.max(0, sweptLen - 8), -hw + 2, 6, hw * 2 - 4);
    g.restore();
  }
}

function drawSummonerRitualTelegraph(g, e, time) {
  const { prog, isLocked } = getWindupTelegraphMeta(e);
  const cx = Math.round(e.x);
  const cy = Math.round(e.y + 4);
  const pulse = Math.floor(time * 16) % 2 === 0;
  const r = 24 + Math.round(prog * 8);

  g.save();
  g.strokeStyle = '#09070b';
  g.lineWidth = 4;
  g.beginPath();
  g.arc(cx, cy, r, 0, TAU);
  g.stroke();

  g.strokeStyle = isLocked && pulse ? '#ffffff' : '#c79bff';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(cx, cy, r, 0, TAU);
  g.stroke();

  for (let k = 0; k < 4; k++) {
    const a = time * 2.8 + (k * TAU) / 4;
    const rx = Math.round(cx + Math.cos(a) * r);
    const ry = Math.round(cy + Math.sin(a) * r);
    g.fillStyle = '#09070b';
    g.fillRect(rx - 3, ry - 3, 6, 6);
    g.fillStyle = k % 2 === 0 ? '#ff4f6d' : '#c79bff';
    g.fillRect(rx - 2, ry - 2, 4, 4);
  }

  const pts = Array.isArray(e.summonTargets) ? e.summonTargets : [];
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    if (!pt) continue;
    const tx = Math.round(pt.x);
    const ty = Math.round(pt.y);
    g.strokeStyle = 'rgba(199, 155, 255, 0.72)';
    g.lineWidth = 2;
    g.setLineDash([5, 4]);
    g.beginPath();
    g.moveTo(cx, cy - 10);
    g.lineTo(tx, ty);
    g.stroke();
    g.setLineDash([]);

    const gr = Math.round(12 + prog * 10);
    g.fillStyle = 'rgba(199, 155, 255, 0.22)';
    g.beginPath();
    g.arc(tx, ty, gr, 0, TAU);
    g.fill();
    g.strokeStyle = isLocked ? '#ff4f6d' : '#c79bff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(tx, ty, 20, 0, TAU);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.fillRect(tx - 2, ty - 2, 4, 4);
  }
  g.restore();
}

export function drawEnemyTelegraphs(ctx, g) {
  const nctx = normalizeCtx(ctx);
  const canvasCtx = g || nctx.raw?.g || nctx.raw?.canvasCtx;
  if (!canvasCtx) return;

  const time = nctx.state.time || 0;

  drawEnemyArenaEffectsTelegraphs(nctx, canvasCtx, time);
  drawMiasmaWaves(nctx, canvasCtx, time);

  for (const e of nctx.state.enemies) {
    if (!e || e.dead) continue;

    if (e.spawnTimer > 0) {
      const st = 1 - e.spawnTimer / (e.maxSpawnTimer || 0.5);
      const sr = Math.round((e.isBoss ? 40 : 20) * (0.5 + st * 0.5));
      canvasCtx.save();
      canvasCtx.translate(Math.round(e.x), Math.round(e.y + 4));
      canvasCtx.strokeStyle = e.isElite ? '#f4cc7a' : '#e02443';
      canvasCtx.lineWidth = 2;
      canvasCtx.strokeRect(-sr, -Math.round(sr * 0.5), sr * 2, Math.round(sr));
      canvasCtx.restore();
      continue;
    }

    const handler = ARCHETYPE_HANDLERS[e.type];
    if (handler && typeof handler.drawTelegraph === 'function') {
      handler.drawTelegraph(nctx, e, canvasCtx);
      continue;
    }

    if (e.isBoss && e.oneShotFlashTimer > 0) {
      const armCount = e.type === 'boss_sovereign' ? 6 : 4;
      for (let arm = 0; arm < armCount; arm++) {
        drawVioletCorridor(
          canvasCtx,
          time,
          e.anchorX,
          e.anchorY,
          e.strikeAngle + (arm * TAU) / armCount,
          960,
          0,
          30,
          1,
          true
        );
      }
    }

    const prog =
      e.windupDuration > 0 ? clamp(1 - e.aiTimer / e.windupDuration, 0, 1) : 0;
    const isLocked = Boolean(e.telegraphLocked || e.aiTimer <= (e.lockDuration || 0.35));
    const isParryNow = Boolean(e.parryable);
    const ox = isLocked && typeof e.lockX === 'number' ? e.lockX : e.x;
    const oy = isLocked && typeof e.lockY === 'number' ? e.lockY : e.y;

    if (e.aiState === 'cataclysm_windup') {
      const armCount = e.type === 'boss_sovereign' ? 6 : 4;
      for (let arm = 0; arm < armCount; arm++) {
        drawVioletCorridor(
          canvasCtx,
          time,
          e.anchorX,
          e.anchorY,
          e.strikeAngle + (arm * TAU) / armCount,
          960,
          0,
          30,
          prog,
          false
        );
      }
    } else if (e.aiState === 'charge_windup') {
      drawBoxTelegraph(
        canvasCtx,
        ox,
        oy,
        e.strikeAngle,
        245,
        10,
        26,
        prog,
        isLocked,
        isParryNow
      );
    } else if (e.aiState === 'sweep_windup') {
      drawConeTelegraph(
        canvasCtx,
        ox,
        oy,
        e.strikeAngle,
        138,
        1.05,
        prog,
        isLocked,
        isParryNow
      );
    } else if (e.aiState === 'windup') {
      if (e.type === 'knight') {
        drawBoxTelegraph(canvasCtx, ox, oy, e.strikeAngle, 185, 8, 20, prog, isLocked, isParryNow);
      } else if (e.type === 'lancer') {
        drawBoxTelegraph(canvasCtx, ox, oy, e.strikeAngle, 128, 6, 14, prog, isLocked, isParryNow);
      } else if (e.type === 'shieldbearer') {
        drawBoxTelegraph(canvasCtx, ox, oy, e.strikeAngle, 46, 4, 22, prog, isLocked, isParryNow);
      } else if (e.type === 'censer') {
        drawRingTelegraph(canvasCtx, ox, oy, 34, 108, prog, isLocked, isParryNow);
      } else if (e.type === 'executioner') {
        drawConeTelegraph(canvasCtx, ox, oy, e.strikeAngle, 102, 0.78, prog, isLocked, isParryNow);
      } else if (e.type === 'wraith') {
        drawConeTelegraph(canvasCtx, ox, oy, e.strikeAngle, 46, 0.42, prog, isLocked, isParryNow);
      } else if (e.type === 'flagellant') {
        drawConeTelegraph(canvasCtx, ox, oy, e.strikeAngle, 50, 0.72, prog, isLocked, isParryNow);
      } else if (e.type === 'crossbow') {
        canvasCtx.save();
        canvasCtx.translate(Math.round(ox), Math.round(oy));
        canvasCtx.rotate(e.strikeAngle);
        canvasCtx.strokeStyle = isLocked ? '#7df4ff' : 'rgba(125, 244, 255, 0.55)';
        canvasCtx.lineWidth = isLocked ? 2 : 1.5;
        if (!isLocked) canvasCtx.setLineDash([6, 5]);
        canvasCtx.beginPath();
        canvasCtx.moveTo(14, 0);
        canvasCtx.lineTo(390, 0);
        canvasCtx.stroke();
        canvasCtx.restore();
      } else if (e.type === 'bomber') {
        const tx = Math.round(e.targetX);
        const ty = Math.round(e.targetY);
        canvasCtx.save();
        canvasCtx.translate(tx, ty);
        canvasCtx.strokeStyle = isLocked ? '#ffe28a' : '#ff9836';
        canvasCtx.lineWidth = 2;
        canvasCtx.setLineDash([5, 4]);
        canvasCtx.beginPath();
        canvasCtx.arc(0, 0, 64, 0, TAU);
        canvasCtx.stroke();
        canvasCtx.restore();
      } else if (e.type === 'acolyte' || e.type === 'chanter') {
        canvasCtx.save();
        canvasCtx.translate(Math.round(ox), Math.round(oy));
        canvasCtx.rotate(e.strikeAngle);
        canvasCtx.strokeStyle = isLocked ? '#ff4f6d' : 'rgba(255, 79, 109, 0.55)';
        canvasCtx.lineWidth = 2;
        canvasCtx.beginPath();
        canvasCtx.moveTo(14, 0);
        canvasCtx.lineTo(74, 0);
        canvasCtx.stroke();
        canvasCtx.restore();
      } else {
        drawConeTelegraph(canvasCtx, ox, oy, e.strikeAngle, 44, 0.65, prog, isLocked, isParryNow);
      }
    }
  }
}

function drawBloodCrownOverlay(g, x, y, time, seed, atlas = null) {
  const bob = Math.round(Math.sin(time * 5.2 + seed) * 2);
  const cx = Math.round(x);
  const cy = Math.round(y + bob);

  const crownFrames = atlas?.frames?.elite_crown;
  if (
    Array.isArray(crownFrames) &&
    crownFrames.length > 0 &&
    typeof g.drawImage === 'function'
  ) {
    const frameIdx =
      ((Math.floor(time * 7 + (seed || 0)) % crownFrames.length) +
        crownFrames.length) %
      crownFrames.length;
    const spr = crownFrames[frameIdx];
    if (spr) {
      const prevSmooth = g.imageSmoothingEnabled;
      g.imageSmoothingEnabled = false;
      g.drawImage(spr, cx - 16, cy - 18, 32, 32);
      g.imageSmoothingEnabled = prevSmooth;
      return;
    }
  }

  // Crisp procedural pixel fallback when atlas is null/headless
  g.fillStyle = '#07040b';
  g.fillRect(cx - 7, cy - 5, 14, 8);
  g.fillRect(cx - 8, cy - 3, 2, 5);
  g.fillRect(cx + 6, cy - 3, 2, 5);

  g.fillStyle = '#f4cc7a';
  g.fillRect(cx - 6, cy - 1, 12, 3);
  g.fillRect(cx - 6, cy - 4, 2, 3);
  g.fillRect(cx - 1, cy - 5, 2, 4);
  g.fillRect(cx + 4, cy - 4, 2, 3);

  g.fillStyle = '#ff3558';
  g.fillRect(cx - 1, cy - 2, 2, 2);
}

export function drawEnemyExtraVfx(ctx, g) {
  const nctx = normalizeCtx(ctx);
  const canvasCtx = g || nctx.raw?.g || nctx.raw?.canvasCtx;
  if (!canvasCtx) return;

  const time = nctx.state.time || 0;

  for (const e of nctx.state.enemies) {
    if (!e || e.dead || e.spawnTimer > 0) continue;

    // 1. Chanter / Prior Blood Tethers + 25% DR Ward Ring
    const tetheredList = [];
    if (e.tetherTarget && !e.tetherTarget.dead && e.tetherTarget.hp > 0) {
      tetheredList.push(e.tetherTarget);
    }
    if (Array.isArray(e.tetherTargets)) {
      for (const t of e.tetherTargets) {
        if (t && !t.dead && t.hp > 0 && !tetheredList.includes(t)) {
          tetheredList.push(t);
        }
      }
    }

    for (const ally of tetheredList) {
      const x0 = Math.round(e.x);
      const y0 = Math.round(e.y - 14);
      const x1 = Math.round(ally.x);
      const y1 = Math.round(ally.y - 14);

      canvasCtx.save();
      canvasCtx.strokeStyle = 'rgba(255, 79, 109, 0.82)';
      canvasCtx.lineWidth = 2;
      canvasCtx.setLineDash([6, 4]);
      canvasCtx.lineDashOffset = -Math.round(time * 36);
      canvasCtx.beginPath();
      canvasCtx.moveTo(x0, y0);
      canvasCtx.lineTo(x1, y1);
      canvasCtx.stroke();

      // Flowing crimson-gold pixel pulse beads along the blood tether
      canvasCtx.setLineDash([]);
      for (let b = 0; b < 3; b++) {
        const bt = (time * 1.35 + b / 3) % 1;
        const bx = Math.round(lerp(x0, x1, bt));
        const by = Math.round(lerp(y0, y1, bt));
        canvasCtx.fillStyle = b === 1 ? '#f4cc7a' : '#ff4f6d';
        canvasCtx.fillRect(bx - 1, by - 1, 3, 3);
      }

      canvasCtx.strokeStyle = 'rgba(244, 204, 122, 0.68)';
      canvasCtx.lineWidth = 2;
      canvasCtx.beginPath();
      canvasCtx.ellipse(
        Math.round(ally.x),
        Math.round(ally.y + 4),
        (ally.radius || 16) + 5,
        Math.round(((ally.radius || 16) + 5) * 0.48),
        0,
        0,
        TAU
      );
      canvasCtx.stroke();
      canvasCtx.restore();
    }

    // 2. Shadow-Blink Arrival Glyph (non-wraith fallback; wraith draws full pre-arrival glyph in drawTelegraph)
    if ((e.shadowGlyphTimer || 0) > 0 && e.type !== 'wraith') {
      const a = clamp(e.shadowGlyphTimer / 0.42, 0, 1);
      const gx = Math.round(e.blinkDestX ?? e.x);
      const gy = Math.round((e.blinkDestY ?? e.y) + 4);
      canvasCtx.save();
      canvasCtx.strokeStyle = `rgba(216, 202, 224, ${0.75 * a})`;
      canvasCtx.lineWidth = 2;
      canvasCtx.beginPath();
      canvasCtx.moveTo(gx, gy - 14);
      canvasCtx.lineTo(gx + 18, gy);
      canvasCtx.lineTo(gx, gy + 14);
      canvasCtx.lineTo(gx - 18, gy);
      canvasCtx.closePath();
      canvasCtx.stroke();
      canvasCtx.restore();
    }

    // 3. Frontal Tower-Shield Arc (Shieldbearer) with block-flash & forged rim studs
    if (e.frontalShieldHalfArc > 0 && e.aiState !== 'stagger' && !e.shieldBroken) {
      const r = (e.radius || 18) + 6;
      const flashing = (e.shieldBlockFlash || 0) > 0;
      const a0 = e.guardAngle - e.frontalShieldHalfArc;
      const a1 = e.guardAngle + e.frontalShieldHalfArc;
      canvasCtx.save();
      canvasCtx.translate(Math.round(e.x), Math.round(e.y - 6));
      canvasCtx.strokeStyle = '#09070b';
      canvasCtx.lineWidth = flashing ? 7 : 5;
      canvasCtx.beginPath();
      canvasCtx.arc(0, 0, r, a0, a1);
      canvasCtx.stroke();

      canvasCtx.strokeStyle = flashing ? '#ffffff' : '#f4cc7a';
      canvasCtx.lineWidth = flashing ? 4 : 3;
      canvasCtx.beginPath();
      canvasCtx.arc(0, 0, r, a0, a1);
      canvasCtx.stroke();

      for (let k = -1; k <= 1; k++) {
        const sa = e.guardAngle + k * (e.frontalShieldHalfArc * 0.65);
        const sx = Math.round(Math.cos(sa) * r);
        const sy = Math.round(Math.sin(sa) * r);
        canvasCtx.fillStyle = '#09070b';
        canvasCtx.fillRect(sx - 2, sy - 2, 5, 5);
        canvasCtx.fillStyle = flashing ? '#7df4ff' : '#fff4d6';
        canvasCtx.fillRect(sx - 1, sy - 1, 3, 3);
      }
      canvasCtx.restore();
    }

    // 4. Executioner Stuck-Axe Punish Ring
    if (e.aiState === 'axe_stuck' || (e.axeStuckTimer || 0) > 0) {
      const pulse = Math.floor(time * 12) % 2 === 0;
      canvasCtx.save();
      canvasCtx.strokeStyle = pulse ? '#f4cc7a' : '#ff9836';
      canvasCtx.lineWidth = 2;
      canvasCtx.setLineDash([4, 3]);
      canvasCtx.beginPath();
      canvasCtx.arc(Math.round(e.x), Math.round(e.y - 4), (e.radius || 20) + 7, 0, TAU);
      canvasCtx.stroke();
      canvasCtx.restore();
    }

    // 5. Orbiting Blood Moons (Eclipse Sovereign satellites)
    if (Array.isArray(e.orbitingMoons) && e.orbitingMoons.length > 0) {
      const isFiringSpirals = e.aiState === 'cross_spiral_act';
      const pulse = Math.floor(time * 14) % 2 === 0;
      canvasCtx.save();
      canvasCtx.strokeStyle =
        (e.phase || 1) >= 3
          ? 'rgba(217, 102, 255, 0.32)'
          : 'rgba(224, 36, 67, 0.26)';
      canvasCtx.lineWidth = 1.5;
      canvasCtx.setLineDash([5, 6]);
      canvasCtx.beginPath();
      canvasCtx.arc(Math.round(e.x), Math.round(e.y - 6), SOVEREIGN_MOON_ORBIT_R, 0, TAU);
      canvasCtx.stroke();
      canvasCtx.restore();

      for (const moon of e.orbitingMoons) {
        const mx = Math.round(moon.x);
        const my = Math.round(moon.y);
        const mr = Math.round(moon.r || 12);
        canvasCtx.save();
        canvasCtx.fillStyle = 'rgba(0, 0, 0, 0.45)';
        canvasCtx.fillRect(mx - mr + 2, my + 8, (mr - 2) * 2, 4);

        canvasCtx.fillStyle = isFiringSpirals && pulse ? '#ffffff' : '#07040b';
        canvasCtx.beginPath();
        canvasCtx.arc(mx, my - 6, mr + 2, 0, TAU);
        canvasCtx.fill();

        canvasCtx.fillStyle = (e.phase || 1) >= 3 ? '#c82868' : '#e02443';
        canvasCtx.beginPath();
        canvasCtx.arc(mx, my - 6, mr, 0, TAU);
        canvasCtx.fill();

        // Dark eclipse crescent shadow cut + luminous blood-gold rim highlight
        canvasCtx.fillStyle = '#14061d';
        canvasCtx.beginPath();
        canvasCtx.arc(mx + 3, my - 7, Math.max(4, mr - 3), 0, TAU);
        canvasCtx.fill();

        canvasCtx.fillStyle = isFiringSpirals ? '#ffe28a' : '#fff2b8';
        canvasCtx.fillRect(mx - mr + 3, my - 9, 3, 3);
        canvasCtx.restore();
      }
    }

    // 6. Blood-Crowned Elite Crown Overlay & Underfoot Ring
    if (e.isElite || e.bloodCrowned) {
      canvasCtx.save();
      canvasCtx.strokeStyle = 'rgba(244, 204, 122, 0.45)';
      canvasCtx.lineWidth = 1.5;
      canvasCtx.beginPath();
      canvasCtx.ellipse(
        Math.round(e.x),
        Math.round(e.y + 5),
        (e.radius || 15) + 4,
        Math.round(((e.radius || 15) + 4) * 0.45),
        0,
        0,
        TAU
      );
      canvasCtx.stroke();
      drawBloodCrownOverlay(
        canvasCtx,
        e.x,
        e.y - (e.radius || 15) * 2 - 14,
        time,
        e.crownSeed || 0,
        nctx.atlas
      );
      canvasCtx.restore();
    }

    // 7. Custom Archetype Extra VFX Hook
    const handler = ARCHETYPE_HANDLERS[e.type];
    if (handler && typeof handler.drawExtraVfx === 'function') {
      handler.drawExtraVfx(nctx, e, canvasCtx);
    }

    // 8. Crisp Pixel Charge-Up Animations, Parry-Timing White Flash, Invulnerable Ward & Punish Indicator
    drawPixelChargeUpVfx(canvasCtx, e, time);
  }

  // 9. Compact Gritty Pixel "IMMUNE" Micro-Popups (shield spark + small steel tag, zero big text spam)
  if (Array.isArray(nctx.state.immunePings) && nctx.state.immunePings.length > 0) {
    canvasCtx.save();
    canvasCtx.font = '10px "SanctumPixel", monospace';
    canvasCtx.textAlign = 'left';
    canvasCtx.textBaseline = 'middle';
    for (let i = 0; i < nctx.state.immunePings.length; i++) {
      const ip = nctx.state.immunePings[i];
      if (!ip || ip.life <= 0) continue;
      const a = clamp(ip.life / (ip.maxLife || 0.48), 0, 1);
      const px = Math.round(ip.x);
      const py = Math.round(ip.y);
      canvasCtx.globalAlpha = Math.min(1, a * 1.25);

      // Tiny 7x8 dark-outlined pixel shield-deflect icon
      const sx = px - 22;
      const sy = py - 4;
      canvasCtx.fillStyle = '#09070b';
      canvasCtx.fillRect(sx - 1, sy - 1, 9, 8);
      canvasCtx.fillRect(sx + 1, sy + 7, 5, 2);
      canvasCtx.fillStyle = '#8a8086';
      canvasCtx.fillRect(sx, sy, 7, 6);
      canvasCtx.fillRect(sx + 2, sy + 6, 3, 2);
      canvasCtx.fillStyle = '#f8f4f4';
      canvasCtx.fillRect(sx + 1, sy + 1, 5, 2);
      canvasCtx.fillStyle = '#f4cc7a';
      canvasCtx.fillRect(sx + 3, sy + 2, 1, 4);

      // 1px hard dark pixel outline + muted forged-steel "IMMUNE" micro-label
      canvasCtx.fillStyle = '#09070b';
      canvasCtx.fillText('IMMUNE', px - 12, py);
      canvasCtx.fillText('IMMUNE', px - 10, py);
      canvasCtx.fillText('IMMUNE', px - 11, py - 1);
      canvasCtx.fillText('IMMUNE', px - 11, py + 1);
      canvasCtx.fillStyle = a > 0.65 ? '#f8f4f4' : '#d0c8cc';
      canvasCtx.fillText('IMMUNE', px - 11, py);
    }
    canvasCtx.restore();
  }
}

// Crisp pixel-art charge-up & windup animations matching public/projectiles.js palette
// (dark #09070b outlines, integer pixel grid, no gradients/glows/blur)
function drawPixelStarGlint(g, cx, cy, armLen, coreCol, rimCol) {
  const ix = Math.round(cx);
  const iy = Math.round(cy);
  const a = Math.max(2, Math.round(armLen));
  // Dark pixel outline cross
  g.fillStyle = '#09070b';
  g.fillRect(ix - a - 1, iy - 2, (a + 1) * 2 + 1, 5);
  g.fillRect(ix - 2, iy - a - 1, 5, (a + 1) * 2 + 1);
  // Colored arms
  g.fillStyle = rimCol;
  g.fillRect(ix - a, iy - 1, a * 2 + 1, 3);
  g.fillRect(ix - 1, iy - a, 3, a * 2 + 1);
  // Bright pixel core
  g.fillStyle = coreCol;
  g.fillRect(ix - 1, iy - 1, 3, 3);
}

function drawBossPixelShieldPlate(g, cx, cy, hitFlash, accentCol) {
  const x = Math.round(cx);
  const y = Math.round(cy);
  g.fillStyle = '#09070b';
  g.fillRect(x - 5, y - 6, 11, 10);
  g.fillRect(x - 3, y + 4, 7, 3);
  g.fillRect(x - 1, y + 7, 3, 2);
  g.fillStyle = hitFlash ? '#f8f4f4' : '#585058';
  g.fillRect(x - 4, y - 5, 9, 8);
  g.fillRect(x - 2, y + 3, 5, 3);
  g.fillRect(x, y + 6, 1, 2);
  g.fillStyle = hitFlash ? '#ffffff' : '#d0c8cc';
  g.fillRect(x - 3, y - 4, 7, 2);
  g.fillRect(x - 3, y - 2, 2, 4);
  g.fillStyle = accentCol;
  g.fillRect(x - 1, y - 2, 3, 5);
  g.fillRect(x - 2, y - 1, 5, 2);
}

function drawPixelChargeUpVfx(g, e, time) {
  // A. Boss/Warden Invulnerable Phase-Transition Aegis Ward Shield + Overhead Crest
  if (isBossInvulnerable(e)) {
    const rem = Math.max(e.invulnTimer || 0, e.phaseRoarTimer || 0);
    const maxDur = Math.max(0.2, e.invulnMaxTimer || (e.isMajorBoss ? BOSS_INVULN_DURATION : WARDEN_INVULN_DURATION));
    const remFrac = clamp(rem / maxDur, 0, 1);
    const prog = 1 - remFrac;
    const ix = Math.round(e.x);
    const iy = Math.round(e.y - 10);
    const baseR = (e.radius || 28) + 16;
    const targetPhase = e.pendingPhase || Math.min(e.maxPhases || 3, (e.phase || 1) + 1);
    const accent = targetPhase >= 4 ? '#f4cc7a' : targetPhase === 3 ? '#c79bff' : '#f22038';
    const hitFlash = (e.immuneFlashTimer || 0) > 0 || Math.floor(time * 14) % 4 === 0;

    // 1. Stepped 20-node Gothic Iron & Rune Pixel Perimeter Barrier
    const steps = 20;
    for (let k = 0; k < steps; k++) {
      const ang = (k / steps) * TAU + time * 1.9;
      const px = Math.round(ix + Math.cos(ang) * baseR);
      const py = Math.round(iy + Math.sin(ang) * (baseR * 0.76));
      g.fillStyle = '#09070b';
      g.fillRect(px - 3, py - 3, 7, 7);
      g.fillStyle = hitFlash ? '#f8f4f4' : k % 2 === 0 ? '#d0c8cc' : accent;
      g.fillRect(px - 2, py - 2, 5, 5);
      if (k % 5 === 0) {
        g.fillStyle = '#ffffff';
        g.fillRect(px - 1, py - 1, 3, 3);
      }
    }

    // 2. Four Orbiting Pixel Buckler Shield Plates around the Boss
    for (let s = 0; s < 4; s++) {
      const sang = time * 2.4 + (s * TAU) / 4;
      const sx = ix + Math.cos(sang) * (baseR + 4);
      const sy = iy + Math.sin(sang) * ((baseR + 4) * 0.76);
      drawBossPixelShieldPlate(g, sx, sy, hitFlash, accent);
    }

    // 3. Expanding initial phase-shock ring during first 0.55s
    if (prog < 0.32) {
      const burstR = Math.round(baseR + (prog / 0.32) * 56);
      for (let k = 0; k < 12; k++) {
        const ang = (k / 12) * TAU;
        const bx = Math.round(ix + Math.cos(ang) * burstR);
        const by = Math.round(iy + Math.sin(ang) * (burstR * 0.72));
        g.fillStyle = '#09070b';
        g.fillRect(bx - 2, by - 2, 5, 5);
        g.fillStyle = accent;
        g.fillRect(bx - 1, by - 1, 3, 3);
      }
    }

    // 4. Overhead Pixel Aegis Crest + Shrinking Ward Duration Bar
    const crestY = iy - (e.radius || 28) * 2 - 22;
    drawBossPixelShieldPlate(g, ix, crestY, hitFlash, accent);
    const barW = 28;
    const fillW = Math.max(2, Math.round(barW * remFrac));
    g.fillStyle = '#09070b';
    g.fillRect(ix - (barW >> 1) - 1, crestY + 11, barW + 2, 5);
    g.fillStyle = '#26202c';
    g.fillRect(ix - (barW >> 1), crestY + 12, barW, 3);
    g.fillStyle = hitFlash ? '#ffffff' : '#d0c8cc';
    g.fillRect(ix - (barW >> 1), crestY + 12, fillW, 3);
    return;
  }

  // B. Boss/Warden Punish Window Vulnerable Indicator (golden pixel stagger chevron + cracks)
  if ((e.punishTimer || 0) > 0 && !e.dead) {
    const ix = Math.round(e.x);
    const iy = Math.round(e.y - (e.radius || 20) * 1.75 - 12);
    const bob = Math.floor(time * 10) % 2 === 0 ? 0 : -2;
    // Crisp dark-outlined golden pixel chevron pointing down ("PUNISH NOW")
    g.fillStyle = '#09070b';
    g.fillRect(ix - 8, iy + bob - 1, 17, 5);
    g.fillRect(ix - 5, iy + bob + 3, 11, 4);
    g.fillRect(ix - 2, iy + bob + 6, 5, 3);
    g.fillStyle = '#f4cc7a';
    g.fillRect(ix - 7, iy + bob, 15, 3);
    g.fillRect(ix - 4, iy + bob + 3, 9, 2);
    g.fillStyle = '#fff4d6';
    g.fillRect(ix - 1, iy + bob + 5, 3, 2);
    // Subtle pulsing ground vulnerability ticks
    const gr = Math.round((e.radius || 22) + 6);
    for (let k = 0; k < 4; k++) {
      const a = k * (Math.PI * 0.5) + Math.PI * 0.25;
      const gx = Math.round(e.x + Math.cos(a) * gr);
      const gy = Math.round(e.y + 4 + Math.sin(a) * gr * 0.55);
      g.fillStyle = '#09070b';
      g.fillRect(gx - 2, gy - 2, 4, 4);
      g.fillStyle = '#f4cc7a';
      g.fillRect(gx - 1, gy - 1, 2, 2);
    }
  }

  // C. Active Windup / Charge-Up Animations + Consistent ~100ms Pre-Release White Parry Flash
  const st = String(e.aiState || '');
  if (!st.includes('windup')) return;
  const dur = e.windupDuration > 0 ? e.windupDuration : 0.6;
  const rem = Math.max(0, e.aiTimer || 0);
  if (rem <= 0) return;

  const prog = clamp(1 - rem / dur, 0, 1);
  const isParryFlash = rem <= 0.105; // Consistent ~100ms crisp white flash for learnable parry timing
  const ang =
    typeof e.strikeAngle === 'number' && !Number.isNaN(e.strikeAngle)
      ? e.strikeAngle
      : (e.facing || 1) >= 0
      ? 0
      : Math.PI;
  const reach = (e.radius || 15) + 6;
  const hx = Math.round(e.x + Math.cos(ang) * reach);
  const hy = Math.round(e.y - 10 + Math.sin(ang) * (reach * 0.65));

  const type = e.type;
  const meleeAtk = e.meleeAttackType || '';

  // 0. Distinct Per-Attack Melee Windup Flashes (each of the 5 melee attacks has a unique readable cue!)
  if (meleeAtk === 'lunge') {
    const tipX = Math.round(e.x + Math.cos(ang) * (reach + 10));
    const tipY = Math.round(e.y - 10 + Math.sin(ang) * (reach * 0.72));
    const rim = e.parryable ? '#7df4ff' : '#ff4f6d';
    drawPixelStarGlint(g, tipX, tipY, 4 + Math.round(prog * 3), '#ffffff', rim);
    const backX = Math.round(e.x - Math.cos(ang) * 12);
    const backY = Math.round(e.y + 4 - Math.sin(ang) * 8);
    g.fillStyle = '#09070b';
    g.fillRect(backX - 4, backY - 2, 8, 5);
    g.fillStyle = '#d0c8cc';
    g.fillRect(backX - 3, backY - 1, 3, 3);
    g.fillRect(backX + 1, backY, 2, 2);
  } else if (meleeAtk === 'wide_sweep') {
    const dir = e.sweepDir === -1 ? -1 : 1;
    const sweepAng = ang + lerp(-1.25 * dir, 0.35 * dir, prog);
    const sx = Math.round(e.x + Math.cos(sweepAng) * (reach + 8));
    const sy = Math.round(e.y - 12 + Math.sin(sweepAng) * (reach * 0.75));
    const rim = e.parryable ? '#7df4ff' : '#ff9836';
    drawPixelStarGlint(g, sx, sy, 4 + Math.round(prog * 3), '#fff4d6', rim);
    for (let t = 1; t <= 3; t++) {
      const ta = sweepAng - dir * t * 0.28;
      const tx = Math.round(e.x + Math.cos(ta) * (reach + 7));
      const ty = Math.round(e.y - 12 + Math.sin(ta) * (reach * 0.75));
      g.fillStyle = '#09070b';
      g.fillRect(tx - 2, ty - 2, 4, 4);
      g.fillStyle = t === 1 ? '#ffffff' : rim;
      g.fillRect(tx - 1, ty - 1, 2, 2);
    }
  } else if (meleeAtk === 'ground_slam') {
    const liftY = Math.round(e.y - (e.radius || 18) * 2 - 22 - prog * 7);
    const ix = Math.round(e.x);
    drawPixelStarGlint(g, ix, liftY, 5 + Math.round(prog * 3), '#ffffff', e.parryable ? '#7df4ff' : '#ff9836');
    const dropOff = Math.round((time * 48) % 10);
    for (const sxOff of [-11, 11]) {
      const ax = ix + sxOff;
      const ay = Math.round(e.y - 18 + dropOff);
      g.fillStyle = '#09070b';
      g.fillRect(ax - 3, ay - 2, 7, 4);
      g.fillRect(ax - 1, ay + 2, 3, 3);
      g.fillStyle = e.parryable ? '#7df4ff' : '#ffe28a';
      g.fillRect(ax - 2, ay - 1, 5, 2);
      g.fillRect(ax, ay + 1, 1, 2);
    }
  } else if (meleeAtk === 'multi_combo') {
    const step = Math.max(1, e.meleeComboStep || 1);
    const total = Math.max(step, e.meleeComboTotal || 3);
    const isFin = step >= total;
    const ix = Math.round(e.x);
    const barY = Math.round(e.y - (e.radius || 15) * 2 - 24);
    const pipW = 6;
    const gap = 3;
    const totalW = total * pipW + (total - 1) * gap;
    const startX = ix - (totalW >> 1);
    for (let b = 0; b < total; b++) {
      const px = startX + b * (pipW + gap);
      const lit = b < step;
      g.fillStyle = '#09070b';
      g.fillRect(px - 1, barY - 1, pipW + 2, 8);
      g.fillStyle = lit ? (e.parryable ? '#7df4ff' : isFin ? '#ffe28a' : '#ff4f6d') : '#2a2232';
      g.fillRect(px, barY, pipW, 6);
      if (lit) {
        g.fillStyle = '#ffffff';
        g.fillRect(px + 1, barY + 1, pipW - 2, 2);
      }
    }
    const rim = e.parryable ? '#7df4ff' : isFin ? '#ffe28a' : '#ff4f6d';
    g.save();
    g.strokeStyle = '#09070b';
    g.lineWidth = 4;
    if (isFin || step % 2 === 1) {
      g.beginPath();
      g.moveTo(hx - 6, hy - 6);
      g.lineTo(hx + 6, hy + 6);
      g.stroke();
    }
    if (isFin || step % 2 === 0) {
      g.beginPath();
      g.moveTo(hx - 6, hy + 6);
      g.lineTo(hx + 6, hy - 6);
      g.stroke();
    }
    g.strokeStyle = rim;
    g.lineWidth = 2;
    if (isFin || step % 2 === 1) {
      g.beginPath();
      g.moveTo(hx - 6, hy - 6);
      g.lineTo(hx + 6, hy + 6);
      g.stroke();
    }
    if (isFin || step % 2 === 0) {
      g.beginPath();
      g.moveTo(hx - 6, hy + 6);
      g.lineTo(hx + 6, hy - 6);
      g.stroke();
    }
    g.restore();
  } else if (meleeAtk === 'charge') {
    const px = -Math.sin(ang);
    const py = Math.cos(ang);
    const hornCol = e.parryable ? '#7df4ff' : '#ff9836';
    for (const side of [-1, 1]) {
      const fx = Math.round(e.x + px * side * 14 + Math.cos(ang) * 8);
      const fy = Math.round(e.y - 14 + py * side * 10 + Math.sin(ang) * 6);
      drawPixelStarGlint(g, fx, fy, 3 + Math.round(prog * 3), '#ffffff', hornCol);
    }
    const kick = Math.floor(time * 18) % 3;
    const dx = Math.round(e.x - Math.cos(ang) * (12 + kick * 5));
    const dy = Math.round(e.y + 6 - Math.sin(ang) * (8 + kick * 3));
    g.fillStyle = '#09070b';
    g.fillRect(dx - 3, dy - 3, 6, 6);
    g.fillStyle = '#ffe28a';
    g.fillRect(dx - 2, dy - 2, 4, 4);
  }
  // 1. Casters: Forming Pixel Sigil Glyph + Inward Pixel Sparks
  else if (
    type === 'acolyte' ||
    type === 'chanter' ||
    type === 'boss_archon' ||
    type === 'midboss_prior' ||
    type === 'boss_sovereign'
  ) {
    const isViolet = type === 'chanter' || type === 'boss_archon' || type === 'boss_sovereign';
    const colMid = isViolet ? '#8d54d9' : '#b81226';
    const colHi = isViolet ? '#c79bff' : '#f22038';
    const glyphR = Math.max(5, Math.round((1 - prog * 0.55) * (e.isBoss ? 22 : 13)));
    // 4-point pixel diamond glyph corners snapping inward
    for (let k = 0; k < 4; k++) {
      const a = k * (Math.PI * 0.5) + prog * 1.1;
      const gx = Math.round(hx + Math.cos(a) * glyphR);
      const gy = Math.round(hy + Math.sin(a) * glyphR);
      g.fillStyle = '#09070b';
      g.fillRect(gx - 2, gy - 2, 5, 5);
      g.fillStyle = prog > 0.6 ? colHi : colMid;
      g.fillRect(gx - 1, gy - 1, 3, 3);
    }
    // Gathering pixel sparks spiraling into the sigil center
    for (let s = 0; s < 4; s++) {
      const sp = (prog * 1.8 + s * 0.25) % 1;
      const sr = Math.round((1 - sp) * (e.isBoss ? 26 : 16));
      const sa = s * (Math.PI * 0.5) + sp * 2.4;
      const sx = Math.round(hx + Math.cos(sa) * sr);
      const sy = Math.round(hy + Math.sin(sa) * sr);
      g.fillStyle = '#09070b';
      g.fillRect(sx - 1, sy - 1, 3, 3);
      g.fillStyle = sp > 0.65 ? '#fff4d6' : colHi;
      g.fillRect(sx, sy, 2, 2);
    }
  }
  // 2. Crossbow: Crisp Bowstring Draw Tension + Steel Bolt Glint + Sight Ticks
  else if (type === 'crossbow') {
    const pull = Math.round(prog * 7);
    const bx = Math.round(hx - Math.cos(ang) * (4 + pull));
    const by = Math.round(hy - Math.sin(ang) * (4 + pull));
    const px = -Math.sin(ang);
    const py = Math.cos(ang);
    // Bowstring draw line endpoints
    const limb = 7;
    const x1 = Math.round(hx + px * limb);
    const y1 = Math.round(hy + py * limb);
    const x2 = Math.round(hx - px * limb);
    const y2 = Math.round(hy - py * limb);
    g.save();
    g.strokeStyle = '#09070b';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(bx, by);
    g.lineTo(x2, y2);
    g.stroke();
    g.strokeStyle = prog > 0.7 ? '#fff4d6' : '#d0c8cc';
    g.lineWidth = 1;
    g.stroke();
    g.restore();
    // Steel bolt tip glint + 2 aim ticks
    drawPixelStarGlint(g, hx, hy, 2 + Math.round(prog * 3), '#ffffff', '#ffd69c');
    for (let t = 1; t <= 2; t++) {
      const tx = Math.round(hx + Math.cos(ang) * (t * 22));
      const ty = Math.round(hy + Math.sin(ang) * (t * 22));
      g.fillStyle = '#09070b';
      g.fillRect(tx - 1, ty - 1, 3, 3);
      g.fillStyle = '#f22038';
      g.fillRect(tx, ty, 2, 2);
    }
  }
  // 3. Lancer & Sentinels: Lance Tip Glint + Dashed Pixel Ground Line
  else if (type === 'lancer' || type === 'midboss_sentinels') {
    const tipX = Math.round(e.x + Math.cos(ang) * (reach + 10));
    const tipY = Math.round(e.y - 8 + Math.sin(ang) * (reach * 0.65));
    // Crisp dashed pixel ground line along the charge lane
    const lineLen = type === 'midboss_sentinels' ? 230 : 185;
    const step = 14;
    for (let d = 22; d < lineLen; d += step) {
      const lx = Math.round(e.x + Math.cos(ang) * d);
      const ly = Math.round(e.y + 4 + Math.sin(ang) * d);
      g.fillStyle = '#09070b';
      g.fillRect(lx - 2, ly - 2, 5, 5);
      g.fillStyle = prog > 0.72 ? '#fff4d6' : '#f4cc7a';
      g.fillRect(lx - 1, ly - 1, 3, 3);
    }
    // Lance tip 4-point pixel star glint
    drawPixelStarGlint(g, tipX, tipY, 3 + Math.round(prog * 4), '#ffffff', '#f4cc7a');
  }
  // 4. Bomber: Held Pixel Bomb + Sputtering Hopping Fuse Spark
  else if (type === 'bomber') {
    const bx = Math.round(e.x + (e.facing || 1) * 7);
    const by = Math.round(e.y - 24);
    // Crisp dark-outlined pixel bomb orb
    g.fillStyle = '#09070b';
    g.fillRect(bx - 5, by - 5, 10, 10);
    g.fillStyle = '#3a2d36';
    g.fillRect(bx - 4, by - 4, 8, 8);
    g.fillStyle = '#70606b';
    g.fillRect(bx - 3, by - 3, 3, 3);
    // Sputtering fuse spark hopping on integer grid
    const tick = Math.floor(time * 22);
    const fx = bx + 2 + ((tick % 3) - 1);
    const fy = by - 6 - (tick % 2);
    g.fillStyle = '#09070b';
    g.fillRect(fx - 2, fy - 2, 5, 5);
    g.fillStyle = tick % 2 === 0 ? '#ffd69c' : '#e86830';
    g.fillRect(fx - 1, fy - 1, 3, 3);
    g.fillStyle = '#ffffff';
    g.fillRect(fx, fy, 1, 1);
  }
  // 5. Heavy & Fast Melee / Bosses: Gathering Pixel Sparks into Weapon + Weapon Glint
  else {
    const isHeavy =
      type === 'executioner' ||
      type === 'knight' ||
      type === 'shieldbearer' ||
      type === 'boss_warden' ||
      type === 'boss_reaper' ||
      type === 'midboss_gatekeeper' ||
      type === 'midboss_inquisitor';
    const rimCol = isHeavy ? '#f4cc7a' : type === 'wraith' ? '#c79bff' : '#f22038';
    const sparkCount = e.isBoss ? 6 : 4;
    const maxR = e.isBoss ? 28 : isHeavy ? 20 : 15;
    for (let s = 0; s < sparkCount; s++) {
      const sp = (prog * 1.6 + s / sparkCount) % 1;
      const sr = Math.round((1 - sp) * maxR);
      const sa = ang + (s - sparkCount * 0.5) * 0.7 + sp * 1.2;
      const sx = Math.round(hx + Math.cos(sa) * sr);
      const sy = Math.round(hy + Math.sin(sa) * sr);
      g.fillStyle = '#09070b';
      g.fillRect(sx - 1, sy - 1, 3, 3);
      g.fillStyle = sp > 0.7 ? '#fff4d6' : rimCol;
      g.fillRect(sx, sy, 2, 2);
    }
    if (prog > 0.45) {
      drawPixelStarGlint(g, hx, hy, isHeavy ? 4 : 3, '#fff4d6', rimCol);
    }
  }

  // Consistent ~100ms Pre-Release White Pixel Flash (learnable parry timing cue across all attacks)
  if (isParryFlash) {
    const flashArm = e.isBoss ? 9 : 6;
    drawPixelStarGlint(g, hx, hy, flashArm, '#ffffff', '#fff4d6');
    // Crisp white pixel ring corner brackets around strike point
    const br = e.isBoss ? 12 : 8;
    g.fillStyle = '#09070b';
    g.fillRect(hx - br - 1, hy - br - 1, 4, 4);
    g.fillRect(hx + br - 2, hy - br - 1, 4, 4);
    g.fillRect(hx - br - 1, hy + br - 2, 4, 4);
    g.fillRect(hx + br - 2, hy + br - 2, 4, 4);
    g.fillStyle = '#ffffff';
    g.fillRect(hx - br, hy - br, 2, 2);
    g.fillRect(hx + br - 1, hy - br, 2, 2);
    g.fillRect(hx - br, hy + br - 1, 2, 2);
    g.fillRect(hx + br - 1, hy + br - 1, 2, 2);
  }
}


