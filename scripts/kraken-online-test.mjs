// Two-client online check: /kraken, shared boss HP, slams visible to the guest, kill bounty only for the killer.
// Run: npm run build && node scripts/kraken-online-test.mjs [roomIndex]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4293; const ROOM = Number(process.argv[2] || 461);
const ROOT = new URL('..', import.meta.url).pathname;
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
const URL_ = 'http://127.0.0.1:' + port + '/torpedo-riptide/';
for (let i = 0; i < 80; i++) { try { const r = await fetch(URL_); if (r.ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
async function client(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript((r) => { window.__TR_ROOM_START__ = r; localStorage.setItem('tr_tut_done_v1', '1'); }, ROOM);
  await page.goto(URL_);
  await page.waitForFunction(() => !!window.__TR);
  await page.evaluate(async (n) => { window.__TR.setDifficulty('easy'); await window.__TR.startOnline(n); }, name);
  return { page, errs };
}
const kr = (p) => p.evaluate(() => { const k = window.__TR.world()?.kraken; return k ? { x: Math.round(k.x), y: Math.round(k.y), hp: Math.round(k.hp), state: k.state, slams: k.slams.length } : null; });
const coins = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('tr_cosmetics_v1') || '{}').coins ?? 0);
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
try {
  const A = await client('Alpha');
  await sleep(1800);
  const B = await client('Bravo');
  await sleep(2800);
  for (let i = 0; i < 24; i++) {
    const ph = await Promise.all([A.page, B.page].map((p) => p.evaluate(() => window.__TR.online()?.phase)));
    if (ph.every((x) => x === 'playing')) break;
    for (const p of [A.page, B.page]) await p.evaluate(() => { window.__TR.shortenLobby(50); document.getElementById('btn-start-now')?.click(); });
    await sleep(450);
  }
  const hostIsA = await A.page.evaluate(() => window.__TR.online()?.host);
  const H = hostIsA ? A : B;
  const G = hostIsA ? B : A;
  await sleep(800);
  const coinsH0 = await coins(H.page);
  const coinsG0 = await coins(G.page);
  // Guest summons: the command rides to the host and the Kraken appears on both.
  const res = await G.page.evaluate(() => window.__TR.runCommand('/kraken'));
  await sleep(1200);
  const kh = await kr(H.page);
  const kg = await kr(G.page);
  check('guest /kraken works online', !!kh && !!kg, JSON.stringify({ res, kh, kg }));
  if (kh && kg) check('host and guest agree on position and hull', Math.abs(kh.x - kg.x) < 12 && Math.abs(kh.y - kg.y) < 12 && Math.abs(kh.hp - kg.hp) < 5);
  // Park the host ship by the Kraken so it has something to slam, then shoot.
  await H.page.evaluate(() => { const w = window.__TR.world(); const k = w.kraken; const me = w.ships.find((s) => s.id === w.playerId); const ang = Math.atan2(me.y - k.y, me.x - k.x); me.x = k.x + Math.cos(ang) * 330; me.y = k.y + Math.sin(ang) * 330; me.angle = ang + Math.PI; me.vx = me.vy = 0; me.invuln = 40; });
  await sleep(2600);
  let slamSeenGuest = false;
  for (let i = 0; i < 70 && !slamSeenGuest; i++) { const g = await kr(G.page); slamSeenGuest = !!g && g.slams > 0; await sleep(100); }
  check('guest sees the tentacle-slam ripple', slamSeenGuest);
  const hp0 = (await kr(H.page))?.hp ?? 0;
  for (let i = 0; i < 4; i++) {
    await H.page.evaluate(() => { const w = window.__TR.world(); const k = w.kraken; const me = w.ships.find((s) => s.id === w.playerId); me.angle = Math.atan2(k.y - me.y, k.x - me.x); me.torpedoCharges = 3; window.__TR.inject({ fireTorpedo: true }); });
    await sleep(150);
    await H.page.evaluate(() => window.__TR.inject({ fireTorpedo: false }));
    await sleep(500);
  }
  await sleep(500);
  const khp = await kr(H.page);
  const kgp = await kr(G.page);
  check('torpedoes from the host hurt the shared Kraken', !!khp && khp.hp < hp0 - 100, hp0 + ' -> ' + khp?.hp);
  check('guest sees the same hull value', !!kgp && !!khp && Math.abs(kgp.hp - khp.hp) <= 60, JSON.stringify({ khp, kgp }));
  // Dismiss from the guest.
  await G.page.evaluate(() => window.__TR.runCommand('/kraken off'));
  await sleep(1200);
  check('guest /kraken off dismisses it on both', (await kr(H.page)) === null && (await kr(G.page)) === null);
  // Summon again, host lands the killing blow: bounty only for the killer.
  await H.page.evaluate(() => window.__TR.runCommand('/kraken'));
  await sleep(3200);
  await H.page.evaluate(() => { const w = window.__TR.world(); w.kraken.hp = 6; });
  for (let i = 0; i < 4; i++) {
    await H.page.evaluate(() => { const w = window.__TR.world(); const k = w.kraken; if (!k) return; const me = w.ships.find((s) => s.id === w.playerId); const ang = Math.atan2(me.y - k.y, me.x - k.x); me.x = k.x + Math.cos(ang) * 250; me.y = k.y + Math.sin(ang) * 250; me.angle = ang + Math.PI; me.torpedoCharges = 3; me.invuln = 40; window.__TR.inject({ fireTorpedo: true }); });
    await sleep(150);
    await H.page.evaluate(() => window.__TR.inject({ fireTorpedo: false }));
    await sleep(450);
  }
  await sleep(1500);
  const cH = await coins(H.page);
  const cG = await coins(G.page);
  check('killer gets +500 Shipwright coins', cH - coinsH0 >= 500, String(cH - coinsH0));
  check('the other sailor is not paid the bounty', cG - coinsG0 === 0, String(cG - coinsG0));
  const gk = await kr(G.page);
  check('guest sees it sink', !gk || gk.state === 2, JSON.stringify(gk));
  const banner = await G.page.evaluate(() => document.querySelector('.callout-banner')?.textContent ?? '');
  console.log('guest banner text:', banner);
  const errs = [...A.errs, ...B.errs];
  check('0 console/page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  for (const p of [A.page, B.page]) await p.evaluate(() => window.__TR.leaveOnline()).catch(() => {});
} catch (e) { console.log('ERROR', String((e && e.stack) || e)); fails++; }
await browser.close(); srv.kill();
console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILED');
process.exit(fails ? 1 : 0);
