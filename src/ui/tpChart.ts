/**
 * /tp sea chart: the whole arena on parchment. Tap any water to teleport there. A live overlay like the
 * ICBM chart: it never pauses the match. Local UI only; nothing here is chat.
 */
import { WORLD_SIZE } from '../game/constants';
import type { WorldState } from '../game/types';
import { hash2, inkStroke } from '../render/handdrawn';
import { P } from '../render/palette';

const HALF = WORLD_SIZE / 2;

export class TpChart {
  readonly el: HTMLElement;
  private mapCanvas: HTMLCanvasElement;
  private openState = false;
  private getWorld: () => WorldState | null = () => null;
  private mapSize = 0;
  private hover: { x: number; y: number } | null = null;
  onTeleport: ((x: number, y: number) => void) | null = null;
  onBounty: (() => void) | null = null;
  onOpenChange: ((open: boolean) => void) | null = null;

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'icbm-overlay tp-overlay hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Teleport sea chart');
    this.el.innerHTML = [
      '<div class="icbm-sheet tp-sheet chart-panel" tabindex="-1">',
      '  <div class="icbm-head">',
      '    <div class="icbm-title">Teleport</div>',
      '    <div class="icbm-sub">Tap any water on the chart to sail there in a blink.</div>',
      '    <button type="button" class="icbm-close" aria-label="Close teleport chart">Close</button>',
      '  </div>',
      '  <div class="tp-map-wrap"><canvas class="icbm-map tp-map" aria-label="Sea chart: tap water to teleport"></canvas></div>',
      '  <div class="icbm-foot">',
      '    <div class="icbm-lock"><span class="icbm-lock-label">Tip</span><span class="icbm-lock-name">Land is nudged to the nearest shore</span></div>',
      '    <button type="button" class="icbm-launch tp-bounty">Near Bounty</button>',
      '  </div>',
      '</div>',
    ].join('\n');
    this.mapCanvas = this.el.querySelector('canvas') as HTMLCanvasElement;
    root.append(this.el);
    this.el.querySelector('.icbm-close')!.addEventListener('click', () => this.close());
    this.el.querySelector('.tp-bounty')!.addEventListener('click', () => {
      this.close();
      this.onBounty?.();
    });
    this.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.target === this.el) this.close();
    });
    this.mapCanvas.addEventListener('pointermove', (e) => {
      this.hover = this.toWorld(e);
    });
    this.mapCanvas.addEventListener('pointerleave', () => {
      this.hover = null;
    });
    this.mapCanvas.addEventListener('click', (e) => {
      const p = this.toWorld(e);
      this.close();
      this.onTeleport?.(p.x, p.y);
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.openState) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.close();
        }
      },
      true,
    );
  }

  isOpen(): boolean {
    return this.openState;
  }

  open(getWorld: () => WorldState | null): void {
    if (this.openState) return;
    this.getWorld = getWorld;
    this.openState = true;
    this.el.classList.remove('hidden');
    this.onOpenChange?.(true);
    this.update();
    (this.el.querySelector('.icbm-sheet') as HTMLElement).focus({ preventScroll: true });
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.hover = null;
    this.el.classList.add('hidden');
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.onOpenChange?.(false);
  }

  private toWorld(e: MouseEvent): { x: number; y: number } {
    const rect = this.mapCanvas.getBoundingClientRect();
    const fx = (e.clientX - rect.left) / Math.max(1, rect.width);
    const fy = (e.clientY - rect.top) / Math.max(1, rect.height);
    return { x: Math.max(0, Math.min(1, fx)) * WORLD_SIZE - HALF, y: Math.max(0, Math.min(1, fy)) * WORLD_SIZE - HALF };
  }

  update(): void {
    if (!this.openState) return;
    const world = this.getWorld();
    if (!world) return;
    const rect = this.mapCanvas.getBoundingClientRect();
    const size = Math.max(120, Math.floor(Math.min(rect.width, rect.height || rect.width)));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.floor(size * dpr);
    if (this.mapCanvas.width !== px) {
      this.mapCanvas.width = px;
      this.mapCanvas.height = px;
    }
    this.mapSize = size;
    const ctx = this.mapCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const k = size / WORLD_SIZE;
    ctx.globalAlpha = 1;
    ctx.fillStyle = P.paperWarm;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = P.shoal;
    ctx.globalAlpha = 0.28;
    ctx.fillRect(0, 0, size, size);
    ctx.globalAlpha = 1;
    inkStroke(ctx, P.inkSoft, 1, 0.28);
    ctx.beginPath();
    for (let i = 1; i < 8; i++) {
      const o = (i / 8) * size;
      const j = (hash2(i, 3, 77) - 0.5) * 1.6;
      ctx.moveTo(o + j, 0);
      ctx.lineTo(o - j, size);
      ctx.moveTo(0, o + j);
      ctx.lineTo(size, o - j);
    }
    ctx.stroke();
    for (const w of world.whirlpools ?? []) {
      const cx = (w.x + HALF) * k;
      const cy = (w.y + HALF) * k;
      inkStroke(ctx, P.inkSoft, 1.3, 0.6);
      ctx.beginPath();
      for (let s = 0; s <= 16; s++) {
        const f = s / 16;
        const a = f * 6 * w.spin;
        const r = 2 + f * w.radius * k;
        if (s === 0) ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        else ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      ctx.stroke();
    }
    for (const isl of world.islands) {
      const cx = (isl.x + HALF) * k;
      const cy = (isl.y + HALF) * k;
      const r = Math.max(3, isl.radius * k);
      ctx.beginPath();
      for (let i = 0; i <= 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        const wob = 0.78 + hash2(isl.id, i % 14, 5) * 0.4;
        if (i === 0) ctx.moveTo(cx + Math.cos(a) * r * wob, cy + Math.sin(a) * r * wob);
        else ctx.lineTo(cx + Math.cos(a) * r * wob, cy + Math.sin(a) * r * wob);
      }
      ctx.closePath();
      ctx.fillStyle = P.sand;
      ctx.fill();
      inkStroke(ctx, P.ink, 1.4, 0.85);
      ctx.stroke();
    }
    inkStroke(ctx, P.ink, 3, 0.95);
    ctx.strokeRect(1.5, 1.5, size - 3, size - 3);
    for (const s of world.ships) {
      if (s.id === world.playerId || !s.alive || s.sinking > 0) continue;
      const x = (s.x + HALF) * k;
      const y = (s.y + HALF) * k;
      ctx.fillStyle = s.id === world.bountyShipId ? P.mustardLight : s.isBot ? P.inkSoft : P.rust;
      ctx.beginPath();
      ctx.arc(x, y, s.id === world.bountyShipId ? 5 : 3.4, 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 1.1, 0.9);
      ctx.stroke();
    }
    const me = world.ships.find((s) => s.id === world.playerId);
    if (me) {
      const mx = (me.x + HALF) * k;
      const my = (me.y + HALF) * k;
      if (this.hover) {
        const hx = (this.hover.x + HALF) * k;
        const hy = (this.hover.y + HALF) * k;
        ctx.save();
        ctx.setLineDash([7, 6]);
        ctx.beginPath();
        ctx.moveTo(mx, my);
        ctx.lineTo(hx, hy);
        inkStroke(ctx, P.inkSoft, 1.6, 0.7);
        ctx.stroke();
        ctx.setLineDash([]);
        inkStroke(ctx, P.ink, 2, 0.9);
        ctx.beginPath();
        ctx.arc(hx, hy, 8, 0, Math.PI * 2);
        ctx.moveTo(hx + 13, hy);
        ctx.arc(hx, hy, 13, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(me.angle);
      ctx.fillStyle = P.paper;
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(-6, 6);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, -6);
      ctx.closePath();
      ctx.fill();
      inkStroke(ctx, P.ink, 2, 1);
      ctx.stroke();
      ctx.restore();
      ctx.font = '700 11px Fondamento, serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = P.ink;
      ctx.fillText('You', mx, my - 12);
    }
    void this.mapSize;
  }
}
