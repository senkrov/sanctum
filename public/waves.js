/* ============================================================================
 * SANCTUM (v1.0.0) — Endless Wave Director & 5 Rotating Sanctum Arenas
 * Zero-dependency ES Module (public/waves.js)
 * ============================================================================ */

import {
  ENEMY_IDS,
  WARDEN_IDS,
  BOSS_IDS,
  ENEMY_ROLES,
  ARCHETYPE_DEFS,
  getEnemyRole,
  autoCollectPersistentDrops,
  respawnDownedPlayersOnWaveClear,
  resolveArenaBoundsAndPillars
} from './enemies.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

export const ARENA_WIDTH = 1440;
export const ARENA_HEIGHT = 920;
export const ARENA_WALL_PAD = 56;
export const WAVES_PER_ARENA = 10;
export const WAVES_PER_BLOOD_MOON_CYCLE = 50;
export const ELITE_UNLOCK_WAVE = 24;
export const MULTI_BOSS_HP_DAMPENER = 0.72;

const REGULAR_SET = new Set(ENEMY_IDS);
const WARDEN_SET = new Set(WARDEN_IDS);
const BOSS_SET = new Set(BOSS_IDS);

export const VALID_GATES = Object.freeze([
  'north',
  'south',
  'east',
  'west',
  'pincer_ew',
  'pincer_ns',
  'corners',
  'perimeter',
  'boss'
]);

// ----------------------------------------------------------------------------
// 1. FIVE ROTATING SANCTUM ARENA LAYOUTS (10 WAVES PER SANCTUM, INFINITE CYCLE)
// ----------------------------------------------------------------------------
export const ARENA_LAYOUTS = Object.freeze([
  Object.freeze({
    index: 0,
    id: 'outer_gate',
    name: 'THE OUTER SANCTUM',
    w: ARENA_WIDTH,
    h: ARENA_HEIGHT,
    wallPad: ARENA_WALL_PAD,
    pillars: Object.freeze([
      Object.freeze({ x: 390, y: 265, r: 26 }),
      Object.freeze({ x: 1050, y: 265, r: 26 }),
      Object.freeze({ x: 390, y: 655, r: 26 }),
      Object.freeze({ x: 1050, y: 655, r: 26 })
    ]),
    palette: Object.freeze({
      baseBg: '#0e0a14',
      tileRgb: Object.freeze([18, 13, 25]),
      wallMid: '#3b2438',
      wallTrim: '#7d1d34',
      sigilRing: 'rgba(164, 24, 48, 0.22)',
      sigilCore: 'rgba(176, 22, 46, 0.17)',
      sigilKind: 'crescent',
      pillarFill: '#1b1524',
      pillarTop: '#2d243b',
      pillarStroke: '#5a2236',
      brazierBase: '#b81d38',
      brazierMid: '#ff5872',
      brazierCore: '#ffe49e'
    })
  }),
  Object.freeze({
    index: 1,
    id: 'sanguine_cloister',
    name: 'SANGUINE CLOISTER',
    w: ARENA_WIDTH,
    h: ARENA_HEIGHT,
    wallPad: ARENA_WALL_PAD,
    pillars: Object.freeze([
      Object.freeze({ x: 330, y: 245, r: 24 }),
      Object.freeze({ x: 720, y: 225, r: 24 }),
      Object.freeze({ x: 1110, y: 245, r: 24 }),
      Object.freeze({ x: 330, y: 675, r: 24 }),
      Object.freeze({ x: 720, y: 695, r: 24 }),
      Object.freeze({ x: 1110, y: 675, r: 24 })
    ]),
    palette: Object.freeze({
      baseBg: '#110910',
      tileRgb: Object.freeze([22, 12, 19]),
      wallMid: '#472030',
      wallTrim: '#9c2240',
      sigilRing: 'rgba(196, 36, 68, 0.22)',
      sigilCore: 'rgba(255, 118, 72, 0.15)',
      sigilKind: 'chalice',
      pillarFill: '#21131d',
      pillarTop: '#361f2e',
      pillarStroke: '#73243d',
      brazierBase: '#b8321d',
      brazierMid: '#ff7847',
      brazierCore: '#ffe8a8'
    })
  }),
  Object.freeze({
    index: 2,
    id: 'hall_of_blades',
    name: 'HALL OF BLADES',
    w: ARENA_WIDTH,
    h: ARENA_HEIGHT,
    wallPad: ARENA_WALL_PAD,
    pillars: Object.freeze([
      Object.freeze({ x: 720, y: 210, r: 25 }),
      Object.freeze({ x: 1110, y: 460, r: 25 }),
      Object.freeze({ x: 720, y: 710, r: 25 }),
      Object.freeze({ x: 330, y: 460, r: 25 })
    ]),
    palette: Object.freeze({
      baseBg: '#090c16',
      tileRgb: Object.freeze([14, 17, 29]),
      wallMid: '#24314a',
      wallTrim: '#4c6d94',
      sigilRing: 'rgba(125, 244, 255, 0.16)',
      sigilCore: 'rgba(186, 34, 64, 0.18)',
      sigilKind: 'blades',
      pillarFill: '#141b2b',
      pillarTop: '#222e47',
      pillarStroke: '#3f5a7a',
      brazierBase: '#1b6d85',
      brazierMid: '#7df4ff',
      brazierCore: '#ffffff'
    })
  }),
  Object.freeze({
    index: 3,
    id: 'catacomb_kilns',
    name: 'CATACOMB KILNS',
    w: ARENA_WIDTH,
    h: ARENA_HEIGHT,
    wallPad: ARENA_WALL_PAD,
    pillars: Object.freeze([
      Object.freeze({ x: 720, y: 460, r: 30 }),
      Object.freeze({ x: 335, y: 235, r: 24 }),
      Object.freeze({ x: 1105, y: 235, r: 24 }),
      Object.freeze({ x: 335, y: 685, r: 24 }),
      Object.freeze({ x: 1105, y: 685, r: 24 })
    ]),
    palette: Object.freeze({
      baseBg: '#110b0a',
      tileRgb: Object.freeze([22, 15, 14]),
      wallMid: '#472a1e',
      wallTrim: '#a84c20',
      sigilRing: 'rgba(255, 152, 54, 0.21)',
      sigilCore: 'rgba(224, 36, 67, 0.17)',
      sigilKind: 'crucible',
      pillarFill: '#211614',
      pillarTop: '#36241f',
      pillarStroke: '#783c22',
      brazierBase: '#c44914',
      brazierMid: '#ff9836',
      brazierCore: '#fff0a8'
    })
  }),
  Object.freeze({
    index: 4,
    id: 'eclipse_throne',
    name: 'THRONE OF THE ECLIPSE',
    w: ARENA_WIDTH,
    h: ARENA_HEIGHT,
    wallPad: ARENA_WALL_PAD,
    pillars: Object.freeze([
      Object.freeze({ x: 305, y: 225, r: 28 }),
      Object.freeze({ x: 1135, y: 225, r: 28 }),
      Object.freeze({ x: 305, y: 695, r: 28 }),
      Object.freeze({ x: 1135, y: 695, r: 28 })
    ]),
    palette: Object.freeze({
      baseBg: '#0b0714',
      tileRgb: Object.freeze([16, 11, 26]),
      wallMid: '#3a204d',
      wallTrim: '#8e3288',
      sigilRing: 'rgba(199, 155, 255, 0.22)',
      sigilCore: 'rgba(224, 36, 67, 0.22)',
      sigilKind: 'eclipse',
      pillarFill: '#181126',
      pillarTop: '#2a1d42',
      pillarStroke: '#6d2a75',
      brazierBase: '#8324a8',
      brazierMid: '#e59eff',
      brazierCore: '#ffffff'
    })
  })
]);

export function normalizeWaveNumber(waveNumber) {
  const n = Math.floor(Number(waveNumber));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

export function clampPartySize(partySizeOrOpts = 1) {
  const raw =
    partySizeOrOpts && typeof partySizeOrOpts === 'object'
      ? partySizeOrOpts.partySize
      : partySizeOrOpts;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return 1;
  return clamp(n, 1, 4);
}

export function getArenaIndexForWave(waveNumber) {
  const w = normalizeWaveNumber(waveNumber);
  return Math.floor((Math.max(1, w) - 1) / WAVES_PER_ARENA) % ARENA_LAYOUTS.length;
}

export function getBloodMoonCycleForWave(waveNumber) {
  const w = normalizeWaveNumber(waveNumber);
  return Math.floor((Math.max(1, w) - 1) / WAVES_PER_BLOOD_MOON_CYCLE);
}

export function getArenaLayoutForWave(waveNumber) {
  return ARENA_LAYOUTS[getArenaIndexForWave(waveNumber)];
}

export function applyArenaLayoutForWave(arena, players, waveNumber, extraEntities = null) {
  const w = normalizeWaveNumber(waveNumber);
  const layoutIndex = getArenaIndexForWave(w);
  const layout = ARENA_LAYOUTS[layoutIndex];
  const bloodMoonCycle = getBloodMoonCycleForWave(w);

  const targetArena =
    arena && typeof arena === 'object'
      ? arena
      : { w: ARENA_WIDTH, h: ARENA_HEIGHT, wallPad: ARENA_WALL_PAD, pillars: [] };

  const prevLayoutId = targetArena.layoutId;
  const prevCycle = targetArena.bloodMoonCycle;
  const prevPillarCount = Array.isArray(targetArena.pillars) ? targetArena.pillars.length : -1;
  const changed =
    prevLayoutId !== layout.id ||
    prevCycle !== bloodMoonCycle ||
    prevPillarCount !== layout.pillars.length;

  targetArena.w = targetArena.w || layout.w;
  targetArena.h = targetArena.h || layout.h;
  targetArena.wallPad = targetArena.wallPad ?? layout.wallPad;
  targetArena.pillars = layout.pillars.map((p) => ({ x: p.x, y: p.y, r: p.r }));
  targetArena.layoutIndex = layoutIndex;
  targetArena.layoutId = layout.id;
  targetArena.layoutName = layout.name;
  targetArena.palette = {
    ...layout.palette,
    tileRgb: [...layout.palette.tileRgb]
  };
  targetArena.bloodMoonCycle = bloodMoonCycle;

  const pushEntityOutOfPillars = (ent, defaultRadius, extraPad) => {
    if (!ent || typeof ent !== 'object') return;
    if (!Number.isFinite(ent.x) || !Number.isFinite(ent.y)) return;
    const entRadius = ent.radius || defaultRadius;
    for (let pass = 0; pass < 2; pass++) {
      for (const pil of targetArena.pillars) {
        const clearance = pil.r + entRadius + extraPad;
        const pushTarget = clearance + 2;
        const dx = ent.x - pil.x;
        const dy = ent.y - pil.y;
        const d = Math.hypot(dx, dy);
        if (d < clearance) {
          const nx = d < 0.01 ? 0 : dx / d;
          const ny = d < 0.01 ? 1 : dy / d;
          ent.x = pil.x + nx * pushTarget;
          ent.y = pil.y + ny * pushTarget;
        }
      }
      resolveArenaBoundsAndPillars(ent, targetArena);
    }
  };

  const safePlayers = Array.isArray(players) ? players : [];
  for (const pl of safePlayers) {
    pushEntityOutOfPillars(pl, 14, 18);
  }

  if (Array.isArray(extraEntities)) {
    for (const ent of extraEntities) {
      if (!ent || ent.collected || ent.dead) continue;
      pushEntityOutOfPillars(ent, 14, 16);
    }
  }

  return { layout, changed, bloodMoonCycle };
}

// ----------------------------------------------------------------------------
// 2. STAGGERED UNLOCK SCHEDULE ACROSS WAVES 1–50
// ----------------------------------------------------------------------------
export const ARCHETYPE_UNLOCK_WAVES = Object.freeze({
  // 12 Regular Enemies — all 5 tactical roles (rusher, kiter, flanker, shielder, summoner)
  // introduced cleanly across Waves 1–8 and mixed throughout Waves 1–20+
  ghoul: 1,         // rusher (lunge + multi_combo)
  acolyte: 2,       // kiter (ranged)
  wraith: 3,        // flanker (circles behind + multi_combo + lunge)
  knight: 4,        // rusher vanguard (charge + wide_sweep)
  shieldbearer: 6,  // shielder (frontal tower shield + ground_slam + lunge)
  chanter: 8,       // summoner (summons thralls + blood tether)
  bomber: 12,       // kiter (mortars)
  crossbow: 16,     // kiter (sniper)
  flagellant: 22,   // rusher (wide_sweep + annular whip)
  lancer: 31,       // flanker (pike lunge + sidestep)
  censer: 36,       // kiter (miasma zone)
  executioner: 41,  // rusher heavy (wide_sweep + fissure)

  // 5 Mid-Boss Wardens (*5 waves)
  midboss_gatekeeper: 5,
  midboss_prior: 15,
  midboss_sentinels: 25,
  midboss_inquisitor: 35,
  midboss_crimson_hand: 45,

  // 5 Major Bosses (*0 waves)
  boss_warden: 10,
  boss_archon: 20,
  boss_twinblade: 30,
  boss_reaper: 40,
  boss_sovereign: 50
});

export function isArchetypeUnlockedAtWave(unitId, waveNumber) {
  const unlockWave = ARCHETYPE_UNLOCK_WAVES[unitId];
  if (!unlockWave) return false;
  return normalizeWaveNumber(waveNumber) >= unlockWave;
}

export function getUnlockedRegularEnemies(waveNumber) {
  const w = normalizeWaveNumber(waveNumber);
  return ENEMY_IDS.filter((id) => ARCHETYPE_UNLOCK_WAVES[id] <= w);
}

// ----------------------------------------------------------------------------
// 3. HTK-BOUNDED ENEMY HP SCALING
// ----------------------------------------------------------------------------
export function computeWaveHpMult(waveNumber, unitId, partySize = 1, opts = {}) {
  const w = normalizeWaveNumber(waveNumber);
  const p = clampPartySize(partySize);
  const extraOpts =
    partySize && typeof partySize === 'object'
      ? partySize
      : opts && typeof opts === 'object'
      ? opts
      : {};
  const multiBossCount = Math.max(1, Math.floor(Number(extraOpts.multiBossCount) || 1));

  if (WARDEN_SET.has(unitId)) {
    const baseWaveMult =
      w <= 45
        ? 1 + 0.28 * Math.min(1, Math.max(0, w - 5) / 40)
        : 1.32 + Math.min(0.88, (w - 45) * 0.014);
    const partyFactor = 1 + (p - 1) * 0.65;
    const dampener = multiBossCount >= 2 ? MULTI_BOSS_HP_DAMPENER : 1;
    return Number((baseWaveMult * partyFactor * dampener).toFixed(3));
  }

  if (BOSS_SET.has(unitId)) {
    const baseWaveMult =
      w <= 50
        ? 1.08 + 0.16 * Math.min(1, Math.max(0, w - 10) / 40)
        : 1.28 + Math.min(0.95, (w - 50) * 0.015);
    const partyFactor = 1 + (p - 1) * 0.65;
    const dampener = multiBossCount >= 2 ? MULTI_BOSS_HP_DAMPENER : 1;
    return Number((baseWaveMult * partyFactor * dampener).toFixed(3));
  }

  // Regular enemies: strictly capped <= 1.40 baseWaveMult forever so basic HTK stays crisp
  const baseWaveMult =
    w <= 50
      ? 1 + 0.30 * Math.min(1, Math.max(0, w - 1) / 49)
      : Math.min(1.40, 1.30 + 0.10 * (1 - Math.exp(-(w - 50) / 35)));
  const partyFactor = 1 + (p - 1) * 0.15;
  return Number((baseWaveMult * partyFactor).toFixed(3));
}

// ----------------------------------------------------------------------------
// 4. HANDCRAFTED WAVES 1–50 BLUEPRINTS
// ----------------------------------------------------------------------------
const s = (type, count = 1, elite = false) => ({ type, count, elite });

const HANDCRAFTED_WAVES_1_TO_50 = Object.freeze([
  // === ACT I: WAVES 1–10 — THE OUTER SANCTUM ===
  {
    wave: 1,
    title: 'FIRST BLOOD AT THE GATE',
    milestone: 'standard',
    spotlightUnlock: 'ghoul',
    spotlight: 'NEW FOE · GHOUL THRALL (RUSHER)',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('ghoul', 3)] },
      { delay: 3.8, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('ghoul', 3)] }
    ]
  },
  {
    wave: 2,
    title: 'VESPER INITIATES',
    milestone: 'standard',
    spotlightUnlock: 'acolyte',
    spotlight: 'NEW FOE · SANGUINE ACOLYTE (KITER)',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('acolyte', 2), s('ghoul', 2)] },
      { delay: 4.0, whenAliveAtMost: 2, gate: 'south', spawns: [s('acolyte', 2), s('ghoul', 2)] }
    ]
  },
  {
    wave: 3,
    title: 'SHADOWS AT YOUR BACK',
    milestone: 'standard',
    spotlightUnlock: 'wraith',
    spotlight: 'NEW FOE · WRAITH STALKER (FLANKER)',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'corners', spawns: [s('wraith', 2), s('ghoul', 2)] },
      { delay: 4.2, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('wraith', 1), s('acolyte', 2), s('ghoul', 2)] }
    ]
  },
  {
    wave: 4,
    title: 'HALBERDS AT DUSK',
    milestone: 'standard',
    spotlightUnlock: 'knight',
    spotlight: 'NEW FOE · IRON HALBERDIER (VANGUARD)',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('knight', 1), s('acolyte', 2), s('ghoul', 2)] },
      { delay: 4.2, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('knight', 1), s('wraith', 2), s('acolyte', 1)] }
    ]
  },
  {
    wave: 5,
    title: 'THE OSSUARY GATEKEEPER',
    milestone: 'warden',
    spotlightUnlock: 'midboss_gatekeeper',
    spotlight: 'WARDEN · THE OSSUARY GATEKEEPER',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'boss', spawns: [s('midboss_gatekeeper', 1), s('ghoul', 2)] },
      { delay: 4.5, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('acolyte', 2), s('wraith', 1)] }
    ]
  },
  {
    wave: 6,
    title: 'WALL OF BONE',
    milestone: 'standard',
    spotlightUnlock: 'shieldbearer',
    spotlight: 'NEW FOE · OSSUARY BULWARK (SHIELDER)',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('shieldbearer', 2), s('acolyte', 2)] },
      { delay: 3.6, whenAliveAtMost: 3, gate: 'pincer_ew', spawns: [s('shieldbearer', 1), s('wraith', 2), s('ghoul', 3)] }
    ]
  },
  {
    wave: 7,
    title: 'IRON PHALANX & FLANK',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ew', spawns: [s('shieldbearer', 1), s('knight', 1), s('acolyte', 2)] },
      { delay: 3.6, whenAliveAtMost: 3, gate: 'corners', spawns: [s('wraith', 2), s('ghoul', 2), s('knight', 1), s('acolyte', 1)] }
    ]
  },
  {
    wave: 8,
    title: 'RITE OF THE SUMMONER',
    milestone: 'standard',
    spotlightUnlock: 'chanter',
    spotlight: 'NEW FOE · BLOOD CHANTER (SUMMONER)',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('chanter', 1), s('shieldbearer', 2), s('ghoul', 2)] },
      { delay: 3.8, whenAliveAtMost: 3, gate: 'pincer_ew', spawns: [s('chanter', 1), s('wraith', 2), s('acolyte', 2)] }
    ]
  },
  {
    wave: 9,
    title: 'SANCTUM VANGUARD',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('shieldbearer', 2), s('chanter', 1), s('acolyte', 2)] },
      { delay: 3.6, whenAliveAtMost: 3, gate: 'corners', spawns: [s('knight', 1), s('wraith', 2), s('ghoul', 2), s('acolyte', 1)] }
    ]
  },
  {
    wave: 10,
    title: 'THE IRON WARDEN',
    milestone: 'boss',
    spotlightUnlock: 'boss_warden',
    spotlight: 'SANCTUM BOSS · THE IRON WARDEN',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'boss', spawns: [s('boss_warden', 1)] },
      { delay: 4.6, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('shieldbearer', 1), s('acolyte', 1), s('wraith', 1)] }
    ]
  },

  // === ACT II: WAVES 11–20 — SANGUINE CLOISTER ===
  {
    wave: 11,
    title: 'CLOISTER COLONNADE',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'west', spawns: [s('shieldbearer', 2), s('chanter', 1), s('ghoul', 2)] },
      { delay: 3.6, whenAliveAtMost: 3, gate: 'east', spawns: [s('acolyte', 2), s('wraith', 2), s('knight', 1), s('shieldbearer', 1)] }
    ]
  },
  {
    wave: 12,
    title: 'VOLATILE VESPERS',
    milestone: 'standard',
    spotlightUnlock: 'bomber',
    spotlight: 'NEW FOE · CINDER ALCHEMIST (KITER)',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('bomber', 2), s('shieldbearer', 1), s('ghoul', 2)] },
      { delay: 3.6, whenAliveAtMost: 3, gate: 'south', spawns: [s('bomber', 1), s('chanter', 1), s('wraith', 2), s('knight', 1)] }
    ]
  },
  {
    wave: 13,
    title: 'ALCHEMICAL AISLE',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ew', spawns: [s('knight', 1), s('bomber', 2), s('wraith', 2)] },
      { delay: 3.6, whenAliveAtMost: 3, gate: 'pincer_ns', spawns: [s('shieldbearer', 2), s('chanter', 1), s('acolyte', 2), s('knight', 1)] }
    ]
  },
  {
    wave: 14,
    title: 'CINDER PROCESSION',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('shieldbearer', 2), s('bomber', 2), s('chanter', 1)] },
      { delay: 4.2, whenAliveAtMost: 2, gate: 'corners', spawns: [s('wraith', 2), s('ghoul', 3)] },
      { delay: 8.0, whenAliveAtMost: 3, gate: 'south', spawns: [s('knight', 2), s('acolyte', 1)] }
    ]
  },
  {
    wave: 15,
    title: 'THE SANGUINE PRIOR',
    milestone: 'warden',
    spotlightUnlock: 'midboss_prior',
    spotlight: 'WARDEN · THE SANGUINE PRIOR',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'boss', spawns: [s('midboss_prior', 1), s('shieldbearer', 1), s('acolyte', 1)] },
      { delay: 4.6, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('wraith', 2), s('chanter', 1), s('ghoul', 1)] }
    ]
  },
  {
    wave: 16,
    title: 'DEAD-EYE NAVE',
    milestone: 'standard',
    spotlightUnlock: 'crossbow',
    spotlight: 'NEW FOE · PENITENT MARKSMAN (KITER)',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'east', spawns: [s('crossbow', 2), s('shieldbearer', 2)] },
      { delay: 3.6, whenAliveAtMost: 3, gate: 'west', spawns: [s('crossbow', 2), s('chanter', 1), s('wraith', 2), s('knight', 1)] }
    ]
  },
  {
    wave: 17,
    title: 'PILLAR CROSSFIRE',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ew', spawns: [s('crossbow', 2), s('bomber', 1), s('shieldbearer', 1), s('ghoul', 2)] },
      { delay: 4.3, whenAliveAtMost: 2, gate: 'north', spawns: [s('chanter', 1), s('wraith', 2), s('crossbow', 1)] },
      { delay: 8.0, whenAliveAtMost: 2, gate: 'south', spawns: [s('knight', 2), s('acolyte', 1)] }
    ]
  },
  {
    wave: 18,
    title: 'IRON SIGHTLINES',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'corners', spawns: [s('crossbow', 2), s('knight', 2), s('wraith', 2)] },
      { delay: 3.6, whenAliveAtMost: 3, gate: 'pincer_ns', spawns: [s('shieldbearer', 2), s('chanter', 1), s('bomber', 2), s('crossbow', 1)] }
    ]
  },
  {
    wave: 19,
    title: 'VEIL OF SHADOWS',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'corners', spawns: [s('wraith', 3), s('shieldbearer', 2), s('chanter', 1)] },
      { delay: 3.6, whenAliveAtMost: 3, gate: 'pincer_ew', spawns: [s('knight', 2), s('crossbow', 2), s('bomber', 1), s('wraith', 1)] }
    ]
  },
  {
    wave: 20,
    title: 'THE BLOOD ARCHON',
    milestone: 'boss',
    spotlightUnlock: 'boss_archon',
    spotlight: 'SANCTUM BOSS · THE BLOOD ARCHON',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'boss', spawns: [s('boss_archon', 1)] },
      { delay: 4.6, whenAliveAtMost: 2, gate: 'corners', spawns: [s('shieldbearer', 1), s('wraith', 1), s('acolyte', 2), s('chanter', 1)] }
    ]
  },

  // === ACT III: WAVES 21–30 — HALL OF BLADES ===
  {
    wave: 21,
    title: 'DIAMOND DUELISTS',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ns', spawns: [s('wraith', 2), s('knight', 1), s('crossbow', 1)] },
      { delay: 4.2, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('wraith', 2), s('shieldbearer', 1), s('acolyte', 2)] }
    ]
  },
  {
    wave: 22,
    title: 'PENANCE IN CHAINS',
    milestone: 'standard',
    spotlightUnlock: 'flagellant',
    spotlight: 'NEW FOE · CHAIN FLAGELLANT',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('flagellant', 2), s('ghoul', 2)] },
      { delay: 4.2, whenAliveAtMost: 2, gate: 'south', spawns: [s('flagellant', 2), s('crossbow', 2)] }
    ]
  },
  {
    wave: 23,
    title: 'STEEL WHIRLPOOL',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ew', spawns: [s('flagellant', 2), s('wraith', 2)] },
      { delay: 4.0, whenAliveAtMost: 2, gate: 'north', spawns: [s('knight', 1), s('bomber', 2)] },
      { delay: 7.8, whenAliveAtMost: 2, gate: 'south', spawns: [s('shieldbearer', 1), s('crossbow', 2)] }
    ]
  },
  {
    wave: 24,
    title: 'THE BLOOD-CROWNED',
    milestone: 'standard',
    spotlightUnlock: 'elite',
    spotlight: 'ASCENDANT THREAT · BLOOD-CROWNED ELITES',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('knight', 1, true), s('ghoul', 3)] },
      {
        delay: 4.3,
        whenAliveAtMost: 2,
        gate: 'pincer_ew',
        spawns: [s('wraith', 1, true), s('crossbow', 1, true), s('acolyte', 2)]
      }
    ]
  },
  {
    wave: 25,
    title: 'THE ASHEN SENTINELS',
    milestone: 'warden',
    spotlightUnlock: 'midboss_sentinels',
    spotlight: 'WARDEN DUO · THE ASHEN SENTINELS',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'boss', spawns: [s('midboss_sentinels', 1)] },
      { delay: 4.6, whenAliveAtMost: 2, gate: 'corners', spawns: [s('wraith', 2), s('acolyte', 1)] }
    ]
  },
  {
    wave: 26,
    title: 'HYMN OF THE TETHER',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('chanter', 1), s('knight', 2)] },
      { delay: 4.3, whenAliveAtMost: 2, gate: 'south', spawns: [s('chanter', 1), s('flagellant', 2), s('ghoul', 2)] }
    ]
  },
  {
    wave: 27,
    title: 'ANOINTED BLADES',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ew', spawns: [s('chanter', 1), s('shieldbearer', 2), s('crossbow', 1)] },
      {
        delay: 4.2,
        whenAliveAtMost: 2,
        gate: 'corners',
        spawns: [s('wraith', 1, true), s('wraith', 1), s('flagellant', 1), s('bomber', 1)]
      }
    ]
  },
  {
    wave: 28,
    title: 'SCARLET LITURGY',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('chanter', 1), s('knight', 1, true), s('crossbow', 2)] },
      { delay: 4.0, whenAliveAtMost: 2, gate: 'east', spawns: [s('flagellant', 2), s('ghoul', 2)] },
      { delay: 7.8, whenAliveAtMost: 3, gate: 'west', spawns: [s('wraith', 2), s('bomber', 1, true)] }
    ]
  },
  {
    wave: 29,
    title: 'RAZOR VESPERS',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ns', spawns: [s('flagellant', 1, true), s('wraith', 2), s('chanter', 1)] },
      {
        delay: 4.4,
        whenAliveAtMost: 2,
        gate: 'pincer_ew',
        spawns: [s('shieldbearer', 1, true), s('crossbow', 2), s('knight', 1)]
      }
    ]
  },
  {
    wave: 30,
    title: 'THE PALE TWIN-BLADE',
    milestone: 'boss',
    spotlightUnlock: 'boss_twinblade',
    spotlight: 'SANCTUM BOSS · THE PALE TWIN-BLADE',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'boss', spawns: [s('boss_twinblade', 1)] },
      { delay: 4.6, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('wraith', 2), s('chanter', 1)] }
    ]
  },

  // === ACT IV: WAVES 31–40 — CATACOMB KILNS ===
  {
    wave: 31,
    title: 'SPEARS OF THE KILN',
    milestone: 'standard',
    spotlightUnlock: 'lancer',
    spotlight: 'NEW FOE · DUSK REVENANT',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ew', spawns: [s('lancer', 2), s('ghoul', 2)] },
      { delay: 4.2, whenAliveAtMost: 2, gate: 'pincer_ns', spawns: [s('lancer', 2), s('crossbow', 2)] }
    ]
  },
  {
    wave: 32,
    title: 'CRUCIBLE AMBUSH',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'corners', spawns: [s('lancer', 2), s('bomber', 2)] },
      {
        delay: 4.2,
        whenAliveAtMost: 2,
        gate: 'north',
        spawns: [s('chanter', 1), s('shieldbearer', 1, true), s('wraith', 2)]
      }
    ]
  },
  {
    wave: 33,
    title: 'ASHEN CAVALRY',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'east', spawns: [s('lancer', 1, true), s('knight', 1), s('acolyte', 2)] },
      { delay: 4.0, whenAliveAtMost: 2, gate: 'west', spawns: [s('flagellant', 2), s('crossbow', 2)] },
      { delay: 7.8, whenAliveAtMost: 2, gate: 'south', spawns: [s('lancer', 2), s('chanter', 1)] }
    ]
  },
  {
    wave: 34,
    title: 'FURNACE RING',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ns', spawns: [s('bomber', 1, true), s('bomber', 1), s('shieldbearer', 2)] },
      {
        delay: 4.4,
        whenAliveAtMost: 2,
        gate: 'corners',
        spawns: [s('lancer', 2), s('wraith', 1, true), s('crossbow', 1)]
      }
    ]
  },
  {
    wave: 35,
    title: 'THE GRAND INQUISITOR',
    milestone: 'warden',
    spotlightUnlock: 'midboss_inquisitor',
    spotlight: 'WARDEN · THE GRAND INQUISITOR',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'boss', spawns: [s('midboss_inquisitor', 1), s('crossbow', 2)] },
      { delay: 4.6, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('chanter', 1), s('lancer', 1)] }
    ]
  },
  {
    wave: 36,
    title: 'PLAGUE INCENSE',
    milestone: 'standard',
    spotlightUnlock: 'censer',
    spotlight: 'NEW FOE · PLAGUE THURIFER',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('censer', 1), s('ghoul', 3)] },
      { delay: 4.3, whenAliveAtMost: 2, gate: 'south', spawns: [s('censer', 1), s('shieldbearer', 1), s('crossbow', 2)] }
    ]
  },
  {
    wave: 37,
    title: 'SMOLDERING NAVE',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ew', spawns: [s('censer', 1), s('flagellant', 2), s('bomber', 1)] },
      { delay: 4.4, whenAliveAtMost: 2, gate: 'pincer_ns', spawns: [s('lancer', 1, true), s('lancer', 1), s('chanter', 1)] }
    ]
  },
  {
    wave: 38,
    title: 'CHOIR OF CINDERS',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('chanter', 1, true), s('censer', 1), s('knight', 1)] },
      { delay: 4.0, whenAliveAtMost: 2, gate: 'corners', spawns: [s('wraith', 2), s('crossbow', 2)] },
      { delay: 8.0, whenAliveAtMost: 3, gate: 'south', spawns: [s('lancer', 2), s('bomber', 1, true)] }
    ]
  },
  {
    wave: 39,
    title: "REAPER'S VIGIL",
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ew', spawns: [s('censer', 1, true), s('shieldbearer', 1), s('lancer', 2)] },
      {
        delay: 4.4,
        whenAliveAtMost: 2,
        gate: 'pincer_ns',
        spawns: [s('flagellant', 1, true), s('crossbow', 2), s('chanter', 1)]
      }
    ]
  },
  {
    wave: 40,
    title: 'THE SKULL-REAPER',
    milestone: 'boss',
    spotlightUnlock: 'boss_reaper',
    spotlight: 'SANCTUM BOSS · THE SKULL-REAPER',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'boss', spawns: [s('boss_reaper', 1)] },
      { delay: 4.6, whenAliveAtMost: 2, gate: 'corners', spawns: [s('wraith', 2), s('bomber', 1)] }
    ]
  },

  // === ACT V: WAVES 41–50 — THRONE OF THE ECLIPSE ===
  {
    wave: 41,
    title: "THE HEADSMAN'S BLOCK",
    milestone: 'standard',
    spotlightUnlock: 'executioner',
    spotlight: 'NEW FOE · SANCTUM EXECUTIONER',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('executioner', 1), s('acolyte', 2)] },
      { delay: 4.4, whenAliveAtMost: 2, gate: 'south', spawns: [s('executioner', 1), s('lancer', 2)] }
    ]
  },
  {
    wave: 42,
    title: 'ROYAL GUILLOTINE',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ew', spawns: [s('executioner', 1), s('chanter', 1), s('ghoul', 3)] },
      {
        delay: 4.3,
        whenAliveAtMost: 2,
        gate: 'corners',
        spawns: [s('crossbow', 1, true), s('crossbow', 1), s('wraith', 2)]
      }
    ]
  },
  {
    wave: 43,
    title: 'MIASMA AND IRON',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('censer', 1), s('shieldbearer', 1, true), s('crossbow', 2)] },
      { delay: 4.0, whenAliveAtMost: 2, gate: 'east', spawns: [s('lancer', 2), s('flagellant', 1)] },
      { delay: 8.0, whenAliveAtMost: 3, gate: 'west', spawns: [s('executioner', 1), s('bomber', 2)] }
    ]
  },
  {
    wave: 44,
    title: 'ECLIPSE VANGUARD',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'pincer_ns', spawns: [s('executioner', 1, true), s('chanter', 1), s('wraith', 2)] },
      {
        delay: 4.4,
        whenAliveAtMost: 2,
        gate: 'pincer_ew',
        spawns: [s('knight', 1, true), s('lancer', 2), s('crossbow', 1)]
      }
    ]
  },
  {
    wave: 45,
    title: 'THE CRIMSON HAND',
    milestone: 'warden',
    spotlightUnlock: 'midboss_crimson_hand',
    spotlight: 'WARDEN · THE CRIMSON HAND',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'boss', spawns: [s('midboss_crimson_hand', 1), s('flagellant', 2)] },
      { delay: 4.6, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('chanter', 1), s('crossbow', 2)] }
    ]
  },
  {
    wave: 46,
    title: 'COURT OF PENITENTS',
    milestone: 'standard',
    groups: [
      {
        delay: 0.15,
        whenAliveAtMost: null,
        gate: 'corners',
        spawns: [s('flagellant', 1, true), s('flagellant', 1), s('censer', 1), s('wraith', 1)]
      },
      { delay: 4.4, whenAliveAtMost: 2, gate: 'north', spawns: [s('executioner', 1), s('crossbow', 2), s('chanter', 1)] }
    ]
  },
  {
    wave: 47,
    title: "SOVEREIGN'S LANCERS",
    milestone: 'standard',
    groups: [
      {
        delay: 0.15,
        whenAliveAtMost: null,
        gate: 'pincer_ew',
        spawns: [s('lancer', 1, true), s('lancer', 1), s('shieldbearer', 1, true), s('bomber', 1)]
      },
      { delay: 4.0, whenAliveAtMost: 2, gate: 'south', spawns: [s('knight', 2), s('crossbow', 2)] },
      { delay: 8.0, whenAliveAtMost: 3, gate: 'north', spawns: [s('executioner', 1), s('wraith', 2)] }
    ]
  },
  {
    wave: 48,
    title: 'ASHES OF THE THRONE',
    milestone: 'standard',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'north', spawns: [s('censer', 1, true), s('chanter', 1), s('executioner', 1)] },
      { delay: 4.2, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('lancer', 2), s('bomber', 1, true), s('bomber', 1)] },
      { delay: 8.2, whenAliveAtMost: 3, gate: 'corners', spawns: [s('wraith', 1, true), s('wraith', 1), s('crossbow', 2)] }
    ]
  },
  {
    wave: 49,
    title: 'TWILIGHT CONVOCATION',
    milestone: 'standard',
    groups: [
      {
        delay: 0.15,
        whenAliveAtMost: null,
        gate: 'pincer_ns',
        spawns: [s('executioner', 1, true), s('chanter', 1, true), s('shieldbearer', 1)]
      },
      { delay: 4.2, whenAliveAtMost: 2, gate: 'pincer_ew', spawns: [s('censer', 1), s('lancer', 1, true), s('lancer', 1)] },
      { delay: 8.2, whenAliveAtMost: 3, gate: 'corners', spawns: [s('flagellant', 2), s('crossbow', 1, true), s('crossbow', 1)] }
    ]
  },
  {
    wave: 50,
    title: 'THE ECLIPSE SOVEREIGN',
    milestone: 'boss',
    spotlightUnlock: 'boss_sovereign',
    spotlight: 'ECLIPSE MONARCH · THE ECLIPSE SOVEREIGN',
    groups: [
      { delay: 0.15, whenAliveAtMost: null, gate: 'boss', spawns: [s('boss_sovereign', 1)] },
      { delay: 4.7, whenAliveAtMost: 2, gate: 'corners', spawns: [s('wraith', 1, true), s('chanter', 1), s('acolyte', 1)] }
    ]
  }
]);

// ----------------------------------------------------------------------------
// 5. DETERMINISTIC PRNG & WAVES 51+ INFINITE BLOOD MOON COMPOSER
// ----------------------------------------------------------------------------
export const BLOOD_MOON_SQUAD_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'iron_phalanx',
    title: 'IRON PHALANX',
    gates: Object.freeze(['north', 'pincer_ew', 'south']),
    pulses: Object.freeze([
      Object.freeze([
        { type: 'shieldbearer', count: 2 },
        { type: 'crossbow', count: 2 }
      ]),
      Object.freeze([
        { type: 'knight', count: 2 },
        { type: 'chanter', count: 1 },
        { type: 'ghoul', count: 2 }
      ]),
      Object.freeze([
        { type: 'executioner', count: 1 },
        { type: 'shieldbearer', count: 1 },
        { type: 'crossbow', count: 1 }
      ])
    ])
  }),
  Object.freeze({
    id: 'crossfire_cloister',
    title: 'CROSSFIRE CLOISTER',
    gates: Object.freeze(['pincer_ew', 'corners', 'pincer_ns']),
    pulses: Object.freeze([
      Object.freeze([
        { type: 'crossbow', count: 2 },
        { type: 'bomber', count: 2 }
      ]),
      Object.freeze([
        { type: 'lancer', count: 2 },
        { type: 'acolyte', count: 2 }
      ]),
      Object.freeze([
        { type: 'crossbow', count: 2 },
        { type: 'chanter', count: 1 },
        { type: 'knight', count: 1 }
      ])
    ])
  }),
  Object.freeze({
    id: 'penance_vortex',
    title: 'PENANCE VORTEX',
    gates: Object.freeze(['pincer_ns', 'corners', 'pincer_ew']),
    pulses: Object.freeze([
      Object.freeze([
        { type: 'flagellant', count: 2 },
        { type: 'wraith', count: 2 }
      ]),
      Object.freeze([
        { type: 'chanter', count: 1 },
        { type: 'ghoul', count: 3 },
        { type: 'flagellant', count: 1 }
      ]),
      Object.freeze([
        { type: 'wraith', count: 2 },
        { type: 'lancer', count: 2 }
      ])
    ])
  }),
  Object.freeze({
    id: 'miasma_crucible',
    title: 'MIASMA CRUCIBLE',
    gates: Object.freeze(['north', 'pincer_ew', 'corners']),
    pulses: Object.freeze([
      Object.freeze([
        { type: 'censer', count: 1 },
        { type: 'bomber', count: 2 },
        { type: 'shieldbearer', count: 1 }
      ]),
      Object.freeze([
        { type: 'lancer', count: 2 },
        { type: 'censer', count: 1 }
      ]),
      Object.freeze([
        { type: 'bomber', count: 2 },
        { type: 'chanter', count: 1 },
        { type: 'knight', count: 1 }
      ])
    ])
  }),
  Object.freeze({
    id: 'headsmans_choir',
    title: "HEADSMAN'S CHOIR",
    gates: Object.freeze(['south', 'pincer_ew', 'north']),
    pulses: Object.freeze([
      Object.freeze([
        { type: 'executioner', count: 1 },
        { type: 'chanter', count: 1 },
        { type: 'acolyte', count: 2 }
      ]),
      Object.freeze([
        { type: 'crossbow', count: 2 },
        { type: 'wraith', count: 2 }
      ]),
      Object.freeze([
        { type: 'executioner', count: 1 },
        { type: 'flagellant', count: 2 }
      ])
    ])
  }),
  Object.freeze({
    id: 'shadow_lancers',
    title: 'SHADOW LANCERS',
    gates: Object.freeze(['corners', 'pincer_ns', 'pincer_ew']),
    pulses: Object.freeze([
      Object.freeze([
        { type: 'lancer', count: 2 },
        { type: 'wraith', count: 2 }
      ]),
      Object.freeze([
        { type: 'executioner', count: 1 },
        { type: 'chanter', count: 1 },
        { type: 'lancer', count: 1 }
      ]),
      Object.freeze([
        { type: 'flagellant', count: 2 },
        { type: 'wraith', count: 2 }
      ])
    ])
  })
]);

export function createWaveSeededRng(waveNumber, partySize = 1) {
  const w = normalizeWaveNumber(waveNumber);
  const p = clampPartySize(partySize);
  let h = (Math.imul(w, 0x9e3779b1) ^ Math.imul(p, 0x85ebca6b) ^ 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  let state = h || 0x6d2b79f5;
  return function mulberry32() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function computeBloodMoonEliteChance(waveNumber) {
  const w = normalizeWaveNumber(waveNumber);
  if (w < ELITE_UNLOCK_WAVE) return 0;
  if (w <= 50) return 0.16;
  return Number(clamp(0.18 + ((w - 51) / 49) * 0.37, 0.18, 0.55).toFixed(4));
}

function buildEndlessBloodMoonBlueprint(waveNumber, partySize) {
  const rng = createWaveSeededRng(waveNumber, partySize);
  const arenaIndex = getArenaIndexForWave(waveNumber);
  const bloodMoonCycle = getBloodMoonCycleForWave(waveNumber);
  const romanCycle = bloodMoonCycle <= 1 ? 'I' : bloodMoonCycle === 2 ? 'II' : bloodMoonCycle === 3 ? 'III' : `${bloodMoonCycle}`;

  // 1. *0 Waves (60, 70, 80, 90, 100...): Eclipse Bosses
  if (waveNumber % 10 === 0) {
    const primaryBoss = BOSS_IDS[arenaIndex % BOSS_IDS.length];
    const primaryTitle = ARCHETYPE_DEFS[primaryBoss]?.title || 'ECLIPSE MONARCH';

    if (waveNumber === 60) {
      return {
        wave: waveNumber,
        title: `BLOOD MOON ${romanCycle} · ${primaryTitle}`,
        milestone: 'boss',
        spotlightUnlock: null,
        spotlight: `ASCENDANT BOSS · ${primaryTitle}`,
        multiBossCount: 1,
        groups: [
          {
            delay: 0.15,
            whenAliveAtMost: null,
            gate: 'boss',
            spawns: [s(primaryBoss, 1), s('shieldbearer', 1, true)]
          },
          {
            delay: 4.5,
            whenAliveAtMost: 2,
            gate: 'pincer_ew',
            spawns: [s('chanter', 1, true), s('lancer', 2, true)]
          }
        ]
      };
    }

    if (waveNumber < 90) {
      // Waves 70 & 80: Eclipse Convergence (Major Boss + Mid-Wave Warden Herald, 0.72x dampened)
      const heraldWarden = WARDEN_IDS[(arenaIndex + 1 + (bloodMoonCycle % 4)) % WARDEN_IDS.length];
      const heraldTitle = ARCHETYPE_DEFS[heraldWarden]?.title || 'SANCTUM WARDEN';
      return {
        wave: waveNumber,
        title: `ECLIPSE CONVERGENCE · ${primaryTitle}`,
        milestone: 'boss',
        spotlightUnlock: null,
        spotlight: `${primaryTitle} + ${heraldTitle}`,
        multiBossCount: 2,
        groups: [
          {
            delay: 0.15,
            whenAliveAtMost: null,
            gate: 'boss',
            spawns: [s(primaryBoss, 1), s('wraith', 1, true)]
          },
          {
            delay: 4.5,
            whenAliveAtMost: 2,
            gate: 'boss',
            spawns: [s(heraldWarden, 1), s('chanter', 1, true), s('crossbow', 1, true)]
          }
        ]
      };
    }

    // Waves 90, 100+: Twin Major Bosses (0.72x individual HP dampener)
    let partnerIdx = (arenaIndex + 2 + ((bloodMoonCycle - 1) % 3)) % BOSS_IDS.length;
    if (partnerIdx === arenaIndex % BOSS_IDS.length) {
      partnerIdx = (partnerIdx + 1) % BOSS_IDS.length;
    }
    const partnerBoss = BOSS_IDS[partnerIdx];
    const partnerTitle = ARCHETYPE_DEFS[partnerBoss]?.title || 'ECLIPSE SOVEREIGN';
    return {
      wave: waveNumber,
      title: `TWIN ECLIPSE · ${primaryTitle}`,
      milestone: 'boss',
      spotlightUnlock: null,
      spotlight: `${primaryTitle} & ${partnerTitle}`,
      multiBossCount: 2,
      groups: [
        {
          delay: 0.15,
          whenAliveAtMost: null,
          gate: 'boss',
          spawns: [s(primaryBoss, 1)]
        },
        {
          delay: 4.4,
          whenAliveAtMost: 2,
          gate: 'boss',
          spawns: [s(partnerBoss, 1), s('chanter', 1, true), s('wraith', 1, true)]
        }
      ]
    };
  }

  // 2. *5 Waves (55, 65, 75, 85, 95...): Blood Moon Wardens
  if (waveNumber % 10 === 5) {
    const primaryWarden = WARDEN_IDS[arenaIndex % WARDEN_IDS.length];
    const primaryTitle = ARCHETYPE_DEFS[primaryWarden]?.title || 'BLOOD MOON WARDEN';

    if (waveNumber < 75) {
      // Waves 55 & 65: Cycle Warden + themed Blood-Crowned Elite escorts
      return {
        wave: waveNumber,
        title: `BLOOD MOON · ${primaryTitle}`,
        milestone: 'warden',
        spotlightUnlock: null,
        spotlight: `ASCENDANT WARDEN · ${primaryTitle}`,
        multiBossCount: 1,
        groups: [
          {
            delay: 0.15,
            whenAliveAtMost: null,
            gate: 'boss',
            spawns: [s(primaryWarden, 1), s('shieldbearer', 1, true), s('crossbow', 1, true)]
          },
          {
            delay: 4.4,
            whenAliveAtMost: 2,
            gate: 'pincer_ew',
            spawns: [s('chanter', 1, true), s('lancer', 2, true)]
          }
        ]
      };
    }

    // Waves 75, 85, 95+: Dual-Warden Clash (2 distinct Wardens with 0.72x individual HP dampener)
    let secondIdx = (arenaIndex + 2 + (bloodMoonCycle % 3)) % WARDEN_IDS.length;
    if (secondIdx === arenaIndex % WARDEN_IDS.length) {
      secondIdx = (secondIdx + 1) % WARDEN_IDS.length;
    }
    const secondaryWarden = WARDEN_IDS[secondIdx];
    const secondaryTitle = ARCHETYPE_DEFS[secondaryWarden]?.title || 'BLOOD MOON WARDEN';
    const skirmisherA = rng() < 0.5 ? 'lancer' : 'wraith';
    const skirmisherB = rng() < 0.5 ? 'crossbow' : 'shieldbearer';

    return {
      wave: waveNumber,
      title: `DUAL WARDENS · ${primaryTitle}`,
      milestone: 'warden',
      spotlightUnlock: null,
      spotlight: `${primaryTitle} & ${secondaryTitle}`,
      multiBossCount: 2,
      groups: [
        {
          delay: 0.15,
          whenAliveAtMost: null,
          gate: 'boss',
          spawns: [s(primaryWarden, 1), s(skirmisherA, 1, true)]
        },
        {
          delay: 4.2,
          whenAliveAtMost: 2,
          gate: 'boss',
          spawns: [s(secondaryWarden, 1), s('chanter', 1, true), s(skirmisherB, 1, true)]
        },
        {
          delay: 8.0,
          whenAliveAtMost: 3,
          gate: 'corners',
          spawns: [s('lancer', 1, true), s('wraith', 1, true)]
        }
      ]
    };
  }

  // 3. Standard Waves 51+: Curated Tactical Squad Templates across 3 brisk sub-waves
  const templateIndex = (waveNumber + Math.floor(rng() * BLOOD_MOON_SQUAD_TEMPLATES.length)) % BLOOD_MOON_SQUAD_TEMPLATES.length;
  const tpl = BLOOD_MOON_SQUAD_TEMPLATES[templateIndex];
  const eliteChance = computeBloodMoonEliteChance(waveNumber);
  const gateOffset = Math.floor(rng() * 3);
  const delays = [0.15, Number((3.8 + rng() * 0.8).toFixed(2)), Number((7.5 + rng() * 1.0).toFixed(2))];

  const groups = tpl.pulses.map((pulse, pIdx) => {
    const rawSpawns = [];
    for (const entry of pulse) {
      let eliteCount = 0;
      for (let i = 0; i < entry.count; i++) {
        if (rng() < eliteChance) eliteCount++;
      }
      const normalCount = entry.count - eliteCount;
      if (eliteCount > 0) rawSpawns.push(s(entry.type, eliteCount, true));
      if (normalCount > 0) rawSpawns.push(s(entry.type, normalCount, false));
    }
    return {
      delay: delays[pIdx],
      whenAliveAtMost: pIdx === 0 ? null : pIdx === 1 ? 2 : 3,
      gate: tpl.gates[(pIdx + gateOffset) % tpl.gates.length],
      spawns: rawSpawns
    };
  });

  return {
    wave: waveNumber,
    title: `BLOOD MOON ${romanCycle} · ${tpl.title}`,
    milestone: 'standard',
    spotlightUnlock: null,
    spotlight: null,
    multiBossCount: 1,
    groups
  };
}

// ----------------------------------------------------------------------------
// 6. CO-OP THREAT SCALING, GROUP BURST CAPPING & WAVE DEFINITION COMPILER
// ----------------------------------------------------------------------------
function getUnitHostileFootprint(type, count) {
  return type === 'midboss_sentinels' ? count * 2 : count;
}

function finalizeSubWaveGroup(rawGroup, groupIndex) {
  const mergedSpawns = [];
  for (const item of rawGroup.spawns) {
    if (!item || item.count <= 0) continue;
    const prev = mergedSpawns.find(
      (m) =>
        m.type === item.type &&
        m.elite === item.elite &&
        m.hpMult === item.hpMult &&
        m.gate === item.gate
    );
    if (prev) {
      prev.count += item.count;
    } else {
      mergedSpawns.push({ ...item });
    }
  }

  const groupObj = {
    groupIndex,
    delay: Number(rawGroup.delay.toFixed(2)),
    whenAliveAtMost: groupIndex === 0 ? null : rawGroup.whenAliveAtMost ?? 2,
    gate: VALID_GATES.includes(rawGroup.gate) ? rawGroup.gate : 'perimeter',
    spawns: mergedSpawns,
    elite: mergedSpawns.some((sp) => !sp.isBoss && sp.elite),
    spawned: false
  };

  // Populate legacy count keys (e.g., group.ghoul = 3) alongside canonical group.spawns
  for (const sp of mergedSpawns) {
    groupObj[sp.type] = (groupObj[sp.type] || 0) + sp.count;
  }

  return groupObj;
}

export function buildWaveDefinition(waveNumber, partySizeOrOpts = 1) {
  const w = normalizeWaveNumber(waveNumber);
  const partySize = clampPartySize(partySizeOrOpts);
  const layout = getArenaLayoutForWave(w);
  const bloodMoonCycle = getBloodMoonCycleForWave(w);
  const maxConcurrent = 12 + (partySize - 1) * 3;
  const countMult = 1 + (partySize - 1) * 0.55;

  const blueprint =
    w <= 50
      ? HANDCRAFTED_WAVES_1_TO_50[w - 1]
      : buildEndlessBloodMoonBlueprint(w, partySize);

  const multiBossCount = blueprint.multiBossCount || 1;

  // Deterministic cumulative quota scaling for non-boss counts when partySize > 1
  let baseRegularCum = 0;
  let scaledRegularCum = 0;

  const scaledGroups = blueprint.groups.map((g, gIdx) => {
    const gate = VALID_GATES.includes(g.gate) ? g.gate : 'perimeter';
    const compiledSpawns = [];

    for (const rawItem of g.spawns) {
      const type = rawItem.type;
      if (!ARCHETYPE_DEFS[type]) {
        throw new Error(`Unknown archetype "${String(type)}" in wave ${w}`);
      }
      if (w <= 50 && !isArchetypeUnlockedAtWave(type, w)) {
        throw new Error(`Archetype "${type}" locked until wave ${ARCHETYPE_UNLOCK_WAVES[type]} (found in wave ${w})`);
      }

      const isWarden = WARDEN_SET.has(type);
      const isMajorBoss = BOSS_SET.has(type);
      const isBoss = isWarden || isMajorBoss;
      const elite = Boolean(rawItem.elite) && !isBoss && w >= ELITE_UNLOCK_WAVE;

      let count = Math.max(1, Math.floor(Number(rawItem.count) || 1));
      if (type === 'midboss_sentinels') {
        // enemies.js spawns the synchronized beta sentinel partner automatically
        count = 1;
      } else if (!isBoss && partySize > 1) {
        baseRegularCum += count;
        const nextScaledCum = Math.round(baseRegularCum * countMult);
        count = Math.max(1, nextScaledCum - scaledRegularCum);
        scaledRegularCum += count;
      }

      const hpMult = computeWaveHpMult(w, type, partySize, { multiBossCount });

      compiledSpawns.push({
        type,
        count,
        elite,
        hpMult,
        isBoss,
        isWarden,
        isMajorBoss,
        gate,
        partySize,
        ignoreWaveScale: true,
        partyHpApplied: true
      });
    }

    return {
      delay: gIdx === 0 ? 0.15 : g.delay,
      whenAliveAtMost: gIdx === 0 ? null : g.whenAliveAtMost ?? 2,
      gate,
      spawns: compiledSpawns
    };
  });

  // Cap single-group burst counts cleanly across sub-waves so maxConcurrent is never exceeded
  const burstCappedGroups = [];
  const fallbackGates = ['pincer_ew', 'pincer_ns', 'corners', 'perimeter'];

  for (let i = 0; i < scaledGroups.length; i++) {
    const src = scaledGroups[i];
    let pendingSpawns = src.spawns.map((sp) => ({ ...sp }));
    let subPulse = 0;

    while (pendingSpawns.length > 0) {
      const isFirstWaveGroup = burstCappedGroups.length === 0;
      const threshold = isFirstWaveGroup ? null : subPulse === 0 ? src.whenAliveAtMost ?? 2 : 3;
      const groupCap = isFirstWaveGroup
        ? maxConcurrent
        : Math.max(6, maxConcurrent - (threshold || 0));

      let usedFootprint = 0;
      const currentBatch = [];
      const overflowBatch = [];

      for (const sp of pendingSpawns) {
        const unitStep = sp.type === 'midboss_sentinels' ? 2 : 1;
        if (sp.isBoss) {
          // Always keep boss/warden anchors intact in their scheduled group
          currentBatch.push(sp);
          usedFootprint += getUnitHostileFootprint(sp.type, sp.count);
          continue;
        }

        const remainingRoom = Math.max(0, Math.floor((groupCap - usedFootprint) / unitStep));
        if (remainingRoom >= sp.count) {
          currentBatch.push(sp);
          usedFootprint += sp.count * unitStep;
        } else if (remainingRoom > 0) {
          currentBatch.push({ ...sp, count: remainingRoom });
          overflowBatch.push({ ...sp, count: sp.count - remainingRoom });
          usedFootprint += remainingRoom * unitStep;
        } else if (currentBatch.length === 0) {
          currentBatch.push({ ...sp, count: 1 });
          if (sp.count > 1) {
            overflowBatch.push({ ...sp, count: sp.count - 1 });
          }
          usedFootprint += unitStep;
        } else {
          overflowBatch.push(sp);
        }
      }

      const prevDelay =
        burstCappedGroups.length > 0
          ? burstCappedGroups[burstCappedGroups.length - 1].delay
          : 0;
      const effectiveDelay = isFirstWaveGroup
        ? 0.15
        : subPulse === 0
        ? Math.max(src.delay, prevDelay + 2.4)
        : prevDelay + 3.4;
      const effectiveGate =
        subPulse === 0
          ? src.gate
          : fallbackGates[(burstCappedGroups.length + w) % fallbackGates.length];

      for (const item of currentBatch) {
        item.gate = effectiveGate;
      }

      burstCappedGroups.push({
        delay: effectiveDelay,
        whenAliveAtMost: threshold,
        gate: effectiveGate,
        spawns: currentBatch
      });

      pendingSpawns = overflowBatch;
      subPulse++;
    }
  }

  const finalGroups = burstCappedGroups.map((g, idx) => finalizeSubWaveGroup(g, idx));

  const waveDef = {
    waveNumber: w,
    waveIndex: w - 1,
    partySize,
    title: blueprint.title,
    milestone: blueprint.milestone,
    isWardenWave: blueprint.milestone === 'warden',
    isBossWave: blueprint.milestone === 'boss',
    spotlightUnlock: blueprint.spotlightUnlock || null,
    spotlight: blueprint.spotlight || null,
    arenaIndex: layout.index,
    arenaId: layout.id,
    arenaName: layout.name,
    bloodMoonCycle,
    maxConcurrent,
    groups: finalGroups,
    totalHostiles: 0
  };

  waveDef.totalHostiles = countWaveDefinitionHostiles(waveDef);
  return waveDef;
}

export function buildWaveForIndex(waveIndex, partySizeOrOpts = 1) {
  const idx = Math.max(0, Math.floor(Number(waveIndex) || 0));
  return buildWaveDefinition(idx + 1, partySizeOrOpts);
}

export function countWaveDefinitionHostiles(waveDef) {
  if (!waveDef || !Array.isArray(waveDef.groups)) return 0;
  let total = 0;

  for (const g of waveDef.groups) {
    if (!g || typeof g !== 'object') continue;
    if (Array.isArray(g.spawns)) {
      for (const sp of g.spawns) {
        if (!sp || !sp.count || sp.count <= 0) continue;
        total += getUnitHostileFootprint(sp.type, sp.count);
      }
    } else {
      for (const id of [...ENEMY_IDS, ...WARDEN_IDS, ...BOSS_IDS]) {
        const c = Number(g[id] || 0);
        if (c > 0) total += getUnitHostileFootprint(id, c);
      }
    }
  }

  return total;
}

// ----------------------------------------------------------------------------
// 7. TACTICAL GATE SPAWN POSITIONING & WAVE-CLEAR TRANSITION HELPERS
// ----------------------------------------------------------------------------
const SPAWN_WALL_INSET = 46;
const SPAWN_PILLAR_CLEARANCE = 30;
const SPAWN_PLAYER_MIN_DIST = 235;

function getActiveLivingPlayers(players) {
  if (!Array.isArray(players)) return [];
  return players.filter(
    (p) =>
      Boolean(
        p &&
          typeof p === 'object' &&
          !p.downed &&
          (p.hp === undefined || p.hp > 0) &&
          Number.isFinite(p.x) &&
          Number.isFinite(p.y)
      )
  );
}

function minDistanceToPlayers(x, y, livingPlayers) {
  if (livingPlayers.length === 0) return Infinity;
  let best = Infinity;
  for (const pl of livingPlayers) {
    const d = Math.hypot(x - pl.x, y - pl.y);
    if (d < best) best = d;
  }
  return best;
}

function isClearOfAllPillars(x, y, pillars) {
  for (const pil of pillars) {
    if (Math.hypot(x - pil.x, y - pil.y) < pil.r + SPAWN_PILLAR_CLEARANCE - 1e-5) {
      return false;
    }
  }
  return true;
}

function sanitizeSpawnCandidate(rawX, rawY, minX, maxX, minY, maxY, pillars) {
  let x = clamp(rawX, minX, maxX);
  let y = clamp(rawY, minY, maxY);

  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const pil of pillars) {
      const req = pil.r + SPAWN_PILLAR_CLEARANCE;
      const dx = x - pil.x;
      const dy = y - pil.y;
      const d = Math.hypot(dx, dy);
      if (d < req) {
        const nx = d < 0.01 ? 0 : dx / d;
        const ny = d < 0.01 ? 1 : dy / d;
        x = clamp(pil.x + nx * (req + 2), minX, maxX);
        y = clamp(pil.y + ny * (req + 2), minY, maxY);
        moved = true;
      }
    }
    if (!moved) break;
  }

  return {
    x: clamp(Math.round(x), minX, maxX),
    y: clamp(Math.round(y), minY, maxY)
  };
}

function computePrimaryGatePoint(gate, idx, total, minX, maxX, minY, maxY, cx, cy) {
  const t = (idx + 0.5) / total;
  const spanMinX = minX + 54;
  const spanMaxX = maxX - 54;
  const spanMinY = minY + 46;
  const spanMaxY = maxY - 46;

  switch (gate) {
    case 'north': {
      const gateMinX = Math.max(spanMinX, cx - 280);
      const gateMaxX = Math.min(spanMaxX, cx + 280);
      return { x: lerp(gateMinX, gateMaxX, t), y: minY + 4 };
    }
    case 'south': {
      const gateMinX = Math.max(spanMinX, cx - 280);
      const gateMaxX = Math.min(spanMaxX, cx + 280);
      return { x: lerp(gateMinX, gateMaxX, t), y: maxY - 4 };
    }
    case 'west':
      return { x: minX + 4, y: lerp(spanMinY, spanMaxY, t) };
    case 'east':
      return { x: maxX - 4, y: lerp(spanMinY, spanMaxY, t) };
    case 'pincer_ew': {
      const isEast = idx % 2 === 1;
      const sideIdx = Math.floor(idx / 2);
      const sideTotal = Math.max(1, Math.ceil((total - (isEast ? 1 : 0)) / 2));
      const st = (sideIdx + 0.5) / sideTotal;
      return {
        x: isEast ? maxX - 4 : minX + 4,
        y: lerp(spanMinY, spanMaxY, st)
      };
    }
    case 'pincer_ns': {
      const isSouth = idx % 2 === 1;
      const sideIdx = Math.floor(idx / 2);
      const sideTotal = Math.max(1, Math.ceil((total - (isSouth ? 1 : 0)) / 2));
      const st = (sideIdx + 0.5) / sideTotal;
      return {
        x: lerp(spanMinX, spanMaxX, st),
        y: isSouth ? maxY - 4 : minY + 4
      };
    }
    case 'corners': {
      const cornerIdx = idx % 4;
      const tier = Math.floor(idx / 4);
      const shift = tier * 38;
      if (cornerIdx === 0) return { x: minX + 18 + shift, y: minY + 18 };
      if (cornerIdx === 1) return { x: maxX - 18 - shift, y: minY + 18 };
      if (cornerIdx === 2) return { x: maxX - 18 - shift, y: maxY - 18 };
      return { x: minX + 18 + shift, y: maxY - 18 };
    }
    default: {
      // 'perimeter' — spread evenly across all 4 walls
      const wall = idx % 4;
      const sideIdx = Math.floor(idx / 4);
      const sideTotal = Math.max(1, Math.ceil((total - wall) / 4));
      const st = (sideIdx + 0.5) / sideTotal;
      if (wall === 0) return { x: lerp(spanMinX, spanMaxX, st), y: minY + 4 };
      if (wall === 1) return { x: maxX - 4, y: lerp(spanMinY, spanMaxY, st) };
      if (wall === 2) return { x: lerp(spanMinX, spanMaxX, st), y: maxY - 4 };
      return { x: minX + 4, y: lerp(spanMinY, spanMaxY, st) };
    }
  }
}

export function pickGateSpawnPosition(
  gate,
  slotIndex = 0,
  slotTotal = 1,
  arena = ARENA_LAYOUTS[0],
  players = [],
  preferBossSpot = false
) {
  const effArena = arena && typeof arena === 'object' ? arena : ARENA_LAYOUTS[0];
  const w = effArena.w || ARENA_WIDTH;
  const h = effArena.h || ARENA_HEIGHT;
  const wallPad = effArena.wallPad ?? ARENA_WALL_PAD;
  const pillars = Array.isArray(effArena.pillars) ? effArena.pillars : ARENA_LAYOUTS[0].pillars;

  const minX = wallPad + SPAWN_WALL_INSET;
  const maxX = w - wallPad - SPAWN_WALL_INSET;
  const minY = wallPad + SPAWN_WALL_INSET;
  const maxY = h - wallPad - SPAWN_WALL_INSET;
  const cx = w * 0.5;
  const cy = h * 0.5;

  const idx = Math.max(0, Math.floor(Number(slotIndex) || 0));
  const total = Math.max(1, Math.floor(Number(slotTotal) || 1));
  const livingPlayers = getActiveLivingPlayers(players);

  const candidates = [];

  if (preferBossSpot || gate === 'boss') {
    const spread = (idx - (total - 1) * 0.5) * 96;
    const bossAnchors = [
      { x: cx + spread, y: minY + 68 },
      { x: cx + spread, y: maxY - 68 },
      { x: minX + 84, y: cy + spread * 0.75 },
      { x: maxX - 84, y: cy + spread * 0.75 },
      { x: minX + 56, y: minY + 56 },
      { x: maxX - 56, y: minY + 56 },
      { x: maxX - 56, y: maxY - 56 },
      { x: minX + 56, y: maxY - 56 }
    ];
    bossAnchors.sort(
      (a, b) =>
        minDistanceToPlayers(b.x, b.y, livingPlayers) -
        minDistanceToPlayers(a.x, a.y, livingPlayers)
    );
    for (const anchor of bossAnchors) {
      candidates.push(anchor);
    }
  } else {
    candidates.push(computePrimaryGatePoint(gate, idx, total, minX, maxX, minY, maxY, cx, cy));
  }

  // Add 32 deterministic perimeter fallback candidates so we always find a clean >=235px spot
  const primary = candidates[0];
  const fallbackPool = [];
  const samplesPerWall = 8;
  for (let i = 0; i < samplesPerWall; i++) {
    const ft = (i + 0.5) / samplesPerWall;
    fallbackPool.push({ x: lerp(minX + 12, maxX - 12, ft), y: minY + 6 });
    fallbackPool.push({ x: lerp(minX + 12, maxX - 12, ft), y: maxY - 6 });
    fallbackPool.push({ x: minX + 6, y: lerp(minY + 12, maxY - 12, ft) });
    fallbackPool.push({ x: maxX - 6, y: lerp(minY + 12, maxY - 12, ft) });
  }
  fallbackPool.sort(
    (a, b) =>
      Math.hypot(a.x - primary.x, a.y - primary.y) -
      Math.hypot(b.x - primary.x, b.y - primary.y)
  );
  for (const fb of fallbackPool) {
    candidates.push(fb);
  }

  let bestFallback = null;
  let bestFallbackPlayerDist = -1;

  for (const rawCand of candidates) {
    const pt = sanitizeSpawnCandidate(rawCand.x, rawCand.y, minX, maxX, minY, maxY, pillars);
    if (!isClearOfAllPillars(pt.x, pt.y, pillars)) continue;

    const pDist = minDistanceToPlayers(pt.x, pt.y, livingPlayers);
    if (pDist >= SPAWN_PLAYER_MIN_DIST) {
      return pt;
    }
    if (pDist > bestFallbackPlayerDist) {
      bestFallbackPlayerDist = pDist;
      bestFallback = pt;
    }
  }

  if (bestFallback) {
    return bestFallback;
  }

  return sanitizeSpawnCandidate(minX + 24, minY + 24, minX, maxX, minY, maxY, pillars);
}

export function summarizeWaveRoleMix(waveNumber, partySizeOrOpts = 1) {
  const def = buildWaveDefinition(waveNumber, partySizeOrOpts);
  const roles = {};
  for (const r of ENEMY_ROLES) roles[r] = 0;
  let wardens = 0;
  let bosses = 0;
  const archetypes = {};
  for (const g of def.groups) {
    for (const sp of g.spawns || []) {
      const c = sp.count || 0;
      if (c <= 0) continue;
      archetypes[sp.type] = (archetypes[sp.type] || 0) + c;
      if (sp.isMajorBoss) bosses += c;
      else if (sp.isWarden) wardens += sp.type === 'midboss_sentinels' ? c * 2 : c;
      else {
        const r = getEnemyRole(sp.type);
        if (r && roles[r] !== undefined) roles[r] += c;
      }
    }
  }
  return {
    waveNumber: def.waveNumber,
    title: def.title,
    milestone: def.milestone,
    arenaName: def.arenaName,
    totalHostiles: def.totalHostiles,
    roles,
    wardens,
    bosses,
    archetypes
  };
}

export function handleWaveClearTransition(ectx, nextWaveNumber) {
  const safeCtx = ectx && typeof ectx === 'object' ? ectx : { state: { players: [], pickups: [] } };
  // 1. Respawn any still-downed connected teammates at 30% Max HP before auto-awarding persistent boss drops!
  const revivedPlayers = respawnDownedPlayersOnWaveClear(safeCtx);
  // 2. Auto-award uncollected persistent boss Vials (+25 HP) and Crimson Hearts (100 HP / >=85% +10 Max HP Mastery) to their owners
  const collectedDrops = autoCollectPersistentDrops(safeCtx);

  const stateObj = safeCtx.state && typeof safeCtx.state === 'object' ? safeCtx.state : safeCtx;
  stateObj._bossDropWaveLedger = null;
  const players = Array.isArray(stateObj.players) ? stateObj.players : [];
  const extraEntities = [];
  if (Array.isArray(stateObj.pickups)) {
    for (const pk of stateObj.pickups) {
      if (pk && !pk.collected) extraEntities.push(pk);
    }
  }
  if (Array.isArray(stateObj.enemies)) {
    for (const en of stateObj.enemies) {
      if (en && !en.dead) extraEntities.push(en);
    }
  }

  const primaryArena =
    safeCtx.arena ||
    safeCtx.raw?.arena ||
    stateObj.arena || {
      w: ARENA_WIDTH,
      h: ARENA_HEIGHT,
      wallPad: ARENA_WALL_PAD,
      pillars: []
    };

  const primaryRes = applyArenaLayoutForWave(primaryArena, players, nextWaveNumber, extraEntities);
  let arenaChanged = primaryRes.changed;

  // Keep raw/state arena references synchronized when ectx comes from normalizeCtx(...)
  if (safeCtx.raw?.arena && safeCtx.raw.arena !== primaryArena) {
    const rawRes = applyArenaLayoutForWave(safeCtx.raw.arena, players, nextWaveNumber, extraEntities);
    arenaChanged = arenaChanged || rawRes.changed;
  }
  if (stateObj.arena && stateObj.arena !== primaryArena && stateObj.arena !== safeCtx.raw?.arena) {
    const stateRes = applyArenaLayoutForWave(stateObj.arena, players, nextWaveNumber, extraEntities);
    arenaChanged = arenaChanged || stateRes.changed;
  }

  return {
    revivedPlayers,
    collectedDrops,
    layout: primaryRes.layout,
    arenaChanged
  };
}
