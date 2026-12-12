/**
 * The Kraken, drawn like a sea monster off an old inked chart: a slate-and-burgundy mantle with
 * a foam-scalloped waterline, seven curling tentacles with pale suckers and cross-hatching, dark
 * ripples that warn where a tentacle will fall, and an ink-whirlpool spiral while it drags ships in.
 * Flat watercolor fills, ink outlines, no glow. Reduced motion tones the writhing right down.
 */
import { WORLD_SIZE } from '../game/constants';
import { wrapDelta } from '../game/math';
import { KRAKEN_PULL_RANGE, KRAKEN_SLAM_RADIUS, KRAKEN_SLAM_WARN, KRAKEN_SINK_TIME } from '../game/kraken';
import type { KrakenSlam, KrakenState, SimEvent } from '../game/types';
import { bumpShake, type Camera } from './camera';
import { hash2, inkStroke } from './handdrawn';
import { P } from './palette';

const SLATE = '#24404a';
const SLATE_LIGHT = '#375a63';
const SLATE_DARK = '#17303a';
const BURGUNDY = '#6a2d33';
const BURGUNDY_DARK = '#4a1f26';
const SUCKER = '#dccfae';
const TENTACLES = 7;
const MAX_N = 18;

const lx = new Float32Array(MAX_N + 1);
const ly = new Float32Array(MAX_N + 1);
const rx = new Float32Array(MAX_N + 1);
const ry = new Float32Array(MAX_N + 1);
const cx = new Float32Array(MAX_N + 1);
const cy = new Float32Array(MAX_N + 1);
const nxs = new Float32Array(MAX_N + 1);
const nys = new Float32Array(MAX_N + 1);
const hws = new Float32Array(MAX_N + 1);

interface Ring {
  x: number;
  y: number;
  t: number;
  life: number;
  size: number;
  kind: 'slam' | 'rise' | 'hit' | 'ink';
}

const easeOut = (t: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

export class KrakenFx {
  private rings: Ring[] = [];
  private lastHp = -1;
  private flash = 0;

  clear(): void {
    this.rings = [];
    this.lastHp = -1;
    this.flash = 0;
  }

  /** Reads the sim events that need a visual or a camera kick. `near` tells whether a point is on or near screen. */
  ingest(
    events: SimEvent[],
    cam: Camera,
    reduced: boolean,
    near: (x: number, y: number, m: number) => boolean,
    playerId: number,
  ): void {
    for (const e of events) {
      if (e.type === 'kraken_slam') {
        this.rings.push({ x: e.x, y: e.y, t: 0, life: 0.9, size: KRAKEN_SLAM_RADIUS * 1.5, kind: 'slam' });
        if (near(e.x, e.y, 360)) bumpShake(cam, 9, reduced);
      } else if (e.type === 'kraken_rise') {
        for (let i = 0; i < 3; i++) this.rings.push({ x: e.x, y: e.y, t: -i * 0.28, life: 1.6, size: 190 + i * 70, kind: 'rise' });
        if (near(e.x, e.y, 700)) bumpShake(cam, 8, reduced);
      } else if (e.type === 'kraken_hit') {
        this.rings.push({ x: e.x, y: e.y, t: 0, life: 0.45, size: e.heavy ? 40 : 26, kind: 'hit' });
        if (e.attackerId === playerId) bumpShake(cam, e.heavy ? 4.5 : 2.2, reduced);
      } else if (e.type === 'kraken_ink') {
        this.rings.push({ x: e.x, y: e.y, t: 0, life: 1.2, size: 260, kind: 'ink' });
      } else if (e.type === 'kraken_die') {
        for (let i = 0; i < 3; i++) this.rings.push({ x: e.x, y: e.y, t: -i * 0.35, life: 1.9, size: 230 + i * 90, kind: 'rise' });
        if (near(e.x, e.y, 900)) bumpShake(cam, 14, reduced, undefined, 14);
      }
    }
    if (this.rings.length > 24) this.rings.splice(0, this.rings.length - 24);
  }

  update(dt: number, k: KrakenState | null | undefined): void {
    for (const r of this.rings) r.t += dt;
    this.rings = this.rings.filter((r) => r.t < r.life);
    this.flash = Math.max(0, this.flash - dt * 4.5);
    if (!k) {
      this.lastHp = -1;
      return;
    }
    if (this.lastHp >= 0 && k.hp < this.lastHp - 0.5) this.flash = 1;
    this.lastHp = k.hp;
  }

  /** Foam rings and splashes on the water (under everything on the surface). */
  drawRings(ctx: CanvasRenderingContext2D, ux: (x: number) => number, uy: (y: number) => number): void {
    for (const r of this.rings) {
      if (r.t < 0) continue;
      const p = r.t / r.life;
      const x = ux(r.x);
      const y = uy(r.y);
      ctx.save();
      ctx.translate(x, y);
      if (r.kind === 'ink') {
        ctx.globalAlpha = (1 - p) * 0.5;
        ctx.fillStyle = P.ink;
        ctx.beginPath();
        ctx.arc(0, 0, r.size * (0.3 + p * 0.7), 0, Math.PI * 2);
        ctx.fill();
      } else {
        const rad = r.size * (0.25 + easeOut(p) * 0.75);
        inkStroke(ctx, P.foam, Math.max(1.5, 5 * (1 - p)), (1 - p) * 0.95);
        ctx.setLineDash([rad * 0.5, rad * 0.22, rad * 0.14, rad * 0.2]);
        ctx.lineDashOffset = -r.size * p;
        ctx.beginPath();
        ctx.ellipse(0, 0, rad, rad * 0.9, 0.3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        if (r.kind === 'slam' || r.kind === 'hit') {
          inkStroke(ctx, P.ink, 1.3, (1 - p) * 0.55);
          ctx.beginPath();
          ctx.ellipse(0, 0, rad * 1.07, rad * 0.97, 0.3, 0.4, 2.2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  /** The monster itself (mantle and idle tentacles, under ships). Positions are already unwrapped to the camera. */
  drawBody(
    ctx: CanvasRenderingContext2D,
    k: KrakenState,
    ux: number,
    uy: number,
    time: number,
    reduced: boolean,
    hi: boolean,
  ): void {
    const R = k.radius;
    const rise = k.state === 0 ? easeOut(k.stateT / 2.4) : 1;
    const sink = k.state === 2 ? Math.min(1, k.stateT / KRAKEN_SINK_TIME) : 0;
    const alpha = k.state === 2 ? 1 - sink * sink : 0.35 + rise * 0.65;
    const scale = k.state === 0 ? 0.5 + 0.5 * rise : 1 - 0.28 * sink;
    const mot = reduced ? 0.28 : 1;
    const tm = time * (reduced ? 0.4 : 1);
    const bob = reduced ? 0 : Math.sin(time * 1.7) * 2.4;
    const boil = reduced ? 0 : Math.floor(time * 6);

    ctx.save();
    ctx.translate(ux, uy + bob);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;

    // Dark water wash beneath, then broken foam rings churning round the mantle.
    ctx.fillStyle = 'rgba(9, 28, 36, 0.34)';
    ctx.beginPath();
    ctx.ellipse(6, 8, R * 1.55, R * 1.4, 0.2, 0, Math.PI * 2);
    ctx.fill();
    for (let ring = 0; ring < 3; ring++) {
      const rad = R * (1.18 + ring * 0.2) + (reduced ? 0 : Math.sin(tm * 2 + ring * 1.9) * 5);
      inkStroke(ctx, P.foam, 3.2 - ring * 0.6, 0.85 - ring * 0.2);
      ctx.setLineDash([rad * 0.55, rad * 0.2, rad * 0.16, rad * 0.24]);
      ctx.lineDashOffset = reduced ? ring * 30 : -tm * (24 + ring * 9) * (ring % 2 ? -1 : 1);
      ctx.beginPath();
      ctx.ellipse(0, 0, rad, rad * 0.92, 0.25 * ring, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    if (k.pull > 0) this.drawWhirl(ctx, k, tm, hi);

    // Tentacles first so the mantle covers their roots.
    const n = hi ? 16 : 10;
    const slammers = slamAssignments(k);
    for (let i = 0; i < TENTACLES; i++) {
      if (slammers.has(i)) continue;
      this.tentacle(ctx, k, i, n, tm, mot, rise, sink, null, 0, 0, hi);
    }

    this.mantle(ctx, k, tm, boil, hi, mot);
    ctx.restore();
  }

  /** The tentacles that are mid-slam, drawn over the ships they come down on. */
  drawSlammers(
    ctx: CanvasRenderingContext2D,
    k: KrakenState,
    ux: number,
    uy: number,
    time: number,
    reduced: boolean,
    hi: boolean,
    unwrapX: (x: number) => number,
    unwrapY: (y: number) => number,
  ): void {
    if (!k.slams.length || k.state === 2) return;
    const mot = reduced ? 0.28 : 1;
    const tm = time * (reduced ? 0.4 : 1);
    const assign = slamAssignments(k);
    const n = hi ? 16 : 10;
    ctx.save();
    ctx.translate(ux, uy);
    for (const [i, sl] of assign) {
      const tx = unwrapX(sl.x) - ux;
      const ty = unwrapY(sl.y) - uy;
      this.tentacle(ctx, k, i, n, tm, mot, 1, 0, sl, tx, ty, hi);
    }
    ctx.restore();
  }

  /** Dark inked ripples where a tentacle is about to land (under ships). */
  drawTelegraphs(ctx: CanvasRenderingContext2D, k: KrakenState, ux: (x: number) => number, uy: (y: number) => number, time: number, reduced: boolean): void {
    for (const sl of k.slams) {
      if (sl.struck) continue;
      const p = Math.min(1, sl.t / KRAKEN_SLAM_WARN);
      const x = ux(sl.x);
      const y = uy(sl.y);
      const R = KRAKEN_SLAM_RADIUS;
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = P.ink;
      ctx.globalAlpha = 0.14 + 0.2 * p;
      ctx.beginPath();
      ctx.ellipse(0, 0, R, R * 0.92, 0, 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 2.2, 0.72);
      ctx.setLineDash([9, 7]);
      ctx.lineDashOffset = reduced ? 0 : -time * 14;
      ctx.beginPath();
      ctx.ellipse(0, 0, R, R * 0.92, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      // The closing ripple: shrinks onto the mark as the strike nears.
      const inner = R * (1 - 0.82 * p);
      inkStroke(ctx, p > 0.7 ? P.rust : P.ink, 2.4, 0.85);
      ctx.beginPath();
      ctx.ellipse(0, 0, inner, inner * 0.92, 0, 0, Math.PI * 2);
      ctx.stroke();
      inkStroke(ctx, P.ink, 1.6, 0.6);
      for (let a = 0; a < 4; a++) {
        const ang = a * (Math.PI / 2) + Math.PI / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * R * 0.58, Math.sin(ang) * R * 0.58);
        ctx.lineTo(Math.cos(ang) * R * 0.84, Math.sin(ang) * R * 0.84);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /** Floating parchment hull bar above the mantle. */
  drawBar(ctx: CanvasRenderingContext2D, k: KrakenState, ux: number, uy: number): void {
    if (k.state === 2) return;
    const w = 150;
    const h = 13;
    const x = ux - w / 2;
    const y = uy - k.radius * 1.62;
    const f = Math.max(0, Math.min(1, k.hp / k.maxHp));
    ctx.save();
    ctx.font = '700 13px Fondamento, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = P.ink;
    ctx.strokeText('The Kraken', ux, y - 6);
    ctx.fillStyle = P.paperWarm;
    ctx.fillText('The Kraken', ux, y - 6);
    ctx.fillStyle = P.paper;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = BURGUNDY;
    ctx.fillRect(x + 2, y + 2, (w - 4) * f, h - 4);
    ctx.fillStyle = BURGUNDY_DARK;
    ctx.fillRect(x + 2, y + h - 5, (w - 4) * f, 3);
    inkStroke(ctx, P.ink, 2.2, 1);
    ctx.strokeRect(x, y, w, h);
    inkStroke(ctx, P.ink, 1, 0.55);
    for (let q = 1; q < 4; q++) {
      ctx.beginPath();
      ctx.moveTo(x + (w * q) / 4, y + 1);
      ctx.lineTo(x + (w * q) / 4, y + h - 1);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawWhirl(ctx: CanvasRenderingContext2D, k: KrakenState, tm: number, hi: boolean): void {
    const fade = Math.min(1, k.pull * 2.2, (3.2 - k.pull) * 5 + 0.2);
    const maxR = KRAKEN_PULL_RANGE * 0.95;
    const arms = hi ? 4 : 3;
    ctx.save();
    ctx.globalAlpha *= Math.max(0, fade);
    const g = ctx.createRadialGradient(0, 0, k.radius * 0.8, 0, 0, maxR);
    g.addColorStop(0, 'rgba(13, 43, 54, 0.5)');
    g.addColorStop(1, 'rgba(13, 43, 54, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, maxR, 0, Math.PI * 2);
    ctx.fill();
    for (let a = 0; a < arms; a++) {
      const base = (a / arms) * Math.PI * 2 + tm * 0.9;
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (let s = 0; s <= 22; s++) {
          const t = s / 22;
          const r = k.radius * 1.1 + t * (maxR - k.radius * 1.1);
          const ang = base + t * 3.4 + pass * 0.06;
          const x = Math.cos(ang) * r;
          const y = Math.sin(ang) * r * 0.94;
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        if (pass === 0) inkStroke(ctx, P.ink, 3.4, 0.6);
        else inkStroke(ctx, P.foam, 1.4, 0.7);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private mantle(ctx: CanvasRenderingContext2D, k: KrakenState, tm: number, boil: number, hi: boolean, mot: number): void {
    const R = k.radius;
    const h = k.heading;
    const pts = hi ? 28 : 18;
    const outline = (scale: number, jitter: number, salt: number): void => {
      ctx.beginPath();
      for (let i = 0; i <= pts; i++) {
        const th = (i / pts) * Math.PI * 2;
        const phi = th - (h + Math.PI);
        const tail = Math.pow(Math.max(0, Math.cos(phi)), 4);
        const bumpy = 1 + 0.03 * Math.sin(th * 5 + 1.3) + 0.025 * Math.sin(th * 3 + 0.4);
        const j = jitter ? (hash2(i, boil, salt) - 0.5) * jitter : 0;
        const r = R * scale * (0.93 + 0.4 * tail) * bumpy + j;
        const x = Math.cos(th) * r;
        const y = Math.sin(th) * r * 0.96;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };

    // Fins at the stern.
    for (const side of [-1, 1]) {
      const a = h + Math.PI + side * 0.62;
      ctx.save();
      ctx.translate(Math.cos(a) * R * 1.0, Math.sin(a) * R * 1.0);
      ctx.rotate(a + side * 0.5);
      ctx.fillStyle = BURGUNDY;
      ctx.beginPath();
      ctx.moveTo(-6, 0);
      ctx.quadraticCurveTo(R * 0.34, side * R * 0.34, R * 0.58, side * R * 0.08);
      ctx.quadraticCurveTo(R * 0.3, side * R * 0.02, -6, 0);
      ctx.fill();
      inkStroke(ctx, P.ink, 2.4, 1);
      ctx.stroke();
      ctx.restore();
    }

    outline(1, 1.2, 3);
    ctx.fillStyle = SLATE;
    ctx.fill();
    // Lighter wash on the dome, then burgundy mottling toward the stern.
    ctx.save();
    ctx.clip();
    ctx.fillStyle = SLATE_LIGHT;
    ctx.globalAlpha *= 0.85;
    ctx.beginPath();
    ctx.ellipse(-R * 0.14, -R * 0.2, R * 0.74, R * 0.52, h + 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (hi) {
      ctx.fillStyle = BURGUNDY;
      for (let m = 0; m < 9; m++) {
        const ang = h + Math.PI + (hash2(m, 7, 11) - 0.5) * 2.4;
        const rr = R * (0.35 + hash2(m, 3, 5) * 0.65);
        ctx.globalAlpha = 0.42 + hash2(m, 9, 2) * 0.3;
        ctx.beginPath();
        ctx.ellipse(Math.cos(ang) * rr, Math.sin(ang) * rr, R * (0.1 + hash2(m, 1, 8) * 0.12), R * (0.07 + hash2(m, 2, 6) * 0.08), ang, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    // Ridge lines radiating from the crown, hand-hatched.
    inkStroke(ctx, SLATE_DARK, 1.6, 0.6);
    for (let r = -3; r <= 3; r++) {
      const a = h + Math.PI + r * 0.2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * R * 0.18, Math.sin(a) * R * 0.18);
      ctx.quadraticCurveTo(Math.cos(a + r * 0.08) * R * 0.7, Math.sin(a + r * 0.08) * R * 0.7, Math.cos(a) * R * (1.16 - Math.abs(r) * 0.06), Math.sin(a) * R * (1.16 - Math.abs(r) * 0.06));
      ctx.stroke();
    }
    // Shade the side away from the light.
    ctx.fillStyle = 'rgba(9, 28, 36, 0.3)';
    ctx.beginPath();
    ctx.ellipse(R * 0.28, R * 0.38, R * 0.95, R * 0.58, 0.5, 0, Math.PI * 2);
    ctx.fill();
    if (this.flash > 0) {
      ctx.fillStyle = P.paperWarm;
      ctx.globalAlpha = this.flash * 0.34;
      ctx.fillRect(-R * 2, -R * 2, R * 4, R * 4);
    }
    ctx.restore();
    outline(1, 1.2, 3);
    inkStroke(ctx, P.ink, 3.2, 1);
    ctx.stroke();

    // Foam scallops along the waterline.
    const scallops = hi ? 20 : 12;
    for (let i = 0; i < scallops; i++) {
      const th = (i / scallops) * Math.PI * 2 + (mot < 1 ? 0 : tm * 0.1);
      const phi = th - (h + Math.PI);
      const tail = Math.pow(Math.max(0, Math.cos(phi)), 4);
      const r = R * (0.93 + 0.4 * tail) * 0.99;
      const sr = 5 + hash2(i, 4, 9) * 3.5 + (mot < 1 ? 0 : Math.sin(tm * 3 + i) * 0.9);
      const x = Math.cos(th) * r;
      const y = Math.sin(th) * r * 0.96;
      // A small foam curl lapping outward from the hull edge.
      ctx.fillStyle = P.foam;
      ctx.globalAlpha = 0.88;
      ctx.beginPath();
      ctx.arc(x, y, sr, th - 1.35, th + 1.35);
      ctx.quadraticCurveTo(x - Math.cos(th) * sr * 0.6, y - Math.sin(th) * sr * 0.6, x + Math.cos(th - 1.35) * sr, y + Math.sin(th - 1.35) * sr);
      ctx.fill();
      inkStroke(ctx, P.ink, 1.2, 0.55);
      ctx.beginPath();
      ctx.arc(x, y, sr, th - 1.35, th + 1.35);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Eyes at the bow: pale almonds, rust irises, ink slits and a scowling brow.
    for (const side of [-1, 1]) {
      const a = h + side * 0.5;
      const ex = Math.cos(a) * R * 0.6;
      const ey = Math.sin(a) * R * 0.6;
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(h + side * 0.35);
      ctx.fillStyle = P.paperWarm;
      ctx.beginPath();
      ctx.moveTo(-R * 0.17, 0);
      ctx.quadraticCurveTo(0, -R * 0.15, R * 0.17, 0);
      ctx.quadraticCurveTo(0, R * 0.15, -R * 0.17, 0);
      ctx.fill();
      inkStroke(ctx, P.ink, 2.2, 1);
      ctx.stroke();
      ctx.fillStyle = P.rustDark;
      ctx.beginPath();
      ctx.arc(R * 0.03, 0, R * 0.075, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = P.ink;
      ctx.beginPath();
      ctx.ellipse(R * 0.03, 0, R * 0.022, R * 0.07, 0, 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 3, 1);
      ctx.beginPath();
      ctx.moveTo(-R * 0.2, -R * 0.1 * side);
      ctx.lineTo(R * 0.2, -R * 0.2 * side);
      ctx.stroke();
      ctx.restore();
    }
  }

  private tentacle(
    ctx: CanvasRenderingContext2D,
    k: KrakenState,
    i: number,
    N: number,
    tm: number,
    mot: number,
    rise: number,
    sink: number,
    slam: KrakenSlam | null,
    tx: number,
    ty: number,
    hi: boolean,
  ): void {
    const R = k.radius;
    const a0 = rootAngle(i);
    const baseR = R * 0.62;
    const bx = Math.cos(a0) * baseR;
    const by = Math.sin(a0) * baseR;
    const hw0 = R * 0.118;
    const curlDir = i % 2 ? 1 : -1;
    if (slam) {
      // Straight reach onto the ripple, with a raised, wavering arc before the strike.
      const dx = tx - bx;
      const dy = ty - by;
      const D = Math.hypot(dx, dy) || 1;
      const t = slam.t;
      let q: number;
      if (t < 0.8) q = easeOut(t / 0.8);
      else if (t < KRAKEN_SLAM_WARN + 0.45) q = 1;
      else q = 1 - easeOut((t - KRAKEN_SLAM_WARN - 0.45) / 0.6);
      const raised = t < KRAKEN_SLAM_WARN ? 1 - 0.55 * (t / KRAKEN_SLAM_WARN) : 0.08;
      const px0 = -dy / D;
      const py0 = dx / D;
      const struckNow = t >= KRAKEN_SLAM_WARN && t < KRAKEN_SLAM_WARN + 0.45;
      for (let s = 0; s <= N; s++) {
        const u = s / N;
        const wave = Math.sin(u * 5.2 - tm * 3.2 * mot + i) * (0.05 + 0.04 * (1 - q)) * mot * D;
        const arc = Math.sin(u * Math.PI) * D * 0.16 * raised * curlDir;
        cx[s] = bx + dx * u * q + px0 * (arc + wave * u);
        cy[s] = by + dy * u * q + py0 * (arc + wave * u);
        hws[s] = hw0 * (struckNow ? 1.12 : 0.95) * Math.pow(1 - u * 0.93, 0.8) + 1.6;
      }
    } else {
      const reach = rise * (1 - 0.7 * sink);
      const L = R * (1.78 + 0.22 * Math.sin(tm * 0.7 + i * 2.1)) * reach;
      const seg = L / N;
      let x = bx;
      let y = by;
      for (let s = 0; s <= N; s++) {
        const u = s / N;
        cx[s] = x;
        cy[s] = y;
        hws[s] = hw0 * Math.pow(1 - u * 0.94, 0.85) + 1.5;
        const droop = sink * 0.9 * u;
        const h = a0 + curlDir * (0.22 * u + 1.15 * u * u * u) + mot * 0.5 * Math.sin(u * 4.1 - tm * 1.9 + i * 1.7) * u + droop * curlDir;
        x += Math.cos(h) * seg;
        y += Math.sin(h) * seg;
      }
    }
    // Normals and edges.
    for (let s = 0; s <= N; s++) {
      const p = Math.max(0, s - 1);
      const q = Math.min(N, s + 1);
      let tx2 = cx[q]! - cx[p]!;
      let ty2 = cy[q]! - cy[p]!;
      const tl = Math.hypot(tx2, ty2) || 1;
      tx2 /= tl;
      ty2 /= tl;
      nxs[s] = -ty2;
      nys[s] = tx2;
      lx[s] = cx[s]! + nxs[s]! * hws[s]!;
      ly[s] = cy[s]! + nys[s]! * hws[s]!;
      rx[s] = cx[s]! - nxs[s]! * hws[s]!;
      ry[s] = cy[s]! - nys[s]! * hws[s]!;
    }
    const path = (): void => {
      ctx.beginPath();
      ctx.moveTo(lx[0]!, ly[0]!);
      for (let s = 1; s <= N; s++) ctx.lineTo(lx[s]!, ly[s]!);
      ctx.lineTo(rx[N]!, ry[N]!);
      for (let s = N - 1; s >= 0; s--) ctx.lineTo(rx[s]!, ry[s]!);
      ctx.closePath();
    };
    path();
    ctx.fillStyle = SLATE;
    ctx.fill();
    // Burgundy belly stripe along the right edge.
    ctx.beginPath();
    for (let s = 0; s <= N; s++) {
      const x = cx[s]! - nxs[s]! * hws[s]! * 0.12;
      const y = cy[s]! - nys[s]! * hws[s]! * 0.12;
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let s = N; s >= 0; s--) ctx.lineTo(rx[s]! * 0.88 + cx[s]! * 0.12, ry[s]! * 0.88 + cy[s]! * 0.12);
    ctx.closePath();
    ctx.fillStyle = BURGUNDY;
    ctx.globalAlpha *= 0.92;
    ctx.fill();
    ctx.globalAlpha /= 0.92;
    // Cross-hatching on the slate side.
    inkStroke(ctx, SLATE_DARK, 1.1, 0.55);
    for (let s = 1; s < N - 1; s += hi ? 1 : 2) {
      const w = hws[s]!;
      ctx.beginPath();
      ctx.moveTo(cx[s]! + nxs[s]! * w * 0.2, cy[s]! + nys[s]! * w * 0.2);
      ctx.lineTo(cx[s]! + nxs[s]! * w * 0.82 + nys[s]! * 1.5, cy[s]! + nys[s]! * w * 0.82 - nxs[s]! * 1.5);
      ctx.stroke();
    }
    // Suckers: pale inked rings down the belly.
    const step = hi ? 1 : 2;
    for (let s = 2; s < N - 1; s += step) {
      const u = s / N;
      if (u > 0.86) break;
      const w = hws[s]!;
      const sx = cx[s]! - nxs[s]! * w * 0.5;
      const sy = cy[s]! - nys[s]! * w * 0.5;
      const sr = Math.max(1.8, w * 0.27);
      ctx.fillStyle = SUCKER;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 1.1, 0.85);
      ctx.stroke();
      if (sr > 3) {
        ctx.fillStyle = BURGUNDY_DARK;
        ctx.beginPath();
        ctx.arc(sx, sy, sr * 0.34, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    path();
    inkStroke(ctx, P.ink, 2.3, 1);
    ctx.stroke();
  }
}

/** Which tentacle answers each live slam: the one whose root faces the ripple most directly. */
function slamAssignments(k: KrakenState): Map<number, KrakenSlam> {
  const out = new Map<number, KrakenSlam>();
  for (const sl of k.slams) {
    const want = Math.atan2(wrapDelta(sl.y - k.y, WORLD_SIZE), wrapDelta(sl.x - k.x, WORLD_SIZE));
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < TENTACLES; i++) {
      if (out.has(i)) continue;
      const d = Math.abs(Math.atan2(Math.sin(rootAngle(i) - want), Math.cos(rootAngle(i) - want)));
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) out.set(best, sl);
  }
  return out;
}

function rootAngle(i: number): number {
  return (i / TENTACLES) * Math.PI * 2 + 0.3;
}
