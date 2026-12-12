import { WORLD_SIZE } from './constants';
import { angleDiff, clamp, normalizeAngle, wrapDelta } from './math';
import { GOD, computeStats } from './shipStats';
import { friendlyFireBlocked } from './teams';
import type { InputState, LootItem, ShipState, WorldState } from './types';
import { emptyInput } from './types';

/**
 * /god-mode Auto Drive: a hands-free hunter. It only reads the world the client already has and
 * returns a normal InputState, so it works the same offline, as an online host, and as a guest.
 * The world wraps around, so there are no walls: every distance below is wrap-aware.
 */

const CLEARANCE = 120; // extra water kept between hull and any shore
// Loot scooping: how far Auto Drive will look for drops to sail through.
const LOOT_CLOSE = 400; // a drop this close is worth a small detour
const LOOT_CRUISE = 680; // when no enemy is in close combat, sweep drops out this far
const LOOT_PATH = 900; // drops lying ahead along the way to the hunted enemy
const LOOT_CONE = 0.62; // half-angle (rad) of the forward corridor toward the enemy
const LOOT_SHORE_PAD = 34; // drops closer than hull + this to a shore are left alone

const PATROL: ReadonlyArray<readonly [number, number]> = [
  [-850, -850],
  [850, -850],
  [850, 850],
  [-850, 850],
];

function wd(ax: number, ay: number, bx: number, by: number): { dx: number; dy: number; d: number } {
  const dx = wrapDelta(bx - ax, WORLD_SIZE);
  const dy = wrapDelta(by - ay, WORLD_SIZE);
  return { dx, dy, d: Math.hypot(dx, dy) };
}

export class AutoDrive {
  private targetId: number | null = null;
  private patrolIdx = 0;
  private lastSide = 1;
  private probeAt = 0;
  private probeX = 0;
  private probeY = 0;
  private recoverUntil = 0;
  private recoverTurn = 1;
  /** Last time each weapon was asked to fire. Online guests send one network action per request, so we pace them. */
  private firedAt = { port: -9, star: -9, torp: -9 };
  /** Loot drop Auto Drive is currently sailing through. */
  private lootId: number | null = null;
  private lootSince = 0;
  private lootSkipId: number | null = null;
  private lootSkipUntil = 0;
  /** Human-readable state for tests and the debug harness. */
  state: 'idle' | 'hunt' | 'patrol' | 'loot' | 'recover' = 'idle';

  reset(): void {
    this.targetId = null;
    this.probeAt = 0;
    this.recoverUntil = 0;
    this.lootId = null;
    this.lootSkipId = null;
    this.firedAt = { port: -9, star: -9, torp: -9 };
    this.state = 'idle';
  }

  /** Closest shore penalty for a point: 0 when clear, up to 1 inside the keep-out ring. */
  private shoreRisk(world: WorldState, x: number, y: number, hull: number): number {
    let worst = 0;
    for (const isl of world.islands) {
      const { d } = wd(isl.x, isl.y, x, y);
      const keep = isl.radius + hull + CLEARANCE;
      if (d < keep) worst = Math.max(worst, 1 - (d - isl.radius - hull * 0.6) / Math.max(1, keep - isl.radius - hull * 0.6));
    }
    return clamp(worst, 0, 1.4);
  }

  /** True when a straight shot between two points is blocked by an island. */
  private shotBlocked(world: WorldState, ax: number, ay: number, bx: number, by: number): boolean {
    const dx = wrapDelta(bx - ax, WORLD_SIZE);
    const dy = wrapDelta(by - ay, WORLD_SIZE);
    const l2 = dx * dx + dy * dy || 1;
    for (const isl of world.islands) {
      const px = wrapDelta(isl.x - ax, WORLD_SIZE);
      const py = wrapDelta(isl.y - ay, WORLD_SIZE);
      const t = clamp((px * dx + py * dy) / l2, 0, 1);
      if (Math.hypot(px - dx * t, py - dy * t) < isl.radius * 0.92) return true;
    }
    return false;
  }

  private pickTarget(world: WorldState, me: ShipState): ShipState | null {
    let best: ShipState | null = null;
    let bestScore = Infinity;
    for (const s of world.ships) {
      if (s.id === me.id || !s.alive || s.sinking > 0) continue;
      if (friendlyFireBlocked(me, s)) continue;
      const { d } = wd(me.x, me.y, s.x, s.y);
      // Spawn-protected ships cannot be hurt: only chase them when nothing else is around.
      let score = d + (s.invuln > 0 ? 2600 : 0);
      if (s.id === this.targetId) score -= 220; // stick with the current prey
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    this.targetId = best ? best.id : null;
    return best;
  }

  /** Pick the open heading closest to where we want to go, curving around any shore ahead. */
  private steer(world: WorldState, me: ShipState, want: number, speed: number): number {
    const look = 330 + speed * 0.95;
    let bestHeading = want;
    let bestCost = Infinity;
    for (let k = -14; k <= 14; k++) {
      const off = k * 0.2;
      const h = normalizeAngle(want + off);
      let risk = 0;
      for (let d = 70; d <= look; d += 70) {
        const r = this.shoreRisk(world, me.x + Math.cos(h) * d, me.y + Math.sin(h) * d, me.radius);
        risk = Math.max(risk, r * (1.15 - d / (look * 1.6)));
      }
      let cost = risk * 9 + Math.abs(off) * 1.15;
      // When the way ahead is blocked, keep curving the same way instead of dithering.
      if (risk > 0.05 && Math.sign(off) === this.lastSide) cost -= 0.35;
      if (cost < bestCost) {
        bestCost = cost;
        bestHeading = h;
      }
    }
    const off = angleDiff(want, bestHeading);
    if (Math.abs(off) > 0.25) this.lastSide = Math.sign(off) || this.lastSide;
    return bestHeading;
  }


  /** True when a drop sits too close to (or inside) a shore for the hull to sail through it safely. */
  private lootBeached(world: WorldState, l: LootItem, hull: number, ghost: boolean): boolean {
    if (ghost) return false; // /ghost sails straight through islands
    for (const isl of world.islands) {
      if (wd(isl.x, isl.y, l.x, l.y).d < isl.radius + hull + LOOT_SHORE_PAD) return true;
    }
    return false;
  }

  /**
   * Pick a loot drop to sail straight through, or null to keep the hunting/patrol course.
   * `course` is the heading toward the current goal, `goalDist` the distance to it.
   */
  private pickLoot(
    world: WorldState,
    me: ShipState,
    nowSec: number,
    course: number,
    goalDist: number,
    closeCombat: boolean,
  ): LootItem | null {
    let best: LootItem | null = null;
    let bestScore = Infinity;
    for (const l of world.loot) {
      if (!l.alive) continue;
      if (l.id === this.lootSkipId && nowSec < this.lootSkipUntil) continue;
      const { dx, dy, d } = wd(me.x, me.y, l.x, l.y);
      if (d > LOOT_PATH) continue;
      if (this.lootBeached(world, l, me.radius, Boolean(me.ghost))) continue;
      const off = Math.abs(angleDiff(course, Math.atan2(dy, dx)));
      const ahead = off < LOOT_CONE && d < goalDist + 60;
      let ok = false;
      if (d <= LOOT_CLOSE) {
        // Close drops: grab them unless we are in a knife fight and the drop is off to the side or behind.
        ok = !closeCombat || ahead || d <= 240 || (off < 1.15);
      } else if (ahead) {
        ok = true; // on the way to the prey anyway
      } else if (!closeCombat && d <= LOOT_CRUISE && off < 1.9) {
        ok = true; // cruising: sweep up nearby drops
      }
      if (!ok) continue;
      // Don't sail into a drop hidden behind an island.
      if (!me.ghost && this.shotBlocked(world, me.x, me.y, l.x, l.y)) continue;
      let score = d + off * 140;
      if (l.kind === 'gold') score -= 60 + Math.min(60, l.value); // rich gold is worth more
      // Fresh spill from a sink: several drops clustered together.
      let cluster = 0;
      for (const o of world.loot) {
        if (o !== l && o.alive && wd(o.x, o.y, l.x, l.y).d < 120) cluster++;
      }
      score -= Math.min(4, cluster) * 45;
      if (l.id === this.lootId) score -= 160; // stick with the drop we are already going for
      if (score < bestScore) {
        bestScore = score;
        best = l;
      }
    }
    if (best && best.id !== this.lootId) {
      this.lootId = best.id;
      this.lootSince = nowSec;
    }
    if (best && nowSec - this.lootSince > 6) {
      // Took too long to reach it (probably circling a shore): ignore it for a while.
      this.lootSkipId = best.id;
      this.lootSkipUntil = nowSec + 8;
      best = null;
    }
    if (!best) this.lootId = null;
    return best;
  }

  /** Build this tick's input for the local player's ship. `base` supplies aim coordinates only. */
  compute(world: WorldState, base: InputState, nowSec: number): InputState {
    const out = emptyInput();
    out.aimX = base.aimX;
    out.aimY = base.aimY;
    const me = world.ships.find((s) => s.id === world.playerId);
    if (!me || !me.alive || me.sinking > 0) {
      this.state = 'idle';
      return out;
    }
    const stats = computeStats(me);
    const speed = Math.hypot(me.vx, me.vy);

    // Stuck recovery: barely moved for ~1.6s while driving, so back off and swing away.
    if (nowSec < this.recoverUntil) {
      this.state = 'recover';
      out.thrust = -0.35;
      out.turn = this.recoverTurn;
      return out;
    }
    if (!this.probeAt || nowSec - this.probeAt > 3) {
      this.probeAt = nowSec;
      this.probeX = me.x;
      this.probeY = me.y;
    } else if (nowSec - this.probeAt >= 1.6) {
      const moved = wd(this.probeX, this.probeY, me.x, me.y).d;
      this.probeAt = nowSec;
      this.probeX = me.x;
      this.probeY = me.y;
      if (moved < 40) {
        this.recoverUntil = nowSec + 1.1;
        this.recoverTurn = -this.lastSide || 1;
        this.lastSide = this.recoverTurn;
        this.state = 'recover';
        return out;
      }
    }

    const target = this.pickTarget(world, me);
    let want: number;
    let engageR = stats.cannonRange * 0.78;
    if (target) {
      this.state = 'hunt';
      const lead = clamp(wd(me.x, me.y, target.x, target.y).d / Math.max(300, stats.torpedoSpeed), 0, 1.2);
      const tx = target.x + target.vx * lead;
      const ty = target.y + target.vy * lead;
      const { dx, dy, d } = wd(me.x, me.y, tx, ty);
      const bearing = Math.atan2(dy, dx);
      // Far: run straight at it. Close: swing broadside so the guns bear.
      const side = angleDiff(me.angle, bearing) >= 0 ? 1 : -1; // +1 = target on starboard
      const k = clamp((engageR * 1.7 - d) / (engageR * 0.9), 0, 1);
      want = normalizeAngle(bearing - side * (Math.PI / 2) * k);
    } else {
      this.state = 'patrol';
      let wp = PATROL[this.patrolIdx % PATROL.length]!;
      if (wd(me.x, me.y, wp[0], wp[1]).d < 380) {
        this.patrolIdx++;
        wp = PATROL[this.patrolIdx % PATROL.length]!;
      }
      const { dx, dy } = wd(me.x, me.y, wp[0], wp[1]);
      want = Math.atan2(dy, dx);
    }

    // Loot: sail straight through drops that are close, on the way, or nearby while cruising.
    const goalDist = target ? wd(me.x, me.y, target.x, target.y).d : Infinity;
    const closeCombat = Boolean(target) && goalDist < engageR * 1.35;
    const drop = this.pickLoot(world, me, nowSec, want, goalDist, closeCombat);
    if (drop) {
      const { dx, dy } = wd(me.x, me.y, drop.x, drop.y);
      want = Math.atan2(dy, dx);
      this.state = 'loot';
    }

    const heading = this.steer(world, me, want, speed);
    const err = angleDiff(me.angle, heading);
    out.turn = clamp(err * 2.8, -1, 1);
    // Full steam ahead; ease off only when the bow is far off the line so we do not orbit.
    out.thrust = Math.abs(err) > 1.7 ? 0.45 : 1;

    // Weapons: any valid, unprotected enemy in an arc gets the broadside.
    const reach = stats.cannonRange * 0.95;
    const torpReach = Math.min(1250, stats.torpedoSpeed * (me.godMode ? GOD.homingLife : 3.1) * 0.8);
    const portAng = me.angle - Math.PI / 2;
    const starAng = me.angle + Math.PI / 2;
    let wantPort = false;
    let wantStar = false;
    let wantTorp = false;
    for (const s of world.ships) {
      if (s.id === me.id || !s.alive || s.sinking > 0 || s.invuln > 0) continue;
      if (friendlyFireBlocked(me, s)) continue;
      const { d } = wd(me.x, me.y, s.x, s.y);
      if (d > torpReach) continue;
      if (this.shotBlocked(world, me.x, me.y, s.x, s.y)) continue;
      const lead = d / Math.max(300, stats.cannonSpeed);
      const { dx, dy } = wd(me.x, me.y, s.x + (s.vx - me.vx * 0.22) * lead, s.y + (s.vy - me.vy * 0.22) * lead);
      const b = Math.atan2(dy, dx);
      if (d <= reach) {
        if (Math.abs(angleDiff(portAng, b)) < 0.3) wantPort = true;
        if (Math.abs(angleDiff(starAng, b)) < 0.3) wantStar = true;
      }
      // Torpedoes home in, so a rough forward bearing is enough.
      if (Math.abs(angleDiff(me.angle, b)) < 0.9) wantTorp = true;
    }
    if (wantPort && me.portReload <= 0.02 && nowSec - this.firedAt.port > 0.3) {
      out.firePort = true;
      this.firedAt.port = nowSec;
    }
    if (wantStar && me.starReload <= 0.02 && nowSec - this.firedAt.star > 0.3) {
      out.fireStarboard = true;
      this.firedAt.star = nowSec;
    }
    if (wantTorp && me.torpedoCharges > 0 && me.torpedoFireCd <= 0 && nowSec - this.firedAt.torp > 0.3) {
      out.fireTorpedo = true;
      this.firedAt.torp = nowSec;
    }
    return out;
  }
}
