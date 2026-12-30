// The two kinds of worker: people (your sessions) and small robots (their subagents).
import * as T from './vendor/three.module.js';
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';

let segments = 2;
const mat = color => new T.MeshLambertMaterial({ color });
const box = (w, h, d, r = 0.06) => new RoundedBoxGeometry(w, h, d, segments, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
const SKIN = [0xf0c8a4, 0xd9a074, 0xb67a50, 0x8a5636, 0x633b26];
const HAIR = [0x231a17, 0x4a2e1f, 0x7b4a24, 0x2b2f3a, 0xb98a4b, 0x8b8b8b];
const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

function mesh(geo, material, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(geo, material);
  m.position.set(x, y, z); m.castShadow = true;
  return m;
}
const shapes = () => ({
  torso: box(0.5, 0.62, 0.3, 0.12), hips: box(0.44, 0.2, 0.28, 0.08), head: box(0.4, 0.42, 0.38, 0.15),
  hair: box(0.44, 0.2, 0.42, 0.1), back: box(0.42, 0.34, 0.12, 0.06), thigh: box(0.18, 0.46, 0.2, 0.08),
  shin: box(0.16, 0.42, 0.18, 0.07), shoe: box(0.18, 0.12, 0.3, 0.05), arm: box(0.14, 0.34, 0.16, 0.07),
  fore: box(0.12, 0.32, 0.14, 0.06), eye: new T.SphereGeometry(0.028, 8, 8),
  body: box(0.56, 0.52, 0.44, 0.16), rhead: box(0.52, 0.36, 0.4, 0.14), visor: box(0.42, 0.2, 0.06, 0.03),
  reye: new T.SphereGeometry(0.045, 10, 10), skirt: new T.CylinderGeometry(0.2, 0.27, 0.16, 18),
  rarm: box(0.1, 0.34, 0.12, 0.05), ant: new T.CylinderGeometry(0.012, 0.012, 0.18, 6),
  hit: new T.CylinderGeometry(0.6, 0.6, 2.1, 8),
});
let G = shapes();
const dark = mat(0x1a2024), trousers = [mat(0x2c3a4a), mat(0x4a4338), mat(0x3a3a40)], shell = mat(0xe8ecea);
let painted = new T.MeshLambertMaterial({ vertexColors: true }), paintedRobot = painted;

// Smoother shapes and better materials for the realistic levels.
export function dressPeople(kit) {
  segments = 6; G = shapes(); painted = kit.people(); paintedRobot = kit.carPaint();
  kit.shiny = [paintedRobot];
}

// Join the pieces of each moving part into one mesh, with colours painted on.
function bake(group, material = painted) {
  const parts = group.children.filter(c => c.isMesh);
  for (const c of group.children) if (!c.isMesh) bake(c, material);
  if (!parts.length) return;
  const geos = parts.map(o => {
    o.updateMatrix();
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.clearGroups(); g.applyMatrix4(o.matrix); g.deleteAttribute('uv');
    const n = g.attributes.position.count, c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) o.material.color.toArray(c, i * 3);
    g.setAttribute('color', new T.BufferAttribute(c, 3));
    return g;
  });
  group.remove(...parts); group.add(mesh(mergeGeometries(geos), material));
  geos.forEach(g => g.dispose());
}

// Character rig: one skin over a skeleton. Points near an elbow or knee follow both bones.
function skin2(root, body, w) {
  const spine = new T.Bone(), bones = [spine], geos = [];
  for (const c of [...body.children]) spine.add(c);
  body.add(spine); root.updateMatrixWorld(true);
  spine.traverse(o => { if (o.isBone && o !== spine) bones.push(o); });
  for (const bone of bones) for (const o of bone.children.filter(c => c.isMesh)) {
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.clearGroups(); g.applyMatrix4(o.matrixWorld); g.deleteAttribute('uv');
    const p = g.attributes.position, n = p.count, c = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    const own = bones.indexOf(bone), up = bones.indexOf(bone.parent), low = bones.findIndex(b => b.parent === bone && bone !== spine);
    const jointY = i => bones[i].getWorldPosition(new T.Vector3()).y, bent = bone !== spine && bone !== w.head;
    for (let i = 0; i < n; i++) {
      o.material.color.toArray(c, i * 3); let other = own, k = 0; const y = p.getY(i);
      if (bent && low > 0) { k = T.MathUtils.smoothstep(jointY(low) + 0.09 - y, 0, 0.18); other = low; }
      else if (bent && up > 0) { k = 1 - T.MathUtils.smoothstep(jointY(own) + 0.09 - y, 0, 0.18); other = up; }
      si.set([own, other, 0, 0], i * 4); sw.set([1 - k, k, 0, 0], i * 4);
    }
    g.setAttribute('color', new T.BufferAttribute(c, 3)); g.setAttribute('skinIndex', new T.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new T.BufferAttribute(sw, 4));
    geos.push(g); bone.remove(o);
  }
  const m = new T.SkinnedMesh(mergeGeometries(geos), painted); geos.forEach(g => g.dispose());
  m.castShadow = true; m.frustumCulled = false; body.add(m); root.updateMatrixWorld(true); m.bind(new T.Skeleton(bones));
}

const hitMat = new T.MeshBasicMaterial({ visible: false });

function limb(parent, upper, lower, m1, m2, x, y, len, extra) {
  const Joint = paintedRobot !== painted ? T.Bone : T.Group;
  const a = new Joint(); a.position.set(x, y, 0); parent.add(a);
  a.add(mesh(upper, m1, 0, -len / 2, 0));
  const b = new Joint(); b.position.y = -len; a.add(b);
  b.add(mesh(lower, m2, 0, -len / 2, 0));
  if (extra) b.add(extra);
  return { a, b };
}

export function makeWorker(agent, color) {
  const root = new T.Group(), body = new T.Group();
  root.add(body);
  const hit = new T.Mesh(G.hit, hitMat); hit.position.y = 1; hit.userData.id = agent.id; root.add(hit);
  const tint = mat(color);
  const w = { root, body, hit, robot: agent.kind === 'subagent', phase: Math.random() * 6, joints: {} };

  if (w.robot) {
    body.add(mesh(G.skirt, dark, 0, 0.2, 0), mesh(G.body, shell, 0, 0.54, 0));
    body.add(mesh(box(0.58, 0.12, 0.46, 0.05), tint, 0, 0.42, 0));
    const head = new T.Group(); head.position.y = 1.02; body.add(head);
    const eyes = new T.MeshBasicMaterial({ color: 0x9ff5dc });
    head.add(mesh(G.rhead, shell), mesh(G.visor, dark, 0, 0, 0.19), mesh(G.reye, eyes, -0.1, 0, 0.215), mesh(G.reye, eyes, 0.1, 0, 0.215));
    head.add(mesh(G.ant, dark, 0, 0.26, 0), mesh(G.reye, tint, 0, 0.36, 0));
    for (const s of [-1, 1]) {
      const a = new T.Group(); a.position.set(s * 0.34, 0.72, 0); body.add(a);
      a.add(mesh(G.rarm, tint, 0, -0.15, 0)); w.joints[s < 0 ? 'la' : 'ra'] = a;
    }
    w.head = head; w.height = 1.45; bake(body, paintedRobot);
    return w;
  }

  const rig = Boolean(paintedRobot !== painted), Joint = rig ? T.Bone : T.Group;
  const h = hash(agent.id), skin = mat(SKIN[h % SKIN.length]), hair = mat(HAIR[(h >>> 4) % HAIR.length]);
  const pants = trousers[(h >>> 8) % trousers.length];
  body.add(mesh(G.hips, pants, 0, 0.88, 0), mesh(G.torso, tint, 0, 1.2, 0));
  const head = new Joint(); head.position.y = 1.74; body.add(head);
  head.add(mesh(G.head, skin), mesh(G.hair, hair, 0, 0.17, -0.02), mesh(G.back, hair, 0, (h >>> 6) % 2 ? -0.06 : 0.02, -0.17));
  head.add(mesh(G.eye, dark, -0.09, 0.01, 0.185), mesh(G.eye, dark, 0.09, 0.01, 0.185));
  const shoe = () => mesh(G.shoe, dark, 0, -0.42, 0.05);
  const ll = limb(body, G.thigh, G.shin, pants, pants, -0.13, 0.86, 0.4, shoe());
  const rl = limb(body, G.thigh, G.shin, pants, pants, 0.13, 0.86, 0.4, shoe());
  const la = limb(body, G.arm, G.fore, tint, skin, -0.32, 1.44, 0.3);
  const ra = limb(body, G.arm, G.fore, tint, skin, 0.32, 1.44, 0.3);
  w.joints = { ll: ll.a, lk: ll.b, rl: rl.a, rk: rl.b, la: la.a, le: la.b, ra: ra.a, re: ra.b };
  w.head = head; w.height = 2; if (rig) skin2(root, body, w); else bake(body);
  return w;
}

// pose: walk | type | think | use | wave | relax | stand
export function animate(w, pose, t, dt, calm) {
  const p = t + w.phase, j = w.joints, k = 1 - Math.exp(-dt * 10);
  const to = (o, x, z = 0) => { if (o) { o.rotation.x += (x - o.rotation.x) * k; o.rotation.z += (z - o.rotation.z) * k; } };
  const s = calm ? 0 : 1;
  let y = 0, tilt = 0, turn = 0, nod = 0;

  if (w.robot) {
    y = 0.05 + Math.sin(p * 2.2) * 0.04 * s;
    if (pose === 'walk') { tilt = 0.14; to(j.la, 0.4); to(j.ra, 0.4); }
    else if (pose === 'think') { turn = Math.sin(p * 0.9) * 0.45 * s; to(j.la, 0); to(j.ra, -0.3); }
    else { to(j.la, -1.2 + Math.sin(p * 7) * 0.25 * s); to(j.ra, -1.2 + Math.sin(p * 7 + 2) * 0.25 * s); }
  } else {
    const seated = pose === 'type' || pose === 'relax' || pose === 'think';
    if (pose === 'walk') {
      const a = Math.sin(p * 9) * 0.62;
      to(j.ll, a); to(j.rl, -a); to(j.lk, Math.max(0, -Math.sin(p * 9 - 0.7)) * 0.9); to(j.rk, Math.max(0, Math.sin(p * 9 - 0.7)) * 0.9);
      to(j.la, -a * 0.8); to(j.ra, a * 0.8); to(j.le, -0.4); to(j.re, -0.4);
      y = Math.abs(Math.cos(p * 9)) * 0.04; tilt = 0.05;
    } else if (seated) {
      y = -0.3;
      for (const l of [j.ll, j.rl]) to(l, -1.5);
      for (const l of [j.lk, j.rk]) to(l, 1.45);
      if (pose === 'type') {
        for (const [a, e, o] of [[j.la, j.le, 0], [j.ra, j.re, 1.7]]) { to(a, -0.75); to(e, -0.75 + Math.sin(p * 11 + o) * 0.1 * s); }
        nod = 0.12;
      } else if (pose === 'think') {
        to(j.la, -0.5); to(j.le, -1); to(j.ra, -0.95, -0.2); to(j.re, -1.9);
        turn = Math.sin(p * 0.6) * 0.22 * s; nod = -0.08;
      } else {
        const sip = s && Math.sin(p * 0.5) > 0.86;
        to(j.la, -0.35); to(j.le, -0.6); to(j.ra, sip ? -0.8 : -0.4); to(j.re, sip ? -1.9 : -0.8);
        tilt = -0.12; turn = Math.sin(p * 0.35) * 0.4 * s;
      }
    } else {
      for (const l of [j.ll, j.rl, j.lk, j.rk]) to(l, 0);
      if (pose === 'use') {
        to(j.la, -1.1 + Math.sin(p * 3) * 0.2 * s); to(j.le, -0.6); to(j.ra, -1.7 + Math.sin(p * 2.3 + 1) * 0.35 * s); to(j.re, -0.3);
        nod = Math.sin(p * 1.4) * 0.1 * s;
      } else if (pose === 'wave') {
        to(j.la, 0); to(j.le, -0.1); to(j.ra, 0, 2.6 + Math.sin(p * 6) * 0.25 * s); to(j.re, 0);
      } else { to(j.la, 0); to(j.ra, 0); to(j.le, -0.15); to(j.re, -0.15); turn = Math.sin(p * 0.5) * 0.3 * s; }
    }
  }
  w.body.position.y += (y - w.body.position.y) * k;
  w.body.rotation.x += (tilt - w.body.rotation.x) * k;
  w.head.rotation.y += (turn - w.head.rotation.y) * k;
  w.head.rotation.x += (nod - w.head.rotation.x) * k;
}
