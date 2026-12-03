/**
 * 2-client PvP proof against real Supabase:
 * same room, near spawn, mutual visibility, hull damage, sink + score.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.TR_BASE || 'http://127.0.0.1:5173/torpedo-riptide/';
const ART = '/opt/cursor/artifacts';
const ROOM_START = 38;
fs.mkdirSync(ART, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function openClient(browser, name) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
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
  await page.waitForFunction(
    () => {
      const o = window.__TR.online();
      return o && (o.phase === 'lobby' || o.phase === 'playing');
    },
    null,
    { timeout: 12000 },
  );
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const report = {
    room: null,
    lobbyVisible: null,
    spawnDist: null,
    mutualVisible: null,
    hullDrop: null,
    sink: null,
    score: null,
    issues: [],
  };

  try {
    const a = await openClient(browser, 'Alpha');
    const b = await openClient(browser, 'Bravo');

    await startOnline(a.page, 'Alpha');
    await startOnline(b.page, 'Bravo');

    // Lobby visibility: parchment present with opacity 1 and Start now button
    report.lobbyVisible = await a.page.evaluate(() => {
      const card = document.querySelector('.lobby-card');
      const scroll = document.querySelector('.lobby-scroll, .parchment-scroll');
      const btn = document.getElementById('btn-start-now');
      if (!card || !btn) return { ok: false, reason: 'missing lobby nodes' };
      const cs = getComputedStyle(scroll || card);
      return {
        ok: cs.opacity === '1' && cs.visibility !== 'hidden',
        opacity: cs.opacity,
        hasStart: !!btn,
        text: card.innerText.slice(0, 120),
      };
    });
    if (!report.lobbyVisible.ok) report.issues.push('lobby not visible');
    await a.page.screenshot({ path: path.join(ART, 'lobby-visible-desktop.png') });

    // Start match via stable Start now (DOM click + API). Prove the button node survives ticks.
    const hostIsA = await a.page.evaluate(() => !!window.__TR.online()?.host);
    const hostPage = hostIsA ? a.page : b.page;
    const guestPage = hostIsA ? b.page : a.page;
    await hostPage.waitForSelector('#btn-start-now', { state: 'attached', timeout: 5000 });
    const btnIdBefore = await hostPage.evaluate(() => {
      const btn = document.getElementById('btn-start-now');
      return btn ? (btn.dataset.uid = btn.dataset.uid || String(Math.random())) : null;
    });
    await sleep(600); // wait through a couple lobby UI patches
    const btnIdAfter = await hostPage.evaluate(() => document.getElementById('btn-start-now')?.dataset.uid);
    if (!btnIdBefore || btnIdBefore !== btnIdAfter) {
      report.issues.push(`Start now button was recreated (${btnIdBefore} -> ${btnIdAfter})`);
    }
    await hostPage.evaluate(() => {
      window.__TR.shortenLobby(80);
      document.getElementById('btn-start-now')?.click();
    });
    // Non-host Start now should ask the host
    await guestPage.evaluate(() => document.getElementById('btn-start-now')?.click());
    for (let i = 0; i < 12; i++) {
      const phase = await a.page.evaluate(() => window.__TR.online()?.phase);
      if (phase === 'playing') break;
      await hostPage.evaluate(() => {
        window.__TR.shortenLobby(50);
        document.getElementById('btn-start-now')?.click();
      });
      await sleep(350);
    }
    await a.page.waitForFunction(() => window.__TR.online()?.phase === 'playing', null, { timeout: 12000 });
    await b.page.waitForFunction(() => window.__TR.online()?.phase === 'playing', null, { timeout: 12000 });

    report.room = await a.page.evaluate(() => window.__TR.online()?.room);
    const humansSeenAt = Date.now();
    await a.page
      .waitForFunction(() => window.__TR.world()?.ships.filter((s) => !s.isBot && s.alive).length >= 2, null, { timeout: 8000 })
      .catch(() => {});
    report.humansSyncMs = Date.now() - humansSeenAt;

    // Spawn distance between humans
    report.spawnDist = await a.page.evaluate(() => {
      const w = window.__TR.world();
      const wd = (d) => ((((d + 1700) % 3400) + 3400) % 3400) - 1700;
      const humans = w.ships.filter((s) => !s.isBot && s.alive);
      if (humans.length < 2) return { ok: false, count: humans.length };
      const a = humans[0];
      const b = humans[1];
      const dist = Math.hypot(wd(a.x - b.x), wd(a.y - b.y));
      return {
        ok: dist < 450,
        dist: Math.round(dist),
        a: { name: a.name, x: a.x, y: a.y, invuln: a.invuln },
        b: { name: b.name, x: b.x, y: b.y, invuln: b.invuln },
      };
    });
    if (!report.spawnDist.ok) report.issues.push(`spawn too far: ${report.spawnDist.dist}`);

    for (const page of [a.page, b.page]) {
      await page
        .waitForFunction(() => {
          const w = window.__TR.world();
          const me = w?.ships.find((s) => s.id === w.playerId);
          return !!me && w.ships.some((s) => !s.isBot && s.id !== w.playerId && s.alive);
        }, null, { timeout: 8000 })
        .catch(() => {});
    }
    // Ensure both see each other (force near if needed for combat, but record natural visibility first)
    const visibility = await Promise.all([
      a.page.evaluate(() => {
        const w = window.__TR.world();
        const wd = (d) => ((((d + 1700) % 3400) + 3400) % 3400) - 1700;
        const me = w.ships.find((s) => s.id === w.playerId);
        const other = w.ships.find((s) => !s.isBot && s.id !== w.playerId && s.alive);
        if (!me || !other) return { ok: false };
        const dist = Math.hypot(wd(me.x - other.x), wd(me.y - other.y));
        return { ok: dist < 900, dist: Math.round(dist), other: other.name, otherId: other.id };
      }),
      b.page.evaluate(() => {
        const w = window.__TR.world();
        const wd = (d) => ((((d + 1700) % 3400) + 3400) % 3400) - 1700;
        const me = w.ships.find((s) => s.id === w.playerId);
        const other = w.ships.find((s) => !s.isBot && s.id !== w.playerId && s.alive);
        if (!me || !other) return { ok: false };
        const dist = Math.hypot(wd(me.x - other.x), wd(me.y - other.y));
        return { ok: dist < 900, dist: Math.round(dist), other: other.name, otherId: other.id };
      }),
    ]);
    report.mutualVisible = { a: visibility[0], b: visibility[1] };
    if (!visibility[0].ok || !visibility[1].ok) report.issues.push('players not mutually near/visible');

    await a.page.screenshot({ path: path.join(ART, 'pvp-both-near-a.png') });
    await b.page.screenshot({ path: path.join(ART, 'pvp-both-near-b.png') });

    // Combat on host: place foe on attacker's port beam, clear invuln, fire until sink
    const attacker = hostIsA ? a : b;
    const defender = hostIsA ? b : a;

    const setup = await attacker.page.evaluate(() => {
      const w = window.__TR.world();
      const wd = (d) => ((((d + 1700) % 3400) + 3400) % 3400) - 1700;
      const me = w.ships.find((s) => s.id === w.playerId);
      const foe = w.ships.find((s) => !s.isBot && s.id !== w.playerId && s.alive);
      if (!me || !foe) return { ok: false };
      me.angle = 0;
      me.vx = 0;
      me.vy = 0;
      me.invuln = 0;
      me.portReload = 0;
      me.torpedoFireCd = 0;
      me.torpedoCharges = 3;
      foe.x = me.x;
      foe.y = me.y - 70;
      foe.vx = 0;
      foe.vy = 0;
      foe.invuln = 0;
      foe.hull = 40;
      foe.maxHull = 40;
      return {
        ok: true,
        meId: me.id,
        foeId: foe.id,
        scoreBefore: me.score,
        killsBefore: me.kills,
        foeHull: foe.hull,
      };
    });

    let hullSamples = [];
    let sunk = false;
    let scoreAfter = setup.scoreBefore;
    let killsAfter = setup.killsBefore;
    for (let i = 0; i < 35; i++) {
      await attacker.page.evaluate(() => {
        const w = window.__TR.world();
        const wd = (d) => ((((d + 1700) % 3400) + 3400) % 3400) - 1700;
        const me = w.ships.find((s) => s.id === w.playerId);
        if (me) {
          me.portReload = 0;
          me.torpedoFireCd = 0;
          me.torpedoCharges = Math.max(1, me.torpedoCharges);
        }
        window.__TR.inject({
          thrust: 0,
          turn: 0,
          firePort: true,
          fireTorpedo: true,
        });
      });
      await sleep(90);
      await attacker.page.evaluate(() => window.__TR.inject({ firePort: false, fireTorpedo: false }));
      const snap = await attacker.page.evaluate((fid) => {
        const w = window.__TR.world();
        const wd = (d) => ((((d + 1700) % 3400) + 3400) % 3400) - 1700;
        const me = w.ships.find((s) => s.id === w.playerId);
        const foe = w.ships.find((s) => s.id === fid);
        return {
          foe: foe ? { alive: foe.alive, hull: foe.hull, sinking: foe.sinking } : { alive: false, hull: 0, sinking: 1 },
          score: me?.score ?? 0,
          kills: me?.kills ?? 0,
        };
      }, setup.foeId);
      hullSamples.push(snap.foe.hull);
      scoreAfter = snap.score;
      killsAfter = snap.kills;
      if (!snap.foe.alive || snap.foe.sinking > 0) {
        sunk = true;
        break;
      }
      await sleep(70);
    }

    // Defender client should mirror hull drop / sink
    await sleep(350);
    const defView = await defender.page.evaluate(() => {
      const w = window.__TR.world();
      const wd = (d) => ((((d + 1700) % 3400) + 3400) % 3400) - 1700;
      const me = w.ships.find((s) => s.id === w.playerId);
      return me ? { alive: me.alive, hull: me.hull, sinking: me.sinking } : null;
    });

    const hullDropped = hullSamples.some((h) => h < setup.foeHull);
    report.hullDrop = {
      before: setup.foeHull,
      samples: hullSamples.slice(0, 8),
      dropped: hullDropped,
      defenderView: defView,
    };
    report.sink = { sunk, defenderView: defView };
    report.score = {
      before: setup.scoreBefore,
      after: scoreAfter,
      killsBefore: setup.killsBefore,
      killsAfter,
      gained: scoreAfter > setup.scoreBefore || killsAfter > setup.killsBefore,
    };

    if (!hullDropped) report.issues.push('foe hull did not drop');
    if (!sunk) report.issues.push('foe was not sunk');
    if (!report.score.gained) report.issues.push('attacker did not gain score/kills');

    console.log(JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(ART, 'online-pvp-test-report.json'), JSON.stringify(report, null, 2));

    await a.page.evaluate(() => window.__TR.leaveOnline());
    await b.page.evaluate(() => window.__TR.leaveOnline());
    await a.context.close();
    await b.context.close();
  } finally {
    await browser.close();
  }

  if (report.issues.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
