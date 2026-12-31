import { startDemo } from './demo.js';

const $ = id => document.getElementById(id);
const COLORS = ['#e8694a', '#4aa8ff', '#f2bb3b', '#5fc48d', '#c58af0', '#ff8fb1', '#38c6c6', '#b5cc4e', '#ff9f5a', '#8f9bff', '#e3d3b8', '#d1606f'];
const colors = new Map(), rows = new Map();
let lost = false, world, agents = [], selected = null, stopDemo = null, live = null, connected = false, told = new Set();

// Graphics level. Changing it reloads the page, because materials are built once.
// Laptops with built-in graphics start on Real, which keeps movement smooth. Cinema is one click away.
function builtInGraphics() {
  try {
    const g = document.createElement('canvas').getContext('webgl'), i = g.getExtension('WEBGL_debug_renderer_info'), name = i ? g.getParameter(i.UNMASKED_RENDERER_WEBGL) : '';
    g.getExtension('WEBGL_lose_context')?.loseContext(); return /Intel|UHD|Iris|Radeon\(TM\) Graphics|SwiftShader/i.test(name) && !/Arc/i.test(name);
  } catch { return true; }
}
const LEVELS = ['smooth', 'real', 'cinema'];
const keep = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } } };
let level = LEVELS.includes(keep.get('graphics')) ? keep.get('graphics') : innerWidth < 760 ? 'smooth' : builtInGraphics() ? 'real' : 'cinema';
$('graphics').value = level;
$('graphics').addEventListener('change', e => { keep.set('graphics', e.target.value); if (stopDemo) sessionStorage.setItem('demo', '1'); location.reload(); });

try {
  const { World } = await import('./world.js');
  let kit = null, parts = {};
  if (level !== 'smooth') {
    $('summary').textContent = 'Loading the realistic office…';
    try { kit = await (await import('./real.js')).loadKit(level); parts = { ...await import('./film.js'), ...await import('./extras.js') }; }
    catch (e) { console.error(e); kit = null; problem('The realistic materials could not be loaded, so this is the Smooth version.'); }
  }
  world = new World($('stage'), $('tags'), id => select(id === selected ? null : id), kit, parts,
    () => problem(`“${level === 'cinema' ? 'Cinema' : 'Real'}” is heavy for this computer. For smoother movement, choose ${level === 'cinema' ? 'Real or Smooth' : 'Smooth'} under Graphics.`));
  if (kit) { $('summary').textContent = 'Preparing the office. The first time takes a little longer…'; await world.prepare(); }
} catch (e) {
  console.error(e);
  problem('The 3D view could not start on this computer. The list on the left still works. Turning on graphics acceleration in the browser settings usually fixes it.');
}

function problem(text) { $('problem').hidden = !text; $('problem').textContent = text || ''; }
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const clock = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function ago(ts) {
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return 'less than a minute';
  if (m < 60) return `${m} min`;
  return m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} days`;
}
const modelName = m => { const x = /claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(m || ''); return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? '.' + x[3] : ''}` : ''; };

function show(data) {
  agents = data.agents;
  const sessions = agents.filter(a => a.kind === 'session');
  for (const a of sessions) if (!colors.has(a.id)) {
    const used = new Set(sessions.map(s => colors.get(s.id)));
    colors.set(a.id, COLORS.find(c => !used.has(c)) || COLORS[colors.size % COLORS.length]);
  }
  for (const a of agents) if (a.parent) colors.set(a.id, colors.get(a.parent) || COLORS[0]);
  if (selected && !agents.some(a => a.id === selected)) selected = null;
  world?.setAgents(agents, colors);
  drawSummary(); drawRoster(); drawFeed(); announce();
}

function drawSummary() {
  const n = s => agents.filter(a => a.status === s).length, p = $('summary');
  const w = n('waiting');
  p.replaceChildren();
  if (w) p.append(el('b', '', `${w} ${w === 1 ? 'needs' : 'need'} you`), ', ');
  p.append(`${n('working')} working, ${n('resting')} on a break`);
  document.title = w ? `(${w}) Agent Office` : 'Agent Office';
}

function drawRoster() {
  const rank = { waiting: 0, working: 1, resting: 2 }, order = [];
  const kids = p => agents.filter(a => a.parent === p);
  const sessions = agents.filter(a => a.kind === 'session')
    .sort((a, b) => rank[a.status] - rank[b.status] || (a.status === 'resting' ? b.since - a.since : 0));
  for (const s of sessions) order.push(s, ...kids(s.id));
  const focus = document.activeElement;
  for (const [id, r] of rows) if (!order.some(a => a.id === id)) { r.li.remove(); rows.delete(id); }
  order.forEach((a, i) => {
    let r = rows.get(a.id);
    if (!r) {
      const li = el('li', a.parent ? 'sub' : ''), button = el('button'), more = el('div', 'more');
      button.type = 'button';
      const name = el('span', 'name'), doing = el('span', 'doing');
      button.append(el('span', 'dot'), name, doing);
      button.addEventListener('click', () => select(selected === a.id ? null : a.id));
      li.append(button, more);
      rows.set(a.id, r = { li, button, more, name, doing });
    }
    r.li.dataset.status = a.status; r.li.style.setProperty('--c', colors.get(a.id));
    r.name.textContent = a.name;
    r.doing.textContent = a.status === 'resting' ? `On a break for ${ago(a.since)}` : a.activity;
    const open = a.id === selected;
    r.button.setAttribute('aria-expanded', open); r.more.hidden = !open;
    if (open) drawMore(r.more, a);
    if ($('roster').children[i] !== r.li) $('roster').insertBefore(r.li, $('roster').children[i] || null);
  });
  if (focus?.isConnected && document.activeElement !== focus) focus.focus({ preventScroll: true });
  $('empty').hidden = order.length > 0 || !connected;
}

function drawMore(box, a) {
  const key = JSON.stringify([a.prompt, a.recent, a.plan, a.model]);
  if (box.dataset.key === key) return;
  box.dataset.key = key; box.replaceChildren();
  const about = [a.role, modelName(a.model)].filter(Boolean).join(', ');
  if (about) box.append(el('p', '', about));
  if (a.prompt) { const p = el('p', '', 'You asked: '); p.append(el('q', '', a.prompt)); box.append(p); }
  if (a.plan.length) box.append(el('p', '', `Plan: ${a.plan.filter(i => i.status === 'completed').length} of ${a.plan.length} steps done`));
  if (a.recent.length) {
    const ol = el('ol');
    for (const e of a.recent.slice(0, 6)) { const li = el('li'); li.append(el('time', '', clock(e.ts)), ` ${e.text}${e.failed ? ' (failed)' : ''}`); ol.append(li); }
    box.append(ol);
  }
}

let feedKey = '';
function drawFeed() {
  const all = agents.flatMap(a => a.recent.map(e => ({ ...e, who: a.name }))).sort((x, y) => y.ts - x.ts)
    .filter((e, i, l) => !i || e.who !== l[i - 1].who || e.text !== l[i - 1].text).slice(0, 25);
  const key = all.map(e => e.id).join();
  if (key === feedKey) return;
  feedKey = key;
  $('feed').replaceChildren(...all.map(e => { const li = el('li'); li.append(el('time', '', clock(e.ts)), ' ', el('b', '', e.who), ` ${e.text}`); return li; }));
}

function announce() {
  const now = new Set(agents.filter(a => a.status === 'waiting').map(a => a.id));
  const fresh = agents.filter(a => now.has(a.id) && !told.has(a.id));
  if (fresh.length) $('announce').textContent = `${fresh.map(a => a.name).join(', ')} needs you`;
  told = now;
}

function select(id) {
  selected = id; world?.select(id); drawRoster();
  if (id) rows.get(id)?.li.scrollIntoView({ block: 'nearest' });
}

function connect() {
  live = new EventSource('/events');
  live.onmessage = e => { connected = true; if (stopDemo) return; if (lost) { lost = false; problem(''); } show(JSON.parse(e.data)); };
  live.onerror = () => { if (!stopDemo) lost = true, problem('Lost contact with the office. Open “Agent Office” again if this message stays.'); };
}

function setDemo(on) {
  stopDemo?.(); stopDemo = null; select(null); live?.close(); world?.clear();
  $('demo').setAttribute('aria-pressed', on); $('demo').textContent = on ? 'Stop demo' : 'Play demo';
  $('mode').hidden = !on; $('mode').textContent = 'Demo: these workers are made up';
  if (on) { problem(''); stopDemo = startDemo(show); } else { show({ agents: [] }); connect(); }
}

let night = new Date().getHours() < 7 || new Date().getHours() >= 19;
const applyNight = () => { world?.setNight(night); $('night').setAttribute('aria-pressed', night); };
$('night').addEventListener('click', () => { night = !night; applyNight(); });
$('home').addEventListener('click', () => select(null));
$('demo').addEventListener('click', () => setDemo(!stopDemo));
addEventListener('keydown', e => { if (e.key === 'Escape' && selected) select(null); });
setInterval(drawRoster, 30000);
applyNight(); connect();
if (sessionStorage.getItem('demo')) { sessionStorage.removeItem('demo'); setDemo(true); }
