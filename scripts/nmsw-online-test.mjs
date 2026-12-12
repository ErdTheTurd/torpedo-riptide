// Two real browser clients (host + guest) over the existing online channel: the guest runs /mines, /swap, /wind and /nuke.
// Needs 'npm run build' first and network access to the lobby service. Usage: node scripts/nmsw-online-test.mjs [room]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const ROOT = new URL('..', import.meta.url).pathname;
const port = 4385;
// Rooms are 1..40 (ROOM_POOL_SIZE); anything higher is silently clamped to 40, so refuse it instead of colliding with other tests.
const ROOM = Number(process.argv[2] || 33);
if (!Number.isInteger(ROOM) || ROOM < 1 || ROOM > 40) { console.error('room must be an integer from 1 to 40, got ' + process.argv[2]); process.exit(2); }
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { const r = await fetch('http://127.0.0.1:' + port + '/torpedo-riptide/'); if (r.ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
async function client(name) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 640 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript((r) => { window.__TR_ROOM_START__ = r; localStorage.setItem('tr_tut_done_v1', '1'); }, ROOM);
  await page.goto('http://127.0.0.1:' + port + '/torpedo-riptide/');
  await page.waitForFunction(() => !!window.__TR);
  await page.evaluate(async (n) => { window.__TR.setDifficulty('easy'); await window.__TR.startOnline(n); }, name);
  await page.waitForSelector('#team-picker .team-btn[data-team="2"]', { state: 'attached', timeout: 10000 });
  await page.evaluate(() => document.querySelector('#team-picker .team-btn[data-team="2"]').click());
  await sleep(700);
  return { page, errs };
}
const WORLD = 3400;
const wd = (d) => { d %= WORLD; if (d > WORLD / 2) d -= WORLD; if (d < -WORLD / 2) d += WORLD; return d; };
const dist = (a, b) => Math.hypot(wd(a.x - b.x), wd(a.y - b.y));
const view = (page) => page.evaluate(() => {
  const w = window.__TR.world();
  const me = w.ships.find((s) => s.id === w.playerId);
  return {
    me: { id: me.id, name: me.name, x: me.x, y: me.y, alive: me.alive, hull: me.hull },
    ships: w.ships.map((s) => ({ id: s.id, name: s.name, bot: s.isBot, alive: s.alive && s.sinking === 0, x: s.x, y: s.y })),
    mines: (w.mines ?? []).map((m) => ({ id: m.id, x: m.x, y: m.y })),
    wind: w.wind.angle,
  };
});
const rep = { room: ROOM, checks: [] };
let failed = 0;
const ok = (n, c, i = '') => { rep.checks.push((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); if (!c) failed++; };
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
  rep.host = hostIsA ? 'Alpha' : 'Bravo';
  await sleep(900);

  // /mines from the guest: the host lays them, the guest sees them in snapshots.
  rep.guestMines = await G.page.evaluate(() => window.__TR.runCommand('/mines 3'));
  await sleep(1200);
  const hm = await view(H.page);
  const gm = await view(G.page);
  ok('guest /mines: host sim holds the mines', hm.mines.length >= 1, 'host=' + hm.mines.length + ' guest=' + gm.mines.length);
  ok('guest /mines: guest renders the same mines from snapshots', gm.mines.length === hm.mines.length && gm.mines.every((m) => hm.mines.some((h) => h.id === m.id && dist(h, m) < 2)), JSON.stringify(gm.mines.map((m) => m.id)));
  await G.page.screenshot({ path: ROOT + 'artifacts/online-guest-mines.png' });
  await G.page.evaluate(() => window.__TR.runCommand('/mines clear'));
  await sleep(700);
  ok('guest /mines clear removes them on both', (await view(H.page)).mines.length === 0 && (await view(G.page)).mines.length === 0);

  // /swap: guest swaps with the host's ship by name.
  const hostName = (await view(H.page)).me.name;
  const g0 = await view(G.page);
  const h0 = await view(H.page);
  const hostPos = h0.me;
  rep.swap = await G.page.evaluate((n) => window.__TR.runCommand('/swap ' + n), hostName);
  await sleep(1100);
  const h1 = await view(H.page);
  const g1 = await view(G.page);
  const guestOnHost = h1.ships.find((s) => s.name === g0.me.name);
  const hostOnGuest = g1.ships.find((s) => s.name === hostName);
  ok('guest /swap <host>: guest lands where the host was (host view)', guestOnHost && dist(guestOnHost, hostPos) < 140, guestOnHost ? 'off ' + Math.round(dist(guestOnHost, hostPos)) : 'missing');
  ok('guest /swap <host>: host lands where the guest was (guest view)', hostOnGuest && dist(hostOnGuest, g0.me) < 140, hostOnGuest ? 'off ' + Math.round(dist(hostOnGuest, g0.me)) : 'missing');
  ok('guest and host views agree after the swap', guestOnHost && dist(guestOnHost, g1.me) < 120, guestOnHost ? 'delta ' + Math.round(dist(guestOnHost, g1.me)) : '');

  // /wind from the guest.
  await G.page.evaluate(() => window.__TR.runCommand('/wind sw'));
  await sleep(4500);
  const hw = (await view(H.page)).wind;
  const gw = (await view(G.page)).wind;
  const off = (a) => Math.abs(Math.atan2(Math.sin(a - (3 * Math.PI) / 4), Math.cos(a - (3 * Math.PI) / 4)));
  ok('guest /wind sw: host and guest compasses both turn to SW', off(hw) < 0.35 && off(gw) < 0.35, 'host ' + hw.toFixed(2) + ' guest ' + gw.toFixed(2));

  // /nuke from the guest. Both humans picked Red in the lobby; /friendly on makes the host a protected teammate.
  await G.page.evaluate(() => window.__TR.runCommand('/friendly on'));
  await sleep(800);
  rep.teams = (await H.page.evaluate(() => window.__TR.world().ships.filter((s) => !s.isBot).map((s) => s.team)));
  const hostHullBefore = (await view(H.page)).me.hull;
  const botsBefore = (await view(H.page)).ships.filter((s) => s.bot && s.alive).map((s) => s.id);
  rep.botsBefore = botsBefore.length;
  rep.nuke = await G.page.evaluate(() => window.__TR.runCommand('/nuke'));
  await sleep(1300);
  await G.page.screenshot({ path: ROOT + 'artifacts/online-guest-nuke.png' });
  await sleep(3200);
  const hn = await view(H.page);
  const gn = await view(G.page);
  const botsAliveHost = hn.ships.filter((s) => botsBefore.includes(s.id) && s.alive).length;
  const botsAliveGuest = gn.ships.filter((s) => botsBefore.includes(s.id) && s.alive).length;
  ok('guest /nuke: every bot that was afloat sinks on the host', botsAliveHost === 0, 'survivors ' + botsAliveHost + ' of ' + botsBefore.length);
  ok('guest /nuke: the guest sees the sinkings too', botsAliveGuest === 0, 'survivors ' + botsAliveGuest);
  ok('guest /nuke: the guest survives', gn.me.alive);
  ok('guest /nuke: the /friendly teammate host survives with no damage', hn.me.alive && hn.me.hull >= hostHullBefore, 'hull ' + hostHullBefore + ' -> ' + hn.me.hull);
  rep.errs = [...A.errs, ...B.errs].slice(0, 8);
  ok('no console or page errors on either client', rep.errs.length === 0, rep.errs.join(' | ').slice(0, 300));
  for (const p of [A.page, B.page]) await p.evaluate(() => window.__TR.leaveOnline()).catch(() => {});
} catch (e) { rep.error = String((e && e.stack) || e); failed++; }
console.log(JSON.stringify(rep, null, 1));
console.log(failed ? failed + ' FAILED' : 'ALL PASS');
await browser.close(); srv.kill(); process.exit(failed ? 1 : 0);
