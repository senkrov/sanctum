/* ============================================================================
 * SANCTUM (v1.0.0) — 1–4 Player Co-op WebSocket Client, 25 Hz Delta Transport,
 * Client-Side Prediction & Reconciliation, ~100ms Buffered Entity Interpolation,
 * Lag-Compensated Event Relay & Seamless Host Handover
 * Zero-dependency Vanilla ES Module (public/net.js)
 * ============================================================================ */

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

export const NET_SYNC_HZ = 25;
export const NET_SYNC_INTERVAL_MS = 40;
export const WORLD_SNAPSHOT_HZ = 25;
export const WORLD_SNAPSHOT_INTERVAL_MS = 40;

export const INTERP_BUFFER_MS = 100;
export const HOST_PEER_BUFFER_MS = 45;
export const MAX_EXTRAPOLATE_MS = 120;
export const KEYFRAME_INTERVAL_TICKS = 25;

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

function normAngle(a) {
  let r = Number(a) || 0;
  while (r > Math.PI) r -= TAU;
  while (r < -Math.PI) r += TAU;
  return r;
}

function lerpAngle(a, b, t) {
  return a + normAngle(b - a) * t;
}

function nowMs() {
  return typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now();
}

function utf8ByteLength(str) {
  if (typeof str !== 'string') return 0;
  if (typeof globalThis.TextEncoder === 'function') {
    if (!utf8ByteLength._enc) utf8ByteLength._enc = new globalThis.TextEncoder();
    return utf8ByteLength._enc.encode(str).byteLength;
  }
  return str.length;
}

// ----------------------------------------------------------------------------
// 0. OPT-IN DEBUG NETWORK SIMULATOR (?netSim=1&rtt=100&jitter=20&loss=0.01)
//    Strictly OFF by default unless netSim=1 is present in URL or set explicitly
// ----------------------------------------------------------------------------
export function parseNetSimFromUrl(
  searchStr = typeof globalThis.location === 'object' && globalThis.location?.search
    ? globalThis.location.search
    : ''
) {
  const raw = String(searchStr ?? '').split('#')[0];
  if (!raw) return null;
  const qIndex = raw.indexOf('?');
  const queryPart = qIndex >= 0 ? raw.slice(qIndex + 1) : raw;
  if (!queryPart) return null;
  try {
    const params = new URLSearchParams(queryPart);
    const enabled = params.get('netSim') || params.get('netsim') || '';
    if (enabled !== '1' && enabled.toLowerCase() !== 'true') return null;
    const rttMs = clamp(Number(params.get('rtt') ?? 100) || 0, 0, 2000);
    const jitterMs = clamp(Number(params.get('jitter') ?? 20) || 0, 0, 1000);
    const lossRate = clamp(Number(params.get('loss') ?? 0) || 0, 0, 0.5);
    const seed = (Number(params.get('netSeed') ?? 20270101) >>> 0) || 20270101;
    return { enabled: true, rttMs, jitterMs, lossRate, seed };
  } catch {
    return null;
  }
}

const NET_SIM_CONTROL_TYPES = new Set([
  'welcome',
  'roster_state',
  'set_ready',
  'toggle_ready',
  'set_callsign',
  'start_run',
  'run_started',
  'party_wipe',
  'returned_to_lobby',
  'return_to_lobby',
  'player_left',
  'host_handover',
  'error'
]);

export function wrapWebSocketWithNetSim(BaseWS, getSimCfg, onDrop = null) {
  if (typeof BaseWS !== 'function') return BaseWS;
  let rng = (Number(getSimCfg()?.seed) >>> 0) || 20270101;
  const nextRand = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };
  const computeLegDelay = (cfg) => {
    if (!cfg || !cfg.enabled) return 0;
    const halfRtt = (Number(cfg.rttMs) || 0) * 0.5;
    const halfJit = (Number(cfg.jitterMs) || 0) * 0.5;
    if (halfRtt <= 0 && halfJit <= 0) return 0;
    return Math.max(0, halfRtt + (nextRand() * 2 - 1) * halfJit);
  };

  function SimulatedWebSocket(url, protocols) {
    const ws = protocols !== undefined ? new BaseWS(url, protocols) : new BaseWS(url);
    let inPlaying = false;
    let lastTxDeliverAt = 0;
    let lastRxDeliverAt = 0;

    const origSend = ws.send.bind(ws);
    ws.send = function (data) {
      const cfg = getSimCfg();
      if (!cfg || !cfg.enabled) {
        return origSend(data);
      }
      let msgType = '';
      if (typeof data === 'string') {
        try {
          msgType = JSON.parse(data)?.type || '';
        } catch {
          msgType = '';
        }
      }
      const isControl = NET_SIM_CONTROL_TYPES.has(msgType);
      if (inPlaying && !isControl && cfg.lossRate > 0 && nextRand() < cfg.lossRate) {
        onDrop?.('tx', msgType);
        return;
      }
      const d = isControl ? 0 : computeLegDelay(cfg);
      if (d <= 0) {
        if (ws.readyState === 1) origSend(data);
      } else {
        const now = nowMs();
        const deliverAt = Math.max(lastTxDeliverAt, now + d);
        lastTxDeliverAt = deliverAt;
        const timer = setTimeout(() => {
          if (ws.readyState === 1) {
            try {
              origSend(data);
            } catch {
              // Ignore closed socket errors
            }
          }
        }, Math.max(0, deliverAt - now));
        if (timer && typeof timer.unref === 'function') timer.unref();
      }
    };

    const msgListeners = new Set();
    let onmessageHandler = null;
    const hasAddRemove = typeof ws.addEventListener === 'function';
    const hasNodeOn = !hasAddRemove && typeof ws.on === 'function';

    const dispatchMsg = (rawEvOrData) => {
      if (onmessageHandler) onmessageHandler.call(ws, rawEvOrData);
      for (const fn of msgListeners) fn.call(ws, rawEvOrData);
    };

    const handleIncoming = (rawEvOrData) => {
      let str = rawEvOrData;
      if (rawEvOrData && typeof rawEvOrData === 'object' && 'data' in rawEvOrData) {
        str = rawEvOrData.data;
      }
      if (typeof str !== 'string' && str && typeof str.toString === 'function') {
        str = str.toString();
      }
      let msgType = '';
      if (typeof str === 'string') {
        try {
          msgType = JSON.parse(str)?.type || '';
        } catch {
          msgType = '';
        }
      }
      if (msgType === 'run_started') inPlaying = true;
      else if (msgType === 'returned_to_lobby' || msgType === 'party_wipe') inPlaying = false;

      const cfg = getSimCfg();
      if (!cfg || !cfg.enabled) {
        dispatchMsg(rawEvOrData);
        return;
      }
      const isControl = NET_SIM_CONTROL_TYPES.has(msgType);
      if (inPlaying && !isControl && cfg.lossRate > 0 && nextRand() < cfg.lossRate) {
        onDrop?.('rx', msgType);
        return;
      }
      const d = isControl ? 0 : computeLegDelay(cfg);
      if (d <= 0) {
        dispatchMsg(rawEvOrData);
      } else {
        const now = nowMs();
        const deliverAt = Math.max(lastRxDeliverAt, now + d);
        lastRxDeliverAt = deliverAt;
        const payloadCopy =
          rawEvOrData && typeof rawEvOrData === 'object' && 'data' in rawEvOrData
            ? { data: rawEvOrData.data, type: 'message', target: ws, currentTarget: ws }
            : rawEvOrData;
        const timer = setTimeout(() => {
          dispatchMsg(payloadCopy);
        }, Math.max(0, deliverAt - now));
        if (timer && typeof timer.unref === 'function') timer.unref();
      }
    };

    if (hasAddRemove) {
      const origAdd = ws.addEventListener.bind(ws);
      const origRem = ws.removeEventListener.bind(ws);
      origAdd('message', handleIncoming);
      ws.addEventListener = function (type, fn, opts) {
        if (type === 'message' && typeof fn === 'function') {
          msgListeners.add(fn);
          return;
        }
        return origAdd(type, fn, opts);
      };
      ws.removeEventListener = function (type, fn, opts) {
        if (type === 'message' && typeof fn === 'function') {
          msgListeners.delete(fn);
          return;
        }
        return origRem(type, fn, opts);
      };
    } else if (hasNodeOn) {
      const origOn = ws.on.bind(ws);
      origOn('message', handleIncoming);
      ws.on = function (type, fn) {
        if (type === 'message' && typeof fn === 'function') {
          msgListeners.add(fn);
          return ws;
        }
        return origOn(type, fn);
      };
    }

    try {
      Object.defineProperty(ws, 'onmessage', {
        configurable: true,
        get() {
          return onmessageHandler;
        },
        set(fn) {
          onmessageHandler = typeof fn === 'function' ? fn : null;
        }
      });
    } catch {
      // Ignore non-configurable WebSocket implementations
    }

    return ws;
  }

  return SimulatedWebSocket;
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
// 2. GUEST CLIENT-SIDE PREDICTION RING BUFFER & SMOOTH HOST RECONCILIATION
// ----------------------------------------------------------------------------
const PRED_HISTORY_CAP = 64;

export function resetPlayerPredictionState(pl) {
  if (!pl || typeof pl !== 'object') return;
  pl._predRing = [];
  pl._lastReconciledAck = 0;
  pl._corrX = 0;
  pl._corrY = 0;
  pl._ackSeq = 0;
  pl._ackX = pl.x;
  pl._ackY = pl.y;
}

export function recordLocalPredictionSample(pl, seq, simTimeSec = 0) {
  if (!pl || typeof pl !== 'object' || !(seq > 0)) return;
  if (!Array.isArray(pl._predRing)) pl._predRing = [];
  pl._predRing.push({
    seq,
    t: Math.round((Number(simTimeSec) || 0) * 1000),
    x: Number(pl.x) || 0,
    y: Number(pl.y) || 0,
    downed: Boolean(pl.downed)
  });
  if (pl._predRing.length > PRED_HISTORY_CAP) {
    pl._predRing.shift();
  }
}

export function reconcileLocalPlayerPosition(pl, hostPlayerSnap, opts = {}) {
  if (!pl || !hostPlayerSnap || typeof hostPlayerSnap !== 'object') return 0;
  const ack = typeof hostPlayerSnap.ack === 'number' ? Math.trunc(hostPlayerSnap.ack) : 0;
  const authX = Number(hostPlayerSnap.ax ?? hostPlayerSnap.x);
  const authY = Number(hostPlayerSnap.ay ?? hostPlayerSnap.y);
  if (!Number.isFinite(authX) || !Number.isFinite(authY)) return 0;

  let errX = 0;
  let errY = 0;
  let matchedHist = false;

  if (ack > 0 && Array.isArray(pl._predRing) && pl._predRing.length > 0) {
    if (ack <= (pl._lastReconciledAck || 0)) {
      return 0;
    }
    let foundIdx = -1;
    for (let i = pl._predRing.length - 1; i >= 0; i--) {
      if (pl._predRing[i].seq === ack) {
        foundIdx = i;
        break;
      }
    }
    if (foundIdx >= 0) {
      const sample = pl._predRing[foundIdx];
      pl._lastReconciledAck = ack;
      if (foundIdx > 0) {
        pl._predRing.splice(0, foundIdx);
      }
      errX = authX - (sample.x + (pl._corrX || 0));
      errY = authY - (sample.y + (pl._corrY || 0));
      matchedHist = true;
    }
  }

  if (!matchedHist) {
    if (Array.isArray(pl._predRing) && pl._predRing.length > 0 && ack === 0) {
      // Host hasn't received our first player_state yet; only snap if huge arena mismatch
      const rawDist = Math.hypot(authX - pl.x, authY - pl.y);
      if (rawDist <= 140) return 0;
    }
    const halfRttSec = clamp((Number(opts.pingMs) || 80) * 0.0005, 0, 0.15);
    const velX = (Number(pl.moveVelX) || 0) + (Number(pl.vx) || 0);
    const velY = (Number(pl.moveVelY) || 0) + (Number(pl.vy) || 0);
    const projectedAuthX = authX + velX * halfRttSec;
    const projectedAuthY = authY + velY * halfRttSec;
    errX = projectedAuthX - (pl.x + (pl._corrX || 0));
    errY = projectedAuthY - (pl.y + (pl._corrY || 0));
  }

  const errDist = Math.hypot(errX, errY);

  if (opts.stats && typeof opts.stats === 'object') {
    opts.stats.reconcileCount = (opts.stats.reconcileCount || 0) + 1;
    if (errDist > 8) {
      opts.stats.reconcileOver8Px = (opts.stats.reconcileOver8Px || 0) + 1;
    }
    if (errDist > (opts.stats.maxReconcilePx || 0)) {
      opts.stats.maxReconcilePx = round2(errDist);
    }
  }

  // Sub-pixel quantization deadzone: zero micro-jitter or rubber-banding
  if (errDist <= 0.45) {
    return errDist;
  }

  // Large authoritative teleport (e.g. wave-clear pillar reposition) snaps cleanly
  if (errDist > 110) {
    const totalDx = (pl._corrX || 0) + errX;
    const totalDy = (pl._corrY || 0) + errY;
    pl.x += totalDx;
    pl.y += totalDy;
    if (typeof opts.resolveBounds === 'function' && opts.arena) {
      opts.resolveBounds(pl, opts.arena);
    }
    pl._corrX = 0;
    pl._corrY = 0;
    if (Array.isArray(pl._predRing)) {
      for (let i = 0; i < pl._predRing.length; i++) {
        pl._predRing[i].x += totalDx;
        pl._predRing[i].y += totalDy;
      }
    }
    return errDist;
  }

  // Smooth progressive reconciliation glide (never snaps or rubber-bands)
  pl._corrX = (pl._corrX || 0) + errX;
  pl._corrY = (pl._corrY || 0) + errY;
  return errDist;
}

export function stepLocalPlayerReconciliation(pl, dt, arena = null, resolveBounds = null) {
  if (!pl || !(dt > 0)) return;
  const cx = pl._corrX || 0;
  const cy = pl._corrY || 0;
  const dist = Math.hypot(cx, cy);
  if (dist < 0.02) {
    pl._corrX = 0;
    pl._corrY = 0;
    return;
  }
  const alpha = 1 - Math.exp(-16 * dt);
  const stepX = cx * alpha;
  const stepY = cy * alpha;
  const beforeX = pl.x;
  const beforeY = pl.y;
  pl.x += stepX;
  pl.y += stepY;
  if (typeof resolveBounds === 'function' && arena) {
    resolveBounds(pl, arena);
  }
  const appliedX = pl.x - beforeX;
  const appliedY = pl.y - beforeY;
  pl._corrX = cx - stepX;
  pl._corrY = cy - stepY;
  if (Array.isArray(pl._predRing)) {
    for (let i = 0; i < pl._predRing.length; i++) {
      pl._predRing[i].x += appliedX;
      pl._predRing[i].y += appliedY;
    }
  }
}

// ----------------------------------------------------------------------------
// 3. COMPACT QUANTIZED PLAYER STATE & BUFFERED REMOTE PEER INTERPOLATION
// ----------------------------------------------------------------------------
export function serializeLocalPlayerState(pl, opts = null) {
  if (!pl || typeof pl !== 'object') {
    return null;
  }
  const compact = Boolean(opts && opts.compact);
  if (!compact) {
    // Full backward-compatible schema for direct unit/tool callers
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
      aimAngle: round2(pl.aimAngle),
      lastMoveAngle: round2(pl.lastMoveAngle),
      hp: Math.max(0, Math.round(pl.hp ?? 100)),
      maxHp: Math.max(1, Math.round(pl.maxHp ?? 100)),
      downed: Boolean(pl.downed),
      reviveProgress: round3(pl.reviveProgress || 0),
      reviveRescuers: Math.max(0, Math.round(pl.reviveRescuers || 0)),
      dashTimer: round3(pl.dashTimer || 0),
      dashDuration: round3(pl.dashDuration || 0.18),
      dashDirX: round3(pl.dashDirX ?? 1),
      dashDirY: round3(pl.dashDirY ?? 0),
      dashStamina: round2(pl.dashStamina ?? 3),
      iframes: round2(pl.iframes || 0),
      hurtFlash: round2(pl.hurtFlash || 0),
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
      attackAngle: round2(pl.attackAngle || 0),
      slashFlip: (pl.slashFlip ?? 1) < 0 ? -1 : 1,
      stateTimer: round3(pl.stateTimer || 0),
      shieldActive: Boolean(pl.shieldActive),
      shieldEndurance: round1(pl.shieldEndurance ?? 100),
      maxShieldEndurance: Math.round(pl.maxShieldEndurance ?? 100),
      shieldPowerWindow: round3(pl.shieldPowerWindow || 0),
      shieldLockoutTimer: round2(pl.shieldLockoutTimer || 0),
      shieldHitFlash: round2(pl.shieldHitFlash || 0)
    };
  }

  // Stateless default-omitting quantized wire representation (~115B vs ~745B, 100% loss-safe)
  const aim = round2(pl.aimAngle);
  const lastMove = round2(pl.lastMoveAngle);
  const out = {
    slot: pl.slot ?? 0,
    x: round1(pl.x),
    y: round1(pl.y),
    facing: (pl.facing ?? 1) < 0 ? -1 : 1,
    aimAngle: aim
  };
  if (typeof opts.simTimeMs === 'number') out.t = Math.round(opts.simTimeMs);
  if (opts.sAck > 0) out.sAck = opts.sAck;

  if (Math.abs(lastMove - aim) > 0.02) out.lastMoveAngle = lastMove;
  const vx = Math.round(pl.vx || 0);
  const vy = Math.round(pl.vy || 0);
  const mvx = Math.round(pl.moveVelX || 0);
  const mvy = Math.round(pl.moveVelY || 0);
  if (vx !== 0) out.vx = vx;
  if (vy !== 0) out.vy = vy;
  if (mvx !== 0) out.moveVelX = mvx;
  if (mvy !== 0) out.moveVelY = mvy;

  const dtDash = round3(pl.dashTimer || 0);
  if (dtDash > 0) {
    out.dashTimer = dtDash;
    if (Math.abs((pl.dashDuration || 0.18) - 0.18) > 0.005) {
      out.dashDuration = round3(pl.dashDuration);
    }
    out.dashDirX = round3(pl.dashDirX ?? 1);
    out.dashDirY = round3(pl.dashDirY ?? 0);
  }
  if (Math.abs((pl.dashStamina ?? 3) - 3) > 0.05) {
    out.dashStamina = round2(pl.dashStamina);
  }

  const atkState = pl.attackState || 'none';
  if (atkState !== 'none') {
    out.attackState = atkState;
    if (pl.attackKind && pl.attackKind !== 'none') out.attackKind = pl.attackKind;
    if ((pl.comboStage || 1) !== 1) out.comboStage = clamp(Math.round(pl.comboStage || 1), 1, 3);
    if ((pl.iaijutsuCharge || 0) > 0) out.iaijutsuCharge = round3(pl.iaijutsuCharge);
    if (pl.iaijutsuReady) out.iaijutsuReady = true;
    if (pl.iaijutsuMaxed) out.iaijutsuMaxed = true;
    if (atkState === 'iaijutsu_dash') {
      out.iaijutsuDashDist = Math.round(pl.iaijutsuDashDist || 165);
      out.iaijutsuDashDur = round3(pl.iaijutsuDashDur || 0.1);
    }
    out.attackAngle = round2(pl.attackAngle || 0);
    if ((pl.slashFlip ?? 1) < 0) out.slashFlip = -1;
    if ((pl.stateTimer || 0) > 0) out.stateTimer = round3(pl.stateTimer);
  }

  if (pl.shieldActive) {
    out.shieldActive = true;
    if ((pl.shieldPowerWindow || 0) > 0) {
      out.shieldPowerWindow = round3(pl.shieldPowerWindow);
    }
  }
  if (Math.abs((pl.shieldEndurance ?? 100) - 100) >= 0.5) {
    out.shieldEndurance = round1(pl.shieldEndurance);
  }
  if ((pl.maxShieldEndurance ?? 100) !== 100) {
    out.maxShieldEndurance = Math.round(pl.maxShieldEndurance);
  }
  if ((pl.shieldLockoutTimer || 0) > 0.01) {
    out.shieldLockoutTimer = round2(pl.shieldLockoutTimer);
  }
  if ((pl.shieldHitFlash || 0) > 0.01) out.shieldHitFlash = round2(pl.shieldHitFlash);
  if ((pl.hurtFlash || 0) > 0.01) out.hurtFlash = round2(pl.hurtFlash);
  if ((pl.iframes || 0) > 0.01) out.iframes = round2(pl.iframes);
  if (pl.empowered) out.empowered = true;
  if (pl.inMenu) out.inMenu = true;

  if (opts.includeVitals) {
    out.hp = Math.max(0, Math.round(pl.hp ?? 100));
    out.maxHp = Math.max(1, Math.round(pl.maxHp ?? 100));
    if (pl.downed) out.downed = true;
    if ((pl.reviveProgress || 0) > 0) out.reviveProgress = round3(pl.reviveProgress);
    if ((pl.reviveRescuers || 0) > 0) out.reviveRescuers = Math.round(pl.reviveRescuers);
  }
  return out;
}

function normalizePeerSample(incomingState, rxNow) {
  const aim = typeof incomingState.aimAngle === 'number' ? incomingState.aimAngle : 0;
  const shieldActive = Boolean(incomingState.shieldActive);
  const attackState =
    typeof incomingState.attackState === 'string' ? incomingState.attackState : 'none';
  return {
    t: typeof incomingState.t === 'number' ? incomingState.t : rxNow,
    rxAt: rxNow,
    x: Number(incomingState.x),
    y: Number(incomingState.y),
    vx: Number(incomingState.vx) || 0,
    vy: Number(incomingState.vy) || 0,
    moveVelX: Number(incomingState.moveVelX) || 0,
    moveVelY: Number(incomingState.moveVelY) || 0,
    facing: incomingState.facing !== undefined && incomingState.facing < 0 ? -1 : 1,
    aimAngle: aim,
    lastMoveAngle:
      typeof incomingState.lastMoveAngle === 'number' ? incomingState.lastMoveAngle : aim,
    dashTimer: Number(incomingState.dashTimer) || 0,
    dashDuration: Number(incomingState.dashDuration) || 0.18,
    dashDirX: Number(incomingState.dashDirX ?? 1),
    dashDirY: Number(incomingState.dashDirY ?? 0),
    dashStamina: Number(incomingState.dashStamina ?? 3),
    attackState,
    attackKind:
      typeof incomingState.attackKind === 'string'
        ? incomingState.attackKind
        : attackState === 'none'
          ? 'none'
          : 'combo',
    comboStage: clamp(Math.round(Number(incomingState.comboStage) || 1), 1, 3),
    iaijutsuCharge: Number(incomingState.iaijutsuCharge) || 0,
    iaijutsuReady: Boolean(incomingState.iaijutsuReady),
    iaijutsuMaxed: Boolean(incomingState.iaijutsuMaxed),
    iaijutsuDashDist: Number(incomingState.iaijutsuDashDist) || 165,
    iaijutsuDashDur: Number(incomingState.iaijutsuDashDur) || 0.1,
    attackAngle: Number(incomingState.attackAngle) || 0,
    slashFlip: incomingState.slashFlip !== undefined && incomingState.slashFlip < 0 ? -1 : 1,
    stateTimer: Number(incomingState.stateTimer) || 0,
    shieldActive,
    shieldEndurance:
      typeof incomingState.shieldEndurance === 'number' ? incomingState.shieldEndurance : 100,
    maxShieldEndurance:
      typeof incomingState.maxShieldEndurance === 'number'
        ? incomingState.maxShieldEndurance
        : 100,
    shieldPowerWindow: shieldActive ? Number(incomingState.shieldPowerWindow) || 0 : 0,
    shieldLockoutTimer: Number(incomingState.shieldLockoutTimer) || 0,
    shieldHitFlash: Number(incomingState.shieldHitFlash) || 0,
    hurtFlash: Number(incomingState.hurtFlash) || 0,
    inMenu: Boolean(incomingState.inMenu)
  };
}

function computePeerSampleVelocity(s) {
  if (!s) return { vx: 0, vy: 0 };
  if (s.dashTimer > 0) {
    const dashDur = Math.max(0.05, s.dashDuration || 0.18);
    const dashProg = clamp(1 - s.dashTimer / dashDur, 0, 1);
    const dashSpeed = lerp(1065, 545, dashProg);
    return { vx: (s.dashDirX || 0) * dashSpeed, vy: (s.dashDirY || 0) * dashSpeed };
  }
  if (s.attackState === 'iaijutsu_dash') {
    const ang = s.attackAngle || 0;
    const spd = (s.iaijutsuDashDist || 220) / Math.max(0.05, s.iaijutsuDashDur || 0.1);
    return { vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd };
  }
  if (s.attackState === 'dash_strike') {
    const ang = s.attackAngle || 0;
    const prog = clamp(1 - (s.stateTimer || 0) / 0.092, 0, 1);
    const spd = lerp(1020, 460, prog);
    return { vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd };
  }
  return { vx: (s.moveVelX || 0) + (s.vx || 0), vy: (s.moveVelY || 0) + (s.vy || 0) };
}

export function applyRemotePeerState(
  targetPl,
  incomingState,
  isAuthoritativeVitals = false,
  opts = null
) {
  if (!targetPl || !incomingState || typeof incomingState !== 'object') {
    return targetPl;
  }

  const seq = typeof opts?.seq === 'number' ? opts.seq : 0;
  if (seq > 0 && typeof targetPl._lastPeerSeq === 'number' && seq < targetPl._lastPeerSeq) {
    return targetPl;
  }
  if (seq > 0) targetPl._lastPeerSeq = seq;

  if (typeof incomingState.sAck === 'number' && incomingState.sAck > 0) {
    targetPl._guestSnapAck = Math.max(targetPl._guestSnapAck || 0, incomingState.sAck);
  }

  const rxNow = nowMs();
  const sample = normalizePeerSample(incomingState, rxNow);
  const inX = sample.x;
  const inY = sample.y;

  // Immediate unbuffered authoritative validation on Host for fast Guest ack reconciliation
  if (opts?.isHost && Number.isFinite(inX) && Number.isFinite(inY)) {
    if (targetPl.downed || (targetPl.hp ?? 100) <= 0) {
      targetPl._ackX = targetPl.x;
      targetPl._ackY = targetPl.y;
    } else {
      const probe = { x: inX, y: inY, radius: targetPl.radius || 14 };
      if (typeof opts.resolveBounds === 'function' && opts.arena) {
        opts.resolveBounds(probe, opts.arena);
      }
      targetPl._ackX = probe.x;
      targetPl._ackY = probe.y;
    }
    if (seq > 0) targetPl._ackSeq = seq;
  }

  if (Number.isFinite(inX) && Number.isFinite(inY)) {
    targetPl._netTargetX = inX;
    targetPl._netTargetY = inY;
    const vel = computePeerSampleVelocity(sample);
    targetPl._netVelX = vel.vx;
    targetPl._netVelY = vel.vy;
    targetPl._netLastUpdate = rxNow;

    const bufferMs = opts?.isHost ? HOST_PEER_BUFFER_MS : INTERP_BUFFER_MS;
    targetPl._peerBufferDelayMs = bufferMs;
    if (!Array.isArray(targetPl._peerSnapBuf)) targetPl._peerSnapBuf = [];
    const buf = targetPl._peerSnapBuf;
    if (buf.length > 0 && sample.t <= buf[buf.length - 1].t) {
      sample.t = buf[buf.length - 1].t + 1;
    }
    buf.push(sample);
    if (buf.length > 18) buf.shift();

    const measuredOffset = sample.t - rxNow;
    if (!Number.isFinite(targetPl._peerClockOffsetMs)) {
      targetPl._peerClockOffsetMs = measuredOffset;
      targetPl._peerRenderTimeMs = sample.t - bufferMs;
    } else {
      const diff = measuredOffset - targetPl._peerClockOffsetMs;
      if (Math.abs(diff) > 300) {
        targetPl._peerClockOffsetMs = measuredOffset;
        targetPl._peerRenderTimeMs = sample.t - bufferMs;
      } else {
        targetPl._peerClockOffsetMs += diff * 0.1;
      }
    }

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
      targetPl._visOffX = 0;
      targetPl._visOffY = 0;
      targetPl._netInitialized = true;
    }
  }

  // On Host, keep shield/combat flags up-to-date immediately for authoritative hit checks;
  // on Guest, buffered visual pose is driven smoothly in interpolateRemotePeer.
  if (opts?.isHost || !Array.isArray(targetPl._peerSnapBuf) || targetPl._peerSnapBuf.length <= 1) {
    applyPeerPoseFields(targetPl, sample, Boolean(opts?.isHost));
  } else {
    if (sample.shieldHitFlash > 0) {
      targetPl.shieldHitFlash = Math.max(targetPl.shieldHitFlash || 0, sample.shieldHitFlash);
    }
    if (sample.hurtFlash > 0) {
      targetPl.hurtFlash = Math.max(targetPl.hurtFlash || 0, sample.hurtFlash);
    }
    targetPl.inMenu = sample.inMenu;
  }

  if (typeof incomingState.animTime === 'number' && !Number.isFinite(targetPl.animTime)) {
    targetPl.animTime = incomingState.animTime;
  }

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

function applyPeerPoseFields(targetPl, s, preserveHostParryWindow = false) {
  targetPl.facing = s.facing;
  targetPl.aimAngle = s.aimAngle;
  targetPl.lastMoveAngle = s.lastMoveAngle;
  targetPl.moveVelX = s.moveVelX;
  targetPl.moveVelY = s.moveVelY;
  targetPl.vx = s.vx;
  targetPl.vy = s.vy;
  targetPl.dashTimer = s.dashTimer;
  targetPl.dashDuration = s.dashDuration;
  targetPl.dashDirX = s.dashDirX;
  targetPl.dashDirY = s.dashDirY;
  targetPl.dashStamina = s.dashStamina;
  targetPl.attackState = s.attackState;
  targetPl.attackKind = s.attackKind;
  targetPl.comboStage = s.comboStage;
  targetPl.iaijutsuCharge = s.iaijutsuCharge;
  targetPl.iaijutsuReady = s.iaijutsuReady;
  targetPl.iaijutsuMaxed = s.iaijutsuMaxed;
  targetPl.iaijutsuDashDist = s.iaijutsuDashDist;
  targetPl.iaijutsuDashDur = s.iaijutsuDashDur;
  targetPl.attackAngle = s.attackAngle;
  targetPl.slashFlip = s.slashFlip;
  targetPl.stateTimer = s.stateTimer;
  targetPl.shieldActive = s.shieldActive;
  targetPl.shieldEndurance = s.shieldEndurance;
  targetPl.maxShieldEndurance = s.maxShieldEndurance;
  if (!preserveHostParryWindow) {
    targetPl.shieldPowerWindow = s.shieldActive ? s.shieldPowerWindow : 0;
  } else if (!s.shieldActive) {
    targetPl.shieldPowerWindow = 0;
  }
  targetPl.shieldLockoutTimer = s.shieldLockoutTimer;
  if (s.shieldHitFlash > 0) {
    targetPl.shieldHitFlash = Math.max(targetPl.shieldHitFlash || 0, s.shieldHitFlash);
  }
  if (s.hurtFlash > 0) {
    targetPl.hurtFlash = Math.max(targetPl.hurtFlash || 0, s.hurtFlash);
  }
  targetPl.inMenu = s.inMenu;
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

  const buf = pl._peerSnapBuf;
  if (Array.isArray(buf) && buf.length > 0 && Number.isFinite(pl._peerClockOffsetMs)) {
    const now = nowMs();
    const delayMs = pl._peerBufferDelayMs ?? INTERP_BUFFER_MS;
    const targetRenderMs = now + pl._peerClockOffsetMs - delayMs;
    if (!Number.isFinite(pl._peerRenderTimeMs)) {
      pl._peerRenderTimeMs = targetRenderMs;
    } else {
      const drift = targetRenderMs - pl._peerRenderTimeMs;
      if (Math.abs(drift) > 260) {
        pl._peerRenderTimeMs = targetRenderMs;
      } else {
        const rate = clamp(1 + drift * 0.0025, 0.94, 1.06);
        pl._peerRenderTimeMs += dt * 1000 * rate;
      }
    }

    const rTime = pl._peerRenderTimeMs;
    while (buf.length > 2 && buf[1].t <= rTime) {
      buf.shift();
    }

    let targetX = pl.x;
    let targetY = pl.y;
    let nowExtrapolating = false;

    const latest = buf[buf.length - 1];
    if (rTime <= buf[0].t) {
      const s0 = buf[0];
      targetX = s0.x;
      targetY = s0.y;
      if (!pl._isHostPeerRef) applyPeerPoseFields(pl, s0, false);
    } else if (rTime <= latest.t && buf.length >= 2) {
      let s0 = buf[0];
      let s1 = buf[1];
      for (let i = 0; i < buf.length - 1; i++) {
        if (buf[i].t <= rTime && rTime <= buf[i + 1].t) {
          s0 = buf[i];
          s1 = buf[i + 1];
          break;
        }
      }
      const span = Math.max(1, s1.t - s0.t);
      const u = clamp((rTime - s0.t) / span, 0, 1);
      if (Math.hypot(s1.x - s0.x, s1.y - s0.y) > SNAP_DISTANCE_PLAYER) {
        targetX = u < 0.5 ? s0.x : s1.x;
        targetY = u < 0.5 ? s0.y : s1.y;
      } else {
        targetX = lerp(s0.x, s1.x, u);
        targetY = lerp(s0.y, s1.y, u);
      }
      if (!pl._isHostPeerRef) {
        applyPeerPoseFields(pl, u < 0.5 ? s0 : s1, false);
        pl.aimAngle = lerpAngle(s0.aimAngle, s1.aimAngle, u);
      }
    } else {
      // Brief packet-gap extrapolation beyond ~100ms buffer
      nowExtrapolating = true;
      const gapSec =
        !pl.downed && (pl.hp ?? 1) > 0
          ? clamp(rTime - latest.t, 0, MAX_EXTRAPOLATE_MS) * 0.001
          : 0;
      const vel = computePeerSampleVelocity(latest);
      targetX = latest.x + vel.vx * gapSec;
      targetY = latest.y + vel.vy * gapSec;
      if (!pl._isHostPeerRef) applyPeerPoseFields(pl, latest, false);
    }

    // C0 continuity when transitioning from packet-gap extrapolation back into buffered samples
    if (pl._wasExtrapolating && !nowExtrapolating) {
      const vel = computePeerSampleVelocity(latest);
      const contX = pl.x + vel.vx * dt;
      const contY = pl.y + vel.vy * dt;
      const jump = Math.hypot(contX - targetX, contY - targetY);
      if (jump > 0.25 && jump < SNAP_DISTANCE_PLAYER) {
        pl._visOffX = contX - targetX;
        pl._visOffY = contY - targetY;
      }
    }
    pl._wasExtrapolating = nowExtrapolating;

    if (pl._visOffX || pl._visOffY) {
      const decay = Math.exp(-20 * dt);
      pl._visOffX = (pl._visOffX || 0) * decay;
      pl._visOffY = (pl._visOffY || 0) * decay;
      if (Math.hypot(pl._visOffX, pl._visOffY) < 0.05) {
        pl._visOffX = 0;
        pl._visOffY = 0;
      }
    }

    pl.x = targetX + (pl._visOffX || 0);
    pl.y = targetY + (pl._visOffY || 0);
    return pl;
  }

  // Fallback direct dead-reckoning when no timestamped peer buffer is active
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

// ----------------------------------------------------------------------------
// 4. QUANTIZED WORLD SNAPSHOT SERIALIZATION & ACK-BASED DELTA COMPRESSION
// ----------------------------------------------------------------------------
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
    const rx = round1(p.x);
    const ry = round1(p.y);
    const plRec = {
      slot: p.slot ?? 0,
      id: p.id || `p${(p.slot ?? 0) + 1}`,
      x: rx,
      y: ry,
      hp: Math.max(0, Math.round(p.hp ?? 0)),
      maxHp: Math.max(1, Math.round(p.maxHp ?? 100)),
      downed: Boolean(p.downed)
    };
    if (p.callsign || p.name) plRec.callsign = p.callsign || p.name;
    if ((p.reviveProgress || 0) > 0) plRec.reviveProgress = round3(p.reviveProgress);
    if ((p.reviveRescuers || 0) > 0) plRec.reviveRescuers = Math.round(p.reviveRescuers);
    if (p.empowered) plRec.empowered = true;
    if ((p.iframes || 0) > 0.01) plRec.iframes = round2(p.iframes);
    if (p.shieldActive) plRec.shieldActive = true;
    if (p.inMenu) plRec.inMenu = true;
    if (Math.abs((p.shieldEndurance ?? 100) - 100) >= 0.5) {
      plRec.shieldEndurance = round1(p.shieldEndurance);
    }
    if ((p.shieldLockoutTimer || 0) > 0.01) {
      plRec.shieldLockoutTimer = round2(p.shieldLockoutTimer);
    }
    if (p._ackSeq > 0) {
      plRec.ack = p._ackSeq;
      const ax = round1(p._ackX ?? p.x);
      const ay = round1(p._ackY ?? p.y);
      if (Math.abs(ax - rx) >= 0.2 || Math.abs(ay - ry) >= 0.2) {
        plRec.ax = ax;
        plRec.ay = ay;
      }
    }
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
      timer: round2(r.timer || 0),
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
    const aiSt = String(e.aiState || 'chase');
    const isActionState =
      aiSt.includes('windup') ||
      aiSt.includes('strike') ||
      aiSt.endsWith('_act') ||
      aiSt.includes('blink') ||
      aiSt.includes('leap') ||
      aiSt === 'double_tap' ||
      Boolean(e.meleeAttackType);
    const rec = {
      id: e.id,
      type: e.type,
      x: rx,
      y: ry,
      facing: (e.facing || 1) < 0 ? -1 : 1,
      hp: Math.round(e.hp),
      maxHp: Math.round(e.maxHp),
      aiState: aiSt,
      aiTimer: round2(e.aiTimer || 0)
    };
    if (isActionState || e.telegraphLocked) {
      rec.windupDuration = round2(e.windupDuration || 0.6);
      rec.lockDuration = round2(e.lockDuration || 0.35);
    }
    if (e.isBoss) rec.isBoss = true;
    if (e.isWarden) rec.isWarden = true;
    if (e.isMajorBoss) rec.isMajorBoss = true;
    if (e.isElite) rec.isElite = true;
    const vx = Math.round(e._netVx ?? e.vx ?? 0);
    const vy = Math.round(e._netVy ?? e.vy ?? 0);
    const rz = round1(e.z || 0);
    if (vx !== 0) rec.vx = vx;
    if (vy !== 0) rec.vy = vy;
    if (rz !== 0) rec.z = rz;
    if (e.telegraphLocked) rec.telegraphLocked = true;
    if (isActionState || e.telegraphLocked) {
      const lx = Math.round(e.lockX ?? e.x);
      const ly = Math.round(e.lockY ?? e.y);
      if (lx !== ix || e.telegraphLocked) rec.lockX = lx;
      if (ly !== iy || e.telegraphLocked) rec.lockY = ly;
      const sa = round2(e.strikeAngle || 0);
      if (sa !== 0) rec.strikeAngle = sa;
      const sfa = round2(e.safeAngle || 0);
      if (sfa !== 0) rec.safeAngle = sfa;
      const tx = Math.round(e.targetX ?? e.x);
      const ty = Math.round(e.targetY ?? e.y);
      if (tx !== ix) rec.targetX = tx;
      if (ty !== iy) rec.targetY = ty;
    }
    if (typeof e.guardAngle === 'number' && e.frontalShieldHalfArc > 0) {
      rec.guardAngle = round2(e.guardAngle);
    }
    if (aiSt.includes('charge') || e.isBullCharging) {
      const cox = Math.round(e.chargeOriginX ?? e.x);
      const coy = Math.round(e.chargeOriginY ?? e.y);
      if (cox !== ix) rec.chargeOriginX = cox;
      if (coy !== iy) rec.chargeOriginY = coy;
    }
    if (e.unblockableMove || aiSt.includes('collapse') || aiSt.includes('execute')) {
      rec.anchorX = Math.round(e.anchorX ?? e.x);
      rec.anchorY = Math.round(e.anchorY ?? e.y);
    }
    if (aiSt.includes('leap') || (e.z || 0) > 1) {
      rec.leapTargetX = Math.round(e.leapTargetX ?? e.x);
      rec.leapTargetY = Math.round(e.leapTargetY ?? e.y);
    }
    if (aiSt.includes('blink')) {
      rec.blinkOriginX = Math.round(e.blinkOriginX ?? e.x);
      rec.blinkOriginY = Math.round(e.blinkOriginY ?? e.y);
      rec.blinkDestX = Math.round(e.blinkDestX ?? e.x);
      rec.blinkDestY = Math.round(e.blinkDestY ?? e.y);
    }
    if (e.shadowGlyphTimer > 0) rec.shadowGlyphTimer = round2(e.shadowGlyphTimer);
    if (e.oneShotFlashTimer > 0) rec.oneShotFlashTimer = round2(e.oneShotFlashTimer);
    if (e.axeStuckTimer > 0) rec.axeStuckTimer = round2(e.axeStuckTimer);
    if (e.staggerTimer > 0) rec.staggerTimer = round2(e.staggerTimer);
    if (e.phaseRoarTimer > 0) rec.phaseRoarTimer = round2(e.phaseRoarTimer);
    if (e.invulnerable) rec.invulnerable = true;
    if (e.invulnTimer > 0) {
      rec.invulnTimer = round2(e.invulnTimer);
      if (e.invulnMaxTimer > 0) rec.invulnMaxTimer = round2(e.invulnMaxTimer);
    }
    if ((e.pendingPhase || 0) > 0) rec.pendingPhase = e.pendingPhase;
    if ((e.maxPhases || 1) > 1) rec.maxPhases = e.maxPhases;
    if (e.immuneFlashTimer > 0) rec.imf = round2(e.immuneFlashTimer);
    if (e.isBossMinion) rec.bm = true;
    if (e.isSummonedMinion) rec.sm = true;
    if (e.role) rec.rl = e.role;
    if (e.meleeAttackType) rec.mat = e.meleeAttackType;
    if ((e.meleeComboStep || 0) > 0) rec.mcb = e.meleeComboStep;
    if ((e.meleeComboTotal || 0) > 0) rec.mct = e.meleeComboTotal;
    if (e.sweepDir === -1) rec.swd = -1;
    if (e.shieldBlockFlash > 0.01) rec.sbf = round2(e.shieldBlockFlash);
    if (aiSt === 'summon_windup' && Array.isArray(e.summonTargets) && e.summonTargets.length > 0) {
      const smts = new Array(e.summonTargets.length);
      for (let m = 0; m < e.summonTargets.length; m++) {
        const pt = e.summonTargets[m];
        smts[m] = { x: Math.round(pt.x), y: Math.round(pt.y) };
      }
      rec.smt = smts;
    }
    if (e.punishTimer > 0) rec.punishTimer = round2(e.punishTimer);
    if (e.spawnTimer > 0) {
      rec.spawnTimer = round2(e.spawnTimer);
      rec.maxSpawnTimer = round2(e.maxSpawnTimer || 0.45);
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
    if (Array.isArray(e.mortarTargets) && e.mortarTargets.length > 0 && isActionState) {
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
          angle: round2(mn.angle || 0),
          r: mn.r || 12
        };
      }
      rec.orbitingMoons = oms;
    }
    outEnemies.push(rec);
  }

  const simNow = Number(s.time) || 0;
  const outProj = [];
  for (let i = 0; i < projectiles.length; i++) {
    const p = projectiles[i];
    if (!p || p.dead) continue;
    // Preserve continuous linear flight across Host _pendingHit hold so buffered Guest
    // contact frame matches 60fps kinematics to the sub-pixel without exiting the player's back.
    let px = p.x;
    let py = p.y;
    if (p._pendingHit && typeof p._pendingHit.t === 'number') {
      const ghostDt = clamp(simNow - p._pendingHit.t, 0, 0.042);
      px += (p.vx || 0) * ghostDt;
      py += (p.vy || 0) * ghostDt;
    }
    const pr = {
      netId: p.netId || (p.netId = `p${++projectileNetCounter}`),
      x: round1(px),
      y: round1(py),
      vx: Math.round(p.vx || 0),
      vy: Math.round(p.vy || 0),
      angle: round2(p.angle || 0),
      life: round2(p.life || 1)
    };
    if (p.clientProjId) pr.cid = p.clientProjId;
    if (p.kind && p.kind !== 'orb') pr.kind = p.kind;
    if (p.subKind) pr.subKind = p.subKind;
    else if (
      (!p.kind || p.kind === 'orb') &&
      p.owner &&
      (p.owner.isBoss || /^(boss_|midboss_)/.test(p.owner.type || ''))
    ) {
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
    if (
      p.baseSpeed &&
      (p.moveType === 'sine' || p.moveType === 'boomerang' || p.moveType === 'accelerating')
    ) {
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
  for (let i = 0; i < mortars.length; i++) {
    const m = mortars[i];
    if (!m || m.done) continue;
    const mr = {
      netId: m.netId || (m.netId = `m${++mortarNetCounter}`),
      startX: Math.round(m.startX ?? m.x),
      startY: Math.round(m.startY ?? m.y),
      x: Math.round(m.x),
      y: Math.round(m.y),
      targetX: Math.round(m.targetX),
      targetY: Math.round(m.targetY),
      z: Math.round(m.z || 0),
      elapsed: round2(m.elapsed || 0),
      duration: round2(m.duration || 0.85),
      blastRadius: m.blastRadius || 64
    };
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
    const copy = {};
    for (const [k, v] of Object.entries(ef)) {
      if (k === 'owner' || k === 'hitTargets' || k === 'bornTime') continue;
      if (v !== undefined) copy[k] = typeof v === 'number' ? round2(v) : v;
    }
    outArenaEffects.push(copy);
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
      angle: round2(mw.angle || 0),
      halfAngle: mw.halfAngle || 0.95,
      thickness: mw.thickness || 26,
      damage: mw.damage || 40
    });
  }

  return {
    t: Math.round(simNow * 1000),
    waveIndex: s.waveIndex ?? 0,
    wavesCleared: s.wavesCleared ?? 0,
    lastWaveClearTimeMs: Math.round(s.lastWaveClearTimeMs || 0),
    runElapsedMs: Math.round(s.runElapsedMs || 0),
    waveClock: round2(s.waveClock || 0),
    waveClearDelay: round2(s.waveClearDelay || 0),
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

function shallowValueEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!shallowValueEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (let i = 0; i < ka.length; i++) {
      const k = ka[i];
      if (!Object.prototype.hasOwnProperty.call(b, k) || !shallowValueEqual(a[k], b[k])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

const STATIC_ENEMY_KEYS = new Set([
  'id',
  'type',
  'rl',
  'sm',
  'maxHp',
  'isBoss',
  'isWarden',
  'isMajorBoss',
  'isElite',
  'bm',
  'maxPhases',
  'sentinelRole',
  'duoGroupId',
  '_heavyScissorRole'
]);

const STATIC_PROJ_KEYS = new Set([
  'netId',
  'cid',
  'kind',
  'subKind',
  'unblockable',
  'pierce',
  'tier',
  'radius',
  'scale',
  'cr',
  'pal',
  'ef',
  'sh',
  'pa',
  'ac',
  'ms',
  'sa',
  'sf',
  'sp',
  'bt',
  'ba',
  'bs',
  'hr',
  'sc',
  'st'
]);

export function encodeDeltaWorldSnapshot(full, base, baseSeq) {
  if (!base || !(baseSeq > 0) || full.waveIndex !== base.waveIndex) {
    return full;
  }

  const dtSec = Math.max(0, ((full.t || 0) - (base.t || 0)) * 0.001);

  // Always retain top-level Worker DO tracking fields + players[]
  const delta = {
    delta: 1,
    baseSeq,
    t: full.t,
    waveIndex: full.waveIndex,
    wavesCleared: full.wavesCleared,
    kills: full.kills,
    runElapsedMs: full.runElapsedMs,
    players: full.players
  };

  if (full.lastWaveClearTimeMs !== base.lastWaveClearTimeMs) {
    delta.lastWaveClearTimeMs = full.lastWaveClearTimeMs;
  }
  if (Math.abs((full.waveClock || 0) - ((base.waveClock || 0) + dtSec)) > 0.08) {
    delta.waveClock = full.waveClock;
  }
  if (full.waveClearDelay !== base.waveClearDelay) delta.waveClearDelay = full.waveClearDelay;
  if (full.waveClearedAwarded !== base.waveClearedAwarded) {
    delta.waveClearedAwarded = full.waveClearedAwarded;
  }
  if (full.currentWaveTitle !== base.currentWaveTitle) {
    delta.currentWaveTitle = full.currentWaveTitle;
  }
  if (full.currentWaveIsBoss !== base.currentWaveIsBoss) {
    delta.currentWaveIsBoss = full.currentWaveIsBoss;
  }
  if (full.currentWaveIsWarden !== base.currentWaveIsWarden) {
    delta.currentWaveIsWarden = full.currentWaveIsWarden;
  }
  if (!shallowValueEqual(full.pendingGroupsSpawned, base.pendingGroupsSpawned)) {
    delta.pendingGroupsSpawned = full.pendingGroupsSpawned;
  }

  // Enemies delta (ed: new/changed, er: removed ids)
  const baseEnemies = new Map();
  for (let i = 0; i < base.enemies.length; i++) {
    const be = base.enemies[i];
    if (be && be.id) baseEnemies.set(be.id, be);
  }
  const ed = [];
  const seenEnemies = new Set();
  for (let i = 0; i < full.enemies.length; i++) {
    const fe = full.enemies[i];
    if (!fe || !fe.id) continue;
    seenEnemies.add(fe.id);
    const be = baseEnemies.get(fe.id);
    if (!be) {
      ed.push({ ...fe, _n: 1 });
      continue;
    }
    let diff = null;
    const fKeys = Object.keys(fe);
    for (let k = 0; k < fKeys.length; k++) {
      const key = fKeys[k];
      if (STATIC_ENEMY_KEYS.has(key)) continue;
      if (!shallowValueEqual(fe[key], be[key])) {
        if (!diff) diff = { id: fe.id };
        diff[key] = fe[key];
      }
    }
    const bKeys = Object.keys(be);
    for (let k = 0; k < bKeys.length; k++) {
      const key = bKeys[k];
      if (STATIC_ENEMY_KEYS.has(key)) continue;
      if (!Object.prototype.hasOwnProperty.call(fe, key)) {
        if (!diff) diff = { id: fe.id };
        diff[key] = null;
      }
    }
    if (diff) ed.push(diff);
  }
  const er = [];
  for (const id of baseEnemies.keys()) {
    if (!seenEnemies.has(id)) er.push(id);
  }
  if (ed.length > 0) delta.ed = ed;
  if (er.length > 0) delta.er = er;

  // Projectiles delta (pd: [netId, x, y] tuple for pure translation, or object for new/mutated; pr: removed)
  const baseProj = new Map();
  for (let i = 0; i < base.projectiles.length; i++) {
    const bp = base.projectiles[i];
    if (bp && bp.netId) baseProj.set(bp.netId, bp);
  }
  const pd = [];
  const seenProj = new Set();
  for (let i = 0; i < full.projectiles.length; i++) {
    const fp = full.projectiles[i];
    if (!fp || !fp.netId) continue;
    seenProj.add(fp.netId);
    const bp = baseProj.get(fp.netId);
    if (!bp) {
      pd.push({ ...fp, _n: 1 });
      continue;
    }
    let nonPosChanged = false;
    const diff = { netId: fp.netId };
    const fKeys = Object.keys(fp);
    for (let k = 0; k < fKeys.length; k++) {
      const key = fKeys[k];
      if (STATIC_PROJ_KEYS.has(key)) continue;
      if (key === 'life') {
        const expectedLife = round2((bp.life ?? 1) - dtSec);
        if (Math.abs(fp.life - expectedLife) > 0.04) {
          diff.life = fp.life;
          nonPosChanged = true;
        }
        continue;
      }
      if (key === 'ag') {
        const expectedAg = round2((bp.ag || 0) + dtSec);
        if (Math.abs((fp.ag || 0) - expectedAg) > 0.04) {
          diff.ag = fp.ag;
          nonPosChanged = true;
        }
        continue;
      }
      if (key === 'x' || key === 'y') {
        if (fp[key] !== bp[key]) diff[key] = fp[key];
        continue;
      }
      if (!shallowValueEqual(fp[key], bp[key])) {
        diff[key] = fp[key];
        nonPosChanged = true;
      }
    }
    const bKeys = Object.keys(bp);
    for (let k = 0; k < bKeys.length; k++) {
      const key = bKeys[k];
      if (STATIC_PROJ_KEYS.has(key) || key === 'life' || key === 'ag' || key === 'x' || key === 'y') {
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(fp, key)) {
        diff[key] = null;
        nonPosChanged = true;
      }
    }
    if (!nonPosChanged) {
      if (diff.x !== undefined || diff.y !== undefined) {
        pd.push([fp.netId, fp.x, fp.y]);
      }
    } else {
      diff.x = fp.x;
      diff.y = fp.y;
      pd.push(diff);
    }
  }
  const pr = [];
  for (const id of baseProj.keys()) {
    if (!seenProj.has(id)) pr.push(id);
  }
  if (pd.length > 0) delta.pd = pd;
  if (pr.length > 0) delta.pr = pr;

  // Auxiliary collections: omit completely when unchanged (especially when both empty!)
  const auxCollections = [
    'spawnRifts',
    'pickups',
    'mortars',
    'hazardZones',
    'enemyArenaEffects',
    'miasmaWaves'
  ];
  for (let i = 0; i < auxCollections.length; i++) {
    const col = auxCollections[i];
    if (!shallowValueEqual(full[col], base[col])) {
      delta[col] = full[col];
    }
  }

  return delta;
}

export function decodeDeltaWorldSnapshot(incoming, base) {
  if (!incoming || typeof incoming !== 'object') return null;
  if (!incoming.delta) {
    return {
      ...incoming,
      t: typeof incoming.t === 'number' ? incoming.t : 0,
      players: Array.isArray(incoming.players) ? incoming.players : [],
      spawnRifts: Array.isArray(incoming.spawnRifts) ? incoming.spawnRifts : [],
      pickups: Array.isArray(incoming.pickups) ? incoming.pickups : [],
      enemies: Array.isArray(incoming.enemies) ? incoming.enemies : [],
      projectiles: Array.isArray(incoming.projectiles) ? incoming.projectiles : [],
      mortars: Array.isArray(incoming.mortars) ? incoming.mortars : [],
      hazardZones: Array.isArray(incoming.hazardZones) ? incoming.hazardZones : [],
      enemyArenaEffects: Array.isArray(incoming.enemyArenaEffects)
        ? incoming.enemyArenaEffects
        : [],
      miasmaWaves: Array.isArray(incoming.miasmaWaves) ? incoming.miasmaWaves : []
    };
  }
  if (!base) return null;

  const dtSec = Math.max(0, ((incoming.t || 0) - (base.t || 0)) * 0.001);

  const removedEnemies = Array.isArray(incoming.er) ? new Set(incoming.er) : null;
  const enemyUpdates = new Map();
  const newEnemies = [];
  if (Array.isArray(incoming.ed)) {
    for (let i = 0; i < incoming.ed.length; i++) {
      const d = incoming.ed[i];
      if (!d || !d.id) continue;
      if (d._n) {
        const clean = { ...d };
        delete clean._n;
        newEnemies.push(clean);
      } else {
        enemyUpdates.set(d.id, d);
      }
    }
  }
  const enemies = [];
  for (let i = 0; i < base.enemies.length; i++) {
    const be = base.enemies[i];
    if (!be || (removedEnemies && removedEnemies.has(be.id))) continue;
    const upd = enemyUpdates.get(be.id);
    if (!upd) {
      enemies.push(be);
    } else {
      const merged = { ...be };
      for (const [k, v] of Object.entries(upd)) {
        if (k === 'id') continue;
        if (v === null) delete merged[k];
        else merged[k] = v;
      }
      enemies.push(merged);
    }
  }
  for (let i = 0; i < newEnemies.length; i++) enemies.push(newEnemies[i]);

  const removedProj = Array.isArray(incoming.pr) ? new Set(incoming.pr) : null;
  const projUpdates = new Map();
  const newProj = [];
  if (Array.isArray(incoming.pd)) {
    for (let i = 0; i < incoming.pd.length; i++) {
      const d = incoming.pd[i];
      if (!d) continue;
      if (Array.isArray(d)) {
        projUpdates.set(d[0], d);
      } else if (d._n) {
        const clean = { ...d };
        delete clean._n;
        newProj.push(clean);
      } else if (d.netId) {
        projUpdates.set(d.netId, d);
      }
    }
  }
  const projectiles = [];
  for (let i = 0; i < base.projectiles.length; i++) {
    const bp = base.projectiles[i];
    if (!bp || (removedProj && removedProj.has(bp.netId))) continue;
    const upd = projUpdates.get(bp.netId);
    const merged = {
      ...bp,
      life: round2(Math.max(0, (bp.life ?? 1) - dtSec))
    };
    if (bp.ag !== undefined || dtSec > 0) {
      merged.ag = round2((bp.ag || 0) + dtSec);
    }
    if (Array.isArray(upd)) {
      merged.x = upd[1];
      merged.y = upd[2];
    } else if (upd) {
      for (const [k, v] of Object.entries(upd)) {
        if (k === 'netId') continue;
        if (v === null) delete merged[k];
        else merged[k] = v;
      }
    }
    projectiles.push(merged);
  }
  for (let i = 0; i < newProj.length; i++) projectiles.push(newProj[i]);

  return {
    t: incoming.t,
    waveIndex: incoming.waveIndex ?? base.waveIndex,
    wavesCleared: incoming.wavesCleared ?? base.wavesCleared,
    lastWaveClearTimeMs: incoming.lastWaveClearTimeMs ?? base.lastWaveClearTimeMs,
    runElapsedMs: incoming.runElapsedMs ?? Math.round((base.runElapsedMs || 0) + dtSec * 1000),
    waveClock: incoming.waveClock ?? round2((base.waveClock || 0) + dtSec),
    waveClearDelay: incoming.waveClearDelay ?? base.waveClearDelay,
    waveClearedAwarded: incoming.waveClearedAwarded ?? base.waveClearedAwarded,
    kills: incoming.kills ?? base.kills,
    currentWaveTitle: incoming.currentWaveTitle ?? base.currentWaveTitle,
    currentWaveIsBoss: incoming.currentWaveIsBoss ?? base.currentWaveIsBoss,
    currentWaveIsWarden: incoming.currentWaveIsWarden ?? base.currentWaveIsWarden,
    pendingGroupsSpawned: incoming.pendingGroupsSpawned ?? base.pendingGroupsSpawned,
    players: Array.isArray(incoming.players) ? incoming.players : base.players,
    spawnRifts: incoming.spawnRifts ?? base.spawnRifts,
    pickups: incoming.pickups ?? base.pickups,
    enemies,
    projectiles,
    mortars: incoming.mortars ?? base.mortars,
    hazardZones: incoming.hazardZones ?? base.hazardZones,
    enemyArenaEffects: incoming.enemyArenaEffects ?? base.enemyArenaEffects,
    miasmaWaves: incoming.miasmaWaves ?? base.miasmaWaves
  };
}

// ----------------------------------------------------------------------------
// 5. ~100MS WORLD SNAPSHOT INTERPOLATION BUFFER (ENEMIES, PROJECTILES & HAZARDS)
// ----------------------------------------------------------------------------
function projectBallisticPoint(sp, dtSec) {
  let vx = Number(sp.vx) || 0;
  let vy = Number(sp.vy) || 0;
  let angle = Number.isFinite(sp.angle) ? sp.angle : Math.atan2(vy, vx || 1);
  const age = (Number(sp.ag) || 0) + dtSec;
  const mv = sp.mv || 'straight';

  if (mv === 'accelerating' && sp.ac) {
    const curSpd = Math.hypot(vx, vy);
    const maxSpd = sp.ms || Math.max(540, (sp.bs || curSpd || 220) * 1.9);
    const avgSpd = 0.5 * (curSpd + Math.min(maxSpd, curSpd + sp.ac * dtSec));
    const endSpd = Math.min(maxSpd, curSpd + sp.ac * dtSec);
    return {
      x: sp.x + Math.cos(angle) * avgSpd * dtSec,
      y: sp.y + Math.sin(angle) * avgSpd * dtSec,
      vx: Math.cos(angle) * endSpd,
      vy: Math.sin(angle) * endSpd,
      angle
    };
  }
  if (mv === 'sine' && sp.sa) {
    const baseAng = Number.isFinite(sp.ba) ? sp.ba : angle;
    const baseSpd = sp.bs || Math.hypot(vx, vy) || 230;
    const freq = sp.sf || 7.2;
    const phase = sp.sp || 0;
    const age0 = Number(sp.ag) || 0;
    const latDelta = sp.sa * (Math.sin(age * freq + phase) - Math.sin(age0 * freq + phase));
    const latV = sp.sa * freq * Math.cos(age * freq + phase);
    const cosB = Math.cos(baseAng);
    const sinB = Math.sin(baseAng);
    const evx = cosB * baseSpd - sinB * latV;
    const evy = sinB * baseSpd + cosB * latV;
    return {
      x: sp.x + cosB * baseSpd * dtSec - sinB * latDelta,
      y: sp.y + sinB * baseSpd * dtSec + cosB * latDelta,
      vx: evx,
      vy: evy,
      angle: Math.atan2(evy, evx)
    };
  }
  if (mv === 'boomerang' && sp.bt) {
    let baseAng = Number.isFinite(sp.ba) ? sp.ba : angle;
    const baseSpd = sp.bs || Math.hypot(vx, vy) || 340;
    if (sp.cr) baseAng += sp.cr * dtSec * 0.5;
    const ageMid = (Number(sp.ag) || 0) + dtSec * 0.5;
    const factorMid = clamp(1 - ageMid / Math.max(0.2, sp.bt), -1.15, 1.0);
    const factorEnd = clamp(1 - age / Math.max(0.2, sp.bt), -1.15, 1.0);
    const endAng = Number.isFinite(sp.ba) ? sp.ba + (sp.cr || 0) * dtSec : baseAng;
    return {
      x: sp.x + Math.cos(baseAng) * baseSpd * factorMid * dtSec,
      y: sp.y + Math.sin(baseAng) * baseSpd * factorMid * dtSec,
      vx: Math.cos(endAng) * baseSpd * factorEnd,
      vy: Math.sin(endAng) * baseSpd * factorEnd,
      angle: factorEnd >= 0 ? endAng : endAng + Math.PI
    };
  }
  if (sp.cr && (vx || vy)) {
    const spd = Math.hypot(vx, vy);
    const midAng = angle + sp.cr * dtSec * 0.5;
    const endAng = angle + sp.cr * dtSec;
    return {
      x: sp.x + Math.cos(midAng) * spd * dtSec,
      y: sp.y + Math.sin(midAng) * spd * dtSec,
      vx: Math.cos(endAng) * spd,
      vy: Math.sin(endAng) * spd,
      angle: endAng
    };
  }
  return {
    x: sp.x + vx * dtSec,
    y: sp.y + vy * dtSec,
    vx,
    vy,
    angle
  };
}

export class WorldSnapshotBuffer {
  constructor(bufferDelayMs = INTERP_BUFFER_MS) {
    this.bufferDelayMs = bufferDelayMs;
    this.entries = [];
    this.clockOffsetMs = NaN;
    this.renderTimeMs = NaN;
    this.wasExtrapolating = false;
    this.killedEnemyDeadlines = new Map();
    this.collectedPickupDeadlines = new Map();
  }

  reset() {
    this.entries.length = 0;
    this.clockOffsetMs = NaN;
    this.renderTimeMs = NaN;
    this.wasExtrapolating = false;
    this.killedEnemyDeadlines.clear();
    this.collectedPickupDeadlines.clear();
  }

  flushBeforeWave(minWaveIndex) {
    let write = 0;
    for (let i = 0; i < this.entries.length; i++) {
      if ((this.entries[i].snap?.waveIndex ?? 0) >= minWaveIndex) {
        this.entries[write++] = this.entries[i];
      }
    }
    this.entries.length = write;
  }

  markEnemyKilled(enemyId, holdMs = 500) {
    if (enemyId) this.killedEnemyDeadlines.set(enemyId, nowMs() + holdMs);
  }

  markPickupCollected(pickupId, holdMs = 500) {
    if (pickupId) this.collectedPickupDeadlines.set(pickupId, nowMs() + holdMs);
  }

  pushSnapshot(seq, snap) {
    if (!snap || typeof snap !== 'object') return;
    const rxNow = nowMs();
    let t = typeof snap.t === 'number' && snap.t > 0 ? snap.t : rxNow;
    if (this.entries.length > 0) {
      const lastT = this.entries[this.entries.length - 1].t;
      if (t <= lastT) t = lastT + 1;
    }
    this.entries.push({ seq, t, rxAt: rxNow, snap });
    if (this.entries.length > 18) {
      this.entries.shift();
    }

    const measuredOffset = t - rxNow;
    if (!Number.isFinite(this.clockOffsetMs)) {
      this.clockOffsetMs = measuredOffset;
      this.renderTimeMs = t - this.bufferDelayMs;
    } else {
      const diff = measuredOffset - this.clockOffsetMs;
      if (Math.abs(diff) > 320) {
        this.clockOffsetMs = measuredOffset;
        this.renderTimeMs = t - this.bufferDelayMs;
      } else {
        this.clockOffsetMs += diff * 0.08;
      }
    }
  }

  getLatestSnapshot() {
    return this.entries.length > 0 ? this.entries[this.entries.length - 1].snap : null;
  }

  stepAndApply(state, dt, hooks = {}) {
    if (this.entries.length === 0 || !(dt > 0)) return false;
    const now = nowMs();

    for (const [k, exp] of this.killedEnemyDeadlines) {
      if (now >= exp) this.killedEnemyDeadlines.delete(k);
    }
    for (const [k, exp] of this.collectedPickupDeadlines) {
      if (now >= exp) this.collectedPickupDeadlines.delete(k);
    }

    const targetRenderMs = now + this.clockOffsetMs - this.bufferDelayMs;
    if (!Number.isFinite(this.renderTimeMs)) {
      this.renderTimeMs = targetRenderMs;
    } else {
      const drift = targetRenderMs - this.renderTimeMs;
      if (Math.abs(drift) > 280) {
        this.renderTimeMs = targetRenderMs;
      } else {
        const rate = clamp(1 + drift * 0.0025, 0.94, 1.06);
        this.renderTimeMs += dt * 1000 * rate;
      }
    }

    const rTime = this.renderTimeMs;
    while (this.entries.length > 2 && this.entries[1].t <= rTime) {
      this.entries.shift();
    }

    let entryA = this.entries[0];
    let entryB = null;
    let u = 0;
    let extrapSec = 0;
    const latest = this.entries[this.entries.length - 1];

    if (rTime <= this.entries[0].t) {
      entryA = this.entries[0];
      entryB = null;
      u = 0;
    } else if (rTime <= latest.t && this.entries.length >= 2) {
      for (let i = 0; i < this.entries.length - 1; i++) {
        if (this.entries[i].t <= rTime && rTime <= this.entries[i + 1].t) {
          entryA = this.entries[i];
          entryB = this.entries[i + 1];
          break;
        }
      }
      const span = Math.max(1, entryB.t - entryA.t);
      u = clamp((rTime - entryA.t) / span, 0, 1);
    } else {
      entryA = latest;
      entryB = null;
      extrapSec = clamp(rTime - latest.t, 0, MAX_EXTRAPOLATE_MS) * 0.001;
    }

    const nowExtrapolating = extrapSec > 0;
    const recoveringFromExtrap = this.wasExtrapolating && !nowExtrapolating;
    this.wasExtrapolating = nowExtrapolating;

    const activeSnap = entryB && u >= 0.5 ? entryB.snap : entryA.snap;
    const snapA = entryA.snap;
    const snapB = entryB ? entryB.snap : null;

    if (typeof hooks.onApplyWaveMeta === 'function') {
      hooks.onApplyWaveMeta(activeSnap);
    }

    // 1. Decay immune pings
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

    // 2. Buffered Enemies Interpolation + Brief Packet-Gap Extrapolation
    const existingEnemies = new Map();
    if (Array.isArray(state.enemies)) {
      for (let i = 0; i < state.enemies.length; i++) {
        const cur = state.enemies[i];
        if (cur && cur.id) existingEnemies.set(cur.id, cur);
      }
    }
    const mapEnemyA = new Map();
    for (let i = 0; i < snapA.enemies.length; i++) {
      const ea = snapA.enemies[i];
      if (ea && ea.id) mapEnemyA.set(ea.id, ea);
    }
    const sourceEnemies = snapB ? snapB.enemies : snapA.enemies;
    const nextEnemies = [];
    let anyParryWindowNear = false;
    const playersArr = Array.isArray(state.players) ? state.players : null;

    for (let i = 0; i < sourceEnemies.length; i++) {
      const se = sourceEnemies[i];
      if (!se || !se.id || this.killedEnemyDeadlines.has(se.id)) continue;
      const prev = existingEnemies.get(se.id) || null;
      const ea = mapEnemyA.get(se.id) || null;
      const poseSnap = snapB ? (u < 0.5 && ea ? ea : se) : se;
      const hydrated =
        typeof hooks.hydrateEnemy === 'function'
          ? hooks.hydrateEnemy(prev, poseSnap, false)
          : Object.assign(prev || {}, poseSnap);

      hydrated.hp = se.hp;
      hydrated.maxHp = Math.max(1, se.maxHp || se.hp || hydrated.maxHp || 1);
      hydrated.animTime = (hydrated.animTime || 0) + dt;
      if (hydrated.hurtFlash > 0) hydrated.hurtFlash = Math.max(0, hydrated.hurtFlash - dt);
      if (hydrated.shieldBlockFlash > 0) {
        hydrated.shieldBlockFlash = Math.max(0, hydrated.shieldBlockFlash - dt);
      }
      if (hydrated.immuneFlashTimer > 0) {
        hydrated.immuneFlashTimer = Math.max(0, hydrated.immuneFlashTimer - dt);
      }
      if (typeof hydrated.hp === 'number') {
        hydrated.hpTrail = lerp(
          hydrated.hpTrail ?? hydrated.hp,
          Math.max(0, hydrated.hp),
          Math.min(1, dt * 4.5)
        );
      }

      let targetX = se.x;
      let targetY = se.y;
      let targetZ = se.z || 0;

      if (snapB && ea) {
        const pairSpanSec = Math.max(0.02, (entryB.t - entryA.t) * 0.001);
        const blinkSnapDist = Math.min(SNAP_DISTANCE_ENEMY, Math.max(84, pairSpanSec * 1600));
        if (Math.hypot(se.x - ea.x, se.y - ea.y) > blinkSnapDist) {
          targetX = u < 0.5 ? ea.x : se.x;
          targetY = u < 0.5 ? ea.y : se.y;
          targetZ = u < 0.5 ? ea.z || 0 : se.z || 0;
        } else {
          targetX = lerp(ea.x, se.x, u);
          targetY = lerp(ea.y, se.y, u);
          targetZ = lerp(ea.z || 0, se.z || 0, u);
        }
        if (ea.aiState === se.aiState && typeof ea.aiTimer === 'number' && typeof se.aiTimer === 'number') {
          hydrated.aiTimer = Math.max(0, lerp(ea.aiTimer, se.aiTimer, u));
        }
      } else if (snapB && !ea) {
        // Newly spawned between A and B: back-project slightly by velocity
        const backSec = ((entryB.t - rTime) * 0.001);
        targetX = se.x - (se.vx || 0) * backSec;
        targetY = se.y - (se.vy || 0) * backSec;
      } else if (extrapSec > 0) {
        targetX = se.x + (se.vx || 0) * extrapSec;
        targetY = se.y + (se.vy || 0) * extrapSec;
        hydrated.aiTimer = Math.max(0, (se.aiTimer || 0) - extrapSec);
      }

      if (prev && recoveringFromExtrap) {
        const contX = prev.x + (prev.vx || 0) * dt;
        const contY = prev.y + (prev.vy || 0) * dt;
        const jump = Math.hypot(contX - targetX, contY - targetY);
        if (jump > 0.25 && jump < SNAP_DISTANCE_ENEMY) {
          hydrated._extrapOffX = contX - targetX;
          hydrated._extrapOffY = contY - targetY;
        }
      }
      if (hydrated._extrapOffX || hydrated._extrapOffY) {
        const decay = Math.exp(-20 * dt);
        hydrated._extrapOffX = (hydrated._extrapOffX || 0) * decay;
        hydrated._extrapOffY = (hydrated._extrapOffY || 0) * decay;
        if (Math.hypot(hydrated._extrapOffX, hydrated._extrapOffY) < 0.05) {
          hydrated._extrapOffX = 0;
          hydrated._extrapOffY = 0;
        }
      }

      hydrated.x = targetX + (hydrated._extrapOffX || 0);
      hydrated.y = targetY + (hydrated._extrapOffY || 0);
      hydrated.z = targetZ;

      if (Array.isArray(hydrated.orbitingMoons) && hydrated.orbitingMoons.length > 0) {
        const phase = hydrated.phase || 1;
        const angSpeed = phase >= 4 ? 2.75 : phase === 3 ? 2.35 : phase === 2 ? 2.0 : 1.65;
        const moonOffsetSec = snapB
          ? ((rTime - (u < 0.5 && ea ? entryA.t : entryB.t)) * 0.001)
          : extrapSec;
        for (let m = 0; m < hydrated.orbitingMoons.length; m++) {
          const moon = hydrated.orbitingMoons[m];
          if (!moon) continue;
          const ang = (((moon.angle || 0) + moonOffsetSec * angSpeed) % TAU + TAU) % TAU;
          moon.angle = ang;
          moon.x = hydrated.x + Math.cos(ang) * 92;
          moon.y = hydrated.y + Math.sin(ang) * 92;
        }
      }

      if (!anyParryWindowNear && hydrated.parryable && playersArr) {
        for (let pIdx = 0; pIdx < playersArr.length; pIdx++) {
          const pl = playersArr[pIdx];
          if (
            pl &&
            !pl.downed &&
            pl.hp > 0 &&
            Math.hypot(hydrated.x - pl.x, hydrated.y - pl.y) < 250
          ) {
            anyParryWindowNear = true;
            break;
          }
        }
      }
      nextEnemies.push(hydrated);
    }

    if (typeof hooks.resolveEnemyLinks === 'function') {
      hooks.resolveEnemyLinks(nextEnemies);
    }
    state.enemies = nextEnemies;
    if (typeof hooks.onSyncBossHud === 'function') {
      hooks.onSyncBossHud(nextEnemies);
    }

    // 3. Buffered Projectiles + Instant Guest-Predicted Own Projectiles
    const prevProjById = new Map();
    const localPredictedProjs = [];
    if (Array.isArray(state.projectiles)) {
      for (let i = 0; i < state.projectiles.length; i++) {
        const p = state.projectiles[i];
        if (!p || p.dead) continue;
        if (p._localPredicted) {
          localPredictedProjs.push(p);
        } else if (p.netId) {
          prevProjById.set(p.netId, p);
        }
      }
    }

    // Match host-confirmed guest projectiles by clientProjId (`cid`) so guest projectiles
    // spawn at 0ms, never disappear mid-flight, never duplicate, and never jump backward.
    const latestSnap = latest.snap;
    const confirmedClientIdsInLatest = new Map();
    for (let i = 0; i < latestSnap.projectiles.length; i++) {
      const lp = latestSnap.projectiles[i];
      if (lp && lp.cid) confirmedClientIdsInLatest.set(lp.cid, lp);
    }
    const activeLocalClientIds = new Set();
    const survivingLocalPredicted = [];
    const arenaW = hooks.arena?.w || 1440;
    const arenaH = hooks.arena?.h || 920;
    const wallPad = hooks.arena?.wallPad || 56;

    for (let i = 0; i < localPredictedProjs.length; i++) {
      const lp = localPredictedProjs[i];
      lp.x += (lp.vx || 0) * dt;
      lp.y += (lp.vy || 0) * dt;
      lp.life = (lp.life ?? 0.95) - dt;
      const hostMatch = lp.clientProjId ? confirmedClientIdsInLatest.get(lp.clientProjId) : null;
      if (hostMatch) {
        lp._hostConfirmed = true;
        lp.netId = hostMatch.netId;
      }
      const outOfArena =
        lp.x < wallPad || lp.x > arenaW - wallPad || lp.y < wallPad || lp.y > arenaH - wallPad;
      const expiredOnHost = lp._hostConfirmed && !hostMatch;
      const unconfirmedStale = !lp._hostConfirmed && now - (lp._localBornAt || now) > 800;
      if (lp.life <= 0 || outOfArena || expiredOnHost || unconfirmedStale) {
        lp.dead = true;
        continue;
      }
      if (lp.clientProjId) activeLocalClientIds.add(lp.clientProjId);
      survivingLocalPredicted.push(lp);
    }

    const mapProjA = new Map();
    for (let i = 0; i < snapA.projectiles.length; i++) {
      const pa = snapA.projectiles[i];
      if (pa && pa.netId) mapProjA.set(pa.netId, pa);
    }
    const mapProjB = new Map();
    if (snapB) {
      for (let i = 0; i < snapB.projectiles.length; i++) {
        const pb = snapB.projectiles[i];
        if (pb && pb.netId) mapProjB.set(pb.netId, pb);
      }
    }

    const nextProj = [];
    const hydrateProjRecord = (cur, sp) => {
      cur.netId = sp.netId;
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
      return cur;
    };

    const primaryProjs = snapB ? snapB.projectiles : snapA.projectiles;
    for (let i = 0; i < primaryProjs.length; i++) {
      const sp = primaryProjs[i];
      if (!sp || !sp.netId) continue;
      if (sp.cid && activeLocalClientIds.has(sp.cid)) continue;

      const pa = mapProjA.get(sp.netId) || null;
      let targetX = sp.x;
      let targetY = sp.y;
      let targetVx = sp.vx || 0;
      let targetVy = sp.vy || 0;
      let targetAng = sp.angle || 0;

      if (snapB && pa) {
        const bounced = (pa.bn || 0) !== (sp.bn || 0);
        const deflectedTransition = Boolean(pa.deflected) !== Boolean(sp.deflected);
        if (
          bounced ||
          deflectedTransition ||
          Math.hypot(sp.x - pa.x, sp.y - pa.y) > SNAP_DISTANCE_PROJECTILE
        ) {
          if (u < 0.5) {
            const proj = projectBallisticPoint(pa, (rTime - entryA.t) * 0.001);
            targetX = proj.x;
            targetY = proj.y;
            targetVx = proj.vx;
            targetVy = proj.vy;
            targetAng = proj.angle;
          } else {
            const proj = projectBallisticPoint(sp, -((entryB.t - rTime) * 0.001));
            targetX = proj.x;
            targetY = proj.y;
            targetVx = proj.vx;
            targetVy = proj.vy;
            targetAng = proj.angle;
          }
        } else {
          targetX = lerp(pa.x, sp.x, u);
          targetY = lerp(pa.y, sp.y, u);
          targetVx = lerp(pa.vx || 0, sp.vx || 0, u);
          targetVy = lerp(pa.vy || 0, sp.vy || 0, u);
          targetAng = lerpAngle(pa.angle || 0, sp.angle || 0, u);
        }
      } else if (snapB && !pa) {
        // Born between A and B: render smoothly from exact birth timestamp
        const ageAtBMs = (Number(sp.ag) || 0) * 1000;
        const bornMs = ageAtBMs > 0 ? entryB.t - ageAtBMs : entryA.t;
        if (rTime < bornMs - 4) continue;
        const backSec = clamp((entryB.t - rTime) * 0.001, 0, 0.12);
        const proj = projectBallisticPoint(sp, -backSec);
        targetX = proj.x;
        targetY = proj.y;
        targetVx = proj.vx;
        targetVy = proj.vy;
        targetAng = proj.angle;
      } else if (extrapSec > 0) {
        const proj = projectBallisticPoint(sp, extrapSec);
        targetX = proj.x;
        targetY = proj.y;
        targetVx = proj.vx;
        targetVy = proj.vy;
        targetAng = proj.angle;
      }

      const prev = prevProjById.get(sp.netId) || null;
      const cur = hydrateProjRecord(prev || { netId: sp.netId, x: targetX, y: targetY }, sp);

      if (prev && recoveringFromExtrap) {
        const contX = prev.x + (prev.vx || 0) * dt;
        const contY = prev.y + (prev.vy || 0) * dt;
        const jump = Math.hypot(contX - targetX, contY - targetY);
        if (jump > 0.25 && jump < SNAP_DISTANCE_PROJECTILE) {
          cur._extrapOffX = contX - targetX;
          cur._extrapOffY = contY - targetY;
        }
      }
      if (cur._extrapOffX || cur._extrapOffY) {
        const decay = Math.exp(-22 * dt);
        cur._extrapOffX = (cur._extrapOffX || 0) * decay;
        cur._extrapOffY = (cur._extrapOffY || 0) * decay;
        if (Math.hypot(cur._extrapOffX, cur._extrapOffY) < 0.05) {
          cur._extrapOffX = 0;
          cur._extrapOffY = 0;
        }
      }

      cur.x = targetX + (cur._extrapOffX || 0);
      cur.y = targetY + (cur._extrapOffY || 0);
      cur.vx = targetVx;
      cur.vy = targetVy;
      cur.angle = targetAng;
      nextProj.push(cur);
    }

    // Projectiles present in A that terminated before B: glide forward through impact within [A.t, B.t)
    if (snapB && u < 0.95) {
      const fwdSec = (rTime - entryA.t) * 0.001;
      for (let i = 0; i < snapA.projectiles.length; i++) {
        const pa = snapA.projectiles[i];
        if (!pa || !pa.netId || mapProjB.has(pa.netId)) continue;
        if (pa.cid && activeLocalClientIds.has(pa.cid)) continue;
        if ((pa.life ?? 1) <= fwdSec) continue;
        const outcome = state.projOutcomes ? state.projOutcomes.get(pa.netId) : null;
        if (outcome === 'hit' || outcome === 'guard' || outcome === 'break') continue;
        const proj = projectBallisticPoint(pa, fwdSec);
        if (
          proj.x < wallPad ||
          proj.x > arenaW - wallPad ||
          proj.y < wallPad ||
          proj.y > arenaH - wallPad
        ) {
          continue;
        }
        const prev = prevProjById.get(pa.netId) || null;
        const cur = hydrateProjRecord(prev || { netId: pa.netId, x: proj.x, y: proj.y }, pa);
        cur.x = proj.x;
        cur.y = proj.y;
        cur.vx = proj.vx;
        cur.vy = proj.vy;
        cur.angle = proj.angle;
        cur.life = Math.max(0.01, (pa.life ?? 1) - fwdSec);
        nextProj.push(cur);
      }
    }

    for (let i = 0; i < survivingLocalPredicted.length; i++) {
      nextProj.push(survivingLocalPredicted[i]);
    }

    for (let i = 0; i < nextProj.length; i++) {
      const p = nextProj[i];
      const isParryableProj =
        !p.friendly &&
        !p.unblockable &&
        (p.effect ? p.effect === 'parryable' : p.tier !== 'heavy');
      if (!anyParryWindowNear && playersArr && isParryableProj) {
        for (let k = 0; k < playersArr.length; k++) {
          const pl = playersArr[k];
          if (pl && !pl.downed && pl.hp > 0 && Math.hypot(p.x - pl.x, p.y - pl.y) < 150) {
            anyParryWindowNear = true;
            break;
          }
        }
      }
    }
    state.projectiles = nextProj;

    // 4. Mortars, Spawn Rifts, Pickups, Hazard Zones, Arena Effects & Miasma Waves
    const srcMortars = snapB ? snapB.mortars : snapA.mortars;
    const mapMortarA = new Map();
    for (let i = 0; i < snapA.mortars.length; i++) {
      const ma = snapA.mortars[i];
      if (ma && ma.netId) mapMortarA.set(ma.netId, ma);
    }
    const prevMortars = new Map();
    if (Array.isArray(state.mortars)) {
      for (let i = 0; i < state.mortars.length; i++) {
        const m = state.mortars[i];
        if (m && m.netId) prevMortars.set(m.netId, m);
      }
    }
    const nextMortars = [];
    for (let i = 0; i < srcMortars.length; i++) {
      const sm = srcMortars[i];
      if (!sm) continue;
      const ma = mapMortarA.get(sm.netId);
      const cur = prevMortars.get(sm.netId) || {};
      cur.netId = sm.netId;
      cur.startX = sm.startX ?? sm.x;
      cur.startY = sm.startY ?? sm.y;
      cur.targetX = sm.targetX;
      cur.targetY = sm.targetY;
      cur.duration = sm.duration || 0.85;
      cur.blastRadius = sm.blastRadius || 64;
      cur.unblockable = Boolean(sm.unblockable);
      cur.droppedOnDeath = Boolean(sm.droppedOnDeath);
      cur.mortarKind = sm.mk || '';
      cur.done = false;
      const elapsed =
        snapB && ma
          ? lerp(ma.elapsed || 0, sm.elapsed || 0, u)
          : (sm.elapsed || 0) + extrapSec;
      cur.elapsed = elapsed;
      const tProg = clamp(elapsed / Math.max(0.05, cur.duration), 0, 1);
      if (!cur.droppedOnDeath) {
        cur.x = lerp(cur.startX, cur.targetX, tProg);
        cur.y = lerp(cur.startY, cur.targetY, tProg);
        cur.z = Math.sin(tProg * Math.PI) * 95;
      } else {
        cur.x = sm.x;
        cur.y = sm.y;
        cur.z = 4 + Math.abs(Math.sin(tProg * Math.PI * 3)) * 8;
      }
      nextMortars.push(cur);
    }
    state.mortars = nextMortars;

    if (typeof hooks.syncAuxiliaryCollections === 'function') {
      hooks.syncAuxiliaryCollections(activeSnap, this.collectedPickupDeadlines);
    }

    state.parryAlertActive = anyParryWindowNear;
    return true;
  }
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

  if (Array.isArray(state.enemies)) {
    const enemyBlend = Math.min(1, dt * 20);
    for (const e of state.enemies) {
      if (!e || e.dead) continue;

      e.animTime = (e.animTime || 0) + dt;
      if (e.hurtFlash > 0) e.hurtFlash = Math.max(0, e.hurtFlash - dt);
      if (e.shieldBlockFlash > 0) e.shieldBlockFlash = Math.max(0, e.shieldBlockFlash - dt);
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
        if (!Number.isFinite(p.baseAngle)) {
          p.baseAngle = Number.isFinite(p.angle) ? p.angle : Math.atan2(p.vy || 0, p.vx || 1);
        }
        if (!p.baseSpeed) p.baseSpeed = Math.hypot(p.vx || 0, p.vy || 0) || 230;
        const freq = p.sineFreq || 7.2;
        const latV = p.sineAmp * freq * Math.cos(p.age * freq + (p.sinePhase || 0));
        const cosB = Math.cos(p.baseAngle);
        const sinB = Math.sin(p.baseAngle);
        p.vx = cosB * p.baseSpeed - sinB * latV;
        p.vy = sinB * p.baseSpeed + cosB * latV;
        p.angle = Math.atan2(p.vy, p.vx);
      } else if (mv === 'boomerang' && p.boomerangTime) {
        if (!Number.isFinite(p.baseAngle)) {
          p.baseAngle = Number.isFinite(p.angle) ? p.angle : Math.atan2(p.vy || 0, p.vx || 1);
        }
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
// 6. CO-OP WEBSOCKET CLIENT (25 HZ DELTA TRANSPORT, PING & HOST HANDOVER)
// ----------------------------------------------------------------------------
export class CoopNetClient {
  constructor(callbacks = {}, opts = {}) {
    this.callbacks = callbacks && typeof callbacks === 'object' ? callbacks : {};
    const safeOpts = opts && typeof opts === 'object' ? opts : {};

    this.fetchImpl =
      safeOpts.fetch ||
      (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
    this._rawWebSocketImpl = safeOpts.WebSocket || globalThis.WebSocket || null;
    this.netSim = safeOpts.netSim ?? parseNetSimFromUrl();
    this.WebSocketImpl = wrapWebSocketWithNetSim(
      this._rawWebSocketImpl,
      () => this.netSim,
      (dir) => {
        if (dir === 'tx') this.stats.droppedTx++;
        else this.stats.droppedRx++;
      }
    );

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
    this.lastDecodedSnapshotSeq = 0;
    this.outPlayerSeq = 0;
    this.outWorldSeq = 0;
    this.syncAccumMs = 0;
    this.worldSyncAccumMs = 0;

    this.worldSnapBuffer = new WorldSnapshotBuffer(INTERP_BUFFER_MS);
    this._hostSnapHistory = new Map();
    this._guestDecodedHistory = new Map();
    this._lastSentWaveIndex = -1;

    this.stats = this._makeEmptyStats();

    this.ws = null;
    this._pingTimer = null;
    this._joinId = 0;
    this._pendingJoinReject = null;
    this._lastSnapshotHostSlot = -1;
  }

  _makeEmptyStats() {
    return {
      playingStartedAtMs: nowMs(),
      txBytes: 0,
      rxBytes: 0,
      txMsgs: 0,
      rxMsgs: 0,
      keyframesSent: 0,
      deltasSent: 0,
      keyframesRx: 0,
      deltasRx: 0,
      droppedTx: 0,
      droppedRx: 0,
      reconcileCount: 0,
      reconcileOver8Px: 0,
      maxReconcilePx: 0,
      byTypeTx: Object.create(null),
      byTypeRx: Object.create(null)
    };
  }

  resetGameplayStats() {
    this.stats = this._makeEmptyStats();
  }

  getBandwidthReport() {
    const durSec = Math.max(0.001, (nowMs() - (this.stats.playingStartedAtMs || nowMs())) * 0.001);
    return {
      durSec: round2(durSec),
      rxBytesPerSec: Math.round(this.stats.rxBytes / durSec),
      txBytesPerSec: Math.round(this.stats.txBytes / durSec),
      totalBytesPerSec: Math.round((this.stats.rxBytes + this.stats.txBytes) / durSec),
      rxMsgsPerSec: round1(this.stats.rxMsgs / durSec),
      txMsgsPerSec: round1(this.stats.txMsgs / durSec),
      keyframesRx: this.stats.keyframesRx,
      deltasRx: this.stats.deltasRx,
      keyframesSent: this.stats.keyframesSent,
      deltasSent: this.stats.deltasSent,
      droppedRx: this.stats.droppedRx,
      droppedTx: this.stats.droppedTx,
      reconcileCount: this.stats.reconcileCount,
      reconcileOver8Px: this.stats.reconcileOver8Px,
      reconcileOver8PerSec: round3(this.stats.reconcileOver8Px / durSec),
      maxReconcilePx: this.stats.maxReconcilePx,
      byTypeRx: { ...this.stats.byTypeRx },
      byTypeTx: { ...this.stats.byTypeTx }
    };
  }

  setNetSim(cfg) {
    this.netSim = cfg && typeof cfg === 'object' ? { enabled: true, ...cfg } : null;
  }

  resetSyncState() {
    this.lastSnapshotSeq = 0;
    this.lastDecodedSnapshotSeq = 0;
    this.outPlayerSeq = 0;
    this.outWorldSeq = 0;
    this.syncAccumMs = 0;
    this.worldSyncAccumMs = 0;
    this._hostSnapHistory.clear();
    this._guestDecodedHistory.clear();
    this._lastSentWaveIndex = -1;
    this.worldSnapBuffer.reset();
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
    const earlyPing = setTimeout(sendPing, 350);
    if (earlyPing && typeof earlyPing.unref === 'function') earlyPing.unref();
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
      const json = JSON.stringify(payload);
      if (this.phase === 'playing') {
        const bytes = utf8ByteLength(json);
        this.stats.txBytes += bytes;
        this.stats.txMsgs++;
        const t = payload?.type || 'unknown';
        const rec = (this.stats.byTypeTx[t] = this.stats.byTypeTx[t] || { msgs: 0, bytes: 0 });
        rec.msgs++;
        rec.bytes += bytes;
      }
      this.ws.send(json);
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
        code: data?.code || (res.status === 429 ? 'RATE_LIMITED' : 'CREATE_ROOM_FAILED'),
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
    this.resetSyncState();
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

        if (this.phase === 'playing' || msg.type === 'run_started') {
          if (msg.type === 'run_started') {
            this.resetGameplayStats();
          }
          const bytes = utf8ByteLength(text);
          this.stats.rxBytes += bytes;
          this.stats.rxMsgs++;
          const rec = (this.stats.byTypeRx[msg.type] = this.stats.byTypeRx[msg.type] || {
            msgs: 0,
            bytes: 0
          });
          rec.msgs++;
          rec.bytes += bytes;
        }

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
        this.resetSyncState();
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
    this.resetSyncState();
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

  _computeMinGuestSnapAck(worldState) {
    const players = Array.isArray(worldState?.players) ? worldState.players : [];
    let minAck = Infinity;
    let remoteCount = 0;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (!p || p.isLocal || p.slot === this.slot || p.connected === false) continue;
      remoteCount++;
      const ack = p._guestSnapAck || 0;
      if (ack < minAck) minAck = ack;
    }
    if (remoteCount === 0 || !Number.isFinite(minAck) || minAck <= 0) return 0;
    return minAck;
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
    const simTimeSec = Number(worldState?.time) || nowMs() * 0.001;
    const simTimeMs = Math.round(simTimeSec * 1000);

    this.syncAccumMs += dtMs;
    if (this.syncAccumMs >= NET_SYNC_INTERVAL_MS) {
      this.syncAccumMs = Math.min(
        this.syncAccumMs - NET_SYNC_INTERVAL_MS,
        NET_SYNC_INTERVAL_MS * 0.5
      );
      if (localPlayer) {
        const nextSeq = ++this.outPlayerSeq;
        if (!this.isHost) {
          recordLocalPredictionSample(localPlayer, nextSeq, simTimeSec);
        }
        this._send({
          type: 'player_state',
          seq: nextSeq,
          state: serializeLocalPlayerState(localPlayer, {
            compact: true,
            includeVitals: this.isHost,
            simTimeMs,
            sAck: this.isHost ? 0 : this.lastDecodedSnapshotSeq
          })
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
        const seq = ++this.outWorldSeq;
        const fullSnap = serializeWorldSnapshot(worldState);
        this._hostSnapHistory.set(seq, fullSnap);
        if (this._hostSnapHistory.size > 32) {
          const oldest = this._hostSnapHistory.keys().next().value;
          this._hostSnapHistory.delete(oldest);
        }

        const minAck = this._computeMinGuestSnapAck(worldState);
        const baseSnap = minAck > 0 ? this._hostSnapHistory.get(minAck) : null;
        const forceKeyframe =
          seq % KEYFRAME_INTERVAL_TICKS === 1 ||
          fullSnap.waveIndex !== this._lastSentWaveIndex ||
          !baseSnap;
        this._lastSentWaveIndex = fullSnap.waveIndex;

        const wireSnap = forceKeyframe
          ? fullSnap
          : encodeDeltaWorldSnapshot(fullSnap, baseSnap, minAck);
        if (wireSnap.delta) this.stats.deltasSent++;
        else this.stats.keyframesSent++;

        this._send({
          type: 'world_snapshot',
          seq,
          snapshot: wireSnap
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
        this.pingMs = this.pingMs > 0 ? Math.round(this.pingMs * 0.6 + rtt * 0.4) : rtt;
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
        this.resetSyncState();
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
          this._lastSnapshotHostSlot !== -1 && incomingHostSlot !== this._lastSnapshotHostSlot;

        if (hostSlotChanged) {
          this._guestDecodedHistory.clear();
          this.lastDecodedSnapshotSeq = 0;
          this.worldSnapBuffer.reset();
        }

        if (
          !hostSlotChanged &&
          typeof msg.seq === 'number' &&
          msg.seq <= this.lastSnapshotSeq
        ) {
          break;
        }

        const rawSnap = msg.snapshot;
        if (!rawSnap || typeof rawSnap !== 'object') break;

        let fullSnap = null;
        if (rawSnap.delta) {
          this.stats.deltasRx++;
          const base = this._guestDecodedHistory.get(rawSnap.baseSeq);
          if (!base) {
            // Wait for next delta from our last acked base or next keyframe
            break;
          }
          fullSnap = decodeDeltaWorldSnapshot(rawSnap, base);
        } else {
          this.stats.keyframesRx++;
          fullSnap = decodeDeltaWorldSnapshot(rawSnap, null);
        }
        if (!fullSnap) break;

        this._lastSnapshotHostSlot = incomingHostSlot;
        const seq = typeof msg.seq === 'number' ? msg.seq : 0;
        if (seq > 0) {
          this.lastSnapshotSeq = seq;
          this.lastDecodedSnapshotSeq = seq;
          this._guestDecodedHistory.set(seq, fullSnap);
          if (this._guestDecodedHistory.size > 36) {
            const oldest = this._guestDecodedHistory.keys().next().value;
            this._guestDecodedHistory.delete(oldest);
          }
        }
        this.worldSnapBuffer.pushSnapshot(seq, fullSnap);
        this.callbacks.onWorldSnapshot?.({
          ...msg,
          snapshot: fullSnap
        });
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
        const latestBuffered = this.worldSnapBuffer.getLatestSnapshot();
        this.resetSyncState();
        this._lastSnapshotHostSlot = nextHostSlot;
        if (this.isHost && !wasHost) {
          this.outWorldSeq = 0;
          this.syncAccumMs = NET_SYNC_INTERVAL_MS;
        }
        this.callbacks.onHostHandover?.({
          ...msg,
          lastWorldSnapshot: latestBuffered || msg.lastWorldSnapshot || null
        });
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
        this.resetSyncState();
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
