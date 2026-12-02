import { BASE_SHIP, TIER_THRESHOLDS } from './constants';
import type { ShipState, UpgradeKind } from './types';

export function tierFromScore(score: number): number {
  let t = 0;
  for (let i = 0; i < TIER_THRESHOLDS.length; i++) {
    if (score >= TIER_THRESHOLDS[i]!) t = i;
  }
  return t;
}

export function levelFromScore(score: number): number {
  return Math.floor(score / 40) + 1;
}

export function applyTierToShip(ship: ShipState): void {
  const tier = tierFromScore(ship.score);
  ship.tier = tier;
  ship.level = levelFromScore(ship.score);
  ship.radius = BASE_SHIP.radius * (1 + tier * 0.14);
  ship.gunsPerSide = Math.min(5, BASE_SHIP.gunsPerSide + Math.floor(tier / 1.5));
  const hullBonus = ship.upgrades.hull * 28;
  ship.maxHull = BASE_SHIP.hull * (1 + tier * 0.22) + hullBonus;
  if (ship.hull > ship.maxHull) ship.hull = ship.maxHull;
}

export function thrustFor(ship: ShipState): number {
  return BASE_SHIP.thrust * (1 + ship.tier * 0.06) * (1 + ship.upgrades.speed * 0.12);
}

export function maxSpeedFor(ship: ShipState): number {
  return BASE_SHIP.maxSpeed * (1 + ship.tier * 0.05) * (1 + ship.upgrades.speed * 0.1);
}

export function turnRateFor(ship: ShipState): number {
  // Bigger ships turn a bit slower, speed upgrades help a little.
  return (BASE_SHIP.turnRate * (1 - ship.tier * 0.04) * (1 + ship.upgrades.speed * 0.05)) / (1 + ship.radius / 80);
}

export function cannonReloadFor(ship: ShipState): number {
  return BASE_SHIP.cannonReload * (1 - ship.upgrades.reload * 0.12);
}

export function torpedoReloadFor(ship: ShipState): number {
  return BASE_SHIP.torpedoReload * (1 - ship.upgrades.torpedo * 0.12) * (1 - ship.upgrades.reload * 0.05);
}

export function cannonDamageFor(ship: ShipState): number {
  return BASE_SHIP.cannonDamage * (1 + ship.tier * 0.1);
}

export function torpedoDamageFor(ship: ShipState): number {
  return BASE_SHIP.torpedoDamage * (1 + ship.tier * 0.08) * (1 + ship.upgrades.torpedo * 0.15);
}

export function emptyUpgrades(): Record<UpgradeKind, number> {
  return { reload: 0, hull: 0, speed: 0, torpedo: 0 };
}

export const UPGRADE_LABELS: Record<UpgradeKind, string> = {
  reload: 'Faster Reload',
  hull: 'Stouter Hull',
  speed: 'Canvas & Keel',
  torpedo: 'Torpedo Works',
};

export const UPGRADE_BLURBS: Record<UpgradeKind, string> = {
  reload: 'Cannons & tubes cool quicker.',
  hull: 'More planks, more bruises you can take.',
  speed: 'Cut through chop a little cleaner.',
  torpedo: 'Heavier warheads, quicker tubes.',
};
