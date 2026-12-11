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

/** /speed and /size multiplier limits (shared by the command bar, the sim, and the wire format). */
export const CMD_SPEED_MIN = 0.5;
export const CMD_SPEED_MAX = 5;
export const CMD_SIZE_MIN = 0.4;
export const CMD_SIZE_MAX = 3;
/** Multipliers are kept on a 0.05 grid so the wire stays a small integer and hull sprites stay cacheable. */
export const CMD_MULT_STEP = 0.05;

function snapMult(v: unknown, lo: number, hi: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  const c = Math.min(hi, Math.max(lo, n));
  return Number((Math.round(c / CMD_MULT_STEP) * CMD_MULT_STEP).toFixed(2));
}
/** Clamp + snap a /speed multiplier. Anything unusable becomes 1. */
export const clampCmdSpeed = (v: unknown): number => snapMult(v, CMD_SPEED_MIN, CMD_SPEED_MAX);
/** Clamp + snap a /size multiplier. Anything unusable becomes 1. */
export const clampCmdSize = (v: unknown): number => snapMult(v, CMD_SIZE_MIN, CMD_SIZE_MAX);
export const BOUNTY_MIN_SCORE = 70;
export const BOUNTY_BONUS = 150;

/** Seconds of visible spawn protection; ends early if the ship fires. */
export const SPAWN_INVULN = 4;
/** Keep spawns ~1.5 desktop screens from other ships (world units, wrap-aware). */
export const SPAWN_CLEAR_DIST = 1400;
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
/** Backup mirror of the save, used if the primary is missing or unreadable. */
export const COSMETICS_BACKUP_KEY = 'tr_cosmetics_v1_bak';
/** Last unreadable save blob, kept so a bad write never destroys it outright. */
export const COSMETICS_CORRUPT_KEY = 'tr_cosmetics_v1_corrupt';
