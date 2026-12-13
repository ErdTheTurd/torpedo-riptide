import { chooseBotPath, computeBotInput } from './ai';
import { fireEscortVolley, safeWaterSpot, stepCommandEffects } from './commands';
import {
  BASE_SHIP,
  BOUNTY_BONUS,
  BOUNTY_MIN_SCORE,
  CHARGE_TIME,
  DT,
  ISLAND_COUNT,
  LEVEL_STEP,
  LOOT_TARGET,
  PARTICLE_CAP_HIGH,
  SPAWN_CLEAR_DIST,
  SPAWN_INVULN,
  WORLD_SIZE,
} from './constants';
import { generateCurrents, sampleCurrent, stepWind, windSpeedFactor } from './currents';
import {
  type DifficultyDef,
  getDifficulty,
  loadDifficulty,
  pickPersonality,
} from './difficulty';
import { angleDiff, clamp, moveTowardAngle, normalizeAngle, wrapCoord, wrapDelta } from './math';
import { makeBotName, sanitizeNickname } from './names';
import { consumeArmedBoosts, loadCosmetics, randomBotCosmetics, type EquippedCosmetics } from './cosmetics';
import {
  clampHomingLevel,
  emptyUpgradeLevels,
  homingRangeForLevel,
  homingTurnForLevel,
  META_UPGRADES,
  resolveRunMeta,
  type BoostId,
  type MetaUpgradeId,
} from './metaProgress';
import { Rng } from './rng';
import { friendlyFireBlocked } from './teams';
import {
  damageKraken,
  krakenFirstTimer,
  krakenNukeBlast,
  projectileHitsKraken,
  stepKraken,
} from './kraken';
import { ANGEL, applyTierToShip, computeStats, GOD, isAngel, PATH_INFOS, shipClassTitle, syncAngelBonuses, UPGRADE_LABELS } from './shipStats';
import type {
  InputState,
  Island,
  LootItem,
  LootKind,
  MapEventKind,
  ShipPath,
  ShipState,
  Torpedo,
  UpgradeKind,
  WorldState,
} from './types';
import { emptyInput } from './types';

const ALL_UPGRADES: UpgradeKind[] = ['reload', 'hull', 'speed', 'torpedo', 'cannon', 'ability'];

function makeIsland(id: number, x: number, y: number, r: number, rng: Rng): Island {
  const verts: Array<{ a: number; r: number }> = [];
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const wob = 0.78 + rng.next() * 0.34;
    verts.push({ a, r: r * wob });
  }
  return { id, x, y, radius: r, seed: Math.floor(rng.next() * 10000), verts };
}

function findSafeSpot(islands: Island[], rng: Rng, pad = 95, nearOrigin?: { min: number; max: number }): { x: number; y: number } {
  const half = WORLD_SIZE / 2 - 140;
  for (let tries = 0; tries < 50; tries++) {
    let x: number;
    let y: number;
    if (nearOrigin) {
      const ang = rng.range(0, Math.PI * 2);
      const dist = rng.range(nearOrigin.min, nearOrigin.max);
      x = wrapCoord(Math.cos(ang) * dist, WORLD_SIZE);
      y = wrapCoord(Math.sin(ang) * dist, WORLD_SIZE);
    } else {
      x = rng.range(-half, half);
      y = rng.range(-half, half);
    }
    let ok = true;
    for (const isl of islands) {
      const dx = wrapDelta(x - isl.x, WORLD_SIZE);
      const dy = wrapDelta(y - isl.y, WORLD_SIZE);
      if (Math.hypot(dx, dy) < isl.radius + pad) {
        ok = false;
        break;
      }
    }
    if (ok) return { x, y };
  }
  return { x: 0, y: 0 };
}

/**
 * Clear water away from islands and ships.
 * `focus` (usually the player) keeps a hard ~1.5-screen berth; other ships use a softer gap
 * so the wrapped sea can still pack the full bot roster.
 */
function findClearWater(
  islands: Island[],
  ships: ShipState[],
  rng: Rng,
  padIslands = 95,
  minShipDist = SPAWN_CLEAR_DIST,
  focusId: number | null = null,
): { x: number; y: number } {
  const half = WORLD_SIZE / 2 - 140;
  const focus = focusId !== null ? ships.find((s) => s.id === focusId) : null;
  const focusNeed = minShipDist;
  const peerNeed = Math.min(420, minShipDist * 0.35);
  const focusTiers = [focusNeed, focusNeed * 0.9, focusNeed * 0.8, focusNeed * 0.7];
  for (const needFocus of focusTiers) {
    for (let tries = 0; tries < 70; tries++) {
      const x = rng.range(-half, half);
      const y = rng.range(-half, half);
      let ok = true;
      for (const isl of islands) {
        const dx = wrapDelta(x - isl.x, WORLD_SIZE);
        const dy = wrapDelta(y - isl.y, WORLD_SIZE);
        if (Math.hypot(dx, dy) < isl.radius + padIslands) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (focus) {
        const fd = Math.hypot(wrapDelta(x - focus.x, WORLD_SIZE), wrapDelta(y - focus.y, WORLD_SIZE));
        if (fd < needFocus) continue;
      }
      for (const ship of ships) {
        if (focus && ship.id === focus.id) continue;
        if (!ship.alive && ship.sinking <= 0) continue;
        const d = Math.hypot(wrapDelta(x - ship.x, WORLD_SIZE), wrapDelta(y - ship.y, WORLD_SIZE));
        if (d < peerNeed) {
          ok = false;
          break;
        }
      }
      if (ok) return { x, y };
    }
  }
  // Farthest from the focus ship
  let best = { x: 0, y: 0 };
  let bestScore = -Infinity;
  for (let i = 0; i < 50; i++) {
    const x = rng.range(-half, half);
    const y = rng.range(-half, half);
    const anchor = focus ?? ships.find((s) => s.alive);
    const score = anchor
      ? Math.hypot(wrapDelta(x - anchor.x, WORLD_SIZE), wrapDelta(y - anchor.y, WORLD_SIZE))
      : 0;
    if (score > bestScore) {
      bestScore = score;
      best = { x, y };
    }
  }
  return best;
}

function breakSpawnProtection(ship: ShipState): void {
  if (ship.invuln > 0) ship.invuln = 0;
}

function makeShip(
  id: number,
  name: string,
  isBot: boolean,
  x: number,
  y: number,
  rng: Rng,
  personality?: ShipState['personality'],
  isEventGalleon = false,
  skillRange?: { min: number; max: number },
): ShipState {
  const ship: ShipState = {
    id,
    name,
    isBot,
    sid: null,
    isEventGalleon,
    personality,
    skill: isBot
      ? rng.range(skillRange?.min ?? 0.38, skillRange?.max ?? 0.94)
      : 1,
    x,
    y,
    vx: 0,
    vy: 0,
    angle: rng.range(-Math.PI, Math.PI),
    angVel: 0,
    hull: isEventGalleon ? 540 : BASE_SHIP.maxHull,
    maxHull: isEventGalleon ? 540 : BASE_SHIP.maxHull,
    radius: isEventGalleon ? 54 : BASE_SHIP.radius,
    tier: isEventGalleon ? 3 : 0,
    path: isEventGalleon ? 'gunner' : 'none',
    score: isEventGalleon ? 280 : 0,
    level: isEventGalleon ? 4 : 1,
    lootCollected: 0,
    kills: 0,
    streak: 0,
    bestStreak: 0,
    lastKillTime: -99,
    portReload: 0,
    starReload: 0,
    reloadMax: 1,
    portCharge: 0,
    starCharge: 0,
    torpedoCharges: BASE_SHIP.torpedoMaxCharges,
    torpedoMaxCharges: BASE_SHIP.torpedoMaxCharges,
    torpedoRegenTimer: 0,
    torpedoFireCd: 0,
    abilityCooldown: 0,
    abilityMaxCooldown: 12.5,
    abilityActiveTimer: 0,
    chainShotReady: false,
    slowTimer: 0,
    stealthTimer: 0,
    braceTimer: 0,
    powderTimer: 0,
    ramCooldown: 0,
    hitFlash: 0,
    hitMarkerTimer: 0,
    hitMarkerHeavy: false,
    damageMarks: [],
    colorSeed: Math.floor(rng.next() * 1000),
    cosmetics: isBot
      ? randomBotCosmetics(rng)
      : { hull: null, sails: null, flag: null, trail: null, figurehead: null },
    sailFill: 0.45,
    heel: 0,
    bobPhase: rng.range(0, Math.PI * 2),
    inCurrent: false,
    isBounty: false,
    invuln: isEventGalleon ? 0.8 : SPAWN_INVULN,
    bornAt: 0,
    alive: true,
    sinking: 0,
    lastHitBy: null,
    upgrades: { reload: 0, hull: 0, speed: 0, torpedo: 0, cannon: 0, ability: 0 },
    aiTimer: rng.range(0.1, 0.5),
    aiTargetId: null,
    aiState: 'loot',
    aiHoldSide: 'none',
    aiHoldTime: 0,
    aiDodgeTimer: 0,
    aiDodgeDir: 1,
    fireEmitTimer: 0,
    shopHullFlat: 0,
    shopReloadMult: 1,
    shopSpeedMult: 1,
    shopTorpBonus: 0,
  };
  if (isEventGalleon) {
    ship.upgrades.cannon = 2;
    ship.upgrades.hull = 2;
  }
  return ship;
}

function rollLootKind(rng: Rng): LootKind {
  const r = rng.next();
  if (r < 0.54) return 'gold';
  if (r < 0.74) return 'repair';
  if (r < 0.88) return 'powder';
  return 'torpedo';
}

function lootValueForKind(kind: LootKind, rng: Rng): number {
  if (kind === 'gold') return Math.round(rng.range(20, 38));
  if (kind === 'repair') return 10;
  if (kind === 'powder') return 14;
  return 12; // torpedo crate
}

export function makeLoot(id: number, x: number, y: number, rng: Rng, forcedKind?: LootKind, forcedVal?: number): LootItem {
  const kind = forcedKind ?? rollLootKind(rng);
  return {
    id,
    x,
    y,
    kind,
    value: forcedVal ?? lootValueForKind(kind, rng),
    bob: rng.range(0, Math.PI * 2),
    alive: true,
  };
}

function applyBotHullMult(bot: ShipState, hullMult: number): void {
  if (hullMult === 1 || bot.isEventGalleon) return;
  const ratio = bot.maxHull > 0 ? bot.hull / bot.maxHull : 1;
  bot.maxHull = Math.max(40, Math.round(bot.maxHull * hullMult));
  bot.hull = Math.max(1, Math.round(bot.maxHull * ratio));
}

function spawnBotShip(
  worldLike: { nextId: number; islands: Island[]; ships: ShipState[]; time?: number },
  rng: Rng,
  diff: DifficultyDef,
  botSkillBoost: number,
  botScoreBoost: number,
  hullMult: number,
  opts: { nearPlayerId?: number; clearDist?: number; withProgress?: boolean } = {},
): ShipState {
  const pers = pickPersonality(diff, rng);
  const spot = findClearWater(
    worldLike.islands,
    worldLike.ships,
    rng,
    95,
    opts.clearDist ?? SPAWN_CLEAR_DIST,
    opts.nearPlayerId,
  );
  const bot = makeShip(
    worldLike.nextId++,
    makeBotName(rng),
    true,
    spot.x,
    spot.y,
    rng,
    pers,
    false,
    { min: diff.skillMin, max: diff.skillMax },
  );
  if (worldLike.time !== undefined) bot.bornAt = worldLike.time;
  bot.invuln = Math.min(SPAWN_INVULN, 2.2);
  bot.skill = Math.min(1, (bot.skill ?? 0.5) + botSkillBoost);
  if (opts.withProgress && rng.next() < diff.startProgressChance) {
    bot.score = Math.round(rng.range(diff.startScoreMin, diff.startScoreMax) + botScoreBoost * 0.35);
    bot.level = 1 + Math.floor(bot.score / LEVEL_STEP);
    if (bot.score >= 110) bot.path = chooseBotPath(bot, rng);
    applyTierToShip(bot);
  } else if (botScoreBoost > 40 && rng.next() < 0.45) {
    bot.score = Math.round(rng.range(20, 80) + botScoreBoost * 0.2);
    bot.level = 1 + Math.floor(bot.score / LEVEL_STEP);
    applyTierToShip(bot);
  }
  applyBotHullMult(bot, hullMult);
  return bot;
}

export function createWorld(
  playerName: string,
  seed = Date.now() & 0xfffffff,
  opts: { applyShopMeta?: boolean; difficulty?: DifficultyDef; kraken?: boolean } = {},
): WorldState {
  const applyShopMeta = opts.applyShopMeta !== false;
  const diff = opts.difficulty ?? loadDifficulty();
  const rng = new Rng(seed);
  let nextId = 1;

  // Islands (keep clear of player spawn at 0,0, place one scenic island nearby!)
  const islands: Island[] = [];
  islands.push(makeIsland(nextId++, 280, -210, 74, rng));
  for (let i = 1; i < ISLAND_COUNT; i++) {
    const spot = findSafeSpot(islands, rng, 195);
    if (Math.hypot(spot.x, spot.y) < 235) continue;
    islands.push(makeIsland(nextId++, spot.x, spot.y, rng.range(54, 118), rng));
  }

  // Riptide currents weaving across the sea
  const currents = generateCurrents(rng, islands);

  // Player starts in clear water near the chart center with full spawn protection
  const playerSpot = findSafeSpot(islands, rng, 120, { min: 0, max: 160 });
  const player = makeShip(nextId++, sanitizeNickname(playerName), false, playerSpot.x, playerSpot.y, rng);
  let save = loadCosmetics();
  let armed: string[] = [];
  if (applyShopMeta) {
    const consumed = consumeArmedBoosts(save);
    save = consumed.state;
    armed = consumed.armed;
  }
  const mods = resolveRunMeta(applyShopMeta ? save.upgrades : emptyUpgradeLevels(), armed);
  player.cosmetics = { ...save.equipped };
  player.shopHullFlat = mods.hullFlat;
  player.shopReloadMult = mods.reloadMult;
  player.shopSpeedMult = mods.speedMult;
  player.shopTorpBonus = mods.startTorps + (mods.spareTorps ? 1 : 0);
  player.shopHomingLevel = mods.homingLevel;
  player.shopIslandDodge = mods.islandDodge;
  player.angle = -0.22;
  player.invuln = SPAWN_INVULN + mods.spawnShieldBonus;
  if (mods.headStartScore > 0) {
    player.score = mods.headStartScore;
    player.level = 1 + Math.floor(player.score / LEVEL_STEP);
  }
  applyTierToShip(player);
  player.hull = player.maxHull;
  player.torpedoCharges = player.torpedoMaxCharges;
  if (mods.powderStart) player.powderTimer = 10.5;
  const ships: ShipState[] = [player];

  // Bots — keep them about 1.5 screens away so the first minute is learnable
  const spawnBag = { nextId, islands, ships };
  for (let i = 0; i < diff.botCount; i++) {
    const bot = spawnBotShip(spawnBag, rng, diff, mods.botSkillBoost, mods.botScoreBoost, diff.hullMult, {
      nearPlayerId: player.id,
      withProgress: i >= 2,
    });
    ships.push(bot);
  }
  nextId = spawnBag.nextId;

  // Starter loot ahead of the player + world loot
  const loot: LootItem[] = [];
  const starterOffsets: Array<[number, number, LootKind]> = [
    [135, -30, 'gold'],
    [195, 40, 'gold'],
    [105, 115, 'powder'],
    [-115, 95, 'repair'],
    [255, 85, 'torpedo'],
  ];
  for (const [ox, oy, kind] of starterOffsets) {
    loot.push(
      makeLoot(
        nextId++,
        wrapCoord(player.x + ox, WORLD_SIZE),
        wrapCoord(player.y + oy, WORLD_SIZE),
        rng,
        kind,
      ),
    );
  }
  for (let i = loot.length; i < LOOT_TARGET; i++) {
    const spot = findSafeSpot(islands, rng, 55);
    loot.push(makeLoot(nextId++, spot.x, spot.y, rng));
  }

  return {
    tick: 0,
    time: 0,
    seed,
    worldSize: WORLD_SIZE,
    nextId,
    playerId: player.id,
    bountyShipId: null,
    ships,
    cannonballs: [],
    torpedoes: [],
    loot,
    islands,
    currents,
    smokeClouds: [],
    wind: {
      angle: -0.45,
      targetAngle: -0.45,
      strength: 1,
      shiftTimer: 26,
    },
    activeEvent: null,
    kraken: null,
    krakenTimer: opts.kraken === false ? undefined : krakenFirstTimer(seed),
    nextEventTimer: 36, // First map event early so matches feel dynamic!
    particles: [],
    sinkFeed: [],
    callouts: [],
    events: [],
    pendingUpgradeFor: null,
    pendingUpgrades: [],
    pendingUpgradeOwed: 0,
    pendingPathChoiceFor: null,
    upgradeNotices: [],
    gameOver: false,
    stats: {
      timeAlive: 0,
      shipsSunk: 0,
      bestStreak: 0,
      lootCollected: 0,
      score: mods.headStartScore,
      highestTier: player.tier,
      path: 'none',
      heldBounty: false,
    },
    runMods: {
      lootMagnet: mods.lootMagnet,
      coinMult: mods.coinMult * diff.coinMult,
      doubleCoins: mods.doubleCoins,
      extraLives: mods.extraLives,
      botSkillBoost: mods.botSkillBoost,
      botScoreBoost: mods.botScoreBoost,
      difficultyId: diff.id,
      difficultyLabel: diff.label,
      botCount: diff.botCount,
      botHullMult: diff.hullMult,
      botDamageMult: diff.damageMult,
      botAimMult: diff.aimMult,
      botReactionMult: diff.reactionMult,
      botFireChargeMult: diff.fireChargeMult,
      botAggroMult: diff.aggroMult,
      botHuntPlayerBias: diff.huntPlayerBias,
      botPreyGraceMult: diff.preyGraceMult,
    },
  };
}

export const UPGRADE_NOTICE_CODES: Record<UpgradeKind, number> = {
  reload: 1,
  hull: 2,
  speed: 3,
  torpedo: 4,
  cannon: 5,
  ability: 6,
};

const PATH_NOTICE_CODES: Record<Exclude<ShipPath, 'none'>, number> = {
  gunner: 11,
  runner: 12,
  ironclad: 13,
};

/** Legacy picker hooks (debug harness). In-run upgrades are now auto-granted, so these do nothing. */
export function chooseUpgrade(_world: WorldState, _kind: UpgradeKind): void {}
export function choosePath(_world: WorldState, _path: Exclude<ShipPath, 'none'>): void {}

function noticeText(code: number): string {
  if (code >= 11) {
    const id = (['gunner', 'runner', 'ironclad'] as const)[code - 11];
    const info = PATH_INFOS.find((p) => p.id === id);
    return info ? `Ship: ${info.name}` : 'Ship upgraded';
  }
  const kind = ALL_UPGRADES[code - 1];
  return kind ? `Upgrade: ${UPGRADE_LABELS[kind]}` : 'Upgrade';
}

/** Record an auto-grant for a human ship: toast queue locally + event so online clients learn about it. */
function noteAutoGrant(world: WorldState, ship: ShipState, code: number): void {
  if (ship.isBot || ship.isEventGalleon) return;
  world.upgradeNotices.push({ shipId: ship.id, code });
  if (world.upgradeNotices.length > 12) world.upgradeNotices.shift();
  world.events.push({ type: 'upgrade', x: ship.x, y: ship.y, shipId: ship.id, value: code });
}

/** Plain toast text for a notice code. */
export function upgradeNoticeText(code: number): string {
  return noticeText(code);
}

/** Roll one random in-run upgrade and apply it right away (same effect as the old picker). */
function grantRandomUpgrade(world: WorldState, ship: ShipState, rng: Rng): void {
  const kind: UpgradeKind = rng.pick(ALL_UPGRADES);
  ship.upgrades[kind] = (ship.upgrades[kind] ?? 0) + 1;
  applyTierToShip(ship);
  retuneBotHull(world, ship);
  if (kind === 'hull') {
    ship.hull = Math.min(ship.maxHull, ship.hull + 45);
  } else if (kind === 'torpedo') {
    ship.torpedoCharges = Math.min(ship.torpedoMaxCharges, ship.torpedoCharges + 1);
  }
  noteAutoGrant(world, ship, UPGRADE_NOTICE_CODES[kind]);
}

export function pushCallout(
  world: WorldState,
  title: string,
  subtitle: string | undefined,
  accent: 'mustard' | 'rust' | 'teal',
  duration = 2.6,
): void {
  world.callouts.push({
    id: world.nextId++,
    title,
    subtitle,
    accent,
    timeLeft: duration,
    maxTime: duration,
  });
  if (world.callouts.length > 3) world.callouts.shift();
}

export function addSinkFeed(world: WorldState, text: string, isBounty: boolean, isPlayer: boolean): void {
  world.sinkFeed.unshift({
    id: world.nextId++,
    text,
    isBounty,
    isPlayer,
    time: world.time,
  });
  if (world.sinkFeed.length > 4) world.sinkFeed.pop();
}

export function spawnParticle(
  world: WorldState,
  kind: WorldState['particles'][number]['kind'],
  x: number,
  y: number,
  vx: number,
  vy: number,
  size: number,
  life: number,
  angle = 0,
  color?: string,
): void {
  const cap = PARTICLE_CAP_HIGH;
  while (world.particles.length >= cap) world.particles.shift();
  world.particles.push({ x, y, vx, vy, size, life, maxLife: life, kind, angle, color });
}

function fireBroadside(
  world: WorldState,
  ship: ShipState,
  side: 'port' | 'starboard',
  charge: number,
  rng: Rng,
): void {
  const stats = computeStats(ship);
  if (side === 'port') {
    if (ship.portReload > 0) return;
    ship.portReload = stats.cannonReload;
  } else {
    if (ship.starReload > 0) return;
    ship.starReload = stats.cannonReload;
  }
  ship.reloadMax = stats.cannonReload;

  const c = clamp(charge, 0, 1);
  const sideAngle = ship.angle + (side === 'port' ? -Math.PI / 2 : Math.PI / 2);
  const count = ship.cannonOverride ?? stats.cannonCount;
  const big = Math.max(0, count - 6);
  const powderMult = ship.powderTimer > 0 ? 1.3 : 1;
  const isChain = ship.chainShotReady;
  if (isChain) {
    ship.chainShotReady = false;
    ship.abilityActiveTimer = 0;
  }

  // Charging tightens spread, increases speed/range, and adds damage punch!
  const spread = (0.28 - c * 0.16) * (isChain ? 0.85 : 1) + big * 0.035;
  const speed = stats.cannonSpeed * (1 + c * 0.34);
  const range = stats.cannonRange * (1 + c * 0.38);
  const botDmg =
    ship.isBot && !ship.isEventGalleon ? world.runMods.botDamageMult : 1;
  const dmg = stats.cannonDamage * (1 + c * 0.28) * powderMult * (isChain ? 1.15 : 1) * botDmg;

  for (let i = 0; i < count; i++) {
    const frac = count === 1 ? 0 : i / (count - 1) - 0.5;
    const along = frac * ship.radius * (1.15 + Math.min(big, 8) * 0.06);
    // A big /cannon broadside staggers its shots: alternating high and low arcs.
    const stagger = big > 0 ? (i % 2 === 0 ? 1 : -1) * Math.min(1, big / 6) : 0;
    const ox = ship.x + Math.cos(ship.angle) * along + Math.cos(sideAngle) * (ship.radius * 0.65);
    const oy = ship.y + Math.sin(ship.angle) * along + Math.sin(sideAngle) * (ship.radius * 0.65);
    const ang = sideAngle + frac * spread + rng.range(-0.04, 0.04) * (1 - c * 0.6);
    const life = (range / speed) * (1 + stagger * 0.06);
    world.cannonballs.push({
      id: world.nextId++,
      ownerId: ship.id,
      x: ox,
      y: oy,
      vx: Math.cos(ang) * speed + ship.vx * 0.22,
      vy: Math.sin(ang) * speed + ship.vy * 0.22,
      z: 6,
      vz: 48 + c * 14 + stagger * 9,
      damage: dmg,
      life,
      maxLife: life,
      chainShot: isChain,
      charged: c >= 0.5,
    });
    if (count > 8 && i % 2 === 1) continue;
    spawnParticle(world, 'muzzle', ox, oy, Math.cos(ang) * 40, Math.sin(ang) * 40, 8 + c * 4, 0.22, ang);
    spawnParticle(
      world,
      'smoke',
      ox + Math.cos(ang) * 4,
      oy + Math.sin(ang) * 4,
      Math.cos(ang) * 28 + rng.range(-10, 10),
      Math.sin(ang) * 28 + rng.range(-10, 10),
      11 + c * 5,
      0.85,
      rng.range(0, Math.PI * 2),
    );
  }
  if (ship.fleetOn) fireEscortVolley(world, ship, side, c);
  breakSpawnProtection(ship);
  // Recoil heel
  ship.heel = clamp(ship.heel + (side === 'port' ? 0.5 : -0.5), -1, 1);
  world.events.push({
    type: 'cannon_fire',
    x: ship.x,
    y: ship.y,
    shipId: ship.id,
    side,
    heavy: c >= 0.55 || isChain,
  });
}

function fireTorpedo(world: WorldState, ship: ShipState): void {
  if (ship.torpedoCharges <= 0 || ship.torpedoFireCd > 0) return;
  const stats = computeStats(ship);
  ship.torpedoCharges -= 1;
  ship.torpedoFireCd = ship.godMode ? GOD.torpedoFireCd : isAngel(ship) ? BASE_SHIP.torpedoFireCd / ANGEL.reload : BASE_SHIP.torpedoFireCd;
  breakSpawnProtection(ship);
  const powderMult = ship.powderTimer > 0 ? 1.3 : 1;
  const ox = ship.x + Math.cos(ship.angle) * (ship.radius * 1.18);
  const oy = ship.y + Math.sin(ship.angle) * (ship.radius * 1.18);
  world.torpedoes.push({
    id: world.nextId++,
    ownerId: ship.id,
    x: ox,
    y: oy,
    vx: Math.cos(ship.angle) * stats.torpedoSpeed + ship.vx * 0.16,
    vy: Math.sin(ship.angle) * stats.torpedoSpeed + ship.vy * 0.16,
    angle: ship.angle,
    damage:
      stats.torpedoDamage *
      powderMult *
      (ship.isBot && !ship.isEventGalleon ? world.runMods.botDamageMult : 1),
    life: ship.godMode ? GOD.homingLife : BASE_SHIP.torpedoLife,
    maxLife: ship.godMode ? GOD.homingLife : BASE_SHIP.torpedoLife,
    wakePhase: 0,
    ...homingForShooter(ship),
    ...(dodgesIslands(ship) ? { avoid: true, baseAngle: ship.angle } : {}),
  });
  spawnParticle(world, 'foam', ox, oy, 0, 0, 11, 0.38, ship.angle);
  world.events.push({ type: 'torpedo_fire', x: ox, y: oy, shipId: ship.id });
}

function triggerAbility(world: WorldState, ship: ShipState, rng: Rng): void {
  if (ship.path === 'none' || ship.abilityCooldown > 0) return;
  const stats = computeStats(ship);
  ship.abilityCooldown = stats.abilityCooldown;

  if (ship.path === 'gunner') {
    ship.chainShotReady = true;
    ship.abilityActiveTimer = 6.0;
    // Slight instant reload trim so player can immediately unleash chain shot!
    ship.portReload = Math.min(ship.portReload, 0.15);
    ship.starReload = Math.min(ship.starReload, 0.15);
    spawnParticle(world, 'ring', ship.x, ship.y, 0, 0, ship.radius * 1.1, 0.45, 0);
  } else if (ship.path === 'runner') {
    ship.stealthTimer = 3.6;
    ship.abilityActiveTimer = 3.6;
    // Speed burst forward
    ship.vx += Math.cos(ship.angle) * 145;
    ship.vy += Math.sin(ship.angle) * 145;
    // Drop a lingering smoke cloud behind the stern
    const sx = wrapCoord(ship.x - Math.cos(ship.angle) * ship.radius * 0.9, WORLD_SIZE);
    const sy = wrapCoord(ship.y - Math.sin(ship.angle) * ship.radius * 0.9, WORLD_SIZE);
    world.smokeClouds.push({
      id: world.nextId++,
      ownerId: ship.id,
      x: sx,
      y: sy,
      radius: 118,
      life: 6.2,
      maxLife: 6.2,
    });
    for (let i = 0; i < 10; i++) {
      const a = rng.range(0, Math.PI * 2);
      const sp = rng.range(18, 55);
      spawnParticle(world, 'smoke', sx + Math.cos(a) * 16, sy + Math.sin(a) * 16, Math.cos(a) * sp, Math.sin(a) * sp, rng.range(18, 30), 1.6, a);
    }
  } else if (ship.path === 'ironclad') {
    ship.braceTimer = 3.4;
    ship.abilityActiveTimer = 3.4;
    // Ramming surge forward
    ship.vx += Math.cos(ship.angle) * 110;
    ship.vy += Math.sin(ship.angle) * 110;
    spawnParticle(world, 'ring', ship.x, ship.y, 0, 0, ship.radius * 1.2, 0.45, 0);
  }

  world.events.push({ type: 'ability', x: ship.x, y: ship.y, shipId: ship.id, ability: ship.path });
}

function retuneBotHull(world: WorldState, ship: ShipState): void {
  if (ship.isBot) applyBotHullMult(ship, world.runMods.botHullMult);
}

export function awardScore(world: WorldState, ship: ShipState, amount: number, rng: Rng): void {
  ship.score += amount;
  const oldTier = ship.tier;
  applyTierToShip(ship);
  retuneBotHull(world, ship);
  if (ship.id === world.playerId) {
    world.stats.score = Math.max(world.stats.score, ship.score);
    world.stats.highestTier = Math.max(world.stats.highestTier, ship.tier);
  }

  // Tier 1 milestone: ship line is rolled at random (no picker, no pause).
  if (ship.tier >= 1 && ship.path === 'none') {
    const path = ship.isBot ? chooseBotPath(ship, rng) : rng.pick(['gunner', 'runner', 'ironclad'] as const);
    ship.path = path;
    applyTierToShip(ship);
    retuneBotHull(world, ship);
    if (!ship.isBot) {
      ship.hull = Math.min(ship.maxHull, ship.hull + 35);
      ship.torpedoCharges = ship.torpedoMaxCharges;
      ship.abilityCooldown = 0;
      if (ship.id === world.playerId) world.stats.path = path;
      noteAutoGrant(world, ship, PATH_NOTICE_CODES[path]);
    }
  }

  // Regular level-up upgrades between milestones
  const newLevel = 1 + Math.floor(ship.score / LEVEL_STEP);
  if (newLevel > ship.level) {
    const gained = newLevel - ship.level;
    ship.level = newLevel;
    for (let k = 0; k < gained; k++) {
      if (ship.isBot) {
        const picked: UpgradeKind = rng.pick(ALL_UPGRADES);
        ship.upgrades[picked] = (ship.upgrades[picked] ?? 0) + 1;
        applyTierToShip(ship);
        retuneBotHull(world, ship);
      } else {
        grantRandomUpgrade(world, ship, rng);
      }
    }
  } else if (oldTier < ship.tier && !ship.isBot && ship.path !== 'none') {
    pushCallout(world, shipClassTitle(ship.tier, ship.path).toUpperCase(), 'Ship upgraded', 'mustard', 2.4);
  }
}

/**
 * Heat-seeker fields for a new torpedo. /god-mode always gets full-strength homing;
 * otherwise the shooter's shop Heat-Seeking Torpedoes level (humans only) sets the curve.
 */
function homingForShooter(ship: ShipState): Partial<Torpedo> {
  if (ship.godMode) return { homing: true, targetId: null };
  const lv = ship.isBot ? 0 : clampHomingLevel(ship.shopHomingLevel);
  if (isAngel(ship)) {
    // Gentle angel seeking; a stronger shop curve the player bought still wins.
    return {
      homing: true,
      targetId: null,
      homingTurn: Math.max(ANGEL.homingTurn, homingTurnForLevel(lv)),
      homingRange: Math.max(ANGEL.homingRange, homingRangeForLevel(lv)),
    };
  }
  if (lv <= 0) return {};
  return { homing: true, targetId: null, homingTurn: homingTurnForLevel(lv), homingRange: homingRangeForLevel(lv) };
}

/** /god-mode shooters and owners of the shop Island-Dodging Torpedoes fire torpedoes that skirt islands. */
function dodgesIslands(ship: ShipState): boolean {
  return ship.godMode || (!ship.isBot && !!ship.shopIslandDodge);
}

/** Nearest living enemy within homing range (wrap-aware), or null. */
function acquireHomingTarget(world: WorldState, t: Torpedo): ShipState | null {
  let best: ShipState | null = null;
  let bestD: number = t.homingRange ?? GOD.homingRange;
  const owner = world.ships.find((o) => o.id === t.ownerId);
  for (const s of world.ships) {
    if (s.id === t.ownerId || !s.alive || s.sinking > 0 || s.invuln > 0) continue;
    if (s.ghost) continue; // /ghost: heat seekers cannot see a phantom hull
    if (friendlyFireBlocked(owner, s)) continue;
    const d = Math.hypot(wrapDelta(s.x - t.x, WORLD_SIZE), wrapDelta(s.y - t.y, WORLD_SIZE));
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/**
 * God-mode heat seeker: lock the nearest enemy and lead its motion. Returns the heading it wants, how far
 * the aim point is, and its turn rate; the caller turns the torpedo (after island avoidance, when it has it).
 */
function homingGoal(world: WorldState, t: Torpedo): { angle: number; dist: number; turn: number } | null {
  let target: ShipState | null = null;
  if (t.targetId != null) {
    const cur = world.ships.find((s) => s.id === t.targetId);
    if (cur && cur.alive && cur.sinking <= 0 && !cur.ghost) {
      const owner = world.ships.find((o) => o.id === t.ownerId);
      // /friendly turned on after launch: let go of a teammate and look for someone else.
      if (!friendlyFireBlocked(owner, cur)) target = cur;
    }
  }
  if (!target) target = acquireHomingTarget(world, t);
  t.targetId = target ? target.id : null;
  if (!target) return null;

  const speed = Math.max(60, Math.hypot(t.vx, t.vy));
  const dx = wrapDelta(target.x - t.x, WORLD_SIZE);
  const dy = wrapDelta(target.y - t.y, WORLD_SIZE);
  const lead = Math.min(1.1, Math.hypot(dx, dy) / speed);
  const aimX = dx + target.vx * lead;
  const aimY = dy + target.vy * lead;
  return { angle: Math.atan2(aimY, aimX), dist: Math.hypot(dx, dy), turn: t.homingTurn ?? GOD.homingTurn };
}

/** Re-aim a torpedo at constant speed, turning at most `turn` rad/s toward `want`. */
function turnTorpedo(t: Torpedo, want: number, turn: number): void {
  const speed = Math.max(60, Math.hypot(t.vx, t.vy));
  const next = moveTowardAngle(Math.atan2(t.vy, t.vx), want, turn * DT);
  t.vx = Math.cos(next) * speed;
  t.vy = Math.sin(next) * speed;
  t.angle = next;
}

// --- Island-dodging torpedoes -------------------------------------------------------------
// The sim blows a torpedo up at 0.94 x island radius, but the drawn shore bulges to ~1.12 x. The
// keep-clear ring sits outside the bulge so a torpedo skirting an island never touches sand.
const DODGE_RING_SCALE = 1.12;
const DODGE_RING_PAD = 28;
/** Final approach on a ship hugging a shore: only the real collision circle (plus a hair) counts. */
const DODGE_CLOSE_PAD = 14;
const DODGE_CLOSE_RANGE = 220;
/** Right after skirting an island the straight-to-goal line must clear a fatter ring, so the arc never chatters on its edge. */
const DODGE_STICKY = 1.12;
/** Candidate headings are tried this far apart, fanning out from the goal heading. */
const DODGE_STEP = 0.05;
const DODGE_TURN_MIN = 3.4;
const DODGE_TURN_MAX = 9;
const DODGE_UNGUIDED_RETURN_TURN = 2.2;
/** Stay on the side already chosen unless the other side is this many radians better. */
const DODGE_SIDE_LOYALTY = 0.7;
/** A committed heading keeps being flown while it clears the ring minus this much. */
const DODGE_SLACK = 12;

function islandRing(isl: Island): number {
  return isl.radius * DODGE_RING_SCALE + DODGE_RING_PAD;
}

/** Distance along `heading` to the first keep-clear ring it enters within maxDist, or null when the way is clear. */
function islandBlockDist(
  islands: Island[],
  t: Torpedo,
  heading: number,
  maxDist: number,
  ringFor: (isl: Island) => number,
): number | null {
  const fx = Math.cos(heading);
  const fy = Math.sin(heading);
  let best: number | null = null;
  for (const isl of islands) {
    const dx = wrapDelta(isl.x - t.x, WORLD_SIZE);
    const dy = wrapDelta(isl.y - t.y, WORLD_SIZE);
    const ring = ringFor(isl);
    const a = dx * fx + dy * fy;
    if (a <= 0) continue; // behind us (or already pulling away from it)
    const l = fx * dy - fy * dx;
    if (Math.abs(l) >= ring) continue;
    const entry = Math.hypot(dx, dy) < ring ? 0 : a - Math.sqrt(ring * ring - l * l);
    if (entry > maxDist) continue;
    if (best == null || entry < best) best = entry;
  }
  return best;
}

/**
 * Steer an island-dodging torpedo. `goal` is the heading it would fly with no islands (the lock-on aim, or
 * its launch heading); null leaves it alone when nothing is in the way (e.g. riding a current).
 *
 * Fans candidate headings out from the goal, left and right, and takes the nearest one whose lookahead line
 * clears every island's keep-clear ring: that bends round the shore on the tangent, never squeezes into a gap
 * between two islands, and still chases the lock because the goal is always tried first. The side it picks
 * sticks (loyalty) until the way ahead is clear, so the arc never flips mid-curve.
 */
function steerAroundIslands(
  world: WorldState,
  t: Torpedo,
  goal: number | null,
  goalDist: number,
  goalTurn: number,
): void {
  const islands = world.islands;
  const speed = Math.max(60, Math.hypot(t.vx, t.vy));
  const heading = Math.atan2(t.vy, t.vx);
  const lookahead = speed * 0.95 + 60;
  const closing = goal != null && goalDist < DODGE_CLOSE_RANGE;
  const baseRing = (isl: Island) => (closing ? isl.radius * 0.94 + DODGE_CLOSE_PAD : islandRing(isl));
  const goalRing = (isl: Island) => (t.avoidHold != null && t.avoidHold > 0 && !closing ? baseRing(isl) * DODGE_STICKY : baseRing(isl));

  const hardBlock = islandBlockDist(islands, t, heading, lookahead, baseRing);
  const aim = goal ?? heading;
  const goalReach = goal != null ? Math.min(lookahead * 1.6, Math.max(0, goalDist - 20)) : lookahead;
  const goalBlocked = islandBlockDist(islands, t, aim, goalReach, goalRing) != null;

  if (hardBlock == null && !goalBlocked) {
    if (t.avoidHold != null && t.avoidHold > 0) {
      t.avoidHold -= DT;
      if (t.avoidHold <= 0) {
        t.avoidSide = undefined;
        t.avoidWant = undefined;
      }
    }
    if (goal != null) turnTorpedo(t, goal, goalTurn);
    return;
  }

  // Nearest clear heading on each side of the aim.
  const maxK = Math.ceil(Math.PI / DODGE_STEP);
  const clearOffset = [Infinity, Infinity];
  for (let s = 0; s < 2; s++) {
    const sign = s === 0 ? -1 : 1;
    for (let k = 1; k <= maxK; k++) {
      if (islandBlockDist(islands, t, aim + sign * k * DODGE_STEP, lookahead, baseRing) == null) {
        // Bisect between the blocked and the clear step so the wanted heading is the true tangent, not a staircase.
        let lo = (k - 1) * DODGE_STEP;
        let hi = k * DODGE_STEP;
        for (let i = 0; i < 6; i++) {
          const mid = (lo + hi) / 2;
          if (islandBlockDist(islands, t, aim + sign * mid, lookahead, baseRing) == null) hi = mid;
          else lo = mid;
        }
        clearOffset[s] = hi + 0.012;
        break;
      }
    }
  }
  let sideIdx: number;
  const keep = t.avoidSide === -1 ? 0 : t.avoidSide === 1 ? 1 : -1;
  if (keep >= 0 && clearOffset[keep]! < Infinity && clearOffset[keep]! <= clearOffset[1 - keep]! + DODGE_SIDE_LOYALTY) {
    sideIdx = keep;
  } else {
    sideIdx = clearOffset[0]! <= clearOffset[1]! ? 0 : 1;
  }
  t.avoidSide = sideIdx === 0 ? -1 : 1;
  t.avoidHold = 0.9;

  let want: number;
  if (clearOffset[sideIdx]! < Infinity) {
    want = normalizeAngle(aim + (sideIdx === 0 ? -1 : 1) * clearOffset[sideIdx]!);
  } else {
    // Boxed in on every side: turn toward whichever heading has the most open water ahead.
    let bestEntry = -1;
    want = heading;
    for (let k = 0; k < 2 * maxK; k++) {
      const h = heading + k * DODGE_STEP * (k % 2 ? 1 : -1);
      const e = islandBlockDist(islands, t, h, lookahead * 2, baseRing) ?? Infinity;
      if (e > bestEntry) {
        bestEntry = e;
        want = normalizeAngle(h);
      }
    }
  }
  // Hysteresis: if the heading chosen last tick still clears (with a little slack) and bends less than the
  // fresh pick, keep it. Stops a marginal gap between two islands from flicking the torpedo left and right.
  if (t.avoidWant != null) {
    const prevOff = angleDiff(aim, t.avoidWant);
    const newOff = angleDiff(aim, want);
    const slack = (isl: Island) => baseRing(isl) - DODGE_SLACK;
    if (prevOff * newOff > 0 && Math.abs(prevOff) < Math.abs(newOff) && islandBlockDist(islands, t, t.avoidWant, lookahead, slack) == null) {
      want = t.avoidWant;
    }
  }
  t.avoidWant = want;
  const urgency = hardBlock != null ? clamp(1 - hardBlock / lookahead, 0, 1) : 0.3;
  const turn = Math.max(goalTurn, DODGE_TURN_MIN + (DODGE_TURN_MAX - DODGE_TURN_MIN) * urgency * urgency);
  turnTorpedo(t, want, turn);
}

export function damageShip(
  world: WorldState,
  ship: ShipState,
  rawDmg: number,
  attackerId: number | null,
  hitX: number,
  hitY: number,
  rng: Rng,
  opts: { heavy?: boolean; sternCrit?: boolean; chainShot?: boolean; isRam?: boolean; weapon?: number } = {},
): void {
  if (!ship.alive || ship.sinking > 0 || ship.invuln > 0) return;
  // /friendly: a shooter never hurts a teammate, by any weapon.
  if (attackerId != null && friendlyFireBlocked(world.ships.find((s) => s.id === attackerId), ship)) return;
  // God mode: no damage from cannons, torpedoes, rams, or hazards.
  if (ship.godMode) return;
  // /angel: 35% less damage, but hits still land and can sink the ship.
  if (isAngel(ship)) rawDmg *= ANGEL.damageTaken;

  const braceMult = ship.braceTimer > 0 ? 0.45 : 1;
  const dmg = Math.max(2, Math.round(rawDmg * braceMult));

  ship.hull -= dmg;
  ship.lastHitBy = attackerId;
  ship.lastHitWeapon = opts.weapon ?? (opts.isRam ? 3 : 4);
  ship.sinceHit = 0;
  ship.hitFlash = 1;
  ship.hitMarkerTimer = opts.heavy || opts.sternCrit ? 0.48 : 0.3;
  ship.hitMarkerHeavy = Boolean(opts.heavy || opts.sternCrit);

  if (opts.chainShot) {
    ship.slowTimer = Math.max(ship.slowTimer, 4.5);
  }

  // Record persistent scorch / splinter decal in ship-local coordinates
  const dx = wrapDelta(hitX - ship.x, WORLD_SIZE);
  const dy = wrapDelta(hitY - ship.y, WORLD_SIZE);
  const c = Math.cos(-ship.angle);
  const s = Math.sin(-ship.angle);
  const lx = clamp(dx * c - dy * s, -ship.radius * 0.9, ship.radius * 0.9);
  const ly = clamp(dx * s + dy * c, -ship.radius * 0.42, ship.radius * 0.42);
  ship.damageMarks.push({
    lx,
    ly,
    rot: rng.range(0, Math.PI * 2),
    size: (opts.heavy ? 9.5 : 6.2) * rng.range(0.85, 1.2),
    scorch: Boolean(opts.heavy || rng.next() < 0.55),
  });
  if (ship.damageMarks.length > 10) ship.damageMarks.shift();

  // Impact particles
  const splinters = opts.heavy ? 12 : 6;
  for (let i = 0; i < splinters; i++) {
    const a = rng.range(0, Math.PI * 2);
    const sp = rng.range(55, opts.heavy ? 190 : 125);
    spawnParticle(world, 'splinter', hitX, hitY, Math.cos(a) * sp, Math.sin(a) * sp, rng.range(5, 10), 0.72, a);
  }
  const sparks = opts.heavy ? 7 : 3;
  for (let i = 0; i < sparks; i++) {
    const a = rng.range(0, Math.PI * 2);
    const sp = rng.range(70, 165);
    spawnParticle(world, 'spark', hitX, hitY, Math.cos(a) * sp, Math.sin(a) * sp, rng.range(4, 7), 0.34, a);
  }
  spawnParticle(world, 'smoke', hitX, hitY, rng.range(-18, 18), rng.range(-18, 18), opts.heavy ? 22 : 13, 0.75, 0);

  if (opts.heavy) {
    // Big torpedo hit splash plume + ink droplets!
    spawnParticle(world, 'plume', hitX, hitY, 0, -28, 30, 0.72, 0);
    spawnParticle(world, 'ring', hitX, hitY, 0, 0, 28, 0.6, 0);
    for (let i = 0; i < 8; i++) {
      const a = rng.range(0, Math.PI * 2);
      const sp = rng.range(45, 130);
      spawnParticle(world, 'droplet', hitX, hitY, Math.cos(a) * sp, Math.sin(a) * sp - 22, rng.range(3, 5.5), 0.55, a);
    }
  }

  let label: string | undefined;
  if (opts.sternCrit) label = 'Stern hit';
  else if (opts.isRam) label = 'Ram';
  else if (opts.chainShot) label = 'Slowed';

  world.events.push({
    type: opts.isRam ? 'ram' : 'hit',
    x: hitX,
    y: hitY,
    shipId: ship.id,
    attackerId: attackerId ?? undefined,
    value: dmg,
    heavy: opts.heavy || opts.sternCrit,
    label,
  });

  if (ship.hull <= 0) {
    sinkShip(world, ship, attackerId, rng);
  }
}

function sinkShip(
  world: WorldState,
  ship: ShipState,
  attackerId: number | null,
  rng: Rng,
  force = false,
): void {
  if (ship.godMode && !force) return;
  ship.hull = 0;
  ship.sinking = 0.001;
  ship.alive = false;

  // Dramatic sinking swirl ring + floating timber debris + bubbles
  spawnParticle(world, 'swirl', ship.x, ship.y, 0, 0, ship.radius * 1.4, 1.5, 0);
  for (let i = 0; i < 10; i++) {
    const a = rng.range(0, Math.PI * 2);
    const sp = rng.range(18, 68);
    spawnParticle(world, 'debris', ship.x + Math.cos(a) * 14, ship.y + Math.sin(a) * 14, Math.cos(a) * sp, Math.sin(a) * sp, rng.range(7, 13), 2.2, a);
    spawnParticle(world, 'bubble', ship.x + rng.range(-18, 18), ship.y + rng.range(-18, 18), rng.range(-12, 12), rng.range(-12, 12), rng.range(3.5, 7), 1.25, 0);
  }

  // Spill generous share of loot!
  const isGalleon = Boolean(ship.isEventGalleon);
  const spillCount = isGalleon ? 12 : Math.min(8, 3 + ship.tier + Math.floor(ship.score / 120));
  for (let i = 0; i < spillCount; i++) {
    const a = (i / spillCount) * Math.PI * 2 + rng.range(-0.25, 0.25);
    const dist = rng.range(24, isGalleon ? 95 : 64);
    const lx = wrapCoord(ship.x + Math.cos(a) * dist, WORLD_SIZE);
    const ly = wrapCoord(ship.y + Math.sin(a) * dist, WORLD_SIZE);
    let kind: LootKind = 'gold';
    if (i === 0) kind = 'repair';
    else if (i === 1 && rng.next() < 0.7) kind = rng.next() < 0.55 ? 'powder' : 'torpedo';
    const val = kind === 'gold' ? (isGalleon ? 45 : Math.max(22, Math.round(ship.score * 0.08 + 18))) : undefined;
    world.loot.push(makeLoot(world.nextId++, lx, ly, rng, kind, val));
  }

  // Clear galleon event if it was the treasure galleon
  if (isGalleon && world.activeEvent?.galleonShipId === ship.id) {
    world.activeEvent = null;
    world.nextEventTimer = rng.range(85, 110);
  }

  const killer = attackerId !== null ? world.ships.find((s) => s.id === attackerId) : undefined;
  const wasBounty = ship.isBounty;
  if (killer && killer.id !== ship.id) {
    killer.kills += 1;
    // Streak tracking (within 18s window)
    if (world.time - killer.lastKillTime <= 18) {
      killer.streak += 1;
    } else {
      killer.streak = 1;
    }
    killer.lastKillTime = world.time;
    killer.bestStreak = Math.max(killer.bestStreak, killer.streak);

    const baseReward = isGalleon ? 180 : 55 + ship.tier * 38;
    const bountyReward = wasBounty ? BOUNTY_BONUS : 0;
    awardScore(world, killer, baseReward + bountyReward, rng);

    const killerIsPlayer = killer.id === world.playerId;
    if (killerIsPlayer) {
      world.stats.shipsSunk += 1;
      world.stats.bestStreak = Math.max(world.stats.bestStreak, killer.streak);
      if (wasBounty) {
        pushCallout(world, 'Bounty claimed', `+${BOUNTY_BONUS} · ${ship.name}`, 'mustard', 3.0);
        world.events.push({ type: 'bounty', x: ship.x, y: ship.y, shipId: killer.id });
      } else if (isGalleon) {
        pushCallout(world, 'Treasure galleon sunk', 'Loot dropped nearby', 'mustard', 3.2);
      } else if (killer.streak === 2) {
        pushCallout(world, 'Double kill', undefined, 'rust', 2.4);
      } else if (killer.streak === 3) {
        pushCallout(world, 'Triple kill', undefined, 'rust', 2.6);
      } else if (killer.streak >= 4) {
        pushCallout(world, `${killer.streak} kill streak`, undefined, 'rust', 2.8);
      }
    }

    const prefix = wasBounty ? '★ ' : '';
    addSinkFeed(
      world,
      `${prefix}${killer.name} sank ${ship.name}`,
      wasBounty || isGalleon,
      killerIsPlayer || ship.id === world.playerId,
    );
  } else {
    addSinkFeed(world, `${ship.name} sank`, wasBounty, ship.id === world.playerId);
  }

  world.events.push({
    type: 'sink',
    x: ship.x,
    y: ship.y,
    shipId: ship.id,
    attackerId: attackerId ?? undefined,
    heavy: wasBounty || isGalleon,
    value: ship.lastHitWeapon ?? 4,
  });

  const useShipLives = !!world.online || ship.id !== world.playerId;
  const livesLeft = useShipLives ? (ship.extraLives ?? 0) : world.runMods.extraLives;
  if (!ship.isBot && livesLeft > 0) {
    if (useShipLives) ship.extraLives = Math.max(0, (ship.extraLives ?? 0) - 1);
    else world.runMods.extraLives -= 1;
    ship.alive = true;
    ship.sinking = 0;
    ship.hull = Math.max(40, Math.round(ship.maxHull * 0.5));
    ship.invuln = SPAWN_INVULN + 1.2;
    ship.torpedoCharges = Math.max(ship.torpedoCharges, 1);
    if (ship.id === world.playerId) {
      pushCallout(world, 'Extra life', 'Half hull remaining', 'teal', 2.8);
    }
    world.events.push({ type: 'loot', x: ship.x, y: ship.y, shipId: ship.id, label: 'REVIVED' });
  } else if (ship.id === world.playerId) {
    world.gameOver = true;
  }
}

/** Seconds between an ICBM launch and its impact: the full dive the player watches before the blast. */
export const NUKE_FLIGHT = 1.4;
const NUKE_MAX_IN_FLIGHT = 12;

/**
 * ICBM strike (/god-mode, or bought ICBM uses). The shooter must be alive with god mode or an ICBM permit. The strike lands after NUKE_FLIGHT seconds
 * and sinks the target outright (hull, armor and spawn shield do not matter). Returns false if refused.
 */
export function launchNuke(world: WorldState, ownerId: number, targetId: number): boolean {
  const owner = world.ships.find((s) => s.id === ownerId);
  const target = world.ships.find((s) => s.id === targetId);
  if (!owner || !owner.alive || owner.sinking > 0 || !(owner.godMode || owner.icbmPermit)) return false;
  if (!target || target.id === owner.id || !target.alive || target.sinking > 0 || target.isEventGalleon) return false;
  if (friendlyFireBlocked(owner, target)) return false;
  const nukes = (world.nukes ??= []);
  if (nukes.length >= NUKE_MAX_IN_FLIGHT) return false;
  if (nukes.some((n) => n.ownerId === ownerId && n.targetId === targetId)) return false;
  // The launch event is emitted by the next step: stepSim clears world.events when it starts.
  nukes.push({ id: world.nextId++, ownerId, targetId, timer: NUKE_FLIGHT, x: target.x, y: target.y });
  return true;
}

/** Seconds a /nuke can be used again. */
export const NUKE_ALL_COOLDOWN = 3;
/** How long the /nuke volley takes to ripple out from the caster to the farthest ship (seconds). */
const NUKE_RIPPLE = 0.7;

/**
 * /nuke: marks every living ship that is not the caster and not a /friendly teammate with an ICBM.
 * The warheads are announced in a ripple that spreads out from the caster, so the sea goes up in a wave.
 * Needs no god mode. Returns how many ships were marked (0 = nothing to hit).
 */
export function launchNukeAll(world: WorldState, ownerId: number): number {
  const owner = world.ships.find((s) => s.id === ownerId);
  if (!owner || !owner.alive || owner.sinking > 0) return 0;
  const nukes = (world.nukes ??= []);
  const targets = world.ships
    .filter((s) => s.id !== owner.id && s.alive && s.sinking === 0 && !friendlyFireBlocked(owner, s))
    .filter((s) => !nukes.some((n) => n.ownerId === ownerId && n.targetId === s.id));
  if (!targets.length) return 0;
  const dist = (s: ShipState) => Math.hypot(wrapDelta(s.x - owner.x, WORLD_SIZE), wrapDelta(s.y - owner.y, WORLD_SIZE));
  targets.sort((a, b) => dist(a) - dist(b));
  const far = Math.max(1, dist(targets[targets.length - 1]!));
  for (const t of targets) {
    const delay = (dist(t) / far) * NUKE_RIPPLE;
    nukes.push({ id: world.nextId++, ownerId, targetId: t.id, timer: NUKE_FLIGHT, x: t.x, y: t.y, delay, volley: true });
  }
  owner.nukeReadyAt = world.time + NUKE_ALL_COOLDOWN;
  return targets.length;
}

export const MINE_MAX_TOTAL = 24;
export const MINE_MAX_PER_OWNER = 12;
export const MINE_LIFE = 45;
/** Seconds after dropping before a mine can go off. */
export const MINE_ARM = 0.8;
export const MINE_TRIGGER = 54;
export const MINE_BLAST_RADIUS = 150;
export const MINE_COOLDOWN = 1.2;
export const MINE_MAX_DROP = 8;

/** Drops n keg-mines in a staggered cluster astern of the ship. Returns how many were laid. */
export function dropMines(world: WorldState, ship: ShipState, n: number): number {
  const mines = (world.mines ??= []);
  const count = Math.max(1, Math.min(MINE_MAX_DROP, n | 0));
  const fx = Math.cos(ship.angle);
  const fy = Math.sin(ship.angle);
  let laid = 0;
  for (let i = 0; i < count; i++) {
    const side = (i - (count - 1) / 2) * 38;
    const back = ship.radius + 46 + (i % 2) * 24;
    const spot = safeWaterSpot(world, ship.x - fx * back - fy * side, ship.y - fy * back + fx * side, 26);
    // Make room: drop this owner's oldest mine first, then the oldest anywhere.
    const mine = mines.filter((m) => m.ownerId === ship.id);
    if (mine.length >= MINE_MAX_PER_OWNER) mines.splice(mines.indexOf(mine.reduce((a, b) => (a.life < b.life ? a : b))), 1);
    if (mines.length >= MINE_MAX_TOTAL) mines.splice(mines.indexOf(mines.reduce((a, b) => (a.life < b.life ? a : b))), 1);
    mines.push({ id: world.nextId++, ownerId: ship.id, x: spot.x, y: spot.y, life: MINE_LIFE });
    laid++;
  }
  ship.mineReadyAt = world.time + MINE_COOLDOWN;
  return laid;
}

/** Removes every mine this ship laid. Returns how many. */
export function clearMines(world: WorldState, ownerId: number): number {
  const before = world.mines?.length ?? 0;
  if (!before) return 0;
  world.mines = world.mines!.filter((m) => m.ownerId !== ownerId);
  return before - world.mines.length;
}

/**
 * /god-mode damage aura. The HUD distance labels read meters as world units / 10 ("BOUNTY · 140m"),
 * so 50m is 500 world units.
 */
export const GOD_AURA_METERS = 50;
export const GOD_AURA_UNITS_PER_METER = 10;
export const GOD_AURA_RADIUS = GOD_AURA_METERS * GOD_AURA_UNITS_PER_METER;
/** Hull per second at the rim of the aura. A normal 120-hull ship just inside it sinks in about 3.5s. */
export const GOD_AURA_DPS_RIM = 34;
/** Extra damage fraction at the god ship's hull, ramping linearly in toward the center. */
export const GOD_AURA_CENTER_BOOST = 0.45;
/** Seconds between aura hit marks (splinters, scorch decals) on a ship, so the tick-by-tick burn stays quiet. */
const GOD_AURA_MARK_EVERY = 0.45;
/** Seconds between Kraken aura bites, so kraken hit numbers don't pop every tick. */
const GOD_AURA_KRAKEN_EVERY = 0.3;

type AuraShip = ShipState & { auraMarkT?: number };
type AuraKraken = NonNullable<WorldState['kraken']> & { auraAcc?: number; auraT?: number };

/** Aura damage per second at distance d from the god ship (rim rate at 50m, up to +45% at the center). */
export function godAuraDps(d: number): number {
  const t = clamp(1 - d / GOD_AURA_RADIUS, 0, 1);
  return GOD_AURA_DPS_RIM * (1 + GOD_AURA_CENTER_BOOST * t);
}

/**
 * Ships the aura of a god ship burns: living enemies inside 50m. Spares the god ship itself, /friendly teammates,
 * /ghost phantom hulls (which mines and bots also pass by), other god-mode ships, and spawn-shielded ships.
 * /fleet escorts are not ships, so they are never touched.
 */
export function godAuraVictims(world: WorldState, god: ShipState): ShipState[] {
  if (!god.godMode || !god.alive || god.sinking > 0) return [];
  const out: ShipState[] = [];
  for (const s of world.ships) {
    if (s.id === god.id || !s.alive || s.sinking > 0 || s.godMode || s.ghost || s.invuln > 0) continue;
    if (friendlyFireBlocked(god, s)) continue;
    const d = Math.hypot(wrapDelta(s.x - god.x, WORLD_SIZE), wrapDelta(s.y - god.y, WORLD_SIZE));
    if (d <= GOD_AURA_RADIUS) out.push(s);
  }
  return out;
}

/**
 * Steady burn that skips damageShip's splinter bursts and hit events every tick (they would flood the wire).
 * Same damage rules as damageShip otherwise: /angel takes less, bracing cuts it. Hit marks land every so often.
 */
function auraBurnShip(world: WorldState, ship: AuraShip, god: ShipState, raw: number, rng: Rng): void {
  if (isAngel(ship)) raw *= ANGEL.damageTaken;
  const dmg = raw * (ship.braceTimer > 0 ? 0.45 : 1);
  ship.hull -= dmg;
  ship.lastHitBy = god.id;
  ship.lastHitWeapon = 4;
  ship.sinceHit = 0;
  ship.hitFlash = Math.max(ship.hitFlash, 0.22);
  const mark = (ship.auraMarkT ?? GOD_AURA_MARK_EVERY) + DT;
  if (mark >= GOD_AURA_MARK_EVERY) {
    ship.auraMarkT = 0;
    const a = rng.range(0, Math.PI * 2);
    ship.damageMarks.push({
      lx: Math.cos(a) * ship.radius * 0.5,
      ly: Math.sin(a) * ship.radius * 0.25,
      rot: rng.range(0, Math.PI * 2),
      size: 5.4 * rng.range(0.85, 1.15),
      scorch: true,
    });
    if (ship.damageMarks.length > 10) ship.damageMarks.shift();
    for (let i = 0; i < 2; i++) {
      const b = rng.range(0, Math.PI * 2);
      spawnParticle(world, 'splinter', ship.x, ship.y, Math.cos(b) * rng.range(40, 90), Math.sin(b) * rng.range(40, 90), rng.range(4, 8), 0.6, b);
    }
    spawnParticle(world, 'smoke', ship.x + rng.range(-10, 10), ship.y + rng.range(-10, 10), rng.range(-8, 8), -14, 11, 0.7, 0);
  } else {
    ship.auraMarkT = mark;
  }
  if (ship.hull <= 0) sinkShip(world, ship, god.id, rng);
}

/** Every tick: each /god-mode ship burns enemies within 50m, and the Kraken if it is in range. */
function stepGodAura(world: WorldState, rng: Rng): void {
  for (const god of world.ships) {
    if (!god.godMode || !god.alive || god.sinking > 0) continue;
    for (const s of godAuraVictims(world, god)) {
      const d = Math.hypot(wrapDelta(s.x - god.x, WORLD_SIZE), wrapDelta(s.y - god.y, WORLD_SIZE));
      auraBurnShip(world, s, god, godAuraDps(d) * DT, rng);
    }
    const k = world.kraken as AuraKraken | null | undefined;
    if (k && k.state === 1) {
      const d = Math.hypot(wrapDelta(k.x - god.x, WORLD_SIZE), wrapDelta(k.y - god.y, WORLD_SIZE));
      const edge = Math.max(0, d - k.radius);
      if (edge <= GOD_AURA_RADIUS) {
        k.auraAcc = (k.auraAcc ?? 0) + godAuraDps(edge) * DT;
        k.auraT = (k.auraT ?? 0) + DT;
        if (k.auraT >= GOD_AURA_KRAKEN_EVERY) {
          const amt = k.auraAcc;
          k.auraAcc = 0;
          k.auraT = 0;
          if (amt >= 0.5) damageKraken(world, amt, god.id, k.x, k.y, rng);
        }
      }
    }
  }
}

/** Ages mines and blows up any that an enemy ship sails near. Owner, /friendly teammates and ghosts never trigger them. */
function stepMines(world: WorldState, rng: Rng): void {
  const mines = world.mines;
  if (!mines || mines.length === 0) return;
  const keep: typeof mines = [];
  for (const m of mines) {
    m.life -= DT;
    const owner = world.ships.find((s) => s.id === m.ownerId);
    if (!owner || m.life <= 0) continue;
    const armed = MINE_LIFE - m.life >= MINE_ARM;
    let tripped = false;
    if (armed) {
      for (const s of world.ships) {
        if (s.id === m.ownerId || !s.alive || s.sinking > 0 || s.ghost || s.invuln > 0) continue;
        if (friendlyFireBlocked(owner, s)) continue;
        const d = Math.hypot(wrapDelta(s.x - m.x, WORLD_SIZE), wrapDelta(s.y - m.y, WORLD_SIZE));
        if (d <= MINE_TRIGGER + s.radius * 0.8) {
          tripped = true;
          break;
        }
      }
    }
    if (!tripped) {
      keep.push(m);
      continue;
    }
    world.events.push({ type: 'mine_blast', x: m.x, y: m.y, attackerId: m.ownerId });
    for (const s of world.ships) {
      if (s.id === m.ownerId || !s.alive || s.sinking > 0 || s.ghost) continue;
      if (friendlyFireBlocked(owner, s)) continue;
      const dx = wrapDelta(s.x - m.x, WORLD_SIZE);
      const dy = wrapDelta(s.y - m.y, WORLD_SIZE);
      const d = Math.hypot(dx, dy);
      if (d > MINE_BLAST_RADIUS + s.radius * 0.6) continue;
      const fall = 1 - Math.min(1, d / (MINE_BLAST_RADIUS + s.radius * 0.6)) * 0.45;
      const nx = d > 0.01 ? dx / d : 1;
      const ny = d > 0.01 ? dy / d : 0;
      s.vx += nx * 330 * fall;
      s.vy += ny * 330 * fall;
      damageShip(world, s, Math.max(55, s.maxHull * 0.4) * fall, m.ownerId, m.x, m.y, rng, { heavy: true });
    }
  }
  world.mines = keep;
}

function stepNukes(world: WorldState, rng: Rng): void {
  const nukes = world.nukes;
  if (!nukes || nukes.length === 0) return;
  const live: typeof nukes = [];
  for (const n of nukes) {
    const target = world.ships.find((s) => s.id === n.targetId);
    if (target && target.alive && target.sinking === 0) {
      n.x = target.x;
      n.y = target.y;
    }
    if (n.delay && n.delay > 0) {
      n.delay -= DT;
      live.push(n);
      continue;
    }
    if (!n.announced) {
      n.announced = true;
      world.events.push({ type: 'nuke_launch', x: n.x, y: n.y, shipId: n.targetId, attackerId: n.ownerId, value: n.volley ? 1 : undefined });
    }
    n.timer -= DT;
    if (n.timer > 0) {
      live.push(n);
      continue;
    }
    world.events.push({ type: 'nuke_blast', x: n.x, y: n.y, shipId: n.targetId, attackerId: n.ownerId, value: n.volley ? 1 : undefined });
    krakenNukeBlast(world, n.x, n.y, n.ownerId, rng);
    const nukeOwner = world.ships.find((s) => s.id === n.ownerId);
    if (target && target.alive && target.sinking === 0 && target.id !== n.ownerId && !friendlyFireBlocked(nukeOwner, target)) {
      target.lastHitWeapon = 4;
      sinkShip(world, target, n.ownerId, rng, true);
    }
  }
  world.nukes = live;
}

/**
 * Mark every ship that has an ICBM on it: a chart lock held by a living god-mode ship, or a missile in flight.
 * Recomputed each tick, so the flag drops the moment the lock is released, the target sinks, or the strike lands.
 */
function updateIcbmLocks(world: WorldState): void {
  for (const s of world.ships) s.icbmLocked = false;
  for (const s of world.ships) {
    if (s.icbmLockId == null || !s.alive || s.sinking > 0 || !(s.godMode || s.icbmPermit)) continue;
    const t = world.ships.find((x) => x.id === s.icbmLockId);
    if (t && t.alive && t.sinking === 0 && t.id !== s.id) t.icbmLocked = true;
  }
  for (const n of world.nukes ?? []) {
    const t = world.ships.find((x) => x.id === n.targetId);
    if (t && t.alive && t.sinking === 0) t.icbmLocked = true;
  }
}

function updateBountyLeader(world: WorldState): void {
  let leader: ShipState | null = null;
  for (const s of world.ships) {
    s.isBounty = false;
    if (!s.alive || s.sinking > 0 || s.isEventGalleon) continue;
    if (s.score >= BOUNTY_MIN_SCORE && (!leader || s.score > leader.score)) {
      leader = s;
    }
  }
  world.bountyShipId = leader ? leader.id : null;
  if (leader) {
    leader.isBounty = true;
    if (leader.id === world.playerId) world.stats.heldBounty = true;
  }
}

function stepMapEvents(world: WorldState, rng: Rng): void {
  if (world.activeEvent) {
    const ev = world.activeEvent;
    ev.timeLeft -= DT;

    if (ev.kind === 'galleon' && ev.galleonShipId !== null) {
      const g = world.ships.find((s) => s.id === ev.galleonShipId);
      if (g && g.alive) {
        ev.x = g.x;
        ev.y = g.y;
      } else {
        ev.timeLeft = 0;
      }
    } else if (ev.kind === 'whirlpool') {
      // Pull nearby ships & torpedoes around the swirling vortex!
      for (const ship of world.ships) {
        if (!ship.alive || ship.sinking > 0) continue;
        const dx = wrapDelta(ev.x - ship.x, WORLD_SIZE);
        const dy = wrapDelta(ev.y - ship.y, WORLD_SIZE);
        const d = Math.hypot(dx, dy);
        if (d < ev.radius && d > 8) {
          const t = 1 - d / ev.radius;
          const pull = 125 * t * t;
          const nx = dx / d;
          const ny = dy / d;
          // Tangential swirl + inward pull
          const tx = -ny;
          const ty = nx;
          ship.vx += (nx * pull + tx * 115 * t) * DT;
          ship.vy += (ny * pull + ty * 115 * t) * DT;
          if (d < 46 && world.tick % 20 === 0) {
            damageShip(world, ship, 5, null, ship.x, ship.y, rng);
          }
        }
      }
      if (world.tick % 10 === 0) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(35, ev.radius * 0.85);
        spawnParticle(
          world,
          'foam',
          wrapCoord(ev.x + Math.cos(a) * r, WORLD_SIZE),
          wrapCoord(ev.y + Math.sin(a) * r, WORLD_SIZE),
          -Math.sin(a) * 55,
          Math.cos(a) * 55,
          9,
          0.6,
          a,
        );
      }
    } else if (ev.kind === 'fog') {
      // Gently drift fog bank with the wind
      ev.x = wrapCoord(ev.x + Math.cos(world.wind.angle) * 16 * DT, WORLD_SIZE);
      ev.y = wrapCoord(ev.y + Math.sin(world.wind.angle) * 16 * DT, WORLD_SIZE);
    }

    if (ev.timeLeft <= 0) {
      if (ev.kind === 'galleon' && ev.galleonShipId !== null) {
        const g = world.ships.find((s) => s.id === ev.galleonShipId);
        if (g && g.alive) {
          g.alive = false;
          g.sinking = 1;
        }
      }
      world.activeEvent = null;
      world.nextEventTimer = rng.range(88, 115);
    }
    return;
  }

  world.nextEventTimer -= DT;
  if (world.nextEventTimer <= 0) {
    const kinds: MapEventKind[] = ['galleon', 'whirlpool', 'fog'];
    const kind = rng.pick(kinds);
    const player = world.ships.find((s) => s.id === world.playerId);
    const px = player?.x ?? 0;
    const py = player?.y ?? 0;
    const ang = rng.range(0, Math.PI * 2);
    const dist = rng.range(520, 820);
    let ex = wrapCoord(px + Math.cos(ang) * dist, WORLD_SIZE);
    let ey = wrapCoord(py + Math.sin(ang) * dist, WORLD_SIZE);
    // Keep away from islands
    for (const isl of world.islands) {
      const dx = wrapDelta(ex - isl.x, WORLD_SIZE);
      const dy = wrapDelta(ey - isl.y, WORLD_SIZE);
      const d = Math.hypot(dx, dy);
      if (d < isl.radius + 130 && d > 0.1) {
        ex = wrapCoord(isl.x + (dx / d) * (isl.radius + 145), WORLD_SIZE);
        ey = wrapCoord(isl.y + (dy / d) * (isl.radius + 145), WORLD_SIZE);
      }
    }

    let galleonShipId: number | null = null;
    let title = '';
    let subtitle = '';
    let radius = 240;
    let duration = 55;

    if (kind === 'galleon') {
      const g = makeShip(world.nextId++, 'Golden Galleon', true, ex, ey, rng, undefined, true);
      world.ships.push(g);
      galleonShipId = g.id;
      title = 'Treasure galleon';
      subtitle = 'High loot if you sink it';
      radius = 120;
      duration = 75;
    } else if (kind === 'whirlpool') {
      title = 'Whirlpool';
      subtitle = 'Faster on the edge. Damage in the center.';
      radius = 250;
      duration = 48;
    } else {
      title = 'Fog bank';
      subtitle = 'Visibility is reduced';
      radius = 300;
      duration = 52;
    }

    world.activeEvent = {
      id: world.nextId++,
      kind,
      x: ex,
      y: ey,
      radius,
      timeLeft: duration,
      maxTime: duration,
      galleonShipId,
      title,
      subtitle,
    };
    pushCallout(world, title, subtitle, kind === 'galleon' ? 'mustard' : kind === 'whirlpool' ? 'rust' : 'teal', 3.8);
    world.events.push({ type: 'event_start', x: ex, y: ey, label: title });
  }
}

export function stepSim(world: WorldState, playerInput: InputState | Map<number, InputState>): void {
  const rng = new Rng(world.seed ^ (world.tick * 2654435761));
  world.tick++;
  world.time += DT;
  world.events = world.queuedEvents?.length ? world.queuedEvents : [];
  world.queuedEvents = undefined;

  // Wind gently shifts over time
  stepWind(world.wind, DT, rng);

  // Decay banners & sink feed
  for (const c of world.callouts) c.timeLeft -= DT;
  world.callouts = world.callouts.filter((c) => c.timeLeft > 0);
  world.sinkFeed = world.sinkFeed.filter((e) => world.time - e.time < 6.5);

  // Decay smoke clouds
  for (const sc of world.smokeClouds) {
    sc.life -= DT;
    sc.x = wrapCoord(sc.x + Math.cos(world.wind.angle) * 14 * DT, WORLD_SIZE);
    sc.y = wrapCoord(sc.y + Math.sin(world.wind.angle) * 14 * DT, WORLD_SIZE);
  }
  world.smokeClouds = world.smokeClouds.filter((sc) => sc.life > 0);

  // Active map events
  stepMapEvents(world, rng);

  // God-mode ICBMs in flight
  stepNukes(world, rng);
  updateIcbmLocks(world);
  stepMines(world, rng);
  stepGodAura(world, rng);
  stepKraken(world, rng);

  // Step ships
  for (const ship of world.ships) {
    if (ship.sinking > 0) {
      ship.sinking = Math.min(1, ship.sinking + DT * 0.68);
      ship.vx *= 0.94;
      ship.vy *= 0.94;
      ship.x = wrapCoord(ship.x + ship.vx * DT, WORLD_SIZE);
      ship.y = wrapCoord(ship.y + ship.vy * DT, WORLD_SIZE);
      if (world.tick % 9 === 0 && ship.sinking < 0.85) {
        spawnParticle(
          world,
          'bubble',
          ship.x + rng.range(-ship.radius * 0.6, ship.radius * 0.6),
          ship.y + rng.range(-ship.radius * 0.6, ship.radius * 0.6),
          rng.range(-10, 10),
          rng.range(-10, 10),
          rng.range(3, 6.5),
          0.9,
          0,
        );
      }
      continue;
    }
    if (!ship.alive) continue;

    if (ship.id === world.playerId) {
      world.stats.timeAlive += DT;
      world.stats.score = Math.max(world.stats.score, ship.score);
      world.stats.highestTier = Math.max(world.stats.highestTier, ship.tier);
      world.stats.path = ship.path;
    }

    // Timers
    if (ship.invuln > 0) ship.invuln = Math.max(0, ship.invuln - DT);
    if (ship.portReload > 0) ship.portReload = Math.max(0, ship.portReload - DT);
    if (ship.starReload > 0) ship.starReload = Math.max(0, ship.starReload - DT);
    if (ship.torpedoFireCd > 0) ship.torpedoFireCd = Math.max(0, ship.torpedoFireCd - DT);
    if (ship.abilityCooldown > 0) ship.abilityCooldown = Math.max(0, ship.abilityCooldown - DT);
    if (ship.abilityActiveTimer > 0) ship.abilityActiveTimer = Math.max(0, ship.abilityActiveTimer - DT);
    if (ship.slowTimer > 0) ship.slowTimer = Math.max(0, ship.slowTimer - DT);
    if (ship.stealthTimer > 0) ship.stealthTimer = Math.max(0, ship.stealthTimer - DT);
    if (ship.braceTimer > 0) ship.braceTimer = Math.max(0, ship.braceTimer - DT);
    if (ship.powderTimer > 0) ship.powderTimer = Math.max(0, ship.powderTimer - DT);
    if (ship.ramCooldown > 0) ship.ramCooldown = Math.max(0, ship.ramCooldown - DT);
    if (ship.hitFlash > 0) ship.hitFlash = Math.max(0, ship.hitFlash - DT * 5.2);
    if (ship.hitMarkerTimer > 0) ship.hitMarkerTimer = Math.max(0, ship.hitMarkerTimer - DT);

    if (ship.godMode) {
      ship.hull = ship.maxHull;
      ship.slowTimer = 0;
    }

    // /angel: apply or remove its hull and torpedo bonuses, then mend the hull over time.
    syncAngelBonuses(ship);
    if (ship.sinceHit !== undefined) ship.sinceHit += DT;
    if (isAngel(ship) && ship.alive && ship.sinking === 0 && ship.hull < ship.maxHull) {
      const calm = (ship.sinceHit ?? 99) >= ANGEL.calmAfter;
      const rate = calm ? ANGEL.regenCalm : ANGEL.regenCombat;
      ship.hull = Math.min(ship.maxHull, ship.hull + ship.maxHull * rate * DT);
    }

    if (ship.chainShotReady && ship.abilityActiveTimer <= 0) {
      ship.chainShotReady = false;
    }

    const stats = computeStats(ship);
    // /size changes the hull on the spot (the Treasure Galleon keeps its fixed hull).
    if (!ship.isEventGalleon && ship.radius !== stats.radius) ship.radius = stats.radius;
    // Regenerate torpedo charges one at a time
    if (ship.torpedoCharges < ship.torpedoMaxCharges) {
      ship.torpedoRegenTimer += DT;
      if (ship.torpedoRegenTimer >= stats.torpedoRegen) {
        ship.torpedoRegenTimer = 0;
        ship.torpedoCharges += 1;
      }
    } else {
      ship.torpedoRegenTimer = 0;
    }

    let inp: InputState;
    const frozen = (ship.freezeTimer ?? 0) > 0;
    if (frozen) {
      ship.freezeTimer = Math.max(0, ship.freezeTimer! - DT);
      inp = emptyInput();
      ship.portCharge = 0;
      ship.starCharge = 0;
      ship.angVel *= 0.8;
      ship.vx *= 0.9;
      ship.vy *= 0.9;
    } else if (ship.isBot) {
      inp = computeBotInput(world, ship, DT, rng);
    } else if (playerInput instanceof Map) {
      inp = playerInput.get(ship.id) ?? emptyInput();
    } else {
      inp = ship.id === world.playerId ? playerInput : emptyInput();
    }

    // Turning
    let turnCmd = inp.turn;
    if (!ship.isBot && inp.mouseSteer) {
      const targetAng = Math.atan2(inp.aimY - ship.y, inp.aimX - ship.x);
      turnCmd = clamp(angleDiff(ship.angle, targetAng) * 2.2, -1, 1);
    }

    const slowMult = ship.slowTimer > 0 ? 0.55 : 1;
    const smokeBoost = ship.stealthTimer > 0 ? 1.42 : 1;
    const braceBoost = ship.braceTimer > 0 ? 1.15 : 1;
    const windMult = windSpeedFactor(ship.angle, world.wind);
    const speedMult = slowMult * smokeBoost * braceBoost * windMult;

    const targetAngVel = turnCmd * stats.turnRate * (ship.slowTimer > 0 ? 0.72 : 1);
    ship.angVel += (targetAngVel - ship.angVel) * Math.min(1, DT * 7.5);
    ship.angle += ship.angVel * DT;

    // Thrust + Riptide Current physics!
    const thrust = clamp(inp.thrust, -0.35, 1);
    const ax = Math.cos(ship.angle) * thrust * stats.accel * speedMult;
    const ay = Math.sin(ship.angle) * thrust * stats.accel * speedMult;
    ship.vx += ax * DT;
    ship.vy += ay * DT;

    const cur = sampleCurrent(world.currents, ship.x, ship.y);
    ship.inCurrent = cur.inCurrent;
    if (cur.inCurrent) {
      // Riding with current gives exhilarating speed boost; fighting it pushes back!
      ship.vx += cur.vx * 1.45 * DT;
      ship.vy += cur.vy * 1.45 * DT;
    }

    // Gentle hull-aligned keel damping (reduces sideways slip while keeping momentum)
    const fwdX = Math.cos(ship.angle);
    const fwdY = Math.sin(ship.angle);
    const sideX = -fwdY;
    const sideY = fwdX;
    const fwdSpd = ship.vx * fwdX + ship.vy * fwdY;
    const sideSpd = ship.vx * sideX + ship.vy * sideY;
    const dampedSide = sideSpd * Math.exp(-3.4 * DT);
    const dampedFwd = fwdSpd * Math.exp(-BASE_SHIP.drag * DT);
    ship.vx = fwdX * dampedFwd + sideX * dampedSide;
    ship.vy = fwdY * dampedFwd + sideY * dampedSide;

    const maxAllowed = stats.maxSpeed * speedMult + (cur.inCurrent ? cur.strength * 0.78 : 0);
    const spd = Math.hypot(ship.vx, ship.vy);
    if (spd > maxAllowed) {
      ship.vx = (ship.vx / spd) * maxAllowed;
      ship.vy = (ship.vy / spd) * maxAllowed;
    }

    ship.x = wrapCoord(ship.x + ship.vx * DT, WORLD_SIZE);
    ship.y = wrapCoord(ship.y + ship.vy * DT, WORLD_SIZE);

    // Visual billow, heel & swell bob
    const desiredFill = clamp(0.26 + (spd / Math.max(1, stats.maxSpeed)) * 0.74, 0.2, 1);
    ship.sailFill += (desiredFill - ship.sailFill) * Math.min(1, DT * 5);
    const targetHeel = clamp(ship.angVel * 0.32, -0.75, 0.75);
    ship.heel += (targetHeel - ship.heel) * Math.min(1, DT * 5.5);

    // Low-hull fire & trailing smoke!
    const hpRatio = ship.hull / Math.max(1, ship.maxHull);
    if (hpRatio < 0.45 && !ship.isEventGalleon) {
      ship.fireEmitTimer -= DT;
      if (ship.fireEmitTimer <= 0) {
        ship.fireEmitTimer = 0.16 + hpRatio * 0.25;
        const fx = ship.x + rng.range(-ship.radius * 0.35, ship.radius * 0.35);
        const fy = ship.y + rng.range(-ship.radius * 0.35, ship.radius * 0.35);
        spawnParticle(world, 'smoke', fx, fy, rng.range(-10, 10), rng.range(-10, 10), rng.range(7, 13), 0.9, 0);
        spawnParticle(world, 'ember', fx, fy, rng.range(-22, 22), rng.range(-22, 22), rng.range(2.5, 4.5), 0.55, 0);
      }
    }

    // Island collisions (slide smoothly along shore). A /ghost hull sails straight through.
    for (const isl of ship.ghost ? [] : world.islands) {
      const dx = wrapDelta(ship.x - isl.x, WORLD_SIZE);
      const dy = wrapDelta(ship.y - isl.y, WORLD_SIZE);
      const d = Math.hypot(dx, dy);
      const minD = isl.radius + ship.radius * 0.85;
      if (d < minD && d > 0.01) {
        const nx = dx / d;
        const ny = dy / d;
        ship.x = wrapCoord(isl.x + nx * minD, WORLD_SIZE);
        ship.y = wrapCoord(isl.y + ny * minD, WORLD_SIZE);
        const vn = ship.vx * nx + ship.vy * ny;
        if (vn < 0) {
          ship.vx -= nx * vn * 1.18;
          ship.vy -= ny * vn * 1.18;
        }
      }
    }

    // Ability activation
    if (inp.useAbility) {
      triggerAbility(world, ship, rng);
    }

    // Broadside hold-to-charge & fire (port)
    if (inp.holdPort && ship.portReload <= 0) {
      ship.portCharge = Math.min(1, ship.portCharge + DT / CHARGE_TIME);
    } else if (ship.portCharge > 0) {
      const ch = ship.portCharge;
      ship.portCharge = 0;
      fireBroadside(world, ship, 'port', ch, rng);
    } else if (inp.firePort) {
      fireBroadside(world, ship, 'port', 0, rng);
    }

    // Broadside hold-to-charge & fire (starboard)
    if (inp.holdStarboard && ship.starReload <= 0) {
      ship.starCharge = Math.min(1, ship.starCharge + DT / CHARGE_TIME);
    } else if (ship.starCharge > 0) {
      const ch = ship.starCharge;
      ship.starCharge = 0;
      fireBroadside(world, ship, 'starboard', ch, rng);
    } else if (inp.fireStarboard) {
      fireBroadside(world, ship, 'starboard', 0, rng);
    }

    // Torpedoes
    if (inp.fireTorpedo) fireTorpedo(world, ship);
  }

  // Ship-to-ship separation & bow RAMMING!
  for (let i = 0; i < world.ships.length; i++) {
    const a = world.ships[i]!;
    if (!a.alive || a.sinking > 0) continue;
    for (let j = i + 1; j < world.ships.length; j++) {
      const b = world.ships[j]!;
      if (!b.alive || b.sinking > 0) continue;
      if (a.ghost || b.ghost) continue; // /ghost: no pushback, no ramming, either way
      const dx = wrapDelta(b.x - a.x, WORLD_SIZE);
      const dy = wrapDelta(b.y - a.y, WORLD_SIZE);
      const d = Math.hypot(dx, dy);
      const minD = (a.radius + b.radius) * 0.88;
      if (d < minD && d > 0.01) {
        const nx = dx / d;
        const ny = dy / d;
        const relVx = a.vx - b.vx;
        const relVy = a.vy - b.vy;
        const closing = relVx * nx + relVy * ny;

        // Separate hulls
        const push = (minD - d) * 0.52;
        a.x = wrapCoord(a.x - nx * push, WORLD_SIZE);
        a.y = wrapCoord(a.y - ny * push, WORLD_SIZE);
        b.x = wrapCoord(b.x + nx * push, WORLD_SIZE);
        b.y = wrapCoord(b.y + ny * push, WORLD_SIZE);

        // Bow Ramming damage check!
        if (closing > 72) {
          const hitX = wrapCoord(a.x + nx * a.radius * 0.8, WORLD_SIZE);
          const hitY = wrapCoord(a.y + ny * a.radius * 0.8, WORLD_SIZE);

          const aBowAlign = Math.cos(a.angle) * nx + Math.sin(a.angle) * ny;
          const bBowAlign = Math.cos(b.angle) * -nx + Math.sin(b.angle) * -ny;

          if (aBowAlign > 0.52 && a.ramCooldown <= 0) {
            const stA = computeStats(a);
            const sizeRatio = clamp(a.radius / Math.max(18, b.radius), 0.6, 1.85);
            const braceRam = a.braceTimer > 0 ? 1.6 : 1;
            const botRam = a.isBot && !a.isEventGalleon ? world.runMods.botDamageMult : 1;
            const dmgToB = closing * 0.16 * sizeRatio * stA.ramDamageMult * braceRam * botRam;
            const selfDmg = closing * 0.065 * (1 / sizeRatio) * stA.ramSelfMult * (a.braceTimer > 0 ? 0.3 : 1);
            a.ramCooldown = 0.65;
            damageShip(world, b, dmgToB, a.id, hitX, hitY, rng, { heavy: dmgToB >= 28, isRam: true });
            if (selfDmg >= 3 && !friendlyFireBlocked(a, b)) damageShip(world, a, selfDmg, b.id, hitX, hitY, rng);
            // Knockback
            const kb = 125 * sizeRatio * braceRam;
            b.vx += nx * kb;
            b.vy += ny * kb;
            a.vx -= nx * 55;
            a.vy -= ny * 55;
          } else if (bBowAlign > 0.52 && b.ramCooldown <= 0) {
            const stB = computeStats(b);
            const sizeRatio = clamp(b.radius / Math.max(18, a.radius), 0.6, 1.85);
            const braceRam = b.braceTimer > 0 ? 1.6 : 1;
            const botRam = b.isBot && !b.isEventGalleon ? world.runMods.botDamageMult : 1;
            const dmgToA = closing * 0.16 * sizeRatio * stB.ramDamageMult * braceRam * botRam;
            const selfDmg = closing * 0.065 * (1 / sizeRatio) * stB.ramSelfMult * (b.braceTimer > 0 ? 0.3 : 1);
            b.ramCooldown = 0.65;
            damageShip(world, a, dmgToA, b.id, hitX, hitY, rng, { heavy: dmgToA >= 28, isRam: true });
            if (selfDmg >= 3 && !friendlyFireBlocked(b, a)) damageShip(world, b, selfDmg, a.id, hitX, hitY, rng);
            const kb = 125 * sizeRatio * braceRam;
            a.vx -= nx * kb;
            a.vy -= ny * kb;
            b.vx += nx * 55;
            b.vy += ny * 55;
          }
        }
      }
    }
  }

  // /weather, whirlpools, /fleet escorts and /magnet
  stepCommandEffects(world);

  // Step cannonballs
  for (let i = world.cannonballs.length - 1; i >= 0; i--) {
    const b = world.cannonballs[i]!;
    b.x = wrapCoord(b.x + b.vx * DT, WORLD_SIZE);
    b.y = wrapCoord(b.y + b.vy * DT, WORLD_SIZE);
    b.vz -= 125 * DT;
    b.z += b.vz * DT;
    b.life -= DT;

    let remove = b.life <= 0 || b.z <= 0;
    const cannonOwner = world.ships.find((o) => o.id === b.ownerId);
    if (!remove) {
      for (const isl of world.islands) {
        if (Math.hypot(wrapDelta(b.x - isl.x, WORLD_SIZE), wrapDelta(b.y - isl.y, WORLD_SIZE)) < isl.radius * 0.92) {
          remove = true;
          spawnParticle(world, 'smoke', b.x, b.y, 0, 0, 10, 0.45, 0);
          break;
        }
      }
    }
    if (!remove) {
      for (const ship of world.ships) {
        if (ship.id === b.ownerId || !ship.alive || ship.sinking > 0) continue;
        if (friendlyFireBlocked(cannonOwner, ship)) continue;
        const d = Math.hypot(wrapDelta(b.x - ship.x, WORLD_SIZE), wrapDelta(b.y - ship.y, WORLD_SIZE));
        if (d < ship.radius * 0.96) {
          damageShip(world, ship, b.damage, b.ownerId, b.x, b.y, rng, {
            heavy: b.charged,
            chainShot: b.chainShot,
            weapon: 1,
          });
          remove = true;
          break;
        }
      }
    }
    if (!remove && world.kraken && projectileHitsKraken(world, b.x, b.y, 0)) {
      damageKraken(world, b.damage * (b.charged ? 1.25 : 1), b.ownerId, b.x, b.y, rng, b.charged);
      remove = true;
    }
    if (remove) {
      if (b.life <= 0 || b.z <= 0) {
        spawnParticle(world, 'splash', b.x, b.y, 0, 0, 11, 0.44, 0);
        for (let k = 0; k < 3; k++) {
          const a = rng.range(0, Math.PI * 2);
          spawnParticle(world, 'droplet', b.x, b.y, Math.cos(a) * 38, Math.sin(a) * 38 - 18, 2.8, 0.36, a);
        }
        world.events.push({ type: 'splash', x: b.x, y: b.y });
      }
      world.cannonballs.splice(i, 1);
    }
  }

  // Step torpedoes (ride riptide currents, blow up on islands, STERN CRIT!)
  for (let i = world.torpedoes.length - 1; i >= 0; i--) {
    const t = world.torpedoes[i]!;
    // Riptide current boosts & gently curves torpedoes!
    const cur = sampleCurrent(world.currents, t.x, t.y);
    if (t.homing) {
      const goal = homingGoal(world, t);
      if (t.avoid) steerAroundIslands(world, t, goal ? goal.angle : null, goal ? goal.dist : Infinity, goal ? goal.turn : 0);
      else if (goal) turnTorpedo(t, goal.angle, goal.turn);
    } else {
      if (cur.inCurrent) {
        t.vx += cur.vx * 1.35 * DT;
        t.vy += cur.vy * 1.35 * DT;
        t.angle = Math.atan2(t.vy, t.vx);
      }
      // Unguided dodger: skirt islands, then ease back onto its launch line (unless a current has it).
      if (t.avoid) {
        steerAroundIslands(world, t, cur.inCurrent ? null : (t.baseAngle ?? null), Infinity, DODGE_UNGUIDED_RETURN_TURN);
      }
    }

    t.x = wrapCoord(t.x + t.vx * DT, WORLD_SIZE);
    t.y = wrapCoord(t.y + t.vy * DT, WORLD_SIZE);
    t.life -= DT;
    t.wakePhase += DT * 16;

    if (world.tick % 2 === 0) {
      spawnParticle(
        world,
        'bubble',
        t.x - Math.cos(t.angle) * 11,
        t.y - Math.sin(t.angle) * 11,
        rng.range(-10, 10),
        rng.range(-10, 10),
        rng.range(2.6, 5.2),
        0.55,
        0,
      );
    }

    let remove = t.life <= 0;
    const torpOwner = world.ships.find((o) => o.id === t.ownerId);
    if (!remove) {
      for (const isl of world.islands) {
        if (Math.hypot(wrapDelta(t.x - isl.x, WORLD_SIZE), wrapDelta(t.y - isl.y, WORLD_SIZE)) < isl.radius * 0.94) {
          remove = true;
          spawnParticle(world, 'plume', t.x, t.y, 0, -24, 24, 0.62, 0);
          spawnParticle(world, 'ring', t.x, t.y, 0, 0, 22, 0.52, 0);
          world.events.push({ type: 'splash', x: t.x, y: t.y, heavy: true });
          break;
        }
      }
    }
    if (!remove) {
      for (const ship of world.ships) {
        if (ship.id === t.ownerId || !ship.alive || ship.sinking > 0) continue;
        if (friendlyFireBlocked(torpOwner, ship)) continue;
        const dx = wrapDelta(t.x - ship.x, WORLD_SIZE);
        const dy = wrapDelta(t.y - ship.y, WORLD_SIZE);
        if (Math.hypot(dx, dy) < ship.radius * 1.04) {
          // Check stern hit (rear 95° arc of target ship -> 1.55x STERN CRIT!)
          const sternDirX = -Math.cos(ship.angle);
          const sternDirY = -Math.sin(ship.angle);
          const hitDist = Math.hypot(dx, dy) || 1;
          const sternDot = (dx / hitDist) * sternDirX + (dy / hitDist) * sternDirY;
          const isSternCrit = sternDot > 0.45;
          const finalDmg = isSternCrit ? t.damage * 1.55 : t.damage;

          damageShip(world, ship, finalDmg, t.ownerId, t.x, t.y, rng, {
            heavy: true,
            sternCrit: isSternCrit,
            weapon: 2,
          });
          if (isSternCrit && t.ownerId === world.playerId) {
            pushCallout(world, 'Stern hit', `-${Math.round(finalDmg)} hull`, 'mustard', 1.8);
          }
          remove = true;
          break;
        }
      }
    }
    if (!remove && world.kraken && projectileHitsKraken(world, t.x, t.y, 6)) {
      damageKraken(world, t.damage, t.ownerId, t.x, t.y, rng, true);
      spawnParticle(world, 'plume', t.x, t.y, 0, -24, 26, 0.6, 0);
      remove = true;
    }
    if (remove) world.torpedoes.splice(i, 1);
  }

  // Step loot pickups (4 distinct kinds!)
  for (const item of world.loot) {
    if (!item.alive) continue;
    item.bob += DT * 2.5;
    for (const ship of world.ships) {
      if (!ship.alive || ship.sinking > 0 || ship.isEventGalleon) continue;
      const d = Math.hypot(wrapDelta(item.x - ship.x, WORLD_SIZE), wrapDelta(item.y - ship.y, WORLD_SIZE));
      const magnet = !ship.isBot
        ? ship.id === world.playerId
          ? world.runMods.lootMagnet
          : (ship.shopLootMagnet ?? 0)
        : 0;
      if (d < ship.radius + 22 + magnet) {
        item.alive = false;
        ship.lootCollected += item.value;
        if (ship.id === world.playerId) world.stats.lootCollected += 1;

        let popLabel = `+${item.value}`;
        if (item.kind === 'gold') {
          awardScore(world, ship, item.value, rng);
          popLabel = `+${item.value} GOLD`;
        } else if (item.kind === 'repair') {
          const heal = Math.round(ship.maxHull * 0.34);
          ship.hull = Math.min(ship.maxHull, ship.hull + heal);
          awardScore(world, ship, item.value, rng);
          popLabel = `+${heal} HULL`;
        } else if (item.kind === 'powder') {
          ship.powderTimer = Math.max(ship.powderTimer, 10.5);
          awardScore(world, ship, item.value, rng);
          popLabel = 'POWDER +30%';
        } else if (item.kind === 'torpedo') {
          ship.torpedoCharges = Math.min(ship.torpedoMaxCharges, ship.torpedoCharges + 2);
          awardScore(world, ship, item.value, rng);
          popLabel = '+2 TORPEDOES';
        }

        spawnParticle(world, 'ring', item.x, item.y, 0, 0, 18, 0.42, 0);
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2 + rng.range(-0.2, 0.2);
          spawnParticle(world, 'spark', item.x, item.y, Math.cos(a) * 58, Math.sin(a) * 58, 4.5, 0.35, a);
        }
        world.events.push({
          type: 'loot',
          x: item.x,
          y: item.y,
          shipId: ship.id,
          value: item.value,
          label: popLabel,
        });
        break;
      }
    }
  }

  // Replenish world loot
  const aliveLoot = world.loot.filter((l) => l.alive);
  while (aliveLoot.length < LOOT_TARGET) {
    const spot = findSafeSpot(world.islands, rng, 55);
    const l = makeLoot(world.nextId++, spot.x, spot.y, rng);
    aliveLoot.push(l);
  }
  world.loot = aliveLoot;

  // Respawn dead bots
  for (let i = world.ships.length - 1; i >= 0; i--) {
    const s = world.ships[i]!;
    if (s.isBot && !s.alive && s.sinking >= 1) {
      world.ships.splice(i, 1);
    }
  }
  const activeNormalBots = world.ships.filter((s) => s.isBot && !s.isEventGalleon).length;
  const targetBots = world.runMods.botCount;
  const runDiff = getDifficulty(world.runMods.difficultyId);
  for (let i = activeNormalBots; i < targetBots; i++) {
    const bot = spawnBotShip(
      world,
      rng,
      runDiff,
      world.runMods.botSkillBoost,
      world.runMods.botScoreBoost,
      world.runMods.botHullMult,
      {
        nearPlayerId: world.playerId,
        clearDist: SPAWN_CLEAR_DIST * 0.85,
        withProgress: false,
      },
    );
    world.ships.push(bot);
  }

  // Update #1 Bounty leader
  updateBountyLeader(world);

  // Step particles (smoke & embers drift with the wind!)
  const windDriftX = Math.cos(world.wind.angle) * 34;
  const windDriftY = Math.sin(world.wind.angle) * 34;
  for (let i = world.particles.length - 1; i >= 0; i--) {
    const p = world.particles[i]!;
    if (p.kind === 'smoke' || p.kind === 'ember') {
      p.vx += (windDriftX - p.vx) * DT * 1.4;
      p.vy += (windDriftY - p.vy) * DT * 1.4;
    } else if (p.kind === 'droplet') {
      p.vy += 95 * DT;
    }
    p.x = wrapCoord(p.x + p.vx * DT, WORLD_SIZE);
    p.y = wrapCoord(p.y + p.vy * DT, WORLD_SIZE);
    p.vx *= 0.96;
    p.vy *= 0.96;
    p.life -= DT;
    if (p.life <= 0) world.particles.splice(i, 1);
  }
}

/** Empty online arena: islands/currents/loot ready; humans and bots added by the host. */
export function createOnlineArena(
  seed: number,
  diff: DifficultyDef,
  botCount: number,
): WorldState {
  const world = createWorld('Host', seed, { applyShopMeta: false, difficulty: diff });
  // Drop the placeholder solo player; host will spawn one human per presence.
  world.ships = world.ships.filter((s) => s.isBot);
  world.playerId = -1;
  world.gameOver = false;
  world.online = true;
  world.runMods.botCount = botCount;
  world.runMods.coinMult = diff.coinMult;
  world.runMods.lootMagnet = 0;
  world.runMods.doubleCoins = false;
  world.runMods.extraLives = 0;
  // Trim or grow bots to the online target.
  retargetOnlineBots(world, botCount);
  return world;
}

export function retargetOnlineBots(world: WorldState, botCount: number): void {
  world.runMods.botCount = botCount;
  const normals = world.ships.filter((s) => s.isBot && !s.isEventGalleon);
  if (normals.length > botCount) {
    const drop = new Set(normals.slice(botCount).map((s) => s.id));
    world.ships = world.ships.filter((s) => !drop.has(s.id));
  }
}

export interface HumanSpawnOpts {
  name: string;
  sid: string;
  cosmetics: EquippedCosmetics;
  upgrades: Partial<Record<MetaUpgradeId, number>>;
  armed: readonly string[];
}

/** Host: spawn or refresh a human ship for a present session. */
export function addHumanShip(world: WorldState, opts: HumanSpawnOpts): ShipState {
  const existing = world.ships.find((s) => s.sid === opts.sid);
  if (existing) {
    existing.name = sanitizeNickname(opts.name);
    applyHumanLoadout(existing, opts);
    return existing;
  }
  const rng = new Rng(world.seed ^ (opts.sid.length * 9973) ^ world.tick);
  // Cluster humans so friends appear on the same screen (with spawn shields).
  const spot = findHumanClusterSpawn(world, rng);
  const ship = makeShip(world.nextId++, sanitizeNickname(opts.name), false, spot.x, spot.y, rng);
  ship.sid = opts.sid;
  applyHumanLoadout(ship, opts);
  ship.invuln = Math.max(ship.invuln, SPAWN_INVULN + 1.5);
  world.ships.push(ship);
  return ship;
}

/** Spawn within ~220–360 of existing humans so the group stays on-screen. */
function findHumanClusterSpawn(
  world: WorldState,
  rng: Rng,
): { x: number; y: number } {
  const humans = world.ships.filter((s) => !s.isBot && (s.alive || s.sinking > 0));
  if (!humans.length) {
    return findClearWater(world.islands, world.ships, rng, 95, 280, null);
  }
  let cx = 0;
  let cy = 0;
  for (const h of humans) {
    cx += wrapDelta(h.x - humans[0]!.x, WORLD_SIZE);
    cy += wrapDelta(h.y - humans[0]!.y, WORLD_SIZE);
  }
  cx = wrapCoord(humans[0]!.x + cx / humans.length, WORLD_SIZE);
  cy = wrapCoord(humans[0]!.y + cy / humans.length, WORLD_SIZE);

  for (let tries = 0; tries < 40; tries++) {
    const ang = rng.range(0, Math.PI * 2);
    const dist = rng.range(200, 340);
    const x = wrapCoord(cx + Math.cos(ang) * dist, WORLD_SIZE);
    const y = wrapCoord(cy + Math.sin(ang) * dist, WORLD_SIZE);
    let ok = true;
    for (const isl of world.islands) {
      if (Math.hypot(wrapDelta(x - isl.x, WORLD_SIZE), wrapDelta(y - isl.y, WORLD_SIZE)) < isl.radius + 90) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (const s of humans) {
      if (Math.hypot(wrapDelta(x - s.x, WORLD_SIZE), wrapDelta(y - s.y, WORLD_SIZE)) < 140) {
        ok = false;
        break;
      }
    }
    if (ok) return { x, y };
  }
  const ang = rng.range(0, Math.PI * 2);
  return {
    x: wrapCoord(cx + Math.cos(ang) * 260, WORLD_SIZE),
    y: wrapCoord(cy + Math.sin(ang) * 260, WORLD_SIZE),
  };
}

export function removeHumanBySid(world: WorldState, sid: string): void {
  world.ships = world.ships.filter((s) => s.sid !== sid);
}

function applyHumanLoadout(ship: ShipState, opts: HumanSpawnOpts): void {
  const mods = resolveRunMeta(opts.upgrades, opts.armed);
  ship.cosmetics = { ...opts.cosmetics };
  ship.shopHullFlat = mods.hullFlat;
  ship.shopReloadMult = mods.reloadMult;
  ship.shopSpeedMult = mods.speedMult;
  ship.shopTorpBonus = mods.startTorps + (mods.spareTorps ? 1 : 0);
  ship.shopHomingLevel = mods.homingLevel;
  ship.shopIslandDodge = mods.islandDodge;
  ship.shopLootMagnet = mods.lootMagnet;
  ship.extraLives = mods.extraLives;
  ship.invuln = Math.max(ship.invuln, SPAWN_INVULN + mods.spawnShieldBonus);
  if (mods.headStartScore > 0 && ship.score < mods.headStartScore) {
    ship.score = mods.headStartScore;
    ship.level = 1 + Math.floor(ship.score / LEVEL_STEP);
  }
  if (mods.powderStart && ship.powderTimer <= 0) ship.powderTimer = 10.5;
  applyTierToShip(ship);
  ship.hull = ship.maxHull;
  ship.torpedoCharges = ship.torpedoMaxCharges;
}

/** Build upgrade/boost arrays for the loadout claim wire format. */
export function packLoadoutClaim(save: {
  equipped: EquippedCosmetics;
  upgrades: Record<MetaUpgradeId, number>;
  armedBoosts: BoostId[];
}): {
  cosmetics: EquippedCosmetics;
  upgrades: number[];
  boosts: number[];
} {
  return {
    cosmetics: { ...save.equipped },
    upgrades: META_UPGRADES.map((u) => save.upgrades[u.id] ?? 0),
    boosts: [
      save.armedBoosts.includes('double_coins') ? 1 : 0,
      save.armedBoosts.includes('extra_life') ? 1 : 0,
      save.armedBoosts.includes('powder_start') ? 1 : 0,
      save.armedBoosts.includes('spare_torps') ? 1 : 0,
    ],
  };
}

export function unpackLoadoutClaim(claim: {
  cosmetics: EquippedCosmetics;
  upgrades: number[];
  boosts: number[];
}): HumanSpawnOpts {
  const upgrades = emptyUpgradeLevels();
  META_UPGRADES.forEach((u, i) => {
    upgrades[u.id] = claim.upgrades[i] ?? 0;
  });
  const armed: BoostId[] = [];
  if (claim.boosts[0]) armed.push('double_coins');
  if (claim.boosts[1]) armed.push('extra_life');
  if (claim.boosts[2]) armed.push('powder_start');
  if (claim.boosts[3]) armed.push('spare_torps');
  return {
    name: 'Sailor',
    sid: '',
    cosmetics: claim.cosmetics,
    upgrades,
    armed,
  };
}
