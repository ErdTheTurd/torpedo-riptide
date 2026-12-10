import { WORLD_SIZE } from '../game/constants';
import { lerp, wrapCoord, wrapDelta } from '../game/math';
import type { ShipState } from '../game/types';

export interface Camera {
  x: number;
  y: number;
  zoom: number;
  shake: number;
  kickX: number;
  kickY: number;
}

export function createCamera(): Camera {
  return { x: 0, y: 0, zoom: 1.05, shake: 0, kickX: 0, kickY: 0 };
}

export function updateCamera(
  cam: Camera,
  target: ShipState | undefined,
  dt: number,
  reducedMotion: boolean,
  viewW: number,
): void {
  if (!target) return;
  const follow = 1 - Math.pow(0.0008, dt);
  cam.x = wrapCoord(cam.x + wrapDelta(target.x - cam.x, WORLD_SIZE) * follow, WORLD_SIZE);
  cam.y = wrapCoord(cam.y + wrapDelta(target.y - cam.y, WORLD_SIZE) * follow, WORLD_SIZE);
  const base = viewW < 700 ? 0.88 : 1.08;
  const desiredZoom = Math.max(0.56, base - target.tier * 0.065);
  cam.zoom = lerp(cam.zoom, desiredZoom, 1 - Math.pow(0.02, dt));
  cam.shake = Math.max(0, cam.shake - dt * 14);
  const kickDecay = Math.pow(0.001, dt);
  cam.kickX *= kickDecay;
  cam.kickY *= kickDecay;
  if (reducedMotion) {
    cam.shake = 0;
    cam.kickX = 0;
    cam.kickY = 0;
  }
}

export function bumpShake(
  cam: Camera,
  amount: number,
  reducedMotion: boolean,
  kickAngle?: number,
  maxShake = 11,
): void {
  if (reducedMotion) return;
  cam.shake = Math.min(maxShake, cam.shake + amount);
  if (kickAngle !== undefined) {
    cam.kickX = Math.max(-14, Math.min(14, cam.kickX + Math.cos(kickAngle) * amount * 1.4));
    cam.kickY = Math.max(-14, Math.min(14, cam.kickY + Math.sin(kickAngle) * amount * 1.4));
  }
}
