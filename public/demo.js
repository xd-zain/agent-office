// Made-up workers for the demo. Nothing here comes from your real sessions.
const JOBS = {
  library: ['Reading homepage.html', 'Searching for “checkout”', 'Finding *.css'],
  desk: ['Thinking', 'Editing styles.css', 'Writing report.md', 'Writing a reply'],
  terminal: ['Running the tests', 'Installing packages', 'Building the site'],
  web: ['Reading developer.mozilla.org', 'Searching the web: 3D office ideas', 'Using the browser'],
  connectors: ['Send message · Slack', 'Read file · Drive', 'Update page · WordPress'],
  planning: ['Updating the plan'], dispatch: ['Briefing an agent: check the links'], reception: ['Has a question for you'],
};
const PEOPLE = ['Bakery website', 'Invoice checker', 'Travel planner', 'Photo sorter', 'Shop redesign', 'Weekly report', 'Quiz game'];
const STEPS = ['Look at what is there', 'Agree on the approach', 'Build the first version', 'Test it', 'Tidy up'];
const HELPERS = ['Check the links', 'Compare three options', 'Review the code', 'Read the brief', 'Test on a phone'];
const pick = a => a[Math.floor(Math.random() * a.length)];

export function startDemo(send) {
  let n = 0;
  const people = PEOPLE.map((name, i) => ({
    id: `demo-${i}`, kind: 'session', parent: null, name, role: 'Demo', model: '', prompt: 'A made-up task for the demo', recent: [],
    since: Date.now(), startedAt: i, plan: i % 2 ? [] : STEPS.map((text, k) => ({ text, status: k < i % 5 ? 'completed' : k === i % 5 ? 'in_progress' : 'pending' })),
  }));
  let helpers = [];
  const act = (a, zone) => {
    a.zone = zone; a.activity = pick(JOBS[zone]); a.status = zone === 'reception' ? 'waiting' : 'working'; a.since = Date.now();
    a.recent = [{ id: `d${n++}`, zone, text: a.activity, ts: Date.now(), done: false }, ...a.recent.map(r => ({ ...r, done: true }))].slice(0, 12);
  };
  const rest = a => { a.zone = 'lounge'; a.status = 'resting'; a.activity = 'Taking a break'; a.since = Date.now(); };
  const zones = ['library', 'desk', 'desk', 'terminal', 'web', 'connectors', 'planning'];
  people.forEach((a, i) => act(a, zones[i])); act(people[5], 'reception'); rest(people[6]);
  const spawn = () => { const a = { id: `demo-h${n++}`, kind: 'subagent', parent: 'demo-0', name: HELPERS[n % HELPERS.length], role: 'agent', model: '', prompt: '', plan: [], recent: [], startedAt: 99, left: 6 }; act(a, 'desk'); helpers.push(a); };
  spawn(); spawn();
  const push = () => send({ agents: structuredClone([...people, ...helpers]) });
  push();
  const timer = setInterval(() => {
    const a = pick(people), roll = Math.random();
    if (roll < 0.1) rest(a); else if (roll < 0.17) act(a, 'reception'); else act(a, pick(zones));
    if (helpers.length) { const h = pick(helpers); act(h, pick(['library', 'web', 'terminal', 'desk'])); h.left--; helpers = helpers.filter(x => x.left > 0); }
    if (helpers.length < 3 && Math.random() < 0.3) { act(people[0], 'dispatch'); spawn(); }
    push();
  }, 2200);
  return () => clearInterval(timer);
}
