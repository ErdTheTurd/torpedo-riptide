import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4211, ROOM = 35;
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort','--outDir','/tmp/dist-h'], { cwd: '/workspace/torpedo-riptide', stdio: ['ignore','pipe','pipe'] });
await new Promise((res)=>{ srv.stdout.on('data', d=>{ if(String(d).includes(String(port))) res(); }); });
const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));
const browser = await chromium.launch();
async function client(name){ const ctx = await browser.newContext({ viewport:{width:1280,height:720} }); const page = await ctx.newPage(); const errs=[]; page.on('pageerror',e=>errs.push(String(e))); await page.addInitScript((r)=>{ window.__TR_ROOM_START__=r; localStorage.setItem('tr_tut_done_v1','1'); }, ROOM); await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/'); await page.waitForFunction(()=>!!window.__TR); await page.evaluate(async(n)=>{ window.__TR.setDifficulty('easy'); await window.__TR.startOnline(n); }, name); return {page, errs}; }
const rep = {};
try {
  const A = await client('Alpha'); await sleep(1500); const B = await client('Bravo'); await sleep(2500);
  for (let i=0;i<20;i++){ const ph = await Promise.all([A.page,B.page].map(p=>p.evaluate(()=>window.__TR.online()?.phase))); if (ph.every(x=>x==='playing')) break; for (const p of [A.page,B.page]) await p.evaluate(()=>{ window.__TR.shortenLobby(50); document.getElementById('btn-start-now')?.click(); }); await sleep(400); }
  const hostIsA = await A.page.evaluate(()=>window.__TR.online()?.host);
  const H = hostIsA ? A : B; const G = hostIsA ? B : A;
  await sleep(1000);
  for (const [label, shooter, other] of [['guestShoots', G, H], ['hostShoots', H, G]]) {
    await shooter.page.evaluate(()=>window.__TR.runCommand('/god-mode on'));
    await sleep(900);
    // On host: park a bot off the shooter's beam
    const prep = await H.page.evaluate((shooterIsHost)=>{
      const w=window.__TR.world(); const humans=w.ships.filter(s=>!s.isBot);
      const me = shooterIsHost ? w.ships.find(s=>s.id===w.playerId) : humans.find(s=>s.id!==w.playerId);
      const bots=w.ships.filter(s=>s.isBot&&s.alive);
      const bot=bots[0]; bots.slice(1).forEach(b=>{ b.x=me.x+1700; b.y=me.y+1700; });
      humans.filter(h=>h.id!==me.id).forEach(h=>{ h.x=me.x-1700; h.y=me.y-1700; });
      bot.x=me.x+Math.cos(me.angle+1.2)*380; bot.y=me.y+Math.sin(me.angle+1.2)*380; bot.vx=bot.vy=0; bot.invuln=0; bot.hull=bot.maxHull=120; window.__bot=bot.id; me.torpedoCharges=3; me.torpedoFireCd=0;
      return { shooter: me.id, bot: bot.id };
    }, shooter===H);
    await shooter.page.evaluate(()=>window.__TR.inject({fireTorpedo:true}));
    await sleep(120); await shooter.page.evaluate(()=>window.__TR.inject({}));
    const seen = { hostHoming:false, clientHoming:false, clientLocked:false };
    for (let i=0;i<14;i++){ await sleep(60);
      const h = await H.page.evaluate(()=>{ const w=window.__TR.world(); const t=w.torpedoes.find(x=>x.homing); return !!t; });
      const c = await G.page.evaluate(()=>{ const w=window.__TR.world(); const t=w.torpedoes.find(x=>x.homing); return t?{locked:t.targetId!=null}:null; });
      seen.hostHoming ||= h; if (c){ seen.clientHoming=true; seen.clientLocked ||= c.locked; }
      if (label==='guestShoots' && seen.clientLocked && !seen.shot) { seen.shot=true; await G.page.screenshot({ path:'/workspace/torpedo-riptide-shots/homing-online-guest.png' }); }
    }
    await sleep(500);
    seen.botHull = await H.page.evaluate(()=>{ const w=window.__TR.world(); const b=w.ships.find(s=>s.id===window.__bot); return b? [b.hull,b.alive] : null; });
    rep[label]=seen;
    await shooter.page.evaluate(()=>window.__TR.runCommand('/god-mode off'));
  }
  rep.errs=[...A.errs,...B.errs].slice(0,5);
  for (const p of [A.page,B.page]) await p.evaluate(()=>window.__TR.leaveOnline()).catch(()=>{});
} catch(e){ rep.error=String(e); }
console.log(JSON.stringify(rep));
await browser.close(); srv.kill(); process.exit(0);
