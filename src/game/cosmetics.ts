import { COSMETICS_KEY, FIRST_SAIL_KEY } from './constants';
import type { Rng } from './rng';
import type { GameStats } from './types';
import {
  BOOST_CATALOG,
  ICBM_PACK_COST,
  ICBM_PACK_USES,
  META_UPGRADES,
  clampIcbmUses,
  emptyBoostCounts,
  emptyUpgradeLevels,
  getBoost,
  getMetaUpgrade,
  totalUpgradeLevels,
  type BoostId,
  type MetaUpgradeId,
} from './metaProgress';

export type CosmeticSlot = 'hull' | 'sails' | 'flag' | 'trail' | 'figurehead';

export interface CosmeticItem {
  id: string;
  slot: CosmeticSlot;
  name: string;
  blurb: string;
  price: number;
  /** Visual knobs consumed by the renderer (palette-limited). */
  hull?: string;
  trim?: string;
  sailPattern?: 'plain' | 'stripes' | 'patched' | 'crest' | 'cross' | 'bands' | 'checks';
  sailTint?: string;
  flagColor?: string;
  trailTint?: string;
  figurehead?: 'none' | 'serpent' | 'albatross' | 'ram' | 'lantern' | 'anchor' | 'kraken' | 'swordfish' | 'barrel' | 'compass';
  figureheadTint?: string;
}

export interface EquippedCosmetics {
  hull: string | null;
  sails: string | null;
  flag: string | null;
  trail: string | null;
  figurehead: string | null;
}

export interface CosmeticsSave {
  v: 1 | 2 | 3;
  coins: number;
  owned: string[];
  equipped: EquippedCosmetics;
  /** Permanent perk levels (v3+). */
  upgrades: Record<MetaUpgradeId, number>;
  /** Owned one-run boost counts (v3+). */
  boosts: Record<BoostId, number>;
  /** Boosts armed for the next run (consumed on start). */
  armedBoosts: BoostId[];
  /** Bought /icbm launches left (1M pack = +5). Older saves without it read as 0. */
  icbmUses: number;
}

export interface ResolvedCosmetics {
  hull: string | null;
  trim: string | null;
  sailPattern: 'plain' | 'stripes' | 'patched' | 'crest' | 'cross' | 'bands' | 'checks';
  sailTint: string | null;
  flagColor: string | null;
  trailTint: string | null;
  figurehead: 'none' | 'serpent' | 'albatross' | 'ram' | 'lantern' | 'anchor' | 'kraken' | 'swordfish' | 'barrel' | 'compass';
  figureheadTint: string | null;
}

export interface CoinBreakdown {
  sinks: number;
  loot: number;
  placement: number;
  streak: number;
  bounty: number;
  survival: number;
  firstSail: number;
  total: number;
}

/** Hand-drawn cosmetics. One free default per slot; cheap ~50c up to ~1500c prestige. */
export const COSMETIC_CATALOG: CosmeticItem[] = [
  // Hull Paint
  {
    id: 'hull_chart_rust',
    slot: 'hull',
    name: 'Stock Rust',
    blurb: 'Default hull paint.',
    price: 0,
    hull: '#a84b3a',
    trim: '#e3c77e',
  },
  {
    id: 'hull_harbor_teal',
    slot: 'hull',
    name: 'Harbor Teal',
    blurb: 'Teal hull paint.',
    price: 55,
    hull: '#2d5866',
    trim: '#b89b63',
  },
  {
    id: 'hull_olive_weed',
    slot: 'hull',
    name: 'Weed Olive',
    blurb: 'Olive hull paint.',
    price: 70,
    hull: '#4e5d47',
    trim: '#c2a76d',
  },
  {
    id: 'hull_storm_indigo',
    slot: 'hull',
    name: 'Storm Indigo',
    blurb: 'Indigo hull paint.',
    price: 180,
    hull: '#384c63',
    trim: '#bfa56b',
  },
  {
    id: 'hull_plum_weather',
    slot: 'hull',
    name: 'Weathered Plum',
    blurb: 'Plum hull paint.',
    price: 320,
    hull: '#5b4b5c',
    trim: '#c7aa74',
  },
  {
    id: 'hull_gilded_umber',
    slot: 'hull',
    name: 'Gilded Umber',
    blurb: 'Umber hull, mustard trim.',
    price: 980,
    hull: '#6f5943',
    trim: '#e3c77e',
  },

  // Sails
  {
    id: 'sail_plain_cream',
    slot: 'sails',
    name: 'Plain Cream',
    blurb: 'Plain cream sails.',
    price: 0,
    sailPattern: 'plain',
  },
  {
    id: 'sail_ink_stripes',
    slot: 'sails',
    name: 'Ink Stripes',
    blurb: 'Striped sails.',
    price: 85,
    sailPattern: 'stripes',
    sailTint: '#1a4a5a',
  },
  {
    id: 'sail_patched',
    slot: 'sails',
    name: 'Patched Canvas',
    blurb: 'Patched sails.',
    price: 160,
    sailPattern: 'patched',
  },
  {
    id: 'sail_crest_band',
    slot: 'sails',
    name: 'House Crest',
    blurb: 'Crest on the main sail.',
    price: 420,
    sailPattern: 'crest',
    sailTint: '#a84b3a',
  },
  {
    id: 'sail_cross_hatch',
    slot: 'sails',
    name: 'Cross-Hatch Cloth',
    blurb: 'Cross-hatched sails.',
    price: 1100,
    sailPattern: 'cross',
    sailTint: '#0d2b36',
  },

  // Flags
  {
    id: 'flag_rust_pennant',
    slot: 'flag',
    name: 'Rust Pennant',
    blurb: 'Rust-colored flag.',
    price: 0,
    flagColor: '#a84b3a',
  },
  {
    id: 'flag_mustard',
    slot: 'flag',
    name: 'Mustard Streamer',
    blurb: 'Mustard flag.',
    price: 95,
    flagColor: '#c4a35a',
  },
  {
    id: 'flag_teal',
    slot: 'flag',
    name: 'Shoal Teal',
    blurb: 'Teal flag.',
    price: 210,
    flagColor: '#397c82',
  },
  {
    id: 'flag_ink',
    slot: 'flag',
    name: 'Deep Ink',
    blurb: 'Dark ink flag.',
    price: 540,
    flagColor: '#0d2b36',
  },

  // Wake / Smoke trail tint
  {
    id: 'trail_foam',
    slot: 'trail',
    name: 'Foam Wake',
    blurb: 'Default wake color.',
    price: 0,
    trailTint: '#ece2cc',
  },
  {
    id: 'trail_teal_mist',
    slot: 'trail',
    name: 'Teal Mist',
    blurb: 'Teal wake and smoke.',
    price: 120,
    trailTint: '#5a9999',
  },
  {
    id: 'trail_mustard_haze',
    slot: 'trail',
    name: 'Mustard Haze',
    blurb: 'Mustard wake and smoke.',
    price: 280,
    trailTint: '#c4a35a',
  },
  {
    id: 'trail_ink_plume',
    slot: 'trail',
    name: 'Ink Plume',
    blurb: 'Dark wake and smoke.',
    price: 860,
    trailTint: '#1a4a5a',
  },

  // Figureheads
  {
    id: 'fig_none',
    slot: 'figurehead',
    name: 'Bare Stem',
    blurb: 'No figurehead.',
    price: 0,
    figurehead: 'none',
  },
  {
    id: 'fig_serpent',
    slot: 'figurehead',
    name: 'Serpent Stem',
    blurb: 'Serpent figurehead.',
    price: 150,
    figurehead: 'serpent',
  },
  {
    id: 'fig_albatross',
    slot: 'figurehead',
    name: 'Albatross',
    blurb: 'Albatross figurehead.',
    price: 260,
    figurehead: 'albatross',
  },
  {
    id: 'fig_ram',
    slot: 'figurehead',
    name: 'Bronze Ram',
    blurb: 'Ram figurehead.',
    price: 480,
    figurehead: 'ram',
  },
  {
    id: 'fig_lantern',
    slot: 'figurehead',
    name: 'Bow Lantern',
    blurb: 'Lantern figurehead.',
    price: 720,
    figurehead: 'lantern',
  },
  {
    id: 'fig_anchor',
    slot: 'figurehead',
    name: 'Anchor Crest',
    blurb: 'Anchor figurehead.',
    price: 1200,
    figurehead: 'anchor',
  },

  // --- Extra hull paints ---
  {
    id: 'hull_sand_bar',
    slot: 'hull',
    name: 'Sand Bar',
    blurb: 'Sandy hull paint.',
    price: 50,
    hull: '#bda880',
    trim: '#6f5943',
  },
  {
    id: 'hull_shoal_green',
    slot: 'hull',
    name: 'Shoal Green',
    blurb: 'Muted green hull.',
    price: 110,
    hull: '#485d40',
    trim: '#c4a35a',
  },
  {
    id: 'hull_iron_gray',
    slot: 'hull',
    name: 'Iron Gray',
    blurb: 'Cool gray hull.',
    price: 240,
    hull: '#4c5c63',
    trim: '#e3c77e',
  },
  {
    id: 'hull_brick_red',
    slot: 'hull',
    name: 'Brick Red',
    blurb: 'Deep red hull.',
    price: 410,
    hull: '#732e22',
    trim: '#c4a35a',
  },
  {
    id: 'hull_night_navy',
    slot: 'hull',
    name: 'Night Navy',
    blurb: 'Dark navy hull.',
    price: 860,
    hull: '#1a4a5a',
    trim: '#e3c77e',
  },
  {
    id: 'hull_bone_white',
    slot: 'hull',
    name: 'Bone White',
    blurb: 'Pale hull, dark trim.',
    price: 1400,
    hull: '#d6c49e',
    trim: '#0d2b36',
  },

  // --- Extra sails ---
  {
    id: 'sail_rust_bands',
    slot: 'sails',
    name: 'Rust Bands',
    blurb: 'Horizontal rust bands.',
    price: 60,
    sailPattern: 'bands',
    sailTint: '#a84b3a',
  },
  {
    id: 'sail_teal_stripes',
    slot: 'sails',
    name: 'Teal Stripes',
    blurb: 'Teal striped sails.',
    price: 130,
    sailPattern: 'stripes',
    sailTint: '#397c82',
  },
  {
    id: 'sail_mustard_checks',
    slot: 'sails',
    name: 'Mustard Checks',
    blurb: 'Checked mustard sails.',
    price: 290,
    sailPattern: 'checks',
    sailTint: '#c4a35a',
  },
  {
    id: 'sail_olive_patches',
    slot: 'sails',
    name: 'Olive Patches',
    blurb: 'Olive patched canvas.',
    price: 470,
    sailPattern: 'patched',
    sailTint: '#6e845c',
  },
  {
    id: 'sail_ink_crest',
    slot: 'sails',
    name: 'Ink Crest',
    blurb: 'Dark crest on cream.',
    price: 780,
    sailPattern: 'crest',
    sailTint: '#0d2b36',
  },
  {
    id: 'sail_storm_cloth',
    slot: 'sails',
    name: 'Storm Cloth',
    blurb: 'Dark cross-hatched sails.',
    price: 1450,
    sailPattern: 'cross',
    sailTint: '#384c63',
  },

  // --- Extra flags ---
  {
    id: 'flag_sand',
    slot: 'flag',
    name: 'Sand Pennant',
    blurb: 'Sandy flag.',
    price: 55,
    flagColor: '#dfd0ae',
  },
  {
    id: 'flag_olive',
    slot: 'flag',
    name: 'Olive Banner',
    blurb: 'Olive flag.',
    price: 140,
    flagColor: '#6e845c',
  },
  {
    id: 'flag_plum',
    slot: 'flag',
    name: 'Plum Streamer',
    blurb: 'Plum flag.',
    price: 260,
    flagColor: '#5b4b5c',
  },
  {
    id: 'flag_bronze',
    slot: 'flag',
    name: 'Bronze Pennant',
    blurb: 'Bronze flag.',
    price: 480,
    flagColor: '#a77e45',
  },
  {
    id: 'flag_foam',
    slot: 'flag',
    name: 'Foam White',
    blurb: 'Pale foam flag.',
    price: 720,
    flagColor: '#ece2cc',
  },
  {
    id: 'flag_blood_rust',
    slot: 'flag',
    name: 'Dark Rust',
    blurb: 'Dark rust flag.',
    price: 1100,
    flagColor: '#732e22',
  },

  // --- Extra wakes ---
  {
    id: 'trail_sand_wake',
    slot: 'trail',
    name: 'Sand Wake',
    blurb: 'Sandy wake tint.',
    price: 65,
    trailTint: '#dfd0ae',
  },
  {
    id: 'trail_olive_mist',
    slot: 'trail',
    name: 'Olive Mist',
    blurb: 'Olive wake and smoke.',
    price: 150,
    trailTint: '#6e845c',
  },
  {
    id: 'trail_rust_haze',
    slot: 'trail',
    name: 'Rust Haze',
    blurb: 'Rust wake and smoke.',
    price: 310,
    trailTint: '#a84b3a',
  },
  {
    id: 'trail_plum_smoke',
    slot: 'trail',
    name: 'Plum Smoke',
    blurb: 'Plum wake and smoke.',
    price: 520,
    trailTint: '#5b4b5c',
  },
  {
    id: 'trail_bronze_wake',
    slot: 'trail',
    name: 'Bronze Wake',
    blurb: 'Bronze wake tint.',
    price: 880,
    trailTint: '#a77e45',
  },
  {
    id: 'trail_night_plume',
    slot: 'trail',
    name: 'Night Plume',
    blurb: 'Very dark wake.',
    price: 1300,
    trailTint: '#0d2b36',
  },

  // --- Extra figureheads ---
  {
    id: 'fig_kraken',
    slot: 'figurehead',
    name: 'Kraken Hook',
    blurb: 'Tentacle figurehead.',
    price: 95,
    figurehead: 'kraken',
  },
  {
    id: 'fig_swordfish',
    slot: 'figurehead',
    name: 'Swordfish',
    blurb: 'Swordfish stem.',
    price: 220,
    figurehead: 'swordfish',
  },
  {
    id: 'fig_barrel',
    slot: 'figurehead',
    name: 'Rum Barrel',
    blurb: 'Barrel figurehead.',
    price: 360,
    figurehead: 'barrel',
  },
  {
    id: 'fig_compass',
    slot: 'figurehead',
    name: 'Bow Compass',
    blurb: 'Compass figurehead.',
    price: 640,
    figurehead: 'compass',
  },
  {
    id: 'fig_serpent_gold',
    slot: 'figurehead',
    name: 'Gilded Serpent',
    blurb: 'Gold-tinted serpent.',
    price: 980,
    figurehead: 'serpent',
    figureheadTint: '#c4a35a',
  },
  {
    id: 'fig_ram_dark',
    slot: 'figurehead',
    name: 'Iron Ram',
    blurb: 'Dark ram figurehead.',
    price: 1500,
    figurehead: 'ram',
    figureheadTint: '#2c3940',
  },
];

const byId = new Map(COSMETIC_CATALOG.map((c) => [c.id, c]));

/** Stock look per slot — free, always owned, Unequip falls back here. */
export const DEFAULT_COSMETIC_IDS: Record<CosmeticSlot, string> = {
  hull: 'hull_chart_rust',
  sails: 'sail_plain_cream',
  flag: 'flag_rust_pennant',
  trail: 'trail_foam',
  figurehead: 'fig_none',
};

/** Pre-free-default catalog prices — used once to refund players who bought them. */
const LEGACY_DEFAULT_PRICES: Record<string, number> = {
  sail_plain_cream: 45,
  flag_rust_pennant: 50,
  trail_foam: 40,
};

export function isDefaultCosmetic(id: string | null | undefined): boolean {
  if (!id) return false;
  return (Object.values(DEFAULT_COSMETIC_IDS) as string[]).includes(id);
}

export function defaultIdForSlot(slot: CosmeticSlot): string {
  return DEFAULT_COSMETIC_IDS[slot];
}

export function getCosmetic(id: string | null | undefined): CosmeticItem | null {
  if (!id) return null;
  return byId.get(id) ?? null;
}

export function cosmeticsBySlot(slot: CosmeticSlot): CosmeticItem[] {
  return COSMETIC_CATALOG.filter((c) => c.slot === slot);
}

function defaultOwned(): string[] {
  return Object.values(DEFAULT_COSMETIC_IDS);
}

function defaultEquipped(): EquippedCosmetics {
  return {
    hull: DEFAULT_COSMETIC_IDS.hull,
    sails: DEFAULT_COSMETIC_IDS.sails,
    flag: DEFAULT_COSMETIC_IDS.flag,
    trail: DEFAULT_COSMETIC_IDS.trail,
    figurehead: DEFAULT_COSMETIC_IDS.figurehead,
  };
}

export function defaultSave(): CosmeticsSave {
  return {
    v: 3,
    coins: 0,
    owned: defaultOwned(),
    equipped: defaultEquipped(),
    upgrades: emptyUpgradeLevels(),
    boosts: emptyBoostCounts(),
    armedBoosts: [],
    icbmUses: 0,
  };
}

function normalizeEquipped(owned: string[], eq: Partial<EquippedCosmetics> | undefined): EquippedCosmetics {
  const base = defaultEquipped();
  const slots: CosmeticSlot[] = ['hull', 'sails', 'flag', 'trail', 'figurehead'];
  for (const slot of slots) {
    const id = eq?.[slot] ?? null;
    if (id && owned.includes(id) && byId.get(id)?.slot === slot) {
      base[slot] = id;
    } else {
      base[slot] = DEFAULT_COSMETIC_IDS[slot];
    }
  }
  return base;
}

function normalizeUpgrades(raw: Partial<Record<MetaUpgradeId, number>> | undefined): Record<MetaUpgradeId, number> {
  const base = emptyUpgradeLevels();
  for (const u of META_UPGRADES) {
    const n = Math.floor(Number(raw?.[u.id] ?? 0));
    base[u.id] = Math.max(0, Math.min(u.maxLevel, Number.isFinite(n) ? n : 0));
  }
  return base;
}

function normalizeBoosts(raw: Partial<Record<BoostId, number>> | undefined): Record<BoostId, number> {
  const base = emptyBoostCounts();
  for (const b of BOOST_CATALOG) {
    const n = Math.floor(Number(raw?.[b.id] ?? 0));
    base[b.id] = Math.max(0, Math.min(b.maxStack, Number.isFinite(n) ? n : 0));
  }
  return base;
}

function normalizeArmed(raw: unknown, boosts: Record<BoostId, number>): BoostId[] {
  if (!Array.isArray(raw)) return [];
  const out: BoostId[] = [];
  for (const id of raw) {
    if (typeof id !== 'string') continue;
    const def = getBoost(id);
    if (!def) continue;
    if ((boosts[def.id] ?? 0) <= 0) continue;
    if (!out.includes(def.id)) out.push(def.id);
  }
  return out;
}

/** Ensure free defaults are owned; refund legacy purchases; add v3 upgrade/boost fields. */
function migrateCosmeticsSave(parsed: Partial<CosmeticsSave>): CosmeticsSave {
  let owned = Array.isArray(parsed.owned)
    ? parsed.owned.filter((id): id is string => typeof id === 'string' && byId.has(id))
    : [];
  let coins = Math.max(0, Math.floor(parsed.coins ?? 0));
  // Refund once when coming from pre-v2 saves.
  if (parsed.v === 1 || parsed.v === undefined) {
    for (const [id, legacyPrice] of Object.entries(LEGACY_DEFAULT_PRICES)) {
      if (owned.includes(id)) coins += legacyPrice;
    }
  }

  owned = [...new Set([...owned, ...defaultOwned()])];
  const equipped = normalizeEquipped(owned, parsed.equipped);
  const upgrades = normalizeUpgrades(parsed.upgrades);
  const boosts = normalizeBoosts(parsed.boosts);
  const armedBoosts = normalizeArmed(parsed.armedBoosts, boosts);
  const icbmUses = clampIcbmUses(parsed.icbmUses);
  return { v: 3, coins, owned, equipped, upgrades, boosts, armedBoosts, icbmUses };
}

export function loadCosmetics(): CosmeticsSave {
  try {
    const raw = localStorage.getItem(COSMETICS_KEY);
    if (!raw) return defaultSave();
    const parsed = JSON.parse(raw) as Partial<CosmeticsSave>;
    if (!parsed || typeof parsed.coins !== 'number') return defaultSave();
    if (parsed.v !== 1 && parsed.v !== 2 && parsed.v !== 3) return defaultSave();
    const next = migrateCosmeticsSave(parsed);
    if (parsed.v !== 3 || next.owned.length !== (parsed.owned?.length ?? 0)) {
      saveCosmetics(next);
    }
    return next;
  } catch {
    return defaultSave();
  }
}

export function saveCosmetics(state: CosmeticsSave): void {
  try {
    const owned = [...new Set([...state.owned.filter((id) => byId.has(id)), ...defaultOwned()])];
    const boosts = normalizeBoosts(state.boosts);
    localStorage.setItem(
      COSMETICS_KEY,
      JSON.stringify({
        v: 3,
        coins: Math.max(0, Math.floor(state.coins)),
        owned,
        equipped: normalizeEquipped(owned, state.equipped),
        upgrades: normalizeUpgrades(state.upgrades),
        boosts,
        armedBoosts: normalizeArmed(state.armedBoosts, boosts),
        icbmUses: clampIcbmUses(state.icbmUses),
      } satisfies CosmeticsSave),
    );
  } catch {
    // Quota / private mode — fail soft; no personal data collected.
  }
}

export function resolveCosmetics(equipped: EquippedCosmetics | null | undefined): ResolvedCosmetics {
  const hull = getCosmetic(equipped?.hull ?? DEFAULT_COSMETIC_IDS.hull);
  const sails = getCosmetic(equipped?.sails ?? DEFAULT_COSMETIC_IDS.sails);
  const flag = getCosmetic(equipped?.flag ?? DEFAULT_COSMETIC_IDS.flag);
  const trail = getCosmetic(equipped?.trail ?? DEFAULT_COSMETIC_IDS.trail);
  const fig = getCosmetic(equipped?.figurehead ?? DEFAULT_COSMETIC_IDS.figurehead);
  return {
    hull: hull?.hull ?? null,
    trim: hull?.trim ?? null,
    sailPattern: sails?.sailPattern ?? 'plain',
    sailTint: sails?.sailTint ?? null,
    flagColor: flag?.flagColor ?? null,
    trailTint: trail?.trailTint ?? null,
    figurehead: fig?.figurehead ?? 'none',
    figureheadTint: fig?.figureheadTint ?? null,
  };
}

export function buyCosmetic(state: CosmeticsSave, id: string): { ok: boolean; reason?: string; state: CosmeticsSave } {
  const item = byId.get(id);
  if (!item) return { ok: false, reason: 'Unknown item', state };
  if (item.price <= 0 || isDefaultCosmetic(id)) {
    return { ok: false, reason: 'Default trim is free', state };
  }
  if (state.owned.includes(id)) return { ok: false, reason: 'Already owned', state };
  if (state.coins < item.price) return { ok: false, reason: 'Not enough coins', state };
  const next: CosmeticsSave = {
    ...state,
    v: 3,
    coins: state.coins - item.price,
    owned: [...new Set([...state.owned, ...defaultOwned(), id])],
    equipped: { ...state.equipped, [item.slot]: id },
  };
  saveCosmetics(next);
  return { ok: true, state: next };
}

export function equipCosmetic(state: CosmeticsSave, id: string | null, slot: CosmeticSlot): CosmeticsSave {
  const target = id ?? DEFAULT_COSMETIC_IDS[slot];
  if (!byId.has(target) || byId.get(target)!.slot !== slot) return state;
  if (!state.owned.includes(target) && !isDefaultCosmetic(target)) return state;
  const next: CosmeticsSave = {
    ...state,
    v: 3,
    owned: [...new Set([...state.owned, ...defaultOwned()])],
    equipped: { ...state.equipped, [slot]: target },
  };
  saveCosmetics(next);
  return next;
}

export function isEquippedCosmetic(state: CosmeticsSave, item: CosmeticItem): boolean {
  const cur = state.equipped[item.slot];
  if (cur === item.id) return true;
  if ((cur === null || cur === undefined) && item.id === DEFAULT_COSMETIC_IDS[item.slot]) return true;
  return false;
}

/**
 * Average 3–5 minute run ≈ 60–100 coins (cheap cosmetic or first upgrade level).
 * First sail +50 means a fresh player can try a cosmetic and an upgrade within ~2 matches.
 */
export function computeCoinReward(
  stats: GameStats,
  placement: number,
  heldBounty: boolean,
  isFirstSail = false,
  coinMult = 1,
  doubleCoins = false,
): CoinBreakdown {
  const sinks = stats.shipsSunk * 12;
  const loot = stats.lootCollected * 4;
  const placementPay =
    placement <= 1 ? 35 : placement === 2 ? 25 : placement === 3 ? 18 : placement <= 6 ? 12 : 8;
  const streak = stats.bestStreak * 5;
  const bounty = heldBounty ? 30 : 0;
  const survival = Math.min(45, Math.floor(stats.timeAlive / 9));
  const firstSail = isFirstSail ? 50 : 0;
  const raw = sinks + loot + placementPay + streak + bounty + survival + firstSail;
  const scaled = Math.round(raw * Math.max(0, coinMult) * (doubleCoins ? 2 : 1));
  return { sinks, loot, placement: placementPay, streak, bounty, survival, firstSail, total: scaled };
}

export function claimFirstSailBonus(): boolean {
  try {
    if (localStorage.getItem(FIRST_SAIL_KEY) === '1') return false;
    localStorage.setItem(FIRST_SAIL_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

export function grantCoins(state: CosmeticsSave, amount: number): CosmeticsSave {
  const next = { ...state, coins: state.coins + Math.max(0, Math.floor(amount)) };
  saveCosmetics(next);
  return next;
}

/** Bots pick a small random loadout so the sea looks varied (visual only). */
export function randomBotCosmetics(rng: Rng): EquippedCosmetics {
  const pick = (slot: CosmeticSlot, chance: number): string | null => {
    if (rng.next() > chance) return null;
    const pool = cosmeticsBySlot(slot);
    return pool.length ? rng.pick(pool).id : null;
  };
  return {
    hull: pick('hull', 0.72),
    sails: pick('sails', 0.55),
    flag: pick('flag', 0.65),
    trail: pick('trail', 0.4),
    figurehead: pick('figurehead', 0.35),
  };
}

export type ShopTabId = CosmeticSlot | 'upgrades' | 'boosts';

export const SHOP_TABS: Array<{ id: ShopTabId; label: string }> = [
  { id: 'hull', label: 'Hull Paint' },
  { id: 'sails', label: 'Sails' },
  { id: 'flag', label: 'Flags' },
  { id: 'trail', label: 'Wake & Smoke' },
  { id: 'figurehead', label: 'Figureheads' },
  { id: 'upgrades', label: 'Upgrades' },
  { id: 'boosts', label: 'Boosts' },
];

export function isCosmeticTab(tab: ShopTabId): tab is CosmeticSlot {
  return tab !== 'upgrades' && tab !== 'boosts';
}

export function buyMetaUpgrade(
  state: CosmeticsSave,
  id: MetaUpgradeId,
): { ok: boolean; reason?: string; state: CosmeticsSave } {
  const def = getMetaUpgrade(id);
  if (!def) return { ok: false, reason: 'Unknown upgrade', state };
  const cur = state.upgrades[id] ?? 0;
  if (cur >= def.maxLevel) return { ok: false, reason: 'Max level', state };
  const cost = def.costForLevel(cur + 1);
  if (state.coins < cost) return { ok: false, reason: 'Not enough coins', state };
  const upgrades = { ...state.upgrades, [id]: cur + 1 };
  const next: CosmeticsSave = { ...state, v: 3, coins: state.coins - cost, upgrades };
  saveCosmetics(next);
  return { ok: true, state: next };
}

/** ICBM uses left in the saved purse. */
export function icbmUsesLeft(state: CosmeticsSave = loadCosmetics()): number {
  return clampIcbmUses(state.icbmUses);
}

/** Buy one 1M ICBM pack: +5 /icbm launches. Repeatable. */
export function buyIcbmPack(state: CosmeticsSave): { ok: boolean; reason?: string; state: CosmeticsSave } {
  const cur = clampIcbmUses(state.icbmUses);
  if (state.coins < ICBM_PACK_COST) return { ok: false, reason: 'Not enough coins', state };
  const next: CosmeticsSave = { ...state, v: 3, coins: state.coins - ICBM_PACK_COST, icbmUses: clampIcbmUses(cur + ICBM_PACK_USES) };
  saveCosmetics(next);
  return { ok: true, state: next };
}

/**
 * Spend one bought ICBM use. Re-reads storage first so a purchase made elsewhere is not lost,
 * and saves at once. Returns the uses left, or null when there were none.
 */
export function spendIcbmUse(): number | null {
  const state = loadCosmetics();
  const cur = clampIcbmUses(state.icbmUses);
  if (cur <= 0) return null;
  const left = cur - 1;
  saveCosmetics({ ...state, icbmUses: left });
  return left;
}

export function buyBoost(
  state: CosmeticsSave,
  id: BoostId,
): { ok: boolean; reason?: string; state: CosmeticsSave } {
  const def = getBoost(id);
  if (!def) return { ok: false, reason: 'Unknown boost', state };
  const cur = state.boosts[id] ?? 0;
  if (cur >= def.maxStack) return { ok: false, reason: 'Inventory full', state };
  if (state.coins < def.price) return { ok: false, reason: 'Not enough coins', state };
  const boosts = { ...state.boosts, [id]: cur + 1 };
  const next: CosmeticsSave = { ...state, v: 3, coins: state.coins - def.price, boosts };
  saveCosmetics(next);
  return { ok: true, state: next };
}

export function armBoost(state: CosmeticsSave, id: BoostId): CosmeticsSave {
  const def = getBoost(id);
  if (!def) return state;
  if ((state.boosts[id] ?? 0) <= 0) return state;
  if (state.armedBoosts.includes(id)) return state;
  const next: CosmeticsSave = { ...state, v: 3, armedBoosts: [...state.armedBoosts, id] };
  saveCosmetics(next);
  return next;
}

export function disarmBoost(state: CosmeticsSave, id: BoostId): CosmeticsSave {
  const next: CosmeticsSave = {
    ...state,
    v: 3,
    armedBoosts: state.armedBoosts.filter((b) => b !== id),
  };
  saveCosmetics(next);
  return next;
}

/** Consume armed boosts at run start; returns remaining inventory + which effects fired. */
export function consumeArmedBoosts(state: CosmeticsSave): {
  state: CosmeticsSave;
  armed: BoostId[];
} {
  const armed = [...state.armedBoosts];
  const boosts = { ...state.boosts };
  for (const id of armed) {
    boosts[id] = Math.max(0, (boosts[id] ?? 0) - 1);
  }
  const next: CosmeticsSave = { ...state, v: 3, boosts, armedBoosts: [] };
  saveCosmetics(next);
  return { state: next, armed };
}

export function metaUpgradeTotal(state: CosmeticsSave): number {
  return totalUpgradeLevels(state.upgrades);
}
