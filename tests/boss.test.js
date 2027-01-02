import { describe, it, expect, beforeAll } from 'vitest';
import {
  BOSS_IDS,
  WARDEN_IDS,
  ARCHETYPE_DEFS,
  BOSS_PER_HIT_CAP_FRAC,
  BOSS_INVULN_DURATION,
  WARDEN_INVULN_DURATION,
  BOSS_PARTY_HP_STEP,
  computeBossPartyHpScale,
  getBossPhaseThresholds,
  computeBossThresholdHps,
  getBossPerHitCap,
  isBossInvulnerable,
  getCurrentBossPhaseFloorHp,
  spawnEnemy,
  evaluateEnemyDamageModifiers,
  checkAndTriggerBossPhaseTransition,
  updateEnemiesSystem
} from '../public/enemies.js';
import { computeWaveHpMult, MULTI_BOSS_HP_DAMPENER } from '../public/waves.js';
import { createHeadlessEnemyEnv, loadGameRuntime, resetPlayState } from './helpers/gameHarness.js';

const DT = 1 / 60;

describe('Boss Damage Cap, Phase Gating & Player-Count HP Scaling', () => {
  let S;

  beforeAll(async () => {
    S = await loadGameRuntime();
  });

  describe('Per-hit boss damage cap (8% max HP per hit)', () => {
    it('exports canonical 8% per-hit cap fraction and computes exact cap for all 5 major bosses', () => {
      expect(BOSS_PER_HIT_CAP_FRAC).toBe(0.08);
      const env = createHeadlessEnemyEnv({ waveNumber: 10, partySize: 1 });

      for (const bossId of BOSS_IDS) {
        const boss = spawnEnemy(
          env.ctx,
          bossId,
          { x: 720, y: 260 },
          { instantSpawn: true, ignoreWaveScale: true, partySize: 1 }
        );
        const expectedCap = Math.max(1, Math.round(boss.maxHp * 0.08));
        expect(getBossPerHitCap(boss)).toBe(expectedCap);

        const mod = evaluateEnemyDamageModifiers(env.ctx, boss, 9999, 0, { dryRun: true });
        expect(mod.capped).toBe(true);
        expect(mod.finalDamage).toBe(expectedCap);
      }
    });

    it('still enforces the 8% cap even when stagger (1.4x) and punish (1.25x) multipliers stack', () => {
      const env = createHeadlessEnemyEnv({ waveNumber: 10, partySize: 1 });
      const boss = spawnEnemy(
        env.ctx,
        'boss_warden',
        { x: 720, y: 260 },
        { instantSpawn: true, ignoreWaveScale: true, partySize: 1 }
      );
      boss.aiState = 'stagger';
      boss.punishTimer = 1.0;

      const cap = getBossPerHitCap(boss);
      const mod = evaluateEnemyDamageModifiers(env.ctx, boss, 500, 0, { dryRun: true });
      expect(mod.staggered).toBe(true);
      expect(mod.capped).toBe(true);
      expect(mod.finalDamage).toBe(cap);
    });

    it('clamps actual HP loss via game.js damageEnemy to 8% max HP per hit', () => {
      resetPlayState(S, { waveIndex: 9 });
      const boss = S.spawnEnemy(
        'boss_archon',
        { x: 720, y: 260 },
        { instantSpawn: true, ignoreWaveScale: true, partySize: 1 }
      );
      const startHp = boss.hp;
      const cap = getBossPerHitCap(boss);

      S.damageEnemy(boss, 10000, 100, 0, { attacker: S.player });

      expect(startHp - boss.hp).toBe(cap);
    });

    it('does NOT impose the 8% major-boss cap on regular enemies or wardens', () => {
      const env = createHeadlessEnemyEnv({ waveNumber: 5, partySize: 1 });
      const ghoul = spawnEnemy(env.ctx, 'ghoul', { x: 720, y: 260 }, { instantSpawn: true, ignoreWaveScale: true });
      const warden = spawnEnemy(
        env.ctx,
        'midboss_prior',
        { x: 820, y: 260 },
        { instantSpawn: true, ignoreWaveScale: true }
      );

      expect(getBossPerHitCap(ghoul)).toBe(Infinity);
      expect(getBossPerHitCap(warden)).toBe(Infinity);

      // 100 damage is ~18.5% of warden maxHp (540), well above 8%, and below the 50% phase floor
      const modWarden = evaluateEnemyDamageModifiers(env.ctx, warden, 100, 0, { dryRun: true });
      expect(modWarden.capped).toBe(false);
      expect(modWarden.finalDamage).toBe(100);
    });
  });

  describe('Phase gating (excess damage discarded; invulnerable transitions take 0)', () => {
    it('defines expected phase thresholds for all major bosses and wardens', () => {
      for (const id of ['boss_warden', 'boss_archon', 'boss_twinblade', 'boss_reaper']) {
        expect(getBossPhaseThresholds(id)).toEqual([0.66, 0.33]);
      }
      expect(getBossPhaseThresholds('boss_sovereign')).toEqual([0.75, 0.5, 0.25]);
      for (const id of ['midboss_gatekeeper', 'midboss_prior', 'midboss_inquisitor', 'midboss_crimson_hand']) {
        expect(getBossPhaseThresholds(id)).toEqual([0.5]);
      }
    });

    it('discards damage past a phase threshold and enters invulnerable phase transition', () => {
      resetPlayState(S, { waveIndex: 9 });
      const boss = S.spawnEnemy(
        'boss_warden',
        { x: 720, y: 260 },
        { instantSpawn: true, ignoreWaveScale: true, partySize: 1 }
      );
      const [th1, th2] = computeBossThresholdHps(boss.maxHp, 'boss_warden');
      expect(getCurrentBossPhaseFloorHp(boss)).toBe(th1);

      // Position boss just 10 HP above threshold 1 and hit for 150 (< 8% cap of 188)
      boss.hp = th1 + 10;
      S.damageEnemy(boss, 150, 100, 0, { attacker: S.player });

      // Excess 140 damage is discarded: HP stops at exact threshold 1
      expect(boss.hp).toBe(th1);
      expect(boss.pendingPhase).toBe(2);
      expect(isBossInvulnerable(boss)).toBe(true);
      expect(boss.invulnTimer).toBeCloseTo(BOSS_INVULN_DURATION, 5);
      expect(th1).toBeGreaterThan(th2);

      // Live game.js damageEnemy during invulnerable transition returns false and deals 0
      const hitDuringInvuln = S.damageEnemy(boss, 500, 100, 0, { attacker: S.player });
      expect(hitDuringInvuln).toBe(false);
      expect(boss.hp).toBe(th1);
    });

    it('deals strictly 0 damage during invulnerable phase transitions until transition ends', () => {
      const env = createHeadlessEnemyEnv({ waveNumber: 10, partySize: 1 });
      const boss = spawnEnemy(
        env.ctx,
        'boss_warden',
        { x: 720, y: 260 },
        { instantSpawn: true, ignoreWaveScale: true, partySize: 1 }
      );
      const [th1, th2] = boss.phaseThresholdHps;

      // Cross into Phase 2 transition
      boss.hp = th1 + 5;
      const hitMod = evaluateEnemyDamageModifiers(env.ctx, boss, 120, 0, {});
      expect(hitMod.phaseClamped).toBe(true);
      expect(hitMod.finalDamage).toBe(5);

      boss.hp -= hitMod.finalDamage;
      const triggered = checkAndTriggerBossPhaseTransition(env.ctx, boss);
      expect(triggered).toBe(true);
      expect(boss.hp).toBe(th1);
      expect(isBossInvulnerable(boss)).toBe(true);

      // During transition: repeated hits deal 0 damage and flag immune
      for (let i = 0; i < 5; i++) {
        const invMod = evaluateEnemyDamageModifiers(env.ctx, boss, 250, 0, {});
        expect(invMod.finalDamage).toBe(0);
        expect(invMod.immune).toBe(true);
        expect(invMod.deflected).toBe(true);
        expect(boss.hp).toBe(th1);
      }

      // Advance halfway through invulnerability (1.0s < 2.2s): STILL invulnerable
      for (let f = 0; f < 60; f++) {
        env.state.time += DT;
        updateEnemiesSystem(env.ctx, DT);
      }
      expect(isBossInvulnerable(boss)).toBe(true);
      expect(evaluateEnemyDamageModifiers(env.ctx, boss, 250, 0, {}).finalDamage).toBe(0);
      expect(boss.hp).toBe(th1);

      // Advance past remaining invulnerability (> 2.2s total): transitions to Phase 2
      for (let f = 0; f < 90; f++) {
        env.state.time += DT;
        updateEnemiesSystem(env.ctx, DT);
      }
      expect(isBossInvulnerable(boss)).toBe(false);
      expect(boss.phase).toBe(2);
      expect(getCurrentBossPhaseFloorHp(boss)).toBe(th2);

      // Damage now applies again in Phase 2
      const p2Mod = evaluateEnemyDamageModifiers(env.ctx, boss, 50, 0, {});
      expect(p2Mod.immune).toBe(false);
      expect(p2Mod.finalDamage).toBe(50);
    });

    it('gates boss_sovereign across all 3 thresholds (75% -> 50% -> 25%) without phase skipping', () => {
      const env = createHeadlessEnemyEnv({ waveNumber: 50, partySize: 1 });
      const sov = spawnEnemy(
        env.ctx,
        'boss_sovereign',
        { x: 720, y: 260 },
        { instantSpawn: true, ignoreWaveScale: true, partySize: 1 }
      );
      expect(sov.phaseThresholdHps).toHaveLength(3);

      for (let idx = 0; idx < 3; idx++) {
        const expectedFloor = sov.phaseThresholdHps[idx];
        expect(sov.phase).toBe(idx + 1);
        expect(getCurrentBossPhaseFloorHp(sov)).toBe(expectedFloor);

        // Attempt to burst past threshold
        sov.hp = expectedFloor + 12;
        const mod = evaluateEnemyDamageModifiers(env.ctx, sov, 500, 0, {});
        expect(mod.finalDamage).toBe(12);
        sov.hp -= mod.finalDamage;
        expect(checkAndTriggerBossPhaseTransition(env.ctx, sov)).toBe(true);
        expect(sov.hp).toBe(expectedFloor);
        expect(isBossInvulnerable(sov)).toBe(true);

        // Complete invulnerable transition
        for (let f = 0; f < Math.ceil((BOSS_INVULN_DURATION + 0.2) * 60); f++) {
          env.state.time += DT;
          updateEnemiesSystem(env.ctx, DT);
        }
        expect(isBossInvulnerable(sov)).toBe(false);
        expect(sov.phase).toBe(idx + 2);
      }

      // Final phase (4) has floor 0 so boss can now be killed
      expect(getCurrentBossPhaseFloorHp(sov)).toBe(0);
    });

    it('gates Wardens at 50% HP with WARDEN_INVULN_DURATION invulnerability', () => {
      const env = createHeadlessEnemyEnv({ waveNumber: 5, partySize: 1 });
      const warden = spawnEnemy(
        env.ctx,
        'midboss_gatekeeper',
        { x: 720, y: 260 },
        { instantSpawn: true, ignoreWaveScale: true, partySize: 1 }
      );
      const [th1] = warden.phaseThresholdHps;
      warden.hp = th1 + 15;

      const mod = evaluateEnemyDamageModifiers(env.ctx, warden, 100, 0, { pierceShield: true });
      expect(mod.phaseClamped).toBe(true);
      expect(mod.finalDamage).toBe(15);

      warden.hp -= mod.finalDamage;
      expect(checkAndTriggerBossPhaseTransition(env.ctx, warden)).toBe(true);
      expect(warden.hp).toBe(th1);
      expect(isBossInvulnerable(warden)).toBe(true);
      expect(warden.invulnTimer).toBeCloseTo(WARDEN_INVULN_DURATION, 5);
      expect(evaluateEnemyDamageModifiers(env.ctx, warden, 100, 0, { pierceShield: true }).finalDamage).toBe(0);
    });
  });

  describe('Boss HP scaling with player count (1..4 players)', () => {
    it('computes exact +65% per extra player scale and clamps outside [1, 4]', () => {
      expect(BOSS_PARTY_HP_STEP).toBe(0.65);
      expect(computeBossPartyHpScale(1)).toBeCloseTo(1.0, 5);
      expect(computeBossPartyHpScale(2)).toBeCloseTo(1.65, 5);
      expect(computeBossPartyHpScale(3)).toBeCloseTo(2.3, 5);
      expect(computeBossPartyHpScale(4)).toBeCloseTo(2.95, 5);
      expect(computeBossPartyHpScale(0)).toBeCloseTo(1.0, 5);
      expect(computeBossPartyHpScale(9)).toBeCloseTo(2.95, 5);
    });

    it('scales spawned boss maxHp, thresholds, and 8% cap monotonically across 1..4 players', () => {
      for (const bossId of BOSS_IDS) {
        const baseHp = ARCHETYPE_DEFS[bossId].baseHp;
        const hps = [];

        for (const partySize of [1, 2, 3, 4]) {
          const env = createHeadlessEnemyEnv({ waveNumber: 10, partySize });
          const boss = spawnEnemy(
            env.ctx,
            bossId,
            { x: 720, y: 260 },
            { instantSpawn: true, ignoreWaveScale: true, partySize }
          );
          const expectedHp = Math.round(baseHp * computeBossPartyHpScale(partySize));
          expect(boss.maxHp).toBe(expectedHp);
          expect(boss.hp).toBe(expectedHp);
          expect(getBossPerHitCap(boss)).toBe(Math.max(1, Math.round(expectedHp * 0.08)));
          hps.push(boss.maxHp);
        }

        expect(hps[1]).toBeGreaterThan(hps[0]);
        expect(hps[2]).toBeGreaterThan(hps[1]);
        expect(hps[3]).toBeGreaterThan(hps[2]);
        expect(hps[3] / hps[0]).toBeCloseTo(2.95, 2);
      }
    });

    it('scales computeWaveHpMult by party size and applies 0.72x multi-boss dampener', () => {
      const m1 = computeWaveHpMult(10, 'boss_warden', 1);
      const m2 = computeWaveHpMult(10, 'boss_warden', 2);
      const m3 = computeWaveHpMult(10, 'boss_warden', 3);
      const m4 = computeWaveHpMult(10, 'boss_warden', 4);

      expect(m2 / m1).toBeCloseTo(1.65, 2);
      expect(m3 / m1).toBeCloseTo(2.3, 2);
      expect(m4 / m1).toBeCloseTo(2.95, 2);

      const singleBoss90 = computeWaveHpMult(90, 'boss_sovereign', 2, { multiBossCount: 1 });
      const twinBoss90 = computeWaveHpMult(90, 'boss_sovereign', 2, { multiBossCount: 2 });
      expect(twinBoss90 / singleBoss90).toBeCloseTo(MULTI_BOSS_HP_DAMPENER, 2);

      // Wardens also scale with +65% per extra player
      const w1 = computeWaveHpMult(5, WARDEN_IDS[0], 1);
      const w4 = computeWaveHpMult(5, WARDEN_IDS[0], 4);
      expect(w4 / w1).toBeCloseTo(2.95, 2);
    });
  });
});
