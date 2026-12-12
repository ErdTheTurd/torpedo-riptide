import { TUTORIAL_KEY } from '../game/constants';
import { botDisplayParts } from '../game/names';
import {
  ABILITY_NAMES,
  computeStats,
  shipClassTitle,
} from '../game/shipStats';
import { upgradeNoticeText } from '../game/sim';
import { formatChallengeProgress, type MatchChallenges } from '../game/challenges';
import type { ShipState, WorldState } from '../game/types';
import type { ResolvedQuality } from '../render/quality';
import { leaderboardEntries } from '../render/renderer';
import { GAME_TITLE_VERSIONED } from '../version';

const SETTINGS_ICON_SVG = `
<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
  <circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
  <circle cx="10" cy="10" r="2.2" fill="currentColor"/>
  <path d="M10 1.2v3M10 15.8v3M1.2 10h3M15.8 10h3M3.8 3.8l2.1 2.1M14.1 14.1l2.1 2.1M16.2 3.8l-2.1 2.1M5.9 14.1l-2.1 2.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>
`;

const TUTORIAL_STEPS = [
  'Riptide currents speed you up. The compass shows wind direction.',
  'Hold Q or E (or PORT / STBD) to charge a broadside.',
  'Space or F fires a torpedo. Hits from behind do more damage.',
  'At Tier 2 you get a random ship line and unlock the R / Shift ability.',
];

export class Hud {
  root: HTMLElement;
  private lb: HTMLElement;
  private bars: HTMLElement;
  private fpsRow: HTMLElement;
  private fpsText: HTMLElement;
  private settingsBtn: HTMLButtonElement;
  private feedEl: HTMLElement;
  private bannerEl: HTMLElement;
  private toastEl: HTMLElement;
  private tutEl: HTMLElement;
  /** Match Challenges pill (tap to open the drawer). */
  private chalEl: HTMLElement;
  private chalPill: HTMLButtonElement;
  private chalDrawer: HTMLElement;
  private challenges: MatchChallenges | null = null;
  private chalOpen = false;

  private onSettingsOpen: (() => void) | null = null;

  private lbExpanded = false;
  private lastLbRender = 0;
  private lastFeedKey = '';
  private lastBannerId = -1;
  private toastTimer = 0;
  private toastWallTimer = 0;
  private upgradeToastQueue: string[] = [];
  private tutElapsed = 0;
  private tutActive = false;

  // Cached bar DOM nodes
  private hullFill!: HTMLElement;
  private portFill!: HTMLElement;
  private starFill!: HTMLElement;
  private torpPipsEl!: HTMLElement;
  private abilityBlock!: HTMLElement;
  private abilityLabel!: HTMLElement;
  private abilityFill!: HTMLElement;
  private metaEl!: HTMLElement;
  private buffRow!: HTMLElement;
  private onlineChip: HTMLElement;
  private godChip: HTMLElement;
  private angelChip: HTMLElement;
  private friendlyChip: HTMLElement;
  private ghostChip: HTMLElement;
  private cmdChips!: HTMLElement;
  private cmdBtn: HTMLButtonElement;
  private icbmBtn: HTMLButtonElement;
  private autoBtn: HTMLButtonElement;
  private onAutoDrive: (() => void) | null = null;
  private onCommandOpen: (() => void) | null = null;
  private onIcbmOpen: (() => void) | null = null;

  /** Last values written to the DOM, so unchanged frames cost no style/layout work. */
  private domCache = new WeakMap<Element, Map<string, string>>();
  private compactScreen = false;
  private lastFpsTextAt = 0;
  private lastLbHtml = '';
  private torpBtn: HTMLElement | null = null;
  private abilBtn: HTMLElement | null = null;
  private portBtn: HTMLElement | null = null;
  private starBtn: HTMLElement | null = null;

  constructor(root: HTMLElement) {
    this.root = root;

    this.lb = document.createElement('div');
    this.lb.className = 'hud-leaderboard chart-panel';
    this.lb.setAttribute('role', 'button');
    this.lb.setAttribute('aria-label', 'Toggle leaderboard size');
    this.lb.addEventListener('click', () => {
      if (this.isCompactScreen()) {
        this.lbExpanded = !this.lbExpanded;
        this.lastLbRender = 0;
      }
    });

    this.bars = document.createElement('div');
    this.bars.className = 'hud-bars chart-panel';
    this.bars.innerHTML = `
      <div class="bar-top">
        <span class="bar-label">Hull</span>
        <span class="hud-meta"></span>
      </div>
      <div class="bar-track hull-track"><div class="bar-fill hull"></div></div>
      <div class="bar-row">
        <div class="bar-mini"><span>Port</span><div class="bar-track"><div class="bar-fill reload" data-bar="port"></div></div></div>
        <div class="bar-mini"><span>Stbd</span><div class="bar-track"><div class="bar-fill reload" data-bar="star"></div></div></div>
        <div class="bar-mini"><span>Torpedoes</span><div class="torp-pips" data-pips></div></div>
      </div>
      <div class="ability-strip hidden" data-ability>
        <span class="ability-name"></span>
        <div class="bar-track"><div class="bar-fill ability-fill"></div></div>
      </div>
      <div class="buff-row"></div>
    `;
    this.hullFill = this.bars.querySelector('.bar-fill.hull') as HTMLElement;
    this.portFill = this.bars.querySelector('[data-bar="port"]') as HTMLElement;
    this.starFill = this.bars.querySelector('[data-bar="star"]') as HTMLElement;
    this.torpPipsEl = this.bars.querySelector('[data-pips]') as HTMLElement;
    this.abilityBlock = this.bars.querySelector('[data-ability]') as HTMLElement;
    this.abilityLabel = this.bars.querySelector('.ability-name') as HTMLElement;
    this.abilityFill = this.bars.querySelector('.ability-fill') as HTMLElement;
    this.metaEl = this.bars.querySelector('.hud-meta') as HTMLElement;
    this.buffRow = this.bars.querySelector('.buff-row') as HTMLElement;

    this.fpsRow = document.createElement('div');
    this.fpsRow.className = 'hud-top-left';
    this.settingsBtn = document.createElement('button');
    this.settingsBtn.type = 'button';
    this.settingsBtn.className = 'hud-settings-btn';
    this.settingsBtn.title = 'Pause (Esc)';
    this.settingsBtn.innerHTML = `${SETTINGS_ICON_SVG}<span class="settings-txt">Pause</span>`;
    this.settingsBtn.addEventListener('click', () => this.onSettingsOpen?.());
    this.fpsText = document.createElement('span');
    this.fpsText.className = 'hud-fps';
    this.onlineChip = document.createElement('div');
    this.onlineChip.className = 'online-chip chart-panel hidden';
    this.onlineChip.setAttribute('aria-live', 'polite');
    this.cmdBtn = document.createElement('button');
    this.cmdBtn.type = 'button';
    this.cmdBtn.className = 'hud-cmd-btn';
    this.cmdBtn.textContent = '/';
    this.cmdBtn.title = 'Commands (/)';
    this.cmdBtn.setAttribute('aria-label', 'Open command bar');
    this.cmdBtn.addEventListener('click', () => this.onCommandOpen?.());
    this.icbmBtn = document.createElement('button');
    this.icbmBtn.type = 'button';
    this.icbmBtn.className = 'hud-icbm-btn hidden';
    this.icbmBtn.textContent = 'ICBM';
    this.icbmBtn.title = 'Fire an ICBM at any ship';
    this.icbmBtn.setAttribute('aria-label', 'Open ICBM target chart');
    this.icbmBtn.addEventListener('click', () => this.onIcbmOpen?.());
    this.autoBtn = document.createElement('button');
    this.autoBtn.type = 'button';
    this.autoBtn.className = 'hud-auto-btn hidden';
    this.autoBtn.textContent = 'Auto Drive';
    this.autoBtn.title = 'Let the ship hunt and sink enemies on its own';
    this.autoBtn.setAttribute('aria-label', 'Toggle Auto Drive');
    this.autoBtn.setAttribute('aria-pressed', 'false');
    this.autoBtn.addEventListener('click', () => this.onAutoDrive?.());
    this.godChip = document.createElement('div');
    this.godChip.className = 'god-chip hidden';
    this.godChip.textContent = 'God mode';
    this.angelChip = document.createElement('div');
    this.angelChip.className = 'angel-chip hidden';
    this.angelChip.textContent = 'Angel';
    this.angelChip.title = 'Tougher hull, swifter sails, heavier guns (/angel)';
    this.friendlyChip = document.createElement('div');
    this.friendlyChip.className = 'friendly-chip hidden';
    this.friendlyChip.textContent = 'Friendly';
    this.friendlyChip.title = 'You cannot hurt your teammates (/friendly)';
    this.ghostChip = document.createElement('div');
    this.ghostChip.className = 'ghost-chip hidden';
    this.ghostChip.textContent = 'Ghost';
    this.ghostChip.title = 'You sail through islands and ships (/ghost)';
    this.cmdChips = document.createElement('div');
    this.cmdChips.className = 'cmd-chips hidden';
    this.fpsRow.append(this.settingsBtn, this.cmdBtn, this.icbmBtn, this.autoBtn, this.godChip, this.angelChip, this.friendlyChip, this.ghostChip, this.cmdChips, this.onlineChip, this.fpsText);

    this.feedEl = document.createElement('div');
    this.feedEl.className = 'sink-feed';

    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'callout-banner hidden';

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'quality-toast chart-panel hidden';

    this.tutEl = document.createElement('div');
    this.tutEl.className = 'tutorial-tip chart-panel hidden';

    this.chalEl = document.createElement('div');
    this.chalEl.className = 'chal-hud hidden';
    this.chalPill = document.createElement('button');
    this.chalPill.type = 'button';
    this.chalPill.className = 'chal-pill chart-panel';
    this.chalPill.setAttribute('aria-expanded', 'false');
    this.chalPill.setAttribute('aria-label', 'Match Challenges');
    this.chalPill.addEventListener('click', () => {
      this.chalOpen = !this.chalOpen;
      this.renderChallenges(true);
    });
    this.chalDrawer = document.createElement('div');
    this.chalDrawer.className = 'chal-drawer chart-panel hidden';
    this.chalDrawer.setAttribute('role', 'status');
    this.chalEl.append(this.chalPill, this.chalDrawer);

    this.refreshCompact();
    window.addEventListener('resize', this.refreshCompact);
    window.matchMedia('(pointer: coarse)').addEventListener?.('change', this.refreshCompact);

    root.append(
      this.lb,
      this.bars,
      this.fpsRow,
      this.feedEl,
      this.bannerEl,
      this.toastEl,
      this.tutEl,
      this.chalEl,
    );
    this.hide();
  }

  private isCompactScreen(): boolean {
    return this.compactScreen;
  }

  private refreshCompact = (): void => {
    this.compactScreen = window.innerWidth <= 760 || window.matchMedia('(pointer: coarse)').matches;
  };

  /** Write only when the value changed (text, html, style props, CSS vars). */
  private put(el: Element | null, key: string, value: string): boolean {
    if (!el) return false;
    let m = this.domCache.get(el);
    if (!m) {
      m = new Map();
      this.domCache.set(el, m);
    }
    if (m.get(key) === value) return false;
    m.set(key, value);
    const h = el as HTMLElement;
    if (key === 'text') h.textContent = value;
    else if (key === 'html') h.innerHTML = value;
    else if (key.startsWith('--')) h.style.setProperty(key, value);
    else (h.style as unknown as Record<string, string>)[key] = value;
    return true;
  }

  private toggle(el: Element | null, cls: string, on: boolean): void {
    if (!el) return;
    if (this.put(el, `cls:${cls}`, on ? '1' : '0')) el.classList.toggle(cls, on);
  }

  setCommandHandler(fn: () => void): void {
    this.onCommandOpen = fn;
  }

  private godBadgeOn = false;
  private icbmUsesShown = 0;

  setGodBadge(on: boolean): void {
    this.godBadgeOn = on;
    this.godChip.classList.toggle('hidden', !on);
    this.refreshIcbmBtn();
    this.autoBtn.classList.toggle('hidden', !on);
    if (!on) this.setAutoDriveActive(false);
  }

  /** Bought ICBM uses left: the ICBM button also shows (with the count) when some remain outside god mode. */
  setIcbmUses(n: number): void {
    this.icbmUsesShown = Math.max(0, Math.floor(n));
    this.refreshIcbmBtn();
  }

  private refreshIcbmBtn(): void {
    const bought = !this.godBadgeOn && this.icbmUsesShown > 0;
    // The ICBM button exists while god mode is on, or while bought ICBM uses remain.
    this.icbmBtn.classList.toggle('hidden', !this.godBadgeOn && !bought);
    const text = bought ? 'ICBM ' + this.icbmUsesShown : 'ICBM';
    if (this.icbmBtn.textContent !== text) this.icbmBtn.textContent = text;
  }

  setAngelBadge(on: boolean): void {
    this.angelChip.classList.toggle('hidden', !on);
  }

  setAutoDriveHandler(fn: () => void): void {
    this.onAutoDrive = fn;
  }

  setAutoDriveActive(on: boolean): void {
    this.autoBtn.classList.toggle('active', on);
    this.autoBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.autoBtn.textContent = on ? 'Auto Drive: ON' : 'Auto Drive';
  }

  /** Small inked chips for /magnet, /fleet and /cannon while they are on. */
  setCommandChips(magnet: boolean, fleet: boolean, cannons: number): void {
    const parts: string[] = [];
    if (magnet) parts.push('Magnet');
    if (fleet) parts.push('Fleet');
    if (cannons > 0) parts.push('Cannons ' + cannons);
    const html = parts.map((p) => '<span class="friendly-chip cmd-chip">' + p + '</span>').join('');
    if (this.cmdChips.innerHTML !== html) this.cmdChips.innerHTML = html;
    this.cmdChips.classList.toggle('hidden', parts.length === 0);
  }

  setFriendlyBadge(on: boolean): void {
    this.friendlyChip.classList.toggle('hidden', !on);
  }

  setGhostBadge(on: boolean): void {
    this.ghostChip.classList.toggle('hidden', !on);
  }

  setIcbmHandler(fn: () => void): void {
    this.onIcbmOpen = fn;
  }



  setSettingsHandler(fn: () => void): void {
    this.onSettingsOpen = fn;
  }

  /** Toasts that arrive while another is fresh wait their turn (a Kraken bounty and a challenge can land together). */
  private toastQueue: string[] = [];
  private toastShownAt = 0;
  private toastFlushTimer = 0;

  showToast(msg: string): void {
    const now = performance.now();
    const fresh = !this.toastEl.classList.contains('hidden') && now - this.toastShownAt < 1700;
    if (fresh || this.toastQueue.length) {
      this.toastQueue.push(msg);
      if (!this.toastFlushTimer) {
        const wait = Math.max(120, 1700 - (now - this.toastShownAt));
        this.toastFlushTimer = window.setTimeout(() => this.flushToast(), wait);
      }
      return;
    }
    this.displayToast(msg);
  }

  private flushToast(): void {
    this.toastFlushTimer = 0;
    const next = this.toastQueue.shift();
    if (next === undefined) return;
    this.displayToast(next);
    if (this.toastQueue.length) this.toastFlushTimer = window.setTimeout(() => this.flushToast(), 1700);
  }

  private displayToast(msg: string): void {
    this.toastShownAt = performance.now();
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    this.toastTimer = 4.2;
    // Wall-clock fallback so toasts also clear on menus, where hud.render does not tick.
    window.clearTimeout(this.toastWallTimer);
    this.toastWallTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
      this.toastTimer = 0;
    }, 4200);
  }

  setOnlineTag(players: number | null): void {
    if (players == null || players <= 0) {
      this.toggle(this.onlineChip, 'hidden', true);
      this.put(this.onlineChip, 'text', '');
      return;
    }
    this.toggle(this.onlineChip, 'hidden', false);
    this.put(this.onlineChip, 'text', `Online · ${players} player${players === 1 ? '' : 's'}`);
  }

  startTutorialIfNeeded(): void {
    if (localStorage.getItem(TUTORIAL_KEY) === '1') {
      this.tutActive = false;
      this.tutEl.classList.add('hidden');
      return;
    }
    this.tutActive = true;
    this.tutElapsed = 0;
    this.renderTutorial(0);
  }

  dismissTutorial(): void {
    this.tutActive = false;
    localStorage.setItem(TUTORIAL_KEY, '1');
    this.tutEl.classList.add('hidden');
  }

  private renderTutorial(stepIdx: number): void {
    const txt = TUTORIAL_STEPS[stepIdx];
    if (!txt) {
      this.dismissTutorial();
      return;
    }
    this.tutEl.classList.remove('hidden');
    this.tutEl.innerHTML = `
      <span class="tut-step">${stepIdx + 1}/${TUTORIAL_STEPS.length}</span>
      <span class="tut-text">${txt}</span>
      <button type="button" class="tut-skip" aria-label="Dismiss tip">Skip</button>
    `;
    this.tutEl.querySelector('.tut-skip')?.addEventListener('click', () => this.dismissTutorial());
  }

  /** Hands the HUD this match's challenges (null clears the pill). */
  setChallenges(m: MatchChallenges | null): void {
    this.challenges = m;
    this.chalOpen = false;
    this.renderChallenges(true);
  }

  private renderChallenges(force = false): void {
    const m = this.challenges;
    this.chalEl.classList.toggle('hidden', !m || !m.list.length);
    if (!m) return;
    this.put(this.chalPill, 'text', `Challenges ${m.doneCount}/${m.list.length}`);
    this.chalPill.setAttribute('aria-expanded', this.chalOpen ? 'true' : 'false');
    this.chalDrawer.classList.toggle('hidden', !this.chalOpen);
    if (!this.chalOpen && !force) return;
    const rows = m.list
      .map(
        (c) =>
          `<div class="chal-row${c.done ? ' done' : ''}"><span class="chal-box" aria-hidden="true"></span><span class="chal-text">${c.def.text}</span><span class="chal-prog">${c.done ? '+' + c.def.coins : formatChallengeProgress(c)}</span></div>`,
      )
      .join('');
    this.put(this.chalDrawer, 'html', rows);
  }

  show(): void {
    this.lb.classList.remove('hidden');
    this.chalEl.classList.toggle('hidden', !this.challenges);
    this.bars.classList.remove('hidden');
    this.fpsRow.classList.remove('hidden');
    this.feedEl.classList.remove('hidden');
    this.lastLbRender = 0;
    this.upgradeToastQueue.length = 0;
  }

  hide(): void {
    this.lb.classList.add('hidden');
    this.bars.classList.add('hidden');
    this.fpsRow.classList.add('hidden');
    this.feedEl.classList.add('hidden');
    this.chalEl.classList.add('hidden');
    this.toastQueue.length = 0;
    window.clearTimeout(this.toastFlushTimer);
    this.toastFlushTimer = 0;
    this.bannerEl.classList.add('hidden');
    this.tutEl.classList.add('hidden');
    this.lastBannerId = -1;
  }

  render(world: WorldState, fps: number, dt: number, qualityEff: ResolvedQuality): void {
    const player = world.ships.find((s) => s.id === world.playerId);
    const now = performance.now();

    if (this.challenges) this.renderChallenges();

    // Auto-quality toast timer
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.add('hidden');
    }

    // First-run tooltip tutorial (~18s total, 4.5s per step)
    if (this.tutActive) {
      const prevStep = Math.floor(this.tutElapsed / 4.5);
      this.tutElapsed += dt;
      const nextStep = Math.floor(this.tutElapsed / 4.5);
      if (nextStep !== prevStep) {
        this.renderTutorial(nextStep);
      }
    }

    // Leaderboard (throttled every 180ms)
    if (now - this.lastLbRender > 180) {
      this.lastLbRender = now;
      const compact = this.isCompactScreen();
      const collapsed = compact && !this.lbExpanded;
      const allRanked = leaderboardEntries(world, 40);
      const topN = collapsed ? 3 : 8;
      const shown = allRanked.slice(0, topN);
      const playerRank = allRanked.findIndex((s) => s.id === world.playerId);
      const selfInShown = playerRank >= 0 && playerRank < topN;
      const appendSelf = !selfInShown && playerRank >= 0 ? allRanked[playerRank] : null;

      // Keep the challenges pill clear of the Hull panel on small screens (the panel grows with buff chips).
      this.chalEl.style.top = compact ? Math.round(this.bars.getBoundingClientRect().bottom + 6) + 'px' : '';
      this.toggle(this.lb, 'compact', compact);
      this.toggle(this.lb, 'expanded', compact && this.lbExpanded);
      const toggleHint = compact ? `<span class="lb-toggle">${this.lbExpanded ? '▴' : '▾'}</span>` : '';

      let rows = shown.map((s, i) => renderRow(s, i + 1, world.playerId, compact)).join('');
      const shownIds = new Set(shown.map((s) => s.id));
      if (appendSelf) shownIds.add(appendSelf.id);
      const hiddenHumans = humansOutsideBoard(world, shownIds, allRanked);
      if (appendSelf || hiddenHumans.length) {
        rows += '<div class="lb-sep"></div>';
      }
      if (appendSelf) {
        rows += renderRow(appendSelf, playerRank + 1, world.playerId, compact);
      }
      for (const h of hiddenHumans) {
        const rank = allRanked.findIndex((s) => s.id === h.id);
        rows += renderRow(h, rank >= 0 ? rank + 1 : 0, world.playerId, compact);
      }
      const lbHtml = `<div class="lb-title"><span>Rankings</span>${toggleHint}</div>${rows}`;
      if (lbHtml !== this.lastLbHtml) {
        this.lastLbHtml = lbHtml;
        this.lb.innerHTML = lbHtml;
      }
    }

    // Player bars, torpedo pips, ability bar & touch button reload indicators
    if (player) {
      const stats = computeStats(player);
      const hullPct = Math.max(0, Math.min(1, player.hull / Math.max(1, player.maxHull)));
      const portPct =
        player.portCharge > 0
          ? player.portCharge
          : Math.max(0, Math.min(1, 1 - player.portReload / Math.max(0.01, player.reloadMax)));
      const starPct =
        player.starCharge > 0
          ? player.starCharge
          : Math.max(0, Math.min(1, 1 - player.starReload / Math.max(0.01, player.reloadMax)));

      this.put(this.hullFill, 'width', `${(hullPct * 100).toFixed(1)}%`);
      this.put(this.portFill, 'width', `${(portPct * 100).toFixed(1)}%`);
      this.toggle(this.portFill, 'charging', player.portCharge > 0);
      this.put(this.starFill, 'width', `${(starPct * 100).toFixed(1)}%`);
      this.toggle(this.starFill, 'charging', player.starCharge > 0);

      const cls = shipClassTitle(player.tier, player.path);
      this.put(this.metaEl, 'text', `${cls} · ${Math.floor(player.score)} pts`);

      // Torpedo pips (filled = ready, partial = regenerating)
      const regenFrac =
        player.torpedoCharges < player.torpedoMaxCharges
          ? Math.min(1, player.torpedoRegenTimer / Math.max(0.01, stats.torpedoRegen))
          : 0;
      let pipsHtml = '';
      for (let i = 0; i < player.torpedoMaxCharges; i++) {
        if (i < player.torpedoCharges) {
          pipsHtml += '<span class="torp-pip full"></span>';
        } else if (i === player.torpedoCharges) {
          pipsHtml += `<span class="torp-pip"><i style="width:${(Math.floor(regenFrac * 20) * 5).toFixed(0)}%"></i></span>`;
        } else {
          pipsHtml += '<span class="torp-pip"></span>';
        }
      }
      this.put(this.torpPipsEl, 'html', pipsHtml);

      // Path Ability bar & mobile ABILITY button
      this.abilBtn ??= document.getElementById('btn-ability');
      const abilBtn = this.abilBtn;
      if (player.path !== 'none') {
        const abilPct = Math.max(0, Math.min(1, 1 - player.abilityCooldown / Math.max(0.1, player.abilityMaxCooldown)));
        const abilName = ABILITY_NAMES[player.path];
        this.toggle(this.abilityBlock, 'hidden', false);
        this.put(
          this.abilityLabel,
          'text',
          player.abilityCooldown <= 0
            ? `[R] ${abilName} READY`
            : `${abilName} (${Math.ceil(player.abilityCooldown)}s)`,
        );
        this.put(this.abilityFill, 'width', `${(abilPct * 100).toFixed(1)}%`);
        this.toggle(this.abilityFill, 'ready', player.abilityCooldown <= 0);

        if (abilBtn) {
          this.toggle(abilBtn, 'hidden', false);
          this.put(abilBtn, '--ready', abilPct.toFixed(2));
          this.toggle(abilBtn, 'ready', player.abilityCooldown <= 0);
          this.put(abilBtn.querySelector('.wpn-label'), 'text', abilName.toUpperCase());
        }
      } else {
        this.toggle(this.abilityBlock, 'hidden', true);
        this.toggle(abilBtn, 'hidden', true);
      }

      // Active status buffs (powder, riptide, brace, smoke, chain shot, bounty)
      const chips: string[] = [];
      if (player.inCurrent) chips.push('<span class="buff-chip teal">RIPTIDE</span>');
      if (player.powderTimer > 0) chips.push(`<span class="buff-chip rust">POWDER ${Math.ceil(player.powderTimer)}s</span>`);
      if (player.braceTimer > 0) chips.push('<span class="buff-chip gold">BRACED</span>');
      if (player.stealthTimer > 0) chips.push('<span class="buff-chip teal">SMOKE</span>');
      if (player.chainShotReady) chips.push('<span class="buff-chip gold">CHAIN SHOT</span>');
      if (player.slowTimer > 0) chips.push('<span class="buff-chip dark">SLOWED</span>');
      if (player.isBounty) chips.push('<span class="buff-chip gold">★ BOUNTY</span>');
      if (player.godMode) chips.push('<span class="buff-chip gold">GOD MODE</span>');
      else if (player.angelMode) chips.push('<span class="buff-chip gold">ANGEL</span>');
      if (player.ghost) chips.push('<span class="buff-chip teal">GHOST</span>');
      if (player.cmdSpeed !== undefined && player.cmdSpeed !== 1) {
        chips.push(`<span class="buff-chip dark">SPEED ${Number(player.cmdSpeed.toFixed(2))}x</span>`);
      }
      if (player.cmdSize !== undefined && player.cmdSize !== 1) {
        chips.push(`<span class="buff-chip dark">SIZE ${Number(player.cmdSize.toFixed(2))}x</span>`);
      }
      this.put(this.buffRow, 'html', chips.join(''));

      // Sync touch weapon buttons
      this.portBtn ??= document.getElementById('btn-port');
      this.starBtn ??= document.getElementById('btn-starboard');
      this.torpBtn ??= document.getElementById('btn-torpedo');
      this.put(this.portBtn, '--ready', portPct.toFixed(2));
      this.toggle(this.portBtn, 'ready', player.portReload <= 0);
      this.put(this.starBtn, '--ready', starPct.toFixed(2));
      this.toggle(this.starBtn, 'ready', player.starReload <= 0);
      const torpBtn = this.torpBtn;
      if (torpBtn) {
        const tPct = player.torpedoCharges > 0 ? 1 : regenFrac;
        this.put(torpBtn, '--ready', tPct.toFixed(2));
        this.toggle(torpBtn, 'ready', player.torpedoCharges > 0);
        this.put(torpBtn.querySelector('.wpn-label'), 'text', `▲ TORP (${player.torpedoCharges})`);
      }
    }

    // Sink Feed (up to 3 slips)
    const feedLimit = this.isCompactScreen() ? 2 : 3;
    const feedKey = `${feedLimit}|${world.sinkFeed.map((e) => e.id).join(',')}`;
    if (feedKey !== this.lastFeedKey) {
      this.lastFeedKey = feedKey;
      this.feedEl.innerHTML = world.sinkFeed
        .slice(0, feedLimit)
        .map(
          (e) =>
            `<div class="sink-item${e.isBounty ? ' bounty' : ''}${e.isPlayer ? ' mine' : ''}">${escapeHtml(e.text)}</div>`,
        )
        .join('');
    }

    // Hand-lettered Callout / Map Event Banner
    const activeCallout = world.callouts[world.callouts.length - 1];
    if (activeCallout) {
      if (activeCallout.id !== this.lastBannerId) {
        this.lastBannerId = activeCallout.id;
        this.bannerEl.className = `callout-banner accent-${activeCallout.accent}`;
        this.bannerEl.innerHTML = `
          <div class="callout-title">${escapeHtml(activeCallout.title)}</div>
          ${activeCallout.subtitle ? `<div class="callout-sub">${escapeHtml(activeCallout.subtitle)}</div>` : ''}
        `;
      }
      this.put(this.bannerEl, 'opacity', Math.min(1, activeCallout.timeLeft / 0.55).toFixed(2));
    } else if (this.lastBannerId !== -1) {
      this.lastBannerId = -1;
      this.bannerEl.classList.add('hidden');
    }

    // Auto-granted upgrades / ship lines: brief toast, never a picker.
    if (world.upgradeNotices.length) {
      for (const n of world.upgradeNotices) {
        if (n.shipId === world.playerId) this.upgradeToastQueue.push(upgradeNoticeText(n.code));
      }
      world.upgradeNotices.length = 0;
    }
    if (this.upgradeToastQueue.length && this.toastTimer <= 0) {
      this.showToast(this.upgradeToastQueue.shift()!);
      this.toastTimer = 2.6;
    }

    // The fps readout only needs a couple of updates a second.
    if (now - this.lastFpsTextAt > 500) {
      this.lastFpsTextAt = now;
      const qTag = qualityEff === 'high' ? 'High' : 'Low';
      this.put(this.fpsText, 'text', `${fps} fps · ${qTag} · ${GAME_TITLE_VERSIONED}`);
    }
  }
}

function renderRow(
  s: { id: number; name: string; score: number; isBounty?: boolean; isBot?: boolean },
  rank: number,
  playerId: number,
  compact = false,
): string {
  const { base, isBot } = botDisplayParts(s.name);
  const botShip = isBot || !!s.isBot;
  const you = s.id === playerId ? ' you' : '';
  const human = !botShip ? ' human' : ' bot';
  const crown = s.isBounty ? '<span class="bounty-star">★ </span>' : '';
  const chars = Array.from(base);
  const shown = compact && chars.length > 11 ? `${chars.slice(0, 10).join('')}…` : base;
  const bot = botShip ? '<span class="bot-tag">[BOT]</span>' : '';
  const rankText = rank > 0 ? String(rank) : '–';
  return `<div class="lb-row${you}${human}"><span class="lb-rank">${rankText}</span><span class="lb-name"><span class="lb-text">${crown}${escapeHtml(shown)}</span>${bot}</span><span class="lb-score">${Math.floor(s.score)}</span></div>`;
}

/** Human ships that are not already on the board, so every player always sees every other player. */
function humansOutsideBoard(world: WorldState, shownIds: Set<number>, ranked: ShipState[]): ShipState[] {
  return world.ships
    .filter((s) => !s.isBot && !s.isEventGalleon && !shownIds.has(s.id))
    .sort((a, b) => {
      const ra = ranked.findIndex((x) => x.id === a.id);
      const rb = ranked.findIndex((x) => x.id === b.id);
      if (ra >= 0 && rb >= 0) return ra - rb;
      if (ra >= 0) return -1;
      if (rb >= 0) return 1;
      return b.score - a.score;
    });
}


function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
