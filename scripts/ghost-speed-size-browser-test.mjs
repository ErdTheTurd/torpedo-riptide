// Offline browser checks: ICBM chart persistence + live lock reticle, /ghost, /speed, /size, /help.
// Run: node scripts/ghost-speed-size-browser-test.mjs <dist-dir> <port> [shots-dir]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const dir = process.argv[2] ?? 'dist';
const port = Number(process.argv[3] ?? 4811);
const shots = process.argv[4] ?? '/workspace/torpedo-riptide-shots';
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--outDir', dir], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((res) => srv.stdout.on('data', (d) => { if (String(d).includes(String(port))) res(); }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const report = [];
const ok = (name, pass, detail = '') => { report.push({ name, ok: !!pass, detail: String(detail) }); };

async function run(label, viewport, mobile) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript(() => { localStorage.setItem('tr_tut_done_v1', '1'); });
  await page.goto('http://127.0.0.1:' + port + '/torpedo-riptide/');
  await page.waitForFunction(() => !!window.__TR);
  await page.evaluate(() => { window.__TR.setDifficulty('easy'); window.__TR.start('Tester'); });
  await sleep(600);
  const toast = async () => page.evaluate(() => [...document.querySelectorAll('.quality-toast')].map((e) => e.textContent).join('|'));
  const cmd = async (text) => { await page.keyboard.press('/'); await sleep(80); await page.keyboard.type(text.replace(/^\//, '')); await page.keyboard.press('Enter'); await sleep(120); };
  const me = () => page.evaluate(() => { const w = window.__TR.world(); const s = w.ships.find((x) => x.id === w.playerId); return { id: s.id, x: s.x, y: s.y, radius: s.radius, ghost: !!s.ghost, speed: s.cmdSpeed, size: s.cmdSize, hull: s.hull }; });

  // --- /god-mode, then command prompts ---
  await cmd('/god-mode on');
  ok(label + ' god-mode on', (await page.evaluate(() => window.__TR.godMode())) === true, await toast());
  const base = (await me()).radius;

  await page.keyboard.press('/'); await sleep(80);
  await page.keyboard.type('speed'); await page.keyboard.press('Enter'); await sleep(150);
  const sp = await page.evaluate(() => ({ label: document.querySelector('.command-label')?.textContent, ph: document.querySelector('.command-input')?.placeholder, go: document.querySelector('.command-go')?.textContent, open: !document.querySelector('.command-bar')?.classList.contains('hidden') }));
  ok(label + ' /speed prompt stays open as "Speed multiplier"', sp.open && sp.label === 'Speed multiplier' && sp.ph === 'Multiplier (0.5 to 5, default 1)', JSON.stringify(sp));
  if (shots && label === 'mobile') await page.screenshot({ path: shots + '/speed-prompt-mobile.png' });
  await page.keyboard.type('2.5'); await page.keyboard.press('Enter'); await sleep(150);
  ok(label + ' prompt applies 2.5x + toast', (await me()).speed === 2.5 && /Speed set to 2\.5x/.test(await toast()), await toast());
  await page.keyboard.press('/'); await sleep(80);
  const ph = await page.evaluate(() => ({ ph: document.querySelector('.command-input')?.placeholder, label: document.querySelector('.command-label')?.textContent, value: document.querySelector('.command-input')?.value }));
  ok(label + ' command box placeholder empty after prompt', ph.ph === '' && ph.label === 'Command', JSON.stringify(ph));
  await page.keyboard.press('Escape'); await sleep(80);
  await cmd('/speed 3');
  ok(label + ' /speed 3 applies immediately', (await me()).speed === 3 && /Speed set to 3x/.test(await toast()), await toast());
  await cmd('/speed 99');
  ok(label + ' /speed 99 clamps to 5x', (await me()).speed === 5, await toast());
  await cmd('/speed reset');
  ok(label + ' /speed reset -> 1x', (await me()).speed === 1, await toast());
  await cmd('/speed banana');
  ok(label + ' /speed banana is refused', (await me()).speed === 1 && /Enter a number from 0\.5 to 5/.test(await toast()), await toast());

  await page.keyboard.press('/'); await sleep(80);
  await page.keyboard.type('size'); await page.keyboard.press('Enter'); await sleep(150);
  const sz = await page.evaluate(() => ({ label: document.querySelector('.command-label')?.textContent, ph: document.querySelector('.command-input')?.placeholder }));
  ok(label + ' /size prompt "Size multiplier"', sz.label === 'Size multiplier' && sz.ph === 'Multiplier (0.4 to 3, default 1)', JSON.stringify(sz));
  await page.keyboard.type('2'); await page.keyboard.press('Enter'); await sleep(300);
  const m2 = await me();
  ok(label + ' /size prompt 2 doubles the hull', Math.abs(m2.radius / base - 2) < 0.02 && /Size set to 2x/.test(await toast()), 'radius ' + base + ' -> ' + m2.radius + ' ' + (await toast()));
  await cmd('/size 0.1');
  ok(label + ' /size 0.1 clamps to 0.4x', Math.abs((await me()).size - 0.4) < 1e-9, '');
  await cmd('/size 2');

  // --- ICBM chart: lock, reticle, launch keeps the chart open ---
  await page.evaluate(() => {
    const w = window.__TR.world(); const p = w.ships.find((s) => s.id === w.playerId);
    const bots = w.ships.filter((s) => s.isBot && s.alive);
    bots.forEach((b, i) => { b.x = p.x - 640; b.y = p.y + (i - bots.length / 2) * 75; b.vx = b.vy = 0; b.invuln = 0; });
  });
  await page.click('.hud-icbm-btn'); await sleep(300);
  ok(label + ' ICBM chart opens', await page.isVisible('.icbm-overlay'), '');
  await page.click('.icbm-row >> nth=0'); await sleep(250);
  const lock1 = await page.evaluate(() => { const w = window.__TR.world(); const id = window.__TR.icbmLock(); const t = w.ships.find((s) => s.id === id); return { id, flagged: !!t?.icbmLocked, tx: t?.x, ty: t?.y }; });
  ok(label + ' lock sets the ship reticle flag', lock1.id != null && lock1.flagged, JSON.stringify(lock1));
  await sleep(3000);
  const chartFps = await page.evaluate(() => window.__TR.fps());
  ok(label + ' fps with the ICBM chart open + reticle live', chartFps > 45, Math.round(chartFps));
  await sleep(150);
  if (shots) await page.screenshot({ path: shots + '/icbm-lock-reticle' + (label === 'mobile' ? '-mobile' : '') + '.png' });
  await page.click('.icbm-launch'); await sleep(400);
  const afterLaunch = await page.evaluate(() => ({ open: !document.querySelector('.icbm-overlay')?.classList.contains('hidden'), lock: window.__TR.icbmLock(), disabled: document.querySelector('.icbm-launch')?.disabled }));
  ok(label + ' chart STAYS open after launch, lock cleared', afterLaunch.open && afterLaunch.lock === null && afterLaunch.disabled === true, JSON.stringify(afterLaunch));
  await sleep(1700);
  ok(label + ' chart still open after the blast', await page.isVisible('.icbm-overlay'), '');
  const rows = await page.locator('.icbm-row').count();
  await page.click('.icbm-row >> nth=0'); await sleep(200);
  const lock2 = await page.evaluate(() => window.__TR.icbmLock());
  ok(label + ' can lock again on the open chart', rows > 0 && lock2 != null, 'rows ' + rows + ' lock ' + lock2);
  await page.keyboard.press('Enter'); await sleep(300);
  ok(label + ' Enter launches and chart stays open', (await page.isVisible('.icbm-overlay')) && (await page.evaluate(() => window.__TR.icbmLock())) === null, '');
  await page.click('.icbm-row >> nth=0'); await sleep(200);
  await page.keyboard.press('Escape'); await sleep(250);
  const closed = await page.evaluate(() => ({ visible: !document.querySelector('.icbm-overlay')?.classList.contains('hidden'), lock: window.__TR.icbmLock() }));
  ok(label + ' Escape closes the chart and drops the lock', !closed.visible && closed.lock === null, JSON.stringify(closed));
  await page.click('.hud-icbm-btn'); await sleep(250);
  await page.click('.icbm-close'); await sleep(200);
  ok(label + ' Close button closes the chart', !(await page.isVisible('.icbm-overlay')), '');
  await cmd('/size reset');

  // --- /ghost: sail through an island and a ship ---
  await cmd('/ghost');
  const ghostToast = await toast();
  ok(label + ' /ghost toast + HUD chip (top chip, or hull-panel GHOST chip on narrow screens)', /Ghost mode on/.test(ghostToast) && ((await page.isVisible('.ghost-chip')) || (await page.locator('.buff-chip', { hasText: 'GHOST' }).count()) > 0), ghostToast);
  const pass = await page.evaluate(async () => {
    const w = window.__TR.world(); const p = w.ships.find((s) => s.id === w.playerId);
    const isl = w.islands[0];
    p.x = isl.x - isl.radius - 220; p.y = isl.y; p.angle = 0; p.vx = p.vy = 0;
    window.__TR.inject({ thrust: 1, turn: 0 });
    let minD = 1e9; let shot = false; let spd = 0;
    const t0 = performance.now();
    await new Promise((res) => { const f = () => { const wd = (a, b) => { const d = Math.abs(a - b) % 3400; return Math.min(d, 3400 - d); }; const d = Math.hypot(wd(p.x, isl.x), wd(p.y, isl.y)); minD = Math.min(minD, d); spd = Math.max(spd, Math.hypot(p.vx, p.vy)); if (!shot && d < isl.radius * 0.5) shot = true; if (performance.now() - t0 < 6000) requestAnimationFrame(f); else res(); }; f(); });
    window.__TR.inject({});
    return { minD, r: isl.radius, spd };
  });
  ok(label + ' ghost sailed through the island', pass.minD < pass.r * 0.6, JSON.stringify(pass));
  // park the ghost over an island for the screenshot
  await page.evaluate(() => { const w = window.__TR.world(); const p = w.ships.find((s) => s.id === w.playerId); const isl = w.islands[0]; p.x = isl.x - isl.radius * 0.4; p.y = isl.y + 10; p.angle = 0; p.vx = p.vy = 0; window.__TR.inject({ thrust: 0.18, turn: 0 }); });
  await cmd('/size 1.6');
  await page.evaluate(() => { const w = window.__TR.world(); const p = w.ships.find((s) => s.id === w.playerId); const isl = w.islands[0]; p.x = isl.x - isl.radius * 0.35; p.y = isl.y + 6; });
  await sleep(120);
  if (shots) await page.screenshot({ path: shots + '/ghost-speed-size' + (label === 'mobile' ? '-mobile' : '') + '.png' });
  await page.evaluate(() => window.__TR.inject({}));
  await cmd('/ghost off');
  ok(label + ' /ghost off', !(await me()).ghost && !(await page.isVisible('.ghost-chip')) && (await page.locator('.buff-chip', { hasText: 'GHOST' }).count()) === 0, await toast());
  await cmd('/size reset');

  // --- /help ---
  await cmd('/help'); await sleep(250);
  const help = await page.evaluate(() => { const card = document.querySelector('.help-card'); const rows = [...document.querySelectorAll('.help-row .help-cmd')].map((e) => e.textContent); const r = card.getBoundingClientRect(); return { rows, top: r.top, bottom: r.bottom, vh: innerHeight, scrolls: card.scrollHeight > card.clientHeight + 1, scrollH: card.scrollHeight, clientH: card.clientHeight }; });
  ok(label + ' /help lists ghost/speed/size', ['/ghost [on|off]', '/speed [multiplier]', '/size [multiplier]'].every((c) => help.rows.includes(c)), help.rows.join(', '));
  ok(label + ' /help card inside the viewport', help.top >= 0 && help.bottom <= help.vh + 1, JSON.stringify(help));
  if (shots) await page.screenshot({ path: shots + (label === 'mobile' ? '/help-updated-mobile.png' : '/help-updated-desktop.png') });
  // if the card scrolls, prove the last row (Close) is reachable
  await page.evaluate(() => document.querySelector('.help-card').scrollTo(0, 99999)); await sleep(100);
  const closeVisible = await page.evaluate(() => { const r = document.querySelector('.help-close').getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= 0; });
  ok(label + ' /help Close button reachable (scroll)', closeVisible, '');
  if (shots && label === 'mobile') await page.screenshot({ path: shots + '/help-updated-mobile-scrolled.png' });
  await page.keyboard.press('Escape'); await sleep(150);

  // --- perf ---
  await page.evaluate(() => window.__TR.inject({ thrust: 1, turn: 0.2 }));
  await sleep(3500);
  const fps = await page.evaluate(() => window.__TR.fps());
  ok(label + ' fps', fps > 45, Math.round(fps));
  ok(label + ' no console errors', errs.length === 0, errs.slice(0, 3).join(' || '));
  await ctx.close();
}

try {
  await run('desktop', { width: 1280, height: 800 }, false);
  await run('mobile', { width: 390, height: 844 }, true);
} catch (e) { ok('script', false, String(e).slice(0, 400)); }
console.table(report.map((r) => ({ check: r.name, ok: r.ok ? 'PASS' : 'FAIL', detail: r.detail.slice(0, 150) })));
console.log(report.every((r) => r.ok) ? 'ALL PASS (' + report.length + ')' : 'FAILURES: ' + report.filter((r) => !r.ok).length);
await browser.close(); srv.kill();
process.exit(report.every((r) => r.ok) ? 0 : 1);
