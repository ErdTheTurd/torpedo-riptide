// Sim test for the Kraken boss and Match Challenges.
// Run: npx esbuild scripts/kraken-challenges-sim-test.ts --bundle --platform=node --format=esm --outfile=/tmp/kraken.mjs && node /tmp/kraken.mjs

// Minimal localStorage so the Shipwright save helpers run under node.
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
} as Storage;

const { createWorld, stepSim } = await import('../src/game/sim');
const { applyShipCommand, decodeCommand, encodeCommand } = await import('../src/game/commands');
const { KRAKEN_HP, KRAKEN_RADIUS, KRAKEN_SLAM_RADIUS, KRAKEN_SLAM_WARN, KRAKEN_KILL_COINS, KRAKEN_RESPAWN, KRAKEN_KILL_SCORE } = await import('../src/game/kraken');
const { CHALLENGE_POOL, MatchChallenges, rollChallengeIds, loadNextChallengeIds, rollNextChallengeIds } = await import('../src/game/challenges');
const { grantCoins, loadCosmetics } = await import('../src/game/cosmetics');
const { WORLD_SIZE } = await import('../src/game/constants');
const { wrapDelta } = await import('../src/game/math');
const { emptyInput } = await import('../src/game/types');
const { eventTuples, krakenFromWire, krakenToWire, simEventsFromTuples } = await import('../src/net/protocol');
type World = ReturnType<typeof createWorld>;

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : ''));
  if (!ok) fails++;
};
const d = (ax: number, ay: number, bx: number, by: number) =>
  Math.hypot(wrapDelta(ax - bx, WORLD_SIZE), wrapDelta(ay - by, WORLD_SIZE));
const step = (w: World, n = 1) => {
  for (let i = 0; i < n; i++) stepSim(w, emptyInput());
};
function islandGap(w: World, x: number, y: number): number {
  let worst = Infinity;
  for (const isl of w.islands) worst = Math.min(worst, d(x, y, isl.x, isl.y) - isl.radius);
  return worst;
}
/** A quiet arena: just the player (steady, unhurt) so only the Kraken acts. */
function lone(seed: number, god = true): { w: World; me: World['ships'][number] } {
  const w = createWorld('Captain', seed, { applyShopMeta: false });
  const me = w.ships.find((s) => s.id === w.playerId)!;
  w.ships = [me];
  me.invuln = 0;
  me.godMode = god;
  return { w, me };
}
const cannonAt = (w: World, ownerId: number, x: number, y: number, damage = 16, charged = false) =>
  w.cannonballs.push({ id: w.nextId++, ownerId, x, y, vx: 0, vy: 0, z: 30, vz: 0, damage, life: 2, maxLife: 2, chainShot: false, charged });
const torpAt = (w: World, ownerId: number, x: number, y: number, damage = 56) =>
  w.torpedoes.push({ id: w.nextId++, ownerId, x, y, vx: 0, vy: 0, angle: 0, damage, life: 2, maxLife: 2, wakePhase: 0 });

// 1. Timed surfacing, clear of islands, with a banner and an event.
for (const seed of [11, 23, 57]) {
  const { w, me } = lone(seed);
  const bots = createWorld('x', seed, { applyShopMeta: false }).ships.filter((s) => s.isBot);
  w.ships.push(...bots);
  let at = -1;
  let rose = false;
  for (let i = 0; i < 90 * 60 && !w.kraken; i++) {
    step(w);
    if (w.kraken) {
      at = w.time;
      rose = w.events.some((e) => e.type === 'kraken_rise');
    }
  }
  const k = w.kraken;
  check('seed ' + seed + ': Kraken surfaces by itself 48-62s in', !!k && at >= 47.5 && at <= 62, 'at ' + at.toFixed(1) + 's');
  if (k) {
    const gap = islandGap(w, k.x, k.y);
    check('seed ' + seed + ': spawn is clear of islands', gap >= KRAKEN_RADIUS + 150, 'gap ' + gap.toFixed(0));
    check('seed ' + seed + ': banner and rise event fired', rose && w.callouts.some((c) => c.title.includes('Kraken rises from the deep')));
    check('seed ' + seed + ': starts rising with full hull', k.state === 0 && k.hp === KRAKEN_HP && KRAKEN_HP >= 800 && KRAKEN_HP <= 1000);
  }
  void me;
}

// 2. /kraken summon, haul, and dismiss.
{
  const { w, me } = lone(31);
  me.angle = 0.7;
  const on = applyShipCommand(w, me.id, { k: 'kraken', on: true });
  const k = w.kraken!;
  const ahead = Math.hypot(wrapDelta(k.x - me.x, WORLD_SIZE), wrapDelta(k.y - me.y, WORLD_SIZE));
  check('/kraken summons it near the caller', on.ok && !!k && ahead > 300 && ahead < 900, 'dist ' + ahead.toFixed(0));
  check('/kraken spawn is clear of islands', islandGap(w, k.x, k.y) >= KRAKEN_RADIUS + 150);
  const again = applyShipCommand(w, me.id, { k: 'kraken', on: true });
  check('/kraken again hauls the same Kraken (no duplicate)', again.ok && w.kraken === k);
  const off = applyShipCommand(w, me.id, { k: 'kraken', on: false });
  check('/kraken off dismisses it', off.ok && !w.kraken);
  const none = applyShipCommand(w, me.id, { k: 'kraken', on: false });
  check('/kraken off with none afloat says so', !none.ok);
  check('wire: kr:1 and kr:0 round trip', encodeCommand({ k: 'kraken', on: true }) === 'kr:1' && decodeCommand('kr:0')?.k === 'kraken' && (decodeCommand('kr:0') as { on: boolean }).on === false);
}

// 3. Damage from cannon, torpedo and ICBM (and none while it rises).
{
  const { w, me } = lone(41);
  applyShipCommand(w, me.id, { k: 'kraken', on: true });
  const k = w.kraken!;
  cannonAt(w, me.id, k.x, k.y);
  step(w);
  check('rising Kraken shrugs off cannon fire', k.hp === KRAKEN_HP && w.cannonballs.length === 0);
  k.state = 1;
  cannonAt(w, me.id, k.x + 20, k.y);
  step(w);
  check('cannonball hurts the Kraken', k.hp === KRAKEN_HP - 16, 'hp ' + k.hp);
  check('cannon hit emits kraken_hit with damage', w.events.some((e) => e.type === 'kraken_hit' && e.value === 16 && e.attackerId === me.id));
  torpAt(w, me.id, k.x, k.y - 40);
  step(w);
  check('torpedo hurts the Kraken', k.hp === KRAKEN_HP - 16 - 56, 'hp ' + k.hp);
  const before = k.hp;
  const target = createWorld('t', 5, { applyShopMeta: false }).ships.find((s) => s.isBot)!;
  target.x = k.x + 200;
  target.y = k.y;
  target.godMode = true;
  w.ships.push(target);
  w.nukes = [{ id: w.nextId++, ownerId: me.id, targetId: target.id, timer: 0.001, x: target.x, y: target.y }];
  step(w, 2);
  check('ICBM blast near the Kraken batters it', k.hp <= before - 290, 'hp ' + k.hp);
}

// 4. Tentacle slam: telegraph first, then the hit.
{
  const { w, me } = lone(52, false);
  applyShipCommand(w, me.id, { k: 'kraken', on: true });
  const k = w.kraken!;
  k.state = 1;
  k.atkTimer = 0;
  k.inkTimer = 999;
  me.x = k.x + 260;
  me.y = k.y;
  me.vx = 0;
  me.vy = 0;
  const hull0 = me.hull;
  step(w, 2);
  const sl = k.slams[0];
  check('Kraken telegraphs a slam on a close ship', !!sl && !sl.struck);
  if (sl) check('ripple lands on the ship', d(sl.x, sl.y, me.x, me.y) < KRAKEN_SLAM_RADIUS * 0.6, 'off ' + d(sl.x, sl.y, me.x, me.y).toFixed(0));
  step(w, Math.floor(KRAKEN_SLAM_WARN * 60) - 12);
  check('no damage during the warning', me.hull === hull0 && !w.events.some((e) => e.type === 'kraken_slam'));
  let slammed = false;
  for (let i = 0; i < 40; i++) {
    step(w);
    if (w.events.some((e) => e.type === 'kraken_slam')) slammed = true;
  }
  check('slam strikes and hurts the ship', slammed && me.hull < hull0, 'hull ' + hull0 + ' -> ' + me.hull);
}

// 5. /ghost ships are ignored.
{
  const { w, me } = lone(53, false);
  me.ghost = true;
  applyShipCommand(w, me.id, { k: 'kraken', on: true });
  const k = w.kraken!;
  k.state = 1;
  k.atkTimer = 0;
  k.inkTimer = 0;
  me.x = k.x + 200;
  me.y = k.y;
  me.vx = 0;
  me.vy = 0;
  const hull0 = me.hull;
  step(w, 300);
  check('ghost ship draws no slam, pull or damage', k.slams.length === 0 && k.pull === 0 && me.hull === hull0 && Math.abs(me.x - (k.x + 200)) < 30);
}

// 6. Ink whirlpool pull drags a normal ship in.
{
  const { w, me } = lone(54, true);
  applyShipCommand(w, me.id, { k: 'kraken', on: true });
  const k = w.kraken!;
  k.state = 1;
  k.atkTimer = 999;
  k.inkTimer = 0;
  me.x = k.x + 330;
  me.y = k.y;
  me.vx = 0;
  me.vy = 0;
  const d0 = d(me.x, me.y, k.x, k.y);
  step(w, 100);
  const d1 = d(me.x, me.y, k.x, k.y);
  check('ink whirlpool pulls ships toward the mantle', k.pull > 0 && d1 < d0 - 15, d0.toFixed(0) + ' -> ' + d1.toFixed(0));
}

// 7. Death: loot burst, score, event, respawn timer, sink-away.
{
  const { w, me } = lone(61);
  applyShipCommand(w, me.id, { k: 'kraken', on: true });
  const k = w.kraken!;
  k.state = 1;
  k.hp = 5;
  const loot0 = w.loot.filter((l) => l.alive).length;
  const score0 = me.score;
  const sunk0 = w.stats.shipsSunk;
  cannonAt(w, me.id, k.x, k.y);
  step(w);
  const die = w.events.find((e) => e.type === 'kraken_die');
  check('killing blow sinks the Kraken and fires kraken_die for the killer', k.state === 2 && !!die && die.value === 1 && die.attackerId === me.id);
  check('hoard of gold spills', w.loot.filter((l) => l.alive).length - loot0 >= 28, 'loot +' + (w.loot.filter((l) => l.alive).length - loot0));
  check('killer earns the score bonus and the sink', me.score - score0 >= KRAKEN_KILL_SCORE && w.stats.shipsSunk === sunk0 + 1, '+' + (me.score - score0));
  check('respawn timer is armed', w.krakenTimer === KRAKEN_RESPAWN);
  step(w, 150);
  check('it slips under after the sinking animation', !w.kraken);
  w.krakenTimer = 0.05;
  step(w, 6);
  check('timed respawn brings it back', !!w.kraken && w.kraken.state === 0);
  const coins0 = loadCosmetics().coins;
  grantCoins(loadCosmetics(), KRAKEN_KILL_COINS);
  check('kill bounty is 500 Shipwright coins', KRAKEN_KILL_COINS === 500 && loadCosmetics().coins === coins0 + 500);
}

// 8. Weapon codes on sink events.
{
  const { w, me } = lone(71);
  const bots = createWorld('x', 71, { applyShopMeta: false }).ships.filter((s) => s.isBot);
  const a = bots[0]!;
  const b = bots[1]!;
  w.ships.push(a, b);
  w.kraken = null;
  w.krakenTimer = undefined;
  const clear = (x0: number, y0: number) => {
    for (let r = 0; r < 40; r++) {
      const x = x0 + Math.cos(r * 2.4) * r * 60;
      const y = y0 + Math.sin(r * 2.4) * r * 60;
      if (islandGap(w, x, y) > 160) return { x, y };
    }
    return { x: x0, y: y0 };
  };
  const pa = clear(me.x + 600, me.y + 600);
  const pb = clear(me.x - 600, me.y - 600);
  a.x = pa.x;
  a.y = pa.y;
  a.hull = 1;
  a.invuln = 0;
  a.vx = a.vy = 0;
  b.x = pb.x;
  b.y = pb.y;
  b.hull = 1;
  b.invuln = 0;
  b.vx = b.vy = 0;
  cannonAt(w, me.id, a.x, a.y);
  step(w);
  const s1 = w.events.find((e) => e.type === 'sink' && e.shipId === a.id);
  check('broadside kill reports weapon 1', s1?.value === 1 && s1.attackerId === me.id);
  torpAt(w, me.id, b.x, b.y);
  step(w);
  const s2 = w.events.find((e) => e.type === 'sink' && e.shipId === b.id);
  check('torpedo kill reports weapon 2', s2?.value === 2 && s2.attackerId === me.id);
}

// 9. Match Challenges.
{
  let distinct = true;
  let krakenOk = true;
  for (let i = 0; i < 400; i++) {
    const ids = rollChallengeIds();
    if (ids.length !== 3 || new Set(ids).size !== 3) distinct = false;
    if (ids.filter((id) => id.startsWith('kraken')).length > 1) krakenOk = false;
  }
  check('each roll is 3 distinct challenges (at most one about the Kraken)', distinct && krakenOk && CHALLENGE_POOL.length >= 8);
  const first = loadNextChallengeIds();
  check('next set persists until rolled again', JSON.stringify(first) === JSON.stringify(loadNextChallengeIds()) && JSON.stringify(rollNextChallengeIds()).length > 0);

  const { w, me } = lone(81);
  const ids = ['torp3', 'broad4', 'loot12'];
  const m = new MatchChallenges(ids);
  const done: string[] = [];
  const coins0 = loadCosmetics().coins;
  m.onComplete = (c) => {
    done.push(c.def.id);
    grantCoins(loadCosmetics(), c.def.coins);
  };
  const feed = (events: typeof w.events, dt = 1 / 60) => {
    w.events = events;
    m.update(w, dt);
  };
  feed([{ type: 'sink', x: 0, y: 0, shipId: 900, attackerId: me.id, value: 2 }]);
  feed([{ type: 'sink', x: 0, y: 0, shipId: 901, attackerId: me.id + 99, value: 2 }]);
  feed([{ type: 'sink', x: 0, y: 0, shipId: 902, attackerId: me.id, value: 2 }, { type: 'sink', x: 0, y: 0, shipId: 903, attackerId: me.id, value: 1 }]);
  check('torpedo progress counts only your torpedo kills', m.list[0]!.progress === 2 && m.list[1]!.progress === 1);
  feed([{ type: 'sink', x: 0, y: 0, shipId: 904, attackerId: me.id, value: 2 }]);
  check('torpedo challenge completes once at 3', done.join() === 'torp3' && m.list[0]!.done);
  feed([{ type: 'sink', x: 0, y: 0, shipId: 905, attackerId: me.id, value: 2 }]);
  check('a completed challenge never pays twice', done.filter((x) => x === 'torp3').length === 1 && m.coinsEarned === 250);
  for (let i = 0; i < 3; i++) feed([{ type: 'sink', x: 0, y: 0, shipId: 910 + i, attackerId: me.id, value: 1 }]);
  check('broadside challenge completes at 4', m.list[1]!.done && done.includes('broad4'));
  const loots = Array.from({ length: 12 }, () => ({ type: 'loot' as const, x: 0, y: 0, shipId: me.id, value: 10 }));
  feed(loots.slice(0, 11));
  feed([...loots.slice(0, 1), { type: 'loot', x: 0, y: 0, shipId: me.id + 5, value: 10 }]);
  check('loot counts your pickups, not other ships', m.list[2]!.progress === 12 && m.list[2]!.done && done.length === 3);
  check('all three paid into the Shipwright', m.coinsEarned === 600 && loadCosmetics().coins === coins0 + 600, String(loadCosmetics().coins - coins0));

  const m2 = new MatchChallenges(['bounty25', 'streak3', 'krakenHurt']);
  const done2: string[] = [];
  m2.onComplete = (c) => done2.push(c.def.id);
  me.isBounty = true;
  w.events = [];
  for (let i = 0; i < 24 * 60; i++) m2.update(w, 1 / 60);
  check('bounty hold time accumulates', !m2.list[0]!.done && m2.list[0]!.progress > 23.5);
  for (let i = 0; i < 90; i++) m2.update(w, 1 / 60);
  check('bounty challenge completes after 25s held', m2.list[0]!.done);
  me.isBounty = false;
  const t0 = m2.list[0]!.progress;
  for (let i = 0; i < 120; i++) m2.update(w, 1 / 60);
  check('bounty time stops when you lose it', m2.list[0]!.progress === t0);
  me.bestStreak = 2;
  m2.update(w, 1 / 60);
  check('streak below 3 does not count', !m2.list[1]!.done);
  me.bestStreak = 3;
  m2.update(w, 1 / 60);
  check('3-kill streak completes', m2.list[1]!.done);
  w.events = [{ type: 'kraken_hit', x: 0, y: 0, attackerId: me.id, value: 120 }];
  m2.update(w, 1 / 60);
  w.events = [{ type: 'kraken_hit', x: 0, y: 0, attackerId: me.id + 3, value: 500 }, { type: 'kraken_hit', x: 0, y: 0, attackerId: me.id, value: 90 }];
  m2.update(w, 1 / 60);
  check('Kraken damage adds up, ignoring other sailors', m2.list[2]!.progress === 200 && m2.list[2]!.done, String(m2.list[2]!.progress));
  const m3 = new MatchChallenges(['krakenSink']);
  w.events = [{ type: 'kraken_die', x: 0, y: 0, attackerId: me.id + 1, value: 1 }];
  m3.update(w, 1 / 60);
  const notYet = !m3.list[0]!.done;
  w.events = [{ type: 'kraken_die', x: 0, y: 0, attackerId: me.id, value: 0 }];
  m3.update(w, 1 / 60);
  const dismissOnly = !m3.list[0]!.done;
  w.events = [{ type: 'kraken_die', x: 0, y: 0, attackerId: me.id, value: 1 }];
  m3.update(w, 1 / 60);
  check('Sink the Kraken needs your killing blow (not a dismissal)', notYet && dismissOnly && m3.list[0]!.done);
}

// 10. Wire format.
{
  const { w, me } = lone(91);
  applyShipCommand(w, me.id, { k: 'kraken', on: true });
  const k = w.kraken!;
  k.state = 1;
  k.slams.push({ id: 7, x: 120.5, y: -80.25, t: 0.43, struck: false });
  const wire = krakenToWire(k);
  const back = krakenFromWire(wire, null, () => 42)!;
  check('Kraken snapshot round trip', Math.abs(back.x - k.x) < 0.1 && back.hp === Math.round(k.hp) && back.state === 1 && back.slams.length === 1 && Math.abs(back.slams[0]!.t - 0.43) < 0.01);
  check('malformed Kraken snapshots are ignored', krakenFromWire([1, 2], null, () => 1) === null && krakenFromWire(undefined, null, () => 1) === null && krakenFromWire(['a', 2, 3, 4, 5, 6, 7] as unknown as number[], null, () => 1) === null);
  const evs = simEventsFromTuples(eventTuples([{ type: 'kraken_hit', x: 5, y: 6, attackerId: 3, value: 42 }, { type: 'kraken_die', x: 1, y: 2, attackerId: 3, value: 1 }, { type: 'kraken_slam', x: 9, y: 9 }]));
  check('Kraken events survive the wire with damage and kill flags', evs[0]?.type === 'kraken_hit' && evs[0].value === 42 && evs[1]?.type === 'kraken_die' && evs[1].value === 1 && evs[2]?.type === 'kraken_slam');
}

console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILED');
if (fails) process.exit(1);
