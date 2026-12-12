
// 2-client online check: bought ICBM uses (no /god-mode) can /icbm, lock (reticle syncs) and launch; uses are spent.
// Run: CHROME_PATH=/opt/google/chrome/chrome node scripts/icbm-shop-online-test.mjs <dist-dir> <port> [room]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const dir = process.argv[2] ?? 'dist';
const port = Number(process.argv[3] ?? 4826);
const ROOM = Number(process.argv[4] ?? 31);
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--outDir', dir], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((res) => srv.stdout.on('data', (d) => { if (String(d).includes(String(port))) res(); }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const report = [];
const ok = (name, pass, detail = '') => report.push({ name, ok: !!pass, detail: String(detail) });
const KEY = 'tr_cosmetics_v1';

async function client(name, uses) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript(([r, u, k]) => { window.__TR_ROOM_START__ = r; localStorage.setItem('tr_tut_done_v1', '1'); localStorage.setItem(k, JSON.stringify({ v: 3, coins: 10, owned: [], equipped: {}, upgrades: {}, boosts: {}, armedBoosts: [], icbmUses: u })); }, [ROOM, uses, KEY]);
  await page.goto('http://127.0.0.1:' + port + '/torpedo-riptide/');
  await page.waitForFunction(() => !!window.__TR);
  await page.evaluate(async (n) => { window.__TR.setDifficulty('easy'); await window.__TR.startOnline(n); }, name);
  return { page, errs };
}
const uses = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).icbmUses, KEY);
const chartOpen = (page) => page.evaluate(() => { const el = document.querySelector('.icbm-overlay:not(.tp-overlay)'); return !!el && !el.classList.contains('hidden'); });
const cmd = async (page, text) => { const m = await page.evaluate((t) => window.__TR.runCommand(t), text); await sleep(400); return m; };

try {
  const A = await client('Alpha', 3); await sleep(1500); const B = await client('Bravo', 0);
  await sleep(2500);
  for (let i = 0; i < 20; i++) {
    const ph = await Promise.all([A.page, B.page].map((p) => p.evaluate(() => window.__TR.online()?.phase)));
    if (ph.every((x) => x === 'playing')) break;
    for (const p of [A.page, B.page]) await p.evaluate(() => { window.__TR.shortenLobby(50); document.getElementById('btn-start-now')?.click(); });
    await sleep(400);
  }
  await sleep(1500);
  const aHost = await A.page.evaluate(() => window.__TR.online()?.host);
  ok('both clients playing', (await A.page.evaluate(() => window.__TR.online()?.players)) >= 2, 'Alpha host=' + aHost + ' phases ' + JSON.stringify(await Promise.all([A.page, B.page].map((p) => p.evaluate(() => window.__TR.online()?.phase)))));

  // Bravo has 0 uses, no god mode: blocked
  const mb = await cmd(B.page, '/icbm');
  ok('online: 0 uses, no god mode -> /icbm blocked', !(await chartOpen(B.page)) && /Shipwright shop for 1M/.test(mb), mb);

  // Alpha has 3 uses, no god mode
  ok('Alpha god mode off', (await A.page.evaluate(() => window.__TR.godMode())) === false);
  await cmd(A.page, '/icbm');
  ok('online: /icbm opens chart with bought uses, no god mode', await chartOpen(A.page));
  await A.page.click('.icbm-overlay:not(.tp-overlay) .icbm-row.human >> nth=0'); await sleep(1200);
  const bLocked = await B.page.evaluate(() => { const w = window.__TR.world(); return !!w.ships.find((x) => x.id === w.playerId)?.icbmLocked; });
  ok('online: Bravo sees the ICBM lock reticle on own ship (synced)', bLocked);
  await A.page.click('.icbm-overlay:not(.tp-overlay) .icbm-launch'); await sleep(400);
  ok('online: launch spends one use (3 -> 2)', (await uses(A.page)) === 2, await uses(A.page));
  let sunk = false;
  for (let i = 0; i < 40 && !sunk; i++) { await sleep(150); sunk = await B.page.evaluate(() => { const w = window.__TR.world(); const s = w.ships.find((x) => x.id === w.playerId); return !s || !s.alive || s.sinking > 0 || window.__TR.online()?.phase === 'dead'; }); }
  ok('online: ICBM strike sinks Bravo', sunk);
  const errs = [...A.errs, ...B.errs];
  ok('no console errors', errs.length === 0, errs.slice(0, 3).join(' || '));
} catch (e) { ok('script', false, String(e).slice(0, 500)); }
for (const r of report) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
console.log(report.filter((r) => r.ok).length + '/' + report.length + ' passed');
await browser.close(); srv.kill();
process.exit(report.every((r) => r.ok) ? 0 : 1);
