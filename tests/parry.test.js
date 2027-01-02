import { describe, it, expect, beforeAll } from 'vitest';
import { loadGameRuntime, resetPlayState, createHeadlessEnemyEnv } from './helpers/gameHarness.js';
import { applyDamageToPlayer, spawnEnemy } from '../public/enemies.js';

const DT = 1 / 60;

/**
 * Helper: fires a straight blue parryable projectile toward the player at 240 px/s
 * (4.0 px/frame) positioned so that it crosses the guard-bubble contact threshold
 * (`bubbleRadius + pRad * 0.72`) on exact frame `CONTACT_FRAME`.
 *
 * Pressing K on frame `CONTACT_FRAME + offset`:
 *   - offset in [-6..0] -> within active parry window -> reflects with 0 damage
 *   - offset === -7     -> window expired 1 frame early -> does not reflect
 *   - offset === +1     -> projectile already inside guard radius -> does not reflect
 */
function runSoloProjectileParryTrial(S, offset, opts = {}) {
  const { state, player, input } = resetPlayState(S, {
    playerX: 720,
    playerY: 460,
    hp: 100,
    maxHp: 100,
    shieldEndurance: opts.shieldEndurance ?? 100
  });

  const pRad = opts.radius ?? 9;
  const speed = opts.speed ?? 240; // 4.0 px per 60Hz frame
  const stepPx = speed * DT;
  const damage = opts.damage ?? 24;
  const effect = opts.effect ?? 'parryable';
  const unblockable = effect === 'unparryable' || Boolean(opts.unblockable);
  const parryable = effect === 'parryable' && !unblockable;

  // At 100 endurance, getShieldBubbleRadius === Math.round(lerp(13, 29, pct))
  const endPct = (player.shieldEndurance || 100) / (player.maxShieldEndurance || 100);
  const bubbleR = Math.round(13 + (29 - 13) * endPct);
  const bubbleContactDist = bubbleR + pRad * 0.72;
  const bodyContactDist = player.bulletRadius + pRad * 0.82;
  const refDist = opts.alignToBody ? bodyContactDist : bubbleContactDist;

  const contactFrame = 20;
  // Place projectile halfway through the step that enters `refDist` on exact frame `contactFrame`.
  const startX = player.x - (refDist + (contactFrame - 0.5) * stepPx);

  const proj = {
    netId: `trial_${effect}_${offset}`,
    kind: 'orb',
    shape: 'shard',
    effect,
    moveType: 'straight',
    parryable,
    unblockable,
    friendly: false,
    x: startX,
    y: player.y,
    vx: speed,
    vy: 0,
    angle: 0,
    radius: pRad,
    damage,
    life: 3.0,
    maxLife: 3.0
  };
  state.projectiles.push(proj);

  const pressFrame = contactFrame + offset;
  const holdFrames = opts.holdFrames ?? 20;
  let reflected = false;
  let tookDamage = false;
  let dualOutcomeDetected = false;

  for (let frame = 1; frame <= contactFrame + 28; frame++) {
    if (frame === pressFrame) {
      input.shieldPressQueued = 0.12;
      input.keys.KeyK = true;
      input.shieldHeld = true;
    } else if (frame === pressFrame + holdFrames) {
      input.keys.KeyK = false;
      input.shieldHeld = false;
    }

    S.stepSimulation(DT);

    if (proj.friendly && proj.deflected) reflected = true;
    if (player.hp < 100) tookDamage = true;
    if (reflected && tookDamage) dualOutcomeDetected = true;
  }

  return {
    offset,
    reflected,
    tookDamage,
    dualOutcomeDetected,
    hpAfter: player.hp,
    enduranceAfter: player.shieldEndurance,
    shieldActive: player.shieldActive,
    empowered: player.empowered,
    parriesLanded: state.parriesLanded,
    projDamage: proj.damage,
    projDead: Boolean(proj.dead)
  };
}

describe('Parry Window, Guard Break & Single-Outcome Invariants', () => {
  let S;

  beforeAll(async () => {
    S = await loadGameRuntime();
  });

  describe('Exact 6-frame parry window (-6..0 parry; -7 and +1 do not)', () => {
    it.each([-6, -5, -4, -3, -2, -1, 0])(
      'reflects blue projectile when shield is pressed at frame offset %i',
      (offset) => {
        const res = runSoloProjectileParryTrial(S, offset);
        expect(res.reflected).toBe(true);
        expect(res.tookDamage).toBe(false);
        expect(res.dualOutcomeDetected).toBe(false);
        expect(res.hpAfter).toBe(100);
        expect(res.empowered).toBe(true);
        expect(res.parriesLanded).toBe(1);
        expect(res.projDamage).toBe(72); // 3x reflected damage (24 * 3)
      }
    );

    it('does NOT parry when pressed 1 frame too early (offset -7)', () => {
      const res = runSoloProjectileParryTrial(S, -7);
      expect(res.reflected).toBe(false);
      expect(res.parriesLanded).toBe(0);
      expect(res.empowered).toBe(false);
      expect(res.dualOutcomeDetected).toBe(false);
    });

    it('does NOT parry when pressed 2 frames too early (offset -8)', () => {
      const res = runSoloProjectileParryTrial(S, -8);
      expect(res.reflected).toBe(false);
      expect(res.parriesLanded).toBe(0);
      expect(res.empowered).toBe(false);
    });

    it('does NOT parry when pressed 1 frame too late after guard-radius entry (offset +1)', () => {
      const res = runSoloProjectileParryTrial(S, 1);
      expect(res.reflected).toBe(false);
      expect(res.parriesLanded).toBe(0);
      expect(res.empowered).toBe(false);
      expect(res.dualOutcomeDetected).toBe(false);
    });

    it('does NOT parry when pressed 1 frame after body contact (offset +1, unshielded hit lands first)', () => {
      const res = runSoloProjectileParryTrial(S, 1, { alignToBody: true });
      expect(res.reflected).toBe(false);
      expect(res.tookDamage).toBe(true);
      expect(res.hpAfter).toBe(76);
      expect(res.parriesLanded).toBe(0);
      expect(res.dualOutcomeDetected).toBe(false);
    });

    it('enforces the exact same -6..0 parry window (and rejects -7 / +1) on melee attacks', () => {
      const runMeleeOffset = (offset) => {
        const { state, player, input } = resetPlayState(S);
        const attacker = S.spawnEnemy('knight', { x: 770, y: 460 }, { instantSpawn: true });
        const hitFrame = 15;
        const pressFrame = hitFrame + offset;

        for (let frame = 1; frame <= hitFrame + 3; frame++) {
          if (frame === pressFrame) {
            input.shieldPressQueued = 0.12;
            input.keys.KeyK = true;
            input.shieldHeld = true;
          }
          S.stepSimulation(DT);
          if (frame === hitFrame) {
            S.damagePlayer(player, 30, attacker.x, attacker.y, {
              canParry: true,
              canShield: true,
              attacker
            });
          }
        }
        return {
          parried: state.parriesLanded === 1,
          hp: player.hp,
          empowered: player.empowered,
          attackerStaggered: attacker.aiState === 'stagger'
        };
      };

      for (const offset of [-6, -5, -4, -3, -2, -1, 0]) {
        const res = runMeleeOffset(offset);
        expect(res.parried, `offset ${offset} should parry melee`).toBe(true);
        expect(res.hp).toBe(100);
        expect(res.empowered).toBe(true);
        expect(res.attackerStaggered).toBe(true);
      }

      const tooEarly = runMeleeOffset(-7);
      expect(tooEarly.parried).toBe(false);
      expect(tooEarly.empowered).toBe(false);
      expect(tooEarly.attackerStaggered).toBe(false);

      const tooLate = runMeleeOffset(1);
      expect(tooLate.parried).toBe(false);
      expect(tooLate.hp).toBe(70);
      expect(tooLate.empowered).toBe(false);
    });

    it('enforces exact 0..6 framesBeforeContact window (and rejects 7 and -1) for co-op guest parry_obs', () => {
      const runGuestParryObs = (framesBeforeContact) => {
        const { state } = resetPlayState(S);
        S.net.active = true;
        S.net.isHost = true;
        S.net.slot = 0;
        S.net.roster = [
          { slot: 0, clientId: 'host', pingMs: 0 },
          { slot: 1, clientId: 'guest1', pingMs: 60 }
        ];

        const guest = S.createPlayerEntity(1, 'p2', 920, 460);
        guest.clientId = 'guest1';
        guest.isLocal = false;
        guest.hp = 100;
        guest.maxHp = 100;
        guest.shieldActive = false;
        guest.shieldEndurance = 100;
        state.players.push(guest);

        const proj = {
          netId: `coop_obs_${framesBeforeContact}`,
          kind: 'orb',
          shape: 'shard',
          effect: 'parryable',
          moveType: 'straight',
          parryable: true,
          unblockable: false,
          friendly: false,
          x: guest.x - 10, // enters bodyContact immediately on next step
          y: guest.y,
          vx: 240,
          vy: 0,
          angle: 0,
          radius: 9,
          damage: 24,
          life: 3.0,
          maxLife: 3.0
        };
        state.projectiles.push(proj);

        // Step 1: projectile contacts guest and enters host pending hold
        S.stepSimulation(DT);

        // Guest reports its observed frame offset before contact
        S.handleInboundCombatEvent({
          kind: 'parry_obs',
          senderSlot: 1,
          senderId: 'guest1',
          id: proj.netId,
          framesBeforeContact
        });

        // Step a few ticks to verify no secondary damage ever lands
        for (let i = 0; i < 6; i++) S.stepSimulation(DT);

        return {
          reflected: Boolean(proj.friendly && proj.deflected),
          tookDamage: guest.hp < 100,
          hp: guest.hp
        };
      };

      for (const f of [0, 1, 2, 3, 4, 5, 6]) {
        const res = runGuestParryObs(f);
        expect(res.reflected, `framesBeforeContact=${f} should parry`).toBe(true);
        expect(res.tookDamage, `framesBeforeContact=${f} must take 0 damage`).toBe(false);
        expect(res.hp).toBe(100);
      }

      const tooEarly = runGuestParryObs(7); // equivalent to offset -7
      expect(tooEarly.reflected).toBe(false);
      expect(tooEarly.tookDamage).toBe(true);
      expect(tooEarly.hp).toBe(76);

      const tooLate = runGuestParryObs(-1); // equivalent to offset +1
      expect(tooLate.reflected).toBe(false);
      expect(tooLate.tookDamage).toBe(true);
      expect(tooLate.hp).toBe(76);
    });
  });

  describe('Guard break lets the FULL hit land (no partial damage absorption)', () => {
    it('shatters shield and deals full projectile damage when endurance < damage', () => {
      const { state, player, input } = resetPlayState(S, {
        hp: 100,
        shieldEndurance: 18
      });

      // Shield held, parry window closed (0)
      player.shieldActive = true;
      player.shieldPowerWindow = 0;
      input.keys.KeyK = true;
      input.shieldHeld = true;

      state.projectiles.push({
        netId: 'gb_proj',
        kind: 'orb',
        shape: 'orb',
        effect: 'damage',
        moveType: 'straight',
        parryable: false,
        unblockable: false,
        friendly: false,
        x: player.x - 36,
        y: player.y,
        vx: 240,
        vy: 0,
        angle: 0,
        radius: 14,
        damage: 46,
        life: 2.0,
        maxLife: 2.0
      });

      for (let i = 0; i < 6; i++) S.stepSimulation(DT);

      expect(player.shieldActive).toBe(false);
      expect(player.shieldEndurance).toBe(0);
      expect(player.shieldLockoutTimer).toBeGreaterThan(0);
      // Full 46 damage lands (100 - 46 = 54), NOT spillover (46 - 18 = 28 -> 72)
      expect(player.hp).toBe(54);
    });

    it('shatters shield and deals full melee damage when endurance < damage', () => {
      const { player } = resetPlayState(S, { hp: 100, shieldEndurance: 25 });
      player.shieldActive = true;
      player.shieldPowerWindow = 0;

      const hit = S.damagePlayer(player, 40, player.x + 30, player.y, {
        canParry: false,
        canShield: true
      });

      expect(hit).toBe(true);
      expect(player.shieldActive).toBe(false);
      expect(player.shieldEndurance).toBe(0);
      expect(player.shieldLockoutTimer).toBeGreaterThan(0);
      expect(player.hp).toBe(60);
    });

    it('absorbs full hit with 0 HP loss when endurance equals exact hit cost, then breaks guard', () => {
      const { player } = resetPlayState(S, { hp: 100, shieldEndurance: 40 });
      player.shieldActive = true;
      player.shieldPowerWindow = 0;

      const hit = S.damagePlayer(player, 40, player.x + 30, player.y, {
        canParry: false,
        canShield: true
      });

      expect(hit).toBe(false);
      expect(player.hp).toBe(100);
      expect(player.shieldActive).toBe(false);
      expect(player.shieldEndurance).toBe(0);
      expect(player.shieldLockoutTimer).toBeGreaterThan(0);
    });

    it('matches guard-break full-hit semantics in enemies.js standalone applyDamageToPlayer', () => {
      const env = createHeadlessEnemyEnv({ hp: 100, maxHp: 100 });
      env.player.shieldActive = true;
      env.player.shieldPowerWindow = 0;
      env.player.shieldEndurance = 18;

      const hit = applyDamageToPlayer(env.ctx, env.player, 46, env.player.x + 20, env.player.y, {
        canParry: false,
        canShield: true
      });

      expect(hit).toBe(true);
      expect(env.player.shieldActive).toBe(false);
      expect(env.player.shieldEndurance).toBe(0);
      expect(env.player.shieldLockoutTimer).toBeGreaterThan(0);
      expect(env.player.hp).toBe(54);
    });
  });

  describe('Never reflect AND take damage from the same hit', () => {
    it('maintains !(reflected && tookDamage) across all offsets -10..+3 and all projectile effects', () => {
      const effects = ['parryable', 'damage', 'slow', 'poison', 'unparryable'];
      const enduranceLevels = [100, 10]; // full guard + guard-break threshold

      for (const effect of effects) {
        for (const shieldEndurance of enduranceLevels) {
          for (let offset = -10; offset <= 3; offset++) {
            const res = runSoloProjectileParryTrial(S, offset, {
              effect,
              shieldEndurance,
              damage: 30
            });
            expect(
              res.dualOutcomeDetected,
              `dual outcome for effect=${effect} end=${shieldEndurance} offset=${offset}`
            ).toBe(false);
            expect(
              res.reflected && res.tookDamage,
              `reflected AND damaged for effect=${effect} end=${shieldEndurance} offset=${offset}`
            ).toBe(false);

            if (effect !== 'parryable') {
              expect(res.reflected).toBe(false);
            }
          }
        }
      }
    });

    it('rewards endurance instead of guard-breaking when parrying a heavy blue shot at low endurance', () => {
      const res = runSoloProjectileParryTrial(S, 0, {
        effect: 'parryable',
        shieldEndurance: 10,
        damage: 40
      });
      expect(res.reflected).toBe(true);
      expect(res.tookDamage).toBe(false);
      expect(res.hpAfter).toBe(100);
      expect(res.enduranceAfter).toBeGreaterThan(10);
    });

    it('verifies melee parry in enemies.js standalone fallback never both empowers and damages', () => {
      const env = createHeadlessEnemyEnv({ hp: 100, maxHp: 100 });
      const attacker = spawnEnemy(env.ctx, 'ghoul', { x: 760, y: 520 }, { instantSpawn: true });
      env.player.shieldActive = true;
      env.player.shieldPowerWindow = 0.05;

      const tookDamage = applyDamageToPlayer(env.ctx, env.player, 24, attacker.x, attacker.y, {
        canParry: true,
        canShield: true,
        attacker
      });

      expect(tookDamage).toBe(false);
      expect(env.player.empowered).toBe(true);
      expect(env.player.hp).toBe(100);
      expect(attacker.aiState).toBe('stagger');
    });

    it('locks out back-to-back parry windows during whiff recovery while still allowing normal guard', () => {
      const { player, input } = resetPlayState(S, { hp: 100, shieldEndurance: 100 });

      // Press shield with nothing to parry -> window opens then whiffs after 7 ticks
      input.shieldPressQueued = 0.12;
      input.keys.KeyK = true;
      input.shieldHeld = true;
      for (let i = 0; i < 9; i++) S.stepSimulation(DT);

      expect(player.shieldPowerWindow).toBe(0);
      expect(player.parryRecovery).toBeGreaterThan(0);

      // Release shield and immediately re-press while parryRecovery > 0
      input.keys.KeyK = false;
      input.shieldHeld = false;
      S.stepSimulation(DT);
      player.shieldRepressCooldown = 0; // isolate parryRecovery check
      input.shieldPressQueued = 0.12;
      input.keys.KeyK = true;
      input.shieldHeld = true;
      S.stepSimulation(DT);

      expect(player.shieldActive).toBe(true);
      expect(player.shieldPowerWindow).toBe(0); // guard only, no fresh parry window during whiff recovery
    });
  });
});
