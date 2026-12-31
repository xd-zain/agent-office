// Runs the office: moves workers between places, keeps name tags readable, handles the camera.
import * as T from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import { buildOffice, drawBoard, drawDesk, drawWall, SLOTS, DOOR, LIFT, W, D } from './office.js';
import { makeWorker, animate, dressPeople } from './people.js';

const MIN_STAY = 3.5;                       // seconds at a place, so quick tools stay visible
const HOME = new T.Vector3(0.13, 0.8, 1);  // camera direction for the whole-office view
const calmQuery = matchMedia('(prefers-reduced-motion: reduce)');

export class World {
  constructor(stage, labels, onPick, kit = null, parts = {}, onSlow = null) {
    this.kit = kit; this.onSlow = onSlow; this.floorSharp = kit ? 0.6 : 0.75;
    this.stage = stage; this.labels = labels;
    this.workers = new Map(); this.taken = new Map(); this.first = true; this.time = 0;
    const r = this.renderer = new T.WebGLRenderer({ antialias: !kit && devicePixelRatio < 1.25, powerPreference: kit ? 'high-performance' : 'low-power' });
    r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap;
    r.toneMapping = kit ? T.NoToneMapping : T.NeutralToneMapping;   // the film pipeline applies ACES itself
    r.shadowMap.autoUpdate = false;
    this.best = kit ? 1 : Math.min(devicePixelRatio, 1.5); this.sharp = kit ? 0.8 : this.best;   // for the realistic levels: share of full sharpness
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    stage.prepend(r.domElement);
    r.domElement.setAttribute('aria-hidden', 'true');

    this.scene = new T.Scene(); this.scene.background = new T.Color();
    this.camera = new T.PerspectiveCamera(32, 1, kit ? 0.2 : 0.5, kit ? 900 : 300);
    this.hemi = new T.HemisphereLight(0xffffff, 0x8a7a66, 1);
    this.sun = new T.DirectionalLight(0xffffff, 2);
    this.sun.position.set(14, 26, 12); this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    Object.assign(this.sun.shadow.camera, { left: -22, right: 22, top: 20, bottom: -20, far: 70 });
    this.scene.add(this.hemi);
    if (kit) { kit.start(r, this.scene, this.camera); dressPeople(kit); this.film = new parts.Film(r, this.scene, this.camera, kit); this.film.quality = this.sharp; } else this.scene.add(this.sun);

    Object.assign(this, buildOffice(this.scene, kit));
    this.ring = new T.Mesh(new T.RingGeometry(0.62, 0.78, 40), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 }));
    this.ring.rotation.x = -Math.PI / 2; this.ring.visible = false; this.scene.add(this.ring);
    this.desks.forEach(d => drawDesk(d, null, 0));
    if (kit) this.extras = new parts.Extras(kit, this.scene, this.nav, this.live, this.camera);
    this.hold = 0; this.kick = 0;
    if (kit) { this.scene.matrixWorldAutoUpdate = false; this.scene.updateMatrixWorld(true); const moving = new Set([this.live.globe, this.extras.art, this.ring, this.extras.leaves, ...kit.lights, ...kit.lights.map(l => l.target)]); this.scene.traverse(o => { if (!moving.has(o)) o.matrixAutoUpdate = false; }); }

    const c = this.controls = new OrbitControls(this.camera, r.domElement);
    c.enableDamping = !calmQuery.matches; c.maxPolarAngle = kit ? 1.64 : 1.32; c.minDistance = kit ? 1.1 : 7; c.maxDistance = 160;
    c.addEventListener('start', () => { this.follow = null; this.goal = null; });
    c.addEventListener('change', () => { this.touched = performance.now(); });

    let down = null;
    r.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
    const cast = e => {
      const b = r.domElement.getBoundingClientRect(), ray = new T.Raycaster();
      ray.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), this.camera);
      return [ray.intersectObjects([...this.workers.values()].map(w => w.hit))[0], ray.intersectObjects(this.extras?.targets || [])[0]];
    };
    let looked = 0;
    r.domElement.addEventListener('pointermove', e => {
      if (e.buttons || e.timeStamp - looked < 80) return;
      looked = e.timeStamp; r.domElement.style.cursor = cast(e).some(Boolean) ? 'pointer' : '';
    });
    r.domElement.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const [who, thing] = cast(e);
      if (!who && thing) { thing.object.userData.act(thing); return; }
      onPick(who ? who.object.userData.id : null);
    });

    new ResizeObserver(() => this.resize()).observe(stage);
    this.resize(); this.home(true);
    let prev = performance.now();
    // 30 frames a second is plenty for watching; go smoother only while the camera moves.
    this.paused = Boolean(kit);
    r.setAnimationLoop(now => {
      if (this.paused) { prev = now; return; }
      const gap = now - prev;
      if (gap < 24 && now - (this.touched || 0) > 400) return;
      prev = now; this.tune(gap); this.frame(Math.min(gap / 1000, 0.1));
    });
  }

  // Build all materials side by side in the background, so the first launch doesn't freeze.
  async prepare() {
    if (!this.kit) return;
    this.setNight(false); this.film.setSize();
    this.kit.csm.update(); this.scene.updateMatrixWorld(true);
    if (this.kit.cinema) for (const m of this.kit.shiny || []) { m.envMap = this.kit.probeRT.texture; m.needsUpdate = true; }   // so shiny things are built only once
    const cooked = o => { const r = this.renderer, was = r.getRenderTarget(); r.setRenderTarget(this.film.main); const p = r.compileAsync(o, this.camera, this.scene); r.setRenderTarget(was); return p; };
    this.kit.humans.cook = cooked;
    await Promise.race([cooked(this.scene), new Promise(done => setTimeout(done, 20000))]);        // never wait forever
    // draw a first full round of reflections and shadows before showing anything
    const rest = () => new Promise(done => setTimeout(done, 15));
    if (this.kit.cinema) for (let i = 0; i < 6; i++) { this.kit.frameNo = i * 5; this.kit.drawProbe(); await rest(); }
    for (let i = 0; i < 4; i++) { this.frame(0.016); await rest(); }
    this.paused = false;
  }

  // On slower graphics, draw fewer pixels until movement is smooth again.
  // Judged by time, not by frame count, so a very slow start is corrected within seconds.
  tune(gap) {
    if (document.hidden || gap > 3000) { this.seen = this.spent = 0; return; }   // the window was hidden
    this.seen = (this.seen || 0) + 1; this.spent = (this.spent || 0) + gap;
    if (this.spent < 1500 || this.seen < 4) return;
    const pace = this.spent / this.seen; this.seen = this.spent = 0; this.calmFor = pace < 38 ? (this.calmFor || 0) + 1 : 0;
    let next = this.sharp;
    if (pace > 46) { next = Math.max(this.floorSharp, this.sharp * Math.max(0.6, Math.sqrt(38 / pace))); this.drops = Math.min(8, (this.drops || 0) + 1); }
    else if (this.calmFor > 4 * (this.drops || 1)) { next = Math.min(this.best, this.sharp * 1.1); this.calmFor = 0; }
    this.slowFor = pace > 100 && this.sharp <= this.floorSharp ? (this.slowFor || 0) + 1 : 0;
    if (this.kit && this.slowFor > 2) { this.onSlow?.(); this.onSlow = null; }
    if (Math.abs(next - this.sharp) > 0.01) { this.sharp = next; if (this.film) this.film.quality = next; else this.renderer.setPixelRatio(next); }
  }

  resize() {
    const w = Math.max(1, this.stage.clientWidth), h = Math.max(1, this.stage.clientHeight);
    this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (!this.follow && !this.moved) this.home(true);
  }

  home(jump) {
    this.follow = null;
    this.goal = this.fit();
    if (jump || calmQuery.matches) this.jumpToGoal();
  }
  // Find the distance and centre at which the whole building fills the view.
  fit() {
    const cam = this.camera.clone(), dir = HOME.clone().normalize(), target = new T.Vector3(), v = new T.Vector3();
    const tan = Math.tan(T.MathUtils.degToRad(cam.fov / 2));
    let dist = 50;
    for (let n = 0; n < 12; n++) {
      cam.position.copy(target).addScaledVector(dir, dist); cam.lookAt(target); cam.updateMatrixWorld();
      let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
      for (const x of [-W / 2 - 0.4, W / 2 + 0.4]) for (const z of [-D / 2 - 0.4, D / 2 + 0.4]) for (const y of [-0.7, z < 0 || x < 0 ? 3.6 : 0]) {
        v.set(x, y, z).project(cam);
        x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      }
      const right = new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), up = new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
      target.addScaledVector(right, (x0 + x1) / 2 * dist * tan * cam.aspect).addScaledVector(up, (y0 + y1) / 2 * dist * tan);
      target.addScaledVector(dir, -target.y / dir.y);
      dist *= Math.max((x1 - x0) / 1.95, (y1 - y0) / 1.8);
    }
    return { target, dist, dir };
  }

  jumpToGoal() {
    const g = this.goal; if (!g) return;
    this.controls.target.copy(g.target);
    this.camera.position.copy(g.target).addScaledVector(g.dir, g.dist);
    this.goal = null;
  }

  select(id) {
    this.selected = id;
    const w = this.workers.get(id);
    this.moved = Boolean(w);
    if (!w) { this.home(); return; }
    this.follow = id;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.goal = { target: w.root.position.clone().setY(1), dist: this.kit ? 5 : 17, dir };
    if (calmQuery.matches) this.jumpToGoal();
    this.boardKey = null; this.screens();
  }

  setNight(on) {
    this.scene.background.set(on ? 0x101c24 : 0xb9d3d3);
    this.renderer.toneMappingExposure = on ? 1.1 : 1;
    this.hemi.intensity = on ? 2.3 : 1.7; this.hemi.color.set(on ? 0x8fb2d8 : 0xffffff);
    this.sun.intensity = on ? 0.7 : 2.3; this.sun.color.set(on ? 0x9dbcf0 : 0xfff1d8);
    this.live.pools.forEach(p => { p.visible = on; });
    if (this.kit) { this.kit.setNight(on, this.hemi); this.film.night.value = on ? 1 : 0; this.film.expo.value = on ? 1.5 : 1.42; }
    this.live.sky.color.set(on ? 0x1d3b57 : 0xcdeaf0);
  }

  // ---------- data in ----------

  setAgents(list, colors) {
    this.list = list;
    const ids = new Set(list.map(a => a.id));
    for (const [id, w] of this.workers) if (!ids.has(id) && !w.leaving) {
      w.leaving = true; w.data = { ...w.data, status: 'done', activity: 'Leaving' };
      this.release(w); this.go(w, w.robot || w.helper ? LIFT : DOOR); this.tag(w);
    }
    if (this.kit) {                              // each new real step drops a pebble in the pond
      const step = Math.max(0, ...list.map(a => a.recent[0]?.ts || 0));
      if (this.lastStep && step > this.lastStep) this.kit.drop();
      this.lastStep = step;
    }
    for (const a of list) {
      let w = this.workers.get(a.id);
      if (w?.leaving) { this.remove(w); w = null; }
      if (!w) {
        w = this.kit ? this.kit.humans.make(a, colors.get(a.id)) : makeWorker(a, colors.get(a.id));
        w.id = a.id; w.color = colors.get(a.id); w.stay = 99; w.pose = 'stand';
        if (a.kind === 'session') {
          let i = 0; while (this.desks[i]?.owner && i < 16) i++;
          w.desk = this.addDesk(i % 16);
          if (!w.desk.owner) w.desk.owner = a.id;
          drawDesk(w.desk, null, 0);
        }
        const from = w.robot || w.helper ? LIFT : DOOR;
        w.root.position.set(from.x, 0, from.z); this.scene.add(w.root);
        w.movers = this.film?.track(w.body) || [];
        w.el = document.createElement('div'); w.el.className = 'tag';
        w.el.append(document.createElement('b'), document.createElement('span'));
        w.el.style.setProperty('--c', w.color); this.labels.append(w.el);
        this.workers.set(a.id, w);
        w.instant = this.first || calmQuery.matches;
      }
      w.data = a; this.tag(w);
    }
    if (list.length) this.first = false;
    this.screens();
  }

  clear() {
    for (const w of [...this.workers.values()]) this.remove(w);
    this.first = true;
  }

  tag(w) {
    // Still finishing up at the last place: keep that text until it sets off.
    if (w.here && w.here !== w.data.zone && !w.leaving && w.data.status === 'working') return;
    const { name, status, activity } = w.data, key = name + status + activity;
    if (w.tagKey === key) return;
    w.tagKey = key; w.el.dataset.status = status;
    w.el.firstChild.textContent = name;
    w.el.lastChild.textContent = status === 'resting' ? '' : activity;
    w.size = null;
  }

  screens() {
    const list = this.list || [];
    const sel = list.find(a => a.id === this.selected && a.plan.length);
    const act = sel || list.filter(a => a.plan.length)
      .sort((a, b) => (b.status !== 'resting') - (a.status !== 'resting') || (b.recent[0]?.ts || 0) - (a.recent[0]?.ts || 0))[0];
    const bk = act ? act.name + JSON.stringify(act.plan) : '-';
    if (bk !== this.boardKey) { this.boardKey = bk; drawBoard(this.live.board, act); }
    const web = list.filter(a => a.zone === 'web' && a.status === 'working').map(a => `${a.name}: ${a.activity}`), wk = web.join('|');
    if (wk !== this.wallKey) { this.wallKey = wk; drawWall(this.live.wall, web); }
  }

  // ---------- moving around ----------

  release(w) { if (w.slot) { this.taken.delete(w.slot); w.slot = null; } }

  place(w) {
    const { zone, parent } = w.data;
    this.release(w);
    if (zone === 'desk') {
      if (w.desk) return w.desk.seat;
      const p = this.workers.get(parent)?.desk;           // helpers think beside their boss's desk
      if (p) for (let i = 0; i < 8; i++) {
        const k = `side${p.i}-${i}`;
        if (this.taken.has(k)) continue;
        this.taken.set(k, w.id); w.slot = k;
        return { x: p.seat.x + 1.05, z: p.seat.z - 0.9 + i * 0.85, r: -Math.PI / 2 };
      }
      return { x: 9, z: 6, r: -Math.PI / 2 };
    }
    const slots = SLOTS[zone] || SLOTS.connectors, order = zone === 'web' ? [2, 1, 3, 0, 4] : slots.map((_, i) => i);   // nearest the globe first
    for (const i of order) {
      const k = `${zone}-${i}`;
      if (!this.taken.has(k)) { this.taken.set(k, w.id); w.slot = k; return slots[i]; }
    }
    const s = slots[Math.floor(Math.random() * slots.length)];
    return { x: s.x - Math.sin(s.r) * 1.2, z: s.z - Math.cos(s.r) * 1.2, r: s.r, extra: true };
  }

  go(w, spot) {
    w.spot = spot; w.stay = 0;
    if (w.human) {
      w.kind = w.desk && spot === w.desk.seat ? 'desk' : w.data.zone === 'lounge' && !spot.extra && !w.leaving ? 'sofa' : null;
      if (w.instant && !w.leaving) { w.instant = calmQuery.matches; w.route = []; w.root.position.set(spot.x, 0, spot.z); w.root.rotation.y = spot.r || 0; w.sit = null; if (w.kind) this.kit.humans.seatNow(w, spot, w.kind); }
      else { w.route = []; w.pending = true; }          // a seated person stands up before setting off
      return;
    }
    if (w.instant) { w.root.position.set(spot.x, 0, spot.z); w.root.rotation.y = spot.r || 0; w.route = []; w.instant = calmQuery.matches; }
    else w.route = this.nav.path(w.root.position, spot);
  }

  // One step of a real person walking: smooth turns, a natural pace, and room for others.
  walk(w, dt) {
    const H = this.kit.humans, p = w.root.position, last = w.route.length === 1, n = w.route[0], dx = n.x - p.x, dz = n.z - p.z, d = Math.hypot(dx, dz) || 1e-4;
    w.long = (w.long || 0) + dt;
    if (d < (last ? 0.05 : 0.4) || (last && d < 0.3 && w.long > 40)) {
      w.route.shift(); w.long = 0; if (w.route.length) return;
      w.speed = 0; w.stay = 0;
      if (w.kind) H.sitDown(w, w.spot, w.kind); else if (w.here === 'reception') this.impact(w);
      return;
    }
    const dir = { x: dx / d, z: dz / d }, near = H.steer(w, this.workers.values(), dir), [sx, sz, slow] = w.long > 14 ? [0, 0, 1] : d < 0.7 && last ? [0, 0, near[2]] : near;
    let vx = dir.x + sx, vz = dir.z + sz; const l = Math.hypot(vx, vz) || 1; vx /= l; vz /= l;
    this.face(w, Math.atan2(vx, vz), dt * 0.75);
    const goal = w.pace * slow * (last ? Math.min(1, 0.35 + d) : 1); w.speed += (goal - w.speed) * Math.min(1, dt * 4);
    const step = Math.min(w.speed * dt, d), nx = p.x + vx * step, nz = p.z + vz * step;
    if ((sx || sz) && !this.nav.isFree(nx, nz)) { p.x += dir.x * step; p.z += dir.z * step; } else { p.x = nx; p.z = nz; }
  }

  // What this person has within reach or in view.
  around(w) {
    const o = w.about ||= {}, p = w.root.position, V = (x, y, z) => new T.Vector3(x, y, z);
    if (w.aboutFor !== w.spot) {
      w.aboutFor = w.spot; for (const k in o) delete o[k];
      if (w.kind === 'desk') { const s = w.desk.seat; o.screen = V(s.x - 1.1, 1.2, s.z); o.keys = V(s.x - 0.57, 0.77, s.z); }
      else if (w.here === 'web') { const g = V(-14.4, 1.5, -0.4), to = V(w.spot.x, 1.5, w.spot.z).sub(g); if (Math.abs(to.z) < 1.9) o.touch = g.clone().addScaledVector(to.normalize(), 1.17); o.point = o.touch ? g : V(-17.8, 2, -1.2); }
      else if (w.here === 'planning') o.point = V(0, 2, -11.8); else if (w.here === 'terminal') o.point = V(w.spot.x, 1.5, -11); else if (w.here === 'library') o.point = V(w.spot.x, 1.5, -11.6);
      else if (w.here === 'connectors') o.point = V(17.6, 1.4, w.spot.z); else if (w.here === 'dispatch') o.point = V(17.3, 1.5, 8.3); else if (w.here === 'desk') { const b = this.workers.get(w.data.parent)?.desk; if (b) o.point = V(b.seat.x - 1.2, 1.2, b.seat.z); }
    }
    o.friend = null;
    if (w.sit === 'sofa' || w.here === 'dispatch') for (const f of this.workers.values()) if (f !== w && f.bone && f.here === w.here && !f.route?.length && f.root.position.distanceTo(p) < 2.6) { o.friend = f.bone.Head; o.speaking = Math.floor(this.time / 5 + (w.id < f.id ? 0 : 1)) % 2 === 0; break; }
    return o;
  }

  poseOf(w) {
    const { zone, status, activity } = w.data;
    if (w.human && status !== 'waiting') {
      if (w.here === 'web') return 'web';
      if (w.here === 'dispatch') return 'talk';
      if (w.helper) return w.here === 'desk' ? 'stand' : 'use';
    }
    if (w.robot) return zone === 'desk' && activity === 'Thinking' ? 'think' : 'use';
    if (status === 'waiting') return 'wave';
    if (zone === 'lounge') return w.spot?.extra ? 'stand' : 'relax';
    if (zone === 'desk') return activity === 'Thinking' ? 'think' : 'type';
    return 'use';
  }

  remove(w) {
    this.release(w); this.scene.remove(w.root); w.el.remove();
    if (w.dispose) w.dispose(); else w.body.traverse(o => o.geometry?.dispose());
    if (w.desk?.owner === w.id) { w.desk.owner = null; w.desk.on = null; drawDesk(w.desk, null, 0); }
    this.workers.delete(w.id);
    if (this.follow === w.id) this.home();
  }

  // Hit stop: when someone arrives with a question the world freezes for a blink, then lands.
  impact(w) {
    if (!this.kit || calmQuery.matches || w.hitFor === w.data.since) return;
    w.hitFor = w.data.since; this.hold = 0.11; this.kick = 1; w.punch = 1; this.kit.drop(0.9); this.extras.gust = 0.8;
  }

  frame(real) {
    let dt = real;
    if (this.hold > 0) { this.hold -= real; dt = real * 0.03; }
    const t = this.time += dt, calm = calmQuery.matches, busy = {};
    if (this.kit) this.kit.humans.clock = t;
    for (const w of [...this.workers.values()]) {
      w.stay += dt;
      const urgent = w.data.status === 'waiting' || w.here !== w.data.zone && w.here === undefined;
      const walking = w.route?.length > 0 || w.pending || w.step;
      if (!w.leaving && w.here !== w.data.zone && !walking && (urgent || w.stay > MIN_STAY)) { w.here = w.data.zone; this.go(w, this.place(w)); this.tag(w); }

      if (w.human && w.pending && !w.step) {
        if (w.sit) this.kit.humans.standUp(w);
        if (!w.sit) { w.pending = false; w.long = 0; w.route = this.nav.path(w.root.position, w.kind ? this.kit.humans.before(w, w.spot, w.kind) : w.spot); }
      }
      if (w.human && (w.step || w.pending)) w.pose = this.poseOf(w);
      else if (w.human && w.route?.length) { this.walk(w, dt); w.pose = w.route.length || w.step ? 'walk' : this.poseOf(w); }
      else if (w.route?.length) {
        const p = w.root.position, n = w.route[0], dx = n.x - p.x, dz = n.z - p.z, d = Math.hypot(dx, dz);
        const step = (w.speed || (w.robot ? 3.6 : 3)) * dt;
        if (d <= step) { p.x = n.x; p.z = n.z; w.route.shift(); if (!w.route.length) { w.stay = 0; if (w.here === 'reception') this.impact(w); } }
        else { p.x += dx / d * step; p.z += dz / d * step; this.face(w, Math.atan2(dx, dz), dt); }
        w.pose = 'walk';
      } else if (w.leaving) { this.remove(w); continue; }
      else {
        if (w.spot && !w.sit) {
          let r = w.spot.r || 0;
          if (w.human && w.data.status === 'waiting') { const c = this.camera.position, p = w.root.position; r = T.MathUtils.clamp(Math.atan2(c.x - p.x, c.z - p.z), -0.8, 0.8); }
          this.face(w, r, w.human ? dt * 0.5 : dt);
        }
        w.pose = this.poseOf(w); busy[w.here] = true;
      }
      if (w.human) this.kit.humans.update(w, w.pose, dt, this.camera, calm, this.around(w)); else animate(w, w.pose, t, dt, calm);
      if (w.punch && !w.human) { w.punch = w.punch < 0.02 ? 0 : w.punch * Math.exp(-dt * 7); const s = Math.sin(w.punch * 9) * w.punch * 0.16; w.body.scale.set(1 + s, 1 - s, 1 + s); }

      if (w.desk?.owner === w.id) {
        const on = w.here === 'desk' && !w.route?.length && !w.pending && (!w.human || (w.sit === 'desk' && w.step !== 'up'));
        const seed = on && !calm ? Math.floor(t * 1.2) % 8 : 0, key = on ? `on${seed}` : 'off';
        if (w.desk.on !== key) { w.desk.on = key; drawDesk(w.desk, on ? w.color : null, seed); }
      }
    }

    if (!calm) {
      this.live.globe.rotation.y += dt * (busy.web ? 0.9 : 0.08);
      if (Math.floor(t * 2) !== this.ledTick) {
        this.ledTick = Math.floor(t * 2);
        const c = this.ledColor ||= new T.Color(), l = this.live.leds;
        for (let i = 0; i < l.count; i++) l.setColorAt(i, c.setHex(busy.terminal && (i * 7 + this.ledTick * 5) % 3 === 0 ? 0xffd766 : (i * 13 + (busy.terminal ? this.ledTick : 0)) % 4 ? 0x2fae7c : 0x1a4a3c));
        l.instanceColor.needsUpdate = true;
      }
    }
    const waiting = (this.list || []).some(a => a.status === 'waiting');
    this.live.beacon.material.emissiveIntensity = waiting ? (calm ? 2 : 1.4 + Math.sin(t * 4) * 1.1) : 0.05;

    this.moveCamera(real);
    this.extras?.update(calm ? 0 : dt, this.workers, calm);
    const shake = this.kick > 0.02 ? (this.kick *= Math.exp(-real * 9)) * 0.07 : 0, away = Math.sin(this.time * 70) * shake;
    this.camera.position.y += away;
    if (this.film) {
      this.kit.interior.view(this.camera);
      this.kit.humans.tick++; this.scene.updateMatrixWorld();                    // once here, not once per pass
      const f = this.film, who = this.workers.get(this.selected);
      f.focus.value = who ? this.camera.position.distanceTo(who.root.position) : 0; f.heat.value += ((busy.terminal ? 1 : 0.3) * (calm ? 0 : 1) - f.heat.value) * Math.min(1, dt * 2);
      this.kit.before(calm ? 0 : dt, this.camera.position.distanceTo(this.controls.target), calm, this.renderer.getDrawingBufferSize(this.size2 ||= new T.Vector2()), performance.now() - (this.touched || 0) < 400);
      f.render([...this.workers.values()].flatMap(w => w.movers), dt, calm);
    } else {
      this.renderer.shadowMap.needsUpdate = (this.odd = !this.odd);
      this.renderer.render(this.scene, this.camera);
    }
    this.camera.position.y -= away;
    this.placeTags();
  }

  face(w, r, dt) {
    let d = (r - w.root.rotation.y) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
    w.root.rotation.y += d * (1 - Math.exp(-dt * 9));
  }

  moveCamera(dt) {
    const f = this.workers.get(this.follow), c = this.controls, k = calmQuery.matches ? 1 : 1 - Math.exp(-dt * 3.5);
    if (f) {
      const goal = f.root.position.clone().setY(1);
      if (this.goal) this.goal.target.copy(goal);
      else { const d = goal.sub(c.target).multiplyScalar(k); c.target.add(d); this.camera.position.add(d); }
    }
    if (this.goal) {
      const g = this.goal, off = this.camera.position.clone().sub(c.target), len = off.length();
      c.target.lerp(g.target, k);
      const dir = off.normalize().lerp(g.dir, k).normalize(), dist = len + (g.dist - len) * k;
      this.camera.position.copy(c.target).addScaledVector(dir, dist);
      if (Math.abs(dist - g.dist) < 0.05 && c.target.distanceTo(g.target) < 0.05) this.goal = null;
    }
    c.update();
    const s = this.workers.get(this.selected);
    this.ring.visible = Boolean(s);
    if (s) this.ring.position.set(s.root.position.x, 0.08, s.root.position.z);
  }

  placeTags() {
    const w2 = this.stage.clientWidth, h2 = this.stage.clientHeight, v = new T.Vector3(), items = [];
    for (const w of this.workers.values()) {
      v.copy(w.root.position); v.y += w.height + (w.human ? 0.16 : 0.35) + (w.human ? (w.low = (w.low || 0) + ((w.sit && w.step !== 'up' ? -0.42 : 0) - (w.low || 0)) * 0.08) : ['relax', 'type', 'think'].includes(w.pose) && !w.robot ? -0.3 : 0);
      v.project(this.camera);
      const x = (v.x + 1) / 2 * w2, y = (1 - v.y) / 2 * h2;
      const off = v.z > 1 || x < -60 || y < -20 || x > w2 + 60 || y > h2 + 40;
      w.el.hidden = off;
      if (off) continue;
      if (!w.size) w.size = [w.el.offsetWidth, w.el.offsetHeight];
      items.push({ w, x: Math.min(w2 - w.size[0] / 2 - 6, Math.max(w.size[0] / 2 + 6, x)), y });
    }
    // nearest tag keeps its spot; anything it would cover moves up
    items.sort((a, b) => b.y - a.y);
    const placed = [];
    for (const it of items) {
      const [tw, th] = it.w.size;
      for (let guard = 0; guard < 12; guard++) {
        const hit = placed.find(p => Math.abs(p.x - it.x) < (p.tw + tw) / 2 + 4 && it.y > p.y - p.th - 3 && it.y - th < p.y + 3);
        if (!hit) break;
        it.y = hit.y - hit.th - 4;
      }
      it.y = Math.max(th + 4, it.y);
      placed.push({ x: it.x, y: it.y, tw, th });
      const far = it.w.root.position.distanceTo(this.camera.position), base = Math.max(24, this.camera.position.distanceTo(this.controls.target));
      it.w.el.style.opacity = it.w.id === this.selected || it.w.data.status === 'waiting' ? 1 : T.MathUtils.clamp(1.75 - far / base * 0.72, 0.45, 1).toFixed(2);
      it.w.el.style.transform = `translate(${Math.round(it.x - tw / 2)}px, ${Math.round(it.y - th)}px)`;
    }
  }
}
