import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4210;
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort','--outDir','/tmp/dist-h'], { cwd: '/workspace/torpedo-riptide', stdio: ['ignore','pipe','pipe'] });
await new Promise((res)=>{ srv.stdout.on('data', d=>{ if(String(d).includes(String(port))) res(); }); });
const browser = await chromium.launch();
const out = {};
for (const [name, vp, dpr, touch] of [['desktop',{width:1280,height:800},1,false],['mobile',{width:390,height:844},2,true]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e=>errs.push(String(e))); page.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
  await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/');
  await page.waitForTimeout(500);
  const r = {};
  for (const god of [false, true]) {
    await page.evaluate((g)=>{ localStorage.setItem('tr_tut_done_v1','1'); window.__TR.setDifficulty('easy'); window.__TR.start('T'); window.__TR.setGodMode(g); window.__TR.inject({thrust:0,turn:0}); }, god);
    await page.waitForTimeout(300);
    // park target 600 off the beam (not in line with the bow), push other bots far away
    await page.evaluate(()=>{
      const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); me.invuln=0;
      const bots=w.ships.filter(s=>s.isBot);
      bots.forEach((b,i)=>{ b.x=me.x+1700+i*10; b.y=me.y+1700; b.vx=b.vy=0; b.invuln=0; });
      for (const isl of w.islands) { isl.x = me.x+1600; isl.y = me.y-1600; }
      const tgt=bots[0]; tgt.x = me.x + Math.cos(me.angle+1.25)*360; tgt.y = me.y + Math.sin(me.angle+1.25)*360; tgt.hull=tgt.maxHull=120; window.__tgt=tgt.id; window.__me0=[me.x,me.y,me.angle];
    });
    await page.evaluate(()=>window.__TR.inject({thrust:0,turn:0,fireTorpedo:true}));
    await page.waitForTimeout(60); await page.evaluate(()=>window.__TR.inject({thrust:0,turn:0}));
    const samples=[]; let shot=false;
    for (let i=0;i<30;i++){
      await page.waitForTimeout(25);
      const s = await page.evaluate(()=>{ const w=window.__TR.world(); const t=w.torpedoes[0]; const tg=w.ships.find(x=>x.id===window.__tgt); return { tor: t?[t.x,t.y,Math.atan2(t.vy,t.vx),!!t.homing,t.targetId]:null, tgtAlive: tg.alive, tgtHull: tg.hull }; });
      samples.push(s);
      if (god && !shot && s.tor && i>=3) { shot=true; await page.screenshot({ path: '/workspace/torpedo-riptide-shots/homing-torpedo'+(name==='mobile'?'-mobile':'')+'.png' }); }
    }
    const tors = samples.filter(s=>s.tor).map(s=>s.tor);
    const heads = tors.map(t=>t[2]);
    let turn = 0; for (let i=1;i<heads.length;i++){ let d=heads[i]-heads[i-1]; d=Math.atan2(Math.sin(d),Math.cos(d)); turn+=Math.abs(d); }
    const last = samples[samples.length-1];
    r[god?'god':'normal'] = { samples: tors.length, totalTurnRad: +turn.toFixed(2), homingFlag: tors[0]?.[3], locked: tors.find(t=>t[4]!=null)?.[4]===undefined?null:tors.find(t=>t[4]!=null)?.[4], targetHullAfter: last.tgtHull, targetAlive: last.tgtAlive, fps: await page.evaluate(()=>window.__TR.fps()) };
  }
  r.errs = errs; out[name]=r; await ctx.close();
}
console.log(JSON.stringify(out,null,1));
await browser.close(); srv.kill(); process.exit(0);
