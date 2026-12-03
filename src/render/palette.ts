/** Limited aged-nautical-chart & watercolor ink palette. */
export const P = {
  paper: '#e8dcc4',
  paperDeep: '#d6c49e',
  paperWarm: '#f0e6d0',
  ink: '#0d2b36',
  inkSoft: '#1a4a5a',
  seaDeep: '#103540',
  seaMid: '#184955',
  seaLight: '#245e6b',
  shallows: '#397c82',
  shoal: '#5a9999',
  currentTint: '#48989e',
  foam: '#ece2cc',
  sand: '#dfd0ae',
  sandShadow: '#bda880',
  grass: '#6e845c',
  grassDark: '#485d40',
  rock: '#76827c',
  rockDark: '#475452',
  rust: '#a84b3a',
  rustDark: '#732e22',
  /** Off-screen human pointers: muted teal, kept clear of gold bounty and event colors. */
  humanPointer: '#7fb3bf',
  mustard: '#c4a35a',
  mustardLight: '#e3c77e',
  deck: '#c5a170',
  deckPlank: '#9a784d',
  deckDark: '#785a38',
  iron: '#4c5c63',
  ironDark: '#2c3940',
  bronze: '#a77e45',
  sail: '#f3ebd8',
  sailShade: '#d5c6a7',
  sailTorn: '#bfb091',
  shadow: 'rgba(9, 28, 36, 0.36)',
} as const;

/** Muted maritime hull/pennant liveries for bots (keeps player rust+gold instantly distinct). */
export const BOT_HULL_LIVERIES: Array<{ hull: string; trim: string; flag: string }> = [
  { hull: '#2d5866', trim: '#b89b63', flag: '#356a78' }, // Deep slate teal
  { hull: '#4e5d47', trim: '#c2a76d', flag: '#5c7152' }, // Seaweed olive
  { hull: '#5b4b5c', trim: '#c7aa74', flag: '#735b73' }, // Weathered plum
  { hull: '#6f5943', trim: '#ccb079', flag: '#8a6c4e' }, // Smoked umber
  { hull: '#384c63', trim: '#bfa56b', flag: '#456180' }, // Storm indigo
];
