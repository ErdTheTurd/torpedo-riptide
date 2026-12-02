import type { BotPersonality } from './types';

export const DIFFICULTY_KEY = 'tr_difficulty_v1';

export type DifficultyId = 'easy' | 'normal' | 'hard' | 'brutal' | 'insane';

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** End-of-run coin multiplier (layered with shop coin bonus). */
  coinMult: number;
  botCount: number;
  /** Base skill roll before shop upgrade boost. */
  skillMin: number;
  skillMax: number;
  hullMult: number;
  damageMult: number;
  /** Scales lead prediction and firing arc strictness (>1 = sharper aim). */
  aimMult: number;
  /** Scales AI decision interval (<1 = reacts faster). */
  reactionMult: number;
  /** Scales broadside charge time before release (<1 = fires sooner). */
  fireChargeMult: number;
  /** Scales hunt range. */
  aggroMult: number;
  /** Extra targeting score when the prey is the player. */
  huntPlayerBias: number;
  /** Scales prey spawn-grace window (>1 = longer soft target period). */
  preyGraceMult: number;
  /** Chance a mid/late bot starts with score/tier progress. */
  startProgressChance: number;
  startScoreMin: number;
  startScoreMax: number;
  /** Weighted personality pool (higher weight = more common). */
  personalities: ReadonlyArray<{ id: BotPersonality; weight: number }>;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  {
    id: 'easy',
    label: 'Easy',
    coinMult: 0.75,
    botCount: 8,
    skillMin: 0.22,
    skillMax: 0.48,
    hullMult: 0.82,
    damageMult: 0.72,
    aimMult: 0.55,
    reactionMult: 1.55,
    fireChargeMult: 1.35,
    aggroMult: 0.55,
    huntPlayerBias: 0,
    preyGraceMult: 1.7,
    startProgressChance: 0.12,
    startScoreMin: 20,
    startScoreMax: 80,
    personalities: [
      { id: 'scavenger', weight: 3 },
      { id: 'skirmisher', weight: 2 },
      { id: 'hunter', weight: 1 },
      { id: 'raider', weight: 1 },
    ],
  },
  {
    id: 'normal',
    label: 'Normal',
    coinMult: 1,
    botCount: 12,
    skillMin: 0.38,
    skillMax: 0.94,
    hullMult: 1,
    damageMult: 1,
    aimMult: 1,
    reactionMult: 1,
    fireChargeMult: 1,
    aggroMult: 1,
    huntPlayerBias: 40,
    preyGraceMult: 1,
    startProgressChance: 0.35,
    startScoreMin: 70,
    startScoreMax: 210,
    personalities: [
      { id: 'raider', weight: 1 },
      { id: 'skirmisher', weight: 1 },
      { id: 'ironram', weight: 1 },
      { id: 'scavenger', weight: 1 },
      { id: 'hunter', weight: 1 },
      { id: 'bountyhunter', weight: 1 },
    ],
  },
  {
    id: 'hard',
    label: 'Hard',
    coinMult: 1.25,
    botCount: 14,
    skillMin: 0.55,
    skillMax: 0.96,
    hullMult: 1.12,
    damageMult: 1.15,
    aimMult: 1.2,
    reactionMult: 0.82,
    fireChargeMult: 0.85,
    aggroMult: 1.25,
    huntPlayerBias: 110,
    preyGraceMult: 0.75,
    startProgressChance: 0.5,
    startScoreMin: 90,
    startScoreMax: 260,
    personalities: [
      { id: 'raider', weight: 2 },
      { id: 'hunter', weight: 2 },
      { id: 'skirmisher', weight: 1 },
      { id: 'ironram', weight: 2 },
      { id: 'bountyhunter', weight: 2 },
      { id: 'scavenger', weight: 1 },
    ],
  },
  {
    id: 'brutal',
    label: 'Brutal',
    coinMult: 1.5,
    botCount: 16,
    skillMin: 0.7,
    skillMax: 0.98,
    hullMult: 1.22,
    damageMult: 1.28,
    aimMult: 1.4,
    reactionMult: 0.68,
    fireChargeMult: 0.72,
    aggroMult: 1.45,
    huntPlayerBias: 180,
    preyGraceMult: 0.55,
    startProgressChance: 0.65,
    startScoreMin: 120,
    startScoreMax: 320,
    personalities: [
      { id: 'raider', weight: 3 },
      { id: 'ironram', weight: 3 },
      { id: 'bountyhunter', weight: 3 },
      { id: 'hunter', weight: 2 },
      { id: 'skirmisher', weight: 1 },
      { id: 'scavenger', weight: 1 },
    ],
  },
  {
    id: 'insane',
    label: 'Insane',
    coinMult: 2,
    botCount: 18,
    skillMin: 0.86,
    skillMax: 1,
    hullMult: 1.38,
    damageMult: 1.45,
    aimMult: 1.65,
    reactionMult: 0.55,
    fireChargeMult: 0.58,
    aggroMult: 1.7,
    huntPlayerBias: 280,
    preyGraceMult: 0.35,
    startProgressChance: 0.85,
    startScoreMin: 160,
    startScoreMax: 400,
    personalities: [
      { id: 'raider', weight: 3 },
      { id: 'ironram', weight: 3 },
      { id: 'bountyhunter', weight: 4 },
      { id: 'hunter', weight: 2 },
      { id: 'skirmisher', weight: 1 },
    ],
  },
];

const BY_ID = new Map(DIFFICULTIES.map((d) => [d.id, d]));

export function difficultyIndex(id: DifficultyId): number {
  return Math.max(0, DIFFICULTIES.findIndex((d) => d.id === id));
}

export function difficultyByIndex(index: number): DifficultyDef {
  const i = Math.max(0, Math.min(DIFFICULTIES.length - 1, Math.round(index)));
  return DIFFICULTIES[i]!;
}

export function getDifficulty(id: DifficultyId | string | null | undefined): DifficultyDef {
  if (id && BY_ID.has(id as DifficultyId)) return BY_ID.get(id as DifficultyId)!;
  return BY_ID.get('normal')!;
}

export function loadDifficulty(): DifficultyDef {
  try {
    return getDifficulty(localStorage.getItem(DIFFICULTY_KEY));
  } catch {
    return getDifficulty('normal');
  }
}

export function saveDifficulty(id: DifficultyId): DifficultyDef {
  const def = getDifficulty(id);
  try {
    localStorage.setItem(DIFFICULTY_KEY, def.id);
  } catch {
    /* ignore quota / private mode */
  }
  return def;
}

export function pickPersonality(
  def: DifficultyDef,
  rng: { next: () => number },
): BotPersonality {
  const total = def.personalities.reduce((sum, p) => sum + p.weight, 0);
  let roll = rng.next() * total;
  for (const p of def.personalities) {
    roll -= p.weight;
    if (roll <= 0) return p.id;
  }
  return def.personalities[def.personalities.length - 1]!.id;
}
