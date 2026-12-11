import { WORLD_SIZE } from './constants';
import { sampleCurrent } from './currents';
import { angleDiff, clamp, wrapDelta } from './math';
import type { Rng } from './rng';
import { computeStats } from './shipStats';
import type { InputState, ShipPath, ShipState, WorldState } from './types';
import { emptyInput } from './types';

function distWrapped(ax: number, ay: number, bx: number, by: number): { dx: number; dy: number; d: number } {
  const dx = wrapDelta(bx - ax, WORLD_SIZE);
  const dy = wrapDelta(by - ay, WORLD_SIZE);
  return { dx, dy, d: Math.hypot(dx, dy) };
}

export function chooseBotPath(bot: ShipState, rng: Rng): Exclude<ShipPath, 'none'> {
  switch (bot.personality) {
    case 'raider':
      return rng.next() < 0.78 ? 'gunner' : 'ironclad';
    case 'skirmisher':
      return rng.next() < 0.8 ? 'runner' : 'gunner';
    case 'ironram':
      return rng.next() < 0.85 ? 'ironclad' : 'gunner';
    case 'scavenger':
      return rng.next() < 0.65 ? 'runner' : 'gunner';
    case 'bountyhunter':
      return rng.pick(['gunner', 'runner', 'ironclad']);
    default:
      return rng.pick(['gunner', 'runner', 'ironclad']);
  }
}

export function isObscuredByFogOrSmoke(world: WorldState, target: ShipState, viewerDist: number): boolean {
  if (target.stealthTimer > 0 && viewerDist > 160) return true;
  if (world.activeEvent?.kind === 'fog') {
    const { d } = distWrapped(target.x, target.y, world.activeEvent.x, world.activeEvent.y);
    if (d < world.activeEvent.radius && viewerDist > 210) return true;
  }
  for (const c of world.smokeClouds) {
    const { d } = distWrapped(target.x, target.y, c.x, c.y);
    if (d < c.radius && viewerDist > 155) return true;
  }
  return false;
}

/** 0 = brand-new / protected soft target, 1 = fair game. Scales hunt pressure in the first minute. */
function preyPressure(world: WorldState, target: ShipState): number {
  if (target.invuln > 0) return 0;
  const grace = Math.max(0.25, world.runMods.botPreyGraceMult ?? 1);
  const softAge = 22 * grace;
  const ramp = 50 * grace;
  const softCapAge = 60 * grace;
  const age = Math.max(0, world.time - target.bornAt);
  // Brand-new ships are ignored so spawn remains learnable even if protection ends early.
  if (age < softAge) return 0;
  const ageFactor = Math.min(1, (age - softAge) / ramp);
  const sizeFactor = Math.min(1, 0.18 + target.tier * 0.25 + (target.radius / 58) * 0.28);
  // Tiny fresh hulls stay soft targets longer
  const softCap = target.tier <= 0 && age < softCapAge ? 0.42 : 1;
  return Math.max(0.05, Math.min(softCap, ageFactor * sizeFactor));
}


export function computeBotInput(
  world: WorldState,
  bot: ShipState,
  dt: number,
  rng: Rng,
): InputState {
  const input = emptyInput();
  if (!bot.alive || bot.sinking > 0) return input;

  // Event Treasure Galleon sails a majestic patrol loop and fires defensive broadsides
  if (bot.isEventGalleon) {
    return computeGalleonInput(world, bot);
  }

  const skill = bot.skill ?? 0.65;
  const aimMult = world.runMods.botAimMult ?? 1;
  const reactionMult = Math.max(0.35, world.runMods.botReactionMult ?? 1);
  const fireChargeMult = Math.max(0.35, world.runMods.botFireChargeMult ?? 1);
  const stats = computeStats(bot);
  const hpRatio = bot.hull / Math.max(1, bot.maxHull);

  // 1. Incoming torpedo dodge check (skill-weighted so some hits still land!)
  if (bot.aiDodgeTimer > 0) {
    bot.aiDodgeTimer -= dt;
  } else {
    for (const tor of world.torpedoes) {
      if (tor.ownerId === bot.id) continue;
      const { dx, dy, d } = distWrapped(tor.x, tor.y, bot.x, bot.y);
      if (d > 260) continue;
      const toBotAng = Math.atan2(dy, dx);
      if (Math.abs(angleDiff(tor.angle, toBotAng)) < 0.24) {
        if (rng.next() < 0.06 + skill * 0.14 * Math.min(1.4, aimMult)) {
          bot.aiDodgeTimer = 0.72;
          // Turn perpendicular to torpedo line
          const cross = Math.cos(tor.angle) * dy - Math.sin(tor.angle) * dx;
          bot.aiDodgeDir = cross >= 0 ? 1 : -1;
          // Runner bots may smoke-screen away from torpedoes
          if (bot.path === 'runner' && bot.abilityCooldown <= 0 && rng.next() < 0.55) {
            input.useAbility = true;
          }
        }
        break;
      }
    }
  }

  // 2. Periodic strategic decision
  bot.aiTimer -= dt;
  if (bot.aiTimer <= 0) {
    bot.aiTimer = rng.range(0.32, 0.72) * reactionMult;
    pickBotGoal(world, bot, hpRatio, rng);
  }

  const target =
    bot.aiTargetId !== null
      ? world.ships.find((s) => s.id === bot.aiTargetId && s.alive && s.sinking === 0 && !s.ghost)
      : undefined;

  let desiredAngle = bot.angle;
  let desiredThrust = 0.85;

  // Dodge overrides heading temporarily
  if (bot.aiDodgeTimer > 0) {
    desiredAngle = bot.angle + bot.aiDodgeDir * 1.25;
    desiredThrust = 1;
  } else if (bot.aiState === 'flee') {
    // Seek repair planks first, otherwise flee away from target
    const repair = findNearestLoot(world, bot, 'repair', 520);
    if (repair) {
      const { dx, dy } = distWrapped(bot.x, bot.y, repair.x, repair.y);
      desiredAngle = Math.atan2(dy, dx);
    } else if (target) {
      const { dx, dy } = distWrapped(bot.x, bot.y, target.x, target.y);
      desiredAngle = Math.atan2(-dy, -dx);
    }
    desiredThrust = 1;
    // Runner smokes to escape; Ironclad braces if cornered
    if (bot.abilityCooldown <= 0 && (bot.path === 'runner' || (bot.path === 'ironclad' && hpRatio < 0.35))) {
      input.useAbility = true;
    }
  } else if (bot.aiState === 'fight' && target) {
    const { dx, dy, d } = distWrapped(bot.x, bot.y, target.x, target.y);
    const pressure = preyPressure(world, target);
    if (pressure < 0.2 || isObscuredByFogOrSmoke(world, target, d)) {
      bot.aiState = 'loot';
      bot.aiTargetId = null;
    } else {
      const effSkill = Math.min(1.15, skill * (0.32 + 0.68 * pressure) * aimMult);
      const toTarget = Math.atan2(dy, dx);
      const wantsRam =
        (bot.path === 'ironclad' || bot.personality === 'ironram') &&
        (bot.tier >= target.tier || bot.braceTimer > 0) &&
        d < 340;

      if (wantsRam) {
        // Charge straight at target bow!
        desiredAngle = toTarget;
        desiredThrust = 1;
        if (bot.path === 'ironclad' && bot.abilityCooldown <= 0 && d < 240) {
          input.useAbility = true;
        }
      } else {
        const idealDist =
          bot.path === 'runner' || bot.personality === 'skirmisher'
            ? 250 + bot.tier * 18
            : 185 + bot.tier * 22;
        if (d > idealDist + 85) {
          desiredAngle = toTarget;
          desiredThrust = 1;
        } else {
          // Circle to bring loaded broadside to bear (favor side that is loaded!)
          const preferStarboard = bot.starReload <= bot.portReload;
          const orbitSign = preferStarboard ? -1 : 1;
          const offset = d < idealDist - 45 ? 1.85 : 1.38;
          desiredAngle = toTarget + orbitSign * offset;
          desiredThrust = 0.88;
        }
      }

      // Gunner pops Chain Shot when lined up for a broadside
      if (bot.path === 'gunner' && bot.abilityCooldown <= 0 && d < stats.cannonRange * 0.92 && !bot.chainShotReady) {
        input.useAbility = true;
      }

      // Broadside charging & firing logic
      const rel = angleDiff(bot.angle, toTarget);
      const portReady = bot.portReload <= 0;
      const starReady = bot.starReload <= 0;
      const inPortArc = Math.abs(angleDiff(rel, -Math.PI / 2)) < 0.48;
      const inStarArc = Math.abs(angleDiff(rel, Math.PI / 2)) < 0.48;

      if (bot.aiHoldSide !== 'none') {
        bot.aiHoldTime += dt;
        const wantCharge = (0.25 + effSkill * 0.48) * fireChargeMult;
        const stillInArc = bot.aiHoldSide === 'port' ? inPortArc : inStarArc;
        if (bot.aiHoldTime < wantCharge && stillInArc && d < stats.cannonRange * 1.15) {
          if (bot.aiHoldSide === 'port') input.holdPort = true;
          else input.holdStarboard = true;
        } else {
          // Release charge -> sim fires on release!
          bot.aiHoldSide = 'none';
          bot.aiHoldTime = 0;
        }
      } else if (d < stats.cannonRange * 1.05) {
        if (portReady && inPortArc) {
          if (effSkill > 0.55 && d > 170) {
            bot.aiHoldSide = 'port';
            bot.aiHoldTime = 0;
            input.holdPort = true;
          } else if (effSkill > 0.3 || rng.next() < pressure + 0.2) {
            input.firePort = true;
          }
        } else if (starReady && inStarArc) {
          if (effSkill > 0.55 && d > 170) {
            bot.aiHoldSide = 'starboard';
            bot.aiHoldTime = 0;
            input.holdStarboard = true;
          } else if (effSkill > 0.3 || rng.next() < pressure + 0.2) {
            input.fireStarboard = true;
          }
        }
      }

      // Torpedo lead shot — softer against fresh / small prey
      if (bot.torpedoCharges > 0 && bot.torpedoFireCd <= 0 && d < 480 && d > 85) {
        const travelT = d / stats.torpedoSpeed;
        const leadX = target.x + target.vx * travelT * (0.45 + effSkill * 0.45);
        const leadY = target.y + target.vy * travelT * (0.45 + effSkill * 0.45);
        const leadAng = Math.atan2(wrapDelta(leadY - bot.y, WORLD_SIZE), wrapDelta(leadX - bot.x, WORLD_SIZE));
        const aimArc = Math.max(0.05, (0.1 + 0.12 * effSkill) / Math.max(0.6, aimMult));
        if (
          Math.abs(angleDiff(bot.angle, leadAng)) < aimArc &&
          (effSkill > 0.4 || rng.next() < pressure)
        ) {
          input.fireTorpedo = true;
        }
      }
    }
  } else {
    // Loot or Roam — look for high-value loot or ride favorable riptide current
    const wantKind = hpRatio < 0.65 ? 'repair' : undefined;
    const loot = findNearestLoot(world, bot, wantKind, 620) ?? findNearestLoot(world, bot, undefined, 780);
    if (loot) {
      const { dx, dy } = distWrapped(bot.x, bot.y, loot.x, loot.y);
      desiredAngle = Math.atan2(dy, dx);
      desiredThrust = 0.92;
    } else {
      // Gently ride current if inside one, otherwise meander
      const cur = sampleCurrent(world.currents, bot.x, bot.y);
      if (cur.inCurrent) {
        desiredAngle = cur.tangentAngle;
      } else {
        desiredAngle = bot.angle + Math.sin(world.time * 0.55 + bot.id) * 0.45;
      }
      desiredThrust = 0.78;
    }
  }

  // 3. Island & whirlpool eye avoidance
  const lookAhead = bot.radius + 98;
  const fx = bot.x + Math.cos(bot.angle) * lookAhead;
  const fy = bot.y + Math.sin(bot.angle) * lookAhead;
  for (const isl of world.islands) {
    const { dx, dy, d } = distWrapped(isl.x, isl.y, fx, fy);
    if (d < isl.radius + bot.radius + 36) {
      desiredAngle = Math.atan2(dy, dx);
      desiredThrust = 0.78;
      break;
    }
  }
  if (world.activeEvent?.kind === 'whirlpool') {
    const { dx, dy, d } = distWrapped(world.activeEvent.x, world.activeEvent.y, bot.x, bot.y);
    if (d < world.activeEvent.radius * 0.68) {
      // Slingshot tangent outward!
      desiredAngle = Math.atan2(dy, dx) + 0.55;
      desiredThrust = 1;
    }
  }

  const diff = angleDiff(bot.angle, desiredAngle);
  input.turn = clamp(diff * 2.1, -1, 1);
  input.thrust = desiredThrust;
  return input;
}

function computeGalleonInput(world: WorldState, galleon: ShipState): InputState {
  const input = emptyInput();
  // Sail a grand stately loop around the chart avoiding islands
  let desiredAngle = galleon.angle + 0.14;
  for (const isl of world.islands) {
    const { dx, dy, d } = distWrapped(isl.x, isl.y, galleon.x, galleon.y);
    if (d < isl.radius + galleon.radius + 110) {
      desiredAngle = Math.atan2(dy, dx);
      break;
    }
  }
  input.turn = clamp(angleDiff(galleon.angle, desiredAngle) * 1.4, -0.7, 0.7);
  input.thrust = 0.58;

  // Fire defensive broadsides at any attacker within range
  for (const s of world.ships) {
    if (s.id === galleon.id || !s.alive || s.sinking > 0 || s.invuln > 0 || s.ghost) continue;
    const { dx, dy, d } = distWrapped(galleon.x, galleon.y, s.x, s.y);
    if (d > 460 || isObscuredByFogOrSmoke(world, s, d)) continue;
    const rel = angleDiff(galleon.angle, Math.atan2(dy, dx));
    if (galleon.portReload <= 0 && Math.abs(angleDiff(rel, -Math.PI / 2)) < 0.5) {
      input.firePort = true;
    }
    if (galleon.starReload <= 0 && Math.abs(angleDiff(rel, Math.PI / 2)) < 0.5) {
      input.fireStarboard = true;
    }
  }
  return input;
}

function findNearestLoot(
  world: WorldState,
  bot: ShipState,
  preferredKind: string | undefined,
  maxDist: number,
) {
  let best = null;
  let bestD = maxDist;
  for (const l of world.loot) {
    if (!l.alive) continue;
    if (preferredKind && l.kind !== preferredKind) continue;
    const { d } = distWrapped(bot.x, bot.y, l.x, l.y);
    if (d < bestD) {
      bestD = d;
      best = l;
    }
  }
  return best;
}

function pickBotGoal(world: WorldState, bot: ShipState, hpRatio: number, rng: Rng): void {
  const early = world.time < 50 ? 0.62 + (world.time / 50) * 0.38 : 1;
  const aggroMult = world.runMods.botAggroMult ?? 1;
  const aggro =
    (bot.personality === 'raider' || bot.personality === 'ironram' || bot.personality === 'bountyhunter'
      ? 680
      : bot.personality === 'hunter' || bot.personality === 'skirmisher'
        ? 560
        : 380) *
    early *
    aggroMult;

  // Low hull -> flee from threats!
  if (hpRatio < 0.34) {
    const threat = findBestTarget(world, bot, 520, true);
    if (threat) {
      bot.aiState = 'flee';
      bot.aiTargetId = threat.id;
      return;
    }
  }

  // Event Treasure Galleon attraction!
  if (world.activeEvent?.kind === 'galleon' && world.activeEvent.galleonShipId !== null && hpRatio > 0.52) {
    const g = world.ships.find((s) => s.id === world.activeEvent!.galleonShipId && s.alive);
    if (g) {
      const { d } = distWrapped(bot.x, bot.y, g.x, g.y);
      if (d < 980 && (bot.personality === 'bountyhunter' || bot.personality === 'raider' || rng.next() < 0.45)) {
        bot.aiState = 'fight';
        bot.aiTargetId = g.id;
        return;
      }
    }
  }

  const target = findBestTarget(world, bot, aggro, false);
  if (target) {
    // Outmatched check: much weaker ship flees from a huge ship unless ironram/bountyhunter
    if (target.tier - bot.tier >= 2 && hpRatio < 0.72 && bot.personality !== 'bountyhunter') {
      bot.aiState = 'flee';
      bot.aiTargetId = target.id;
      return;
    }
    bot.aiState = 'fight';
    bot.aiTargetId = target.id;
    return;
  }

  bot.aiState = 'loot';
  bot.aiTargetId = null;
}

function findBestTarget(
  world: WorldState,
  bot: ShipState,
  maxRange: number,
  nearestOnly: boolean,
): ShipState | null {
  let best: ShipState | null = null;
  let bestScore = -Infinity;

  for (const s of world.ships) {
    if (s.id === bot.id || !s.alive || s.sinking > 0) continue;
    if (s.ghost) continue; // /ghost: bots cannot see a phantom hull
    const pressure = preyPressure(world, s);
    if (pressure <= 0) continue; // ignore protected / brand-new ships
    const { d } = distWrapped(bot.x, bot.y, s.x, s.y);
    const range =
      (s.isBounty && bot.personality === 'bountyhunter' ? maxRange * 1.45 : maxRange) *
      (0.55 + 0.45 * pressure);
    if (d > range) continue;
    if (isObscuredByFogOrSmoke(world, s, d)) continue;

    if (nearestOnly) {
      const sc = -d;
      if (sc > bestScore) {
        bestScore = sc;
        best = s;
      }
      continue;
    }

    let sc = -d * (1.15 - 0.35 * pressure);
    // Prioritize bounty leader!
    if (s.isBounty) sc += bot.personality === 'bountyhunter' ? 320 : 140;
    // Prioritize wounded ships for hunters
    const sHp = s.hull / Math.max(1, s.maxHull);
    if (sHp < 0.55) sc += (1 - sHp) * (bot.personality === 'hunter' ? 240 : 110);
    // Treasure Galleon jackpot
    if (s.isEventGalleon) sc += 180;
    // Difficulty: hunt the player harder on higher settings
    if (s.id === world.playerId) sc += world.runMods.botHuntPlayerBias ?? 0;
    // Soften pursuit of small / fresh ships so the first minute stays learnable
    sc *= 0.35 + 0.65 * pressure;

    if (sc > bestScore) {
      bestScore = sc;
      best = s;
    }
  }
  return best;
}
