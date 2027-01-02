import { describe, it, expect, beforeAll } from 'vitest';
import {
  PICKUP_DEFS,
  POTION_DROP_CONFIG,
  spawnSustainPickup,
  canPlayerCollectPickup,
  collectSustainPickup
} from '../public/enemies.js';
import { createHeadlessEnemyEnv, loadGameRuntime, resetPlayState } from './helpers/gameHarness.js';

describe('Potion Heal Amounts & Collection Rules', () => {
  let S;

  beforeAll(async () => {
    S = await loadGameRuntime();
  });

  it('defines canonical small (+25 HP) and large (full HP) potions and legacy aliases', () => {
    expect(PICKUP_DEFS.small_potion.healAmount).toBe(25);
    expect(PICKUP_DEFS.small_potion.healFull).toBe(false);
    expect(PICKUP_DEFS.small_potion.defaultLife).toBe(Infinity);

    expect(PICKUP_DEFS.large_potion.healAmount).toBe(100);
    expect(PICKUP_DEFS.large_potion.healFull).toBe(true);
    expect(PICKUP_DEFS.large_potion.defaultLife).toBe(Infinity);

    // Legacy aliases resolve to canonical small/large defs
    expect(PICKUP_DEFS.hp_orb).toBe(PICKUP_DEFS.small_potion);
    expect(PICKUP_DEFS.hp_vial).toBe(PICKUP_DEFS.small_potion);
    expect(PICKUP_DEFS.hp_heart).toBe(PICKUP_DEFS.large_potion);
  });

  it('heals exact +25 HP from a small_potion when missing >= 25 HP', () => {
    const env = createHeadlessEnemyEnv({ hp: 40, maxHp: 100 });
    const pot = spawnSustainPickup(env.ctx, 'small_potion', 720, 520);

    expect(canPlayerCollectPickup(pot, env.player)).toBe(true);
    const ok = collectSustainPickup(env.ctx, pot, env.player);

    expect(ok).toBe(true);
    expect(pot.collected).toBe(true);
    expect(pot.healedAmount).toBe(25);
    expect(env.player.hp).toBe(65);
    expect(env.state.floatingTexts.some((ft) => ft.text === '+25')).toBe(true);
  });

  it('caps small_potion heal cleanly at maxHp without overhealing', () => {
    const env = createHeadlessEnemyEnv({ hp: 90, maxHp: 100 });
    const pot = spawnSustainPickup(env.ctx, 'small_potion', 720, 520);

    const ok = collectSustainPickup(env.ctx, pot, env.player);

    expect(ok).toBe(true);
    expect(pot.healedAmount).toBe(10);
    expect(env.player.hp).toBe(100);
    expect(env.state.floatingTexts.some((ft) => ft.text === '+10')).toBe(true);
  });

  it('heals to full maxHp from a large_potion (both 100 maxHp and expanded maxHp)', () => {
    const env100 = createHeadlessEnemyEnv({ hp: 15, maxHp: 100 });
    const pot100 = spawnSustainPickup(env100.ctx, 'large_potion', 720, 520);
    expect(collectSustainPickup(env100.ctx, pot100, env100.player)).toBe(true);
    expect(pot100.healedAmount).toBe(85);
    expect(env100.player.hp).toBe(100);

    const env140 = createHeadlessEnemyEnv({ hp: 20, maxHp: 140 });
    const pot140 = spawnSustainPickup(env140.ctx, 'large_potion', 720, 520);
    expect(collectSustainPickup(env140.ctx, pot140, env140.player)).toBe(true);
    expect(pot140.healedAmount).toBe(120);
    expect(env140.player.hp).toBe(140);
  });

  it('refuses to consume a potion when the player is already at full HP', () => {
    const env = createHeadlessEnemyEnv({ hp: 100, maxHp: 100 });
    const pot = spawnSustainPickup(env.ctx, 'small_potion', 720, 520);

    expect(canPlayerCollectPickup(pot, env.player)).toBe(false);
    expect(collectSustainPickup(env.ctx, pot, env.player)).toBe(false);
    expect(pot.collected).toBe(false);
    expect(env.player.hp).toBe(100);
  });

  it('blocks downed players from collecting and prevents double-collection', () => {
    const env = createHeadlessEnemyEnv({ hp: 50, maxHp: 100 });
    const pot = spawnSustainPickup(env.ctx, 'small_potion', 720, 520);

    env.player.downed = true;
    expect(canPlayerCollectPickup(pot, env.player)).toBe(false);
    expect(collectSustainPickup(env.ctx, pot, env.player)).toBe(false);
    expect(pot.collected).toBe(false);

    env.player.downed = false;
    expect(collectSustainPickup(env.ctx, pot, env.player)).toBe(true);
    expect(env.player.hp).toBe(75);

    // Second collection attempt on same potion must be rejected
    expect(collectSustainPickup(env.ctx, pot, env.player)).toBe(false);
    expect(env.player.hp).toBe(75);
  });

  it('collects floor potions on walk-over in live game.js simulation after grace expires', () => {
    const { state, player } = resetPlayState(S, { hp: 55, maxHp: 100 });
    const pot = S.spawnPickup('small_potion', player.x, player.y);
    expect(pot).toBeTruthy();

    // Zero bounce drift so potion settles directly on player coordinates
    pot.vx = 0;
    pot.vy = 0;
    pot.x = player.x;
    pot.y = player.y;

    // Step past 0.24s spawn grace (20 frames at 60Hz = 0.33s)
    for (let i = 0; i < 20; i++) {
      S.stepSimulation(1 / 60);
    }

    expect(pot.collected).toBe(true);
    expect(player.hp).toBe(80); // 55 + 25
    expect(state.pickups).toHaveLength(0);
  });

  it('caps floor potions at maxFloorPotions and evicts small potions before large potions', () => {
    const env = createHeadlessEnemyEnv({ hp: 50, maxHp: 100 });
    const cap = POTION_DROP_CONFIG.maxFloorPotions;
    expect(cap).toBe(30);

    spawnSustainPickup(env.ctx, 'large_potion', 400, 400);
    for (let i = 0; i < cap - 1; i++) {
      spawnSustainPickup(env.ctx, 'small_potion', 500 + (i % 6) * 20, 400);
    }
    expect(env.state.pickups).toHaveLength(cap);

    // Spawning another large potion at cap must evict a small potion and keep both large potions
    spawnSustainPickup(env.ctx, 'large_potion', 600, 400);
    expect(env.state.pickups).toHaveLength(cap);
    const largeCount = env.state.pickups.filter((p) => p.itemId === 'large_potion').length;
    expect(largeCount).toBe(2);
  });
});
