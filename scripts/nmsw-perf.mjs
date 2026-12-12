// Frame-rate sampling in headless Chromium (software GL, so absolute numbers sit far below a real GPU). Needs 'npm run build' first.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const ROOT = new URL('..', import.meta.url).pathname;
const port = 4383;
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { const r = await fetch('http://127.0.0.1:' + port + '/torpedo-riptide/'); if (r.ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [name, vp, dpr] of [['desktop', { width: 1280, height: 800 }, 1], ['mobile', { width: 390, height: 844 }, 2]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:' + port + '/torpedo-riptide/');
  await page.waitForTimeout(600);
  const start = async () => {
    await page.evaluate(() => { localStorage.setItem('tr_tut_done_v1', '1'); window.__TR.start('Tester'); window.__TR.dismissTutorial(); });
    await page.waitForTimeout(800);
  };
  const sample = async (label, ms, setup) => {
    if (setup) await page.evaluate(setup);
    const xs = [];
    for (let t = 0; t < ms; t += 400) { await page.waitForTimeout(400); xs.push(await page.evaluate(() => window.__TR.fps())); }
    console.log(name.padEnd(8), label.padEnd(34), xs.join(' '), ' min', Math.min(...xs));
  };
  await start();
  await sample('idle sailing', 2000);
  await sample('8 keg-mines afloat', 2000, () => { const w = window.__TR.world(); for (const s of w.ships) if (s.id !== w.playerId) s.freezeTimer = 30; window.__TR.runCommand('/mines 8'); });
  await sample('/nuke volley, ships spread out', 4400, () => { window.__TR.runCommand('/nuke'); });
  await page.reload(); await page.waitForTimeout(600); await start();
  await sample('worst case: /tp here then /nuke', 4400, () => { window.__TR.runCommand('/tp here'); window.__TR.runCommand('/nuke'); });
  await ctx.close();
}
await browser.close(); srv.kill();
