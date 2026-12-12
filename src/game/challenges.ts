/**
 * Match Challenges: three bite-sized goals rolled for each match. Progress is read off the same
 * sim events and ship state the HUD already sees, so it works the same offline and online. Rewards
 * are flat Shipwright coins, deposited the moment a goal is met (see main.ts).
 */
import type { SimEvent, WorldState } from './types';

export const CHALLENGES_KEY = 'tr_challenges_v1';

export type ChallengeKind =
  | 'torpKills'
  | 'broadKills'
  | 'loot'
  | 'bounty'
  | 'streak'
  | 'krakenDamage'
  | 'krakenSink'
  | 'survive'
  | 'tier';

export interface ChallengeDef {
  id: string;
  kind: ChallengeKind;
  /** Goal text, parchment-sentence style. */
  text: string;
  /** Progress needed. */
  target: number;
  /** Shipwright coins paid when done. */
  coins: number;
  /** Progress shown as a time (seconds) rather than a count. */
  seconds?: boolean;
}

export const CHALLENGE_POOL: ChallengeDef[] = [
  { id: 'torp3', kind: 'torpKills', text: 'Sink 3 ships with torpedoes', target: 3, coins: 250 },
  { id: 'bounty25', kind: 'bounty', text: 'Hold the Bounty for 25 seconds', target: 25, coins: 300, seconds: true },
  { id: 'loot12', kind: 'loot', text: 'Collect 12 loot drops', target: 12, coins: 150 },
  { id: 'broad4', kind: 'broadKills', text: 'Sink 4 ships with broadsides', target: 4, coins: 200 },
  { id: 'streak3', kind: 'streak', text: 'Reach a 3-kill streak', target: 3, coins: 250 },
  { id: 'krakenHurt', kind: 'krakenDamage', text: 'Deal 200 damage to the Kraken', target: 200, coins: 300 },
  { id: 'krakenSink', kind: 'krakenSink', text: 'Sink the Kraken', target: 1, coins: 400 },
  { id: 'survive120', kind: 'survive', text: 'Stay afloat for 2 minutes', target: 120, coins: 150, seconds: true },
  { id: 'tier2', kind: 'tier', text: 'Reach Tier 3', target: 2, coins: 200 },
];

const BY_ID = new Map(CHALLENGE_POOL.map((c) => [c.id, c]));

export function challengeById(id: string): ChallengeDef | undefined {
  return BY_ID.get(id);
}

function isKraken(d: ChallengeDef): boolean {
  return d.kind === 'krakenDamage' || d.kind === 'krakenSink';
}

/** Three distinct goals, at most one of them about the Kraken. */
export function rollChallengeIds(rand: () => number = Math.random): string[] {
  const pool = [...CHALLENGE_POOL];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  const out: ChallengeDef[] = [];
  for (const d of pool) {
    if (out.length >= 3) break;
    if (isKraken(d) && out.some(isKraken)) continue;
    out.push(d);
  }
  return out.map((d) => d.id);
}

function validIds(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length !== 3) return null;
  const ids = raw.filter((x): x is string => typeof x === 'string' && BY_ID.has(x));
  if (ids.length !== 3 || new Set(ids).size !== 3) return null;
  return ids;
}

/** The goals waiting for the next match (kept in localStorage so a reload shows the same three). */
export function loadNextChallengeIds(): string[] {
  try {
    const raw = localStorage.getItem(CHALLENGES_KEY);
    if (raw) {
      const ids = validIds((JSON.parse(raw) as { ids?: unknown }).ids);
      if (ids) return ids;
    }
  } catch {
    /* fall through to a fresh roll */
  }
  return rollNextChallengeIds();
}

/** Rolls and stores a fresh set for the next match. */
export function rollNextChallengeIds(): string[] {
  const ids = rollChallengeIds();
  try {
    localStorage.setItem(CHALLENGES_KEY, JSON.stringify({ ids }));
  } catch {
    /* private mode: the set just will not persist */
  }
  return ids;
}

export interface ChallengeState {
  def: ChallengeDef;
  progress: number;
  done: boolean;
}

export function formatChallengeProgress(c: ChallengeState): string {
  const p = Math.min(c.def.target, Math.floor(c.progress));
  if (c.def.seconds) return p + '/' + c.def.target + 's';
  return p + '/' + c.def.target;
}

export class MatchChallenges {
  readonly list: ChallengeState[];
  coinsEarned = 0;
  onComplete: ((c: ChallengeState) => void) | null = null;
  private bountyT = 0;
  private aliveT = 0;
  private counts: Record<'torpKills' | 'broadKills' | 'loot' | 'krakenDamage' | 'krakenSink', number> = {
    torpKills: 0,
    broadKills: 0,
    loot: 0,
    krakenDamage: 0,
    krakenSink: 0,
  };

  constructor(ids: string[]) {
    this.list = ids
      .map((id) => challengeById(id))
      .filter((d): d is ChallengeDef => !!d)
      .map((def) => ({ def, progress: 0, done: false }));
  }

  get doneCount(): number {
    return this.list.filter((c) => c.done).length;
  }

  completed(): ChallengeState[] {
    return this.list.filter((c) => c.done);
  }

  private onEvent(e: SimEvent, me: number): void {
    switch (e.type) {
      case 'sink':
        if (e.attackerId === me && e.shipId !== me) {
          if (e.value === 2) this.counts.torpKills++;
          else if (e.value === 1) this.counts.broadKills++;
        }
        break;
      case 'loot':
        if (e.shipId === me && e.label !== 'REVIVED') this.counts.loot++;
        break;
      case 'kraken_hit':
        if (e.attackerId === me) this.counts.krakenDamage += e.value ?? 0;
        break;
      case 'kraken_die':
        if (e.value === 1 && e.attackerId === me) this.counts.krakenSink++;
        break;
      default:
        break;
    }
  }

  /** Feed one step (offline: DT) or one displayed frame (online) of the local world. */
  update(world: WorldState, dt: number): void {
    const me = world.ships.find((s) => s.id === world.playerId);
    if (!me) return;
    for (const e of world.events) this.onEvent(e, me.id);
    const afloat = me.alive && me.sinking === 0;
    if (afloat) {
      this.aliveT += dt;
      if (me.isBounty) this.bountyT += dt;
    }
    for (const c of this.list) {
      if (c.done) continue;
      switch (c.def.kind) {
        case 'torpKills':
        case 'broadKills':
        case 'loot':
        case 'krakenDamage':
        case 'krakenSink':
          c.progress = this.counts[c.def.kind];
          break;
        case 'bounty':
          c.progress = this.bountyT;
          break;
        case 'survive':
          c.progress = this.aliveT;
          break;
        case 'streak':
          c.progress = Math.max(c.progress, me.bestStreak);
          break;
        case 'tier':
          c.progress = Math.max(c.progress, me.tier);
          break;
      }
      if (c.progress >= c.def.target) {
        c.done = true;
        c.progress = c.def.target;
        this.coinsEarned += c.def.coins;
        this.onComplete?.(c);
      }
    }
  }
}
