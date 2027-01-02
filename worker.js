// Cloudflare Worker API & Durable Object Multiplayer Relay for SANCTUM v1.0.0 (sanctum.senkrov.com)
// Static game files in `public/` bypass this Worker directly at the edge via
// `assets.run_worker_first: ["/api/*"]`. Only `/api/*` invokes this Worker.

import { DurableObject } from 'cloudflare:workers';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store'
};

const VALID_INPUT_MODES = new Set(['mouse', 'keyboard', 'touch']);
const VALID_FILTERS = new Set(['all', 'solo', 'coop']);
const RUN_TOKEN_REGEX = /^[A-Za-z0-9_-]{8,64}$/;

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;
const ARENA_POPUP_REGEX = /^(-\d+|\+\d+(?: (?:MAX )?HP)?)$/;
const PLAYER_PALETTES = [
  { slot: 0, slotNumber: 1, id: 'crimson', name: 'Crimson Blade', color: '#ff4f6d' },
  { slot: 1, slotNumber: 2, id: 'azure', name: 'Azure Phantom', color: '#5ce1ff' },
  { slot: 2, slotNumber: 3, id: 'gilded', name: 'Gilded Templar', color: '#f4cc7a' },
  { slot: 3, slotNumber: 4, id: 'violet', name: 'Violet Reaper', color: '#c79bff' }
];

const VALID_PEER_ACTIONS = new Set([
  'dash',
  'shield_start',
  'shield_drop',
  'slash',
  'dash_strike',
  'iaijutsu_start',
  'iaijutsu_cancel',
  'iaijutsu_slash'
]);
const VALID_ATTACK_STATES = new Set([
  'none',
  'active',
  'recover',
  'dash_strike',
  'iaijutsu_charge',
  'iaijutsu_dash'
]);
const VALID_ATTACK_KINDS = new Set([
  'none',
  'combo',
  'dash_strike',
  'iaijutsu_charge',
  'iaijutsu'
]);
const HOST_AUTHORITATIVE_COMBAT_KINDS = new Set([
  'player_damaged',
  'player_downed',
  'player_revived',
  'player_shield_hit',
  'player_parried',
  'pickup_collected',
  'enemy_hit',
  'enemy_killed',
  'wave_clear'
]);
const PEER_CLAIM_COMBAT_KINDS = new Set(['melee_hit', 'parry_claim', 'pickup_claim', 'parry_obs']);

const MAX_WS_BYTES_HOST = 65_536;
const MAX_WS_BYTES_PEER = 8_192;
const MAX_WS_MSGS_PER_SEC_HOST = 140;
const MAX_WS_MSGS_PER_SEC_PEER = 95;
const ROOM_ALARM_INTERVAL_MS = 300_000; // 5 min periodic sweep
const MEMBER_STALE_TIMEOUT_MS = 120_000; // 2 min silent socket eviction (clients ping every 1.5s)
const ROOM_IDLE_TIMEOUT_MS = 900_000; // 15 min idle lobby/gameover room cleanup

function clampFinite(val, min, max, fallback = null) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return val < min ? min : val > max ? max : val;
}

function sanitizeInboundPlayerState(incoming, slot, allowVitals = false) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return null;
  const out = { slot };
  const x = clampFinite(incoming.x, 0, 1440);
  const y = clampFinite(incoming.y, 0, 920);
  if (x !== null) out.x = x;
  if (y !== null) out.y = y;

  const vx = clampFinite(incoming.vx, -2800, 2800);
  const vy = clampFinite(incoming.vy, -2800, 2800);
  const mvx = clampFinite(incoming.moveVelX, -2800, 2800);
  const mvy = clampFinite(incoming.moveVelY, -2800, 2800);
  if (vx !== null) out.vx = vx;
  if (vy !== null) out.vy = vy;
  if (mvx !== null) out.moveVelX = mvx;
  if (mvy !== null) out.moveVelY = mvy;

  if (incoming.facing !== undefined) out.facing = Number(incoming.facing) < 0 ? -1 : 1;
  if (incoming.inMenu !== undefined) out.inMenu = Boolean(incoming.inMenu);
  const aimAngle = clampFinite(incoming.aimAngle, -16, 16);
  const lastMoveAngle = clampFinite(incoming.lastMoveAngle, -16, 16);
  if (aimAngle !== null) out.aimAngle = aimAngle;
  if (lastMoveAngle !== null) out.lastMoveAngle = lastMoveAngle;

  const dashTimer = clampFinite(incoming.dashTimer, 0, 2);
  const dashDuration = clampFinite(incoming.dashDuration, 0.05, 2);
  const dashDirX = clampFinite(incoming.dashDirX, -1.5, 1.5);
  const dashDirY = clampFinite(incoming.dashDirY, -1.5, 1.5);
  const dashStamina = clampFinite(incoming.dashStamina, 0, 4);
  if (dashTimer !== null) out.dashTimer = dashTimer;
  if (dashDuration !== null) out.dashDuration = dashDuration;
  if (dashDirX !== null) out.dashDirX = dashDirX;
  if (dashDirY !== null) out.dashDirY = dashDirY;
  if (dashStamina !== null) out.dashStamina = dashStamina;

  if (typeof incoming.attackState === 'string' && VALID_ATTACK_STATES.has(incoming.attackState)) {
    out.attackState = incoming.attackState;
  }
  if (typeof incoming.attackKind === 'string' && VALID_ATTACK_KINDS.has(incoming.attackKind)) {
    out.attackKind = incoming.attackKind;
  }
  const comboStage = clampFinite(incoming.comboStage, 1, 3);
  if (comboStage !== null) out.comboStage = Math.round(comboStage);
  const iaijutsuCharge = clampFinite(incoming.iaijutsuCharge, 0, 5);
  if (iaijutsuCharge !== null) out.iaijutsuCharge = iaijutsuCharge;
  if (typeof incoming.iaijutsuReady === 'boolean') out.iaijutsuReady = incoming.iaijutsuReady;
  if (typeof incoming.iaijutsuMaxed === 'boolean') out.iaijutsuMaxed = incoming.iaijutsuMaxed;
  const iaijutsuDashDist = clampFinite(incoming.iaijutsuDashDist, 60, 400);
  if (iaijutsuDashDist !== null) out.iaijutsuDashDist = Math.round(iaijutsuDashDist);
  const iaijutsuDashDur = clampFinite(incoming.iaijutsuDashDur, 0.04, 0.5);
  if (iaijutsuDashDur !== null) out.iaijutsuDashDur = iaijutsuDashDur;
  const attackAngle = clampFinite(incoming.attackAngle, -16, 16);
  if (attackAngle !== null) out.attackAngle = attackAngle;
  if (incoming.slashFlip !== undefined) out.slashFlip = Number(incoming.slashFlip) < 0 ? -1 : 1;
  const stateTimer = clampFinite(incoming.stateTimer, 0, 5);
  if (stateTimer !== null) out.stateTimer = stateTimer;

  if (typeof incoming.shieldActive === 'boolean') out.shieldActive = incoming.shieldActive;
  if (typeof incoming.empowered === 'boolean') out.empowered = incoming.empowered;
  const shieldEndurance = clampFinite(incoming.shieldEndurance, 0, 500);
  const maxShieldEndurance = clampFinite(incoming.maxShieldEndurance, 1, 500);
  const shieldPowerWindow = clampFinite(incoming.shieldPowerWindow, 0, 2);
  const shieldLockoutTimer = clampFinite(incoming.shieldLockoutTimer, 0, 15);
  const shieldHitFlash = clampFinite(incoming.shieldHitFlash, 0, 5);
  const hurtFlash = clampFinite(incoming.hurtFlash, 0, 5);
  const iframes = clampFinite(incoming.iframes, 0, 10);
  const animTime = clampFinite(incoming.animTime, 0, 1e7);
  const clientSimT = clampFinite(incoming.t, 0, 1e12);
  const snapAck = clampFinite(incoming.sAck, 0, 1e9);
  const forceSeq = clampFinite(incoming.fseq, 0, 1e9);
  if (shieldEndurance !== null) out.shieldEndurance = shieldEndurance;
  if (maxShieldEndurance !== null) out.maxShieldEndurance = maxShieldEndurance;
  if (shieldPowerWindow !== null) out.shieldPowerWindow = shieldPowerWindow;
  if (shieldLockoutTimer !== null) out.shieldLockoutTimer = shieldLockoutTimer;
  if (shieldHitFlash !== null) out.shieldHitFlash = shieldHitFlash;
  if (hurtFlash !== null) out.hurtFlash = hurtFlash;
  if (iframes !== null) out.iframes = iframes;
  if (animTime !== null) out.animTime = animTime;
  if (clientSimT !== null) out.t = Math.round(clientSimT);
  if (snapAck !== null) out.sAck = Math.trunc(snapAck);
  if (forceSeq !== null) out.fseq = Math.trunc(forceSeq);

  if (allowVitals) {
    const hp = clampFinite(incoming.hp, 0, 9999);
    const maxHp = clampFinite(incoming.maxHp, 1, 9999);
    const reviveProgress = clampFinite(incoming.reviveProgress, 0, 1);
    const reviveRescuers = clampFinite(incoming.reviveRescuers, 0, 4);
    if (hp !== null) out.hp = Math.round(hp);
    if (maxHp !== null) out.maxHp = Math.round(maxHp);
    if (typeof incoming.downed === 'boolean') out.downed = incoming.downed;
    if (reviveProgress !== null) out.reviveProgress = reviveProgress;
    if (reviveRescuers !== null) out.reviveRescuers = Math.round(reviveRescuers);
  }
  return out;
}

function sanitizePeerActionPayload(msg, clientId, slot) {
  if (!msg || typeof msg !== 'object' || typeof msg.action !== 'string') return null;
  if (!VALID_PEER_ACTIONS.has(msg.action)) return null;
  const out = {
    type: 'peer_action',
    action: msg.action,
    clientId,
    slot
  };
  const x = clampFinite(msg.x, 0, 1440);
  const y = clampFinite(msg.y, 0, 920);
  const x0 = clampFinite(msg.x0, 0, 1440);
  const y0 = clampFinite(msg.y0, 0, 920);
  const angle = clampFinite(msg.angle, -16, 16);
  const endurance = clampFinite(msg.endurance, 0, 500);
  const stage = clampFinite(msg.stage, 1, 3);
  const ratio = clampFinite(msg.ratio, 0, 1);
  const dist = clampFinite(msg.dist, 60, 400);
  const dur = clampFinite(msg.dur, 0.04, 0.5);
  if (x !== null) out.x = x;
  if (y !== null) out.y = y;
  if (x0 !== null) out.x0 = x0;
  if (y0 !== null) out.y0 = y0;
  if (angle !== null) out.angle = angle;
  if (stage !== null) out.stage = Math.round(stage);
  if (ratio !== null) out.ratio = ratio;
  if (dist !== null) out.dist = Math.round(dist);
  if (dur !== null) out.dur = dur;
  if (msg.facing !== undefined) out.facing = Number(msg.facing) < 0 ? -1 : 1;
  if (msg.flipY !== undefined) out.flipY = Number(msg.flipY) < 0 ? -1 : 1;
  if (typeof msg.power === 'boolean') out.power = msg.power;
  if (typeof msg.empowered === 'boolean') out.empowered = msg.empowered;
  if (endurance !== null) out.endurance = endurance;
  const seq = clampFinite(msg.seq, 0, 1e9);
  const actionTs = clampFinite(msg.t, 0, 1e12);
  const px = clampFinite(msg.px, 0, 1440);
  const py = clampFinite(msg.py, 0, 920);
  if (seq !== null) out.seq = Math.trunc(seq);
  if (actionTs !== null) out.t = Math.round(actionTs);
  if (px !== null) out.px = px;
  if (py !== null) out.py = py;
  if (typeof msg.cpid === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(msg.cpid)) {
    out.cpid = msg.cpid;
  }
  // Guest parry timing: [projectile netId, seconds to contact at press], sanitized.
  if (msg.action === 'shield_start' && Array.isArray(msg.leads)) {
    const leads = [];
    for (const e of msg.leads.slice(0, 16)) {
      if (!Array.isArray(e) || typeof e[0] !== 'string' || e[0].length > 40) continue;
      const lead = clampFinite(e[1], -2, 5);
      if (lead !== null) leads.push([e[0], Math.round(lead * 1000) / 1000]);
    }
    out.leads = leads;
  }
  return out;
}

const leaderboardIpBuckets = new Map();
const lobbyIpBuckets = new Map();
const verifiedDbs = new WeakSet();

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS
    }
  });
}

function checkRateLimitBucket(bucketMap, ip, maxPerMin) {
  const now = Date.now();
  if (bucketMap.size > 512) {
    for (const [k, arr] of bucketMap.entries()) {
      const kept = arr.filter((ts) => now - ts < 60_000);
      if (kept.length === 0) bucketMap.delete(k);
      else bucketMap.set(k, kept);
    }
    while (bucketMap.size > 2048) {
      const oldestKey = bucketMap.keys().next().value;
      if (oldestKey === undefined) break;
      bucketMap.delete(oldestKey);
    }
  }
  const recent = (bucketMap.get(ip) || []).filter((ts) => now - ts < 60_000);
  if (recent.length >= maxPerMin) {
    bucketMap.set(ip, recent);
    return false;
  }
  recent.push(now);
  bucketMap.set(ip, recent);
  return true;
}

function sanitizeCallsign(raw, fallback = 'WANDERER') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[^\w\s.\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 14)
    .trim()
    .toUpperCase();
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeName(raw) {
  if (typeof raw !== 'string') return 'WANDERER';
  const cleaned = raw
    .replace(/[^\w\s.\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16)
    .trim();
  return cleaned.length > 0 ? cleaned.toUpperCase() : 'WANDERER';
}

function generateRoomCode() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i] & 31];
  }
  return code;
}

function normalizeFilter(raw) {
  if (typeof raw !== 'string') return 'all';
  const normalized = raw.trim().toLowerCase();
  return VALID_FILTERS.has(normalized) ? normalized : 'all';
}

function toBoundedInt(val, min, max) {
  if (val === null || val === undefined || typeof val === 'boolean' || typeof val === 'object') {
    return null;
  }
  if (typeof val === 'string' && val.trim() === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  const i = Math.trunc(n);
  if (i < min || i > max) return null;
  return i;
}

function parsePlayersJson(raw) {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.slice(0, 4).map((name) => sanitizeName(name));
      }
    } catch {
      // Fall back to default player list
    }
  }
  return ['WANDERER'];
}

function formatEntry(row) {
  return {
    id: Number(row.id),
    wavesCleared: Number(row.waves_cleared),
    clearTimeMs: Number(row.clear_time_ms),
    kills: Number(row.kills),
    partySize: Number(row.party_size),
    players: parsePlayersJson(row.players_json),
    inputMode: row.input_mode || 'keyboard',
    createdAt: row.created_at
  };
}

async function ensureSchema(db) {
  if (verifiedDbs.has(db)) return;

  const info = await db.prepare('PRAGMA table_info(leaderboard)').all();
  const columns = Array.isArray(info?.results) ? info.results : [];
  if (columns.length > 0 && !columns.some((col) => col.name === 'waves_cleared')) {
    await db.prepare('DROP INDEX IF EXISTS idx_leaderboard_ranking').run();
    await db.prepare('DROP INDEX IF EXISTS idx_leaderboard_level_time').run();
    await db.prepare('DROP TABLE IF EXISTS leaderboard').run();
  }

  await db
    .prepare(`
      CREATE TABLE IF NOT EXISTS leaderboard (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        waves_cleared INTEGER NOT NULL,
        clear_time_ms INTEGER NOT NULL,
        kills INTEGER NOT NULL,
        party_size INTEGER NOT NULL DEFAULT 1,
        players_json TEXT NOT NULL,
        run_token TEXT UNIQUE,
        input_mode TEXT NOT NULL DEFAULT 'keyboard',
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )
    `)
    .run();

  await db
    .prepare(`
      CREATE INDEX IF NOT EXISTS idx_leaderboard_endless_all
        ON leaderboard (waves_cleared DESC, clear_time_ms ASC, kills DESC, id ASC)
    `)
    .run();

  await db
    .prepare(`
      CREATE INDEX IF NOT EXISTS idx_leaderboard_endless_party
        ON leaderboard (party_size, waves_cleared DESC, clear_time_ms ASC, kills DESC, id ASC)
    `)
    .run();

  verifiedDbs.add(db);
}

async function fetchTopEntries(db, filter = 'all', limit = 20) {
  const whereSql =
    filter === 'solo'
      ? 'WHERE party_size = 1'
      : filter === 'coop'
        ? 'WHERE party_size >= 2'
        : '';

  const { results } = await db
    .prepare(
      `SELECT id, waves_cleared, clear_time_ms, kills, party_size, players_json, input_mode, created_at
         FROM leaderboard
         ${whereSql}
        ORDER BY waves_cleared DESC, clear_time_ms ASC, kills DESC, id ASC
        LIMIT ?1`
    )
    .bind(limit)
    .all();

  return (results || []).map(formatEntry);
}

async function computeRank(db, stats, filter = 'all') {
  const partySql =
    filter === 'solo'
      ? 'AND party_size = 1'
      : filter === 'coop'
        ? 'AND party_size >= 2'
        : '';

  const rankRow = await db
    .prepare(
      `SELECT COUNT(*) + 1 AS rank
         FROM leaderboard
        WHERE (
                waves_cleared > ?1
             OR (waves_cleared = ?1 AND clear_time_ms < ?2)
             OR (waves_cleared = ?1 AND clear_time_ms = ?2 AND kills > ?3)
             OR (waves_cleared = ?1 AND clear_time_ms = ?2 AND kills = ?3 AND id < ?4)
              )
          ${partySql}`
    )
    .bind(stats.wavesCleared, stats.clearTimeMs, stats.kills, stats.id)
    .first();

  return Number(rankRow?.rank || 1);
}

async function findByRunToken(db, runToken) {
  if (!runToken) return null;
  const row = await db
    .prepare(
      `SELECT id, waves_cleared, clear_time_ms, kills, party_size
         FROM leaderboard
        WHERE run_token = ?1`
    )
    .bind(runToken)
    .first();

  if (!row) return null;
  return {
    id: Number(row.id),
    wavesCleared: Number(row.waves_cleared),
    clearTimeMs: Number(row.clear_time_ms),
    kills: Number(row.kills),
    partySize: Number(row.party_size)
  };
}

async function buildRankedSubmissionPayload(db, stats, filter, deduplicated) {
  const categoryFilter = stats.partySize === 1 ? 'solo' : 'coop';
  const rankAll = await computeRank(db, stats, 'all');
  const rankCategory = await computeRank(db, stats, categoryFilter);
  const rank =
    filter === 'all'
      ? rankAll
      : filter === categoryFilter
        ? rankCategory
        : await computeRank(db, stats, filter);
  const entries = await fetchTopEntries(db, filter, 20);

  if (deduplicated) {
    return {
      status: 200,
      payload: {
        ok: true,
        deduplicated: true,
        id: stats.id,
        rank,
        rankAll,
        rankCategory,
        filter,
        entries
      }
    };
  }

  return {
    status: 201,
    payload: {
      ok: true,
      id: stats.id,
      rank,
      rankAll,
      rankCategory,
      filter,
      entries
    }
  };
}

async function recordLeaderboardRun(db, params) {
  await ensureSchema(db);

  const wavesCleared = toBoundedInt(params.wavesCleared, 0, 9999);
  const kills = toBoundedInt(params.kills, 0, 999999);
  if (wavesCleared === null || kills === null) {
    return { status: 400, payload: { ok: false, error: 'Invalid run statistics.' } };
  }

  if (wavesCleared === 0 && kills === 0) {
    return { status: 400, payload: { ok: false, error: 'Empty run cannot be recorded.' } };
  }

  // Exact hostile bounds across Waves 1..1500+ (Wave 1 solo = 6 hostiles; min any wave >= 4; max 4P wave <= 34)
  if (wavesCleared === 0 && kills > 36) {
    return { status: 400, payload: { ok: false, error: 'Invalid run statistics.' } };
  }
  const minPlausibleKills = wavesCleared >= 1 ? Math.max(6, wavesCleared * 4 + 2) : 1;
  const maxPlausibleKills = (wavesCleared + 1) * 45;
  if (kills < minPlausibleKills || kills > maxPlausibleKills) {
    return { status: 400, payload: { ok: false, error: 'Invalid run statistics.' } };
  }

  let clearTimeMs = 0;
  if (wavesCleared >= 1) {
    const parsedTime = toBoundedInt(params.clearTimeMs, 1, 86_400_000);
    if (parsedTime === null || parsedTime < wavesCleared * 1800) {
      return { status: 400, payload: { ok: false, error: 'Run duration failed plausibility check.' } };
    }
    clearTimeMs = parsedTime;
  }

  if (params.players !== undefined && params.players !== null && !Array.isArray(params.players)) {
    return { status: 400, payload: { ok: false, error: 'Invalid party size.' } };
  }

  const rawPlayers = Array.isArray(params.players) ? params.players : [params.playerName];
  const partySize = toBoundedInt(params.partySize ?? rawPlayers.length, 1, 4);
  if (partySize === null) {
    return { status: 400, payload: { ok: false, error: 'Invalid party size.' } };
  }

  const players = rawPlayers.slice(0, partySize).map((name) => sanitizeName(name));
  while (players.length < partySize) {
    players.push('WANDERER');
  }
  const playersJson = JSON.stringify(players);

  const runToken =
    typeof params.runToken === 'string' && RUN_TOKEN_REGEX.test(params.runToken.trim())
      ? params.runToken.trim()
      : null;

  const filter = normalizeFilter(params.filter);
  const inputMode = VALID_INPUT_MODES.has(params.inputMode) ? params.inputMode : 'keyboard';

  if (runToken) {
    const existing = await findByRunToken(db, runToken);
    if (existing) {
      return buildRankedSubmissionPayload(db, existing, filter, true);
    }
  }

  let insertedId = 0;
  try {
    const insertRes = await db
      .prepare(
        `INSERT INTO leaderboard
           (waves_cleared, clear_time_ms, kills, party_size, players_json, run_token, input_mode)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
      )
      .bind(wavesCleared, clearTimeMs, kills, partySize, playersJson, runToken, inputMode)
      .run();
    insertedId = Number(insertRes?.meta?.last_row_id || 0);
  } catch (insertErr) {
    if (runToken) {
      const raced = await findByRunToken(db, runToken);
      if (raced) {
        return buildRankedSubmissionPayload(db, raced, filter, true);
      }
    }
    throw insertErr;
  }

  return buildRankedSubmissionPayload(
    db,
    { id: insertedId, wavesCleared, clearTimeMs, kills, partySize },
    filter,
    false
  );
}

export class SanctumLobbyRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.roomCode = '';
    this.phase = 'lobby';
    this.locked = false;
    this.clients = new Map();
    this.slots = [null, null, null, null];
    this.hostClientId = null;
    this.runId = 0;
    this.runSeed = 0;
    this.runToken = '';
    this.runSubmitted = false;
    this.leaderboardResult = null;
    this.lastPartyWipeBroadcast = null;
    this.wipeInFlight = null;
    this.launchPartySize = 1;
    this.launchPlayers = [];
    this.launchSlotToIndex = new Map();
    this.hostInputMode = 'keyboard';
    this.lastWorldSnapshot = null;
    this.lastActivityAt = Date.now();
    this.runStats = {
      waveIndex: 0,
      wavesCleared: 0,
      clearTimeMs: 0,
      kills: 0
    };
  }

  scheduleCleanupAlarm() {
    try {
      if (this.ctx?.storage && typeof this.ctx.storage.setAlarm === 'function') {
        this.ctx.storage.setAlarm(Date.now() + ROOM_ALARM_INTERVAL_MS).catch?.(() => {});
      }
    } catch {
      // Ignore alarm scheduling errors in non-DO test harnesses
    }
  }

  async alarm() {
    const now = Date.now();
    for (const [cid, member] of [...this.clients.entries()]) {
      const lastSeen = member.lastSeenAt || member.joinedAt || now;
      if (now - lastSeen > MEMBER_STALE_TIMEOUT_MS) {
        try {
          member.ws.close(4000, 'PING_TIMEOUT');
        } catch {
          // Ignore close error
        }
        this.handleDisconnect(cid);
      }
    }

    const idleLimit = this.phase === 'playing' ? ROOM_IDLE_TIMEOUT_MS * 2 : ROOM_IDLE_TIMEOUT_MS;
    if (this.clients.size === 0 || now - (this.lastActivityAt || now) > idleLimit) {
      for (const member of this.clients.values()) {
        try {
          member.ws.close(1000, 'ROOM_IDLE_TIMEOUT');
        } catch {
          // Ignore close error
        }
      }
      this.resetIdleRoom();
      return;
    }

    this.scheduleCleanupAlarm();
  }

  resetIdleRoom() {
    this.phase = 'lobby';
    this.locked = false;
    this.clients.clear();
    this.slots = [null, null, null, null];
    this.hostClientId = null;
    this.runSubmitted = false;
    this.leaderboardResult = null;
    this.lastPartyWipeBroadcast = null;
    this.wipeInFlight = null;
    this.lastWorldSnapshot = null;
    this.runStats = {
      waveIndex: 0,
      wavesCleared: 0,
      clearTimeMs: 0,
      kills: 0
    };
  }

  getHostSlot() {
    if (!this.hostClientId) return null;
    const host = this.clients.get(this.hostClientId);
    return host ? host.slot : null;
  }

  getOrderedMembers() {
    const ordered = [];
    for (let s = 0; s < 4; s++) {
      const cid = this.slots[s];
      if (!cid) continue;
      const member = this.clients.get(cid);
      if (member && member.connected) {
        ordered.push(member);
      }
    }
    return ordered;
  }

  findMemberBySlotOrId(slot, clientId) {
    if (typeof clientId === 'string' && this.clients.has(clientId)) {
      return this.clients.get(clientId);
    }
    if (typeof slot === 'number' && slot >= 0 && slot < 4) {
      const cid = this.slots[slot];
      if (cid && this.clients.has(cid)) {
        return this.clients.get(cid);
      }
    }
    return null;
  }

  areAllReady() {
    if (this.clients.size < 1 || this.clients.size > 4) return false;
    for (const member of this.clients.values()) {
      if (!member.ready) return false;
    }
    return true;
  }

  buildRoster() {
    return this.getOrderedMembers().map((member) => ({
      clientId: member.clientId,
      slot: member.slot,
      slotNumber: member.slot + 1,
      callsign: member.callsign,
      palette: member.palette,
      color: member.palette.color,
      paletteId: member.palette.id,
      paletteName: member.palette.name,
      ready: Boolean(member.ready),
      isHost: member.clientId === this.hostClientId,
      pingMs: member.pingMs,
      connected: Boolean(member.connected),
      joinedAt: member.joinedAt,
      hp: member.state.hp,
      maxHp: member.state.maxHp,
      downed: Boolean(member.state.downed),
      reviveProgress: member.state.reviveProgress || 0
    }));
  }

  safeSend(ws, payload) {
    try {
      ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  broadcast(payload, excludeClientId = null) {
    const encoded = typeof payload === 'string' ? payload : JSON.stringify(payload);
    for (const [cid, member] of this.clients.entries()) {
      if (excludeClientId && cid === excludeClientId) continue;
      this.safeSend(member.ws, encoded);
    }
  }

  broadcastRoster() {
    this.broadcast({
      type: 'roster_state',
      roomCode: this.roomCode,
      phase: this.phase,
      locked: this.locked,
      hostClientId: this.hostClientId,
      hostSlot: this.getHostSlot(),
      activePartySize: this.clients.size,
      allReady: this.areAllReady(),
      roster: this.buildRoster()
    });
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/init' && request.method === 'POST') {
      if (this.clients.size > 0 || (this.locked && this.phase === 'playing')) {
        return jsonResponse({ ok: false, occupied: true }, 409);
      }
      let body = {};
      try {
        body = await request.json();
      } catch {
        // Empty init body is allowed
      }
      if (typeof body?.roomCode === 'string') {
        const candidate = body.roomCode.toUpperCase();
        if (ROOM_CODE_REGEX.test(candidate)) {
          this.roomCode = candidate;
        }
      }
      this.resetIdleRoom();
      this.lastActivityAt = Date.now();
      this.scheduleCleanupAlarm();
      return jsonResponse({ ok: true, roomCode: this.roomCode }, 200);
    }

    if (url.pathname === '/info' && request.method === 'GET') {
      const fallbackCode = (url.searchParams.get('roomCode') || '').toUpperCase();
      const roomCode = this.roomCode || (ROOM_CODE_REGEX.test(fallbackCode) ? fallbackCode : '');
      return jsonResponse({
        ok: true,
        roomCode,
        phase: this.phase,
        locked: this.locked,
        playerCount: this.clients.size,
        maxPlayers: 4
      });
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return jsonResponse({ ok: false, error: 'Expected WebSocket upgrade.' }, 426);
    }

    const wsMatch = url.pathname.match(/^\/api\/lobby\/([A-Za-z0-9]{4})\/ws$/);
    if (!this.roomCode && wsMatch) {
      const extracted = wsMatch[1].toUpperCase();
      if (ROOM_CODE_REGEX.test(extracted)) {
        this.roomCode = extracted;
      }
    }

    if (this.phase === 'gameover' && this.clients.size === 0) {
      this.resetIdleRoom();
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    if (this.locked || this.phase === 'playing') {
      this.safeSend(server, {
        type: 'error',
        code: 'ROOM_LOCKED',
        message: 'WAVE ALREADY IN PROGRESS'
      });
      try {
        server.close(4003, 'ROOM_LOCKED');
      } catch {
        // Ignore close error
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    let assignedSlot = -1;
    for (let s = 0; s < 4; s++) {
      if (this.slots[s] === null) {
        assignedSlot = s;
        break;
      }
    }

    if (assignedSlot === -1 || this.clients.size >= 4) {
      this.safeSend(server, {
        type: 'error',
        code: 'ROOM_FULL',
        message: 'SANCTUM PARTY IS FULL (4/4)'
      });
      try {
        server.close(4004, 'ROOM_FULL');
      } catch {
        // Ignore close error
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    const clientId = `p_${crypto.randomUUID().slice(0, 8)}`;
    const initialCallsign = sanitizeCallsign(url.searchParams.get('callsign') || '', 'WANDERER');
    const palette = PLAYER_PALETTES[assignedSlot];

    const now = Date.now();
    this.lastActivityAt = now;
    const member = {
      clientId,
      ws: server,
      slot: assignedSlot,
      callsign: initialCallsign,
      palette,
      ready: false,
      pingMs: null,
      connected: true,
      joinedAt: now,
      lastSeenAt: now,
      rateWindowStart: now,
      rateCount: 0,
      state: {
        x: 720,
        y: 530,
        hp: 100,
        maxHp: 100,
        downed: false,
        reviveProgress: 0
      }
    };

    this.slots[assignedSlot] = clientId;
    this.clients.set(clientId, member);
    if (!this.hostClientId || !this.clients.has(this.hostClientId)) {
      this.hostClientId = clientId;
    }
    this.scheduleCleanupAlarm();

    server.addEventListener('message', (event) => {
      this.handleMessage(clientId, event.data).catch((err) => {
        console.error('SanctumLobbyRoom message error:', err);
      });
    });

    server.addEventListener('close', () => {
      this.handleDisconnect(clientId);
    });

    server.addEventListener('error', () => {
      this.handleDisconnect(clientId);
    });

    this.safeSend(server, {
      type: 'welcome',
      clientId,
      slot: assignedSlot,
      roomCode: this.roomCode,
      isHost: clientId === this.hostClientId,
      hostClientId: this.hostClientId,
      hostSlot: this.getHostSlot(),
      phase: this.phase,
      locked: this.locked,
      palette,
      roster: this.buildRoster()
    });

    this.broadcastRoster();

    return new Response(null, { status: 101, webSocket: client });
  }

  async handleMessage(clientId, rawData) {
    const member = this.clients.get(clientId);
    if (!member || !member.connected) return;

    let text;
    if (typeof rawData === 'string') {
      text = rawData;
    } else if (rawData instanceof ArrayBuffer) {
      text = new TextDecoder().decode(rawData);
    } else if (ArrayBuffer.isView(rawData)) {
      text = new TextDecoder().decode(rawData);
    } else {
      return;
    }

    const isHostSender = clientId === this.hostClientId;
    const maxChars = isHostSender ? MAX_WS_BYTES_HOST : MAX_WS_BYTES_PEER;
    if (text.length > maxChars) return;

    const now = Date.now();
    member.lastSeenAt = now;
    this.lastActivityAt = now;
    if (now - (member.rateWindowStart || 0) >= 1000) {
      member.rateWindowStart = now;
      member.rateCount = 1;
    } else {
      member.rateCount = (member.rateCount || 0) + 1;
      const maxRate = isHostSender ? MAX_WS_MSGS_PER_SEC_HOST : MAX_WS_MSGS_PER_SEC_PEER;
      if (member.rateCount > maxRate * 3) {
        try {
          member.ws.close(4008, 'RATE_LIMIT');
        } catch {
          // Ignore close error
        }
        this.handleDisconnect(clientId);
        return;
      }
      if (member.rateCount > maxRate) return;
    }

    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }

    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'ping': {
        let pingChanged = false;
        const hasReportedPing = typeof msg.pingMs === 'number' && Number.isFinite(msg.pingMs);
        if (hasReportedPing) {
          const clamped = Math.max(0, Math.min(9999, Math.round(msg.pingMs)));
          if (member.pingMs !== clamped) {
            member.pingMs = clamped;
            pingChanged = true;
          }
        }
        this.safeSend(member.ws, {
          type: 'pong',
          clientTs: typeof msg.clientTs === 'number' ? msg.clientTs : Date.now(),
          serverTs: Date.now()
        });
        if (hasReportedPing && typeof member.pingMs === 'number') {
          this.broadcast({
            type: 'ping_update',
            slot: member.slot,
            clientId,
            pingMs: member.pingMs
          });
          if (this.phase === 'lobby' && pingChanged) {
            this.broadcastRoster();
          }
        }
        break;
      }

      case 'set_callsign': {
        member.callsign = sanitizeCallsign(msg.callsign, 'WANDERER');
        if (this.phase === 'playing' && this.launchSlotToIndex.has(member.slot)) {
          const idx = this.launchSlotToIndex.get(member.slot);
          if (idx >= 0 && idx < this.launchPlayers.length) {
            this.launchPlayers[idx] = member.callsign;
          }
        }
        this.broadcastRoster();
        break;
      }

      case 'set_ready':
      case 'toggle_ready': {
        if (this.phase !== 'lobby' && this.phase !== 'gameover') return;
        member.ready = msg.type === 'toggle_ready' ? !member.ready : Boolean(msg.ready);
        this.broadcastRoster();
        break;
      }

      case 'start_run': {
        if (this.phase !== 'lobby' && this.phase !== 'gameover') return;
        if (clientId !== this.hostClientId) {
          this.safeSend(member.ws, {
            type: 'error',
            code: 'NOT_HOST',
            message: 'ONLY HOST CAN LAUNCH WAVE'
          });
          return;
        }
        if (this.clients.size < 1 || this.clients.size > 4 || !this.areAllReady()) {
          this.safeSend(member.ws, {
            type: 'error',
            code: 'NOT_READY',
            message: 'ALL PLAYERS MUST MARK READY'
          });
          return;
        }

        this.runId += 1;
        const randBytes = new Uint32Array(2);
        crypto.getRandomValues(randBytes);
        this.runSeed = (randBytes[0] >>> 0) || 1;
        const seedHex = (randBytes[1] >>> 0).toString(16).padStart(8, '0');
        this.runToken = `snc_${this.roomCode}_${this.runId}_${seedHex}`;

        this.phase = 'playing';
        this.locked = true;
        this.runSubmitted = false;
        this.leaderboardResult = null;
        this.lastPartyWipeBroadcast = null;
        this.wipeInFlight = null;
        this.lastWorldSnapshot = null;
        this.runStats = {
          waveIndex: 0,
          wavesCleared: 0,
          clearTimeMs: 0,
          kills: 0
        };
        this.hostInputMode = VALID_INPUT_MODES.has(msg.inputMode) ? msg.inputMode : 'keyboard';

        const orderedMembers = this.getOrderedMembers();
        this.launchPartySize = orderedMembers.length;
        this.launchPlayers = [];
        this.launchSlotToIndex.clear();

        orderedMembers.forEach((m, idx) => {
          this.launchPlayers.push(m.callsign);
          this.launchSlotToIndex.set(m.slot, idx);
          m.state = {
            x: 720,
            y: 530,
            hp: 100,
            maxHp: 100,
            downed: false,
            reviveProgress: 0
          };
        });

        this.broadcast({
          type: 'run_started',
          roomCode: this.roomCode,
          runId: this.runId,
          runSeed: this.runSeed,
          runToken: this.runToken,
          partySize: this.launchPartySize,
          activePartySize: this.clients.size,
          hostClientId: this.hostClientId,
          hostSlot: this.getHostSlot(),
          roster: this.buildRoster()
        });
        break;
      }

      case 'player_state': {
        if (this.phase !== 'playing') return;
        const isHost = clientId === this.hostClientId;
        const sanitized = sanitizeInboundPlayerState(msg.state, member.slot, isHost);
        if (!sanitized) return;

        for (const [key, val] of Object.entries(sanitized)) {
          if (key !== 'slot') {
            member.state[key] = val;
          }
        }

        this.broadcast(
          {
            type: 'peer_state',
            clientId,
            slot: member.slot,
            seq: typeof msg.seq === 'number' && Number.isFinite(msg.seq) ? Math.trunc(msg.seq) : 0,
            state: sanitized
          },
          clientId
        );
        break;
      }

      case 'player_action': {
        if (this.phase !== 'playing') return;
        const cleanAction = sanitizePeerActionPayload(msg, clientId, member.slot);
        if (!cleanAction) return;
        this.broadcast(cleanAction, clientId);
        break;
      }

      case 'world_snapshot': {
        if (this.phase !== 'playing' || clientId !== this.hostClientId) return;
        const snap = msg.snapshot && typeof msg.snapshot === 'object' ? msg.snapshot : null;
        if (snap && (!snap.delta || !this.lastWorldSnapshot)) {
          this.lastWorldSnapshot = snap;
        }

        if (snap) {
          if (typeof snap.waveIndex === 'number' && Number.isFinite(snap.waveIndex)) {
            this.runStats.waveIndex = Math.max(0, Math.trunc(snap.waveIndex));
          }
          if (typeof snap.wavesCleared === 'number' && Number.isFinite(snap.wavesCleared)) {
            this.runStats.wavesCleared = Math.max(this.runStats.wavesCleared, Math.trunc(snap.wavesCleared));
          }
          const snapClearTime = snap.clearTimeMs ?? snap.lastWaveClearTimeMs;
          if (typeof snapClearTime === 'number' && Number.isFinite(snapClearTime)) {
            this.runStats.clearTimeMs = Math.max(this.runStats.clearTimeMs, Math.trunc(snapClearTime));
          }
          if (typeof snap.kills === 'number' && Number.isFinite(snap.kills)) {
            this.runStats.kills = Math.max(this.runStats.kills, Math.trunc(snap.kills));
          }

          if (Array.isArray(snap.players)) {
            for (const pSnap of snap.players) {
              if (!pSnap || typeof pSnap !== 'object') continue;
              const target = this.findMemberBySlotOrId(pSnap.slot, pSnap.clientId);
              if (!target) continue;
              if (typeof pSnap.x === 'number' && Number.isFinite(pSnap.x)) target.state.x = pSnap.x;
              if (typeof pSnap.y === 'number' && Number.isFinite(pSnap.y)) target.state.y = pSnap.y;
              if (typeof pSnap.hp === 'number' && Number.isFinite(pSnap.hp)) target.state.hp = pSnap.hp;
              if (typeof pSnap.maxHp === 'number' && Number.isFinite(pSnap.maxHp)) {
                target.state.maxHp = pSnap.maxHp;
              }
              if (typeof pSnap.downed === 'boolean') target.state.downed = pSnap.downed;
              if (typeof pSnap.reviveProgress === 'number' && Number.isFinite(pSnap.reviveProgress)) {
                target.state.reviveProgress = pSnap.reviveProgress;
              }
            }
          }
        }

        this.broadcast(
          {
            type: 'world_snapshot',
            hostClientId: this.hostClientId,
            hostSlot: member.slot,
            seq: typeof msg.seq === 'number' ? msg.seq : 0,
            snapshot: snap
          },
          clientId
        );
        break;
      }

      case 'combat_event': {
        if (this.phase !== 'playing') return;
        if (typeof msg.kind !== 'string' || msg.kind.length === 0 || msg.kind.length > 40) return;

        const isHost = clientId === this.hostClientId;
        if (!isHost) {
          // Non-host peers may ONLY send lag-compensated claims directly to Host!
          if (HOST_AUTHORITATIVE_COMBAT_KINDS.has(msg.kind) || !PEER_CLAIM_COMBAT_KINDS.has(msg.kind)) {
            return;
          }
        }

        const outbound = { ...msg };
        if (!isHost) {
          outbound.toHostOnly = true;
        }
        if (outbound.kind === 'parry_obs') {
          // Guest-observed parry timing: projectile id + whole frames between press and displayed contact.
          if (isHost || typeof outbound.id !== 'string' || outbound.id.length === 0 || outbound.id.length > 40) return;
          const fbc = outbound.framesBeforeContact;
          if (typeof fbc !== 'number' || !Number.isInteger(fbc) || fbc < -120 || fbc > 120) return;
          for (const k of Object.keys(outbound)) if (!['type', 'kind', 'id', 'framesBeforeContact', 'toHostOnly'].includes(k)) delete outbound[k];
        }

        if (outbound.kind === 'popup') {
          const popupCandidate =
            typeof outbound.popupText === 'string'
              ? outbound.popupText
              : typeof outbound.text === 'string'
                ? outbound.text
                : '';
          if (!ARENA_POPUP_REGEX.test(popupCandidate)) {
            return;
          }
        } else {
          if (typeof outbound.popupText === 'string' && !ARENA_POPUP_REGEX.test(outbound.popupText)) {
            delete outbound.popupText;
          }
          if (
            outbound.popup &&
            typeof outbound.popup === 'object' &&
            typeof outbound.popup.text === 'string' &&
            !ARENA_POPUP_REGEX.test(outbound.popup.text)
          ) {
            delete outbound.popup;
          }
          if (Array.isArray(outbound.popups)) {
            outbound.popups = outbound.popups.filter(
              (p) => p && typeof p.text === 'string' && ARENA_POPUP_REGEX.test(p.text)
            );
          }
        }

        const target = this.findMemberBySlotOrId(
          outbound.targetSlot ?? outbound.slot,
          outbound.targetClientId ?? outbound.playerId
        );

        if (outbound.kind === 'player_damaged' && target) {
          if (typeof outbound.hp === 'number' && Number.isFinite(outbound.hp)) {
            target.state.hp = outbound.hp;
          }
          if (typeof outbound.maxHp === 'number' && Number.isFinite(outbound.maxHp)) {
            target.state.maxHp = outbound.maxHp;
          }
          if (typeof outbound.downed === 'boolean') {
            target.state.downed = outbound.downed;
          }
        } else if (outbound.kind === 'player_downed' && target) {
          target.state.hp = 0;
          target.state.downed = true;
          target.state.reviveProgress = 0;
        } else if (outbound.kind === 'player_revived' && target) {
          target.state.downed = false;
          target.state.reviveProgress = 0;
          target.state.hp =
            typeof outbound.hp === 'number' && Number.isFinite(outbound.hp)
              ? outbound.hp
              : Math.max(1, Math.round((target.state.maxHp || 100) * 0.5));
        } else if (outbound.kind === 'pickup_collected' && target) {
          if (typeof outbound.hp === 'number' && Number.isFinite(outbound.hp)) {
            target.state.hp = outbound.hp;
          }
          if (typeof outbound.maxHp === 'number' && Number.isFinite(outbound.maxHp)) {
            target.state.maxHp = outbound.maxHp;
          }
        } else if (outbound.kind === 'wave_clear') {
          if (typeof outbound.wavesCleared === 'number' && Number.isFinite(outbound.wavesCleared)) {
            this.runStats.wavesCleared = Math.max(
              this.runStats.wavesCleared,
              Math.trunc(outbound.wavesCleared)
            );
          }
          if (typeof outbound.clearTimeMs === 'number' && Number.isFinite(outbound.clearTimeMs)) {
            this.runStats.clearTimeMs = Math.max(
              this.runStats.clearTimeMs,
              Math.trunc(outbound.clearTimeMs)
            );
          }
          if (typeof outbound.kills === 'number' && Number.isFinite(outbound.kills)) {
            this.runStats.kills = Math.max(this.runStats.kills, Math.trunc(outbound.kills));
          }
          if (Array.isArray(outbound.players)) {
            for (const pSnap of outbound.players) {
              if (!pSnap || typeof pSnap !== 'object') continue;
              const mTarget = this.findMemberBySlotOrId(pSnap.slot, pSnap.clientId);
              if (!mTarget) continue;
              if (typeof pSnap.x === 'number' && Number.isFinite(pSnap.x)) mTarget.state.x = pSnap.x;
              if (typeof pSnap.y === 'number' && Number.isFinite(pSnap.y)) mTarget.state.y = pSnap.y;
              if (typeof pSnap.hp === 'number' && Number.isFinite(pSnap.hp)) mTarget.state.hp = pSnap.hp;
              if (typeof pSnap.maxHp === 'number' && Number.isFinite(pSnap.maxHp)) {
                mTarget.state.maxHp = pSnap.maxHp;
              }
              if (typeof pSnap.downed === 'boolean') {
                mTarget.state.downed = pSnap.downed;
                if (!pSnap.downed) mTarget.state.reviveProgress = 0;
              }
            }
          }
        }

        const relayPayload = {
          ...outbound,
          type: 'combat_event',
          senderId: clientId,
          senderSlot: member.slot
        };

        if (outbound.toHostOnly) {
          if (this.hostClientId && this.hostClientId !== clientId) {
            const hostMember = this.clients.get(this.hostClientId);
            if (hostMember) {
              this.safeSend(hostMember.ws, relayPayload);
            }
          }
        } else {
          this.broadcast(relayPayload, clientId);
        }
        break;
      }

      case 'party_wipe': {
        if (this.phase === 'gameover' && this.lastPartyWipeBroadcast) {
          this.safeSend(member.ws, this.lastPartyWipeBroadcast);
          return;
        }
        if (clientId !== this.hostClientId) return;
        await this.handleAtomicPartyWipe(msg);
        break;
      }

      case 'return_to_lobby': {
        if (this.phase === 'gameover' || (this.phase === 'playing' && clientId === this.hostClientId)) {
          this.phase = 'lobby';
          this.locked = false;
          this.lastWorldSnapshot = null;
          this.lastPartyWipeBroadcast = null;
          this.wipeInFlight = null;

          for (const m of this.clients.values()) {
            m.ready = false;
            m.state = {
              x: 720,
              y: 530,
              hp: 100,
              maxHp: 100,
              downed: false,
              reviveProgress: 0
            };
          }

          this.broadcast({
            type: 'returned_to_lobby',
            roomCode: this.roomCode,
            hostClientId: this.hostClientId,
            hostSlot: this.getHostSlot(),
            roster: this.buildRoster()
          });
          this.broadcastRoster();
        }
        break;
      }

      default:
        break;
    }
  }

  async handleAtomicPartyWipe(msg) {
    if (this.phase === 'gameover' && this.lastPartyWipeBroadcast) {
      return this.lastPartyWipeBroadcast;
    }
    if (this.wipeInFlight) {
      return this.wipeInFlight;
    }

    this.wipeInFlight = (async () => {
      this.phase = 'gameover';

      const wavesCleared = Math.max(
        0,
        Math.trunc(Number(msg?.wavesCleared ?? this.runStats.wavesCleared) || 0)
      );
      const kills = Math.max(
        0,
        Math.trunc(Number(msg?.kills ?? this.runStats.kills) || 0)
      );
      const rawClearTime = Math.max(
        0,
        Math.trunc(Number(msg?.clearTimeMs ?? this.runStats.clearTimeMs) || 0)
      );
      const clearTimeMs = wavesCleared >= 1 ? rawClearTime : 0;

      this.runStats.wavesCleared = wavesCleared;
      this.runStats.kills = kills;
      this.runStats.clearTimeMs = clearTimeMs;

      const partySize = this.launchPartySize || Math.max(1, this.clients.size);
      const players =
        Array.isArray(this.launchPlayers) && this.launchPlayers.length > 0
          ? [...this.launchPlayers]
          : this.getOrderedMembers().map((m) => m.callsign);
      const inputMode = VALID_INPUT_MODES.has(msg?.inputMode) ? msg.inputMode : this.hostInputMode;

      if (!this.runSubmitted && !msg?.debugRun && (wavesCleared > 0 || kills > 0) && this.env?.DB) {
        this.runSubmitted = true;
        try {
          await ensureSchema(this.env.DB);
          const res = await recordLeaderboardRun(this.env.DB, {
            wavesCleared,
            clearTimeMs,
            kills,
            partySize,
            players,
            runToken: this.runToken,
            filter: partySize >= 2 ? 'coop' : 'solo',
            inputMode
          });
          if (res.payload?.ok) {
            this.leaderboardResult = {
              ok: true,
              id: res.payload.id,
              rank: res.payload.rank,
              rankAll: res.payload.rankAll,
              rankCategory: res.payload.rankCategory,
              deduplicated: Boolean(res.payload.deduplicated)
            };
          }
        } catch (err) {
          console.error('DO atomic party_wipe D1 error:', err);
        }
      }

      const wipeMsg = {
        type: 'party_wipe',
        roomCode: this.roomCode,
        runId: this.runId,
        runToken: this.runToken,
        wavesCleared,
        clearTimeMs,
        kills,
        partySize,
        players,
        leaderboard: this.leaderboardResult
      };

      this.lastPartyWipeBroadcast = wipeMsg;
      this.broadcast(wipeMsg);
      return wipeMsg;
    })();

    try {
      return await this.wipeInFlight;
    } finally {
      this.wipeInFlight = null;
    }
  }

  handleDisconnect(clientId) {
    const member = this.clients.get(clientId);
    if (!member) return;

    member.connected = false;
    this.clients.delete(clientId);
    if (this.slots[member.slot] === clientId) {
      this.slots[member.slot] = null;
    }

    if (this.clients.size === 0) {
      this.resetIdleRoom();
      return;
    }

    const wasHost = this.hostClientId === clientId;
    if (wasHost) {
      const remaining = this.getOrderedMembers();
      this.hostClientId = remaining.length > 0 ? remaining[0].clientId : null;
    }

    if (this.lastWorldSnapshot && Array.isArray(this.lastWorldSnapshot.players)) {
      this.lastWorldSnapshot = {
        ...this.lastWorldSnapshot,
        players: this.lastWorldSnapshot.players.filter(
          (p) => p && p.slot !== member.slot && p.clientId !== clientId
        )
      };
    }

    this.broadcast({
      type: 'player_left',
      clientId,
      slot: member.slot,
      callsign: member.callsign,
      activePartySize: this.clients.size,
      hostClientId: this.hostClientId,
      hostSlot: this.getHostSlot(),
      roster: this.buildRoster()
    });

    if (wasHost) {
      this.broadcast({
        type: 'host_handover',
        roomCode: this.roomCode,
        previousHostId: clientId,
        previousHostSlot: member.slot,
        newHostId: this.hostClientId,
        newHostSlot: this.getHostSlot(),
        activePartySize: this.clients.size,
        lastWorldSnapshot: this.lastWorldSnapshot,
        runStats: { ...this.runStats },
        roster: this.buildRoster()
      });
    }

    this.broadcastRoster();

    if (this.phase === 'playing' && this.clients.size > 0) {
      let allRemainingDowned = true;
      for (const m of this.clients.values()) {
        if (!m.state?.downed) {
          allRemainingDowned = false;
          break;
        }
      }
      if (allRemainingDowned) {
        this.handleAtomicPartyWipe({
          wavesCleared: this.runStats.wavesCleared,
          clearTimeMs: this.runStats.clearTimeMs,
          kills: this.runStats.kills
        }).catch((err) => {
          console.error('Disconnect auto party_wipe error:', err);
        });
      }
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (!url.pathname.startsWith('/api/')) {
      if (env?.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Not Found', { status: 404, headers: SECURITY_HEADERS });
    }

    if (url.pathname === '/api/lobby/create' || url.pathname.startsWith('/api/lobby/')) {
      if (!env?.LOBBY_ROOMS) {
        return jsonResponse({ ok: false, error: 'Lobby room service unavailable.' }, 503);
      }

      if (url.pathname === '/api/lobby/create') {
        if (request.method !== 'POST') {
          return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405);
        }

        const ip = request.headers.get('CF-Connecting-IP') || 'local';
        if (!checkRateLimitBucket(lobbyIpBuckets, ip, 40)) {
          return jsonResponse({ ok: false, error: 'Too many lobby requests. Wait a moment.' }, 429);
        }

        const rawBody = await request.text();
        if (new TextEncoder().encode(rawBody).byteLength > 2048) {
          return jsonResponse({ ok: false, error: 'Payload too large.' }, 413);
        }

        let requestedCallsign = '';
        if (rawBody.trim().length > 0) {
          let parsed;
          try {
            parsed = JSON.parse(rawBody);
          } catch {
            return jsonResponse({ ok: false, error: 'Invalid JSON.' }, 400);
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return jsonResponse({ ok: false, error: 'Invalid JSON.' }, 400);
          }
          if (typeof parsed.callsign === 'string') {
            requestedCallsign = sanitizeCallsign(parsed.callsign, 'WANDERER');
          }
        }

        for (let attempt = 0; attempt < 10; attempt++) {
          const code = generateRoomCode();
          const stub = env.LOBBY_ROOMS.get(env.LOBBY_ROOMS.idFromName(code));
          const initRes = await stub.fetch('https://lobby.internal/init', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              roomCode: code,
              callsign: requestedCallsign || undefined
            })
          });

          if (initRes.ok) {
            return jsonResponse(
              {
                ok: true,
                roomCode: code,
                wsPath: `/api/lobby/${code}/ws`
              },
              201
            );
          }

          if (initRes.status !== 409) {
            let errBody = null;
            try {
              errBody = await initRes.json();
            } catch {
              // ignore
            }
            if (!errBody?.occupied) break;
          }
        }

        return jsonResponse({ ok: false, error: 'Unable to allocate an available room code.' }, 503);
      }

      const lobbyWsMatch = url.pathname.match(/^\/api\/lobby\/([^/]+)\/ws$/);
      if (lobbyWsMatch) {
        const code = lobbyWsMatch[1].toUpperCase();
        if (!ROOM_CODE_REGEX.test(code)) {
          return jsonResponse({ ok: false, error: 'Invalid room code.' }, 400);
        }
        if (request.method !== 'GET') {
          return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405);
        }
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
          return jsonResponse({ ok: false, error: 'Expected WebSocket upgrade.' }, 426);
        }
        const stub = env.LOBBY_ROOMS.get(env.LOBBY_ROOMS.idFromName(code));
        return stub.fetch(request);
      }

      const lobbyInfoMatch = url.pathname.match(/^\/api\/lobby\/([^/]+)$/);
      if (lobbyInfoMatch) {
        const code = lobbyInfoMatch[1].toUpperCase();
        if (!ROOM_CODE_REGEX.test(code)) {
          return jsonResponse({ ok: false, error: 'Invalid room code.' }, 400);
        }
        if (request.method !== 'GET') {
          return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405);
        }
        const stub = env.LOBBY_ROOMS.get(env.LOBBY_ROOMS.idFromName(code));
        return stub.fetch(`https://lobby.internal/info?roomCode=${code}`);
      }

      return jsonResponse({ ok: false, error: 'Not found.' }, 404);
    }

    if (!env?.DB) {
      return jsonResponse({ ok: false, error: 'Leaderboard database binding unavailable.' }, 503);
    }

    if (url.pathname === '/api/leaderboard') {
      try {
        await ensureSchema(env.DB);

        if (request.method === 'GET') {
          const filter = normalizeFilter(url.searchParams.get('filter'));
          const rawLimit = url.searchParams.get('limit');
          const parsedLimit = rawLimit !== null && rawLimit.trim() !== '' ? Number(rawLimit) : 20;
          const limit = Number.isFinite(parsedLimit)
            ? Math.min(50, Math.max(1, Math.trunc(parsedLimit)))
            : 20;
          const entries = await fetchTopEntries(env.DB, filter, limit);
          return jsonResponse({ ok: true, filter, entries }, 200);
        }

        if (request.method === 'POST') {
          const ip = request.headers.get('CF-Connecting-IP') || 'local';
          if (!checkRateLimitBucket(leaderboardIpBuckets, ip, 10)) {
            return jsonResponse({ ok: false, error: 'Too many submissions. Wait a moment.' }, 429);
          }

          const ct = request.headers.get('Content-Type') || '';
          if (!ct.toLowerCase().includes('application/json')) {
            return jsonResponse({ ok: false, error: 'Expected application/json.' }, 415);
          }

          const rawText = await request.text();
          if (new TextEncoder().encode(rawText).byteLength > 2048) {
            return jsonResponse({ ok: false, error: 'Payload too large.' }, 413);
          }

          let body;
          try {
            body = JSON.parse(rawText);
          } catch {
            return jsonResponse({ ok: false, error: 'Invalid JSON.' }, 400);
          }

          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            return jsonResponse({ ok: false, error: 'Invalid JSON.' }, 400);
          }

          const result = await recordLeaderboardRun(env.DB, {
            ...body,
            filter: body.filter ?? url.searchParams.get('filter')
          });
          return jsonResponse(result.payload, result.status);
        }

        return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405);
      } catch (err) {
        console.error('Leaderboard D1 error:', err);
        return jsonResponse({ ok: false, error: 'Internal leaderboard error.' }, 500);
      }
    }

    return jsonResponse({ ok: false, error: 'Not found.' }, 404);
  }
};
