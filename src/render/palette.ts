/** Deliberate limited palette — aged chart / ink. */
export const P = {
  paper: '#e8dcc4',
  paperDeep: '#d9c9a8',
  ink: '#0d2b36',
  inkSoft: '#1a4a5a',
  teal: '#2a6b74',
  sea: '#1e5a66',
  seaDeep: '#143d48',
  foam: '#dfe7df',
  rust: '#a84b3a',
  rustDeep: '#7a3226',
  mustard: '#c4a35a',
  mustardLight: '#d8bc78',
  sail: '#efe6d2',
  sailPatch: '#c9b896',
  wood: '#6b4a32',
  woodLight: '#8a6344',
  gold: '#c9a227',
  crate: '#8b5a3c',
  barrel: '#6e4b32',
  white: '#f3efe4',
  shadow: 'rgba(13, 43, 54, 0.28)',
} as const;

export const SHIP_HULL_COLORS = [
  P.rust,
  '#3d5c56',
  '#5c4a3a',
  '#4a5560',
  '#6b3a3a',
  '#3a4a6b',
  '#4a5c3a',
] as const;
