export type QualitySetting = 'auto' | 'high' | 'low';
export type ResolvedQuality = 'high' | 'low';

export const QUALITY_KEY = 'tr_quality_v1';

/** Consistent top-left sun direction (light comes from NW, shadows cast SE). */
export const SUN_SHADOW_X = 0.72;
export const SUN_SHADOW_Y = 0.69;

/** Consistent prevailing trade-wind vector (blowing ENE). */
export const WIND_X = 0.88;
export const WIND_Y = -0.47;
export const WIND_ANGLE = Math.atan2(WIND_Y, WIND_X);

export class QualityController {
  setting: QualitySetting = 'auto';
  effective: ResolvedQuality = 'high';
  private lowFpsSeconds = 0;
  private autoDropped = false;
  /**
   * Dynamic resolution (1 = full budget). Steps down before Auto drops to Low,
   * so the art keeps all its detail and only the backing-store size shrinks.
   */
  resScale = 1;
  private slowSeconds = 0;
  onAutoDrop: ((msg: string) => void) | null = null;
  onChange: (() => void) | null = null;

  constructor() {
    const saved = localStorage.getItem(QUALITY_KEY);
    if (saved === 'auto' || saved === 'high' || saved === 'low') {
      this.setting = saved;
    }
    this.resolveInitial();
  }

  private resolveInitial(): void {
    if (this.setting === 'high') {
      this.effective = 'high';
      return;
    }
    if (this.setting === 'low') {
      this.effective = 'low';
      return;
    }
    // Auto: start High on capable devices, Low only on clearly constrained hardware
    const cores = navigator.hardwareConcurrency ?? 4;
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
    this.effective = cores <= 2 || mem <= 2 ? 'low' : 'high';
    this.autoDropped = false;
    this.lowFpsSeconds = 0;
    this.resScale = 1;
    this.slowSeconds = 0;
  }

  setSetting(next: QualitySetting): void {
    this.setting = next;
    localStorage.setItem(QUALITY_KEY, next);
    this.resolveInitial();
    this.onChange?.();
  }

  get isHigh(): boolean {
    return this.effective === 'high';
  }

  get maxDpr(): number {
    return this.isHigh ? 2 : 1.5;
  }

  /**
   * Max canvas backing-store pixels. Retina/4K screens at full DPR are 6-8M pixels,
   * and every full-screen layer (sea wash, cloud shadows, paper grain) is paid per pixel.
   */
  get pixelBudget(): number {
    return this.isHigh ? 3_000_000 : 1_600_000;
  }

  /** Called during active gameplay; drops Auto from High -> Low if FPS < 55 for ~3.5s. */
  sampleFrame(fps: number, dt: number, activeGameplay: boolean): void {
    // Dynamic resolution first (any setting): fewer pixels, same drawing.
    if (activeGameplay && fps > 0 && fps < 50 && this.resScale > 0.71) {
      this.slowSeconds += dt;
      if (this.slowSeconds >= 2) {
        this.slowSeconds = 0;
        this.lowFpsSeconds = 0;
        this.resScale = Math.max(0.7, this.resScale - 0.15);
        this.onChange?.();
        return;
      }
    } else {
      this.slowSeconds = Math.max(0, this.slowSeconds - dt);
    }
    if (this.setting !== 'auto' || this.effective !== 'high' || this.autoDropped || !activeGameplay) {
      this.lowFpsSeconds = 0;
      return;
    }
    if (fps > 0 && fps < 55) {
      this.lowFpsSeconds += dt;
      if (this.lowFpsSeconds >= 3.5) {
        this.effective = 'low';
        this.autoDropped = true;
        this.lowFpsSeconds = 0;
        this.onChange?.();
        this.onAutoDrop?.('Graphics set to Low to keep 60fps');
      }
    } else {
      this.lowFpsSeconds = Math.max(0, this.lowFpsSeconds - dt * 1.5);
    }
  }
}
