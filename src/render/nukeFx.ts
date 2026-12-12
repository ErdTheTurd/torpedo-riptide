import { NUKE_FLIGHT } from '../game/sim';
import type { ShipState } from '../game/types';
import { hash2, inkStroke } from './handdrawn';
import { P } from './palette';
import { drawInkSmokePuff } from './seaArt';

/** Seconds the warhead takes to come down. Same constant the sim uses for its impact timer. */
const INCOMING_SEC = NUKE_FLIGHT;
/** Seconds the blast stays on screen: the strike itself, then the cloud thinning and the foam settling. */
const BLAST_SEC = 2.2;
/** Most strikes drawn at once (a /nuke volley can have a dozen). */
const MAX_FX = 30;
/** A volley blast is drawn at this fraction of a lone ICBM's size, in the light style. */
const VOLLEY_SCALE = 0.62;
/** How far above the target the warhead starts, and how far to the side it swings in from. */
const DROP_HEIGHT = 820;
const DROP_SWING = 360;

interface Incoming {
  kind: 'incoming';
  targetId: number;
  ownerId: number;
  x: number;
  y: number;
  /** Where the launching ship is, so its launch smoke follows it. */
  ox: number;
  oy: number;
  hasOwner: boolean;
  t: number;
  seed: number;
  /** One of many warheads in a /nuke volley: drawn lighter so a whole sea of them stays smooth. */
  volley?: boolean;
}

interface Blast {
  kind: 'blast';
  x: number;
  y: number;
  t: number;
  seed: number;
  volley?: boolean;
}

type Fx = Incoming | Blast;

const clamp01 = (k: number): number => Math.min(1, Math.max(0, k));
const easeOut = (k: number): number => 1 - Math.pow(1 - clamp01(k), 3);
const easeInOut = (k: number): number => {
  const c = clamp01(k);
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
};

/** Aftershocks after the first jolt of a blast: seconds after impact and shake strength. */
const AFTERSHOCKS: Array<[number, number]> = [
  [0.22, 7],
  [0.5, 4.5],
];

/**
 * Hand-inked ICBM strike effects: the target reticle and diving warhead (about 1.4s), then the blast
 * (about 2.2s). Renderer-local on every client; the sim only sends the launch and blast events.
 */
export class NukeFx {
  private list: Fx[] = [];
  private nextSeed = 1;
  /** Aftershocks still waiting to fire: [seconds until it fires, strength, x, y]. */
  private pendingShakes: Array<[number, number, number, number]> = [];

  get active(): boolean {
    return this.list.length > 0;
  }

  /** True while a diving warhead (with its own big reticle) is still on its way to this ship. */
  hasIncoming(shipId: number): boolean {
    for (const f of this.list) if (f.kind === 'incoming' && f.targetId === shipId) return true;
    return false;
  }

  clear(): void {
    this.list = [];
    this.pendingShakes = [];
  }

  launch(x: number, y: number, targetId: number, ownerId = -1, volley = false): void {
    this.list.push({ kind: 'incoming', targetId, ownerId, x, y, ox: x, oy: y, hasOwner: false, t: 0, seed: this.nextSeed++, volley });
    if (this.list.length > MAX_FX) this.list.shift();
  }

  /** shipId and attackerId are the blast event's: they name the one warhead that landed (same pair the launch event carried). */
  blast(x: number, y: number, volley = false, shipId?: number, attackerId = -1): void {
    // The warhead for this target and shooter has landed; other warheads in flight stay up, however close.
    if (shipId !== undefined) {
      const i = this.list.findIndex((f) => f.kind === 'incoming' && f.targetId === shipId && f.ownerId === attackerId);
      if (i >= 0) this.list.splice(i, 1);
    }
    this.list.push({ kind: 'blast', x, y, t: 0, seed: this.nextSeed++, volley });
    if (this.list.length > MAX_FX) this.list.shift();
    if (!volley) for (const [delay, amount] of AFTERSHOCKS) this.pendingShakes.push([delay, amount, x, y]);
  }

  /** Aftershocks that came due this frame, for the renderer to turn into camera shake. */
  update(dt: number, ships: ShipState[]): Array<{ amount: number; x: number; y: number }> {
    for (const f of this.list) {
      f.t += dt;
      if (f.kind === 'incoming') {
        const s = ships.find((sh) => sh.id === f.targetId);
        if (s && s.alive) {
          f.x = s.x;
          f.y = s.y;
        }
        if (f.t < 1.0) {
          const o = ships.find((sh) => sh.id === f.ownerId);
          if (o && o.alive) {
            f.ox = o.x;
            f.oy = o.y;
            f.hasOwner = true;
          }
        }
      }
    }
    // A warhead whose blast event never arrived (dropped packet) should not hang around.
    this.list = this.list.filter((f) => (f.kind === 'incoming' ? f.t < INCOMING_SEC + 0.6 : f.t < BLAST_SEC));
    const due: Array<{ amount: number; x: number; y: number }> = [];
    if (this.pendingShakes.length > 0) {
      for (const p of this.pendingShakes) p[0] -= dt;
      for (const p of this.pendingShakes) if (p[0] <= 0) due.push({ amount: p[1], x: p[2], y: p[3] });
      this.pendingShakes = this.pendingShakes.filter((p) => p[0] > 0);
    }
    return due;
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
        if (!inView(f.x, f.y - DROP_HEIGHT * 0.4, 700)) continue;
        const p = unwrap(f.x, f.y);
        const o = f.hasOwner && inView(f.ox, f.oy, 120) ? unwrap(f.ox, f.oy) : null;
        this.drawIncoming(ctx, f, p.x, p.y, o, isHigh && !f.volley, reducedMotion);
      } else {
        if (!inView(f.x, f.y, 620)) continue;
        const p = unwrap(f.x, f.y);
        this.drawBlast(ctx, f, p.x, p.y, isHigh && !f.volley, reducedMotion, time);
      }
    }
  }

  /** Warhead position at flight progress k (0 at launch, 1 at impact), relative to the target. */
  private warheadAt(k: number): { x: number; y: number } {
    const r = 1 - clamp01(k);
    return { x: -DROP_SWING * Math.pow(r, 1.7), y: -(Math.pow(r, 2.1) * DROP_HEIGHT + 4) };
  }

  private drawIncoming(
    ctx: CanvasRenderingContext2D,
    f: Incoming,
    x: number,
    y: number,
    owner: { x: number; y: number } | null,
    isHigh: boolean,
    reducedMotion: boolean,
  ): void {
    const k = clamp01(f.t / INCOMING_SEC);
    const lock = easeInOut(k);
    // The reticle swings in wide, then snaps tight in the last stretch.
    const R = 150 - 108 * lock - 10 * Math.pow(k, 6);
    const spin = reducedMotion ? 0 : f.t * (1.4 + 3.2 * k);
    const pulse = reducedMotion ? 1 : 1 + Math.sin(f.t * 16) * 0.025 * k;

    // Launch smoke from the shooter's deck, billowing up and drifting off
    if (owner && f.t < 1.0) {
      const puffs = isHigh ? 5 : 3;
      for (let i = 0; i < puffs; i++) {
        const pk = clamp01((f.t - i * 0.06) / 0.9);
        if (pk <= 0) continue;
        const px = owner.x + (hash2(f.seed, i, 2) - 0.5) * 34 + 26 * pk * (hash2(f.seed, i, 3) - 0.3);
        const py = owner.y - 14 - 46 * easeOut(pk) - i * 4;
        drawInkSmokePuff(ctx, px, py, 12 + 26 * pk, f.seed * 13 + i, f.t, (1 - pk) * 0.75, isHigh, reducedMotion, i % 2 ? P.paperDeep : P.ironDark);
      }
    }

    ctx.save();
    ctx.translate(x, y);

    // Shadow of the warhead growing darker and wider on the water
    ctx.globalAlpha = 0.1 + 0.34 * k * k;
    ctx.fillStyle = P.ink;
    ctx.beginPath();
    ctx.ellipse(0, 6, (14 + 62 * k * k) * pulse, (6 + 26 * k * k) * pulse, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.18 + 0.22 * k;
    ctx.beginPath();
    ctx.ellipse(0, 6, (6 + 30 * k * k) * pulse, 3 + 13 * k * k, 0, 0, Math.PI * 2);
    ctx.fill();

    // Inked reticle: wobbly rust double ring, brass counter-rotating arcs, tick marks that close in
    ctx.save();
    ctx.rotate(spin);
    ctx.scale(pulse, pulse);
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 0) inkStroke(ctx, P.paper, 7, 0.6);
      else inkStroke(ctx, P.rust, 3.2, 0.97);
      ctx.beginPath();
      const steps = 30;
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
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const inner = R * 0.7 - 10 * k;
        ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
        ctx.lineTo(Math.cos(a) * (R + 20), Math.sin(a) * (R + 20));
      }
      ctx.stroke();
    }
    ctx.restore();
    // Brass arcs turning the other way
    ctx.save();
    ctx.rotate(-spin * 1.4);
    inkStroke(ctx, P.mustard, 4, 0.95);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      const a0 = (i / 3) * Math.PI * 2;
      ctx.arc(0, 0, R * 1.22, a0, a0 + 0.9);
      ctx.stroke();
    }
    ctx.setLineDash([8, 9]);
    inkStroke(ctx, P.ink, 1.6, 0.8);
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.42, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    // Cross-hair lines through the middle once the lock tightens
    if (k > 0.35) {
      inkStroke(ctx, P.rustDark, 1.8, Math.min(1, (k - 0.35) * 2.5));
      ctx.beginPath();
      ctx.moveTo(-R * 0.4, 0);
      ctx.lineTo(R * 0.4, 0);
      ctx.moveTo(0, -R * 0.4);
      ctx.lineTo(0, R * 0.4);
      ctx.stroke();
    }
    ctx.restore();

    // Warhead on a steep diving arc, with a billowing smoke-and-ember trail climbing behind it
    const head = this.warheadAt(k);
    const wx = x + head.x;
    const wy = y + head.y;
    const behind = this.warheadAt(Math.max(0, k - 0.02));
    const ang = Math.atan2(head.y - behind.y, head.x - behind.x);
    const trailN = isHigh ? 15 : 8;
    ctx.save();
    for (let i = trailN; i >= 1; i--) {
      const age = i / trailN;
      const pk = Math.max(0, k - age * 0.2);
      if (pk <= 0 && k < 0.06) continue;
      const p = this.warheadAt(pk);
      const px = x + p.x + (hash2(f.seed, i, 9) - 0.5) * (6 + 22 * age);
      const py = y + p.y + (hash2(f.seed, i, 10) - 0.5) * (6 + 14 * age);
      const a = (1 - age) * 0.8 + 0.1;
      drawInkSmokePuff(ctx, px, py, 8 + age * 30, f.seed * 17 + i, f.t, a, isHigh, reducedMotion, i % 3 === 0 ? P.rustDark : i % 3 === 1 ? P.ironDark : P.iron);
    }
    // Embers: small brass and rust flecks falling off the tail
    if (!reducedMotion) {
      for (let i = 0; i < 9; i++) {
        const pk = Math.max(0, k - (0.012 + hash2(f.seed, i, 31) * 0.1));
        const p = this.warheadAt(pk);
        const fall = (k - pk) * 160;
        ctx.globalAlpha = 0.9 * (1 - (k - pk) / 0.12);
        ctx.fillStyle = i % 2 ? P.mustardLight : P.rust;
        ctx.beginPath();
        ctx.arc(x + p.x + (hash2(f.seed, i, 32) - 0.5) * 26, y + p.y + fall * 0.4 + (hash2(f.seed, i, 33) - 0.5) * 12, 2 + hash2(f.seed, i, 34) * 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.translate(wx, wy);
    ctx.rotate(ang - Math.PI / 2);
    const sc = 1.1 + 0.7 * lock;
    ctx.scale(sc, sc);
    drawWarhead(ctx);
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
    const t = f.t;
    const k = clamp01(t / BLAST_SEC);
    // Everything holds full strength for about 1.1s, then thins out over the rest.
    const fade = clamp01((BLAST_SEC - t) / 1.1);
    ctx.save();
    ctx.translate(x, y);
    if (f.volley) ctx.scale(VOLLEY_SCALE, VOLLEY_SCALE);

    // Scorched patch on the water: spreads fast, then lingers and slowly fades
    ctx.globalAlpha = 0.4 * fade;
    ctx.fillStyle = P.ink;
    ctx.beginPath();
    ctx.ellipse(0, 6, 170 * easeOut(k * 2.2), 78 * easeOut(k * 2.2), 0, 0, Math.PI * 2);
    ctx.fill();

    // Impact flash: flat warm parchment disc with an inked rim and jagged rays, over in a blink
    if (t < 0.28) {
      const fa = 1 - t / 0.28;
      ctx.globalAlpha = 0.9 * fa;
      ctx.fillStyle = P.paperWarm;
      ctx.beginPath();
      ctx.arc(0, -10, 80 + 220 * (1 - fa), 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 4, fa);
      ctx.stroke();
      const spikes = 14;
      ctx.beginPath();
      for (let i = 0; i < spikes * 2; i++) {
        const a = (i / (spikes * 2)) * Math.PI * 2 + hash2(f.seed, i, 41) * 0.1;
        const rr = (i % 2 === 0 ? 150 + hash2(f.seed, i, 42) * 70 : 70) * (0.5 + 0.8 * (1 - fa));
        const px = Math.cos(a) * rr;
        const py = -10 + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.globalAlpha = 0.55 * fa;
      ctx.fillStyle = P.mustardLight;
      ctx.fill();
      inkStroke(ctx, P.rustDark, 2.4, fa);
      ctx.stroke();
    }

    // Shockwave rings, staggered across the sea: ink line plus foam highlight
    const rings = [
      { delay: 0, max: 560, w: 14, dur: 1.5 },
      { delay: 0.12, max: 440, w: 11, dur: 1.5 },
      { delay: 0.26, max: 320, w: 9, dur: 1.4 },
      { delay: 0.45, max: 220, w: 7, dur: 1.3 },
    ];
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r]!;
      const rk = (t - ring.delay) / ring.dur;
      if (rk <= 0 || rk >= 1) continue;
      const rad = ring.max * easeOut(rk);
      const a = (1 - rk) * 0.95;
      for (let pass = 0; pass < 2; pass++) {
        if (pass === 0) inkStroke(ctx, P.ink, ring.w * (1 - rk) + 1.5, a * 0.8);
        else inkStroke(ctx, P.foam, Math.max(1, ring.w * 0.5 * (1 - rk)), a);
        ctx.beginPath();
        const steps = 80;
        for (let i = 0; i <= steps; i++) {
          const ang = (i / steps) * Math.PI * 2;
          const wob = 1 + (hash2(f.seed + r, (i >> 2) % 20, 7) - 0.5) * 0.06;
          const px = Math.cos(ang) * rad * wob;
          const py = 6 + Math.sin(ang) * rad * wob * 0.55;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    }

    // Churning foam on the water that lingers after the target has gone down
    const foamA = clamp01((t - 0.15) / 0.3) * clamp01((BLAST_SEC - t) / 1.0);
    if (foamA > 0.02) {
      const patches = isHigh ? 12 : 7;
      for (let i = 0; i < patches; i++) {
        const ang = hash2(f.seed, i, 51) * Math.PI * 2;
        const dist = (40 + hash2(f.seed, i, 52) * 120) * (0.6 + 0.4 * easeOut(t * 0.8));
        const bob = reducedMotion ? 0 : Math.sin(time * 3 + i * 1.7) * 2.5;
        const px = Math.cos(ang) * dist;
        const py = 8 + Math.sin(ang) * dist * 0.4 + bob;
        const rw = 16 + hash2(f.seed, i, 53) * 20;
        ctx.globalAlpha = foamA * 0.92;
        ctx.fillStyle = i % 3 === 0 ? P.paperWarm : P.foam;
        ctx.beginPath();
        ctx.ellipse(px, py, rw, rw * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
        inkStroke(ctx, P.ink, 1.5, foamA * 0.75);
        ctx.stroke();
      }
    }

    // Mushroom cloud: stem climbs fast, the cap billows out and the whole thing slowly slumps and thins
    const rise = t < 0.75 ? easeOut(t / 0.75) : 1 - 0.28 * easeInOut((t - 0.75) / (BLAST_SEC - 0.75));
    const colH = 215 * rise;
    const grow = easeOut(t / 1.3);
    const colW = 26 + 22 * grow;
    const colAlpha = clamp01(fade * 1.3);
    if (colH > 6) {
      drawStem(ctx, f.seed, colW, colH, colAlpha);
      // Dark ground smoke boiling out at the foot of the stem
      const foot = isHigh ? 6 : 4;
      for (let i = 0; i < foot; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const pk = clamp01((t - 0.05 * i) / 1.5);
        if (pk <= 0) continue;
        drawInkSmokePuff(
          ctx,
          side * (30 + 52 * easeOut(pk) + i * 8),
          -8 - 20 * pk - (i % 3) * 6,
          24 + 30 * pk,
          f.seed * 7 + i,
          time,
          clamp01((1 - pk) * 1.7) * 0.85,
          isHigh,
          reducedMotion,
          i % 2 ? P.ironDark : P.rustDark,
        );
      }
      // Cap: back layer of charcoal lobes, a rust-tinted middle layer, cream lobes in front
      const capR = 22 + 34 * grow;
      const lobes = isHigh ? 9 : 6;
      const layers: Array<{ fill: string; scale: number; dy: number; tint: number }> = [
        { fill: P.ironDark, scale: 1.25, dy: -capR * 0.25, tint: 0 },
        { fill: P.rustDark, scale: 0.98, dy: -capR * 0.05, tint: 1 },
        { fill: P.paperDeep, scale: 0.7, dy: capR * 0.14, tint: 2 },
      ];
      for (const layer of layers) {
        for (let i = 0; i < lobes; i++) {
          const a = (i / lobes) * Math.PI * 2 + hash2(f.seed, i + layer.tint * 9, 61) * 0.5;
          const billow = reducedMotion ? 0 : Math.sin(time * 2.3 + i * 1.9 + layer.tint) * 0.05;
          const spread = capR * layer.scale * 1.15 * (1 + billow);
          const lx = Math.cos(a) * spread * 1.35;
          const ly = -colH + layer.dy + Math.sin(a) * spread * 0.55;
          const lr = capR * layer.scale * (0.48 + hash2(f.seed, i, 62 + layer.tint) * 0.3);
          ctx.globalAlpha = colAlpha * (layer.tint === 1 ? 0.82 : 0.94);
          ctx.fillStyle = layer.fill;
          ctx.beginPath();
          ctx.arc(lx, ly, lr, 0, Math.PI * 2);
          ctx.fill();
          inkStroke(ctx, P.ink, 2.2, colAlpha * 0.9);
          ctx.stroke();
          // Two inked curls on each cream lobe to read as puffed vapour, not a flat disc
          if (layer.tint === 2) {
            inkStroke(ctx, P.inkSoft, 1.3, colAlpha * 0.5);
            ctx.beginPath();
            ctx.arc(lx - lr * 0.1, ly + lr * 0.08, lr * 0.55, Math.PI * 0.95, Math.PI * 1.7);
            ctx.stroke();
          }
        }
      }
      // Rolling skirt where the cap folds back over the stem
      ctx.globalAlpha = colAlpha;
      ctx.fillStyle = P.paperDeep;
      ctx.beginPath();
      ctx.ellipse(0, -colH + capR * 0.55, capR * 1.15, capR * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 2.2, colAlpha * 0.9);
      ctx.stroke();
    }

    // Smoke left drifting over the water as the cloud thins out
    if (t > 0.5) {
      const lingerA = clamp01((t - 0.5) / 0.4) * clamp01((BLAST_SEC - t) / 0.8);
      const lp = isHigh ? 5 : 3;
      for (let i = 0; i < lp; i++) {
        const drift = (t - 0.5) * (14 + i * 4) * (i % 2 ? 1 : -1);
        drawInkSmokePuff(ctx, drift + (hash2(f.seed, i, 71) - 0.5) * 80, -30 - i * 18 - (t - 0.5) * 22, 34 + i * 7, f.seed * 5 + i, time, lingerA * 0.6, isHigh, reducedMotion, P.ironDark);
      }
    }

    // Wood splinters thrown up and tumbling back down
    const splinters = isHigh ? 16 : 9;
    for (let i = 0; i < splinters; i++) {
      const ang = hash2(f.seed, i, 81) * Math.PI * 2;
      const spd = 120 + hash2(f.seed, i, 82) * 260;
      const life = 1.5 + hash2(f.seed, i, 83) * 0.4;
      if (t > life) continue;
      const px = Math.cos(ang) * spd * t * 0.7;
      const py = Math.sin(ang) * spd * t * 0.25 - (420 * t - 330 * t * t) * (0.5 + hash2(f.seed, i, 84) * 0.6) - 10;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(reducedMotion ? ang : ang + t * (6 + hash2(f.seed, i, 85) * 8));
      ctx.globalAlpha = clamp01((life - t) / 0.4);
      ctx.fillStyle = i % 2 ? P.deck : P.deckDark;
      const len = 11 + hash2(f.seed, i, 86) * 12;
      ctx.beginPath();
      ctx.moveTo(-len / 2, -2);
      ctx.lineTo(len / 2, -1);
      ctx.lineTo(len / 2 + 3, 1);
      ctx.lineTo(-len / 2, 2.5);
      ctx.closePath();
      ctx.fill();
      inkStroke(ctx, P.ink, 1.2, ctx.globalAlpha);
      ctx.stroke();
      ctx.restore();
    }

    // Spray: foam droplets thrown out and falling back
    const drops = isHigh ? 30 : 16;
    for (let i = 0; i < drops; i++) {
      const ang = hash2(f.seed, i, 11) * Math.PI * 2;
      const spd = 150 + hash2(f.seed, i, 12) * 330;
      const dt = t * 1.0;
      if (dt > 1.7) continue;
      const px = Math.cos(ang) * spd * dt * 0.55;
      const py = Math.sin(ang) * spd * dt * 0.3 - (280 * dt - 330 * dt * dt) * (0.5 + hash2(f.seed, i, 13) * 0.7);
      ctx.globalAlpha = Math.max(0, 1 - dt / 1.7);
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

/** Stem: foam-coloured with diagonal cross-hatching in ink, curved sides, flared at the waterline. */
function drawStem(ctx: CanvasRenderingContext2D, seed: number, colW: number, colH: number, alpha: number): void {
  const rows = 14;
  const half = (u: number, side: number): number =>
    colW * (1 - 0.38 * u) * (1 + 0.7 * Math.exp(-u * 9)) * (1 + (hash2(seed, Math.round(u * rows) + side * 40, 21) - 0.5) * 0.14);
  const sides = (): void => {
    ctx.beginPath();
    ctx.moveTo(-half(0, 0), 2);
    for (let s = 1; s <= rows; s++) {
      const u = s / rows;
      const pu = (s - 0.5) / rows;
      ctx.quadraticCurveTo(-half(pu, 0) * 1.03, -colH * pu, -half(u, 0), -colH * u);
    }
    ctx.lineTo(half(1, 1), -colH);
    for (let s = rows - 1; s >= 0; s--) {
      const u = s / rows;
      const pu = (s + 0.5) / rows;
      ctx.quadraticCurveTo(half(pu, 1) * 1.03, -colH * pu, half(u, 1), -colH * u + (s === 0 ? 2 : 0));
    }
  };
  // Flared foam skirt at the waterline
  ctx.globalAlpha = alpha;
  ctx.fillStyle = P.foam;
  ctx.beginPath();
  ctx.ellipse(0, 4, colW * 2.5, colW * 0.62, 0, 0, Math.PI * 2);
  ctx.fill();
  inkStroke(ctx, P.ink, 2, alpha * 0.9);
  ctx.stroke();
  sides();
  ctx.closePath();
  ctx.fillStyle = P.foam;
  ctx.globalAlpha = alpha;
  ctx.fill();
  // Cross-hatching, clipped to the stem
  ctx.save();
  sides();
  ctx.closePath();
  ctx.clip();
  inkStroke(ctx, P.inkSoft, 1.2, alpha * 0.5);
  ctx.beginPath();
  const step = 11;
  for (let yy = -colH - colW * 2; yy < 20; yy += step) {
    ctx.moveTo(-colW * 2, yy + colW * 2);
    ctx.lineTo(colW * 2, yy - colW * 2);
  }
  ctx.stroke();
  inkStroke(ctx, P.rustDark, 1, alpha * 0.32);
  ctx.beginPath();
  for (let yy = -colH - colW * 2; yy < 20; yy += step * 1.6) {
    ctx.moveTo(-colW * 2, yy - colW * 2);
    ctx.lineTo(colW * 2, yy + colW * 2);
  }
  ctx.stroke();
  ctx.restore();
  // Ink only the two sides; the foot meets the skirt and the top is hidden by the cap
  sides();
  inkStroke(ctx, P.ink, 2.8, alpha * 0.95);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** Inked warhead, nose pointing down the local +y axis. */
function drawWarhead(ctx: CanvasRenderingContext2D): void {
  ctx.globalAlpha = 1;
  // Body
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
  // Brass bands
  ctx.fillStyle = P.mustard;
  ctx.fillRect(-9.6, -8, 19.2, 4);
  ctx.fillRect(-9.4, -17, 18.8, 2.5);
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
  // Exhaust flame at the tail: flat brass and rust teardrops
  ctx.fillStyle = P.mustardLight;
  ctx.beginPath();
  ctx.moveTo(-6, -22);
  ctx.quadraticCurveTo(0, -56, 6, -22);
  ctx.fill();
  ctx.fillStyle = P.rust;
  ctx.beginPath();
  ctx.moveTo(-3.5, -22);
  ctx.quadraticCurveTo(0, -42, 3.5, -22);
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
  // Small inked ring marking on the body
  ctx.beginPath();
  ctx.arc(0, 0, 3.4, 0, Math.PI * 2);
  inkStroke(ctx, P.paper, 1.6, 0.9);
  ctx.stroke();
  ctx.globalAlpha = 1;
}
