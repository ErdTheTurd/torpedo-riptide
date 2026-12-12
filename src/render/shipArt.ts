import { resolveCosmetics } from '../game/cosmetics';
import { botDisplayParts } from '../game/names';
import { computeStats, mastsForTier } from '../game/shipStats';
import { teamColor } from '../game/teams';
import type { Island, LootKind, ShipState } from '../game/types';
import { boilOffset, drawInkHatching, hash2, inkStroke, wobblePolygon } from './handdrawn';
import { BOT_HULL_LIVERIES, P } from './palette';
import { SUN_SHADOW_X, SUN_SHADOW_Y } from './quality';
import { getHullSprite, getIslandSprite, getLootSprite } from './sprites';

/** Draw hand-illustrated island (2x offscreen cached sprite + live animated double surf foam rings). */
export function drawIsland(
  ctx: CanvasRenderingContext2D,
  isl: Island,
  time: number,
  reducedMotion: boolean,
  isHigh: boolean,
): void {
  const sprite = getIslandSprite(isl);
  ctx.drawImage(sprite.canvas, isl.x - sprite.cx, isl.y - sprite.cy, sprite.w, sprite.h);

  // Animated pulsing surf foam ring around coastline
  const pulse = reducedMotion ? 0 : Math.sin(time * 1.95 + isl.seed) * 2.8;
  ctx.save();
  ctx.translate(isl.x, isl.y);
  const ring1 = isl.verts.map((v) => ({
    x: Math.cos(v.a) * (v.r + 5.5 + pulse),
    y: Math.sin(v.a) * (v.r + 5.5 + pulse),
  }));
  wobblePolygon(ctx, ring1, 1.3, isl.seed + 22);
  inkStroke(ctx, P.foam, 2.2, 0.56 + (reducedMotion ? 0 : Math.sin(time * 1.95 + isl.seed) * 0.18));
  ctx.stroke();

  if (isHigh) {
    const pulse2 = reducedMotion ? 0 : Math.sin(time * 1.95 + isl.seed + 1.8) * 3.2;
    const ring2 = isl.verts.map((v) => ({
      x: Math.cos(v.a) * (v.r + 12.5 + pulse2),
      y: Math.sin(v.a) * (v.r + 12.5 + pulse2),
    }));
    wobblePolygon(ctx, ring2, 1.5, isl.seed + 29);
    inkStroke(ctx, P.foam, 1.3, 0.28);
    ctx.stroke();
  }
  ctx.restore();
}

/** Draw illustrated loot pickup (2x offscreen cached sprite + gentle swell bob & water ripple). */
export function drawLoot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  kind: LootKind,
  bob: number,
  time: number,
  reducedMotion: boolean,
): void {
  const bobY = reducedMotion ? 0 : Math.sin(time * 2.6 + bob) * 2.6;
  const ripple = reducedMotion ? 16 : 15 + Math.sin(time * 2.6 + bob) * 2.8;
  const sprite = getLootSprite(kind);

  ctx.save();
  ctx.translate(x, y + bobY);

  // Soft water ripple halo so loot reads unmistakably against the sea
  inkStroke(ctx, P.foam, 1.3, 0.42);
  ctx.beginPath();
  ctx.ellipse(0, 4, ripple, ripple * 0.68, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Powder keg subtle warm fuse glimmer / Gold subtle glint ticks
  ctx.drawImage(sprite.canvas, -sprite.cx, -sprite.cy, sprite.w, sprite.h);

  if (!reducedMotion && (kind === 'gold' || kind === 'powder')) {
    const g = 0.5 + 0.5 * Math.sin(time * 5.2 + bob);
    if (g > 0.65) {
      inkStroke(ctx, P.mustardLight, 1.5, g * 0.88);
      ctx.beginPath();
      const gx = kind === 'powder' ? 14 : 6;
      const gy = -10;
      ctx.moveTo(gx - 3.5, gy);
      ctx.lineTo(gx + 3.5, gy);
      ctx.moveTo(gx, gy - 3.5);
      ctx.lineTo(gx, gy + 3.5);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * Draw full top-down illustrated sailing ship:
 * - NW->SE soft painted shadow of hull & sails
 * - Wobbling sail water reflection (High)
 * - Pre-rendered high-res hull sprite (distinct tier + path silhouette)
 * - Accumulating damage decals, low-hull flickering fires, buff auras
 * - Subtle inked broadside charge aim arc while holding Q/E or click
 * - Dynamic segmented billowing/luffing sails with watercolor wash, cross-hatching, torn damage, & 10fps boil
 * - Wind-fluttering pennant & #1 Bounty Flag
 * - Sinking list/collapse + expanding swirl ring
 * - Crisp cream-with-dark-ink-outline nameplate, hull bar & hit marker X
 */
export function drawShip(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  time: number,
  windAngle: number,
  reducedMotion: boolean,
  isHigh: boolean,
  isPlayer: boolean,
  labelLift = 0,
  /** Team id when this ship is a teammate of the local player (0 = not an ally). */
  allyTeam = 0,
  /** /fleet escorts draw without a name plate or hull bar. */
  noLabel = false,
): void {
  const stats = computeStats(ship);
  const sinkT = ship.sinking;
  const ghostMul = ship.ghost && sinkT === 0 ? (isPlayer ? 0.56 : 0.46) : 1;
  const alpha =
    (sinkT > 0 ? Math.max(0, 1 - sinkT * 1.1) : ship.stealthTimer > 0 ? (isPlayer ? 0.58 : 0.24) : 1) * ghostMul;
  if (alpha <= 0.02) return;

  const L = ship.radius * 1.44;
  const W = ship.radius * 0.66;
  const masts = mastsForTier(ship.tier, ship.path);
  const boilFrame = isHigh && !reducedMotion ? Math.floor(time * 10) : -1;
  const cos = resolveCosmetics(ship.cosmetics);

  // Gentle swell bob + heel tilt + sinking list
  const bob = reducedMotion ? 0 : Math.sin(time * 2.2 + ship.bobPhase) * 0.022;
  const sinkScale = 1 - sinkT * 0.34;
  const heelSquash = 1 - Math.abs(ship.heel) * 0.08 - sinkT * 0.25;
  const heelShiftY = ship.heel * 3.2 + sinkT * 7;

  // 1. Expanding sinking swirl ring beneath sinking ship
  if (sinkT > 0) {
    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.rotate(time * 2.4);
    const swirlR = ship.radius * (0.9 + sinkT * 0.9);
    inkStroke(ctx, P.foam, 2.2, (1 - sinkT) * 0.72);
    ctx.beginPath();
    ctx.arc(0, 0, swirlR, 0, Math.PI * 1.55);
    ctx.stroke();
    inkStroke(ctx, P.ink, 1.5, (1 - sinkT) * 0.45);
    ctx.beginPath();
    ctx.arc(0, 0, swirlR * 0.72, Math.PI * 0.4, Math.PI * 1.85);
    ctx.stroke();
    ctx.restore();
  }

  // 2. Subtle inked broadside aim arc while charging Port or Starboard!
  if (sinkT === 0 && (ship.portCharge > 0 || ship.starCharge > 0)) {
    drawChargeAimArc(ctx, ship, stats.cannonRange, isPlayer);
  }

  // Spawn-protection ink ring in world space (readable on mottled sea; ends on fire)
  if (ship.invuln > 0 && sinkT === 0) {
    const pulse = reducedMotion ? 1 : 0.82 + 0.18 * Math.sin(time * 3.6 + ship.bobPhase);
    const fade = Math.min(1, ship.invuln / 1.25);
    const R = ship.radius * (2.15 + (1 - fade) * 0.25);
    ctx.save();
    ctx.translate(ship.x, ship.y);
    inkStroke(ctx, P.ink, 2.6, 0.42 * fade * pulse);
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.stroke();
    inkStroke(ctx, P.foam, 1.6, 0.55 * fade * pulse);
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.9, 0.15, Math.PI * 2 - 0.15);
    ctx.stroke();
    // Broken outer tick marks so it reads as hand-inked, not a UI halo
    inkStroke(ctx, P.inkSoft, 1.4, 0.35 * fade);
    ctx.beginPath();
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + time * 0.4;
      ctx.moveTo(Math.cos(a) * R * 1.08, Math.sin(a) * R * 1.08);
      ctx.lineTo(Math.cos(a) * R * 1.22, Math.sin(a) * R * 1.22);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Teammate: broken inked ring in the team color under the hull, so allies read at a glance.
  if (allyTeam > 0 && sinkT === 0) {
    const R = ship.radius * 1.6;
    const spin = reducedMotion ? 0 : time * 0.25;
    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.setLineDash([9, 7]);
    ctx.lineDashOffset = -spin * 40;
    inkStroke(ctx, P.ink, 4, 0.5);
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.stroke();
    inkStroke(ctx, teamColor(allyTeam), 2.2, 0.95);
    ctx.stroke();
    ctx.restore();
  }

  // God mode: plain inked gold ring with gaps, so everyone can tell (no glow).
  if (ship.godMode && sinkT === 0) {
    const R = ship.radius * 1.95;
    const spin = reducedMotion ? 0 : time * 0.6;
    ctx.save();
    ctx.translate(ship.x, ship.y);
    inkStroke(ctx, P.ink, 3.2, 0.45);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a0 = spin + (i / 4) * Math.PI * 2;
      ctx.moveTo(Math.cos(a0) * R, Math.sin(a0) * R);
      ctx.arc(0, 0, R, a0, a0 + Math.PI * 0.36);
    }
    ctx.stroke();
    inkStroke(ctx, P.mustardLight, 1.6, 0.8);
    ctx.stroke();
    ctx.restore();
  }

  // /angel: hand-inked ivory compass-halo with gold-leaf ticks, and feathered wing pennants off the stern.

  // /ghost: a hand-inked parchment outline and a few drifting wisps, so a phantom hull reads at a glance (no glow).
  if (ship.ghost && sinkT === 0) drawGhostMarks(ctx, ship, L, W, time, reducedMotion);

  // 3. Consistent NW->SE cast water shadow of hull & sails (world space)
  ctx.save();
  ctx.globalAlpha = alpha * 0.32;
  ctx.translate(ship.x + SUN_SHADOW_X * (9 + ship.tier * 2.5), ship.y + SUN_SHADOW_Y * (9 + ship.tier * 2.5));
  ctx.rotate(ship.angle);
  ctx.scale(sinkScale, sinkScale * heelSquash);
  ctx.fillStyle = '#071b23';
  ctx.beginPath();
  ctx.ellipse(0, 0, L * 1.06, W * 1.05, 0, 0, Math.PI * 2);
  ctx.fill();
  // Cast sail shadow down-right
  ctx.beginPath();
  ctx.ellipse(L * 0.1, W * 0.3, L * 0.52, W * 1.38, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 4. High-quality faint wobbling sail reflection in the water!
  if (isHigh && sinkT === 0 && Math.floor(time * 8) % 2 === 0) {
    ctx.save();
    ctx.globalAlpha = alpha * 0.14;
    const wob = reducedMotion ? 0 : Math.sin(time * 3.8 + ship.bobPhase) * 2.8;
    ctx.translate(ship.x + SUN_SHADOW_X * 14 + wob, ship.y + SUN_SHADOW_Y * 14);
    ctx.rotate(ship.angle);
    ctx.fillStyle = P.sail;
    ctx.beginPath();
    ctx.ellipse(0, W * 0.35, L * 0.48, W * 1.25, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 5. Ship Local Transform (Hull + Details + Sails + Pennants)
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(ship.x, ship.y);
  ctx.rotate(ship.angle + sinkT * 0.42);
  ctx.scale(sinkScale * (1 + bob), sinkScale * heelSquash * (1 - bob * 0.5));
  ctx.translate(0, heelShiftY);

  const spd = Math.hypot(ship.vx, ship.vy);

  // Subtle player beacon ring on water + Riptide slipstream aura
  if (isPlayer && sinkT === 0) {
    inkStroke(ctx, P.mustardLight, 1.5, 0.38);
    ctx.beginPath();
    ctx.ellipse(0, 0, L * 1.15, W * 1.38, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (ship.inCurrent && sinkT === 0) {
    inkStroke(ctx, P.foam, 1.6, 0.5);
    ctx.beginPath();
    ctx.moveTo(L * 1.12, 0);
    ctx.quadraticCurveTo(L * 0.6, -W * 1.3, -L * 0.45, -W * 1.45);
    ctx.moveTo(L * 1.12, 0);
    ctx.quadraticCurveTo(L * 0.6, W * 1.3, -L * 0.45, W * 1.45);
    ctx.stroke();
  }

  // Bow foam V-wave when underway
  if (spd > 28 && sinkT === 0) {
    const waveAlpha = Math.min(0.75, spd / 170);
    inkStroke(ctx, P.foam, 2.2, waveAlpha);
    ctx.beginPath();
    ctx.moveTo(L * 1.06, 0);
    ctx.quadraticCurveTo(L * 0.72, -W * 0.92, L * 0.16, -W * 1.28);
    ctx.moveTo(L * 1.06, 0);
    ctx.quadraticCurveTo(L * 0.72, W * 0.92, L * 0.16, W * 1.28);
    ctx.stroke();
  }

  // Pre-rendered 2x Illustrated Hull Sprite!
  const liveryIdx = ship.isEventGalleon ? 99 : isPlayer ? -1 : ship.colorSeed % BOT_HULL_LIVERIES.length;
  const hullSprite = getHullSprite(
    ship.tier,
    ship.path,
    liveryIdx,
    Boolean(ship.isEventGalleon),
    ship.radius,
    stats.cannonCount,
    ship.isEventGalleon ? null : cos.hull,
    ship.isEventGalleon ? null : cos.trim,
  );
  ctx.drawImage(hullSprite.canvas, -hullSprite.cx, -hullSprite.cy, hullSprite.w, hullSprite.h);

  if (!ship.isEventGalleon && cos.figurehead !== 'none' && sinkT === 0) {
    drawFigurehead(ctx, cos.figurehead, L, W, time, reducedMotion, cos.figureheadTint);
  }

  // Ironclad Brace active shield rim
  if (ship.braceTimer > 0 && sinkT === 0) {
    inkStroke(ctx, P.mustardLight, 3.0, 0.85);
    ctx.beginPath();
    ctx.ellipse(L * 0.08, 0, L * 1.18, W * 1.18, 0, -Math.PI * 0.62, Math.PI * 0.62);
    ctx.stroke();
    inkStroke(ctx, P.ink, 1.2, 0.75);
    ctx.stroke();
  }

  // Powder Keg active damage buff subtle warm brass trim glow
  if (ship.powderTimer > 0 && sinkT === 0) {
    const p = 0.55 + 0.35 * Math.sin(time * 9);
    inkStroke(ctx, P.rust, 2.4, p);
    ctx.beginPath();
    ctx.ellipse(0, 0, L * 1.08, W * 1.12, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Chain Shot loaded glint on gunports
  if (ship.chainShotReady && sinkT === 0) {
    inkStroke(ctx, P.mustardLight, 2.2, 0.8);
    ctx.beginPath();
    ctx.moveTo(-L * 0.5, -W * 1.06);
    ctx.lineTo(L * 0.5, -W * 1.06);
    ctx.moveTo(-L * 0.5, W * 1.06);
    ctx.lineTo(L * 0.5, W * 1.06);
    ctx.stroke();
  }

  // Accumulating Battle Damage Decals (scorch & splinter scars on deck)
  for (const dm of ship.damageMarks) {
    ctx.save();
    ctx.translate(dm.lx, dm.ly);
    ctx.rotate(dm.rot);
    if (dm.scorch) {
      ctx.fillStyle = 'rgba(13, 28, 34, 0.52)';
      ctx.beginPath();
      ctx.ellipse(0, 0, dm.size * 0.8, dm.size * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    inkStroke(ctx, P.ink, 1.5, 0.88);
    ctx.beginPath();
    ctx.moveTo(-dm.size * 0.65, -dm.size * 0.3);
    ctx.lineTo(dm.size * 0.65, dm.size * 0.3);
    ctx.moveTo(-dm.size * 0.45, dm.size * 0.45);
    ctx.lineTo(dm.size * 0.5, -dm.size * 0.35);
    ctx.stroke();
    ctx.restore();
  }

  // Flickering small deck fires when hull < 42%!
  const hpRatio = ship.hull / Math.max(1, ship.maxHull);
  if (hpRatio < 0.42 && sinkT === 0) {
    const fires = hpRatio < 0.22 ? 2 : 1;
    for (let f = 0; f < fires; f++) {
      const fx = f === 0 ? -L * 0.12 : L * 0.32;
      const fy = f === 0 ? W * 0.16 : -W * 0.14;
      const flick = reducedMotion ? 1 : 0.8 + 0.35 * Math.sin(time * 18 + f * 3 + ship.id);
      ctx.save();
      ctx.translate(fx, fy);
      ctx.fillStyle = P.rust;
      ctx.beginPath();
      ctx.arc(0, 0, 5.2 * flick, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = P.mustardLight;
      ctx.beginPath();
      ctx.arc(0, 0, 2.7 * flick, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 6. Dynamic Segmented Billowing & Luffing Sails (collapse inward when sinking!)
  const luff = reducedMotion ? 0 : Math.sin(time * 9 + ship.id) * Math.min(1, Math.abs(ship.angVel) * 0.75);
  const billow = (0.35 + ship.sailFill * 0.85) * (1 - sinkT * 0.9);
  const sailTorn = hpRatio < 0.55;

  // Fore triangular jib sail (non-Ironclad)
  if (ship.path !== 'ironclad' && sinkT < 0.85) {
    const jb = boilOffset(ship.id * 11, boilFrame, 0.7);
    ctx.beginPath();
    ctx.moveTo(L * 0.65, 0);
    ctx.quadraticCurveTo(
      L * 1.02,
      (W * 0.36 + luff * 3) * (1 - sinkT * 0.8) + jb.dy,
      L * 1.42,
      jb.dx * 0.4,
    );
    ctx.quadraticCurveTo(L * 1.0, W * 0.08, L * 0.65, 0);
    ctx.closePath();
    ctx.fillStyle = P.sail;
    ctx.fill();
    inkStroke(ctx, P.ink, 1.3, 0.88);
    ctx.stroke();
  }

  // Mast positions by tier
  const mastXs =
    masts === 1
      ? [L * 0.08]
      : masts === 2
        ? [L * 0.3, -L * 0.3]
        : [L * 0.44, L * 0.02, -L * 0.42];
  const botLiv = BOT_HULL_LIVERIES[ship.colorSeed % BOT_HULL_LIVERIES.length]!;
  const stripeColor = ship.isEventGalleon
    ? P.mustard
    : cos.flagColor
      ? cos.flagColor
      : isPlayer
        ? P.rust
        : ship.path === 'ironclad'
          ? P.iron
          : botLiv.flag;

  for (let m = 0; m < mastXs.length; m++) {
    const mx = mastXs[m]!;
    const isMain = masts === 1 || (masts === 2 && m === 0) || (masts === 3 && m === 1);
    const span = W * (isMain ? 1.56 : 1.24) * (ship.path === 'runner' ? 0.9 : 1) * (1 - sinkT * 0.65);
    const depth = (8.5 + billow * 13.5) * (isMain ? 1.14 : 0.92);
    const yardRot = clamp(-ship.angVel * 0.16, -0.32, 0.32);

    ctx.save();
    ctx.translate(mx, 0);
    ctx.rotate(yardRot);

    // Segmented billowing sail cloth with watercolor edge darkening, lee cross-hatching, & tear notches!
    const b0 = boilOffset(ship.id * 17 + m * 5, boilFrame, 0.95);
    const b1 = boilOffset(ship.id * 17 + m * 5 + 1, boilFrame, 0.95);
    const luffWave = luff * 3.8;

    ctx.beginPath();
    ctx.moveTo(0, -span);
    ctx.bezierCurveTo(
      depth + b0.dx,
      -span * 0.62 + luffWave,
      depth + b1.dx,
      span * 0.62 - luffWave,
      0,
      span,
    );
    // Trailing edge (adds jagged torn notch when damaged < 55% hull!)
    if (sailTorn && m === 0) {
      ctx.lineTo(depth * 0.22, span * 0.48);
      ctx.lineTo(depth * 0.58, span * 0.22);
      ctx.lineTo(depth * 0.16, -span * 0.04);
      ctx.quadraticCurveTo(depth * 0.3, -span * 0.55, 0, -span);
    } else {
      ctx.quadraticCurveTo(depth * 0.36, 0, 0, -span);
    }
    ctx.closePath();

    // Watercolor wash + stripe + hatching share ONE clip (was two clips and a new gradient per sail per frame).
    ctx.fillStyle = sailTorn ? P.sailTorn : P.sail;
    ctx.fill();
    ctx.save();
    ctx.clip();
    fillUnitWash(ctx, depth * 0.4, 0, span);
    ctx.strokeStyle = P.sailShade;
    ctx.lineWidth = 3.8;
    ctx.globalAlpha = 0.38;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Decorative path/faction sail stripe & lee cross-hatching clipped inside sail
    // Faction stripe / cosmetic sail pattern on main sail
    if (isMain) {
      if (cos.sailPattern === 'stripes') {
        ctx.fillStyle = cos.sailTint ?? stripeColor;
        ctx.globalAlpha = 0.42;
        for (const f of [-0.55, -0.18, 0.18, 0.55]) {
          ctx.fillRect(-1, span * f - span * 0.08, depth * 1.2, span * 0.12);
        }
        ctx.globalAlpha = 1;
      } else if (cos.sailPattern === 'patched') {
        ctx.globalAlpha = cos.sailTint ? 0.48 : 0.35;
        ctx.fillStyle = cos.sailTint ?? P.sailShade;
        ctx.fillRect(depth * 0.15, -span * 0.55, depth * 0.45, span * 0.35);
        ctx.fillStyle = cos.sailTint ? P.grassDark : P.paperDeep;
        ctx.fillRect(depth * 0.4, span * 0.05, depth * 0.4, span * 0.4);
        inkStroke(ctx, P.inkSoft, 1.1, 0.55);
        ctx.strokeRect(depth * 0.15, -span * 0.55, depth * 0.45, span * 0.35);
        ctx.strokeRect(depth * 0.4, span * 0.05, depth * 0.4, span * 0.4);
        ctx.globalAlpha = 1;
      } else if (cos.sailPattern === 'crest') {
        ctx.fillStyle = cos.sailTint ?? stripeColor;
        ctx.globalAlpha = 0.5;
        ctx.beginPath();
        ctx.arc(depth * 0.45, 0, span * 0.18, 0, Math.PI * 2);
        ctx.fill();
        inkStroke(ctx, P.ink, 1.3, 0.7);
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (cos.sailPattern === 'cross') {
        drawInkHatching(ctx, 0, -span * 0.7, depth, span * 1.4, 5.2, Math.PI * 0.22, cos.sailTint ?? P.ink, 0.22, false, ship.id + m);
      } else if (cos.sailPattern === 'bands') {
        ctx.fillStyle = cos.sailTint ?? stripeColor;
        ctx.globalAlpha = 0.4;
        for (const f of [-0.42, 0, 0.42]) {
          ctx.fillRect(-1, span * f - span * 0.1, depth * 1.15, span * 0.16);
        }
        ctx.globalAlpha = 1;
      } else if (cos.sailPattern === 'checks') {
        ctx.fillStyle = cos.sailTint ?? stripeColor;
        ctx.globalAlpha = 0.38;
        const cell = span * 0.28;
        for (let iy = -2; iy <= 2; iy++) {
          for (let ix = 0; ix <= 2; ix++) {
            if ((ix + iy + 10) % 2 !== 0) continue;
            ctx.fillRect(ix * cell * 0.55, iy * cell - cell * 0.35, cell * 0.5, cell * 0.55);
          }
        }
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = stripeColor;
        ctx.globalAlpha = ship.isEventGalleon ? 0.55 : isPlayer ? 0.35 : 0.25;
        ctx.fillRect(-2, -span * 0.24, depth * 1.3, span * 0.48);
        ctx.globalAlpha = 1;
      }
    }
    // Cloth panel seam lines
    inkStroke(ctx, P.sailShade, 0.95, 0.8);
    for (const f of [-0.52, 0, 0.52]) {
      ctx.beginPath();
      ctx.moveTo(0, span * f);
      ctx.lineTo(depth * 0.9, span * f);
      ctx.stroke();
    }
    // Cross-hatched lee shade on bottom half of sail (High quality)
    if (isHigh) {
      drawInkHatching(ctx, 0, span * 0.05, depth, span, 4.4, Math.PI * 0.26, P.ink, 0.15, false, ship.id + m);
    }
    ctx.restore();

    // Crisp hand-inked sail outline (re-stroke)
    inkStroke(ctx, P.ink, 1.85, 0.96);
    ctx.stroke();

    // Wooden yardarm spar & mast cap
    inkStroke(ctx, P.ink, 3.8, 0.96);
    ctx.beginPath();
    ctx.moveTo(-1, -span * 1.06);
    ctx.lineTo(-1, span * 1.06);
    ctx.stroke();
    inkStroke(ctx, P.deckPlank, 1.8, 0.95);
    ctx.beginPath();
    ctx.moveTo(-1, -span * 1.04);
    ctx.lineTo(-1, span * 1.04);
    ctx.stroke();

    ctx.fillStyle = P.deckDark;
    ctx.beginPath();
    ctx.arc(-1, 0, isMain ? 4.4 : 3.5, 0, Math.PI * 2);
    ctx.fill();
    inkStroke(ctx, P.ink, 1.4, 0.95);
    ctx.stroke();

    // Slowed by Chain Shot visual tangled chains on main yard
    if (isMain && ship.slowTimer > 0) {
      ctx.setLineDash([3, 3]);
      inkStroke(ctx, P.ironDark, 2.2, 0.9);
      ctx.beginPath();
      ctx.moveTo(-3, -span * 0.7);
      ctx.lineTo(depth * 0.6, span * 0.7);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Wind-fluttering swallowtail pennant atop mainmast!
    if (isMain && sinkT < 0.7) {
      const relWind = windAngle - ship.angle;
      const flutter = reducedMotion ? 0 : Math.sin(time * 9.5 + ship.id) * 3.2;
      ctx.save();
      ctx.rotate(relWind);
      const pLen = 19 + ship.tier * 3.2;
      ctx.fillStyle = ship.isBounty ? P.mustardLight : stripeColor;
      ctx.beginPath();
      ctx.moveTo(0, -3.4);
      ctx.quadraticCurveTo(pLen * 0.5, -4.6 + flutter, pLen, -2.5 + flutter * 1.2);
      ctx.lineTo(pLen * 0.74, flutter * 0.9);
      ctx.lineTo(pLen, 2.5 + flutter * 1.2);
      ctx.quadraticCurveTo(pLen * 0.5, 4.4 + flutter, 0, 3.4);
      ctx.closePath();
      ctx.fill();
      inkStroke(ctx, P.ink, 1.35, 0.96);
      ctx.stroke();

      // Bounty star mark on #1 leader's gold pennant!
      if (ship.isBounty) {
        ctx.fillStyle = P.rust;
        ctx.beginPath();
        ctx.arc(pLen * 0.35, flutter * 0.3, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();
  }

  // Hit flash impact overlay
  if (ship.hitFlash > 0.01) {
    ctx.fillStyle = P.paper;
    ctx.globalAlpha = ship.hitFlash * 0.52;
    ctx.beginPath();
    ctx.ellipse(0, 0, L * 1.05, W * 1.05, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // /angel: feathered ivory wing pennants off the stern quarters and an inked ivory compass-halo, over the hull so they read.
  if (ship.angelMode && !ship.godMode && sinkT === 0) drawAngelMarks(ctx, ship, L, W, time, reducedMotion, alpha);

  // 7. Brief Subtle Hit Marker X on damaged ships
  if (ship.hitMarkerTimer > 0) {
    const hmAlpha = Math.min(1, ship.hitMarkerTimer * 3.5);
    const s = ship.hitMarkerHeavy ? 13 : 9;
    ctx.save();
    ctx.translate(ship.x, ship.y);
    inkStroke(ctx, P.ink, 4.2, hmAlpha * 0.85);
    drawCross(ctx, s);
    inkStroke(ctx, ship.hitMarkerHeavy ? P.mustardLight : P.paper, 2.0, hmAlpha);
    drawCross(ctx, s);
    ctx.restore();
  }

  // 8. Upright Cream-with-Dark-Ink-Outline Nameplate & Hull Bar
  if (sinkT < 0.25 && !noLabel) {
    drawShipLabel(ctx, ship, L, isPlayer, labelLift, allyTeam);
  }
}

/** Same sunlit-to-shade wash as watercolorWashFill, built once in unit space and placed by transform. */
const unitWash = new WeakMap<CanvasRenderingContext2D, CanvasGradient>();
function fillUnitWash(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number): void {
  let grad = unitWash.get(ctx);
  if (!grad) {
    grad = ctx.createLinearGradient(-1, -1, 1, 1);
    grad.addColorStop(0, 'rgba(255, 248, 232, 0.14)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, 'rgba(13, 43, 54, 0.16)');
    unitWash.set(ctx, grad);
  }
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(radius, radius);
  ctx.fillStyle = grad;
  ctx.fillRect(-1.5, -1.5, 3, 3);
  ctx.restore();
}

/** measureText is slow-ish and labels repeat every frame; cache widths per font + text. */
const textWidthCache = new Map<string, number>();
function measureCached(ctx: CanvasRenderingContext2D, font: string, text: string): number {
  const key = font + '|' + text;
  let w = textWidthCache.get(key);
  if (w === undefined) {
    ctx.font = font;
    w = ctx.measureText(text).width;
    if (textWidthCache.size > 400) textWidthCache.clear();
    textWidthCache.set(key, w);
  }
  return w;
}

function drawCross(ctx: CanvasRenderingContext2D, s: number): void {
  const inner = s * 0.38;
  ctx.beginPath();
  ctx.moveTo(-s, -s);
  ctx.lineTo(-inner, -inner);
  ctx.moveTo(s, -s);
  ctx.lineTo(inner, -inner);
  ctx.moveTo(-s, s);
  ctx.lineTo(-inner, inner);
  ctx.moveTo(s, s);
  ctx.lineTo(inner, inner);
  ctx.stroke();
}

/** Subtle inked broadside aim arc drawn while charging Port or Starboard. */
function drawChargeAimArc(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  baseRange: number,
  isPlayer: boolean,
): void {
  const drawSide = (side: 'port' | 'starboard', charge: number) => {
    if (charge <= 0.02) return;
    const sideAngle = ship.angle + (side === 'port' ? -Math.PI / 2 : Math.PI / 2);
    const halfCone = (0.32 - charge * 0.19);
    const reach = baseRange * (0.72 + charge * 0.44);
    ctx.save();
    ctx.translate(ship.x, ship.y);
    // Faint watercolor aim wedge
    ctx.fillStyle = ship.chainShotReady
      ? 'rgba(227, 199, 126, 0.16)'
      : isPlayer
        ? 'rgba(236, 226, 204, 0.13)'
        : 'rgba(168, 75, 58, 0.12)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, reach, sideAngle - halfCone, sideAngle + halfCone);
    ctx.closePath();
    ctx.fill();

    // Inked dashed sightline edges + outer range arc
    ctx.setLineDash([7, 7]);
    inkStroke(ctx, ship.chainShotReady ? P.mustardLight : P.foam, 1.6, 0.5 + charge * 0.35);
    ctx.beginPath();
    ctx.moveTo(Math.cos(sideAngle - halfCone) * ship.radius, Math.sin(sideAngle - halfCone) * ship.radius);
    ctx.lineTo(Math.cos(sideAngle - halfCone) * reach, Math.sin(sideAngle - halfCone) * reach);
    ctx.moveTo(Math.cos(sideAngle + halfCone) * ship.radius, Math.sin(sideAngle + halfCone) * ship.radius);
    ctx.lineTo(Math.cos(sideAngle + halfCone) * reach, Math.sin(sideAngle + halfCone) * reach);
    ctx.stroke();

    ctx.setLineDash([]);
    inkStroke(ctx, ship.chainShotReady ? P.mustardLight : P.foam, 2.0, 0.55 + charge * 0.35);
    ctx.beginPath();
    ctx.arc(0, 0, reach, sideAngle - halfCone, sideAngle + halfCone);
    ctx.stroke();
    ctx.restore();
  };

  drawSide('port', ship.portCharge);
  drawSide('starboard', ship.starCharge);
}

/**
 * /angel marks, drawn like a chart illuminator's gold leaf: a thin ivory compass-halo ringed round the
 * hull with inked gold-ochre ticks at the compass points, and a pair of feathered ivory wing pennants
 * streaming from the stern quarters. Plain ink lines, no glow.
 */
function drawAngelMarks(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  L: number,
  W: number,
  time: number,
  reducedMotion: boolean,
  alpha = 1,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(ship.x, ship.y);
  ctx.rotate(ship.angle);

  // Wing pennants: a pair of ivory feathered wings springing from the stern quarters and swept back and
  // outward, with scalloped flight feathers along the trailing edge and fine bronze quill lines.
  const flap = reducedMotion ? 0 : Math.sin(time * 3.4 + ship.bobPhase) * 0.05;
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(1, side);
    ctx.rotate(flap * 0.6);
    ctx.beginPath();
    ctx.moveTo(-L * 0.42, W * 0.62);
    // Leading edge, curving out to the wingtip.
    ctx.quadraticCurveTo(-L * 0.62, W * 2.35, -L * 1.18, W * 3.25);
    // Trailing edge: flight feathers stepping back in toward the stern, each a rounded scallop.
    const tipX = -L * 1.18;
    const tipY = W * 3.25;
    const backX = -L * 0.98;
    const backY = W * 0.5;
    const feathers = 6;
    for (let i = 1; i <= feathers; i++) {
      const f0 = (i - 1) / feathers;
      const f1 = i / feathers;
      const ax = tipX + (backX - tipX) * f0;
      const ay = tipY + (backY - tipY) * f0;
      const bx = tipX + (backX - tipX) * f1;
      const by = tipY + (backY - tipY) * f1;
      const back = i === feathers ? 0.02 : 0.2;
      ctx.quadraticCurveTo((ax + bx) / 2 - L * back, (ay + by) / 2 + W * back * 0.7, bx, by);
    }
    ctx.quadraticCurveTo(-L * 0.66, W * 0.42, -L * 0.42, W * 0.62);
    ctx.closePath();
    ctx.fillStyle = P.paperWarm;
    ctx.globalAlpha = 0.94 * alpha;
    ctx.fill();
    ctx.globalAlpha = alpha;
    inkStroke(ctx, P.ink, 1.5, 0.92);
    ctx.stroke();
    // Quill lines from the leading edge back into each flight feather, plus a gold-leaf covert line.
    inkStroke(ctx, P.bronze, 1.0, 0.8);
    ctx.beginPath();
    for (let i = 1; i < feathers; i++) {
      const f = i / feathers;
      const bx = tipX + (backX - tipX) * f;
      const by = tipY + (backY - tipY) * f;
      ctx.moveTo(bx + L * 0.2, by + W * 0.42);
      ctx.quadraticCurveTo(bx + L * 0.1, by + W * 0.2, bx, by);
    }
    ctx.moveTo(-L * 0.5, W * 1.05);
    ctx.quadraticCurveTo(-L * 0.62, W * 1.95, -L * 0.98, W * 2.62);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();

  // Compass halo in world space (it does not heel with the hull), slowly turning.
  const R = ship.radius * 1.78;
  const spin = reducedMotion ? 0 : time * 0.18;
  ctx.save();
  ctx.translate(ship.x, ship.y);
  inkStroke(ctx, P.ink, 3.0, 0.38);
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.stroke();
  inkStroke(ctx, P.paperWarm, 1.5, 0.95);
  ctx.stroke();
  // Inner dotted ring, like the degree marks on an old compass rose.
  ctx.setLineDash([2.2, 5.5]);
  inkStroke(ctx, P.mustard, 1.2, 0.8);
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.86, spin, spin + Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  // Gold-leaf ticks: long at the four cardinal points, short in between.
  for (let i = 0; i < 8; i++) {
    const a = spin + (i / 8) * Math.PI * 2;
    const len = i % 2 === 0 ? R * 0.2 : R * 0.1;
    inkStroke(ctx, P.ink, 3.0, 0.45);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * (R + 1), Math.sin(a) * (R + 1));
    ctx.lineTo(Math.cos(a) * (R + len), Math.sin(a) * (R + len));
    ctx.stroke();
    inkStroke(ctx, i % 2 === 0 ? P.mustardLight : P.mustard, 1.5, 0.95);
    ctx.stroke();
  }
  ctx.restore();
}

/** Dashed parchment outline around a /ghost hull plus short ink wisps trailing astern. */
function drawGhostMarks(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  L: number,
  W: number,
  time: number,
  reducedMotion: boolean,
): void {
  ctx.save();
  ctx.translate(ship.x, ship.y);
  ctx.rotate(ship.angle);
  const drift = reducedMotion ? 0 : time * 14;
  ctx.setLineDash([11, 8]);
  ctx.lineDashOffset = -drift;
  inkStroke(ctx, P.ink, 3.4, 0.4);
  ctx.beginPath();
  ctx.ellipse(0, 0, L * 1.16, W * 1.46, 0, 0, Math.PI * 2);
  ctx.stroke();
  inkStroke(ctx, P.paperWarm, 1.7, 0.92);
  ctx.stroke();
  ctx.setLineDash([]);
  // Wisps: three wavering strokes behind the stern.
  for (let i = 0; i < 3; i++) {
    const y0 = (i - 1) * W * 0.72;
    const sway = reducedMotion ? 0 : Math.sin(time * 2.1 + i * 1.9 + ship.id) * 4;
    const len = L * (0.52 + hash2(ship.id, i, 5) * 0.34);
    inkStroke(ctx, P.paperWarm, 1.6, 0.55);
    ctx.beginPath();
    ctx.moveTo(-L * 1.12, y0);
    ctx.bezierCurveTo(-L * 1.12 - len * 0.3, y0 + sway, -L * 1.12 - len * 0.65, y0 - sway, -L * 1.12 - len, y0 + sway * 0.5);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Hand-inked ICBM lock: a wobbly rust ring with four turning brackets and a small parchment "ICBM LOCK" tag under the hull.
 * Drawn over whichever ship has a lock on it, so the player being targeted sees it on their own hull. `withRing` is false
 * while the diving warhead's own reticle is already on the ship.
 */
export function drawIcbmLock(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  time: number,
  reducedMotion: boolean,
  withRing: boolean,
): void {
  const R = ship.radius * 1.75 + 16;
  const spin = reducedMotion ? 0 : time * 1.15;
  const pulse = reducedMotion ? 1 : 1 + Math.sin(time * 7.5) * 0.035;
  if (withRing) {
    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.scale(pulse, pulse);
    ctx.rotate(spin);
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 0) inkStroke(ctx, P.paper, 6.4, 0.55);
      else inkStroke(ctx, P.rust, 2.8, 0.97);
      // Wobbly ring with two small gaps
      for (let seg = 0; seg < 2; seg++) {
        ctx.beginPath();
        const a0 = seg * Math.PI + 0.14;
        const a1 = seg * Math.PI + Math.PI - 0.14;
        const steps = 18;
        for (let i = 0; i <= steps; i++) {
          const a = a0 + ((a1 - a0) * i) / steps;
          const wob = 1 + (hash2(ship.id, i + seg * 19, 7) - 0.5) * 0.06;
          const px = Math.cos(a) * R * wob;
          const py = Math.sin(a) * R * wob;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      // Four brackets reaching in from the ring
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + 0.78;
        ctx.moveTo(Math.cos(a) * (R + 9), Math.sin(a) * (R + 9));
        ctx.lineTo(Math.cos(a) * (R - 11), Math.sin(a) * (R - 11));
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Parchment tag with a rust border, centred under the ring.
  const text = 'ICBM LOCK';
  const ty = ship.y + R + 17;
  ctx.save();
  ctx.font = '700 12.5px Fondamento, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 18;
  const blink = reducedMotion ? 1 : 0.78 + 0.22 * Math.sin(time * 6);
  ctx.globalAlpha = 0.95;
  ctx.fillStyle = P.paperWarm;
  ctx.beginPath();
  ctx.roundRect(ship.x - w / 2, ty - 10, w, 20, 3);
  ctx.fill();
  inkStroke(ctx, P.rust, 1.9, blink);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = P.rustDark;
  ctx.fillText(text, ship.x, ty + 0.5);
  ctx.restore();
}

function drawShipLabel(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  L: number,
  isPlayer: boolean,
  labelLift = 0,
  allyTeam = 0,
): void {
  const { base, isBot } = botDisplayParts(ship.name);
  const labelY = ship.y - L * 0.88 - 18 - labelLift;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const prefix = ship.isBounty ? '★ ' : '';
  const nameFont = isPlayer || ship.isEventGalleon ? '700 13.5px Fondamento, serif' : '600 12.5px "IM Fell English", serif';
  const tagFont = '600 10px "IM Fell English", serif';

  const fullName = prefix + base;
  const baseW = measureCached(ctx, nameFont, fullName);
  const tagText = isBot && !ship.isEventGalleon ? ' [BOT]' : allyTeam > 0 ? ' [ALLY]' : '';
  const tagW = tagText ? measureCached(ctx, tagFont, tagText) : 0;
  const totalW = baseW + tagW;
  const startX = ship.x - totalW / 2;

  // Subtle dark parchment pill backing for player, bounty leader, or treasure galleon
  if (isPlayer || ship.isBounty || ship.isEventGalleon) {
    const padX = 8;
    const pillH = 19;
    ctx.fillStyle = ship.isBounty || ship.isEventGalleon ? 'rgba(34, 24, 14, 0.72)' : 'rgba(13, 43, 54, 0.65)';
    ctx.beginPath();
    ctx.roundRect(startX - padX, labelY - pillH / 2, totalW + padX * 2, pillH, 4);
    ctx.fill();
    inkStroke(ctx, ship.isBounty || ship.isEventGalleon ? P.mustardLight : P.mustard, 1.3, 0.85);
    ctx.stroke();
  }

  // Name in warm cream/gold with crisp thick dark ink halo
  ctx.font = nameFont;
  ctx.textAlign = 'left';
  ctx.lineWidth = 4.2;
  ctx.strokeStyle = P.ink;
  ctx.strokeText(fullName, startX, labelY);
  ctx.fillStyle = ship.isBounty || ship.isEventGalleon ? P.mustardLight : isPlayer ? P.paperWarm : P.paper;
  ctx.fillText(fullName, startX, labelY);

  if (tagText) {
    ctx.font = tagFont;
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = P.ink;
    ctx.strokeText(tagText, startX + baseW, labelY + 0.5);
    ctx.fillStyle = allyTeam > 0 && !isBot ? teamColor(allyTeam) : '#c4baa3';
    ctx.fillText(tagText, startX + baseW, labelY + 0.5);
  }

  // Crisp hull bar directly beneath name
  const bw = Math.max(46, ship.radius * 1.55);
  const bh = ship.isEventGalleon ? 7 : 5.5;
  const bx = ship.x - bw / 2;
  const by = labelY + 11.5;
  const pct = Math.max(0, ship.hull / Math.max(1, ship.maxHull));
  ctx.fillStyle = 'rgba(13, 43, 54, 0.82)';
  ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
  ctx.fillStyle = ship.isEventGalleon ? P.mustardLight : isPlayer ? P.mustard : pct < 0.35 ? P.rust : '#8fb381';
  ctx.fillRect(bx, by, bw * pct, bh);
  inkStroke(ctx, P.ink, 1.2, 0.95);
  ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);

  ctx.restore();
}


function drawFigurehead(
  ctx: CanvasRenderingContext2D,
  kind: 'serpent' | 'albatross' | 'ram' | 'lantern' | 'anchor' | 'kraken' | 'swordfish' | 'barrel' | 'compass',
  L: number,
  W: number,
  time: number,
  reducedMotion: boolean,
  tint: string | null,
): void {
  const tip = L * 1.05;
  ctx.save();
  ctx.translate(tip, 0);
  if (kind === 'serpent') {
    if (tint) {
      inkStroke(ctx, tint, 3.8, 0.92);
      ctx.beginPath();
      ctx.moveTo(-8, 0);
      ctx.quadraticCurveTo(4, -10, 14, -2);
      ctx.quadraticCurveTo(8, 6, -2, 4);
      ctx.stroke();
    }
    inkStroke(ctx, P.ink, tint ? 1.5 : 2.2, 0.95);
    ctx.beginPath();
    ctx.moveTo(-8, 0);
    ctx.quadraticCurveTo(4, -10, 14, -2);
    ctx.quadraticCurveTo(8, 6, -2, 4);
    ctx.stroke();
    ctx.fillStyle = tint ?? P.grassDark;
    ctx.beginPath();
    ctx.arc(12, -2, 3.2, 0, Math.PI * 2);
    ctx.fill();
    inkStroke(ctx, P.ink, 1.2, 0.9);
    ctx.stroke();
  } else if (kind === 'albatross') {
    const flap = reducedMotion ? 0 : Math.sin(time * 4) * 2;
    inkStroke(ctx, P.ink, 1.8, 0.95);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(-10, -8 + flap, -22, -4 + flap);
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(-10, 8 - flap, -22, 4 - flap);
    ctx.stroke();
    ctx.fillStyle = P.paper;
    ctx.beginPath();
    ctx.arc(2, 0, 2.6, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'ram') {
    ctx.fillStyle = tint ?? P.bronze;
    ctx.beginPath();
    ctx.moveTo(-4, -W * 0.22);
    ctx.lineTo(12, 0);
    ctx.lineTo(-4, W * 0.22);
    ctx.closePath();
    ctx.fill();
    inkStroke(ctx, P.ink, 1.6, 0.95);
    ctx.stroke();
  } else if (kind === 'lantern') {
    const sway = reducedMotion ? 0 : Math.sin(time * 3.2) * 1.5;
    ctx.save();
    ctx.translate(6, sway);
    ctx.fillStyle = P.mustardLight;
    ctx.fillRect(-3, -2, 6, 8);
    inkStroke(ctx, P.ink, 1.4, 0.95);
    ctx.strokeRect(-3, -2, 6, 8);
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.lineTo(0, -8);
    ctx.stroke();
    ctx.restore();
  } else if (kind === 'anchor') {
    inkStroke(ctx, P.ink, 2.0, 0.95);
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(0, 8);
    ctx.moveTo(-7, 4);
    ctx.quadraticCurveTo(0, 12, 7, 4);
    ctx.moveTo(-5, -6);
    ctx.lineTo(5, -6);
    ctx.stroke();
  } else if (kind === 'kraken') {
    inkStroke(ctx, P.ink, 2.0, 0.95);
    ctx.beginPath();
    ctx.moveTo(-6, 2);
    ctx.quadraticCurveTo(2, -12, 14, -4);
    ctx.quadraticCurveTo(8, 2, 12, 8);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.quadraticCurveTo(6, 10, 11, 4);
    ctx.stroke();
  } else if (kind === 'swordfish') {
    inkStroke(ctx, P.ink, 1.8, 0.95);
    ctx.beginPath();
    ctx.moveTo(-6, 0);
    ctx.lineTo(16, 0);
    ctx.moveTo(-2, -5);
    ctx.quadraticCurveTo(4, 0, -2, 5);
    ctx.stroke();
  } else if (kind === 'barrel') {
    ctx.fillStyle = P.deck;
    ctx.beginPath();
    ctx.ellipse(4, 0, 7, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    inkStroke(ctx, P.ink, 1.5, 0.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-2, -6);
    ctx.lineTo(10, -6);
    ctx.moveTo(-2, 6);
    ctx.lineTo(10, 6);
    ctx.stroke();
  } else if (kind === 'compass') {
    inkStroke(ctx, P.ink, 1.6, 0.95);
    ctx.beginPath();
    ctx.arc(4, 0, 7, 0, Math.PI * 2);
    ctx.moveTo(4, -7);
    ctx.lineTo(4, 7);
    ctx.moveTo(-3, 0);
    ctx.lineTo(11, 0);
    ctx.stroke();
    ctx.fillStyle = P.mustard;
    ctx.beginPath();
    ctx.moveTo(4, -6);
    ctx.lineTo(6, 0);
    ctx.lineTo(4, 6);
    ctx.lineTo(2, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
