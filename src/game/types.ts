export type BotPersonality =
  | 'raider'
  | 'skirmisher'
  | 'ironram'
  | 'scavenger'
  | 'hunter'
  | 'bountyhunter';

export type ShipPath = 'none' | 'gunner' | 'runner' | 'ironclad';

/** A random in-run upgrade or ship line granted automatically to a human ship. */
export interface UpgradeNotice {
  shipId: number;
  /** 1..6 = in-run upgrade (ALL order), 11..13 = ship path (gunner, runner, ironclad). */
  code: number;
}

export type UpgradeKind =
  | 'reload'
  | 'hull'
  | 'speed'
  | 'torpedo'
  | 'cannon'
  | 'ability';

export type LootKind = 'gold' | 'repair' | 'powder' | 'torpedo';

export type MapEventKind = 'galleon' | 'whirlpool' | 'fog';

export interface InputState {
  thrust: number; // -0.4..1
  turn: number; // -1..1
  aimX: number;
  aimY: number;
  mouseSteer: boolean;
  firePort: boolean;
  fireStarboard: boolean;
  holdPort: boolean;
  holdStarboard: boolean;
  fireTorpedo: boolean;
  useAbility: boolean;
}

export function emptyInput(): InputState {
  return {
    thrust: 0,
    turn: 0,
    aimX: 0,
    aimY: 0,
    mouseSteer: false,
    firePort: false,
    fireStarboard: false,
    holdPort: false,
    holdStarboard: false,
    fireTorpedo: false,
    useAbility: false,
  };
}

export interface DamageMark {
  lx: number;
  ly: number;
  rot: number;
  size: number;
  scorch: boolean;
}

export interface ShipState {
  id: number;
  name: string;
  isBot: boolean;
  /** Online human session id; null for bots and offline solo. */
  sid?: string | null;
  isEventGalleon?: boolean;
  /** /god-mode cheat: invincible, fast, heavy guns. Local toggle; host-authoritative online. */
  godMode?: boolean;
  /** /angel: middle tier between regular sailing and /god-mode. Tougher, faster, harder-hitting, but still sinkable. */
  angelMode?: boolean;
  /** Sim bookkeeping: the /angel hull and torpedo bonuses are currently baked into maxHull / torpedoMaxCharges. */
  angelApplied?: boolean;
  /** Seconds since this ship last took damage (drives /angel regeneration; absent = long ago). */
  sinceHit?: number;
  /** Lobby team (0 or absent = Solo). Humans on the same non-Solo team are teammates. */
  team?: number;
  /** /friendly: this ship's weapons, rams, homing and ICBMs spare its teammates. */
  friendly?: boolean;
  /** /ghost: a phantom hull. Bots and heat seekers ignore it; it sails through islands and other ships. */
  ghost?: boolean;
  /** /speed multiplier on top speed and acceleration (absent = 1). Clamped to CMD_SPEED_MIN..CMD_SPEED_MAX. */
  cmdSpeed?: number;
  /** /size multiplier on the hull radius (absent = 1). Clamped to CMD_SIZE_MIN..CMD_SIZE_MAX. */
  cmdSize?: number;
  /** God-mode ICBM chart lock: the ship id this ship currently has locked, or null. Set by the owner's tab. */
  icbmLockId?: number | null;
  /** Bought ICBM uses: this ship may use the ICBM chart without /god-mode. Set by the owner's tab (online: sent in an input flag). */
  icbmPermit?: boolean;
  /** Something has an ICBM lock on this ship (a chart lock or a missile in flight). Recomputed by the sim each tick. */
  icbmLocked?: boolean;
  personality?: BotPersonality;
  skill?: number; // 0.35..1.0 bot skill weight
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angVel: number;
  hull: number;
  maxHull: number;
  radius: number;
  tier: number; // 0..3
  path: ShipPath;
  score: number;
  level: number;
  lootCollected: number;
  kills: number;
  streak: number;
  bestStreak: number;
  lastKillTime: number;
  portReload: number;
  starReload: number;
  reloadMax: number;
  portCharge: number; // 0..1 while holding
  starCharge: number; // 0..1 while holding
  torpedoCharges: number;
  torpedoMaxCharges: number;
  torpedoRegenTimer: number;
  torpedoFireCd: number;
  abilityCooldown: number;
  abilityMaxCooldown: number;
  abilityActiveTimer: number;
  chainShotReady: boolean;
  slowTimer: number; // from enemy chain shot
  stealthTimer: number; // from smoke screen
  braceTimer: number; // from ironclad brace
  powderTimer: number; // from powder keg loot buff
  ramCooldown: number;
  hitFlash: number; // 0..1 brief impact flash
  hitMarkerTimer: number; // brief hit X indicator on target
  hitMarkerHeavy: boolean;
  damageMarks: DamageMark[];
  colorSeed: number;
  /** Visual-only cosmetics loadout (hull/sails/flag/trail/figurehead ids). */
  cosmetics: {
    hull: string | null;
    sails: string | null;
    flag: string | null;
    trail: string | null;
    figurehead: string | null;
  };
  sailFill: number; // 0..1 visual billow
  heel: number; // -1..1 visual lean
  bobPhase: number;
  inCurrent: boolean;
  isBounty: boolean;
  invuln: number;
  /** World time when this ship entered the sea. */
  bornAt: number;
  alive: boolean;
  sinking: number; // 0 alive, >0..1 sinking progress
  lastHitBy: number | null;
  upgrades: Record<UpgradeKind, number>;
  aiTimer: number;
  aiTargetId: number | null;
  aiState: 'loot' | 'fight' | 'flee' | 'event' | 'roam';
  aiHoldSide: 'none' | 'port' | 'starboard';
  aiHoldTime: number;
  aiDodgeTimer: number;
  aiDodgeDir: number;
  fireEmitTimer: number;
  /** Flat hull from shop upgrades (player only). */
  shopHullFlat: number;
  /** Reload multiplier from shop (<1 = faster). */
  shopReloadMult: number;
  /** Speed multiplier from shop. */
  shopSpeedMult: number;
  /** Extra torpedo max charges from shop upgrades/boosts. */
  shopTorpBonus: number;
  /** Per-ship loot magnet radius (online humans). */
  shopLootMagnet?: number;
  /** Per-ship extra lives remaining (online humans). */
  extraLives?: number;
  /** Shop Heat-Seeking Torpedoes level (0/undefined = straight). Humans only. */
  shopHomingLevel?: number;
  /** Shop Island-Dodging Torpedoes owned: this ship's torpedoes steer around islands. */
  shopIslandDodge?: boolean;
  /** /freeze: seconds left frozen in place (no throttle, turning or firing). */
  freezeTimer?: number;
  /** world.time at which /nuke, /mines and /swap may be used again (stops spamming). */
  nukeReadyAt?: number;
  mineReadyAt?: number;
  swapReadyAt?: number;
  /** /magnet: pull nearby loot into the hull. */
  cmdMagnet?: boolean;
  /** /fleet: three mini escort ships sail in formation and fire with this ship. */
  fleetOn?: boolean;
  /** /cannon: cannonballs per broadside (1..20); undefined = ship default. */
  cannonOverride?: number;
  /** What last damaged this ship: 1 broadside, 2 torpedo, 3 ram, 4 other. Rides on the sink event so Match Challenges can tell kills apart. */
  lastHitWeapon?: number;
}

/** One telegraphed tentacle slam: a ripple at (x, y) that strikes when t passes the warning time. */
export interface KrakenSlam {
  id: number;
  x: number;
  y: number;
  /** Seconds since the ripple appeared. */
  t: number;
  struck: boolean;
}

/** The Kraken sea monster boss: state 0 rising, 1 active, 2 sinking. */
export interface KrakenState {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  radius: number;
  state: 0 | 1 | 2;
  /** Seconds in the current state. */
  stateT: number;
  /** Seconds left of the ink-spray whirlpool pull (0 = idle). */
  pull: number;
  atkTimer: number;
  inkTimer: number;
  heading: number;
  lastHitBy: number | null;
  slams: KrakenSlam[];
}

export type WeatherKind = 'calm' | 'storm' | 'whirlpool';

/** /weather whirlpool: a swirling vortex that slings ships and curves shots. */
export interface Whirlpool {
  id: number;
  x: number;
  y: number;
  radius: number;
  /** +1 clockwise on screen, -1 the other way. */
  spin: number;
}

/** /fleet escort: a mini ally ship holding a wing slot beside its owner. */
export interface Escort {
  id: number;
  ownerId: number;
  slot: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  bob: number;
}

export interface Cannonball {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  z: number;
  vz: number;
  damage: number;
  life: number;
  maxLife: number;
  chainShot: boolean;
  charged: boolean;
}

export interface Torpedo {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  damage: number;
  life: number;
  maxLife: number;
  wakePhase: number;
  /** Heat seeker (god mode or shop Heat-Seeking Torpedoes): steers onto the nearest living enemy ship. */
  homing?: boolean;
  /** Ship id this missile is locked on (null/undefined = searching). */
  /** Max turn rate in rad/s (absent = god-mode strength). */
  homingTurn?: number;
  /** Lock range in world units (absent = god-mode range). */
  homingRange?: number;
  targetId?: number | null;
  /** Island-dodging torpedo (shooter had /god-mode or the shop upgrade at launch): steers around islands. Host-side only. */
  avoid?: boolean;
  /** Launch heading, the line an unguided island-dodger returns to after skirting an island. */
  baseAngle?: number;
  /** Island currently being skirted and the side chosen (-1/+1), kept so the arc never flips. */
  avoidId?: number;
  avoidSide?: number;
  /** Heading chosen last tick while skirting, kept while it still clears (hysteresis). */
  avoidWant?: number;
  /** Seconds left to remember the skirted island after it stops being a threat. */
  avoidHold?: number;
}

export interface LootItem {
  id: number;
  x: number;
  y: number;
  kind: LootKind;
  value: number;
  bob: number;
  alive: boolean;
}

export interface Island {
  id: number;
  x: number;
  y: number;
  radius: number;
  seed: number;
  verts: Array<{ a: number; r: number }>;
}

export interface RiptideCurrent {
  id: number;
  points: Array<{ x: number; y: number }>;
  width: number;
  strength: number;
  phase: number;
}

export interface WindState {
  angle: number;
  targetAngle: number;
  strength: number;
  shiftTimer: number;
  /** /wind: seconds of quick easing toward targetAngle left after a command. */
  fast?: number;
  /** /wind calm or gale: holds the strength here instead of the usual 1x (absent = automatic). */
  strengthOverride?: number;
}

export interface MapEvent {
  id: number;
  kind: MapEventKind;
  x: number;
  y: number;
  radius: number;
  timeLeft: number;
  maxTime: number;
  galleonShipId: number | null;
  title: string;
  subtitle: string;
}

export interface SmokeCloud {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  kind:
    | 'splash'
    | 'smoke'
    | 'bubble'
    | 'splinter'
    | 'foam'
    | 'muzzle'
    | 'spark'
    | 'ring'
    | 'ember'
    | 'plume'
    | 'debris'
    | 'swirl'
    | 'droplet';
  angle: number;
  color?: string;
}

export interface SinkFeedEntry {
  id: number;
  text: string;
  isBounty: boolean;
  isPlayer: boolean;
  time: number;
}

export interface CalloutBanner {
  id: number;
  title: string;
  subtitle?: string;
  accent: 'mustard' | 'rust' | 'teal';
  timeLeft: number;
  maxTime: number;
}

export interface SimEvent {
  type:
    | 'cannon_fire'
    | 'torpedo_fire'
    | 'hit'
    | 'splash'
    | 'loot'
    | 'sink'
    | 'upgrade'
    | 'ability'
    | 'ram'
    | 'event_start'
    | 'bounty'
    | 'nuke_launch'
    | 'nuke_blast'
    | 'teleport'
    | 'mine_blast'
    | 'kraken_rise'
    | 'kraken_hit'
    | 'kraken_slam'
    | 'kraken_ink'
    | 'kraken_die';
  x: number;
  y: number;
  shipId?: number;
  attackerId?: number;
  side?: 'port' | 'starboard';
  value?: number;
  heavy?: boolean;
  label?: string;
  ability?: ShipPath;
}

export interface GameStats {
  timeAlive: number;
  shipsSunk: number;
  bestStreak: number;
  lootCollected: number;
  score: number;
  highestTier: number;
  path: ShipPath;
  /** True if the player held the #1 bounty at any point this run. */
  heldBounty: boolean;
}

/** God-mode ICBM in flight. The host sim owns it; clients only see its launch and blast events. */
export interface Nuke {
  id: number;
  ownerId: number;
  targetId: number;
  /** Seconds until impact. */
  timer: number;
  /** The launch event has been emitted by a sim step. */
  announced?: boolean;
  /** Last known target position (the blast lands here if the target is already gone). */
  x: number;
  y: number;
  /** /nuke volley: seconds to wait before this warhead is announced (the strike ripples outward). */
  delay?: number;
  /** Part of a /nuke volley (softer camera shake per blast). */
  volley?: boolean;
}

/** /mines: a floating keg-mine. The host sim owns it; clients get it in snapshots and draw it. */
export interface Mine {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  /** Seconds left before it sinks away on its own. */
  life: number;
}

export interface WorldState {
  tick: number;
  time: number;
  seed: number;
  worldSize: number;
  nextId: number;
  playerId: number;
  bountyShipId: number | null;
  ships: ShipState[];
  cannonballs: Cannonball[];
  torpedoes: Torpedo[];
  loot: LootItem[];
  islands: Island[];
  currents: RiptideCurrent[];
  smokeClouds: SmokeCloud[];
  wind: WindState;
  activeEvent: MapEvent | null;
  nextEventTimer: number;
  particles: Particle[];
  sinkFeed: SinkFeedEntry[];
  callouts: CalloutBanner[];
  events: SimEvent[];
  /** Events raised by slash commands between ticks (teleport rings); stepSim moves them into events so its reset cannot wipe them. */
  queuedEvents?: SimEvent[];
  /** God-mode ICBMs in flight (host / offline sim only). */
  nukes?: Nuke[];
  /** /mines keg-mines afloat (host / offline sim own them; clients mirror them). */
  mines?: Mine[];
  /** /weather state (absent = calm). */
  weather?: WeatherKind;
  whirlpools?: Whirlpool[];
  /** /fleet escort ships. */
  escorts?: Escort[];
  /** The Kraken boss (null/absent = none afloat). */
  kraken?: KrakenState | null;
  /** Seconds until the Kraken surfaces by itself (absent = this world never spawns one). */
  krakenTimer?: number;
  pendingUpgradeFor: number | null;
  pendingUpgrades: UpgradeKind[];
  pendingUpgradeOwed: number;
  pendingPathChoiceFor: number | null;
  /** Auto-granted in-run upgrades/paths for humans, shown as a brief toast by the HUD. */
  upgradeNotices: UpgradeNotice[];
  gameOver: boolean;
  /** Host-authoritative online match: auto-pick in-run upgrades/paths for all humans. */
  online?: boolean;
  stats: GameStats;
  /** Per-run shop mods (permanent upgrades + armed boosts) + difficulty. */
  runMods: {
    lootMagnet: number;
    coinMult: number;
    doubleCoins: boolean;
    extraLives: number;
    botSkillBoost: number;
    botScoreBoost: number;
    difficultyId: string;
    difficultyLabel: string;
    botCount: number;
    botHullMult: number;
    botDamageMult: number;
    botAimMult: number;
    botReactionMult: number;
    botFireChargeMult: number;
    botAggroMult: number;
    botHuntPlayerBias: number;
    botPreyGraceMult: number;
  };
}
