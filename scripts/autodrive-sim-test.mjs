// Headless sim soak for Auto Drive: no browser. Run: node scripts/autodrive-sim-test.mjs
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const out = join(mkdtempSync(join(tmpdir(), 'ad-')), 'bundle.mjs');
await build({ stdin: { contents: `
export * from './src/game/sim.ts';
export { AutoDrive } from './src/game/autodrive.ts';
export { WORLD_SIZE, DT } from './src/game/constants.ts';
`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { createWorld, stepSim, AutoDrive, WORLD_SIZE, DT } = await import(out);
const wd = (a, b) => { let d = Math.abs(a - b); return Math.min(d, WORLD_SIZE - d); };
const res = [];
for (let seed = 1; seed <= 6; seed++) {
  const world = createWorld('Auto', seed * 7919, { applyShopMeta: false });
  const me = world.ships.find((s) => s.id === world.playerId);
  me.godMode = true;
  me.friendly = seed % 2 === 0;
  // make a teammate: a human-flagged ship on our team (never a bot) to prove /friendly spares it
  let mate = null;
  if (me.friendly) {
    me.team = 1;
    mate = world.ships.find((s) => s.isBot && s.alive);
    mate.isBot = false; mate.team = 1; mate.sid = 'mate';
  }
  const ad = new AutoDrive();
  let mateHurtByMe = 0, t = 0, hits = 0, still = 0, lastX = me.x, lastY = me.y, shoreTouch = 0, recover = 0;
  const base = { thrust: 0, turn: 0, aimX: 0, aimY: 0, mouseSteer: false, firePort: false, fireStarboard: false, holdPort: false, holdStarboard: false, fireTorpedo: false, useAbility: false };
  const mateHull0 = mate ? mate.hull : 0;
  const steps = 60 * 90;
  for (let i = 0; i < steps; i++) {
    t += DT;
    const inp = ad.compute(world, base, t);
    if (ad.state === 'recover') recover++;
    const mh = mate ? mate.hull : 0;
    stepSim(world, inp);
    if (mate && mate.hull < mh && mate.lastHitBy === me.id) mateHurtByMe += mh - mate.hull;
    if (!me.alive) break;
    for (const isl of world.islands) {
      if (Math.hypot(Math.min(wd(me.x, isl.x), 9999), Math.min(wd(me.y, isl.y), 9999)) < isl.radius + me.radius * 0.86) shoreTouch++;
    }
  }
  res.push({ seed, kills: me.kills, alive: me.alive, shoreTouchTicks: shoreTouch, recoverTicks: recover, friendly: me.friendly, mateHurtByMe: mate ? Math.round(mateHurtByMe) : null, mateHullLost: mate ? Math.round(mateHull0 - mate.hull) : null, mateAlive: mate ? mate.alive : null });
}
console.table(res);
const bad = res.filter((r) => !r.alive || r.kills < 3 || (r.friendly && r.mateHurtByMe > 0));
console.log(bad.length ? 'FAIL ' + JSON.stringify(bad) : 'PASS');
process.exit(bad.length ? 1 : 0);
