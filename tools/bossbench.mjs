#!/usr/bin/env node
/* ============================================================================
 * SANCTUM — Deterministic Headless Boss Fight Benchmark & Verification Harness
 * Zero-dependency Node ES Module (tools/bossbench.mjs)
 *
 * Verifies P2 Acceptance Checks using the live game modules (public/enemies.js,
 * public/waves.js, public/projectiles.js) and 1:1 PLAYER_BLADE frame mechanics:
 *   1. Spam Bot (stands still, holds/mashes attack at max rate): must NOT kill
 *      any boss in < 40s and must take heavy damage or die.
 *   2. Competent Bot (dodges bullets/telegraphs, clears minions, attacks in
 *      safe windows): must kill each boss in 45-120s without dying.
 *   3. Anti-Spam Per-Hit Cap (~8% max HP), Phase-Skip Prevention, and
 *      Zero Damage + Immune Feedback during Invulnerable Transitions.
 *   4. Player-Count Boss HP Scaling (1 vs 2 vs 4 players).
 *   5. Seed Determinism (two runs under the same seed match bit-for-bit).
 * ============================================================================ */

import {
  TAU,
  BOSS_IDS,
  ARCHETYPE_DEFS,
  BOSS_PER_HIT_CAP_FRAC,
  BOSS_INVULN_DURATION,
  seedEnemyRng,
  normalizeCtx,
  spawnEnemy,
  updateEnemiesSystem,
  evaluateEnemyDamageModifiers,
  checkAndTriggerBossPhaseTransition,
  isBossInvulnerable,
  getBossPerHitCap,
  computeBossThresholdHps,
  moveAndSlideEntity,
  resolveArenaBoundsAndPillars,
  collectSustainPickup,
  canPlayerCollectPickup,
  isEntityInOrientedBox,
  isEntityInCone,
  isEntityInCircle,
  isEntityInRing
} from '../public/enemies.js';
import {
  ARCHETYPE_UNLOCK_WAVES,
  applyArenaLayoutForWave,
  computeWaveHpMult,
  pickGateSpawnPosition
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

function distToSegment(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return Math.hypot(px - x0, py - y0);
  const t = clamp(((px - x0) * dx + (py - y0) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t));
}

function createSimWorld(bossId, partySize = 1, seed = 20270101) {
  const waveNumber = ARCHETYPE_UNLOCK_WAVES[bossId] || 10;
  const arena = { w: 1440, h: 920, wallPad: 56, pillars: [] };
  const player = {
    id: 'sim_p1',
    slot: 0,
    connected: true,
    x: 720,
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
    damageTakenTotal: 0
  };

  const players = [player];
  for (let s = 1; s < partySize; s++) {
    players.push({
      ...player,
      id: `sim_p${s + 1}`,
      slot: s,
      x: 720 + (s % 2 === 1 ? -64 : 64),
      y: 560 + (s >= 2 ? 48 : 0),
      hitSet: new Set()
    });
  }

  applyArenaLayoutForWave(arena, players, waveNumber);

  const state = {
    time: 0,
    waveIndex: waveNumber - 1,
    partySize,
    kills: 0,
    minionsKilled: 0,
    arena,
    players,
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
      if (enemy.isBossMinion) state.minionsKilled++;
      ctxRef.killEnemy(enemy);
    }
    return { applied: dmg, mod };
  };

  const damagePlayerSim = (targetOrAmount, a1, a2, a3 = true, a4 = null) => {
    let pl = player;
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
      srcX = Number(a1) || player.x;
      srcY = Number(a2) || player.y;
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

    // 6-frame Perfect Parry window: reflects / empowers and NEVER deals damage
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
    if (!Array.isArray(pl.hitLog)) pl.hitLog = [];
    pl.hitLog.push({
      t: Number(state.time.toFixed(2)),
      dmg: finalDmg,
      unblockable,
      src: attacker ? `${attacker.type}:${attacker.aiState}` : 'proj/hazard',
      bossState: state.enemies[0]?.aiState || ''
    });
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

  const hpMult = computeWaveHpMult(waveNumber, bossId, partySize);
  const spawnPos = pickGateSpawnPosition('boss', 0, 1, arena, players, true);
  const boss = spawnEnemy(ctxRef, bossId, spawnPos, {
    hpMult,
    partySize,
    ignoreWaveScale: true,
    partyHpApplied: true,
    instantSpawn: false
  });

  return { state, arena, player, players, boss, ctx: ctxRef, damageEnemySim, waveNumber };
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

function stepPlayerPhysicsAndActions(world, cmd, dt) {
  const { player: pl, state, arena, damageEnemySim } = world;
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

  // 1. Dash command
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

  // 2. Parry tap command (6-frame window)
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

      // Forward blade-step clamped outside front enemies (exact game.js behavior)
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

  // 4. Advance active attacks & hit detection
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
          heavy: stageCfg.finisher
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
          pierceShield: pl.iaijutsuPierce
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

  // 5. Movement / Dash integration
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
      const speedMult = (pl.shieldActive ? 0.45 : pl.attackState === 'iaijutsu_charge' ? 0.72 : 1.0) * getPlayerSlowMult(pl);
      const spd = PLAYER_BLADE.sprintSpeed * speedMult * Math.min(1, mag);
      moveAndSlideEntity(pl, nx * spd * dt, ny * spd * dt, arena);
    }
  }

  // Knockback decay
  if (Math.abs(pl.vx) > 0.5 || Math.abs(pl.vy) > 0.5) {
    moveAndSlideEntity(pl, pl.vx * dt, pl.vy * dt, arena);
    const damp = Math.exp(-10.5 * dt);
    pl.vx *= damp;
    pl.vy *= damp;
  }
  resolveArenaBoundsAndPillars(pl, arena);

  // Sustain pickup collection
  for (const pk of state.pickups) {
    if (!pk || pk.collected || (pk.grace || 0) > 0) continue;
    if (canPlayerCollectPickup(pk, pl) && Math.hypot(pl.x - pk.x, pl.y - pk.y) <= pl.radius + 21) {
      collectSustainPickup(world.ctx, pk, pl);
    }
  }
}

// ----------------------------------------------------------------------------
// BOT 1: SPAM BOT — Stands completely still and attacks at max rate
// ----------------------------------------------------------------------------
function computeSpamBotCommand(world) {
  const { player: pl, boss, state } = world;
  let aimTarget = boss;
  let bestD = boss && !boss.dead ? Math.hypot(boss.x - pl.x, boss.y - pl.y) : Infinity;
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
    forbidBladeStep: true, // Strictly stands still!
    chargeSlash: false,
    dash: false,
    parryTap: false,
    holdShield: false
  };
}

// ----------------------------------------------------------------------------
// BOT 2: COMPETENT BOT — Evaluates bullet/telegraph danger, dodges, parries,
// clears summoned minions, and strikes during safe/punish windows
// ----------------------------------------------------------------------------
function evaluatePointDanger(world, px, py, horizonSec = 0.36) {
  const { state, arena, boss } = world;
  const pad = (arena.wallPad ?? 56) + 22;
  let danger = 0;

  // Avoid getting cornered against arena walls or pillars
  if (px < pad + 26) danger += (pad + 26 - px) * 0.9;
  if (px > arena.w - pad - 26) danger += (px - (arena.w - pad - 26)) * 0.9;
  if (py < pad + 26) danger += (pad + 26 - py) * 0.9;
  if (py > arena.h - pad - 26) danger += (py - (arena.h - pad - 26)) * 0.9;

  for (const pil of arena.pillars) {
    const d = Math.hypot(px - pil.x, py - pil.y);
    if (d < pil.r + 22) danger += 120;
  }

  // 1. Projectiles (curving + linear swept trajectory check over horizonSec)
  for (const p of state.projectiles) {
    if (!p || p.dead || p.friendly) continue;
    const vx = p.vx || 0;
    const vy = p.vy || 0;
    let midX = p.x + vx * (horizonSec * 0.5);
    let midY = p.y + vy * (horizonSec * 0.5);
    let endX = p.x + vx * horizonSec;
    let endY = p.y + vy * horizonSec;
    if (p.curveRate) {
      const spd = Math.hypot(vx, vy);
      const a0 = p.angle ?? Math.atan2(vy, vx);
      const aMid = a0 + p.curveRate * (horizonSec * 0.25);
      const aEnd = a0 + p.curveRate * (horizonSec * 0.5);
      midX = p.x + Math.cos(aMid) * spd * (horizonSec * 0.5);
      midY = p.y + Math.sin(aMid) * spd * (horizonSec * 0.5);
      endX = p.x + Math.cos(aEnd) * spd * horizonSec;
      endY = p.y + Math.sin(aEnd) * spd * horizonSec;
    }
    const segD = Math.min(
      distToSegment(px, py, p.x, p.y, midX, midY),
      distToSegment(px, py, midX, midY, endX, endY)
    );
    const safeR = (p.radius || 10) + 30;
    if (segD < safeR) {
      const weight = p.unblockable ? 280 : (p.damage || 25) * 3.2;
      danger += weight * (1.45 - segD / safeR);
    }
  }

  // 2. Arcing mortars & lingering hazard zones / scorch rings
  for (const m of state.mortars) {
    if (!m || m.done) continue;
    const d = Math.hypot(px - m.targetX, py - m.targetY);
    const r = (m.blastRadius || 64) + 26;
    if (d < r) danger += 135 * (1.2 - d / r);
  }
  for (const hz of state.hazardZones) {
    if (!hz || hz.life <= 0) continue;
    const d = Math.hypot(px - hz.x, py - hz.y);
    if (d < hz.r + 18) danger += 95;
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

  // 3b. Expanding Plague Thurifer miasma waves
  for (const mw of state.miasmaWaves) {
    if (!mw) continue;
    const d = Math.hypot(px - mw.x, py - mw.y);
    const halfT = (mw.thickness || 26) * 0.5 + 22;
    const nextR = (mw.r || 0) + (mw.speed || 185) * 0.24;
    if (d >= (mw.r || 0) - halfT && d <= nextR + halfT) {
      const angDiff = Math.abs(normAngle(Math.atan2(py - mw.y, px - mw.x) - (mw.angle || 0)));
      if (angDiff <= (mw.halfAngle || 0.95) + 0.35) {
        danger += 165;
      }
    }
  }
  for (const sw of state.shockwaves) {
    if (!sw || sw.friendly || sw.life <= 0) continue;
    const d = Math.hypot(px - sw.x, py - sw.y);
    const curR = sw.curR ?? sw.r ?? 30;
    const expSpeed = ((sw.maxR || 220) - (sw.r || 30)) / Math.max(0.15, sw.maxLife || 0.5);
    const nextR = curR + expSpeed * 0.22;
    if (d >= curR - 20 && d <= nextR + 24) {
      danger += 130;
    }
  }

  // 4. Enemy & Boss active melee / one-shot telegraphs (no fake contact penalty on recovering bosses!)
  for (const e of state.enemies) {
    if (!e || e.dead) continue;
    const d = Math.hypot(px - e.x, py - e.y);
    const st = String(e.aiState || '');

    if (d < (e.radius || 16) + 12) {
      danger += 18;
    }

    if (e.isBoss) {
      const ax = e.anchorX ?? e.x;
      const ay = e.anchorY ?? e.y;
      const ox = e.telegraphLocked ? (e.lockX ?? e.x) : e.x;
      const oy = e.telegraphLocked ? (e.lockY ?? e.y) : e.y;
      const probe = { x: px, y: py, radius: 18 };

      if (st === 'cataclysm_windup') {
        if (isEntityInCircle(probe, ax, ay, 58)) danger += 400;
        for (let arm = 0; arm < 4; arm++) {
          if (isEntityInOrientedBox(probe, ax, ay, e.strikeAngle + (arm * TAU) / 4, 960, 44, 0)) {
            danger += 400;
          }
        }
      } else if (st === 'judgment_windup') {
        const axes = (e.phase || 1) >= 3 ? [e.strikeAngle, e.strikeAngle + Math.PI * 0.5] : [e.strikeAngle];
        for (const ang of axes) {
          if (isEntityInOrientedBox(probe, ax, ay, ang, 1100, 50, 1100)) danger += 400;
        }
      } else if (st === 'guillotine_windup') {
        if (
          isEntityInOrientedBox(probe, ax, ay, Math.PI * 0.25, 780, 40, 780) ||
          isEntityInOrientedBox(probe, ax, ay, Math.PI * 0.75, 780, 40, 780) ||
          isEntityInRing(probe, ax, ay, 220, 298)
        ) {
          danger += 400;
        }
      } else if (st === 'execute_windup') {
        const angFromBack = Math.abs(
          normAngle(Math.atan2(py - ay, px - ax) - ((e.strikeAngle || 0) + Math.PI))
        );
        if (isEntityInCircle(probe, ax, ay, 48)) {
          danger += 360;
        }
        if (angFromBack > Math.PI * 0.46) {
          // Smooth gradient guiding any in-cone point rapidly around to Reaper's safe rear hemisphere!
          danger += 180 + angFromBack * 180;
        } else if (d > 295) {
          for (let k = -2; k <= 2; k++) {
            if (isEntityInOrientedBox(probe, ax, ay, e.strikeAngle + k * 0.36, 900, 30, 0)) {
              danger += 260;
            }
          }
        }
      } else if (st === 'guillotine_grid_windup') {
        const count = e.guillotineCount || ((e.phase || 1) >= 2 ? 4 : 3);
        const nx = -Math.sin(e.strikeAngle || 0);
        const ny = Math.cos(e.strikeAngle || 0);
        for (let k = 0; k < count; k++) {
          const off = (k - (count - 1) * 0.5) * 145;
          if (isEntityInOrientedBox(probe, ax + nx * off, ay + ny * off, e.strikeAngle || 0, 1100, 40, 1100)) {
            danger += 400;
          }
        }
      } else if (st === 'supernova_windup') {
        const sd = Math.hypot(px - ax, py - ay);
        const safeAng = e.safeAngle || 0;
        const inSafe =
          sd >= 96 &&
          sd <= 225 &&
          Math.abs(normAngle(Math.atan2(py - ay, px - ax) - safeAng)) <= 0.56;
        if (sd <= 348 && !inSafe) danger += 420;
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
        if (isEntityInCircle(probe, e.leapTargetX, e.leapTargetY, 120)) danger += 250;
        else if (st === 'leap_air' && (e.aiTimer || 0) <= 0.36 && isEntityInCircle(probe, e.leapTargetX, e.leapTargetY, swMax + 16)) {
          danger += 175;
        }
      } else if (st === 'smash_windup' || st === 'smash_act') {
        const hx = ox + Math.cos(e.strikeAngle) * 44;
        const hy = oy + Math.sin(e.strikeAngle) * 44;
        if (isEntityInCircle(probe, hx, hy, 96)) danger += 235;
        if (isEntityInCone(probe, ox, oy, e.strikeAngle, 280, 0.68)) danger += 195;
      } else if (st === 'flurry_windup' || st === 'flurry_act' || st === 'lunge_windup' || st === 'lunge_act') {
        if (isEntityInCone(probe, ox, oy, e.strikeAngle, 275, 1.08)) danger += 245;
        if (d < 98) danger += 155;
      } else if (st === 'lattice_windup') {
        if (d < 155) danger += 145;
      } else if (st === 'wall_windup' || st === 'wall_act') {
        if (isEntityInOrientedBox(probe, ox, oy, e.strikeAngle, 340, 120, 0)) danger += 110;
      } else if (st === 'collapse_windup' || st === 'collapse_strike') {
        if (isEntityInRing(probe, ox, oy, 118, 298)) danger += 235;
      }
    } else if (st.includes('windup') || st.includes('strike') || st.includes('approach')) {
      const threatR =
        e.type === 'lancer' || e.type === 'knight' || e.type === 'executioner'
          ? 165
          : e.type === 'censer' || e.type === 'flagellant'
          ? 130
          : 105;
      if (d < threatR) danger += 145 * (1.2 - d / threatR);
    }
  }

  return danger;
}

function evaluatePathDanger(world, x0, y0, x1, y1, horizonSec = 0.36) {
  const midD = evaluatePointDanger(world, (x0 + x1) * 0.5, (y0 + y1) * 0.5, horizonSec * 0.65);
  const endD = evaluatePointDanger(world, x1, y1, horizonSec);
  return endD + midD * 0.65;
}

function computeCompetentBotCommand(world) {
  const { player: pl, boss, state } = world;
  const bossInvuln = isBossInvulnerable(boss);

  // Choose primary combat target: clear nearby minions first (especially while boss is invulnerable!)
  let target = boss;
  let nearestMinion = null;
  let nearestMinionDist = Infinity;
  for (const e of state.enemies) {
    if (!e || e.dead || e === boss) continue;
    const d = Math.hypot(e.x - pl.x, e.y - pl.y);
    if (d < nearestMinionDist) {
      nearestMinionDist = d;
      nearestMinion = e;
    }
  }

  if (nearestMinion && (bossInvuln || nearestMinionDist < 240 || nearestMinion.type === 'chanter')) {
    target = nearestMinion;
  }

  const distToTarget = target ? Math.hypot(target.x - pl.x, target.y - pl.y) : 200;
  const aimAngle = target ? Math.atan2(target.y - pl.y, target.x - pl.x) : pl.aimAngle;

  // Determine whether boss is in a safe attack window or firing heavy bullet patterns
  const bst = String(boss?.aiState || '');
  const bossPunishable =
    !bossInvuln &&
    (bst === 'recover' ||
      bst === 'stagger' ||
      (boss.punishTimer || 0) > 0 ||
      (bst === 'stalk' && (boss.attackCooldown || 0) > 0.24));
  const bossDangerousClose =
    bossInvuln ||
    bst === 'curtain_act' ||
    bst === 'spiral_act' ||
    bst === 'celestial_act' ||
    bst === 'cross_spiral_act' ||
    bst === 'wall_windup' ||
    bst === 'wall_act' ||
    bst.includes('windup');

  let desiredDist = 175;
  if (target !== boss) {
    desiredDist = 46;
  } else if (bossInvuln) {
    desiredDist = 250;
  } else if (bossPunishable) {
    desiredDist = 46;
  } else if (bossDangerousClose) {
    desiredDist = 210;
  } else {
    desiredDist = 52;
  }

  // Special navigation toward Supernova safe crescent, or outside Reaper Leap / Sovereign Collapse blast radii!
  let specialGoal = null;
  if (boss && !boss.dead && boss.aiState === 'supernova_windup') {
    const ax = boss.anchorX ?? boss.x;
    const ay = boss.anchorY ?? boss.y;
    const safeAng = boss.safeAngle || 0;
    specialGoal = {
      x: ax + Math.cos(safeAng) * 155,
      y: ay + Math.sin(safeAng) * 155
    };
  } else if (boss && !boss.dead && bst === 'execute_windup') {
    const ax = boss.telegraphLocked ? (boss.anchorX ?? boss.x) : boss.x;
    const ay = boss.telegraphLocked ? (boss.anchorY ?? boss.y) : boss.y;
    const curAng = Math.atan2(pl.y - ay, pl.x - ax);
    const diff = normAngle(curAng - (boss.strikeAngle || 0));
    let side = diff >= 0 ? 1 : -1;
    const isFlankBlocked = (s) => {
      const tx = ax + Math.cos((boss.strikeAngle || 0) + s * (Math.PI * 0.65)) * 88;
      const ty = ay + Math.sin((boss.strikeAngle || 0) + s * (Math.PI * 0.65)) * 88;
      if (tx < 92 || tx > world.arena.w - 92 || ty < 92 || ty > world.arena.h - 92) return true;
      return world.arena.pillars.some((pil) => Math.hypot(tx - pil.x, ty - pil.y) < pil.r + 32);
    };
    if (isFlankBlocked(side) && !isFlankBlocked(-side)) {
      side = -side;
    }
    const targetAng =
      Math.abs(diff) < Math.PI * 0.56
        ? (boss.strikeAngle || 0) + side * (Math.PI * 0.78)
        : (boss.strikeAngle || 0) + Math.PI;
    specialGoal = {
      x: clamp(ax + Math.cos(targetAng) * 84, 90, world.arena.w - 90),
      y: clamp(ay + Math.sin(targetAng) * 84, 90, world.arena.h - 90)
    };
  } else if (boss && !boss.dead && (bst === 'collapse_windup' || bst === 'collapse_strike')) {
    const ox = boss.telegraphLocked ? (boss.lockX ?? boss.x) : boss.x;
    const oy = boss.telegraphLocked ? (boss.lockY ?? boss.y) : boss.y;
    const curD = Math.hypot(pl.x - ox, pl.y - oy);
    if (curD < 135) {
      const inAng = Math.atan2(pl.y - oy, pl.x - ox);
      specialGoal = {
        x: clamp(ox + Math.cos(inAng) * 72, 95, world.arena.w - 95),
        y: clamp(oy + Math.sin(inAng) * 72, 95, world.arena.h - 95)
      };
    } else {
      let bestPt = null;
      let bestDToPl = Infinity;
      for (let k = 0; k < 16; k++) {
        const a = (k * TAU) / 16;
        const cx = ox + Math.cos(a) * 320;
        const cy = oy + Math.sin(a) * 320;
        if (cx < 95 || cx > world.arena.w - 95 || cy < 95 || cy > world.arena.h - 95) continue;
        const dp = Math.hypot(cx - pl.x, cy - pl.y);
        if (dp < bestDToPl) {
          bestDToPl = dp;
          bestPt = { x: cx, y: cy };
        }
      }
      specialGoal = bestPt || { x: world.arena.w * 0.5, y: world.arena.h * 0.5 };
    }
  } else if (boss && !boss.dead && (bst === 'leap_crouch' || bst === 'leap_air')) {
    const lx = boss.leapTargetX ?? boss.x;
    const ly = boss.leapTargetY ?? boss.y;
    let bestPt = null;
    let bestDToPl = Infinity;
    for (let k = 0; k < 16; k++) {
      const a = (k * TAU) / 16;
      const cx = lx + Math.cos(a) * 295;
      const cy = ly + Math.sin(a) * 295;
      if (cx < 95 || cx > world.arena.w - 95 || cy < 95 || cy > world.arena.h - 95) continue;
      const dp = Math.hypot(cx - pl.x, cy - pl.y);
      if (dp < bestDToPl) {
        bestDToPl = dp;
        bestPt = { x: cx, y: cy };
      }
    }
    specialGoal = bestPt || { x: world.arena.w * 0.5, y: world.arena.h * 0.5 };
  } else if (pl.hp <= 75 && state.pickups.length > 0) {
    for (const pk of state.pickups) {
      if (!pk || pk.collected) continue;
      if (evaluatePointDanger(world, pk.x, pk.y, 0.3) < 35) {
        specialGoal = { x: pk.x, y: pk.y };
        break;
      }
    }
  }

  const curDanger = evaluatePointDanger(world, pl.x, pl.y, 0.34);

  // Sample 16 movement directions + stationary option to pick lowest-danger tactical move
  let bestScore = Infinity;
  let bestMx = 0;
  let bestMy = 0;
  const stepLook = PLAYER_BLADE.sprintSpeed * 0.20;

  for (let dirIdx = 0; dirIdx <= 16; dirIdx++) {
    if (dirIdx === 16 && curDanger > 20) continue;
    let ux = 0;
    let uy = 0;
    if (dirIdx < 16) {
      const a = (dirIdx * TAU) / 16;
      ux = Math.cos(a);
      uy = Math.sin(a);
    }
    const candX = pl.x + ux * stepLook;
    const candY = pl.y + uy * stepLook;
    let score = evaluatePathDanger(world, pl.x, pl.y, candX, candY, 0.36);

    if (specialGoal) {
      score += Math.hypot(candX - specialGoal.x, candY - specialGoal.y) * 0.55;
    } else if (target) {
      const d = Math.hypot(candX - target.x, candY - target.y);
      const distWeight = desiredDist <= 55 ? 0.52 : 0.26;
      score += Math.abs(d - desiredDist) * distWeight;
      const toT = Math.atan2(target.y - pl.y, target.x - pl.x);
      const tangX = -Math.sin(toT);
      const tangY = Math.cos(toT);
      score -= (ux * tangX + uy * tangY) * 6.5;
    }
    if (score < bestScore) {
      bestScore = score;
      bestMx = ux;
      bestMy = uy;
    }
  }

  // Opportunistic 6-frame Perfect Parry on imminent standard parryable projectiles!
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
      const d = Math.hypot(pl.x - p.x, pl.y - p.y);
      if (d <= 44 && d >= 14) {
        const closing = ((pl.x - p.x) * (p.vx || 0) + (pl.y - p.y) * (p.vy || 0)) / Math.max(1, d);
        if (closing > 80) {
          parryTap = true;
          break;
        }
      }
    }
  }

  // Emergency Space-Dash when current position is in imminent danger
  let dash = false;
  let dashAngle = Math.atan2(bestMy, bestMx);
  const holdDashForExecuteLock =
    boss?.aiState === 'execute_windup' && !boss.telegraphLocked && curDanger < 480;
  if (
    !parryTap &&
    !holdDashForExecuteLock &&
    pl.dashTimer <= 0 &&
    pl.dashStamina >= 1 &&
    (curDanger >= 75 ||
      (specialGoal &&
        ((boss?.aiState === 'supernova_windup' && Math.hypot(pl.x - specialGoal.x, pl.y - specialGoal.y) > 135) ||
          (boss?.aiState === 'execute_windup' && boss.telegraphLocked && Math.hypot(pl.x - specialGoal.x, pl.y - specialGoal.y) > 55) ||
          (boss?.aiState === 'collapse_windup' && Math.hypot(pl.x - specialGoal.x, pl.y - specialGoal.y) > 135))))
  ) {
    let bestDashDanger = Infinity;
    for (let k = 0; k < 16; k++) {
      const a = (k * TAU) / 16;
      const dx = pl.x + Math.cos(a) * 150;
      const dy = pl.y + Math.sin(a) * 150;
      let dScore = evaluatePointDanger(world, dx, dy, 0.32);
      if (specialGoal) dScore += Math.hypot(dx - specialGoal.x, dy - specialGoal.y) * 0.45;
      if (dScore < bestDashDanger) {
        bestDashDanger = dScore;
        dashAngle = a;
      }
    }
    if (bestDashDanger < curDanger * 0.78 || curDanger >= 125) {
      dash = true;
    }
  }

  // Attack selection: melee combo when in reach & safe, or quick Charged Dash-Slash when landing spot is safe
  const targetInvuln = target === boss && bossInvuln;
  const inMeleeReach = target && !targetInvuln && distToTarget <= 72 + (target.radius || 16);
  const estDashLandX = pl.x + Math.cos(aimAngle) * Math.min(220, distToTarget + 36);
  const estDashLandY = pl.y + Math.sin(aimAngle) * Math.min(220, distToTarget + 36);
  const canChargeDashIn =
    target === boss &&
    !targetInvuln &&
    bossPunishable &&
    !bossDangerousClose &&
    curDanger < 45 &&
    distToTarget > 88 &&
    distToTarget <= 225 &&
    evaluatePathDanger(world, pl.x, pl.y, estDashLandX, estDashLandY, 0.30) < 75;

  let chargeSlash = false;
  if (pl.attackState === 'iaijutsu_charge') {
    const needCharge = clamp((distToTarget - 95) / 210, 0.05, 0.45) * 0.74 + 0.14;
    const landSafe = evaluatePathDanger(world, pl.x, pl.y, estDashLandX, estDashLandY, 0.28) < 95;
    chargeSlash = pl.iaijutsuCharge < needCharge && curDanger < 65 && !bossDangerousClose && landSafe;
  } else if (canChargeDashIn) {
    chargeSlash = true;
  }

  const tapSlash = Boolean(!chargeSlash && !parryTap && inMeleeReach && curDanger < 120);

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

function runBossBotSimulation(bossId, botKind = 'spam', seed = 20270101, maxSeconds = 150) {
  const world = createSimWorld(bossId, 1, seed);
  const { state, player: pl, boss } = world;
  const maxSteps = Math.ceil(maxSeconds / DT);
  const phasesSeen = new Set([1]);
  let invulnFramesSeen = 0;

  for (let step = 0; step < maxSteps; step++) {
    state.time = Number(((step + 1) * DT).toFixed(6));
    const cmd =
      botKind === 'competent'
        ? computeCompetentBotCommand(world)
        : computeSpamBotCommand(world);

    stepPlayerPhysicsAndActions(world, cmd, DT);
    updateEnemiesSystem(world.ctx, DT);

    if (boss && !boss.dead) {
      phasesSeen.add(boss.phase || 1);
      if (isBossInvulnerable(boss)) invulnFramesSeen++;
    }

    if (boss.dead || boss.hp <= 0) {
      return {
        bossId,
        title: ARCHETYPE_DEFS[bossId].title,
        wave: world.waveNumber,
        botKind,
        bossKilled: true,
        died: Boolean(pl.downed || pl.hp <= 0),
        timeSec: Number(state.time.toFixed(2)),
        damageTaken: pl.damageTakenTotal,
        playerHpEnd: pl.hp,
        bossHpEnd: 0,
        bossMaxHp: boss.maxHp,
        phasesSeen: [...phasesSeen].sort((a, b) => a - b),
        invulnSecSeen: Number((invulnFramesSeen * DT).toFixed(2)),
        minionsKilled: state.minionsKilled,
        hitLog: pl.hitLog || []
      };
    }

    if (pl.downed || pl.hp <= 0) {
      return {
        bossId,
        title: ARCHETYPE_DEFS[bossId].title,
        wave: world.waveNumber,
        botKind,
        bossKilled: false,
        died: true,
        timeSec: Number(state.time.toFixed(2)),
        damageTaken: pl.damageTakenTotal,
        playerHpEnd: 0,
        bossHpEnd: boss.hp,
        bossMaxHp: boss.maxHp,
        phasesSeen: [...phasesSeen].sort((a, b) => a - b),
        invulnSecSeen: Number((invulnFramesSeen * DT).toFixed(2)),
        minionsKilled: state.minionsKilled,
        hitLog: pl.hitLog || []
      };
    }
  }

  return {
    bossId,
    title: ARCHETYPE_DEFS[bossId].title,
    wave: world.waveNumber,
    botKind,
    bossKilled: false,
    died: false,
    timeSec: Number(maxSeconds.toFixed(2)),
    damageTaken: pl.damageTakenTotal,
    playerHpEnd: pl.hp,
    bossHpEnd: boss.hp,
    bossMaxHp: boss.maxHp,
    phasesSeen: [...phasesSeen].sort((a, b) => a - b),
    invulnSecSeen: Number((invulnFramesSeen * DT).toFixed(2)),
    minionsKilled: state.minionsKilled
  };
}

function runCapAndPhaseSkipTests(seed = 20270101) {
  const results = [];
  for (const bossId of BOSS_IDS) {
    // 1. Per-hit cap test: 99,999 raw damage on fresh boss
    const wCap = createSimWorld(bossId, 1, seed);
    wCap.boss.spawnTimer = 0;
    const expectedCap = getBossPerHitCap(wCap.boss);
    const capHit = wCap.damageEnemySim(wCap.boss, 99999, 0, 0, {
      attacker: wCap.player,
      finisher: true,
      pierceShield: true
    });
    const capPct = Number(((capHit.applied / wCap.boss.maxHp) * 100).toFixed(2));
    const capPass = capHit.applied === expectedCap && capPct <= 8.1 && capPct >= 7.8;

    // 2. Phase-skip & zero-damage-during-invulnerability test
    const wSkip = createSimWorld(bossId, 1, seed);
    wSkip.boss.spawnTimer = 0;
    const thresholds = computeBossThresholdHps(wSkip.boss.maxHp, bossId);
    const th1 = thresholds[0];
    const th2 = thresholds[1];
    // Position boss 15 HP above Phase 1->2 threshold and hit with 99,999 damage!
    wSkip.boss.hp = th1 + 15;
    const boundaryHit = wSkip.damageEnemySim(wSkip.boss, 99999, 0, 0, {
      attacker: wSkip.player,
      finisher: true,
      pierceShield: true
    });
    const lockedAtTh1 = wSkip.boss.hp === th1 && boundaryHit.applied === 15;
    const enteredInvuln = isBossInvulnerable(wSkip.boss);

    // Fire 10 massive hits during invulnerable transition -> total damage MUST be 0!
    let dmgDuringInvuln = 0;
    let maxImmunePingsSeen = 0;
    for (let k = 0; k < 10; k++) {
      const r = wSkip.damageEnemySim(wSkip.boss, 5000, 0, 0, {
        attacker: wSkip.player,
        finisher: true,
        pierceShield: true
      });
      dmgDuringInvuln += r.applied;
      maxImmunePingsSeen = Math.max(maxImmunePingsSeen, wSkip.state.immunePings.length);
      wSkip.state.time += 0.12;
      updateEnemiesSystem(wSkip.ctx, 0.12); // 10 * 0.12s = 1.2s (< 2.2s BOSS_INVULN_DURATION)
    }
    const immunePingsEmitted = maxImmunePingsSeen > 0;
    const stillAtTh1DuringInvuln = wSkip.boss.hp === th1 && dmgDuringInvuln === 0;

    // Advance past remaining invulnerable duration so Phase 2 starts
    for (let step = 0; step < 90; step++) {
      wSkip.state.time += DT;
      updateEnemiesSystem(wSkip.ctx, DT);
    }
    const unlockedPhase2 = !isBossInvulnerable(wSkip.boss) && wSkip.boss.phase === 2 && wSkip.boss.hp > th2;

    results.push({
      bossId,
      title: ARCHETYPE_DEFS[bossId].title,
      maxHp: wCap.boss.maxHp,
      perHitCap: expectedCap,
      massiveHitApplied: capHit.applied,
      capPct,
      threshold1Hp: th1,
      threshold2Hp: th2,
      boundaryHitApplied: boundaryHit.applied,
      hpAtTransition: wSkip.boss.hp,
      enteredInvuln,
      dmgDuringInvuln,
      immunePingsEmitted,
      unlockedPhase2,
      pass: Boolean(
        capPass &&
          lockedAtTh1 &&
          enteredInvuln &&
          stillAtTh1DuringInvuln &&
          immunePingsEmitted &&
          unlockedPhase2
      )
    });
  }
  return results;
}

function runPartyHpScalingTests(seed = 20270101) {
  const rows = [];
  for (const bossId of BOSS_IDS) {
    const w1 = createSimWorld(bossId, 1, seed);
    const w2 = createSimWorld(bossId, 2, seed);
    const w4 = createSimWorld(bossId, 4, seed);
    const hp1 = w1.boss.maxHp;
    const hp2 = w2.boss.maxHp;
    const hp4 = w4.boss.maxHp;
    const r2 = Number((hp2 / hp1).toFixed(2));
    const r4 = Number((hp4 / hp1).toFixed(2));
    rows.push({
      bossId,
      title: ARCHETYPE_DEFS[bossId].title,
      wave: w1.waveNumber,
      hp1,
      hp2,
      hp4,
      ratio2v1: r2,
      ratio4v1: r4,
      pass: hp4 > hp2 && hp2 > hp1 && Math.abs(r2 - 1.65) <= 0.02 && Math.abs(r4 - 2.95) <= 0.02
    });
  }
  return rows;
}

function runParryIntegrityTests(seed = 20270101) {
  // 1. 6-frame window reflect & 0 damage taken
  const wParry = createSimWorld('boss_warden', 1, seed);
  const pl = wParry.player;
  pl.shieldActive = true;
  pl.shieldPowerWindow = PARRY_WINDOW_SEC; // 6/60 = 0.100s
  pl.parryAttemptOpen = true;
  wParry.state.projectiles.push({
    kind: 'boss_orb',
    tier: 'standard',
    friendly: false,
    unblockable: false,
    owner: wParry.boss,
    x: pl.x + 12,
    y: pl.y,
    vx: -260,
    vy: 0,
    angle: Math.PI,
    radius: 10,
    damage: 32,
    life: 2.0,
    maxLife: 2.0
  });
  // Advance 5 frames (still inside 6-frame window)
  for (let f = 0; f < 5; f++) {
    updateEnemiesSystem(wParry.ctx, DT);
    if (f < 4 && pl.shieldPowerWindow > 0) pl.shieldPowerWindow = Math.max(0, pl.shieldPowerWindow - DT);
  }
  const proj = wParry.state.projectiles[0];
  const reflectedCleanly = Boolean(
    proj && proj.friendly && proj.deflected && pl.empowered && pl.hp === 100 && pl.damageTakenTotal === 0
  );

  // 2. Expired 6-frame window (frame 7 without holding shield): does NOT reflect, hit lands
  const wLate = createSimWorld('boss_warden', 1, seed);
  const plLate = wLate.player;
  stepPlayerPhysicsAndActions(wLate, { parryTap: true, holdShield: false }, DT);
  for (let f = 0; f < 6; f++) {
    stepPlayerPhysicsAndActions(wLate, { parryTap: false, holdShield: false }, DT);
  }
  const windowClosedAfter6Frames = plLate.shieldPowerWindow === 0 && !plLate.shieldActive;

  // 3. Guard break: 18 endurance left vs 46 dmg boss hit -> shield breaks AND full 46 hit lands
  const wBreak = createSimWorld('boss_warden', 1, seed);
  const plBreak = wBreak.player;
  plBreak.shieldActive = true;
  plBreak.shieldPowerWindow = 0;
  plBreak.shieldEndurance = 18;
  wBreak.ctx.damagePlayer(plBreak, 46, wBreak.boss.x, wBreak.boss.y, {
    canParry: true,
    canShield: true,
    attacker: wBreak.boss
  });
  const guardBreakFullHit =
    !plBreak.shieldActive &&
    plBreak.shieldEndurance === 0 &&
    plBreak.shieldLockoutTimer === 4.0 &&
    plBreak.hp === 54 &&
    plBreak.damageTakenTotal === 46;

  return {
    windowFrames: Math.round(PARRY_WINDOW_SEC * 60),
    windowSec: Number(PARRY_WINDOW_SEC.toFixed(3)),
    reflectedCleanly,
    dmgOnReflect: pl.damageTakenTotal,
    windowClosedAfter6Frames,
    guardBreakFullHit,
    guardBreakDmgLanded: plBreak.damageTakenTotal,
    pass: Boolean(
      Math.round(PARRY_WINDOW_SEC * 60) === 6 &&
        reflectedCleanly &&
        windowClosedAfter6Frames &&
        guardBreakFullHit
    )
  };
}

const SEED = Number(process.env.BOSSBENCH_SEED || 20270101);
const spamResults = BOSS_IDS.map((id) => runBossBotSimulation(id, 'spam', SEED, 120));
const compResults = BOSS_IDS.map((id) => runBossBotSimulation(id, 'competent', SEED, 140));
const detVerifyIds = ['boss_warden', 'boss_sovereign'];
const compDeterminismCheck = detVerifyIds.map((id) => runBossBotSimulation(id, 'competent', SEED, 140));
const capSkipResults = runCapAndPhaseSkipTests(SEED);
const scalingResults = runPartyHpScalingTests(SEED);
const parryResults = runParryIntegrityTests(SEED);

let determinismPass = true;
for (let i = 0; i < detVerifyIds.length; i++) {
  const orig = compResults.find((r) => r.bossId === detVerifyIds[i]);
  const again = compDeterminismCheck[i];
  if (
    !orig ||
    orig.timeSec !== again.timeSec ||
    orig.damageTaken !== again.damageTaken ||
    orig.bossHpEnd !== again.bossHpEnd
  ) {
    determinismPass = false;
  }
}

console.log(`=== SANCTUM P2 BOSS BENCHMARK (seed=${SEED}, determinism=${determinismPass ? 'PASS' : 'FAIL'}) ===\n`);

console.log('1) SPAM BOT (stands still, attacks at max rate; must NOT kill in <40s & must take heavy dmg or die):');
for (const r of spamResults) {
  const pass = (!r.bossKilled || r.timeSec >= 40) && (r.died || r.damageTaken >= 75);
  console.log(
    `  [${pass ? 'PASS' : 'FAIL'}] W${r.wave} ${r.title.padEnd(23)} | time=${String(r.timeSec).padStart(5)}s | dmgTaken=${String(r.damageTaken).padStart(3)} | died=${r.died ? 'Y' : 'N'} | bossKilled=${r.bossKilled ? 'Y' : 'N'} (bossHP=${r.bossHpEnd}/${r.bossMaxHp})`
  );
}

console.log('\n2) COMPETENT BOT (dodges bullets, clears minions, attacks in windows; target kill in 45-120s):');
  for (const r of compResults) {
  const pass = r.bossKilled && !r.died && r.timeSec >= 45 && r.timeSec <= 120;
  console.log(
    `  [${pass ? 'PASS' : 'FAIL'}] W${r.wave} ${r.title.padEnd(23)} | time=${String(r.timeSec).padStart(6)}s | dmgTaken=${String(r.damageTaken).padStart(3)} | died=${r.died ? 'Y' : 'N'} | phases=${r.phasesSeen.join('->')} | invuln=${r.invulnSecSeen}s | minionsKilled=${r.minionsKilled}`
  );
  if (process.argv.includes('--diagnose') && r.hitLog?.length) {
    console.log('     hits:', r.hitLog.map((h) => `@${h.t}s -${h.dmg}(${h.src}|b:${h.bossState})`).join(', '));
  }
}

console.log('\n3) PER-HIT CAP (~8% MAX HP) & ANTI-PHASE-SKIP / INVULN=0 DMG TESTS:');
for (const r of capSkipResults) {
  console.log(
    `  [${r.pass ? 'PASS' : 'FAIL'}] ${r.title.padEnd(23)} | maxHp=${r.maxHp} | 99999->${r.massiveHitApplied} (${r.capPct}%) | th1+15->applied=${r.boundaryHitApplied}, lockedHp=${r.hpAtTransition}/${r.threshold1Hp} | invulnDmg=${r.dmgDuringInvuln} | immunePing=${r.immunePingsEmitted} | P2Unlocked=${r.unlockedPhase2}`
  );
}

console.log('\n4) PLAYER-COUNT BOSS HP SCALING (1P vs 2P vs 4P):');
for (const r of scalingResults) {
  console.log(
    `  [${r.pass ? 'PASS' : 'FAIL'}] W${r.wave} ${r.title.padEnd(23)} | 1P=${r.hp1} | 2P=${r.hp2} (${r.ratio2v1}x) | 4P=${r.hp4} (${r.ratio4v1}x)`
  );
}

console.log('\n5) PARRY INTEGRITY (6-frame window, never reflect+take dmg, guard break lands full hit):');
console.log(
  `  [${parryResults.pass ? 'PASS' : 'FAIL'}] window=${parryResults.windowFrames}f (${parryResults.windowSec}s) | reflectClean=${parryResults.reflectedCleanly} (dmgOnReflect=${parryResults.dmgOnReflect}) | closedAfter6f=${parryResults.windowClosedAfter6Frames} | guardBreakFullHit=${parryResults.guardBreakFullHit} (18 end vs 46 hit -> ${parryResults.guardBreakDmgLanded} dmg)`
);

const allSpamPass = spamResults.every((r) => (!r.bossKilled || r.timeSec >= 40) && (r.died || r.damageTaken >= 75));
const allCompPass = compResults.every((r) => r.bossKilled && !r.died && r.timeSec >= 45 && r.timeSec <= 120);
const allCapPass = capSkipResults.every((r) => r.pass);
const allScalePass = scalingResults.every((r) => r.pass);
const allParryPass = Boolean(parryResults.pass);

if (process.argv.includes('--json')) {
  console.log(
    JSON.stringify(
      {
        seed: SEED,
        determinismPass,
        allPass: Boolean(determinismPass && allSpamPass && allCompPass && allCapPass && allScalePass && allParryPass),
        spamResults,
        compResults,
        capSkipResults,
        scalingResults,
        parryResults
      },
      null,
      2
    )
  );
}

if (!(determinismPass && allSpamPass && allCompPass && allCapPass && allScalePass && allParryPass)) {
  process.exitCode = 1;
}
