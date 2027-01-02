#!/usr/bin/env node
/* ============================================================================
 * SANCTUM — Deterministic Headless Verification for P3 Projectile Visual Language
 * Zero-dependency Node ES Module (tools/projcheck.mjs)
 *
 * Verifies:
 *   1. Visual code invariants (size=damage, color=effect, shape=family,
 *      parryable color === real parry logic, unparryable === unblockable)
 *   2. Slow effect applies (-35% move speed for 2.5s; blocked by shield; lands on guard break)
 *   3. Poison/DOT effect applies (4 dmg every 0.5s for 3.0s = 24 DOT dmg; bypasses shield/iframes)
 *   4. Parryable (Blue) reflects in 6-frame window with 0 dmg; Unparryable (White/Gold)
 *      cannot be parried and shatters shield; Red/Purple/Green cannot be parried;
 *      guard break lands full hit
 *   5. All 5 movement families (accelerating, sine, boomerang, homing, splitting)
 *   6. Co-op snapshot serialization & guest interpolation round-trip (public/net.js)
 * ============================================================================ */

import {
  STATUS_EFFECT_CONFIG,
  EFFECT_PALETTES,
  PROJECTILE_SIZE_TIERS,
  VALID_EFFECTS,
  VALID_SHAPES,
  resolveProjectileEffect,
  resolveProjectileShape,
  resolveProjectileSizeTier,
  resolveProjectileMoveType,
  isProjectileParryable,
  isProjectileUnblockable,
  stepProjectileMotion,
  getPlayerSlowMult,
  buildProjectileGalleryItems,
  emitBulletRing,
  emitSpiralStep,
  emitAimedBurstPellet,
  emitShotgunFan,
  emitBulletWallWithGaps,
  emitSlowBigOrbs,
  emitBoomerangVolley,
  emitSplittingOrb,
  emitSineWaveFan
} from '../public/projectiles.js';
import {
  normalizeCtx,
  updateEnemiesSystem,
  moveAndSlideEntity
} from '../public/enemies.js';
import {
  serializeWorldSnapshot,
  interpolateWorldEntities
} from '../public/net.js';

const DT = 1 / 60;
const PLAYER_SPRINT_SPEED = 338;
const PARRY_WINDOW_SEC = 6 / 60;

function makeArena() {
  return { w: 1440, h: 920, wallPad: 56, pillars: [] };
}

function makePlayer(x = 720, y = 460) {
  return {
    id: 'p1',
    slot: 0,
    callsign: 'TESTER',
    connected: true,
    x,
    y,
    vx: 0,
    vy: 0,
    moveVelX: 0,
    moveVelY: 0,
    radius: 14,
    bulletRadius: 9,
    hp: 100,
    maxHp: 100,
    downed: false,
    iframes: 0,
    hurtFlash: 0,
    dashTimer: 0,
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
    damageTakenTotal: 0,
    poisonDotDamageTotal: 0,
    dotTickLog: []
  };
}

function makeHeadlessEnv(player) {
  const arena = makeArena();
  const state = {
    time: 0,
    waveIndex: 0,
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
  const ctx = normalizeCtx({ state, arena });
  return { state, arena, player, ctx };
}

function stepEnv(env, frames, moveRight = false) {
  for (let f = 0; f < frames; f++) {
    env.state.time = Number((env.state.time + DT).toFixed(6));
    if (moveRight && !env.player.downed && env.player.hp > 0) {
      const spd = PLAYER_SPRINT_SPEED * getPlayerSlowMult(env.player);
      moveAndSlideEntity(env.player, spd * DT, 0, env.arena);
    }
    if (env.player.iframes > 0) env.player.iframes = Math.max(0, env.player.iframes - DT);
    if (env.player.shieldPowerWindow > 0) {
      env.player.shieldPowerWindow = Math.max(0, env.player.shieldPowerWindow - DT);
      if (env.player.shieldPowerWindow <= 1e-6) env.player.shieldPowerWindow = 0;
    }
    updateEnemiesSystem(env.ctx, DT);
  }
}

// ----------------------------------------------------------------------------
// 1. Visual Code Invariants
// ----------------------------------------------------------------------------
function testVisualCodeInvariants() {
  const gallery = buildProjectileGalleryItems(1440, 920);
  const emitted = [];
  const arena = makeArena();
  emitBulletRing(emitted, null, 720, 460, { count: 6, heavyEvery: 2, damage: 22, heavyDamage: 38 });
  emitSpiralStep(emitted, null, 720, 460, { arms: 4, damage: 24, dualCounter: true, counterDamage: 36, counterEffect: 'slow' });
  emitAimedBurstPellet(emitted, null, 720, 460, 0, { damage: 24 });
  emitShotgunFan(emitted, null, 720, 460, 0, { count: 5, damage: 24, heavyDamage: 44, heavyCrescent: true });
  emitBulletWallWithGaps(emitted, null, 720, 460, 0, arena, { slots: 7, damage: 36 });
  emitSlowBigOrbs(emitted, null, 720, 460, 0, { count: 1, damage: 50, unblockable: true });
  emitSlowBigOrbs(emitted, null, 720, 460, 0, { count: 1, damage: 48, effect: 'slow', homingRate: 0.6 });
  emitBoomerangVolley(emitted, null, 720, 460, 0, { count: 2, damage: 28, effect: 'parryable' });
  emitSplittingOrb(emitted, null, 720, 460, 0, { count: 1, damage: 34, effect: 'poison', splitCount: 4 });
  emitSineWaveFan(emitted, null, 720, 460, 0, { count: 2, damage: 26, effect: 'poison' });

  const all = [...gallery, ...emitted];
  const effectsSeen = new Set();
  const shapesSeen = new Set();
  const movesSeen = new Set();
  const sizesSeen = new Set();
  let parryColorMismatches = 0;
  let unblockableColorMismatches = 0;
  let sizeTierMismatches = 0;

  for (const p of all) {
    const ef = resolveProjectileEffect(p);
    const sh = resolveProjectileShape(p);
    const mv = resolveProjectileMoveType(p);
    const sz = resolveProjectileSizeTier(p);
    effectsSeen.add(ef);
    shapesSeen.add(sh);
    movesSeen.add(mv);
    sizesSeen.add(sz);

    if (isProjectileParryable(p) !== (ef === 'parryable')) parryColorMismatches++;
    if (isProjectileUnblockable(p) !== (ef === 'unparryable')) unblockableColorMismatches++;
    const dmg = Number(p.damage) || 20;
    const expectedSz = dmg >= 40 ? 'large' : dmg >= 25 ? 'medium' : 'small';
    if (sz !== expectedSz) sizeTierMismatches++;
  }

  const allEffectsPresent = VALID_EFFECTS.every((e) => effectsSeen.has(e));
  const allShapesPresent = VALID_SHAPES.every((s) => shapesSeen.has(s));
  const requiredMoves = ['accelerating', 'sine', 'boomerang', 'homing', 'splitting'];
  const allMovesPresent = requiredMoves.every((m) => movesSeen.has(m));
  const allSizesPresent = ['small', 'medium', 'large'].every((s) => sizesSeen.has(s));
  const scalesMonotonic =
    PROJECTILE_SIZE_TIERS.small.scale < PROJECTILE_SIZE_TIERS.medium.scale &&
    PROJECTILE_SIZE_TIERS.medium.scale < PROJECTILE_SIZE_TIERS.large.scale;

  return {
    checkedCount: all.length,
    effectsSeen: [...effectsSeen],
    shapesSeen: [...shapesSeen],
    movesSeen: [...movesSeen],
    sizesSeen: [...sizesSeen],
    parryColorMismatches,
    unblockableColorMismatches,
    sizeTierMismatches,
    scalesMonotonic,
    pass: Boolean(
      allEffectsPresent &&
        allShapesPresent &&
        allMovesPresent &&
        allSizesPresent &&
        scalesMonotonic &&
        parryColorMismatches === 0 &&
        unblockableColorMismatches === 0 &&
        sizeTierMismatches === 0
    )
  };
}

// ----------------------------------------------------------------------------
// 2. Slow Effect Test (Purple)
// ----------------------------------------------------------------------------
function testSlowEffect() {
  // Baseline un-slowed speed over 1.0s
  const envBase = makeHeadlessEnv(makePlayer(200, 460));
  const x0Base = envBase.player.x;
  stepEnv(envBase, 60, true);
  const baseSpeed = Number((envBase.player.x - x0Base).toFixed(2));

  // Hit by Purple slow projectile (damage: 20)
  const env = makeHeadlessEnv(makePlayer(200, 460));
  env.state.projectiles.push({
    kind: 'orb',
    shape: 'homing',
    effect: 'slow',
    moveType: 'homing',
    parryable: false,
    friendly: false,
    x: 208,
    y: 460,
    vx: -200,
    vy: 0,
    angle: Math.PI,
    radius: 10,
    damage: 20,
    life: 2.0,
    maxLife: 2.0
  });
  stepEnv(env, 1, false);
  const slowTimerOnHit = Number(env.player.slowTimer.toFixed(2));
  const hpAfterHit = env.player.hp;
  const xStartSlow = env.player.x;
  stepEnv(env, 60, true); // Move right for 1.0s while slowed
  const slowedSpeed = Number((env.player.x - xStartSlow).toFixed(2));
  const reductionPct = Number((((baseSpeed - slowedSpeed) / baseSpeed) * 100).toFixed(2));

  // Wait out remaining 1.55s so slow expires cleanly
  stepEnv(env, 95, false);
  const slowExpired = env.player.slowTimer === 0;
  env.player.x = 200;
  stepEnv(env, 60, true);
  const restoredSpeed = Number((env.player.x - 200).toFixed(2));

  // Shield block prevents slow
  const envShield = makeHeadlessEnv(makePlayer(500, 460));
  envShield.player.shieldActive = true;
  envShield.player.shieldEndurance = 100;
  envShield.state.projectiles.push({
    kind: 'orb',
    shape: 'orb',
    effect: 'slow',
    parryable: false,
    friendly: false,
    x: 516,
    y: 460,
    vx: -200,
    vy: 0,
    angle: Math.PI,
    radius: 10,
    damage: 24,
    life: 2.0,
    maxLife: 2.0
  });
  stepEnv(envShield, 2, false);
  const shieldBlockedSlow = envShield.player.hp === 100 && envShield.player.slowTimer === 0 && envShield.player.shieldEndurance === 76;

  return {
    baseSpeedPxPerSec: baseSpeed,
    slowedSpeedPxPerSec: slowedSpeed,
    reductionPct,
    expectedReductionPct: STATUS_EFFECT_CONFIG.slow.reductionPct,
    slowTimerOnHit,
    hpAfterHit,
    slowExpired,
    restoredSpeedPxPerSec: restoredSpeed,
    shieldBlockedSlow,
    pass: Boolean(
      Math.abs(baseSpeed - 338) <= 0.5 &&
        Math.abs(reductionPct - STATUS_EFFECT_CONFIG.slow.reductionPct) <= 0.5 &&
        slowTimerOnHit >= 2.45 &&
        hpAfterHit === 80 &&
        slowExpired &&
        Math.abs(restoredSpeed - 338) <= 0.5 &&
        shieldBlockedSlow
    )
  };
}

// ----------------------------------------------------------------------------
// 3. Poison / DOT Effect Test (Green)
// ----------------------------------------------------------------------------
function testPoisonDotEffect() {
  const env = makeHeadlessEnv(makePlayer(500, 460));
  env.state.projectiles.push({
    kind: 'orb',
    shape: 'orb',
    effect: 'poison',
    moveType: 'straight',
    parryable: false,
    friendly: false,
    x: 508,
    y: 460,
    vx: -200,
    vy: 0,
    angle: Math.PI,
    radius: 10,
    damage: 18,
    life: 2.0,
    maxLife: 2.0
  });
  stepEnv(env, 1, false);
  const hpAfterInitialHit = env.player.hp;
  const poisonTimerOnHit = Number(env.player.poisonTimer.toFixed(2));

  // Raise Shield Bubble during DOT to verify poison ticks through active shield!
  env.player.shieldActive = true;
  env.player.shieldEndurance = 100;
  stepEnv(env, 185, false); // 3.08s (> 3.0s duration)

  const tickCount = env.player.dotTickLog.length;
  const totalDotDmg = env.player.poisonDotDamageTotal;
  const hpAfterDot = env.player.hp;
  const poisonExpired = env.player.poisonTimer === 0;

  // Shield block on initial hit prevents poison application
  const envBlock = makeHeadlessEnv(makePlayer(500, 460));
  envBlock.player.shieldActive = true;
  envBlock.player.shieldEndurance = 100;
  envBlock.state.projectiles.push({
    kind: 'orb',
    shape: 'orb',
    effect: 'poison',
    parryable: false,
    friendly: false,
    x: 516,
    y: 460,
    vx: -200,
    vy: 0,
    angle: Math.PI,
    radius: 10,
    damage: 18,
    life: 2.0,
    maxLife: 2.0
  });
  stepEnv(envBlock, 120, false);
  const shieldBlockedPoison =
    envBlock.player.hp === 100 && envBlock.player.poisonTimer === 0 && envBlock.player.poisonDotDamageTotal === 0;

  return {
    hpAfterInitialHit,
    poisonTimerOnHit,
    tickCount,
    totalDotDmg,
    expectedDotDmg: STATUS_EFFECT_CONFIG.poison.totalDamage,
    hpAfterDot,
    poisonExpired,
    tickTimes: env.player.dotTickLog.map((x) => x.t),
    shieldBlockedPoison,
    pass: Boolean(
      hpAfterInitialHit === 82 &&
        poisonTimerOnHit >= 2.95 &&
        tickCount === 6 &&
        totalDotDmg === STATUS_EFFECT_CONFIG.poison.totalDamage &&
        hpAfterDot === 58 &&
        poisonExpired &&
        shieldBlockedPoison
    )
  };
}

// ----------------------------------------------------------------------------
// 4. Parryable (Blue) vs Unparryable (White/Gold) vs Shield-Only & Guard Break
// ----------------------------------------------------------------------------
function testParryAndUnparryableRules() {
  // 4a. Blue (parryable) reflects cleanly in 6-frame window with 0 damage taken
  const envBlue = makeHeadlessEnv(makePlayer(500, 460));
  envBlue.player.shieldActive = true;
  envBlue.player.shieldPowerWindow = PARRY_WINDOW_SEC;
  envBlue.state.projectiles.push({
    kind: 'orb',
    shape: 'shard',
    effect: 'parryable',
    parryable: true,
    unblockable: false,
    friendly: false,
    x: 522,
    y: 460,
    vx: -260,
    vy: 0,
    angle: Math.PI,
    radius: 9,
    damage: 24,
    life: 2.0,
    maxLife: 2.0
  });
  stepEnv(envBlue, 4, false);
  const pBlue = envBlue.state.projectiles[0];
  const blueParried = Boolean(
    pBlue && pBlue.friendly && pBlue.deflected && pBlue.damage === 72 && envBlue.player.hp === 100 && envBlue.player.empowered
  );

  // 4b. White/Gold (unparryable / unblockable) CANNOT be parried and shatters shield!
  const envGold = makeHeadlessEnv(makePlayer(500, 460));
  envGold.player.shieldActive = true;
  envGold.player.shieldPowerWindow = PARRY_WINDOW_SEC;
  envGold.player.shieldEndurance = 100;
  envGold.state.projectiles.push({
    kind: 'boss_wave',
    shape: 'wave',
    effect: 'unparryable',
    unblockable: true,
    parryable: false,
    friendly: false,
    x: 514,
    y: 460,
    vx: -260,
    vy: 0,
    angle: Math.PI,
    radius: 16,
    damage: 50,
    life: 2.0,
    maxLife: 2.0
  });
  stepEnv(envGold, 4, false);
  const goldNotParriedAndShattered = Boolean(
    !envGold.player.empowered &&
      !envGold.player.shieldActive &&
      envGold.player.shieldLockoutTimer >= 3.9 &&
      envGold.player.hp === 50 &&
      envGold.state.projectiles.length === 0
  );

  // 4c. Red (damage) cannot be parried inside 6-frame window (absorbed by shield endurance instead)
  const envRed = makeHeadlessEnv(makePlayer(500, 460));
  envRed.player.shieldActive = true;
  envRed.player.shieldPowerWindow = PARRY_WINDOW_SEC;
  envRed.player.shieldEndurance = 100;
  envRed.state.projectiles.push({
    kind: 'orb',
    shape: 'orb',
    effect: 'damage',
    parryable: false,
    unblockable: false,
    friendly: false,
    x: 518,
    y: 460,
    vx: -240,
    vy: 0,
    angle: Math.PI,
    radius: 11,
    damage: 34,
    life: 2.0,
    maxLife: 2.0
  });
  stepEnv(envRed, 4, false);
  const redNotParriedButBlocked = Boolean(
    !envRed.player.empowered &&
      envRed.player.hp === 100 &&
      envRed.player.shieldEndurance === 66 &&
      envRed.state.projectiles.length === 0
  );

  // 4d. Guard break on Purple slow projectile (18 endurance vs 46 dmg -> full 46 dmg + slow!)
  const envBreak = makeHeadlessEnv(makePlayer(500, 460));
  envBreak.player.shieldActive = true;
  envBreak.player.shieldPowerWindow = 0;
  envBreak.player.shieldEndurance = 18;
  envBreak.state.projectiles.push({
    kind: 'orb',
    shape: 'orb',
    effect: 'slow',
    parryable: false,
    unblockable: false,
    friendly: false,
    x: 516,
    y: 460,
    vx: -240,
    vy: 0,
    angle: Math.PI,
    radius: 15,
    damage: 46,
    life: 2.0,
    maxLife: 2.0
  });
  stepEnv(envBreak, 3, false);
  const guardBreakFullHitAndStatus = Boolean(
    !envBreak.player.shieldActive &&
      envBreak.player.shieldEndurance === 0 &&
      envBreak.player.shieldLockoutTimer >= 3.9 &&
      envBreak.player.hp === 54 &&
      envBreak.player.slowTimer >= 2.4
  );

  return {
    blueParried,
    blueDmgTaken: 100 - envBlue.player.hp,
    goldNotParriedAndShattered,
    goldDmgTaken: 100 - envGold.player.hp,
    redNotParriedButBlocked,
    redEnduranceLeft: envRed.player.shieldEndurance,
    guardBreakFullHitAndStatus,
    guardBreakHpLeft: envBreak.player.hp,
    pass: Boolean(
      blueParried &&
        goldNotParriedAndShattered &&
        redNotParriedButBlocked &&
        guardBreakFullHitAndStatus
    )
  };
}

// ----------------------------------------------------------------------------
// 5. All 5 Movement Families Physics Verification
// ----------------------------------------------------------------------------
function testMovementFamilies() {
  // 5a. Accelerating shard
  const accList = [];
  emitAimedBurstPellet(accList, null, 200, 460, 0, { speed: 320, accel: 300, maxSpeed: 560, moveType: 'accelerating' });
  const pAcc = accList[0];
  const accStartSpd = Math.hypot(pAcc.vx, pAcc.vy);
  for (let f = 0; f < 48; f++) stepProjectileMotion(pAcc, DT, [], null, false);
  const accEndSpd = Math.hypot(pAcc.vx, pAcc.vy);
  const accPass = accEndSpd > accStartSpd + 160;

  // 5b. Sine wave
  const sineList = [];
  emitSineWaveFan(sineList, null, 200, 460, 0, { count: 1, speed: 240, sineAmp: 46, sineFreq: 7.5 });
  const pSine = sineList[0];
  let minY = pSine.y, maxY = pSine.y;
  for (let f = 0; f < 90; f++) {
    stepProjectileMotion(pSine, DT, [], null, false);
    if (pSine.y < minY) minY = pSine.y;
    if (pSine.y > maxY) maxY = pSine.y;
  }
  const sinePass = maxY - 460 >= 38 && 460 - minY >= 38;

  // 5c. Boomerang spiral
  const boomList = [];
  emitBoomerangVolley(boomList, null, 500, 460, 0, { count: 1, speed: 360, boomerangTime: 0.8 });
  const pBoom = boomList[0];
  const startX = pBoom.x;
  let apexX = startX;
  for (let f = 0; f < 105; f++) {
    stepProjectileMotion(pBoom, DT, [], null, false);
    if (pBoom.x > apexX) apexX = pBoom.x;
  }
  const boomPass = apexX - startX >= 120 && pBoom.vx < -150 && pBoom.x < apexX - 80;

  // 5d. Homing comet
  const homList = [];
  emitSlowBigOrbs(homList, null, 200, 460, 0, { count: 1, speed: 200, homingRate: 1.8, effect: 'slow' });
  const pHom = homList[0];
  const targetPl = makePlayer(500, 260); // offset sharply upward (-33.7 deg)
  const err0 = Math.abs(Math.atan2(targetPl.y - pHom.y, targetPl.x - pHom.x) - Math.atan2(pHom.vy, pHom.vx));
  for (let f = 0; f < 45; f++) stepProjectileMotion(pHom, DT, [targetPl], null, false);
  const err1 = Math.abs(Math.atan2(targetPl.y - pHom.y, targetPl.x - pHom.x) - Math.atan2(pHom.vy, pHom.vx));
  const homPass = err1 < err0 * 0.35 && pHom.y < 440;

  // 5e. Splitting orb
  const splitList = [];
  emitSplittingOrb(splitList, null, 400, 460, 0, { count: 1, speed: 180, effect: 'poison', splitCount: 4, splitTime: 0.75 });
  const pSplit = splitList[0];
  const children = [];
  for (let f = 0; f < 55 && !pSplit.dead; f++) {
    stepProjectileMotion(pSplit, DT, [], (c) => children.push(c), false);
  }
  const splitPass = pSplit.dead && children.length === 4 && children.every((c) => c.effect === 'poison' && c.splitCount === 0);

  return {
    accelerating: { startSpd: Math.round(accStartSpd), endSpd: Math.round(accEndSpd), pass: accPass },
    sine: { minOffY: Number((minY - 460).toFixed(1)), maxOffY: Number((maxY - 460).toFixed(1)), pass: sinePass },
    boomerang: { apexDist: Math.round(apexX - startX), endVx: Math.round(pBoom.vx), returnedDist: Math.round(apexX - pBoom.x), pass: boomPass },
    homing: { errStartDeg: Number(((err0 * 180) / Math.PI).toFixed(1)), errEndDeg: Number(((err1 * 180) / Math.PI).toFixed(1)), pass: homPass },
    splitting: { parentDead: pSplit.dead, childCount: children.length, pass: splitPass },
    pass: Boolean(accPass && sinePass && boomPass && homPass && splitPass)
  };
}

// ----------------------------------------------------------------------------
// 6. Co-op Snapshot Serialization & Guest Interpolation Round-Trip
// ----------------------------------------------------------------------------
function testCoopSnapshotRoundTrip() {
  const hostPl = makePlayer(600, 460);
  const guestPl = makePlayer(820, 460);
  guestPl.slot = 1;
  guestPl.id = 'p2';
  guestPl.slowTimer = 2.15;
  guestPl.slowMaxTimer = 2.5;
  guestPl.slowMult = 0.65;
  guestPl.poisonTimer = 2.6;
  guestPl.poisonMaxTimer = 3.0;

  const hostState = {
    waveIndex: 9,
    wavesCleared: 9,
    kills: 42,
    players: [hostPl, guestPl],
    enemies: [],
    spawnRifts: [],
    pickups: [],
    projectiles: buildProjectileGalleryItems(1440, 920),
    mortars: [],
    hazardZones: [],
    enemyArenaEffects: [],
    miasmaWaves: []
  };

  const snap = serializeWorldSnapshot(hostState);
  const jsonBytes = Buffer.byteLength(JSON.stringify(snap), 'utf8');
  const guestSnapPl = snap.players.find((p) => p.slot === 1);
  const statusSynced = Boolean(
    guestSnapPl &&
      Math.abs(guestSnapPl.slt - 2.15) < 0.02 &&
      Math.abs(guestSnapPl.slm - 0.65) < 0.02 &&
      Math.abs(guestSnapPl.pst - 2.6) < 0.02
  );

  // Reconstruct on guest and step 30 frames of interpolation
  const guestProjectiles = snap.projectiles.map((sp) => ({
    netId: sp.netId,
    x: sp.x,
    y: sp.y,
    _netTargetX: sp.x,
    _netTargetY: sp.y,
    _netLastUpdate: Date.now(),
    vx: sp.vx,
    vy: sp.vy,
    angle: sp.angle,
    life: sp.life,
    kind: sp.kind || 'orb',
    effect: sp.ef,
    shape: sp.sh,
    moveType: sp.mv || 'straight',
    unblockable: Boolean(sp.unblockable),
    parryable: sp.pa === 1 ? true : sp.pa === 0 ? false : undefined,
    damage: sp.damage || 20,
    radius: sp.radius || 9,
    accel: sp.ac || 0,
    maxSpeed: sp.ms || 0,
    sineAmp: sp.sa || 0,
    sineFreq: sp.sf || 0,
    sinePhase: sp.sp || 0,
    boomerangTime: sp.bt || 0,
    baseAngle: sp.ba,
    baseSpeed: sp.bs,
    homingRate: sp.hr || 0,
    splitCount: sp.sc || 0,
    age: sp.ag || 0
  }));

  const guestEffects = new Set(guestProjectiles.map((p) => resolveProjectileEffect(p)));
  const guestShapes = new Set(guestProjectiles.map((p) => resolveProjectileShape(p)));
  const guestMoves = new Set(guestProjectiles.map((p) => resolveProjectileMoveType(p)));

  const guestState = { players: [guestPl], enemies: [], projectiles: guestProjectiles, mortars: [], spawnRifts: [], pickups: [] };
  const boomBefore = guestProjectiles.find((p) => p.moveType === 'boomerang').x;
  for (let f = 0; f < 30; f++) interpolateWorldEntities(guestState, DT);
  const boomAfter = guestProjectiles.find((p) => p.moveType === 'boomerang').x;

  return {
    snapshotBytes: jsonBytes,
    projectileCount: snap.projectiles.length,
    statusSynced,
    allEffectsSynced: VALID_EFFECTS.every((e) => guestEffects.has(e)),
    allShapesSynced: VALID_SHAPES.every((s) => guestShapes.has(s)),
    allMovesSynced: ['accelerating', 'sine', 'boomerang', 'homing', 'splitting'].every((m) => guestMoves.has(m)),
    guestInterpMovedBoomerang: Math.abs(boomAfter - boomBefore) > 50,
    pass: Boolean(
      jsonBytes < 65536 &&
        statusSynced &&
        VALID_EFFECTS.every((e) => guestEffects.has(e)) &&
        VALID_SHAPES.every((s) => guestShapes.has(s)) &&
        ['accelerating', 'sine', 'boomerang', 'homing', 'splitting'].every((m) => guestMoves.has(m)) &&
        Math.abs(boomAfter - boomBefore) > 50
    )
  };
}

const r1 = testVisualCodeInvariants();
const r2 = testSlowEffect();
const r3 = testPoisonDotEffect();
const r4 = testParryAndUnparryableRules();
const r5 = testMovementFamilies();
const r6 = testCoopSnapshotRoundTrip();

console.log('=== SANCTUM P3 PROJECTILE LANGUAGE & EFFECT VERIFICATION ===\n');
console.log(`[${r1.pass ? 'PASS' : 'FAIL'}] 1) VISUAL CODE INVARIANTS | checked=${r1.checkedCount} | parryMismatches=${r1.parryColorMismatches} | unblockMismatches=${r1.unblockableColorMismatches} | sizeMismatches=${r1.sizeTierMismatches} | effects=${r1.effectsSeen.join(',')} | shapes=${r1.shapesSeen.join(',')}`);
console.log(`[${r2.pass ? 'PASS' : 'FAIL'}] 2) SLOW EFFECT (PURPLE)  | base=${r2.baseSpeedPxPerSec}px/s -> slowed=${r2.slowedSpeedPxPerSec}px/s (-${r2.reductionPct}%, target -${r2.expectedReductionPct}%) | dur=${r2.slowTimerOnHit}s | restored=${r2.restoredSpeedPxPerSec}px/s | shieldBlocksSlow=${r2.shieldBlockedSlow}`);
console.log(`[${r3.pass ? 'PASS' : 'FAIL'}] 3) POISON DOT (GREEN)    | initHitHP=${r3.hpAfterInitialHit} | ticks=${r3.tickCount} (${r3.tickTimes.join('s, ')}s) | dotTotal=${r3.totalDotDmg} (target ${r3.expectedDotDmg}) | finalHP=${r3.hpAfterDot} | shieldBlocksInitial=${r3.shieldBlockedPoison}`);
console.log(`[${r4.pass ? 'PASS' : 'FAIL'}] 4) PARRY / UNPARRYABLE   | blueParried=${r4.blueParried} (dmg=${r4.blueDmgTaken}) | goldUnparryable=${r4.goldNotParriedAndShattered} (dmg=${r4.goldDmgTaken}) | redBlockedNotParried=${r4.redNotParriedButBlocked} (end=${r4.redEnduranceLeft}) | guardBreakFullHit+Slow=${r4.guardBreakFullHitAndStatus} (hp=${r4.guardBreakHpLeft})`);
console.log(`[${r5.pass ? 'PASS' : 'FAIL'}] 5) 5 MOVEMENT FAMILIES   | accel=${r5.accelerating.startSpd}->${r5.accelerating.endSpd}px/s | sine=[${r5.sine.minOffY},${r5.sine.maxOffY}]px | boom=apex+${r5.boomerang.apexDist}px,retVx=${r5.boomerang.endVx} | homing=${r5.homing.errStartDeg}->${r5.homing.errEndDeg}deg | split=${r5.splitting.childCount} children`);
console.log(`[${r6.pass ? 'PASS' : 'FAIL'}] 6) CO-OP SNAPSHOT SYNC   | bytes=${r6.snapshotBytes} | projs=${r6.projectileCount} | statusSynced=${r6.statusSynced} | allEffects=${r6.allEffectsSynced} | allShapes=${r6.allShapesSynced} | allMoves=${r6.allMovesSynced}`);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ r1, r2, r3, r4, r5, r6 }, null, 2));
}

if (!(r1.pass && r2.pass && r3.pass && r4.pass && r5.pass && r6.pass)) {
  process.exitCode = 1;
}
