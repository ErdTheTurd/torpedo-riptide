import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const port = 4291; const ROOM = Number(process.argv[2] || 23);
const srv = spawn('npx', ['vite','preview','--host','127.0.0.1','--port',String(port),'--strictPort'], { cwd: '/workspace/torpedo-riptide-god-aura', stdio: ['ignore','pipe','pipe'] });
const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));
await sleep(2500);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader'] });
async function client(name){ const ctx = await browser.newContext({ viewport:{width:1280,height:720} }); const page = await ctx.newPage(); const errs=[]; page.on('pageerror',e=>errs.push(String(e))); page.on('console',m=>{ if(m.type()==='error') errs.push(m.text()); }); await page.addInitScript((r)=>{ window.__TR_ROOM_START__=r; localStorage.setItem('tr_tut_done_v1','1'); }, ROOM); await page.goto('http://127.0.0.1:'+port+'/torpedo-riptide/'); await page.waitForFunction(()=>!!window.__TR); await page.evaluate(async(n)=>{ window.__TR.setDifficulty('easy'); await window.__TR.startOnline(n); }, name); return {page, errs}; }
const cmd = async (p, c) => { await p.keyboard.press('Slash'); await sleep(100); await p.keyboard.type(c); await p.keyboard.press('Enter'); await sleep(250); return p.textContent('.quality-toast').catch(()=>null); };
const state = (p) => p.evaluate(()=>{ const w=window.__TR.world(); if (!w) return []; return w.ships.filter(s=>s.alive).map(s=>({id:s.id, name:s.name, me:s.id===w.playerId, god:!!s.godMode, hull:Math.round(s.hull), alive:s.alive, x:Math.round(s.x), y:Math.round(s.y)})); });
const rep = {};
try {
  const A = await client('Alpha'); await sleep(1500); const B = await client('Bravo');
  await sleep(2500);
  for (let i=0;i<20;i++){ const ph = await Promise.all([A.page,B.page].map(p=>p.evaluate(()=>window.__TR.online()?.phase))); if (ph.every(x=>x==='playing')) break; for (const p of [A.page,B.page]) await p.evaluate(()=>{ window.__TR.shortenLobby(50); document.getElementById('btn-start-now')?.click(); }); await sleep(400); }
  const hostIsA = await A.page.evaluate(()=>window.__TR.online()?.host);
  const H = hostIsA ? A : B; const G = hostIsA ? B : A;
  rep.hostIsA = hostIsA;
  await sleep(6000);
  // Guest turns on god mode, brings everyone close.
  rep.gGod = await cmd(G.page, 'god-mode');
  rep.gTp = await cmd(G.page, 'tp all here');
  await sleep(1500);
  rep.guestGod_hostView = await state(H.page);
  rep.guestGod_guestView = await state(G.page);
  await G.page.screenshot({ path: '/workspace/torpedo-riptide-god-aura/artifacts/online-guest-god-aura.png' });
  await sleep(3000);
  rep.guestGod_hostView_later = await state(H.page);
  rep.guestGod_guestView_later = await state(G.page);
  await cmd(G.page, 'god-mode off');
  await sleep(8000);
  // Host turns on god mode.
  rep.hGod = await cmd(H.page, 'god-mode');
  rep.hTp = await cmd(H.page, 'tp all here');
  await sleep(1500);
  rep.hostGod_guestView = await state(G.page);
  await sleep(3000);
  rep.hostGod_guestView_later = await state(G.page);
  rep.hostGod_hostView_later = await state(H.page);
  rep.errs = { A: A.errs, B: B.errs };
} catch (e) { rep.error = String(e); }
await browser.close(); srv.kill();
console.log(JSON.stringify(rep, null, 1));
