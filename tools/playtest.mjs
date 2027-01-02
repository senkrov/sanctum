#!/usr/bin/env node
/* ============================================================================
 * SANCTUM — Deterministic Headless Waves 1–20 Playtest Harness (tools/playtest.mjs)
 * Zero-dependency Node ES Module using live game modules:
 *   - public/enemies.js
 *   - public/waves.js
 *   - public/projectiles.js
 *
 * Extends tools/bossbench.mjs physics with:
 *   - Full Waves 1–20 Wave Director (pendingGroups, spawnRifts, sustain pickups,
 *     2P Crimson Revival Ring, handleWaveClearTransition, arena layout rotation).
 *   - Seeded bots with independent Mulberry32 PRNGs (zero perturbation to sim RNG):
 *       * spam: stands completely still, holds/taps attack at max rate.
 *       * competent: imperfect reaction time (150–250ms, randomized per seed),
 *         4–5 frame steering cadence, ~20–30% mistimed parries / misses,
 *         human aim scatter, 2P target/flank spread & ally revive AI.
 *   - Modes: competent_solo, competent_2p, spam_solo across 3 seeds by default.
 *   - Optional: --shots <dir> captures waves 5, 12, 18 via headless Chrome
 *     against http://127.0.0.1:8812/.
 * ============================================================================ */

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

import {
  TAU,
  BOSS_IDS,
  WARDEN_IDS,
  seedEnemyRng,
  normalizeCtx,
  spawnEnemy,
  updateEnemiesSystem,
  updateDownedPlayersAndRevives,
  evaluateEnemyDamageModifiers,
  checkAndTriggerBossPhaseTransition,
  isBossInvulnerable,
  moveAndSlideEntity,
  resolveArenaBoundsAndPillars,
  collectSustainPickup,
  canPlayerCollectPickup,
  getMeleeAttackShape,
  isEntityInMeleeAttackShape,
  isEntityInOrientedBox,
  isEntityInCone,
  isEntityInCircle,
  isEntityInRing
} from '../public/enemies.js';
import {
  applyArenaLayoutForWave,
  buildWaveDefinition,
  pickGateSpawnPosition,
  handleWaveClearTransition
} from '../public/waves.js';
import {
  isProjectileParryable,
  applyPlayerStatusEffect,
  getPlayerSlowMult,
  clearPlayerStatusEffects
} from '../public/projectiles.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const normAngle = (a) => {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
};

// Exact PLAYER_BLADE combat parameters mirrored 1:1 from public/game.js
const PLAYER_BLADE = Object.freeze({
  sprintSpeed: 338,
  comboWindow: 0.56,
  earlyChainRemain: 0.024,
  comboStages: [
    { stage: 1, dmg: 22, reach: 62, halfArc: 1.08, kb: 105, stepPx: 7, active: 0.056, recover: 0.048, finisher: false },
    { stage: 2, dmg: 25, reach: 65, halfArc: 1.12, kb: 120, stepPx: 8, active: 0.056, recover: 0.048, finisher: false },
    { stage: 3, dmg: 44, reach: 74, halfArc: 1.24, kb: 220, stepPx: 13, active: 0.078, recover: 0.076, finisher: true }
  ],
  iaijutsu: {
    minChargeTime: 0.14,
    fullChargeTime: 0.88,
    shieldPierceRatio: 0.35,
    minDistance: 105,
    maxDistance: 310,
    minDuration: 0.082,
    maxDuration: 0.128,
    minDmg: 38,
    maxDmg: 72,
    minKb: 180,
    maxKb: 275,
    minCorridorHalfW: 28,
    maxCorridorHalfW: 36,
    minIframes: 0.14,
    maxIframes: 0.22,
    recover: 0.062
  }
});

const PARRY_WINDOW_SEC = 6 / 60; // Exact 6-frame Perfect Parry window (0.100s)
const PARRY_WHIFF_RECOVERY = 0.34;
const DT = 1 / 60;
const DEFAULT_SEEDS = [20270101, 20270202, 20270303];
const MAX_WAVE_SECONDS = 240;
const TARGET_MAX_WAVE_SECONDS = 180;
const BASE_URL = process.env.SANCTUM_URL || 'http://127.0.0.1:8812/';
const CHROME_PATH = '/usr/bin/google-chrome-stable';

const BOSS_SET = new Set(BOSS_IDS);
const WARDEN_SET = new Set(WARDEN_IDS);

function makeBotRng(seed, salt = 0) {
  let s = ((Math.trunc(Number(seed) || 1) + Math.imul(salt + 1, 0x9e3779b1)) >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function distToSegment(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return Math.hypot(px - x0, py - y0);
  const t = clamp(((px - x0) * dx + (py - y0) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t));
}

function createBotProfile(botKind, seed, slot) {
  const rng = makeBotRng(seed, slot * 131 + (botKind === 'spam' ? 999 : 17));
  if (botKind === 'spam') {
    return { kind: 'spam', rng, reactionSec: 0, mistakeRate: 0 };
  }
  const reactionSec = 0.15 + rng() * 0.10; // 150–250ms per seed
  const mistakeRate = 0.22 + rng() * 0.06; // 22–28% mistimed parries / misses
  const decideEvery = 4 + (rng() < 0.5 ? 0 : 1); // 4–5 frames (~67–83ms)
  return {
    kind: 'competent',
    rng,
    reactionSec,
    mistakeRate,
    decideEvery,
    frameCounter: slot * 2,
    threatSeen: new Map(), // key -> { seenAt, mistake, extraDelay, aimJitter }
    enemyAtkSeen: new WeakMap(), // enemy -> { family, key, seq }
    atkSeq: 0,
    lastCmd: { moveX: 0, moveY: 0, aimAngle: -Math.PI * 0.5, dashAngle: 0 },
    swingMissCooldown: 0,
    forcedEarlyParryTimer: 0
  };
}

function makePlayer(slot, partySize) {
  const spread = partySize === 1 ? 0 : slot === 0 ? -56 : 56;
  return {
    id: `sim_p${slot + 1}`,
    slot,
    connected: true,
    isRemote: false,
    x: 720 + spread,
    y: 560,
    vx: 0,
    vy: 0,
    moveVelX: 0,
    moveVelY: 0,
    radius: 14,
    bulletRadius: 9,
    hp: 100,
    maxHp: 100,
    hpTrail: 100,
    downed: false,
    reviveProgress: 0,
    reviveRescuers: 0,
    iframes: 0,
    hurtFlash: 0,
    dashStamina: 3,
    maxDash: 3,
    dashTimer: 0,
    dashDirX: 1,
    dashDirY: 0,
    shieldActive: false,
    shieldEndurance: 100,
    maxShieldEndurance: 100,
    shieldPowerWindow: 0,
    shieldLockoutTimer: 0,
    parryRecovery: 0,
    parryAttemptOpen: false,
    empowered: false,
    slowTimer: 0,
    slowMaxTimer: 0,
    slowMult: 1.0,
    poisonTimer: 0,
    poisonMaxTimer: 0,
    poisonTickAccum: 0,
    aimAngle: -Math.PI * 0.5,
    lastMoveAngle: -Math.PI * 0.5,
    attackState: 'none',
    attackKind: 'none',
    attackAngle: -Math.PI * 0.5,
    stateTimer: 0,
    comboStep: 0,
    comboStage: 1,
    comboResetTimer: 0,
    iaijutsuCharge: 0,
    hitSet: new Set(),
    damageTakenTotal: 0,
    waveDamageTaken: 0,
    waveDeaths: 0,
    hitLog: []
  };
}

function createCampaignWorld(partySize = 1, botKind = 'competent', seed = DEFAULT_SEEDS[0]) {
  const arena = { w: 1440, h: 920, wallPad: 56, pillars: [] };
  const players = [];
  const bots = [];
  for (let s = 0; s < partySize; s++) {
    players.push(makePlayer(s, partySize));
    bots.push(createBotProfile(botKind, seed, s));
  }

  // IMPORTANT: Do NOT set state.mode, ctx.atlas, or ctx.ui so updateEnemiesSystem
  // automatically runs updateHeadlessBallistics (mortars, hazards, DOT, projs, rifts).
  const state = {
    time: 0,
    waveIndex: 0,
    waveClock: 0,
    partySize,
    kills: 0,
    arena,
    players,
    enemies: [],
    pendingGroups: [],
    spawnRifts: [],
    pickups: [],
    projectiles: [],
    mortars: [],
    hazardZones: [],
    shockwaves: [],
    blinkTrails: [],
    slashArcs: [],
    particles: [],
    floatingTexts: [],
    immunePings: [],
    enemyArenaEffects: [],
    miasmaWaves: []
  };

  seedEnemyRng(state, seed);

  let currentWaveStats = null;
  let ctxRef = null;

  const damageEnemySim = (enemy, rawDamage, knockback, hitAngle, options = {}) => {
    if (!enemy || enemy.dead) return { applied: 0, mod: null };
    const mod = evaluateEnemyDamageModifiers(ctxRef, enemy, rawDamage, hitAngle, options);
    const weight = enemy.weight || 1.0;
    const pushSpeed = ((knockback || 0) * mod.knockbackMult) / weight;
    enemy.vx = (enemy.vx || 0) + Math.cos(hitAngle) * pushSpeed;
    enemy.vy = (enemy.vy || 0) + Math.sin(hitAngle) * pushSpeed;

    if (mod.deflected || mod.finalDamage <= 0) {
      return { applied: 0, mod };
    }

    const dmg = mod.finalDamage;
    enemy.hp -= dmg;
    enemy.hurtFlash = 0.12;
    if (enemy.isBoss) {
      checkAndTriggerBossPhaseTransition(ctxRef, enemy);
    }
    if (enemy.hp <= 0) {
      ctxRef.killEnemy(enemy);
      if (enemy.isBoss && currentWaveStats && currentWaveStats.bossStartSec !== null) {
        const anyBossAlive = state.enemies.some((e) => e && !e.dead && e.isBoss);
        if (!anyBossAlive) {
          currentWaveStats.bossEndSec = state.time;
        }
      }
    }
    return { applied: dmg, mod };
  };

  const damagePlayerSim = (targetOrAmount, a1, a2, a3 = true, a4 = null) => {
    let pl = players[0];
    let amount = 0;
    let srcX = 0;
    let srcY = 0;
    let opts = {};
    if (targetOrAmount && typeof targetOrAmount === 'object') {
      pl = targetOrAmount;
      amount = Number(a1) || 0;
      srcX = Number(a2) || pl.x;
      srcY = Number(a3) || pl.y;
      opts = a4 && typeof a4 === 'object' ? a4 : { canParry: Boolean(a4) };
    } else {
      amount = Number(targetOrAmount) || 0;
      srcX = Number(a1) || pl.x;
      srcY = Number(a2) || pl.y;
      opts = a3 && typeof a3 === 'object' ? a3 : { canParry: Boolean(a3), attacker: a4 };
      if (opts.targetPlayer) pl = opts.targetPlayer;
    }
    if (!pl || pl.downed || pl.hp <= 0) return false;
    const unblockable = Boolean(opts?.unblockable);
    const canParry = opts?.canParry !== false && !unblockable;
    const canShield = opts?.canShield !== false && !unblockable;
    const attacker = opts?.attacker || null;

    if ((pl.dashTimer > 0 || pl.attackState === 'iaijutsu_dash') && pl.iframes > 0) {
      return false;
    }

    // Exact 6-frame Perfect Parry window: never reflect AND take damage
    if (canParry && pl.shieldActive && pl.shieldPowerWindow > 0) {
      pl.parryAttemptOpen = false;
      pl.shieldPowerWindow = 0;
      pl.empowered = true;
      pl.shieldEndurance = Math.min(pl.maxShieldEndurance, pl.shieldEndurance + 24);
      pl.dashStamina = Math.min(pl.maxDash, pl.dashStamina + 1.5);
      pl.iframes = Math.max(pl.iframes, 0.28);
      if (attacker && (!attacker.isBoss || (!isBossInvulnerable(attacker) && (attacker.staggerImmuneTimer || 0) <= 0))) {
        attacker.aiState = 'stagger';
        attacker.staggerTimer = attacker.isBoss ? 1.4 : 2.1;
        attacker.chainsLeft = 0;
        if (attacker.isBoss) attacker.staggerImmuneTimer = 2.6;
        attacker.parryable = false;
      }
      return false;
    }

    if (unblockable && pl.shieldActive) {
      pl.shieldActive = false;
      pl.shieldEndurance = 0;
      pl.shieldLockoutTimer = 4.0;
    } else if (canShield && pl.shieldActive && pl.shieldEndurance > 0) {
      if (pl.shieldEndurance < amount) {
        // Guard break: full hit lands!
        pl.shieldActive = false;
        pl.shieldEndurance = 0;
        pl.shieldLockoutTimer = 4.0;
      } else {
        pl.shieldEndurance = Math.max(0, pl.shieldEndurance - amount);
        if (pl.shieldEndurance <= 0) {
          pl.shieldActive = false;
          pl.shieldLockoutTimer = 4.0;
          pl.iframes = Math.max(pl.iframes, 0.25);
        }
        return false;
      }
    }

    if (pl.iframes > 0) return false;

    const finalDmg = Math.max(1, Math.round(amount));
    pl.damageTakenTotal += finalDmg;
    pl.waveDamageTaken += finalDmg;
    if (process.argv.includes('--diagnose') && pl.hitLog.length < 40) {
      pl.hitLog.push({
        t: Number(state.time.toFixed(2)),
        w: state.waveIndex + 1,
        dmg: finalDmg,
        src: attacker ? `${attacker.type}:${attacker.aiState}` : 'proj/hz'
      });
    }
    pl.hp = Math.max(0, pl.hp - finalDmg);
    pl.iframes = 0.22;
    pl.hurtFlash = 0.24;
    if (pl.hp > 0 && (opts?.effect === 'slow' || opts?.effect === 'poison')) {
      applyPlayerStatusEffect(pl, opts.effect, opts);
    }
    const kbAng = Math.atan2(pl.y - srcY, pl.x - srcX);
    const kbMag = finalDmg >= 45 ? 270 : 225;
    pl.vx += Math.cos(kbAng) * kbMag;
    pl.vy += Math.sin(kbAng) * kbMag;

    if (pl.hp <= 0) {
      pl.hp = 0;
      pl.downed = true;
      pl.waveDeaths++;
      pl.reviveProgress = 0;
      pl.reviveRescuers = 0;
      pl.shieldActive = false;
      pl.attackState = 'none';
      pl.dashTimer = 0;
      clearPlayerStatusEffects(pl);
    }
    return true;
  };

  ctxRef = normalizeCtx({
    state,
    arena,
    damageEnemy: damageEnemySim,
    damagePlayer: damagePlayerSim
  });

  const world = {
    state,
    arena,
    players,
    bots,
    partySize,
    seed,
    ctx: ctxRef,
    damageEnemySim,
    setWaveStats: (ws) => { currentWaveStats = ws; },
    getWaveStats: () => currentWaveStats
  };

  return world;
}

function expandGroupUnitSpecs(g, partySize) {
  const units = [];
  if (!g || !Array.isArray(g.spawns)) return units;
  for (const sp of g.spawns) {
    if (!sp || !sp.type) continue;
    const cnt = Math.max(0, Math.floor(Number(sp.count) || 0));
    const isBoss =
      sp.isBoss !== undefined
        ? Boolean(sp.isBoss)
        : BOSS_SET.has(sp.type) || WARDEN_SET.has(sp.type);
    for (let c = 0; c < cnt; c++) {
      units.push({
        type: sp.type,
        elite: Boolean(sp.elite) && !isBoss,
        hpMult: sp.hpMult ?? 1,
        isBoss,
        gate: sp.gate || g.gate || 'perimeter',
        partySize: sp.partySize ?? partySize,
        ignoreWaveScale: sp.ignoreWaveScale !== false,
        partyHpApplied: sp.partyHpApplied !== false
      });
    }
  }
  return units;
}

function beginWave(world, waveNumber) {
  const { state, arena, players, partySize } = world;
  state.waveIndex = waveNumber - 1;
  state.waveClock = 0;
  state.spawnRifts = [];
  state._bossDropWaveLedger = null;
  applyArenaLayoutForWave(arena, players, waveNumber, state.pickups);
  const def = buildWaveDefinition(waveNumber, partySize);
  state.currentWaveDef = def;
  state.currentWaveIsBoss = Boolean(def.isBossWave);
  state.currentWaveIsWarden = Boolean(def.isWardenWave);
  state.pendingGroups = def.groups.map((g, gIdx) => ({
    ...g,
    groupIndex: g.groupIndex ?? gIdx,
    spawned: false
  }));
  for (const pl of players) {
    pl.waveDamageTaken = 0;
    pl.waveDeaths = 0;
  }
  // Reset transient bot threat trackers for fresh wave
  for (const bot of world.bots) {
    if (bot.threatSeen) bot.threatSeen.clear();
  }
  const waveStats = {
    wave: waveNumber,
    milestone: def.milestone,
    isBossOrWarden: Boolean(def.isBossWave || def.isWardenWave),
    startSec: state.time,
    bossStartSec: null,
    bossEndSec: null
  };
  world.setWaveStats(waveStats);
  return def;
}

function tickWaveDirector(world, dt) {
  const { state, arena, players, ctx, partySize } = world;
  state.waveClock += dt;
  let unspawnedGroups = 0;

  for (let gIdx = 0; gIdx < state.pendingGroups.length; gIdx++) {
    const g = state.pendingGroups[gIdx];
    if (!g || g.spawned) continue;

    const groupIndex = g.groupIndex ?? gIdx;
    let activeHostilesOnField = 0;
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      if (e && !e.dead) activeHostilesOnField++;
    }
    for (let i = 0; i < state.spawnRifts.length; i++) {
      const r = state.spawnRifts[i];
      activeHostilesOnField += r && r.spawnSpec?.type === 'midboss_sentinels' ? 2 : 1;
    }

    const shouldTrigger =
      groupIndex === 0
        ? state.waveClock >= g.delay || activeHostilesOnField === 0
        : state.waveClock >= g.delay ||
          (state.waveClock >= 0.7 && activeHostilesOnField <= (g.whenAliveAtMost ?? 2)) ||
          activeHostilesOnField === 0;

    if (shouldTrigger) {
      g.spawned = true;
      const units = expandGroupUnitSpecs(g, partySize);
      const groupUnitTotal = Math.max(1, units.length);
      for (let slotIdx = 0; slotIdx < units.length; slotIdx++) {
        const sp = units[slotIdx];
        const pos = pickGateSpawnPosition(
          sp.gate || g.gate,
          slotIdx,
          groupUnitTotal,
          arena,
          players,
          sp.isBoss
        );
        if (groupIndex === 0) {
          const spawned = spawnEnemy(ctx, sp.type, pos, {
            elite: sp.elite,
            hpMult: sp.hpMult,
            partySize: sp.partySize,
            ignoreWaveScale: sp.ignoreWaveScale,
            partyHpApplied: sp.partyHpApplied
          });
          const ws = world.getWaveStats();
          if (spawned?.isBoss && ws && ws.bossStartSec === null) {
            ws.bossStartSec = state.time;
          }
        } else {
          state.spawnRifts.push({
            x: pos.x,
            y: pos.y,
            timer: 0.4,
            maxTimer: 0.4,
            spawnSpec: sp
          });
        }
      }
    } else {
      unspawnedGroups++;
    }
  }
  return unspawnedGroups;
}

function tickFloorPickups(world, dt) {
  const { state, arena, players, ctx } = world;
  const potPad = (arena.wallPad || 56) + 22;
  let pkWrite = 0;
  for (let i = 0; i < state.pickups.length; i++) {
    const p = state.pickups[i];
    if (!p || p.collected) continue;
    if (p.grace > 0) p.grace = Math.max(0, p.grace - dt);
    if ((p.z || 0) > 0 || (p.vz || 0) !== 0 || Math.abs(p.vx || 0) > 1 || Math.abs(p.vy || 0) > 1) {
      p.x = clamp(p.x + (p.vx || 0) * dt, potPad, arena.w - potPad);
      p.y = clamp(p.y + (p.vy || 0) * dt, potPad, arena.h - potPad);
      p.vz = (p.vz || 0) - 540 * dt;
      p.z = (p.z || 0) + p.vz * dt;
      if (p.z <= 0) {
        p.z = 0;
        if (Math.abs(p.vz) > 45 && (p.bounces || 0) < 2) {
          p.vz = -p.vz * 0.36;
          p.vx = (p.vx || 0) * 0.55;
          p.vy = (p.vy || 0) * 0.55;
          p.bounces = (p.bounces || 0) + 1;
        } else {
          p.vz = 0;
          p.vx = 0;
          p.vy = 0;
        }
      }
    }
    if (p.grace <= 0 && !p.collected) {
      for (const pl of players) {
        if (
          canPlayerCollectPickup(p, pl) &&
          Math.hypot(pl.x - p.x, pl.y - p.y) <= (pl.radius || 14) + 18
        ) {
          collectSustainPickup(ctx, p, pl);
          break;
        }
      }
    }
    if (!p.collected) state.pickups[pkWrite++] = p;
  }
  state.pickups.length = pkWrite;
}

function fireParryWaveSim(world, pl, angle) {
  if (!pl.empowered) return;
  pl.empowered = false;
  world.state.projectiles.push({
    kind: 'crimson_wave',
    tier: 'heavy',
    friendly: true,
    pierce: true,
    attacker: pl,
    ownerSlot: pl.slot,
    x: pl.x + Math.cos(angle) * 20,
    y: pl.y + Math.sin(angle) * 20,
    vx: Math.cos(angle) * 620,
    vy: Math.sin(angle) * 620,
    angle,
    radius: 22,
    damage: 62,
    knockback: 210,
    life: 0.72,
    maxLife: 0.72,
    hitIds: new Set()
  });
}

function stepPlayerPhysicsAndActions(world, pl, cmd, dt) {
  const { state, arena, damageEnemySim } = world;
  if (pl.downed || pl.hp <= 0) return;

  if (pl.iframes > 0) pl.iframes = Math.max(0, pl.iframes - dt);
  if (pl.hurtFlash > 0) pl.hurtFlash = Math.max(0, pl.hurtFlash - dt);
  if (pl.comboResetTimer > 0) pl.comboResetTimer = Math.max(0, pl.comboResetTimer - dt);
  if (pl.parryRecovery > 0) pl.parryRecovery = Math.max(0, pl.parryRecovery - dt);
  if (pl.shieldLockoutTimer > 0) pl.shieldLockoutTimer = Math.max(0, pl.shieldLockoutTimer - dt);

  pl.dashStamina = Math.min(pl.maxDash, pl.dashStamina + dt * 0.62);

  if (!pl.shieldActive && pl.shieldLockoutTimer <= 0) {
    pl.shieldEndurance = Math.min(pl.maxShieldEndurance, pl.shieldEndurance + dt * 20);
  }

  if (pl.shieldPowerWindow > 0) {
    pl.shieldPowerWindow = Math.max(0, pl.shieldPowerWindow - dt);
    if (pl.shieldPowerWindow <= 1e-6) {
      pl.shieldPowerWindow = 0;
      if (pl.parryAttemptOpen) {
        pl.parryAttemptOpen = false;
        pl.parryRecovery = Math.max(pl.parryRecovery, PARRY_WHIFF_RECOVERY);
      }
    }
  }

  if (typeof cmd.aimAngle === 'number') {
    pl.aimAngle = cmd.aimAngle;
  }

  // 1. Dash command (0-frame cancel)
  if (cmd.dash && pl.dashStamina >= 1 && pl.dashTimer <= 0) {
    pl.shieldActive = false;
    pl.shieldPowerWindow = 0;
    pl.dashStamina -= 1;
    pl.dashTimer = 0.18;
    pl.iframes = Math.max(pl.iframes, 0.22);
    pl.attackState = 'none';
    pl.iaijutsuCharge = 0;
    const dAng = typeof cmd.dashAngle === 'number' ? cmd.dashAngle : pl.lastMoveAngle;
    pl.dashDirX = Math.cos(dAng);
    pl.dashDirY = Math.sin(dAng);
  }

  // 2. Parry tap command (exact 6-frame window)
  if (
    cmd.parryTap &&
    pl.dashTimer <= 0 &&
    pl.shieldLockoutTimer <= 0 &&
    pl.parryRecovery <= 0 &&
    !pl.shieldActive
  ) {
    pl.attackState = 'none';
    pl.iaijutsuCharge = 0;
    pl.shieldActive = true;
    pl.shieldPowerWindow = PARRY_WINDOW_SEC;
    pl.parryAttemptOpen = true;
  } else if (!cmd.holdShield && pl.shieldActive && pl.shieldPowerWindow <= 0) {
    pl.shieldActive = false;
  }

  // 3. Charged Dash-Slash (Iaijutsu) vs Tap Combo Slash
  if (cmd.chargeSlash && pl.dashTimer <= 0 && !pl.shieldActive) {
    if (pl.attackState === 'none') {
      pl.attackState = 'iaijutsu_charge';
      pl.attackKind = 'iaijutsu_charge';
      pl.iaijutsuCharge = 0;
    }
    if (pl.attackState === 'iaijutsu_charge') {
      pl.iaijutsuCharge += dt;
      pl.attackAngle = pl.aimAngle;
    }
  } else if (pl.attackState === 'iaijutsu_charge') {
    const cfg = PLAYER_BLADE.iaijutsu;
    if (pl.iaijutsuCharge >= cfg.minChargeTime) {
      const ratio = clamp(
        (pl.iaijutsuCharge - cfg.minChargeTime) / (cfg.fullChargeTime - cfg.minChargeTime),
        0,
        1
      );
      const eased = 1 - Math.pow(1 - ratio, 1.22);
      pl.attackState = 'iaijutsu_dash';
      pl.attackKind = 'iaijutsu';
      pl.attackAngle = pl.aimAngle;
      pl.iaijutsuDashDist = Math.round(lerp(cfg.minDistance, cfg.maxDistance, eased));
      pl.iaijutsuDashDur = lerp(cfg.minDuration, cfg.maxDuration, ratio);
      pl.iaijutsuDashDmg = Math.round(lerp(cfg.minDmg, cfg.maxDmg, ratio));
      pl.iaijutsuDashKb = Math.round(lerp(cfg.minKb, cfg.maxKb, ratio));
      pl.iaijutsuCorridorW = Math.round(lerp(cfg.minCorridorHalfW, cfg.maxCorridorHalfW, ratio));
      pl.iaijutsuPierce = ratio >= cfg.shieldPierceRatio;
      pl.stateTimer = pl.iaijutsuDashDur;
      pl.iframes = Math.max(pl.iframes, lerp(cfg.minIframes, cfg.maxIframes, ratio));
      pl.hitSet.clear();
      fireParryWaveSim(world, pl, pl.attackAngle);
    } else {
      pl.attackState = 'none';
    }
    pl.iaijutsuCharge = 0;
  }

  if (cmd.tapSlash && pl.dashTimer <= 0) {
    const canEarly =
      pl.attackState === 'recover' &&
      pl.attackKind === 'combo' &&
      pl.stateTimer <= PLAYER_BLADE.earlyChainRemain;
    if (pl.attackState === 'none' || canEarly) {
      if (pl.shieldActive) {
        pl.shieldActive = false;
        pl.shieldPowerWindow = 0;
      }
      if (pl.comboResetTimer <= 0) pl.comboStep = 0;
      const stageIdx = clamp(pl.comboStep || 0, 0, 2);
      const stageCfg = PLAYER_BLADE.comboStages[stageIdx];
      pl.comboStage = stageCfg.stage;
      pl.attackKind = 'combo';
      pl.attackState = 'active';
      pl.attackAngle = pl.aimAngle;
      pl.stateTimer = stageCfg.active;
      pl.hitSet.clear();
      if (stageIdx + 1 >= 3) {
        pl.comboStep = 0;
        pl.comboResetTimer = 0;
      } else {
        pl.comboStep = stageIdx + 1;
        pl.comboResetTimer = PLAYER_BLADE.comboWindow;
      }

      if (!cmd.forbidBladeStep) {
        let stepDist = stageCfg.stepPx;
        const dirX = Math.cos(pl.attackAngle);
        const dirY = Math.sin(pl.attackAngle);
        for (const e of state.enemies) {
          if (!e || e.dead || (e.isBoss && (e.z || 0) > 28)) continue;
          const dx = e.x - pl.x;
          const dy = e.y - pl.y;
          const d = Math.hypot(dx, dy);
          if (d > 0.1 && (dx * dirX + dy * dirY) / d > 0.45) {
            const minStand = pl.radius + (e.radius || 15) + 2;
            if (d < minStand + stepDist) {
              stepDist = Math.min(stepDist, Math.max(1.5, d - minStand));
            }
          }
        }
        if (stepDist > 0.5) {
          moveAndSlideEntity(pl, dirX * stepDist, dirY * stepDist, arena);
        }
      }

      fireParryWaveSim(world, pl, pl.attackAngle);
    }
  }

  // 4. Active attack hitboxes
  if (pl.attackState === 'active' && pl.attackKind === 'combo') {
    const stageCfg = PLAYER_BLADE.comboStages[clamp((pl.comboStage || 1) - 1, 0, 2)];
    for (const e of state.enemies) {
      if (!e || e.dead || pl.hitSet.has(e)) continue;
      if (e.isBoss && (e.z || 0) > 28) continue;
      const dx = e.x - pl.x;
      const dy = e.y - pl.y;
      const dist = Math.hypot(dx, dy);
      if (dist > stageCfg.reach + (e.radius || 15)) continue;
      const diff = Math.abs(normAngle(Math.atan2(dy, dx) - pl.attackAngle));
      if (dist < (e.radius || 15) + pl.radius || diff <= stageCfg.halfArc) {
        pl.hitSet.add(e);
        damageEnemySim(e, stageCfg.dmg, stageCfg.kb, pl.attackAngle, {
          attacker: pl,
          finisher: stageCfg.finisher,
          heavy: stageCfg.finisher,
          srcX: pl.x,
          srcY: pl.y
        });
      }
    }
    pl.stateTimer -= dt;
    if (pl.stateTimer <= 0) {
      pl.attackState = 'recover';
      pl.stateTimer = stageCfg.recover;
    }
  } else if (pl.attackState === 'iaijutsu_dash') {
    const prevX = pl.x;
    const prevY = pl.y;
    const spd = pl.iaijutsuDashDist / Math.max(0.05, pl.iaijutsuDashDur);
    moveAndSlideEntity(
      pl,
      Math.cos(pl.attackAngle) * spd * dt,
      Math.sin(pl.attackAngle) * spd * dt,
      arena
    );
    for (const e of state.enemies) {
      if (!e || e.dead || pl.hitSet.has(e)) continue;
      if (e.isBoss && (e.z || 0) > 28) continue;
      if (distToSegment(e.x, e.y, prevX, prevY, pl.x, pl.y) <= (e.radius || 15) + pl.iaijutsuCorridorW) {
        pl.hitSet.add(e);
        damageEnemySim(e, pl.iaijutsuDashDmg, pl.iaijutsuDashKb, pl.attackAngle, {
          attacker: pl,
          finisher: true,
          heavy: true,
          pierceShield: pl.iaijutsuPierce,
          srcX: prevX,
          srcY: prevY
        });
      }
    }
    pl.stateTimer -= dt;
    if (pl.stateTimer <= 0) {
      pl.attackState = 'recover';
      pl.stateTimer = PLAYER_BLADE.iaijutsu.recover;
    }
  } else if (pl.attackState === 'recover') {
    pl.stateTimer -= dt;
    if (pl.stateTimer <= 0) {
      pl.attackState = 'none';
      pl.attackKind = 'none';
    }
  }

  // 5. Movement / dash integration
  if (pl.dashTimer > 0) {
    pl.dashTimer = Math.max(0, pl.dashTimer - dt);
    const dashSpeed = 835;
    moveAndSlideEntity(pl, pl.dashDirX * dashSpeed * dt, pl.dashDirY * dashSpeed * dt, arena);
  } else if (pl.attackState !== 'iaijutsu_dash') {
    const mx = Number(cmd.moveX) || 0;
    const my = Number(cmd.moveY) || 0;
    const mag = Math.hypot(mx, my);
    if (mag > 0.05) {
      const nx = mx / mag;
      const ny = my / mag;
      pl.lastMoveAngle = Math.atan2(ny, nx);
      const speedMult =
        (pl.shieldActive ? 0.45 : pl.attackState === 'iaijutsu_charge' ? 0.72 : 1.0) *
        getPlayerSlowMult(pl);
      const spd = PLAYER_BLADE.sprintSpeed * speedMult * Math.min(1, mag);
      moveAndSlideEntity(pl, nx * spd * dt, ny * spd * dt, arena);
    }
  }

  if (Math.abs(pl.vx) > 0.5 || Math.abs(pl.vy) > 0.5) {
    moveAndSlideEntity(pl, pl.vx * dt, pl.vy * dt, arena);
    const damp = Math.exp(-10.5 * dt);
    pl.vx *= damp;
    pl.vy *= damp;
  }
  resolveArenaBoundsAndPillars(pl, arena);
}

// ----------------------------------------------------------------------------
// BOT AI: Threat perception with realistic 150–250ms reaction time & ~22–28% mistakes
// ----------------------------------------------------------------------------
function getThreatRecord(bot, stateTime, key) {
  let rec = bot.threatSeen.get(key);
  if (!rec) {
    const mistake = bot.rng() < bot.mistakeRate;
    rec = {
      seenAt: stateTime,
      extraDelay: (bot.rng() - 0.5) * 0.04, // +/-20ms jitter around bot's reactionSec
      mistake,
      skipMarginalDash: bot.rng() < bot.mistakeRate * 0.85,
      aimJitter: (bot.rng() - 0.5) * 0.20 // +/-0.10 rad
    };
    bot.threatSeen.set(key, rec);
    if (bot.threatSeen.size > 400) {
      const firstKey = bot.threatSeen.keys().next().value;
      bot.threatSeen.delete(firstKey);
    }
  }
  return rec;
}

function isThreatPerceived(bot, stateTime, key) {
  const rec = getThreatRecord(bot, stateTime, key);
  return stateTime - rec.seenAt >= Math.max(0.08, bot.reactionSec + rec.extraDelay) ? rec : null;
}

function projKey(p) {
  if (!p._ptId) p._ptId = `${Math.round(p.x)}_${Math.round(p.y)}_${Math.round(p.vx || 0)}_${Math.round(p.vy || 0)}_${Math.round((p.life || 0) * 100)}`;
  return `p:${p._ptId}`;
}

function enemyAtkKey(bot, e) {
  const family = String(e.aiState || '').replace(/_(windup|strike|act|crouch|air)$/, '');
  const prev = bot.enemyAtkSeen.get(e);
  if (!prev || prev.family !== family || prev.step !== (e.meleeComboStep || 0)) {
    const rec = { family, step: e.meleeComboStep || 0, key: `e:${e.id}:${++bot.atkSeq}` };
    bot.enemyAtkSeen.set(e, rec);
    return rec.key;
  }
  return prev.key;
}

function evaluatePointDanger(world, bot, px, py, horizonSec = 0.34, ignoreReaction = false) {
  const { state, arena } = world;
  const pad = (arena.wallPad ?? 56) + 22;
  let danger = 0;

  if (px < pad + 26) danger += (pad + 26 - px) * 0.9;
  if (px > arena.w - pad - 26) danger += (px - (arena.w - pad - 26)) * 0.9;
  if (py < pad + 26) danger += (pad + 26 - py) * 0.9;
  if (py > arena.h - pad - 26) danger += (py - (arena.h - pad - 26)) * 0.9;

  for (const pil of arena.pillars) {
    const d = Math.hypot(px - pil.x, py - pil.y);
    if (d < pil.r + 22) danger += 120;
  }

  // 1. Projectiles
  for (const p of state.projectiles) {
    if (!p || p.dead || p.friendly) continue;
    if (!ignoreReaction && !isThreatPerceived(bot, state.time, projKey(p))) continue;
    const vx = p.vx || 0;
    const vy = p.vy || 0;
    const midX = p.x + vx * (horizonSec * 0.5);
    const midY = p.y + vy * (horizonSec * 0.5);
    const endX = p.x + vx * horizonSec;
    const endY = p.y + vy * horizonSec;
    const segD = Math.min(
      distToSegment(px, py, p.x, p.y, midX, midY),
      distToSegment(px, py, midX, midY, endX, endY)
    );
    const safeR = (p.radius || 10) + 28;
    if (segD < safeR) {
      const weight = p.unblockable ? 280 : (p.damage || 24) * 3.1;
      danger += weight * (1.42 - segD / safeR);
    }
  }

  // 2. Mortars & lingering hazard zones
  for (const m of state.mortars) {
    if (!m || m.done) continue;
    if (!m._ptId) m._ptId = `${Math.round(m.targetX)}_${Math.round(m.targetY)}_${Math.round((m.duration || 0) * 100)}`;
    if (!ignoreReaction && !isThreatPerceived(bot, state.time, `m:${m._ptId}`)) continue;
    const d = Math.hypot(px - m.targetX, py - m.targetY);
    const r = (m.blastRadius || 64) + 26;
    if (d < r) danger += 140 * (1.2 - d / r);
  }
  for (const hz of state.hazardZones) {
    if (!hz || hz.life <= 0) continue;
    const d = Math.hypot(px - hz.x, py - hz.y);
    if (d < hz.r + 16) danger += 95;
  }

  // 3. Shockwaves, miasma waves & arena effects
  for (const sw of state.shockwaves) {
    if (!sw || sw.friendly || sw.life <= 0) continue;
    const d = Math.hypot(px - sw.x, py - sw.y);
    const curR = sw.curR ?? sw.r ?? 30;
    const expSpeed = ((sw.maxR || 220) - (sw.r || 30)) / Math.max(0.15, sw.maxLife || 0.5);
    const nextR = curR + expSpeed * 0.22;
    if (d >= curR - 20 && d <= nextR + 24) {
      danger += 135;
    }
  }
  for (const mw of state.miasmaWaves) {
    if (!mw) continue;
    const d = Math.hypot(px - mw.x, py - mw.y);
    const halfT = (mw.thickness || 26) * 0.5 + 22;
    const nextR = (mw.r || 0) + (mw.speed || 185) * 0.24;
    if (d >= (mw.r || 0) - halfT && d <= nextR + halfT) {
      const angDiff = Math.abs(normAngle(Math.atan2(py - mw.y, px - mw.x) - (mw.angle || 0)));
      if (angDiff <= (mw.halfAngle || 0.95) + 0.35) danger += 160;
    }
  }
  for (const ef of state.enemyArenaEffects) {
    if (!ef) continue;
    if (ef.kind === 'chain_scorch_ring') {
      const d = Math.hypot(px - ef.ox, py - ef.oy);
      if (d >= ef.innerR - 14 && d <= ef.outerR + 16) danger += 85;
    } else if (ef.kind === 'tectonic_fissure' && !ef.erupted) {
      for (const off of ef.prongs || [0]) {
        if (isEntityInOrientedBox({ x: px, y: py, radius: 16 }, ef.ox, ef.oy, ef.angle + off, ef.length, ef.halfWidth + 14, 0)) {
          danger += 180;
        }
      }
    }
  }

  // 4. Enemy & Boss/Warden active melee & telegraph shapes
  const probe = { x: px, y: py, radius: 18 };
  for (const e of state.enemies) {
    if (!e || e.dead) continue;
    const d = Math.hypot(px - e.x, py - e.y);
    const st = String(e.aiState || '');

    if (d < (e.radius || 16) + 12) danger += 16;

    if (e.isBoss) {
      const isTele = st.includes('windup') || st.includes('strike') || st.includes('crouch') || st.includes('air') || st.endsWith('_act');
      if (isTele && !ignoreReaction && !isThreatPerceived(bot, state.time, enemyAtkKey(bot, e))) continue;
      const ax = e.anchorX ?? e.x;
      const ay = e.anchorY ?? e.y;
      const ox = e.telegraphLocked ? (e.lockX ?? e.x) : e.x;
      const oy = e.telegraphLocked ? (e.lockY ?? e.y) : e.y;

      if (st === 'cataclysm_windup') {
        if (isEntityInCircle(probe, ax, ay, 58)) danger += 380;
        for (let arm = 0; arm < 4; arm++) {
          if (isEntityInOrientedBox(probe, ax, ay, e.strikeAngle + (arm * TAU) / 4, 960, 44, 0)) {
            danger += 380;
          }
        }
      } else if (st === 'judgment_windup') {
        const axes = (e.phase || 1) >= 3 ? [e.strikeAngle, e.strikeAngle + Math.PI * 0.5] : [e.strikeAngle];
        for (const ang of axes) {
          if (isEntityInOrientedBox(probe, ax, ay, ang, 1100, 50, 1100)) danger += 380;
        }
      } else if (st === 'charge_windup' || st === 'charge_act') {
        if (isEntityInOrientedBox(probe, ox, oy, e.strikeAngle, 300, 52, 24)) danger += 235;
        if (isEntityInCone(probe, e.x, e.y, e.strikeAngle, 265, 0.62)) danger += 170;
      } else if (st === 'slam_windup' || st === 'slam_strike') {
        const swMax = (e.phase || 1) >= 2 ? 245 : 205;
        if (isEntityInCircle(probe, ox, oy, 118)) danger += 230;
        else if ((e.aiTimer || 0) <= 0.34 && isEntityInCircle(probe, ox, oy, swMax + 18)) danger += 165;
        if ((e.phase || 1) >= 2 && isEntityInCone(probe, ox, oy, e.strikeAngle, 250, 0.56)) danger += 165;
      } else if (st === 'leap_crouch' || st === 'leap_air') {
        const swMax = (e.phase || 1) >= 2 ? 270 : 225;
        if (isEntityInCircle(probe, e.leapTargetX, e.leapTargetY, 120)) danger += 245;
        else if (st === 'leap_air' && (e.aiTimer || 0) <= 0.36 && isEntityInCircle(probe, e.leapTargetX, e.leapTargetY, swMax + 16)) {
          danger += 170;
        }
      } else if (st === 'smash_windup' || st === 'smash_act') {
        const hx = ox + Math.cos(e.strikeAngle) * 44;
        const hy = oy + Math.sin(e.strikeAngle) * 44;
        if (isEntityInCircle(probe, hx, hy, 96)) danger += 235;
        if (isEntityInCone(probe, ox, oy, e.strikeAngle, 280, 0.68)) danger += 190;
      } else if (st === 'flurry_windup' || st === 'flurry_act' || st === 'lunge_windup' || st === 'lunge_act') {
        if (isEntityInCone(probe, ox, oy, e.strikeAngle, 275, 1.08)) danger += 240;
        if (d < 98) danger += 150;
      } else if (st === 'lattice_windup') {
        if (d < 155) danger += 145;
      } else if (st === 'wall_windup' || st === 'wall_act') {
        if (isEntityInOrientedBox(probe, ox, oy, e.strikeAngle, 340, 120, 0)) danger += 110;
      } else if (st === 'sweep_windup' || st === 'sweep_strike') {
        if (isEntityInCone(probe, ox, oy, e.strikeAngle, 165, 1.25)) danger += 200;
      }
    } else if (st.includes('windup') || st.includes('strike') || st.endsWith('_act')) {
      if (!ignoreReaction && !isThreatPerceived(bot, state.time, enemyAtkKey(bot, e))) continue;
      const shape = getMeleeAttackShape(e);
      if (shape && isEntityInMeleeAttackShape(probe, shape, null, 24)) {
        danger += 185;
      } else if (d < (e.type === 'knight' ? 140 : 95)) {
        danger += 95 * (1.2 - d / (e.type === 'knight' ? 140 : 95));
      }
    }
  }

  return danger;
}

function evaluatePathDanger(world, bot, x0, y0, x1, y1, horizonSec = 0.34, ignoreReaction = false) {
  const midD = evaluatePointDanger(world, bot, (x0 + x1) * 0.5, (y0 + y1) * 0.5, horizonSec * 0.65, ignoreReaction);
  const endD = evaluatePointDanger(world, bot, x1, y1, horizonSec, ignoreReaction);
  return endD + midD * 0.65;
}

function computeSpamBotCommand(world, pl) {
  const { state } = world;
  let aimTarget = null;
  let bestD = Infinity;
  for (const e of state.enemies) {
    if (!e || e.dead) continue;
    const d = Math.hypot(e.x - pl.x, e.y - pl.y);
    if (d < bestD) {
      bestD = d;
      aimTarget = e;
    }
  }
  const aimAngle = aimTarget ? Math.atan2(aimTarget.y - pl.y, aimTarget.x - pl.x) : pl.aimAngle;
  return {
    moveX: 0,
    moveY: 0,
    aimAngle,
    tapSlash: true,
    forbidBladeStep: true,
    chargeSlash: false,
    dash: false,
    parryTap: false,
    holdShield: false
  };
}

function computeCompetentBotCommand(world, pl, bot) {
  const { state, players, arena } = world;
  bot.frameCounter++;
  if (bot.swingMissCooldown > 0) bot.swingMissCooldown = Math.max(0, bot.swingMissCooldown - DT);

  // Check if a teammate is downed and needs revival
  let downedAlly = null;
  if (players.length > 1) {
    for (const other of players) {
      if (other && other !== pl && other.downed) {
        downedAlly = other;
        break;
      }
    }
  }

  // Pick combat target (2P splits attention slightly across living enemies)
  let target = null;
  let bestPriority = Infinity;
  for (const e of state.enemies) {
    if (!e || e.dead) continue;
    const d = Math.hypot(e.x - pl.x, e.y - pl.y);
    let score = d;
    if (e.isBoss && isBossInvulnerable(e)) score += 900;
    else if (e.isBoss) score += 80;
    if (e.type === 'chanter') score -= 180;
    else if (e.type === 'bomber' || e.type === 'crossbow') score -= 95;
    else if (e.type === 'acolyte') score -= 60;
    else if (e.type === 'wraith') score -= 30;
    if (players.length > 1 && pl.slot === 1 && state.enemies.length > 1) {
      const peer = players[0];
      if (peer && !peer.downed && Math.hypot(e.x - peer.x, e.y - peer.y) < 110) {
        score += 120; // Prefer fanning out onto second threat
      }
    }
    if (score < bestPriority) {
      bestPriority = score;
      target = e;
    }
  }

  const distToTarget = target ? Math.hypot(target.x - pl.x, target.y - pl.y) : 200;
  const rawAimAngle = target ? Math.atan2(target.y - pl.y, target.x - pl.x) : pl.aimAngle;
  const aimRec = target ? getThreatRecord(bot, state.time, `t:${target.id}`) : { aimJitter: 0 };
  const aimAngle = rawAimAngle + aimRec.aimJitter * 0.65;

  const isShieldFront = Boolean(
    target && (target.type === 'shieldbearer' || target.type === 'midboss_gatekeeper') &&
    target.aiState !== 'stagger'
  );
  const tgtInvuln = Boolean(target?.isBoss && isBossInvulnerable(target));
  const tgtSt = String(target?.aiState || '');
  const tgtDangerous = Boolean(tgtInvuln || tgtSt.includes('windup') || tgtSt.endsWith('_act'));

  // Special goal: revive downed teammate, collect safe potion when injured, or flank behind shielder
  let specialGoal = null;
  if (downedAlly) {
    const allyDanger = evaluatePointDanger(world, bot, downedAlly.x, downedAlly.y, 0.30, false);
    if (allyDanger < 110 || (downedAlly.reviveProgress || 0) > 0.45) {
      specialGoal = { x: downedAlly.x, y: downedAlly.y, isRevive: true };
    }
  }
  if (!specialGoal && pl.hp < pl.maxHp * 0.78 && state.pickups.length > 0) {
    let bestPk = null;
    let bestPkD = Infinity;
    for (const pk of state.pickups) {
      if (!pk || pk.collected || (pk.grace || 0) > 0) continue;
      if (!canPlayerCollectPickup(pk, pl)) continue;
      const d = Math.hypot(pk.x - pl.x, pk.y - pl.y);
      if (d < bestPkD && evaluatePointDanger(world, bot, pk.x, pk.y, 0.25, false) < 70) {
        bestPkD = d;
        bestPk = pk;
      }
    }
    if (bestPk) specialGoal = { x: bestPk.x, y: bestPk.y };
  }
  if (!specialGoal && isShieldFront && target && distToTarget < 190) {
    const rearAng = (target.guardAngle ?? 0) + Math.PI;
    specialGoal = {
      x: clamp(target.x + Math.cos(rearAng) * 58, 86, arena.w - 86),
      y: clamp(target.y + Math.sin(rearAng) * 58, 86, arena.h - 86)
    };
  }

  let desiredDist = 48;
  if (target?.isBoss) {
    if (tgtInvuln) desiredDist = 240;
    else if (tgtSt === 'recover' || tgtSt === 'stagger' || (target.punishTimer || 0) > 0) desiredDist = 46;
    else if (tgtDangerous) desiredDist = 195;
    else desiredDist = 54;
  } else if (tgtDangerous) {
    desiredDist = 115;
  }

  // Re-evaluate steering every 4–5 frames to avoid superhuman 60Hz micro-twitching
  const curDanger = evaluatePointDanger(world, bot, pl.x, pl.y, 0.34, false);
  let bestMx = bot.lastCmd.moveX;
  let bestMy = bot.lastCmd.moveY;
  const shouldDecide = bot.frameCounter % bot.decideEvery === 0 || curDanger >= 110;

  if (shouldDecide) {
    let bestScore = Infinity;
    const stepLook = PLAYER_BLADE.sprintSpeed * 0.20;
    for (let dirIdx = 0; dirIdx <= 16; dirIdx++) {
      if (dirIdx === 16 && curDanger > 22) continue;
      let ux = 0;
      let uy = 0;
      if (dirIdx < 16) {
        const a = (dirIdx * TAU) / 16;
        ux = Math.cos(a);
        uy = Math.sin(a);
      }
      const candX = pl.x + ux * stepLook;
      const candY = pl.y + uy * stepLook;
      let score = evaluatePathDanger(world, bot, pl.x, pl.y, candX, candY, 0.34, false);

      if (specialGoal) {
        score += Math.hypot(candX - specialGoal.x, candY - specialGoal.y) * (specialGoal.isRevive ? 0.85 : 0.58);
      } else if (target) {
        const d = Math.hypot(candX - target.x, candY - target.y);
        const w = desiredDist <= 58 ? 0.55 : 0.28;
        score += Math.abs(d - desiredDist) * w;
        const toT = Math.atan2(target.y - pl.y, target.x - pl.x);
        const sideSign = pl.slot % 2 === 0 ? 1 : -1;
        const tangX = -Math.sin(toT) * sideSign;
        const tangY = Math.cos(toT) * sideSign;
        score -= (ux * tangX + uy * tangY) * 6.5;
      } else if (arena) {
        score += Math.hypot(candX - arena.w * 0.5, candY - arena.h * 0.5) * 0.08;
      }
      // Small teammate spacing bias in 2P so bots don't stack on identical AoEs
      if (players.length > 1 && !specialGoal?.isRevive) {
        const peer = players[1 - pl.slot];
        if (peer && !peer.downed && Math.hypot(candX - peer.x, candY - peer.y) < 76) {
          score += 24;
        }
      }
      if (score < bestScore) {
        bestScore = score;
        bestMx = ux;
        bestMy = uy;
      }
    }
    bot.lastCmd.moveX = bestMx;
    bot.lastCmd.moveY = bestMy;
  }

  // Parry attempt with ~22–28% mistimed/missed parries (early whiff or skipped)
  let parryTap = false;
  if (
    pl.dashTimer <= 0 &&
    pl.shieldLockoutTimer <= 0 &&
    pl.parryRecovery <= 0 &&
    !pl.shieldActive &&
    !pl.empowered
  ) {
    for (const p of state.projectiles) {
      if (!p || p.dead || !isProjectileParryable(p)) continue;
      const rec = isThreatPerceived(bot, state.time, projKey(p));
      if (!rec) continue;
      const d = Math.hypot(pl.x - p.x, pl.y - p.y);
      const closing = ((pl.x - p.x) * (p.vx || 0) + (pl.y - p.y) * (p.vy || 0)) / Math.max(1, d);
      if (closing <= 70) continue;
      if (rec.mistake) {
        // Mistimed parry: fire way too early (expires into whiff recovery before impact)
        if (d <= 92 && d >= 62) {
          parryTap = true;
          break;
        }
      } else if (d <= 44 && d >= 14) {
        parryTap = true;
        break;
      }
    }
    if (!parryTap) {
      for (const e of state.enemies) {
        if (!e || e.dead || !e.parryable) continue;
        const st = String(e.aiState || '');
        if (!st.includes('windup')) continue;
        const rec = isThreatPerceived(bot, state.time, enemyAtkKey(bot, e));
        if (!rec) continue;
        const shape = getMeleeAttackShape(e);
        if (!shape || !isEntityInMeleeAttackShape(pl, shape, null, 20)) continue;
        const rem = e.aiTimer ?? 0.5;
        if (rec.mistake) {
          if (rem > 0.16 && rem <= 0.28) {
            parryTap = true;
            break;
          }
        } else if (rem > 0 && rem <= 0.085) {
          parryTap = true;
          break;
        }
      }
    }
  }

  // Emergency dash when danger crosses threshold (with occasional skipped marginal dash)
  let dash = false;
  let dashAngle = Math.atan2(bestMy, bestMx);
  if (!parryTap && pl.dashTimer <= 0 && pl.dashStamina >= 1 && curDanger >= 85) {
    const isMarginal = curDanger < 145;
    const skipDash = isMarginal && bot.rng() < bot.mistakeRate * 0.45;
    if (!skipDash) {
      let bestDashDanger = Infinity;
      for (let k = 0; k < 16; k++) {
        const a = (k * TAU) / 16;
        const dx = pl.x + Math.cos(a) * 145;
        const dy = pl.y + Math.sin(a) * 145;
        const ds = evaluatePointDanger(world, bot, dx, dy, 0.30, false);
        if (ds < bestDashDanger) {
          bestDashDanger = ds;
          dashAngle = a;
        }
      }
      if (bestDashDanger < curDanger * 0.78 || curDanger >= 135) {
        dash = true;
      }
    }
  }

  // Attack selection: tap combo in melee, charged dash-slash vs shielders or closing gaps
  const inMeleeReach = target && !tgtInvuln && distToTarget <= 72 + (target.radius || 16);
  const estLandX = pl.x + Math.cos(rawAimAngle) * Math.min(200, distToTarget + 32);
  const estLandY = pl.y + Math.sin(rawAimAngle) * Math.min(200, distToTarget + 32);
  const canChargePierce =
    target &&
    !tgtInvuln &&
    !tgtDangerous &&
    curDanger < 50 &&
    distToTarget > 84 &&
    distToTarget <= 215 &&
    (isShieldFront || (target.isBoss && (tgtSt === 'recover' || tgtSt === 'stagger'))) &&
    evaluatePathDanger(world, bot, pl.x, pl.y, estLandX, estLandY, 0.28, false) < 75;

  let chargeSlash = false;
  if (pl.attackState === 'iaijutsu_charge') {
    const needCharge = isShieldFront ? 0.46 : clamp((distToTarget - 95) / 210, 0.05, 0.45) * 0.74 + 0.14;
    const landSafe = evaluatePathDanger(world, bot, pl.x, pl.y, estLandX, estLandY, 0.26, false) < 95;
    chargeSlash = pl.iaijutsuCharge < needCharge && curDanger < 65 && landSafe;
  } else if (canChargePierce) {
    chargeSlash = true;
  }

  // Occasional slightly premature swing / miss chance
  let tapSlash = Boolean(!chargeSlash && !parryTap && inMeleeReach && curDanger < 125 && bot.swingMissCooldown <= 0);
  if (tapSlash && distToTarget > 56 + (target.radius || 16) && bot.rng() < bot.mistakeRate * 0.25) {
    tapSlash = false;
    bot.swingMissCooldown = 0.14;
  }

  return {
    moveX: bestMx,
    moveY: bestMy,
    aimAngle,
    tapSlash,
    chargeSlash,
    dash,
    dashAngle,
    parryTap,
    holdShield: false
  };
}

function runCampaign(mode, seed, maxWave = 20) {
  const partySize = mode === 'competent_2p' ? 2 : 1;
  const botKind = mode === 'spam_solo' ? 'spam' : 'competent';
  const world = createCampaignWorld(partySize, botKind, seed);
  const { state, players, bots, ctx } = world;
  const waveResults = [];
  let diedOnWave = null;
  let survivedAll = true;

  for (let w = 1; w <= maxWave; w++) {
    beginWave(world, w);
    const maxSteps = Math.ceil(MAX_WAVE_SECONDS / DT);
    let cleared = false;
    let clearTransitionLeft = -1;
    let waveElapsed = 0;

    for (let step = 0; step < maxSteps; step++) {
      state.time = Number((state.time + DT).toFixed(6));
      waveElapsed += DT;

      if (players.length > 1) {
        updateDownedPlayersAndRevives(ctx, DT);
      }

      tickFloorPickups(world, DT);
      const unspawnedGroups = tickWaveDirector(world, DT);

      for (let i = 0; i < players.length; i++) {
        const pl = players[i];
        if (pl.downed || pl.hp <= 0) continue;
        const cmd =
          botKind === 'spam'
            ? computeSpamBotCommand(world, pl)
            : computeCompetentBotCommand(world, pl, bots[i]);
        stepPlayerPhysicsAndActions(world, pl, cmd, DT);
      }

      updateEnemiesSystem(ctx, DT);

      // Update boss end time if boss died via hazard/mortar/poison/reflect
      const ws = world.getWaveStats();
      if (ws && ws.bossStartSec !== null && ws.bossEndSec === null) {
        const anyBossAlive = state.enemies.some((e) => e && !e.dead && e.isBoss);
        const anyBossRift = state.spawnRifts.some((r) => r?.spawnSpec?.isBoss);
        if (!anyBossAlive && !anyBossRift) {
          ws.bossEndSec = state.time;
        }
      }

      // Check party wipe
      const livingCount = players.filter((p) => !p.downed && p.hp > 0).length;
      if (livingCount === 0) {
        diedOnWave = w;
        survivedAll = false;
        break;
      }

      // Check wave clear
      let aliveEnemies = 0;
      for (let i = 0; i < state.enemies.length; i++) {
        const e = state.enemies[i];
        if (e && !e.dead) aliveEnemies++;
      }
      if (
        unspawnedGroups === 0 &&
        state.spawnRifts.length === 0 &&
        aliveEnemies === 0 &&
        state.mortars.length === 0
      ) {
        if (clearTransitionLeft < 0) {
          clearTransitionLeft = state.currentWaveIsBoss || state.currentWaveIsWarden ? 1.45 : 0.85;
          cleared = true;
        }
        clearTransitionLeft -= DT;
        if (clearTransitionLeft <= 0) {
          break;
        }
      }
    }

    const totalWaveDmg = players.reduce((acc, p) => acc + p.waveDamageTaken, 0);
    const totalMaxHp = players.reduce((acc, p) => acc + p.maxHp, 0);
    const damageTakenPct = Number(((totalWaveDmg / Math.max(1, totalMaxHp)) * 100).toFixed(1));
    const deaths = players.reduce((acc, p) => acc + p.waveDeaths, 0);
    const ws = world.getWaveStats();
    const bossFightTimeSec =
      ws && ws.bossStartSec !== null && ws.bossEndSec !== null
        ? Number((ws.bossEndSec - ws.bossStartSec).toFixed(2))
        : ws && ws.bossStartSec !== null
        ? Number((state.time - ws.bossStartSec).toFixed(2))
        : null;

    waveResults.push({
      wave: w,
      cleared,
      timeSec: Number(waveElapsed.toFixed(2)),
      damageTakenPct,
      perPlayerPct: players.map((p) => Number(((p.waveDamageTaken / Math.max(1, p.maxHp)) * 100).toFixed(1))),
      endHpPct: players.map((p) => Number(((p.hp / Math.max(1, p.maxHp)) * 100).toFixed(0))),
      deaths,
      bossFightTimeSec
    });

    if (!survivedAll || !cleared) {
      if (!cleared && survivedAll) {
        survivedAll = false;
        diedOnWave = w;
      }
      break;
    }

    if (w < maxWave) {
      handleWaveClearTransition(ctx, w + 1);
    }
  }

  return {
    mode,
    seed,
    partySize,
    reactionMs: bots[0] ? Math.round(bots[0].reactionSec * 1000) : 0,
    mistakePct: bots[0] ? Math.round(bots[0].mistakeRate * 100) : 0,
    survivedAll,
    reachedWave: waveResults.length ? waveResults[waveResults.length - 1].wave : 0,
    diedOnWave,
    waves: waveResults,
    hitLog: process.argv.includes('--diagnose') ? players.flatMap((p) => p.hitLog) : undefined
  };
}

function evaluateTargets(runsByMode, maxWave = 20) {
  const soloRuns = runsByMode.competent_solo;
  const duoRuns = runsByMode.competent_2p;
  const spamRuns = runsByMode.spam_solo;

  // 1. Waves 1-5 easy: competent solo avg damage < 15% HP per wave
  const w1to5Solo = [];
  const w1to5Duo = [];
  for (let w = 1; w <= Math.min(5, maxWave); w++) {
    const sRows = soloRuns.map((r) => r.waves.find((x) => x.wave === w)).filter(Boolean);
    const dRows = duoRuns.map((r) => r.waves.find((x) => x.wave === w)).filter(Boolean);
    if (sRows.length) w1to5Solo.push(sRows.reduce((a, b) => a + b.damageTakenPct, 0) / sRows.length);
    if (dRows.length) w1to5Duo.push(dRows.reduce((a, b) => a + b.damageTakenPct, 0) / dRows.length);
  }
  const maxW1to5Solo = w1to5Solo.length ? Math.max(...w1to5Solo) : 0;
  const avgW1to5Solo = w1to5Solo.length ? w1to5Solo.reduce((a, b) => a + b, 0) / w1to5Solo.length : 0;
  const maxW1to5Duo = w1to5Duo.length ? Math.max(...w1to5Duo) : 0;
  const avgW1to5Duo = w1to5Duo.length ? w1to5Duo.reduce((a, b) => a + b, 0) / w1to5Duo.length : 0;
  const t1Pass = maxW1to5Solo < 15 && maxW1to5Duo < 15;

  // 2. Waves 6-12 rising vs 1-5 and <= 13-20
  const avgRange = (runs, lo, hi) => {
    const vals = [];
    for (const r of runs) {
      for (const wr of r.waves) {
        if (wr.wave >= lo && wr.wave <= hi) vals.push(wr.damageTakenPct);
      }
    }
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  };
  const soloAvg1_5 = avgRange(soloRuns, 1, 5);
  const soloAvg6_12 = avgRange(soloRuns, 6, 12);
  const soloAvg13_20 = avgRange(soloRuns, 13, 20);
  const duoAvg1_5 = avgRange(duoRuns, 1, 5);
  const duoAvg6_12 = avgRange(duoRuns, 6, 12);
  const duoAvg13_20 = avgRange(duoRuns, 13, 20);
  const t2Pass = soloAvg6_12 > soloAvg1_5 && soloAvg13_20 >= soloAvg6_12 * 0.85;

  // 3. Waves 13-20 survival >= 2/3 seeds (solo & 2P)
  const soloSurvived = soloRuns.filter((r) => r.survivedAll && r.reachedWave >= maxWave).length;
  const duoSurvived = duoRuns.filter((r) => r.survivedAll && r.reachedWave >= maxWave).length;
  const t3SoloPass = soloSurvived >= Math.ceil((soloRuns.length * 2) / 3);
  const t3DuoPass = duoSurvived >= Math.ceil((duoRuns.length * 2) / 3);

  // 4. Spam bot dies before wave 15 (all seeds)
  const spamMaxWave = Math.max(...spamRuns.map((r) => (r.diedOnWave ?? r.reachedWave)));
  const t4Pass = spamRuns.every((r) => r.diedOnWave !== null && r.diedOnWave < 15);

  // 5. No wave longer than 180s (3 minutes)
  let maxWaveTime = 0;
  let maxWaveLabel = '';
  for (const mode of ['competent_solo', 'competent_2p', 'spam_solo']) {
    for (const r of runsByMode[mode]) {
      for (const wr of r.waves) {
        if (wr.timeSec > maxWaveTime) {
          maxWaveTime = wr.timeSec;
          maxWaveLabel = `${mode} s${r.seed} W${wr.wave}`;
        }
      }
    }
  }
  const t5Pass = maxWaveTime <= TARGET_MAX_WAVE_SECONDS;

  return {
    allPass: t1Pass && t2Pass && t3SoloPass && t3DuoPass && t4Pass && t5Pass,
    t1Waves1to5Easy: {
      pass: t1Pass,
      soloAvgPct: Number(avgW1to5Solo.toFixed(1)),
      soloMaxWaveAvgPct: Number(maxW1to5Solo.toFixed(1)),
      duoAvgPct: Number(avgW1to5Duo.toFixed(1)),
      duoMaxWaveAvgPct: Number(maxW1to5Duo.toFixed(1))
    },
    t2Waves6to12Rising: {
      pass: t2Pass,
      soloAvg1_5: Number(soloAvg1_5.toFixed(1)),
      soloAvg6_12: Number(soloAvg6_12.toFixed(1)),
      soloAvg13_20: Number(soloAvg13_20.toFixed(1)),
      duoAvg1_5: Number(duoAvg1_5.toFixed(1)),
      duoAvg6_12: Number(duoAvg6_12.toFixed(1)),
      duoAvg13_20: Number(duoAvg13_20.toFixed(1))
    },
    t3SoloSurvive20: { pass: t3SoloPass, survived: soloSurvived, total: soloRuns.length },
    t3DuoSurvive20: { pass: t3DuoPass, survived: duoSurvived, total: duoRuns.length },
    t4SpamDiesBefore15: { pass: t4Pass, spamDiedWaves: spamRuns.map((r) => r.diedOnWave), maxWave: spamMaxWave },
    t5MaxWaveTimeUnder180s: { pass: t5Pass, maxWaveTimeSec: Number(maxWaveTime.toFixed(2)), where: maxWaveLabel }
  };
}

function formatModeRunTable(run, markdown = false) {
  const lines = [];
  const header = `Seed ${run.seed} | ${run.mode} (react=${run.reactionMs}ms, err=${run.mistakePct}%, reached=W${run.reachedWave}, survived=${run.survivedAll ? 'Y' : 'N'}${run.diedOnWave ? `, died=W${run.diedOnWave}` : ''})`;
  lines.push(markdown ? `#### ${header}` : `\n--- ${header} ---`);
  if (markdown) {
    lines.push('| Wave | Time (s) | Dmg Taken (% HP) | Deaths | Boss Time (s) | End HP (%) |');
    lines.push('|---:|---:|---:|---:|---:|---:|');
  } else {
    lines.push('  W  | Time(s) | Dmg%HP | Dth | Boss(s) | EndHP%');
    lines.push('  ---+---------+--------+-----+---------+-------');
  }
  for (let w = 1; w <= 20; w++) {
    const wr = run.waves.find((x) => x.wave === w);
    if (!wr) {
      lines.push(markdown ? `| W${w} | — | — | — | — | — |` : `  ${String(w).padStart(2)} |       - |      - |   - |       - |      -`);
      continue;
    }
    const bt = wr.bossFightTimeSec !== null ? wr.bossFightTimeSec.toFixed(1) : '—';
    const hp = wr.endHpPct.join('/');
    if (markdown) {
      lines.push(`| W${w} | ${wr.timeSec.toFixed(1)} | ${wr.damageTakenPct.toFixed(1)}% | ${wr.deaths} | ${bt} | ${hp}% |`);
    } else {
      lines.push(
        `  ${String(w).padStart(2)} | ${wr.timeSec.toFixed(1).padStart(7)} | ${wr.damageTakenPct.toFixed(1).padStart(5)}% | ${String(wr.deaths).padStart(3)} | ${String(bt === '—' ? '-' : bt).padStart(7)} | ${hp.padStart(6)}`
      );
    }
  }
  return lines.join('\n');
}

async function captureWaveScreenshots(shotsDir) {
  fs.mkdirSync(shotsDir, { recursive: true });
  const require = createRequire('/usr/lib/node_modules/@playwright/cli/playwright-cli.js');
  const { chromium } = require('playwright');
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader'
    ]
  });
  const saved = [];
  const targetWaves = [5, 12, 18];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    for (const w of targetWaves) {
      await page.goto(`${BASE_URL}?wave=${w}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__SANCTUM__?.atlas?.loaded);
      await page.evaluate(() => {
        const S = window.__SANCTUM__;
        S.skipPlayTransition?.();
        if (S.state.mode !== 'playing') S.startNewRun(false);
      });
      // Advance simulation ~2.2s so enemies spawn & enter combat framing
      await page.evaluate(() => {
        const S = window.__SANCTUM__;
        S.player.iframes = 3.0;
        for (let i = 0; i < 140; i++) S.stepSimulation(1 / 60);
        S.state.waveBannerTimer = 0;
        const wb = document.getElementById('wave-banner');
        if (wb) wb.classList.add('hidden');
        S.renderArena();
      });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const outPath = path.join(shotsDir, `wave-${String(w).padStart(2, '0')}.png`);
      await page.screenshot({ path: outPath });
      saved.push(outPath);
    }
    await ctx.close();
  } finally {
    await browser.close().catch(() => {});
  }
  return saved;
}

async function main() {
  const args = process.argv.slice(2);
  const seedsArg = args.find((a) => a.startsWith('--seeds='));
  const seeds = seedsArg
    ? seedsArg.slice('--seeds='.length).split(',').map((s) => Number(s.trim())).filter(Number.isFinite)
    : DEFAULT_SEEDS;
  const maxWaveArg = args.find((a) => a.startsWith('--max-wave='));
  const maxWave = maxWaveArg ? Math.max(1, Math.min(20, Number(maxWaveArg.slice('--max-wave='.length)) || 20)) : 20;
  const asJson = args.includes('--json');
  const asMd = args.includes('--markdown');
  const shotsIdx = args.indexOf('--shots');
  const shotsDir = shotsIdx >= 0 ? args[shotsIdx + 1] : null;

  if (shotsDir && args.includes('--shots-only')) {
    const saved = await captureWaveScreenshots(shotsDir);
    console.log(JSON.stringify({ saved }, null, 2));
    return;
  }

  const modes = ['competent_solo', 'competent_2p', 'spam_solo'];
  const runsByMode = { competent_solo: [], competent_2p: [], spam_solo: [] };

  for (const mode of modes) {
    for (const seed of seeds) {
      runsByMode[mode].push(runCampaign(mode, seed, maxWave));
    }
  }

  // Determinism check: re-run first seed competent_solo and compare wave-by-wave
  const detCheck = runCampaign('competent_solo', seeds[0], maxWave);
  const detPass = JSON.stringify(detCheck.waves) === JSON.stringify(runsByMode.competent_solo[0].waves);
  const targets = evaluateTargets(runsByMode, maxWave);

  if (shotsDir) {
    const saved = await captureWaveScreenshots(shotsDir);
    if (!asJson) {
      console.log(`Captured ${saved.length} screenshots:`);
      for (const s of saved) console.log(`  - ${s}`);
    }
  }

  if (asJson) {
    console.log(JSON.stringify({ seeds, maxWave, detPass, targets, runsByMode }, null, 2));
  } else {
    console.log(`=== SANCTUM P5 HEADLESS PLAYTEST (seeds=${seeds.join(',')}, maxWave=${maxWave}, determinism=${detPass ? 'PASS' : 'FAIL'}) ===\n`);
    console.log('SUMMARY TARGETS:');
    console.log(`  [${targets.t1Waves1to5Easy.pass ? 'PASS' : 'FAIL'}] W1-5 easy (<15% HP/wave): solo avg=${targets.t1Waves1to5Easy.soloAvgPct}% max=${targets.t1Waves1to5Easy.soloMaxWaveAvgPct}% | 2P avg=${targets.t1Waves1to5Easy.duoAvgPct}% max=${targets.t1Waves1to5Easy.duoMaxWaveAvgPct}%`);
    console.log(`  [${targets.t2Waves6to12Rising.pass ? 'PASS' : 'FAIL'}] W6-12 rising (avg % HP/wave): solo ${targets.t2Waves6to12Rising.soloAvg1_5}% -> ${targets.t2Waves6to12Rising.soloAvg6_12}% -> ${targets.t2Waves6to12Rising.soloAvg13_20}% | 2P ${targets.t2Waves6to12Rising.duoAvg1_5}% -> ${targets.t2Waves6to12Rising.duoAvg6_12}% -> ${targets.t2Waves6to12Rising.duoAvg13_20}%`);
    console.log(`  [${targets.t3SoloSurvive20.pass ? 'PASS' : 'FAIL'}] Solo competent survives to W${maxWave}: ${targets.t3SoloSurvive20.survived}/${targets.t3SoloSurvive20.total} seeds`);
    console.log(`  [${targets.t3DuoSurvive20.pass ? 'PASS' : 'FAIL'}] 2P competent survives to W${maxWave}: ${targets.t3DuoSurvive20.survived}/${targets.t3DuoSurvive20.total} seeds`);
    console.log(`  [${targets.t4SpamDiesBefore15.pass ? 'PASS' : 'FAIL'}] Spam solo dies before W15: died on W${targets.t4SpamDiesBefore15.spamDiedWaves.join(', W')}`);
    console.log(`  [${targets.t5MaxWaveTimeUnder180s.pass ? 'PASS' : 'FAIL'}] No wave > 180s: max=${targets.t5MaxWaveTimeUnder180s.maxWaveTimeSec}s (${targets.t5MaxWaveTimeUnder180s.where})`);

    for (const mode of modes) {
      for (const r of runsByMode[mode]) {
        console.log(formatModeRunTable(r, asMd));
      }
    }
    console.log(`\nOVERALL P5 PLAYTEST: ${detPass && targets.allPass ? 'PASS' : 'FAIL'}`);
  }

  process.exitCode = detPass && targets.allPass ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
