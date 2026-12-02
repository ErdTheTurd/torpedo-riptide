import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const PORT = 4173;
const BASE = `http://127.0.0.1:${PORT}/torpedo-riptide/`;
const OUT = '/opt/cursor/artifacts';

await mkdir(OUT, { recursive: true });
await mkdir('/workspace/artifacts', { recursive: true });

const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT)], {
  cwd: '/workspace',
  stdio: ['ignore', 'pipe', 'pipe'],
});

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

// warm
await new Promise((r) => setTimeout(r, 500));

async function runViewport(name, options) {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=swiftshader', '--no-sandbox'],
  });
  const context = await browser.newContext({
    ...options,
    recordVideo: { dir: OUT, size: options.viewport },
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);

  // Title screen checks
  const footer = await page.locator('.menu-footer').textContent();
  const hasVersion = (footer || '').includes('Torpedo Riptide v1');

  await page.fill('#nick-input', 'Playtest [BOT] Captain');
  await page.click('#btn-play');
  await page.waitForTimeout(300);

  // Nickname should strip [BOT]
  const nick = await page.evaluate(() => window.__TR?.world()?.ships.find((s) => !s.isBot)?.name);

  // Drive sailing + weapons via inject + keys
  await page.evaluate(() => {
    window.__TR?.inject({ thrust: 1, turn: 0.35, firePort: false, fireStarboard: false, fireTorpedo: false });
  });
  await page.waitForTimeout(800);

  // Fire broadsides both sides and torpedo
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => window.__TR?.inject({ thrust: 1, turn: 0.2, firePort: true, fireStarboard: false, fireTorpedo: false }));
    await page.waitForTimeout(50);
    await page.evaluate(() => window.__TR?.inject({ thrust: 1, turn: 0.2, firePort: false, fireStarboard: true, fireTorpedo: false }));
    await page.waitForTimeout(50);
    await page.evaluate(() => window.__TR?.inject({ thrust: 1, turn: 0, firePort: false, fireStarboard: false, fireTorpedo: true }));
    await page.waitForTimeout(50);
    await page.evaluate(() => window.__TR?.inject({ thrust: 1, turn: -0.4, firePort: false, fireStarboard: false, fireTorpedo: false }));
    await page.waitForTimeout(700);
  }

  // Keyboard path
  await page.keyboard.down('KeyW');
  await page.keyboard.press('KeyQ');
  await page.keyboard.press('KeyE');
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  await page.keyboard.up('KeyW');

  // Force loot / growth / combat by boosting player near bots
  const combat = await page.evaluate(() => {
    const w = window.__TR?.world();
    if (!w) return null;
    const p = w.ships.find((s) => s.id === w.playerId);
    const bot = w.ships.find((s) => s.isBot && s.alive);
    if (!p || !bot) return null;
    // Place player alongside bot for broadside
    p.x = bot.x;
    p.y = bot.y - 120;
    p.angle = 0;
    p.vx = 0;
    p.vy = 0;
    p.invuln = 0;
    p.portReload = 0;
    p.starReload = 0;
    p.torpedoReload = 0;
    p.score = 90;
    // Apply loot pickup by spawning loot on player
    for (const l of w.loot) {
      if (!l.alive) continue;
      l.x = p.x;
      l.y = p.y;
      break;
    }
    return { bot: bot.name, player: p.name };
  });

  await page.evaluate(() => window.__TR?.inject({ thrust: 0.2, turn: 0, firePort: true, fireStarboard: true, fireTorpedo: true }));
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__TR?.inject({ thrust: 0.6, turn: 0.1, firePort: false, fireStarboard: false, fireTorpedo: false }));

  // Keep pounding nearby bot
  for (let i = 0; i < 25; i++) {
    await page.evaluate((step) => {
      const w = window.__TR?.world();
      const p = w?.ships.find((s) => s.id === w.playerId);
      const bot = w?.ships.find((s) => s.isBot && s.alive);
      if (p && bot) {
        p.x = bot.x;
        p.y = bot.y - 100;
        p.angle = 0;
        p.portReload = 0;
        p.starReload = 0;
        if (step % 5 === 0) p.torpedoReload = 0;
      }
      window.__TR?.inject({
        thrust: 0.3,
        turn: 0,
        firePort: true,
        fireStarboard: true,
        fireTorpedo: step % 5 === 0,
      });
    }, i);
    await page.waitForTimeout(120);
  }

  // Force level-up upgrade offer, then pick via API + UI
  await page.evaluate(() => {
    const w = window.__TR?.world();
    const p = w?.ships.find((s) => s.id === w.playerId);
    if (!p || !w) return;
    p.score = 200;
    p.level = 4;
    p.lootCollected += 200;
    w.pendingUpgradeFor = p.id;
    w.pendingUpgrades = ['reload', 'hull', 'speed'];
  });
  await page.waitForTimeout(300);
  const upgradeVisible = await page.locator('.upgrade-overlay:not(.hidden) .upgrade-btn').count();
  if (upgradeVisible) {
    await page.locator('.upgrade-overlay:not(.hidden) .upgrade-btn').first().click({ force: true });
  } else {
    await page.evaluate(() => window.__TR?.chooseUpgrade(0));
  }
  await page.waitForTimeout(200);

  // Grow score for tier
  await page.evaluate(() => {
    const w = window.__TR?.world();
    const p = w?.ships.find((s) => s.id === w.playerId);
    if (p) {
      p.score += 250;
      p.lootCollected += 250;
    }
  });
  await page.waitForTimeout(400);

  // Leaderboard BOT tags
  const lbText = await page.locator('.hud-leaderboard').innerText();
  const hasBotTag = lbText.includes('[BOT]');

  // FPS sample
  const fpsSamples = [];
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(200);
    fpsSamples.push(await page.evaluate(() => window.__TR?.fps() ?? 0));
  }
  const avgFps = Math.round(fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length);

  // Version on HUD
  const hudFps = await page.locator('.hud-fps').textContent();

  const shotPath = path.join(OUT, `torpedo-riptide-${name}.png`);
  await page.screenshot({ path: shotPath, fullPage: true });
  await page.screenshot({ path: path.join('/workspace/artifacts', `torpedo-riptide-${name}.png`), fullPage: true });

  // Death + respawn
  await page.evaluate(() => {
    const w = window.__TR?.world();
    const p = w?.ships.find((s) => s.id === w.playerId);
    if (p) {
      p.hull = 0;
      p.sinking = 0.001;
      p.invuln = 0;
    }
  });
  await page.waitForTimeout(2200);
  const deathTitle = await page.locator('.death-card .menu-title').textContent().catch(() => null);
  const deathFooter = await page.locator('.menu-footer').textContent().catch(() => '');
  if (await page.locator('#btn-respawn').count()) {
    await page.click('#btn-respawn');
    await page.waitForTimeout(400);
  }

  // Touch controls visibility on mobile
  const touchVisible = await page.evaluate(() => {
    const el = document.getElementById('touch-controls');
    return !!el && !el.classList.contains('hidden');
  });

  if (options.hasTouch) {
    // Exercise touch buttons
    const port = page.locator('#btn-port');
    if (await port.count()) {
      await port.tap();
      await page.locator('#btn-starboard').tap();
      await page.locator('#btn-torpedo').tap();
      const stick = page.locator('#stick-base');
      const box = await stick.boundingBox();
      if (box) {
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 4);
      }
    }
    await page.waitForTimeout(500);
    const mobileShot = path.join(OUT, `torpedo-riptide-${name}-play.png`);
    await page.screenshot({ path: mobileShot, fullPage: true });
    await page.screenshot({ path: path.join('/workspace/artifacts', `torpedo-riptide-${name}-play.png`), fullPage: true });
  }

  const video = await page.video()?.path();
  await context.close();
  await browser.close();

  return {
    name,
    hasVersion,
    footer,
    nick,
    combat,
    hasBotTag,
    lbText: lbText.slice(0, 200),
    avgFps,
    fpsSamples,
    hudFps,
    deathTitle,
    deathFooter,
    touchVisible,
    errors,
    shotPath,
    video,
  };
}

const desktop = await runViewport('desktop', {
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
});

const iphone = devices['iPhone 12'];
const mobile = await runViewport('mobile', {
  ...iphone,
  viewport: iphone.viewport,
});

const report = { desktop, mobile, versionOk: desktop.hasVersion && (desktop.deathFooter || '').includes('v1') };
console.log(JSON.stringify(report, null, 2));
await mkdir('/workspace/artifacts', { recursive: true });
await import('node:fs/promises').then((fs) =>
  fs.writeFile('/workspace/artifacts/playtest-report.json', JSON.stringify(report, null, 2)),
);

preview.kill('SIGTERM');
process.exit(desktop.errors.length || mobile.errors.length ? 1 : 0);
