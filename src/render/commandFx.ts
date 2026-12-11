/**
 * Drawing for the extra slash commands: whirlpools, frozen-ship ice rings, /fleet escorts,
 * storm rain and /tp foam rings. Plain inked strokes on the existing palette, no glow.
 */
import { ESCORT_SCALE } from '../game/commands';
import type { Escort, MapEvent, ShipState, Whirlpool } from '../game/types';
import { hash2, inkStroke } from './handdrawn';
import { P } from './palette';
import { drawMapEventUnder } from './seaArt';
import { drawShip } from './shipArt';

const ICE = '#cfe0de';

export function drawWhirlpool(ctx: CanvasRenderingContext2D, w: Whirlpool, time: number, reducedMotion: boolean): void {
  const ev: MapEvent = {
    id: w.id,
    kind: 'whirlpool',
    x: w.x,
    y: w.y,
    radius: w.radius,
    timeLeft: 1,
    maxTime: 1,
    galleonShipId: null,
    title: '',
    subtitle: '',
  };
  ctx.save();
  if (w.spin < 0) {
    // Mirror the spiral for counter-spinning pools.
    ctx.translate(w.x, w.y);
    ctx.scale(-1, 1);
    ctx.translate(-w.x, -w.y);
  }
  drawMapEventUnder(ctx, ev, time + w.id * 0.37, reducedMotion);
  ctx.restore();
  // Inner eye: two wobbly inked rings
  ctx.save();
  ctx.translate(w.x, w.y);
  const spin = reducedMotion ? 0 : time * 2.2 * w.spin;
  ctx.rotate(spin);
  inkStroke(ctx, P.ink, 2, 0.55);
  ctx.beginPath();
  ctx.arc(0, 0, 18, 0.3, Math.PI * 1.7);
  ctx.stroke();
  inkStroke(ctx, P.foam, 1.4, 0.6);
  ctx.beginPath();
  ctx.arc(0, 0, 30, 1.2, Math.PI * 2.4);
  ctx.stroke();
  ctx.restore();
}

/** Pale ice ring with little crystal ticks around a /frozen ship. */
export function drawFrozenRing(ctx: CanvasRenderingContext2D, s: ShipState, time: number, reducedMotion: boolean): void {
  const R = s.radius * 1.55;
  const drift = reducedMotion ? 0 : time * 0.15;
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(drift);
  inkStroke(ctx, P.ink, 3.4, 0.45);
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.stroke();
  inkStroke(ctx, ICE, 1.8, 0.9);
  ctx.beginPath();
  for (let i = 0; i <= 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const r = R + (hash2(s.id, i % 28, 11) - 0.5) * 3;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.stroke();
  // Six crystal ticks
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.2;
    const cx = Math.cos(a) * R;
    const cy = Math.sin(a) * R;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a);
    inkStroke(ctx, P.ink, 2.6, 0.5);
    ctx.beginPath();
    ctx.moveTo(-5, 0);
    ctx.lineTo(5, 0);
    ctx.moveTo(-2.5, -4.3);
    ctx.lineTo(2.5, 4.3);
    ctx.moveTo(-2.5, 4.3);
    ctx.lineTo(2.5, -4.3);
    ctx.stroke();
    inkStroke(ctx, ICE, 1.3, 0.95);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/** A /fleet escort: a smaller copy of its owner's ship with no name plate, plus a short foam wake. */
export function drawEscort(
  ctx: CanvasRenderingContext2D,
  e: Escort,
  owner: ShipState,
  time: number,
  windAngle: number,
  reducedMotion: boolean,
  isHigh: boolean,
): void {
  const R = owner.radius * ESCORT_SCALE;
  const spd = Math.hypot(e.vx, e.vy);
  if (spd > 20) {
    const bx = e.x - Math.cos(e.angle) * R * 0.8;
    const by = e.y - Math.sin(e.angle) * R * 0.8;
    const sx = -Math.sin(e.angle);
    const sy = Math.cos(e.angle);
    const len = R * (1.4 + Math.min(1, spd / 200));
    inkStroke(ctx, P.foam, 1.6, 0.5);
    ctx.beginPath();
    ctx.moveTo(bx + sx * 3, by + sy * 3);
    ctx.lineTo(bx - Math.cos(e.angle) * len + sx * R * 0.6, by - Math.sin(e.angle) * len + sy * R * 0.6);
    ctx.moveTo(bx - sx * 3, by - sy * 3);
    ctx.lineTo(bx - Math.cos(e.angle) * len - sx * R * 0.6, by - Math.sin(e.angle) * len - sy * R * 0.6);
    ctx.stroke();
  }
  const mini: ShipState = {
    ...owner,
    id: e.id,
    x: e.x,
    y: e.y,
    vx: e.vx,
    vy: e.vy,
    angle: e.angle,
    radius: R,
    tier: Math.max(0, Math.min(1, owner.tier - 1)),
    godMode: false,
    isBounty: false,
    invuln: 0,
    portCharge: 0,
    starCharge: 0,
    hitFlash: 0,
    damageMarks: [],
    hull: owner.maxHull,
    freezeTimer: 0,
    bobPhase: e.bob + e.slot * 1.3,
    heel: owner.heel * 0.7,
  };
  drawShip(ctx, mini, time, windAngle, reducedMotion, isHigh, false, 0, 0, true);
}

/** Screen-space storm: slate wash, wind-slanted rain streaks, and a rare soft lightning wash. */
export function drawStormOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  time: number,
  windAngle: number,
  reducedMotion: boolean,
  isHigh: boolean,
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(28, 44, 58, 0.22)';
  ctx.fillRect(0, 0, w, h);
  const n = isHigh ? 110 : 60;
  const slantX = Math.cos(windAngle) * 0.45;
  const fall = reducedMotion ? 0 : time * 900;
  ctx.strokeStyle = '#3e5a6b';
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const rx = hash2(i, 7, 31) * (w + 200) - 100;
    const ry0 = hash2(i, 13, 29) * (h + 120);
    const spd = 0.8 + hash2(i, 3, 17) * 0.5;
    const y = ((ry0 + fall * spd) % (h + 120)) - 60;
    const x = rx + slantX * y * 0.3;
    const len = 14 + hash2(i, 5, 23) * 14;
    ctx.moveTo(x, y);
    ctx.lineTo(x + slantX * len, y + len);
  }
  ctx.stroke();
  ctx.strokeStyle = '#d6dcd6';
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = 0.9;
  ctx.stroke();
  // Lightning: a brief pale wash every so often. Never with reduced motion.
  if (!reducedMotion) {
    const cycle = time % 9.5;
    const flash = cycle < 0.09 ? 1 : cycle > 0.18 && cycle < 0.24 ? 0.5 : 0;
    if (flash > 0) {
      ctx.globalAlpha = 0.1 * flash;
      ctx.fillStyle = P.paperWarm;
      ctx.fillRect(0, 0, w, h);
    }
  }
  ctx.restore();
}

/** Double inked foam ring where a ship blinked out of or into the sea (/tp). */
export function drawTeleportRing(ctx: CanvasRenderingContext2D, x: number, y: number, t: number, arrive: boolean): void {
  const a = 1 - t;
  const base = arrive ? 26 : 20;
  for (let k = 0; k < 2; k++) {
    const r = base + t * (arrive ? 70 : 50) + k * 14;
    ctx.save();
    ctx.translate(x, y);
    inkStroke(ctx, P.ink, 3, 0.35 * a);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    inkStroke(ctx, P.foam, k === 0 ? 2.2 : 1.4, 0.85 * a);
    ctx.beginPath();
    for (let i = 0; i <= 20; i++) {
      const ang = (i / 20) * Math.PI * 2;
      const rr = r + (hash2(i, k, 41) - 0.5) * 4;
      if (i === 0) ctx.moveTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
      else ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
    }
    ctx.stroke();
    ctx.restore();
  }
}
