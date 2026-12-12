/**
 * The Kraken: a sea-monster boss that surfaces mid-match (or on /kraken), slams ships that sail
 * too close with telegraphed tentacles, drags the careless into an ink whirlpool, and spills a
 * treasure hoard when it sinks. Runs in the offline sim and on the online host; clients only
 * mirror the compact state from snapshots (see net/protocol.ts `kr`).
 */
import { DT, WORLD_SIZE } from './constants';
import { clamp, wrapCoord, wrapDelta } from './math';
import type { Rng } from './rng';
import { awardScore, addSinkFeed, damageShip, makeLoot, pushCallout, spawnParticle } from './sim';
import type { KrakenState, LootKind, ShipState, WorldState } from './types';

export const KRAKEN_HP = 900;
export const KRAKEN_RADIUS = 92;
export const KRAKEN_FIRST_AT_MIN = 48;
export const KRAKEN_RESPAWN = 90;
export const KRAKEN_RISE_TIME = 2.4;
export const KRAKEN_SINK_TIME = 2.2;
/** How far a tentacle can reach from the mantle centre. */
export const KRAKEN_REACH = 470;
export const KRAKEN_SLAM_WARN = 1.1;
export const KRAKEN_SLAM_LIFE = 2.1;
export const KRAKEN_SLAM_RADIUS = 80;
export const KRAKEN_SLAM_DAMAGE = 34;
export const KRAKEN_PULL_RANGE = 600;
export const KRAKEN_PULL_TIME = 3.2;
export const KRAKEN_KILL_SCORE = 250;
/** Shipwright coins deposited for the killing blow (client side, see main.ts). */
export const KRAKEN_KILL_COINS = 500;

const HALF = WORLD_SIZE / 2;

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(wrapDelta(ax - bx, WORLD_SIZE), wrapDelta(ay - by, WORLD_SIZE));
}

export function afloat(s: ShipState): boolean {
  return s.alive && s.sinking === 0;
}

/** First timed Kraken: a little after the first minute, nudged by the seed so rooms differ. */
export function krakenFirstTimer(seed: number): number {
  return KRAKEN_FIRST_AT_MIN + (Math.abs(seed | 0) % 13);
}

function spotClear(world: WorldState, x: number, y: number, islandPad: number, shipPad: number): boolean {
  for (const isl of world.islands) {
    if (dist(x, y, isl.x, isl.y) < isl.radius * 1.12 + islandPad) return false;
  }
  if (shipPad > 0) {
    for (const s of world.ships) {
      if (!afloat(s)) continue;
      if (dist(x, y, s.x, s.y) < shipPad) return false;
    }
  }
  return true;
}

/**
 * Open water for the Kraken, clear of every island shore. Timed spawns pick a spot a compass-glance
 * away from the humans; a summon drops it just ahead of the caster.
 */
export function findKrakenSpot(world: WorldState, rng: Rng, caller: ShipState | null): { x: number; y: number } {
  const islandPad = KRAKEN_RADIUS + 190;
  if (caller) {
    for (const ahead of [520, 640, 440, 760]) {
      for (let k = 0; k < 12; k++) {
        const off = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.42;
        const a = caller.angle + off;
        const x = wrapCoord(caller.x + Math.cos(a) * ahead, WORLD_SIZE);
        const y = wrapCoord(caller.y + Math.sin(a) * ahead, WORLD_SIZE);
        if (spotClear(world, x, y, islandPad, 260)) return { x, y };
      }
    }
  }
  const humans = world.ships.filter((s) => !s.isBot && afloat(s));
  let best: { x: number; y: number; score: number } | null = null;
  for (let i = 0; i < 160; i++) {
    const x = rng.range(-HALF + 220, HALF - 220);
    const y = rng.range(-HALF + 220, HALF - 220);
    if (!spotClear(world, x, y, islandPad, 380)) continue;
    let nearest = Infinity;
    for (const h of humans) nearest = Math.min(nearest, dist(x, y, h.x, h.y));
    if (!Number.isFinite(nearest)) return { x, y };
    // Prefer ~900 away: far enough to be a trip, near enough for the compass to matter.
    const score = -Math.abs(nearest - 900);
    if (nearest >= 560 && (!best || score > best.score)) best = { x, y, score };
  }
  if (best) return { x: best.x, y: best.y };
  for (let i = 0; i < 200; i++) {
    const x = rng.range(-HALF + 220, HALF - 220);
    const y = rng.range(-HALF + 220, HALF - 220);
    if (spotClear(world, x, y, islandPad * 0.8, 0)) return { x, y };
  }
  return { x: 0, y: 0 };
}

/** Brings the Kraken up. If it is already afloat it is hauled next to the caller instead. */
export function spawnKraken(world: WorldState, rng: Rng, caller: ShipState | null = null): KrakenState {
  const spot = findKrakenSpot(world, rng, caller);
  const existing = world.kraken;
  if (existing && existing.state !== 2) {
    existing.x = spot.x;
    existing.y = spot.y;
    existing.slams = [];
    existing.pull = 0;
    return existing;
  }
  const k: KrakenState = {
    x: spot.x,
    y: spot.y,
    hp: KRAKEN_HP,
    maxHp: KRAKEN_HP,
    radius: KRAKEN_RADIUS,
    state: 0,
    stateT: 0,
    pull: 0,
    atkTimer: 3.2,
    inkTimer: 9,
    heading: rng.range(0, Math.PI * 2),
    lastHitBy: null,
    slams: [],
  };
  world.kraken = k;
  pushCallout(world, 'The Kraken rises from the deep!', 'Follow the compass mark. Sink it for the hoard.', 'rust', 4.2);
  world.events.push({ type: 'kraken_rise', x: k.x, y: k.y, heavy: true });
  for (let i = 0; i < 3; i++) spawnParticle(world, 'ring', k.x, k.y, 0, 0, 60 + i * 38, 1.2 + i * 0.25, 0);
  return k;
}

/** /kraken off: the monster sinks away without a hoard. */
export function dismissKraken(world: WorldState): boolean {
  const k = world.kraken;
  if (!k) return false;
  world.events.push({ type: 'kraken_die', x: k.x, y: k.y, value: 0 });
  world.kraken = null;
  if (world.krakenTimer !== undefined) world.krakenTimer = KRAKEN_RESPAWN;
  return true;
}

/** True while the Kraken can be shot (surfaced and not yet sinking). */
export function krakenVulnerable(world: WorldState): boolean {
  return !!world.kraken && world.kraken.state === 1;
}

/**
 * A projectile at (x, y) with the given pad hit the mantle? Returns true when it should be consumed
 * (it splashes off a rising Kraken without harm). A sinking Kraken lets shots through.
 */
export function projectileHitsKraken(world: WorldState, x: number, y: number, pad: number): boolean {
  const k = world.kraken;
  if (!k || k.state === 2) return false;
  return dist(x, y, k.x, k.y) < k.radius * 0.92 + pad;
}

/** Applies projectile damage. Returns the damage actually dealt (0 while it is still rising). */
export function damageKraken(
  world: WorldState,
  amount: number,
  attackerId: number | null,
  x: number,
  y: number,
  rng: Rng,
  heavy = false,
): number {
  const k = world.kraken;
  if (!k || k.state !== 1) {
    spawnParticle(world, 'splash', x, y, 0, 0, 12, 0.4, 0);
    return 0;
  }
  const dmg = Math.min(k.hp, Math.max(1, Math.round(amount)));
  k.hp -= dmg;
  k.lastHitBy = attackerId;
  world.events.push({ type: 'kraken_hit', x, y, attackerId: attackerId ?? undefined, value: dmg, heavy });
  for (let i = 0; i < (heavy ? 7 : 3); i++) {
    const a = rng.range(0, Math.PI * 2);
    const sp = rng.range(40, heavy ? 150 : 100);
    spawnParticle(world, 'droplet', x, y, Math.cos(a) * sp, Math.sin(a) * sp - 20, rng.range(3, 5.5), 0.5, a);
  }
  spawnParticle(world, 'ring', x, y, 0, 0, heavy ? 30 : 18, 0.5, 0);
  if (k.hp <= 0) killKraken(world, rng);
  return dmg;
}

function killKraken(world: WorldState, rng: Rng): void {
  const k = world.kraken;
  if (!k) return;
  k.hp = 0;
  k.state = 2;
  k.stateT = 0;
  k.slams = [];
  k.pull = 0;
  const killerId = k.lastHitBy;
  const killer = killerId != null ? world.ships.find((s) => s.id === killerId) : undefined;

  const spill = (kind: LootKind, n: number, r0: number, r1: number, value?: () => number): void => {
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(r0, r1);
      const lx = wrapCoord(k.x + Math.cos(a) * d, WORLD_SIZE);
      const ly = wrapCoord(k.y + Math.sin(a) * d, WORLD_SIZE);
      world.loot.push(makeLoot(world.nextId++, lx, ly, rng, kind, value ? value() : undefined));
    }
  };
  spill('gold', 24, 70, 300, () => Math.round(rng.range(36, 64)));
  spill('repair', 4, 90, 220);
  spill('torpedo', 2, 90, 240);
  spill('powder', 2, 90, 240);

  for (let i = 0; i < 3; i++) spawnParticle(world, 'swirl', k.x, k.y, 0, 0, k.radius * (1.2 + i * 0.5), 1.8 + i * 0.3, 0);
  for (let i = 0; i < 14; i++) {
    const a = rng.range(0, Math.PI * 2);
    const sp = rng.range(30, 110);
    spawnParticle(world, 'debris', k.x + Math.cos(a) * 30, k.y + Math.sin(a) * 30, Math.cos(a) * sp, Math.sin(a) * sp, rng.range(6, 11), 2.4, a);
  }

  if (killer) {
    awardScore(world, killer, KRAKEN_KILL_SCORE, rng);
    if (killer.id === world.playerId) {
      world.stats.shipsSunk += 1;
      pushCallout(world, 'The Kraken is slain!', '+' + KRAKEN_KILL_SCORE + ' score, hoard spilled nearby', 'mustard', 4);
    }
    addSinkFeed(world, killer.name + ' slew the Kraken', true, killer.id === world.playerId);
  } else {
    addSinkFeed(world, 'The Kraken sank beneath the waves', true, false);
  }
  world.events.push({ type: 'kraken_die', x: k.x, y: k.y, attackerId: killer?.id, heavy: true, value: 1 });
  if (world.krakenTimer !== undefined) world.krakenTimer = KRAKEN_RESPAWN;
}

/** ICBM blasts near the mantle batter it (the blast hits the Kraken as well as the targeted ship). */
export function krakenNukeBlast(world: WorldState, x: number, y: number, ownerId: number, rng: Rng): void {
  const k = world.kraken;
  if (!k || k.state !== 1) return;
  if (dist(x, y, k.x, k.y) < k.radius + 340) damageKraken(world, 300, ownerId, k.x, k.y, rng, true);
}

function pickSlamTarget(world: WorldState, k: KrakenState): ShipState | null {
  let best: ShipState | null = null;
  let bestScore = Infinity;
  for (const s of world.ships) {
    if (!afloat(s) || s.ghost || s.isEventGalleon) continue;
    const d = dist(s.x, s.y, k.x, k.y);
    if (d > KRAKEN_REACH - 40 || d < k.radius * 0.8) continue;
    // Skip ships already marked by a live ripple.
    if (k.slams.some((sl) => !sl.struck && dist(sl.x, sl.y, s.x, s.y) < KRAKEN_SLAM_RADIUS)) continue;
    const score = d + (s.isBot ? 260 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

export function stepKraken(world: WorldState, rng: Rng): void {
  // Timed surfacing, only while a human is actually afloat.
  if (!world.kraken && world.krakenTimer !== undefined) {
    if (world.ships.some((s) => !s.isBot && afloat(s))) world.krakenTimer -= DT;
    if (world.krakenTimer <= 0) spawnKraken(world, rng, null);
  }
  const k = world.kraken;
  if (!k) return;
  k.stateT += DT;

  if (k.state === 2) {
    if (k.stateT >= KRAKEN_SINK_TIME) world.kraken = null;
    return;
  }
  if (k.state === 0) {
    if (world.tick % 6 === 0) {
      const a = rng.range(0, Math.PI * 2);
      const r = k.radius * rng.range(0.7, 1.3);
      spawnParticle(world, 'foam', k.x + Math.cos(a) * r, k.y + Math.sin(a) * r, Math.cos(a) * 36, Math.sin(a) * 36, 9, 0.8, a);
    }
    if (k.stateT >= KRAKEN_RISE_TIME) {
      k.state = 1;
      k.stateT = 0;
      world.events.push({ type: 'splash', x: k.x, y: k.y, heavy: true });
    }
  }

  const enraged = k.hp < k.maxHp * 0.5;

  if (k.state === 1) {
    // Lurk toward the nearest sailor, never into an island shore.
    let near: ShipState | null = null;
    let nd = 1500;
    for (const s of world.ships) {
      if (!afloat(s) || s.ghost || s.isBot) continue;
      const d = dist(s.x, s.y, k.x, k.y);
      if (d < nd) {
        nd = d;
        near = s;
      }
    }
    if (near && nd > k.radius + 260) {
      const want = Math.atan2(wrapDelta(near.y - k.y, WORLD_SIZE), wrapDelta(near.x - k.x, WORLD_SIZE));
      let dh = want - k.heading;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      k.heading += clamp(dh, -0.6 * DT, 0.6 * DT);
      const sp = enraged ? 22 : 15;
      const nx = wrapCoord(k.x + Math.cos(k.heading) * sp * DT, WORLD_SIZE);
      const ny = wrapCoord(k.y + Math.sin(k.heading) * sp * DT, WORLD_SIZE);
      let free = true;
      for (const isl of world.islands) {
        if (dist(nx, ny, isl.x, isl.y) < isl.radius * 1.12 + k.radius + 70) {
          free = false;
          break;
        }
      }
      if (free) {
        k.x = nx;
        k.y = ny;
      } else {
        k.heading += 1.2 * DT;
      }
    }

    // Tentacle slams.
    k.atkTimer -= DT;
    const maxSlams = enraged ? 2 : 1;
    if (k.atkTimer <= 0 && k.slams.filter((s) => !s.struck).length < maxSlams) {
      const tgt = pickSlamTarget(world, k);
      if (tgt) {
        const lead = 0.95;
        let sx = tgt.x + tgt.vx * lead;
        let sy = tgt.y + tgt.vy * lead;
        const dx = wrapDelta(sx - k.x, WORLD_SIZE);
        const dy = wrapDelta(sy - k.y, WORLD_SIZE);
        const d = Math.hypot(dx, dy) || 1;
        const lim = Math.min(d, KRAKEN_REACH - 30);
        sx = wrapCoord(k.x + (dx / d) * lim, WORLD_SIZE);
        sy = wrapCoord(k.y + (dy / d) * lim, WORLD_SIZE);
        k.slams.push({ id: world.nextId++, x: sx, y: sy, t: 0, struck: false });
        k.atkTimer = enraged ? 1.5 : 2.4;
      } else {
        k.atkTimer = 0.4;
      }
    }

    // Ink spray + whirlpool pull.
    if (k.pull > 0) {
      k.pull = Math.max(0, k.pull - DT);
    } else {
      k.inkTimer -= DT;
      if (k.inkTimer <= 0) {
        const prey = world.ships.some((s) => afloat(s) && !s.ghost && !s.isBot && dist(s.x, s.y, k.x, k.y) < KRAKEN_PULL_RANGE);
        if (prey) {
          k.pull = KRAKEN_PULL_TIME;
          k.inkTimer = enraged ? 11 : 15;
          world.events.push({ type: 'kraken_ink', x: k.x, y: k.y, heavy: true });
        } else {
          k.inkTimer = 2;
        }
      }
    }
  }

  // Slam timeline (ripple, strike, retract).
  for (let i = k.slams.length - 1; i >= 0; i--) {
    const sl = k.slams[i]!;
    sl.t += DT;
    if (!sl.struck && sl.t >= KRAKEN_SLAM_WARN) {
      sl.struck = true;
      world.events.push({ type: 'kraken_slam', x: sl.x, y: sl.y, heavy: true });
      spawnParticle(world, 'plume', sl.x, sl.y, 0, -30, 34, 0.8, 0);
      spawnParticle(world, 'ring', sl.x, sl.y, 0, 0, KRAKEN_SLAM_RADIUS * 0.7, 0.7, 0);
      for (let n = 0; n < 8; n++) {
        const a = rng.range(0, Math.PI * 2);
        spawnParticle(world, 'droplet', sl.x, sl.y, Math.cos(a) * 110, Math.sin(a) * 110 - 24, rng.range(3, 5.5), 0.6, a);
      }
      for (const s of world.ships) {
        if (!afloat(s) || s.ghost) continue;
        const d = dist(s.x, s.y, sl.x, sl.y);
        if (d > KRAKEN_SLAM_RADIUS + s.radius * 0.6) continue;
        const ax = wrapDelta(s.x - sl.x, WORLD_SIZE);
        const ay = wrapDelta(s.y - sl.y, WORLD_SIZE);
        const al = Math.hypot(ax, ay) || 1;
        s.vx += (ax / al) * 240;
        s.vy += (ay / al) * 240;
        damageShip(world, s, KRAKEN_SLAM_DAMAGE, null, sl.x, sl.y, rng, { heavy: true });
      }
    }
    if (sl.t >= KRAKEN_SLAM_LIFE) k.slams.splice(i, 1);
  }

  // Forces on ships: the whirlpool pull, bots steering clear, and a solid mantle.
  const bodyR = k.radius * 0.86;
  for (const s of world.ships) {
    if (!afloat(s) || s.ghost) continue;
    const dx = wrapDelta(k.x - s.x, WORLD_SIZE);
    const dy = wrapDelta(k.y - s.y, WORLD_SIZE);
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d;
    const uy = dy / d;
    if (k.pull > 0 && d < KRAKEN_PULL_RANGE) {
      const f = 1 - d / KRAKEN_PULL_RANGE;
      const a = 130 + 300 * f;
      s.vx += (ux * a - uy * 90 * f) * DT;
      s.vy += (uy * a + ux * 90 * f) * DT;
    } else if (s.isBot && d < 640) {
      const f = 1 - d / 640;
      s.vx -= ux * 190 * f * DT;
      s.vy -= uy * 190 * f * DT;
    }
    const minD = bodyR + s.radius * 0.8;
    if (d < minD) {
      s.x = wrapCoord(k.x - ux * minD, WORLD_SIZE);
      s.y = wrapCoord(k.y - uy * minD, WORLD_SIZE);
      const into = s.vx * ux + s.vy * uy;
      if (into > 0) {
        s.vx -= ux * into * 1.4;
        s.vy -= uy * into * 1.4;
      }
    }
  }
}
