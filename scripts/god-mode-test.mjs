import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4192;
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort','--outDir','/tmp/dist-new'], { cwd: '/workspace/torpedo-riptide', stdio: ['ignore','pipe','pipe'] });
await new Promise((res)=>{ srv.stdout.on('data', d=>{ if(String(d).includes(String(port))) res(); }); });
const browser = await chromium.launch();
const out = {};
for (const [name, vp, dpr, touch] of [['desktop',{width:1440,height:900},2,false],['mobile',{width:390,height:844},3,true]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e=>errs.push(String(e))); page.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
  await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/');
  await page.waitForTimeout(600);
  await page.evaluate(()=>{ localStorage.setItem('tr_tut_done_v1','1'); window.__TR.setDifficulty('insane'); window.__TR.start('Tester'); });
  await page.waitForTimeout(400);
  const r = {};
  if (!touch) {
    await page.keyboard.press('Slash');
    await page.waitForTimeout(100);
    r.barOpen = await page.isVisible('.command-bar');
    r.prefill = await page.inputValue('#command-input');
    await page.keyboard.type('god-mode');
    await page.screenshot({ path: '/workspace/torpedo-riptide-shots/'+name+'-cmdbar.png' });
    // movement keys while open must not move
    const sp0 = await page.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); return [me.x,me.y,me.angle]; });
    await page.keyboard.down('ArrowUp'); await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(600); await page.keyboard.up('ArrowUp'); await page.keyboard.up('ArrowLeft');
    r.movedWhileOpen = await page.evaluate((p)=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); return Math.hypot(me.x-p[0],me.y-p[1]).toFixed(1)+' angle '+(me.angle-p[2]).toFixed(3); }, sp0);
    r.valueBeforeEnter = await page.inputValue('#command-input');
    await page.keyboard.press('Enter');
  } else {
    await page.tap('.hud-cmd-btn');
    await page.waitForTimeout(150);
    r.barOpen = await page.isVisible('.command-bar');
    await page.fill('#command-input', '/god-mode');
    await page.screenshot({ path: '/workspace/torpedo-riptide-shots/'+name+'-cmdbar.png' });
    await page.tap('.command-go');
  }
  await page.waitForTimeout(150);
  r.toast = await page.textContent('.quality-toast');
  r.chip = await page.isVisible('.god-chip');
  r.god = await page.evaluate(()=>{ const w=window.__TR.world(); return w.ships.find(s=>s.id===w.playerId).godMode; });
  r.paused = await page.isVisible('.menu-overlay');
  // escape closes bar, doesn't pause
  if (!touch) { await page.keyboard.press('Slash'); await page.waitForTimeout(80); await page.keyboard.press('Escape'); await page.waitForTimeout(80); r.barAfterEsc = await page.isVisible('.command-bar'); r.pausedAfterEsc = await page.isVisible('.menu-overlay:not(.hidden)'); }
  // unknown
  r.unknown = await page.evaluate(()=>window.__TR.runCommand('/fly'));
  // aggressive bots: teleport player next to bots and sit for 12s while firing
  await page.evaluate(()=>{ window.__TR.inject({ thrust: 0, turn: 0 }); });
  const t0 = await page.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); me.invuln=0; const bots=w.ships.filter(s=>s.isBot&&s.alive); for (const b of bots.slice(0,6)) { b.x = me.x + 220*Math.cos(b.id); b.y = me.y + 220*Math.sin(b.id); b.aiTargetId = me.id; b.aiState='hunt'; } return { kills: me.kills }; });
  let minHull = 1e9; 
  for (let i=0;i<40;i++){ await page.waitForTimeout(500); const h = await page.evaluate(()=>{ const w=window.__TR.world(); if(!w) return -1; const me=w.ships.find(s=>s.id===w.playerId); window.__TR.chooseUpgrade(0); me.invuln=0; return me.alive ? me.hull/me.maxHull : 0; }); minHull=Math.min(minHull,h); }
  const after = await page.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); return { alive: me.alive, kills: me.kills, hull: me.hull, max: me.maxHull, over: w.gameOver, fps: window.__TR.fps() }; });
  r.minHullFrac = minHull; r.after = after; r.killsBefore = t0.kills;
  await page.evaluate(()=>window.__TR.inject({}));
  await page.screenshot({ path: '/workspace/torpedo-riptide-shots/'+name+'-god.png' });
  r.offState = await page.evaluate(()=>{ window.__TR.runCommand('/god-mode off'); const w=window.__TR.world(); return w.ships.find(s=>s.id===w.playerId).godMode; });
  if (!touch) {
    await page.evaluate(()=>{ window.__TR.start('Control'); });
    await page.waitForTimeout(300);
    await page.evaluate(()=>{ window.__TR.inject({ thrust: 0, turn: 0 }); const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); me.invuln=0; const bots=w.ships.filter(s=>s.isBot&&s.alive); for (const b of bots.slice(0,6)) { b.x = me.x + 220*Math.cos(b.id); b.y = me.y + 220*Math.sin(b.id); } });
    let mh=1; for (let i=0;i<40;i++){ await page.waitForTimeout(500); const h = await page.evaluate(()=>{ const w=window.__TR.world(); if(!w) return 0; const me=w.ships.find(s=>s.id===w.playerId); window.__TR.chooseUpgrade(0); me.invuln=0; return me.alive ? me.hull/me.maxHull : 0; }); mh=Math.min(mh,h); if (h<=0) break; }
    r.controlMinHullNoGod = mh;
  }
  r.errs = errs;
  out[name]=r;
  await ctx.close();
}
console.log(JSON.stringify(out,null,1));
await browser.close(); srv.kill(); process.exit(0);
