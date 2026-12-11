import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4231;
const SH = '/workspace/torpedo-riptide-shots/';
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort'], { cwd: '/workspace/torpedo-riptide-cmds', stdio: ['ignore','pipe','pipe'] });
srv.stdout.on('data',()=>{}); srv.stderr.on('data',d=>process.stderr.write(d));
for (let i=0;i<60;i++){ try { const r=await fetch('http://127.0.0.1:'+port+'/torpedo-riptide/'); if (r.ok) break; } catch {} await new Promise(r=>setTimeout(r,250)); }
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
const out = {};
for (const [name, vp, dpr, touch] of [['desktop',{width:1280,height:800},1,false],['mobile',{width:390,height:844},3,true]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e=>errs.push(String(e))); page.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
  await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/');
  await page.waitForTimeout(700);
  await page.evaluate(()=>{ localStorage.setItem('tr_tut_done_v1','1'); window.__TR.start('Tester'); window.__TR.dismissTutorial(); });
  await page.waitForTimeout(500);
  const r = {};
  const run = async (cmd) => {
    if (touch) { await page.tap('.hud-cmd-btn'); await page.waitForTimeout(120); await page.fill('#command-input', cmd); await page.tap('.command-go'); }
    else { await page.keyboard.press('Slash'); await page.waitForTimeout(80); await page.keyboard.type(cmd.replace(/^\//,'')); await page.keyboard.press('Enter'); }
    await page.waitForTimeout(150);
    return await page.textContent('.quality-toast').catch(()=>null);
  };
  const me = () => page.evaluate(()=>{ const w=window.__TR.world(); const s=w.ships.find(s=>s.id===w.playerId); return {x:s.x,y:s.y,mag:!!s.cmdMagnet,fleet:!!s.fleetOn,can:s.cannonOverride??0}; });
  r.magnet = [await run('/magnet'), await me()];
  r.freeze = await run('/freeze');
  r.frozen = await page.evaluate(()=>window.__TR.world().ships.filter(s=>s.isBot && (s.freezeTimer??0)>0).length);
  r.fleet = await run('/fleet');
  // /cannon prompt like /give coins
  if (touch) { await page.tap('.hud-cmd-btn'); await page.waitForTimeout(120); await page.fill('#command-input','/cannon'); await page.tap('.command-go'); }
  else { await page.keyboard.press('Slash'); await page.waitForTimeout(80); await page.keyboard.type('cannon'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(150);
  r.cannonPrompt = [await page.textContent('.command-label'), await page.getAttribute('#command-input','placeholder')];
  if (touch) { await page.fill('#command-input','15'); await page.tap('.command-go'); } else { await page.keyboard.type('15'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(150);
  r.cannonToast = await page.textContent('.quality-toast');
  r.placeholderAfter = await page.getAttribute('#command-input','placeholder');
  r.weatherStorm = await run('/weather storm');
  await page.waitForTimeout(1200);
  if (name === 'desktop') await page.screenshot({ path: SH+'more-cmds-storm.png' });
  r.weatherWhirl = await run('/weather whirlpool');
  r.whirlpools = await page.evaluate(()=>(window.__TR.world().whirlpools||[]).length);
  // Sail near a whirlpool, fire a big broadside
  await page.evaluate(()=>{ const w=window.__TR.world(); const s=w.ships.find(s=>s.id===w.playerId); const p=w.whirlpools[0]; s.x=p.x-p.radius-60; s.y=p.y; s.angle=0; });
  await page.waitForTimeout(500);
  await page.evaluate(()=>window.__TR.inject({ fireStarboard: true, thrust: 0.6 }));
  await page.waitForTimeout(60);
  await page.evaluate(()=>window.__TR.inject({ fireStarboard: false, thrust: 0.6 }));
  await page.waitForTimeout(260);
  r.ballsMine = await page.evaluate(()=>{ const w=window.__TR.world(); return w.cannonballs.filter(b=>b.ownerId===w.playerId).length; });
  r.escorts = await page.evaluate(()=>(window.__TR.world().escorts||[]).length);
  await page.screenshot({ path: SH+(name==='desktop'?'more-cmds-fleet-cannon.png':'more-cmds-mobile.png') });
  await page.evaluate(()=>window.__TR.inject({}));
  // /tp chart
  await run('/tp');
  await page.waitForTimeout(300);
  r.tpOpen = await page.isVisible('.tp-overlay');
  if (name === 'desktop') { const box = await page.locator('.tp-map').boundingBox(); await page.mouse.move(box.x+box.width*0.3, box.y+box.height*0.7); await page.waitForTimeout(150); await page.screenshot({ path: SH+'more-cmds-tp-chart.png' }); }
  else await page.screenshot({ path: SH+'more-cmds-mobile-tp.png' });
  const before = await me();
  const box = await page.locator('.tp-map').boundingBox();
  if (touch) await page.tap('.tp-map', { position: { x: box.width*0.25, y: box.height*0.25 } });
  else await page.mouse.click(box.x+box.width*0.25, box.y+box.height*0.25);
  await page.waitForTimeout(250);
  const after = await me();
  r.tpMoved = Math.hypot(after.x-before.x, after.y-before.y).toFixed(0);
  r.tpClosed = !(await page.isVisible('.tp-overlay'));
  r.tpBounty = await run('/tp bounty');
  // /help
  await run('/help');
  await page.waitForTimeout(200);
  r.helpRows = await page.locator('.help-row').count();
  r.helpScroll = await page.evaluate(()=>{ const c=document.querySelector('.help-card'); const cs=getComputedStyle(c); return cs.overflowY+' '+c.scrollHeight+'/'+c.clientHeight; });
  await page.evaluate(()=>{ const c=document.querySelector('.help-card'); c.scrollTop = c.scrollHeight; });
  await page.waitForTimeout(100);
  r.helpLastVisible = await page.locator('.help-row').last().isVisible();
  await page.screenshot({ path: SH+'more-cmds-help-'+name+'.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.evaluate(()=>window.__TR.inject({ thrust: 0.8, turn: 0.3 }));
  const fs=[]; for (let i=0;i<6;i++){ await page.waitForTimeout(500); fs.push(await page.evaluate(()=>window.__TR.fps())); }
  r.fps = fs;
  r.state = await me();
  r.errors = errs;
  out[name] = r;
  await ctx.close();
}
console.log(JSON.stringify(out, null, 1));
await browser.close(); srv.kill();
