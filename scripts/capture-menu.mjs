import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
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

const PORT = 4174;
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
    if (d.toString().includes(String(PORT))) {
      clearTimeout(t);
      resolve();
    }
  });
  preview.on('exit', (c) => reject(new Error(`exit ${c}`)));
});
await new Promise((r) => setTimeout(r, 400));

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });

async function shot(label, opts) {
  const context = await browser.newContext({
    ...opts,
    recordVideo: { dir: OUT, size: opts.viewport || { width: 1280, height: 800 } },
  });
  const page = await context.newPage();
  const failedReqs = [];
  const pageErrors = [];
  page.on('requestfailed', (req) => failedReqs.push(`${req.url()} (${req.failure()?.errorText})`));
  page.on('response', (res) => {
    if (res.status() >= 400) failedReqs.push(`${res.status()} ${res.url()}`);
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);

  // Verify no HUD or touch elements leak on menu
  const menuHudVisible = await page.evaluate(() => {
    const ids = ['.hud-leaderboard', '.hud-bars', '.hud-fps', '#touch-controls'];
    return ids.filter((sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const st = getComputedStyle(el);
      return st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0';
    });
  });

  const menuPath = path.join(OUT, `torpedo-riptide-${label}-menu.png`);
  await page.screenshot({ path: menuPath, fullPage: true });
  await page.screenshot({ path: path.join('/workspace/artifacts', `torpedo-riptide-${label}-menu.png`), fullPage: true });

  await page.fill('#nick-input', 'Chart Runner');
  await page.click('#btn-play');
  await page.waitForTimeout(250);

  // Sail forward through starter loot toward early bot + nearby island, firing broadsides and torpedo
  for (let i = 0; i < 20; i++) {
    await page.evaluate((step) => {
      const w = window.__TR?.world();
      const p = w?.ships.find((s) => s.id === w.playerId);
      const bot = w?.ships.find((s) => s.isBot && s.alive);
      let turn = Math.sin(step / 4) * 0.45;
      if (p && bot && step > 6) {
        const dx = bot.x - p.x;
        const dy = bot.y - p.y;
        const desired = Math.atan2(dy, dx) + 0.55;
        let diff = desired - p.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        turn = Math.max(-1, Math.min(1, diff * 1.4));
      }
      window.__TR?.inject({
        thrust: 1,
        turn,
        firePort: step === 8 || step === 16,
        fireStarboard: step === 12 || step === 19,
        fireTorpedo: step === 14,
      });
    }, i);
    await page.waitForTimeout(180);
  }

  const fpsSamples = [];
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(180);
    fpsSamples.push(await page.evaluate(() => window.__TR?.fps() ?? 0));
  }
  const avgFps = Math.round(fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length);

  const playPath = path.join(OUT, `torpedo-riptide-${label}-gameplay.png`);
  await page.screenshot({ path: playPath, fullPage: true });
  await page.screenshot({ path: path.join('/workspace/artifacts', `torpedo-riptide-${label}-gameplay.png`), fullPage: true });

  let lbToggle = null;
  if (label === 'mobile') {
    const beforeRows = await page.locator('.hud-leaderboard .lb-row').count();
    await page.locator('.hud-leaderboard').click();
    await page.waitForTimeout(250);
    const expandedRows = await page.locator('.hud-leaderboard .lb-row').count();
    await page.locator('.hud-leaderboard').click();
    await page.waitForTimeout(250);
    const collapsedRows = await page.locator('.hud-leaderboard .lb-row').count();
    lbToggle = { beforeRows, expandedRows, collapsedRows };
  }

  const video = await page.video()?.path();
  await context.close();
  return { menuPath, playPath, video, menuHudVisible, avgFps, lbToggle, failedReqs, pageErrors };
}

const desktop = await shot('desktop', { viewport: { width: 1280, height: 800 } });
const mobile = await shot('mobile', { ...devices['iPhone 12'] });
await browser.close();

// Make a short gif from desktop gameplay video (start at 1.4s to skip title screen)
if (desktop.video) {
  const gif = path.join(OUT, 'torpedo-riptide-gameplay.gif');
  spawnSync(
    'ffmpeg',
    [
      '-y',
      '-ss',
      '1.2',
      '-i',
      desktop.video,
      '-vf',
      'fps=12,scale=640:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3',
      '-t',
      '6',
      gif,
    ],
    { stdio: 'ignore' },
  );
  await copyFile(gif, '/workspace/artifacts/torpedo-riptide-gameplay.gif').catch(() => {});
  await copyFile(desktop.video, path.join(OUT, 'torpedo-riptide-desktop-gameplay.webm'));
  await copyFile(desktop.video, '/workspace/artifacts/torpedo-riptide-desktop-gameplay.webm');
  if (mobile.video) {
    await copyFile(mobile.video, path.join(OUT, 'torpedo-riptide-mobile-gameplay.webm'));
    await copyFile(mobile.video, '/workspace/artifacts/torpedo-riptide-mobile-gameplay.webm');
  }
}

console.log(JSON.stringify({ desktop, mobile }, null, 2));
preview.kill('SIGTERM');
if (desktop.pageErrors.length || mobile.pageErrors.length || desktop.failedReqs.length || mobile.failedReqs.length) {
  process.exit(1);
}
