import {
  SHOP_TABS,
  buyCosmetic,
  cosmeticsBySlot,
  equipCosmetic,
  isDefaultCosmetic,
  isEquippedCosmetic,
  loadCosmetics,
  type CosmeticItem,
  type CosmeticSlot,
  type CosmeticsSave,
} from '../game/cosmetics';
import type { ShipPath } from '../game/types';
import { P } from '../render/palette';
import { drawShip } from '../render/shipArt';
import type { ShipState } from '../game/types';
import { resolveCosmetics } from '../game/cosmetics';
import { drawWake } from '../render/seaArt';

export class ShipwrightShop {
  root: HTMLElement;
  private panel: HTMLElement;
  private state: CosmeticsSave;
  private tab: CosmeticSlot = 'hull';
  private selectedId: string | null = null;
  private tryOnId: string | null = null;
  private previewCanvas: HTMLCanvasElement | null = null;
  private previewCtx: CanvasRenderingContext2D | null = null;
  private previewAngle = -0.55;
  private raf = 0;
  private reducedMotion = false;
  onChange: ((state: CosmeticsSave) => void) | null = null;
  onClose: (() => void) | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.state = loadCosmetics();
    this.panel = document.createElement('div');
    this.panel.className = 'shop-overlay hidden';
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', 'Shipwright shop');
    root.appendChild(this.panel);
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
      this.reducedMotion = e.matches;
    });
    this.panel.addEventListener('keydown', (e) => this.onKey(e));
  }

  getState(): CosmeticsSave {
    return this.state;
  }

  refreshFromStorage(): void {
    this.state = loadCosmetics();
  }

  open(): void {
    this.refreshFromStorage();
    this.panel.classList.remove('hidden');
    if (!this.selectedId) {
      this.selectedId = cosmeticsBySlot(this.tab)[0]?.id ?? null;
    }
    this.tryOnId = null;
    this.render(`.shop-tab[data-slot="${this.tab}"]`);
    this.startPreview();
  }

  close(): void {
    if (!this.isOpen()) return;
    this.stopPreview();
    this.panel.classList.add('hidden');
    this.onClose?.();
  }

  isOpen(): boolean {
    return !this.panel.classList.contains('hidden');
  }

  private render(focusSelector: string | null = null): void {
    const active = document.activeElement as HTMLElement | null;
    const hadFocus = !!active && this.panel.contains(active);
    const restore = focusSelector ?? (hadFocus ? focusSelectorOf(active) : null);
    const items = cosmeticsBySlot(this.tab);
    if (!this.selectedId || !items.some((i) => i.id === this.selectedId)) {
      this.selectedId = items[0]?.id ?? null;
    }
    const selected = items.find((i) => i.id === this.selectedId) ?? null;
    const owned = selected
      ? this.state.owned.includes(selected.id) || isDefaultCosmetic(selected.id)
      : false;
    const equipped = selected ? isEquippedCosmetic(this.state, selected) : false;
    const isFreeDefault = selected ? isDefaultCosmetic(selected.id) || selected.price <= 0 : false;

    this.panel.innerHTML = `
      <div class="shop-sheet parchment-scroll">
        <div class="scroll-rod top" aria-hidden="true"></div>
        <div class="shop-card chart-panel">
          <div class="shop-head">
            <div>
              <h2 class="shop-title">Shipwright</h2>
              <p class="shop-tag">Cosmetic trim only — no real money, ads, or accounts. Coins from play.</p>
            </div>
            <div class="shop-coins" title="Harbor coins"><span class="coin-mark" aria-hidden="true"></span><strong id="shop-coin-count">${this.state.coins}</strong> coins</div>
          </div>
          <div class="shop-body">
            <div class="shop-preview-wrap">
              <canvas id="shop-preview" width="320" height="240" aria-label="Ship preview"></canvas>
              <div class="shop-preview-caption">Live chart preview</div>
            </div>
            <div class="shop-browse">
              <div class="shop-tabs" role="tablist" aria-label="Cosmetic categories">
                ${SHOP_TABS.map(
                  (t) =>
                    `<button type="button" class="shop-tab${t.slot === this.tab ? ' active' : ''}" data-slot="${t.slot}" role="tab" aria-selected="${t.slot === this.tab}">${t.label}</button>`,
                ).join('')}
              </div>
              <div class="shop-list" role="listbox" aria-label="Items">
                ${items.map((item) => this.renderRow(item)).join('')}
              </div>
              <div class="shop-detail">
                ${
                  selected
                    ? `<div class="shop-item-name">${escapeHtml(selected.name)}</div>
                       <div class="shop-item-blurb">${escapeHtml(selected.blurb)}</div>
                       <div class="shop-item-price">${isFreeDefault ? 'Free · Default' : `${selected.price} coins`}</div>
                       <div class="shop-actions">
                         ${
                           owned || isFreeDefault
                             ? `<button type="button" class="primary-btn" id="shop-equip" ${equipped ? 'disabled' : ''}>${equipped ? 'Equipped' : 'Equip'}</button>
                                <button type="button" class="ghost-btn" id="shop-unequip" ${equipped && !isFreeDefault ? '' : 'disabled'}>Unequip</button>`
                             : `<button type="button" class="primary-btn" id="shop-buy" ${this.state.coins >= selected.price ? '' : 'disabled'}>Buy · ${selected.price}</button>`
                         }
                       </div>`
                    : '<div class="shop-item-blurb">Pick a trim from the list.</div>'
                }
              </div>
            </div>
          </div>
          <button type="button" class="ghost-btn shop-close" id="shop-close">Close</button>
        </div>
        <div class="scroll-rod bottom" aria-hidden="true"></div>
      </div>`;

    this.previewCanvas = document.getElementById('shop-preview') as HTMLCanvasElement | null;
    this.previewCtx = this.previewCanvas?.getContext('2d') ?? null;

    this.panel.querySelectorAll<HTMLElement>('.shop-tab').forEach((btn) => {
      btn.addEventListener('click', () => this.switchTab(btn.dataset.slot as CosmeticSlot));
    });
    this.panel.querySelectorAll<HTMLElement>('.shop-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (id) this.selectItem(id, `.shop-row[data-id="${id}"]`);
      });
    });
    document.getElementById('shop-close')?.addEventListener('click', () => this.close());
    document.getElementById('shop-buy')?.addEventListener('click', () => {
      if (!this.selectedId) return;
      this.refreshFromStorage();
      const res = buyCosmetic(this.state, this.selectedId);
      this.state = res.state;
      this.onChange?.(this.state);
      this.render(res.ok ? '#shop-equip' : '#shop-buy');
      this.startPreview();
    });
    document.getElementById('shop-equip')?.addEventListener('click', () => {
      if (!this.selectedId) return;
      this.refreshFromStorage();
      this.state = equipCosmetic(this.state, this.selectedId, this.tab);
      this.tryOnId = null;
      this.onChange?.(this.state);
      this.render('#shop-unequip');
      this.startPreview();
    });
    document.getElementById('shop-unequip')?.addEventListener('click', () => {
      this.refreshFromStorage();
      this.state = equipCosmetic(this.state, null, this.tab);
      this.tryOnId = null;
      this.onChange?.(this.state);
      this.render('#shop-equip');
      this.startPreview();
    });

    if (restore) {
      const target =
        (this.panel.querySelector(restore) as HTMLElement | null) ??
        (hadFocus ? (this.panel.querySelector('.shop-tab.active') as HTMLElement | null) : null);
      target?.focus({ preventScroll: true });
    }
  }

  private onKey(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.classList.contains('shop-tab')) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const idx = SHOP_TABS.findIndex((t) => t.slot === this.tab);
      const step = e.key === 'ArrowRight' ? 1 : -1;
      const next = SHOP_TABS[(idx + step + SHOP_TABS.length) % SHOP_TABS.length]!.slot;
      this.switchTab(next);
      return;
    }
    if (target.classList.contains('shop-row')) {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const items = cosmeticsBySlot(this.tab);
      const idx = items.findIndex((i) => i.id === this.selectedId);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const next = items[Math.min(items.length - 1, Math.max(0, idx + step))];
      if (next) this.selectItem(next.id, `.shop-row[data-id="${next.id}"]`);
    }
  }

  private switchTab(slot: CosmeticSlot): void {
    this.tab = slot;
    this.selectedId = cosmeticsBySlot(slot)[0]?.id ?? null;
    this.tryOnId = null;
    this.render(`.shop-tab[data-slot="${slot}"]`);
    this.startPreview();
  }

  private selectItem(id: string, focusSelector: string): void {
    this.selectedId = id;
    this.tryOnId = id;
    this.render(focusSelector);
    this.startPreview();
  }

  private renderRow(item: CosmeticItem): string {
    const owned = this.state.owned.includes(item.id) || isDefaultCosmetic(item.id);
    const equipped = isEquippedCosmetic(this.state, item);
    const sel = this.selectedId === item.id ? ' selected' : '';
    const badge = equipped
      ? 'Equipped'
      : isDefaultCosmetic(item.id) || item.price <= 0
        ? 'Free'
        : owned
          ? 'Owned'
          : `${item.price}c`;
    return `<button type="button" class="shop-row${sel}${owned ? ' owned' : ''}${equipped ? ' equipped' : ''}" data-id="${item.id}" role="option" aria-selected="${this.selectedId === item.id}">
      <span class="shop-swatch" data-slot="${item.slot}" style="${swatchStyle(item)}"></span>
      <span class="shop-row-text"><strong>${escapeHtml(item.name)}</strong><em>${escapeHtml(item.blurb)}</em></span>
      <span class="shop-row-badge">${badge}</span>
    </button>`;
  }

  private startPreview(): void {
    this.stopPreview();
    const tick = () => {
      this.drawPreview();
      if (!this.reducedMotion) this.previewAngle += 0.012;
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stopPreview(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private drawPreview(): void {
    const canvas = this.previewCanvas;
    const ctx = this.previewCtx;
    if (!canvas || !ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Little sea swatch
    const sea = ctx.createLinearGradient(0, 0, 0, h);
    sea.addColorStop(0, P.seaMid);
    sea.addColorStop(1, P.seaDeep);
    ctx.fillStyle = sea;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = P.ink;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);

    // Soft current ribbon
    ctx.strokeStyle = P.currentTint;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(10, h * 0.62);
    ctx.quadraticCurveTo(w * 0.5, h * 0.5, w - 10, h * 0.68);
    ctx.stroke();
    ctx.globalAlpha = 1;

    const previewEquip = { ...this.state.equipped };
    if (this.tryOnId) {
      const item = cosmeticsBySlot(this.tab).find((i) => i.id === this.tryOnId);
      if (item) previewEquip[item.slot] = item.id;
    }
    const resolved = resolveCosmetics(previewEquip);

    const ship = makePreviewShip(previewEquip, this.previewAngle);
    const a = this.previewAngle;
    ctx.save();
    ctx.translate(w * 0.5, h * 0.58);
    ctx.scale(3.1, 3.1);
    const sampleWake = Array.from({ length: 8 }, (_, k) => {
      const back = (7 - k) * 5;
      return {
        x: -Math.cos(a) * back,
        y: -Math.sin(a) * back,
        age: (7 - k) * 0.14,
        width: 6,
        angle: a,
        isPlayer: true,
        tint: resolved.trailTint,
      };
    });
    drawWake(ctx, sampleWake, true);
    ship.x = 0;
    ship.y = 0;
    drawShip(ctx, ship, performance.now() / 1000, -0.4, this.reducedMotion, true, true, 0);
    ctx.restore();
  }
}

function makePreviewShip(
  cosmetics: CosmeticsSave['equipped'],
  angle: number,
): ShipState {
  return {
    id: -1,
    name: 'Preview',
    isBot: false,
    x: 0,
    y: 0,
    vx: 40,
    vy: 0,
    angle,
    angVel: 0.05,
    hull: 120,
    maxHull: 120,
    radius: 30,
    tier: 1,
    path: 'gunner' as ShipPath,
    score: 125,
    level: 2,
    lootCollected: 0,
    kills: 0,
    streak: 0,
    bestStreak: 0,
    lastKillTime: -99,
    portReload: 0,
    starReload: 0,
    reloadMax: 1,
    portCharge: 0,
    starCharge: 0,
    torpedoCharges: 3,
    torpedoMaxCharges: 3,
    torpedoRegenTimer: 0,
    torpedoFireCd: 0,
    abilityCooldown: 0,
    abilityMaxCooldown: 12,
    abilityActiveTimer: 0,
    chainShotReady: false,
    slowTimer: 0,
    stealthTimer: 0,
    braceTimer: 0,
    powderTimer: 0,
    ramCooldown: 0,
    hitFlash: 0,
    hitMarkerTimer: 0,
    hitMarkerHeavy: false,
    damageMarks: [],
    colorSeed: 1,
    cosmetics,
    sailFill: 0.85,
    heel: 0.08,
    bobPhase: 0,
    inCurrent: false,
    isBounty: false,
    invuln: 0,
    bornAt: 0,
    alive: true,
    sinking: 0,
    lastHitBy: null,
    upgrades: { reload: 0, hull: 0, speed: 0, torpedo: 0, cannon: 0, ability: 0 },
    aiTimer: 0,
    aiTargetId: null,
    aiState: 'roam',
    aiHoldSide: 'none',
    aiHoldTime: 0,
    aiDodgeTimer: 0,
    aiDodgeDir: 1,
    fireEmitTimer: 0,
  };
}

function focusSelectorOf(el: HTMLElement | null): string | null {
  if (!el) return null;
  if (el.id) return `#${el.id}`;
  if (el.classList.contains('shop-row') && el.dataset.id) return `.shop-row[data-id="${el.dataset.id}"]`;
  if (el.classList.contains('shop-tab') && el.dataset.slot) return `.shop-tab[data-slot="${el.dataset.slot}"]`;
  return null;
}

function swatchStyle(item: CosmeticItem): string {
  const c =
    item.hull ||
    item.flagColor ||
    item.trailTint ||
    item.sailTint ||
    (item.figurehead && item.figurehead !== 'none' ? P.mustard : P.paper);
  return `background:${c}`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

