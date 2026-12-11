/** Permanent shop upgrades + one-run boosts (coin economy). */

/** Shop ICBM Strikes: a repeatable 1M coin pack that adds 5 /icbm launches (used up one per launch outside /god-mode). */
export const ICBM_PACK_COST = 1_000_000;
export const ICBM_PACK_USES = 5;
/** Most ICBM uses a save can hold, so a bad value never runs away. */
export const ICBM_USES_MAX = 99_999;

/** Whole, non-negative ICBM use count (missing or bad values read as 0). */
export function clampIcbmUses(n: unknown): number {
  const v = Math.floor(Number(n ?? 0));
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(ICBM_USES_MAX, v));
}

/** Shop Island-Dodging Torpedoes: one level, 100M coins. */
export const ISLAND_DODGE_COST = 100_000_000;

/** Shop Heat-Seeking Torpedoes: 8 levels, 1M coins doubling each level (1M … 128M). */
export const HOMING_SHOP_MAX_LEVEL = 8;

export type MetaUpgradeId =
  | 'start_hull'
  | 'faster_reload'
  | 'start_torp'
  | 'faster_sail'
  | 'loot_magnet'
  | 'coin_bonus'
  | 'head_start'
  | 'spawn_shield'
  | 'homing_torpedoes'
  | 'island_dodging_torpedoes';

export type BoostId = 'double_coins' | 'extra_life' | 'powder_start' | 'spare_torps';

export interface MetaUpgradeDef {
  id: MetaUpgradeId;
  name: string;
  blurb: string;
  maxLevel: number;
  /** Cost to buy level `level` (1-based). */
  costForLevel: (level: number) => number;
  /** Plain text for the next level effect (level is current; describes level+1). */
  nextEffect: (currentLevel: number) => string;
  /** Plain text for current effect, or null at level 0. */
  currentEffect: (level: number) => string | null;
}

export interface BoostDef {
  id: BoostId;
  name: string;
  blurb: string;
  price: number;
  /** Max stack in inventory. */
  maxStack: number;
}

export const META_UPGRADES: MetaUpgradeDef[] = [
  {
    id: 'start_hull',
    name: 'More Starting Hull',
    blurb: 'Begin each run with extra hull.',
    maxLevel: 5,
    costForLevel: (lv) => [80, 160, 280, 450, 700][lv - 1]!,
    nextEffect: (cur) => `+${(cur + 1) * 14} max hull at spawn`,
    currentEffect: (lv) => (lv > 0 ? `+${lv * 14} max hull at spawn` : null),
  },
  {
    id: 'faster_reload',
    name: 'Faster Reload',
    blurb: 'Cannons and torpedoes reload faster.',
    maxLevel: 5,
    costForLevel: (lv) => [90, 180, 300, 480, 750][lv - 1]!,
    nextEffect: (cur) => `${(cur + 1) * 5}% faster reload`,
    currentEffect: (lv) => (lv > 0 ? `${lv * 5}% faster reload` : null),
  },
  {
    id: 'start_torp',
    name: 'Extra Torpedo',
    blurb: 'Start with more torpedo charges.',
    maxLevel: 3,
    costForLevel: (lv) => [100, 220, 400][lv - 1]!,
    nextEffect: (cur) => `+${cur + 1} torpedo at spawn`,
    currentEffect: (lv) => (lv > 0 ? `+${lv} torpedo at spawn` : null),
  },
  {
    id: 'faster_sail',
    name: 'Faster Sailing',
    blurb: 'Higher top speed every run.',
    maxLevel: 5,
    costForLevel: (lv) => [85, 170, 290, 460, 720][lv - 1]!,
    nextEffect: (cur) => `+${(cur + 1) * 4}% top speed`,
    currentEffect: (lv) => (lv > 0 ? `+${lv * 4}% top speed` : null),
  },
  {
    id: 'loot_magnet',
    name: 'Bigger Loot Magnet',
    blurb: 'Pick up loot from farther away.',
    maxLevel: 5,
    costForLevel: (lv) => [70, 140, 250, 400, 620][lv - 1]!,
    nextEffect: (cur) => `+${(cur + 1) * 16} pickup range`,
    currentEffect: (lv) => (lv > 0 ? `+${lv * 16} pickup range` : null),
  },
  {
    id: 'coin_bonus',
    name: 'Coin Bonus',
    blurb: 'Earn more coins at the end of a run.',
    maxLevel: 5,
    costForLevel: (lv) => [120, 240, 400, 640, 980][lv - 1]!,
    nextEffect: (cur) => `+${(cur + 1) * 6}% coins from runs`,
    currentEffect: (lv) => (lv > 0 ? `+${lv * 6}% coins from runs` : null),
  },
  {
    id: 'head_start',
    name: 'Head Start',
    blurb: 'Start each run with more score.',
    maxLevel: 4,
    costForLevel: (lv) => [150, 320, 560, 900][lv - 1]!,
    nextEffect: (cur) => {
      const scores = [50, 110, 180, 260];
      return `Start at ${scores[cur]!} score`;
    },
    currentEffect: (lv) => {
      if (lv <= 0) return null;
      const scores = [50, 110, 180, 260];
      return `Start at ${scores[lv - 1]!} score`;
    },
  },
  {
    id: 'spawn_shield',
    name: 'Thicker Spawn Shield',
    blurb: 'Longer invulnerability after spawning.',
    maxLevel: 4,
    costForLevel: (lv) => [75, 160, 280, 450][lv - 1]!,
    nextEffect: (cur) => `+${((cur + 1) * 0.9).toFixed(1)}s spawn shield`,
    currentEffect: (lv) => (lv > 0 ? `+${(lv * 0.9).toFixed(1)}s spawn shield` : null),
  },
  {
    id: 'homing_torpedoes',
    name: 'Heat-Seeking Torpedoes',
    blurb: 'Your torpedoes lock onto nearby ships and curve toward them.',
    maxLevel: HOMING_SHOP_MAX_LEVEL,
    costForLevel: (lv) => 1_000_000 * 2 ** (lv - 1),
    nextEffect: (cur) => homingCurveText(cur + 1),
    currentEffect: (lv) => (lv > 0 ? homingCurveText(lv) : null),
  },
  // Appended last: META_UPGRADES order is the online loadout wire order, so old clients' shorter arrays pad with 0.
  {
    id: 'island_dodging_torpedoes',
    name: 'Island-Dodging Torpedoes',
    blurb: 'Torpedoes curve around islands instead of crashing.',
    maxLevel: 1,
    costForLevel: () => ISLAND_DODGE_COST,
    nextEffect: () => 'Your torpedoes steer clear of island shores',
    currentEffect: (lv) => (lv > 0 ? 'Your torpedoes steer clear of island shores' : null),
  },
];

/**
 * Order the Shipwright shows Upgrades in. Display only: META_UPGRADES order is the online
 * loadout wire order, so it must not change. Heat-Seeking Torpedoes goes first (Island-Dodging right below it) so both are visible without scrolling.
 */
export const SHOP_UPGRADE_ORDER: MetaUpgradeId[] = [
  'homing_torpedoes',
  'island_dodging_torpedoes',
  ...META_UPGRADES.map((u) => u.id).filter((id) => id !== 'homing_torpedoes' && id !== 'island_dodging_torpedoes'),
];

export function shopUpgradeList(): MetaUpgradeDef[] {
  return SHOP_UPGRADE_ORDER.map((id) => META_UPGRADES.find((u) => u.id === id)!);
}

export const BOOST_CATALOG: BoostDef[] = [
  {
    id: 'double_coins',
    name: 'Double Coins',
    blurb: '2× coins from your next run.',
    price: 220,
    maxStack: 5,
  },
  {
    id: 'extra_life',
    name: 'Extra Life',
    blurb: 'Revive once next run (half hull).',
    price: 380,
    maxStack: 3,
  },
  {
    id: 'powder_start',
    name: 'Powder Keg',
    blurb: 'Start next run with a powder buff.',
    price: 140,
    maxStack: 5,
  },
  {
    id: 'spare_torps',
    name: 'Spare Torpedoes',
    blurb: 'Start next run with full torpedoes +1.',
    price: 160,
    maxStack: 5,
  },
];

/**
 * Turn rate (rad/s) of a shop heat seeker at each level. Level 0 = straight.
 * Level 8 matches /god-mode (GOD.homingTurn = 6.5), which always uses full strength.
 */
const HOMING_SHOP_TURN = [0, 1.2, 1.7, 2.3, 3.0, 3.8, 4.6, 5.5, 6.5] as const;
/** Lock range for shop heat seekers, growing a little each level. */
const HOMING_SHOP_RANGE = [0, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500] as const;

export function clampHomingLevel(level: number | undefined): number {
  const n = Math.floor(Number(level ?? 0));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(HOMING_SHOP_MAX_LEVEL, n));
}

export function homingTurnForLevel(level: number): number {
  return HOMING_SHOP_TURN[clampHomingLevel(level)]!;
}

export function homingRangeForLevel(level: number): number {
  return HOMING_SHOP_RANGE[clampHomingLevel(level)]!;
}

function homingCurveText(level: number): string {
  const t = homingTurnForLevel(level);
  const feel = level <= 2 ? 'gentle curve' : level <= 5 ? 'medium curve' : level <= 7 ? 'sharp curve' : 'tightest curve';
  return feel + ', turns ' + t.toFixed(1) + ' rad/s';
}

/** Compact coin text: 950 -> "950", 15_000 -> "15K", 1_000_000 -> "1M", 128_000_000 -> "128M". */
export function formatCoinsShort(n: number): string {
  const v = Math.max(0, Math.floor(n));
  const trim = (x: number) => (Math.round(x * 10) / 10).toString();
  if (v >= 1_000_000_000) return trim(v / 1_000_000_000) + 'B';
  if (v >= 1_000_000) return trim(v / 1_000_000) + 'M';
  if (v >= 10_000) return trim(v / 1_000) + 'K';
  return v.toLocaleString('en-US');
}

const upgradeById = new Map(META_UPGRADES.map((u) => [u.id, u]));
const boostById = new Map(BOOST_CATALOG.map((b) => [b.id, b]));

export function getMetaUpgrade(id: string): MetaUpgradeDef | null {
  return upgradeById.get(id as MetaUpgradeId) ?? null;
}

export function getBoost(id: string): BoostDef | null {
  return boostById.get(id as BoostId) ?? null;
}

export function emptyUpgradeLevels(): Record<MetaUpgradeId, number> {
  return {
    start_hull: 0,
    faster_reload: 0,
    start_torp: 0,
    faster_sail: 0,
    loot_magnet: 0,
    coin_bonus: 0,
    head_start: 0,
    spawn_shield: 0,
    homing_torpedoes: 0,
    island_dodging_torpedoes: 0,
  };
}

export function emptyBoostCounts(): Record<BoostId, number> {
  return {
    double_coins: 0,
    extra_life: 0,
    powder_start: 0,
    spare_torps: 0,
  };
}

export function totalUpgradeLevels(levels: Partial<Record<MetaUpgradeId, number>> | undefined): number {
  let n = 0;
  for (const u of META_UPGRADES) n += Math.max(0, Math.floor(levels?.[u.id] ?? 0));
  return n;
}

/** Resolved combat/economy knobs for one run. */
export interface RunMetaMods {
  hullFlat: number;
  reloadMult: number;
  speedMult: number;
  startTorps: number;
  lootMagnet: number;
  coinMult: number;
  headStartScore: number;
  spawnShieldBonus: number;
  doubleCoins: boolean;
  extraLives: number;
  powderStart: boolean;
  spareTorps: boolean;
  botSkillBoost: number;
  botScoreBoost: number;
  /** Shop Heat-Seeking Torpedoes level (0 = straight torpedoes). */
  homingLevel: number;
  /** Shop Island-Dodging Torpedoes owned (torpedoes steer around islands). */
  islandDodge: boolean;
}

export function resolveRunMeta(
  levels: Partial<Record<MetaUpgradeId, number>>,
  armed: readonly string[],
): RunMetaMods {
  const hullLv = levels.start_hull ?? 0;
  const reloadLv = levels.faster_reload ?? 0;
  const torpLv = levels.start_torp ?? 0;
  const sailLv = levels.faster_sail ?? 0;
  const magnetLv = levels.loot_magnet ?? 0;
  const coinLv = levels.coin_bonus ?? 0;
  const headLv = levels.head_start ?? 0;
  const shieldLv = levels.spawn_shield ?? 0;
  const headScores = [0, 50, 110, 180, 260];
  const total = totalUpgradeLevels(levels);

  return {
    hullFlat: hullLv * 14,
    reloadMult: Math.max(0.72, 1 - reloadLv * 0.05),
    speedMult: 1 + sailLv * 0.04,
    startTorps: torpLv,
    lootMagnet: magnetLv * 16,
    coinMult: 1 + coinLv * 0.06,
    headStartScore: headScores[Math.min(headLv, headScores.length - 1)]!,
    spawnShieldBonus: shieldLv * 0.9,
    doubleCoins: armed.includes('double_coins'),
    extraLives: armed.includes('extra_life') ? 1 : 0,
    powderStart: armed.includes('powder_start'),
    spareTorps: armed.includes('spare_torps'),
    botSkillBoost: Math.min(0.22, total * 0.012),
    botScoreBoost: Math.min(160, total * 8),
    homingLevel: clampHomingLevel(levels.homing_torpedoes),
    islandDodge: (levels.island_dodging_torpedoes ?? 0) >= 1,
  };
}
