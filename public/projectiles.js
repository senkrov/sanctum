/* ============================================================================
 * SANCTUM — Crisp Pixel-Art Projectile & Mortar Renderer + Trail/Decal Cache
 * Zero-dependency Vanilla ES Module (public/projectiles.js)
 *
 * Palette-limited Gothic pixel art matching public/assets/sprites.png:
 * - Dark outlines (#09070b) for floor readability
 * - Integer pixel scale, pre-rendered offscreen canvases per DPR bucket
 * - No radial gradients, no blur, no soft glows
 * ============================================================================ */

import { PLAYER_PALETTES } from './net.js';

const TAU = Math.PI * 2;
const DIR_BUCKETS = 16;
export const MAX_PROJ_DECALS = 24;
const MAX_TRAIL_POINTS = 4;

// Base gritty Gothic palettes aligned with sprites.png's 22-color sheet
const PALETTES = {
  crimson: {
    out: '#09070b',
    deep: '#3a060e',
    dark: '#700a18',
    mid: '#b81226',
    hi: '#f22038',
    core: '#ffe6ea',
    spark: '#f22038'
  },
  heavy: {
    out: '#09070b',
    deep: '#44181c',
    dark: '#7d4416',
    mid: '#e86830',
    hi: '#f4cc7a',
    core: '#fff4d6',
    spark: '#ffd69c'
  },
  violet: {
    out: '#09070b',
    deep: '#240c3d',
    dark: '#51278f',
    mid: '#8d54d9',
    hi: '#c79bff',
    core: '#f8f4f4',
    spark: '#c79bff'
  },
  wraith: {
    out: '#09070b',
    deep: '#1d1921',
    dark: '#585058',
    mid: '#a89cb8',
    hi: '#d0c8cc',
    core: '#e6fcff',
    spark: '#c79bff'
  },
  steel: {
    out: '#09070b',
    deep: '#1d1921',
    dark: '#585058',
    mid: '#8a8086',
    hi: '#d0c8cc',
    core: '#f8f4f4',
    spark: '#ffd69c'
  },
  ember: {
    out: '#09070b',
    deep: '#3a060e',
    dark: '#700a18',
    mid: '#e86830',
    hi: '#ffd69c',
    core: '#f8f4f4',
    spark: '#e86830'
  }
};

const playerPalettes = PLAYER_PALETTES.map((pal, s) => ({
  out: '#09070b',
  deep: pal.cloakDeep,
  dark: pal.cloakShadow,
  mid: pal.cloakMid,
  hi: pal.color,
  core: s === 0 ? '#e6fcff' : '#f8f4f4',
  spark: pal.color
}));
const playerPaletteEntries = playerPalettes.map((pal, s) => ({ key: 'pl_' + s, pal }));
const paletteEntries = Object.fromEntries(Object.entries(PALETTES).map(([key, pal]) => [key, { key, pal }]));

function getPaletteForProjectile(p) {
  if (p.deflected || p.friendly) {
    const slot = p.ownerSlot ?? p.attacker?.slot ?? 0;
    return playerPaletteEntries[((Math.trunc(Number(slot) || 0) % 4) + 4) % 4];
  }
  if (p.unblockable || p.tier === 'lethal') {
    return paletteEntries.violet;
  }
  const style = resolveProjectileStyle(p);
  if (style === 'homing_hex') return paletteEntries.violet;
  if (style === 'wraith_shard') return paletteEntries.wraith;
  if (style === 'ember_cluster') return paletteEntries.ember;
  if (style === 'glaive_lance') return paletteEntries.violet;
  if (p.tier === 'heavy') return paletteEntries.heavy;
  return paletteEntries.crimson;
}

export function resolveProjectileStyle(p) {
  if (p.subKind) {
    if (SPRITE_DEFS[p.subKind]) return p.subKind;
    if (p.subKind === 'inquisitor_bolt') return 'crossbow_bolt';
  }
  if (p.kind === 'crimson_wave') return 'crimson_wave';
  if (p.kind === 'glaive_lance') return 'glaive_lance';
  if (p.kind === 'boss_wave') return 'boss_crescent';
  const ownerType = p.owner?.type || '';
  if (ownerType === 'acolyte') return 'blood_bolt';
  if (ownerType === 'chanter') return 'hex_sigil';
  if (ownerType === 'wraith') return 'wraith_shard';
  if (ownerType === 'censer') return 'ember_cluster';
  if (ownerType === 'crossbow' || ownerType === 'midboss_inquisitor') return 'crossbow_bolt';
  if (p.owner?.isBoss || ownerType.startsWith('boss_') || ownerType.startsWith('midboss_')) {
    return 'boss_orb';
  }
  return 'blood_bolt';
}

export function getProjectileSparkColor(p) {
  return getPaletteForProjectile(p).pal.spark;
}

// Logical pixel art builders: each draws on a small (w x h) grid with px(x,y,w,h,c)
// Oriented pointing RIGHT (+X) for directional projectiles.
const SPRITE_DEFS = {
  // Compact, dense pixel "blood bolt" (11x7) replacing giant spiky orbs
  blood_bolt: {
    w: 11,
    h: 7,
    rotatable: true,
    draw(px, pal, f) {
      px(2, 1, 6, 5, pal.out);
      px(1, 2, 9, 3, pal.out);
      px(0, 3, 11, 1, pal.out);
      px(1, 3, 2, 1, pal.mid);
      px(3, 2, 5, 3, pal.mid);
      px(4, 2, 4, 3, pal.hi);
      if (f === 0) {
        px(5, 3, 4, 1, pal.core);
        px(8, 3, 2, 1, pal.hi);
      } else {
        px(6, 3, 3, 1, pal.core);
        px(4, 3, 1, 1, pal.core);
      }
    }
  },

  // Rotating occult hex sigil / rune (11x11) for Chanter / Archon / Prior
  hex_sigil: {
    w: 11,
    h: 11,
    rotatable: false,
    draw(px, pal, f) {
      if (f === 0) {
        px(4, 0, 3, 11, pal.out);
        px(0, 4, 11, 3, pal.out);
        px(2, 2, 7, 7, pal.out);
        px(5, 1, 1, 9, pal.hi);
        px(1, 5, 9, 1, pal.hi);
        px(3, 3, 5, 5, pal.dark);
        px(4, 4, 3, 3, pal.mid);
        px(5, 5, 1, 1, pal.core);
        px(5, 1, 1, 1, pal.core);
        px(5, 9, 1, 1, pal.core);
        px(1, 5, 1, 1, pal.core);
        px(9, 5, 1, 1, pal.core);
      } else {
        px(2, 2, 7, 7, pal.out);
        px(1, 1, 3, 3, pal.out);
        px(7, 1, 3, 3, pal.out);
        px(1, 7, 3, 3, pal.out);
        px(7, 7, 3, 3, pal.out);
        px(3, 3, 5, 5, pal.dark);
        px(2, 2, 2, 2, pal.hi);
        px(7, 2, 2, 2, pal.hi);
        px(2, 7, 2, 2, pal.hi);
        px(7, 7, 2, 2, pal.hi);
        px(4, 4, 3, 3, pal.hi);
        px(5, 5, 1, 1, pal.core);
      }
    }
  },

  // Slow homing hex (11x11) — pulsing violet-crimson occult eye rune
  homing_hex: {
    w: 11,
    h: 11,
    rotatable: false,
    draw(px, pal, f) {
      px(3, 0, 5, 11, pal.out);
      px(0, 3, 11, 5, pal.out);
      px(1, 1, 9, 9, pal.out);
      px(4, 1, 3, 1, pal.mid);
      px(4, 9, 3, 1, pal.mid);
      px(1, 4, 1, 3, pal.mid);
      px(9, 4, 1, 3, pal.mid);
      px(2, 2, 7, 7, pal.deep);
      if (f === 0) {
        px(3, 3, 5, 5, pal.mid);
        px(4, 4, 3, 3, pal.hi);
        px(5, 4, 1, 3, pal.core);
      } else {
        px(3, 4, 5, 3, pal.hi);
        px(4, 3, 3, 5, pal.hi);
        px(4, 5, 3, 1, pal.core);
        px(2, 2, 1, 1, pal.hi);
        px(8, 2, 1, 1, pal.hi);
        px(2, 8, 1, 1, pal.hi);
        px(8, 8, 1, 1, pal.hi);
      }
    }
  },

  // Thin steel crossbow bolt with bright fletching pixels (15x5)
  crossbow_bolt: {
    w: 15,
    h: 5,
    rotatable: true,
    draw(px, pal, f) {
      px(0, 1, 14, 3, pal.out);
      px(1, 0, 3, 5, pal.out);
      px(10, 0, 4, 5, pal.out);
      px(13, 2, 2, 1, pal.out);
      px(1, 1, 2, 1, pal.hi);
      px(1, 3, 2, 1, pal.hi);
      px(2, 2, 2, 1, pal.mid);
      px(4, 2, 7, 1, '#8a8086');
      px(6, 2, 4, 1, '#d0c8cc');
      px(11, 1, 2, 3, pal.hi);
      px(12, 2, 2, 1, f === 0 ? '#f8f4f4' : pal.core);
    }
  },

  // Wispy spectral wraith shard (13x6)
  wraith_shard: {
    w: 13,
    h: 6,
    rotatable: true,
    draw(px, pal, f) {
      px(2, 1, 9, 4, pal.out);
      px(0, 2, 13, 2, pal.out);
      px(1, f === 0 ? 2 : 3, 2, 1, pal.hi);
      px(3, 2, 3, 2, pal.mid);
      px(6, 1, 4, 4, pal.hi);
      px(7, 2, 4, 2, pal.core);
      px(11, 2, 1, 2, pal.core);
    }
  },

  // Wall-bouncing jagged metallic ricochet shard (10x10)
  ricochet_shard: {
    w: 10,
    h: 10,
    rotatable: false,
    draw(px, pal, f) {
      if (f === 0) {
        px(3, 0, 4, 10, pal.out);
        px(0, 3, 10, 4, pal.out);
        px(2, 2, 6, 6, pal.out);
        px(4, 1, 2, 8, '#d0c8cc');
        px(1, 4, 8, 2, '#d0c8cc');
        px(4, 1, 1, 2, '#f8f4f4');
        px(7, 4, 2, 1, '#f8f4f4');
        px(3, 3, 4, 4, pal.mid);
        px(4, 4, 2, 2, pal.hi);
      } else {
        px(1, 1, 8, 8, pal.out);
        px(0, 2, 10, 6, pal.out);
        px(2, 0, 6, 10, pal.out);
        px(2, 2, 2, 2, '#f8f4f4');
        px(6, 2, 2, 2, '#d0c8cc');
        px(2, 6, 2, 2, '#d0c8cc');
        px(6, 6, 2, 2, '#f8f4f4');
        px(3, 3, 4, 4, pal.hi);
        px(4, 4, 2, 2, pal.core);
      }
    }
  },

  // Flickering ember cluster (10x10) for Censer
  ember_cluster: {
    w: 10,
    h: 10,
    rotatable: false,
    draw(px, pal, f) {
      px(2, 2, 6, 6, pal.out);
      px(1, 3, 4, 4, pal.out);
      px(5, 1, 4, 4, pal.out);
      px(5, 5, 4, 4, pal.out);
      if (f === 0) {
        px(2, 4, 2, 2, pal.mid);
        px(6, 2, 2, 2, pal.hi);
        px(6, 6, 2, 2, pal.mid);
        px(3, 3, 4, 4, pal.mid);
        px(4, 4, 2, 2, pal.hi);
        px(5, 4, 1, 1, pal.core);
      } else {
        px(2, 4, 2, 2, pal.hi);
        px(6, 2, 2, 2, pal.mid);
        px(6, 6, 2, 2, pal.hi);
        px(3, 3, 4, 4, pal.hi);
        px(4, 4, 2, 2, pal.core);
        px(2, 2, 1, 1, pal.hi);
      }
    }
  },

  // Lancer dusk-pike spearhead (16x7)
  glaive_lance: {
    w: 16,
    h: 7,
    rotatable: true,
    draw(px, pal, f) {
      px(0, 2, 15, 3, pal.out);
      px(7, 1, 6, 5, pal.out);
      px(8, 0, 3, 7, pal.out);
      px(1, 3, 8, 1, pal.dark);
      px(3, 3, 5, 1, pal.mid);
      px(9, 1, 2, 5, pal.mid);
      px(10, 2, 4, 3, pal.hi);
      px(12, 3, 3, 1, f === 0 ? pal.core : '#f8f4f4');
      px(9, 1, 1, 1, pal.core);
      px(9, 5, 1, 1, pal.core);
    }
  },

  // Boss/Warden sharp crescent shockwave blade (15x17)
  boss_crescent: {
    w: 15,
    h: 17,
    rotatable: true,
    draw(px, pal, f) {
      const rows = [
        [2, 5], [4, 8], [6, 10], [7, 11], [8, 12], [9, 13],
        [10, 14], [10, 14], [10, 14], [10, 14], [10, 14],
        [9, 13], [8, 12], [7, 11], [6, 10], [4, 8], [2, 5]
      ];
      for (let y = 0; y < rows.length; y++) {
        const [x0, x1] = rows[y];
        px(Math.max(0, x0 - 1), y, x1 - x0 + 2, 1, pal.out);
      }
      for (let y = 1; y < rows.length - 1; y++) {
        const [x0, x1] = rows[y];
        px(x0, y, Math.max(1, x1 - x0), 1, pal.dark);
        if (x1 - x0 >= 2) px(x0 + 1, y, x1 - x0 - 1, 1, pal.mid);
        px(x1 - 2, y, 2, 1, pal.hi);
        if (y >= 3 && y <= 13) {
          px(x1 - 1, y, 1, 1, f === 0 || y % 2 === 0 ? pal.core : pal.hi);
        }
      }
    }
  },

  // Larger faceted Warden/Boss core, with four short angular teeth
  boss_orb: {
    w: 15,
    h: 15,
    rotatable: false,
    draw(px, pal, f) {
      for (let y = 1; y <= 13; y++) {
        for (let x = 1; x <= 13; x++) {
          const ax = Math.abs(x - 7);
          const ay = Math.abs(y - 7);
          if (ax <= 5 && ay <= 5 && ax + ay <= 8) {
            let col = pal.hi;
            if (ax + ay >= 7 || ax === 5 || ay === 5) col = x + y > 14 ? pal.mid : pal.hi;
            if (ax + ay <= 4) col = pal.hi;
            if ((f === 0 && ax <= 1 && ay <= 1) || (f === 1 && ax + ay <= 2)) col = pal.core;
            px(x, y, 1, 1, col);
          }
        }
      }
      px(6, 1, 3, 1, pal.hi);
      px(6, 13, 3, 1, pal.mid);
      px(1, 6, 1, 3, pal.hi);
      px(13, 6, 1, 3, pal.mid);
    }
  },

  // Player parry wave (15x19) — crisp pixel crescent in player's slot color
  crimson_wave: {
    w: 15,
    h: 19,
    rotatable: true,
    draw(px, pal, f) {
      const rows = [
        [2, 5], [4, 8], [6, 10], [7, 11], [8, 12], [9, 13],
        [10, 14], [10, 14], [10, 14], [10, 14], [10, 14], [10, 14], [10, 14],
        [9, 13], [8, 12], [7, 11], [6, 10], [4, 8], [2, 5]
      ];
      for (let y = 0; y < rows.length; y++) {
        const [x0, x1] = rows[y];
        px(Math.max(0, x0 - 1), y, x1 - x0 + 2, 1, pal.out);
      }
      for (let y = 1; y < rows.length - 1; y++) {
        const [x0, x1] = rows[y];
        px(x0, y, Math.max(1, x1 - x0), 1, pal.mid);
        px(x1 - 2, y, 2, 1, pal.hi);
        if (y >= 3 && y <= 15) {
          px(x1 - 1, y, 1, 1, f === 0 ? pal.core : '#f8f4f4');
        }
      }
    }
  },

  // Bomber lit-fuse iron bomb (13x14)
  lit_bomb: {
    w: 13,
    h: 14,
    rotatable: false,
    draw(px, _pal, f) {
      if (f === 0) {
        px(7, 0, 3, 3, '#09070b');
        px(8, 1, 1, 1, '#f8f4f4');
        px(7, 0, 1, 1, '#ffd69c');
        px(9, 1, 1, 1, '#e86830');
      } else {
        px(6, 0, 4, 3, '#09070b');
        px(7, 1, 2, 1, '#ffd69c');
        px(8, 0, 1, 1, '#f8f4f4');
        px(9, 2, 1, 1, '#e86830');
      }
      px(6, 2, 2, 2, '#c4b2ac');
      px(4, 3, 5, 2, '#09070b');
      px(5, 4, 3, 1, '#585058');
      px(2, 5, 9, 8, '#09070b');
      px(1, 6, 11, 6, '#09070b');
      px(3, 5, 7, 8, '#1d1921');
      px(2, 6, 9, 6, '#1d1921');
      px(3, 6, 6, 5, '#342e36');
      px(2, 8, 9, 2, '#700a18');
      px(3, 8, 6, 2, '#b81226');
      px(4, 8, 2, 1, '#f22038');
      px(3, 6, 2, 2, '#8a8086');
      px(3, 6, 1, 1, '#d0c8cc');
    }
  },

  // Censer lobbed ember mortar (11x11)
  censer_ember: {
    w: 11,
    h: 11,
    rotatable: false,
    draw(px, _pal, f) {
      px(2, 1, 7, 9, '#09070b');
      px(1, 2, 9, 7, '#09070b');
      px(2, 2, 7, 7, '#700a18');
      px(3, 2, 5, 7, '#b81226');
      px(2, 3, 7, 5, '#e86830');
      if (f === 0) {
        px(3, 3, 5, 5, '#ffd69c');
        px(4, 4, 3, 3, '#f8f4f4');
        px(1, 1, 2, 2, '#e86830');
      } else {
        px(4, 3, 3, 5, '#ffd69c');
        px(3, 4, 5, 3, '#ffd69c');
        px(5, 5, 1, 1, '#f8f4f4');
        px(8, 1, 2, 2, '#ffd69c');
      }
    }
  }
};

// Archon and Prior sigils share the chanter rune shape but are larger.
SPRITE_DEFS.boss_hex_sigil = {
  w: 14,
  h: 14,
  rotatable: false,
  draw(px, pal, f) {
    const src = [];
    SPRITE_DEFS.hex_sigil.draw((x, y, w, h, c) => {
      for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) src.push([i, j, c]);
    }, pal, f);
    for (const [x, y, c] of src) {
      const x0 = Math.floor(x * 14 / 11), x1 = Math.floor((x + 1) * 14 / 11);
      const y0 = Math.floor(y * 14 / 11), y1 = Math.floor((y + 1) * 14 / 11);
      px(x0, y0, x1 - x0, y1 - y0, c);
    }
  }
};

// Offscreen canvas cache keyed by: style|palKey|frame|dirBucket|dprScale
const spriteCache = new Map();
let cachedDpr = 1;

function makeOffscreen(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function setProjectileCacheDpr(dpr) {
  const snapped = Math.max(1, Math.min(3, Math.round(dpr || 1)));
  if (snapped !== cachedDpr) {
    cachedDpr = snapped;
    spriteCache.clear();
    ringCache.clear();
  }
}

const PROJECTILE_PIXEL_SCALE = 4;
const COLOR_CACHE = new Map();
function rgb(hex) {
  let c = COLOR_CACHE.get(hex);
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    COLOR_CACHE.set(hex, c);
  }
  return c;
}

function getCachedSprite(style, palKey, pal, frame, dirBucket) {
  const def = SPRITE_DEFS[style] || SPRITE_DEFS.blood_bolt;
  const bucket = def.rotatable ? ((dirBucket % DIR_BUCKETS) + DIR_BUCKETS) % DIR_BUCKETS : 0;
  const key = style + '|' + palKey + '|' + frame + '|' + bucket + '|' + cachedDpr;
  const hit = spriteCache.get(key);
  if (hit) return hit;

  const base = makeOffscreen(def.w, def.h);
  const bctx = base.getContext('2d');
  def.draw((x, y, w, h, color) => {
    bctx.fillStyle = color;
    bctx.fillRect(x, y, w, h);
  }, pal, frame);
  const data = bctx.getImageData(0, 0, def.w, def.h).data;

  // Keep only the colored body; rebuild a clean one-art-pixel outline after rotation.
  const body = new Uint8Array(def.w * def.h);
  for (let y = 0; y < def.h; y++) {
    for (let x = 0; x < def.w; x++) {
      const i = (y * def.w + x) * 4;
      const isOutline = data[i] === 9 && data[i + 1] === 7 && data[i + 2] === 11;
      if (data[i + 3] > 0 && !isOutline) {
        body[y * def.w + x] = 1;
      }
    }
  }

  let lw, lh, grid;
  if (def.rotatable && bucket !== 0) {
    let side = Math.ceil(Math.hypot(def.w, def.h)) + 4;
    if ((side % 2) === 0) side++;
    lw = lh = side;
    grid = new Int16Array(lw * lh).fill(-1);
    const angle = (bucket / DIR_BUCKETS) * TAU;
    const co = Math.cos(angle), si = Math.sin(angle);
    for (let y = 0; y < lh; y++) {
      for (let x = 0; x < lw; x++) {
        const dx = x + 0.5 - lw / 2;
        const dy = y + 0.5 - lh / 2;
        const sx = Math.floor(dx * co + dy * si + def.w / 2);
        const sy = Math.floor(-dx * si + dy * co + def.h / 2);
        if (sx >= 0 && sy >= 0 && sx < def.w && sy < def.h && body[sy * def.w + sx]) {
          grid[y * lw + x] = sy * def.w + sx;
        }
      }
    }

    // Trace thin shafts directly so diagonal bolts remain continuous.
    if (style === 'crossbow_bolt' || style === 'glaive_lance') {
      const row = style === 'crossbow_bolt' ? 2 : 3;
      let prev = null;
      for (let sx = 0; sx < def.w; sx++) {
        const src = row * def.w + sx;
        if (!body[src]) { prev = null; continue; }
        const dx = sx + 0.5 - def.w / 2;
        const dy = row + 0.5 - def.h / 2;
        const x = Math.floor(dx * co - dy * si + lw / 2);
        const y = Math.floor(dx * si + dy * co + lh / 2);
        const from = prev || [x, y];
        const steps = Math.max(Math.abs(x - from[0]), Math.abs(y - from[1]), 1);
        for (let k = 0; k <= steps; k++) {
          const ix = Math.round(from[0] + (x - from[0]) * k / steps);
          const iy = Math.round(from[1] + (y - from[1]) * k / steps);
          if (ix >= 1 && iy >= 1 && ix < lw - 1 && iy < lh - 1 && grid[iy * lw + ix] < 0) {
            grid[iy * lw + ix] = src;
          }
        }
        prev = [x, y];
      }
    }
  } else {
    // Preserve the original center so the sprite stays aligned with its hitbox.
    const padTopLeft = 1;
    lw = def.w + 2;
    lh = def.h + 2;
    grid = new Int16Array(lw * lh).fill(-1);
    for (let y = 0; y < def.h; y++) {
      for (let x = 0; x < def.w; x++) {
        if (body[y * def.w + x]) grid[(y + padTopLeft) * lw + x + padTopLeft] = y * def.w + x;
      }
    }
  }

  const logical = makeOffscreen(lw, lh);
  const lctx = logical.getContext('2d');
  const img = lctx.createImageData(lw, lh);
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      const idx = y * lw + x;
      const src = grid[idx];
      let color = null;
      if (src >= 0) {
        color = [data[src * 4], data[src * 4 + 1], data[src * 4 + 2]];
      } else {
        for (let oy = -1; oy <= 1 && !color; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (Math.abs(ox) + Math.abs(oy) !== 1) continue;
            const nx = x + ox, ny = y + oy;
            if (nx >= 0 && ny >= 0 && nx < lw && ny < lh && grid[ny * lw + nx] >= 0) {
              color = rgb('#09070b');
              break;
            }
          }
        }
      }
      if (color) {
        img.data[idx * 4] = color[0];
        img.data[idx * 4 + 1] = color[1];
        img.data[idx * 4 + 2] = color[2];
        img.data[idx * 4 + 3] = 255;
      }
    }
  }
  lctx.putImageData(img, 0, 0);

  // Trim unused padding and retain the offset from the projectile center.
  let ax0 = lw, ay0 = lh, ax1 = -1, ay1 = -1;
  for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
    if (img.data[(y * lw + x) * 4 + 3]) {
      ax0 = Math.min(ax0, x); ax1 = Math.max(ax1, x);
      ay0 = Math.min(ay0, y); ay1 = Math.max(ay1, y);
    }
  }
  const tw = Math.max(1, ax1 - ax0 + 1);
  const th = Math.max(1, ay1 - ay0 + 1);

  // The player parry wave was previously 2.7 world units per art pixel.
  const worldScale = style === 'crimson_wave' ? 5 : PROJECTILE_PIXEL_SCALE;
  const out = makeOffscreen(tw * worldScale * cachedDpr, th * worldScale * cachedDpr);
  const octx = out.getContext('2d');
  octx.imageSmoothingEnabled = false;
  octx.drawImage(logical, ax0, ay0, tw, th, 0, 0, out.width, out.height);

  const entry = {
    canvas: out,
    drawW: tw * worldScale,
    drawH: th * worldScale,
    offsetX: (ax0 - lw / 2) * worldScale,
    offsetY: (ay0 - lh / 2) * worldScale
  };
  spriteCache.set(key, entry);
  return entry;
}

function drawCached(ctx, spr, x, y) {
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(spr.canvas, Math.round(x + spr.offsetX), Math.round(y + spr.offsetY), spr.drawW, spr.drawH);
}

// --------------------------------------------------------------------------
// Short Pixel Trails (capped to 4 points, crisp integer rects, zero blur)
// --------------------------------------------------------------------------
export function updateProjectileTrail(p, dt) {
  if (!p._trail) {
    p._trail = [];
    p._trailTimer = 0;
  }
  p._trailTimer -= dt;
  if (p._trailTimer <= 0) {
    p._trailTimer = 0.032;
    p._trail.push({ x: Math.round(p.x), y: Math.round(p.y) });
    if (p._trail.length > MAX_TRAIL_POINTS) {
      p._trail.shift();
    }
  }
}

export function drawProjectileSprite(ctx, p, time) {
  const style = resolveProjectileStyle(p);
  const { key: palKey, pal } = getPaletteForProjectile(p);
  const animHz = style === 'homing_hex' || style === 'ember_cluster' ? 10 : 12;
  const frame = Math.floor(time * animHz) % 2;

  // Short, crisp pixel trail; older points are smaller and more transparent.
  if (p._trail && p._trail.length > 0) {
    const len = p._trail.length;
    for (let i = 0; i < len; i++) {
      const pt = p._trail[i];
      const frac = (i + 1) / (len + 1);
      const sz = frac > 0.45 ? 8 : 4;
      const half = sz >> 1;
      ctx.globalAlpha = 0.34 + frac * 0.56;
      ctx.fillStyle = pal.out;
      ctx.fillRect(pt.x - half - 4, pt.y - half - 4, sz + 8, sz + 8);
      ctx.fillStyle = pal.hi;
      ctx.fillRect(pt.x - half, pt.y - half, sz, sz);
      if (i === len - 1) {
        ctx.fillStyle = pal.core;
        ctx.fillRect(pt.x - 2, pt.y - 2, 4, 4);
      }
    }
    ctx.globalAlpha = 1;
  }

  const ang = Math.atan2(p.vy || 0, p.vx || 1);
  const dirBucket = Math.round((((ang % TAU) + TAU) % TAU) / TAU * DIR_BUCKETS) % DIR_BUCKETS;
  const spr = getCachedSprite(style, palKey, pal, frame, dirBucket);
  drawCached(ctx, spr, p.x, p.y);
}

export function drawMortarSprite(ctx, m, time) {
  const style = m.mortarKind === 'censer_ember' ? 'censer_ember' : 'lit_bomb';
  const frame = Math.floor(time * 12) % 2;
  const spr = getCachedSprite(style, style, PALETTES.ember, frame, 0);
  drawCached(ctx, spr, m.x, m.y - (m.z || 0));
}

// --------------------------------------------------------------------------
// Crisp Pixel Blast-Radius Telegraph for Bombs & Lobbed Embers
// --------------------------------------------------------------------------
const ringCache = new Map();

function getRingCanvas(radius, color, kind) {
  const key = radius + '|' + color + '|' + kind + '|' + cachedDpr;
  let hit = ringCache.get(key);
  if (hit) return hit;
  if (ringCache.size >= 160) ringCache.clear();

  const unit = 4;
  const cells = Math.ceil(radius / unit) + 2;
  const size = cells * 2 + 1;
  const c = makeOffscreen(size * unit * cachedDpr, size * unit * cachedDpr);
  const g = c.getContext('2d');
  const scale = unit * cachedDpr;
  const cell = (x, y) => g.fillRect((x + cells) * scale, (y + cells) * scale, scale, scale);

  if (kind === 'fill') {
    // Sparse, flat pixel dither instead of a smooth translucent disc.
    g.fillStyle = color;
    for (let y = -cells; y <= cells; y++) {
      for (let x = -cells; x <= cells; x++) {
        if ((x + y) % 4 === 0 && (x - y) % 4 === 0 && Math.hypot(x, y) * unit < radius - unit) {
          cell(x, y);
        }
      }
    }
  } else {
    const count = Math.max(8, Math.round((TAU * radius) / (unit * 2.5)));
    const points = new Map();
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU;
      const x = Math.round(Math.cos(a) * radius / unit);
      const y = Math.round(Math.sin(a) * radius / unit);
      points.set(x + ',' + y, [x, y]);
    }
    if (kind === 'outer') {
      g.fillStyle = '#09070b';
      for (const [x, y] of points.values()) {
        cell(x - 1, y); cell(x + 1, y); cell(x, y - 1); cell(x, y + 1);
      }
    }
    g.fillStyle = color;
    for (const [x, y] of points.values()) cell(x, y);
  }
  hit = { canvas: c, size: size * unit, center: (cells + 0.5) * unit };
  ringCache.set(key, hit);
  return hit;
}

function blitRing(ctx, x, y, ring) {
  ctx.drawImage(ring.canvas, Math.round(x) - ring.center, Math.round(y) - ring.center, ring.size, ring.size);
}

export function drawPixelMortarTelegraph(ctx, m) {
  const t = Math.max(0, Math.min(1, Math.max(0, m.elapsed) / Math.max(0.05, m.duration)));
  const tx = Math.round(m.targetX);
  const ty = Math.round(m.targetY);
  const r = Math.round(m.blastRadius);
  const isEmber = m.mortarKind === 'censer_ember';
  const edgeCol = isEmber ? '#e86830' : '#f4cc7a';
  const innerCol = isEmber ? '#ffd69c' : '#f22038';

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = isEmber ? 0.16 : 0.18;
  blitRing(ctx, tx, ty, getRingCanvas(r, edgeCol, 'fill'));
  ctx.globalAlpha = 1;

  blitRing(ctx, tx, ty, getRingCanvas(r, edgeCol, 'outer'));

  const ir = Math.max(8, Math.round((r * t) / 4) * 4);
  if (ir < r - 4) blitRing(ctx, tx, ty, getRingCanvas(ir, innerCol, 'inner'));

  // Center pixel crosshair with a dark outline
  ctx.fillStyle = '#09070b';
  ctx.fillRect(tx - 10, ty - 6, 20, 12);
  ctx.fillRect(tx - 6, ty - 10, 12, 20);
  ctx.fillStyle = '#ffd69c';
  ctx.fillRect(tx - 8, ty - 2, 16, 4);
  ctx.fillRect(tx - 2, ty - 8, 4, 16);
  ctx.restore();
}

export function drawPixelEmberZone(ctx, hz, time) {
  const hx = Math.round(hz.x);
  const hy = Math.round(hz.y);
  const hr = Math.round(hz.r);
  const a = Math.max(0, Math.min(1, hz.life / hz.maxLife));
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = a;
  blitRing(ctx, hx, hy, getRingCanvas(hr, '#e86830', 'outer'));

  const flick = Math.floor(time * 8) % 2;
  for (let k = 0; k < 7; k++) {
    const ang = k * 1.28 + 0.4;
    const dist = hr * (0.20 + (k % 3) * 0.25);
    const ex = Math.round(hx + Math.cos(ang) * dist);
    const ey = Math.round(hy + Math.sin(ang) * dist);
    ctx.fillStyle = '#09070b';
    ctx.fillRect(ex - 6, ey - 6, 12, 12);
    ctx.fillStyle = (k + flick) % 2 === 0 ? '#ffd69c' : '#e86830';
    ctx.fillRect(ex - 2, ey - 2, 4, 4);
  }
  ctx.restore();
}

// --------------------------------------------------------------------------
// Spawn Puffs, Impact Sparks & Capped Floor Scorch Decals
// --------------------------------------------------------------------------
export function triggerProjectileSpawnPuff(p, spawnPixels) {
  if (!spawnPixels) return;
  const col = getProjectileSparkColor(p);
  const ang = Math.atan2(p.vy || 0, p.vx || 1);
  spawnPixels(p.x, p.y, 3, col, 85, ang, 0.7);
}

export function triggerProjectileImpact(p, state, spawnPixels, isWallBounce = false) {
  const { pal } = getPaletteForProjectile(p);
  if (spawnPixels) {
    spawnPixels(p.x, p.y, isWallBounce ? 5 : 4, isWallBounce ? '#f8f4f4' : pal.spark, isWallBounce ? 140 : 115);
  }
  if (!state.projDecals) state.projDecals = [];
  if (state.projDecals.length >= MAX_PROJ_DECALS) {
    state.projDecals.shift();
  }
  state.projDecals.push({
    x: Math.round(p.x),
    y: Math.round(p.y),
    color: pal.dark,
    accent: isWallBounce ? '#d0c8cc' : pal.mid,
    life: 1.6,
    maxLife: 1.6
  });
}

export function updateAndDrawProjectileDecals(ctx, state, dt) {
  const decals = state.projDecals;
  if (!decals || decals.length === 0) return;
  let w = 0;
  for (let i = 0; i < decals.length; i++) {
    const d = decals[i];
    if (!d) continue;
    if (dt > 0) d.life -= dt;
    if (d.life <= 0) continue;
    decals[w++] = d;
    if (ctx) {
      const a = Math.max(0, Math.min(1, d.life / d.maxLife)) * 0.65;
      ctx.globalAlpha = a;
      ctx.fillStyle = '#09070b';
      ctx.fillRect(d.x - 3, d.y - 2, 6, 4);
      ctx.fillStyle = d.color;
      ctx.fillRect(d.x - 2, d.y - 1, 4, 2);
      ctx.fillStyle = d.accent;
      ctx.fillRect(d.x - 1, d.y - 1, 2, 1);
    }
  }
  decals.length = w;
  if (ctx) ctx.globalAlpha = 1;
}
