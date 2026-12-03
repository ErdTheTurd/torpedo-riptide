import { TUTORIAL_KEY } from '../game/constants';
import { botDisplayParts } from '../game/names';
import {
  ABILITY_NAMES,
  computeStats,
  PATH_INFOS,
  shipClassTitle,
  UPGRADE_BLURBS,
  UPGRADE_LABELS,
} from '../game/shipStats';
import type { ShipPath, ShipState, UpgradeKind, WorldState } from '../game/types';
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
  'At Tier 2 you pick a ship line and unlock the R / Shift ability.',
];

export class Hud {
  root: HTMLElement;
  private lb: HTMLElement;
  private bars: HTMLElement;
  private upgrade: HTMLElement;
  private fpsRow: HTMLElement;
  private fpsText: HTMLElement;
  private settingsBtn: HTMLButtonElement;
  private feedEl: HTMLElement;
  private bannerEl: HTMLElement;
  private toastEl: HTMLElement;
  private tutEl: HTMLElement;

  private onUpgrade: ((k: UpgradeKind) => void) | null = null;
  private onPathChoose: ((p: Exclude<ShipPath, 'none'>) => void) | null = null;
  private onSettingsOpen: (() => void) | null = null;

  private lbExpanded = false;
  private lastLbRender = 0;
  private lastFeedKey = '';
  private lastBannerId = -1;
  private lastModalKey = '';
  private toastTimer = 0;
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

    this.upgrade = document.createElement('div');
    this.upgrade.className = 'upgrade-overlay hidden';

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
    this.fpsRow.append(this.settingsBtn, this.onlineChip, this.fpsText);

    this.feedEl = document.createElement('div');
    this.feedEl.className = 'sink-feed';

    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'callout-banner hidden';

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'quality-toast chart-panel hidden';

    this.tutEl = document.createElement('div');
    this.tutEl.className = 'tutorial-tip chart-panel hidden';

    root.append(
      this.lb,
      this.bars,
      this.fpsRow,
      this.feedEl,
      this.bannerEl,
      this.toastEl,
      this.tutEl,
      this.upgrade,
    );
    this.hide();
  }

  private isCompactScreen(): boolean {
    return window.innerWidth <= 760 || window.matchMedia('(pointer: coarse)').matches;
  }

  setUpgradeHandler(fn: (k: UpgradeKind) => void): void {
    this.onUpgrade = fn;
  }

  setPathHandler(fn: (p: Exclude<ShipPath, 'none'>) => void): void {
    this.onPathChoose = fn;
  }

  setSettingsHandler(fn: () => void): void {
    this.onSettingsOpen = fn;
  }

  showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    this.toastTimer = 4.2;
  }

  setOnlineTag(players: number | null): void {
    if (players == null || players <= 0) {
      this.onlineChip.classList.add('hidden');
      this.onlineChip.textContent = '';
      return;
    }
    this.onlineChip.classList.remove('hidden');
    this.onlineChip.textContent = `Online · ${players} player${players === 1 ? '' : 's'}`;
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

  show(): void {
    this.lb.classList.remove('hidden');
    this.bars.classList.remove('hidden');
    this.fpsRow.classList.remove('hidden');
    this.feedEl.classList.remove('hidden');
    this.lastLbRender = 0;
    this.lastModalKey = '';
  }

  hide(): void {
    this.lb.classList.add('hidden');
    this.bars.classList.add('hidden');
    this.upgrade.classList.add('hidden');
    this.fpsRow.classList.add('hidden');
    this.feedEl.classList.add('hidden');
    this.bannerEl.classList.add('hidden');
    this.tutEl.classList.add('hidden');
    this.lastModalKey = '';
    this.lastBannerId = -1;
  }

  render(world: WorldState, fps: number, dt: number, qualityEff: ResolvedQuality): void {
    const player = world.ships.find((s) => s.id === world.playerId);
    const now = performance.now();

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

      this.lb.classList.toggle('compact', compact);
      this.lb.classList.toggle('expanded', compact && this.lbExpanded);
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
      this.lb.innerHTML = `<div class="lb-title"><span>Rankings</span>${toggleHint}</div>${rows}`;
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

      this.hullFill.style.width = `${(hullPct * 100).toFixed(1)}%`;
      this.portFill.style.width = `${(portPct * 100).toFixed(1)}%`;
      this.portFill.classList.toggle('charging', player.portCharge > 0);
      this.starFill.style.width = `${(starPct * 100).toFixed(1)}%`;
      this.starFill.classList.toggle('charging', player.starCharge > 0);

      const cls = shipClassTitle(player.tier, player.path);
      this.metaEl.textContent = `${cls} · ${Math.floor(player.score)} pts`;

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
          pipsHtml += `<span class="torp-pip"><i style="width:${(regenFrac * 100).toFixed(0)}%"></i></span>`;
        } else {
          pipsHtml += '<span class="torp-pip"></span>';
        }
      }
      this.torpPipsEl.innerHTML = pipsHtml;

      // Path Ability bar & mobile ABILITY button
      const abilBtn = document.getElementById('btn-ability');
      if (player.path !== 'none') {
        const abilPct = Math.max(0, Math.min(1, 1 - player.abilityCooldown / Math.max(0.1, player.abilityMaxCooldown)));
        const abilName = ABILITY_NAMES[player.path];
        this.abilityBlock.classList.remove('hidden');
        this.abilityLabel.textContent =
          player.abilityCooldown <= 0
            ? `[R] ${abilName} READY`
            : `${abilName} (${Math.ceil(player.abilityCooldown)}s)`;
        this.abilityFill.style.width = `${(abilPct * 100).toFixed(1)}%`;
        this.abilityFill.classList.toggle('ready', player.abilityCooldown <= 0);

        if (abilBtn) {
          abilBtn.classList.remove('hidden');
          abilBtn.style.setProperty('--ready', abilPct.toFixed(3));
          abilBtn.classList.toggle('ready', player.abilityCooldown <= 0);
          const lbl = abilBtn.querySelector('.wpn-label');
          if (lbl) lbl.textContent = abilName.toUpperCase();
        }
      } else {
        this.abilityBlock.classList.add('hidden');
        abilBtn?.classList.add('hidden');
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
      this.buffRow.innerHTML = chips.join('');

      // Sync touch weapon buttons
      setTouchReady('btn-port', portPct, player.portReload <= 0);
      setTouchReady('btn-starboard', starPct, player.starReload <= 0);
      const torpBtn = document.getElementById('btn-torpedo');
      if (torpBtn) {
        const tPct = player.torpedoCharges > 0 ? 1 : regenFrac;
        torpBtn.style.setProperty('--ready', tPct.toFixed(3));
        torpBtn.classList.toggle('ready', player.torpedoCharges > 0);
        const lbl = torpBtn.querySelector('.wpn-label');
        if (lbl) lbl.textContent = `▲ TORP (${player.torpedoCharges})`;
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
      this.bannerEl.style.opacity = String(Math.min(1, activeCallout.timeLeft / 0.55));
    } else if (this.lastBannerId !== -1) {
      this.lastBannerId = -1;
      this.bannerEl.classList.add('hidden');
    }

    // Branching Ship Path Modal (priority over normal level upgrade)
    if (world.pendingPathChoiceFor === world.playerId) {
      const key = `path:${world.playerId}`;
      if (key !== this.lastModalKey) {
        this.lastModalKey = key;
        this.upgrade.classList.remove('hidden');
        this.upgrade.innerHTML = `
          <div class="upgrade-card chart-panel path-card">
            <h2>Choose Your Ship</h2>
            <p class="upgrade-sub">Pick a line and its ability</p>
            <div class="upgrade-choices path-choices">
              ${PATH_INFOS.map(
                (p) => `
                  <button type="button" class="upgrade-btn path-btn" data-path="${p.id}">
                    <strong>${p.name}</strong>
                    <span class="path-line">${p.tagline}</span>
                    <span class="path-traits">${p.traits}</span>
                    <span class="path-abil"><em>Ability [R]: ${p.abilityName}</em> — ${p.abilityBlurb}</span>
                  </button>`,
              ).join('')}
            </div>
          </div>`;
        this.upgrade.querySelectorAll('.path-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            const p = (btn as HTMLElement).dataset.path as Exclude<ShipPath, 'none'>;
            this.onPathChoose?.(p);
            this.upgrade.classList.add('hidden');
            this.lastModalKey = '';
          });
        });
      }
    } else if (world.pendingUpgradeFor === world.playerId && world.pendingUpgrades.length) {
      const key = `up:${player?.level ?? 0}:${world.pendingUpgrades.join(',')}`;
      if (key !== this.lastModalKey) {
        this.lastModalKey = key;
        this.upgrade.classList.remove('hidden');
        this.upgrade.innerHTML = `
          <div class="upgrade-card chart-panel">
            <h2>Pick an Upgrade</h2>
            <p class="upgrade-sub">Choose one</p>
            <div class="upgrade-choices">
              ${world.pendingUpgrades
                .map(
                  (k) =>
                    `<button type="button" class="upgrade-btn" data-up="${k}"><strong>${UPGRADE_LABELS[k]}</strong><span>${UPGRADE_BLURBS[k]}</span></button>`,
                )
                .join('')}
            </div>
          </div>`;
        this.upgrade.querySelectorAll('.upgrade-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            const k = (btn as HTMLElement).dataset.up as UpgradeKind;
            this.onUpgrade?.(k);
            this.upgrade.classList.add('hidden');
            this.lastModalKey = '';
          });
        });
      }
    } else if (this.lastModalKey) {
      this.upgrade.classList.add('hidden');
      this.lastModalKey = '';
    }

    const qTag = qualityEff === 'high' ? 'High' : 'Low';
    this.fpsText.textContent = `${fps} fps · ${qTag} · ${GAME_TITLE_VERSIONED}`;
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

function setTouchReady(id: string, pct: number, ready: boolean): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.style.setProperty('--ready', pct.toFixed(3));
  el.classList.toggle('ready', ready);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
