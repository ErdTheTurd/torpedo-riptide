import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
let pw;
try {
  pw = require('playwright');
} catch {
  pw = require('/tmp/pw/node_modules/playwright');
}
const { chromium, devices } = pw;

const PORT = 4175;

async function clearUpgradeOffers(page) {
  for (let i = 0; i < 6; i++) {
    const upgBtn = page.locator('.upgrade-card:not(.path-card) .upgrade-btn').first();
    if (!(await upgBtn.isVisible().catch(() => false))) return;
    await upgBtn.click();
    await page.waitForTimeout(150);
  }
}
const BASE = `http://127.0.0.1:${PORT}/torpedo-riptide/`;
const OUT = '/opt/cursor/artifacts';

await mkdir(OUT, { recursive: true });
await mkdir('/workspace/artifacts', { recursive: true });

const preview = spawn(
  'npx',
  ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { cwd: '/workspace', stdio: ['ignore', 'pipe', 'pipe'] },
);

await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('preview timeout')), 20000);
  preview.stdout.on('data', (d) => {
    const s = d.toString();
    if (s.includes('Local:') || s.includes(String(PORT))) {
      clearTimeout(t);
      resolve();
    }
  });
  preview.stderr.on('data', (d) => process.stderr.write(d));
  preview.on('exit', (c) => reject(new Error(`preview exited ${c}`)));
});

await new Promise((r) => setTimeout(r, 400));

async function saveShot(page, name) {
  const outPath = path.join(OUT, name);
  await page.screenshot({ path: outPath });
  await copyFile(outPath, path.join('/workspace/artifacts', name));
}

async function sampleFps(page, durationMs = 3000) {
  return page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const samples = [];
        let last = performance.now();
        const start = last;
        function step(now) {
          const dt = now - last;
          last = now;
          if (dt > 0) samples.push(1000 / dt);
          if (now - start >= ms) {
            const avg = samples.reduce((a, b) => a + b, 0) / Math.max(1, samples.length);
            const sorted = [...samples].sort((a, b) => a - b);
            const p10 = sorted[Math.floor(sorted.length * 0.1)] ?? avg;
            resolve({ avg: +avg.toFixed(1), p10: +p10.toFixed(1), frames: samples.length });
          } else {
            requestAnimationFrame(step);
          }
        }
        requestAnimationFrame(step);
      }),
    durationMs,
  );
}

const report = { desktop: {}, mobile: {}, videoPath: null };

try {
  // === 1. DESKTOP (1280x800, clean unthrottled FPS + High/Low captures) ===
  {
    const browser = await chromium.launch({
      headless: true,
      args: ['--use-gl=swiftshader', '--no-sandbox'],
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });

    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(750);

    const footer = await page.locator('.menu-footer').textContent();
    await saveShot(page, 'desktop-menu.png');

    await page.locator('.seg-btn[data-q="high"]').click();
    await page.locator('#nick-input').fill('Capn Vane');
    await page.locator('#btn-play').click();
    await page.waitForTimeout(450);

    const tutorialVisible = await page.locator('.tutorial-tip').isVisible();
    await page.waitForTimeout(250);

    async function clearUpgrades() {
      await clearUpgradeOffers(page);
    }

    // Active play: sail, charge broadside, fire torpedoes!
    await page.evaluate(() => {
      const w = window.__TR.world();
      const p = w.ships.find((s) => s.id === w.playerId);
      if (p) p.invuln = 14; // keep test vessel afloat through full FPS + High/Low comparison
    });
    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyQ');
    await page.waitForTimeout(850);
    await page.keyboard.up('KeyQ');
    await page.keyboard.press('Space');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(600);
    await page.keyboard.up('KeyD');
    await page.keyboard.down('KeyE');
    await page.waitForTimeout(800);
    await page.keyboard.up('KeyE');
    await page.keyboard.press('Space');

    // Measure High FPS over 3.2s of active maneuvering & combat
    const highFpsPromise = sampleFps(page, 3200);
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(1000);
    await page.keyboard.up('KeyA');
    await page.keyboard.down('KeyE');
    await page.waitForTimeout(900);
    await page.keyboard.up('KeyE');
    await page.keyboard.press('Space');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(1100);
    await page.keyboard.up('KeyD');
    const highFps = await highFpsPromise;

    const midTelemetry = await page.evaluate(() => {
      const w = window.__TR.world();
      const p = w.ships.find((s) => s.id === w.playerId);
      return {
        tick: w.tick,
        currents: w.currents.length,
        windAngle: +w.wind.angle.toFixed(2),
        playerSpeed: p ? Math.round(Math.hypot(p.vx, p.vy)) : 0,
        torpedoCharges: p?.torpedoCharges,
        torpedoMaxCharges: p?.torpedoMaxCharges,
        inRiptide: p?.inRiptide,
        score: p?.score,
        alive: p?.alive,
        botCount: w.ships.filter((s) => s.isBot && s.alive).length,
        lootKinds: [...new Set(w.loot.map((l) => l.kind))],
        bountyShipId: w.bountyShipId,
        sinkFeedCount: w.sinkFeed.length,
      };
    });

    await clearUpgrades();
    if (await page.locator('.tut-skip').isVisible()) {
      await page.locator('.tut-skip').click();
    }
    await clearUpgrades();

    // Trigger & inspect Branching Ship Path modal (keep test ship afloat for clean side-by-side High/Low shots)
    await page.evaluate(() => {
      const w = window.__TR.world();
      const p = w.ships.find((s) => s.id === w.playerId);
      if (p) {
        p.alive = true;
        p.sinking = 0;
        p.hull = p.maxHull;
        p.invuln = 6;
        if (p.path === 'none') {
          p.score = Math.max(p.score, 125);
          w.pendingPathChoiceFor = p.id;
        }
      }
    });
    await page.waitForTimeout(350);
    const pathModalVisible = await page.locator('.path-card').isVisible();
    await saveShot(page, 'desktop-path-modal.png');

    if (pathModalVisible) {
      await page.locator('.path-btn[data-path="gunner"]').click();
      await page.waitForTimeout(250);
    }
    await clearUpgrades();

    // Fire Chain Shot ability & trigger a Map Event so banner + edge indicator shine
    await page.keyboard.press('KeyR');
    await page.evaluate(() => {
      const w = window.__TR.world();
      if (!w.activeEvent) w.nextEventAt = w.time + 0.05;
    });
    await page.waitForTimeout(550);
    await clearUpgrades();

    // High combat screenshot (with charged broadside inked aim arc!)
    await page.keyboard.down('KeyQ');
    await page.waitForTimeout(550);
    await clearUpgrades();
    await saveShot(page, 'desktop-high.png');
    await page.keyboard.up('KeyQ');

    // Pause / Settings panel -> switch to Low and verify localStorage persistence
    await clearUpgrades();
    await page.locator('.hud-settings-btn').click();
    await page.waitForTimeout(280);
    const pauseVisible = await page.locator('#btn-resume').isVisible();
    await page.locator('.pause-card .seg-btn[data-q="low"]').click();
    await page.waitForTimeout(150);
    const savedQuality = await page.evaluate(() => localStorage.getItem('tr_quality_v1'));
    await page.locator('#btn-resume').click();
    await page.waitForTimeout(250);

    // Matching Low combat screenshot right after resuming
    await clearUpgrades();
    await page.keyboard.down('KeyQ');
    await page.waitForTimeout(480);
    await clearUpgrades();
    await saveShot(page, 'desktop-low.png');
    await page.keyboard.up('KeyQ');

    // Measure Low FPS over 3.0s
    const lowFps = await sampleFps(page, 3000);

    // Hand-inked Smoke Screen capture (force a cloud + nearby bot for readability check)
    await clearUpgrades();
    await page.evaluate(() => {
      const w = window.__TR.world();
      const p = w.ships.find((s) => s.id === w.playerId);
      if (!p) return;
      p.invuln = 8;
      const sx = p.x + Math.cos(p.angle + Math.PI) * 70;
      const sy = p.y + Math.sin(p.angle + Math.PI) * 70;
      w.smokeClouds.push({
        id: w.nextId++,
        ownerId: p.id,
        x: sx,
        y: sy,
        radius: 118,
        life: 5.8,
        maxLife: 6.2,
      });
      const foe = w.ships.find((s) => s.isBot && s.alive && s.id !== p.id);
      if (foe) {
        foe.x = sx + 18;
        foe.y = sy - 12;
        foe.vx = 0;
        foe.vy = 0;
        foe.invuln = 4;
      }
    });
    await page.waitForTimeout(280);
    await saveShot(page, 'desktop-smoke.png');
    await page.keyboard.up('KeyW');

    // Verify Death Recap screen
    await clearUpgrades();
    await page.evaluate(() => {
      const w = window.__TR.world();
      const p = w.ships.find((s) => s.id === w.playerId);
      if (p) {
        p.hull = 0;
        p.alive = false;
        p.sinking = 0.6;
      }
    });
    await page.waitForTimeout(1300);
    const recapVisible = await page.locator('#btn-respawn').isVisible();
    await saveShot(page, 'desktop-recap.png');

    await context.close();
    await browser.close();

    report.desktop = {
      footer: footer?.trim(),
      tutorialVisible,
      pathModalVisible,
      pauseVisible,
      savedQuality,
      recapVisible,
      highFps,
      lowFps,
      midTelemetry,
      errors,
    };
  }

  // === 2. DESKTOP GAMEPLAY VIDEO CAPTURE (short 9s action reel in High) ===
  {
    const browser = await chromium.launch({
      headless: true,
      args: ['--use-gl=swiftshader', '--no-sandbox'],
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: OUT, size: { width: 960, height: 600 } },
    });
    const page = await context.newPage();
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    await page.locator('.seg-btn[data-q="high"]').click();
    await page.locator('#nick-input').fill('Capn Vane');
    await page.locator('#btn-play').click();
    await page.waitForTimeout(450);
    if (await page.locator('.tut-skip').isVisible()) {
      await page.locator('.tut-skip').click();
    }
    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyQ');
    await page.waitForTimeout(900);
    await page.keyboard.up('KeyQ');
    await page.keyboard.press('Space');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(1000);
    await page.keyboard.up('KeyD');
    await page.keyboard.down('KeyE');
    await page.waitForTimeout(900);
    await page.keyboard.up('KeyE');
    await page.keyboard.press('Space');
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(1300);
    await page.keyboard.up('KeyA');
    await page.keyboard.down('KeyQ');
    await page.waitForTimeout(850);
    await page.keyboard.up('KeyQ');
    await page.waitForTimeout(900);
    await page.keyboard.up('KeyW');

    const video = page.video();
    await context.close();
    report.videoPath = video ? await video.path() : null;
    await browser.close();
  }

  // === 3. MOBILE (iPhone 12, 390x844, touch) ===
  {
    const browser = await chromium.launch({
      headless: true,
      args: ['--use-gl=swiftshader', '--no-sandbox'],
    });
    const iPhone = devices['iPhone 12'];
    const context = await browser.newContext({
      ...iPhone,
      hasTouch: true,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });

    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(550);
    await page.locator('.seg-btn[data-q="high"]').tap();
    await page.locator('#btn-play').tap();
    await page.waitForTimeout(450);

    if (await page.locator('.tut-skip').isVisible()) {
      await page.locator('.tut-skip').tap();
    }

    await page.evaluate(() => {
      const w = window.__TR.world();
      const p = w.ships.find((s) => s.id === w.playerId);
      if (p) {
        p.score = Math.max(p.score, 125);
        w.pendingPathChoiceFor = p.id;
      }
      window.__TR.choosePath('runner');
    });
    await page.waitForTimeout(350);
    await clearUpgradeOffers(page);

    const layout = await page.evaluate(() => {
      const ids = ['stick-base', 'btn-ability', 'btn-port', 'btn-torpedo', 'btn-starboard'];
      const rects = {};
      for (const id of ids) {
        const el = document.getElementById(id);
        const r = el?.getBoundingClientRect();
        rects[id] = r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null;
      }
      const lb = document.querySelector('.hud-leaderboard')?.getBoundingClientRect();
      const bars = document.querySelector('.hud-bars')?.getBoundingClientRect();
      return {
        rects,
        lb: lb ? { x: Math.round(lb.x), y: Math.round(lb.y), w: Math.round(lb.width), h: Math.round(lb.height) } : null,
        bars: bars ? { x: Math.round(bars.x), y: Math.round(bars.y), w: Math.round(bars.width), h: Math.round(bars.height) } : null,
      };
    });

    await page.locator('#btn-ability').tap();
    await page.locator('#btn-torpedo').tap();
    await page.waitForTimeout(500);
    await saveShot(page, 'mobile-high.png');

    const mobileHighFps = await sampleFps(page, 2800);

    await page.evaluate(() => window.__TR.setQuality('low'));
    await page.waitForTimeout(450);
    await saveShot(page, 'mobile-low.png');
    const mobileLowFps = await sampleFps(page, 2800);

    await context.close();
    await browser.close();

    report.mobile = {
      layout,
      mobileHighFps,
      mobileLowFps,
      errors,
    };
  }
} finally {
  preview.kill('SIGTERM');
}

console.log(JSON.stringify(report, null, 2));
