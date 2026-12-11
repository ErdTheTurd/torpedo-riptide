// 2-client online check: ICBM lock reticle sync, /ghost, /size, /speed sync.
// Run: node scripts/ghost-speed-size-online-test.mjs <dist-dir> <port> [room] [shots-dir]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const dir = process.argv[2] ?? 'dist';
const port = Number(process.argv[3] ?? 4812);
const ROOM = Number(process.argv[4] ?? 43);
const shots = process.argv[5] ?? '/workspace/torpedo-riptide-shots';
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--outDir', dir], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((res) => srv.stdout.on('data', (d) => { if (String(d).includes(String(port))) res(); }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const report = [];
const ok = (name, pass, detail = '') => report.push({ name, ok: !!pass, detail: String(detail) });

async function client(name, mobile) {
  const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 }, isMobile: mobile, hasTouch: mobile });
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
const me = (page) => page.evaluate(() => { const w = window.__TR.world(); const s = w.ships.find((x) => x.id === w.playerId); return { id: s.id, ghost: !!s.ghost, size: s.cmdSize, speed: s.cmdSpeed, radius: s.radius, locked: !!s.icbmLocked }; });
const other = (page) => page.evaluate(() => { const w = window.__TR.world(); const s = w.ships.find((x) => !x.isBot && x.id !== w.playerId); return s ? { id: s.id, ghost: !!s.ghost, size: s.cmdSize, speed: s.cmdSpeed, radius: s.radius, locked: !!s.icbmLocked } : null; });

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

  // --- Host locks the guest in the ICBM chart: the GUEST sees the reticle on their own ship ---
  await H.page.evaluate(() => window.__TR.runCommand('/god-mode on'));
  await sleep(500);
  await H.page.click('.hud-icbm-btn'); await sleep(400);
  await H.page.click('.icbm-row.human >> nth=0'); await sleep(900);
  ok('host holds a lock on the guest', (await H.page.evaluate(() => window.__TR.icbmLock())) === (await G.page.evaluate(() => window.__TR.world().playerId)), '');
  const gSees = await me(G.page);
  ok('guest sees ICBM lock on their OWN ship (synced over realtime)', gSees.locked, JSON.stringify(gSees));
  const hSees = await other(H.page);
  ok('host sees the lock on the guest ship too', !!hSees?.locked, JSON.stringify(hSees));
  // The guest toast
  const toast = await G.page.evaluate(() => [...document.querySelectorAll('.quality-toast')].map((e) => e.textContent).join('|'));
  ok('guest got the "ICBM lock on you!" toast', /ICBM lock on you/.test(toast), toast);
  if (shots) await G.page.screenshot({ path: shots + '/icbm-lock-target-view.png' });
  // Switch target to a bot: guest's reticle clears
  await H.page.click('.icbm-row.bot >> nth=0'); await sleep(900);
  ok('switching targets clears the guest reticle', !(await me(G.page)).locked, '');
  // Re-lock then close the chart: reticle clears, chart was open the whole time
  await H.page.click('.icbm-row.human >> nth=0'); await sleep(700);
  ok('re-lock shows reticle again', (await me(G.page)).locked, '');
  await H.page.keyboard.press('Escape'); await sleep(900);
  ok('closing the chart drops the lock on the guest', !(await me(G.page)).locked, '');
  // Re-lock then god mode off drops it
  await H.page.click('.hud-icbm-btn'); await sleep(300);
  await H.page.click('.icbm-row.human >> nth=0'); await sleep(700);
  ok('lock again', (await me(G.page)).locked, '');
  await H.page.evaluate(() => window.__TR.runCommand('/god-mode off')); await sleep(900);
  ok('turning god mode off drops the lock', !(await me(G.page)).locked && (await H.page.evaluate(() => window.__TR.icbmLock())) === null, '');

  // --- Guest (not host) locks the host: host sees it on its own ship ---
  await G.page.evaluate(() => window.__TR.runCommand('/god-mode on')); await sleep(700);
  await G.page.click('.hud-icbm-btn'); await sleep(400);
  await G.page.click('.icbm-row.human >> nth=0'); await sleep(1000);
  ok('host sees ICBM lock on their own ship (guest locked)', (await me(H.page)).locked, JSON.stringify(await me(H.page)));
  await G.page.keyboard.press('Escape'); await sleep(900);
  ok('guest closes chart: host reticle clears', !(await me(H.page)).locked, '');
  await G.page.evaluate(() => window.__TR.runCommand('/god-mode off'));

  // --- /ghost and /size sync (guest -> host, host -> guest) ---
  await G.page.evaluate(() => { window.__TR.runCommand('/ghost on'); window.__TR.runCommand('/size 2'); window.__TR.runCommand('/speed 3'); });
  await sleep(1200);
  const gOwn = await me(G.page), hSeesG = await other(H.page);
  ok('guest ship: ghost + 2x size + 3x speed seen by the HOST', !!hSeesG && hSeesG.ghost && hSeesG.size === 2 && hSeesG.speed === 3 && hSeesG.radius >= 55, JSON.stringify(hSeesG));
  ok('guest sees their own ghost + size (host-authoritative echo)', gOwn.ghost && gOwn.size === 2 && gOwn.radius >= 55, JSON.stringify(gOwn));
  await H.page.evaluate(() => { window.__TR.runCommand('/ghost on'); window.__TR.runCommand('/size 0.5'); });
  await sleep(1200);
  const gSeesH = await other(G.page);
  ok('host ship: ghost + 0.5x seen by the GUEST', !!gSeesH && gSeesH.ghost && gSeesH.size === 0.5 && gSeesH.radius <= 20, JSON.stringify(gSeesH));
  // Guest top speed with /speed 3 (on the host's authoritative sim)
  await G.page.evaluate(() => window.__TR.inject({ thrust: 1, turn: 0 }));
  let mx = 0;
  for (let i = 0; i < 16; i++) { await sleep(250); mx = Math.max(mx, await H.page.evaluate(() => { const w = window.__TR.world(); const g = w.ships.find((s) => !s.isBot && s.id !== w.playerId); return Math.hypot(g.vx, g.vy); })); }
  await G.page.evaluate(() => window.__TR.inject({}));
  ok('guest /speed 3 is enforced by the host (> 1.8x stock 192)', mx > 192 * 1.8, Math.round(mx));
  if (shots) { await G.page.screenshot({ path: shots + '/online-ghost-size-guest.png' }); await H.page.screenshot({ path: shots + '/online-ghost-size-host.png' }); }
  const fps = await Promise.all([A.page, B.page].map((p) => p.evaluate(() => window.__TR.fps())));
  ok('online fps (two headless clients)', fps.every((f) => f > 40), fps.map(Math.round).join('/'));
  const errs = [...A.errs, ...B.errs];
  ok('no console errors', errs.length === 0, errs.slice(0, 3).join(' || '));
  for (const p of [A.page, B.page]) await p.evaluate(() => window.__TR.leaveOnline()).catch(() => undefined);
} catch (e) { ok('script', false, String(e).slice(0, 500)); }
console.table(report.map((r) => ({ check: r.name, ok: r.ok ? 'PASS' : 'FAIL', detail: r.detail.slice(0, 140) })));
console.log(report.every((r) => r.ok) ? 'ALL PASS (' + report.length + ')' : 'FAILURES: ' + report.filter((r) => !r.ok).length);
await browser.close(); srv.kill();
process.exit(report.every((r) => r.ok) ? 0 : 1);
