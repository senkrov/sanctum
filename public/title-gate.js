// SANCTUM — Crimson Gate Title Scene & Play Transition Renderer
// Uses the exact 21-color sprites.png palette + real atlas.frames sprites
// rendered on an integer-scaled low-resolution pixel grid (image-rendering: pixelated).

const PAL = {
  void: '#09070b',
  abyss: '#0f0c12',
  slate: '#1d1921',
  iron: '#342e36',
  stone: '#585058',
  ash: '#8a8086',
  boneLo: '#c4b2ac',
  boneMid: '#d0c8cc',
  bone: '#f0e4de',
  white: '#f8f4f4',
  bloodDk: '#3a060e',
  blood: '#700a18',
  crimson: '#b81226',
  red: '#f22038',
  pink: '#ffe6ea',
  goldDk: '#8a4618',
  gold: '#d4822a',
  goldHi: '#f4cc7a',
  cyan: '#5ce1ff'
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function easeOutCubic(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInOutQuad(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

function hash2d(x, y) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export function createTitleGateRenderer(canvas, atlas) {
  const ctx = canvas.getContext('2d', { alpha: true });
  const buf = document.createElement('canvas');
  const bctx = buf.getContext('2d', { alpha: true });

  // Internal logical pixel grid (computed from viewport so pixel size is crisp integer 3x-5x)
  let lw = 320;
  let lh = 180;
  let pxScale = 4;

  // Ambient embers & transition particles in logical pixel coordinates
  const embers = [];
  const shards = [];
  const rubble = [];
  const dust = [];

  // Lurking silhouettes behind the gate bars
  const lurkers = [
    { kind: 'enemy_knight', side: -1, phase: 0.4, speed: 0.42, baseOff: -16 },
    { kind: 'enemy_acolyte', side: 1, phase: 2.1, speed: 0.55, baseOff: 16 },
    { kind: 'boss_warden', side: 0, phase: 1.2, speed: 0.28, baseOff: 0 }
  ];

  // Interactive hover state (from DOM CTA)
  let ctaHovered = false;
  let hoverCharge = 0;

  // Transition state
  let entering = false;
  let enterT = 0;
  let enterDuration = 1.72;
  let reduceMotion = false;
  let sealBurstSpawned = false;
  let rubbleSpawned = false;

  // Seed ambient embers
  function seedEmbers() {
    embers.length = 0;
    for (let i = 0; i < 34; i++) {
      embers.push({
        x: Math.random() * lw,
        y: Math.random() * lh,
        vx: (Math.random() - 0.5) * 8,
        vy: -(8 + Math.random() * 14),
        life: Math.random(),
        size: Math.random() < 0.22 ? 2 : 1,
        hot: Math.random() < 0.45
      });
    }
  }

  function resize(vw, vh) {
    const dpr = Math.min(3, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
    const cssW = Math.max(1, Math.round(vw));
    const cssH = Math.max(1, Math.round(vh));
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    // Choose crisp integer device-pixel scale so every texel snaps to whole physical pixels
    const minCss = Math.min(cssW, cssH);
    const baseScale = minCss >= 950 ? 5 : minCss >= 650 ? 4 : minCss >= 440 ? 3 : 2;
    pxScale = Math.max(2, Math.round(baseScale * dpr));
    if (false) pxScale = 3;
    else pxScale = 2;

    const nextW = Math.max(160, Math.ceil(w / pxScale));
    const nextH = Math.max(130, Math.ceil(h / pxScale));
    if (nextW !== lw || nextH !== lh) {
      lw = nextW;
      lh = nextH;
      buf.width = lw;
      buf.height = lh;
      seedEmbers();
    }
  }

  function setHover(isHovered) {
    ctaHovered = Boolean(isHovered);
  }

  function setReduceMotion(val) {
    reduceMotion = Boolean(val);
  }

  function getLayout() {
    const cx = Math.floor(lw * 0.5);
    const isPortrait = lh > lw * 1.05;
    const isShort = lh < 165;

    // Gate opening geometry: centered hero architectural focal point
    const gateW = clamp(Math.floor((isPortrait ? lw * 0.62 : lw * 0.34) / 2) * 2, 76, 136);
    const gateH = clamp(Math.floor(lh * (isPortrait ? 0.33 : isShort ? 0.42 : 0.42)), 60, 102);
    const thresholdY = Math.floor(lh * (isPortrait ? 0.60 : isShort ? 0.72 : 0.71));
    const gateTopY = thresholdY - gateH;
    const gateLeft = cx - (gateW >> 1);
    const gateRight = cx + (gateW >> 1);
    const halfW = gateW >> 1;

    return { cx, isPortrait, isShort, gateW, gateH, halfW, thresholdY, gateTopY, gateLeft, gateRight };
  }

  function spawnSealShatter(L) {
    shards.length = 0;
    const sx = L.cx;
    const sy = L.gateTopY + Math.floor(L.gateH * 0.52);
    const cols = [PAL.red, PAL.crimson, PAL.bone, PAL.white, PAL.blood];
    for (let i = 0; i < 42; i++) {
      const ang = (Math.PI * 2 * i) / 42 + (Math.random() - 0.5) * 0.25;
      const spd = 28 + Math.random() * 88;
      shards.push({
        x: sx + (Math.random() - 0.5) * 10,
        y: sy + (Math.random() - 0.5) * 10,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 18,
        size: Math.random() < 0.35 ? 3 : Math.random() < 0.7 ? 2 : 1,
        col: cols[i % cols.length],
        life: 0.75 + Math.random() * 0.65,
        age: 0
      });
    }
  }

  function spawnTitleRubble(L) {
    rubble.length = 0;
    const titleY = Math.max(14, Math.floor(L.gateTopY * 0.46));
    const spanW = Math.min(lw - 32, Math.max(96, L.gateW + 24));
    const cols = [PAL.bone, PAL.ash, PAL.crimson, PAL.red, PAL.stone, PAL.iron];
    for (let i = 0; i < 56; i++) {
      rubble.push({
        x: L.cx + (Math.random() - 0.5) * spanW,
        y: titleY + (Math.random() - 0.5) * 14,
        vx: (Math.random() - 0.5) * 28,
        vy: -10 - Math.random() * 24,
        size: Math.random() < 0.3 ? 3 : 2,
        col: cols[i % cols.length],
        floorY: L.thresholdY + 4 + Math.random() * 24,
        bounced: false,
        life: 1.3 + Math.random() * 0.5,
        age: 0
      });
    }
  }

  function startTransition() {
    entering = true;
    enterT = 0;
    enterDuration = reduceMotion ? 0.38 : 1.72;
    sealBurstSpawned = false;
    rubbleSpawned = false;
    shards.length = 0;
    rubble.length = 0;
    dust.length = 0;
  }

  function resetToTitle() {
    entering = false;
    enterT = 0;
    sealBurstSpawned = false;
    rubbleSpawned = false;
    shards.length = 0;
    rubble.length = 0;
    dust.length = 0;
  }

  function isEntering() {
    return entering;
  }

  function getTransitionProgress() {
    return entering ? clamp(enterT / enterDuration, 0, 1) : 0;
  }

  function update(dt) {
    const targetHover = ctaHovered ? 1 : 0;
    hoverCharge += (targetHover - hoverCharge) * Math.min(1, dt * 10);

    // Update ambient embers
    for (let i = 0; i < embers.length; i++) {
      const e = embers[i];
      e.x += (e.vx + Math.sin(e.life * 6 + i) * 3.5) * dt;
      e.y += e.vy * dt * (1 + hoverCharge * 0.55);
      e.life += dt * 0.45;
      if (e.y < -4 || e.life > 1.6) {
        // Respawn near braziers or lower threshold
        const L = getLayout();
        const fromBrazier = Math.random() < 0.65;
        if (fromBrazier) {
          const side = Math.random() < 0.5 ? -1 : 1;
          e.x = L.cx + side * (L.halfW + 17) + (Math.random() - 0.5) * 6;
          e.y = L.thresholdY - 22 + (Math.random() - 0.5) * 4;
        } else {
          e.x = Math.random() * lw;
          e.y = lh + 2;
        }
        e.vx = (Math.random() - 0.5) * 9;
        e.vy = -(10 + Math.random() * 16);
        e.life = 0;
      }
    }

    if (!entering) return false;

    enterT += dt;
    const L = getLayout();

    if (!sealBurstSpawned && enterT >= 0.04) {
      sealBurstSpawned = true;
      if (!reduceMotion) spawnSealShatter(L);
    }
    if (!rubbleSpawned && enterT >= 0.08) {
      rubbleSpawned = true;
      if (!reduceMotion) spawnTitleRubble(L);
    }

    // Spawn stone-grinding dust while doors slide open
    const doorPhase = reduceMotion
      ? clamp(enterT / 0.30, 0, 1)
      : clamp((enterT - 0.30) / 0.98, 0, 1);
    if (!reduceMotion && doorPhase > 0.02 && doorPhase < 0.96 && Math.random() < 0.65) {
      const slide = Math.floor(easeInOutQuad(doorPhase) * (L.halfW - 2));
      for (const side of [-1, 1]) {
        dust.push({
          x: L.cx + side * (slide + 4) + (Math.random() - 0.5) * 4,
          y: L.thresholdY - 1,
          vx: side * (6 + Math.random() * 14),
          vy: -(8 + Math.random() * 18),
          col: Math.random() < 0.3 ? PAL.red : Math.random() < 0.65 ? PAL.stone : PAL.ash,
          size: Math.random() < 0.4 ? 2 : 1,
          age: 0,
          life: 0.45 + Math.random() * 0.35
        });
      }
    }

    // Update shards
    for (let i = shards.length - 1; i >= 0; i--) {
      const s = shards[i];
      s.age += dt;
      s.vy += 170 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (s.age >= s.life) shards.splice(i, 1);
    }

    // Update title rubble
    for (let i = rubble.length - 1; i >= 0; i--) {
      const r = rubble[i];
      r.age += dt;
      r.vy += 210 * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      if (r.y >= r.floorY && !r.bounced) {
        r.y = r.floorY;
        r.vy = -Math.abs(r.vy) * 0.32;
        r.vx *= 0.55;
        r.bounced = true;
      }
      if (r.age >= r.life) rubble.splice(i, 1);
    }

    // Update door dust
    for (let i = dust.length - 1; i >= 0; i--) {
      const d = dust[i];
      d.age += dt;
      d.vy += 45 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.age >= d.life) dust.splice(i, 1);
    }

    if (enterT >= enterDuration) {
      entering = false;
      return true; // transition complete!
    }
    return false;
  }

  // --- Low-res crisp pixel drawing helpers ---
  function px(x, y, w, h, col) {
    bctx.fillStyle = col;
    bctx.fillRect(Math.floor(x), Math.floor(y), Math.floor(w), Math.floor(h));
  }

  function drawStoneWall(L, t) {
    // Fill entire canvas with void abyss first
    px(0, 0, lw, lh, PAL.void);

    // Subtle dark-stone masonry courses across the gatehouse wall above threshold
    const brickH = 9;
    const brickW = 18;
    for (let row = 0; row * brickH < L.thresholdY + 4; row++) {
      const y = row * brickH;
      const offset = (row & 1) ? 9 : 0;
      for (let col = -1; col * brickW < lw + brickW; col++) {
        const x = col * brickW + offset;
        const hVal = hash2d(col + 31, row + 17);
        // Distance from gate center determines subtle stepped torchlight value
        const distX = Math.abs((x + brickW * 0.5) - L.cx);
        const distY = Math.abs((y + brickH * 0.5) - (L.thresholdY - 26));
        const torchBand = distX < L.halfW + 44 && distY < 58;
        let fill = PAL.abyss;
        if (torchBand) {
          fill = hVal > 0.62 ? PAL.iron : PAL.slate;
        } else if (distX < L.halfW + 78 && hVal > 0.45) {
          fill = PAL.slate;
        }
        px(x + 1, y + 1, brickW - 2, brickH - 2, fill);
        // Top-left chipped stone highlight on lit bricks
        if (torchBand && hVal > 0.72) {
          px(x + 1, y + 1, brickW - 4, 1, PAL.stone);
        }
        // Occasional dark mortar crack
        if (hVal < 0.14) {
          px(x + 5, y + 2, 1, brickH - 4, PAL.void);
        }
      }
    }

    // Two heavy vertical stone jamb pillars flanking the gate
    const pillarW = 14;
    for (const side of [-1, 1]) {
      const px0 = side < 0 ? L.gateLeft - pillarW : L.gateRight;
      px(px0, L.gateTopY - 10, pillarW, L.gateH + 14, PAL.slate);
      px(px0 + (side < 0 ? 1 : 0), L.gateTopY - 10, pillarW - 2, L.gateH + 14, PAL.iron);
      // Inner lit edge catching torchlight
      const litX = side < 0 ? px0 + pillarW - 2 : px0;
      px(litX, L.gateTopY - 8, 2, L.gateH + 10, PAL.stone);
      // Outer void edge
      px(side < 0 ? px0 - 1 : px0 + pillarW, L.gateTopY - 10, 1, L.gateH + 14, PAL.void);
      // Horizontal carved stone bands on pillar
      for (let by = L.gateTopY; by < L.thresholdY; by += 14) {
        px(px0, by, pillarW, 1, PAL.void);
        px(px0 + 2, by + 1, pillarW - 4, 1, PAL.stone);
      }
      // Pillar capital & plinth
      px(px0 - 2, L.gateTopY - 12, pillarW + 4, 4, PAL.stone);
      px(px0 - 2, L.gateTopY - 9, pillarW + 4, 2, PAL.iron);
      px(px0 - 2, L.thresholdY - 3, pillarW + 4, 5, PAL.stone);
      px(px0 - 2, L.thresholdY, pillarW + 4, 2, PAL.iron);
    }

    // Massive lintel & stepped gothic arch crown above the gate
    const archW = L.gateW + pillarW * 2 + 8;
    const archX = L.cx - (archW >> 1);
    px(archX, L.gateTopY - 16, archW, 10, PAL.iron);
    px(archX + 2, L.gateTopY - 16, archW - 4, 2, PAL.stone);
    px(archX, L.gateTopY - 7, archW, 2, PAL.void);
    // Iron battlements / teeth along the lintel
    for (let bx = archX + 4; bx < archX + archW - 6; bx += 10) {
      px(bx, L.gateTopY - 20, 5, 4, PAL.iron);
      px(bx, L.gateTopY - 20, 5, 1, PAL.stone);
    }
    // Keystone crimson blood-gem at center of arch
    px(L.cx - 5, L.gateTopY - 17, 10, 11, PAL.stone);
    px(L.cx - 4, L.gateTopY - 16, 8, 9, PAL.slate);
    px(L.cx - 2, L.gateTopY - 14, 4, 5, PAL.crimson);
    px(L.cx - 1, L.gateTopY - 13, 2, 2, PAL.red);

    // Swaying hanging iron chains on left and right upper wall
    const sway = Math.round(Math.sin(t * 1.4) * 1.2);
    for (const side of [-1, 1]) {
      const chX = L.cx + side * (L.halfW + 30);
      const chLen = Math.min(L.gateTopY + 26, 48);
      for (let cy = 0; cy < chLen; cy += 4) {
        const dx = cy > 18 ? sway : 0;
        px(chX + dx, cy, 2, 3, PAL.iron);
        px(chX + dx, cy, 1, 1, PAL.ash);
      }
      // Small rusted iron hook at bottom
      px(chX + sway - 1, chLen, 4, 2, PAL.stone);
    }

    // Stepped stone flagstone threshold & stairs below the gate
    px(0, L.thresholdY, lw, lh - L.thresholdY, PAL.abyss);
    // Top threshold slab
    px(L.gateLeft - 24, L.thresholdY, L.gateW + 48, 5, PAL.iron);
    px(L.gateLeft - 24, L.thresholdY, L.gateW + 48, 1, PAL.stone);
    px(L.gateLeft - 24, L.thresholdY + 4, L.gateW + 48, 1, PAL.void);

    // 3 descending stone steps widening toward the foreground
    for (let s = 0; s < 4; s++) {
      const sy = L.thresholdY + 5 + s * 10;
      const sw = L.gateW + 56 + s * 28;
      const sx = L.cx - (sw >> 1);
      if (sy >= lh) break;
      px(sx, sy, sw, 9, s % 2 === 0 ? PAL.slate : PAL.abyss);
      px(sx, sy, sw, 1, s < 2 ? PAL.iron : PAL.slate);
      px(sx, sy + 8, sw, 1, PAL.void);
      // Flagstone vertical joints
      for (let jx = sx + 14 + (s * 7) % 12; jx < sx + sw - 8; jx += 22) {
        px(jx, sy + 1, 1, 7, PAL.void);
      }
    }

    // Subtle blood-stain runes / weathered cracks on the center path
    px(L.cx - 8, L.thresholdY + 7, 5, 1, PAL.bloodDk);
    px(L.cx + 5, L.thresholdY + 11, 7, 1, PAL.bloodDk);
    px(L.cx - 3, L.thresholdY + 17, 4, 1, PAL.blood);
  }

  function drawBrazier(bx, by, t, seed) {
    // Stone plinth
    px(bx - 5, by + 6, 10, 8, PAL.iron);
    px(bx - 5, by + 6, 10, 1, PAL.stone);
    px(bx - 6, by + 13, 12, 3, PAL.slate);
    // Iron bowl
    px(bx - 6, by, 12, 2, PAL.stone);
    px(bx - 5, by + 2, 10, 3, PAL.iron);
    px(bx - 3, by + 5, 6, 2, PAL.slate);
    // Flickering 3-color chunky pixel fire (strictly flat stepped rects!)
    const f1 = Math.floor((t * 9 + seed) % 4);
    const f2 = Math.floor((t * 13 + seed * 2) % 3);
    const flameH = 7 + (f1 === 1 || f1 === 3 ? 2 : 0) + (ctaHovered ? 2 : 0);
    // Outer crimson fire
    px(bx - 4, by - flameH + 2, 8, flameH - 1, PAL.crimson);
    px(bx - 2 + (f2 - 1), by - flameH, 4, 3, PAL.red);
    // Mid ember gold
    px(bx - 3, by - flameH + 4, 6, flameH - 3, PAL.gold);
    // Core bright gold/bone
    px(bx - 2, by - 3, 4, 3, PAL.goldHi);
    px(bx - 1, by - 2, 2, 2, PAL.white);
  }

  function drawLurkingEnemies(L, t) {
    if (!atlas || !atlas.loaded) return;
    // Draw dark silhouettes of real sprites.png enemies lurking inside the abyss behind the gate!
    for (let i = 0; i < lurkers.length; i++) {
      const lk = lurkers[i];
      const frames = atlas.frames[lk.kind];
      if (!frames || frames.length === 0) continue;
      const fIdx = Math.floor(t * 3.5 + lk.phase * 3) % frames.length;
      const spr = frames[fIdx];
      const isBoss = lk.kind.startsWith('boss_');
      const sw = isBoss ? 44 : 24;
      const sh = isBoss ? 44 : 24;
      const drift = Math.round(Math.sin(t * lk.speed + lk.phase) * 7);
      const lx = L.cx + lk.baseOff + drift - (sw >> 1);
      const ly = L.gateTopY + (isBoss ? 4 : 11);

      bctx.save();
      bctx.globalAlpha = isBoss ? 0.52 : 0.62;
      bctx.imageSmoothingEnabled = false;
      bctx.drawImage(spr, Math.floor(lx), Math.floor(ly), sw, sh);
      bctx.restore();

      // Piercing crimson pixel eyes gleaming in the dark behind the bars
      const blink = Math.sin(t * 1.8 + lk.phase * 4) > -0.88;
      if (blink) {
        const eyeY = ly + (isBoss ? 14 : 7);
        const eyeX = lx + (sw >> 1);
        const eyeCol = ctaHovered ? PAL.red : PAL.crimson;
        px(eyeX - 3, eyeY, 2, 1, eyeCol);
        px(eyeX + 1, eyeY, 2, 1, eyeCol);
      }
    }
  }

  function drawGateDoor(x, y, w, h, side, t) {
    // Heavy crimson-iron gate door panel
    px(x, y, w, h, PAL.void);
    px(x + 1, y + 1, w - 2, h - 2, PAL.slate);
    // Recessed inner crimson-stained iron panels
    px(x + 3, y + 4, w - 6, h - 8, PAL.abyss);
    px(x + 4, y + 5, w - 8, h - 10, PAL.bloodDk);

    // Upper barred iron portcullis window (lets you see lurking enemies inside!)
    const winX = x + 6;
    const winY = y + 9;
    const winW = Math.max(8, w - 12);
    const winH = Math.max(12, Math.floor(h * 0.28));
    // Clear window to semi-transparent abyss so lurkers show through
    bctx.clearRect(Math.floor(winX), Math.floor(winY), Math.floor(winW), Math.floor(winH));
    bctx.fillStyle = 'rgba(9, 7, 11, 0.32)';
    bctx.fillRect(Math.floor(winX), Math.floor(winY), Math.floor(winW), Math.floor(winH));
    // Iron bars across the window
    for (let bx = winX + 3; bx < winX + winW - 2; bx += 5) {
      px(bx, winY, 1, winH, PAL.iron);
    }
    px(winX, winY + Math.floor(winH * 0.5), winW, 1, PAL.iron);
    // Window frame
    px(winX - 1, winY - 1, winW + 2, 1, PAL.stone);
    px(winX - 1, winY + winH, winW + 2, 1, PAL.stone);
    px(winX - 1, winY, 1, winH, PAL.stone);
    px(winX + winW, winY, 1, winH, PAL.stone);

    // Horizontal iron cross-bands with stark ash rivets
    const bands = [y + 3, winY + winH + 5, y + h - 14, y + h - 5];
    for (const by of bands) {
      if (by > y + h - 3) continue;
      px(x + 1, by, w - 2, 3, PAL.iron);
      px(x + 1, by, w - 2, 1, PAL.stone);
      // Rivets
      for (let rx = x + 4; rx < x + w - 4; rx += 8) {
        px(rx, by + 1, 1, 1, PAL.boneMid);
      }
    }

    // Center seam iron edge
    const seamX = side < 0 ? x + w - 2 : x;
    px(seamX, y, 2, h, PAL.stone);
    px(side < 0 ? x + w - 1 : x, y, 1, h, PAL.void);

    // Carved gothic vertical relief line on lower panel
    const midX = x + (w >> 1);
    const lowTop = winY + winH + 10;
    const lowH = Math.max(4, (y + h - 16) - lowTop);
    if (lowH > 6) {
      px(midX, lowTop, 1, lowH, PAL.blood);
      px(midX - 3, lowTop + 3, 7, 1, PAL.blood);
    }
  }

  function drawCrescentSeal(cx, cy, t, cracked) {
    // Stark crimson-and-bone crescent seal locked across the gate seam
    const pulse = 0.5 + 0.5 * Math.sin(t * (ctaHovered ? 7.5 : 2.6));
    const outerCol = (pulse > 0.55 || ctaHovered) ? PAL.red : PAL.crimson;
    const innerCol = (ctaHovered && pulse > 0.45) ? PAL.white : PAL.bone;
    const r = 11;

    // Dark iron seal plate backing
    for (let dy = -r - 2; dy <= r + 2; dy++) {
      for (let dx = -r - 2; dx <= r + 2; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 <= (r + 2) * (r + 2)) {
          px(cx + dx, cy + dy, 1, 1, d2 > r * r ? PAL.stone : PAL.void);
        }
      }
    }

    // Crescent ring: outer circle minus offset inner circle
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const dOut = dx * dx + dy * dy;
        const dIn = (dx - 3) * (dx - 3) + (dy + 1) * (dy + 1);
        if (dOut <= (r - 1) * (r - 1) && dIn >= (r - 4) * (r - 4)) {
          const edge = dOut > (r - 3) * (r - 3);
          px(cx + dx, cy + dy, 1, 1, edge ? outerCol : innerCol);
        }
      }
    }

    // Blood drop & tiny star inside the crescent hollow
    px(cx + 3, cy - 2, 2, 3, PAL.red);
    px(cx + 3, cy - 1, 1, 1, PAL.pink);

    // Jagged fracture line on hover or right before shatter
    if (ctaHovered || cracked) {
      px(cx, cy - r - 1, 1, r * 2 + 2, PAL.white);
      px(cx - 2, cy - 4, 2, 1, PAL.red);
      px(cx + 1, cy + 3, 2, 1, PAL.red);
    }
  }

  function drawHero(L, t, doorProgress) {
    if (!atlas || !atlas.loaded) return;

    let frames = atlas.frames.player_idle;
    let fps = 5.5;
    let hx = L.cx;
    let hy = L.thresholdY + 14;
    let scale = 1;

    if (entering) {
      if (enterT < 0.34) {
        // Ready / blade-drawn crouch as seal shatters
        frames = atlas.frames.player_slash1 || frames;
        fps = 8;
        hy = L.thresholdY + 14;
      } else {
        // Sprint & dash straight through the opening Crimson Gate!
        const runP = clamp((enterT - 0.34) / 0.92, 0, 1);
        frames = runP > 0.65 ? (atlas.frames.player_dash || atlas.frames.player_run) : atlas.frames.player_run;
        fps = 14;
        hy = Math.round(L.thresholdY + 14 - easeInOutQuad(runP) * 38);
        // Hero steps deeper into the Sanctum
        scale = 1 - runP * 0.22;
      }
    } else if (ctaHovered) {
      // Battle-ready stance when player hovers ENTER THE SANCTUM
      frames = atlas.frames.player_slash1 || frames;
      fps = 2.5;
    }

    if (!frames || frames.length === 0) return;
    const fIdx = ctaHovered && !entering
      ? 0
      : Math.floor(t * fps) % frames.length;
    const spr = frames[fIdx];
    const dw = Math.round(32 * scale);
    const dh = Math.round(32 * scale);

    // Crisp flat pixel ground shadow under hero's boots
    px(hx - 7, hy + 2, 14, 3, PAL.void);

    bctx.save();
    bctx.imageSmoothingEnabled = false;
    bctx.drawImage(spr, Math.round(hx - dw * 0.5), Math.round(hy - dh + 5), dw, dh);
    bctx.restore();
  }

  function render(t) {
    const L = getLayout();

    // Door opening progress during transition
    const doorPhase = !entering
      ? 0
      : reduceMotion
        ? clamp(enterT / 0.30, 0, 1)
        : clamp((enterT - 0.30) / 0.96, 0, 1);
    const doorOpen = easeInOutQuad(doorPhase);
    const slidePx = Math.floor(doorOpen * (L.halfW + 4));

    // Camera plunge zoom in the final 0.45s of transition
    const zoomPhase = !entering || reduceMotion
      ? 0
      : clamp((enterT - 1.18) / 0.54, 0, 1);
    const camZoom = 1 + easeOutCubic(zoomPhase) * 0.65;
    const fadeOut = !entering
      ? 1
      : reduceMotion
        ? clamp(1 - (enterT - 0.22) / 0.16, 0, 1)
        : clamp(1 - (enterT - 1.44) / 0.28, 0, 1);

    // Micro camera shake during seal shatter & iron gate grinding
    let shakeX = 0;
    let shakeY = 0;
    if (entering && !reduceMotion) {
      if (enterT < 0.28) {
        shakeX = Math.round((Math.random() - 0.5) * 4);
        shakeY = Math.round((Math.random() - 0.5) * 3);
      } else if (doorPhase > 0.02 && doorPhase < 0.95) {
        shakeX = Math.round((Math.random() - 0.5) * 2);
        shakeY = Math.round((Math.random() - 0.5) * 1.5);
      }
    }

    bctx.clearRect(0, 0, lw, lh);
    bctx.imageSmoothingEnabled = false;

    // 1. Stone gatehouse architecture & steps
    drawStoneWall(L, t);

    // 2. Interior behind the gate:
    //    - On idle title: deep crimson-tinted abyss + lurking enemy silhouettes
    //    - During transition as doors slide open: TRANSPARENT window revealing the LIVE Wave 1 arena behind!
    if (entering && doorOpen > 0.02) {
      bctx.clearRect(L.gateLeft, L.gateTopY, L.gateW, L.gateH);
      // Faint crimson atmospheric edge along the top of the doorway
      bctx.fillStyle = 'rgba(184, 18, 38, 0.16)';
      bctx.fillRect(L.gateLeft, L.gateTopY, L.gateW, 6);
    } else {
      px(L.gateLeft, L.gateTopY, L.gateW, L.gateH, PAL.void);
      // Faint stepped crimson glow deep inside the Sanctum
      px(L.gateLeft + 6, L.gateTopY + 8, L.gateW - 12, L.gateH - 12, PAL.bloodDk);
      px(L.gateLeft + 14, L.gateTopY + 14, L.gateW - 28, L.gateH - 22, PAL.abyss);
      drawLurkingEnemies(L, t);
    }

    // 3. The two monumental Crimson Iron Doors (clipped to the gate opening so they slide cleanly behind the stone jambs!)
    bctx.save();
    bctx.beginPath();
    bctx.rect(L.gateLeft, L.gateTopY, L.gateW, L.gateH);
    bctx.clip();
    drawGateDoor(L.gateLeft - slidePx, L.gateTopY, L.halfW, L.gateH, -1, t);
    drawGateDoor(L.cx + slidePx, L.gateTopY, L.halfW, L.gateH, 1, t);
    bctx.restore();

    // 4. Crescent Blood Seal (intact on title; shatters at 0.05s of transition)
    if (!entering || enterT < 0.08) {
      drawCrescentSeal(L.cx, L.gateTopY + Math.floor(L.gateH * 0.52), t, entering);
    }

    // 5. Flanking iron braziers with flickering pixel fire
    drawBrazier(L.gateLeft - 17, L.thresholdY - 17, t, 1.0);
    drawBrazier(L.gateRight + 17, L.thresholdY - 17, t, 3.7);

    // 6. The Hero standing at the threshold (or dashing through the open gate!)
    drawHero(L, t, doorOpen);

    // 7. Ambient rising embers
    for (let i = 0; i < embers.length; i++) {
      const e = embers[i];
      const col = e.hot ? (e.life < 0.5 ? PAL.goldHi : PAL.red) : PAL.crimson;
      px(e.x, e.y, e.size, e.size, col);
    }

    // 8. Transition particles (seal shards, title rubble, door-grinding dust)
    for (let i = 0; i < shards.length; i++) {
      const s = shards[i];
      px(s.x, s.y, s.size, s.size, s.col);
    }
    for (let i = 0; i < rubble.length; i++) {
      const r = rubble[i];
      px(r.x, r.y, r.size, r.size, r.col);
    }
    for (let i = 0; i < dust.length; i++) {
      const d = dust[i];
      px(d.x, d.y, d.size, d.size, d.col);
    }

    // Blit crisp low-res pixel buffer onto full-viewport canvas with ZERO smoothing!
    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = fadeOut;

    const destW = canvas.width * camZoom;
    const destH = canvas.height * camZoom;
    // Zoom toward the gate doorway center
    const anchorX = (L.cx / lw) * canvas.width;
    const anchorY = ((L.gateTopY + L.gateH * 0.55) / lh) * canvas.height;
    const dx = anchorX - (anchorX * camZoom) + shakeX * pxScale;
    const dy = anchorY - (anchorY * camZoom) + shakeY * pxScale;

    ctx.drawImage(buf, Math.round(dx), Math.round(dy), Math.round(destW), Math.round(destH));
    ctx.restore();
  }

  return {
    resize,
    setHover,
    setReduceMotion,
    startTransition,
    resetToTitle,
    isEntering,
    getTransitionProgress,
    update,
    render
  };
}
