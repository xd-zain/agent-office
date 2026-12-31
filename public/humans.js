// Realistic people (Microsoft Rocketbox, MIT) for the Real and Cinema levels.
// Body motion is motion capture, blended by what the agent is doing. On top of it: feet that hold
// the ground, hands that reach the keyboard, eyes and head that look at things, blinking and talking.
import * as T from './vendor/three.module.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/meshopt_decoder.module.js';

const CAST = ['business_female_01', 'male_02', 'female_05', 'male_12', 'female_14', 'business_male_06', 'female_06', 'male_08', 'female_09',
  'business_male_07', 'female_02', 'male_07', 'business_female_02', 'male_14', 'female_15', 'male_03'];
const NEAR = 6, MID = 15;                              // metres at which a simpler model takes over
const UP = new T.Vector3(0, 1, 0);
const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const hitShape = new T.CylinderGeometry(0.42, 0.42, 1.85, 8), unseen = new T.MeshBasicMaterial({ visible: false });
const V = () => new T.Vector3(), Q = () => new T.Quaternion();
const a = V(), b = V(), c = V(), t = V(), u = V(), v = V(), n = V(), qa = Q(), qb = Q(), qc = Q(), m4 = new T.Matrix4();
const ease = x => x * x * (3 - 2 * x), clamp = T.MathUtils.clamp;

// Motions that suit each activity; one is picked at random each time the last one ends.
const PLAY = {
  type: ['desk', 'desk2', 'desk'], think: ['think', 'think', 'think', 'dlook'], relax: ['sofa', 'sofa2', 'slook', 'sofa2'],
  wave: ['wave1', 'wave2', 'wave1', 'idle1'], use: ['idle1', 'work', 'look', 'idle3', 'face'], stand: ['stand', 'idle1', 'idle2', 'look', 'idle3', 'face'],
  talk: ['talk1', 'talk2', 'listen'], web: ['idle2', 'idle1', 'idle3'],
};
const SEATED = { type: 'desk', think: 'desk', relax: 'sofa' };

// Turn a bone by a world-space rotation.
function turn(bone, world) { bone.parent.getWorldQuaternion(qc); bone.quaternion.premultiply(qc.clone().invert().multiply(world).multiply(qc)); bone.updateWorldMatrix(false, true); }

// Two-bone inverse kinematics: bend the elbow or knee so the end lands on the target.
function reach(upper, lower, end, target, weight) {
  if (weight < 0.01) return;
  upper.getWorldPosition(a); lower.getWorldPosition(b); end.getWorldPosition(c);
  t.copy(c).lerp(target, weight);
  const ab = a.distanceTo(b), bc = b.distanceTo(c), at = clamp(a.distanceTo(t), 0.05, (ab + bc) * 0.995);
  const angle = (x, y, z) => Math.acos(clamp((x * x + y * y - z * z) / (2 * x * y), -1, 1));
  u.copy(b).sub(a).normalize(); v.copy(c).sub(a).normalize(); n.crossVectors(v, u);
  if (n.lengthSq() < 1e-6) return; n.normalize();
  const now = Math.acos(clamp(u.dot(v), -1, 1)), want = angle(ab, at, bc);
  turn(upper, qa.setFromAxisAngle(n, want - now));
  upper.getWorldPosition(a); lower.getWorldPosition(b); end.getWorldPosition(c);
  u.copy(a).sub(b).normalize(); v.copy(c).sub(b).normalize(); n.crossVectors(u, v);
  if (n.lengthSq() > 1e-6) turn(lower, qa.setFromAxisAngle(n.normalize(), angle(ab, bc, at) - Math.acos(clamp(u.dot(v), -1, 1))));
  end.getWorldPosition(c); upper.getWorldPosition(a);
  turn(upper, qa.setFromUnitVectors(u.copy(c).sub(a).normalize(), v.copy(t).sub(a).normalize()));
}

export class People {
  constructor(kit) { this.kit = kit; this.models = new Map(); this.busy = new Map(); this.loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder); this.clock = 0; this.tick = 0; }

  async load() {
    const g = await this.loader.loadAsync('assets/people/moves.glb'); this.clips = {};
    for (const k of g.animations) {
      const p = k.tracks.find(x => x.name === 'Bip01_Pelvis.position'), z = p.values, count = p.times.length;
      k.start = { x: z[0], z: z[2] }; k.finish = { x: z[count * 3 - 3], z: z[count * 3 - 1] };
      // walking travels forward: take that out, because the office moves the person itself
      if (/walk$/.test(k.name)) { const end = p.times[count - 1], dz = k.finish.z - k.start.z; for (let i = 0; i < count; i++) z[i * 3 + 2] -= dz * p.times[i] / end; k.stride = Math.abs(dz) / end; }
      this.clips[k.name] = k;
    }
    return this;
  }

  // Everyone gets their own look; a face is shared only when more than 16 people are in.
  cast(id) {
    const used = new Set(this.busy.values()), start = hash(id) % CAST.length;
    for (let i = 0; i < CAST.length; i++) { const name = CAST[(start + i) % CAST.length]; if (!used.has(name)) { this.busy.set(id, name); return name; } }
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
      const k = o.geometry.attributes.color; if (k) { o.geometry.setAttribute('mask', k); o.geometry.deleteAttribute('color'); }   // r: eye, g: bare hand
      if (!made.has(o.material)) made.set(o.material, this.kit.person(o.material));
      o.material = made.get(o.material); o.castShadow = o.material.name === 'body' || o.material.name === 'head' || o.material.name === 'far'; o.receiveShadow = true;
    });
  }

  make(agent, color) {
    const root = new T.Group(), body = new T.Group(), h = hash(agent.id), name = this.cast(agent.id);
    root.add(body);
    const hit = new T.Mesh(hitShape, unseen); hit.position.y = 0.92; hit.userData.id = agent.id; root.add(hit);
    const w = { root, body, hit, human: true, helper: agent.kind === 'subagent', height: 1.78, speed: 0, pace: 1.6 + (h % 7) * 0.05, sex: /^(business_)?female/.test(name) ? 'f' : 'm',
      tempo: 0.93 + (h % 15) * 0.01, phase: (h % 97) / 97, acts: {}, sit: null, step: null, look: V().set(0, 1.5, 5), gaze: V().set(0, 1.5, 5), want: { hands: 0, touch: 0, sip: 0 }, on: { hands: 0, touch: 0, sip: 0, look: 0 }, blinkAt: 1 + (h % 40) / 10, foot: [{}, {}] };
    body.scale.setScalar(0.97 + ((h >>> 5) % 8) * 0.01);
    w.dispose = () => { w.gone = true; this.busy.delete(agent.id); w.mixer?.stopAllAction(); w.strap?.dispose(); };
    this.model(name).then(src => { if (!w.gone) this.attach(w, src, color); }).catch(e => console.error(`Could not load ${name}`, e));
    return w;
  }

  attach(w, src, color) {
    const copy = src.clone(), twin = new Map(), pairs = (p, q) => { twin.set(p, q); p.children.forEach((k, i) => pairs(k, q.children[i])); };
    pairs(src, copy);
    const skins = new Map(); w.lods = []; w.strap = this.kit.lanyard(color); w.faces = [];
    src.traverse(o => {
      if (/^lod\d$/.test(o.name)) w.lods[+o.name[3]] = twin.get(o);
      if (!o.isSkinnedMesh) return;
      const k = twin.get(o); if (!skins.has(o.skeleton)) {
        // one pose per frame, however many shadow and mirror passes draw it
        const sk = new T.Skeleton(o.skeleton.bones.map(x => twin.get(x)), o.skeleton.boneInverses), pose = sk.update; sk.update = () => { if (sk.at !== this.tick) { sk.at = this.tick; pose.call(sk); } };
        skins.set(o.skeleton, sk);
      }
      k.bind(skins.get(o.skeleton), o.bindMatrix);
      k.boundingSphere = new T.Sphere(new T.Vector3(0, 0.9, 0), 1.25);        // lets the engine skip people who are out of view
      if (k.morphTargetInfluences?.length) w.faces.push(k);
      if (o.material.name === 'lanyard') k.material = w.strap;
    });
    const B = w.bone = {}; copy.traverse(o => { if (/^Bip01_/.test(o.name)) B[o.name.slice(6)] = o; });
    // remember which way the face, eyes and palms point, from the rest pose
    copy.updateMatrixWorld(true); w.rest = {};
    for (const k of ['Head', 'LEye', 'REye']) w.rest[k] = new T.Vector3(0, 0, 1).applyQuaternion(B[k].getWorldQuaternion(Q()).invert());
    for (const s of ['L', 'R']) { const f = B[`${s}_Finger2`].position.clone().normalize(), th = B[`${s}_Finger0`].position.clone(); th.addScaledVector(f, -th.dot(f)).normalize(); w.rest[s] = new T.Matrix4().makeBasis(f, th, V().crossVectors(f, th)).transpose(); }
    const top = copy.getObjectByName('Bip01'); if (top) { top.position.set(0, 0, 0); top.quaternion.identity(); }   // motions are stored from the pelvis down
    w.clean = Object.values(B).map(x => [x, x.quaternion.clone()]);
    w.body.add(copy); w.mixer = new T.AnimationMixer(copy);
    w.mug = this.kit.mug(color); w.mug.visible = false;
    { // the mug is held in the right palm, upright along the thumb
      const f = B.R_Finger2.position.clone().normalize(), th = B.R_Finger0.position.clone(); th.addScaledVector(f, -th.dot(f)).normalize(); const out = V().crossVectors(th, f);
      w.mug.quaternion.setFromRotationMatrix(m4.makeBasis(out, th, f)); w.mug.position.copy(f).multiplyScalar(0.088).addScaledVector(out, 0.05).addScaledVector(th, -0.045); B.R_Hand.add(w.mug);
    }
    w.lods.forEach((l, i) => { l.visible = i === 2; });
    if (w.sit) this.play(w, w.sit, 0); else this.play(w, 'stand', 0);
  }

  act(w, name) { return w.acts[name] ||= w.mixer.clipAction(this.clips[`${w.sex}_${name}`]); }

  play(w, name, fade = 0.45, once = false) {
    const next = this.act(w, name), len = next.getClip().duration;
    if (next === w.act && !once) return;
    next.reset(); next.setLoop(once ? T.LoopOnce : T.LoopRepeat, once ? 1 : Infinity); next.clampWhenFinished = once;
    next.time = once || /wave|look|face|talk/.test(name) ? 0 : w.phase * len; next.setEffectiveTimeScale(w.tempo).setEffectiveWeight(1).play();
    if (w.act && w.act !== next) { if (fade) next.crossFadeFrom(w.act, fade, false); else w.act.stop(); }
    w.act = next; w.now = name; w.left = (once ? len : Math.max(len - next.time, 3)) / w.tempo;
  }

  // ---------- sitting down and standing up ----------

  // Where to stand before sitting: motion capture says how far beside or in front of the seat it begins.
  before(w, spot, kind) {
    const k = this.clips[`${w.sex}_${kind}down`].start, s = Math.sin(spot.r), o = Math.cos(spot.r);
    return { x: spot.x + k.x * o + k.z * s, z: spot.z - k.x * s + k.z * o, r: spot.r + (kind === 'desk' ? Math.PI / 2 : 0) };
  }
  seatNow(w, spot, kind) { w.sit = kind; w.step = null; w.root.position.set(spot.x, 0, spot.z); w.root.rotation.y = spot.r; if (w.mixer) this.play(w, kind, 0); }
  sitDown(w, spot, kind) {
    if (!w.mixer) { this.seatNow(w, spot, kind); return; }
    w.sit = kind; w.step = 'down'; w.root.position.set(spot.x, 0, spot.z); w.root.rotation.y = spot.r; w.speed = 0; w.act?.stop(); this.play(w, `${kind}down`, 0, true);
  }
  standUp(w) { if (!w.sit || w.step === 'up') return; if (!w.mixer) { w.sit = null; return; } w.step = 'up'; this.play(w, `${w.sit}up`, 0.3, true); }
  settled(w) { return !w.step && !w.sit; }

  finish(w) {
    if (w.step === 'down') { w.step = null; this.play(w, w.sit, 0.35); return; }
    const k = this.clips[`${w.sex}_${w.sit}up`].finish, r = w.root.rotation.y, s = Math.sin(r), o = Math.cos(r);
    w.root.position.x += k.x * o + k.z * s; w.root.position.z += k.z * o - k.x * s; w.root.rotation.y += w.sit === 'desk' ? Math.PI / 2 : 0;
    w.sit = null; w.step = null; w.act.stop(); w.act = null; this.play(w, 'stand', 0); w.act.time = 0;
  }

  // ---------- every frame ----------

  update(w, pose, dt, camera, calm, place) {
    if (!w.mixer) return;
    const eye = camera.position, d = w.root.position.distanceTo(eye), want = d < NEAR ? 0 : d < MID ? 1 : 2;
    if (want !== w.lod) { w.lod = want; w.lods.forEach((l, i) => { l.visible = i === want; }); }
    if (w.step) { w.left -= dt; if (w.left <= 0.02) this.finish(w); }
    else if (pose === 'walk') { this.play(w, 'walk', 0.3); w.act.setEffectiveTimeScale(Math.max(0.35, w.speed / w.act.getClip().stride)); }
    else {
      const list = PLAY[pose] || PLAY.stand; w.left -= dt;
      if (w.pose !== pose || w.left <= 0) { let k = list[Math.floor(Math.random() * list.length)]; if (w.pose !== pose) k = list[0]; if (calm && !SEATED[pose]) k = 'stand'; if (k === w.now) w.left = 4; else this.play(w, k, 0.6); }
    }
    w.pose = pose;
    // The motion player only writes joints that changed, so hand it back the clean pose before adding corrections again.
    for (const [bone, q] of w.clean) bone.quaternion.copy(q);
    w.mixer.update(calm && pose !== 'walk' && !w.step ? 0 : dt);
    for (const [bone, q] of w.clean) q.copy(bone.quaternion);
    if (want === 2 && d > 34 && !w.step && (w.skip = !w.skip)) { w.mug.visible = false; return; }          // far away: details every other frame
    w.root.updateMatrixWorld(true);
    this.details(w, pose, dt, eye, calm, place || {});
  }

  details(w, pose, dt, eye, calm, place) {
    const B = w.bone, time = this.clock + w.phase * 50, k = 1 - Math.exp(-dt * 6), seated = w.sit && !w.step, on = w.on;
    // what each part of the body would like to do
    const type = seated && w.sit === 'desk' && (pose === 'type' ? w.now !== 'dlook' : !/think|face/.test(w.now)) ? 1 : 0, typing = pose === 'type' ? 1 : 0, touch = !w.step && pose === 'web' && place.touch ? (Math.sin(time * 0.7) > -0.25 ? 1 : 0) : 0;
    const coffee = seated && w.sit === 'sofa' && w.phase > 0.35, sip = coffee && Math.sin(time * 0.45) > 0.72 ? 1 : 0;
    for (const [key, value] of [['hands', type], ['touch', touch], ['cup', coffee ? 1 : 0], ['sip', sip]]) on[key] = (on[key] || 0) + (value - (on[key] || 0)) * (1 - Math.exp(-dt * (key === 'sip' ? 2.4 : 4)));

    if (!calm && pose === 'walk') this.plant(w, dt); else w.foot[0].hold = w.foot[1].hold = 0;
    if (pose === 'think' && seated) turn(B.Spine, qb.setFromAxisAngle(u.set(1, 0, 0).applyQuaternion(w.root.quaternion), -0.09));       // lean back a little

    if (on.hands > 0.02 && place.keys) for (const s of ['L', 'R']) {
      const side = s === 'L' ? 1 : -1, r = w.root.rotation.y, tap = time * (9 + w.phase * 3) + side;
      t.set(side * 0.095, 0.055 + Math.sin(tap) * 0.004 * typing, -0.15).applyAxisAngle(UP, r).add(place.keys);
      reach(B[`${s}_UpperArm`], B[`${s}_Forearm`], B[`${s}_Hand`], v.copy(t).clone(), on.hands);
      this.palm(w, s, v.set(side * -0.12, -0.14, 1).applyAxisAngle(UP, r), u.set(-side, 0, 0).applyAxisAngle(UP, r), on.hands);
      for (let f = 1; f < 5; f++) B[`${s}_Finger${f}`]?.rotateOnAxis(n.set(0, 0, 1), (0.24 + Math.max(0, Math.sin(tap * 1.3 + f * 2.1)) * 0.2 * typing) * on.hands);
    }
    if (on.touch > 0.02 && place.touch) {
      t.copy(place.touch); t.y += Math.sin(time * 0.9) * 0.1; t.z += Math.cos(time * 0.6) * 0.1;
      B.R_UpperArm.getWorldPosition(a); v.copy(t).sub(a); const far = v.length(); v.setLength(Math.min(far, 0.53)).add(a);
      reach(B.R_UpperArm, B.R_Forearm, B.R_Hand, v.clone(), on.touch);
      this.palm(w, 'R', v.set(0, 0.35, 1).applyAxisAngle(UP, w.root.rotation.y), u.set(1, 0.4, 0).applyAxisAngle(UP, w.root.rotation.y), on.touch * 0.8);
    }
    w.mug.visible = on.cup > 0.6;
    if (on.cup > 0.02) {
      const r = w.root.rotation.y; B.Head.getWorldPosition(a);
      t.set(-0.13, 0.75, 0.3).applyAxisAngle(UP, r).add(w.root.position); u.set(-0.075, -0.045, 0.115).applyAxisAngle(UP, r).add(a); t.lerp(u, ease(on.sip));
      reach(B.R_UpperArm, B.R_Forearm, B.R_Hand, t.clone(), on.cup);
      const tilt = 0.75 * ease(on.sip), f3 = V().set(0.55, 0, 0.84).applyAxisAngle(UP, r), th = V().set(0, Math.cos(tilt), -Math.sin(tilt) * 0.8).applyAxisAngle(UP, r);
      this.palm(w, 'R', v.copy(f3), u.copy(th), on.cup);
      for (let f = 1; f < 5; f++) { B[`R_Finger${f}`]?.rotateOnAxis(n.set(0, 0, 1), 0.7 * on.cup); B[`R_Finger${f}1`]?.rotateOnAxis(n, 0.75 * on.cup); }
    }
    this.watch(w, pose, dt, eye, time, place, k);
    this.face(w, dt, calm, place, time);
  }

  // Point the fingers one way with the thumb on the given side.
  palm(w, s, fingers, thumb, weight) {
    const hand = w.bone[`${s}_Hand`]; fingers.normalize(); thumb.addScaledVector(fingers, -thumb.dot(fingers)).normalize();
    m4.makeBasis(fingers, thumb, n.crossVectors(fingers, thumb)).multiply(w.rest[s]); qb.setFromRotationMatrix(m4);
    hand.parent.getWorldQuaternion(qa).invert(); hand.quaternion.slerp(qa.multiply(qb), weight); hand.updateWorldMatrix(false, true);
  }

  // A foot that is down stays exactly where it landed until it lifts again.
  plant(w, dt) {
    ['L', 'R'].forEach((s, i) => {
      const f = w.foot[i], foot = w.bone[`${s}_Foot`]; foot.getWorldPosition(c); const low = c.y < 0.135;
      if (low && !f.down) f.at = c.clone(); f.down = low;
      if (low && f.at.distanceTo(c) > 0.16) f.at.lerp(c, 0.5);
      f.hold = T.MathUtils.damp(f.hold || 0, low ? 1 : 0, 16, dt);
      if (f.at && f.hold > 0.02) reach(w.bone[`${s}_Thigh`], w.bone[`${s}_Calf`], foot, t.set(f.at.x, c.y, f.at.z).clone(), f.hold);
    });
  }

  // Head and eyes: eyes jump first, the head follows more slowly, both within natural limits.
  watch(w, pose, dt, eye, time, place, k) {
    const B = w.bone, idle = Math.floor(time / 2.6) % 4;
    let strength = 0.85;
    if (pose === 'wave') w.look.copy(eye);
    else if (place.friend) { place.friend.getWorldPosition(w.look); if (idle === 3) w.look.y -= 0.5; }
    else if (place.screen && w.sit === 'desk') w.look.copy(place.screen).add(u.set(0, Math.sin(Math.floor(time * 1.3) * 7) * 0.12, Math.sin(Math.floor(time * 1.9) * 5) * 0.24));
    else if (place.point && pose !== 'walk') w.look.copy(place.point).add(u.set(Math.sin(Math.floor(time * 0.8) * 3) * 0.5, Math.sin(Math.floor(time * 0.6) * 5) * 0.3, 0));
    else { w.look.set(Math.sin(idle * 2.3) * 0.8, 1.5 - (pose === 'walk' ? 0.25 : 0), 4).applyAxisAngle(UP, w.root.rotation.y).add(w.root.position); strength = 0.5; }
    if (/look|face/.test(w.now) || w.step) strength = 0;
    w.on.look += (strength - w.on.look) * k;
    w.gaze.lerp(w.look, 1 - Math.exp(-dt * 4.5));
    B.Head.getWorldPosition(a); const r = w.root.rotation.y;
    const aim = (target, maxY, maxX) => { v.copy(target).sub(a).applyAxisAngle(UP, -r); const yaw = clamp(Math.atan2(v.x, v.z), -maxY, maxY), pitch = clamp(Math.atan2(v.y, Math.hypot(v.x, v.z)), -maxX, maxX); return v.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).applyAxisAngle(UP, r); };
    const dir = aim(w.gaze, 1.1, 0.5).clone(); B.Head.getWorldQuaternion(qa); u.copy(w.rest.Head).applyQuaternion(qa);
    qb.setFromUnitVectors(u, dir); const part = Q().slerp(qb, w.on.look * 0.35); turn(B.Neck, part);
    B.Head.getWorldQuaternion(qa); u.copy(w.rest.Head).applyQuaternion(qa); turn(B.Head, Q().slerp(qb.setFromUnitVectors(u, dir), w.on.look * 0.75));
    if (w.lod === 0) for (const s of ['LEye', 'REye']) {
      B[s].getWorldQuaternion(qa); u.copy(w.rest[s]).applyQuaternion(qa); v.copy(w.look).sub(a).normalize();
      const off = u.angleTo(v); if (off > 0.001) turn(B[s], Q().slerp(qb.setFromUnitVectors(u, v), Math.min(1, 0.42 / off)));
    }
  }

  face(w, dt, calm, place, time) {
    if (w.lod !== 0) return;
    w.blinkAt -= dt; if (w.blinkAt < -0.16) w.blinkAt = 1.8 + Math.random() * 4;
    const blink = w.blinkAt < 0 && !calm ? Math.sin(Math.min(1, -w.blinkAt / 0.16) * Math.PI) : 0;
    const talking = !calm && (/talk/.test(w.now) || (place.friend && place.speaking)), talk = talking ? Math.max(0, Math.sin(time * 11) * 0.5 + Math.sin(time * 7.3) * 0.5) * 0.45 : 0;
    const smile = w.pose === 'wave' ? 0.55 : place.friend ? 0.3 : 0.1;
    w.smile = (w.smile ?? smile) + (smile - (w.smile ?? smile)) * Math.min(1, dt * 3);
    for (const f of w.faces) { f.morphTargetInfluences[0] = blink; f.morphTargetInfluences[1] = talk; f.morphTargetInfluences[2] = w.smile; }
  }

  // ---------- walking past each other ----------

  // Steer around people ahead: keep right, slow down, never overlap.
  steer(w, all, dir) {
    let sx = 0, sz = 0, slow = 1; if (w.waited && Math.random() < 0.01) w.waited = 0; const p = w.root.position;
    for (const o of all) {
      if (o === w || !o.human) continue;
      const dx = o.root.position.x - p.x, dz = o.root.position.z - p.z, d = Math.hypot(dx, dz) || 0.01; if (d > 1.7) continue;
      const ahead = (dx * dir.x + dz * dir.z) / d;
      if (d < 0.62) { const f = (0.62 - d) * 3; sx -= dx / d * f; sz -= dz / d * f; }
      if (d < 0.75 && ahead > 0.1 && o.speed > 0.1 && w.root.id > o.root.id && (w.waited = (w.waited || 0) + 1) < 90) slow = 0;     // one of the two lets the other pass
      if (ahead > 0.25) { const f = (1.7 - d) / 1.7 * ahead * 1.15; sx += -dir.z * f; sz += dir.x * f; if (d < 1 && o.speed > 0.2) slow = Math.min(slow, 0.55); }
    }
    return [sx, sz, slow];
  }
}
export { SEATED };
