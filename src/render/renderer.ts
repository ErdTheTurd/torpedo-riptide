import { WORLD_SIZE } from '../game/constants';
import { wrapDelta } from '../game/math';
import type { Particle, ShipState, WorldState } from '../game/types';
import { bumpShake, createCamera, updateCamera, type Camera } from './camera';
import { P } from './palette';
import { drawIsland, drawLoot, drawShip } from './shipArt';
import { drawCompassRose, drawGulls, drawSeaBackground, drawWake } from './seaArt';
import { inkStroke } from './handdrawn';

interface WakeTrail {
  shipId: number;
  points: Array<{ x: number; y: number; age: number; width: number }>;
}

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cam: Camera = createCamera();
  wakes: WakeTrail[] = [];
  reducedMotion = false;
  dpr = 1;
  w = 1;
  h = 1;
  fps = 60;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private lastFpsT = performance.now();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
      this.reducedMotion = e.matches;
    });
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  worldFromScreen(sx: number, sy: number): { x: number; y: number } {
    const shx = this.reducedMotion ? 0 : (Math.random() - 0.5) * this.cam.shake;
    const shy = this.reducedMotion ? 0 : (Math.random() - 0.5) * this.cam.shake;
    const cx = this.w / 2 + shx;
    const cy = this.h / 2 + shy;
    return {
      x: this.cam.x + (sx - cx) / this.cam.zoom,
      y: this.cam.y + (sy - cy) / this.cam.zoom,
    };
  }

  private updateWakes(world: WorldState, dt: number): void {
    for (const ship of world.ships) {
      if (!ship.alive || ship.sinking > 0) continue;
      const spd = Math.hypot(ship.vx, ship.vy);
      if (spd < 25) continue;
      let trail = this.wakes.find((w) => w.shipId === ship.id);
      if (!trail) {
        trail = { shipId: ship.id, points: [] };
        this.wakes.push(trail);
      }
      const aft = ship.radius * 0.9;
      trail.points.push({
        x: ship.x - Math.cos(ship.angle) * aft,
        y: ship.y - Math.sin(ship.angle) * aft,
        age: 0,
        width: 6 + ship.radius * 0.15 + spd * 0.02,
      });
      if (trail.points.length > 36) trail.points.shift();
    }
    for (const trail of this.wakes) {
      for (const p of trail.points) p.age += dt;
      trail.points = trail.points.filter((p) => p.age < 1.4);
    }
    this.wakes = this.wakes.filter((t) => t.points.length > 0);
  }

  private inView(x: number, y: number, margin: number): boolean {
    const hw = this.w / this.cam.zoom / 2 + margin;
    const hh = this.h / this.cam.zoom / 2 + margin;
    const dx = Math.abs(wrapDelta(x - this.cam.x, WORLD_SIZE));
    const dy = Math.abs(wrapDelta(y - this.cam.y, WORLD_SIZE));
    // For wrapped worlds, draw near copies — simple cull on delta
    return dx < hw && dy < hh;
  }

  render(world: WorldState, dt: number): void {
    const now = performance.now();
    this.fpsFrames++;
    this.fpsAccum += dt;
    if (now - this.lastFpsT > 500) {
      this.fps = Math.round(this.fpsFrames / ((now - this.lastFpsT) / 1000));
      this.fpsFrames = 0;
      this.lastFpsT = now;
    }

    const player = world.ships.find((s) => s.id === world.playerId);
    updateCamera(this.cam, player, dt, this.reducedMotion);

    for (const ev of world.events) {
      if (ev.type === 'cannon_fire' || ev.type === 'hit') bumpShake(this.cam, 1.8, this.reducedMotion);
      if (ev.type === 'sink') bumpShake(this.cam, 3.2, this.reducedMotion);
    }

    this.updateWakes(world, dt);

    const ctx = this.ctx;
    const shx = this.reducedMotion ? 0 : (Math.random() - 0.5) * this.cam.shake;
    const shy = this.reducedMotion ? 0 : (Math.random() - 0.5) * this.cam.shake;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = P.seaDeep;
    ctx.fillRect(0, 0, this.w, this.h);

    ctx.save();
    ctx.translate(this.w / 2 + shx, this.h / 2 + shy);
    ctx.scale(this.cam.zoom, this.cam.zoom);
    ctx.translate(-this.cam.x, -this.cam.y);

    drawSeaBackground(ctx, this.cam.x, this.cam.y, this.w, this.h, this.cam.zoom, world.time, this.reducedMotion);

    // Islands
    for (const isl of world.islands) {
      if (!this.inView(isl.x, isl.y, isl.radius + 40)) continue;
      drawIsland(ctx, isl.x, isl.y, isl.radius, isl.seed, isl.variant, world.time, this.reducedMotion);
    }

    // Wakes under ships
    for (const trail of this.wakes) drawWake(ctx, trail.points);

    // Loot
    for (const loot of world.loot) {
      if (!loot.alive || !this.inView(loot.x, loot.y, 30)) continue;
      drawLoot(ctx, loot.x, loot.y, loot.kind, loot.bob, world.time);
    }

    // Torpedoes
    for (const tor of world.torpedoes) {
      if (!this.inView(tor.x, tor.y, 40)) continue;
      ctx.save();
      ctx.translate(tor.x, tor.y);
      ctx.rotate(tor.angle);
      inkStroke(ctx, P.ink, 1.4, 0.9);
      ctx.fillStyle = P.inkSoft;
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-8, 3.5);
      ctx.lineTo(-8, -3.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // bubble shimmer
      ctx.globalAlpha = 0.4;
      ctx.strokeStyle = P.foam;
      ctx.beginPath();
      ctx.arc(-12 - Math.sin(tor.wakePhase) * 2, 0, 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Cannonballs with arc shadow
    for (const ball of world.cannonballs) {
      if (!this.inView(ball.x, ball.y, 30)) continue;
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = P.ink;
      ctx.beginPath();
      ctx.ellipse(ball.x, ball.y, 4 + ball.z * 0.05, 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = P.ink;
      ctx.beginPath();
      ctx.arc(ball.x, ball.y - ball.z * 0.35, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Ships sorted by y for simple depth
    const ships = world.ships
      .filter((s) => s.alive || s.sinking > 0)
      .filter((s) => this.inView(s.x, s.y, s.radius + 60))
      .sort((a, b) => a.y - b.y);
    for (const ship of ships) {
      drawShip(ctx, ship, world.time, this.reducedMotion, ship.id === world.playerId);
    }

    // Particles
    for (const p of world.particles) {
      if (!this.inView(p.x, p.y, 20)) continue;
      drawParticle(ctx, p);
    }

    drawGulls(ctx, world.time, this.cam.x, this.cam.y, this.reducedMotion);

    ctx.restore();

    // Screen-space chart ornament (corner compass)
    drawCompassRose(ctx, 52, this.h - 52, 28, 0.28);
  }
}

function drawParticle(ctx: CanvasRenderingContext2D, p: Particle): void {
  const t = p.life / p.maxLife;
  ctx.globalAlpha = Math.max(0, t);
  if (p.kind === 'splash' || p.kind === 'foam') {
    inkStroke(ctx, P.foam, 1.2, t);
    ctx.beginPath();
    const rx = p.size * (1.3 - t * 0.25);
    const ry = p.size * 0.4;
    ctx.moveTo(p.x - rx, p.y);
    ctx.quadraticCurveTo(p.x - rx * 0.3, p.y - ry - 2, p.x, p.y - ry * 0.2);
    ctx.quadraticCurveTo(p.x + rx * 0.3, p.y - ry - 1, p.x + rx, p.y);
    ctx.stroke();
    // droplet ticks
    ctx.beginPath();
    ctx.moveTo(p.x - 3, p.y - ry);
    ctx.lineTo(p.x - 3, p.y - ry - 4 * t);
    ctx.moveTo(p.x + 4, p.y - ry * 0.7);
    ctx.lineTo(p.x + 4, p.y - ry * 0.7 - 3 * t);
    ctx.stroke();
  } else if (p.kind === 'smoke' || p.kind === 'muzzle') {
    const s = p.size * (1.5 - t);
    ctx.fillStyle = p.kind === 'muzzle' ? P.mustardLight : '#8f9c94';
    ctx.beginPath();
    ctx.moveTo(p.x + s * 0.6, p.y);
    ctx.quadraticCurveTo(p.x + s * 0.2, p.y - s * 0.7, p.x - s * 0.3, p.y - s * 0.2);
    ctx.quadraticCurveTo(p.x - s * 0.8, p.y + s * 0.3, p.x - s * 0.1, p.y + s * 0.55);
    ctx.quadraticCurveTo(p.x + s * 0.5, p.y + s * 0.45, p.x + s * 0.6, p.y);
    ctx.fill();
    inkStroke(ctx, P.ink, 1, t * 0.45);
    ctx.stroke();
  } else if (p.kind === 'bubble') {
    inkStroke(ctx, P.foam, 1, t);
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.2, p.size * t), 0.15, Math.PI * 2 - 0.4);
    ctx.stroke();
  } else if (p.kind === 'splinter') {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    inkStroke(ctx, P.wood, 1.4, t);
    ctx.beginPath();
    ctx.moveTo(-p.size, 0);
    ctx.lineTo(p.size, p.size * 0.15);
    ctx.lineTo(p.size * 0.7, -p.size * 0.2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

export function leaderboardEntries(world: WorldState, limit = 8): ShipState[] {
  return [...world.ships]
    .filter((s) => s.alive || s.sinking > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
