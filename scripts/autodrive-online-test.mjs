// Two real clients (host + guest) both on Auto Drive. Run: node scripts/autodrive-online-test.mjs [roomIndex]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4195; const ROOM = Number(process.argv[2] || 83);
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort'], { cwd: process.cwd(), stdio: ['ignore','pipe','pipe'] });
await new Promise((res)=>{ srv.stdout.on('data', d=>{ if(String(d).includes(String(port))) res(); }); });
const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));
const browser = await chromium.launch();
async function client(name){ const ctx = await browser.newContext({ viewport:{width:1280,height:720} }); const page = await ctx.newPage(); const errs=[]; page.on('pageerror',e=>errs.push(String(e))); page.on('console',m=>{ if(m.type()==='error') errs.push(m.text()); }); await page.addInitScript((r)=>{ window.__TR_ROOM_START__=r; localStorage.setItem('tr_tut_done_v1','1'); }, ROOM); await page.goto('http://127.0.0.1:'+port+'/'); await page.waitForFunction(()=>!!window.__TR); await page.evaluate(async(n)=>{ window.__TR.setDifficulty('easy'); await window.__TR.startOnline(n); }, name); return {page, errs, name}; }
const rep = {};
try {
  const A = await client('Alpha'); await sleep(1500); const B = await client('Bravo');
  await sleep(2500);
  for (let i=0;i<20;i++){ const ph = await Promise.all([A.page,B.page].map(p=>p.evaluate(()=>window.__TR.online()?.phase))); if (ph.every(x=>x==='playing')) break; for (const p of [A.page,B.page]) await p.evaluate(()=>{ window.__TR.shortenLobby(50); document.getElementById('btn-start-now')?.click(); }); await sleep(400); }
  const hostIsA = await A.page.evaluate(()=>window.__TR.online()?.host);
  rep.host = hostIsA ? 'Alpha' : 'Bravo';
  rep.phases = await Promise.all([A.page,B.page].map(p=>p.evaluate(()=>window.__TR.online()?.phase)));
  const kills = (p)=>p.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); return { kills: me.kills, alive: me.alive, x: Math.round(me.x), y: Math.round(me.y) }; });
  const before = await Promise.all([kills(A.page), kills(B.page)]);
  for (const c of [A,B]) { await c.page.evaluate(()=>{ window.__TR.runCommand('/god-mode on'); window.__TR.runCommand('/autodrive on'); }); }
  await sleep(500);
  rep.autoFlags = await Promise.all([A.page,B.page].map(p=>p.evaluate(()=>window.__TR.autoDrive())));
  rep.btnVisible = await Promise.all([A.page,B.page].map(p=>p.isVisible('.hud-auto-btn')));
  const fps = [[],[]]; const t0 = Date.now();
  while (Date.now()-t0 < 20000) { await sleep(1000); const f = await Promise.all([A.page,B.page].map(p=>p.evaluate(()=>window.__TR.fps()))); f.forEach((v,i)=>fps[i].push(v)); }
  const after = await Promise.all([kills(A.page), kills(B.page)]);
  rep.before = before; rep.after = after;
  rep.fpsMin = fps.map(a=>Math.min(...a)); rep.fpsMedian = fps.map(a=>a.sort((x,y)=>x-y)[Math.floor(a.length/2)]);
  rep.errs = [...A.errs, ...B.errs].slice(0,6);
  for (const p of [A.page,B.page]) await p.evaluate(()=>window.__TR.leaveOnline()).catch(()=>{});
} catch(e) { rep.error = String(e); }
console.log(JSON.stringify(rep));
await browser.close(); srv.kill(); process.exit(0);
