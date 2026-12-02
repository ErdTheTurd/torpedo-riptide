/** Player / bot / network inputs as a plain struct (future MP ready). */
export interface InputState {
  thrust: number; // -1..1 (forward/back)
  turn: number; // -1..1 (left/right)
  aimX: number; // world aim for mouse steering / display
  aimY: number;
  mouseSteer: boolean;
  firePort: boolean;
  fireStarboard: boolean;
  fireTorpedo: boolean;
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
    fireTorpedo: false,
  };
}

export type BotPersonality = 'trader' | 'hunter' | 'scavenger';

export type LootKind = 'barrel' | 'crate' | 'gold';

export type UpgradeKind = 'reload' | 'hull' | 'speed' | 'torpedo';

export interface Vec2 {
  x: number;
  y: number;
}

export interface ShipState {
  id: number;
  name: string;
  isBot: boolean;
  personality: BotPersonality | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number; // radians, 0 = +x
  heel: number;
  bob: number;
  sailFill: number;
  hull: number;
  maxHull: number;
  score: number;
  level: number;
  tier: number;
  radius: number;
  gunsPerSide: number;
  alive: boolean;
  sinking: number; // 0..1 progress when dying
  portReload: number;
  starReload: number;
  torpedoReload: number;
  upgrades: Record<UpgradeKind, number>;
  kills: number;
  lootCollected: number;
  spawnTime: number;
  invuln: number;
  colorIndex: number;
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
  life: number;
  damage: number;
  alive: boolean;
}

export interface Torpedo {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  angle: number;
  speed: number;
  life: number;
  damage: number;
  alive: boolean;
  wakePhase: number;
}

export interface Loot {
  id: number;
  kind: LootKind;
  x: number;
  y: number;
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
  variant: number;
}

export interface Particle {
  id: number;
  kind: 'splash' | 'smoke' | 'splinter' | 'bubble' | 'foam' | 'muzzle';
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  angle: number;
}

export interface WakePoint {
  x: number;
  y: number;
  age: number;
  width: number;
}

export interface GameStats {
  timeAlive: number;
  shipsSunk: number;
  lootCollected: number;
  score: number;
}

export interface SimEvent {
  type:
    | 'cannon_fire'
    | 'torpedo_fire'
    | 'hit'
    | 'sink'
    | 'loot'
    | 'splash'
    | 'upgrade_offer'
    | 'level_up';
  x: number;
  y: number;
  shipId?: number;
  side?: 'port' | 'starboard';
  value?: number;
  upgrades?: UpgradeKind[];
}

/** Fully serializable world snapshot for future host-auth MP. */
export interface WorldState {
  tick: number;
  time: number;
  seed: number;
  ships: ShipState[];
  cannonballs: Cannonball[];
  torpedoes: Torpedo[];
  loot: Loot[];
  islands: Island[];
  particles: Particle[];
  events: SimEvent[];
  pendingUpgradeFor: number | null;
  pendingUpgrades: UpgradeKind[];
  playerId: number;
  gameOver: boolean;
  stats: GameStats;
}
