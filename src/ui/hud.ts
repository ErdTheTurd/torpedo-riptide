import { botDisplayParts } from '../game/names';
import { UPGRADE_BLURBS, UPGRADE_LABELS } from '../game/shipStats';
import type { UpgradeKind, WorldState } from '../game/types';
import { leaderboardEntries } from '../render/renderer';
import { GAME_TITLE_VERSIONED } from '../version';

export class Hud {
  root: HTMLElement;
  private lb: HTMLElement;
  private bars: HTMLElement;
  private upgrade: HTMLElement;
  private fpsEl: HTMLElement;
  private onUpgrade: ((k: UpgradeKind) => void) | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.lb = document.createElement('div');
    this.lb.className = 'hud-leaderboard chart-panel';
    this.bars = document.createElement('div');
    this.bars.className = 'hud-bars';
    this.upgrade = document.createElement('div');
    this.upgrade.className = 'upgrade-overlay hidden';
    this.fpsEl = document.createElement('div');
    this.fpsEl.className = 'hud-fps';
    root.append(this.lb, this.bars, this.upgrade, this.fpsEl);
    this.hide();
  }

  setUpgradeHandler(fn: (k: UpgradeKind) => void): void {
    this.onUpgrade = fn;
  }

  show(): void {
    this.lb.classList.remove('hidden');
    this.bars.classList.remove('hidden');
  }

  hide(): void {
    this.lb.classList.add('hidden');
    this.bars.classList.add('hidden');
    this.upgrade.classList.add('hidden');
  }

  render(world: WorldState, fps: number): void {
    const player = world.ships.find((s) => s.id === world.playerId);
    const entries = leaderboardEntries(world, 8);
    this.lb.innerHTML = `<div class="lb-title">Chart Rankings</div>${entries
      .map((s, i) => {
        const { base, isBot } = botDisplayParts(s.name);
        const you = s.id === world.playerId ? ' you' : '';
        return `<div class="lb-row${you}"><span class="lb-rank">${i + 1}</span><span class="lb-name">${escapeHtml(base)}${isBot ? '<span class="bot-tag"> [BOT]</span>' : ''}</span><span class="lb-score">${Math.floor(s.score)}</span></div>`;
      })
      .join('')}`;

    if (player) {
      const portPct = Math.max(0, 1 - player.portReload / Math.max(0.01, 1.35));
      const starPct = Math.max(0, 1 - player.starReload / Math.max(0.01, 1.35));
      const torpPct = Math.max(0, 1 - player.torpedoReload / Math.max(0.01, 4.2));
      this.bars.innerHTML = `
        <div class="bar-block">
          <div class="bar-label">Hull</div>
          <div class="bar-track"><div class="bar-fill hull" style="width:${(player.hull / player.maxHull) * 100}%"></div></div>
        </div>
        <div class="bar-row">
          <div class="bar-mini"><span>Port</span><div class="bar-track"><div class="bar-fill reload" style="width:${portPct * 100}%"></div></div></div>
          <div class="bar-mini"><span>Starboard</span><div class="bar-track"><div class="bar-fill reload" style="width:${starPct * 100}%"></div></div></div>
          <div class="bar-mini"><span>Torpedo</span><div class="bar-track"><div class="bar-fill torp" style="width:${torpPct * 100}%"></div></div></div>
        </div>
        <div class="hud-meta">Tier ${player.tier + 1} · Lv ${player.level} · ${Math.floor(player.score)} pts</div>
      `;
    }

    if (world.pendingUpgradeFor === world.playerId && world.pendingUpgrades.length) {
      this.upgrade.classList.remove('hidden');
      this.upgrade.innerHTML = `
        <div class="upgrade-card chart-panel">
          <h2>Charts Favor You</h2>
          <p class="upgrade-sub">Pick a shipwright's boon</p>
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
        });
      });
    } else {
      this.upgrade.classList.add('hidden');
    }

    this.fpsEl.textContent = `${fps} fps · ${GAME_TITLE_VERSIONED}`;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
