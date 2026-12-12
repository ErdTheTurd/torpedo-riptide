import { DT } from '../game/constants';
import { applyShipCommand, decodeCommand, encodeCommand, type CommandOutcome, type ShipCommand } from '../game/commands';
import {
  claimFirstSailBonus,
  computeCoinReward,
  consumeArmedBoosts,
  grantCoins,
  loadCosmetics,
  type CoinBreakdown,
} from '../game/cosmetics';
import { getDifficulty, loadDifficulty, type DifficultyId } from '../game/difficulty';
import { META_UPGRADES } from '../game/metaProgress';
import {
  addHumanShip,
  createOnlineArena,
  launchNuke,
  packLoadoutClaim,
  removeHumanBySid,
  retargetOnlineBots,
  stepSim,
  unpackLoadoutClaim,
} from '../game/sim';
import type { InputState, WorldState } from '../game/types';
import { emptyInput } from '../game/types';
import { clampTeam } from '../game/teams';
import { botTargetFor, LOBBY_REBROADCAST_MS, NET, ROOM_CAPACITY } from './config';
import type { LobbyMsg } from './protocol';
import { OnlineSession } from './session';

export type OnlinePhase = 'finding' | 'lobby' | 'playing' | 'dead';

export interface LobbyView {
  room: number;
  players: Array<{ sid: string; name: string; you: boolean; team: number }>;
  /** This player's own team pick (0 = Solo). */
  myTeam: number;
  remainingMs: number;
  difficultyLabel: string;
  coinMult: number;
  canStart: boolean;
}

export interface OnlineHooks {
  onLost(): void;
  onLobby(view: LobbyView | null): void;
  onPlaying(): void;
  onToast(msg: string): void;
}

/**
 * Host-authoritative online match controller.
 * Owns the session, lobby clock, and host/client tick paths.
 */
export class OnlineGame {
  session: OnlineSession | null = null;
  world: WorldState | null = null;
  phase: OnlinePhase = 'finding';
  hosting = false;
  private hooks: OnlineHooks;
  private accum = 0;
  private hostTicks = 0;
  private hiddenTimers: number[] = [];
  private lastLobbyBroadcastAt = 0;
  private claimApplied = new Set<string>();
  private roomDiff: DifficultyId = 'normal';
  private timeAliveAcc = 0;
  private cashed = false;
  private deathStats: WorldState['stats'] | null = null;
  private localDoubleCoins = false;
  private boostsConsumed = false;

  constructor(hooks: OnlineHooks) {
    this.hooks = hooks;
  }

  get playerCount(): number {
    return this.session?.playerCount ?? 0;
  }

  get roomIndex(): number {
    return this.session?.roomIndex ?? 0;
  }

  get difficultyLabel(): string {
    return getDifficulty(this.session?.difficultyId ?? this.roomDiff).label;
  }

  get coinMult(): number {
    return this.session?.coinMult ?? getDifficulty(this.roomDiff).coinMult;
  }

  lobbyView(): LobbyView | null {
    const s = this.session;
    if (!s || this.phase !== 'lobby') return null;
    const diff = getDifficulty(s.difficultyId);
    return {
      room: s.roomIndex,
      players: [...s.presence().values()]
        .sort((a, b) => a.joinedAt - b.joinedAt || (a.sid < b.sid ? -1 : 1))
        .map((m) => ({ sid: m.sid, name: m.name, you: m.sid === s.sid, team: clampTeam(m.tm) })),
      myTeam: s.team,
      remainingMs: s.lobbyRemainingMs(),
      difficultyLabel: diff.label,
      coinMult: s.coinMult,
      canStart: true,
    };
  }

  async start(name: string): Promise<void> {
    await this.stop();
    this.phase = 'finding';
    this.cashed = false;
    this.deathStats = null;
    this.timeAliveAcc = 0;
    this.boostsConsumed = false;
    this.localDoubleCoins = false;
    this.roomDiff = loadDifficulty().id;
    const session = new OnlineSession({
      onPresence: () => this.handlePresence(),
      onLobby: (msg) => this.handleLobbyMsg(msg),
      onStartRequest: () => this.tryStartMatch(),
      onRejoined: () => this.handleRejoined(),
      onRoomLost: () => this.hooks.onLost(),
    });
    this.session = session;
    const claim = this.buildClaim();
    session.sendLoadout(claim);
    try {
      await session.join(name);
      session.sendLoadout(claim);
      await this.waitForRoom(session);
    } catch (err) {
      await session.leave().catch(() => {});
      await this.stop();
      throw err;
    }
    if (session.matchPhase === 'playing') {
      this.enterPlaying();
    } else {
      this.phase = 'lobby';
      this.hooks.onLobby(this.lobbyView());
    }
  }

  requestStartNow(): void {
    this.session?.requestStart();
  }

  async stop(): Promise<void> {
    this.clearHiddenTimers();
    const s = this.session;
    this.session = null;
    this.hosting = false;
    this.world = null;
    this.phase = 'finding';
    this.claimApplied.clear();
    this.hooks.onLobby(null);
    if (s) await s.leave().catch(() => undefined);
  }

  /** Sampled each frame while online. Pause must not freeze the online world. */
  /** Local /god-mode toggle. Host applies it to its own ship; clients send it in input flags. */
  godMode = false;

  /** Local /friendly toggle. Host applies it to its own ship; clients send it in input flags. */
  friendly = false;

  setFriendly(on: boolean): void {
    this.friendly = on;
    if (this.session) this.session.localFriendly = on;
  }

  /** Waiting-lobby team pick (0 = Solo), shared with the room through presence. */
  setTeam(team: number): void {
    this.session?.setTeam(team);
    if (this.phase === 'lobby') this.hooks.onLobby(this.lobbyView());
  }

  setGodMode(on: boolean): void {
    this.godMode = on;
    if (this.session) this.session.localGodMode = on;
  }

  /** Local /angel toggle. Host applies it to its own ship; clients send it in input flags. */
  angelMode = false;

  setAngelMode(on: boolean): void {
    this.angelMode = on;
    if (this.session) this.session.localAngel = on;
  }

  /** Local /ghost, /size and /speed. Host applies them to its own ship; clients send them with the input. */
  ghost = false;
  sizeMult = 1;
  speedMult = 1;
  /** This tab has bought ICBM uses left (may use the ICBM chart without /god-mode). */
  icbmPermit = false;

  setIcbmPermit(on: boolean): void {
    this.icbmPermit = on;
    if (this.session) this.session.localIcbmPermit = on;
  }

  /** Ship id this tab has locked in the ICBM chart (null = none). Rides with the input so the target sees the reticle. */
  icbmLock: number | null = null;

  setGhost(on: boolean): void {
    this.ghost = on;
    if (this.session) this.session.localGhost = on;
  }

  setSize(mult: number): void {
    this.sizeMult = mult;
    if (this.session) this.session.localSize = mult;
  }

  setSpeed(mult: number): void {
    this.speedMult = mult;
    if (this.session) this.session.localSpeed = mult;
  }

  setIcbmLock(id: number | null): void {
    this.icbmLock = id;
    if (this.session) this.session.localLock = id;
  }

  /**
   * God-mode ICBM from this tab. The host fires it straight into its world; a client asks the host,
   * which re-checks that the shooter has god mode. Returns false when there is nothing to send it to.
   */
  launchNuke(targetId: number): boolean {
    const s = this.session;
    if (!s || !(this.godMode || this.icbmPermit) || this.phase !== 'playing') return false;
    if (this.hosting && this.world) {
      const me = this.world.ships.find((sh) => sh.sid === s.sid);
      return !!me && launchNuke(this.world, me.id, targetId);
    }
    if (!s.isConnected) return false;
    s.sendNuke(targetId);
    return true;
  }

  /**
   * Slash command (/tp, /magnet, /freeze, /fleet, /weather, /cannon) for this tab's ship. The host runs
   * it in its world; a client asks the host. Returns the host's message, or a short local one for clients.
   */
  runCommand(cmd: ShipCommand): CommandOutcome {
    const s = this.session;
    if (!s || this.phase !== 'playing') return { ok: false, message: 'Works during a match' };
    if (this.hosting && this.world) {
      const me = this.world.ships.find((sh) => sh.sid === s.sid);
      if (!me) return { ok: false, message: 'No ship' };
      return applyShipCommand(this.world, me.id, cmd);
    }
    if (!s.isConnected) return { ok: false, message: 'Not connected' };
    s.sendCommand(encodeCommand(cmd));
    return { ok: true, message: '' };
  }

  tick(dt: number, sampleInput: () => InputState, paused: boolean): WorldState | null {
    const s = this.session;
    if (!s || s.isSuspended) return null;
    s.localGodMode = this.godMode;
    s.localFriendly = this.friendly;
    s.localGhost = this.ghost;
    s.localAngel = this.angelMode && !this.godMode;
    s.localSize = this.sizeMult;
    s.localSpeed = this.speedMult;
    s.localIcbmPermit = this.icbmPermit;
    s.localLock = this.godMode || this.icbmPermit ? this.icbmLock : null;
    if (s.matchPhase === 'lobby') {
      this.tickLobby(s, dt);
      return this.world;
    }
    if (this.hosting && this.world) {
      this.tickHost(s, this.world, dt, sampleInput, paused);
      return this.world;
    }
    return this.tickClient(s, dt, sampleInput, paused);
  }

  /** Tab visibility changed. Hidden: keep the room, hand host to a visible peer after a delay, leave after the grace. */
  setHidden(hidden: boolean): void {
    this.clearHiddenTimers();
    const s = this.session;
    if (!s) return;
    if (!hidden) {
      s.advertiseHidden(false);
      if (!s.isConnected) void s.resume();
      return;
    }
    this.hiddenTimers.push(window.setTimeout(() => this.session?.advertiseHidden(true), NET.hiddenHandoffMs));
    this.hiddenTimers.push(window.setTimeout(() => void this.session?.suspend(), NET.hiddenGraceMs));
  }

  private clearHiddenTimers(): void {
    for (const t of this.hiddenTimers) window.clearTimeout(t);
    this.hiddenTimers = [];
  }

  private handleRejoined(): void {
    const s = this.session;
    if (!s) return;
    s.sendLoadout(this.buildClaim());
    if (s.isHost && this.world) s.requestFullSync();
  }

  /** Bank coins once for death or quit. Uses death stats when sunk, else live world stats. */
  takeDeathPayout(): { stats: WorldState['stats']; earned: CoinBreakdown } | null {
    if (this.cashed) return null;
    const stats =
      this.deathStats ??
      (this.world
        ? { ...this.world.stats }
        : null);
    if (!stats) return null;
    this.cashed = true;
    const save = loadCosmetics();
    const shopCoin = resolveLocalCoinMult(save);
    const roomMult = this.coinMult;
    const firstSail = claimFirstSailBonus();
    const earned = computeCoinReward(
      stats,
      1,
      stats.heldBounty,
      firstSail,
      shopCoin * roomMult,
      this.localDoubleCoins,
    );
    if (earned.total > 0) grantCoins(loadCosmetics(), earned.total);
    return { stats, earned };
  }

  private buildClaim() {
    const save = loadCosmetics();
    // Announce armed boosts without consuming yet — consume when the match starts.
    return packLoadoutClaim({
      equipped: save.equipped,
      upgrades: save.upgrades,
      armedBoosts: save.armedBoosts,
    });
  }

  private consumeLocalBoostsOnce(): void {
    if (this.boostsConsumed) return;
    this.boostsConsumed = true;
    const consumed = consumeArmedBoosts(loadCosmetics());
    this.localDoubleCoins = consumed.armed.includes('double_coins');
    const claim = packLoadoutClaim({
      equipped: consumed.state.equipped,
      upgrades: consumed.state.upgrades,
      armedBoosts: consumed.armed,
    });
    this.session?.sendLoadout(claim);
  }

  private async waitForRoom(session: OnlineSession): Promise<void> {
    const deadline = performance.now() + 4000;
    while (this.session === session && !this.roomReady(session)) {
      if (performance.now() > deadline) throw new Error('Room did not sync');
      await new Promise((res) => window.setTimeout(res, 50));
    }
    if (this.session !== session) throw new Error('Online join cancelled');
  }

  private roomReady(session: OnlineSession): boolean {
    if (session.matchPhase === 'lobby') return true;
    if (session.matchPhase === 'playing') {
      return session.isHost ? !!this.world : session.mirror.localShipId() !== undefined;
    }
    return this.phase === 'lobby' || this.phase === 'playing';
  }

  private handleLobbyMsg(msg: LobbyMsg): void {
    if (msg.phase === 'playing') {
      if ((this.phase === 'lobby' || this.phase === 'finding') && !this.hosting) {
        this.world = null;
        this.accum = 0;
        if (this.session?.mirror.localShipId() !== undefined) {
          this.enterPlaying();
        }
      }
      return;
    }
    if (this.phase === 'finding' || this.phase === 'lobby') {
      this.phase = 'lobby';
      this.hooks.onLobby(this.lobbyView());
    }
  }

  private enterPlaying(): void {
    this.phase = 'playing';
    this.accum = 0;
    this.consumeLocalBoostsOnce();
    this.hooks.onLobby(null);
    this.hooks.onPlaying();
    const s = this.session;
    const claim = s?.loadoutFor(s.sid);
    if (s && claim && !s.isHost) s.sendLoadout(claim);
  }

  private handlePresence(): void {
    const s = this.session;
    if (!s) return;
    if (this.phase === 'lobby') this.hooks.onLobby(this.lobbyView());

    if (s.isHost) {
      if (!this.hosting) this.becomeHost();
      else if (s.matchPhase === 'playing') {
        this.reconcileHumans();
        s.broadcastLobby();
        if (this.world) {
          s.requestFullSync();
          s.broadcastSnapshot(this.world, performance.now());
        }
      } else if (s.matchPhase === 'lobby') {
        s.broadcastLobby();
        this.hooks.onLobby(this.lobbyView());
        if (s.playerCount >= ROOM_CAPACITY) this.tryStartMatch();
      }
    } else if (this.hosting) {
      this.hosting = false;
      if (s.matchPhase !== 'playing') this.world = null;
    }
  }

  private becomeHost(): void {
    const s = this.session;
    if (!s) return;
    this.hosting = true;
    this.hostTicks = 0;
    const mirror = s.mirror;

    if (mirror.hasSnapshot() || s.matchPhase === 'playing') {
      const diff = getDifficulty(s.difficultyId);
      const world = mirror.hasSnapshot()
        ? mirror.buildHostWorld(s.seed, diff.label, diff.id, s.coinMult)
        : createOnlineArena(s.seed, diff, botTargetFor(s.playerCount, diff.botCount));
      world.online = true;
      this.world = world;
      this.reconcileHumans();
      s.matchPhase = 'playing';
      s.requestFullSync();
      s.markPlaying();
      if (this.phase !== 'playing' && this.phase !== 'dead') this.enterPlaying();
      s.broadcastSnapshot(world, performance.now());
      return;
    }

    if (s.startsAt) s.adoptLobby(s.startsAt);
    else {
      const diff = loadDifficulty();
      s.beginLobby(Date.now() + 60_000, diff.id, diff.coinMult, s.seed);
    }
    this.phase = 'lobby';
    this.world = null;
    this.hooks.onLobby(this.lobbyView());
  }

  private reconcileHumans(): void {
    const s = this.session;
    const world = this.world;
    if (!s || !world) return;
    const present = s.presence();
    let changed = false;
    for (const ship of [...world.ships]) {
      if (ship.sid && !present.has(ship.sid)) {
        removeHumanBySid(world, ship.sid);
        this.claimApplied.delete(ship.sid);
        changed = true;
      }
    }
    for (const meta of present.values()) {
      if (world.ships.some((sh) => sh.sid === meta.sid)) continue;
      this.spawnHuman(world, meta.sid, meta.name);
      changed = true;
    }
    const self = world.ships.find((sh) => sh.sid === s.sid);
    if (self) world.playerId = self.id;
    const diff = getDifficulty(s.difficultyId);
    retargetOnlineBots(world, botTargetFor(present.size, diff.botCount));
    if (changed) s.requestFullSync();
  }

  private spawnHuman(world: WorldState, sid: string, name: string): void {
    const s = this.session;
    const claim = s?.loadoutFor(sid);
    const unpacked = claim
      ? unpackLoadoutClaim(claim)
      : unpackLoadoutClaim({
          cosmetics: { hull: null, sails: null, flag: null, trail: null, figurehead: null },
          upgrades: META_UPGRADES.map(() => 0),
          boosts: [0, 0, 0, 0],
        });
    unpacked.name = name;
    unpacked.sid = sid;
    addHumanShip(world, unpacked);
    if (claim) this.claimApplied.add(sid);
  }

  private tryStartMatch(): void {
    const s = this.session;
    if (!s?.isHost || s.matchPhase !== 'lobby') return;
    this.startMatch();
  }

  private startMatch(): void {
    const s = this.session;
    if (!s?.isHost) return;
    const diff = getDifficulty(s.difficultyId);
    const world = createOnlineArena(s.seed, diff, botTargetFor(s.playerCount, diff.botCount));
    this.world = world;
    this.hosting = true;
    this.hostTicks = 0;
    this.accum = 0;
    this.claimApplied.clear();
    for (const meta of s.presence().values()) {
      this.spawnHuman(world, meta.sid, meta.name);
    }
    const self = world.ships.find((sh) => sh.sid === s.sid);
    if (self) world.playerId = self.id;
    s.markPlaying();
    s.requestFullSync();
    s.broadcastSnapshot(world, performance.now());
    this.enterPlaying();
  }

  private lastLobbyUiAt = 0;

  private tickLobby(s: OnlineSession, dt: number): void {
    if (this.hosting && s.isHost && s.matchPhase === 'lobby') {
      const now = Date.now();
      if (now - this.lastLobbyBroadcastAt >= LOBBY_REBROADCAST_MS) {
        s.broadcastLobby();
        this.lastLobbyBroadcastAt = now;
      }
      if (s.playerCount >= ROOM_CAPACITY || s.lobbyRemainingMs(now) <= 0) {
        this.tryStartMatch();
        return;
      }
    }
    // Patch lobby UI at ~4 Hz — never rebuild the DOM every frame.
    if (this.phase === 'lobby') {
      const now = performance.now();
      if (now - this.lastLobbyUiAt >= 250) {
        this.lastLobbyUiAt = now;
        this.hooks.onLobby(this.lobbyView());
      }
    }
    // Decorative ambient field under the lobby card (local only).
    if (!this.world || this.world.online) {
      this.world = null;
    }
    void dt;
  }

  private tickHost(
    s: OnlineSession,
    world: WorldState,
    dt: number,
    sampleInput: () => InputState,
    paused: boolean,
  ): void {
    for (const sid of s.drainLoadouts()) {
      if (this.claimApplied.has(sid)) continue;
      const meta = s.presence().get(sid);
      if (meta) this.spawnHuman(world, sid, meta.name);
    }
    this.accum += Math.min(dt, NET.maxCatchUpSec);
    let snapshotDue = false;
    // stepSim clears world.events each tick; collect them all so the host's own renderer sees every one.
    const frameEvents: WorldState['events'] = [];
    while (this.accum >= DT) {
      const intents = this.hostIntents(s, world, sampleInput, paused);
      for (const req of s.drainNukeRequests()) {
        const shooter = world.ships.find((sh) => sh.sid === req.sid);
        if (shooter) launchNuke(world, shooter.id, req.targetId);
      }
      for (const req of s.drainCommandRequests()) {
        const cmd = decodeCommand(req.k);
        const shooter = world.ships.find((sh) => sh.sid === req.sid);
        if (cmd && shooter) applyShipCommand(world, shooter.id, cmd);
      }
      stepSim(world, intents);
      this.hostTicks++;
      frameEvents.push(...world.events);
      s.recordEvents(world.events);
      if (this.hostTicks % NET.ticksPerSnapshot === 0) snapshotDue = true;
      this.accum -= DT;
      this.trackLocalDeath(world);
    }
    world.events = frameEvents;
    if (snapshotDue) s.broadcastSnapshot(world, performance.now());
  }

  private hostIntents(
    s: OnlineSession,
    world: WorldState,
    sampleInput: () => InputState,
    paused: boolean,
  ): Map<number, InputState> {
    const bySid = new Map<string, number>();
    for (const sh of world.ships) {
      if (!sh.sid) continue;
      sh.team = s.teamFor(sh.sid);
      if (sh.sid === s.sid) {
        sh.godMode = this.godMode;
        sh.angelMode = this.angelMode && !this.godMode;
        sh.friendly = this.friendly;
        sh.ghost = this.ghost;
        sh.cmdSize = this.sizeMult;
        sh.cmdSpeed = this.speedMult;
        sh.icbmPermit = this.icbmPermit;
        sh.icbmLockId = this.godMode || this.icbmPermit ? this.icbmLock : null;
        continue;
      }
      bySid.set(sh.sid, sh.id);
      const god = s.godModeFor(sh.sid);
      if (god !== undefined) sh.godMode = god;
      const angel = s.angelFor(sh.sid);
      if (angel !== undefined) sh.angelMode = angel && !sh.godMode;
      const friendly = s.friendlyFor(sh.sid);
      if (friendly !== undefined) sh.friendly = friendly;
      const ghost = s.ghostFor(sh.sid);
      if (ghost !== undefined) sh.ghost = ghost;
      const size = s.sizeFor(sh.sid);
      if (size !== undefined) sh.cmdSize = size;
      const speed = s.speedFor(sh.sid);
      if (speed !== undefined) sh.cmdSpeed = speed;
      const permit = s.icbmPermitFor(sh.sid);
      if (permit !== undefined) sh.icbmPermit = permit;
      const lock = s.lockFor(sh.sid);
      if (lock !== undefined) sh.icbmLockId = lock;
    }
    const intents = s.hostIntents(bySid, performance.now());
    const local = world.ships.find((sh) => sh.sid === s.sid);
    if (local) {
      intents.set(
        local.id,
        this.phase === 'playing' && !paused ? sampleInput() : emptyInput(),
      );
    }
    return intents;
  }

  private tickClient(
    s: OnlineSession,
    dt: number,
    sampleInput: () => InputState,
    paused: boolean,
  ): WorldState | null {
    const input = this.phase === 'playing' && !paused ? sampleInput() : emptyInput();
    s.sendIntent(input);
    const display = s.mirror.buildDisplay(performance.now(), dt, input);
    if (!display) return null;
    display.online = true;
    display.runMods.difficultyId = s.difficultyId;
    display.runMods.difficultyLabel = getDifficulty(s.difficultyId).label;
    display.runMods.coinMult = s.coinMult;
    const me = display.ships.find((sh) => sh.id === display.playerId);
    if (me && this.phase !== 'playing' && this.phase !== 'dead' && s.matchPhase === 'playing') {
      this.enterPlaying();
    }
    if (me && (me.alive || me.sinking < 1)) {
      this.timeAliveAcc += dt;
    }
    display.stats.timeAlive = this.timeAliveAcc;
    this.world = display;
    this.trackLocalDeath(display);
    return display;
  }

  private trackLocalDeath(world: WorldState): void {
    if (this.phase !== 'playing' || this.cashed) return;
    const me = world.ships.find((s) => s.id === world.playerId);
    if (!me) return;
    if (me.alive || me.sinking < 1) {
      this.timeAliveAcc = world.stats.timeAlive || this.timeAliveAcc;
      return;
    }
    world.stats.timeAlive = Math.max(world.stats.timeAlive, this.timeAliveAcc);
    this.deathStats = { ...world.stats };
    this.phase = 'dead';
    world.gameOver = true;
  }
}

function resolveLocalCoinMult(save: ReturnType<typeof loadCosmetics>): number {
  const lv = save.upgrades.coin_bonus ?? 0;
  return 1 + lv * 0.06;
}
