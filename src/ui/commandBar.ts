/**
 * Local slash-command bar. Nothing typed here is sent to other players or kept in a log:
 * it only runs local commands like /god-mode.
 */
export type CommandResult = { ok: boolean; message: string };

export class CommandBar {
  readonly el: HTMLFormElement;
  private input: HTMLInputElement;
  private openState = false;
  onCommand: ((cmd: string, args: string[]) => CommandResult) | null = null;
  onOpenChange: ((open: boolean) => void) | null = null;
  onNotice: ((msg: string) => void) | null = null;

  constructor(root: HTMLElement) {
    this.el = document.createElement('form');
    this.el.className = 'command-bar chart-panel hidden';
    this.el.setAttribute('autocomplete', 'off');
    this.el.innerHTML = `
      <label class="command-label" for="command-input">Command</label>
      <input id="command-input" class="command-input" type="text" maxlength="40"
        spellcheck="false" autocapitalize="off" autocomplete="off" enterkeyhint="go"
        aria-label="Command" placeholder="/god-mode" />
      <button type="submit" class="command-go">Run</button>
    `;
    this.input = this.el.querySelector('input') as HTMLInputElement;
    root.append(this.el);

    this.el.addEventListener('submit', (e) => {
      e.preventDefault();
      this.run(this.input.value);
    });
    // Keep every key inside the bar: gameplay controls and Esc-to-pause never see them.
    const swallow = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.type === 'keydown' && e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    };
    this.input.addEventListener('keydown', swallow);
    this.input.addEventListener('keyup', swallow);
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    document.addEventListener(
      'pointerdown',
      (e) => {
        const t = e.target as Element | null;
        if (!this.openState || this.el.contains(t as Node) || t?.closest?.('.hud-cmd-btn')) return;
        this.close();
      },
      true,
    );
  }

  isOpen(): boolean {
    return this.openState;
  }

  open(prefill = '/'): void {
    if (this.openState) return;
    this.openState = true;
    this.el.classList.remove('hidden');
    this.input.value = prefill;
    this.onOpenChange?.(true);
    // Focus after the opening key event so its '/' is not typed twice.
    window.setTimeout(() => {
      if (!this.openState) return;
      this.input.focus({ preventScroll: true });
      const n = this.input.value.length;
      this.input.setSelectionRange(n, n);
    }, 0);
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.el.classList.add('hidden');
    this.input.value = '';
    this.input.blur();
    this.onOpenChange?.(false);
  }

  private run(raw: string): void {
    const text = raw.trim().replace(/^\/+/, '').toLowerCase();
    this.close();
    if (!text) return;
    const [cmd = '', ...args] = text.split(/\s+/);
    const res = this.onCommand?.(cmd, args) ?? { ok: false, message: 'Unknown command' };
    this.onNotice?.(res.message);
  }
}

/** Parses /god-mode [on|off]. Returns the new state, or null if the args are not understood. */
export function parseGodModeArgs(args: string[], current: boolean): boolean | null {
  const a = args[0];
  if (a === undefined || a === 'toggle') return !current;
  if (a === 'on' || a === '1' || a === 'true') return true;
  if (a === 'off' || a === '0' || a === 'false') return false;
  return null;
}
