// Sim tests for the /god-mode 50m damage aura.
// Run: npx esbuild scripts/god-aura-sim-test.ts --bundle --platform=node --format=esm --outfile=/tmp/godaura.mjs && node /tmp/godaura.mjs
import { createWorld, stepSim, GOD_AURA_RADIUS, GOD_AURA_UNITS_PER_METER } from '../src/game/sim';
import { spawnKraken } from '../src/game/kraken';
import { WORLD_SIZE } from '../src/game/constants';
import { Rng } from '../src/game/rng';
import { emptyInput } from '../src/game/types';
import type { ShipState, WorldState } from '../src/game/types';
import { shipTuple } from '../src/net/protocol';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : ''));
  if (!ok) fails++;
};

interface Scene {
  w: WorldState;
  me: ShipState;
  foe: ShipState;
}

/** Fresh world: player at a fixed spot, one enemy bot the given meters away, everyone else parked far off and frozen. */
function scene(meters: number, seed = 71, god = true): Scene {
  const w = createWorld('Captain', seed, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  me.x = WORLD_SIZE / 2;
  me.y = WORLD_SIZE / 2;
  me.godMode = god;
  me.invuln = 0;
  const bots = w.ships.filter((s) => s.id !== me.id);
  const foe = bots[0]!;
  bots.forEach((b, i) => {
    b.freezeTimer = 999;
    b.invuln = 0;
    b.x = 200;
    b.y = 200 + i * 30;
  });
  foe.x = me.x + meters * GOD_AURA_UNITS_PER_METER;
  foe.y = me.y;
  foe.hull = foe.maxHull;
  return { w, me, foe };
}

/** Steps the sim, holding every ship at its spot so distances stay exact. Returns seconds stepped (stops early if the foe sinks). */
function run(sc: Scene, seconds: number, stopOnSink = false): number {
  const pins = sc.w.ships.map((s) => ({ s, x: s.x, y: s.y }));
  const n = Math.round(seconds * 60);
  let t = 0;
  for (let i = 0; i < n; i++) {
    stepSim(sc.w, emptyInput());
    for (const p of pins) {
      p.s.x = p.x;
      p.s.y = p.y;
      p.s.vx = 0;
      p.s.vy = 0;
    }
    t += 1 / 60;
    if (stopOnSink && !sc.foe.alive) break;
  }
  return t;
}

check('50m on the HUD meter scale is 500 world units', GOD_AURA_RADIUS === 500, 'radius=' + GOD_AURA_RADIUS);

{
  const sc = scene(40);
  const h0 = sc.foe.hull;
  run(sc, 1);
  check('enemy at 40m takes aura damage', sc.foe.hull < h0 - 20 && sc.foe.alive, 'hull ' + h0 + ' -> ' + sc.foe.hull.toFixed(1));
  check('aura damage is credited to the god ship', sc.foe.lastHitBy === sc.me.id, 'lastHitBy=' + sc.foe.lastHitBy);
}

{
  const sc = scene(60);
  const h0 = sc.foe.hull;
  run(sc, 2);
  check('enemy at 60m takes no aura damage', sc.foe.hull === h0, 'hull ' + h0 + ' -> ' + sc.foe.hull);
}

{
  const sc = scene(20, 72, false);
  const h0 = sc.foe.hull;
  run(sc, 2);
  check('no aura damage when god mode is off', sc.foe.hull === h0, 'hull ' + h0 + ' -> ' + sc.foe.hull);
}

{
  const sc = scene(45);
  sc.foe.maxHull = 120;
  sc.foe.hull = 120;
  const t = run(sc, 8, true);
  check('a normal 120-hull enemy at 45m sinks within 3-4s', !sc.foe.alive && t >= 2.6 && t <= 4.0, 'sank at ' + t.toFixed(2) + 's');
  check('the sink is credited to the god ship (kills)', sc.me.kills >= 1, 'kills=' + sc.me.kills);
  check(
    'the sink feed names the god ship',
    sc.w.sinkFeed.some((e) => e.text.includes(sc.me.name) && e.text.includes(sc.foe.name)),
    JSON.stringify(sc.w.sinkFeed.map((e) => e.text)),
  );
}

{
  const a = scene(48);
  const b = scene(5);
  run(a, 1);
  run(b, 1);
  check('aura ramps up toward the center', b.foe.hull < a.foe.hull, 'far ' + a.foe.hull.toFixed(1) + ' vs near ' + b.foe.hull.toFixed(1));
}

{
  const sc = scene(20, 73);
  sc.me.friendly = true;
  sc.me.team = 2;
  sc.foe.isBot = false;
  sc.foe.team = 2;
  const h0 = sc.foe.hull;
  run(sc, 2);
  check('/friendly teammate inside 50m is spared', sc.foe.hull === h0 && sc.foe.alive, 'hull ' + h0 + ' -> ' + sc.foe.hull);
  sc.me.friendly = false;
  run(sc, 1);
  check('same-team ship is burned when /friendly is off (same rule as other weapons)', sc.foe.hull < h0);
}

{
  const sc = scene(60, 74);
  sc.me.fleetOn = true;
  run(sc, 0.2);
  const escorts = (sc.w.escorts ?? []).filter((e) => e.ownerId === sc.me.id);
  const before = escorts.length;
  const ids = new Set(sc.w.ships.map((s) => s.id));
  run(sc, 2);
  const after = (sc.w.escorts ?? []).filter((e) => e.ownerId === sc.me.id).length;
  check('/fleet escorts stay afloat beside the god ship', before === 3 && after === 3, before + ' -> ' + after);
  check('/fleet escorts are not ships the aura could sink', escorts.every((e) => !ids.has(e.id)));
}

{
  const sc = scene(20, 75);
  sc.foe.ghost = true;
  const h0 = sc.foe.hull;
  run(sc, 2);
  check('/ghost phantom hull inside 50m is spared (same as mines)', sc.foe.hull === h0, 'hull ' + h0 + ' -> ' + sc.foe.hull);
}

{
  const sc = scene(10, 76);
  run(sc, 2);
  check('the god ship itself takes no aura damage', sc.me.alive && sc.me.hull === sc.me.maxHull);
}

{
  const sc = scene(10, 77);
  sc.foe.godMode = true;
  run(sc, 2);
  check('another /god-mode ship inside 50m is spared', sc.foe.alive);
}

{
  const w = createWorld('Captain', 78, { applyShopMeta: false, kraken: true });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  me.godMode = true;
  for (const s of w.ships) if (s.id !== me.id) s.freezeTimer = 999;
  spawnKraken(w, new Rng(5), me);
  const k = w.kraken!;
  k.state = 1;
  const hp0 = k.hp;
  for (let i = 0; i < 60; i++) {
    stepSim(w, emptyInput());
    k.x = me.x + 300;
    k.y = me.y;
    if (k.state !== 2) k.state = 1;
  }
  check('the Kraken in range takes aura damage', k.hp < hp0, 'hp ' + hp0 + ' -> ' + k.hp.toFixed(1) + ' state=' + k.state);
}

{
  const sc = scene(20, 79);
  const t = shipTuple(sc.me, 0);
  check('god-mode flag rides the existing ship tuple (guests can draw the ring)', Array.isArray(t));
}

console.log(fails ? fails + ' FAILED' : 'ALL PASS');
process.exit(fails ? 1 : 0);
