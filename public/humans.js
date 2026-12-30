// Realistic people (Microsoft Rocketbox, MIT) for the Real and Cinema levels.
// Each file holds one rigged person at three levels of detail. Files load only when someone needs them.
import * as T from './vendor/three.module.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/meshopt_decoder.module.js';

const CAST = ['business_female_01', 'male_02', 'female_05', 'male_12', 'female_14', 'business_male_06', 'female_06', 'male_08', 'female_09',
  'business_male_07', 'female_02', 'male_07', 'business_female_02', 'male_14', 'female_15', 'male_03'];
const NEAR = 9, MID = 24;                              // metres at which a simpler model takes over
const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const CLIP = { walk: 'walk', type: 'desk', think: 'desk', relax: 'sofa', stand: 'stand', use: 'stand', wave: 'stand' };
const hitShape = new T.CylinderGeometry(0.42, 0.42, 1.85, 8), unseen = new T.MeshBasicMaterial({ visible: false });

export class People {
  constructor(kit) { this.kit = kit; this.models = new Map(); this.busy = new Map(); this.loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder); }

  async load() {
    const g = await this.loader.loadAsync('assets/people/moves.glb'); this.clips = {};
    for (const c of g.animations) {
      // walking clips travel forward: take that out, because the office moves the person itself
      const p = c.tracks.find(t => t.name === 'Bip01_Pelvis.position');
      if (/walk/.test(c.name)) { const v = p.values, n = p.times.length, end = p.times[n - 1], dz = v[n * 3 - 1] - v[2]; for (let i = 0; i < n; i++) v[i * 3 + 2] -= v[2] * 0 + dz * p.times[i] / end; c.stride = Math.abs(dz) / end; }
      this.clips[c.name] = c;
    }
    return this;
  }

  // Everyone gets their own look; a face is shared only when more than 16 people are in.
  cast(id) {
    const used = new Set(this.busy.values()), start = hash(id) % CAST.length;
    for (let i = 0; i < CAST.length; i++) { const n = CAST[(start + i) % CAST.length]; if (!used.has(n)) { this.busy.set(id, n); return n; } }
    this.busy.set(id, CAST[start]); return CAST[start];
  }

  model(name) {
    if (!this.models.has(name)) this.models.set(name, this.loader.loadAsync(`assets/people/${name}.glb`).then(async g => { this.dress(g.scene); await this.cook?.(g.scene); return g.scene; }));
    return this.models.get(name);
  }

  dress(scene) {
    const made = new Map();
    scene.traverse(o => {
      if (!o.isMesh) return;
      const c = o.geometry.attributes.color; if (c) { o.geometry.setAttribute('mask', c); o.geometry.deleteAttribute('color'); }   // r: eye, g: bare hand
      if (!made.has(o.material)) made.set(o.material, this.kit.person(o.material));
      o.material = made.get(o.material); o.castShadow = o.material.name !== 'lanyard'; o.receiveShadow = true;
    });
  }

  make(agent, color) {
    const root = new T.Group(), body = new T.Group(), h = hash(agent.id), name = this.cast(agent.id);
    root.add(body);
    const hit = new T.Mesh(hitShape, unseen); hit.position.y = 0.92; hit.userData.id = agent.id; root.add(hit);
    const w = { root, body, hit, human: true, helper: agent.kind === 'subagent', height: 1.78, speed: 1.75 + (h % 7) * 0.04, sex: /^(business_)?female/.test(name) ? 'f' : 'm', tempo: 0.93 + (h % 15) * 0.01, phase: (h % 97) / 97, acts: {} };
    body.scale.setScalar(0.97 + ((h >>> 5) % 8) * 0.01);
    w.dispose = () => { w.gone = true; this.busy.delete(agent.id); w.mixer?.stopAllAction(); w.strap?.dispose(); };
    this.model(name).then(src => { if (!w.gone) this.attach(w, src, color); }).catch(e => console.error(`Could not load ${name}`, e));
    return w;
  }

  attach(w, src, color) {
    const copy = src.clone(), twin = new Map(), pairs = (a, b) => { twin.set(a, b); a.children.forEach((c, i) => pairs(c, b.children[i])); };
    pairs(src, copy);
    const skins = new Map(); w.lods = []; w.strap = this.kit.lanyard(color);
    src.traverse(o => {
      if (/^lod\d$/.test(o.name)) w.lods[+o.name[3]] = twin.get(o);
      if (!o.isSkinnedMesh) return;
      const t = twin.get(o); if (!skins.has(o.skeleton)) skins.set(o.skeleton, new T.Skeleton(o.skeleton.bones.map(b => twin.get(b)), o.skeleton.boneInverses));
      t.bind(skins.get(o.skeleton), o.bindMatrix);
      t.boundingSphere = new T.Sphere(new T.Vector3(0, 0.9, 0), 1.25);        // lets the engine skip people who are out of view
      if (o.material.name === 'lanyard') t.material = w.strap;
    });
    const top = copy.getObjectByName('Bip01'); if (top) { top.position.set(0, 0, 0); top.quaternion.identity(); }   // motions are stored from the pelvis down
    w.body.add(copy); w.mixer = new T.AnimationMixer(copy);
    for (const k of ['stand', 'desk', 'sofa', 'walk']) w.acts[k] = w.mixer.clipAction(this.clips[`${w.sex}_${k}`]);
    w.lods.forEach((l, i) => { l.visible = i === 2; });
  }

  // Blend to the motion that fits the pose; everyone keeps their own rhythm.
  update(w, pose, dt, eye, calm) {
    if (!w.mixer) return;
    const next = w.acts[CLIP[pose] || 'stand'];
    if (next !== w.act) {
      next.reset().play(); next.time = w.phase * next.getClip().duration; next.setEffectiveTimeScale(next === w.acts.walk ? w.speed / next.getClip().stride : w.tempo);
      if (w.act) next.crossFadeFrom(w.act, 0.45, false); w.act = next; w.mixer.update(0);
    }
    w.mixer.update(calm && pose !== 'walk' ? 0 : dt);
    const d = w.root.position.distanceTo(eye), want = d < NEAR ? 0 : d < MID ? 1 : 2;
    if (want !== w.lod) { w.lod = want; w.lods.forEach((l, i) => { l.visible = i === want; }); }
  }
}
