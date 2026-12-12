// Real-browser check for the Kraken and Match Challenges (desktop 1280x800 + mobile 390x844).
// Run: npm run build && node scripts/kraken-browser-test.mjs   (serves dist/ with vite preview)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const port = 4291;
const ROOT = new URL('..', import.meta.url).pathname;
const SH = ROOT + 'artifacts/';
mkdirSync(SH, { recursive: true });
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
const URL_ = 'http://127.0.0.1:' + port + '/torpedo-riptide/';
for (let i = 0; i < 80; i++) { try { const r = await fetch(URL_); if (r.ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const results = [];
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); results.push({ name, ok }); if (!ok) fails++; };
const FIXED = ['krakenSink', 'loot12', 'torp3'];

for (const [name, vp, dpr, touch] of [['desktop', { width: 1280, height: 800 }, 1, false], ['mobile', { width: 390, height: 844 }, 2, true]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript((ids) => {
    if (!localStorage.getItem('tr_challenges_v1')) localStorage.setItem('tr_challenges_v1', JSON.stringify({ ids }));
    localStorage.setItem('tr_tut_done_v1', '1');
  }, FIXED);
  await page.goto(URL_);
  await page.waitForTimeout(900);
  // Menu: Challenges card.
  const card = await page.evaluate(() => {
    const c = document.querySelector('.chal-card');
    if (!c) return null;
    const rows = [...c.querySelectorAll('.chal-list li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim());
    const r = c.getBoundingClientRect();
    return { rows, w: r.width, h: r.height, vis: r.bottom <= innerHeight + 4 };
  });
  check(name + ': menu shows the 3 Match Challenges', !!card && card.rows.length === 3, JSON.stringify(card?.rows));
  await page.evaluate(() => document.querySelector('.chal-card')?.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  await page.screenshot({ path: SH + (name === 'desktop' ? 'challenges-menu-desktop.png' : 'challenges-menu-mobile.png') });
  await page.evaluate(() => document.querySelector('.menu-overlay')?.scrollTo(0, 0));

  const coins0 = await page.evaluate(() => JSON.parse(localStorage.getItem('tr_cosmetics_v1') || '{}').coins ?? 0);
  await page.evaluate(() => { window.__TR.start('Tester'); window.__TR.dismissTutorial(); });
  await page.waitForTimeout(700);
  const run = async (cmd) => {
    if (touch) { await page.tap('.hud-cmd-btn'); await page.waitForTimeout(160); await page.fill('#command-input', cmd); await page.tap('.command-go'); }
    else { await page.keyboard.press('Slash'); await page.waitForTimeout(120); await page.keyboard.type(cmd.replace(/^\//, '')); await page.keyboard.press('Enter'); }
    await page.waitForTimeout(250);
    return await page.textContent('.quality-toast').catch(() => null);
  };
  const pill = await page.evaluate(() => { const p = document.querySelector('.chal-pill'); return p ? { t: p.textContent, vis: !p.closest('.hidden') && getComputedStyle(p).display !== 'none' } : null; });
  check(name + ': in-match challenges pill shows 0/3', !!pill && pill.vis && /0\/3/.test(pill.t), JSON.stringify(pill));

  const msg = await run('/kraken');
  check(name + ': /kraken answers', /Kraken/.test(msg || ''), String(msg));
  await page.waitForTimeout(300);
  const info = await page.evaluate(() => {
    const w = window.__TR.world();
    const k = w.kraken;
    const me = w.ships.find((s) => s.id === w.playerId);
    return { has: !!k, state: k?.state, hp: k?.hp, d: k ? Math.hypot(k.x - me.x, k.y - me.y) : null };
  });
  check(name + ': Kraken is afloat after /kraken', info.has, JSON.stringify(info));
  // Park the player 340 units from it, bow on.
  await page.evaluate(() => {
    const w = window.__TR.world();
    const k = w.kraken;
    const me = w.ships.find((s) => s.id === w.playerId);
    const ang = innerWidth < 700 ? Math.atan2(0.89, -0.45) : Math.atan2(me.y - k.y, me.x - k.x);
    me.x = k.x + Math.cos(ang) * 330; me.y = k.y + Math.sin(ang) * 330;
    me.angle = ang + Math.PI; me.vx = 0; me.vy = 0;
    me.godMode = false; me.invuln = 30; me.hull = me.maxHull;
    for (const s of w.ships) if (s.isBot) { s.x = k.x + 1500; s.y = k.y + 1500; }
  });
  await page.waitForTimeout(900);
  await page.screenshot({ path: SH + (name === 'desktop' ? 'kraken-rising-desktop.png' : 'kraken-rising-mobile.png') });
  await page.waitForTimeout(2200);
  const tel = await page.evaluate(() => { const k = window.__TR.world().kraken; return { state: k.state, slams: k.slams.length }; });
  check(name + ': Kraken surfaces and goes active', tel.state === 1, JSON.stringify(tel));
  // Wait for a tentacle ripple, shoot a little, screenshot the action.
  await page.evaluate(() => { window.__TR.inject({ fireTorpedo: true }); });
  await page.waitForTimeout(120);
  await page.evaluate(() => { window.__TR.inject({ fireTorpedo: false }); });
  let slamSeen = false;
  for (let i = 0; i < 40 && !slamSeen; i++) {
    await page.waitForTimeout(100);
    slamSeen = await page.evaluate(() => (window.__TR.world().kraken?.slams.length ?? 0) > 0);
  }
  check(name + ': Kraken telegraphs a tentacle slam', slamSeen);
  // Frame rate with the Kraken, its tentacles and ripples all on screen.
  const fps = await page.evaluate(async () => await new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else res(Math.round(n / ((performance.now() - t0) / 1000))); }; requestAnimationFrame(f); }));
  check(name + ': ~60fps with the Kraken on screen (rAF over 3s)', fps >= 54, 'fps ' + fps + ' (renderer ' + await page.evaluate(() => window.__TR.fps()) + ')');
  await page.waitForTimeout(700);
  await page.screenshot({ path: SH + (name === 'desktop' ? 'kraken-desktop.png' : 'kraken-mobile.png') });
  // Shoot it for real.
  const hp0 = await page.evaluate(() => window.__TR.world().kraken.hp);
  for (let i = 0; i < 6; i++) {
    await page.evaluate(() => { const w = window.__TR.world(); const k = w.kraken; const me = w.ships.find((s) => s.id === w.playerId); me.angle = Math.atan2(k.y - me.y, k.x - me.x); me.torpedoCharges = 3; window.__TR.inject({ fireTorpedo: true }); });
    await page.waitForTimeout(150);
    await page.evaluate(() => { window.__TR.inject({ fireTorpedo: false }); });
    await page.waitForTimeout(450);
  }
  const hp1 = await page.evaluate(() => window.__TR.world().kraken?.hp ?? 0);
  check(name + ': torpedoes hurt the Kraken', hp1 < hp0 - 100, hp0 + ' -> ' + hp1);
  const fpsA = await page.evaluate(() => window.__TR.fps());
  // Land the killing blow: Sink the Kraken + the 500 coin bounty.
  await page.evaluate(() => { const w = window.__TR.world(); w.kraken.hp = 6; });
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => { const w = window.__TR.world(); const k = w.kraken; if (!k || k.state === 2) return; const me = w.ships.find((s) => s.id === w.playerId); me.angle = Math.atan2(k.y - me.y, k.x - me.x); me.torpedoCharges = 3; me.invuln = 30; window.__TR.inject({ fireTorpedo: true }); });
    await page.waitForTimeout(150);
    await page.evaluate(() => { window.__TR.inject({ fireTorpedo: false }); });
    await page.waitForTimeout(350);
  }
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => ({
    kr: window.__TR.world().kraken?.state ?? 'gone',
    coins: JSON.parse(localStorage.getItem('tr_cosmetics_v1') || '{}').coins ?? 0,
    toast: document.querySelector('.quality-toast')?.textContent,
    pill: document.querySelector('.chal-pill')?.textContent,
  }));
  check(name + ': killing blow sinks the Kraken', after.kr === 2 || after.kr === 'gone', JSON.stringify(after));
  check(name + ': +500 Kraken bounty and +400 Sink the Kraken challenge deposited immediately', after.coins - coins0 >= 900, 'coins ' + coins0 + ' -> ' + after.coins);
  check(name + ': challenge pill counts it', /1\/3/.test(after.pill || ''), after.pill);
  await page.screenshot({ path: SH + (name === 'desktop' ? 'kraken-slain-desktop.png' : 'kraken-slain-mobile.png') });
  // Open the drawer.
  await page.evaluate(() => document.querySelector('.chal-pill').click());
  await page.waitForTimeout(250);
  const drawer = await page.evaluate(() => { const d = document.querySelector('.chal-drawer'); const r = d.getBoundingClientRect(); const hb = document.querySelector('.hud-bars').getBoundingClientRect(); const lb = document.querySelector('.hud-leaderboard').getBoundingClientRect(); const ov = (a, b) => !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom); return { rows: d.querySelectorAll('.chal-row').length, overHull: ov(r, hb), overBoard: ov(r, lb), vis: r.width > 0 }; });
  check(name + ': drawer lists 3 and never covers Hull or Rankings', drawer.rows === 3 && drawer.vis && !drawer.overHull && !drawer.overBoard, JSON.stringify(drawer));
  await page.screenshot({ path: SH + (name === 'desktop' ? 'challenges-drawer-desktop.png' : 'challenges-drawer-mobile.png') });
  await page.evaluate(() => document.querySelector('.chal-pill').click());
  // Match over: summary lists the completed challenge.
  await page.evaluate(() => { const w = window.__TR.world(); w.gameOver = true; });
  await page.waitForTimeout(2600);
  const sum = await page.evaluate(() => { const s = document.querySelector('.chal-summary'); return s ? s.textContent.replace(/\s+/g, ' ').trim() : null; });
  check(name + ': match-over card lists completed challenges and coins', !!sum && /Sink the Kraken/.test(sum) && /400/.test(sum), String(sum));
  await page.screenshot({ path: SH + (name === 'desktop' ? 'challenges-summary-desktop.png' : 'challenges-summary-mobile.png') });
  const nextIds = await page.evaluate(() => JSON.parse(localStorage.getItem('tr_challenges_v1')).ids);
  check(name + ': a fresh set is rolled for the next match', nextIds.length === 3 && nextIds.join() !== FIXED.join(), nextIds.join());
  check(name + ': 0 console/page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await ctx.close();
}
// Reduced motion: the Kraken still draws, but its tentacles barely writhe and nothing errors.
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript(() => localStorage.setItem('tr_tut_done_v1', '1'));
  await page.goto(URL_);
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__TR.start('Tester'); window.__TR.dismissTutorial(); });
  await page.waitForTimeout(500);
  await page.keyboard.press('Slash'); await page.waitForTimeout(120); await page.keyboard.type('kraken'); await page.keyboard.press('Enter');
  await page.waitForTimeout(3600);
  await page.evaluate(() => { const w = window.__TR.world(); const k = w.kraken; const me = w.ships.find((s) => s.id === w.playerId); me.x = k.x - 360; me.y = k.y + 20; me.invuln = 30; k.atkTimer = 99; });
  await page.waitForTimeout(500);
  await page.screenshot({ path: SH + 'kraken-reduced-motion-desktop.png' });
  const rm = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  check('reduced motion: Kraken draws with the preference on, 0 errors', rm && errs.length === 0, errs.slice(0, 2).join(' | '));
  await ctx.close();
}
await browser.close();
srv.kill();
console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILED');
process.exit(fails ? 1 : 0);
