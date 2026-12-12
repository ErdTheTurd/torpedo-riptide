// Sim test for /tp here and /tp here <name>.
// Run: npx esbuild scripts/tp-here-sim-test.ts --bundle --platform=node --format=esm --outfile=/tmp/tphere.mjs && node /tmp/tphere.mjs
import { createWorld, stepSim } from '../src/game/sim';
import { emptyInput } from '../src/game/types';
import { applyShipCommand, decodeCommand, encodeCommand, parseTpArgs } from '../src/game/commands';
import { WORLD_SIZE } from '../src/game/constants';
import { wrapDelta } from '../src/game/math';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : ''));
  if (!ok) fails++;
};
const d = (ax: number, ay: number, bx: number, by: number) =>
  Math.hypot(wrapDelta(ax - bx, WORLD_SIZE), wrapDelta(ay - by, WORLD_SIZE));

function islandClear(w: ReturnType<typeof createWorld>, x: number, y: number, pad: number) {
  let worst = Infinity;
  for (const isl of w.islands) worst = Math.min(worst, d(x, y, isl.x, isl.y) - isl.radius * 1.12 - pad);
  return worst;
}

// parse forms
{
  const forms: Array<[string[], string]> = [
    [[], 'chart'],
    [['bounty'], 'tpBounty'],
    [['b'], 'tpBounty'],
    [['here'], 'tpHere'],
    [['me'], 'tpHere'],
    [['all'], 'tpHere'],
    [['all', 'here'], 'tpHere'],
    [['here', 'all'], 'tpHere'],
    [['here', 'redbeard'], 'tpHereNamed'],
    [['redbeard', 'here'], 'tpHereNamed'],
    [['redbeard', 'me'], 'tpHereNamed'],
    [['pull', 'redbeard'], 'tpHereNamed'],
    [['here', 'salt', 'anchor'], 'tpHereNamed'],
  ];
  let ok = true;
  for (const [args, want] of forms) {
    const p = parseTpArgs(args);
    const got = p.kind === 'chart' ? 'chart' : p.kind === 'cmd' ? p.cmd.k : 'error';
    if (got !== want) {
      ok = false;
      console.log('  parse mismatch', args, got, want);
    }
  }
  const bad = parseTpArgs(['somewhere']);
  check('parse /tp forms including here, me, all, pull', ok && bad.kind === 'error');
  const named = parseTpArgs(['salt', 'anchor', 'here']);
  check('/tp <name> here keeps multi-word names', named.kind === 'cmd' && named.cmd.k === 'tpHereNamed' && named.cmd.name === 'salt anchor');
}

// wire
{
  const a = encodeCommand({ k: 'tpHere' });
  const b = encodeCommand({ k: 'tpHereNamed', name: 'broken spyglass [bot]' });
  const da = decodeCommand(a);
  const db = decodeCommand(b);
  const old = decodeCommand('tp:12,-99');
  const bounty = decodeCommand('tp:b');
  check(
    'wire round trip for summon and existing /tp',
    a === 'tp:h' && da?.k === 'tpHere' && db?.k === 'tpHereNamed' && db.name === 'broken spyglass [bot]' && old?.k === 'tp' && bounty?.k === 'tpBounty',
    b,
  );
}

// /tp here ring
{
  const w = createWorld('Captain', 23, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const others = w.ships.filter((s) => s.id !== me.id && s.alive && s.sinking === 0);
  const beforeMe = { x: me.x, y: me.y };
  const res = applyShipCommand(w, me.id, { k: 'tpHere' });
  let minHull = Infinity;
  let minIsland = Infinity;
  let overlap = false;
  let maxDist = 0;
  for (const s of others) {
    const hull = d(s.x, s.y, me.x, me.y) - me.radius - s.radius;
    minHull = Math.min(minHull, hull);
    minIsland = Math.min(minIsland, islandClear(w, s.x, s.y, s.radius));
    maxDist = Math.max(maxDist, d(s.x, s.y, me.x, me.y));
  }
  for (let i = 0; i < others.length; i++) {
    for (let j = i + 1; j < others.length; j++) {
      const a = others[i]!;
      const b = others[j]!;
      if (d(a.x, a.y, b.x, b.y) < a.radius + b.radius) overlap = true;
    }
  }
  const queuedRings = (w.queuedEvents ?? []).filter((e) => e.type === 'teleport').length;
  check(
    '/tp here gathers living ships in a ring around the player',
    res.ok && res.message === 'Teleported ' + others.length + ' ships to you' && others.length > 1 && minHull > 20 && maxDist < 900 && d(me.x, me.y, beforeMe.x, beforeMe.y) < 0.01,
    'n=' + others.length + ' minHull=' + minHull.toFixed(1) + ' maxDist=' + maxDist.toFixed(1) + ' msg=' + res.message,
  );
  check('/tp here keeps summoned ships clear of islands', minIsland > 0, 'clearance=' + minIsland.toFixed(1));
  check('/tp here does not stack summoned hulls on each other', !overlap);
  check('/tp here queues splash/foam teleport events', queuedRings >= others.length, 'queued=' + queuedRings);
  // stepSim resets world.events at the top of the tick; the queued rings must come out of that reset intact.
  stepSim(w, emptyInput());
  const rings = w.events.filter((e) => e.type === 'teleport').length;
  check('/tp here teleport events survive the next stepSim', rings >= others.length, 'events=' + rings);
}

// near an island: player parked beside the scenic island
{
  const w = createWorld('Captain', 29, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const isl = w.islands[0]!;
  me.x = isl.x + isl.radius * 1.12 + me.radius + 30;
  me.y = isl.y;
  const others = w.ships.filter((s) => s.id !== me.id && s.alive);
  applyShipCommand(w, me.id, { k: 'tpHere' });
  let minIsland = Infinity;
  let minHull = Infinity;
  for (const s of others) {
    minIsland = Math.min(minIsland, islandClear(w, s.x, s.y, s.radius));
    minHull = Math.min(minHull, d(s.x, s.y, me.x, me.y) - me.radius - s.radius);
  }
  check('/tp here beside an island still lands in open water', minIsland > -1 && minHull > 8, 'island=' + minIsland.toFixed(1) + ' hull=' + minHull.toFixed(1));
}

// named summon
{
  const w = createWorld('Captain', 31, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const bots = w.ships.filter((s) => s.isBot && s.alive);
  const target = bots[0]!;
  const query = target.name.replace(/\s*\[BOT\]\s*$/i, '').split(/\s+/)[0]!.toLowerCase();
  const before = new Map(bots.map((b) => [b.id, { x: b.x, y: b.y }]));
  const res = applyShipCommand(w, me.id, { k: 'tpHereNamed', name: query.toUpperCase() });
  const moved = bots.filter((b) => {
    const p = before.get(b.id)!;
    return d(b.x, b.y, p.x, p.y) > 5;
  });
  const near = d(target.x, target.y, me.x, me.y);
  check(
    '/tp here <name> moves only the matching ship (case-insensitive)',
    res.ok && res.message === 'Teleported ' + target.name + ' to you' && moved.length === 1 && moved[0]!.id === target.id && near > me.radius + target.radius && near < 700,
    'query=' + query + ' moved=' + moved.map((s) => s.name).join('|') + ' msg=' + res.message + ' dist=' + near.toFixed(1),
  );
}

// /tp <name> me via parser + apply, and human priority
{
  const w = createWorld('Captain', 37, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const bot = w.ships.find((s) => s.isBot && s.alive)!;
  bot.name = 'Marlin Hook [BOT]';
  const human = w.ships.find((s) => s.isBot && s.id !== bot.id)!;
  human.isBot = false;
  human.name = 'Marlin';
  const parsed = parseTpArgs(['marlin', 'me']);
  const beforeBot = { x: bot.x, y: bot.y };
  const res = parsed.kind === 'cmd' ? applyShipCommand(w, me.id, parsed.cmd) : { ok: false, message: 'parse' };
  check(
    '/tp <name> me prefers the human when the name is ambiguous',
    res.ok && res.message === 'Teleported Marlin to you' && d(bot.x, bot.y, beforeBot.x, beforeBot.y) < 1 && d(human.x, human.y, me.x, me.y) < 700,
    res.message,
  );
}

// existing /tp and /tp bounty
{
  const w = createWorld('T', 19, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const othersBefore = w.ships.filter((s) => s.id !== me.id).map((s) => ({ id: s.id, x: s.x, y: s.y }));
  applyShipCommand(w, me.id, { k: 'tp', x: 100, y: -200 });
  const othersStill = othersBefore.every((o) => {
    const s = w.ships.find((x) => x.id === o.id)!;
    return d(s.x, s.y, o.x, o.y) < 0.01;
  });
  check('/tp to open water still moves only you', othersStill && (d(me.x, me.y, 100, -200) < 1 || w.islands.some((i) => d(100, -200, i.x, i.y) < i.radius * 1.3 + 50)));
  const b = w.ships.find((s) => s.id === w.bountyShipId && s.alive);
  if (!b) {
    // force a bounty leader
    const other = w.ships.find((s) => s.id !== me.id && s.alive)!;
    w.bountyShipId = other.id;
  }
  const leader = w.ships.find((s) => s.id === w.bountyShipId)!;
  const res = applyShipCommand(w, me.id, { k: 'tpBounty' });
  check('/tp bounty still warps you near the Bounty leader', res.ok && leader.id !== me.id && d(me.x, me.y, leader.x, leader.y) < 500, res.message + ' d=' + d(me.x, me.y, leader.x, leader.y).toFixed(1));
}

console.log(fails ? fails + ' FAILED' : 'ALL PASS');
process.exit(fails ? 1 : 0);
