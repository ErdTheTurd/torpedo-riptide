import type { Island, LootKind, ShipPath } from '../game/types';
import {
  drawInkHatching,
  hash2,
  inkStroke,
  periodicNoise2D,
  variableInkLoop,
  watercolorWashFill,
  wobblePolygon,
} from './handdrawn';
import { BOT_HULL_LIVERIES, P } from './palette';

export interface CachedSprite {
  canvas: HTMLCanvasElement;
  w: number; // logical world width
  h: number; // logical world height
  cx: number; // logical anchor x
  cy: number; // logical anchor y
}

const SPRITE_SCALE = 2; // Pre-render at 2x resolution for crisp ink lines!

const hullCache = new Map<string, CachedSprite>();
const lootCache = new Map<LootKind, CachedSprite>();
const islandCache = new Map<number, CachedSprite>();
let seaWashTile: HTMLCanvasElement | null = null;
let paperTile: HTMLCanvasElement | null = null;
let cloudSprites: HTMLCanvasElement[] | null = null;

export function clearIslandSprites(): void {
  islandCache.clear();
}

/** Pre-bake shared environmental & loot sprites once at startup (< 35ms total). */
export function warmStartupSprites(): void {
  getSeaWashTile();
  getPaperGrainTile();
  getCloudShadowSprites();
  (['gold', 'repair', 'powder', 'torpedo'] as LootKind[]).forEach((k) => getLootSprite(k));
  // Pre-bake player tier 0 sloop so frame 1 is instant
  getHullSprite(0, 'none', -1, false, 30, 2);
}

/** 512x512 seamless watercolor sea wash tile (deep trenches + lighter turquoise swells). */
export function getSeaWashTile(): HTMLCanvasElement {
  if (seaWashTile) return seaWashTile;
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  // Base sea deep rgb (16, 53, 64) -> mid (24, 73, 85) -> light swell (36, 94, 107)
  const p1 = 4;
  const p2 = 8;
  const p3 = 16;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n1 = periodicNoise2D(u * p1, v * p1, p1, 11);
      const n2 = periodicNoise2D(u * p2, v * p2, p2, 37);
      const n3 = periodicNoise2D(u * p3, v * p3, p3, 83);
      const val = n1 * 0.56 + n2 * 0.3 + n3 * 0.14;

      // Subtle watercolor wet-edge darkening around mid-contour bands
      const edgeBand = Math.exp(-Math.pow((val - 0.52) / 0.045, 2)) * 0.16;
      const t = Math.max(0, Math.min(1, (val - 0.22) * 1.55));
      const r = 14 + t * 23 - edgeBand * 12;
      const g = 50 + t * 43 - edgeBand * 16;
      const b = 61 + t * 44 - edgeBand * 14;

      // Subtle paper-tooth micro grain baked into wash
      const grain = (hash2(x, y, 5) - 0.5) * 4.5;
      const idx = (y * size + x) * 4;
      d[idx] = Math.max(0, Math.min(255, r + grain));
      d[idx + 1] = Math.max(0, Math.min(255, g + grain));
      d[idx + 2] = Math.max(0, Math.min(255, b + grain));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  seaWashTile = c;
  return c;
}

/** 256x256 seamless aged nautical chart paper grain tile. */
export function getPaperGrainTile(): HTMLCanvasElement {
  if (paperTile) return paperTile;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = hash2(x, y, 91);
      const fiber = hash2(x >> 2, y, 17);
      const v = n * 0.65 + fiber * 0.35;
      const idx = (y * size + x) * 4;
      if (v > 0.54) {
        d[idx] = 236;
        d[idx + 1] = 224;
        d[idx + 2] = 198;
        d[idx + 3] = Math.round((v - 0.54) * 32);
      } else {
        d[idx] = 10;
        d[idx + 1] = 32;
        d[idx + 2] = 40;
        d[idx + 3] = Math.round((0.54 - v) * 26);
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  paperTile = c;
  return c;
}

/** 3 soft watercolor cloud shadow sprites for High quality drifting atmosphere. */
export function getCloudShadowSprites(): HTMLCanvasElement[] {
  if (cloudSprites) return cloudSprites;
  cloudSprites = [];
  for (let s = 0; s < 3; s++) {
    const w = 360;
    const h = 240;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    const puffs = 6 + s;
    for (let i = 0; i < puffs; i++) {
      const px = w * (0.25 + hash2(i, s, 21) * 0.5);
      const py = h * (0.28 + hash2(i, s, 43) * 0.44);
      const pr = 52 + hash2(i, s, 67) * 58;
      const grad = ctx.createRadialGradient(px, py, pr * 0.15, px, py, pr);
      grad.addColorStop(0, 'rgba(8, 26, 34, 0.11)');
      grad.addColorStop(0.65, 'rgba(8, 26, 34, 0.065)');
      grad.addColorStop(1, 'rgba(8, 26, 34, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }
    cloudSprites.push(c);
  }
  return cloudSprites;
}

/** Sample smooth ship hull contour points (bow at +x, stern at -x). */
function buildHullPoints(
  L: number,
  W: number,
  path: ShipPath,
  tier: number,
  isGalleon: boolean,
): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  const bowTip = path === 'runner' ? L * 1.15 : path === 'ironclad' ? L * 1.12 : L * 1.04;
  const sternFlat = isGalleon || tier >= 2 || path === 'ironclad' ? 0.62 : 0.44;
  const waistW = path === 'runner' ? W * 0.86 : path === 'ironclad' ? W * 1.08 : isGalleon ? W * 1.1 : W;

  // Clockwise starting from bow tip
  pts.push({ x: bowTip, y: 0 });
  pts.push({ x: L * 0.68, y: waistW * 0.62 });
  pts.push({ x: L * 0.25, y: waistW * 0.96 });
  pts.push({ x: -L * 0.28, y: waistW * 0.96 });
  pts.push({ x: -L * 0.72, y: waistW * 0.78 });
  pts.push({ x: -L * 0.95, y: waistW * sternFlat });
  pts.push({ x: -L * 1.0, y: 0 });
  pts.push({ x: -L * 0.95, y: -waistW * sternFlat });
  pts.push({ x: -L * 0.72, y: -waistW * 0.78 });
  pts.push({ x: -L * 0.28, y: -waistW * 0.96 });
  pts.push({ x: L * 0.25, y: -waistW * 0.96 });
  pts.push({ x: L * 0.68, y: -waistW * 0.62 });
  return pts;
}

function traceSmoothLoop(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>): void {
  const n = pts.length;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    if (i === 0) ctx.moveTo(mx, my);
    else ctx.quadraticCurveTo(a.x, a.y, mx, my);
  }
  const p0 = pts[0]!;
  const p1 = pts[1]!;
  ctx.quadraticCurveTo(p0.x, p0.y, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
  ctx.closePath();
}

/**
 * Pre-renders a detailed illustrated top-down ship hull sprite at 2x resolution.
 * Keyed by (tier, path, liveryIndex, isGalleon, cannonCount) so rendering is a single drawImage!
 */
export function getHullSprite(
  tier: number,
  path: ShipPath,
  liveryIdx: number, // -1 for player, 0..4 for bots, 99 for treasure galleon
  isGalleon: boolean,
  radius: number,
  cannonCount: number,
  hullOverride: string | null = null,
  trimOverride: string | null = null,
): CachedSprite {
  const rKey = Math.round(radius);
  const key = `${tier}:${path}:${liveryIdx}:${isGalleon ? 1 : 0}:${rKey}:${cannonCount}:${hullOverride ?? ''}:${trimOverride ?? ''}`;
  const existing = hullCache.get(key);
  if (existing) return existing;

  const L = rKey * 1.44;
  const W = rKey * 0.66;
  const pad = Math.ceil(L * 0.68) + 24;
  const logicalW = Math.ceil((L + pad) * 2);
  const logicalH = Math.ceil((W + pad) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = logicalW * SPRITE_SCALE;
  canvas.height = logicalH * SPRITE_SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SPRITE_SCALE, SPRITE_SCALE);
  ctx.translate(logicalW / 2, logicalH / 2);

  const isPlayer = liveryIdx === -1;
  const botLiv = BOT_HULL_LIVERIES[Math.abs(liveryIdx) % BOT_HULL_LIVERIES.length]!;
  const hullColor = hullOverride
    ? hullOverride
    : isGalleon
      ? '#8d6426'
      : isPlayer
        ? P.rust
        : path === 'ironclad'
          ? P.iron
          : botLiv.hull;
  const trimColor = trimOverride
    ? trimOverride
    : isGalleon
      ? P.mustardLight
      : isPlayer
        ? P.mustardLight
        : botLiv.trim;

  const outerPts = buildHullPoints(L, W, path, tier, isGalleon);
  const innerPts = outerPts.map((p) => ({ x: p.x * 0.84, y: p.y * 0.77 }));

  // 1. Bowsprit & rigging (and Runner dual bow torpedo tubes OR Ironclad spiked bronze ram!)
  const bowTipX = outerPts[0]!.x;
  if (path === 'ironclad') {
    // Heavy spiked bronze ram prow!
    ctx.beginPath();
    ctx.moveTo(bowTipX - 4, -W * 0.3);
    ctx.lineTo(bowTipX + L * 0.34, 0);
    ctx.lineTo(bowTipX - 4, W * 0.3);
    ctx.closePath();
    watercolorWashFill(ctx, P.bronze, P.ink, bowTipX + 8, 0, W * 0.5, 3, 0.35);
    inkStroke(ctx, P.ink, 2.0, 0.96);
    ctx.stroke();
    // Center bronze ridge highlight
    inkStroke(ctx, P.mustardLight, 1.3, 0.7);
    ctx.beginPath();
    ctx.moveTo(bowTipX - 2, 0);
    ctx.lineTo(bowTipX + L * 0.3, 0);
    ctx.stroke();
  } else {
    // Wooden bowsprit spar with dolphin striker rigging
    inkStroke(ctx, P.ink, 4.4, 0.95);
    ctx.beginPath();
    ctx.moveTo(L * 0.65, 0);
    ctx.lineTo(L * 1.48, 0);
    ctx.stroke();
    inkStroke(ctx, P.deckPlank, 2.4, 0.95);
    ctx.beginPath();
    ctx.moveTo(L * 0.68, 0);
    ctx.lineTo(L * 1.46, 0);
    ctx.stroke();
    // Rigging shrouds to bow cheeks
    inkStroke(ctx, P.ink, 0.9, 0.55);
    ctx.beginPath();
    ctx.moveTo(L * 1.42, 0);
    ctx.lineTo(L * 0.78, -W * 0.45);
    ctx.moveTo(L * 1.42, 0);
    ctx.lineTo(L * 0.78, W * 0.45);
    ctx.stroke();

    if (path === 'runner') {
      // Twin brass bow torpedo launch tubes flanking bowsprit!
      for (const side of [-1, 1]) {
        ctx.fillStyle = P.bronze;
        ctx.fillRect(L * 0.68, side * W * 0.25 - 3, L * 0.42, 6);
        inkStroke(ctx, P.ink, 1.4, 0.95);
        ctx.strokeRect(L * 0.68, side * W * 0.25 - 3, L * 0.42, 6);
      }
    }
  }

  // 2. Outer painted hull bulwarks (watercolor wash + wet-edge darkening)
  traceSmoothLoop(ctx, outerPts);
  watercolorWashFill(ctx, hullColor, P.ink, 0, 0, L, 5.5, 0.34);

  // Ironclad riveted metal plating strakes along sides
  if (path === 'ironclad') {
    ctx.save();
    traceSmoothLoop(ctx, outerPts);
    ctx.clip();
    inkStroke(ctx, P.ironDark, 1.2, 0.65);
    for (let x = -L * 0.85; x <= L * 0.85; x += 12) {
      ctx.beginPath();
      ctx.moveTo(x, -W * 1.15);
      ctx.lineTo(x, W * 1.15);
      ctx.stroke();
      // Rivet dots
      ctx.fillStyle = P.paper;
      ctx.globalAlpha = 0.4;
      ctx.fillRect(x + 2, -W * 0.86, 1.5, 1.5);
      ctx.fillRect(x + 2, W * 0.84, 1.5, 1.5);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // Variable-weight hand-inked outer hull outline
  variableInkLoop(ctx, outerPts, 2.3, P.ink, 0.98, rKey + tier * 7);

  // 3. Recessed gunports & brass/iron cannons protruding along both broadsides
  const guns = Math.min(6, Math.max(2, cannonCount));
  for (let i = 0; i < guns; i++) {
    const frac = guns === 1 ? 0 : i / (guns - 1) - 0.5;
    const gx = frac * L * (path === 'gunner' || isGalleon ? 1.04 : 0.84) + L * 0.04;
    for (const side of [-1, 1]) {
      const gy = side * W * (path === 'runner' ? 0.78 : 0.88);
      // Gunport recess
      ctx.fillStyle = P.ink;
      ctx.fillRect(gx - 3.2, gy - 2.6, 6.4, 5.2);
      // Cannon barrel with subtle brass highlight
      const barrelLen = path === 'gunner' || isGalleon ? 7.8 : 6.4;
      inkStroke(ctx, P.ink, 4.0, 0.98);
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx, gy + side * barrelLen);
      ctx.stroke();
      inkStroke(ctx, isGalleon || path === 'gunner' ? P.bronze : '#495a63', 1.8, 0.95);
      ctx.beginPath();
      ctx.moveTo(gx, gy + side * 1);
      ctx.lineTo(gx, gy + side * (barrelLen - 1.2));
      ctx.stroke();
    }
  }

  // 4. Planked wooden main deck (watercolor wash + plank seams + lee cross-hatching)
  traceSmoothLoop(ctx, innerPts);
  watercolorWashFill(ctx, P.deck, P.deckDark, 0, 0, L * 0.85, 4.2, 0.34);
  ctx.save();
  traceSmoothLoop(ctx, innerPts);
  ctx.clip();

  // Horizontal deck planks + subtle stagger joints
  const plankStep = 4.6;
  for (let y = -W; y <= W; y += plankStep) {
    inkStroke(ctx, P.deckPlank, 0.8, 0.62);
    ctx.beginPath();
    ctx.moveTo(-L, y);
    ctx.lineTo(L, y);
    ctx.stroke();
    // Butt joints & treenails
    const jointX = (hash2(Math.round(y * 3), tier, 19) - 0.5) * L * 1.2;
    ctx.beginPath();
    ctx.moveTo(jointX, y);
    ctx.lineTo(jointX, y + plankStep);
    ctx.stroke();
  }

  // Hand-drawn cross-hatching along lower/starboard gunwale shade
  drawInkHatching(ctx, -L * 0.88, W * 0.12, L * 0.82, W * 0.92, 4.8, Math.PI * 0.28, P.ink, 0.2, false, tier + 5);
  ctx.restore();

  // Crisp inner bulwark trim stroke
  traceSmoothLoop(ctx, innerPts);
  inkStroke(ctx, trimColor, isPlayer || isGalleon ? 2.1 : 1.4, isPlayer || isGalleon ? 0.92 : 0.72);
  ctx.stroke();
  inkStroke(ctx, P.ink, 1.1, 0.85);
  ctx.stroke();

  // 5. Aft Quarterdeck / Galleon Stern Castle
  const qx = -L * 0.86;
  const qw = isGalleon ? L * 0.44 : L * 0.33;
  const qh = W * (isGalleon ? 1.16 : 0.98);
  ctx.beginPath();
  ctx.roundRect(qx, -qh / 2, qw, qh, 3);
  watercolorWashFill(ctx, isGalleon ? '#b88c48' : '#b28c5c', P.deckDark, qx + qw / 2, 0, qw, 3, 0.35);
  inkStroke(ctx, P.ink, 1.5, 0.92);
  ctx.stroke();

  // Quarterdeck balustrade rail & helm wheel
  inkStroke(ctx, trimColor, 1.5, 0.85);
  ctx.beginPath();
  ctx.moveTo(qx + qw - 2, -qh * 0.46);
  ctx.lineTo(qx + qw - 2, qh * 0.46);
  ctx.stroke();

  // Helm wheel / tiller
  ctx.save();
  ctx.translate(qx + qw * 0.58, 0);
  inkStroke(ctx, P.ink, 1.4, 0.85);
  ctx.beginPath();
  ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
  ctx.stroke();
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * -5.4, Math.sin(a) * -5.4);
    ctx.lineTo(Math.cos(a) * 5.4, Math.sin(a) * 5.4);
    ctx.stroke();
  }
  ctx.restore();

  // 6. Midship Deck Details: Cargo Grate Hatch / Ironclad Casemate / Coiled Ropes
  if (path === 'ironclad') {
    // Armored octagonal casemate roof
    ctx.fillStyle = P.iron;
    ctx.beginPath();
    ctx.roundRect(-L * 0.24, -W * 0.46, L * 0.46, W * 0.92, 5);
    ctx.fill();
    inkStroke(ctx, P.ink, 1.8, 0.95);
    ctx.stroke();
    drawInkHatching(ctx, -L * 0.22, -W * 0.44, L * 0.2, W * 0.44, 5, Math.PI * 0.25, P.ink, 0.22, true, 33);
  } else {
    // Dark hold cargo grate
    const hx = -L * 0.16;
    const hw = L * 0.28;
    const hh = W * 0.54;
    ctx.fillStyle = '#33271e';
    ctx.fillRect(hx, -hh / 2, hw, hh);
    inkStroke(ctx, P.deckPlank, 1.1, 0.88);
    for (let x = hx + 3.5; x < hx + hw; x += 4.2) {
      ctx.beginPath();
      ctx.moveTo(x, -hh / 2);
      ctx.lineTo(x, hh / 2);
      ctx.stroke();
    }
    for (let y = -hh / 2 + 3.5; y < hh / 2; y += 4.2) {
      ctx.beginPath();
      ctx.moveTo(hx, y);
      ctx.lineTo(hx + hw, y);
      ctx.stroke();
    }
    inkStroke(ctx, P.ink, 1.4, 0.9);
    ctx.strokeRect(hx, -hh / 2, hw, hh);
  }

  // Coiled hemp rope near foredeck
  ctx.save();
  ctx.translate(L * 0.38, -W * 0.24);
  for (let rr = 4.6; rr >= 1.6; rr -= 1.5) {
    inkStroke(ctx, rr > 3.5 ? P.ink : P.paperDeep, rr > 3.5 ? 2.2 : 1.2, 0.85);
    ctx.beginPath();
    ctx.arc(0, 0, rr, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Treasure Galleon deck gold hoard
  if (isGalleon) {
    for (const [gx, gy] of [
      [-L * 0.56, -W * 0.26],
      [-L * 0.56, W * 0.26],
      [L * 0.22, W * 0.24],
    ]) {
      ctx.fillStyle = P.mustardLight;
      ctx.fillRect(gx - 5, gy - 4, 10, 8);
      inkStroke(ctx, P.ink, 1.3, 0.92);
      ctx.strokeRect(gx - 5, gy - 4, 10, 8);
    }
  }

  // Brass Stern Lantern
  ctx.fillStyle = isPlayer || isGalleon ? P.mustardLight : P.paper;
  ctx.beginPath();
  ctx.arc(-L * 0.94, 0, 3.6, 0, Math.PI * 2);
  ctx.fill();
  inkStroke(ctx, P.ink, 1.3, 0.95);
  ctx.stroke();

  const sprite: CachedSprite = {
    canvas,
    w: logicalW,
    h: logicalH,
    cx: logicalW / 2,
    cy: logicalH / 2,
  };
  hullCache.set(key, sprite);
  return sprite;
}

/** Pre-renders the 4 distinct hand-illustrated loot sprites at 2x resolution. */
export function getLootSprite(kind: LootKind): CachedSprite {
  const existing = lootCache.get(kind);
  if (existing) return existing;

  const logical = 44;
  const canvas = document.createElement('canvas');
  canvas.width = logical * SPRITE_SCALE;
  canvas.height = logical * SPRITE_SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SPRITE_SCALE, SPRITE_SCALE);
  ctx.translate(logical / 2, logical / 2);

  // Drop shadow on water
  ctx.fillStyle = 'rgba(9, 28, 36, 0.34)';
  ctx.beginPath();
  ctx.ellipse(2.5, 4.5, 13.5, 9.5, 0, 0, Math.PI * 2);
  ctx.fill();

  if (kind === 'gold') {
    // Overflowing gilded treasure chest!
    ctx.beginPath();
    ctx.roundRect(-12, -8, 24, 17, 2.5);
    watercolorWashFill(ctx, '#8e5d33', P.ink, 0, 0, 14, 3, 0.32);
    inkStroke(ctx, P.ink, 2.1, 0.98);
    ctx.stroke();
    // Lid parting & iron straps
    ctx.fillStyle = P.mustard;
    ctx.fillRect(-12, -2, 24, 3.2);
    ctx.fillRect(-7, -8, 3, 17);
    ctx.fillRect(4, -8, 3, 17);
    // Overflowing gold coins on top!
    for (const [cx, cy, cr] of [
      [-4, -7, 3.6],
      [2, -8, 3.8],
      [6, -6, 3.1],
      [-1, -5.5, 3.2],
    ]) {
      ctx.fillStyle = P.mustardLight;
      ctx.beginPath();
      ctx.arc(cx, cy, cr, 0, Math.PI * 2);
      ctx.fill();
      inkStroke(ctx, P.ink, 1.1, 0.85);
      ctx.stroke();
    }
    inkStroke(ctx, P.ink, 1.8, 0.95);
    ctx.strokeRect(-12, -8, 24, 17);
  } else if (kind === 'repair') {
    // Lashed bundle of oak repair planks + green-slate sea-cross mark
    ctx.rotate(-0.18);
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.roundRect(-13, i * 5.2 - 2.6, 26, 5.2, 1.5);
      watercolorWashFill(ctx, i === 0 ? P.deck : '#b58d5c', P.deckDark, 0, i * 5, 13, 2, 0.3);
      inkStroke(ctx, P.ink, 1.6, 0.96);
      ctx.stroke();
    }
    // Hemp rope lashings
    inkStroke(ctx, P.paper, 2.8, 0.95);
    ctx.beginPath();
    ctx.moveTo(-6, -8.5);
    ctx.lineTo(-6, 8.5);
    ctx.moveTo(6, -8.5);
    ctx.lineTo(6, 8.5);
    ctx.stroke();
    inkStroke(ctx, P.ink, 1.1, 0.9);
    ctx.strokeRect(-7.5, -8.5, 3, 17);
    ctx.strokeRect(4.5, -8.5, 3, 17);
    // Crisp repair emblem (+) in center
    ctx.fillStyle = P.grass;
    ctx.beginPath();
    ctx.arc(0, 0, 5.6, 0, Math.PI * 2);
    ctx.fill();
    inkStroke(ctx, P.ink, 1.4, 0.95);
    ctx.stroke();
    inkStroke(ctx, P.paper, 2.1, 0.98);
    ctx.beginPath();
    ctx.moveTo(-3, 0);
    ctx.lineTo(3, 0);
    ctx.moveTo(0, -3);
    ctx.lineTo(0, 3);
    ctx.stroke();
  } else if (kind === 'powder') {
    // Crimson-banded black powder keg with lit hemp fuse!
    ctx.beginPath();
    ctx.ellipse(0, 1, 11.5, 9.5, 0.2, 0, Math.PI * 2);
    watercolorWashFill(ctx, P.rust, P.rustDark, 0, 1, 12, 3.2, 0.35);
    inkStroke(ctx, P.ink, 2.1, 0.98);
    ctx.stroke();
    // Iron barrel hoops
    inkStroke(ctx, P.ironDark, 2.2, 0.95);
    ctx.beginPath();
    ctx.ellipse(-4.5, 0.5, 2.8, 8.2, 0.2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(4.5, 1.5, 2.8, 8.2, 0.2, 0, Math.PI * 2);
    ctx.stroke();
    // Stenciled parchment powder band
    ctx.fillStyle = P.paper;
    ctx.beginPath();
    ctx.arc(0, 1, 3.4, 0, Math.PI * 2);
    ctx.fill();
    inkStroke(ctx, P.ink, 1.1, 0.9);
    ctx.stroke();
    // Curled fuse + warm spark tip
    inkStroke(ctx, P.ink, 1.6, 0.95);
    ctx.beginPath();
    ctx.moveTo(5, -7);
    ctx.quadraticCurveTo(10, -13, 14, -10);
    ctx.stroke();
    ctx.fillStyle = P.mustardLight;
    ctx.beginPath();
    ctx.arc(14, -10, 2.8, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Brass-strapped Torpedo Crate with torpedo silhouette stencil
    ctx.rotate(0.12);
    ctx.beginPath();
    ctx.roundRect(-13, -8.5, 26, 17, 2);
    watercolorWashFill(ctx, '#4f646b', P.ink, 0, 0, 14, 3, 0.35);
    inkStroke(ctx, P.ink, 2.0, 0.98);
    ctx.stroke();
    // Diagonal wooden brace + brass corners
    ctx.fillStyle = P.mustard;
    ctx.fillRect(-13, -8.5, 4, 4);
    ctx.fillRect(9, -8.5, 4, 4);
    ctx.fillRect(-13, 4.5, 4, 4);
    ctx.fillRect(9, 4.5, 4, 4);
    // Crisp cream torpedo emblem in middle
    ctx.fillStyle = P.paper;
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.quadraticCurveTo(3, 3.4, -7, 2.5);
    ctx.lineTo(-9, 0);
    ctx.lineTo(-7, -2.5);
    ctx.quadraticCurveTo(3, -3.4, 8, 0);
    ctx.closePath();
    ctx.fill();
    inkStroke(ctx, P.ink, 1.2, 0.92);
    ctx.stroke();
  }

  const sprite: CachedSprite = {
    canvas,
    w: logical,
    h: logical,
    cx: logical / 2,
    cy: logical / 2,
  };
  lootCache.set(kind, sprite);
  return sprite;
}

/** Pre-renders an illustrated hand-inked & watercolor island at 2x resolution. */
export function getIslandSprite(isl: Island): CachedSprite {
  const existing = islandCache.get(isl.id);
  if (existing) return existing;

  const pad = Math.ceil(isl.radius * 0.72) + 32;
  const logical = Math.ceil((isl.radius + pad) * 2);
  const canvas = document.createElement('canvas');
  canvas.width = logical * SPRITE_SCALE;
  canvas.height = logical * SPRITE_SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SPRITE_SCALE, SPRITE_SCALE);
  ctx.translate(logical / 2, logical / 2);

  const scalePts = (factor: number, rotOff = 0) =>
    isl.verts.map((v) => ({
      x: Math.cos(v.a + rotOff) * v.r * factor,
      y: Math.sin(v.a + rotOff) * v.r * factor,
    }));

  // 1. Watercolor turquoise outer & inner shoals with wet-edge pooling
  const outerShoal = scalePts(1.44);
  wobblePolygon(ctx, outerShoal, 3.2, isl.seed + 1);
  ctx.fillStyle = 'rgba(57, 124, 130, 0.42)';
  ctx.fill();
  inkStroke(ctx, P.shoal, 2.6, 0.22);
  ctx.stroke();

  const innerShoal = scalePts(1.22);
  wobblePolygon(ctx, innerShoal, 2.4, isl.seed + 2);
  ctx.fillStyle = 'rgba(90, 153, 153, 0.56)';
  ctx.fill();

  // Classic nautical chart dashed depth contour + coastal hachure tick lines!
  ctx.save();
  ctx.setLineDash([4, 6]);
  inkStroke(ctx, P.foam, 1.0, 0.34);
  wobblePolygon(ctx, scalePts(1.32), 2.5, isl.seed + 3);
  ctx.stroke();
  ctx.restore();

  const coastPts = scalePts(1.0);
  // Radiating fine coastal hachure ticks into the water (old chart cartography style!)
  inkStroke(ctx, P.ink, 0.9, 0.36);
  ctx.beginPath();
  for (let i = 0; i < coastPts.length; i++) {
    const a = coastPts[i]!;
    const b = coastPts[(i + 1) % coastPts.length]!;
    for (let s = 0; s < 3; s++) {
      const t = s / 3;
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      const d = Math.hypot(px, py) || 1;
      const len = 6 + hash2(i * 3 + s, isl.seed, 19) * 7;
      ctx.moveTo(px, py);
      ctx.lineTo(px + (px / d) * len, py + (py / d) * len);
    }
  }
  ctx.stroke();

  // 2. Warm sandy beach with watercolor wash, SE shadow cross-hatching & variable-weight ink coast
  wobblePolygon(ctx, coastPts, 1.8, isl.seed + 4);
  watercolorWashFill(ctx, P.sand, P.sandShadow, 0, 0, isl.radius, 5.5, 0.4);
  ctx.save();
  wobblePolygon(ctx, coastPts, 1.8, isl.seed + 4);
  ctx.clip();
  // Sand stipple dots
  ctx.fillStyle = P.sandShadow;
  for (let i = 0; i < 42; i++) {
    const a = hash2(i, isl.seed, 11) * Math.PI * 2;
    const rr = isl.radius * (0.7 + hash2(i, isl.seed, 23) * 0.28);
    ctx.globalAlpha = 0.5;
    ctx.fillRect(Math.cos(a) * rr, Math.sin(a) * rr, 1.7, 1.7);
  }
  ctx.globalAlpha = 1;
  // Soft shade cross-hatching on SE beach side
  drawInkHatching(ctx, 0, 0, isl.radius, isl.radius, 5.5, Math.PI * 0.25, P.ink, 0.16, false, isl.seed + 8);
  ctx.restore();
  variableInkLoop(ctx, coastPts, 2.3, P.ink, 0.96, isl.seed + 4);

  // 3. Elevated grassy plateau with watercolor wash & cliff-edge cross-hatching
  const grassPts = scalePts(0.76, 0.1);
  // Cast plateau shadow toward SE
  ctx.save();
  ctx.translate(4, 4);
  wobblePolygon(ctx, grassPts, 1.4, isl.seed + 6);
  ctx.fillStyle = 'rgba(13, 43, 54, 0.22)';
  ctx.fill();
  ctx.restore();

  wobblePolygon(ctx, grassPts, 1.5, isl.seed + 6);
  watercolorWashFill(ctx, P.grass, P.grassDark, -isl.radius * 0.15, -isl.radius * 0.15, isl.radius * 0.78, 5, 0.38);
  ctx.save();
  wobblePolygon(ctx, grassPts, 1.5, isl.seed + 6);
  ctx.clip();
  // Cross-hatched shadow slope on SE side
  drawInkHatching(
    ctx,
    -isl.radius * 0.05,
    -isl.radius * 0.05,
    isl.radius * 0.82,
    isl.radius * 0.82,
    5.0,
    Math.PI * 0.22,
    P.ink,
    0.24,
    true,
    isl.seed + 13,
  );
  ctx.restore();
  variableInkLoop(ctx, grassPts, 1.6, P.ink, 0.85, isl.seed + 6);

  // 4. Shaded rocky ridge boulders
  const rockCount = 2 + (isl.seed % 3);
  for (let i = 0; i < rockCount; i++) {
    const a = hash2(i, isl.seed, 31) * Math.PI * 2;
    const dist = isl.radius * (0.14 + hash2(i, isl.seed, 41) * 0.34);
    const rx = Math.cos(a) * dist;
    const ry = Math.sin(a) * dist;
    const rr = 7 + hash2(i, isl.seed, 51) * 8;
    const rPts: Array<{ x: number; y: number }> = [];
    for (let k = 0; k < 6; k++) {
      const ka = (k / 6) * Math.PI * 2;
      const kr = rr * (0.76 + hash2(k + i * 7, isl.seed, 61) * 0.36);
      rPts.push({ x: rx + Math.cos(ka) * kr, y: ry + Math.sin(ka) * kr });
    }
    ctx.save();
    ctx.translate(2.5, 2.5);
    wobblePolygon(ctx, rPts, 0.6, isl.seed + i);
    ctx.fillStyle = 'rgba(13, 43, 54, 0.26)';
    ctx.fill();
    ctx.restore();

    wobblePolygon(ctx, rPts, 0.6, isl.seed + i);
    watercolorWashFill(ctx, P.rock, P.rockDark, rx, ry, rr, 2.5, 0.38);
    inkStroke(ctx, P.ink, 1.4, 0.9);
    ctx.stroke();
  }

  // 5. Hand-illustrated Landmarks (shipwreck ribs / thatched hut / stone sea-cairn)
  const landmark = isl.seed % 3;
  if (landmark === 0) {
    // Half-buried weathered shipwreck ribs on the sandy shore
    const a = hash2(3, isl.seed, 73) * Math.PI * 2;
    const wx = Math.cos(a) * isl.radius * 0.84;
    const wy = Math.sin(a) * isl.radius * 0.84;
    ctx.save();
    ctx.translate(wx, wy);
    ctx.rotate(a + Math.PI * 0.48);
    inkStroke(ctx, P.ink, 2.4, 0.88);
    ctx.beginPath();
    ctx.moveTo(-13, 0);
    ctx.quadraticCurveTo(0, 3, 13, 0);
    ctx.stroke();
    inkStroke(ctx, P.deckDark, 1.5, 0.9);
    for (let k = -9; k <= 9; k += 4.5) {
      ctx.beginPath();
      ctx.moveTo(k, -5.5);
      ctx.quadraticCurveTo(k + 1.2, 0, k, 5.5);
      ctx.stroke();
    }
    ctx.restore();
  } else if (landmark === 1) {
    // Thatched chartmaker's coastal hut with roof ridge & shadow
    const hx = isl.radius * 0.16;
    const hy = -isl.radius * 0.12;
    ctx.fillStyle = 'rgba(13, 43, 54, 0.28)';
    ctx.fillRect(hx - 6, hy - 4, 17, 13);
    ctx.fillStyle = '#c8a974';
    ctx.fillRect(hx - 8, hy - 6, 16, 12);
    inkStroke(ctx, P.ink, 1.6, 0.95);
    ctx.strokeRect(hx - 8, hy - 6, 16, 12);
    inkStroke(ctx, P.deckDark, 1.4, 0.88);
    ctx.beginPath();
    ctx.moveTo(hx - 8, hy);
    ctx.lineTo(hx + 8, hy);
    ctx.stroke();
  } else {
    // Stone coastal watch cairn / weathered beacon tower
    ctx.fillStyle = 'rgba(13, 43, 54, 0.26)';
    ctx.beginPath();
    ctx.arc(3, 3, 9.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = P.paper;
    ctx.beginPath();
    ctx.arc(0, 0, 8.2, 0, Math.PI * 2);
    ctx.fill();
    inkStroke(ctx, P.ink, 1.6, 0.94);
    ctx.stroke();
    ctx.fillStyle = P.rust;
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // 6. Hand-inked top-down palm clusters with SE cast shadows
  const palms = 3 + (isl.seed % 4);
  for (let i = 0; i < palms; i++) {
    const a = hash2(i, isl.seed, 89) * Math.PI * 2;
    const dist = isl.radius * (0.24 + hash2(i, isl.seed, 97) * 0.36);
    const px = Math.cos(a) * dist;
    const py = Math.sin(a) * dist;
    const frondLen = 10 + hash2(i, isl.seed, 103) * 7;

    // SE cast palm shadow
    ctx.save();
    ctx.translate(px + 4.5, py + 4.5);
    ctx.fillStyle = 'rgba(13, 43, 54, 0.24)';
    ctx.beginPath();
    ctx.arc(0, 0, frondLen * 0.72, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Fronds
    ctx.save();
    ctx.translate(px, py);
    for (let f = 0; f < 6; f++) {
      const fa = (f / 6) * Math.PI * 2 + hash2(f, isl.seed + i, 111) * 0.4;
      const fx = Math.cos(fa) * frondLen;
      const fy = Math.sin(fa) * frondLen;
      const mx = Math.cos(fa + 0.34) * frondLen * 0.56;
      const my = Math.sin(fa + 0.34) * frondLen * 0.56;
      ctx.fillStyle = f % 2 === 0 ? '#557348' : '#718d5b';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(mx, my, fx, fy);
      ctx.quadraticCurveTo(
        Math.cos(fa - 0.26) * frondLen * 0.52,
        Math.sin(fa - 0.26) * frondLen * 0.52,
        0,
        0,
      );
      ctx.fill();
      inkStroke(ctx, P.ink, 1.0, 0.82);
      ctx.stroke();
    }
    ctx.fillStyle = P.deckDark;
    ctx.beginPath();
    ctx.arc(0, 0, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const sprite: CachedSprite = {
    canvas,
    w: logical,
    h: logical,
    cx: logical / 2,
    cy: logical / 2,
  };
  islandCache.set(isl.id, sprite);
  return sprite;
}
