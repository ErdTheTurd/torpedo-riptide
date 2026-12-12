import { COSMETIC_CATALOG, type EquippedCosmetics } from '../game/cosmetics';
import type { DifficultyId } from '../game/difficulty';
import { clampTeam } from '../game/teams';
import type {
  WindState,
  Mine,
  Cannonball,
  Island,
  KrakenSlam,
  KrakenState,
  LootItem,
  LootKind,
  RiptideCurrent,
  ShipPath,
  ShipState,
  SimEvent,
  SmokeCloud,
  Torpedo,
  UpgradeKind,
} from '../game/types';

/*
 * Compact wire format. Arrays instead of objects keep snapshots small;
 * positions are rounded to 0.1 world units and angles to 0.01 rad.
 */

export type ShipTuple = [
  id: number,
  x: number,
  y: number,
  vx: number,
  vy: number,
  angle: number,
  hull: number,
  maxHull: number,
  score: number,
  level: number,
  tier: number,
  path: number,
  alive: number,
  sinkingTenths: number,
  invulnTenths: number,
  isBot: number,
  colorSeed: number,
  kills: number,
  streak: number,
  torps: number,
  portReloadTenths: number,
  starReloadTenths: number,
  abilityCdTenths: number,
  cosHull: number,
  cosSails: number,
  cosFlag: number,
  cosTrail: number,
  cosFigure: number,
  flags: number, // bit0 bounty, bit1 inCurrent, bit2 stealth, bit3 brace, bit4 powder, bit5 eventGalleon, bit6 godMode, bit7 friendly, bits8-10 team, bit11 ghost, bit12 icbmLocked, bit13 angelMode
  /** /size multiplier x20 (absent = 1x). Only sent when it is not 1x, so stock ships stay the same size on the wire. */
  sizeX20?: number,
  /** /speed multiplier x20 (absent = 1x). Only sent when it is not 1x. */
  speedX20?: number,
];

export type RosterTuple = [shipId: number, sid: string, name: string, isBot: number, colorSeed: number];
export type CannonTuple = [id: number, ownerId: number, x: number, y: number, vx: number, vy: number, z: number, lifeTenths: number, flags: number];
/** homing (optional): absent = plain torpedo, 1 = god-mode heat seeker still searching, n >= 2 = locked on ship id n - 2. */
export type TorpedoTuple = [id: number, ownerId: number, x: number, y: number, vx: number, vy: number, angle: number, lifeTenths: number, homing?: number];

/** Homing code for a heat seeker that has not locked anything yet. */
export const HOMING_SEARCHING = 1;
export type LootTuple = [id: number, x: number, y: number, kind: number, value: number];
export type SmokeTuple = [id: number, ownerId: number, x: number, y: number, radius: number, lifeTenths: number];
export type IslandTuple = [id: number, x: number, y: number, radius: number, seed: number];
export type CurrentTuple = [id: number, width: number, strength: number, phase: number, points: number[]];
export type BeaconTuple = [shipId: number, x: number, y: number, score: number];
export type MineTuple = [id: number, ownerId: number, x: number, y: number, lifeTenths: number];
export type EventTuple =
  | [kind: number, x: number, y: number, shipId: number]
  | [kind: number, x: number, y: number, shipId: number, attackerId: number]
  | [kind: number, x: number, y: number, shipId: number, attackerId: number, value: number];

export const INPUT_FLAG_GOD = 8;
export const INPUT_FLAG_FRIENDLY = 16;
export const INPUT_FLAG_GHOST = 32;
export const INPUT_FLAG_ANGEL = 64;
/** Bought ICBM uses: this player may launch ICBMs and hold an ICBM lock without /god-mode (bit 7; bit 6 is /angel). */
export const INPUT_FLAG_ICBM = 128;
export const SHIP_FLAG_GOD = 64;
export const SHIP_FLAG_FRIENDLY = 128;
/** /ghost phantom hull (bits 8..10 are the team). */
export const SHIP_FLAG_GHOST = 2048;
/** Some ship holds an ICBM lock on this one, or a missile is already flying at it. */
export const SHIP_FLAG_ICBM_LOCKED = 4096;
/** /angel middle-tier mode (bit 13, free between icbmLocked and the bit-20 command flags). */
export const SHIP_FLAG_ANGEL = 8192;
/** Lobby team (0..4) rides in ship flag bits 8..10. */
export const SHIP_TEAM_SHIFT = 8;
/** /freeze, /fleet and /magnet ride in high ship flag bits; /cannon count (0 = default) in bits 23..27. */
export const SHIP_FLAG_FROZEN = 1 << 20;
export const SHIP_FLAG_FLEET = 1 << 21;
export const SHIP_FLAG_MAGNET = 1 << 22;
export const SHIP_CANNON_SHIFT = 23;

export const EVENT_KIND = {
  cannon_fire: 0,
  torpedo_fire: 1,
  hit: 2,
  splash: 3,
  loot: 4,
  sink: 5,
  upgrade: 6,
  ability: 7,
  ram: 8,
  event_start: 9,
  bounty: 10,
  nuke_launch: 11,
  nuke_blast: 12,
  teleport: 13,
  kraken_rise: 14,
  kraken_hit: 15,
  kraken_slam: 16,
  kraken_ink: 17,
  kraken_die: 18,
  mine_blast: 19,
} as const;

export interface SnapshotMsg {
  t: number;
  h: string;
  sh: ShipTuple[];
  r: RosterTuple[];
  cb: CannonTuple[];
  tp: TorpedoTuple[];
  lo: LootTuple[];
  /** Loot ids picked up since the previous snapshot. */
  lr?: number[];
  sm: SmokeTuple[];
  ev: EventTuple[];
  wind: [angle: number, strength: number];
  bounty: number;
  /** Low-rate far-ship centroids for edge arrows. */
  fb?: BeaconTuple[];
  /** /weather: [weatherCode, then x, y, radius, spin per whirlpool]. Absent = calm. */
  wx?: number[];
  /** /mines: keg-mines afloat, [id, ownerId, x, y, lifeTenths]. Absent = none. */
  mn?: MineTuple[];
  /** /wind overrides: [strength override (0 = automatic), target heading angle]. Absent = automatic strength, heading settled. */
  wo?: [strengthOverride: number, targetAngle: number];
  /**
   * The Kraken: [x, y, hp, maxHp, state, stateTenths, pullTenths, then (x, y, tHundredths, struck) per live slam].
   * Absent = no Kraken afloat.
   */
  kr?: number[];
  full?: {
    islands: IslandTuple[];
    currents: CurrentTuple[];
    loot: LootTuple[];
  };
}

/** Wind state a snapshot cannot show from angle and strength alone: a /wind calm or gale hold, or a heading still swinging round. */
export function windOverrideToWire(w: WindState): [number, number] | undefined {
  const swinging = Math.abs(Math.atan2(Math.sin(w.targetAngle - w.angle), Math.cos(w.targetAngle - w.angle))) > 0.03;
  if (w.strengthOverride === undefined && !swinging) return undefined;
  return [w.strengthOverride === undefined ? 0 : Math.round(w.strengthOverride * 100) / 100, Math.round(w.targetAngle * 100) / 100];
}

export function windOverrideFromWire(wo: unknown): { strengthOverride?: number; targetAngle?: number } {
  if (!Array.isArray(wo) || wo.length < 2 || !Number.isFinite(wo[0]) || !Number.isFinite(wo[1])) return {};
  const o = wo[0] as number;
  return { strengthOverride: o > 0 ? Math.min(4, o) : undefined, targetAngle: wo[1] as number };
}

export function krakenToWire(k: KrakenState): number[] {
  const out = [Math.round(k.x * 10) / 10, Math.round(k.y * 10) / 10, Math.round(k.hp), k.maxHp, k.state, Math.round(k.stateT * 10), Math.round(k.pull * 10)];
  for (const s of k.slams.slice(0, 3)) out.push(Math.round(s.x * 10) / 10, Math.round(s.y * 10) / 10, Math.round(s.t * 100), s.struck ? 1 : 0);
  return out;
}

export function krakenFromWire(kr: number[] | undefined, prev: KrakenState | null, ids: () => number): KrakenState | null {
  if (!Array.isArray(kr) || kr.length < 7 || !kr.slice(0, 7).every(Number.isFinite)) return null;
  const slams: KrakenSlam[] = [];
  for (let i = 7; i + 3 < kr.length + 0 && slams.length < 3; i += 4) {
    const [x, y, t, struck] = [kr[i]!, kr[i + 1]!, kr[i + 2]!, kr[i + 3]!];
    if (![x, y, t].every(Number.isFinite)) continue;
    const old = prev?.slams.find((s) => Math.hypot(s.x - x, s.y - y) < 2);
    slams.push({ id: old?.id ?? ids(), x, y, t: t / 100, struck: struck === 1 });
  }
  const state = kr[4] === 2 ? 2 : kr[4] === 0 ? 0 : 1;
  return {
    x: kr[0]!,
    y: kr[1]!,
    hp: kr[2]!,
    maxHp: Math.max(1, kr[3]!),
    radius: 92,
    state,
    stateT: kr[5]! / 10,
    pull: kr[6]! / 10,
    atkTimer: 0,
    inkTimer: 0,
    heading: prev?.heading ?? 0,
    lastHitBy: null,
    slams,
  };
}

export interface InputMsg {
  s: string;
  th: number;
  tu: number;
  ax: number;
  ay: number;
  /** bit0 mouseSteer, bit1 holdPort, bit2 holdStar, bit3 godMode (local /god-mode toggle), bit4 friendly (/friendly), bit5 ghost (/ghost), bit6 angel (/angel), bit7 icbmPermit (bought ICBM uses) */
  fl: number;
  /** /size multiplier x20 (absent = 1x). The host clamps it. */
  sz?: number;
  /** /speed multiplier x20 (absent = 1x). The host clamps it. */
  sp?: number;
  /** Ship id this player has locked in the ICBM chart (absent = no lock). The host only honors it while god mode is on or the player has bought ICBM uses. */
  lk?: number;
}

export type ActionKind =
  | 'firePort'
  | 'fireStar'
  | 'torp'
  | 'ability'
  | 'start'
  | 'loadout'
  | 'upgrade'
  | 'path'
  | 'nuke'
  | 'cmd';

export interface ActionMsg {
  s: string;
  a: ActionKind;
  /** loadout: equipped cosmetic ids + upgrade levels + armed boost flags */
  l?: (string | null)[];
  u?: number[];
  b?: number[];
  /** upgrade/path choice payload; for 'nuke' it is the target ship id */
  k?: string;
}

export type MatchPhase = 'lobby' | 'playing';

export interface LobbyMsg {
  h: string;
  phase: MatchPhase;
  startsAt: number;
  /** Host difficulty id — sets bot difficulty and room coin multiplier. */
  diff: DifficultyId;
  coinMult: number;
  seed?: number;
}

export interface PresenceMeta {
  sid: string;
  name: string;
  joinedAt: number;
  /** Tab has been in the background past the handoff delay; visible peers win host election. */
  hid?: boolean;
  /** Lobby team picked by this player: 0 = Solo, 1..4 = a team. Humans only; no other data. */
  tm?: number;
}

/** First claim per sid wins for the room (kept on every peer for host migration). */
export interface LoadoutClaim {
  cosmetics: EquippedCosmetics;
  /** Meta upgrade levels in META_UPGRADES order. */
  upgrades: number[];
  /** Armed boost flags: double_coins, extra_life, powder_start, spare_torps. */
  boosts: number[];
}

const PATHS: ShipPath[] = ['none', 'gunner', 'runner', 'ironclad'];
const LOOT_KINDS: LootKind[] = ['gold', 'repair', 'powder', 'torpedo'];
const UPGRADES: UpgradeKind[] = ['reload', 'hull', 'speed', 'torpedo', 'cannon', 'ability'];

/** Index 0 = unequipped; 1..n follow catalog order so hosts and clients agree. */
const COSMETIC_IDS: (string | null)[] = [null, ...COSMETIC_CATALOG.map((c) => c.id)];

const cosCode = (id: string | null | undefined): number => {
  if (!id) return 0;
  const i = COSMETIC_IDS.indexOf(id);
  return i < 0 ? 0 : i;
};

export const cosFromCode = (code: number): string | null => {
  return COSMETIC_IDS[code | 0] ?? null;
};

export function pathCode(p: ShipPath): number {
  const i = PATHS.indexOf(p);
  return i < 0 ? 0 : i;
}

export function pathFromCode(code: number): ShipPath {
  return PATHS[code | 0] ?? 'none';
}

export function lootKindCode(k: LootKind): number {
  const i = LOOT_KINDS.indexOf(k);
  return i < 0 ? 0 : i;
}

export function lootKindFromCode(code: number): LootKind {
  return LOOT_KINDS[code | 0] ?? 'gold';
}

export function upgradeFromCode(code: number): UpgradeKind {
  return UPGRADES[code | 0] ?? 'hull';
}

export function upgradeCode(k: UpgradeKind): number {
  const i = UPGRADES.indexOf(k);
  return i < 0 ? 0 : i;
}

const q1 = (v: number): number => Math.round(v * 10) / 10;
const q2 = (v: number): number => Math.round(v * 100) / 100;
const q0 = (v: number): number => Math.round(v);
const tenths = (sec: number): number => Math.max(0, Math.min(255, Math.round(sec * 10)));

export function shipTuple(s: ShipState): ShipTuple {
  let flags = 0;
  if (s.isBounty) flags |= 1;
  if (s.inCurrent) flags |= 2;
  if (s.stealthTimer > 0) flags |= 4;
  if (s.braceTimer > 0) flags |= 8;
  if (s.powderTimer > 0) flags |= 16;
  if (s.isEventGalleon) flags |= 32;
  if (s.godMode) flags |= SHIP_FLAG_GOD;
  if (s.friendly) flags |= SHIP_FLAG_FRIENDLY;
  if (s.ghost) flags |= SHIP_FLAG_GHOST;
  if (s.icbmLocked) flags |= SHIP_FLAG_ICBM_LOCKED;
  if (s.angelMode && !s.godMode) flags |= SHIP_FLAG_ANGEL;
  flags |= (clampTeam(s.team) & 7) << SHIP_TEAM_SHIFT;
  if ((s.freezeTimer ?? 0) > 0) flags |= SHIP_FLAG_FROZEN;
  if (s.fleetOn) flags |= SHIP_FLAG_FLEET;
  if (s.cmdMagnet) flags |= SHIP_FLAG_MAGNET;
  if (s.cannonOverride) flags |= (Math.min(31, s.cannonOverride | 0) & 31) << SHIP_CANNON_SHIFT;
  const tuple: ShipTuple = [
    s.id,
    q1(s.x),
    q1(s.y),
    q1(s.vx),
    q1(s.vy),
    q2(s.angle),
    Math.round(s.hull),
    Math.round(s.maxHull),
    Math.round(s.score),
    s.level | 0,
    s.tier | 0,
    pathCode(s.path),
    s.alive ? 1 : 0,
    tenths(s.sinking),
    tenths(s.invuln),
    s.isBot ? 1 : 0,
    s.colorSeed | 0,
    s.kills | 0,
    s.streak | 0,
    s.torpedoCharges | 0,
    tenths(s.portReload),
    tenths(s.starReload),
    tenths(s.abilityCooldown),
    cosCode(s.cosmetics.hull),
    cosCode(s.cosmetics.sails),
    cosCode(s.cosmetics.flag),
    cosCode(s.cosmetics.trail),
    cosCode(s.cosmetics.figurehead),
    flags,
  ];
  const sz = multToWire(s.cmdSize);
  const sp = multToWire(s.cmdSpeed);
  if (sz !== 20 || sp !== 20) tuple.push(sz, sp);
  return tuple;
}

/** A /size or /speed multiplier on the wire: x20, so the 0.05 steps are whole numbers. 20 = stock. */
export function multToWire(v: number | undefined): number {
  return v === undefined || !Number.isFinite(v) ? 20 : Math.max(1, Math.min(127, Math.round(v * 20)));
}

export function multFromWire(w: number | undefined): number {
  return w === undefined || !Number.isFinite(w) ? 1 : w / 20;
}

export function rosterTuple(s: ShipState): RosterTuple {
  return [s.id, s.sid ?? '', s.name, s.isBot ? 1 : 0, s.colorSeed | 0];
}

export function cannonTuple(c: Cannonball): CannonTuple {
  let flags = 0;
  if (c.chainShot) flags |= 1;
  if (c.charged) flags |= 2;
  return [c.id, c.ownerId, q1(c.x), q1(c.y), q1(c.vx), q1(c.vy), q1(c.z), tenths(c.life), flags];
}

export function torpedoTuple(t: Torpedo): TorpedoTuple {
  const base: TorpedoTuple = [t.id, t.ownerId, q1(t.x), q1(t.y), q1(t.vx), q1(t.vy), q2(t.angle), tenths(t.life)];
  // Only god-mode heat seekers carry the extra field, so plain torpedoes stay the same size on the wire.
  if (t.homing) base.push(t.targetId != null ? t.targetId + 2 : HOMING_SEARCHING);
  return base;
}

export function lootTuple(l: LootItem): LootTuple {
  return [l.id, q1(l.x), q1(l.y), lootKindCode(l.kind), Math.round(l.value)];
}

export function smokeTuple(s: SmokeCloud): SmokeTuple {
  return [s.id, s.ownerId, q1(s.x), q1(s.y), q1(s.radius), tenths(s.life)];
}

export function mineTuple(m: Mine): MineTuple {
  return [m.id, m.ownerId, q1(m.x), q1(m.y), Math.max(0, Math.round(m.life * 10))];
}

export function islandTuple(i: Island): IslandTuple {
  return [i.id, q1(i.x), q1(i.y), q1(i.radius), i.seed | 0];
}

export function currentTuple(c: RiptideCurrent): CurrentTuple {
  const points: number[] = [];
  for (const p of c.points) {
    points.push(q0(p.x), q0(p.y));
  }
  return [c.id, q1(c.width), q1(c.strength), q2(c.phase), points];
}

export function beaconTuple(s: ShipState): BeaconTuple {
  return [s.id, q0(s.x), q0(s.y), q0(s.score)];
}

export function eventTuples(events: SimEvent[]): EventTuple[] {
  const out: EventTuple[] = [];
  for (const e of events) {
    const kind = EVENT_KIND[e.type as keyof typeof EVENT_KIND];
    if (kind == null) continue;
    const shipId = e.shipId ?? 0;
    const attacker = e.attackerId ?? 0;
    if (e.type === 'hit' || e.type === 'sink' || e.type === 'ram' || e.type === 'upgrade' || e.type === 'nuke_blast' || e.type === 'nuke_launch' || e.type === 'kraken_hit' || e.type === 'kraken_die') {
      out.push([kind, q1(e.x), q1(e.y), shipId, attacker, e.value ?? 0]);
    } else if (e.type === 'teleport') {
      // /tp and /swap: the arrival ring rides as value 1 (departure 0), so guests can tell the two rings apart.
      out.push([kind, q1(e.x), q1(e.y), shipId, attacker, e.heavy ? 1 : 0]);
    } else {
      out.push([kind, q1(e.x), q1(e.y), shipId, attacker]);
    }
  }
  return out;
}

const EVENT_TYPES: SimEvent['type'][] = [
  'cannon_fire',
  'torpedo_fire',
  'hit',
  'splash',
  'loot',
  'sink',
  'upgrade',
  'ability',
  'ram',
  'event_start',
  'bounty',
  'nuke_launch',
  'nuke_blast',
  'teleport',
  'kraken_rise',
  'kraken_hit',
  'kraken_slam',
  'kraken_ink',
  'kraken_die',
  'mine_blast',
];

export function simEventsFromTuples(tuples: EventTuple[]): SimEvent[] {
  const out: SimEvent[] = [];
  for (const t of tuples) {
    const type = EVENT_TYPES[t[0] | 0];
    if (!type) continue;
    const ev: SimEvent = {
      type,
      x: t[1],
      y: t[2],
      shipId: t[3] || undefined,
      attackerId: t[4] || undefined,
      value: t[5],
    };
    // Older hosts sent teleport tuples without the value slot; those stay departures.
    if (type === 'teleport') ev.heavy = t[5] === 1;
    out.push(ev);
  }
  return out;
}

export function cosmeticsFromCodes(
  hull: number,
  sails: number,
  flag: number,
  trail: number,
  figure: number,
): EquippedCosmetics {
  return {
    hull: cosFromCode(hull),
    sails: cosFromCode(sails),
    flag: cosFromCode(flag),
    trail: cosFromCode(trail),
    figurehead: cosFromCode(figure),
  };
}
