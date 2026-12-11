import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4193;
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort'], { cwd: process.cwd(), stdio: ['ignore','pipe','pipe'] });
await new Promise((res)=>{ srv.stdout.on('data', d=>{ if(String(d).includes(String(port))) res(); }); });
const browser = await chromium.launch();
const SHOTS = '/workspace/torpedo-riptide-shots/';
const RUN_MS = Number(process.env.RUN_MS || 15000);
const all = {};
for (const [name, vp, dpr, touch] of [['desktop',{width:1280,height:800},1,false],['mobile',{width:390,height:844},2,true]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e=>errs.push(String(e))); page.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
  await page.goto('http://127.0.0.1:'+port+'/');
  await page.waitForTimeout(600);
  await page.evaluate(()=>{ localStorage.setItem('tr_tut_done_v1','1'); window.__TR.start('Tester'); });
  await page.waitForTimeout(500);
  const r = {};
  r.btnBeforeGod = await page.isVisible('.hud-auto-btn');
  r.cmdWithoutGod = await page.evaluate(()=>window.__TR.runCommand('/autodrive'));
  // enable god mode through the real command bar
  if (touch) { await page.tap('.hud-cmd-btn'); await page.waitForTimeout(150); await page.fill('#command-input','/god-mode'); await page.tap('.command-go'); }
  else { await page.keyboard.press('Slash'); await page.waitForTimeout(100); await page.keyboard.type('god-mode'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(300);
  r.btnVisible = await page.isVisible('.hud-auto-btn');
  r.btnText = await page.textContent('.hud-auto-btn');
  // layout: no overlap between HUD chips, nothing clipped, clear of joystick
  r.layout = await page.evaluate(()=>{
    const els = [...document.querySelectorAll('.hud-top-left > *')].filter(e=>e.offsetParent!==null).map(e=>({c:e.className.split(' ')[0], r:e.getBoundingClientRect()}));
    const overlaps = [];
    for (let i=0;i<els.length;i++) for (let j=i+1;j<els.length;j++){ const a=els[i].r,b=els[j].r; if (a.left<b.right-0.5&&b.left<a.right-0.5&&a.top<b.bottom-0.5&&b.top<a.bottom-0.5) overlaps.push(els[i].c+'/'+els[j].c); }
    const btn = document.querySelector('.hud-auto-btn').getBoundingClientRect();
    const clipped = btn.left<0||btn.right>innerWidth||btn.top<0||btn.bottom>innerHeight;
    const stick = document.querySelector('#touch-controls .stick, #touch-controls [class*=stick], #touch-controls');
    const stickBtns = [...document.querySelectorAll('#touch-controls button, #touch-controls .joystick, #touch-controls [class*=stick]')].filter(e=>e.offsetParent!==null).map(e=>e.getBoundingClientRect());
    const hitsTouch = stickBtns.some(b=>btn.left<b.right&&b.left<btn.right&&btn.top<b.bottom&&b.top<btn.bottom);
    return { overlaps, clipped, hitsTouch, btn:[Math.round(btn.left),Math.round(btn.top),Math.round(btn.width),Math.round(btn.height)] };
  });
  const start = await page.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); return { kills: me.kills, x:me.x, y:me.y }; });
  // toggle on via the real button
  if (touch) await page.tap('.hud-auto-btn'); else await page.click('.hud-auto-btn');
  await page.waitForTimeout(200);
  r.btnTextOn = await page.textContent('.hud-auto-btn');
  r.autoOn = await page.evaluate(()=>window.__TR.autoDrive());
  // desktop: wiggle the mouse, must not cancel it
  if (!touch) { await page.mouse.move(300,300); await page.mouse.move(900,500); }
  const samples = [];
  const t0 = Date.now();
  let shot = false;
  let minIsl = 1e9, hullLow = 1e9;
  while (Date.now()-t0 < RUN_MS) {
    await page.waitForTimeout(250);
    const s = await page.evaluate(()=>{ const w=window.__TR.world(); if(!w) return null; const me=w.ships.find(s=>s.id===w.playerId);
      let mi=1e9; for (const i of w.islands){ let dx=Math.abs(me.x-i.x), dy=Math.abs(me.y-i.y); dx=Math.min(dx,3400-dx); dy=Math.min(dy,3400-dy); mi=Math.min(mi,Math.hypot(dx,dy)-i.radius-me.radius); }
      const enemies = w.ships.filter(o=>o.id!==me.id&&o.alive).length;
      return { x:me.x,y:me.y,kills:me.kills,alive:me.alive,fps:window.__TR.fps(),isl:mi,balls:w.cannonballs.length,torps:w.torpedoes.length,enemies, over:w.gameOver, auto:window.__TR.autoDrive(), score: me.score }; });
    if (!s) continue; samples.push(s); minIsl=Math.min(minIsl,s.isl);
    if (!shot && Date.now()-t0 > RUN_MS*0.6 && (s.balls>0||s.torps>0)) { await page.screenshot({ path: SHOTS+'god-mode-autodrive-'+name+'.png' }); shot = true; }
  }
  if (!shot) await page.screenshot({ path: SHOTS+'god-mode-autodrive-'+name+'.png' });
  let dist = 0; for (let i=1;i<samples.length;i++){ let dx=Math.abs(samples[i].x-samples[i-1].x), dy=Math.abs(samples[i].y-samples[i-1].y); dx=Math.min(dx,3400-dx); dy=Math.min(dy,3400-dy); dist+=Math.hypot(dx,dy); }
  const last = samples[samples.length-1];
  const fps = samples.map(s=>s.fps).filter(Boolean).sort((a,b)=>a-b);
  r.run = { seconds: RUN_MS/1000, killsStart:start.kills, killsEnd:last.kills, scoreEnd:last.score, travelled:Math.round(dist), minIslandGap:Math.round(minIsl), fpsMin:fps[0], fpsMedian:fps[Math.floor(fps.length/2)], stillOn:last.auto, alive:last.alive, maxBalls:Math.max(...samples.map(s=>s.balls)), maxTorps:Math.max(...samples.map(s=>s.torps)) };
  // clicking again turns it off and the helm returns
  if (touch) await page.tap('.hud-auto-btn'); else await page.click('.hud-auto-btn');
  await page.waitForTimeout(150);
  r.afterClickOff = { auto: await page.evaluate(()=>window.__TR.autoDrive()), text: await page.textContent('.hud-auto-btn') };
  // /autodrive on via the command, then god-mode off must hide + stop it
  r.cmdOn = await page.evaluate(()=>window.__TR.runCommand('/autodrive on'));
  r.autoAfterCmd = await page.evaluate(()=>window.__TR.autoDrive());
  await page.evaluate(()=>window.__TR.runCommand('/god-mode off'));
  await page.waitForTimeout(150);
  r.afterGodOff = { auto: await page.evaluate(()=>window.__TR.autoDrive()), btn: await page.isVisible('.hud-auto-btn') };
  const p1 = await page.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); return [me.x,me.y,me.angle]; });
  await page.waitForTimeout(1500);
  const p2 = await page.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); return [me.x,me.y,me.angle]; });
  r.drivesAfterOff = Math.hypot(p2[0]-p1[0],p2[1]-p1[1]) > 250 || Math.abs(p2[2]-p1[2]) > 0.4;
  // leaving the match clears it
  await page.evaluate(()=>{ window.__TR.runCommand('/god-mode on'); window.__TR.runCommand('/autodrive on'); });
  r.onBeforeLeave = await page.evaluate(()=>window.__TR.autoDrive());
  await page.evaluate(()=>window.__TR.leaveOnline());
  await page.waitForTimeout(300);
  r.afterLeave = { auto: await page.evaluate(()=>window.__TR.autoDrive()), btn: await page.isVisible('.hud-auto-btn') };
  r.errors = errs;
  all[name] = r;
  await ctx.close();
}
console.log(JSON.stringify(all, null, 1));
await browser.close(); srv.kill();
process.exit(0);
