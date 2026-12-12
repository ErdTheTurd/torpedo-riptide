/**
 * Sim side of the extra slash commands: /tp, /magnet, /freeze, /fleet, /weather and /cannon.
 * Everything here runs in the offline sim or on the online host; clients only see the results
 * through snapshot flags. Nothing typed is ever sent as chat.
 */
import { DT, PARTICLE_CAP_HIGH, WORLD_SIZE } from './constants';
import { dismissKraken, spawnKraken } from './kraken';
import { Rng } from './rng';
import { clamp, wrapCoord, wrapDelta } from './math';
import { MINE_MAX_DROP, clearMines, dropMines, launchNukeAll } from './sim';
import { computeStats } from './shipStats';
import { friendlyFireBlocked } from './teams';
import type { Escort, ShipState, WeatherKind, Whirlpool, WorldState } from './types';

export const MAGNET_RANGE = 420;
export const FREEZE_SECONDS = 10;
export const CANNON_MIN = 1;
export const CANNON_MAX = 20;
export const ESCORT_COUNT = 3;
export const ESCORT_SCALE = 0.56;

export type ShipCommand =
  | { k: 'tp'; x: number; y: number }
  | { k: 'tpBounty' }
  /** /tp here: pull every other living ship into a ring around the caster. */
  | { k: 'tpHere' }
  /** /tp here <name>: pull the best matching other ship next to the caster. */
  | { k: 'tpHereNamed'; name: string }
  | { k: 'magnet'; on: boolean }
  | { k: 'freeze' }
  | { k: 'fleet'; on: boolean }
  | { k: 'weather'; kind: WeatherKind }
  | { k: 'cannon'; n: number }
  /** /nuke: an ICBM on every living ship except you and your /friendly teammates. */
  | { k: 'nuke' }
  /** /mines [n]: lay n keg-mines astern. */
  | { k: 'mines'; n: number }
  | { k: 'minesClear' }
  /** /swap: trade places with the nearest ship (or the Bounty leader when none is close). */
  | { k: 'swap' }
  | { k: 'swapNamed'; name: string }
  /** /wind: flip it 180 degrees, point it at a compass heading, set calm or gale, or return to automatic. */
  | { k: 'wind'; w: WindChoice }
  /** /kraken: summon the Kraken just ahead of you (on) or send it back to the deep (off). */
  | { k: 'kraken'; on: boolean };

export type WindChoice = 'flip' | 'calm' | 'gale' | 'auto' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

/** Compass heading to world angle (radians; east = 0, south = +y on the screen, so north is -PI/2). */
export const WIND_HEADINGS: Record<string, number> = {
  n: -Math.PI / 2,
  ne: -Math.PI / 4,
  e: 0,
  se: Math.PI / 4,
  s: Math.PI / 2,
  sw: (Math.PI * 3) / 4,
  w: Math.PI,
  nw: (-Math.PI * 3) / 4,
};
const WIND_CHOICES: WindChoice[] = ['flip', 'calm', 'gale', 'auto', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
export const WIND_CALM = 0.25;
export const WIND_GALE = 2.4;
/** Swap picks the nearest ship within this many world units; farther away it goes for the Bounty leader. */
export const SWAP_NEAR = 1500;
export const SWAP_COOLDOWN = 1.5;

export interface CommandOutcome {
  ok: boolean;
  message: string;
}

const HALF = WORLD_SIZE / 2;
const WEATHERS: WeatherKind[] = ['calm', 'storm', 'whirlpool'];

export function weatherCode(k: WeatherKind | undefined): number {
  const i = WEATHERS.indexOf(k ?? 'calm');
  return i < 0 ? 0 : i;
}

export function weatherFromCode(c: number): WeatherKind {
  return WEATHERS[c | 0] ?? 'calm';
}

/** Compact wire text for a command (sent in an 'cmd' action to the host). */
export function encodeCommand(c: ShipCommand): string {
  switch (c.k) {
    case 'tp':
      return 'tp:' + Math.round(c.x) + ',' + Math.round(c.y);
    case 'tpBounty':
      return 'tp:b';
    case 'tpHere':
      return 'tp:h';
    case 'tpHereNamed':
      return 'tp:n,' + c.name.slice(0, 60);
    case 'magnet':
      return 'mg:' + (c.on ? 1 : 0);
    case 'freeze':
      return 'fz';
    case 'fleet':
      return 'fl:' + (c.on ? 1 : 0);
    case 'weather':
      return 'wx:' + c.kind;
    case 'cannon':
      return 'cn:' + (c.n | 0);
    case 'nuke':
      return 'nk';
    case 'mines':
      return 'mn:' + (c.n | 0);
    case 'minesClear':
      return 'mn:c';
    case 'swap':
      return 'sw';
    case 'swapNamed':
      return 'sw:' + c.name.slice(0, 60);
    case 'wind':
      return 'wd:' + c.w;
    case 'kraken':
      return 'kr:' + (c.on ? 1 : 0);
  }
}

/** Parses wire text from a peer. Returns null for anything malformed. */
export function decodeCommand(raw: unknown): ShipCommand | null {
  if (typeof raw !== 'string' || raw.length > 80) return null;
  const cut = raw.indexOf(':');
  const head = cut < 0 ? raw : raw.slice(0, cut);
  const arg = cut < 0 ? '' : raw.slice(cut + 1);
  if (head === 'tp') {
    if (arg === 'b') return { k: 'tpBounty' };
    if (arg === 'h') return { k: 'tpHere' };
    if (arg.startsWith('n,')) {
      const name = arg.slice(2).trim().slice(0, 60);
      if (!name) return null;
      return { k: 'tpHereNamed', name };
    }
    const [xs, ys] = arg.split(',');
    const x = Number(xs);
    const y = Number(ys);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { k: 'tp', x: clamp(x, -HALF, HALF), y: clamp(y, -HALF, HALF) };
  }
  if (head === 'kr') return { k: 'kraken', on: arg !== '0' };
  if (head === 'mg') return { k: 'magnet', on: arg === '1' };
  if (head === 'fz') return { k: 'freeze' };
  if (head === 'fl') return { k: 'fleet', on: arg === '1' };
  if (head === 'wx') return WEATHERS.includes(arg as WeatherKind) ? { k: 'weather', kind: arg as WeatherKind } : null;
  if (head === 'nk') return { k: 'nuke' };
  if (head === 'mn') {
    if (arg === 'c') return { k: 'minesClear' };
    const n = Number(arg);
    if (!Number.isInteger(n) || n < 1 || n > MINE_MAX_DROP) return null;
    return { k: 'mines', n };
  }
  if (head === 'sw') {
    const name = arg.trim().slice(0, 60);
    return name ? { k: 'swapNamed', name } : { k: 'swap' };
  }
  if (head === 'wd') return WIND_CHOICES.includes(arg as WindChoice) ? { k: 'wind', w: arg as WindChoice } : null;
  if (head === 'cn') {
    const n = Number(arg);
    if (!Number.isInteger(n) || n < 0 || n > CANNON_MAX) return null;
    return { k: 'cannon', n };
  }
  return null;
}

function pushParticle(world: WorldState, kind: WorldState['particles'][number]['kind'], x: number, y: number, vx: number, vy: number, size: number, life: number, angle = 0): void {
  while (world.particles.length >= PARTICLE_CAP_HIGH) world.particles.shift();
  world.particles.push({ x, y, vx, vy, size, life, maxLife: life, kind, angle });
}

function insideIsland(x: number, y: number, pad: number, isl: WorldState['islands'][number]): boolean {
  const dx = wrapDelta(x - isl.x, WORLD_SIZE);
  const dy = wrapDelta(y - isl.y, WORLD_SIZE);
  return Math.hypot(dx, dy) < isl.radius * 1.12 + pad;
}

function clearWater(world: Pick<WorldState, 'islands'>, x: number, y: number, pad: number): boolean {
  return !world.islands.some((isl) => insideIsland(x, y, pad, isl));
}

/**
 * Nearest open water to (x, y): pushed out of any island shore, a few passes for close islands.
 * Pushing out of one island can land inside a neighbour, so the result is checked against every island;
 * if it is still inside one, a spiral search around the requested point finds genuinely clear water.
 */
export function safeWaterSpot(world: WorldState, x: number, y: number, pad: number): { x: number; y: number } {
  const ox = wrapCoord(x, WORLD_SIZE);
  const oy = wrapCoord(y, WORLD_SIZE);
  let px = ox;
  let py = oy;
  for (let pass = 0; pass < 6; pass++) {
    let moved = false;
    for (const isl of world.islands) {
      const dx = wrapDelta(px - isl.x, WORLD_SIZE);
      const dy = wrapDelta(py - isl.y, WORLD_SIZE);
      const d = Math.hypot(dx, dy);
      const minD = isl.radius * 1.12 + pad;
      if (d < minD) {
        const nx = d > 0.01 ? dx / d : 1;
        const ny = d > 0.01 ? dy / d : 0;
        px = wrapCoord(isl.x + nx * (minD + 2), WORLD_SIZE);
        py = wrapCoord(isl.y + ny * (minD + 2), WORLD_SIZE);
        moved = true;
      }
    }
    if (!moved) break;
  }
  if (clearWater(world, px, py, pad)) return { x: px, y: py };

  // Spiral out from the requested point (the projected point can be far off after ping-ponging).
  let best: { x: number; y: number; slack: number } | null = null;
  const stepR = 24;
  for (let ring = 0; ring <= 260; ring++) {
    const R = ring * stepR;
    const slots = ring === 0 ? 1 : Math.max(8, Math.ceil((Math.PI * 2 * R) / stepR));
    for (let k = 0; k < slots; k++) {
      const a = (k / slots) * Math.PI * 2 + ring * 0.618;
      const cx = wrapCoord(ox + Math.cos(a) * R, WORLD_SIZE);
      const cy = wrapCoord(oy + Math.sin(a) * R, WORLD_SIZE);
      if (clearWater(world, cx, cy, pad)) return { x: cx, y: cy };
      // Track the roomiest point in case the sea is packed (should not happen).
      let slack = Infinity;
      for (const isl of world.islands) {
        const dd = Math.hypot(wrapDelta(cx - isl.x, WORLD_SIZE), wrapDelta(cy - isl.y, WORLD_SIZE)) - isl.radius * 1.12;
        if (dd < slack) slack = dd;
      }
      if (!best || slack > best.slack) best = { x: cx, y: cy, slack };
    }
    if (R > WORLD_SIZE / 2) break;
  }
  // No clear water anywhere: keep the hull as far from every shore as possible.
  return best ? { x: best.x, y: best.y } : { x: px, y: py };
}

function teleportShip(world: WorldState, ship: ShipState, x: number, y: number, keepMomentum = false): void {
  const spot = safeWaterSpot(world, x, y, ship.radius + 18);
  // Commands run between ticks and stepSim starts every tick with a fresh world.events, so the rings wait in queuedEvents.
  const queue = (world.queuedEvents ??= []);
  queue.push({ type: 'teleport', x: ship.x, y: ship.y, shipId: ship.id });
  ship.x = spot.x;
  ship.y = spot.y;
  if (!keepMomentum) {
    ship.vx = Math.cos(ship.angle) * 30;
    ship.vy = Math.sin(ship.angle) * 30;
    ship.angVel = 0;
  }
  queue.push({ type: 'teleport', x: spot.x, y: spot.y, shipId: ship.id, heavy: true });
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    pushParticle(world, 'droplet', spot.x, spot.y, Math.cos(a) * 70, Math.sin(a) * 70 - 20, 3, 0.5, a);
  }
  pushParticle(world, 'ring', spot.x, spot.y, 0, 0, ship.radius * 1.2, 0.6, 0);
  // Escorts follow at once instead of streaking across the sea.
  for (const e of world.escorts ?? []) {
    if (e.ownerId === ship.id) {
      const p = escortTarget(ship, e.slot, world);
      e.x = p.x;
      e.y = p.y;
    }
  }
}

function spawnWhirlpools(world: WorldState, near: ShipState | undefined): Whirlpool[] {
  const out: Whirlpool[] = [];
  const n = 3;
  const cx = near?.x ?? 0;
  const cy = near?.y ?? 0;
  const base = (world.tick * 0.618) % (Math.PI * 2);
  for (let i = 0; i < n; i++) {
    const a = base + (i / n) * Math.PI * 2;
    const d = 430 + i * 160;
    const spot = safeWaterSpot(world, cx + Math.cos(a) * d, cy + Math.sin(a) * d, 120);
    out.push({ id: world.nextId++, x: spot.x, y: spot.y, radius: 210 + i * 18, spin: i % 2 === 0 ? 1 : -1 });
  }
  return out;
}


const HERE_WORDS = new Set(['here', 'me']);

export type TpParse =
  | { kind: 'chart' }
  | { kind: 'cmd'; cmd: ShipCommand }
  | { kind: 'error'; message: string };

/**
 * Parses the words after /tp (already lowercased).
 * Bare /tp opens the chart. /tp bounty stays as it was.
 * /tp here | me | all | all here | here all pulls every other living ship to you.
 * /tp here <name>, /tp <name> here, /tp <name> me, /tp pull <name> pulls one match.
 */
export function parseTpArgs(args: string[]): TpParse {
  const a = args.map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!a.length) return { kind: 'chart' };
  if (a[0] === 'bounty' || a[0] === 'b') return { kind: 'cmd', cmd: { k: 'tpBounty' } };

  const allForms =
    (a.length === 1 && (a[0] === 'here' || a[0] === 'me' || a[0] === 'all')) ||
    (a.length === 2 && a[0] === 'all' && (HERE_WORDS.has(a[1]!) || a[1] === 'all')) ||
    (a.length === 2 && HERE_WORDS.has(a[0]!) && a[1] === 'all');
  if (allForms) return { kind: 'cmd', cmd: { k: 'tpHere' } };

  if (a[0] === 'pull') {
    const name = a.slice(1).join(' ').trim();
    if (!name) return { kind: 'error', message: 'Use /tp pull <name>' };
    if (name === 'all' || name === 'here' || name === 'me') return { kind: 'cmd', cmd: { k: 'tpHere' } };
    return { kind: 'cmd', cmd: { k: 'tpHereNamed', name } };
  }

  if (HERE_WORDS.has(a[0]!)) {
    const name = a.slice(1).join(' ').trim();
    if (!name) return { kind: 'cmd', cmd: { k: 'tpHere' } };
    return { kind: 'cmd', cmd: { k: 'tpHereNamed', name } };
  }

  if (a.length >= 2 && HERE_WORDS.has(a[a.length - 1]!)) {
    const name = a.slice(0, -1).join(' ').trim();
    if (!name || name === 'all') return { kind: 'cmd', cmd: { k: 'tpHere' } };
    return { kind: 'cmd', cmd: { k: 'tpHereNamed', name } };
  }

  return { kind: 'error', message: 'Use /tp, /tp bounty, /tp here, or /tp here <name>' };
}

export type ArgParse = { kind: 'cmd'; cmd: ShipCommand } | { kind: 'error'; message: string };

/** /mines, /mines <1-8>, /mines clear. */
export function parseMinesArgs(args: string[]): ArgParse {
  const a = args.map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!a.length) return { kind: 'cmd', cmd: { k: 'mines', n: 3 } };
  if (a[0] === 'clear' || a[0] === 'off' || a[0] === 'remove') return { kind: 'cmd', cmd: { k: 'minesClear' } };
  if (!/^\d{1,3}$/.test(a[0]!)) return { kind: 'error', message: 'Use /mines, /mines 1-8, or /mines clear' };
  const n = Math.min(MINE_MAX_DROP, Number(a[0]));
  if (n < 1) return { kind: 'error', message: 'Use /mines, /mines 1-8, or /mines clear' };
  return { kind: 'cmd', cmd: { k: 'mines', n } };
}

/** /swap or /swap <name>. */
export function parseSwapArgs(args: string[]): ArgParse {
  const name = args.map((s) => s.trim()).filter(Boolean).join(' ').trim();
  if (!name) return { kind: 'cmd', cmd: { k: 'swap' } };
  return { kind: 'cmd', cmd: { k: 'swapNamed', name } };
}

const WIND_WORDS: Record<string, WindChoice> = {
  flip: 'flip',
  reverse: 'flip',
  turn: 'flip',
  calm: 'calm',
  still: 'calm',
  gale: 'gale',
  strong: 'gale',
  auto: 'auto',
  reset: 'auto',
  normal: 'auto',
  north: 'n',
  northeast: 'ne',
  east: 'e',
  southeast: 'se',
  south: 's',
  southwest: 'sw',
  west: 'w',
  northwest: 'nw',
};

/** /wind, /wind flip, /wind n|ne|e|se|s|sw|w|nw, /wind calm|gale|auto. */
export function parseWindArgs(args: string[]): ArgParse {
  const a = (args[0] ?? 'flip').trim().toLowerCase();
  // Own-property lookups only: 'constructor', 'toString', '__proto__' and friends live on Object.prototype and must not parse.
  const word = Object.hasOwn(WIND_WORDS, a) ? WIND_WORDS[a] : Object.hasOwn(WIND_HEADINGS, a) ? (a as WindChoice) : undefined;
  const w = word !== undefined && WIND_CHOICES.includes(word) ? word : null;
  if (!w) return { kind: 'error', message: 'Use /wind flip, n/ne/e/se/s/sw/w/nw, calm, or gale' };
  return { kind: 'cmd', cmd: { k: 'wind', w } };
}

function bareName(name: string): string {
  return name.toLowerCase().replace(/\s*\[bot\]\s*$/i, '').replace(/\s+/g, ' ').trim();
}

/** 3 exact, 2 prefix, 1 substring, 0 no match. Ignores a trailing [BOT] tag. */
function nameScore(shipName: string, query: string): number {
  const q = bareName(query);
  if (!q) return 0;
  const full = shipName.toLowerCase().replace(/\s+/g, ' ').trim();
  const bare = bareName(shipName);
  if (full === q || bare === q || full === query.toLowerCase().trim()) return 3;
  if (full.startsWith(q) || bare.startsWith(q)) return 2;
  if (full.includes(q) || bare.includes(q)) return 1;
  return 0;
}

/** Best living other ship for a typed name. Higher name score wins; humans beat bots on a tie. */
export function findSummonTarget(world: WorldState, casterId: number, query: string): ShipState | null {
  let best: ShipState | null = null;
  let bestScore = 0;
  for (const s of world.ships) {
    if (s.id === casterId || !s.alive || s.sinking > 0) continue;
    const score = nameScore(s.name, query);
    if (!score) continue;
    if (
      !best ||
      score > bestScore ||
      (score === bestScore && best.isBot && !s.isBot) ||
      (score === bestScore && best.isBot === s.isBot && s.name.length < best.name.length)
    ) {
      best = s;
      bestScore = score;
    }
  }
  return best;
}

/** Nearest living other ship within SWAP_NEAR, else the Bounty leader, else the nearest ship at any range. */
export function findSwapTarget(world: WorldState, me: ShipState): ShipState | null {
  let nearest: ShipState | null = null;
  let nd = Infinity;
  for (const s of world.ships) {
    if (s.id === me.id || !s.alive || s.sinking > 0) continue;
    const d = distWrap(me.x, me.y, s.x, s.y);
    if (d < nd) {
      nd = d;
      nearest = s;
    }
  }
  if (nearest && nd <= SWAP_NEAR) return nearest;
  const b = world.ships.find((s) => s.id === world.bountyShipId && s.id !== me.id && s.alive && s.sinking === 0);
  return b ?? nearest;
}

/** Trades the two ships' positions (each keeps its heading and speed); each lands in clear water. */
function swapShips(world: WorldState, a: ShipState, b: ShipState): void {
  const ax = a.x;
  const ay = a.y;
  const bx = b.x;
  const by = b.y;
  teleportShip(world, a, bx, by, true);
  teleportShip(world, b, ax, ay, true);
}

function cooldownLeft(world: WorldState, readyAt: number | undefined): number {
  return Math.max(0, (readyAt ?? 0) - world.time);
}

function wait(left: number, what: string): CommandOutcome {
  return { ok: false, message: what + ' needs a moment (' + Math.ceil(left) + 's)' };
}

function distWrap(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(wrapDelta(ax - bx, WORLD_SIZE), wrapDelta(ay - by, WORLD_SIZE));
}

function clearOfIslands(world: WorldState, x: number, y: number, pad: number): boolean {
  for (const isl of world.islands) {
    if (distWrap(x, y, isl.x, isl.y) < isl.radius * 1.12 + pad - 0.5) return false;
  }
  return true;
}

/**
 * Spots on a ring outside the caster's hull, clear of islands, spaced so summoned hulls do not overlap.
 * If a ring slot is blocked, later slots and a wider ring are tried.
 */
function ringSpots(world: WorldState, me: ShipState, targets: ShipState[]): Array<{ x: number; y: number }> {
  const placed: Array<{ x: number; y: number; r: number }> = [];
  const out: Array<{ x: number; y: number }> = [];
  const n = targets.length;
  for (let i = 0; i < n; i++) {
    const t = targets[i]!;
    const gap = 78;
    const base = me.radius + t.radius + gap;
    let chosen: { x: number; y: number } | null = null;
    for (let ring = 0; ring < 8 && !chosen; ring++) {
      const R = base + ring * (Math.max(36, t.radius) * 1.6 + 28);
      const slots = Math.max(n * 2, 10, Math.ceil((Math.PI * 2 * R) / (t.radius * 2 + 42)));
      for (let k = 0; k < slots; k++) {
        const a = me.angle + Math.PI * 0.5 + ((i + k) / slots) * Math.PI * 2;
        const spot = safeWaterSpot(world, me.x + Math.cos(a) * R, me.y + Math.sin(a) * R, t.radius + 18);
        const fromMe = distWrap(spot.x, spot.y, me.x, me.y);
        if (fromMe < me.radius + t.radius + 28) continue;
        if (!clearOfIslands(world, spot.x, spot.y, t.radius + 10)) continue;
        if (placed.some((p) => distWrap(spot.x, spot.y, p.x, p.y) < p.r + t.radius + 14)) continue;
        chosen = spot;
        break;
      }
    }
    if (!chosen) {
      // Last resort: open water somewhere off the bow, still pushed out of islands.
      const fallback = safeWaterSpot(world, me.x + Math.cos(me.angle) * (base + 220), me.y + Math.sin(me.angle) * (base + 220), t.radius + 18);
      chosen = fallback;
    }
    placed.push({ x: chosen.x, y: chosen.y, r: t.radius });
    out.push(chosen);
  }
  return out;
}

function summonShips(world: WorldState, me: ShipState, targets: ShipState[]): void {
  const spots = ringSpots(world, me, targets);
  for (let i = 0; i < targets.length; i++) {
    const spot = spots[i]!;
    teleportShip(world, targets[i]!, spot.x, spot.y);
  }
}

/** Applies one command for a ship. Offline: the player's ship. Online: run on the host only. */
export function applyShipCommand(world: WorldState, shipId: number, cmd: ShipCommand): CommandOutcome {
  const ship = world.ships.find((s) => s.id === shipId);
  if (!ship) return { ok: false, message: 'No ship' };
  const afloat = ship.alive && ship.sinking === 0;
  switch (cmd.k) {
    case 'tp': {
      if (!afloat) return { ok: false, message: 'Your ship is not afloat' };
      teleportShip(world, ship, cmd.x, cmd.y);
      return { ok: true, message: 'Teleported' };
    }
    case 'tpHere': {
      if (!afloat) return { ok: false, message: 'Your ship is not afloat' };
      const targets = world.ships.filter((s) => s.id !== ship.id && s.alive && s.sinking === 0);
      if (!targets.length) return { ok: false, message: 'No ships to teleport' };
      summonShips(world, ship, targets);
      const n = targets.length;
      return { ok: true, message: n === 1 ? 'Teleported 1 ship to you' : 'Teleported ' + n + ' ships to you' };
    }
    case 'tpHereNamed': {
      if (!afloat) return { ok: false, message: 'Your ship is not afloat' };
      const target = findSummonTarget(world, ship.id, cmd.name);
      if (!target) return { ok: false, message: 'No ship named ' + cmd.name };
      summonShips(world, ship, [target]);
      return { ok: true, message: 'Teleported ' + target.name + ' to you' };
    }
    case 'tpBounty': {
      if (!afloat) return { ok: false, message: 'Your ship is not afloat' };
      const b = world.ships.find((s) => s.id === world.bountyShipId && s.alive && s.sinking === 0);
      if (!b) return { ok: false, message: 'No Bounty leader yet' };
      if (b.id === ship.id) return { ok: false, message: 'You are the Bounty leader' };
      const a = b.angle + Math.PI;
      teleportShip(world, ship, b.x + Math.cos(a) * 230, b.y + Math.sin(a) * 230);
      return { ok: true, message: 'Teleported near ' + b.name };
    }
    case 'magnet':
      ship.cmdMagnet = cmd.on;
      return { ok: true, message: cmd.on ? 'Magnet on' : 'Magnet off' };
    case 'freeze': {
      if (!afloat) return { ok: false, message: 'Your ship is not afloat' };
      let n = 0;
      for (const s of world.ships) {
        if (s.id === ship.id || !s.alive || s.sinking > 0) continue;
        if (friendlyFireBlocked(ship, s)) continue;
        s.freezeTimer = FREEZE_SECONDS;
        s.portCharge = 0;
        s.starCharge = 0;
        n++;
      }
      return { ok: true, message: n > 0 ? 'Froze enemies for 10s' : 'No enemies to freeze' };
    }
    case 'fleet':
      ship.fleetOn = cmd.on;
      if (!cmd.on) world.escorts = (world.escorts ?? []).filter((e) => e.ownerId !== ship.id);
      return { ok: true, message: cmd.on ? 'Fleet on: 3 escorts' : 'Fleet dismissed' };
    case 'weather': {
      world.weather = cmd.kind;
      world.whirlpools = cmd.kind === 'whirlpool' ? spawnWhirlpools(world, ship) : [];
      return {
        ok: true,
        message: cmd.kind === 'calm' ? 'Seas calm' : cmd.kind === 'storm' ? 'Storm rolling in' : 'Whirlpools spinning up',
      };
    }
    case 'nuke': {
      if (!afloat) return { ok: false, message: 'Your ship is not afloat' };
      const left = cooldownLeft(world, ship.nukeReadyAt);
      if (left > 0) return wait(left, '/nuke');
      const n = launchNukeAll(world, ship.id);
      if (!n) return { ok: false, message: 'No enemy ships to nuke' };
      return { ok: true, message: 'Nuke away: ' + n + (n === 1 ? ' enemy' : ' enemies') + ' marked. You and friendlies are spared' };
    }
    case 'mines': {
      if (!afloat) return { ok: false, message: 'Your ship is not afloat' };
      const left = cooldownLeft(world, ship.mineReadyAt);
      if (left > 0) return wait(left, '/mines');
      const n = dropMines(world, ship, cmd.n);
      return { ok: true, message: n === 1 ? 'Laid 1 keg-mine astern' : 'Laid ' + n + ' keg-mines astern' };
    }
    case 'minesClear': {
      const n = clearMines(world, ship.id);
      return { ok: true, message: n ? 'Cleared ' + n + (n === 1 ? ' mine' : ' mines') : 'No mines of yours afloat' };
    }
    case 'swap':
    case 'swapNamed': {
      if (!afloat) return { ok: false, message: 'Your ship is not afloat' };
      const left = cooldownLeft(world, ship.swapReadyAt);
      if (left > 0) return wait(left, '/swap');
      const target = cmd.k === 'swapNamed' ? findSummonTarget(world, ship.id, cmd.name) : findSwapTarget(world, ship);
      if (!target) return { ok: false, message: cmd.k === 'swapNamed' ? 'No ship named ' + cmd.name : 'No ship to swap with' };
      swapShips(world, ship, target);
      ship.swapReadyAt = world.time + SWAP_COOLDOWN;
      return { ok: true, message: 'Swapped positions with ' + target.name };
    }
    case 'wind': {
      // Belt and braces for forged or decoded commands: only a real choice may touch the wind.
      if (!WIND_CHOICES.includes(cmd.w)) return { ok: false, message: 'Unknown wind' };
      const w = world.wind;
      if (cmd.w === 'flip') {
        w.targetAngle = w.targetAngle + Math.PI;
        w.fast = 6;
      } else if (cmd.w === 'calm') {
        w.strengthOverride = WIND_CALM;
      } else if (cmd.w === 'gale') {
        w.strengthOverride = WIND_GALE;
      } else if (cmd.w === 'auto') {
        w.strengthOverride = undefined;
      } else {
        w.targetAngle = WIND_HEADINGS[cmd.w]!;
        w.fast = 6;
      }
      // Hold the new heading for a good while before the sea starts drifting it again.
      if (cmd.w !== 'calm' && cmd.w !== 'gale') w.shiftTimer = 75;
      const compass = (a: number) => {
        const names = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
        const i = Math.round((((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 4)) % 8;
        return names[i]!;
      };
      const msg =
        cmd.w === 'calm'
          ? 'Wind dies to a whisper'
          : cmd.w === 'gale'
            ? 'A gale whips up'
            : cmd.w === 'auto'
              ? 'Wind back to its own devices'
              : 'Wind swings round to blow toward ' + compass(w.targetAngle);
      return { ok: true, message: msg };
    }
    case 'cannon': {
      const n = cmd.n | 0;
      if (n <= 0) {
        ship.cannonOverride = undefined;
        return { ok: true, message: 'Cannons reset' };
      }
      ship.cannonOverride = clamp(n, CANNON_MIN, CANNON_MAX);
      return { ok: true, message: ship.cannonOverride + ' cannons per broadside' };
    }
    case 'kraken': {
      if (!cmd.on) {
        return dismissKraken(world)
          ? { ok: true, message: 'The Kraken sinks back into the deep' }
          : { ok: false, message: 'No Kraken afloat' };
      }
      if (!afloat) return { ok: false, message: 'Your ship is not afloat' };
      const had = !!world.kraken && world.kraken.state !== 2;
      spawnKraken(world, new Rng(world.seed ^ (world.tick * 40503 + 77)), ship);
      return { ok: true, message: had ? 'The Kraken is hauled to your side' : 'The Kraken stirs ahead' };
    }
  }
}

/** Where escort slot i wants to sail: a tight wing V around and behind its owner. */
export function escortTarget(owner: ShipState, slot: number, world: Pick<WorldState, 'islands'>): { x: number; y: number } {
  const R = owner.radius;
  const fx = Math.cos(owner.angle);
  const fy = Math.sin(owner.angle);
  const sx = -fy;
  const sy = fx;
  const along = slot === 2 ? -3.3 * R : -1.55 * R;
  const side = slot === 0 ? -2.0 * R : slot === 1 ? 2.0 * R : 0;
  const tx = owner.x + fx * along + sx * side;
  const ty = owner.y + fy * along + sy * side;
  return safeWaterSpot(world as WorldState, tx, ty, R * ESCORT_SCALE + 6);
}

/**
 * Keeps each /fleet ship's three escorts in formation (sim and client mirror both call this, so
 * escorts look smooth everywhere). Returns the updated list.
 */
export function syncEscorts(escorts: Escort[], ships: ShipState[], world: Pick<WorldState, 'islands'>, dt: number, newId: () => number): Escort[] {
  const owners = new Map<number, ShipState>();
  for (const s of ships) if (s.fleetOn && s.alive && s.sinking === 0) owners.set(s.id, s);
  const out: Escort[] = [];
  const have = new Set<string>();
  for (const e of escorts) {
    const o = owners.get(e.ownerId);
    if (!o) continue;
    have.add(e.ownerId + ':' + e.slot);
    out.push(e);
  }
  for (const o of owners.values()) {
    for (let slot = 0; slot < ESCORT_COUNT; slot++) {
      if (have.has(o.id + ':' + slot)) continue;
      const p = escortTarget(o, slot, world);
      out.push({ id: newId(), ownerId: o.id, slot, x: p.x, y: p.y, vx: o.vx, vy: o.vy, angle: o.angle, bob: slot * 1.7 });
    }
  }
  const k = 1 - Math.exp(-dt * 6);
  for (const e of out) {
    const o = owners.get(e.ownerId)!;
    const p = escortTarget(o, e.slot, world);
    const dx = wrapDelta(p.x - e.x, WORLD_SIZE);
    const dy = wrapDelta(p.y - e.y, WORLD_SIZE);
    if (Math.hypot(dx, dy) > 500) {
      e.x = p.x;
      e.y = p.y;
    } else {
      e.x = wrapCoord(e.x + dx * k, WORLD_SIZE);
      e.y = wrapCoord(e.y + dy * k, WORLD_SIZE);
    }
    e.vx = o.vx;
    e.vy = o.vy;
    let da = o.angle - e.angle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    e.angle += da * k;
    e.bob += dt;
  }
  return out;
}

/** Each escort of a /fleet ship fires a small broadside on the same side as its owner. */
export function fireEscortVolley(world: WorldState, owner: ShipState, side: 'port' | 'starboard', charge: number): void {
  const escorts = (world.escorts ?? []).filter((e) => e.ownerId === owner.id);
  if (!escorts.length) return;
  const stats = computeStats(owner);
  const speed = stats.cannonSpeed * (1 + charge * 0.3);
  const range = stats.cannonRange * 0.85;
  const life = range / speed;
  const dmg = stats.cannonDamage * 0.45;
  for (const e of escorts) {
    const sideAngle = e.angle + (side === 'port' ? -Math.PI / 2 : Math.PI / 2);
    const r = owner.radius * ESCORT_SCALE;
    for (let i = 0; i < 3; i++) {
      const frac = i / 2 - 0.5;
      const ox = e.x + Math.cos(e.angle) * frac * r * 1.1 + Math.cos(sideAngle) * r * 0.6;
      const oy = e.y + Math.sin(e.angle) * frac * r * 1.1 + Math.sin(sideAngle) * r * 0.6;
      const ang = sideAngle + frac * 0.22;
      world.cannonballs.push({
        id: world.nextId++,
        ownerId: owner.id,
        x: ox,
        y: oy,
        vx: Math.cos(ang) * speed + e.vx * 0.22,
        vy: Math.sin(ang) * speed + e.vy * 0.22,
        z: 5,
        vz: 44,
        damage: dmg,
        life,
        maxLife: life,
        chainShot: false,
        charged: false,
      });
      pushParticle(world, 'muzzle', ox, oy, Math.cos(ang) * 34, Math.sin(ang) * 34, 6, 0.2, ang);
      pushParticle(world, 'smoke', ox, oy, Math.cos(ang) * 22, Math.sin(ang) * 22, 8, 0.7, ang);
    }
  }
}

/** Whirlpool swirl at a point: tangential + inward acceleration (world units / s^2). */
function whirlForce(w: Whirlpool, x: number, y: number, tangential: number, inward: number): { ax: number; ay: number; t: number } | null {
  const dx = wrapDelta(w.x - x, WORLD_SIZE);
  const dy = wrapDelta(w.y - y, WORLD_SIZE);
  const d = Math.hypot(dx, dy);
  if (d >= w.radius || d < 6) return null;
  const t = 1 - d / w.radius;
  const nx = dx / d;
  const ny = dy / d;
  const tx = -ny * w.spin;
  const ty = nx * w.spin;
  // Strongest swirl in the middle band: it slingshots ships around the rim.
  const swirl = tangential * Math.sin(t * Math.PI) + tangential * 0.25 * t;
  return { ax: tx * swirl + nx * inward * t * t, ay: ty * swirl + ny * inward * t * t, t };
}

/** Weather, whirlpools and the loot magnet. Called by stepSim after ships have moved. */
export function stepCommandEffects(world: WorldState): void {
  // Storm: stronger, gusting wind. Otherwise ease back to normal.
  const storm = world.weather === 'storm';
  const wantWind = world.wind.strengthOverride ?? (storm ? 1.9 + Math.sin(world.time * 0.9) * 0.35 + Math.sin(world.time * 2.3) * 0.15 : 1);
  world.wind.strength += (wantWind - world.wind.strength) * Math.min(1, DT * 1.5);

  const pools = world.whirlpools;
  if (pools && pools.length) {
    for (const w of pools) {
      for (const s of world.ships) {
        if (!s.alive || s.sinking > 0) continue;
        const f = whirlForce(w, s.x, s.y, 150, 90);
        if (!f) continue;
        s.vx += f.ax * DT;
        s.vy += f.ay * DT;
      }
      for (const b of world.cannonballs) {
        const f = whirlForce(w, b.x, b.y, 1, 0);
        if (!f) continue;
        const rot = w.spin * 1.6 * Math.sin(f.t * Math.PI) * DT;
        const c = Math.cos(rot);
        const sn = Math.sin(rot);
        const vx = b.vx * c - b.vy * sn;
        b.vy = b.vx * sn + b.vy * c;
        b.vx = vx;
      }
      for (const t of world.torpedoes) {
        const f = whirlForce(w, t.x, t.y, 1, 0);
        if (!f) continue;
        const rot = w.spin * 1.3 * Math.sin(f.t * Math.PI) * DT;
        const c = Math.cos(rot);
        const sn = Math.sin(rot);
        const vx = t.vx * c - t.vy * sn;
        t.vy = t.vx * sn + t.vy * c;
        t.vx = vx;
        t.angle = Math.atan2(t.vy, t.vx);
      }
      if (world.tick % 8 === 0) {
        const a = (world.tick * 0.37 + w.id) % (Math.PI * 2);
        const r = w.radius * (0.3 + ((world.tick * 0.13) % 0.55));
        pushParticle(world, 'foam', wrapCoord(w.x + Math.cos(a) * r, WORLD_SIZE), wrapCoord(w.y + Math.sin(a) * r, WORLD_SIZE), -Math.sin(a) * 50 * w.spin, Math.cos(a) * 50 * w.spin, 8, 0.6, a);
      }
    }
  }

  // Escorts hold formation.
  if ((world.escorts && world.escorts.length) || world.ships.some((s) => s.fleetOn)) {
    world.escorts = syncEscorts(world.escorts ?? [], world.ships, world, DT, () => world.nextId++);
  }

  // Loot magnet: pull loot in range smoothly toward the hull.
  for (const s of world.ships) {
    if (!s.cmdMagnet || !s.alive || s.sinking > 0) continue;
    pullLoot(world.loot, s, DT);
  }
}

/** Moves loot toward a magnet ship. Shared by the sim and the client mirror (visual only there). */
export function pullLoot(loot: WorldState['loot'], s: ShipState, dt: number): void {
  for (const l of loot) {
    if (!l.alive) continue;
    const dx = wrapDelta(s.x - l.x, WORLD_SIZE);
    const dy = wrapDelta(s.y - l.y, WORLD_SIZE);
    const d = Math.hypot(dx, dy);
    if (d > MAGNET_RANGE || d < 1) continue;
    const speed = 240 + 820 * (1 - d / MAGNET_RANGE);
    const step = Math.min(d, speed * dt);
    l.x = wrapCoord(l.x + (dx / d) * step, WORLD_SIZE);
    l.y = wrapCoord(l.y + (dy / d) * step, WORLD_SIZE);
  }
}
