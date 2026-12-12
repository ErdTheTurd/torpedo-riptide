// Sim tests for /nuke, /mines, /swap and /wind.
// Run: npx esbuild scripts/nuke-mines-swap-wind-sim-test.ts --bundle --platform=node --format=esm --outfile=/tmp/nmsw.mjs && node /tmp/nmsw.mjs
import { createWorld, stepSim, MINE_LIFE, MINE_MAX_PER_OWNER } from '../src/game/sim';
import {
  applyShipCommand,
  decodeCommand,
  encodeCommand,
  parseMinesArgs,
  parseSwapArgs,
  parseWindArgs,
  WIND_CALM,
  WIND_GALE,
  WIND_HEADINGS,
  type ShipCommand,
} from '../src/game/commands';
import { WORLD_SIZE } from '../src/game/constants';
import { wrapDelta } from '../src/game/math';
import { emptyInput } from '../src/game/types';
import type { ShipState, WorldState } from '../src/game/types';
import { eventTuples, mineTuple, simEventsFromTuples } from '../src/net/protocol';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : ''));
  if (!ok) fails++;
};
const d = (ax: number, ay: number, bx: number, by: number) => Math.hypot(wrapDelta(ax - bx, WORLD_SIZE), wrapDelta(ay - by, WORLD_SIZE));
const step = (w: WorldState, seconds: number, onTick?: () => void) => {
  const n = Math.round(seconds * 60);
  for (let i = 0; i < n; i++) {
    stepSim(w, emptyInput());
    onTick?.();
  }
};
/** Holds every ship except `free` in place so bots cannot shoot, sail off or respawn-shuffle during a test. */
const freezeOthers = (w: WorldState, except: number[] = []) => {
  for (const s of w.ships) if (!except.includes(s.id)) s.freezeTimer = 999;
};
const events = (w: WorldState, type: string) => w.events.filter((e) => e.type === type).length;
const run = (w: WorldState, cmd: ShipCommand) => applyShipCommand(w, w.playerId, cmd);

// ---------- /nuke ----------
{
  const w = createWorld('Captain', 41, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  me.friendly = true;
  me.team = 2;
  const mate = w.ships.find((s) => s.isBot && s.alive)!;
  mate.isBot = false;
  mate.name = 'Teammate';
  mate.team = 2;
  const res0 = run(w, { k: 'fleet', on: true });
  freezeOthers(w, [me.id]);
  me.freezeTimer = 0;
  // Event ships can spawn mid-test; keep every other ship held still.
  const hold = () => freezeOthers(w, [me.id]);
  step(w, 0.2, hold);
  const foes = w.ships.filter((s) => s.id !== me.id && s.id !== mate.id && s.alive);
  const escortsBefore = (w.escorts ?? []).length;
  const myHull = me.hull;
  const mateHull = mate.hull;
  let launches = 0;
  let blasts = 0;
  const count = () => {
    hold();
    launches += events(w, 'nuke_launch');
    blasts += events(w, 'nuke_blast');
  };
  const res = run(w, { k: 'nuke' });
  step(w, 3, count);
  check('/nuke works without god mode and reports the enemy count', res.ok && /Nuke away/.test(res.message) && !me.godMode, res.message);
  check('/nuke sinks every non-friendly ship', foes.every((s) => !s.alive), 'alive=' + foes.filter((s) => s.alive).length + '/' + foes.length);
  check('/nuke spares the caster', me.alive && me.sinking === 0 && me.hull >= myHull, 'alive=' + me.alive + ' hull ' + myHull + ' -> ' + me.hull);
  check('/nuke spares a /friendly teammate with 0 damage', mate.alive && mate.sinking === 0 && mate.hull === mateHull);
  check('/nuke spares /fleet escorts', res0.ok && escortsBefore === 3 && (w.escorts ?? []).length === 3);
  check('/nuke fires one launch and one blast per victim', launches === foes.length && blasts === foes.length, launches + ' launches, ' + blasts + ' blasts');
  check('/nuke credits the caster with the kills', me.kills >= foes.length, 'kills=' + me.kills);
  check('/nuke spilled loot from the wrecks', w.loot.length > foes.length, 'loot=' + w.loot.length);
  const again = run(w, { k: 'nuke' });
  check('/nuke has a short cooldown', !again.ok && /moment/.test(again.message), again.message);
}
{
  const w = createWorld('Captain', 41, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  for (const s of w.ships) if (s.id !== me.id) s.alive = false;
  const empty = run(w, { k: 'nuke' });
  check('/nuke with nobody left to hit says so', !empty.ok && /No enemy/.test(empty.message), empty.message);
}
// teammate is NOT spared when /friendly is off (same rule as every other weapon)
{
  const w = createWorld('Captain', 43, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  me.friendly = false;
  me.team = 3;
  const mate = w.ships.find((s) => s.isBot && s.alive)!;
  mate.isBot = false;
  mate.team = 3;
  freezeOthers(w, [me.id]);
  run(w, { k: 'nuke' });
  step(w, 3);
  check('/nuke hits a same-team ship when /friendly is off', !mate.alive);
}
// dead caster cannot nuke
{
  const w = createWorld('Captain', 45, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  me.alive = false;
  const res = run(w, { k: 'nuke' });
  check('/nuke refuses while your ship is not afloat', !res.ok && !(w.nukes && w.nukes.length));
}

// ---------- /mines ----------
{
  const w = createWorld('Captain', 47, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  me.friendly = true;
  me.team = 2;
  const mate = w.ships.find((s) => s.isBot && s.alive)!;
  mate.isBot = false;
  mate.team = 2;
  const foe = w.ships.find((s) => s.isBot && s.alive && s.id !== mate.id)!;
  freezeOthers(w, [me.id]);
  const res = run(w, { k: 'mines', n: 3 });
  const mines = w.mines ?? [];
  const fx = Math.cos(me.angle);
  const fy = Math.sin(me.angle);
  const astern = mines.every((m) => wrapDelta(m.x - me.x, WORLD_SIZE) * fx + wrapDelta(m.y - me.y, WORLD_SIZE) * fy < -me.radius * 0.5);
  check('/mines lays 3 keg-mines astern by default', res.ok && mines.length === 3 && astern, res.message + ' n=' + mines.length);
  const m0 = mines[0]!;
  const fresh = run(w, { k: 'mines', n: 1 });
  check('/mines has a short cooldown', !fresh.ok && /moment/.test(fresh.message), fresh.message);

  // Teammate and owner parked on a mine, armed: nothing happens.
  mate.x = m0.x;
  mate.y = m0.y;
  mate.invuln = 0;
  const mateHull = mate.hull;
  step(w, 1.5);
  check('/mines spares /friendly teammates (they sit on a mine, no blast)', mate.alive && mate.hull === mateHull && w.mines!.length === 3);
  const myHull = me.hull;
  me.x = m0.x;
  me.y = m0.y;
  step(w, 0.5);
  check('/mines spares the caster', me.alive && me.hull === myHull && w.mines!.length === 3);
  me.x = m0.x + 900;
  mate.x = m0.x - 900;

  // An enemy during the arming window does not trip it; after arming it does.
  const m1 = w.mines![1]!;
  foe.invuln = 0;
  foe.x = m1.x;
  foe.y = m1.y;
  const foeHull = foe.hull;
  let blast = 0;
  step(w, 0.1, () => (blast += events(w, 'mine_blast')));
  step(w, 1.2, () => (blast += events(w, 'mine_blast')));
  check('/mines detonates on an enemy ship', blast >= 1 && (foe.hull < foeHull || !foe.alive), 'blasts=' + blast + ' hull ' + foeHull + ' -> ' + foe.hull);
  check('a mine that went off is gone', !w.mines!.some((m) => m.id === m1.id));
}
{
  // Arming delay: a mine laid right under an enemy waits before it goes off.
  const w = createWorld('Captain', 49, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const foe = w.ships.find((s) => s.isBot && s.alive)!;
  freezeOthers(w, [me.id]);
  run(w, { k: 'mines', n: 1 });
  const m = w.mines![0]!;
  foe.invuln = 0;
  foe.x = m.x;
  foe.y = m.y;
  let early = 0;
  step(w, 0.6, () => (early += events(w, 'mine_blast')));
  const hullEarly = foe.hull;
  let late = 0;
  step(w, 0.5, () => (late += events(w, 'mine_blast')));
  check('/mines arms after about 0.8s', early === 0 && hullEarly === foe.maxHull && late === 1, 'early=' + early + ' late=' + late);
  check('/mines knocks the ship back', Math.hypot(foe.vx, foe.vy) > 40 || d(foe.x, foe.y, m.x, m.y) > 5, 'v=' + Math.hypot(foe.vx, foe.vy).toFixed(0));
}
{
  // Expiry, caps, /mines clear, parse and wire.
  const w = createWorld('Captain', 51, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  freezeOthers(w, [me.id]);
  run(w, { k: 'mines', n: 8 });
  me.mineReadyAt = 0;
  run(w, { k: 'mines', n: 8 });
  me.mineReadyAt = 0;
  run(w, { k: 'mines', n: 8 });
  check('/mines is capped per ship and overall', w.mines!.length === MINE_MAX_PER_OWNER && w.mines!.length <= 24, 'mines=' + w.mines!.length);
  const cleared = run(w, { k: 'minesClear' });
  check('/mines clear removes your mines', cleared.ok && (w.mines ?? []).length === 0, cleared.message);
  me.mineReadyAt = 0;
  run(w, { k: 'mines', n: 2 });
  me.x += 4000;
  step(w, MINE_LIFE + 1);
  check('/mines expire after about 45s', (w.mines ?? []).length === 0);
  const p0 = parseMinesArgs([]);
  const p5 = parseMinesArgs(['5']);
  const p99 = parseMinesArgs(['99']);
  const pc = parseMinesArgs(['clear']);
  const pbad = parseMinesArgs(['lots']);
  check(
    'parse /mines forms',
    p0.kind === 'cmd' && p0.cmd.k === 'mines' && p0.cmd.n === 3 && p5.kind === 'cmd' && p5.cmd.k === 'mines' && p5.cmd.n === 5 && p99.kind === 'cmd' && p99.cmd.k === 'mines' && p99.cmd.n === 8 && pc.kind === 'cmd' && pc.cmd.k === 'minesClear' && pbad.kind === 'error',
  );
  const t = mineTuple({ id: 5, ownerId: 1, x: 10.04, y: -20.06, life: 44.3 });
  check('mine snapshot tuple keeps position and life', t[0] === 5 && t[2] === 10 && t[3] === -20.1 && t[4] === 443, JSON.stringify(t));
  const ev = simEventsFromTuples(eventTuples([{ type: 'mine_blast', x: 3, y: 4, attackerId: 7 }]));
  check('mine_blast event survives the wire', ev.length === 1 && ev[0]!.type === 'mine_blast' && ev[0]!.attackerId === 7);
}

// ---------- /swap ----------
{
  const w = createWorld('Captain', 53, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const bots = w.ships.filter((s) => s.isBot && s.alive);
  const target = bots[0]!;
  const query = target.name.replace(/\s*\[BOT\]\s*$/i, '').split(/\s+/)[0]!.toLowerCase();
  const a = { x: me.x, y: me.y };
  const b = { x: target.x, y: target.y };
  const others = bots.filter((s) => s.id !== target.id).map((s) => ({ id: s.id, x: s.x, y: s.y }));
  const parsed = parseSwapArgs([query.toUpperCase()]);
  const res = parsed.kind === 'cmd' ? run(w, parsed.cmd) : { ok: false, message: 'parse' };
  const moved = (s: ShipState, p: { x: number; y: number }) => d(s.x, s.y, p.x, p.y);
  check('/swap <name> trades the two ships\' positions (case-insensitive)', res.ok && res.message === 'Swapped positions with ' + target.name && moved(me, b) < 90 && moved(target, a) < 90, res.message + ' me->' + moved(me, b).toFixed(1) + ' t->' + moved(target, a).toFixed(1));
  check('/swap leaves everyone else where they were', others.every((o) => d(w.ships.find((s) => s.id === o.id)!.x, w.ships.find((s) => s.id === o.id)!.y, o.x, o.y) < 0.01));
  check('/swap leaves foam-ring teleport events for both ships', events(w, 'teleport') === 4, 'events=' + events(w, 'teleport'));
  const again = run(w, { k: 'swap' });
  check('/swap has a short cooldown', !again.ok && /moment/.test(again.message), again.message);
}
{
  // Bare /swap: nearest ship; far away -> Bounty leader.
  const w = createWorld('Captain', 55, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const others = w.ships.filter((s) => s.id !== me.id && s.alive);
  const nearest = others.slice().sort((p, q) => d(p.x, p.y, me.x, me.y) - d(q.x, q.y, me.x, me.y))[0]!;
  const nearestPos = { x: nearest.x, y: nearest.y };
  const res = run(w, { k: 'swap' });
  check('bare /swap picks the nearest ship', res.ok && res.message === 'Swapped positions with ' + nearest.name && d(me.x, me.y, nearestPos.x, nearestPos.y) < 90, res.message);

  const w2 = createWorld('Captain', 55, { applyShopMeta: false });
  const me2 = w2.ships.find((s) => s.id === w2.playerId)!;
  const rest = w2.ships.filter((s) => s.id !== me2.id);
  rest.forEach((s, i) => {
    s.x = 3000 + i * 40;
    s.y = 3000;
  });
  me2.x = -3000;
  me2.y = -3000;
  const leader = rest[2]!;
  w2.bountyShipId = leader.id;
  const res2 = run(w2, { k: 'swap' });
  check('bare /swap goes for the Bounty leader when nobody is near', res2.ok && res2.message === 'Swapped positions with ' + leader.name, res2.message);
}
{
  // Island safety: the target sits right on an island shore; the caster must land in open water.
  const w = createWorld('Captain', 57, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const target = w.ships.find((s) => s.isBot && s.alive)!;
  const isl = w.islands[0]!;
  target.x = isl.x + isl.radius * 1.12 + target.radius + 6;
  target.y = isl.y;
  target.radius = Math.max(target.radius, 14);
  me.radius = 60;
  run(w, { k: 'swapNamed', name: target.name.replace(/\s*\[BOT\]\s*$/i, '') });
  let worst = Infinity;
  for (const s of [me, target]) for (const i of w.islands) worst = Math.min(worst, d(s.x, s.y, i.x, i.y) - i.radius * 1.12 - s.radius);
  check('/swap never leaves a ship inside an island', worst > -1, 'clearance=' + worst.toFixed(1));
  const none = run(w, { k: 'swapNamed', name: 'zzzz-nobody' });
  check('/swap with an unknown name fails politely', !none.ok && /No ship named/.test(none.message) || /moment/.test(none.message));
}

// ---------- /wind ----------
{
  const w = createWorld('Captain', 59, { applyShopMeta: false });
  const before = w.wind.angle;
  const res = run(w, { k: 'wind', w: 'flip' });
  const target = w.wind.targetAngle;
  check('/wind flip aims the wind 180 degrees round', res.ok && Math.abs(target - before - Math.PI) < 1e-9, res.message);
  step(w, 5);
  let diff = (w.wind.angle - target) % (Math.PI * 2);
  diff = Math.abs(((diff + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  check('the compass swings round to the flipped heading within a few seconds', diff < 0.25, 'off by ' + diff.toFixed(3));
  const back = run(w, { k: 'wind', w: 'flip' });
  check('flipping again turns it back', back.ok && Math.abs(w.wind.targetAngle - target - Math.PI) < 1e-9);
  for (const k of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const) {
    const r = run(w, { k: 'wind', w: k });
    if (!r.ok || Math.abs(w.wind.targetAngle - WIND_HEADINGS[k]!) > 1e-9) check('/wind ' + k, false, r.message);
  }
  check('/wind accepts all eight compass headings', true);
  run(w, { k: 'wind', w: 'n' });
  step(w, 6);
  check('/wind n points the arrow up the chart', Math.abs(Math.sin(w.wind.angle) + 1) < 0.05 && Math.abs(Math.cos(w.wind.angle)) < 0.3, 'angle=' + w.wind.angle.toFixed(2));
  step(w, 30);
  check('the set heading holds instead of drifting off at once', Math.abs(Math.sin(w.wind.angle) + 1) < 0.2);
  run(w, { k: 'wind', w: 'gale' });
  step(w, 6);
  check('/wind gale raises the strength', Math.abs(w.wind.strength - WIND_GALE) < 0.1, 'strength=' + w.wind.strength.toFixed(2));
  run(w, { k: 'wind', w: 'calm' });
  step(w, 6);
  check('/wind calm drops the strength', Math.abs(w.wind.strength - WIND_CALM) < 0.1, 'strength=' + w.wind.strength.toFixed(2));
  run(w, { k: 'wind', w: 'auto' });
  step(w, 8);
  check('/wind auto returns to normal strength', Math.abs(w.wind.strength - 1) < 0.1, 'strength=' + w.wind.strength.toFixed(2));
  const flip = parseWindArgs([]);
  const nw = parseWindArgs(['NW']);
  const word = parseWindArgs(['north']);
  const bad = parseWindArgs(['sideways']);
  check(
    'parse /wind forms',
    flip.kind === 'cmd' && flip.cmd.k === 'wind' && flip.cmd.w === 'flip' && nw.kind === 'cmd' && nw.cmd.k === 'wind' && nw.cmd.w === 'nw' && word.kind === 'cmd' && word.cmd.k === 'wind' && word.cmd.w === 'n' && bad.kind === 'error',
  );
}

// ---------- wire ----------
{
  const cmds: ShipCommand[] = [
    { k: 'nuke' },
    { k: 'mines', n: 5 },
    { k: 'minesClear' },
    { k: 'swap' },
    { k: 'swapNamed', name: 'salt anchor' },
    { k: 'wind', w: 'flip' },
    { k: 'wind', w: 'ne' },
    { k: 'wind', w: 'gale' },
  ];
  let ok = true;
  for (const c of cmds) {
    const back = decodeCommand(encodeCommand(c));
    if (JSON.stringify(back) !== JSON.stringify(c)) {
      ok = false;
      console.log('  wire mismatch', c, back);
    }
  }
  check('new commands round-trip over the command channel', ok);
  check('bad wire text is rejected', decodeCommand('mn:99') === null && decodeCommand('mn:0') === null && decodeCommand('wd:sideways') === null && decodeCommand('mn:x') === null);
}

console.log(fails ? fails + ' FAILED' : 'ALL PASS');
process.exit(fails ? 1 : 0);
