// Real-Chromium check of /nuke, /mines, /swap, /wind and /help (desktop + mobile). Needs 'npm run build' first.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const ROOT = new URL('..', import.meta.url).pathname;
const SH = ROOT + 'artifacts/';
mkdirSync(SH, { recursive: true });
const port = 4381;
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
for (let i = 0; i < 60; i++) {
  try { const r = await fetch('http://127.0.0.1:' + port + '/torpedo-riptide/'); if (r.ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 250));
}
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const out = {};
let failed = 0;
const ok = (r, name, cond, info = '') => { (r.checks ??= []).push((cond ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!cond) failed++; };
for (const [name, vp, dpr, touch] of [['desktop', { width: 1280, height: 800 }, 1, false], ['mobile', { width: 390, height: 844 }, 2, true]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto('http://127.0.0.1:' + port + '/torpedo-riptide/');
  await page.waitForTimeout(700);
  await page.evaluate(() => { localStorage.setItem('tr_tut_done_v1', '1'); window.__TR.start('Tester'); window.__TR.dismissTutorial(); });
  await page.waitForTimeout(600);
  const r = {};
  // Toasts are queued (1.7s each) since the Kraken/Challenges update, so read the command's own returned message.
  const run = async (cmd) => {
    if (touch) { await page.tap('.hud-cmd-btn'); await page.waitForTimeout(140); await page.keyboard.press('Escape'); }
    await page.waitForTimeout(60);
    const res = await page.evaluate((c) => window.__TR.runCommand(c), cmd);
    await page.waitForTimeout(160);
    return res;
  };
  const W = () => page.evaluate(() => {
    const w = window.__TR.world();
    const me = w.ships.find((s) => s.id === w.playerId);
    return {
      me: { x: me.x, y: me.y, hull: me.hull, alive: me.alive, angle: me.angle },
      others: w.ships.filter((s) => s.id !== me.id).map((s) => ({ id: s.id, name: s.name, x: s.x, y: s.y, alive: s.alive, sinking: s.sinking, hull: s.hull })),
      mines: (w.mines ?? []).map((m) => ({ id: m.id, x: m.x, y: m.y, life: m.life })),
      nukes: (w.nukes ?? []).length,
      wind: { angle: w.wind.angle, target: w.wind.targetAngle, strength: w.wind.strength },
      time: w.time,
    };
  });

  // Keep the player afloat during setup: nothing in this test relies on god mode.
  // ---- /help rows ----
  await run('/help');
  await page.waitForTimeout(300);
  r.help = await page.evaluate(() => [...document.querySelectorAll('.help-row .help-cmd')].map((e) => e.textContent).filter((t) => /nuke|mines|swap|wind/.test(t)));
  ok(r, '/help lists the four new commands', r.help.length === 4, JSON.stringify(r.help));
  await page.evaluate(() => { const row = [...document.querySelectorAll('.help-row')].find((el) => (el.querySelector('.help-cmd')?.textContent || '').includes('/nuke')); row?.scrollIntoView({ block: 'start' }); });
  await page.waitForTimeout(200);
  await page.screenshot({ path: SH + name + '-help.png' });
  // click-to-prefill
  await page.evaluate(() => { [...document.querySelectorAll('.help-row')].find((el) => (el.querySelector('.help-cmd')?.textContent || '').includes('/mines'))?.click(); });
  await page.waitForTimeout(250);
  r.prefill = await page.inputValue('#command-input').catch(() => null);
  ok(r, 'clicking a help row prefills the command bar', r.prefill === '/mines', String(r.prefill));
  await page.keyboard.press('Escape').catch(() => {});
  if (touch) await page.evaluate(() => document.querySelector('.command-bar')?.classList.add('hidden'));
  await page.waitForTimeout(200);

  // ---- /wind ----
  const w0 = await W();
  r.windFlip = await run('/wind flip');
  await page.waitForTimeout(3200);
  const w1 = await W();
  let dd = Math.abs((((w1.wind.angle - w0.wind.angle) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
  ok(r, '/wind flip turns the wind about 180 degrees', /Wind/.test(r.windFlip || '') && Math.abs(dd - Math.PI) < 0.9 || dd > 2.2, 'moved ' + dd.toFixed(2) + ' rad, toast=' + r.windFlip);
  r.windNe = await run('/wind ne');
  await page.waitForTimeout(3500);
  const w2 = await W();
  ok(r, '/wind ne points the arrow north-east', Math.abs(w2.wind.target - -Math.PI / 4) < 1e-6 && Math.abs(Math.atan2(Math.sin(w2.wind.angle + Math.PI / 4), Math.cos(w2.wind.angle + Math.PI / 4))) < 0.4, 'angle=' + w2.wind.angle.toFixed(2) + ' toast=' + r.windNe);
  r.windGale = await run('/wind gale');
  await page.waitForTimeout(2500);
  const w3 = await W();
  ok(r, '/wind gale blows harder', w3.wind.strength > 1.6, 'strength=' + w3.wind.strength.toFixed(2));
  await run('/wind auto');

  // ---- /mines ----
  r.mines = await run('/mines');
  await page.evaluate(() => { const w = window.__TR.world(); for (const s of w.ships) if (s.id !== w.playerId) s.freezeTimer = 4; });
  await page.waitForTimeout(1300);
  const m1 = await W();
  ok(r, '/mines lays 3 keg-mines', /Laid 3/.test(r.mines || '') && m1.mines.length >= 1, r.mines + ' afloat=' + m1.mines.length);
  await page.screenshot({ path: SH + name + '-mines.png' });
  // pull a bot onto the first mine and let it go off
  const botHull = await page.evaluate(() => {
    const w = window.__TR.world();
    const m = w.mines[0];
    const bot = w.ships.find((s) => s.isBot && s.alive && s.sinking === 0);
    bot.invuln = 0; bot.x = m.x; bot.y = m.y; bot.freezeTimer = 3; bot.vx = 0; bot.vy = 0;
    window.__botId = bot.id;
    return bot.hull;
  });
  await page.waitForTimeout(260);
  if (name === 'desktop') await page.screenshot({ path: SH + 'desktop-mine-blast.png' });
  await page.waitForTimeout(900);
  const m2 = await W();
  const botNow = await page.evaluate(() => { const b = window.__TR.world().ships.find((s) => s.id === window.__botId); return b ? { hull: b.hull, alive: b.alive } : null; });
  ok(r, 'a mine blows up when an enemy sails onto it', m2.mines.length < 3 && (!botNow || botNow.hull < botHull || !botNow.alive), 'mines left=' + m2.mines.length + ' bot hull ' + botHull + ' -> ' + (botNow && botNow.hull));
  ok(r, 'the owner is untouched by their own mines', m2.me.alive);
  r.minesClear = await run('/mines clear');
  await page.waitForTimeout(200);
  ok(r, '/mines clear removes them', (await W()).mines.length === 0, r.minesClear);

  // ---- /swap ----
  const s0 = await W();
  const near = s0.others.filter((o) => o.alive).sort((a, b) => Math.hypot(a.x - s0.me.x, a.y - s0.me.y) - Math.hypot(b.x - s0.me.x, b.y - s0.me.y))[0];
  r.swap = await run('/swap');
  const s1 = await W();
  const moved = Math.hypot(s1.me.x - near.x, s1.me.y - near.y);
  ok(r, '/swap puts you where the nearest ship was', /Swapped positions with/.test(r.swap || '') && moved < 160, 'off by ' + moved.toFixed(0) + ' toast=' + r.swap);
  const nm = near.name.replace(/\s*\[BOT\]\s*$/i, '').split(/\s+/)[0];
  await page.waitForTimeout(1700);
  r.swapNamed = await run('/swap ' + nm.toUpperCase());
  ok(r, '/swap <name> works case-insensitively', /Swapped positions with/.test(r.swapNamed || ''), r.swapNamed);

  // ---- /nuke ----
  await page.waitForTimeout(600);
  r.tpHere = await run('/tp here');
  await page.waitForTimeout(500);
  // Keep bots from shooting during the shot sequence.
  await page.evaluate(() => { for (const s of window.__TR.world().ships) if (s.id !== window.__TR.world().playerId) s.freezeTimer = 6; });
  const n0 = await W();
  r.nuke = await run('/nuke');
  r.nukeAgain = await run('/nuke');
  ok(r, '/nuke cooldown note shows when spammed', /moment/.test(r.nukeAgain || ''), r.nukeAgain);
  await page.waitForTimeout(900);
  if (name === 'desktop') await page.screenshot({ path: SH + 'desktop-nuke-blast.png' });
  for (let i = 0; i < 40; i++) {
    const n = await page.evaluate(() => (window.__TR.world().nukes ?? []).length);
    if (!n) break;
    await page.waitForTimeout(250);
  }
  // Bots respawn a couple of seconds after sinking, so take the lowest count seen while the wrecks settle.
  let alive = 99;
  let meAlive = true;
  for (let i = 0; i < 6; i++) {
    const w = await W();
    alive = Math.min(alive, w.others.filter((o) => o.alive).length);
    meAlive = meAlive && w.me.alive;
    await page.waitForTimeout(150);
  }
  const n1 = { me: { alive: meAlive } };
  ok(r, '/nuke sinks every enemy without god mode', /Nuke away/.test(r.nuke || '') && alive === 0 && n1.me.alive, 'alive others=' + alive + ' of ' + n0.others.filter((o) => o.alive).length + ' toast=' + r.nuke);
  await page.screenshot({ path: SH + name + '-nuke-after.png' });

  r.fps = await page.evaluate(() => window.__TR.fps());
  r.errs = errs;
  ok(r, 'no console or page errors', errs.length === 0, errs.join(' | ').slice(0, 300));
  out[name] = r;
  await ctx.close();
}
await browser.close();
srv.kill();
console.log(JSON.stringify(out, null, 2));
console.log(failed ? failed + ' FAILED' : 'ALL PASS');
process.exit(failed ? 1 : 0);
