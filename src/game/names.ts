import { pick, Rng } from './rng';

type RngLike = Rng | (() => number);

/** Original nautical nicknames — never end with [BOT] themselves. */
const FIRST = [
  'Brine',
  'Cinder',
  'Drift',
  'Gale',
  'Harbinger',
  'Iron',
  'Jib',
  'Keel',
  'Lark',
  'Marlin',
  'Nettle',
  'Oar',
  'Pebble',
  'Quill',
  'Rook',
  'Salt',
  'Thorn',
  'Undertow',
  'Vesper',
  'Whelk',
  'Yarrow',
  'Zephyr',
  'Ash',
  'Bramble',
  'Corsair',
  'Dory',
  'Eddy',
  'Flint',
  'Gull',
  'Haze',
] as const;

const SECOND = [
  'Anchor',
  'Beacon',
  'Compass',
  'Dagger',
  'Ember',
  'Fathom',
  'Grommet',
  'Hook',
  'Inkwell',
  'Jigger',
  'Knot',
  'Lantern',
  'Mast',
  'Needle',
  'Orchid',
  'Prow',
  'Reef',
  'Spar',
  'Tiller',
  'Vessel',
  'Warden',
  'Yardarm',
] as const;

const SOLO = [
  'Old Chart',
  'Red Wake',
  'Quiet Harbor',
  'Broken Spyglass',
  'Copper Bell',
  'Fog Ledger',
  'Tide Clerk',
  'Barnacle Sue',
  'Captain Moth',
  'Sir Bilge',
  'Madame Ravelin',
  'Skipper Twine',
  'Aunt Portside',
  'Mister Larboard',
  'The Inkfin',
  'Penny Cannon',
] as const;

/**
 * Strip any typed [BOT] suffix so players can never claim the bot tag.
 */
export function sanitizeNickname(raw: string): string {
  let n = raw;
  let prev: string;
  do {
    prev = n;
    n = n.replace(/\[BOT\]/gi, '');
  } while (n !== prev);
  n = n.trim();
  n = n.replace(/\s+/g, ' ').slice(0, 14);
  if (!n) n = randomSailorName();
  return n;
}

/** Default callsign like "Sailor 123". */
export function randomSailorName(): string {
  const n = 100 + Math.floor(Math.random() * 900);
  return `Sailor ${n}`;
}

export function makeBotName(rng: RngLike, used?: Set<string>): string {
  const next = typeof rng === 'function' ? rng : () => rng.next();
  let name = '';
  for (let i = 0; i < 20; i++) {
    if (next() < 0.35) {
      name = pick(next, SOLO);
    } else {
      name = `${pick(next, FIRST)} ${pick(next, SECOND)}`;
    }
    if (!used || !used.has(name)) break;
  }
  used?.add(name);
  return `${name} [BOT]`;
}

export function botDisplayParts(full: string): { base: string; isBot: boolean } {
  if (full.endsWith(' [BOT]')) {
    return { base: full.slice(0, -6), isBot: true };
  }
  return { base: full, isBot: false };
}
