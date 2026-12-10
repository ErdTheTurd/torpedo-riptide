import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4193;
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort','--outDir','/tmp/dist-new'], { cwd: '/workspace/torpedo-riptide', stdio: ['ignore','pipe','pipe'] });
await new Promise((res)=>{ srv.stdout.on('data', d=>{ if(String(d).includes(String(port))) res(); }); });
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport:{width:1280,height:800} })).newPage();
await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/');
await page.waitForTimeout(500);
const res = {};
for (const god of [true,false]) {
  await page.evaluate((g)=>{ localStorage.setItem('tr_tut_done_v1','1'); window.__TR.start('T'); window.__TR.setGodMode(g); window.__TR.inject({thrust:0,turn:0}); }, god);
  await page.waitForTimeout(300);
  const r = await page.evaluate(async ()=>{
    const w = window.__TR.world(); const me = w.ships.find(s=>s.id===w.playerId); me.invuln = 0;
    const bot = w.ships.find(s=>s.isBot);
    const before = me.hull;
    for (let k=0;k<4;k++) w.torpedoes.push({ id: 900000+k, ownerId: bot.id, x: me.x - 80 - k*30, y: me.y, vx: 390, vy: 0, angle: 0, damage: 400, life: 3, maxLife: 3, wakePhase: 0 });
    await new Promise(r=>setTimeout(r,1500));
    const w2 = window.__TR.world(); const me2 = w2.ships.find(s=>s.id===w2.playerId);
    return { before, after: me2.hull, alive: me2.alive, sinking: me2.sinking };
  });
  res[god?'god':'noGod'] = r;
}
// god offense: one broadside vs a parked bot
await page.evaluate(()=>{ window.__TR.start('T2'); window.__TR.setGodMode(true); window.__TR.inject({thrust:0,turn:0}); });
await page.waitForTimeout(300);
res.offense = await page.evaluate(async ()=>{
  const w = window.__TR.world(); const me = w.ships.find(s=>s.id===w.playerId); me.invuln=0;
  const bot = w.ships.find(s=>s.isBot && s.alive); bot.invuln = 0;
  // put bot off starboard side (angle + 90deg)
  const a = me.angle + Math.PI/2; bot.x = me.x + Math.cos(a)*150; bot.y = me.y + Math.sin(a)*150; bot.vx=0; bot.vy=0;
  const hp = bot.hull;
  window.__TR.inject({thrust:0,turn:0,fireStarboard:true});
  await new Promise(r=>setTimeout(r,80)); window.__TR.inject({thrust:0,turn:0});
  await new Promise(r=>setTimeout(r,900));
  return { botHullBefore: hp, botAlive: bot.alive, botHull: bot.hull, reload: me.starReload, stats: null };
});
console.log(JSON.stringify(res));
await browser.close(); srv.kill(); process.exit(0);
