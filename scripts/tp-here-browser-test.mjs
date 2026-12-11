import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4277;
const SH = '/workspace/torpedo-riptide-tp-here/artifacts/';
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort'], { cwd: '/workspace/torpedo-riptide-tp-here', stdio: ['ignore','pipe','pipe'] });
for (let i=0;i<60;i++){ try { const r=await fetch('http://127.0.0.1:'+port+'/torpedo-riptide/'); if (r.ok) break; } catch {} await new Promise(r=>setTimeout(r,250)); }
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
const out = {};
for (const [name, vp, dpr, touch] of [['desktop',{width:1280,height:800},1,false],['mobile',{width:390,height:844},2,true]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e=>errs.push(String(e)));
  page.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
  await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/');
  await page.waitForTimeout(700);
  await page.evaluate(()=>{ localStorage.setItem('tr_tut_done_v1','1'); window.__TR.start('Tester'); window.__TR.dismissTutorial(); });
  await page.waitForTimeout(600);
  const r = {};
  const run = async (cmd) => {
    if (touch) { await page.tap('.hud-cmd-btn'); await page.waitForTimeout(140); await page.fill('#command-input', cmd); await page.tap('.command-go'); }
    else { await page.keyboard.press('Slash'); await page.waitForTimeout(100); await page.keyboard.type(cmd.replace(/^\//,'')); await page.keyboard.press('Enter'); }
    await page.waitForTimeout(180);
    return await page.textContent('.quality-toast').catch(()=>null);
  };
  const snap = () => page.evaluate(()=>{
    const w = window.__TR.world();
    const me = w.ships.find(s=>s.id===w.playerId);
    const others = w.ships.filter(s=>s.id!==me.id && s.alive && s.sinking===0).map(s=>({
      id:s.id, name:s.name, x:s.x, y:s.y, r:s.radius,
      d: Math.hypot(s.x-me.x, s.y-me.y),
    }));
    let island = Infinity;
    for (const s of others) for (const isl of w.islands) {
      island = Math.min(island, Math.hypot(s.x-isl.x, s.y-isl.y) - isl.radius);
    }
    return { me:{x:me.x,y:me.y,r:me.radius}, others, island, god: !!me.godMode };
  });
  r.god = await run('/god-mode');
  const before = await snap();
  r.beforeNear = before.others.filter(s=>s.d < 500).length;
  r.beforeCount = before.others.length;
  r.tpHere = await run('/tp here');
  await page.waitForTimeout(250);
  const after = await snap();
  const gaps = after.others.map(s=>s.d - after.me.r - s.r);
  r.afterNear = after.others.filter(s=>s.d < 520).length;
  r.minHullGap = Math.min(...gaps);
  r.maxDist = Math.max(...after.others.map(s=>s.d));
  r.islandClear = after.island;
  r.meMoved = Math.hypot(after.me.x-before.me.x, after.me.y-before.me.y);
  if (name==='desktop') await page.screenshot({ path: SH+'desktop-tp-here.png' });
  else await page.screenshot({ path: SH+'mobile-tp-here.png' });

  // spread them again by moving player? easier: teleport self away then summon one by name
  const botName = after.others[0].name.replace(/\s*\[BOT\]\s*$/i,'').split(/\s+/)[0];
  await page.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); me.x += 900; });
  await page.waitForTimeout(200);
  r.namedCmd = '/tp here ' + botName;
  r.named = await run(r.namedCmd);
  await page.waitForTimeout(200);
  const namedSnap = await snap();
  const match = namedSnap.others.filter(s => s.name.toLowerCase().includes(botName.toLowerCase()));
  r.namedNear = match.map(s=>({name:s.name, d: Math.round(s.d)}));
  r.namedFarOthers = namedSnap.others.filter(s => !s.name.toLowerCase().includes(botName.toLowerCase()) && s.d > 500).length;

  r.tpBareOpens = null;
  await run('/tp');
  await page.waitForTimeout(250);
  r.chartOpen = await page.locator('.tp-overlay').isVisible().catch(()=>false);
  if (r.chartOpen) {
    if (touch) await page.tap('.tp-close').catch(async()=>{ await page.keyboard.press('Escape'); });
    else await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    if (await page.locator('.tp-overlay').isVisible().catch(()=>false)) {
      await page.locator('.tp-overlay .icbm-close').click().catch(()=>{});
    }
  }
  r.bounty = await run('/tp bounty');

  await run('/help');
  await page.waitForTimeout(300);
  r.helpTp = await page.evaluate(()=>{
    const rows=[...document.querySelectorAll('.help-row')];
    const row=rows.find(el=> (el.querySelector('.help-cmd')?.textContent||'').includes('/tp'));
    return row ? { cmd: row.querySelector('.help-cmd')?.textContent, desc: row.querySelector('.help-desc')?.textContent, visible: row.getBoundingClientRect().height>0 } : null;
  });
  // scroll help so /tp row is in view
  await page.evaluate(()=>{
    const rows=[...document.querySelectorAll('.help-row')];
    const row=rows.find(el=> (el.querySelector('.help-cmd')?.textContent||'').includes('/tp'));
    row?.scrollIntoView({block:'center'});
  });
  await page.waitForTimeout(150);
  if (name==='desktop') await page.screenshot({ path: SH+'desktop-help-tp.png' });
  else await page.screenshot({ path: SH+'mobile-help-tp.png' });
  r.fps = await page.evaluate(()=>window.__TR.fps());
  r.errs = errs;
  out[name]=r;
  await ctx.close();
}
await browser.close();
srv.kill();
console.log(JSON.stringify(out,null,2));
