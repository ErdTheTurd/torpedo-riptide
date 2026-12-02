import { botDisplayParts } from '../game/names';
import type { ShipState } from '../game/types';
import { boil, hatchRect, inkStroke, jaggedEllipse, wobblePath } from './handdrawn';
import { P, SHIP_HULL_COLORS } from './palette';

export function drawShip(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  time: number,
  reducedMotion: boolean,
  isPlayer: boolean,
): void {
  const amp = reducedMotion ? 0.15 : 0.55;
  const bob = Math.sin(ship.bob) * (2.2 + ship.radius * 0.04) * (reducedMotion ? 0.3 : 1);
  const sink = ship.sinking;
  const scale = 1 - sink * 0.35;
  const alpha = 1 - sink * 0.75;

  ctx.save();
  ctx.translate(ship.x, ship.y + bob + sink * 18);
  ctx.rotate(ship.angle + ship.heel * 0.15);
  ctx.scale(scale, scale * (1 - sink * 0.2));
  ctx.globalAlpha = alpha;

  const r = ship.radius;
  const hullColor = SHIP_HULL_COLORS[ship.colorIndex % SHIP_HULL_COLORS.length]!;
  const seed = ship.id * 17.3;

  // Soft water shadow
  ctx.fillStyle = P.shadow;
  ctx.beginPath();
  ctx.ellipse(0, r * 0.35, r * 1.15, r * 0.35, 0, 0, Math.PI * 2);
  ctx.fill();

  // Hull silhouette (organic)
  const hull = [
    { x: r * 1.35, y: 0 },
    { x: r * 0.7, y: r * 0.55 + boil(seed, time, amp) },
    { x: -r * 0.55, y: r * 0.5 },
    { x: -r * 1.05, y: r * 0.15 },
    { x: -r * 1.05, y: -r * 0.15 },
    { x: -r * 0.55, y: -r * 0.5 },
    { x: r * 0.7, y: -r * 0.55 - boil(seed + 1, time, amp) },
  ];
  wobblePath(ctx, hull, 1.1 * amp + 0.4, seed + time * (reducedMotion ? 0 : 0.4), true);
  ctx.fillStyle = hullColor;
  ctx.fill();
  inkStroke(ctx, P.ink, 1.8, 0.95);
  ctx.stroke();

  // Gunwale line
  wobblePath(
    ctx,
    [
      { x: r * 1.05, y: -r * 0.22 },
      { x: 0, y: -r * 0.32 },
      { x: -r * 0.75, y: -r * 0.18 },
    ],
    0.8,
    seed + 2,
  );
  inkStroke(ctx, P.ink, 1.2, 0.7);
  ctx.stroke();

  // Deck hatch shading
  hatchRect(ctx, -r * 0.55, -r * 0.22, r * 1.1, r * 0.44, 4.5, -0.5, P.ink, 0.18);

  // Cabin / cuddy — small box aft of mast
  wobblePath(
    ctx,
    [
      { x: -r * 0.55, y: -r * 0.18 },
      { x: -r * 0.15, y: -r * 0.22 },
      { x: -r * 0.12, y: r * 0.18 },
      { x: -r * 0.55, y: r * 0.16 },
    ],
    0.7,
    seed + 11,
    true,
  );
  ctx.fillStyle = P.woodLight;
  ctx.fill();
  inkStroke(ctx, P.ink, 1.3, 0.85);
  ctx.stroke();
  // Tiny cabin window
  ctx.fillStyle = P.mustardLight;
  ctx.globalAlpha = alpha * 0.8;
  ctx.beginPath();
  ctx.arc(-r * 0.34, -r * 0.02, r * 0.07, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = alpha;

  // Rail posts
  inkStroke(ctx, P.ink, 1.1, 0.7);
  for (let i = 0; i < 4; i++) {
    const px = -r * 0.4 + i * r * 0.35;
    ctx.beginPath();
    ctx.moveTo(px, -r * 0.42);
    ctx.lineTo(px, -r * 0.28);
    ctx.stroke();
  }

  // Mast
  inkStroke(ctx, P.ink, 2.2, 1);
  ctx.beginPath();
  ctx.moveTo(-r * 0.05, 0);
  ctx.lineTo(-r * 0.05, -r * 1.55 + boil(seed, time, amp * 0.5));
  ctx.stroke();

  // Yard
  ctx.beginPath();
  ctx.moveTo(-r * 0.55, -r * 0.85);
  ctx.lineTo(r * 0.45, -r * 0.95);
  ctx.stroke();

  // Rope coil on deck
  inkStroke(ctx, P.ink, 1.1, 0.55);
  ctx.beginPath();
  ctx.arc(r * 0.35, r * 0.08, r * 0.12, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(r * 0.35, r * 0.08, r * 0.07, 0.2, Math.PI * 1.6);
  ctx.stroke();

  // Sail — fills/luffs with sailFill
  const fill = ship.sailFill;
  const belly = (0.25 + fill * 0.85) * r * 0.55;
  const sailPts = [
    { x: -r * 0.05, y: -r * 1.45 },
    { x: r * 0.35 + belly * 0.2, y: -r * 1.15 },
    { x: r * 0.4 + belly, y: -r * 0.7 },
    { x: r * 0.2, y: -r * 0.35 },
    { x: -r * 0.05, y: -r * 0.25 },
  ];
  wobblePath(ctx, sailPts, 1.2 * amp, seed + 4 + time * (reducedMotion ? 0 : 0.6), true);
  ctx.fillStyle = P.sail;
  ctx.fill();
  inkStroke(ctx, P.ink, 1.5, 0.9);
  ctx.stroke();

  // Sail patches
  ctx.fillStyle = P.sailPatch;
  ctx.globalAlpha = alpha * 0.85;
  ctx.beginPath();
  ctx.moveTo(r * 0.05, -r * 1.05);
  ctx.lineTo(r * 0.22, -r * 0.95);
  ctx.lineTo(r * 0.12, -r * 0.75);
  ctx.closePath();
  ctx.fill();
  inkStroke(ctx, P.ink, 1, 0.6);
  ctx.stroke();
  ctx.globalAlpha = alpha;

  // Rope / stays
  inkStroke(ctx, P.ink, 1, 0.55);
  ctx.beginPath();
  ctx.moveTo(-r * 0.05, -r * 1.45);
  ctx.lineTo(-r * 0.7, -r * 0.1);
  ctx.moveTo(-r * 0.05, -r * 1.45);
  ctx.lineTo(r * 0.9, r * 0.05);
  ctx.stroke();

  // Flag
  const flap = Math.sin(time * 6 + ship.id) * (reducedMotion ? 0.5 : 3);
  wobblePath(
    ctx,
    [
      { x: -r * 0.05, y: -r * 1.55 },
      { x: -r * 0.35 + flap, y: -r * 1.48 },
      { x: -r * 0.05, y: -r * 1.35 },
    ],
    0.8,
    seed + 9,
    true,
  );
  ctx.fillStyle = isPlayer ? P.mustard : P.rust;
  ctx.fill();
  inkStroke(ctx, P.ink, 1, 0.85);
  ctx.stroke();

  // Cannons along sides
  const guns = ship.gunsPerSide;
  for (let i = 0; i < guns; i++) {
    const along = (i - (guns - 1) / 2) * (r * 0.5);
    for (const side of [-1, 1]) {
      ctx.fillStyle = P.ink;
      ctx.beginPath();
      ctx.ellipse(along, side * r * 0.42, 3.2, 2.1, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Bowsprit
  inkStroke(ctx, P.ink, 1.6, 0.9);
  ctx.beginPath();
  ctx.moveTo(r * 1.05, -r * 0.05);
  ctx.lineTo(r * 1.55, -r * 0.2);
  ctx.stroke();

  ctx.restore();

  // Nameplate
  drawNameplate(ctx, ship, bob + sink * 18, isPlayer);
}

function drawNameplate(ctx: CanvasRenderingContext2D, ship: ShipState, yOff: number, isPlayer: boolean): void {
  const { base, isBot } = botDisplayParts(ship.name);
  const y = ship.y + yOff + ship.radius + 16;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Hull bar
  const bw = 36 + ship.tier * 4;
  const bh = 4;
  ctx.fillStyle = P.ink;
  ctx.globalAlpha = 0.35;
  ctx.fillRect(ship.x - bw / 2, y - 14, bw, bh);
  ctx.globalAlpha = 1;
  ctx.fillStyle = isPlayer ? P.mustard : P.teal;
  const hw = bw * clamp01(ship.hull / ship.maxHull);
  ctx.fillRect(ship.x - bw / 2, y - 14, hw, bh);
  inkStroke(ctx, P.ink, 1, 0.5);
  ctx.strokeRect(ship.x - bw / 2, y - 14, bw, bh);

  ctx.font = '600 12px "IM Fell English", serif';
  ctx.fillStyle = P.ink;
  ctx.globalAlpha = 0.92;
  ctx.fillText(base, ship.x - (isBot ? 14 : 0), y);
  if (isBot) {
    ctx.font = '500 9px "IM Fell English", serif';
    ctx.globalAlpha = 0.55;
    const baseW = ctx.measureText(base).width;
    // measure with main font width approx
    ctx.font = '600 12px "IM Fell English", serif';
    const w = ctx.measureText(base).width;
    ctx.font = '500 9px "IM Fell English", serif';
    ctx.fillText('[BOT]', ship.x + w / 2 + 12, y + 1);
    void baseW;
  }
  ctx.globalAlpha = 1;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function drawLoot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  kind: 'barrel' | 'crate' | 'gold',
  bob: number,
  time: number,
): void {
  const by = y + Math.sin(bob) * 2.5;
  ctx.save();
  ctx.translate(x, by);
  if (kind === 'gold') {
    const pts = jaggedEllipse(0, 0, 7, 5, time + x * 0.01, 8);
    wobblePath(ctx, pts, 0.6, x + time * 0.2, true);
    ctx.fillStyle = P.gold;
    ctx.fill();
    inkStroke(ctx, P.ink, 1.3, 0.9);
    ctx.stroke();
  } else if (kind === 'crate') {
    wobblePath(
      ctx,
      [
        { x: -8, y: -6 },
        { x: 8, y: -6 },
        { x: 8, y: 7 },
        { x: -8, y: 7 },
      ],
      0.7,
      x,
      true,
    );
    ctx.fillStyle = P.crate;
    ctx.fill();
    inkStroke(ctx, P.ink, 1.4, 0.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-8, 0);
    ctx.lineTo(8, 0);
    ctx.moveTo(0, -6);
    ctx.lineTo(0, 7);
    ctx.stroke();
  } else {
    wobblePath(
      ctx,
      [
        { x: -6, y: -7 },
        { x: 6, y: -7 },
        { x: 7, y: 7 },
        { x: -7, y: 7 },
      ],
      0.6,
      x * 0.1,
      true,
    );
    ctx.fillStyle = P.barrel;
    ctx.fill();
    inkStroke(ctx, P.ink, 1.3, 0.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-6, -2);
    ctx.lineTo(6, -2);
    ctx.moveTo(-6.5, 3);
    ctx.lineTo(6.5, 3);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawIsland(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  seed: number,
  variant: number,
  time: number,
  reducedMotion: boolean,
): void {
  const amp = reducedMotion ? 0.2 : 0.7;
  const pts = jaggedEllipse(x, y, radius, radius * 0.86, seed, 16 + variant * 2);
  // nudge with boil
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    p.x += boil(seed + i, time, amp);
    p.y += boil(seed + i + 3, time, amp * 0.7);
  }
  wobblePath(ctx, pts, 1.5, seed, true);
  ctx.fillStyle = variant % 2 === 0 ? '#6e8b6a' : '#5f7d62';
  ctx.fill();
  inkStroke(ctx, P.ink, 2, 0.95);
  ctx.stroke();

  // Interior hatch
  hatchRect(ctx, x - radius, y - radius, radius * 2, radius * 2, 7, 0.7 + variant * 0.2, P.ink, 0.12);

  // Rocks / scrub
  const rocks = 2 + (seed % 3);
  for (let i = 0; i < rocks; i++) {
    const a = seed * 0.1 + i * 2.1;
    const rr = radius * (0.25 + (i % 3) * 0.08);
    const rx = x + Math.cos(a) * radius * 0.35;
    const ry = y + Math.sin(a) * radius * 0.3;
    const rp = jaggedEllipse(rx, ry, rr, rr * 0.7, seed + i * 9, 7);
    wobblePath(ctx, rp, 0.8, seed + i, true);
    ctx.fillStyle = i % 2 === 0 ? '#8a7a5c' : '#4d6350';
    ctx.fill();
    inkStroke(ctx, P.ink, 1.2, 0.8);
    ctx.stroke();
  }
}
