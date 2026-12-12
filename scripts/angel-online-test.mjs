// 2-client online check: /angel sync host <-> guest. Run: node scripts/angel-online-test.mjs <dist-dir> <port> [room]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const dir = process.argv[2] ?? 'dist';
const port = Number(process.argv[3] ?? 4832);
const ROOM = Number(process.argv[4] ?? 57);
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--outDir', dir], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((res) => { const ready = (d) => { if (String(d).includes('Local')) res(); }; srv.stdout.on('data', ready); srv.stderr.on('data', ready); setTimeout(res, 6000); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const report = [];
const ok = (name, pass, detail = '') => report.push({ name, ok: !!pass, detail: String(detail) });
async function client(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript((r) => { window.__TR_ROOM_START__ = r; localStorage.setItem('tr_tut_done_v1', '1'); }, ROOM);
  await page.goto('http://127.0.0.1:' + port + '/torpedo-riptide/');
  await page.waitForFunction(() => !!window.__TR);
  await page.evaluate(async (n) => { window.__TR.setDifficulty('easy'); await window.__TR.startOnline(n); }, name);
  return { page, errs };
}
const snap = (page) => page.evaluate(() => {
  const w = window.__TR.world(); if (!w) return null;
  const f = (s) => s ? { angel: !!s.angelMode, god: !!s.godMode, maxHull: s.maxHull, hull: Math.round(s.hull) } : null;
  return { me: f(w.ships.find((x) => x.id === w.playerId)), other: f(w.ships.find((x) => !x.isBot && x.id !== w.playerId)) };
});
try {
  const A = await client('Alpha'); await sleep(1500); const B = await client('Bravo');
  await sleep(2500);
  for (let i = 0; i < 20; i++) {
    const ph = await Promise.all([A.page, B.page].map((p) => p.evaluate(() => window.__TR.online()?.phase)));
    if (ph.every((x) => x === 'playing')) break;
    for (const p of [A.page, B.page]) await p.evaluate(() => { window.__TR.shortenLobby(50); document.getElementById('btn-start-now')?.click(); });
    await sleep(400);
  }
  const hostIsA = await A.page.evaluate(() => window.__TR.online()?.host);
  const H = hostIsA ? A : B; const G = hostIsA ? B : A;
  await sleep(1500);
  ok('both clients playing, 2 humans', (await H.page.evaluate(() => window.__TR.online()?.players)) >= 2, 'host=' + (hostIsA ? 'Alpha' : 'Bravo'));
  const base = await snap(H.page);

  // Guest turns /angel on
  await G.page.evaluate(() => window.__TR.runCommand('/angel on'));
  await sleep(1500);
  let g = await snap(G.page), h = await snap(H.page);
  ok('guest /angel: host sees guest ship as angel with 2.2x hull', !!h.other?.angel && Math.abs(h.other.maxHull / base.other.maxHull - 2.2) < 0.05, JSON.stringify({ h, baseOther: base.other.maxHull }));
  ok('guest sees own angel + 2.2x hull (host echo)', !!g.me?.angel && Math.abs(g.me.maxHull / base.other.maxHull - 2.2) < 0.05, JSON.stringify(g));

  // Host turns /angel on
  await H.page.evaluate(() => window.__TR.runCommand('/angel'));
  await sleep(1500);
  g = await snap(G.page); h = await snap(H.page);
  ok('host /angel: guest sees host ship as angel with 2.2x hull', !!g.other?.angel && Math.abs(g.other.maxHull / base.me.maxHull - 2.2) < 0.05, JSON.stringify(g));
  ok('host own ship angel', !!h.me?.angel, JSON.stringify(h));
  await H.page.screenshot({ path: 'artifacts/angel-online-host.png' });

  // Guest switches to god mode: angel off, god on, seen by host
  await G.page.evaluate(() => window.__TR.runCommand('/god-mode on'));
  await sleep(1500);
  h = await snap(H.page); g = await snap(G.page);
  ok('guest /god-mode replaces angel on host view', !!h.other?.god && !h.other?.angel, JSON.stringify(h.other));
  ok('guest own view: god on, angel off', !!g.me?.god && !g.me?.angel, JSON.stringify(g.me));

  // Guest back to angel, then off
  await G.page.evaluate(() => window.__TR.runCommand('/angel on'));
  await sleep(1500);
  h = await snap(H.page);
  ok('guest /angel replaces god on host view', !!h.other?.angel && !h.other?.god, JSON.stringify(h.other));
  await G.page.evaluate(() => window.__TR.runCommand('/angel off'));
  await H.page.evaluate(() => window.__TR.runCommand('/angel off'));
  await sleep(1500);
  h = await snap(H.page); g = await snap(G.page);
  ok('/angel off: host view back to regular for both ships', !h.other?.angel && !h.me?.angel && h.other.maxHull === base.other.maxHull, JSON.stringify(h));
  ok('/angel off: guest view back to regular', !g.me?.angel && !g.other?.angel, JSON.stringify(g));
  const errs = [...A.errs, ...B.errs];
  ok('no console errors online', errs.length === 0, errs.slice(0, 3).join(' || '));
  for (const p of [A.page, B.page]) await p.evaluate(() => window.__TR.leaveOnline()).catch(() => undefined);
} catch (e) { ok('script', false, String(e).slice(0, 500)); }
for (const r of report) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
console.log(report.filter((r) => r.ok).length + '/' + report.length + ' passed');
await browser.close(); srv.kill();
process.exit(report.every((r) => r.ok) ? 0 : 1);
