import { BASE_SHIP, WORLD_SIZE } from './constants';
import { angleDiff, clamp, headingTo, wrapDist } from './math';
import type { createRng } from './rng';
import { cannonReloadFor, maxSpeedFor } from './shipStats';
import type { InputState, Island, Loot, ShipState, WorldState } from './types';
import { emptyInput } from './types';

type Rng = ReturnType<typeof createRng>;

interface AiMemory {
  fleeUntil: number;
  targetId: number | null;
  wanderAngle: number;
  nextRetarget: number;
}

const memories = new Map<number, AiMemory>();

export function resetAiMemory(): void {
  memories.clear();
}

function mem(ship: ShipState): AiMemory {
  let m = memories.get(ship.id);
  if (!m) {
    m = {
      fleeUntil: 0,
      targetId: null,
      wanderAngle: ship.angle,
      nextRetarget: 0,
    };
    memories.set(ship.id, m);
  }
  return m;
}

function nearestLoot(ship: ShipState, loot: Loot[]): Loot | null {
  let best: Loot | null = null;
  let bestD = Infinity;
  for (const l of loot) {
    if (!l.alive) continue;
    const { d } = wrapDist(ship.x, ship.y, l.x, l.y, WORLD_SIZE);
    if (d < bestD) {
      bestD = d;
      best = l;
    }
  }
  return best;
}

function threatScore(self: ShipState, other: ShipState): number {
  const { d } = wrapDist(self.x, self.y, other.x, other.y, WORLD_SIZE);
  if (d > 900) return -Infinity;
  const power = other.score + other.hull * 0.5 + other.tier * 40;
  const mine = self.score + self.hull * 0.5 + self.tier * 40;
  return power - mine - d * 0.05;
}

function pickTarget(self: ShipState, ships: ShipState[], personality: string, rng: Rng): ShipState | null {
  let best: ShipState | null = null;
  let bestScore = -Infinity;
  for (const o of ships) {
    if (!o.alive || o.id === self.id || o.sinking > 0) continue;
    const { d } = wrapDist(self.x, self.y, o.x, o.y, WORLD_SIZE);
    if (d > 1100) continue;
    let s = 0;
    if (personality === 'hunter') {
      s = 200 - d * 0.15 + (o.score < self.score ? 80 : -40) + (1 - o.hull / o.maxHull) * 60;
    } else if (personality === 'trader') {
      // Prefer weaker, closer targets; avoid strong ships
      s = 100 - d * 0.2 + (self.score - o.score) * 0.4 - (o.tier > self.tier ? 120 : 0);
    } else {
      // scavenger — poke wounded / distracted
      s = 150 - d * 0.12 + (1 - o.hull / o.maxHull) * 140 - o.tier * 10;
    }
    s += (rng() - 0.5) * 20;
    if (s > bestScore) {
      bestScore = s;
      best = o;
    }
  }
  return best;
}

function islandBlock(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  islands: Island[],
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  const steps = Math.ceil(len / 40);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = ax + dx * t;
    const y = ay + dy * t;
    for (const isl of islands) {
      if (Math.hypot(x - isl.x, y - isl.y) < isl.radius + 8) return true;
    }
  }
  return false;
}

function leadShot(
  self: ShipState,
  target: ShipState,
  projectileSpeed: number,
): { x: number; y: number; t: number } {
  const { dx, dy, d } = wrapDist(self.x, self.y, target.x, target.y, WORLD_SIZE);
  const t = clamp(d / projectileSpeed, 0.05, 1.8);
  return {
    x: self.x + dx + target.vx * t,
    y: self.y + dy + target.vy * t,
    t,
  };
}

function steerAwayFromIslands(ship: ShipState, islands: Island[], desired: number): number {
  let ax = Math.cos(desired);
  let ay = Math.sin(desired);
  for (const isl of islands) {
    const { dx, dy, d } = wrapDist(ship.x, ship.y, isl.x, isl.y, WORLD_SIZE);
    const danger = isl.radius + ship.radius + 70;
    if (d < danger) {
      const push = (danger - d) / danger;
      ax -= (dx / (d || 1)) * push * 2.2;
      ay -= (dy / (d || 1)) * push * 2.2;
    }
  }
  return headingTo(ax, ay);
}

/**
 * Produce an InputState for a bot ship. Pure-ish: uses external memory map for short-term goals.
 */
export function thinkBot(world: WorldState, ship: ShipState, rng: Rng): InputState {
  const input = emptyInput();
  if (!ship.alive || ship.sinking > 0) return input;

  const personality = ship.personality ?? 'scavenger';
  const m = mem(ship);
  const now = world.time;

  // Low hull → flee
  const hullFrac = ship.hull / ship.maxHull;
  if (hullFrac < 0.35 || (personality === 'trader' && hullFrac < 0.55)) {
    m.fleeUntil = Math.max(m.fleeUntil, now + 2.5);
  }

  // Threat scan
  let worstThreat: ShipState | null = null;
  let worst = -Infinity;
  for (const o of world.ships) {
    if (!o.alive || o.id === ship.id) continue;
    const s = threatScore(ship, o);
    if (s > worst) {
      worst = s;
      worstThreat = o;
    }
  }
  if (worstThreat && worst > 40 && personality !== 'hunter') {
    m.fleeUntil = Math.max(m.fleeUntil, now + 1.8);
  }

  const fleeing = now < m.fleeUntil;
  let desiredAngle = ship.angle;
  let wantThrust = 0.85;

  if (fleeing && worstThreat) {
    const { dx, dy } = wrapDist(ship.x, ship.y, worstThreat.x, worstThreat.y, WORLD_SIZE);
    desiredAngle = headingTo(-dx, -dy);
    wantThrust = 1;
  } else {
    if (now >= m.nextRetarget) {
      m.nextRetarget = now + 0.6 + rng() * 0.8;
      const t = pickTarget(ship, world.ships, personality, rng);
      m.targetId = t?.id ?? null;
    }

    const target = world.ships.find((s) => s.id === m.targetId && s.alive) ?? null;
    const loot = nearestLoot(ship, world.loot);

    const preferLoot =
      personality === 'trader' ||
      personality === 'scavenger' ||
      !target ||
      ship.score < 120;

    if (preferLoot && loot) {
      const { dx, dy, d } = wrapDist(ship.x, ship.y, loot.x, loot.y, WORLD_SIZE);
      desiredAngle = headingTo(dx, dy);
      wantThrust = d > 40 ? 0.95 : 0.3;
      // scavengers still take potshots
      if (personality === 'scavenger' && target) {
        maybeFire(ship, target, world, input, rng);
      }
    } else if (target) {
      const lead = leadShot(ship, target, BASE_SHIP.cannonSpeed * 0.85);
      const { dx, dy, d } = wrapDist(ship.x, ship.y, lead.x, lead.y, WORLD_SIZE);
      const toTarget = headingTo(dx, dy);

      // Broadside geometry: want target off the beam (±90°)
      const portAlign = angleDiff(ship.angle - Math.PI / 2, toTarget);
      const starAlign = angleDiff(ship.angle + Math.PI / 2, toTarget);
      const usePort = Math.abs(portAlign) < Math.abs(starAlign);
      const beamHeading = usePort ? toTarget + Math.PI / 2 : toTarget - Math.PI / 2;

      if (d < 180) {
        // Too close — create space while keeping broadside
        desiredAngle = beamHeading + (usePort ? 0.4 : -0.4);
        wantThrust = 0.7;
      } else if (d > BASE_SHIP.cannonRange * 0.95) {
        desiredAngle = toTarget;
        wantThrust = 1;
      } else {
        desiredAngle = beamHeading;
        wantThrust = personality === 'hunter' ? 0.75 : 0.55;
      }

      maybeFire(ship, target, world, input, rng);

      // Torpedo when mostly bow-on and mid range
      const bowErr = Math.abs(angleDiff(ship.angle, toTarget));
      if (
        ship.torpedoReload <= 0 &&
        d > 140 &&
        d < BASE_SHIP.torpedoRange * 0.9 &&
        bowErr < 0.35 &&
        !islandBlock(ship.x, ship.y, target.x, target.y, world.islands)
      ) {
        input.fireTorpedo = true;
      }
    } else {
      m.wanderAngle += (rng() - 0.5) * 0.4;
      desiredAngle = m.wanderAngle;
      wantThrust = 0.55;
    }
  }

  desiredAngle = steerAwayFromIslands(ship, world.islands, desiredAngle);

  const err = angleDiff(ship.angle, desiredAngle);
  input.turn = clamp(err * 1.8, -1, 1);
  // Ease thrust when turning hard (weighty feel for bots too)
  input.thrust = wantThrust * (1 - Math.min(0.45, Math.abs(err) * 0.35));

  // Match player max speed awareness — don't overshoot into islands at full clip near edges of chase
  const spd = Math.hypot(ship.vx, ship.vy);
  if (spd > maxSpeedFor(ship) * 0.98) input.thrust *= 0.7;

  return input;
}

function maybeFire(
  ship: ShipState,
  target: ShipState,
  world: WorldState,
  input: InputState,
  rng: Rng,
): void {
  const lead = leadShot(ship, target, BASE_SHIP.cannonSpeed);
  const { dx, dy, d } = wrapDist(ship.x, ship.y, lead.x, lead.y, WORLD_SIZE);
  if (d > BASE_SHIP.cannonRange * 1.05) return;
  if (islandBlock(ship.x, ship.y, lead.x, lead.y, world.islands)) return;

  const toLead = headingTo(dx, dy);
  const portErr = Math.abs(angleDiff(ship.angle - Math.PI / 2, toLead));
  const starErr = Math.abs(angleDiff(ship.angle + Math.PI / 2, toLead));
  const aimSlop = 0.28 + rng() * 0.08;

  if (portErr < aimSlop && ship.portReload <= 0) {
    // Don't waste if reload just finished and target is weak angle — still fire
    if (portErr < starErr || ship.starReload > cannonReloadFor(ship) * 0.4) {
      input.firePort = true;
    }
  }
  if (starErr < aimSlop && ship.starReload <= 0) {
    if (starErr <= portErr || ship.portReload > cannonReloadFor(ship) * 0.4) {
      input.fireStarboard = true;
    }
  }

  // Opportunistic torpedo for hunters
  if (ship.personality === 'hunter' && ship.torpedoReload <= 0) {
    const bowErr = Math.abs(angleDiff(ship.angle, toLead));
    if (bowErr < 0.28 && d > 120 && d < BASE_SHIP.torpedoRange) {
      input.fireTorpedo = rng() < 0.55;
    }
  }
}
