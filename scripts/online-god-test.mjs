import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const dir = process.argv[2]; const port = Number(process.argv[3]); const ROOM = Number(process.argv[4]||37); const doGod = process.argv[5] !== 'nogod';
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort','--outDir',dir], { cwd: '/workspace/torpedo-riptide', stdio: ['ignore','pipe','pipe'] });
await new Promise((res)=>{ srv.stdout.on('data', d=>{ if(String(d).includes(String(port))) res(); }); });
const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));
const browser = await chromium.launch();
async function client(name){ const ctx = await browser.newContext({ viewport:{width:1280,height:720} }); const page = await ctx.newPage(); const errs=[]; page.on('pageerror',e=>errs.push(String(e))); await page.addInitScript((r)=>{ window.__TR_ROOM_START__=r; localStorage.setItem('tr_tut_done_v1','1'); }, ROOM); await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/'); await page.waitForFunction(()=>!!window.__TR); await page.evaluate(async(n)=>{ window.__TR.setDifficulty('easy'); await window.__TR.startOnline(n); }, name); return {page, errs}; }
const rep = {};
try {
  const A = await client('Alpha'); await sleep(1500); const B = await client('Bravo');
  await sleep(2500);
  for (let i=0;i<20;i++){ const ph = await Promise.all([A.page,B.page].map(p=>p.evaluate(()=>window.__TR.online()?.phase))); if (ph.every(x=>x==='playing')) break; for (const p of [A.page,B.page]) await p.evaluate(()=>{ window.__TR.shortenLobby(50); document.getElementById('btn-start-now')?.click(); }); await sleep(400); }
  const hostIsA = await A.page.evaluate(()=>window.__TR.online()?.host);
  const H = hostIsA ? A : B; const G = hostIsA ? B : A;
  rep.host = hostIsA ? 'Alpha' : 'Bravo';
  rep.players = await H.page.evaluate(()=>window.__TR.online()?.players);
  await sleep(1200);
  // Prediction smoothness on guest: thrust+turn 4s, measure per-frame deviation from velocity integration
  rep.guestJitter = await G.page.evaluate(async ()=>{
    window.__TR.inject({ thrust: 1, turn: 0.35 });
    await new Promise(r=>setTimeout(r,800));
    const samples=[]; let last=null; const end=performance.now()+4000;
    await new Promise(res=>{ const f=(t)=>{ const w=window.__TR.world(); const me=w?.ships.find(s=>s.id===w.playerId); if(me){ samples.push([t,me.x,me.y,me.vx,me.vy]); } if(t<end) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    window.__TR.inject({});
    const wd=(d)=>((((d+1700)%3400)+3400)%3400)-1700;
    let dev=0, maxDev=0, n=0;
    for (let i=1;i<samples.length;i++){ const [t0,x0,y0,vx,vy]=samples[i-1]; const [t1,x1,y1]=samples[i]; const dt=(t1-t0)/1000; const ex=wd(x1-x0)-vx*dt, ey=wd(y1-y0)-vy*dt; const d=Math.hypot(ex,ey); dev+=d; maxDev=Math.max(maxDev,d); n++; }
    return { frames: n, meanDevPx: +(dev/n).toFixed(2), maxDevPx: +maxDev.toFixed(1) };
  });
  if (doGod) {
    // Guest (non-host) turns god mode on
    await G.page.evaluate(()=>window.__TR.runCommand('/god-mode on'));
    await sleep(900);
    rep.hostSeesGuestGod = await H.page.evaluate(()=>{ const w=window.__TR.world(); return w.ships.filter(s=>!s.isBot && s.id!==w.playerId).map(s=>s.godMode); });
    rep.guestSeesOwnGod = await G.page.evaluate(()=>{ const w=window.__TR.world(); return w.ships.find(s=>s.id===w.playerId)?.godMode; });
    // Host fires a torpedo salvo at the guest ship
    rep.guestHit = await H.page.evaluate(async ()=>{ const w=window.__TR.world(); const g=w.ships.find(s=>!s.isBot && s.id!==w.playerId); const bot=w.ships.find(s=>s.isBot); g.invuln=0; const before=g.hull; for(let k=0;k<4;k++) w.torpedoes.push({ id: 990000+k, ownerId: bot.id, x: g.x-80-k*30, y: g.y, vx: 390, vy: 0, angle: 0, damage: 400, life: 3, maxLife: 3, wakePhase: 0 }); for (let k=0;k<20;k++){ await new Promise(r=>setTimeout(r,100)); g.invuln=0; } return { before, after: g.hull, alive: g.alive }; });
    // Guest speed on host with god (base max ~192 + wind)
    rep.guestTopSpeedOnHost = await (async ()=>{ await G.page.evaluate(()=>window.__TR.inject({ thrust: 1, turn: 0 })); let mx=0; for(let i=0;i<14;i++){ await sleep(250); const v = await H.page.evaluate(()=>{ const w=window.__TR.world(); const g=w.ships.find(s=>!s.isBot && s.id!==w.playerId); return Math.hypot(g.vx,g.vy); }); mx=Math.max(mx,v);} await G.page.evaluate(()=>window.__TR.inject({})); return Math.round(mx); })();
    // Host turns god mode on and gets torpedoed
    await H.page.evaluate(()=>window.__TR.runCommand('/god-mode on'));
    rep.hostHit = await H.page.evaluate(async ()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); const bot=w.ships.find(s=>s.isBot); me.invuln=0; const before=me.hull; for(let k=0;k<4;k++) w.torpedoes.push({ id: 991000+k, ownerId: bot.id, x: me.x-80-k*30, y: me.y, vx: 390, vy: 0, angle: 0, damage: 400, life: 3, maxLife: 3, wakePhase: 0 }); for (let k=0;k<20;k++){ await new Promise(r=>setTimeout(r,100)); me.invuln=0; } return { before, after: me.hull, alive: me.alive }; });
    await sleep(500);
    rep.guestSeesHostGod = await G.page.evaluate(()=>{ const w=window.__TR.world(); return w.ships.filter(s=>!s.isBot && s.id!==w.playerId).map(s=>s.godMode); });
    rep.guestHullOnGuest = await G.page.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); return [me.hull, me.maxHull, me.alive]; });
    await G.page.screenshot({ path: '/workspace/torpedo-riptide-shots/online-guest.png' });
    await H.page.screenshot({ path: '/workspace/torpedo-riptide-shots/online-host.png' });
  }
  rep.errs = [...A.errs, ...B.errs].slice(0,5);
  for (const p of [A.page,B.page]) await p.evaluate(()=>window.__TR.leaveOnline()).catch(()=>{});
} catch(e) { rep.error = String(e); }
console.log(JSON.stringify(rep));
await browser.close(); srv.kill(); process.exit(0);
