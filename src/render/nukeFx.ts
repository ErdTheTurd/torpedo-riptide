import { wrapDelta } from '../game/math';
import { WORLD_SIZE } from '../game/constants';
import type { ShipState } from '../game/types';
import { hash2, inkStroke } from './handdrawn';
import { P } from './palette';
import { drawInkSmokePuff } from './seaArt';

/** Seconds the warhead takes to come down. Matches the sim's NUKE_FLIGHT. */
const INCOMING_SEC = 0.7;
const BLAST_SEC = 1.9;
const DROP_HEIGHT = 980;

interface Incoming {
  kind: 'incoming';
  targetId: number;
  x: number;
  y: number;
  t: number;
  seed: number;
}

interface Blast {
  kind: 'blast';
  x: number;
  y: number;
  t: number;
  seed: number;
}

type Fx = Incoming | Blast;

const easeOut = (k: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);

/**
 * Hand-inked ICBM strike effects: the target reticle and falling warhead, then the blast.
 * Renderer-local on every client (the sim only sends the launch and blast events).
 */
export class NukeFx {
  private list: Fx[] = [];
  private nextSeed = 1;

  get active(): boolean {
    return this.list.length > 0;
  }

  clear(): void {
    this.list = [];
  }

  launch(x: number, y: number, targetId: number): void {
    this.list.push({ kind: 'incoming', targetId, x, y, t: 0, seed: this.nextSeed++ });
    if (this.list.length > 16) this.list.shift();
  }

  blast(x: number, y: number): void {
    // The warhead for this target has landed.
    this.list = this.list.filter((f) => !(f.kind === 'incoming' && Math.hypot(wrapDelta(f.x - x, WORLD_SIZE), wrapDelta(f.y - y, WORLD_SIZE)) < 160));
    this.list.push({ kind: 'blast', x, y, t: 0, seed: this.nextSeed++ });
    if (this.list.length > 16) this.list.shift();
  }

  update(dt: number, ships: ShipState[]): void {
    for (const f of this.list) {
      f.t += dt;
      if (f.kind === 'incoming') {
        const s = ships.find((sh) => sh.id === f.targetId);
        if (s && s.alive) {
          f.x = s.x;
          f.y = s.y;
        }
      }
    }
    // A warhead whose blast event never arrived (dropped packet) should not hang around.
    this.list = this.list.filter((f) => (f.kind === 'incoming' ? f.t < INCOMING_SEC + 0.6 : f.t < BLAST_SEC));
  }

  draw(
    ctx: CanvasRenderingContext2D,
    unwrap: (x: number, y: number) => { x: number; y: number },
    inView: (x: number, y: number, margin: number) => boolean,
    isHigh: boolean,
    reducedMotion: boolean,
    time: number,
  ): void {
    for (const f of this.list) {
      if (f.kind === 'incoming') {
        if (!inView(f.x, f.y - DROP_HEIGHT * 0.4, 520)) continue;
        const p = unwrap(f.x, f.y);
        this.drawIncoming(ctx, f, p.x, p.y, reducedMotion);
      } else {
        if (!inView(f.x, f.y, 520)) continue;
        const p = unwrap(f.x, f.y);
        this.drawBlast(ctx, f, p.x, p.y, isHigh, reducedMotion, time);
      }
    }
  }

  private drawIncoming(ctx: CanvasRenderingContext2D, f: Incoming, x: number, y: number, reducedMotion: boolean): void {
    const k = Math.min(1, f.t / INCOMING_SEC);
    const lock = easeOut(k * 1.25);
    const R = 120 - 72 * lock;
    const spin = reducedMotion ? 0 : f.t * 1.7;

    ctx.save();
    ctx.translate(x, y);

    // Shadow of the warhead growing on the water
    ctx.globalAlpha = 0.14 + 0.2 * k;
    ctx.fillStyle = P.ink;
    ctx.beginPath();
    ctx.ellipse(0, 4, 8 + 34 * k, 4 + 15 * k, 0, 0, Math.PI * 2);
    ctx.fill();

    // Inked reticle: wobbly double ring, dashed outer ring, four tick marks
    ctx.rotate(spin);
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 0) inkStroke(ctx, P.paper, 6, 0.6);
      else inkStroke(ctx, P.rust, 3, 0.96);
      ctx.beginPath();
      const steps = 28;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wob = 1 + (hash2(f.seed, i % steps, 4) - 0.5) * 0.07;
        const px = Math.cos(a) * R * wob;
        const py = Math.sin(a) * R * wob;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.55, 0.2, Math.PI * 2 - 0.15);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.moveTo(Math.cos(a) * (R * 0.7), Math.sin(a) * (R * 0.7));
        ctx.lineTo(Math.cos(a) * (R + 18), Math.sin(a) * (R + 18));
      }
      ctx.stroke();
    }
    ctx.setLineDash([8, 9]);
    inkStroke(ctx, P.ink, 1.6, 0.8);
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.32, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Warhead dropping from above, with an inked smoke trail climbing behind it
    const alt = Math.pow(1 - k, 2) * DROP_HEIGHT + 6;
    const wy = y - alt;
    ctx.save();
    const trailLen = Math.min(340, alt + 40);
    for (let i = 7; i >= 1; i--) {
      const ty = wy - (i / 7) * trailLen;
      const a = (1 - i / 8) * 0.5;
      drawInkSmokePuff(ctx, x + (hash2(f.seed, i, 9) - 0.5) * 10, ty, 9 + i * 1.6, f.seed * 17 + i, f.t, a, false, reducedMotion);
    }
    ctx.globalAlpha = 1;
    ctx.translate(x, wy);
    ctx.scale(1.5, 1.5);
    // Body (pointing down)
    ctx.fillStyle = P.ironDark;
    ctx.beginPath();
    ctx.moveTo(0, 30);
    ctx.quadraticCurveTo(10, 14, 9, -22);
    ctx.lineTo(-9, -22);
    ctx.quadraticCurveTo(-10, 14, 0, 30);
    ctx.closePath();
    ctx.fill();
    // Rust nose cone
    ctx.fillStyle = P.rust;
    ctx.beginPath();
    ctx.moveTo(0, 30);
    ctx.quadraticCurveTo(8, 18, 9.2, 10);
    ctx.lineTo(-9.2, 10);
    ctx.quadraticCurveTo(-8, 18, 0, 30);
    ctx.fill();
    // Brass band
    ctx.fillStyle = P.mustard;
    ctx.fillRect(-9.6, -8, 19.2, 4);
    // Fins
    ctx.fillStyle = P.rustDark;
    ctx.beginPath();
    ctx.moveTo(-9, -12);
    ctx.lineTo(-20, -30);
    ctx.lineTo(-9, -22);
    ctx.moveTo(9, -12);
    ctx.lineTo(20, -30);
    ctx.lineTo(9, -22);
    ctx.fill();
    inkStroke(ctx, P.ink, 2, 0.96);
    ctx.beginPath();
    ctx.moveTo(0, 30);
    ctx.quadraticCurveTo(10, 14, 9, -22);
    ctx.lineTo(-9, -22);
    ctx.quadraticCurveTo(-10, 14, 0, 30);
    ctx.moveTo(-9, -12);
    ctx.lineTo(-20, -30);
    ctx.lineTo(-9, -22);
    ctx.moveTo(9, -12);
    ctx.lineTo(20, -30);
    ctx.lineTo(9, -22);
    ctx.moveTo(-9.2, 10);
    ctx.lineTo(9.2, 10);
    ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  private drawBlast(
    ctx: CanvasRenderingContext2D,
    f: Blast,
    x: number,
    y: number,
    isHigh: boolean,
    reducedMotion: boolean,
    time: number,
  ): void {
    const k = Math.min(1, f.t / BLAST_SEC);
    const fade = Math.min(1, (1 - k) * 2.2);
    ctx.save();
    ctx.translate(x, y);

    // Scorched ring on the water
    ctx.globalAlpha = 0.34 * fade;
    ctx.fillStyle = P.ink;
    ctx.beginPath();
    ctx.ellipse(0, 6, 150 * easeOut(k * 2.4), 70 * easeOut(k * 2.4), 0, 0, Math.PI * 2);
    ctx.fill();

    // White-hot paper flash (flat parchment colour, no glow)
    if (f.t < 0.16) {
      const fa = 1 - f.t / 0.16;
      ctx.globalAlpha = 0.85 * fa;
      ctx.fillStyle = P.paperWarm;
      ctx.beginPath();
      ctx.arc(0, 0, 90 + 230 * (1 - fa), 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 4, fa);
      ctx.stroke();
    }

    // Shockwave rings, staggered, each a wobbly ink line with a foam highlight
    const rings = [
      { delay: 0, max: 500, w: 13 },
      { delay: 0.1, max: 360, w: 10 },
      { delay: 0.2, max: 230, w: 7 },
    ];
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r]!;
      const rk = (f.t - ring.delay) / 1.25;
      if (rk <= 0 || rk >= 1) continue;
      const rad = ring.max * easeOut(rk);
      const a = (1 - rk) * 0.95;
      for (let pass = 0; pass < 2; pass++) {
        if (pass === 0) inkStroke(ctx, P.ink, ring.w * (1 - rk) + 1.5, a * 0.8);
        else inkStroke(ctx, P.foam, Math.max(1, ring.w * 0.45 * (1 - rk)), a);
        ctx.beginPath();
        const steps = 36;
        for (let i = 0; i <= steps; i++) {
          const ang = (i / steps) * Math.PI * 2;
          const wob = 1 + (hash2(f.seed + r, i % steps, 7) - 0.5) * 0.06;
          const px = Math.cos(ang) * rad * wob;
          const py = Math.sin(ang) * rad * wob * 0.9;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    }

    // Ink smoke behind the spout: dark puffs climbing and spreading above the cap
    const rise = k < 0.26 ? easeOut(k / 0.26) : 1 - easeOut((k - 0.26) / 0.74) * 0.9;
    const colH = 215 * rise;
    const colW = 30 + 20 * k;
    const puffs = isHigh ? 8 : 5;
    for (let i = 0; i < puffs; i++) {
      const pk = Math.min(1, Math.max(0, (f.t - 0.04 - i * 0.05) / 1.4));
      if (pk <= 0) continue;
      const side = (hash2(f.seed, i, 3) - 0.5) * 2;
      const px = side * (26 + 62 * pk);
      const py = -colH * 0.85 - 30 - 60 * pk - (i % 3) * 16;
      const rr = 34 + 38 * easeOut(pk) + (puffs - i) * 2;
      drawInkSmokePuff(
        ctx,
        px,
        py,
        rr,
        f.seed * 31 + i,
        time,
        Math.min(1, (1 - pk) * 1.6),
        isHigh,
        reducedMotion,
        i % 2 === 0 ? P.inkSoft : P.rustDark,
      );
    }

    // Water column: a wavy-sided foam spout with a billowed cap, rising then slumping back
    if (colH > 6) {
      const colAlpha = Math.min(1, fade * 1.5);
      ctx.globalAlpha = colAlpha;
      ctx.fillStyle = P.foam;
      // Flared skirt at the waterline
      ctx.beginPath();
      ctx.ellipse(0, 4, colW * 2.4, colW * 0.62, 0, 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 2, colAlpha * 0.9);
      ctx.stroke();
      const rows = 9;
      ctx.beginPath();
      for (let s = 0; s <= rows; s++) {
        const t = s / rows;
        const w = colW * (1 - 0.5 * t) * (1 + (hash2(f.seed, s, 21) - 0.5) * 0.22);
        if (s === 0) ctx.moveTo(-w, 2);
        else ctx.lineTo(-w, -colH * t);
      }
      for (let s = rows; s >= 0; s--) {
        const t = s / rows;
        const w = colW * (1 - 0.5 * t) * (1 + (hash2(f.seed, s + 40, 21) - 0.5) * 0.22);
        ctx.lineTo(w, -colH * t + (s === 0 ? 2 : 0));
      }
      ctx.closePath();
      ctx.fillStyle = P.foam;
      ctx.globalAlpha = colAlpha;
      ctx.fill();
      inkStroke(ctx, P.ink, 2.6, colAlpha * 0.95);
      ctx.stroke();
      // A few inked streaks down the spout
      inkStroke(ctx, P.inkSoft, 1.3, colAlpha * 0.45);
      ctx.beginPath();
      for (let i = -1; i <= 1; i++) {
        ctx.moveTo(i * colW * 0.42, -colH * 0.08);
        ctx.lineTo(i * colW * 0.26, -colH * 0.78);
      }
      ctx.stroke();
      // Billowed cap
      if (rise > 0.35) {
        const capR = 15 + 15 * rise;
        const blobs: Array<[number, number, number]> = [
          [-colW * 0.55, -colH + 2, 0.9],
          [colW * 0.55, -colH + 4, 0.85],
          [0, -colH - capR * 0.5, 1.15],
          [-colW * 0.2, -colH - capR * 0.1, 0.8],
        ];
        for (const [bx, by, bs] of blobs) {
          ctx.beginPath();
          ctx.arc(bx, by, capR * bs, 0, Math.PI * 2);
          ctx.fillStyle = P.foam;
          ctx.globalAlpha = colAlpha;
          ctx.fill();
          inkStroke(ctx, P.ink, 2.2, colAlpha * 0.9);
          ctx.stroke();
        }
      }
    }

    // Spray: foam droplets thrown out and falling back
    const drops = isHigh ? 26 : 14;
    for (let i = 0; i < drops; i++) {
      const ang = hash2(f.seed, i, 11) * Math.PI * 2;
      const spd = 150 + hash2(f.seed, i, 12) * 330;
      const t = f.t * 1.05;
      if (t > 1.5) continue;
      const px = Math.cos(ang) * spd * t * 0.55;
      const py = Math.sin(ang) * spd * t * 0.3 - (260 * t - 330 * t * t) * (0.5 + hash2(f.seed, i, 13) * 0.7);
      ctx.globalAlpha = Math.max(0, 1 - t / 1.5);
      ctx.fillStyle = P.foam;
      ctx.beginPath();
      ctx.arc(px, py, 3 + hash2(f.seed, i, 14) * 3.4, 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 1.2, ctx.globalAlpha * 0.85);
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }
}
