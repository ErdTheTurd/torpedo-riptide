import { MUTE_KEY } from '../game/constants';
import type { SimEvent } from '../game/types';

/**
 * Tiny synthesized WebAudio SFX. Starts muted until first user gesture unlocks audio.
 */
export class Sfx {
  muted = true;
  private unlocked = false;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;

  constructor() {
    this.muted = localStorage.getItem(MUTE_KEY) === '1';
  }

  async unlock(): Promise<void> {
    if (this.unlocked) return;
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.35;
    this.master.connect(this.ctx.destination);
    this.unlocked = true;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    localStorage.setItem(MUTE_KEY, m ? '1' : '0');
    if (this.master) this.master.gain.value = m ? 0 : 0.35;
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  handleEvents(events: SimEvent[]): void {
    if (!this.unlocked || this.muted) return;
    for (const e of events) {
      if (e.type === 'cannon_fire') this.boom(e.heavy ? 0.95 : 0.7);
      else if (e.type === 'torpedo_fire') this.whoosh();
      else if (e.type === 'splash') this.splash();
      else if (e.type === 'hit') this.crack(e.heavy ? 1.3 : 1);
      else if (e.type === 'ram') {
        this.boom(0.85);
        this.crack(1.4);
      } else if (e.type === 'ability') this.abilityCue();
      else if (e.type === 'event_start' || e.type === 'bounty') this.horn();
      else if (e.type === 'nuke_launch') this.whoosh();
      else if (e.type === 'nuke_blast') {
        this.boom(2.2);
        this.crack(1.6);
      } else if (e.type === 'sink') {
        this.boom(1);
        this.creak();
      } else if (e.type === 'loot') this.pickup();
      else if (e.type === 'kraken_rise') {
        this.horn();
        this.tone(70, 0.9, 'sawtooth', 0.1, 42);
        this.noise(0.5, 0.12);
      } else if (e.type === 'kraken_slam') {
        this.boom(1.5);
        this.splash();
      } else if (e.type === 'kraken_hit') this.crack(0.8);
      else if (e.type === 'kraken_ink') {
        this.whoosh();
        this.tone(95, 0.7, 'triangle', 0.08, 55);
      } else if (e.type === 'kraken_die') {
        this.boom(2);
        this.creak();
        this.tone(60, 1.1, 'sawtooth', 0.09, 30);
      }
    }
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType,
    gain = 0.2,
    freqEnd?: number,
  ): void {
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd != null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, gain = 0.15): void {
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime;
    const bufferSize = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const g = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t0);
  }

  boom(scale = 1): void {
    this.noise(0.18 * scale, 0.22 * scale);
    this.tone(90, 0.22 * scale, 'sine', 0.25 * scale, 40);
  }

  splash(): void {
    this.noise(0.12, 0.1);
    this.tone(420, 0.1, 'triangle', 0.06, 120);
  }

  crack(scale = 1): void {
    this.noise(0.08 * scale, Math.min(0.28, 0.18 * scale));
    this.tone(220, 0.09 * scale, 'square', 0.08 * scale, 75);
  }

  abilityCue(): void {
    this.tone(320, 0.18, 'triangle', 0.12, 540);
  }

  horn(): void {
    this.tone(165, 0.45, 'sawtooth', 0.09, 158);
    this.tone(247, 0.45, 'triangle', 0.08, 240);
  }

  whoosh(): void {
    this.tone(180, 0.25, 'sawtooth', 0.06, 60);
    this.noise(0.2, 0.08);
  }

  creak(): void {
    this.tone(140, 0.35, 'triangle', 0.07, 70);
  }

  pickup(): void {
    this.tone(520, 0.08, 'sine', 0.07, 780);
  }
}
