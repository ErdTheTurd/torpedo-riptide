import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const dir = process.argv[2]; const port = Number(process.argv[3]||4190); const label = process.argv[4]||'';
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort','--outDir',dir], { cwd: '/workspace/torpedo-riptide', stdio: ['ignore','pipe','pipe'] });
await new Promise((res)=>{ srv.stdout.on('data', d=>{ if(String(d).includes(String(port))) res(); }); });
const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
const results = {};
for (const [name, vp, dpr] of [['desktop',{width:1600,height:1000},2],['mobile',{width:390,height:844},3]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: name==='mobile' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e=>errs.push(String(e))); page.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
  await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/');
  await page.waitForTimeout(800);
  await page.evaluate(()=>{ localStorage.setItem('tr_tut_done_v1','1'); window.__TR.setQuality('high'); window.__TR.start('Bench'); });
  await page.waitForTimeout(500);
  await page.evaluate(()=>{ window.__TR.inject({ thrust: 1, turn: 0.4, holdPort: false, firePort: true, fireStarboard: true, fireTorpedo: true }); });
  await page.waitForTimeout(1500);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  const m0 = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  const r = await page.evaluate(async ()=>{
    const ft=[]; let last=performance.now(); const end=last+6000;
    // time spent in our frame: wrap via long measurement of rAF gaps
    await new Promise(res=>{ const f=(t)=>{ ft.push(t-last); last=t; if(t<end) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    ft.sort((a,b)=>a-b);
    const w = window.__TR.world();
    return { frames: ft.length, p50: ft[Math.floor(ft.length*0.5)], p95: ft[Math.floor(ft.length*0.95)], max: ft[ft.length-1], parts: w?.particles.length, ships: w?.ships.length, q: window.__TR.quality(), cw: document.getElementById('game').width, ch: document.getElementById('game').height };
  });
  const m1 = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  r.scriptMsPerFrame = +(((m1.ScriptDuration-m0.ScriptDuration)*1000)/r.frames).toFixed(2);
  r.taskMsPerFrame = +(((m1.TaskDuration-m0.TaskDuration)*1000)/r.frames).toFixed(2);
  r.layoutMsPerFrame = +(((m1.LayoutDuration-m0.LayoutDuration + m1.RecalcStyleDuration-m0.RecalcStyleDuration)*1000)/r.frames).toFixed(2);
  r.layoutCount = m1.LayoutCount-m0.LayoutCount;
  r.errs = errs.slice(0,5);
  results[name]=r;
  await ctx.close();
}
console.log(label, JSON.stringify(results));
await browser.close(); srv.kill();
process.exit(0);
