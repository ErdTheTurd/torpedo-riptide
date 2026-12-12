
// 2-client online check: bought ICBM uses work next to /angel, with the launcher as host or as guest.
// The flag fix moved bought-ICBM permit to input bit 7 so it no longer shares bit 6 with /angel.
// Run: CHROME_PATH=/opt/google/chrome/chrome node scripts/icbm-angel-online-test.mjs <dist-dir> <port> [room]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const dir = process.argv[2] ?? 'preview';
const port = Number(process.argv[3] ?? 4853);
const ROOM = Number(process.argv[4] ?? 36);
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
  return { page, errs, ctx };
}
const uses = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).icbmUses, KEY);
const chartOpen = (page) => page.evaluate(() => { const el = document.querySelector('.icbm-overlay:not(.tp-overlay)'); return !!el && !el.classList.contains('hidden'); });
const cmd = async (page, text) => { const m = await page.evaluate((t) => window.__TR.runCommand(t), text); await sleep(400); return m; };
const flags = (page) => page.evaluate(() => { const w = window.__TR.world(); const s = w.ships.find((x) => x.id === w.playerId); return s ? { angel: !!s.angelMode, god: !!s.godMode, locked: !!s.icbmLocked, alive: s.alive } : null; });

async function scenario(label, launcherIsHost, room) {
  const A = await client('Alpha', launcherIsHost ? 3 : 0); await sleep(1500); const B = await client('Bravo', launcherIsHost ? 0 : 3);
  await sleep(2500);
  for (let i = 0; i < 20; i++) {
    const ph = await Promise.all([A.page, B.page].map((p) => p.evaluate(() => window.__TR.online()?.phase)));
    if (ph.every((x) => x === 'playing')) break;
    for (const p of [A.page, B.page]) await p.evaluate(() => { window.__TR.shortenLobby(50); document.getElementById('btn-start-now')?.click(); });
    await sleep(400);
  }
  await sleep(1500);
  const aHost = await A.page.evaluate(() => window.__TR.online()?.host);
  const L = (aHost === launcherIsHost) ? A : B; const T = L === A ? B : A;
  ok(label + ': playing, launcher role as wanted', (await L.page.evaluate(() => window.__TR.online()?.host)) === launcherIsHost, 'Alpha host=' + aHost);
  // Both turn /angel on: angel uses bit 6, bought ICBM uses bit 7.
  await cmd(L.page, '/angel on'); await cmd(T.page, '/angel on'); await sleep(1200);
  const lf = await flags(L.page);
  ok(label + ': launcher is angel, not god', lf?.angel === true && lf?.god === false, JSON.stringify(lf));
  const seen = await T.page.evaluate(() => { const w = window.__TR.world(); const s = w.ships.find((x) => !x.isBot && x.id !== w.playerId); return !!s?.angelMode; });
  ok(label + ': other client sees launcher as angel (angel flag intact)', seen);
  await cmd(L.page, '/icbm');
  ok(label + ': /icbm opens with bought uses while /angel is on', await chartOpen(L.page));
  await L.page.click('.icbm-overlay:not(.tp-overlay) .icbm-row.human >> nth=0'); await sleep(1200);
  ok(label + ': target sees the ICBM lock reticle synced', (await flags(T.page))?.locked === true, JSON.stringify(await flags(T.page)));
  const before = await uses(L.page);
  await L.page.click('.icbm-overlay:not(.tp-overlay) .icbm-launch'); await sleep(400);
  ok(label + ': launch spends one bought use', (await uses(L.page)) === before - 1, before + ' -> ' + (await uses(L.page)));
  let sunk = false;
  for (let i = 0; i < 40 && !sunk; i++) { await sleep(150); sunk = await T.page.evaluate(() => { const w = window.__TR.world(); const s = w.ships.find((x) => x.id === w.playerId); return !s || !s.alive || s.sinking > 0 || window.__TR.online()?.phase === 'dead'; }); }
  ok(label + ': ICBM strike sinks the target', sunk);
  ok(label + ': target with 0 uses and no god mode cannot /icbm', /Shipwright shop for 1M/.test(await T.page.evaluate(() => window.__TR.runCommand('/icbm'))));
  const errs = [...A.errs, ...B.errs];
  ok(label + ': no console errors', errs.length === 0, errs.slice(0, 3).join(' || '));
  await A.ctx.close(); await B.ctx.close();
}
try {
  await scenario('launcher=host', true, ROOM);
  await scenario('launcher=guest', false, ROOM);
} catch (e) { ok('script', false, String(e).slice(0, 500)); }
for (const r of report) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
console.log(report.filter((r) => r.ok).length + '/' + report.length + ' passed');
await browser.close(); srv.kill();
process.exit(report.every((r) => r.ok) ? 0 : 1);
