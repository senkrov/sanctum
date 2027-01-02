/* ============================================================================
 * SANCTUM (v1.0.0) — 1–4 Player 2D Pixel-Art Dark Fantasy Endless Arena
 * Zero-dependency HTML5 Canvas + Lossless Pixel Sprite Sheet + Procedural Audio
 * Features:
 *  - Crisp integer-locked pixel rendering (zero JPEG noise or EPX warping)
 *  - Stationary precision swings (zero forward self-lunge) + weight-based enemy knockback
 *  - Movement-direction character facing (snaps to attack direction while attacking)
 *  - Endless Survival across 5 rotating Sanctums, 12 Foes, 5 Wardens & 5 Sanctum Bosses
 *  - Timed battlefield sustain drops, Warden Blood Vials, and Crimson Mastery Hearts
 *  - Hybrid controls: Laptop Keyboard-Only, Mouse & Keyboard, Mobile Multi-Touch
 * ============================================================================ */
import { createTitleGateRenderer } from './title-gate.js';
import {
  STATUS_EFFECT_CONFIG,
  setProjectileCacheDpr,
  updateProjectileTrail,
  resetProjectileTrail,
  drawProjectileSprite,
  drawMortarSprite,
  drawPixelMortarTelegraph,
  drawPixelEmberZone,
  triggerProjectileSpawnPuff,
  triggerProjectileImpact,
  updateAndDrawProjectileDecals,
  getProjectileSparkColor,
  getProjectileLightRgb,
  resolveProjectileEffect,
  resolveProjectileShape,
  resolveProjectileSizeTier,
  resolveProjectileMoveType,
  isProjectileParryable,
  isProjectileUnblockable,
  stepProjectileMotion,
  applyPlayerStatusEffect,
  tickPlayerStatusEffects,
  getPlayerSlowMult,
  clearPlayerStatusEffects,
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
} from './projectiles.js';
import { MusicEngine, computeLowHealthAudioCurve, DEFAULT_SOUNDPACK_ID } from './music.js';
import { SoundEngine } from './sfx.js';
import {
  ENEMY_IDS,
  WARDEN_IDS,
  BOSS_IDS,
  ENEMY_ROLES,
  MELEE_ATTACK_TYPES,
  getEnemyRole,
  getMeleeAttackShape,
  isEntityInMeleeAttackShape,
  ARCHETYPE_DEFS,
  PICKUP_DEFS,
  ARENA_POPUP_REGEX,
  REVIVE_RING_RADIUS,
  assertValidArenaPopupText,
  normalizeCtx,
  SquadDirector,
  getSquadDirector,
  getActivePartyPlayers,
  getLivingPlayers,
  dropAggroOnPlayer,
  isFullPartyWipe,
  updateDownedPlayersAndRevives,
  respawnDownedPlayersOnWaveClear,
  isPickupOwnerTagged,
  canPlayerCollectPickup,
  moveAndSlideEntity,
  resolveArenaBoundsAndPillars as resolveArenaBoundsAndPillarsModule,
  hasLineOfSight,
  isEntityInCone,
  isEntityInOrientedBox,
  isEntityInRing,
  isEntityInCircle,
  spawnEnemy as spawnEnemyFromModule,
  spawnSustainPickup,
  collectSustainPickup,
  autoCollectPersistentDrops,
  evaluateEnemyDamageModifiers,
  BOSS_PER_HIT_CAP_FRAC,
  BOSS_INVULN_DURATION,
  computeBossPartyHpScale,
  getBossPhaseThresholds,
  computeBossThresholdHps,
  getBossPerHitCap,
  isBossInvulnerable,
  triggerBossImmuneFeedback,
  checkAndTriggerBossPhaseTransition,
  seedEnemyRng,
  handleEnemyDeathEffects,
  updateEnemiesSystem,
  drawEnemyTelegraphs,
  drawEnemyExtraVfx,
  getEnemySpriteFrame,
  getBossSpriteDescriptor
} from './enemies.js';
import {
  ARENA_LAYOUTS,
  ARCHETYPE_UNLOCK_WAVES,
  ELITE_UNLOCK_WAVE,
  getArenaLayoutForWave,
  getBloodMoonCycleForWave,
  applyArenaLayoutForWave,
  computeWaveHpMult,
  createWaveSeededRng,
  buildWaveDefinition,
  buildWaveForIndex,
  summarizeWaveRoleMix,
  countWaveDefinitionHostiles,
  pickGateSpawnPosition,
  handleWaveClearTransition
} from './waves.js';
import {
  PLAYER_PALETTES,
  INTERP_BUFFER_MS,
  parseNetSimFromUrl,
  getPaletteForSlot,
  sanitizeCallsign,
  normalizeRoomCode,
  parseRoomCodeFromUrl,
  buildShareableRoomUrl,
  resetPlayerPredictionState,
  reconcileLocalPlayerPosition,
  stepLocalPlayerReconciliation,
  serializeLocalPlayerState,
  applyRemotePeerState,
  interpolateRemotePeer,
  serializeWorldSnapshot,
  encodeDeltaWorldSnapshot,
  decodeDeltaWorldSnapshot,
  interpolateWorldEntities,
  CoopNetClient
} from './net.js';

  // --------------------------------------------------------------------------
  // 1. MATH & STORAGE HELPERS
  // --------------------------------------------------------------------------
  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const round1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
  const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const round3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
  const normAngle = (a) => {
    while (a > Math.PI) a -= TAU;
    while (a < -Math.PI) a += TAU;
    return a;
  };

  function hexToRgbTuple(hex) {
    const clean = String(hex || '#000000').replace('#', '');
    const full =
      clean.length === 3
        ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
        : clean;
    const num = parseInt(full, 16) || 0;
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }

  const PLAYER_CLOAK_SOURCE_RGB = [
    { key: 'cloakHi', rgb: [242, 32, 56] },     // #f22038
    { key: 'cloakMid', rgb: [184, 18, 38] },    // #b81226
    { key: 'cloakShadow', rgb: [112, 10, 24] }, // #700a18
    { key: 'cloakDeep', rgb: [58, 6, 14] },     // #3a060e
    { key: 'belt', rgb: [118, 44, 48] }         // #762c30
  ];

  const PLAYER_SPRITE_GROUPS = [
    'player_idle',
    'player_run',
    'player_slash1',
    'player_slash2',
    'player_slash3',
    'player_slash_fore',
    'player_slash_back',
    'player_iaijutsu',
    'player_dash',
    'player_parry',
    'player_downed'
  ];

  function safeGetStorage(key, fallback = '') {
    try {
      const val = window.localStorage ? window.localStorage.getItem(key) : null;
      return val !== null ? val : fallback;
    } catch {
      return fallback;
    }
  }

  function safeSetStorage(key, val) {
    try {
      if (window.localStorage) window.localStorage.setItem(key, String(val));
    } catch {
      // Ignore private browsing / quota errors
    }
  }

  function formatRunTime(ms) {
    const clamped = Math.max(0, Math.round(ms));
    const totalTenths = Math.floor(clamped / 100);
    const tenths = totalTenths % 10;
    const totalSec = Math.floor(totalTenths / 10);
    const sec = totalSec % 60;
    const min = Math.floor(totalSec / 60);
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${tenths}`;
  }

  function generateRunToken() {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
    const bytes = new Uint8Array(24);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    let token = 'snc_';
    for (let i = 0; i < bytes.length; i++) {
      token += alphabet[bytes[i] & 63];
    }
    return token;
  }

  // --------------------------------------------------------------------------
  // 2. LOSSLESS PIXEL SPRITE SHEET LOADER (public/assets/sprites.png 256x832)
  // --------------------------------------------------------------------------
  const SHEET_LAYOUT = {
    player_idle:   { y: 0,   size: 32, start: 0, count: 4 },
    player_run:    { y: 32,  size: 32, start: 0, count: 6 },
    player_slash1: { y: 64,  size: 32, start: 0, count: 4 },
    player_slash2: { y: 96,  size: 32, start: 0, count: 4 },
    player_slash3: { y: 128, size: 32, start: 0, count: 4 },
    player_dash:   { y: 160, size: 32, start: 0, count: 3 },
    player_parry:  { y: 160, size: 32, start: 3, count: 2 },

    enemy_ghoul:   { y: 192, size: 32, start: 0, count: 6 },
    enemy_knight:  { y: 224, size: 32, start: 0, count: 6 },
    enemy_acolyte: { y: 256, size: 32, start: 0, count: 6 },
    enemy_bomber:  { y: 288, size: 32, start: 0, count: 6 },
    enemy_wraith:  { y: 320, size: 32, start: 0, count: 6 },

    vfx_slash_light: { y: 352, size: 32, start: 0, count: 3 },
    vfx_slash_heavy: { y: 352, size: 32, start: 3, count: 3 },
    vfx_thrust:      { y: 352, size: 32, start: 6, count: 2 },
    vfx_wave_cyan:   { y: 384, size: 32, start: 0, count: 2 },
    vfx_orb:         { y: 384, size: 32, start: 2, count: 2 },
    vfx_flask:       { y: 384, size: 32, start: 4, count: 2 },
    vfx_boss_wave:   { y: 384, size: 32, start: 6, count: 2 },

    boss_idle:    { y: 416, size: 64, start: 0, count: 4 },
    boss_sweep:   { y: 480, size: 64, start: 0, count: 2 },
    boss_smash:   { y: 480, size: 64, start: 2, count: 2 },
    boss_leap:    { y: 544, size: 64, start: 0, count: 2 },
    boss_stagger: { y: 544, size: 64, start: 2, count: 1 },

    pickups:        { y: 608, size: 32, start: 0, count: 7 },
    boss_warden:    { y: 640, size: 64, start: 0, count: 4 },
    boss_archon:    { y: 704, size: 64, start: 0, count: 4 },
    boss_twinblade: { y: 768, size: 64, start: 0, count: 4 }
  };

  class PixelAtlas {
    constructor() {
      this.frames = {};
      this.tinted = {};
      this.playerPalettes = [{}, {}, {}, {}];
      this.playerDashTints = [[], [], [], []];
      this.loaded = false;
    }

    load(src) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          this.sliceAll(img);
          this.loaded = true;
          resolve(this);
        };
        img.onerror = (err) => reject(err);
        img.src = src;
      });
    }

    registerProceduralGroup(groupName, canvasArray) {
      this.frames[groupName] = [];
      this.tinted[groupName] = { white: [], crimson: [], cyan: [], violet: [], gold: [] };
      for (const cell of canvasArray) {
        this.frames[groupName].push(cell);
        this.tinted[groupName].white.push(this.makeSilhouette(cell, '#ffffff', 0.92));
        this.tinted[groupName].crimson.push(this.makeSilhouette(cell, '#e02443', 0.72));
        this.tinted[groupName].cyan.push(this.makeSilhouette(cell, '#7df4ff', 0.88));
        this.tinted[groupName].violet.push(this.makeSilhouette(cell, '#c79bff', 0.84));
        this.tinted[groupName].gold.push(this.makeSilhouette(cell, '#f4cc7a', 0.86));
      }
      return canvasArray;
    }

    createPixelSprite(size, drawFn) {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;

      const grid = new Uint8Array(size * size);
      const ops = [];

      const px = (x, y, w, h, col, outlined = true) => {
        const ix = Math.round(x);
        const iy = Math.round(y);
        const iw = Math.round(w);
        const ih = Math.round(h);
        if (iw <= 0 || ih <= 0) return;
        const x0 = Math.max(0, ix);
        const y0 = Math.max(0, iy);
        const x1 = Math.min(size, ix + iw);
        const y1 = Math.min(size, iy + ih);
        if (x1 <= x0 || y1 <= y0) return;
        ops.push([x0, y0, x1 - x0, y1 - y0, col]);
        if (outlined && col !== '#07040b') {
          for (let yy = y0; yy < y1; yy++) {
            const row = yy * size;
            for (let xx = x0; xx < x1; xx++) {
              grid[row + xx] = 1;
            }
          }
        }
      };

      const line = (x0, y0, x1, y1, thick, col, outlined = true) => {
        let ax = Math.round(x0);
        let ay = Math.round(y0);
        const bx = Math.round(x1);
        const by = Math.round(y1);
        const dx = Math.abs(bx - ax);
        const dy = Math.abs(by - ay);
        const sx = ax < bx ? 1 : -1;
        const sy = ay < by ? 1 : -1;
        let err = dx - dy;
        const off = Math.floor((thick - 1) * 0.5);
        while (true) {
          px(ax - off, ay - off, thick, thick, col, outlined);
          if (ax === bx && ay === by) break;
          const e2 = err * 2;
          if (e2 > -dy) {
            err -= dy;
            ax += sx;
          }
          if (e2 < dx) {
            err += dx;
            ay += sy;
          }
        }
      };

      drawFn(px, line);

      // Crisp 1px #07040b exterior dark pixel outline
      g.fillStyle = '#07040b';
      for (let y = 0; y < size; y++) {
        const row = y * size;
        for (let x = 0; x < size; x++) {
          if (grid[row + x]) continue;
          if (
            (x > 0 && grid[row + x - 1]) ||
            (x + 1 < size && grid[row + x + 1]) ||
            (y > 0 && grid[row - size + x]) ||
            (y + 1 < size && grid[row + size + x])
          ) {
            g.fillRect(x, y, 1, 1);
          }
        }
      }

      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        g.fillStyle = op[4];
        g.fillRect(op[0], op[1], op[2], op[3]);
      }

      return c;
    }

    sliceAll(img) {
      for (const [group, def] of Object.entries(SHEET_LAYOUT)) {
        this.frames[group] = [];
        this.tinted[group] = { white: [], crimson: [], cyan: [], violet: [], gold: [] };

        for (let i = 0; i < def.count; i++) {
          const sx = (def.start + i) * def.size;
          const sy = def.y;
          const cell = document.createElement('canvas');
          cell.width = def.size;
          cell.height = def.size;
          const cctx = cell.getContext('2d');
          cctx.imageSmoothingEnabled = false;
          cctx.drawImage(img, sx, sy, def.size, def.size, 0, 0, def.size, def.size);

          this.frames[group].push(cell);
          this.tinted[group].white.push(this.makeSilhouette(cell, '#ffffff', 0.92));
          this.tinted[group].crimson.push(this.makeSilhouette(cell, '#e02443', 0.72));
          this.tinted[group].cyan.push(this.makeSilhouette(cell, '#7df4ff', 0.88));
          this.tinted[group].violet.push(this.makeSilhouette(cell, '#c79bff', 0.84));
          this.tinted[group].gold.push(this.makeSilhouette(cell, '#f4cc7a', 0.86));
        }
      }

      // A. 7 Role-Coded 32x32 Regular Enemy Archetypes (6 frames each: 0..3 walk, 4 windup, 5 strike)
      this.registerProceduralGroup('enemy_shieldbearer', this.makeShieldbearerStrip());
      this.registerProceduralGroup('enemy_crossbow', this.makeCrossbowStrip());
      this.registerProceduralGroup('enemy_flagellant', this.makeFlagellantStrip());
      this.registerProceduralGroup('enemy_chanter', this.makeChanterStrip());
      this.registerProceduralGroup('enemy_lancer', this.makeLancerStrip());
      this.registerProceduralGroup('enemy_censer', this.makeCenserStrip());
      this.registerProceduralGroup('enemy_executioner', this.makeExecutionerStrip());

      // B. 2 Chunky Pixel-Art Red Health Flask Sprites (Small Potion +25 HP, Large Potion Full HP)
      const smallPotSprite = this.makeSmallPotionSprite();
      const largePotSprite = this.makeLargePotionSprite();
      this.registerProceduralGroup('health_drops', [smallPotSprite, largePotSprite]);
      this.registerProceduralGroup('drop_small_potion', [smallPotSprite]);
      this.registerProceduralGroup('drop_large_potion', [largePotSprite]);
      this.registerProceduralGroup('elite_crown', this.makeEliteCrownFrames());

      // C. 5 Mid-Boss Wardens + 5th Major Boss (64x64, 4 frames each: 0..1 idle/walk, 2 windup, 3 strike)
      this.registerProceduralGroup('midboss_gatekeeper', this.makeMidbossGatekeeperStrip());
      this.registerProceduralGroup('midboss_prior', this.makeMidbossPriorStrip());
      this.registerProceduralGroup('midboss_sentinels', this.makeMidbossSentinelsStrip());
      this.registerProceduralGroup('midboss_inquisitor', this.makeMidbossInquisitorStrip());
      this.registerProceduralGroup('midboss_crimson_hand', this.makeMidbossCrimsonHandStrip());
      this.registerProceduralGroup('boss_sovereign', this.makeBossSovereignStrip());

      // D. Dynamic 5-Frame Forehand/Backhand Combo Strips, Iaijutsu Stances, DOWNED Knight & 4-Slot Co-op Cloak Palettes
      this.registerProceduralGroup('player_slash_fore', this.makePlayerSlashForeStrip());
      this.registerProceduralGroup('player_slash_back', this.makePlayerSlashBackStrip());
      this.registerProceduralGroup('player_iaijutsu', this.makePlayerIaijutsuStrip());
      this.registerProceduralGroup('player_downed', this.makePlayerDownedStrip());
      this.bakePlayerPalettes();
    }

    // ------------------------------------------------------------------------
    // A. 7 NEW REGULAR ARCHETYPES (32x32, feet-anchored at (16, 28))
    // ------------------------------------------------------------------------

    // 1. Ossuary Bulwark — Broad bone-tower greatshield + spiked iron mace
    makeShieldbearerStrip() {
      const frames = [];
      for (let f = 0; f < 6; f++) {
        frames.push(
          this.createPixelSprite(32, (px) => {
            const isWind = f === 4;
            const isStrike = f === 5;
            const bob = f < 4 ? (f % 2 === 1 ? -1 : 0) : 0;
            const stepL = f < 4 ? [-1, -2, 0, 1][f] : isWind ? -2 : 1;
            const stepR = f < 4 ? [1, 2, 0, -1][f] : isWind ? 0 : 4;
            const bodyX = isWind ? 11 : isStrike ? 14 : 12;

            // Heavy iron greaves & boots (feet anchored on y=27 -> outline y=28)
            px(bodyX + stepL, 22, 3, 5, '#2b3242');
            px(bodyX + stepL, 25, 4, 3, '#4a5568');
            px(bodyX + 4 + stepR, 22, 3, 5, '#394256');
            px(bodyX + 4 + stepR, 25, 4, 3, '#64728c');

            // Rear spiked iron mace
            if (isWind) {
              // Frame 4: Mace raised high overhead behind shield
              px(8, 9, 2, 7, '#785636');
              px(6, 3, 6, 6, '#8d99ae');
              px(7, 4, 4, 4, '#cfd8e6');
              px(8, 1, 2, 2, '#ffffff');
              px(4, 5, 2, 2, '#ffffff');
              px(12, 5, 2, 2, '#dce5f2');
              px(9, 13, 3, 3, '#4a5568');
            } else if (isStrike) {
              // Frame 5: Mace swinging forward over lunging tower shield
              px(16, 8, 5, 2, '#785636');
              px(20, 4, 6, 6, '#8d99ae');
              px(21, 5, 4, 4, '#dce5f2');
              px(22, 2, 2, 2, '#ffffff');
              px(26, 6, 2, 2, '#ffffff');
            } else {
              const my = 14 + bob + (f === 1 ? -1 : f === 3 ? 1 : 0);
              px(7, my + 2, 4, 2, '#785636');
              px(5, my, 4, 5, '#8d99ae');
              px(6, my + 1, 2, 3, '#cfd8e6');
              px(4, my + 2, 1, 1, '#dce5f2');
              px(6, my - 1, 2, 1, '#dce5f2');
            }

            // Heavy dark armor torso & tassets
            px(bodyX, 12 + bob, 7, 11, '#222836');
            px(bodyX + 1, 13 + bob, 5, 8, '#394256');
            px(bodyX, 11 + bob, 4, 4, '#4a5568');

            // Domed iron-bone helm & narrow #ff3558 visor slit
            const hx = bodyX + 1;
            const hy = 6 + bob;
            px(hx, hy, 6, 6, '#4a5568');
            px(hx + 1, hy, 4, 2, '#cfc0a6');
            px(hx + 2, hy, 2, 1, '#efe5d2');
            px(hx + 2, hy + 3, 4, 2, '#07040b');
            px(hx + 3, hy + 3, 3, 1, isWind ? '#ffffff' : '#ff3558');
            if (isWind) px(hx + 2, hy + 4, 4, 1, '#ff3558');

            // Broad Bone-Tower Greatshield covering front profile
            const sx = isWind ? 15 : isStrike ? 21 : 18;
            const sy = (isWind ? 9 : isStrike ? 8 : 8) + bob;
            const sh = 27 - sy + 1;
            px(sx - 1, sy + 1, 1, sh - 2, '#07040b');
            // Iron rim & corner studs
            px(sx, sy, 8, sh, '#4a5568');
            px(sx + 1, sy, 6, 2, '#728094');
            px(sx + 1, sy + sh - 2, 6, 2, '#343c4d');
            // Carved bone plates
            px(sx + 1, sy + 2, 6, sh - 4, '#cfc0a6');
            px(sx + 2, sy + 2, 5, sh - 5, '#efe5d2');
            px(sx + 5, sy + 2, 2, sh - 5, isWind || isStrike ? '#ffffff' : '#fff7e8');
            // Carved ossuary skull/cross motif & iron studs
            px(sx + 3, sy + 5, 3, 4, '#b5a284');
            px(sx + 3, sy + 6, 1, 1, '#07040b');
            px(sx + 5, sy + 6, 1, 1, '#07040b');
            px(sx + 4, sy + 10, 1, 5, '#8c7a5e');
            px(sx, sy + 3, 1, 2, '#8d99ae');
            px(sx, sy + sh - 5, 1, 2, '#8d99ae');
            if (isStrike) {
              // Forward shield-ram impact edge gleam
              px(sx + 7, sy + 2, 2, sh - 4, '#ffffff');
            }
          })
        );
      }
      return frames;
    }

    // 2. Penitent Marksman — Hunched hooded sniper with heavy oak-and-steel arbalest
    makeCrossbowStrip() {
      const frames = [];
      for (let f = 0; f < 6; f++) {
        frames.push(
          this.createPixelSprite(32, (px) => {
            const isWind = f === 4;
            const isStrike = f === 5;
            const bob = f < 4 ? (f % 2 === 1 ? -1 : 0) : 0;

            if (isWind) {
              // Frame 4: Kneels low aiming sights dead-level with glowing quarrel
              px(10, 24, 4, 4, '#1b1326');
              px(17, 22, 3, 6, '#2b2038');
              px(17, 25, 4, 3, '#3d304d');
              // Hunched cloak & crimson trim
              px(10, 13, 9, 11, '#2b2038');
              px(9, 16, 4, 7, '#1b1326');
              px(10, 21, 9, 2, '#6e1830');
              px(12, 22, 6, 1, '#a82040');
              // Pointed dark cowl lowered to sights
              px(10, 7, 3, 3, '#2b2038');
              px(11, 8, 7, 6, '#2b2038');
              px(14, 10, 4, 4, '#07040b');
              px(16, 11, 2, 1, '#ffe28a');
              // Level heavy oak arbalest + taut drawn steel bow prod
              px(15, 13, 11, 2, '#c89b5e');
              px(15, 15, 9, 1, '#8c6638');
              px(21, 9, 2, 10, '#a3b1c6');
              px(22, 8, 2, 2, '#dce5f2');
              px(22, 18, 2, 2, '#dce5f2');
              px(18, 10, 3, 1, '#cfd8e6');
              px(18, 17, 3, 1, '#cfd8e6');
              // High-contrast blazing quarrel tip
              px(25, 13, 4, 2, '#ff9836');
              px(27, 12, 3, 4, '#ffe28a');
              px(28, 13, 2, 2, '#ffffff');
            } else if (isStrike) {
              // Frame 5: String-snap recoil kick
              px(10, 24, 4, 4, '#1b1326');
              px(17, 22, 3, 6, '#2b2038');
              px(17, 25, 4, 3, '#3d304d');
              px(9, 13, 9, 11, '#2b2038');
              px(8, 15, 4, 8, '#1b1326');
              px(9, 21, 9, 2, '#6e1830');
              px(9, 6, 3, 3, '#2b2038');
              px(10, 7, 7, 6, '#2b2038');
              px(13, 9, 4, 4, '#07040b');
              px(15, 10, 2, 1, '#ff9836');
              // Arbalest kicked upward + limbs snapped forward
              px(14, 12, 6, 2, '#c89b5e');
              px(19, 11, 7, 2, '#c89b5e');
              px(25, 7, 2, 10, '#dce5f2');
              px(26, 6, 2, 2, '#ffffff');
              px(26, 16, 2, 2, '#ffffff');
              px(24, 8, 1, 8, '#ffffff');
              px(28, 10, 2, 3, '#ffe28a');
            } else {
              // Frames 0..3: Hunched stalking walk cycle
              const sL = [-1, -2, 0, 1][f];
              const sR = [1, 2, 0, -1][f];
              const sway = [0, 1, 0, -1][f];
              px(12 + sL, 23, 3, 5, '#1b1326');
              px(16 + sR, 23, 3, 5, '#352845');
              // Cloak & #6e1830 crimson hem
              px(10 - sway, 12 + bob, 9, 11, '#2b2038');
              px(9 - sway, 14 + bob, 3, 8, '#1b1326');
              px(10 - sway, 21 + bob, 9, 2, '#6e1830');
              px(13, 13 + bob, 2, 8, '#6e1830');
              // Pointed hunched sniper cowl
              px(10, 4 + bob, 3, 3, '#2b2038');
              px(11, 6 + bob, 7, 7, '#2b2038');
              px(12, 6 + bob, 4, 2, '#413254');
              px(14, 9 + bob, 4, 4, '#07040b');
              px(16, 10 + bob, 2, 1, '#ff9836');
              // Heavy oak arbalest carried at ready
              px(14, 15 + bob, 10, 2, '#c89b5e');
              px(15, 17 + bob, 7, 1, '#8c6638');
              px(22, 12 + bob, 2, 8, '#a3b1c6');
              px(23, 11 + bob, 2, 2, '#dce5f2');
              px(23, 19 + bob, 2, 2, '#dce5f2');
              px(25, 15 + bob, 3, 2, '#ff9836');
              px(27, 15 + bob, 1, 1, '#ffe28a');
            }
          })
        );
      }
      return frames;
    }

    // 3. Chain Flagellant — Lean crimson-cowled zealot whirling heavy spiked iron flail
    makeFlagellantStrip() {
      const frames = [];
      for (let f = 0; f < 6; f++) {
        frames.push(
          this.createPixelSprite(32, (px, line) => {
            const isWind = f === 4;
            const isStrike = f === 5;
            const bob = f < 4 ? (f % 2 === 1 ? -1 : 0) : 0;

            if (isWind) {
              // Frame 4: Arches back whirling spiked iron flail ball high overhead in wide arc
              px(10, 22, 3, 6, '#261c2e');
              px(16, 22, 3, 6, '#352840');
              px(11, 19, 7, 4, '#261c2e');
              px(12, 19, 5, 2, '#a81834');
              // Scarred torso arched back
              px(11, 12, 6, 7, '#d9c5b8');
              px(11, 13, 2, 5, '#b8a092');
              line(12, 13, 16, 17, 1, '#8f1834');
              px(15, 10, 3, 4, '#d9c5b8');
              // Pointed crimson capirote hood
              px(9, 3, 2, 3, '#a81834');
              px(10, 5, 5, 7, '#a81834');
              px(11, 6, 3, 4, '#e02443');
              px(13, 8, 2, 2, '#07040b');
              px(14, 8, 1, 1, '#ffffff');
              // Wide overhead flail chain arc + gleaming spiked iron ball
              px(17, 8, 2, 3, '#785636');
              line(18, 7, 22, 4, 1, '#8d99ae');
              line(22, 4, 15, 3, 1, '#dce5f2');
              px(9, 2, 5, 5, '#8d99ae');
              px(10, 3, 3, 3, '#dce5f2');
              px(11, 1, 1, 1, '#ffffff');
              px(7, 4, 2, 1, '#ffffff');
              px(14, 4, 2, 1, '#ffffff');
              px(11, 7, 1, 1, '#ffffff');
            } else if (isStrike) {
              // Frame 5: Lunges forward lashing chain horizontally full-width
              px(9, 23, 4, 5, '#261c2e');
              px(18, 22, 4, 6, '#352840');
              px(12, 19, 8, 4, '#261c2e');
              px(13, 19, 6, 2, '#a81834');
              // Forward-leaning scarred torso & extended arm
              px(13, 12, 6, 7, '#d9c5b8');
              line(14, 13, 18, 17, 1, '#8f1834');
              px(19, 13, 3, 2, '#d9c5b8');
              // Pointed crimson hood whipping forward
              px(12, 4, 3, 3, '#a81834');
              px(13, 6, 6, 7, '#a81834');
              px(15, 7, 3, 4, '#e02443');
              px(17, 9, 2, 2, '#07040b');
              px(18, 9, 1, 1, '#ff3558');
              // Horizontal full-width iron chain & spiked flail ball
              px(21, 13, 2, 2, '#785636');
              px(23, 14, 4, 1, '#dce5f2');
              px(24, 15, 2, 1, '#8d99ae');
              px(26, 12, 4, 5, '#8d99ae');
              px(27, 13, 2, 3, '#dce5f2');
              px(28, 10, 1, 2, '#ffffff');
              px(28, 17, 1, 2, '#ffffff');
              px(30, 14, 1, 1, '#ffffff');
            } else {
              // Frames 0..3: Frenzied stride + swinging low flail pendulum
              const sL = [-1, -2, 0, 1][f];
              const sR = [1, 2, 0, -1][f];
              const swingX = [23, 25, 23, 21][f];
              const swingY = [21, 19, 21, 22][f];
              px(12 + sL, 22, 3, 6, '#261c2e');
              px(16 + sR, 22, 3, 6, '#352840');
              px(12, 19 + bob, 7, 4, '#261c2e');
              px(13, 19 + bob, 5, 2, '#a81834');
              // Scarred pale torso
              px(12, 12 + bob, 6, 7, '#d9c5b8');
              px(12, 13 + bob, 2, 5, '#b8a092');
              line(13, 13 + bob, 17, 17 + bob, 1, '#8f1834');
              px(18, 14 + bob, 2, 3, '#d9c5b8');
              // Tall pointed crimson capirote hood
              px(12, 2 + bob, 2, 3, '#6e0d22');
              px(12, 4 + bob, 5, 8, '#a81834');
              px(14, 5 + bob, 3, 5, '#e02443');
              px(15, 8 + bob, 2, 2, '#07040b');
              px(16, 8 + bob, 1, 1, '#ff8fa3');
              // Iron flail handle, chain & spiked ball
              px(19, 15 + bob, 2, 2, '#785636');
              line(20, 16 + bob, swingX + 1, swingY, 1, '#8d99ae');
              px(swingX, swingY, 4, 4, '#8d99ae');
              px(swingX + 1, swingY + 1, 2, 2, '#dce5f2');
              px(swingX + 1, swingY - 1, 1, 1, '#dce5f2');
              px(swingX + 4, swingY + 1, 1, 1, '#dce5f2');
            }
          })
        );
      }
      return frames;
    }

    // 4. Blood Chanter — Tall liturgical blood-priest with gold stole, halo-collar & chalice staff
    makeChanterStrip() {
      const frames = [];
      for (let f = 0; f < 6; f++) {
        frames.push(
          this.createPixelSprite(32, (px) => {
            const isWind = f === 4;
            const isStrike = f === 5;
            const bob = f < 4 ? (f % 2 === 1 ? -1 : 0) : isStrike ? -1 : 0;
            const sway = f < 4 ? [0, 1, 0, -1][f] : 0;

            // Layered floor-length #5e0f24 liturgical robes (base at y=27 -> outline y=28)
            px(11, 25, 9, 3, '#3b0816');
            px(11 - (isWind || isStrike ? 1 : 0), 13 + bob, 9 + (isWind || isStrike ? 2 : 0), 14 - bob, '#5e0f24');
            px(12 + sway, 14 + bob, 7, 12 - bob, '#7d1430');
            // Gold liturgical stole down front
            px(15, 13 + bob, 3, 13 - bob, '#c89b5e');
            px(16, 13 + bob, 2, 13 - bob, isWind || isStrike ? '#fff2b8' : '#f4cc7a');

            // Gold halo-collar behind head & shoulders
            const haloCol = isWind || isStrike ? '#fff2b8' : '#f4cc7a';
            px(10, 8 + bob, 11, 4, '#c89b5e');
            px(10, 7 + bob, 2, 4, haloCol);
            px(19, 7 + bob, 2, 4, haloCol);
            px(11, 10 + bob, 9, 2, haloCol);

            // Tall blood-priest cowl/mitre
            px(13, 4 + bob, 5, 8, '#5e0f24');
            px(14, 3 + bob, 3, 4, '#8f1938');
            px(15, 4 + bob, 1, 3, haloCol);
            px(14, 8 + bob, 4, 3, '#07040b');
            px(15, 9 + bob, 3, 1, isWind || isStrike ? '#ffffff' : '#ff3558');

            if (isWind || isStrike) {
              // Frames 4 & 5: Uplifted left arm + raised radiant chalice staff channeling crimson energy
              px(8, 9 + bob, 3, 5, '#7d1430');
              px(8, 8 + bob, 2, 2, '#f4cc7a');
              if (isStrike) {
                px(7, 5, 3, 3, '#ff3558');
                px(8, 6, 1, 1, '#ffffff');
              } else {
                px(8, 5, 2, 2, '#ff6b86');
              }

              px(20, 10 + bob, 3, 4, '#7d1430');
              const sx = isStrike ? 24 : 23;
              px(sx, 7, 2, 20, '#c89b5e');
              px(sx, 7, 1, 19, '#fff2b8');
              // Gold chalice cradle
              px(sx - 2, 5, 6, 3, '#f4cc7a');
              px(sx - 1, 6, 4, 1, '#fff2b8');
              // Blazing blood-chalice orb + radiant rays
              px(sx - 2, 2, 6, 4, '#ff3558');
              px(sx - 1, 2, 4, 3, '#ff8fa3');
              px(sx, 3, 2, 2, '#ffffff');
              if (isStrike) {
                px(sx - 4, 3, 2, 2, '#ffe28a');
                px(sx + 4, 3, 2, 2, '#ffe28a');
                px(sx, 1, 2, 1, '#ffffff');
              }
            } else {
              // Frames 0..3: Processional staff carry with pulsing blood-chalice orb
              px(19, 14 + bob, 4, 3, '#7d1430');
              px(23, 9 + bob, 2, 18 - bob, '#c89b5e');
              px(23, 9 + bob, 1, 17 - bob, '#f4cc7a');
              px(21, 7 + bob, 6, 2, '#f4cc7a');
              const pulse = f % 2 === 0;
              px(22, 4 + bob, 4, 3, '#e02443');
              px(22, 5 + bob, 3, 2, '#ff3558');
              px(23, 5 + bob, pulse ? 2 : 1, 1, pulse ? '#ffffff' : '#ff8fa3');
            }
          })
        );
      }
      return frames;
    }

    // 5. Dusk Revenant — Lithe armoured spear-duelist with twin-pronged war-pike
    makeLancerStrip() {
      const frames = [];
      for (let f = 0; f < 6; f++) {
        frames.push(
          this.createPixelSprite(32, (px, line) => {
            const isWind = f === 4;
            const isStrike = f === 5;
            const bob = f < 4 ? (f % 2 === 1 ? -1 : 0) : 0;

            if (isWind) {
              // Frame 4: Coils back low with twin-pronged war-pike drawn horizontally
              px(4, 12, 8, 8, '#211936');
              px(5, 11, 7, 7, '#352a4f');
              px(9, 22, 3, 6, '#7b8ba3');
              px(16, 22, 3, 6, '#b8c7dc');
              px(11, 13, 6, 9, '#7b8ba3');
              px(12, 13, 5, 7, '#b8c7dc');
              px(13, 14, 3, 3, '#dce8f8');
              // Visored sallet helm
              px(12, 8, 6, 5, '#b8c7dc');
              px(13, 8, 4, 2, '#dce8f8');
              px(15, 10, 3, 2, '#07040b');
              px(16, 10, 2, 1, '#7df4ff');
              // Coiled horizontal war-pike + #7df4ff prong glint
              px(3, 15, 17, 2, '#8d99ae');
              px(4, 15, 16, 1, '#dce8f8');
              px(20, 13, 5, 2, '#dce8f8');
              px(20, 16, 5, 2, '#b8c7dc');
              px(23, 13, 3, 1, '#7df4ff');
              px(23, 17, 3, 1, '#7df4ff');
              px(24, 14, 2, 3, '#ffffff');
            } else if (isStrike) {
              // Frame 5: Full horizontal thrust lunge
              px(5, 13, 11, 5, '#211936');
              px(7, 12, 9, 5, '#352a4f');
              px(9, 23, 5, 5, '#7b8ba3');
              px(20, 21, 3, 7, '#b8c7dc');
              px(15, 13, 7, 8, '#7b8ba3');
              px(16, 13, 6, 6, '#b8c7dc');
              px(18, 14, 3, 3, '#dce8f8');
              // Sallet helm lunging forward
              px(17, 8, 6, 5, '#b8c7dc');
              px(18, 8, 4, 2, '#dce8f8');
              px(20, 10, 3, 2, '#07040b');
              px(21, 10, 2, 1, '#7df4ff');
              // Full-reach horizontal war-pike thrust
              px(14, 15, 11, 2, '#8d99ae');
              px(15, 15, 10, 1, '#ffffff');
              px(25, 13, 5, 2, '#ffffff');
              px(25, 16, 5, 2, '#7df4ff');
              px(28, 14, 3, 3, '#7df4ff');
              px(29, 15, 2, 1, '#ffffff');
            } else {
              // Frames 0..3: Agile duelist stride with flowing #352a4f mantle
              const sL = [-1, -2, 0, 1][f];
              const sR = [1, 2, 0, -1][f];
              const capeSway = [0, 1, 0, -1][f];
              px(7 - capeSway, 11 + bob, 6, 12, '#211936');
              px(8 - capeSway, 10 + bob, 5, 11, '#352a4f');
              px(12 + sL, 22, 3, 6, '#7b8ba3');
              px(16 + sR, 22, 3, 6, '#b8c7dc');
              // Dusk-steel breastplate
              px(12, 12 + bob, 6, 10, '#7b8ba3');
              px(13, 12 + bob, 5, 8, '#b8c7dc');
              px(14, 13 + bob, 3, 3, '#dce8f8');
              // Sallet helm
              px(13, 6 + bob, 6, 6, '#b8c7dc');
              px(14, 6 + bob, 4, 2, '#dce8f8');
              px(16, 9 + bob, 3, 2, '#07040b');
              px(17, 9 + bob, 2, 1, '#7df4ff');
              // Diagonal twin-pronged war-pike
              line(9, 20 + bob, 24, 11 + bob, 2, '#8d99ae');
              px(24, 9 + bob, 4, 2, '#dce8f8');
              px(25, 12 + bob, 4, 2, '#b8c7dc');
              px(27, 9 + bob, 2, 1, '#7df4ff');
              px(28, 12 + bob, 2, 1, '#7df4ff');
            }
          })
        );
      }
      return frames;
    }

    // 6. Plague Thurifer — Heavy plague-mitre thurifer swinging glowing brass censer
    makeCenserStrip() {
      const frames = [];
      for (let f = 0; f < 6; f++) {
        frames.push(
          this.createPixelSprite(32, (px, line) => {
            const isWind = f === 4;
            const isStrike = f === 5;
            const bob = f < 4 ? (f % 2 === 1 ? -1 : 0) : 0;
            const sL = f < 4 ? [-1, -1, 0, 1][f] : -1;
            const sR = f < 4 ? [1, 1, 0, -1][f] : 2;

            // Boots & heavy #2f3834 plague vestment + #7a1e34 crimson scapular
            px(11 + sL, 25, 4, 3, '#191f1c');
            px(16 + sR, 25, 4, 3, '#252e2a');
            const bx = isStrike ? 12 : 10;
            px(bx, 12 + bob, 10, 14 - bob, '#1e2623');
            px(bx + 1, 12 + bob, 8, 13 - bob, '#2f3834');
            px(bx + 4, 12 + bob, 4, 13 - bob, '#7a1e34');
            px(bx + 5, 13 + bob, 2, 11 - bob, '#a82442');

            // Plague mitre & iron beak mask
            px(bx + 2, 4 + bob, 5, 7, '#2f3834');
            px(bx + 3, 3 + bob, 3, 2, '#f4a836');
            px(bx + 4, 5 + bob, 1, 4, '#f4a836');
            px(bx + 6, 8 + bob, 5, 3, '#9aa8ba');
            px(bx + 7, 8 + bob, 4, 1, '#dce5f2');
            px(bx + 7, 9 + bob, 2, 1, '#ff9836');

            if (isWind) {
              // Frame 4: Heaves blazing brass thurible high behind/overhead
              px(11, 9, 3, 4, '#2f3834');
              line(12, 9, 10, 6, 1, '#f4cc7a');
              px(6, 3, 5, 5, '#f4a836');
              px(7, 4, 3, 3, '#ffe28a');
              px(8, 5, 1, 1, '#ffffff');
              // Pixel ember motes
              px(4, 2, 1, 1, '#ff9836');
              px(12, 2, 1, 1, '#ffe28a');
              px(5, 9, 1, 1, '#ff9836');
            } else if (isStrike) {
              // Frame 5: Swings glowing thurible wide forward with ember burst
              px(21, 13, 3, 3, '#2f3834');
              line(23, 14, 26, 15, 1, '#ffe28a');
              px(25, 13, 5, 5, '#f4a836');
              px(26, 14, 3, 3, '#ffe28a');
              px(27, 15, 2, 1, '#ffffff');
              // Wide pixel ember motes
              px(23, 10, 2, 1, '#ff9836');
              px(28, 9, 2, 2, '#ffe28a');
              px(27, 20, 2, 1, '#ff9836');
            } else {
              // Frames 0..3: Swinging brass chain thurible + floating ember motes
              const cx = [23, 25, 23, 21][f];
              const cy = [19, 18, 19, 20][f];
              px(19, 14 + bob, 3, 3, '#2f3834');
              line(21, 15 + bob, cx + 2, cy, 1, '#c89b5e');
              px(cx, cy, 4, 5, '#f4a836');
              px(cx + 1, cy + 1, 2, 3, '#ffe28a');
              px(cx + 1, cy + 2, 2, 1, '#ff9836');
              // Drifting pixel ember motes
              px(cx + (f % 2), cy - 3, 1, 1, '#ffe28a');
              px(cx + 3 - (f % 2), cy - 5, 1, 1, '#ff9836');
            }
          })
        );
      }
      return frames;
    }

    // 7. Sanctum Executioner — Hulking horned-mask juggernaut with notched crimson-edged great-cleaver
    makeExecutionerStrip() {
      const frames = [];
      for (let f = 0; f < 6; f++) {
        frames.push(
          this.createPixelSprite(32, (px) => {
            const isWind = f === 4;
            const isStrike = f === 5;
            const bob = f < 4 ? (f % 2 === 1 ? -1 : 0) : 0;
            const sL = f < 4 ? [-1, -2, 0, 1][f] : isWind ? -1 : -2;
            const sR = f < 4 ? [1, 2, 0, -1][f] : isWind ? 1 : 3;
            const bx = isStrike ? 11 : 9;

            // Heavy iron-strapped juggernaut boots (sole at y=27 -> outline y=28)
            px(bx + 1 + sL, 21, 4, 7, '#26202e');
            px(bx + 1 + sL, 25, 5, 3, '#4a5568');
            px(bx + 8 + sR, 21, 4, 7, '#322a3d');
            px(bx + 8 + sR, 25, 5, 3, '#64728c');

            if (!isWind && !isStrike) {
              // Frames 0..3: Massive notched crimson-edged great-cleaver carried across shoulder
              px(4, 5 + bob, 11, 7, '#9aa8ba');
              px(5, 6 + bob, 9, 4, '#dce5f2');
              px(4, 4 + bob, 4, 2, '#e02443');
              px(9, 4 + bob, 5, 2, '#e02443');
              px(5, 4 + bob, 2, 1, '#ff6b86');
              px(14, 11 + bob, 5, 2, '#785636');
            }

            // Broad hulking torso & #6e1428 shoulder mantle
            px(bx, 11 + bob, 13, 11, '#261e2e');
            px(bx + 2, 15 + bob, 9, 6, '#3c3248');
            px(bx + 1, 19 + bob, 11, 2, '#64728c');
            px(bx - 1, 10 + bob, 15, 6, '#6e1428');
            px(bx, 10 + bob, 13, 4, '#9c1c38');
            px(bx - 1, 9 + bob, 2, 2, '#9aa8ba');
            px(bx + 12, 9 + bob, 2, 2, '#9aa8ba');

            // Horned #1d1726 iron executioner mask
            const hx = bx + 3;
            const hy = 5 + bob + (isStrike ? 1 : 0);
            px(hx, hy, 7, 6, '#1d1726');
            px(hx + 1, hy, 5, 2, '#352c42');
            px(hx - 2, hy - 1, 2, 3, '#8d99ae');
            px(hx + 7, hy - 1, 2, 3, '#8d99ae');
            px(hx + 2, hy + 3, 2, 1, isWind ? '#ffffff' : '#ff3558');
            px(hx + 5, hy + 3, 2, 1, isWind ? '#ffffff' : '#ff3558');

            if (isWind) {
              // Frame 4: Heaves massive notched crimson-edged great-cleaver high overhead
              px(12, 7, 3, 4, '#4a5568');
              px(17, 7, 3, 4, '#64728c');
              px(14, 6, 4, 3, '#785636');
              px(8, 1, 16, 6, '#9aa8ba');
              px(9, 2, 13, 4, '#dce5f2');
              // Notched glowing crimson front/top edge
              px(10, 1, 5, 2, '#e02443');
              px(17, 1, 7, 2, '#e02443');
              px(22, 1, 3, 6, '#e02443');
              px(23, 2, 2, 4, '#ff6b86');
              px(24, 2, 1, 3, '#ffffff');
            } else if (isStrike) {
              // Frame 5: Slams colossal great-cleaver down into the stone ahead
              px(19, 13, 4, 4, '#64728c');
              px(20, 15, 4, 2, '#785636');
              px(22, 14, 8, 13, '#9aa8ba');
              px(23, 15, 5, 10, '#dce5f2');
              // Notched crimson cutting edge slamming stone at y=27
              px(28, 14, 2, 5, '#e02443');
              px(28, 21, 2, 6, '#e02443');
              px(23, 25, 7, 3, '#e02443');
              px(29, 15, 1, 4, '#ff6b86');
              px(29, 22, 1, 5, '#ffffff');
              px(24, 26, 5, 1, '#ff6b86');
            }
          })
        );
      }
      return frames;
    }

    // ------------------------------------------------------------------------
    // B. SUSTAIN DROP SPRITES (32x32) & ANIMATED BLOOD-CROWNED ELITE CROWN (16x16)
    // ------------------------------------------------------------------------

    makeSmallPotionSprite() {
      // Compact 32x32 chunky pixel-art Small Red Health Flask (+25 HP)
      const c = document.createElement('canvas');
      c.width = 32;
      c.height = 32;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      const px = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
      // Cork stopper
      px(13, 8, 6, 4, '#09070b');
      px(14, 9, 4, 2, '#d4822a');
      px(14, 9, 2, 1, '#f4cc7a');
      // Bottle neck & rim
      px(12, 11, 8, 3, '#09070b');
      px(13, 12, 6, 1, '#c4b2ac');
      px(13, 13, 6, 3, '#09070b');
      px(14, 13, 4, 3, '#8a8086');
      // Round chunky flask body outline
      px(10, 16, 12, 2, '#09070b');
      px(9, 18, 14, 7, '#09070b');
      px(10, 25, 12, 2, '#09070b');
      px(12, 27, 8, 1, '#09070b');
      // Deep crimson glass + liquid fill
      px(11, 17, 10, 1, '#3a060e');
      px(10, 18, 12, 7, '#b81226');
      px(11, 25, 10, 1, '#700a18');
      px(10, 23, 12, 2, '#700a18');
      // Bright crimson liquid highlight + crisp white glass glint
      px(11, 19, 8, 4, '#f22038');
      px(11, 19, 3, 2, '#ff4f6d');
      px(11, 18, 2, 2, '#fff2f4');
      px(19, 21, 1, 2, '#ffe6ea');
      return c;
    }

    makeLargePotionSprite() {
      // Big 32x32 ornate chunky pixel-art Large Red Health Flask (Full HP)
      const c = document.createElement('canvas');
      c.width = 32;
      c.height = 32;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      const px = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
      // Gilded stopper & wide ornate rim
      px(12, 4, 8, 4, '#09070b');
      px(13, 5, 6, 2, '#f4cc7a');
      px(14, 5, 3, 1, '#fff2f4');
      px(10, 7, 12, 3, '#09070b');
      px(11, 8, 10, 1, '#f4cc7a');
      // Neck with gold collar
      px(12, 10, 8, 4, '#09070b');
      px(13, 10, 6, 2, '#d4822a');
      px(13, 12, 6, 2, '#c4b2ac');
      // Big broad potion flask outline
      px(8, 13, 16, 2, '#09070b');
      px(6, 15, 20, 10, '#09070b');
      px(7, 25, 18, 2, '#09070b');
      px(9, 27, 14, 2, '#09070b');
      // Rich crimson liquid + gold trim shoulders
      px(9, 14, 14, 1, '#f4cc7a');
      px(7, 15, 18, 10, '#b81226');
      px(8, 25, 16, 2, '#700a18');
      px(10, 27, 12, 1, '#3a060e');
      // Bright vibrant red core + bold cross-cut pixel glass shine
      px(8, 16, 14, 7, '#f22038');
      px(9, 17, 6, 4, '#ff4f6d');
      px(8, 16, 3, 3, '#fff2f4');
      px(11, 16, 2, 1, '#ffe6ea');
      px(22, 19, 2, 4, '#ffe6ea');
      // Gold emblem band at base
      px(8, 24, 16, 1, '#d4822a');
      px(14, 23, 4, 3, '#f4cc7a');
      return c;
    }

    makeBloodOrbSprite() {
      return this.createPixelSprite(32, (px) => {
        // Outer #750b1f ruby rim
        px(13, 9, 6, 14, '#750b1f');
        px(11, 10, 10, 12, '#750b1f');
        px(10, 11, 12, 10, '#750b1f');
        px(9, 13, 14, 6, '#750b1f');
        // #e02443 ruby-crimson body
        px(13, 10, 6, 12, '#e02443');
        px(11, 11, 10, 10, '#e02443');
        px(10, 13, 12, 6, '#e02443');
        // #ff6b86 inner vitality pulse
        px(13, 12, 6, 8, '#ff6b86');
        px(12, 13, 8, 6, '#ff6b86');
        px(14, 14, 4, 4, '#ff9eb0');
        // Crisp #ffffff specular highlight
        px(12, 12, 2, 2, '#ffffff');
        px(14, 11, 1, 1, '#ffffff');
        // Orbiting crimson/gold motes
        px(6, 11, 2, 2, '#ff6b86');
        px(24, 9, 2, 2, '#ffe28a');
        px(24, 20, 2, 2, '#e02443');
        px(7, 21, 1, 1, '#ff3558');
      });
    }

    makeEliteCrownFrames() {
      const frames = [];
      for (let f = 0; f < 4; f++) {
        frames.push(
          this.createPixelSprite(16, (px) => {
            const bob = f === 1 ? -1 : 0;
            const bright = f === 1 || f === 3;
            // Base gold crown band
            px(3, 10 + bob, 10, 3, '#c89b5e');
            px(3, 10 + bob, 10, 2, '#f4cc7a');
            // 3 gold crown spires (left, tall center, right) + inner teeth
            px(3, 6 + bob, 2, 4, '#f4cc7a');
            px(3, 5 + bob, 1, 2, '#fff2b8');
            px(5, 8 + bob, 1, 2, '#c89b5e');
            px(7, 4 + bob, 2, 6, '#f4cc7a');
            px(7, 3 + bob, 2, 2, '#fff2b8');
            px(10, 8 + bob, 1, 2, '#c89b5e');
            px(11, 6 + bob, 2, 4, '#f4cc7a');
            px(12, 5 + bob, 1, 2, '#fff2b8');
            if (f === 2) {
              px(2, 4 + bob, 1, 1, '#ffffff');
              px(13, 4 + bob, 1, 1, '#ffffff');
            }
            // Pulsing #ff3558 crimson blood-gem center
            px(6, 8 + bob, 4, 4, '#961028');
            px(6, 9 + bob, 4, 2, '#ff3558');
            px(7, 8 + bob, 2, 4, '#ff3558');
            px(7, 9 + bob, 2, 2, bright ? '#ffffff' : '#ff8fa3');
          })
        );
      }
      return frames;
    }

    // ------------------------------------------------------------------------
    // C. 5 MID-BOSS WARDENS + ECLIPSE SOVEREIGN (64x64, feet-anchored at (32, 58))
    // ------------------------------------------------------------------------

    // 1. THE OSSUARY GATEKEEPER — Bone-and-iron portcullis greatshield colossus + siege war-maul
    makeMidbossGatekeeperStrip() {
      const frames = [];
      for (let f = 0; f < 4; f++) {
        frames.push(
          this.createPixelSprite(64, (px, line) => {
            const isWind = f === 2;
            const isStrike = f === 3;
            const bob = f === 1 ? -1 : 0;
            const sL = f === 0 ? -1 : f === 1 ? 1 : isWind ? -3 : 0;
            const sR = f === 0 ? 1 : f === 1 ? -1 : isWind ? 0 : 5;
            const bx = isWind ? 20 : isStrike ? 25 : 22;

            // Colossal iron-and-bone greaves (sole at y=57 -> outline y=58)
            px(bx + sL, 44, 7, 14, '#252b38');
            px(bx + 1 + sL, 48, 6, 10, '#4a5568');
            px(bx + 1 + sL, 46, 5, 3, '#cfc0a6');
            px(bx + 10 + sR, 44, 7, 14, '#2f3747');
            px(bx + 11 + sR, 48, 6, 10, '#64728c');
            px(bx + 11 + sR, 46, 5, 3, '#efe5d2');

            // Rear Siege War-Maul
            if (isWind) {
              // Frame 2: Siege war-maul raised high overhead
              line(18, 22, 22, 10, 3, '#785636');
              px(14, 2, 16, 10, '#4a5568');
              px(16, 3, 12, 8, '#8d99ae');
              px(18, 4, 8, 5, '#dce5f2');
              px(13, 4, 2, 6, '#ffffff');
              px(29, 4, 2, 6, '#ffffff');
              px(21, 1, 3, 2, '#ffffff');
            } else if (isStrike) {
              // Frame 3: Smashes war-maul forward over the portcullis greatshield
              line(34, 20, 50, 22, 3, '#785636');
              px(48, 15, 13, 14, '#4a5568');
              px(50, 17, 10, 10, '#8d99ae');
              px(52, 18, 7, 7, '#dce5f2');
              px(59, 17, 3, 10, '#ffffff');
              px(53, 13, 3, 2, '#ff9836');
            } else {
              const my = 18 + bob;
              line(11, my + 14, 18, my + 6, 3, '#785636');
              px(6, my, 11, 10, '#4a5568');
              px(7, my + 1, 9, 8, '#8d99ae');
              px(9, my + 2, 5, 5, '#dce5f2');
              px(5, my + 3, 1, 4, '#dce5f2');
            }

            // Colossus iron cuirass & ossuary rib-armor
            px(bx - 1, 20 + bob, 19, 25, '#222836');
            px(bx + 1, 22 + bob, 15, 20, '#3d475c');
            for (let r = 0; r < 3; r++) {
              px(bx + 3, 25 + bob + r * 4, 11, 2, '#efe5d2');
            }

            // Horned skull pauldrons
            px(bx - 6, 15 + bob, 10, 9, '#cfc0a6');
            px(bx - 5, 16 + bob, 8, 6, '#efe5d2');
            px(bx - 3, 18 + bob, 2, 2, '#07040b');
            px(bx - 8, 10 + bob, 3, 6, '#d6c3a5');
            px(bx - 7, 8 + bob, 2, 3, '#fff7e8');

            px(bx + 13, 15 + bob, 9, 9, '#cfc0a6');
            px(bx + 14, 16 + bob, 7, 6, '#efe5d2');
            px(bx + 19, 10 + bob, 3, 6, '#fff7e8');

            // Iron portcullis cage-helm
            px(bx + 4, 9 + bob, 11, 12, '#4a5568');
            px(bx + 5, 9 + bob, 9, 4, '#728094');
            px(bx + 7, 13 + bob, 7, 5, '#07040b');
            px(bx + 8, 14 + bob, 6, 2, isWind ? '#ffffff' : '#ff3558');

            // Massive Bone-and-Iron Portcullis Greatshield
            const sx = isWind ? 34 : isStrike ? 43 : 38;
            const sy = 15 + bob;
            px(sx - 1, sy + 1, 1, 41, '#07040b');
            px(sx, sy, 15, 41 - bob, '#394256');
            px(sx + 1, sy + 1, 13, 38 - bob, '#64728c');
            // Carved bone tower face + portcullis iron bars
            px(sx + 2, sy + 3, 11, 33 - bob, '#cfc0a6');
            px(sx + 3, sy + 3, 9, 31 - bob, '#efe5d2');
            px(sx + 5, sy + 3, 2, 33 - bob, '#4a5568');
            px(sx + 9, sy + 3, 2, 33 - bob, '#4a5568');
            px(sx + 2, sy + 12, 11, 2, '#4a5568');
            px(sx + 2, sy + 26, 11, 2, '#4a5568');
            // Giant skull boss emblem on shield front
            px(sx + 4, sy + 15, 8, 9, '#fff7e8');
            px(sx + 5, sy + 18, 2, 2, '#ff3558');
            px(sx + 9, sy + 18, 2, 2, '#ff3558');
            // Portcullis bottom spikes touching y=57
            px(sx + 1, 55, 2, 3, '#8d99ae');
            px(sx + 6, 55, 3, 3, '#8d99ae');
            px(sx + 12, 55, 2, 3, '#8d99ae');
            if (isStrike) {
              px(sx + 13, sy + 2, 2, 36, '#ffffff');
            }
          })
        );
      }
      return frames;
    }

    // 2. THE SANGUINE PRIOR — Towering gilded blood-cardinal, tall mitre, floating chalices & twin crosiers
    makeMidbossPriorStrip() {
      const frames = [];
      for (let f = 0; f < 4; f++) {
        frames.push(
          this.createPixelSprite(64, (px, line) => {
            const isWind = f === 2;
            const isStrike = f === 3;
            const bob = f === 1 ? -1 : isWind ? -1 : 0;

            // Cathedral-tall crimson robes & gilded stole (base at y=57 -> outline y=58)
            px(19, 54, 26, 4, '#3b0816');
            px(20, 25 + bob, 24, 32 - bob, '#5e0f24');
            px(22, 26 + bob, 20, 30 - bob, '#8f1834');
            px(25, 28 + bob, 14, 27 - bob, '#b81e3f');
            // Wide ornate gold stole & cross-embroidered hem
            px(29, 24 + bob, 6, 33 - bob, '#c89b5e');
            px(30, 24 + bob, 4, 33 - bob, isWind || isStrike ? '#fff2b8' : '#f4cc7a');
            px(22, 52, 20, 2, '#f4cc7a');

            // Gilded cardinal shoulder mantle
            px(17, 19 + bob, 30, 8, '#c89b5e');
            px(18, 20 + bob, 28, 5, '#f4cc7a');
            px(20, 20 + bob, 24, 2, '#fff2b8');
            px(30, 21 + bob, 4, 3, '#ff3558');

            // Silver-gold liturgical face mask & tall split crimson-gold mitre
            px(28, 15 + bob, 9, 6, '#cfd8e6');
            px(30, 17 + bob, 2, 1, isWind ? '#ffffff' : '#ff3558');
            px(34, 17 + bob, 2, 1, isWind ? '#ffffff' : '#ff3558');
            px(26, 7 + bob, 12, 9, '#8f1834');
            px(28, 4 + bob, 3, 4, '#b81e3f');
            px(34, 4 + bob, 3, 4, '#b81e3f');
            px(26, 14 + bob, 12, 2, '#f4cc7a');
            px(31, 6 + bob, 2, 8, '#fff2b8');
            px(29, 9 + bob, 6, 2, '#fff2b8');

            // Two Floating Blood Chalices orbiting shoulders
            const c1y = (isWind ? 7 : isStrike ? 8 : 13 + (f === 1 ? -2 : 0));
            const c2y = (isWind ? 7 : isStrike ? 9 : 12 + (f === 1 ? 1 : -1));
            const c2x = isStrike ? 51 : 49;
            // Left chalice
            px(9, c1y + 3, 6, 3, '#f4cc7a');
            px(11, c1y + 6, 2, 3, '#c89b5e');
            px(10, c1y + 9, 4, 1, '#f4cc7a');
            px(10, c1y, 4, 3, '#ff3558');
            px(11, c1y - 2, 2, 2, isWind || isStrike ? '#ffffff' : '#ff8fa3');
            // Right chalice
            px(c2x, c2y + 3, 6, 3, '#f4cc7a');
            px(c2x + 2, c2y + 6, 2, 3, '#c89b5e');
            px(c2x + 1, c2y + 9, 4, 1, '#f4cc7a');
            px(c2x + 1, c2y, 4, 3, '#ff3558');
            px(c2x + 2, c2y - 2, 2, 2, isWind || isStrike ? '#ffffff' : '#ff8fa3');

            // Twin Sanguine Crosiers
            if (isWind) {
              // Frame 2: Crossed twin golden crosiers blazing before chest
              line(18, 48, 44, 12, 2, '#fff2b8');
              line(46, 48, 20, 12, 2, '#f4cc7a');
              px(17, 8, 6, 6, '#fff2b8');
              px(19, 10, 2, 2, '#ff3558');
              px(41, 8, 6, 6, '#fff2b8');
              px(43, 10, 2, 2, '#ff3558');
              px(30, 27, 4, 4, '#ffffff');
            } else if (isStrike) {
              // Frame 3: Sweeps twin crosiers wide forward channeling sanguine torrent
              line(36, 38, 57, 16, 2, '#fff2b8');
              line(36, 44, 59, 32, 2, '#f4cc7a');
              px(54, 12, 6, 6, '#fff2b8');
              px(56, 14, 3, 3, '#ff3558');
              px(56, 29, 6, 6, '#fff2b8');
              px(58, 31, 3, 3, '#ff3558');
              px(58, 21, 4, 4, '#ffe28a');
              px(59, 22, 2, 2, '#ffffff');
            } else {
              // Frames 0..1: Twin upright golden sanguine crosiers
              px(15, 16 + bob, 2, 41 - bob, '#c89b5e');
              px(15, 16 + bob, 1, 40 - bob, '#f4cc7a');
              px(13, 11 + bob, 6, 6, '#f4cc7a');
              px(15, 13 + bob, 2, 2, '#ff3558');

              px(46, 14 - bob, 2, 43 + bob, '#c89b5e');
              px(46, 14 - bob, 1, 42 + bob, '#fff2b8');
              px(44, 9 - bob, 6, 6, '#fff2b8');
              px(46, 11 - bob, 2, 2, '#ff3558');
            }
          })
        );
      }
      return frames;
    }

    // 3. THE ASHEN SENTINELS — Regal eclipse-steel twin-halberd sentinel knight
    makeMidbossSentinelsStrip() {
      const frames = [];
      for (let f = 0; f < 4; f++) {
        frames.push(
          this.createPixelSprite(64, (px, line) => {
            const isWind = f === 2;
            const isStrike = f === 3;
            const bob = f === 1 ? -1 : isWind ? 1 : 0;
            const sL = f === 0 ? -2 : f === 1 ? 1 : isWind ? -4 : -6;
            const sR = f === 0 ? 2 : f === 1 ? -1 : isWind ? 2 : 7;
            const bx = isWind ? 24 : isStrike ? 29 : 26;

            // Tattered ashen-crimson sentinel cape
            px(bx - 14, 21 + bob, 15, 29, '#231b2e');
            px(bx - 12, 22 + bob, 13, 25, '#59182e');
            px(bx - 9, 23 + bob, 9, 20, '#851e3c');

            // Secondary off-hand / back twin crescent halberd
            if (isWind) {
              line(12, 28, 24, 6, 2, '#8d99ae');
              px(18, 3, 9, 8, '#dce8f8');
              px(20, 2, 6, 3, '#7df4ff');
            } else if (isStrike) {
              line(26, 24, 48, 8, 2, '#8d99ae');
              px(45, 4, 10, 9, '#dce8f8');
              px(49, 4, 6, 4, '#7df4ff');
            } else {
              line(15, 34 + bob, 22, 9 + bob, 2, '#64728c');
              px(18, 6 + bob, 7, 7, '#9fb2cf');
              px(19, 6 + bob, 4, 2, '#dce8f8');
            }

            // Sleek eclipse-steel sabatons & greaves (sole at y=57 -> outline y=58)
            px(bx + sL, 42, 6, 16, '#394154');
            px(bx + 1 + sL, 44, 5, 14, '#64728c');
            px(bx + 2 + sL, 45, 3, 10, '#a3b4cc');
            px(bx + 9 + sR, 42, 6, 16, '#485269');
            px(bx + 10 + sR, 44, 5, 14, '#9fb2cf');
            px(bx + 11 + sR, 45, 3, 10, '#dce8f8');

            // Sculpted eclipse-steel breastplate, gold trim & tassets
            px(bx, 20 + bob, 14, 23, '#394154');
            px(bx + 1, 21 + bob, 12, 18, '#64728c');
            px(bx + 3, 22 + bob, 9, 12, '#a3b4cc');
            px(bx + 5, 23 + bob, 5, 7, '#dce8f8');
            px(bx - 2, 19 + bob, 6, 6, '#f4cc7a');
            px(bx + 10, 19 + bob, 6, 6, '#f4cc7a');
            px(bx - 1, 20 + bob, 4, 4, '#dce8f8');
            px(bx + 11, 20 + bob, 4, 4, '#dce8f8');

            // Swept winged sentinel helm crest
            px(bx + 2, 10 + bob, 10, 10, '#64728c');
            px(bx + 3, 10 + bob, 8, 5, '#dce8f8');
            px(bx - 5, 6 + bob, 8, 5, '#f4cc7a');
            px(bx - 4, 5 + bob, 6, 4, '#ffffff');
            px(bx + 6, 14 + bob, 6, 3, '#07040b');
            px(bx + 7, 15 + bob, 5, 1, '#7df4ff');

            // Primary long Crescent Halberd
            if (isWind) {
              // Frame 2: Coiled horizontal draw with blazing cyan-white crescent blade
              px(8, 28, 36, 2, '#8d99ae');
              px(10, 28, 34, 1, '#dce8f8');
              px(38, 19, 9, 18, '#a3b4cc');
              px(41, 20, 7, 16, '#dce8f8');
              px(44, 22, 5, 12, '#7df4ff');
              px(46, 25, 4, 6, '#ffffff');
            } else if (isStrike) {
              // Frame 3: Full-reach crescent halberd sweep forward
              px(20, 28, 34, 2, '#dce8f8');
              px(50, 14, 10, 26, '#a3b4cc');
              px(53, 15, 8, 24, '#dce8f8');
              px(56, 17, 6, 20, '#7df4ff');
              px(58, 21, 4, 12, '#ffffff');
            } else {
              // Frames 0..1: Diagonal martial guard
              line(16, 46 + bob, 48, 16 + bob, 2, '#8d99ae');
              px(45, 9 + bob, 10, 14, '#9fb2cf');
              px(48, 10 + bob, 8, 12, '#dce8f8');
              px(52, 12 + bob, 4, 8, '#7df4ff');
              px(53, 8 + bob, 3, 4, '#ffffff');
            }
          })
        );
      }
      return frames;
    }

    // 4. THE GRAND INQUISITOR — Iron-masked witch-hunter in wide hat/coat with triple-limbed siege arbalest
    makeMidbossInquisitorStrip() {
      const frames = [];
      for (let f = 0; f < 4; f++) {
        frames.push(
          this.createPixelSprite(64, (px) => {
            const isWind = f === 2;
            const isStrike = f === 3;
            const bob = f === 1 ? -1 : 0;
            const sL = f === 0 ? -1 : f === 1 ? 1 : -3;
            const sR = f === 0 ? 1 : f === 1 ? -1 : 3;
            const bx = isStrike ? 22 : 24;

            // Heavy buckled witch-hunter boots (sole at y=57 -> outline y=58)
            px(bx + sL, 44, 6, 14, '#181222');
            px(bx + 2 + sL, 49, 3, 2, '#f4cc7a');
            px(bx + 10 + sR, 44, 6, 14, '#241b33');
            px(bx + 12 + sR, 49, 3, 2, '#f4cc7a');

            // Flared dark witch-hunter greatcoat & crimson inner lining
            px(bx - 10, 24 + bob, 27, 26, '#1b1426');
            px(bx - 7, 22 + bob, 24, 25, '#2d2240');
            px(bx + 8, 25 + bob, 8, 22, '#6e1830');
            // Layered shoulder capelet & silver stake bandolier
            px(bx - 5, 19 + bob, 22, 8, '#3b2d52');
            px(bx + 1, 22 + bob, 3, 14, '#8c6638');
            px(bx + 4, 24 + bob, 2, 5, '#dce5f2');
            px(bx + 7, 26 + bob, 2, 5, '#dce5f2');

            // Riveted iron witch-hunter mask
            px(bx + 3, 14 + bob, 10, 8, '#728094');
            px(bx + 5, 15 + bob, 7, 6, '#a3b1c6');
            px(bx + 7, 16 + bob, 6, 2, '#07040b');
            px(bx + 8, 16 + bob, 5, 2, isWind ? '#ffffff' : '#ff9836');

            // Wide-brimmed dark inquisitor hat with crimson band & gold buckle
            const hatTilt = isStrike ? -2 : 0;
            px(bx - 7 + hatTilt, 13 + bob, 28, 3, '#171121');
            px(bx - 5 + hatTilt, 12 + bob, 24, 2, '#2d2240');
            px(bx + hatTilt, 5 + bob, 14, 8, '#1f172e');
            px(bx + 2 + hatTilt, 5 + bob, 9, 5, '#35284a');
            px(bx + hatTilt, 10 + bob, 14, 2, '#8f1834');
            px(bx + 8 + hatTilt, 9 + bob, 4, 3, '#f4cc7a');

            // Triple-Limbed Siege Arbalest
            const ay = (isWind ? 23 : isStrike ? 21 : 27) + bob;
            const ax = isWind ? 31 : isStrike ? 29 : 30;
            // Heavy iron-bound oak siege stock
            px(ax, ay, 21, 4, '#8c6638');
            px(ax + 1, ay, 19, 2, '#c89b5e');
            px(ax + 6, ay + 1, 4, 3, '#4a5568');

            if (isWind) {
              // Frame 2: Triple steel bow prods drawn taut + 3 blazing incendiary quarrels
              px(ax + 14, ay - 9, 3, 22, '#a3b1c6');
              px(ax + 17, ay - 7, 2, 18, '#dce5f2');
              px(ax + 19, ay - 5, 2, 14, '#ffffff');
              // Three stacked glowing bolts
              for (const dy of [-3, 1, 5]) {
                px(ax + 21, ay + dy, 6, 2, '#ff9836');
                px(ax + 24, ay + dy, 4, 2, '#ffe28a');
                px(ax + 26, ay + dy, 2, 2, '#ffffff');
              }
            } else if (isStrike) {
              // Frame 3: Triple-string recoil & muzzle blast
              px(ax + 19, ay - 9, 3, 22, '#dce5f2');
              px(ax + 21, ay - 7, 2, 18, '#ffffff');
              px(ax + 17, ay - 8, 1, 20, '#ffffff');
              px(ax + 25, ay - 3, 6, 10, '#ff9836');
              px(ax + 26, ay - 1, 5, 6, '#ffe28a');
              px(ax + 27, ay, 4, 4, '#ffffff');
            } else {
              // Frames 0..1: Triple steel prods loaded at ready
              px(ax + 15, ay - 8, 2, 20, '#8d99ae');
              px(ax + 18, ay - 6, 2, 16, '#a3b1c6');
              px(ax + 20, ay - 4, 2, 12, '#dce5f2');
              px(ax + 22, ay - 2, 4, 2, '#ff9836');
              px(ax + 22, ay + 1, 5, 2, '#ffe28a');
              px(ax + 22, ay + 4, 4, 2, '#ff9836');
            }
          })
        );
      }
      return frames;
    }

    // 5. THE CRIMSON HAND — Colossal gold-and-sanguine executioner champion, blood-greataxe & hooked chains
    makeMidbossCrimsonHandStrip() {
      const frames = [];
      for (let f = 0; f < 4; f++) {
        frames.push(
          this.createPixelSprite(64, (px, line) => {
            const isWind = f === 2;
            const isStrike = f === 3;
            const bob = f === 1 ? -1 : 0;
            const sL = f === 0 ? -2 : f === 1 ? 1 : isWind ? -2 : -3;
            const sR = f === 0 ? 2 : f === 1 ? -1 : isWind ? 2 : 5;
            const bx = isStrike ? 25 : 22;

            // Gilded-sanguine champion greaves (sole at y=57 -> outline y=58)
            px(bx + sL, 43, 7, 15, '#5e0c1e');
            px(bx + 1 + sL, 45, 5, 13, '#9e1732');
            px(bx + 1 + sL, 44, 5, 3, '#f4cc7a');
            px(bx + 11 + sR, 43, 7, 15, '#7a1228');
            px(bx + 12 + sR, 45, 5, 13, '#c41e3d');
            px(bx + 12 + sR, 44, 5, 3, '#fff2b8');

            // Hooked iron chains whipping from waist/pauldrons
            if (isWind) {
              line(16, 26, 7, 19, 2, '#8d99ae');
              px(5, 17, 3, 4, '#ffffff');
              line(44, 26, 54, 19, 2, '#dce5f2');
              px(54, 17, 4, 4, '#ffffff');
            } else {
              line(bx - 5, 27 + bob, bx - 9, 43, 2, '#8d99ae');
              px(bx - 11, 42, 4, 4, '#dce5f2');
            }

            // Colossal gold-and-sanguine plate torso & giant pauldrons
            px(bx - 1, 20 + bob, 20, 24, '#5e0c1e');
            px(bx + 1, 21 + bob, 16, 20, '#9e1732');
            px(bx + 4, 22 + bob, 10, 14, '#d92348');
            // Gold chest trim & belt
            px(bx + 2, 22 + bob, 14, 2, '#f4cc7a');
            px(bx + 8, 22 + bob, 2, 16, '#fff2b8');
            px(bx, 39 + bob, 18, 3, '#f4cc7a');
            // Giant gilded sanguine pauldrons
            px(bx - 8, 16 + bob, 10, 10, '#7a1228');
            px(bx - 7, 16 + bob, 8, 3, '#f4cc7a');
            px(bx + 16, 16 + bob, 10, 10, '#9e1732');
            px(bx + 17, 16 + bob, 8, 3, '#fff2b8');

            // Horned Crown-Helm
            px(bx + 4, 9 + bob, 11, 11, '#7a1228');
            px(bx + 4, 8 + bob, 11, 3, '#f4cc7a');
            px(bx + 6, 5 + bob, 2, 4, '#fff2b8');
            px(bx + 11, 5 + bob, 2, 4, '#fff2b8');
            // Sweeping gold-tipped horns
            px(bx - 2, 6 + bob, 6, 4, '#c89b5e');
            px(bx - 3, 4 + bob, 3, 3, '#fff2b8');
            px(bx + 15, 6 + bob, 6, 4, '#f4cc7a');
            px(bx + 19, 4 + bob, 3, 3, '#fff2b8');
            px(bx + 6, 14 + bob, 8, 3, '#07040b');
            px(bx + 8, 15 + bob, 6, 1, isWind ? '#ffffff' : '#ff3558');

            // Massive Double-Bitted Blood-Greataxe
            if (isWind) {
              // Frame 2: Heaves colossal blood-greataxe high overhead
              px(30, 10, 3, 16, '#c89b5e');
              px(16, 2, 30, 12, '#8d99ae');
              px(19, 4, 24, 8, '#dce5f2');
              px(15, 2, 5, 12, '#e02443');
              px(42, 2, 6, 12, '#e02443');
              px(45, 3, 3, 10, '#ff6b86');
              px(47, 4, 2, 8, '#ffffff');
            } else if (isStrike) {
              // Frame 3: Slams colossal blood-greataxe forward into the arena floor + chain whip
              line(32, 24, 50, 36, 3, '#f4cc7a');
              px(44, 26, 17, 30, '#8d99ae');
              px(46, 29, 12, 24, '#dce5f2');
              px(56, 27, 5, 29, '#e02443');
              px(59, 29, 2, 25, '#ff6b86');
              px(60, 32, 2, 18, '#ffffff');
              line(38, 22, 58, 18, 2, '#dce5f2');
              px(58, 16, 4, 4, '#ffffff');
            } else {
              // Frames 0..1: Resting/hefting colossal blood-greataxe diagonally
              line(15, 42 + bob, 47, 19 + bob, 3, '#c89b5e');
              px(41, 9 + bob, 16, 20, '#728094');
              px(43, 11 + bob, 11, 16, '#dce5f2');
              px(53, 10 + bob, 5, 18, '#e02443');
              px(56, 12 + bob, 2, 14, '#ff6b86');
              px(40, 11 + bob, 3, 14, '#e02443');
            }
          })
        );
      }
      return frames;
    }

    // 6. THE ECLIPSE SOVEREIGN — Floating dark-celestial monarch, Eclipse Crown halo & twin moon-blades
    makeBossSovereignStrip() {
      const frames = [];
      for (let f = 0; f < 4; f++) {
        frames.push(
          this.createPixelSprite(64, (px) => {
            const isWind = f === 2;
            const isStrike = f === 3;
            const hover = f === 1 ? -2 : isWind ? -2 : 0;

            // Fractured Violet-Gold Eclipse Crown Halo behind head
            const hy = 6 + hover;
            // Solar gold crown rays
            px(31, hy - 3, 2, 4, '#fff2b8');
            px(21, hy, 3, 3, '#f4cc7a');
            px(40, hy, 3, 3, '#f4cc7a');
            px(17, hy + 7, 4, 2, isWind || isStrike ? '#ffffff' : '#fff2b8');
            px(43, hy + 7, 4, 2, isWind || isStrike ? '#ffffff' : '#fff2b8');
            // Astral violet eclipse fire & dark void eclipse disc
            px(21, hy + 2, 22, 14, '#9356e0');
            px(23, hy + 1, 18, 16, isWind || isStrike ? '#ffffff' : '#c79bff');
            px(25, hy + 3, 14, 12, '#090412');

            // Tattered floating Void-Crimson & Astral-Violet Royal Mantle (hovering above y=58)
            px(16, 22 + hover, 32, 26, '#1a0d29');
            px(18, 23 + hover, 28, 23, '#3b1954');
            px(21, 24 + hover, 22, 21, '#7a1230');
            px(24, 25 + hover, 16, 18, '#b81d42');
            // Floating tattered royal hem ribbons reaching y=54..57 over (32, 58)
            px(20, 47 + hover, 4, 8, '#3b1954');
            px(26, 48 + hover, 4, 9, '#7a1230');
            px(34, 48 + hover, 4, 9, '#7a1230');
            px(40, 47 + hover, 4, 7, '#3b1954');
            px(30, 50 + hover, 4, 7, '#c79bff');

            // Sovereign breastplate & Glowing Violet-Crimson Core
            px(24, 20 + hover, 16, 18, '#26143b');
            px(22, 19 + hover, 6, 5, '#f4cc7a');
            px(36, 19 + hover, 6, 5, '#f4cc7a');
            // Glowing chest core
            px(28, 23 + hover, 8, 8, '#e02443');
            px(29, 24 + hover, 6, 6, '#ff3558');
            px(30, 25 + hover, 4, 4, '#c79bff');
            px(31, 26 + hover, 2, 2, '#ffffff');

            // Sovereign horned crown-helm
            px(27, 10 + hover, 10, 10, '#241336');
            px(27, 9 + hover, 10, 3, '#f4cc7a');
            px(28, 6 + hover, 2, 3, '#fff2b8');
            px(31, 5 + hover, 2, 4, '#ffffff');
            px(34, 6 + hover, 2, 3, '#fff2b8');
            px(29, 14 + hover, 2, 2, '#c79bff');
            px(33, 14 + hover, 2, 2, '#ffffff');

            // Twin Crescent Moon-Blades
            if (isWind) {
              // Frame 2: Twin crescent moon-blades crossed high over blazing core
              px(16, 14, 12, 4, '#c79bff');
              px(18, 18, 14, 4, '#dce8f8');
              px(22, 22, 18, 4, '#ffffff');
              px(34, 14, 12, 4, '#fff2b8');
              px(32, 18, 14, 4, '#dce8f8');
              px(24, 26, 16, 3, '#ff3558');
            } else if (isStrike) {
              // Frame 3: Devastating twin lunar crescent sweep forward
              // Upper crescent moon-blade
              px(42, 7, 14, 4, '#c79bff');
              px(48, 10, 11, 6, '#dce8f8');
              px(52, 14, 9, 10, '#ffffff');
              px(46, 22, 12, 4, '#fff2b8');
              // Lower crescent moon-blade
              px(44, 28, 13, 4, '#ff3558');
              px(50, 31, 11, 7, '#c79bff');
              px(53, 35, 9, 10, '#ffffff');
              px(46, 43, 12, 4, '#dce8f8');
            } else {
              // Frames 0..1: Poised levitating twin crescent moon-blades left & right
              // Left crescent moon-blade
              px(10, 18 + hover, 6, 3, '#c79bff');
              px(7, 21 + hover, 5, 12, '#dce8f8');
              px(8, 23 + hover, 3, 8, '#ffffff');
              px(10, 33 + hover, 6, 3, '#f4cc7a');
              // Right crescent moon-blade
              px(48, 16 - hover, 6, 3, '#f4cc7a');
              px(52, 19 - hover, 5, 12, '#dce8f8');
              px(54, 21 - hover, 3, 8, '#ffffff');
              px(48, 31 - hover, 6, 3, '#c79bff');
            }
          })
        );
      }
      return frames;
    }

    makeSmallVialSprite() {
      const c = document.createElement('canvas');
      c.width = 32;
      c.height = 32;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      const px = (x, y, w, h, col) => {
        g.fillStyle = col;
        g.fillRect(x, y, w, h);
      };
      // Cork & bottleneck
      px(13, 5, 6, 3, '#c89b5e');
      px(12, 8, 8, 2, '#07040b');
      px(13, 9, 6, 3, '#728094');
      // Dark pixel outline of flask
      px(10, 12, 12, 13, '#07040b');
      px(9, 14, 14, 9, '#07040b');
      // Glass & crimson elixir (+25 HP)
      px(11, 13, 10, 11, '#581224');
      px(10, 15, 12, 7, '#a81834');
      px(11, 16, 10, 6, '#ff3558');
      // Crisp specular highlight & emerald vitality glint
      px(11, 14, 2, 5, '#ffffff');
      px(19, 18, 2, 3, '#7df4a8');
      return c;
    }

    makeLargeHeartSprite() {
      const c = document.createElement('canvas');
      c.width = 32;
      c.height = 32;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      const px = (x, y, w, h, col) => {
        g.fillStyle = col;
        g.fillRect(x, y, w, h);
      };
      // Gold crown / halo crest above Full-Heal Heart
      px(12, 4, 8, 3, '#07040b');
      px(13, 5, 2, 2, '#f4cc7a');
      px(15, 4, 2, 3, '#fff2b8');
      px(17, 5, 2, 2, '#f4cc7a');
      // Stepped pixel heart silhouette outline
      px(7, 9, 7, 3, '#07040b');
      px(18, 9, 7, 3, '#07040b');
      px(6, 11, 20, 8, '#07040b');
      px(8, 19, 16, 3, '#07040b');
      px(10, 22, 12, 3, '#07040b');
      px(12, 25, 8, 2, '#07040b');
      px(14, 27, 4, 2, '#07040b');
      // Radiant crimson core
      px(8, 10, 5, 3, '#ff4f6d');
      px(19, 10, 5, 3, '#e02443');
      px(7, 12, 18, 6, '#e02443');
      px(9, 18, 14, 3, '#b81733');
      px(11, 21, 10, 3, '#961028');
      px(13, 24, 6, 2, '#750b1f');
      px(15, 26, 2, 1, '#750b1f');
      // Inner gold cross & white shine
      px(9, 11, 3, 3, '#ffffff');
      px(15, 13, 2, 6, '#fff2b8');
      px(13, 15, 6, 2, '#fff2b8');
      return c;
    }

    enhanceKnightSlashFrame(srcCanvas, opts = {}) {
      const out = document.createElement('canvas');
      out.width = 32;
      out.height = 32;
      const g = out.getContext('2d');
      g.imageSmoothingEnabled = false;

      const leanX = opts.leanX || 0;
      const dipY = opts.dipY || 0;
      const splitY = opts.splitY ?? 18;

      if (srcCanvas) {
        // Erase original baked weapon pixels to the right of torso (x >= 20, y <= 21) when custom blade pose is supplied
        const work = document.createElement('canvas');
        work.width = 32;
        work.height = 32;
        const wg = work.getContext('2d');
        wg.imageSmoothingEnabled = false;
        wg.drawImage(srcCanvas, 0, 0);
        if (opts.clearRightWeapon) {
          wg.clearRect(20, 0, 12, 22);
          wg.clearRect(0, 0, 9, 14);
        }

        // Draw lower cloak & planted boots (y >= splitY), then leaned upper torso & hood (y < splitY)
        g.drawImage(work, 0, splitY, 32, 32 - splitY, 0, splitY, 32, 32 - splitY);
        g.drawImage(work, 0, 0, 32, splitY, leanX, dipY, 32, splitY);
        if (dipY > 0) {
          // Bridge 1px waist seam cleanly
          g.drawImage(work, 0, splitY - 1, 32, 2, Math.round(leanX * 0.5), splitY - 1, 32, 2);
        }
      }

      const px = (x, y, w, h, col) => {
        g.fillStyle = col;
        g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
      };
      const line = (x0, y0, x1, y1, col) => {
        let ax = Math.round(x0);
        let ay = Math.round(y0);
        const bx = Math.round(x1);
        const by = Math.round(y1);
        const dx = Math.abs(bx - ax);
        const dy = Math.abs(by - ay);
        const sx = ax < bx ? 1 : -1;
        const sy = ay < by ? 1 : -1;
        let err = dx - dy;
        while (true) {
          g.fillStyle = col;
          g.fillRect(ax, ay, 1, 1);
          if (ax === bx && ay === by) break;
          const e2 = err * 2;
          if (e2 > -dy) {
            err -= dy;
            ax += sx;
          }
          if (e2 < dx) {
            err += dx;
            ay += sy;
          }
        }
      };

      // Dynamic billowing rear cloak flare seamlessly bridged into the cloak body (x=10..13)
      const flare = opts.cloakFlare || 0;
      if (flare > 0) {
        const lift = opts.cloakLift || 0;
        const bx = 11 - flare;
        const by = 20 - lift;
        const spanW = flare + 3;
        px(bx - 1, by - 1, spanW + 1, 7, '#09070b');
        px(bx, by + 3, spanW, 2, '#700a18');
        px(bx, by + 1, spanW, 3, '#b81226');
        px(bx + 1, by, spanW - 1, 2, '#f22038');
        if (flare >= 2) {
          px(bx, by + 4, 1, 1, '#c4b2ac');
        }
      }

      // Custom follow-through / launch greatsword pose with crisp 1px #09070b outline
      if (opts.blade) {
        const [x0, y0, x1, y1] = opts.blade;
        line(x0, y0 - 1, x1, y1 - 1, '#09070b');
        line(x0, y0 + 2, x1, y1 + 2, '#09070b');
        line(x0 - 1, y0, x1 + 1, y1, '#09070b');
        px(x0 - 1, y0 - 1, 3, 3, '#09070b');
        px(x0, y0 - 1, 2, 2, '#c4b2ac');
        line(x0, y0 + 1, x1, y1 + 1, opts.fuller ? '#f22038' : '#c4b2ac');
        line(x0, y0, x1, y1, '#f8f4f4');
        px(x1, y1, 1, 1, '#ffffff');
      }

      return out;
    }

    makePlayerSlashForeStrip() {
      // 5-frame Forehand High-to-Low Cross Cleave built on the authentic hand-pixelated sprites.png knight
      const s1 = this.frames.player_slash1 || [];
      const s2 = this.frames.player_slash2 || [];
      const idl = this.frames.player_idle || [];
      return [
        // 0: High-shoulder forward coil launch
        this.enhanceKnightSlashFrame(s2[3] || idl[0], {
          leanX: 1,
          cloakFlare: 1,
          cloakLift: 1,
          clearRightWeapon: true,
          blade: [18, 13, 28, 5],
          fuller: true
        }),
        // 1: Full-extension horizontal-forward lunge cleave (keeps sprites.png slash1[1] blade + forward torso drive & cloak whip)
        this.enhanceKnightSlashFrame(s1[1] || idl[0], {
          leanX: 2,
          cloakFlare: 3,
          cloakLift: 2,
          clearRightWeapon: false
        }),
        // 2: Sweeping cross-body low cleave
        this.enhanceKnightSlashFrame(s1[2] || idl[0], {
          leanX: 2,
          cloakFlare: 2,
          cloakLift: 1,
          clearRightWeapon: false
        }),
        // 3: Low cross-hip coiled guard (poised directly for Backhand upward cut!)
        this.enhanceKnightSlashFrame(s1[3] || idl[1], {
          leanX: 1,
          dipY: 1,
          cloakFlare: 2,
          cloakLift: 1,
          clearRightWeapon: true,
          blade: [18, 16, 29, 23],
          fuller: true
        }),
        // 4: Smooth post-slash follow-through transition back toward ready stance
        this.enhanceKnightSlashFrame(idl[1] || idl[0], {
          leanX: 1,
          cloakFlare: 1,
          cloakLift: 0,
          clearRightWeapon: true,
          blade: [18, 16, 26, 21],
          fuller: false
        })
      ];
    }

    makePlayerSlashBackStrip() {
      // 5-frame Backhand Low-to-High Rising Reverse Cleave built on the authentic sprites.png knight
      const s1 = this.frames.player_slash1 || [];
      const s2 = this.frames.player_slash2 || [];
      const idl = this.frames.player_idle || [];
      return [
        // 0: Low cross-hip uncoil launching directly from Forehand's low guard
        this.enhanceKnightSlashFrame(s1[3] || idl[1], {
          leanX: 1,
          dipY: 1,
          cloakFlare: 2,
          cloakLift: 1,
          clearRightWeapon: true,
          blade: [18, 17, 29, 21],
          fuller: true
        }),
        // 1: Explosive rising reverse-cleave apex
        this.enhanceKnightSlashFrame(s2[1] || idl[0], {
          leanX: 2,
          cloakFlare: 3,
          cloakLift: 3,
          clearRightWeapon: false
        }),
        // 2: High-shoulder follow-through extension
        this.enhanceKnightSlashFrame(s2[2] || idl[0], {
          leanX: 2,
          cloakFlare: 2,
          cloakLift: 2,
          clearRightWeapon: false
        }),
        // 3: High coiled wrath-guard (poised directly for next Forehand downward cleave!)
        this.enhanceKnightSlashFrame(s2[3] || idl[0], {
          leanX: 1,
          cloakFlare: 2,
          cloakLift: 1,
          clearRightWeapon: true,
          blade: [18, 13, 27, 4],
          fuller: true
        }),
        // 4: Fluid post-slash settling transition back toward ready stance
        this.enhanceKnightSlashFrame(idl[0], {
          leanX: 1,
          cloakFlare: 1,
          cloakLift: 1,
          clearRightWeapon: true,
          blade: [18, 14, 26, 10],
          fuller: false
        })
      ];
    }

    makePlayerIaijutsuStrip() {
      // Frame 0: Coiled low hip-scabbard Iaijutsu sheathe stance
      // Frame 1: Supersonic horizontal dash-cut / Dash-Strike piercing lunge pose
      const s1 = this.frames.player_slash1 || [];
      const idl = this.frames.player_idle || [];

      const sheatheFrame = this.enhanceKnightSlashFrame(idl[1] || idl[0], {
        leanX: 1,
        dipY: 2,
        splitY: 18,
        cloakFlare: 2,
        cloakLift: 0,
        clearRightWeapon: true
      });
      {
        const g = sheatheFrame.getContext('2d');
        g.imageSmoothingEnabled = false;
        const px = (x, y, w, h, col) => {
          g.fillStyle = col;
          g.fillRect(x, y, w, h);
        };
        // Slung dark obsidian scabbard across hip (x=5..19, y=18..21) + crimson cord wrap
        px(5, 18, 15, 4, '#09070b');
        px(6, 19, 12, 2, '#2a2330');
        px(11, 19, 3, 2, '#b81226');
        // Gilded tsuba guard & exposed 3px drawn steel glint at scabbard mouth
        px(18, 17, 2, 5, '#09070b');
        px(18, 18, 2, 3, '#f4cc7a');
        px(20, 18, 4, 2, '#09070b');
        px(20, 18, 3, 1, '#ffffff');
        // Front gauntlet gripped over hilt ready to draw
        px(16, 16, 4, 3, '#09070b');
        px(17, 17, 2, 2, '#c4b2ac');
      }

      const flashCutFrame = this.enhanceKnightSlashFrame(s1[1] || idl[0], {
        leanX: 3,
        dipY: 2,
        splitY: 19,
        cloakFlare: 4,
        cloakLift: 2,
        clearRightWeapon: true,
        blade: [19, 15, 31, 14],
        fuller: true
      });

      return [sheatheFrame, flashCutFrame];
    }

    makePlayerDownedStrip() {
      const frames = [];
      for (let f = 0; f < 2; f++) {
        frames.push(
          this.createPixelSprite(32, (px) => {
            const bob = f === 1 ? 1 : 0;

            // Back kneeling greave & front bent leg anchored at y=27 (outline y=28)
            px(9, 25, 6, 3, '#1d1921');
            px(10, 24, 4, 3, '#342e36');
            px(16, 22, 3, 6, '#1d1921');
            px(16, 25, 4, 3, '#342e36');

            // Planted broadsword blade & crossguard at x=21..22, tip anchored at y=27
            px(21, 16 + bob, 2, 12 - bob, '#c4b2ac');
            px(22, 16 + bob, 1, 11 - bob, '#f0e4de');
            px(19, 15 + bob, 6, 1, '#c4b2ac');
            px(20, 15 + bob, 4, 1, '#f0e4de');
            px(21, 12 + bob, 2, 3, '#342e36');
            px(21, 11 + bob, 2, 1, '#f0e4de');

            // Dark armor torso, #762c30 belt, and gauntlets leaning on sword hilt
            px(13, 15 + bob, 6, 8, '#1d1921');
            px(14, 16 + bob, 4, 5, '#342e36');
            px(13, 21 + bob, 6, 1, '#762c30');
            px(18, 13 + bob, 4, 2, '#342e36');

            // Bowed knight helm / hood
            px(15, 10 + bob, 5, 5, '#1d1921');
            px(16, 10 + bob, 3, 3, '#342e36');
            px(18, 13 + bob, 2, 1, '#09070b');

            // Exhausted cloak draped over shoulders & pooling behind (canonical cloak RGBs!)
            px(6, 22 + bob, 5, 6 - bob, '#3a060e');
            px(7, 17 + bob, 6, 11 - bob, '#700a18');
            px(9, 14 + bob, 6, 12 - bob, '#b81226');
            px(11, 12 + bob, 5, 7, '#f22038');
            px(5, 25, 6, 3, '#700a18');
            px(7, 26, 5, 2, '#b81226');
          })
        );
      }
      return frames;
    }

    remapPlayerCloak(srcCanvas, targetRgb) {
      const c = document.createElement('canvas');
      c.width = srcCanvas.width;
      c.height = srcCanvas.height;
      const cctx = c.getContext('2d');
      cctx.imageSmoothingEnabled = false;
      cctx.drawImage(srcCanvas, 0, 0);

      const imgData = cctx.getImageData(0, 0, c.width, c.height);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        for (let k = 0; k < PLAYER_CLOAK_SOURCE_RGB.length; k++) {
          const srcEntry = PLAYER_CLOAK_SOURCE_RGB[k];
          const sr = srcEntry.rgb[0];
          const sg = srcEntry.rgb[1];
          const sb = srcEntry.rgb[2];
          if (Math.abs(r - sr) <= 6 && Math.abs(g - sg) <= 6 && Math.abs(b - sb) <= 6) {
            const dst = targetRgb[srcEntry.key];
            data[i] = dst[0];
            data[i + 1] = dst[1];
            data[i + 2] = dst[2];
            break;
          }
        }
      }
      cctx.putImageData(imgData, 0, 0);
      return c;
    }

    bakePlayerPalettes() {
      for (let slot = 0; slot < PLAYER_PALETTES.length; slot++) {
        const pal = PLAYER_PALETTES[slot];
        const targetRgb = {
          cloakHi: hexToRgbTuple(pal.cloakHi),
          cloakMid: hexToRgbTuple(pal.cloakMid),
          cloakShadow: hexToRgbTuple(pal.cloakShadow),
          cloakDeep: hexToRgbTuple(pal.cloakDeep),
          belt: hexToRgbTuple(pal.belt)
        };
        this.playerPalettes[slot] = {};
        for (const group of PLAYER_SPRITE_GROUPS) {
          const srcFrames = this.frames[group] || [];
          this.playerPalettes[slot][group] = srcFrames.map((cell) =>
            this.remapPlayerCloak(cell, targetRgb)
          );
        }
        const dashSrc = this.frames.player_dash || [];
        this.playerDashTints[slot] = dashSrc.map((cell) =>
          this.makeSilhouette(cell, pal.color, 0.72)
        );
      }
    }

    getPlayerSprite(slot = 0, group = 'player_idle', frameIdx = 0, hurtFlash = false) {
      const s = ((Math.trunc(Number(slot) || 0) % 4) + 4) % 4;
      const baseFrames = this.frames[group] || this.frames.player_idle || [];
      const safeIdx = baseFrames.length > 0 ? clamp(frameIdx, 0, baseFrames.length - 1) : 0;
      if (hurtFlash) {
        return this.tinted[group]?.white?.[safeIdx] || baseFrames[safeIdx];
      }
      return this.playerPalettes[s]?.[group]?.[safeIdx] || baseFrames[safeIdx];
    }

    makeSilhouette(srcCanvas, color, alpha) {
      const c = document.createElement('canvas');
      c.width = srcCanvas.width;
      c.height = srcCanvas.height;
      const cctx = c.getContext('2d');
      cctx.imageSmoothingEnabled = false;
      cctx.drawImage(srcCanvas, 0, 0);
      cctx.globalCompositeOperation = 'source-in';
      cctx.fillStyle = color;
      cctx.globalAlpha = alpha;
      cctx.fillRect(0, 0, c.width, c.height);
      return c;
    }
  }

  // --------------------------------------------------------------------------
  // 3. PROCEDURAL ELECTRONIC/CHIPTUNE SFX ENGINE (imported from ./sfx.js)
  // --------------------------------------------------------------------------

  // 4. ROTATING SANCTUM ARENA, SIGNATURE INSTANT BLADE & SUSTAIN DROPS
  // --------------------------------------------------------------------------
  const ARENA = {
    w: ARENA_LAYOUTS[0].w,
    h: ARENA_LAYOUTS[0].h,
    wallPad: ARENA_LAYOUTS[0].wallPad,
    layoutIndex: 0,
    layoutId: ARENA_LAYOUTS[0].id,
    layoutName: ARENA_LAYOUTS[0].name,
    bloodMoonCycle: 0,
    pillars: ARENA_LAYOUTS[0].pillars.map((p) => ({ x: p.x, y: p.y, r: p.r })),
    palette: {
      ...ARENA_LAYOUTS[0].palette,
      tileRgb: [...ARENA_LAYOUTS[0].palette.tileRgb]
    }
  };

  // Full-arena logical world viewport (1440x920) scaled via uniform contain fit across
  // all desktop and mobile viewports so all 4 outer walls and pillars stay visible.
  const FAIR_VIEW = Object.freeze({ w: ARENA_LAYOUTS[0].w, h: ARENA_LAYOUTS[0].h });

  // Agile Fighter Blade System:
  // - Tap J: Tight Close-Quarters 3-Hit Flurry (62px -> 65px -> 74px Twin-Fang X-Cleave Finisher)
  // - Hold & Release J: Variable-Range Charged Dash-Slash (scales 105px -> 310px & 38 -> 72 dmg with hold time!)
  // - SPACE + J: Nimble Close Dodge-Thrust + 0-frame SPACE/K cancels out of any attack/charge frame
  const PLAYER_BLADE = {
    color: '#ff4f6d',
    sprintSpeed: 338,
    attackMoveMult: 1.0,
    sheatheMoveMult: 0.72,
    comboWindow: 0.56,
    earlyChainRemain: 0.024,
    sheatheEnterHold: 0.105,
    dmg: 22,
    reach: 65,
    halfArc: 1.12,
    kb: 112,
    stepPx: 8,
    active: 0.056,
    recover: 0.048,
    followHold: 0.10,
    comboStages: [
      {
        stage: 1,
        dmg: 22,
        reach: 62,
        halfArc: 1.08,
        kb: 105,
        stepPx: 7,
        active: 0.056,
        recover: 0.048,
        arcLife: 0.115,
        arcThick: 15,
        fastSweep: true,
        flipY: 1,
        finisher: false
      },
      {
        stage: 2,
        dmg: 25,
        reach: 65,
        halfArc: 1.12,
        kb: 120,
        stepPx: 8,
        active: 0.056,
        recover: 0.048,
        arcLife: 0.115,
        arcThick: 16,
        fastSweep: true,
        flipY: -1,
        finisher: false
      },
      {
        stage: 3,
        dmg: 44,
        reach: 74,
        halfArc: 1.24,
        kb: 220,
        stepPx: 13,
        active: 0.078,
        recover: 0.076,
        arcLife: 0.175,
        arcThick: 22,
        fastSweep: false,
        flipY: 1,
        finisher: true,
        hitstop: 0.034
      }
    ],
    dashStrike: {
      dmg: 32,
      kb: 175,
      duration: 0.092,
      recover: 0.040,
      speedStart: 1020,
      speedEnd: 460,
      corridorHalfW: 25,
      tipReach: 24,
      iframes: 0.14,
      hitstop: 0.028
    },
    iaijutsu: {
      minChargeTime: 0.14,
      fullChargeTime: 0.88,
      chargeTime: 0.88,
      shieldPierceRatio: 0.35,
      minDistance: 105,
      maxDistance: 310,
      dashDistance: 310,
      minDuration: 0.082,
      maxDuration: 0.128,
      dashDuration: 0.128,
      minDmg: 38,
      maxDmg: 72,
      dmg: 72,
      minKb: 180,
      maxKb: 275,
      kb: 275,
      minCorridorHalfW: 28,
      maxCorridorHalfW: 36,
      corridorHalfW: 36,
      tipReach: 22,
      minIframes: 0.14,
      maxIframes: 0.22,
      iframes: 0.22,
      minHitstop: 0.028,
      maxHitstop: 0.045,
      hitstop: 0.045,
      recover: 0.062
    }
  };

  const chargedDashScratch = {
    armed: false,
    ratio: 0,
    shieldPiercing: false,
    maxed: false,
    distance: 105,
    duration: 0.082,
    dmg: 38,
    kb: 180,
    corridorHalfW: 28,
    tipReach: 22,
    iframes: 0.14,
    hitstop: 0.028
  };

  function computeChargedDashMetrics(chargeSec = 0) {
    const cfg = PLAYER_BLADE.iaijutsu;
    const c = Math.max(0, Number(chargeSec) || 0);
    const armed = c >= cfg.minChargeTime;
    const rawRatio = armed
      ? clamp(
          (c - cfg.minChargeTime) / Math.max(0.01, cfg.fullChargeTime - cfg.minChargeTime),
          0,
          1
        )
      : 0;
    const eased = 1 - Math.pow(1 - rawRatio, 1.22);
    chargedDashScratch.armed = armed;
    chargedDashScratch.ratio = rawRatio;
    chargedDashScratch.shieldPiercing = rawRatio >= cfg.shieldPierceRatio;
    chargedDashScratch.maxed = rawRatio >= 0.999;
    chargedDashScratch.distance = Math.round(lerp(cfg.minDistance, cfg.maxDistance, eased));
    chargedDashScratch.duration = lerp(cfg.minDuration, cfg.maxDuration, rawRatio);
    chargedDashScratch.dmg = Math.round(lerp(cfg.minDmg, cfg.maxDmg, rawRatio));
    chargedDashScratch.kb = Math.round(lerp(cfg.minKb, cfg.maxKb, rawRatio));
    chargedDashScratch.corridorHalfW = Math.round(
      lerp(cfg.minCorridorHalfW, cfg.maxCorridorHalfW, rawRatio)
    );
    chargedDashScratch.tipReach = cfg.tipReach;
    chargedDashScratch.iframes = lerp(cfg.minIframes, cfg.maxIframes, rawRatio);
    chargedDashScratch.hitstop = lerp(cfg.minHitstop, cfg.maxHitstop, rawRatio);
    return chargedDashScratch;
  }

  const PICKUP_ITEMS = PICKUP_DEFS;

  // --------------------------------------------------------------------------
  // 5. DOM REFERENCES & 5-SANCTUM PIXEL ARENA FLOOR
  // --------------------------------------------------------------------------
  const canvas = document.getElementById('game-canvas');
  const postFxCanvas = document.getElementById('postfx-canvas');
  const screenCtx2d = canvas.getContext('2d');
  const arenaSceneCanvas = document.createElement('canvas');
  arenaSceneCanvas.width = ARENA.w;
  arenaSceneCanvas.height = ARENA.h;
  const arenaSceneCtx = arenaSceneCanvas.getContext('2d');
  let ctx = screenCtx2d;

  const ui = {
    hud: document.getElementById('hud'),
    hudLeft: document.getElementById('hud-left'),
    hudCenter: document.getElementById('hud-center'),
    waveHud: document.getElementById('wave-hud'),
    waveHudText: document.getElementById('wave-hud-text'),
    hpTrack: document.getElementById('hp-track'),
    hpSegments: document.getElementById('hp-segments') || document.querySelector('#hp-track .hp-segments'),
    touchControls: document.getElementById('touch-controls'),
    touchJoyZone: document.getElementById('touch-joy-zone'),
    touchJoyBase: document.getElementById('touch-joy-base'),
    touchJoyKnob: document.getElementById('touch-joy-knob'),
    touchActionZone: document.getElementById('touch-action-zone'),
    touchActions: document.getElementById('touch-actions'),
    touchSlash: document.getElementById('touch-slash'),
    touchParry: document.getElementById('touch-parry'),
    touchParryFill: document.getElementById('touch-parry-fill'),
    touchDash: document.getElementById('touch-dash'),
    touchDashPipFills: [
      document.getElementById('touch-dash-pip-0'),
      document.getElementById('touch-dash-pip-1'),
      document.getElementById('touch-dash-pip-2')
    ],
    vignette: document.getElementById('vignette-overlay'),
    flash: document.getElementById('flash-overlay'),
    hpFill: document.getElementById('hp-fill'),
    hpTrail: document.getElementById('hp-trail'),
    hpNum: document.getElementById('hp-num'),
    shieldTrack: document.getElementById('shield-track'),
    shieldFill: document.getElementById('shield-fill'),
    dashPipBoxes: Array.from(document.querySelectorAll('#dash-pips .dash-pip')),
    dashPips: Array.from(document.querySelectorAll('#dash-pips .dash-pip-fill')),
    empoweredTag: document.getElementById('empowered-tag'),
    coopPartyHud: document.getElementById('coop-party-hud'),
    keycapOverlay: document.getElementById('keycap-overlay'),
    keycapEls: {
      KeyW: document.querySelector('#keycap-overlay .keycap[data-key="KeyW"]'),
      KeyA: document.querySelector('#keycap-overlay .keycap[data-key="KeyA"]'),
      KeyS: document.querySelector('#keycap-overlay .keycap[data-key="KeyS"]'),
      KeyD: document.querySelector('#keycap-overlay .keycap[data-key="KeyD"]'),
      KeyJ: document.querySelector('#keycap-overlay .keycap[data-key="KeyJ"]'),
      KeyK: document.querySelector('#keycap-overlay .keycap[data-key="KeyK"]'),
      Space: document.querySelector('#keycap-overlay .keycap[data-key="Space"]'),
      KeyF: document.querySelector('#keycap-overlay .keycap[data-key="KeyF"]')
    },
    btnFullscreen: document.getElementById('btn-fullscreen'),
    iconFsEnter: document.getElementById('icon-fs-enter'),
    iconFsExit: document.getElementById('icon-fs-exit'),
    btnTitleFs: document.getElementById('btn-title-fs'),
    iconTitleFsEnter: document.getElementById('icon-title-fs-enter'),
    iconTitleFsExit: document.getElementById('icon-title-fs-exit'),
    waveBanner: document.getElementById('wave-banner'),
    bannerSub: document.getElementById('banner-sub'),
    bannerTitle: document.getElementById('banner-title'),
    bossHud: document.getElementById('boss-hud'),
    bossName: document.getElementById('boss-name'),
    bossHpFill: document.getElementById('boss-hp-fill'),
    bossHpTrail: document.getElementById('boss-hp-trail'),
    bossBarTicks: document.querySelector('#boss-hud .px-bar-ticks'),
    titleScreen: document.getElementById('title-screen'),
    titlePb: document.getElementById('title-pb'),
    pauseScreen: document.getElementById('pause-screen'),
    endScreen: document.getElementById('end-screen'),
    leaderboardScreen: document.getElementById('leaderboard-screen'),
    endHeading: document.getElementById('end-heading'),
    endDetail: document.getElementById('end-detail'),
    heroResultLabel: document.getElementById('hero-result-label'),
    statHero: document.getElementById('stat-hero'),
    statWave: document.getElementById('stat-wave'),
    statTime: document.getElementById('stat-time'),
    statTimeLabel: document.getElementById('stat-time-label'),
    statKills: document.getElementById('stat-kills'),
    statPb: document.getElementById('stat-pb'),
    submitRunBox: document.getElementById('submit-run-box'),
    submitRunForm: document.getElementById('submit-run-form'),
    playerNameInput: document.getElementById('player-name-input'),
    btnSubmitRun: document.getElementById('btn-submit-run'),
    submitStatus: document.getElementById('submit-status'),
    lbTabsWrap: document.getElementById('lb-tabs'),
    lbTabs: Array.from(document.querySelectorAll('#lb-tabs .lb-tab')),
    lbList: document.getElementById('lb-list'),
    btnStart: document.getElementById('btn-start'),
    btnStartLabel: document.getElementById('btn-start-label'),
    titleSpaceKey: document.getElementById('title-space-key'),
    btnOpenLobby: document.getElementById('btn-open-lobby'),
    btnOpenLeaderboard: document.getElementById('btn-open-leaderboard'),
    btnPauseLeaderboard: document.getElementById('btn-pause-leaderboard'),
    btnEndLeaderboard: document.getElementById('btn-end-leaderboard'),
    btnCloseLb: document.getElementById('btn-close-lb'),
    btnResume: document.getElementById('btn-resume'),
    btnRestartPause: document.getElementById('btn-restart-pause'),
    btnPauseTitle: document.getElementById('btn-pause-title'),
    btnRetry: document.getElementById('btn-retry'),
    btnHudSettings: document.getElementById('btn-hud-settings'),
    btnPause: document.getElementById('btn-pause'),
    lobbyScreen: document.getElementById('lobby-screen'),
    lobbyCard: document.getElementById('lobby-card'),
    lobbyEntryView: document.getElementById('lobby-entry-view'),
    lobbyRoomView: document.getElementById('lobby-room-view'),
    lobbyCallsignInput: document.getElementById('lobby-callsign-input'),
    btnCallsignDone: document.getElementById('btn-callsign-done'),
    lobbyJoinGroup: document.getElementById('lobby-join-group'),
    btnJoinToggle: document.getElementById('btn-join-toggle'),
    btnCreateRoom: document.getElementById('btn-create-room'),
    lobbyCodeInput: document.getElementById('lobby-code-input'),
    btnJoinRoom: document.getElementById('btn-join-room'),
    lobbyStatus: document.getElementById('lobby-status'),
    btnCloseLobby: document.getElementById('btn-close-lobby'),
    lobbyRoomCode: document.getElementById('lobby-room-code'),
    lobbyPartyCount: document.getElementById('lobby-party-count'),
    btnOpenInvite: document.getElementById('btn-open-invite'),
    lobbyInvitePanel: document.getElementById('lobby-invite-panel'),
    lobbyInviteCode: document.getElementById('lobby-invite-code'),
    lobbyInviteUrl: document.getElementById('lobby-invite-url'),
    btnShareInvite: document.getElementById('btn-share-invite'),
    btnCloseInvite: document.getElementById('btn-close-invite'),
    btnCopyCode: document.getElementById('btn-copy-code'),
    btnCopyLink: document.getElementById('btn-copy-link'),
    lobbyRosterList: document.getElementById('lobby-roster-list'),
    lobbyRoomHint: document.getElementById('lobby-room-hint'),
    btnLaunchCoop: document.getElementById('btn-launch-coop'),
    btnLeaveRoom: document.getElementById('btn-leave-room'),
    gateCanvas: document.getElementById('gate-canvas'),
    btnTitleSettings: document.getElementById('btn-title-settings'),
    btnOpenSettingsLink: document.getElementById('btn-open-settings-link'),
    btnPauseSettings: document.getElementById('btn-pause-settings'),
    pauseConfirmBox: document.getElementById('pause-confirm-box'),
    pauseConfirmMsg: document.getElementById('pause-confirm-msg'),
    btnPauseConfirmNo: document.getElementById('btn-pause-confirm-no'),
    btnPauseConfirmYes: document.getElementById('btn-pause-confirm-yes'),
    btnEndTitle: document.getElementById('btn-end-title'),
    settingsScreen: document.getElementById('settings-screen'),
    btnCloseSettings: document.getElementById('btn-close-settings'),
    btnSettingsDone: document.getElementById('btn-settings-done'),
    setSfxVol: document.getElementById('set-sfx-vol'),
    setSfxVal: document.getElementById('set-sfx-val'),
    setMusicVol: document.getElementById('set-music-vol'),
    setMusicVal: document.getElementById('set-music-val'),
    setReduceMotion: document.getElementById('set-reduce-motion'),
    setStickRow: document.getElementById('set-stick-row'),
    setStickMode: document.getElementById('set-stick-mode'),
    setFullscreenRow: document.getElementById('set-fullscreen-row'),
    setFullscreenToggle: document.getElementById('set-fullscreen-toggle'),
    rotatePrompt: document.getElementById('rotate-prompt'),
    btnRotateFs: document.getElementById('btn-rotate-fs'),
    btnRotateDismiss: document.getElementById('btn-rotate-dismiss'),
    fsToast: document.getElementById('fs-toast')
  };

  let lastRenderedHpSegMax = 100;

  const atlas = new PixelAtlas();
  const sfx = new SoundEngine();
  const music = new MusicEngine({ getAudioContext: () => sfx.getContext() });
  music.bindAutoUnlock();
  const titleGate = ui.gateCanvas ? createTitleGateRenderer(ui.gateCanvas, atlas) : null;

  // --- User Settings (Audio, Reduce Motion) ---
  const SETTINGS_STORAGE_KEY = 'sanctum_settings_v1';
  const DEFAULT_USER_SETTINGS = {
    version: 2,
    sfxVol: 100,
    musicVol: 60,
    reduceMotion: false,
    stickMode: 'fixed'
  };
  function normalizeVolume(value, fallback = 100) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    const bounded = clamp(value, 0, 100);
    const stepped = clamp(Math.round(bounded / 5) * 5, 0, 100);
    return bounded > 0 && stepped === 0 ? 5 : stepped;
  }
  let userSettings = { ...DEFAULT_USER_SETTINGS };
  let settingsReturnScreen = null;
  let settingsReturnToGame = false;
  let pendingPauseConfirm = null;
  let rotateDismissed = false;
  let fsToastTimer = null;
  let uiScaleRuntimeReady = false;

  function loadUserSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      if (parsed.version === 2) {
        userSettings.sfxVol = normalizeVolume(parsed.sfxVol, 100);
      } else {
        // Fold the former master and SFX volumes into the single sound volume.
        const oldValue = (v) =>
          typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 100) : 100;
        userSettings.sfxVol = normalizeVolume(
          (oldValue(parsed.masterVol) * oldValue(parsed.sfxVol)) / 100,
          100
        );
      }
      userSettings.musicVol = normalizeVolume(parsed.musicVol, 60);
      if (typeof parsed.reduceMotion === 'boolean') userSettings.reduceMotion = parsed.reduceMotion;
      if (parsed.stickMode === 'floating' || parsed.stickMode === 'fixed') userSettings.stickMode = parsed.stickMode;
      if (
        parsed.version !== 2 ||
        'uiScale' in parsed ||
        'masterVol' in parsed ||
        typeof parsed.musicVol !== 'number' ||
        'soundpack' in parsed
      ) {
        saveUserSettings();
      }
    } catch {
      // Ignore storage errors
    }
  }

  function saveUserSettings() {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(userSettings));
    } catch {
      // Ignore storage errors
    }
  }

  function applyUnifiedUiScale(vw, vh) {
    const minDim = Math.min(vw, vh);
    let base = 1.0;
    if (minDim >= 950) base = 1.5;
    else if (minDim >= 680) base = 1.25;
    else if (minDim >= 480) base = 1.0;
    else base = 0.875;
    document.documentElement.style.setProperty('--ui-scale', String(base));
  }

  function syncSettingsDom() {
    if (ui.setSfxVol) ui.setSfxVol.value = String(userSettings.sfxVol);
    if (ui.setSfxVal) ui.setSfxVal.textContent = `${userSettings.sfxVol}%`;
    if (ui.setMusicVol) ui.setMusicVol.value = String(userSettings.musicVol);
    if (ui.setMusicVal) ui.setMusicVal.textContent = `${userSettings.musicVol}%`;
    if (ui.setStickRow && ui.setStickMode) {
      const touchDevice = Boolean(
        (window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches) ||
        window.location.hash.includes('touch') ||
        document.body.classList.contains('touch-active')
      );
      ui.setStickRow.classList.toggle('hidden', !touchDevice);
      const floating = userSettings.stickMode === 'floating';
      ui.setStickMode.textContent = floating ? 'FLOATING' : 'FIXED';
      ui.setStickMode.setAttribute('aria-pressed', String(floating));
      ui.setStickMode.classList.toggle('is-on', floating);
    }
    document.body.classList.toggle('stick-floating', userSettings.stickMode === 'floating');
    document.body.classList.toggle('stick-fixed', userSettings.stickMode !== 'floating');
    if (ui.setReduceMotion) {
      ui.setReduceMotion.textContent = userSettings.reduceMotion ? 'ON' : 'OFF';
      ui.setReduceMotion.setAttribute('aria-pressed', String(userSettings.reduceMotion));
      ui.setReduceMotion.classList.toggle('is-on', userSettings.reduceMotion);
    }
    syncSettingsFullscreenRow();
  }

  function isFullscreenSupported() {
    const docEl = document.documentElement;
    return Boolean(
      document.fullscreenEnabled ||
      document.webkitFullscreenEnabled ||
      document.mozFullScreenEnabled ||
      document.msFullscreenEnabled ||
      (docEl && (
        typeof docEl.requestFullscreen === 'function' ||
        typeof docEl.webkitRequestFullscreen === 'function' ||
        typeof docEl.mozRequestFullScreen === 'function' ||
        typeof docEl.msRequestFullscreen === 'function'
      ))
    );
  }

  function syncSettingsFullscreenRow() {
    const supported = isFullscreenSupported();
    if (ui.setFullscreenRow) {
      ui.setFullscreenRow.classList.toggle('hidden', !supported);
    }
    if (ui.setFullscreenToggle) {
      const active = typeof isFullscreenActive === 'function' ? isFullscreenActive() : false;
      ui.setFullscreenToggle.textContent = active ? 'ON' : 'OFF';
      ui.setFullscreenToggle.setAttribute('aria-pressed', String(active));
      ui.setFullscreenToggle.classList.toggle('is-on', active);
    }
  }

  function applyUserSettings() {
    sfx.setVolumes(1, userSettings.sfxVol / 100);
    music.setVolume(userSettings.musicVol / 100);
    music.setSoundpack(DEFAULT_SOUNDPACK_ID);
    sfx.setSoundpack(DEFAULT_SOUNDPACK_ID);
    document.body.classList.toggle('reduce-motion', Boolean(userSettings.reduceMotion));
    if (titleGate) titleGate.setReduceMotion(userSettings.reduceMotion);
    syncSettingsDom();
    if (uiScaleRuntimeReady) resize();
  }

  function syncMusicState() {
    const inRun = state.mode === 'playing' || state.mode === 'paused';
    const hpFraction =
      inRun && typeof player !== 'undefined' && player && player.maxHp > 0
        ? clamp(player.downed ? 0 : player.hp / player.maxHp, 0, 1)
        : 1.0;
    music.syncGameState({
      mode: state.mode,
      waveIndex: state.waveIndex,
      isBoss: state.currentWaveIsBoss,
      isWarden: state.currentWaveIsWarden,
      paused: state.mode === 'paused' || Boolean(state.coopMenuOpen),
      hpFraction
    });
    if (inRun && hpFraction < 0.30 && (syncMusicState._prevHpFrac ?? 1) >= 0.30 && !player.downed) {
      sfx.lowHpWarn();
    }
    syncMusicState._prevHpFrac = inRun ? hpFraction : 1;
    sfx.setHealthMuffle(hpFraction);
  }

  function isModalVisible(el) {
    return Boolean(el && !el.classList.contains('hidden'));
  }

  function openSettingsModal(returnScreen, opts = null) {
    settingsReturnScreen = returnScreen || null;
    settingsReturnToGame = Boolean(opts && opts.returnToGame);
    if (settingsReturnScreen === ui.pauseScreen && !net.active && state.mode === 'playing') {
      state.mode = 'paused';
    }
    if (settingsReturnScreen) settingsReturnScreen.classList.add('hidden');
    syncSettingsDom();
    ui.settingsScreen?.classList.remove('hidden');
    if (ui.settingsScreen) setModalSelection(ui.settingsScreen, ui.btnSettingsDone);
  }

  function closeSettingsModal() {
    ui.settingsScreen?.classList.add('hidden');
    if (settingsReturnToGame) {
      settingsReturnToGame = false;
      settingsReturnScreen = null;
      if (net.active) {
        state.coopMenuOpen = false;
        syncControlOverlays();
      } else if (state.mode === 'paused') {
        state.mode = 'playing';
        syncControlOverlays();
      }
      return;
    }
    if (settingsReturnScreen) {
      const target = settingsReturnScreen;
      settingsReturnScreen = null;
      if (target === ui.pauseScreen) {
        if (net.active) state.coopMenuOpen = true;
        else if (state.mode === 'playing') state.mode = 'paused';
      }
      target.classList.remove('hidden');
      if (target === ui.pauseScreen) {
        setModalSelection(ui.pauseScreen, ui.btnResume);
      }
    }
  }

  function showFsToast(msg) {
    if (!ui.fsToast) return;
    ui.fsToast.textContent = msg;
    ui.fsToast.classList.remove('hidden');
    clearTimeout(fsToastTimer);
    fsToastTimer = setTimeout(() => {
      ui.fsToast?.classList.add('hidden');
    }, 2600);
  }

  function isTouchEnvironment() {
    if (window.location.hash.includes('touch')) return true;
    return Boolean(
      (typeof prefersTouch !== 'undefined' && prefersTouch) ||
      (typeof input !== 'undefined' && (input.mode === 'touch' || input.hasTouchInput))
    );
  }

  function syncRotatePrompt() {
    if (!ui.rotatePrompt) return;
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const isTouch = isTouchEnvironment();
    document.body.classList.toggle('touch-device', isTouch);
    const show = Boolean(isTouch && vh > vw * 1.05 && !rotateDismissed);
    ui.rotatePrompt.classList.toggle('hidden', !show);
  }

  loadUserSettings();
  applyUserSettings();

  const floorCanvas = document.createElement('canvas');
  floorCanvas.width = ARENA.w;
  floorCanvas.height = ARENA.h;
  const floorCtx = floorCanvas.getContext('2d');

  function paintBaseArenaFloor(
    layout = getArenaLayoutForWave((state?.waveIndex ?? 0) + 1),
    bloodMoonCycle = getBloodMoonCycleForWave((state?.waveIndex ?? 0) + 1)
  ) {
    const effLayout = layout && layout.palette ? layout : ARENA_LAYOUTS[0];
    const pal = effLayout.palette;
    const [tr, tg, tb] = pal.tileRgb || [18, 13, 25];
    const sigilKind = pal.sigilKind || 'crescent';

    const f = floorCtx;
    f.imageSmoothingEnabled = false;
    f.fillStyle = pal.baseBg || '#0e0a14';
    f.fillRect(0, 0, ARENA.w, ARENA.h);

    const tile = 48;
    for (let y = 0; y < ARENA.h; y += tile) {
      for (let x = 0; x < ARENA.w; x += tile) {
        const hval = ((x * 17 + y * 31) % 7) - 3;
        const rC = clamp(tr + hval, 0, 255);
        const gC = clamp(tg + hval, 0, 255);
        const bC = clamp(tb + hval, 0, 255);
        f.fillStyle = `rgb(${rC}, ${gC}, ${bC})`;
        f.fillRect(x + 2, y + 2, tile - 2, tile - 2);
        f.fillStyle = 'rgba(255, 235, 245, 0.03)';
        f.fillRect(x + 2, y + 2, tile - 4, 2);
        f.fillRect(x + 2, y + 2, 2, tile - 4);
      }
    }

    // Center Pixel Sanctum Sigil (distinct per 10-wave Sanctum)
    const cx = Math.floor(ARENA.w / 2);
    const cy = Math.floor(ARENA.h / 2);
    const stepPx = 4;
    for (let py = -188; py <= 188; py += stepPx) {
      for (let px = -188; px <= 188; px += stepPx) {
        const r = Math.hypot(px, py);
        const ax = Math.abs(px);
        const ay = Math.abs(py);

        let drawRing = false;
        let drawCore = false;

        if (sigilKind === 'chalice') {
          drawRing =
            Math.abs(r - 168) < 2.6 ||
            Math.abs(r - 128) < 2.2 ||
            (r >= 128 && r <= 168 && (ax <= 2 || ay <= 2));
          const inBowl =
            py >= -48 &&
            py <= -8 &&
            ax <= Math.round(44 - ((py + 48) / 40) * 26);
          const inRim = py >= -54 && py <= -48 && ax <= 48;
          const inStem =
            (py > -8 && py <= 36 && ax <= 6) || (Math.abs(py - 14) <= 4 && ax <= 14);
          const inBase = py > 36 && py <= 48 && ax <= 34;
          const inDrop =
            Math.hypot(px, py + 72) <= 12 ||
            (py >= -92 && py <= -76 && ax <= Math.max(0, (py + 92) * 0.65));
          drawCore = inBowl || inRim || inStem || inBase || inDrop;
        } else if (sigilKind === 'blades') {
          drawRing =
            Math.abs(r - 168) < 2.6 ||
            Math.abs(ax + ay - 156) < 3.2;
          const d1 = Math.abs(px - py) * 0.7071;
          const along1 = (px + py) * 0.7071;
          const blade1 =
            (Math.abs(along1) <= 82 && d1 <= 6) ||
            (Math.abs(along1 - 46) <= 4 && d1 <= 24);
          const d2 = Math.abs(px + py) * 0.7071;
          const along2 = (px - py) * 0.7071;
          const blade2 =
            (Math.abs(along2) <= 82 && d2 <= 6) ||
            (Math.abs(along2 + 46) <= 4 && d2 <= 24);
          drawCore = blade1 || blade2;
        } else if (sigilKind === 'crucible') {
          const inForgeBox =
            (Math.abs(ax - 108) < 2.5 && ay <= 108) ||
            (Math.abs(ay - 108) < 2.5 && ax <= 108);
          drawRing =
            Math.abs(r - 168) < 2.6 ||
            Math.abs(r - 132) < 2.2 ||
            inForgeBox;
          drawCore =
            Math.abs(r - 58) < 5.2 ||
            (r <= 58 && (ax <= 5 || ay <= 5)) ||
            r < 22;
        } else if (sigilKind === 'eclipse') {
          const angMod = ((Math.atan2(py, px) + TAU) % (TAU / 8)) - TAU / 16;
          const onCoronaRay = r >= 92 && r <= 166 && Math.abs(angMod) > TAU / 16 - 0.045;
          drawRing =
            Math.abs(r - 172) < 2.6 ||
            Math.abs(r - 132) < 2.2 ||
            onCoronaRay;
          const inAnnulus = r >= 46 && r <= 72;
          const inVoidEye = ax <= 8 && ay <= 26 && ax / 8 + ay / 26 <= 1;
          drawCore = inAnnulus || inVoidEye;
        } else {
          // 'crescent' — The Outer Sanctum
          drawRing =
            Math.abs(r - 168) < 2.6 ||
            Math.abs(r - 136) < 2.2 ||
            (r >= 136 && r <= 168 && (ax <= 2 || ay <= 2));
          const rCut = Math.hypot(px - 22, py + 12);
          drawCore = r < 68 && rCut > 56;
        }

        if (bloodMoonCycle >= 1 && Math.abs(r - 184) < 2.4) {
          f.fillStyle = `rgba(224, 36, 67, ${Math.min(0.34, 0.16 + bloodMoonCycle * 0.05)})`;
          f.fillRect(cx + px, cy + py, stepPx, stepPx);
        }
        if (drawRing) {
          f.fillStyle = pal.sigilRing || 'rgba(164, 24, 48, 0.22)';
          f.fillRect(cx + px, cy + py, stepPx, stepPx);
        }
        if (drawCore) {
          f.fillStyle = pal.sigilCore || 'rgba(176, 22, 46, 0.17)';
          f.fillRect(cx + px, cy + py, stepPx, stepPx);
        }
      }
    }

    // Stepped Pixel Outer Sanctum Wall Architecture (world 4..56 around playable floor)
    const pad = ARENA.wallPad;
    const outerEdge = 4;
    const stoneOuter = 8;
    const parapetOuter = pad - 6;

    // Exterior void ring (0..4) matching canvas background seamlessly
    f.fillStyle = '#08050c';
    f.fillRect(0, 0, ARENA.w, pad);
    f.fillRect(0, ARENA.h - pad, ARENA.w, pad);
    f.fillRect(0, 0, pad, ARENA.h);
    f.fillRect(ARENA.w - pad, 0, pad, ARENA.h);

    // Outer obsidian shadow plinth (4..8)
    f.fillStyle = '#040207';
    f.fillRect(outerEdge, outerEdge, ARENA.w - outerEdge * 2, parapetOuter - outerEdge);
    f.fillRect(outerEdge, ARENA.h - parapetOuter, ARENA.w - outerEdge * 2, parapetOuter - outerEdge);
    f.fillRect(outerEdge, outerEdge, parapetOuter - outerEdge, ARENA.h - outerEdge * 2);
    f.fillRect(ARENA.w - parapetOuter, outerEdge, parapetOuter - outerEdge, ARENA.h - outerEdge * 2);

    // Chiseled dark Sanctum masonry blocks (8..50) with 48px mortar seams
    const stoneR = clamp(Math.round(tr * 0.82) + 4, 8, 48);
    const stoneG = clamp(Math.round(tg * 0.82) + 3, 6, 42);
    const stoneB = clamp(Math.round(tb * 0.85) + 6, 12, 58);
    const stoneHi = `rgb(${Math.min(255, stoneR + 7)}, ${Math.min(255, stoneG + 5)}, ${Math.min(255, stoneB + 9)})`;
    const stoneBase = `rgb(${stoneR}, ${stoneG}, ${stoneB})`;
    const wallSpanW = ARENA.w - stoneOuter * 2;
    const wallSpanH = ARENA.h - stoneOuter * 2;
    const masonryThick = parapetOuter - stoneOuter;

    f.fillStyle = stoneBase;
    f.fillRect(stoneOuter, stoneOuter, wallSpanW, masonryThick);
    f.fillRect(stoneOuter, ARENA.h - parapetOuter, wallSpanW, masonryThick);
    f.fillRect(stoneOuter, stoneOuter, masonryThick, wallSpanH);
    f.fillRect(ARENA.w - parapetOuter, stoneOuter, masonryThick, wallSpanH);

    // Subtle top/left inner highlight bevel on outer stone wall
    f.fillStyle = stoneHi;
    f.fillRect(stoneOuter, stoneOuter, wallSpanW, 2);
    f.fillRect(stoneOuter, stoneOuter, 2, wallSpanH);

    // Stepped 2px mortar seams across top/bottom & left/right masonry
    f.fillStyle = '#07040b';
    for (let x = tile; x < ARENA.w - tile; x += tile) {
      f.fillRect(x, stoneOuter, 2, masonryThick);
      f.fillRect(x, ARENA.h - parapetOuter, 2, masonryThick);
    }
    for (let y = tile; y < ARENA.h - tile; y += tile) {
      f.fillRect(stoneOuter, y, masonryThick, 2);
      f.fillRect(ARENA.w - parapetOuter, y, masonryThick, 2);
    }

    // 4 Corner Sanctum Bastion Blocks
    const bastSize = pad - stoneOuter + 4;
    const corners = [
      [stoneOuter, stoneOuter],
      [ARENA.w - stoneOuter - bastSize, stoneOuter],
      [stoneOuter, ARENA.h - stoneOuter - bastSize],
      [ARENA.w - stoneOuter - bastSize, ARENA.h - stoneOuter - bastSize]
    ];
    for (const [bx, by] of corners) {
      f.fillStyle = '#050309';
      f.fillRect(bx - 2, by - 2, bastSize + 4, bastSize + 4);
      f.fillStyle = stoneHi;
      f.fillRect(bx, by, bastSize, bastSize);
      f.fillStyle = pal.wallMid || '#3b2438';
      f.fillRect(bx + 4, by + 4, bastSize - 8, bastSize - 8);
      f.fillStyle = pal.wallTrim || '#7d1d34';
      f.fillRect(bx + 8, by + 8, bastSize - 16, 2);
      f.fillRect(bx + 8, by + bastSize - 10, bastSize - 16, 2);
    }

    // Inner Sanctum Stone Parapet (50..56) & Crisp Collision Rim (54..56)
    f.fillStyle = pal.wallMid || '#3b2438';
    f.fillRect(pad - 6, pad - 6, ARENA.w - (pad - 6) * 2, 6);
    f.fillRect(pad - 6, ARENA.h - pad, ARENA.w - (pad - 6) * 2, 6);
    f.fillRect(pad - 6, pad - 6, 6, ARENA.h - (pad - 6) * 2);
    f.fillRect(ARENA.w - pad, pad - 6, 6, ARENA.h - (pad - 6) * 2);

    f.fillStyle = pal.wallTrim || '#7d1d34';
    f.fillRect(pad - 2, pad - 2, ARENA.w - (pad - 2) * 2, 2);
    f.fillRect(pad - 2, ARENA.h - pad, ARENA.w - (pad - 2) * 2, 2);
    f.fillRect(pad - 2, pad - 2, 2, ARENA.h - (pad - 2) * 2);
    f.fillRect(ARENA.w - pad, pad - 2, 2, ARENA.h - (pad - 2) * 2);

    // Subtle Blood Moon perimeter intensity on Cycle 1+ (Wave 51+)
    if (bloodMoonCycle >= 1) {
      const bmAlpha = Math.min(0.32, 0.12 + bloodMoonCycle * 0.05);
      f.fillStyle = `rgba(224, 36, 67, ${bmAlpha})`;
      f.fillRect(pad, pad, ARENA.w - pad * 2, 6);
      f.fillRect(pad, ARENA.h - pad - 6, ARENA.w - pad * 2, 6);
      f.fillRect(pad, pad + 6, 6, ARENA.h - (pad + 6) * 2);
      f.fillRect(ARENA.w - pad - 6, pad + 6, 6, ARENA.h - (pad + 6) * 2);

      f.fillStyle = `rgba(255, 79, 109, ${Math.min(0.5, bmAlpha + 0.14)})`;
      const cLen = 28;
      f.fillRect(pad + 2, pad + 2, cLen, 2);
      f.fillRect(pad + 2, pad + 2, 2, cLen);
      f.fillRect(ARENA.w - pad - 2 - cLen, pad + 2, cLen, 2);
      f.fillRect(ARENA.w - pad - 4, pad + 2, 2, cLen);
      f.fillRect(pad + 2, ARENA.h - pad - 4, cLen, 2);
      f.fillRect(pad + 2, ARENA.h - pad - 2 - cLen, 2, cLen);
      f.fillRect(ARENA.w - pad - 2 - cLen, ARENA.h - pad - 4, cLen, 2);
      f.fillRect(ARENA.w - pad - 4, ARENA.h - pad - 2 - cLen, 2, cLen);
    }
  }

  function stampPixelBlood(x, y, count = 4) {
    const f = floorCtx;
    for (let i = 0; i < count; i++) {
      const ang = rand(0, TAU);
      const dist = rand(2, 22);
      const bx = Math.round((x + Math.cos(ang) * dist) / 2) * 2;
      const by = Math.round((y + Math.sin(ang) * dist * 0.7) / 2) * 2;
      const sz = Math.random() < 0.4 ? 4 : 2;
      f.fillStyle = Math.random() < 0.5 ? 'rgba(96, 10, 24, 0.55)' : 'rgba(148, 18, 36, 0.45)';
      f.fillRect(bx, by, sz, 2);
    }
  }

  // --------------------------------------------------------------------------
  // 6. INPUT & GAME STATE
  // --------------------------------------------------------------------------
  // Hide touch controls completely by default on desktop/mouse/keyboard devices;
  // enable automatically only on true coarse-pointer mobile devices (or explicit #touch / touchstart).
  const prefersTouch =
    window.location.hash.includes('touch') ||
    (window.matchMedia &&
      window.matchMedia('(hover: none) and (pointer: coarse)').matches);

  const input = {
    mode: prefersTouch ? 'touch' : 'keyboard',
    keys: Object.create(null),
    keyOrder: Object.create(null),
    keySeq: 0,
    mouseX: window.innerWidth * 0.6,
    mouseY: window.innerHeight * 0.5,
    worldMouseX: ARENA.w * 0.6,
    worldMouseY: ARENA.h * 0.5,
    lastMoveAngle: 0,
    slashHeld: false,
    shieldHeld: false,
    joyId: null,
    joyOriginX: 0,
    joyOriginY: 0,
    joyDX: 0,
    joyDY: 0,
    joyMag: 0,
    slashTouchId: null,
    slashOriginX: 0,
    slashOriginY: 0,
    slashDragAngle: null,
    lastSlashReleaseAngle: null,
    slashHoldTime: 0,
    iaijutsuArmed: false,
    slashReleaseQueued: false,
    parryTouchId: null,
    dashTouchId: null,
    slashQueued: 0,
    freshSlashQueued: 0,
    shieldPressQueued: 0,
    dashQueued: 0
  };

  let autoFocusTimer = null;

  const state = {
    mode: 'title', // 'title' | 'playing' | 'paused' | 'gameover'
    partySize: 1,
    launchPartySize: 1,
    launchPlayers: [],
    runSeed: 0,
    waveRng: null,
    coopWipeSent: false,
    coopMenuOpen: false,
    _lastBannerWaveIdx: -1,
    youTagTimer: 0,
    debugRun: false,
    stickyDebugUrl: false,
    sandboxEmptyHold: false,
    submittedRun: false,
    lastSubmittedId: 0,
    lastSubmittedRank: 0,
    lastSubmittedIsCoop: false,
    leaderboardFilter: 'all',
    runToken: '',
    viewScale: 1,
    time: 0,
    runElapsedMs: 0,
    wavesCleared: 0,
    lastWaveClearTimeMs: 0,
    pbWavesCleared: Math.max(0, parseInt(safeGetStorage('sanctum_pb_wave', '0'), 10) || 0),
    runStartPb: 0,
    hitstop: 0,
    shake: 0,
    shakeX: 0,
    shakeY: 0,
    camX: ARENA.w / 2,
    camY: ARENA.h / 2,
    waveIndex: 0,
    currentWaveDef: null,
    currentWaveTitle: 'GATES OF ASH',
    currentWaveIsBoss: false,
    currentWaveIsWarden: false,
    waveBannerTimer: 0,
    deathPendingTimer: 0,
    pendingGroups: [],
    spawnRifts: [],
    waveClock: 0,
    waveClearDelay: 0,
    waveClearedAwarded: false,
    parriesLanded: 0,
    kills: 0,
    players: [],
    enemies: [],
    pickups: [],
    projectiles: [],
    projDecals: [],
    mortars: [],
    hazardZones: [],
    enemyArenaEffects: [],
    miasmaWaves: [],
    slashArcs: [],
    iaijutsuTrails: [],
    cutStreaks: [],
    shockwaves: [],
    afterImages: [],
    blinkTrails: [],
    particles: [],
    floatingTexts: [],
    chromaJolt: {
      timer: 0,
      maxTimer: 0.065,
      dirX: 1,
      dirY: 0,
      px: 2
    },
    lockedTarget: null,
    parryAlertActive: false,
    hudIntro: {
      active: false,
      elapsed: 0,
      duration: 0.80,
      fast: false,
      sigilOriginX: ARENA.w / 2,
      sigilOriginY: ARENA.h / 2 + 70,
      lockChimePlayed: false,
      phase: 'idle'
    },
    keycapHint: {
      active: false,
      fading: false,
      elapsed: 0,
      fadeTimer: 0,
      moved: false,
      usedCombat: false,
      dismissed: false
    }
  };

  function getEffectivePartySize() {
    const explicit = Math.round(Number(state.partySize) || 1);
    const roster = Array.isArray(state.players) ? state.players.length : 1;
    return clamp(Math.max(1, explicit, roster), 1, 4);
  }

  function syncTitlePb() {
    const pb = Math.max(
      state.pbWavesCleared || 0,
      parseInt(safeGetStorage('sanctum_pb_wave', '0'), 10) || 0
    );
    state.pbWavesCleared = pb;
    if (ui.titlePb) {
      ui.titlePb.textContent = '';
      ui.titlePb.classList.add('hidden');
    }
  }

  function createPlayerEntity(slot = 0, id = `p${slot + 1}`, x = ARENA.w / 2, y = ARENA.h / 2 + 70) {
    const pal = getPaletteForSlot(slot);
    const defaultCallsign = sanitizeCallsign(
      safeGetStorage('sanctum_name', ''),
      'WANDERER'
    );
    return {
      id,
      slot,
      clientId: '',
      isLocal: slot === 0,
      connected: true,
      callsign: defaultCallsign,
      name: defaultCallsign,
      paletteColor: pal.color,
      x,
      y,
      moveVelX: 0,
      moveVelY: 0,
      vx: 0,
      vy: 0,
      radius: 14,
      bulletRadius: 9,
      aimAngle: 0,
      lastMoveAngle: 0,
      facing: 1,
      hp: 100,
      maxHp: 100,
      hpTrail: 100,
      downed: false,
      reviveProgress: 0,
      reviveRescuers: 0,
      dashStamina: 3,
      maxDash: 3,
      dashTimer: 0,
      dashDuration: 0.18,
      dashBaseAngle: 0,
      dashCurAngle: 0,
      dashDirX: 1,
      dashDirY: 0,
      dashPostGrace: 0,
      iframes: 0,
      hurtFlash: 0,
      empowered: false,
      _localEmpowerChangeAt: 0,
      attackState: 'none', // 'none' | 'active' | 'recover' | 'dash_strike' | 'iaijutsu_charge' | 'iaijutsu_dash'
      attackKind: 'none', // 'none' | 'combo' | 'dash_strike' | 'iaijutsu_charge' | 'iaijutsu'
      comboStep: 0,
      comboStage: 1,
      comboResetTimer: 0,
      iaijutsuCharge: 0,
      iaijutsuReady: false,
      iaijutsuMaxed: false,
      iaijutsuPierceCue: false,
      iaijutsuRatio: 0,
      iaijutsuDashDist: 105,
      iaijutsuDashDur: 0.082,
      iaijutsuDashDmg: 38,
      iaijutsuDashKb: 180,
      iaijutsuCorridorW: 28,
      iaijutsuPierceShield: false,
      iaijutsuHitstop: 0.028,
      iaijutsuStartX: x,
      iaijutsuStartY: y,
      segPrevX: x,
      segPrevY: y,
      slashFlip: -1,
      slashElapsed: 0,
      postSlashTimer: 0,
      _swingHitstopApplied: false,
      stateTimer: 0,
      attackAngle: 0,
      hitSet: new Set(),
      // Smash Bros. Power-Shield + Endurance Bubble State
      shieldEndurance: 100,
      maxShieldEndurance: 100,
      shieldActive: false,
      shieldHoldElapsed: 0,
      shieldPowerWindow: 0,
      shieldRegenDelay: 0,
      shieldLockoutTimer: 0,
      shieldRepressCooldown: 0,
      shieldHitFlash: 0,
      parryDeflectGrace: 0,
      parryAttemptOpen: false,
      parryRecovery: 0,
      parryFlash: 0,
      parryOpenedAt: -1,
      parryAllowBonus: 0,
      slowTimer: 0,
      slowMaxTimer: 0,
      slowMult: 1.0,
      poisonTimer: 0,
      poisonMaxTimer: 0,
      poisonTickAccum: 0,
      poisonTickDmg: STATUS_EFFECT_CONFIG.poison.tickDamage,
      poisonTickInterval: STATUS_EFFECT_CONFIG.poison.tickInterval,
      animTime: 0,
      afterImageTick: 0
    };
  }

  const player = createPlayerEntity(0, 'p1', ARENA.w / 2, ARENA.h / 2 + 70);
  state.players = [player];

  // --------------------------------------------------------------------------
  // 6B. CO-OP WEBSOCKET CLIENT, SNAPSHOT RECONCILER & LOBBY UI CONTROLLER
  // --------------------------------------------------------------------------
  const coopHudRowsBySlot = new Map();
  let callsignSyncDebounceTimer = null;
  const copyFlashTimers = new WeakMap();

  function findPlayerBySlotOrClientId(slot, clientId = '') {
    if (!Array.isArray(state.players)) return null;
    if (clientId) {
      const byId = state.players.find((p) => p && p.clientId === clientId);
      if (byId) return byId;
    }
    if (typeof slot === 'number' && Number.isFinite(slot)) {
      const bySlot = state.players.find((p) => p && p.slot === slot);
      if (bySlot) return bySlot;
    }
    return null;
  }

  function setLobbyStatus(message = '', kind = 'info') {
    if (!ui.lobbyStatus) return;
    if (!message) {
      ui.lobbyStatus.textContent = '';
      ui.lobbyStatus.className = 'lobby-status hidden';
      return;
    }
    ui.lobbyStatus.textContent = message;
    ui.lobbyStatus.className = `lobby-status ${kind === 'error' ? 'error' : 'info'}`;
  }

  function setLobbyRoomHint(message = '', kind = '') {
    if (!ui.lobbyRoomHint) return;
    if (!message) {
      ui.lobbyRoomHint.textContent = '';
      ui.lobbyRoomHint.className = 'lobby-room-hint hidden';
      return;
    }
    ui.lobbyRoomHint.textContent = message;
    ui.lobbyRoomHint.className = `lobby-room-hint ${kind}`;
  }

  const lobbySlotEls = [];
  const lobbySlotState = [null, null, null, null];

  function commitSelfLobbyCallsign(rawVal, immediate = false) {
    const apply = () => {
      const clean = sanitizeCallsign(rawVal, 'WANDERER');
      safeSetStorage('sanctum_name', clean);
      if (ui.lobbyCallsignInput && document.activeElement !== ui.lobbyCallsignInput) {
        ui.lobbyCallsignInput.value = clean;
      }
      if (net.connected) net.setCallsign(clean);
    };
    if (callsignSyncDebounceTimer) {
      clearTimeout(callsignSyncDebounceTimer);
      callsignSyncDebounceTimer = null;
    }
    if (immediate) {
      apply();
    } else {
      callsignSyncDebounceTimer = setTimeout(apply, 220);
    }
  }

  function openInvitePanel() {
    if (!net.roomCode || !ui.lobbyInvitePanel) return;
    const url = buildShareableRoomUrl(net.roomCode);
    if (ui.lobbyInviteCode) ui.lobbyInviteCode.textContent = net.roomCode;
    if (ui.lobbyInviteUrl) ui.lobbyInviteUrl.textContent = url;
    ui.lobbyInvitePanel.classList.remove('hidden');
  }

  function closeInvitePanel() {
    ui.lobbyInvitePanel?.classList.add('hidden');
  }

  function ensureLobbyAvatarStage() {
    if (!ui.lobbyRosterList || lobbySlotEls.length === 4) return;
    ui.lobbyRosterList.innerHTML = '';

    for (let slot = 0; slot < 4; slot++) {
      const pal = getPaletteForSlot(slot);
      const root = document.createElement('div');
      root.className = 'lobby-avatar-slot empty';
      root.setAttribute('role', 'listitem');
      root.dataset.slot = String(slot);
      root.style.setProperty('--slot-accent', pal.color);

      // Character Panel (tapping anywhere on your own panel toggles Ready; tapping anywhere on an empty panel opens Invite!)
      const panel = document.createElement('div');
      panel.className = 'lobby-avatar-panel';

      const top = document.createElement('div');
      top.className = 'lobby-avatar-top';
      const youTag = document.createElement('span');
      youTag.className = 'lobby-you-tag hidden';
      youTag.title = 'YOU';
      youTag.setAttribute('aria-label', 'YOU');
      youTag.innerHTML = '<svg class="lobby-you-chevron" viewBox="0 0 7 5" width="7" height="5" shape-rendering="crispEdges" aria-hidden="true"><path d="M0 0h7v1H6v1H5v1H4v1H3V3H2V2H1V1H0z" fill="currentColor"/></svg>';
      const roleTag = document.createElement('span');
      roleTag.className = 'lobby-role-tag hidden';
      roleTag.title = 'HOST';
      roleTag.setAttribute('aria-label', 'HOST');
      roleTag.innerHTML = '<svg class="lobby-host-crown" viewBox="0 0 9 6" width="9" height="6" shape-rendering="crispEdges" aria-hidden="true"><rect x="0" y="1" width="1" height="4" fill="currentColor"/><rect x="8" y="1" width="1" height="4" fill="currentColor"/><rect x="4" y="0" width="1" height="4" fill="currentColor"/><rect x="1" y="3" width="7" height="1" fill="currentColor"/><rect x="0" y="5" width="9" height="1" fill="currentColor"/><rect x="2" y="2" width="1" height="1" fill="currentColor"/><rect x="6" y="2" width="1" height="1" fill="currentColor"/></svg>';
      const pingTag = document.createElement('span');
      pingTag.className = 'lobby-slot-ping hidden';
      top.append(youTag, roleTag, pingTag);

      const avatarCanvas = document.createElement('canvas');
      avatarCanvas.className = 'lobby-avatar-canvas';
      avatarCanvas.width = 64;
      avatarCanvas.height = 64;

      const statusBadge = document.createElement('span');
      statusBadge.className = 'lobby-ready-badge';
      statusBadge.textContent = '+ INVITE';

      panel.append(top, avatarCanvas, statusBadge);

      panel.addEventListener('click', () => {
        const st = lobbySlotState[slot];
        if (st && st.isSelf && net.connected) {
          sfx.ensure();
          net.toggleReady();
        } else if (!st && net.roomCode) {
          sfx.ensure();
          openInvitePanel();
        }
      });

      // Player Nameplate cleanly separated below the character panel
      const nameWrap = document.createElement('div');
      nameWrap.className = 'lobby-avatar-name-wrap';

      const nameLabel = document.createElement('span');
      nameLabel.className = 'lobby-avatar-name hidden';
      nameLabel.textContent = '';

      const nameInput = document.createElement('input');
      nameInput.className = 'lobby-avatar-name-input hidden';
      nameInput.type = 'text';
      nameInput.maxLength = 14;
      nameInput.placeholder = 'WANDERER';
      nameInput.autocomplete = 'off';
      nameInput.spellcheck = false;
      nameInput.setAttribute('aria-label', 'Your display name');

      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'px-btn px-btn-primary lobby-avatar-done-btn';
      doneBtn.textContent = 'OK';
      doneBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        nameInput.blur();
      });

      nameInput.addEventListener('click', (ev) => ev.stopPropagation());
      nameInput.addEventListener('input', () => {
        commitSelfLobbyCallsign(nameInput.value, false);
      });
      nameInput.addEventListener('change', () => {
        const clean = sanitizeCallsign(nameInput.value, 'WANDERER');
        nameInput.value = clean;
        commitSelfLobbyCallsign(clean, true);
      });
      nameInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          const clean = sanitizeCallsign(nameInput.value, 'WANDERER');
          nameInput.value = clean;
          commitSelfLobbyCallsign(clean, true);
          nameInput.blur();
        }
      });

      nameWrap.append(nameLabel, nameInput, doneBtn);

      // Tapping an empty slot's OPEN nameplate also opens Invite cleanly
      root.addEventListener('click', (ev) => {
        if (ev.target === panel || panel.contains(ev.target)) return;
        const st = lobbySlotState[slot];
        if (!st && net.roomCode) {
          sfx.ensure();
          openInvitePanel();
        }
      });

      panel.insertBefore(nameWrap, statusBadge);
      root.append(panel);
      ui.lobbyRosterList.appendChild(root);
      lobbySlotEls.push({
        slot,
        pal,
        root,
        panel,
        canvas: avatarCanvas,
        ctx: avatarCanvas.getContext('2d'),
        youTag,
        roleTag,
        pingTag,
        nameLabel,
        nameInput,
        doneBtn,
        statusBadge
      });
    }
  }

  function renderLobbyAvatars(ts = performance.now()) {
    if (!atlas.loaded || !ui.lobbyScreen || ui.lobbyScreen.classList.contains('hidden')) return;
    if (!ui.lobbyRoomView || ui.lobbyRoomView.classList.contains('hidden')) return;
    if (lobbySlotEls.length !== 4) return;

    const t = ts * 0.001;
    for (let slot = 0; slot < 4; slot++) {
      const rec = lobbySlotEls[slot];
      const st = lobbySlotState[slot];
      const c = rec.ctx;
      const pal = rec.pal;
      c.imageSmoothingEnabled = false;
      c.clearRect(0, 0, 64, 64);

      if (st) {
        // Occupied dark-fantasy shrine pedestal + cloak-tinted sigil + rising pixel embers + live hero sprite
        const ready = Boolean(st.ready);
        const pulse = 0.5 + 0.5 * Math.sin(t * (ready ? 5.2 : 2.6) + slot * 1.3);

        // Stepped stone altar plinth
        c.fillStyle = '#06030a';
        c.fillRect(10, 52, 44, 10);
        c.fillRect(14, 50, 36, 12);
        c.fillStyle = '#1c1428';
        c.fillRect(12, 52, 40, 7);
        c.fillRect(16, 50, 32, 9);

        // Top glowing sigil rim in cloak color (or mint-boosted when READY)
        c.fillStyle = ready ? '#7df4a8' : pal.color;
        c.globalAlpha = ready ? 0.72 + pulse * 0.25 : 0.45 + pulse * 0.2;
        c.fillRect(16, 50, 32, 2);
        c.fillRect(12, 52, 4, 2);
        c.fillRect(48, 52, 4, 2);
        c.globalAlpha = ready ? 0.22 + pulse * 0.14 : 0.12;
        c.fillRect(18, 46, 28, 4);

        // Rising cloak-colored pixel embers
        const emberCount = ready ? 5 : 3;
        for (let k = 0; k < emberCount; k++) {
          const cycle = (t * (ready ? 0.85 : 0.45) + k * 0.27 + slot * 0.19) % 1;
          const ex = Math.round(18 + ((k * 11 + slot * 7) % 28));
          const ey = Math.round(50 - cycle * 38);
          c.globalAlpha = Math.max(0, (1 - cycle) * (ready ? 0.85 : 0.5));
          c.fillStyle = ready && k % 2 === 0 ? '#ffffff' : pal.color;
          c.fillRect(ex, ey, 2, 2);
        }
        c.globalAlpha = 1;

        // Feet-anchored live 2x hero sprite standing on the shrine pedestal
        const group = ready ? 'player_parry' : 'player_idle';
        const frameCount = ready ? 2 : 4;
        const frameIdx = Math.floor(t * (ready ? 3.5 : 5)) % frameCount;
        const spr = atlas.getPlayerSprite(slot, group, frameIdx, false);
        if (spr) {
          c.drawImage(spr, 0, -4, 64, 64);
        }
      } else {
        // Vacant dark-fantasy shrine pedestal + dim hooded pixel silhouette + breathing '+' rune
        const breath = 0.35 + 0.3 * Math.sin(t * 2.2 + slot * 1.1);
        c.fillStyle = '#07040b';
        c.fillRect(12, 52, 40, 8);
        c.fillStyle = '#140e1d';
        c.fillRect(14, 52, 36, 5);
        c.fillStyle = '#2d223b';
        c.fillRect(16, 50, 32, 2);

        // Minimal shadowed hooded silhouette outline on pixel grid
        c.fillStyle = 'rgba(30, 22, 42, 0.72)';
        c.fillRect(26, 16, 12, 10); // hood
        c.fillRect(24, 20, 16, 8);
        c.fillRect(22, 28, 20, 16); // cloak shoulders & torso
        c.fillRect(20, 36, 24, 14); // cloak hem
        c.fillStyle = '#0b0711';
        c.fillRect(28, 20, 8, 6); // hood void

        // Cloak-tinted breathing '+' invite rune in center
        c.globalAlpha = breath;
        c.fillStyle = pal.color;
        c.fillRect(31, 31, 2, 8);
        c.fillRect(28, 34, 8, 2);
        c.fillRect(30, 50, 4, 2);
        c.globalAlpha = 1;
      }
    }
  }

  function renderLobbyModal() {
    if (!ui.lobbyScreen) return;
    const isConnected = Boolean(net.connected && net.roomCode);

    ui.lobbyCard?.classList.toggle('in-room', isConnected);
    if (ui.lobbyEntryView) {
      ui.lobbyEntryView.classList.toggle('hidden', isConnected);
    }
    if (ui.lobbyRoomView) {
      ui.lobbyRoomView.classList.toggle('hidden', !isConnected);
    }

    if (!isConnected) {
      closeInvitePanel();
      for (let i = 0; i < 4; i++) lobbySlotState[i] = null;
      if (ui.lobbyCallsignInput && document.activeElement !== ui.lobbyCallsignInput) {
        const stored = safeGetStorage('sanctum_name', '');
        if (!ui.lobbyCallsignInput.value && stored) {
          ui.lobbyCallsignInput.value = sanitizeCallsign(stored, '');
        }
      }
      if (ui.btnCreateRoom) ui.btnCreateRoom.disabled = Boolean(net.connecting);
      if (ui.btnJoinToggle) ui.btnJoinToggle.disabled = Boolean(net.connecting);
      if (ui.btnJoinRoom) ui.btnJoinRoom.disabled = Boolean(net.connecting);
      return;
    }

    ensureLobbyAvatarStage();

    if (ui.lobbyRoomCode) {
      ui.lobbyRoomCode.textContent = net.roomCode;
    }

    const roster = (Array.isArray(net.roster) ? net.roster : [])
      .filter(Boolean)
      .sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));

    if (ui.lobbyPartyCount) {
      ui.lobbyPartyCount.textContent = `${roster.length}/4`;
    }

    for (let slot = 0; slot < 4; slot++) {
      const rec = lobbySlotEls[slot];
      const member = roster.find((r) => (r.slot ?? -1) === slot) || null;

      if (member) {
        const isSelf = Boolean(
          (member.clientId && member.clientId === net.clientId) ||
            (!member.clientId && slot === net.slot)
        );
        const isHostMember = Boolean(
          member.isHost || (member.clientId && member.clientId === net.hostClientId)
        );
        const rawPing = isSelf && net.pingMs > 0 ? net.pingMs : member.pingMs;
        const isReady = Boolean(member.ready);
        const callsign = member.callsign || 'WANDERER';

        lobbySlotState[slot] = { slot, callsign, isSelf, isHost: isHostMember, ready: isReady };

        rec.root.classList.add('occupied');
        rec.root.classList.remove('empty');
        rec.root.classList.toggle('is-self', isSelf);
        rec.root.classList.toggle('is-ready', isReady);
        rec.youTag?.classList.toggle('hidden', !isSelf);
        rec.roleTag.classList.toggle('hidden', !isHostMember);
        if (typeof rawPing === 'number' && rawPing > 0) {
          rec.pingTag.textContent = `${Math.round(rawPing)}MS`;
          rec.pingTag.classList.remove('hidden');
        } else {
          rec.pingTag.classList.add('hidden');
        }

        if (isSelf) {
          rec.nameLabel.classList.add('hidden');
          rec.nameInput.classList.remove('hidden');
          if (document.activeElement !== rec.nameInput) {
            rec.nameInput.value = callsign;
          }
          rec.statusBadge.textContent = isReady ? 'READY' : 'READY?';
          rec.statusBadge.classList.toggle('has-check', isReady);
          rec.statusBadge.classList.toggle('is-prompt', !isReady);
        } else {
          rec.nameInput.classList.add('hidden');
          rec.nameLabel.classList.remove('hidden');
          rec.nameLabel.textContent = callsign;
          rec.statusBadge.textContent = isReady ? 'READY' : 'WAIT';
          rec.statusBadge.classList.remove('is-prompt');
          rec.statusBadge.classList.toggle('has-check', isReady);
        }

        rec.statusBadge.classList.toggle('ready', isReady);
      } else {
        lobbySlotState[slot] = null;
        rec.root.classList.remove('occupied', 'is-self', 'is-ready');
        rec.root.classList.add('empty');
        rec.youTag?.classList.add('hidden');
        rec.roleTag.classList.add('hidden');
        rec.pingTag.classList.add('hidden');
        rec.nameInput.classList.add('hidden');
        rec.nameLabel.classList.add('hidden');
        rec.nameLabel.textContent = '';
        rec.statusBadge.classList.remove('ready');
        rec.statusBadge.textContent = 'INVITE';
        rec.statusBadge.classList.remove('is-prompt', 'has-check');
      }
    }

    renderLobbyAvatars();

    const others = roster.filter(
      (m) =>
        !(
          (m.clientId && m.clientId === net.clientId) ||
          (!m.clientId && (m.slot ?? -1) === net.slot)
        )
    );
    const othersReady = others.every((m) => Boolean(m && m.ready));
    const hostCanLaunch = Boolean(net.isHost && roster.length >= 1 && roster.length <= 4 && othersReady);

    if (ui.btnLaunchCoop) {
      ui.btnLaunchCoop.classList.toggle('hidden', !net.isHost);
      ui.btnLaunchCoop.disabled = !hostCanLaunch;
    }

    if (net.isHost) {
      if (!hostCanLaunch && roster.length > 1) {
        setLobbyRoomHint('WAITING FOR ALLIES TO READY', '');
      } else if (roster.length > 1) {
        setLobbyRoomHint('PARTY READY — LAUNCH', 'ready');
      } else {
        setLobbyRoomHint(hostCanLaunch ? 'SOLO — LAUNCH' : '', hostCanLaunch ? 'ready' : '');
      }
    } else if (!net.ready) {
      setLobbyRoomHint(document.body.classList.contains('touch-active') || input.mode === 'touch' ? 'TAP YOUR CARD TO READY UP' : 'CLICK YOUR CARD TO READY UP', '');
    } else {
      setLobbyRoomHint('READY — WAITING FOR HOST', 'ready');
    }
  }

  function clearRoomQueryFromUrl() {
    try {
      if (!window.location.search) return;
      const url = new URL(window.location.href);
      if (url.searchParams.has('room') || url.searchParams.has('ROOM')) {
        url.searchParams.delete('room');
        url.searchParams.delete('ROOM');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // Ignore history API errors
    }
  }

  function setLobbyJoinExpanded(expanded, focusInput = false) {
    const open = Boolean(expanded);
    ui.lobbyJoinGroup?.classList.toggle('hidden', !open);
    ui.btnJoinToggle?.classList.toggle('is-active', open);
    ui.btnJoinToggle?.setAttribute('aria-expanded', String(open));
    if (!open && document.activeElement === ui.lobbyCodeInput) {
      ui.lobbyCodeInput?.blur();
      syncKeyboardOpenState();
    } else if (open && focusInput && ui.lobbyCodeInput) {
      ui.lobbyCodeInput.focus();
      syncKeyboardOpenState();
    }
  }

  function openLobbyModal() {
    if (isTextInputFocused()) document.activeElement?.blur();
    state.coopMenuOpen = false;
    ui.titleScreen?.classList.add('hidden');
    ui.pauseScreen?.classList.add('hidden');
    ui.endScreen?.classList.add('hidden');
    ui.leaderboardScreen?.classList.add('hidden');
    setLobbyJoinExpanded(false, false);
    if (ui.lobbyCodeInput) ui.lobbyCodeInput.value = '';
    syncKeyboardOpenState();
    if (ui.lobbyCallsignInput && !ui.lobbyCallsignInput.value) {
      const saved = safeGetStorage('sanctum_name', '');
      if (saved) ui.lobbyCallsignInput.value = sanitizeCallsign(saved, '');
    }
    setLobbyStatus('');
    ui.lobbyScreen?.classList.remove('hidden');
    renderLobbyModal();
  }

  function resetArenaBackdropForTitle(preserveParty = false) {
    state.enemies.length = 0;
    state.spawnRifts.length = 0;
    state.pendingGroups = [];
    state.projectiles.length = 0;
    state.mortars.length = 0;
    state.hazardZones.length = 0;
    state.enemyArenaEffects.length = 0;
    state.miasmaWaves.length = 0;
    state.pickups.length = 0;
    state.slashArcs.length = 0;
    state.iaijutsuTrails.length = 0;
    state.cutStreaks.length = 0;
    state.shockwaves.length = 0;
    state.afterImages.length = 0;
    state.blinkTrails.length = 0;
    state.particles.length = 0;
    state.floatingTexts.length = 0;
    state.chromaJolt.timer = 0;
    state.hitstop = 0;
    state.shake = 0;
    state.shakeX = 0;
    state.shakeY = 0;
    state.waveBannerTimer = 0;
    state.deathPendingTimer = 0;
    state.parryAlertActive = false;
    state.lockedTarget = null;
    state._bossDropWaveLedger = null;
    state.waveIndex = 0;
    state.currentWaveIsBoss = false;
    state.currentWaveIsWarden = false;

    if (!preserveParty) {
      player.slot = 0;
      player.id = 'p1';
      player.clientId = '';
      player.isLocal = true;
      player.connected = true;
      player.paletteColor = PLAYER_PALETTES[0].color;
      state.players = [player];
      state.partySize = 1;
    }
    resetPlayerForRun(player, player.slot || 0);
    player.iframes = 0;
    player.hurtFlash = 0;

    applyArenaLayoutForWave(ARENA, state.players, 1);
    resetPlayerPredictionState(player);
    for (let i = 0; i < state.players.length; i++) {
      const pl = state.players[i];
      if (!pl) continue;
      resetPlayerPredictionState(pl);
      pl._isHostPeerRef = Boolean(net.isHost && pl !== player);
      if (Array.isArray(pl._peerSnapBuf)) pl._peerSnapBuf.length = 0;
      pl._peerClockOffsetMs = NaN;
      pl._peerRenderTimeMs = NaN;
    }
    paintBaseArenaFloor(ARENA_LAYOUTS[0], 0);
    snapCameraToViewport(false);
  }

  function closeLobbyModal() {
    if (net.active || net.connecting) {
      net.leaveRoom();
    }
    clearRoomQueryFromUrl();
    ui.lobbyScreen?.classList.add('hidden');
    ui.hud?.classList.add('hidden');
    ui.bossHud?.classList.add('hidden');
    ui.waveBanner?.classList.add('hidden');
    state.mode = 'title';
    state.coopMenuOpen = false;
    resetArenaBackdropForTitle(false);
    syncControlOverlays();
    syncTitlePb();
    ui.titleScreen?.classList.remove('hidden');
  }

  async function handleCreateRoom() {
    if (net.connecting) return;
    sfx.ensure();
    const rawName =
      ui.lobbyCallsignInput?.value || safeGetStorage('sanctum_name', '') || 'WANDERER';
    const callsign = sanitizeCallsign(rawName, 'WANDERER');
    if (ui.lobbyCallsignInput) ui.lobbyCallsignInput.value = callsign;
    safeSetStorage('sanctum_name', callsign);

    setLobbyStatus('FORGING SANCTUM ROOM...', 'info');
    if (ui.btnCreateRoom) ui.btnCreateRoom.disabled = true;
    if (ui.btnJoinToggle) ui.btnJoinToggle.disabled = true;
    if (ui.btnJoinRoom) ui.btnJoinRoom.disabled = true;

    try {
      await net.createRoom(callsign);
      setLobbyStatus('');
      setLobbyJoinExpanded(false, false);
      renderLobbyModal();
    } catch (err) {
      setLobbyStatus(String(err?.message || 'COULD NOT CREATE SANCTUM ROOM').toUpperCase(), 'error');
      renderLobbyModal();
    } finally {
      if (ui.btnCreateRoom) ui.btnCreateRoom.disabled = false;
      if (ui.btnJoinToggle) ui.btnJoinToggle.disabled = false;
      if (ui.btnJoinRoom) ui.btnJoinRoom.disabled = false;
    }
  }

  async function handleJoinRoom(explicitCode = '') {
    if (net.connecting) return;
    sfx.ensure();
    const candidate = explicitCode || ui.lobbyCodeInput?.value || '';
    const code = normalizeRoomCode(candidate);
    if (!code) {
      setLobbyJoinExpanded(true, true);
      setLobbyStatus('ENTER A VALID 4-CHARACTER ROOM CODE', 'error');
      return;
    }
    if (ui.lobbyCodeInput) ui.lobbyCodeInput.value = code;

    const rawName =
      ui.lobbyCallsignInput?.value || safeGetStorage('sanctum_name', '') || 'WANDERER';
    const callsign = sanitizeCallsign(rawName, 'WANDERER');
    if (ui.lobbyCallsignInput) ui.lobbyCallsignInput.value = callsign;
    safeSetStorage('sanctum_name', callsign);

    setLobbyStatus(`JOINING ROOM ${code}...`, 'info');
    if (ui.btnCreateRoom) ui.btnCreateRoom.disabled = true;
    if (ui.btnJoinToggle) ui.btnJoinToggle.disabled = true;
    if (ui.btnJoinRoom) ui.btnJoinRoom.disabled = true;

    try {
      await net.joinRoom(code, callsign);
      setLobbyStatus('');
      setLobbyJoinExpanded(false, false);
      renderLobbyModal();
    } catch (err) {
      setLobbyStatus(String(err?.message || 'COULD NOT JOIN SANCTUM ROOM').toUpperCase(), 'error');
      renderLobbyModal();
    } finally {
      if (ui.btnCreateRoom) ui.btnCreateRoom.disabled = false;
      if (ui.btnJoinToggle) ui.btnJoinToggle.disabled = false;
      if (ui.btnJoinRoom) ui.btnJoinRoom.disabled = false;
    }
  }

  async function copyTextWithButtonFlash(btn, text, defaultLabel) {
    if (!text) return false;
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (btn) {
      const prevTimer = copyFlashTimers.get(btn);
      if (prevTimer) clearTimeout(prevTimer);
      btn.textContent = copied ? 'COPIED!' : 'COPY FAILED';
      const timer = setTimeout(() => {
        btn.textContent = defaultLabel;
      }, 1200);
      copyFlashTimers.set(btn, timer);
    }
    return copied;
  }

  function showWaveBannerForIndex(waveIdx, customTitle = '') {
    const safeIdx = Math.max(0, Math.trunc(Number(waveIdx) || 0));
    if (state._lastBannerWaveIdx === safeIdx) return;
    state._lastBannerWaveIdx = safeIdx;

    const waveNumber = safeIdx + 1;
    const def = state.currentWaveDef || buildWaveDefinition(waveNumber, getEffectivePartySize());

    if (safeIdx > 0) {
      clearHudIntro();
      clearKeycapHint();
    }

    if (ui.bannerSub) {
      ui.bannerSub.textContent = `WAVE ${waveNumber}`;
    }
    if (ui.bannerTitle) {
      ui.bannerTitle.textContent =
        def.isBossWave || def.isWardenWave ? (customTitle || def.title) : '';
    }
    if (ui.waveBanner) {
      ui.waveBanner.style.opacity = '1';
      ui.waveBanner.classList.remove('hidden');
    }
    state.waveBannerTimer = 1.0;
  }

  function hydrateEnemyForSimulation(e, se = null, forHostAuthority = false) {
    const type = (se && se.type) || e?.type || 'ghoul';
    const cfg = ARCHETYPE_DEFS[type] || ARCHETYPE_DEFS.ghoul;
    const isWarden = Boolean(se?.isWarden ?? e?.isWarden ?? WARDEN_IDS.includes(type));
    const isMajorBoss = Boolean(se?.isMajorBoss ?? e?.isMajorBoss ?? BOSS_IDS.includes(type));
    const isBoss = Boolean(se?.isBoss ?? e?.isBoss ?? (isWarden || isMajorBoss));
    const isElite = Boolean((se?.isElite ?? e?.isElite) && !isBoss);
    const defaultSpd = Math.round(
      (cfg.speed ?? cfg.speedMax ?? 140) * (isElite ? 1.1 : 1.0)
    );

    const target = e || {
      id: se?.id || `enemy_net_${Math.random().toString(36).slice(2, 8)}`,
      x: se?.x ?? ARENA.w * 0.5,
      y: se?.y ?? ARENA.h * 0.3,
      z: se?.z ?? 0,
      hp: se?.hp ?? cfg.baseHp,
      maxHp: se?.maxHp ?? cfg.baseHp,
      hpTrail: se?.hp ?? cfg.baseHp,
      hurtFlash: 0,
      animTime: rand(0, 4),
      strafeSeed: Math.random() < 0.5 ? -1 : 1,
      crownSeed: rand(0, TAU)
    };

    target.type = type;
    target.role = se?.rl || target.role || cfg.role || null;
    target.category = cfg.category;
    target.title = cfg.title;
    target.bossTitle = isBoss ? cfg.title : null;
    target.bossKind = cfg.bossKind || null;
    target.isBoss = isBoss;
    target.isWarden = isWarden;
    target.isMajorBoss = isMajorBoss;
    target.isElite = isElite;
    target.bloodCrowned = isElite;
    target.tier = cfg.tier;
    target.surroundRing = cfg.ring;
    if (typeof target.surroundSlot !== 'number') target.surroundSlot = -1;
    target.radius = cfg.radius + (isElite ? 2 : 0);
    target.weight = cfg.weight * (isElite ? 1.35 : 1.0);
    if (typeof target.baseSpeed !== 'number' || target.baseSpeed <= 0) {
      target.baseSpeed = defaultSpd;
    }
    if (typeof target.speed !== 'number' || target.speed <= 0) {
      target.speed = target.baseSpeed;
    }
    target.tokenCost = cfg.tokenCost || 1.0;
    if (typeof target.tokenHeld !== 'number') target.tokenHeld = 0;
    target.frontalShieldHalfArc = cfg.frontalShieldHalfArc || 0;
    target.backstabMult = cfg.backstabMult || 1.0;
    target.parryStaggerDuration =
      cfg.parryStaggerDuration ||
      (type === 'wraith' ? 2.6 : isMajorBoss ? 1.4 : 2.1);
    target.stuckAxeMult = cfg.stuckAxeMult || 1.45;
    target.bullCharger = Boolean(cfg.bullCharger);
    target.spriteGroup = cfg.spriteGroup;
    target.spriteTint = cfg.spriteTint;
    target.spriteScale = cfg.spriteScale || 2;

    if (!(target.hitTargets instanceof Set)) target.hitTargets = new Set();
    if (!target.threatByPlayer || typeof target.threatByPlayer !== 'object') {
      target.threatByPlayer = Object.create(null);
    }
    if (!Array.isArray(target.tetherTargets)) target.tetherTargets = [];
    if (!Array.isArray(target.mortarTargets)) target.mortarTargets = [];
    if (!Array.isArray(target.orbitingMoons)) target.orbitingMoons = [];
    if (!Array.isArray(target.activeFissures)) target.activeFissures = [];
    if (!Array.isArray(target.orbOffsets)) target.orbOffsets = [0];
    if (typeof target.attackCooldown !== 'number') target.attackCooldown = 0.55;
    if (typeof target.blinkCooldown !== 'number') target.blinkCooldown = 1.6;
    if (typeof target.sidestepCooldown !== 'number') target.sidestepCooldown = 0;
    if (typeof target.leapDuration !== 'number') target.leapDuration = 0.7;
    if (typeof target.miasmaParity !== 'number') target.miasmaParity = 1;
    if (typeof target.chainsLeft !== 'number') target.chainsLeft = 0;
    if (typeof target.smashChainsLeft !== 'number') target.smashChainsLeft = 0;
    if (typeof target.moveCounter !== 'number') target.moveCounter = 0;
    if (typeof target.staggerImmuneTimer !== 'number') target.staggerImmuneTimer = 0;

    if (se) {
      target.dead = false;
      target.vx = se.vx ?? 0;
      target.vy = se.vy ?? 0;
      target.facing = se.facing || 1;
      target.hp = se.hp;
      target.maxHp = Math.max(1, se.maxHp || se.hp || cfg.baseHp);
      target.aiState = se.aiState || cfg.initialState;
      target.aiTimer = se.aiTimer ?? 0;
      target.windupDuration = se.windupDuration ?? cfg.windupDuration;
      target.lockDuration = se.lockDuration ?? cfg.lockDuration;
      target.telegraphLocked = Boolean(se.telegraphLocked);
      target.lockX = se.lockX ?? se.x;
      target.lockY = se.lockY ?? se.y;
      target.strikeAngle = se.strikeAngle ?? 0;
      target.safeAngle = se.safeAngle ?? 0;
      if (typeof se.guardAngle === 'number') target.guardAngle = se.guardAngle;
      target.targetX = se.targetX ?? se.x;
      target.targetY = se.targetY ?? se.y;
      target.chargeOriginX = se.chargeOriginX ?? se.x;
      target.chargeOriginY = se.chargeOriginY ?? se.y;
      target.anchorX = se.anchorX ?? se.x;
      target.anchorY = se.anchorY ?? se.y;
      target.leapTargetX = se.leapTargetX ?? se.x;
      target.leapTargetY = se.leapTargetY ?? se.y;
      target.blinkOriginX = se.blinkOriginX ?? se.x;
      target.blinkOriginY = se.blinkOriginY ?? se.y;
      target.blinkDestX = se.blinkDestX ?? se.x;
      target.blinkDestY = se.blinkDestY ?? se.y;
      target.shadowGlyphTimer = se.shadowGlyphTimer ?? 0;
      target.oneShotFlashTimer = se.oneShotFlashTimer ?? 0;
      target.axeStuckTimer = se.axeStuckTimer ?? 0;
      target.staggerTimer = se.staggerTimer ?? 0;
      target.phaseRoarTimer = se.phaseRoarTimer ?? 0;
      target.invulnTimer = se.invulnTimer ?? se.phaseRoarTimer ?? 0;
      target.invulnMaxTimer =
        se.invulnMaxTimer ?? (isMajorBoss ? BOSS_INVULN_DURATION : 1.25);
      target.invulnerable = Boolean(
        se.invulnerable || target.invulnTimer > 0 || target.phaseRoarTimer > 0
      );
      target.pendingPhase = se.pendingPhase ?? 0;
      target.immuneFlashTimer = Math.max(target.immuneFlashTimer || 0, se.imf ?? 0);
      target.isBossMinion = Boolean(se.bm ?? target.isBossMinion);
      target.isSummonedMinion = Boolean(se.sm ?? target.isSummonedMinion);
      target.meleeAttackType = se.mat || '';
      target.meleeComboStep = se.mcb || 0;
      target.meleeComboTotal = se.mct || 0;
      target.sweepDir = se.swd === -1 ? -1 : 1;
      if (se.sbf > 0) target.shieldBlockFlash = Math.max(target.shieldBlockFlash || 0, se.sbf);
      target.summonTargets = Array.isArray(se.smt)
        ? se.smt.map((pt) => ({ x: pt.x, y: pt.y }))
        : [];
      target.punishTimer = se.punishTimer ?? 0;
      target.spawnTimer = se.spawnTimer ?? 0;
      target.maxSpawnTimer = se.maxSpawnTimer ?? (isBoss ? 0.6 : 0.45);
      target.parryable = Boolean(se.parryable);
      if (!target.parryable) target._parryClaimed = false;
      target.unblockableMove = Boolean(se.unblockableMove);
      target.phase = se.phase || 1;
      const thFracs = getBossPhaseThresholds(type);
      target.phaseThresholds = thFracs ? [...thFracs] : [];
      target.phaseThresholdHps = computeBossThresholdHps(target.maxHp, type);
      target.maxPhases =
        se.maxPhases || (thFracs ? thFracs.length + 1 : 1);
      target.enraged = Boolean(se.enraged);
      target.avenging = Boolean(se.avenging);
      target.sentinelRole = se.sentinelRole || null;
      target.duoGroupId = se.duoGroupId || null;
      target._heavyScissorRole = Boolean(se._heavyScissorRole);
      target.chanterTethered = Boolean(se.chanterTethered);
      target.tetherTargetIds = Array.isArray(se.tetherTargetIds) ? se.tetherTargetIds : [];
      target.volleyCount = se.volleyCount || 1;
      target.guillotineCount = se.guillotineCount || 3;
      target.mortarTargets = Array.isArray(se.mortarTargets)
        ? se.mortarTargets.map((pt) => ({ x: pt.x, y: pt.y }))
        : [];
      target.orbitingMoons = Array.isArray(se.orbitingMoons)
        ? se.orbitingMoons.map((m) => ({
            x: m.x,
            y: m.y,
            angle: m.angle || 0,
            r: m.r || 12
          }))
        : [];
    }

    if (forHostAuthority) {
      if (Number.isFinite(target._netTargetX)) target.x = target._netTargetX;
      if (Number.isFinite(target._netTargetY)) target.y = target._netTargetY;
      if (Number.isFinite(target._netTargetZ)) target.z = target._netTargetZ;
      delete target._netTargetX;
      delete target._netTargetY;
      delete target._netTargetZ;
      target.leapStartX = target.leapStartX ?? target.x;
      target.leapStartY = target.leapStartY ?? target.y;
    }

    return target;
  }

  function resolveEnemyRelationalLinks(enemies) {
    const byId = new Map();
    const sentinelsByGroup = new Map();

    for (const e of enemies) {
      if (!e || e.dead) continue;
      byId.set(e.id, e);
      e.tetheredBy = null;
      e.duoPartner = null;
      if (e.duoGroupId) {
        if (!sentinelsByGroup.has(e.duoGroupId)) {
          sentinelsByGroup.set(e.duoGroupId, []);
        }
        sentinelsByGroup.get(e.duoGroupId).push(e);
      }
    }

    for (const e of enemies) {
      if (!e || e.dead) continue;
      if (Array.isArray(e.tetherTargetIds) && e.tetherTargetIds.length > 0) {
        e.tetherTargets = e.tetherTargetIds.map((id) => byId.get(id)).filter(Boolean);
        e.tetherTarget = e.tetherTargets[0] || null;
        for (const t of e.tetherTargets) {
          t.tetheredBy = e;
          t.chanterTethered = true;
        }
      } else {
        e.tetherTargets = [];
        e.tetherTarget = null;
      }
    }

    for (const pair of sentinelsByGroup.values()) {
      if (pair.length === 2) {
        pair[0].duoPartner = pair[1];
        pair[1].duoPartner = pair[0];
      }
    }
  }

  function applySnapshotWaveMeta(snap, forHostPromotion = false) {
    if (!snap || typeof snap !== 'object') return;
    if (typeof snap.wavesCleared === 'number') {
      state.wavesCleared = Math.max(state.wavesCleared, Math.max(0, Math.trunc(snap.wavesCleared)));
      if (!hasActiveDebugParams() && state.wavesCleared > state.pbWavesCleared) {
        state.pbWavesCleared = state.wavesCleared;
        safeSetStorage('sanctum_pb_wave', String(state.pbWavesCleared));
        syncTitlePb();
      }
    }
    if (typeof snap.lastWaveClearTimeMs === 'number' && snap.lastWaveClearTimeMs > 0) {
      state.lastWaveClearTimeMs = Math.max(state.lastWaveClearTimeMs, snap.lastWaveClearTimeMs);
    }
    if (typeof snap.runElapsedMs === 'number') {
      if (forHostPromotion || Math.abs(snap.runElapsedMs - state.runElapsedMs) > 220) {
        state.runElapsedMs = snap.runElapsedMs;
      } else {
        state.runElapsedMs = lerp(state.runElapsedMs, snap.runElapsedMs, 0.25);
      }
    }
    if (typeof snap.kills === 'number') state.kills = Math.max(state.kills, snap.kills);
    if (typeof snap.waveClock === 'number') state.waveClock = snap.waveClock;
    if (typeof snap.waveClearDelay === 'number') state.waveClearDelay = snap.waveClearDelay;
    if (typeof snap.waveClearedAwarded === 'boolean') {
      state.waveClearedAwarded = snap.waveClearedAwarded;
    }

    const shouldUpdateWave =
      typeof snap.waveIndex === 'number' &&
      (forHostPromotion ? snap.waveIndex !== state.waveIndex : snap.waveIndex > state.waveIndex);

    if (shouldUpdateWave) {
      const nextWaveIdx = Math.max(0, Math.trunc(snap.waveIndex));
      const waveNumber = nextWaveIdx + 1;
      state.waveIndex = nextWaveIdx;
      const arenaRes = applyArenaLayoutForWave(ARENA, state.players, waveNumber);
      paintBaseArenaFloor(arenaRes.layout, arenaRes.bloodMoonCycle);
      const def = buildWaveDefinition(waveNumber, getEffectivePartySize());
      state.currentWaveDef = def;
      state.currentWaveTitle = snap.currentWaveTitle || def.title;
      state.currentWaveIsBoss = snap.currentWaveIsBoss ?? Boolean(def.isBossWave);
      state.currentWaveIsWarden = snap.currentWaveIsWarden ?? Boolean(def.isWardenWave);
      state.pendingGroups = def.groups.map((g, gIdx) => ({
        ...g,
        groupIndex: g.groupIndex ?? gIdx,
        spawned: Boolean(snap.pendingGroupsSpawned?.[gIdx])
      }));
      showWaveBannerForIndex(nextWaveIdx, state.currentWaveTitle);
    } else if (typeof snap.waveIndex !== 'number' || snap.waveIndex === state.waveIndex) {
      if (snap.currentWaveTitle) state.currentWaveTitle = snap.currentWaveTitle;
      if (typeof snap.currentWaveIsBoss === 'boolean') {
        state.currentWaveIsBoss = snap.currentWaveIsBoss;
      }
      if (typeof snap.currentWaveIsWarden === 'boolean') {
        state.currentWaveIsWarden = snap.currentWaveIsWarden;
      }
      if (Array.isArray(snap.pendingGroupsSpawned) && Array.isArray(state.pendingGroups)) {
        for (let i = 0; i < state.pendingGroups.length && i < snap.pendingGroupsSpawned.length; i++) {
          if (state.pendingGroups[i]) {
            state.pendingGroups[i].spawned = Boolean(snap.pendingGroupsSpawned[i]);
          }
        }
      }
    }
    updateWaveHud();
  }

  function applySnapshotPlayerVitalsAndReconcile(snap, forHostPromotion = false) {
    if (!snap || !Array.isArray(snap.players)) return;
    const now = performance.now();
    for (const ps of snap.players) {
      if (!ps) continue;
      const pl = findPlayerBySlotOrClientId(ps.slot, ps.clientId);
      if (!pl) continue;
      if (ps.callsign) {
        pl.callsign = ps.callsign;
        pl.name = ps.callsign;
      }
      if (pl === player) {
        if (typeof ps.maxHp === 'number' && ps.maxHp > 0) player.maxHp = ps.maxHp;
        if (typeof ps.hp === 'number') {
          if (ps.hp < player.hp && !player.downed) {
            player.hurtFlash = Math.max(player.hurtFlash || 0, 0.16);
          }
          player.hp = ps.hp;
        }
        const recentlyRevived = now - (player._revivedAt || 0) < 480;
        if (typeof ps.downed === 'boolean') {
          if (ps.downed && !player.downed && !recentlyRevived) {
            player.downed = true;
            player.hp = 0;
            player.shieldActive = false;
            player.attackState = 'none';
            player.dashTimer = 0;
          } else if (!ps.downed && player.downed) {
            player.downed = false;
            if (net.active || state.players.length > 1) state.youTagTimer = 2.2;
          }
        }
        const rProg = typeof ps.reviveProgress === 'number' ? ps.reviveProgress : 0;
        if (!(recentlyRevived && ps.downed)) {
          if (rProg > (player.reviveProgress || 0) + 0.04) sfx.reviveRingTick(rProg);
          player.reviveProgress = rProg;
          player.reviveRescuers = typeof ps.reviveRescuers === 'number' ? ps.reviveRescuers : 0;
        }
        if (now - (player._localEmpowerChangeAt || 0) > 240) {
          player.empowered = Boolean(ps.empowered);
        }
        if (typeof ps.slt === 'number' && ps.slt > 0) {
          player.slowTimer = ps.slt;
          player.slowMult = typeof ps.slm === 'number' ? ps.slm : STATUS_EFFECT_CONFIG.slow.speedMult;
          player.slowMaxTimer = typeof ps.slx === 'number' ? ps.slx : Math.max(player.slowMaxTimer || 0, ps.slt);
        } else {
          player.slowTimer = 0;
          player.slowMaxTimer = 0;
          player.slowMult = 1.0;
        }
        if (typeof ps.pst === 'number' && ps.pst > 0) {
          player.poisonTimer = ps.pst;
          player.poisonMaxTimer = typeof ps.psx === 'number' ? ps.psx : Math.max(player.poisonMaxTimer || 0, ps.pst);
        } else {
          player.poisonTimer = 0;
          player.poisonMaxTimer = 0;
        }

        // Smooth client-side prediction reconciliation against Host ackSeq state
        if (!forHostPromotion && net.active && !net.isHost && (typeof snap.waveIndex !== 'number' || snap.waveIndex >= state.waveIndex)) {
          reconcileLocalPlayerPosition(player, ps, {
            pingMs: net.pingMs,
            arena: ARENA,
            resolveBounds: resolveArenaBoundsAndPillarsModule,
            stats: net.stats
          });
        }
      } else {
        if (typeof ps.maxHp === 'number' && ps.maxHp > 0) pl.maxHp = ps.maxHp;
        if (typeof ps.hp === 'number') {
          if (ps.hp < pl.hp) pl.hurtFlash = Math.max(pl.hurtFlash || 0, 0.18);
          pl.hp = ps.hp;
        }
        const peerRecentlyRevived = now - (pl._revivedAt || 0) < 480;
        if (typeof ps.downed === 'boolean' && !(peerRecentlyRevived && ps.downed)) pl.downed = ps.downed;
        if (!(peerRecentlyRevived && ps.downed)) {
          pl.reviveProgress = typeof ps.reviveProgress === 'number' ? ps.reviveProgress : 0;
          pl.reviveRescuers = typeof ps.reviveRescuers === 'number' ? ps.reviveRescuers : 0;
        }
        pl.empowered = Boolean(ps.empowered);
        pl.inMenu = Boolean(ps.inMenu);
        if (typeof ps.slt === 'number' && ps.slt > 0) {
          pl.slowTimer = ps.slt;
          pl.slowMult = typeof ps.slm === 'number' ? ps.slm : STATUS_EFFECT_CONFIG.slow.speedMult;
          pl.slowMaxTimer = typeof ps.slx === 'number' ? ps.slx : Math.max(pl.slowMaxTimer || 0, ps.slt);
        } else {
          pl.slowTimer = 0;
          pl.slowMaxTimer = 0;
          pl.slowMult = 1.0;
        }
        if (typeof ps.pst === 'number' && ps.pst > 0) {
          pl.poisonTimer = ps.pst;
          pl.poisonMaxTimer = typeof ps.psx === 'number' ? ps.psx : Math.max(pl.poisonMaxTimer || 0, ps.pst);
        } else {
          pl.poisonTimer = 0;
          pl.poisonMaxTimer = 0;
        }
        const hasFreshPeerBuf =
          Array.isArray(pl._peerSnapBuf) &&
          pl._peerSnapBuf.length > 0 &&
          now - (pl._netLastUpdate || 0) <= 220;
        if (!hasFreshPeerBuf && typeof ps.x === 'number' && typeof ps.y === 'number') {
          pl._netTargetX = ps.x;
          pl._netTargetY = ps.y;
          if (!pl._netInitialized || Math.hypot(ps.x - pl.x, ps.y - pl.y) > 220) {
            pl.x = ps.x;
            pl.y = ps.y;
            pl._netInitialized = true;
          }
        }
      }
    }
  }

  function syncAuxiliaryWorldCollections(snap, collectedPickupDeadlines = null) {
    if (Array.isArray(snap.spawnRifts)) {
      state.spawnRifts = snap.spawnRifts.map((r) => ({
        x: r.x,
        y: r.y,
        timer: r.timer ?? 0.4,
        maxTimer: r.maxTimer || 0.4,
        spawnSpec: r.spawnSpec
      }));
    }
    if (Array.isArray(snap.pickups)) {
      const prevPickups = new Map();
      for (const p of state.pickups) {
        if (p && p.id) prevPickups.set(p.id, p);
      }
      const nextPickups = [];
      for (let i = 0; i < snap.pickups.length; i++) {
        const pk = snap.pickups[i];
        if (!pk || !pk.id) continue;
        if (collectedPickupDeadlines && collectedPickupDeadlines.has(pk.id)) continue;
        const def = PICKUP_DEFS[pk.itemId];
        if (!def) continue;
        const prev = prevPickups.get(pk.id);
        nextPickups.push({
          id: pk.id,
          itemId: def.id,
          def,
          x: pk.x,
          y: pk.y,
          vx: 0,
          vy: 0,
          z: typeof pk.z === 'number' ? pk.z : (prev ? prev.z || 0 : 0),
          vz: 0,
          life: Infinity,
          maxLife: Infinity,
          persistent: true,
          grace: pk.grace ?? 0,
          collected: false,
          bobSeed: prev ? prev.bobSeed : rand(0, TAU),
          _claimedByMe: prev ? Boolean(prev._claimedByMe) : false,
          ownerSlot: null,
          ownerId: null,
          ownerColor: null
        });
      }
      state.pickups = nextPickups;
    }
    if (Array.isArray(snap.hazardZones)) {
      state.hazardZones = snap.hazardZones.map((hz) => ({
        x: hz.x,
        y: hz.y,
        r: hz.r,
        life: hz.life || 0,
        maxLife: hz.maxLife || 2,
        damage: hz.damage || 10,
        tickTimer: 0.35
      }));
    }
    if (Array.isArray(snap.enemyArenaEffects)) {
      state.enemyArenaEffects = snap.enemyArenaEffects.map((ef) => ({
        ...ef,
        hitTargets: new Set()
      }));
    }
    if (Array.isArray(snap.miasmaWaves)) {
      state.miasmaWaves = snap.miasmaWaves.map((mw) => ({
        ...mw,
        hitTargets: new Set()
      }));
    }
  }

  const guestWorldBufferHooks = {
    arena: ARENA,
    hydrateEnemy: hydrateEnemyForSimulation,
    resolveEnemyLinks: resolveEnemyRelationalLinks,
    onApplyWaveMeta(activeSnap) {
      applySnapshotWaveMeta(activeSnap, false);
    },
    onSyncBossHud(enemies) {
      const hasLivingBoss = enemies.some((e) => e && !e.dead && e.isBoss);
      if (ui.bossHud) ui.bossHud.classList.toggle('hidden', !hasLivingBoss);
    },
    syncAuxiliaryCollections: syncAuxiliaryWorldCollections
  };

  function reconcileWorldSnapshot(snap, forHostPromotion = false) {
    if (!snap || typeof snap !== 'object') return;
    const now = performance.now();

    applySnapshotWaveMeta(snap, forHostPromotion);
    applySnapshotPlayerVitalsAndReconcile(snap, forHostPromotion);

    // 3. Enemies & Chanter/Prior Blood Tethers
    if (Array.isArray(snap.enemies)) {
      const existingById = new Map();
      for (const cur of state.enemies) {
        if (cur && cur.id) existingById.set(cur.id, cur);
      }
      const nextEnemies = [];
      for (const se of snap.enemies) {
        if (!se || !se.id) continue;
        const prev = existingById.get(se.id) || null;
        const hydrated = hydrateEnemyForSimulation(prev, se, forHostPromotion);
        if (!forHostPromotion) {
          hydrated._netTargetX = se.x;
          hydrated._netTargetY = se.y;
          hydrated._netTargetZ = se.z || 0;
          hydrated._netLastUpdate = now;
          if (!prev || Math.hypot(se.x - hydrated.x, se.y - hydrated.y) > 240) {
            hydrated.x = se.x;
            hydrated.y = se.y;
            hydrated.z = se.z || 0;
          }
        } else {
          hydrated.x = se.x;
          hydrated.y = se.y;
          hydrated.z = se.z || 0;
        }
        nextEnemies.push(hydrated);
      }
      resolveEnemyRelationalLinks(nextEnemies);
      state.enemies = nextEnemies;

      const hasLivingBoss = nextEnemies.some((e) => e && !e.dead && e.isBoss);
      if (ui.bossHud) {
        ui.bossHud.classList.toggle('hidden', !hasLivingBoss);
      }
    }

    // 4-5 & 8. Spawn Rifts, Pickups, Hazard Zones, Arena Effects & Miasma Waves
    syncAuxiliaryWorldCollections(snap, null);

    // 6. Projectiles by netId (preserving Guest-predicted own projectiles)
    if (Array.isArray(snap.projectiles)) {
      const prevProj = new Map();
      const localPredicted = [];
      for (const p of state.projectiles) {
        if (!p || p.dead) continue;
        if (p._localPredicted && !forHostPromotion) {
          localPredicted.push(p);
        } else if (p.netId) {
          prevProj.set(p.netId, p);
        }
      }
      const activeClientIds = new Set(localPredicted.map((lp) => lp.clientProjId).filter(Boolean));
      const nextProj = [];
      for (const sp of snap.projectiles) {
        if (!sp) continue;
        if (!forHostPromotion && sp.cid && activeClientIds.has(sp.cid)) {
          const match = localPredicted.find((lp) => lp.clientProjId === sp.cid);
          if (match) {
            match._hostConfirmed = true;
            match.netId = sp.netId;
          }
          continue;
        }
        const cur = (sp.netId && prevProj.get(sp.netId)) || {
          netId: sp.netId,
          x: sp.x,
          y: sp.y
        };
        if (cur._parryClaimedAt && now - cur._parryClaimedAt < 130 && !sp.deflected) {
          nextProj.push(cur);
          continue;
        }
        cur._netTargetX = sp.x;
        cur._netTargetY = sp.y;
        cur._netLastUpdate = now;
        if (forHostPromotion || Math.hypot(sp.x - cur.x, sp.y - cur.y) > 180) {
          cur.x = sp.x;
          cur.y = sp.y;
        }
        if (sp.cid) cur.clientProjId = sp.cid;
        cur.kind = sp.kind || 'orb';
        cur.subKind = sp.subKind || '';
        cur.friendly = Boolean(sp.friendly);
        cur.deflected = Boolean(sp.deflected);
        if (sp.netId && state.projOutcomes && state.projOutcomes.get(sp.netId) === 'parry') {
          cur.friendly = true;
          cur.deflected = true;
        }
        if (sp.os != null) cur.ownerSlot = sp.os;
        cur.bounces = sp.bn || 0;
        cur.unblockable = Boolean(sp.unblockable);
        cur.pierce = Boolean(sp.pierce);
        cur.tier = sp.tier || 'light';
        cur.vx = sp.vx || 0;
        cur.vy = sp.vy || 0;
        cur.angle = sp.angle || 0;
        cur.radius = sp.radius || 9;
        cur.scale = sp.scale || 2;
        cur.damage = sp.damage || 20;
        cur.curveRate = sp.cr || 0;
        cur.palette = sp.pal || null;
        if (sp.ef) cur.effect = sp.ef;
        else delete cur.effect;
        if (sp.sh) cur.shape = sp.sh;
        else delete cur.shape;
        cur.moveType = sp.mv || 'straight';
        if (sp.pa === 1 || sp.pa === 0) cur.parryable = sp.pa === 1;
        else delete cur.parryable;
        cur.accel = sp.ac || 0;
        cur.maxSpeed = sp.ms || 0;
        cur.sineAmp = sp.sa || 0;
        cur.sineFreq = sp.sf || 0;
        cur.sinePhase = sp.sp || 0;
        cur.boomerangTime = sp.bt || 0;
        if (typeof sp.ba === 'number') cur.baseAngle = sp.ba;
        if (typeof sp.bs === 'number') cur.baseSpeed = sp.bs;
        cur.homingRate = sp.hr || 0;
        cur.splitCount = sp.sc || 0;
        if (typeof sp.st === 'number') cur.splitTime = sp.st;
        if (typeof sp.ag === 'number') cur.age = sp.ag;
        cur.life = sp.life ?? 1;
        cur.dead = false;
        if (!(cur.hitIds instanceof Set)) cur.hitIds = new Set();
        nextProj.push(cur);
      }
      for (const lp of localPredicted) {
        if (!nextProj.includes(lp)) nextProj.push(lp);
      }
      state.projectiles = nextProj;
    }

    // 7. Arcing Mortars & Volatile Flasks by netId
    if (Array.isArray(snap.mortars)) {
      const prevMortars = new Map();
      for (const m of state.mortars) {
        if (m && m.netId) prevMortars.set(m.netId, m);
      }
      state.mortars = snap.mortars
        .map((sm) => {
          if (!sm) return null;
          const cur = (sm.netId && prevMortars.get(sm.netId)) || {};
          cur.netId = sm.netId;
          cur.startX = sm.startX ?? sm.x;
          cur.startY = sm.startY ?? sm.y;
          cur.x = sm.x;
          cur.y = sm.y;
          cur.targetX = sm.targetX;
          cur.targetY = sm.targetY;
          cur.z = sm.z || 0;
          if (
            typeof cur.elapsed !== 'number' ||
            forHostPromotion ||
            Math.abs((sm.elapsed || 0) - cur.elapsed) > 0.14
          ) {
            cur.elapsed = sm.elapsed || 0;
          }
          cur.duration = sm.duration || 0.85;
          cur.blastRadius = sm.blastRadius || 64;
          cur.unblockable = Boolean(sm.unblockable);
          cur.droppedOnDeath = Boolean(sm.droppedOnDeath);
          cur.mortarKind = sm.mk || '';
          cur.playerDamage = cur.playerDamage ?? 28;
          cur.enemyDamage = cur.enemyDamage ?? (cur.droppedOnDeath ? 46 : 0);
          cur.hazardRadius = cur.hazardRadius ?? Math.round(cur.blastRadius * 0.76);
          cur.hazardLife = cur.hazardLife ?? 1.85;
          cur.hazardTickDamage = cur.hazardTickDamage ?? 10;
          cur.done = false;
          return cur;
        })
        .filter(Boolean);
    }
  }

  function resolveHostConfirmedProjectileOrigin(peer, msg, ang) {
    const defX = (Number.isFinite(msg.x) ? msg.x : peer.x) + Math.cos(ang) * 24;
    const defY = (Number.isFinite(msg.y) ? msg.y : peer.y) + Math.sin(ang) * 24;
    const candX = Number.isFinite(msg.px) ? msg.px : defX;
    const candY = Number.isFinite(msg.py) ? msg.py : defY;
    if (Math.hypot(candX - peer.x, candY - peer.y) <= 180) {
      return { originX: candX, originY: candY };
    }
    return { originX: peer.x + Math.cos(ang) * 24, originY: peer.y + Math.sin(ang) * 24 };
  }

  function handleInboundPeerAction(msg) {
    if (!msg || state.mode !== 'playing') return;
    const peer = findPlayerBySlotOrClientId(msg.slot, msg.clientId);
    if (!peer || peer === player) return;

    if (Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
      peer._netTargetX = msg.x;
      peer._netTargetY = msg.y;
      if (!peer._netInitialized || Math.hypot(msg.x - peer.x, msg.y - peer.y) > 240) {
        peer.x = msg.x;
        peer.y = msg.y;
        peer._netInitialized = true;
      }
      if (net.isHost && !peer.downed && (peer.hp ?? 100) > 0 && !(peer._ackSeq > 0)) {
        const probe = { x: msg.x, y: msg.y, radius: peer.radius || 14 };
        resolveArenaBoundsAndPillarsModule(probe, ARENA);
        peer._ackX = probe.x;
        peer._ackY = probe.y;
      }
    }

    switch (msg.action) {
      case 'dash': {
        const ang = Number(msg.angle) || 0;
        peer.shieldActive = false;
        peer.attackState = 'none';
        peer.dashDuration = 0.18;
        peer.dashTimer = 0.18;
        peer.dashDirX = Math.cos(ang);
        peer.dashDirY = Math.sin(ang);
        if (msg.facing !== undefined) peer.facing = msg.facing < 0 ? -1 : 1;
        peer.iframes = Math.max(peer.iframes || 0, 0.22);
        sfx.dash();
        spawnPixels(
          peer.x,
          peer.y,
          5,
          peer.paletteColor || '#e02443',
          130,
          ang + Math.PI,
          0.55
        );
        spawnAfterImage(peer);
        break;
      }

      case 'shield_start': {
        peer.attackState = 'none';
        peer.parryLeads = null;
        if (net.isHost && Array.isArray(msg.leads)) {
          const leads = new Map();
          for (const e of msg.leads.slice(0, 16)) {
            if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'number' && Number.isFinite(e[1])) leads.set(e[0], e[1]);
          }
          peer.parryLeads = leads;
        }
        peer.shieldActive = true;
        peer.shieldHoldElapsed = 0;
        peer.shieldPowerWindow = 0;
        peer.parryAttemptOpen = false;
        if (msg.power && (peer.parryRecovery || 0) <= 0) {
          // Guest pressed slightly earlier than the host sees it: credit RTT/2 (max 60ms).
          openParryWindow(peer, net.isHost ? parryLagAllowance(peer) : 0, net.isHost ? parryPeerHalfRtt(peer) : 0);
          if (net.isHost) markProjectilesAlreadyInsideGuard(peer);
          if (net.isHost) resolvePendingParryHits(peer);
        }
        if (typeof msg.endurance === 'number') peer.shieldEndurance = msg.endurance;
        sfx.parryStance();
        if (net.isHost && peer.shieldPowerWindow > 0) {
          checkProjectileParry(peer);
        }
        break;
      }

      case 'shield_drop': {
        peer.shieldActive = false;
        peer.shieldPowerWindow = 0;
        closeParryAttempt(peer, true);
        if (typeof msg.endurance === 'number') peer.shieldEndurance = msg.endurance;
        break;
      }

      case 'slash': {
        const ang = Number(msg.angle) || 0;
        const stageNum = clamp(Math.round(Number(msg.stage) || 1), 1, 3);
        const stageCfg = PLAYER_BLADE.comboStages[stageNum - 1] || PLAYER_BLADE.comboStages[0];
        peer.shieldActive = false;
        peer.iaijutsuReady = false;
        peer.iaijutsuCharge = 0;
        peer.attackAngle = ang;
        peer.comboStage = stageNum;
        peer.attackKind = 'combo';
        peer.slashFlip = msg.flipY < 0 ? -1 : 1;
        peer.slashElapsed = 0;
        peer.postSlashTimer = 0;
        peer._swingHitstopApplied = false;
        peer.attackState = 'active';
        peer.stateTimer = stageCfg.active;
        if (Math.abs(Math.cos(ang)) > 0.01) {
          peer.facing = Math.cos(ang) >= 0 ? 1 : -1;
        }
        const isEmpSlash = Boolean(peer.empowered || msg.empowered);
        sfx.slash(stageNum, isEmpSlash ? 1.12 : 1.0, peer.slashFlip < 0);
        spawnPlayerComboCrescents(peer, ang, stageCfg, isEmpSlash);
        if ((peer.empowered || msg.empowered) && net.isHost) {
          const orig = resolveHostConfirmedProjectileOrigin(peer, msg, ang);
          fireParryWave(ang, peer, { cpid: msg.cpid, ...orig });
        }
        break;
      }

      case 'dash_strike': {
        const ang = Number(msg.angle) || 0;
        const dsCfg = PLAYER_BLADE.dashStrike;
        const isEmpDs = Boolean(peer.empowered || msg.empowered);
        peer.shieldActive = false;
        peer.dashTimer = 0;
        peer.iaijutsuReady = false;
        peer.iaijutsuCharge = 0;
        peer.attackAngle = ang;
        peer.attackKind = 'dash_strike';
        peer.attackState = 'dash_strike';
        peer.stateTimer = dsCfg.duration;
        peer.slashElapsed = 0;
        peer.postSlashTimer = 0;
        peer.iframes = Math.max(peer.iframes || 0, dsCfg.iframes);
        if (Math.abs(Math.cos(ang)) > 0.01) {
          peer.facing = Math.cos(ang) >= 0 ? 1 : -1;
        }
        sfx.dashStrike();
        spawnIaijutsuTrail(peer, peer.x, peer.y, peer.x, peer.y, ang, {
          kind: 'dash_strike',
          cyan: isEmpDs,
          liveFollow: true,
          life: 0.20
        });
        spawnAfterImage(peer);
        if ((peer.empowered || msg.empowered) && net.isHost) {
          const orig = resolveHostConfirmedProjectileOrigin(peer, msg, ang);
          fireParryWave(ang, peer, { cpid: msg.cpid, ...orig });
        }
        break;
      }

      case 'iaijutsu_start': {
        const ang = Number(msg.angle) || 0;
        peer.shieldActive = false;
        peer.dashTimer = 0;
        peer.attackAngle = ang;
        peer.attackKind = 'iaijutsu_charge';
        peer.attackState = 'iaijutsu_charge';
        peer.iaijutsuCharge = 0;
        peer.iaijutsuReady = false;
        peer.iaijutsuMaxed = false;
        if (Math.abs(Math.cos(ang)) > 0.01) {
          peer.facing = Math.cos(ang) >= 0 ? 1 : -1;
        }
        sfx.iaijutsuSheathe(PLAYER_BLADE.iaijutsu.fullChargeTime);
        break;
      }

      case 'iaijutsu_cancel': {
        if (peer.attackState === 'iaijutsu_charge') {
          peer.attackState = 'none';
          peer.attackKind = 'none';
        }
        peer.iaijutsuCharge = 0;
        peer.iaijutsuReady = false;
        peer.iaijutsuMaxed = false;
        sfx.stopIaijutsuCharge();
        break;
      }

      case 'iaijutsu_slash': {
        const ang = Number(msg.angle) || 0;
        const iaiCfg = PLAYER_BLADE.iaijutsu;
        const ratio = clamp(Number(msg.ratio ?? 1), 0, 1);
        const dist = clamp(Number(msg.dist) || lerp(iaiCfg.minDistance, iaiCfg.maxDistance, ratio), iaiCfg.minDistance, iaiCfg.maxDistance);
        const dur = clamp(Number(msg.dur) || lerp(iaiCfg.minDuration, iaiCfg.maxDuration, ratio), 0.05, 0.2);
        const x0 = Number.isFinite(msg.x0) ? msg.x0 : peer.x;
        const y0 = Number.isFinite(msg.y0) ? msg.y0 : peer.y;
        peer.shieldActive = false;
        peer.dashTimer = 0;
        peer.iaijutsuReady = false;
        peer.iaijutsuMaxed = false;
        peer.iaijutsuCharge = 0;
        peer.iaijutsuRatio = ratio;
        peer.iaijutsuDashDist = dist;
        peer.iaijutsuDashDur = dur;
        peer.attackAngle = ang;
        peer.attackKind = 'iaijutsu';
        peer.attackState = 'iaijutsu_dash';
        peer.stateTimer = dur;
        peer.slashElapsed = 0;
        peer.postSlashTimer = 0;
        peer.iframes = Math.max(peer.iframes || 0, lerp(iaiCfg.minIframes, iaiCfg.maxIframes, ratio));
        if (Math.abs(Math.cos(ang)) > 0.01) {
          peer.facing = Math.cos(ang) >= 0 ? 1 : -1;
        }
        const isEmpIai = Boolean(peer.empowered || msg.empowered);
        sfx.iaijutsuSlash(ratio);
        spawnIaijutsuTrail(peer, x0, y0, peer.x, peer.y, ang, {
          kind: 'iaijutsu',
          cyan: isEmpIai,
          ratio,
          liveFollow: true,
          life: lerp(0.20, 0.28, ratio)
        });
        spawnAfterImage(peer);
        if ((peer.empowered || msg.empowered) && net.isHost) {
          const orig = resolveHostConfirmedProjectileOrigin(peer, msg, ang);
          fireParryWave(ang, peer, { cpid: msg.cpid, ...orig });
        }
        break;
      }

      default:
        break;
    }
  }

  function handleInboundCombatEvent(msg) {
    if (!msg || state.mode !== 'playing') return;

    // 1. Host-Authoritative Validation of Lag-Compensated Peer Claims
    if (net.isHost) {
      if (msg.kind === 'melee_hit') {
        const enemy = state.enemies.find((e) => e && !e.dead && e.id === msg.enemyId);
        const attacker =
          findPlayerBySlotOrClientId(msg.senderSlot, msg.senderId) || player;
        if (enemy && attacker && !attacker.downed) {
          const rawDmg = clamp(Number(msg.rawDamage) || PLAYER_BLADE.dmg, 1, 120);
          const kb = clamp(Number(msg.knockback) || PLAYER_BLADE.kb, 0, 340);
          const ang = Number(msg.hitAngle) || 0;
          damageEnemy(enemy, rawDmg, kb, ang, {
            attacker,
            isProjectile: Boolean(msg.isProjectile),
            cyan: Boolean(msg.cyan),
            forceStagger: Boolean(msg.forceStagger),
            heavy: Boolean(msg.heavy),
            finisher: Boolean(msg.finisher),
            pierceShield: Boolean(msg.pierceShield),
            crossCut: Boolean(msg.crossCut),
            _suppressAttackerLocalEcho: true
          });
        }
        return;
      }

      if (msg.kind === 'parry_obs') {
        if (!net.isHost) return;
        const observer = findPlayerBySlotOrClientId(msg.senderSlot, msg.senderId);
        if (observer) hostReceiveParryObs(observer, msg.id, msg.framesBeforeContact);
        return;
      }

      if (msg.kind === 'parry_claim') {
        const peer = findPlayerBySlotOrClientId(msg.senderSlot, msg.senderId);
        if (!peer || peer.downed || peer.hp <= 0) return;

        if (msg.projNetId) {
          const proj = state.projectiles.find(
            (pr) => pr && !pr.dead && !pr.friendly && pr.netId === msg.projNetId
          );
          // Guest-local projectile claims are no longer trusted: the host alone resolves
          // projectile outcomes (with lag compensation), so a claim can never add a reflect
          // on top of a hit the host already applied.
          if (proj && isProjectileParryable(proj) && parryWindowOpen(peer)) {
            proj.friendly = true;
            proj.deflected = true;
            proj.attacker = peer;
            let targetAng = peer.aimAngle || 0;
            if (proj.owner && !proj.owner.dead) {
              targetAng = Math.atan2(proj.owner.y - proj.y, proj.owner.x - proj.x);
            }
            const spd = Math.max(540, Math.hypot(proj.vx, proj.vy) * 1.85);
            proj.vx = Math.cos(targetAng) * spd;
            proj.vy = Math.sin(targetAng) * spd;
            proj.damage = Math.round(proj.damage * 3.0);
            proj.knockback = 185;
            proj.life = 2.0;
            const nearOwner =
              proj.owner &&
              !proj.owner.dead &&
              Math.hypot(proj.owner.x - peer.x, proj.owner.y - peer.y) <= 165
                ? proj.owner
                : null;
            triggerPerfectParry(peer, proj.x, proj.y, nearOwner);
            return;
          }
        }

        const attacker = msg.enemyId
          ? state.enemies.find((e) => e && !e.dead && e.id === msg.enemyId) || null
          : null;
        triggerPerfectParry(
          peer,
          attacker ? attacker.x : peer.x,
          attacker ? attacker.y : peer.y,
          attacker
        );
        return;
      }

      if (msg.kind === 'pickup_claim') {
        const peer = findPlayerBySlotOrClientId(msg.senderSlot, msg.senderId);
        const pk = state.pickups.find(
          (p) => p && !p.collected && p.id === msg.pickupId
        );
        if (
          peer &&
          pk &&
          canPlayerCollectPickup(pk, peer) &&
          Math.hypot(peer.x - pk.x, peer.y - pk.y) <= 165
        ) {
          collectPickup(pk, peer);
        }
        return;
      }
      return;
    }

    // 2. Peer Reception of Authoritative Host Combat Broadcasts
    switch (msg.kind) {
      case 'player_damaged': {
        const target = findPlayerBySlotOrClientId(msg.targetSlot, msg.targetClientId);
        if (!target) break;
        if (msg.projNetId && state.projOutcomes) {
          const prior = state.projOutcomes.get(msg.projNetId);
          if (prior === 'parry' || prior === 'guard') break; // stale damage for a shot already resolved safely
        }
        if (msg.projNetId) target._hurtProjId = msg.projNetId;
        const dmg = Math.max(1, Math.round(Number(msg.dmg) || 1));
        const unblockable = Boolean(msg.unblockable);
        const isDot = Boolean(msg.isDot);
        const effect = typeof msg.effect === 'string' ? msg.effect : null;
        if (typeof msg.maxHp === 'number') target.maxHp = msg.maxHp;
        if (typeof msg.hp === 'number') target.hp = msg.hp;
        if (typeof msg.downed === 'boolean') target.downed = msg.downed;

        if (typeof msg.slowTimer === 'number' && msg.slowTimer > 0) {
          target.slowTimer = Math.max(target.slowTimer || 0, msg.slowTimer);
          target.slowMaxTimer = Math.max(target.slowMaxTimer || 0, msg.slowMaxTimer || msg.slowTimer);
          target.slowMult = typeof msg.slowMult === 'number' ? msg.slowMult : STATUS_EFFECT_CONFIG.slow.speedMult;
        }
        if (typeof msg.poisonTimer === 'number' && msg.poisonTimer > 0) {
          target.poisonTimer = Math.max(target.poisonTimer || 0, msg.poisonTimer);
          target.poisonMaxTimer = Math.max(target.poisonMaxTimer || 0, msg.poisonMaxTimer || msg.poisonTimer);
        }

        if (isDot) {
          spawnPixels(target.x, target.y - 6, 4, '#7ae858', 95);
          spawnText(target.x, target.y - 14, `-${dmg}`, '#7ae858', 11);
          if (target.downed) {
            target.hp = 0;
            target.shieldActive = false;
            target.attackState = 'none';
            target.dashTimer = 0;
            clearPlayerStatusEffects(target);
          }
          break;
        }

        target.hurtFlash = 0.24;
        target.iframes = 0.75;

        const hitCol = unblockable
          ? '#f7d884'
          : effect === 'poison'
          ? '#7ae858'
          : effect === 'slow'
          ? '#c79bff'
          : '#ff4f6d';

        sfx.hurt();
        if (target === player) {
          triggerHudHitJolt();
          subtleFlash(
            unblockable
              ? 'rgba(246, 212, 126, 0.36)'
              : effect === 'poison'
              ? 'rgba(62, 168, 58, 0.28)'
              : effect === 'slow'
              ? 'rgba(138, 76, 216, 0.30)'
              : 'rgba(210, 16, 40, 0.34)',
            0.8,
            clamp((dmg || 20) / Math.max(1, target.maxHp || 100), 0.1, 1)
          );
          addShake(dmg >= 45 ? 6 : 5);
          addHitstop(dmg >= 45 ? 0.055 : 0.035);
          if (typeof msg.srcX === 'number' && typeof msg.srcY === 'number' && !player.downed) {
            const kbAng = Math.atan2(player.y - msg.srcY, player.x - msg.srcX);
            player.vx += Math.cos(kbAng) * (dmg >= 45 ? 240 : 195);
            player.vy += Math.sin(kbAng) * (dmg >= 45 ? 240 : 195);
          }
        }
        spawnPixels(target.x, target.y, dmg >= 45 ? 14 : 9, hitCol, 195);
        spawnText(target.x, target.y - 14, `-${dmg}`, hitCol, dmg >= 45 ? 14 : 12);
        if (target.downed) {
          target.hp = 0;
          target.shieldActive = false;
          target.attackState = 'none';
          target.dashTimer = 0;
          clearPlayerStatusEffects(target);
        }
        break;
      }

      case 'player_downed': {
        sfx.playerDowned();
        const target = findPlayerBySlotOrClientId(msg.targetSlot, msg.targetClientId);
        if (!target) break;
        target.hp = 0;
        target.downed = true;
        target.reviveProgress = 0;
        target.reviveRescuers = 0;
        target.shieldActive = false;
        target.attackState = 'none';
        target.dashTimer = 0;
        break;
      }

      case 'player_shield_hit': {
        const target = findPlayerBySlotOrClientId(msg.targetSlot, msg.targetClientId);
        if (!target) break;
        if (typeof msg.endurance === 'number') target.shieldEndurance = msg.endurance;
        target.shieldHitFlash = 0.14;
        if (msg.broken) {
          target.shieldActive = false;
          target.shieldPowerWindow = 0;
          target.shieldEndurance = 0;
          target.shieldLockoutTimer = typeof msg.lockout === 'number' ? msg.lockout : 4.0;
          sfx.shieldBreak();
          if (target === player) addShake(5);
          spawnPixels(target.x, target.y - 6, 14, '#7df4ff', 210);
          spawnPixels(target.x, target.y - 6, 8, '#ff4f6d', 175);
          state.shockwaves.push({
            x: target.x,
            y: target.y - 6,
            r: 14,
            maxR: 68,
            color: '#ff4f6d',
            width: 2,
            life: 0.22,
            maxLife: 0.22,
            friendly: true,
            damage: 0
          });
        } else {
          sfx.shieldBlock(Boolean(msg.heavy));
          if (target === player) addShake(msg.heavy ? 3 : 1.5);
          spawnPixels(target.x, target.y - 6, msg.heavy ? 9 : 5, getShieldBubbleColor(target), 165);
        }
        break;
      }

      case 'proj_outcome': {
        if (net.isHost) break;
        const id = msg.projNetId;
        if (!id) break;
        if (!state.projOutcomes) state.projOutcomes = new Map();
        const outcome = String(msg.outcome || '');
        state.projOutcomes.set(id, outcome);
        if (state.projOutcomes.size > 256) {
          const first = state.projOutcomes.keys().next().value;
          state.projOutcomes.delete(first);
        }
        const target = findPlayerBySlotOrClientId(msg.targetSlot, msg.targetClientId);
        const proj = state.projectiles.find((pr) => pr && pr.netId === id);
        if (outcome === 'parry' || outcome === 'guard') {
          // A parry/guard never hurts: cancel any hurt flash/HP dip shown for this id.
          if (target && target._hurtProjId === id) {
            target.hurtFlash = 0;
            target._hurtProjId = null;
            if (typeof msg.hp === 'number' && msg.hp > target.hp) target.hp = msg.hp;
          }
          if (proj && outcome === 'parry' && !proj.deflected) {
            proj.friendly = true;
            proj.deflected = true;
            if (msg.targetSlot != null) proj.ownerSlot = msg.targetSlot;
          }
        }
        break;
      }

      case 'player_parry_undo': {
        const target = findPlayerBySlotOrClientId(msg.targetSlot, msg.targetClientId);
        if (!target) break;
        if (typeof msg.hp === 'number' && msg.hp > target.hp) {
          target.hp = msg.hp;
          target.downed = false;
        }
        if (typeof msg.endurance === 'number') target.shieldEndurance = msg.endurance;
        target.hurtFlash = 0;
        break;
      }

      case 'player_parried': {
        const target = findPlayerBySlotOrClientId(msg.targetSlot, msg.targetClientId);
        if (!target) break;
        target.empowered = true;
        if (typeof msg.endurance === 'number') target.shieldEndurance = msg.endurance;
        if (target === player) {
          // Local Peer already triggered 0ms parry feedback if recently claimed
          if (performance.now() - (player._localEmpowerChangeAt || 0) < 350) {
            break;
          }
          player._localEmpowerChangeAt = performance.now();
          player.dashStamina = Math.min(player.maxDash, player.dashStamina + 1.5);
        }
          sfx.parry();
        triggerChromaJolt(
          typeof msg.srcX === 'number'
            ? Math.atan2(target.y - msg.srcY, target.x - msg.srcX)
            : 0,
          2,
          0.065
        );
        const mx = typeof msg.srcX === 'number' ? (target.x + msg.srcX) * 0.5 : target.x;
        const my = typeof msg.srcY === 'number' ? (target.y + msg.srcY) * 0.5 : target.y;
        spawnPixels(mx, my, 12, '#7df4ff', 215);
        state.shockwaves.push({
          x: mx,
          y: my,
          r: 12,
          maxR: 96,
          color: '#7df4ff',
          width: 2,
          life: 0.2,
          maxLife: 0.2,
          friendly: true,
          damage: 0
        });
        break;
      }

      case 'player_revived': {
        sfx.playerRevive();
        const target = findPlayerBySlotOrClientId(msg.targetSlot, msg.targetClientId);
        if (!target) break;
        const hp = Math.max(1, Math.round(Number(msg.hp) || 40));
        if (typeof msg.maxHp === 'number' && msg.maxHp > 0) target.maxHp = msg.maxHp;
        target._revivedAt = performance.now();
        if (target === player && (net.active || state.players.length > 1)) state.youTagTimer = 2.2;
        target.downed = false;
        target.hp = hp;
        target.hpTrail = hp;
        target.reviveProgress = 0;
        target.reviveRescuers = 0;
        target.iframes = 1.2;
        target.shieldLockoutTimer = 0;
        target.shieldEndurance = Math.max(target.shieldEndurance || 0, 50);
        sfx.pickup(true);
        spawnPixels(target.x, target.y - 8, 14, '#7df4a8', 180);
        spawnText(target.x, target.y - 24, `+${hp} HP`, '#7df4a8', 13);
        break;
      }

      case 'pickup_collected': {
        const target = findPlayerBySlotOrClientId(msg.targetSlot, msg.targetClientId);
        if (msg.pickupId) {
          net.worldSnapBuffer.markPickupCollected(msg.pickupId, 600);
          state.pickups = state.pickups.filter((p) => p && p.id !== msg.pickupId);
        }
        if (target) {
          const prevHp = typeof target.hp === 'number' ? target.hp : null;
          if (typeof msg.maxHp === 'number' && msg.maxHp > 0) target.maxHp = msg.maxHp;
          if (typeof msg.hp === 'number') {
            target.hp = msg.hp;
            target.hpTrail = Math.max(target.hpTrail || 0, msg.hp);
          }
          const fxX = msg.x ?? target.x;
          const fxY = (msg.y ?? target.y) - 8;
          if (msg.crimsonMastery) {
            sfx.crimsonMastery();
            spawnPixels(fxX, fxY, 14, '#f4cc7a', 190);
            spawnPixels(fxX, fxY, 10, '#ff4f6d', 165);
            spawnText(target.x, target.y - 26, '+10 MAX HP', '#f4cc7a', 13);
          } else {
            const def = PICKUP_DEFS[msg.itemId] || PICKUP_DEFS.small_potion;
            const isLarge = def.id === 'large_potion' || Boolean(def.healFull);
            let healed;
            if (typeof msg.healed === 'number' && Number.isFinite(msg.healed)) {
              healed = Math.max(0, Math.round(msg.healed));
            } else if (typeof msg.hp === 'number' && prevHp !== null) {
              healed = Math.max(0, Math.round(msg.hp - prevHp));
            } else {
              healed = Math.max(0, Math.round(Number(msg.healAmount) || def.healAmount || 25));
            }
            if (isLarge) {
              if (typeof sfx.pickupVial === 'function') sfx.pickupVial();
              else sfx.pickup(true);
              spawnPixels(fxX, fxY, 14, '#f4cc7a', 180);
              spawnPixels(fxX, fxY, 10, '#62f088', 155);
            } else {
              if (typeof sfx.pickupOrb === 'function') sfx.pickupOrb();
              else sfx.pickup(false);
              spawnPixels(fxX, fxY, 10, '#62f088', 155);
            }
            if (healed > 0) {
              const isCoop = Boolean(net.active || state.players.length > 1);
              spawnText(target.x, target.y - (isCoop ? 54 : 26), `+${healed}`, '#62f088', 16);
            }
          }
        }
        break;
      }

      case 'enemy_hit': {
        const enemy = state.enemies.find((e) => e && e.id === msg.enemyId);
        const x = enemy ? enemy.x : msg.x || 0;
        const y = enemy ? enemy.y : msg.y || 0;
        if (msg.immune) {
          if (enemy) enemy.immuneFlashTimer = 0.18;
          if (msg.attackerSlot !== player.slot && enemy) {
            sfx.shieldDeflect();
            triggerBossImmuneFeedback(
              getEngineEnemyCtx(),
              enemy,
              Number(msg.hitAngle) || 0,
              {}
            );
          }
          break;
        }
        if (enemy) {
          if (typeof msg.hp === 'number') enemy.hp = msg.hp;
          enemy.hurtFlash = 0.12;
        }
        if (msg.attackerSlot !== player.slot && Number(msg.dmg) > 0) {
          sfx.hit(Boolean(msg.heavy));
          spawnPixels(x, y - 8, 5, msg.popupColor || '#ff4f6d', 145);
          spawnText(
            x,
            y - (enemy?.radius || 15),
            `-${Math.round(msg.dmg)}`,
            msg.popupColor || '#f2eadf',
            12
          );
        }
        if (msg.killed) {
          if (msg.enemyId) net.worldSnapBuffer.markEnemyKilled(msg.enemyId, 600);
          if (enemy) enemy.dead = true;
          stampPixelBlood(x, y, msg.isBoss ? 10 : 4);
          spawnPixels(x, y - 8, msg.isBoss ? 20 : 9, '#e02443', msg.isBoss ? 235 : 165);
          if (msg.isBoss) {
            sfx.bossSlam();
            addShake(5);
          }
        }
        break;
      }

      case 'wave_clear': {
        if (typeof msg.wavesCleared === 'number') {
          state.wavesCleared = Math.max(state.wavesCleared, msg.wavesCleared);
          if (!hasActiveDebugParams() && state.wavesCleared > state.pbWavesCleared) {
            state.pbWavesCleared = state.wavesCleared;
            safeSetStorage('sanctum_pb_wave', String(state.pbWavesCleared));
            syncTitlePb();
          }
        }
        if (typeof msg.clearTimeMs === 'number' && msg.clearTimeMs > 0) {
          state.lastWaveClearTimeMs = msg.clearTimeMs;
        }
        if (typeof msg.kills === 'number') state.kills = msg.kills;
        sfx.waveClear(Boolean(state.currentWaveIsBoss || state.currentWaveIsWarden)); music.playWaveClearStinger(Boolean(state.currentWaveIsBoss || state.currentWaveIsWarden));

        if (Array.isArray(msg.players)) {
          for (const ps of msg.players) {
            const pl = findPlayerBySlotOrClientId(ps.slot);
            if (!pl) continue;
            const wasDowned = Boolean(pl.downed);
            if (typeof ps.maxHp === 'number' && ps.maxHp > 0) pl.maxHp = ps.maxHp;
            if (typeof ps.hp === 'number') {
              pl.hp = ps.hp;
              pl.hpTrail = Math.max(pl.hpTrail || 0, ps.hp);
            }
            if (typeof ps.downed === 'boolean') {
              pl.downed = ps.downed;
              if (wasDowned && !ps.downed) {
                pl.reviveProgress = 0;
                pl.reviveRescuers = 0;
                pl.iframes = Math.max(pl.iframes || 0, 1.0);
                pl.shieldLockoutTimer = 0;
                pl.shieldEndurance = pl.maxShieldEndurance || 100;
              }
            }
            if (typeof ps.x === 'number' && typeof ps.y === 'number') {
              pl.x = ps.x;
              pl.y = ps.y;
              if (pl === player) {
                resetPlayerPredictionState(player);
              } else {
                pl._netTargetX = ps.x;
                pl._netTargetY = ps.y;
                if (Array.isArray(pl._peerSnapBuf)) pl._peerSnapBuf.length = 0;
              }
            }
          }
        }

        // Persistent boss drops were auto-awarded on wave clear by Host
        if (Array.isArray(state.pickups) && state.pickups.length > 0) {
          state.pickups = state.pickups.filter((pk) => pk && !pk.collected);
        }

        if (typeof msg.nextWaveIndex === 'number' && msg.nextWaveIndex !== state.waveIndex) {
          const nextIdx = Math.max(0, Math.trunc(msg.nextWaveIndex));
          net.worldSnapBuffer.flushBeforeWave(nextIdx);
          const nextWaveNum = nextIdx + 1;
          state.waveIndex = nextIdx;
          const arenaRes = applyArenaLayoutForWave(ARENA, state.players, nextWaveNum, state.pickups);
          if (arenaRes.changed) {
            paintBaseArenaFloor(arenaRes.layout, arenaRes.bloodMoonCycle);
          }
          const def = buildWaveDefinition(nextWaveNum, getEffectivePartySize());
          state.currentWaveDef = def;
          state.currentWaveTitle = def.title;
          state.currentWaveIsBoss =
            typeof msg.currentWaveIsBoss === 'boolean'
              ? msg.currentWaveIsBoss
              : Boolean(def.isBossWave);
          state.currentWaveIsWarden =
            typeof msg.currentWaveIsWarden === 'boolean'
              ? msg.currentWaveIsWarden
              : Boolean(def.isWardenWave);
          state.pendingGroups = def.groups.map((g, gIdx) => ({
            ...g,
            groupIndex: g.groupIndex ?? gIdx,
            spawned: false
          }));
          showWaveBannerForIndex(nextIdx, def.title);
          updateWaveHud();
        }
        break;
      }

      default:
        break;
    }
  }

  function triggerHostPartyWipe() {
    if (!net.active || !net.isHost || state.coopWipeSent) return;
    state.coopWipeSent = true;
    net.sendPartyWipe({
      wavesCleared: state.wavesCleared,
      clearTimeMs: state.wavesCleared > 0 ? state.lastWaveClearTimeMs : 0,
      kills: state.kills,
      debugRun: hasActiveDebugParams(),
      inputMode: input.mode
    });
  }

  function handleCoopRunStarted(msg = {}) {
    if (autoFocusTimer) {
      clearTimeout(autoFocusTimer);
      autoFocusTimer = null;
    }
    if (isTextInputFocused()) {
      document.activeElement.blur();
    }
    sfx.ensure();

    const roster = (Array.isArray(msg.roster) && msg.roster.length > 0
      ? [...msg.roster]
      : [...(net.roster || [])]
    ).sort((a, b) => (a?.slot ?? 0) - (b?.slot ?? 0));

    state.partySize = clamp(
      msg.activePartySize || msg.partySize || roster.length || 1,
      1,
      4
    );
    state.launchPartySize = clamp(msg.partySize || state.partySize, 1, 4);
    state.launchPlayers = roster.map((r) => sanitizeCallsign(r?.callsign, 'WANDERER'));
    state.runToken = msg.runToken || net.runToken || generateRunToken();
    state.runSeed = Number(msg.runSeed || net.runSeed || 1) || 1;
    state.debugRun = false;
    state.stickyDebugUrl = false;
    state.sandboxEmptyHold = false;
    state.submittedRun = false;
    state.lastSubmittedId = 0;
    state.lastSubmittedRank = 0;
    state.lastSubmittedIsCoop = state.launchPartySize >= 2;
    state.coopWipeSent = false;
    state.coopMenuOpen = false;
    state._lastBannerWaveIdx = -1;
    state.youTagTimer = 2.2;

    const nextPlayers = [];
    for (const member of roster) {
      if (!member) continue;
      const slot = clamp(Number(member.slot) || 0, 0, 3);
      const pal = getPaletteForSlot(slot);
      const callsign = sanitizeCallsign(member.callsign, 'WANDERER');
      const isMe = Boolean(
        (member.clientId && member.clientId === net.clientId) ||
          (!member.clientId && slot === net.slot)
      );

      if (isMe) {
        player.slot = slot;
        player.id = `p${slot + 1}`;
        player.clientId = member.clientId || net.clientId;
        player.isLocal = true;
        player.connected = true;
        player.callsign = callsign;
        player.name = callsign;
        player.paletteColor = pal.color;
        player.reviveProgress = 0;
        player.reviveRescuers = 0;
        resetPlayerForRun(player, slot);
        nextPlayers.push(player);
      } else {
        const peer = createPlayerEntity(slot, `p${slot + 1}`);
        peer.isLocal = false;
        peer.clientId = member.clientId || '';
        peer.connected = member.connected !== false;
        peer.callsign = callsign;
        peer.name = callsign;
        peer.paletteColor = pal.color;
        peer.reviveProgress = 0;
        peer.reviveRescuers = 0;
        resetPlayerForRun(peer, slot);
        peer._netTargetX = peer.x;
        peer._netTargetY = peer.y;
        peer._netInitialized = true;
        nextPlayers.push(peer);
      }
    }

    if (!nextPlayers.includes(player)) {
      const slot = clamp(Number(net.slot) || 0, 0, 3);
      player.slot = slot;
      player.id = `p${slot + 1}`;
      player.clientId = net.clientId;
      player.isLocal = true;
      player.connected = true;
      player.callsign = sanitizeCallsign(net.callsign, 'WANDERER');
      player.name = player.callsign;
      player.paletteColor = getPaletteForSlot(slot).color;
      resetPlayerForRun(player, slot);
      nextPlayers.push(player);
      nextPlayers.sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
    }
    state.players = nextPlayers;

    state.waveIndex = 0;
    state.wavesCleared = 0;
    state.lastWaveClearTimeMs = 0;
    state.runElapsedMs = 0;
    state.pbWavesCleared = Math.max(
      0,
      parseInt(safeGetStorage('sanctum_pb_wave', '0'), 10) || 0
    );
    state.runStartPb = state.pbWavesCleared;
    state.parriesLanded = 0;
    state.kills = 0;
    state.pickups = [];
    state._bossDropWaveLedger = null;
    state.enemies = [];
    state.spawnRifts = [];
    state.projectiles = [];
    state.mortars = [];
    state.hazardZones = [];
    state.enemyArenaEffects = [];
    state.miasmaWaves = [];
    state.slashArcs = [];
    state.iaijutsuTrails = [];
    state.cutStreaks = [];
    state.shockwaves = [];
    state.afterImages = [];
    state.blinkTrails = [];
    state.particles = [];
    state.floatingTexts = [];
    state.chromaJolt.timer = 0;
    state.hitstop = 0;
    state.shake = 0;

    input.slashQueued = 0;
    input.freshSlashQueued = 0;
    input.slashHoldTime = 0;
    input.iaijutsuArmed = false;
    input.slashReleaseQueued = false;
    input.lastSlashReleaseAngle = null;
    input.shieldPressQueued = 0;
    input.shieldHeld = false;
    input.dashQueued = 0;

    applyArenaLayoutForWave(ARENA, state.players, 1);
    resetPlayerPredictionState(player);
    for (let i = 0; i < state.players.length; i++) {
      const pl = state.players[i];
      if (!pl) continue;
      resetPlayerPredictionState(pl);
      pl._isHostPeerRef = Boolean(net.isHost && pl !== player);
      if (Array.isArray(pl._peerSnapBuf)) pl._peerSnapBuf.length = 0;
      pl._peerClockOffsetMs = NaN;
      pl._peerRenderTimeMs = NaN;
    }
    paintBaseArenaFloor(ARENA_LAYOUTS[0], 0);
    resize();
    snapCameraToViewport(true);

    state.mode = 'playing';
    ui.lobbyScreen?.classList.add('hidden');
    ui.titleScreen?.classList.add('hidden');
    ui.pauseScreen?.classList.add('hidden');
    ui.endScreen?.classList.add('hidden');
    ui.leaderboardScreen?.classList.add('hidden');
    ui.hud?.classList.remove('hidden');
    syncControlOverlays();

    beginWave(0);
    triggerWave1HudBuild(false);
    triggerWave1KeycapHint();
    syncControlOverlays();
    updateHud();
  }

  function handleCoopPlayerLeft(msg = {}) {
    const leaving = state.players.find(
      (p) =>
        p &&
        p !== player &&
        ((msg.clientId && p.clientId === msg.clientId) ||
          (typeof msg.slot === 'number' && p.slot === msg.slot))
    );
    if (leaving) {
      leaving.connected = false;
      dropAggroOnPlayer(getEngineEnemyCtx(), leaving);
      state.players = state.players.filter((p) => p && p !== leaving);
    }
    state.partySize = clamp(net.activePartySize || state.players.length || 1, 1, 4);

    if (net.isHost && state.mode === 'playing' && isFullPartyWipe(getEngineEnemyCtx())) {
      triggerHostPartyWipe();
      endRun();
    } else if (state.mode === 'playing') {
      updateHud();
    }
  }

  function handleCoopHostHandover(msg = {}) {
    if (typeof msg.previousHostSlot === 'number' || msg.previousHostId) {
      const prevHost = state.players.find(
        (p) =>
          p &&
          p !== player &&
          ((msg.previousHostId && p.clientId === msg.previousHostId) ||
            (typeof msg.previousHostSlot === 'number' && p.slot === msg.previousHostSlot))
      );
      if (prevHost && Array.isArray(msg.roster)) {
        const stillInRoster = msg.roster.some(
          (r) => r && (r.clientId === prevHost.clientId || r.slot === prevHost.slot)
        );
        if (!stillInRoster) {
          prevHost.connected = false;
          dropAggroOnPlayer(getEngineEnemyCtx(), prevHost);
          state.players = state.players.filter((p) => p && p !== prevHost);
        }
      }
    }

    state.partySize = clamp(
      msg.activePartySize || net.activePartySize || state.players.length || 1,
      1,
      4
    );

    if (net.isHost && state.mode === 'playing') {
      if (msg.runStats && typeof msg.runStats === 'object') {
        if (typeof msg.runStats.wavesCleared === 'number') {
          state.wavesCleared = Math.max(state.wavesCleared, msg.runStats.wavesCleared);
        }
        if (typeof msg.runStats.clearTimeMs === 'number' && msg.runStats.clearTimeMs > 0) {
          state.lastWaveClearTimeMs = Math.max(
            state.lastWaveClearTimeMs,
            msg.runStats.clearTimeMs
          );
        }
        if (typeof msg.runStats.kills === 'number') {
          state.kills = Math.max(state.kills, msg.runStats.kills);
        }
      }

      if (msg.lastWorldSnapshot && typeof msg.lastWorldSnapshot === 'object') {
        reconcileWorldSnapshot(msg.lastWorldSnapshot, true);
      }

      const waveNumber = state.waveIndex + 1;
      state.waveRng = createWaveSeededRng(
        ((state.runSeed || 0) + waveNumber * 131) || waveNumber,
        getEffectivePartySize()
      );
      const def = buildWaveDefinition(waveNumber, getEffectivePartySize());
      state.currentWaveDef = def;
      state.currentWaveTitle = state.currentWaveTitle || def.title;
      state.currentWaveIsBoss = Boolean(def.isBossWave);
      state.currentWaveIsWarden = Boolean(def.isWardenWave);

      const spawnedFlags = Array.isArray(msg.lastWorldSnapshot?.pendingGroupsSpawned)
        ? msg.lastWorldSnapshot.pendingGroupsSpawned
        : Array.isArray(state.pendingGroups)
        ? state.pendingGroups.map((g) => Boolean(g?.spawned))
        : [];
      state.pendingGroups = def.groups.map((g, idx) => ({
        ...g,
        groupIndex: g.groupIndex ?? idx,
        spawned: idx < spawnedFlags.length ? Boolean(spawnedFlags[idx]) : false
      }));

      for (const e of state.enemies) {
        if (e && !e.dead) hydrateEnemyForSimulation(e, null, true);
      }
      resolveEnemyRelationalLinks(state.enemies);

      if (isFullPartyWipe(getEngineEnemyCtx())) {
        triggerHostPartyWipe();
        endRun();
      }
    }

    if (!ui.lobbyScreen?.classList.contains('hidden')) {
      renderLobbyModal();
    }
    if (state.mode === 'playing') {
      updateHud();
    }
  }

  function handleCoopPartyWipe(msg = {}) {
    if (typeof msg.wavesCleared === 'number') {
      state.wavesCleared = Math.max(0, Math.trunc(msg.wavesCleared));
    }
    if (typeof msg.clearTimeMs === 'number') {
      state.lastWaveClearTimeMs = Math.max(0, Math.trunc(msg.clearTimeMs));
    }
    if (typeof msg.kills === 'number') {
      state.kills = Math.max(0, Math.trunc(msg.kills));
    }
    if (msg.runToken) state.runToken = msg.runToken;
    if (typeof msg.partySize === 'number') state.launchPartySize = msg.partySize;
    if (Array.isArray(msg.players) && msg.players.length > 0) {
      state.launchPlayers = msg.players;
    }

    if (!hasActiveDebugParams() && state.wavesCleared > state.pbWavesCleared) {
      state.pbWavesCleared = state.wavesCleared;
      safeSetStorage('sanctum_pb_wave', String(state.pbWavesCleared));
      syncTitlePb();
    }

    if (msg.leaderboard?.ok) {
      state.submittedRun = true;
      state.lastSubmittedId = Number(msg.leaderboard.id || 0);
      state.lastSubmittedRank = Number(
        msg.leaderboard.rankCategory || msg.leaderboard.rankAll || msg.leaderboard.rank || 0
      );
      state.lastSubmittedIsCoop = (state.launchPartySize || state.partySize) >= 2;
    }

    state.coopMenuOpen = false;
    ui.pauseScreen?.classList.add('hidden');
    endRun();
  }

  function handleCoopReturnedToLobby() {
    state.mode = 'title';
    state.coopMenuOpen = false;
    resetArenaBackdropForTitle(true);
    resetTouchInputs();
    syncControlOverlays();
    ui.hud?.classList.add('hidden');
    ui.bossHud?.classList.add('hidden');
    ui.waveBanner?.classList.add('hidden');
    ui.pauseScreen?.classList.add('hidden');
    ui.endScreen?.classList.add('hidden');
    ui.leaderboardScreen?.classList.add('hidden');
    ui.titleScreen?.classList.add('hidden');
    ui.lobbyScreen?.classList.remove('hidden');
    renderLobbyModal();
  }

  const net = new CoopNetClient(
    {
      onWelcome() {
        renderLobbyModal();
      },
      onRoster(msg) {
        if (Array.isArray(msg?.roster)) {
          const prevCount = state._lastRosterCount || 0;
          const nextCount = msg.roster.length;
          if (prevCount > 0 && nextCount > prevCount) sfx.coopJoin();
          else if (prevCount > 0 && nextCount < prevCount) sfx.coopLeave();
          state._lastRosterCount = nextCount;
          for (const member of msg.roster) {
            if (!member) continue;
            const pl = findPlayerBySlotOrClientId(member.slot, member.clientId);
            if (pl && member.callsign) {
              pl.callsign = member.callsign;
              pl.name = member.callsign;
            }
          }
        }
        if (!ui.lobbyScreen?.classList.contains('hidden')) {
          renderLobbyModal();
        }
      },
      onPing() {
        if (!ui.lobbyScreen?.classList.contains('hidden')) {
          renderLobbyModal();
        }
      },
      onRunStarted(msg) {
        handleCoopRunStarted(msg);
      },
      onPeerState(msg) {
        const peer = findPlayerBySlotOrClientId(msg?.slot, msg?.clientId);
        if (peer && peer !== player) {
          peer._isHostPeerRef = Boolean(net.isHost);
          applyRemotePeerState(peer, msg.state, false, {
            seq: msg?.seq,
            isHost: net.isHost,
            arena: ARENA,
            resolveBounds: resolveArenaBoundsAndPillarsModule
          });
        }
      },
      onPeerAction(msg) {
        handleInboundPeerAction(msg);
      },
      onWorldSnapshot(msg) {
        if (!net.isHost && state.mode === 'playing' && msg?.snapshot) {
          applySnapshotPlayerVitalsAndReconcile(msg.snapshot, false);
          if (net.worldSnapBuffer.entries.length <= 1) {
            reconcileWorldSnapshot(msg.snapshot, false);
          }
        }
      },
      onCombatEvent(msg) {
        handleInboundCombatEvent(msg);
      },
      onPlayerLeft(msg) {
        handleCoopPlayerLeft(msg);
      },
      onHostHandover(msg) {
        handleCoopHostHandover(msg);
      },
      onPartyWipe(msg) {
        handleCoopPartyWipe(msg);
      },
      onReturnedToLobby() {
        handleCoopReturnedToLobby();
      },
      onDisconnected(info) {
        state.partySize = 1;
        state.players = [player];
        player.slot = 0;
        player.id = 'p1';
        player.isLocal = true;
        player.paletteColor = PLAYER_PALETTES[0].color;

        if (info?.reason === 'closed' && state.mode === 'playing') {
          state.mode = 'title';
          state.coopMenuOpen = false;
          resetArenaBackdropForTitle(false);
          resetTouchInputs();
          syncControlOverlays();
          ui.hud?.classList.add('hidden');
          ui.bossHud?.classList.add('hidden');
          ui.waveBanner?.classList.add('hidden');
          ui.pauseScreen?.classList.add('hidden');
          openLobbyModal();
          setLobbyStatus('CONNECTION TO SANCTUM ROOM LOST', 'error');
        } else if (!ui.lobbyScreen?.classList.contains('hidden')) {
          renderLobbyModal();
        }
      },
      onError(err) {
        const text = String(err?.message || err?.error || 'SANCTUM LOBBY ERROR').toUpperCase();
        if (!ui.lobbyScreen?.classList.contains('hidden')) {
          if (net.connected) {
            setLobbyRoomHint(text, 'error');
          } else {
            setLobbyStatus(text, 'error');
          }
        }
      }
    },
    {
      callsign: sanitizeCallsign(safeGetStorage('sanctum_name', ''), 'WANDERER')
    }
  );

  function setInputMode(newMode) {
    if (input.mode === newMode) return;
    if (atlas.loaded && ui.btnStartLabel) {
      ui.btnStartLabel.textContent = newMode === 'touch' ? 'TAP TO ENTER' : 'CLICK OR PRESS SPACE';
    }
    const wasTouch = input.mode === 'touch';
    input.mode = newMode;
    if (wasTouch && newMode !== 'touch') {
      resetTouchInputs();
    }
    syncControlOverlays();
    resize();
  }

  function clearHudIntro() {
    const hi = state.hudIntro;
    hi.active = false;
    hi.elapsed = hi.duration;
    hi.phase = 'done';
    if (ui.hud) {
      ui.hud.classList.remove(
        'hud-building',
        'hud-build-fast',
        'hud-phase-frame',
        'hud-phase-vital',
        'hud-phase-lock'
      );
      ui.hud.classList.add('hud-build-done');
      ui.hud.style.removeProperty('--hp-frame-open');
      ui.hud.style.removeProperty('--hp-frame-alpha');
      ui.hud.style.removeProperty('--shield-frame-open');
      ui.hud.style.removeProperty('--shield-frame-alpha');
      ui.hud.style.removeProperty('--hp-num-alpha');
    }
    ui.hpFill?.classList.remove('hud-intro-filling');
    ui.shieldFill?.classList.remove('hud-intro-filling');
    if (Array.isArray(ui.dashPipBoxes)) {
      for (const box of ui.dashPipBoxes) {
        box?.classList.remove('pip-intro-hidden', 'pip-intro-lock');
      }
    }
    ui.btnFullscreen?.classList.remove('btn-intro-hidden', 'btn-intro-lock');
    ui.btnHudSettings?.classList.remove('btn-intro-hidden', 'btn-intro-lock');
    ui.btnPause?.classList.remove('btn-intro-hidden', 'btn-intro-lock');
  }

  function triggerWave1HudBuild(isRetry = false) {
    const hi = state.hudIntro;
    hi.active = true;
    hi.elapsed = 0;
    hi.duration = isRetry ? 0.45 : 0.80;
    hi.fast = Boolean(isRetry);
    hi.sigilOriginX = player.x;
    hi.sigilOriginY = player.y;
    hi.lockChimePlayed = false;
    hi.phase = 'frame';

    if (ui.hud) {
      ui.hud.classList.remove('hud-build-done', 'hud-phase-vital', 'hud-phase-lock');
      ui.hud.classList.add('hud-building', 'hud-phase-frame');
      ui.hud.classList.toggle('hud-build-fast', hi.fast);
      ui.hud.style.setProperty('--hp-frame-open', '0');
      ui.hud.style.setProperty('--hp-frame-alpha', '0');
      ui.hud.style.setProperty('--shield-frame-open', '0');
      ui.hud.style.setProperty('--shield-frame-alpha', '0');
      ui.hud.style.setProperty('--hp-num-alpha', '0');
    }
    if (Array.isArray(ui.dashPipBoxes)) {
      for (const box of ui.dashPipBoxes) {
        if (!box) continue;
        box.classList.remove('pip-intro-lock');
        box.classList.add('pip-intro-hidden');
      }
    }
    if (ui.btnFullscreen) {
      ui.btnFullscreen.classList.remove('btn-intro-lock');
      ui.btnFullscreen.classList.add('btn-intro-hidden');
    }
    if (ui.btnHudSettings) {
      ui.btnHudSettings.classList.remove('btn-intro-lock');
      ui.btnHudSettings.classList.add('btn-intro-hidden');
    }
    if (ui.btnPause) {
      ui.btnPause.classList.remove('btn-intro-lock');
      ui.btnPause.classList.add('btn-intro-hidden');
    }
  }

  function tickHudIntro(dt) {
    const hi = state.hudIntro;
    if (!hi.active) return;

    hi.elapsed += dt;
    const scale = hi.duration / 0.80;

    if (!hi.lockChimePlayed && hi.elapsed >= 0.40 * scale) {
      hi.lockChimePlayed = true;
      sfx.hudLockIn(hi.fast);
    }

    if (hi.elapsed >= hi.duration) {
      clearHudIntro();
      return;
    }

    let nextPhase = 'frame';
    if (hi.elapsed >= 0.40 * scale) nextPhase = 'lock';
    else if (hi.elapsed >= 0.15 * scale) nextPhase = 'vital';

    if (hi.phase !== nextPhase) {
      hi.phase = nextPhase;
      if (ui.hud) {
        ui.hud.classList.toggle('hud-phase-frame', nextPhase === 'frame');
        ui.hud.classList.toggle('hud-phase-vital', nextPhase === 'vital');
        ui.hud.classList.toggle('hud-phase-lock', nextPhase === 'lock');
      }
    }
  }

  function syncKeycapPressedVisuals() {
    if (!ui.keycapEls) return;
    for (const [code, el] of Object.entries(ui.keycapEls)) {
      if (el) el.classList.toggle('pressed', Boolean(input.keys[code]));
    }
  }

  function clearKeycapHint() {
    const kh = state.keycapHint;
    kh.active = false;
    kh.fading = false;
    kh.fadeTimer = 0;
    kh.dismissed = true;
    if (ui.keycapOverlay) {
      ui.keycapOverlay.classList.add('hidden');
      ui.keycapOverlay.classList.remove('fading', 'keycaps-pre');
    }
  }

  function triggerWave1KeycapHint() {
    const kh = state.keycapHint;
    kh.active = true;
    kh.fading = false;
    kh.elapsed = 0;
    kh.fadeTimer = 0;
    kh.moved = false;
    kh.usedCombat = false;
    kh.dismissed = false;

    if (ui.keycapOverlay) {
      ui.keycapOverlay.classList.remove('fading');
      ui.keycapOverlay.classList.add('keycaps-pre');
    }
    syncKeycapPressedVisuals();
    syncControlOverlays();

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (state.keycapHint.active && !state.keycapHint.dismissed) {
          ui.keycapOverlay?.classList.remove('keycaps-pre');
        }
      });
    }
  }

  function updateKeycapOverlay(dt) {
    const kh = state.keycapHint;
    if (!kh.active || kh.dismissed) return;
    if (state.mode !== 'playing' || state.waveIndex !== 0) {
      if (state.waveIndex > 0) clearKeycapHint();
      return;
    }
    if (input.mode !== 'keyboard') {
      ui.keycapOverlay?.classList.add('hidden');
      return;
    }

    syncKeycapPressedVisuals();

    if (input.keys.KeyW || input.keys.KeyA || input.keys.KeyS || input.keys.KeyD) {
      kh.moved = true;
    }
    if (input.keys.KeyJ || input.keys.KeyK || input.keys.Space) {
      kh.usedCombat = true;
    }

    kh.elapsed += dt;
    if (kh.elapsed >= 0.015 && ui.keycapOverlay?.classList.contains('keycaps-pre')) {
      ui.keycapOverlay.classList.remove('keycaps-pre');
    }

    if (!kh.fading) {
      const shouldFade = ((kh.moved || kh.usedCombat) && kh.elapsed >= 1.8) || kh.elapsed >= 3.5;
      if (shouldFade) {
        kh.fading = true;
        kh.fadeTimer = 0.4;
        ui.keycapOverlay?.classList.add('fading');
      }
    } else {
      kh.fadeTimer -= dt;
      if (kh.fadeTimer <= 0) {
        clearKeycapHint();
      }
    }
  }

  function syncControlOverlays() {
    const isPlaying = state.mode === 'playing';
    const showTouch = input.mode === 'touch' && isPlaying && !state.coopMenuOpen;
    ui.touchControls.classList.toggle('hidden', !showTouch);
    document.body.classList.toggle('touch-active', input.mode === 'touch');
    canvas.classList.toggle('combat-cursor', isPlaying && !state.coopMenuOpen && input.mode === 'mouse');

    const showKeycaps = Boolean(
      isPlaying &&
        !state.coopMenuOpen &&
        !isTouchEnvironment() &&
        state.waveIndex === 0 &&
        input.mode === 'keyboard' &&
        state.keycapHint.active &&
        !state.keycapHint.dismissed
    );
    ui.keycapOverlay?.classList.toggle('hidden', !showKeycaps);
  }

  function getViewportMetrics() {
    const vv = window.visualViewport;
    const width = Math.max(1, Math.round((vv && vv.width) || window.innerWidth || 1));
    const height = Math.max(1, Math.round((vv && vv.height) || window.innerHeight || 1));
    const offsetTop = Math.max(0, Math.round((vv && vv.offsetTop) || 0));
    const offsetLeft = Math.max(0, Math.round((vv && vv.offsetLeft) || 0));
    return { width, height, offsetTop, offsetLeft };
  }

  function computeViewportOuterPadding(vw = canvas.width || window.innerWidth, vh = canvas.height || window.innerHeight) {
    const safeW = Math.max(1, Number(vw) || 1);
    const safeH = Math.max(1, Number(vh) || 1);
    const isPortrait = safeW < safeH || safeW <= 600;
    if (isPortrait) {
      return { padX: 2, padY: 8 };
    }
    const isCompactLandscape =
      safeH <= 520 || (input.mode === 'touch' && Math.min(safeW, safeH) <= 560);
    if (isCompactLandscape) {
      return { padX: 12, padY: 8 };
    }
    const desktopPad = clamp(Math.round(Math.min(safeW, safeH) * 0.014), 10, 18);
    return { padX: desktopPad, padY: desktopPad };
  }

  function computeViewScale(vw = canvas.width || window.innerWidth, vh = canvas.height || window.innerHeight) {
    const safeW = Math.max(1, Number(vw) || 1);
    const safeH = Math.max(1, Number(vh) || 1);
    const { padX, padY } = computeViewportOuterPadding(safeW, safeH);
    const availW = Math.max(1, safeW - padX * 2);
    const availH = Math.max(1, safeH - padY * 2);
    const worldW = ARENA.w || FAIR_VIEW.w;
    const worldH = ARENA.h || FAIR_VIEW.h;
    return Math.max(0.01, Math.min(availW / worldW, availH / worldH));
  }

  function getFairCameraBounds() {
    const worldW = ARENA.w || FAIR_VIEW.w;
    const worldH = ARENA.h || FAIR_VIEW.h;
    const cx = worldW * 0.5;
    const cy = worldH * 0.5;
    return {
      minX: cx,
      maxX: cx,
      minY: cy,
      maxY: cy,
      halfW: cx,
      halfH: cy
    };
  }

  function clampCameraToArena() {
    return {
      x: (ARENA.w || FAIR_VIEW.w) * 0.5,
      y: (ARENA.h || FAIR_VIEW.h) * 0.5
    };
  }

  function getFairViewportScreenRect(vw = canvas.width, vh = canvas.height) {
    const safeW = Math.max(1, Math.round(Number(vw) || window.innerWidth || 1));
    const safeH = Math.max(1, Math.round(Number(vh) || window.innerHeight || 1));
    const worldW = ARENA.w || FAIR_VIEW.w;
    const worldH = ARENA.h || FAIR_VIEW.h;
    const scale = computeViewScale(safeW, safeH);
    const width = Math.max(1, Math.min(safeW, Math.round(worldW * scale)));
    const height = Math.max(1, Math.min(safeH, Math.round(worldH * scale)));
    const left = Math.floor((safeW - width) * 0.5);
    const isPortraitVp = safeW < safeH;
    const top = isPortraitVp
      ? Math.max(54, Math.floor((safeH - height) * 0.32))
      : Math.floor((safeH - height) * 0.5);
    return {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      centerX: left + width * 0.5,
      centerY: top + height * 0.5,
      viewScale: scale,
      sideGutter: left,
      verticalGutter: top
    };
  }

  function getVisibleWorldBounds() {
    const vp = getFairViewportScreenRect();
    const worldW = ARENA.w || FAIR_VIEW.w;
    const worldH = ARENA.h || FAIR_VIEW.h;
    return {
      left: 0,
      right: worldW,
      top: 0,
      bottom: worldH,
      width: worldW,
      height: worldH,
      camX: state.camX,
      camY: state.camY,
      viewScale: vp.viewScale
    };
  }

  function snapCameraToViewport() {
    state.camX = (ARENA.w || FAIR_VIEW.w) * 0.5;
    state.camY = (ARENA.h || FAIR_VIEW.h) * 0.5;
  }

  function worldToScreen(wx, wy) {
    const vp = getFairViewportScreenRect();
    return {
      x: vp.centerX + (wx - Math.round(state.camX)) * vp.viewScale,
      y: vp.centerY + (wy - Math.round(state.camY)) * vp.viewScale
    };
  }

  function getArenaScreenBounds() {
    const vp = getFairViewportScreenRect();
    const tl = worldToScreen(0, 0);
    const br = worldToScreen(ARENA.w, ARENA.h);
    const visLeft = Math.max(vp.left, tl.x);
    const visTop = Math.max(vp.top, tl.y);
    const visRight = Math.min(vp.right, br.x);
    const visBottom = Math.min(vp.bottom, br.y);
    return {
      left: visLeft,
      top: visTop,
      right: visRight,
      bottom: visBottom,
      width: Math.max(0, visRight - visLeft),
      height: Math.max(0, visBottom - visTop),
      fullArenaLeft: tl.x,
      fullArenaTop: tl.y,
      fullArenaRight: br.x,
      fullArenaBottom: br.y,
      fairViewport: vp,
      viewScale: vp.viewScale,
      viewportWidth: canvas.width,
      viewportHeight: canvas.height,
      sideGutter: vp.sideGutter
    };
  }

  // --------------------------------------------------------------------------
  // 7. SOCD WASD MOVEMENT, FACING & MELEE-REACH SMART ATTACKING (J)
  // --------------------------------------------------------------------------
  const FORWARD_SMART_CONE = (65 * Math.PI) / 180; // ±65° forward WASD preference cone

  function resolveSocdPair(negActive, negOrder, posActive, posOrder) {
    if (negActive && posActive) {
      return posOrder >= negOrder ? 1 : -1;
    }
    return (posActive ? 1 : 0) - (negActive ? 1 : 0);
  }

  function getMovementVector() {
    const aDown = Boolean(input.keys.KeyA);
    const dDown = Boolean(input.keys.KeyD);
    const wDown = Boolean(input.keys.KeyW);
    const sDown = Boolean(input.keys.KeyS);

    let mx = resolveSocdPair(aDown, input.keyOrder.KeyA || 0, dDown, input.keyOrder.KeyD || 0);
    let my = resolveSocdPair(wDown, input.keyOrder.KeyW || 0, sDown, input.keyOrder.KeyS || 0);

    if (input.joyMag > 0.08) {
      mx += input.joyDX;
      my += input.joyDY;
    }

    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    return { mx, my, mag: Math.min(1, len) };
  }

  // Smart target selection for J:
  // 1. Only considers enemies actually within blade/wave reach (never twists toward distant foes across the room).
  // 2. Strongly prioritizes enemies inside your forward ±65° WASD cone.
  // 3. Only if the forward cone is empty, falls back to any enemy literally inside close blade reach (e.g. a pursuer right on your heels while kiting).
  function findSmartSlashTarget(baseAngle) {
    const inIaijutsu = player.attackState === 'iaijutsu_charge';
    const chargeReach = inIaijutsu
      ? computeChargedDashMetrics(player.iaijutsuCharge || 0).distance + 16
      : PLAYER_BLADE.reach + 18;
    const forwardReach = player.empowered ? 320 : chargeReach;
    const closeDefenseReach = inIaijutsu ? 0 : PLAYER_BLADE.reach;
    const coneLimit = inIaijutsu ? (44 * Math.PI) / 180 : FORWARD_SMART_CONE;

    let bestForward = null;
    let bestForwardPriority = Infinity;
    let bestCloseFallback = null;
    let bestCloseDist = Infinity;

    for (const e of state.enemies) {
      if (e.dead || (e.isBoss && e.z > 32)) continue;
      const dx = e.x - player.x;
      const dy = e.y - player.y;
      const dist = Math.hypot(dx, dy);

      const ang = Math.atan2(dy, dx);
      const angDiff = Math.abs(normAngle(ang - baseAngle));
      const bodySpan = dist > e.radius ? Math.asin(clamp(e.radius / dist, 0, 0.36)) * 0.5 : 0.2;

      if (dist <= forwardReach + e.radius && angDiff <= coneLimit + bodySpan) {
        let priority = dist * 0.85 + angDiff * 80;
        if (e.aiState === 'stagger') priority -= 20;
        if (e.isBoss) priority -= 16;
        if (priority < bestForwardPriority) {
          bestForwardPriority = priority;
          bestForward = e;
        }
      } else if (closeDefenseReach > 0 && dist <= closeDefenseReach + e.radius) {
        if (dist < bestCloseDist) {
          bestCloseDist = dist;
          bestCloseFallback = e;
        }
      }
    }

    return bestForward || bestCloseFallback;
  }

  function updateAiming() {
    const { mx, my, mag } = getMovementVector();
    if (mag > 0.12) {
      const moveAng = Math.atan2(my, mx);
      input.lastMoveAngle = moveAng;
      player.lastMoveAngle = moveAng;
    }

    if (input.mode === 'mouse') {
      const vp = getFairViewportScreenRect();
      const vis = getVisibleWorldBounds();
      const inv = 1 / Math.max(0.01, vp.viewScale);
      const clampedScreenX = clamp(input.mouseX, vp.left, vp.right);
      const clampedScreenY = clamp(input.mouseY, vp.top, vp.bottom);
      input.worldMouseX = clamp(
        state.camX + (clampedScreenX - vp.centerX) * inv,
        vis.left,
        vis.right
      );
      input.worldMouseY = clamp(
        state.camY + (clampedScreenY - vp.centerY) * inv,
        vis.top,
        vis.bottom
      );
      const cursorAng = Math.atan2(input.worldMouseY - player.y, input.worldMouseX - player.x);

      state.lockedTarget = null;
      let bestD = 90;
      for (const e of state.enemies) {
        if (e.dead || (e.isBoss && e.z > 32)) continue;
        if (
          e.x + e.radius < vis.left ||
          e.x - e.radius > vis.right ||
          e.y + e.radius < vis.top ||
          e.y - e.radius > vis.bottom
        ) {
          continue;
        }
        const d = Math.hypot(e.x - input.worldMouseX, e.y - input.worldMouseY);
        if (d < bestD) {
          bestD = d;
          state.lockedTarget = e;
        }
      }
      player.aimAngle = state.lockedTarget
        ? Math.atan2(state.lockedTarget.y - player.y, state.lockedTarget.x - player.x)
        : cursorAng;
      return;
    }

    if (input.mode === 'touch' && input.slashDragAngle !== null) {
      const dragTarget = findSmartSlashTarget(input.slashDragAngle);
      state.lockedTarget = dragTarget;
      player.aimAngle = dragTarget
        ? Math.atan2(dragTarget.y - player.y, dragTarget.x - player.x)
        : input.slashDragAngle;
      return;
    }

    const target = findSmartSlashTarget(player.lastMoveAngle);
    state.lockedTarget = target;
    player.aimAngle = target
      ? Math.atan2(target.y - player.y, target.x - player.x)
      : player.lastMoveAngle;
  }

  // Character faces WASD movement direction unless actively slashing or in follow-through!
  function updatePlayerFacing() {
    const { mx, mag } = getMovementVector();
    if (
      player.attackState !== 'none' ||
      ((player.postSlashTimer || 0) > 0 && mag < 0.25)
    ) {
      const c = Math.cos(player.attackAngle);
      if (Math.abs(c) > 0.01) {
        player.facing = c >= 0 ? 1 : -1;
      }
      return;
    }

    if (player.dashTimer > 0) {
      if (Math.abs(player.dashDirX) > 0.05) {
        player.facing = player.dashDirX > 0 ? 1 : -1;
      }
      return;
    }

    if (Math.abs(mx) > 0.05) {
      player.facing = mx > 0 ? 1 : -1;
    }
  }

  // --------------------------------------------------------------------------
  // 8. RUN RESET, CO-OP PLAYERS[], SUSTAIN LOOP & ?wave=N&spawn=id SANDBOX
  // --------------------------------------------------------------------------
  const SANDBOX_SPAWN_ALIASES = {
    warden: 'boss_warden',
    archon: 'boss_archon',
    twinblade: 'boss_twinblade',
    reaper: 'boss_reaper',
    sovereign: 'boss_sovereign',
    boss: 'boss_reaper',
    boss1: 'boss_warden',
    boss2: 'boss_archon',
    boss3: 'boss_twinblade',
    boss4: 'boss_reaper',
    boss5: 'boss_sovereign',
    gatekeeper: 'midboss_gatekeeper',
    prior: 'midboss_prior',
    sentinels: 'midboss_sentinels',
    sentinel: 'midboss_sentinels',
    inquisitor: 'midboss_inquisitor',
    crimson_hand: 'midboss_crimson_hand',
    hand: 'midboss_crimson_hand'
  };

  function resolveSandboxSpawnId(rawId) {
    const clean = String(rawId || '').trim().toLowerCase();
    if (!clean) return null;
    if (ARCHETYPE_DEFS[clean]) return clean;
    if (SANDBOX_SPAWN_ALIASES[clean]) return SANDBOX_SPAWN_ALIASES[clean];
    if (ARCHETYPE_DEFS[`boss_${clean}`]) return `boss_${clean}`;
    if (ARCHETYPE_DEFS[`midboss_${clean}`]) return `midboss_${clean}`;
    return null;
  }

  function parseDebugSandboxConfig(
    searchStr = window.location.search || '',
    hashStr = window.location.hash || ''
  ) {
    const rawSearch = String(searchStr || '');
    const rawHash = String(hashStr || '');
    const params = new URLSearchParams(rawSearch.startsWith('?') ? rawSearch : `?${rawSearch.replace(/^\?/, '')}`);

    const hasWaveParam = params.has('wave') && String(params.get('wave') || '').trim() !== '';
    const hasSpawnParam = params.has('spawn') && String(params.get('spawn') || '').trim() !== '';
    const hasEliteParam = params.has('elite') && String(params.get('elite') || '').trim() !== '';
    const hasCountParam = params.has('count') && String(params.get('count') || '').trim() !== '';
    const hasSeedParam = params.has('seed') && String(params.get('seed') || '').trim() !== '';
    const projGalleryRaw = String(params.get('projgallery') || '').trim().toLowerCase();
    const projGallery = projGalleryRaw === '1' || projGalleryRaw === 'true' || projGalleryRaw === 'yes';

    let bossHashNum = null;
    if (/boss5/i.test(rawHash)) bossHashNum = 5;
    else if (/boss4/i.test(rawHash)) bossHashNum = 4;
    else if (/boss3/i.test(rawHash)) bossHashNum = 3;
    else if (/boss2/i.test(rawHash)) bossHashNum = 2;
    else if (/boss1/i.test(rawHash)) bossHashNum = 1;
    else if (/#.*boss/i.test(rawHash) || /^boss$/i.test(rawHash)) bossHashNum = 4;

    let wardenHashNum = null;
    if (/warden5/i.test(rawHash)) wardenHashNum = 5;
    else if (/warden4/i.test(rawHash)) wardenHashNum = 4;
    else if (/warden3/i.test(rawHash)) wardenHashNum = 3;
    else if (/warden2/i.test(rawHash)) wardenHashNum = 2;
    else if (/warden1/i.test(rawHash)) wardenHashNum = 1;
    else if (/#.*warden/i.test(rawHash) || /^warden$/i.test(rawHash)) wardenHashNum = 1;

    let wave = null;
    if (hasWaveParam) {
      const parsedWave = parseInt(params.get('wave'), 10);
      if (Number.isFinite(parsedWave) && parsedWave >= 1) {
        wave = clamp(parsedWave, 1, 999);
      }
    }

    const spawnList = [];
    if (hasSpawnParam) {
      const tokens = String(params.get('spawn') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const tok of tokens) {
        const resolved = resolveSandboxSpawnId(tok);
        if (resolved) spawnList.push(resolved);
      }
    }

    const eliteRaw = String(params.get('elite') || '').trim().toLowerCase();
    const elite = eliteRaw === '1' || eliteRaw === 'true' || eliteRaw === 'yes';

    let count = 1;
    if (hasCountParam) {
      const parsedCount = parseInt(params.get('count'), 10);
      if (Number.isFinite(parsedCount) && parsedCount >= 1) {
        count = clamp(parsedCount, 1, 24);
      }
    }

    let seed = null;
    if (hasSeedParam) {
      const parsedSeed = parseInt(params.get('seed'), 10);
      if (Number.isFinite(parsedSeed)) {
        seed = parsedSeed;
      }
    }

    const isDebug = Boolean(
      hasWaveParam ||
      hasSpawnParam ||
      hasEliteParam ||
      hasCountParam ||
      hasSeedParam ||
      projGallery ||
      bossHashNum !== null ||
      wardenHashNum !== null
    );

    return {
      isDebug,
      hasSpawnParam,
      wave,
      spawnList,
      elite,
      seed,
      count,
      projGallery,
      bossHashNum,
      wardenHashNum
    };
  }

  function hasActiveDebugParams() {
    return Boolean(state.debugRun || state.stickyDebugUrl || parseDebugSandboxConfig().isDebug);
  }

  let cachedEngineEnemyCtx = null;
  function getEngineEnemyCtx() {
    if (!cachedEngineEnemyCtx) {
      cachedEngineEnemyCtx = normalizeCtx({
        state,
        arena: ARENA,
        sfx,
        atlas,
        ui,
        externalBallistics: true,
        damagePlayer,
        damageEnemy,
        killEnemy,
        spawnPickup,
        collectPickup,
        spawnPixels,
        spawnText,
        stampPixelBlood,
        addShake,
        addHitstop,
        pickPerimeterSpawn
      });
    }
    cachedEngineEnemyCtx.arena = ARENA;
    return cachedEngineEnemyCtx;
  }

  function resetPlayerForRun(pl, slotIndex) {
    const offsets = [
      { dx: 0, dy: 70 },
      { dx: -56, dy: 70 },
      { dx: 56, dy: 70 },
      { dx: 0, dy: 118 }
    ];
    const off = offsets[slotIndex % offsets.length];

    pl.x = ARENA.w / 2 + off.dx;
    pl.y = ARENA.h / 2 + off.dy;
    pl.lastMoveAngle = 0;
    pl.facing = 1;
    pl.maxHp = 100;
    pl.hp = 100;
    pl.hpTrail = 100;
    pl.downed = false;
    pl.reviveProgress = 0;
    pl.reviveRescuers = 0;
    pl.dashStamina = 3;
    pl.shieldEndurance = pl.maxShieldEndurance;
    pl.shieldLockoutTimer = 0;
    pl.empowered = false;
    pl.slashFlip = -1;
    pl.slashElapsed = 0;
    pl.postSlashTimer = 0;
    pl._swingHitstopApplied = false;

    pl.moveVelX = 0;
    pl.moveVelY = 0;
    pl.vx = 0;
    pl.vy = 0;
    pl.dashTimer = 0;
    pl.dashPostGrace = 0;
    pl.iframes = 0.6;
    pl.hurtFlash = 0;
    pl.attackState = 'none';
    pl.attackKind = 'none';
    pl.comboStep = 0;
    pl.comboStage = 1;
    pl.comboResetTimer = 0;
    pl.iaijutsuCharge = 0;
    pl.iaijutsuReady = false;
    pl.iaijutsuMaxed = false;
    pl.iaijutsuPierceCue = false;
    pl.iaijutsuRatio = 0;
    pl.iaijutsuDashDist = PLAYER_BLADE.iaijutsu.minDistance;
    pl.iaijutsuDashDur = PLAYER_BLADE.iaijutsu.minDuration;
    pl.iaijutsuStartX = pl.x;
    pl.iaijutsuStartY = pl.y;
    pl.segPrevX = pl.x;
    pl.segPrevY = pl.y;
    pl.hitSet.clear();
    pl.shieldActive = false;
    pl.shieldHoldElapsed = 0;
    pl.shieldPowerWindow = 0;
    pl.shieldRegenDelay = 0;
    pl.shieldRepressCooldown = 0;
    pl.shieldHitFlash = 0;
    pl.parryDeflectGrace = 0;
    clearPlayerStatusEffects(pl);
  }

  function startNewRun(arg1 = false, arg2 = false) {
    const prevMode = state.mode;
    const optsObj = arg2 && typeof arg2 === 'object' ? arg2 : null;
    const isDebug = Boolean(arg1 || (!optsObj && arg2));
    const fastRebuild = Boolean(
      (optsObj && optsObj.fastRebuild) ||
        prevMode === 'gameover' ||
        prevMode === 'paused'
    );
    if (net.active || net.connecting) {
      net.leaveRoom();
    }
    if (autoFocusTimer) {
      clearTimeout(autoFocusTimer);
      autoFocusTimer = null;
    }
    if (document.activeElement === ui.playerNameInput) {
      ui.playerNameInput.blur();
    }
    sfx.ensure();

    const soloCallsign = sanitizeCallsign(
      safeGetStorage('sanctum_name', ''),
      'WANDERER'
    );
    player.slot = 0;
    player.id = 'p1';
    player.clientId = '';
    player.isLocal = true;
    player.connected = true;
    player.callsign = soloCallsign;
    player.name = soloCallsign;
    player.paletteColor = PLAYER_PALETTES[0].color;

    state.players = [player];
    state.partySize = 1;
    state.launchPartySize = 1;
    state.launchPlayers = [soloCallsign];
    state.runSeed = 0;
    state.coopWipeSent = false;
    state.coopMenuOpen = false;
    state._lastBannerWaveIdx = -1;

    const urlDebug = parseDebugSandboxConfig().isDebug;
    if (urlDebug) state.stickyDebugUrl = true;

    for (let i = 0; i < state.players.length; i++) {
      resetPlayerForRun(state.players[i], i);
    }

    state.waveIndex = 0;
    state.wavesCleared = 0;
    state.lastWaveClearTimeMs = 0;
    state.runElapsedMs = 0;
    state.pbWavesCleared = Math.max(
      0,
      parseInt(safeGetStorage('sanctum_pb_wave', '0'), 10) || 0
    );
    state.runStartPb = state.pbWavesCleared;
    state.runToken = generateRunToken();
    state.debugRun = Boolean(isDebug || state.stickyDebugUrl || urlDebug);
    state.sandboxEmptyHold = false;
    state.projGalleryMode = false;
    state.submittedRun = false;
    state.lastSubmittedId = 0;
    state.lastSubmittedRank = 0;
    state.lastSubmittedIsCoop = false;
    state.parriesLanded = 0;
    state.kills = 0;
    state.pickups = [];
    state._bossDropWaveLedger = null;

    applyArenaLayoutForWave(ARENA, state.players, 1);
    resetPlayerPredictionState(player);
    for (let i = 0; i < state.players.length; i++) {
      const pl = state.players[i];
      if (!pl) continue;
      resetPlayerPredictionState(pl);
      pl._isHostPeerRef = Boolean(net.isHost && pl !== player);
      if (Array.isArray(pl._peerSnapBuf)) pl._peerSnapBuf.length = 0;
      pl._peerClockOffsetMs = NaN;
      pl._peerRenderTimeMs = NaN;
    }
    paintBaseArenaFloor(ARENA_LAYOUTS[0], 0);

    input.slashQueued = 0;
    input.freshSlashQueued = 0;
    input.slashHoldTime = 0;
    input.iaijutsuArmed = false;
    input.slashReleaseQueued = false;
    input.lastSlashReleaseAngle = null;
    input.shieldPressQueued = 0;
    input.shieldHeld = false;
    input.dashQueued = 0;

    state.enemies = [];
    state.spawnRifts = [];
    state.projectiles = [];
    state.mortars = [];
    state.hazardZones = [];
    state.enemyArenaEffects = [];
    state.miasmaWaves = [];
    state.slashArcs = [];
    state.iaijutsuTrails = [];
    state.cutStreaks = [];
    state.shockwaves = [];
    state.afterImages = [];
    state.blinkTrails = [];
    state.particles = [];
    state.floatingTexts = [];
    state.chromaJolt.timer = 0;
    state.hitstop = 0;
    state.shake = 0;
    resize();
    snapCameraToViewport(true);

    const fromGate = Boolean(optsObj && optsObj.fromGateTransition && titleGate);
    ui.lobbyScreen?.classList.add('hidden');
    ui.titleScreen.classList.add('hidden');
    ui.pauseScreen.classList.add('hidden');
    ui.endScreen.classList.add('hidden');
    ui.leaderboardScreen.classList.add('hidden');
    ui.settingsScreen?.classList.add('hidden');
    hidePauseConfirm();

    if (fromGate) {
      state.mode = 'entering';
      ui.hud.classList.add('hidden');
      ui.gateCanvas?.classList.remove('hidden');
      syncControlOverlays();
      titleGate.startTransition({
        getTarget: () => {
          const vp = getFairViewportScreenRect();
          const sc = worldToScreen(player.x, player.y + 8);
          return {
            footX: sc.x,
            footY: sc.y,
            drawSize: Math.round(64 * vp.viewScale),
            slot: player.slot ?? 0
          };
        }
      });
      sfx.gateOpen();
      music.unlock();
      syncMusicState();
      return;
    }

    state.mode = 'playing';
    ui.gateCanvas?.classList.add('hidden');
    ui.hud.classList.remove('hidden');
    syncControlOverlays();

    beginWave(state.waveIndex);
    if (state.waveIndex === 0) {
      triggerWave1HudBuild(fastRebuild);
      triggerWave1KeycapHint();
    } else {
      clearHudIntro();
      clearKeycapHint();
    }
    syncControlOverlays();
    updateHud();
  }

  let lastTitleTransitionAt = -Infinity;
  function beginPlayTransition() {
    if (!atlas.loaded) return;
    if (state.mode === 'entering') return;
    if (performance.now() - lastTitleTransitionAt < 500) return;
    lastTitleTransitionAt = performance.now();
    if (!titleGate) {
      startNewRun(false);
      return;
    }
    startNewRun(false, { fromGateTransition: true });
  }

  function completePlayTransition() {
    if (state.mode !== 'entering') return;
    state.mode = 'playing';
    player.animTime = 0;
    titleGate?.resetToTitle();
    ui.gateCanvas?.classList.add('hidden');
    ui.hud.classList.remove('hidden');
    clearAllTransientInputs();
    input.dashQueued = 0;
    input.slashPressed = false;
    input.shieldPressQueued = 0;
    beginWave(state.waveIndex);
    if (state.waveIndex === 0) {
      triggerWave1HudBuild(false);
      triggerWave1KeycapHint();
    } else {
      clearHudIntro();
      clearKeycapHint();
    }
    syncControlOverlays();
    updateHud();
    if (pauseAfterTransition) {
      pauseAfterTransition = false;
      pauseForFullscreenExit();
    }
  }

  function skipPlayTransition() {
    if (state.mode !== 'entering') return;
    if (titleGate && titleGate.getTransitionProgress() < 0.09) return;
    completePlayTransition();
  }

  function getActiveMenuModal() {
    const modals = [ui.rotatePrompt, ui.settingsScreen, ui.pauseScreen, ui.endScreen];
    for (const m of modals) {
      if (m && !m.classList.contains('hidden')) return m;
    }
    return null;
  }

  function getModalMenuItems(modal) {
    if (!modal) return [];
    if (modal === ui.pauseScreen && ui.pauseConfirmBox && !ui.pauseConfirmBox.classList.contains('hidden')) {
      return Array.from(ui.pauseConfirmBox.querySelectorAll('.px-menu-item')).filter((el) => !el.disabled);
    }
    return Array.from(modal.querySelectorAll('.px-menu-item')).filter(
      (el) => !el.disabled && !el.closest('.hidden')
    );
  }

  function setModalSelection(modal, targetEl) {
    const items = getModalMenuItems(modal);
    if (items.length === 0) return;
    const chosen = targetEl && items.includes(targetEl) ? targetEl : items[0];
    for (const el of modal.querySelectorAll('.px-menu-item.is-selected')) {
      el.classList.remove('is-selected');
    }
    chosen.classList.add('is-selected');
  }

  function moveModalSelection(modal, delta) {
    const items = getModalMenuItems(modal);
    if (items.length === 0) return;
    let idx = items.findIndex((el) => el.classList.contains('is-selected'));
    if (idx === -1) idx = 0;
    else idx = (idx + delta + items.length) % items.length;
    setModalSelection(modal, items[idx]);
  }

  document.addEventListener('pointerover', (e) => {
    const item = e.target && e.target.closest ? e.target.closest('.px-menu-item') : null;
    if (!item) return;
    const modal = item.closest('.modal-screen');
    if (modal) setModalSelection(modal, item);
  });

  function hidePauseConfirm() {
    pendingPauseConfirm = null;
    ui.pauseConfirmBox?.classList.add('hidden');
    ui.pauseScreen?.querySelector('.pause-card')?.classList.remove('has-confirm');
    if (ui.pauseScreen && !ui.pauseScreen.classList.contains('hidden')) {
      setModalSelection(ui.pauseScreen, ui.btnResume);
    }
  }

  function requestPauseConfirm(action, msg) {
    pendingPauseConfirm = action;
    if (ui.pauseConfirmMsg) ui.pauseConfirmMsg.textContent = msg;
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    ui.pauseConfirmBox?.classList.remove('hidden');
    ui.pauseScreen?.querySelector('.pause-card')?.classList.add('has-confirm');
    if (ui.pauseScreen) setModalSelection(ui.pauseScreen, ui.btnPauseConfirmYes);
  }

  function openPauseMenu() {
    hidePauseConfirm();
    clearKeycapHint();
    if (net.active) {
      state.coopMenuOpen = true;
      resetTouchInputs();
      syncControlOverlays();
      ui.btnRestartPause?.classList.toggle('hidden', !net.isHost);
      if (ui.btnRestartPause) {
        ui.btnRestartPause.title = 'Return to Lobby';
        ui.btnRestartPause.setAttribute('aria-label', 'Return to Lobby');
      }
      ui.pauseScreen.classList.remove('hidden');
      setModalSelection(ui.pauseScreen, ui.btnResume);
    } else if (state.mode === 'playing') {
      state.mode = 'paused';
      sfx.uiPause(true);
      resetTouchInputs();
      syncControlOverlays();
      ui.btnRestartPause?.classList.remove('hidden');
      if (ui.btnRestartPause) {
        ui.btnRestartPause.title = 'Restart';
        ui.btnRestartPause.setAttribute('aria-label', 'Restart');
      }
      ui.pauseScreen.classList.remove('hidden');
      setModalSelection(ui.pauseScreen, ui.btnResume);
    }
  }

  function closePauseMenu() {
    hidePauseConfirm();
    if (net.active) {
      state.coopMenuOpen = false;
      ui.pauseScreen.classList.add('hidden');
      syncControlOverlays();
    } else if (state.mode === 'paused') {
      state.mode = 'playing';
      ui.pauseScreen.classList.add('hidden');
      syncControlOverlays();
    }
  }

  function returnToTitleScreen() {
    if (net.active || net.connecting) {
      net.leaveRoom();
      clearRoomQueryFromUrl();
    }
    hidePauseConfirm();
    settingsReturnToGame = false;
    settingsReturnScreen = null;
    state.mode = 'title';
    state.coopMenuOpen = false;
    syncMusicState();
    clearHudIntro();
    clearKeycapHint();
    resetArenaBackdropForTitle(false);
    clearAllTransientInputs();
    syncControlOverlays();
    syncTitlePb();
    titleGate?.resetToTitle();
    ui.gateCanvas?.classList.remove('hidden');
    ui.pauseScreen.classList.add('hidden');
    ui.endScreen.classList.add('hidden');
    ui.settingsScreen?.classList.add('hidden');
    ui.hud.classList.add('hidden');
    ui.bossHud.classList.add('hidden');
    ui.waveBanner.classList.add('hidden');
    ui.titleScreen.classList.remove('hidden');
  }

  function applyDebugSandboxFromUrl(
    searchStr = window.location.search || '',
    hashStr = window.location.hash || ''
  ) {
    const cfg = parseDebugSandboxConfig(searchStr, hashStr);
    if (!cfg.isDebug) return false;

    state.stickyDebugUrl = true;
    state.debugRun = true;

    if (cfg.projGallery) {
      startNewRun(true);
      state.debugRun = true;
      state.projGalleryMode = true;
      state.sandboxEmptyHold = true;
      state.enemies = [];
      state.spawnRifts = [];
      state.mortars = [];
      state.hazardZones = [];
      state.enemyArenaEffects = [];
      state.miasmaWaves = [];
      state.pendingGroups = [];
      ARENA.pillars = [];
      paintBaseArenaFloor(
        { ...ARENA_LAYOUTS[0], pillars: [] },
        0
      );
      player.x = 132;
      player.y = ARENA.h - 108;
      player.facing = 1;
      state.projectiles = buildProjectileGalleryItems(ARENA.w, ARENA.h);
      state.waveBannerTimer = 0;
      ui.waveBanner.classList.add('hidden');
      ui.bossHud.classList.add('hidden');
      updateHud();
      return true;
    }

    if (cfg.bossHashNum !== null && cfg.wave === null && cfg.spawnList.length === 0 && !cfg.hasSpawnParam) {
      jumpToBossWave(cfg.bossHashNum);
      return true;
    }

    if (cfg.wardenHashNum !== null && cfg.wave === null && cfg.spawnList.length === 0 && !cfg.hasSpawnParam) {
      jumpToWardenWave(cfg.wardenHashNum);
      return true;
    }

    const targetWaveIdx = cfg.wave !== null ? Math.max(0, cfg.wave - 1) : 0;
    const waveNumber = targetWaveIdx + 1;
    startNewRun(true);
    state.debugRun = true;
    state.enemies = [];
    state.spawnRifts = [];
    state.projectiles = [];
    state.mortars = [];
    state.hazardZones = [];
    state.enemyArenaEffects = [];
    state.miasmaWaves = [];
    state.waveIndex = targetWaveIdx;
    if (cfg.seed !== null && cfg.seed !== undefined) {
      seedEnemyRng(state, cfg.seed);
    }

    if (cfg.spawnList.length > 0) {
      const arenaRes = applyArenaLayoutForWave(ARENA, state.players, waveNumber);
      paintBaseArenaFloor(arenaRes.layout, arenaRes.bloodMoonCycle);

      state.pendingGroups = [];
      state.spawnRifts = [];
      state.waveClock = 0;
      state.waveClearDelay = 0;
      state.waveClearedAwarded = false;
      state.sandboxEmptyHold = false;

      const hasMajorBoss = cfg.spawnList.some((id) => BOSS_IDS.includes(id));
      const hasWarden = cfg.spawnList.some((id) => WARDEN_IDS.includes(id));
      state.currentWaveIsBoss = hasMajorBoss;
      state.currentWaveIsWarden = !hasMajorBoss && hasWarden;
      state.currentWaveTitle = cfg.spawnList
        .map((id) => ARCHETYPE_DEFS[id]?.title || id.toUpperCase())
        .slice(0, 2)
        .join(' + ');
      ui.bannerSub.textContent = `WAVE ${waveNumber}`;
      ui.bannerTitle.textContent = state.currentWaveTitle;
      ui.waveBanner.style.opacity = '1';
      ui.waveBanner.classList.remove('hidden');
      state.waveBannerTimer = 1.35;
      if (!hasMajorBoss && !hasWarden) ui.bossHud.classList.add('hidden');

      const partySize = getEffectivePartySize();
      const totalUnits = Math.max(1, cfg.spawnList.length * cfg.count);
      let slotIdx = 0;

      for (const spawnId of cfg.spawnList) {
        const isBossOrWarden = BOSS_IDS.includes(spawnId) || WARDEN_IDS.includes(spawnId);
        const hpMult = computeWaveHpMult(waveNumber, spawnId, partySize);
        for (let c = 0; c < cfg.count; c++) {
          const pos = pickGateSpawnPosition(
            isBossOrWarden ? 'boss' : 'perimeter',
            slotIdx++,
            totalUnits,
            ARENA,
            state.players,
            isBossOrWarden && c === 0
          );
          spawnEnemy(spawnId, pos, {
            elite: cfg.elite && !isBossOrWarden,
            hpMult,
            partySize,
            ignoreWaveScale: true,
            partyHpApplied: true
          });
        }
      }
    } else if (cfg.hasSpawnParam) {
      const arenaRes = applyArenaLayoutForWave(ARENA, state.players, waveNumber);
      paintBaseArenaFloor(arenaRes.layout, arenaRes.bloodMoonCycle);
      state.pendingGroups = [];
      state.spawnRifts = [];
      state.sandboxEmptyHold = true;
      state.currentWaveIsBoss = false;
      state.currentWaveIsWarden = false;
      state.currentWaveTitle = arenaRes.layout.name;
      ui.bossHud.classList.add('hidden');
    } else {
      beginWave(targetWaveIdx);
    }

    updateHud();
    return true;
  }

  function jumpToBossWave(bossNum = 4, seed = null) {
    const clampedNum = clamp(Math.round(Number(bossNum) || 4), 1, 5);
    const targetWaveIdx = clampedNum * 10 - 1; // Waves 10, 20, 30, 40, 50
    const cfg = parseDebugSandboxConfig();
    const effSeed = seed !== null && seed !== undefined ? seed : cfg.seed;
    state.debugRun = true;
    startNewRun(true);
    state.debugRun = true;
    state.enemies = [];
    state.spawnRifts = [];
    state.projectiles = [];
    state.mortars = [];
    state.waveIndex = targetWaveIdx;
    if (effSeed !== null && effSeed !== undefined) {
      seedEnemyRng(state, effSeed);
    }
    beginWave(targetWaveIdx);
    updateHud();
  }

  function jumpToWardenWave(wardenNum = 1, seed = null) {
    const clampedNum = clamp(Math.round(Number(wardenNum) || 1), 1, 5);
    const targetWaveIdx = (clampedNum - 1) * 10 + 4; // Waves 5, 15, 25, 35, 45
    const cfg = parseDebugSandboxConfig();
    const effSeed = seed !== null && seed !== undefined ? seed : cfg.seed;
    state.debugRun = true;
    startNewRun(true);
    state.debugRun = true;
    state.enemies = [];
    state.spawnRifts = [];
    state.projectiles = [];
    state.mortars = [];
    state.waveIndex = targetWaveIdx;
    if (effSeed !== null && effSeed !== undefined) {
      seedEnemyRng(state, effSeed);
    }
    beginWave(targetWaveIdx);
    updateHud();
  }

  function beginWave(index) {
    if (net.active || state.players.length > 1) state.youTagTimer = 2.2;
    const safeIdx = Math.max(0, Math.floor(Number(index) || 0));
    state.waveIndex = safeIdx;
    const waveNumber = safeIdx + 1;
    const partySize = getEffectivePartySize();

    state.waveClock = 0;
    state.waveClearDelay = 0;
    state.waveClearedAwarded = false;
    state.sandboxEmptyHold = false;
    state._bossDropWaveLedger = null;
    state.waveRng = createWaveSeededRng(
      ((state.runSeed || 0) + waveNumber * 131) || waveNumber,
      partySize
    );
    state._lastBannerWaveIdx = safeIdx;

    const arenaRes = applyArenaLayoutForWave(ARENA, state.players, waveNumber);
    if (arenaRes.changed || safeIdx === 0) {
      paintBaseArenaFloor(arenaRes.layout, arenaRes.bloodMoonCycle);
    }

    const def = buildWaveDefinition(waveNumber, partySize);
    state.currentWaveDef = def;
    state.currentWaveTitle = def.title;
    state.currentWaveIsBoss = Boolean(def.isBossWave);
    state.currentWaveIsWarden = Boolean(def.isWardenWave);
    syncMusicState();
    if (def.isBossWave) sfx.bossIntro(true);
    else if (def.isWardenWave) sfx.bossIntro(false);
    else sfx.waveStart(false);
    state.pendingGroups = def.groups.map((g, gIdx) => ({
      ...g,
      groupIndex: g.groupIndex ?? gIdx,
      spawned: false
    }));
    state.spawnRifts = [];

    if (safeIdx > 0) {
      clearHudIntro();
      clearKeycapHint();
    }

    if (ui.bannerSub) {
      ui.bannerSub.textContent = `WAVE ${waveNumber}`;
    }
    if (ui.bannerTitle) {
      ui.bannerTitle.textContent = def.isBossWave || def.isWardenWave ? def.title : '';
    }
    if (ui.waveBanner) {
      ui.waveBanner.style.opacity = '1';
      ui.waveBanner.classList.remove('hidden');
    }
    state.waveBannerTimer = 1.0;

    if (!def.isBossWave && !def.isWardenWave) {
      ui.bossHud.classList.add('hidden');
    }
    updateWaveHud();
  }

  function pickPerimeterSpawn(preferBossSpot = false) {
    const rVal = typeof state.waveRng === 'function' ? state.waveRng() : Math.random();
    return pickGateSpawnPosition(
      preferBossSpot ? 'boss' : 'perimeter',
      Math.floor(rVal * 8),
      8,
      ARENA,
      state.players,
      preferBossSpot
    );
  }

  function expandGroupUnitSpecs(g) {
    const units = [];
    if (!g || typeof g !== 'object') return units;

    if (Array.isArray(g.spawns) && g.spawns.length > 0) {
      for (const sp of g.spawns) {
        if (!sp || !sp.type) continue;
        const cnt = Math.max(0, Math.floor(Number(sp.count) || 0));
        const isBoss =
          sp.isBoss !== undefined
            ? Boolean(sp.isBoss)
            : BOSS_IDS.includes(sp.type) || WARDEN_IDS.includes(sp.type);
        for (let c = 0; c < cnt; c++) {
          units.push({
            type: sp.type,
            elite: Boolean(sp.elite) && !isBoss,
            hpMult: sp.hpMult ?? 1,
            isBoss,
            gate: sp.gate || g.gate || 'perimeter',
            partySize: sp.partySize ?? getEffectivePartySize(),
            ignoreWaveScale: sp.ignoreWaveScale !== false,
            partyHpApplied: sp.partyHpApplied !== false
          });
        }
      }
      return units;
    }

    const pSize = getEffectivePartySize();
    const waveNum = state.waveIndex + 1;
    if (g.bossKind) {
      const bType = `boss_${g.bossKind}`;
      units.push({
        type: bType,
        elite: false,
        hpMult: computeWaveHpMult(waveNum, bType, pSize),
        isBoss: true,
        gate: g.gate || 'boss',
        partySize: pSize,
        ignoreWaveScale: true,
        partyHpApplied: true
      });
    }
    for (const id of [...BOSS_IDS, ...WARDEN_IDS, ...ENEMY_IDS]) {
      const cnt = Math.max(0, Math.floor(Number(g[id]) || 0));
      if (cnt <= 0) continue;
      const isBoss = BOSS_IDS.includes(id) || WARDEN_IDS.includes(id);
      for (let c = 0; c < cnt; c++) {
        units.push({
          type: id,
          elite: Boolean(g.elite) && !isBoss,
          hpMult: computeWaveHpMult(waveNum, id, pSize),
          isBoss,
          gate: g.gate || (isBoss ? 'boss' : 'perimeter'),
          partySize: pSize,
          ignoreWaveScale: true,
          partyHpApplied: true
        });
      }
    }
    return units;
  }

  function getRemainingHostilesCount() {
    let aliveEnemies = 0;
    for (const e of state.enemies) {
      if (e && !e.dead) aliveEnemies++;
    }
    let riftFootprint = 0;
    for (const r of state.spawnRifts) {
      riftFootprint += r.spawnSpec?.type === 'midboss_sentinels' ? 2 : 1;
    }
    let pendingFootprint = 0;
    for (const g of state.pendingGroups) {
      if (!g || g.spawned) continue;
      const units = expandGroupUnitSpecs(g);
      for (const sp of units) {
        pendingFootprint += sp.type === 'midboss_sentinels' ? 2 : 1;
      }
    }
    return aliveEnemies + riftFootprint + pendingFootprint;
  }

  function spawnPickup(itemId, rawX, rawY, customLife = null, ownerOpts = null) {
    return spawnSustainPickup(getEngineEnemyCtx(), itemId, rawX, rawY, customLife, ownerOpts);
  }

  function collectPickup(p, collector = player) {
    if (!p || p.collected || !canPlayerCollectPickup(p, collector)) return false;
    const prevHp = typeof collector?.hp === 'number' ? collector.hp : (collector?.maxHp || 100);
    const prevMaxHp = collector?.maxHp || 100;
    const def = p.def || PICKUP_DEFS[p.itemId] || PICKUP_DEFS.small_potion;
    const ok = collectSustainPickup(getEngineEnemyCtx(), p, collector);
    if (ok && net.active && net.isHost && collector) {
      const crimsonMastery = collector.maxHp > prevMaxHp;
      const healed =
        typeof p.healedAmount === 'number'
          ? Math.max(0, Math.round(p.healedAmount))
          : Math.max(0, Math.round(collector.hp - prevHp));
      const payload = {
        pickupId: p.id,
        itemId: def.id,
        targetSlot: collector.slot,
        hp: collector.hp,
        maxHp: collector.maxHp,
        crimsonMastery,
        healed,
        healAmount: healed,
        x: Math.round(p.x),
        y: Math.round(p.y)
      };
      if (collector.clientId) payload.targetClientId = collector.clientId;
      net.sendCombatEvent('pickup_collected', payload);
    }
    return ok;
  }

  function spawnEnemy(typeOrCtx, posOrType, optsOrPos = {}, maybeOpts = {}) {
    if (typeOrCtx && typeof typeOrCtx === 'object') {
      return spawnEnemyFromModule(typeOrCtx, posOrType, optsOrPos, maybeOpts);
    }
    return spawnEnemyFromModule(getEngineEnemyCtx(), typeOrCtx, posOrType, optsOrPos);
  }

  // --------------------------------------------------------------------------
  // 9. DAMAGE/HEAL-ONLY POP-UPS, PARTICLES & CO-OP COMBAT RESOLUTION
  // --------------------------------------------------------------------------
  function triggerChromaJolt() {
    // Disabled to preserve crisp pixel-art sprite readability without RGB channel banding
    if (state.chromaJolt) state.chromaJolt.timer = 0;
  }

  function addShake(amount) {
    state.shake = Math.max(state.shake, Math.min(6, amount));
    if (amount >= 4.8 && state.mode === 'playing') {
      triggerChromaJolt(rand(0, TAU), 2, 0.065);
    }
  }

  function addHitstop(duration) {
    state.hitstop = Math.max(state.hitstop, duration);
  }

  const MAX_CUT_STREAKS = 36;
  function spawnCutStreak(enemy, hitAngle, slashFlip = 1, opts = {}) {
    if (!enemy) return;
    const flip = slashFlip < 0 ? -1 : 1;
    const cx = enemy.x;
    const cy = enemy.y - (enemy.isBoss ? 22 : 11) - (enemy.z || 0);
    const baseHalf = enemy.isBoss ? 36 : enemy.isElite ? 26 : 22;
    const halfLen = opts.crossCut ? Math.round(baseHalf * 1.24) : baseHalf;
    const accent = opts.cyan
      ? '#7df4ff'
      : opts.gold || opts.backstab
      ? '#f4cc7a'
      : '#ff4f6d';

    const pushScar = (angOffset, lifeDur) => {
      if (state.cutStreaks.length >= MAX_CUT_STREAKS) {
        state.cutStreaks.shift();
      }
      state.cutStreaks.push({
        x: cx,
        y: cy,
        target: enemy,
        offY: -(enemy.isBoss ? 22 : 11),
        angle: hitAngle + angOffset,
        halfLen,
        accent,
        heavy: Boolean(opts.heavy || opts.crossCut),
        life: lifeDur,
        maxLife: lifeDur
      });
    };

    const primaryAng = hitAngle + flip * 0.64;
    if (opts.crossCut) {
      pushScar(0.68, 0.16);
      pushScar(-0.68, 0.16);
    } else {
      pushScar(flip * 0.64, 0.12);
    }

    // Crisp directional bone-white/gold cut sparks + exit-cone crimson blood spray
    spawnPixels(cx, cy, opts.heavy ? 6 : 3, '#ffffff', opts.heavy ? 300 : 235, primaryAng, 0.24);
    spawnPixels(
      cx,
      cy,
      opts.heavy ? 7 : 3,
      accent,
      opts.heavy ? 265 : 200,
      primaryAng + Math.PI,
      0.32
    );
    spawnPixels(
      enemy.x + Math.cos(hitAngle) * 6,
      cy + Math.sin(hitAngle) * 6,
      opts.heavy ? 10 : 5,
      '#e02443',
      opts.heavy ? 245 : 190,
      hitAngle,
      0.46
    );
    if (!opts.isProjectile || opts.heavy) {
      stampPixelBlood(
        enemy.x + Math.cos(hitAngle) * 10,
        enemy.y + Math.sin(hitAngle) * 8,
        opts.heavy ? 2 : 1
      );
    }
  }

  let flashClearTimer = null;
  function subtleFlash(color, opacity = 0.22, dmgFrac = 0.25) {
    if (!ui.flash) return;
    if (userSettings.reduceMotion) return;
    const isUnblockable = String(color).includes('205');
    const scaled = clamp(0.22 + dmgFrac * 0.55, 0.24, 0.62);
    const rgb = isUnblockable ? '195, 44, 245' : '210, 18, 42';
    ui.flash.style.background = `radial-gradient(circle at center, transparent 54%, rgba(${rgb}, ${scaled.toFixed(2)}) 100%)`;
    ui.flash.style.boxShadow = `inset 0 0 54px rgba(${rgb}, ${(scaled * 0.72).toFixed(2)})`;
    ui.flash.style.opacity = String(clamp(opacity, 0.35, 0.85));
    if (flashClearTimer) clearTimeout(flashClearTimer);
    flashClearTimer = setTimeout(() => {
      if (ui.flash) ui.flash.style.opacity = '0';
    }, 110);
  }

  const MAX_PARTICLES = 180;
  const MAX_FLOATING_TEXTS = 48;
  const MAX_AFTER_IMAGES = 28;

  function spawnText(x, y, text, color = '#f2eadf', size = 12) {
    const validText = assertValidArenaPopupText(text);
    if (state.floatingTexts.length >= MAX_FLOATING_TEXTS) {
      state.floatingTexts.shift();
    }
    state.floatingTexts.push({
      x: Math.round(x + rand(-6, 6)),
      y: Math.round(y - 14),
      vy: -38,
      text: validText,
      color,
      size,
      life: 0.62,
      maxLife: 0.62
    });
  }

  function spawnPixels(x, y, count, color, speed = 150, angleCenter = null, spread = Math.PI) {
    const curLen = state.particles.length;
    if (curLen >= MAX_PARTICLES) return;
    const capCount = Math.min(
      MAX_PARTICLES - curLen,
      curLen > 95 ? Math.min(count, 3) : count
    );
    for (let i = 0; i < capCount; i++) {
      const ang = angleCenter === null ? rand(0, TAU) : angleCenter + rand(-spread, spread);
      const spd = rand(speed * 0.3, speed);
      if (state.particles.length >= 120) state.particles.shift();
      state.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: Math.random() < 0.35 ? 4 : 2,
        color,
        life: rand(0.16, 0.32),
        maxLife: 0.32
      });
    }
  }

  // Perfect parry: timed press. Window is ~110ms (7 frames at 60fps) from the shield press.
  const PARRY_WINDOW = 0.125;
  // After a whiffed parry (window closed with nothing parried) no new parry for 300ms.
  const PARRY_WHIFF_RECOVERY = 0.3;
  // Guard break: shield shatters, the hit lands in full, no guard/parry for 300ms.
  const GUARD_BREAK_STUN = 0.3;
  // Co-op latency allowance for a guest's parry: RTT/2, capped at 60ms.
  const PARRY_LAG_COMP_CAP = 0.06;

  function parryPeerHalfRtt(pl) {
    if (!net.active || !net.isHost || !pl || pl === player) return 0;
    let ping = 0;
    const roster = Array.isArray(net.roster) ? net.roster : [];
    const m = roster.find(
      (r) => r && ((pl.clientId && r.clientId === pl.clientId) || (typeof r.slot === 'number' && r.slot === pl.slot))
    );
    if (m && typeof m.pingMs === 'number') ping = m.pingMs;
    return Math.max(0, ping / 2000);
  }

  function parryLagAllowance(pl) {
    return Math.min(PARRY_LAG_COMP_CAP, parryPeerHalfRtt(pl));
  }

  // How long a guest-targeted projectile outcome is held: the estimated one-way delay,
  // at least the credit allowance, capped at 200ms. The outcome is decided once, at the end.
  function parryPendingHold(pl) {
    if (!net.active || !net.isHost || !pl || pl === player) return 0;
    // Account for Guest ~100ms entity interpolation buffer + 40ms snapshot cadence + RTT + jitter
    // so parry_obs always arrives within the authoritative hold window (resolving immediately on arrival).
    return Math.min(0.55, Math.max(4 * parryPeerHalfRtt(pl) + 0.18, 0.38, parryLagAllowance(pl)));
  }

  // allowance = credited RTT/2 (capped). halfRtt = estimated one-way delay.
  // The window is anchored at the estimated press moment on the host clock, and may run
  // at most `allowance` past the normal end, so the host-side remainder is shortened when
  // the message itself arrived late.
  function openParryWindow(pl, allowance = 0, halfRtt = allowance) {
    const remaining = Math.max(0, Math.min(PARRY_WINDOW, PARRY_WINDOW + allowance - halfRtt));
    pl.shieldPowerWindow = remaining;
    pl.parryAttemptOpen = remaining > 0;
    pl.parryOpenedAt = state.time - halfRtt;
    pl.parryAllowBonus = allowance;
  }

  function closeParryAttempt(pl, whiffed) {
    if (!pl) return;
    if (pl.parryAttemptOpen) {
      pl.parryAttemptOpen = false;
      if (whiffed) {
        pl.parryRecovery = Math.max(pl.parryRecovery || 0, PARRY_WHIFF_RECOVERY);
        if (pl === player && !pl.downed && pl.hp > 0) sfx.parryWhiff?.();
      }
    }
  }

  function tickParryTimers(pl, dt) {
    if (!pl) return;
    if (pl.parryRecovery > 0) pl.parryRecovery = Math.max(0, pl.parryRecovery - dt);
    if (pl.parryFlash > 0) pl.parryFlash = Math.max(0, pl.parryFlash - dt);
  }

  function getShieldBubbleRadius(pl = player) {
    const pct = clamp(pl.shieldEndurance / (pl.maxShieldEndurance || 100), 0, 1);
    return Math.round(lerp(13, 29, pct));
  }

  function getShieldBubbleColor(pl = player) {
    const pct = pl.shieldEndurance / (pl.maxShieldEndurance || 100);
    if (pct >= 0.58) return '#7df4ff';
    if (pct >= 0.26) return '#f4cc7a';
    return '#ff4f6d';
  }

  function triggerHudHitJolt() {
    if (!ui.hudLeft) return;
    ui.hudLeft.classList.remove('hit-shake');
    void ui.hudLeft.offsetWidth;
    ui.hudLeft.classList.add('hit-shake');
  }

  function breakPlayerShield(pl = player) {
    pl.shieldActive = false;
    pl.shieldHoldElapsed = 0;
    pl.shieldPowerWindow = 0;
    pl.shieldEndurance = 0;
    pl.shieldLockoutTimer = GUARD_BREAK_STUN;
    pl.parryRecovery = Math.max(pl.parryRecovery || 0, GUARD_BREAK_STUN);
    pl.shieldRegenDelay = 0;
    sfx.guardBreak ? sfx.guardBreak() : sfx.shieldBreak();
    addShake(5);
    // Crisp pixel shards: 8 axis/diagonal splinters plus a short square ring.
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      spawnPixels(pl.x + Math.cos(a) * 10, pl.y - 6 + Math.sin(a) * 10, 2, i % 2 ? '#dffcff' : '#7df4ff', 230, a, 0.12);
    }
    spawnPixels(pl.x, pl.y - 6, 8, '#ff4f6d', 150);
    state.shockwaves.push({
      x: pl.x,
      y: pl.y - 6,
      r: 14,
      maxR: 68,
      color: '#ff4f6d',
      width: 2,
      life: 0.22,
      maxLife: 0.22,
      friendly: true,
      damage: 0
    });
  }

  function triggerPerfectParry(pl, sourceX, sourceY, attacker = null) {
    const hero = pl && typeof pl === 'object' && typeof pl.hp === 'number' ? pl : player;
    sfx.parry();
    state.parriesLanded++;
    addHitstop(0.05);
    addShake(4);
    // Crisp pixel parry flash in the parrying player's slot color (no chroma split).
    hero.parryFlash = 0.16;
    hero.parryAttemptOpen = false;

    // Zero HP heal — Perfect Parry rewards Shield Endurance, Dash Stamina & Empowered 62-dmg Parry Wave!
    hero.shieldEndurance = Math.min(hero.maxShieldEndurance, hero.shieldEndurance + 24);
    hero.dashStamina = Math.min(hero.maxDash, hero.dashStamina + 1.5);

    hero.empowered = true;
    hero._localEmpowerChangeAt = performance.now();
    // No post-parry grace: every projectile resolves on its own against the 110ms window.
    hero.parryDeflectGrace = 0;
    hero.shieldRepressCooldown = 0;
    hero.iframes = Math.max(hero.iframes, 0.28);

    if (net.active && net.isHost) {
      net.sendCombatEvent('player_parried', {
        targetSlot: hero.slot,
        x: round1(hero.x),
        y: round1(hero.y),
        srcX: round1(sourceX),
        srcY: round1(sourceY),
        endurance: Math.round(hero.shieldEndurance),
        empowered: true
      });
    }

    const mx = (hero.x + sourceX) * 0.5;
    const my = (hero.y + sourceY) * 0.5;
    const parryCol = getPaletteForSlot(hero.slot ?? 0).color;
    spawnPixels(mx, my, 12, parryCol, 215);
    spawnPixels(mx, my, 6, '#fff6e0', 120);
    state.shockwaves.push({
      x: mx,
      y: my,
      r: 12,
      maxR: 96,
      color: parryCol,
      width: 2,
      life: 0.2,
      maxLife: 0.2,
      friendly: true,
      damage: 0
    });

    const director = getSquadDirector(getEngineEnemyCtx());

    if (attacker && (!attacker.isBoss || (attacker.staggerImmuneTimer || 0) <= 0)) {
      attacker.aiState = 'stagger';
      attacker.staggerTimer =
        attacker.parryStaggerDuration ||
        (attacker.isBoss ? 1.4 : attacker.type === 'wraith' ? 2.6 : 2.1);
      if (attacker.isBoss) {
        attacker.staggerImmuneTimer = 2.6;
        attacker.chainsLeft = 0;
        attacker.smashChainsLeft = 0;
      }
      attacker.parryable = false;
      attacker.hitDone = true;
      director.releaseAttackToken(attacker);
      const pushAng = Math.atan2(attacker.y - hero.y, attacker.x - hero.x);
      const pushSpd = 260 / Math.sqrt(attacker.weight || 1.0);
      attacker.vx = Math.cos(pushAng) * pushSpd;
      attacker.vy = Math.sin(pushAng) * pushSpd;
    }

    for (const e of state.enemies) {
      if (!e || e.dead || e === attacker || (e.isBoss && (e.staggerImmuneTimer || 0) > 0)) continue;
      if (Math.hypot(e.x - hero.x, e.y - hero.y) < 95) {
        e.aiState = 'stagger';
        e.staggerTimer = Math.max(e.staggerTimer || 0, e.isBoss ? 0.95 : 1.5);
        if (e.isBoss) e.staggerImmuneTimer = 2.4;
        e.parryable = false;
        director.releaseAttackToken(e);
      }
    }
  }

  function damagePlayer(targetOrAmount, a1, a2, a3 = true, a4 = null) {
    if (state.mode !== 'playing') return false;

    let targetPlayer = player;
    let amount = 0;
    let srcX = 0;
    let srcY = 0;
    let optsOrCanParry = true;
    let legacyAttacker = null;

    if (targetOrAmount && typeof targetOrAmount === 'object') {
      targetPlayer = targetOrAmount;
      amount = Number(a1) || 0;
      srcX = Number(a2) || targetPlayer.x;
      srcY = Number(a3) || targetPlayer.y;
      optsOrCanParry = a4 !== null && a4 !== undefined ? a4 : true;
    } else {
      amount = Number(targetOrAmount) || 0;
      srcX = Number(a1) || player.x;
      srcY = Number(a2) || player.y;
      optsOrCanParry = a3;
      legacyAttacker = a4;
      if (optsOrCanParry && typeof optsOrCanParry === 'object' && optsOrCanParry.targetPlayer) {
        targetPlayer = optsOrCanParry.targetPlayer;
      }
    }

    if (!targetPlayer || targetPlayer.downed || targetPlayer.hp <= 0) return false;

    let canParry = true;
    let canShield = true;
    let unblockable = false;
    let attacker = null;
    let effect = null;

    if (typeof optsOrCanParry === 'boolean') {
      canParry = optsOrCanParry;
      canShield = true;
      attacker = legacyAttacker;
    } else if (optsOrCanParry && typeof optsOrCanParry === 'object') {
      canParry = optsOrCanParry.canParry !== false;
      canShield = optsOrCanParry.canShield !== false;
      unblockable = Boolean(optsOrCanParry.unblockable);
      attacker = optsOrCanParry.attacker || null;
      effect = typeof optsOrCanParry.effect === 'string' ? optsOrCanParry.effect : null;
    }

    if (unblockable || effect === 'unparryable') {
      unblockable = true;
      canParry = false;
      canShield = false;
    }

    // Active Space-Dash / Iaijutsu Flash-Cut / Dash-Strike i-frames evade all attacks!
    if (
      (targetPlayer.dashTimer > 0 ||
        targetPlayer.attackState === 'iaijutsu_dash' ||
        targetPlayer.attackState === 'dash_strike') &&
      targetPlayer.iframes > 0
    ) {
      return false;
    }

    // 1. Smash Power-Shield Window (first 0.13s of pressing K): 0 endurance cost Perfect Parry!
    if (canParry && targetPlayer.shieldActive && targetPlayer.shieldPowerWindow > 0) {
      if (targetPlayer.parryDeflectGrace <= 0) {
        targetPlayer.parryAttemptOpen = false;
        triggerPerfectParry(targetPlayer, srcX, srcY, attacker);
        targetPlayer.parryDeflectGrace = 0;
      } else if (attacker && !attacker.isBoss) {
        attacker.aiState = 'stagger';
        attacker.staggerTimer = Math.max(attacker.staggerTimer || 0, attacker.parryStaggerDuration || 1.5);
        attacker.parryable = false;
      }
      return false;
    }

    // 2. Unblockable 100-HP Boss One-Shots shatter any held Shield Bubble and pierce straight through!
    if (unblockable && targetPlayer.shieldActive) {
      breakPlayerShield(targetPlayer);
      if (net.active && net.isHost) {
        net.sendCombatEvent('player_shield_hit', {
          targetSlot: targetPlayer.slot,
          endurance: 0,
          broken: true,
          lockout: GUARD_BREAK_STUN,
          heavy: true,
          x: round1(targetPlayer.x),
          y: round1(targetPlayer.y)
        });
      }
    }

    // 3. Sustained Smash Bros. Shield Bubble: drains endurance proportional to hit damage,
    //    spilling any excess leftover damage straight into HP with a 4.0s lockout!
    let hpDamage = amount;
    if (canShield && targetPlayer.shieldActive && targetPlayer.shieldEndurance > 0) {
      const guardCost = Math.max(0, amount);
      // Holding the guard drains stamina earlier in the same frame; judge the cost against
      // the stamina the player had before this frame's drain so an exact-cost guard holds.
      const stamForCost =
        targetPlayer._stamPreDrainAt === state.time && targetPlayer._stamPreDrain > targetPlayer.shieldEndurance
          ? targetPlayer._stamPreDrain
          : targetPlayer.shieldEndurance;
      if (stamForCost < guardCost) {
        // Guard break: stamina can't pay the full cost, so the guard shatters and the FULL hit lands.
        targetPlayer.shieldEndurance = 0;
        breakPlayerShield(targetPlayer);
        if (net.active && net.isHost) {
          net.sendCombatEvent('player_shield_hit', {
            targetSlot: targetPlayer.slot,
            endurance: 0,
            broken: true,
            lockout: GUARD_BREAK_STUN,
            heavy: true,
            x: round1(targetPlayer.x),
            y: round1(targetPlayer.y)
          });
        }
        // fall through to HP damage with the full amount (no partial absorption)
      } else {
      targetPlayer.shieldEndurance = Math.max(0, targetPlayer.shieldEndurance - guardCost);
      targetPlayer.shieldHitFlash = 0.14;
      targetPlayer.shieldRegenDelay = 0.65;

      const pushAng = Math.atan2(targetPlayer.y - srcY, targetPlayer.x - srcX);
      const slideForce = amount >= 40 ? 155 : 85;
      targetPlayer.vx += Math.cos(pushAng) * slideForce;
      targetPlayer.vy += Math.sin(pushAng) * slideForce;

      if (attacker) {
        const atkPush = (amount >= 40 ? 160 : 120) / Math.sqrt(attacker.weight || 1.0);
        attacker.vx -= Math.cos(pushAng) * atkPush;
        attacker.vy -= Math.sin(pushAng) * atkPush;
      }

      if (targetPlayer.shieldEndurance <= 0) {
        // Paid exactly: fully absorbed, but the guard is spent and shatters.
        breakPlayerShield(targetPlayer);
        if (net.active && net.isHost) {
          net.sendCombatEvent('player_shield_hit', {
            targetSlot: targetPlayer.slot,
            endurance: 0,
            broken: true,
            lockout: GUARD_BREAK_STUN,
            heavy: true,
            x: round1(targetPlayer.x),
            y: round1(targetPlayer.y)
          });
        }
        targetPlayer.iframes = Math.max(targetPlayer.iframes, 0.25);
        return false;
      } else {
        const col = getShieldBubbleColor(targetPlayer);
        sfx.shieldBlock(amount >= 40);
        addHitstop(amount >= 40 ? 0.032 : 0.016);
        addShake(amount >= 40 ? 3.2 : 1.6);
        spawnPixels(
          (targetPlayer.x + srcX) * 0.5,
          (targetPlayer.y + srcY) * 0.5,
          amount >= 40 ? 10 : 6,
          col,
          175
        );
        if (net.active && net.isHost) {
          net.sendCombatEvent('player_shield_hit', {
            targetSlot: targetPlayer.slot,
            endurance: Math.round(targetPlayer.shieldEndurance),
            broken: false,
            lockout: 0,
            heavy: amount >= 40,
            x: round1(targetPlayer.x),
            y: round1(targetPlayer.y)
          });
        }
        return false;
      }
      }
    }

    if (targetPlayer.iframes > 0) return false;

    const finalHpDmg = Math.max(1, Math.round(hpDamage));
    targetPlayer.hp = Math.max(0, targetPlayer.hp - finalHpDmg);
    targetPlayer.iframes = 0.22; // Snappy mercy i-frames prevent same-frame multi-hit insta-gibs
    targetPlayer.hurtFlash = 0.24;

    if (targetPlayer.hp > 0 && (effect === 'slow' || effect === 'poison')) {
      applyPlayerStatusEffect(targetPlayer, effect);
    }

    const hitColor = unblockable
      ? '#f7d884'
      : effect === 'poison'
      ? '#7ae858'
      : effect === 'slow'
      ? '#c79bff'
      : '#ff4f6d';

    sfx.hurt();
    if (targetPlayer === player) {
      triggerHudHitJolt();
      subtleFlash(
        unblockable
          ? 'rgba(246, 212, 126, 0.36)'
          : effect === 'poison'
          ? 'rgba(62, 168, 58, 0.28)'
          : effect === 'slow'
          ? 'rgba(138, 76, 216, 0.30)'
          : 'rgba(210, 16, 40, 0.34)',
        0.8,
        clamp(finalHpDmg / Math.max(1, targetPlayer.maxHp || 100), 0.1, 1)
      );
    }
    addShake(finalHpDmg >= 45 ? 6 : 5);
    addHitstop(finalHpDmg >= 45 ? 0.065 : 0.045);
    spawnPixels(
      targetPlayer.x,
      targetPlayer.y,
      finalHpDmg >= 45 ? 14 : 9,
      hitColor,
      195
    );
    spawnText(
      targetPlayer.x,
      targetPlayer.y - 14,
      `-${finalHpDmg}`,
      hitColor,
      finalHpDmg >= 45 ? 14 : 12
    );

    const kbAng = Math.atan2(targetPlayer.y - srcY, targetPlayer.x - srcX);
    targetPlayer.vx += Math.cos(kbAng) * (finalHpDmg >= 45 ? 270 : 225);
    targetPlayer.vy += Math.sin(kbAng) * (finalHpDmg >= 45 ? 270 : 225);

    const ectx = getEngineEnemyCtx();
    if (targetPlayer.hp <= 0) {
      targetPlayer.hp = 0;
      targetPlayer.downed = true;
      targetPlayer.reviveProgress = 0;
      targetPlayer.reviveRescuers = 0;
      targetPlayer.shieldActive = false;
      targetPlayer.attackState = 'none';
      targetPlayer.dashTimer = 0;
      targetPlayer.moveVelX = 0;
      targetPlayer.moveVelY = 0;
      clearPlayerStatusEffects(targetPlayer);
      dropAggroOnPlayer(ectx, targetPlayer);
    }

    if (net.active && net.isHost) {
      const dmgPayload = {
        targetSlot: targetPlayer.slot,
        projNetId: targetPlayer._damageProjNetId || null,
        dmg: finalHpDmg,
        hp: targetPlayer.hp,
        maxHp: targetPlayer.maxHp,
        downed: targetPlayer.downed,
        unblockable: Boolean(unblockable),
        x: round1(targetPlayer.x),
        y: round1(targetPlayer.y),
        srcX: round1(srcX),
        srcY: round1(srcY)
      };
      if (effect) dmgPayload.effect = effect;
      if (targetPlayer.slowTimer > 0) {
        dmgPayload.slowTimer = round2(targetPlayer.slowTimer);
        dmgPayload.slowMaxTimer = round2(targetPlayer.slowMaxTimer || targetPlayer.slowTimer);
        dmgPayload.slowMult = round2(targetPlayer.slowMult || STATUS_EFFECT_CONFIG.slow.speedMult);
      }
      if (targetPlayer.poisonTimer > 0) {
        dmgPayload.poisonTimer = round2(targetPlayer.poisonTimer);
        dmgPayload.poisonMaxTimer = round2(targetPlayer.poisonMaxTimer || targetPlayer.poisonTimer);
      }
      net.sendCombatEvent('player_damaged', dmgPayload);
      if (targetPlayer.downed) {
        net.sendCombatEvent('player_downed', {
          targetSlot: targetPlayer.slot,
          x: round1(targetPlayer.x),
          y: round1(targetPlayer.y)
        });
      }
    }

    if (targetPlayer.downed && isFullPartyWipe(ectx)) {
      if (net.active) {
        if (net.isHost) {
          triggerHostPartyWipe();
          endRun();
        }
      } else if (state.deathPendingTimer <= 0) {
        state.deathPendingTimer = 0.65;
        sfx.playerDeath();
        addHitstop(0.08);
        addShake(7);
        spawnPixels(targetPlayer.x, targetPlayer.y - 10, 22, '#e02443', 190);
        spawnPixels(targetPlayer.x, targetPlayer.y - 10, 10, '#f2eadf', 130);
      }
    }
    return true;
  }

  function damageEnemy(enemy, rawDamage, knockback, hitAngle, options = {}) {
    if (!enemy || enemy.dead) return false;
    const ectx = getEngineEnemyCtx();
    const mod = evaluateEnemyDamageModifiers(ectx, enemy, rawDamage, hitAngle, options);

    const weight = enemy.weight || 1.0;
    const pushSpeed = (knockback * mod.knockbackMult) / weight;
    enemy.vx = (enemy.vx || 0) + Math.cos(hitAngle) * pushSpeed;
    enemy.vy = (enemy.vy || 0) + Math.sin(hitAngle) * pushSpeed;

    if (mod.deflected) {
      sfx.shieldDeflect();
      if (!mod.immune) addHitstop(0.012);
      if (mod.immune && net.active) {
        if (!net.isHost && !options.isProjectile) {
          net.sendCombatEvent('melee_hit', {
            toHostOnly: true,
            enemyId: enemy.id,
            rawDamage,
            knockback,
            hitAngle: round3(hitAngle)
          });
        } else if (net.isHost) {
          net.sendCombatEvent('enemy_hit', {
            enemyId: enemy.id,
            dmg: 0,
            hp: Math.max(0, Math.round(enemy.hp)),
            immune: true,
            hitAngle: round3(hitAngle),
            isBoss: Boolean(enemy.isBoss),
            attackerSlot: options.attacker?.slot ?? net.slot,
            x: Math.round(enemy.x),
            y: Math.round(enemy.y)
          });
        }
      }
      return false;
    }

    const dmg = mod.finalDamage;
    const isFinisher = Boolean(options.finisher || options.isProjectile || options.cyan);
    const heavyImpact = Boolean(
      isFinisher || options.heavy || mod.staggered || mod.backstab || mod.stuckAxePunish
    );
    const stopDur = options.hitstopDur ?? (options.cyan ? 0.040 : 0.034);
    const slashFlip = options.slashFlip ?? options.attacker?.slashFlip ?? 1;
    const attacker = options.attacker || null;

    // Crisp directional knockback flinch timer & angle
    enemy.flinchTimer = enemy.isBoss ? 0.075 : 0.11;
    enemy.flinchAngle = hitAngle;

    // Peer 0ms Local Hit Feedback + Lag-Compensated Claim to Host
    if (net.active && !net.isHost) {
      enemy.hurtFlash = 0.12;
      sfx.hit(heavyImpact);
      if (isFinisher && (!attacker || !attacker._swingHitstopApplied || options.isProjectile)) {
        if (attacker && !options.isProjectile) attacker._swingHitstopApplied = true;
        addHitstop(stopDur);
        triggerChromaJolt(hitAngle, 2, 0.065);
      }
      addShake(isFinisher ? 3.2 : 0.9);
      spawnCutStreak(enemy, hitAngle, slashFlip, {
        cyan: Boolean(options.cyan),
        gold: Boolean(options.gold),
        backstab: mod.backstab,
        heavy: heavyImpact,
        crossCut: Boolean(options.crossCut),
        isProjectile: Boolean(options.isProjectile)
      });
      spawnText(enemy.x, enemy.y - (enemy.radius || 15), `-${dmg}`, mod.popupColor, 12);

      if (!options.isProjectile) {
        net.sendCombatEvent('melee_hit', {
          toHostOnly: true,
          enemyId: enemy.id,
          rawDamage,
          knockback,
          hitAngle: round3(hitAngle),
          cyan: Boolean(options.cyan),
          finisher: Boolean(options.finisher),
          pierceShield: Boolean(options.pierceShield),
          crossCut: Boolean(options.crossCut),
          heavy: heavyImpact,
          forceStagger: Boolean(options.forceStagger)
        });
      }
      return true;
    }

    enemy.hp -= dmg;
    enemy.hurtFlash = 0.12;
    if (enemy.isBoss) {
      checkAndTriggerBossPhaseTransition(ectx, enemy);
    }

    if (
      options.forceStagger &&
      (!enemy.isBoss || (!isBossInvulnerable(enemy) && enemy.aiState !== 'leap_air'))
    ) {
      enemy.aiState = 'stagger';
      enemy.staggerTimer = Math.max(enemy.staggerTimer || 0, enemy.isBoss ? 0.8 : 1.25);
      enemy.parryable = false;
      getSquadDirector(ectx).releaseAttackToken(enemy);
    }

    if (!options._suppressAttackerLocalEcho) {
      sfx.hit(heavyImpact);
      // Zero hitstop stutter on fast light Cut 1/2 hits; punchy hitstop + RGB jolt on finishers!
      if (isFinisher && (!attacker || !attacker._swingHitstopApplied || options.isProjectile)) {
        if (attacker && !options.isProjectile) attacker._swingHitstopApplied = true;
        addHitstop(stopDur);
        triggerChromaJolt(hitAngle, 2, 0.065);
      }
      addShake(isFinisher ? 3.2 : 0.9);
    } else {
      sfx.hit(heavyImpact);
    }

    spawnCutStreak(enemy, hitAngle, slashFlip, {
      cyan: Boolean(options.cyan),
      gold: Boolean(options.gold),
      backstab: mod.backstab,
      heavy: heavyImpact,
      crossCut: Boolean(options.crossCut),
      isProjectile: Boolean(options.isProjectile)
    });

    spawnText(enemy.x, enemy.y - (enemy.radius || 15), `-${dmg}`, mod.popupColor, 12);

    const willKill = enemy.hp <= 0;
    if (willKill) {
      killEnemy(enemy, options);
    }

    if (net.active && net.isHost) {
      net.sendCombatEvent('enemy_hit', {
        enemyId: enemy.id,
        dmg,
        hp: Math.max(0, Math.round(enemy.hp)),
        popupColor: mod.popupColor,
        heavy: heavyImpact,
        killed: Boolean(enemy.dead),
        isBoss: Boolean(enemy.isBoss),
        attackerSlot: options.attacker?.slot ?? net.slot,
        x: Math.round(enemy.x),
        y: Math.round(enemy.y)
      });
    }
    return true;
  }

  function killEnemy(enemy, options = {}) {
    if (!enemy || enemy.dead) return;
    enemy.dead = true;
    state.kills++;

    stampPixelBlood(enemy.x, enemy.y, enemy.isBoss ? 10 : 4);
    spawnPixels(enemy.x, enemy.y - 8, enemy.isBoss ? 22 : 9, '#e02443', enemy.isBoss ? 240 : 165);

    handleEnemyDeathEffects(getEngineEnemyCtx(), enemy);

    if (enemy.isBoss) {
      sfx.bossDeath();
      addHitstop(0.11);
      addShake(6);
      const anyLivingBoss = state.enemies.some((o) => o && !o.dead && o.hp > 0 && o.isBoss);
      if (!anyLivingBoss) {
        ui.bossHud.classList.add('hidden');
      }
    } else {
      sfx.enemyDeath(Boolean(enemy.isElite));
      if (state.kills > 0 && state.kills % 5 === 0) sfx.comboStreak(state.kills);
      if (options.finisher || options.isProjectile || options.cyan) {
        addHitstop(0.026);
      }
    }
  }

  // --------------------------------------------------------------------------
  // 10. PLAYER ACTIONS: SPACE DASH, K SMASH SHIELD BUBBLE & J INSTANT SLASH
  // --------------------------------------------------------------------------
  function dropShieldBubble(pl = player, applyRepressDelay = true) {
    const hero = typeof pl === 'boolean' ? player : pl;
    const repress = typeof pl === 'boolean' ? pl : applyRepressDelay;
    if (!hero || !hero.shieldActive) return;
    hero.shieldActive = false;
    hero.shieldHoldElapsed = 0;
    if (hero === player) sfx.shieldDown();
    hero.shieldPowerWindow = 0;
    closeParryAttempt(hero, true);
    hero.shieldRegenDelay = Math.max(hero.shieldRegenDelay, 0.55);
    if (repress) {
      hero.shieldRepressCooldown = Math.max(hero.shieldRepressCooldown, 0.22);
    }
    if (hero === player && net.active && state.mode === 'playing') {
      net.sendPlayerAction('shield_drop', {
        endurance: round1(player.shieldEndurance)
      });
    }
  }

  function tryStartDash() {
    if (player.downed || player.hp <= 0) return false;
    if (player.dashStamina < 1 || player.dashTimer > 0) return false;

    // Out-of-Shield Roll & 0-Frame Attack/Iaijutsu Cancel: Space immediately cancels any shield or attack frame!
    if (player.shieldActive) {
      dropShieldBubble(player, false);
    }
    const wasChargingIai = player.attackState === 'iaijutsu_charge';
    input.iaijutsuArmed = false;
    input.slashReleaseQueued = false;

    player.dashStamina -= 1;
    player.dashDuration = 0.18;
    player.dashTimer = 0.18;
    player.dashPostGrace = 0;
    player.iframes = Math.max(player.iframes, 0.22);
    player.attackState = 'none';
    player.attackKind = 'none';
    player.iaijutsuCharge = 0;
    player.iaijutsuReady = false;
    player.iaijutsuMaxed = false;
    player.iaijutsuPierceCue = false;
    player.postSlashTimer = 0;
    player.moveVelX = 0;
    player.moveVelY = 0;
    if (wasChargingIai) {
      sfx.stopIaijutsuCharge();
      if (net.active && state.mode === 'playing') {
        net.sendPlayerAction('iaijutsu_cancel', {});
      }
    }

    // Strictly dash in held SOCD WASD direction, or last WASD movement direction if neutral!
    const { mx, my, mag } = getMovementVector();
    let dashAngle;
    if (mag > 0.08) {
      dashAngle = Math.atan2(my, mx);
      player.lastMoveAngle = dashAngle;
      input.lastMoveAngle = dashAngle;
    } else {
      dashAngle = player.lastMoveAngle;
    }

    player.dashBaseAngle = dashAngle;
    player.dashCurAngle = dashAngle;
    player.dashDirX = Math.cos(dashAngle);
    player.dashDirY = Math.sin(dashAngle);
    updatePlayerFacing();

    sfx.dash();
    spawnPixels(
      player.x,
      player.y,
      6,
      player.paletteColor || '#e02443',
      135,
      dashAngle + Math.PI,
      0.55
    );
    spawnAfterImage(player);

    if (net.active && state.mode === 'playing') {
      net.sendPlayerAction('dash', {
        x: round1(player.x),
        y: round1(player.y),
        angle: round3(player.dashCurAngle),
        facing: player.facing
      });
    }
    return true;
  }

  function spawnAfterImage(pl = player) {
    const slot = ((Math.trunc(Number(pl?.slot) || 0) % 4) + 4) % 4;
    const frames = atlas.playerDashTints?.[slot] || atlas.tinted.player_dash?.crimson;
    if (!frames || !frames.length) return;
    if (state.afterImages.length >= MAX_AFTER_IMAGES) {
      state.afterImages.shift();
    }
    if (state.afterImages.length >= 24) state.afterImages.shift();
    state.afterImages.push({
      x: pl.x,
      y: pl.y,
      facing: pl.facing,
      spr: frames[0],
      life: 0.2,
      maxLife: 0.2
    });
  }

  function tryActivateShield(grantPowerShield = true) {
    if (player.downed || player.hp <= 0) return false;
    if (player.shieldActive) return true;
    if (player.shieldLockoutTimer > 0 || player.shieldEndurance <= 1) return false;
    // Allow 0-frame K Power-Shield parry out of ANY attack/charge/lunge, and after first 50ms of dash!
    if (player.dashTimer > (grantPowerShield ? 0.13 : 0)) return false;
    if (grantPowerShield && player.shieldRepressCooldown > 0) return false;
    // Anti-mash: a whiffed parry locks out new parry windows briefly (holding guard is still fine).
    if (grantPowerShield && (player.parryRecovery || 0) > 0) return tryActivateShield(false);

    const wasChargingIai = player.attackState === 'iaijutsu_charge';
    input.iaijutsuArmed = false;
    input.slashReleaseQueued = false;
    player.dashTimer = 0;
    player.dashPostGrace = 0;
    player.attackState = 'none';
    player.attackKind = 'none';
    player.iaijutsuCharge = 0;
    player.iaijutsuReady = false;
    player.iaijutsuMaxed = false;
    player.iaijutsuPierceCue = false;
    player.postSlashTimer = 0;
    player.moveVelX = 0;
    player.moveVelY = 0;
    if (wasChargingIai) {
      sfx.stopIaijutsuCharge();
      if (net.active && state.mode === 'playing') {
        net.sendPlayerAction('iaijutsu_cancel', {});
      }
    }
    player.shieldActive = true;
    player.shieldHoldElapsed = 0;
    player.shieldPowerWindow = 0;
    player.parryAttemptOpen = false;
    if (grantPowerShield) {
      openParryWindow(player, 0);
      markProjectilesAlreadyInsideGuard(player);
    }
    player.shieldRegenDelay = 0.6;

    sfx.parryStance();
    if (net.active && state.mode === 'playing') {
      net.sendPlayerAction('shield_start', {
        x: round1(player.x),
        y: round1(player.y),
        power: Boolean(grantPowerShield),
        endurance: round1(player.shieldEndurance),
        // Guest-local time-to-contact (s) per projectile at the moment of the press, so the
        // host can judge the press against what the guest saw, independent of arrival delay.
        leads: net.isHost ? undefined : guestParryLeads()
      });
      if (!net.isHost) guestRecordParryPress();
    }
    if (player.shieldPowerWindow > 0 && net.active && !net.isHost) {
      checkPeerMeleeParry(player);
    }
    return true;
  }

  function checkPeerMeleeParry(pl = player) {
    if (!net.active || net.isHost || !pl || pl.downed || pl.hp <= 0) return;
    if (pl.shieldPowerWindow <= 0 && pl.parryDeflectGrace <= 0) return;

    for (const e of state.enemies) {
      if (!e || e.dead || !e.parryable || e.unblockableMove || e._parryClaimed) continue;
      const parryReach = (e.isBoss ? 148 : 108) + (pl.radius || 14);
      if (Math.hypot(e.x - pl.x, e.y - pl.y) <= parryReach) {
        e._parryClaimed = true;
        e.parryable = false;
        triggerPerfectParry(pl, e.x, e.y, e);
        net.sendCombatEvent('parry_claim', {
          toHostOnly: true,
          enemyId: e.id,
          projNetId: null,
          x: round1(pl.x),
          y: round1(pl.y)
        });
        break;
      }
    }
  }

  // Projectile parry/hit resolution happens exactly once, in the authoritative projectile
  // loop (resolveEnemyProjectileVsPlayer). Kept as a no-op so older call sites stay harmless.
  function checkProjectileParry(_pl = player) {}


  // --------------------------------------------------------------------------
  // Projectile vs player: exactly one outcome per projectile.
  //   parry  -> reflected in the player's slot color, zero damage
  //   guard  -> held shield bubble absorbs it for endurance (no reflect)
  //   hit    -> damage
  // --------------------------------------------------------------------------
  // A shot already inside the guard radius when the shield comes up was not met by a timed
  // press: it is guarded/hit normally instead of being parried late.
  function markProjectilesAlreadyInsideGuard(pl) {
    if (!pl) return;
    for (const p of state.projectiles) {
      if (!p || p.dead || p.friendly) continue;
      const pRad = p.radius || 9;
      if (p._pendingHit && p._pendingHit.pl === pl) continue; // held for this press: still eligible
      const d = Math.hypot(pl.x - p.x, pl.y - p.y);
      if (d <= getShieldBubbleRadius(pl) + pRad * 0.72 || d <= pl.bulletRadius + pRad * 0.82) {
        if (!(p._noParryFor instanceof Set)) p._noParryFor = new Set();
        p._noParryFor.add(pl);
      }
    }
  }

  function parryWindowOpen(pl) {
    return Boolean(pl && pl.shieldActive && pl.shieldPowerWindow > 0);
  }

  function applyAuthoritativePoisonDotTick(targetPl, tickDmg) {
    if (!targetPl || targetPl.downed || targetPl.hp <= 0) return;
    const dmg = Math.max(1, Math.round(tickDmg));
    targetPl.hp = Math.max(0, targetPl.hp - dmg);
    spawnPixels(targetPl.x, targetPl.y - 6, 4, '#7ae858', 95);
    spawnText(targetPl.x, targetPl.y - 14, `-${dmg}`, '#7ae858', 11);

    const ectx = getEngineEnemyCtx();
    if (targetPl.hp <= 0) {
      targetPl.hp = 0;
      targetPl.downed = true;
      targetPl.reviveProgress = 0;
      targetPl.reviveRescuers = 0;
      targetPl.shieldActive = false;
      targetPl.attackState = 'none';
      targetPl.dashTimer = 0;
      targetPl.moveVelX = 0;
      targetPl.moveVelY = 0;
      clearPlayerStatusEffects(targetPl);
      dropAggroOnPlayer(ectx, targetPl);
    }

    if (net.active && net.isHost) {
      net.sendCombatEvent('player_damaged', {
        targetSlot: targetPl.slot,
        dmg,
        hp: targetPl.hp,
        maxHp: targetPl.maxHp,
        downed: targetPl.downed,
        isDot: true,
        effect: 'poison',
        x: round1(targetPl.x),
        y: round1(targetPl.y)
      });
      if (targetPl.downed) {
        net.sendCombatEvent('player_downed', {
          targetSlot: targetPl.slot,
          x: round1(targetPl.x),
          y: round1(targetPl.y)
        });
      }
    }

    if (targetPl.downed && isFullPartyWipe(ectx)) {
      if (net.active) {
        if (net.isHost) {
          triggerHostPartyWipe();
          endRun();
        }
      } else if (state.deathPendingTimer <= 0) {
        state.deathPendingTimer = 0.65;
        sfx.playerDeath();
        addHitstop(0.08);
        addShake(7);
        spawnPixels(targetPl.x, targetPl.y - 10, 22, '#e02443', 190);
        spawnPixels(targetPl.x, targetPl.y - 10, 10, '#f2eadf', 130);
      }
    }
  }

  function reflectProjectileFromParry(p, pl) {
    p.friendly = true;
    p.deflected = true;
    p.attacker = pl;
    p.ownerSlot = pl.slot ?? 0;
    p.moveType = 'straight';
    p.homingRate = 0;
    p.curveRate = 0;
    p.sineAmp = 0;
    p.boomerangTime = 0;
    p.splitCount = 0;
    resetProjectileTrail(p);
    p._pendingHit = null;
    p._resolvedBy = pl;
    let targetAng = pl.aimAngle || Math.atan2(-(p.vy || 0), -(p.vx || 0));
    if (p.owner && !p.owner.dead) {
      targetAng = Math.atan2(p.owner.y - p.y, p.owner.x - p.x);
    }
    const spd = Math.max(540, Math.hypot(p.vx, p.vy) * 1.85);
    p.vx = Math.cos(targetAng) * spd;
    p.vy = Math.sin(targetAng) * spd;
    p.angle = targetAng;
    if (!p._parryBoosted) {
      p._parryBoosted = true;
      p.damage = Math.round(p.damage * 3.0);
    }
    p.knockback = 185;
    p.life = 2.0;
    pl.parryAttemptOpen = false;
    const nearOwner =
      p.owner && !p.owner.dead && Math.hypot(p.owner.x - pl.x, p.owner.y - pl.y) <= 145 ? p.owner : null;
    triggerPerfectParry(pl, p.x, p.y, nearOwner);
    sendProjectileOutcome(p, pl, 'parry');
  }

  let localProjOutcomeCounter = 0;
  function projectileNetId(p) {
    if (!p.netId) p.netId = 'pr_local_' + (++localProjOutcomeCounter);
    return p.netId;
  }

  // Host -> guests: authoritative per-projectile outcome so guests only ever display
  // what the host decided (parry / guard / break / hit), keyed by projectile id.
  function sendProjectileOutcome(p, pl, outcome) {
    if (!net.active || !net.isHost || !p) return;
    net.sendCombatEvent('proj_outcome', {
      projNetId: projectileNetId(p),
      targetSlot: pl ? pl.slot : null,
      outcome,
      hp: pl ? Math.round(pl.hp) : null,
      endurance: pl ? Math.round(pl.shieldEndurance) : null
    });
  }

  function commitProjectileHit(p, pl, viaBubble) {
    p._pendingHit = null;
    p.dead = true;
    projectileNetId(p);
    const hpBefore = pl.hp;
    const endBefore = pl.shieldEndurance;
    const downedBefore = Boolean(pl.downed);
    pl._damageProjNetId = p.netId;
    const projEffect = resolveProjectileEffect(p);
    const projUnblockable = isProjectileUnblockable(p);
    if (viaBubble) {
      damagePlayer(pl, p.damage, p.x, p.y, {
        canParry: false,
        canShield: true,
        unblockable: false,
        effect: projEffect
      });
    } else {
      damagePlayer(pl, p.damage, p.x, p.y, {
        canParry: false,
        canShield: !projUnblockable,
        unblockable: projUnblockable,
        effect: projEffect
      });
    }
    pl._damageProjNetId = null;
    if (net.active && net.isHost && pl !== player) {
      if (!Array.isArray(state.parryHitLog)) state.parryHitLog = [];
      state.parryHitLog.push({
        p,
        pl,
        t: state.time,
        hpBefore,
        endBefore,
        downedBefore,
        hpAfter: pl.hp,
        iframesBefore: 0
      });
      if (state.parryHitLog.length > 32) state.parryHitLog.shift();
    }
    const broke = endBefore > 0 && pl.shieldEndurance <= 0 && !pl.shieldActive && viaBubble;
    let outcome = 'hit';
    if (pl.hp < hpBefore) outcome = broke ? 'break' : 'hit';
    else if (pl.shieldEndurance < endBefore - 1) outcome = broke ? 'break' : 'guard';
    sendProjectileOutcome(p, pl, outcome);
  }

  function resolveEnemyProjectileVsPlayer(p, pl) {
    if (!p || p.dead || p.friendly || !pl) return false;
    const pRad = p.radius || 9;
    const dToPl = Math.hypot(pl.x - p.x, pl.y - p.y);
    const projUnblockable = isProjectileUnblockable(p);
    const canDeflectShot = isProjectileParryable(p);
    const bubbleContact =
      pl.shieldActive && !projUnblockable && dToPl <= getShieldBubbleRadius(pl) + pRad * 0.72;
    const bodyContact = dToPl <= pl.bulletRadius + pRad * 0.82;
    if (!bubbleContact && !bodyContact) return false;

    const isRemoteGuest = Boolean(net.active && net.isHost && pl !== player);
    if (isRemoteGuest && canDeflectShot) {
      // For buffered Guests, parry_obs (0..6 rendered frames before bodyContact on Guest's screen)
      // is the sole parry authority so the ~100ms snapshot buffer never shifts the -6..0 window.
      if (!bodyContact) {
        p._guestBubbleMet = pl;
        return false;
      }
      projectileNetId(p);
      const obsVal = pl.parryObs && p.netId ? pl.parryObs.get(p.netId) : undefined;
      if (typeof obsVal === 'number') {
        if (
          obsVal >= 0 &&
          obsVal <= 6 &&
          !pl.downed &&
          pl.hp > 0 &&
          (pl.shieldLockoutTimer || 0) <= 0
        ) {
          reflectProjectileFromParry(p, pl);
        } else {
          commitProjectileHit(
            p,
            pl,
            Boolean((bubbleContact || p._guestBubbleMet === pl) && pl.shieldActive)
          );
        }
        return true;
      }
      const hold = parryPendingHold(pl);
      if (hold > 0 && (pl.parryRecovery || 0) <= 0) {
        p._pendingHit = {
          pl,
          t: state.time,
          until: state.time + hold,
          viaBubble: Boolean(bubbleContact || p._guestBubbleMet === pl),
          hitX: p.x,
          hitY: p.y
        };
        return true;
      }
      commitProjectileHit(
        p,
        pl,
        Boolean((bubbleContact || p._guestBubbleMet === pl) && pl.shieldActive)
      );
      return true;
    }

    // 1. Perfect parry (local Host / solo): only while the timed window from the press is open.
    const lateForThisPress = p._noParryFor instanceof Set && p._noParryFor.has(pl);
    if (canDeflectShot && parryWindowOpen(pl) && !lateForThisPress) {
      reflectProjectileFromParry(p, pl);
      return true;
    }

    // 2./3. Held guard absorbs (endurance) or the hit lands.
    commitProjectileHit(p, pl, bubbleContact);
    return true;
  }

  // Guest: seconds until each visible hostile projectile reaches this player, at press time.
  // ---- Guest-observed parry timing (frames on the guest's own screen) ----
  // The guest records the frame of its shield press, then watches each hostile projectile on
  // its own rendered screen. When the displayed projectile reaches body contact distance
  // (bulletRadius + radius*0.82 = 16.38), it reports how many frames before that displayed
  // contact frame the press happened (0 = pressed on the contact frame, negative = after).
  // No prediction: only frames that were actually displayed are used.
  let guestViewFrame = 0; // frame currently displayed on the guest (last completed guest tick)
  let guestParryPress = null; // { frame, sent:Set, hist:Map }
  const GUEST_OBS_KEEP_FRAMES = 40;
  function guestRecordParryPress() {
    if (!net.active || net.isHost) return;
    // The press is applied on the upcoming guest tick, which displays frame guestViewFrame + 1.
    guestParryPress = { frame: guestViewFrame + 1, sent: new Set(), hist: new Map() };
    // Seed history with the currently displayed positions.
    guestObserveFrame(guestViewFrame, true);
  }
  function guestSendParryObs(id, value) {
    const pr = guestParryPress;
    if (!pr || pr.sent.has(id)) return;
    pr.sent.add(id);
    net.sendCombatEvent('parry_obs', { id, framesBeforeContact: value, toHostOnly: true });
  }
  function guestObserveFrame(frame, seeding = false) {
    const pr = guestParryPress;
    if (!pr || !Array.isArray(state.projectiles)) return;
    if (!seeding && !player.shieldActive) { guestParryPress = null; return; }
    if (frame - pr.frame > GUEST_OBS_KEEP_FRAMES) { guestParryPress = null; return; }
    const seen = new Set();
    for (const p of state.projectiles) {
      if (!p || !p.netId) continue;
      const id = p.netId;
      seen.add(id);
      let h = pr.hist.get(id);
      if (!h) { h = { samples: [], done: false }; pr.hist.set(id, h); }
      if (h.done) continue;
      const d = Math.hypot(player.x - p.x, player.y - p.y);
      const gone = Boolean(p.dead || p.friendly || p.deflected);
      if (gone) { guestFinishObs(id, h, frame, true); continue; }
      h.samples.push([frame, d]);
      if (h.samples.length > 12) h.samples.shift();
      if (d <= player.bulletRadius + (p.radius || 9) * 0.82) {
        h.done = true;
        guestSendParryObs(id, frame - pr.frame);
      }
    }
    for (const [id, h] of pr.hist) {
      if (!h.done && !seen.has(id)) guestFinishObs(id, h, frame, true);
    }
  }
  function guestFinishObs(id, h, frame, removed) {
    h.done = true;
    const s = h.samples;
    if (!s.length) return;
    const contact = player.bulletRadius + 9 * 0.82;
    const last = s[s.length - 1];
    const first = s[Math.max(0, s.length - 4)];
    if (last[1] <= contact) { guestSendParryObs(id, last[0] - guestParryPress.frame); return; }
    let slope = 0;
    if (last[0] > first[0]) slope = (first[1] - last[1]) / (last[0] - first[0]);
    if (!(slope > 0.2)) return; // not approaching: nothing to report
    const extra = Math.ceil((last[1] - contact) / slope - 1e-9);
    guestSendParryObs(id, last[0] + extra - guestParryPress.frame);
  }
  function hostReceiveParryObs(peer, id, value) {
    if (!peer || typeof id !== 'string' || !Number.isInteger(value)) return;
    if (!peer.parryObs) peer.parryObs = new Map();
    peer.parryObs.set(id, value);
    if (peer.parryObs.size > 64) peer.parryObs.delete(peer.parryObs.keys().next().value);
    for (const p of state.projectiles) {
      const ph = p && p._pendingHit;
      if (!ph || ph.pl !== peer || p.dead || p.friendly || p.netId !== id) continue;
      if (state.time >= ph.until) continue; // arrived after the hold: ignore
      if (
        value >= 0 &&
        value <= 6 &&
        !peer.downed &&
        peer.hp > 0 &&
        (peer.shieldLockoutTimer || 0) <= 0 &&
        isProjectileParryable(p)
      ) {
        if (Number.isFinite(ph.hitX) && Number.isFinite(ph.hitY)) {
          p.x = ph.hitX;
          p.y = ph.hitY;
        }
        reflectProjectileFromParry(p, peer);
      } else {
        commitProjectileHit(p, peer, Boolean(ph.viaBubble && peer.shieldActive));
      }
    }
  }

  function guestParryLeads() {
    const out = [];
    if (!Array.isArray(state.projectiles)) return out;
    for (const p of state.projectiles) {
      if (!p || p.dead || p.friendly || !p.netId) continue;
      const dx = player.x - p.x, dy = player.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > 260 || d < 0.001) continue;
      const closing = ((p.vx || 0) * dx + (p.vy || 0) * dy) / d;
      if (closing <= 1) continue;
      const contact = player.bulletRadius + (p.radius || 9) * 0.82;
      out.push([p.netId, Math.round(((d - contact) / closing) * 1000) / 1000]);
      if (out.length >= 16) break;
    }
    return out;
  }

  // Host: a held guest hit is a parry only if the guest's own press was inside the true
  // window on the guest's screen (lead within [0, PARRY_WINDOW]).
  // Solo effective window is 6 frames (presses -6..0 parry); 0.120s keeps guest leads in that band.
  const GUEST_PARRY_LEAD_MAX = 0.12;
  function guestLeadKnown(p, pl) {
    return Boolean(pl && pl.parryLeads && p && p.netId && typeof pl.parryLeads.get(p.netId) === 'number');
  }
  function guestLeadInWindow(p, pl) {
    if (!guestLeadKnown(p, pl)) return false;
    const lead = pl.parryLeads.get(p.netId);
    return lead >= 0 && lead <= GUEST_PARRY_LEAD_MAX;
  }
  // Held guest hit: when the guest reported its own timing, that alone decides (no extra leeway
  // from the host-side window, which is anchored to the late arrival).
  function heldGuestParryOk(p, pl) {
    // Guest-targeted held hit: parry only if the guest reported seeing its press 0..6 frames
    // before contact on its own screen. Otherwise guard / guard break / hit as usual.
    if (net.active && net.isHost && pl && pl !== player) {
      const v = pl.parryObs && p && p.netId ? pl.parryObs.get(p.netId) : undefined;
      return (
        typeof v === 'number' &&
        v >= 0 &&
        v <= 6 &&
        !pl.downed &&
        pl.hp > 0 &&
        (pl.shieldLockoutTimer || 0) <= 0
      );
    }
    if (guestLeadKnown(p, pl)) return pl.shieldActive && guestLeadInWindow(p, pl);
    return parryWindowOpen(pl);
  }

  function resolvePendingParryHits(pl) {
    if (!pl) return;
    for (const p of state.projectiles) {
      const ph = p && p._pendingHit;
      if (!ph || ph.pl !== pl || p.dead || p.friendly) continue;
      const late = p._noParryFor instanceof Set && p._noParryFor.has(pl);
      const timed = heldGuestParryOk(p, pl);
      if (timed && !late && isProjectileParryable(p)) {
        reflectProjectileFromParry(p, pl);
      }
    }
    // No undo path: outcomes are held until any credited late press has arrived, then decided once.
  }

  function tickPendingParryHits() {
    if (!Array.isArray(state.parryHitLog)) state.parryHitLog = [];
    for (const p of state.projectiles) {
      const ph = p && p._pendingHit;
      if (!ph) continue;
      const pl = ph.pl;
      if (p.dead || p.friendly) {
        p._pendingHit = null;
        continue;
      }
      if (!pl || pl.downed || pl.hp <= 0) {
        p._pendingHit = null;
        p.dead = true;
        continue;
      }
      if (heldGuestParryOk(p, pl) && isProjectileParryable(p)) {
        if (Number.isFinite(ph.hitX) && Number.isFinite(ph.hitY)) {
          p.x = ph.hitX;
          p.y = ph.hitY;
        }
        reflectProjectileFromParry(p, pl);
        continue;
      }
      if (state.time >= ph.until) {
        commitProjectileHit(p, pl, Boolean(ph.viaBubble && pl.shieldActive));
      }
    }
    if (state.parryHitLog.length) {
      state.parryHitLog = state.parryHitLog.filter((h) => h && !h.undone && state.time - h.t < 0.4);
    }
  }

  let localClientProjCounter = 0;
  function fireParryWave(angle, pl = player, opts = null) {
    pl.empowered = false;
    pl._localEmpowerChangeAt = performance.now();
    addShake(2.5);
    const isGuestOwnSpawn = Boolean(net.active && !net.isHost && pl === player);
    const cpid =
      opts?.cpid ||
      (isGuestOwnSpawn ? `cp_${pl.slot ?? 0}_${++localClientProjCounter}` : null);
    const ox = Number.isFinite(opts?.originX) ? opts.originX : pl.x + Math.cos(angle) * 24;
    const oy = Number.isFinite(opts?.originY) ? opts.originY : pl.y + Math.sin(angle) * 24;
    const waveProj = {
      kind: 'crimson_wave',
      friendly: true,
      attacker: pl,
      ownerSlot: pl.slot ?? 0,
      clientProjId: cpid,
      pierce: true,
      hitIds: new Set(),
      x: ox,
      y: oy,
      vx: Math.cos(angle) * 620,
      vy: Math.sin(angle) * 620,
      angle,
      radius: 26,
      damage: 62,
      knockback: 175,
      life: 0.95,
      maxLife: 0.95
    };
    if (isGuestOwnSpawn) {
      waveProj._localPredicted = true;
      waveProj._localBornAt = performance.now();
    }
    state.projectiles.push(waveProj);
    return waveProj;
  }

  const MAX_IAIJUTSU_TRAILS = 16;
  function spawnIaijutsuTrail(pl, x0, y0, x1, y1, angle, opts = {}) {
    if (state.iaijutsuTrails.length >= MAX_IAIJUTSU_TRAILS) {
      state.iaijutsuTrails.shift();
    }
    const life = opts.life || 0.24;
    const rec = {
      ownerPlayer: pl || player,
      x0,
      y0,
      x1,
      y1,
      angle,
      kind: opts.kind || 'iaijutsu',
      cyan: Boolean(opts.cyan),
      ratio: clamp(Number(opts.ratio ?? 1), 0, 1),
      cloakColor: pl?.paletteColor || '#ff4f6d',
      liveFollow: Boolean(opts.liveFollow),
      life,
      maxLife: life
    };
    state.iaijutsuTrails.push(rec);
    return rec;
  }

  function distToSegment(px, py, x0, y0, x1, y1) {
    const vx = x1 - x0;
    const vy = y1 - y0;
    const lenSq = vx * vx + vy * vy;
    if (lenSq <= 1e-6) return Math.hypot(px - x0, py - y0);
    const t = clamp(((px - x0) * vx + (py - y0) * vy) / lenSq, 0, 1);
    return Math.hypot(px - (x0 + vx * t), py - (y0 + vy * t));
  }

  const iaiSightScratch = { x: 0, y: 0, dist: 0 };
  function computeIaijutsuEndpoint(originX, originY, angle, maxDist = PLAYER_BLADE.iaijutsu.dashDistance) {
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    const minB = ARENA.wallPad + 14;
    const maxW = ARENA.w - minB;
    const maxH = ARENA.h - minB;
    let lastX = originX;
    let lastY = originY;
    let lastD = 0;

    for (let d = 6; d <= maxDist; d += 6) {
      const nx = originX + dirX * d;
      const ny = originY + dirY * d;
      if (nx < minB || nx > maxW || ny < minB || ny > maxH) break;
      let hitPillar = false;
      for (let i = 0; i < ARENA.pillars.length; i++) {
        const pil = ARENA.pillars[i];
        if (Math.hypot(nx - pil.x, ny - pil.y) < pil.r + 13) {
          hitPillar = true;
          break;
        }
      }
      if (hitPillar) break;
      lastX = nx;
      lastY = ny;
      lastD = d;
    }

    iaiSightScratch.x = lastX;
    iaiSightScratch.y = lastY;
    iaiSightScratch.dist = lastD;
    return iaiSightScratch;
  }

  function spawnPlayerComboCrescents(pl, angle, stageCfg, empowered = false) {
    const life = stageCfg.arcLife || 0.135;
    const isFinisher = Boolean(stageCfg.finisher);
    state.slashArcs.push({
      x: pl.x,
      y: pl.y,
      ownerPlayer: pl,
      followPlayer: true,
      isPlayerCrescent: true,
      angle,
      flipY: pl.slashFlip,
      tint: empowered ? 'cyan' : null,
      goldEdge: isFinisher && !empowered,
      cloakColor: pl.paletteColor || '#ff4f6d',
      scale: 2,
      reach: stageCfg.reach,
      halfArc: stageCfg.halfArc,
      arcThick: stageCfg.arcThick || 22,
      fastSweep: Boolean(stageCfg.fastSweep),
      radius: stageCfg.reach,
      heavy: isFinisher,
      life,
      maxLife: life
    });

    // Stage 3 Twin-Fang X-Cleave spawns an intersecting counter-angled twin crescent!
    if (isFinisher) {
      state.slashArcs[state.slashArcs.length - 1].angle = angle - pl.slashFlip * 0.22;
      const subReach = Math.max(46, stageCfg.reach - 10);
      state.slashArcs.push({
        x: pl.x,
        y: pl.y,
        ownerPlayer: pl,
        followPlayer: true,
        isPlayerCrescent: true,
        angle: angle + pl.slashFlip * 0.26,
        flipY: -pl.slashFlip,
        tint: empowered ? 'cyan' : null,
        goldEdge: !empowered,
        cloakColor: pl.paletteColor || '#ff4f6d',
        scale: 2,
        reach: subReach,
        halfArc: stageCfg.halfArc * 0.92,
        arcThick: 15,
        fastSweep: false,
        radius: subReach,
        heavy: true,
        life: life * 0.94,
        maxLife: life * 0.94
      });
    }
  }

  function evaluateSweptCorridorHits(pl, x0, y0, x1, y1, halfW, dmg, kb, angle, opts = {}) {
    if (!pl || pl.downed || pl.hp <= 0) return;
    if (!(pl.hitSet instanceof Set)) pl.hitSet = new Set();

    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      if (!e || e.dead || pl.hitSet.has(e)) continue;
      if (e.isBoss && (e.z || 0) > 28) continue;

      const d = distToSegment(e.x, e.y, x0, y0, x1, y1);
      if (d <= (e.radius || 15) + halfW) {
        pl.hitSet.add(e);
        damageEnemy(e, dmg, kb, angle, {
          attacker: pl,
          slashFlip: pl.slashFlip,
          isProjectile: false,
          finisher: true,
          heavy: true,
          hitstopDur: opts.hitstopDur || 0.034,
          pierceShield: Boolean(opts.pierceShield),
          crossCut: Boolean(opts.crossCut),
          cyan: Boolean(opts.cyan),
          gold: Boolean(opts.gold),
          forceStagger: Boolean(opts.forceStagger)
        });
      }
    }
  }

  // Mid-Dash Piercing Lunge (SPACE -> J): slices straight through enemies & links into Combo Cut 2!
  function tryStartDashStrike() {
    if (player.downed || player.hp <= 0) return false;
    if (player.dashTimer <= 0 && (player.dashPostGrace || 0) <= 0) return false;
    if (player.attackState === 'dash_strike' || player.attackState === 'iaijutsu_dash') {
      return false;
    }

    const mv = getMovementVector();
    if (input.mode === 'keyboard' && mv.mag < 0.12 && player.dashTimer > 0) {
      player.lastMoveAngle = player.dashCurAngle;
      input.lastMoveAngle = player.dashCurAngle;
    }
    updateAiming();
    input.freshSlashQueued = 0;

    const dsCfg = PLAYER_BLADE.dashStrike;
    const angle = player.aimAngle;
    const wasEmpowered = Boolean(player.empowered);

    player.dashTimer = 0;
    player.dashPostGrace = 0;
    player.shieldActive = false;
    player.iaijutsuCharge = 0;
    player.iaijutsuReady = false;
    player.attackAngle = angle;
    player.attackKind = 'dash_strike';
    player.attackState = 'dash_strike';
    player.attackEmpowered = wasEmpowered;
    player.stateTimer = dsCfg.duration;
    player.slashFlip = 1;
    player.slashElapsed = 0;
    player.postSlashTimer = 0;
    player._swingHitstopApplied = false;
    player.hitSet.clear();
    player.iframes = Math.max(player.iframes, dsCfg.iframes);
    player.segPrevX = player.x;
    player.segPrevY = player.y;

    // Chain smoothly into Combo Cut 2 -> Cut 3 Finisher on follow-up J tap!
    player.comboStep = 1;
    player.comboStage = 1;
    player.comboResetTimer = PLAYER_BLADE.comboWindow;
    updatePlayerFacing();

    sfx.dashStrike();
    spawnIaijutsuTrail(player, player.x, player.y, player.x, player.y, angle, {
      kind: 'dash_strike',
      cyan: wasEmpowered,
      liveFollow: true,
      life: 0.20
    });
    spawnAfterImage(player);
    spawnPixels(
      player.x + Math.cos(angle) * 20,
      player.y - 10 + Math.sin(angle) * 20,
      6,
      wasEmpowered ? '#7df4ff' : '#fff2b8',
      240,
      angle,
      0.34
    );

    let spawnedWave = null;
    if (wasEmpowered) {
      spawnedWave = fireParryWave(angle, player);
    }

    if (net.active && state.mode === 'playing') {
      net.sendPlayerAction('dash_strike', {
        x: round1(player.x),
        y: round1(player.y),
        angle: round3(angle),
        empowered: wasEmpowered,
        cpid: spawnedWave?.clientProjId || undefined,
        px: spawnedWave ? round1(spawnedWave.x) : undefined,
        py: spawnedWave ? round1(spawnedWave.y) : undefined
      });
    }

    evaluateSweptCorridorHits(
      player,
      player.x,
      player.y,
      player.x + Math.cos(angle) * dsCfg.tipReach,
      player.y + Math.sin(angle) * dsCfg.tipReach,
      dsCfg.corridorHalfW,
      dsCfg.dmg,
      dsCfg.kb,
      angle,
      {
        hitstopDur: dsCfg.hitstop,
        pierceShield: false,
        crossCut: false,
        cyan: wasEmpowered
      }
    );
    return true;
  }

  // Agile 3-Hit Tap Combo (Cut 1 Forehand -> Cut 2 Reverse Cross -> Cut 3 Twin-Fang X-Cleave Finisher):
  // Fires on frame 0 with 100% movement agility and 0ms hitstop stutter on light cuts!
  function tryStartSlash() {
    if (player.downed || player.hp <= 0) return false;
    const canEarlyChain =
      player.attackState === 'recover' &&
      player.attackKind === 'combo' &&
      player.stateTimer <= PLAYER_BLADE.earlyChainRemain;
    if (player.attackState !== 'none' && !canEarlyChain) {
      return false;
    }
    if (player.dashTimer > 0) {
      return tryStartDashStrike();
    }
    // Out-of-Shield Counter-Slash: pressing J drops K shield immediately!
    if (player.shieldActive) {
      if (input.freshSlashQueued <= 0) return false;
      dropShieldBubble(player, true);
    }

    updateAiming();
    input.freshSlashQueued = 0;

    if ((player.comboResetTimer || 0) <= 0) {
      player.comboStep = 0;
    }
    const stageIdx = clamp(player.comboStep || 0, 0, PLAYER_BLADE.comboStages.length - 1);
    const stageCfg = PLAYER_BLADE.comboStages[stageIdx];
    const stageNum = stageCfg.stage;

    const angle = player.aimAngle;
    const wasEmpowered = Boolean(player.empowered);
    player.attackAngle = angle;
    player.attackKind = 'combo';
    player.comboStage = stageNum;
    player.hitSet.clear();
    player.slashFlip = stageCfg.flipY;
    player.slashElapsed = 0;
    player.postSlashTimer = 0;
    player._swingHitstopApplied = false;

    if (stageIdx + 1 >= PLAYER_BLADE.comboStages.length) {
      player.comboStep = 0;
      player.comboResetTimer = 0;
    } else {
      player.comboStep = stageIdx + 1;
      player.comboResetTimer = PLAYER_BLADE.comboWindow;
    }

    // Crisp forward blade-step along aim vector (11px -> 13px -> 22px lunge on Cut 3, clamped cleanly outside front enemies)
    let stepDist = stageCfg.stepPx || 11;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      if (!e || e.dead || (e.isBoss && (e.z || 0) > 28)) continue;
      const dx = e.x - player.x;
      const dy = e.y - player.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.1 && (dx * dirX + dy * dirY) / d > 0.45) {
        const minStand = (player.radius || 14) + (e.radius || 15) + 2;
        if (d < minStand + stepDist) {
          stepDist = Math.min(stepDist, Math.max(1.5, d - minStand));
        }
      }
    }
    if (stepDist > 0.5) {
      moveAndSlideEntity(player, dirX * stepDist, dirY * stepDist, ARENA);
    }
    if (stageCfg.finisher) {
      spawnAfterImage(player);
    }

    // Instant 0-frame activation!
    player.attackState = 'active';
    player.stateTimer = stageCfg.active;
    updatePlayerFacing();

    sfx.slash(stageNum, wasEmpowered ? 1.12 : 1.0, player.slashFlip < 0);
    spawnPlayerComboCrescents(player, angle, stageCfg, wasEmpowered);

    // Outer-perimeter tangential ember sparks reinforcing blade reach
    const tipAng = angle + player.slashFlip * 0.42;
    spawnPixels(
      player.x + Math.cos(tipAng) * (stageCfg.reach - 10),
      player.y - 10 + Math.sin(tipAng) * (stageCfg.reach - 10),
      stageCfg.finisher ? 6 : 2,
      wasEmpowered ? '#7df4ff' : stageCfg.finisher ? '#fff2b8' : '#ff8fa3',
      stageCfg.finisher ? 225 : 165,
      tipAng + player.slashFlip * (Math.PI * 0.42),
      0.38
    );

    let spawnedWave = null;
    if (wasEmpowered) {
      spawnedWave = fireParryWave(angle, player);
    }

    if (net.active && state.mode === 'playing') {
      net.sendPlayerAction('slash', {
        x: round1(player.x),
        y: round1(player.y),
        angle: round3(angle),
        stage: stageNum,
        flipY: player.slashFlip,
        empowered: wasEmpowered,
        cpid: spawnedWave?.clientProjId || undefined,
        px: spawnedWave ? round1(spawnedWave.x) : undefined,
        py: spawnedWave ? round1(spawnedWave.y) : undefined
      });
    }

    evaluateActiveMeleeHits(player);
    return true;
  }

  function beginIaijutsuCharge() {
    if (player.downed || player.hp <= 0 || player.shieldActive || player.dashTimer > 0) {
      return false;
    }
    updateAiming();
    player.attackState = 'iaijutsu_charge';
    player.attackKind = 'iaijutsu_charge';
    player.attackAngle = player.aimAngle;
    player.iaijutsuCharge = 0;
    player.iaijutsuReady = false;
    player.iaijutsuMaxed = false;
    player.iaijutsuPierceCue = false;
    player.postSlashTimer = 0;
    updatePlayerFacing();

    sfx.iaijutsuSheathe(PLAYER_BLADE.iaijutsu.fullChargeTime);
    if (net.active && state.mode === 'playing') {
      net.sendPlayerAction('iaijutsu_start', {
        x: round1(player.x),
        y: round1(player.y),
        angle: round3(player.attackAngle)
      });
    }
    return true;
  }

  function executeIaijutsuFlashCut() {
    if (player.downed || player.hp <= 0) return false;
    const m = computeChargedDashMetrics(player.iaijutsuCharge || 0);
    if (!m.armed) return false;

    const ratio = m.ratio;
    const dashDist = m.distance;
    const dashDur = m.duration;
    const dashDmg = m.dmg;
    const dashKb = m.kb;
    const corridorHalfW = m.corridorHalfW;
    const tipReach = m.tipReach;
    const pierceShield = m.shieldPiercing;
    const iframes = m.iframes;
    const hitstop = m.hitstop;

    if (input.mode === 'touch' && input.lastSlashReleaseAngle !== null) {
      const dragTarget = findSmartSlashTarget(input.lastSlashReleaseAngle);
      player.aimAngle = dragTarget
        ? Math.atan2(dragTarget.y - player.y, dragTarget.x - player.x)
        : input.lastSlashReleaseAngle;
      input.lastSlashReleaseAngle = null;
    } else {
      updateAiming();
    }

    const angle = player.aimAngle;
    const wasEmpowered = Boolean(player.empowered);
    const startX = player.x;
    const startY = player.y;

    player.attackAngle = angle;
    player.attackKind = 'iaijutsu';
    player.attackState = 'iaijutsu_dash';
    player.attackEmpowered = wasEmpowered;
    player.iaijutsuRatio = ratio;
    player.iaijutsuDashDist = dashDist;
    player.iaijutsuDashDur = dashDur;
    player.iaijutsuDashDmg = dashDmg;
    player.iaijutsuDashKb = dashKb;
    player.iaijutsuCorridorW = corridorHalfW;
    player.iaijutsuPierceShield = pierceShield;
    player.iaijutsuHitstop = hitstop;
    player.stateTimer = dashDur;
    player.iaijutsuCharge = 0;
    player.iaijutsuReady = false;
    player.iaijutsuMaxed = false;
    player.iaijutsuPierceCue = false;
    player.iaijutsuStartX = startX;
    player.iaijutsuStartY = startY;
    player.segPrevX = startX;
    player.segPrevY = startY;
    player.slashFlip = 1;
    player.slashElapsed = 0;
    player.postSlashTimer = 0;
    player._swingHitstopApplied = false;
    player.hitSet.clear();
    player.comboStep = 0;
    player.comboResetTimer = 0;
    player.iframes = Math.max(player.iframes, iframes);
    updatePlayerFacing();

    sfx.iaijutsuSlash(ratio);
    addShake(lerp(1.8, 3.0, ratio));
    spawnIaijutsuTrail(player, startX, startY, player.x, player.y, angle, {
      kind: 'iaijutsu',
      cyan: wasEmpowered,
      ratio,
      liveFollow: true,
      life: lerp(0.20, 0.28, ratio)
    });
    spawnAfterImage(player);
    spawnPixels(
      startX,
      startY - 10,
      Math.round(lerp(5, 10, ratio)),
      wasEmpowered ? '#7df4ff' : pierceShield ? '#fff2b8' : '#ff8fa3',
      lerp(195, 265, ratio),
      angle,
      0.42
    );

    let spawnedWave = null;
    if (wasEmpowered) {
      spawnedWave = fireParryWave(angle, player);
    }

    if (net.active && state.mode === 'playing') {
      net.sendPlayerAction('iaijutsu_slash', {
        x0: round1(startX),
        y0: round1(startY),
        x: round1(player.x),
        y: round1(player.y),
        angle: round3(angle),
        ratio: round2(ratio),
        dist: dashDist,
        dur: round3(dashDur),
        empowered: wasEmpowered,
        cpid: spawnedWave?.clientProjId || undefined,
        px: spawnedWave ? round1(spawnedWave.x) : undefined,
        py: spawnedWave ? round1(spawnedWave.y) : undefined
      });
    }

    evaluateSweptCorridorHits(
      player,
      startX,
      startY,
      startX + Math.cos(angle) * tipReach,
      startY + Math.sin(angle) * tipReach,
      corridorHalfW,
      dashDmg,
      dashKb,
      angle,
      {
        hitstopDur: hitstop,
        pierceShield,
        crossCut: ratio >= 0.35,
        cyan: wasEmpowered,
        gold: !wasEmpowered && pierceShield
      }
    );
    return true;
  }

  function evaluateActiveMeleeHits(pl = player) {
    if (!pl || pl.downed || pl.hp <= 0) return;
    const ang = pl.attackAngle ?? pl.aimAngle ?? 0;
    const stageIdx = clamp((pl.comboStage || 1) - 1, 0, PLAYER_BLADE.comboStages.length - 1);
    const stageCfg = PLAYER_BLADE.comboStages[stageIdx];
    const reach = stageCfg.reach;
    const halfArc = stageCfg.halfArc;
    const isFinisher = Boolean(stageCfg.finisher);
    if (!(pl.hitSet instanceof Set)) pl.hitSet = new Set();

    for (const e of state.enemies) {
      if (!e || e.dead || pl.hitSet.has(e)) continue;
      if (e.isBoss && (e.z || 0) > 28) continue;

      const dx = e.x - pl.x;
      const dy = e.y - pl.y;
      const dist = Math.hypot(dx, dy);
      if (dist > reach + e.radius) continue;

      const diff = Math.abs(normAngle(Math.atan2(dy, dx) - ang));
      if (dist < e.radius + (pl.radius || 14) || diff <= halfArc) {
        pl.hitSet.add(e);
        damageEnemy(e, stageCfg.dmg, stageCfg.kb, ang, {
          attacker: pl,
          slashFlip: pl.slashFlip,
          isProjectile: false,
          finisher: isFinisher,
          heavy: isFinisher,
          crossCut: isFinisher,
          gold: isFinisher,
          hitstopDur: stageCfg.hitstop || 0.034
        });
      }
    }
    // Note: Melee swings never erase enemy/boss projectiles — preserving true bullet-hell weaving & shielding!
  }

  function resolveArenaBoundsAndPillars(ent) {
    return resolveArenaBoundsAndPillarsModule(ent, ARENA).hitPillar;
  }

  function updateCoopPeerEntity(pl, dt) {
    if (!pl || pl === player) return;
    pl.animTime = (pl.animTime || 0) + dt;
    pl.hpTrail = lerp(pl.hpTrail ?? pl.hp, Math.max(0, pl.hp), Math.min(1, dt * 5));

    if (pl.downed || pl.hp <= 0) {
      pl.moveVelX = 0;
      pl.moveVelY = 0;
      pl.vx = (pl.vx || 0) * Math.exp(-12 * dt);
      pl.vy = (pl.vy || 0) * Math.exp(-12 * dt);
      return;
    }

    pl.dashStamina = Math.min(pl.maxDash || 3, (pl.dashStamina ?? 3) + dt * 0.62);
    if (pl.iframes > 0) pl.iframes = Math.max(0, pl.iframes - dt);
    if (pl.hurtFlash > 0) pl.hurtFlash = Math.max(0, pl.hurtFlash - dt);
    if (pl.shieldHitFlash > 0) pl.shieldHitFlash = Math.max(0, pl.shieldHitFlash - dt);
    if (pl.shieldRepressCooldown > 0) {
      pl.shieldRepressCooldown = Math.max(0, pl.shieldRepressCooldown - dt);
    }
    if (pl.parryDeflectGrace > 0) {
      pl.parryDeflectGrace = Math.max(0, pl.parryDeflectGrace - dt);
    }
    tickParryTimers(pl, dt);

    if (pl.shieldLockoutTimer > 0) {
      pl.shieldLockoutTimer = Math.max(0, pl.shieldLockoutTimer - dt);
      if (pl.shieldLockoutTimer <= 0) {
        pl.shieldEndurance = 40;
        spawnPixels(pl.x, pl.y - 8, 8, '#7df4ff', 145);
      }
    }

    if (pl.shieldActive) {
      pl.shieldHoldElapsed = (pl.shieldHoldElapsed || 0) + dt;
      if (pl.shieldPowerWindow > 0) {
        pl.shieldPowerWindow = Math.max(0, pl.shieldPowerWindow - dt);
        if (pl.shieldPowerWindow <= 0) closeParryAttempt(pl, true);
      } else {
        pl._stamPreDrain = pl.shieldEndurance;
        pl._stamPreDrainAt = state.time;
        pl.shieldEndurance = Math.max(0, pl.shieldEndurance - 14 * dt);
        if (pl.shieldEndurance <= 0) {
          breakPlayerShield(pl);
        }
      }
    } else if ((pl.shieldLockoutTimer || 0) <= 0) {
      if ((pl.shieldRegenDelay || 0) > 0) {
        pl.shieldRegenDelay = Math.max(0, pl.shieldRegenDelay - dt);
      } else if (pl.shieldEndurance < (pl.maxShieldEndurance || 100)) {
        pl.shieldEndurance = Math.min(
          pl.maxShieldEndurance || 100,
          pl.shieldEndurance + 24 * dt
        );
      }
    }

    if (pl.dashTimer > 0) {
      pl.dashTimer = Math.max(0, pl.dashTimer - dt);
      const dashProg = clamp(1 - pl.dashTimer / (pl.dashDuration || 0.18), 0, 1);
      const dashSpeed = lerp(1065, 545, dashProg);
      moveAndSlideEntity(
        pl,
        (pl.dashDirX || 1) * dashSpeed * dt,
        (pl.dashDirY || 0) * dashSpeed * dt,
        ARENA
      );
    } else if (pl.attackState === 'iaijutsu_dash') {
      const iaiCfg = PLAYER_BLADE.iaijutsu;
      const prevX = pl.x;
      const prevY = pl.y;
      const dist = pl.iaijutsuDashDist || iaiCfg.maxDistance;
      const dur = Math.max(0.04, pl.iaijutsuDashDur || iaiCfg.maxDuration);
      const spd = dist / dur;
      const dirX = Math.cos(pl.attackAngle || 0);
      const dirY = Math.sin(pl.attackAngle || 0);
      moveAndSlideEntity(pl, dirX * spd * dt, dirY * spd * dt, ARENA);
      evaluateSweptCorridorHits(
        pl,
        prevX,
        prevY,
        pl.x + dirX * iaiCfg.tipReach,
        pl.y + dirY * iaiCfg.tipReach,
        pl.iaijutsuCorridorW || iaiCfg.minCorridorHalfW,
        pl.iaijutsuDashDmg || iaiCfg.minDmg,
        pl.iaijutsuDashKb || iaiCfg.minKb,
        pl.attackAngle || 0,
        {
          hitstopDur: pl.iaijutsuHitstop || iaiCfg.minHitstop,
          pierceShield: Boolean(pl.iaijutsuPierceShield),
          crossCut: (pl.iaijutsuRatio || 0) >= 0.35,
          gold: Boolean(pl.iaijutsuPierceShield)
        }
      );
      pl.slashElapsed = (pl.slashElapsed || 0) + dt;
      pl.stateTimer = (pl.stateTimer || 0) - dt;
      if (pl.stateTimer <= 0) {
        pl.attackState = 'recover';
        pl.stateTimer = iaiCfg.recover;
      }
    } else if (pl.attackState === 'dash_strike') {
      const dsCfg = PLAYER_BLADE.dashStrike;
      const prevX = pl.x;
      const prevY = pl.y;
      const dsProg = clamp(1 - (pl.stateTimer || 0) / dsCfg.duration, 0, 1);
      const spd = lerp(dsCfg.speedStart, dsCfg.speedEnd, dsProg);
      const dirX = Math.cos(pl.attackAngle || 0);
      const dirY = Math.sin(pl.attackAngle || 0);
      moveAndSlideEntity(pl, dirX * spd * dt, dirY * spd * dt, ARENA);
      evaluateSweptCorridorHits(
        pl,
        prevX,
        prevY,
        pl.x + dirX * dsCfg.tipReach,
        pl.y + dirY * dsCfg.tipReach,
        dsCfg.corridorHalfW,
        dsCfg.dmg,
        dsCfg.kb,
        pl.attackAngle || 0,
        { hitstopDur: dsCfg.hitstop }
      );
      pl.slashElapsed = (pl.slashElapsed || 0) + dt;
      pl.stateTimer = (pl.stateTimer || 0) - dt;
      if (pl.stateTimer <= 0) {
        pl.attackState = 'recover';
        pl.stateTimer = dsCfg.recover;
      }
    } else {
      const stepX = ((pl.moveVelX || 0) + (pl.vx || 0)) * dt;
      const stepY = ((pl.moveVelY || 0) + (pl.vy || 0)) * dt;
      if (Math.abs(stepX) > 1e-6 || Math.abs(stepY) > 1e-6) {
        moveAndSlideEntity(pl, stepX, stepY, ARENA);
      } else {
        resolveArenaBoundsAndPillarsModule(pl, ARENA);
      }
      const pdamp = Math.exp(-12 * dt);
      pl.vx = (pl.vx || 0) * pdamp;
      pl.vy = (pl.vy || 0) * pdamp;
    }

    if (pl.attackState === 'iaijutsu_charge') {
      pl.iaijutsuCharge = (pl.iaijutsuCharge || 0) + dt;
      if (!pl.iaijutsuReady && pl.iaijutsuCharge >= PLAYER_BLADE.iaijutsu.minChargeTime) {
        pl.iaijutsuReady = true;
      }
      if (!pl.iaijutsuMaxed && pl.iaijutsuCharge >= PLAYER_BLADE.iaijutsu.fullChargeTime) {
        pl.iaijutsuMaxed = true;
      }
    } else if (pl.attackState === 'active') {
      const stageIdx = clamp((pl.comboStage || 1) - 1, 0, PLAYER_BLADE.comboStages.length - 1);
      const stageCfg = PLAYER_BLADE.comboStages[stageIdx];
      pl.slashElapsed = (pl.slashElapsed || 0) + dt;
      pl.stateTimer = (pl.stateTimer || 0) - dt;
      evaluateActiveMeleeHits(pl);
      if (pl.stateTimer <= 0) {
        pl.attackState = 'recover';
        pl.stateTimer = stageCfg.recover;
      }
    } else if (pl.attackState === 'recover') {
      pl.slashElapsed = (pl.slashElapsed || 0) + dt;
      pl.stateTimer = (pl.stateTimer || 0) - dt;
      if (pl.stateTimer <= 0) {
        pl.attackState = 'none';
        pl.attackKind = 'none';
        pl.postSlashTimer = PLAYER_BLADE.followHold || 0.10;
      }
    } else if ((pl.postSlashTimer || 0) > 0) {
      pl.slashElapsed = (pl.slashElapsed || 0) + dt;
      pl.postSlashTimer = Math.max(0, pl.postSlashTimer - dt);
    }
  }

  // --------------------------------------------------------------------------
  // 11. MAIN SIMULATION STEP (CO-OP PLAYERS[] + ENEMIES.JS MODULE)
  // --------------------------------------------------------------------------
  function updateSimulation(dt) {
    state.time += dt;
    if (state.youTagTimer > 0) state.youTagTimer = Math.max(0, state.youTagTimer - dt);
    state.viewScale = computeViewScale();

    if (state.mode !== 'playing') {
      if (state.mode === 'title' && player) {
        player.animTime = (player.animTime || 0) + dt;
      }
      return;
    }

    if (!Array.isArray(state.players) || state.players.length === 0) {
      state.players = [player];
    }

    if (state.chromaJolt.timer > 0) {
      state.chromaJolt.timer = Math.max(0, state.chromaJolt.timer - dt);
    }

    if (state.hitstop > 0) {
      // Allow 0-frame defensive SPACE Dash or K Parry/Shield cancels to break melee finisher hitstop immediately!
      const defensiveCancel =
        state.hitstop <= 0.055 &&
        !player.downed &&
        player.hp > 0 &&
        ((input.dashQueued > 0 && player.dashStamina >= 1 && player.dashTimer <= 0) ||
          (input.shieldPressQueued > 0 &&
            player.shieldLockoutTimer <= 0 &&
            player.shieldEndurance > 1 &&
            player.shieldRepressCooldown <= 0));
      if (defensiveCancel) {
        state.hitstop = 0;
      } else {
        state.hitstop = Math.max(0, state.hitstop - dt);
        tickHudIntro(dt);
        updateKeycapOverlay(dt);
        updateHud();
        if (net.active) {
          net.tickSync(dt, player, state);
        }
        return;
      }
    }

    if (state.deathPendingTimer > 0) {
      state.deathPendingTimer -= dt;
      const slowDt = dt * 0.25;
      for (let i = 0; i < state.particles.length; i++) {
        const pt = state.particles[i];
        if (!pt) continue;
        pt.life -= dt;
        pt.x += (pt.vx || 0) * dt;
        pt.y += (pt.vy || 0) * dt;
      }
      state.particles = state.particles.filter((pt) => pt && pt.life > 0);
      if (state.shake > 0) {
        state.shakeX = Math.round(rand(-state.shake, state.shake));
        state.shakeY = Math.round(rand(-state.shake, state.shake));
        state.shake = Math.max(0, state.shake - dt * 28);
      }
      state.time += slowDt;
      if (state.deathPendingTimer <= 0) {
        state.deathPendingTimer = 0;
        endRun(true);
      }
      return;
    }

    if (state.waveBannerTimer > 0) {
      state.waveBannerTimer -= dt;
      if (state.waveBannerTimer <= 0) {
        ui.waveBanner.classList.add('hidden');
        ui.waveBanner.style.opacity = '1';
      } else if (state.waveBannerTimer < 0.35) {
        ui.waveBanner.style.opacity = String(clamp(state.waveBannerTimer / 0.35, 0, 1));
      }
    }

    state.runElapsedMs += dt * 1000;

    const wantSlashHeld = Boolean(
      input.keys.KeyJ || input.slashTouchId !== null || input.slashHeld
    );
    if (wantSlashHeld && !player.downed && player.hp > 0) {
      input.slashHoldTime = (input.slashHoldTime || 0) + dt;
    } else {
      if (player.attackState === 'iaijutsu_charge') {
        input.slashReleaseQueued = true;
      }
      input.slashHoldTime = 0;
      input.iaijutsuArmed = false;
    }

    if (input.slashQueued > 0) input.slashQueued = Math.max(0, input.slashQueued - dt);
    if (input.freshSlashQueued > 0) input.freshSlashQueued = Math.max(0, input.freshSlashQueued - dt);
    if (input.shieldPressQueued > 0) input.shieldPressQueued = Math.max(0, input.shieldPressQueued - dt);
    if (input.dashQueued > 0) input.dashQueued = Math.max(0, input.dashQueued - dt);

    if (!player.downed && player.hp > 0) {
      updateAiming();

      player.animTime += dt;
      player.hpTrail = lerp(player.hpTrail, player.hp, Math.min(1, dt * 5));
      player.dashStamina = Math.min(player.maxDash, player.dashStamina + dt * 0.62);

      if (player.dashTimer <= 0 && (player.dashPostGrace || 0) > 0) {
        player.dashPostGrace = Math.max(0, player.dashPostGrace - dt);
      }
      if (
        player.attackState === 'none' &&
        (player.comboResetTimer || 0) > 0
      ) {
        player.comboResetTimer = Math.max(0, player.comboResetTimer - dt);
        if (player.comboResetTimer <= 0) {
          player.comboStep = 0;
        }
      }

      if (player.iframes > 0) player.iframes = Math.max(0, player.iframes - dt);
      if (player.hurtFlash > 0) player.hurtFlash = Math.max(0, player.hurtFlash - dt);
      if (player.shieldHitFlash > 0) player.shieldHitFlash = Math.max(0, player.shieldHitFlash - dt);
      if (player.shieldRepressCooldown > 0) {
        player.shieldRepressCooldown = Math.max(0, player.shieldRepressCooldown - dt);
      }
      if (player.parryDeflectGrace > 0) {
        player.parryDeflectGrace = Math.max(0, player.parryDeflectGrace - dt);
      }
      tickParryTimers(player, dt);

      // Smash Bros. Shield Endurance Lockout, Hold Drain & Passive Regeneration
      if (player.shieldLockoutTimer > 0) {
        player.shieldLockoutTimer = Math.max(0, player.shieldLockoutTimer - dt);
        if (player.shieldLockoutTimer <= 0) {
          player.shieldEndurance = 40;
          spawnPixels(player.x, player.y - 8, 8, '#7df4ff', 145);
        }
      }

      // 0-Frame Action Priorities: Space Dash -> K Shield/Parry -> J Combo / Dash-Strike / Iaijutsu Flash-Cut
      if (input.dashQueued > 0 && tryStartDash()) input.dashQueued = 0;

      const wantShieldHeld = Boolean(input.keys.KeyK || input.shieldHeld || input.parryTouchId !== null);
      if (input.shieldPressQueued > 0 && tryActivateShield(true)) {
        input.shieldPressQueued = 0;
      } else if (
        wantShieldHeld &&
        !player.shieldActive &&
        player.shieldLockoutTimer <= 0 &&
        player.shieldRepressCooldown <= 0 &&
        player.attackState === 'none' &&
        player.dashTimer <= 0
      ) {
        tryActivateShield(false);
      }

      // Evaluate Variable-Range Charged Dash-Slash release (or 0-penalty early tap release)
      if (
        player.attackState === 'iaijutsu_charge' &&
        (input.slashReleaseQueued || !wantSlashHeld)
      ) {
        input.slashReleaseQueued = false;
        if (player.iaijutsuReady) {
          executeIaijutsuFlashCut();
        } else {
          sfx.stopIaijutsuCharge();
          player.attackState = 'none';
          player.attackKind = 'none';
          player.iaijutsuCharge = 0;
          player.iaijutsuReady = false;
          player.iaijutsuMaxed = false;
          player.iaijutsuPierceCue = false;
          if (net.active && state.mode === 'playing') {
            net.sendPlayerAction('iaijutsu_cancel', {});
          }
        }
      }

      // Evaluate Mid-Dash Piercing Dash-Strike or 0-Frame 3-Hit Tap Combo Slash
      if (input.slashQueued > 0) {
        if ((player.dashTimer > 0 || (player.dashPostGrace || 0) > 0) && tryStartDashStrike()) {
          input.slashQueued = 0;
        } else if (tryStartSlash()) {
          input.slashQueued = 0;
        }
      }

      // Seamless transition into Iaijutsu Hip-Scabbard Sheathe when holding J past initial quick cut (~105ms)
      if (
        wantSlashHeld &&
        input.iaijutsuArmed &&
        !player.shieldActive &&
        player.dashTimer <= 0 &&
        input.slashHoldTime >= PLAYER_BLADE.sheatheEnterHold &&
        (player.attackState === 'none' ||
          (player.attackState === 'recover' && player.stateTimer <= 0.028))
      ) {
        input.iaijutsuArmed = false;
        input.slashReleaseQueued = false;
        beginIaijutsuCharge();
      }

      if (player.shieldActive) {
        player.shieldHoldElapsed += dt;
        if (player.shieldPowerWindow > 0) {
          player.shieldPowerWindow = Math.max(0, player.shieldPowerWindow - dt);
          if (player.shieldPowerWindow <= 0) closeParryAttempt(player, true);
          if (net.active && !net.isHost) {
            checkPeerMeleeParry(player);
          }
        } else {
          player._stamPreDrain = player.shieldEndurance;
          player._stamPreDrainAt = state.time;
          player.shieldEndurance = Math.max(0, player.shieldEndurance - 14 * dt);
          if (player.shieldEndurance <= 0) {
            breakPlayerShield(player);
            if (net.active && net.isHost) {
              net.sendCombatEvent('player_shield_hit', {
                targetSlot: player.slot,
                endurance: 0,
                broken: true,
                lockout: GUARD_BREAK_STUN,
                heavy: false,
                x: round1(player.x),
                y: round1(player.y)
              });
            }
          }
        }
        if (player.shieldActive && !wantShieldHeld && player.shieldHoldElapsed >= 0.12) {
          dropShieldBubble(player, true);
        }
      } else {
        if (player.parryDeflectGrace > 0) {
          if (net.active && !net.isHost) {
            checkPeerMeleeParry(player);
          }
        }
        if (player.shieldLockoutTimer <= 0) {
          if (player.shieldRegenDelay > 0) {
            player.shieldRegenDelay = Math.max(0, player.shieldRegenDelay - dt);
          } else if (player.shieldEndurance < player.maxShieldEndurance) {
            player.shieldEndurance = Math.min(
              player.maxShieldEndurance,
              player.shieldEndurance + 24 * dt
            );
          }
        }
      }

      // Snappy Burst-Decel Space Dash (~145px in 0.18s) with ±15° WASD Pillar Cornering & Tangential Sliding
      if (player.dashTimer > 0) {
        player.dashTimer = Math.max(0, player.dashTimer - dt);
        if (player.dashTimer <= 0) {
          player.dashPostGrace = 0.055;
        }
        const dashProg = clamp(1 - player.dashTimer / (player.dashDuration || 0.18), 0, 1);
        const mv = getMovementVector();
        if (mv.mag > 0.12) {
          const desiredAng = Math.atan2(mv.my, mv.mx);
          const clampedDelta = clamp(normAngle(desiredAng - player.dashBaseAngle), -0.262, 0.262);
          const steerTarget = player.dashBaseAngle + clampedDelta;
          player.dashCurAngle += normAngle(steerTarget - player.dashCurAngle) * Math.min(1, dt * 15);
        }
        player.dashDirX = Math.cos(player.dashCurAngle);
        player.dashDirY = Math.sin(player.dashCurAngle);

        const dashSpeed = lerp(1065, 545, dashProg);
        moveAndSlideEntity(
          player,
          player.dashDirX * dashSpeed * dt,
          player.dashDirY * dashSpeed * dt,
          ARENA
        );
        player.afterImageTick -= dt;
        if (player.afterImageTick <= 0) {
          player.afterImageTick = 0.045;
          spawnAfterImage(player);
        }
      } else if (player.attackState === 'iaijutsu_dash') {
        // Variable-Range Charged Dash-Slash (105px -> 310px): slices straight through enemies!
        const iaiCfg = PLAYER_BLADE.iaijutsu;
        const prevX = player.x;
        const prevY = player.y;
        const ratio = player.iaijutsuRatio || 0;
        const dashDist = player.iaijutsuDashDist || iaiCfg.minDistance;
        const dashDur = Math.max(0.04, player.iaijutsuDashDur || iaiCfg.minDuration);
        const iaiSpeed = dashDist / dashDur;
        const dirX = Math.cos(player.attackAngle);
        const dirY = Math.sin(player.attackAngle);
        player.moveVelX = dirX * iaiSpeed;
        player.moveVelY = dirY * iaiSpeed;

        moveAndSlideEntity(player, dirX * iaiSpeed * dt, dirY * iaiSpeed * dt, ARENA);
        player.segPrevX = player.x;
        player.segPrevY = player.y;

        evaluateSweptCorridorHits(
          player,
          prevX,
          prevY,
          player.x + dirX * iaiCfg.tipReach,
          player.y + dirY * iaiCfg.tipReach,
          player.iaijutsuCorridorW || iaiCfg.minCorridorHalfW,
          player.iaijutsuDashDmg || iaiCfg.minDmg,
          player.iaijutsuDashKb || iaiCfg.minKb,
          player.attackAngle,
          {
            hitstopDur: player.iaijutsuHitstop || iaiCfg.minHitstop,
            pierceShield: Boolean(player.iaijutsuPierceShield),
            crossCut: ratio >= 0.35,
            cyan: Boolean(player.attackEmpowered),
            gold: !player.attackEmpowered && Boolean(player.iaijutsuPierceShield)
          }
        );

        player.afterImageTick -= dt;
        if (player.afterImageTick <= 0) {
          player.afterImageTick = 0.026;
          spawnAfterImage(player);
        }
        player.slashElapsed = (player.slashElapsed || 0) + dt;
        player.stateTimer -= dt;
        if (player.stateTimer <= 0) {
          player.moveVelX = 0;
          player.moveVelY = 0;
          player.attackState = 'recover';
          player.stateTimer = iaiCfg.recover;
          // Arrival follow-through crescent whip at landing point
          const arrReach = Math.round(lerp(60, 74, ratio));
          state.slashArcs.push({
            x: player.x,
            y: player.y,
            ownerPlayer: player,
            followPlayer: true,
            isPlayerCrescent: true,
            angle: player.attackAngle,
            flipY: 1,
            tint: player.attackEmpowered ? 'cyan' : null,
            goldEdge: !player.attackEmpowered && Boolean(player.iaijutsuPierceShield),
            cloakColor: player.paletteColor || '#ff4f6d',
            scale: 2,
            reach: arrReach,
            halfArc: 1.18,
            arcThick: Math.round(lerp(15, 23, ratio)),
            fastSweep: true,
            radius: arrReach,
            heavy: ratio >= 0.5,
            life: 0.13,
            maxLife: 0.13
          });
        }
      } else if (player.attackState === 'dash_strike') {
        // Mid-Dash Piercing Dash-Strike Lunge (SPACE -> J)
        const dsCfg = PLAYER_BLADE.dashStrike;
        const prevX = player.x;
        const prevY = player.y;
        const dsProg = clamp(1 - player.stateTimer / dsCfg.duration, 0, 1);
        const dsSpeed = lerp(dsCfg.speedStart, dsCfg.speedEnd, dsProg);
        const dirX = Math.cos(player.attackAngle);
        const dirY = Math.sin(player.attackAngle);
        player.moveVelX = dirX * dsSpeed;
        player.moveVelY = dirY * dsSpeed;

        moveAndSlideEntity(player, dirX * dsSpeed * dt, dirY * dsSpeed * dt, ARENA);
        player.segPrevX = player.x;
        player.segPrevY = player.y;

        evaluateSweptCorridorHits(
          player,
          prevX,
          prevY,
          player.x + dirX * dsCfg.tipReach,
          player.y + dirY * dsCfg.tipReach,
          dsCfg.corridorHalfW,
          dsCfg.dmg,
          dsCfg.kb,
          player.attackAngle,
          {
            hitstopDur: dsCfg.hitstop,
            pierceShield: false,
            crossCut: false,
            cyan: Boolean(player.attackEmpowered)
          }
        );

        player.afterImageTick -= dt;
        if (player.afterImageTick <= 0) {
          player.afterImageTick = 0.035;
          spawnAfterImage(player);
        }
        player.slashElapsed = (player.slashElapsed || 0) + dt;
        player.stateTimer -= dt;
        if (player.stateTimer <= 0) {
          player.moveVelX = dirX * PLAYER_BLADE.sprintSpeed * 0.5;
          player.moveVelY = dirY * PLAYER_BLADE.sprintSpeed * 0.5;
          player.attackState = 'recover';
          player.stateTimer = dsCfg.recover;
        }
      } else if (player.shieldActive) {
        // Planted Smash Shield Bubble stance (slides smoothly along walls/pillars on block knockback)
        player.moveVelX = 0;
        player.moveVelY = 0;
        moveAndSlideEntity(player, player.vx * dt, player.vy * dt, ARENA);
        const pdamp = Math.exp(-12 * dt);
        player.vx *= pdamp;
        player.vy *= pdamp;
      } else {
        // Agile Fighter Footwork: 338 px/s sprint, 24ms micro-accel, 100% speed while combo-slashing!
        const { mx, my, mag } = getMovementVector();
        const moveMult =
          player.attackState === 'iaijutsu_charge'
            ? PLAYER_BLADE.sheatheMoveMult
            : PLAYER_BLADE.attackMoveMult;
        const topSpeed = PLAYER_BLADE.sprintSpeed * moveMult * getPlayerSlowMult(player);

        if (mag < 0.02) {
          player.moveVelX = 0;
          player.moveVelY = 0;
        } else {
          const tx = mx * topSpeed;
          const ty = my * topSpeed;
          const ramp = (topSpeed / 0.024) * dt;

          if (Math.abs(mx) < 0.01) {
            player.moveVelX = 0;
          } else {
            if (player.moveVelX * mx < 0) player.moveVelX = 0;
            const dxv = tx - player.moveVelX;
            player.moveVelX = Math.abs(dxv) <= ramp ? tx : player.moveVelX + Math.sign(dxv) * ramp;
          }

          if (Math.abs(my) < 0.01) {
            player.moveVelY = 0;
          } else {
            if (player.moveVelY * my < 0) player.moveVelY = 0;
            const dyv = ty - player.moveVelY;
            player.moveVelY = Math.abs(dyv) <= ramp ? ty : player.moveVelY + Math.sign(dyv) * ramp;
          }
        }

        moveAndSlideEntity(
          player,
          (player.moveVelX + player.vx) * dt,
          (player.moveVelY + player.vy) * dt,
          ARENA
        );

        const pdamp = Math.exp(-12 * dt);
        player.vx *= pdamp;
        player.vy *= pdamp;
      }

      if (player.attackState === 'iaijutsu_charge') {
        player.attackAngle = player.aimAngle;
        player.iaijutsuCharge = (player.iaijutsuCharge || 0) + dt;
        const m = computeChargedDashMetrics(player.iaijutsuCharge);
        if (!player.iaijutsuReady && m.armed) {
          player.iaijutsuReady = true;
        }
        if (!player.iaijutsuPierceCue && m.shieldPiercing) {
          player.iaijutsuPierceCue = true;
          sfx.iaijutsuMidTick();
          const hipX = player.x + (player.facing || 1) * 5;
          const hipY = player.y - 11;
          spawnPixels(hipX, hipY, 4, player.empowered ? '#7df4ff' : '#ff8fa3', 145);
        }
        if (!player.iaijutsuMaxed && m.maxed) {
          player.iaijutsuMaxed = true;
          sfx.iaijutsuReady();
          const hipX = player.x + (player.facing || 1) * 6;
          const hipY = player.y - 11;
          spawnPixels(hipX, hipY, 7, player.empowered ? '#7df4ff' : '#fff2b8', 195);
          spawnPixels(hipX, hipY, 4, '#ffffff', 145);
        }
      } else if (player.attackState === 'active') {
        const stageIdx = clamp((player.comboStage || 1) - 1, 0, PLAYER_BLADE.comboStages.length - 1);
        const stageCfg = PLAYER_BLADE.comboStages[stageIdx];
        player.slashElapsed = (player.slashElapsed || 0) + dt;
        player.stateTimer -= dt;
        evaluateActiveMeleeHits(player);
        if (player.stateTimer <= 0) {
          player.attackState = 'recover';
          player.stateTimer = stageCfg.recover;
        }
      } else if (player.attackState === 'recover') {
        player.slashElapsed = (player.slashElapsed || 0) + dt;
        player.stateTimer -= dt;
        if (player.stateTimer <= 0) {
          player.attackState = 'none';
          player.attackKind = 'none';
          player.postSlashTimer = PLAYER_BLADE.followHold || 0.10;
        }
      } else if ((player.postSlashTimer || 0) > 0) {
        player.slashElapsed = (player.slashElapsed || 0) + dt;
        player.postSlashTimer = Math.max(0, player.postSlashTimer - dt);
      }

      updatePlayerFacing();
    } else {
      // Local player is DOWNED: disable movement & actions while waiting for teammate revive
      input.slashQueued = 0;
      input.freshSlashQueued = 0;
      input.slashHoldTime = 0;
      input.iaijutsuArmed = false;
      input.slashReleaseQueued = false;
      input.shieldPressQueued = 0;
      input.dashQueued = 0;
      player.moveVelX = 0;
      player.moveVelY = 0;
      sfx.stopIaijutsuCharge();
      player.shieldActive = false;
      player.attackState = 'none';
      player.attackKind = 'none';
      player.iaijutsuCharge = 0;
      player.iaijutsuReady = false;
      player.iaijutsuMaxed = false;
      player.iaijutsuPierceCue = false;
      player.dashTimer = 0;
      player.dashPostGrace = 0;
      if (player.hurtFlash > 0) player.hurtFlash = Math.max(0, player.hurtFlash - dt);
      if (Math.abs(player.vx) > 0.1 || Math.abs(player.vy) > 0.1) {
        moveAndSlideEntity(player, player.vx * dt, player.vy * dt, ARENA);
        const pdamp = Math.exp(-12 * dt);
        player.vx *= pdamp;
        player.vy *= pdamp;
      } else {
        player.vx = 0;
        player.vy = 0;
      }
      player.hpTrail = lerp(player.hpTrail, 0, Math.min(1, dt * 5));
    }

    if (net.active && !net.isHost) {
      stepLocalPlayerReconciliation(player, dt, ARENA, resolveArenaBoundsAndPillarsModule);
    }

    // Tick remote co-op peers (60fps buffered interpolation when net.active; local entity simulation otherwise)
    for (let pi = 0; pi < state.players.length; pi++) {
      const peer = state.players[pi];
      if (!peer || peer === player) continue;
      if (net.active) {
        interpolateRemotePeer(peer, dt);
        if (peer.attackState !== 'none') {
          peer.slashElapsed = (peer.slashElapsed || 0) + dt;
        } else if ((peer.postSlashTimer || 0) > 0) {
          peer.slashElapsed = (peer.slashElapsed || 0) + dt;
          peer.postSlashTimer = Math.max(0, peer.postSlashTimer - dt);
        }
        if (peer.dashTimer > 0) {
          peer.afterImageTick = (peer.afterImageTick || 0) - dt;
          if (peer.afterImageTick <= 0) {
            peer.afterImageTick = 0.045;
            spawnAfterImage(peer);
          }
        }
        if (net.isHost) {
          resolveArenaBoundsAndPillarsModule(peer, ARENA);
          if (peer.parryDeflectGrace > 0) {
            peer.parryDeflectGrace = Math.max(0, peer.parryDeflectGrace - dt);
          }
          tickParryTimers(peer, dt);
          if (!peer.shieldActive) peer.shieldPowerWindow = 0;
          if (peer.shieldActive && peer.shieldPowerWindow > 0) {
            peer.shieldPowerWindow = Math.max(0, peer.shieldPowerWindow - dt);
            if (peer.shieldPowerWindow <= 0) closeParryAttempt(peer, true);
          }
          if (!peer.downed && peer.hp > 0 && ((peer.shieldActive && peer.shieldPowerWindow > 0) || peer.parryDeflectGrace > 0)) {
            checkProjectileParry(peer);
          }
        }
      } else {
        updateCoopPeerEntity(peer, dt);
      }
    }

    const ectx = getEngineEnemyCtx();

    if (!net.active || net.isHost) {
      // Authoritative Co-op Revival Ring Tick (2.0s solo / 1.3s duo+ / 0.25/s decay -> 40% HP + 1.2s mercy i-frames)
      updateDownedPlayersAndRevives(ectx, dt, (revivedPl, hp) => {
        sfx.pickup(true);
        if (net.active && net.isHost) {
          net.sendCombatEvent('player_revived', {
            targetSlot: revivedPl.slot,
            hp,
            maxHp: revivedPl.maxHp,
            x: Math.round(revivedPl.x),
            y: Math.round(revivedPl.y),
            waveClear: false
          });
        }
      });

      const livingPlayers = getLivingPlayers(ectx);

      // Authoritative Slow & Poison/DOT status tick across all living players
      for (let i = 0; i < livingPlayers.length; i++) {
        tickPlayerStatusEffects(livingPlayers[i], dt, applyAuthoritativePoisonDotTick, true);
      }

      // Update floor health potions (physical hop/bounce settle, zero despawn, zero magnet, injured walk-over only)
      let pkWrite = 0;
      const potPad = (ARENA.wallPad || 56) + 22;
      for (let i = 0; i < state.pickups.length; i++) {
        const p = state.pickups[i];
        if (!p || p.collected) continue;
        if (p.grace > 0) p.grace = Math.max(0, p.grace - dt);
        if ((p.z || 0) > 0 || (p.vz || 0) !== 0 || Math.abs(p.vx || 0) > 1 || Math.abs(p.vy || 0) > 1) {
          p.x = clamp(p.x + (p.vx || 0) * dt, potPad, ARENA.w - potPad);
          p.y = clamp(p.y + (p.vy || 0) * dt, potPad, ARENA.h - potPad);
          p.vz = (p.vz || 0) - 540 * dt;
          p.z = (p.z || 0) + p.vz * dt;
          if (p.z <= 0) {
            p.z = 0;
            if (Math.abs(p.vz) > 45 && (p.bounces || 0) < 2) {
              p.vz = -p.vz * 0.36;
              p.vx = (p.vx || 0) * 0.55;
              p.vy = (p.vy || 0) * 0.55;
              p.bounces = (p.bounces || 0) + 1;
            } else {
              p.vz = 0;
              p.vx = 0;
              p.vy = 0;
            }
          }
        }
        if (p.grace <= 0 && !p.collected) {
          for (const pl of livingPlayers) {
            if (
              canPlayerCollectPickup(p, pl) &&
              Math.hypot(pl.x - p.x, pl.y - p.y) <= (pl.radius || 14) + 18
            ) {
              collectPickup(p, pl);
              break;
            }
          }
        }
        if (!p.collected) {
          state.pickups[pkWrite++] = p;
        }
      }
      state.pickups.length = pkWrite;

      // Tick active 0.40s ground spawn rifts before evaluating reactive sub-waves
      if (state.spawnRifts.length > 0) {
        let riftWrite = 0;
        for (let i = 0; i < state.spawnRifts.length; i++) {
          const rift = state.spawnRifts[i];
          rift.timer -= dt;
          if (rift.timer <= 0) {
            const sp = rift.spawnSpec;
            sfx.spawnRift(Boolean(sp.elite));
            spawnEnemy(
              sp.type,
              { x: rift.x, y: rift.y },
              {
                elite: Boolean(sp.elite),
                hpMult: sp.hpMult,
                partySize: sp.partySize,
                ignoreWaveScale: sp.ignoreWaveScale !== false,
                partyHpApplied: sp.partyHpApplied !== false,
                isBossMinion: Boolean(sp.isBossMinion),
                summonerBossId: sp.summonerBossId || null,
                isSummonedMinion: Boolean(sp.isSummonedMinion),
                summonerId: sp.summonerId || null
              }
            );
            spawnPixels(
              rift.x,
              rift.y,
              sp.isBoss ? 12 : 6,
              sp.isBoss || sp.elite ? '#f4cc7a' : '#e02443',
              135
            );
          } else {
            state.spawnRifts[riftWrite++] = rift;
          }
        }
        state.spawnRifts.length = riftWrite;
      }

      // Reactive sub-wave director (Group 0 immediate; reinforcement groups via 0.40s ground rifts)
      state.waveClock += dt;
      let unspawnedGroups = 0;
      for (let gIdx = 0; gIdx < state.pendingGroups.length; gIdx++) {
        const g = state.pendingGroups[gIdx];
        if (!g || g.spawned) continue;

        const groupIndex = g.groupIndex ?? gIdx;
        let activeHostilesOnField = 0;
        for (let i = 0; i < state.enemies.length; i++) {
          const e = state.enemies[i];
          if (e && !e.dead) activeHostilesOnField++;
        }
        for (let i = 0; i < state.spawnRifts.length; i++) {
          const r = state.spawnRifts[i];
          activeHostilesOnField += r && r.spawnSpec?.type === 'midboss_sentinels' ? 2 : 1;
        }

        const shouldTrigger =
          groupIndex === 0
            ? state.waveClock >= g.delay || activeHostilesOnField === 0
            : state.waveClock >= g.delay ||
              (state.waveClock >= 0.7 && activeHostilesOnField <= (g.whenAliveAtMost ?? 2)) ||
              activeHostilesOnField === 0;

        if (shouldTrigger) {
          g.spawned = true;
          const units = expandGroupUnitSpecs(g);
          const groupUnitTotal = Math.max(1, units.length);
          for (let slotIdx = 0; slotIdx < units.length; slotIdx++) {
            const sp = units[slotIdx];
            const pos = pickGateSpawnPosition(
              sp.gate || g.gate,
              slotIdx,
              groupUnitTotal,
              ARENA,
              state.players,
              sp.isBoss
            );
            if (groupIndex === 0) {
              spawnEnemy(sp.type, pos, {
                elite: sp.elite,
                hpMult: sp.hpMult,
                partySize: sp.partySize,
                ignoreWaveScale: sp.ignoreWaveScale,
                partyHpApplied: sp.partyHpApplied
              });
            } else {
              state.spawnRifts.push({
                x: pos.x,
                y: pos.y,
                timer: 0.4,
                maxTimer: 0.4,
                spawnSpec: sp
              });
            }
          }
        } else {
          unspawnedGroups++;
        }
      }

      updateEnemiesSystem(ectx, dt);

      // Update arcing mortars & volatile death flasks across all living players
      for (const m of state.mortars) {
        m.elapsed += dt;
        if (m.elapsed < 0) continue;
        const t = clamp(m.elapsed / m.duration, 0, 1);
        if (!m.droppedOnDeath) {
          m.x = lerp(m.startX, m.targetX, t);
          m.y = lerp(m.startY, m.targetY, t);
          m.z = Math.sin(t * Math.PI) * 95;
        } else {
          m.z = 4 + Math.abs(Math.sin(t * Math.PI * 3)) * 8;
        }

        if (t >= 1) {
          m.done = true;
          sfx.explode();
          addShake(4);
          spawnPixels(m.targetX, m.targetY, 12, '#ff9836', 190);

          for (const pl of getLivingPlayers(ectx)) {
            if (Math.hypot(pl.x - m.targetX, pl.y - m.targetY) <= m.blastRadius + pl.bulletRadius) {
              damagePlayer(pl, m.playerDamage, m.targetX, m.targetY, {
                canParry: false,
                canShield: !m.unblockable,
                unblockable: Boolean(m.unblockable)
              });
            }
          }

          if (m.enemyDamage > 0) {
            for (const e of state.enemies) {
              if (!e.dead && Math.hypot(e.x - m.targetX, e.y - m.targetY) <= m.blastRadius + e.radius) {
                const ang = Math.atan2(e.y - m.targetY, e.x - m.targetX);
                damageEnemy(e, m.enemyDamage, 190, ang, {
                  heavy: true,
                  isProjectile: true,
                  pierceShield: true
                });
              }
            }
          }

          state.hazardZones.push({
            x: m.targetX,
            y: m.targetY,
            r: m.hazardRadius || m.blastRadius * 0.76,
            life: m.hazardLife || 1.85,
            maxLife: m.hazardLife || 1.85,
            damage: m.hazardTickDamage || 10,
            tickTimer: 0.38
          });
        }
      }
      {
        let mWrite = 0;
        for (let i = 0; i < state.mortars.length; i++) {
          const m = state.mortars[i];
          if (m && !m.done) state.mortars[mWrite++] = m;
        }
        state.mortars.length = mWrite;
      }

      {
        let hzWrite = 0;
        for (let i = 0; i < state.hazardZones.length; i++) {
          const hz = state.hazardZones[i];
          if (!hz) continue;
          hz.life -= dt;
          hz.tickTimer = (hz.tickTimer ?? 0.38) - dt;
          if (hz.tickTimer <= 0) {
            hz.tickTimer = 0.45;
            const tickDmg = hz.damage || 10;
            for (const pl of getLivingPlayers(ectx)) {
              if (pl.iframes <= 0 && Math.hypot(pl.x - hz.x, pl.y - hz.y) <= hz.r) {
                damagePlayer(pl, tickDmg, hz.x, hz.y, { canParry: false, canShield: false });
              }
            }
          }
          if (hz.life > 0) state.hazardZones[hzWrite++] = hz;
        }
        state.hazardZones.length = hzWrite;
      }

      // Decay projectile floor scorch decals
      updateAndDrawProjectileDecals(null, state, dt);

      if (!net.active || net.isHost) tickPendingParryHits();
      // Update projectiles across all living players (all 5 movement families, zero-alloc trails, pillar occlusion & parry/status rules)
      if (!state.projGalleryMode) {
      const livingForHoming = getLivingPlayers(ectx);
      const projInitLen = state.projectiles.length;
      const pushSplitChild = (child) => { state.projectiles.push(child); };
      for (let i = 0; i < projInitLen; i++) {
        const p = state.projectiles[i];
        if (!p || p.dead) continue;
        if (p._pendingHit) {
          // Held briefly for co-op lag compensation; resolved by tickPendingParryHits.
          continue;
        }
        if (!p._spawned) {
          p._spawned = true;
          triggerProjectileSpawnPuff(p, spawnPixels);
        }
        const didSplit = stepProjectileMotion(p, dt, livingForHoming, pushSplitChild, false);
        if (didSplit) {
          sfx.projectileImpact();
          spawnPixels(p.x, p.y, 7, getProjectileSparkColor(p), 145);
          continue;
        }
        updateProjectileTrail(p, dt);

        if (p.life <= 0) {
          p.dead = true;
          if (resolveProjectileShape(p) === 'homing') {
            spawnPixels(p.x, p.y, 4, getProjectileSparkColor(p), 85);
          }
          continue;
        }

        const hitLeft = p.x < ARENA.wallPad;
        const hitRight = p.x > ARENA.w - ARENA.wallPad;
        const hitTop = p.y < ARENA.wallPad;
        const hitBottom = p.y > ARENA.h - ARENA.wallPad;
        if (hitLeft || hitRight || hitTop || hitBottom) {
          if (p.bounces > 0) {
            if (hitLeft) { p.x = ARENA.wallPad + 1; p.vx = Math.abs(p.vx); }
            else if (hitRight) { p.x = ARENA.w - ARENA.wallPad - 1; p.vx = -Math.abs(p.vx); }
            if (hitTop) { p.y = ARENA.wallPad + 1; p.vy = Math.abs(p.vy); }
            else if (hitBottom) { p.y = ARENA.h - ARENA.wallPad - 1; p.vy = -Math.abs(p.vy); }
            p.angle = Math.atan2(p.vy, p.vx);
            p.baseAngle = p.angle;
            p.bounces--;
            sfx.projectileImpact();
            triggerProjectileImpact(p, state, spawnPixels, true);
          } else {
            p.dead = true;
            triggerProjectileImpact(p, state, spawnPixels, false);
            continue;
          }
        }

        if (!p.pierce) {
          for (const pil of ARENA.pillars) {
            if (Math.hypot(p.x - pil.x, p.y - pil.y) < pil.r + p.radius * 0.6) {
              p.dead = true;
              sfx.projectileImpact();
              triggerProjectileImpact(p, state, spawnPixels, false);
              break;
            }
          }
        }
        if (p.dead) continue;

        if (p.friendly) {
          for (const e of state.enemies) {
            if (!e || e.dead || (e.isBoss && (e.z || 0) > 28)) continue;
            if (p.hitIds && p.hitIds.has(e)) continue;
            if (Math.hypot(e.x - p.x, e.y - p.y) <= e.radius + p.radius) {
              const ang = Math.atan2(p.vy, p.vx);
              damageEnemy(e, p.damage, p.knockback || 150, ang, {
                attacker: p.attacker || player,
                isProjectile: true,
                heavy: true,
                cyan: p.deflected || p.kind === 'crimson_wave',
                tintColor: p.kind === 'glaive_lance' ? '#c79bff' : '#7df4ff',
                forceStagger: !e.isBoss && p.kind !== 'glaive_lance'
              });
              if (p.pierce) p.hitIds.add(e);
              else {
                p.dead = true;
                break;
              }
            }
          }
        } else {
          if (p._pendingHit) continue;
          for (const pl of getLivingPlayers(ectx)) {
            if (resolveEnemyProjectileVsPlayer(p, pl)) break;
          }
        }
      }
      {
        let prWrite = 0;
        for (let i = 0; i < state.projectiles.length; i++) {
          const p = state.projectiles[i];
          if (p && !p.dead) state.projectiles[prWrite++] = p;
        }
        state.projectiles.length = prWrite;
      }
      }

      {
        let swWrite = 0;
        for (let i = 0; i < state.shockwaves.length; i++) {
          const sw = state.shockwaves[i];
          if (!sw) continue;
          sw.life -= dt;
          const t = 1 - Math.max(0, sw.life) / sw.maxLife;
          sw.curR = lerp(sw.r, sw.maxR, t);

          if (!sw.friendly && !sw._enemiesCoopHit && sw.life > 0) {
            if (!(sw.hitTargets instanceof Set)) sw.hitTargets = new Set();
            for (const pl of getLivingPlayers(ectx)) {
              if (sw.hitTargets.has(pl)) continue;
              const d = Math.hypot(pl.x - sw.x, pl.y - sw.y);
              const hitTol =
                pl.shieldActive && !sw.unblockable
                  ? Math.max(14, getShieldBubbleRadius(pl) * 0.65)
                  : 13;
              if (Math.abs(d - sw.curR) <= hitTol) {
                sw.hitTargets.add(pl);
                damagePlayer(pl, sw.damage, sw.x, sw.y, {
                  canParry: false,
                  canShield: !sw.unblockable,
                  unblockable: Boolean(sw.unblockable),
                  attacker: sw.owner || null
                });
              }
            }
          }
          if (sw.life > 0) state.shockwaves[swWrite++] = sw;
        }
        state.shockwaves.length = swWrite;
      }

      // Wave Clear Check (locks lastWaveClearTimeMs immediately; auto-collects persistent drops & rotates Sanctum on 10-wave boundary!)
      let aliveEnemiesCount = 0;
      for (let i = 0; i < state.enemies.length; i++) {
        const e = state.enemies[i];
        if (e && !e.dead) aliveEnemiesCount++;
      }
      if (
        !state.sandboxEmptyHold &&
        unspawnedGroups === 0 &&
        state.spawnRifts.length === 0 &&
        aliveEnemiesCount === 0 &&
        state.mortars.length === 0 &&
        state.mode === 'playing'
      ) {
        if (!state.waveClearedAwarded) {
          state.waveClearedAwarded = true;
          state.wavesCleared = state.waveIndex + 1;
          state.lastWaveClearTimeMs = Math.max(1, Math.round(state.runElapsedMs));
          if (!hasActiveDebugParams() && state.wavesCleared > state.pbWavesCleared) {
            state.pbWavesCleared = state.wavesCleared;
            safeSetStorage('sanctum_pb_wave', String(state.pbWavesCleared));
            syncTitlePb();
          }
          sfx.waveClear(Boolean(state.currentWaveIsBoss || state.currentWaveIsWarden)); music.playWaveClearStinger(Boolean(state.currentWaveIsBoss || state.currentWaveIsWarden));
        }
        state.waveClearDelay += dt;
        const transitionWait = state.currentWaveIsBoss || state.currentWaveIsWarden ? 1.45 : 0.85;
        if (state.waveClearDelay >= transitionWait) {
          const nextWaveNum = state.waveIndex + 2;
          const trans = handleWaveClearTransition(ectx, nextWaveNum);
          if (trans.arenaChanged) {
            paintBaseArenaFloor(trans.layout, getBloodMoonCycleForWave(nextWaveNum));
          }
          state.waveIndex++;
          beginWave(state.waveIndex);
          if (net.active && net.isHost) {
            for (const pl of state.players) {
              if (pl && pl !== player) {
                pl._ackX = pl.x;
                pl._ackY = pl.y;
              }
            }
            net.sendCombatEvent('wave_clear', {
              wavesCleared: state.wavesCleared,
              clearTimeMs: state.lastWaveClearTimeMs,
              kills: state.kills,
              nextWaveIndex: state.waveIndex,
              currentWaveIsBoss: Boolean(state.currentWaveIsBoss),
              currentWaveIsWarden: Boolean(state.currentWaveIsWarden),
              players: state.players.map((pl) => ({
                slot: pl.slot,
                x: Math.round(pl.x),
                y: Math.round(pl.y),
                hp: pl.hp,
                maxHp: pl.maxHp,
                downed: pl.downed
              }))
            });
          }
        }
      }
    } else {
      // Co-op Peer Simulation Tick: 60fps ~100ms Buffered World Entity Interpolation + Trails + Status Countdown
      if (net.worldSnapBuffer.entries.length > 0) {
        net.worldSnapBuffer.stepAndApply(state, dt, guestWorldBufferHooks);
      } else {
        interpolateWorldEntities(state, dt);
      }
      for (let i = 0; i < state.projectiles.length; i++) {
        const pr = state.projectiles[i];
        if (pr && !pr.dead) updateProjectileTrail(pr, dt);
      }
      for (let i = 0; i < state.players.length; i++) {
        tickPlayerStatusEffects(state.players[i], dt, null, false);
      }
      guestViewFrame++;
      guestObserveFrame(guestViewFrame);

      if (!player.downed && player.hp > 0) {
        for (const pk of state.pickups) {
          if (
            pk &&
            !pk.collected &&
            !pk._claimedByMe &&
            (pk.grace || 0) <= 0 &&
            (!Number.isFinite(pk.life) || pk.life > 0) &&
            canPlayerCollectPickup(pk, player)
          ) {
            if (Math.hypot(player.x - pk.x, player.y - pk.y) <= player.radius + 21) {
              pk._claimedByMe = true;
              net.sendCombatEvent('pickup_claim', {
                toHostOnly: true,
                pickupId: pk.id
              });
            }
          }
        }
      }

      {
        let swWrite = 0;
        for (let i = 0; i < state.shockwaves.length; i++) {
          const sw = state.shockwaves[i];
          if (!sw) continue;
          sw.life -= dt;
          const t = 1 - Math.max(0, sw.life) / sw.maxLife;
          sw.curR = lerp(sw.r, sw.maxR, t);
          if (sw.life > 0) state.shockwaves[swWrite++] = sw;
        }
        state.shockwaves.length = swWrite;
      }
    }

    {
      let saWrite = 0;
      for (let i = 0; i < state.slashArcs.length; i++) {
        const a = state.slashArcs[i];
        if (!a) continue;
        a.life -= dt;
        if (a.life <= 0) continue;
        if (a.followPlayer) {
          const owner = a.ownerPlayer || player;
          a.x = owner.x;
          a.y = owner.y;
        }
        if (a.spinSpeed) a.angle += a.spinSpeed * dt;
        state.slashArcs[saWrite++] = a;
      }
      state.slashArcs.length = saWrite;
    }

    {
      let itWrite = 0;
      for (let i = 0; i < state.iaijutsuTrails.length; i++) {
        const tr = state.iaijutsuTrails[i];
        if (!tr) continue;
        const owner = tr.ownerPlayer;
        if (
          tr.liveFollow &&
          owner &&
          (owner.attackState === 'iaijutsu_dash' || owner.attackState === 'dash_strike')
        ) {
          tr.x1 = owner.x;
          tr.y1 = owner.y;
        } else {
          tr.liveFollow = false;
        }
        tr.life -= dt;
        if (tr.life > 0) state.iaijutsuTrails[itWrite++] = tr;
      }
      state.iaijutsuTrails.length = itWrite;
    }

    {
      let csWrite = 0;
      for (let i = 0; i < state.cutStreaks.length; i++) {
        const cs = state.cutStreaks[i];
        if (!cs) continue;
        cs.life -= dt;
        if (cs.life <= 0) continue;
        if (cs.target && !cs.target.dead) {
          cs.x = cs.target.x;
          cs.y = cs.target.y + (cs.offY || -11) - (cs.target.z || 0);
        }
        state.cutStreaks[csWrite++] = cs;
      }
      state.cutStreaks.length = csWrite;
    }

    {
      let aiWrite = 0;
      for (let i = 0; i < state.afterImages.length; i++) {
        const ai = state.afterImages[i];
        if (!ai) continue;
        ai.life -= dt;
        if (ai.life > 0) state.afterImages[aiWrite++] = ai;
      }
      state.afterImages.length = aiWrite;
    }

    {
      let btWrite = 0;
      for (let i = 0; i < state.blinkTrails.length; i++) {
        const bt = state.blinkTrails[i];
        if (!bt) continue;
        bt.life -= dt;
        if (bt.life > 0) state.blinkTrails[btWrite++] = bt;
      }
      state.blinkTrails.length = btWrite;
    }

    if (state.particles.length > 0) {
      const d = Math.exp(-6 * dt);
      let ptWrite = 0;
      for (let i = 0; i < state.particles.length; i++) {
        const pt = state.particles[i];
        if (!pt) continue;
        pt.life -= dt;
        if (pt.life <= 0) continue;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= d;
        pt.vy *= d;
        state.particles[ptWrite++] = pt;
      }
      state.particles.length = ptWrite;
    }

    if (state.floatingTexts.length > 0) {
      const ftDamp = Math.exp(-3.5 * dt);
      let ftWrite = 0;
      for (let i = 0; i < state.floatingTexts.length; i++) {
        const ft = state.floatingTexts[i];
        if (!ft) continue;
        ft.life -= dt;
        if (ft.life <= 0) continue;
        ft.y += ft.vy * dt;
        ft.vy *= ftDamp;
        state.floatingTexts[ftWrite++] = ft;
      }
      state.floatingTexts.length = ftWrite;
    }

    // Full-arena contain camera: keep centered on the Sanctum so all 4 walls stay visible
    snapCameraToViewport();

    if (state.shake > 0) {
      state.shakeX = Math.round(rand(-state.shake, state.shake));
      state.shakeY = Math.round(rand(-state.shake, state.shake));
      state.shake = Math.max(0, state.shake - dt * 28);
    } else {
      state.shakeX = 0;
      state.shakeY = 0;
    }

    tickHudIntro(dt);
    updateKeycapOverlay(dt);
    updateHud();

    if (net.active) {
      player.inMenu = Boolean(
        state.coopMenuOpen ||
        isModalVisible(ui.settingsScreen) ||
        isModalVisible(ui.leaderboardScreen)
      );
      net.tickSync(dt, player, state);
    }
  }

  // --------------------------------------------------------------------------
  // 13. END SCREEN (FALLEN / PARTY FALLEN) & ENDLESS HUD UPDATES
  // --------------------------------------------------------------------------
  function endRun(alreadyPlayedDeathSfx = false) {
    state.mode = 'gameover';
    state.deathPendingTimer = 0;
    state.coopMenuOpen = false;
    if (!alreadyPlayedDeathSfx) sfx.playerDeath();
    sfx.gameOver();
    music.playGameOverStinger();
    clearHudIntro();
    clearKeycapHint();
    resetTouchInputs();
    for (const k of Object.keys(input.keys)) input.keys[k] = false;
    input.slashHeld = false;
    syncControlOverlays();

    ui.hud.classList.add('hidden');
    ui.bossHud.classList.add('hidden');
    ui.waveBanner.classList.add('hidden');
    ui.pauseScreen?.classList.add('hidden');
    ui.endScreen.classList.remove('hidden');

    const isCoopRun = Boolean(
      net.active || (state.launchPartySize || 1) >= 2 || state.players.length > 1
    );
    const waveNum = state.waveIndex + 1;
    ui.endHeading.textContent = isCoopRun ? 'PARTY FALLEN' : 'FALLEN';
    ui.endDetail.textContent = `FELL ON WAVE ${waveNum} · ${state.currentWaveTitle}`;
    if (ui.btnRetry) {
      ui.btnRetry.textContent = net.active ? 'RETURN TO LOBBY' : 'PLAY AGAIN';
    }

    if (state.wavesCleared > 0) {
      if (ui.heroResultLabel) ui.heroResultLabel.textContent = 'WAVES CLEARED';
      if (ui.statHero) ui.statHero.textContent = String(state.wavesCleared);
    } else {
      if (ui.heroResultLabel) ui.heroResultLabel.textContent = 'WAVE REACHED';
      if (ui.statHero) ui.statHero.textContent = String(waveNum);
    }

    if (ui.statWave) ui.statWave.textContent = String(state.wavesCleared);
    if (ui.statTime) {
      if (state.wavesCleared > 0 && state.lastWaveClearTimeMs > 0) {
        ui.statTime.textContent = formatRunTime(state.lastWaveClearTimeMs);
        if (ui.statTimeLabel) ui.statTimeLabel.textContent = 'CLEAR TIME';
      } else {
        const survivedMs = Math.max(100, Math.round(state.runElapsedMs || 0));
        ui.statTime.textContent = formatRunTime(survivedMs);
        if (ui.statTimeLabel) ui.statTimeLabel.textContent = 'TIME';
      }
    }
    if (ui.statKills) ui.statKills.textContent = String(state.kills);
    if (ui.statPb) ui.statPb.textContent = state.pbWavesCleared > 0 ? `W${state.pbWavesCleared}` : '--';

    syncTitlePb();

    const savedName = safeGetStorage('sanctum_name', '');
    if (savedName && !ui.playerNameInput.value) {
      ui.playerNameInput.value = savedName;
    }

    const canSubmitRun =
      !hasActiveDebugParams() && (state.wavesCleared > 0 || state.kills > 0);
    ui.submitStatus.className = 'submit-status hidden';
    if (!canSubmitRun) {
      ui.submitRunBox.classList.add('hidden');
    } else if (state.submittedRun) {
      ui.submitRunBox.classList.remove('hidden');
      ui.submitRunForm.classList.add('hidden');
      ui.submitStatus.className = 'submit-status success';
      const showCoopRank = isCoopRun || state.lastSubmittedIsCoop;
      ui.submitStatus.textContent = state.lastSubmittedRank
        ? showCoopRank
          ? `SAVED · CO-OP RANK #${state.lastSubmittedRank}`
          : `SAVED · RANK #${state.lastSubmittedRank}`
        : 'SAVED TO HALL OF BLOOD';
    } else if (net.active) {
      ui.submitRunBox.classList.remove('hidden');
      ui.submitRunForm.classList.add('hidden');
      ui.submitStatus.className = 'submit-status';
      ui.submitStatus.textContent = 'RECORDING PARTY RUN...';
    } else {
      ui.submitRunBox.classList.remove('hidden');
      ui.submitRunForm.classList.remove('hidden');
      ui.btnSubmitRun.disabled = false;
      ui.btnSubmitRun.textContent = 'SAVE';
      ui.playerNameInput.disabled = false;

      if (autoFocusTimer) clearTimeout(autoFocusTimer);
      // Do not auto-pop the mobile virtual keyboard on Game Over — let touch players read stats and tap ENTER NAME intentionally.
      if (input.mode !== 'touch' && !prefersTouch) {
        autoFocusTimer = setTimeout(() => {
          if (state.mode === 'gameover' && !ui.playerNameInput.disabled) {
            ui.playerNameInput.focus();
            const len = ui.playerNameInput.value.length;
            try {
              ui.playerNameInput.setSelectionRange(len, len);
            } catch {
              // Ignore selection error
            }
          }
        }, 90);
      }
    }
  }

  function syncHpSegmentDividers(maxHp) {
    if (!ui.hpSegments) return;
    const cleanMax = Math.max(20, Math.round(Number(maxHp) || 100));
    if (cleanMax === lastRenderedHpSegMax) return;
    lastRenderedHpSegMax = cleanMax;

    // Keep exact 20 HP segments up through 220 HP, then adaptively step so high Crimson Mastery
    // Max HP (250–600+ HP) never crowds 104px mobile / 188px desktop bars into solid dark stripes.
    const step =
      cleanMax <= 220
        ? 20
        : cleanMax <= 440
        ? 40
        : cleanMax <= 600
        ? 50
        : Math.max(100, Math.ceil(cleanMax / 10 / 50) * 50);

    let html = '';
    for (let mark = step; mark <= cleanMax - step * 0.5; mark += step) {
      const pct = Number(((mark / cleanMax) * 100).toFixed(3));
      html += `<span class="hp-seg-div" style="left: ${pct}%"></span>`;
    }
    ui.hpSegments.innerHTML = html;
  }

  function setClassFlag(el, cls, flag) {
    if (!el) return;
    const want = Boolean(flag);
    if (el.classList.contains(cls) !== want) {
      el.classList.toggle(cls, want);
    }
  }

  function setStyleVal(el, prop, val) {
    if (!el) return;
    const cache = el._hudStyleCache || (el._hudStyleCache = Object.create(null));
    if (cache[prop] !== val) {
      cache[prop] = val;
      el.style[prop] = val;
    }
  }

  function setTextVal(el, val) {
    if (!el) return;
    if (el.textContent !== val) {
      el.textContent = val;
    }
  }

  const coopHudScratchPlayers = [];

  function createCoopHudIcon(rows, colorClass) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + rows[0].length + ' ' + rows.length);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('class', colorClass);
    for (let y = 0; y < rows.length; y++) {
      for (let x = 0; x < rows[y].length; x++) {
        if (rows[y][x] !== '#') continue;
        const px = document.createElementNS(ns, 'rect');
        px.setAttribute('x', String(x));
        px.setAttribute('y', String(y));
        px.setAttribute('width', '1');
        px.setAttribute('height', '1');
        svg.appendChild(px);
      }
    }
    return svg;
  }

  let coopHudWidthObserver = null;
  function syncCoopPartyHudWidth() {
    if (!ui.hpTrack || !ui.coopPartyHud) return;
    const width = getComputedStyle(ui.hpTrack).width;
    if (width && width !== '0px' && ui.coopPartyHud.style.width !== width) {
      ui.coopPartyHud.style.width = width;
    }
  }

  function updateCoopPartyHud() {
    if (!ui.coopPartyHud) return;
    const showCoop = Boolean(net.active || state.players.length >= 2);
    setClassFlag(ui.coopPartyHud, 'hidden', !showCoop);
    if (!showCoop) return;
    if (!coopHudWidthObserver && typeof ResizeObserver !== 'undefined' && ui.hpTrack) {
      coopHudWidthObserver = new ResizeObserver(syncCoopPartyHudWidth);
      coopHudWidthObserver.observe(ui.hpTrack);
      window.addEventListener('resize', syncCoopPartyHudWidth);
    }
    if (!ui.coopPartyHud.style.width) syncCoopPartyHudWidth();

    coopHudScratchPlayers.length = 0;
    let activeMask = 0;
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      if (p && p.connected !== false) {
        coopHudScratchPlayers.push(p);
        const s = p.slot ?? 0;
        if (s >= 0 && s < 30) activeMask |= 1 << s;
      }
    }
    if (coopHudScratchPlayers.length > 1) {
      coopHudScratchPlayers.sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
    }

    for (const [slot, rec] of coopHudRowsBySlot.entries()) {
      const stillActive =
        slot >= 0 && slot < 30
          ? (activeMask & (1 << slot)) !== 0
          : coopHudScratchPlayers.some((p) => (p.slot ?? 0) === slot);
      if (!stillActive) {
        rec.root.remove();
        coopHudRowsBySlot.delete(slot);
      }
    }

    for (let i = 0; i < coopHudScratchPlayers.length; i++) {
      const pl = coopHudScratchPlayers[i];
      const slot = pl.slot ?? 0;
      const palColor = pl.paletteColor || getPaletteForSlot(slot).color;
      let rec = coopHudRowsBySlot.get(slot);
      if (!rec) {
        const root = document.createElement('div');
        root.className = 'coop-hud-row';
        root.dataset.slot = String(slot);

        const dot = document.createElement('span');
        dot.className = 'coop-hud-dot';

        const name = document.createElement('span');
        name.className = 'coop-hud-name';

        const hpWrap = document.createElement('div');
        hpWrap.className = 'coop-hud-hp-wrap';
        const hpFill = document.createElement('div');
        hpFill.className = 'coop-hud-hp-fill';
        hpWrap.appendChild(hpFill);

        const badge = document.createElement('span');
        badge.className = 'coop-hud-badge hidden';
        badge.append(
          createCoopHudIcon(['.#####.', '#######', '#..#..#', '#..#..#', '###.###', '.##.##.', '.##.##.'], 'coop-hud-skull'),
          createCoopHudIcon(['##.##', '##.##', '##.##', '##.##', '##.##', '##.##', '##.##'], 'coop-hud-pause')
        );

        const ping = document.createElement('span');
        ping.className = 'coop-hud-ping';

        root.append(dot, name, hpWrap, badge, ping);
        ui.coopPartyHud.appendChild(root);
        rec = { root, dot, name, hpWrap, hpFill, badge, ping };
        coopHudRowsBySlot.set(slot, rec);
      } else if (rec.root.parentElement !== ui.coopPartyHud) {
        ui.coopPartyHud.appendChild(rec.root);
      }

      const isDowned = Boolean(pl.downed || pl.hp <= 0);
      const isPaused = !isDowned && Boolean(pl.inMenu);
      const isSelfRow = pl === player;
      setClassFlag(rec.root, 'is-downed', isDowned);
      setClassFlag(rec.root, 'is-self', isSelfRow);
      rec.root.style.setProperty('--slot-accent', palColor);
      setStyleVal(rec.dot, 'background', palColor);

      const rawCallsign = pl.callsign || pl.name || '';
      const callsign = String(rawCallsign && rawCallsign !== 'WANDERER' ? rawCallsign : 'P' + (slot + 1));
      const compact = document.body.classList.contains('touch-active') || window.innerWidth < 860 || window.innerHeight < 540;
      const label = Array.from(callsign).slice(0, compact ? 4 : 6).join('').trim();
      setTextVal(rec.name, label);
      if (rec.root.title !== callsign) rec.root.title = callsign;

      setClassFlag(rec.hpWrap, 'hidden', false);
      setClassFlag(rec.badge, 'hidden', !(isDowned || isPaused));
      setClassFlag(rec.badge, 'downed', isDowned);
      setClassFlag(rec.badge, 'paused', isPaused);
      const revPct = Math.round(clamp(Number(pl.reviveProgress) || 0, 0, 1) * 100);
      if (isDowned) {
        setStyleVal(rec.hpFill, 'width', revPct + '%');
        setStyleVal(rec.hpFill, 'background', '#a39ba3');
      } else {
        const pct = clamp(Math.round((pl.hp / Math.max(1, pl.maxHp || 100)) * 100), 0, 100);
        setStyleVal(rec.hpFill, 'width', pct + '%');
        setStyleVal(rec.hpFill, 'background', palColor);
      }

      let pingVal = 0;
      if (pl === player) {
        pingVal = net.pingMs || 0;
      } else if (Array.isArray(net.roster)) {
        for (let rIdx = 0; rIdx < net.roster.length; rIdx++) {
          const rm = net.roster[rIdx];
          if (rm && rm.slot === slot) {
            pingVal = rm.pingMs || 0;
            break;
          }
        }
      }
      const showPing = pingVal > 150 && !isTouchEnvironment();
      setClassFlag(rec.ping, 'hidden', !showPing);
      setTextVal(rec.ping, showPing ? String(Math.round(pingVal)) : '');

      const status = isDowned ? ', downed, revive ' + revPct + '%' : isPaused ? ', paused' : '';
      const aria = callsign + (isSelfRow ? ' (you)' : '') + status;
      if (rec.root.getAttribute('aria-label') !== aria) {
        rec.root.setAttribute('role', 'group');
        rec.root.setAttribute('aria-label', aria);
      }
    }
  }

  function updateWaveHud() {
    if (!ui.waveHud || !ui.waveHudText) return;
    const waveNum = Math.max(0, Math.trunc(Number(state.waveIndex) || 0)) + 1;
    setTextVal(ui.waveHudText, `WAVE ${waveNum}`);
    const isMajorBoss = Boolean(state.currentWaveIsBoss);
    const isWarden = Boolean(state.currentWaveIsWarden);
    const isBossWave = isMajorBoss || isWarden;
    setClassFlag(ui.waveHud, 'is-boss', isBossWave);
    setClassFlag(ui.waveHud, 'is-major-boss', isMajorBoss);
    setClassFlag(ui.waveHud, 'is-warden', !isMajorBoss && isWarden);
  }

  function updateHud() {
    updateWaveHud();
    const hpInt = Math.ceil(player.hp);
    const hpPct = clamp((player.hp / player.maxHp) * 100, 0, 100);
    const trailPct = clamp((player.hpTrail / player.maxHp) * 100, 0, 100);
    const isCrit = hpPct <= 25 && state.mode === 'playing';

    syncHpSegmentDividers(player.maxHp);

    const hi = state.hudIntro;
    const inIntro = Boolean(hi && hi.active && state.mode === 'playing');
    const shieldPct = clamp((player.shieldEndurance / player.maxShieldEndurance) * 100, 0, 100);
    const shieldBroken = player.shieldLockoutTimer > 0;
    const shieldMid = !shieldBroken && shieldPct < 58 && shieldPct >= 26;
    const shieldLow = !shieldBroken && shieldPct < 26;
    const lockoutRecoveryPct = shieldBroken
      ? clamp((1 - player.shieldLockoutTimer / 4.0) * 100, 0, 100)
      : 0;

    if (inIntro) {
      const scale = hi.duration / 0.80;
      const t = hi.elapsed;

      // 1. Frame draw-open left-to-right (0.00s–0.28s scaled)
      const hpFrameRaw = clamp(t / (0.24 * scale), 0, 1);
      const hpFrameOpen = 1 - Math.pow(1 - hpFrameRaw, 3);
      const hpFrameAlpha = clamp(t / (0.08 * scale), 0, 1);
      const shFrameRaw = clamp((t - 0.06 * scale) / (0.22 * scale), 0, 1);
      const shFrameOpen = 1 - Math.pow(1 - shFrameRaw, 3);
      const shFrameAlpha = clamp((t - 0.06 * scale) / (0.08 * scale), 0, 1);
      const hpNumAlpha = clamp((t - 0.10 * scale) / (0.16 * scale), 0, 1);

      if (ui.hud) {
        ui.hud.style.setProperty('--hp-frame-open', hpFrameOpen.toFixed(4));
        ui.hud.style.setProperty('--hp-frame-alpha', hpFrameAlpha.toFixed(3));
        ui.hud.style.setProperty('--shield-frame-open', shFrameOpen.toFixed(4));
        ui.hud.style.setProperty('--shield-frame-alpha', shFrameAlpha.toFixed(3));
        ui.hud.style.setProperty('--hp-num-alpha', hpNumAlpha.toFixed(3));
      }

      // 2. Vital Fill (0.15s–0.55s scaled): sequential segment-by-segment HP + cyan shield sweep
      const vitalRaw = clamp((t - 0.15 * scale) / (0.40 * scale), 0, 1);
      const segCount = Math.max(1, Math.round(player.maxHp / 20));
      const segFloat = vitalRaw * segCount;
      const completedSegs = Math.floor(segFloat);
      const segStep = Math.min(1, (segFloat - completedSegs) * 1.45);
      const introHpPct = ((completedSegs + segStep) / segCount) * 100;
      const dispHpPct = Math.min(hpPct, introHpPct);
      const dispHpInt = Math.min(hpInt, Math.round(hpInt * vitalRaw));

      setStyleVal(ui.hpFill, 'width', `${round1(dispHpPct)}%`);
      setStyleVal(ui.hpTrail, 'width', `${round1(dispHpPct)}%`);
      setClassFlag(ui.hpFill, 'hud-intro-filling', vitalRaw > 0 && vitalRaw < 1);
      if (ui.hpNum) {
        setTextVal(ui.hpNum, `${dispHpInt}/${player.maxHp}`);
        setClassFlag(ui.hpNum, 'critical', isCrit);
      }

      const shSweepRaw = clamp((t - 0.18 * scale) / (0.37 * scale), 0, 1);
      const shSweepEase = 1 - Math.pow(1 - shSweepRaw, 2);
      const dispShieldPct = shieldBroken ? lockoutRecoveryPct : shieldPct * shSweepEase;
      if (ui.shieldFill) {
        setStyleVal(ui.shieldFill, 'width', `${round1(dispShieldPct)}%`);
        setClassFlag(ui.shieldFill, 'mid', shieldMid);
        setClassFlag(ui.shieldFill, 'low', shieldLow || shieldBroken);
        setClassFlag(ui.shieldFill, 'hud-intro-filling', shSweepRaw > 0 && shSweepRaw < 1);
      }

      // 3. Pips & Utility Lock-In (0.40s–0.80s scaled, 65ms stagger)
      if (Array.isArray(ui.dashPipBoxes)) {
        for (let i = 0; i < ui.dashPipBoxes.length; i++) {
          const box = ui.dashPipBoxes[i];
          if (!box) continue;
          const pipUnlockAt = (0.40 + i * 0.065) * scale;
          if (t >= pipUnlockAt) {
            setClassFlag(box, 'pip-intro-hidden', false);
            setClassFlag(box, 'pip-intro-lock', true);
          }
        }
      }
      if (ui.btnFullscreen && t >= 0.39 * scale) {
        setClassFlag(ui.btnFullscreen, 'btn-intro-hidden', false);
        setClassFlag(ui.btnFullscreen, 'btn-intro-lock', true);
      }
      if (ui.btnHudSettings && t >= 0.42 * scale) {
        setClassFlag(ui.btnHudSettings, 'btn-intro-hidden', false);
        setClassFlag(ui.btnHudSettings, 'btn-intro-lock', true);
      }
      if (ui.btnPause && t >= (0.42 + 0.065) * scale) {
        setClassFlag(ui.btnPause, 'btn-intro-hidden', false);
        setClassFlag(ui.btnPause, 'btn-intro-lock', true);
      }
    } else {
      setStyleVal(ui.hpFill, 'width', `${round1(hpPct)}%`);
      setStyleVal(ui.hpTrail, 'width', `${round1(trailPct)}%`);
      setClassFlag(ui.hpFill, 'hud-intro-filling', false);
      if (ui.hpNum) {
        setTextVal(ui.hpNum, `${hpInt}/${player.maxHp}`);
        setClassFlag(ui.hpNum, 'critical', isCrit);
      }
      if (ui.shieldFill) {
        setStyleVal(
          ui.shieldFill,
          'width',
          `${round1(shieldBroken ? lockoutRecoveryPct : shieldPct)}%`
        );
        setClassFlag(ui.shieldFill, 'mid', shieldMid);
        setClassFlag(ui.shieldFill, 'low', shieldLow || shieldBroken);
        setClassFlag(ui.shieldFill, 'hud-intro-filling', false);
      }
    }

    setClassFlag(ui.hpTrack, 'critical', isCrit);
    setClassFlag(ui.vignette, 'low-hp', hpPct <= 30 && state.mode === 'playing');
    if (ui.shieldTrack) {
      setClassFlag(ui.shieldTrack, 'active', player.shieldActive);
      setClassFlag(ui.shieldTrack, 'broken', shieldBroken);
    }

    for (let i = 0; i < ui.dashPips.length; i++) {
      const pipVal = clamp(player.dashStamina - i, 0, 1);
      setStyleVal(ui.dashPips[i], 'width', `${round1(pipVal * 100)}%`);
      setStyleVal(ui.dashPips[i], 'opacity', pipVal >= 1 ? '1' : '0.32');
    }

    setClassFlag(ui.empoweredTag, 'hidden', !player.empowered);

    if (input.mode === 'touch') {
      setClassFlag(ui.touchSlash, 'empowered', player.empowered);
      setClassFlag(ui.touchSlash, 'charging', player.attackState === 'iaijutsu_charge');
      setClassFlag(ui.touchSlash, 'charge-ready', player.attackState === 'iaijutsu_charge' && player.iaijutsuReady);
      setClassFlag(ui.touchParry, 'alert', state.parryAlertActive && !shieldBroken);
      setClassFlag(ui.touchParry, 'broken', shieldBroken);
      if (ui.touchParryFill) {
        const fillPct = shieldBroken ? lockoutRecoveryPct : shieldPct;
        setStyleVal(ui.touchParryFill, 'height', `${Math.round(fillPct)}%`);
      }
      setClassFlag(ui.touchDash, 'depleted', Math.floor(player.dashStamina) < 1);
      if (Array.isArray(ui.touchDashPipFills)) {
        for (let i = 0; i < ui.touchDashPipFills.length; i++) {
          const pipEl = ui.touchDashPipFills[i];
          if (!pipEl) continue;
          const pipVal = clamp(player.dashStamina - i, 0, 1);
          setStyleVal(pipEl, 'width', `${Math.round(pipVal * 100)}%`);
          setClassFlag(pipEl, 'ready', pipVal >= 1);
        }
      }
    }

    let hasBoss = false;
    let totalHp = 0;
    let totalTrail = 0;
    let totalMax = 0;
    let titleA = '';
    let titleB = '';
    let extraTitles = '';
    let primaryBoss = null;
    let anyBossInvuln = false;
    for (let i = 0; i < state.enemies.length; i++) {
      const b = state.enemies[i];
      if (!b || b.dead || !b.isBoss) continue;
      hasBoss = true;
      if (!primaryBoss || (b.isMajorBoss && !primaryBoss.isMajorBoss)) {
        primaryBoss = b;
      }
      if (isBossInvulnerable(b)) anyBossInvuln = true;
      totalHp += Math.max(0, b.hp);
      totalTrail += Math.max(0, b.hpTrail ?? b.hp);
      totalMax += Math.max(1, b.maxHp);
      const t = b.title || b.bossTitle || '';
      if (t && t !== titleA && t !== titleB) {
        if (!titleA) titleA = t;
        else if (!titleB) titleB = t;
        else if (!extraTitles.includes(t)) extraTitles += ` & ${t}`;
      }
    }
    if (hasBoss) {
      setClassFlag(ui.bossHud, 'is-invuln', anyBossInvuln);
      if (ui.bossName && titleA) {
        let joined = titleB ? `${titleA} & ${titleB}${extraTitles}` : titleA;
        if (!titleB && primaryBoss && (primaryBoss.maxPhases || 1) >= 2) {
          if (anyBossInvuln) {
            const nextP =
              primaryBoss.pendingPhase ||
              Math.min(primaryBoss.maxPhases || 3, (primaryBoss.phase || 1) + 1);
            joined = `${joined} · WARD P${nextP}`;
          } else {
            joined = `${joined} · P${primaryBoss.phase || 1}/${primaryBoss.maxPhases}`;
          }
        }
        setTextVal(ui.bossName, joined);
      }
      if (ui.bossBarTicks) {
        const thKey =
          !titleB && primaryBoss && Array.isArray(primaryBoss.phaseThresholds)
            ? primaryBoss.phaseThresholds.join(',')
            : '';
        if (ui.bossBarTicks._lastThKey !== thKey) {
          ui.bossBarTicks._lastThKey = thKey;
          if (!thKey) {
            ui.bossBarTicks.innerHTML = '';
          } else {
            ui.bossBarTicks.innerHTML = primaryBoss.phaseThresholds
              .map(
                (f) =>
                  `<span class="boss-phase-tick" style="left:${Number((f * 100).toFixed(2))}%"></span>`
              )
              .join('');
          }
        }
      }
      setStyleVal(ui.bossHpFill, 'width', `${round1(clamp((totalHp / totalMax) * 100, 0, 100))}%`);
      setStyleVal(
        ui.bossHpTrail,
        'width',
        `${round1(clamp((totalTrail / totalMax) * 100, 0, 100))}%`
      );
    } else {
      setClassFlag(ui.bossHud, 'is-invuln', false);
    }

    updateCoopPartyHud();
  }

  // --------------------------------------------------------------------------
  // 14. HALL OF BLOOD LEADERBOARD CLIENT (ALL / SOLO / CO-OP FILTER TABS)
  // --------------------------------------------------------------------------
  let previousModalBeforeLb = null;
  let lbFetchSeq = 0;

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function setLeaderboardFilter(filter, reload = true) {
    const normalized = filter === 'solo' || filter === 'coop' ? filter : 'all';
    state.leaderboardFilter = normalized;
    for (const btn of ui.lbTabs) {
      btn.classList.toggle('active', btn.dataset.lbFilter === normalized);
    }
    if (reload) {
      loadLeaderboard();
    }
  }

  function renderLeaderboardRows(entries) {
    if (!ui.lbList) return;
    if (!entries || entries.length === 0) {
      ui.lbList.innerHTML = '<div class="lb-empty">NO RUNS RECORDED YET</div>';
      return;
    }

    ui.lbList.innerHTML = entries
      .map((row, idx) => {
        const rank = idx + 1;
        const rankClass = rank <= 3 ? `lb-rank-${rank}` : '';
        const rowRankClass = rank <= 3 ? `lb-row-top-${rank}` : '';
        const highlight = row.id && row.id === state.lastSubmittedId ? 'lb-highlight' : '';
        const partySize = Math.max(
          1,
          Number(row.partySize) || (Array.isArray(row.players) ? row.players.length : 1)
        );
        const namesArr =
          Array.isArray(row.players) && row.players.length > 0
            ? row.players
            : [row.playerName || 'WANDERER'];
        const displayNames = escapeHtml(namesArr.join(' · '));
        const partyBadge =
          partySize >= 2 ? `<span class="lb-party-tag">${partySize}P</span>` : '';

        const wavesCleared = Math.max(0, Number(row.wavesCleared ?? 0));
        const clearTimeMs = Math.max(0, Number(row.clearTimeMs ?? 0));
        const kills = Math.max(0, Number(row.kills ?? 0));
        const timeStr = wavesCleared > 0 && clearTimeMs > 0 ? formatRunTime(clearTimeMs) : '—';
        const waveCellClass = wavesCleared > 0 ? `lb-wave-num ${rankClass}` : 'lb-wave-num lb-wave-zero';

        return `<div class="lb-row ${rowRankClass} ${highlight}" role="listitem">
          <span class="lb-rank ${rankClass}">${rank}</span>
          <div class="lb-player-cell">
            <span class="lb-name ${rankClass}" title="${displayNames}">${displayNames}</span>
            ${partyBadge}
          </div>
          <div class="lb-wave-cell">
            <span class="${waveCellClass}">${wavesCleared}</span>
          </div>
          <span class="lb-time-cell">${timeStr}</span>
          <span class="lb-kills-cell">${kills}</span>
        </div>`;
      })
      .join('');
  }

  async function loadLeaderboard() {
    if (!ui.lbList) return;
    const reqId = ++lbFetchSeq;
    const filter =
      state.leaderboardFilter === 'solo' || state.leaderboardFilter === 'coop'
        ? state.leaderboardFilter
        : 'all';
    ui.lbList.innerHTML = '<div class="lb-empty">LOADING...</div>';
    try {
      const res = await fetch(
        `/api/leaderboard?filter=${encodeURIComponent(filter)}&limit=20`,
        { method: 'GET' }
      );
      const data = await res.json();
      if (reqId !== lbFetchSeq) return;
      if (!res.ok || !data.ok) throw new Error('Unavailable');
      renderLeaderboardRows(data.entries);
    } catch {
      if (reqId !== lbFetchSeq) return;
      ui.lbList.innerHTML = '<div class="lb-empty">HALL OF BLOOD UNAVAILABLE</div>';
    }
  }

  function openLeaderboardModal(fromScreenEl) {
    previousModalBeforeLb = fromScreenEl;
    if (fromScreenEl) fromScreenEl.classList.add('hidden');
    ui.leaderboardScreen.classList.remove('hidden');
    setLeaderboardFilter(state.leaderboardFilter, false);
    loadLeaderboard();
  }

  function closeLeaderboardModal() {
    ui.leaderboardScreen.classList.add('hidden');
    if (previousModalBeforeLb) {
      const target = previousModalBeforeLb;
      previousModalBeforeLb = null;
      if (target === ui.pauseScreen) {
        if (net.active) state.coopMenuOpen = true;
        else if (state.mode === 'playing') state.mode = 'paused';
      }
      target.classList.remove('hidden');
      if (target === ui.pauseScreen) {
        setModalSelection(ui.pauseScreen, ui.btnResume);
      }
    }
  }

  async function submitRunToLeaderboard(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    if (hasActiveDebugParams()) {
      state.debugRun = true;
      return false;
    }
    const canSubmit = !hasActiveDebugParams() && (state.wavesCleared > 0 || state.kills > 0);
    if (state.submittedRun || !canSubmit) return false;

    const localName = (ui.playerNameInput.value || '').trim().toUpperCase() || 'WANDERER';
    safeSetStorage('sanctum_name', localName);
    ui.playerNameInput?.blur();

    const partySize = clamp(
      Math.max(state.launchPartySize || 1, getEffectivePartySize()),
      1,
      4
    );
    const players =
      partySize >= 2 && Array.isArray(state.launchPlayers) && state.launchPlayers.length >= partySize
        ? state.launchPlayers.slice(0, partySize)
        : [localName];
    while (players.length < partySize) {
      const peer = state.players[players.length];
      const peerName =
        String(peer?.callsign || peer?.name || `ALLY ${players.length + 1}`)
          .trim()
          .toUpperCase() || 'WANDERER';
      players.push(peerName);
    }

    ui.btnSubmitRun.disabled = true;
    ui.btnSubmitRun.textContent = '...';
    ui.playerNameInput.disabled = true;
    ui.submitStatus.className = 'submit-status hidden';

    try {
      const payload = {
        wavesCleared: state.wavesCleared,
        clearTimeMs: state.wavesCleared > 0 ? state.lastWaveClearTimeMs : 0,
        kills: state.kills,
        partySize,
        players,
        runToken: state.runToken || generateRunToken(),
        filter: state.leaderboardFilter,
        inputMode: input.mode
      };

      const res = await fetch('/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error('Error');

      state.submittedRun = true;
      state.lastSubmittedId = Number(data.id || 0);
      const isCoop = partySize >= 2;
      state.lastSubmittedIsCoop = isCoop;
      const displayRank = Number(
        (isCoop ? data.rankCategory : data.rankAll) || data.rankAll || data.rank || 0
      );
      state.lastSubmittedRank = displayRank;
      ui.playerNameInput.blur();
      ui.submitRunForm.classList.add('hidden');
      ui.submitStatus.className = 'submit-status success';
      ui.submitStatus.textContent = displayRank
        ? isCoop
          ? `SAVED · CO-OP RANK #${displayRank}`
          : `SAVED · RANK #${displayRank}`
        : 'SAVED TO HALL OF BLOOD';
      renderLeaderboardRows(data.entries || []);
      return true;
    } catch {
      ui.btnSubmitRun.disabled = false;
      ui.btnSubmitRun.textContent = 'SAVE';
      ui.playerNameInput.disabled = false;
      ui.submitStatus.className = 'submit-status error';
      ui.submitStatus.textContent = 'COULD NOT SAVE RUN';
      return false;
    }
  }

  // --------------------------------------------------------------------------
  // 15. PIXEL-PERFECT RENDERER, FLOOR PICKUPS & TELEGRAPHS
  // --------------------------------------------------------------------------
  function drawAnchoredSprite(spr, footX, footY, scale = 2, flipX = 1, alpha = 1) {
    if (!spr) return;
    const ix = Math.round(footX);
    const iy = Math.round(footY);
    const is64 = spr.width === 64;
    const anchorX = is64 ? 32 : 16;
    const anchorY = is64 ? 58 : 28;
    const dw = spr.width * scale;
    const dh = spr.height * scale;

    if (flipX >= 0) {
      if (alpha !== 1) ctx.globalAlpha = alpha;
      ctx.drawImage(spr, ix - anchorX * scale, iy - anchorY * scale, dw, dh);
      if (alpha !== 1) ctx.globalAlpha = 1;
      return;
    }

    ctx.save();
    ctx.translate(ix, iy);
    ctx.scale(-1, 1);
    if (alpha !== 1) ctx.globalAlpha = alpha;
    ctx.drawImage(spr, -anchorX * scale, -anchorY * scale, dw, dh);
    ctx.restore();
  }

  function drawRotatedPixelSprite(spr, cx, cy, scale = 2, angle = 0, flipY = 1, alpha = 1) {
    if (!spr) return;
    const ix = Math.round(cx);
    const iy = Math.round(cy);
    const dw = spr.width * scale;
    const dh = spr.height * scale;

    if (angle === 0 && flipY >= 0) {
      if (alpha !== 1) ctx.globalAlpha = alpha;
      ctx.drawImage(spr, Math.round(ix - dw * 0.5), Math.round(iy - dh * 0.5), dw, dh);
      if (alpha !== 1) ctx.globalAlpha = 1;
      return;
    }

    ctx.save();
    ctx.translate(ix, iy);
    if (angle !== 0) ctx.rotate(angle);
    if (flipY < 0) ctx.scale(1, -1);
    if (alpha !== 1) ctx.globalAlpha = alpha;
    ctx.drawImage(spr, -dw * 0.5, -dh * 0.5, dw, dh);
    ctx.restore();
  }

  function drawPixelShadow(x, y, rx, ry) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(ix - rx, iy - ry + 2, rx * 2, (ry - 2) * 2);
    ctx.fillRect(ix - rx + 4, iy - ry, (rx - 4) * 2, ry * 2);
  }

  // Pre-computed 144x144 (288x288 world-px at 2x art grid) Lookup Tables for Full-Reach 124px Crescent Sweeps
  const SLASH_BUF_DIM = 144;
  const SLASH_HALF_DIM = 72;
  const slashBufCanvas = document.createElement('canvas');
  slashBufCanvas.width = SLASH_BUF_DIM;
  slashBufCanvas.height = SLASH_BUF_DIM;
  const slashBufCtx = slashBufCanvas.getContext('2d');
  slashBufCtx.imageSmoothingEnabled = false;
  const slashImgData = slashBufCtx.createImageData(SLASH_BUF_DIM, SLASH_BUF_DIM);
  const slashBuf32 = new Uint32Array(slashImgData.data.buffer);
  const SLASH_LUT_R = new Float32Array(SLASH_BUF_DIM * SLASH_BUF_DIM);
  const SLASH_LUT_ANG = new Float32Array(SLASH_BUF_DIM * SLASH_BUF_DIM);
  const SLASH_LUT_BAYER = new Float32Array(SLASH_BUF_DIM * SLASH_BUF_DIM);

  const BAYER_4X4 = [
    0 / 16,  8 / 16,  2 / 16, 10 / 16,
    12 / 16, 4 / 16, 14 / 16,  6 / 16,
    3 / 16, 11 / 16,  1 / 16,  9 / 16,
    15 / 16, 7 / 16, 13 / 16,  5 / 16
  ];

  for (let py = 0; py < SLASH_BUF_DIM; py++) {
    const wy = (py - SLASH_HALF_DIM + 0.5) * 2;
    const rowOff = py * SLASH_BUF_DIM;
    const byRow = (py & 3) * 4;
    for (let px = 0; px < SLASH_BUF_DIM; px++) {
      const wx = (px - SLASH_HALF_DIM + 0.5) * 2;
      const idx = rowOff + px;
      SLASH_LUT_R[idx] = Math.hypot(wx, wy);
      SLASH_LUT_ANG[idx] = Math.atan2(wy, wx);
      SLASH_LUT_BAYER[idx] = BAYER_4X4[byRow + (px & 3)];
    }
  }

  function packRgba32(r, g, b, a = 255) {
    const tmp = new Uint8ClampedArray([r, g, b, a]);
    return new Uint32Array(tmp.buffer)[0];
  }

  const SLASH_PAL_CRIMSON = {
    edgeWhite: packRgba32(255, 255, 255, 255),
    edgeBone: packRgba32(246, 236, 224, 255),
    coreHi: packRgba32(255, 86, 116, 255),
    coreMid: packRgba32(224, 36, 67, 255),
    wakeDeep: packRgba32(138, 16, 38, 242),
    wakeInk: packRgba32(68, 7, 20, 220),
    emberHi: packRgba32(244, 204, 122, 255)
  };

  const SLASH_PAL_CYAN = {
    edgeWhite: packRgba32(255, 255, 255, 255),
    edgeBone: packRgba32(216, 252, 255, 255),
    coreHi: packRgba32(125, 244, 255, 255),
    coreMid: packRgba32(42, 184, 214, 255),
    wakeDeep: packRgba32(20, 102, 132, 242),
    wakeInk: packRgba32(10, 46, 66, 220),
    emberHi: packRgba32(255, 255, 255, 255)
  };

  let slashPrevMinX = 0;
  let slashPrevMinY = 0;
  let slashPrevMaxX = SLASH_BUF_DIM - 1;
  let slashPrevMaxY = SLASH_BUF_DIM - 1;

  function drawSweepingPlayerSlashArc(a) {
    if (!a) return;
    const prog = clamp(1 - a.life / Math.max(0.01, a.maxLife || 0.14), 0, 1);
    const dir = (a.flipY || 1) >= 0 ? 1 : -1;
    const reach = a.reach || PLAYER_BLADE.reach || 120;
    const coneHalf = a.halfArc || PLAYER_BLADE.halfArc || 1.32;
    const maxArcThick = a.arcThick || 24.0;
    const headDur = a.fastSweep ? 0.36 : 0.48;
    const pal = a.tint === 'cyan' ? SLASH_PAL_CYAN : SLASH_PAL_CRIMSON;
    const edgeAccent = a.goldEdge ? pal.emberHi : pal.edgeBone;

    // Leading edge whips across full cone while trailing razor tail tapers cleanly & Bayer-dissolves
    const headEase = 1 - Math.pow(1 - clamp(prog / headDur, 0, 1), 2.5);
    const headFrac = lerp(0.32, 1.0, headEase);
    const tailFrac = Math.pow(clamp((prog - 0.10) / 0.90, 0, 1), 1.58) * 0.88;
    const sStart = -coneHalf + tailFrac * 2 * coneHalf;
    const sEnd = -coneHalf + headFrac * 2 * coneHalf;
    const sSpan = Math.max(0.08, sEnd - sStart);
    const invSpan = 1 / sSpan;

    // Clear previous dirty sub-rectangle
    for (let y = slashPrevMinY; y <= slashPrevMaxY; y++) {
      slashBuf32.fill(0, y * SLASH_BUF_DIM + slashPrevMinX, y * SLASH_BUF_DIM + slashPrevMaxX + 1);
    }

    const rCells = Math.min(SLASH_HALF_DIM - 1, Math.ceil((reach + 4) * 0.5));
    const minX = Math.max(0, SLASH_HALF_DIM - rCells);
    const maxX = Math.min(SLASH_BUF_DIM - 1, SLASH_HALF_DIM + rCells);
    const minY = Math.max(0, SLASH_HALF_DIM - rCells);
    const maxY = Math.min(SLASH_BUF_DIM - 1, SLASH_HALF_DIM + rCells);
    slashPrevMinX = minX;
    slashPrevMaxX = maxX;
    slashPrevMinY = minY;
    slashPrevMaxY = maxY;

    const baseAng = a.angle || 0;
    const followFade = 1 - Math.max(0, (prog - 0.54) / 0.46) * 0.88;
    const maxRCheck = reach + 3.0;
    const minRCheck = Math.max(16, reach * 0.28);
    let wroteAny = false;

    for (let py = minY; py <= maxY; py++) {
      const rowOff = py * SLASH_BUF_DIM;
      for (let px = minX; px <= maxX; px++) {
        const idx = rowOff + px;
        const r = SLASH_LUT_R[idx];
        if (r > maxRCheck || r < minRCheck) continue;

        let diff = SLASH_LUT_ANG[idx] - baseAng;
        if (diff > Math.PI) diff -= TAU;
        else if (diff < -Math.PI) diff += TAU;
        const sAng = diff * dir;
        const bayer = SLASH_LUT_BAYER[idx];

        // Trailing non-linear scattered pixel embers glittering in the wake behind sStart
        if (sAng < sStart && sAng >= sStart - 0.38 && r >= reach * 0.66 && r <= reach * 0.98) {
          let h = (px * 374761393 + py * 668265263) | 0;
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          if (((h ^ (h >>> 16)) & 63) === 0 && bayer < followFade * 0.82) {
            slashBuf32[idx] = ((h >>> 7) & 1) === 0 ? pal.emberHi : pal.coreHi;
            wroteAny = true;
          }
          continue;
        }

        if (sAng < sStart || sAng > sEnd) continue;

        const u = (sAng - sStart) * invSpan; // 0 = trailing horn, 1 = leading crescent point
        const hornCurve = Math.pow(Math.sin(Math.min(1, u * 1.12) * (Math.PI * 0.5)), 0.42);
        const tipTaper = u > 0.88 ? Math.pow((u - 0.88) / 0.12, 1.7) * 0.045 : 0;
        const rOuter = reach * (0.82 + 0.18 * hornCurve - tipTaper);
        if (r > rOuter) continue;

        // Sleek duelist crescent moon profile: razor-thin on light cuts (21px), broad on Twin-Fang finisher (34px)
        const swell = Math.sin(Math.pow(u, 0.74) * Math.PI);
        const thick = Math.max(2.4, maxArcThick * swell * (0.58 + 0.42 * followFade));
        const rInner = rOuter - thick;
        if (r < rInner) continue;

        const v = (r - rInner) / thick;

        // Razor bone-white / gold leading cutting rim
        const edgeBand = u > 0.85 ? thick : u > 0.56 ? 4.8 : u > 0.26 ? 3.4 : 2.2;
        if (r >= rOuter - edgeBand && u > 0.16 && prog < 0.88) {
          if (u >= 0.34 || followFade * (u * 2.2) > bayer * 0.85) {
            slashBuf32[idx] = r >= rOuter - 2.6 || u > 0.83 ? pal.edgeWhite : edgeAccent;
            wroteAny = true;
            continue;
          }
        }

        // High-contrast crimson (or cyan) core ribbon stepping through 16 Bayer levels into wake
        const wakeRamp = clamp((u - 0.02) * 1.95, 0.05, 1.38) * followFade;
        const density = wakeRamp * (0.46 + 0.66 * v);
        if (density <= bayer * 0.94) continue;

        if (v >= 0.56 && density > bayer + 0.34) {
          slashBuf32[idx] = u > 0.74 && v > 0.82 ? edgeAccent : pal.coreHi;
        } else if (v >= 0.26 && density > bayer + 0.16) {
          slashBuf32[idx] = pal.coreMid;
        } else if (density > bayer + 0.05) {
          slashBuf32[idx] = pal.wakeDeep;
        } else {
          slashBuf32[idx] = pal.wakeInk;
        }
        wroteAny = true;
      }
    }

    if (!wroteAny) return;
    slashBufCtx.putImageData(
      slashImgData,
      0,
      0,
      minX,
      minY,
      maxX - minX + 1,
      maxY - minY + 1
    );

    const ox = Math.round(a.x) - SLASH_BUF_DIM;
    const oy = Math.round(a.y - 10) - SLASH_BUF_DIM;
    ctx.drawImage(slashBufCanvas, ox, oy, SLASH_BUF_DIM * 2, SLASH_BUF_DIM * 2);
  }

  function drawIaijutsuTrails() {
    for (let i = 0; i < state.iaijutsuTrails.length; i++) {
      const tr = state.iaijutsuTrails[i];
      if (!tr) continue;
      const prog = clamp(1 - tr.life / Math.max(0.01, tr.maxLife || 0.24), 0, 1);
      const fade = clamp(tr.life / Math.max(0.01, tr.maxLife || 0.24), 0, 1);
      const cosA = Math.cos(tr.angle);
      const sinA = Math.sin(tr.angle);
      const perpX = -sinA;
      const perpY = cosA;

      const x0 = tr.x0;
      const y0 = tr.y0 - 10;
      const x1 = tr.x1;
      const y1 = tr.y1 - 10;
      const segLen = Math.hypot(x1 - x0, y1 - y0);
      const isDashStrike = tr.kind === 'dash_strike';
      const railCol = tr.cyan ? '#7df4ff' : tr.cloakColor || '#ff4f6d';
      const midCol = tr.cyan ? '#2ab8d6' : '#e02443';
      const warmCol = tr.cyan ? '#ffffff' : '#fff2b8';

      if (isDashStrike) {
        // Piercing Lance-Wake: converging V-chevron spearhead ahead of blade + slipstream rails
        const tipX = x1 + cosA * 38;
        const tipY = y1 + sinA * 38;
        const tailLen = Math.min(72, segLen + 28);
        for (let s = 0; s <= tailLen; s += 3) {
          const u = s / Math.max(1, tailLen); // 0 at spear tip, 1 at tail
          const bayer = BAYER_4X4[((s & 6) << 1) + ((i + (s >> 1)) & 3)];
          if (fade * (1.15 - u * 0.75) <= bayer) continue;
          const bx = tipX - cosA * s;
          const by = tipY - sinA * s;
          const spread = Math.round(u * 13 * fade);

          ctx.fillStyle = u < 0.28 ? '#ffffff' : railCol;
          ctx.fillRect(
            Math.round((bx + perpX * spread) * 0.5) * 2,
            Math.round((by + perpY * spread) * 0.5) * 2,
            2,
            2
          );
          ctx.fillRect(
            Math.round((bx - perpX * spread) * 0.5) * 2,
            Math.round((by - perpY * spread) * 0.5) * 2,
            2,
            2
          );
          if (u < 0.75) {
            ctx.fillStyle = u < 0.42 ? '#ffffff' : warmCol;
            ctx.fillRect(Math.round(bx * 0.5) * 2, Math.round(by * 0.5) * 2, 2, 2);
          }
        }
        continue;
      }

      // Dimensional Charged Dash-Slash Beam: scales width & intensity with charge ratio (105px -> 310px)
      const ratio = clamp(Number(tr.ratio ?? 1), 0, 1);
      const maxRailSpan = lerp(4.8, 9.2, ratio);
      const drawLen = Math.max(18, segLen + 20);
      const tailTrim = prog > 0.35 ? ((prog - 0.35) / 0.65) * drawLen * 0.52 : 0;
      for (let s = tailTrim; s <= drawLen; s += 2) {
        const u = s / Math.max(1, drawLen);
        const px = x0 + cosA * s;
        const py = y0 + sinA * s;
        const bayer = BAYER_4X4[(((px >> 1) & 3) + (((py >> 1) & 3) << 2)) & 15];
        const env = Math.sin(clamp(u, 0.04, 0.96) * Math.PI);
        const railOff = Math.max(2, Math.round((maxRailSpan * env + 1.5) * (0.45 + 0.55 * fade)));

        if (fade * 1.18 > bayer) {
          ctx.fillStyle = u > 0.72 ? warmCol : railCol;
          ctx.fillRect(
            Math.round((px + perpX * railOff) * 0.5) * 2,
            Math.round((py + perpY * railOff) * 0.5) * 2,
            2,
            2
          );
          ctx.fillRect(
            Math.round((px - perpX * railOff) * 0.5) * 2,
            Math.round((py - perpY * railOff) * 0.5) * 2,
            2,
            2
          );
        }

        if (prog < 0.52 && ((Math.round(s) % 20) === 0) && env > 0.28) {
          // Perpendicular dimensional speed-ribs
          ctx.fillStyle = midCol;
          const ribSpan = railOff + 4;
          for (let r = -ribSpan; r <= ribSpan; r += 2) {
            ctx.fillRect(
              Math.round((px + perpX * r) * 0.5) * 2,
              Math.round((py + perpY * r) * 0.5) * 2,
              2,
              2
            );
          }
        }

        // Blazing bone-white central dimensional cut seam
        if (fade > 0.16 && (fade > 0.42 || fade * 1.45 > bayer)) {
          ctx.fillStyle = prog < 0.45 || u > 0.65 ? '#ffffff' : warmCol;
          ctx.fillRect(Math.round(px * 0.5) * 2, Math.round(py * 0.5) * 2, 2, 2);
        }
      }

      // Leading 4-point dimensional star-glint at Flash-Cut apex
      if (prog < 0.58) {
        const sx = Math.round((x0 + cosA * drawLen) * 0.5) * 2;
        const sy = Math.round((y0 + sinA * drawLen) * 0.5) * 2;
        const arm = Math.round(10 * fade);
        ctx.fillStyle = railCol;
        ctx.fillRect(sx - arm - 2, sy, (arm + 2) * 2, 2);
        ctx.fillRect(sx, sy - arm - 2, 2, (arm + 2) * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(sx - arm + 2, sy, Math.max(2, (arm - 2) * 2), 2);
        ctx.fillRect(sx, sy - arm + 2, 2, Math.max(2, (arm - 2) * 2));
      }
    }
  }

  function drawCutStreaks() {
    for (let i = 0; i < state.cutStreaks.length; i++) {
      const cs = state.cutStreaks[i];
      if (!cs) continue;
      const prog = clamp(1 - cs.life / Math.max(0.01, cs.maxLife || 0.13), 0, 1);
      const cosA = Math.cos(cs.angle);
      const sinA = Math.sin(cs.angle);
      const perpX = -sinA;
      const perpY = cosA;

      const sweepIn = clamp(prog / 0.28, 0, 1);
      const fadeOut = clamp((1 - prog) / 0.55, 0, 1);
      const halfSpan = cs.halfLen * (0.45 + 0.55 * sweepIn);
      const startS = -halfSpan * (prog > 0.45 ? 1 - (prog - 0.45) * 1.1 : 1);
      const endS = halfSpan;

      // Accent crimson/cyan/gold halo pixels along cut scar
      ctx.fillStyle = cs.accent || '#ff4f6d';
      for (let s = startS; s <= endS; s += 2) {
        const normS = Math.abs(s) / Math.max(1, halfSpan);
        if (normS > 0.88) continue;
        const px = Math.round((cs.x + cosA * s) * 0.5) * 2;
        const py = Math.round((cs.y + sinA * s) * 0.5) * 2;
        if (prog < 0.55 && normS < 0.42) {
          ctx.fillRect(
            Math.round((px + perpX * 2) * 0.5) * 2,
            Math.round((py + perpY * 2) * 0.5) * 2,
            2,
            2
          );
          ctx.fillRect(
            Math.round((px - perpX * 2) * 0.5) * 2,
            Math.round((py - perpY * 2) * 0.5) * 2,
            2,
            2
          );
        } else {
          ctx.fillRect(px, py, 2, 2);
        }
      }

      // Razor bone-white core scar + perpendicular impact cross-glint
      if (fadeOut > 0.15) {
        ctx.fillStyle = '#ffffff';
        const coreHalf = halfSpan * fadeOut;
        for (let s = -coreHalf; s <= coreHalf; s += 2) {
          const px = Math.round((cs.x + cosA * s) * 0.5) * 2;
          const py = Math.round((cs.y + sinA * s) * 0.5) * 2;
          ctx.fillRect(px, py, 2, 2);
        }
        if (prog < 0.42) {
          const crossSpan = cs.heavy ? 8 : 6;
          for (let c = -crossSpan; c <= crossSpan; c += 2) {
            const qx = Math.round((cs.x + perpX * c) * 0.5) * 2;
            const qy = Math.round((cs.y + perpY * c) * 0.5) * 2;
            ctx.fillRect(qx, qy, 2, 2);
          }
        }
      }
    }
  }

  // Co-op identity marker scale, in device pixels.
  // SanctumPixel is an 8px-grid font, so the em size is snapped to a multiple of 8 device px
  // (each font pixel = an integer number of device pixels) to stay crisp at every DPR.
  // Dedicated 2D overlay above the WebGL post-FX canvas (which hides #game-canvas),
  // so co-op identity markers render at native device resolution and stay crisp.
  let identityCanvas = null;
  let identityCtx = null;
  function getIdentityOverlayCtx() {
    if (!identityCanvas) {
      identityCanvas = document.createElement('canvas');
      identityCanvas.id = 'identity-canvas';
      identityCanvas.setAttribute('aria-hidden', 'true');
      identityCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3;image-rendering:pixelated;';
      canvas.parentElement.insertBefore(identityCanvas, canvas.nextSibling);
      identityCtx = identityCanvas.getContext('2d');
    }
    if (identityCanvas.width !== canvas.width || identityCanvas.height !== canvas.height) {
      identityCanvas.width = canvas.width;
      identityCanvas.height = canvas.height;
    }
    identityCtx.setTransform(1, 0, 0, 1, 0, 0);
    identityCtx.clearRect(0, 0, identityCanvas.width, identityCanvas.height);
    return identityCtx;
  }

  function getCoopMarkerMetrics() {
    const dpr = state.dpr || 1;
    const vp = getFairViewportScreenRect();
    const uiScale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-scale')) || 1;
    // viewScale is device px per world px; normalise by DPR so it describes on-screen zoom.
    const zoom = vp.viewScale / dpr;
    const cssPx = Math.max(8, 8 * uiScale * Math.max(1, zoom));
    const fontPx = Math.max(8, Math.round((cssPx * dpr) / 8) * 8);
    return { dpr, vp, fontPx, u: fontPx / 8, uiScale, zoom };
  }

  function drawPixelTextOutlined(text, x, y, fontPx, color, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = fontPx + 'px "SanctumPixel", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const o = Math.max(1, Math.round(fontPx / 8));
    ctx.fillStyle = '#09070b';
    ctx.fillText(text, x - o, y);
    ctx.fillText(text, x + o, y);
    ctx.fillText(text, x, y - o);
    ctx.fillText(text, x, y + o);
    ctx.fillText(text, x - o, y + o);
    ctx.fillText(text, x + o, y + o);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  // Small pixel skull marking a downed player's overhead tag.
  const IDENTITY_DOWNED_SKULL = [
    '.#####.',
    '#######',
    '#..#..#',
    '#..#..#',
    '###.###',
    '.##.##.',
    '.##.##.'
  ];
  const identityTagOffsets = new Map();
  let identityLastFrameAt = 0;

  function identityRectsOverlap(a, b, pad = 0) {
    return a.l < b.r + pad && a.r > b.l - pad && a.t < b.b + pad && a.b > b.t - pad;
  }

  function findIdentityTagOffset(marker, obstacles, pad) {
    const r = marker.rect;
    const shifted = (dx, dy) => ({ l: r.l + dx, r: r.r + dx, t: r.t + dy, b: r.b + dy });
    const onScreen = r.r > 0 && r.l < identityCanvas.width && r.b > 0 && r.t < identityCanvas.height;
    const fits = (dx, dy, p) => {
      const s = shifted(dx, dy);
      if (obstacles.some((o) => identityRectsOverlap(s, o, p))) return false;
      if (onScreen && (dx !== 0 || dy !== 0)) {
        if (s.l < Math.min(0, r.l) || s.r > Math.max(identityCanvas.width, r.r)) return false;
        if (s.t < Math.min(0, r.t) || s.b > Math.max(identityCanvas.height, r.b)) return false;
      }
      return true;
    };
    if (fits(0, 0, pad)) return { dx: 0, dy: 0 };

    const xs = [0];
    const ys = [0];
    for (const o of obstacles) {
      ys.push(Math.floor(o.t - pad - r.b), Math.ceil(o.b + pad - r.t));
      xs.push(Math.floor(o.l - pad - r.r), Math.ceil(o.r + pad - r.l));
    }
    // Stack upward so tags stay above the characters. Near the top edge, shift sideways.
    const candidates = [];
    for (const dy of ys) {
      if (dy < 0) candidates.push({ dx: 0, dy });
    }
    for (const dx of xs) {
      if (dx !== 0) candidates.push({ dx, dy: 0 });
    }
    for (const dx of xs) {
      if (dx === 0) continue;
      for (const dy of ys) {
        if (dy < 0) candidates.push({ dx, dy });
      }
    }
    for (const dy of ys) {
      if (dy > 0) candidates.push({ dx: 0, dy });
    }
    const cost = (c) => {
      if (c.dx === 0 && c.dy < 0) return -c.dy;
      if (c.dy === 0) return 10000 + Math.abs(c.dx);
      if (c.dy < 0) return 20000 + Math.abs(c.dx) + Math.abs(c.dy);
      return 30000 + c.dy;
    };
    candidates.sort((a, b) => cost(a) - cost(b));
    for (const c of candidates) {
      if (fits(c.dx, c.dy, pad)) return c;
    }
    for (const c of candidates) {
      if (fits(c.dx, c.dy, 0)) return c;
    }
    return { dx: 0, dy: 0 };
  }

  // Screen-space (device pixel) co-op identity markers, hidden in solo play.
  function syncSelfHpFrameTint() {
    const track = document.getElementById('hp-track');
    if (!track) return;
    const coop = Boolean(net.active || state.players.length > 1) && state.mode === 'playing';
    if (!coop || !player) {
      track.style.removeProperty('--self-slot-color');
      track.classList.remove('coop-self-tint');
      return;
    }
    const slot = ((Math.trunc(Number(player.slot) || 0) % 4) + 4) % 4;
    const color = player.paletteColor || getPaletteForSlot(slot).color;
    track.style.setProperty('--self-slot-color', color);
    track.classList.add('coop-self-tint');
  }

  function drawPlayerHealthBars(m, showCoop) {
    const dpr = m.dpr || 1;
    const viewScale = m.vp?.viewScale || state.viewScale || dpr;
    const cssScale = viewScale / dpr;
    const p = Math.max(1, Math.round(dpr));
    const u = m.u || p;

    // Draw teammates first, then self last so self's bar stays sharp on top if characters cross
    const drawOrder = [];
    for (let i = 0; i < state.players.length; i++) {
      const pl = state.players[i];
      if (!pl || pl.connected === false || pl.downed || pl.hp <= 0) continue;
      if (pl !== player) drawOrder.push(pl);
    }
    if (player && !player.downed && player.hp > 0 && player.connected !== false) {
      drawOrder.push(player);
    }

    for (let i = 0; i < drawOrder.length; i++) {
      const pl = drawOrder[i];
      const isSelf = pl === player;
      const slot = ((Math.trunc(Number(pl.slot) || 0) % 4) + 4) % 4;
      const palColor = pl.paletteColor || getPaletteForSlot(slot).color;
      const maxHp = Math.max(1, Number(pl.maxHp) || 100);
      const hp = clamp(Number(pl.hp) || 0, 0, maxHp);
      const hpFrac = hp / maxHp;
      const trail = clamp(Math.max(Number(pl.hpTrail) || 0, hp), 0, maxHp);
      const trailFrac = trail / maxHp;
      const isCrit = hpFrac <= 0.3;

      const barW = (isSelf
        ? Math.round(clamp(38 * cssScale, 26, 44))
        : Math.round(clamp(32 * cssScale, 22, 36))) * p;
      const barH = (isSelf
        ? Math.round(clamp(5 * cssScale, 3, 5))
        : Math.round(clamp(4 * cssScale, 3, 4))) * p;

      const anchor = worldToScreen(pl.x, pl.y + 16);
      const bx = Math.round(anchor.x - barW * 0.5);
      let by = Math.round(anchor.y);
      if (showCoop && isSelf) {
        const foot = worldToScreen(pl.x, pl.y + 8);
        const rx = Math.max(u * 6, Math.round(20 * viewScale));
        const ry = Math.max(u * 2, Math.round(rx * 0.42));
        const t = Math.max(1, Math.round(u * 0.75));
        by = Math.max(by, Math.round(foot.y) + ry + t + p * 2);
      }

      ctx.save();
      ctx.globalAlpha = showCoop && !isSelf ? 0.88 : 1;

      // Outer dark pixel outline + 1px bottom drop shadow matching HUD .px-bar
      ctx.fillStyle = '#050308';
      ctx.fillRect(bx - p * 2, by - p * 2, barW + p * 4, barH + p * 5);

      // In co-op, self gets flanking slot-colored pixel pips so self is instantly yours
      if (showCoop && isSelf) {
        ctx.fillStyle = '#050308';
        ctx.fillRect(bx - p * 4, by - p, p * 2, barH + p * 2);
        ctx.fillRect(bx + barW + p * 2, by - p, p * 2, barH + p * 2);
        ctx.fillStyle = palColor;
        ctx.fillRect(bx - p * 3, by, p, barH);
        ctx.fillRect(bx + barW + p * 2, by, p, barH);
      }

      // Inner frame border matching HUD Vitality / steel palette
      ctx.fillStyle = isSelf
        ? (isCrit ? '#ff4f6d' : showCoop ? '#f2eadf' : '#a8243f')
        : '#585058';
      ctx.fillRect(bx - p, by - p, barW + p * 2, barH + p * 2);

      // Dark void track
      ctx.fillStyle = '#0b0710';
      ctx.fillRect(bx, by, barW, barH);

      // White hit-trail matching .hp-trail-fill
      if (trailFrac > hpFrac) {
        const trailW = Math.min(barW, Math.max(p, Math.round(barW * trailFrac)));
        ctx.fillStyle = '#fff4e8';
        ctx.fillRect(bx, by, trailW, barH);
      }

      // Live HP fill matching gritty HUD .hp-main-fill (self) / cloak slot color (teammates)
      if (hpFrac > 0) {
        const fillW = Math.min(barW, Math.max(p, Math.round(barW * hpFrac)));
        if (isSelf) {
          ctx.fillStyle = '#e02443';
          ctx.fillRect(bx, by, fillW, barH);
          if (barH >= p * 2) {
            ctx.fillStyle = '#ff4f6d';
            ctx.fillRect(bx, by, fillW, p);
          }
          if (barH >= p * 3) {
            ctx.fillStyle = '#700d20';
            ctx.fillRect(bx, by + barH - p, fillW, p);
          }
        } else {
          ctx.fillStyle = palColor;
          ctx.fillRect(bx, by, fillW, barH);
          if (barH >= p * 3) {
            ctx.fillStyle = 'rgba(5, 3, 8, 0.35)';
            ctx.fillRect(bx, by + barH - p, fillW, p);
          }
        }
      }

      // 20-HP gritty pixel segment ticks matching #hp-segments
      const segCount = Math.min(8, Math.floor(maxHp / 20));
      if (segCount > 1) {
        ctx.fillStyle = 'rgba(6, 3, 10, 0.82)';
        for (let s = 1; s < segCount; s++) {
          const sx = bx + Math.round((barW * (s * 20)) / maxHp);
          if (sx > bx && sx < bx + barW - p) {
            ctx.fillRect(sx, by, p, barH);
          }
        }
      }

      // Small gritty pixel status indicators directly under the player HP bar (Slow = Purple, Poison = Green)
      const hasSlow = (pl.slowTimer || 0) > 0;
      const hasPoison = (pl.poisonTimer || 0) > 0;
      if (hasSlow || hasPoison) {
        const unit = Math.max(p, Math.round(clamp(cssScale, 1, 2) * p));
        const iconW = 7 * unit;
        const iconH = 7 * unit;
        const miniBarW = 14 * unit;
        const badgeW = iconW + unit + miniBarW;
        const gap = 3 * unit;
        const totalW = hasSlow && hasPoison ? badgeW * 2 + gap : badgeW;
        let curX = Math.round(anchor.x - totalW * 0.5);
        const curY = by + barH + p * 4;

        if (hasSlow) {
          const frac = clamp((pl.slowTimer || 0) / Math.max(0.1, pl.slowMaxTimer || STATUS_EFFECT_CONFIG.slow.duration), 0, 1);
          // 7x7 gritty purple shackle/chevron-down icon
          ctx.fillStyle = '#050308';
          ctx.fillRect(curX - p, curY - p, iconW + p * 2, iconH + p * 2);
          ctx.fillStyle = '#200a38';
          ctx.fillRect(curX, curY, iconW, iconH);
          ctx.fillStyle = '#8a4cd8';
          ctx.fillRect(curX + unit, curY + unit, 5 * unit, 2 * unit);
          ctx.fillStyle = '#c79bff';
          ctx.fillRect(curX + unit, curY + 2 * unit, 5 * unit, unit);
          ctx.fillRect(curX + 2 * unit, curY + 3 * unit, 3 * unit, unit);
          ctx.fillStyle = '#f4e6ff';
          ctx.fillRect(curX + 3 * unit, curY + 4 * unit, unit, 2 * unit);
          // Stepped purple timer bar
          const mbX = curX + iconW + unit;
          const mbY = curY + 2 * unit;
          const mbH = 3 * unit;
          ctx.fillStyle = '#050308';
          ctx.fillRect(mbX - p, mbY - p, miniBarW + p * 2, mbH + p * 2);
          ctx.fillStyle = '#180a26';
          ctx.fillRect(mbX, mbY, miniBarW, mbH);
          const fw = Math.max(unit, Math.round(miniBarW * frac));
          ctx.fillStyle = '#8a4cd8';
          ctx.fillRect(mbX, mbY, fw, mbH);
          ctx.fillStyle = '#c79bff';
          ctx.fillRect(mbX, mbY, fw, unit);
          curX += badgeW + gap;
        }

        if (hasPoison) {
          const frac = clamp((pl.poisonTimer || 0) / Math.max(0.1, pl.poisonMaxTimer || STATUS_EFFECT_CONFIG.poison.duration), 0, 1);
          // 7x7 gritty green venom droplet icon
          ctx.fillStyle = '#050308';
          ctx.fillRect(curX - p, curY - p, iconW + p * 2, iconH + p * 2);
          ctx.fillStyle = '#0e2812';
          ctx.fillRect(curX, curY, iconW, iconH);
          ctx.fillStyle = '#3ea83a';
          ctx.fillRect(curX + 2 * unit, curY + 2 * unit, 3 * unit, 4 * unit);
          ctx.fillRect(curX + unit, curY + 3 * unit, 5 * unit, 2 * unit);
          ctx.fillStyle = '#7ae858';
          ctx.fillRect(curX + 3 * unit, curY + unit, unit, 4 * unit);
          ctx.fillRect(curX + 2 * unit, curY + 3 * unit, 3 * unit, 2 * unit);
          ctx.fillStyle = '#e6ffd8';
          ctx.fillRect(curX + 2 * unit, curY + 3 * unit, unit, unit);
          // Stepped green timer bar
          const mbX = curX + iconW + unit;
          const mbY = curY + 2 * unit;
          const mbH = 3 * unit;
          ctx.fillStyle = '#050308';
          ctx.fillRect(mbX - p, mbY - p, miniBarW + p * 2, mbH + p * 2);
          ctx.fillStyle = '#0b1c0e';
          ctx.fillRect(mbX, mbY, miniBarW, mbH);
          const fw = Math.max(unit, Math.round(miniBarW * frac));
          ctx.fillStyle = '#3ea83a';
          ctx.fillRect(mbX, mbY, fw, mbH);
          ctx.fillStyle = '#7ae858';
          ctx.fillRect(mbX, mbY, fw, unit);
        }
      }

      ctx.restore();
    }
  }

  function drawCoopIdentityMarkers() {
    syncSelfHpFrameTint();
    const prev = ctx;
    ctx = getIdentityOverlayCtx();
    const inArena = state.mode === 'playing' || state.mode === 'paused';
    const showCoop = Boolean(net.active || state.players.length > 1);
    if (!inArena) {
      if (state.mode === 'title' || state.mode === 'entering' || !net.active) identityTagOffsets.clear();
      ctx = prev;
      return;
    }
    const m = getCoopMarkerMetrics();
    const u = m.u;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;

    // Minimal gritty pixel health bar under every living player (solo & co-op)
    drawPlayerHealthBars(m, showCoop);

    if (!showCoop || state.mode !== 'playing') {
      if (!net.active) identityTagOffsets.clear();
      ctx.restore();
      ctx = prev;
      return;
    }
    const now = performance.now();
    const elapsed = identityLastFrameAt ? Math.min(0.1, Math.max(0, (now - identityLastFrameAt) / 1000)) : 0;
    identityLastFrameAt = now;

    const markers = [];
    for (let i = 0; i < state.players.length; i++) {
      const pl = state.players[i];
      if (!pl || pl.connected === false) continue;
      const slot = ((Math.trunc(Number(pl.slot) || 0) % 4) + 4) % 4;
      const downed = Boolean(pl.downed || pl.hp <= 0);
      const palColor = pl.paletteColor || getPaletteForSlot(slot).color;
      const color = downed ? '#a39ba3' : palColor;
      const isSelf = pl === player;

      if (isSelf && !downed) {
        // Foot ring: stepped pixel ellipse in the slot colour with a dark outline.
        const foot = worldToScreen(pl.x, pl.y + 8);
        const fx = Math.round(foot.x);
        const fy = Math.round(foot.y);
        const rx = Math.max(u * 6, Math.round(20 * (state.viewScale || 1)));
        const ry = Math.max(u * 2, Math.round(rx * 0.42));
        const t = Math.max(1, Math.round(u * 0.75));
        ctx.save();
        ctx.globalAlpha = 1;
        for (let pass = 0; pass < 2; pass++) {
          ctx.fillStyle = pass === 0 ? '#09070b' : palColor;
          const grow = pass === 0 ? t : 0;
          const sz = pass === 0 ? t * 2 : t;
          for (let k = 0; k < 32; k++) {
            const a = (k / 32) * TAU;
            const px = Math.round(fx + Math.cos(a) * (rx + grow));
            const py = Math.round(fy + Math.sin(a) * (ry + grow));
            ctx.fillRect(px - Math.floor(sz / 2), py - Math.floor(sz / 2), sz, sz);
          }
        }
        ctx.restore();
      }

      let text = '';
      let alpha = 1;
      let fontPx = m.fontPx;
      let x = 0;
      let baseline = 0;
      let chevronY = 0;
      if (isSelf) {
        const head = worldToScreen(pl.x, pl.y - 46);
        const bob = downed || userSettings.reduceMotion ? 0 : Math.round(Math.sin(state.time * 4.2) * u * 1.4);
        x = Math.round(head.x);
        chevronY = Math.round(head.y) + bob - u * 7;
        baseline = chevronY - u * 3;
        if (downed) {
          text = 'YOU';
          alpha = 0.9;
        } else if ((state.youTagTimer || 0) > 0) {
          text = 'YOU';
          alpha = clamp(state.youTagTimer / 0.45, 0, 1);
        }
      } else {
        const callsign = pl.callsign || pl.name || '';
        text = callsign && callsign !== 'WANDERER' ? callsign : ('P' + (slot + 1));
        const head = worldToScreen(pl.x, pl.y - 52);
        x = Math.round(head.x);
        baseline = Math.round(head.y);
        // Teammate tag: one font-pixel smaller than your own, and dimmer.
        const minFont = Math.max(8, Math.round((8 * m.dpr) / 8) * 8);
        fontPx = Math.max(minFont, m.fontPx - 8);
        alpha = 0.78;
      }

      const unit = fontPx / 8;
      const outline = Math.max(1, Math.round(unit));
      let textX = x;
      let skullX = 0;
      let skullY = 0;
      let rect = null;
      if (text) {
        ctx.font = fontPx + 'px "SanctumPixel", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        const tm = ctx.measureText(text);
        const half = tm.width / 2;
        const ascent = tm.actualBoundingBoxAscent > 0 ? tm.actualBoundingBoxAscent : fontPx;
        const descent = tm.actualBoundingBoxDescent > 0 ? tm.actualBoundingBoxDescent : 0;
        textX = x;
        skullX = 0;
        if (downed) {
          // Skull and tag form one centred group.
          const skullSpan = Math.round(9 * unit);
          textX = Math.round(x + skullSpan / 2);
          skullX = Math.round(x - (tm.width + skullSpan) / 2);
          skullY = Math.round(baseline - ascent);
        }
        rect = {
          l: textX - Math.max(half, tm.actualBoundingBoxLeft || 0) - outline,
          r: textX + Math.max(half, tm.actualBoundingBoxRight || 0) + outline + 1,
          t: baseline - ascent - outline,
          b: baseline + descent + outline + 1
        };
        if (downed) {
          rect.l = Math.min(rect.l, skullX - outline);
          rect.t = Math.min(rect.t, skullY - outline);
          rect.b = Math.max(rect.b, skullY + Math.round(7 * unit) + outline);
        }
      }
      if (isSelf) {
        // Include the chevron's full bob so its movement doesn't make stacked tags jitter.
        const baseChev = Math.round(worldToScreen(pl.x, pl.y - 46).y) - u * 7;
        const bobRange = downed ? 0 : u;
        const c = {
          l: x - u * 5,
          r: x + u * 5,
          t: baseChev - u - bobRange,
          b: baseChev + u * 8 + bobRange
        };
        if (rect) {
          rect.l = Math.min(rect.l, c.l);
          rect.r = Math.max(rect.r, c.r);
          rect.t = Math.min(rect.t, baseChev - u * 3 - fontPx - outline - bobRange, c.t);
          rect.b = Math.max(rect.b, c.b);
        } else {
          rect = c;
        }
      }
      markers.push({ pl, slot, isSelf, downed, color, text, alpha, fontPx, unit, outline, x, textX, baseline, chevronY, skullX, skullY, rect });
    }

    // Local player keeps its position; teammate tags stack above or shift aside, in stable slot order.
    markers.sort((a, b) => (a.isSelf === b.isSelf ? a.slot - b.slot : a.isSelf ? -1 : 1));
    for (const pl of identityTagOffsets.keys()) {
      if (!markers.some((mk) => mk.pl === pl)) identityTagOffsets.delete(pl);
    }
    const pad = Math.max(1, Math.round(2 * m.dpr));
    const placed = [];
    const blend = userSettings.reduceMotion ? 1 : 1 - Math.exp(-elapsed * 18);
    const moveRect = (r, dx, dy) => ({ l: r.l + dx, r: r.r + dx, t: r.t + dy, b: r.b + dy });

    for (const mk of markers) {
      const saved = identityTagOffsets.get(mk.pl);
      // A little extra clearance before returning home prevents flicker at the edge.
      const wasDisplaced = saved && (saved.target.dx !== 0 || saved.target.dy !== 0);
      const target = mk.isSelf
        ? { dx: 0, dy: 0 }
        : findIdentityTagOffset(mk, placed, wasDisplaced ? Math.ceil(pad * 1.5) : pad);
      placed.push(moveRect(mk.rect, target.dx, target.dy));

      let cur;
      if (!saved || mk.isSelf) {
        cur = { dx: target.dx, dy: target.dy };
      } else {
        cur = {
          dx: saved.dx + (target.dx - saved.dx) * blend,
          dy: saved.dy + (target.dy - saved.dy) * blend
        };
      }
      if (Math.abs(cur.dx - target.dx) < 0.5) cur.dx = target.dx;
      if (Math.abs(cur.dy - target.dy) < 0.5) cur.dy = target.dy;
      identityTagOffsets.set(mk.pl, { dx: cur.dx, dy: cur.dy, target });
      mk.dx = Math.round(cur.dx);
      mk.dy = Math.round(cur.dy);
    }

    for (const mk of markers) {
      const dx = mk.dx;
      const dy = mk.dy;
      if (mk.isSelf) {
        // Chevron above the head, bobbing, slot colour with dark outline.
        const cx = mk.x + dx;
        const cy = mk.chevronY + dy;
        ctx.save();
        ctx.globalAlpha = mk.downed ? 0.8 : 1;
        const cu = Math.max(1, Math.round(u * 1.45));
        ctx.fillStyle = '#09070b';
        ctx.fillRect(cx - cu * 5, cy - cu, cu * 10, cu * 3);
        ctx.fillRect(cx - cu * 4, cy + cu * 2, cu * 8, cu * 2);
        ctx.fillRect(cx - cu * 3, cy + cu * 4, cu * 6, cu * 2);
        ctx.fillRect(cx - cu * 2, cy + cu * 6, cu * 4, cu * 2);
        ctx.fillStyle = mk.color;
        ctx.fillRect(cx - cu * 4, cy, cu * 8, cu * 2);
        ctx.fillRect(cx - cu * 3, cy + cu * 2, cu * 6, cu * 2);
        ctx.fillRect(cx - cu * 2, cy + cu * 4, cu * 4, cu * 2);
        ctx.fillRect(cx - cu, cy + cu * 6, cu * 2, cu);
        ctx.restore();
      }
      if (mk.text) {
        drawPixelTextOutlined(mk.text, mk.textX + dx, mk.baseline + dy, mk.fontPx, mk.color, mk.alpha);
      }
      if (mk.downed) {
        ctx.save();
        ctx.globalAlpha = mk.alpha;
        for (let pass = 0; pass < 2; pass++) {
          ctx.fillStyle = pass === 0 ? '#09070b' : mk.color;
          const o = pass === 0 ? mk.outline : 0;
          for (let row = 0; row < IDENTITY_DOWNED_SKULL.length; row++) {
            const line = IDENTITY_DOWNED_SKULL[row];
            for (let col = 0; col < line.length; col++) {
              if (line[col] !== '#') continue;
              const x0 = mk.skullX + dx + Math.round(col * mk.unit);
              const y0 = mk.skullY + dy + Math.round(row * mk.unit);
              const x1 = mk.skullX + dx + Math.round((col + 1) * mk.unit);
              const y1 = mk.skullY + dy + Math.round((row + 1) * mk.unit);
              ctx.fillRect(x0 - o, y0 - o, x1 - x0 + o * 2, y1 - y0 + o * 2);
            }
          }
        }
        ctx.restore();
      }
    }
    ctx.restore();
    ctx = prev;
  }

  function drawOffscreenTeammateArrows() {
    if (state.mode !== 'playing') return;
    if (!(net.active || state.players.length > 1)) return;
    const prevCtx = ctx;
    ctx = identityCtx || screenCtx2d;
    const vp = getFairViewportScreenRect();
    const dpr = state.dpr || 1;
    const pad = Math.round(24 * dpr);
    const minX = vp.left + pad;
    const maxX = vp.right - pad;
    const minY = vp.top + pad;
    const maxY = vp.bottom - pad;
    const cx = vp.centerX;
    const cy = vp.centerY;
    ctx.save();
    for (let i = 0; i < state.players.length; i++) {
      const pl = state.players[i];
      if (!pl || pl === player || pl.connected === false) continue;
      const sc = worldToScreen(pl.x, pl.y);
      if (sc.x >= minX && sc.x <= maxX && sc.y >= minY && sc.y <= maxY) continue;
      const slot = ((Math.trunc(Number(pl.slot) || 0) % 4) + 4) % 4;
      const palColor = pl.paletteColor || getPaletteForSlot(slot).color;
      const dx = sc.x - cx;
      const dy = sc.y - cy;
      const ang = Math.atan2(dy, dx);
      const tX = dx !== 0 ? ((dx > 0 ? maxX : minX) - cx) / dx : Infinity;
      const tY = dy !== 0 ? ((dy > 0 ? maxY : minY) - cy) / dy : Infinity;
      const tEdge = Math.min(Math.abs(tX), Math.abs(tY));
      const ex = Math.round(clamp(cx + dx * tEdge, minX, maxX));
      const ey = Math.round(clamp(cy + dy * tEdge, minY, maxY));
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(ang);
      const u = Math.max(2, Math.round(2 * dpr));
      ctx.fillStyle = '#09070b';
      ctx.fillRect(-u * 4, -u * 3, u * 6, u * 6);
      ctx.fillRect(u * 2, -u * 2, u * 3, u * 4);
      ctx.fillStyle = palColor;
      ctx.fillRect(-u * 3, -u * 2, u * 5, u * 4);
      ctx.fillRect(u * 2, -u, u * 2, u * 2);
      ctx.restore();
      const tag = pl.callsign && pl.callsign !== 'WANDERER' ? pl.callsign.slice(0, 6) : ('P' + (slot + 1));
      ctx.font = getCoopMarkerMetrics().fontPx + 'px "SanctumPixel", monospace';
      ctx.textAlign = 'center';
      const lx = clamp(ex, minX + 18 * dpr, maxX - 18 * dpr);
      const ly = ey + (dy > 0 ? -10 * dpr : 16 * dpr);
      ctx.fillStyle = '#09070b';
      ctx.fillText(tag, lx + dpr, ly + dpr);
      ctx.fillStyle = palColor;
      ctx.fillText(tag, lx, ly);
    }
    ctx.restore();
    ctx = prevCtx;
  }

  function renderArena() {
    const vp = getFairViewportScreenRect();
    state.viewScale = vp.viewScale;
    const useGlScene = Boolean(postFx && postFx.active);

    if (useGlScene) {
      if (arenaSceneCanvas.width !== ARENA.w || arenaSceneCanvas.height !== ARENA.h) {
        arenaSceneCanvas.width = ARENA.w;
        arenaSceneCanvas.height = ARENA.h;
      }
      ctx = arenaSceneCtx;
      ctx.imageSmoothingEnabled = false;
      ctx.save();
    } else {
      ctx = screenCtx2d;
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = '#08050c';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const shakePad = Math.ceil(8 * vp.viewScale);
      ctx.save();
      ctx.beginPath();
      ctx.rect(
        Math.max(0, vp.left - shakePad),
        Math.max(0, vp.top - shakePad),
        Math.min(canvas.width, vp.width + shakePad * 2),
        Math.min(canvas.height, vp.height + shakePad * 2)
      );
      ctx.clip();

      ctx.translate(Math.round(vp.centerX), Math.round(vp.centerY));
      ctx.scale(vp.viewScale, vp.viewScale);
      ctx.translate(-Math.round(state.camX) + Math.round(state.shakeX), -Math.round(state.camY) + Math.round(state.shakeY));
    }

    // 1. Pixel stone floor
    ctx.drawImage(floorCanvas, 0, 0);

    // 1b. Wave 1 Arena Floor Sigil Wake Pulse (0.00s–0.36s scaled outward from player)
    if (state.hudIntro && state.hudIntro.active && state.mode === 'playing') {
      const hi = state.hudIntro;
      const scale = hi.duration / 0.80;
      const sigilDur = 0.36 * scale;
      if (hi.elapsed <= sigilDur) {
        const p = clamp(hi.elapsed / sigilDur, 0, 1);
        const ease = 1 - Math.pow(1 - p, 3);
        const alpha = clamp(1 - Math.pow(p, 1.75), 0, 1);
        const ox = Math.round(hi.sigilOriginX);
        const oy = Math.round(hi.sigilOriginY);
        const outerR = Math.round(lerp(18, 280, ease));
        const innerR = Math.round(lerp(10, 175, ease));

        ctx.save();
        ctx.translate(ox, oy);

        // Soft crimson floor illumination ring
        ctx.fillStyle = `rgba(224, 36, 67, ${(0.12 * alpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(0, 0, outerR, 0, TAU);
        ctx.fill();

        // Crisp outer crimson Sanctum wake ring
        ctx.strokeStyle = `rgba(255, 79, 109, ${(0.88 * alpha).toFixed(3)})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, outerR, 0, TAU);
        ctx.stroke();

        // Inner golden-bone sigil ring + 4 cardinal ritual ticks
        ctx.strokeStyle = `rgba(244, 204, 122, ${(0.65 * alpha).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, innerR, 0, TAU);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.strokeStyle = `rgba(255, 224, 232, ${(0.72 * alpha).toFixed(3)})`;
        ctx.lineWidth = 2;
        for (let k = 0; k < 4; k++) {
          const ang = (k * Math.PI) / 2 + ease * 0.25;
          const r0 = Math.max(8, innerR - 14);
          const r1 = outerR + 10;
          ctx.beginPath();
          ctx.moveTo(Math.round(Math.cos(ang) * r0), Math.round(Math.sin(ang) * r0));
          ctx.lineTo(Math.round(Math.cos(ang) * r1), Math.round(Math.sin(ang) * r1));
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 1b. Projectile impact floor scorch decals
    updateAndDrawProjectileDecals(ctx, state, 0);

    // 2. Smoldering ember zones (crisp pixel perimeter + flickering coals)
    for (const hz of state.hazardZones) {
      drawPixelEmberZone(ctx, hz, state.time);
    }

    // 2b. Pulsing Ground Spawn Rifts (0.40s reinforcement portals)
    drawSpawnRifts();

    // 3. Strength-Coded Ground Attack Telegraphs
    drawAllTelegraphs();

    // 4. Crisp Shockwave Rings
    for (const sw of state.shockwaves) {
      const alpha = clamp(sw.life / sw.maxLife, 0, 1);
      ctx.save();
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = alpha * 0.9;
      ctx.lineWidth = sw.width || 2;
      ctx.beginPath();
      ctx.arc(Math.round(sw.x), Math.round(sw.y), Math.round(sw.curR || sw.r), 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Shadow-Blink Trails & Dash After-Images
    for (const bt of state.blinkTrails) {
      const a = clamp(bt.life / bt.maxLife, 0, 1);
      ctx.save();
      ctx.strokeStyle = `rgba(216, 202, 210, ${a * 0.65})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(Math.round(bt.x0), Math.round(bt.y0));
      ctx.lineTo(Math.round(bt.x1), Math.round(bt.y1));
      ctx.stroke();
      ctx.restore();
    }

    for (const ai of state.afterImages) {
      const alpha = (ai.life / ai.maxLife) * 0.55;
      drawAnchoredSprite(ai.spr, ai.x, ai.y + 8, 2, ai.facing, alpha);
    }

    // 6. Rare Battlefield Pickups (Weapons & Boons)
    for (const p of state.pickups) {
      drawPickup(p);
    }

    // 7. Depth-Sorted Pillars, Co-op Players[], and Enemies (Zero-Allocation Pooled Sort)
    renderListActive.length = 0;
    let poolIdx = 0;
    const pushRenderItem = (sortY, kind, obj) => {
      let slot = renderListPool[poolIdx];
      if (!slot) {
        slot = { sortY, kind, obj };
        renderListPool[poolIdx] = slot;
      } else {
        slot.sortY = sortY;
        slot.kind = kind;
        slot.obj = obj;
      }
      poolIdx++;
      renderListActive.push(slot);
    };
    for (let i = 0; i < ARENA.pillars.length; i++) {
      const pil = ARENA.pillars[i];
      pushRenderItem(pil.y + 8, 0, pil);
    }
    for (let i = 0; i < state.players.length; i++) {
      const pl = state.players[i];
      if (pl) pushRenderItem(pl.y, 1, pl);
    }
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      if (e && !e.dead) pushRenderItem(e.y, 2, e);
    }
    renderListActive.sort(compareRenderSortY);

    for (let i = 0; i < renderListActive.length; i++) {
      const item = renderListActive[i];
      if (item.kind === 0) drawPixelPillar(item.obj);
      else if (item.kind === 1) drawPlayer(item.obj);
      else drawEnemy(item.obj);
    }
    for (let i = 0; i < poolIdx; i++) {
      renderListPool[i].obj = null;
    }

    // 7b. Co-op Tethers, Shield Arcs, Orbiting Blood Moons & Blood-Crowned Elite Crowns
    drawEnemyExtraVfx(getEngineEnemyCtx(), ctx);

    // 8. Full-Reach 124px Sweeping Pixel Crescent Trails & Diagonal Cut-Streaks
    if (atlas.loaded) {
      for (const a of state.slashArcs) {
        if (a.isPlayerCrescent) {
          drawSweepingPlayerSlashArc(a);
          continue;
        }
        const prog = 1 - clamp(a.life / a.maxLife, 0, 1);
        let groupName = 'vfx_slash_light';
        let frameIdx = Math.min(2, Math.floor(prog * 3));
        if (a.isThrust) {
          groupName = 'vfx_thrust';
          frameIdx = Math.min(1, Math.floor(prog * 2));
        } else if (a.heavy) {
          groupName = 'vfx_slash_heavy';
        }
        const spr = a.tint && atlas.tinted[groupName]?.[a.tint]
          ? atlas.tinted[groupName][a.tint][frameIdx]
          : atlas.frames[groupName][frameIdx];
        const px = a.x + Math.cos(a.angle) * a.radius * 0.58;
        const py = a.y - 10 + Math.sin(a.angle) * a.radius * 0.58;
        drawRotatedPixelSprite(spr, px, py, a.scale || (a.heavy ? 3 : 2), a.angle, a.flipY || 1, 1);
      }
    }
    if (state.iaijutsuTrails.length > 0) {
      drawIaijutsuTrails();
    }
    if (state.cutStreaks.length > 0) {
      drawCutStreaks();
    }

    // 9. Projectiles & Arcing Bombs/Embers
    if (atlas.loaded) {
      if (state.projGalleryMode) {
        drawProjectileGalleryOverlay();
      }
      for (const p of state.projectiles) drawProjectile(p);
      for (const m of state.mortars) {
        if (m.elapsed < 0) continue;
        drawPixelShadow(m.x, m.y + 4, 12, 6);
        drawMortarSprite(ctx, m, state.time);
      }
    }

    // 10. Crisp Integer Pixel Sparks (color-batched to avoid redundant CSS color string parses)
    if (state.particles.length > 0) {
      let lastPtColor = '';
      for (let i = 0; i < state.particles.length; i++) {
        const pt = state.particles[i];
        if (pt.color !== lastPtColor) {
          lastPtColor = pt.color;
          ctx.fillStyle = lastPtColor;
        }
        ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
        ctx.fillRect(Math.round(pt.x), Math.round(pt.y), pt.size, pt.size);
      }
      ctx.globalAlpha = 1;
    }

    // 11. Pixel Floating Numbers (font-size-cached to avoid per-item Canvas font parser thrashing)
    if (state.floatingTexts.length > 0) {
      ctx.textAlign = 'center';
      let lastFtSize = -1;
      for (let i = 0; i < state.floatingTexts.length; i++) {
        const ft = state.floatingTexts[i];
        const a = clamp(ft.life / ft.maxLife, 0, 1);
        ctx.globalAlpha = a;
        if (ft.size !== lastFtSize) {
          lastFtSize = ft.size;
          ctx.font = `${lastFtSize}px "SanctumPixel", monospace`;
        }
        const ix = Math.round(ft.x);
        const iy = Math.round(ft.y);
        ctx.fillStyle = '#06030a';
        ctx.fillText(ft.text, ix - 1, iy);
        ctx.fillText(ft.text, ix + 1, iy);
        ctx.fillText(ft.text, ix, iy - 1);
        ctx.fillText(ft.text, ix, iy + 1);
        ctx.fillText(ft.text, ix + 2, iy + 2);
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, ix, iy);
      }
      ctx.globalAlpha = 1;
    }

    // 12. Pixel Target Lock Corners & Charged Dash-Slash Line-Pierce Target Marks
    if (player && !player.downed && player.attackState === 'iaijutsu_charge') {
      const m = computeChargedDashMetrics(player.iaijutsuCharge || 0);
      if (m.armed) {
        const sAng = player.attackAngle ?? player.aimAngle ?? 0;
        const curPt = computeIaijutsuEndpoint(player.x, player.y, sAng, m.distance);
        const markCol = player.empowered
          ? '#7df4ff'
          : m.maxed
          ? '#ffffff'
          : m.shieldPiercing
          ? '#ffe28a'
          : '#ff4f6d';
        for (let i = 0; i < state.enemies.length; i++) {
          const e = state.enemies[i];
          if (!e || e.dead || (e.isBoss && (e.z || 0) > 28)) continue;
          const along =
            (e.x - player.x) * Math.cos(sAng) + (e.y - player.y) * Math.sin(sAng);
          if (along < -8 || along > curPt.dist + (e.radius || 15)) continue;
          if (
            distToSegment(e.x, e.y, player.x, player.y, curPt.x, curPt.y) <=
            (e.radius || 15) + m.corridorHalfW
          ) {
            const tx = Math.round(e.x * 0.5) * 2;
            const ty = Math.round((e.y - (e.isBoss ? 22 : 12) - (e.z || 0)) * 0.5) * 2;
            ctx.fillStyle = '#06030a';
            ctx.fillRect(tx - 9, ty - 1, 6, 4);
            ctx.fillRect(tx + 5, ty - 1, 6, 4);
            ctx.fillRect(tx - 1, ty - 9, 4, 6);
            ctx.fillRect(tx - 1, ty + 5, 4, 6);
            ctx.fillStyle = markCol;
            ctx.fillRect(tx - 8, ty, 4, 2);
            ctx.fillRect(tx + 6, ty, 4, 2);
            ctx.fillRect(tx, ty - 8, 2, 4);
            ctx.fillRect(tx, ty + 6, 2, 4);
          }
        }
      }
    } else if (state.lockedTarget && state.mode === 'playing') {
      const t = state.lockedTarget;
      const r = t.radius + 10;
      const tx = Math.round(t.x);
      const ty = Math.round(t.y - 12 - (t.z || 0));
      ctx.fillStyle = t.parryable ? '#7df4ff' : '#ff4f6d';
      ctx.fillRect(tx - r, ty - r, 6, 2);
      ctx.fillRect(tx - r, ty - r, 2, 6);
      ctx.fillRect(tx + r - 6, ty - r, 6, 2);
      ctx.fillRect(tx + r - 2, ty - r, 2, 6);
      ctx.fillRect(tx - r, ty + r - 2, 6, 2);
      ctx.fillRect(tx - r, ty + r - 6, 2, 6);
      ctx.fillRect(tx + r - 6, ty + r - 2, 6, 2);
      ctx.fillRect(tx + r - 2, ty + r - 6, 2, 6);
    }

    ctx.restore();

    ctx.restore();

    // 13. Pixel Crosshair Reticle (Mouse Mode, clipped cleanly inside the arena)
    if (state.mode === 'playing' && input.mode === 'mouse') {
      if (useGlScene) {
        drawPixelReticle(
          clamp(Math.round(input.worldMouseX), 0, ARENA.w),
          clamp(Math.round(input.worldMouseY), 0, ARENA.h)
        );
      } else {
        const rx = clamp(Math.round(input.mouseX), vp.left, vp.right);
        const ry = clamp(Math.round(input.mouseY), vp.top, vp.bottom);
        ctx.save();
        ctx.beginPath();
        ctx.rect(vp.left, vp.top, vp.width, vp.height);
        ctx.clip();
        drawPixelReticle(rx, ry);
        ctx.restore();
      }
    }

    ctx = screenCtx2d;

    // 14. WebGL "Crimson Risograph & Torchlit Pixel Dither" Post-Filter (gl.NEAREST, <0.25ms/frame)
    if (useGlScene) {
      postFx.render(vp);
    }
  }

  // --------------------------------------------------------------------------
  // 15B. WEBGL "CRIMSON RISOGRAPH & TORCHLIT PIXEL DITHER" POST-FILTER
  // --------------------------------------------------------------------------
  function createRisographPostProcessor(srcSceneCanvas, dstCanvas) {
    const MAX_LIGHTS = 20;
    const api = {
      active: false,
      gl: null,
      lightCount: 0,
      lastFrameMs: 0,
      render() {}
    };
    if (!srcSceneCanvas || !dstCanvas) return api;

    let gl = null;
    try {
      const glOpts = {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance'
      };
      gl =
        dstCanvas.getContext('webgl', glOpts) ||
        dstCanvas.getContext('experimental-webgl', glOpts);
    } catch {
      gl = null;
    }
    if (!gl) return api;

    const vertSrc = `
      attribute vec2 a_pos;
      varying vec2 v_uv;
      void main() {
        v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }
    `;

    const fragSrc = `
      precision mediump float;
      varying vec2 v_uv;
      uniform sampler2D u_tex;
      uniform vec2 u_arenaSize;
      uniform float u_chromaActive;
      uniform vec2 u_chromaUv;
      uniform vec4 u_lightGeom[${MAX_LIGHTS}];
      uniform vec3 u_lightTint[${MAX_LIGHTS}];

      float bayer4x4(vec2 p) {
        vec2 c = floor(mod(p, 4.0));
        vec2 b0 = mod(c, 2.0);
        vec2 b1 = floor(c * 0.5);
        float v0 = b0.x * 2.0 + b0.y * 3.0 - b0.x * b0.y * 4.0;
        float v1 = b1.x * 2.0 + b1.y * 0.0 + b1.y * 3.0 - b1.x * b1.y * 4.0;
        return (v0 * 4.0 + v1 + 0.5) / 16.0 - 0.5;
      }

      void main() {
        vec3 srcCol = texture2D(u_tex, v_uv).rgb;

        if (u_chromaActive > 0.5) {
          vec2 minUv = vec2(0.5) / u_arenaSize;
          vec2 maxUv = (u_arenaSize - vec2(0.5)) / u_arenaSize;
          srcCol.r = texture2D(u_tex, clamp(v_uv + u_chromaUv, minUv, maxUv)).r;
          srcCol.b = texture2D(u_tex, clamp(v_uv - u_chromaUv, minUv, maxUv)).b;
        }

        vec2 worldPos = v_uv * u_arenaSize;

        // Ambient Sanctum court illumination dropping into deep gloaming toward outer walls/corners
        vec2 halfArena = u_arenaSize * 0.5;
        float cornerDist = length((worldPos - halfArena) / halfArena);
        float amb = mix(0.62, 0.34, smoothstep(0.16, 1.06, cornerDist));

        float lightEnergy = 0.0;
        vec3 lightTintAcc = vec3(0.0);
        for (int i = 0; i < ${MAX_LIGHTS}; i++) {
          vec4 lg = u_lightGeom[i];
          if (lg.w <= 0.001) break;
          vec2 d = (worldPos - lg.xy) * lg.z;
          float d2 = dot(d, d);
          if (d2 < 1.0) {
            float att = 1.0 - d2;
            float w = att * att * lg.w;
            lightEnergy += w;
            lightTintAcc += u_lightTint[i] * w;
          }
        }

        float rawLight = clamp(amb + lightEnergy * 0.72, 0.0, 1.18);
        // Lock 4x4 Bayer ordered pixel dithering 1:1 onto the 2x2 world pixel-art stone grid
        float bayer = bayer4x4(floor(worldPos * 0.5));
        const float STEPS = 6.0;
        float qLight = clamp(floor(rawLight * STEPS + bayer * 0.94 + 0.5) / STEPS, 0.0, 1.16);

        // Risograph Ink Contrast & Selective Combat Accent Ember Pop (zero soft blur)
        float luma = dot(srcCol, vec3(0.299, 0.587, 0.114));
        float maxC = max(srcCol.r, max(srcCol.g, srcCol.b));
        float minC = min(srcCol.r, min(srcCol.g, srcCol.b));
        float chroma = maxC - minC;
        float accentPop = clamp(max((luma - 0.26) * 1.78, (chroma - 0.15) * 1.98), 0.0, 1.0);

        vec3 obsidianInk = vec3(0.022, 0.012, 0.042);
        vec3 risoFloor = max(vec3(0.0), (srcCol - 0.015) * 1.10);
        vec3 risoBase = mix(risoFloor, srcCol * (1.0 + 0.11 * chroma), accentPop);

        float litShade = mix(0.42, 1.12, clamp(qLight, 0.0, 1.10));
        float finalShade = mix(litShade, max(litShade, 1.03), accentPop * 0.92);
        vec3 col = mix(obsidianInk, risoBase * finalShade, clamp(finalShade * 0.95, 0.0, 1.0));

        vec3 warmTint = lightEnergy > 0.001
          ? lightTintAcc / max(0.001, lightEnergy)
          : vec3(1.0, 0.72, 0.68);
        float torchCast = clamp((qLight - 0.58) * 0.36, 0.0, 0.19) * (1.0 - accentPop * 0.55);
        col += risoBase * warmTint * torchCast;

        // Selective crimson/cyan/gold/bone-white combat pop
        col = mix(
          col,
          clamp(col * 1.07 + vec3(0.016, 0.004, 0.008) * chroma, 0.0, 1.0),
          accentPop * 0.68
        );

        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }
    `;

    const compileShader = (type, src) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compileShader(gl.VERTEX_SHADER, vertSrc);
    const fs = compileShader(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) return api;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      return api;
    }

    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW
    );

    const aPosLoc = gl.getAttribLocation(prog, 'a_pos');
    const uTexLoc = gl.getUniformLocation(prog, 'u_tex');
    const uArenaSizeLoc = gl.getUniformLocation(prog, 'u_arenaSize');
    const uChromaActiveLoc = gl.getUniformLocation(prog, 'u_chromaActive');
    const uChromaUvLoc = gl.getUniformLocation(prog, 'u_chromaUv');
    const uLightGeomLoc = gl.getUniformLocation(prog, 'u_lightGeom[0]');
    const uLightTintLoc = gl.getUniformLocation(prog, 'u_lightTint[0]');

    const sceneTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(8 / 255, 5 / 255, 12 / 255, 1.0);

    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(aPosLoc);
    gl.vertexAttribPointer(aPosLoc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(uTexLoc, 0);

    const lightGeomData = new Float32Array(MAX_LIGHTS * 4);
    const lightTintData = new Float32Array(MAX_LIGHTS * 3);
    let texW = 0;
    let texH = 0;
    let dstW = 0;
    let dstH = 0;
    let cachedBrazierHex = '';
    let cachedBrazierNorm = [1.0, 0.42, 0.48];

    const disableFallback2D = () => {
      api.active = false;
      dstCanvas.classList.add('hidden');
      document.body.classList.remove('webgl-postfx');
    };

    dstCanvas.addEventListener('webglcontextlost', (ev) => {
      ev.preventDefault();
      disableFallback2D();
    });

    const pushLight = (count, wx, wy, radius, intensity, r, g, b) => {
      if (count >= MAX_LIGHTS || radius <= 1 || intensity <= 0.001) return count;
      const gOff = count * 4;
      lightGeomData[gOff] = wx;
      lightGeomData[gOff + 1] = wy;
      lightGeomData[gOff + 2] = 1 / radius;
      lightGeomData[gOff + 3] = intensity;
      const cOff = count * 3;
      lightTintData[cOff] = r;
      lightTintData[cOff + 1] = g;
      lightTintData[cOff + 2] = b;
      return count + 1;
    };

    const gatherSceneLights = () => {
      lightGeomData.fill(0);
      let n = 0;
      const t = state.time || 0;
      const breath = 1 + 0.035 * Math.sin(t * 7.5);

      if (state.mode === 'title') {
        n = pushLight(n, ARENA.w * 0.5, ARENA.h * 0.5 - 20, 390, 0.44 * breath, 1.0, 0.34, 0.44);
      }

      for (let i = 0; i < state.players.length && n < MAX_LIGHTS; i++) {
        const pl = state.players[i];
        if (!pl || pl.connected === false) continue;
        if (pl.downed) {
          n = pushLight(n, pl.x, pl.y, 175, 0.62, 1.0, 0.26, 0.38);
        } else if (pl.shieldActive || pl.empowered) {
          n = pushLight(n, pl.x, pl.y - 8, 295 * breath, 0.88, 0.52, 0.96, 1.0);
        } else {
          n = pushLight(n, pl.x, pl.y - 8, 270 * breath, 0.80, 1.0, 0.78, 0.68);
        }
      }

      const bHex = ARENA.palette?.brazierMid || '#ff5872';
      if (bHex !== cachedBrazierHex) {
        cachedBrazierHex = bHex;
        const rgb = hexToRgbTuple(bHex);
        cachedBrazierNorm = [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
      }
      for (let i = 0; i < ARENA.pillars.length && n < MAX_LIGHTS; i++) {
        const pil = ARENA.pillars[i];
        const flick = (Math.floor(t * 8 + pil.x) & 1) === 0 ? 1.0 : 0.91;
        n = pushLight(
          n,
          pil.x,
          pil.y - 6,
          232 * flick,
          0.66 * flick,
          cachedBrazierNorm[0],
          cachedBrazierNorm[1],
          cachedBrazierNorm[2]
        );
      }

      for (let i = 0; i < state.iaijutsuTrails.length && n < MAX_LIGHTS; i++) {
        const tr = state.iaijutsuTrails[i];
        if (!tr) continue;
        const fade = clamp(tr.life / Math.max(0.01, tr.maxLife || 0.24), 0, 1);
        const mx = (tr.x0 + tr.x1) * 0.5;
        const my = (tr.y0 + tr.y1) * 0.5 - 10;
        if (tr.cyan) {
          n = pushLight(n, mx, my, 215, 0.92 * fade, 0.48, 0.96, 1.0);
        } else {
          n = pushLight(n, mx, my, 210, 0.88 * fade, 1.0, 0.62, 0.54);
        }
      }

      for (let i = 0; i < state.slashArcs.length && n < MAX_LIGHTS; i++) {
        const sa = state.slashArcs[i];
        if (!sa) continue;
        const fade = clamp(sa.life / Math.max(0.01, sa.maxLife || 0.22), 0, 1);
        const lx = sa.x + Math.cos(sa.angle || 0) * 62;
        const ly = sa.y - 10 + Math.sin(sa.angle || 0) * 62;
        if (sa.tint === 'cyan') {
          n = pushLight(n, lx, ly, 190, 0.82 * fade, 0.48, 0.96, 1.0);
        } else {
          n = pushLight(n, lx, ly, 180, 0.76 * fade, 1.0, 0.32, 0.44);
        }
      }

      for (let i = 0; i < state.projectiles.length && n < MAX_LIGHTS; i++) {
        const pr = state.projectiles[i];
        if (!pr || pr.dead) continue;
        if (pr.kind === 'crimson_wave' || pr.deflected || pr.kind === 'boss_wave' || resolveProjectileSizeTier(pr) === 'large') {
          const rgb = getProjectileLightRgb(pr);
          n = pushLight(n, pr.x, pr.y, pr.kind === 'crimson_wave' ? 185 : 155, pr.friendly ? 0.80 : 0.55, rgb[0], rgb[1], rgb[2]);
        }
      }

      for (let i = 0; i < state.pickups.length && n < MAX_LIGHTS; i++) {
        const pk = state.pickups[i];
        if (!pk || pk.collected) continue;
        const id = pk.itemId || pk.def?.id;
        if (id === 'hp_heart') {
          n = pushLight(n, pk.x, pk.y - 8, 175, 0.78, 1.0, 0.42, 0.52);
        } else if (id === 'hp_vial') {
          n = pushLight(n, pk.x, pk.y - 8, 148, 0.66, 0.48, 0.96, 0.68);
        } else {
          n = pushLight(n, pk.x, pk.y - 6, 122, 0.56, 1.0, 0.32, 0.44);
        }
      }

      for (let i = 0; i < state.enemies.length && n < MAX_LIGHTS; i++) {
        const e = state.enemies[i];
        if (!e || e.dead) continue;
        const st = String(e.aiState || '');
        const inTelegraph =
          st.includes('windup') || st === 'leap_crouch' || st === 'blink_pre' || e.parryable;
        if (e.isBoss || (inTelegraph && (e.tier === 'heavy' || e.tier === 'aoe' || e.parryable))) {
          const tx = e.telegraphLocked && typeof e.lockX === 'number' ? e.lockX : e.x;
          const ty = e.telegraphLocked && typeof e.lockY === 'number' ? e.lockY : e.y;
          if (e.unblockableMove || st === 'cataclysm_windup') {
            n = pushLight(n, tx, ty, e.isBoss ? 275 : 175, 0.82, 0.86, 0.42, 1.0);
          } else if (e.parryable) {
            n = pushLight(n, tx, ty, e.isBoss ? 245 : 165, 0.74, 0.48, 0.96, 1.0);
          } else {
            n = pushLight(n, tx, ty, e.isBoss ? 255 : 175, e.isBoss ? 0.72 : 0.58, 1.0, 0.54, 0.32);
          }
        }
      }

      for (let i = 0; i < state.mortars.length && n < MAX_LIGHTS; i++) {
        const m = state.mortars[i];
        if (!m || m.done) continue;
        n = pushLight(n, m.targetX, m.targetY, Math.max(125, m.blastRadius * 1.9), 0.62, 1.0, 0.58, 0.24);
      }

      for (let i = 0; i < state.spawnRifts.length && n < MAX_LIGHTS; i++) {
        const rf = state.spawnRifts[i];
        if (!rf) continue;
        n = pushLight(n, rf.x, rf.y, 135, 0.58, 1.0, 0.32, 0.44);
      }

      api.lightCount = n;
      return n;
    };

    api.gl = gl;
    api.active = true;
    dstCanvas.classList.remove('hidden');
    document.body.classList.add('webgl-postfx');

    api.render = (vp = getFairViewportScreenRect()) => {
      if (!api.active) return;
      const sw = srcSceneCanvas.width;
      const sh = srcSceneCanvas.height;
      const outW = canvas.width;
      const outH = canvas.height;
      if (sw <= 0 || sh <= 0 || outW <= 0 || outH <= 0) return;

      const t0 = performance.now();

      if (dstW !== outW || dstH !== outH) {
        dstW = outW;
        dstH = outH;
        dstCanvas.width = outW;
        dstCanvas.height = outH;
      }

      if (texW !== sw || texH !== sh) {
        texW = sw;
        texH = sh;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcSceneCanvas);
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, srcSceneCanvas);
      }

      gatherSceneLights();

      gl.clear(gl.COLOR_BUFFER_BIT);
      const vpX = Math.round(vp.left + (state.shakeX || 0) * vp.viewScale);
      const vpY = Math.round(outH - vp.bottom - (state.shakeY || 0) * vp.viewScale);
      gl.viewport(vpX, vpY, vp.width, vp.height);

      gl.uniform2f(uArenaSizeLoc, sw, sh);

      const cj = state.chromaJolt;
      if (cj && cj.timer > 0) {
        const joltRatio = clamp(cj.timer / Math.max(0.01, cj.maxTimer || 0.065), 0, 1);
        const pxSteps = joltRatio > 0.34 ? (cj.px || 2) : 1;
        // Exact 2px pixel-stepped RGB split on the world pixel grid
        let offX = Math.round(cj.dirX * pxSteps * 2);
        let offY = Math.round(cj.dirY * pxSteps * 2);
        if (offX === 0 && offY === 0) offX = pxSteps * 2;
        gl.uniform1f(uChromaActiveLoc, 1.0);
        gl.uniform2f(uChromaUvLoc, offX / sw, offY / sh);
      } else {
        gl.uniform1f(uChromaActiveLoc, 0.0);
      }

      gl.uniform4fv(uLightGeomLoc, lightGeomData);
      gl.uniform3fv(uLightTintLoc, lightTintData);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      api.lastFrameMs = performance.now() - t0;
    };

    return api;
  }

  const postFx = createRisographPostProcessor(arenaSceneCanvas, postFxCanvas);

  function drawPickup(p) {
    if (!atlas.loaded || !p || p.collected) return;
    const def = p.def || PICKUP_DEFS[p.itemId];
    if (!def) return;

    const isLarge = def.id === 'large_potion' || Boolean(def.healFull);
    const ix = Math.round(p.x);
    const iy = Math.round(p.y);
    const zOff = Math.round(p.z || 0);
    const spr = atlas.frames.health_drops?.[isLarge ? 1 : 0];
    const drawSize = isLarge ? 60 : 44;
    const half = drawSize >> 1;

    ctx.save();
    // Crisp floor shadow (shrinks slightly while hopping)
    const shScale = clamp(1 - zOff / 48, 0.55, 1);
    drawPixelShadow(ix, iy + 7, Math.round((isLarge ? 16 : 9) * shScale), Math.round((isLarge ? 7 : 4) * shScale));

    // Distinct ground ring: gold double-accent for Large, crimson for Small
    ctx.strokeStyle = isLarge ? 'rgba(244, 204, 122, 0.78)' : 'rgba(255, 79, 109, 0.52)';
    ctx.lineWidth = isLarge ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.ellipse(ix, iy + 6, isLarge ? 17 : 10, isLarge ? 7 : 4, 0, 0, TAU);
    ctx.stroke();

    if (spr) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(spr, ix - half, iy - drawSize + 10 - zOff, drawSize, drawSize);
    }

    // Periodic pixel glint sparkle on the flask (brighter gold on Large)
    const glintPhase = (state.time * 2.2 + (p.bobSeed || 0)) % 3.2;
    if (glintPhase < 0.42) {
      const gx = ix + (isLarge ? 8 : 5);
      const gy = iy - (isLarge ? 28 : 19) - zOff;
      ctx.fillStyle = isLarge ? '#ffe9a8' : '#ffe6ea';
      ctx.fillRect(gx - 1, gy - 4, 2, 8);
      ctx.fillRect(gx - 4, gy - 1, 8, 2);
    }

    ctx.restore();
  }

  function drawAllTelegraphs() {
    // 1. Tier 2 Heavy AOE: Crisp Pixel Blast-Radius Markers for Bombs & Lobbed Embers
    for (const m of state.mortars) {
      drawPixelMortarTelegraph(ctx, m);
    }

    // 2. All 12 Regular Archetype, 5 Warden & 5 Major Boss 1:1 Locked Telegraphs, Fissures & Miasma Waves
    drawEnemyTelegraphs(getEngineEnemyCtx(), ctx);
  }

  function drawSpawnRifts() {
    if (!state.spawnRifts || state.spawnRifts.length === 0) return;
    for (const rift of state.spawnRifts) {
      const prog = clamp(1 - rift.timer / Math.max(0.01, rift.maxTimer || 0.4), 0, 1);
      const isSpecial = Boolean(rift.spawnSpec?.isBoss || rift.spawnSpec?.elite);
      const outerR = isSpecial ? 26 : 18;
      const innerR = Math.max(4, Math.round(outerR * prog));
      const rx = Math.round(rift.x);
      const ry = Math.round(rift.y);

      ctx.save();
      ctx.translate(rx, ry);
      ctx.fillStyle = isSpecial
        ? `rgba(244, 204, 122, ${0.14 + 0.18 * prog})`
        : `rgba(224, 36, 67, ${0.15 + 0.18 * prog})`;
      ctx.beginPath();
      ctx.arc(0, 0, outerR, 0, TAU);
      ctx.fill();

      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = isSpecial ? '#f4cc7a' : '#e02443';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, outerR, 0, TAU);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.strokeStyle = isSpecial ? '#fff0a8' : '#ff4f6d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, innerR, 0, TAU);
      ctx.stroke();

      ctx.fillStyle = isSpecial ? '#fff0a8' : '#f4cc7a';
      ctx.fillRect(-outerR - 2, -1, 4, 2);
      ctx.fillRect(outerR - 2, -1, 4, 2);
      ctx.fillRect(-1, -outerR - 2, 2, 4);
      ctx.fillRect(-1, outerR - 2, 2, 4);
      ctx.fillRect(-2, -2, 4, 4);
      ctx.restore();
    }
  }

  function drawPixelPillar(pil) {
    const ix = Math.round(pil.x);
    const iy = Math.round(pil.y);
    const r = pil.r;
    const pal = ARENA.palette || ARENA_LAYOUTS[0].palette;

    drawPixelShadow(ix + 3, iy + 8, r, Math.round(r * 0.65));

    ctx.fillStyle = pal.pillarFill || '#1b1524';
    ctx.fillRect(ix - r, iy - r + 6, r * 2, r * 2 - 12);
    ctx.fillRect(ix - r + 6, iy - r, r * 2 - 12, r * 2);

    ctx.fillStyle = pal.pillarTop || '#2d243b';
    ctx.fillRect(ix - r + 4, iy - r + 4, r * 2 - 10, r * 2 - 12);

    ctx.strokeStyle = pal.pillarStroke || '#5a2236';
    ctx.lineWidth = 2;
    ctx.strokeRect(ix - r + 4, iy - r + 4, r * 2 - 8, r * 2 - 8);

    const flick = Math.floor(state.time * 8 + pil.x) % 2;
    ctx.fillStyle = pal.brazierBase || '#b81d38';
    ctx.fillRect(ix - 6, iy - 6, 12, 10);
    ctx.fillStyle = pal.brazierMid || '#ff5872';
    ctx.fillRect(ix - 4, iy - 6 - flick * 2, 8, 8);
    ctx.fillStyle = pal.brazierCore || '#ffe49e';
    ctx.fillRect(ix - 2, iy - 4 - flick * 2, 4, 4);
  }

  function drawPlayer(pl = player) {
    if (!atlas.loaded || !pl) return;
    if (state.mode === 'entering' && pl === player) return;

    const ix = Math.round(pl.x);
    const iy = Math.round(pl.y);
    const slot = ((Math.trunc(Number(pl.slot) || 0) % 4) + 4) % 4;
    const palColor = pl.paletteColor || getPaletteForSlot(slot).color;
    const showCoopIdentity = Boolean(net.active || state.players.length > 1);
    const callsign = pl.callsign || pl.name || `P${slot + 1}`;

    drawPixelShadow(ix, iy + 8, 14, 6);

    if (pl.downed || pl.hp <= 0) {
      const revProg = clamp(Number(pl.reviveProgress) || 0, 0, 1);
      const fastDuo = (pl.reviveRescuers || 0) >= 2;
      const pulse = 0.5 + 0.5 * Math.sin(state.time * 7);

      // 52px Pulsing Crimson Revival Ring + Circular Progress Arc
      ctx.save();
      ctx.fillStyle =
        revProg > 0
          ? `rgba(125, 244, 168, ${(0.08 + 0.08 * pulse).toFixed(3)})`
          : `rgba(255, 79, 109, ${(0.07 + 0.08 * pulse).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(ix, iy, REVIVE_RING_RADIUS, 0, TAU);
      ctx.fill();

      ctx.setLineDash([7, 5]);
      ctx.lineDashOffset = -Math.round(state.time * 18);
      ctx.strokeStyle = `rgba(255, 79, 109, ${(0.62 + 0.34 * pulse).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ix, iy, REVIVE_RING_RADIUS, 0, TAU);
      ctx.stroke();

      ctx.setLineDash([4, 4]);
      ctx.lineDashOffset = 0;
      ctx.strokeStyle = 'rgba(255, 79, 109, 0.52)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(ix, iy + 7, 18, 8, 0, 0, TAU);
      ctx.stroke();

      if (revProg > 0) {
        ctx.setLineDash([]);
        ctx.strokeStyle = fastDuo ? '#f4cc7a' : '#7df4a8';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(ix, iy, REVIVE_RING_RADIUS, -Math.PI * 0.5, -Math.PI * 0.5 + TAU * revProg);
        ctx.stroke();
      }
      ctx.restore();

      const downedIdx = Math.floor((state.time || 0) * 2.2 + slot) % 2;
      const downedSpr = atlas.getPlayerSprite(slot, 'player_downed', downedIdx, pl.hurtFlash > 0);
      drawAnchoredSprite(downedSpr, ix, iy + 8, 2, pl.facing || 1, 0.96);


      // Minimal pixel revive progress bar tucked below the downed body (away from name-tag area)
      if (revProg > 0) {
        const barW = 34;
        const barH = 5;
        const bx = ix - (barW >> 1);
        const by = iy + 16;
        const activelyReviving = (pl.reviveRescuers || 0) > 0;
        const fillW = Math.max(2, Math.round((barW - 2) * revProg));
        ctx.save();
        ctx.fillStyle = '#050308';
        ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
        ctx.fillStyle = '#1d1428';
        ctx.fillRect(bx, by, barW, barH);
        ctx.fillStyle = activelyReviving ? (fastDuo ? '#f4cc7a' : '#7df4a8') : '#a86b3a';
        ctx.fillRect(bx + 1, by + 1, fillW, barH - 2);
        ctx.restore();
      }
      return;
    }

    ctx.save();
    if (pl.shieldLockoutTimer > 0) {
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(255, 79, 109, 0.72)';
    } else {
      ctx.strokeStyle =
        pl.shieldActive
          ? getShieldBubbleColor(pl)
          : (pl === player && state.parryAlertActive && input.mode !== 'mouse') || pl.empowered
          ? '#7df4ff'
          : showCoopIdentity
          ? palColor
          : 'rgba(224, 36, 67, 0.55)';
      if (!pl.shieldActive && !pl.empowered && !(pl === player && state.parryAlertActive)) {
        ctx.globalAlpha = 0.65;
      }
    }
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(ix, iy + 7, 16, 7, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();

    if (pl.attackState === 'iaijutsu_charge') {
      // Progressive Hold-to-Range Charged Dash-Slash Sightline (grows 105px -> 310px with hold time!)
      const sAng = pl.attackAngle ?? pl.aimAngle ?? 0;
      const iaiCfg = PLAYER_BLADE.iaijutsu;
      const m = computeChargedDashMetrics(pl.iaijutsuCharge || 0);
      const preRatio = clamp((pl.iaijutsuCharge || 0) / Math.max(0.01, iaiCfg.minChargeTime), 0, 1);
      const activeTargetDist = m.armed
        ? m.distance
        : Math.round(lerp(46, iaiCfg.minDistance, preRatio));

      const maxPt = computeIaijutsuEndpoint(pl.x, pl.y, sAng, iaiCfg.maxDistance);
      const maxEndX = maxPt.x;
      const maxEndY = maxPt.y;
      const maxEndDist = maxPt.dist;

      const curPt = computeIaijutsuEndpoint(pl.x, pl.y, sAng, activeTargetDist);
      const curEndX = curPt.x;
      const curEndY = curPt.y;
      const curEndDist = curPt.dist;

      const armed = m.armed;
      const pierce = m.shieldPiercing;
      const maxed = m.maxed || Boolean(pl.iaijutsuMaxed);
      const cosA = Math.cos(sAng);
      const sinA = Math.sin(sAng);
      const perpX = -sinA;
      const perpY = cosA;
      const sightCol = pl.empowered
        ? '#7df4ff'
        : maxed
        ? '#fff2b8'
        : pierce
        ? '#f4cc7a'
        : palColor;

      // 1. Subtle uncharged potential range track ahead of current spearhead up to 310px max cap
      if (maxEndDist > curEndDist + 14) {
        ctx.fillStyle = 'rgba(224, 36, 67, 0.28)';
        for (let d = Math.max(24, curEndDist + 12); d < maxEndDist - 6; d += 14) {
          const gx = Math.round((pl.x + cosA * d) * 0.5) * 2;
          const gy = Math.round((pl.y - 4 + sinA * d) * 0.5) * 2;
          ctx.fillRect(gx, gy, 2, 2);
        }
        const capX = Math.round(maxEndX * 0.5) * 2;
        const capY = Math.round((maxEndY - 4) * 0.5) * 2;
        ctx.fillStyle = 'rgba(244, 204, 122, 0.34)';
        for (let c = -4; c <= 4; c += 2) {
          ctx.fillRect(
            Math.round((capX + perpX * c) * 0.5) * 2,
            Math.round((capY + perpY * c) * 0.5) * 2,
            2,
            2
          );
        }
      }

      // 2. Active telescoping range beam (grows outward in real time as J is held!)
      let stepIdx = 0;
      for (let d = 20; d <= curEndDist; d += 6) {
        stepIdx++;
        if (!armed && (stepIdx & 1) === 1) continue;
        const sx = Math.round((pl.x + cosA * d) * 0.5) * 2;
        const sy = Math.round((pl.y - 4 + sinA * d) * 0.5) * 2;
        ctx.fillStyle = maxed && (stepIdx & 1) === 0 ? '#ffffff' : sightCol;
        ctx.fillRect(sx, sy, 2, 2);
        if (pierce && (stepIdx % 3) === 0) {
          ctx.fillStyle = pl.empowered ? '#2ab8d6' : palColor;
          const wing = maxed ? 6 : 4;
          ctx.fillRect(
            Math.round((sx + perpX * wing) * 0.5) * 2,
            Math.round((sy + perpY * wing) * 0.5) * 2,
            2,
            2
          );
          ctx.fillRect(
            Math.round((sx - perpX * wing) * 0.5) * 2,
            Math.round((sy - perpY * wing) * 0.5) * 2,
            2,
            2
          );
        }
      }

      // 3. Advancing Spearhead Endpoint Reticle at current charged distance
      if (curEndDist >= 24) {
        const ex = Math.round(curEndX * 0.5) * 2;
        const ey = Math.round((curEndY - 4) * 0.5) * 2;
        ctx.fillStyle = maxed ? '#ffffff' : sightCol;
        // Forward pixel chevron arrow (>) showing exact dash landing spot
        for (let b = 0; b <= 6; b += 2) {
          const bx = ex - cosA * b;
          const by = ey - sinA * b;
          ctx.fillRect(
            Math.round((bx + perpX * b) * 0.5) * 2,
            Math.round((by + perpY * b) * 0.5) * 2,
            2,
            2
          );
          ctx.fillRect(
            Math.round((bx - perpX * b) * 0.5) * 2,
            Math.round((by - perpY * b) * 0.5) * 2,
            2,
            2
          );
        }
        if (maxed) {
          ctx.fillStyle = pl.empowered ? '#7df4ff' : '#ffe28a';
          ctx.fillRect(ex - 6, ey, 14, 2);
          ctx.fillRect(ex, ey - 6, 2, 14);
        }
      }
    } else if (pl.attackState === 'active' || (pl === player && input.slashDragAngle !== null)) {
      const pointerAng = pl.attackState === 'active' ? pl.attackAngle : pl.aimAngle;
      const ax = Math.round(ix + Math.cos(pointerAng) * 24);
      const ay = Math.round(iy + 2 + Math.sin(pointerAng) * 24);
      ctx.fillStyle = pl.empowered ? '#7df4ff' : palColor;
      ctx.fillRect(ax - 2, ay - 2, 4, 4);
    }

    let group = 'player_idle';
    let idx = Math.floor((pl.animTime || 0) * 5) % 4;
    const moveMag =
      pl === player
        ? getMovementVector().mag
        : Math.min(
            1,
            Math.hypot(
              (pl.moveVelX || 0) + (pl._netVelX || 0) * 0.5,
              (pl.moveVelY || 0) + (pl._netVelY || 0) * 0.5
            ) / 100
          );

    if (pl.shieldActive) {
      group = 'player_parry';
      idx = pl.shieldPowerWindow > 0 ? 1 : Math.floor((pl.animTime || 0) * 10) % 2;
    } else if (pl.dashTimer > 0) {
      group = 'player_dash';
      idx = Math.floor((pl.animTime || 0) * 16) % 3;
    } else if (pl.attackState === 'iaijutsu_charge') {
      group = 'player_iaijutsu';
      idx = 0;
    } else if (pl.attackState === 'iaijutsu_dash' || pl.attackState === 'dash_strike') {
      group = 'player_iaijutsu';
      idx = 1;
    } else if (
      pl.attackState !== 'none' ||
      ((pl.postSlashTimer || 0) > 0 && moveMag < 0.35)
    ) {
      group = pl.slashFlip < 0 ? 'player_slash_back' : 'player_slash_fore';
      const st = pl.slashElapsed || 0;
      if (pl.attackState === 'none') {
        idx = 4;
      } else if (st < 0.020) {
        idx = 0;
      } else if (st < 0.048) {
        idx = 1;
      } else if (st < 0.082) {
        idx = 2;
      } else {
        idx = 3;
      }
    } else if (moveMag > 0.1) {
      group = 'player_run';
      idx = Math.floor((pl.animTime || 0) * 13) % 6;
    }

    // Crisp ground separation ring so player stays legible over bosses & dense projectiles
    if (pl === player && (state.currentWaveIsBoss || state.currentWaveIsWarden)) {
      ctx.save();
      ctx.strokeStyle = 'rgba(5, 3, 8, 0.85)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(ix, iy + 6, 15, 7, 0, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(242, 234, 223, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(ix, iy + 6, 15, 7, 0, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    const spr = atlas.getPlayerSprite(slot, group, idx, pl.hurtFlash > 0);
    let alpha =
      pl.iframes > 0 && pl.dashTimer <= 0 && Math.floor(state.time * 22) % 2 === 0 ? 0.6 : 1;
    if (showCoopIdentity && pl !== player) alpha *= 0.85;
    drawAnchoredSprite(spr, ix, iy + 8, 2, pl.facing || 1, alpha);

    // Subtle gritty on-sprite pixel cues for Slow (purple foot shackles) & Poison (green rising bubbles)
    if ((pl.slowTimer || 0) > 0) {
      const shPulse = (Math.floor(state.time * 8) & 1) === 0;
      ctx.fillStyle = '#09070b';
      ctx.fillRect(ix - 14, iy + 4, 28, 6);
      ctx.fillStyle = '#51278f';
      ctx.fillRect(ix - 12, iy + 5, 24, 4);
      ctx.fillStyle = shPulse ? '#c79bff' : '#8a4cd8';
      ctx.fillRect(ix - 10, iy + 6, 6, 2);
      ctx.fillRect(ix + 4, iy + 6, 6, 2);
      ctx.fillStyle = '#f4e6ff';
      ctx.fillRect(ix - 2, iy + 6, 4, 2);
    }
    if ((pl.poisonTimer || 0) > 0) {
      for (let b = 0; b < 3; b++) {
        const phase = (state.time * 2.1 + b * 0.33) % 1;
        const bx = ix + (b === 0 ? -10 : b === 1 ? 8 : 0) + Math.round(Math.sin(state.time * 6 + b * 2) * 2);
        const by = Math.round(iy + 4 - phase * 26);
        ctx.fillStyle = '#09070b';
        ctx.fillRect(bx - 1, by - 1, 6, 6);
        ctx.fillStyle = b === 2 ? '#7ae858' : '#3ea83a';
        ctx.fillRect(bx, by, 4, 4);
        ctx.fillStyle = '#e6ffd8';
        ctx.fillRect(bx, by, 2, 2);
      }
    }

    // Scabbard Star-Glint & Coiled Focus Spark while charging Variable-Range Dash-Slash
    if (pl.attackState === 'iaijutsu_charge') {
      const gx = ix + (pl.facing || 1) * 6;
      const gy = iy - 12;
      const m = computeChargedDashMetrics(pl.iaijutsuCharge || 0);
      if (m.maxed || pl.iaijutsuMaxed) {
        const pulse = (Math.floor(state.time * 18) & 1) === 0 ? 9 : 6;
        ctx.fillStyle = pl.empowered ? '#7df4ff' : '#ffe28a';
        ctx.fillRect(gx - pulse, gy, pulse * 2 + 2, 2);
        ctx.fillRect(gx, gy - pulse, 2, pulse * 2 + 2);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(gx - 2, gy - 2, 6, 6);
      } else if (m.armed) {
        const armSpan = m.shieldPiercing ? 5 : 3;
        ctx.fillStyle = pl.empowered ? '#7df4ff' : m.shieldPiercing ? '#f4cc7a' : palColor;
        ctx.fillRect(gx - armSpan, gy, armSpan * 2 + 2, 2);
        ctx.fillRect(gx, gy - armSpan, 2, armSpan * 2 + 2);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(gx, gy, 2, 2);
      } else {
        const prePct = clamp(
          (pl.iaijutsuCharge || 0) / Math.max(0.01, PLAYER_BLADE.iaijutsu.minChargeTime),
          0,
          1
        );
        const r = Math.max(2, Math.round((1 - prePct) * 7 + 2));
        ctx.fillStyle = palColor;
        ctx.fillRect(gx - r, gy, 2, 2);
        ctx.fillRect(gx + r, gy, 2, 2);
        ctx.fillRect(gx, gy - r, 2, 2);
        ctx.fillRect(gx, gy + r, 2, 2);
      }
    }

    // Under-character player health bars & co-op identity markers render crisply on the device-pixel overlay.

    // Smash Bros. Shrinking & Color-Shifting Endurance Bubble!
    if (pl.shieldActive) {
      const br = getShieldBubbleRadius(pl);
      const by = iy - 10;
      const isPower = pl.shieldPowerWindow > 0;
      const bCol = isPower ? '#ffffff' : getShieldBubbleColor(pl);
      const lowFlicker = pl.shieldEndurance < 22 && Math.floor(state.time * 24) % 2 === 0;

      ctx.save();
      ctx.globalAlpha = pl.shieldHitFlash > 0 ? 0.44 : isPower ? 0.32 : lowFlicker ? 0.14 : 0.22;
      ctx.fillStyle = bCol;
      ctx.beginPath();
      ctx.arc(ix, by, br, 0, TAU);
      ctx.fill();

      ctx.globalAlpha = lowFlicker ? 0.62 : 0.95;
      ctx.strokeStyle = bCol;
      ctx.lineWidth = isPower || pl.shieldHitFlash > 0 ? 3 : 2;
      ctx.beginPath();
      ctx.arc(ix, by, br, 0, TAU);
      ctx.stroke();

      if (br >= 16) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(ix - Math.round(br * 0.55), by - Math.round(br * 0.55), 4, 2);
        ctx.fillRect(ix - Math.round(br * 0.55), by - Math.round(br * 0.55), 2, 4);
      }
      ctx.restore();
    }

    // Co-op Player Identity Markers are drawn in device pixels by drawCoopIdentityMarkers().
  }

  function drawEnemy(e) {
    if (!atlas.loaded || !e) return;

    let flinchOx = 0;
    let flinchOy = 0;
    if ((e.flinchTimer || 0) > 0) {
      const fMax = e.isBoss ? 0.075 : 0.11;
      const fPct = clamp(e.flinchTimer / fMax, 0, 1);
      const fMag = (e.isBoss ? 2.2 : 4.2) * Math.sin(fPct * Math.PI);
      const fAng = e.flinchAngle || 0;
      flinchOx = Math.round(Math.cos(fAng) * fMag);
      flinchOy = Math.round(Math.sin(fAng) * fMag);
    }

    const inWindup =
      (typeof e.aiState === 'string' && e.aiState.includes('windup')) ||
      e.aiState === 'leap_crouch' ||
      e.aiState === 'blink_pre';

    // Distinct per-melee-attack windup poses (coiled lunge, sideways sweep cock,
    // overhead slam heave, alternating multi-combo stance, braced bull-charge vibration)
    let poseOx = 0;
    let poseOy = 0;
    let slamLiftPx = 0;
    const meleeAtk = e.meleeAttackType || '';
    if (inWindup && meleeAtk) {
      const wDur = e.windupDuration > 0 ? e.windupDuration : 0.5;
      const wProg = clamp(1 - (e.aiTimer || 0) / wDur, 0, 1);
      const sAng = Number.isFinite(e.strikeAngle)
        ? e.strikeAngle
        : (e.facing || 1) >= 0
        ? 0
        : Math.PI;
      if (meleeAtk === 'lunge') {
        poseOx = -Math.round(Math.cos(sAng) * (2 + wProg * 5));
        poseOy = -Math.round(Math.sin(sAng) * (1 + wProg * 3)) + 2;
      } else if (meleeAtk === 'wide_sweep') {
        const dir = e.sweepDir === -1 ? -1 : 1;
        const perpA = sAng - Math.PI * 0.5 * dir;
        poseOx = Math.round(Math.cos(perpA) * (2 + wProg * 5));
        poseOy = Math.round(Math.sin(perpA) * (2 + wProg * 4)) - 1;
      } else if (meleeAtk === 'ground_slam') {
        slamLiftPx = Math.round(3 + wProg * 9);
      } else if (meleeAtk === 'multi_combo') {
        const step = Math.max(1, e.meleeComboStep || 1);
        const total = Math.max(step, e.meleeComboTotal || 3);
        if (step >= total) {
          poseOx = -Math.round(Math.cos(sAng) * 4);
          poseOy = 2;
        } else {
          const leanSide = step % 2 === 1 ? -1 : 1;
          const perpA = sAng + Math.PI * 0.5 * leanSide;
          poseOx = Math.round(Math.cos(perpA) * 4);
          poseOy = Math.round(Math.sin(perpA) * 3);
        }
      } else if (meleeAtk === 'charge') {
        const jitter = (Math.floor(state.time * 32) % 2 === 0 ? 1 : -1) * 2;
        const perpA = sAng + Math.PI * 0.5;
        poseOx = -Math.round(Math.cos(sAng) * 4) + Math.round(Math.cos(perpA) * jitter);
        poseOy = -Math.round(Math.sin(sAng) * 2) + Math.round(Math.sin(perpA) * jitter) + 2;
      }
    }

    const ix = Math.round(e.x) + flinchOx + poseOx;
    const iy = Math.round(e.y) + flinchOy + poseOy;
    const shadowScale = slamLiftPx > 0 ? clamp(1 - slamLiftPx * 0.025, 0.72, 1) : 1;
    drawPixelShadow(
      Math.round(e.x),
      Math.round(e.y) + (e.isBoss ? 14 : 8),
      Math.round((e.isBoss ? 26 : 13) * shadowScale),
      Math.round((e.isBoss ? 10 : 5) * shadowScale)
    );

    const isFloatingBoss =
      e.bossKind === 'archon' || e.type === 'boss_sovereign' || e.type === 'midboss_prior';
    const floatBob = isFloatingBoss ? Math.round(Math.sin((e.animTime || 0) * 4) * 3) : 0;
    const footY = iy + (e.isBoss ? 14 : 8) - Math.round(e.z || 0) - slamLiftPx + floatBob;
    let group;
    let idx;

    if (e.isBoss) {
      const desc = getBossSpriteDescriptor(e);
      group = atlas.frames[desc.group] ? desc.group : e.spriteGroup || 'boss_idle';
      const frames = atlas.frames[group] || atlas.frames.boss_idle;
      idx = clamp(desc.idx, 0, frames.length - 1);
    } else {
      group = atlas.frames[e.spriteGroup] ? e.spriteGroup : `enemy_${e.type}`;
      if (!atlas.frames[group]) group = 'enemy_ghoul';
      idx = clamp(getEnemySpriteFrame(e), 0, atlas.frames[group].length - 1);
    }

    const invulnWardFlash =
      isBossInvulnerable(e) &&
      ((e.immuneFlashTimer || 0) > 0.13 || Math.floor(state.time * 10) % 8 === 0);
    const meleePoseFlash =
      inWindup &&
      ((meleeAtk === 'charge' && Math.floor(state.time * 18) % 3 === 0) ||
        (meleeAtk === 'ground_slam' && (e.aiTimer || 0) < 0.18 && Math.floor(state.time * 24) % 2 === 0));
    const spr =
      e.hurtFlash > 0 || invulnWardFlash || (e.shieldBlockFlash || 0) > 0.14 || meleePoseFlash
        ? atlas.tinted[group].white[idx]
        : (e.unblockableMove || e.aiState === 'summon_windup') && Math.floor(state.time * 16) % 2 === 0
        ? atlas.tinted[group].violet[idx]
        : e.spriteTint && atlas.tinted[group]?.[e.spriteTint]?.[idx]
        ? atlas.tinted[group][e.spriteTint][idx]
        : atlas.frames[group][idx];
    const spawnAlpha =
      e.spawnTimer > 0 ? clamp(1 - e.spawnTimer / (e.maxSpawnTimer || 0.5), 0.25, 1) : 1;
    drawAnchoredSprite(spr, ix, footY, e.spriteScale || 2, e.facing || 1, spawnAlpha);

    const headTopY = footY - (e.isBoss ? 104 : 48);

    // Sanguine Acolyte visible orb-assembly indicator
    if (e.type === 'acolyte' && e.aiState === 'windup') {
      const count = e.volleyCount || 1;
      for (let k = 0; k < count; k++) {
        const ox = ix + Math.round((k - (count - 1) * 0.5) * 10);
        const oy = headTopY - 6;
        ctx.fillStyle = '#09050d';
        ctx.fillRect(ox - 3, oy - 3, 6, 6);
        ctx.fillStyle = '#ff4f6d';
        ctx.fillRect(ox - 2, oy - 2, 4, 4);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(ox - 1, oy - 1, 2, 2);
      }
    }

    if (e.unblockableMove) {
      const gx = ix + (e.facing || 1) * 24;
      const gy = footY - 62;
      const arm = 9 + (Math.floor(state.time * 24) % 2) * 4;
      ctx.fillStyle = '#e59eff';
      ctx.fillRect(gx - arm, gy - 1, arm * 2, 3);
      ctx.fillRect(gx - 1, gy - arm, 3, arm * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(gx - 2, gy - 2, 5, 5);
    } else if (e.parryable) {
      const gx = ix + (e.facing || 1) * (e.isBoss ? 22 : 12);
      const gy = footY - (e.isBoss ? 58 : 28);
      const arm = 7 + (Math.floor(state.time * 24) % 2) * 3;
      ctx.fillStyle = '#7df4ff';
      ctx.fillRect(gx - arm, gy - 1, arm * 2, 2);
      ctx.fillRect(gx - 1, gy - arm, 2, arm * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(gx - 2, gy - 2, 4, 4);
    } else if (inWindup && !meleeAtk && e.aiState !== 'summon_windup') {
      ctx.font = '12px "SanctumPixel", monospace';
      ctx.textAlign = 'center';
      const isHeavyWarn = e.tier === 'heavy' || e.tier === 'aoe' || (e.tokenHeld || 0) >= 1.5;
      const label = isHeavyWarn ? '!!' : '!';
      const col = isHeavyWarn ? '#ff9836' : '#ff8fa3';
      ctx.fillStyle = '#06030a';
      ctx.fillText(label, ix + 2, headTopY - 2);
      ctx.fillStyle = col;
      ctx.fillText(label, ix, headTopY - 4);
    }

    if (e.aiState === 'stagger') {
      ctx.fillStyle = '#7df4ff';
      for (let s = 0; s < 3; s++) {
        const a = state.time * 6 + (s * TAU) / 3;
        ctx.fillRect(
          Math.round(ix + Math.cos(a) * 12) - 2,
          Math.round(headTopY + Math.sin(a) * 4) - 2,
          4,
          4
        );
      }
    }

    if (!e.isBoss && e.hp < e.maxHp) {
      const bw = e.isElite ? 34 : e.tier === 'heavy' ? 32 : 24;
      const bx = ix - (bw >> 1);
      const by = headTopY + 2;
      ctx.fillStyle = '#08050c';
      ctx.fillRect(bx - 1, by - 1, bw + 2, 6);
      ctx.fillStyle =
        e.aiState === 'stagger' ? '#7df4ff' : e.isElite ? '#f4cc7a' : '#e02443';
      ctx.fillRect(bx, by, Math.max(2, Math.round(bw * clamp(e.hp / e.maxHp, 0, 1))), 4);
    }
  }

  function drawProjectileGalleryOverlay() {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const cx = Math.round(ARENA.w * 0.5);
    const drawBanner = (y, text) => {
      ctx.fillStyle = '#09070b';
      ctx.fillRect(cx - 560, y - 16, 1120, 28);
      ctx.fillStyle = '#2d2333';
      ctx.fillRect(cx - 558, y - 14, 1116, 2);
      ctx.fillStyle = '#f2eadf';
      ctx.font = '13px "SanctumPixel", monospace';
      ctx.fillText(text, cx, y);
    };

    drawBanner(120, '1. COLOR = EFFECT  (MATCHES REAL PARRY / SHIELD LOGIC)');
    drawBanner(340, '2. SIZE = DAMAGE  (SMALL <=24  ·  MEDIUM 25-39  ·  LARGE >=40)');
    drawBanner(572, '3. SHAPE = BEHAVIOR FAMILY  &  MOVEMENT PATTERNS');

    for (let i = 0; i < state.projectiles.length; i++) {
      const p = state.projectiles[i];
      if (!p || !p._gallery) continue;
      const px = Math.round(p.x);
      const py = Math.round(p.y);
      // Clean non-overlapping pixel specimen plate with generous headroom for large 5x sprites
      ctx.fillStyle = 'rgba(9, 7, 11, 0.76)';
      ctx.fillRect(px - 86, py - 48, 172, 128);
      ctx.strokeStyle = '#3c3044';
      ctx.lineWidth = 2;
      ctx.strokeRect(px - 86, py - 48, 172, 128);

      ctx.font = '8.5px "SanctumPixel", monospace';
      ctx.fillStyle = '#f2eadf';
      ctx.fillText(p._label || '', px, py + 54);
      ctx.font = '7.5px "SanctumPixel", monospace';
      ctx.fillStyle = '#a39ba3';
      ctx.fillText(p._sub || '', px, py + 69);
    }
    ctx.restore();
  }

  function drawProjectile(p) {
    drawProjectileSprite(ctx, p, state.time);
  }

  function drawPixelReticle(mx, my) {
    const col = state.parryAlertActive
      ? '#7df4ff'
      : player.empowered
      ? '#7df4ff'
      : state.lockedTarget
      ? '#ff4f6d'
      : '#f2eadf';

    ctx.fillStyle = '#06030a';
    ctx.fillRect(mx - 11, my - 1, 7, 4);
    ctx.fillRect(mx + 5, my - 1, 7, 4);
    ctx.fillRect(mx - 1, my - 11, 4, 7);
    ctx.fillRect(mx - 1, my + 5, 4, 7);

    ctx.fillStyle = col;
    ctx.fillRect(mx - 10, my - 1, 6, 2);
    ctx.fillRect(mx + 4, my - 1, 6, 2);
    ctx.fillRect(mx - 1, my - 10, 2, 6);
    ctx.fillRect(mx - 1, my + 4, 2, 6);
    ctx.fillRect(mx - 1, my - 1, 2, 2);
  }

  // --------------------------------------------------------------------------
  // 16. KEYBOARD, MOUSE & MOBILE MULTI-TOUCH EVENT HANDLERS
  // --------------------------------------------------------------------------
  const touchLayout = {
    vw: 0,
    vh: 0,
    splitX: 430,
    zoneTop: 56,
    joySize: 100,
    joyHalf: 50,
    joyMinX: 60,
    joyMaxX: 180,
    joyMinY: 140,
    joyMaxY: 320,
    joyHomeX: 80,
    joyHomeY: 300,
    joyX: 80,
    joyY: 300,
    joyCustom: false,
    slashSize: 78,
    slashR: 39,
    secSize: 62,
    secR: 31,
    gap: 16,
    dashOffX: -88,
    dashOffY: 12,
    parryOffX: -33,
    parryOffY: -82,
    actMinX: 700,
    actMaxX: 850,
    actMinY: 170,
    actMaxY: 340,
    actHomeX: 820,
    actHomeY: 320,
    actX: 820,
    actY: 320,
    actCustom: false
  };

  function applyTouchPositions() {
    if (ui.touchJoyZone) {
      ui.touchJoyZone.style.left = '0px';
      ui.touchJoyZone.style.top = `${touchLayout.zoneTop}px`;
      ui.touchJoyZone.style.width = `${touchLayout.splitX}px`;
    }
    if (ui.touchActionZone) {
      ui.touchActionZone.style.left = `${touchLayout.splitX}px`;
      ui.touchActionZone.style.top = `${touchLayout.zoneTop}px`;
      ui.touchActionZone.style.width = `${Math.max(1, touchLayout.vw - touchLayout.splitX)}px`;
    }
    if (ui.touchJoyBase) {
      ui.touchJoyBase.style.setProperty('--joy-size', `${touchLayout.joySize}px`);
      ui.touchJoyBase.style.left = `${Math.round(touchLayout.joyX - touchLayout.joyHalf)}px`;
      ui.touchJoyBase.style.top = `${Math.round(touchLayout.joyY - touchLayout.zoneTop - touchLayout.joyHalf)}px`;
      ui.touchJoyBase.style.bottom = 'auto';
    }
    if (ui.touchActions) {
      ui.touchActions.style.setProperty('--act-slash', `${touchLayout.slashSize}px`);
      ui.touchActions.style.setProperty('--act-sec', `${touchLayout.secSize}px`);
      ui.touchActions.style.setProperty('--dash-ox', `${touchLayout.dashOffX}px`);
      ui.touchActions.style.setProperty('--dash-oy', `${touchLayout.dashOffY}px`);
      ui.touchActions.style.setProperty('--parry-ox', `${touchLayout.parryOffX}px`);
      ui.touchActions.style.setProperty('--parry-oy', `${touchLayout.parryOffY}px`);
      ui.touchActions.style.left = `${Math.round(touchLayout.actX - touchLayout.splitX)}px`;
      ui.touchActions.style.top = `${Math.round(touchLayout.actY - touchLayout.zoneTop)}px`;
    }
  }

  const safeAreaProbe = { el: null };
  function readSafeAreaInset(side) {
    try {
      if (!safeAreaProbe.el) {
        const el = document.createElement('div');
        el.setAttribute('aria-hidden', 'true');
        el.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:0;';
        document.body.appendChild(el);
        safeAreaProbe.el = el;
      }
      const el = safeAreaProbe.el;
      el.style.paddingLeft = '0px';
      el.style.paddingBottom = '0px';
      if (side === 'left') el.style.paddingLeft = 'env(safe-area-inset-left, 0px)';
      else el.style.paddingBottom = 'env(safe-area-inset-bottom, 0px)';
      const cs = getComputedStyle(el);
      const v = parseFloat(side === 'left' ? cs.paddingLeft : cs.paddingBottom) || 0;
      return Math.max(0, Math.round(v));
    } catch {
      return 0;
    }
  }

  function layoutTouchControls(resetToHome = false) {
    const vp = getViewportMetrics();
    const vw = vp.width;
    const vh = vp.height;
    const dimsChanged = touchLayout.vw !== vw || touchLayout.vh !== vh;
    touchLayout.vw = vw;
    touchLayout.vh = vh;

    const pauseRect = ui.btnPause?.getBoundingClientRect();
    const utilClearBottom =
      pauseRect && pauseRect.height > 0
        ? Math.ceil(pauseRect.bottom)
        : Math.round(clamp(vh * 0.022, 6, 10) + clamp(vh * 0.098, 36, 40) + 4);

    const dashPipsRect = document.getElementById('dash-pips')?.getBoundingClientRect();
    const hudLeftBottom =
      dashPipsRect && dashPipsRect.height > 0
        ? Math.ceil(dashPipsRect.bottom)
        : Math.round(clamp(vh * 0.022, 6, 10) + clamp(vh * 0.085, 32, 42) + 8);

    const splitX = Math.round(vw * 0.58);
    const zoneTop = Math.max(utilClearBottom + 6, hudLeftBottom + 6, Math.round(clamp(vh * 0.14, 46, 64)));
    touchLayout.splitX = splitX;
    touchLayout.zoneTop = zoneTop;

    const fairRect = getFairViewportScreenRect(vw, vh);
    const sideGutter = fairRect.sideGutter;
    const hudPadX = ui.hud
      ? Math.max(8, Math.round(parseFloat(getComputedStyle(ui.hud).paddingRight) || 8))
      : 8;

    // Floating left joystick: can spawn ANYWHERE in the left 58% zone!
    const joySize = userSettings.stickMode === 'floating'
      ? Math.round(clamp(vh * 0.29, 92, 120))
      : Math.round(clamp(vh * 0.36, 118, 156));
    const joyHalf = joySize * 0.5;
    const joyMinX = Math.round(joyHalf + 6);
    const joyMaxX = Math.max(joyMinX, Math.round(splitX - joyHalf - 4));
    const joyMinY = Math.round(zoneTop + joyHalf + 6);
    const joyMaxY = Math.max(joyMinY, Math.round(vh - joyHalf - 6));
    const joyHomeX = clamp(Math.round(Math.max(joyHalf + hudPadX + 14, vw * 0.14)), joyMinX, joyMaxX);
    const joyHomeY = clamp(Math.round(vh - joyHalf - clamp(vh * 0.08, 16, 36)), joyMinY, joyMaxY);
    const safeL = readSafeAreaInset('left');
    const safeB = readSafeAreaInset('bottom');

    touchLayout.joySize = joySize;
    touchLayout.joyHalf = joyHalf;
    touchLayout.joyMinX = joyMinX;
    touchLayout.joyMaxX = joyMaxX;
    touchLayout.joyMinY = joyMinY;
    touchLayout.joyMaxY = joyMaxY;
    touchLayout.joyHomeX = clamp(joyHomeX + safeL, joyMinX, joyMaxX);
    touchLayout.joyHomeY = clamp(joyHomeY - safeB, joyMinY, joyMaxY);

    // Right thumb-arc action cluster: substantially larger (76-88px primary, 72-80px secondary)
    const slashSize = Math.round(clamp(vh * 0.225, 76, 88));
    const secSize = Math.round(clamp(vh * 0.195, 72, 80));
    const gap = Math.round(clamp(vh * 0.042, 14, 22));
    const slashR = slashSize * 0.5;
    const secR = secSize * 0.5;
    const arcDist = slashR + secR + gap;

    const dashOffX = -Math.round(arcDist * 0.99);
    const dashOffY = Math.round(arcDist * 0.13);
    const parryOffX = -Math.round(arcDist * 0.36);
    const parryOffY = -Math.round(arcDist * 0.93);

    const leftReach = Math.abs(dashOffX) + secR;
    const rightReach = slashR;
    const topReach = Math.abs(parryOffY) + secR;
    const botReach = Math.max(slashR, dashOffY + secR);

    const actMaxX = Math.round(vw - rightReach - Math.max(10, hudPadX));
    const actMinX = Math.min(
      actMaxX,
      Math.max(Math.round(splitX + leftReach + 6), Math.round(actMaxX - Math.min(168, vw * 0.22)))
    );
    const actMinY = Math.max(Math.round(utilClearBottom + 16 + topReach), Math.round(vh * 0.40));
    const actMaxY = Math.max(actMinY, Math.round(vh - botReach - 10));

    const slashRightMargin = Math.round(Math.max(hudPadX + 12, vw * 0.068));
    const actHomeX = clamp(Math.round(vw - rightReach - slashRightMargin), actMinX, actMaxX);
    const actHomeY = clamp(Math.round(vh - botReach - clamp(vh * 0.115, 20, 52)), actMinY, actMaxY);

    touchLayout.slashSize = slashSize;
    touchLayout.slashR = slashR;
    touchLayout.secSize = secSize;
    touchLayout.secR = secR;
    touchLayout.gap = gap;
    touchLayout.dashOffX = dashOffX;
    touchLayout.dashOffY = dashOffY;
    touchLayout.parryOffX = parryOffX;
    touchLayout.parryOffY = parryOffY;
    touchLayout.actMinX = actMinX;
    touchLayout.actMaxX = actMaxX;
    touchLayout.actMinY = actMinY;
    touchLayout.actMaxY = actMaxY;
    touchLayout.actHomeX = actHomeX;
    touchLayout.actHomeY = actHomeY;

    if (resetToHome || dimsChanged || !touchLayout.joyCustom) {
      touchLayout.joyX = touchLayout.joyHomeX;
      touchLayout.joyY = touchLayout.joyHomeY;
      if (resetToHome || dimsChanged) touchLayout.joyCustom = false;
    } else {
      touchLayout.joyX = clamp(touchLayout.joyX, joyMinX, joyMaxX);
      touchLayout.joyY = clamp(touchLayout.joyY, joyMinY, joyMaxY);
    }

    // Right-side action controls stay static in place at their fixed ergonomic position
    touchLayout.actX = actHomeX;
    touchLayout.actY = actHomeY;
    touchLayout.actCustom = false;

    applyTouchPositions();
  }

  function placeJoyAnchor(clientX, clientY) {
    touchLayout.joyX = clamp(Math.round(clientX), touchLayout.joyMinX, touchLayout.joyMaxX);
    touchLayout.joyY = clamp(Math.round(clientY), touchLayout.joyMinY, touchLayout.joyMaxY);
    touchLayout.joyCustom = true;
    applyTouchPositions();
  }

  function syncKeyboardOpenState() {
    const vp = getViewportMetrics();
    const focused = isTextInputFocused();
    const vv = window.visualViewport;
    const viewportShrunk = Boolean(vv && vv.height < window.innerHeight * 0.78);
    const kbOpen = Boolean(
      focused && (vp.height <= 320 || viewportShrunk || input.mode === 'touch' || prefersTouch)
    );
    const kbLandscape = Boolean(kbOpen && vp.width > vp.height);

    document.body.classList.toggle('kb-open', kbOpen);
    document.body.classList.toggle('kb-landscape', kbLandscape);

    for (const grp of document.querySelectorAll('.lobby-field-group.kb-focus-group')) {
      grp.classList.remove('kb-focus-group');
    }
    if (kbOpen && document.activeElement) {
      const parentGroup = document.activeElement.closest('.lobby-field-group');
      if (parentGroup) parentGroup.classList.add('kb-focus-group');
      const openModal = document.activeElement.closest('.modal-screen');
      if (openModal) openModal.scrollTop = 0;
      const openPanel = document.activeElement.closest('.px-panel');
      if (openPanel) openPanel.scrollTop = 0;
    }
  }

  function resize() {
    const vp = getViewportMetrics();
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    setProjectileCacheDpr(dpr);
    state.dpr = dpr;
    state.cssWidth = vp.width;
    state.cssHeight = vp.height;
    const backW = Math.max(1, Math.round(vp.width * dpr));
    const backH = Math.max(1, Math.round(vp.height * dpr));
    canvas.width = backW;
    canvas.height = backH;
    canvas.style.width = `${vp.width}px`;
    canvas.style.height = `${vp.height}px`;
    state.viewScale = computeViewScale(backW, backH);

    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--vv-top', `${vp.offsetTop}px`);
    rootStyle.setProperty('--vv-left', `${vp.offsetLeft}px`);
    rootStyle.setProperty('--vv-w', `${vp.width}px`);
    rootStyle.setProperty('--vv-h', `${vp.height}px`);
    rootStyle.setProperty('--vh', `${(vp.height / 100).toFixed(4)}px`);

    const fairRect = getFairViewportScreenRect(vp.width, vp.height);
    const sideGutter = fairRect.sideGutter;
    const bottomGutter = Math.max(0, vp.height - fairRect.bottom);
    rootStyle.setProperty('--side-gutter', `${sideGutter}px`);
    rootStyle.setProperty('--arena-top', `${fairRect.top}px`);
    rootStyle.setProperty('--arena-bottom', `${bottomGutter}px`);
    rootStyle.setProperty('--arena-h', `${fairRect.height}px`);

    document.body.classList.toggle('compact-vh', vp.height <= 480);
    document.body.classList.toggle('landscape-gutters', sideGutter >= 96);
    uiScaleRuntimeReady = true;
    applyUnifiedUiScale(vp.width, vp.height);
    titleGate?.resize(vp.width, vp.height);
    syncRotatePrompt();

    syncKeyboardOpenState();
    snapCameraToViewport(false);
    layoutTouchControls(false);
    if (typeof syncFullscreenButton === 'function') syncFullscreenButton();
    if (net.connected && ui.lobbyScreen && !ui.lobbyScreen.classList.contains('hidden')) {
      renderLobbyModal();
    }
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  if (typeof ResizeObserver === 'function') {
    const appEl = document.getElementById('app');
    if (appEl) {
      const appResizeObserver = new ResizeObserver(() => resize());
      appResizeObserver.observe(appEl);
    }
  }
  document.addEventListener('focusin', () => {
    syncKeyboardOpenState();
    setTimeout(syncKeyboardOpenState, 60);
    setTimeout(syncKeyboardOpenState, 220);
  });
  document.addEventListener('focusout', () => {
    setTimeout(syncKeyboardOpenState, 50);
  });
  document.addEventListener('pointerdown', (e) => {
    if (isTextInputFocused() && !e.target.closest('input, textarea, button, form')) {
      document.activeElement?.blur();
    }
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', resize);
    window.visualViewport.addEventListener('scroll', resize);
  }
  resize();

  function isTextInputFocused() {
    const el = document.activeElement;
    return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'));
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyF' || (!e.code && (e.key === 'f' || e.key === 'F'))) {
      const editable = (el) =>
        Boolean(
          el &&
            (el.isContentEditable ||
              el.tagName === 'INPUT' ||
              el.tagName === 'TEXTAREA' ||
              el.tagName === 'SELECT')
        );
      if (editable(e.target) || editable(document.activeElement)) return;
      if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        input.keys.KeyF = true;
        syncKeycapPressedVisuals();
        toggleFullscreen();
      }
      return;
    }

    if (e.code === 'Escape') {
      // A held key acts once. Keyboard Lock still lets the browser exit after ~2 s.
      if (e.repeat) {
        e.preventDefault();
        return;
      }
      // The browser already consumed this press to leave fullscreen and pause.
      if (escapeConsumedByFullscreenExit) {
        escapeConsumedByFullscreenExit = false;
        if (performance.now() - lastFullscreenExitAt < 500) {
          e.preventDefault();
          return;
        }
      }
    }

    if (isTextInputFocused()) {
      if (e.code === 'Escape') document.activeElement.blur();
      return;
    }

    if (!e.repeat) {
      input.keyOrder[e.code] = ++input.keySeq;
    }
    input.keys[e.code] = true;

    const isMoveKey =
      e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD';
    const isSlashKey = e.code === 'KeyJ';
    const isShieldKey = e.code === 'KeyK';
    const isDashKey = e.code === 'Space';

    if (isSlashKey || isShieldKey || isDashKey || (input.mode === 'touch' && isMoveKey)) {
      setInputMode('keyboard');
    }

    if (state.mode === 'playing' && state.waveIndex === 0 && state.keycapHint.active) {
      if (isMoveKey) state.keycapHint.moved = true;
      if (isSlashKey || isShieldKey || isDashKey) state.keycapHint.usedCombat = true;
    }
    syncKeycapPressedVisuals();

    const lobbyHidden = !ui.lobbyScreen || ui.lobbyScreen.classList.contains('hidden');

    if (state.mode === 'entering') {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape') {
        e.preventDefault();
        skipPlayTransition();
      }
      return;
    }

    const activeModal = getActiveMenuModal();
    if (activeModal && !isTextInputFocused()) {
      if (e.code === 'ArrowDown' || e.code === 'KeyS' || e.code === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault();
        moveModalSelection(activeModal, 1);
        return;
      }
      if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault();
        moveModalSelection(activeModal, -1);
        return;
      }
      if (e.code === 'Enter' || e.code === 'Space') {
        const items = getModalMenuItems(activeModal);
        const sel = items.find((el) => el.classList.contains('is-selected')) || items[0];
        if (sel) {
          e.preventDefault();
          sel.click();
          return;
        }
      }
    }

    if (e.code === 'Enter') {
      if (
        state.mode === 'title' &&
        lobbyHidden &&
        ui.leaderboardScreen.classList.contains('hidden')
      ) {
        // Title PLAY uses SPACE exclusively
        e.preventDefault();
        return;
      }
      if (state.mode === 'gameover' && ui.leaderboardScreen.classList.contains('hidden')) {
        e.preventDefault();
        if (net.active) {
          net.returnToLobby();
          handleCoopReturnedToLobby();
        } else {
          startNewRun(false);
        }
        return;
      }
    }

    if (isDashKey) {
      e.preventDefault();
      ui.titleSpaceKey?.classList.add('pressed');
      const settingsHidden = !ui.settingsScreen || ui.settingsScreen.classList.contains('hidden');
      if (
        state.mode === 'title' &&
        atlas.loaded &&
        lobbyHidden &&
        settingsHidden &&
        ui.leaderboardScreen.classList.contains('hidden')
      ) {
        if (!e.repeat) beginPlayTransition();
      } else if (
        state.mode === 'gameover' &&
        !e.repeat &&
        ui.leaderboardScreen.classList.contains('hidden')
      ) {
        if (net.active) {
          net.returnToLobby();
          handleCoopReturnedToLobby();
        } else {
          startNewRun(false);
        }
      } else if (state.mode === 'playing' && !state.coopMenuOpen && !e.repeat) {
        input.dashQueued = 0.22;
      }
    } else if (isSlashKey) {
      e.preventDefault();
      if (state.mode === 'playing' && !state.coopMenuOpen && !e.repeat) {
        updateAiming();
        input.slashQueued = 0.22;
        input.freshSlashQueued = 0.22;
        input.slashHoldTime = 0;
        input.iaijutsuArmed = true;
        input.slashReleaseQueued = false;
      }
    } else if (isShieldKey) {
      e.preventDefault();
      if (state.mode === 'playing' && !state.coopMenuOpen && !e.repeat) {
        input.shieldPressQueued = 0.18;
      }
    } else if (e.code === 'Escape' || e.code === 'KeyP') {
      if (e.code === 'Escape') {
        if (isModalVisible(ui.rotatePrompt)) {
          ui.btnRotateDismiss?.click();
        } else if (isModalVisible(ui.settingsScreen)) {
          closeSettingsModal();
        } else if (isModalVisible(ui.leaderboardScreen)) {
          closeLeaderboardModal();
        } else if (isModalVisible(ui.lobbyInvitePanel)) {
          closeInvitePanel();
        } else if (!lobbyHidden && !net.connected) {
          closeLobbyModal();
        } else if (isModalVisible(ui.pauseScreen) && isModalVisible(ui.pauseConfirmBox)) {
          hidePauseConfirm();
        } else if (isModalVisible(ui.pauseScreen)) {
          closePauseMenu();
        } else if (state.mode === 'playing') {
          openPauseMenu();
        }
      } else {
        const subModalOpen =
          isModalVisible(ui.settingsScreen) ||
          isModalVisible(ui.leaderboardScreen) ||
          !lobbyHidden ||
          isModalVisible(ui.rotatePrompt);
        if (!subModalOpen) {
          if (isModalVisible(ui.pauseScreen) && isModalVisible(ui.pauseConfirmBox)) {
            hidePauseConfirm();
          } else if (isModalVisible(ui.pauseScreen)) {
            closePauseMenu();
          } else if (state.mode === 'playing') {
            openPauseMenu();
          }
        }
      }
    } else if (e.code === 'KeyR') {
      if (state.mode === 'gameover' && ui.leaderboardScreen.classList.contains('hidden')) {
        if (net.active) {
          net.returnToLobby();
          handleCoopReturnedToLobby();
        } else {
          startNewRun(false);
        }
      }
    } else if (e.code === 'KeyM') {
      toggleMute();
    }
  });

  window.addEventListener('keyup', (e) => {
    input.keys[e.code] = false;
    if (e.code === 'Space') {
      ui.titleSpaceKey?.classList.remove('pressed');
    }
    if (e.code === 'KeyJ' && player.attackState === 'iaijutsu_charge') {
      input.slashReleaseQueued = true;
    }
    syncKeycapPressedVisuals();
  });

  function clearAllTransientInputs() {
    for (const k of Object.keys(input.keys)) input.keys[k] = false;
    ui.titleSpaceKey?.classList.remove('pressed');
    input.slashHeld = false;
    input.shieldHeld = false;
    input.slashQueued = 0;
    input.freshSlashQueued = 0;
    input.slashHoldTime = 0;
    input.iaijutsuArmed = false;
    input.slashReleaseQueued = false;
    input.lastSlashReleaseAngle = null;
    input.shieldPressQueued = 0;
    input.dashQueued = 0;
    syncKeycapPressedVisuals();
    resetTouchInputs();
  }

  window.addEventListener('blur', clearAllTransientInputs);
  window.addEventListener('pagehide', clearAllTransientInputs);
  document.addEventListener('visibilitychange', () => {
    music.setTabHidden(Boolean(document.hidden));
    if (document.hidden) {
      clearAllTransientInputs();
    } else {
      lastTs = performance.now();
    }
  });

  function updatePointerCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    input.mouseX = (e.clientX - rect.left) * scaleX;
    input.mouseY = (e.clientY - rect.top) * scaleY;
  }

  // Never hijack keyboard-first mode on passive cursor movement — only switch to mouse on canvas click!
  canvas.addEventListener('mousemove', (e) => {
    updatePointerCanvasCoords(e);
  });

  canvas.addEventListener('mousedown', (e) => {
    if (input.mode === 'touch') return;
    setInputMode('mouse');
    updatePointerCanvasCoords(e);
    if (state.mode !== 'playing') return;
    if (e.button === 0) {
      input.slashHeld = true;
      input.slashQueued = 0.22;
      input.freshSlashQueued = 0.22;
      input.slashHoldTime = 0;
      input.iaijutsuArmed = true;
      input.slashReleaseQueued = false;
    } else if (e.button === 2) {
      input.shieldHeld = true;
      input.shieldPressQueued = 0.18;
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) {
      input.slashHeld = false;
      if (player.attackState === 'iaijutsu_charge') {
        input.slashReleaseQueued = true;
      }
    }
    if (e.button === 2) input.shieldHeld = false;
  });

  window.addEventListener('contextmenu', (e) => {
    const tgt = e.target;
    const isEditable =
      tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable);
    if (!isEditable && (tgt === canvas || state.mode === 'playing' || ui.touchControls?.contains(tgt))) {
      e.preventDefault();
    }
  });

  function clearJoyDirClasses() {
    ui.touchJoyBase.classList.remove('dir-n', 'dir-s', 'dir-e', 'dir-w');
  }

  function syncActionClusterActive() {
    const anyActive =
      input.slashTouchId !== null || input.parryTouchId !== null || input.dashTouchId !== null;
    ui.touchActions?.classList.toggle('active', anyActive);
  }

  function resetTouchInputs() {
    input.joyId = null;
    input.joyDX = 0;
    input.joyDY = 0;
    input.joyMag = 0;
    input.slashTouchId = null;
    input.slashDragAngle = null;
    input.parryTouchId = null;
    input.dashTouchId = null;
    ui.touchJoyBase.classList.remove('active', 'moving');
    clearJoyDirClasses();
    ui.touchJoyKnob.style.transform = 'translate(0px, 0px)';
    ui.touchSlash.classList.remove('pressed');
    ui.touchParry.classList.remove('pressed');
    ui.touchDash.classList.remove('pressed');
    ui.touchActions?.classList.remove('active');
    applyTouchPositions();
  }

  window.addEventListener(
    'touchstart',
    () => {
      if (input.mode !== 'touch') setInputMode('touch');
      sfx.ensure();
    },
    { passive: true }
  );


  function applyFixedJoyFromPoint(clientX, clientY) {
    const maxJoyR = getMaxJoyRadius();
    let dx = clientX - input.joyOriginX;
    let dy = clientY - input.joyOriginY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxJoyR);
    const ang = Math.atan2(dy, dx);
    const kx = Math.round(Math.cos(ang) * clamped);
    const ky = Math.round(Math.sin(ang) * clamped);
    ui.touchJoyKnob.style.transform = 'translate(' + kx + 'px, ' + ky + 'px)';
    const norm = maxJoyR > 0 ? clamped / maxJoyR : 0;
    if (norm < 0.12) {
      input.joyDX = 0;
      input.joyDY = 0;
      input.joyMag = 0;
      ui.touchJoyBase.classList.remove('moving');
      clearJoyDirClasses();
    } else {
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      input.joyDX = cosA * norm;
      input.joyDY = sinA * norm;
      input.joyMag = norm;
      ui.touchJoyBase.classList.add('moving');
      ui.touchJoyBase.classList.toggle('dir-e', cosA > 0.35);
      ui.touchJoyBase.classList.toggle('dir-w', cosA < -0.35);
      ui.touchJoyBase.classList.toggle('dir-s', sinA > 0.35);
      ui.touchJoyBase.classList.toggle('dir-n', sinA < -0.35);
    }
  }

  function getMaxJoyRadius() {
    const baseW = touchLayout.joySize || ui.touchJoyBase.offsetWidth || 100;
    return Math.max(36, Math.round(baseW * 0.42));
  }
  function triggerHaptic(ms = 12) {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(ms);
      }
    } catch {}
  }

  // Left Floating Pixel Thumbstick (freely appears where pressed, clamped toward bottom-left corner, soft drag-leash)
  ui.touchJoyZone.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
      setInputMode('touch');
      if (input.joyId !== null) return;
      const t = e.changedTouches[0];
      input.joyId = t.identifier;
      if (userSettings.stickMode === 'floating') {
        placeJoyAnchor(t.clientX, t.clientY);
        input.joyOriginX = t.clientX;
        input.joyOriginY = t.clientY;
      } else {
        touchLayout.joyCustom = false;
        touchLayout.joyX = touchLayout.joyHomeX;
        touchLayout.joyY = touchLayout.joyHomeY;
        applyTouchPositions();
        input.joyOriginX = touchLayout.joyX;
        input.joyOriginY = touchLayout.joyY;
        triggerHaptic(12);
      }

      ui.touchJoyBase.classList.add('active');
      ui.touchJoyBase.classList.remove('moving');
      clearJoyDirClasses();
      ui.touchJoyKnob.style.transform = 'translate(0px, 0px)';
      if (userSettings.stickMode !== 'floating') {
        applyFixedJoyFromPoint(t.clientX, t.clientY);
      }
    },
    { passive: false }
  );

  ui.touchJoyZone.addEventListener(
    'touchmove',
    (e) => {
      e.preventDefault();
      const maxJoyR = getMaxJoyRadius();
      const leashR = maxJoyR * 1.15;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === input.joyId) {
          let dx = t.clientX - input.joyOriginX;
          let dy = t.clientY - input.joyOriginY;
          let dist = Math.hypot(dx, dy);

          const fixedStick = userSettings.stickMode !== 'floating';
          // Softly leash the floating reticle when thumb drifts far so direction reversals stay instant
          if (!fixedStick && dist > leashR) {
            const angL = Math.atan2(dy, dx);
            const pull = dist - leashR;
            input.joyOriginX += Math.cos(angL) * pull;
            input.joyOriginY += Math.sin(angL) * pull;
            placeJoyAnchor(input.joyOriginX, input.joyOriginY);
            dx = t.clientX - input.joyOriginX;
            dy = t.clientY - input.joyOriginY;
            dist = Math.hypot(dx, dy);
          }

          const clamped = Math.min(dist, maxJoyR);
          const ang = Math.atan2(dy, dx);
          const kx = Math.round(Math.cos(ang) * clamped);
          const ky = Math.round(Math.sin(ang) * clamped);

          ui.touchJoyKnob.style.transform = `translate(${kx}px, ${ky}px)`;

          const norm = clamped / maxJoyR;
          const dead = fixedStick ? 0.12 : 0.15;
          if (norm < dead) {
            input.joyDX = 0;
            input.joyDY = 0;
            input.joyMag = 0;
            ui.touchJoyBase.classList.remove('moving');
            clearJoyDirClasses();
          } else {
            const cosA = Math.cos(ang);
            const sinA = Math.sin(ang);
            input.joyDX = cosA * norm;
            input.joyDY = sinA * norm;
            input.joyMag = norm;
            ui.touchJoyBase.classList.add('moving');
            ui.touchJoyBase.classList.toggle('dir-e', cosA > 0.35);
            ui.touchJoyBase.classList.toggle('dir-w', cosA < -0.35);
            ui.touchJoyBase.classList.toggle('dir-s', sinA > 0.35);
            ui.touchJoyBase.classList.toggle('dir-n', sinA < -0.35);
          }
        }
      }
    },
    { passive: false }
  );

  const endJoyTouch = (e) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === input.joyId) {
        input.joyId = null;
        input.joyDX = 0;
        input.joyDY = 0;
        input.joyMag = 0;
        ui.touchJoyBase.classList.remove('active', 'moving');
        clearJoyDirClasses();
        ui.touchJoyKnob.style.transform = 'translate(0px, 0px)';
        applyTouchPositions();
      }
    }
  };
  ui.touchJoyZone.addEventListener('touchend', endJoyTouch);
  ui.touchJoyZone.addEventListener('touchcancel', endJoyTouch);

  // Right Static Thumb-Arc Action Cluster (fixed ergonomic position with generous forgiving hit slop)
  const ACTION_SEC_SLOP = 24;
  const ACTION_SLASH_SLOP = 26;

  ui.touchActionZone.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
      setInputMode('touch');
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const tx = t.clientX;
        const ty = t.clientY;
        const slashX = touchLayout.actX;
        const slashY = touchLayout.actY;
        const dashX = slashX + touchLayout.dashOffX;
        const dashY = slashY + touchLayout.dashOffY;
        const parryX = slashX + touchLayout.parryOffX;
        const parryY = slashY + touchLayout.parryOffY;

        const dSlash = Math.hypot(tx - slashX, ty - slashY);
        const dDash = Math.hypot(tx - dashX, ty - dashY);
        const dParry = Math.hypot(tx - parryX, ty - parryY);

        const secHitR = touchLayout.secR + ACTION_SEC_SLOP;
        const slashHitR = touchLayout.slashR + ACTION_SLASH_SLOP;

        if (dParry <= secHitR && dParry <= dSlash && dParry <= dDash) {
          if (input.parryTouchId === null) {
            input.parryTouchId = t.identifier;
            ui.touchParry.classList.add('pressed');
            triggerHaptic(14);
            if (state.mode === 'playing' && !state.coopMenuOpen) {
              input.shieldPressQueued = 0.2;
            }
          }
        } else if (dDash <= secHitR && dDash <= dSlash && dDash < dParry) {
          if (input.dashTouchId === null) {
            input.dashTouchId = t.identifier;
            ui.touchDash.classList.add('pressed');
            triggerHaptic(10);
            if (state.mode === 'playing' && !state.coopMenuOpen) {
              input.dashQueued = 0.24;
            }
          }
        } else if (dSlash <= slashHitR) {
          if (input.slashTouchId === null) {
            input.slashTouchId = t.identifier;
            triggerHaptic(10);
            input.slashOriginX = tx;
            input.slashOriginY = ty;
            input.slashDragAngle = null;
            input.lastSlashReleaseAngle = null;
            ui.touchSlash.classList.add('pressed');
            if (state.mode === 'playing' && !state.coopMenuOpen) {
              input.slashQueued = 0.24;
              input.freshSlashQueued = 0.24;
              input.slashHoldTime = 0;
              input.iaijutsuArmed = true;
              input.slashReleaseQueued = false;
            }
          }
        }
      }
      syncActionClusterActive();
    },
    { passive: false }
  );

  ui.touchActionZone.addEventListener(
    'touchmove',
    (e) => {
      e.preventDefault();
      const slashX = touchLayout.actX;
      const slashY = touchLayout.actY;
      const dashX = slashX + touchLayout.dashOffX;
      const dashY = slashY + touchLayout.dashOffY;
      const parryX = slashX + touchLayout.parryOffX;
      const parryY = slashY + touchLayout.parryOffY;
      const secHitR = touchLayout.secR + ACTION_SEC_SLOP;
      const slashHitR = touchLayout.slashR + ACTION_SLASH_SLOP;

      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const tx = t.clientX;
        const ty = t.clientY;
        if (t.identifier === input.slashTouchId) {
          const dx = tx - input.slashOriginX;
          const dy = ty - input.slashOriginY;
          if (Math.hypot(dx, dy) > 16) {
            input.slashDragAngle = Math.atan2(dy, dx);
          }
        } else if (t.identifier === input.dashTouchId) {
          // Slide from Dash onto Slash or Parry
          const dSlash = Math.hypot(tx - slashX, ty - slashY);
          const dParry = Math.hypot(tx - parryX, ty - parryY);
          const dDash = Math.hypot(tx - dashX, ty - dashY);
          if (dDash > secHitR && dSlash <= slashHitR && input.slashTouchId === null) {
            input.dashTouchId = null;
            ui.touchDash.classList.remove('pressed');
            input.slashTouchId = t.identifier;
            input.slashOriginX = tx;
            input.slashOriginY = ty;
            ui.touchSlash.classList.add('pressed');
            triggerHaptic(10);
            if (state.mode === 'playing' && !state.coopMenuOpen) {
              input.slashQueued = 0.24;
              input.freshSlashQueued = 0.24;
              input.slashHoldTime = 0;
              input.iaijutsuArmed = true;
            }
          } else if (dDash > secHitR && dParry <= secHitR && input.parryTouchId === null) {
            input.dashTouchId = null;
            ui.touchDash.classList.remove('pressed');
            input.parryTouchId = t.identifier;
            ui.touchParry.classList.add('pressed');
            triggerHaptic(14);
            if (state.mode === 'playing' && !state.coopMenuOpen) {
              input.shieldPressQueued = 0.2;
            }
          }
        } else if (t.identifier === input.parryTouchId) {
          // Slide from Parry onto Slash or Dash
          const dSlash = Math.hypot(tx - slashX, ty - slashY);
          const dDash = Math.hypot(tx - dashX, ty - dashY);
          const dParry = Math.hypot(tx - parryX, ty - parryY);
          if (dParry > secHitR && dSlash <= slashHitR && input.slashTouchId === null) {
            input.parryTouchId = null;
            ui.touchParry.classList.remove('pressed');
            input.slashTouchId = t.identifier;
            input.slashOriginX = tx;
            input.slashOriginY = ty;
            ui.touchSlash.classList.add('pressed');
            triggerHaptic(10);
            if (state.mode === 'playing' && !state.coopMenuOpen) {
              input.slashQueued = 0.24;
              input.freshSlashQueued = 0.24;
              input.slashHoldTime = 0;
              input.iaijutsuArmed = true;
            }
          } else if (dParry > secHitR && dDash <= secHitR && input.dashTouchId === null) {
            input.parryTouchId = null;
            ui.touchParry.classList.remove('pressed');
            input.dashTouchId = t.identifier;
            ui.touchDash.classList.add('pressed');
            triggerHaptic(10);
            if (state.mode === 'playing' && !state.coopMenuOpen) {
              input.dashQueued = 0.24;
            }
          }
        }
      }
      syncActionClusterActive();
    },
    { passive: false }
  );

  const endActionTouch = (e) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const id = e.changedTouches[i].identifier;
      if (id === input.slashTouchId) {
        if (input.slashDragAngle !== null) {
          input.lastSlashReleaseAngle = input.slashDragAngle;
        }
        if (player.attackState === 'iaijutsu_charge') {
          input.slashReleaseQueued = true;
        }
        input.slashTouchId = null;
        input.slashDragAngle = null;
        ui.touchSlash.classList.remove('pressed');
      }
      if (id === input.parryTouchId) {
        input.parryTouchId = null;
        ui.touchParry.classList.remove('pressed');
      }
      if (id === input.dashTouchId) {
        input.dashTouchId = null;
        ui.touchDash.classList.remove('pressed');
      }
    }
    syncActionClusterActive();
  };
  ui.touchActionZone.addEventListener('touchend', endActionTouch);
  ui.touchActionZone.addEventListener('touchcancel', endActionTouch);
  window.addEventListener('touchend', endActionTouch, { passive: true });
  window.addEventListener('touchcancel', endActionTouch, { passive: true });
  window.addEventListener('touchend', endJoyTouch, { passive: true });
  window.addEventListener('touchcancel', endJoyTouch, { passive: true });

  function isFullscreenActive() {
    return Boolean(
      document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement
    );
  }

  function syncFullscreenButton() {
    const active = isFullscreenActive();

    if (ui.iconFsEnter && ui.iconFsExit) {
      ui.iconFsEnter.classList.toggle('hidden', active);
      ui.iconFsExit.classList.toggle('hidden', !active);
    }
    if (ui.btnFullscreen) {
      ui.btnFullscreen.classList.toggle('is-fullscreen', active);
      ui.btnFullscreen.setAttribute('aria-pressed', String(active));
      ui.btnFullscreen.setAttribute(
        'aria-label',
        active ? 'Exit fullscreen' : 'Toggle fullscreen'
      );
    }

    if (ui.iconTitleFsEnter && ui.iconTitleFsExit) {
      ui.iconTitleFsEnter.classList.toggle('hidden', active);
      ui.iconTitleFsExit.classList.toggle('hidden', !active);
    }
    syncSettingsFullscreenRow();
    if (ui.btnTitleFs) {
      ui.btnTitleFs.classList.toggle('is-fullscreen', active);
      ui.btnTitleFs.setAttribute('aria-pressed', String(active));
      ui.btnTitleFs.setAttribute(
        'aria-label',
        active ? 'Exit fullscreen' : 'Fullscreen and landscape'
      );
    }
  }

  let keyboardLockRequested = false;
  let manualFullscreenExit = false;
  let lastFullscreenExitAt = -Infinity;
  let escapeConsumedByFullscreenExit = false;
  let wasFullscreenActive = false;
  let pauseAfterTransition = false;

  function syncFullscreenKeyboardLock() {
    const keyboard = navigator.keyboard;
    if (!keyboard) return;
    try {
      if (isFullscreenActive()) {
        if (!keyboardLockRequested && typeof keyboard.lock === 'function') {
          keyboardLockRequested = true;
          Promise.resolve(keyboard.lock(['Escape'])).then(
            () => {
              if (!isFullscreenActive() && typeof keyboard.unlock === 'function') {
                keyboardLockRequested = false;
                keyboard.unlock();
              }
            },
            () => {
              // Lock can be denied; the fullscreenchange fallback still pauses the game.
            }
          );
        }
      } else if (keyboardLockRequested) {
        keyboardLockRequested = false;
        if (typeof keyboard.unlock === 'function') keyboard.unlock();
      }
    } catch {
      // Keyboard Lock is optional.
    }
  }

  function pauseForFullscreenExit() {
    if (state.mode === 'entering') {
      pauseAfterTransition = true;
      return;
    }
    if (state.mode !== 'playing') return;
    clearAllTransientInputs();
    if (net.active) {
      state.coopMenuOpen = true;
      ui.btnRestartPause?.classList.toggle('hidden', !net.isHost);
      if (ui.btnRestartPause) {
        ui.btnRestartPause.title = 'Return to Lobby';
        ui.btnRestartPause.setAttribute('aria-label', 'Return to Lobby');
      }
    } else {
      state.mode = 'paused';
          sfx.uiPause(true);
      ui.btnRestartPause?.classList.remove('hidden');
      if (ui.btnRestartPause) {
        ui.btnRestartPause.title = 'Restart';
        ui.btnRestartPause.setAttribute('aria-label', 'Restart');
      }
    }
    syncControlOverlays();
    ui.pauseScreen.classList.remove('hidden');
  }

  async function toggleFullscreen() {
    const docEl = document.documentElement;
    try {
      if (isFullscreenActive()) {
        // Deliberately leaving fullscreen with F or a button should not interrupt play.
        manualFullscreenExit = true;
        const exitFn =
          document.exitFullscreen ||
          document.webkitExitFullscreen ||
          document.mozCancelFullScreen ||
          document.msExitFullscreen;
        if (exitFn) await exitFn.call(document);
      } else {
        const reqFn =
          docEl.requestFullscreen ||
          docEl.webkitRequestFullscreen ||
          docEl.mozRequestFullScreen ||
          docEl.msRequestFullscreen;
        if (reqFn) {
          let reqPromise;
          try {
            reqPromise = reqFn.call(docEl, { navigationUI: 'hide' });
          } catch {
            reqPromise = reqFn.call(docEl);
          }
          await reqPromise;
          syncFullscreenKeyboardLock();
        } else {
          showFsToast('FULLSCREEN NOT SUPPORTED ON THIS BROWSER');
        }
        try {
          if (screen.orientation && typeof screen.orientation.lock === 'function') {
            await screen.orientation.lock('landscape');
          }
        } catch {
          // Optional landscape lock on mobile browsers
        }
      }
    } catch {
      if (isFullscreenActive()) manualFullscreenExit = false;
      // Ignore user-gesture or unsupported fullscreen rejections
    } finally {
      syncFullscreenKeyboardLock();
      syncFullscreenButton();
      resize();
    }
  }

  function toggleMute() {
    sfx.muted = !sfx.muted;
    music.setMuted(sfx.muted);
  }

  ui.btnStart.addEventListener('click', () => {
    if (atlas.loaded) beginPlayTransition();
  });
  ui.btnStart.addEventListener('mouseenter', () => titleGate?.setHover(true));
  ui.btnStart.addEventListener('mouseleave', () => titleGate?.setHover(false));
  ui.btnStart.addEventListener('focus', () => titleGate?.setHover(true));
  ui.btnStart.addEventListener('blur', () => titleGate?.setHover(false));
  ui.gateCanvas?.addEventListener('pointerdown', () => {
    if (state.mode === 'entering') skipPlayTransition();
  });

  // Tap/click anywhere on the title to start. #title-screen ignores pointer events,
  // so most taps land on #gate-canvas; listen on the document to cover every layer,
  // including when the document itself is fullscreen.
  const TITLE_TAP_MOVE_LIMIT = 12;
  const TITLE_CONTROL_SELECTOR =
    'button, a, input, select, textarea, label, summary, [role="button"], [contenteditable="true"], .title-top-utils, .title-links';
  let titlePointerTap = null;
  let titleTouchTap = null;
  let suppressTitleClickUntil = 0;

  function titleElement(target) {
    if (target instanceof Element) return target;
    return target?.parentElement || null;
  }

  function isTitleElementVisible(el) {
    if (!el || el.closest('.hidden')) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }

  function canStartFromTitleTap(target) {
    if (state.mode !== 'title' || !atlas.loaded) return false;
    if (!isTitleElementVisible(ui.titleScreen)) return false;
    if (net.active || net.connecting) return false;
    const el = titleElement(target);
    if (!el || el.closest(TITLE_CONTROL_SELECTOR)) return false;

    for (const modal of document.querySelectorAll('.modal-screen, [role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
      if (modal === ui.rotatePrompt) continue;
      if (isTitleElementVisible(modal)) return false;
    }
    if (ui.rotatePrompt?.contains(el) && isTitleElementVisible(ui.rotatePrompt)) return true;
    return el === document.body || el === document.documentElement ||
      el.id === 'app' || el === ui.gateCanvas || el === canvas ||
      el === document.getElementById('postfx-canvas') ||
      el.classList.contains('overlay-fx') || ui.titleScreen.contains(el);
  }

  function createTitleTap(e, x, y, id) {
    if (!canStartFromTitleTap(e.target)) return null;
    return { id, x, y, moved: false };
  }

  function trackTitleTap(tap, x, y) {
    if (Math.hypot(x - tap.x, y - tap.y) >= TITLE_TAP_MOVE_LIMIT) tap.moved = true;
  }

  function finishTitleTap(tap, e, x, y, touch) {
    if (!tap) return false;
    trackTitleTap(tap, x, y);
    if (tap.moved || !canStartFromTitleTap(e.target)) return false;
    const endTarget = document.elementFromPoint(x, y);
    if (endTarget && !canStartFromTitleTap(endTarget)) return false;
    const now = performance.now();
    if (now - lastTitleTransitionAt < 500) return false;

    // Unlock synchronously inside the user's release gesture (needed by mobile browsers).
    const audioCtx = sfx.getContext();
    if (audioCtx) {
      try {
        const silent = audioCtx.createBufferSource();
        silent.buffer = audioCtx.createBuffer(1, 1, audioCtx.sampleRate);
        silent.connect(audioCtx.destination);
        silent.start(0);
      } catch {}
    }
    music.unlock();
    if (touch) {
      if (input.mode !== 'touch') setInputMode('touch');
    } else if (e.pointerType === 'mouse' && input.mode !== 'mouse') {
      setInputMode('mouse');
    }
    if (ui.rotatePrompt?.contains(titleElement(e.target))) {
      rotateDismissed = true;
      syncRotatePrompt();
    }
    beginPlayTransition();
    suppressTitleClickUntil = now + 700;
    return true;
  }

  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return;
    if (!e.isPrimary || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
      titlePointerTap = null;
      return;
    }
    titlePointerTap = createTitleTap(e, e.clientX, e.clientY, e.pointerId);
  }, true);

  document.addEventListener('pointermove', (e) => {
    if (titlePointerTap && e.pointerId === titlePointerTap.id) {
      trackTitleTap(titlePointerTap, e.clientX, e.clientY);
    }
  }, true);

  document.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch' || !titlePointerTap || e.pointerId !== titlePointerTap.id) return;
    const tap = titlePointerTap;
    titlePointerTap = null;
    if (e.button !== 0) return;
    finishTitleTap(tap, e, e.clientX, e.clientY, false);
  }, true);

  document.addEventListener('pointercancel', () => { titlePointerTap = null; }, true);

  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) {
      titleTouchTap = null;
      return;
    }
    const t = e.changedTouches[0];
    titleTouchTap = t ? createTitleTap(e, t.clientX, t.clientY, t.identifier) : null;
  }, { capture: true, passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!titleTouchTap) return;
    for (const t of e.changedTouches) {
      if (t.identifier === titleTouchTap.id) trackTitleTap(titleTouchTap, t.clientX, t.clientY);
    }
  }, { capture: true, passive: true });

  document.addEventListener('touchend', (e) => {
    if (!titleTouchTap) return;
    for (const t of e.changedTouches) {
      if (t.identifier !== titleTouchTap.id) continue;
      const tap = titleTouchTap;
      titleTouchTap = null;
      if (finishTitleTap(tap, e, t.clientX, t.clientY, true) && e.cancelable) {
        e.preventDefault();
      }
      break;
    }
  }, { capture: true, passive: false });

  document.addEventListener('touchcancel', () => { titleTouchTap = null; }, { capture: true, passive: true });

  // Swallow any compatibility click left over from the tap that started the run.
  document.addEventListener('click', (e) => {
    if (e.detail !== 0 && performance.now() < suppressTitleClickUntil) {
      e.preventDefault();
      e.stopPropagation();
      suppressTitleClickUntil = 0;
    }
  }, true);

  // Settings modal handlers
  ui.btnTitleSettings?.addEventListener('click', () => openSettingsModal(ui.titleScreen));
  ui.btnOpenSettingsLink?.addEventListener('click', () => openSettingsModal(ui.titleScreen));
  ui.btnHudSettings?.addEventListener('click', () => {
    if (state.mode !== 'playing') return;
    hidePauseConfirm();
    clearKeycapHint();
    resetTouchInputs();
    if (net.active) {
      state.coopMenuOpen = true;
    } else {
      state.mode = 'paused';
      sfx.uiPause(true);
    }
    syncControlOverlays();
    openSettingsModal(null, { returnToGame: true });
  });
  ui.btnPauseSettings?.addEventListener('click', () => {
    hidePauseConfirm();
    openSettingsModal(ui.pauseScreen);
  });
  ui.btnCloseSettings?.addEventListener('click', closeSettingsModal);
  ui.btnSettingsDone?.addEventListener('click', closeSettingsModal);
  ui.setFullscreenToggle?.addEventListener('click', () => {
    toggleFullscreen();
  });
  ui.setSfxVol?.addEventListener('input', (e) => {
    userSettings.sfxVol = normalizeVolume(Number(e.target.value), 0);
    if (sfx.muted && userSettings.sfxVol > 0) {
      sfx.muted = false;
      music.setMuted(false);
    }
    sfx.uiSliderTick(userSettings.sfxVol / 100);
    saveUserSettings();
    applyUserSettings();
  });
  ui.setSfxVol?.addEventListener('keydown', (e) => {
    const current = normalizeVolume(userSettings.sfxVol);
    let next;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = current + 5;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = current - 5;
    else return;
    e.preventDefault();
    e.stopPropagation();
    userSettings.sfxVol = clamp(next, 0, 100);
    if (sfx.muted && userSettings.sfxVol > 0) {
      sfx.muted = false;
      music.setMuted(false);
    }
    saveUserSettings();
    applyUserSettings();
  });
  ui.setMusicVol?.addEventListener('input', (e) => {
    music.unlock();
    userSettings.musicVol = normalizeVolume(Number(e.target.value), 0);
    if (sfx.muted && userSettings.musicVol > 0) {
      sfx.muted = false;
      music.setMuted(false);
    }
    sfx.uiSliderTick(userSettings.musicVol / 100);
    saveUserSettings();
    applyUserSettings();
  });
  ui.setMusicVol?.addEventListener('keydown', (e) => {
    const current = normalizeVolume(userSettings.musicVol, 60);
    let next;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = current + 5;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = current - 5;
    else return;
    e.preventDefault();
    e.stopPropagation();
    music.unlock();
    userSettings.musicVol = clamp(next, 0, 100);
    if (sfx.muted && userSettings.musicVol > 0) {
      sfx.muted = false;
      music.setMuted(false);
    }
    saveUserSettings();
    applyUserSettings();
  });

  ui.setStickMode?.addEventListener('click', () => {
    userSettings.stickMode = userSettings.stickMode === 'floating' ? 'fixed' : 'floating';
    sfx.uiToggle(userSettings.stickMode === 'floating');
    saveUserSettings();
    syncSettingsDom();
    if (typeof layoutTouchControls === 'function') layoutTouchControls(true);
  });

  ui.setReduceMotion?.addEventListener('click', () => {
    userSettings.reduceMotion = !userSettings.reduceMotion;
    sfx.uiToggle(userSettings.reduceMotion);
    saveUserSettings();
    applyUserSettings();
  });

  // Rotate prompt handlers
  ui.btnRotateDismiss?.addEventListener('click', () => {
    rotateDismissed = true;
    syncRotatePrompt();
  });
  ui.btnRotateFs?.addEventListener('click', async () => {
    rotateDismissed = true;
    syncRotatePrompt();
    await toggleFullscreen();
  });
  ui.btnOpenLobby?.addEventListener('click', () => openLobbyModal());
  ui.btnCloseLobby?.addEventListener('click', () => closeLobbyModal());
  ui.btnCreateRoom?.addEventListener('click', () => handleCreateRoom());
  ui.btnJoinToggle?.addEventListener('click', () => {
    const isHidden = !ui.lobbyJoinGroup || ui.lobbyJoinGroup.classList.contains('hidden');
    if (isHidden) {
      setLobbyStatus('');
      setLobbyJoinExpanded(true, true);
    } else if (String(ui.lobbyCodeInput?.value || '').trim().length > 0) {
      handleJoinRoom();
    } else {
      setLobbyStatus('');
      setLobbyJoinExpanded(false, false);
    }
  });
  ui.btnJoinRoom?.addEventListener('click', () => handleJoinRoom());
  ui.lobbyCodeInput?.addEventListener('input', () => {
    const cleaned = String(ui.lobbyCodeInput.value || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 4);
    if (ui.lobbyCodeInput.value !== cleaned) {
      ui.lobbyCodeInput.value = cleaned;
    }
  });
  ui.lobbyCodeInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleJoinRoom();
    }
  });
  ui.btnCallsignDone?.addEventListener('click', () => {
    if (!ui.lobbyCallsignInput) return;
    const clean = sanitizeCallsign(ui.lobbyCallsignInput.value, 'WANDERER');
    ui.lobbyCallsignInput.value = clean;
    safeSetStorage('sanctum_name', clean);
    ui.lobbyCallsignInput.blur();
  });
  ui.lobbyCallsignInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const clean = sanitizeCallsign(ui.lobbyCallsignInput.value, 'WANDERER');
      ui.lobbyCallsignInput.value = clean;
      safeSetStorage('sanctum_name', clean);
      if (document.body.classList.contains('kb-open')) {
        ui.lobbyCallsignInput.blur();
        return;
      }
      const typedCode = normalizeRoomCode(ui.lobbyCodeInput?.value || '');
      if (typedCode) handleJoinRoom(typedCode);
      else handleCreateRoom();
    }
  });
  ui.lobbyCallsignInput?.addEventListener('change', () => {
    const clean = sanitizeCallsign(ui.lobbyCallsignInput.value, 'WANDERER');
    ui.lobbyCallsignInput.value = clean;
    safeSetStorage('sanctum_name', clean);
  });
  ui.btnOpenInvite?.addEventListener('click', () => {
    sfx.ensure();
    openInvitePanel();
  });
  ui.btnCloseInvite?.addEventListener('click', () => {
    closeInvitePanel();
  });
  ui.lobbyInvitePanel?.addEventListener('click', (e) => {
    if (e.target === ui.lobbyInvitePanel) closeInvitePanel();
  });
  ui.btnShareInvite?.addEventListener('click', async () => {
    if (!net.roomCode) return;
    const url = buildShareableRoomUrl(net.roomCode);
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'SANCTUM Co-op',
          text: `Join my SANCTUM party (Room ${net.roomCode})`,
          url
        });
        return;
      } catch {
        // User cancelled or share unavailable — fall back to clipboard copy
      }
    }
    copyTextWithButtonFlash(ui.btnShareInvite, url, 'SHARE LINK');
  });
  ui.btnCopyCode?.addEventListener('click', () => {
    if (net.roomCode) {
      copyTextWithButtonFlash(ui.btnCopyCode, net.roomCode, 'COPY CODE');
    }
  });
  ui.btnCopyLink?.addEventListener('click', () => {
    if (net.roomCode) {
      const url = buildShareableRoomUrl(net.roomCode);
      copyTextWithButtonFlash(ui.btnCopyLink, url, 'COPY LINK');
    }
  });
  ui.lobbyRoomCode?.addEventListener('click', () => {
    if (net.roomCode) openInvitePanel();
  });
  ui.btnLaunchCoop?.addEventListener('click', () => {
    sfx.ensure();
    if (net.connected && net.isHost) {
      closeInvitePanel();
      if (!net.ready) net.setReady(true);
      net.startRun(input.mode);
    }
  });
  ui.btnLeaveRoom?.addEventListener('click', () => {
    closeInvitePanel();
    setLobbyJoinExpanded(false, false);
    if (ui.lobbyCodeInput) ui.lobbyCodeInput.value = '';
    net.leaveRoom();
    clearRoomQueryFromUrl();
    setLobbyStatus('');
    renderLobbyModal();
  });

  ui.btnOpenLeaderboard.addEventListener('click', () => openLeaderboardModal(ui.titleScreen));
  ui.btnPauseLeaderboard.addEventListener('click', () => openLeaderboardModal(ui.pauseScreen));
  ui.btnEndLeaderboard.addEventListener('click', () => openLeaderboardModal(ui.endScreen));
  ui.btnCloseLb.addEventListener('click', () => closeLeaderboardModal());
  for (const tabBtn of ui.lbTabs) {
    tabBtn.addEventListener('click', () => {
      setLeaderboardFilter(tabBtn.dataset.lbFilter, true);
    });
  }
  ui.submitRunForm.addEventListener('submit', submitRunToLeaderboard);

  ui.btnResume.addEventListener('click', () => {
    closePauseMenu();
  });
  ui.btnRestartPause.addEventListener('click', () => {
    if (net.active) {
      if (net.isHost) requestPauseConfirm('coop-lobby', 'RETURN PARTY TO LOBBY?');
    } else {
      requestPauseConfirm('restart', 'RESTART THIS RUN?');
    }
  });
  if (ui.btnPauseTitle) {
    ui.btnPauseTitle.addEventListener('click', () => {
      requestPauseConfirm('title', 'ABANDON RUN & RETURN TO TITLE?');
    });
  }
  ui.btnPauseConfirmNo?.addEventListener('click', hidePauseConfirm);
  ui.btnPauseConfirmYes?.addEventListener('click', () => {
    const act = pendingPauseConfirm;
    hidePauseConfirm();
    if (act === 'restart') startNewRun(false);
    else if (act === 'coop-lobby') { if (net.isHost) net.returnToLobby(); }
    else if (act === 'title') returnToTitleScreen();
  });
  ui.btnEndTitle?.addEventListener('click', () => {
    returnToTitleScreen();
  });
  ui.btnRetry.addEventListener('click', () => {
    if (net.active) {
      net.returnToLobby();
      handleCoopReturnedToLobby();
    } else {
      startNewRun(false);
    }
  });
  ui.btnFullscreen?.addEventListener('click', () => {
    toggleFullscreen();
  });
  ui.btnTitleFs?.addEventListener('click', () => {
    toggleFullscreen();
  });
  function handleFullscreenChange() {
    const active = isFullscreenActive();
    syncFullscreenKeyboardLock();
    if (wasFullscreenActive && !active) {
      if (!manualFullscreenExit) {
        pauseForFullscreenExit();
        lastFullscreenExitAt = performance.now();
        // Suppress a matching Escape event if this browser delivers it after exiting.
        escapeConsumedByFullscreenExit =
          state.mode === 'playing' || state.mode === 'paused' || state.mode === 'entering';
      }
      manualFullscreenExit = false;
    } else if (active) {
      manualFullscreenExit = false;
    }
    wasFullscreenActive = active;
    syncFullscreenButton();
    resize();
  }
  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
  wasFullscreenActive = isFullscreenActive();
  syncFullscreenKeyboardLock();
  syncFullscreenButton();

  ui.btnPause.addEventListener('click', () => {
    if (state.mode === 'playing') {
      if (net.active && state.coopMenuOpen) closePauseMenu();
      else openPauseMenu();
    }
  });

  // Expose debug & headless verification API (?wave=N&spawn=id&elite=1&count=K, #boss1..#boss5, #warden1..#warden5, ?room=K7RX)
  window.__SANCTUM__ = {
    version: '1.0.0',
    state,
    player,
    input,
    atlas,
    sfx,
    music,
    net,
    postFx,
    titleGate,
    triggerChromaJolt,
    ARENA,
    FAIR_VIEW,
    PLAYER_BLADE,
    computeChargedDashMetrics,
    PLAYER_PALETTES,
    REVIVE_RING_RADIUS,
    ARENA_LAYOUTS,
    ARCHETYPE_UNLOCK_WAVES,
    ELITE_UNLOCK_WAVE,
    ENEMY_IDS,
    WARDEN_IDS,
    BOSS_IDS,
    ENEMY_ROLES,
    MELEE_ATTACK_TYPES,
    getEnemyRole,
    getMeleeAttackShape,
    isEntityInMeleeAttackShape,
    summarizeWaveRoleMix,
    BOSS_PER_HIT_CAP_FRAC,
    BOSS_INVULN_DURATION,
    computeBossPartyHpScale,
    getBossPhaseThresholds,
    computeBossThresholdHps,
    getBossPerHitCap,
    isBossInvulnerable,
    triggerBossImmuneFeedback,
    checkAndTriggerBossPhaseTransition,
    seedEnemyRng,
    STATUS_EFFECT_CONFIG,
    resolveProjectileEffect,
    resolveProjectileShape,
    resolveProjectileSizeTier,
    resolveProjectileMoveType,
    isProjectileParryable,
    isProjectileUnblockable,
    applyPlayerStatusEffect,
    getPlayerSlowMult,
    clearPlayerStatusEffects,
    buildProjectileGalleryItems,
    emitBulletRing,
    emitSpiralStep,
    emitAimedBurstPellet,
    emitShotgunFan,
    emitBulletWallWithGaps,
    emitSlowBigOrbs,
    emitBoomerangVolley,
    emitSplittingOrb,
    emitSineWaveFan,
    getPaletteForSlot,
    sanitizeCallsign,
    normalizeRoomCode,
    parseRoomCodeFromUrl,
    parseNetSimFromUrl,
    INTERP_BUFFER_MS,
    buildShareableRoomUrl,
    resetPlayerPredictionState,
    reconcileLocalPlayerPosition,
    stepLocalPlayerReconciliation,
    serializeLocalPlayerState,
    serializeWorldSnapshot,
    encodeDeltaWorldSnapshot,
    decodeDeltaWorldSnapshot,
    reconcileWorldSnapshot,
    handleCoopRunStarted,
    handleInboundPeerAction,
    handleInboundCombatEvent,
    handleCoopPlayerLeft,
    handleCoopHostHandover,
    handleCoopPartyWipe,
    handleCoopReturnedToLobby,
    openLobbyModal,
    closeLobbyModal,
    openInvitePanel,
    closeInvitePanel,
    renderLobbyModal,
    handleCreateRoom,
    handleJoinRoom,
    buildWaveDefinition,
    buildWaveForIndex,
    computeWaveHpMult,
    handleWaveClearTransition,
    getArenaLayoutForWave,
    getBloodMoonCycleForWave,
    applyArenaLayoutForWave,
    pickGateSpawnPosition,
    getEnemyCtx: getEngineEnemyCtx,
    createPlayerEntity,
    setInputMode,
    resize,
    computeViewScale,
    getFairViewportScreenRect,
    getVisibleWorldBounds,
    worldToScreen,
    getArenaScreenBounds,
    toggleFullscreen,
    beginPlayTransition,
    skipPlayTransition,
    returnToTitleScreen,
    openSettingsModal,
    touchLayout,
    layoutTouchControls,
    placeJoyAnchor,
    syncKeyboardOpenState,
    setLeaderboardFilter,
    loadLeaderboard,
    startNewRun,
    beginWave,
    spawnPickup,
    collectPickup,
    autoCollectPersistentDrops: () => autoCollectPersistentDrops(getEngineEnemyCtx()),
    spawnEnemy,
    damagePlayer,
    damageEnemy,
    killEnemy,
    stepSimulation: updateSimulation,
    renderArena,
    paintBaseArenaFloor,
    endRun,
    submitRunToLeaderboard,
    parseDebugSandboxConfig,
    applyDebugSandbox: applyDebugSandboxFromUrl,
    jumpToBossWave(bossNum = 4, seed = null) {
      if (!atlas.loaded) return;
      jumpToBossWave(bossNum, seed);
    },
    jumpToWardenWave(wardenNum = 1, seed = null) {
      if (!atlas.loaded) return;
      jumpToWardenWave(wardenNum, seed);
    }
  };

  // Boot
  if (parseDebugSandboxConfig().isDebug) {
    state.stickyDebugUrl = true;
    state.debugRun = true;
  }
  syncTitlePb();
  paintBaseArenaFloor(ARENA_LAYOUTS[0], 0);
  syncControlOverlays();

  atlas
    .load('assets/sprites.png?v=3')
    .then(() => {
      ui.btnStart.disabled = false;
      const promptText = isTouchEnvironment() ? 'TAP TO ENTER' : 'CLICK OR PRESS SPACE';
      if (ui.btnStartLabel) {
        ui.btnStartLabel.textContent = promptText;
      } else {
        ui.btnStart.textContent = promptText;
      }
      ui.titleSpaceKey?.classList.remove('hidden');
      if (applyDebugSandboxFromUrl(window.location.search, window.location.hash)) {
        return;
      }
      const autoRoomCode = parseRoomCodeFromUrl(window.location.search);
      if (autoRoomCode) {
        openLobbyModal();
        handleJoinRoom(autoRoomCode);
        return;
      }
      if (window.location.hash.includes('leaderboard')) {
        openLeaderboardModal(ui.titleScreen);
      }
    })
    .catch((err) => {
      console.error('Failed to load assets/sprites.png:', err);
      if (ui.btnStartLabel) {
        ui.btnStartLabel.textContent = 'UNAVAILABLE';
      } else {
        ui.btnStart.textContent = 'UNAVAILABLE';
      }
      ui.titleSpaceKey?.classList.add('hidden');
    });

  const renderListPool = [];
  const renderListActive = [];
  const compareRenderSortY = (a, b) => a.sortY - b.sortY;

  let lastTs = performance.now();
  function frame(ts) {
    const rawDt = Math.max(0, (ts - lastTs) * 0.001);
    lastTs = ts;
    const dt = Math.min(rawDt, 0.05);

    const vv = window.visualViewport;
    const vwNow = Math.max(1, Math.round((vv && vv.width) || window.innerWidth || 1));
    const vhNow = Math.max(1, Math.round((vv && vv.height) || window.innerHeight || 1));
    const dprNow = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    if (canvas.width !== Math.round(vwNow * dprNow) || canvas.height !== Math.round(vhNow * dprNow)) {
      resize();
    }

    updateSimulation(dt);
    renderArena();
    drawCoopIdentityMarkers();
    drawOffscreenTeammateArrows();
    if (titleGate) {
      syncMusicState();
      if (state.mode === 'title' || state.mode === 'entering') {
        ui.gateCanvas?.classList.remove('hidden');
        const done = titleGate.update(dt);
        titleGate.render(state.time);
        if (done) completePlayTransition();
      } else {
        ui.gateCanvas?.classList.add('hidden');
      }
    }
    renderLobbyAvatars(ts);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
