
// Headless checks for the 1M ICBM Strikes pack (5 /icbm uses per purchase). Run: node scripts/icbm-shop-sim-test.mjs
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const out = join(mkdtempSync(join(tmpdir(), 'icbm-')), 'bundle.mjs');
await build({ stdin: { contents: [
  "export * from './src/game/sim.ts';",
  "export * from './src/game/cosmetics.ts';",
  "export { COSMETICS_KEY, DT } from './src/game/constants.ts';",
  "export { ICBM_PACK_COST, ICBM_PACK_USES } from './src/game/metaProgress.ts';",
  "export { HELP_COMMANDS } from './src/ui/helpModal.ts';",
].join('\n'), resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });

// localStorage mock
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
const M = await import(out);
const { createWorld, stepSim, launchNuke, loadCosmetics, saveCosmetics, buyIcbmPack, spendIcbmUse, icbmUsesLeft, buyMetaUpgrade, COSMETICS_KEY, ICBM_PACK_COST, ICBM_PACK_USES, HELP_COMMANDS } = M;
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: String(detail) });
const base = { thrust: 0, turn: 0, aimX: 0, aimY: 0, mouseSteer: false, firePort: false, fireStarboard: false, holdPort: false, holdStarboard: false, fireTorpedo: false, useAbility: false };

check('pack costs 1,000,000', ICBM_PACK_COST === 1_000_000, ICBM_PACK_COST);
check('pack gives 5 uses', ICBM_PACK_USES === 5, ICBM_PACK_USES);

// Fresh save
store.clear();
let s = loadCosmetics();
check('default save has 0 ICBM uses', s.icbmUses === 0, s.icbmUses);
check('cannot buy without coins', buyIcbmPack({ ...s, coins: 999_999 }).ok === false);

// Older save with coins and upgrades, no icbmUses field
store.clear();
const old = { v: 3, coins: 3_500_000, owned: ['hull_chart_rust', 'sails_x', 'hull_harbor_teal'], equipped: { hull: 'hull_harbor_teal', sails: null, flag: null, trail: null, figurehead: null }, upgrades: { start_hull: 3, homing_torpedoes: 2, island_dodging_torpedoes: 1 }, boosts: { double_coins: 2 }, armedBoosts: ['double_coins'] };
store.set(COSMETICS_KEY, JSON.stringify(old));
s = loadCosmetics();
check('older save loads with icbmUses 0', s.icbmUses === 0);
check('older save keeps coins', s.coins === 3_500_000, s.coins);
check('older save keeps upgrades', s.upgrades.start_hull === 3 && s.upgrades.homing_torpedoes === 2 && s.upgrades.island_dodging_torpedoes === 1, JSON.stringify(s.upgrades));
check('older save keeps boosts + cosmetics', s.boosts.double_coins === 2 && s.armedBoosts.includes('double_coins') && s.owned.includes('hull_harbor_teal') && s.equipped.hull === 'hull_harbor_teal');

// Buy once: +5, costs 1M
let r = buyIcbmPack(loadCosmetics());
check('first purchase ok', r.ok);
check('first purchase gives 5 uses', r.state.icbmUses === 5, r.state.icbmUses);
check('first purchase costs 1M', r.state.coins === 2_500_000, r.state.coins);
// Buy twice: stacks to 10
r = buyIcbmPack(loadCosmetics());
check('second purchase stacks to 10', r.ok && r.state.icbmUses === 10, r.state.icbmUses);
check('second purchase costs another 1M', r.state.coins === 1_500_000, r.state.coins);
s = loadCosmetics();
check('reload keeps 10 uses', s.icbmUses === 10, s.icbmUses);
check('reload keeps other fields', s.coins === 1_500_000 && s.upgrades.start_hull === 3 && s.upgrades.island_dodging_torpedoes === 1 && s.boosts.double_coins === 2 && s.equipped.hull === 'hull_harbor_teal');

// Buying another upgrade keeps icbmUses
r = buyMetaUpgrade(loadCosmetics(), 'start_hull');
check('buying another upgrade keeps ICBM uses', r.ok && loadCosmetics().icbmUses === 10, loadCosmetics().icbmUses);

// Spend uses
for (let i = 0; i < 10; i++) spendIcbmUse();
check('spending 10 leaves 0', icbmUsesLeft() === 0, icbmUsesLeft());
check('spending at 0 is refused', spendIcbmUse() === null && icbmUsesLeft() === 0);
check('uses persist at 0 after reload', loadCosmetics().icbmUses === 0);

// Bad values
store.set(COSMETICS_KEY, JSON.stringify({ ...old, icbmUses: -4 }));
check('negative icbmUses reads as 0', loadCosmetics().icbmUses === 0);
store.set(COSMETICS_KEY, JSON.stringify({ ...old, icbmUses: 'lots' }));
check('bad icbmUses reads as 0', loadCosmetics().icbmUses === 0);
store.set(COSMETICS_KEY, JSON.stringify({ ...old, icbmUses: 7 }));
check('saved 7 uses reload as 7', loadCosmetics().icbmUses === 7);

// Sim: launch permission
function arena() {
  const w = createWorld('Tester', 9, { applyShopMeta: false });
  const me = w.ships.find((x) => x.id === w.playerId);
  const foe = w.ships.find((x) => x.id !== w.playerId && !x.isEventGalleon);
  return { w, me, foe };
}
{
  const { w, me, foe } = arena();
  me.godMode = false; me.icbmPermit = false;
  check('sim refuses ICBM with no god mode and no permit', launchNuke(w, me.id, foe.id) === false);
  me.icbmPermit = true;
  check('sim allows ICBM with bought-use permit, no god mode', launchNuke(w, me.id, foe.id) === true);
  me.icbmLockId = foe.id;
  stepSim(w, base);
  check('permit ship lock marks target locked', foe.icbmLocked === true);
  let sunk = false;
  for (let i = 0; i < 200 && !sunk; i++) { stepSim(w, base); if (!foe.alive || foe.sinking > 0) sunk = true; }
  check('permit ICBM sinks the target', sunk);
}
{
  const { w, me, foe } = arena();
  me.godMode = true;
  check('god mode ICBM still works', launchNuke(w, me.id, foe.id) === true);
}

const help = HELP_COMMANDS.find((h) => h.label.startsWith('/icbm'));
check('/help lists /icbm with god-mode and 1M shop note', !!help && /god-mode/.test(help.desc) && /1M/.test(help.desc) && /5/.test(help.desc), help?.desc);

let fail = 0;
for (const x of results) { if (!x.ok) fail++; console.log((x.ok ? 'PASS ' : 'FAIL ') + x.name + (x.detail ? '  [' + x.detail + ']' : '')); }
console.log(results.length - fail + '/' + results.length + ' passed');
process.exit(fail ? 1 : 0);
