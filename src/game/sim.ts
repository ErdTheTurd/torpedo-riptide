import {
  BASE_SHIP,
  BOT_COUNT,
  DT,
  ISLAND_COUNT,
  LOOT_TARGET,
  UPGRADE_EVERY_LEVELS,
  WORLD_HALF,
  WORLD_SIZE,
} from './constants';
import { resetAiMemory, thinkBot } from './ai';
import { angleDiff, clamp, lerp, normalizeAngle, wrapDist, wrapWorld } from './math';
import { makeBotName, sanitizeNickname } from './names';
import { createRng, rngInt, rngRange } from './rng';
import {
  applyTierToShip,
  cannonDamageFor,
  cannonReloadFor,
  emptyUpgrades,
  maxSpeedFor,
  thrustFor,
  torpedoDamageFor,
  torpedoReloadFor,
  turnRateFor,
} from './shipStats';
import type {
  BotPersonality,
  InputState,
  Island,
  Loot,
  LootKind,
  Particle,
  ShipState,
  UpgradeKind,
  WorldState,
} from './types';
import { emptyInput } from './types';

let nextId = 1;
function id(): number {
  return nextId++;
}

function spawnPoint(rng: () => number, islands: Island[], minClear = 90): { x: number; y: number } {
  for (let i = 0; i < 40; i++) {
    const x = rngRange(rng, -WORLD_HALF + 200, WORLD_HALF - 200);
    const y = rngRange(rng, -WORLD_HALF + 200, WORLD_HALF - 200);
    let ok = true;
    for (const isl of islands) {
      if (Math.hypot(x - isl.x, y - isl.y) < isl.radius + minClear) {
        ok = false;
        break;
      }
    }
    if (ok) return { x, y };
  }
  return { x: rngRange(rng, -500, 500), y: rngRange(rng, -500, 500) };
}

function makeIslands(rng: () => number): Island[] {
  const islands: Island[] = [];
  for (let i = 0; i < ISLAND_COUNT; i++) {
    let x = 0;
    let y = 0;
    let radius = 0;
    for (let attempt = 0; attempt < 30; attempt++) {
      x = rngRange(rng, -WORLD_HALF + 250, WORLD_HALF - 250);
      y = rngRange(rng, -WORLD_HALF + 250, WORLD_HALF - 250);
      radius = rngRange(rng, 55, 140);
      // Keep center clear for opening
      if (Math.hypot(x, y) < 380) continue;
      let ok = true;
      for (const o of islands) {
        if (Math.hypot(x - o.x, y - o.y) < radius + o.radius + 80) {
          ok = false;
          break;
        }
      }
      if (ok) break;
    }
    islands.push({
      id: id(),
      x,
      y,
      radius,
      seed: rngInt(rng, 1, 999999),
      variant: rngInt(rng, 0, 3),
    });
  }
  return islands;
}

function makeShip(
  name: string,
  isBot: boolean,
  personality: BotPersonality | null,
  x: number,
  y: number,
  angle: number,
  colorIndex: number,
  time: number,
): ShipState {
  const ship: ShipState = {
    id: id(),
    name,
    isBot,
    personality,
    x,
    y,
    vx: 0,
    vy: 0,
    angle,
    heel: 0,
    bob: 0,
    sailFill: 0.4,
    hull: BASE_SHIP.hull,
    maxHull: BASE_SHIP.hull,
    score: 0,
    level: 1,
    tier: 0,
    radius: BASE_SHIP.radius,
    gunsPerSide: BASE_SHIP.gunsPerSide,
    alive: true,
    sinking: 0,
    portReload: 0.4,
    starReload: 0.4,
    torpedoReload: 1.2,
    upgrades: emptyUpgrades(),
    kills: 0,
    lootCollected: 0,
    spawnTime: time,
    invuln: 2.2,
    colorIndex,
  };
  // Bots start with a little variety
  if (isBot && ship.score > 0) applyTierToShip(ship);
  else applyTierToShip(ship);
  ship.hull = ship.maxHull;
  return ship;
}

function makeLoot(rng: () => number, islands: Island[]): Loot {
  const roll = rng();
  let kind: LootKind = 'barrel';
  let value = 12;
  if (roll > 0.82) {
    kind = 'gold';
    value = 35;
  } else if (roll > 0.45) {
    kind = 'crate';
    value = 20;
  }
  const p = spawnPoint(rng, islands, 50);
  return {
    id: id(),
    kind,
    x: p.x,
    y: p.y,
    value,
    bob: rng() * Math.PI * 2,
    alive: true,
  };
}

function pushParticle(
  world: WorldState,
  kind: Particle['kind'],
  x: number,
  y: number,
  vx: number,
  vy: number,
  life: number,
  size: number,
  angle = 0,
): void {
  if (world.particles.length > 420) {
    // recycle oldest
    const p = world.particles.shift();
    if (p) {
      p.id = id();
      p.kind = kind;
      p.x = x;
      p.y = y;
      p.vx = vx;
      p.vy = vy;
      p.life = life;
      p.maxLife = life;
      p.size = size;
      p.angle = angle;
      world.particles.push(p);
      return;
    }
  }
  world.particles.push({
    id: id(),
    kind,
    x,
    y,
    vx,
    vy,
    life,
    maxLife: life,
    size,
    angle,
  });
}

function lineHitsIsland(ax: number, ay: number, bx: number, by: number, islands: Island[]): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  const steps = Math.ceil(len / 28);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = ax + dx * t;
    const y = ay + dy * t;
    for (const isl of islands) {
      if ((x - isl.x) ** 2 + (y - isl.y) ** 2 < (isl.radius + 4) ** 2) return true;
    }
  }
  return false;
}

function resolveIslandCollision(ship: ShipState, islands: Island[]): void {
  for (const isl of islands) {
    const { dx, dy, d } = wrapDist(isl.x, isl.y, ship.x, ship.y, WORLD_SIZE);
    const min = isl.radius + ship.radius * 0.85;
    if (d < min && d > 0.001) {
      const nx = dx / d;
      const ny = dy / d;
      const push = min - d;
      ship.x += nx * push;
      ship.y += ny * push;
      const vn = ship.vx * nx + ship.vy * ny;
      if (vn < 0) {
        ship.vx -= nx * vn * 1.35;
        ship.vy -= ny * vn * 1.35;
      }
      ship.vx *= 0.85;
      ship.vy *= 0.85;
    }
  }
}

function fireBroadside(world: WorldState, ship: ShipState, side: 'port' | 'starboard'): void {
  const sign = side === 'port' ? -1 : 1;
  const reload = cannonReloadFor(ship);
  if (side === 'port') {
    if (ship.portReload > 0) return;
    ship.portReload = reload;
  } else {
    if (ship.starReload > 0) return;
    ship.starReload = reload;
  }

  const muzzleAngle = ship.angle + sign * (Math.PI / 2);
  const guns = ship.gunsPerSide;
  for (let i = 0; i < guns; i++) {
    const along = (i - (guns - 1) / 2) * (ship.radius * 0.55);
    const ox = Math.cos(ship.angle) * along + Math.cos(muzzleAngle) * (ship.radius * 0.7);
    const oy = Math.sin(ship.angle) * along + Math.sin(muzzleAngle) * (ship.radius * 0.7);
    const spread = (i - (guns - 1) / 2) * 0.04;
    const a = muzzleAngle + spread;
    const spd = BASE_SHIP.cannonSpeed * (0.92 + Math.random() * 0.12);
    world.cannonballs.push({
      id: id(),
      ownerId: ship.id,
      x: ship.x + ox,
      y: ship.y + oy,
      vx: Math.cos(a) * spd + ship.vx * 0.25,
      vy: Math.sin(a) * spd + ship.vy * 0.25,
      z: 10,
      vz: 55 + Math.random() * 25,
      life: BASE_SHIP.cannonRange / BASE_SHIP.cannonSpeed + 0.15,
      damage: cannonDamageFor(ship),
      alive: true,
    });
    pushParticle(
      world,
      'muzzle',
      ship.x + ox,
      ship.y + oy,
      Math.cos(a) * 40,
      Math.sin(a) * 40,
      0.18,
      10,
      a,
    );
    pushParticle(
      world,
      'smoke',
      ship.x + ox,
      ship.y + oy,
      Math.cos(a) * 20 + (Math.random() - 0.5) * 15,
      Math.sin(a) * 20 + (Math.random() - 0.5) * 15,
      0.7,
      14,
    );
  }
  world.events.push({
    type: 'cannon_fire',
    x: ship.x,
    y: ship.y,
    shipId: ship.id,
    side,
  });
}

function fireTorpedo(world: WorldState, ship: ShipState): void {
  if (ship.torpedoReload > 0) return;
  ship.torpedoReload = torpedoReloadFor(ship);
  const nose = ship.radius * 1.1;
  world.torpedoes.push({
    id: id(),
    ownerId: ship.id,
    x: ship.x + Math.cos(ship.angle) * nose,
    y: ship.y + Math.sin(ship.angle) * nose,
    angle: ship.angle,
    speed: BASE_SHIP.torpedoSpeed,
    life: BASE_SHIP.torpedoRange / BASE_SHIP.torpedoSpeed,
    damage: torpedoDamageFor(ship),
    alive: true,
    wakePhase: 0,
  });
  world.events.push({ type: 'torpedo_fire', x: ship.x, y: ship.y, shipId: ship.id });
}

function dropLootFromShip(world: WorldState, ship: ShipState, rng: () => number): void {
  const count = 3 + Math.floor(ship.tier) + (ship.score > 200 ? 2 : 0);
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const r = rng() * ship.radius * 1.8;
    const kindRoll = rng();
    const kind: LootKind = kindRoll > 0.7 ? 'gold' : kindRoll > 0.35 ? 'crate' : 'barrel';
    const value = kind === 'gold' ? 30 : kind === 'crate' ? 18 : 12;
    world.loot.push({
      id: id(),
      kind,
      x: ship.x + Math.cos(a) * r,
      y: ship.y + Math.sin(a) * r,
      value: value + ship.tier * 4,
      bob: rng() * 6,
      alive: true,
    });
  }
}

function damageShip(
  world: WorldState,
  target: ShipState,
  amount: number,
  attackerId: number,
  hx: number,
  hy: number,
  rng: () => number,
): void {
  if (!target.alive || target.invuln > 0 || target.sinking > 0) return;
  target.hull -= amount;
  world.events.push({ type: 'hit', x: hx, y: hy, shipId: target.id, value: amount });
  for (let i = 0; i < 6; i++) {
    const a = rng() * Math.PI * 2;
    pushParticle(
      world,
      'splinter',
      hx,
      hy,
      Math.cos(a) * rngRange(rng, 40, 120),
      Math.sin(a) * rngRange(rng, 40, 120),
      rngRange(rng, 0.35, 0.7),
      rngRange(rng, 2, 5),
      a,
    );
  }
  if (target.hull <= 0) {
    target.hull = 0;
    target.sinking = 0.001;
    const attacker = world.ships.find((s) => s.id === attackerId);
    if (attacker && attacker.alive) {
      attacker.kills += 1;
      attacker.score += 40 + target.tier * 25 + Math.floor(target.score * 0.08);
      maybeLevelUp(world, attacker);
    }
    dropLootFromShip(world, target, rng);
    world.events.push({ type: 'sink', x: target.x, y: target.y, shipId: target.id });
  }
}

function maybeLevelUp(world: WorldState, ship: ShipState): void {
  const prevLevel = ship.level;
  applyTierToShip(ship);
  if (ship.level > prevLevel) {
    world.events.push({ type: 'level_up', x: ship.x, y: ship.y, shipId: ship.id, value: ship.level });
    if (
      !ship.isBot &&
      ship.id === world.playerId &&
      ship.level > 1 &&
      (ship.level - 1) % UPGRADE_EVERY_LEVELS === 0
    ) {
      offerUpgrade(world, ship);
    }
  }
}

function offerUpgrade(world: WorldState, ship: ShipState): void {
  const all: UpgradeKind[] = ['reload', 'hull', 'speed', 'torpedo'];
  // Pick 3 unique
  const shuffled = [...all].sort(() => Math.random() - 0.5);
  world.pendingUpgradeFor = ship.id;
  world.pendingUpgrades = shuffled.slice(0, 3);
  world.events.push({
    type: 'upgrade_offer',
    x: ship.x,
    y: ship.y,
    shipId: ship.id,
    upgrades: world.pendingUpgrades,
  });
}

export function chooseUpgrade(world: WorldState, kind: UpgradeKind): void {
  if (world.pendingUpgradeFor == null) return;
  const ship = world.ships.find((s) => s.id === world.pendingUpgradeFor);
  if (!ship) {
    world.pendingUpgradeFor = null;
    world.pendingUpgrades = [];
    return;
  }
  ship.upgrades[kind] += 1;
  if (kind === 'hull') {
    applyTierToShip(ship);
    ship.hull = Math.min(ship.maxHull, ship.hull + 28);
  } else {
    applyTierToShip(ship);
  }
  world.pendingUpgradeFor = null;
  world.pendingUpgrades = [];
}

function integrateShip(ship: ShipState, input: InputState, dt: number): void {
  if (!ship.alive) return;

  if (ship.sinking > 0) {
    ship.sinking = Math.min(1, ship.sinking + dt * 0.35);
    ship.vx *= 0.96;
    ship.vy *= 0.96;
    ship.heel = lerp(ship.heel, 0.9, dt * 2);
    ship.x = wrapWorld(ship.x + ship.vx * dt, WORLD_SIZE);
    ship.y = wrapWorld(ship.y + ship.vy * dt, WORLD_SIZE);
    if (ship.sinking >= 1) ship.alive = false;
    return;
  }

  if (ship.invuln > 0) ship.invuln -= dt;
  if (ship.portReload > 0) ship.portReload -= dt;
  if (ship.starReload > 0) ship.starReload -= dt;
  if (ship.torpedoReload > 0) ship.torpedoReload -= dt;

  let turnCmd = input.turn;
  if (input.mouseSteer) {
    const dx = input.aimX - ship.x;
    const dy = input.aimY - ship.y;
    // wrap aim
    const w = wrapDist(ship.x, ship.y, input.aimX, input.aimY, WORLD_SIZE);
    const desired = Math.atan2(w.dy, w.dx);
    turnCmd = clamp(angleDiff(ship.angle, desired) * 1.6, -1, 1);
    void dx;
    void dy;
  }

  const turnSpeed = turnRateFor(ship);
  const speed = Math.hypot(ship.vx, ship.vy);
  // Turning radius grows with speed — drifting feel
  const turnScale = 0.45 + 0.55 * clamp(1 - speed / (maxSpeedFor(ship) + 40), 0, 1) + 0.35;
  ship.angle = normalizeAngle(ship.angle + turnCmd * turnSpeed * turnScale * dt);

  const thrust = thrustFor(ship) * clamp(input.thrust, -0.35, 1);
  ship.vx += Math.cos(ship.angle) * thrust * dt;
  ship.vy += Math.sin(ship.angle) * thrust * dt;

  // Lateral drag for skid
  const forward = Math.cos(ship.angle) * ship.vx + Math.sin(ship.angle) * ship.vy;
  let lateralX = ship.vx - Math.cos(ship.angle) * forward;
  let lateralY = ship.vy - Math.sin(ship.angle) * forward;
  lateralX *= Math.pow(BASE_SHIP.lateralDrag, dt * 60);
  lateralY *= Math.pow(BASE_SHIP.lateralDrag, dt * 60);
  let fx = Math.cos(ship.angle) * forward;
  let fy = Math.sin(ship.angle) * forward;
  ship.vx = fx + lateralX;
  ship.vy = fy + lateralY;

  // Overall drag + clamp
  const drag = Math.pow(BASE_SHIP.drag, dt * 60);
  ship.vx *= drag;
  ship.vy *= drag;
  const maxSpd = maxSpeedFor(ship);
  const spd = Math.hypot(ship.vx, ship.vy);
  if (spd > maxSpd) {
    ship.vx = (ship.vx / spd) * maxSpd;
    ship.vy = (ship.vy / spd) * maxSpd;
  }

  ship.x = wrapWorld(ship.x + ship.vx * dt, WORLD_SIZE);
  ship.y = wrapWorld(ship.y + ship.vy * dt, WORLD_SIZE);

  // Visual state (also used by renderer; kept in sim for determinism of bob seed)
  ship.heel = lerp(ship.heel, turnCmd * 0.35 + clamp(spd / maxSpd, 0, 1) * 0.05, dt * 4);
  ship.bob += dt * (2.2 + spd * 0.01);
  ship.sailFill = lerp(ship.sailFill, clamp(0.25 + input.thrust * 0.75 + spd / maxSpd * 0.2, 0.15, 1), dt * 3);
}

function maintainLoot(world: WorldState, rng: () => number): void {
  let alive = 0;
  for (const l of world.loot) if (l.alive) alive++;
  while (alive < LOOT_TARGET) {
    world.loot.push(makeLoot(rng, world.islands));
    alive++;
  }
}

function respawnBot(world: WorldState, ship: ShipState, rng: () => number): void {
  const p = spawnPoint(rng, world.islands, 100);
  ship.x = p.x;
  ship.y = p.y;
  ship.vx = 0;
  ship.vy = 0;
  ship.angle = rng() * Math.PI * 2;
  ship.alive = true;
  ship.sinking = 0;
  ship.score = Math.max(0, Math.floor(ship.score * 0.25));
  ship.upgrades = emptyUpgrades();
  applyTierToShip(ship);
  ship.hull = ship.maxHull;
  ship.invuln = 2.5;
  ship.portReload = 0.5;
  ship.starReload = 0.5;
  ship.torpedoReload = 1.5;
  ship.kills = 0;
  ship.lootCollected = 0;
  ship.spawnTime = world.time;
}

export function createWorld(playerName: string, seed = Date.now()): WorldState {
  nextId = 1;
  resetAiMemory();
  const rng = createRng(seed);
  const islands = makeIslands(rng);
  const usedNames = new Set<string>();
  const personalities: BotPersonality[] = ['trader', 'hunter', 'scavenger'];
  const ships: ShipState[] = [];

  const playerPos = spawnPoint(rng, islands, 120);
  const player = makeShip(
    sanitizeNickname(playerName),
    false,
    null,
    playerPos.x,
    playerPos.y,
    rng() * Math.PI * 2,
    0,
    0,
  );
  ships.push(player);

  for (let i = 0; i < BOT_COUNT; i++) {
    const p = spawnPoint(rng, islands, 100);
    const pers = personalities[i % 3]!;
    const bot = makeShip(
      makeBotName(rng, usedNames),
      true,
      pers,
      p.x,
      p.y,
      rng() * Math.PI * 2,
      1 + (i % 6),
      0,
    );
    // Seed bot scores for interest
    bot.score = rngInt(rng, 0, 180);
    applyTierToShip(bot);
    bot.hull = bot.maxHull;
    ships.push(bot);
  }

  const loot: Loot[] = [];
  for (let i = 0; i < LOOT_TARGET; i++) loot.push(makeLoot(rng, islands));

  return {
    tick: 0,
    time: 0,
    seed,
    ships,
    cannonballs: [],
    torpedoes: [],
    loot,
    islands,
    particles: [],
    events: [],
    pendingUpgradeFor: null,
    pendingUpgrades: [],
    playerId: player.id,
    gameOver: false,
    stats: { timeAlive: 0, shipsSunk: 0, lootCollected: 0, score: 0 },
  };
}

export function stepSim(
  world: WorldState,
  playerInput: InputState,
  rng: () => number = Math.random,
): void {
  world.events.length = 0;
  world.tick += 1;
  world.time += DT;
  const paused = world.pendingUpgradeFor != null && !world.gameOver;

  const inputs = new Map<number, InputState>();
  for (const ship of world.ships) {
    if (!ship.alive && ship.isBot) {
      // Respawn bots after a short delay (sinking finished)
      if (!ship.alive) {
        // handled below
      }
    }
    if (ship.id === world.playerId) {
      inputs.set(ship.id, paused ? emptyInput() : playerInput);
    } else if (ship.isBot && ship.alive && ship.sinking === 0 && !paused) {
      inputs.set(ship.id, thinkBot(world, ship, rng));
    } else {
      inputs.set(ship.id, emptyInput());
    }
  }

  // Fire from inputs before integrate (same tick)
  if (!paused) {
    for (const ship of world.ships) {
      if (!ship.alive || ship.sinking > 0 || ship.invuln > 1.5) continue;
      const input = inputs.get(ship.id) ?? emptyInput();
      if (input.firePort) fireBroadside(world, ship, 'port');
      if (input.fireStarboard) fireBroadside(world, ship, 'starboard');
      if (input.fireTorpedo) fireTorpedo(world, ship);
    }
  }

  for (const ship of world.ships) {
    const input = inputs.get(ship.id) ?? emptyInput();
    if (!paused || ship.id !== world.playerId) {
      // When upgrade pending, freeze everyone lightly — still animate bob
      if (paused) {
        ship.bob += DT * 1.5;
        continue;
      }
    }
    integrateShip(ship, input, DT);
    if (ship.alive && ship.sinking === 0) resolveIslandCollision(ship, world.islands);
  }

  // Cannonballs
  for (const ball of world.cannonballs) {
    if (!ball.alive) continue;
    const prevX = ball.x;
    const prevY = ball.y;
    ball.x += ball.vx * DT;
    ball.y += ball.vy * DT;
    ball.vz -= 140 * DT;
    ball.z += ball.vz * DT;
    ball.life -= DT;
    if (lineHitsIsland(prevX, prevY, ball.x, ball.y, world.islands) || ball.z <= 0 || ball.life <= 0) {
      ball.alive = false;
      pushParticle(world, 'splash', ball.x, ball.y, 0, 0, 0.45, 16);
      world.events.push({ type: 'splash', x: ball.x, y: ball.y });
      continue;
    }
    for (const ship of world.ships) {
      if (!ship.alive || ship.sinking > 0 || ship.id === ball.ownerId) continue;
      const { d } = wrapDist(ball.x, ball.y, ship.x, ship.y, WORLD_SIZE);
      if (d < ship.radius * 0.95) {
        ball.alive = false;
        damageShip(world, ship, ball.damage, ball.ownerId, ball.x, ball.y, rng);
        break;
      }
    }
  }

  // Torpedoes
  for (const tor of world.torpedoes) {
    if (!tor.alive) continue;
    const prevX = tor.x;
    const prevY = tor.y;
    tor.x += Math.cos(tor.angle) * tor.speed * DT;
    tor.y += Math.sin(tor.angle) * tor.speed * DT;
    tor.life -= DT;
    tor.wakePhase += DT * 10;
    if (world.tick % 3 === 0) {
      pushParticle(
        world,
        'bubble',
        tor.x - Math.cos(tor.angle) * 8,
        tor.y - Math.sin(tor.angle) * 8,
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20,
        0.55,
        3 + Math.random() * 3,
      );
    }
    if (lineHitsIsland(prevX, prevY, tor.x, tor.y, world.islands) || tor.life <= 0) {
      tor.alive = false;
      pushParticle(world, 'splash', tor.x, tor.y, 0, 0, 0.6, 22);
      world.events.push({ type: 'splash', x: tor.x, y: tor.y });
      continue;
    }
    for (const ship of world.ships) {
      if (!ship.alive || ship.sinking > 0 || ship.id === tor.ownerId) continue;
      const { d } = wrapDist(tor.x, tor.y, ship.x, ship.y, WORLD_SIZE);
      if (d < ship.radius * 1.05) {
        tor.alive = false;
        damageShip(world, ship, tor.damage, tor.ownerId, tor.x, tor.y, rng);
        for (let i = 0; i < 8; i++) {
          pushParticle(
            world,
            'splash',
            tor.x,
            tor.y,
            (Math.random() - 0.5) * 80,
            (Math.random() - 0.5) * 80,
            0.5,
            10,
          );
        }
        break;
      }
    }
  }

  // Loot pickup
  if (!paused) {
    for (const ship of world.ships) {
      if (!ship.alive || ship.sinking > 0) continue;
      for (const loot of world.loot) {
        if (!loot.alive) continue;
        const { d } = wrapDist(ship.x, ship.y, loot.x, loot.y, WORLD_SIZE);
        if (d < ship.radius + 14) {
          loot.alive = false;
          ship.score += loot.value;
          ship.lootCollected += loot.value;
          world.events.push({ type: 'loot', x: loot.x, y: loot.y, shipId: ship.id, value: loot.value });
          maybeLevelUp(world, ship);
        }
      }
      // Bob loot
    }
    for (const loot of world.loot) {
      if (loot.alive) loot.bob += DT * 2.5;
    }
    maintainLoot(world, rng);
  }

  // Particles
  for (const p of world.particles) {
    p.life -= DT;
    p.x += p.vx * DT;
    p.y += p.vy * DT;
    p.vx *= 0.96;
    p.vy *= 0.96;
  }
  world.particles = world.particles.filter((p) => p.life > 0);
  world.cannonballs = world.cannonballs.filter((b) => b.alive);
  world.torpedoes = world.torpedoes.filter((t) => t.alive);
  world.loot = world.loot.filter((l) => l.alive);

  // Bot respawn
  for (const ship of world.ships) {
    if (ship.isBot && !ship.alive) {
      respawnBot(world, ship, rng);
    }
  }

  // Sinking FX
  for (const ship of world.ships) {
    if (ship.sinking > 0 && ship.sinking < 1) {
      if (world.tick % 4 === 0) {
        pushParticle(
          world,
          'bubble',
          ship.x + (Math.random() - 0.5) * ship.radius,
          ship.y + (Math.random() - 0.5) * ship.radius,
          (Math.random() - 0.5) * 20,
          (Math.random() - 0.5) * 20,
          0.8,
          4,
        );
        pushParticle(
          world,
          'foam',
          ship.x,
          ship.y,
          (Math.random() - 0.5) * 30,
          (Math.random() - 0.5) * 30,
          0.5,
          8,
        );
      }
    }
  }

  // Player stats / death
  const player = world.ships.find((s) => s.id === world.playerId);
  if (player) {
    if (player.alive && player.sinking === 0) {
      world.stats.timeAlive = world.time - player.spawnTime;
      world.stats.shipsSunk = player.kills;
      world.stats.lootCollected = player.lootCollected;
      world.stats.score = player.score;
    }
    if (!player.alive || player.sinking >= 1) {
      world.gameOver = true;
      world.stats.timeAlive = world.time - player.spawnTime;
      world.stats.shipsSunk = player.kills;
      world.stats.lootCollected = player.lootCollected;
      world.stats.score = player.score;
    }
  }

  // Soft ship-ship separation
  if (!paused) {
    for (let i = 0; i < world.ships.length; i++) {
      const a = world.ships[i]!;
      if (!a.alive || a.sinking > 0) continue;
      for (let j = i + 1; j < world.ships.length; j++) {
        const b = world.ships[j]!;
        if (!b.alive || b.sinking > 0) continue;
        const { dx, dy, d } = wrapDist(a.x, a.y, b.x, b.y, WORLD_SIZE);
        const min = a.radius + b.radius;
        if (d > 0 && d < min) {
          const push = (min - d) * 0.5;
          const nx = dx / d;
          const ny = dy / d;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        }
      }
    }
  }

}
