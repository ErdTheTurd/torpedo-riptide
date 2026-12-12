import { WORLD_SIZE } from '../game/constants';
import { pullLoot, syncEscorts, weatherFromCode } from '../game/commands';
import type { CalloutBanner, Escort, KrakenState, Mine, WeatherKind, Whirlpool } from '../game/types';
import { KRAKEN_RESPAWN } from '../game/kraken';
import { SHIP_CANNON_SHIFT, SHIP_FLAG_FLEET, SHIP_FLAG_FROZEN, SHIP_FLAG_MAGNET, windOverrideFromWire } from './protocol';
import { getDifficulty, type DifficultyId } from '../game/difficulty';
import { sampleCurrent, windSpeedFactor } from '../game/currents';
import { angleDiff, wrapCoord, wrapDelta } from '../game/math';
import { clampCmdSize, clampCmdSpeed } from '../game/constants';
import { computeStats } from '../game/shipStats';
import { clampTeam } from '../game/teams';
import type {
  Cannonball,
  InputState,
  Island,
  LootItem,
  RiptideCurrent,
  ShipState,
  SmokeCloud,
  Torpedo,
  WorldState,
} from '../game/types';
import { emptyInput } from '../game/types';
import { NET } from './config';
import {
  cosmeticsFromCodes,
  krakenFromWire,
  lootKindFromCode,
  pathFromCode,
  HOMING_SEARCHING,
  SHIP_FLAG_FRIENDLY,
  SHIP_FLAG_GHOST,
  SHIP_FLAG_ANGEL,
  SHIP_FLAG_GOD,
  SHIP_FLAG_ICBM_LOCKED,
  SHIP_TEAM_SHIFT,
  multFromWire,
  simEventsFromTuples,
  type BeaconTuple,
  type CannonTuple,
  type CurrentTuple,
  type EventTuple,
  type IslandTuple,
  type LootTuple,
  type RosterTuple,
  type ShipTuple,
  type SmokeTuple,
  type SnapshotMsg,
  type TorpedoTuple,
} from './protocol';

const FRAME_BUFFER = 4;
const EVENT_BUFFER = 96;

interface Frame {
  at: number;
  tick: number;
  ships: Map<number, ShipTuple>;
  cannons: CannonTuple[];
  torpedoes: TorpedoTuple[];
  smoke: SmokeTuple[];
}

interface Pose {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angVel: number;
  /** Remaining authoritative correction, bled in over a few frames instead of snapping at 15 Hz. */
  cx: number;
  cy: number;
  ca: number;
}

function newPose(x: number, y: number, vx: number, vy: number, angle: number): Pose {
  return { x, y, vx, vy, angle, angVel: 0, cx: 0, cy: 0, ca: 0 };
}

export interface RosterEntry {
  shipId: number;
  sid: string;
  name: string;
  isBot: boolean;
  colorSeed: number;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Client-side view of a multiplayer room. Holds recent host snapshots and
 * builds a display WorldState for the renderer with remote interp + local prediction.
 */
export class RemoteMirror {
  tick = 0;
  private readonly mySid: string;
  private frames: Frame[] = [];
  private roster = new Map<number, RosterEntry>();
  private loot = new Map<number, LootItem>();
  private islands: Island[] = [];
  private currents: RiptideCurrent[] = [];
  private beacons: BeaconTuple[] = [];
  private wind = { angle: -0.45, strength: 1 };
  private windOverride: number | undefined;
  private windTarget: number | undefined;
  private bountyShipId: number | null = null;
  private pred = new Map<number, Pose>();
  private events: EventTuple[] = [];
  private baseWorld: WorldState | null = null;

  constructor(mySid: string) {
    this.mySid = mySid;
  }

  hasSnapshot(): boolean {
    return this.frames.length > 0;
  }

  localShipId(): number | undefined {
    for (const r of this.roster.values()) if (r.sid === this.mySid) return r.shipId;
    return undefined;
  }

  localRoster(): RosterEntry | undefined {
    const id = this.localShipId();
    return id == null ? undefined : this.roster.get(id);
  }

  drainEvents(): EventTuple[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  getBeacons(): BeaconTuple[] {
    return this.beacons;
  }

  removeBySids(sids: ReadonlyArray<string>): void {
    if (!sids.length) return;
    const gone = new Set(sids);
    const drop = new Set<number>();
    for (const [id, r] of this.roster) {
      if (gone.has(r.sid)) {
        drop.add(id);
        this.roster.delete(id);
      }
    }
    if (!drop.size) return;
    for (const frame of this.frames) {
      for (const id of drop) frame.ships.delete(id);
    }
    for (const id of drop) this.pred.delete(id);
  }

  applySnapshot(msg: SnapshotMsg, now: number): void {
    if (msg.full) {
      this.islands = msg.full.islands.map(toIsland);
      this.currents = msg.full.currents.map(toCurrent);
      this.loot.clear();
      for (const l of msg.full.loot) this.loot.set(l[0], toLoot(l));
    }
    for (const l of msg.lo) this.loot.set(l[0], toLoot(l));
    if (msg.lr) {
      for (const id of msg.lr) this.loot.delete(id);
    }

    this.roster = new Map();
    for (const r of msg.r) this.roster.set(r[0], toRoster(r));

    const ships = new Map<number, ShipTuple>();
    for (const s of msg.sh) ships.set(s[0], s);

    this.frames.push({
      at: now,
      tick: msg.t,
      ships,
      cannons: msg.cb,
      torpedoes: msg.tp,
      smoke: msg.sm,
    });
    if (this.frames.length > FRAME_BUFFER) this.frames.shift();
    this.tick = msg.t;
    this.wind = { angle: msg.wind[0], strength: msg.wind[1] };
    // /wind calm, gale or a heading still swinging round: kept so a new host can carry on with it.
    const wo = windOverrideFromWire(msg.wo);
    this.windOverride = wo.strengthOverride;
    this.windTarget = wo.targetAngle;
    this.bountyShipId = msg.bounty >= 0 ? msg.bounty : null;
    if (msg.fb) this.beacons = msg.fb;
    this.applyWeather(msg.wx);
    this.mines = [];
    for (const t of msg.mn ?? []) {
      if (this.mines.length >= 32 || !Array.isArray(t) || t.length < 5 || !t.every((n) => Number.isFinite(n))) continue;
      this.mines.push({ id: t[0], ownerId: t[1], x: t[2], y: t[3], life: t[4] / 10 });
    }
    this.kraken = krakenFromWire(msg.kr, this.kraken, () => this.krId--);

    if (msg.ev.length) {
      this.events.push(...msg.ev);
      if (this.events.length > EVENT_BUFFER) this.events.splice(0, this.events.length - EVENT_BUFFER);
    }
    this.reconcilePrediction(ships);
  }

  private weather: WeatherKind = 'calm';
  private whirlpools: Whirlpool[] = [];
  private kraken: KrakenState | null = null;
  private krId = -500000;
  private callouts: CalloutBanner[] = [];
  private escorts: Escort[] = [];
  private mines: Mine[] = [];
  private escortIds = -1;

  private applyWeather(wx: number[] | undefined): void {
    if (!Array.isArray(wx) || wx.length === 0) {
      this.weather = 'calm';
      this.whirlpools = [];
      return;
    }
    this.weather = weatherFromCode(Number(wx[0]));
    const pools: Whirlpool[] = [];
    for (let i = 1; i + 3 < wx.length + 0 && pools.length < 6; i += 4) {
      const x = Number(wx[i]);
      const y = Number(wx[i + 1]);
      const r = Number(wx[i + 2]);
      const spin = Number(wx[i + 3]) < 0 ? -1 : 1;
      if (![x, y, r].every(Number.isFinite)) continue;
      pools.push({ id: 900000 + i, x, y, radius: Math.min(400, Math.max(40, r)), spin });
    }
    this.whirlpools = pools;
  }

  private reconcilePrediction(ships: Map<number, ShipTuple>): void {
    const mine = this.localShipId();
    for (const id of this.pred.keys()) if (!ships.has(id)) this.pred.delete(id);
    if (mine == null) return;
    const s = ships.get(mine);
    if (!s) return;
    const tx = s[1] + s[3] * NET.predictionLeadSec;
    const ty = s[2] + s[4] * NET.predictionLeadSec;
    const p = this.pred.get(mine);
    if (!p) {
      this.pred.set(mine, newPose(tx, ty, s[3], s[4], s[5]));
      return;
    }
    const ex = wrapDelta(tx - p.x, WORLD_SIZE);
    const ey = wrapDelta(ty - p.y, WORLD_SIZE);
    if (Math.hypot(ex, ey) > NET.predictionSnapPx) {
      p.x = tx;
      p.y = ty;
      p.vx = s[3];
      p.vy = s[4];
      p.angle = s[5];
      p.angVel = 0;
      p.cx = 0;
      p.cy = 0;
      p.ca = 0;
    } else {
      // Smooth correction: the error is applied over the next frames (see stepLocalPose).
      p.cx = ex;
      p.cy = ey;
      p.ca = angleDiff(p.angle, s[5]);
      p.vx += (s[3] - p.vx) * 0.35;
      p.vy += (s[4] - p.vy) * 0.35;
    }
  }

  /**
   * Display world for this render frame. Remote ships lerp 100ms behind;
   * the local ship follows a short prediction lead.
   */
  buildDisplay(now: number, dt: number, input: InputState): WorldState | null {
    if (!this.frames.length) return null;
    const latest = this.frames[this.frames.length - 1]!;
    const { a, b, f } = this.pickFrames(now - NET.interpDelayMs);
    const mine = this.localShipId();

    const ships: ShipState[] = [];
    for (const latestShip of latest.ships.values()) {
      const id = latestShip[0];
      const roster = this.roster.get(id);
      const sb = b.ships.get(id) ?? latestShip;
      const sa = a.ships.get(id);
      const isMine = id === mine;
      let x: number;
      let y: number;
      let vx: number;
      let vy: number;
      let angle: number;
      if (isMine) {
        let p = this.pred.get(id);
        if (!p) {
          p = newPose(latestShip[1], latestShip[2], latestShip[3], latestShip[4], latestShip[5]);
          this.pred.set(id, p);
        }
        stepLocalPose(p, input, dt, predictionModel(latestShip, roster), this.currents, this.wind);
        x = p.x;
        y = p.y;
        vx = p.vx;
        vy = p.vy;
        angle = p.angle;
      } else {
        // Wrap-aware lerp between bracket frames, then short velocity coast if we're past b.
        if (sa) {
          const dx = wrapDelta(sb[1] - sa[1], WORLD_SIZE);
          const dy = wrapDelta(sb[2] - sa[2], WORLD_SIZE);
          // A /tp jump is far bigger than a frame of sailing: show the new spot at once, do not slide across the sea.
          if (Math.hypot(dx, dy) > NET.predictionSnapPx) {
            x = sb[1];
            y = sb[2];
          } else {
            x = wrapCoord(sa[1] + dx * f, WORLD_SIZE);
            y = wrapCoord(sa[2] + dy * f, WORLD_SIZE);
          }
        } else {
          x = sb[1];
          y = sb[2];
        }
        vx = sb[3];
        vy = sb[4];
        angle = sa ? lerpAngle(sa[5], sb[5], f) : sb[5];
        // If the render clock is ahead of the newest frame, coast with velocity so remotes don't stutter.
        const ahead = Math.max(0, (now - NET.interpDelayMs - b.at) / 1000);
        if (ahead > 0 && ahead < 0.2) {
          x = wrapCoord(x + vx * ahead, WORLD_SIZE);
          y = wrapCoord(y + vy * ahead, WORLD_SIZE);
        }
      }
      ships.push(shipFromTuple(latestShip, roster, x, y, vx, vy, angle));
    }

    const cannons: Cannonball[] = latest.cannons.map(cannonFromTuple);
    // Snapshots land at 15 Hz; coast torpedoes along their heading so fast missiles move smoothly between them.
    const coast = Math.max(0, Math.min(0.1, (now - latest.at) / 1000));
    const torpedoes: Torpedo[] = latest.torpedoes.map((tp) => {
      const tor = torpedoFromTuple(tp);
      tor.x = wrapCoord(tor.x + tor.vx * coast, WORLD_SIZE);
      tor.y = wrapCoord(tor.y + tor.vy * coast, WORLD_SIZE);
      tor.wakePhase = (latest.tick + coast * 60) * 0.27 + tor.id;
      return tor;
    });
    const smokeClouds: SmokeCloud[] = latest.smoke.map(smokeFromTuple);

    const world = this.ensureBase();
    world.tick = latest.tick;
    world.time = latest.tick / 60;
    world.playerId = mine ?? -1;
    world.bountyShipId = this.bountyShipId;
    world.ships = ships;
    world.cannonballs = cannons;
    world.torpedoes = torpedoes;
    world.smokeClouds = smokeClouds;
    world.loot = [...this.loot.values()];
    world.islands = this.islands;
    world.currents = this.currents;
    world.wind = {
      angle: this.wind.angle,
      targetAngle: this.windTarget ?? this.wind.angle,
      strength: this.wind.strength,
      shiftTimer: 99,
      strengthOverride: this.windOverride,
      fast: this.windTarget === undefined ? undefined : 6,
    };
    world.particles = [];
    world.weather = this.weather;
    world.whirlpools = this.whirlpools;
    world.mines = this.mines;
    world.kraken = this.kraken;
    if (this.kraken && dt > 0) {
      this.kraken.stateT += dt;
      this.kraken.pull = Math.max(0, this.kraken.pull - dt);
      for (const sl of this.kraken.slams) sl.t += dt;
    }
    for (const c of this.callouts) c.timeLeft -= dt;
    this.callouts = this.callouts.filter((c) => c.timeLeft > 0);
    world.callouts = this.callouts;
    // Escorts and the loot magnet are rebuilt locally from ship flags so they move smoothly between snapshots.
    for (const s of ships) {
      if (s.cmdMagnet && s.alive && s.sinking === 0) pullLoot(world.loot, s, dt);
    }
    this.escorts = syncEscorts(this.escorts, ships, world, dt, () => this.escortIds--);
    world.escorts = this.escorts;
    world.events = simEventsFromTuples(this.drainEvents());
    for (const e of world.events) {
      if (e.type === 'kraken_rise' || (e.type === 'kraken_die' && e.value === 1)) {
        const rise = e.type === 'kraken_rise';
        this.callouts.push({
          id: this.krId--,
          title: rise ? 'The Kraken rises from the deep!' : 'The Kraken is slain!',
          subtitle: rise ? 'Follow the compass mark. Sink it for the hoard.' : 'Its hoard spills across the water',
          accent: rise ? 'rust' : 'mustard',
          timeLeft: rise ? 4.2 : 3.6,
          maxTime: rise ? 4.2 : 3.6,
        });
        if (this.callouts.length > 3) this.callouts.shift();
      }
      // Host auto-grants in-run upgrades/paths; the value carries which one, for the local toast.
      if (e.type === 'upgrade' && e.shipId != null && e.value) {
        world.upgradeNotices.push({ shipId: e.shipId, code: e.value });
        if (world.upgradeNotices.length > 12) world.upgradeNotices.shift();
      }
    }
    world.gameOver = false;
    const me = ships.find((s) => s.id === mine);
    if (me) {
      world.stats.score = me.score;
      world.stats.shipsSunk = me.kills;
      world.stats.bestStreak = me.bestStreak;
      world.stats.highestTier = me.tier;
      world.stats.path = me.path;
      world.stats.heldBounty = me.isBounty;
      if (!me.alive && me.sinking >= 1) world.gameOver = true;
    }
    return world;
  }

  /** Rebuild a host world from the last snapshot when this client inherits host. */
  buildHostWorld(seed: number, difficultyLabel: string, difficultyId: DifficultyId, coinMult: number): WorldState {
    const display = this.buildDisplay(performance.now(), 0, emptyInput());
    const world = display ?? this.ensureBase();
    const diff = getDifficulty(difficultyId);
    world.seed = seed;
    world.nextId = Math.max(1, ...world.ships.map((s) => s.id), ...world.loot.map((l) => l.id)) + 100;
    world.runMods.difficultyId = diff.id;
    world.runMods.difficultyLabel = difficultyLabel || diff.label;
    world.runMods.coinMult = coinMult;
    world.runMods.botHullMult = diff.hullMult;
    world.runMods.botDamageMult = diff.damageMult;
    world.runMods.botAimMult = diff.aimMult;
    world.runMods.botReactionMult = diff.reactionMult;
    world.runMods.botFireChargeMult = diff.fireChargeMult;
    world.runMods.botAggroMult = diff.aggroMult;
    world.runMods.botHuntPlayerBias = diff.huntPlayerBias;
    world.runMods.botPreyGraceMult = diff.preyGraceMult;
    world.runMods.botCount = diff.botCount;
    world.gameOver = false;
    // Clear ephemeral projectiles; host will re-sim cleanly from ship poses.
    world.cannonballs = [];
    world.torpedoes = [];
    world.smokeClouds = [];
    world.particles = [];
    world.events = [];
    world.callouts = [];
    // A new host keeps the Kraken cycle going: it only counts down while none is afloat.
    world.krakenTimer = KRAKEN_RESPAWN * 0.7;
    return structuredClone ? structuredClone(world) : JSON.parse(JSON.stringify(world));
  }

  private ensureBase(): WorldState {
    if (this.baseWorld) return this.baseWorld;
    this.baseWorld = {
      tick: 0,
      time: 0,
      seed: 1,
      worldSize: WORLD_SIZE,
      nextId: 1,
      playerId: -1,
      bountyShipId: null,
      ships: [],
      cannonballs: [],
      torpedoes: [],
      loot: [],
      islands: [],
      currents: [],
      smokeClouds: [],
      wind: { angle: -0.45, targetAngle: -0.45, strength: 1, shiftTimer: 26 },
      activeEvent: null,
      nextEventTimer: 99,
      particles: [],
      sinkFeed: [],
      callouts: [],
      events: [],
      pendingUpgradeFor: null,
      pendingUpgrades: [],
      pendingUpgradeOwed: 0,
      pendingPathChoiceFor: null,
      upgradeNotices: [],
      gameOver: false,
      stats: {
        timeAlive: 0,
        shipsSunk: 0,
        bestStreak: 0,
        lootCollected: 0,
        score: 0,
        highestTier: 0,
        path: 'none',
        heldBounty: false,
      },
      runMods: {
        lootMagnet: 0,
        coinMult: 1,
        doubleCoins: false,
        extraLives: 0,
        botSkillBoost: 0,
        botScoreBoost: 0,
        difficultyId: 'normal',
        difficultyLabel: 'Normal',
        botCount: 6,
        botHullMult: 1,
        botDamageMult: 1,
        botAimMult: 1,
        botReactionMult: 1,
        botFireChargeMult: 1,
        botAggroMult: 1,
        botHuntPlayerBias: 0,
        botPreyGraceMult: 1,
      },
    };
    return this.baseWorld;
  }

  private pickFrames(rt: number): { a: Frame; b: Frame; f: number } {
    const fr = this.frames;
    if (rt <= fr[0]!.at) return { a: fr[0]!, b: fr[0]!, f: 0 };
    for (let i = fr.length - 2; i >= 0; i--) {
      const a = fr[i]!;
      if (a.at <= rt) {
        const b = fr[i + 1]!;
        const span = b.at - a.at || 1;
        return { a, b, f: clamp((rt - a.at) / span, 0, 1) };
      }
    }
    const last = fr[fr.length - 1]!;
    return { a: last, b: last, f: 0 };
  }
}

interface PredictionModel {
  maxSpeed: number;
  accel: number;
  turnRate: number;
  speedMult: number;
}

/** Same movement stats the host uses (tier, path, god mode, smoke/brace), so prediction agrees with it. */
function predictionModel(t: ShipTuple, roster: RosterEntry | undefined): PredictionModel {
  const ship = shipFromTuple(t, roster, t[1], t[2], t[3], t[4], t[5]);
  const st = computeStats(ship);
  const flags = t[28] ?? 0;
  const smoke = (flags & 4) !== 0 ? 1.42 : 1;
  const brace = (flags & 8) !== 0 ? 1.15 : 1;
  return { maxSpeed: st.maxSpeed, accel: st.accel, turnRate: st.turnRate, speedMult: smoke * brace };
}

/** Mirrors stepSim ship movement (turn inertia, thrust, currents, keel damping, speed cap). */
function stepLocalPose(
  p: Pose,
  input: InputState,
  dt: number,
  m: PredictionModel,
  currents: RiptideCurrent[],
  wind: { angle: number; strength: number },
): void {
  if (dt <= 0) return;
  let turnCmd = clamp(input.turn, -1, 1);
  if (input.mouseSteer) {
    turnCmd = clamp(angleDiff(p.angle, Math.atan2(input.aimY - p.y, input.aimX - p.x)) * 2.2, -1, 1);
  }
  const speedMult = m.speedMult * windSpeedFactor(p.angle, { angle: wind.angle, targetAngle: wind.angle, strength: wind.strength, shiftTimer: 99 });
  p.angVel += (turnCmd * m.turnRate - p.angVel) * Math.min(1, dt * 7.5);
  p.angle += p.angVel * dt;

  const thrust = clamp(input.thrust, -0.35, 1);
  p.vx += Math.cos(p.angle) * thrust * m.accel * speedMult * dt;
  p.vy += Math.sin(p.angle) * thrust * m.accel * speedMult * dt;

  const cur = sampleCurrent(currents, p.x, p.y);
  if (cur.inCurrent) {
    p.vx += cur.vx * 1.45 * dt;
    p.vy += cur.vy * 1.45 * dt;
  }

  const fwdX = Math.cos(p.angle);
  const fwdY = Math.sin(p.angle);
  const fwd = (p.vx * fwdX + p.vy * fwdY) * Math.exp(-1.55 * dt);
  const side = (p.vx * -fwdY + p.vy * fwdX) * Math.exp(-3.4 * dt);
  p.vx = fwdX * fwd - fwdY * side;
  p.vy = fwdY * fwd + fwdX * side;

  const cap = m.maxSpeed * speedMult + (cur.inCurrent ? cur.strength * 0.78 : 0);
  const spd = Math.hypot(p.vx, p.vy);
  if (spd > cap) {
    p.vx = (p.vx / spd) * cap;
    p.vy = (p.vy / spd) * cap;
  }

  // Bleed in the latest authoritative correction (~120 ms time constant).
  const k = 1 - Math.exp(-dt * 8);
  const kx = p.cx * k;
  const ky = p.cy * k;
  const ka = p.ca * k;
  p.cx -= kx;
  p.cy -= ky;
  p.ca -= ka;
  p.x = wrapCoord(p.x + p.vx * dt + kx, WORLD_SIZE);
  p.y = wrapCoord(p.y + p.vy * dt + ky, WORLD_SIZE);
  p.angle += ka;
}

function shipFromTuple(
  t: ShipTuple,
  roster: RosterEntry | undefined,
  x: number,
  y: number,
  vx: number,
  vy: number,
  angle: number,
): ShipState {
  const flags = t[28] ?? 0;
  const ship: ShipState = {
    id: t[0],
    name: roster?.name ?? (t[15] ? 'Bot' : 'Sailor'),
    isBot: t[15] === 1,
    isEventGalleon: (flags & 32) !== 0,
    godMode: (flags & SHIP_FLAG_GOD) !== 0,
    friendly: (flags & SHIP_FLAG_FRIENDLY) !== 0,
    ghost: (flags & SHIP_FLAG_GHOST) !== 0,
    icbmLocked: (flags & SHIP_FLAG_ICBM_LOCKED) !== 0,
    angelMode: (flags & SHIP_FLAG_ANGEL) !== 0 && (flags & SHIP_FLAG_GOD) === 0,
    cmdSize: clampCmdSize(multFromWire(t[29])),
    cmdSpeed: clampCmdSpeed(multFromWire(t[30])),
    team: clampTeam((flags >> SHIP_TEAM_SHIFT) & 7),
    freezeTimer: (flags & SHIP_FLAG_FROZEN) !== 0 ? 1 : 0,
    fleetOn: (flags & SHIP_FLAG_FLEET) !== 0,
    cmdMagnet: (flags & SHIP_FLAG_MAGNET) !== 0,
    cannonOverride: ((flags >> SHIP_CANNON_SHIFT) & 31) || undefined,
    sid: roster?.sid || null,
    skill: 1,
    x,
    y,
    vx,
    vy,
    angle,
    angVel: 0,
    hull: t[6],
    maxHull: t[7],
    radius: 30,
    tier: t[10],
    path: pathFromCode(t[11]),
    score: t[8],
    level: t[9],
    lootCollected: 0,
    kills: t[17],
    streak: t[18],
    bestStreak: t[18],
    lastKillTime: -99,
    portReload: t[20] / 10,
    starReload: t[21] / 10,
    reloadMax: 1,
    portCharge: 0,
    starCharge: 0,
    torpedoCharges: t[19],
    torpedoMaxCharges: Math.max(3, t[19]),
    torpedoRegenTimer: 0,
    torpedoFireCd: 0,
    abilityCooldown: t[22] / 10,
    abilityMaxCooldown: 12.5,
    abilityActiveTimer: 0,
    chainShotReady: false,
    slowTimer: 0,
    stealthTimer: (flags & 4) !== 0 ? 0.5 : 0,
    braceTimer: (flags & 8) !== 0 ? 0.5 : 0,
    powderTimer: (flags & 16) !== 0 ? 0.5 : 0,
    ramCooldown: 0,
    hitFlash: 0,
    hitMarkerTimer: 0,
    hitMarkerHeavy: false,
    damageMarks: [],
    colorSeed: t[16],
    cosmetics: cosmeticsFromCodes(t[23], t[24], t[25], t[26], t[27]),
    sailFill: 0.45,
    heel: 0,
    bobPhase: 0,
    inCurrent: (flags & 2) !== 0,
    isBounty: (flags & 1) !== 0,
    invuln: t[14] / 10,
    bornAt: 0,
    alive: t[12] === 1,
    sinking: t[13] / 10,
    lastHitBy: null,
    upgrades: { reload: 0, hull: 0, speed: 0, torpedo: 0, cannon: 0, ability: 0 },
    aiTimer: 0,
    aiTargetId: null,
    aiState: 'loot',
    aiHoldSide: 'none',
    aiHoldTime: 0,
    aiDodgeTimer: 0,
    aiDodgeDir: 1,
    fireEmitTimer: 0,
    shopHullFlat: 0,
    shopReloadMult: 1,
    shopSpeedMult: 1,
    shopTorpBonus: 0,
  };
  // Same hull the host steps, including /size, so guests see (and collide with) the real ship.
  ship.radius = ship.isEventGalleon ? 54 : computeStats(ship).radius;
  return ship;
}

function cannonFromTuple(t: CannonTuple): Cannonball {
  return {
    id: t[0],
    ownerId: t[1],
    x: t[2],
    y: t[3],
    vx: t[4],
    vy: t[5],
    z: t[6],
    vz: 0,
    damage: 16,
    life: t[7] / 10,
    maxLife: Math.max(0.5, t[7] / 10),
    chainShot: (t[8] & 1) !== 0,
    charged: (t[8] & 2) !== 0,
  };
}

function torpedoFromTuple(t: TorpedoTuple): Torpedo {
  return {
    id: t[0],
    ownerId: t[1],
    x: t[2],
    y: t[3],
    vx: t[4],
    vy: t[5],
    angle: t[6],
    damage: 56,
    life: t[7] / 10,
    maxLife: Math.max(0.5, t[7] / 10),
    wakePhase: 0,
    ...(t[8] ? { homing: true, targetId: t[8] > HOMING_SEARCHING ? t[8] - 2 : null } : {}),
  };
}

function smokeFromTuple(t: SmokeTuple): SmokeCloud {
  return {
    id: t[0],
    ownerId: t[1],
    x: t[2],
    y: t[3],
    radius: t[4],
    life: t[5] / 10,
    maxLife: Math.max(0.5, t[5] / 10),
  };
}

function toLoot(t: LootTuple): LootItem {
  return {
    id: t[0],
    x: t[1],
    y: t[2],
    kind: lootKindFromCode(t[3]),
    value: t[4],
    bob: 0,
    alive: true,
  };
}

function toIsland(t: IslandTuple): Island {
  const verts: Array<{ a: number; r: number }> = [];
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    verts.push({ a, r: t[3] * (0.78 + ((t[4] + i * 17) % 34) / 100) });
  }
  return { id: t[0], x: t[1], y: t[2], radius: t[3], seed: t[4], verts };
}

function toCurrent(t: CurrentTuple): RiptideCurrent {
  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i + 1 < t[4].length; i += 2) {
    points.push({ x: t[4][i]!, y: t[4][i + 1]! });
  }
  return { id: t[0], width: t[1], strength: t[2], phase: t[3], points };
}

function toRoster(r: RosterTuple): RosterEntry {
  return {
    shipId: r[0],
    sid: r[1],
    name: r[2],
    isBot: r[3] === 1,
    colorSeed: r[4],
  };
}
