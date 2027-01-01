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

function getPlayerReflectedPalette(slot = 0) {
  const s = ((Math.trunc(Number(slot) || 0) % 4) + 4) % 4;
  const pal = PLAYER_PALETTES[s] || PLAYER_PALETTES[0];
  // Slot 0 (Crimson Blade) gets a bright cyan-white inner core glint so reflected
  // shots are unmistakably friendly in solo while still carrying P1's crimson hue.
  return {
    out: '#09070b',
    deep: pal.cloakDeep,
    dark: pal.cloakShadow,
    mid: pal.cloakMid,
    hi: pal.color,
    core: s === 0 ? '#e6fcff' : '#f8f4f4',
    spark: pal.color
  };
}

function getPaletteForProjectile(p) {
  if (p.deflected || p.friendly) {
    const slot = p.ownerSlot ?? p.attacker?.slot ?? 0;
    return { key: 'pl_' + (((Math.trunc(Number(slot) || 0) % 4) + 4) % 4), pal: getPlayerReflectedPalette(slot) };
  }
  if (p.unblockable || p.tier === 'lethal') {
    return { key: 'violet', pal: PALETTES.violet };
  }
  const style = resolveProjectileStyle(p);
  if (style === 'homing_hex') return { key: 'violet', pal: PALETTES.violet };
  if (style === 'wraith_shard') return { key: 'wraith', pal: PALETTES.wraith };
  if (style === 'ember_cluster') return { key: 'ember', pal: PALETTES.ember };
  if (style === 'glaive_lance') return { key: 'violet', pal: PALETTES.violet };
  if (p.tier === 'heavy') return { key: 'heavy', pal: PALETTES.heavy };
  return { key: 'crimson', pal: PALETTES.crimson };
}

export function resolveProjectileStyle(p) {
  if (p.subKind) return p.subKind;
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
      px(1, 3, 2, 1, pal.dark);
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
      px(1, f === 0 ? 2 : 3, 2, 1, pal.dark);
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

  // Compact faceted Warden/Boss soul core (11x11)
  boss_orb: {
    w: 11,
    h: 11,
    rotatable: false,
    draw(px, pal, f) {
      px(3, 0, 5, 11, pal.out);
      px(0, 3, 11, 5, pal.out);
      px(1, 2, 9, 7, pal.out);
      px(2, 1, 7, 9, pal.out);
      px(3, 1, 5, 9, pal.dark);
      px(1, 3, 9, 5, pal.dark);
      px(2, 2, 7, 7, pal.mid);
      if (f === 0) {
        px(3, 3, 5, 5, pal.hi);
        px(4, 4, 3, 3, pal.core);
      } else {
        px(3, 3, 5, 5, pal.hi);
        px(4, 3, 3, 5, pal.core);
        px(3, 4, 5, 3, pal.core);
        px(5, 5, 1, 1, '#f8f4f4');
      }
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
  }
}

function getCachedSprite(style, palKey, pal, frame, dirBucket) {
  const def = SPRITE_DEFS[style] || SPRITE_DEFS.blood_bolt;
  const bucket = def.rotatable ? ((dirBucket % DIR_BUCKETS) + DIR_BUCKETS) % DIR_BUCKETS : 0;
  const key = style + '|' + palKey + '|' + frame + '|' + bucket + '|' + cachedDpr;
  const hit = spriteCache.get(key);
  if (hit) return hit;

  const base = makeOffscreen(def.w, def.h);
  const bctx = base.getContext('2d');
  bctx.imageSmoothingEnabled = false;
  const px = (x, y, w, h, color) => {
    bctx.fillStyle = color;
    bctx.fillRect(x, y, w, h);
  };
  def.draw(px, pal, frame);

  const worldScale = 2;
  const pad = def.rotatable ? Math.ceil(Math.hypot(def.w, def.h)) + 2 : Math.max(def.w, def.h);
  const outW = def.rotatable ? pad * worldScale * cachedDpr : def.w * worldScale * cachedDpr;
  const outH = def.rotatable ? pad * worldScale * cachedDpr : def.h * worldScale * cachedDpr;
  const out = makeOffscreen(outW, outH);
  const octx = out.getContext('2d');
  octx.imageSmoothingEnabled = false;

  octx.save();
  octx.translate(outW * 0.5, outH * 0.5);
  if (def.rotatable && bucket !== 0) {
    octx.rotate((bucket / DIR_BUCKETS) * TAU);
  }
  octx.scale(worldScale * cachedDpr, worldScale * cachedDpr);
  octx.drawImage(base, -def.w * 0.5, -def.h * 0.5);
  octx.restore();

  const entry = {
    canvas: out,
    drawW: outW / cachedDpr,
    drawH: outH / cachedDpr
  };
  spriteCache.set(key, entry);
  return entry;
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

  // 1. Short pixel afterimage trail (no blur!)
  if (p._trail && p._trail.length > 0) {
    const len = p._trail.length;
    for (let i = 0; i < len; i++) {
      const pt = p._trail[i];
      const frac = (i + 1) / (len + 1);
      const sz = frac > 0.65 ? 4 : 2;
      const half = sz >> 1;
      ctx.globalAlpha = 0.14 + frac * 0.36;
      ctx.fillStyle = pal.out;
      ctx.fillRect(pt.x - half - 1, pt.y - half - 1, sz + 2, sz + 2);
      ctx.fillStyle = i === len - 1 ? pal.hi : pal.mid;
      ctx.fillRect(pt.x - half, pt.y - half, sz, sz);
    }
    ctx.globalAlpha = 1;
  }

  // 2. Main pre-rendered crisp pixel sprite
  const ang = Math.atan2(p.vy || 0, p.vx || 1);
  const dirBucket = Math.round((((ang % TAU) + TAU) % TAU) / TAU * DIR_BUCKETS) % DIR_BUCKETS;
  const spr = getCachedSprite(style, palKey, pal, frame, dirBucket);
  const scaleMult = p.kind === 'crimson_wave' ? (p.scale ? p.scale / 2 : 1.35) : 1;
  const dw = Math.round(spr.drawW * scaleMult);
  const dh = Math.round(spr.drawH * scaleMult);

  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(spr.canvas, Math.round(p.x - dw * 0.5), Math.round(p.y - dh * 0.5), dw, dh);
}

export function drawMortarSprite(ctx, m, time) {
  const style = m.mortarKind === 'censer_ember' ? 'censer_ember' : 'lit_bomb';
  const frame = Math.floor(time * 12) % 2;
  const spr = getCachedSprite(style, style, PALETTES.ember, frame, 0);
  const dw = Math.round(spr.drawW);
  const dh = Math.round(spr.drawH);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(spr.canvas, Math.round(m.x - dw * 0.5), Math.round(m.y - (m.z || 0) - dh * 0.5), dw, dh);
}

// --------------------------------------------------------------------------
// Crisp Pixel Blast-Radius Telegraph for Bombs & Lobbed Embers
// --------------------------------------------------------------------------
export function drawPixelMortarTelegraph(ctx, m) {
  const t = Math.max(0, Math.min(1, Math.max(0, m.elapsed) / Math.max(0.05, m.duration)));
  const tx = Math.round(m.targetX);
  const ty = Math.round(m.targetY);
  const r = Math.round(m.blastRadius);
  const isEmber = m.mortarKind === 'censer_ember';
  const edgeCol = isEmber ? '#e86830' : '#f4cc7a';
  const fillCol = isEmber ? 'rgba(232, 104, 48, 0.14)' : 'rgba(242, 32, 56, 0.14)';
  const innerCol = isEmber ? '#ffd69c' : '#ff4f6d';

  ctx.save();
  ctx.fillStyle = fillCol;
  ctx.beginPath();
  ctx.arc(tx, ty, r, 0, TAU);
  ctx.fill();

  // Outer pixel-dotted blast perimeter (crisp 3x3 outlined pixel pips)
  const segs = Math.max(16, Math.round(r * 0.42));
  for (let i = 0; i < segs; i++) {
    if (i % 2 === 1) continue;
    const a = (i / segs) * TAU;
    const px = Math.round(tx + Math.cos(a) * r);
    const py = Math.round(ty + Math.sin(a) * r);
    ctx.fillStyle = '#09070b';
    ctx.fillRect(px - 2, py - 2, 5, 5);
    ctx.fillStyle = edgeCol;
    ctx.fillRect(px - 1, py - 1, 3, 3);
  }

  // Expanding fuse countdown ring (crisp 2x2 pixel dots)
  const ir = Math.max(4, Math.round(r * t));
  const innerSegs = Math.max(12, Math.round(ir * 0.45));
  ctx.fillStyle = innerCol;
  for (let i = 0; i < innerSegs; i++) {
    const a = (i / innerSegs) * TAU;
    ctx.fillRect(Math.round(tx + Math.cos(a) * ir) - 1, Math.round(ty + Math.sin(a) * ir) - 1, 2, 2);
  }

  // Center pixel crosshair with dark outline
  ctx.fillStyle = '#09070b';
  ctx.fillRect(tx - 6, ty - 2, 12, 4);
  ctx.fillRect(tx - 2, ty - 6, 4, 12);
  ctx.fillStyle = '#ffd69c';
  ctx.fillRect(tx - 5, ty - 1, 10, 2);
  ctx.fillRect(tx - 1, ty - 5, 2, 10);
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
