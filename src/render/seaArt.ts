import { WORLD_SIZE } from '../game/constants';
import { wrapDelta } from '../game/math';
import { resolveCosmetics } from '../game/cosmetics';
import type { MapEvent, RiptideCurrent, ShipState, SmokeCloud, WindState } from '../game/types';
import { hash2, inkStroke } from './handdrawn';
import { teamColor } from '../game/teams';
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


const whirlpoolWash = new Map<number, HTMLCanvasElement>();
function getWhirlpoolWash(radius: number): HTMLCanvasElement {
  const key = Math.max(40, Math.round(radius / 8) * 8);
  const hit = whirlpoolWash.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = key * 2;
  c.height = key * 2;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(key, key, 12, key, key, key);
  grad.addColorStop(0, 'rgba(6, 20, 26, 0.88)');
  grad.addColorStop(0.24, 'rgba(13, 43, 54, 0.65)');
  grad.addColorStop(0.65, 'rgba(57, 124, 130, 0.25)');
  grad.addColorStop(1, 'rgba(57, 124, 130, 0)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(key, key, key, 0, Math.PI * 2);
  g.fill();
  whirlpoolWash.set(key, c);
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
  const decoCell = 520;
  const kx0 = Math.floor(x0 / decoCell) * decoCell;
  const ky0 = Math.floor(y0 / decoCell) * decoCell;
  for (let cx = kx0; cx <= x1; cx += decoCell) {
    for (let cy = ky0; cy <= y1; cy += decoCell) {
      const ix = Math.round(cx / decoCell);
      const iy = Math.round(cy / decoCell);
      const roll = hash2(ix, iy, 17);
      if (roll < 0.78) continue;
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
  const waveCell = isHigh ? 200 : 260;
  const wx0 = Math.floor(x0 / waveCell) * waveCell;
  const wy0 = Math.floor(y0 / waveCell) * waveCell;
  const speed = reducedMotion ? 0 : 1.35;

  const waves: Array<{ x: number; y: number; len: number; arch: number; foam: boolean }> = [];
  for (let cx = wx0; cx <= x1; cx += waveCell) {
    for (let cy = wy0; cy <= y1; cy += waveCell) {
      const ix = Math.round(cx / waveCell);
      const iy = Math.round(cy / waveCell);
      if (hash2(ix, iy, 53) < (isHigh ? 0.55 : 0.68)) continue;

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

  // Prefer the closest couple of channels so distant current ink stays cheap
  const ranked: Array<{ cur: (typeof currents)[number]; dist: number }> = [];
  for (const cur of currents) {
    const pts = cur.points;
    if (pts.length < 2) continue;
    let near = false;
    let best = Infinity;
    for (const p of pts) {
      const dx = Math.abs(wrapDelta(p.x - camX, WORLD_SIZE));
      const dy = Math.abs(wrapDelta(p.y - camY, WORLD_SIZE));
      if (dx < halfW && dy < halfH) {
        near = true;
        best = Math.min(best, Math.hypot(dx, dy));
      }
    }
    if (near) ranked.push({ cur, dist: best });
  }
  ranked.sort((a, b) => a.dist - b.dist);
  const drawList = ranked.slice(0, isHigh ? 3 : 2);
  for (const { cur } of drawList) {
    const pts = cur.points;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Soft watercolor tint only — no hard-edged lane / border band
    ctx.strokeStyle = P.currentTint;
    ctx.globalAlpha = isHigh ? 0.13 : 0.11;
    ctx.lineWidth = cur.width * (isHigh ? 1.7 : 1.45);
    traceCurrentSpline(ctx, pts);
    ctx.stroke();
    ctx.strokeStyle = P.shoal;
    ctx.globalAlpha = isHigh ? 0.1 : 0.08;
    ctx.lineWidth = cur.width * 0.7;
    traceCurrentSpline(ctx, pts);
    ctx.stroke();

    // Wavy, broken streamlines that read as flowing water (capped for frame budget)
    const strandCount = 1;
    for (let li = 0; li < strandCount; li++) {
      const lateral = (li - (strandCount - 1) / 2) * cur.width * (isHigh ? 0.26 : 0.2);
      const phase = cur.phase + li * 1.35;
      const samples = sampleCurrentFlow(pts, lateral, time, phase, reducedMotion, isHigh);
      inkStroke(ctx, P.inkSoft, isHigh ? 1.7 : 1.45, isHigh ? 0.4 : 0.34);
      strokeBrokenStream(ctx, samples, 0.5 + (li % 2) * 0.08);
      if (isHigh) {
        inkStroke(ctx, P.foam, 1.1, 0.48);
        strokeBrokenStream(ctx, samples, 0.4);
      }
    }

    // Curling ink flow ticks drifting along the channel
    const tickStep = isHigh ? 3 : 4;
    for (let i = 0; i < pts.length - 1; i += tickStep) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const t = reducedMotion ? 0.45 : (time * 0.55 + i * 0.31 + cur.phase) % 1;
      const mx = a.x + (b.x - a.x) * t;
      const my = a.y + (b.y - a.y) * t;
      const fade = Math.sin(t * Math.PI);
      const side = (hash2(cur.id, i, 11) - 0.5) * cur.width * 0.34;
      ctx.save();
      ctx.translate(mx + Math.cos(ang + Math.PI / 2) * side, my + Math.sin(ang + Math.PI / 2) * side);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(-5.5, -4.8);
      ctx.quadraticCurveTo(-0.8, -0.6, 6.2, 1.2);
      ctx.moveTo(-4.2, 5.0);
      ctx.quadraticCurveTo(0.2, 1.5, 5.0, -0.8);
      inkStroke(ctx, P.ink, 2.2, 0.42 * fade);
      ctx.stroke();
      inkStroke(ctx, P.foam, 1.25, 0.7 * fade);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }
}

function sampleCurrentFlow(
  pts: Array<{ x: number; y: number }>,
  lateral: number,
  time: number,
  phase: number,
  reducedMotion: boolean,
  isHigh: boolean,
): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  const step = isHigh ? 28 : 36;
  let traveled = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy) || 1;
    const nx = -dy / segLen;
    const ny = dx / segLen;
    for (let d = 0; d < segLen; d += step) {
      const f = d / segLen;
      const wave = reducedMotion ? 0 : Math.sin(traveled * 0.055 + time * 1.85 + phase) * (isHigh ? 11 : 7.5);
      const lat = lateral + wave;
      out.push({ x: a.x + dx * f + nx * lat, y: a.y + dy * f + ny * lat });
      traveled += step;
    }
  }
  const last = pts[pts.length - 1]!;
  out.push({ x: last.x, y: last.y });
  return out;
}

function strokeBrokenStream(
  ctx: CanvasRenderingContext2D,
  samples: Array<{ x: number; y: number }>,
  drawFrac: number,
): void {
  if (samples.length < 2) return;
  let drawing = false;
  for (let i = 0; i < samples.length; i++) {
    const keep = hash2(Math.floor(samples[i]!.x), Math.floor(samples[i]!.y), 41) < drawFrac;
    if (keep) {
      const p = samples[i]!;
      if (!drawing) {
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        drawing = true;
      } else {
        ctx.lineTo(p.x, p.y);
      }
    } else if (drawing) {
      ctx.stroke();
      drawing = false;
    }
  }
  if (drawing) ctx.stroke();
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

  // Outer swirling teal wash (sprite-cached by radius bucket)
  const wash = getWhirlpoolWash(ev.radius);
  ctx.drawImage(wash, -ev.radius, -ev.radius, ev.radius * 2, ev.radius * 2);

  // Hand-inked spiral foam arms
  for (let arm = 0; arm < 3; arm++) {
    const baseA = (arm / 3) * Math.PI * 2;
    inkStroke(ctx, arm % 2 === 0 ? P.foam : P.ink, arm % 2 === 0 ? 2.2 : 1.8, arm % 2 === 0 ? 0.58 : 0.45);
    ctx.beginPath();
    for (let s = 0; s <= 12; s++) {
      const f = s / 12;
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

/** Render Sea Fog Bank & Runner Smoke Screen as hand-inked puffs ABOVE ships. */
export function drawObscuringClouds(
  ctx: CanvasRenderingContext2D,
  ev: MapEvent | null,
  smokeClouds: SmokeCloud[],
  time: number,
  reducedMotion: boolean,
  isHigh: boolean,
  viewerId: number | null,
  ships: ShipState[] = [],
): void {
  for (const sc of smokeClouds) {
    const lifeFade = Math.min(1, sc.life / 1.35, (sc.maxLife - sc.life + 0.35) * 2.2);
    const age = 1 - sc.life / Math.max(0.01, sc.maxLife);
    const grow = 1 + age * 0.38;
    const own = viewerId !== null && sc.ownerId === viewerId;
    // Owner keeps enemy ships faintly readable; denser for everyone else. Bots still can't target through it.
    const fillMul = own ? 0.24 : isHigh ? 0.4 : 0.36;
    const puffCount = isHigh ? 3 : 2;
    const owner = ships.find((s) => s.id === sc.ownerId);
    const trailTint = owner ? resolveCosmetics(owner.cosmetics).trailTint : null;
    ctx.save();
    ctx.translate(sc.x, sc.y);
    for (let i = 0; i < puffCount; i++) {
      const seed = sc.id * 17 + i * 13;
      const spin = reducedMotion ? 0 : time * (0.11 + hash2(seed, 2, 5) * 0.08);
      const a = (i / puffCount) * Math.PI * 2 + spin + sc.id * 0.2;
      const dist = i === 0 ? 0 : sc.radius * (0.28 + hash2(seed, 3, 7) * 0.34) * grow;
      const drift = reducedMotion ? 0 : Math.sin(time * 0.9 + seed) * 4;
      const px = Math.cos(a) * dist + Math.cos(a + 1.2) * drift;
      const py = Math.sin(a) * dist - age * 10 + Math.sin(a + 0.6) * drift * 0.6;
      const r = (i === 0 ? sc.radius * 0.42 : sc.radius * (0.22 + hash2(seed, 4, 9) * 0.2)) * grow;
      const puffAlpha = lifeFade * fillMul * (0.75 + hash2(seed, 5, 3) * 0.25) * (1 - age * 0.35);
      drawInkSmokePuff(ctx, px, py, r, seed, time, puffAlpha, isHigh, reducedMotion, trailTint);
    }
    ctx.restore();
  }

  if (ev && ev.kind === 'fog') {
    const fade = Math.min(1, ev.timeLeft / 3, (ev.maxTime - ev.timeLeft) / 2.5);
    const fogCount = isHigh ? 5 : 3;
    ctx.save();
    ctx.translate(ev.x, ev.y);
    for (let i = 0; i < fogCount; i++) {
      const seed = 900 + i * 19 + Math.floor(ev.x);
      const a = (i / fogCount) * Math.PI * 2 + (reducedMotion ? 0 : time * 0.04);
      const d = i === 0 ? 0 : ev.radius * (0.32 + (i % 3) * 0.1);
      const px = Math.cos(a) * d;
      const py = Math.sin(a) * d;
      const r = i === 0 ? ev.radius * 0.62 : ev.radius * (0.34 + (i % 3) * 0.08);
      drawInkSmokePuff(ctx, px, py, r, seed, time, fade * (isHigh ? 0.38 : 0.32), isHigh, reducedMotion);
    }
    ctx.restore();
  }
}

/** Irregular lumpy ink puff with soft parchment fill + optional hatching. */
export function drawInkSmokePuff(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  seed: number,
  time: number,
  alpha: number,
  isHigh: boolean,
  reducedMotion: boolean,
  tint: string | null = null,
): void {
  if (alpha < 0.02 || radius < 1) return;
  const lobes = isHigh ? 6 : 4;
  const boil = reducedMotion ? 0 : Math.floor(time * 5);
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < lobes; i++) {
    const t = i / lobes;
    const ang = t * Math.PI * 2 + hash2(seed, i, 8) * 0.35;
    // Strong radius variation so lobes read as ink blobs, not discs
    const wob = 0.42 + hash2(seed, i + boil, 21) * 0.95;
    const rr = radius * wob;
    const jx = (hash2(seed + 3, i, 33) - 0.5) * radius * 0.22;
    const jy = (hash2(seed + 5, i, 34) - 0.5) * radius * 0.22;
    pts.push({ x: x + Math.cos(ang) * rr + jx, y: y + Math.sin(ang) * rr + jy });
  }

  const buildPath = () => {
    ctx.beginPath();
    for (let i = 0; i < lobes; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % lobes]!;
      const c = pts[(i + 2) % lobes]!;
      const mx = (a.x + b.x) * 0.5 + (hash2(seed, i + 40, 2) - 0.5) * radius * 0.12;
      const my = (a.y + b.y) * 0.5 + (hash2(seed, i + 41, 2) - 0.5) * radius * 0.12;
      if (i === 0) ctx.moveTo(mx, my);
      else ctx.quadraticCurveTo(a.x, a.y, mx, my);
      // Extra notch every other lobe for a lumpy silhouette
      if (i % 2 === 0) {
        const nx = (mx + b.x) * 0.5 + Math.cos((i / lobes) * Math.PI * 2) * radius * 0.08;
        const ny = (my + b.y) * 0.5 + Math.sin((i / lobes) * Math.PI * 2) * radius * 0.08;
        ctx.quadraticCurveTo((mx + c.x) * 0.25 + b.x * 0.5, (my + c.y) * 0.25 + b.y * 0.5, nx, ny);
      }
    }
    ctx.closePath();
  };

  ctx.save();
  buildPath();
  if (tint) {
    ctx.fillStyle = tint;
    ctx.globalAlpha = alpha * 0.85;
  } else {
    ctx.fillStyle = seed % 2 === 0 ? 'rgba(210, 204, 184, 1)' : 'rgba(188, 198, 192, 1)';
    ctx.globalAlpha = alpha;
  }
  ctx.fill();

  if (isHigh) {
    ctx.save();
    buildPath();
    ctx.clip();
    inkStroke(ctx, P.inkSoft, 1.15, Math.min(0.7, alpha * 0.85));
    const hatch = Math.max(2, Math.floor(radius / 9));
    ctx.beginPath();
    for (let h = -hatch; h <= hatch; h++) {
      const o = h * 7.2;
      const skew = (hash2(seed, h + 90, 6) - 0.5) * 8;
      ctx.moveTo(x - radius * 1.1 + skew, y - radius * 0.85 + o);
      ctx.lineTo(x + radius * 1.05 + skew, y + radius * 0.2 + o);
    }
    ctx.stroke();
    ctx.restore();
  }

  buildPath();
  inkStroke(ctx, P.inkSoft, isHigh ? 2.85 : 2.3, Math.min(0.95, Math.max(0.62, alpha * 2.1)));
  ctx.stroke();
  // Second lighter pass for uneven pen pressure
  if (isHigh) {
    buildPath();
    inkStroke(ctx, P.ink, 1.2, Math.min(0.45, alpha * 0.9));
    ctx.stroke();
  }
  ctx.restore();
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
  points: Array<{ x: number; y: number; age: number; width: number; angle: number; isPlayer: boolean; tint?: string | null }>,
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
    inkStroke(ctx, b.tint || P.foam, 1.4 + t * 2.1, alpha);
    ctx.beginPath();
    ctx.moveTo(a.x + pnx * prevSpread, a.y + pny * prevSpread);
    ctx.lineTo(b.x + nx * spread, b.y + ny * spread);
    ctx.moveTo(a.x - pnx * prevSpread, a.y - pny * prevSpread);
    ctx.lineTo(b.x - nx * spread, b.y - ny * spread);
    ctx.stroke();

    if (isHigh && i % 2 === 0 && t > 0.28) {
      inkStroke(ctx, b.tint || P.foam, 1.0, alpha * 0.45);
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

/**
 * Pushes an edge anchor out of the HUD panels that sit over the canvas edges
 * (leaderboard, status chips, hull bar, prompt bar, wind compass). Boxes are the desktop layout.
 */
function clearOfHud(px: number, py: number, w: number, h: number): [number, number] {
  let x = px;
  let y = py;
  if (x > w - 250 && y < 290) y = 290;
  if (x < 390 && y < 64) y = 64;
  if (x < 320 && y > h - 110) x = 320;
  if (x > w / 2 - 240 && x < w / 2 + 240 && y > h - 96) y = h - 96;
  if (x > w - 96 && y > h - 120) y = h - 120;
  return [x, y];
}

/** Screen pixels over which a human pointer fades out as its ship reaches the view. */
const HUMAN_POINTER_FADE_PX = 90;

/**
 * Edge pointer toward an off-screen human ship: hand-drawn teal arrow with name and distance.
 * Fades out as the ship crosses into view and vanishes once it is fully on screen.
 */
export function drawHumanEdgeArrow(
  ctx: CanvasRenderingContext2D,
  camX: number,
  camY: number,
  w: number,
  h: number,
  zoom: number,
  targetX: number,
  targetY: number,
  label: string,
  seed: number,
  /** Team id when the ship is a teammate: arrow takes the team color and the label gets an ALLY tag. */
  allyTeam = 0,
): void {
  const dx = wrapDelta(targetX - camX, WORLD_SIZE);
  const dy = wrapDelta(targetY - camY, WORLD_SIZE);
  const sx = w / 2 + dx * zoom;
  const sy = h / 2 + dy * zoom;
  const outside = Math.hypot(Math.max(0, -sx, sx - w), Math.max(0, -sy, sy - h));
  const alpha = Math.min(1, outside / HUMAN_POINTER_FADE_PX);
  if (alpha <= 0.02) return;

  const ang = Math.atan2(dy, dx);
  const padX = Math.max(40, w / 2 - 64);
  const padY = Math.max(40, h / 2 - 68);
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const scale = Math.min(
    Math.abs(cos) > 0.001 ? padX / Math.abs(cos) : 9999,
    Math.abs(sin) > 0.001 ? padY / Math.abs(sin) : 9999,
  );
  const [px, py] = clearOfHud(w / 2 + cos * scale, h / 2 + sin * scale, w, h);
  const distM = Math.round(Math.hypot(dx, dy) / 10);
  const j = (k: number) => (hash2(seed, k, 7) - 0.5) * 1.6;

  ctx.save();
  ctx.translate(px, py);

  ctx.save();
  ctx.rotate(ang);
  ctx.scale(1.45, 1.45);
  const shaft = new Path2D();
  shaft.moveTo(-12 + j(1), 0.6 + j(2) * 0.4);
  shaft.quadraticCurveTo(-3 + j(3), -1.6 + j(4) * 0.5, 7 + j(5), 0.2 + j(6) * 0.4);
  inkStroke(ctx, P.ink, 3.4, alpha * 0.9);
  ctx.stroke(shaft);
  const arrowColor = allyTeam > 0 ? teamColor(allyTeam) : P.humanPointer;
  inkStroke(ctx, arrowColor, 1.6, alpha);
  ctx.stroke(shaft);
  const head = new Path2D();
  head.moveTo(13 + j(7), 0.3 + j(8) * 0.4);
  head.lineTo(3.2 + j(9), -7.4 + j(10));
  head.lineTo(5.6 + j(11), 0.4);
  head.lineTo(3.0 + j(12), 7.2 + j(13));
  head.closePath();
  ctx.fillStyle = arrowColor;
  ctx.globalAlpha = alpha;
  ctx.fill(head);
  inkStroke(ctx, P.ink, 1.0, alpha);
  ctx.stroke(head);
  ctx.restore();

  ctx.font = '700 10.5px Fondamento, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = `${allyTeam > 0 ? 'ALLY ' : ''}${label} · ${distM}m`;
  const lx = -cos * 30;
  const ly = -sin * 18;
  ctx.lineWidth = 3.2;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = P.ink;
  ctx.globalAlpha = alpha;
  ctx.strokeText(text, lx, ly);
  ctx.fillStyle = P.paperWarm;
  ctx.fillText(text, lx, ly);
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
