import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4233; const ROOM = Number(process.argv[2]||61);
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort'], { cwd: '/workspace/torpedo-riptide-cmds', stdio: ['ignore','pipe','pipe'] });
srv.stdout.on('data',()=>{}); srv.stderr.on('data',()=>{});
for (let i=0;i<60;i++){ try { const r=await fetch('http://127.0.0.1:'+port+'/torpedo-riptide/'); if (r.ok) break; } catch {} await new Promise(r=>setTimeout(r,250)); }
const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
async function client(name){ const ctx = await browser.newContext({ viewport:{width:1280,height:720} }); const page = await ctx.newPage(); const errs=[]; page.on('pageerror',e=>errs.push(String(e))); page.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); }); await page.addInitScript((r)=>{ window.__TR_ROOM_START__=r; localStorage.setItem('tr_tut_done_v1','1'); }, ROOM); await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/'); await page.waitForFunction(()=>!!window.__TR); await page.evaluate(async(n)=>{ window.__TR.setDifficulty('easy'); await window.__TR.startOnline(n); }, name); return {page, errs}; }
const rep = {};
try {
  const A = await client('Alpha'); await sleep(1500); const B = await client('Bravo');
  await sleep(2500);
  for (let i=0;i<20;i++){ const ph = await Promise.all([A.page,B.page].map(p=>p.evaluate(()=>window.__TR.online()?.phase))); if (ph.every(x=>x==='playing')) break; for (const p of [A.page,B.page]) await p.evaluate(()=>{ window.__TR.shortenLobby(50); document.getElementById('btn-start-now')?.click(); }); await sleep(400); }
  const hostIsA = await A.page.evaluate(()=>window.__TR.online()?.host);
  const H = hostIsA ? A : B; const G = hostIsA ? B : A;
  rep.players = await H.page.evaluate(()=>window.__TR.online()?.players);
  await sleep(1000);
  const guestOnHost = () => H.page.evaluate(()=>{ const w=window.__TR.world(); const g=w.ships.find(s=>!s.isBot && s.id!==w.playerId); return { x:Math.round(g.x), y:Math.round(g.y), mag:!!g.cmdMagnet, fleet:!!g.fleetOn, can:g.cannonOverride??0 }; });
  for (const c of ['/magnet on','/fleet on','/cannon 12','/weather whirlpool']) rep[c] = await G.page.evaluate((c)=>window.__TR.runCommand(c), c);
  await sleep(800);
  rep.hostSeesGuest = await guestOnHost();
  rep.hostWhirlpools = await H.page.evaluate(()=>(window.__TR.world().whirlpools||[]).length);
  rep.guestWhirlpools = await G.page.evaluate(()=>(window.__TR.world().whirlpools||[]).length);
  rep.guestSeesEscorts = await G.page.evaluate(()=>(window.__TR.world().escorts||[]).length);
  rep.hostSeesGuestEscorts = await H.page.evaluate(()=>(window.__TR.world().escorts||[]).length);
  rep.freeze = await G.page.evaluate(()=>window.__TR.runCommand('/freeze'));
  await sleep(600);
  rep.frozenOnHost = await H.page.evaluate(()=>window.__TR.world().ships.filter(s=>(s.freezeTimer??0)>0).map(s=>s.isBot?'bot':'human'));
  rep.frozenOnGuestView = await G.page.evaluate(()=>window.__TR.world().ships.filter(s=>(s.freezeTimer??0)>0).length);
  const before = await guestOnHost();
  await G.page.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); });
  // /tp via chart click on guest
  await G.page.evaluate(()=>window.__TR.runCommand('/tp'));
  await sleep(300);
  const box = await G.page.locator('.tp-map').boundingBox();
  await G.page.mouse.click(box.x+box.width*0.8, box.y+box.height*0.2);
  await sleep(900);
  const after = await guestOnHost();
  rep.tpMovedOnHost = Math.round(Math.hypot(after.x-before.x, after.y-before.y));
  rep.guestShipNear = await G.page.evaluate(()=>{ const w=window.__TR.world(); const me=w.ships.find(s=>s.id===w.playerId); return [Math.round(me.x), Math.round(me.y)]; });
  rep.hostAfter = after;
  // guest fires a broadside: expect 12 + 9 balls on host
  await G.page.evaluate(()=>window.__TR.inject({ firePort: true }));
  await sleep(120);
  await G.page.evaluate(()=>window.__TR.inject({}));
  await sleep(150);
  rep.guestBallsOnHost = await H.page.evaluate(()=>{ const w=window.__TR.world(); const g=w.ships.find(s=>!s.isBot && s.id!==w.playerId); return w.cannonballs.filter(b=>b.ownerId===g.id).length; });
  await G.page.screenshot({ path: '/workspace/torpedo-riptide-shots/more-cmds-online-guest.png' });
  rep.fpsGuest = await G.page.evaluate(()=>window.__TR.fps());
  rep.errs = [...A.errs, ...B.errs].slice(0,5);
  for (const p of [A.page,B.page]) await p.evaluate(()=>window.__TR.leaveOnline()).catch(()=>{});
} catch(e) { rep.error = String(e); }
console.log(JSON.stringify(rep, null, 1));
await browser.close(); srv.kill(); process.exit(0);
