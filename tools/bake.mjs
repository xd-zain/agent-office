// Re-bakes the room's bounced light. Run it after changing furniture, walls, lamps or materials:
//   node tools/bake.mjs           (needs Microsoft Edge or Chrome; writes public/assets/light-*.bin)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), PORT = 4390, DEBUG = 9390;
const which = process.argv[2] ? [process.argv[2]] : ['day', 'night'];
const browser = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(f => fs.existsSync(f));
if (!browser) throw new Error('Microsoft Edge or Chrome is needed to bake the light.');
const wait = ms => new Promise(r => setTimeout(r, ms)), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-bake-'));
const server = spawn(process.execPath, [path.join(root, 'server.mjs')], { env: { ...process.env, AGENT_OFFICE_PORT: PORT, CLAUDE_CONFIG_DIR: temp }, stdio: 'ignore' });
const view = spawn(browser, ['--headless=new', `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${temp}`, '--no-first-run', '--window-size=640,480', 'about:blank'], { stdio: 'ignore' });
try {
  let tab;
  for (let i = 0; i < 50 && !tab; i++) { await wait(300); tab = await fetch(`http://127.0.0.1:${DEBUG}/json`).then(r => r.json()).then(l => l.find(x => x.type === 'page')).catch(() => null); }
  if (!tab) throw new Error('The browser did not start.');
  const ws = new WebSocket(tab.webSocketDebuggerUrl), reply = {}; let n = 0;
  await new Promise(r => { ws.onopen = r; }); ws.onmessage = e => { const m = JSON.parse(e.data); reply[m.id]?.(m); };
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
    return r.result.result.value;
  };
  const send = (method, params) => new Promise(r => { reply[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); });
  // The health address gives a blank page on the right site, with no office of its own.
  await send('Page.navigate', { url: `http://localhost:${PORT}/health` }); await wait(1500);
  for (const name of which) {
    const t = Date.now(); let last = '';
    await evaluate(`window.job = { state: 'loading' }; (async () => {
      const [{ World }, { loadKit }, film, extras] = await Promise.all(['world', 'real', 'film', 'extras'].map(m => import('/' + m + '.js')));
      const make = () => { const d = document.createElement('div'); d.style = 'width:320px;height:240px'; document.body.append(d); return d; };
      const w = new World(make(), make(), () => {}, await loadKit('real'), { ...film, ...extras });
      w.renderer.setAnimationLoop(null); w.setNight(${name === 'night'}); w.extras.update(0.05, w.workers, false); job.state = 'preparing materials';
      const out = new Uint8Array((await w.kit.room.bake(w.renderer, ${name === 'night'}, s => { job.state = s; })).buffer);
      let s = ''; for (let i = 0; i < out.length; i += 8192) s += String.fromCharCode(...out.subarray(i, i + 8192));
      job.data = btoa(s); w.renderer.dispose(); w.renderer.forceContextLoss();
    })().catch(e => { job.error = String(e.stack || e); }); 1`);
    for (;;) {
      await wait(1500);
      const s = await Promise.race([evaluate('JSON.stringify({ state: job.state, error: job.error, ready: Boolean(job.data) })').then(JSON.parse), wait(60000).then(() => ({ error: 'the browser stopped answering' }))]);
      if (s.error) throw new Error(`${name}: ${s.error} (after: ${last || 'start'})`);
      if (s.state !== last) { last = s.state; console.log(`  ${name} ${((Date.now() - t) / 1000).toFixed(0)} s: ${last}`); }
      if (s.ready) break;
      if (Date.now() - t > 240000) throw new Error(`${name}: gave up after 4 minutes at ${last}`);
    }
    const data = Buffer.from(await evaluate('job.data'), 'base64'); fs.writeFileSync(path.join(root, `public/assets/light-${name}.bin`), data);
    let sum = 0, bad = 0; for (let i = 0; i < 18 * 5 * 14; i++) { const h = data.readUInt16LE(i * 8), e = (h >> 10) & 31; if (e === 31) bad++; else sum += e ? 2 ** (e - 15) * (1 + (h & 1023) / 1024) * (h >> 15 ? -1 : 1) : 0; }
    console.log(`${name}: ${(data.length / 1024).toFixed(0)} KB in ${((Date.now() - t) / 1000).toFixed(0)} s, average light ${(sum / 1260).toFixed(3)}, broken values ${bad}`);
  }
  await send('Browser.close');
} finally { server.kill(); view.kill(); }
process.exit();
