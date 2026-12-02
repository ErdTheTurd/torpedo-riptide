/**
 * Hand-drawn ink helpers: wobble, hatch, jittered strokes.
 * Designed to look illustrated, not procedural-slop.
 */

export function wobblePath(
  ctx: CanvasRenderingContext2D,
  points: Array<{ x: number; y: number }>,
  amp: number,
  seed: number,
  closed = false,
): void {
  if (points.length < 2) return;
  ctx.beginPath();
  const p0 = points[0]!;
  ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const j = Math.sin(seed * 12.9898 + i * 78.233) * amp;
    const j2 = Math.cos(seed * 4.1 + i * 19.2) * amp * 0.55;
    ctx.quadraticCurveTo(mx + nx * j + ny * j2 * 0.3, my + ny * j - nx * j2 * 0.3, b.x, b.y);
  }
  if (closed) {
    const a = points[points.length - 1]!;
    const b = points[0]!;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const j = Math.sin(seed * 9.1) * amp;
    ctx.quadraticCurveTo(mx + j, my - j * 0.5, b.x, b.y);
    ctx.closePath();
  }
}

export function inkStroke(
  ctx: CanvasRenderingContext2D,
  color: string,
  width: number,
  alpha = 1,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.globalAlpha = alpha;
}

export function hatchRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  spacing: number,
  angle: number,
  color: string,
  alpha = 0.25,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(angle);
  inkStroke(ctx, color, 1, alpha);
  const span = Math.hypot(w, h);
  for (let i = -span; i < span; i += spacing) {
    ctx.beginPath();
    ctx.moveTo(-span, i + Math.sin(i * 0.2) * 1.2);
    ctx.lineTo(span, i + Math.cos(i * 0.15) * 1.2);
    ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** Slight per-frame boil for living ink (respect reduced motion via amp). */
export function boil(seed: number, t: number, amp: number): number {
  return Math.sin(t * 7.3 + seed * 3.1) * amp + Math.sin(t * 11.1 + seed) * amp * 0.4;
}

export function jaggedEllipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed: number,
  n = 14,
): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const j = 1 + Math.sin(seed + i * 2.7) * 0.08 + Math.cos(seed * 1.3 + i) * 0.05;
    pts.push({
      x: cx + Math.cos(a) * rx * j,
      y: cy + Math.sin(a) * ry * j,
    });
  }
  return pts;
}
