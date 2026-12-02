import { WORLD_SIZE } from '../game/constants';
import { wrapDelta } from '../game/math';
import type { MapEvent, RiptideCurrent, SmokeCloud, WindState } from '../game/types';
import { hash2, inkStroke } from './handdrawn';
import { P } from './palette';
import { SUN_SHADOW_X, SUN_SHADOW_Y } from './quality';
import { getCloudShadowSprites, getPaperGrainTile, getSeaWashTile } from './sprites';

let seaWashPattern: CanvasPattern | null = null;
let overlayHighCanvas: HTMLCanvasElement | null = null;
let overlayLowCanvas: HTMLCanvasElement | null = null;

function getBakedOverlay(isHigh: boolean): HTMLCanvasElement {
  if (isHigh && overlayHighCanvas) return overlayHighCanvas;
  if (!isHigh && overlayLowCanvas) return overlayLowCanvas;
  const ow = 512;
  const oh = 320;
  const c = document.createElement('canvas');
  c.width = ow;
  c.height = oh;
  const ctx = c.getContext('2d')!;
  const pat = ctx.createPattern(getPaperGrainTile(), 'repeat');
  if (pat) {
    ctx.globalAlpha = isHigh ? 0.42 : 0.24;
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, ow, oh);
  }
  const rOuter = Math.hypot(ow, oh) * 0.56;
  const vig = ctx.createRadialGradient(ow / 2, oh / 2, rOuter * 0.56, ow / 2, oh / 2, rOuter);
  vig.addColorStop(0, 'rgba(13, 43, 54, 0)');
  vig.addColorStop(1, isHigh ? 'rgba(9, 28, 36, 0.34)' : 'rgba(9, 28, 36, 0.2)');
  ctx.globalAlpha = 1;
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, ow, oh);
  if (isHigh) overlayHighCanvas = c;
  else overlayLowCanvas = c;
  return c;
}

/** Watercolor sea wash, nautical chart grid, floating kelp & driftwood, and rolling wave strokes. */
export function drawSeaBackground(
  ctx: CanvasRenderingContext2D,
  camX: number,
  camY: number,
  w: number,
  h: number,
  zoom: number,
  time: number,
  reducedMotion: boolean,
  isHigh: boolean,
  windAngle: number,
): void {
  const halfW = w / zoom / 2 + 160;
  const halfH = h / zoom / 2 + 160;
  const x0 = camX - halfW;
  const y0 = camY - halfH;
  const x1 = camX + halfW;
  const y1 = camY + halfH;

  // 1. Base watercolor sea wash (High: slowly drifting seamless watercolor noise tile; Low: crisp deep teal)
  if (isHigh) {
    if (!seaWashPattern) {
      seaWashPattern = ctx.createPattern(getSeaWashTile(), 'repeat');
    }
    if (seaWashPattern) {
      const drift = reducedMotion ? 0 : time * 7;
      const dx = Math.cos(windAngle) * drift;
      const dy = Math.sin(windAngle) * drift;
      ctx.save();
      ctx.translate(dx, dy);
      ctx.fillStyle = seaWashPattern;
      ctx.fillRect(x0 - dx, y0 - dy, x1 - x0, y1 - y0);
      ctx.restore();
    } else {
      ctx.fillStyle = P.seaMid;
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
  } else {
    ctx.fillStyle = P.seaMid;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }

  // 2. Subtle nautical chart rhumb / latitude grid
  const grid = 260;
  const gx0 = Math.floor(x0 / grid) * grid;
  const gy0 = Math.floor(y0 / grid) * grid;
  inkStroke(ctx, P.paper, 0.8, isHigh ? 0.06 : 0.045);
  ctx.beginPath();
  for (let x = gx0; x <= x1; x += grid) {
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y1);
  }
  for (let y = gy0; y <= y1; y += grid) {
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
  }
  ctx.stroke();

  if (isHigh) {
    inkStroke(ctx, P.paper, 1.0, 0.12);
    ctx.beginPath();
    for (let x = gx0; x <= x1; x += grid) {
      for (let y = gy0; y <= y1; y += grid) {
        ctx.moveTo(x - 5, y);
        ctx.lineTo(x + 5, y);
        ctx.moveTo(x, y - 5);
        ctx.lineTo(x, y + 5);
      }
    }
    ctx.stroke();
  }

  // 3. Floating kelp fronds & weathered driftwood (sparse tile-hashed details)
  const decoCell = 360;
  const kx0 = Math.floor(x0 / decoCell) * decoCell;
  const ky0 = Math.floor(y0 / decoCell) * decoCell;
  for (let cx = kx0; cx <= x1; cx += decoCell) {
    for (let cy = ky0; cy <= y1; cy += decoCell) {
      const ix = Math.round(cx / decoCell);
      const iy = Math.round(cy / decoCell);
      const roll = hash2(ix, iy, 17);
      if (roll < 0.62) continue;
      const fx = cx + hash2(ix, iy, 23) * decoCell;
      const fy = cy + hash2(ix, iy, 29) * decoCell;
      const rot = hash2(ix, iy, 31) * Math.PI * 2;
      const sway = reducedMotion ? 0 : Math.sin(time * 1.15 + ix + iy) * 0.14;

      if (roll < 0.86) {
        // Floating kelp fronds
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(rot + sway);
        inkStroke(ctx, '#26534a', 2.4, 0.45);
        ctx.beginPath();
        ctx.moveTo(-13, 0);
        ctx.bezierCurveTo(-5, -5, 5, 5, 14, -1);
        ctx.stroke();
        if (isHigh) {
          inkStroke(ctx, '#476e54', 1.2, 0.4);
          ctx.beginPath();
          ctx.moveTo(-6, -2);
          ctx.quadraticCurveTo(0, -8, 6, -3);
          ctx.moveTo(2, 2);
          ctx.quadraticCurveTo(8, 7, 12, 2);
          ctx.stroke();
        }
        ctx.restore();
      } else if (isHigh) {
        // Weathered driftwood plank bobbing on swell
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(rot + sway * 0.5);
        ctx.fillStyle = 'rgba(9, 28, 36, 0.25)';
        ctx.fillRect(-10, -1, 22, 5.5);
        ctx.fillStyle = P.deckPlank;
        ctx.fillRect(-11, -3, 22, 5);
        inkStroke(ctx, P.ink, 1.2, 0.72);
        ctx.strokeRect(-11, -3, 22, 5);
        ctx.restore();
      }
    }
  }

  // 4. Hand-inked rolling wave strokes — batched into 2 stroke calls for crisp 60fps performance
  const waveCell = isHigh ? 136 : 180;
  const wx0 = Math.floor(x0 / waveCell) * waveCell;
  const wy0 = Math.floor(y0 / waveCell) * waveCell;
  const speed = reducedMotion ? 0 : 1.35;

  const waves: Array<{ x: number; y: number; len: number; arch: number; foam: boolean }> = [];
  for (let cx = wx0; cx <= x1; cx += waveCell) {
    for (let cy = wy0; cy <= y1; cy += waveCell) {
      const ix = Math.round(cx / waveCell);
      const iy = Math.round(cy / waveCell);
      if (hash2(ix, iy, 53) < (isHigh ? 0.3 : 0.46)) continue;

      const phase = hash2(ix, iy, 61) * Math.PI * 2;
      const swell = reducedMotion ? 0.65 : 0.5 + 0.5 * Math.sin(time * speed + phase);
      const driftX = reducedMotion ? 0 : Math.cos(time * 0.6 + phase) * 6;
      const driftY = reducedMotion ? 0 : Math.sin(time * 0.9 + phase) * 3.5;

      waves.push({
        x: cx + hash2(ix, iy, 71) * (waveCell * 0.75) + driftX,
        y: cy + hash2(ix, iy, 79) * (waveCell * 0.75) + driftY,
        len: 16 + hash2(ix, iy, 83) * 20,
        arch: 3.2 + hash2(ix, iy, 89) * 3.6,
        foam: isHigh || swell > 0.48,
      });
    }
  }

  // Pass A: Dark trough ink underline (single batched draw call)
  inkStroke(ctx, P.ink, isHigh ? 1.5 : 1.2, 0.32);
  ctx.beginPath();
  for (let i = 0; i < waves.length; i++) {
    const wv = waves[i]!;
    ctx.moveTo(wv.x - wv.len * 0.5, wv.y + 1.5);
    ctx.quadraticCurveTo(wv.x - wv.len * 0.15, wv.y - wv.arch + 1.5, wv.x + wv.len * 0.12, wv.y + 1);
    ctx.quadraticCurveTo(wv.x + wv.len * 0.34, wv.y - wv.arch * 0.55 + 1.5, wv.x + wv.len * 0.52, wv.y + 1.8);
  }
  ctx.stroke();

  // Pass B: Sunlit foam crest stroke (single batched draw call)
  inkStroke(ctx, P.foam, isHigh ? 1.3 : 1.0, isHigh ? 0.28 : 0.2);
  ctx.beginPath();
  for (let i = 0; i < waves.length; i++) {
    const wv = waves[i]!;
    if (!wv.foam) continue;
    ctx.moveTo(wv.x - wv.len * 0.44, wv.y);
    ctx.quadraticCurveTo(wv.x - wv.len * 0.12, wv.y - wv.arch, wv.x + wv.len * 0.18, wv.y - 0.5);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** Draw flowing animated Riptide Current channels so players can spot & ride them! */
export function drawRiptideCurrents(
  ctx: CanvasRenderingContext2D,
  currents: RiptideCurrent[],
  camX: number,
  camY: number,
  w: number,
  h: number,
  zoom: number,
  time: number,
  reducedMotion: boolean,
  isHigh: boolean,
): void {
  const halfW = w / zoom / 2 + 300;
  const halfH = h / zoom / 2 + 300;

  for (const cur of currents) {
    const pts = cur.points;
    if (pts.length < 2) continue;

    // Quick view check using wrapped midpoint
    let near = false;
    for (const p of pts) {
      if (
        Math.abs(wrapDelta(p.x - camX, WORLD_SIZE)) < halfW &&
        Math.abs(wrapDelta(p.y - camY, WORLD_SIZE)) < halfH
      ) {
        near = true;
        break;
      }
    }
    if (!near) continue;

    ctx.save();
    // 1. Soft turquoise watercolor channel wash
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = P.currentTint;
    ctx.globalAlpha = isHigh ? 0.28 : 0.21;
    ctx.lineWidth = cur.width * 1.65;
    traceCurrentSpline(ctx, pts);
    ctx.stroke();

    // Inner bright ribbon
    ctx.strokeStyle = P.shoal;
    ctx.globalAlpha = isHigh ? 0.22 : 0.16;
    ctx.lineWidth = cur.width * 0.9;
    traceCurrentSpline(ctx, pts);
    ctx.stroke();

    // 2. Animated flowing hand-inked current stream lines (3 parallel strands)
    const dashOffset = reducedMotion ? 0 : -(time * 92);
    const laneOffsets = isHigh ? [-cur.width * 0.42, 0, cur.width * 0.42] : [0];
    for (let li = 0; li < laneOffsets.length; li++) {
      const off = laneOffsets[li]!;
      ctx.save();
      ctx.setLineDash(li === 1 || !isHigh ? [26, 20] : [16, 24]);
      ctx.lineDashOffset = dashOffset + li * 19;
      inkStroke(ctx, P.foam, li === 1 || !isHigh ? 2.2 : 1.35, li === 1 || !isHigh ? 0.52 : 0.34);
      traceOffsetSpline(ctx, pts, off);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Directional hand-inked flow chevrons drifting along the current
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const t = reducedMotion ? 0.5 : (time * 0.65 + i * 0.37 + cur.phase) % 1;
      const mx = a.x + (b.x - a.x) * t;
      const my = a.y + (b.y - a.y) * t;
      const fade = Math.sin(t * Math.PI);
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(-8, -7.5);
      ctx.lineTo(5, 0);
      ctx.lineTo(-8, 7.5);
      inkStroke(ctx, P.ink, 3.4, 0.45 * fade);
      ctx.stroke();
      inkStroke(ctx, P.foam, 1.9, 0.72 * fade);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }
}

function traceCurrentSpline(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>): void {
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const next = pts[i + 1]!;
    ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
  }
  const last = pts[pts.length - 1]!;
  ctx.lineTo(last.x, last.y);
}

function traceOffsetSpline(
  ctx: CanvasRenderingContext2D,
  pts: Array<{ x: number; y: number }>,
  offset: number,
): void {
  if (Math.abs(offset) < 0.1) {
    traceCurrentSpline(ctx, pts);
    return;
  }
  const shifted: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)]!;
    const next = pts[Math.min(pts.length - 1, i + 1)]!;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    shifted.push({ x: pts[i]!.x + nx * offset, y: pts[i]!.y + ny * offset });
  }
  traceCurrentSpline(ctx, shifted);
}

/** Render active map event (Whirlpool Maelstrom or Sea Fog Bank). */
export function drawMapEventUnder(
  ctx: CanvasRenderingContext2D,
  ev: MapEvent | null,
  time: number,
  reducedMotion: boolean,
): void {
  if (!ev || ev.kind !== 'whirlpool') return;
  ctx.save();
  ctx.translate(ev.x, ev.y);
  const spin = reducedMotion ? 0 : time * 1.45;
  ctx.rotate(spin);

  // Outer swirling teal wash
  const grad = ctx.createRadialGradient(0, 0, 12, 0, 0, ev.radius);
  grad.addColorStop(0, 'rgba(6, 20, 26, 0.88)');
  grad.addColorStop(0.24, 'rgba(13, 43, 54, 0.65)');
  grad.addColorStop(0.65, 'rgba(57, 124, 130, 0.25)');
  grad.addColorStop(1, 'rgba(57, 124, 130, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, ev.radius, 0, Math.PI * 2);
  ctx.fill();

  // Hand-inked spiral foam arms
  for (let arm = 0; arm < 5; arm++) {
    const baseA = (arm / 5) * Math.PI * 2;
    inkStroke(ctx, arm % 2 === 0 ? P.foam : P.ink, arm % 2 === 0 ? 2.2 : 1.8, arm % 2 === 0 ? 0.58 : 0.45);
    ctx.beginPath();
    for (let s = 0; s <= 18; s++) {
      const f = s / 18;
      const r = 16 + f * (ev.radius * 0.86);
      const a = baseA + f * 3.2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  ctx.restore();
}

/** Render Sea Fog Bank & Runner Smoke Screen clouds ABOVE ships for genuine cover! */
export function drawObscuringClouds(
  ctx: CanvasRenderingContext2D,
  ev: MapEvent | null,
  smokeClouds: SmokeCloud[],
  time: number,
  reducedMotion: boolean,
): void {
  // Runner Smoke Screen clouds
  for (const sc of smokeClouds) {
    const fade = Math.min(1, sc.life / 1.2, (sc.maxLife - sc.life + 0.3) * 2.5);
    ctx.save();
    ctx.translate(sc.x, sc.y);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + (reducedMotion ? 0 : time * 0.15);
      const dist = i === 0 ? 0 : sc.radius * 0.44;
      const r = i === 0 ? sc.radius * 0.72 : sc.radius * 0.56;
      const px = Math.cos(a) * dist;
      const py = Math.sin(a) * dist;
      ctx.fillStyle = i % 2 === 0 ? '#d8d3c2' : '#c0c7be';
      ctx.globalAlpha = 0.52 * fade;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 1.3, 0.25 * fade);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Sea Fog Bank map event
  if (ev && ev.kind === 'fog') {
    const fade = Math.min(1, ev.timeLeft / 3, (ev.maxTime - ev.timeLeft) / 2.5);
    ctx.save();
    ctx.translate(ev.x, ev.y);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + (reducedMotion ? 0 : time * 0.05);
      const r = i === 0 ? ev.radius * 0.85 : ev.radius * (0.45 + (i % 3) * 0.12);
      const d = i === 0 ? 0 : ev.radius * 0.46;
      const px = Math.cos(a) * d;
      const py = Math.sin(a) * d;
      const grad = ctx.createRadialGradient(px, py, r * 0.1, px, py, r);
      grad.addColorStop(0, `rgba(226, 224, 210, ${0.56 * fade})`);
      grad.addColorStop(0.68, `rgba(186, 206, 202, ${0.34 * fade})`);
      grad.addColorStop(1, 'rgba(186, 206, 202, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Faint chart border ring around fog bank
    ctx.setLineDash([7, 9]);
    inkStroke(ctx, P.paper, 1.4, 0.28 * fade);
    ctx.beginPath();
    ctx.arc(0, 0, ev.radius * 0.94, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

/** High-quality drifting painted cloud shadows passing over sea & ships. */
export function drawCloudShadows(
  ctx: CanvasRenderingContext2D,
  camX: number,
  camY: number,
  w: number,
  h: number,
  zoom: number,
  time: number,
  windAngle: number,
  reducedMotion: boolean,
): void {
  const clouds = getCloudShadowSprites();
  const cell = 760;
  const halfW = w / zoom / 2 + 420;
  const halfH = h / zoom / 2 + 420;
  const drift = reducedMotion ? 0 : time * 26;
  const driftX = Math.cos(windAngle) * drift;
  const driftY = Math.sin(windAngle) * drift;

  const x0 = Math.floor((camX - halfW - driftX) / cell) * cell;
  const y0 = Math.floor((camY - halfH - driftY) / cell) * cell;
  const x1 = camX + halfW - driftX;
  const y1 = camY + halfH - driftY;

  ctx.save();
  for (let cx = x0; cx <= x1; cx += cell) {
    for (let cy = y0; cy <= y1; cy += cell) {
      const ix = Math.round(cx / cell);
      const iy = Math.round(cy / cell);
      if (hash2(ix, iy, 131) < 0.48) continue;
      const sprite = clouds[Math.abs(ix * 7 + iy * 13) % clouds.length]!;
      const px = cx + hash2(ix, iy, 137) * cell + driftX;
      const py = cy + hash2(ix, iy, 149) * cell + driftY;
      ctx.drawImage(sprite, px - sprite.width / 2, py - sprite.height / 2);
    }
  }
  ctx.restore();
}

/** Spreading double-ribbon foam wake behind ships. */
export function drawWake(
  ctx: CanvasRenderingContext2D,
  points: Array<{ x: number; y: number; age: number; width: number; angle: number; isPlayer: boolean }>,
  isHigh: boolean,
): void {
  if (points.length < 2) return;
  ctx.save();
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) > 150) continue;
    const t = Math.max(0, 1 - b.age / 1.55);
    const spread = b.width * (0.45 + (1 - t) * 1.18);
    const nx = -Math.sin(b.angle);
    const ny = Math.cos(b.angle);
    const pnx = -Math.sin(a.angle);
    const pny = Math.cos(a.angle);
    const prevSpread = a.width * (0.45 + Math.max(0, a.age / 1.55) * 1.18);

    const alpha = t * (b.isPlayer ? 0.56 : 0.4);
    inkStroke(ctx, P.foam, 1.4 + t * 2.1, alpha);
    ctx.beginPath();
    ctx.moveTo(a.x + pnx * prevSpread, a.y + pny * prevSpread);
    ctx.lineTo(b.x + nx * spread, b.y + ny * spread);
    ctx.moveTo(a.x - pnx * prevSpread, a.y - pny * prevSpread);
    ctx.lineTo(b.x - nx * spread, b.y - ny * spread);
    ctx.stroke();

    if (isHigh && i % 2 === 0 && t > 0.28) {
      inkStroke(ctx, P.foam, 1.0, alpha * 0.45);
      ctx.beginPath();
      ctx.moveTo(b.x + nx * spread * 0.55, b.y + ny * spread * 0.55);
      ctx.lineTo(b.x - nx * spread * 0.55, b.y - ny * spread * 0.55);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Flock of hand-inked seabirds banking in formation with NW->SE cast water shadows. */
export function drawGulls(
  ctx: CanvasRenderingContext2D,
  time: number,
  camX: number,
  camY: number,
  reducedMotion: boolean,
  isHigh: boolean,
): void {
  const count = isHigh ? 6 : 3;
  for (let i = 0; i < count; i++) {
    // Cluster into 2 small flocks of 3
    const flock = Math.floor(i / 3);
    const member = i % 3;
    const baseAngle = time * (reducedMotion ? 0 : 0.11 + flock * 0.03) + flock * 3.1;
    const orbitR = 320 + flock * 170;
    const gx = camX + Math.cos(baseAngle) * orbitR + (member - 1) * 26;
    const gy = camY + Math.sin(baseAngle * 0.85) * (orbitR * 0.72) + Math.abs(member - 1) * 18;
    const flap = reducedMotion ? 0.15 : Math.sin(time * 5.2 + i * 1.9) * 3.8;
    const heading = baseAngle + Math.PI / 2;

    // Consistent NW->SE cast water shadow
    ctx.save();
    ctx.translate(gx + SUN_SHADOW_X * 32, gy + SUN_SHADOW_Y * 32);
    ctx.rotate(heading);
    inkStroke(ctx, P.ink, 1.7, 0.22);
    ctx.beginPath();
    ctx.moveTo(-7, 2);
    ctx.quadraticCurveTo(-3, -2 + flap * 0.4, 0, 0);
    ctx.quadraticCurveTo(3, -2 + flap * 0.4, 7, 2);
    ctx.stroke();
    ctx.restore();

    // Bird silhouette with ink contour + warm cream wings
    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(heading);
    inkStroke(ctx, P.ink, 3.0, 0.6);
    ctx.beginPath();
    ctx.moveTo(-8, 2);
    ctx.quadraticCurveTo(-3.5, -3 + flap, 0, 0);
    ctx.quadraticCurveTo(3.5, -3 + flap, 8, 2);
    ctx.stroke();
    inkStroke(ctx, P.paper, 1.5, 0.92);
    ctx.stroke();
    ctx.restore();
  }
}

/** Subtle aged-chart paper grain + warm vignette overlay in screen space (pre-baked for 60fps). */
export function drawPaperGrainOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  isHigh: boolean,
): void {
  const overlay = getBakedOverlay(isHigh);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.drawImage(overlay, 0, 0, w, h);
  ctx.restore();
}

/** Live hand-inked Wind Compass Rose in screen corner showing current wind vector. */
export function drawWindCompassRose(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  wind: WindState,
): void {
  ctx.save();
  ctx.translate(cx, cy);

  // Parchment disk with double ink border
  ctx.fillStyle = 'rgba(232, 220, 196, 0.86)';
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  inkStroke(ctx, P.ink, 2.0, 0.92);
  ctx.stroke();
  inkStroke(ctx, P.ink, 0.9, 0.45);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle 4-point compass star
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 2);
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.72);
    ctx.lineTo(r * 0.14, 0);
    ctx.lineTo(0, r * 0.14);
    ctx.closePath();
    ctx.fillStyle = i === 0 ? P.ink : 'rgba(13, 43, 54, 0.35)';
    ctx.fill();
    ctx.restore();
  }

  // Animated rust-red wind arrow pointing in prevailing wind direction
  ctx.save();
  ctx.rotate(wind.angle);
  inkStroke(ctx, P.ink, 3.2, 0.85);
  ctx.beginPath();
  ctx.moveTo(-r * 0.56, 0);
  ctx.lineTo(r * 0.62, 0);
  ctx.stroke();

  ctx.fillStyle = P.rust;
  ctx.beginPath();
  ctx.moveTo(r * 0.72, 0);
  ctx.lineTo(r * 0.22, -r * 0.24);
  ctx.lineTo(r * 0.34, 0);
  ctx.lineTo(r * 0.22, r * 0.24);
  ctx.closePath();
  ctx.fill();
  inkStroke(ctx, P.ink, 1.3, 0.95);
  ctx.stroke();

  // Tail fletching
  inkStroke(ctx, P.rust, 2.0, 0.92);
  ctx.beginPath();
  ctx.moveTo(-r * 0.56, 0);
  ctx.lineTo(r * 0.34, 0);
  ctx.stroke();
  ctx.restore();

  // Crisp "WIND" caption underneath
  ctx.font = '700 9px Fondamento, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = P.ink;
  ctx.strokeText('WIND', 0, r + 4);
  ctx.fillStyle = P.paper;
  ctx.fillText('WIND', 0, r + 4);

  ctx.restore();
}

/** Off-screen edge-of-screen inked pointer toward active Map Event or Bounty leader. */
export function drawEventEdgeIndicator(
  ctx: CanvasRenderingContext2D,
  camX: number,
  camY: number,
  w: number,
  h: number,
  zoom: number,
  targetX: number,
  targetY: number,
  label: string,
  accentColor: string,
): void {
  const dx = wrapDelta(targetX - camX, WORLD_SIZE);
  const dy = wrapDelta(targetY - camY, WORLD_SIZE);
  const sx = w / 2 + dx * zoom;
  const sy = h / 2 + dy * zoom;
  // Already visible on screen? Skip edge pointer.
  const margin = 46;
  if (sx >= margin && sx <= w - margin && sy >= margin && sy <= h - margin) return;

  const ang = Math.atan2(dy, dx);
  const padX = Math.max(40, w / 2 - 64);
  const padY = Math.max(40, h / 2 - 68);
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const scale = Math.min(
    Math.abs(cos) > 0.001 ? padX / Math.abs(cos) : 9999,
    Math.abs(sin) > 0.001 ? padY / Math.abs(sin) : 9999,
  );
  const px = w / 2 + cos * scale;
  const py = h / 2 + sin * scale;
  const distM = Math.round(Math.hypot(dx, dy) / 10);

  ctx.save();
  ctx.translate(px, py);

  // Parchment diamond badge + directional arrow
  ctx.save();
  ctx.rotate(ang);
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.moveTo(18, 0);
  ctx.lineTo(4, -9);
  ctx.lineTo(7, 0);
  ctx.lineTo(4, 9);
  ctx.closePath();
  ctx.fill();
  inkStroke(ctx, P.ink, 1.6, 0.95);
  ctx.stroke();
  ctx.restore();

  // Crisp label pulled safely inward
  ctx.font = '700 10.5px Fondamento, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = `${label} · ${distM}m`;
  const lx = -cos * 30;
  const ly = -sin * 18;
  ctx.lineWidth = 3.2;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = P.ink;
  ctx.strokeText(text, lx, ly);
  ctx.fillStyle = P.paper;
  ctx.fillText(text, lx, ly);
  ctx.restore();
}
