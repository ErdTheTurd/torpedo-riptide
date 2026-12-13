import { GOD_AURA_RADIUS, godAuraVictims } from '../game/sim';
import type { ShipState, WorldState } from '../game/types';
import { inkStroke } from './handdrawn';
import { P } from './palette';

/** Deterministic wobble in [-1, 1] so the inked ring looks drawn by hand but never boils. */
function wob(i: number, k: number): number {
  const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return (v - Math.floor(v)) * 2 - 1;
}

/**
 * /god-mode aura: a faint hand-inked chart circle at 50m around each god ship, with short tick marks
 * like a compass rose scale. Drawn on the water under the ships. Static under reduced motion.
 */
export function drawGodAuraRing(
  ctx: CanvasRenderingContext2D,
  god: ShipState,
  x: number,
  y: number,
  time: number,
  reducedMotion: boolean,
): void {
  const R = GOD_AURA_RADIUS;
  const N = 72;
  const drift = reducedMotion ? 0 : time * 0.08;
  ctx.save();
  ctx.translate(x, y);
  // Very light burnt-parchment wash inside the ring, fading toward the rim.
  const wash = ctx.createRadialGradient(0, 0, R * 0.15, 0, 0, R);
  wash.addColorStop(0, 'rgba(115, 46, 34, 0.07)');
  wash.addColorStop(1, 'rgba(115, 46, 34, 0.0)');
  ctx.fillStyle = wash;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fill();

  const path = new Path2D();
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2 + drift;
    const r = R + wob(i % N, god.id) * 3.2;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) path.moveTo(px, py);
    else path.lineTo(px, py);
  }
  // Parchment under-stroke keeps the ink readable over dark water and pale shallows alike.
  ctx.setLineDash([26, 11, 6, 11]);
  inkStroke(ctx, P.paperWarm, 5.2, 0.42);
  ctx.stroke(path);
  inkStroke(ctx, P.ink, 2.4, 0.62);
  ctx.stroke(path);
  ctx.setLineDash([]);

  // Scale ticks every 30 degrees, inked inward like a chart rose.
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + drift;
    const len = i % 3 === 0 ? 22 : 12;
    ctx.moveTo(Math.cos(a) * (R - len), Math.sin(a) * (R - len));
    ctx.lineTo(Math.cos(a) * (R + 3), Math.sin(a) * (R + 3));
  }
  inkStroke(ctx, P.paperWarm, 4.0, 0.4);
  ctx.stroke();
  inkStroke(ctx, P.ink, 1.8, 0.62);
  ctx.stroke();
  ctx.restore();
}

/**
 * Light ink-scorch and ember flecks on ships currently burning in a god-mode aura.
 * Uses the same victim rules as the sim, from state every client already has (god flag, positions).
 */
export function drawGodAuraScorch(
  ctx: CanvasRenderingContext2D,
  world: WorldState,
  ships: ShipState[],
  time: number,
  reducedMotion: boolean,
): void {
  const gods = world.ships.filter((g) => g.godMode && g.alive && g.sinking === 0);
  if (!gods.length) return;
  const burning = new Set<number>();
  for (const g of gods) for (const v of godAuraVictims(world, g)) burning.add(v.id);
  if (!burning.size) return;
  for (const s of ships) {
    if (!burning.has(s.id) || s.sinking > 0) continue;
    const L = s.radius * 1.44;
    const W = s.radius * 0.66;
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.angle);
    // Scorched wash over the hull.
    ctx.fillStyle = P.rustDark;
    ctx.globalAlpha = 0.2;
    ctx.beginPath();
    ctx.ellipse(0, 0, L * 1.02, W * 1.05, 0, 0, Math.PI * 2);
    ctx.fill();
    // A few inked ember flecks along the rail; they flicker unless reduced motion is on.
    for (let i = 0; i < 5; i++) {
      const ph = i * 1.37 + s.id * 0.61;
      const flick = reducedMotion ? 0.6 : 0.45 + 0.4 * Math.abs(Math.sin(time * 9 + ph * 2.3));
      const ex = Math.cos(ph) * L * 0.7;
      const ey = (i % 2 === 0 ? -1 : 1) * W * (0.75 + 0.15 * wob(i, s.id));
      ctx.globalAlpha = 0.85 * flick;
      ctx.fillStyle = i % 2 === 0 ? P.rust : P.mustard;
      ctx.beginPath();
      ctx.arc(ex, ey, 2.2 + (reducedMotion ? 0 : flick * 1.2), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.6 * flick;
      inkStroke(ctx, P.ink, 0.9, 0.6 * flick);
      ctx.stroke();
    }
    ctx.restore();
  }
}
