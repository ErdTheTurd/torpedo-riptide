// Persistence tests for coins/upgrades save (src/game/cosmetics.ts).
// Usage: node scripts/persist-progress-test.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = join(mkdtempSync(join(tmpdir(), 'tr-persist-')), 'cosmetics.bundle.mjs');
execFileSync('npx', ['esbuild', 'src/game/cosmetics.ts', '--bundle', '--format=esm', '--outfile=' + out, '--log-level=warning'], { stdio: 'inherit' });

const mem = new Map();
let throwOnWrite = false;
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { if (throwOnWrite) throw new Error('QuotaExceeded'); mem.set(k, String(v)); },
  removeItem: (k) => { mem.delete(k); },
};
const C = await import(out);
const KEY = 'tr_cosmetics_v1', BAK = 'tr_cosmetics_v1_bak';
let pass = 0, fail = 0;
const check = (name, cond, info) => { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, JSON.stringify(info)); } };
const reset = () => mem.clear();
const get = (k = KEY) => JSON.parse(mem.get(k) ?? 'null');

reset();
mem.set(KEY, JSON.stringify({ v: 2, coins: 4321, owned: ['hull_harbor_teal', 'sail_plain_cream'], equipped: { hull: 'hull_harbor_teal' } }));
let s = C.loadCosmetics();
check('v2 legacy keeps coins + owned', s.coins === 4321 && s.owned.includes('hull_harbor_teal') && s.equipped.hull === 'hull_harbor_teal', s);

reset();
mem.set(KEY, JSON.stringify({ v: 1, coins: 1000, owned: ['sail_plain_cream', 'flag_rust_pennant'], equipped: {} }));
s = C.loadCosmetics();
check('v1 legacy keeps coins + one-time refund', s.coins === 1095, s);
s = C.loadCosmetics();
check('v1 refund not repeated', s.coins === 1095, s);

reset();
mem.set(KEY, JSON.stringify({ v: 3, coins: 250000000, owned: ['hull_harbor_teal'], equipped: { hull: 'hull_harbor_teal' }, upgrades: { start_hull: 3, homing_torpedoes: 5 }, boosts: { double_coins: 1 }, armedBoosts: [] }));
s = C.loadCosmetics();
check('v3 missing island_dodging key keeps coins/upgrades', s.coins === 250000000 && s.upgrades.start_hull === 3 && s.upgrades.homing_torpedoes === 5 && s.upgrades.island_dodging_torpedoes === 0, s);

reset();
mem.set(KEY, JSON.stringify({ coins: 777777, owned: ['hull_harbor_teal'], upgrades: { faster_sail: 2 } }));
s = C.loadCosmetics();
check('missing version keeps coins/upgrades', s.coins === 777777 && s.upgrades.faster_sail === 2, s);

reset();
mem.set(KEY, JSON.stringify({ v: 3, coins: '888888', owned: [] }));
s = C.loadCosmetics();
check('numeric-string coins kept', s.coins === 888888, s);

reset();
mem.set(KEY, JSON.stringify({ v: 4, coins: 123456789, owned: ['hull_harbor_teal', 'hull_future_kraken'], equipped: { hull: 'hull_future_kraken' }, upgrades: { start_hull: 2, island_dodging_torpedoes: 1, kraken_call: 3 }, boosts: {}, armedBoosts: [], futureThing: { a: 1 } }));
s = C.loadCosmetics();
check('future v4 loads coins', s.coins === 123456789, s);
check('future unknown upgrade key kept', s.upgrades.kraken_call === 3 && s.upgrades.island_dodging_torpedoes === 1, s.upgrades);
check('future unknown cosmetic kept + equipped', s.owned.includes('hull_future_kraken') && s.equipped.hull === 'hull_future_kraken', s);
check('future unknown top-level key kept', JSON.stringify(s.futureThing) === '{"a":1}', s);
C.grantCoins(s, 10);
let st = get();
check('after write: future keys still stored, version not downgraded', st.upgrades.kraken_call === 3 && st.owned.includes('hull_future_kraken') && st.futureThing?.a === 1 && st.v === 4 && st.coins === 123456799, st);
C.consumeArmedBoosts(C.loadCosmetics());
check('match start does not wipe future save', get().coins === 123456799, get());

for (const big of [200_000_000, 999_999_999_999]) {
  reset();
  mem.set(KEY, JSON.stringify({ v: 3, coins: big, owned: [], upgrades: { island_dodging_torpedoes: 1 } }));
  s = C.loadCosmetics();
  check('large coins load ' + big, s.coins === big, s);
  C.saveCosmetics(s);
  check('large coins survive save/reload ' + big, C.loadCosmetics().coins === big, get());
}
reset();
s = C.loadCosmetics();
s = C.grantCoins(s, 999_999_999_999);
check('/give coins up to 999B stored', C.loadCosmetics().coins === 999_999_999_999, get());

reset();
mem.set(KEY, JSON.stringify({ v: 3, coins: 5000, owned: ['hull_harbor_teal'], upgrades: { start_hull: 1 } }));
C.loadCosmetics();
check('backup mirror written on load', get(BAK)?.coins === 5000, get(BAK));
mem.delete(KEY);
s = C.loadCosmetics();
check('primary missing -> recover from backup', s.coins === 5000 && get()?.coins === 5000, { s, p: get() });
mem.set(KEY, '{"v":3,"coins":50');
s = C.loadCosmetics();
check('primary corrupt -> recover from backup', s.coins === 5000 && get()?.coins === 5000, { s, p: mem.get(KEY) });

reset();
s = C.loadCosmetics();
check('fresh player gets default, no write', s.coins === 0 && !mem.has(KEY), [...mem.keys()]);

reset();
mem.set(KEY, 'garbage');
s = C.loadCosmetics();
check('unreadable primary not overwritten by load', s.coins === 0 && mem.get(KEY) === 'garbage', mem.get(KEY));

reset();
mem.set(KEY, JSON.stringify({ v: 3, coins: 900, owned: [] }));
mem.set(BAK, JSON.stringify({ v: 3, coins: 100, owned: [], rev: 7 }));
s = C.loadCosmetics();
check('readable primary beats older backup', s.coins === 900, s);

reset();
mem.set(KEY, JSON.stringify({ v: 3, coins: 100, owned: [], upgrades: {} }));
const tabA = C.loadCosmetics();
let tabB = C.loadCosmetics();
tabB = C.grantCoins(tabB, 500_000_000);
const buy = C.buyMetaUpgrade(tabB, 'island_dodging_torpedoes');
check('tab B bought island dodge', buy.ok, buy);
C.saveCosmetics({ ...tabA });
let now = get();
check('stale tab A save keeps tab B coins', now.coins === 400_000_100, now);
check('stale tab A save keeps tab B upgrade', now.upgrades.island_dodging_torpedoes === 1, now);
C.grantCoins({ ...tabA }, 50);
now = get();
check('stale tab A match-end award adds to latest coins', now.coins === 400_000_150 && now.upgrades.island_dodging_torpedoes === 1, now);
const staleBuy = C.buyMetaUpgrade({ ...tabA }, 'start_hull');
now = get();
check('stale tab A purchase charges latest purse', staleBuy.ok && now.coins === 400_000_070 && now.upgrades.start_hull === 1 && now.upgrades.island_dodging_torpedoes === 1, now);

reset();
throwOnWrite = true;
let m = C.loadCosmetics();
m = { ...m, coins: 1234 };
m = C.grantCoins(m, 10);
check('storage write blocked keeps in-memory coins', m.coins === 1244, m);
throwOnWrite = false;

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
