import { COSMETICS_KEY, FIRST_SAIL_KEY } from './constants';
import type { Rng } from './rng';
import type { GameStats } from './types';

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
  sailPattern?: 'plain' | 'stripes' | 'patched' | 'crest' | 'cross';
  sailTint?: string;
  flagColor?: string;
  trailTint?: string;
  figurehead?: 'none' | 'serpent' | 'albatross' | 'ram' | 'lantern' | 'anchor';
}

export interface EquippedCosmetics {
  hull: string | null;
  sails: string | null;
  flag: string | null;
  trail: string | null;
  figurehead: string | null;
}

export interface CosmeticsSave {
  v: 1;
  coins: number;
  owned: string[];
  equipped: EquippedCosmetics;
}

export interface ResolvedCosmetics {
  hull: string | null;
  trim: string | null;
  sailPattern: 'plain' | 'stripes' | 'patched' | 'crest' | 'cross';
  sailTint: string | null;
  flagColor: string | null;
  trailTint: string | null;
  figurehead: 'none' | 'serpent' | 'albatross' | 'ram' | 'lantern' | 'anchor';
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

const emptyEquip = (): EquippedCosmetics => ({
  hull: null,
  sails: null,
  flag: null,
  trail: null,
  figurehead: null,
});

/** ~20 hand-drawn cosmetics. Cheap starters ~50–90; aspirational ~900–1200 (~10 runs). */
export const COSMETIC_CATALOG: CosmeticItem[] = [
  // Hull Paint
  {
    id: 'hull_harbor_teal',
    slot: 'hull',
    name: 'Harbor Teal',
    blurb: 'Soft chart-teal planking.',
    price: 55,
    hull: '#2d5866',
    trim: '#b89b63',
  },
  {
    id: 'hull_olive_weed',
    slot: 'hull',
    name: 'Weed Olive',
    blurb: 'Muted seaweed green boards.',
    price: 70,
    hull: '#4e5d47',
    trim: '#c2a76d',
  },
  {
    id: 'hull_storm_indigo',
    slot: 'hull',
    name: 'Storm Indigo',
    blurb: 'Deep evening indigo wash.',
    price: 180,
    hull: '#384c63',
    trim: '#bfa56b',
  },
  {
    id: 'hull_plum_weather',
    slot: 'hull',
    name: 'Weathered Plum',
    blurb: 'Sun-faded plum timber.',
    price: 320,
    hull: '#5b4b5c',
    trim: '#c7aa74',
  },
  {
    id: 'hull_gilded_umber',
    slot: 'hull',
    name: 'Gilded Umber',
    blurb: 'Rich umber with mustard trim.',
    price: 980,
    hull: '#6f5943',
    trim: '#e3c77e',
  },

  // Sails
  {
    id: 'sail_plain_cream',
    slot: 'sails',
    name: 'Plain Cream',
    blurb: 'Unmarked parchment canvas.',
    price: 45,
    sailPattern: 'plain',
  },
  {
    id: 'sail_ink_stripes',
    slot: 'sails',
    name: 'Ink Stripes',
    blurb: 'Bold ink bands across the cloth.',
    price: 85,
    sailPattern: 'stripes',
    sailTint: '#1a4a5a',
  },
  {
    id: 'sail_patched',
    slot: 'sails',
    name: 'Patched Canvas',
    blurb: 'Mended panels and stitch marks.',
    price: 160,
    sailPattern: 'patched',
  },
  {
    id: 'sail_crest_band',
    slot: 'sails',
    name: 'House Crest',
    blurb: 'A small inked crest on the main.',
    price: 420,
    sailPattern: 'crest',
    sailTint: '#a84b3a',
  },
  {
    id: 'sail_cross_hatch',
    slot: 'sails',
    name: 'Cross-Hatch Cloth',
    blurb: 'Dense chart hatching on sail.',
    price: 1100,
    sailPattern: 'cross',
    sailTint: '#0d2b36',
  },

  // Flags
  {
    id: 'flag_rust_pennant',
    slot: 'flag',
    name: 'Rust Pennant',
    blurb: 'Classic rust house colors.',
    price: 50,
    flagColor: '#a84b3a',
  },
  {
    id: 'flag_mustard',
    slot: 'flag',
    name: 'Mustard Streamer',
    blurb: 'Warm ochre ribbon.',
    price: 95,
    flagColor: '#c4a35a',
  },
  {
    id: 'flag_teal',
    slot: 'flag',
    name: 'Shoal Teal',
    blurb: 'Cool shoal-teal pennant.',
    price: 210,
    flagColor: '#397c82',
  },
  {
    id: 'flag_ink',
    slot: 'flag',
    name: 'Deep Ink',
    blurb: 'Near-black chart ink.',
    price: 540,
    flagColor: '#0d2b36',
  },

  // Wake / Smoke trail tint
  {
    id: 'trail_foam',
    slot: 'trail',
    name: 'Foam Wake',
    blurb: 'Default cream foam ribbon.',
    price: 40,
    trailTint: '#ece2cc',
  },
  {
    id: 'trail_teal_mist',
    slot: 'trail',
    name: 'Teal Mist',
    blurb: 'Wake and smoke in soft teal.',
    price: 120,
    trailTint: '#5a9999',
  },
  {
    id: 'trail_mustard_haze',
    slot: 'trail',
    name: 'Mustard Haze',
    blurb: 'Warm ochre trailing mist.',
    price: 280,
    trailTint: '#c4a35a',
  },
  {
    id: 'trail_ink_plume',
    slot: 'trail',
    name: 'Ink Plume',
    blurb: 'Dark teal smoke and wake.',
    price: 860,
    trailTint: '#1a4a5a',
  },

  // Figureheads
  {
    id: 'fig_serpent',
    slot: 'figurehead',
    name: 'Serpent Stem',
    blurb: 'Coiled serpent at the bow.',
    price: 150,
    figurehead: 'serpent',
  },
  {
    id: 'fig_albatross',
    slot: 'figurehead',
    name: 'Albatross',
    blurb: 'Wings spread over the prow.',
    price: 260,
    figurehead: 'albatross',
  },
  {
    id: 'fig_ram',
    slot: 'figurehead',
    name: 'Bronze Ram',
    blurb: 'Stylized ram skull carving.',
    price: 480,
    figurehead: 'ram',
  },
  {
    id: 'fig_lantern',
    slot: 'figurehead',
    name: 'Bow Lantern',
    blurb: 'Hanging chart lantern.',
    price: 720,
    figurehead: 'lantern',
  },
  {
    id: 'fig_anchor',
    slot: 'figurehead',
    name: 'Anchor Crest',
    blurb: 'Carved anchor at the stem.',
    price: 1200,
    figurehead: 'anchor',
  },
];

const byId = new Map(COSMETIC_CATALOG.map((c) => [c.id, c]));

export function getCosmetic(id: string | null | undefined): CosmeticItem | null {
  if (!id) return null;
  return byId.get(id) ?? null;
}

export function cosmeticsBySlot(slot: CosmeticSlot): CosmeticItem[] {
  return COSMETIC_CATALOG.filter((c) => c.slot === slot);
}

export function defaultSave(): CosmeticsSave {
  return { v: 1, coins: 0, owned: [], equipped: emptyEquip() };
}

export function loadCosmetics(): CosmeticsSave {
  try {
    const raw = localStorage.getItem(COSMETICS_KEY);
    if (!raw) return defaultSave();
    const parsed = JSON.parse(raw) as Partial<CosmeticsSave>;
    if (!parsed || parsed.v !== 1 || typeof parsed.coins !== 'number') return defaultSave();
    const owned = Array.isArray(parsed.owned)
      ? parsed.owned.filter((id): id is string => typeof id === 'string' && byId.has(id))
      : [];
    const eq = parsed.equipped ?? emptyEquip();
    const equipped: EquippedCosmetics = {
      hull: owned.includes(eq.hull ?? '') ? eq.hull! : null,
      sails: owned.includes(eq.sails ?? '') ? eq.sails! : null,
      flag: owned.includes(eq.flag ?? '') ? eq.flag! : null,
      trail: owned.includes(eq.trail ?? '') ? eq.trail! : null,
      figurehead: owned.includes(eq.figurehead ?? '') ? eq.figurehead! : null,
    };
    return {
      v: 1,
      coins: Math.max(0, Math.floor(parsed.coins)),
      owned: [...new Set(owned)],
      equipped,
    };
  } catch {
    return defaultSave();
  }
}

export function saveCosmetics(state: CosmeticsSave): void {
  try {
    localStorage.setItem(
      COSMETICS_KEY,
      JSON.stringify({
        v: 1,
        coins: Math.max(0, Math.floor(state.coins)),
        owned: state.owned.filter((id) => byId.has(id)),
        equipped: state.equipped,
      } satisfies CosmeticsSave),
    );
  } catch {
    // Quota / private mode — fail soft; no personal data collected.
  }
}

export function resolveCosmetics(equipped: EquippedCosmetics | null | undefined): ResolvedCosmetics {
  const hull = getCosmetic(equipped?.hull);
  const sails = getCosmetic(equipped?.sails);
  const flag = getCosmetic(equipped?.flag);
  const trail = getCosmetic(equipped?.trail);
  const fig = getCosmetic(equipped?.figurehead);
  return {
    hull: hull?.hull ?? null,
    trim: hull?.trim ?? null,
    sailPattern: sails?.sailPattern ?? 'plain',
    sailTint: sails?.sailTint ?? null,
    flagColor: flag?.flagColor ?? null,
    trailTint: trail?.trailTint ?? null,
    figurehead: fig?.figurehead ?? 'none',
  };
}

export function buyCosmetic(state: CosmeticsSave, id: string): { ok: boolean; reason?: string; state: CosmeticsSave } {
  const item = byId.get(id);
  if (!item) return { ok: false, reason: 'Unknown item', state };
  if (state.owned.includes(id)) return { ok: false, reason: 'Already owned', state };
  if (state.coins < item.price) return { ok: false, reason: 'Not enough coins', state };
  const next: CosmeticsSave = {
    ...state,
    coins: state.coins - item.price,
    owned: [...state.owned, id],
    equipped: { ...state.equipped, [item.slot]: id },
  };
  saveCosmetics(next);
  return { ok: true, state: next };
}

export function equipCosmetic(state: CosmeticsSave, id: string | null, slot: CosmeticSlot): CosmeticsSave {
  if (id && (!byId.has(id) || !state.owned.includes(id))) return state;
  if (id && byId.get(id)!.slot !== slot) return state;
  const next: CosmeticsSave = {
    ...state,
    equipped: { ...state.equipped, [slot]: id },
  };
  saveCosmetics(next);
  return next;
}

/**
 * Average 3–5 minute run ≈ 60–100 coins (one cheap item).
 * Priciest cosmetics still take roughly ~10 solid runs.
 * First sail grants a one-time +40 harbor stipend.
 */
export function computeCoinReward(
  stats: GameStats,
  placement: number,
  heldBounty: boolean,
  isFirstSail = false,
): CoinBreakdown {
  const sinks = stats.shipsSunk * 12;
  const loot = stats.lootCollected * 4;
  const placementPay =
    placement <= 1 ? 35 : placement === 2 ? 25 : placement === 3 ? 18 : placement <= 6 ? 12 : 8;
  const streak = stats.bestStreak * 5;
  const bounty = heldBounty ? 30 : 0;
  const survival = Math.min(40, Math.floor(stats.timeAlive / 10));
  const firstSail = isFirstSail ? 40 : 0;
  const total = sinks + loot + placementPay + streak + bounty + survival + firstSail;
  return { sinks, loot, placement: placementPay, streak, bounty, survival, firstSail, total };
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

export const SHOP_TABS: Array<{ slot: CosmeticSlot; label: string }> = [
  { slot: 'hull', label: 'Hull Paint' },
  { slot: 'sails', label: 'Sails' },
  { slot: 'flag', label: 'Flags' },
  { slot: 'trail', label: 'Wake & Smoke' },
  { slot: 'figurehead', label: 'Figureheads' },
];
