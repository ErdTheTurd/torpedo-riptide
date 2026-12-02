import { MOUSE_STEER_KEY } from '../game/constants';
import type { InputState } from '../game/types';
import { emptyInput } from '../game/types';

export class InputManager {
  private keys = new Set<string>();
  private mouseDown = new Set<number>();
  mouseX = 0;
  mouseY = 0;
  mouseSteer = false;
  private portEdge = false;
  private starEdge = false;
  private torpedoEdge = false;
  private touchThrust = 0;
  private touchTurn = 0;
  private touchPort = false;
  private touchStar = false;
  private touchTorpedo = false;
  private stickActive = false;
  usingTouch = false;
  /** Optional override merged into each sample (playtest / debug). */
  injectOverride: Partial<InputState> | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private worldFromScreen: (x: number, y: number) => { x: number; y: number },
  ) {
    this.mouseSteer = localStorage.getItem(MOUSE_STEER_KEY) === '1';
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    canvas.addEventListener('mousemove', this.onMouseMove);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.bindTouch();
  }

  setMouseSteer(on: boolean): void {
    this.mouseSteer = on;
    localStorage.setItem(MOUSE_STEER_KEY, on ? '1' : '0');
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) {
      this.keys.add(e.code);
      return;
    }
    this.keys.add(e.code);
    if (e.code === 'KeyQ') this.portEdge = true;
    if (e.code === 'KeyE') this.starEdge = true;
    if (e.code === 'Space' || e.code === 'KeyF') {
      e.preventDefault();
      this.torpedoEdge = true;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent): void => {
    this.mouseDown.add(e.button);
    if (e.button === 0) this.portEdge = true;
    if (e.button === 2) this.starEdge = true;
  };

  private onMouseUp = (e: MouseEvent): void => {
    this.mouseDown.delete(e.button);
  };

  private onMouseMove = (e: MouseEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    this.mouseX = e.clientX - rect.left;
    this.mouseY = e.clientY - rect.top;
  };

  private bindTouch(): void {
    const stickZone = document.getElementById('stick-zone');
    const knob = document.getElementById('stick-knob');
    const base = document.getElementById('stick-base');
    const btnPort = document.getElementById('btn-port');
    const btnStar = document.getElementById('btn-starboard');
    const btnTorp = document.getElementById('btn-torpedo');
    const touchRoot = document.getElementById('touch-controls');

    const showTouch = () => {
      this.usingTouch = true;
      touchRoot?.classList.remove('hidden');
      touchRoot?.setAttribute('aria-hidden', 'false');
    };

    const setStick = (clientX: number, clientY: number): void => {
      if (!base || !knob) return;
      const rect = base.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const max = rect.width * 0.42;
      const len = Math.hypot(dx, dy) || 1;
      if (len > max) {
        dx = (dx / len) * max;
        dy = (dy / len) * max;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.touchTurn = dx / max;
      // forward is up on stick
      this.touchThrust = clamp(-dy / max, -0.3, 1);
    };

    const resetStick = (): void => {
      this.stickActive = false;
      this.touchTurn = 0;
      this.touchThrust = 0;
      if (knob) knob.style.transform = 'translate(0,0)';
    };

    stickZone?.addEventListener(
      'pointerdown',
      (e) => {
        showTouch();
        this.stickActive = true;
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        setStick(e.clientX, e.clientY);
        e.preventDefault();
      },
      { passive: false },
    );
    stickZone?.addEventListener(
      'pointermove',
      (e) => {
        if (!this.stickActive) return;
        setStick(e.clientX, e.clientY);
        e.preventDefault();
      },
      { passive: false },
    );
    stickZone?.addEventListener('pointerup', resetStick);
    stickZone?.addEventListener('pointercancel', resetStick);

    const hold = (el: HTMLElement | null, set: (v: boolean) => void, edge?: () => void) => {
      el?.addEventListener(
        'pointerdown',
        (e) => {
          showTouch();
          set(true);
          edge?.();
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          e.preventDefault();
        },
        { passive: false },
      );
      el?.addEventListener('pointerup', () => set(false));
      el?.addEventListener('pointercancel', () => set(false));
    };

    hold(btnPort, (v) => (this.touchPort = v), () => (this.portEdge = true));
    hold(btnStar, (v) => (this.touchStar = v), () => (this.starEdge = true));
    hold(btnTorp, (v) => (this.touchTorpedo = v), () => (this.torpedoEdge = true));

    window.addEventListener(
      'touchstart',
      () => {
        showTouch();
      },
      { once: true, passive: true },
    );

    // Auto-show on coarse pointers
    if (window.matchMedia('(pointer: coarse)').matches) showTouch();
  }

  /** Sample once per sim tick; clears edge-triggered fires. */
  sample(): InputState {
    const input = emptyInput();
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');

    if (this.usingTouch && (this.stickActive || this.touchThrust || this.touchTurn)) {
      input.thrust = this.touchThrust;
      input.turn = this.touchTurn;
    } else {
      input.thrust = (up ? 1 : 0) + (down ? -0.35 : 0);
      input.turn = (right ? 1 : 0) + (left ? -1 : 0);
    }

    input.mouseSteer = this.mouseSteer && !this.usingTouch;
    const world = this.worldFromScreen(this.mouseX, this.mouseY);
    input.aimX = world.x;
    input.aimY = world.y;

    input.firePort = this.portEdge || this.touchPort;
    input.fireStarboard = this.starEdge || this.touchStar;
    input.fireTorpedo = this.torpedoEdge || this.touchTorpedo;

    // Clear edges after sample
    this.portEdge = false;
    this.starEdge = false;
    this.torpedoEdge = false;

    if (this.injectOverride) return { ...input, ...this.injectOverride };
    return input;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
