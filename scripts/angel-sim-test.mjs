// Headless sim checks for /angel: middle tier between regular sailing and /god-mode. Run: node scripts/angel-sim-test.mjs
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const out = join(mkdtempSync(join(tmpdir(), 'angel-')), 'bundle.mjs');
await build({ stdin: { contents: `
export * from './src/game/sim.ts';
export { computeStats, ANGEL, GOD } from './src/game/shipStats.ts';
export { DT, BASE_SHIP } from './src/game/constants.ts';
export { shipTuple, SHIP_FLAG_ANGEL, SHIP_FLAG_GOD, SHIP_FLAG_GHOST, SHIP_FLAG_ICBM_LOCKED, INPUT_FLAG_ANGEL, INPUT_FLAG_GOD, INPUT_FLAG_GHOST, SHIP_FLAG_FROZEN } from './src/net/protocol.ts';
`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const M = await import(out);
const { createWorld, stepSim, launchNuke, computeStats, DT } = M;
const base = { thrust: 0, turn: 0, aimX: 0, aimY: 0, mouseSteer: false, firePort: false, fireStarboard: false, holdPort: false, holdStarboard: false, fireTorpedo: false, useAbility: false };
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); };

function arena(mode, seed = 7) {
  const w = createWorld('Tester', seed, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId);
  w.currents = []; w.loot = []; w.islands = [];
  w.ships = [me];
  me.invuln = 0; me.vx = me.vy = 0; me.angle = 0;
  me.godMode = mode === 'god';
  me.angelMode = mode === 'angel';
  for (let i = 0; i < 3; i++) stepSim(w, base);
  return { w, me };
}
function ticks(w, n, input = base) { for (let i = 0; i < n; i++) stepSim(w, input); }
const modes = ['regular', 'angel', 'god'];

// 1. Stats ordering
const st = {};
for (const m of modes) { const { me } = arena(m); st[m] = { ...computeStats(me), maxHullStored: me.maxHull, torpMaxStored: me.torpedoMaxCharges }; }
const s = st;
check('max hull: angel > regular', s.regular.maxHull < s.angel.maxHull, `${s.regular.maxHull} < ${s.angel.maxHull}`);
check('angel max hull is 2.2x regular', Math.abs(s.angel.maxHull / s.regular.maxHull - 2.2) < 0.02, (s.angel.maxHull / s.regular.maxHull).toFixed(3));
check('angel hull bonus baked into ship.maxHull', s.angel.maxHullStored === s.angel.maxHull, `${s.angel.maxHullStored}`);
check('speed: regular < angel < god', s.regular.maxSpeed < s.angel.maxSpeed && s.angel.maxSpeed < s.god.maxSpeed, `${s.regular.maxSpeed.toFixed(1)} < ${s.angel.maxSpeed.toFixed(1)} < ${s.god.maxSpeed.toFixed(1)}`);
check('turn: regular < angel < god', s.regular.turnRate < s.angel.turnRate && s.angel.turnRate < s.god.turnRate, `${s.regular.turnRate.toFixed(2)} < ${s.angel.turnRate.toFixed(2)} < ${s.god.turnRate.toFixed(2)}`);
check('cannon reload: god < angel < regular', s.god.cannonReload < s.angel.cannonReload && s.angel.cannonReload < s.regular.cannonReload, `${s.god.cannonReload} < ${s.angel.cannonReload.toFixed(3)} < ${s.regular.cannonReload}`);
check('torpedo regen: god < angel < regular', s.god.torpedoRegen < s.angel.torpedoRegen && s.angel.torpedoRegen < s.regular.torpedoRegen, `${s.god.torpedoRegen} < ${s.angel.torpedoRegen.toFixed(2)} < ${s.regular.torpedoRegen}`);
check('cannon damage: regular < angel < god', s.regular.cannonDamage < s.angel.cannonDamage && s.angel.cannonDamage < s.god.cannonDamage, `${s.regular.cannonDamage} < ${s.angel.cannonDamage.toFixed(1)} < ${s.god.cannonDamage}`);
check('torpedo damage: regular < angel < god', s.regular.torpedoDamage < s.angel.torpedoDamage && s.angel.torpedoDamage < s.god.torpedoDamage, `${s.regular.torpedoDamage} < ${s.angel.torpedoDamage.toFixed(1)} < ${s.god.torpedoDamage}`);
check('angel +2 torpedo capacity', s.angel.torpMaxStored === s.regular.torpMaxStored + 2, `${s.regular.torpMaxStored} -> ${s.angel.torpMaxStored}`);

// 2. Top speed reached under full thrust
const topSpeed = {};
for (const m of modes) {
  const { w, me } = arena(m);
  ticks(w, 60 * 8, { ...base, thrust: 1 });
  topSpeed[m] = Math.hypot(me.vx, me.vy);
}
check('sailing top speed: regular < angel < god', topSpeed.regular < topSpeed.angel && topSpeed.angel < topSpeed.god, modes.map((m) => m + ' ' + topSpeed[m].toFixed(1)).join(', '));

// 3. Torpedo fire cooldown and homing
const torp = {};
for (const m of modes) {
  const { w, me } = arena(m);
  me.torpedoCharges = 3;
  stepSim(w, { ...base, fireTorpedo: true });
  const t = w.torpedoes[w.torpedoes.length - 1];
  torp[m] = { cd: me.torpedoFireCd, homing: !!t?.homing, turn: t?.homingTurn ?? (t?.homing ? M.GOD.homingTurn : 0), dmg: t?.damage ?? 0 };
}
check('torpedo fire cooldown: god < angel < regular', torp.god.cd < torp.angel.cd && torp.angel.cd < torp.regular.cd, modes.map((m) => m + ' ' + torp[m].cd.toFixed(3)).join(', '));
check('angel torpedoes gently seek, weaker than god', torp.angel.homing && !torp.regular.homing && torp.angel.turn < torp.god.turn, `angel turn ${torp.angel.turn}, god turn ${torp.god.turn}`);
check('angel torpedo damage: regular < angel < god', torp.regular.dmg < torp.angel.dmg && torp.angel.dmg < torp.god.dmg, modes.map((m) => m + ' ' + torp[m].dmg.toFixed(1)).join(', '));

// 4. Cannon reload after a broadside + broadside damage
const cann = {};
for (const m of modes) {
  const { w, me } = arena(m);
  stepSim(w, { ...base, fireStarboard: true });
  cann[m] = { reload: Math.max(me.starReload, me.portReload), dmg: w.cannonballs[0]?.damage ?? 0 };
}
check('cannon reload after firing: god < angel < regular', cann.god.reload < cann.angel.reload && cann.angel.reload < cann.regular.reload, modes.map((m) => m + ' ' + cann[m].reload.toFixed(3)).join(', '));
check('broadside ball damage: regular < angel < god', cann.regular.dmg < cann.angel.dmg && cann.angel.dmg < cann.god.dmg, modes.map((m) => m + ' ' + cann[m].dmg.toFixed(1)).join(', '));

// 5. Damage taken from an identical torpedo hit
function hitOnce(m, dmg) {
  const { w, me } = arena(m);
  const before = me.hull;
  w.torpedoes.push({ id: 900001, ownerId: 424242, x: me.x - 60, y: me.y, vx: 390, vy: 0, angle: 0, damage: dmg, life: 3, maxLife: 3, wakePhase: 0 });
  let after = before;
  for (let i = 0; i < 30; i++) { stepSim(w, base); if (me.hull < before) { after = me.hull; break; } }
  return { before, after, taken: before - after, me, w };
}
const taken = {};
for (const m of modes) taken[m] = hitOnce(m, 40).taken;
check('damage taken: god (0) < angel < regular', taken.god === 0 && taken.angel > 0 && taken.angel < taken.regular, modes.map((m) => m + ' ' + taken[m].toFixed(1)).join(', '));
check('angel takes ~65% of regular damage', Math.abs(taken.angel / taken.regular - 0.65) < 0.06, (taken.angel / taken.regular).toFixed(3));

// 6. Regeneration
{
  const r = hitOnce('angel', 150);
  const h1 = r.me.hull;
  ticks(r.w, 60 * 2);
  const h2 = r.me.hull;
  check('angel regenerates hull after being hit', h2 > h1 + 1, `${h1.toFixed(1)} -> ${h2.toFixed(1)} of ${r.me.maxHull}`);
  ticks(r.w, 60 * 3);
  const h3 = r.me.hull;
  ticks(r.w, 60 * 1);
  const combatRate = (h2 - h1) / 2, calmRate = r.me.hull - h3;
  check('angel regen is faster out of combat', calmRate > combatRate + 0.5, `in combat ${combatRate.toFixed(1)}/s, calm ${calmRate.toFixed(1)}/s`);
  ticks(r.w, 60 * 30);
  check('angel regen caps at max hull', Math.abs(r.me.hull - r.me.maxHull) < 0.01, `${r.me.hull.toFixed(1)} of ${r.me.maxHull}`);
  const q = hitOnce('regular', 60);
  const q1 = q.me.hull;
  ticks(q.w, 60 * 5);
  check('regular ship does not regenerate (control)', q.me.hull <= q1 + 0.01, `${q1} -> ${q.me.hull}`);
}

// 7. Survivability under sustained fire
const sunk = {};
for (const m of modes) {
  const { w, me } = arena(m);
  let t = 0;
  for (let i = 0; i < 60 * 30 && me.alive; i++) {
    if (i % 12 === 0) w.torpedoes.push({ id: 910000 + i, ownerId: 424242, x: me.x - 70, y: me.y, vx: 390, vy: 0, angle: 0, damage: 40, life: 3, maxLife: 3, wakePhase: 0 });
    stepSim(w, base);
    t += DT;
  }
  sunk[m] = me.alive ? Infinity : t;
}
check('survivability: regular < angel, and angel CAN be sunk', sunk.regular < sunk.angel && Number.isFinite(sunk.angel), modes.map((m) => m + ' ' + (Number.isFinite(sunk[m]) ? sunk[m].toFixed(2) + 's' : 'never')).join(', '));
check('god mode is never sunk', sunk.god === Infinity, String(sunk.god));

// 8. Mutual exclusivity in the sim + clean reset
{
  const { w, me } = arena('angel');
  const angelHull = me.maxHull, angelTorps = me.torpedoMaxCharges;
  me.godMode = true;
  ticks(w, 2);
  check('sim: god + angel together -> angel cleared', me.angelMode === false && !me.angelApplied, `angelMode ${me.angelMode}`);
  me.godMode = false;
  ticks(w, 2);
  const { me: reg } = arena('regular');
  check('clean reset after god: regular hull and torpedoes restored', me.maxHull === reg.maxHull && me.torpedoMaxCharges === reg.torpedoMaxCharges, `maxHull ${me.maxHull} vs ${reg.maxHull}, torps ${me.torpedoMaxCharges} vs ${reg.torpedoMaxCharges}`);
  me.angelMode = true;
  ticks(w, 2);
  check('angel re-applies after god off', me.maxHull === angelHull && me.torpedoMaxCharges === angelTorps, `${me.maxHull}, ${me.torpedoMaxCharges}`);
  me.hull = me.maxHull * 0.5;
  const frac = me.hull / me.maxHull;
  me.angelMode = false;
  ticks(w, 2);
  check('/angel off restores regular max hull', me.maxHull === reg.maxHull, `${me.maxHull} vs ${reg.maxHull}`);
  check('/angel off keeps hull fraction and regular torpedo cap', Math.abs(me.hull / me.maxHull - frac) < 0.02 && me.torpedoMaxCharges === reg.torpedoMaxCharges && me.torpedoCharges <= me.torpedoMaxCharges, `frac ${frac.toFixed(2)} -> ${(me.hull / me.maxHull).toFixed(2)}`);
}

// 9. Angel gets no ICBM
{
  const { w, me } = arena('angel');
  const ok = launchNuke(w, me.id, 12345);
  check('/angel cannot launch ICBMs', ok === false, 'launchNuke -> ' + ok);
  const g = arena('god');
  const bot = createWorld('B', 3, { applyShopMeta: false }).ships.find((x) => x.isBot);
  g.w.ships.push(bot);
  check('god mode can launch ICBMs (control)', launchNuke(g.w, g.me.id, bot.id) === true);
}

// 10. Wire flags
{
  const { me } = arena('angel');
  const f = M.shipTuple(me)[28];
  check('snapshot carries SHIP_FLAG_ANGEL for angel ship', (f & M.SHIP_FLAG_ANGEL) !== 0, 'flags ' + f);
  const others = 1 | 2 | 4 | 8 | 16 | 32 | M.SHIP_FLAG_GOD | 128 | (7 << 8) | M.SHIP_FLAG_GHOST | M.SHIP_FLAG_ICBM_LOCKED | M.SHIP_FLAG_FROZEN | (1 << 21) | (1 << 22) | (31 << 23);
  check('SHIP_FLAG_ANGEL collides with no other ship flag', (M.SHIP_FLAG_ANGEL & others) === 0);
  check('INPUT_FLAG_ANGEL collides with no other input flag', (M.INPUT_FLAG_ANGEL & (1 | 2 | 4 | M.INPUT_FLAG_GOD | 16 | M.INPUT_FLAG_GHOST)) === 0);
  const { me: r } = arena('regular');
  check('regular ship has no angel flag', (M.shipTuple(r)[28] & M.SHIP_FLAG_ANGEL) === 0);
}

let pass = 0;
for (const r of results) { console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : '')); if (r.ok) pass++; }
console.log(`${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
