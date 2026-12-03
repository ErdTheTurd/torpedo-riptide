import { BOT_COUNT } from '../game/constants';

/** Public, browser-safe Supabase project. Shared across ERD games — namespace every channel. */
export const SUPABASE_URL = 'https://qhiddojozadcdafzaptx.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_CLr8K1b9RJwGGDkqMtnQYg__fYYarZa';

/** Channel namespace for this game only. Never touch another game's prefix. */
export const CHANNEL_PREFIX = 'torpedo:';
/**
 * FFA room pool. Includes a protocol version segment so old tabs cannot host new clients.
 * Shape: torpedo:room:ffa:v1:<n>
 */
export const ROOM_CHANNEL_PREFIX = `${CHANNEL_PREFIX}room:ffa:v1:`;

export const ROOM_CAPACITY = 12;
export const ROOM_POOL_SIZE = 40;
export const JOIN_TIMEOUT_MS = 6000;
/** Wall-clock lobby length. Host owns the absolute start timestamp. */
export const LOBBY_MS = 60_000;
/** How often the host rebroadcasts lobby state. */
export const LOBBY_REBROADCAST_MS = 1000;

export const MODE_KEY = 'tr_play_mode_v1';
export type PlayMode = 'online' | 'offline';

export const NET = {
  /** Host sends a snapshot every N simulation ticks (60 / 4 = 15 Hz). */
  ticksPerSnapshot: 4,
  /** Full loot / island resync for late joiners. */
  fullResyncMs: 15_000,
  /** Remote ships are drawn this far behind the newest snapshot. */
  interpDelayMs: 100,
  /** Extrapolate the authoritative local pose by this lead for prediction. */
  predictionLeadSec: 0.1,
  /** Snap prediction when error exceeds this (world units). */
  predictionSnapPx: 220,
  /** Input resend while steering/firing changes; heartbeat while idle. */
  inputMinIntervalMs: 66,
  inputHeartbeatMs: 250,
  /** A remote input older than this is treated as idle, not as a departure. */
  inputStaleMs: 5000,
  /** Hidden tab: after this long, the peer advertises hidden so a visible peer can take host. */
  hiddenHandoffMs: 5000,
  /** Hidden tab: after this long, leave the room and rejoin the same room when visible. */
  hiddenGraceMs: 30_000,
  /** Largest simulation catch-up per pump call (background timers run at ~1 Hz). */
  maxCatchUpSec: 1.5,
  /** Far-ship arrow beacons on every Nth snapshot. */
  beaconEvery: 4,
  /** Interest radius around each human for projectiles and loot. */
  aoiRadius: 1100,
} as const;

/** Bots make room for humans: lone player sees a full field; a packed room keeps a few bots. */
export function botTargetFor(humans: number, difficultyBotCount = BOT_COUNT): number {
  return Math.max(6, difficultyBotCount - humans * 2);
}
