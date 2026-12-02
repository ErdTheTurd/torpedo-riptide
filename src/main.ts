import { DT, MUTE_KEY, NICK_KEY } from './game/constants';
import {
  claimFirstSailBonus,
  computeCoinReward,
  grantCoins,
  loadCosmetics,
  type CoinBreakdown,
} from './game/cosmetics';
import { type DifficultyId, loadDifficulty, saveDifficulty } from './game/difficulty';
import { choosePath, chooseUpgrade, createWorld, stepSim } from './game/sim';
import type { InputState, ShipPath, WorldState } from './game/types';
import { emptyInput } from './game/types';
import { Sfx } from './audio/sfx';
import { InputManager } from './input/inputManager';
import type { QualitySetting } from './render/quality';
import { Renderer } from './render/renderer';
import { Hud } from './ui/hud';
import { Menu } from './ui/menu';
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

let world: WorldState | null = null;
let playing = false;
let paused = false;
let deathDelay = 0;
let accum = 0;
let last = performance.now();
let latestInput: InputState = emptyInput();
let ambience: WorldState = createWorld('Harbor', 42, { applyShopMeta: false });
/** Prevents double-paying coins if death, quit, and pagehide all fire. */
let runCashedOut = false;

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
  const payout = bankRunCoins();
  paused = false;
  playing = false;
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
};

menu.onPlay = (name) => {
  void sfx.unlock();
  startRun(name);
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
};

hud.setUpgradeHandler((kind) => {
  if (world) chooseUpgrade(world, kind);
});
hud.setPathHandler((path) => {
  if (world) choosePath(world, path);
});
hud.setSettingsHandler(() => {
  if (playing) togglePause(!paused);
});
input.onPauseToggle = () => {
  if (shop.isOpen()) {
    shop.close();
    return;
  }
  if (playing && world && !world.gameOver) togglePause(!paused);
};

function setTouchVisible(show: boolean): void {
  const tc = document.getElementById('touch-controls');
  tc?.classList.toggle('hidden', !show);
  tc?.setAttribute('aria-hidden', show ? 'false' : 'true');
}

/** A level-up or path picker is on screen; Pause must not stack on top of it. */
function pickerBlocksPause(): boolean {
  if (!world || world.gameOver) return false;
  return (
    world.pendingPathChoiceFor === world.playerId ||
    (world.pendingUpgradeFor === world.playerId && world.pendingUpgrades.length > 0)
  );
}

function togglePause(nextPaused: boolean): void {
  if (!playing) return;
  if (nextPaused && pickerBlocksPause()) return;
  paused = nextPaused;
  if (paused) {
    setTouchVisible(false);
    menu.showPause(
      input.mouseSteer,
      sfx.muted,
      renderer.quality.setting,
      renderer.quality.effective,
      world?.runMods.difficultyLabel,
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
  world = createWorld(name);
  playing = true;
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

/** Bank coins for the current run once. Returns the payout, or null if already cashed / no world. */
function bankRunCoins(): CoinBreakdown | null {
  if (runCashedOut || !world) return null;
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

function endRun(): void {
  playing = false;
  paused = false;
  document.body.classList.remove('in-game');
  setTouchVisible(false);
  hud.hide();
  if (world) {
    const earned = bankRunCoins() ?? {
      sinks: 0,
      loot: 0,
      placement: 0,
      streak: 0,
      bounty: 0,
      survival: 0,
      firstSail: 0,
      total: 0,
    };
    const purse = loadCosmetics();
    menu.showDeath(
      world.stats,
      input.mouseSteer,
      sfx.muted,
      renderer.quality.setting,
      renderer.quality.effective,
      earned,
      purse.coins,
      world.runMods.difficultyLabel,
    );
  }
}

window.addEventListener('pagehide', () => {
  if (playing && world && !runCashedOut) bankRunCoins();
});
window.addEventListener('beforeunload', () => {
  if (playing && world && !runCashedOut) bankRunCoins();
});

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

  if (playing && world) {
    if (!paused) {
      accum += rawDt;
      let steps = 0;
      while (accum >= DT && steps < 5) {
        latestInput = input.sample();
        stepSim(world, latestInput);
        renderer.ingestStepEvents(world);
        sfx.handleEvents(world.events);
        accum -= DT;
        steps++;
      }
      renderer.render(world, rawDt, true);
      hud.render(world, renderer.fps, rawDt, renderer.quality.effective);

      if (world.gameOver) {
        deathDelay += rawDt;
        if (deathDelay > 1.65) endRun();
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

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

console.info(GAME_TITLE_VERSIONED);

/** Playtest / debug harness (no network). */
declare global {
  interface Window {
    __TR?: {
      start: (name?: string) => void;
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
      version: string;
    };
  }
}

window.__TR = {
  start: (name = 'Tester') => startRun(name),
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
  version: GAME_TITLE_VERSIONED,
};
