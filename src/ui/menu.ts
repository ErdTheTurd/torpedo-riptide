import { NICK_KEY } from '../game/constants';
import { sanitizeNickname } from '../game/names';
import type { GameStats } from '../game/types';
import { GAME_TITLE, GAME_TITLE_VERSIONED } from '../version';

export class Menu {
  root: HTMLElement;
  private panel: HTMLElement;
  onPlay: ((name: string) => void) | null = null;
  onMuteToggle: (() => boolean) | null = null;
  onMouseSteerToggle: ((on: boolean) => void) | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.panel = document.createElement('div');
    this.panel.className = 'menu-overlay';
    root.appendChild(this.panel);
  }

  showTitle(mouseSteer: boolean, muted: boolean): void {
    const nick = localStorage.getItem(NICK_KEY) ?? '';
    this.panel.classList.remove('hidden');
    this.panel.innerHTML = `
      <div class="menu-card chart-panel title-card">
        <div class="chart-ornament" aria-hidden="true"></div>
        <p class="menu-eyebrow">An illustrated sea duel</p>
        <h1 class="menu-title">${GAME_TITLE}</h1>
        <p class="menu-tagline">Loot the swell. Heel into the broadside. Climb the chart.</p>
        <label class="nick-label">Callsign
          <input id="nick-input" maxlength="18" autocomplete="off" spellcheck="false" value="${escapeAttr(nick)}" placeholder="Sailor" />
        </label>
        <button type="button" class="primary-btn" id="btn-play">Cast Off</button>
        <div class="menu-toggles">
          <label class="check"><input type="checkbox" id="mouse-steer" ${mouseSteer ? 'checked' : ''}/> Mouse steer</label>
          <label class="check"><input type="checkbox" id="mute-toggle" ${muted ? 'checked' : ''}/> Mute sound</label>
        </div>
        <div class="controls-help">
          <div><kbd>WASD</kbd> / arrows sail · <kbd>Q</kbd>/<kbd>E</kbd> or click broadsides · <kbd>Space</kbd>/<kbd>F</kbd> torpedo</div>
          <div class="touch-hint">On touch: stick + PORT / STARBOARD / TORPEDO</div>
        </div>
        <footer class="menu-footer">${GAME_TITLE_VERSIONED}</footer>
      </div>`;
    this.bindTitle();
  }

  showDeath(stats: GameStats, mouseSteer: boolean, muted: boolean): void {
    this.panel.classList.remove('hidden');
    this.panel.innerHTML = `
      <div class="menu-card chart-panel death-card">
        <h1 class="menu-title small">Beneath the Chart</h1>
        <p class="menu-tagline">Your wake fades. The sea keeps the score.</p>
        <ul class="stats-list">
          <li><span>Time afloat</span><strong>${formatTime(stats.timeAlive)}</strong></li>
          <li><span>Ships sunk</span><strong>${stats.shipsSunk}</strong></li>
          <li><span>Loot claimed</span><strong>${stats.lootCollected}</strong></li>
          <li><span>Chart score</span><strong>${Math.floor(stats.score)}</strong></li>
        </ul>
        <button type="button" class="primary-btn" id="btn-respawn">Set Sail Again</button>
        <button type="button" class="ghost-btn" id="btn-menu">Return to Harbor</button>
        <footer class="menu-footer">${GAME_TITLE_VERSIONED}</footer>
      </div>`;
    document.getElementById('btn-respawn')?.addEventListener('click', () => {
      const nick = sanitizeNickname(localStorage.getItem(NICK_KEY) ?? 'Sailor');
      this.hide();
      this.onPlay?.(nick);
    });
    document.getElementById('btn-menu')?.addEventListener('click', () => {
      this.showTitle(mouseSteer, muted);
    });
  }

  hide(): void {
    this.panel.classList.add('hidden');
  }

  private bindTitle(): void {
    const play = () => {
      const raw = (document.getElementById('nick-input') as HTMLInputElement)?.value ?? '';
      const name = sanitizeNickname(raw);
      localStorage.setItem(NICK_KEY, name);
      this.hide();
      this.onPlay?.(name);
    };
    document.getElementById('btn-play')?.addEventListener('click', play);
    document.getElementById('nick-input')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') play();
    });
    document.getElementById('mouse-steer')?.addEventListener('change', (e) => {
      this.onMouseSteerToggle?.((e.target as HTMLInputElement).checked);
    });
    document.getElementById('mute-toggle')?.addEventListener('change', () => {
      this.onMuteToggle?.();
    });
  }
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function escapeAttr(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
