// Offline browser checks for /angel on desktop and mobile. Run: node scripts/angel-browser-test.mjs <dist-dir> <port> <shots-dir>
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const dir = process.argv[2] ?? 'dist';
const port = Number(process.argv[3] ?? 4831);
const shots = process.argv[4] ?? 'artifacts';
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--outDir', dir], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
srv.stderr.on('data', (d) => { if (String(d).includes(String(port))) srv.stdout.emit('data', d); });
await new Promise((res) => srv.stdout.on('data', (d) => { if (String(d).includes(String(port))) res(); }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const report = [];
const ok = (name, pass, detail = '') => { report.push({ name, ok: !!pass, detail: String(detail) }); };

async function run(label, viewport, mobile) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript(() => { localStorage.setItem('tr_tut_done_v1', '1'); });
  await page.goto('http://127.0.0.1:' + port + '/torpedo-riptide/');
  await page.waitForFunction(() => !!window.__TR);
  await page.evaluate(() => { window.__TR.setDifficulty('easy'); window.__TR.start('Tester'); });
  await sleep(800);
  const cmd = async (text) => { await page.keyboard.press('/'); await sleep(80); await page.keyboard.type(text.replace(/^\//, '')); await page.keyboard.press('Enter'); await sleep(200); };
  const state = () => page.evaluate(() => {
    const w = window.__TR.world(); const s = w.ships.find((x) => x.id === w.playerId);
    const vis = (sel) => { const e = document.querySelector(sel); return !!e && !e.classList.contains('hidden') && getComputedStyle(e).display !== 'none'; };
    return { angel: !!s.angelMode, god: !!s.godMode, hull: s.hull, maxHull: s.maxHull, torps: s.torpedoMaxCharges, alive: s.alive,
      angelChip: vis('.angel-chip'), godChip: vis('.god-chip'), icbmBtn: vis('.hud-icbm-btn'), autoBtn: vis('.hud-auto-btn'),
      buffs: document.querySelector('.buff-row, [class*=buff]')?.textContent ?? '', tabAngel: window.__TR.angelMode(), tabGod: window.__TR.godMode() };
  });
  const baseline = await state();
  ok(label + ' regular start: no angel', !baseline.angel && !baseline.angelChip, JSON.stringify(baseline));

  await cmd('/angel');
  await sleep(300);
  let st = await state();
  ok(label + ' /angel turns angel on', st.angel && st.tabAngel && !st.god, JSON.stringify(st));
  ok(label + ' angel max hull 2.2x', Math.abs(st.maxHull / baseline.maxHull - 2.2) < 0.03, `${baseline.maxHull} -> ${st.maxHull}`);
  ok(label + ' angel +2 torpedoes', st.torps === baseline.torps + 2, `${baseline.torps} -> ${st.torps}`);
  ok(label + ' Angel badge visible (chip or hull panel)', st.angelChip || /ANGEL/.test(st.buffs), `chip ${st.angelChip}, buffs ${st.buffs}`);
  ok(label + ' angel shows no ICBM / Auto Drive buttons', !st.icbmBtn && !st.autoBtn, `icbm ${st.icbmBtn} auto ${st.autoBtn}`);

  // Combat feel: take a torpedo hit, watch damage and regen.
  const combat = await page.evaluate(async () => {
    const sl = (ms) => new Promise((r) => setTimeout(r, ms));
    const w = window.__TR.world(); const me = w.ships.find((s) => s.id === w.playerId); me.invuln = 0;
    const before = me.hull;
    w.torpedoes.push({ id: 990001, ownerId: 777777, x: me.x - 70, y: me.y, vx: 390, vy: 0, angle: 0, damage: 90, life: 3, maxLife: 3, wakePhase: 0 });
    let low = before;
    for (let i = 0; i < 20; i++) { await sl(50); low = Math.min(low, me.hull); if (low < before) break; }
    await sl(1500);
    return { before, low, later: me.hull, alive: me.alive };
  });
  ok(label + ' angel takes damage but survives a heavy torpedo', combat.low < combat.before && combat.alive, JSON.stringify(combat));
  ok(label + ' angel hull regenerates after the hit', combat.later > combat.low + 2, JSON.stringify(combat));

  // Boosted fire: broadside damage
  const fire = await page.evaluate(() => { const w = window.__TR.world(); return null; });
  await page.evaluate(() => window.__TR.inject({ thrust: 0.6, turn: 0.2 }));
  await sleep(700);
  await page.evaluate(() => window.__TR.inject({ fireStarboard: true }));
  await sleep(120);
  await page.evaluate(() => window.__TR.inject({ fireStarboard: false, fireTorpedo: true }));
  await sleep(100);
  await page.evaluate(() => window.__TR.inject({ fireTorpedo: false }));
  await sleep(500);
  if (label === 'desktop') await page.screenshot({ path: shots + '/angel-desktop-action.png' });
  else await page.screenshot({ path: shots + '/angel-mobile.png' });

  // FPS sample
  const fps = await page.evaluate(async () => { const sl = (ms) => new Promise((r) => setTimeout(r, ms)); let n = 0; const t0 = performance.now(); await new Promise((res) => { const f = () => { n++; if (performance.now() - t0 < 2500) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); }); return (n * 1000) / (performance.now() - t0); });
  ok(label + ' ~60 fps in angel mode', fps > 50, fps.toFixed(1) + ' fps');

  // Auto Drive refused in angel
  await cmd('/autodrive on');
  ok(label + ' /autodrive refused in angel', (await page.evaluate(() => window.__TR.autoDrive())) === false);

  // /god-mode replaces angel
  await cmd('/god-mode on');
  await sleep(300);
  st = await state();
  ok(label + ' /god-mode replaces /angel', st.god && !st.angel && !st.tabAngel && !st.angelChip, JSON.stringify(st));

  // /angel replaces god
  await cmd('/angel on');
  await sleep(300);
  st = await state();
  ok(label + ' /angel on replaces /god-mode', st.angel && !st.god && !st.tabGod && !st.icbmBtn, JSON.stringify(st));

  // bad arg
  await cmd('/angel maybe');
  st = await state();
  ok(label + ' /angel maybe rejected, state unchanged', st.angel, JSON.stringify(st));

  await cmd('/angel off');
  await sleep(300);
  st = await state();
  ok(label + ' /angel off restores regular', !st.angel && !st.angelChip && Math.abs(st.maxHull - st.hull) >= 0 && st.maxHull < 321 * 0.5 + 1 && st.torps === baseline.torps && !/ANGEL/.test(st.buffs), JSON.stringify(st));

  // Help entry
  await cmd('/help');
  await sleep(400);
  const help = await page.evaluate(() => document.body.innerText);
  ok(label + ' /help lists /angel [on|off]', help.includes('/angel [on|off]'), help.split('\n').filter((l) => /angel/i.test(l)).join(' | '));
  if (label === 'desktop') await page.screenshot({ path: shots + '/angel-desktop-help.png' });
  await page.keyboard.press('Escape');
  ok(label + ' 0 console/page errors', errs.length === 0, errs.join(' || '));
  await ctx.close();
}

try {
  await run('desktop', { width: 1280, height: 800 }, false);
  await run('mobile', { width: 390, height: 844 }, true);
} catch (e) { ok('exception', false, String(e)); }
await browser.close();
srv.kill();
let pass = 0;
for (const r of report) { console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : '')); if (r.ok) pass++; }
console.log(`${pass}/${report.length} passed`);
process.exit(pass === report.length ? 0 : 1);
