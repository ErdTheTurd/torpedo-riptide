/**
 * Local slash-command bar. Nothing typed here is sent to other players or kept in a log:
 * it only runs local commands like /god-mode, /ghost, /speed, /size and /give coins.
 */
import { CMD_SIZE_MAX, CMD_SIZE_MIN, CMD_SPEED_MAX, CMD_SPEED_MIN, clampCmdSize, clampCmdSpeed } from '../game/constants';
export type CommandResult = {
  ok: boolean;
  message: string;
  /** Ask the bar to stay open and switch to a parchment prompt (Deposit coins, Speed, Size, Cannons or Weather), or to show /help. */
  prompt?: 'deposit' | 'speed' | 'size' | 'help' | 'cannon' | 'weather';
};

type BarMode = 'command' | 'deposit' | 'speed' | 'size' | 'cannon' | 'weather';

/** Label, placeholder and button text for each prompt the bar can switch to. */
const PROMPTS: Record<Exclude<BarMode, 'command'>, { label: string; hint: string; go: string; aria: string; numeric: boolean }> = {
  deposit: { label: 'Deposit coins', hint: 'Amount (e.g. 1000000 or 10m)', go: 'Deposit', aria: 'Amount of coins to deposit', numeric: true },
  speed: { label: 'Speed multiplier', hint: 'Multiplier (' + CMD_SPEED_MIN + ' to ' + CMD_SPEED_MAX + ', default 1)', go: 'Set', aria: 'Speed multiplier', numeric: true },
  size: { label: 'Size multiplier', hint: 'Multiplier (' + CMD_SIZE_MIN + ' to ' + CMD_SIZE_MAX + ', default 1)', go: 'Set', aria: 'Size multiplier', numeric: true },
  cannon: { label: 'Cannons per broadside', hint: 'Number (1 to 20, or reset)', go: 'Set', aria: 'Cannons per broadside', numeric: false },
  weather: { label: 'Weather', hint: 'calm, storm, or whirlpool', go: 'Set', aria: 'Weather: calm, storm, or whirlpool', numeric: false },
};

export class CommandBar {
  readonly el: HTMLFormElement;
  private input: HTMLInputElement;
  private label: HTMLLabelElement;
  private go: HTMLButtonElement;
  private error: HTMLElement;
  private openState = false;
  private mode: BarMode = 'command';
  onCommand: ((cmd: string, args: string[]) => CommandResult) | null = null;
  /** Called when the Deposit prompt is submitted. Return ok=false to keep the prompt open with an error. */
  onDeposit: ((amountText: string) => CommandResult) | null = null;
  /** Called when the Speed or Size multiplier prompt is submitted. Return ok=false to keep the prompt open with an error. */
  onMultiplier: ((kind: 'speed' | 'size', text: string) => CommandResult) | null = null;
  /** Called when the /cannon or /weather prompt is submitted. */
  onPromptSubmit: ((mode: 'cannon' | 'weather', text: string) => CommandResult) | null = null;
  onOpenChange: ((open: boolean) => void) | null = null;
  onNotice: ((msg: string) => void) | null = null;
  /** Called when /help (or /?) is run and the bar has closed. */
  onHelp: (() => void) | null = null;

  constructor(root: HTMLElement) {
    this.el = document.createElement('form');
    this.el.className = 'command-bar chart-panel hidden';
    this.el.setAttribute('autocomplete', 'off');
    this.el.innerHTML = [
      '<label class="command-label" for="command-input">Command</label>',
      '<input id="command-input" class="command-input" type="text" maxlength="40"',
      '  spellcheck="false" autocapitalize="off" autocomplete="off" enterkeyhint="go"',
      '  aria-label="Command" placeholder="" />',
      '<button type="submit" class="command-go">Run</button>',
      '<div class="command-error hidden" role="alert"></div>',
    ].join('\n');
    this.input = this.el.querySelector('input') as HTMLInputElement;
    this.label = this.el.querySelector('label') as HTMLLabelElement;
    this.go = this.el.querySelector('button') as HTMLButtonElement;
    this.error = this.el.querySelector('.command-error') as HTMLElement;
    root.append(this.el);

    this.el.addEventListener('submit', (e) => {
      e.preventDefault();
      this.run(this.input.value);
    });
    this.input.addEventListener('input', () => this.setError(''));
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
        if (!this.openState || this.el.contains(t as Node) || t?.closest?.('.hud-cmd-btn, .menu-cmd-btn')) return;
        this.close();
      },
      true,
    );
  }

  isOpen(): boolean {
    return this.openState;
  }

  isDepositPrompt(): boolean {
    return this.openState && this.mode === 'deposit';
  }

  /** True while any parchment prompt (Deposit, Speed, Size, Cannons, Weather) is showing instead of the plain command box. */
  isPrompt(): boolean {
    return this.openState && this.mode !== 'command';
  }

  open(prefill = '/'): void {
    if (this.openState) return;
    this.openState = true;
    this.setMode('command');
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
    this.setMode('command');
    this.input.blur();
    this.onOpenChange?.(false);
  }

  private setMode(mode: BarMode): void {
    this.mode = mode;
    const p = mode === 'command' ? null : PROMPTS[mode];
    // The prompts share the Deposit layout; the plain command box always goes back to an empty placeholder.
    this.el.classList.toggle('deposit-mode', !!p);
    this.label.textContent = p ? p.label : 'Command';
    this.input.placeholder = p ? p.hint : '';
    this.input.setAttribute('aria-label', p ? p.aria : 'Command');
    this.input.inputMode = p?.numeric ? 'decimal' : 'text';
    this.go.textContent = p ? p.go : 'Run';
    this.setError('');
  }

  private setError(msg: string): void {
    this.error.textContent = msg;
    this.error.classList.toggle('hidden', !msg);
  }

  private enterPrompt(mode: Exclude<BarMode, 'command'>): void {
    this.setMode(mode);
    this.input.value = '';
    window.setTimeout(() => {
      if (this.isPrompt()) this.input.focus({ preventScroll: true });
    }, 0);
  }

  private run(raw: string): void {
    if (this.mode !== 'command') {
      const mode = this.mode;
      const res =
        (mode === 'deposit'
          ? this.onDeposit?.(raw)
          : mode === 'speed' || mode === 'size'
            ? this.onMultiplier?.(mode, raw)
            : this.onPromptSubmit?.(mode, raw.trim().toLowerCase())) ?? { ok: false, message: 'Unknown command' };
      if (!res.ok) {
        this.setError(res.message);
        this.input.select();
        return;
      }
      this.close();
      this.onNotice?.(res.message);
      return;
    }
    const text = raw.trim().replace(/^\/+/, '').trim();
    if (!text) {
      this.close();
      return;
    }
    const [cmd = '', ...args] = text.toLowerCase().split(/\s+/);
    const res = this.onCommand?.(cmd, args) ?? { ok: false, message: 'Unknown command' };
    if (res.prompt && res.prompt !== 'help') {
      this.enterPrompt(res.prompt);
      return;
    }
    if (res.prompt === 'help') {
      this.close();
      this.onHelp?.();
      return;
    }
    this.close();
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

/** Parses /friendly [on|off]. Same rules as /god-mode. */
export function parseFriendlyArgs(args: string[], current: boolean): boolean | null {
  return parseGodModeArgs(args, current);
}

/** Parses /autodrive [on|off]. Same rules as /god-mode. */
export function parseAutoDriveArgs(args: string[], current: boolean): boolean | null {
  return parseGodModeArgs(args, current);
}

/** Parses /ghost [on|off]. Same rules as /god-mode. */
export function parseGhostArgs(args: string[], current: boolean): boolean | null {
  return parseGodModeArgs(args, current);
}

export type MultiplierParse = { kind: 'prompt' } | { kind: 'value'; value: number } | { kind: 'invalid' };

/**
 * Parses the argument of /speed or /size: nothing opens the prompt; a number ("2.5", "2.5x", ".5") sets it
 * (clamped to the command's range and snapped to 0.05); "reset" / "default" / "normal" / "off" return to 1x.
 */
export function parseMultiplier(args: string[], kind: 'speed' | 'size'): MultiplierParse {
  const raw = args.join(' ').trim().toLowerCase();
  if (!raw) return { kind: 'prompt' };
  return parseMultiplierText(raw, kind);
}

/** The text typed into the Speed or Size prompt. An empty line takes the default, 1x, as the hint says. */
export function parseMultiplierText(text: string, kind: 'speed' | 'size'): MultiplierParse {
  const raw = text.trim().toLowerCase();
  if (!raw) return { kind: 'value', value: 1 };
  if (raw === 'reset' || raw === 'default' || raw === 'normal' || raw === 'off') return { kind: 'value', value: 1 };
  const m = /^(\d+(?:\.\d+)?|\.\d+)\s*x?$/.exec(raw);
  if (!m) return { kind: 'invalid' };
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return { kind: 'invalid' };
  return { kind: 'value', value: kind === 'speed' ? clampCmdSpeed(n) : clampCmdSize(n) };
}

/** "2.5x" / "2x" / "1x" for toasts and chips. */
export function formatMultiplier(v: number): string {
  return String(Number(v.toFixed(2))) + 'x';
}

/** Largest coin balance/deposit we allow, so nothing ever turns into Infinity. */
export const MAX_COIN_AMOUNT = 999_999_999_999;

export type GiveCoinsParse =
  | { kind: 'other' }
  | { kind: 'prompt' }
  | { kind: 'amount'; amount: number }
  | { kind: 'invalid' };

/**
 * Recognizes /give coins, give coins, /give-coins, /givecoins (case-insensitive), with an
 * optional amount on the same line. tokens are the whitespace-split words, lowercased,
 * leading slashes removed.
 */
export function parseGiveCoins(tokens: string[]): GiveCoinsParse {
  if (tokens.length === 0) return { kind: 'other' };
  const joined = tokens.join(' ');
  const m = /^(?:give[\s_-]*coins)(?:\s+(.*))?$/.exec(joined);
  if (!m) return { kind: 'other' };
  const rest = (m[1] ?? '').trim();
  if (!rest) return { kind: 'prompt' };
  const amount = parseCoinAmount(rest);
  return amount === null ? { kind: 'invalid' } : { kind: 'amount', amount };
}

/**
 * Parses a coin amount: plain positive integers with optional comma/underscore separators
 * ("250000", "1,000,000", "1_000") or shorthand k/m/b ("500k", "1m", "10m", "1.5b").
 * Returns a whole number in [1, MAX_COIN_AMOUNT], or null when invalid/zero/negative.
 */
export function parseCoinAmount(raw: string): number | null {
  let s = raw.trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  // Comma/underscore thousands separators must be in groups of three.
  if (/^\d{1,3}([,_]\d{3})+(\.\d+)?[kmb]?$/.test(s)) s = s.replace(/[,_]/g, '');
  const m = /^(\d+(?:\.\d+)?|\.\d+)([kmb])?$/.exec(s);
  if (!m) return null;
  const base = Number(m[1]);
  if (!Number.isFinite(base)) return null;
  // Plain amounts must be whole numbers; decimals only make sense with k/m/b.
  if (!m[2] && !Number.isInteger(base)) return null;
  const mult = m[2] === 'k' ? 1_000 : m[2] === 'm' ? 1_000_000 : m[2] === 'b' ? 1_000_000_000 : 1;
  const value = base * mult;
  if (!Number.isFinite(value)) return MAX_COIN_AMOUNT;
  const whole = Math.floor(value + 1e-6);
  if (whole <= 0) return null;
  return Math.min(whole, MAX_COIN_AMOUNT);
}

/** Parses /magnet, /fleet [on|off]. Same rules as /god-mode. */
export function parseToggleArgs(args: string[], current: boolean): boolean | null {
  return parseGodModeArgs(args, current);
}

/** /cannon value: 1..20, or reset/default/0 for the ship default (0). null when not understood. */
export function parseCannonCount(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (s === 'reset' || s === 'default' || s === 'off' || s === '0') return 0;
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  if (n < 1) return null;
  return Math.min(20, n);
}

/** /weather value. null when not understood. */
export function parseWeather(raw: string): 'calm' | 'storm' | 'whirlpool' | null {
  const s = raw.trim().toLowerCase();
  if (s === 'calm' || s === 'clear') return 'calm';
  if (s === 'storm' || s === 'rain') return 'storm';
  if (s === 'whirlpool' || s === 'whirlpools') return 'whirlpool';
  return null;
}
