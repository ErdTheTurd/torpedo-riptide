export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;

export const WORLD_SIZE = 3400;
export const BOT_COUNT = 12;
export const LOOT_TARGET = 78;
export const ISLAND_COUNT = 14;
export const CURRENT_COUNT = 6;

export const BASE_SHIP = {
  maxHull: 120,
  radius: 30,
  speed: 192,
  accel: 300,
  turnRate: 2.3,
  drag: 1.55,
  cannonReload: 1.35,
  cannonDamage: 16,
  cannonSpeed: 495,
  cannonRange: 440,
  torpedoMaxCharges: 3,
  torpedoRegen: 5.2,
  torpedoFireCd: 0.55,
  torpedoDamage: 56,
  torpedoSpeed: 390,
  torpedoLife: 3.1,
};

export const CHARGE_TIME = 0.82;
export const BOUNTY_MIN_SCORE = 70;
export const BOUNTY_BONUS = 150;

/** Seconds of visible spawn protection; ends early if the ship fires. */
export const SPAWN_INVULN = 4;
/** Keep spawns ~1.5 desktop screens from other ships (world units, wrap-aware). */
export const SPAWN_CLEAR_DIST = 1500;
export const FIRST_SAIL_KEY = 'tr_first_sail_v1';
export const PARTICLE_CAP_HIGH = 120;
export const PARTICLE_CAP_LOW = 64;

export const TIER_THRESHOLDS = [0, 110, 290, 560];
export const LEVEL_STEP = 68;

export const NICK_KEY = 'tr_nickname_v1';
export const MUTE_KEY = 'tr_muted_v1';
export const MOUSE_STEER_KEY = 'tr_mouse_steer_v1';
export const TUTORIAL_KEY = 'tr_tut_done_v1';
/** Coins, owned & equipped cosmetics — local only, no accounts. */
export const COSMETICS_KEY = 'tr_cosmetics_v1';
