import { resolveCosmetics } from '../game/cosmetics';
import { drawEscort, drawFrozenRing, drawStormOverlay, drawTeleportRing, drawWhirlpool } from './commandFx';
import { WORLD_SIZE } from '../game/constants';
import { GOD_AURA_RADIUS } from '../game/sim';

/** View margin for a god-mode aura ring (50m plus its ink wobble). */
const GOD_AURA_RING_REACH = GOD_AURA_RADIUS + 40;
import { wrapDelta } from '../game/math';
import type { Particle, ShipState, WorldState } from '../game/types';
import { bumpShake, createCamera, updateCamera, type Camera } from './camera';
import { inkStroke } from './handdrawn';
import { P } from './palette';
import { QualityController } from './quality';
import {
  drawCloudShadows,
  drawEventEdgeIndicator,
  drawHumanEdgeArrow,
  drawGulls,
  drawMapEventUnder,
  drawInkSmokePuff,
  drawObscuringClouds,
  drawPaperGrainOverlay,
  drawRiptideCurrents,
  drawSeaBackground,
  drawWake,
  drawWindCompassRose,
} from './seaArt';
import { NukeFx } from './nukeFx';
import { MineBursts, drawMine } from './mineFx';
import { drawGodAuraRing, drawGodAuraScorch } from './godAuraFx';
import { KrakenFx } from './krakenArt';
import { areTeammates } from '../game/teams';
import { drawIcbmLock, drawIsland, drawLoot, drawShip } from './shipArt';
import { clearIslandSprites, warmStartupSprites } from './sprites';

interface WakeTrail {
  shipId: number;
  points: Array<{ x: number; y: number; age: number; width: number; angle: number; isPlayer: boolean; tint?: string | null }>;
}

interface FloatingPop {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cam: Camera = createCamera();
  quality: QualityController = new QualityController();
  wakes: WakeTrail[] = [];
  pops: FloatingPop[] = [];
  /** /tp foam rings: world position, age 0..1, arrival or departure. */
  private tpRings: Array<{ x: number; y: number; t: number; arrive: boolean }> = [];
  private nukeFx = new NukeFx();
  private mineBursts = new MineBursts();
  private krakenFx = new KrakenFx();
  reducedMotion = false;
  dpr = 1;
  w = 1;
  h = 1;
  fps = 60;
  private fpsFrames = 0;
  private lastFpsT = performance.now();
  private lastWorldSeed = -1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
      this.reducedMotion = e.matches;
    });
    this.quality.onChange = () => this.resize();
    warmStartupSprites();
  }

  resize(): void {
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    // Cap total backing pixels (Retina/4K), then apply dynamic resolution scale.
    const budgetDpr = Math.sqrt(this.quality.pixelBudget / Math.max(1, this.w * this.h));
    const dpr = Math.min(window.devicePixelRatio || 1, this.quality.maxDpr, budgetDpr) * this.quality.resScale;
    this.dpr = Math.max(0.6, dpr);
    const cw = Math.floor(this.w * this.dpr);
    const ch = Math.floor(this.h * this.dpr);
    if (this.canvas.width !== cw) this.canvas.width = cw;
    if (this.canvas.height !== ch) this.canvas.height = ch;
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.imageSmoothingQuality = 'low';
  }

  worldFromScreen(sx: number, sy: number): { x: number; y: number } {
    const cx = this.w / 2;
    const cy = this.h / 2;
    return {
      x: this.cam.x + (sx - cx) / this.cam.zoom,
      y: this.cam.y + (sy - cy) / this.cam.zoom,
    };
  }

  private updateWakes(world: WorldState, dt: number): void {
    const maxPts = this.quality.isHigh ? 34 : 20;
    for (const ship of world.ships) {
      if (!ship.alive || ship.sinking > 0) continue;
      const spd = Math.hypot(ship.vx, ship.vy);
      if (spd < 24) continue;
      let trail: WakeTrail | undefined;
      for (const w of this.wakes) {
        if (w.shipId === ship.id) {
          trail = w;
          break;
        }
      }
      if (!trail) {
        trail = { shipId: ship.id, points: [] };
        this.wakes.push(trail);
      }
      const aft = ship.radius * 1.05;
      const wx = ship.x - Math.cos(ship.angle) * aft;
      const wy = ship.y - Math.sin(ship.angle) * aft;
      const prev = trail.points[trail.points.length - 1];
      if (prev && Math.hypot(wrapDelta(wx - prev.x, WORLD_SIZE), wrapDelta(wy - prev.y, WORLD_SIZE)) > 260) {
        trail.points = [];
      }
      if (!prev || Math.hypot(wx - prev.x, wy - prev.y) > 9) {
        const trailTint = ship.cosmetics.trail ? resolveCosmetics(ship.cosmetics).trailTint : null;
        trail.points.push({
          x: wx,
          y: wy,
          age: 0,
          width: ship.radius * 0.44 + spd * 0.025,
          angle: ship.angle,
          isPlayer: ship.id === world.playerId,
          tint: trailTint,
        });
        if (trail.points.length > maxPts) trail.points.shift();
      }
    }
    let liveTrails = 0;
    for (const trail of this.wakes) {
      const pts = trail.points;
      let n = 0;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i]!;
        p.age += dt;
        if (p.age < 1.55) pts[n++] = p;
      }
      pts.length = n;
      if (n > 0) this.wakes[liveTrails++] = trail;
    }
    this.wakes.length = liveTrails;
  }

  ingestStepEvents(world: WorldState): void {
    const player = world.ships.find((s) => s.id === world.playerId);
    for (const ev of world.events) {
      if (ev.type === 'cannon_fire' && ev.shipId === world.playerId) {
        const kickDir = player ? player.angle + (ev.side === 'port' ? Math.PI / 2 : -Math.PI / 2) : undefined;
        bumpShake(this.cam, ev.heavy ? 4.4 : 2.8, this.reducedMotion, kickDir);
      } else if (ev.type === 'torpedo_fire' && ev.shipId === world.playerId) {
        const kickDir = player ? player.angle + Math.PI : undefined;
        bumpShake(this.cam, 2.6, this.reducedMotion, kickDir);
      } else if (ev.type === 'hit' || ev.type === 'ram') {
        const involvesPlayer = ev.shipId === world.playerId || ev.attackerId === world.playerId;
        if (involvesPlayer) {
          const ang = player ? Math.atan2(player.y - ev.y, player.x - ev.x) : undefined;
          bumpShake(this.cam, ev.heavy ? 7.8 : 4.2, this.reducedMotion, ang);
        }
        if (this.inView(ev.x, ev.y, 90) && ev.value) {
          const txt = ev.label ? `${ev.label} -${ev.value}` : `-${ev.value}`;
          this.pops.push({
            x: ev.x,
            y: ev.y - 12,
            vy: -36,
            text: txt,
            color: ev.heavy ? P.mustardLight : P.rust,
            life: ev.heavy ? 1.05 : 0.72,
            maxLife: ev.heavy ? 1.05 : 0.72,
            scale: ev.heavy ? 1.28 : 1.0,
          });
        }
      } else if (ev.type === 'sink') {
        if (ev.shipId === world.playerId || ev.attackerId === world.playerId || this.inView(ev.x, ev.y, 130)) {
          bumpShake(this.cam, ev.heavy ? 8.2 : 6.2, this.reducedMotion);
          this.pops.push({
            x: ev.x,
            y: ev.y - 18,
            vy: -26,
            text: 'SUNK!',
            color: P.mustardLight,
            life: 1.2,
            maxLife: 1.2,
            scale: 1.35,
          });
        }
      } else if (ev.type === 'kraken_hit') {
        if (this.inView(ev.x, ev.y, 90) && ev.value) {
          this.pops.push({
            x: ev.x + (Math.random() - 0.5) * 20,
            y: ev.y - 16,
            vy: -40,
            text: `-${ev.value}`,
            color: ev.heavy ? P.mustardLight : P.paper,
            life: ev.heavy ? 1.1 : 0.8,
            maxLife: ev.heavy ? 1.1 : 0.8,
            scale: ev.heavy ? 1.3 : 1.0,
          });
        }
      } else if (ev.type === 'teleport') {
      this.tpRings.push({ x: ev.x, y: ev.y, t: 0, arrive: !!ev.heavy || ev.value === 1 });
      if (this.tpRings.length > 36) this.tpRings.shift();
    } else if (ev.type === 'nuke_launch') {
        if (ev.shipId != null) this.nukeFx.launch(ev.x, ev.y, ev.shipId, ev.attackerId ?? -1, ev.value === 1);
      } else if (ev.type === 'mine_blast') {
        this.mineBursts.burst(ev.x, ev.y);
        if (ev.attackerId === world.playerId || this.inView(ev.x, ev.y, 260)) bumpShake(this.cam, 6.5, this.reducedMotion, undefined, 9);
      } else if (ev.type === 'nuke_blast') {
        this.nukeFx.blast(ev.x, ev.y, ev.value === 1, ev.shipId, ev.attackerId ?? -1);
        const mine = ev.shipId === world.playerId || ev.attackerId === world.playerId;
        // A /nuke volley sends many blasts in a ripple: each one nudges the camera a little instead of slamming it.
        if (ev.value === 1) {
          if (this.inView(ev.x, ev.y, 480)) bumpShake(this.cam, 3.4, this.reducedMotion, undefined, 12);
        } else if (mine) bumpShake(this.cam, 16, this.reducedMotion, undefined, 16);
        else if (this.inView(ev.x, ev.y, 480)) bumpShake(this.cam, 11, this.reducedMotion, undefined, 13);
      } else if (ev.type === 'loot' && (ev.shipId === world.playerId || this.inView(ev.x, ev.y, 65))) {
        this.pops.push({
          x: ev.x,
          y: ev.y - 8,
          vy: -38,
          text: ev.label ?? `+${ev.value ?? 10}`,
          color: P.mustardLight,
          life: 0.9,
          maxLife: 0.9,
          scale: ev.shipId === world.playerId ? 1.08 : 0.82,
        });
      }
    }
    if (this.pops.length > 30) this.pops.splice(0, this.pops.length - 30);
    this.krakenFx.ingest(world.events, this.cam, this.reducedMotion, (x, y, m) => this.inView(x, y, m), world.playerId);
  }

  private inView(x: number, y: number, margin: number): boolean {
    const hw = this.w / this.cam.zoom / 2 + margin;
    const hh = this.h / this.cam.zoom / 2 + margin;
    const dx = Math.abs(wrapDelta(x - this.cam.x, WORLD_SIZE));
    const dy = Math.abs(wrapDelta(y - this.cam.y, WORLD_SIZE));
    return dx < hw && dy < hh;
  }

  /** Entities copied with positions unwrapped next to the camera so seam-crossing objects draw on screen. */
  private viewOf(simWorld: WorldState): WorldState {
    // Cull first, then copy only what can reach the screen (was: every entity, every frame).
    const near = <T extends { x: number; y: number }>(list: T[], margin: (o: T) => number): T[] => {
      const out: T[] = [];
      for (const o of list) {
        if (!this.inView(o.x, o.y, margin(o))) continue;
        const ux = this.unwrapX(o.x);
        const uy = this.unwrapY(o.y);
        out.push(ux === o.x && uy === o.y ? o : { ...o, x: ux, y: uy });
      }
      return out;
    };
    return {
      ...simWorld,
      ships: near(simWorld.ships, (s) => s.radius * 2 + 100),
      islands: near(simWorld.islands, (i) => i.radius + 85),
      loot: near(simWorld.loot, () => 44),
      torpedoes: near(simWorld.torpedoes, () => 55),
      cannonballs: near(simWorld.cannonballs, () => 44),
      particles: near(simWorld.particles, () => 48),
      smokeClouds: near(simWorld.smokeClouds, (c) => c.radius * 1.6 + 40),
      activeEvent: simWorld.activeEvent
        ? {
            ...simWorld.activeEvent,
            x: this.unwrapX(simWorld.activeEvent.x),
            y: this.unwrapY(simWorld.activeEvent.y),
          }
        : null,
    };
  }

  private unwrapX(x: number): number {
    return this.cam.x + wrapDelta(x - this.cam.x, WORLD_SIZE);
  }

  private unwrapY(y: number): number {
    return this.cam.y + wrapDelta(y - this.cam.y, WORLD_SIZE);
  }

  render(simWorld: WorldState, dt: number, activeGameplay = true): void {
    if (simWorld.seed !== this.lastWorldSeed) {
      this.lastWorldSeed = simWorld.seed;
      clearIslandSprites();
      this.wakes = [];
      this.pops = [];
      this.nukeFx.clear();
      this.mineBursts.clear();
      this.krakenFx.clear();
      const player = simWorld.ships.find((s) => s.id === simWorld.playerId);
      if (player) {
        this.cam.x = player.x;
        this.cam.y = player.y;
      }
    }

    const now = performance.now();
    this.fpsFrames++;
    if (now - this.lastFpsT > 500) {
      this.fps = Math.round(this.fpsFrames / ((now - this.lastFpsT) / 1000));
      this.fpsFrames = 0;
      this.lastFpsT = now;
    }
    this.quality.sampleFrame(this.fps, dt, activeGameplay);

    const isHigh = this.quality.isHigh;
    const player = simWorld.ships.find((s) => s.id === simWorld.playerId);
    updateCamera(this.cam, player, dt, this.reducedMotion, this.w);
    this.updateWakes(simWorld, dt);
    this.krakenFx.update(dt, simWorld.kraken);
    const world = this.viewOf(simWorld);

    for (const pop of this.pops) {
      pop.life -= dt;
      pop.y += pop.vy * dt;
      pop.vy *= 0.94;
    }
    this.pops = this.pops.filter((p) => p.life > 0);
    if (this.mineBursts.active) this.mineBursts.update(dt);
    if (this.nukeFx.active) {
      for (const sh of this.nukeFx.update(dt, simWorld.ships)) {
        if (this.inView(sh.x, sh.y, 480)) bumpShake(this.cam, sh.amount, this.reducedMotion, undefined, 14);
      }
    }
    // Keep floating hit/loot labels from stacking on top of each other
    for (let i = 0; i < this.pops.length; i++) {
      const a = this.pops[i]!;
      for (let j = 0; j < i; j++) {
        const b = this.pops[j]!;
        if (Math.abs(a.x - b.x) < 54 && Math.abs(a.y - b.y) < 16) {
          a.y -= 15;
          break;
        }
      }
    }

    const ctx = this.ctx;
    const shx = this.reducedMotion ? 0 : (Math.random() - 0.5) * this.cam.shake + this.cam.kickX;
    const shy = this.reducedMotion ? 0 : (Math.random() - 0.5) * this.cam.shake + this.cam.kickY;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // No clear pass: drawSeaBackground paints the whole view (+160 margin) opaquely.

    ctx.save();
    ctx.translate(this.w / 2 + shx, this.h / 2 + shy);
    ctx.scale(this.cam.zoom, this.cam.zoom);
    ctx.translate(-this.cam.x, -this.cam.y);

    // 1. Watercolor sea wash + grid + kelp/driftwood + rolling waves
    drawSeaBackground(
      ctx,
      this.cam.x,
      this.cam.y,
      this.w,
      this.h,
      this.cam.zoom,
      world.time,
      this.reducedMotion,
      isHigh,
      world.wind.angle,
    );

    // 2. Signature Riptide Current channels!
    drawRiptideCurrents(
      ctx,
      world.currents,
      this.cam.x,
      this.cam.y,
      this.w,
      this.h,
      this.cam.zoom,
      world.time,
      this.reducedMotion,
      isHigh,
    );

    // 3. Whirlpool map event under ships
    drawMapEventUnder(ctx, world.activeEvent, world.time, this.reducedMotion);
    for (const wp of simWorld.whirlpools ?? []) {
      if (!this.inView(wp.x, wp.y, wp.radius + 20)) continue;
      drawWhirlpool(ctx, { ...wp, x: this.unwrapX(wp.x), y: this.unwrapY(wp.y) }, world.time, this.reducedMotion);
    }

    // 3b. Kraken: foam rings, tentacle-fall ripples and the monster itself (under ships)
    const kraken = simWorld.kraken ?? null;
    const krUx = (x: number): number => this.unwrapX(x);
    const krUy = (y: number): number => this.unwrapY(y);
    const krakenSeen = !!kraken && this.inView(kraken.x, kraken.y, kraken.radius * 4.2);
    this.krakenFx.drawRings(ctx, krUx, krUy);
    if (kraken && krakenSeen) {
      this.krakenFx.drawTelegraphs(ctx, kraken, krUx, krUy, world.time, this.reducedMotion);
      this.krakenFx.drawBody(ctx, kraken, krUx(kraken.x), krUy(kraken.y), world.time, this.reducedMotion, isHigh);
    }

    // 4. Hand-illustrated Islands + animated surf rings
    for (const isl of world.islands) {
      if (!this.inView(isl.x, isl.y, isl.radius + 85)) continue;
      drawIsland(ctx, isl, world.time, this.reducedMotion, isHigh);
    }

    // 5. Spreading foam-ribbon wakes
    for (const trail of this.wakes) {
      const p0 = trail.points[trail.points.length - 1];
      if (!p0 || !this.inView(p0.x, p0.y, 260)) continue;
      const ox = this.unwrapX(p0.x) - p0.x;
      const oy = this.unwrapY(p0.y) - p0.y;
      if (ox !== 0 || oy !== 0) {
        ctx.save();
        ctx.translate(ox, oy);
        drawWake(ctx, trail.points, isHigh);
        ctx.restore();
      } else {
        drawWake(ctx, trail.points, isHigh);
      }
    }

    // 6. Illustrated Loot pickups
    for (const loot of world.loot) {
      if (!loot.alive || !this.inView(loot.x, loot.y, 44)) continue;
      drawLoot(ctx, loot.x, loot.y, loot.kind, loot.bob, world.time, this.reducedMotion);
    }

    // 6b. /mines keg-mines afloat
    if (simWorld.mines && simWorld.mines.length) {
      const me = simWorld.ships.find((s) => s.id === world.playerId);
      for (const mine of simWorld.mines) {
        if (!this.inView(mine.x, mine.y, 60)) continue;
        const owner = simWorld.ships.find((s) => s.id === mine.ownerId);
        const ours = mine.ownerId === world.playerId || areTeammates(me, owner);
        drawMine(ctx, { ...mine, x: this.unwrapX(mine.x), y: this.unwrapY(mine.y) }, world.time, this.reducedMotion, ours, isHigh);
      }
    }

    // 7. Torpedoes with faint crisp wake line + copper warhead
    for (const tor of world.torpedoes) {
      if (!this.inView(tor.x, tor.y, 55)) continue;
      ctx.save();
      ctx.translate(tor.x, tor.y);
      ctx.rotate(tor.angle);
      const homing = !!tor.homing;
      // Faint crisp wake line trailing behind (homing: warm brass wake)
      inkStroke(ctx, homing ? P.mustardLight : P.foam, 2.0, homing ? 0.78 : 0.56);
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(-34 - Math.sin(tor.wakePhase) * 5, 0);
      ctx.stroke();
      inkStroke(ctx, homing ? P.mustardLight : P.foam, 1.0, homing ? 0.5 : 0.34);
      ctx.beginPath();
      ctx.moveTo(-12, -2);
      ctx.lineTo(-26, -5.5);
      ctx.moveTo(-12, 2);
      ctx.lineTo(-26, 5.5);
      ctx.stroke();
      if (homing) {
        // Inked brass tail fins
        ctx.fillStyle = P.mustard;
        ctx.beginPath();
        ctx.moveTo(-6, 3.4);
        ctx.lineTo(-13, 8.6);
        ctx.lineTo(-11, 3.2);
        ctx.moveTo(-6, -3.4);
        ctx.lineTo(-13, -8.6);
        ctx.lineTo(-11, -3.2);
        ctx.fill();
        inkStroke(ctx, P.ink, 1.1, 0.9);
        ctx.stroke();
      }

      // Torpedo hull
      ctx.fillStyle = P.ironDark;
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.quadraticCurveTo(6, 4.6, -10, 3.6);
      ctx.lineTo(-12, 0);
      ctx.lineTo(-10, -3.6);
      ctx.quadraticCurveTo(6, -4.6, 14, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = P.rust;
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.quadraticCurveTo(8, 3.3, 4, 3.5);
      ctx.lineTo(4, -3.5);
      ctx.quadraticCurveTo(8, -3.3, 14, 0);
      ctx.closePath();
      ctx.fill();
      inkStroke(ctx, P.ink, 1.5, 0.96);
      ctx.stroke();
      ctx.restore();

      // Hand-inked lock ring on the ship a heat seeker is chasing
      if (homing && tor.targetId != null) {
        const tgt = world.ships.find((s) => s.id === tor.targetId);
        if (tgt && tgt.alive) {
          const R = tgt.radius * 1.5;
          const spin = this.reducedMotion ? 0 : world.time * 1.8;
          ctx.save();
          ctx.translate(tgt.x, tgt.y);
          ctx.rotate(spin);
          ctx.setLineDash([9, 7]);
          inkStroke(ctx, P.ink, 3.4, 0.5);
          ctx.beginPath();
          ctx.arc(0, 0, R, 0, Math.PI * 2);
          ctx.stroke();
          inkStroke(ctx, P.mustardLight, 1.7, 0.9);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }
      }
    }

    // 8. Cannonballs (including spinning Chain Shot twin-balls!)
    for (const ball of world.cannonballs) {
      if (!this.inView(ball.x, ball.y, 44)) continue;
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = P.ink;
      ctx.beginPath();
      ctx.ellipse(ball.x, ball.y + 2, 4.8 + ball.z * 0.04, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      const by = ball.y - ball.z * 0.4;

      if (ball.chainShot) {
        // Twin iron shot linked by spinning chain!
        ctx.save();
        ctx.translate(ball.x, by);
        ctx.rotate(world.time * 18 + ball.id);
        inkStroke(ctx, P.mustardLight, 1.8, 0.92);
        ctx.beginPath();
        ctx.moveTo(-5.5, 0);
        ctx.lineTo(5.5, 0);
        ctx.stroke();
        ctx.fillStyle = P.ink;
        ctx.beginPath();
        ctx.arc(-5.5, 0, 3.3, 0, Math.PI * 2);
        ctx.arc(5.5, 0, 3.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = P.ink;
        ctx.beginPath();
        ctx.arc(ball.x, by, ball.charged ? 5.2 : 4.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ball.charged ? P.mustardLight : '#50646e';
        ctx.beginPath();
        ctx.arc(ball.x - 1.3, by - 1.3, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 8c. /god-mode 50m damage aura rings, inked on the water under the ships
    for (const god of simWorld.ships) {
      if (!god.godMode || !god.alive || god.sinking > 0) continue;
      if (!this.inView(god.x, god.y, GOD_AURA_RING_REACH)) continue;
      drawGodAuraRing(ctx, god, this.unwrapX(god.x), this.unwrapY(god.y), world.time, this.reducedMotion);
    }

    // 9. Ships sorted by y (labels deconflicted so they never stack near smoke/events)
    const ships = world.ships.filter((s) => s.alive || s.sinking > 0).sort((a, b) => a.y - b.y);
    const labelLift = resolveShipLabelLifts(ships);
    const localShip = world.online ? world.ships.find((s) => s.id === world.playerId) : undefined;
    const escorts = simWorld.escorts ?? [];
    for (const e of escorts) {
      if (!this.inView(e.x, e.y, 80)) continue;
      const owner = simWorld.ships.find((s) => s.id === e.ownerId);
      if (!owner) continue;
      drawEscort(ctx, { ...e, x: this.unwrapX(e.x), y: this.unwrapY(e.y) }, owner, world.time, world.wind.angle, this.reducedMotion, isHigh);
    }
    for (const ship of ships) {
      if ((ship.freezeTimer ?? 0) > 0 && ship.sinking === 0) drawFrozenRing(ctx, ship, world.time, this.reducedMotion);
      drawShip(
        ctx,
        ship,
        world.time,
        world.wind.angle,
        this.reducedMotion,
        isHigh,
        ship.id === world.playerId,
        labelLift.get(ship.id) ?? 0,
        areTeammates(localShip, ship) ? (ship.team ?? 0) : 0,
      );
    }

    // 9-aura. Ink-scorch and ember flecks on ships burning in a /god-mode aura
    drawGodAuraScorch(ctx, simWorld, ships, world.time, this.reducedMotion);

    // 9a. Kraken tentacles mid-slam and its hull bar, over the ships
    if (kraken && krakenSeen) {
      this.krakenFx.drawSlammers(ctx, kraken, krUx(kraken.x), krUy(kraken.y), world.time, this.reducedMotion, isHigh, krUx, krUy);
      this.krakenFx.drawBar(ctx, kraken, krUx(kraken.x), krUy(kraken.y));
    }

    // 9b. ICBM lock reticles: on whichever ship has a lock on it (the locker's target, or you when you are the target)
    for (const ship of ships) {
      if (!ship.icbmLocked || !ship.alive || ship.sinking > 0) continue;
      if (!this.inView(ship.x, ship.y, ship.radius * 2 + 90)) continue;
      drawIcbmLock(ctx, ship, world.time, this.reducedMotion, !this.nukeFx.hasIncoming(ship.id));
    }

    // 10. Particles (budgeted; Low thins secondary kinds harder)
    const particleBudget = isHigh ? 120 : 64;
    let drawnParticles = 0;
    for (let i = world.particles.length - 1; i >= 0; i--) {
      if (drawnParticles >= particleBudget) break;
      const p = world.particles[i]!;
      if (!isHigh && (i & 1) === 1 && (p.kind === 'bubble' || p.kind === 'ember' || p.kind === 'droplet' || p.kind === 'foam')) {
        continue;
      }
      if (!this.inView(p.x, p.y, 48)) continue;
      drawParticle(ctx, p, isHigh, this.reducedMotion);
      drawnParticles++;
    }

    // 10a. /tp foam rings
    for (const ring of this.tpRings) {
      ring.t = Math.min(1, ring.t + dt / 0.75);
      if (this.inView(ring.x, ring.y, 120)) drawTeleportRing(ctx, this.unwrapX(ring.x), this.unwrapY(ring.y), ring.t, ring.arrive);
    }
    this.tpRings = this.tpRings.filter((r) => r.t < 1);

    // 10a2. /mines blasts
    if (this.mineBursts.active) {
      this.mineBursts.draw(ctx, (x, y) => ({ x: this.unwrapX(x), y: this.unwrapY(y) }), (x, y, m) => this.inView(x, y, m), isHigh, this.reducedMotion, world.time);
    }

    // 10b. ICBM reticles, warheads and blasts
    if (this.nukeFx.active) {
      this.nukeFx.draw(
        ctx,
        (x, y) => ({ x: this.unwrapX(x), y: this.unwrapY(y) }),
        (x, y, m) => this.inView(x, y, m),
        isHigh,
        this.reducedMotion,
        world.time,
      );
    }

    // 11. Obscuring Clouds (Sea Fog Bank & Runner Smoke Screen) above ships
    drawObscuringClouds(ctx, world.activeEvent, world.smokeClouds, world.time, this.reducedMotion, isHigh, world.playerId, simWorld.ships);

    // 12. Floating hand-lettered popups
    for (const pop of this.pops) {
      const a = Math.min(1, (pop.life / pop.maxLife) * 1.45);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = `700 ${Math.round(13.5 * pop.scale)}px Fondamento, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3.8;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = P.ink;
      ctx.strokeText(pop.text, pop.x, pop.y);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
      ctx.restore();
    }

    // 13. High-quality drifting cloud shadows & gulls flock
    // Drawn every frame: skipping alternate ticks made them flicker at 30 Hz.
    if (isHigh) {
      drawCloudShadows(ctx, this.cam.x, this.cam.y, this.w, this.h, this.cam.zoom, world.time, world.wind.angle, this.reducedMotion);
    }
    drawGulls(ctx, world.time, this.cam.x, this.cam.y, this.reducedMotion, isHigh);

    ctx.restore();

    // 13b. /weather storm: rain and the odd lightning wash
    if (simWorld.weather === 'storm') {
      drawStormOverlay(ctx, this.w, this.h, world.time, world.wind.angle, this.reducedMotion, isHigh);
    }

    // 14. Screen-space aged paper grain & chart vignette
    drawPaperGrainOverlay(ctx, this.w, this.h, isHigh);

    // 15. Off-screen edge indicators for Map Event & #1 Bounty Leader
    if (activeGameplay) {
      if (world.activeEvent) {
        const ev = world.activeEvent;
        const lbl = ev.kind === 'galleon' ? 'GALLEON' : ev.kind === 'whirlpool' ? 'WHIRLPOOL' : 'FOG BANK';
        const col = ev.kind === 'galleon' ? P.mustardLight : ev.kind === 'whirlpool' ? P.rust : P.paper;
        drawEventEdgeIndicator(ctx, this.cam.x, this.cam.y, this.w, this.h, this.cam.zoom, ev.x, ev.y, lbl, col);
      }
      if (kraken && kraken.state !== 2) {
        const pct = Math.max(1, Math.round((kraken.hp / kraken.maxHp) * 100));
        drawEventEdgeIndicator(ctx, this.cam.x, this.cam.y, this.w, this.h, this.cam.zoom, kraken.x, kraken.y, `KRAKEN ${pct}%`, P.rust);
      }
      if (world.bountyShipId !== null && world.bountyShipId !== world.playerId) {
        const bShip = simWorld.ships.find((s) => s.id === world.bountyShipId && s.alive);
        if (bShip) {
          drawEventEdgeIndicator(ctx, this.cam.x, this.cam.y, this.w, this.h, this.cam.zoom, bShip.x, bShip.y, '★ BOUNTY', P.mustardLight);
        }
      }
      // Online: teal pointers to off-screen humans only (never bots); they fade as the ship enters view.
      if (world.online) {
        const me = simWorld.ships.find((s) => s.id === world.playerId);
        for (const ship of simWorld.ships) {
          if (ship.isBot || !ship.alive || ship.id === world.playerId) continue;
          const ally = areTeammates(me, ship);
          drawHumanEdgeArrow(
            ctx,
            this.cam.x,
            this.cam.y,
            this.w,
            this.h,
            this.cam.zoom,
            ship.x,
            ship.y,
            ship.name.slice(0, 14),
            ship.id,
            ally ? ship.team : 0,
          );
        }
      }
    }

    // 16. Live Wind Compass Rose (bottom-right on desktop; top-center-left on mobile)
    if (activeGameplay) {
      if (this.w >= 760) {
        drawWindCompassRose(ctx, this.w - 48, this.h - 56, 26, world.wind);
      } else {
        drawWindCompassRose(ctx, this.w / 2, 34, 18, world.wind);
      }
    }
  }
}

function drawParticle(ctx: CanvasRenderingContext2D, p: Particle, isHigh: boolean, reducedMotion: boolean): void {
  const t = Math.max(0, p.life / p.maxLife);
  ctx.globalAlpha = t;

  if (p.kind === 'plume') {
    // Tall dramatic torpedo hit splash plume!
    const h = p.size * (1.85 - t * 0.75);
    const w = p.size * (0.65 + (1 - t) * 0.55);
    ctx.fillStyle = P.foam;
    ctx.globalAlpha = t * 0.85;
    ctx.beginPath();
    ctx.moveTo(p.x - w * 0.65, p.y + 4);
    ctx.quadraticCurveTo(p.x - w * 0.45, p.y - h * 0.7, p.x, p.y - h);
    ctx.quadraticCurveTo(p.x + w * 0.45, p.y - h * 0.7, p.x + w * 0.65, p.y + 4);
    ctx.closePath();
    ctx.fill();
    inkStroke(ctx, P.ink, 1.5, t * 0.72);
    ctx.stroke();
  } else if (p.kind === 'swirl') {
    const r = p.size * (0.6 + (1 - t) * 0.9);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate((1 - t) * 4.5);
    inkStroke(ctx, P.foam, 2.2 * t + 0.6, t * 0.75);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 1.45);
    ctx.stroke();
    ctx.restore();
  } else if (p.kind === 'debris') {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle + (1 - t) * 1.4);
    ctx.fillStyle = P.deckPlank;
    ctx.fillRect(-p.size * 0.6, -2.2, p.size * 1.2, 4.4);
    inkStroke(ctx, P.ink, 1.2, t * 0.85);
    ctx.strokeRect(-p.size * 0.6, -2.2, p.size * 1.2, 4.4);
    ctx.restore();
  } else if (p.kind === 'droplet') {
    ctx.fillStyle = P.foam;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.4, p.size * t), 0, Math.PI * 2);
    ctx.fill();
    inkStroke(ctx, P.ink, 1.0, t * 0.8);
    ctx.stroke();
  } else if (p.kind === 'ember') {
    ctx.fillStyle = t > 0.5 ? P.mustardLight : P.rust;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.3, p.size * t), 0, Math.PI * 2);
    ctx.fill();
  } else if (p.kind === 'ring') {
    const rad = p.size * (1.5 - t * 0.9);
    inkStroke(ctx, P.foam, 2 * t + 0.6, t * 0.78);
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
    ctx.stroke();
  } else if (p.kind === 'spark') {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    inkStroke(ctx, P.ink, 3, t * 0.7);
    ctx.beginPath();
    ctx.moveTo(-p.size, 0);
    ctx.lineTo(p.size, 0);
    ctx.stroke();
    inkStroke(ctx, P.mustardLight, 1.8, t);
    ctx.beginPath();
    ctx.moveTo(-p.size, 0);
    ctx.lineTo(p.size, 0);
    ctx.stroke();
    ctx.restore();
  } else if (p.kind === 'splash' || p.kind === 'foam') {
    inkStroke(ctx, P.foam, 1.5, t);
    ctx.beginPath();
    const rx = p.size * (1.3 - t * 0.25);
    const ry = p.size * 0.45;
    ctx.moveTo(p.x - rx, p.y);
    ctx.quadraticCurveTo(p.x - rx * 0.3, p.y - ry - 2, p.x, p.y - ry * 0.2);
    ctx.quadraticCurveTo(p.x + rx * 0.3, p.y - ry - 1, p.x + rx, p.y);
    ctx.stroke();
  } else if (p.kind === 'muzzle') {
    const s = p.size * (1.6 - t * 0.85);
    ctx.fillStyle = P.mustardLight;
    ctx.globalAlpha = t * 0.92;
    ctx.beginPath();
    ctx.moveTo(p.x + s * 0.65, p.y);
    ctx.quadraticCurveTo(p.x + s * 0.25, p.y - s * 0.75, p.x - s * 0.3, p.y - s * 0.25);
    ctx.quadraticCurveTo(p.x - s * 0.85, p.y + s * 0.3, p.x - s * 0.1, p.y + s * 0.6);
    ctx.quadraticCurveTo(p.x + s * 0.55, p.y + s * 0.48, p.x + s * 0.65, p.y);
    ctx.fill();
  } else if (p.kind === 'smoke') {
    const grow = 1.15 + (1 - t) * 0.85;
    drawInkSmokePuff(
      ctx,
      p.x,
      p.y - (1 - t) * 10,
      Math.max(4, p.size * grow * 0.55),
      Math.floor(p.x * 3 + p.y * 5),
      p.maxLife - p.life,
      t * (isHigh ? 0.55 : 0.42),
      isHigh,
      reducedMotion,
    );
  } else if (p.kind === 'bubble') {
    inkStroke(ctx, P.foam, 1.2, t * 0.85);
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.5, p.size * t), 0.15, Math.PI * 2 - 0.4);
    ctx.stroke();
  } else if (p.kind === 'splinter') {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle + (1 - t) * 4);
    inkStroke(ctx, P.ink, 3, t * 0.75);
    ctx.beginPath();
    ctx.moveTo(-p.size, 0);
    ctx.lineTo(p.size, p.size * 0.18);
    ctx.stroke();
    inkStroke(ctx, P.deck, 1.8, t);
    ctx.beginPath();
    ctx.moveTo(-p.size, 0);
    ctx.lineTo(p.size, p.size * 0.18);
    ctx.stroke();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}


function resolveShipLabelLifts(ships: ShipState[]): Map<number, number> {
  const lifts = new Map<number, number>();
  const slots: Array<{ id: number; x: number; y: number; w: number }> = [];
  for (const ship of ships) {
    const L = ship.radius * 1.44;
    const y = ship.y - L * 0.88 - 18;
    const w = Math.max(70, ship.radius * 3.2 + (ship.isBounty ? 18 : 0));
    let lift = 0;
    for (let guard = 0; guard < 6; guard++) {
      const yy = y - lift;
      let hit = false;
      for (const s of slots) {
        if (Math.abs(s.x - ship.x) < (s.w + w) * 0.5 && Math.abs(s.y - yy) < 22) {
          hit = true;
          break;
        }
      }
      if (!hit) break;
      lift += 20;
    }
    lifts.set(ship.id, lift);
    slots.push({ id: ship.id, x: ship.x, y: y - lift, w });
  }
  return lifts;
}

export function leaderboardEntries(world: WorldState, limit = 8): ShipState[] {
  return [...world.ships]
    .filter((s) => (s.alive || s.sinking > 0) && !s.isEventGalleon)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
