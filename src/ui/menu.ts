import { NICK_KEY } from '../game/constants';
import type { CoinBreakdown } from '../game/cosmetics';
import { loadCosmetics } from '../game/cosmetics';
import {
  DIFFICULTIES,
  type DifficultyDef,
  type DifficultyId,
  difficultyIndex,
  loadDifficulty,
  saveDifficulty,
} from '../game/difficulty';
import { randomSailorName, sanitizeNickname } from '../game/names';
import { shipClassTitle } from '../game/shipStats';
import { challengeById, loadNextChallengeIds, type ChallengeState } from '../game/challenges';
import type { GameStats } from '../game/types';
import { TEAM_NAMES, teamName } from '../game/teams';
import { MODE_KEY, type PlayMode } from '../net/config';
import type { LobbyView } from '../net/onlineGame';
import type { QualitySetting, ResolvedQuality } from '../render/quality';
import { GAME_TITLE, GAME_TITLE_VERSIONED, VERSION } from '../version';

const HEADER_ILLUSTRATION_SVG = `
<svg class="title-emblem" viewBox="0 0 260 68" width="260" height="68" aria-hidden="true">
  <!-- Left inked compass rose -->
  <g transform="translate(38 34)" stroke="#0d2b36" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <circle r="19" stroke-width="1.3" opacity="0.55"/>
    <circle r="14" stroke-width="0.8" stroke-dasharray="2 3" opacity="0.45"/>
    <path d="M0 -22 L4 -4 L22 0 L4 4 L0 22 L-4 4 L-22 0 L-4 -4 Z" fill="#0d2b36" opacity="0.82"/>
    <path d="M0 -22 L4 -4 L0 0 Z M22 0 L4 4 L0 0 Z M0 22 L-4 4 L0 0 Z M-22 0 L-4 -4 L0 0 Z" fill="#e8dcc4"/>
    <circle r="2.2" fill="#a84b3a" stroke-width="1"/>
  </g>
  <!-- Center hand-inked sailing ship silhouette riding waves -->
  <g transform="translate(130 35)" stroke="#0d2b36" stroke-linecap="round" stroke-linejoin="round">
    <!-- Waves -->
    <path d="M-56 17 Q-42 12 -28 17 T0 17 T28 17 T56 17" fill="none" stroke-width="1.5" opacity="0.65"/>
    <path d="M-44 23 Q-30 19 -16 23 T12 23 T44 23" fill="none" stroke-width="1.1" opacity="0.42"/>
    <!-- Hull -->
    <path d="M-34 5 L36 3 L26 15 L-24 15 Z" fill="#a84b3a" stroke-width="1.8"/>
    <path d="M-28 9 L29 8" stroke="#e3c77e" stroke-width="1.4"/>
    <!-- Bowsprit -->
    <path d="M32 3 L48 -4" stroke-width="1.8"/>
    <!-- Masts -->
    <path d="M-12 4 L-12 -24 M8 4 L8 -28" stroke-width="1.8"/>
    <!-- Billowing sails -->
    <path d="M-12 -21 Q2 -14 -12 -1 Q-4 -10 -12 -21 Z" fill="#f3ebd8" stroke-width="1.5"/>
    <path d="M8 -25 Q26 -16 8 0 Q18 -11 8 -25 Z" fill="#f3ebd8" stroke-width="1.6"/>
    <path d="M22 -14 Q36 -9 44 -3 Q30 -4 22 -14 Z" fill="#f3ebd8" stroke-width="1.3"/>
    <!-- Pennant -->
    <path d="M8 -28 Q17 -31 24 -27 L19 -25 L24 -23 Q16 -24 8 -24 Z" fill="#a84b3a" stroke-width="1.1"/>
  </g>
  <!-- Right mirrored subtle wave flourish -->
  <g transform="translate(222 34)" stroke="#0d2b36" fill="none" stroke-linecap="round" opacity="0.72">
    <circle r="15" stroke-width="1.2" opacity="0.4"/>
    <path d="M-11 2 Q-5 -7 0 0 T11 -2" stroke-width="1.5"/>
    <path d="M-8 8 Q-2 2 4 7 T12 5" stroke-width="1.1" opacity="0.6"/>
    <path d="M0 -13 L0 -18 M0 13 L0 18 M-13 0 L-18 0 M13 0 L18 0" stroke-width="1.2"/>
  </g>
</svg>
`;

export class Menu {
  root: HTMLElement;
  private panel: HTMLElement;
  onPlay: ((name: string) => void) | null = null;
  onMuteToggle: ((muted: boolean) => void) | null = null;
  onMouseSteerToggle: ((on: boolean) => void) | null = null;
  onQualityChange: ((q: QualitySetting) => void) | null = null;
  onResume: (() => void) | null = null;
  onReturnToHarbor: (() => void) | null = null;
  onOpenShop: (() => void) | null = null;
  onDifficultyChange: ((d: DifficultyDef) => void) | null = null;
  onStartNow: (() => void) | null = null;
  onPickTeam: ((team: number) => void) | null = null;
  onCancelOnline: (() => void) | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.panel = document.createElement('div');
    this.panel.className = 'menu-overlay';
    root.appendChild(this.panel);
  }

  loadPlayMode(): PlayMode {
    try {
      return localStorage.getItem(MODE_KEY) === 'online' ? 'online' : 'offline';
    } catch {
      return 'offline';
    }
  }

  savePlayMode(mode: PlayMode): void {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* ignore */
    }
  }

  private defaultNick(): string {
    try {
      const saved = localStorage.getItem(NICK_KEY);
      if (saved) return sanitizeNickname(saved);
    } catch {
      /* ignore */
    }
    return randomSailorName();
  }

  private renderQualitySwitch(setting: QualitySetting, effective: ResolvedQuality): string {
    const btn = (val: QualitySetting, label: string) =>
      `<button type="button" class="seg-btn${setting === val ? ' active' : ''}" data-q="${val}">${label}</button>`;
    const hint = setting === 'auto' ? ` (${effective === 'high' ? 'High' : 'Low'})` : '';
    return `
      <div class="quality-row">
        <span class="quality-label">Graphics<span class="quality-eff">${hint}</span></span>
        <div class="seg-group" role="radiogroup" aria-label="Graphics quality">
          ${btn('auto', 'Auto')}
          ${btn('high', 'High')}
          ${btn('low', 'Low')}
        </div>
      </div>
    `;
  }

  private renderDifficultySlider(diff: DifficultyDef): string {
    const idx = difficultyIndex(diff.id);
    const max = DIFFICULTIES.length - 1;
    const ticks = DIFFICULTIES.map(
      (d, i) =>
        `<span class="diff-tick${i === idx ? ' active' : ''}" style="--i:${i}" data-diff="${d.id}">${d.label}</span>`,
    ).join('');
    const coinLabel = formatCoinMult(diff.coinMult);
    return `
      <div class="difficulty-row">
        <div class="difficulty-head">
          <label class="difficulty-label" for="difficulty-slider">Difficulty</label>
          <span class="difficulty-reward" id="difficulty-reward" aria-live="polite">${coinLabel} coins</span>
        </div>
        <div class="difficulty-control">
          <input
            type="range"
            id="difficulty-slider"
            class="difficulty-slider"
            min="0"
            max="${max}"
            step="1"
            value="${idx}"
            aria-valuemin="0"
            aria-valuemax="${max}"
            aria-valuenow="${idx}"
            aria-valuetext="${diff.label}, ${coinLabel} coins"
            list="difficulty-marks"
          />
          <datalist id="difficulty-marks">
            ${DIFFICULTIES.map((d, i) => `<option value="${i}" label="${d.label}"></option>`).join('')}
          </datalist>
          <div class="difficulty-ticks" aria-hidden="true">${ticks}</div>
        </div>
        <div class="difficulty-current" id="difficulty-current">${diff.label}</div>
      </div>
    `;
  }

  private renderDifficultyReadout(label: string): string {
    return `<div class="difficulty-readout" aria-label="Difficulty">Difficulty: <strong>${escapeAttr(label)}</strong></div>`;
  }

  /** The three goals waiting for the next match, as a small inked card. */
  private renderChallengesCard(): string {
    const rows = loadNextChallengeIds()
      .map((id) => challengeById(id))
      .filter((d): d is NonNullable<typeof d> => !!d)
      .map(
        (d) =>
          `<li><span class="chal-box" aria-hidden="true"></span><span class="chal-text">${escapeAttr(d.text)}</span><span class="chal-prog">+${d.coins}</span></li>`,
      )
      .join('');
    return `
      <section class="chal-card" aria-label="Match Challenges">
        <h2 class="chal-card-title"><span>Match Challenges</span><em>paid in Shipwright coins</em></h2>
        <ul class="chal-list">${rows}</ul>
      </section>`;
  }

  showTitle(
    mouseSteer: boolean,
    muted: boolean,
    quality: QualitySetting,
    effectiveQuality: ResolvedQuality,
    nickDraft?: string,
    coinsEarnedNote?: number,
  ): void {
    const nick = nickDraft ?? this.defaultNick();
    const coins = loadCosmetics().coins;
    const mode = this.loadPlayMode();
    const earnedNote =
      coinsEarnedNote !== undefined && coinsEarnedNote > 0
        ? `<div class="menu-coins-earned" role="status">Coins earned: +${coinsEarnedNote}</div>`
        : '';
    this.panel.classList.remove('hidden');
    this.panel.innerHTML = `
      <div class="parchment-scroll">
        <div class="scroll-rod top" aria-hidden="true"></div>
        <div class="menu-card chart-panel title-card">
          <div class="chart-ornament" aria-hidden="true"></div>
          ${HEADER_ILLUSTRATION_SVG}
          <h1 class="menu-title" aria-label="${GAME_TITLE_VERSIONED}"><span class="menu-title-lock"><span class="menu-title-name">${GAME_TITLE}</span><span class="menu-title-ver">${VERSION}</span></span></h1>
          <div class="menu-coins" aria-label="Coins"><span class="coin-mark" aria-hidden="true"></span><strong>${coins}</strong> coins</div>
          ${earnedNote}
          <div class="mode-toggle" role="group" aria-label="Play mode">
            <button type="button" class="mode-opt${mode === 'offline' ? ' active' : ''}" data-mode="offline" id="mode-offline">Offline</button>
            <button type="button" class="mode-opt${mode === 'online' ? ' active' : ''}" data-mode="online" id="mode-online">Online</button>
          </div>
          <label class="nick-label" for="nick-input">Callsign
            <input id="nick-input" maxlength="14" autocomplete="off" spellcheck="false" value="${escapeAttr(nick)}" placeholder="Sailor 123" />
          </label>
          <button type="button" class="primary-btn" id="btn-play">${mode === 'online' ? 'Play Online' : 'Play'}</button>
          <button type="button" class="ghost-btn" id="btn-shipwright">Shipwright</button>
          ${this.renderChallengesCard()}
          ${this.renderDifficultySlider(loadDifficulty())}
          ${this.renderQualitySwitch(quality, effectiveQuality)}
          <div class="menu-toggles">
            <label class="check"><input type="checkbox" id="mouse-steer" ${mouseSteer ? 'checked' : ''}/> Mouse steer</label>
            <label class="check"><input type="checkbox" id="mute-toggle" ${muted ? 'checked' : ''}/> Mute sound</label>
          </div>
          <div class="controls-help">
            <div>Move: <kbd>WASD</kbd> or arrows. Fire left/right: hold <kbd>Q</kbd> / <kbd>E</kbd> or click.</div>
            <div>Torpedo: <kbd>Space</kbd> or <kbd>F</kbd>. Ability: <kbd>R</kbd> or <kbd>Shift</kbd>. Pause: <kbd>Esc</kbd>.</div>
            <div class="touch-hint">Touch: move stick, hold PORT / STBD, TORP, ABILITY.</div>
            <div class="online-hint">Online: up to 12 sailors. No chat, no accounts. Coins stay on this device.</div>
          </div>
        </div>
        <div class="scroll-rod bottom" aria-hidden="true"></div>
      </div>`;
    this.bindTitle();
  }

  showFinding(): void {
    this.panel.classList.remove('hidden');
    this.panel.innerHTML = `
      <div class="parchment-scroll compact-scroll">
        <div class="scroll-rod top" aria-hidden="true"></div>
        <div class="menu-card chart-panel lobby-card">
          <div class="chart-ornament" aria-hidden="true"></div>
          <h1 class="menu-title small">Finding a room…</h1>
          <p class="lobby-blurb">Looking for an open sea.</p>
          <button type="button" class="ghost-btn" id="btn-cancel-online">Cancel</button>
        </div>
        <div class="scroll-rod bottom" aria-hidden="true"></div>
      </div>`;
    document.getElementById('btn-cancel-online')?.addEventListener('click', () => this.onCancelOnline?.());
  }

  /**
   * Build the lobby once, then patch timer / list / meta in place.
   * Rebuilding every frame restarted the scrollUnroll fade and ate Start-now clicks.
   */
  showLobby(view: LobbyView): void {
    this.panel.classList.remove('hidden');
    if (!this.panel.querySelector('.lobby-card #btn-start-now')) {
      this.panel.innerHTML = `
        <div class="parchment-scroll compact-scroll lobby-scroll">
          <div class="scroll-rod top" aria-hidden="true"></div>
          <div class="menu-card chart-panel lobby-card">
            <div class="chart-ornament" aria-hidden="true"></div>
            <p class="lobby-kicker" id="lobby-kicker">Room ${view.room}</p>
            <h1 class="menu-title small">Waiting room</h1>
            <div class="lobby-timer" id="lobby-timer" aria-live="polite">0:00</div>
            <p class="lobby-meta" id="lobby-meta"></p>
            <ul class="lobby-list" id="lobby-list"></ul>
            <div class="team-picker" id="team-picker" role="group" aria-label="Pick your team">
              <span class="team-picker-label">Team</span>
              <div class="seg-group team-seg">
                ${TEAM_NAMES.map(
                  (n, i) =>
                    `<button type="button" class="seg-btn team-btn team-${i}" data-team="${i}" aria-pressed="false"><span class="team-swatch" aria-hidden="true"></span>${n}</button>`,
                ).join('')}
              </div>
            </div>
            <p class="team-hint">Players on the same team are teammates. Type /friendly in the match to stop yourself from hurting them.</p>
            <button type="button" class="primary-btn" id="btn-start-now">Start now</button>
            <button type="button" class="ghost-btn" id="btn-cancel-online">Leave</button>
          </div>
          <div class="scroll-rod bottom" aria-hidden="true"></div>
        </div>`;
      document.getElementById('btn-start-now')?.addEventListener('click', () => this.onStartNow?.());
      document.getElementById('team-picker')?.addEventListener('click', (e) => {
        const btn = (e.target as Element).closest('[data-team]') as HTMLElement | null;
        if (btn) this.onPickTeam?.(Number(btn.dataset.team));
      });
      document.getElementById('btn-cancel-online')?.addEventListener('click', () => this.onCancelOnline?.());
    }
    this.patchLobby(view);
  }

  private patchLobby(view: LobbyView): void {
    const secs = Math.max(0, Math.ceil(view.remainingMs / 1000));
    const coinLabel = formatCoinMult(view.coinMult);
    const kicker = document.getElementById('lobby-kicker');
    const timer = document.getElementById('lobby-timer');
    const meta = document.getElementById('lobby-meta');
    const list = document.getElementById('lobby-list');
    if (kicker) kicker.textContent = `Room ${view.room}`;
    if (timer) timer.textContent = formatTime(secs);
    if (meta) {
      meta.textContent = `${view.players.length} / 12 · ${view.difficultyLabel} · ${coinLabel} coins`;
    }
    if (list) {
      const next = view.players
        .map(
          (p) =>
            `<li class="${p.you ? 'you' : ''}"><span class="lobby-name">${escapeAttr(p.name)}${p.you ? ' <span class="you-tag">(you)</span>' : ''}</span><span class="team-badge team-${p.team}" data-team="${p.team}">${teamName(p.team)}</span></li>`,
        )
        .join('');
      if (list.innerHTML !== next) list.innerHTML = next;
    }
    document.querySelectorAll<HTMLElement>('#team-picker .team-btn').forEach((b) => {
      const on = Number(b.dataset.team) === view.myTeam;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  showPause(
    mouseSteer: boolean,
    muted: boolean,
    quality: QualitySetting,
    effectiveQuality: ResolvedQuality,
    difficultyLabel?: string,
  ): void {
    const diffLabel = difficultyLabel ?? loadDifficulty().label;
    this.panel.classList.remove('hidden');
    this.panel.innerHTML = `
      <div class="parchment-scroll compact-scroll">
        <div class="scroll-rod top" aria-hidden="true"></div>
        <div class="menu-card chart-panel pause-card">
          <div class="chart-ornament" aria-hidden="true"></div>
          <h1 class="menu-title small">Paused</h1>
          ${this.renderDifficultyReadout(diffLabel)}
          ${this.renderQualitySwitch(quality, effectiveQuality)}
          <div class="menu-toggles">
            <label class="check"><input type="checkbox" id="mouse-steer" ${mouseSteer ? 'checked' : ''}/> Mouse steer</label>
            <label class="check"><input type="checkbox" id="mute-toggle" ${muted ? 'checked' : ''}/> Mute sound</label>
          </div>
          <button type="button" class="primary-btn" id="btn-resume">Resume</button>
          <button type="button" class="ghost-btn" id="btn-harbor">Quit to Menu</button>
          <footer class="menu-footer">${GAME_TITLE_VERSIONED}</footer>
        </div>
        <div class="scroll-rod bottom" aria-hidden="true"></div>
      </div>`;
    this.bindSharedSettings();
    document.getElementById('btn-resume')?.addEventListener('click', () => this.onResume?.());
    document.getElementById('btn-harbor')?.addEventListener('click', () => this.onReturnToHarbor?.());
  }

  showDeath(
    stats: GameStats,
    mouseSteer: boolean,
    muted: boolean,
    quality: QualitySetting,
    effectiveQuality: ResolvedQuality,
    coinsEarned: CoinBreakdown,
    totalCoins: number,
    difficultyLabel?: string,
    challenges?: { done: ChallengeState[]; total: number; coins: number },
  ): void {
    const chalBlock =
      challenges && challenges.total > 0
        ? `<section class="chal-card chal-summary" aria-label="Match Challenges">
          <h2 class="chal-card-title"><span>Challenges ${challenges.done.length}/${challenges.total}</span><em>${challenges.coins > 0 ? '+' + challenges.coins + ' coins banked' : 'none finished'}</em></h2>
          ${
            challenges.done.length
              ? '<ul class="chal-list">' +
                challenges.done
                  .map(
                    (c) =>
                      `<li class="done"><span class="chal-box" aria-hidden="true"></span><span class="chal-text">${escapeAttr(c.def.text)}</span><span class="chal-prog">+${c.def.coins}</span></li>`,
                  )
                  .join('') +
                '</ul>'
              : ''
          }
        </section>`
        : '';
    const vesselLabel = `${shipClassTitle(stats.highestTier, stats.path)} (Tier ${stats.highestTier + 1})`;
    const diffLabel = difficultyLabel ?? loadDifficulty().label;
    this.panel.classList.remove('hidden');
    this.panel.innerHTML = `
      <div class="parchment-scroll compact-scroll">
        <div class="scroll-rod top" aria-hidden="true"></div>
        <div class="menu-card chart-panel death-card">
          <div class="chart-ornament" aria-hidden="true"></div>
          <h1 class="menu-title small">You Sank</h1>
          ${this.renderDifficultyReadout(diffLabel)}
          <ul class="stats-list">
            <li><span>Time</span><strong>${formatTime(stats.timeAlive)}</strong></li>
            <li><span>Ships sunk</span><strong>${stats.shipsSunk}</strong></li>
            <li><span>Best streak</span><strong>${stats.bestStreak}</strong></li>
            <li><span>Loot</span><strong>${stats.lootCollected}</strong></li>
            <li><span>Best ship</span><strong>${escapeAttr(vesselLabel)}</strong></li>
            <li><span>Score</span><strong>${Math.floor(stats.score)}</strong></li>
            <li class="coins-earned"><span>Coins earned</span><strong>+${coinsEarned.total}</strong></li>
            <li><span>Total coins</span><strong>${totalCoins}</strong></li>
          </ul>
          ${chalBlock}
          <button type="button" class="primary-btn" id="btn-respawn">Play Again</button>
          <button type="button" class="ghost-btn" id="btn-menu">Menu</button>
          <footer class="menu-footer">${GAME_TITLE_VERSIONED}</footer>
        </div>
        <div class="scroll-rod bottom" aria-hidden="true"></div>
      </div>`;
    document.getElementById('btn-respawn')?.addEventListener('click', () => {
      const nick = sanitizeNickname(localStorage.getItem(NICK_KEY) ?? 'Sailor');
      this.hide();
      this.onPlay?.(nick);
    });
    document.getElementById('btn-menu')?.addEventListener('click', () => {
      this.showTitle(mouseSteer, muted, quality, effectiveQuality);
    });
  }

  updateQualityButtons(setting: QualitySetting, effective: ResolvedQuality): void {
    this.panel.querySelectorAll('.seg-btn').forEach((btn) => {
      const el = btn as HTMLElement;
      el.classList.toggle('active', el.dataset.q === setting);
    });
    const eff = this.panel.querySelector('.quality-eff');
    if (eff) eff.textContent = setting === 'auto' ? ` (${effective === 'high' ? 'High' : 'Low'})` : '';
  }

  hide(): void {
    this.panel.classList.add('hidden');
  }

  private bindSharedSettings(): void {
    document.getElementById('mouse-steer')?.addEventListener('change', (e) => {
      this.onMouseSteerToggle?.((e.target as HTMLInputElement).checked);
    });
    document.getElementById('mute-toggle')?.addEventListener('change', (e) => {
      this.onMuteToggle?.((e.target as HTMLInputElement).checked);
    });
    this.panel.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = (btn as HTMLElement).dataset.q as QualitySetting;
        this.onQualityChange?.(q);
      });
    });
  }

  private bindTitle(): void {
    const play = () => {
      const raw = (document.getElementById('nick-input') as HTMLInputElement)?.value ?? '';
      const name = sanitizeNickname(raw || this.defaultNick());
      localStorage.setItem(NICK_KEY, name);
      this.hide();
      this.onPlay?.(name);
    };
    document.getElementById('btn-play')?.addEventListener('click', play);
    document.getElementById('btn-shipwright')?.addEventListener('click', () => this.onOpenShop?.());
    document.getElementById('nick-input')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') play();
    });
    this.panel.querySelectorAll('.mode-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = (btn as HTMLElement).dataset.mode as PlayMode;
        this.savePlayMode(mode);
        this.panel.querySelectorAll('.mode-opt').forEach((b) => b.classList.toggle('active', b === btn));
        const playBtn = document.getElementById('btn-play');
        if (playBtn) playBtn.textContent = mode === 'online' ? 'Play Online' : 'Play';
      });
    });
    this.bindDifficultySlider();
    this.bindSharedSettings();
  }

  private bindDifficultySlider(): void {
    const slider = document.getElementById('difficulty-slider') as HTMLInputElement | null;
    if (!slider) return;
    const apply = (raw: string) => {
      const def = saveDifficulty(DIFFICULTIES[Number(raw)]?.id ?? 'normal');
      this.refreshDifficultyUi(def);
      this.onDifficultyChange?.(def);
    };
    slider.addEventListener('input', () => apply(slider.value));
    slider.addEventListener('change', () => apply(slider.value));
    this.panel.querySelectorAll('.diff-tick').forEach((tick) => {
      tick.addEventListener('click', () => {
        const id = (tick as HTMLElement).dataset.diff as DifficultyId | undefined;
        if (!id) return;
        const def = saveDifficulty(id);
        slider.value = String(difficultyIndex(def.id));
        this.refreshDifficultyUi(def);
        this.onDifficultyChange?.(def);
      });
    });
  }

  private refreshDifficultyUi(def: DifficultyDef): void {
    const slider = document.getElementById('difficulty-slider') as HTMLInputElement | null;
    const reward = document.getElementById('difficulty-reward');
    const current = document.getElementById('difficulty-current');
    const coinLabel = formatCoinMult(def.coinMult);
    if (slider) {
      slider.setAttribute('aria-valuenow', String(difficultyIndex(def.id)));
      slider.setAttribute('aria-valuetext', `${def.label}, ${coinLabel} coins`);
    }
    if (reward) reward.textContent = `${coinLabel} coins`;
    if (current) current.textContent = def.label;
    this.panel.querySelectorAll('.diff-tick').forEach((tick) => {
      tick.classList.toggle('active', (tick as HTMLElement).dataset.diff === def.id);
    });
  }
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatCoinMult(mult: number): string {
  const rounded = Math.round(mult * 100) / 100;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${text}×`;
}

function escapeAttr(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
