import {
  SHOP_TABS,
  armBoost,
  buyBoost,
  buyCosmetic,
  buyIcbmPack,
  buyMetaUpgrade,
  icbmUsesLeft,
  cosmeticsBySlot,
  defaultIdForSlot,
  disarmBoost,
  equipCosmetic,
  isCosmeticTab,
  isDefaultCosmetic,
  isEquippedCosmetic,
  loadCosmetics,
  type CosmeticItem,
  type CosmeticsSave,
  type ShopTabId,
} from '../game/cosmetics';
import { BOOST_CATALOG, ICBM_PACK_COST, ICBM_PACK_USES, shopUpgradeList, formatCoinsShort, getBoost, getMetaUpgrade, type BoostId, type MetaUpgradeId } from '../game/metaProgress';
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
  private tab: ShopTabId = 'hull';
  private selectedId: string | null = null;
  private tryOnId: string | null = null;
  private previewCanvas: HTMLCanvasElement | null = null;
  private previewCtx: CanvasRenderingContext2D | null = null;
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

  /** Re-read the saved purse and redraw in place (e.g. after /give coins) so coin pill and Buy buttons update. */
  refreshView(): void {
    this.refreshFromStorage();
    if (this.isOpen()) this.render();
  }

  open(): void {
    this.refreshFromStorage();
    this.panel.classList.remove('hidden');
    this.selectedId = this.defaultSelectionForTab(this.tab);
    this.tryOnId = null;
    this.render(`.shop-tab[data-tab="${this.tab}"]`, true);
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

  private defaultSelectionForTab(tab: ShopTabId): string | null {
    if (tab === 'upgrades') return shopUpgradeList()[0]?.id ?? null;
    if (tab === 'boosts') return BOOST_CATALOG[0]?.id ?? null;
    const list = cosmeticsBySlot(tab);
    const equippedId = this.state.equipped[tab] ?? defaultIdForSlot(tab);
    return list.some((i) => i.id === equippedId) ? equippedId : (list[0]?.id ?? null);
  }

  private listIds(): string[] {
    if (this.tab === 'upgrades') return shopUpgradeIds();
    if (this.tab === 'boosts') return BOOST_CATALOG.map((b) => b.id);
    return cosmeticsBySlot(this.tab).map((i) => i.id);
  }

  private render(focusSelector: string | null = null, revealActiveTab = false): void {
    const active = document.activeElement as HTMLElement | null;
    const hadFocus = !!active && this.panel.contains(active);
    const restore = focusSelector ?? (hadFocus ? focusSelectorOf(active) : null);
    const prevTabsScroll = this.panel.querySelector('.shop-tabs')?.scrollLeft ?? 0;
    const ids = this.listIds();
    if (!this.selectedId || !ids.includes(this.selectedId)) {
      this.selectedId = ids[0] ?? null;
    }

    const shopTag =
      this.tab === 'upgrades'
        ? 'Upgrades last forever and apply every match.'
        : this.tab === 'boosts'
          ? 'Boosts last one match. Buy before you play.'
          : 'Cosmetic only. You earn coins by playing.';

    this.panel.innerHTML = `
      <div class="shop-sheet parchment-scroll">
        <div class="scroll-rod top" aria-hidden="true"></div>
        <div class="shop-card chart-panel">
          <div class="shop-head">
            <div>
              <h2 class="shop-title">Shipwright</h2>
              <p class="shop-tag">${shopTag}</p>
            </div>
            <div class="shop-coins" title="Coins"><span class="coin-mark" aria-hidden="true"></span><strong id="shop-coin-count">${formatCoinsShort(this.state.coins)}</strong> coins</div>
          </div>
          <div class="shop-body">
            <div class="shop-preview-wrap${this.tab === 'upgrades' || this.tab === 'boosts' ? ' shop-preview-dim' : ''}">
              <canvas id="shop-preview" width="320" height="240" aria-label="Ship preview"></canvas>
              <div class="shop-preview-caption">Preview</div>
            </div>
            <div class="shop-browse">
              <div class="shop-tabs" role="tablist" aria-label="Shop categories">
                ${SHOP_TABS.map(
                  (t) =>
                    `<button type="button" class="shop-tab${t.id === this.tab ? ' active' : ''}" data-tab="${t.id}" role="tab" aria-selected="${t.id === this.tab}">${t.label}</button>`,
                ).join('')}
              </div>
              <div class="shop-list" role="listbox" aria-label="Items">
                ${this.renderList()}
              </div>
              <div class="shop-detail">
                ${this.renderDetail()}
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
      btn.addEventListener('click', () => this.switchTab(btn.dataset.tab as ShopTabId));
    });
    this.panel.querySelectorAll<HTMLElement>('.shop-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        if (id) this.selectItem(id, `.shop-row[data-id="${id}"]`);
      });
    });
    document.getElementById('shop-close')?.addEventListener('click', () => this.close());
    document.getElementById('shop-buy')?.addEventListener('click', () => this.onBuy());
    document.getElementById('shop-equip')?.addEventListener('click', () => this.onEquip());
    document.getElementById('shop-unequip')?.addEventListener('click', () => this.onUnequip());
    document.getElementById('shop-arm')?.addEventListener('click', () => this.onArm());
    document.getElementById('shop-disarm')?.addEventListener('click', () => this.onDisarm());

    const tabsEl = this.panel.querySelector('.shop-tabs');
    if (tabsEl) {
      tabsEl.scrollLeft = prevTabsScroll;
      if (revealActiveTab) {
        tabsEl.querySelector('.shop-tab.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      }
    }

    if (revealActiveTab) this.revealRowInList(this.panel.querySelector<HTMLElement>('.shop-row.selected'));

    if (restore) {
      const pickFocusable = (sel: string): HTMLElement | null => {
        const el = this.panel.querySelector(sel) as HTMLElement | null;
        if (!el) return null;
        if (el instanceof HTMLButtonElement && el.disabled) return null;
        return el;
      };
      const target =
        pickFocusable(restore) ??
        pickFocusable('.shop-row.selected') ??
        (hadFocus ? pickFocusable('.shop-tab.active') : null);
      target?.focus({ preventScroll: true });
      if (target?.classList.contains('shop-row')) this.revealRowInList(target);
    }
  }

  private revealRowInList(row: HTMLElement | null): void {
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private renderList(): string {
    if (this.tab === 'upgrades') {
      const upgrades = shopUpgradeList().map((u) => {
        const lv = this.state.upgrades[u.id] ?? 0;
        const maxed = lv >= u.maxLevel;
        const cost = maxed ? 0 : u.costForLevel(lv + 1);
        const badge = maxed ? `Lv ${lv}/${u.maxLevel}` : `Lv ${lv}/${u.maxLevel} · ${formatCoinsShort(cost)}`;
        const sel = this.selectedId === u.id ? ' selected' : '';
        return `<button type="button" class="shop-row${sel}" data-id="${u.id}" role="option" aria-selected="${this.selectedId === u.id}">
          ${upgradeSwatch(u.id)}
          <span class="shop-row-text"><strong>${escapeHtml(u.name)}</strong><em>${escapeHtml(u.blurb)}</em></span>
          <span class="shop-row-badge">${badge}</span>
        </button>`;
      });
      // ICBM Strikes sits right under Island-Dodging Torpedoes.
      const at = upgrades.findIndex((h) => h.includes('data-id="island_dodging_torpedoes"'));
      upgrades.splice(at + 1, 0, this.renderIcbmRow());
      return upgrades.join('');
    }
    if (this.tab === 'boosts') {
      return BOOST_CATALOG.map((b) => {
        const count = this.state.boosts[b.id] ?? 0;
        const armed = this.state.armedBoosts.includes(b.id);
        const badge = armed ? `Armed · ×${count}` : count > 0 ? `×${count}` : `${b.price} coins`;
        const sel = this.selectedId === b.id ? ' selected' : '';
        return `<button type="button" class="shop-row${sel}${armed ? ' equipped' : ''}" data-id="${b.id}" role="option" aria-selected="${this.selectedId === b.id}">
          <span class="shop-swatch" style="background:${P.rust}"></span>
          <span class="shop-row-text"><strong>${escapeHtml(b.name)}</strong><em>${escapeHtml(b.blurb)}</em></span>
          <span class="shop-row-badge">${badge}</span>
        </button>`;
      }).join('');
    }
    return cosmeticsBySlot(this.tab).map((item) => this.renderCosmeticRow(item)).join('');
  }

  private renderIcbmRow(): string {
    const uses = icbmUsesLeft(this.state);
    const sel = this.selectedId === ICBM_PACK_ID ? ' selected' : '';
    return `<button type="button" class="shop-row${sel}" data-id="${ICBM_PACK_ID}" role="option" aria-selected="${this.selectedId === ICBM_PACK_ID}">
          <span class="shop-swatch shop-swatch-drawn">${ICBM_ICON_SVG}</span>
          <span class="shop-row-text"><strong>ICBM Strikes</strong><em>${ICBM_PACK_USES} /icbm launches per purchase.</em></span>
          <span class="shop-row-badge">${uses} left · ${formatCoinsShort(ICBM_PACK_COST)}</span>
        </button>`;
  }

  private renderIcbmDetail(): string {
    const uses = icbmUsesLeft(this.state);
    const afford = this.state.coins >= ICBM_PACK_COST;
    return `<div class="shop-item-name">ICBM Strikes</div>
        <div class="shop-item-blurb">Type /icbm in a match to open the ICBM chart, lock on to a ship and launch a strike that sinks it.</div>
        <div class="shop-item-price">${uses} ${uses === 1 ? 'use' : 'uses'} left — +${ICBM_PACK_USES} uses per purchase</div>
        <div class="shop-item-blurb">Each launch outside /god-mode uses one. /god-mode launches are unlimited and never use these.</div>
        <div class="shop-actions">
          <button type="button" class="primary-btn" id="shop-buy" ${afford ? '' : 'disabled'}>
            Buy ${ICBM_PACK_USES} uses — ${formatCoinsShort(ICBM_PACK_COST)} coins
          </button>
        </div>`;
  }

  private renderDetail(): string {
    if (!this.selectedId) return '<div class="shop-item-blurb">Pick an item.</div>';

    if (this.tab === 'upgrades' && this.selectedId === ICBM_PACK_ID) return this.renderIcbmDetail();

    if (this.tab === 'upgrades') {
      const u = getMetaUpgrade(this.selectedId);
      if (!u) return '<div class="shop-item-blurb">Pick an item.</div>';
      const lv = this.state.upgrades[u.id] ?? 0;
      const maxed = lv >= u.maxLevel;
      const cur = u.currentEffect(lv);
      const next = maxed ? null : u.nextEffect(lv);
      const cost = maxed ? 0 : u.costForLevel(lv + 1);
      return `<div class="shop-item-name">${escapeHtml(u.name)}</div>
        <div class="shop-item-blurb">${escapeHtml(u.blurb)}</div>
        <div class="shop-item-price">Level ${lv} / ${u.maxLevel}${cur ? ` — ${escapeHtml(cur)}` : ''}</div>
        ${next ? `<div class="shop-item-blurb">Next: ${escapeHtml(next)}</div>` : '<div class="shop-item-blurb">Max level.</div>'}
        <div class="shop-actions">
          <button type="button" class="primary-btn" id="shop-buy" ${maxed || this.state.coins < cost ? 'disabled' : ''}>
            ${maxed ? 'Maxed' : `Buy level ${lv + 1} — ${formatCoinsShort(cost)} coins`}
          </button>
        </div>`;
    }

    if (this.tab === 'boosts') {
      const b = getBoost(this.selectedId);
      if (!b) return '<div class="shop-item-blurb">Pick an item.</div>';
      const count = this.state.boosts[b.id] ?? 0;
      const armed = this.state.armedBoosts.includes(b.id);
      const full = count >= b.maxStack;
      return `<div class="shop-item-name">${escapeHtml(b.name)}</div>
        <div class="shop-item-blurb">${escapeHtml(b.blurb)}</div>
        <div class="shop-item-price">Owned ×${count} / ${b.maxStack}${armed ? ' · Armed for next run' : ''}</div>
        <div class="shop-actions">
          <button type="button" class="primary-btn" id="shop-buy" ${full || this.state.coins < b.price ? 'disabled' : ''}>
            ${full ? 'Full' : `Buy — ${b.price} coins`}
          </button>
          ${
            count > 0
              ? armed
                ? `<button type="button" class="ghost-btn" id="shop-disarm">Disarm</button>`
                : `<button type="button" class="ghost-btn" id="shop-arm">Arm for next run</button>`
              : ''
          }
        </div>`;
    }

    const selected = cosmeticsBySlot(this.tab).find((i) => i.id === this.selectedId) ?? null;
    if (!selected) return '<div class="shop-item-blurb">Pick an item.</div>';
    const owned = this.state.owned.includes(selected.id) || isDefaultCosmetic(selected.id);
    const equipped = isEquippedCosmetic(this.state, selected);
    const isFreeDefault = isDefaultCosmetic(selected.id) || selected.price <= 0;
    return `<div class="shop-item-name">${escapeHtml(selected.name)}</div>
      <div class="shop-item-blurb">${escapeHtml(selected.blurb)}</div>
      <div class="shop-item-price">${isFreeDefault ? 'Free · Default' : `${selected.price} coins`}</div>
      <div class="shop-actions">
        ${
          owned || isFreeDefault
            ? `<button type="button" class="primary-btn" id="shop-equip" ${equipped ? 'disabled' : ''}>${equipped ? 'Equipped' : 'Equip'}</button>
               <button type="button" class="ghost-btn" id="shop-unequip" ${equipped && !isFreeDefault ? '' : 'disabled'}>Unequip</button>`
            : `<button type="button" class="primary-btn" id="shop-buy" ${this.state.coins >= selected.price ? '' : 'disabled'}>Buy — ${selected.price} coins</button>`
        }
      </div>`;
  }

  private onBuy(): void {
    if (!this.selectedId) return;
    this.refreshFromStorage();
    let nextFocus = '#shop-buy';
    if (this.tab === 'upgrades' && this.selectedId === ICBM_PACK_ID) {
      const res = buyIcbmPack(this.state);
      this.state = res.state;
    } else if (this.tab === 'upgrades') {
      const res = buyMetaUpgrade(this.state, this.selectedId as MetaUpgradeId);
      this.state = res.state;
    } else if (this.tab === 'boosts') {
      const res = buyBoost(this.state, this.selectedId as BoostId);
      this.state = res.state;
    } else {
      const res = buyCosmetic(this.state, this.selectedId);
      this.state = res.state;
      if (res.ok) nextFocus = '#shop-unequip';
    }
    this.onChange?.(this.state);
    this.render(nextFocus);
    this.startPreview();
  }

  private onEquip(): void {
    if (!this.selectedId || !isCosmeticTab(this.tab)) return;
    this.refreshFromStorage();
    this.state = equipCosmetic(this.state, this.selectedId, this.tab);
    this.tryOnId = null;
    this.onChange?.(this.state);
    this.render('#shop-unequip');
    this.startPreview();
  }

  private onUnequip(): void {
    if (!isCosmeticTab(this.tab)) return;
    this.refreshFromStorage();
    this.state = equipCosmetic(this.state, null, this.tab);
    this.tryOnId = null;
    this.onChange?.(this.state);
    this.render('#shop-equip');
    this.startPreview();
  }

  private onArm(): void {
    if (!this.selectedId || this.tab !== 'boosts') return;
    this.refreshFromStorage();
    this.state = armBoost(this.state, this.selectedId as BoostId);
    this.onChange?.(this.state);
    this.render('#shop-disarm');
  }

  private onDisarm(): void {
    if (!this.selectedId || this.tab !== 'boosts') return;
    this.refreshFromStorage();
    this.state = disarmBoost(this.state, this.selectedId as BoostId);
    this.onChange?.(this.state);
    this.render('#shop-arm');
  }

  private onKey(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.classList.contains('shop-tab')) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const idx = SHOP_TABS.findIndex((t) => t.id === this.tab);
      const step = e.key === 'ArrowRight' ? 1 : -1;
      const next = SHOP_TABS[(idx + step + SHOP_TABS.length) % SHOP_TABS.length]!.id;
      this.switchTab(next);
      return;
    }
    if (target.classList.contains('shop-row')) {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const items = this.listIds();
      const idx = items.findIndex((i) => i === this.selectedId);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const next = items[Math.min(items.length - 1, Math.max(0, idx + step))];
      if (next) this.selectItem(next, `.shop-row[data-id="${next}"]`);
    }
  }

  private switchTab(tab: ShopTabId): void {
    this.tab = tab;
    this.selectedId = this.defaultSelectionForTab(tab);
    this.tryOnId = null;
    this.render(`.shop-tab[data-tab="${tab}"]`, true);
    this.startPreview();
  }

  private selectItem(id: string, focusSelector: string): void {
    this.selectedId = id;
    this.tryOnId = isCosmeticTab(this.tab) ? id : null;
    this.render(focusSelector);
    this.startPreview();
  }

  private renderCosmeticRow(item: CosmeticItem): string {
    const owned = this.state.owned.includes(item.id) || isDefaultCosmetic(item.id);
    const equipped = isEquippedCosmetic(this.state, item);
    const sel = this.selectedId === item.id ? ' selected' : '';
    const badge = equipped
      ? 'Equipped'
      : isDefaultCosmetic(item.id) || item.price <= 0
        ? 'Free'
        : owned
          ? 'Owned'
          : `${item.price} coins`;
    const badgeClass = equipped ? 'shop-row-badge tag-equipped' : 'shop-row-badge';
    return `<button type="button" class="shop-row${sel}${owned ? ' owned' : ''}${equipped ? ' equipped' : ''}" data-id="${item.id}" role="option" aria-selected="${this.selectedId === item.id}">
      <span class="shop-swatch" data-slot="${item.slot}" style="${swatchStyle(item)}"></span>
      <span class="shop-row-text"><strong>${escapeHtml(item.name)}</strong><em>${escapeHtml(item.blurb)}</em></span>
      <span class="${badgeClass}">${badge}</span>
    </button>`;
  }

  private startPreview(): void {
    this.stopPreview();
    const tick = () => {
      this.drawPreview();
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

    const sea = ctx.createLinearGradient(0, 0, 0, h);
    sea.addColorStop(0, P.seaMid);
    sea.addColorStop(1, P.seaDeep);
    ctx.fillStyle = sea;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = P.ink;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);

    ctx.strokeStyle = P.currentTint;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(10, h * 0.62);
    ctx.quadraticCurveTo(w * 0.5, h * 0.5, w - 10, h * 0.68);
    ctx.stroke();
    ctx.globalAlpha = 1;

    const previewEquip = { ...this.state.equipped };
    if (this.tryOnId && isCosmeticTab(this.tab)) {
      const item = cosmeticsBySlot(this.tab).find((i) => i.id === this.tryOnId);
      if (item) previewEquip[item.slot] = item.id;
    }
    const resolved = resolveCosmetics(previewEquip);

    const t = performance.now() / 1000;
    const sway = this.reducedMotion ? 0 : PREVIEW_SWAY_AMP * Math.sin(t * PREVIEW_SWAY_SPEED);
    const angVel = this.reducedMotion ? 0 : PREVIEW_SWAY_AMP * PREVIEW_SWAY_SPEED * Math.cos(t * PREVIEW_SWAY_SPEED);
    const a = PREVIEW_HEADING + sway;
    const ship = makePreviewShip(previewEquip, a, angVel);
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
    drawShip(ctx, ship, t, -0.4, this.reducedMotion, true, true, 0);
    ctx.restore();
  }
}

/** Matches the sim's spawn heading so the preview sails like a fresh ship. */
const PREVIEW_HEADING = -0.22;
const PREVIEW_SWAY_AMP = 0.1;
const PREVIEW_SWAY_SPEED = 0.9;

function makePreviewShip(cosmetics: CosmeticsSave['equipped'], angle: number, angVel: number): ShipState {
  return {
    id: -1,
    name: 'Preview',
    isBot: false,
    x: 0,
    y: 0,
    vx: 40,
    vy: 0,
    angle,
    angVel,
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
    heel: Math.max(-0.75, Math.min(0.75, angVel * 0.32)),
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
    shopHullFlat: 0,
    shopReloadMult: 1,
    shopSpeedMult: 1,
    shopTorpBonus: 0,
  };
}

function focusSelectorOf(el: HTMLElement | null): string | null {
  if (!el) return null;
  if (el.id) return `#${el.id}`;
  if (el.classList.contains('shop-row') && el.dataset.id) return `.shop-row[data-id="${el.dataset.id}"]`;
  if (el.classList.contains('shop-tab') && el.dataset.tab) return `.shop-tab[data-tab="${el.dataset.tab}"]`;
  return null;
}

function swatchStyle(item: CosmeticItem): string {
  const c =
    item.hull ||
    item.flagColor ||
    item.trailTint ||
    item.sailTint ||
    item.figureheadTint ||
    (item.figurehead && item.figurehead !== 'none' ? P.mustard : P.paper);
  return `background:${c}`;
}

/** Hand-inked torpedo with brass fins and a dashed lock arc, for the Heat-Seeking Torpedoes row. */
const HOMING_ICON_SVG = `<svg class="shop-swatch-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <path d="M2.5 21c4.5.2 8.5-1.8 11-5" fill="none" stroke="${P.bronze}" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2.4 2"/>
  <g transform="rotate(-38 13 11)">
    <path d="M6.5 8.2 3.2 5.2 4 9.4Z" fill="${P.mustard}" stroke="${P.ink}" stroke-width="1" stroke-linejoin="round"/>
    <path d="M6.5 13.8 3.2 16.8 4 12.6Z" fill="${P.mustard}" stroke="${P.ink}" stroke-width="1" stroke-linejoin="round"/>
    <path d="M4.5 8h12.5c3 0 5.2 1.3 6.3 3-1.1 1.7-3.3 3-6.3 3H4.5Z" fill="${P.ironDark}" stroke="${P.ink}" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M19.2 8.5c1.8.4 3.1 1.3 4.1 2.5-1 1.2-2.3 2.1-4.1 2.5Z" fill="${P.rust}" stroke="${P.ink}" stroke-width="1" stroke-linejoin="round"/>
    <path d="M5 11h12" stroke="${P.mustardLight}" stroke-width="1" stroke-linecap="round" opacity="0.85"/>
  </g>
</svg>`;

/** Hand-inked torpedo bending around a little island, for the Island-Dodging Torpedoes row. */
const ISLAND_DODGE_ICON_SVG = `<svg class="shop-swatch-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <path d="M5.4 19.3c-1.3-.3-1.8-1.9-.9-3 .8-1 2.3-1 3.3-1.8 1.3-1 3.3-1.3 4.8-.4 1.2.8 1.4 2 2.6 2.6 1.6.8 1.7 2.3.4 3-1.8 1-7 1.1-10.2-.4Z" fill="${P.sand}" stroke="${P.ink}" stroke-width="1.1" stroke-linejoin="round"/>
  <path d="M9.4 16.2c.3-1.2 1.6-1.7 2.5-1 .6.5.4 1.3 1.1 1.7-1 .6-2.7.5-3.6-.7Z" fill="${P.grass}" stroke="${P.ink}" stroke-width=".8" stroke-linejoin="round"/>
  <path d="M2.2 20.6C.9 14.4 4.4 8.6 11.4 7.7" fill="none" stroke="${P.bronze}" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="2.3 1.9"/>
  <g transform="translate(17.6 8.4) rotate(14)">
    <path d="M-5.2-1.9-7.8-4.2-7.2-.8Z M-5.2 1.9-7.8 4.2-7.2.8Z" fill="${P.mustard}" stroke="${P.ink}" stroke-width=".9" stroke-linejoin="round"/>
    <path d="M-5.8-1.8h7.6c1.8 0 3.1.8 3.8 1.8-.7 1-2 1.8-3.8 1.8h-7.6Z" fill="${P.ironDark}" stroke="${P.ink}" stroke-width="1" stroke-linejoin="round"/>
    <path d="M2.6-1.3c1 .2 1.7.7 2.3 1.3-.6.6-1.3 1.1-2.3 1.3Z" fill="${P.rust}" stroke="${P.ink}" stroke-width=".8" stroke-linejoin="round"/>
  </g>
</svg>`;

/** Shop row id for the repeatable ICBM Strikes pack (not a MetaUpgradeId: it is a stock of uses, not a level). */
const ICBM_PACK_ID = 'icbm_strikes';

function shopUpgradeIds(): string[] {
  const ids: string[] = shopUpgradeList().map((u) => u.id);
  const at = ids.indexOf('island_dodging_torpedoes');
  ids.splice(at + 1, 0, ICBM_PACK_ID);
  return ids;
}

/** Hand-inked rocket diving onto a small inked target ring, for the ICBM Strikes row. */
const ICBM_ICON_SVG = `<svg class="shop-swatch-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <ellipse cx="16.6" cy="18.2" rx="5.2" ry="2.6" fill="none" stroke="${P.rust}" stroke-width="1.3" stroke-dasharray="2.2 1.6"/>
  <path d="M16.6 16.6v3.2M13.6 18.2h6" stroke="${P.rustDark}" stroke-width="1" stroke-linecap="round"/>
  <path d="M3 6.5c2.2.4 3.8 1.2 5 2.4M2.2 10.4c1.8.1 3.2.6 4.4 1.5" fill="none" stroke="${P.bronze}" stroke-width="1.2" stroke-linecap="round" stroke-dasharray="2 1.8"/>
  <g transform="rotate(42 11 10)">
    <path d="M8.4 6.2 6 3.4l-.4 4.2Z M13.6 6.2 16 3.4l.4 4.2Z" fill="${P.mustard}" stroke="${P.ink}" stroke-width=".9" stroke-linejoin="round"/>
    <path d="M8.6 15.2V7.4c0-2.6 1-4.6 2.4-5.8 1.4 1.2 2.4 3.2 2.4 5.8v7.8Z" fill="${P.ironDark}" stroke="${P.ink}" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M8.6 7.2c.6-2.4 1.5-4.2 2.4-5.6.9 1.4 1.8 3.2 2.4 5.6Z" fill="${P.rust}" stroke="${P.ink}" stroke-width=".9" stroke-linejoin="round"/>
    <path d="M9.4 15.2h3.2l-.6 2.2h-2Z" fill="${P.mustard}" stroke="${P.ink}" stroke-width=".8" stroke-linejoin="round"/>
  </g>
</svg>`;

function upgradeSwatch(id: MetaUpgradeId): string {
  if (id === 'island_dodging_torpedoes') return `<span class="shop-swatch shop-swatch-drawn">${ISLAND_DODGE_ICON_SVG}</span>`;
  if (id === 'homing_torpedoes') return `<span class="shop-swatch shop-swatch-drawn">${HOMING_ICON_SVG}</span>`;
  return `<span class="shop-swatch" style="background:${P.mustard}"></span>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
