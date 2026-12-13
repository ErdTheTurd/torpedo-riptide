import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const ROOT = '/workspace/torpedo-riptide-god-aura';
const url = process.argv[2] || null;
const tag = process.argv[3] || '';
const port = 4289;
const SH = ROOT + '/artifacts/';
let srv = null;
let base = url;
if (!url) {
  srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort'], { cwd: ROOT, stdio: ['ignore','pipe','pipe'] });
  base = 'http://127.0.0.1:'+port+'/torpedo-riptide/';
  for (let i=0;i<60;i++){ try { const r=await fetch(base); if (r.ok) break; } catch {} await new Promise(r=>setTimeout(r,250)); }
}
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
const out = {};
for (const [name, vp, dpr, touch] of [['desktop',{width:1280,height:800},1,false],['mobile',{width:390,height:844},2,true]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e=>errs.push(String(e)));
  page.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  // githack notice page?
  const notice = await page.evaluate(()=>document.body.innerText.slice(0,300));
  if (/githack|Click here/i.test(notice) && !(await page.evaluate(()=>!!window.__TR))) {
    const link = page.locator('a', { hasText: /click here/i }).first();
    if (await link.count()) { await link.click(); await page.waitForLoadState('load'); await page.waitForTimeout(1500); }
  }
  await page.waitForFunction(()=>!!window.__TR, null, { timeout: 20000 });
  await page.evaluate(()=>{ localStorage.setItem('tr_tut_done_v1','1'); window.__TR.start('Tester'); window.__TR.dismissTutorial(); });
  await page.waitForTimeout(800);
  const r = {};
  const run = async (cmd) => {
    if (touch) { await page.tap('.hud-cmd-btn'); await page.waitForTimeout(140); await page.fill('#command-input', cmd); await page.tap('.command-go'); }
    else { await page.keyboard.press('Slash'); await page.waitForTimeout(100); await page.keyboard.type(cmd.replace(/^\//,'')); await page.keyboard.press('Enter'); }
    await page.waitForTimeout(200);
    return await page.textContent('.quality-toast').catch(()=>null);
  };
  const snap = () => page.evaluate(()=>{
    const w = window.__TR.world();
    const me = w.ships.find(s=>s.id===w.playerId);
    const bots = w.ships.filter(s=>s.id!==me.id && s.isBot);
    return { god: !!me.godMode, kills: me.kills, alive: bots.filter(s=>s.alive && s.sinking===0).length,
      near: bots.filter(s=>s.alive && s.sinking===0 && Math.hypot(s.x-me.x,s.y-me.y) <= 500).map(s=>({n:s.name, hull: Math.round(s.hull), d: Math.round(Math.hypot(s.x-me.x,s.y-me.y)/10)})),
      feed: w.sinkFeed.map(e=>e.text) };
  });
  r.god = await run('/god-mode');
  r.tp = await run('/tp all here');
  await page.waitForTimeout(300);
  const a = await snap();
  r.afterTp = a;
  await page.waitForTimeout(1200);
  const b = await snap();
  r.plus1_5s = b;
  if (!tag) await page.screenshot({ path: SH + name + '-god-aura.png' });
  else await page.screenshot({ path: SH + tag + '-' + name + '-god-aura.png' });
  await page.waitForTimeout(3500);
  const c = await snap();
  r.plus5s = c;
  r.helpGod = null;
  await run('/help');
  await page.waitForTimeout(300);
  r.helpGod = await page.evaluate(()=>{
    const rows=[...document.querySelectorAll('.help-row')];
    const row=rows.find(el=> (el.textContent||'').includes('/god-mode [on|off]'));
    return row ? row.textContent.replace(/\s+/g,' ').trim() : null;
  });
  r.fps = await page.evaluate(()=>window.__TR.fps ? window.__TR.fps() : null);
  r.errs = errs;
  out[name]=r;
  await ctx.close();
}
await browser.close();
if (srv) srv.kill();
console.log(JSON.stringify(out,null,2));
