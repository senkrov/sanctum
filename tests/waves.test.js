import { describe, it, expect } from 'vitest';
import {
  ARENA_LAYOUTS,
  ARCHETYPE_UNLOCK_WAVES,
  ELITE_UNLOCK_WAVE,
  MULTI_BOSS_HP_DAMPENER,
  VALID_GATES,
  isArchetypeUnlockedAtWave,
  createWaveSeededRng,
  buildWaveDefinition,
  buildWaveForIndex,
  countWaveDefinitionHostiles,
  summarizeWaveRoleMix
} from '../public/waves.js';
import { seedEnemyRng, spawnEnemy, BOSS_IDS, WARDEN_IDS } from '../public/enemies.js';
import { createHeadlessEnemyEnv } from './helpers/gameHarness.js';

describe('Wave Composition & Seed Determinism', () => {
  describe('Seeded wave PRNG & Blood Moon determinism', () => {
    it('produces bit-identical PRNG sequences for the same (wave, partySize) seed', () => {
      const rngA = createWaveSeededRng(53, 2);
      const rngB = createWaveSeededRng(53, 2);
      const rngOtherWave = createWaveSeededRng(54, 2);
      const rngOtherParty = createWaveSeededRng(53, 3);

      const seqA = Array.from({ length: 16 }, () => rngA());
      const seqB = Array.from({ length: 16 }, () => rngB());
      const seqOtherWave = Array.from({ length: 16 }, () => rngOtherWave());
      const seqOtherParty = Array.from({ length: 16 }, () => rngOtherParty());

      expect(seqA).toEqual(seqB);
      expect(seqA).not.toEqual(seqOtherWave);
      expect(seqA).not.toEqual(seqOtherParty);
      for (const v of seqA) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
      }
    });

    it('generates identical endless Blood Moon wave compositions across repeated calls', () => {
      for (const waveNum of [51, 52, 55, 60, 75, 90]) {
        for (const partySize of [1, 3]) {
          const def1 = buildWaveDefinition(waveNum, partySize);
          // Interleave another wave build to verify zero shared mutable PRNG state
          buildWaveDefinition(waveNum + 7, 4);
          const def2 = buildWaveDefinition(waveNum, partySize);

          expect(def1).toEqual(def2);
          expect(def1.totalHostiles).toBe(countWaveDefinitionHostiles(def1));
          expect(def1.totalHostiles).toBeGreaterThan(0);
          for (const g of def1.groups) {
            expect(VALID_GATES).toContain(g.gate);
          }
        }
      }
    });

    it('spawns identical enemy rolls under the same seedEnemyRng seed', () => {
      const spawnWaveUnits = (seed, waveNum) => {
        const env = createHeadlessEnemyEnv({ waveNumber: waveNum, partySize: 1 });
        seedEnemyRng(env.ctx, seed);
        const def = buildWaveDefinition(waveNum, 1);
        const spawned = [];
        for (const g of def.groups) {
          for (const sp of g.spawns) {
            for (let i = 0; i < sp.count; i++) {
              const e = spawnEnemy(
                env.ctx,
                sp.type,
                { x: 400 + i * 35, y: 260 },
                {
                  elite: sp.elite,
                  hpMult: sp.hpMult,
                  partySize: sp.partySize,
                  ignoreWaveScale: true,
                  partyHpApplied: true
                }
              );
              spawned.push({
                type: e.type,
                hp: e.hp,
                speed: e.speed,
                isElite: e.isElite,
                strafeSeed: e.strafeSeed,
                attackCooldown: e.attackCooldown,
                patternSeed: e._patternSeed
              });
            }
          }
        }
        seedEnemyRng(env.ctx, null);
        return spawned;
      };

      const runA = spawnWaveUnits(20270101, 52);
      const runB = spawnWaveUnits(20270101, 52);
      const runDifferentSeed = spawnWaveUnits(99999999, 52);

      expect(runA).toEqual(runB);
      expect(runA.length).toBeGreaterThan(0);
      expect(runA).not.toEqual(runDifferentSeed);
    });
  });

  describe('Canonical wave compositions across progression milestones', () => {
    it('composes Wave 1 with only unlocked ghoul thralls in The Outer Sanctum', () => {
      const w1 = buildWaveDefinition(1, 1);
      expect(w1.waveNumber).toBe(1);
      expect(w1.waveIndex).toBe(0);
      expect(w1.milestone).toBe('standard');
      expect(w1.arenaId).toBe(ARENA_LAYOUTS[0].id);
      expect(w1.totalHostiles).toBe(6);

      const mix = summarizeWaveRoleMix(1, 1);
      expect(mix.archetypes).toEqual({ ghoul: 6 });
      expect(mix.roles.rusher).toBe(6);
      expect(mix.bosses).toBe(0);
      expect(mix.wardens).toBe(0);

      // buildWaveForIndex(0) matches buildWaveDefinition(1)
      expect(buildWaveForIndex(0, 1)).toEqual(w1);
    });

    it('composes Wave 5 (Warden), Wave 10 (Major Boss), Wave 25 (Sentinel Duo), and Wave 50 (Sovereign)', () => {
      const w5 = summarizeWaveRoleMix(5, 1);
      expect(w5.milestone).toBe('warden');
      expect(w5.wardens).toBe(1);
      expect(w5.archetypes.midboss_gatekeeper).toBe(1);

      const w10 = summarizeWaveRoleMix(10, 1);
      expect(w10.milestone).toBe('boss');
      expect(w10.bosses).toBe(1);
      expect(w10.archetypes.boss_warden).toBe(1);

      // Wave 25 Sentinel Duo counts as 2 wardens in totalHostiles / summary
      const w25Def = buildWaveDefinition(25, 1);
      const w25Mix = summarizeWaveRoleMix(25, 1);
      expect(w25Def.isWardenWave).toBe(true);
      expect(w25Mix.wardens).toBe(2);
      expect(w25Def.totalHostiles).toBe(5); // 2 sentinels + 2 wraiths + 1 acolyte

      const w50 = summarizeWaveRoleMix(50, 1);
      expect(w50.milestone).toBe('boss');
      expect(w50.bosses).toBe(1);
      expect(w50.archetypes.boss_sovereign).toBe(1);
    });

    it('respects staggered unlock schedule and ELITE_UNLOCK_WAVE across Waves 1..50', () => {
      for (let wave = 1; wave <= 50; wave++) {
        const def = buildWaveDefinition(wave, 1);
        for (const g of def.groups) {
          for (const sp of g.spawns) {
            expect(
              isArchetypeUnlockedAtWave(sp.type, wave),
              `${sp.type} unlocked at wave ${ARCHETYPE_UNLOCK_WAVES[sp.type]}, appeared in wave ${wave}`
            ).toBe(true);
            if (wave < ELITE_UNLOCK_WAVE) {
              expect(sp.elite, `no elite should appear before wave ${ELITE_UNLOCK_WAVE}`).toBe(false);
            }
          }
        }
      }

      // Wave 24 introduces Blood-Crowned Elites
      const w24 = buildWaveDefinition(ELITE_UNLOCK_WAVE, 1);
      const hasElite = w24.groups.some((g) => g.spawns.some((sp) => sp.elite));
      expect(hasElite).toBe(true);
    });

    it('composes Blood Moon multi-boss milestones (Wave 75 Dual Wardens & Wave 90 Twin Major Bosses)', () => {
      const w75 = buildWaveDefinition(75, 1);
      expect(w75.isWardenWave).toBe(true);
      const w75Wardens = w75.groups.flatMap((g) => g.spawns).filter((sp) => WARDEN_IDS.includes(sp.type));
      expect(w75Wardens).toHaveLength(2);
      expect(w75Wardens[0].type).not.toBe(w75Wardens[1].type);

      const w90 = buildWaveDefinition(90, 1);
      expect(w90.isBossWave).toBe(true);
      const w90Bosses = w90.groups.flatMap((g) => g.spawns).filter((sp) => BOSS_IDS.includes(sp.type));
      expect(w90Bosses).toHaveLength(2);
      expect(w90Bosses[0].type).not.toBe(w90Bosses[1].type);
      // Verify 0.72x dampener was applied relative to single-boss multiplier
      expect(MULTI_BOSS_HP_DAMPENER).toBe(0.72);
      expect(w90Bosses[0].hpMult).toBeLessThan(1.5);
    });

    it('scales regular enemy counts and maxConcurrent across party sizes 1..4 while keeping boss count fixed', () => {
      const soloW10 = buildWaveDefinition(10, 1);
      const quadW10 = buildWaveDefinition(10, 4);

      expect(soloW10.maxConcurrent).toBe(12);
      expect(quadW10.maxConcurrent).toBe(21); // 12 + (4 - 1) * 3
      expect(quadW10.totalHostiles).toBeGreaterThan(soloW10.totalHostiles);

      const soloBossCount = soloW10.groups
        .flatMap((g) => g.spawns)
        .filter((sp) => sp.isMajorBoss)
        .reduce((sum, sp) => sum + sp.count, 0);
      const quadBossCount = quadW10.groups
        .flatMap((g) => g.spawns)
        .filter((sp) => sp.isMajorBoss)
        .reduce((sum, sp) => sum + sp.count, 0);
      expect(soloBossCount).toBe(1);
      expect(quadBossCount).toBe(1);
    });
  });
});
