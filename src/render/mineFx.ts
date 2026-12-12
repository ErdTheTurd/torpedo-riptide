/**
 * Hand-inked keg-mines (/mines): a little spiked cask bobbing on the chart, and the splash of one going off.
 * Renderer-local on every client. The sim only owns where the mines are and when they blow.
 */
import { MINE_ARM, MINE_LIFE } from '../game/sim';
import type { Mine } from '../game/types';
import { hash2, inkStroke } from './handdrawn';
import { P } from './palette';
import { drawInkSmokePuff } from './seaArt';

const clamp01 = (k: number): number => Math.min(1, Math.max(0, k));

/** Seconds the burst stays on screen. */
const BLAST_SEC = 1.15;

interface Burst {
  x: number;
  y: number;
  t: number;
  seed: number;
}

/**
 * One keg-mine at its bobbing spot. mine: whose it is (true = yours or a teammate's: mustard band; else rust).
 * New mines splash in with ripple rings, spikes grow out as it arms, and the cask sinks away in its last seconds.
 */
export function drawMine(ctx: CanvasRenderingContext2D, m: Mine, time: number, reducedMotion: boolean, friendly: boolean, isHigh: boolean): void {
  const age = MINE_LIFE - m.life;
  const arm = clamp01((age - 0.15) / (MINE_ARM - 0.15));
  const armed = age >= MINE_ARM;
  const sinkOut = clamp01((6 - m.life) / 6);
  const bob = reducedMotion ? 0 : Math.sin(time * 2.1 + m.id * 1.7);
  const bob2 = reducedMotion ? 0 : Math.sin(time * 1.3 + m.id * 2.9);
  const drop = age < 0.45 ? 1 - (age / 0.45) : 0;
  const scale = (1 + bob * 0.035) * (1 - sinkOut * 0.28) * (1 + drop * 0.5);
  const alpha = (1 - sinkOut * 0.55) * clamp01(age / 0.12 + 0.2);
  const R = 14;

  ctx.save();
  ctx.translate(m.x, m.y + bob * 1.6);

  // Ripple rings on the water: a splash ring when it lands, then a slow pair that keeps breathing.
  ctx.save();
  if (age < 1.1) {
    const k = age / 1.1;
    inkStroke(ctx, P.foam, 2.2, 0.85 * (1 - k));
    ctx.beginPath();
    ctx.ellipse(0, 4, 16 + k * 40, 8 + k * 20, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  const ringPhase = reducedMotion ? 0.4 : (time * 0.55 + hash2(m.id, 3, 7)) % 1;
  for (let k = 0; k < 2; k++) {
    const p = (ringPhase + k * 0.5) % 1;
    inkStroke(ctx, P.ink, 1.5, 0.34 * (1 - p) * alpha);
    ctx.beginPath();
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const rx = 17 + p * 15 + (hash2(m.id, i % 16, k) - 0.5) * 1.8;
      const ry = rx * 0.5;
      if (i === 0) ctx.moveTo(Math.cos(a) * rx, 5 + Math.sin(a) * ry);
      else ctx.lineTo(Math.cos(a) * rx, 5 + Math.sin(a) * ry);
    }
    ctx.stroke();
  }
  ctx.restore();

  ctx.globalAlpha = alpha;
  // Shadow in the water.
  ctx.fillStyle = P.shadow;
  ctx.beginPath();
  ctx.ellipse(1.5, 6, R * 1.05, R * 0.55, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.rotate(bob2 * 0.09 + hash2(m.id, 1, 2) * 6.28);
  ctx.scale(scale, scale);

  // Iron spikes: grow out from the cask as it arms. Each one is a slightly different, hand-nudged triangle.
  const spikes = isHigh ? 9 : 7;
  for (let i = 0; i < spikes; i++) {
    const a = (i / spikes) * Math.PI * 2 + (hash2(m.id, i, 5) - 0.5) * 0.18;
    const len = (4 + hash2(m.id, i, 9) * 2.4) * arm;
    if (len < 0.6) continue;
    const bx = Math.cos(a) * (R - 1);
    const by = Math.sin(a) * (R - 1);
    const tx = Math.cos(a) * (R + len);
    const ty = Math.sin(a) * (R + len);
    const px = -Math.sin(a) * 2.6;
    const py = Math.cos(a) * 2.6;
    ctx.beginPath();
    ctx.moveTo(bx + px, by + py);
    ctx.lineTo(tx, ty);
    ctx.lineTo(bx - px, by - py);
    ctx.closePath();
    ctx.fillStyle = P.ironDark;
    ctx.fill();
    inkStroke(ctx, P.ink, 1.3, 0.95 * alpha);
    ctx.stroke();
  }

  // Cask lid: top-down wooden disc with staves.
  ctx.fillStyle = P.deckPlank;
  ctx.beginPath();
  for (let i = 0; i <= 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const r = R + (hash2(m.id, i % 18, 13) - 0.5) * 1.4;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  inkStroke(ctx, P.deckDark, 1.2, 0.8 * alpha);
  for (let i = -2; i <= 2; i++) {
    const off = i * 4.6;
    const half = Math.sqrt(Math.max(0, R * R - off * off)) - 1;
    ctx.beginPath();
    ctx.moveTo(off + (hash2(m.id, i + 9, 1) - 0.5) * 0.8, -half);
    ctx.lineTo(off + (hash2(m.id, i + 9, 2) - 0.5) * 0.8, half);
    ctx.stroke();
  }
  // Two iron hoops round the cask.
  inkStroke(ctx, P.ironDark, 2.6, 0.95 * alpha);
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.8, 0, Math.PI * 2);
  ctx.stroke();
  inkStroke(ctx, P.iron, 1.5, 0.9 * alpha);
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.8, 0, Math.PI * 2);
  ctx.stroke();
  inkStroke(ctx, P.ironDark, 2, 0.9 * alpha);
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.42, 0, Math.PI * 2);
  ctx.stroke();
  inkStroke(ctx, P.ink, 2, alpha);
  ctx.beginPath();
  for (let i = 0; i <= 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const r = R + 0.6 + (hash2(m.id, i % 20, 17) - 0.5) * 1.2;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.stroke();

  // Bung and a short fuse curl.
  ctx.fillStyle = P.ink;
  ctx.beginPath();
  ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
  ctx.fill();
  inkStroke(ctx, P.sandShadow, 1.4, alpha);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(3.4, -3.4, 2, -7.4);
  ctx.stroke();
  if (armed && !reducedMotion && Math.sin(time * 9 + m.id) > 0.2) {
    inkStroke(ctx, P.mustardLight, 1.6, 0.9 * alpha);
    ctx.beginPath();
    ctx.moveTo(2, -7.4);
    ctx.lineTo(3.4, -9.4);
    ctx.moveTo(2, -7.4);
    ctx.lineTo(0.2, -9.2);
    ctx.stroke();
  }
  // A little cloth pennant on a pin tells whose mine it is: mustard for yours and your teammates', rust for everyone else's.
  const flagCol = friendly ? P.mustard : P.rust;
  inkStroke(ctx, P.ink, 1.3, alpha);
  ctx.beginPath();
  ctx.moveTo(-6, 6);
  ctx.lineTo(-6, -2);
  ctx.stroke();
  ctx.fillStyle = flagCol;
  ctx.beginPath();
  ctx.moveTo(-6, -2);
  ctx.lineTo(-12.5, -0.2 + bob * 0.5);
  ctx.lineTo(-6, 2.2);
  ctx.closePath();
  ctx.fill();
  inkStroke(ctx, P.ink, 1, alpha);
  ctx.stroke();

  ctx.restore();
}

/** The splash and shrapnel of a mine going off. Hand-inked rings, flying splinters and iron spikes, a plume of ink smoke. */
export class MineBursts {
  private list: Burst[] = [];
  private seed = 1;

  get active(): boolean {
    return this.list.length > 0;
  }

  burst(x: number, y: number): void {
    this.list.push({ x, y, t: 0, seed: this.seed++ * 17 });
    if (this.list.length > 10) this.list.shift();
  }

  clear(): void {
    this.list.length = 0;
  }

  update(dt: number): void {
    for (const b of this.list) b.t += dt;
    this.list = this.list.filter((b) => b.t < BLAST_SEC);
  }

  draw(
    ctx: CanvasRenderingContext2D,
    project: (x: number, y: number) => { x: number; y: number },
    inView: (x: number, y: number, margin: number) => boolean,
    isHigh: boolean,
    reducedMotion: boolean,
    time: number,
  ): void {
    for (const b of this.list) {
      if (!inView(b.x, b.y, 220)) continue;
      const p = project(b.x, b.y);
      const k = b.t / BLAST_SEC;
      const out = 1 - Math.pow(1 - k, 3);
      const a = 1 - k;
      ctx.save();
      ctx.translate(p.x, p.y);

      // Plume of ink smoke rising, then thinning.
      if (!reducedMotion || k < 0.5) {
        for (let i = 0; i < (isHigh ? 4 : 3); i++) {
          const ang = hash2(b.seed, i, 3) * 6.28;
          const d = out * (20 + hash2(b.seed, i, 4) * 26);
          drawInkSmokePuff(ctx, Math.cos(ang) * d, Math.sin(ang) * d * 0.7 - out * 30, 10 + out * 26 + i * 3, b.seed + i * 7, time, 0.7 * a, isHigh, reducedMotion, i === 0 ? P.rustDark : null);
        }
      }

      // Flash disc of parchment that is gone almost at once.
      if (k < 0.16) {
        ctx.globalAlpha = (1 - k / 0.16) * 0.85;
        ctx.fillStyle = P.paperWarm;
        ctx.beginPath();
        ctx.arc(0, 0, 14 + k * 190, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Double ring on the water: inked outline plus foam.
      for (let r = 0; r < 2; r++) {
        const rad = 18 + out * (r === 0 ? 118 : 82);
        inkStroke(ctx, P.ink, 3.4, 0.42 * a);
        ctx.beginPath();
        ctx.ellipse(0, 4, rad, rad * 0.62, 0, 0, Math.PI * 2);
        ctx.stroke();
        inkStroke(ctx, r === 0 ? P.foam : P.rust, r === 0 ? 2.4 : 1.8, 0.9 * a);
        ctx.beginPath();
        ctx.ellipse(0, 4, rad, rad * 0.62, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Shrapnel: iron spikes and splinters thrown outward as short ink strokes with a little drop.
      const shards = isHigh ? 14 : 9;
      for (let i = 0; i < shards; i++) {
        const ang = (i / shards) * Math.PI * 2 + hash2(b.seed, i, 5) * 0.4;
        const sp = 70 + hash2(b.seed, i, 6) * 90;
        const dist = out * sp;
        const fall = k * k * 26;
        const sx = Math.cos(ang) * dist;
        const sy = Math.sin(ang) * dist * 0.8 + fall;
        const len = 8 + hash2(b.seed, i, 7) * 8;
        inkStroke(ctx, i % 3 === 0 ? P.ink : P.deckDark, 3.4, 0.95 * a);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - Math.cos(ang) * len, sy - Math.sin(ang) * len * 0.8);
        ctx.stroke();
      }

      // Spray: foam droplets arcing up and falling back.
      const drops = isHigh ? 10 : 6;
      for (let i = 0; i < drops; i++) {
        const ang = hash2(b.seed, i, 8) * 6.28;
        const dist = out * (30 + hash2(b.seed, i, 9) * 55);
        const lift = Math.sin(k * Math.PI) * (28 + hash2(b.seed, i, 10) * 36);
        ctx.globalAlpha = 0.9 * a;
        ctx.fillStyle = P.foam;
        ctx.beginPath();
        ctx.arc(Math.cos(ang) * dist, Math.sin(ang) * dist * 0.6 - lift, 2.1 + hash2(b.seed, i, 11) * 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}
