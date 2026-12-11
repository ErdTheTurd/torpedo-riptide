
// Browser checks: 1M ICBM Strikes pack in the Shipwright, /icbm with bought uses and no /god-mode.
// Run: CHROME_PATH=/opt/google/chrome/chrome node scripts/icbm-shop-browser-test.mjs <dist-dir> <port> [shots-dir]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const dir = process.argv[2] ?? 'dist';
const port = Number(process.argv[3] ?? 4823);
const shots = process.argv[4] ?? 'artifacts';
mkdirSync(shots, { recursive: true });
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--outDir', dir], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((res) => srv.stdout.on('data', (d) => { if (String(d).includes(String(port))) res(); }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const report = [];
const ok = (name, pass, detail = '') => { report.push({ name, ok: !!pass, detail: String(detail) }); };
const KEY = 'tr_cosmetics_v1';

async function run(label, viewport, mobile) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript((k) => {
    localStorage.setItem('tr_tut_done_v1', '1');
    if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ v: 3, coins: 2500000, owned: ['hull_chart_rust', 'hull_harbor_teal'], equipped: { hull: 'hull_harbor_teal', sails: null, flag: null, trail: null, figurehead: null }, upgrades: { start_hull: 2, homing_torpedoes: 1 }, boosts: { extra_life: 1 }, armedBoosts: [] }));
  }, KEY);
  await page.goto('http://127.0.0.1:' + port + '/torpedo-riptide/');
  await page.waitForFunction(() => !!window.__TR);
  await sleep(500);
  const save = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  const toast = async () => page.evaluate(() => [...document.querySelectorAll('.quality-toast')].map((e) => e.textContent).join('|'));
  const cmd = async (text) => { await page.keyboard.press('/'); await sleep(120); await page.keyboard.type(text.replace(/^\//, '')); await page.keyboard.press('Enter'); await sleep(250); };
  const chartOpen = () => page.evaluate(() => { const el = document.querySelector('.icbm-overlay:not(.tp-overlay)'); return !!el && !el.classList.contains('hidden'); });
  const tap = async (sel) => { const l = page.locator(sel).first(); if (mobile) await l.tap(); else await l.click(); await sleep(200); };

  // --- Shop ---
  await tap('#btn-shipwright');
  await tap('.shop-tab[data-tab="upgrades"]');
  const row = page.locator('.shop-row[data-id="icbm_strikes"]');
  ok(label + ' ICBM Strikes row in Upgrades', (await row.count()) === 1);
  await row.scrollIntoViewIfNeeded();
  const rowText = await row.innerText();
  ok(label + ' row shows 0 left and 1M', /0 left/.test(rowText) && /1M/.test(rowText), rowText.replace(/\n/g, ' / '));
  const layout = await page.evaluate(() => {
    const r = document.querySelector('.shop-row[data-id="icbm_strikes"]').getBoundingClientRect();
    const list = document.querySelector('.shop-list').getBoundingClientRect();
    const badge = document.querySelector('.shop-row[data-id="icbm_strikes"] .shop-row-badge').getBoundingClientRect();
    const text = document.querySelector('.shop-row[data-id="icbm_strikes"] .shop-row-text').getBoundingClientRect();
    return { inView: r.left >= -1 && r.right <= innerWidth + 1, overlap: text.right > badge.left + 1, listOverflow: list.right > innerWidth + 1, docOverflow: document.documentElement.scrollWidth > innerWidth + 1 };
  });
  ok(label + ' row fits without overlap/clipping', layout.inView && !layout.overlap && !layout.listOverflow && !layout.docOverflow, JSON.stringify(layout));
  await tap('.shop-row[data-id="icbm_strikes"]');
  const detail = await page.locator('.shop-detail').innerText();
  ok(label + ' detail shows +5 uses per purchase', /\+5 uses per purchase/.test(detail) && /0 uses left/.test(detail), detail.replace(/\n/g, ' / '));
  await page.screenshot({ path: shots + '/icbm-shop-' + label + '.png' });
  await tap('#shop-buy');
  let s = await save();
  ok(label + ' buy 1: 5 uses, coins 2.5M -> 1.5M', s.icbmUses === 5 && s.coins === 1500000, JSON.stringify({ u: s.icbmUses, c: s.coins }));
  await tap('#shop-buy');
  s = await save();
  ok(label + ' buy 2: stacks to 10 uses, coins 500K', s.icbmUses === 10 && s.coins === 500000, JSON.stringify({ u: s.icbmUses, c: s.coins }));
  const rowText2 = await row.innerText();
  ok(label + ' row shows 10 left', /10 left/.test(rowText2), rowText2.replace(/\n/g, ' / '));
  ok(label + ' existing upgrades kept', s.upgrades.start_hull === 2 && s.upgrades.homing_torpedoes === 1 && s.boosts.extra_life === 1 && s.equipped.hull === 'hull_harbor_teal', JSON.stringify(s.upgrades));
  await tap('#shop-close');

  // --- Match without god mode ---
  await page.evaluate(() => { window.__TR.setDifficulty('easy'); window.__TR.start('Tester'); });
  await sleep(800);
  ok(label + ' god mode off', (await page.evaluate(() => window.__TR.godMode())) === false);
  const btn = await page.evaluate(() => { const b = document.querySelector('.hud-icbm-btn'); return { hidden: b.classList.contains('hidden'), text: b.textContent }; });
  ok(label + ' HUD ICBM button shows bought uses', !btn.hidden && /10/.test(btn.text), JSON.stringify(btn));
  await cmd('/icbm');
  ok(label + ' /icbm opens chart with uses, no god mode', await chartOpen());
  const sub = await page.locator('.icbm-overlay:not(.tp-overlay) .icbm-sub').innerText();
  ok(label + ' chart shows uses left', /Bought ICBMs left: 10/.test(sub), sub);
  await tap('.icbm-overlay:not(.tp-overlay) .icbm-row');
  const lockId = await page.evaluate(() => window.__TR.icbmLock());
  ok(label + ' locked on to a ship', lockId != null, lockId);
  await sleep(300);
  const lockedSeen = await page.evaluate((id) => { const w = window.__TR.world(); return !!w.ships.find((x) => x.id === id)?.icbmLocked; }, lockId);
  ok(label + ' locked ship shows ICBM lock flag (no god mode)', lockedSeen);
  const launchText = await page.locator('.icbm-overlay:not(.tp-overlay) .icbm-launch').innerText();
  ok(label + ' Launch button shows uses', /Launch ICBM \(10 left\)/.test(launchText), launchText);
  if (label === 'desktop') await page.screenshot({ path: shots + '/icbm-chart-desktop-no-godmode.png' });
  await tap('.icbm-launch');
  await sleep(200);
  const inFlight = await page.evaluate(() => (window.__TR.world().nukes ?? []).length);
  ok(label + ' launch puts an ICBM in flight', inFlight >= 1, inFlight);
  s = await save();
  ok(label + ' launch spends 1 use (10 -> 9), saved', s.icbmUses === 9, s.icbmUses);
  let sunk = false;
  for (let i = 0; i < 40 && !sunk; i++) { await sleep(150); sunk = await page.evaluate((id) => { const t = window.__TR.world().ships.find((x) => x.id === id); return !!t && (!t.alive || t.sinking > 0); }, lockId); }
  ok(label + ' ICBM strike sinks the target', sunk);
  if (label === 'desktop') await page.screenshot({ path: shots + '/icbm-strike-desktop.png' });

  // Close chart, reload page: uses persist
  await page.keyboard.press('Escape').catch(() => {});
  await page.reload();
  await page.waitForFunction(() => !!window.__TR);
  s = await save();
  ok(label + ' uses persist across reload', s.icbmUses === 9, s.icbmUses);

  // God mode launches do not spend uses
  await page.evaluate(() => { window.__TR.start('Tester'); });
  await sleep(600);
  await cmd('/god-mode on');
  await cmd('/icbm');
  ok(label + ' /icbm opens in god mode', await chartOpen());
  const gmLaunch = await page.locator('.icbm-overlay:not(.tp-overlay) .icbm-launch').innerText();
  ok(label + ' god mode launch button has no count', gmLaunch.trim() === 'Launch ICBM', gmLaunch);
  await tap('.icbm-overlay:not(.tp-overlay) .icbm-row');
  await tap('.icbm-launch');
  s = await save();
  ok(label + ' god mode launch does not spend uses', s.icbmUses === 9, s.icbmUses);
  await page.keyboard.press('Escape'); await sleep(150);
  await cmd('/god-mode off');

  // Spend down to zero
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.icbmUses = 1; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await page.reload();
  await page.waitForFunction(() => !!window.__TR);
  await page.evaluate(() => { window.__TR.setDifficulty('easy'); window.__TR.start('Tester'); });
  await sleep(600);
  await cmd('/icbm');
  ok(label + ' /icbm opens with 1 use left', await chartOpen());
  await tap('.icbm-overlay:not(.tp-overlay) .icbm-row');
  await tap('.icbm-launch');
  await sleep(200);
  s = await save();
  ok(label + ' last use spent -> 0', s.icbmUses === 0, s.icbmUses);
  ok(label + ' chart closes after last /icbm use', !(await chartOpen()));
  await sleep(2500);
  await cmd('/icbm');
  const t0 = await toast();
  ok(label + ' /icbm at 0 uses blocked with shop message', !(await chartOpen()) && /Shipwright shop for 1M/.test(t0) && /god-mode/.test(t0), t0);
  const btn0 = await page.evaluate(() => document.querySelector('.hud-icbm-btn').classList.contains('hidden'));
  ok(label + ' HUD ICBM button hidden at 0 uses without god mode', btn0);

  // /help mentions /icbm
  await cmd('/help');
  const help = await page.evaluate(() => document.querySelector('.help-list')?.textContent ?? '');
  ok(label + ' /help lists /icbm', /\/icbm/.test(help) && /1M coins/.test(help));
  await page.keyboard.press('Escape');

  ok(label + ' 0 console/page errors', errs.length === 0, errs.join(' || '));
  await ctx.close();
}

try {
  await run('desktop', { width: 1280, height: 800 }, false);
  await run('mobile', { width: 390, height: 844 }, true);
} catch (e) {
  ok('script ran without crash', false, e.stack);
}
let fail = 0;
for (const r of report) { if (!r.ok) fail++; console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : '')); }
console.log(report.length - fail + '/' + report.length + ' passed');
await browser.close();
srv.kill();
process.exit(fail ? 1 : 0);
