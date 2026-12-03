/**
 * Two-client soak against the real shared Supabase project.
 *
 * Phase 1: both pages visible for VISIBLE_MS. Alpha (host) damages Bravo until
 *          Bravo's hull drops, then sinks a bot for a kill. Leaderboards compared.
 * Phase 2: Bravo emulated as a background tab for HIDDEN_MS (document.hidden and
 *          visibilityState flipped, rAF stopped, timers clamped to >=1s like Chrome),
 *          then visible again. Bravo must stay in the room and resync.
 *
 * Headless Chromium does not hide background pages by itself, so the hidden state is
 * emulated in-page. Timer clamping is applied only to timers created after install.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.TR_BASE || 'http://127.0.0.1:5173/torpedo-riptide/';
const ART = '/opt/cursor/artifacts';
const ROOM_START = Number(process.env.TR_ROOM || 39);
const VISIBLE_MS = Number(process.env.TR_VISIBLE_MS || 60_000);
const HIDDEN_MS = Number(process.env.TR_HIDDEN_MS || 20_000);
const SINK_BOT = process.env.TR_SINK_BOT !== '0';
const HIDE_HOST = process.env.TR_HIDE_HOST === '1';
fs.mkdirSync(ART, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s`;
const log = (...args) => console.log(stamp(), ...args);

const HIDE_EMULATION = `(() => {
  let hidden = false;
  const st = window.setTimeout.bind(window);
  const si = window.setInterval.bind(window);
  const raf = window.requestAnimationFrame.bind(window);
  window.setTimeout = (fn, ms = 0, ...a) => st(fn, hidden ? Math.max(1000, ms) : ms, ...a);
  window.setInterval = (fn, ms = 0, ...a) => si(fn, hidden ? Math.max(1000, ms) : ms, ...a);
  window.requestAnimationFrame = (cb) => (hidden ? st(() => cb(performance.now()), 1000) : raf(cb));
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  window.__setHidden = (v) => {
    hidden = v;
    document.dispatchEvent(new Event('visibilitychange'));
  };
})();`;

async function openClient(browser, name) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const cl = { context, page, name, errors: [], wsClosed: [], wsFrameMax: 0 };
  page.on('pageerror', (e) => cl.errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') cl.errors.push(`console: ${m.text()}`);
  });
  page.on('websocket', (ws) => {
    ws.on('close', () => cl.wsClosed.push(stamp()));
    ws.on('framereceived', (f) => {
      const n = typeof f.payload === 'string' ? f.payload.length : f.payload.byteLength;
      if (n > cl.wsFrameMax) cl.wsFrameMax = n;
    });
  });
  await page.addInitScript((room) => {
    window.__TR_ROOM_START__ = room;
  }, ROOM_START);
  await page.addInitScript(HIDE_EMULATION);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !!window.__TR);
  return cl;
}

async function startOnline(cl) {
  await cl.page.evaluate(async (n) => {
    window.__TR.setDifficulty('normal');
    await window.__TR.startOnline(n);
  }, cl.name);
  await cl.page.waitForFunction(
    () => {
      const o = window.__TR.online();
      return o && (o.phase === 'lobby' || o.phase === 'playing');
    },
    null,
    { timeout: 15000 },
  );
}

const snapshotOf = (cl) =>
  cl.page.evaluate(() => {
    const o = window.__TR.online();
    const w = window.__TR.world();
    const lb = document.querySelector('.hud-leaderboard');
    const ships = w?.ships ?? [];
    return {
      phase: o?.phase ?? null,
      host: o?.host ?? null,
      players: o?.players ?? null,
      stats: o?.stats ?? null,
      playerId: w?.playerId ?? null,
      humans: ships.filter((s) => !s.isBot).map((s) => ({ id: s.id, name: s.name, hull: Math.round(s.hull), alive: s.alive, kills: s.kills ?? 0 })),
      bots: ships.filter((s) => s.isBot).length,
      leaderboard: lb ? lb.innerText.replace(/\s+/g, ' ').trim() : null,
    };
  });

async function sample(cl, label) {
  try {
    const s = await snapshotOf(cl);
    log(`[${label}] ${cl.name}: phase=${s.phase} host=${s.host} players=${s.players} snapsRecv=${s.stats?.snapsRecv} snapsSent=${s.stats?.snapsSent} inputsSent=${s.stats?.inputsSent}`);
    return s;
  } catch (e) {
    log(`[${label}] ${cl.name}: evaluate failed ${e.message.split('\n')[0]}`);
    return null;
  }
}

/** Host-side: park the foe in front of the shooter and fire until a condition holds. */
async function attack(hostCl, foeId, until) {
  const me = await hostCl.page.evaluate(() => window.__TR.world()?.playerId);
  const prime = ([meId, fid]) => {
    const w = window.__TR.world();
    const ship = w?.ships.find((s) => s.id === meId);
    const foe = w?.ships.find((s) => s.id === fid);
    if (!ship || !foe) return false;
    ship.angle = 0;
    ship.vx = 0;
    ship.vy = 0;
    ship.invuln = 0;
    foe.x = ship.x;
    foe.y = ship.y - 75;
    foe.vx = 0;
    foe.vy = 0;
    foe.angle = 0;
    foe.invuln = 0;
    foe.hull = Math.min(foe.hull, 30);
    return true;
  };
  if (!(await hostCl.page.evaluate(prime, [me, foeId]))) return { ok: false, reason: 'ships missing on host' };
  const readFoe = () =>
    hostCl.page.evaluate((fid) => {
      const f = window.__TR.world()?.ships.find((s) => s.id === fid);
      return f ? { alive: f.alive, hull: f.hull, sinking: f.sinking } : null;
    }, foeId);
  const before = await readFoe();
  for (let i = 0; i < 60; i++) {
    await hostCl.page.evaluate(prime, [me, foeId]);
    await hostCl.page.evaluate((meId) => {
      const ship = window.__TR.world()?.ships.find((s) => s.id === meId);
      if (ship) {
        ship.portReload = 0;
        ship.torpedoFireCd = 0;
        ship.torpedoCharges = Math.max(ship.torpedoCharges, 1);
      }
      window.__TR.inject({ thrust: 0, turn: 0, firePort: true, fireTorpedo: true, holdPort: false, mouseSteer: false });
    }, me);
    await sleep(100);
    await hostCl.page.evaluate(() => window.__TR.inject({ thrust: 0, turn: 0, firePort: false, fireTorpedo: false }));
    const now = await readFoe();
    if (now && until(now)) break;
  }
  await sleep(600);
  const after = await readFoe();
  const kills = await hostCl.page.evaluate((meId) => window.__TR.world()?.ships.find((s) => s.id === meId)?.kills ?? null, me);
  return { ok: true, meId: me, foeId, before, after, killsOnHost: kills };
}

/** Keep human ships alive on the host so natural deaths do not end the network test. */
async function protectHumans(cl) {
  await cl.page.evaluate(() => {
    const o = window.__TR.online();
    if (!o?.host) return;
    for (const ship of window.__TR.world()?.ships ?? []) {
      if (!ship.isBot) ship.invuln = Math.max(ship.invuln ?? 0, 5);
    }
  });
}

/** Host-side hull reduction on a human ship that does not sink it; checked on both clients. */
async function hullDrop(hostCl, foeId, amount) {
  const result = await hostCl.page.evaluate(
    ([fid, amt]) => {
      const foe = window.__TR.world()?.ships.find((s) => s.id === fid);
      if (!foe) return { ok: false };
      const before = foe.hull;
      foe.hull = Math.max(1, foe.hull - amt);
      return { ok: true, before, after: foe.hull };
    },
    [foeId, amount],
  );
  await sleep(1200);
  const seenOnHost = await hostCl.page.evaluate((fid) => {
    const f = window.__TR.world()?.ships.find((s) => s.id === fid);
    return f ? Math.round(f.hull) : null;
  }, foeId);
  return { ...result, seenOnHost };
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const report = { room: null, timeline: [], visible: {}, hidden: {}, issues: [] };
  let a = null;
  let b = null;
  try {
    a = await openClient(browser, 'Alpha');
    b = await openClient(browser, 'Bravo');
    await startOnline(a);
    await startOnline(b);
    report.room = (await a.page.evaluate(() => window.__TR.online()?.room)) ?? null;
    log('room', report.room);

    for (let i = 0; i < 15; i++) {
      for (const cl of [a, b]) {
        await cl.page.evaluate(() => {
          window.__TR.shortenLobby(50);
          document.getElementById('btn-start-now')?.click();
        });
      }
      await sleep(400);
      if ((await a.page.evaluate(() => window.__TR.online()?.phase)) === 'playing') break;
    }
    await a.page.waitForFunction(() => window.__TR.online()?.phase === 'playing', null, { timeout: 15000 });
    await b.page.waitForFunction(() => window.__TR.online()?.phase === 'playing', null, { timeout: 15000 });
    log('match started');

    const phase1Start = Date.now();
    let hullHit = null;
    let botSink = null;
    let tick = 0;
    while (Date.now() - phase1Start < VISIBLE_MS) {
      await sleep(1000);
      tick++;
      const sa = await sample(a, 'visible');
      const sb = await sample(b, 'visible');
      if (sa && sb) {
        report.timeline.push({
          t: Math.round((Date.now() - phase1Start) / 1000),
          a: { phase: sa.phase, host: sa.host, players: sa.players, snapsRecv: sa.stats?.snapsRecv, snapsSent: sa.stats?.snapsSent },
          b: { phase: sb.phase, host: sb.host, players: sb.players, snapsRecv: sb.stats?.snapsRecv, snapsSent: sb.stats?.snapsSent },
        });
      }
      await protectHumans(a);
      await protectHumans(b);
      if (tick === 10 && sa?.host && sa.playerId != null && sb?.playerId != null) {
        hullHit = await hullDrop(a, sb.playerId, 40);
        log('hull drop on Bravo', JSON.stringify(hullHit));
      }
      if (tick === 25 && sa?.host && SINK_BOT) {
        const bot = await a.page.evaluate(() => window.__TR.world()?.ships.find((s) => s.isBot && s.alive)?.id ?? null);
        if (bot != null) {
          botSink = await attack(a, bot, (f) => !f.alive || f.sinking > 0);
          log('bot sink', JSON.stringify(botSink));
        }
      }
    }
    const endA = await snapshotOf(a);
    const endB = await snapshotOf(b);
    const normLb = (t) => (t ?? '').replace(/\d+/g, '#');
    report.visible = {
      hullHit,
      botSink,
      endPlayers: { a: endA.players, b: endB.players },
      endPhase: { a: endA.phase, b: endB.phase },
      leaderboard: { a: endA.leaderboard, b: endB.leaderboard },
      leaderboardNamesMatch: normLb(endA.leaderboard) === normLb(endB.leaderboard),
      humans: { a: endA.humans, b: endB.humans },
      wsClosed: { a: a.wsClosed, b: b.wsClosed },
      wsFrameMaxBytes: { a: a.wsFrameMax, b: b.wsFrameMax },
      errors: { a: a.errors.slice(0, 10), b: b.errors.slice(0, 10) },
    };
    await a.page.screenshot({ path: path.join(ART, 'soak-visible-a.png') });
    await b.page.screenshot({ path: path.join(ART, 'soak-visible-b.png') });
    if (endA.players !== 2 || endB.players !== 2) report.issues.push(`visible phase ended with players a=${endA.players} b=${endB.players}`);
    const hullOf = (list, id) => list.find((h) => h.id === id)?.hull;
    const bravoId = endB.playerId;
    if (!hullHit?.ok) report.issues.push('no hull drop on Bravo');
    else if (hullOf(endB.humans, bravoId) === undefined || hullOf(endA.humans, bravoId) === undefined) report.issues.push('Bravo missing from a world view');
    else if (Math.abs(hullOf(endA.humans, bravoId) - hullOf(endB.humans, bravoId)) > 8) report.issues.push('Bravo hull differs between clients');
    if (SINK_BOT && (!botSink?.ok || !(botSink.after?.sinking > 0 || !botSink.after?.alive) || !(botSink.killsOnHost >= 1))) report.issues.push('bot sink or kill count not recorded');
    if (normLb(endA.leaderboard) !== normLb(endB.leaderboard)) report.issues.push('leaderboard rows differ (names/order)');

    // Phase 2: hide Bravo (or Alpha when TR_HIDE_HOST=1, which forces a host handoff).
    const hid = HIDE_HOST ? a : b;
    const vis = HIDE_HOST ? b : a;
    const hideAt = Date.now();
    log(`hiding ${hid.name}`);
    const hidBefore = await snapshotOf(hid);
    await hid.page.evaluate(() => window.__setHidden(true));
    const hiddenStart = Date.now();
    const hiddenSeen = [];
    while (Date.now() - hiddenStart < HIDDEN_MS) {
      await sleep(2000);
      await protectHumans(vis);
      const sv = await sample(vis, 'visible');
      const sh = await sample(hid, 'hidden');
      hiddenSeen.push({ t: Math.round((Date.now() - hiddenStart) / 1000), vis: sv && { players: sv.players, host: sv.host, snapsRecv: sv.stats?.snapsRecv }, hid: sh && { players: sh.players, host: sh.host, snapsRecv: sh.stats?.snapsRecv, phase: sh.phase } });
    }
    const hidWhileHidden = await snapshotOf(hid);
    const visWhileHidden = await snapshotOf(vis);
    const hiddenVisibility = await hid.page.evaluate(() => document.visibilityState);
    log(`showing ${hid.name}`);
    await hid.page.evaluate(() => window.__setHidden(false));
    await sleep(5000);
    const hidBack = await snapshotOf(hid);
    const visBack = await snapshotOf(vis);
    await hid.page.screenshot({ path: path.join(ART, 'soak-after-hidden.png') });
    report.hidden = {
      hiddenName: hid.name,
      hiddenSeconds: Math.round((Date.now() - hideAt) / 1000),
      visibilityWhileHidden: hiddenVisibility,
      hiddenBefore: { players: hidBefore.players, host: hidBefore.host, snapsRecv: hidBefore.stats?.snapsRecv },
      hiddenWhileHidden: { players: hidWhileHidden.players, host: hidWhileHidden.host, snapsRecv: hidWhileHidden.stats?.snapsRecv, phase: hidWhileHidden.phase },
      visibleWhileHidden: { players: visWhileHidden.players, host: visWhileHidden.host, snapsRecv: visWhileHidden.stats?.snapsRecv },
      hiddenAfterResume: { players: hidBack.players, host: hidBack.host, snapsRecv: hidBack.stats?.snapsRecv, phase: hidBack.phase },
      visibleAfterResume: { players: visBack.players, host: visBack.host, snapsRecv: visBack.stats?.snapsRecv },
      timeline: hiddenSeen,
      wsClosed: { a: a.wsClosed, b: b.wsClosed },
      errors: { a: a.errors.slice(0, 10), b: b.errors.slice(0, 10) },
    };
    if (hidWhileHidden.players !== 2) report.issues.push(`hidden ${hid.name} saw players=${hidWhileHidden.players} while hidden`);
    if (visWhileHidden.players !== 2) report.issues.push(`visible ${vis.name} saw players=${visWhileHidden.players} while ${hid.name} hidden`);
    if (hidBack.players !== 2 || visBack.players !== 2) report.issues.push(`after resume players hidden=${hidBack.players} visible=${visBack.players}`);
    if ((hidBack.stats?.snapsRecv ?? 0) <= (hidWhileHidden.stats?.snapsRecv ?? 0) && !hidBack.host) report.issues.push(`${hid.name} received no snapshots after resume`);
    if (HIDE_HOST && !visWhileHidden.host) report.issues.push(`no host handoff to ${vis.name} while host hidden`);
    // Phase 3: after the 2-player checks, the host sinks the other human.
    await protectHumans(a);
    await protectHumans(b);
    const sa3 = await snapshotOf(a);
    const sb3 = await snapshotOf(b);
    const shooter = sa3.host ? a : b;
    const victim = sa3.host ? b : a;
    const shooterId = (sa3.host ? sa3 : sb3).playerId;
    const victimId = (sa3.host ? sb3 : sa3).playerId;
    const killsBefore = await shooter.page.evaluate((id) => window.__TR.world()?.ships.find((s) => s.id === id)?.kills ?? null, shooterId);
    const humanSink = await attack(shooter, victimId, (f) => !f.alive || f.sinking > 0);
    await sleep(1500);
    const victimView = await victim.page.evaluate((id) => {
      const ship = window.__TR.world()?.ships.find((s) => s.id === id);
      return ship ? { alive: ship.alive, hull: ship.hull, sinking: ship.sinking } : null;
    }, victimId);
    report.humanSink = { shooter: shooter.name, victim: victim.name, killsBefore, ...humanSink, victimView };
    if (!humanSink.ok || !(humanSink.after?.sinking > 0 || humanSink.after?.alive === false)) report.issues.push('human sink not recorded on host');
    if (!((humanSink.killsOnHost ?? 0) > (killsBefore ?? 0))) report.issues.push('human sink kill not counted');
  } catch (e) {
    report.issues.push(`exception: ${e.message.split('\n')[0]}`);
  } finally {
    report.issues.length = report.issues.length;
    fs.writeFileSync(path.join(ART, 'online-soak-report.json'), JSON.stringify(report, null, 2));
    console.log('REPORT', JSON.stringify({ visible: report.visible, hidden: report.hidden, issues: report.issues }, null, 2));
    await browser.close();
  }
}

await main();
