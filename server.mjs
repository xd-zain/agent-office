// Agent Office: watches Claude Code's own local files and streams a live summary
// to the 3D page. Read-only, no dependencies, reachable from this computer only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.AGENT_OFFICE_PORT) || 4317;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

const TICK_MS = 700;
const INDEX_MS = 5000;              // how often to look for new transcript files
const FIRST_READ = 1_500_000;       // bytes of history to read when a session is first seen
const LINGER_MS = 6000;             // keep showing a tool briefly after it finishes
const SUBAGENT_STALE_MS = 15 * 60_000;
const SUBAGENT_LEAVE_MS = 12_000;

// ---------- describing tools ----------

const clip = (s, n = 70) => {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};
const base = p => clip(String(p ?? '').split(/[\\/]/).pop() || 'a file', 50);
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'a page'; } };
const words = s => s.replace(/[_-]+/g, ' ').trim();

// Commands and page addresses can hold secrets, so only the description,
// program name or site name is ever sent to the page.
function describe(name, input = {}) {
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return ['terminal', clip(input.description) || 'Running a command'];
    case 'Monitor': return ['terminal', clip(input.description) || 'Watching a process'];
    case 'TaskStop': return ['terminal', 'Stopping a background task'];
    case 'Read': return ['library', `Reading ${base(input.file_path)}`];
    case 'Grep': return ['library', `Searching for “${clip(input.pattern, 36)}”`];
    case 'Glob': return ['library', `Finding ${clip(input.pattern, 40)}`];
    case 'Skill': return ['library', `Studying the ${clip(input.skill, 40)} skill`];
    case 'ToolSearch': return ['library', 'Looking for the right tool'];
    case 'Edit': return ['desk', `Editing ${base(input.file_path)}`];
    case 'Write': return ['desk', `Writing ${base(input.file_path)}`];
    case 'NotebookEdit': return ['desk', `Editing ${base(input.notebook_path)}`];
    case 'WebSearch': return ['web', `Searching the web: ${clip(input.query, 44)}`];
    case 'WebFetch': return ['web', `Reading ${host(input.url)}`];
    case 'Agent':
    case 'Task': return ['dispatch', `Briefing an agent: ${clip(input.description, 44)}`];
    case 'Workflow': return ['dispatch', 'Running a team of agents'];
    case 'SendMessage': return ['dispatch', 'Messaging another agent'];
    case 'SubagentHandback': return ['dispatch', 'Handing back the result'];
    case 'AskUserQuestion': return ['reception', 'Has a question for you'];
    case 'ExitPlanMode': return ['reception', 'Wants you to check a plan'];
    case 'EnterPlanMode': return ['planning', 'Making a plan'];
    case 'TodoWrite': case 'TaskCreate': case 'TaskUpdate': case 'TaskList': case 'TaskGet':
      return ['planning', 'Updating the plan'];
  }
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  if (m) {
    const [, server, tool] = m;
    if (tool === 'update_plan') return ['planning', 'Updating the plan'];
    if (/browser|chrome/i.test(server)) {
      const to = tool === 'navigate' && input.url ? `Opening ${host(input.url)}` : 'Using the browser';
      return ['web', to];
    }
    if (server === 'computer-use') return ['web', 'Using the desktop'];
    if (/start_session|hand_off/.test(tool)) return ['dispatch', 'Starting another session'];
    const label = /^[0-9a-f]{8}-/.test(server) ? '' : ` · ${clip(words(server.replace(/^plugin_/, '')), 26)}`;
    return ['connectors', clip(words(tool), 40) + label];
  }
  return ['connectors', words(name)];
}

// ---------- following one transcript ----------

class Transcript {
  constructor(file) {
    this.file = file;
    this.offset = null;
    this.rest = Buffer.alloc(0);
    this.pending = new Map();
    this.seen = new Set();
    this.events = [];
    this.last = null;           // most recent tool
    this.mode = 'thinking';     // thinking | writing
    this.model = '';
    this.prompt = '';
    this.plan = [];
    this.mtime = 0;
  }

  poll() {
    let st;
    try { st = fs.statSync(this.file); } catch { return; }
    this.mtime = st.mtimeMs;
    if (this.offset === null) {
      this.offset = Math.max(0, st.size - FIRST_READ);
      this.skipPartial = this.offset > 0;
    }
    if (st.size < this.offset) { this.offset = 0; this.rest = Buffer.alloc(0); }
    if (st.size === this.offset) return;
    if (st.size - this.offset > 16_000_000) {
      this.offset = st.size - FIRST_READ; this.rest = Buffer.alloc(0); this.skipPartial = true;
    }
    let fd;
    try {
      fd = fs.openSync(this.file, 'r');
      const buf = Buffer.alloc(st.size - this.offset);
      const n = fs.readSync(fd, buf, 0, buf.length, this.offset);
      this.offset += n;
      let data = Buffer.concat([this.rest, buf.subarray(0, n)]);
      const cut = data.lastIndexOf(10);
      if (cut < 0) { this.rest = data; return; }
      this.rest = Buffer.from(data.subarray(cut + 1));
      const lines = data.subarray(0, cut).toString('utf8').split('\n');
      if (this.skipPartial) { lines.shift(); this.skipPartial = false; }
      for (const line of lines) {
        if (!/"type":"(assistant|user|call-started|last-prompt)"/.test(line)) continue;
        try { this.row(JSON.parse(line)); } catch { /* half-written or unknown row */ }
      }
    } catch { /* file briefly locked: try again next tick */ }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }

  row(d) {
    const ts = Date.parse(d.timestamp) || Date.now();
    if (d.type === 'last-prompt') { this.prompt = clip(d.lastPrompt, 220); return; }
    if (d.type === 'call-started') { this.start(d.toolUseId, d.name, d.input, ts); return; }
    const content = d.message?.content;
    if (d.type === 'assistant') {
      if (d.message?.model && !d.message.model.startsWith('<')) this.model = d.message.model;
      if (!Array.isArray(content)) return;
      for (const b of content) {
        if (b.type === 'tool_use') this.start(b.id, b.name, b.input, ts);
        else if (b.type === 'thinking') this.mode = 'thinking';
        else if (b.type === 'text') this.mode = 'writing';
      }
      return;
    }
    if (d.type === 'user') {
      const results = Array.isArray(content) ? content.filter(b => b.type === 'tool_result') : [];
      for (const r of results) {
        const p = this.pending.get(r.tool_use_id);
        this.pending.delete(r.tool_use_id);
        if (p) p.end = ts;
        if (r.is_error && p) p.failed = true;
      }
      if (!results.length && !d.isMeta) this.pending.clear(); // new request or interruption
      this.mode = 'thinking';
    }
  }

  start(id, name, input, ts) {
    if (!id || !name || this.seen.has(id)) return;
    this.seen.add(id);
    if (this.seen.size > 3000) this.seen = new Set([...this.seen].slice(-1000));
    const [zone, text] = describe(name, input);
    const ev = { id, zone, text, ts };
    this.pending.set(id, ev);
    this.last = ev;
    this.events.push(ev);
    if (this.events.length > 14) this.events.shift();
    if (/update_plan$/.test(name)) this.applyPlan(input || {});
    if (name === 'TodoWrite' && Array.isArray(input?.todos)) this.setPlan(input.todos);
  }

  setPlan(items) {
    this.plan = items.slice(0, 12).map(i => ({ text: clip(i.content, 60), status: i.status || 'pending' }));
  }

  applyPlan(p) {
    if (Array.isArray(p.items)) return this.setPlan(p.items);
    const cur = this.plan.findIndex(i => i.status === 'in_progress');
    if (p.advance) {
      if (cur >= 0) this.plan[cur].status = 'completed';
      const next = this.plan.find(i => i.status === 'pending');
      if (next) next.status = 'in_progress';
    }
    for (const n of p.done || []) if (this.plan[n - 1]) this.plan[n - 1].status = 'completed';
    if (p.start && this.plan[p.start - 1]) {
      if (cur >= 0 && this.plan[cur].status === 'in_progress') this.plan[cur].status = 'pending';
      this.plan[p.start - 1].status = 'in_progress';
    }
  }

  // What is it doing right now?
  activity(now) {
    const open = [...this.pending.values()].pop();
    if (open) return { zone: open.zone, text: open.text, since: open.ts };
    if (this.last && now - (this.last.end || this.last.ts) < LINGER_MS)
      return { zone: this.last.zone, text: this.last.text, since: this.last.ts };
    return { zone: 'desk', text: this.mode === 'writing' ? 'Writing a reply' : 'Thinking', since: 0 };
  }

  recent() {
    return this.events.map(({ id, zone, text, ts, end, failed }) =>
      ({ id, zone, text, ts, done: Boolean(end), failed: Boolean(failed) })).reverse();
  }
}

// ---------- the whole office ----------

const transcripts = new Map();      // file -> Transcript
const files = new Map();            // sessionId -> transcript file
let indexedAt = 0;

const follow = file => {
  let t = transcripts.get(file);
  if (!t) transcripts.set(file, t = new Transcript(file));
  t.poll();
  return t;
};
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const list = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function indexTranscripts(now) {
  if (now - indexedAt < INDEX_MS) return;
  indexedAt = now;
  const root = path.join(CLAUDE, 'projects');
  const newest = new Map();
  for (const dir of list(root)) {
    if (!dir.isDirectory()) continue;
    for (const f of list(path.join(root, dir.name))) {
      if (!f.name.endsWith('.jsonl')) continue;
      const file = path.join(root, dir.name, f.name), id = f.name.slice(0, -6);
      let m = 0;
      try { m = fs.statSync(file).mtimeMs; } catch { continue; }
      if (m >= (newest.get(id) ?? -1)) { newest.set(id, m); files.set(id, file); }
    }
  }
}

function subagentsOf(sessionId, file, now) {
  const dir = path.join(file.slice(0, -6), 'subagents');
  let names;
  try { names = fs.readdirSync(dir, { recursive: true }); } catch { return []; }
  const out = [];
  for (const n of names) {
    if (!/agent-[^\\/]+\.jsonl$/.test(n)) continue;
    const f = path.join(dir, n);
    let m;
    try { m = fs.statSync(f).mtimeMs; } catch { continue; }
    if (now - m > SUBAGENT_STALE_MS) { transcripts.delete(f); continue; }
    const meta = readJson(f.replace(/\.jsonl$/, '.meta.json')) || {};
    if (meta.finished && now - m > SUBAGENT_LEAVE_MS) { transcripts.delete(f); continue; }
    const t = follow(f);
    const act = t.activity(now);
    out.push({
      id: path.basename(n, '.jsonl'), kind: 'subagent', parent: sessionId,
      name: clip(meta.description || meta.agentType || 'Helper agent', 48),
      role: meta.agentType || 'agent', model: meta.model || t.model,
      status: meta.finished ? 'done' : 'working',
      zone: meta.finished ? 'dispatch' : act.zone,
      activity: meta.finished ? 'Finished, heading out' : act.text,
      prompt: '', plan: [], recent: t.recent(),
    });
  }
  return out;
}

function snapshot() {
  const now = Date.now();
  indexTranscripts(now);
  const agents = [], used = new Set();
  const dir = path.join(CLAUDE, 'sessions');
  for (const f of list(dir)) {
    if (!f.name.endsWith('.json')) continue;           // never touches the .key files beside them
    const s = readJson(path.join(dir, f.name));
    if (!s?.sessionId || used.has(s.sessionId) || !alive(s.pid)) continue;
    used.add(s.sessionId);
    const file = files.get(s.sessionId);
    const t = file ? follow(file) : null;
    const act = t?.activity(now) || { zone: 'desk', text: 'Getting ready' };
    let status = s.status === 'idle' ? 'resting' : 'working';
    if (s.status === 'waiting' || s.waitingFor || (status === 'working' && act.zone === 'reception')) status = 'waiting';
    if (status === 'resting') t?.pending.clear();
    const project = path.basename(s.cwd || '');
    agents.push({
      id: s.sessionId, kind: 'session', parent: null,
      name: clip(s.name || project || 'Claude session', 48),
      role: /^scratch-/.test(project) ? 'No folder' : project,
      model: t?.model || '', status,
      zone: status === 'resting' ? 'lounge' : status === 'waiting' ? 'reception' : act.zone,
      activity: status === 'resting' ? 'Taking a break'
        : status === 'waiting' ? (act.zone === 'reception' ? act.text : 'Waiting for your answer') : act.text,
      since: s.statusUpdatedAt || s.startedAt || now, startedAt: s.startedAt || 0,
      prompt: t?.prompt || '', plan: t?.plan || [], recent: t?.recent() || [],
    });
    if (file) agents.push(...subagentsOf(s.sessionId, file, now));
  }
  agents.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  return { agents };
}

// ---------- web server ----------

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary' };
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer',
};
const clients = new Set();
let latest = '';

function tick() {
  let json;
  try { json = JSON.stringify(snapshot()); }
  catch (e) { console.error('Could not read Claude activity:', e.message); return; }
  if (json === latest) return;
  latest = json;
  for (const c of clients) c.write(`data: ${json}\n\n`);
}

const server = http.createServer((req, res) => {
  // Refuse other sites that point their own name at this address.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) { res.writeHead(403).end(); return; }
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/health') { res.writeHead(200, HEADERS).end('agent-office'); return; }
  if (url.pathname === '/events') {
    if (!clients.size) tick();
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
    res.write(`retry: 1500\ndata: ${latest || '{"agents":[]}'}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  let file;
  try { file = path.join(PUBLIC, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)); }
  catch { res.writeHead(400).end(); return; }
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data);
  });
});

const address = `http://localhost:${PORT}`;
function openWindow() {
  if (!process.argv.includes('--open')) return;
  if (process.platform === 'win32')
    spawn('cmd', ['/c', 'start', '', 'msedge', `--app=${address}`], { stdio: 'ignore', windowsHide: true });
  else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [address], { stdio: 'ignore' });
}

server.on('error', async e => {
  if (e.code !== 'EADDRINUSE') throw e;
  const ours = await fetch(`${address}/health`).then(r => r.text()).catch(() => '');
  if (ours === 'agent-office') { console.log('Agent Office is already running.'); openWindow(); setTimeout(() => process.exit(0), 800); }
  else { console.error(`Port ${PORT} is used by another program. Set AGENT_OFFICE_PORT to a free port.`); process.exitCode = 1; }
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Agent Office is open at ${address}\nClose this window to stop it.`);
  setInterval(() => { if (clients.size) tick(); }, TICK_MS);
  setInterval(() => { for (const c of clients) c.write(': ok\n\n'); }, 20_000);
  openWindow();
});
