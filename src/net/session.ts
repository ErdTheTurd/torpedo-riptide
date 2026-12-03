import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { WORLD_SIZE } from '../game/constants';
import type { DifficultyId } from '../game/difficulty';
import { wrapDelta } from '../game/math';
import type { InputState, WorldState } from '../game/types';
import { emptyInput } from '../game/types';
import {
  JOIN_TIMEOUT_MS,
  LOBBY_MS,
  NET,
  ROOM_CAPACITY,
  ROOM_CHANNEL_PREFIX,
  ROOM_POOL_SIZE,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_URL,
} from './config';
import { RemoteMirror } from './mirror';
import {
  beaconTuple,
  cannonTuple,
  currentTuple,
  eventTuples,
  islandTuple,
  lootTuple,
  rosterTuple,
  shipTuple,
  smokeTuple,
  torpedoTuple,
  type ActionKind,
  type ActionMsg,
  type EventTuple,
  type InputMsg,
  type LoadoutClaim,
  type LobbyMsg,
  type MatchPhase,
  type PresenceMeta,
  type SnapshotMsg,
} from './protocol';

export interface PresenceUpdate {
  hostSid: string;
  joined: string[];
  left: string[];
  present: ReadonlyMap<string, PresenceMeta>;
}

export interface SessionCallbacks {
  onPresence(update: PresenceUpdate): void;
  onLobby(msg: LobbyMsg): void;
  onStartRequest(fromSid: string): void;
}

const ACTION_QUEUE_CAP = 12;
const EVENT_QUEUE_CAP = 96;

function randomSid(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('');
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp1(v: number): number {
  return Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
}

function electHost(present: ReadonlyMap<string, PresenceMeta>): string {
  let best: PresenceMeta | null = null;
  for (const m of present.values()) {
    if (!best || m.joinedAt < best.joinedAt || (m.joinedAt === best.joinedAt && m.sid < best.sid)) best = m;
  }
  return best?.sid ?? '';
}

let client: SupabaseClient | null = null;

function supabase(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    realtime: { params: { eventsPerSecond: 100 } },
  });
  return client;
}

function sanitizeClaim(msg: ActionMsg): LoadoutClaim | null {
  const l = Array.isArray(msg.l) ? msg.l.slice(0, 5).map((v) => (typeof v === 'string' ? v.slice(0, 32) : null)) : [];
  while (l.length < 5) l.push(null);
  const u = Array.isArray(msg.u)
    ? msg.u.slice(0, 8).map((n) => (Number.isFinite(n) ? Math.max(0, Math.min(5, Math.floor(Number(n)))) : 0))
    : [0, 0, 0, 0, 0, 0, 0, 0];
  while (u.length < 8) u.push(0);
  const b = Array.isArray(msg.b)
    ? msg.b.slice(0, 4).map((n) => (Number.isFinite(n) ? Math.max(0, Math.min(1, Math.floor(Number(n)))) : 0))
    : [0, 0, 0, 0];
  while (b.length < 4) b.push(0);
  return {
    cosmetics: {
      hull: l[0] ?? null,
      sails: l[1] ?? null,
      flag: l[2] ?? null,
      trail: l[3] ?? null,
      figurehead: l[4] ?? null,
    },
    upgrades: u,
    boosts: b,
  };
}

interface RemoteInput {
  thrust: number;
  turn: number;
  aimX: number;
  aimY: number;
  mouseSteer: boolean;
  holdPort: boolean;
  holdStarboard: boolean;
  at: number;
}

/**
 * One player's connection to a Realtime room. Oldest present player is host
 * and runs the simulation; everyone else sends inputs and renders snapshots.
 */
export class OnlineSession {
  readonly sid = randomSid();
  readonly joinedAt = Date.now();
  readonly mirror: RemoteMirror;
  roomIndex = 0;

  private channel: RealtimeChannel | null = null;
  private tracked = false;
  private present = new Map<string, PresenceMeta>();
  private hostSidValue = '';
  private readonly callbacks: SessionCallbacks;
  private name = '';

  private remoteInput = new Map<string, RemoteInput>();
  private actionQueue = new Map<string, ActionKind[]>();
  private pendingEvents: EventTuple[] = [];
  private knownLoot = new Set<number>();
  private forceFull = true;
  private lastFullAt = 0;
  private snapCount = 0;
  private lastSent = { th: 0, tu: 0, ax: 0, ay: 0, fl: 0, at: 0 };
  private loadoutClaims = new Map<string, LoadoutClaim>();
  private freshLoadouts: string[] = [];
  private upgradeChoices = new Map<string, string>();
  private pathChoices = new Map<string, string>();

  matchPhase: MatchPhase | 'unknown' = 'unknown';
  startsAt = 0;
  difficultyId: DifficultyId = 'normal';
  coinMult = 1;
  seed = Date.now() & 0xfffffff;

  /** Outbound/inbound message counters for tests. */
  stats = { snapsSent: 0, snapsRecv: 0, inputsSent: 0, inputsRecv: 0, actionsSent: 0 };

  constructor(callbacks: SessionCallbacks) {
    this.callbacks = callbacks;
    this.mirror = new RemoteMirror(this.sid);
  }

  get isHost(): boolean {
    return this.tracked && this.hostSidValue === this.sid;
  }

  get hostSid(): string {
    return this.hostSidValue;
  }

  get playerCount(): number {
    return this.present.size;
  }

  presence(): ReadonlyMap<string, PresenceMeta> {
    return this.present;
  }

  lobbyRemainingMs(now = Date.now()): number {
    if (this.matchPhase !== 'lobby' || !this.startsAt) return 0;
    return Math.max(0, this.startsAt - now);
  }

  /** Probes rooms in order and joins the first one with space. */
  async join(name: string): Promise<void> {
    if ((globalThis as { __TR_FORCE_JOIN_FAIL__?: boolean }).__TR_FORCE_JOIN_FAIL__) {
      throw new Error('Forced join failure');
    }
    this.name = name;
    const deadline = Date.now() + JOIN_TIMEOUT_MS;
    const startRaw = (globalThis as { __TR_ROOM_START__?: number }).__TR_ROOM_START__;
    const start = Math.max(1, Math.min(ROOM_POOL_SIZE, Number(startRaw) || 1));
    for (let index = start; index <= ROOM_POOL_SIZE; index++) {
      if (Date.now() > deadline) break;
      const ch = supabase().channel(`${ROOM_CHANNEL_PREFIX}${index}`, {
        config: { broadcast: { self: false, ack: false }, presence: { key: this.sid } },
      });
      const firstSync = this.wire(ch);
      const subscribed = await subscribeWithin(ch, Math.max(500, deadline - Date.now()));
      if (!subscribed) {
        await supabase().removeChannel(ch);
        throw new Error('Realtime subscribe failed');
      }
      await Promise.race([firstSync, delay(700)]);
      if (Object.keys(ch.presenceState()).length >= ROOM_CAPACITY) {
        await supabase().removeChannel(ch);
        continue;
      }
      const status = await ch.track({ sid: this.sid, name, joinedAt: this.joinedAt } satisfies PresenceMeta);
      if (status !== 'ok') {
        await supabase().removeChannel(ch);
        throw new Error(`Presence track failed: ${status}`);
      }
      this.channel = ch;
      this.roomIndex = index;
      this.tracked = true;
      this.refreshPresence();
      return;
    }
    throw new Error('No room with space');
  }

  async leave(): Promise<void> {
    const ch = this.channel;
    this.channel = null;
    this.tracked = false;
    this.present = new Map();
    this.hostSidValue = '';
    this.matchPhase = 'unknown';
    this.startsAt = 0;
    if (ch) {
      try {
        await ch.untrack();
      } catch {
        /* ignore */
      }
      await supabase().removeChannel(ch);
    }
  }

  private wire(ch: RealtimeChannel): Promise<void> {
    ch.on('broadcast', { event: 'snap' }, ({ payload }) => {
      if (this.channel === ch) this.onSnapshot(payload as SnapshotMsg);
    });
    ch.on('broadcast', { event: 'in' }, ({ payload }) => {
      if (this.channel === ch) this.onInput(payload as InputMsg);
    });
    ch.on('broadcast', { event: 'act' }, ({ payload }) => {
      if (this.channel === ch) this.onAction(payload as ActionMsg);
    });
    ch.on('broadcast', { event: 'lobby' }, ({ payload }) => {
      if (this.channel === ch) this.onLobby(payload as LobbyMsg);
    });
    let resolveSync: () => void = () => {};
    const firstSync = new Promise<void>((res) => {
      resolveSync = res;
    });
    ch.on('presence', { event: 'sync' }, () => {
      resolveSync();
      if (this.channel === ch && this.tracked) this.refreshPresence();
    });
    return firstSync;
  }

  private refreshPresence(): void {
    const ch = this.channel;
    if (!ch) return;
    const next = new Map<string, PresenceMeta>();
    for (const metas of Object.values(ch.presenceState<PresenceMeta>())) {
      const m = metas[0];
      if (m?.sid) next.set(m.sid, { sid: m.sid, name: m.name, joinedAt: m.joinedAt });
    }
    if (this.tracked) next.set(this.sid, { sid: this.sid, name: this.name, joinedAt: this.joinedAt });
    const joined = [...next.keys()].filter((k) => k !== this.sid && !this.present.has(k));
    const left = [...this.present.keys()].filter((k) => !next.has(k));
    const prevHost = this.hostSidValue;
    this.present = next;
    this.hostSidValue = electHost(next);

    if (left.length) {
      this.mirror.removeBySids(left);
      for (const sid of left) {
        this.remoteInput.delete(sid);
        this.actionQueue.delete(sid);
        this.loadoutClaims.delete(sid);
      }
    }

    if (joined.length || left.length || prevHost !== this.hostSidValue) {
      this.callbacks.onPresence({ hostSid: this.hostSidValue, joined, left, present: next });
    }
  }

  private onLobby(msg: LobbyMsg): void {
    if (!msg || typeof msg.startsAt !== 'number') return;
    if (this.isHost) return;
    if (this.hostSidValue && msg.h !== this.hostSidValue) return;
    this.applyLobby(msg);
  }

  private applyLobby(msg: LobbyMsg): void {
    const changed =
      this.matchPhase !== msg.phase ||
      this.startsAt !== msg.startsAt ||
      this.difficultyId !== msg.diff ||
      this.coinMult !== msg.coinMult;
    this.matchPhase = msg.phase;
    this.startsAt = msg.startsAt;
    if (msg.diff) this.difficultyId = msg.diff;
    if (typeof msg.coinMult === 'number') this.coinMult = msg.coinMult;
    if (typeof msg.seed === 'number') this.seed = msg.seed;
    if (changed) this.callbacks.onLobby(msg);
  }

  beginLobby(startsAt = Date.now() + LOBBY_MS, diff: DifficultyId = 'normal', coinMult = 1, seed?: number): void {
    this.matchPhase = 'lobby';
    this.startsAt = startsAt;
    this.difficultyId = diff;
    this.coinMult = coinMult;
    if (seed != null) this.seed = seed;
    this.broadcastLobby();
    this.callbacks.onLobby(this.lobbyPayload());
  }

  markPlaying(): void {
    this.matchPhase = 'playing';
    this.broadcastLobby();
    this.callbacks.onLobby(this.lobbyPayload());
  }

  adoptLobby(startsAt: number): void {
    this.matchPhase = 'lobby';
    this.startsAt = startsAt > 0 ? startsAt : Date.now() + LOBBY_MS;
    this.broadcastLobby();
  }

  shortenLobby(ms: number): void {
    if (!this.isHost || this.matchPhase !== 'lobby') return;
    this.startsAt = Date.now() + Math.max(0, ms);
    this.broadcastLobby();
  }

  private lobbyPayload(): LobbyMsg {
    return {
      h: this.sid,
      phase: this.matchPhase === 'unknown' ? 'lobby' : this.matchPhase,
      startsAt: this.startsAt,
      diff: this.difficultyId,
      coinMult: this.coinMult,
      seed: this.seed,
    };
  }

  broadcastLobby(): void {
    if (!this.channel || !this.isHost || this.matchPhase === 'unknown') return;
    void this.channel.send({ type: 'broadcast', event: 'lobby', payload: this.lobbyPayload() });
  }

  private onSnapshot(msg: SnapshotMsg): void {
    if (!msg || this.isHost || !Array.isArray(msg.sh) || !Array.isArray(msg.r)) return;
    if (this.hostSidValue && msg.h !== this.hostSidValue) return;
    this.stats.snapsRecv += 1;
    if (this.matchPhase !== 'playing') {
      this.matchPhase = 'playing';
      this.callbacks.onLobby({
        h: msg.h,
        phase: 'playing',
        startsAt: this.startsAt || Date.now(),
        diff: this.difficultyId,
        coinMult: this.coinMult,
        seed: this.seed,
      });
    }
    this.mirror.applySnapshot(msg, performance.now());
  }

  private onInput(msg: InputMsg): void {
    if (!this.isHost || !msg || typeof msg.s !== 'string') return;
    this.stats.inputsRecv += 1;
    this.remoteInput.set(msg.s, {
      thrust: clamp1(msg.th),
      turn: clamp1(msg.tu),
      aimX: Number.isFinite(msg.ax) ? msg.ax : 0,
      aimY: Number.isFinite(msg.ay) ? msg.ay : 0,
      mouseSteer: (msg.fl & 1) !== 0,
      holdPort: (msg.fl & 2) !== 0,
      holdStarboard: (msg.fl & 4) !== 0,
      at: performance.now(),
    });
  }

  private onAction(msg: ActionMsg): void {
    if (!msg || typeof msg.s !== 'string') return;
    if (msg.a === 'start') {
      if (this.isHost) this.callbacks.onStartRequest(msg.s);
      return;
    }
    if (msg.a === 'loadout') {
      const claim = sanitizeClaim(msg);
      if (claim) this.recordLoadout(msg.s, claim);
      return;
    }
    if (!this.isHost) return;
    if (msg.a === 'upgrade' && typeof msg.k === 'string') {
      this.upgradeChoices.set(msg.s, msg.k.slice(0, 16));
      return;
    }
    if (msg.a === 'path' && typeof msg.k === 'string') {
      this.pathChoices.set(msg.s, msg.k.slice(0, 16));
      return;
    }
    if (msg.a !== 'firePort' && msg.a !== 'fireStar' && msg.a !== 'torp' && msg.a !== 'ability') return;
    const q = this.actionQueue.get(msg.s) ?? [];
    if (q.length < ACTION_QUEUE_CAP) q.push(msg.a);
    this.actionQueue.set(msg.s, q);
  }

  private recordLoadout(sid: string, claim: LoadoutClaim): void {
    const first = !this.loadoutClaims.has(sid);
    if (first) {
      this.loadoutClaims.set(sid, claim);
      this.freshLoadouts.push(sid);
    }
  }

  loadoutFor(sid: string): LoadoutClaim | undefined {
    return this.loadoutClaims.get(sid);
  }

  drainLoadouts(): string[] {
    const out = this.freshLoadouts;
    this.freshLoadouts = [];
    return out;
  }

  drainUpgradeChoice(sid: string): string | undefined {
    const v = this.upgradeChoices.get(sid);
    if (v != null) this.upgradeChoices.delete(sid);
    return v;
  }

  drainPathChoice(sid: string): string | undefined {
    const v = this.pathChoices.get(sid);
    if (v != null) this.pathChoices.delete(sid);
    return v;
  }

  sendLoadout(claim: LoadoutClaim): void {
    this.recordLoadout(this.sid, claim);
    if (!this.channel) return;
    // Always rebroadcast so a claim recorded before subscribe still reaches peers.
    const stored = this.loadoutClaims.get(this.sid) ?? claim;
    const payload: ActionMsg = {
      s: this.sid,
      a: 'loadout',
      l: [
        stored.cosmetics.hull,
        stored.cosmetics.sails,
        stored.cosmetics.flag,
        stored.cosmetics.trail,
        stored.cosmetics.figurehead,
      ],
      u: stored.upgrades,
      b: stored.boosts,
    };
    this.stats.actionsSent += 1;
    void this.channel.send({ type: 'broadcast', event: 'act', payload });
  }

  sendIntent(input: InputState): void {
    if (!this.channel || this.isHost) return;
    if (input.firePort) this.sendAction('firePort');
    if (input.fireStarboard) this.sendAction('fireStar');
    if (input.fireTorpedo) this.sendAction('torp');
    if (input.useAbility) this.sendAction('ability');
    const now = performance.now();
    const th = round2(clamp1(input.thrust));
    const tu = round2(clamp1(input.turn));
    const ax = round2(input.aimX);
    const ay = round2(input.aimY);
    let fl = 0;
    if (input.mouseSteer) fl |= 1;
    if (input.holdPort) fl |= 2;
    if (input.holdStarboard) fl |= 4;
    const elapsed = now - this.lastSent.at;
    const changed =
      Math.abs(th - this.lastSent.th) + Math.abs(tu - this.lastSent.tu) > 0.02 ||
      Math.abs(ax - this.lastSent.ax) + Math.abs(ay - this.lastSent.ay) > 8 ||
      fl !== this.lastSent.fl;
    const active = Math.abs(th) > 0.02 || Math.abs(tu) > 0.02 || (fl & 6) !== 0;
    if (!((changed && elapsed >= NET.inputMinIntervalMs) || elapsed >= (active ? NET.inputMinIntervalMs : NET.inputHeartbeatMs))) {
      return;
    }
    this.lastSent = { th, tu, ax, ay, fl, at: now };
    const payload: InputMsg = { s: this.sid, th, tu, ax, ay, fl };
    this.stats.inputsSent += 1;
    void this.channel.send({ type: 'broadcast', event: 'in', payload });
  }

  sendAction(a: ActionKind, extra?: { k?: string }): void {
    if (!this.channel) return;
    if (a === 'start' && this.isHost) {
      this.callbacks.onStartRequest(this.sid);
      return;
    }
    const payload: ActionMsg = { s: this.sid, a, k: extra?.k };
    this.stats.actionsSent += 1;
    void this.channel.send({ type: 'broadcast', event: 'act', payload });
  }

  requestStart(): void {
    this.sendAction('start');
  }

  sendUpgradeChoice(kind: string): void {
    this.sendAction('upgrade', { k: kind });
  }

  sendPathChoice(path: string): void {
    this.sendAction('path', { k: path });
  }

  /** Host: latest remote intents keyed by ship id. */
  hostIntents(shipBySid: ReadonlyMap<string, number>, now: number): Map<number, InputState> {
    const out = new Map<number, InputState>();
    for (const [sid, shipId] of shipBySid) {
      const dir = this.remoteInput.get(sid);
      const fresh = !!dir && now - dir.at < NET.inputStaleMs;
      const queue = this.actionQueue.get(sid);
      const inp = emptyInput();
      if (fresh && dir) {
        inp.thrust = dir.thrust;
        inp.turn = dir.turn;
        inp.aimX = dir.aimX;
        inp.aimY = dir.aimY;
        inp.mouseSteer = dir.mouseSteer;
        inp.holdPort = dir.holdPort;
        inp.holdStarboard = dir.holdStarboard;
      }
      inp.firePort = takeAction(queue, 'firePort');
      inp.fireStarboard = takeAction(queue, 'fireStar');
      inp.fireTorpedo = takeAction(queue, 'torp');
      inp.useAbility = takeAction(queue, 'ability');
      out.set(shipId, inp);
    }
    return out;
  }

  recordEvents(events: WorldState['events']): void {
    if (!events.length) return;
    const tuples = eventTuples(events);
    if (!tuples.length) return;
    this.pendingEvents.push(...tuples);
    if (this.pendingEvents.length > EVENT_QUEUE_CAP) {
      this.pendingEvents.splice(0, this.pendingEvents.length - EVENT_QUEUE_CAP);
    }
  }

  requestFullSync(): void {
    this.forceFull = true;
  }

  broadcastSnapshot(world: WorldState, now: number): void {
    if (!this.channel || !this.isHost) return;
    const full = this.forceFull || now - this.lastFullAt >= NET.fullResyncMs;
    const hubs = humanHubs(world);
    const nearbyLoot = world.loot.filter((l) => l.alive && inAnyAoi(l.x, l.y, hubs));
    const nearbyCannons = world.cannonballs.filter((c) => inAnyAoi(c.x, c.y, hubs));
    const nearbyTorps = world.torpedoes.filter((t) => inAnyAoi(t.x, t.y, hubs));

    const liveLootIds = new Set(world.loot.filter((l) => l.alive).map((l) => l.id));
    const lr: number[] = [];
    if (!full) {
      for (const id of [...this.knownLoot]) {
        if (!liveLootIds.has(id)) {
          lr.push(id);
          this.knownLoot.delete(id);
        }
      }
    }

    this.snapCount += 1;
    const msg: SnapshotMsg = {
      t: world.tick,
      h: this.sid,
      sh: world.ships.map(shipTuple),
      r: world.ships.map(rosterTuple),
      cb: nearbyCannons.map(cannonTuple),
      tp: nearbyTorps.map(torpedoTuple),
      lo: full ? [] : nearbyLoot.filter((l) => !this.knownLoot.has(l.id)).map(lootTuple),
      lr: lr.length ? lr : undefined,
      sm: world.smokeClouds.map(smokeTuple),
      ev: this.pendingEvents,
      wind: [round2(world.wind.angle), round2(world.wind.strength)],
      bounty: world.bountyShipId ?? -1,
    };
    if (full || this.snapCount % NET.beaconEvery === 0) {
      msg.fb = world.ships.filter((s) => s.alive || s.sinking > 0).map(beaconTuple);
    }
    if (full) {
      msg.full = {
        islands: world.islands.map(islandTuple),
        currents: world.currents.map(currentTuple),
        loot: world.loot.filter((l) => l.alive).map(lootTuple),
      };
      this.lastFullAt = now;
      this.forceFull = false;
      this.knownLoot = liveLootIds;
    } else {
      for (const l of nearbyLoot) this.knownLoot.add(l.id);
    }
    this.pendingEvents = [];
    this.stats.snapsSent += 1;
    void this.channel.send({ type: 'broadcast', event: 'snap', payload: msg });
  }
}

function humanHubs(world: WorldState): Array<{ x: number; y: number }> {
  const hubs = world.ships.filter((s) => !s.isBot && (s.alive || s.sinking > 0)).map((s) => ({ x: s.x, y: s.y }));
  if (!hubs.length) hubs.push({ x: 0, y: 0 });
  return hubs;
}

function inAnyAoi(x: number, y: number, hubs: Array<{ x: number; y: number }>): boolean {
  const r2 = NET.aoiRadius * NET.aoiRadius;
  for (const h of hubs) {
    const dx = wrapDelta(x - h.x, WORLD_SIZE);
    const dy = wrapDelta(y - h.y, WORLD_SIZE);
    if (dx * dx + dy * dy <= r2) return true;
  }
  return false;
}

function takeAction(queue: ActionKind[] | undefined, kind: ActionKind): boolean {
  if (!queue?.length) return false;
  const i = queue.indexOf(kind);
  if (i < 0) return false;
  queue.splice(i, 1);
  return true;
}

function subscribeWithin(ch: RealtimeChannel, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(false), ms);
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        window.clearTimeout(timer);
        resolve(true);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        window.clearTimeout(timer);
        resolve(false);
      }
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((res) => window.setTimeout(res, ms));
}
