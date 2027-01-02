/* ============================================================================
 * SANCTUM (v1.0.0) — 1–4 Player Co-op WebSocket Client, 25 Hz Transport,
 * Smooth 60fps Remote Interpolation, Lag-Compensated Event Relay & Host Handover
 * Zero-dependency Vanilla ES Module (public/net.js)
 * ============================================================================ */

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

export const NET_SYNC_HZ = 20;
export const NET_SYNC_INTERVAL_MS = 50;
export const WORLD_SNAPSHOT_HZ = 15;
export const WORLD_SNAPSHOT_INTERVAL_MS = 66;

export const REVIVE_RING_RADIUS = 52;
export const REVIVE_SOLO_SECONDS = 2.0;
export const REVIVE_DUO_SECONDS = 1.3;
export const REVIVE_DECAY_PER_SEC = 0.25;
export const REVIVE_HP_FRACTION = 0.40;
export const REVIVE_MERCY_IFRAMES = 1.2;
export const WAVE_CLEAR_RESPAWN_HP_FRACTION = 0.30;

export const PLAYER_PALETTES = Object.freeze([
  Object.freeze({
    slot: 0,
    slotNumber: 1,
    id: 'crimson',
    name: 'Crimson Blade',
    shortTitle: 'CRIMSON BLADE',
    color: '#ff4f6d',
    cloakHi: '#ff4f6d',
    cloakMid: '#cc1b3a',
    cloakShadow: '#780c20',
    cloakDeep: '#3d0510',
    belt: '#762c30'
  }),
  Object.freeze({
    slot: 1,
    slotNumber: 2,
    id: 'azure',
    name: 'Azure Phantom',
    shortTitle: 'AZURE PHANTOM',
    color: '#5ce1ff',
    cloakHi: '#5ce1ff',
    cloakMid: '#1f9ec4',
    cloakShadow: '#115875',
    cloakDeep: '#082b3d',
    belt: '#28596e'
  }),
  Object.freeze({
    slot: 2,
    slotNumber: 3,
    id: 'gilded',
    name: 'Gilded Templar',
    shortTitle: 'GILDED TEMPLAR',
    color: '#f4cc7a',
    cloakHi: '#f4cc7a',
    cloakMid: '#c8953b',
    cloakShadow: '#7d561b',
    cloakDeep: '#3d270a',
    belt: '#6e522b'
  }),
  Object.freeze({
    slot: 3,
    slotNumber: 4,
    id: 'violet',
    name: 'Violet Reaper',
    shortTitle: 'VIOLET REAPER',
    color: '#c79bff',
    cloakHi: '#c79bff',
    cloakMid: '#8d54d9',
    cloakShadow: '#51278f',
    cloakDeep: '#28114a',
    belt: '#533873'
  })
]);

const TAU = Math.PI * 2;
const SNAP_DISTANCE_PLAYER = 220;
const SNAP_DISTANCE_ENEMY = 240;
const SNAP_DISTANCE_PROJECTILE = 180;
const DEAD_RECKON_MAX_AGE_MS = 125;

let projectileNetCounter = 0;
let mortarNetCounter = 0;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const round1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const round3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;

function nowMs() {
  return typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now();
}

// ----------------------------------------------------------------------------
// 1. CANONICAL CALLSIGN, PALETTE & ROOM CODE URL HELPERS
// ----------------------------------------------------------------------------
export function getPaletteForSlot(slot = 0) {
  const idx = Number.isFinite(Number(slot)) ? Math.trunc(Number(slot)) : 0;
  return PLAYER_PALETTES[((idx % 4) + 4) % 4];
}

export function sanitizeCallsign(raw, fallback = 'WANDERER') {
  const cleaned = String(raw ?? '')
    .replace(/[^\w\s.\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 14)
    .trim()
    .toUpperCase();
  return cleaned || fallback;
}

export function normalizeRoomCode(raw) {
  const cleaned = String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return ROOM_CODE_REGEX.test(cleaned) ? cleaned : '';
}

export function parseRoomCodeFromUrl(
  searchStr = typeof globalThis.location === 'object' && globalThis.location?.search
    ? globalThis.location.search
    : ''
) {
  const raw = String(searchStr ?? '').split('#')[0];
  if (!raw) return '';
  const qIndex = raw.indexOf('?');
  const queryPart = qIndex >= 0 ? raw.slice(qIndex + 1) : raw;
  if (!queryPart) return '';
  try {
    const params = new URLSearchParams(queryPart);
    const candidate = params.get('room') || params.get('ROOM') || '';
    return normalizeRoomCode(candidate);
  } catch {
    return '';
  }
}

export function buildShareableRoomUrl(roomCode, originAndPath = '') {
  const code = normalizeRoomCode(roomCode);
  if (!code) return '';

  let rawBase = String(originAndPath ?? '').trim();
  if (!rawBase && typeof globalThis.location === 'object' && globalThis.location) {
    const origin =
      globalThis.location.origin && globalThis.location.origin !== 'null'
        ? globalThis.location.origin
        : '';
    const pathname = globalThis.location.pathname || '/';
    rawBase = `${origin}${pathname}`;
  }

  const base = rawBase.split('#')[0].split('?')[0];
  return `${base}?room=${code}`;
}

// ----------------------------------------------------------------------------
// 2. SNAPSHOT SERIALIZATION & SMOOTH 60FPS REMOTE INTERPOLATION HELPERS
// ----------------------------------------------------------------------------
export function serializeLocalPlayerState(pl) {
  if (!pl || typeof pl !== 'object') {
    return null;
  }
  return {
    slot: pl.slot ?? 0,
    id: pl.id || `p${(pl.slot ?? 0) + 1}`,
    x: round1(pl.x),
    y: round1(pl.y),
    vx: round1(pl.vx),
    vy: round1(pl.vy),
    moveVelX: round1(pl.moveVelX),
    moveVelY: round1(pl.moveVelY),
    facing: (pl.facing ?? 1) < 0 ? -1 : 1,
    aimAngle: round3(pl.aimAngle),
    lastMoveAngle: round3(pl.lastMoveAngle),
    hp: Math.max(0, Math.round(pl.hp ?? 100)),
    maxHp: Math.max(1, Math.round(pl.maxHp ?? 100)),
    downed: Boolean(pl.downed),
    reviveProgress: round3(pl.reviveProgress || 0),
    reviveRescuers: Math.max(0, Math.round(pl.reviveRescuers || 0)),
    dashTimer: round3(pl.dashTimer || 0),
    dashDuration: round3(pl.dashDuration || 0.18),
    dashDirX: round3(pl.dashDirX ?? 1),
    dashDirY: round3(pl.dashDirY ?? 0),
    dashStamina: round3(pl.dashStamina ?? 3),
    iframes: round3(pl.iframes || 0),
    hurtFlash: round3(pl.hurtFlash || 0),
    empowered: Boolean(pl.empowered),
    inMenu: Boolean(pl.inMenu),
    attackState: pl.attackState || 'none',
    attackKind: pl.attackKind || 'none',
    comboStage: clamp(Math.round(pl.comboStage || 1), 1, 3),
    iaijutsuCharge: round3(pl.iaijutsuCharge || 0),
    iaijutsuReady: Boolean(pl.iaijutsuReady),
    iaijutsuMaxed: Boolean(pl.iaijutsuMaxed),
    iaijutsuDashDist: Math.round(pl.iaijutsuDashDist || 165),
    iaijutsuDashDur: round3(pl.iaijutsuDashDur || 0.1),
    attackAngle: round3(pl.attackAngle || 0),
    slashFlip: (pl.slashFlip ?? 1) < 0 ? -1 : 1,
    stateTimer: round3(pl.stateTimer || 0),
    shieldActive: Boolean(pl.shieldActive),
    shieldEndurance: round1(pl.shieldEndurance ?? 100),
    maxShieldEndurance: Math.round(pl.maxShieldEndurance ?? 100),
    shieldPowerWindow: round3(pl.shieldPowerWindow || 0),
    shieldLockoutTimer: round3(pl.shieldLockoutTimer || 0),
    shieldHitFlash: round3(pl.shieldHitFlash || 0),
    animTime: round3(pl.animTime || 0)
  };
}

export function applyRemotePeerState(targetPl, incomingState, isAuthoritativeVitals = false) {
  if (!targetPl || !incomingState || typeof incomingState !== 'object') {
    return targetPl;
  }

  const inX = Number(incomingState.x);
  const inY = Number(incomingState.y);

  if (Number.isFinite(inX) && Number.isFinite(inY)) {
    targetPl._netTargetX = inX;
    targetPl._netTargetY = inY;
    targetPl._netVelX = (Number(incomingState.moveVelX) || 0) + (Number(incomingState.vx) || 0);
    targetPl._netVelY = (Number(incomingState.moveVelY) || 0) + (Number(incomingState.vy) || 0);
    targetPl._netLastUpdate = nowMs();

    const curX = Number(targetPl.x);
    const curY = Number(targetPl.y);
    if (
      !targetPl._netInitialized ||
      !Number.isFinite(curX) ||
      !Number.isFinite(curY) ||
      Math.hypot(inX - curX, inY - curY) > SNAP_DISTANCE_PLAYER
    ) {
      targetPl.x = inX;
      targetPl.y = inY;
      targetPl._netInitialized = true;
    }
  }

  if (incomingState.facing !== undefined) {
    targetPl.facing = incomingState.facing < 0 ? -1 : 1;
  }
  if (typeof incomingState.aimAngle === 'number') targetPl.aimAngle = incomingState.aimAngle;
  if (typeof incomingState.lastMoveAngle === 'number') {
    targetPl.lastMoveAngle = incomingState.lastMoveAngle;
  }
  if (typeof incomingState.moveVelX === 'number') targetPl.moveVelX = incomingState.moveVelX;
  if (typeof incomingState.moveVelY === 'number') targetPl.moveVelY = incomingState.moveVelY;
  if (typeof incomingState.vx === 'number') targetPl.vx = incomingState.vx;
  if (typeof incomingState.vy === 'number') targetPl.vy = incomingState.vy;
  if (typeof incomingState.dashTimer === 'number') targetPl.dashTimer = incomingState.dashTimer;
  if (typeof incomingState.dashDuration === 'number') {
    targetPl.dashDuration = incomingState.dashDuration;
  }
  if (typeof incomingState.dashDirX === 'number') targetPl.dashDirX = incomingState.dashDirX;
  if (typeof incomingState.dashDirY === 'number') targetPl.dashDirY = incomingState.dashDirY;
  if (typeof incomingState.dashStamina === 'number') {
    targetPl.dashStamina = incomingState.dashStamina;
  }
  if (typeof incomingState.attackState === 'string') {
    targetPl.attackState = incomingState.attackState;
  }
  if (typeof incomingState.attackKind === 'string') {
    targetPl.attackKind = incomingState.attackKind;
  }
  if (typeof incomingState.comboStage === 'number') {
    targetPl.comboStage = clamp(Math.round(incomingState.comboStage), 1, 3);
  }
  if (typeof incomingState.iaijutsuCharge === 'number') {
    targetPl.iaijutsuCharge = incomingState.iaijutsuCharge;
  }
  if (typeof incomingState.iaijutsuReady === 'boolean') {
    targetPl.iaijutsuReady = incomingState.iaijutsuReady;
  }
  if (typeof incomingState.iaijutsuMaxed === 'boolean') {
    targetPl.iaijutsuMaxed = incomingState.iaijutsuMaxed;
  }
  if (typeof incomingState.iaijutsuDashDist === 'number') {
    targetPl.iaijutsuDashDist = incomingState.iaijutsuDashDist;
  }
  if (typeof incomingState.iaijutsuDashDur === 'number') {
    targetPl.iaijutsuDashDur = incomingState.iaijutsuDashDur;
  }
  if (typeof incomingState.attackAngle === 'number') {
    targetPl.attackAngle = incomingState.attackAngle;
  }
  if (incomingState.slashFlip !== undefined) {
    targetPl.slashFlip = incomingState.slashFlip < 0 ? -1 : 1;
  }
  if (typeof incomingState.stateTimer === 'number') targetPl.stateTimer = incomingState.stateTimer;
  if (typeof incomingState.shieldActive === 'boolean') {
    targetPl.shieldActive = incomingState.shieldActive;
  }
  if (typeof incomingState.shieldEndurance === 'number') {
    targetPl.shieldEndurance = incomingState.shieldEndurance;
  }
  if (typeof incomingState.maxShieldEndurance === 'number') {
    targetPl.maxShieldEndurance = incomingState.maxShieldEndurance;
  }
  if (typeof incomingState.shieldPowerWindow === 'number') {
    targetPl.shieldPowerWindow = targetPl.shieldActive ? incomingState.shieldPowerWindow : 0;
  } else if (!targetPl.shieldActive) {
    targetPl.shieldPowerWindow = 0;
  }
  if (typeof incomingState.shieldLockoutTimer === 'number') {
    targetPl.shieldLockoutTimer = incomingState.shieldLockoutTimer;
  }
  if (typeof incomingState.shieldHitFlash === 'number' && incomingState.shieldHitFlash > 0) {
    targetPl.shieldHitFlash = Math.max(targetPl.shieldHitFlash || 0, incomingState.shieldHitFlash);
  }
  if (typeof incomingState.hurtFlash === 'number' && incomingState.hurtFlash > 0) {
    targetPl.hurtFlash = Math.max(targetPl.hurtFlash || 0, incomingState.hurtFlash);
  }
  if (typeof incomingState.animTime === 'number' && !Number.isFinite(targetPl.animTime)) {
    targetPl.animTime = incomingState.animTime;
  }

  if (typeof incomingState.inMenu === 'boolean') targetPl.inMenu = incomingState.inMenu;

  if (isAuthoritativeVitals) {
    if (typeof incomingState.hp === 'number') {
      if (typeof targetPl.hp === 'number' && incomingState.hp < targetPl.hp) {
        targetPl.hurtFlash = Math.max(targetPl.hurtFlash || 0, 0.22);
      }
      targetPl.hp = incomingState.hp;
    }
    if (typeof incomingState.maxHp === 'number') targetPl.maxHp = incomingState.maxHp;
    if (typeof incomingState.downed === 'boolean') targetPl.downed = incomingState.downed;
    if (typeof incomingState.reviveProgress === 'number') {
      targetPl.reviveProgress = incomingState.reviveProgress;
    }
    if (typeof incomingState.reviveRescuers === 'number') {
      targetPl.reviveRescuers = incomingState.reviveRescuers;
    }
    if (typeof incomingState.empowered === 'boolean') {
      targetPl.empowered = incomingState.empowered;
    }
    if (typeof incomingState.iframes === 'number') targetPl.iframes = incomingState.iframes;
  }

  return targetPl;
}

export function interpolateRemotePeer(pl, dt) {
  if (!pl || !Number.isFinite(dt) || dt <= 0) return pl;

  pl.animTime = (pl.animTime || 0) + dt;
  if (typeof pl.hp === 'number') {
    const trailTarget = pl.downed ? 0 : Math.max(0, pl.hp);
    pl.hpTrail = lerp(pl.hpTrail ?? pl.hp, trailTarget, Math.min(1, dt * 5));
  }

  if (pl.hurtFlash > 0) pl.hurtFlash = Math.max(0, pl.hurtFlash - dt);
  if (pl.shieldHitFlash > 0) pl.shieldHitFlash = Math.max(0, pl.shieldHitFlash - dt);
  if (pl.iframes > 0) pl.iframes = Math.max(0, pl.iframes - dt);
  if (pl.parryDeflectGrace > 0) pl.parryDeflectGrace = Math.max(0, pl.parryDeflectGrace - dt);
  if (!pl.shieldActive) pl.shieldPowerWindow = 0;
  else if (pl.shieldPowerWindow > 0) pl.shieldPowerWindow = Math.max(0, pl.shieldPowerWindow - dt);
  if (pl.shieldLockoutTimer > 0) pl.shieldLockoutTimer = Math.max(0, pl.shieldLockoutTimer - dt);

  if (pl.attackState === 'iaijutsu_charge') {
    pl.iaijutsuCharge = (pl.iaijutsuCharge || 0) + dt;
    if (pl.iaijutsuCharge >= 0.14) pl.iaijutsuReady = true;
    if (pl.iaijutsuCharge >= 0.88) pl.iaijutsuMaxed = true;
  } else if (pl.attackState && pl.attackState !== 'none' && pl.stateTimer > 0) {
    pl.stateTimer = Math.max(0, pl.stateTimer - dt);
    if (pl.stateTimer <= 0) {
      if (
        pl.attackState === 'active' ||
        pl.attackState === 'iaijutsu_dash' ||
        pl.attackState === 'dash_strike'
      ) {
        pl.attackState = 'recover';
        pl.stateTimer = 0.055;
      } else {
        pl.attackState = 'none';
        pl.attackKind = 'none';
      }
    }
  }

  if (!Number.isFinite(pl._netTargetX) || !Number.isFinite(pl._netTargetY)) {
    pl._netTargetX = pl.x || 0;
    pl._netTargetY = pl.y || 0;
    return pl;
  }

  const ageMs =
    typeof pl._netLastUpdate === 'number' ? Math.max(0, nowMs() - pl._netLastUpdate) : 0;
  const canProject = ageMs <= DEAD_RECKON_MAX_AGE_MS && !pl.downed && (pl.hp ?? 1) > 0;

  let velX = 0;
  let velY = 0;

  if (pl.dashTimer > 0) {
    pl.dashTimer = Math.max(0, pl.dashTimer - dt);
    if (canProject) {
      const dashDur = Math.max(0.05, pl.dashDuration || 0.18);
      const dashProg = clamp(1 - pl.dashTimer / dashDur, 0, 1);
      const dashSpeed = lerp(1065, 545, dashProg);
      velX = (pl.dashDirX || 0) * dashSpeed;
      velY = (pl.dashDirY || 0) * dashSpeed;
    }
  } else if (canProject && pl.attackState === 'iaijutsu_dash') {
    const ang = pl.attackAngle || 0;
    const spd = (pl.iaijutsuDashDist || 220) / Math.max(0.05, pl.iaijutsuDashDur || 0.1);
    velX = Math.cos(ang) * spd;
    velY = Math.sin(ang) * spd;
  } else if (canProject && pl.attackState === 'dash_strike') {
    const ang = pl.attackAngle || 0;
    const prog = clamp(1 - (pl.stateTimer || 0) / 0.092, 0, 1);
    const spd = lerp(1020, 460, prog);
    velX = Math.cos(ang) * spd;
    velY = Math.sin(ang) * spd;
  } else if (canProject) {
    velX = pl._netVelX ?? (pl.moveVelX || 0) + (pl.vx || 0);
    velY = pl._netVelY ?? (pl.moveVelY || 0) + (pl.vy || 0);
  }

  if (canProject && (Math.abs(velX) > 0.01 || Math.abs(velY) > 0.01)) {
    pl._netTargetX += velX * dt;
    pl._netTargetY += velY * dt;
    pl.x += velX * dt;
    pl.y += velY * dt;
  }

  const errX = pl._netTargetX - pl.x;
  const errY = pl._netTargetY - pl.y;
  const dist = Math.hypot(errX, errY);

  if (dist > SNAP_DISTANCE_PLAYER) {
    pl.x = pl._netTargetX;
    pl.y = pl._netTargetY;
  } else if (dist > 0.001) {
    const blend = Math.min(1, dt * 20);
    pl.x += errX * blend;
    pl.y += errY * blend;
  }

  return pl;
}

export function serializeWorldSnapshot(state) {
  const s = state && typeof state === 'object' ? state : {};
  const pendingGroups = Array.isArray(s.pendingGroups) ? s.pendingGroups : [];
  const players = Array.isArray(s.players) ? s.players : [];
  const spawnRifts = Array.isArray(s.spawnRifts) ? s.spawnRifts : [];
  const pickups = Array.isArray(s.pickups) ? s.pickups : [];
  const enemies = Array.isArray(s.enemies) ? s.enemies : [];
  const projectiles = Array.isArray(s.projectiles) ? s.projectiles : [];
  const mortars = Array.isArray(s.mortars) ? s.mortars : [];
  const hazardZones = Array.isArray(s.hazardZones) ? s.hazardZones : [];
  const enemyArenaEffects = Array.isArray(s.enemyArenaEffects) ? s.enemyArenaEffects : [];
  const miasmaWaves = Array.isArray(s.miasmaWaves) ? s.miasmaWaves : [];

  const pendingGroupsSpawned = new Array(pendingGroups.length);
  for (let i = 0; i < pendingGroups.length; i++) {
    pendingGroupsSpawned[i] = Boolean(pendingGroups[i]?.spawned);
  }

  const outPlayers = [];
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!p) continue;
    const plRec = {
      slot: p.slot ?? 0,
      id: p.id || `p${(p.slot ?? 0) + 1}`,
      callsign: p.callsign || p.name || '',
      x: round1(p.x),
      y: round1(p.y),
      hp: Math.max(0, Math.round(p.hp ?? 0)),
      maxHp: Math.max(1, Math.round(p.maxHp ?? 100)),
      downed: Boolean(p.downed),
      reviveProgress: round3(p.reviveProgress || 0),
      reviveRescuers: Math.max(0, Math.round(p.reviveRescuers || 0)),
      empowered: Boolean(p.empowered),
      iframes: round3(p.iframes || 0),
      shieldActive: Boolean(p.shieldActive),
      inMenu: Boolean(p.inMenu),
      shieldEndurance: round1(p.shieldEndurance ?? 100),
      shieldLockoutTimer: round3(p.shieldLockoutTimer || 0)
    };
    if (p.slowTimer > 0) {
      plRec.slt = round2(p.slowTimer);
      plRec.slm = round2(p.slowMult ?? 0.65);
      if (p.slowMaxTimer > 0) plRec.slx = round2(p.slowMaxTimer);
    }
    if (p.poisonTimer > 0) {
      plRec.pst = round2(p.poisonTimer);
      if (p.poisonMaxTimer > 0) plRec.psx = round2(p.poisonMaxTimer);
    }
    outPlayers.push(plRec);
  }

  const outRifts = [];
  for (let i = 0; i < spawnRifts.length; i++) {
    const r = spawnRifts[i];
    if (!r) continue;
    outRifts.push({
      x: Math.round(r.x),
      y: Math.round(r.y),
      timer: round3(r.timer || 0),
      maxTimer: r.maxTimer || 0.4,
      spawnSpec: r.spawnSpec
    });
  }

  const outPickups = [];
  for (let i = 0; i < pickups.length; i++) {
    const p = pickups[i];
    if (!p || p.collected) continue;
    const pk = {
      id: p.id,
      itemId: p.itemId,
      x: Math.round(p.x),
      y: Math.round(p.y)
    };
    if ((p.z || 0) > 0.5) pk.z = round1(p.z);
    if (p.grace > 0) pk.grace = round2(p.grace);
    outPickups.push(pk);
  }

  const outEnemies = [];
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!e || e.dead) continue;
    const rx = round1(e.x);
    const ry = round1(e.y);
    const ix = Math.round(e.x);
    const iy = Math.round(e.y);
    const rec = {
      id: e.id,
      type: e.type,
      x: rx,
      y: ry,
      facing: e.facing || 1,
      hp: Math.round(e.hp),
      maxHp: Math.round(e.maxHp),
      aiState: e.aiState,
      aiTimer: round3(e.aiTimer || 0),
      windupDuration: round3(e.windupDuration || 0.6),
      lockDuration: round3(e.lockDuration || 0.35)
    };
    if (e.isBoss) rec.isBoss = true;
    if (e.isWarden) rec.isWarden = true;
    if (e.isMajorBoss) rec.isMajorBoss = true;
    if (e.isElite) rec.isElite = true;
    const vx = round1(e.vx || 0);
    const vy = round1(e.vy || 0);
    const rz = round1(e.z || 0);
    if (vx !== 0) rec.vx = vx;
    if (vy !== 0) rec.vy = vy;
    if (rz !== 0) rec.z = rz;
    if (e.telegraphLocked) rec.telegraphLocked = true;
    const lx = Math.round(e.lockX ?? e.x);
    const ly = Math.round(e.lockY ?? e.y);
    if (lx !== ix || e.telegraphLocked) rec.lockX = lx;
    if (ly !== iy || e.telegraphLocked) rec.lockY = ly;
    const sa = round3(e.strikeAngle || 0);
    if (sa !== 0) rec.strikeAngle = sa;
    const sfa = round3(e.safeAngle || 0);
    if (sfa !== 0) rec.safeAngle = sfa;
    if (typeof e.guardAngle === 'number') rec.guardAngle = round3(e.guardAngle);
    const tx = Math.round(e.targetX ?? e.x);
    const ty = Math.round(e.targetY ?? e.y);
    if (tx !== ix) rec.targetX = tx;
    if (ty !== iy) rec.targetY = ty;
    const cox = Math.round(e.chargeOriginX ?? e.x);
    const coy = Math.round(e.chargeOriginY ?? e.y);
    if (cox !== ix) rec.chargeOriginX = cox;
    if (coy !== iy) rec.chargeOriginY = coy;
    const ax = Math.round(e.anchorX ?? e.x);
    const ay = Math.round(e.anchorY ?? e.y);
    if (ax !== ix || e.unblockableMove) rec.anchorX = ax;
    if (ay !== iy || e.unblockableMove) rec.anchorY = ay;
    const ltx = Math.round(e.leapTargetX ?? e.x);
    const lty = Math.round(e.leapTargetY ?? e.y);
    if (ltx !== ix) rec.leapTargetX = ltx;
    if (lty !== iy) rec.leapTargetY = lty;
    const box = Math.round(e.blinkOriginX ?? e.x);
    const boy = Math.round(e.blinkOriginY ?? e.y);
    if (box !== ix) rec.blinkOriginX = box;
    if (boy !== iy) rec.blinkOriginY = boy;
    const bdx = Math.round(e.blinkDestX ?? e.x);
    const bdy = Math.round(e.blinkDestY ?? e.y);
    if (bdx !== ix) rec.blinkDestX = bdx;
    if (bdy !== iy) rec.blinkDestY = bdy;
    if (e.shadowGlyphTimer > 0) rec.shadowGlyphTimer = round3(e.shadowGlyphTimer);
    if (e.oneShotFlashTimer > 0) rec.oneShotFlashTimer = round3(e.oneShotFlashTimer);
    if (e.axeStuckTimer > 0) rec.axeStuckTimer = round3(e.axeStuckTimer);
    if (e.staggerTimer > 0) rec.staggerTimer = round3(e.staggerTimer);
    if (e.phaseRoarTimer > 0) rec.phaseRoarTimer = round3(e.phaseRoarTimer);
    if (e.invulnerable) rec.invulnerable = true;
    if (e.invulnTimer > 0) {
      rec.invulnTimer = round3(e.invulnTimer);
      if (e.invulnMaxTimer > 0) rec.invulnMaxTimer = round3(e.invulnMaxTimer);
    }
    if ((e.pendingPhase || 0) > 0) rec.pendingPhase = e.pendingPhase;
    if ((e.maxPhases || 1) > 1) rec.maxPhases = e.maxPhases;
    if (e.immuneFlashTimer > 0) rec.imf = round3(e.immuneFlashTimer);
    if (e.isBossMinion) rec.bm = true;
    if (e.punishTimer > 0) rec.punishTimer = round3(e.punishTimer);
    if (e.spawnTimer > 0) {
      rec.spawnTimer = round3(e.spawnTimer);
      rec.maxSpawnTimer = round3(e.maxSpawnTimer || 0.45);
    }
    if (e.parryable) rec.parryable = true;
    if (e.unblockableMove) rec.unblockableMove = true;
    if ((e.phase || 1) !== 1) rec.phase = e.phase;
    if (e.enraged) rec.enraged = true;
    if (e.avenging) rec.avenging = true;
    if (e.sentinelRole) rec.sentinelRole = e.sentinelRole;
    if (e.duoGroupId) rec.duoGroupId = e.duoGroupId;
    if (e._heavyScissorRole) rec._heavyScissorRole = true;
    if (e.chanterTethered) rec.chanterTethered = true;
    if (Array.isArray(e.tetherTargets) && e.tetherTargets.length > 0) {
      const tids = [];
      for (let t = 0; t < e.tetherTargets.length; t++) {
        const tid = e.tetherTargets[t]?.id;
        if (tid) tids.push(tid);
      }
      if (tids.length > 0) rec.tetherTargetIds = tids;
    } else if (e.tetherTarget?.id) {
      rec.tetherTargetIds = [e.tetherTarget.id];
    }
    if ((e.volleyCount || 1) !== 1) rec.volleyCount = e.volleyCount;
    if ((e.guillotineCount || 3) !== 3) rec.guillotineCount = e.guillotineCount;
    if (Array.isArray(e.mortarTargets) && e.mortarTargets.length > 0) {
      const mts = new Array(e.mortarTargets.length);
      for (let m = 0; m < e.mortarTargets.length; m++) {
        const pt = e.mortarTargets[m];
        mts[m] = { x: Math.round(pt.x), y: Math.round(pt.y) };
      }
      rec.mortarTargets = mts;
    }
    if (Array.isArray(e.orbitingMoons) && e.orbitingMoons.length > 0) {
      const oms = new Array(e.orbitingMoons.length);
      for (let m = 0; m < e.orbitingMoons.length; m++) {
        const mn = e.orbitingMoons[m];
        oms[m] = {
          x: Math.round(mn.x),
          y: Math.round(mn.y),
          angle: round3(mn.angle || 0),
          r: mn.r || 12
        };
      }
      rec.orbitingMoons = oms;
    }
    outEnemies.push(rec);
  }

  const outProj = [];
  let projOutIdx = 0;
  for (let i = 0; i < projectiles.length; i++) {
    const p = projectiles[i];
    if (!p || p.dead) continue;
    const pr = {
      netId: p.netId || (p.netId = `pr_${++projectileNetCounter}_${projOutIdx}`),
      x: round1(p.x),
      y: round1(p.y),
      vx: round1(p.vx || 0),
      vy: round1(p.vy || 0),
      angle: round3(p.angle || 0),
      life: round2(p.life || 1)
    };
    projOutIdx++;
    if (p.kind && p.kind !== 'orb') pr.kind = p.kind;
    if (p.subKind) pr.subKind = p.subKind;
    else if ((!p.kind || p.kind === 'orb') && p.owner &&
             (p.owner.isBoss || /^(boss_|midboss_)/.test(p.owner.type || ''))) {
      pr.subKind = 'boss_orb';
    }
    if (p.friendly) pr.friendly = true;
    if (p.deflected) pr.deflected = true;
    if ((p.friendly || p.deflected) && p.ownerSlot != null) pr.os = p.ownerSlot;
    if (p.bounces > 0) pr.bn = p.bounces;
    if (p.unblockable) pr.unblockable = true;
    if (p.pierce) pr.pierce = true;
    if (p.tier && p.tier !== 'light') pr.tier = p.tier;
    if ((p.radius || 9) !== 9) pr.radius = p.radius;
    if ((p.scale || 2) !== 2) pr.scale = p.scale;
    if ((p.damage || 20) !== 20) pr.damage = p.damage;
    if (p.curveRate) pr.cr = round3(p.curveRate);
    if (p.palette) pr.pal = p.palette;
    if (p.effect) pr.ef = p.effect;
    if (p.shape) pr.sh = p.shape;
    if (p.moveType && p.moveType !== 'straight') pr.mv = p.moveType;
    if (typeof p.parryable === 'boolean') pr.pa = p.parryable ? 1 : 0;
    if (p.accel) pr.ac = Math.round(p.accel);
    if (p.maxSpeed) pr.ms = Math.round(p.maxSpeed);
    if (p.sineAmp) pr.sa = Math.round(p.sineAmp);
    if (p.sineFreq) pr.sf = round2(p.sineFreq);
    if (p.sinePhase) pr.sp = round2(p.sinePhase);
    if (p.boomerangTime) pr.bt = round2(p.boomerangTime);
    if (Number.isFinite(p.baseAngle) && (p.moveType === 'sine' || p.moveType === 'boomerang')) {
      pr.ba = round3(p.baseAngle);
    }
    if (p.baseSpeed && (p.moveType === 'sine' || p.moveType === 'boomerang' || p.moveType === 'accelerating')) {
      pr.bs = Math.round(p.baseSpeed);
    }
    if (p.homingRate) pr.hr = round2(p.homingRate);
    if (p.splitCount > 0) {
      pr.sc = Math.trunc(p.splitCount);
      if (p.splitTime) pr.st = round2(p.splitTime);
    }
    if (p.age > 0) pr.ag = round2(p.age);
    outProj.push(pr);
  }

  const outMortars = [];
  let mortarOutIdx = 0;
  for (let i = 0; i < mortars.length; i++) {
    const m = mortars[i];
    if (!m || m.done) continue;
    const mr = {
      netId: m.netId || (m.netId = `mt_${++mortarNetCounter}_${mortarOutIdx}`),
      startX: Math.round(m.startX ?? m.x),
      startY: Math.round(m.startY ?? m.y),
      x: Math.round(m.x),
      y: Math.round(m.y),
      targetX: Math.round(m.targetX),
      targetY: Math.round(m.targetY),
      z: Math.round(m.z || 0),
      elapsed: round3(m.elapsed || 0),
      duration: round3(m.duration || 0.85),
      blastRadius: m.blastRadius || 64
    };
    mortarOutIdx++;
    if (m.unblockable) mr.unblockable = true;
    if (m.droppedOnDeath) mr.droppedOnDeath = true;
    if (m.mortarKind) mr.mk = m.mortarKind;
    outMortars.push(mr);
  }

  const outHazards = [];
  for (let i = 0; i < hazardZones.length; i++) {
    const h = hazardZones[i];
    if (!h) continue;
    outHazards.push({
      x: Math.round(h.x),
      y: Math.round(h.y),
      r: Math.round(h.r),
      life: round2(h.life || 0),
      maxLife: round2(h.maxLife || 2),
      damage: h.damage || 10
    });
  }

  const outArenaEffects = [];
  for (let i = 0; i < enemyArenaEffects.length; i++) {
    const ef = enemyArenaEffects[i];
    if (!ef) continue;
    outArenaEffects.push({
      ...ef,
      owner: undefined,
      hitTargets: undefined,
      bornTime: undefined
    });
  }

  const outMiasma = [];
  for (let i = 0; i < miasmaWaves.length; i++) {
    const mw = miasmaWaves[i];
    if (!mw) continue;
    outMiasma.push({
      x: Math.round(mw.x),
      y: Math.round(mw.y),
      r: round1(mw.r || 0),
      maxR: mw.maxR || 230,
      speed: mw.speed || 185,
      angle: round3(mw.angle || 0),
      halfAngle: mw.halfAngle || 0.95,
      thickness: mw.thickness || 26,
      damage: mw.damage || 40
    });
  }

  return {
    waveIndex: s.waveIndex ?? 0,
    wavesCleared: s.wavesCleared ?? 0,
    lastWaveClearTimeMs: Math.round(s.lastWaveClearTimeMs || 0),
    runElapsedMs: Math.round(s.runElapsedMs || 0),
    waveClock: round3(s.waveClock || 0),
    waveClearDelay: round3(s.waveClearDelay || 0),
    waveClearedAwarded: Boolean(s.waveClearedAwarded),
    kills: s.kills ?? 0,
    currentWaveTitle: s.currentWaveTitle || '',
    currentWaveIsBoss: Boolean(s.currentWaveIsBoss),
    currentWaveIsWarden: Boolean(s.currentWaveIsWarden),
    pendingGroupsSpawned,
    players: outPlayers,
    spawnRifts: outRifts,
    pickups: outPickups,
    enemies: outEnemies,
    projectiles: outProj,
    mortars: outMortars,
    hazardZones: outHazards,
    enemyArenaEffects: outArenaEffects,
    miasmaWaves: outMiasma
  };
}

export function interpolateWorldEntities(state, dt) {
  if (!state || typeof state !== 'object' || !Number.isFinite(dt) || dt <= 0) {
    return state;
  }

  const now = nowMs();
  const playersArr = Array.isArray(state.players) ? state.players : null;
  let anyParryWindowNear = false;

  if (Array.isArray(state.immunePings) && state.immunePings.length > 0) {
    let imWrite = 0;
    for (let i = 0; i < state.immunePings.length; i++) {
      const ip = state.immunePings[i];
      if (!ip) continue;
      ip.life -= dt;
      if (ip.life <= 0) continue;
      ip.y += (ip.vy || -24) * dt;
      state.immunePings[imWrite++] = ip;
    }
    state.immunePings.length = imWrite;
  }

  // 1. Remote Enemies (60fps position dead-reckoning + blending, telegraph timers & HP trails)
  if (Array.isArray(state.enemies)) {
    const enemyBlend = Math.min(1, dt * 20);
    for (const e of state.enemies) {
      if (!e || e.dead) continue;

      e.animTime = (e.animTime || 0) + dt;
      if (e.hurtFlash > 0) e.hurtFlash = Math.max(0, e.hurtFlash - dt);
      if (e.immuneFlashTimer > 0) e.immuneFlashTimer = Math.max(0, e.immuneFlashTimer - dt);
      if (e.spawnTimer > 0) e.spawnTimer = Math.max(0, e.spawnTimer - dt);
      if (e.aiTimer > 0) e.aiTimer = Math.max(0, e.aiTimer - dt);
      if (e.shadowGlyphTimer > 0) e.shadowGlyphTimer = Math.max(0, e.shadowGlyphTimer - dt);
      if (e.oneShotFlashTimer > 0) e.oneShotFlashTimer = Math.max(0, e.oneShotFlashTimer - dt);
      if (e.axeStuckTimer > 0) e.axeStuckTimer = Math.max(0, e.axeStuckTimer - dt);
      if (e.staggerTimer > 0) e.staggerTimer = Math.max(0, e.staggerTimer - dt);
      if (e.phaseRoarTimer > 0) e.phaseRoarTimer = Math.max(0, e.phaseRoarTimer - dt);
      if (e.invulnTimer > 0) {
        e.invulnTimer = Math.max(0, e.invulnTimer - dt);
        if (e.invulnTimer <= 0 && (e.phaseRoarTimer || 0) <= 0) {
          e.invulnerable = false;
        }
      }
      if (e.punishTimer > 0) e.punishTimer = Math.max(0, e.punishTimer - dt);

      if (typeof e.hp === 'number') {
        e.hpTrail = lerp(e.hpTrail ?? e.hp, Math.max(0, e.hp), Math.min(1, dt * 4.5));
      }

      const vx = Number(e.vx) || 0;
      const vy = Number(e.vy) || 0;
      const ageMs =
        typeof e._netLastUpdate === 'number' ? Math.max(0, now - e._netLastUpdate) : 0;
      const canProject = ageMs <= DEAD_RECKON_MAX_AGE_MS;

      if (Number.isFinite(e._netTargetX) && Number.isFinite(e._netTargetY)) {
        if (canProject && (Math.abs(vx) > 0.01 || Math.abs(vy) > 0.01)) {
          e._netTargetX += vx * dt;
          e._netTargetY += vy * dt;
          e.x += vx * dt;
          e.y += vy * dt;
        }
        const errX = e._netTargetX - e.x;
        const errY = e._netTargetY - e.y;
        const dist = Math.hypot(errX, errY);
        if (dist > SNAP_DISTANCE_ENEMY) {
          e.x = e._netTargetX;
          e.y = e._netTargetY;
        } else if (dist > 0.001) {
          e.x += errX * enemyBlend;
          e.y += errY * enemyBlend;
        }
      } else if (Math.abs(vx) > 0.01 || Math.abs(vy) > 0.01) {
        e.x += vx * dt;
        e.y += vy * dt;
      }

      if (Number.isFinite(e._netTargetZ)) {
        e.z = lerp(e.z || 0, e._netTargetZ, enemyBlend);
      }

      if (Array.isArray(e.orbitingMoons) && e.orbitingMoons.length > 0) {
        const phase = e.phase || 1;
        const angSpeed = phase >= 4 ? 2.75 : phase === 3 ? 2.35 : phase === 2 ? 2.0 : 1.65;
        for (const moon of e.orbitingMoons) {
          if (!moon) continue;
          moon.angle = ((moon.angle || 0) + dt * angSpeed) % TAU;
          moon.x = e.x + Math.cos(moon.angle) * 92;
          moon.y = e.y + Math.sin(moon.angle) * 92;
        }
      }

      if (!anyParryWindowNear && e.parryable && playersArr) {
        for (let i = 0; i < playersArr.length; i++) {
          const pl = playersArr[i];
          if (pl && !pl.downed && pl.hp > 0 && Math.hypot(e.x - pl.x, e.y - pl.y) < 250) {
            anyParryWindowNear = true;
            break;
          }
        }
      }
    }
  }

  // 2. Remote Projectiles (60fps ballistic projection across all movement families + error blending)
  if (Array.isArray(state.projectiles)) {
    const projBlend = Math.min(1, dt * 24);
    for (const p of state.projectiles) {
      if (!p || p.dead) continue;
      p.age = (p.age || 0) + dt;
      const mv = p.moveType || '';
      if (mv === 'accelerating' && p.accel) {
        const curSpd = Math.hypot(p.vx || 0, p.vy || 0);
        const maxSpd = p.maxSpeed || Math.max(540, (p.baseSpeed || curSpd || 220) * 1.9);
        const nextSpd = Math.min(maxSpd, curSpd + p.accel * dt);
        const ang = Number.isFinite(p.angle) ? p.angle : Math.atan2(p.vy || 0, p.vx || 1);
        p.vx = Math.cos(ang) * nextSpd;
        p.vy = Math.sin(ang) * nextSpd;
      } else if (mv === 'sine' && p.sineAmp) {
        if (!Number.isFinite(p.baseAngle)) p.baseAngle = Number.isFinite(p.angle) ? p.angle : Math.atan2(p.vy || 0, p.vx || 1);
        if (!p.baseSpeed) p.baseSpeed = Math.hypot(p.vx || 0, p.vy || 0) || 230;
        const freq = p.sineFreq || 7.2;
        const latV = p.sineAmp * freq * Math.cos(p.age * freq + (p.sinePhase || 0));
        const cosB = Math.cos(p.baseAngle);
        const sinB = Math.sin(p.baseAngle);
        p.vx = cosB * p.baseSpeed - sinB * latV;
        p.vy = sinB * p.baseSpeed + cosB * latV;
        p.angle = Math.atan2(p.vy, p.vx);
      } else if (mv === 'boomerang' && p.boomerangTime) {
        if (!Number.isFinite(p.baseAngle)) p.baseAngle = Number.isFinite(p.angle) ? p.angle : Math.atan2(p.vy || 0, p.vx || 1);
        if (!p.baseSpeed) p.baseSpeed = Math.hypot(p.vx || 0, p.vy || 0) || 340;
        if (p.curveRate) p.baseAngle += p.curveRate * dt;
        const factor = clamp(1 - p.age / Math.max(0.2, p.boomerangTime), -1.15, 1.0);
        p.vx = Math.cos(p.baseAngle) * p.baseSpeed * factor;
        p.vy = Math.sin(p.baseAngle) * p.baseSpeed * factor;
        if (Math.abs(factor) > 0.04) p.angle = factor >= 0 ? p.baseAngle : p.baseAngle + Math.PI;
      } else if (p.curveRate && (p.vx || p.vy)) {
        const spd = Math.hypot(p.vx || 0, p.vy || 0);
        p.angle = (Number(p.angle) || Math.atan2(p.vy || 0, p.vx || 1)) + p.curveRate * dt;
        p.vx = Math.cos(p.angle) * spd;
        p.vy = Math.sin(p.angle) * spd;
      }
      const vx = Number(p.vx) || 0;
      const vy = Number(p.vy) || 0;
      const ageMs =
        typeof p._netLastUpdate === 'number' ? Math.max(0, now - p._netLastUpdate) : 0;

      if (Number.isFinite(p._netTargetX) && Number.isFinite(p._netTargetY)) {
        if (ageMs <= DEAD_RECKON_MAX_AGE_MS) {
          p._netTargetX += vx * dt;
          p._netTargetY += vy * dt;
          p.x += vx * dt;
          p.y += vy * dt;
        }
        const errX = p._netTargetX - p.x;
        const errY = p._netTargetY - p.y;
        const dist = Math.hypot(errX, errY);
        if (dist > SNAP_DISTANCE_PROJECTILE) {
          p.x = p._netTargetX;
          p.y = p._netTargetY;
        } else if (dist > 0.001) {
          p.x += errX * projBlend;
          p.y += errY * projBlend;
        }
      } else {
        p.x += vx * dt;
        p.y += vy * dt;
      }

      if (typeof p.life === 'number') {
        p.life = Math.max(0, p.life - dt);
      }

      const isParryableProj =
        !p.friendly &&
        !p.unblockable &&
        (p.effect ? p.effect === 'parryable' : p.tier !== 'heavy');
      if (!anyParryWindowNear && playersArr && isParryableProj) {
        for (let i = 0; i < playersArr.length; i++) {
          const pl = playersArr[i];
          if (pl && !pl.downed && pl.hp > 0 && Math.hypot(p.x - pl.x, p.y - pl.y) < 150) {
            anyParryWindowNear = true;
            break;
          }
        }
      }
    }
  }

  // 3. Remote Arcing Mortars & Volatile Flasks
  if (Array.isArray(state.mortars)) {
    for (const m of state.mortars) {
      if (!m || m.done) continue;
      m.elapsed = (m.elapsed || 0) + dt;
      if (m.elapsed < 0) continue;
      const dur = Math.max(0.05, m.duration || 0.85);
      const t = clamp(m.elapsed / dur, 0, 1);
      if (!m.droppedOnDeath) {
        m.x = lerp(m.startX ?? m.x, m.targetX, t);
        m.y = lerp(m.startY ?? m.y, m.targetY, t);
        m.z = Math.sin(t * Math.PI) * 95;
      } else {
        m.z = 4 + Math.abs(Math.sin(t * Math.PI * 3)) * 8;
      }
    }
  }

  // 4. Spawn Rifts, Pickups, Hazard Zones, Arena Effects & Miasma Waves
  if (Array.isArray(state.spawnRifts)) {
    for (const r of state.spawnRifts) {
      if (r && r.timer > 0) r.timer = Math.max(0, r.timer - dt);
    }
  }

  if (Array.isArray(state.pickups)) {
    for (const pk of state.pickups) {
      if (!pk) continue;
      if (pk.grace > 0) pk.grace = Math.max(0, pk.grace - dt);
      if (Number.isFinite(pk.life) && pk.life > 0) {
        pk.life = Math.max(0, pk.life - dt);
      }
    }
  }

  if (Array.isArray(state.hazardZones)) {
    for (const hz of state.hazardZones) {
      if (hz && hz.life > 0) hz.life = Math.max(0, hz.life - dt);
    }
  }

  if (Array.isArray(state.enemyArenaEffects)) {
    for (const ef of state.enemyArenaEffects) {
      if (!ef) continue;
      if (ef.kind === 'tectonic_fissure') {
        if (!ef.erupted && ef.delay > 0) ef.delay = Math.max(0, ef.delay - dt);
        else if (ef.erupted && ef.flashTimer > 0) {
          ef.flashTimer = Math.max(0, ef.flashTimer - dt);
        }
      } else if (typeof ef.life === 'number' && ef.life > 0) {
        ef.life = Math.max(0, ef.life - dt);
      }
    }
  }

  if (Array.isArray(state.miasmaWaves)) {
    for (const mw of state.miasmaWaves) {
      if (!mw) continue;
      mw.r = Math.min(mw.maxR || 230, (mw.r || 0) + (mw.speed || 185) * dt);
    }
  }

  state.parryAlertActive = anyParryWindowNear;
  return state;
}

// ----------------------------------------------------------------------------
// 3. CO-OP WEBSOCKET CLIENT (25 HZ TRANSPORT, PING & SEAMLESS HOST HANDOVER)
// ----------------------------------------------------------------------------
export class CoopNetClient {
  constructor(callbacks = {}, opts = {}) {
    this.callbacks = callbacks && typeof callbacks === 'object' ? callbacks : {};
    const safeOpts = opts && typeof opts === 'object' ? opts : {};

    this.fetchImpl =
      safeOpts.fetch ||
      (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
    this.WebSocketImpl = safeOpts.WebSocket || globalThis.WebSocket || null;
    this.baseUrl =
      safeOpts.baseUrl ||
      (typeof globalThis.location === 'object' &&
      globalThis.location?.origin &&
      globalThis.location.origin !== 'null'
        ? globalThis.location.origin
        : '');
    this.pingIntervalMs =
      Number(safeOpts.pingIntervalMs) > 0 ? Number(safeOpts.pingIntervalMs) : 1500;

    this.active = false;
    this.connected = false;
    this.connecting = false;
    this.roomCode = '';
    this.clientId = '';
    this.slot = 0;
    this.isHost = false;
    this.hostClientId = '';
    this.hostSlot = 0;
    this.phase = 'idle'; // 'idle' | 'lobby' | 'playing' | 'gameover'
    this.locked = false;
    this.callsign = sanitizeCallsign(safeOpts.callsign, 'WANDERER');
    this.ready = false;
    this.pingMs = 0;
    this.roster = [];
    this.runId = 0;
    this.runSeed = 0;
    this.runToken = '';
    this.launchPartySize = 1;
    this.activePartySize = 1;
    this.lastSnapshotSeq = 0;
    this.outPlayerSeq = 0;
    this.outWorldSeq = 0;
    this.syncAccumMs = 0;
    this.worldSyncAccumMs = 0;

    this.ws = null;
    this._pingTimer = null;
    this._joinId = 0;
    this._pendingJoinReject = null;
    this._lastSnapshotHostSlot = -1;
  }

  _resolveHttpBase() {
    const raw =
      this.baseUrl ||
      (typeof globalThis.location === 'object' &&
      globalThis.location?.origin &&
      globalThis.location.origin !== 'null'
        ? globalThis.location.origin
        : '');
    if (!raw) return '';
    return raw
      .replace(/^wss:\/\//i, 'https://')
      .replace(/^ws:\/\//i, 'http://')
      .replace(/\/+$/, '');
  }

  _resolveWsBase() {
    const httpBase = this._resolveHttpBase();
    if (httpBase) {
      if (/^https:\/\//i.test(httpBase)) {
        return httpBase.replace(/^https:\/\//i, 'wss://');
      }
      if (/^http:\/\//i.test(httpBase)) {
        return httpBase.replace(/^http:\/\//i, 'ws://');
      }
      return `ws://${httpBase}`;
    }
    if (typeof globalThis.location === 'object' && globalThis.location?.host) {
      const proto = globalThis.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${globalThis.location.host}`;
    }
    return 'ws://127.0.0.1:8788';
  }

  _clearPingLoop() {
    if (this._pingTimer !== null) {
      clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
  }

  _startPingLoop() {
    this._clearPingLoop();
    const sendPing = () => {
      if (!this.connected || !this.ws) return;
      this._send({
        type: 'ping',
        clientTs: nowMs(),
        pingMs: this.pingMs
      });
    };
    sendPing();
    this._pingTimer = setInterval(sendPing, this.pingIntervalMs);
    if (this._pingTimer && typeof this._pingTimer.unref === 'function') {
      this._pingTimer.unref();
    }
  }

  _closeCurrentSocketQuietly(rejectReason = null) {
    this._joinId++;
    this._clearPingLoop();

    if (typeof this._pendingJoinReject === 'function') {
      const rejectFn = this._pendingJoinReject;
      this._pendingJoinReject = null;
      if (rejectReason) {
        rejectFn(rejectReason);
      }
    }

    const oldWs = this.ws;
    this.ws = null;
    if (oldWs) {
      try {
        oldWs.close(1000, 'Client closing');
      } catch {
        // Ignore close errors on already-closed sockets
      }
    }
  }

  _send(payload) {
    if (!this.ws || !this.connected) return false;
    if (typeof this.ws.readyState === 'number' && this.ws.readyState !== 1) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  _syncSelfFromRoster() {
    if (!Array.isArray(this.roster) || !this.clientId) return;
    for (const member of this.roster) {
      if (member && member.clientId === this.clientId) {
        this.ready = Boolean(member.ready);
        if (typeof member.slot === 'number') this.slot = member.slot;
        if (member.callsign) this.callsign = member.callsign;
        break;
      }
    }
  }

  async createRoom(callsign) {
    const sanitized = sanitizeCallsign(callsign ?? this.callsign, 'WANDERER');
    this.callsign = sanitized;

    if (typeof this.fetchImpl !== 'function') {
      const err = { code: 'NO_FETCH', message: 'Fetch API unavailable.' };
      this.callbacks.onError?.(err);
      throw err;
    }

    const baseHttp = this._resolveHttpBase();
    let res;
    let data = null;
    try {
      res = await this.fetchImpl(`${baseHttp}/api/lobby/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callsign: sanitized })
      });
      data = await res.json().catch(() => null);
    } catch (networkErr) {
      const err = {
        code: 'NETWORK_ERROR',
        message: networkErr?.message || 'Could not reach Sanctum lobby server.'
      };
      this.callbacks.onError?.(err);
      throw err;
    }

    if (!res.ok || !data?.ok || !data?.roomCode) {
      const err = {
        code:
          data?.code ||
          (res.status === 429 ? 'RATE_LIMITED' : 'CREATE_ROOM_FAILED'),
        message: data?.error || data?.message || 'Could not create Sanctum room.'
      };
      this.callbacks.onError?.(err);
      throw err;
    }

    return await this.joinRoom(data.roomCode, sanitized);
  }

  async joinRoom(rawCode, callsign) {
    const roomCode = normalizeRoomCode(rawCode);
    if (!roomCode) {
      const err = {
        code: 'INVALID_ROOM_CODE',
        message: 'Enter a valid 4-character room code.'
      };
      this.callbacks.onError?.(err);
      throw err;
    }

    const sanitizedCallsign = sanitizeCallsign(callsign ?? this.callsign, 'WANDERER');
    this.callsign = sanitizedCallsign;

    if (typeof this.WebSocketImpl !== 'function') {
      const err = {
        code: 'NO_WEBSOCKET',
        message: 'WebSocket transport is unavailable.'
      };
      this.callbacks.onError?.(err);
      throw err;
    }

    this._closeCurrentSocketQuietly({
      code: 'REPLACED',
      message: 'Connection superseded by a new room join.'
    });

    const joinId = this._joinId;
    const wsBase = this._resolveWsBase();
    const wsUrl = `${wsBase}/api/lobby/${roomCode}/ws?callsign=${encodeURIComponent(
      sanitizedCallsign
    )}`;

    this.active = true;
    this.connecting = true;
    this.connected = false;
    this.roomCode = roomCode;
    this.pingMs = 0;
    this.lastSnapshotSeq = 0;
    this.outPlayerSeq = 0;
    this.outWorldSeq = 0;
    this.syncAccumMs = 0;
    this._lastSnapshotHostSlot = -1;

    return await new Promise((resolve, reject) => {
      let welcomed = false;
      let settled = false;
      let lastJoinError = null;

      const failJoin = (errObj) => {
        if (settled) return;
        settled = true;
        this._pendingJoinReject = null;
        this._clearPingLoop();
        if (this._joinId === joinId) {
          this.connecting = false;
          this.connected = false;
          this.active = false;
          this.phase = 'idle';
          this.ws = null;
        }
        reject(errObj);
      };

      this._pendingJoinReject = failJoin;

      let ws;
      try {
        ws = new this.WebSocketImpl(wsUrl);
      } catch (openErr) {
        failJoin({
          code: 'WS_OPEN_FAILED',
          message: openErr?.message || 'Failed to open WebSocket connection.'
        });
        return;
      }

      this.ws = ws;

      const onRawMessage = (rawData) => {
        if (this._joinId !== joinId || this.ws !== ws) return;

        let text = rawData;
        if (rawData && typeof rawData === 'object' && 'data' in rawData) {
          text = rawData.data;
        }
        if (typeof text !== 'string') {
          if (text && typeof text.toString === 'function') {
            text = text.toString();
          } else {
            return;
          }
        }

        let msg;
        try {
          msg = JSON.parse(text);
        } catch {
          return;
        }
        if (!msg || typeof msg.type !== 'string') return;

        if (!welcomed) {
          if (msg.type === 'welcome') {
            welcomed = true;
            settled = true;
            this._pendingJoinReject = null;
            this.connecting = false;
            this.connected = true;
            this.active = true;
            this._handleMessage(msg);
            this._startPingLoop();
            resolve(msg);
            return;
          }
          if (msg.type === 'error') {
            lastJoinError = {
              code: msg.code || 'JOIN_ERROR',
              message: msg.message || msg.error || 'Could not join Sanctum room.'
            };
            this.callbacks.onError?.(msg);
            try {
              ws.close(1000, 'Join error');
            } catch {
              // Ignore
            }
            failJoin(lastJoinError);
            return;
          }
        }

        this._handleMessage(msg);
      };

      const onSocketClose = (ev = {}) => {
        if (this._joinId !== joinId) return;
        const closeCode = typeof ev?.code === 'number' ? ev.code : 1006;
        const closeReason = typeof ev?.reason === 'string' ? ev.reason : '';

        this._clearPingLoop();

        if (!welcomed) {
          let errObj = lastJoinError;
          if (!errObj) {
            if (closeCode === 4004) {
              errObj = {
                code: 'ROOM_FULL',
                message: closeReason || 'SANCTUM PARTY IS FULL (4/4)',
                closeCode
              };
            } else if (closeCode === 4003) {
              const isFull = /full/i.test(closeReason);
              errObj = {
                code: isFull ? 'ROOM_FULL' : 'ROOM_LOCKED',
                message:
                  closeReason ||
                  (isFull
                    ? 'Room already has 4 players.'
                    : 'Run already in progress — room is locked.'),
                closeCode
              };
            } else if (closeCode >= 4000 && closeCode < 4100) {
              errObj = {
                code: 'JOIN_REJECTED',
                message: closeReason || 'Room rejected connection.',
                closeCode
              };
            } else {
              errObj = {
                code: 'CONNECTION_FAILED',
                message: closeReason || 'Could not connect to Sanctum room.',
                closeCode
              };
            }
          }
          failJoin(errObj);
          return;
        }

        this.ws = null;
        this.connected = false;
        this.connecting = false;
        this.active = false;
        this.phase = 'idle';
        this.callbacks.onDisconnected?.({
          reason: 'closed',
          code: closeCode,
          closeReason
        });
      };

      const onSocketError = () => {
        if (this._joinId !== joinId) return;
        if (!welcomed && !lastJoinError) {
          lastJoinError = {
            code: 'CONNECTION_FAILED',
            message: 'WebSocket connection failed.'
          };
        }
      };

      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener('message', onRawMessage);
        ws.addEventListener('close', onSocketClose);
        ws.addEventListener('error', onSocketError);
      } else if (typeof ws.on === 'function') {
        ws.on('message', (data) => onRawMessage(data));
        ws.on('close', (code, reason) =>
          onSocketClose({
            code,
            reason: reason && typeof reason.toString === 'function' ? reason.toString() : ''
          })
        );
        ws.on('error', onSocketError);
      } else {
        ws.onmessage = onRawMessage;
        ws.onclose = onSocketClose;
        ws.onerror = onSocketError;
      }
    });
  }

  leaveRoom() {
    this._closeCurrentSocketQuietly({
      code: 'LEFT_ROOM',
      message: 'Left room.'
    });

    this.active = false;
    this.connected = false;
    this.connecting = false;
    this.roomCode = '';
    this.clientId = '';
    this.slot = 0;
    this.isHost = false;
    this.hostClientId = '';
    this.hostSlot = 0;
    this.phase = 'idle';
    this.locked = false;
    this.ready = false;
    this.pingMs = 0;
    this.roster = [];
    this.runId = 0;
    this.runSeed = 0;
    this.runToken = '';
    this.launchPartySize = 1;
    this.activePartySize = 1;
    this.lastSnapshotSeq = 0;
    this.outPlayerSeq = 0;
    this.outWorldSeq = 0;
    this.syncAccumMs = 0;
    this._lastSnapshotHostSlot = -1;

    this.callbacks.onDisconnected?.({ reason: 'left' });
  }

  setCallsign(name) {
    this.callsign = sanitizeCallsign(name, 'WANDERER');
    this._send({ type: 'set_callsign', callsign: this.callsign });
    return this.callsign;
  }

  setReady(ready) {
    const next = Boolean(ready);
    this.ready = next;
    return this._send({ type: 'set_ready', ready: next });
  }

  toggleReady() {
    return this._send({ type: 'toggle_ready' });
  }

  startRun(inputMode = 'keyboard') {
    if (!this.isHost) return false;
    return this._send({
      type: 'start_run',
      inputMode: String(inputMode || 'keyboard')
    });
  }

  returnToLobby() {
    return this._send({ type: 'return_to_lobby' });
  }

  sendPlayerAction(action, payload = {}) {
    if (!this.active || !this.connected || this.phase !== 'playing') {
      return false;
    }
    const safePayload = payload && typeof payload === 'object' ? payload : {};
    const msg = { type: 'player_action', action, ...safePayload };
    msg.type = 'player_action';
    msg.action = action;
    return this._send(msg);
  }

  sendCombatEvent(kind, payload = {}) {
    if (!this.active || !this.connected || this.phase !== 'playing') {
      return false;
    }
    const safePayload = payload && typeof payload === 'object' ? payload : {};
    const msg = { type: 'combat_event', kind, ...safePayload };
    msg.type = 'combat_event';
    msg.kind = kind;
    return this._send(msg);
  }

  sendPartyWipe(stats = {}) {
    if (!this.active || !this.connected || !this.isHost) {
      return false;
    }
    const safeStats = stats && typeof stats === 'object' ? stats : {};
    const msg = { type: 'party_wipe', ...safeStats };
    msg.type = 'party_wipe';
    return this._send(msg);
  }

  tickSync(dt, localPlayer, worldState) {
    if (!this.active || !this.connected || this.phase !== 'playing') {
      return false;
    }
    if (!Number.isFinite(dt) || dt <= 0) {
      return false;
    }

    let sent = false;
    const dtMs = dt * 1000;
    this.syncAccumMs += dtMs;
    if (this.syncAccumMs >= NET_SYNC_INTERVAL_MS) {
      this.syncAccumMs = Math.min(
        this.syncAccumMs - NET_SYNC_INTERVAL_MS,
        NET_SYNC_INTERVAL_MS * 0.5
      );
      if (localPlayer) {
        this._send({
          type: 'player_state',
          seq: ++this.outPlayerSeq,
          state: serializeLocalPlayerState(localPlayer)
        });
        sent = true;
      }
    }

    if (this.isHost && worldState) {
      this.worldSyncAccumMs = (this.worldSyncAccumMs || 0) + dtMs;
      if (this.worldSyncAccumMs >= WORLD_SNAPSHOT_INTERVAL_MS) {
        this.worldSyncAccumMs = Math.min(
          this.worldSyncAccumMs - WORLD_SNAPSHOT_INTERVAL_MS,
          WORLD_SNAPSHOT_INTERVAL_MS * 0.5
        );
        this._send({
          type: 'world_snapshot',
          seq: ++this.outWorldSeq,
          snapshot: serializeWorldSnapshot(worldState)
        });
        sent = true;
      }
    }

    return sent;
  }

  _handleMessage(msg) {
    switch (msg.type) {
      case 'welcome': {
        if (msg.clientId) this.clientId = msg.clientId;
        if (typeof msg.slot === 'number') this.slot = msg.slot;
        if (msg.roomCode) {
          this.roomCode = normalizeRoomCode(msg.roomCode) || this.roomCode;
        }
        if (msg.hostClientId !== undefined) this.hostClientId = msg.hostClientId;
        if (typeof msg.hostSlot === 'number') this.hostSlot = msg.hostSlot;
        this.isHost =
          typeof msg.isHost === 'boolean'
            ? msg.isHost
            : Boolean(this.clientId && this.clientId === this.hostClientId);
        this.phase = msg.phase || 'lobby';
        this.locked = Boolean(msg.locked);
        if (Array.isArray(msg.roster)) this.roster = msg.roster;
        this.activePartySize = msg.activePartySize || this.roster.length || 1;
        this._syncSelfFromRoster();
        this.callbacks.onWelcome?.(msg);
        this.callbacks.onRoster?.(msg);
        break;
      }

      case 'roster_state': {
        if (msg.phase) this.phase = msg.phase;
        if (typeof msg.locked === 'boolean') this.locked = msg.locked;
        if (msg.hostClientId !== undefined) this.hostClientId = msg.hostClientId;
        if (typeof msg.hostSlot === 'number') this.hostSlot = msg.hostSlot;
        if (Array.isArray(msg.roster)) this.roster = msg.roster;
        this.activePartySize = msg.activePartySize || this.roster.length || 1;
        this.isHost = Boolean(this.clientId && this.clientId === this.hostClientId);
        this._syncSelfFromRoster();
        this.callbacks.onRoster?.(msg);
        break;
      }

      case 'pong': {
        const sentTs = typeof msg.clientTs === 'number' ? msg.clientTs : nowMs();
        const rtt = Math.max(1, Math.round(nowMs() - sentTs));
        this.pingMs =
          this.pingMs > 0 ? Math.round(this.pingMs * 0.6 + rtt * 0.4) : rtt;
        if (Array.isArray(this.roster) && this.clientId) {
          for (const member of this.roster) {
            if (member && member.clientId === this.clientId) {
              member.pingMs = this.pingMs;
              break;
            }
          }
        }
        this.callbacks.onPing?.(this.pingMs);
        break;
      }

      case 'ping_update': {
        if (Array.isArray(this.roster)) {
          if (Array.isArray(msg.pings)) {
            for (const p of msg.pings) {
              if (!p) continue;
              const match = this.roster.find(
                (r) =>
                  r &&
                  ((p.clientId && r.clientId === p.clientId) ||
                    (typeof p.slot === 'number' && r.slot === p.slot))
              );
              if (match && typeof p.pingMs === 'number') {
                match.pingMs = Math.max(0, Math.round(p.pingMs));
              }
            }
          } else {
            const match = this.roster.find(
              (r) =>
                r &&
                ((msg.clientId && r.clientId === msg.clientId) ||
                  (!msg.clientId && typeof msg.slot === 'number' && r.slot === msg.slot))
            );
            if (match && typeof msg.pingMs === 'number') {
              match.pingMs = Math.max(0, Math.round(msg.pingMs));
            }
          }
        }
        this.callbacks.onRoster?.({
          roster: this.roster,
          phase: this.phase,
          locked: this.locked,
          hostClientId: this.hostClientId,
          hostSlot: this.hostSlot
        });
        break;
      }

      case 'run_started': {
        this.phase = 'playing';
        this.locked = true;
        if (typeof msg.runId === 'number') this.runId = msg.runId;
        if (typeof msg.runSeed === 'number') this.runSeed = msg.runSeed;
        else if (typeof msg.seed === 'number') this.runSeed = msg.seed;
        if (typeof msg.runToken === 'string') this.runToken = msg.runToken;
        if (Array.isArray(msg.roster)) this.roster = msg.roster;
        this.launchPartySize = msg.partySize || this.roster.length || 1;
        this.activePartySize = msg.activePartySize || msg.partySize || this.launchPartySize;
        if (msg.hostClientId !== undefined) this.hostClientId = msg.hostClientId;
        if (typeof msg.hostSlot === 'number') this.hostSlot = msg.hostSlot;
        this.isHost = Boolean(this.clientId && this.clientId === this.hostClientId);
        this.lastSnapshotSeq = 0;
        this.outPlayerSeq = 0;
        this.outWorldSeq = 0;
        this.syncAccumMs = 0;
        this._lastSnapshotHostSlot = this.hostSlot;
        this.callbacks.onRunStarted?.(msg);
        break;
      }

      case 'peer_state': {
        if (msg.clientId && msg.clientId === this.clientId) break;
        this.callbacks.onPeerState?.(msg);
        break;
      }

      case 'peer_action': {
        if (msg.clientId && msg.clientId === this.clientId) break;
        this.callbacks.onPeerAction?.(msg);
        break;
      }

      case 'world_snapshot': {
        if (msg.clientId && msg.clientId === this.clientId) break;
        const incomingHostSlot =
          typeof msg.hostSlot === 'number'
            ? msg.hostSlot
            : typeof msg.fromSlot === 'number'
            ? msg.fromSlot
            : this.hostSlot;
        const hostSlotChanged =
          this._lastSnapshotHostSlot !== -1 &&
          incomingHostSlot !== this._lastSnapshotHostSlot;

        if (
          !hostSlotChanged &&
          typeof msg.seq === 'number' &&
          msg.seq < this.lastSnapshotSeq
        ) {
          break;
        }

        this._lastSnapshotHostSlot = incomingHostSlot;
        if (typeof msg.seq === 'number') {
          this.lastSnapshotSeq = msg.seq;
        }
        this.callbacks.onWorldSnapshot?.(msg);
        break;
      }

      case 'combat_event': {
        this.callbacks.onCombatEvent?.(msg);
        break;
      }

      case 'player_left': {
        if (Array.isArray(msg.roster)) {
          this.roster = msg.roster;
        } else if (msg.clientId && Array.isArray(this.roster)) {
          this.roster = this.roster.filter((r) => r && r.clientId !== msg.clientId);
        }
        this.activePartySize = msg.activePartySize || this.roster.length || 1;
        if (msg.hostClientId !== undefined) this.hostClientId = msg.hostClientId;
        if (typeof msg.hostSlot === 'number') this.hostSlot = msg.hostSlot;
        this.isHost = Boolean(this.clientId && this.clientId === this.hostClientId);
        this.callbacks.onPlayerLeft?.(msg);
        this.callbacks.onRoster?.(msg);
        break;
      }

      case 'host_handover': {
        const nextHostId =
          msg.newHostId ?? msg.newHostClientId ?? msg.hostClientId ?? this.hostClientId;
        const nextHostSlot =
          typeof msg.newHostSlot === 'number'
            ? msg.newHostSlot
            : typeof msg.hostSlot === 'number'
            ? msg.hostSlot
            : this.hostSlot;

        this.hostClientId = nextHostId;
        this.hostSlot = nextHostSlot;
        if (typeof msg.activePartySize === 'number') {
          this.activePartySize = msg.activePartySize;
        }
        if (Array.isArray(msg.roster)) {
          this.roster = msg.roster;
        } else if (Array.isArray(this.roster)) {
          for (const member of this.roster) {
            if (member) {
              member.isHost = member.clientId === this.hostClientId;
            }
          }
        }
        const wasHost = this.isHost;
        this.isHost = Boolean(this.clientId && this.clientId === nextHostId);
        this.lastSnapshotSeq = 0;
        this._lastSnapshotHostSlot = nextHostSlot;
        if (this.isHost && !wasHost) {
          this.outWorldSeq = 0;
          this.syncAccumMs = NET_SYNC_INTERVAL_MS;
        }
        this.callbacks.onHostHandover?.(msg);
        break;
      }

      case 'party_wipe': {
        this.phase = 'gameover';
        this.callbacks.onPartyWipe?.(msg);
        break;
      }

      case 'returned_to_lobby': {
        this.phase = 'lobby';
        this.locked = false;
        if (Array.isArray(msg.roster)) this.roster = msg.roster;
        if (msg.hostClientId !== undefined) this.hostClientId = msg.hostClientId;
        if (typeof msg.hostSlot === 'number') this.hostSlot = msg.hostSlot;
        this.isHost = Boolean(this.clientId && this.clientId === this.hostClientId);
        this.activePartySize = msg.activePartySize || this.roster.length || 1;
        this.lastSnapshotSeq = 0;
        this._syncSelfFromRoster();
        this.callbacks.onReturnedToLobby?.(msg);
        this.callbacks.onRoster?.(msg);
        break;
      }

      case 'error': {
        this.callbacks.onError?.(msg);
        break;
      }

      default:
        break;
    }
  }
}
