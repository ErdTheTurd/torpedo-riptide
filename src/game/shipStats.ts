import { BASE_SHIP, clampCmdSize, clampCmdSpeed, TIER_THRESHOLDS } from './constants';
import type { ShipPath, ShipState, UpgradeKind } from './types';

export interface DerivedShipStats {
  maxHull: number;
  radius: number;
  maxSpeed: number;
  accel: number;
  turnRate: number;
  cannonCount: number;
  cannonDamage: number;
  cannonReload: number;
  cannonSpeed: number;
  cannonRange: number;
  torpedoDamage: number;
  torpedoMaxCharges: number;
  torpedoRegen: number;
  torpedoSpeed: number;
  ramDamageMult: number;
  ramSelfMult: number;
  abilityCooldown: number;
}

export function tierForScore(score: number): number {
  let t = 0;
  for (let i = 1; i < TIER_THRESHOLDS.length; i++) {
    if (score >= TIER_THRESHOLDS[i]!) t = i;
  }
  return t;
}

export function mastsForTier(tier: number, path: ShipPath = 'none'): number {
  if (tier <= 0) return 1;
  if (path === 'runner') return tier >= 3 ? 2 : 1;
  if (tier === 1) return 2;
  return 3;
}

export function shipClassTitle(tier: number, path: ShipPath, isEventGalleon?: boolean): string {
  if (isEventGalleon) return 'Treasure Galleon';
  if (tier <= 0 || path === 'none') return 'Sloop';
  const names: Record<Exclude<ShipPath, 'none'>, [string, string, string]> = {
    gunner: ['Brigantine', 'Frigate', "Man-o'-War"],
    runner: ['Cutter', 'Corsair', 'Riptide Dart'],
    ironclad: ['Ram Barge', 'Dreadhull', 'Leviathan'],
  };
  return names[path][Math.min(2, tier - 1)]!;
}

/** /god-mode tuning: enough to dominate any difficulty, offline or online. */
export const GOD = {
  speed: 1.55,
  accel: 2.2,
  turn: 1.6,
  cannonDamage: 8,
  cannonReload: 0.2,
  range: 1.35,
  torpedoDamage: 6,
  torpedoRegen: 0.4,
  torpedoFireCd: 0.14,
  /** Heat-seeker tuning for god-mode torpedoes. */
  homingRange: 1500,
  homingTurn: 6.5,
  homingLife: 4.2,
} as const;

/**
 * /angel tuning: clearly stronger than regular sailing, clearly short of /god-mode.
 * Hull and damage reduction plus regeneration make an Angel tough, never invincible.
 */
export const ANGEL = {
  hull: 2.2,
  damageTaken: 0.65,
  /** Passive hull repair, fraction of max hull per second, while recently hit. */
  regenCombat: 0.08,
  /** Faster repair once out of combat. */
  regenCalm: 0.1,
  /** Seconds without taking damage before the faster out-of-combat repair kicks in. */
  calmAfter: 4,
  speed: 1.3,
  accel: 1.35,
  turn: 1.3,
  /** Reload times are divided by this (1.5x faster cannons and torpedoes). */
  reload: 1.5,
  damage: 1.6,
  torpedoBonus: 2,
  /** Gentle heat-seeking: shop level ~2 curve, far short of god mode's 6.5 rad/s. */
  homingTurn: 1.8,
  homingRange: 900,
} as const;

/** True when /angel applies to this ship (/god-mode wins if both are somehow set). */
export function isAngel(ship: ShipState): boolean {
  return !!ship.angelMode && !ship.godMode;
}

export function computeStats(ship: ShipState): DerivedShipStats {
  const t = ship.tier;
  const u = ship.upgrades;
  const p = ship.path;

  let hullMult = 1;
  let speedMult = 1;
  let turnMult = 1;
  let radiusMult = 1;
  let cannonBonus = 0;
  let cannonDmgMult = 1;
  let cannonReloadMult = 1;
  let torpChargesBonus = 0;
  let torpDmgMult = 1;
  let torpRegenMult = 1;
  let torpSpeedMult = 1;
  let ramDamageMult = 1;
  let ramSelfMult = 1;
  let abilityBaseCd = 13;

  if (p === 'gunner') {
    hullMult = 1.08;
    speedMult = 0.96;
    cannonBonus = t >= 2 ? 2 : 1;
    cannonDmgMult = 1.18;
    cannonReloadMult = 0.88;
    abilityBaseCd = 11.5;
  } else if (p === 'runner') {
    hullMult = 0.86;
    speedMult = 1.18;
    turnMult = 1.18;
    radiusMult = 0.88;
    torpChargesBonus = t >= 2 ? 2 : 1;
    torpDmgMult = 1.12;
    torpRegenMult = 0.74;
    torpSpeedMult = 1.16;
    abilityBaseCd = 12.5;
  } else if (p === 'ironclad') {
    hullMult = 1.38;
    speedMult = 0.89;
    turnMult = 0.92;
    radiusMult = 1.09;
    ramDamageMult = 1.6;
    ramSelfMult = 0.52;
    abilityBaseCd = 13.5;
  }

  const shopHull = ship.shopHullFlat || 0;
  const shopReload = ship.shopReloadMult > 0 ? ship.shopReloadMult : 1;
  const shopSpeed = ship.shopSpeedMult > 0 ? ship.shopSpeedMult : 1;
  const maxHull = Math.round((BASE_SHIP.maxHull + shopHull + t * 48 + u.hull * 26) * hullMult);
  const radius = (BASE_SHIP.radius + t * 5.2) * radiusMult;
  const maxSpeed = (BASE_SHIP.speed - t * 6 + u.speed * 16) * speedMult * shopSpeed;
  const accel = (BASE_SHIP.accel + u.speed * 26) * speedMult * shopSpeed;
  const turnRate = (BASE_SHIP.turnRate - t * 0.14 + u.speed * 0.14) * turnMult;
  const cannonCount = Math.min(6, 2 + Math.floor(t * 0.9) + Math.floor(u.cannon * 0.5) + cannonBonus);
  const cannonDamage = (BASE_SHIP.cannonDamage + t * 3 + u.cannon * 3.5) * cannonDmgMult;
  const cannonReload = Math.max(
    0.48,
    BASE_SHIP.cannonReload * cannonReloadMult * shopReload * Math.pow(0.9, u.reload),
  );
  const cannonSpeed = BASE_SHIP.cannonSpeed + t * 24 + u.cannon * 18;
  const cannonRange = BASE_SHIP.cannonRange + t * 42 + u.cannon * 26;

  const torpedoMaxCharges =
    BASE_SHIP.torpedoMaxCharges + (ship.shopTorpBonus || 0) + torpChargesBonus + Math.floor(u.torpedo / 2);
  const torpedoRegen = Math.max(
    1.8,
    BASE_SHIP.torpedoRegen * torpRegenMult * shopReload * Math.pow(0.88, u.torpedo + u.reload * 0.5),
  );
  const torpedoDamage = (BASE_SHIP.torpedoDamage + t * 14 + u.torpedo * 12) * torpDmgMult;
  const torpedoSpeed = (BASE_SHIP.torpedoSpeed + u.torpedo * 24) * torpSpeedMult;
  const abilityCooldown = Math.max(5.5, abilityBaseCd * Math.pow(0.87, u.ability));

  if (isAngel(ship)) {
    return withCommandMods(ship, {
      maxHull: Math.round(maxHull * ANGEL.hull),
      radius,
      maxSpeed: maxSpeed * ANGEL.speed,
      accel: accel * ANGEL.accel,
      turnRate: turnRate * ANGEL.turn,
      cannonCount,
      cannonDamage: cannonDamage * ANGEL.damage,
      cannonReload: Math.max(0.3, cannonReload / ANGEL.reload),
      cannonSpeed,
      cannonRange,
      torpedoDamage: torpedoDamage * ANGEL.damage,
      torpedoMaxCharges: torpedoMaxCharges + ANGEL.torpedoBonus,
      torpedoRegen: Math.max(1.2, torpedoRegen / ANGEL.reload),
      torpedoSpeed,
      ramDamageMult,
      ramSelfMult,
      abilityCooldown,
    });
  }

  if (ship.godMode) {
    return withCommandMods(ship, {
      maxHull,
      radius,
      maxSpeed: maxSpeed * GOD.speed,
      accel: accel * GOD.accel,
      turnRate: turnRate * GOD.turn,
      cannonCount: 6,
      cannonDamage: cannonDamage * GOD.cannonDamage,
      cannonReload: GOD.cannonReload,
      cannonSpeed: cannonSpeed * 1.25,
      cannonRange: cannonRange * GOD.range,
      torpedoDamage: torpedoDamage * GOD.torpedoDamage,
      torpedoMaxCharges,
      torpedoRegen: GOD.torpedoRegen,
      torpedoSpeed: torpedoSpeed * 1.3,
      ramDamageMult: ramDamageMult * 4,
      ramSelfMult: 0,
      abilityCooldown: Math.min(abilityCooldown, 3),
    });
  }

  return withCommandMods(ship, {
    maxHull,
    radius,
    maxSpeed,
    accel,
    turnRate,
    cannonCount,
    cannonDamage,
    cannonReload,
    cannonSpeed,
    cannonRange,
    torpedoDamage,
    torpedoMaxCharges,
    torpedoRegen,
    torpedoSpeed,
    ramDamageMult,
    ramSelfMult,
    abilityCooldown,
  });
}

/** Top-speed multiplier /god-mode already bakes in, so /speed can be capped on the combined total. */
const GOD_SPEED_TOTAL = GOD.speed;

/** Combined speed beyond this multiple of a stock ship is softened so the helm stays playable. */
const SPEED_SOFT_CAP = 5;

/**
 * /speed and /size: scale top speed, acceleration and (gently) turning, and the hull radius.
 * With /god-mode the combined multiplier is soft-capped, so 5x never turns into an unplayable 7.7x.
 */
function withCommandMods(ship: ShipState, st: DerivedShipStats): DerivedShipStats {
  const sizeM = ship.cmdSize === undefined ? 1 : clampCmdSize(ship.cmdSize);
  const speedM = ship.cmdSpeed === undefined ? 1 : clampCmdSpeed(ship.cmdSpeed);
  if (sizeM === 1 && speedM === 1) return st;
  const g = ship.godMode ? GOD_SPEED_TOTAL : isAngel(ship) ? ANGEL.speed : 1;
  const raw = speedM * g;
  const total = raw <= SPEED_SOFT_CAP ? raw : SPEED_SOFT_CAP + (raw - SPEED_SOFT_CAP) * 0.3;
  const f = total / g;
  return {
    ...st,
    radius: st.radius * sizeM,
    maxSpeed: st.maxSpeed * f,
    accel: st.accel * f,
    turnRate: st.turnRate * Math.pow(Math.max(1, f), 0.4),
  };
}

/**
 * Bakes the /angel hull (+120%) and +2 torpedo bonuses into the ship's stored values when the mode
 * turns on, and takes them back out when it turns off. Hull keeps its current fraction, so toggling
 * never heals or hurts. Safe to call every tick.
 */
export function syncAngelBonuses(ship: ShipState): void {
  if (ship.godMode && ship.angelMode) ship.angelMode = false;
  const want = isAngel(ship);
  const have = !!ship.angelApplied;
  if (want === have) return;
  const stats = computeStats(ship);
  if (!ship.isEventGalleon) {
    const ratio = ship.maxHull > 0 ? ship.hull / ship.maxHull : 1;
    ship.maxHull = stats.maxHull;
    ship.hull = Math.min(ship.maxHull, Math.max(ship.hull > 0 ? 1 : 0, ship.maxHull * ratio));
  }
  ship.torpedoMaxCharges = stats.torpedoMaxCharges;
  if (want) ship.torpedoCharges = Math.min(ship.torpedoMaxCharges, ship.torpedoCharges + ANGEL.torpedoBonus);
  else ship.torpedoCharges = Math.min(ship.torpedoMaxCharges, ship.torpedoCharges);
  ship.angelApplied = want;
  if (!want) ship.sinceHit = undefined;
}

export function applyTierToShip(ship: ShipState): void {
  const newTier = ship.isEventGalleon ? 3 : tierForScore(ship.score);
  const stats = computeStats({ ...ship, tier: newTier });
  const ratio = ship.maxHull > 0 ? ship.hull / ship.maxHull : 1;
  ship.tier = newTier;
  ship.maxHull = ship.isEventGalleon ? 540 : stats.maxHull;
  ship.hull = Math.min(ship.maxHull, Math.max(ship.hull, Math.round(ship.maxHull * ratio) + 12));
  ship.radius = ship.isEventGalleon ? 54 : stats.radius;
  ship.torpedoMaxCharges = stats.torpedoMaxCharges;
  ship.torpedoCharges = Math.min(ship.torpedoMaxCharges, ship.torpedoCharges);
  ship.abilityMaxCooldown = stats.abilityCooldown;
}

export const UPGRADE_LABELS: Record<UpgradeKind, string> = {
  reload: 'Faster Reload',
  hull: 'More Hull',
  speed: 'More Speed',
  torpedo: 'Better Torpedoes',
  cannon: 'Better Cannons',
  ability: 'Faster Ability',
};

export const UPGRADE_BLURBS: Record<UpgradeKind, string> = {
  reload: 'Cannons and torpedoes reload faster',
  hull: 'More max hull and a small repair',
  speed: 'Higher top speed and turn rate',
  torpedo: 'Stronger torpedoes and more charges',
  cannon: 'More range and damage',
  ability: 'Shorter ability cooldown',
};

export interface PathInfo {
  id: Exclude<ShipPath, 'none'>;
  name: string;
  tagline: string;
  abilityName: string;
  abilityBlurb: string;
  traits: string;
}

export const PATH_INFOS: PathInfo[] = [
  {
    id: 'gunner',
    name: 'Gunner',
    tagline: 'Brigantine → Frigate → Man-o’-War',
    abilityName: 'Chain Shot',
    abilityBlurb: 'Next broadside slows the target by 45%.',
    traits: 'More guns, faster reload, stronger broadsides',
  },
  {
    id: 'runner',
    name: 'Runner',
    tagline: 'Cutter → Corsair → Riptide Dart',
    abilityName: 'Smoke Screen',
    abilityBlurb: 'Drop smoke and get a short speed boost.',
    traits: 'Faster ship, more torpedoes, quicker regen',
  },
  {
    id: 'ironclad',
    name: 'Ironclad',
    tagline: 'Ram Barge → Dreadhull → Leviathan',
    abilityName: 'Brace & Ram',
    abilityBlurb: 'Take 55% less damage and deal harder rams.',
    traits: 'Tankier hull, stronger bow ram',
  },
];

export const ABILITY_NAMES: Record<ShipPath, string> = {
  none: 'Ability',
  gunner: 'Chain Shot',
  runner: 'Smoke Screen',
  ironclad: 'Brace',
};
