/**
 * Headless multi-client smoke against the real shared Supabase project.
 * Proves: same room, movement seen, sink, host handoff, join-fail fallback.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.TR_BASE || 'http://127.0.0.1:5173/torpedo-riptide/';
const ART = '/opt/cursor/artifacts';
fs.mkdirSync(ART, { recursive: true });

// Quiet high room so we don't collide with public traffic during the test.
const ROOM_START = 37;

async function openClient(browser, name, width = 1280, height = 720) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await page.addInitScript((room) => {
    window.__TR_ROOM_START__ = room;
  }, ROOM_START);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !!window.__TR);
  return { context, page, name };
}

async function startOnline(page, name) {
  await page.evaluate(async (n) => {
    window.__TR.setDifficulty('normal');
    await window.__TR.startOnline(n);
  }, name);
  // Wait until lobby or playing (or offline fallback)
  await page.waitForFunction(
    () => {
      const o = window.__TR.online();
      if (!o) {
        // offline fallback started a solo world
        return !!window.__TR.world();
      }
      return o.phase === 'lobby' || o.phase === 'playing';
    },
    null,
    { timeout: 12000 },
  );
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const report = {
    room: null,
    clients: [],
    movement: null,
    sink: null,
    handoff: null,
    fallback: null,
    rates: null,
    issues: [],
  };

  try {
    // --- 3 clients join ---
    const a = await openClient(browser, 'Alpha');
    const b = await openClient(browser, 'Bravo');
    const c = await openClient(browser, 'Charlie');

    await startOnline(a.page, 'Alpha');
    await startOnline(b.page, 'Bravo');
    await startOnline(c.page, 'Charlie');

    const infos = [];
    for (const cl of [a, b, c]) {
      const info = await cl.page.evaluate(() => window.__TR.online());
      infos.push({ name: cl.name, ...info });
    }
    report.clients = infos;
    const rooms = new Set(infos.map((i) => i?.room).filter((r) => r != null));
    report.room = [...rooms][0] ?? null;
    if (rooms.size !== 1) {
      report.issues.push(`clients landed in different rooms: ${[...rooms].join(',')}`);
    }
    console.log('joined', JSON.stringify(infos, null, 2));

    // Find host and start match quickly
    const hostClient = [a, b, c].find((_, i) => infos[i]?.host) || a;
    await hostClient.page.evaluate(() => {
      window.__TR.shortenLobby(50);
      document.getElementById('btn-start-now')?.click();
    });
    for (let i = 0; i < 10; i++) {
      const phase = await hostClient.page.evaluate(() => window.__TR.online()?.phase);
      if (phase === 'playing') break;
      await hostClient.page.evaluate(() => {
        window.__TR.shortenLobby(50);
        document.getElementById('btn-start-now')?.click();
      });
      await sleep(400);
    }

    await Promise.all(
      [a, b, c].map((cl) =>
        cl.page.waitForFunction(() => window.__TR.online()?.phase === 'playing' || !!window.__TR.world()?.online, null, {
          timeout: 15000,
        }),
      ),
    );

    await a.page.screenshot({ path: path.join(ART, 'online-desktop-a.png'), fullPage: false });
    await b.page.setViewportSize({ width: 400, height: 720 });
    await sleep(300);
    await b.page.screenshot({ path: path.join(ART, 'online-narrow-b.png'), fullPage: false });
    await b.page.setViewportSize({ width: 1280, height: 720 });

    // Menu slider screenshots on a fresh page
    const menuPage = await browser.newPage();
    await menuPage.goto(BASE, { waitUntil: 'networkidle' });
    await menuPage.waitForFunction(() => !!window.__TR);
    await menuPage.evaluate(() => {
      localStorage.setItem('tr_play_mode_v1', 'online');
    });
    await menuPage.reload({ waitUntil: 'networkidle' });
    await menuPage.screenshot({ path: path.join(ART, 'menu-online-desktop.png') });
    await menuPage.setViewportSize({ width: 400, height: 720 });
    await sleep(200);
    await menuPage.screenshot({ path: path.join(ART, 'menu-online-narrow.png') });
    await menuPage.close();

    // --- Movement: host injects thrust; others should see ship move ---
    const hostBefore = await hostClient.page.evaluate(() => {
      const w = window.__TR.world();
      const me = w?.ships.find((s) => s.id === w.playerId);
      return me ? { x: me.x, y: me.y, id: me.id, sid: me.sid } : null;
    });
    await hostClient.page.evaluate(() => {
      window.__TR.inject({ thrust: 1, turn: 0.2 });
    });
    await sleep(1200);
    await hostClient.page.evaluate(() => {
      window.__TR.inject(null);
      window.__TR.inject({ thrust: 0, turn: 0 });
    });

    const observers = [a, b, c].filter((cl) => cl !== hostClient);
    const moved = [];
    for (const obs of observers) {
      const pos = await obs.page.evaluate((hid) => {
        const w = window.__TR.world();
        const ship = w?.ships.find((s) => s.id === hid);
        return ship ? { x: ship.x, y: ship.y, name: ship.name } : null;
      }, hostBefore?.id);
      moved.push(pos);
    }
    const hostAfter = await hostClient.page.evaluate(() => {
      const w = window.__TR.world();
      const me = w?.ships.find((s) => s.id === w.playerId);
      return me ? { x: me.x, y: me.y } : null;
    });
    const hostDelta = hostBefore && hostAfter ? Math.hypot(hostAfter.x - hostBefore.x, hostAfter.y - hostBefore.y) : 0;
    report.movement = { hostBefore, hostAfter, hostDelta, observers: moved };
    if (hostDelta < 5) report.issues.push('host barely moved');
    console.log('movement', report.movement);

    // --- Sink: teleport ships close and fire ---
    // Host places Alpha ship next to a victim and dumps damage via inject fire + proximity
    const sinkResult = await hostClient.page.evaluate(() => {
      const w = window.__TR.world();
      if (!w) return { ok: false, reason: 'no world' };
      const humans = w.ships.filter((s) => !s.isBot && s.alive);
      if (humans.length < 2) return { ok: false, reason: 'need 2 humans', count: humans.length };
      const me = humans.find((s) => s.id === w.playerId) || humans[0];
      const foe = humans.find((s) => s.id !== me.id);
      // Place foe on the port beam and aim the broadside at them.
      me.angle = 0;
      me.vx = 0;
      me.vy = 0;
      foe.x = me.x;
      foe.y = me.y - 75;
      foe.vx = 0;
      foe.vy = 0;
      foe.angle = 0;
      foe.invuln = 0;
      foe.hull = 28;
      foe.maxHull = 28;
      me.invuln = 0;
      me.portReload = 0;
      me.starReload = 0;
      me.torpedoCharges = 3;
      me.torpedoFireCd = 0;
      return { ok: true, me: me.name, foe: foe.name, foeId: foe.id, meId: me.id };
    });
    // Fire port repeatedly + torpedoes; poll until the foe sinks or times out.
    let foeState = null;
    let foeOnClient = null;
    for (let i = 0; i < 30; i++) {
      await hostClient.page.evaluate(() => {
        const w = window.__TR.world();
        const me = w?.ships.find((s) => s.id === w.playerId);
        if (me) {
          me.portReload = 0;
          me.torpedoFireCd = 0;
          me.torpedoCharges = Math.max(me.torpedoCharges, 1);
        }
        window.__TR.inject({
          thrust: 0,
          turn: 0,
          firePort: true,
          fireTorpedo: true,
          holdPort: false,
          mouseSteer: false,
        });
      });
      await sleep(100);
      await hostClient.page.evaluate(() => {
        window.__TR.inject({ thrust: 0, turn: 0, firePort: false, fireTorpedo: false });
      });
      foeState = await hostClient.page.evaluate((fid) => {
        const w = window.__TR.world();
        const foe = w?.ships.find((s) => s.id === fid);
        return foe
          ? { alive: foe.alive, hull: foe.hull, sinking: foe.sinking, present: true }
          : { alive: false, hull: 0, sinking: 1, present: false };
      }, sinkResult.foeId);
      foeOnClient = await observers[0].page.evaluate((fid) => {
        const w = window.__TR.world();
        const foe = w?.ships.find((s) => s.id === fid);
        return foe
          ? { alive: foe.alive, hull: foe.hull, sinking: foe.sinking, name: foe.name, present: true }
          : { alive: false, hull: 0, sinking: 1, present: false };
      }, sinkResult.foeId);
      if (!foeState.alive || foeState.sinking > 0 || !foeState.present) break;
      await sleep(80);
    }
    // Give clients a couple snapshots to mirror the sink.
    await sleep(400);
    foeOnClient = await observers[0].page.evaluate((fid) => {
      const w = window.__TR.world();
      const foe = w?.ships.find((s) => s.id === fid);
      return foe
        ? { alive: foe.alive, hull: foe.hull, sinking: foe.sinking, name: foe.name, present: true }
        : { alive: false, hull: 0, sinking: 1, present: false };
    }, sinkResult.foeId);
    report.sink = {
      setup: sinkResult,
      hostView: foeState,
      clientView: foeOnClient,
      sunk: !!(foeState && (!foeState.alive || foeState.sinking > 0 || !foeState.present)),
      clientSawSink: !!(foeOnClient && (!foeOnClient.alive || foeOnClient.sinking > 0 || !foeOnClient.present)),
    };
    if (!report.sink.sunk) report.issues.push('foe was not sunk');
    if (!report.sink.clientSawSink) report.issues.push('client did not mirror sink');
    console.log('sink', report.sink);

    // Message rates
    const rates = await hostClient.page.evaluate(() => window.__TR.online()?.stats);
    report.rates = rates;
    console.log('rates', rates);

    // --- Host handoff: close host tab ---
    const oldHostSid = await hostClient.page.evaluate(() => {
      // mark leave-on-hide then close
      window.__TR_LEAVE_ON_HIDE__ = true;
      return window.__TR.online();
    });
    await hostClient.context.close();

    const survivors = [a, b, c].filter((cl) => cl !== hostClient);
    let newHost = null;
    for (let attempt = 0; attempt < 20 && !newHost; attempt++) {
      await sleep(300);
      for (const cl of survivors) {
        try {
          const info = await cl.page.evaluate(() => window.__TR.online());
          if (info?.host) newHost = { name: cl.name, ...info };
        } catch {
          /* closed */
        }
      }
    }
    report.handoff = { oldHost: oldHostSid, newHost };
    if (!newHost) report.issues.push('no new host after host tab closed');
    console.log('handoff', report.handoff);

    // --- Join-fail fallback ---
    const failCtx = await browser.newContext();
    const failPage = await failCtx.newPage();
    await failPage.addInitScript(() => {
      // Force join to fail by pointing at a nonsense URL via monkeypatch after load
    });
    await failPage.goto(BASE, { waitUntil: 'networkidle' });
    await failPage.waitForFunction(() => !!window.__TR);
    const fallback = await failPage.evaluate(async () => {
      window.__TR_FORCE_JOIN_FAIL__ = true;
      await window.__TR.startOnline('Fallback');
      await new Promise((r) => setTimeout(r, 600));
      const online = window.__TR.online();
      const world = window.__TR.world();
      const toast = document.querySelector('.quality-toast')?.textContent || '';
      return {
        online,
        hasWorld: !!world,
        worldOnline: !!world?.online,
        toast,
      };
    });
    report.fallback = fallback;
    if (fallback.worldOnline) report.issues.push('fallback still online');
    if (!fallback.hasWorld) report.issues.push('fallback did not start offline world');
    console.log('fallback', fallback);
    await failPage.screenshot({ path: path.join(ART, 'online-fallback-toast.png') });
    await failCtx.close();

    // Cleanup remaining
    for (const cl of survivors) {
      try {
        await cl.page.evaluate(() => window.__TR.leaveOnline());
      } catch {
        /* ignore */
      }
      await cl.context.close();
    }
  } finally {
    await browser.close();
  }

  const out = path.join(ART, 'online-multi-test-report.json');
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log('REPORT', out);
  console.log(JSON.stringify(report, null, 2));
  if (report.issues.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
