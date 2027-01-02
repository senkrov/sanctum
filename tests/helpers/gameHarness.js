/* ============================================================================
 * Read-only test harness for loading Sanctum's browser-oriented public/game.js
 * and headless public/{enemies,waves,projectiles}.js inside Node / Vitest
 * without modifying any file under public/.
 * ============================================================================ */

import { clearPlayerStatusEffects } from '../../public/projectiles.js';
import { applyArenaLayoutForWave } from '../../public/waves.js';

function createClassList() {
  const set = new Set();
  return {
    add(...names) {
      for (const n of names) if (n) set.add(String(n));
    },
    remove(...names) {
      for (const n of names) set.delete(String(n));
    },
    toggle(name, force) {
      const key = String(name);
      if (force === undefined) {
        if (set.has(key)) {
          set.delete(key);
          return false;
        }
        set.add(key);
        return true;
      }
      if (force) {
        set.add(key);
        return true;
      }
      set.delete(key);
      return false;
    },
    contains(name) {
      return set.has(String(name));
    },
    toString() {
      return Array.from(set).join(' ');
    }
  };
}

function createStyleObj() {
  const map = new Map();
  return new Proxy(
    {
      setProperty(k, v) {
        map.set(String(k), String(v));
      },
      getPropertyValue(k) {
        return map.get(String(k)) || '';
      },
      removeProperty(k) {
        map.delete(String(k));
      }
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return map.get(String(prop)) ?? '';
      },
      set(target, prop, value) {
        if (prop in target) {
          target[prop] = value;
        } else {
          map.set(String(prop), String(value));
        }
        return true;
      }
    }
  );
}

function createStub2DContext(canvas) {
  let lineDash = [];
  const gradientStub = () => ({ addColorStop() {} });
  return {
    canvas,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: false,
    shadowBlur: 0,
    shadowColor: 'transparent',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save() {},
    restore() {},
    scale() {},
    rotate() {},
    translate() {},
    transform() {},
    setTransform() {},
    resetTransform() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    arcTo() {},
    ellipse() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    rect() {},
    roundRect() {},
    fill() {},
    stroke() {},
    clip() {},
    fillText() {},
    strokeText() {},
    measureText(text) {
      return { width: String(text || '').length * 8 };
    },
    drawImage() {},
    createLinearGradient: gradientStub,
    createRadialGradient: gradientStub,
    createPattern() {
      return {};
    },
    setLineDash(arr) {
      lineDash = Array.isArray(arr) ? [...arr] : [];
    },
    getLineDash() {
      return [...lineDash];
    },
    createImageData(w, h) {
      const iw = Math.max(1, Math.trunc(w || 1));
      const ih = Math.max(1, Math.trunc(h || 1));
      return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
    },
    getImageData(x, y, w, h) {
      const iw = Math.max(1, Math.trunc(w || 1));
      const ih = Math.max(1, Math.trunc(h || 1));
      return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
    },
    putImageData() {}
  };
}

class StubElement {
  constructor(tagName = 'div', id = '') {
    this.tagName = String(tagName).toUpperCase();
    this.nodeName = this.tagName;
    this.id = id;
    this.className = '';
    this.classList = createClassList();
    this.style = createStyleObj();
    this.dataset = Object.create(null);
    this._attrs = new Map();
    this._listeners = new Map();
    this.children = [];
    this.parentNode = null;
    this.textContent = '';
    this.innerHTML = '';
    this.value = '';
    this.disabled = false;
    this.hidden = false;
    this.width = 1280;
    this.height = 720;
    this.offsetWidth = 1280;
    this.offsetHeight = 720;
    this.clientWidth = 1280;
    this.clientHeight = 720;
    this._ctx2d = null;
  }

  getContext(kind) {
    if (kind === '2d') {
      if (!this._ctx2d) this._ctx2d = createStub2DContext(this);
      return this._ctx2d;
    }
    // Returning null for webgl/webgl2 makes game.js cleanly use its 2D fallback path.
    return null;
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  dispatchEvent() {
    return true;
  }

  setAttribute(k, v) {
    this._attrs.set(String(k), String(v));
  }

  getAttribute(k) {
    return this._attrs.has(String(k)) ? this._attrs.get(String(k)) : null;
  }

  removeAttribute(k) {
    this._attrs.delete(String(k));
  }

  hasAttribute(k) {
    return this._attrs.has(String(k));
  }

  appendChild(child) {
    if (child && typeof child === 'object') {
      child.parentNode = this;
      this.children.push(child);
    }
    return child;
  }

  append(...nodes) {
    for (const n of nodes) this.appendChild(n);
  }

  prepend(...nodes) {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (n && typeof n === 'object') {
        n.parentNode = this;
        this.children.unshift(n);
      }
    }
  }

  remove() {
    if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
      this.parentNode.removeChild(this);
    }
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    if (child && typeof child === 'object') child.parentNode = null;
    return child;
  }

  insertBefore(child) {
    return this.appendChild(child);
  }

  replaceChildren(...nodes) {
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }

  querySelector() {
    return new StubElement('div');
  }

  querySelectorAll() {
    return [];
  }

  closest() {
    return null;
  }

  contains() {
    return false;
  }

  focus() {}
  blur() {}
  click() {}

  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      right: this.width || 1280,
      bottom: this.height || 720,
      width: this.width || 1280,
      height: this.height || 720,
      x: 0,
      y: 0
    };
  }
}

let cachedRuntimePromise = null;

function installBrowserStubs() {
  if (globalThis.__SANCTUM_TEST_STUBS_INSTALLED__) return;
  globalThis.__SANCTUM_TEST_STUBS_INSTALLED__ = true;

  const storageMap = new Map();
  const localStorageStub = {
    getItem(k) {
      return storageMap.has(String(k)) ? storageMap.get(String(k)) : null;
    },
    setItem(k, v) {
      storageMap.set(String(k), String(v));
    },
    removeItem(k) {
      storageMap.delete(String(k));
    },
    clear() {
      storageMap.clear();
    }
  };

  const elementsById = new Map();
  const getOrCreateEl = (id) => {
    const key = String(id || '');
    if (!elementsById.has(key)) {
      const tag = key.includes('canvas') ? 'canvas' : 'div';
      const el = new StubElement(tag, key);
      if (tag === 'canvas') {
        el.width = 1280;
        el.height = 720;
      }
      elementsById.set(key, el);
    }
    return elementsById.get(key);
  };

  const docListeners = new Map();
  const documentStub = {
    documentElement: new StubElement('html'),
    body: new StubElement('body'),
    head: new StubElement('head'),
    activeElement: null,
    hidden: false,
    visibilityState: 'visible',
    fullscreenElement: null,
    fullscreenEnabled: false,
    getElementById(id) {
      return getOrCreateEl(id);
    },
    querySelector(sel) {
      return getOrCreateEl(`qs:${sel}`);
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      return new StubElement(tag);
    },
    createElementNS(_ns, tag) {
      return new StubElement(tag);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text || '') };
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    execCommand() {
      return false;
    }
  };

  const winListeners = new Map();
  let rafId = 0;
  const rafStub = () => ++rafId;
  const cancelRafStub = () => {};

  const locationStub = {
    href: 'http://127.0.0.1/',
    origin: 'http://127.0.0.1',
    protocol: 'http:',
    host: '127.0.0.1',
    hostname: '127.0.0.1',
    port: '',
    pathname: '/',
    search: '',
    hash: ''
  };

  const getComputedStyleStub = () => ({
    paddingTop: '8px',
    paddingRight: '8px',
    paddingBottom: '8px',
    paddingLeft: '8px',
    getPropertyValue() {
      return '';
    }
  });

  const windowStub = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    location: locationStub,
    getComputedStyle: getComputedStyleStub,
    history: {
      replaceState() {},
      pushState() {}
    },
    localStorage: localStorageStub,
    document: documentStub,
    crypto: globalThis.crypto,
    performance: globalThis.performance,
    visualViewport: {
      width: 1280,
      height: 720,
      offsetTop: 0,
      offsetLeft: 0,
      scale: 1,
      addEventListener() {},
      removeEventListener() {}
    },
    matchMedia() {
      return {
        matches: false,
        media: '',
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {}
      };
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    requestAnimationFrame: rafStub,
    cancelAnimationFrame: cancelRafStub,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    AudioContext: undefined,
    webkitAudioContext: undefined,
    ontouchstart: undefined
  };
  windowStub.window = windowStub;
  windowStub.self = windowStub;
  windowStub.globalThis = windowStub;

  class StubImage {
    constructor() {
      this.width = 256;
      this.height = 832;
      this.complete = false;
      this.onload = null;
      this.onerror = null;
      this._src = '';
    }
    set src(val) {
      this._src = String(val || '');
      // Keep pending intentionally: pure-logic tests do not read PNG assets from disk.
    }
    get src() {
      return this._src;
    }
  }

  globalThis.window = windowStub;
  globalThis.document = documentStub;
  globalThis.localStorage = localStorageStub;
  globalThis.location = locationStub;
  globalThis.getComputedStyle = getComputedStyleStub;
  globalThis.Image = StubImage;
  globalThis.HTMLElement = StubElement;
  globalThis.HTMLCanvasElement = StubElement;
  globalThis.requestAnimationFrame = rafStub;
  globalThis.cancelAnimationFrame = cancelRafStub;
}

/**
 * Dynamically imports public/game.js read-only once per test worker and returns
 * the live runtime API exposed on window.__SANCTUM__.
 */
export async function loadGameRuntime() {
  if (!cachedRuntimePromise) {
    installBrowserStubs();
    cachedRuntimePromise = import('../../public/game.js').then(() => {
      const api = globalThis.window?.__SANCTUM__;
      if (!api) {
        throw new Error('public/game.js did not expose window.__SANCTUM__');
      }
      return api;
    });
  }
  return cachedRuntimePromise;
}

/**
 * Resets window.__SANCTUM__ into a clean, deterministic solo playing sandbox
 * with zero enemies, zero projectiles, and a fresh full-HP player.
 */
export function resetPlayState(S, opts = {}) {
  const px = opts.playerX ?? 720;
  const py = opts.playerY ?? 460;

  S.net.active = false;
  S.net.isHost = false;
  S.net.roster = [];
  S.net.slot = 0;

  S.ARENA.w = 1440;
  S.ARENA.h = 920;
  S.ARENA.wallPad = 56;
  S.ARENA.pillars = Array.isArray(opts.pillars) ? opts.pillars.map((p) => ({ ...p })) : [];

  const st = S.state;
  st.mode = 'playing';
  st.partySize = opts.partySize ?? 1;
  st.sandboxEmptyHold = opts.sandboxEmptyHold !== false;
  st.projGalleryMode = false;
  st.time = opts.time ?? 10;
  st.runElapsedMs = 0;
  st.hitstop = 0;
  st.shake = 0;
  st.shakeX = 0;
  st.shakeY = 0;
  st.deathPendingTimer = 0;
  st.waveIndex = opts.waveIndex ?? 0;
  st.waveClock = 0;
  st.waveClearDelay = 0;
  st.waveClearedAwarded = false;
  st.parriesLanded = 0;
  st.kills = 0;
  st.pendingGroups = [];
  st.spawnRifts = [];
  st.enemies = [];
  st.pickups = [];
  st.projectiles = [];
  st.projDecals = [];
  st.mortars = [];
  st.hazardZones = [];
  st.enemyArenaEffects = [];
  st.miasmaWaves = [];
  st.slashArcs = [];
  st.iaijutsuTrails = [];
  st.cutStreaks = [];
  st.shockwaves = [];
  st.afterImages = [];
  st.blinkTrails = [];
  st.particles = [];
  st.floatingTexts = [];
  st.immunePings = [];
  st.parryHitLog = [];
  st._bossDropWaveLedger = null;

  const pl = S.player;
  pl.slot = 0;
  pl.connected = true;
  pl.x = px;
  pl.y = py;
  pl.vx = 0;
  pl.vy = 0;
  pl.moveVelX = 0;
  pl.moveVelY = 0;
  pl.aimAngle = 0;
  pl.lastMoveAngle = 0;
  pl.facing = 1;
  pl.maxHp = opts.maxHp ?? 100;
  pl.hp = opts.hp ?? pl.maxHp;
  pl.hpTrail = pl.hp;
  pl.downed = false;
  pl.reviveProgress = 0;
  pl.reviveRescuers = 0;
  pl.dashStamina = pl.maxDash ?? 3;
  pl.dashTimer = 0;
  pl.dashPostGrace = 0;
  pl.iframes = 0;
  pl.hurtFlash = 0;
  pl.empowered = false;
  pl.attackState = 'none';
  pl.attackKind = 'none';
  pl.comboStep = 0;
  pl.comboStage = 1;
  pl.comboResetTimer = 0;
  pl.stateTimer = 0;
  pl.postSlashTimer = 0;
  pl.shieldEndurance = opts.shieldEndurance ?? 100;
  pl.maxShieldEndurance = opts.maxShieldEndurance ?? 100;
  pl.shieldActive = false;
  pl.shieldHoldElapsed = 0;
  pl.shieldPowerWindow = 0;
  pl.shieldRegenDelay = 0;
  pl.shieldLockoutTimer = 0;
  pl.shieldRepressCooldown = 0;
  pl.shieldHitFlash = 0;
  pl.parryDeflectGrace = 0;
  pl.parryAttemptOpen = false;
  pl.parryRecovery = 0;
  pl.parryFlash = 0;
  pl.parryOpenedAt = -1;
  pl.parryAllowBonus = 0;
  pl._stamPreDrain = 0;
  pl._stamPreDrainAt = -1;
  clearPlayerStatusEffects(pl);

  st.players = [pl];

  for (const k of Object.keys(S.input.keys)) {
    delete S.input.keys[k];
  }
  S.input.slashHeld = false;
  S.input.shieldHeld = false;
  S.input.slashTouchId = null;
  S.input.parryTouchId = null;
  S.input.dashTouchId = null;
  S.input.slashQueued = 0;
  S.input.freshSlashQueued = 0;
  S.input.shieldPressQueued = 0;
  S.input.dashQueued = 0;
  S.input.slashHoldTime = 0;
  S.input.iaijutsuArmed = false;
  S.input.slashReleaseQueued = false;

  return { state: st, player: pl, input: S.input, arena: S.ARENA };
}

/**
 * Pure headless context builder for direct public/enemies.js & public/waves.js
 * unit tests that do not need public/game.js.
 */
export function createHeadlessEnemyEnv(opts = {}) {
  const waveNumber = opts.waveNumber ?? 1;
  const partySize = opts.partySize ?? 1;
  const arena = { w: 1440, h: 920, wallPad: 56, pillars: [] };
  applyArenaLayoutForWave(arena, [], waveNumber);
  if (Array.isArray(opts.pillars)) {
    arena.pillars = opts.pillars.map((p) => ({ ...p }));
  }

  const players = [];
  for (let i = 0; i < partySize; i++) {
    players.push({
      id: `p${i + 1}`,
      slot: i,
      connected: true,
      x: 720 + i * 40,
      y: 520,
      vx: 0,
      vy: 0,
      moveVelX: 0,
      moveVelY: 0,
      radius: 14,
      bulletRadius: 9,
      hp: opts.hp ?? 100,
      maxHp: opts.maxHp ?? 100,
      hpTrail: opts.hp ?? 100,
      downed: false,
      iframes: 0,
      hurtFlash: 0,
      dashTimer: 0,
      shieldActive: false,
      shieldEndurance: 100,
      maxShieldEndurance: 100,
      shieldPowerWindow: 0,
      shieldLockoutTimer: 0,
      parryDeflectGrace: 0,
      empowered: false,
      slowTimer: 0,
      slowMaxTimer: 0,
      slowMult: 1.0,
      poisonTimer: 0,
      poisonMaxTimer: 0,
      poisonTickAccum: 0,
      damageTakenTotal: 0
    });
  }

  const state = {
    time: 0,
    waveIndex: Math.max(0, waveNumber - 1),
    partySize,
    kills: 0,
    players,
    enemies: [],
    spawnRifts: [],
    pickups: [],
    projectiles: [],
    mortars: [],
    hazardZones: [],
    shockwaves: [],
    blinkTrails: [],
    slashArcs: [],
    particles: [],
    floatingTexts: [],
    immunePings: [],
    enemyArenaEffects: [],
    miasmaWaves: []
  };

  return {
    arena,
    state,
    players,
    player: players[0],
    ctx: { arena, state }
  };
}
