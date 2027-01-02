import { describe, it, expect, beforeAll } from 'vitest';
import {
  EFFECT_PALETTES,
  STATUS_EFFECT_CONFIG,
  resolveProjectileEffect,
  resolveProjectileSizeTier,
  isProjectileParryable,
  isProjectileUnblockable,
  applyPlayerStatusEffect,
  tickPlayerStatusEffects,
  getPlayerSlowMult,
  buildProjectileGalleryItems
} from '../public/projectiles.js';
import { loadGameRuntime, resetPlayState } from './helpers/gameHarness.js';

const DT = 1 / 60;

function spawnApproachingProjectile(state, player, spec) {
  const proj = {
    netId: `legend_${spec.effect}_${Math.random().toString(36).slice(2, 7)}`,
    kind: 'orb',
    shape: spec.shape || 'orb',
    effect: spec.effect,
    moveType: 'straight',
    parryable: spec.effect === 'parryable',
    unblockable: spec.effect === 'unparryable',
    friendly: false,
    x: player.x - (spec.startDist ?? 42),
    y: player.y,
    vx: spec.speed ?? 240,
    vy: 0,
    angle: 0,
    radius: spec.radius ?? 10,
    damage: spec.damage ?? 24,
    life: 3.0,
    maxLife: 3.0
  };
  state.projectiles.push(proj);
  return proj;
}

describe('Projectile Legend: Color -> Gameplay Effect', () => {
  let S;

  beforeAll(async () => {
    S = await loadGameRuntime();
  });

  it('maps the 5 canonical colors 1:1 to their effects, flags, and gallery entries', () => {
    expect(EFFECT_PALETTES.damage.colorName).toBe('red');
    expect(EFFECT_PALETTES.slow.colorName).toBe('purple');
    expect(EFFECT_PALETTES.poison.colorName).toBe('green');
    expect(EFFECT_PALETTES.unparryable.colorName).toBe('white/gold');
    expect(EFFECT_PALETTES.parryable.colorName).toBe('blue');

    const red = { effect: 'damage', damage: 24 };
    const purple = { effect: 'slow', damage: 24 };
    const green = { effect: 'poison', damage: 24 };
    const gold = { effect: 'unparryable', unblockable: true, damage: 45 };
    const blue = { effect: 'parryable', parryable: true, damage: 24 };

    expect(resolveProjectileEffect(red)).toBe('damage');
    expect(isProjectileParryable(red)).toBe(false);
    expect(isProjectileUnblockable(red)).toBe(false);

    expect(resolveProjectileEffect(purple)).toBe('slow');
    expect(isProjectileParryable(purple)).toBe(false);
    expect(isProjectileUnblockable(purple)).toBe(false);

    expect(resolveProjectileEffect(green)).toBe('poison');
    expect(isProjectileParryable(green)).toBe(false);
    expect(isProjectileUnblockable(green)).toBe(false);

    expect(resolveProjectileEffect(gold)).toBe('unparryable');
    expect(isProjectileParryable(gold)).toBe(false);
    expect(isProjectileUnblockable(gold)).toBe(true);

    expect(resolveProjectileEffect(blue)).toBe('parryable');
    expect(isProjectileParryable(blue)).toBe(true);
    expect(isProjectileUnblockable(blue)).toBe(false);

    // Status config constants match the legend exactly
    expect(STATUS_EFFECT_CONFIG.slow.speedMult).toBeCloseTo(0.65, 5);
    expect(STATUS_EFFECT_CONFIG.slow.reductionPct).toBe(35);
    expect(STATUS_EFFECT_CONFIG.slow.duration).toBe(2.5);

    expect(STATUS_EFFECT_CONFIG.poison.tickDamage).toBe(4);
    expect(STATUS_EFFECT_CONFIG.poison.tickInterval).toBe(0.5);
    expect(STATUS_EFFECT_CONFIG.poison.duration).toBe(3.0);
    expect(STATUS_EFFECT_CONFIG.poison.totalDamage).toBe(24);

    // Size tiers remain monotonic with damage
    expect(resolveProjectileSizeTier({ damage: 18 })).toBe('small');
    expect(resolveProjectileSizeTier({ damage: 30 })).toBe('medium');
    expect(resolveProjectileSizeTier({ damage: 50 })).toBe('large');

    // Gallery contact sheet contains all 5 legend color->effect rows
    const gallery = buildProjectileGalleryItems();
    const row1Effects = gallery.slice(0, 5).map((item) => resolveProjectileEffect(item));
    expect(row1Effects).toEqual(['damage', 'slow', 'poison', 'unparryable', 'parryable']);
  });

  it('RED (damage): deals direct HP damage without status effects, is shieldable, and is not parryable', () => {
    // 1. Unshielded hit -> direct HP damage only
    const { state, player } = resetPlayState(S, { hp: 100 });
    spawnApproachingProjectile(state, player, { effect: 'damage', damage: 28 });
    for (let i = 0; i < 15; i++) S.stepSimulation(DT);

    expect(player.hp).toBe(72);
    expect(getPlayerSlowMult(player)).toBe(1.0);
    expect(player.slowTimer).toBe(0);
    expect(player.poisonTimer).toBe(0);

    // 2. Active parry press on red shot -> does NOT reflect; shield absorbs it instead
    const s2 = resetPlayState(S, { hp: 100, shieldEndurance: 100 });
    const redProj = spawnApproachingProjectile(s2.state, s2.player, {
      effect: 'damage',
      damage: 28,
      startDist: 44
    });
    s2.input.shieldPressQueued = 0.12;
    s2.input.keys.KeyK = true;
    s2.input.shieldHeld = true;

    for (let i = 0; i < 10; i++) S.stepSimulation(DT);

    expect(redProj.friendly).toBe(false);
    expect(redProj.deflected).toBeFalsy();
    expect(s2.state.parriesLanded).toBe(0);
    expect(s2.player.hp).toBe(100);
    expect(s2.player.shieldEndurance).toBeLessThan(100);
  });

  it('PURPLE (slow): deals damage and slows movement by -35% (0.65x) for 2.5s; shield blocks it', () => {
    // 1. Unshielded hit applies -35% slow for 2.5s
    const { state, player, input } = resetPlayState(S, { hp: 100 });
    spawnApproachingProjectile(state, player, { effect: 'slow', damage: 20, startDist: 28 });

    // Step until impact
    let impactTicks = 0;
    while (player.hp === 100 && impactTicks < 20) {
      S.stepSimulation(DT);
      impactTicks++;
    }
    expect(player.hp).toBe(80);
    expect(player.slowTimer).toBeCloseTo(2.5, 1);
    expect(getPlayerSlowMult(player)).toBeCloseTo(0.65, 5);

    // Measure actual movement speed while slowed vs base sprintSpeed (338 px/s)
    player.vx = 0;
    player.vy = 0;
    input.keys.KeyD = true;
    for (let i = 0; i < 6; i++) S.stepSimulation(DT);
    expect(player.moveVelX).toBeCloseTo(S.PLAYER_BLADE.sprintSpeed * 0.65, 1);

    // Advance past remaining 2.5s duration -> slow expires cleanly back to 1.0x
    for (let i = 0; i < 160; i++) S.stepSimulation(DT);
    expect(player.slowTimer).toBe(0);
    expect(getPlayerSlowMult(player)).toBe(1.0);
    expect(player.moveVelX).toBeCloseTo(S.PLAYER_BLADE.sprintSpeed, 1);

    // 2. Shielded block prevents slow completely
    const s2 = resetPlayState(S, { hp: 100, shieldEndurance: 100 });
    s2.player.shieldActive = true;
    s2.player.shieldPowerWindow = 0;
    s2.input.keys.KeyK = true;
    s2.input.shieldHeld = true;
    spawnApproachingProjectile(s2.state, s2.player, { effect: 'slow', damage: 20, startDist: 40 });
    for (let i = 0; i < 10; i++) S.stepSimulation(DT);

    expect(s2.player.hp).toBe(100);
    expect(s2.player.slowTimer).toBe(0);
    expect(getPlayerSlowMult(s2.player)).toBe(1.0);

    // 3. Guard break (endurance < damage) lets full hit AND slow land
    const s3 = resetPlayState(S, { hp: 100, shieldEndurance: 10 });
    s3.player.shieldActive = true;
    s3.player.shieldPowerWindow = 0;
    s3.input.keys.KeyK = true;
    s3.input.shieldHeld = true;
    spawnApproachingProjectile(s3.state, s3.player, { effect: 'slow', damage: 24, startDist: 40 });
    for (let i = 0; i < 10; i++) S.stepSimulation(DT);

    expect(s3.player.shieldActive).toBe(false);
    expect(s3.player.hp).toBe(76);
    expect(s3.player.slowTimer).toBeGreaterThan(2.0);
    expect(getPlayerSlowMult(s3.player)).toBeCloseTo(0.65, 5);
  });

  it('GREEN (poison): deals damage + 4 HP every 0.5s for 3.0s (6 ticks = 24 DOT dmg); shield blocks it', () => {
    // 1. Pure status tick precision check (4 dmg every 0.5s for 3.0s = 6 ticks / 24 dmg)
    const dummy = { hp: 100, maxHp: 100, downed: false };
    expect(applyPlayerStatusEffect(dummy, 'poison')).toBe(true);
    expect(dummy.poisonTimer).toBe(3.0);

    const tickTimes = [];
    let totalDot = 0;
    for (let step = 1; step <= 240; step++) {
      const t = step * DT;
      const dmg = tickPlayerStatusEffects(
        dummy,
        DT,
        (pl, tickDmg) => {
          pl.hp -= tickDmg;
          tickTimes.push(Number(t.toFixed(2)));
        },
        true
      );
      totalDot += dmg;
    }

    expect(tickTimes).toHaveLength(6);
    expect(tickTimes).toEqual([0.5, 1.0, 1.5, 2.0, 2.5, 3.0]);
    expect(totalDot).toBe(24);
    expect(dummy.hp).toBe(76);
    expect(dummy.poisonTimer).toBe(0);

    // 2. End-to-end green projectile hit inside game.js simulation
    const { state, player } = resetPlayState(S, { hp: 100 });
    spawnApproachingProjectile(state, player, { effect: 'poison', damage: 16, startDist: 28 });

    let hitTick = 0;
    while (player.hp === 100 && hitTick < 20) {
      S.stepSimulation(DT);
      hitTick++;
    }
    expect(player.hp).toBe(84); // 100 - 16 direct hit
    expect(player.poisonTimer).toBeCloseTo(3.0, 1);

    // Step 3.5 seconds (210 frames) so all 6 poison ticks land and expire
    for (let i = 0; i < 210; i++) S.stepSimulation(DT);
    expect(player.poisonTimer).toBe(0);
    expect(player.hp).toBe(60); // 84 - 24 DOT damage

    // 3. Shield block prevents poison application
    const s2 = resetPlayState(S, { hp: 100, shieldEndurance: 100 });
    s2.player.shieldActive = true;
    s2.player.shieldPowerWindow = 0;
    s2.input.keys.KeyK = true;
    s2.input.shieldHeld = true;
    spawnApproachingProjectile(s2.state, s2.player, { effect: 'poison', damage: 16, startDist: 40 });
    for (let i = 0; i < 10; i++) S.stepSimulation(DT);

    expect(s2.player.hp).toBe(100);
    expect(s2.player.poisonTimer).toBe(0);

    // 4. Guard break lets full hit AND poison DOT land
    const s3 = resetPlayState(S, { hp: 100, shieldEndurance: 10 });
    s3.player.shieldActive = true;
    s3.player.shieldPowerWindow = 0;
    s3.input.keys.KeyK = true;
    s3.input.shieldHeld = true;
    spawnApproachingProjectile(s3.state, s3.player, { effect: 'poison', damage: 20, startDist: 40 });
    for (let i = 0; i < 10; i++) S.stepSimulation(DT);

    expect(s3.player.shieldActive).toBe(false);
    expect(s3.player.hp).toBe(80);
    expect(s3.player.poisonTimer).toBeGreaterThan(2.5);
  });

  it('GOLD (unparryable): cannot be parried, shatters a full shield, and lands full HP damage', () => {
    const { state, player, input } = resetPlayState(S, { hp: 100, shieldEndurance: 100 });
    const goldProj = spawnApproachingProjectile(state, player, {
      effect: 'unparryable',
      damage: 45,
      startDist: 28
    });

    // Raise shield WITH active parry window right as gold shot arrives
    input.shieldPressQueued = 0.12;
    input.keys.KeyK = true;
    input.shieldHeld = true;

    for (let i = 0; i < 12; i++) S.stepSimulation(DT);

    expect(goldProj.friendly).toBe(false);
    expect(goldProj.deflected).toBeFalsy();
    expect(state.parriesLanded).toBe(0);
    expect(player.empowered).toBe(false);
    expect(player.shieldActive).toBe(false);
    expect(player.shieldEndurance).toBe(0);
    expect(player.shieldLockoutTimer).toBeGreaterThan(0);
    expect(player.hp).toBe(55); // Full 45 damage lands despite 100 endurance shield!
  });

  it('BLUE (parryable): reflects during parry window with 0 player damage and 3x reflected damage', () => {
    const { state, player, input } = resetPlayState(S, { hp: 100, shieldEndurance: 100 });
    const blueProj = spawnApproachingProjectile(state, player, {
      effect: 'parryable',
      damage: 22,
      startDist: 40
    });

    // Press shield right before guard contact -> parry window open
    input.shieldPressQueued = 0.12;
    input.keys.KeyK = true;
    input.shieldHeld = true;

    for (let i = 0; i < 8; i++) S.stepSimulation(DT);

    expect(blueProj.friendly).toBe(true);
    expect(blueProj.deflected).toBe(true);
    expect(blueProj.damage).toBe(66); // 22 * 3
    expect(blueProj.vx).toBeLessThan(0); // reversed back toward source
    expect(state.parriesLanded).toBe(1);
    expect(player.empowered).toBe(true);
    expect(player.hp).toBe(100);
  });
});
