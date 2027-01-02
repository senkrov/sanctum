#!/usr/bin/env node
/* ============================================================================
 * SANCTUM — Deterministic Headless Verification & Screenshot Capture
 * for P4 Enemy Intelligence & Melee Variety (tools/aicheck.mjs)
 *
 * Verifies:
 *   1. All 5 Enemy Roles over seeded runs:
 *      - rusher: high closing speed & closing time (640px -> <90px) vs shielder
 *      - flanker: circles behind player's front angle (deg behind player) + rear blink
 *      - kiter: maintains ranged standoff distance under pursuit
 *      - shielder: blocks frontal hits (100%), punishable side/back (1.45x), interposes ally
 *      - summoner: telegraphed ritual windup spawns Risen Thralls via rifts (cap <= 2)
 *   2. All 5 Distinct Melee Attacks (lunge, wide_sweep, ground_slam, multi_combo, charge):
 *      - 1:1 telegraph vs hit-shape parity (inside hits, outside misses)
 *      - ALL 5 parryable inside 6-frame window (0 dmg, empowered, stagger, combo cancel)
 *        AND window closed on frame 7
 *      - ALL 5 shieldable (0 HP dmg, endurance drains) AND guard break lets full hit land
 *   3. Enemy-Enemy Separation & Spatial-Grid Perf (32 enemies in 4 tight knots):
 *      - ZERO enemy-enemy overlaps (d < rA + rB), reports minCenterDist & minEdgeGap
 *   4. Friendly-Bullet Avoidance A/B comparison (identical seed)
 *   5. Co-op Compact Snapshot & Ack-Delta Round-Trip (WorldSnapshotBuffer)
 *      - Verifies rl/sm omitted on delta ticks and telegraph fields sync to Guest
 *   6. Waves 1-20 Role Composition Table (all 5 roles mixed across waves 1-20)
 *
 * Optional: --shots <dir> captures 5 melee windup screenshots + 1 live co-op guest sync shot
 * against http://127.0.0.1:8812/ using Playwright / headless Chrome.
 * ============================================================================ */

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

import {
  TAU,
  ENEMY_ROLES,
  MELEE_ATTACK_TYPES,
  seedEnemyRng,
  normalizeCtx,
  spawnEnemy,
  updateEnemiesSystem,
  evaluateEnemyDamageModifiers,
  getEnemyRole,
  getMeleeAttackShape,
  moveAndSlideEntity
} from '../public/enemies.js';
import {
  applyArenaLayoutForWave,
  summarizeWaveRoleMix
} from '../public/waves.js';
import {
  serializeWorldSnapshot,
  encodeDeltaWorldSnapshot,
  decodeDeltaWorldSnapshot,
  WorldSnapshotBuffer,
  interpolateWorldEntities
} from '../public/net.js';

const DT = 1 / 60;
const SEED = Number(process.env.AICHECK_SEED || 20270104);
const PARRY_WINDOW_SEC = 6 / 60;
const BASE_URL = process.env.SANCTUM_URL || 'http://127.0.0.1:8812/';
const CHROME_PATH = '/usr/bin/google-chrome-stable';

const normAngle = (a) => {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
};

function makeArena(waveNumber = 1) {
  const arena = { w: 1440, h: 920, wallPad: 56, pillars: [] };
  applyArenaLayoutForWave(arena, [], waveNumber);
  return arena;
}

function makePlayer(x = 720, y = 460, aimAngle = 0) {
  return {
    id: 'p1',
    slot: 0,
    callsign: 'AIBOT',
    connected: true,
    x,
    y,
    vx: 0,
    vy: 0,
    moveVelX: 0,
    moveVelY: 0,
    radius: 14,
    bulletRadius: 9,
    hp: 1000,
    maxHp: 1000,
    downed: false,
    iframes: 0,
    hurtFlash: 0,
    dashTimer: 0,
    facing: Math.cos(aimAngle) >= 0 ? 1 : -1,
    aimAngle,
    lastMoveAngle: aimAngle,
    shieldActive: false,
    shieldEndurance: 100,
    maxShieldEndurance: 100,
    shieldPowerWindow: 0,
    shieldLockoutTimer: 0,
    parryDeflectGrace: 0,
    empowered: false,
    slowTimer: 0,
    slowMaxTimer: 0,
    slowMult: 1.0,
    poisonTimer: 0,
    poisonMaxTimer: 0,
    poisonTickAccum: 0,
    damageTakenTotal: 0
  };
}

function makeEnv(seed = SEED, waveNumber = 9, player = makePlayer()) {
  const arena = makeArena(waveNumber);
  const state = {
    time: 0,
    wave: waveNumber,
    waveIndex: waveNumber - 1,
    partySize: 1,
    kills: 0,
    players: [player],
    enemies: [],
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
  const ctx = normalizeCtx({ state, arena });
  return { state, arena, player, ctx };
}

function tickEnv(env) {
  env.state.time = Number((env.state.time + DT).toFixed(6));
  const pl = env.player;
  if (pl.iframes > 0) pl.iframes = Math.max(0, pl.iframes - DT);
  if (pl.shieldPowerWindow > 0) {
    pl.shieldPowerWindow = Math.max(0, pl.shieldPowerWindow - DT);
    if (pl.shieldPowerWindow <= 1e-6) pl.shieldPowerWindow = 0;
  }
  updateEnemiesSystem(env.ctx, DT);
}

// ----------------------------------------------------------------------------
// 1. ROLE BEHAVIOR TESTS (Rusher, Flanker, Kiter, Shielder, Summoner)
// ----------------------------------------------------------------------------
function testRusherClosingSpeed() {
  const env = makeEnv(SEED + 11, 1, makePlayer(320, 460, 0));
  const ghoul = spawnEnemy(env.ctx, 'ghoul', { x: 960, y: 460 }, { instantSpawn: true, ignoreWaveScale: true });
  const shield = spawnEnemy(env.ctx, 'shieldbearer', { x: 960, y: 540 }, { instantSpawn: true, ignoreWaveScale: true });

  const startDistG = Math.hypot(ghoul.x - env.player.x, ghoul.y - env.player.y);
  const startDistS = Math.hypot(shield.x - env.player.x, shield.y - env.player.y);
  let peakClosingSpeedG = 0;
  let totalCloseG = 0;
  let framesClosingG = 0;
  let totalCloseS = 0;
  let framesClosingS = 0;
  let closingTimeG = null;
  let closingTimeS = null;

  let prevDistG = startDistG;
  let prevDistS = startDistS;

  for (let f = 0; f < 260; f++) {
    tickEnv(env);
    const dG = Math.hypot(ghoul.x - env.player.x, ghoul.y - env.player.y);
    const dS = Math.hypot(shield.x - env.player.x, shield.y - env.player.y);
    if (closingTimeG === null && dG < 90) closingTimeG = Number(((f + 1) * DT).toFixed(3));
    if (closingTimeS === null && dS < 90) closingTimeS = Number(((f + 1) * DT).toFixed(3));
    if (dG > 90 && (ghoul.aiState === 'chase' || ghoul.aiState === 'approach')) {
      const spd = (prevDistG - dG) / DT;
      if (spd > peakClosingSpeedG) peakClosingSpeedG = spd;
      totalCloseG += spd;
      framesClosingG++;
    }
    if (dS > 90 && (shield.aiState === 'chase' || shield.aiState === 'approach')) {
      totalCloseS += (prevDistS - dS) / DT;
      framesClosingS++;
    }
    prevDistG = dG;
    prevDistS = dS;
  }

  const avgClosingG = framesClosingG > 0 ? totalCloseG / framesClosingG : 0;
  const avgClosingS = framesClosingS > 0 ? totalCloseS / framesClosingS : 0;

  return {
    role: getEnemyRole(ghoul),
    startDistPx: Number(startDistG.toFixed(1)),
    closingTimeSec: closingTimeG,
    shielderClosingTimeSec: closingTimeS,
    avgClosingSpeedPxS: Number(avgClosingG.toFixed(1)),
    peakClosingSpeedPxS: Number(peakClosingSpeedG.toFixed(1)),
    shielderClosingSpeedPxS: Number(avgClosingS.toFixed(1)),
    fasterThanShielder: avgClosingG > avgClosingS + 80,
    pass:
      getEnemyRole(ghoul) === 'rusher' &&
      closingTimeG !== null &&
      closingTimeG <= 2.6 &&
      avgClosingG >= 220 &&
      avgClosingG > avgClosingS + 80
  };
}

function testFlankerCircleBehind() {
  const pl = makePlayer(720, 460, 0);
  const env = makeEnv(SEED + 22, 3, pl);
  const w1 = spawnEnemy(env.ctx, 'wraith', { x: 960, y: 440 }, { instantSpawn: true, ignoreWaveScale: true });
  const w2 = spawnEnemy(env.ctx, 'wraith', { x: 960, y: 485 }, { instantSpawn: true, ignoreWaveScale: true });
  w1.blinkCooldown = 99;
  w2.blinkCooldown = 0.6;

  const steerAnglesDeg = [];
  const attackAnglesDeg = [];
  let maxSteerAngleDeg = 0;
  let maxBlinkAngleDeg = 0;

  for (let f = 0; f < 360; f++) {
    tickEnv(env);
    for (const w of [w1, w2]) {
      const angFromPl = Math.atan2(w.y - pl.y, w.x - pl.x);
      const degOffFront = Math.abs(normAngle(angFromPl - pl.aimAngle)) * (180 / Math.PI);
      if (f >= 90) {
        if (w === w1) {
          steerAnglesDeg.push(degOffFront);
          if (degOffFront > maxSteerAngleDeg) maxSteerAngleDeg = degOffFront;
        } else if (degOffFront > maxBlinkAngleDeg) {
          maxBlinkAngleDeg = degOffFront;
        }
      }
      if (
        (w.aiState === 'combo_windup' || w.aiState === 'lunge_windup') &&
        Math.abs((w.aiTimer || 0) - (w.windupDuration || 0.44)) < DT * 1.5
      ) {
        attackAnglesDeg.push(degOffFront);
      }
    }
  }

  const avgSteerAngleDeg =
    steerAnglesDeg.length > 0
      ? steerAnglesDeg.reduce((a, b) => a + b, 0) / steerAnglesDeg.length
      : 0;
  const avgAttackAngleDeg =
    attackAnglesDeg.length > 0
      ? attackAnglesDeg.reduce((a, b) => a + b, 0) / attackAnglesDeg.length
      : maxSteerAngleDeg;

  return {
    role: getEnemyRole(w1),
    startAngleDeg: 5.0,
    avgSteerBehindAngleDeg: Number(avgSteerAngleDeg.toFixed(1)),
    maxSteerBehindAngleDeg: Number(maxSteerAngleDeg.toFixed(1)),
    maxBlinkBehindAngleDeg: Number(maxBlinkAngleDeg.toFixed(1)),
    avgAttackAngleDeg: Number(avgAttackAngleDeg.toFixed(1)),
    attacksLogged: attackAnglesDeg.length,
    pass:
      getEnemyRole(w1) === 'flanker' &&
      avgSteerAngleDeg >= 115 &&
      maxSteerAngleDeg >= 150 &&
      maxBlinkAngleDeg >= 145
  };
}

function testKiterDistanceKept() {
  const pl = makePlayer(520, 460, 0);
  const env = makeEnv(SEED + 33, 16, pl);
  const aco = spawnEnemy(env.ctx, 'acolyte', { x: 760, y: 420 }, { instantSpawn: true, ignoreWaveScale: true });
  const xbow = spawnEnemy(env.ctx, 'crossbow', { x: 840, y: 510 }, { instantSpawn: true, ignoreWaveScale: true });

  const acoDists = [];
  const xbowDists = [];

  for (let f = 0; f < 480; f++) {
    const ang = Math.atan2(aco.y - pl.y, aco.x - pl.x);
    pl.aimAngle = ang;
    pl.lastMoveAngle = ang;
    pl.moveVelX = Math.cos(ang) * 120;
    pl.moveVelY = Math.sin(ang) * 120;
    moveAndSlideEntity(pl, pl.moveVelX * DT, pl.moveVelY * DT, env.arena);

    tickEnv(env);
    if (f >= 60) {
      acoDists.push(Math.hypot(aco.x - pl.x, aco.y - pl.y));
      xbowDists.push(Math.hypot(xbow.x - pl.x, xbow.y - pl.y));
    }
  }

  const avgAco = acoDists.reduce((a, b) => a + b, 0) / acoDists.length;
  const avgXbow = xbowDists.reduce((a, b) => a + b, 0) / xbowDists.length;
  const avgCombined = (avgAco + avgXbow) * 0.5;

  return {
    role: getEnemyRole(aco),
    acolyteAvgDistPx: Number(avgAco.toFixed(1)),
    crossbowAvgDistPx: Number(avgXbow.toFixed(1)),
    kiterAvgDistPx: Number(avgCombined.toFixed(1)),
    pass:
      getEnemyRole(aco) === 'kiter' &&
      getEnemyRole(xbow) === 'kiter' &&
      avgAco >= 235 &&
      avgXbow >= 260
  };
}

function testShielderFrontalBlockAndFlankPunish() {
  const pl = makePlayer(620, 460, 0);
  const env = makeEnv(SEED + 44, 6, pl);
  const sh = spawnEnemy(env.ctx, 'shieldbearer', { x: 720, y: 460 }, { instantSpawn: true, ignoreWaveScale: true });
  for (let f = 0; f < 30; f++) tickEnv(env);
  sh.aiState = 'chase';
  sh.guardAngle = Math.PI;

  const frontalTestAnglesDeg = [0, 20, -20, 45, -45, 65, -65];
  let frontalBlocked = 0;
  let frontalDmgTotal = 0;
  for (const deg of frontalTestAnglesDeg) {
    const a = sh.guardAngle + (deg * Math.PI) / 180;
    const srcX = sh.x + Math.cos(a) * 50;
    const srcY = sh.y + Math.sin(a) * 50;
    const mod = evaluateEnemyDamageModifiers(env.ctx, sh, 25, a + Math.PI, { srcX, srcY });
    if (mod.deflected && mod.finalDamage === 0) frontalBlocked++;
    frontalDmgTotal += mod.finalDamage;
  }

  const flankTestAnglesDeg = [90, -90, 115, -115, 145, -145, 180];
  let flankHits = 0;
  let flankBackstabBonuses = 0;
  let flankMinDmg = Infinity;
  for (const deg of flankTestAnglesDeg) {
    const a = sh.guardAngle + (deg * Math.PI) / 180;
    const srcX = sh.x + Math.cos(a) * 50;
    const srcY = sh.y + Math.sin(a) * 50;
    const mod = evaluateEnemyDamageModifiers(env.ctx, sh, 25, a + Math.PI, { srcX, srcY });
    if (!mod.deflected && mod.finalDamage > 25) {
      flankHits++;
      if (mod.backstab) flankBackstabBonuses++;
      if (mod.finalDamage < flankMinDmg) flankMinDmg = mod.finalDamage;
    }
  }

  sh.aiState = 'stagger';
  sh.staggerTimer = 2.0;
  const stagMod = evaluateEnemyDamageModifiers(env.ctx, sh, 25, 0, {
    srcX: sh.x - 50,
    srcY: sh.y
  });

  const envGuard = makeEnv(SEED + 45, 6, makePlayer(440, 460, 0));
  const ally = spawnEnemy(envGuard.ctx, 'acolyte', { x: 860, y: 460 }, { instantSpawn: true, ignoreWaveScale: true });
  const guardSh = spawnEnemy(envGuard.ctx, 'shieldbearer', { x: 840, y: 600 }, { instantSpawn: true, ignoreWaveScale: true });
  guardSh.attackCooldown = 9.0;
  for (let f = 0; f < 180; f++) tickEnv(envGuard);
  const interposedBetween = guardSh.x < ally.x && guardSh.x > envGuard.player.x;

  const frontalBlockRate = (frontalBlocked / frontalTestAnglesDeg.length) * 100;
  const flankPunishRate = (flankHits / flankTestAnglesDeg.length) * 100;

  return {
    role: getEnemyRole(sh),
    frontalBlockRatePct: Number(frontalBlockRate.toFixed(1)),
    frontalDmgTotal,
    flankPunishRatePct: Number(flankPunishRate.toFixed(1)),
    flankMinDmgOn25Base: flankMinDmg,
    staggerDropsShield: !stagMod.deflected && stagMod.finalDamage > 25,
    shieldBlockFlashTriggered: (sh.shieldBlockFlash || 0) > 0,
    interposedForAlly: interposedBetween,
    pass:
      getEnemyRole(sh) === 'shielder' &&
      frontalBlockRate === 100 &&
      frontalDmgTotal === 0 &&
      flankPunishRate === 100 &&
      flankBackstabBonuses === flankTestAnglesDeg.length &&
      !stagMod.deflected &&
      (sh.shieldBlockFlash || 0) > 0 &&
      interposedBetween
  };
}

function testSummonerSpawns() {
  const pl = makePlayer(440, 460, 0);
  const env = makeEnv(SEED + 55, 8, pl);
  const ch = spawnEnemy(env.ctx, 'chanter', { x: 820, y: 460 }, { instantSpawn: true, ignoreWaveScale: true });
  ch.summonCooldown = 0.8;

  let sawRitualWindup = false;
  let maxSimultaneousSummons = 0;

  for (let f = 0; f < 720; f++) {
    tickEnv(env);
    if (ch.aiState === 'summon_windup' && Array.isArray(ch.summonTargets) && ch.summonTargets.length > 0) {
      sawRitualWindup = true;
    }
    const owned = env.state.enemies.filter((e) => e && !e.dead && e.isSummonedMinion && e.summonerId === ch.id).length;
    if (owned > maxSimultaneousSummons) maxSimultaneousSummons = owned;
  }

  const summonedMinions = env.state.enemies.filter(
    (e) => e && !e.dead && e.isSummonedMinion && e.summonerId === ch.id
  );

  return {
    role: getEnemyRole(ch),
    sawRitualWindup,
    summonsCreated: ch.summonsCreated || 0,
    activeSummonedMinions: summonedMinions.length,
    maxSimultaneousSummons,
    capRespected: maxSimultaneousSummons <= 2,
    pass:
      getEnemyRole(ch) === 'summoner' &&
      sawRitualWindup &&
      (ch.summonsCreated || 0) >= 2 &&
      summonedMinions.length >= 2 &&
      maxSimultaneousSummons <= 2
  };
}

// ----------------------------------------------------------------------------
// 2. FIVE DISTINCT MELEE ATTACKS: 1:1 SHAPE + PARRY (6f) + SHIELD + GUARD BREAK
// ----------------------------------------------------------------------------
function testFiveMeleeAttacksAndParry() {
  const cases = [
    {
      name: 'lunge',
      type: 'ghoul',
      windupState: 'lunge_windup',
      expectedDmg: 24,
      insideOffset: (s) => ({ x: s.ox + Math.cos(s.angle) * (s.length * 0.65), y: s.oy + Math.sin(s.angle) * (s.length * 0.65) }),
      outsideOffset: (s) => ({ x: s.ox - Math.sin(s.angle) * (s.halfWidth + 32), y: s.oy + Math.cos(s.angle) * (s.halfWidth + 32) })
    },
    {
      name: 'wide_sweep',
      type: 'knight',
      windupState: 'sweep_windup',
      expectedDmg: 36,
      insideOffset: (s) => ({ x: s.ox + Math.cos(s.angle + 0.85) * (s.radius * 0.72), y: s.oy + Math.sin(s.angle + 0.85) * (s.radius * 0.72) }),
      outsideOffset: (s) => ({ x: s.ox + Math.cos(s.angle + Math.PI) * 60, y: s.oy + Math.sin(s.angle + Math.PI) * 60 })
    },
    {
      name: 'ground_slam',
      type: 'shieldbearer',
      windupState: 'slam_windup',
      expectedDmg: 45,
      insideOffset: (s) => ({ x: s.cx + s.radius * 0.45, y: s.cy }),
      outsideOffset: (s) => ({ x: s.cx + s.radius + 36, y: s.cy })
    },
    {
      name: 'multi_combo',
      type: 'wraith',
      windupState: 'combo_windup',
      expectedDmg: 16,
      insideOffset: (s) => ({ x: s.ox + Math.cos(s.angle) * (s.radius * 0.65), y: s.oy + Math.sin(s.angle) * (s.radius * 0.65) }),
      outsideOffset: (s) => ({ x: s.ox + Math.cos(s.angle) * (s.radius + 42), y: s.oy + Math.sin(s.angle) * (s.radius + 42) })
    },
    {
      name: 'charge',
      type: 'knight',
      windupState: 'charge_windup',
      expectedDmg: 48,
      insideOffset: (s) => ({ x: s.ox + Math.cos(s.angle) * (s.length * 0.52), y: s.oy + Math.sin(s.angle) * (s.length * 0.52) }),
      parryOffset: (s) => ({ x: s.ox + Math.cos(s.angle) * 52, y: s.oy + Math.sin(s.angle) * 52 }),
      outsideOffset: (s) => ({ x: s.ox - Math.sin(s.angle) * (s.halfWidth + 36), y: s.oy + Math.cos(s.angle) * (s.halfWidth + 36) })
    }
  ];

  const setupEnemy = (env, c, timer) => {
    const e = spawnEnemy(env.ctx, c.type, { x: 640, y: 460 }, { instantSpawn: true, ignoreWaveScale: true });
    e.meleeAttackType = c.name;
    if (c.name === 'multi_combo') {
      e.meleeComboStep = 1;
      e.meleeComboTotal = 3;
      e.chainsLeft = 2;
    }
    e.aiState = c.windupState;
    e.strikeAngle = 0;
    e.guardAngle = 0;
    e.lockX = e.x;
    e.lockY = e.y;
    e.telegraphLocked = true;
    e.windupDuration = 0.50;
    e.lockDuration = 0.30;
    e.aiTimer = timer;
    return e;
  };

  const results = [];
  let parityMismatches = 0;

  for (const c of cases) {
    // Subtest A: Inside locked telegraph hits
    const envIn = makeEnv(SEED + 100, 9, makePlayer(720, 460, 0));
    const eIn = setupEnemy(envIn, c, 0.05);
    const shapeIn = getMeleeAttackShape(eIn);
    const ptIn = c.insideOffset(shapeIn);
    envIn.player.x = ptIn.x;
    envIn.player.y = ptIn.y;
    const hpBeforeIn = envIn.player.hp;
    for (let f = 0; f < 16; f++) tickEnv(envIn);
    const dmgDealt = hpBeforeIn - envIn.player.hp;
    const hitInside = dmgDealt > 0;
    if (!hitInside) parityMismatches++;

    // Subtest B: Outside locked telegraph misses
    const envOut = makeEnv(SEED + 101, 9, makePlayer(720, 460, 0));
    const eOut = setupEnemy(envOut, c, 0.05);
    const shapeOut = getMeleeAttackShape(eOut);
    const ptOut = c.outsideOffset(shapeOut);
    envOut.player.x = ptOut.x;
    envOut.player.y = ptOut.y;
    const hpBeforeOut = envOut.player.hp;
    for (let f = 0; f < 16; f++) tickEnv(envOut);
    const missedOutside = envOut.player.hp === hpBeforeOut;
    if (!missedOutside) parityMismatches++;

    // Subtest C: ALL 5 attacks are parryable inside 6-frame window (0 dmg, empowered, stagger, combo cancel)
    const ptParry = c.parryOffset ? c.parryOffset(shapeIn) : ptIn;
    const envP = makeEnv(SEED + 102, 9, makePlayer(ptParry.x, ptParry.y, Math.PI));
    const eP = setupEnemy(envP, c, 0.05);
    envP.player.shieldActive = true;
    envP.player.shieldPowerWindow = PARRY_WINDOW_SEC;
    const hpBeforeP = envP.player.hp;
    for (let f = 0; f < 14; f++) tickEnv(envP);
    const parryOk =
      envP.player.hp === hpBeforeP &&
      envP.player.empowered === true &&
      eP.aiState === 'stagger' &&
      (eP.chainsLeft || 0) === 0;

    // Subtest D: ALL 5 attacks respect frame-7 expiry (no parry after 6f) + guard break = FULL hit!
    const envLate = makeEnv(SEED + 104, 9, makePlayer(ptParry.x, ptParry.y, Math.PI));
    setupEnemy(envLate, c, 0.13);
    envLate.player.shieldActive = true;
    envLate.player.shieldEndurance = 10;
    envLate.player.shieldPowerWindow = PARRY_WINDOW_SEC;
    const hpBeforeLate = envLate.player.hp;
    for (let f = 0; f < 18; f++) tickEnv(envLate);
    const lateDmg = hpBeforeLate - envLate.player.hp;
    const closedAfter6fAndGuardBreakOk =
      lateDmg === c.expectedDmg &&
      envLate.player.empowered === false &&
      envLate.player.shieldActive === false &&
      envLate.player.shieldLockoutTimer >= 3.8;

    // Subtest E: ALL 5 attacks are shieldable when shieldEndurance >= expectedDmg (0 HP dmg, endurance drains)
    const envSh = makeEnv(SEED + 105, 9, makePlayer(ptParry.x, ptParry.y, Math.PI));
    setupEnemy(envSh, c, 0.05);
    envSh.player.shieldActive = true;
    envSh.player.shieldEndurance = 100;
    envSh.player.shieldPowerWindow = 0;
    const hpBeforeSh = envSh.player.hp;
    for (let f = 0; f < 14; f++) tickEnv(envSh);
    const shieldBlockOk =
      envSh.player.hp === hpBeforeSh &&
      envSh.player.shieldEndurance === 100 - c.expectedDmg &&
      envSh.player.shieldActive === true;

    results.push({
      attackType: c.name,
      shape: shapeIn.shape,
      dmgDealt,
      hitInside,
      missedOutside,
      parryOk,
      shieldBlockOk,
      closedAfter6fAndGuardBreakOk,
      pass: hitInside && missedOutside && parryOk && shieldBlockOk && closedAfter6fAndGuardBreakOk
    });
  }

  return {
    results,
    parityMismatches,
    pass: parityMismatches === 0 && results.every((r) => r.pass)
  };
}

// ----------------------------------------------------------------------------
// 3. ENEMY-ENEMY SEPARATION & SPATIAL-GRID HIGH-COUNT PERF (32 ENEMIES)
// ----------------------------------------------------------------------------
function testSeparationAndPerf() {
  const pl = makePlayer(720, 460, 0);
  const env = makeEnv(SEED + 66, 18, pl);
  const types = ['ghoul', 'wraith', 'knight', 'shieldbearer', 'acolyte', 'chanter'];

  const knots = [
    { x: 520, y: 340 },
    { x: 920, y: 340 },
    { x: 520, y: 580 },
    { x: 920, y: 580 }
  ];
  for (let i = 0; i < 32; i++) {
    const k = knots[i % knots.length];
    const t = types[i % types.length];
    spawnEnemy(
      env.ctx,
      t,
      { x: k.x + (i % 3) * 2, y: k.y + ((i >> 1) % 3) * 2 },
      { instantSpawn: true, ignoreWaveScale: true }
    );
  }

  let minCenterDist = Infinity;
  let minEdgeGap = Infinity;
  let minGapRatio = Infinity;
  let overlapPairs = 0;
  let overlapFrames = 0;

  const t0 = performance.now();
  const totalFrames = 300;
  for (let f = 0; f < totalFrames; f++) {
    const a = f * 0.025;
    pl.x = 720 + Math.cos(a) * 140;
    pl.y = 460 + Math.sin(a) * 90;
    pl.aimAngle = a + Math.PI * 0.5;
    tickEnv(env);

    if (f >= 30) {
      let frameOverlaps = 0;
      const list = env.state.enemies;
      for (let i = 0; i < list.length; i++) {
        const aE = list[i];
        if (!aE || aE.dead || (aE.z || 0) > 20) continue;
        for (let j = i + 1; j < list.length; j++) {
          const bE = list[j];
          if (!bE || bE.dead || (bE.z || 0) > 20) continue;
          const d = Math.hypot(aE.x - bE.x, aE.y - bE.y);
          const sumR = (aE.radius || 15) + (bE.radius || 15);
          const edgeGap = d - sumR;
          if (d < minCenterDist) minCenterDist = d;
          if (edgeGap < minEdgeGap) minEdgeGap = edgeGap;
          const ratio = d / sumR;
          if (ratio < minGapRatio) minGapRatio = ratio;
          if (d < sumR - 0.01) {
            frameOverlaps++;
            overlapPairs++;
          }
        }
      }
      if (frameOverlaps > 0) overlapFrames++;
    }
  }
  const elapsedMs = performance.now() - t0;
  const avgFrameMs = elapsedMs / totalFrames;

  return {
    enemyCount: env.state.enemies.length,
    minCenterDistPx: Number(minCenterDist.toFixed(2)),
    minEdgeGapPx: Number(minEdgeGap.toFixed(2)),
    minRadiusRatio: Number(minGapRatio.toFixed(3)),
    overlapPairs,
    overlapFrames,
    avgFrameMs: Number(avgFrameMs.toFixed(3)),
    pass: minCenterDist >= 28 && overlapPairs === 0 && avgFrameMs < 3.0
  };
}

// ----------------------------------------------------------------------------
// 4. FRIENDLY-BULLET AVOIDANCE A/B TEST (BASELINE vs SMART STEERING, SAME SEED)
// ----------------------------------------------------------------------------
function runBulletAvoidanceScenario(disableAvoidance) {
  const pl = makePlayer(1120, 460, Math.PI);
  const env = makeEnv(SEED + 77, 14, pl);
  env.state._disableBulletAvoidance = Boolean(disableAvoidance);

  const allyTypes = ['ghoul', 'ghoul', 'wraith', 'wraith', 'knight', 'shieldbearer', 'ghoul', 'wraith'];
  const allies = [];
  for (let i = 0; i < allyTypes.length; i++) {
    const e = spawnEnemy(
      env.ctx,
      allyTypes[i],
      { x: 560 + (i % 4) * 95, y: 310 + Math.floor(i / 4) * 280 },
      { instantSpawn: true, ignoreWaveScale: true }
    );
    e.attackCooldown = 99;
    e.blinkCooldown = 99;
    allies.push(e);
  }

  const shooter = spawnEnemy(env.ctx, 'acolyte', { x: 220, y: 460 }, { instantSpawn: true, ignoreWaveScale: true });
  shooter.attackCooldown = 99;

  const hitPairs = new Set();
  let projIdSeq = 0;

  for (let f = 0; f < 480; f++) {
    pl.y = 460 + Math.sin(f * 0.03) * 180;
    pl.aimAngle = Math.PI;

    if (f % 24 === 8) {
      for (let k = 0; k < 3; k++) {
        const targetAlly = allies[(Math.floor(f / 24) + k * 2) % allies.length];
        const aimAng = Math.atan2(targetAlly.y - shooter.y, targetAlly.x - shooter.x);
        const spd = 250;
        env.state.projectiles.push({
          _simProjId: ++projIdSeq,
          kind: 'orb',
          shape: 'orb',
          effect: 'parryable',
          moveType: 'straight',
          parryable: true,
          friendly: false,
          owner: shooter,
          x: shooter.x + Math.cos(aimAng) * 20,
          y: shooter.y + Math.sin(aimAng) * 20,
          vx: Math.cos(aimAng) * spd,
          vy: Math.sin(aimAng) * spd,
          angle: aimAng,
          radius: 9,
          damage: 20,
          life: 3.5,
          maxLife: 3.5
        });
      }
    }

    tickEnv(env);

    for (const p of env.state.projectiles) {
      if (!p || p.dead || p.friendly) continue;
      for (const e of allies) {
        if (!e || e.dead || p.owner === e) continue;
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d <= (e.radius || 15) + (p.radius || 9)) {
          hitPairs.add(`${p._simProjId}:${e.id}`);
        }
      }
    }
  }

  return {
    totalVolleyShots: projIdSeq,
    friendlyBulletHits: hitPairs.size
  };
}

function testBulletAvoidance() {
  const baseline = runBulletAvoidanceScenario(true);
  const smart = runBulletAvoidanceScenario(false);
  const avoided = Math.max(0, baseline.friendlyBulletHits - smart.friendlyBulletHits);
  const reductionPct =
    baseline.friendlyBulletHits > 0
      ? (avoided / baseline.friendlyBulletHits) * 100
      : 0;
  return {
    shotsFired: baseline.totalVolleyShots,
    baselineHits: baseline.friendlyBulletHits,
    avoidanceHits: smart.friendlyBulletHits,
    hitsAvoided: avoided,
    reductionPct: Number(reductionPct.toFixed(1)),
    pass: baseline.friendlyBulletHits >= 15 && avoided >= 10 && reductionPct >= 50
  };
}

// ----------------------------------------------------------------------------
// 5. WAVE 1-20 COMPOSITION TABLE & CO-OP COMPACT SNAPSHOT / DELTA ROUND-TRIP
// ----------------------------------------------------------------------------
function testWaveComposition1To20() {
  const rows = [];
  const rolesSeen1To20 = new Set();
  for (let w = 1; w <= 20; w++) {
    const sum = summarizeWaveRoleMix(w, 1);
    for (const r of ENEMY_ROLES) {
      if ((sum.roles[r] || 0) > 0) rolesSeen1To20.add(r);
    }
    rows.push(sum);
  }
  const allRolesPresent = ENEMY_ROLES.every((r) => rolesSeen1To20.has(r));
  const mixedLateActWaves = rows
    .filter((r) => r.waveNumber >= 9 && r.milestone === 'standard')
    .every((r) => ENEMY_ROLES.filter((role) => (r.roles[role] || 0) > 0).length >= 4);

  return {
    rows,
    allRolesPresent,
    mixedLateActWaves,
    pass: allRolesPresent && mixedLateActWaves
  };
}

function testCoopSnapshotDeltaSync() {
  const env = makeEnv(SEED + 88, 9, makePlayer(720, 460, 0));
  const wraith = spawnEnemy(env.ctx, 'wraith', { x: 640, y: 460 }, { instantSpawn: true, ignoreWaveScale: true });
  wraith.aiState = 'combo_windup';
  wraith.meleeAttackType = 'multi_combo';
  wraith.meleeComboStep = 2;
  wraith.meleeComboTotal = 3;
  wraith.strikeAngle = 0.25;
  wraith.telegraphLocked = true;
  wraith.parryable = true;

  const chanter = spawnEnemy(env.ctx, 'chanter', { x: 920, y: 460 }, { instantSpawn: true, ignoreWaveScale: true });
  chanter.aiState = 'summon_windup';
  chanter.summonTargets = [{ x: 860, y: 410 }, { x: 860, y: 510 }];

  const shielder = spawnEnemy(env.ctx, 'shieldbearer', { x: 780, y: 460 }, { instantSpawn: true, ignoreWaveScale: true });
  shielder.shieldBlockFlash = 0.20;
  shielder.meleeAttackType = 'ground_slam';
  shielder.aiState = 'slam_windup';

  const baseSnap = serializeWorldSnapshot(env.state);
  const keyframeBytes = Buffer.byteLength(JSON.stringify(baseSnap), 'utf8');

  // Tick 2: small movement only — static rl/sm MUST be omitted from delta!
  env.state.time += 0.04;
  wraith.x += 3;
  const nextSnap = serializeWorldSnapshot(env.state);
  const deltaSnap = encodeDeltaWorldSnapshot(nextSnap, baseSnap, 1);
  const deltaBytes = Buffer.byteLength(JSON.stringify(deltaSnap), 'utf8');
  const decoded = decodeDeltaWorldSnapshot(deltaSnap, baseSnap);

  const dWraith = deltaSnap.ed?.find((e) => e.id === wraith.id);
  const staticOmitted = Boolean(dWraith && !('rl' in dWraith) && !('sm' in dWraith));

  const buf = new WorldSnapshotBuffer(100);
  buf.pushSnapshot(1, baseSnap);
  buf.pushSnapshot(2, decoded);
  const guestState = {
    enemies: [],
    projectiles: [],
    mortars: [],
    spawnRifts: [],
    pickups: [],
    hazardZones: [],
    enemyArenaEffects: [],
    miasmaWaves: [],
    players: baseSnap.players
  };
  buf.stepAndApply(guestState, DT, {
    hydrateEnemy: (prev, se) => {
      const target = prev || { id: se.id };
      target.type = se.type;
      target.role = se.rl || target.role;
      target.aiState = se.aiState;
      target.meleeAttackType = se.mat || '';
      target.meleeComboStep = se.mcb || 0;
      target.meleeComboTotal = se.mct || 0;
      target.telegraphLocked = Boolean(se.telegraphLocked);
      target.strikeAngle = se.strikeAngle ?? 0;
      target.summonTargets = Array.isArray(se.smt) ? se.smt : [];
      if (se.sbf > 0) target.shieldBlockFlash = se.sbf;
      return target;
    }
  });
  for (let f = 0; f < 5; f++) interpolateWorldEntities(guestState, DT);

  const sWraith = baseSnap.enemies.find((e) => e.id === wraith.id);
  const sChanter = baseSnap.enemies.find((e) => e.id === chanter.id);
  const sShield = baseSnap.enemies.find((e) => e.id === shielder.id);
  const gWraith = guestState.enemies.find((e) => e.id === wraith.id);

  const fieldsOk = Boolean(
    sWraith?.rl === 'flanker' &&
    sWraith?.mat === 'multi_combo' &&
    sWraith?.mcb === 2 &&
    sWraith?.mct === 3 &&
    sChanter?.rl === 'summoner' &&
    Array.isArray(sChanter?.smt) &&
    sChanter.smt.length === 2 &&
    sShield?.rl === 'shielder' &&
    sShield?.mat === 'ground_slam' &&
    sShield?.sbf > 0 &&
    gWraith?.role === 'flanker' &&
    gWraith?.meleeAttackType === 'multi_combo' &&
    gWraith?.meleeComboStep === 2 &&
    gWraith?.telegraphLocked === true &&
    staticOmitted
  );

  return {
    keyframeBytes,
    deltaBytes,
    staticOmitted,
    fieldsOk,
    pass: fieldsOk && keyframeBytes < 4096 && deltaBytes < keyframeBytes
  };
}

// ----------------------------------------------------------------------------
// 6. OPTIONAL HEADLESS CHROME SCREENSHOT CAPTURE (--shots <dir>)
// ----------------------------------------------------------------------------
async function captureMeleeScreenshots(shotsDir) {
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

  const savedShots = [];
  try {
    // Part A: 5 solo arena screenshots showcasing each distinct melee telegraph + windup pose/flash
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(`${BASE_URL}?wave=9`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__SANCTUM__?.atlas?.loaded);
    await page.evaluate(() => {
      const S = window.__SANCTUM__;
      S.skipPlayTransition?.();
      if (S.state.mode !== 'playing') S.startNewRun(false);
      S.state.sandboxEmptyHold = true;
      S.state.pendingGroups = [];
      S.state.spawnRifts = [];
      S.state.projectiles = [];
      S.state.waveBannerTimer = 0;
      const wb = document.getElementById('wave-banner');
      if (wb) wb.classList.add('hidden');
    });

    const shotSpecs = [
      {
        file: '01-melee-lunge.png',
        enemyType: 'ghoul',
        aiState: 'lunge_windup',
        meleeAttackType: 'lunge',
        ex: 640, ey: 460, px: 760, py: 460,
        windupDur: 0.42, lockDur: 0.30, aiTimer: 0.14, strikeAngle: 0,
        parryable: true, locked: true
      },
      {
        file: '02-melee-wide-sweep.png',
        enemyType: 'knight',
        aiState: 'sweep_windup',
        meleeAttackType: 'wide_sweep',
        ex: 640, ey: 460, px: 790, py: 460,
        windupDur: 0.56, lockDur: 0.34, aiTimer: 0.18, strikeAngle: 0,
        sweepDir: 1, parryable: true, locked: true
      },
      {
        file: '03-melee-ground-slam.png',
        enemyType: 'shieldbearer',
        aiState: 'slam_windup',
        meleeAttackType: 'ground_slam',
        ex: 640, ey: 460, px: 795, py: 460,
        windupDur: 0.66, lockDur: 0.36, aiTimer: 0.16, strikeAngle: 0,
        parryable: true, locked: true
      },
      {
        file: '04-melee-multi-combo.png',
        enemyType: 'wraith',
        aiState: 'combo_windup',
        meleeAttackType: 'multi_combo',
        ex: 640, ey: 460, px: 765, py: 460,
        windupDur: 0.44, lockDur: 0.30, aiTimer: 0.14, strikeAngle: 0,
        comboStep: 2, comboTotal: 3, parryable: true, locked: true
      },
      {
        file: '05-melee-charge.png',
        enemyType: 'knight',
        aiState: 'charge_windup',
        meleeAttackType: 'charge',
        ex: 580, ey: 460, px: 830, py: 460,
        windupDur: 0.68, lockDur: 0.36, aiTimer: 0.18, strikeAngle: 0,
        parryable: true, locked: true
      }
    ];

    for (const spec of shotSpecs) {
      await page.evaluate((sp) => {
        const S = window.__SANCTUM__;
        S.state.mode = 'paused';
        S.state.enemies = [];
        S.state.projectiles = [];
        S.state.spawnRifts = [];
        S.player.x = sp.px;
        S.player.y = sp.py;
        S.player.facing = -1;
        S.player.aimAngle = Math.PI;
        S.player.hp = S.player.maxHp;
        S.player.downed = false;
        S.player.iframes = 0;
        const e = S.spawnEnemy(sp.enemyType, { x: sp.ex, y: sp.ey }, { instantSpawn: true, ignoreWaveScale: true });
        e.spawnTimer = 0;
        e.x = sp.ex;
        e.y = sp.ey;
        e.lockX = sp.ex;
        e.lockY = sp.ey;
        e.facing = 1;
        e.guardAngle = sp.strikeAngle;
        e.strikeAngle = sp.strikeAngle;
        e.aiState = sp.aiState;
        e.meleeAttackType = sp.meleeAttackType;
        e.meleeComboStep = sp.comboStep || 0;
        e.meleeComboTotal = sp.comboTotal || 0;
        e.sweepDir = sp.sweepDir || 1;
        e.windupDuration = sp.windupDur;
        e.lockDuration = sp.lockDur;
        e.aiTimer = sp.aiTimer;
        e.telegraphLocked = Boolean(sp.locked);
        e.parryable = Boolean(sp.parryable);
        // Freeze simulation & render deterministically on exact mid-windup frame
        S.state.mode = 'playing';
        S.renderArena();
        const wb = document.getElementById('wave-banner');
        if (wb) wb.classList.add('hidden');
      }, spec);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      // Re-stamp exact windup frame right before screenshot so rAF timer never drains aiTimer away
      await page.evaluate((sp) => {
        const S = window.__SANCTUM__;
        const e = S.state.enemies[0];
        if (e) {
          e.x = sp.ex;
          e.y = sp.ey;
          e.lockX = sp.ex;
          e.lockY = sp.ey;
          e.aiState = sp.aiState;
          e.meleeAttackType = sp.meleeAttackType;
          e.meleeComboStep = sp.comboStep || 0;
          e.meleeComboTotal = sp.comboTotal || 0;
          e.sweepDir = sp.sweepDir || 1;
          e.windupDuration = sp.windupDur;
          e.lockDuration = sp.lockDur;
          e.aiTimer = sp.aiTimer;
          e.telegraphLocked = Boolean(sp.locked);
          e.parryable = Boolean(sp.parryable);
          e.strikeAngle = sp.strikeAngle;
          e.guardAngle = sp.strikeAngle;
        }
        S.renderArena();
      }, spec);
      const outPath = path.join(shotsDir, spec.file);
      await page.screenshot({ path: outPath });
      savedShots.push(outPath);
    }
    await ctx.close();

    // Part B: Real 2-client Co-op Guest view showing synced melee & summoner telegraphs
    const ctxH = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const ctxG = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const pageH = await ctxH.newPage();
    const pageG = await ctxG.newPage();
    await Promise.all([
      pageH.goto(BASE_URL, { waitUntil: 'domcontentloaded' }),
      pageG.goto(BASE_URL, { waitUntil: 'domcontentloaded' })
    ]);
    await Promise.all([
      pageH.waitForFunction(() => window.__SANCTUM__?.atlas?.loaded),
      pageG.waitForFunction(() => window.__SANCTUM__?.atlas?.loaded)
    ]);
    const roomCode = await pageH.evaluate(async () => {
      await window.__SANCTUM__.net.createRoom('HOSTP4');
      return window.__SANCTUM__.net.roomCode;
    });
    await pageG.evaluate(async (code) => {
      await window.__SANCTUM__.net.joinRoom(code, 'GUESTP4');
      window.__SANCTUM__.net.setReady(true);
    }, roomCode);
    await pageH.waitForFunction(
      () => window.__SANCTUM__.net.roster.length === 2 && window.__SANCTUM__.net.roster.every((r) => r.isHost || r.ready)
    );
    await pageH.evaluate(() => window.__SANCTUM__.net.setReady(true));
    await pageH.waitForFunction(() => window.__SANCTUM__.net.roster.every((r) => r.ready));
    await pageH.evaluate(() => window.__SANCTUM__.net.startRun('keyboard'));
    await Promise.all([
      pageH.waitForFunction(() => window.__SANCTUM__.state.mode === 'playing'),
      pageG.waitForFunction(() => window.__SANCTUM__.state.mode === 'playing')
    ]);
    await new Promise((r) => setTimeout(r, 350));

    await pageH.evaluate(() => {
      const S = window.__SANCTUM__;
      S.state.sandboxEmptyHold = true;
      S.state.pendingGroups = [];
      S.state.spawnRifts = [];
      S.state.enemies = [];
      S.state.projectiles = [];
      S.player.x = 760;
      S.player.y = 560;
      const gp = S.state.players.find((p) => p && p !== S.player);
      if (gp) { gp.x = 840; gp.y = 430; gp._ackX = 840; gp._ackY = 430; }

      const k = S.spawnEnemy('knight', { x: 520, y: 420 }, { instantSpawn: true, ignoreWaveScale: true });
      k.spawnTimer = 0; k.aiState = 'charge_windup'; k.meleeAttackType = 'charge';
      k.strikeAngle = 0; k.lockX = 520; k.lockY = 420; k.windupDuration = 4.0; k.lockDuration = 3.0; k.aiTimer = 2.0;
      k.telegraphLocked = true; k.parryable = true;

      const sh = S.spawnEnemy('shieldbearer', { x: 650, y: 575 }, { instantSpawn: true, ignoreWaveScale: true });
      sh.spawnTimer = 0; sh.aiState = 'slam_windup'; sh.meleeAttackType = 'ground_slam';
      sh.strikeAngle = -0.2; sh.guardAngle = -0.2; sh.lockX = 650; sh.lockY = 575; sh.windupDuration = 4.0; sh.lockDuration = 3.0; sh.aiTimer = 2.0;
      sh.telegraphLocked = true; sh.parryable = true;

      const ch = S.spawnEnemy('chanter', { x: 960, y: 310 }, { instantSpawn: true, ignoreWaveScale: true });
      ch.spawnTimer = 0; ch.aiState = 'summon_windup'; ch.windupDuration = 4.0; ch.lockDuration = 3.0; ch.aiTimer = 2.0;
      ch.telegraphLocked = true; ch.summonTargets = [{ x: 900, y: 260 }, { x: 900, y: 365 }];
    });
    await new Promise((r) => setTimeout(r, 420));
    const coopShot = path.join(shotsDir, '06-coop-guest-telegraph-sync.png');
    await pageG.screenshot({ path: coopShot });
    savedShots.push(coopShot);

    await ctxG.close().catch(() => {});
    await ctxH.close().catch(() => {});
  } finally {
    await browser.close().catch(() => {});
  }
  return savedShots;
}

function runAllChecks() {
  return {
    rusher: testRusherClosingSpeed(),
    flanker: testFlankerCircleBehind(),
    kiter: testKiterDistanceKept(),
    shielder: testShielderFrontalBlockAndFlankPunish(),
    summoner: testSummonerSpawns(),
    melee: testFiveMeleeAttacksAndParry(),
    separation: testSeparationAndPerf(),
    bulletAvoidance: testBulletAvoidance(),
    waves: testWaveComposition1To20(),
    coopSync: testCoopSnapshotDeltaSync()
  };
}

async function main() {
  const runA = runAllChecks();
  const runB = runAllChecks();
  const stripNonPhys = (r) => ({
    ...r,
    separation: { ...r.separation, avgFrameMs: 0 },
    coopSync: { ...r.coopSync, keyframeBytes: 0, deltaBytes: 0 }
  });
  const deterministic = JSON.stringify(stripNonPhys(runA)) === JSON.stringify(stripNonPhys(runB));

  console.log(`=== SANCTUM P4 ENEMY INTELLIGENCE & MELEE VARIETY CHECK (seed=${SEED}, determinism=${deterministic ? 'PASS' : 'FAIL'}) ===\n`);

  console.log('1) ENEMY ROLE BEHAVIORS:');
  console.log(`  [${runA.rusher.pass ? 'PASS' : 'FAIL'}] RUSHER   (ghoul)        | closeTime=${runA.rusher.closingTimeSec}s (from ${runA.rusher.startDistPx}px vs shielder=${runA.rusher.shielderClosingTimeSec}s) | avgClose=${runA.rusher.avgClosingSpeedPxS} px/s | peak=${runA.rusher.peakClosingSpeedPxS} px/s`);
  console.log(`  [${runA.flanker.pass ? 'PASS' : 'FAIL'}] FLANKER  (wraith)       | start=${runA.flanker.startAngleDeg} deg -> avgSteerBehind=${runA.flanker.avgSteerBehindAngleDeg} deg | maxSteer=${runA.flanker.maxSteerBehindAngleDeg} deg | maxBlink=${runA.flanker.maxBlinkBehindAngleDeg} deg | avgAttack=${runA.flanker.avgAttackAngleDeg} deg`);
  console.log(`  [${runA.kiter.pass ? 'PASS' : 'FAIL'}] KITER    (acolyte/xbow) | acolyteAvg=${runA.kiter.acolyteAvgDistPx} px | crossbowAvg=${runA.kiter.crossbowAvgDistPx} px | combinedAvg=${runA.kiter.kiterAvgDistPx} px`);
  console.log(`  [${runA.shielder.pass ? 'PASS' : 'FAIL'}] SHIELDER (shieldbearer) | frontalBlock=${runA.shielder.frontalBlockRatePct}% (dmg=${runA.shielder.frontalDmgTotal}) | side/backPunish=${runA.shielder.flankPunishRatePct}% (minDmg=${runA.shielder.flankMinDmgOn25Base} on 25 base) | staggerDropsShield=${runA.shielder.staggerDropsShield} | interposeAlly=${runA.shielder.interposedForAlly}`);
  console.log(`  [${runA.summoner.pass ? 'PASS' : 'FAIL'}] SUMMONER (chanter)      | ritualWindup=${runA.summoner.sawRitualWindup} | spawnsCreated=${runA.summoner.summonsCreated} | activeMinions=${runA.summoner.activeSummonedMinions} | maxSimultaneous=${runA.summoner.maxSimultaneousSummons} (cap<=2)`);

  console.log('\n2) 5 DISTINCT MELEE ATTACKS (1:1 SHAPE + PARRY 6f + SHIELD + GUARD BREAK):');
  for (const m of runA.melee.results) {
    console.log(`  [${m.pass ? 'PASS' : 'FAIL'}] ${m.attackType.padEnd(12)} | shape=${m.shape.padEnd(6)} | dmg=${String(m.dmgDealt).padStart(2)} | hitIn=${m.hitInside} | missOut=${m.missedOutside} | parry6f=${m.parryOk} | shield=${m.shieldBlockOk} | closed7f+GB=${m.closedAfter6fAndGuardBreakOk}`);
  }

  console.log('\n3) SEPARATION & SPATIAL-GRID PERFORMANCE (32 ENEMIES):');
  console.log(`  [${runA.separation.pass ? 'PASS' : 'FAIL'}] count=${runA.separation.enemyCount} | minCenterDist=${runA.separation.minCenterDistPx} px | minEdgeGap=${runA.separation.minEdgeGapPx} px | minRadiusRatio=${runA.separation.minRadiusRatio} | overlaps=${runA.separation.overlapPairs} | avgFrame=${runA.separation.avgFrameMs} ms`);

  console.log('\n4) FRIENDLY-BULLET AVOIDANCE (SAME-SEED A/B COMPARISON):');
  console.log(`  [${runA.bulletAvoidance.pass ? 'PASS' : 'FAIL'}] shots=${runA.bulletAvoidance.shotsFired} | baselineHits=${runA.bulletAvoidance.baselineHits} -> avoidanceHits=${runA.bulletAvoidance.avoidanceHits} | avoided=${runA.bulletAvoidance.hitsAvoided} (-${runA.bulletAvoidance.reductionPct}%)`);

  console.log('\n5) CO-OP COMPACT SNAPSHOT & DELTA SYNC:');
  console.log(`  [${runA.coopSync.pass ? 'PASS' : 'FAIL'}] keyframeBytes=${runA.coopSync.keyframeBytes} | deltaBytes=${runA.coopSync.deltaBytes} | staticRlSmOmitted=${runA.coopSync.staticOmitted} | fieldsSynced=${runA.coopSync.fieldsOk}`);

  console.log('\n6) WAVE 1-20 ROLE COMPOSITION TABLE:');
  console.log('  Wave | Title                    | Rush | Flank | Kite | Shld | Summ | Wdn/Boss | Total');
  console.log('  -----+--------------------------+------+-------+------+------+------+----------+------');
  for (const r of runA.waves.rows) {
    const wb = r.bosses > 0 ? `Boss(${r.bosses})` : r.wardens > 0 ? `Wdn(${r.wardens})` : '-';
    console.log(
      `  W${String(r.waveNumber).padStart(2, ' ')}  | ${r.title.slice(0, 24).padEnd(24)} | ${String(r.roles.rusher).padStart(4)} | ${String(r.roles.flanker).padStart(5)} | ${String(r.roles.kiter).padStart(4)} | ${String(r.roles.shielder).padStart(4)} | ${String(r.roles.summoner).padStart(4)} | ${wb.padStart(8)} | ${String(r.totalHostiles).padStart(5)}`
    );
  }

  const shotsIdx = process.argv.indexOf('--shots');
  if (shotsIdx >= 0 && process.argv[shotsIdx + 1]) {
    const shots = await captureMeleeScreenshots(process.argv[shotsIdx + 1]);
    console.log(`\n7) SCREENSHOTS CAPTURED (${shots.length}):`);
    for (const s of shots) console.log(`  - ${s}`);
  }

  const allPass =
    deterministic &&
    runA.rusher.pass &&
    runA.flanker.pass &&
    runA.kiter.pass &&
    runA.shielder.pass &&
    runA.summoner.pass &&
    runA.melee.pass &&
    runA.separation.pass &&
    runA.bulletAvoidance.pass &&
    runA.waves.pass &&
    runA.coopSync.pass;

  console.log(`\nOVERALL P4 AICHECK: ${allPass ? 'PASS' : 'FAIL'}`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
