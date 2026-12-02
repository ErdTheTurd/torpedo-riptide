import { WORLD_HALF, WORLD_SIZE } from '../game/constants';
import { boil, inkStroke, wobblePath } from './handdrawn';
import { P } from './palette';

export function drawSeaBackground(
  ctx: CanvasRenderingContext2D,
  camX: number,
  camY: number,
  viewW: number,
  viewH: number,
  zoom: number,
  time: number,
  reducedMotion: boolean,
): void {
  // Paper-chart sea wash
  ctx.fillStyle = P.seaDeep;
  ctx.fillRect(camX - viewW / zoom / 2 - 40, camY - viewH / zoom / 2 - 40, viewW / zoom + 80, viewH / zoom + 80);

  // Subtle chart grid
  inkStroke(ctx, P.ink, 1, 0.06);
  const grid = 160;
  const left = Math.floor((camX - viewW / zoom / 2) / grid) * grid;
  const top = Math.floor((camY - viewH / zoom / 2) / grid) * grid;
  const right = camX + viewW / zoom / 2 + grid;
  const bottom = camY + viewH / zoom / 2 + grid;
  for (let x = left; x < right; x += grid) {
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
  }
  for (let y = top; y < bottom; y += grid) {
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }

  // Layered ink swells — broken, uneven chart lines (not perfect sine ribbons)
  const amp = reducedMotion ? 0.35 : 2.4;
  const tScale = reducedMotion ? 0.35 : 1;
  for (let layer = 0; layer < 3; layer++) {
    const step = 88 - layer * 12;
    const alpha = layer === 0 ? 0.1 : layer === 1 ? 0.18 : 0.12;
    inkStroke(ctx, layer === 1 ? P.foam : P.ink, layer === 1 ? 1.5 : 1.15, reducedMotion ? alpha * 0.7 : alpha);
    for (let y = top + layer * 22; y < bottom; y += step) {
      ctx.beginPath();
      let first = true;
      // Break some lines for hand-ink irregularity
      const gapAt = 4 + ((Math.floor(y) + layer * 3) % 7);
      let seg = 0;
      for (let x = left; x < right; x += 22) {
        seg++;
        if (seg % gapAt === 0) {
          first = true;
          continue;
        }
        const yy =
          y +
          Math.sin(x * 0.011 + time * 1.15 * tScale + y * 0.008 + layer) * amp * (2.2 + layer * 0.4) +
          Math.sin(x * 0.028 + time * 0.55 * tScale + layer * 2) * amp * 0.85 +
          boil(x * 0.02 + layer, time, amp * 0.35);
        if (first) {
          ctx.moveTo(x, yy);
          first = false;
        } else {
          ctx.lineTo(x, yy);
        }
      }
      ctx.stroke();
    }
  }

  // Short foam crest ticks on the liveliest band
  if (!reducedMotion) {
    inkStroke(ctx, P.foam, 1.2, 0.28);
    for (let y = top; y < bottom; y += 110) {
      for (let x = left; x < right; x += 95) {
        const phase = Math.sin(x * 0.02 + time * 1.4 + y * 0.01);
        if (phase < 0.55) continue;
        const yy = y + phase * amp * 2;
        ctx.beginPath();
        ctx.moveTo(x - 5, yy);
        ctx.quadraticCurveTo(x, yy - 3 - boil(x, time, 1), x + 6, yy + 1);
        ctx.stroke();
      }
    }
  }

  // Deeper teal washes as soft ellipses (painterly)
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = P.teal;
  for (let i = 0; i < 10; i++) {
    const sx = ((i * 917 + 120) % WORLD_SIZE) - WORLD_HALF;
    const sy = ((i * 733 + 400) % WORLD_SIZE) - WORLD_HALF;
    if (Math.abs(sx - camX) > viewW / zoom || Math.abs(sy - camY) > viewH / zoom) continue;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 180 + i * 20, 90 + i * 10, i * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 0.06;
  ctx.fillStyle = P.sea;
  for (let i = 0; i < 6; i++) {
    const sx = ((i * 511 + 800) % WORLD_SIZE) - WORLD_HALF;
    const sy = ((i * 401 + 200) % WORLD_SIZE) - WORLD_HALF;
    if (Math.abs(sx - camX) > viewW / zoom || Math.abs(sy - camY) > viewH / zoom) continue;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 120 + i * 15, 50 + i * 8, -i * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

export function drawWake(
  ctx: CanvasRenderingContext2D,
  points: Array<{ x: number; y: number; age: number; width: number }>,
): void {
  for (const p of points) {
    const a = Math.max(0, 1 - p.age / 1.4);
    if (a <= 0) continue;
    inkStroke(ctx, P.foam, 1.2, a * 0.45);
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, p.width * a, p.width * 0.35 * a, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

export function drawGulls(
  ctx: CanvasRenderingContext2D,
  time: number,
  camX: number,
  camY: number,
  reducedMotion: boolean,
): void {
  if (reducedMotion) return;
  for (let i = 0; i < 5; i++) {
    const gx = camX + Math.sin(time * 0.15 + i) * 280 + i * 40;
    const gy = camY - 160 + Math.cos(time * 0.2 + i * 2) * 40;
    const flap = Math.sin(time * 8 + i) * 4;
    inkStroke(ctx, P.ink, 1.4, 0.45);
    ctx.beginPath();
    ctx.moveTo(gx - 7, gy + flap * 0.2);
    ctx.quadraticCurveTo(gx - 3, gy - 4 - flap, gx, gy);
    ctx.quadraticCurveTo(gx + 3, gy - 4 + flap, gx + 7, gy - flap * 0.2);
    ctx.stroke();
  }
}

export function drawCompassRose(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  alpha = 0.35,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  inkStroke(ctx, P.ink, 1.5, 1);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const long = i % 2 === 0;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * size * (long ? 1 : 0.55), Math.sin(a) * size * (long ? 1 : 0.55));
    ctx.stroke();
  }
  wobblePath(
    ctx,
    [
      { x: 0, y: -size },
      { x: size * 0.18, y: 0 },
      { x: 0, y: size * 0.2 },
      { x: -size * 0.18, y: 0 },
    ],
    0.6,
    3,
    true,
  );
  ctx.fillStyle = P.rust;
  ctx.fill();
  inkStroke(ctx, P.ink, 1.2, 1);
  ctx.stroke();
  ctx.font = '600 11px Fondamento, serif';
  ctx.fillStyle = P.ink;
  ctx.textAlign = 'center';
  ctx.fillText('N', 0, -size - 8);
  ctx.restore();
}
