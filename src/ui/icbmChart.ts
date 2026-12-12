/**
 * God-mode ICBM sea chart: a map of the whole arena plus a list of every living enemy ship.
 * Picking a ship, on the map or in the list, locks onto it; the Launch ICBM button then fires. Local UI only; nothing here is chat.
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
  /** Ship the player has locked onto, or null. Cleared if that ship sinks or the chart reopens. */
  private lockedId: number | null = null;
  private lockNameEl: HTMLElement;
  private launchBtn: HTMLButtonElement;
  private lockLabel = '';
  private scrollToLock = false;
  /** Uses left to show (null = unlimited, /god-mode). */
  private usesLeft: number | null = null;
  private usesNote = '';
  private subEl: HTMLElement;
  private subText = '';

  onLaunch: ((targetId: number, name: string) => void) | null = null;
  /** The lock changed (a ship id, or null when released, launched, sunk, or the chart closed). */
  onLockChange: ((targetId: number | null) => void) | null = null;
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
          <div class="icbm-sub">Pick a ship on the chart or in the list to lock on, then launch. The chart stays open until you close it.</div>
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
        <div class="icbm-foot">
          <div class="icbm-lock">
            <span class="icbm-lock-label">Target</span>
            <span class="icbm-lock-name">Select a ship to lock on</span>
          </div>
          <button type="button" class="icbm-launch" disabled>Launch ICBM</button>
        </div>
      </div>
    `;
    this.lockNameEl = this.el.querySelector('.icbm-lock-name') as HTMLElement;
    this.subEl = this.el.querySelector('.icbm-sub') as HTMLElement;
    this.subText = this.subEl.textContent ?? '';
    this.launchBtn = this.el.querySelector('.icbm-launch') as HTMLButtonElement;
    this.launchBtn.addEventListener('click', () => this.launch());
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
      if (row) this.lock(Number(row.dataset.ship), false);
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
      if (hit != null) this.lock(hit, true);
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.openState) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.close();
        } else if (e.key === 'Enter') {
          // Enter launches at the locked ship; it never falls through to the game or a focused row.
          e.preventDefault();
          e.stopImmediatePropagation();
          if (!e.repeat) this.launch();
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
    this.setLockedId(null);
    this.el.classList.add('hidden');
    this.tipEl.classList.add('hidden');
    this.hoverId = null;
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.onOpenChange?.(false);
  }

  private lock(id: number, fromMap: boolean): void {
    const t = this.targets.find((x) => x.id === id);
    if (!t) return;
    // /friendly: a protected teammate cannot be locked onto.
    if (t.allyTeam > 0 && this.isFriendly()) {
      this.onProtected?.(t.name);
      return;
    }
    this.setLockedId(id);
    this.scrollToLock = fromMap;
    this.syncLock();
  }

  /** Single place the lock changes, so the live reticle (and the online lock) always follows it. */
  private setLockedId(id: number | null): void {
    if (this.lockedId === id) return;
    this.lockedId = id;
    this.onLockChange?.(id);
  }

  /**
   * Show bought uses on the chart: null means unlimited (/god-mode). With a number, the subtitle and the
   * Launch button show how many are left, and at 0 the Launch button is disabled with a note to buy more.
   */
  setUses(left: number | null): void {
    this.usesLeft = left;
    const sub =
      left == null
        ? this.subText
        : left > 0
          ? this.subText + ' Bought ICBMs left: ' + left + '.'
          : 'Out of ICBMs. Buy 5 more in the Shipwright shop for 1M coins, or use /god-mode.';
    if (sub !== this.usesNote) {
      this.usesNote = sub;
      this.subEl.textContent = sub;
    }
    this.syncLock();
  }

  /** Fire at the locked ship and clear the lock. The chart stays open until the player closes it. */
  private launch(): void {
    const t = this.lockedId == null ? undefined : this.targets.find((x) => x.id === this.lockedId);
    if (!t) return;
    if (this.usesLeft != null && this.usesLeft <= 0) return;
    if (t.allyTeam > 0 && this.isFriendly()) {
      this.onProtected?.(t.name);
      return;
    }
    this.setLockedId(null);
    this.syncLock();
    this.onLaunch?.(t.id, t.name);
  }

  /** Mark the locked row, and keep the footer text and Launch button in step with the lock. */
  private syncLock(): void {
    if (this.lockedId != null && !this.targets.some((x) => x.id === this.lockedId)) this.setLockedId(null);
    for (const [id, row] of this.rows) row.el.classList.toggle('locked', id === this.lockedId);
    if (this.scrollToLock && this.lockedId != null) {
      this.rows.get(this.lockedId)?.el.scrollIntoView({ block: 'nearest' });
      this.scrollToLock = false;
    }
    const t = this.lockedId == null ? undefined : this.targets.find((x) => x.id === this.lockedId);
    const label = t ? t.name + (t.isBot ? ' [BOT]' : t.allyTeam > 0 ? ' ALLY' : '') : 'Select a ship to lock on';
    if (label !== this.lockLabel) {
      this.lockLabel = label;
      this.lockNameEl.textContent = label;
      this.el.querySelector('.icbm-lock')!.classList.toggle('has-lock', !!t);
    }
    const empty = this.usesLeft != null && this.usesLeft <= 0;
    this.launchBtn.disabled = !t || empty;
    const text = empty ? 'Out of ICBMs' : this.usesLeft == null ? 'Launch ICBM' : 'Launch ICBM (' + this.usesLeft + ' left)';
    if (this.launchBtn.textContent !== text) this.launchBtn.textContent = text;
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
    this.syncLock();
    this.drawMap(world);
  }

  private resetList(): void {
    this.rows.clear();
    this.order = [];
    this.emptyEl = null;
    this.setLockedId(null);
    this.lockLabel = '';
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

    // Bearing line from you to the locked ship, drawn under the markers
    const locked = this.lockedId == null ? undefined : this.targets.find((x) => x.id === this.lockedId);
    const meShip = world.ships.find((sh) => sh.id === world.playerId);
    if (locked && meShip) {
      const fx = (meShip.x + HALF) * k;
      const fy = (meShip.y + HALF) * k;
      const tx = (locked.x + HALF) * k;
      const ty = (locked.y + HALF) * k;
      ctx.save();
      ctx.setLineDash([9, 7]);
      ctx.lineDashOffset = -((performance.now() / 60) % 16);
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(tx, ty);
      inkStroke(ctx, P.paper, 5, 0.7);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(tx, ty);
      inkStroke(ctx, P.rustDark, 2.2, 0.95);
      ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 1;
    }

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

    // Lock-on crosshair around the locked ship's live marker, turning slowly
    if (locked) {
      const lx = (locked.x + HALF) * k;
      const ly = (locked.y + HALF) * k;
      drawLockReticle(ctx, lx, ly, performance.now() / 1000);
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

/** Hand-inked crosshair: a wobbly rust ring with four tick marks that turns slowly. */
function drawLockReticle(ctx: CanvasRenderingContext2D, x: number, y: number, t: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(t * 0.9);
  const R = 15;
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 0) inkStroke(ctx, P.paper, 6, 0.8);
    else inkStroke(ctx, P.rust, 2.6, 1);
    ctx.beginPath();
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const wob = 1 + (hash2(9, i % steps, 4) - 0.5) * 0.09;
      const px = Math.cos(a) * R * wob;
      const py = Math.sin(a) * R * wob;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.moveTo(Math.cos(a) * (R - 4), Math.sin(a) * (R - 4));
      ctx.lineTo(Math.cos(a) * (R + 9), Math.sin(a) * (R + 9));
    }
    ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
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
