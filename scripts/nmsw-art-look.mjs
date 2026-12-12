// Close-up crops of the mines and a mine blast, for eyeballing the art. Needs 'npm run build' first.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const ROOT = new URL('..', import.meta.url).pathname;
const port = 4382;
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { const r = await fetch('http://127.0.0.1:' + port + '/torpedo-riptide/'); if (r.ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:' + port + '/torpedo-riptide/');
await page.waitForTimeout(600);
await page.evaluate(() => { localStorage.setItem('tr_tut_done_v1', '1'); window.__TR.start('Tester'); window.__TR.dismissTutorial(); window.__TR.setGodMode(true); });
await page.waitForTimeout(500);
await page.evaluate(() => { const w = window.__TR.world(); for (const s of w.ships) if (s.id !== w.playerId) { s.x += 3000; } window.__TR.runCommand('/mines 5'); });
const hold = () => page.evaluate(() => { const w = window.__TR.world(); for (const s of w.ships) if (s.id !== w.playerId) s.freezeTimer = 5; });
await hold();
await page.waitForTimeout(1500);
await page.screenshot({ path: ROOT + 'artifacts/look-mines.png', clip: { x: 300, y: 200, width: 400, height: 300 } });
await page.evaluate(() => {
  const w = window.__TR.world();
  const m = w.mines[1];
  const bot = w.ships.find((s) => s.id !== w.playerId && s.alive);
  bot.invuln = 0; bot.x = m.x; bot.y = m.y; bot.vx = 0; bot.vy = 0;
});
await page.waitForTimeout(330);
await page.screenshot({ path: ROOT + 'artifacts/look-mine-blast.png', clip: { x: 250, y: 150, width: 500, height: 400 } });
await browser.close(); srv.kill();
