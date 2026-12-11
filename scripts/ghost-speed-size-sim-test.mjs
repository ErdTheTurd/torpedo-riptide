// Headless sim checks for /ghost, /speed, /size and the ICBM lock flag. No browser. Run: node scripts/ghost-speed-size-sim-test.mjs
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const out = join(mkdtempSync(join(tmpdir(), 'gss-')), 'bundle.mjs');
await build({ stdin: { contents: `
export * from './src/game/sim.ts';
export { WORLD_SIZE, DT } from './src/game/constants.ts';
export { shipTuple, SHIP_FLAG_GHOST, SHIP_FLAG_ICBM_LOCKED } from './src/net/protocol.ts';
`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { createWorld, stepSim, launchNuke, WORLD_SIZE, DT, shipTuple, SHIP_FLAG_GHOST, SHIP_FLAG_ICBM_LOCKED } = await import(out);
const base = { thrust: 0, turn: 0, aimX: 0, aimY: 0, mouseSteer: false, firePort: false, fireStarboard: false, holdPort: false, holdStarboard: false, fireTorpedo: false, useAbility: false };
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); };
const wd = (a, b) => { let d = Math.abs(a - b) % WORLD_SIZE; return Math.min(d, WORLD_SIZE - d); };

/** A quiet arena: the player, optional extra ships, one island, no currents, no bots. */
function arena(seed = 5) {
  const w = createWorld('Tester', seed, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId);
  w.ships = [me];
  w.currents = [];
  w.loot = [];
  w.islands = w.islands.slice(0, 1);
  const isl = w.islands[0];
  me.x = isl.x - isl.radius - 160; me.y = isl.y; me.angle = 0; me.vx = me.vy = 0; me.invuln = 0;
  return { w, me, isl };
}
function drive(w, input, ticks, each) { for (let i = 0; i < ticks; i++) { stepSim(w, input); if (each) each(i); } }

// 1. A ghost sails straight through an island centre; a normal ship is stopped at the shore.
for (const ghost of [false, true]) {
  const { w, me, isl } = arena();
  me.ghost = ghost;
  let minD = 1e9, maxSpd = 0;
  drive(w, { ...base, thrust: 1 }, 60 * 8, () => { minD = Math.min(minD, Math.hypot(wd(me.x, isl.x), wd(me.y, isl.y))); maxSpd = Math.max(maxSpd, Math.hypot(me.vx, me.vy)); });
  if (ghost) check('ghost passes through island centre', minD < isl.radius * 0.35, 'closest ' + minD.toFixed(0) + ' of radius ' + isl.radius.toFixed(0));
  else check('normal ship is stopped by the island', minD >= isl.radius * 0.8, 'closest ' + minD.toFixed(0) + ' of radius ' + isl.radius.toFixed(0));
}

// 2. A ghost passes through another ship: no pushback, no ram damage. A normal ship is shoved and rams.
for (const ghost of [false, true]) {
  const { w, me, isl } = arena(9);
  w.islands = [];
  const other = createWorld('Other', 11, { applyShopMeta: false }).ships.find((s) => s.isBot);
  other.isBot = false; other.sid = 'other'; other.invuln = 0; other.x = me.x + 320; other.y = me.y; other.vx = other.vy = 0; other.hull = other.maxHull = 120; other.team = 0;
  w.ships.push(other);
  me.ghost = ghost;
  const ox = other.x, oy = other.y;
  const h0 = me.hull, oh0 = other.hull;
  let minD = 1e9, pushed = 0;
  drive(w, { ...base, thrust: 1 }, 60 * 5, () => { minD = Math.min(minD, Math.hypot(wd(me.x, other.x), wd(me.y, other.y))); pushed = Math.max(pushed, Math.hypot(wd(other.x, ox), wd(other.y, oy))); });
  const dmg = (h0 - me.hull) + (oh0 - other.hull);
  if (ghost) {
    check('ghost passes through another ship', minD < 8, 'closest ' + minD.toFixed(1));
    check('ghost: zero pushback and zero ram damage', pushed < 0.5 && dmg === 0, 'other moved ' + pushed.toFixed(2) + ', damage ' + dmg);
  } else {
    check('normal ship collides (control)', minD > 20 && (pushed > 1 || dmg > 0), 'closest ' + minD.toFixed(1) + ', other moved ' + pushed.toFixed(1) + ', damage ' + dmg.toFixed(1));
  }
}

// 3. Bots ignore a ghost; they hunt a normal ship in the same spot.
for (const ghost of [false, true]) {
  const { w, me } = arena(21);
  w.islands = [];
  const bot = createWorld('B', 33, { applyShopMeta: false }).ships.find((s) => s.isBot);
  bot.x = me.x + 380; bot.y = me.y + 40; bot.personality = 'hunter'; bot.invuln = 0;
  w.ships.push(bot);
  w.time = 400; me.bornAt = -400; me.ghost = ghost;
  let targeted = 0, shots = 0;
  drive(w, base, 60 * 12, () => { if (bot.aiTargetId === me.id) targeted++; });
  shots = w.cannonballs.filter((c) => c.ownerId === bot.id).length + w.torpedoes.filter((t) => t.ownerId === bot.id).length;
  if (ghost) check('bots never target a ghost', targeted === 0 && me.hull === me.maxHull, 'ticks targeted ' + targeted + ', ghost hull ' + me.hull + '/' + me.maxHull);
  else check('bot targets a normal ship (control)', targeted > 0, 'ticks targeted ' + targeted);
}

// 4. Heat seekers do not lock a ghost; they do lock a normal ship.
for (const ghost of [false, true]) {
  const { w, me } = arena(31);
  w.islands = [];
  const foe = createWorld('F', 41, { applyShopMeta: false }).ships.find((s) => s.isBot);
  foe.isBot = false; foe.sid = 'foe'; foe.invuln = 0; foe.x = me.x + 500; foe.y = me.y + 60; foe.ghost = ghost; foe.vx = foe.vy = 0;
  w.ships.push(foe);
  me.godMode = true; me.invuln = 0;
  let locked = 0;
  stepSim(w, { ...base, fireTorpedo: true });
  drive(w, base, 90, () => { for (const t of w.torpedoes) if (t.ownerId === me.id && t.targetId === foe.id) locked++; });
  check(ghost ? 'heat seekers ignore a ghost' : 'heat seeker locks a normal ship (control)', ghost ? locked === 0 : locked > 0, 'lock ticks ' + locked);
}

// 5. /speed 3 and /size 2
{
  const top = (mult, god) => { const { w, me } = arena(51); w.islands = []; w.wind.strength = 0; me.cmdSpeed = mult; me.godMode = god; let mx = 0; drive(w, { ...base, thrust: 1 }, 60 * 8, () => { mx = Math.max(mx, Math.hypot(me.vx, me.vy)); }); return mx; };
  const s1 = top(1, false), s3 = top(3, false), s5g = top(5, true), s1g = top(1, true);
  check('/speed 3 triples top speed', s3 / s1 > 2.6 && s3 / s1 < 3.2, 'x1 ' + s1.toFixed(0) + ' x3 ' + s3.toFixed(0) + ' ratio ' + (s3 / s1).toFixed(2));
  check('/speed 5 with /god-mode is soft-capped (below 5 x 1.55 raw)', s5g < s1g * 5 && s5g > s1g * 2.5, 'god x1 ' + s1g.toFixed(0) + ' god x5 ' + s5g.toFixed(0));
  const r = (mult) => { const { w, me } = arena(61); me.cmdSize = mult; stepSim(w, base); return me.radius; };
  const r1 = r(1), r2 = r(2), r04 = r(0.4);
  check('/size 2 doubles the hull radius, /size 0.4 shrinks it', Math.abs(r2 / r1 - 2) < 0.01 && Math.abs(r04 / r1 - 0.4) < 0.01, 'r1 ' + r1.toFixed(1) + ' r2 ' + r2.toFixed(1) + ' r0.4 ' + r04.toFixed(1));
}

// 6. ICBM lock flag: chart lock, then missile in flight, then clear after the blast; wire flags follow.
{
  const { w, me } = arena(71);
  w.islands = [];
  const foe = createWorld('F', 81, { applyShopMeta: false }).ships.find((s) => s.isBot);
  foe.isBot = false; foe.sid = 'foe'; foe.invuln = 0; foe.x = me.x + 900; foe.y = me.y; foe.team = 0;
  w.ships.push(foe);
  me.godMode = true;
  stepSim(w, base);
  check('no lock flag by default', !foe.icbmLocked, '');
  me.icbmLockId = foe.id; stepSim(w, base);
  const flagged = foe.icbmLocked === true && (shipTuple(foe)[28] & SHIP_FLAG_ICBM_LOCKED) !== 0;
  check('chart lock flags the target (and the wire flag)', flagged, '');
  me.icbmLockId = null; stepSim(w, base);
  check('releasing the lock clears the flag', !foe.icbmLocked, '');
  launchNuke(w, me.id, foe.id); stepSim(w, base);
  check('a missile in flight keeps the flag on', foe.icbmLocked === true, '');
  drive(w, base, 120);
  check('target sunk by the ICBM drops the flag', !foe.alive || foe.sinking > 0 ? !foe.icbmLocked : false, 'alive ' + foe.alive + ' sinking ' + foe.sinking);
  me.godMode = false; const foe2 = w.ships.find((s) => s.id === foe.id);
  const g = { ...foe, ghost: true, cmdSize: 2, cmdSpeed: 3, icbmLocked: true };
  const tup = shipTuple(g);
  check('wire: ghost/size/speed ride on the tuple', (tup[28] & SHIP_FLAG_GHOST) !== 0 && tup[29] === 40 && tup[30] === 60, 'flags ' + tup[28] + ' sz ' + tup[29] + ' sp ' + tup[30]);
  check('wire: stock ships keep the old tuple length', shipTuple(me).length === 29, 'len ' + shipTuple(me).length);
}

console.table(results.map((r) => ({ test: r.name, ok: r.ok ? 'PASS' : 'FAIL', detail: r.detail })));
const bad = results.filter((r) => !r.ok);
console.log(bad.length ? 'FAIL ' + bad.length : 'ALL PASS (' + results.length + ')');
process.exit(bad.length ? 1 : 0);
