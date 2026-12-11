// Direct sim test for /tp, /magnet, /freeze, /fleet, /weather whirlpool and /cannon.
// Run: npx esbuild scripts/more-cmds-sim-test.ts --bundle --platform=node --format=esm --outfile=/tmp/mc.mjs && node /tmp/mc.mjs
import { createWorld, stepSim } from '../src/game/sim';
import { applyShipCommand, decodeCommand, encodeCommand, MAGNET_RANGE } from '../src/game/commands';
import { emptyInput } from '../src/game/types';
import { WORLD_SIZE } from '../src/game/constants';
import { wrapDelta } from '../src/game/math';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : ''));
  if (!ok) fails++;
};
const d = (ax: number, ay: number, bx: number, by: number) => Math.hypot(wrapDelta(ax - bx, WORLD_SIZE), wrapDelta(ay - by, WORLD_SIZE));

// /magnet
{
  const w = createWorld('T', 7, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  me.invuln = 999;
  w.loot.forEach((l) => (l.alive = false));
  w.loot.push({ id: 99991, x: me.x + 300, y: me.y, kind: 'gold', value: 10, bob: 0, alive: true });
  const before = me.lootCollected;
  applyShipCommand(w, me.id, { k: 'magnet', on: true });
  let got = false;
  for (let i = 0; i < 120 && !got; i++) {
    stepSim(w, emptyInput());
    got = me.lootCollected > before;
  }
  check('/magnet pulls loot from 300u into the hull', got && me.cmdMagnet === true, 'range=' + MAGNET_RANGE);
}
// /freeze
{
  const w = createWorld('T', 11, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  const res = applyShipCommand(w, me.id, { k: 'freeze' });
  const bots = w.ships.filter((s) => s.isBot && s.alive);
  const start = new Map(bots.map((b) => [b.id, { x: b.x, y: b.y, fired: 0 }]));
  for (let i = 0; i < 60; i++) stepSim(w, emptyInput());
  const pos = new Map(bots.map((b) => [b.id, { x: b.x, y: b.y }]));
  let shots = 0;
  for (let i = 0; i < 480; i++) {
    stepSim(w, emptyInput());
    shots += w.events.filter((e) => (e.type === 'cannon_fire' || e.type === 'torpedo_fire') && bots.some((b) => b.id === e.shipId)).length;
  }
  let maxMove = 0;
  for (const b of bots) {
    const p = pos.get(b.id)!;
    if (b.alive) maxMove = Math.max(maxMove, d(b.x, b.y, p.x, p.y));
  }
  check('/freeze halts all bots (no fire, <15u drift over 8s)', res.message === 'Froze enemies for 10s' && shots === 0 && maxMove < 15, 'shots=' + shots + ' drift=' + maxMove.toFixed(1));
  check('/freeze never freezes the caster', !(me.freezeTimer ?? 0));
  for (let i = 0; i < 120; i++) stepSim(w, emptyInput());
  check('/freeze wears off after 10s', bots.every((b) => !(b.freezeTimer ?? 0)));
  void start;
}
// /fleet + /cannon 16
{
  const w = createWorld('T', 13, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  applyShipCommand(w, me.id, { k: 'fleet', on: true });
  applyShipCommand(w, me.id, { k: 'cannon', n: 16 });
  for (let i = 0; i < 30; i++) stepSim(w, emptyInput());
  const esc = (w.escorts ?? []).filter((e) => e.ownerId === me.id);
  check('/fleet spawns 3 escorts in formation', esc.length === 3 && esc.every((e) => d(e.x, e.y, me.x, me.y) < me.radius * 5), 'n=' + esc.length);
  w.cannonballs = [];
  me.portReload = 0;
  stepSim(w, { ...emptyInput(), firePort: true });
  const mine = w.cannonballs.filter((b) => b.ownerId === me.id);
  check('/cannon 16 + /fleet: 16 + 3x3 escort balls on one broadside', mine.length === 16 + 9, 'balls=' + mine.length);
  applyShipCommand(w, me.id, { k: 'fleet', on: false });
  stepSim(w, emptyInput());
  check('/fleet off dismisses escorts', (w.escorts ?? []).filter((e) => e.ownerId === me.id).length === 0);
  applyShipCommand(w, me.id, { k: 'cannon', n: 0 });
  check('/cannon reset', me.cannonOverride === undefined);
}
// /weather whirlpool
{
  const w = createWorld('T', 17, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  applyShipCommand(w, me.id, { k: 'weather', kind: 'whirlpool' });
  const pools = w.whirlpools ?? [];
  check('/weather whirlpool spawns 2-3 whirlpools', pools.length >= 2 && pools.length <= 3, 'n=' + pools.length);
  const wp = pools[0]!;
  me.freezeTimer = 0;
  me.x = wp.x + wp.radius * 0.5;
  me.y = wp.y;
  me.vx = 0;
  me.vy = 0;
  const bx = me.x, by = me.y;
  stepSim(w, emptyInput());
  // tangential is perpendicular to radial (x axis) -> mostly y velocity
  check('whirlpool applies tangential force', Math.abs(me.vy) > Math.abs(me.vx) * 0.8 && Math.abs(me.vy) > 1, 'v=(' + me.vx.toFixed(2) + ',' + me.vy.toFixed(2) + ')');
  void bx; void by;
  // cannonball curve
  w.cannonballs = [{ id: 1, ownerId: -5, x: wp.x - wp.radius * 0.5, y: wp.y + 5, vx: 0, vy: 300, z: 50, vz: 0, damage: 0, life: 2, maxLife: 2, chainShot: false, charged: false }];
  stepSim(w, emptyInput());
  const b = w.cannonballs.find((c) => c.id === 1);
  check('whirlpool curves cannonballs', !!b && Math.abs(b.vx) > 1, b ? 'vx=' + b.vx.toFixed(2) : 'gone');
  applyShipCommand(w, me.id, { k: 'weather', kind: 'storm' });
  for (let i = 0; i < 240; i++) stepSim(w, emptyInput());
  check('/weather storm strengthens wind, clears whirlpools', w.wind.strength > 1.4 && (w.whirlpools ?? []).length === 0, 'wind=' + w.wind.strength.toFixed(2));
}
// /tp
{
  const w = createWorld('T', 19, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  let worst = Infinity;
  for (const isl of w.islands) {
    applyShipCommand(w, me.id, { k: 'tp', x: isl.x, y: isl.y });
    for (const i2 of w.islands) worst = Math.min(worst, d(me.x, me.y, i2.x, i2.y) - i2.radius - me.radius * 0.85);
  }
  check('/tp onto every island centre lands in open water', worst > 0, 'min clearance=' + worst.toFixed(1));
  applyShipCommand(w, me.id, { k: 'tp', x: 100, y: -200 });
  check('/tp to open water lands there', d(me.x, me.y, 100, -200) < 1 || w.islands.some((i) => d(100, -200, i.x, i.y) < i.radius * 1.3 + 50));
  const enc = encodeCommand({ k: 'tp', x: 12.4, y: -99 });
  const dec = decodeCommand(enc);
  check('wire encode/decode round trip', enc === 'tp:12,-99' && dec?.k === 'tp' && decodeCommand('cn:99') === null && decodeCommand('zz') === null);
}
console.log(fails ? fails + ' FAILED' : 'ALL PASS');
