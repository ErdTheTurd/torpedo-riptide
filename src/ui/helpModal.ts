/**
 * /help: a parchment "Commands" scroll listing every local slash command.
 * It is a live overlay like the ICBM chart: it never pauses the match, online or offline,
 * and nothing here is sent to other players.
 */

type HelpEntry = {
  /** What the row shows. */
  label: string;
  /** What gets typed into the command bar when the row is picked. */
  fill: string;
  desc: string;
};

export const HELP_COMMANDS: readonly HelpEntry[] = [
  {
    label: '/god-mode [on|off]',
    fill: '/god-mode',
    desc: 'Invincibility, rapid broadsides, heat-seeking island-dodging torpedoes, and ICBM chart. Also burns enemy ships within 50m (your /fleet escorts and /friendly teammates are spared).',
  },
  {
    label: '/angel [on|off]',
    fill: '/angel',
    desc: 'Middle tier: 2.2x hull, 35% less damage, hull mends over time, faster ship and reloads, 1.6x damage, +2 torpedoes, gentle seeking. You can still be sunk. Turns off /god-mode.',
  },
  {
    label: '/autodrive [on|off]',
    fill: '/autodrive',
    desc: 'Autonomous hunter mode while /god-mode is on.',
  },
  {
    label: '/friendly [on|off]',
    fill: '/friendly',
    desc: 'Stop your weapons and rams from hurting online teammates.',
  },
  {
    label: '/ghost [on|off]',
    fill: '/ghost',
    desc: 'Phantom hull: sail straight through islands and ships; bots and heat seekers cannot see you.',
  },
  {
    label: '/speed [multiplier]',
    fill: '/speed',
    desc: 'Set your ship speed from 0.5x to 5x. Try /speed 2.5, or /speed reset.',
  },
  {
    label: '/size [multiplier]',
    fill: '/size',
    desc: 'Scale your ship from 0.4x to 3x, hull and hitbox. Try /size 2, or /size reset.',
  },
  {
    label: '/give coins [amount]',
    fill: '/give coins',
    desc: 'Deposit coins into your Shipwright balance.',
  },
  {
    label: '/tp [bounty] · /tp here [name]',
    fill: '/tp',
    desc: 'Open the sea chart and tap water to teleport, or warp near the Bounty leader. /tp here pulls every other ship to you; /tp here <name> pulls one ship.',
  },
  {
    label: '/magnet [on|off]',
    fill: '/magnet',
    desc: 'Pull nearby gold, repair crates, powder and torpedo crates into your hull.',
  },
  {
    label: '/freeze',
    fill: '/freeze',
    desc: 'Freeze bots and enemy ships in place for 10 seconds. Spares /friendly teammates.',
  },
  {
    label: '/fleet [on|off]',
    fill: '/fleet',
    desc: 'Three mini escort ships sail in formation and fire when you fire. Also /clone.',
  },
  {
    label: '/weather [calm|storm|whirlpool]',
    fill: '/weather',
    desc: 'Clear seas, a rolling storm with gusting wind, or whirlpools that sling ships and curve shots.',
  },
  {
    label: '/nuke',
    fill: '/nuke',
    desc: 'Drop an ICBM on every enemy ship at once. You, your /fleet escorts and /friendly teammates are spared. Also /nukeall.',
  },
  {
    label: '/mines [1-8|clear]',
    fill: '/mines',
    desc: 'Lay keg-mines astern (3 by default). They arm in a moment and blow up enemy ships that sail close. They never hurt you or /friendly teammates.',
  },
  {
    label: '/swap [name]',
    fill: '/swap',
    desc: 'Trade places with another ship. Bare /swap picks the nearest ship, or the Bounty leader if none is close.',
  },
  {
    label: '/wind [flip|n|ne|e|se|s|sw|w|nw|calm|gale]',
    fill: '/wind',
    desc: 'Flip the wind round, point it at a compass heading, or make it calm or gale. /wind auto lets the sea drift it again.',
  },
  {
    label: '/kraken [off]',
    fill: '/kraken',
    desc: 'Summon the Kraken just ahead of you to fight it now. /kraken off sends it back down. It also rises on its own about a minute into a match.',
  },
  {
    label: '/cannon [1-20]',
    fill: '/cannon',
    desc: 'Cannonballs per broadside, from 1 to 20. /cannon reset for your ship default.',
  },
  {
    label: '/icbm',
    fill: '/icbm',
    desc: 'Open the ICBM chart to lock on to a ship and launch a strike. Works with /god-mode (unlimited), or buy 5 uses in the Shipwright shop for 1M coins.',
  },
  {
    label: '/help',
    fill: '/help',
    desc: 'Show this command list.',
  },
];

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export class HelpModal {
  readonly el: HTMLElement;
  private closeBtn: HTMLButtonElement;
  private openState = false;
  private returnFocus: HTMLElement | null = null;
  onOpenChange: ((open: boolean) => void) | null = null;
  /** A command row was picked: close the list and put this text in the command bar. */
  onPick: ((fill: string) => void) | null = null;

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'help-overlay hidden';
    const rows = HELP_COMMANDS.map(
      (c, i) =>
        '<li><button type="button" class="help-row" data-fill="' +
        escapeHtml(c.fill) +
        '" data-i="' +
        i +
        '"><span class="help-cmd">' +
        escapeHtml(c.label) +
        '</span><span class="help-desc">' +
        escapeHtml(c.desc) +
        '</span></button></li>',
    ).join('');
    this.el.innerHTML = [
      '<div class="parchment-scroll help-scroll">',
      '  <div class="scroll-rod top" aria-hidden="true"></div>',
      '  <div class="menu-card chart-panel help-card" role="dialog" aria-modal="true" aria-labelledby="help-title" tabindex="-1">',
      '    <div class="chart-ornament" aria-hidden="true"></div>',
      '    <h2 id="help-title" class="help-title">Commands</h2>',
      '    <p class="help-sub">Press <span class="help-key">/</span> to open the command bar, then type one of these.</p>',
      '    <ul class="help-list">' + rows + '</ul>',
      '    <p class="help-hint">Pick a command to put it in the command bar.</p>',
      '    <button type="button" class="help-close">Close</button>',
      '  </div>',
      '  <div class="scroll-rod bottom" aria-hidden="true"></div>',
      '</div>',
    ].join('\n');
    this.closeBtn = this.el.querySelector('.help-close') as HTMLButtonElement;
    root.append(this.el);

    this.closeBtn.addEventListener('click', () => this.close());
    // Clicking the sea outside the scroll closes it.
    this.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const t = e.target as Node | null;
      const scroll = this.el.querySelector('.help-scroll');
      if (t && scroll && !scroll.contains(t)) this.close();
    });
    for (const row of this.el.querySelectorAll<HTMLButtonElement>('.help-row')) {
      row.addEventListener('click', () => {
        const fill = row.dataset.fill ?? '/';
        this.close();
        this.onPick?.(fill);
      });
    }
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

  open(): void {
    if (this.openState) return;
    this.openState = true;
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.el.classList.remove('hidden');
    this.onOpenChange?.(true);
    window.setTimeout(() => {
      if (this.openState) this.closeBtn.focus({ preventScroll: true });
    }, 0);
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.el.classList.add('hidden');
    this.onOpenChange?.(false);
    if (this.returnFocus && this.returnFocus !== document.body && document.contains(this.returnFocus)) {
      this.returnFocus.blur();
    }
    this.returnFocus = null;
  }
}
