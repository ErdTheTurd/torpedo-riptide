import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4279; const ROOM = Number(process.argv[2]||137);
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort'], { cwd: '/workspace/torpedo-riptide-tp-here', stdio: ['ignore','pipe','pipe'] });
for (let i=0;i<60;i++){ try { const r=await fetch('http://127.0.0.1:'+port+'/torpedo-riptide/'); if (r.ok) break; } catch {} await new Promise(r=>setTimeout(r,250)); }
const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
async function client(name){
  const ctx = await browser.newContext({ viewport:{width:1280,height:720} });
  const page = await ctx.newPage();
  const errs=[];
  page.on('pageerror',e=>errs.push(String(e)));
  page.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
  await page.addInitScript((r)=>{ window.__TR_ROOM_START__=r; localStorage.setItem('tr_tut_done_v1','1'); }, ROOM);
  await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/');
  await page.waitForFunction(()=>!!window.__TR);
  await page.evaluate(async(n)=>{ window.__TR.setDifficulty('easy'); await window.__TR.startOnline(n); }, name);
  return {page, errs};
}
const WORLD=3400; const wd=(d)=>{d%=WORLD; if(d>WORLD/2)d-=WORLD; if(d<-WORLD/2)d+=WORLD; return d;}; const dist = (a,b)=>Math.hypot(wd(a.x-b.x), wd(a.y-b.y));
const view = (page) => page.evaluate(()=>{
  const w=window.__TR.world();
  const me=w.ships.find(s=>s.id===w.playerId);
  return {
    me:{id:me.id,name:me.name,x:me.x,y:me.y,r:me.radius},
    ships:w.ships.filter(s=>s.alive && s.sinking===0).map(s=>({id:s.id,name:s.name,bot:s.isBot,x:s.x,y:s.y,r:s.radius})),
  };
});
const rep = { room: ROOM };
try {
  const A = await client('Alpha');
  await sleep(1800);
  const B = await client('Bravo');
  await sleep(2800);
  for (let i=0;i<24;i++){
    const ph = await Promise.all([A.page,B.page].map(p=>p.evaluate(()=>window.__TR.online()?.phase)));
    if (ph.every(x=>x==='playing')) break;
    for (const p of [A.page,B.page]) await p.evaluate(()=>{ window.__TR.shortenLobby(50); document.getElementById('btn-start-now')?.click(); });
    await sleep(450);
  }
  rep.phases = await Promise.all([A.page,B.page].map(p=>p.evaluate(()=>window.__TR.online())));
  const hostIsA = await A.page.evaluate(()=>window.__TR.online()?.host);
  const H = hostIsA ? A : B;
  const G = hostIsA ? B : A;
  rep.host = hostIsA ? 'Alpha' : 'Bravo';
  await sleep(800);
  await H.page.evaluate(()=>window.__TR.runCommand('/god-mode'));
  await G.page.evaluate(()=>window.__TR.runCommand('/god-mode'));

  // Guest summons everyone to itself
  const gBefore = await view(G.page);
  rep.guestHere = await G.page.evaluate(()=>window.__TR.runCommand('/tp here'));
  await sleep(350);
  const gAfter = await view(G.page);
  rep.guestDists = gAfter.ships.map(s=>({name:s.name,d:Math.round(dist(s,gAfter.me))}));
  const hAfterGuest = await view(H.page);
  const guestMeOnHost = hAfterGuest.ships.find(s=>s.name==='Bravo' || s.name==='Alpha' && s.name!==undefined);
  const guestName = gAfter.me.name;
  const hostGuest = hAfterGuest.ships.find(s=>s.name===guestName);
  const othersOnGuest = gAfter.ships.filter(s=>s.id!==gAfter.me.id);
  const othersOnHost = hAfterGuest.ships.filter(s=>s.name!==guestName);
  rep.guestName = guestName;
  rep.guestViewNear = othersOnGuest.filter(s=>dist(s,gAfter.me)<560).length + '/' + othersOnGuest.length;
  rep.hostViewNearGuest = hostGuest ? othersOnHost.filter(s=>dist(s,hostGuest)<560).length + '/' + othersOnHost.length : 'missing guest';
  rep.guestSelfMoved = Math.round(dist(gBefore.me, gAfter.me));
  // compare positions host vs guest for same names
  let maxDelta = 0;
  for (const s of gAfter.ships) {
    const o = hAfterGuest.ships.find(x=>x.name===s.name);
    if (o) maxDelta = Math.max(maxDelta, dist(s,o));
  }
  rep.guestSummonHostGuestDelta = Math.round(maxDelta);

  await sleep(1500);
  const gLater = await view(G.page);
  const hLater = await view(H.page);
  let laterDelta = 0;
  for (const s of gLater.ships) {
    const o = hLater.ships.find(x=>x.name===s.name);
    if (o) laterDelta = Math.max(laterDelta, dist(s,o));
  }
  rep.afterSettleDelta = Math.round(laterDelta);
  const hostGuestLater = hLater.ships.find(s=>s.name===guestName);
  rep.stillNearAfterSettle = hostGuestLater ? hLater.ships.filter(s=>s.name!==guestName && dist(s, hostGuestLater)<700).length : -1;

  // Host summons one guest by name
  const hostName = (await view(H.page)).me.name;
  rep.hostName = hostName;
  // move guest away first if clustered
  rep.hostNamed = await H.page.evaluate((n)=>window.__TR.runCommand('/tp here ' + n), guestName);
  await sleep(1100);
  const hNamed = await view(H.page);
  const gNamed = await view(G.page);
  const hostMe = hNamed.me;
  const guestOnHost = hNamed.ships.find(s=>s.name===guestName);
  const guestOnGuest = gNamed.ships.find(s=>s.name===guestName);
  rep.namedDistOnHost = guestOnHost ? Math.round(dist(guestOnHost, hostMe)) : -1;
  rep.namedDistOnGuest = guestOnGuest ? Math.round(dist(guestOnGuest, gNamed.ships.find(s=>s.name===hostName) || gNamed.me)) : -1;
  rep.guestSeesOwnPos = guestOnGuest ? [Math.round(guestOnGuest.x), Math.round(guestOnGuest.y)] : null;
  rep.hostSeesGuestPos = guestOnHost ? [Math.round(guestOnHost.x), Math.round(guestOnHost.y)] : null;

  // Guest pulls host with /tp <name> me
  rep.guestPull = await G.page.evaluate((n)=>window.__TR.runCommand('/tp ' + n + ' me'), hostName);
  await sleep(1100);
  const hPull = await view(H.page);
  const gPull = await view(G.page);
  const hostOnGuest = gPull.ships.find(s=>s.name===hostName);
  rep.pullDistOnGuest = hostOnGuest ? Math.round(dist(hostOnGuest, gPull.me)) : -1;
  const guestOnHost2 = hPull.ships.find(s=>s.name===guestName);
  rep.pullDistOnHost = guestOnHost2 ? Math.round(dist(hPull.me, guestOnHost2)) : -1;

  await G.page.screenshot({ path: '/workspace/torpedo-riptide-tp-here/artifacts/online-guest.png' });
  rep.errs = [...A.errs, ...B.errs].slice(0,8);
  for (const p of [A.page,B.page]) await p.evaluate(()=>window.__TR.leaveOnline()).catch(()=>{});
} catch(e) { rep.error = String(e && e.stack || e); }
console.log(JSON.stringify(rep, null, 1));
await browser.close(); srv.kill(); process.exit(0);
