export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;

export const WORLD_SIZE = 4800;
export const WORLD_HALF = WORLD_SIZE / 2;

export const BOT_COUNT = 18;
export const LOOT_TARGET = 55;
export const ISLAND_COUNT = 22;

export const BASE_SHIP = {
  mass: 1,
  thrust: 140,
  maxSpeed: 165,
  turnRate: 1.85,
  drag: 0.985,
  lateralDrag: 0.94,
  radius: 18,
  hull: 100,
  gunsPerSide: 2,
  cannonDamage: 14,
  cannonSpeed: 380,
  cannonReload: 1.35,
  cannonRange: 420,
  torpedoDamage: 55,
  torpedoSpeed: 210,
  torpedoReload: 4.2,
  torpedoRange: 520,
};

export const TIER_THRESHOLDS = [0, 80, 200, 400, 700, 1100, 1600, 2300];

export const UPGRADE_EVERY_LEVELS = 2;

export const NICK_KEY = 'tr_nickname';
export const MUTE_KEY = 'tr_muted';
export const MOUSE_STEER_KEY = 'tr_mouse_steer';
