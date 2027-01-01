// SANCTUM — Calm Crimson Gate Title Scene & Seamless Hero Handoff Renderer
// Uses the exact 21-color sprites.png palette + real atlas player sprites
// on an integer-scaled low-resolution pixel grid (image-rendering: pixelated).

const PAL = {
  void: '#09070b',
  abyss: '#0f0c12',
  slate: '#17131c',
  iron: '#2b2530',
  stone: '#4c4450',
  ash: '#7a707c',
  boneLo: '#c4b2ac',
  boneMid: '#d0c8cc',
  bone: '#f0e4de',
  white: '#f8f4f4',
  bloodDk: '#3a060e',
  blood: '#700a18',
  crimson: '#b81226',
  red: '#f22038',
  pink: '#ffe6ea',
  goldDk: '#6e3714',
  gold: '#b86c22',
  goldHi: '#f4cc7a'
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeOutCubic(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInOutCubic(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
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

  // Internal logical pixel grid scaled by exact integer device-pixel steps
  let lw = 320;
  let lh = 180;
  let pxScale = 4;

  // Quiet ambient embers (8 slow embers instead of 34 noisy particles)
  const embers = [];
  const shards = [];

  // Interactive hover state
  let ctaHovered = false;

  // Transition & seamless hero handoff state
  let entering = false;
  let enterT = 0;
  let enterDuration = 1.28;
  let reduceMotion = false;
  let sealBurstSpawned = false;
  let handoffGetter = null;
  let startHeroState = null;
  let lastHeroRect = { footX: 0, footY: 0, drawSize: 64, slot: 0 };

  function seedEmbers() {
    embers.length = 0;
    const L = getLayout();
    for (let i = 0; i < 8; i++) {
      embers.push({
        x: L.cx + (Math.random() - 0.5) * (L.gateW + 64),
        y: L.gateTopY + Math.random() * (L.gateH + 28),
        vx: (Math.random() - 0.5) * 3.5,
        vy: -(4 + Math.random() * 6),
        life: Math.random(),
        hot: i % 3 === 0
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

    // Crisp integer device-pixel scale so the Crimson Gate & Hero are bold and sharp on every DPR
    const minCss = Math.min(cssW, cssH);
    const baseScale = minCss >= 950 ? 5 : minCss >= 650 ? 4 : minCss >= 420 ? 3 : 2;
    pxScale = Math.max(2, Math.round(baseScale * dpr));

    const nextW = Math.max(160, Math.ceil(w / pxScale));
    const nextH = Math.max(120, Math.ceil(h / pxScale));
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

    const gateW = clamp(Math.floor((isPortrait ? lw * 0.58 : lw * 0.30) / 2) * 2, 74, 128);
    const gateH = clamp(Math.floor(lh * (isPortrait ? 0.28 : isShort ? 0.38 : 0.38)), 56, 94);
    const thresholdY = Math.floor(lh * (isPortrait ? 0.56 : isShort ? 0.65 : 0.66));
    const gateTopY = thresholdY - gateH;
    const gateLeft = cx - (gateW >> 1);
    const gateRight = cx + (gateW >> 1);
    const halfW = gateW >> 1;

    return { cx, isPortrait, isShort, gateW, gateH, halfW, thresholdY, gateTopY, gateLeft, gateRight };
  }

  function getIdleHeroCanvasMetrics(L) {
    const scaleX = canvas.width / lw;
    const scaleY = canvas.height / lh;
    const footX = Math.round(L.cx * scaleX);
    const footY = Math.round((L.thresholdY + 13) * scaleY);
    const targetInfo = typeof handoffGetter === 'function' ? handoffGetter() : null;
    // Match the live arena player's pixel height closely so the title hero already feels like your character
    const fallbackSize = Math.round(32 * pxScale);
    const drawSize = targetInfo && targetInfo.drawSize > 0
      ? Math.round(clamp(targetInfo.drawSize, 24 * pxScale * 0.75, 42 * pxScale))
      : fallbackSize;
    const slot = targetInfo && typeof targetInfo.slot === 'number' ? targetInfo.slot : 0;
    return { footX, footY, drawSize, slot };
  }

  function spawnSealShatter(L) {
    shards.length = 0;
    const sx = L.cx;
    const sy = L.gateTopY + Math.floor(L.gateH * 0.52);
    const cols = [PAL.red, PAL.crimson, PAL.bone, PAL.blood];
    for (let i = 0; i < 18; i++) {
      const ang = (Math.PI * 2 * i) / 18 + (Math.random() - 0.5) * 0.2;
      const spd = 24 + Math.random() * 54;
      shards.push({
        x: sx + (Math.random() - 0.5) * 6,
        y: sy + (Math.random() - 0.5) * 6,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 12,
        size: i % 3 === 0 ? 2 : 1,
        col: cols[i % cols.length],
        life: 0.55 + Math.random() * 0.35,
        age: 0
      });
    }
  }

  function startTransition(opts = null) {
    handoffGetter = opts && typeof opts.getTarget === 'function' ? opts.getTarget : null;
    const L = getLayout();
    startHeroState = getIdleHeroCanvasMetrics(L);
    entering = true;
    enterT = 0;
    enterDuration = reduceMotion ? 0.36 : 1.28;
    sealBurstSpawned = false;
    shards.length = 0;
  }

  function resetToTitle() {
    entering = false;
    enterT = 0;
    sealBurstSpawned = false;
    handoffGetter = null;
    startHeroState = null;
    shards.length = 0;
  }

  function isEntering() {
    return entering;
  }

  function getTransitionProgress() {
    return entering ? clamp(enterT / enterDuration, 0, 1) : 0;
  }

  function getHeroScreenRect() {
    return { ...lastHeroRect };
  }

  function update(dt) {
    // Calm ambient embers
    const L = getLayout();
    for (let i = 0; i < embers.length; i++) {
      const e = embers[i];
      e.x += (e.vx + Math.sin(e.life * 3 + i) * 1.4) * dt;
      e.y += e.vy * dt;
      e.life += dt * 0.28;
      if (e.y < L.gateTopY - 28 || e.life > 1.8) {
        e.x = L.cx + (Math.random() - 0.5) * (L.gateW + 52);
        e.y = L.thresholdY + 12 + Math.random() * 10;
        e.vx = (Math.random() - 0.5) * 3.5;
        e.vy = -(4 + Math.random() * 6);
        e.life = 0;
      }
    }

    if (!entering) return false;

    enterT += dt;
    if (!sealBurstSpawned && enterT >= 0.04) {
      sealBurstSpawned = true;
      if (!reduceMotion) spawnSealShatter(L);
    }

    for (let i = shards.length - 1; i >= 0; i--) {
      const s = shards[i];
      s.age += dt;
      s.vy += 140 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (s.age >= s.life) shards.splice(i, 1);
    }

    if (enterT >= enterDuration) {
      entering = false;
      return true;
    }
    return false;
  }

  function px(x, y, w, h, col) {
    bctx.fillStyle = col;
    bctx.fillRect(Math.floor(x), Math.floor(y), Math.floor(w), Math.floor(h));
  }

  function drawStoneWall(L) {
    // Deep, calm abyss backdrop
    px(0, 0, lw, lh, PAL.void);

    // Subtle dark masonry strictly framing the gatehouse, fading into pure void at the edges
    const brickH = 9;
    const brickW = 18;
    const maxGlowX = L.halfW + 46;
    for (let row = 0; row * brickH < L.thresholdY + 2; row++) {
      const y = row * brickH;
      const offset = (row & 1) ? 9 : 0;
      for (let col = -1; col * brickW < lw + brickW; col++) {
        const x = col * brickW + offset;
        const distX = Math.abs((x + brickW * 0.5) - L.cx);
        if (distX > maxGlowX + 24) continue;
        const distY = Math.abs((y + brickH * 0.5) - (L.thresholdY - L.gateH * 0.45));
        const hVal = hash2d(col + 31, row + 17);
        const nearGate = distX < maxGlowX && distY < L.gateH * 0.85;
        let fill = null;
        if (nearGate) {
          fill = hVal > 0.65 ? PAL.slate : PAL.abyss;
        } else if (hVal > 0.55) {
          fill = PAL.abyss;
        }
        if (fill) {
          px(x + 1, y + 1, brickW - 2, brickH - 2, fill);
        }
      }
    }

    // Two heavy carved stone jamb pillars flanking the gate
    const pillarW = 12;
    for (const side of [-1, 1]) {
      const px0 = side < 0 ? L.gateLeft - pillarW : L.gateRight;
      px(px0, L.gateTopY - 8, pillarW, L.gateH + 12, PAL.slate);
      px(px0 + (side < 0 ? 1 : 0), L.gateTopY - 8, pillarW - 2, L.gateH + 12, PAL.iron);
      const litX = side < 0 ? px0 + pillarW - 2 : px0;
      px(litX, L.gateTopY - 6, 2, L.gateH + 8, PAL.stone);
      for (let by = L.gateTopY + 4; by < L.thresholdY; by += 16) {
        px(px0, by, pillarW, 1, PAL.void);
      }
      // Capital & plinth
      px(px0 - 2, L.gateTopY - 10, pillarW + 4, 3, PAL.stone);
      px(px0 - 2, L.thresholdY - 2, pillarW + 4, 4, PAL.stone);
    }

    // Stepped gothic lintel crown
    const archW = L.gateW + pillarW * 2 + 6;
    const archX = L.cx - (archW >> 1);
    px(archX, L.gateTopY - 14, archW, 9, PAL.iron);
    px(archX + 2, L.gateTopY - 14, archW - 4, 2, PAL.stone);
    px(archX, L.gateTopY - 6, archW, 2, PAL.void);
    // Keystone crimson blood-gem
    px(L.cx - 4, L.gateTopY - 15, 8, 9, PAL.stone);
    px(L.cx - 3, L.gateTopY - 14, 6, 7, PAL.slate);
    px(L.cx - 1, L.gateTopY - 12, 2, 3, PAL.crimson);
  }

  function drawSteps(L) {
    // 3 dark stone threshold steps leading to the gate
    const stepW0 = L.gateW + 30;
    for (let s = 0; s < 3; s++) {
      const sw = stepW0 + s * 14;
      const sx = L.cx - (sw >> 1);
      const sy = L.thresholdY + s * 5;
      px(sx, sy, sw, 5, s === 0 ? PAL.iron : PAL.slate);
      px(sx + 1, sy, sw - 2, 1, s === 0 ? PAL.stone : PAL.iron);
      px(sx, sy + 4, sw, 1, PAL.void);
    }
  }

  function drawGateDoor(x, y, w, h, side) {
    if (w <= 0) return;
    px(x, y, w, h, PAL.bloodDk);
    px(x + 1, y + 1, w - 2, h - 2, PAL.slate);
    // Subtle dark crimson inner recess
    px(x + 3, y + 4, Math.max(0, w - 6), Math.max(0, h - 8), PAL.bloodDk);

    // Upper barred iron grille (clean, no distracting moving lurkers behind it)
    const winX = x + 6;
    const winY = y + 7;
    const winW = Math.max(6, w - 12);
    const winH = Math.max(10, Math.floor(h * 0.25));
    px(winX, winY, winW, winH, PAL.void);
    for (let bx = winX + 3; bx < winX + winW - 2; bx += 5) {
      px(bx, winY, 1, winH, PAL.iron);
    }
    px(winX - 1, winY - 1, winW + 2, 1, PAL.stone);
    px(winX - 1, winY + winH, winW + 2, 1, PAL.stone);

    // Horizontal iron bands with rivets
    const bands = [y + 2, winY + winH + 5, y + h - 6];
    for (const by of bands) {
      if (by > y + h - 3) continue;
      px(x + 1, by, w - 2, 3, PAL.iron);
      px(x + 1, by, w - 2, 1, PAL.stone);
      for (let rx = x + 4; rx < x + w - 4; rx += 9) {
        px(rx, by + 1, 1, 1, PAL.ash);
      }
    }

    // Center seam iron edge
    const seamX = side < 0 ? x + w - 2 : x;
    px(seamX, y, 2, h, PAL.stone);
    px(side < 0 ? x + w - 1 : x, y, 1, h, PAL.void);
  }

  function drawCrescentSeal(cx, cy, t, cracked) {
    // Calm, slow-breathing crimson crescent seal (no frantic pulsing)
    const slowBreath = 0.5 + 0.5 * Math.sin(t * 1.15);
    const outerCol = (slowBreath > 0.65 || ctaHovered) ? PAL.red : PAL.crimson;
    const innerCol = ctaHovered ? PAL.white : PAL.bone;
    const r = 10;

    for (let dy = -r - 2; dy <= r + 2; dy++) {
      for (let dx = -r - 2; dx <= r + 2; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 <= (r + 2) * (r + 2)) {
          px(cx + dx, cy + dy, 1, 1, d2 > r * r ? PAL.stone : PAL.void);
        }
      }
    }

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

    px(cx + 3, cy - 2, 2, 2, PAL.red);
    if (cracked) {
      px(cx, cy - r - 1, 1, r * 2 + 2, PAL.white);
    }
  }

  function drawQuietSconce(x, y, t) {
    // Quiet low-ember iron bowl (subtle slow glow, no jittery tall flame!)
    px(x - 4, y + 6, 8, 8, PAL.iron);
    px(x - 5, y + 4, 10, 3, PAL.stone);
    px(x - 3, y + 2, 6, 2, PAL.blood);
    const glow = Math.sin(t * 1.6 + x) > 0.2 ? PAL.gold : PAL.crimson;
    px(x - 2, y + 1, 4, 2, glow);
    px(x - 1, y + 1, 2, 1, PAL.goldHi);
  }

  function drawSeamlessHero(L, t) {
    if (!atlas || !atlas.loaded) return;

    const idleM = startHeroState || getIdleHeroCanvasMetrics(L);
    const target = typeof handoffGetter === 'function' ? handoffGetter() : null;
    const slot = target && typeof target.slot === 'number' ? target.slot : idleM.slot;

    let footX = idleM.footX;
    let footY = idleM.footY;
    let drawSize = idleM.drawSize;
    let group = 'player_idle';
    let idx = Math.floor(t * 4.5) % 4;

    if (entering) {
      const p = clamp(enterT / enterDuration, 0, 1);
      const moveP = reduceMotion
        ? easeOutCubic(clamp(p / 0.85, 0, 1))
        : easeInOutCubic(clamp((p - 0.14) / 0.74, 0, 1));

      if (target) {
        footX = lerp(idleM.footX, target.footX, moveP);
        footY = lerp(idleM.footY, target.footY, moveP);
        drawSize = lerp(idleM.drawSize, target.drawSize, moveP);
      } else {
        footY = idleM.footY - moveP * 40;
      }

      if (!reduceMotion && moveP > 0.02 && moveP < 0.94) {
        group = 'player_run';
        idx = Math.floor(t * 13) % 6;
      } else {
        // Settle cleanly into player_idle[0] right before handoff so frame 0 of 'playing' is identical!
        group = 'player_idle';
        idx = 0;
      }
    }

    const spr = typeof atlas.getPlayerSprite === 'function'
      ? atlas.getPlayerSprite(slot, group, idx, false)
      : (atlas.frames?.[group]?.[idx] || atlas.frames?.player_idle?.[0]);
    if (!spr) return;

    const rx = Math.round(footX);
    const ry = Math.round(footY);
    const rSize = Math.max(16, Math.round(drawSize));

    lastHeroRect = { footX: rx, footY: ry, drawSize: rSize, slot };

    // Ground shadow matched to drawPlayer's drawPixelShadow(ix, iy + 8, 14, 6)
    const shRx = Math.round(rSize * (14 / 64));
    const shRy = Math.round(rSize * (6 / 64));
    ctx.save();
    ctx.fillStyle = 'rgba(6, 3, 10, 0.58)';
    ctx.beginPath();
    ctx.ellipse(rx, ry, shRx, shRy, 0, 0, Math.PI * 2);
    ctx.fill();

    // Exact same anchor ratio as drawAnchoredSprite (16/32 = 0.5, 28/32 = 0.875)
    ctx.imageSmoothingEnabled = false;
    const dx = Math.round(rx - rSize * 0.5);
    const dy = Math.round(ry - rSize * 0.875);
    ctx.drawImage(spr, dx, dy, rSize, rSize);
    ctx.restore();
  }

  function render(t) {
    const L = getLayout();
    const p = entering ? clamp(enterT / enterDuration, 0, 1) : 0;

    // Door opening progress
    const doorPhase = !entering
      ? 0
      : reduceMotion
        ? clamp(p / 0.65, 0, 1)
        : clamp((p - 0.12) / 0.58, 0, 1);
    const doorOpen = easeInOutCubic(doorPhase);
    const slidePx = Math.floor(doorOpen * (L.halfW + 4));

    // Smooth push-through zoom & dissolve of the gate architecture (revealing live arena underneath!)
    const pushPhase = !entering || reduceMotion
      ? 0
      : clamp((p - 0.42) / 0.52, 0, 1);
    const camZoom = 1 + easeOutCubic(pushPhase) * 0.45;
    const gateAlpha = !entering
      ? 1
      : reduceMotion
        ? clamp(1 - (p - 0.15) / 0.72, 0, 1)
        : clamp(1 - (p - 0.52) / 0.42, 0, 1);

    bctx.clearRect(0, 0, lw, lh);
    bctx.imageSmoothingEnabled = false;

    if (gateAlpha > 0.005) {
      // 1. Calm dark stone wall & gatehouse arch
      drawStoneWall(L);
      drawSteps(L);

      // 2. Clear doorway opening to transparent so the REAL live arena floor shows through!
      if (entering && slidePx > 0) {
        const openW = Math.min(L.gateW, slidePx * 2);
        bctx.clearRect(L.cx - (openW >> 1), L.gateTopY, openW, L.gateH);
      } else {
        px(L.gateLeft, L.gateTopY, L.gateW, L.gateH, PAL.void);
      }

      // 3. Sliding heavy iron gate doors
      const leftDoorW = Math.max(0, L.halfW - slidePx);
      if (leftDoorW > 0) {
        drawGateDoor(L.gateLeft, L.gateTopY, leftDoorW, L.gateH, -1);
      }
      const rightDoorW = Math.max(0, L.halfW - slidePx);
      if (rightDoorW > 0) {
        drawGateDoor(L.gateRight - rightDoorW, L.gateTopY, rightDoorW, L.gateH, 1);
      }

      // 4. Calm Crescent Seal (cracks & shatters at transition start)
      if (!entering || enterT < 0.08) {
        drawCrescentSeal(L.cx, L.gateTopY + Math.floor(L.gateH * 0.52), t, entering);
      }

      // 5. Quiet low-ember sconces
      drawQuietSconce(L.gateLeft - 17, L.thresholdY - 14, t);
      drawQuietSconce(L.gateRight + 17, L.thresholdY - 14, t);

      // 6. Quiet drifting embers
      for (let i = 0; i < embers.length; i++) {
        const e = embers[i];
        px(e.x, e.y, 1, 1, e.hot ? PAL.gold : PAL.crimson);
      }

      // 7. Seal shatter shards
      for (let i = 0; i < shards.length; i++) {
        const s = shards[i];
        px(s.x, s.y, s.size, s.size, s.col);
      }
    }

    // Blit gatehouse pixel buffer onto full-viewport canvas
    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    if (gateAlpha > 0.005) {
      ctx.globalAlpha = gateAlpha;
      const destW = canvas.width * camZoom;
      const destH = canvas.height * camZoom;
      const anchorX = (L.cx / lw) * canvas.width;
      const anchorY = ((L.gateTopY + L.gateH * 0.55) / lh) * canvas.height;
      const dx = anchorX - anchorX * camZoom;
      const dy = anchorY - anchorY * camZoom;
      ctx.drawImage(buf, Math.round(dx), Math.round(dy), Math.round(destW), Math.round(destH));
    }
    ctx.restore();

    // Draw the Hero directly on top at exact device-pixel coordinates so handoff to drawPlayer() is 0.0px seamless!
    drawSeamlessHero(L, t);
  }

  return {
    resize,
    setHover,
    setReduceMotion,
    startTransition,
    resetToTitle,
    isEntering,
    getTransitionProgress,
    getHeroScreenRect,
    update,
    render
  };
}
