import { DT, MUTE_KEY, NICK_KEY } from './game/constants';
import { chooseUpgrade, createWorld, stepSim } from './game/sim';
import type { InputState, WorldState } from './game/types';
import { emptyInput } from './game/types';
import { Sfx } from './audio/sfx';
import { InputManager } from './input/inputManager';
import { Renderer } from './render/renderer';
import { Hud } from './ui/hud';
import { Menu } from './ui/menu';
import { GAME_TITLE_VERSIONED } from './version';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;

const renderer = new Renderer(canvas);
const input = new InputManager(canvas, (x, y) => renderer.worldFromScreen(x, y));
const sfx = new Sfx();
const menu = new Menu(uiRoot);
const hud = new Hud(uiRoot);

let world: WorldState | null = null;
let playing = false;
let deathDelay = 0;
let accum = 0;
let last = performance.now();
let latestInput: InputState = emptyInput();
let ambience: WorldState = createWorld('Harbor', 42);

function resize(): void {
  renderer.resize();
}
window.addEventListener('resize', resize);
resize();

menu.onMouseSteerToggle = (on) => input.setMouseSteer(on);
menu.onMuteToggle = () => {
  const el = document.getElementById('mute-toggle') as HTMLInputElement | null;
  const wantMute = el?.checked ?? true;
  sfx.setMuted(wantMute);
  return sfx.muted;
};

menu.onPlay = (name) => {
  void sfx.unlock();
  startRun(name);
};

hud.setUpgradeHandler((kind) => {
  if (world) chooseUpgrade(world, kind);
});

function startRun(name: string): void {
  localStorage.setItem(NICK_KEY, name);
  world = createWorld(name);
  playing = true;
  deathDelay = 0;
  accum = 0;
  menu.hide();
  hud.show();
  const showTouch = input.usingTouch || window.matchMedia('(pointer: coarse)').matches;
  document.getElementById('touch-controls')?.classList.toggle('hidden', !showTouch);
}

function endRun(): void {
  playing = false;
  hud.hide();
  if (world) menu.showDeath(world.stats, input.mouseSteer, sfx.muted);
}

function firstGesture(): void {
  void sfx.unlock();
}
window.addEventListener('pointerdown', firstGesture, { once: true });
window.addEventListener('keydown', firstGesture, { once: true });

hud.hide();
menu.showTitle(input.mouseSteer, localStorage.getItem(MUTE_KEY) === '1');

function frame(now: number): void {
  const rawDt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (playing && world) {
    latestInput = input.sample();
    accum += rawDt;
    let steps = 0;
    while (accum >= DT && steps < 5) {
      stepSim(world, latestInput);
      sfx.handleEvents(world.events);
      accum -= DT;
      steps++;
    }
    renderer.render(world, rawDt);
    hud.render(world, renderer.fps);

    if (world.gameOver) {
      deathDelay += rawDt;
      if (deathDelay > 1.6) endRun();
    }
  } else {
    // Slow ambient backdrop behind menus
    accum += rawDt;
    if (accum > DT * 2) {
      stepSim(ambience, emptyInput());
      accum = 0;
    }
    renderer.render(ambience, rawDt);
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
  version: GAME_TITLE_VERSIONED,
};
