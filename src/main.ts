import { COSMETICS_BACKUP_KEY, COSMETICS_KEY, DT, MUTE_KEY, NICK_KEY } from './game/constants';
import {
  claimFirstSailBonus,
  computeCoinReward,
  grantCoins,
  icbmUsesLeft,
  loadCosmetics,
  spendIcbmUse,
  reloadCosmetics,
  type CoinBreakdown,
} from './game/cosmetics';
import { loadDifficulty, saveDifficulty, type DifficultyId } from './game/difficulty';
import { AutoDrive } from './game/autodrive';
import { loadNextChallengeIds, MatchChallenges, rollNextChallengeIds } from './game/challenges';
import { KRAKEN_KILL_COINS } from './game/kraken';
import { choosePath, chooseUpgrade, createWorld, launchNuke, stepSim } from './game/sim';
import type { InputState, ShipPath, WorldState } from './game/types';
import { emptyInput } from './game/types';
import { Sfx } from './audio/sfx';
import { InputManager } from './input/inputManager';
import { NET } from './net/config';
import { OnlineGame } from './net/onlineGame';
import type { QualitySetting } from './render/quality';
import { Renderer } from './render/renderer';
import { Hud } from './ui/hud';
import { Menu } from './ui/menu';
import {
  CommandBar,
  MAX_COIN_AMOUNT,
  parseCoinAmount,
  parseAutoDriveArgs,
  formatMultiplier,
  parseFriendlyArgs,
  parseGhostArgs,
  parseGiveCoins,
  parseGodModeArgs,
  parseMultiplier,
  parseMultiplierText,
  parseCannonCount,
  parseToggleArgs,
  parseWeather,
} from './ui/commandBar';
import { formatCoinsShort } from './game/metaProgress';
import { IcbmChart } from './ui/icbmChart';
import { HelpModal } from './ui/helpModal';
import { TpChart } from './ui/tpChart';
import {
  applyShipCommand,
  parseMinesArgs,
  parseSwapArgs,
  parseTpArgs,
  parseWindArgs,
  type CommandOutcome,
  type ShipCommand,
} from './game/commands';
import { ShipwrightShop } from './ui/shop';
import { GAME_TITLE_VERSIONED } from './version';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;

const renderer = new Renderer(canvas);
const input = new InputManager(canvas, (x, y) => renderer.worldFromScreen(x, y));
const sfx = new Sfx();
const menu = new Menu(uiRoot);
const hud = new Hud(uiRoot);
const shop = new ShipwrightShop(uiRoot);
const commandBar = new CommandBar(uiRoot);
const icbm = new IcbmChart(uiRoot);
const helpModal = new HelpModal(uiRoot);
const tpChart = new TpChart(uiRoot);

let world: WorldState | null = null;
let playing = false;
let paused = false;
let deathDelay = 0;
let accum = 0;
let last = performance.now();
let latestInput: InputState = emptyInput();
let ambience: WorldState = createWorld('Harbor', 42, { applyShopMeta: false, kraken: false });
/** Prevents double-paying coins if death, quit, and pagehide all fire. */
let runCashedOut = false;
let online: OnlineGame | null = null;
let onlineActive = false;
/** This match's three Match Challenges (null on menus). Coins are deposited the moment one is met. */
let challenges: MatchChallenges | null = null;

function beginChallenges(): void {
  const m = new MatchChallenges(loadNextChallengeIds());
  m.onComplete = (c) => {
    grantCoins(loadCosmetics(), c.def.coins);
    refreshCoinDisplays();
    hud.showToast('Challenge complete: +' + c.def.coins + ' coins');
  };
  challenges = m;
  hud.setChallenges(m);
}

/** Closes out this match's challenges: returns the summary for the match-over card and rolls the next three. */
function finishChallenges(): { done: ReturnType<MatchChallenges['completed']>; total: number; coins: number } | undefined {
  const m = challenges;
  if (!m) return undefined;
  challenges = null;
  hud.setChallenges(null);
  rollNextChallengeIds();
  return { done: m.completed(), total: m.list.length, coins: m.coinsEarned };
}

/** After each sim step (offline) or displayed frame (online): Match Challenges progress and the Kraken's bounty. */
function afterStep(w: WorldState, dt: number): void {
  challenges?.update(w, dt);
  for (const e of w.events) {
    if (e.type === 'kraken_die' && e.value === 1 && e.attackerId != null && e.attackerId === w.playerId) {
      grantCoins(loadCosmetics(), KRAKEN_KILL_COINS);
      refreshCoinDisplays();
      hud.showToast('Kraken slain: +' + KRAKEN_KILL_COINS + ' coins');
    }
  }
}
/** /god-mode toggle for this tab. Applies to the local ship offline and online (sent in input flags). */
let godMode = false;
/** /angel toggle for this tab: stronger than regular, weaker than /god-mode. Never on together with /god-mode. */
let angelMode = false;
/** /friendly toggle: your shots, rams, homing and ICBMs spare your lobby teammates. */
let friendlyMode = false;
/** /god-mode Auto Drive: the ship hunts hands-free. Always off outside god mode and outside a match. */
let autoDriveOn = false;
/** /ghost: a phantom hull that sails through islands and ships and that bots and heat seekers ignore. */
let ghostMode = false;
/** /speed and /size multipliers (1 = stock). They persist for this tab, so a value set on the menu applies to the next match. */
let speedMult = 1;
let sizeMult = 1;
/** Ship id locked in the ICBM chart right now (null = none). The chart owns it; this just mirrors it for the sim and the net. */
let icbmLockId: number | null = null;
let wasLockedOnMe = false;
/** Bought ICBM uses left (1M Shipwright pack = 5). Mirrors localStorage; lets /icbm work without /god-mode. */
let icbmUses = icbmUsesLeft();
/** Set when the chart was opened through /icbm, so running out of uses closes it (the god-mode ICBM button leaves it open). */
let icbmOpenedByCommand = false;

/** True when this tab may use the ICBM chart: /god-mode, or bought ICBM uses left. */
function icbmAllowed(): boolean {
  return godMode || icbmUses > 0;
}

/** Re-read bought uses, and push the result to the HUD button, the chart and the online permit. */
function refreshIcbmUses(): void {
  icbmUses = icbmUsesLeft();
  hud.setIcbmUses(playing ? icbmUses : 0);
  online?.setIcbmPermit(icbmUses > 0);
  icbm.setUses(godMode ? null : icbmUses);
  applyLocalCommandState();
}

function openIcbmChart(byCommand: boolean): void {
  if (!icbmAllowed() || !playing || paused || !world || shop.isOpen()) return;
  if (commandBar.isOpen()) commandBar.close();
  if (tpChart.isOpen()) tpChart.close();
  icbmOpenedByCommand = byCommand;
  refreshIcbmUses();
  icbm.open(() => world);
}

const autoDrive = new AutoDrive();
/** /magnet, /fleet and /cannon for the current run (they reset when a new run starts). */
let magnetOn = false;
let fleetOn = false;
let cannonCount = 0;

function resetRunCommands(): void {
  magnetOn = false;
  fleetOn = false;
  cannonCount = 0;
  tpChart.close();
  hud.setCommandChips(false, false, 0);
}

/** Text shown on a client, where the host applies the command a moment later. */
function describeCommand(cmd: ShipCommand): string {
  switch (cmd.k) {
    case 'tp':
      return 'Teleported';
    case 'tpBounty':
      return 'Teleporting near the Bounty leader';
    case 'tpHere':
      return 'Teleporting ships to you';
    case 'tpHereNamed':
      return 'Teleporting ' + cmd.name + ' to you';
    case 'magnet':
      return cmd.on ? 'Magnet on' : 'Magnet off';
    case 'freeze':
      return 'Froze enemies for 10s';
    case 'fleet':
      return cmd.on ? 'Fleet on: 3 escorts' : 'Fleet dismissed';
    case 'weather':
      return cmd.kind === 'calm' ? 'Seas calm' : cmd.kind === 'storm' ? 'Storm rolling in' : 'Whirlpools spinning up';
    case 'cannon':
      return cmd.n > 0 ? cmd.n + ' cannons per broadside' : 'Cannons reset';
    case 'nuke':
      return 'Nuke away: every enemy marked. You and friendlies are spared';
    case 'mines':
      return 'Laying ' + cmd.n + (cmd.n === 1 ? ' keg-mine' : ' keg-mines') + ' astern';
    case 'minesClear':
      return 'Clearing your mines';
    case 'swap':
      return 'Swapping places with the nearest ship';
    case 'swapNamed':
      return 'Swapping places with ' + cmd.name;
    case 'wind':
      return cmd.w === 'flip' ? 'Wind swinging round' : cmd.w === 'calm' ? 'Wind dies to a whisper' : cmd.w === 'gale' ? 'A gale whips up' : cmd.w === 'auto' ? 'Wind back to its own devices' : 'Wind swinging round';
    case 'kraken':
      return cmd.on ? 'The Kraken stirs ahead' : 'The Kraken sinks back into the deep';
  }
}

/** Runs /tp, /magnet, /freeze, /fleet, /weather or /cannon on your ship, offline or online. */
function runShipCommand(cmd: ShipCommand): CommandOutcome {
  if (!playing || !world) return { ok: false, message: 'Works during a match' };
  let res: CommandOutcome;
  if (onlineActive && online) {
    res = online.runCommand(cmd);
    if (res.ok && !res.message) res = { ok: true, message: describeCommand(cmd) };
  } else {
    res = applyShipCommand(world, world.playerId, cmd);
  }
  if (res.ok) {
    if (cmd.k === 'magnet') magnetOn = cmd.on;
    if (cmd.k === 'fleet') fleetOn = cmd.on;
    if (cmd.k === 'cannon') cannonCount = cmd.n;
    hud.setCommandChips(magnetOn, fleetOn, cannonCount);
  }
  return res;
}

tpChart.onOpenChange = (open) => {
  input.suspended = open || commandBar.isOpen() || helpModal.isOpen();
  input.clearHeld();
};
tpChart.onTeleport = (x, y) => {
  const res = runShipCommand({ k: 'tp', x, y });
  hud.showToast(res.message);
};
tpChart.onBounty = () => {
  const res = runShipCommand({ k: 'tpBounty' });
  hud.showToast(res.message);
};

function openTpChart(): void {
  if (!playing || paused || !world) return;
  icbm.close();
  tpChart.open(() => world);
}

function resize(): void {
  renderer.resize();
}
window.addEventListener('resize', resize);
resize();

renderer.quality.onAutoDrop = (msg) => {
  hud.showToast(msg);
  menu.updateQualityButtons(renderer.quality.setting, renderer.quality.effective);
};

menu.onMouseSteerToggle = (on) => input.setMouseSteer(on);
menu.onMuteToggle = (wantMute) => sfx.setMuted(wantMute);
menu.onQualityChange = (q: QualitySetting) => {
  renderer.quality.setSetting(q);
  menu.updateQualityButtons(renderer.quality.setting, renderer.quality.effective);
};
menu.onResume = () => togglePause(false);
menu.onReturnToHarbor = () => {
  void returnToHarbor();
};
menu.onStartNow = () => online?.requestStartNow();
menu.onPickTeam = (team) => online?.setTeam(team);
menu.onCancelOnline = () => {
  void cancelOnlineToTitle();
};

menu.onPlay = (name) => {
  void sfx.unlock();
  if (menu.loadPlayMode() === 'online') {
    void beginOnline(name);
  } else {
    startRun(name);
  }
};

let callsignDraft: string | null = null;
menu.onOpenShop = () => {
  callsignDraft = (document.getElementById('nick-input') as HTMLInputElement | null)?.value ?? null;
  menu.hide();
  shop.open();
};
shop.onClose = () => {
  menu.showTitle(
    input.mouseSteer,
    sfx.muted,
    renderer.quality.setting,
    renderer.quality.effective,
    callsignDraft ?? undefined,
  );
  callsignDraft = null;
};
shop.onChange = () => {
  // Purse / equipped loadout already persisted inside the shop helpers.
  refreshIcbmUses();
};

hud.setSettingsHandler(() => {
  if (playing) togglePause(!paused);
});
function setAutoDrive(on: boolean): void {
  const next = on && godMode && playing;
  if (next !== autoDriveOn) autoDrive.reset();
  autoDriveOn = next;
  hud.setAutoDriveActive(next);
  if (next) input.clearHeld();
}

/** The local player's input for one tick: your hands, or Auto Drive's when it is on. */
function sampleInput(): InputState {
  const manual = input.sample();
  if (!autoDriveOn || !godMode || !world || world.gameOver) return manual;
  return autoDrive.compute(world, manual, performance.now() / 1000);
}

hud.setAutoDriveHandler(() => {
  if (!godMode || !playing) return;
  setAutoDrive(!autoDriveOn);
  hud.showToast(autoDriveOn ? 'Auto Drive on. Hunting.' : 'Auto Drive off. Helm is yours.');
});

function setGodMode(on: boolean): void {
  godMode = on;
  // /god-mode and /angel never sail together.
  if (on && angelMode) setAngelMode(false);
  online?.setGodMode(on);
  applyLocalGodMode();
  hud.setGodBadge(on && playing);
  if (!on) {
    // Bought ICBM uses keep the chart available after /god-mode goes off.
    if (!(icbmUses > 0)) icbm.close();
    setAutoDrive(false);
  }
  refreshIcbmUses();
}

icbm.isFriendly = () => friendlyMode;
icbm.onLockChange = (id) => {
  icbmLockId = id;
  online?.setIcbmLock(id);
  applyLocalCommandState();
};
icbm.onProtected = () => hud.showToast('Teammate protected (/friendly)');
icbm.onOpenChange = (open) => {
  input.suspended = open;
  input.clearHeld();
};
icbm.onLaunch = (targetId, name) => {
  if (!icbmAllowed() || !world || !playing) return;
  // Outside /god-mode a launch spends one bought use, saved at once.
  const spend = !godMode;
  if (spend && icbmUsesLeft() <= 0) {
    refreshIcbmUses();
    hud.showToast('Out of ICBMs. Buy 5 more in the Shipwright shop for 1M coins.');
    return;
  }
  const ok =
    onlineActive && online ? online.launchNuke(targetId) : launchNuke(world, world.playerId, targetId);
  if (ok && spend) {
    spendIcbmUse();
    refreshIcbmUses();
  }
  if (ok && spend && icbmUses <= 0) {
    hud.showToast(`ICBM launched at ${name}. That was your last one: buy 5 more in the Shipwright shop for 1M.`);
    if (icbmOpenedByCommand) icbm.close();
    return;
  }
  hud.showToast(ok ? (spend ? `ICBM launched at ${name} (${icbmUses} left)` : `ICBM launched at ${name}`) : 'ICBM not launched');
};
hud.setIcbmHandler(() => openIcbmChart(false));

function setFriendlyMode(on: boolean): void {
  friendlyMode = on;
  online?.setFriendly(on);
  applyLocalFriendly();
  hud.setFriendlyBadge(on);
}

function applyLocalFriendly(): void {
  if (!world || onlineActive) return;
  const me = world.ships.find((s) => s.id === world!.playerId);
  if (me) me.friendly = friendlyMode;
}

/** Offline: put /ghost, /speed, /size and the ICBM lock on the local ship. Online, OnlineGame does this for the host and the wire does it for guests. */
function applyLocalCommandState(): void {
  if (!world || onlineActive) return;
  const me = world.ships.find((s) => s.id === world!.playerId);
  if (!me) return;
  me.ghost = ghostMode;
  me.cmdSpeed = speedMult;
  me.cmdSize = sizeMult;
  me.icbmPermit = icbmUses > 0;
  me.icbmLockId = godMode || icbmUses > 0 ? icbmLockId : null;
}

function setGhostMode(on: boolean): void {
  ghostMode = on;
  online?.setGhost(on);
  applyLocalCommandState();
  hud.setGhostBadge(on);
}

function setSpeedMult(v: number): void {
  speedMult = v;
  online?.setSpeed(v);
  applyLocalCommandState();
}

function setSizeMult(v: number): void {
  sizeMult = v;
  online?.setSize(v);
  applyLocalCommandState();
}

/** Toast suffix when a command is typed outside a match: the setting is kept and applies once you sail. */
function nextMatchNote(): string {
  return playing ? '' : ' (applies next match)';
}

const MULT_HELP = {
  speed: 'Enter a number from 0.5 to 5, or reset',
  size: 'Enter a number from 0.4 to 3, or reset',
} as const;

function applyMultiplier(kind: 'speed' | 'size', value: number): string {
  if (kind === 'speed') setSpeedMult(value);
  else setSizeMult(value);
  return (kind === 'speed' ? 'Speed' : 'Size') + ' set to ' + formatMultiplier(value) + nextMatchNote();
}

/** Raise a toast the first time a lock lands on the local ship, so the target knows to run. */
function noteIncomingLock(w: WorldState): void {
  const me = w.ships.find((s) => s.id === w.playerId);
  const locked = !!me && me.alive && !!me.icbmLocked;
  if (locked && !wasLockedOnMe) hud.showToast('ICBM lock on you!');
  wasLockedOnMe = locked;
}

/** Offline: flag the local ship. Online host/client flagging happens in OnlineGame. */
function applyLocalGodMode(): void {
  if (!world || onlineActive) return;
  const me = world.ships.find((s) => s.id === world!.playerId);
  if (me) me.godMode = godMode;
}

function setAngelMode(on: boolean): void {
  angelMode = on;
  // Turning /angel on puts /god-mode away (and its ICBM chart and Auto Drive with it).
  if (on && godMode) setGodMode(false);
  online?.setAngelMode(on);
  applyLocalAngelMode();
  hud.setAngelBadge(on && playing);
}

/** Offline: flag the local ship with /angel. The sim adds or removes the hull bonus on its next tick. */
function applyLocalAngelMode(): void {
  if (!world || onlineActive) return;
  const me = world.ships.find((s) => s.id === world!.playerId);
  if (me) me.angelMode = angelMode && !godMode;
}

function depositCoins(amount: number): string {
  const save = loadCosmetics();
  const before = Math.max(0, Math.floor(save.coins));
  const next = Math.min(MAX_COIN_AMOUNT, before + amount);
  grantCoins(save, next - before);
  refreshCoinDisplays();
  refreshIcbmUses();
  return 'Deposited ' + formatCoinsShort(next - before) + ' coins';
}

/** Update every visible coin counter (title menu, Shipwright) after a deposit. */
function refreshCoinDisplays(): void {
  const coins = loadCosmetics().coins;
  const menuCoins = document.querySelector('.menu-coins strong');
  if (menuCoins) menuCoins.textContent = String(coins);
  if (shop.isOpen()) shop.refreshView();
}

const INVALID_AMOUNT = 'Enter a positive number';

commandBar.onCommand = (cmd, args) => {
  if (cmd === 'help' || cmd === '?' || cmd === 'commands') {
    return { ok: true, message: '', prompt: 'help' };
  }
  // /icbm only: /nuke is the nuke-all command.
  if (cmd === 'icbm') {
    if (args.length) return { ok: false, message: 'Use /icbm' };
    if (!playing || !world) return { ok: false, message: '/icbm works during a match' };
    refreshIcbmUses();
    if (!icbmAllowed()) {
      return { ok: false, message: 'No ICBMs left. Buy 5 ICBM uses in the Shipwright shop for 1M coins, or enable /god-mode.' };
    }
    if (paused) return { ok: false, message: '/icbm works while sailing, not while paused' };
    // Open after the command bar has closed so it does not undo the input pause.
    window.setTimeout(() => openIcbmChart(true), 0);
    return { ok: true, message: '' };
  }
  if (cmd === 'god-mode' || cmd === 'godmode' || cmd === 'god') {
    const next = parseGodModeArgs(args, godMode);
    if (next === null) return { ok: false, message: 'Use /god-mode, /god-mode on, or /god-mode off' };
    setGodMode(next);
    return { ok: true, message: next ? 'God mode on' : 'God mode off' };
  }
  if (cmd === 'angel') {
    const next = parseGodModeArgs(args, angelMode);
    if (next === null) return { ok: false, message: 'Use /angel, /angel on, or /angel off' };
    setAngelMode(next);
    return {
      ok: true,
      message: (next ? 'Angel mode on: tougher hull, swifter sails, heavier guns' : 'Angel mode off') + nextMatchNote(),
    };
  }
  if (cmd === 'friendly') {
    const next = parseFriendlyArgs(args, friendlyMode);
    if (next === null) return { ok: false, message: 'Use /friendly, /friendly on, or /friendly off' };
    setFriendlyMode(next);
    if (!next) return { ok: true, message: 'Friendly mode off' };
    return {
      ok: true,
      message: onlineActive || online ? 'Friendly mode on' : 'Friendly mode on (applies to online teammates)',
    };
  }
  if (cmd === 'autodrive' || cmd === 'auto-drive') {
    if (!godMode) {
      setAutoDrive(false);
      const toast = 'Auto Drive needs /god-mode first';
      hud.showToast(toast);
      return { ok: false, message: toast };
    }
    const next = parseAutoDriveArgs(args, autoDriveOn);
    if (next === null) return { ok: false, message: 'Use /autodrive, /autodrive on, or /autodrive off' };
    if (!playing) return { ok: false, message: 'Auto Drive works during a match' };
    setAutoDrive(next);
    return { ok: true, message: next ? 'Auto Drive on' : 'Auto Drive off' };
  }
  if (cmd === 'ghost') {
    const next = parseGhostArgs(args, ghostMode);
    if (next === null) return { ok: false, message: 'Use /ghost, /ghost on, or /ghost off' };
    setGhostMode(next);
    return { ok: true, message: (next ? 'Ghost mode on' : 'Ghost mode off') + nextMatchNote() };
  }
  if (cmd === 'speed' || cmd === 'size') {
    const parsed = parseMultiplier(args, cmd);
    if (parsed.kind === 'prompt') return { ok: true, message: '', prompt: cmd };
    if (parsed.kind === 'invalid') return { ok: false, message: MULT_HELP[cmd] };
    return { ok: true, message: applyMultiplier(cmd, parsed.value) };
  }
  if (cmd === 'tp' || cmd === 'teleport') {
    if (!playing || !world) return { ok: false, message: 'Teleport works during a match' };
    const parsed = parseTpArgs(args);
    if (parsed.kind === 'error') return { ok: false, message: parsed.message };
    if (parsed.kind === 'cmd') return runShipCommand(parsed.cmd);
    // Open after the command bar has closed so it does not undo the input pause.
    window.setTimeout(openTpChart, 0);
    return { ok: true, message: '' };
  }
  if (cmd === 'magnet') {
    const next = parseToggleArgs(args, magnetOn);
    if (next === null) return { ok: false, message: 'Use /magnet, /magnet on, or /magnet off' };
    return runShipCommand({ k: 'magnet', on: next });
  }
  if (cmd === 'freeze') {
    return runShipCommand({ k: 'freeze' });
  }
  if (cmd === 'nuke' || cmd === 'nukeall' || cmd === 'nuke-all') {
    return runShipCommand({ k: 'nuke' });
  }
  if (cmd === 'mines' || cmd === 'mine') {
    if (!playing || !world) return { ok: false, message: 'Mines work during a match' };
    const parsed = parseMinesArgs(args);
    return parsed.kind === 'error' ? { ok: false, message: parsed.message } : runShipCommand(parsed.cmd);
  }
  if (cmd === 'swap') {
    if (!playing || !world) return { ok: false, message: 'Swap works during a match' };
    const parsed = parseSwapArgs(args);
    return parsed.kind === 'error' ? { ok: false, message: parsed.message } : runShipCommand(parsed.cmd);
  }
  if (cmd === 'wind') {
    if (!playing || !world) return { ok: false, message: 'Wind works during a match' };
    const parsed = parseWindArgs(args);
    return parsed.kind === 'error' ? { ok: false, message: parsed.message } : runShipCommand(parsed.cmd);
  }
  if (cmd === 'fleet' || cmd === 'clone') {
    const next = parseToggleArgs(args, fleetOn);
    if (next === null) return { ok: false, message: 'Use /fleet, /fleet on, or /fleet off' };
    return runShipCommand({ k: 'fleet', on: next });
  }
  if (cmd === 'weather') {
    if (!args.length) {
      if (!playing || !world) return { ok: false, message: 'Weather works during a match' };
      return { ok: true, message: '', prompt: 'weather' };
    }
    const kind = parseWeather(args[0]!);
    if (!kind) return { ok: false, message: 'Use /weather calm, storm, or whirlpool' };
    return runShipCommand({ k: 'weather', kind });
  }
  if (cmd === 'kraken') {
    if (!playing || !world) return { ok: false, message: 'The Kraken lives in a match' };
    const a = (args[0] ?? '').toLowerCase();
    if (a && !['on', 'off', '1', '0', 'summon', 'dismiss', 'leave', 'away'].includes(a)) {
      return { ok: false, message: 'Use /kraken or /kraken off' };
    }
    const on = !['off', '0', 'dismiss', 'leave', 'away'].includes(a);
    return runShipCommand({ k: 'kraken', on });
  }
  if (cmd === 'cannon' || cmd === 'cannons') {
    if (!args.length) {
      if (!playing || !world) return { ok: false, message: 'Cannons work during a match' };
      return { ok: true, message: '', prompt: 'cannon' };
    }
    const n = parseCannonCount(args[0]!);
    if (n === null) return { ok: false, message: 'Use a number from 1 to 20, or reset' };
    return runShipCommand({ k: 'cannon', n });
  }
  const give = parseGiveCoins([cmd, ...args]);
  if (give.kind === 'prompt') return { ok: true, message: '', prompt: 'deposit' };
  if (give.kind === 'invalid') return { ok: false, message: INVALID_AMOUNT };
  if (give.kind === 'amount') return { ok: true, message: depositCoins(give.amount) };
  return { ok: false, message: 'Unknown command' };
};
commandBar.onDeposit = (amountText) => {
  const amount = parseCoinAmount(amountText);
  if (amount === null) return { ok: false, message: INVALID_AMOUNT };
  return { ok: true, message: depositCoins(amount) };
};
commandBar.onMultiplier = (kind, text) => {
  const parsed = parseMultiplierText(text, kind);
  if (parsed.kind !== 'value') return { ok: false, message: MULT_HELP[kind] };
  return { ok: true, message: applyMultiplier(kind, parsed.value) };
};
commandBar.onPromptSubmit = (mode, text) => {
  if (mode === 'cannon') {
    const n = parseCannonCount(text);
    if (n === null) return { ok: false, message: 'Enter 1 to 20, or reset' };
    return runShipCommand({ k: 'cannon', n });
  }
  const kind = parseWeather(text);
  if (!kind) return { ok: false, message: 'Type calm, storm, or whirlpool' };
  return runShipCommand({ k: 'weather', kind });
};
commandBar.onNotice = (msg) => {
  if (msg) hud.showToast(msg);
};
commandBar.onHelp = () => helpModal.open();
commandBar.onOpenChange = (open) => {
  input.suspended = open || helpModal.isOpen();
  input.clearHeld();
};

// /help list: a live overlay like the ICBM chart. Gameplay keys pause while it is up, but the
// match itself keeps running underneath, offline and online.
helpModal.onOpenChange = (open) => {
  input.suspended = open || commandBar.isOpen();
  input.clearHeld();
};
helpModal.onPick = (fill) => {
  if (canOpenCommandBar()) commandBar.open(fill);
};

/** The local command bar works mid-run, on the main menu, and in the Shipwright shop. */
function canOpenCommandBar(): boolean {
  if (icbm.isOpen() || helpModal.isOpen() || tpChart.isOpen()) return false;
  if (playing) return !paused && !!world;
  return true;
}

function openCommandBar(): void {
  if (canOpenCommandBar()) commandBar.open('/');
}

// Subtle '/' button for touch devices on the main menu and in the Shipwright shop.
const menuCmdBtn = document.createElement('button');
menuCmdBtn.type = 'button';
menuCmdBtn.className = 'hud-cmd-btn menu-cmd-btn';
menuCmdBtn.textContent = '/';
menuCmdBtn.title = 'Commands (/)';
menuCmdBtn.setAttribute('aria-label', 'Open command bar');
uiRoot.append(menuCmdBtn);
menuCmdBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
menuCmdBtn.addEventListener('click', () => {
  if (commandBar.isOpen()) commandBar.close();
  else openCommandBar();
});

hud.setCommandHandler(() => {
  if (commandBar.isOpen()) commandBar.close();
  else openCommandBar();
});

window.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || commandBar.isOpen()) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (!canOpenCommandBar()) return;
  e.preventDefault();
  openCommandBar();
});

input.onPauseToggle = () => {
  if (shop.isOpen()) {
    shop.close();
    return;
  }
  if (playing && world && !world.gameOver) togglePause(!paused);
};

function setTouchVisible(show: boolean): void {
  document.body.classList.toggle('touch-ui', show);
  if (!show) commandBar.close();
  const tc = document.getElementById('touch-controls');
  tc?.classList.toggle('hidden', !show);
  tc?.setAttribute('aria-hidden', show ? 'false' : 'true');
}

function togglePause(nextPaused: boolean): void {
  if (!playing) return;
  paused = nextPaused;
  if (paused) {
    commandBar.close();
    icbm.close();
    helpModal.close();
    tpChart.close();
  }
  if (paused) {
    setTouchVisible(false);
    menu.showPause(
      input.mouseSteer,
      sfx.muted,
      renderer.quality.setting,
      renderer.quality.effective,
      onlineActive ? online?.difficultyLabel : world?.runMods.difficultyLabel,
    );
  } else {
    menu.hide();
    const showTouch = input.usingTouch || window.matchMedia('(pointer: coarse)').matches;
    setTouchVisible(showTouch);
    last = performance.now();
  }
}

function startRun(name: string): void {
  localStorage.setItem(NICK_KEY, name);
  onlineActive = false;
  hud.setOnlineTag(null);
  world = createWorld(name);
  beginChallenges();
  playing = true;
  setAutoDrive(false);
  resetRunCommands();
  applyLocalGodMode();
  applyLocalAngelMode();
  applyLocalFriendly();
  applyLocalCommandState();
  wasLockedOnMe = false;
  hud.setGodBadge(godMode);
  hud.setAngelBadge(angelMode);
  hud.setGhostBadge(ghostMode);
  refreshIcbmUses();
  paused = false;
  deathDelay = 0;
  accum = 0;
  runCashedOut = false;
  document.body.classList.add('in-game');
  menu.hide();
  hud.show();
  hud.startTutorialIfNeeded();
  const showTouch = input.usingTouch || window.matchMedia('(pointer: coarse)').matches;
  setTouchVisible(showTouch);
}

async function beginOnline(name: string): Promise<void> {
  localStorage.setItem(NICK_KEY, name);
  menu.showFinding();
  const game = new OnlineGame({
    onLobby: (view) => {
      if (view) menu.showLobby(view);
    },
    onPlaying: () => {
      setAutoDrive(false);
      resetRunCommands();
      hud.setGodBadge(godMode);
      hud.setAngelBadge(angelMode);
      hud.setGhostBadge(ghostMode);
      refreshIcbmUses();
      wasLockedOnMe = false;
      beginChallenges();
      playing = true;
      paused = false;
      deathDelay = 0;
      runCashedOut = false;
      onlineActive = true;
      document.body.classList.add('in-game');
      menu.hide();
      hud.show();
      hud.startTutorialIfNeeded();
      const showTouch = input.usingTouch || window.matchMedia('(pointer: coarse)').matches;
      setTouchVisible(showTouch);
      last = performance.now();
    },
    onLost: () => {
      if (online !== game) return;
      hud.showToast('Lost the online room. Back to the title screen.');
      void cancelOnlineToTitle();
    },
    onToast: (msg) => hud.showToast(msg),
  });
  online = game;
  game.setGodMode(godMode);
  game.setAngelMode(angelMode);
  game.setFriendly(friendlyMode);
  game.setGhost(ghostMode);
  game.setSpeed(speedMult);
  game.setSize(sizeMult);
  game.setIcbmLock(icbmLockId);
  game.setIcbmPermit(icbmUsesLeft() > 0);
  // Tests can force a high room index so parallel clients share a quiet pool slot.
  try {
    await game.start(name);
  } catch {
    if (online !== game) return;
    online = null;
    onlineActive = false;
    hud.showToast('Online play is unavailable. Playing offline.');
    startRun(name);
  }
}

async function cancelOnlineToTitle(): Promise<void> {
  if (online) {
    await online.stop();
    online = null;
  }
  onlineActive = false;
  playing = false;
  setAutoDrive(false);
  paused = false;
  world = null;
  hud.setOnlineTag(null);
  hud.hide();
  document.body.classList.remove('in-game');
  setTouchVisible(false);
  menu.showTitle(
    input.mouseSteer,
    sfx.muted,
    renderer.quality.setting,
    renderer.quality.effective,
  );
}

async function returnToHarbor(): Promise<void> {
  const payout = bankRunCoins();
  finishChallenges();
  if (online) {
    await online.stop();
    online = null;
  }
  onlineActive = false;
  hud.setOnlineTag(null);
  paused = false;
  playing = false;
  setAutoDrive(false);
  world = null;
  document.body.classList.remove('in-game');
  setTouchVisible(false);
  hud.hide();
  menu.showTitle(
    input.mouseSteer,
    sfx.muted,
    renderer.quality.setting,
    renderer.quality.effective,
    undefined,
    payout && payout.total > 0 ? payout.total : undefined,
  );
}

/** Bank coins for the current run once. Returns the payout, or null if already cashed / no world. */
function bankRunCoins(): CoinBreakdown | null {
  if (runCashedOut) return null;
  if (onlineActive && online) {
    const payout = online.takeDeathPayout();
    if (payout) {
      runCashedOut = true;
      return payout.earned;
    }
  }
  if (!world) return null;
  runCashedOut = true;
  const ranked = [...world.ships]
    .filter((s) => !s.isEventGalleon)
    .sort((a, b) => b.score - a.score);
  const place = Math.max(1, ranked.findIndex((s) => s.id === world!.playerId) + 1);
  const firstSail = claimFirstSailBonus();
  const earned = computeCoinReward(
    world.stats,
    place,
    world.stats.heldBounty,
    firstSail,
    world.runMods.coinMult,
    world.runMods.doubleCoins,
  );
  if (earned.total > 0) grantCoins(loadCosmetics(), earned.total);
  return earned;
}

async function endRun(): Promise<void> {
  playing = false;
  setAutoDrive(false);
  paused = false;
  document.body.classList.remove('in-game');
  setTouchVisible(false);
  hud.hide();
  hud.setOnlineTag(null);
  const difficultyLabel = onlineActive
    ? online?.difficultyLabel
    : world?.runMods.difficultyLabel;
  const earned =
    bankRunCoins() ?? {
      sinks: 0,
      loot: 0,
      placement: 0,
      streak: 0,
      bounty: 0,
      survival: 0,
      firstSail: 0,
      total: 0,
    };
  const stats = world?.stats ?? {
    timeAlive: 0,
    shipsSunk: 0,
    bestStreak: 0,
    lootCollected: 0,
    score: 0,
    highestTier: 0,
    path: 'none' as const,
    heldBounty: false,
  };
  if (online) {
    await online.stop();
    online = null;
  }
  onlineActive = false;
  world = null;
  const chalSummary = finishChallenges();
  const purse = loadCosmetics();
  menu.showDeath(
    stats,
    input.mouseSteer,
    sfx.muted,
    renderer.quality.setting,
    renderer.quality.effective,
    earned,
    purse.coins,
    difficultyLabel,
    chalSummary,
  );
}

window.addEventListener('pagehide', () => {
  if (playing && world && !runCashedOut) bankRunCoins();
  if (online) void online.stop();
});
window.addEventListener('beforeunload', () => {
  if (playing && world && !runCashedOut) bankRunCoins();
});
document.addEventListener('visibilitychange', () => {
  online?.setHidden(document.visibilityState === 'hidden');
  if (document.visibilityState === 'visible') syncProgressFromStorage();
});

/**
 * Saved coins/upgrades live in localStorage. When this tab comes back (visibility, bfcache pageshow)
 * or another tab writes the save (storage event), re-read storage so the menu and Shipwright show
 * the latest purse. Reads never write a default over a real save (see cosmetics.ts).
 */
function syncProgressFromStorage(): void {
  reloadCosmetics();
  refreshCoinDisplays();
  // Bought ICBM uses may have changed in another tab too.
  refreshIcbmUses();
}
window.addEventListener('pageshow', () => syncProgressFromStorage());
window.addEventListener('focus', () => syncProgressFromStorage());
window.addEventListener('storage', (e) => {
  if (e.key === null || e.key === COSMETICS_KEY || e.key === COSMETICS_BACKUP_KEY) syncProgressFromStorage();
});

/** Hidden tabs stop getting rAF. Online play keeps stepping on this timer instead (clamped to ~1 Hz by browsers). */
let onlinePumpAt = 0;
function onlineDt(now: number): number {
  const dt = onlinePumpAt ? Math.min(NET.maxCatchUpSec, (now - onlinePumpAt) / 1000) : 0;
  onlinePumpAt = now;
  return dt;
}

function onlineFrame(now: number, render: boolean): void {
  const game = online;
  if (!game) return;
  const dt = onlineDt(now);
  const sample = () => {
    latestInput = sampleInput();
    return latestInput;
  };
  // Online world keeps ticking while Pause overlay is open.
  const next = game.tick(dt, sample, false);
  if (next) {
    world = next;
    if (game.phase === 'playing' || game.phase === 'dead') {
      if (render) {
        renderer.ingestStepEvents(world);
        sfx.handleEvents(world.events);
        afterStep(world, dt);
        renderer.render(world, dt, true);
        hud.render(world, renderer.fps, dt, renderer.quality.effective);
        hud.setOnlineTag(game.playerCount);
      }
    } else if (render) {
      accum += dt;
      if (accum > DT * 2) {
        stepSim(ambience, emptyInput());
        accum = 0;
      }
      renderer.render(ambience, dt, false);
    }
    if (game.phase === 'dead' || (world.gameOver && game.phase === 'playing')) {
      deathDelay += dt;
      if (deathDelay > 1.65) void endRun();
    }
  } else if (render && (game.phase === 'lobby' || game.phase === 'finding')) {
    accum += dt;
    if (accum > DT * 2) {
      stepSim(ambience, emptyInput());
      accum = 0;
    }
    renderer.render(ambience, dt, false);
  }
}

window.setInterval(() => {
  if (document.hidden && online && (onlineActive || online.phase === 'lobby' || online.phase === 'finding')) {
    onlineFrame(performance.now(), false);
  }
}, 200);

function firstGesture(): void {
  void sfx.unlock();
}
window.addEventListener('pointerdown', firstGesture, { once: true });
window.addEventListener('keydown', firstGesture, { once: true });

hud.hide();
menu.showTitle(
  input.mouseSteer,
  localStorage.getItem(MUTE_KEY) === '1',
  renderer.quality.setting,
  renderer.quality.effective,
);

function frame(now: number): void {
  const rawDt = Math.min(0.05, (now - last) / 1000);
  last = now;

  // The chart only makes sense mid-run with the local ship afloat.
  if (icbm.isOpen() && (!playing || !world || world.gameOver || online?.phase === 'dead')) icbm.close();

  if (online && (onlineActive || online.phase === 'lobby' || online.phase === 'finding')) {
    onlineFrame(now, true);
  } else if (playing && world) {
    if (icbm.isOpen() && world.gameOver) icbm.close();
    // The ICBM chart is a live overlay: the offline sim keeps running underneath it.
    if (!paused) {
      accum += rawDt;
      let steps = 0;
      if (godMode) applyLocalGodMode();
      if (angelMode) applyLocalAngelMode();
      if (friendlyMode) applyLocalFriendly();
      applyLocalCommandState();
      while (accum >= DT && steps < 5) {
        latestInput = sampleInput();
        stepSim(world, latestInput);
        renderer.ingestStepEvents(world);
        sfx.handleEvents(world.events);
        afterStep(world, DT);
        accum -= DT;
        steps++;
      }
      renderer.render(world, rawDt, true);
      hud.render(world, renderer.fps, rawDt, renderer.quality.effective);

      if (world.gameOver) {
        deathDelay += rawDt;
        if (deathDelay > 1.65) void endRun();
      }
    } else {
      renderer.render(world, 0, false);
    }
  } else {
    // Slow ambient backdrop behind menus
    accum += rawDt;
    if (accum > DT * 2) {
      stepSim(ambience, emptyInput());
      accum = 0;
    }
    renderer.render(ambience, rawDt, false);
  }

  if (playing && world && !world.gameOver) noteIncomingLock(world);
  else wasLockedOnMe = false;

  // Live ICBM chart: redraw the mini-map and refresh the ship list every frame from the latest world.
  if (icbm.isOpen()) icbm.update();
  if (tpChart.isOpen()) {
    if (!playing || !world || world.gameOver) tpChart.close();
    else tpChart.update();
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

console.info(GAME_TITLE_VERSIONED);

/** Playtest / debug harness. */
declare global {
  interface Window {
    __TR?: {
      start: (name?: string) => void;
      startOnline: (name?: string) => Promise<void>;
      world: () => WorldState | null;
      fps: () => number;
      inject: (partial: Partial<InputState>) => void;
      chooseUpgrade: (i: number) => void;
      choosePath: (p: Exclude<ShipPath, 'none'>) => void;
      setQuality: (q: QualitySetting) => void;
      quality: () => { setting: QualitySetting; effective: string };
      togglePause: (on?: boolean) => void;
      dismissTutorial: () => void;
      setDifficulty: (id: DifficultyId) => void;
      difficulty: () => { id: string; label: string };
      online: () => {
        active: boolean;
        host: boolean;
        room: number;
        players: number;
        phase: string;
        stats: { snapsSent: number; snapsRecv: number; inputsSent: number; inputsRecv: number } | null;
      } | null;
      leaveOnline: () => Promise<void>;
      setGodMode: (on: boolean) => void;
      godMode: () => boolean;
      angelMode: () => boolean;
      autoDrive: () => boolean;
      icbmLock: () => number | null;
      runCommand: (text: string) => string;
      shortenLobby: (ms?: number) => void;
      version: string;
    };
    __TR_ROOM_START__?: number;
    __TR_FORCE_JOIN_FAIL__?: boolean;
  }
}

window.__TR = {
  start: (name = 'Tester') => startRun(name),
  startOnline: async (name = 'Tester') => {
    menu.savePlayMode('online');
    await beginOnline(name);
  },
  world: () => world,
  fps: () => renderer.fps,
  inject: (partial) => {
    input.injectOverride = partial;
  },
  chooseUpgrade: (i) => {
    if (!world || !world.pendingUpgrades[i]) return;
    chooseUpgrade(world, world.pendingUpgrades[i]!);
  },
  choosePath: (p) => {
    if (!world) return;
    choosePath(world, p);
  },
  setQuality: (q) => {
    renderer.quality.setSetting(q);
    menu.updateQualityButtons(renderer.quality.setting, renderer.quality.effective);
  },
  quality: () => ({
    setting: renderer.quality.setting,
    effective: renderer.quality.effective,
  }),
  togglePause: (on) => togglePause(on ?? !paused),
  dismissTutorial: () => hud.dismissTutorial(),
  setDifficulty: (id) => {
    saveDifficulty(id);
  },
  difficulty: () => {
    const d = loadDifficulty();
    return { id: d.id, label: d.label };
  },
  online: () => {
    if (!online) return null;
    const s = online.session;
    return {
      active: onlineActive,
      host: !!s?.isHost,
      room: online.roomIndex,
      players: online.playerCount,
      phase: online.phase,
      stats: s
        ? {
            snapsSent: s.stats.snapsSent,
            snapsRecv: s.stats.snapsRecv,
            inputsSent: s.stats.inputsSent,
            inputsRecv: s.stats.inputsRecv,
          }
        : null,
    };
  },
  leaveOnline: async () => {
    await returnToHarbor();
  },
  shortenLobby: (ms = 100) => {
    online?.session?.shortenLobby(ms);
  },
  setGodMode: (on) => setGodMode(on),
  godMode: () => godMode,
  angelMode: () => angelMode,
  autoDrive: () => autoDriveOn,
  icbmLock: () => icbmLockId,
  runCommand: (text) => {
    const parts = text.trim().replace(/^\/+/, '').toLowerCase().split(/\s+/);
    const res = commandBar.onCommand?.(parts[0] ?? '', parts.slice(1));
    if (res) hud.showToast(res.message);
    return res?.message ?? '';
  },
  version: GAME_TITLE_VERSIONED,
};
