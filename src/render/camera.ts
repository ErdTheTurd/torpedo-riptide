import { lerp } from '../game/math';
import type { ShipState } from '../game/types';

export interface Camera {
  x: number;
  y: number;
  zoom: number;
  shake: number;
}

export function createCamera(): Camera {
  return { x: 0, y: 0, zoom: 1, shake: 0 };
}

export function updateCamera(
  cam: Camera,
  target: ShipState | undefined,
  dt: number,
  reducedMotion: boolean,
): void {
  if (!target) return;
  cam.x = lerp(cam.x, target.x, 1 - Math.pow(0.001, dt));
  cam.y = lerp(cam.y, target.y, 1 - Math.pow(0.001, dt));
  const desiredZoom = Math.max(0.55, 1.05 - target.tier * 0.07 - target.radius * 0.004);
  cam.zoom = lerp(cam.zoom, desiredZoom, 1 - Math.pow(0.02, dt));
  cam.shake = Math.max(0, cam.shake - dt * 4);
  if (reducedMotion) cam.shake = 0;
}

export function bumpShake(cam: Camera, amount: number, reducedMotion: boolean): void {
  if (reducedMotion) return;
  cam.shake = Math.min(6, cam.shake + amount);
}
