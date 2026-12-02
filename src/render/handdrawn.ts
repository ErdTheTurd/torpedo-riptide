import { P } from './palette';

export function inkStroke(
  ctx: CanvasRenderingContext2D,
  color: string = P.ink,
  width = 1.6,
  alpha = 1,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = alpha;
}

/** Deterministic fast hash in [0, 1). */
export function hash2(x: number, y: number, seed = 0): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 2D value noise in [0, 1] with periodic wrap for seamless tiling. */
export function periodicNoise2D(
  x: number,
  y: number,
  period: number,
  seed: number,
): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Quantized ~10fps line-boil offset for hand-drawn animation (0 when disabled). */
export function boilOffset(
  seed: number,
  boilFrame: number,
  amp: number,
): { dx: number; dy: number } {
  if (boilFrame < 0 || amp <= 0) return { dx: 0, dy: 0 };
  const a = hash2(seed, boilFrame, 71) - 0.5;
  const b = hash2(seed + 19, boilFrame, 97) - 0.5;
  return { dx: a * amp * 2, dy: b * amp * 2 };
}

/** Hand-wobbled closed polygon using smooth quadratic curves. */
export function wobblePolygon(
  ctx: CanvasRenderingContext2D,
  pts: Array<{ x: number; y: number }>,
  jitter = 0.9,
  seed = 1,
): void {
  if (pts.length < 3) return;
  const n = pts.length;
  const j = (i: number) => (Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453) % 1;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const mx = (a.x + b.x) / 2 + j(i * 3) * jitter;
    const my = (a.y + b.y) / 2 + j(i * 3 + 1) * jitter;
    if (i === 0) ctx.moveTo(mx, my);
    else ctx.quadraticCurveTo(a.x, a.y, mx, my);
  }
  const first = pts[0]!;
  const second = pts[1]!;
  ctx.quadraticCurveTo(
    first.x,
    first.y,
    (first.x + second.x) / 2 + j(0) * jitter,
    (first.y + second.y) / 2 + j(1) * jitter,
  );
  ctx.closePath();
}

/**
 * Variable-weight hand-inked outline around a polygon or point loop.
 * Draws each segment with subtly varying pen pressure (thicker on SE shadow side).
 */
export function variableInkLoop(
  ctx: CanvasRenderingContext2D,
  pts: Array<{ x: number; y: number }>,
  baseWidth = 2.0,
  color = P.ink,
  alpha = 0.95,
  seed = 1,
  boilFrame = -1,
  boilAmp = 0,
): void {
  const n = pts.length;
  if (n < 2) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = alpha;
  for (let i = 0; i < n; i++) {
    const p0 = pts[i]!;
    const p1 = pts[(i + 1) % n]!;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    // Outward normal (assuming clockwise points)
    const nx = dy / len;
    const ny = -dx / len;
    // Shadow-side segments (facing SE) get heavier ink pen weight
    const shadowBias = Math.max(0, nx * 0.7 + ny * 0.7);
    const jitter = (hash2(i, seed, 31) - 0.5) * 0.45;
    const w = Math.max(0.7, baseWidth * (0.78 + shadowBias * 0.55 + jitter));
    const b0 = boilOffset(seed * 31 + i, boilFrame, boilAmp);
    const b1 = boilOffset(seed * 31 + ((i + 1) % n), boilFrame, boilAmp);
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(p0.x + b0.dx, p0.y + b0.dy);
    ctx.lineTo(p1.x + b1.dx, p1.y + b1.dy);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Watercolor wash fill inside the current clip/path:
 * fills base pigment, adds soft wet-edge pigment pooling along the interior edge,
 * and overlays gentle warm/cool blotches.
 */
export function watercolorWashFill(
  ctx: CanvasRenderingContext2D,
  baseColor: string,
  edgeColor: string,
  cx: number,
  cy: number,
  radius: number,
  edgeWidth = 4,
  edgeAlpha = 0.28,
): void {
  ctx.fillStyle = baseColor;
  ctx.fill();
  ctx.save();
  ctx.clip();
  // Subtle directional sunlit vs cool shade wash
  const grad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
  grad.addColorStop(0, 'rgba(255, 248, 232, 0.14)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
  grad.addColorStop(1, 'rgba(13, 43, 54, 0.16)');
  ctx.fillStyle = grad;
  ctx.fillRect(cx - radius * 1.5, cy - radius * 1.5, radius * 3, radius * 3);

  // Soft wet-edge darkening ring along path boundary
  ctx.strokeStyle = edgeColor;
  ctx.lineWidth = edgeWidth;
  ctx.globalAlpha = edgeAlpha;
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws fine hand-inked parallel hatching (and optional cross-hatching)
 * inside the currently clipped region.
 */
export function drawInkHatching(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  spacing = 4.5,
  angle = Math.PI * 0.24,
  color: string = P.ink,
  alpha = 0.24,
  cross = false,
  seed = 7,
): void {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const span = Math.hypot(x1 - x0, y1 - y0) * 0.6;
  const pass = (ang: number, passAlpha: number, passSeed: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    inkStroke(ctx, color, 0.9, passAlpha);
    ctx.beginPath();
    let idx = 0;
    for (let y = -span; y <= span; y += spacing) {
      const wob = (hash2(idx++, passSeed, 13) - 0.5) * 1.1;
      ctx.moveTo(-span, y + wob);
      ctx.quadraticCurveTo(0, y - wob * 0.6, span, y + wob * 0.8);
    }
    ctx.stroke();
    ctx.restore();
  };
  pass(angle, alpha, seed);
  if (cross) {
    pass(angle + Math.PI * 0.48, alpha * 0.62, seed + 41);
  }
}

export function hatchFill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  spacing = 5,
  alpha = 0.22,
): void {
  ctx.save();
  inkStroke(ctx, P.ink, 1, alpha);
  ctx.beginPath();
  for (let i = -h; i < w + h; i += spacing) {
    ctx.moveTo(x + i, y);
    ctx.lineTo(x + i - h, y + h);
  }
  ctx.stroke();
  ctx.restore();
}
