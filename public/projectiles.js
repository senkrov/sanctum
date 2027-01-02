/* ============================================================================
 * SANCTUM — Unified Pixel-Art Projectile Visual Language, Motion & Status System
 * Zero-dependency Vanilla ES Module (public/projectiles.js)
 *
 * ONE CONSISTENT VISUAL CODE FOR ALL ENEMY & BOSS PROJECTILES:
 *   1. SIZE = DAMAGE (strictly monotonic with projectile damage):
 *        - small  (<= 24 dmg): 3x integer pixel scale, 7-9px hitbox
 *        - medium (25-39 dmg): 4x integer pixel scale, 10-13px hitbox
 *        - large  (>= 40 dmg): 5x integer pixel scale (+ heavy core), 14-20px hitbox
 *   2. COLOR = EFFECT (1:1 match with real parry/shield/status logic):
 *        - red        ('damage')      : Direct HP damage (shieldable, NOT parryable)
 *        - purple     ('slow')        : Direct HP damage + SLOW (-35% speed, 2.5s; shieldable)
 *        - green      ('poison')      : Direct HP damage + POISON DOT (4 dmg/0.5s for 3.0s = 24 dmg; shieldable)
 *        - white/gold ('unparryable') : Heavy/lethal damage, UNPARRYABLE & UNBLOCKABLE (shatters shield)
 *        - blue       ('parryable')   : Direct HP damage, PARRYABLE (6-frame window reflects at 3x dmg)
 *   3. SHAPE = BEHAVIOR FAMILY:
 *        - orb    : Straight / splitting faceted sphere
 *        - shard  : Fast aimed / accelerating razor dart
 *        - wave   : Expanding crescent ring / sine wave
 *        - spiral : Rotating 4-blade pinwheel / boomerang
 *        - homing : Teardrop comet head + 6-segment pixel comet tail
 *   4. MOVEMENT MATCHES THE FAMILY:
 *        - straight, accelerating, sine, boomerang, homing, splitting, curve
 *
 * Gritty dark-outlined (#09070b) pixel art matching sprites.png; zero smooth
 * glows/gradients; zero per-projectile allocations in the hot update/draw loop.
 * ============================================================================ */

import { PLAYER_PALETTES } from './net.js';

const TAU = Math.PI * 2;
const DIR_BUCKETS = 16;
export const MAX_PROJ_DECALS = 24;
const MAX_TRAIL_CAP = 6;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ============================================================================
// 1. Canonical Visual Language & Status Effect Configuration
// ============================================================================

export const STATUS_EFFECT_CONFIG = Object.freeze({
  slow: Object.freeze({
    speedMult: 0.65,     // -35% movement speed
    reductionPct: 35,
    duration: 2.5
  }),
  poison: Object.freeze({
    tickDamage: 4,       // 4 HP per tick
    tickInterval: 0.5,   // every 0.5s
    duration: 3.0,       // 6 ticks = 24 total DOT damage
    totalDamage: 24
  })
});

export const PROJECTILE_SIZE_TIERS = Object.freeze({
  small: Object.freeze({ id: 'small', maxDamage: 24, scale: 3, defaultRadius: 8 }),
  medium: Object.freeze({ id: 'medium', minDamage: 25, maxDamage: 39, scale: 4, defaultRadius: 11 }),
  large: Object.freeze({ id: 'large', minDamage: 40, scale: 5, defaultRadius: 16 })
});

export const VALID_EFFECTS = Object.freeze(['damage', 'slow', 'poison', 'unparryable', 'parryable']);
export const VALID_SHAPES = Object.freeze(['orb', 'shard', 'wave', 'spiral', 'homing']);
export const VALID_MOVEMENTS = Object.freeze([
  'straight',
  'accelerating',
  'sine',
  'boomerang',
  'homing',
  'splitting',
  'curve'
]);

// Gritty, high-contrast Gothic pixel palettes (#09070b outline, zero smooth glow)
export const EFFECT_PALETTES = Object.freeze({
  damage: Object.freeze({
    key: 'ef_damage',
    colorName: 'red',
    out: '#09070b',
    deep: '#3a060e',
    dark: '#750c1a',
    mid: '#c8182d',
    hi: '#f22840',
    core: '#ffd8de',
    spark: '#f22840'
  }),
  slow: Object.freeze({
    key: 'ef_slow',
    colorName: 'purple',
    out: '#09070b',
    deep: '#200a38',
    dark: '#4e228a',
    mid: '#8a4cd8',
    hi: '#c79bff',
    core: '#f4e6ff',
    spark: '#c79bff'
  }),
  poison: Object.freeze({
    key: 'ef_poison',
    colorName: 'green',
    out: '#09070b',
    deep: '#0e2812',
    dark: '#1f5e27',
    mid: '#3ea83a',
    hi: '#7ae858',
    core: '#e6ffd8',
    spark: '#7ae858'
  }),
  unparryable: Object.freeze({
    key: 'ef_unparryable',
    colorName: 'white/gold',
    out: '#09070b',
    deep: '#3f2c10',
    dark: '#8d6822',
    mid: '#dbb04a',
    hi: '#f7d884',
    core: '#fffdf4',
    spark: '#fff4d4'
  }),
  parryable: Object.freeze({
    key: 'ef_parryable',
    colorName: 'blue',
    out: '#09070b',
    deep: '#0c203e',
    dark: '#1b4e92',
    mid: '#2e88e6',
    hi: '#5ce1ff',
    core: '#e8fdff',
    spark: '#5ce1ff'
  })
});

const MORTAR_PALETTE = Object.freeze({
  out: '#09070b',
  deep: '#3a060e',
  dark: '#700a18',
  mid: '#e86830',
  hi: '#ffd69c',
  core: '#f8f4f4',
  spark: '#e86830'
});

const playerPaletteEntries = PLAYER_PALETTES.map((pal, s) =>
  Object.freeze({
    key: 'pl_' + s,
    pal: Object.freeze({
      out: '#09070b',
      deep: pal.cloakDeep,
      dark: pal.cloakShadow,
      mid: pal.cloakMid,
      hi: pal.color,
      core: s === 0 ? '#e6fcff' : '#f8f4f4',
      spark: pal.color
    })
  })
);

const effectPaletteEntries = Object.freeze({
  damage: Object.freeze({ key: EFFECT_PALETTES.damage.key, pal: EFFECT_PALETTES.damage }),
  slow: Object.freeze({ key: EFFECT_PALETTES.slow.key, pal: EFFECT_PALETTES.slow }),
  poison: Object.freeze({ key: EFFECT_PALETTES.poison.key, pal: EFFECT_PALETTES.poison }),
  unparryable: Object.freeze({ key: EFFECT_PALETTES.unparryable.key, pal: EFFECT_PALETTES.unparryable }),
  parryable: Object.freeze({ key: EFFECT_PALETTES.parryable.key, pal: EFFECT_PALETTES.parryable })
});

// ============================================================================
// 2. Single-Source-of-Truth Resolvers (Visual Code === Real Gameplay Logic)
// ============================================================================

export function resolveProjectileEffect(p) {
  if (!p) return 'damage';
  if (p.unblockable || p.tier === 'lethal' || p.effect === 'unparryable') {
    return 'unparryable';
  }
  const ef = p.effect;
  if (ef === 'slow' || ef === 'poison' || ef === 'damage' || ef === 'parryable') {
    return ef;
  }
  if (typeof p.parryable === 'boolean') {
    return p.parryable ? 'parryable' : 'damage';
  }
  if (p.tier === 'heavy') return 'damage';
  return 'parryable';
}

export function isProjectileUnblockable(p) {
  if (!p || p.friendly) return false;
  return resolveProjectileEffect(p) === 'unparryable';
}

export function isProjectileParryable(p) {
  if (!p || p.friendly || p.deflected) return false;
  return resolveProjectileEffect(p) === 'parryable';
}

export function resolveProjectileSizeTier(p) {
  const dmg = Number(p?.damage) || 20;
  if (dmg >= 40) return 'large';
  if (dmg >= 25) return 'medium';
  return 'small';
}

export function resolveProjectileMoveType(p) {
  if (!p) return 'straight';
  const mv = p.moveType;
  if (
    mv === 'straight' ||
    mv === 'accelerating' ||
    mv === 'sine' ||
    mv === 'boomerang' ||
    mv === 'homing' ||
    mv === 'splitting' ||
    mv === 'curve'
  ) {
    return mv;
  }
  if ((p.splitCount || 0) > 0) return 'splitting';
  if ((p.homingRate || 0) > 0) return 'homing';
  if ((p.boomerangTime || 0) > 0) return 'boomerang';
  if ((p.sineAmp || 0) > 0) return 'sine';
  if ((p.accel || 0) > 0) return 'accelerating';
  if (p.curveRate) return 'curve';
  return 'straight';
}

export function resolveProjectileShape(p) {
  if (!p) return 'orb';
  if (p.kind === 'crimson_wave') return 'crimson_wave';
  const sh = p.shape;
  if (sh === 'orb' || sh === 'shard' || sh === 'wave' || sh === 'spiral' || sh === 'homing') {
    return sh;
  }
  const mv = resolveProjectileMoveType(p);
  if (mv === 'homing') return 'homing';
  if (mv === 'boomerang') return 'spiral';
  if (mv === 'splitting') return 'orb';
  if (mv === 'sine') return 'wave';
  if (mv === 'accelerating') return 'shard';

  const sk = p.subKind || '';
  if (sk === 'homing_hex') return 'homing';
  if (sk === 'hex_sigil' || sk === 'boss_hex_sigil') return 'spiral';
  if (
    sk === 'boss_crescent' ||
    sk === 'boss_ring_spark' ||
    p.kind === 'boss_wave'
  ) {
    return 'wave';
  }
  if (
    sk === 'crossbow_bolt' ||
    sk === 'inquisitor_bolt' ||
    sk === 'glaive_lance' ||
    sk === 'wraith_shard' ||
    sk === 'ricochet_shard' ||
    sk === 'blood_bolt' ||
    sk === 'boss_shotgun_buck' ||
    p.kind === 'glaive_lance'
  ) {
    return 'shard';
  }
  if (p.curveRate) return 'spiral';
  return 'orb';
}

export function resolveProjectileStyle(p) {
  const shape = resolveProjectileShape(p);
  if (shape === 'crimson_wave') return 'crimson_wave';
  const sizeTier = resolveProjectileSizeTier(p);
  const moveType = resolveProjectileMoveType(p);
  if (shape === 'orb') {
    if (moveType === 'splitting') return 'orb_split';
    return sizeTier === 'large' ? 'orb_large' : 'orb';
  }
  if (shape === 'wave') {
    return sizeTier === 'large' ? 'wave_large' : 'wave';
  }
  return shape; // 'shard' | 'spiral' | 'homing'
}

function getPaletteForProjectile(p) {
  if (p.deflected || p.friendly) {
    const slot = p.ownerSlot ?? p.attacker?.slot ?? 0;
    return playerPaletteEntries[((Math.trunc(Number(slot) || 0) % 4) + 4) % 4];
  }
  const effect = resolveProjectileEffect(p);
  return effectPaletteEntries[effect] || effectPaletteEntries.damage;
}

export function getProjectileSparkColor(p) {
  return getPaletteForProjectile(p).pal.spark;
}

export function getProjectileLightRgb(p) {
  if (p.deflected || p.friendly) return [0.48, 0.96, 1.0];
  const ef = resolveProjectileEffect(p);
  if (ef === 'parryable') return [0.36, 0.88, 1.0];
  if (ef === 'slow') return [0.78, 0.56, 1.0];
  if (ef === 'poison') return [0.46, 0.92, 0.34];
  if (ef === 'unparryable') return [1.0, 0.88, 0.52];
  return [1.0, 0.24, 0.32];
}

// ============================================================================
// 3. Shared Player Status Effects (Slow & Poison DOT) — Solo, Co-op & Headless
// ============================================================================

export function getPlayerSlowMult(pl) {
  if (!pl || !(pl.slowTimer > 0)) return 1.0;
  const m = Number(pl.slowMult);
  return Number.isFinite(m) && m > 0.1 && m <= 1 ? m : STATUS_EFFECT_CONFIG.slow.speedMult;
}

export function clearPlayerStatusEffects(pl) {
  if (!pl) return;
  pl.slowTimer = 0;
  pl.slowMaxTimer = 0;
  pl.slowMult = 1.0;
  pl.poisonTimer = 0;
  pl.poisonMaxTimer = 0;
  pl.poisonTickAccum = 0;
  pl.poisonTickDmg = STATUS_EFFECT_CONFIG.poison.tickDamage;
  pl.poisonTickInterval = STATUS_EFFECT_CONFIG.poison.tickInterval;
}

export function applyPlayerStatusEffect(pl, effect, opts = null) {
  if (!pl || pl.downed || pl.hp <= 0) return false;
  if (effect === 'slow') {
    const dur = Number(opts?.slowDuration) || STATUS_EFFECT_CONFIG.slow.duration;
    const mult = Number(opts?.slowMult) || STATUS_EFFECT_CONFIG.slow.speedMult;
    pl.slowTimer = Math.max(pl.slowTimer || 0, dur);
    pl.slowMaxTimer = Math.max(pl.slowMaxTimer || 0, dur);
    pl.slowMult = pl.slowTimer > 0 ? Math.min(pl.slowMult && pl.slowMult < 1 ? pl.slowMult : 1, mult) : mult;
    return true;
  }
  if (effect === 'poison') {
    const dur = Number(opts?.poisonDuration) || STATUS_EFFECT_CONFIG.poison.duration;
    const tickDmg = Number(opts?.poisonTickDmg) || STATUS_EFFECT_CONFIG.poison.tickDamage;
    const tickInterval = Number(opts?.poisonTickInterval) || STATUS_EFFECT_CONFIG.poison.tickInterval;
    const wasActive = (pl.poisonTimer || 0) > 0;
    pl.poisonTimer = Math.max(pl.poisonTimer || 0, dur);
    pl.poisonMaxTimer = Math.max(pl.poisonMaxTimer || 0, dur);
    pl.poisonTickDmg = tickDmg;
    pl.poisonTickInterval = tickInterval;
    if (!wasActive) {
      pl.poisonTickAccum = 0;
    }
    return true;
  }
  return false;
}

// Ticks slow and poison timers; invokes onDotTick(pl, dmg) on every poison tick (host-authoritative / solo / sim).
export function tickPlayerStatusEffects(pl, dt, onDotTick = null, authoritative = true) {
  if (!pl || !(dt > 0)) return 0;
  if (pl.downed || pl.hp <= 0) {
    if ((pl.slowTimer || 0) > 0 || (pl.poisonTimer || 0) > 0) {
      clearPlayerStatusEffects(pl);
    }
    return 0;
  }
  if (pl.slowTimer > 0) {
    pl.slowTimer = Math.max(0, pl.slowTimer - dt);
    if (pl.slowTimer <= 0) {
      pl.slowMaxTimer = 0;
      pl.slowMult = 1.0;
    }
  }
  let dotTotal = 0;
  if (pl.poisonTimer > 0) {
    const prevTimer = pl.poisonTimer;
    pl.poisonTimer = Math.max(0, pl.poisonTimer - dt);
    if (authoritative) {
      const interval = pl.poisonTickInterval || STATUS_EFFECT_CONFIG.poison.tickInterval;
      const tickDmg = pl.poisonTickDmg || STATUS_EFFECT_CONFIG.poison.tickDamage;
      const effDt = Math.min(dt, prevTimer);
      pl.poisonTickAccum = (pl.poisonTickAccum || 0) + effDt;
      while (pl.poisonTickAccum >= interval - 1e-6) {
        pl.poisonTickAccum -= interval;
        dotTotal += tickDmg;
        if (typeof onDotTick === 'function') {
          onDotTick(pl, tickDmg);
        }
        if (pl.downed || pl.hp <= 0) {
          clearPlayerStatusEffects(pl);
          break;
        }
      }
    }
    if (pl.poisonTimer <= 0) {
      pl.poisonMaxTimer = 0;
      pl.poisonTickAccum = 0;
    }
  }
  return dotTotal;
}

// ============================================================================
// 4. Zero-Allocation Projectile Motion & Split Physics (Host, Headless, Guest)
// ============================================================================

export function stepProjectileMotion(p, dt, livingPlayers, onSplitChild = null, isGuestInterp = false) {
  if (!p || p.dead || !(dt > 0)) return false;
  const agePrev = p.age || 0;
  const age = agePrev + dt;
  p.age = age;

  const moveType = resolveProjectileMoveType(p);

  if (moveType === 'accelerating') {
    const accel = Number(p.accel) || 280;
    const curSpd = Math.hypot(p.vx || 0, p.vy || 0);
    if (!p.baseSpeed) p.baseSpeed = curSpd || 220;
    const maxSpd = Number(p.maxSpeed) || Math.max(540, p.baseSpeed * 1.9);
    const nextSpd = Math.min(maxSpd, curSpd + accel * dt);
    const ang = Number.isFinite(p.angle) ? p.angle : Math.atan2(p.vy || 0, p.vx || 1);
    p.angle = ang;
    p.vx = Math.cos(ang) * nextSpd;
    p.vy = Math.sin(ang) * nextSpd;
  } else if (moveType === 'sine') {
    if (!Number.isFinite(p.baseAngle)) {
      p.baseAngle = Number.isFinite(p.angle) ? p.angle : Math.atan2(p.vy || 0, p.vx || 1);
    }
    if (!p.baseSpeed) {
      p.baseSpeed = Math.hypot(p.vx || 0, p.vy || 0) || 230;
    }
    const amp = Number(p.sineAmp) || 44;
    const freq = Number(p.sineFreq) || 7.2;
    const phase = Number(p.sinePhase) || 0;
    const cosB = Math.cos(p.baseAngle);
    const sinB = Math.sin(p.baseAngle);
    const latV = amp * freq * Math.cos(age * freq + phase);
    p.vx = cosB * p.baseSpeed - sinB * latV;
    p.vy = sinB * p.baseSpeed + cosB * latV;
    p.angle = Math.atan2(p.vy, p.vx);
  } else if (moveType === 'boomerang') {
    if (!Number.isFinite(p.baseAngle)) {
      p.baseAngle = Number.isFinite(p.angle) ? p.angle : Math.atan2(p.vy || 0, p.vx || 1);
    }
    if (!p.baseSpeed) {
      p.baseSpeed = Math.hypot(p.vx || 0, p.vy || 0) || 340;
    }
    const bTime = Math.max(0.2, Number(p.boomerangTime) || 0.85);
    if (p.curveRate) {
      p.baseAngle += p.curveRate * dt;
    }
    const factor = clamp(1 - age / bTime, -1.15, 1.0);
    p.vx = Math.cos(p.baseAngle) * p.baseSpeed * factor;
    p.vy = Math.sin(p.baseAngle) * p.baseSpeed * factor;
    if (Math.abs(factor) > 0.04) {
      p.angle = factor >= 0 ? p.baseAngle : p.baseAngle + Math.PI;
    }
  } else if (moveType === 'homing') {
    const rate = Number(p.homingRate) || 1.45;
    const hDur = Number(p.homingDuration) || 2.15;
    if (!isGuestInterp && !p.friendly && age <= hDur && Array.isArray(livingPlayers) && livingPlayers.length > 0) {
      let bestPl = null;
      let bestD2 = Infinity;
      for (let i = 0; i < livingPlayers.length; i++) {
        const pl = livingPlayers[i];
        if (!pl || pl.downed || pl.hp <= 0) continue;
        const dx = pl.x - p.x;
        const dy = pl.y - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestPl = pl;
        }
      }
      if (bestPl) {
        const spd = Math.hypot(p.vx || 0, p.vy || 0) || 180;
        const curAng = Math.atan2(p.vy || 0, p.vx || 1);
        const wantAng = Math.atan2(bestPl.y - p.y, bestPl.x - p.x);
        let diff = wantAng - curAng;
        while (diff > Math.PI) diff -= TAU;
        while (diff < -Math.PI) diff += TAU;
        const maxTurn = rate * dt;
        const nextAng = curAng + clamp(diff, -maxTurn, maxTurn);
        p.angle = nextAng;
        p.vx = Math.cos(nextAng) * spd;
        p.vy = Math.sin(nextAng) * spd;
      }
    }
  } else if (moveType === 'curve' || p.curveRate) {
    const cr = Number(p.curveRate) || 0;
    if (cr) {
      const spd = Math.hypot(p.vx || 0, p.vy || 0);
      const ang = (Number.isFinite(p.angle) ? p.angle : Math.atan2(p.vy || 0, p.vx || 1)) + cr * dt;
      p.angle = ang;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd;
    }
  }

  // Advance position & lifetime (guest interpolation handles dead-reckoning blend separately)
  if (!isGuestInterp) {
    p.x += (p.vx || 0) * dt;
    p.y += (p.vy || 0) * dt;
    p.life -= dt;
  }

  // Splitting orb detonation (host-authoritative / solo / headless only)
  if (
    !isGuestInterp &&
    moveType === 'splitting' &&
    !p._splitDone &&
    (p.splitCount || 0) > 0
  ) {
    const splitTime = Number(p.splitTime) || 0.78;
    if (age >= splitTime || p.life <= 0.04) {
      p._splitDone = true;
      p.dead = true;
      if (typeof onSplitChild === 'function') {
        const count = Math.max(2, Math.trunc(p.splitCount || 4));
        const spread = Number(p.splitSpread);
        const baseAng = Number.isFinite(p.angle) ? p.angle : Math.atan2(p.vy || 0, p.vx || 1);
        const childSpeed = Number(p.splitChildSpeed) || Math.max(230, Math.hypot(p.vx || 0, p.vy || 0) * 1.28);
        const childDamage = Number(p.splitChildDamage) || 18;
        const childEffect = p.splitChildEffect || resolveProjectileEffect(p);
        const childShape = p.splitChildShape || 'orb';
        const childMoveType = p.splitChildMoveType || 'straight';
        const childLife = Number(p.splitChildLife) || 2.1;
        const isRadial = !(spread > 0 && spread < TAU - 0.05);
        const centerIdx = (count - 1) * 0.5;
        for (let k = 0; k < count; k++) {
          const cAng = isRadial
            ? baseAng + (k * TAU) / count + Math.PI / count
            : baseAng + (count > 1 ? ((k - centerIdx) / centerIdx) * (spread * 0.5) : 0);
          onSplitChild({
            kind: 'orb',
            shape: childShape,
            effect: childEffect,
            moveType: childMoveType,
            unblockable: childEffect === 'unparryable',
            parryable: childEffect === 'parryable',
            tier: childEffect === 'unparryable' ? 'lethal' : childDamage >= 40 ? 'heavy' : 'standard',
            friendly: Boolean(p.friendly),
            owner: p.owner || null,
            x: p.x + Math.cos(cAng) * 8,
            y: p.y + Math.sin(cAng) * 8,
            vx: Math.cos(cAng) * childSpeed,
            vy: Math.sin(cAng) * childSpeed,
            angle: cAng,
            radius: childDamage >= 40 ? 15 : childDamage >= 25 ? 11 : 8,
            damage: childDamage,
            life: childLife,
            maxLife: childLife,
            splitCount: 0
          });
        }
      }
      return true;
    }
  }

  return false;
}

// ============================================================================
// 5. Crisp Gritty Pixel-Art Sprite Definitions (All 5 Shapes + Heavy Variants)
// ============================================================================

const SPRITE_DEFS = {
  // 1a. ORB — Straight faceted sphere (9x9)
  orb: {
    w: 9,
    h: 9,
    frames: 2,
    rotatable: false,
    draw(px, pal, f) {
      px(2, 1, 5, 7, pal.dark);
      px(1, 2, 7, 5, pal.dark);
      px(2, 2, 5, 5, pal.mid);
      px(3, 1, 3, 7, pal.mid);
      px(1, 3, 7, 3, pal.mid);
      px(2, 2, 4, 4, pal.hi);
      if (f === 0) {
        px(3, 3, 3, 3, pal.hi);
        px(3, 3, 2, 2, pal.core);
      } else {
        px(4, 3, 2, 3, pal.core);
        px(3, 4, 3, 2, pal.core);
      }
      // Subtle specular tooth for dark-floor readability
      px(2, 2, 1, 1, pal.core);
    }
  },

  // 1b. ORB (Splitting) — Sphere with 4 diagonal fracture studs (11x11)
  orb_split: {
    w: 11,
    h: 11,
    frames: 2,
    rotatable: false,
    draw(px, pal, f) {
      // 4 diagonal fracture nodules telegraphing upcoming split
      px(1, 1, 2, 2, f === 0 ? pal.hi : pal.core);
      px(8, 1, 2, 2, f === 0 ? pal.hi : pal.core);
      px(1, 8, 2, 2, f === 0 ? pal.mid : pal.hi);
      px(8, 8, 2, 2, f === 0 ? pal.mid : pal.hi);
      // Core sphere
      px(3, 2, 5, 7, pal.dark);
      px(2, 3, 7, 5, pal.dark);
      px(3, 3, 5, 5, pal.mid);
      px(4, 2, 3, 7, pal.mid);
      px(2, 4, 7, 3, pal.mid);
      px(3, 3, 4, 4, pal.hi);
      // Cross-fracture seam inside core
      px(5, 3, 1, 5, f === 0 ? pal.deep : pal.core);
      px(3, 5, 5, 1, f === 0 ? pal.deep : pal.core);
      px(5, 5, 1, 1, pal.core);
    }
  },

  // 1c. ORB (Large Heavy Dread-Orb, >= 40 dmg) — Armored faceted sphere (13x13)
  orb_large: {
    w: 13,
    h: 13,
    frames: 2,
    rotatable: false,
    draw(px, pal, f) {
      for (let y = 1; y <= 11; y++) {
        for (let x = 1; x <= 11; x++) {
          const ax = Math.abs(x - 6);
          const ay = Math.abs(y - 6);
          const man = ax + ay;
          if (ax <= 5 && ay <= 5 && man <= 8) {
            let col = pal.mid;
            if (man >= 7 || ax === 5 || ay === 5) col = x + y > 12 ? pal.dark : pal.mid;
            else if (man <= 4) col = pal.hi;
            if ((ax === 2 && ay === 2)) col = pal.deep;
            if ((f === 0 && man <= 2) || (f === 1 && ax <= 1 && ay <= 1)) col = pal.core;
            px(x, y, 1, 1, col);
          }
        }
      }
      // Four cardinal iron studs
      px(5, 1, 3, 1, pal.hi);
      px(5, 11, 3, 1, pal.dark);
      px(1, 5, 1, 3, pal.hi);
      px(11, 5, 1, 3, pal.dark);
      if (f === 1) {
        px(6, 2, 1, 1, pal.core);
        px(6, 10, 1, 1, pal.core);
        px(2, 6, 1, 1, pal.core);
        px(10, 6, 1, 1, pal.core);
      }
    }
  },

  // 2. SHARD — Fast aimed / accelerating razor spearhead dart (13x7, rotatable)
  shard: {
    w: 13,
    h: 7,
    frames: 2,
    rotatable: true,
    draw(px, pal, f) {
      // Swept notched tail fins + narrow razor shaft + sharp arrowhead
      px(0, 1, 3, 1, pal.dark);
      px(0, 5, 3, 1, pal.dark);
      px(1, 2, 4, 3, pal.dark);
      px(2, 2, 6, 3, pal.mid);
      px(5, 1, 4, 5, pal.mid);
      px(6, 1, 3, 5, pal.hi);
      px(7, 2, 4, 3, pal.hi);
      px(11, 3, 2, 1, pal.core);
      if (f === 0) {
        px(6, 3, 5, 1, pal.core);
        px(1, 1, 2, 1, pal.mid);
        px(1, 5, 2, 1, pal.mid);
      } else {
        px(7, 3, 5, 1, pal.core);
        px(4, 3, 2, 1, pal.hi);
        px(8, 2, 2, 3, pal.core);
      }
    }
  },

  // 3a. WAVE — Expanding crescent ring / sine wave arc (11x13, rotatable)
  wave: {
    w: 11,
    h: 13,
    frames: 2,
    rotatable: true,
    draw(px, pal, f) {
      // Frame 0: crisp arc; Frame 1: subtly expanded/flared tips
      const rows = f === 0
        ? [
            [2, 5], [4, 7], [5, 8], [6, 9], [7, 10],
            [7, 10], [7, 10], [7, 10],
            [7, 10], [6, 9], [5, 8], [4, 7], [2, 5]
          ]
        : [
            [1, 5], [3, 7], [5, 8], [6, 9], [7, 10],
            [8, 11], [8, 11], [8, 11],
            [7, 10], [6, 9], [5, 8], [3, 7], [1, 5]
          ];
      for (let y = 0; y < rows.length; y++) {
        const [x0, x1] = rows[y];
        const len = Math.max(1, x1 - x0);
        px(x0, y, len, 1, pal.dark);
        if (len >= 2) px(x0 + 1, y, len - 1, 1, pal.mid);
        px(x1 - 2, y, 2, 1, pal.hi);
        if (y >= 2 && y <= 10) {
          px(x1 - 1, y, 1, 1, pal.core);
        }
      }
    }
  },

  // 3b. WAVE (Large Heavy Crescent, >= 40 dmg) — Wide sweeping shockwave (13x15, rotatable)
  wave_large: {
    w: 13,
    h: 15,
    frames: 2,
    rotatable: true,
    draw(px, pal, f) {
      const rows = [
        [1, 4], [3, 7], [5, 9], [6, 10], [7, 11], [8, 12],
        [8, 12], [8, 12], [8, 12],
        [8, 12], [7, 11], [6, 10], [5, 9], [3, 7], [1, 4]
      ];
      for (let y = 0; y < rows.length; y++) {
        const [x0, x1] = rows[y];
        const len = Math.max(1, x1 - x0);
        px(x0, y, len, 1, pal.dark);
        if (len >= 2) px(x0 + 1, y, len - 1, 1, pal.mid);
        px(x1 - 2, y, 2, 1, pal.hi);
        if (y >= 2 && y <= 12) {
          px(x1 - 1, y, 1, 1, f === 0 || (y & 1) === 0 ? pal.core : pal.hi);
        }
      }
    }
  },

  // 4. SPIRAL — 4-blade rotating occult pinwheel / boomerang star (11x11, 4 spin frames!)
  spiral: {
    w: 11,
    h: 11,
    frames: 4,
    rotatable: false,
    draw(px, pal, f) {
      // Center axle
      px(4, 4, 3, 3, pal.dark);
      px(4, 4, 3, 3, pal.mid);
      px(5, 5, 1, 1, pal.core);

      if (f === 0) {
        // Cardinal curved blades (0 deg)
        px(5, 0, 1, 4, pal.hi); px(6, 1, 2, 2, pal.mid); px(6, 0, 1, 1, pal.core);
        px(5, 7, 1, 4, pal.hi); px(3, 8, 2, 2, pal.mid); px(4, 10, 1, 1, pal.core);
        px(7, 5, 4, 1, pal.hi); px(8, 6, 2, 2, pal.mid); px(10, 6, 1, 1, pal.core);
        px(0, 5, 4, 1, pal.hi); px(1, 3, 2, 2, pal.mid); px(0, 4, 1, 1, pal.core);
        px(4, 4, 3, 3, pal.hi); px(5, 5, 1, 1, pal.core);
      } else if (f === 1) {
        // Rotated ~22.5 deg clockwise
        px(6, 0, 2, 3, pal.hi); px(7, 2, 2, 2, pal.mid); px(7, 0, 1, 1, pal.core);
        px(3, 8, 2, 3, pal.hi); px(2, 7, 2, 2, pal.mid); px(3, 10, 1, 1, pal.core);
        px(8, 6, 3, 2, pal.hi); px(7, 7, 2, 2, pal.mid); px(10, 7, 1, 1, pal.core);
        px(0, 3, 3, 2, pal.hi); px(2, 2, 2, 2, pal.mid); px(0, 3, 1, 1, pal.core);
        px(4, 4, 3, 3, pal.hi); px(5, 5, 1, 1, pal.core);
      } else if (f === 2) {
        // Diagonal curved blades (45 deg)
        px(8, 1, 2, 2, pal.core); px(7, 2, 2, 2, pal.hi); px(6, 3, 2, 2, pal.mid); px(8, 3, 1, 2, pal.dark);
        px(1, 8, 2, 2, pal.core); px(2, 7, 2, 2, pal.hi); px(3, 6, 2, 2, pal.mid); px(2, 6, 1, 2, pal.dark);
        px(1, 1, 2, 2, pal.core); px(2, 2, 2, 2, pal.hi); px(3, 3, 2, 2, pal.mid); px(3, 1, 2, 1, pal.dark);
        px(8, 8, 2, 2, pal.core); px(7, 7, 2, 2, pal.hi); px(6, 6, 2, 2, pal.mid); px(6, 9, 2, 1, pal.dark);
        px(4, 4, 3, 3, pal.hi); px(5, 5, 1, 1, pal.core);
      } else {
        // Rotated ~67.5 deg clockwise
        px(3, 0, 2, 3, pal.hi); px(2, 2, 2, 2, pal.mid); px(3, 0, 1, 1, pal.core);
        px(6, 8, 2, 3, pal.hi); px(7, 7, 2, 2, pal.mid); px(7, 10, 1, 1, pal.core);
        px(8, 3, 3, 2, pal.hi); px(7, 2, 2, 2, pal.mid); px(10, 3, 1, 1, pal.core);
        px(0, 6, 3, 2, pal.hi); px(2, 7, 2, 2, pal.mid); px(0, 7, 1, 1, pal.core);
        px(4, 4, 3, 3, pal.hi); px(5, 5, 1, 1, pal.core);
      }
    }
  },

  // 5. HOMING — Tapered blazing comet head with occult slit-eye (11x9, rotatable)
  //    Paired with a 6-segment tapered pixel comet tail in drawProjectileSprite!
  homing: {
    w: 11,
    h: 9,
    frames: 2,
    rotatable: true,
    draw(px, pal, f) {
      // Swept flame-tail base on left (-X), bulbous comet eye-head on right (+X)
      px(0, 4, 3, 1, pal.dark);
      px(1, 3, 3, 3, pal.dark);
      px(2, 2, 4, 5, pal.mid);
      px(4, 1, 5, 7, pal.dark);
      px(5, 1, 4, 7, pal.mid);
      px(4, 2, 6, 5, pal.hi);
      px(8, 3, 3, 3, pal.hi);
      // Glowing comet eye core
      px(6, 3, 3, 3, pal.core);
      px(7, 4, 1, 1, f === 0 ? pal.deep : pal.dark);
      // Trailing wisps
      if (f === 0) {
        px(1, 2, 2, 1, pal.hi);
        px(0, 4, 2, 1, pal.mid);
      } else {
        px(1, 6, 2, 1, pal.hi);
        px(2, 4, 2, 1, pal.core);
      }
    }
  },

  // Player Parry Wave (15x19) — crisp pixel crescent in player's cloak slot palette
  crimson_wave: {
    w: 15,
    h: 19,
    frames: 2,
    rotatable: true,
    draw(px, pal, f) {
      const rows = [
        [2, 5], [4, 8], [6, 10], [7, 11], [8, 12], [9, 13],
        [10, 14], [10, 14], [10, 14], [10, 14], [10, 14], [10, 14], [10, 14],
        [9, 13], [8, 12], [7, 11], [6, 10], [4, 8], [2, 5]
      ];
      for (let y = 1; y < rows.length - 1; y++) {
        const [x0, x1] = rows[y];
        px(x0, y, Math.max(1, x1 - x0), 1, pal.mid);
        px(x1 - 2, y, 2, 1, pal.hi);
        if (y >= 3 && y <= 15) {
          px(x1 - 1, y, 1, 1, f === 0 ? pal.core : '#f8f4f4');
        }
      }
    }
  },

  // Bomber lit-fuse iron bomb (13x14)
  lit_bomb: {
    w: 13,
    h: 14,
    frames: 2,
    rotatable: false,
    draw(px, _pal, f) {
      if (f === 0) {
        px(7, 0, 3, 3, '#09070b');
        px(8, 1, 1, 1, '#f8f4f4');
        px(7, 0, 1, 1, '#ffd69c');
        px(9, 1, 1, 1, '#e86830');
      } else {
        px(6, 0, 4, 3, '#09070b');
        px(7, 1, 2, 1, '#ffd69c');
        px(8, 0, 1, 1, '#f8f4f4');
        px(9, 2, 1, 1, '#e86830');
      }
      px(6, 2, 2, 2, '#c4b2ac');
      px(5, 4, 3, 1, '#585058');
      px(3, 5, 7, 8, '#1d1921');
      px(2, 6, 9, 6, '#1d1921');
      px(3, 6, 6, 5, '#342e36');
      px(2, 8, 9, 2, '#700a18');
      px(3, 8, 6, 2, '#b81226');
      px(4, 8, 2, 1, '#f22038');
      px(3, 6, 2, 2, '#8a8086');
      px(3, 6, 1, 1, '#d0c8cc');
    }
  },

  // Censer lobbed ember mortar (11x11)
  censer_ember: {
    w: 11,
    h: 11,
    frames: 2,
    rotatable: false,
    draw(px, _pal, f) {
      px(2, 2, 7, 7, '#1f5e27');
      px(3, 2, 5, 7, '#3ea83a');
      px(2, 3, 7, 5, '#7ae858');
      if (f === 0) {
        px(3, 3, 5, 5, '#7ae858');
        px(4, 4, 3, 3, '#e6ffd8');
        px(1, 1, 2, 2, '#3ea83a');
      } else {
        px(4, 3, 3, 5, '#7ae858');
        px(3, 4, 5, 3, '#7ae858');
        px(5, 5, 1, 1, '#e6ffd8');
        px(8, 1, 2, 2, '#7ae858');
      }
    }
  }
};

// ============================================================================
// 6. Offscreen Pixel Sprite Cache (Keyed by style|pal|scale|frame|dir|dpr)
// ============================================================================

const spriteCache = new Map();
const ringCache = new Map();
let cachedDpr = 1;

function makeOffscreen(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function setProjectileCacheDpr(dpr) {
  const snapped = Math.max(1, Math.min(3, Math.round(dpr || 1)));
  if (snapped !== cachedDpr) {
    cachedDpr = snapped;
    spriteCache.clear();
    ringCache.clear();
  }
}

const COLOR_CACHE = new Map();
function rgb(hex) {
  let c = COLOR_CACHE.get(hex);
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    COLOR_CACHE.set(hex, c);
  }
  return c;
}

function getCachedSprite(style, palKey, pal, worldScale, frame, dirBucket) {
  const def = SPRITE_DEFS[style] || SPRITE_DEFS.orb;
  const bucket = def.rotatable ? ((dirBucket % DIR_BUCKETS) + DIR_BUCKETS) % DIR_BUCKETS : 0;
  const fMod = frame % (def.frames || 2);
  const key = style + '|' + palKey + '|' + worldScale + '|' + fMod + '|' + bucket + '|' + cachedDpr;
  const hit = spriteCache.get(key);
  if (hit) return hit;

  if (spriteCache.size > 1600) {
    spriteCache.clear();
  }

  const base = makeOffscreen(def.w, def.h);
  const bctx = base.getContext('2d');
  def.draw((x, y, w, h, color) => {
    bctx.fillStyle = color;
    bctx.fillRect(x, y, w, h);
  }, pal, fMod);
  const data = bctx.getImageData(0, 0, def.w, def.h).data;

  // Keep only the colored body; rebuild a clean 1-art-pixel #09070b outline after rotation.
  const body = new Uint8Array(def.w * def.h);
  for (let y = 0; y < def.h; y++) {
    for (let x = 0; x < def.w; x++) {
      const i = (y * def.w + x) * 4;
      const isOutline = data[i] === 9 && data[i + 1] === 7 && data[i + 2] === 11;
      if (data[i + 3] > 0 && !isOutline) {
        body[y * def.w + x] = 1;
      }
    }
  }

  let lw, lh, grid;
  if (def.rotatable && bucket !== 0) {
    let side = Math.ceil(Math.hypot(def.w, def.h)) + 4;
    if ((side % 2) === 0) side++;
    lw = lh = side;
    grid = new Int16Array(lw * lh).fill(-1);
    const angle = (bucket / DIR_BUCKETS) * TAU;
    const co = Math.cos(angle);
    const si = Math.sin(angle);
    for (let y = 0; y < lh; y++) {
      for (let x = 0; x < lw; x++) {
        const dx = x + 0.5 - lw / 2;
        const dy = y + 0.5 - lh / 2;
        const sx = Math.floor(dx * co + dy * si + def.w / 2);
        const sy = Math.floor(-dx * si + dy * co + def.h / 2);
        if (sx >= 0 && sy >= 0 && sx < def.w && sy < def.h && body[sy * def.w + sx]) {
          grid[y * lw + x] = sy * def.w + sx;
        }
      }
    }

    // Trace shard centerline directly so diagonal darts stay razor-continuous.
    if (style === 'shard') {
      const row = 3;
      let prev = null;
      for (let sx = 0; sx < def.w; sx++) {
        const src = row * def.w + sx;
        if (!body[src]) { prev = null; continue; }
        const dx = sx + 0.5 - def.w / 2;
        const dy = row + 0.5 - def.h / 2;
        const x = Math.floor(dx * co - dy * si + lw / 2);
        const y = Math.floor(dx * si + dy * co + lh / 2);
        const from = prev || [x, y];
        const steps = Math.max(Math.abs(x - from[0]), Math.abs(y - from[1]), 1);
        for (let k = 0; k <= steps; k++) {
          const ix = Math.round(from[0] + (x - from[0]) * k / steps);
          const iy = Math.round(from[1] + (y - from[1]) * k / steps);
          if (ix >= 1 && iy >= 1 && ix < lw - 1 && iy < lh - 1 && grid[iy * lw + ix] < 0) {
            grid[iy * lw + ix] = src;
          }
        }
        prev = [x, y];
      }
    }
  } else {
    const padTopLeft = 1;
    lw = def.w + 2;
    lh = def.h + 2;
    grid = new Int16Array(lw * lh).fill(-1);
    for (let y = 0; y < def.h; y++) {
      for (let x = 0; x < def.w; x++) {
        if (body[y * def.w + x]) grid[(y + padTopLeft) * lw + x + padTopLeft] = y * def.w + x;
      }
    }
  }

  const logical = makeOffscreen(lw, lh);
  const lctx = logical.getContext('2d');
  const img = lctx.createImageData(lw, lh);
  const outRgb = rgb('#09070b');
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      const idx = y * lw + x;
      const src = grid[idx];
      let color = null;
      if (src >= 0) {
        color = [data[src * 4], data[src * 4 + 1], data[src * 4 + 2]];
      } else {
        for (let oy = -1; oy <= 1 && !color; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (Math.abs(ox) + Math.abs(oy) !== 1) continue;
            const nx = x + ox;
            const ny = y + oy;
            if (nx >= 0 && ny >= 0 && nx < lw && ny < lh && grid[ny * lw + nx] >= 0) {
              color = outRgb;
              break;
            }
          }
        }
      }
      if (color) {
        img.data[idx * 4] = color[0];
        img.data[idx * 4 + 1] = color[1];
        img.data[idx * 4 + 2] = color[2];
        img.data[idx * 4 + 3] = 255;
      }
    }
  }
  lctx.putImageData(img, 0, 0);

  let ax0 = lw, ay0 = lh, ax1 = -1, ay1 = -1;
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      if (img.data[(y * lw + x) * 4 + 3]) {
        if (x < ax0) ax0 = x;
        if (x > ax1) ax1 = x;
        if (y < ay0) ay0 = y;
        if (y > ay1) ay1 = y;
      }
    }
  }
  const tw = Math.max(1, ax1 - ax0 + 1);
  const th = Math.max(1, ay1 - ay0 + 1);

  const out = makeOffscreen(tw * worldScale * cachedDpr, th * worldScale * cachedDpr);
  const octx = out.getContext('2d');
  octx.imageSmoothingEnabled = false;
  octx.drawImage(logical, ax0, ay0, tw, th, 0, 0, out.width, out.height);

  const entry = {
    canvas: out,
    drawW: tw * worldScale,
    drawH: th * worldScale,
    offsetX: (ax0 - lw / 2) * worldScale,
    offsetY: (ay0 - lh / 2) * worldScale
  };
  spriteCache.set(key, entry);
  return entry;
}

function drawCached(ctx, spr, x, y) {
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(spr.canvas, Math.round(x + spr.offsetX), Math.round(y + spr.offsetY), spr.drawW, spr.drawH);
}

// ============================================================================
// 7. Zero-Allocation Ring-Buffered Pixel Trails & Comet Tails
// ============================================================================

export function resetProjectileTrail(p) {
  if (!p) return;
  p._tHead = 0;
  p._tCount = 0;
  p._tTimer = 0;
}

export function updateProjectileTrail(p, dt) {
  if (!p) return;
  if (!p._tx) {
    p._tx = new Int16Array(MAX_TRAIL_CAP);
    p._ty = new Int16Array(MAX_TRAIL_CAP);
    p._tHead = 0;
    p._tCount = 0;
    p._tTimer = 0;
  }
  const shape = resolveProjectileShape(p);
  const moveType = resolveProjectileMoveType(p);
  const maxPts =
    shape === 'homing'
      ? 6
      : shape === 'shard' || moveType === 'boomerang' || moveType === 'sine'
      ? 4
      : 2;
  const interval = shape === 'homing' ? 0.022 : shape === 'shard' ? 0.024 : 0.032;

  p._tTimer -= dt;
  if (p._tTimer <= 0) {
    p._tTimer = interval;
    p._tx[p._tHead] = Math.round(p.x);
    p._ty[p._tHead] = Math.round(p.y);
    p._tHead = (p._tHead + 1) % MAX_TRAIL_CAP;
    if (p._tCount < maxPts) p._tCount++;
    else p._tCount = maxPts;
  }
}

export function drawProjectileSprite(ctx, p, time) {
  const shape = resolveProjectileShape(p);
  const style = resolveProjectileStyle(p);
  const sizeTier = resolveProjectileSizeTier(p);
  const moveType = resolveProjectileMoveType(p);
  const { key: palKey, pal } = getPaletteForProjectile(p);

  const worldScale =
    style === 'crimson_wave'
      ? 5
      : PROJECTILE_SIZE_TIERS[sizeTier].scale;

  let frame = 0;
  if (shape === 'spiral') {
    frame = Math.floor(time * 14) & 3;
  } else if (shape === 'wave' && style === 'wave') {
    // Expanding wave transitions cleanly to wider crescent frame as it travels
    frame = (p.age || 0) >= 0.34 ? 1 : 0;
  } else if (style === 'orb_split') {
    const splitTime = Number(p.splitTime) || 0.78;
    const nearSplit = (p.age || 0) >= splitTime - 0.22;
    frame = Math.floor(time * (nearSplit ? 22 : 10)) & 1;
  } else {
    frame = Math.floor(time * 11) & 1;
  }

  // Draw crisp pixel trail / comet tail from zero-allocation circular buffer
  const tCount = p._tCount || 0;
  if (tCount > 0 && p._tx && p._ty) {
    const isComet = shape === 'homing';
    const baseStep = worldScale; // 3 / 4 / 5 px matches projectile size tier!
    const oldestIdx = (p._tHead - tCount + MAX_TRAIL_CAP * 2) % MAX_TRAIL_CAP;
    for (let i = 0; i < tCount; i++) {
      const idx = (oldestIdx + i) % MAX_TRAIL_CAP;
      const tx = p._tx[idx];
      const ty = p._ty[idx];
      const frac = (i + 1) / (tCount + 1);

      if (isComet) {
        // Unmistakable tapered 6-step pixel comet tail with dark #09070b outline
        const units = Math.max(1, Math.round(1 + frac * 2.6));
        const sz = units * baseStep;
        const half = sz >> 1;
        ctx.globalAlpha = 0.45 + frac * 0.55;
        ctx.fillStyle = pal.out;
        ctx.fillRect(tx - half - baseStep, ty - half - baseStep, sz + baseStep * 2, sz + baseStep * 2);
        ctx.fillStyle = frac > 0.65 ? pal.hi : frac > 0.35 ? pal.mid : pal.dark;
        ctx.fillRect(tx - half, ty - half, sz, sz);
        if (frac > 0.6) {
          const cSz = Math.max(2, baseStep);
          const cHalf = cSz >> 1;
          ctx.fillStyle = pal.core;
          ctx.fillRect(tx - cHalf, ty - cHalf, cSz, cSz);
        }
      } else {
        const sz = frac > 0.5 ? baseStep * 2 : baseStep;
        const half = sz >> 1;
        ctx.globalAlpha = 0.30 + frac * 0.55;
        ctx.fillStyle = pal.out;
        ctx.fillRect(tx - half - 2, ty - half - 2, sz + 4, sz + 4);
        ctx.fillStyle = frac > 0.55 ? pal.hi : pal.mid;
        ctx.fillRect(tx - half, ty - half, sz, sz);
        if (i === tCount - 1) {
          ctx.fillStyle = pal.core;
          ctx.fillRect(tx - 1, ty - 1, 2, 2);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  const ang =
    Math.abs(p.vx || 0) > 1 || Math.abs(p.vy || 0) > 1
      ? Math.atan2(p.vy || 0, p.vx || 1)
      : Number(p.angle) || 0;
  const dirBucket = Math.round((((ang % TAU) + TAU) % TAU) / TAU * DIR_BUCKETS) % DIR_BUCKETS;
  const spr = getCachedSprite(style, palKey, pal, worldScale, frame, dirBucket);
  drawCached(ctx, spr, p.x, p.y);
}

export function drawMortarSprite(ctx, m, time) {
  const style = m.mortarKind === 'censer_ember' ? 'censer_ember' : 'lit_bomb';
  const frame = Math.floor(time * 12) % 2;
  const pal = style === 'censer_ember' ? EFFECT_PALETTES.poison : MORTAR_PALETTE;
  const spr = getCachedSprite(style, style, pal, 4, frame, 0);
  drawCached(ctx, spr, m.x, m.y - (m.z || 0));
}

// ============================================================================
// 8. Crisp Pixel Blast-Radius Telegraph for Bombs & Lobbed Embers
// ============================================================================

function getRingCanvas(radius, color, kind) {
  const key = radius + '|' + color + '|' + kind + '|' + cachedDpr;
  let hit = ringCache.get(key);
  if (hit) return hit;
  if (ringCache.size >= 160) ringCache.clear();

  const unit = 4;
  const cells = Math.ceil(radius / unit) + 2;
  const size = cells * 2 + 1;
  const c = makeOffscreen(size * unit * cachedDpr, size * unit * cachedDpr);
  const g = c.getContext('2d');
  const scale = unit * cachedDpr;
  const cell = (x, y) => g.fillRect((x + cells) * scale, (y + cells) * scale, scale, scale);

  if (kind === 'fill') {
    g.fillStyle = color;
    for (let y = -cells; y <= cells; y++) {
      for (let x = -cells; x <= cells; x++) {
        if ((x + y) % 4 === 0 && (x - y) % 4 === 0 && Math.hypot(x, y) * unit < radius - unit) {
          cell(x, y);
        }
      }
    }
  } else {
    const count = Math.max(8, Math.round((TAU * radius) / (unit * 2.5)));
    const points = new Map();
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU;
      const x = Math.round(Math.cos(a) * radius / unit);
      const y = Math.round(Math.sin(a) * radius / unit);
      points.set(x + ',' + y, [x, y]);
    }
    if (kind === 'outer') {
      g.fillStyle = '#09070b';
      for (const [x, y] of points.values()) {
        cell(x - 1, y); cell(x + 1, y); cell(x, y - 1); cell(x, y + 1);
      }
    }
    g.fillStyle = color;
    for (const [x, y] of points.values()) cell(x, y);
  }
  hit = { canvas: c, size: size * unit, center: (cells + 0.5) * unit };
  ringCache.set(key, hit);
  return hit;
}

function blitRing(ctx, x, y, ring) {
  ctx.drawImage(ring.canvas, Math.round(x) - ring.center, Math.round(y) - ring.center, ring.size, ring.size);
}

export function drawPixelMortarTelegraph(ctx, m) {
  const t = clamp(Math.max(0, m.elapsed) / Math.max(0.05, m.duration), 0, 1);
  const tx = Math.round(m.targetX);
  const ty = Math.round(m.targetY);
  const r = Math.round(m.blastRadius);
  const isEmber = m.mortarKind === 'censer_ember';
  const edgeCol = isEmber ? '#7ae858' : '#f4cc7a';
  const innerCol = isEmber ? '#3ea83a' : '#f22038';

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = isEmber ? 0.16 : 0.18;
  blitRing(ctx, tx, ty, getRingCanvas(r, edgeCol, 'fill'));
  ctx.globalAlpha = 1;

  blitRing(ctx, tx, ty, getRingCanvas(r, edgeCol, 'outer'));

  const ir = Math.max(8, Math.round((r * t) / 4) * 4);
  if (ir < r - 4) blitRing(ctx, tx, ty, getRingCanvas(ir, innerCol, 'inner'));

  ctx.fillStyle = '#09070b';
  ctx.fillRect(tx - 10, ty - 6, 20, 12);
  ctx.fillRect(tx - 6, ty - 10, 12, 20);
  ctx.fillStyle = isEmber ? '#e6ffd8' : '#ffd69c';
  ctx.fillRect(tx - 8, ty - 2, 16, 4);
  ctx.fillRect(tx - 2, ty - 8, 4, 16);
  ctx.restore();
}

export function drawPixelEmberZone(ctx, hz, time) {
  const hx = Math.round(hz.x);
  const hy = Math.round(hz.y);
  const hr = Math.round(hz.r);
  const a = clamp(hz.life / hz.maxLife, 0, 1);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = a;
  blitRing(ctx, hx, hy, getRingCanvas(hr, '#e86830', 'outer'));

  const flick = Math.floor(time * 8) % 2;
  for (let k = 0; k < 7; k++) {
    const ang = k * 1.28 + 0.4;
    const dist = hr * (0.20 + (k % 3) * 0.25);
    const ex = Math.round(hx + Math.cos(ang) * dist);
    const ey = Math.round(hy + Math.sin(ang) * dist);
    ctx.fillStyle = '#09070b';
    ctx.fillRect(ex - 6, ey - 6, 12, 12);
    ctx.fillStyle = (k + flick) % 2 === 0 ? '#ffd69c' : '#e86830';
    ctx.fillRect(ex - 2, ey - 2, 4, 4);
  }
  ctx.restore();
}

// ============================================================================
// 9. Spawn Puffs, Impact Sparks & Capped Floor Scorch Decals
// ============================================================================

export function triggerProjectileSpawnPuff(p, spawnPixels) {
  if (!spawnPixels) return;
  const col = getProjectileSparkColor(p);
  const ang = Math.atan2(p.vy || 0, p.vx || 1);
  spawnPixels(p.x, p.y, 3, col, 85, ang, 0.7);
}

export function triggerProjectileImpact(p, state, spawnPixels, isWallBounce = false) {
  const { pal } = getPaletteForProjectile(p);
  if (spawnPixels) {
    spawnPixels(p.x, p.y, isWallBounce ? 5 : 4, isWallBounce ? '#f8f4f4' : pal.spark, isWallBounce ? 140 : 115);
  }
  if (!state.projDecals) state.projDecals = [];
  if (state.projDecals.length >= MAX_PROJ_DECALS) {
    state.projDecals.shift();
  }
  state.projDecals.push({
    x: Math.round(p.x),
    y: Math.round(p.y),
    color: pal.dark,
    accent: isWallBounce ? '#d0c8cc' : pal.mid,
    life: 1.6,
    maxLife: 1.6
  });
}

export function updateAndDrawProjectileDecals(ctx, state, dt) {
  const decals = state.projDecals;
  if (!decals || decals.length === 0) return;
  let w = 0;
  for (let i = 0; i < decals.length; i++) {
    const d = decals[i];
    if (!d) continue;
    if (dt > 0) d.life -= dt;
    if (d.life <= 0) continue;
    decals[w++] = d;
    if (ctx) {
      const a = clamp(d.life / d.maxLife, 0, 1) * 0.65;
      ctx.globalAlpha = a;
      ctx.fillStyle = '#09070b';
      ctx.fillRect(d.x - 3, d.y - 2, 6, 4);
      ctx.fillStyle = d.color;
      ctx.fillRect(d.x - 2, d.y - 1, 4, 2);
      ctx.fillStyle = d.accent;
      ctx.fillRect(d.x - 1, d.y - 1, 2, 1);
    }
  }
  decals.length = w;
  if (ctx) ctx.globalAlpha = 1;
}

// ============================================================================
// 10. Deterministic RotMG-Style Projectile Pattern Emitters (Browser & Node Safe)
// ============================================================================

function radiusForDamage(damage, override = 0) {
  if (override > 0) return override;
  if (damage >= 40) return 15;
  if (damage >= 25) return 11;
  return 8;
}

function makeProj(owner, x, y, ang, speed, opts) {
  const damage = Number(opts.damage) || 22;
  const effect = opts.unblockable ? 'unparryable' : (opts.effect || (opts.tier === 'heavy' ? 'damage' : 'parryable'));
  const unblockable = effect === 'unparryable' || Boolean(opts.unblockable);
  const parryable = effect === 'parryable' && !unblockable;
  const shape = opts.shape || 'orb';
  const moveType = opts.moveType || 'straight';
  const life = Number(opts.life) || 3.2;

  const p = {
    kind: shape === 'wave' ? 'boss_wave' : 'orb',
    shape,
    effect,
    moveType,
    tier: unblockable ? 'lethal' : parryable ? 'standard' : 'heavy',
    unblockable,
    parryable,
    pierce: Boolean(opts.pierce),
    bounces: Number(opts.bounces) || 0,
    friendly: false,
    owner,
    x,
    y,
    vx: Math.cos(ang) * speed,
    vy: Math.sin(ang) * speed,
    angle: ang,
    baseAngle: ang,
    baseSpeed: speed,
    age: 0,
    radius: radiusForDamage(damage, Number(opts.radius) || 0),
    damage,
    life,
    maxLife: life
  };
  if (opts.curveRate) p.curveRate = Number(opts.curveRate);
  if (opts.accel) p.accel = Number(opts.accel);
  if (opts.maxSpeed) p.maxSpeed = Number(opts.maxSpeed);
  if (opts.homingRate) p.homingRate = Number(opts.homingRate);
  if (opts.homingDuration) p.homingDuration = Number(opts.homingDuration);
  if (opts.sineAmp) p.sineAmp = Number(opts.sineAmp);
  if (opts.sineFreq) p.sineFreq = Number(opts.sineFreq);
  if (opts.sinePhase) p.sinePhase = Number(opts.sinePhase);
  if (opts.boomerangTime) p.boomerangTime = Number(opts.boomerangTime);
  if (opts.splitCount) {
    p.splitCount = Math.trunc(opts.splitCount);
    p.splitTime = Number(opts.splitTime) || 0.78;
    p.splitChildDamage = Number(opts.splitChildDamage) || 18;
    p.splitChildSpeed = Number(opts.splitChildSpeed) || Math.max(230, speed * 1.35);
    p.splitChildEffect = opts.splitChildEffect || effect;
    p.splitChildShape = opts.splitChildShape || 'orb';
    p.splitChildMoveType = opts.splitChildMoveType || 'straight';
    p.splitChildLife = Number(opts.splitChildLife) || 2.1;
    if (opts.splitSpread) p.splitSpread = Number(opts.splitSpread);
  }
  return p;
}

export function emitBulletRing(projectiles, owner, ox, oy, opts = {}) {
  if (!Array.isArray(projectiles)) return 0;
  const count = Math.max(3, Math.trunc(opts.count || 12));
  const baseAngle = Number(opts.baseAngle) || 0;
  const speed = Number(opts.speed) || 240;
  const heavySpeed = Number(opts.heavySpeed) || speed;
  const damage = Number(opts.damage) || 24;
  const heavyDamage = Number(opts.heavyDamage) || 38;
  const heavyEvery = Math.trunc(opts.heavyEvery || 0);
  const heavyParity = Math.trunc(opts.heavyParity || 0);
  const curveRate = Number(opts.curveRate) || 0;
  const spawnOffset = Number(opts.spawnOffset ?? 26);
  const life = Number(opts.life) || 3.4;
  const shape = opts.shape || (curveRate ? 'spiral' : 'wave');
  const moveType = opts.moveType || (opts.sineAmp ? 'sine' : curveRate ? 'curve' : 'straight');

  for (let k = 0; k < count; k++) {
    const ang = baseAngle + (k * TAU) / count;
    const isHeavy =
      opts.tier === 'heavy' ||
      (heavyEvery > 0 && ((k + heavyParity) % heavyEvery + heavyEvery) % heavyEvery === 0);
    const spd = isHeavy ? heavySpeed : speed;
    const eff = isHeavy
      ? (opts.heavyEffect || (opts.unblockable ? 'unparryable' : 'damage'))
      : (opts.effect || 'parryable');
    projectiles.push(
      makeProj(owner, ox + Math.cos(ang) * spawnOffset, oy + Math.sin(ang) * spawnOffset, ang, spd, {
        shape: isHeavy && opts.heavyShape ? opts.heavyShape : shape,
        effect: eff,
        moveType,
        unblockable: eff === 'unparryable',
        damage: isHeavy ? heavyDamage : damage,
        radius: isHeavy ? (opts.heavyRadius || 0) : (opts.radius || 0),
        curveRate: opts.alternateCurve && k % 2 === 1 ? -curveRate : curveRate,
        sineAmp: opts.sineAmp || 0,
        sineFreq: opts.sineFreq || 0,
        sinePhase: (opts.sinePhase || 0) + k * 0.5,
        life
      })
    );
  }
  return count;
}

export function emitSpiralStep(projectiles, owner, ox, oy, opts = {}) {
  if (!Array.isArray(projectiles)) return 0;
  const arms = Math.max(1, Math.trunc(opts.arms || 4));
  const baseAngle = Number(opts.angle) || 0;
  const speed = Number(opts.speed) || 245;
  const damage = Number(opts.damage) || 24;
  const isHeavy = opts.tier === 'heavy';
  const effect = opts.effect || (isHeavy ? 'damage' : 'parryable');
  const curveRate = Number(opts.curveRate) || 0.16;
  const spawnOffset = Number(opts.spawnOffset ?? 26);
  const life = Number(opts.life) || 3.3;
  let spawned = 0;

  for (let k = 0; k < arms; k++) {
    const ang = baseAngle + (k * TAU) / arms;
    projectiles.push(
      makeProj(owner, ox + Math.cos(ang) * spawnOffset, oy + Math.sin(ang) * spawnOffset, ang, speed, {
        shape: opts.shape || 'spiral',
        effect,
        moveType: opts.moveType || 'curve',
        curveRate,
        boomerangTime: opts.boomerangTime || 0,
        radius: opts.radius || 0,
        damage,
        life
      })
    );
    spawned++;
  }

  if (opts.dualCounter) {
    const counterSpeed = Number(opts.counterSpeed) || Math.round(speed * 0.88);
    const counterDamage = Number(opts.counterDamage) || 36;
    const counterEffect = opts.counterEffect || (opts.counterTier === 'standard' ? 'parryable' : 'damage');
    const counterOffsetAng = Number(opts.counterAngleOffset ?? Math.PI / arms);
    for (let k = 0; k < arms; k++) {
      const ang = -baseAngle + counterOffsetAng + (k * TAU) / arms;
      projectiles.push(
        makeProj(owner, ox + Math.cos(ang) * spawnOffset, oy + Math.sin(ang) * spawnOffset, ang, counterSpeed, {
          shape: opts.counterShape || 'spiral',
          effect: counterEffect,
          moveType: 'curve',
          curveRate: -curveRate,
          damage: counterDamage,
          life
        })
      );
      spawned++;
    }
  }
  return spawned;
}

export function emitAimedBurstPellet(projectiles, owner, ox, oy, aimAngle, opts = {}) {
  if (!Array.isArray(projectiles)) return 0;
  const ang = (Number(aimAngle) || 0) + (Number(opts.angleOffset) || 0);
  const targetSpeed = Number(opts.speed) || 345;
  const isHeavy = opts.tier === 'heavy';
  const effect = opts.effect || (opts.unblockable ? 'unparryable' : isHeavy ? 'damage' : 'parryable');
  const moveType = opts.moveType || 'accelerating';
  const startSpeed = moveType === 'accelerating' ? Math.round(targetSpeed * 0.72) : targetSpeed;
  const accel = moveType === 'accelerating' ? (Number(opts.accel) || 260) : (Number(opts.accel) || 0);
  const maxSpeed = moveType === 'accelerating' ? (Number(opts.maxSpeed) || Math.round(targetSpeed * 1.38)) : 0;
  const spawnOffset = Number(opts.spawnOffset ?? 24);
  const life = Number(opts.life) || 2.8;
  const damage = Number(opts.damage) || (isHeavy ? 38 : 24);

  projectiles.push(
    makeProj(owner, ox + Math.cos(ang) * spawnOffset, oy + Math.sin(ang) * spawnOffset, ang, startSpeed, {
      shape: opts.shape || 'shard',
      effect,
      moveType,
      unblockable: effect === 'unparryable',
      accel,
      maxSpeed,
      sineAmp: opts.sineAmp || 0,
      sineFreq: opts.sineFreq || 0,
      radius: opts.radius || 0,
      damage,
      life
    })
  );
  return 1;
}

export function emitShotgunFan(projectiles, owner, ox, oy, aimAngle, opts = {}) {
  if (!Array.isArray(projectiles)) return 0;
  const count = Math.max(3, Math.trunc(opts.count || 5));
  const spread = Number(opts.spreadAngle ?? 0.92);
  const speed = Number(opts.speed) || 315;
  const damage = Number(opts.damage) || 24;
  const heavyDamage = Number(opts.heavyDamage) || 40;
  const spawnOffset = Number(opts.spawnOffset ?? 26);
  const life = Number(opts.life) || 2.5;
  const centerIdx = (count - 1) * 0.5;
  let spawned = 0;

  for (let k = 0; k < count; k++) {
    const frac = count > 1 ? (k - centerIdx) / centerIdx : 0;
    const ang = aimAngle + frac * (spread * 0.5);
    const isCenterHeavy =
      opts.tier === 'heavy' ||
      (opts.centerHeavy !== false && Math.abs(k - centerIdx) <= (opts.heavyCenterRadius ?? 0.55));
    const pelletSpd = speed * (1 - Math.abs(frac) * 0.08);
    const eff = isCenterHeavy
      ? (opts.heavyEffect || 'damage')
      : (opts.effect || 'parryable');
    projectiles.push(
      makeProj(owner, ox + Math.cos(ang) * spawnOffset, oy + Math.sin(ang) * spawnOffset, ang, pelletSpd, {
        shape: isCenterHeavy && opts.heavyCrescent ? 'wave' : (opts.shape || 'shard'),
        effect: eff,
        moveType: opts.moveType || (isCenterHeavy ? 'straight' : 'accelerating'),
        accel: opts.moveType ? (opts.accel || 0) : (isCenterHeavy ? 0 : 120),
        maxSpeed: Math.round(pelletSpd * 1.25),
        damage: isCenterHeavy ? heavyDamage : damage,
        radius: isCenterHeavy ? (opts.heavyRadius || 0) : (opts.radius || 0),
        life
      })
    );
    spawned++;
  }

  if (opts.doubleRow && count >= 5) {
    const innerCount = count - 2;
    const innerCenter = (innerCount - 1) * 0.5;
    const innerSpeed = speed * 0.75;
    const innerSpread = spread * 0.74;
    for (let k = 0; k < innerCount; k++) {
      const frac = innerCount > 1 ? (k - innerCenter) / innerCenter : 0;
      const ang = aimAngle + frac * (innerSpread * 0.5);
      projectiles.push(
        makeProj(owner, ox + Math.cos(ang) * (spawnOffset - 4), oy + Math.sin(ang) * (spawnOffset - 4), ang, innerSpeed, {
          shape: opts.shape || 'shard',
          effect: opts.effect || 'parryable',
          moveType: 'straight',
          damage,
          life
        })
      );
      spawned++;
    }
  }
  return spawned;
}

export function emitBulletWallWithGaps(projectiles, owner, ox, oy, marchAngle, arena, opts = {}) {
  if (!Array.isArray(projectiles)) return 0;
  const slots = Math.max(5, Math.trunc(opts.slots || 11));
  const spacing = Number(opts.spacing) || 48;
  const gapWidthSlots = Math.max(2, Math.trunc(opts.gapWidthSlots || 2));
  const rawGapCenter =
    typeof opts.gapSlot === 'number' ? opts.gapSlot : Math.floor(slots * 0.5);
  const secondGapSlot = typeof opts.secondGapSlot === 'number' ? opts.secondGapSlot : -999;
  const speed = Number(opts.speed) || 215;
  const damage = Number(opts.damage) || 36;
  const life = Number(opts.life) || 4.2;
  const effect = opts.unblockable
    ? 'unparryable'
    : (opts.effect || (opts.tier === 'standard' ? 'parryable' : 'damage'));

  const pad = (arena?.wallPad ?? 56) + 8;
  const minX = pad;
  const maxX = (arena?.w ?? 1440) - pad;
  const minY = pad;
  const maxY = (arena?.h ?? 920) - pad;
  const pillars = Array.isArray(arena?.pillars) ? arena.pillars : [];

  const nx = -Math.sin(marchAngle);
  const ny = Math.cos(marchAngle);
  const centerIdx = (slots - 1) * 0.5;
  const forwardOffset = Number(opts.forwardOffset ?? 22);
  const baseX = ox + Math.cos(marchAngle) * forwardOffset;
  const baseY = oy + Math.sin(marchAngle) * forwardOffset;
  let spawned = 0;

  for (let i = 0; i < slots; i++) {
    const inGap1 = Math.abs(i - rawGapCenter) < gapWidthSlots * 0.55;
    const inGap2 = Math.abs(i - secondGapSlot) < gapWidthSlots * 0.55;
    if (inGap1 || inGap2) continue;

    const lateral = (i - centerIdx) * spacing;
    const bx = baseX + nx * lateral;
    const by = baseY + ny * lateral;
    if (bx <= minX || bx >= maxX || by <= minY || by >= maxY) continue;

    if (!opts.pierce) {
      let insidePillar = false;
      for (let p = 0; p < pillars.length; p++) {
        const pil = pillars[p];
        if (Math.hypot(bx - pil.x, by - pil.y) <= (pil.r || 25) + 8) {
          insidePillar = true;
          break;
        }
      }
      if (insidePillar) continue;
    }

    projectiles.push(
      makeProj(owner, bx, by, marchAngle, speed, {
        shape: opts.shape || 'orb',
        effect,
        moveType: 'straight',
        unblockable: effect === 'unparryable',
        pierce: Boolean(opts.pierce),
        radius: opts.radius || 11,
        damage,
        life
      })
    );
    spawned++;
  }
  return spawned;
}

export function emitSlowBigOrbs(projectiles, owner, ox, oy, aimAngle, opts = {}) {
  if (!Array.isArray(projectiles)) return 0;
  const count = Math.max(1, Math.trunc(opts.count || 1));
  const speed = Number(opts.speed) || 138;
  const damage = Number(opts.damage) || 50;
  const radius = Number(opts.radius) || 19;
  const life = Number(opts.life) || 5.2;
  const spawnOffset = Number(opts.spawnOffset ?? 30);
  const spread = Number(opts.spreadAngle ?? 0.72);
  const centerIdx = (count - 1) * 0.5;
  const isHoming = (Number(opts.homingRate) || 0) > 0;
  const isSplitting = (Number(opts.splitCount) || 0) > 0;
  const effect = opts.unblockable
    ? 'unparryable'
    : (opts.effect || (isHoming ? 'slow' : 'damage'));
  const shape = opts.shape || (isHoming ? 'homing' : 'orb');
  const moveType = opts.moveType || (isHoming ? 'homing' : isSplitting ? 'splitting' : 'straight');

  for (let k = 0; k < count; k++) {
    const ang = opts.radial
      ? aimAngle + (k * TAU) / count
      : count === 1
      ? aimAngle
      : aimAngle + ((k - centerIdx) / Math.max(1, centerIdx)) * (spread * 0.5);
    projectiles.push(
      makeProj(owner, ox + Math.cos(ang) * spawnOffset, oy + Math.sin(ang) * spawnOffset, ang, speed, {
        shape,
        effect,
        moveType,
        unblockable: effect === 'unparryable',
        homingRate: Number(opts.homingRate) || 0,
        homingDuration: Number(opts.homingDuration) || 2.3,
        curveRate: Number(opts.curveRate) || 0,
        splitCount: Number(opts.splitCount) || 0,
        splitTime: Number(opts.splitTime) || 1.25,
        splitChildDamage: Number(opts.splitChildDamage) || 18,
        splitChildSpeed: Number(opts.splitChildSpeed) || 240,
        splitChildEffect: opts.splitChildEffect || effect,
        splitChildShape: opts.splitChildShape || 'orb',
        radius,
        damage,
        life
      })
    );
  }
  return count;
}

// NEW P3 Emitters covering Boomerang, Splitting, and Sine-Wave families cleanly
export function emitBoomerangVolley(projectiles, owner, ox, oy, aimAngle, opts = {}) {
  if (!Array.isArray(projectiles)) return 0;
  const count = Math.max(1, Math.trunc(opts.count || 3));
  const spread = Number(opts.spreadAngle ?? 0.85);
  const speed = Number(opts.speed) || 355;
  const damage = Number(opts.damage) || 28;
  const effect = opts.effect || 'parryable';
  const boomerangTime = Number(opts.boomerangTime) || 0.78;
  const life = Number(opts.life) || boomerangTime * 2.05;
  const spawnOffset = Number(opts.spawnOffset ?? 24);
  const centerIdx = (count - 1) * 0.5;

  for (let k = 0; k < count; k++) {
    const ang = opts.radial
      ? aimAngle + (k * TAU) / count
      : count === 1
      ? aimAngle
      : aimAngle + ((k - centerIdx) / Math.max(1, centerIdx)) * (spread * 0.5);
    projectiles.push(
      makeProj(owner, ox + Math.cos(ang) * spawnOffset, oy + Math.sin(ang) * spawnOffset, ang, speed, {
        shape: 'spiral',
        effect,
        moveType: 'boomerang',
        boomerangTime,
        curveRate: Number(opts.curveRate) || 0,
        damage,
        life
      })
    );
  }
  return count;
}

export function emitSplittingOrb(projectiles, owner, ox, oy, aimAngle, opts = {}) {
  if (!Array.isArray(projectiles)) return 0;
  const count = Math.max(1, Math.trunc(opts.count || 1));
  const spread = Number(opts.spreadAngle ?? 0.65);
  const speed = Number(opts.speed) || 195;
  const damage = Number(opts.damage) || 34;
  const effect = opts.effect || 'poison';
  const splitCount = Math.max(2, Math.trunc(opts.splitCount || 4));
  const splitTime = Number(opts.splitTime) || 0.82;
  const spawnOffset = Number(opts.spawnOffset ?? 26);
  const centerIdx = (count - 1) * 0.5;

  for (let k = 0; k < count; k++) {
    const ang = opts.radial
      ? aimAngle + (k * TAU) / count
      : count === 1
      ? aimAngle
      : aimAngle + ((k - centerIdx) / Math.max(1, centerIdx)) * (spread * 0.5);
    projectiles.push(
      makeProj(owner, ox + Math.cos(ang) * spawnOffset, oy + Math.sin(ang) * spawnOffset, ang, speed, {
        shape: 'orb',
        effect,
        moveType: 'splitting',
        splitCount,
        splitTime,
        splitChildDamage: Number(opts.splitChildDamage) || 18,
        splitChildSpeed: Number(opts.splitChildSpeed) || 250,
        splitChildEffect: opts.splitChildEffect || effect,
        splitChildShape: opts.splitChildShape || 'orb',
        splitChildLife: Number(opts.splitChildLife) || 2.1,
        damage,
        life: splitTime + 0.35
      })
    );
  }
  return count;
}

export function emitSineWaveFan(projectiles, owner, ox, oy, aimAngle, opts = {}) {
  if (!Array.isArray(projectiles)) return 0;
  const count = Math.max(1, Math.trunc(opts.count || 3));
  const spread = Number(opts.spreadAngle ?? 0.72);
  const speed = Number(opts.speed) || 240;
  const damage = Number(opts.damage) || 26;
  const effect = opts.effect || 'poison';
  const sineAmp = Number(opts.sineAmp) || 44;
  const sineFreq = Number(opts.sineFreq) || 7.2;
  const life = Number(opts.life) || 3.1;
  const spawnOffset = Number(opts.spawnOffset ?? 24);
  const centerIdx = (count - 1) * 0.5;

  for (let k = 0; k < count; k++) {
    const ang = opts.radial
      ? aimAngle + (k * TAU) / count
      : count === 1
      ? aimAngle
      : aimAngle + ((k - centerIdx) / Math.max(1, centerIdx)) * (spread * 0.5);
    projectiles.push(
      makeProj(owner, ox + Math.cos(ang) * spawnOffset, oy + Math.sin(ang) * spawnOffset, ang, speed, {
        shape: 'wave',
        effect,
        moveType: 'sine',
        sineAmp,
        sineFreq,
        sinePhase: (k % 2 === 0 ? 0 : Math.PI) + (Number(opts.sinePhase) || 0),
        damage,
        life
      })
    );
  }
  return count;
}

// ============================================================================
// 11. Debug Gallery Contact Sheet Builder (?projgallery=1)
// ============================================================================

export function buildProjectileGalleryItems(arenaW = 1440, arenaH = 920) {
  const cx = Math.round(arenaW * 0.5);
  const items = [];
  const add = (x, y, label, sub, spec) => {
    const ang = Number.isFinite(spec.angle) ? spec.angle : 0;
    const spd = Number(spec.speed) || 240;
    const p = makeProj(null, x, y, ang, spd, spec);
    p._gallery = true;
    p._label = label;
    p._sub = sub;
    // Seed crisp visual pixel trail behind directional / homing showcase items
    const sh = resolveProjectileShape(p);
    const mv = resolveProjectileMoveType(p);
    const trailN = sh === 'homing' ? 6 : sh === 'shard' || mv === 'sine' || mv === 'boomerang' ? 4 : 0;
    if (trailN > 0) {
      p._tx = new Int16Array(MAX_TRAIL_CAP);
      p._ty = new Int16Array(MAX_TRAIL_CAP);
      for (let i = 0; i < trailN; i++) {
        const back = (trailN - i) * (sh === 'homing' ? 11 : 10);
        let ox = -Math.cos(ang) * back;
        let oy = -Math.sin(ang) * back;
        if (mv === 'sine') oy += Math.sin(i * 1.4) * 14;
        if (mv === 'boomerang') oy -= Math.sin((i / trailN) * Math.PI) * 12;
        p._tx[i] = Math.round(x + ox);
        p._ty[i] = Math.round(y + oy);
      }
      p._tHead = trailN % MAX_TRAIL_CAP;
      p._tCount = trailN;
    }
    items.push(p);
  };

  // ROW 1 (y = 205): COLOR = EFFECT (5 canonical colors, medium size = 30 dmg)
  const r1Y = 205;
  const r1Xs = [cx - 420, cx - 210, cx, cx + 210, cx + 420];
  add(r1Xs[0], r1Y, 'RED · DAMAGE', 'SHIELDABLE', { shape: 'orb', effect: 'damage', damage: 30 });
  add(r1Xs[1], r1Y, 'PURPLE · SLOW', '-35% SPD 2.5S', { shape: 'orb', effect: 'slow', damage: 30 });
  add(r1Xs[2], r1Y, 'GREEN · POISON', '4 DMG/0.5S DOT', { shape: 'orb', effect: 'poison', damage: 30 });
  add(r1Xs[3], r1Y, 'GOLD · UNPARRY', 'BREAKS SHIELD', { shape: 'orb', effect: 'unparryable', unblockable: true, damage: 30 });
  add(r1Xs[4], r1Y, 'BLUE · PARRYABLE', '6F REFLECT 3X', { shape: 'orb', effect: 'parryable', damage: 30 });

  // ROW 2 (y = 430): SIZE = DAMAGE (Small <=24, Medium 25-39, Large >=40 across shapes)
  const r2Y = 430;
  const r2Xs = [cx - 480, cx - 288, cx - 96, cx + 96, cx + 288, cx + 480];
  add(r2Xs[0], r2Y, 'SMALL (18)', 'ORB 3X', { shape: 'orb', effect: 'damage', damage: 18 });
  add(r2Xs[1], r2Y, 'MEDIUM (32)', 'ORB 4X', { shape: 'orb', effect: 'damage', damage: 32 });
  add(r2Xs[2], r2Y, 'LARGE (52)', 'DREAD-ORB 5X', { shape: 'orb', effect: 'damage', damage: 52 });
  add(r2Xs[3], r2Y, 'SMALL (22)', 'WAVE 3X', { shape: 'wave', effect: 'parryable', damage: 22 });
  add(r2Xs[4], r2Y, 'MEDIUM (34)', 'WAVE 4X', { shape: 'wave', effect: 'poison', damage: 34 });
  add(r2Xs[5], r2Y, 'LARGE (60)', 'UNPARRY WAVE 5X', { shape: 'wave', effect: 'unparryable', unblockable: true, damage: 60 });

  // ROW 3 (y = 665): SHAPE = BEHAVIOR FAMILY + ALL 5 MOVEMENTS
  const r3Y = 665;
  const r3Xs = [cx - 480, cx - 288, cx - 96, cx + 96, cx + 288, cx + 480];
  add(r3Xs[0], r3Y, 'ORB · STRAIGHT', 'WALL / BOLT', { shape: 'orb', effect: 'damage', moveType: 'straight', damage: 34 });
  add(r3Xs[1], r3Y, 'ORB · SPLITTING', 'BURSTS INTO 4', { shape: 'orb', effect: 'poison', moveType: 'splitting', splitCount: 4, damage: 34 });
  add(r3Xs[2], r3Y, 'SHARD · ACCEL', 'FAST AIMED', { shape: 'shard', effect: 'parryable', moveType: 'accelerating', accel: 280, damage: 24 });
  add(r3Xs[3], r3Y, 'WAVE · SINE', 'EXPAND / SINE', { shape: 'wave', effect: 'poison', moveType: 'sine', sineAmp: 44, sineFreq: 7.2, damage: 30 });
  add(r3Xs[4], r3Y, 'SPIRAL · BOOMERANG', 'ROTATING RETURN', { shape: 'spiral', effect: 'parryable', moveType: 'boomerang', boomerangTime: 0.85, damage: 28 });
  add(r3Xs[5], r3Y, 'HOMING · COMET', 'TAIL + SLOW', { shape: 'homing', effect: 'slow', moveType: 'homing', homingRate: 1.5, damage: 36 });

  return items;
}
