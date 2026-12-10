import type { ShipState } from './types';

/** Lobby team choices. 0 is Solo (no team). Gold is left out: it already means the bounty. */
export const TEAM_NAMES = ['Solo', 'Red', 'Teal', 'Green', 'Plum'] as const;
export const TEAM_COUNT = TEAM_NAMES.length;

/** Muted ink colors for team badges, rings and arrows (index matches TEAM_NAMES; Solo has none). */
export const TEAM_COLORS: readonly string[] = ['#c4baa3', '#c8604b', '#6fb7b0', '#8fb381', '#a98aa6'];

export function clampTeam(v: unknown): number {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 && n < TEAM_COUNT ? n : 0;
}

export function teamName(team: number): string {
  return TEAM_NAMES[clampTeam(team)] ?? 'Solo';
}

export function teamColor(team: number): string {
  return TEAM_COLORS[clampTeam(team)] ?? TEAM_COLORS[0]!;
}

/** Two different human ships on the same non-Solo team. Bots are never teammates. */
export function areTeammates(a: ShipState | undefined | null, b: ShipState | undefined | null): boolean {
  if (!a || !b || a.id === b.id || a.isBot || b.isBot) return false;
  const t = clampTeam(a.team);
  return t > 0 && t === clampTeam(b.team);
}

/** True when the attacker has /friendly on and the victim is one of their teammates. */
export function friendlyFireBlocked(attacker: ShipState | undefined | null, victim: ShipState | undefined | null): boolean {
  return !!attacker?.friendly && areTeammates(attacker, victim);
}
