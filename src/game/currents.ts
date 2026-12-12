import { CURRENT_COUNT, WORLD_SIZE } from './constants';
import { wrapCoord, wrapDelta } from './math';
import type { Rng } from './rng';
import type { Island, RiptideCurrent, WindState } from './types';

export interface CurrentSample {
  vx: number;
  vy: number;
  inCurrent: boolean;
  strength: number;
  tangentAngle: number;
}

/** Generate flowing organic riptide channels across the sea, weaving around islands. */
export function generateCurrents(rng: Rng, islands: Island[]): RiptideCurrent[] {
  const currents: RiptideCurrent[] = [];
  const half = WORLD_SIZE / 2;

  for (let i = 0; i < CURRENT_COUNT; i++) {
    // Guarantee current #0 flows right near spawn so the player discovers riptides immediately!
    let sx: number;
    let sy: number;
    let heading: number;
    if (i === 0) {
      sx = -260;
      sy = 165;
      heading = -0.22;
    } else if (i === 1) {
      sx = 340;
      sy = -380;
      heading = 1.95;
    } else {
      sx = rng.range(-half * 0.78, half * 0.78);
      sy = rng.range(-half * 0.78, half * 0.78);
      heading = rng.range(0, Math.PI * 2);
    }

    const segs = 10;
    const stepLen = rng.range(105, 138);
    const pts: Array<{ x: number; y: number }> = [{ x: sx, y: sy }];
    let cx = sx;
    let cy = sy;
    let ang = heading;

    for (let s = 1; s <= segs; s++) {
      // Gentle S-curve meander
      ang += Math.sin(s * 0.7 + i * 1.9) * 0.24 + rng.range(-0.14, 0.14);
      let nx = cx + Math.cos(ang) * stepLen;
      let ny = cy + Math.sin(ang) * stepLen;

      // Gently deflect around nearby islands so currents feel natural
      for (const isl of islands) {
        const dx = wrapDelta(nx - isl.x, WORLD_SIZE);
        const dy = wrapDelta(ny - isl.y, WORLD_SIZE);
        const d = Math.hypot(dx, dy);
        const safe = isl.radius + 95;
        if (d < safe && d > 0.1) {
          nx += (dx / d) * (safe - d);
          ny += (dy / d) * (safe - d);
        }
      }
      cx = wrapCoord(nx, WORLD_SIZE);
      cy = wrapCoord(ny, WORLD_SIZE);
      // Avoid wrapping jumps across world seam inside a single channel
      const prev = pts[pts.length - 1]!;
      if (Math.hypot(cx - prev.x, cy - prev.y) > stepLen * 2.4) break;
      pts.push({ x: cx, y: cy });
    }

    if (pts.length >= 4) {
      currents.push({
        id: i + 1,
        points: pts,
        width: rng.range(64, 86),
        strength: rng.range(105, 138),
        phase: rng.range(0, Math.PI * 2),
      });
    }
  }
  return currents;
}

/** Sample combined riptide current flow vector at world point (x, y). */
export function sampleCurrent(
  currents: RiptideCurrent[],
  x: number,
  y: number,
): CurrentSample {
  let vx = 0;
  let vy = 0;
  let bestFalloff = 0;
  let bestAngle = 0;

  for (const cur of currents) {
    const pts = cur.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      // Fast coarse bounding box rejection
      const segDx = b.x - a.x;
      const segDy = b.y - a.y;
      const segLenSq = segDx * segDx + segDy * segDy;
      if (segLenSq < 1) continue;

      const px = wrapDelta(x - a.x, WORLD_SIZE);
      const py = wrapDelta(y - a.y, WORLD_SIZE);
      const margin = cur.width + Math.sqrt(segLenSq);
      if (Math.abs(px) > margin || Math.abs(py) > margin) continue;

      const t = Math.max(0, Math.min(1, (px * segDx + py * segDy) / segLenSq));
      const cx = t * segDx;
      const cy = t * segDy;
      const dist = Math.hypot(px - cx, py - cy);
      if (dist < cur.width) {
        const edge = 1 - dist / cur.width;
        const falloff = edge * edge * (3 - 2 * edge);
        const segLen = Math.sqrt(segLenSq);
        const tx = segDx / segLen;
        const ty = segDy / segLen;
        if (falloff > bestFalloff) {
          bestFalloff = falloff;
          bestAngle = Math.atan2(ty, tx);
          vx = tx * cur.strength * falloff;
          vy = ty * cur.strength * falloff;
        }
      }
    }
  }

  const strength = Math.hypot(vx, vy);
  return {
    vx,
    vy,
    inCurrent: bestFalloff > 0.14,
    strength,
    tangentAngle: bestAngle,
  };
}

/** Gently shift global wind direction over time. */
export function stepWind(wind: WindState, dt: number, rng: Rng): void {
  wind.shiftTimer -= dt;
  if (wind.shiftTimer <= 0) {
    wind.shiftTimer = rng.range(24, 40);
    wind.targetAngle = wind.angle + rng.range(-1.25, 1.25);
  }
  let diff = wind.targetAngle - wind.angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  // After a /wind command the compass swings round quickly for a few seconds, then settles back to the slow drift.
  const rate = wind.fast && wind.fast > 0 ? 1.7 : 0.22;
  if (wind.fast && wind.fast > 0) wind.fast = Math.max(0, wind.fast - dt);
  wind.angle += diff * Math.min(1, dt * rate);
}

/** Gentle sailing speed multiplier from wind alignment (0.89 upwind .. 1.14 downwind). */
export function windSpeedFactor(shipAngle: number, wind: WindState): number {
  const align = Math.cos(shipAngle - wind.angle); // -1 into wind, +1 with wind
  return 1 + align * 0.13 * wind.strength;
}
