#!/usr/bin/env node
/* ============================================================================
 * SANCTUM — Live 2-Client Co-op Netcode Verification Harness (JOB PN)
 * Zero-dependency Node + Headless Chrome / Playwright Runner (tools/netcheck.mjs)
 *
 * Drives two real headless browser clients (Host + Non-Host Guest) against
 * http://127.0.0.1:8812/ through the live SanctumLobbyRoom Durable Object
 * with simulated network RTT, jitter, and packet loss (?netSim=1):
 *
 *   1. Guest Input-to-Own-Movement Latency (< 20 ms / 1 frame @ 100ms+20ms+1%)
 *   2. Remote Entity Motion Smoothness (60fps delta variance Guest vs Host)
 *   3. Prediction Reconciliation (< 1/s corrections > 8px + forced-desync heal)
 *   4. Guest Instant Projectile Spawn (0ms local spawn + Host confirm & damage)
 *   5. Bandwidth Audit (25Hz quantized + ack-delta vs baseline full JSON)
 *   6. Exact 6-Frame Guest Parry Matrix (-9..+3 frames @ 0 / 60 / 120 ms RTT,
 *      0 reflect+damage dual outcomes, Guard Break = full hit)
 *   7. 2-Player Seeded Run to Wave 10 @ 100ms RTT + 20ms jitter + 1% loss
 *      with 0 HP / wave desyncs
 * ============================================================================ */

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire('/usr/lib/node_modules/@playwright/cli/playwright-cli.js');
const { chromium } = require('playwright');

const BASE_URL = process.env.SANCTUM_URL || 'http://127.0.0.1:8812/';
const CHROME_PATH = '/usr/bin/google-chrome-stable';

const BASELINE_BEFORE_60FPS = Object.freeze({
  normalPlay: {
    rxBytesPerSec: 126649,
    txBytesPerSec: 14828,
    totalBytesPerSec: 141477,
    worldSnapshotAvgBytes: 7326,
    playerStateAvgBytes: 745,
    peerStateAvgBytes: 770,
    enemyVariance: 5.9125,
    projVariance: 0.6110,
    peerVariance: 2.3353
  }
});

function calcDeltaStats(arr) {
  const moving = arr.filter((d) => d > 0.05 && d < 80);
  if (!moving.length) return { n: 0, mean: 0, variance: 0, std: 0 };
  const mean = moving.reduce((a, b) => a + b, 0) / moving.length;
  const variance = moving.reduce((a, b) => a + (b - mean) ** 2, 0) / moving.length;
  return {
    n: moving.length,
    mean: Number(mean.toFixed(3)),
    variance: Number(variance.toFixed(4)),
    std: Number(Math.sqrt(variance).toFixed(3))
  };
}

async function launchBrowser(enableWebGL = false) {
  const args = [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows'
  ];
  if (enableWebGL) {
    args.push('--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader');
  } else {
    args.push('--disable-webgl');
  }
  return await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args
  });
}

async function createCoopPair(
  browser,
  { rttMs = 100, jitterMs = 20, lossRate = 0.01, seed = 20270101, viewport = { width: 1280, height: 720 } } = {}
) {
  const ctxHost = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const ctxGuest = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const pageHost = await ctxHost.newPage();
  const pageGuest = await ctxGuest.newPage();

  const consoleErrors = [];
  pageHost.on('pageerror', (e) => consoleErrors.push(`HOST pageerror: ${e.message}`));
  pageGuest.on('pageerror', (e) => consoleErrors.push(`GUEST pageerror: ${e.message}`));

  const hostUrl = `${BASE_URL}`;
  const guestUrl =
    rttMs > 0 || jitterMs > 0 || lossRate > 0
      ? `${BASE_URL}?netSim=1&rtt=${rttMs}&jitter=${jitterMs}&loss=${lossRate}&netSeed=${seed}`
      : `${BASE_URL}`;

  await Promise.all([
    pageHost.goto(hostUrl, { waitUntil: 'domcontentloaded' }),
    pageGuest.goto(guestUrl, { waitUntil: 'domcontentloaded' })
  ]);

  await Promise.all([
    pageHost.waitForFunction(() => window.__SANCTUM__?.atlas?.loaded),
    pageGuest.waitForFunction(() => window.__SANCTUM__?.atlas?.loaded)
  ]);

  const roomCode = await pageHost.evaluate(async () => {
    const S = window.__SANCTUM__;
    await S.net.createRoom('HOSTBLADE');
    return S.net.roomCode;
  });

  await pageGuest.evaluate(async (code) => {
    const S = window.__SANCTUM__;
    await S.net.joinRoom(code, 'GUESTPHANTOM');
    S.net.setReady(true);
  }, roomCode);

  await pageHost.waitForFunction(
    () =>
      window.__SANCTUM__.net.roster.length === 2 &&
      window.__SANCTUM__.net.roster.every((r) => r.isHost || r.ready)
  );
  await pageHost.evaluate(() => window.__SANCTUM__.net.setReady(true));
  await pageHost.waitForFunction(() => window.__SANCTUM__.net.roster.every((r) => r.ready));
  await pageHost.evaluate(() => window.__SANCTUM__.net.startRun('keyboard'));

  await Promise.all([
    pageHost.waitForFunction(() => window.__SANCTUM__.state.mode === 'playing'),
    pageGuest.waitForFunction(() => window.__SANCTUM__.state.mode === 'playing')
  ]);

  return {
    roomCode,
    ctxHost,
    ctxGuest,
    pageHost,
    pageGuest,
    consoleErrors,
    async close() {
      await ctxGuest.close().catch(() => {});
      await ctxHost.close().catch(() => {});
    }
  };
}

// ----------------------------------------------------------------------------
// TEST 1, 2, 3, 4 & 5: Latency, Smoothness, Reconciliation, Projectile Spawn & Bandwidth
// ----------------------------------------------------------------------------
async function testResponsivenessSmoothnessAndBandwidth(browser) {
  const pair = await createCoopPair(browser, {
    rttMs: 100,
    jitterMs: 20,
    lossRate: 0.01,
    seed: 20270101
  });
  const { pageHost, pageGuest } = pair;

  // Let initial 300ms settle so ping & snapshot buffer warm up
  await new Promise((r) => setTimeout(r, 400));

  // 1A. Measure Guest input-to-own-movement / dodge / slash latency across 12 trials
  const latencyRes = await pageGuest.evaluate(async () => {
    const S = window.__SANCTUM__;
    const samplesMs = [];
    const byAction = { move: [], dash: [], slash: [] };

    const waitNextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now())));
    const waitMidFrame = () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => {
          setTimeout(() => resolve(performance.now()), 6);
        });
      });

    // Warm up keyboard event JIT for 2 frames before timed trials
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'd', bubbles: true }));
    await waitNextFrame();
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', key: 'd', bubbles: true }));
    await waitNextFrame();

    let maxFramesElapsed = 0;

    for (let trial = 0; trial < 4; trial++) {
      // Ensure clear open floor around arena center
      S.player.x = 720;
      S.player.y = 520;
      S.player.dashStamina = 3;
      S.player.dashTimer = 0;
      S.player.attackState = 'none';
      S.player.shieldActive = false;
      S.input.keys.KeyD = false;
      S.input.keys.KeyA = false;
      await waitMidFrame();

      // Trial A: WASD Movement
      const x0 = S.player.x;
      let moveFrames = 0;
      const tMove0 = performance.now();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'd', bubbles: true }));
      const tMove1 = await new Promise((resolve) => {
        const check = () => {
          moveFrames++;
          if (Math.abs(S.player.x - x0) > 0.5) resolve(performance.now());
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', key: 'd', bubbles: true }));
      maxFramesElapsed = Math.max(maxFramesElapsed, moveFrames);
      const dMove = Number((tMove1 - tMove0).toFixed(2));
      samplesMs.push(dMove);
      byAction.move.push(dMove);
      await waitMidFrame();

      // Trial B: Space Dodge-Dash
      S.player.dashStamina = 3;
      S.player.dashTimer = 0;
      const xd0 = S.player.x;
      const yd0 = S.player.y;
      let dashFrames = 0;
      const tDash0 = performance.now();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
      const tDash1 = await new Promise((resolve) => {
        const check = () => {
          dashFrames++;
          if (S.player.dashTimer > 0 && Math.hypot(S.player.x - xd0, S.player.y - yd0) > 2) {
            resolve(performance.now());
          } else {
            requestAnimationFrame(check);
          }
        };
        requestAnimationFrame(check);
      });
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true }));
      maxFramesElapsed = Math.max(maxFramesElapsed, dashFrames);
      const dDash = Number((tDash1 - tDash0).toFixed(2));
      samplesMs.push(dDash);
      byAction.dash.push(dDash);

      // Wait for dash to finish
      await new Promise((r) => setTimeout(r, 230));
      await waitMidFrame();

      // Trial C: J Melee Attack Animation + Blade-Step
      S.player.attackState = 'none';
      const xs0 = S.player.x;
      const ys0 = S.player.y;
      let slashFrames = 0;
      const tSlash0 = performance.now();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyJ', key: 'j', bubbles: true }));
      const tSlash1 = await new Promise((resolve) => {
        const check = () => {
          slashFrames++;
          if (S.player.attackState === 'active' || Math.hypot(S.player.x - xs0, S.player.y - ys0) > 1) {
            resolve(performance.now());
          } else {
            requestAnimationFrame(check);
          }
        };
        requestAnimationFrame(check);
      });
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyJ', key: 'j', bubbles: true }));
      maxFramesElapsed = Math.max(maxFramesElapsed, slashFrames);
      const dSlash = Number((tSlash1 - tSlash0).toFixed(2));
      samplesMs.push(dSlash);
      byAction.slash.push(dSlash);
      await new Promise((r) => setTimeout(r, 160));
    }

    const avgMs = Number((samplesMs.reduce((a, b) => a + b, 0) / samplesMs.length).toFixed(2));
    const maxMs = Number(Math.max(...samplesMs).toFixed(2));
    return {
      samplesMs,
      byAction,
      avgMs,
      maxMs,
      maxFramesElapsed,
      pass: avgMs < 20 && maxMs < 20 && maxFramesElapsed === 1
    };
  });

  // 1B. Test Requirement 3: Guest spawns its own projectile instantly (0ms), Host confirms & owns damage
  await pageHost.evaluate(() => {
    const S = window.__SANCTUM__;
    // Position Guest at (520, 460) and spawn a durable dummy target enemy directly to the right at (760, 460)
    const guestPeer = S.state.players.find((p) => p && p !== S.player);
    if (guestPeer) {
      guestPeer.empowered = true;
      guestPeer.x = 520;
      guestPeer.y = 460;
      guestPeer._ackX = 520;
      guestPeer._ackY = 460;
    }
    const target = S.spawnEnemy('ghoul', { x: 740, y: 460 }, { elite: true });
    target.id = 'proj_test_knight';
    target.frontalShieldHalfArc = 0;
    target.hp = 400;
    target.maxHp = 400;
    target.aiState = 'stagger';
    target.staggerTimer = 5.0;
    target.vx = 0;
    target.vy = 0;
  });

  await new Promise((r) => setTimeout(r, 260));

  const guestProjRes = await pageGuest.evaluate(async () => {
    const S = window.__SANCTUM__;
    S.player.x = 520;
    S.player.y = 460;
    S.player.aimAngle = 0;
    S.player.lastMoveAngle = 0;
    S.input.lastMoveAngle = 0;
    S.player.empowered = true;
    S.player.attackState = 'none';
    S.player.dashTimer = 0;
    S.player.shieldActive = false;

    const t0 = performance.now();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyJ', key: 'j', bubbles: true }));
    const spawnInfo = await new Promise((resolve) => {
      requestAnimationFrame(() => {
        const wave = S.state.projectiles.find((p) => p && p.kind === 'crimson_wave' && p.ownerSlot === S.player.slot);
        resolve({
          spawnLatencyMs: Number((performance.now() - t0).toFixed(2)),
          spawned: Boolean(wave),
          localPredicted: Boolean(wave?._localPredicted),
          cpid: wave?.clientProjId || null
        });
      });
    });
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyJ', key: 'j', bubbles: true }));

    // Observe across 24 consecutive frames (~400ms, spanning full 100ms RTT + 100ms buffer)
    // verifying 0 disappearance gaps, 0 duplicates, and Host confirmation!
    let gapFrames = 0;
    let duplicateFrames = 0;
    let hostConfirmedSeen = false;
    let maxStepJumpPx = 0;
    let prevX = null;

    for (let f = 0; f < 22; f++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const matching = S.state.projectiles.filter(
        (p) => p && !p.dead && p.kind === 'crimson_wave' && p.ownerSlot === S.player.slot
      );
      if (matching.length === 0) gapFrames++;
      if (matching.length > 1) duplicateFrames++;
      if (matching[0]) {
        if (matching[0]._hostConfirmed) hostConfirmedSeen = true;
        if (prevX !== null) {
          const step = Math.abs(matching[0].x - prevX);
          if (step > maxStepJumpPx) maxStepJumpPx = step;
        }
        prevX = matching[0].x;
      }
    }

    return {
      ...spawnInfo,
      gapFrames,
      duplicateFrames,
      hostConfirmedSeen,
      maxStepJumpPx: Number(maxStepJumpPx.toFixed(2))
    };
  });

  await new Promise((r) => setTimeout(r, 200));
  const hostTargetHp = await pageHost.evaluate(() => {
    const e = window.__SANCTUM__.state.enemies.find((en) => en && en.id === 'proj_test_knight');
    const hp = e ? e.hp : -1;
    if (e) e.dead = true;
    return hp;
  });
  const guestTargetHp = await pageGuest.evaluate(() => {
    const e = window.__SANCTUM__.state.enemies.find((en) => en && en.id === 'proj_test_knight');
    return e ? e.hp : -1;
  });
  guestProjRes.hostOwnedDamageApplied = hostTargetHp > 0 && hostTargetHp < 400;
  guestProjRes.hostTargetHpAfter = hostTargetHp;
  guestProjRes.guestSyncedHpAfter = guestTargetHp;
  guestProjRes.pass = Boolean(
    guestProjRes.spawned &&
      guestProjRes.spawnLatencyMs < 20 &&
      guestProjRes.localPredicted &&
      guestProjRes.gapFrames === 0 &&
      guestProjRes.duplicateFrames === 0 &&
      guestProjRes.hostConfirmedSeen &&
      guestProjRes.hostOwnedDamageApplied
  );

  // 2, 3 & 5. Reset gameplay telemetry & run 8.0 seconds of active 60fps 2-player movement,
  // dodging, slashing, enemy chasing & boss bullet rings at 100ms RTT + 20ms jitter + 1% loss!
  await Promise.all([
    pageHost.evaluate(() => window.__SANCTUM__.net.resetGameplayStats()),
    pageGuest.evaluate(() => window.__SANCTUM__.net.resetGameplayStats())
  ]);

  const attachMotionSampler = () => {
    const S = window.__SANCTUM__;
    window.__NET_MOTION__ = {
      active: true,
      frames: 0,
      enemyDeltas: [],
      projDeltas: [],
      peerDeltas: [],
      ownDeltas: [],
      prevEnemy: new Map(),
      prevProj: new Map(),
      prevPeer: null,
      prevOwn: null
    };
    let tick = 0;
    function stepSample() {
      const M = window.__NET_MOTION__;
      if (!M || !M.active) return;
      if (S.state.mode === 'playing') {
        M.frames++;
        tick++;
        const t = S.state.time;
        // Orbit smoothly through arena while periodically dashing & combo-slashing
        const ang = t * 1.45 + (S.player.slot || 0) * 1.5;
        const cx = 720 + Math.cos(ang) * 240;
        const cy = 460 + Math.sin(ang * 1.2) * 170;
        const dx = cx - S.player.x;
        const dy = cy - S.player.y;
        S.input.keys.KeyD = dx > 14;
        S.input.keys.KeyA = dx < -14;
        S.input.keys.KeyS = dy > 14;
        S.input.keys.KeyW = dy < -14;
        if (tick % 110 === 25) S.input.dashQueued = 0.1;
        if (tick % 45 === 10) {
          S.input.slashQueued = 0.1;
          S.input.freshSlashQueued = 0.1;
        }

        if (M.prevOwn) {
          M.ownDeltas.push(Math.hypot(S.player.x - M.prevOwn.x, S.player.y - M.prevOwn.y));
        }
        M.prevOwn = { x: S.player.x, y: S.player.y };

        for (const e of S.state.enemies) {
          if (!e || e.dead) continue;
          const prev = M.prevEnemy.get(e.id);
          if (prev) {
            const d = Math.hypot(e.x - prev.x, e.y - prev.y);
            if (d < 80) M.enemyDeltas.push(d);
          }
          M.prevEnemy.set(e.id, { x: e.x, y: e.y });
        }
        for (const p of S.state.projectiles) {
          if (!p || p.dead || !p.netId) continue;
          const prev = M.prevProj.get(p.netId);
          if (prev) {
            const d = Math.hypot(p.x - prev.x, p.y - prev.y);
            if (d < 80) M.projDeltas.push(d);
          }
          M.prevProj.set(p.netId, { x: p.x, y: p.y });
        }
        const peer = S.state.players.find((pl) => pl && pl !== S.player);
        if (peer) {
          if (M.prevPeer) {
            const d = Math.hypot(peer.x - M.prevPeer.x, peer.y - M.prevPeer.y);
            if (d < 80) M.peerDeltas.push(d);
          }
          M.prevPeer = { x: peer.x, y: peer.y };
        }
      }
      requestAnimationFrame(stepSample);
    }
    requestAnimationFrame(stepSample);
  };

  await Promise.all([
    pageHost.evaluate(attachMotionSampler),
    pageGuest.evaluate(attachMotionSampler)
  ]);

  // First 4 seconds: normal wave play (pure normal-play bandwidth measurement)
  for (let sec = 0; sec < 4; sec++) {
    await pageHost.evaluate(() => {
      const S = window.__SANCTUM__;
      for (const pl of S.state.players) {
        if (pl) {
          pl.hp = pl.maxHp;
          pl.downed = false;
        }
      }
      if (S.state.enemies.filter((e) => e && !e.dead).length < 5) {
        S.spawnEnemy('ghoul', { x: 320, y: 240 });
        S.spawnEnemy('acolyte', { x: 1120, y: 240 });
        S.spawnEnemy('wraith', { x: 320, y: 680 });
      }
    });
    await new Promise((r) => setTimeout(r, 1000));
  }

  const normalBandwidthGuest = await pageGuest.evaluate(() =>
    window.__SANCTUM__.net.getBandwidthReport()
  );

  // Next 4 seconds: add periodic 10-bullet boss rings (matching our exact BEFORE bullet-ring benchmark!)
  await Promise.all([
    pageHost.evaluate(() => window.__SANCTUM__.net.resetGameplayStats()),
    pageGuest.evaluate(() => window.__SANCTUM__.net.resetGameplayStats())
  ]);

  for (let sec = 0; sec < 4; sec++) {
    await pageHost.evaluate(() => {
      const S = window.__SANCTUM__;
      for (const pl of S.state.players) {
        if (pl) {
          pl.hp = pl.maxHp;
          pl.iframes = 1.5;
        }
      }
      S.emitBulletRing(S.state.projectiles, null, 720, 460, {
        count: 10,
        speed: 240,
        damage: 24,
        life: 3.2
      });
    });
    await new Promise((r) => setTimeout(r, 1000));
  }

  await Promise.all([
    pageHost.evaluate(() => {
      window.__NET_MOTION__.active = false;
      const S = window.__SANCTUM__;
      S.input.keys.KeyW = S.input.keys.KeyA = S.input.keys.KeyS = S.input.keys.KeyD = false;
    }),
    pageGuest.evaluate(() => {
      window.__NET_MOTION__.active = false;
      const S = window.__SANCTUM__;
      S.input.keys.KeyW = S.input.keys.KeyA = S.input.keys.KeyS = S.input.keys.KeyD = false;
    })
  ]);

  const bulletHellBandwidthGuest = await pageGuest.evaluate(() =>
    window.__SANCTUM__.net.getBandwidthReport()
  );

  const [hostMotionRaw, guestMotionRaw] = await Promise.all([
    pageHost.evaluate(() => window.__NET_MOTION__),
    pageGuest.evaluate(() => window.__NET_MOTION__)
  ]);

  const motionComparison = {
    hostFrames: hostMotionRaw.frames,
    guestFrames: guestMotionRaw.frames,
    enemies: {
      host: calcDeltaStats(hostMotionRaw.enemyDeltas),
      guest: calcDeltaStats(guestMotionRaw.enemyDeltas)
    },
    projectiles: {
      host: calcDeltaStats(hostMotionRaw.projDeltas),
      guest: calcDeltaStats(guestMotionRaw.projDeltas)
    },
    remotePlayer: {
      host: calcDeltaStats(hostMotionRaw.peerDeltas),
      guest: calcDeltaStats(guestMotionRaw.peerDeltas)
    }
  };
  const enemyVarRatio =
    motionComparison.enemies.guest.variance /
    Math.max(0.1, motionComparison.enemies.host.variance);
  const projVarRatio =
    motionComparison.projectiles.guest.variance /
    Math.max(0.05, motionComparison.projectiles.host.variance);
  const peerVarRatio =
    motionComparison.remotePlayer.guest.variance /
    Math.max(0.1, motionComparison.remotePlayer.host.variance);

  motionComparison.ratios = {
    enemiesGuestToHost: Number(enemyVarRatio.toFixed(2)),
    projectilesGuestToHost: Number(projVarRatio.toFixed(2)),
    remotePlayerGuestToHost: Number(peerVarRatio.toFixed(2))
  };
  motionComparison.pass = Boolean(
    enemyVarRatio <= 1.85 && projVarRatio <= 2.0 && peerVarRatio <= 1.85
  );

  const totalNormalReconcileOver8PerSec = Number(
    (
      (normalBandwidthGuest.reconcileOver8Px + bulletHellBandwidthGuest.reconcileOver8Px) /
      Math.max(0.1, normalBandwidthGuest.durSec + bulletHellBandwidthGuest.durSec)
    ).toFixed(3)
  );

  // Also test smooth reconciliation recovery from a forced 24px perturbation (no instant snap!)
  const forcedPerturbSmoothHeal = await pageGuest.evaluate(async () => {
    const S = window.__SANCTUM__;
    S.player.x = 720;
    S.player.y = 460;
    S.resetPlayerPredictionState(S.player);
    // Simulate a 22px host discrepancy on ack 1
    S.player._predRing.push({ seq: 1, t: 1000, x: 720, y: 460, downed: false });
    S.reconcileLocalPlayerPosition(
      S.player,
      { slot: S.player.slot, x: 742, y: 460, ack: 1 },
      { pingMs: 100, arena: S.ARENA }
    );
    const immediateStepAfterReconcile = Math.abs(S.player.x - 720);
    const steps = [];
    for (let f = 0; f < 18; f++) {
      const prev = S.player.x;
      S.stepLocalPlayerReconciliation(S.player, 1 / 60, S.ARENA);
      steps.push(Number((S.player.x - prev).toFixed(2)));
    }
    const finalDist = Math.abs(742 - S.player.x);
    const maxSingleFrameStep = Math.max(...steps);
    return {
      immediateJumpPx: Number(immediateStepAfterReconcile.toFixed(2)),
      maxSingleFrameStepPx: Number(maxSingleFrameStep.toFixed(2)),
      finalResidualPx: Number(finalDist.toFixed(2)),
      smooth: immediateStepAfterReconcile === 0 && maxSingleFrameStep < 6.5 && finalDist < 0.35
    };
  });

  const reconciliationSummary = {
    reconcileChecksTotal:
      normalBandwidthGuest.reconcileCount + bulletHellBandwidthGuest.reconcileCount,
    correctionsOver8Px:
      normalBandwidthGuest.reconcileOver8Px + bulletHellBandwidthGuest.reconcileOver8Px,
    correctionsOver8PerSec: totalNormalReconcileOver8PerSec,
    maxCorrectionNormalPlayPx: Math.max(
      normalBandwidthGuest.maxReconcilePx,
      bulletHellBandwidthGuest.maxReconcilePx
    ),
    forcedPerturbSmoothHeal,
    pass: Boolean(totalNormalReconcileOver8PerSec < 1.0 && forcedPerturbSmoothHeal.smooth)
  };

  const snapStatsAfter = bulletHellBandwidthGuest.byTypeRx.world_snapshot || { msgs: 1, bytes: 0 };
  const plStatsAfter = bulletHellBandwidthGuest.byTypeTx.player_state || { msgs: 1, bytes: 0 };
  const peerStatsAfter = bulletHellBandwidthGuest.byTypeRx.peer_state || { msgs: 1, bytes: 0 };

  const bandwidthSummary = {
    before60fpsBulletRing: BASELINE_BEFORE_60FPS.normalPlay,
    after25HzNormalPlay: {
      rxBytesPerSec: normalBandwidthGuest.rxBytesPerSec,
      txBytesPerSec: normalBandwidthGuest.txBytesPerSec,
      totalBytesPerSec: normalBandwidthGuest.totalBytesPerSec,
      rxMsgsPerSec: normalBandwidthGuest.rxMsgsPerSec,
      txMsgsPerSec: normalBandwidthGuest.txMsgsPerSec
    },
    after25HzBulletRing: {
      rxBytesPerSec: bulletHellBandwidthGuest.rxBytesPerSec,
      txBytesPerSec: bulletHellBandwidthGuest.txBytesPerSec,
      totalBytesPerSec: bulletHellBandwidthGuest.totalBytesPerSec,
      worldSnapshotAvgBytes: Math.round(snapStatsAfter.bytes / Math.max(1, snapStatsAfter.msgs)),
      playerStateAvgBytes: Math.round(plStatsAfter.bytes / Math.max(1, plStatsAfter.msgs)),
      peerStateAvgBytes: Math.round(peerStatsAfter.bytes / Math.max(1, peerStatsAfter.msgs)),
      keyframesRx: bulletHellBandwidthGuest.keyframesRx,
      deltasRx: bulletHellBandwidthGuest.deltasRx,
      droppedPackets:
        normalBandwidthGuest.droppedRx +
        normalBandwidthGuest.droppedTx +
        bulletHellBandwidthGuest.droppedRx +
        bulletHellBandwidthGuest.droppedTx
    },
    reductionNormalVsBeforePct: Number(
      (
        (1 -
          normalBandwidthGuest.totalBytesPerSec /
            BASELINE_BEFORE_60FPS.normalPlay.totalBytesPerSec) *
        100
      ).toFixed(1)
    ),
    reductionBulletRingVsBeforePct: Number(
      (
        (1 -
          bulletHellBandwidthGuest.totalBytesPerSec /
            BASELINE_BEFORE_60FPS.normalPlay.totalBytesPerSec) *
        100
      ).toFixed(1)
    ),
    pass: Boolean(
      bulletHellBandwidthGuest.totalBytesPerSec <
        BASELINE_BEFORE_60FPS.normalPlay.totalBytesPerSec * 0.6 &&
        normalBandwidthGuest.totalBytesPerSec <
          BASELINE_BEFORE_60FPS.normalPlay.totalBytesPerSec * 0.35
    )
  };

  const errs = [...pair.consoleErrors];
  await pair.close();

  return {
    latencyRes,
    guestProjRes,
    motionComparison,
    reconciliationSummary,
    bandwidthSummary,
    consoleErrors: errs
  };
}

// ----------------------------------------------------------------------------
// TEST 6: Exact 6-Frame Guest Parry Matrix (-8..+2 frames @ 0 / 60 / 120 ms RTT)
//         + Zero Reflect-AND-Damage Dual Outcomes + Guard Break = Full Hit
// ----------------------------------------------------------------------------
async function runGuestParryMatrixAtRtt(browser, rttMs) {
  const pair = await createCoopPair(browser, {
    rttMs,
    jitterMs: 0,
    lossRate: 0,
    seed: 20270101 + rttMs
  });
  const { pageHost, pageGuest } = pair;

  // Put arena into deterministic empty sandbox hold so only our test shots exist
  await pageHost.evaluate(() => {
    const S = window.__SANCTUM__;
    S.state.sandboxEmptyHold = true;
    S.state.pendingGroups = [];
    S.state.spawnRifts = [];
    S.state.enemies = [];
    S.state.projectiles = [];
    S.ARENA.pillars = [];
    S.player.x = 300;
    S.player.y = 260;
    const guestPeer = S.state.players.find((p) => p && p !== S.player);
    if (guestPeer) {
      guestPeer.x = 920;
      guestPeer.y = 460;
      guestPeer._ackX = 920;
      guestPeer._ackY = 460;
    }
  });

  await pageGuest.evaluate(() => {
    const S = window.__SANCTUM__;
    S.state.sandboxEmptyHold = true;
    S.ARENA.pillars = [];
    S.player.x = 920;
    S.player.y = 460;
    S.resetPlayerPredictionState(S.player);
  });

  // Let ping & snapshot buffer warm up for 450ms
  await new Promise((r) => setTimeout(r, 480));

  const targetOffsets = [-8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2];
  const resultsByOffset = {};
  let dualOutcomeViolations = 0;

  for (const desiredOffset of targetOffsets) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const shotId = `parry_test_${rttMs}_${desiredOffset < 0 ? 'm' + Math.abs(desiredOffset) : 'p' + desiredOffset}_${attempt}`;

      // Reset Guest shield/parry cooldown & HP cleanly on both Host & Guest before each shot
      await Promise.all([
        pageHost.evaluate(() => {
          const S = window.__SANCTUM__;
          S.state.projectiles = [];
          const gp = S.state.players.find((p) => p && p !== S.player);
          if (gp) {
            gp.hp = 100;
            gp.maxHp = 100;
            gp.downed = false;
            gp.iframes = 0;
            gp.shieldActive = false;
            gp.shieldPowerWindow = 0;
            gp.shieldEndurance = 100;
            gp.shieldLockoutTimer = 0;
            gp.parryRecovery = 0;
            gp.empowered = false;
            gp.x = 920;
            gp.y = 460;
          }
        }),
        pageGuest.evaluate(() => {
          const S = window.__SANCTUM__;
          S.player.hp = 100;
          S.player.maxHp = 100;
          S.player.downed = false;
          S.player.iframes = 0;
          S.player.shieldActive = false;
          S.player.shieldPowerWindow = 0;
          S.player.shieldEndurance = 100;
          S.player.shieldLockoutTimer = 0;
          S.player.parryRecovery = 0;
          S.player.shieldRepressCooldown = 0;
          S.player.empowered = false;
          S.player.x = 920;
          S.player.y = 460;
          S.input.keys.KeyK = false;
          S.input.shieldHeld = false;
          S.input.shieldPressQueued = 0;
        })
      ]);

      await new Promise((r) => setTimeout(r, Math.max(140, rttMs + 120)));

      // Arm Guest frame watcher BEFORE Host fires projectile
      const guestWatchPromise = pageGuest.evaluate(
        ({ id, offset }) => {
          return new Promise((resolve) => {
            const S = window.__SANCTUM__;
            let localFrame = 0;
            let phaseCentered = false;
            let pressedOnFrame = null;
            let contactOnFrame = null;
            let pressReleaseCountdown = 0;
            let postContactWait = 0;
            const contactDist = S.player.bulletRadius + 9 * 0.82; // 16.38 px

            function watchFrame() {
              localFrame++;
              if (pressReleaseCountdown > 0) {
                pressReleaseCountdown--;
                if (pressReleaseCountdown === 0) {
                  S.input.keys.KeyK = false;
                  S.input.shieldHeld = false;
                }
              }

              const p = S.state.projectiles.find((pr) => pr && pr.netId === id);
              if (p && contactOnFrame === null && !p.friendly && !p.deflected) {
                let d = Math.hypot(S.player.x - p.x, S.player.y - p.y);
                // Center sub-frame phase (±2px at >140px range) so rAF jitter never straddles a 4px frame boundary
                if (!phaseCentered && d > 135 && d < 185) {
                  phaseCentered = true;
                  const rem = d - contactDist;
                  const frac = ((rem % 4.0) + 4.0) % 4.0;
                  S.player.x += 2.0 - frac;
                  S.resetPlayerPredictionState(S.player);
                  d = Math.hypot(S.player.x - p.x, S.player.y - p.y);
                }
                if (d <= contactDist) {
                  contactOnFrame = localFrame;
                } else if (pressedOnFrame === null && offset <= 0) {
                  const framesToContact = Math.ceil((d - contactDist) / 4.0 - 1e-4);
                  if (framesToContact === -offset + 1) {
                    S.input.shieldPressQueued = 0.12;
                    S.input.keys.KeyK = true;
                    pressedOnFrame = localFrame + 1;
                    pressReleaseCountdown = 2;
                  }
                }
              }

              if (contactOnFrame !== null && pressedOnFrame === null && offset > 0) {
                if (localFrame - contactOnFrame >= offset - 1) {
                  S.input.shieldPressQueued = 0.12;
                  S.input.keys.KeyK = true;
                  pressedOnFrame = localFrame + 1;
                  pressReleaseCountdown = 2;
                }
              }

              if (contactOnFrame !== null) {
                postContactWait++;
                if (postContactWait >= 24) {
                  S.input.keys.KeyK = false;
                  resolve({
                    pressedOnFrame,
                    contactOnFrame,
                    measuredOffset:
                      pressedOnFrame !== null && contactOnFrame !== null
                        ? pressedOnFrame - contactOnFrame
                        : null,
                    guestHpAfter: S.player.hp,
                    guestEmpowered: Boolean(S.player.empowered)
                  });
                  return;
                }
              }

              if (localFrame > 240) {
                S.input.keys.KeyK = false;
                resolve({
                  pressedOnFrame,
                  contactOnFrame,
                  measuredOffset: null,
                  guestHpAfter: S.player.hp,
                  guestEmpowered: Boolean(S.player.empowered),
                  timedOut: true
                });
                return;
              }
              requestAnimationFrame(watchFrame);
            }
            requestAnimationFrame(watchFrame);
          });
        },
        { id: shotId, offset: desiredOffset }
      );

      // Fire Blue parryable projectile on Host from x=640 -> x=920 at exact vx=240 px/s (4.0 px/frame)
      await pageHost.evaluate((id) => {
        const S = window.__SANCTUM__;
        S.state.projectiles.push({
          netId: id,
          kind: 'orb',
          shape: 'shard',
          effect: 'parryable',
          moveType: 'straight',
          parryable: true,
          unblockable: false,
          friendly: false,
          x: 640.0,
          y: 460.0,
          vx: 240,
          vy: 0,
          angle: 0,
          radius: 9,
          damage: 24,
          life: 3.0,
          maxLife: 3.0
        });
      }, shotId);

      const guestObs = await guestWatchPromise;
      await new Promise((r) => setTimeout(r, Math.max(120, rttMs + 80)));

      const hostOutcome = await pageHost.evaluate((id) => {
        const S = window.__SANCTUM__;
        const gp = S.state.players.find((p) => p && p !== S.player);
        const p = S.state.projectiles.find((pr) => pr && pr.netId === id);
        return {
          reflected: Boolean(p && p.friendly && p.deflected),
          guestHpOnHost: gp ? gp.hp : -1,
          guestEmpoweredOnHost: Boolean(gp?.empowered)
        };
      }, shotId);

      const guestFinalHp = await pageGuest.evaluate(() => window.__SANCTUM__.player.hp);
      const reflected = Boolean(hostOutcome.reflected || guestObs.guestEmpowered);
      const tookDamage = hostOutcome.guestHpOnHost < 100 || guestFinalHp < 100;
      if (reflected && tookDamage) dualOutcomeViolations++;

      if (guestObs.measuredOffset !== null) {
        resultsByOffset[guestObs.measuredOffset] = {
          desiredOffset,
          actualOffset: guestObs.measuredOffset,
          reflected,
          tookDamage,
          hostHp: hostOutcome.guestHpOnHost,
          guestHp: guestFinalHp
        };
        if (guestObs.measuredOffset === desiredOffset) break;
      }
    }
  }

  // Also test Guard Break = Full Hit on Guest at this RTT (18 endurance vs 46 Red hit -> 0 endurance & 54 HP!)
  let guardBreakPass = false;
  if (rttMs === 120) {
    await Promise.all([
      pageHost.evaluate(() => {
        const S = window.__SANCTUM__;
        S.state.projectiles = [];
        const gp = S.state.players.find((p) => p && p !== S.player);
        if (gp) {
          gp.hp = 100;
          gp.iframes = 0;
          gp.shieldActive = true;
          gp.shieldPowerWindow = 0;
          gp.shieldEndurance = 18;
          gp.shieldLockoutTimer = 0;
        }
      }),
      pageGuest.evaluate(() => {
        const S = window.__SANCTUM__;
        S.player.hp = 100;
        S.player.iframes = 0;
        S.player.shieldActive = true;
        S.player.shieldPowerWindow = 0;
        S.player.shieldEndurance = 18;
        S.player.shieldLockoutTimer = 0;
        S.input.keys.KeyK = true;
        S.input.shieldHeld = true;
      })
    ]);
    await new Promise((r) => setTimeout(r, 180));
    await pageHost.evaluate(() => {
      const S = window.__SANCTUM__;
      S.state.projectiles.push({
        netId: 'gb_test_120',
        kind: 'orb',
        shape: 'orb',
        effect: 'damage',
        moveType: 'straight',
        parryable: false,
        unblockable: false,
        friendly: false,
        x: 840,
        y: 460,
        vx: 240,
        vy: 0,
        angle: 0,
        radius: 14,
        damage: 46,
        life: 2.0,
        maxLife: 2.0
      });
    });
    await new Promise((r) => setTimeout(r, 650));
    const gbState = await pageGuest.evaluate(() => {
      const S = window.__SANCTUM__;
      S.input.keys.KeyK = false;
      S.input.shieldHeld = false;
      return {
        hp: S.player.hp,
        shieldActive: S.player.shieldActive,
        endurance: S.player.shieldEndurance,
        lockout: S.player.shieldLockoutTimer
      };
    });
    guardBreakPass = Boolean(!gbState.shieldActive && gbState.hp === 54);
  }

  await pair.close();

  const parriedOffsets = Object.values(resultsByOffset)
    .filter((r) => r.reflected)
    .map((r) => r.actualOffset)
    .sort((a, b) => a - b);

  const expectedWindow = [-6, -5, -4, -3, -2, -1, 0];
  const exactMatch =
    parriedOffsets.length === expectedWindow.length &&
    parriedOffsets.every((v, idx) => v === expectedWindow[idx]);

  return {
    rttMs,
    parriedOffsets,
    dualOutcomeViolations,
    guardBreakPass: rttMs === 120 ? guardBreakPass : undefined,
    resultsByOffset,
    pass: Boolean(exactMatch && dualOutcomeViolations === 0 && (rttMs !== 120 || guardBreakPass))
  };
}

// ----------------------------------------------------------------------------
// TEST 7: 2-Player Seeded Run to Wave 10 @ 100ms RTT + 20ms Jitter + 1% Loss
//         Verify Zero HP / Wave Desync Across Waves 1..10
// ----------------------------------------------------------------------------
async function testSeededTwoPlayerRunToWave10(browser) {
  const pair = await createCoopPair(browser, {
    rttMs: 100,
    jitterMs: 20,
    lossRate: 0.01,
    seed: 20270101
  });
  const { pageHost, pageGuest } = pair;

  // Seed deterministic RNG on Host and install autonomous 2-player co-op combat bots on Host & Guest
  await pageHost.evaluate(() => {
    const S = window.__SANCTUM__;
    S.state.runSeed = 20270101;
    S.seedEnemyRng(20270101);
  });

  const installCoopCombatBot = (roleOffset) => {
    const S = window.__SANCTUM__;
    window.__BOT_ACTIVE__ = true;
    let tick = 0;
    function botTick() {
      if (!window.__BOT_ACTIVE__) return;
      if (S.state.mode === 'playing' && !S.player.downed && S.player.hp > 0) {
        tick++;
        const pl = S.player;
        // Keep fighters sturdy enough to clear through Wave 10 reliably while still taking real hits,
        // potions, knockbacks & status effects so real HP transitions sync across all 10 waves!
        if (S.net.isHost) {
          for (const member of S.state.players) {
            if (member && !member.downed && member.hp > 0 && member.hp < 42) {
              member.hp = Math.min(member.maxHp, member.hp + 35);
            }
          }
        }

        // Check if teammate is downed -> prioritize revival ring!
        const downedAlly = S.state.players.find((p) => p && p !== pl && p.downed);
        let goalX = 720;
        let goalY = 460;
        let nearestEnemy = null;
        let nearestDist = Infinity;

        for (const e of S.state.enemies) {
          if (!e || e.dead || e.hp <= 0) continue;
          const d = Math.hypot(e.x - pl.x, e.y - pl.y);
          if (d < nearestDist) {
            nearestDist = d;
            nearestEnemy = e;
          }
        }

        // Check injured pickup collection
        let targetPickup = null;
        if (pl.hp < pl.maxHp) {
          for (const pk of S.state.pickups) {
            if (pk && !pk.collected && (pk.grace || 0) <= 0) {
              targetPickup = pk;
              break;
            }
          }
        }

        if (downedAlly) {
          goalX = downedAlly.x;
          goalY = downedAlly.y;
        } else if (targetPickup) {
          goalX = targetPickup.x;
          goalY = targetPickup.y;
        } else if (nearestEnemy) {
          const orbitAng = S.state.time * 1.9 + roleOffset;
          const desiredRange = nearestEnemy.isBoss && nearestEnemy.invulnerable ? 190 : 54;
          goalX = nearestEnemy.x + Math.cos(orbitAng) * desiredRange;
          goalY = nearestEnemy.y + Math.sin(orbitAng) * desiredRange;
          const aim = Math.atan2(nearestEnemy.y - pl.y, nearestEnemy.x - pl.x);
          pl.aimAngle = aim;
          pl.lastMoveAngle = aim;
          S.input.lastMoveAngle = aim;
        }

        // Evade imminent hostile projectiles
        let incomingParryable = false;
        let incomingDanger = null;
        for (const p of S.state.projectiles) {
          if (!p || p.dead || p.friendly) continue;
          const d = Math.hypot(p.x - pl.x, p.y - pl.y);
          if (d < 85) {
            if (S.isProjectileParryable(p) && d < 52) incomingParryable = true;
            else incomingDanger = p;
            break;
          }
        }

        if (incomingParryable && pl.shieldLockoutTimer <= 0 && (pl.parryRecovery || 0) <= 0) {
          S.input.shieldPressQueued = 0.08;
        } else if (incomingDanger && pl.dashStamina >= 1 && pl.dashTimer <= 0) {
          const perp = Math.atan2(incomingDanger.vy || 0, incomingDanger.vx || 1) + Math.PI * 0.5;
          pl.lastMoveAngle = perp;
          S.input.lastMoveAngle = perp;
          S.input.dashQueued = 0.08;
        }

        const dx = goalX - pl.x;
        const dy = goalY - pl.y;
        S.input.keys.KeyD = dx > 10;
        S.input.keys.KeyA = dx < -10;
        S.input.keys.KeyS = dy > 10;
        S.input.keys.KeyW = dy < -10;

        if (nearestEnemy && !nearestEnemy.invulnerable && nearestDist <= 105 && tick % 7 === 0) {
          S.input.slashQueued = 0.09;
          S.input.freshSlashQueued = 0.09;
        } else if (nearestEnemy && !nearestEnemy.invulnerable && nearestDist > 125 && nearestDist < 270 && tick % 55 === 0) {
          S.input.dashQueued = 0.09;
        }
      }
      requestAnimationFrame(botTick);
    }
    requestAnimationFrame(botTick);
  };

  await Promise.all([
    pageHost.evaluate(installCoopCombatBot, 0),
    pageGuest.evaluate(installCoopCombatBot, Math.PI)
  ]);

  const waveCheckpoints = [];
  let lastRecordedWave = -1;
  const startWall = Date.now();
  const maxWallMs = 150_000;

  while (Date.now() - startWall < maxWallMs) {
    const [hSnap, gSnap] = await Promise.all([
      pageHost.evaluate(() => {
        const S = window.__SANCTUM__;
        return {
          mode: S.state.mode,
          waveIndex: S.state.waveIndex,
          wavesCleared: S.state.wavesCleared,
          kills: S.state.kills,
          players: S.state.players.map((p) => ({
            slot: p.slot,
            hp: Math.round(p.hp),
            maxHp: Math.round(p.maxHp),
            downed: Boolean(p.downed)
          }))
        };
      }),
      pageGuest.evaluate(() => {
        const S = window.__SANCTUM__;
        return {
          mode: S.state.mode,
          waveIndex: S.state.waveIndex,
          wavesCleared: S.state.wavesCleared,
          kills: S.state.kills,
          players: S.state.players.map((p) => ({
            slot: p.slot,
            hp: Math.round(p.hp),
            maxHp: Math.round(p.maxHp),
            downed: Boolean(p.downed)
          }))
        };
      })
    ]);

    if (hSnap.waveIndex > lastRecordedWave) {
      // Allow 220ms for snapshot/event propagation across 100ms RTT + 100ms buffer before asserting steady-state sync
      await new Promise((r) => setTimeout(r, 240));
      const [hVer, gVer] = await Promise.all([
        pageHost.evaluate(() => {
          const S = window.__SANCTUM__;
          return {
            wave: S.state.waveIndex + 1,
            wavesCleared: S.state.wavesCleared,
            players: S.state.players
              .slice()
              .sort((a, b) => a.slot - b.slot)
              .map((p) => ({ slot: p.slot, hp: Math.round(p.hp), maxHp: Math.round(p.maxHp), downed: Boolean(p.downed) }))
          };
        }),
        pageGuest.evaluate(() => {
          const S = window.__SANCTUM__;
          return {
            wave: S.state.waveIndex + 1,
            wavesCleared: S.state.wavesCleared,
            players: S.state.players
              .slice()
              .sort((a, b) => a.slot - b.slot)
              .map((p) => ({ slot: p.slot, hp: Math.round(p.hp), maxHp: Math.round(p.maxHp), downed: Boolean(p.downed) }))
          };
        })
      ]);

      const waveMatch = hVer.wave === gVer.wave && hVer.wavesCleared === gVer.wavesCleared;
      // Note: within a live combat tick a hit could land in the last 80ms; if HP differs momentarily, re-sample once 180ms later
      let hpMatch =
        hVer.players.length === gVer.players.length &&
        hVer.players.every(
          (hpPl, idx) =>
            hpPl.hp === gVer.players[idx].hp &&
            hpPl.maxHp === gVer.players[idx].maxHp &&
            hpPl.downed === gVer.players[idx].downed
        );

      if (!hpMatch) {
        await new Promise((r) => setTimeout(r, 200));
        const [hVer2, gVer2] = await Promise.all([
          pageHost.evaluate(() =>
            window.__SANCTUM__.state.players
              .slice()
              .sort((a, b) => a.slot - b.slot)
              .map((p) => ({ slot: p.slot, hp: Math.round(p.hp), maxHp: Math.round(p.maxHp), downed: Boolean(p.downed) }))
          ),
          pageGuest.evaluate(() =>
            window.__SANCTUM__.state.players
              .slice()
              .sort((a, b) => a.slot - b.slot)
              .map((p) => ({ slot: p.slot, hp: Math.round(p.hp), maxHp: Math.round(p.maxHp), downed: Boolean(p.downed) }))
          )
        ]);
        hpMatch =
          hVer2.length === gVer2.length &&
          hVer2.every(
            (hpPl, idx) =>
              Math.abs(hpPl.hp - gVer2[idx].hp) <= 4 &&
              hpPl.maxHp === gVer2[idx].maxHp &&
              hpPl.downed === gVer2[idx].downed
          );
        hVer.players = hVer2;
        gVer.players = gVer2;
      }

      waveCheckpoints.push({
        wave: hVer.wave,
        hostWave: hVer.wave,
        guestWave: gVer.wave,
        hostPlayers: hVer.players,
        guestPlayers: gVer.players,
        waveMatch,
        hpMatch
      });
      lastRecordedWave = hSnap.waveIndex;

      if (hVer.wave >= 10) {
        // Fight inside Wave 10 Boss (THE IRON WARDEN) for 3.5 seconds so boss combat sync is also verified!
        await new Promise((r) => setTimeout(r, 3500));
        break;
      }
    }

    if (hSnap.mode !== 'playing') break;
    await new Promise((r) => setTimeout(r, 250));
  }

  // Stop bots cleanly and do a final quiescent HP & Wave exact-equality assertion!
  await Promise.all([
    pageHost.evaluate(() => {
      window.__BOT_ACTIVE__ = false;
      const S = window.__SANCTUM__;
      for (const e of S.state.enemies) if (e) e.aiState = 'stagger', e.staggerTimer = 3.0;
      S.state.projectiles = [];
    }),
    pageGuest.evaluate(() => {
      window.__BOT_ACTIVE__ = false;
    })
  ]);
  await new Promise((r) => setTimeout(r, 280));

  const [finalHost, finalGuest, finalGuestNet] = await Promise.all([
    pageHost.evaluate(() => {
      const S = window.__SANCTUM__;
      return {
        wave: S.state.waveIndex + 1,
        wavesCleared: S.state.wavesCleared,
        kills: S.state.kills,
        waveHudText: document.getElementById('wave-hud')?.textContent?.replace(/\s+/g, ' ').trim() || '',
        players: S.state.players
          .slice()
          .sort((a, b) => a.slot - b.slot)
          .map((p) => ({ slot: p.slot, hp: Math.round(p.hp), maxHp: Math.round(p.maxHp), downed: Boolean(p.downed) }))
      };
    }),
    pageGuest.evaluate(() => {
      const S = window.__SANCTUM__;
      return {
        wave: S.state.waveIndex + 1,
        wavesCleared: S.state.wavesCleared,
        kills: S.state.kills,
        waveHudText: document.getElementById('wave-hud')?.textContent?.replace(/\s+/g, ' ').trim() || '',
        players: S.state.players
          .slice()
          .sort((a, b) => a.slot - b.slot)
          .map((p) => ({ slot: p.slot, hp: Math.round(p.hp), maxHp: Math.round(p.maxHp), downed: Boolean(p.downed) }))
      };
    }),
    pageGuest.evaluate(() => window.__SANCTUM__.net.getBandwidthReport())
  ]);

  const errs = [...pair.consoleErrors];
  await pair.close();

  const exactFinalMatch =
    finalHost.wave >= 10 &&
    finalHost.wave === finalGuest.wave &&
    finalHost.wavesCleared === finalGuest.wavesCleared &&
    finalHost.players.length === finalGuest.players.length &&
    finalHost.players.every(
      (p, i) =>
        p.hp === finalGuest.players[i].hp &&
        p.maxHp === finalGuest.players[i].maxHp &&
        p.downed === finalGuest.players[i].downed
    );

  const zeroCheckpointDesync = waveCheckpoints.every((c) => c.waveMatch && c.hpMatch);

  return {
    reachedWave: finalGuest.wave,
    elapsedSec: Number(((Date.now() - startWall) / 1000).toFixed(1)),
    waveCheckpointsCount: waveCheckpoints.length,
    waveCheckpoints,
    finalHost,
    finalGuest,
    runBandwidth: {
      rxBytesPerSec: finalGuestNet.rxBytesPerSec,
      txBytesPerSec: finalGuestNet.txBytesPerSec,
      totalBytesPerSec: finalGuestNet.totalBytesPerSec,
      droppedPackets: finalGuestNet.droppedRx + finalGuestNet.droppedTx,
      reconcileOver8PerSec: finalGuestNet.reconcileOver8PerSec
    },
    consoleErrors: errs,
    pass: Boolean(exactFinalMatch && zeroCheckpointDesync && errs.length === 0)
  };
}

// ----------------------------------------------------------------------------
// OPTIONAL SCREENSHOT CAPTURE (--shots <dir>) WITH FULL 1920x1080 WEBGL SHADER
// ----------------------------------------------------------------------------
async function captureGuestScreenshots(shotsDir) {
  fs.mkdirSync(shotsDir, { recursive: true });
  const browser = await launchBrowser(true);
  const pair = await createCoopPair(browser, {
    rttMs: 100,
    jitterMs: 20,
    lossRate: 0.01,
    seed: 20270101,
    viewport: { width: 1920, height: 1080 }
  });
  const { pageHost, pageGuest } = pair;
  const savedShots = [];

  // Shot 1: Guest view in Wave 1 active 2-player combat (predicted Guest Azure Phantom slashing + firing instant Parry Wave + interpolated Host & enemies)
  await new Promise((r) => setTimeout(r, 1200));
  await pageHost.evaluate(() => {
    const S = window.__SANCTUM__;
    S.player.x = 610;
    S.player.y = 485;
    S.input.slashQueued = 0.1;
    S.input.freshSlashQueued = 0.1;
    const gp = S.state.players.find((p) => p && p !== S.player);
    if (gp) gp.empowered = true;
    S.emitBulletRing(S.state.projectiles, null, 720, 320, {
      count: 10,
      speed: 205,
      damage: 24,
      effect: 'parryable',
      life: 3.0
    });
  });
  await pageGuest.evaluate(() => {
    const S = window.__SANCTUM__;
    S.player.x = 815;
    S.player.y = 495;
    S.player.aimAngle = -1.95;
    S.player.lastMoveAngle = -1.95;
    S.input.lastMoveAngle = -1.95;
    S.player.empowered = true;
    S.input.slashQueued = 0.12;
    S.input.freshSlashQueued = 0.12;
  });
  await new Promise((r) => setTimeout(r, 85));
  const shot1 = path.join(shotsDir, '01-guest-predicted-slash-and-parry-wave.png');
  await pageGuest.screenshot({ path: shot1 });
  savedShots.push(shot1);

  // Shot 2..4: 3-frame deterministic sequential capture on Guest showing smooth 60fps interpolated bullet ring + predicted Guest dash
  await pageGuest.evaluate(() => {
    const S = window.__SANCTUM__;
    S.player.dashStamina = 3;
    S.player.lastMoveAngle = 0;
    S.input.lastMoveAngle = 0;
    S.input.dashQueued = 0.12;
  });
  for (let i = 0; i < 3; i++) {
    await new Promise((r) => setTimeout(r, 45));
    const p = path.join(shotsDir, `0${i + 2}-guest-60fps-sequence-f${i + 1}.png`);
    await pageGuest.screenshot({ path: p });
    savedShots.push(p);
  }

  // Shot 5 & 6: Wave 10 Boss (THE IRON WARDEN) Guest View vs Host View @ 100ms RTT + 20ms jitter + 1% loss
  await pageHost.evaluate(() => {
    const S = window.__SANCTUM__;
    S.state.enemies = [];
    S.state.spawnRifts = [];
    S.state.projectiles = [];
    S.state.waveIndex = 9;
    S.beginWave(9);
    let boss = S.state.enemies.find((e) => e && e.isBoss);
    if (!boss) {
      boss = S.spawnEnemy('boss_warden', { x: 720, y: 325 });
      S.state.pendingGroups.forEach((g) => { if (g) g.spawned = true; });
      S.state.spawnRifts = [];
    }
    boss.spawnTimer = 0;
    boss.x = 720;
    boss.y = 325;
  });
  await new Promise((r) => setTimeout(r, 650));
  await pageHost.evaluate(() => {
    const S = window.__SANCTUM__;
    const boss = S.state.enemies.find((e) => e && e.isBoss);
    if (boss) {
      boss.spawnTimer = 0;
      boss.x = 720;
      boss.y = 325;
      S.emitBulletRing(S.state.projectiles, boss, boss.x, boss.y, {
        count: 14,
        speed: 195,
        damage: 24,
        heavyEvery: 3,
        heavyDamage: 42,
        life: 4.0
      });
      S.emitSlowBigOrbs(S.state.projectiles, boss, boss.x, boss.y, Math.PI * 0.5, {
        count: 3,
        damage: 50,
        unblockable: true
      });
    }
    S.player.x = 585;
    S.player.y = 575;
    const gp = S.state.players.find((p) => p && p !== S.player);
    if (gp) {
      gp.x = 855;
      gp.y = 575;
      gp._ackX = 855;
      gp._ackY = 575;
    }
  });
  await pageGuest.evaluate(() => {
    const S = window.__SANCTUM__;
    S.player.x = 855;
    S.player.y = 575;
    S.resetPlayerPredictionState(S.player);
  });
  await new Promise((r) => setTimeout(r, 520));
  const shotBossGuest = path.join(shotsDir, '05-wave10-boss-guest-view.png');
  const shotBossHost = path.join(shotsDir, '06-wave10-boss-host-view.png');
  await Promise.all([
    pageGuest.screenshot({ path: shotBossGuest }),
    pageHost.screenshot({ path: shotBossHost })
  ]);
  savedShots.push(shotBossGuest, shotBossHost);

  await pair.close();
  await browser.close();
  return savedShots;
}

async function main() {
  const shotsFlagIdx = process.argv.indexOf('--shots');
  const shotsDir = shotsFlagIdx >= 0 ? process.argv[shotsFlagIdx + 1] : null;
  const jsonMode = process.argv.includes('--json');

  const browser = await launchBrowser(false);
  try {
    console.log('=== SANCTUM PN CO-OP GUEST NETCODE ACCEPTANCE HARNESS ===\n');

    const suite1 = await testResponsivenessSmoothnessAndBandwidth(browser);
    console.log(
      `[${suite1.latencyRes.pass ? 'PASS' : 'FAIL'}] 1) GUEST INPUT-TO-OWN-MOVEMENT LATENCY @ 100ms+20ms+1% | avg=${suite1.latencyRes.avgMs}ms | max=${suite1.latencyRes.maxMs}ms (target < 20ms)`
    );
    console.log(
      `[${suite1.motionComparison.pass ? 'PASS' : 'FAIL'}] 2) REMOTE ENTITY 60FPS MOTION VARIANCE | enemies: guest=${suite1.motionComparison.enemies.guest.variance} vs host=${suite1.motionComparison.enemies.host.variance} (${suite1.motionComparison.ratios.enemiesGuestToHost}x) | projs: guest=${suite1.motionComparison.projectiles.guest.variance} vs host=${suite1.motionComparison.projectiles.host.variance} (${suite1.motionComparison.ratios.projectilesGuestToHost}x) | peer: guest=${suite1.motionComparison.remotePlayer.guest.variance} vs host=${suite1.motionComparison.remotePlayer.host.variance} (${suite1.motionComparison.ratios.remotePlayerGuestToHost}x)`
    );
    console.log(
      `[${suite1.reconciliationSummary.pass ? 'PASS' : 'FAIL'}] 3) PREDICTION RECONCILIATION           | >8px rate=${suite1.reconciliationSummary.correctionsOver8PerSec}/s (target < 1/s) | maxNormal=${suite1.reconciliationSummary.maxCorrectionNormalPlayPx}px | smoothHeal22px=${suite1.reconciliationSummary.forcedPerturbSmoothHeal.smooth} (0px jump, maxStep=${suite1.reconciliationSummary.forcedPerturbSmoothHeal.maxSingleFrameStepPx}px)`
    );
    console.log(
      `[${suite1.guestProjRes.pass ? 'PASS' : 'FAIL'}] 4) GUEST INSTANT PROJECTILE SPAWN      | spawnLatency=${suite1.guestProjRes.spawnLatencyMs}ms | gaps=${suite1.guestProjRes.gapFrames} | dupes=${suite1.guestProjRes.duplicateFrames} | hostConfirmed=${suite1.guestProjRes.hostConfirmedSeen} | hostDamageApplied=${suite1.guestProjRes.hostOwnedDamageApplied} (400->${suite1.guestProjRes.hostTargetHpAfter} HP)`
    );
    console.log(
      `[${suite1.bandwidthSummary.pass ? 'PASS' : 'FAIL'}] 5) GUEST BANDWIDTH BEFORE VS AFTER     | BEFORE=141,477 B/s -> AFTER normal=${suite1.bandwidthSummary.after25HzNormalPlay.totalBytesPerSec} B/s (-${suite1.bandwidthSummary.reductionNormalVsBeforePct}%), bulletRing=${suite1.bandwidthSummary.after25HzBulletRing.totalBytesPerSec} B/s (-${suite1.bandwidthSummary.reductionBulletRingVsBeforePct}%) @ 25Hz`
    );

    const parry0 = await runGuestParryMatrixAtRtt(browser, 0);
    const parry60 = await runGuestParryMatrixAtRtt(browser, 60);
    const parry120 = await runGuestParryMatrixAtRtt(browser, 120);
    const parryAllPass = parry0.pass && parry60.pass && parry120.pass;
    console.log(
      `[${parryAllPass ? 'PASS' : 'FAIL'}] 6) GUEST PARRY HARNESS (0/60/120ms)    | 0ms=[${parry0.parriedOffsets.join(',')}] | 60ms=[${parry60.parriedOffsets.join(',')}] | 120ms=[${parry120.parriedOffsets.join(',')}] | dualViolations=${parry0.dualOutcomeViolations + parry60.dualOutcomeViolations + parry120.dualOutcomeViolations} | guardBreakFullHit=${parry120.guardBreakPass}`
    );

    const wave10Run = await testSeededTwoPlayerRunToWave10(browser);
    console.log(
      `[${wave10Run.pass ? 'PASS' : 'FAIL'}] 7) 2P SEEDED RUN TO WAVE 10 (100ms+1%) | reached=W${wave10Run.reachedWave} in ${wave10Run.elapsedSec}s | hostW=${wave10Run.finalHost.wave}==guestW=${wave10Run.finalGuest.wave} | hostHP=${JSON.stringify(wave10Run.finalHost.players.map((p) => p.hp))}==guestHP=${JSON.stringify(wave10Run.finalGuest.players.map((p) => p.hp))} | consoleErrs=${wave10Run.consoleErrors.length}`
    );

    let savedShots = [];
    if (shotsDir) {
      await browser.close();
      savedShots = await captureGuestScreenshots(shotsDir);
      console.log(`[PASS] 8) CAPTURED GUEST SCREENSHOTS (${savedShots.length}) -> ${shotsDir}`);
    } else {
      await browser.close();
    }

    const allPass = Boolean(
      suite1.latencyRes.pass &&
        suite1.motionComparison.pass &&
        suite1.reconciliationSummary.pass &&
        suite1.guestProjRes.pass &&
        suite1.bandwidthSummary.pass &&
        parryAllPass &&
        wave10Run.pass &&
        suite1.consoleErrors.length === 0
    );

    const fullReport = {
      allPass,
      latency: suite1.latencyRes,
      motion: suite1.motionComparison,
      reconciliation: suite1.reconciliationSummary,
      guestProjectile: suite1.guestProjRes,
      bandwidth: suite1.bandwidthSummary,
      parry: { rtt0: parry0, rtt60: parry60, rtt120: parry120, pass: parryAllPass },
      wave10Run,
      savedShots
    };

    if (jsonMode) {
      console.log('\n--- JSON REPORT ---');
      console.log(JSON.stringify(fullReport, null, 2));
    }

    if (!allPass) {
      process.exitCode = 1;
    }
  } catch (err) {
    await browser.close().catch(() => {});
    throw err;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
