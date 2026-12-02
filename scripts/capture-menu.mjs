import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';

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
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const menuPath = path.join(OUT, `torpedo-riptide-${label}-menu.png`);
  await page.screenshot({ path: menuPath, fullPage: true });
  await page.screenshot({ path: path.join('/workspace/artifacts', `torpedo-riptide-${label}-menu.png`), fullPage: true });

  await page.fill('#nick-input', 'Chart Runner');
  await page.click('#btn-play');
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    window.__TR?.inject({ thrust: 1, turn: 0.25 });
  });
  // sail and fire for a short authentic clip
  for (let i = 0; i < 18; i++) {
    await page.evaluate((step) => {
      window.__TR?.inject({
        thrust: 1,
        turn: Math.sin(step / 3) * 0.6,
        firePort: step % 6 === 2,
        fireStarboard: step % 6 === 4,
        fireTorpedo: step === 10,
      });
    }, i);
    await page.waitForTimeout(180);
  }
  const playPath = path.join(OUT, `torpedo-riptide-${label}-gameplay.png`);
  await page.screenshot({ path: playPath, fullPage: true });
  await page.screenshot({ path: path.join('/workspace/artifacts', `torpedo-riptide-${label}-gameplay.png`), fullPage: true });
  const video = await page.video()?.path();
  await context.close();
  return { menuPath, playPath, video };
}

const desktop = await shot('desktop', { viewport: { width: 1280, height: 800 } });
const mobile = await shot('mobile', { ...devices['iPhone 12'] });
await browser.close();

// Make a short gif from desktop gameplay video
if (desktop.video) {
  const gif = path.join(OUT, 'torpedo-riptide-gameplay.gif');
  const { spawnSync } = await import('node:child_process');
  spawnSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      desktop.video,
      '-vf',
      'fps=12,scale=640:-1:flags=lanczos',
      '-t',
      '8',
      gif,
    ],
    { stdio: 'inherit' },
  );
  await copyFile(gif, '/workspace/artifacts/torpedo-riptide-gameplay.gif').catch(() => {});
  // also keep webm copy with friendly name
  await copyFile(desktop.video, path.join(OUT, 'torpedo-riptide-desktop-gameplay.webm'));
  await copyFile(desktop.video, '/workspace/artifacts/torpedo-riptide-desktop-gameplay.webm');
  if (mobile.video) {
    await copyFile(mobile.video, path.join(OUT, 'torpedo-riptide-mobile-gameplay.webm'));
    await copyFile(mobile.video, '/workspace/artifacts/torpedo-riptide-mobile-gameplay.webm');
  }
}

console.log(JSON.stringify({ desktop, mobile }, null, 2));
preview.kill('SIGTERM');
