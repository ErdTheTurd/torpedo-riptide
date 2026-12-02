import { BASE_SHIP, TIER_THRESHOLDS } from './constants';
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

  return {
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
  };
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
