/**
 * God-mode ICBM sea chart: a map of the whole arena plus a list of every living enemy ship.
 * Picking a ship, on the map or in the list, fires an ICBM at it. Local UI only; nothing here is chat.
 */
import { WORLD_SIZE } from '../game/constants';
import { botDisplayParts } from '../game/names';
import { wrapDelta } from '../game/math';
import { areTeammates, teamColor } from '../game/teams';
import type { ShipState, WorldState } from '../game/types';
import { hash2, inkStroke } from '../render/handdrawn';
import { P } from '../render/palette';

interface Target {
  id: number;
  name: string;
  isBot: boolean;
  score: number;
  dist: number;
  x: number;
  y: number;
  angle: number;
  /** Team id when this ship is the player's teammate (0 = not a teammate). */
  allyTeam: number;
}

interface ListRow {
  el: HTMLButtonElement;
  scoreEl: HTMLElement;
  distEl: HTMLElement;
  score: string;
  dist: string;
}

const MARKER_HIT = 20;
/** World coordinates run from -HALF to +HALF; the chart runs from 0 to its pixel size. */
const HALF = WORLD_SIZE / 2;

export class IcbmChart {
  readonly el: HTMLElement;
  private mapCanvas: HTMLCanvasElement;
  private listEl: HTMLElement;
  private countEl: HTMLElement;
  private tipEl: HTMLElement;
  private openState = false;
  private getWorld: () => WorldState | null = () => null;
  /** Ship list rows by ship id, kept and updated in place so a click is never lost to a rebuild. */
  private rows = new Map<number, ListRow>();
  private order: number[] = [];
  private lastOrderCheck = 0;
  private emptyEl: HTMLElement | null = null;
  /** True between pointerdown and pointerup on the list: no row reordering meanwhile, so the click lands. */
  private listPointerDown = false;
  private targets: Target[] = [];
  private hoverId: number | null = null;
  private mapSize = 0;
  private markers: Array<{ id: number; px: number; py: number }> = [];

  onLaunch: ((targetId: number, name: string) => void) | null = null;
  /** True while /friendly is on, which makes teammates immune to the strike. */
  isFriendly: () => boolean = () => false;
  onProtected: ((name: string) => void) | null = null;
  onOpenChange: ((open: boolean) => void) | null = null;

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'icbm-overlay hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'ICBM target chart');
    this.el.innerHTML = `
      <div class="icbm-sheet chart-panel" tabindex="-1">
        <div class="icbm-head">
          <div class="icbm-title">ICBM</div>
          <div class="icbm-sub">Pick a ship on the chart or in the list to fire at it.</div>
          <button type="button" class="icbm-close" aria-label="Close ICBM chart">Close</button>
        </div>
        <div class="icbm-body">
          <div class="icbm-map-wrap">
            <canvas class="icbm-map" aria-label="Sea chart of every living ship"></canvas>
            <div class="icbm-tip hidden"></div>
          </div>
          <div class="icbm-list-wrap">
            <div class="icbm-list-head"><span>Ships</span><span class="icbm-count"></span></div>
            <div class="icbm-list" role="list"></div>
          </div>
        </div>
      </div>
    `;
    this.mapCanvas = this.el.querySelector('.icbm-map') as HTMLCanvasElement;
    this.listEl = this.el.querySelector('.icbm-list') as HTMLElement;
    this.countEl = this.el.querySelector('.icbm-count') as HTMLElement;
    this.tipEl = this.el.querySelector('.icbm-tip') as HTMLElement;
    root.append(this.el);

    this.el.querySelector('.icbm-close')!.addEventListener('click', () => this.close());
    // A click on the dim backdrop (outside the sheet) closes the chart.
    this.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.target === this.el) this.close();
    });
    this.listEl.addEventListener('pointerdown', () => {
      this.listPointerDown = true;
    });
    window.addEventListener('pointerup', () => {
      this.listPointerDown = false;
    });
    window.addEventListener('pointercancel', () => {
      this.listPointerDown = false;
    });
    this.listEl.addEventListener('click', (e) => {
      const row = (e.target as Element).closest('[data-ship]') as HTMLElement | null;
      if (row) this.fire(Number(row.dataset.ship));
    });
    this.listEl.addEventListener('pointerover', (e) => {
      const row = (e.target as Element).closest('[data-ship]') as HTMLElement | null;
      this.hoverId = row ? Number(row.dataset.ship) : null;
    });
    this.listEl.addEventListener('pointerleave', () => {
      this.hoverId = null;
    });
    this.mapCanvas.addEventListener('pointermove', (e) => {
      const hit = this.markerAt(e);
      this.hoverId = hit;
      this.mapCanvas.style.cursor = hit != null ? 'pointer' : 'default';
      this.updateTip(hit, e);
    });
    this.mapCanvas.addEventListener('pointerleave', () => {
      this.hoverId = null;
      this.tipEl.classList.add('hidden');
    });
    this.mapCanvas.addEventListener('click', (e) => {
      const hit = this.markerAt(e);
      if (hit != null) this.fire(hit);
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
    this.resetList();
    this.el.classList.remove('hidden');
    this.onOpenChange?.(true);
    this.update();
    // Move focus onto the dialog so Space and Enter cannot trigger the game's keys underneath.
    (this.el.querySelector('.icbm-sheet') as HTMLElement).focus({ preventScroll: true });
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.el.classList.add('hidden');
    this.tipEl.classList.add('hidden');
    this.hoverId = null;
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.onOpenChange?.(false);
  }

  private fire(id: number): void {
    const t = this.targets.find((x) => x.id === id);
    if (!t) return;
    if (t.allyTeam > 0 && this.isFriendly()) {
      this.onProtected?.(t.name);
      return;
    }
    this.close();
    this.onLaunch?.(t.id, t.name);
  }

  private collect(world: WorldState): Target[] {
    const me = world.ships.find((s) => s.id === world.playerId);
    const out: Target[] = [];
    for (const s of world.ships) {
      if (s.id === world.playerId || !s.alive || s.sinking > 0 || s.isEventGalleon) continue;
      out.push(toTarget(s, me, areTeammates(me, s) ? (s.team ?? 0) : 0));
    }
    // Human players first, then bots; nearest first within each group.
    out.sort((a, b) => Number(a.isBot) - Number(b.isBot) || a.dist - b.dist);
    return out;
  }

  /** Called once per animation frame by the game loop, after the world has been stepped and drawn. */
  update(): void {
    if (!this.openState) return;
    const world = this.getWorld();
    if (!world) return;
    this.targets = this.collect(world);
    this.syncList();
    this.drawMap(world);
  }

  private resetList(): void {
    this.rows.clear();
    this.order = [];
    this.emptyEl = null;
    this.listEl.replaceChildren();
    this.lastOrderCheck = 0;
  }

  /**
   * Keep one row element per ship and update its score/distance text in place.
   * Row order (humans first, then nearest) is only re-checked a few times a second, and rows are
   * moved rather than recreated, so clicking a row is never dropped.
   */
  private syncList(): void {
    const byId = new Map(this.targets.map((t) => [t.id, t]));
    for (const [id, row] of this.rows) {
      if (!byId.has(id)) {
        row.el.remove();
        this.rows.delete(id);
      }
    }
    this.order = this.order.filter((id) => byId.has(id));
    for (const t of this.targets) {
      if (this.rows.has(t.id)) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'icbm-row ' + (t.isBot ? 'bot' : 'human') + (t.allyTeam > 0 ? ' ally' : '');
      if (t.allyTeam > 0) el.style.setProperty('--team-color', teamColor(t.allyTeam));
      el.setAttribute('role', 'listitem');
      el.dataset.ship = String(t.id);
      const tag = t.isBot ? '<span class="bot-tag">[BOT]</span>' : t.allyTeam > 0 ? '<span class="ally-tag">ALLY</span>' : '';
      el.innerHTML = '<span class="icbm-pip"></span><span class="icbm-name">' + escapeHtml(t.name) + tag + '</span><span class="icbm-score"></span><span class="icbm-dist"></span>';
      this.rows.set(t.id, {
        el,
        scoreEl: el.querySelector('.icbm-score') as HTMLElement,
        distEl: el.querySelector('.icbm-dist') as HTMLElement,
        score: '',
        dist: '',
      });
      this.order.push(t.id);
      this.listEl.append(el);
    }

    const now = performance.now();
    if (now - this.lastOrderCheck > 400 && !this.listPointerDown) {
      this.lastOrderCheck = now;
      const wanted = this.targets.map((t) => t.id);
      if (wanted.join(',') !== this.order.join(',')) {
        this.order = wanted;
        for (const id of this.order) this.listEl.append(this.rows.get(id)!.el);
      }
    }

    for (const t of this.targets) {
      const row = this.rows.get(t.id)!;
      const score = String(Math.floor(t.score));
      const dist = formatDist(t.dist);
      if (row.score !== score) {
        row.score = score;
        row.scoreEl.textContent = score;
      }
      if (row.dist !== dist) {
        row.dist = dist;
        row.distEl.textContent = dist;
      }
      row.el.classList.toggle('hover', t.id === this.hoverId);
      row.el.classList.toggle('protected', t.allyTeam > 0 && this.isFriendly());
    }

    const count = String(this.targets.length);
    if (this.countEl.textContent !== count) this.countEl.textContent = count;
    if (this.targets.length === 0) {
      if (!this.emptyEl) {
        this.emptyEl = document.createElement('div');
        this.emptyEl.className = 'icbm-empty';
        this.emptyEl.textContent = 'No other ships afloat.';
        this.listEl.append(this.emptyEl);
      }
    } else if (this.emptyEl) {
      this.emptyEl.remove();
      this.emptyEl = null;
    }
  }

  private fitCanvas(): number {
    const rect = this.mapCanvas.getBoundingClientRect();
    const size = Math.max(120, Math.floor(Math.min(rect.width, rect.height || rect.width)));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.floor(size * dpr);
    if (this.mapCanvas.width !== px) {
      this.mapCanvas.width = px;
      this.mapCanvas.height = px;
    }
    this.mapSize = size;
    return dpr;
  }

  private drawMap(world: WorldState): void {
    const dpr = this.fitCanvas();
    const size = this.mapSize;
    const ctx = this.mapCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const k = size / WORLD_SIZE;
    ctx.globalAlpha = 1;

    // Parchment sea chart
    ctx.fillStyle = P.paperWarm;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = P.shoal;
    ctx.globalAlpha = 0.28;
    ctx.fillRect(0, 0, size, size);
    ctx.globalAlpha = 1;

    // Grid: sixteen squares, hand-ruled and slightly uneven
    inkStroke(ctx, P.inkSoft, 1, 0.28);
    ctx.beginPath();
    const cells = 8;
    for (let i = 1; i < cells; i++) {
      const o = (i / cells) * size;
      const j = (hash2(i, 3, 77) - 0.5) * 1.6;
      ctx.moveTo(o + j, 0);
      ctx.lineTo(o - j, size);
      ctx.moveTo(0, o + j);
      ctx.lineTo(size, o - j);
    }
    ctx.stroke();

    // Islands: inked sand blobs
    for (const isl of world.islands) {
      const cx = (isl.x + HALF) * k;
      const cy = (isl.y + HALF) * k;
      const r = Math.max(3, isl.radius * k);
      ctx.beginPath();
      const steps = 14;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wob = 0.78 + hash2(isl.id, i % steps, 5) * 0.4;
        const px = cx + Math.cos(a) * r * wob;
        const py = cy + Math.sin(a) * r * wob;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = P.sand;
      ctx.fill();
      inkStroke(ctx, P.ink, 1.4, 0.85);
      ctx.stroke();
    }

    // Frame
    inkStroke(ctx, P.ink, 3, 0.95);
    ctx.strokeRect(1.5, 1.5, size - 3, size - 3);

    // Enemy ships
    this.markers = [];
    for (const t of this.targets) {
      const px = (t.x + HALF) * k;
      const py = (t.y + HALF) * k;
      this.markers.push({ id: t.id, px, py });
      const hover = t.id === this.hoverId;
      drawHeadingTick(ctx, px, py, t.angle, t.isBot);
      if (t.isBot) drawBotMarker(ctx, px, py, hover);
      else if (t.allyTeam > 0) drawAllyMarker(ctx, px, py, hover, t.allyTeam, this.isFriendly());
      else drawHumanMarker(ctx, px, py, hover);
    }

    // Your own ship: inked triangle pointing along your heading
    const me = world.ships.find((s) => s.id === world.playerId);
    if (me) {
      ctx.save();
      ctx.translate((me.x + HALF) * k, (me.y + HALF) * k);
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
      ctx.font = `700 11px Fondamento, serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = P.ink;
      ctx.globalAlpha = 0.9;
      ctx.fillText('You', (me.x + HALF) * k, (me.y + HALF) * k - 12);
      ctx.globalAlpha = 1;
    }
  }

  private markerAt(e: PointerEvent | MouseEvent): number | null {
    const rect = this.mapCanvas.getBoundingClientRect();
    const sx = this.mapSize / Math.max(1, rect.width);
    const x = (e.clientX - rect.left) * sx;
    const y = (e.clientY - rect.top) * sx;
    let best: number | null = null;
    let bestD = MARKER_HIT * MARKER_HIT;
    for (const m of this.markers) {
      const d = (m.px - x) * (m.px - x) + (m.py - y) * (m.py - y);
      if (d <= bestD) {
        bestD = d;
        best = m.id;
      }
    }
    return best;
  }

  private updateTip(id: number | null, e: PointerEvent): void {
    const t = id == null ? undefined : this.targets.find((x) => x.id === id);
    if (!t) {
      this.tipEl.classList.add('hidden');
      return;
    }
    const wrap = this.mapCanvas.parentElement!.getBoundingClientRect();
    this.tipEl.textContent = `${t.name}${t.isBot ? ' [BOT]' : ''}${t.allyTeam > 0 ? (this.isFriendly() ? ' (ally, protected)' : ' (ally)') : ''}`;
    this.tipEl.classList.remove('hidden');
    const x = Math.min(wrap.width - 8, Math.max(8, e.clientX - wrap.left));
    this.tipEl.style.left = `${x}px`;
    this.tipEl.style.top = `${Math.max(4, e.clientY - wrap.top - 26)}px`;
  }
}

function toTarget(s: ShipState, me: ShipState | undefined, allyTeam: number): Target {
  const { base, isBot } = botDisplayParts(s.name);
  const dist = me ? Math.hypot(wrapDelta(s.x - me.x, WORLD_SIZE), wrapDelta(s.y - me.y, WORLD_SIZE)) : 0;
  return { id: s.id, name: base, isBot: isBot || s.isBot, score: s.score, dist, x: s.x, y: s.y, angle: s.angle, allyTeam };
}

function formatDist(d: number): string {
  return `${Math.round(d / 10) * 10} yd`;
}

/** Short inked dash ahead of a marker showing which way that ship is sailing. */
function drawHeadingTick(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, isBot: boolean): void {
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  const from = isBot ? 8 : 9;
  ctx.beginPath();
  ctx.moveTo(x + c * from, y + sn * from);
  ctx.lineTo(x + c * (from + 7), y + sn * (from + 7));
  inkStroke(ctx, P.ink, 2, 0.8);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawHumanMarker(ctx: CanvasRenderingContext2D, x: number, y: number, hover: boolean): void {
  const r = hover ? 9 : 7;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = P.humanPointer;
  ctx.globalAlpha = 1;
  ctx.fill();
  inkStroke(ctx, P.ink, hover ? 2.6 : 2, 1);
  ctx.stroke();
  if (hover) {
    ctx.beginPath();
    ctx.arc(x, y, r + 5, 0, Math.PI * 2);
    inkStroke(ctx, P.rust, 2, 1);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** Teammate: team-colored dot with an inked square frame; a dashed outer ring while /friendly protects it. */
function drawAllyMarker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  hover: boolean,
  team: number,
  protectedNow: boolean,
): void {
  const r = hover ? 9 : 7;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = teamColor(team);
  ctx.globalAlpha = 1;
  ctx.fill();
  inkStroke(ctx, P.ink, hover ? 2.6 : 2, 1);
  ctx.stroke();
  ctx.save();
  ctx.setLineDash(protectedNow ? [4, 3] : []);
  ctx.beginPath();
  ctx.arc(x, y, r + 4.5, 0, Math.PI * 2);
  inkStroke(ctx, P.ink, 1.6, 0.9);
  ctx.stroke();
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawBotMarker(ctx: CanvasRenderingContext2D, x: number, y: number, hover: boolean): void {
  const r = hover ? 7 : 5.5;
  ctx.beginPath();
  ctx.moveTo(x - r, y - r);
  ctx.lineTo(x + r, y + r);
  ctx.moveTo(x + r, y - r);
  ctx.lineTo(x - r, y + r);
  inkStroke(ctx, P.paper, 6, 0.85);
  ctx.stroke();
  inkStroke(ctx, hover ? P.rust : P.rustDark, hover ? 3.2 : 2.6, 1);
  ctx.stroke();
  if (hover) {
    ctx.beginPath();
    ctx.arc(x, y, r + 5, 0, Math.PI * 2);
    inkStroke(ctx, P.rust, 2, 1);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
