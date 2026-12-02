export interface Vec2 {
  x: number;
  y: number;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function angleDiff(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function len(x: number, y: number): number {
  return Math.hypot(x, y);
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function wrapWorld(v: number, size: number): number {
  const half = size / 2;
  if (v > half) return v - size;
  if (v < -half) return v + size;
  return v;
}

export const wrapCoord = wrapWorld;

export function wrapDelta(d: number, size: number): number {
  const half = size / 2;
  if (d > half) return d - size;
  if (d < -half) return d + size;
  return d;
}

export function wrapDist(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  size: number,
): { dx: number; dy: number; d: number } {
  const dx = wrapDelta(bx - ax, size);
  const dy = wrapDelta(by - ay, size);
  return { dx, dy, d: Math.hypot(dx, dy) };
}

export function headingTo(dx: number, dy: number): number {
  return Math.atan2(dy, dx);
}

export function moveTowardAngle(current: number, target: number, maxDelta: number): number {
  const d = angleDiff(current, target);
  if (Math.abs(d) <= maxDelta) return normalizeAngle(target);
  return normalizeAngle(current + Math.sign(d) * maxDelta);
}

export function vec(x: number, y: number): Vec2 {
  return { x, y };
}
