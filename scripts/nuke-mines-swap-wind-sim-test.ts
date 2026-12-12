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
  safeWaterSpot,
  WIND_CALM,
  WIND_GALE,
  WIND_HEADINGS,
  type ShipCommand,
} from '../src/game/commands';
import { WORLD_SIZE } from '../src/game/constants';
import { wrapDelta } from '../src/game/math';
import { emptyInput } from '../src/game/types';
import type { ShipState, WorldState } from '../src/game/types';
import { eventTuples, mineTuple, rosterTuple, shipTuple, simEventsFromTuples, windOverrideFromWire, windOverrideToWire, type SnapshotMsg } from '../src/net/protocol';
import { RemoteMirror } from '../src/net/mirror';
import { NukeFx } from '../src/render/nukeFx';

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
  // Commands run between ticks; stepSim resets world.events at the top of every tick, so the rings must survive that reset.
  step(w, 1 / 60);
  check('/swap leaves foam-ring teleport events for both ships (after the next stepSim)', events(w, 'teleport') === 4, 'events=' + events(w, 'teleport'));
  step(w, 1 / 60);
  check('teleport rings are not repeated on later ticks', events(w, 'teleport') === 0, 'events=' + events(w, 'teleport'));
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

// ---------- /wind prototype keys ----------
{
  const w = createWorld('Captain', 61, { applyShopMeta: false });
  const protoWords = ['constructor', 'toString', 'valueOf', '__proto__', 'hasOwnProperty', 'isPrototypeOf', 'toLocaleString', 'Constructor'];
  check('/wind rejects Object.prototype keys at the parser', protoWords.every((k) => parseWindArgs([k]).kind === 'error'), protoWords.filter((k) => parseWindArgs([k]).kind !== 'error').join(','));
  check('/wind wire decode rejects prototype keys', protoWords.every((k) => decodeCommand('wd:' + k) === null));
  const angle = w.wind.angle;
  const target = w.wind.targetAngle;
  const speeds = w.ships.map((s) => [s.x, s.y, s.vx, s.vy]);
  const forged = run(w, { k: 'wind', w: 'constructor' as never });
  step(w, 2);
  check('a forged /wind constructor command is refused and leaves the wind alone', !forged.ok && Number.isFinite(w.wind.angle) && Number.isFinite(w.wind.targetAngle) && Number.isFinite(w.wind.strength) && Math.abs(w.wind.targetAngle - target) < 1e-9 && Math.abs(w.wind.angle - angle) < 1, 'angle=' + w.wind.angle + ' target=' + w.wind.targetAngle);
  check('ship positions and speeds stay finite after /wind constructor', w.ships.every((s) => [s.x, s.y, s.vx, s.vy].every(Number.isFinite)) && speeds.length > 0);
  check('real wind words still parse', parseWindArgs(['north']).kind === 'cmd' && parseWindArgs(['SW']).kind === 'cmd' && parseWindArgs(['gale']).kind === 'cmd');
}

// ---------- /wind across a host handoff ----------
{
  const w = createWorld('Captain', 67, { applyShopMeta: false });
  const sendTo = (mirror: RemoteMirror, world: WorldState, t: number): void => {
    const msg: SnapshotMsg = {
      t,
      h: 'host',
      sh: world.ships.map(shipTuple),
      r: world.ships.map(rosterTuple),
      cb: [],
      tp: [],
      lo: [],
      sm: [],
      ev: [],
      wind: [world.wind.angle, world.wind.strength],
      bounty: -1,
      full: { islands: [], currents: [], loot: [] },
    };
    const wo = windOverrideToWire(world.wind);
    if (wo) msg.wo = wo;
    mirror.applySnapshot(msg, performance.now());
  };
  const handoff = (world: WorldState): WorldState => {
    const mirror = new RemoteMirror('guest');
    sendTo(mirror, world, 1);
    return mirror.buildHostWorld(5, 'Normal', 'normal', 1);
  };
  const gale = createWorld('Captain', 67, { applyShopMeta: false });
  run(gale, { k: 'wind', w: 'gale' });
  step(gale, 4);
  const g2 = handoff(gale);
  check('/wind gale survives a host handoff', g2.wind.strengthOverride !== undefined && Math.abs(g2.wind.strengthOverride - WIND_GALE) < 0.01, 'override=' + g2.wind.strengthOverride);
  step(g2, 4);
  check('the new host keeps the gale blowing', Math.abs(g2.wind.strength - WIND_GALE) < 0.15, 'strength=' + g2.wind.strength.toFixed(2));
  const calm = createWorld('Captain', 67, { applyShopMeta: false });
  run(calm, { k: 'wind', w: 'calm' });
  step(calm, 4);
  const c2 = handoff(calm);
  step(c2, 4);
  check('/wind calm survives a host handoff', c2.wind.strengthOverride !== undefined && Math.abs(c2.wind.strength - WIND_CALM) < 0.15, 'override=' + c2.wind.strengthOverride + ' strength=' + c2.wind.strength.toFixed(2));
  const auto = handoff(createWorld('Captain', 67, { applyShopMeta: false }));
  check('no override is invented when the old host was on automatic wind', auto.wind.strengthOverride === undefined && Math.abs(auto.wind.targetAngle - auto.wind.angle) < 1e-9);
  const head = createWorld('Captain', 67, { applyShopMeta: false });
  run(head, { k: 'wind', w: 'e' });
  step(head, 0.3);
  const h2 = handoff(head);
  check('a heading still swinging round keeps its target across a handoff', Math.abs(h2.wind.targetAngle - WIND_HEADINGS.e!) < 0.02, 'target=' + h2.wind.targetAngle.toFixed(2));
  step(h2, 12);
  check('...and the new host finishes the turn', Math.abs(h2.wind.angle - WIND_HEADINGS.e!) < 0.2, 'angle=' + h2.wind.angle.toFixed(2));
  check('bad wind override wire data is ignored', windOverrideFromWire(['x', 1]).strengthOverride === undefined && windOverrideFromWire(undefined).targetAngle === undefined && windOverrideFromWire([NaN, 0]).targetAngle === undefined);
}

// ---------- nukeFx: a blast removes only its own warhead ----------
{
  const fx = new NukeFx();
  fx.launch(1000, 1000, 11, 1);
  fx.launch(1030, 1010, 12, 1);
  fx.launch(1000, 1000, 11, 2);
  fx.blast(1000, 1000, false, 11, 1);
  check('a blast clears only the warhead with its own shipId and attackerId', fx.hasIncoming(11) && fx.hasIncoming(12));
  fx.blast(1030, 1010, false, 12, 1);
  check('a nearby warhead for another ship stays up until its own blast', !fx.hasIncoming(12) && fx.hasIncoming(11));
  fx.blast(1000, 1000, false, 11, 2);
  check('the last matching blast clears the target', !fx.hasIncoming(11));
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

// ---------- teleport rings on the wire ----------
{
  const tuples = eventTuples([
    { type: 'teleport', x: 10, y: 20, shipId: 3 },
    { type: 'teleport', x: 30, y: 40, shipId: 3, heavy: true },
  ]);
  const back = simEventsFromTuples(JSON.parse(JSON.stringify(tuples)));
  check('teleport departure tuple carries value 0', tuples[0]!.length === 6 && tuples[0]![5] === 0, JSON.stringify(tuples[0]));
  check('teleport arrival tuple carries value 1', tuples[1]!.length === 6 && tuples[1]![5] === 1, JSON.stringify(tuples[1]));
  check('guest decodes the departure ring as heavy false', back[0]?.type === 'teleport' && back[0].heavy === false && back[0].shipId === 3);
  check('guest decodes the arrival ring as heavy true', back[1]?.type === 'teleport' && back[1].heavy === true && back[1].x === 30 && back[1].y === 40);
  const legacy = simEventsFromTuples([[13, 5, 6, 2, 0]]);
  check('older 5-slot teleport tuple still decodes as a departure', legacy[0]?.type === 'teleport' && legacy[0].heavy === false);
  const other = simEventsFromTuples(eventTuples([{ type: 'splash', x: 1, y: 2 }]));
  check('other 5-slot events are unchanged', other[0]?.type === 'splash' && !other[0].heavy);
}

// ---------- clear water between close islands ----------
{
  const mk = (id: number, x: number, y: number, radius: number) => ({ id, x, y, radius, seed: 1, verts: [] });
  const inside = (w: WorldState, p: { x: number; y: number }, pad: number) =>
    w.islands.some((i) => Math.hypot(wrapDelta(p.x - i.x, WORLD_SIZE), wrapDelta(p.y - i.y, WORLD_SIZE)) < i.radius * 1.12 + pad);
  const cases: Array<{ name: string; islands: ReturnType<typeof mk>[]; pts: Array<[number, number]>; pad: number }> = [
    {
      name: 'two pinching islands',
      islands: [mk(1, 1000, 1000, 200), mk(2, 1400, 1000, 200)],
      pts: [[1150, 1000], [1200, 1000], [1100, 1000], [1200, 990], [1250, 1005], [1300, 1000]],
      pad: 40,
    },
    {
      name: 'three overlapping islands',
      islands: [mk(1, 2000, 2000, 220), mk(2, 2320, 2080, 200), mk(3, 2160, 2300, 210)],
      pts: [[2160, 2120], [2100, 2050], [2250, 2150], [2160, 2200]],
      pad: 36,
    },
    {
      name: 'islands across the world seam',
      islands: [mk(1, WORLD_SIZE / 2 - 60, 500, 180), mk(2, -WORLD_SIZE / 2 + 220, 500, 180)],
      pts: [[WORLD_SIZE / 2 - 10, 500], [-WORLD_SIZE / 2 + 10, 520], [WORLD_SIZE / 2 - 40, 480]],
      pad: 30,
    },
  ];
  for (const c of cases) {
    const w = { islands: c.islands } as unknown as WorldState;
    let bad = 0;
    for (const [x, y] of c.pts) {
      const p = safeWaterSpot(w, x, y, c.pad);
      if (inside(w, p, c.pad) || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        bad++;
        console.log('  inside island:', c.name, x, y, '->', p);
      }
    }
    check('safeWaterSpot never returns a point inside an island (' + c.name + ')', bad === 0);
  }
  // /swap between ships parked beside pinching islands: both land in clear water.
  const w = createWorld('Captain', 41, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const foe = w.ships.find((s) => s.id !== me.id && s.alive)!;
  w.islands = [mk(9001, 1000, 1000, 200), mk(9002, 1400, 1000, 200)] as WorldState['islands'];
  me.x = 1200;
  me.y = 1000;
  foe.x = 1150;
  foe.y = 1000;
  freezeOthers(w, [me.id, foe.id]);
  run(w, { k: 'swap' });
  const clear = (s: ShipState) => !w.islands.some((i) => Math.hypot(wrapDelta(s.x - i.x, WORLD_SIZE), wrapDelta(s.y - i.y, WORLD_SIZE)) < i.radius * 1.12 + s.radius + 18);
  check('/swap between pinching islands lands both ships in clear water', clear(me) && clear(foe), me.x.toFixed(0) + ',' + me.y.toFixed(0) + ' / ' + foe.x.toFixed(0) + ',' + foe.y.toFixed(0));
}

console.log(fails ? fails + ' FAILED' : 'ALL PASS');
process.exit(fails ? 1 : 0);
