// The building: walls, furniture and the places where each kind of work happens.
import * as T from './vendor/three.module.js';
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import { Nav } from './nav.js';
import { Interior } from './interior.js';

export const W = 36, D = 24;
const N = Math.PI, E = Math.PI / 2, WEST = -Math.PI / 2, S = 0;
const row = (n, f) => Array.from({ length: n }, (_, i) => f(i));

// Where workers stand. r = the direction they face.
export const SLOTS = {
  library: row(6, i => ({ x: -16.4 + i * 1.5, z: -10.2, r: N })),
  planning: row(5, i => ({ x: -3 + i * 1.5, z: -9.6, r: N })),
  terminal: row(6, i => ({ x: 9.4 + i * 1.35, z: -9.9, r: N })),
  web: row(5, i => ({ x: -12.3, z: -3 + i * 1.5, r: WEST })),
  connectors: row(6, i => ({ x: 16, z: -3.3 + i * 1.4, r: E })),
  dispatch: row(6, i => ({ x: 13.4 - (i % 2) * 1.6, z: 6.6 + Math.floor(i / 2) * 1.7, r: E })),
  reception: row(6, i => ({ x: -1.4 + i * 1.7, z: 10.1, r: S })),
  lounge: [
    ...row(4, i => ({ x: -16.4, z: 4.6 + i * 1.6, r: E })),
    ...row(4, i => ({ x: -7.6, z: 4.6 + i * 1.6, r: WEST })),
    ...row(4, i => ({ x: -14.4 + i * 1.6, z: 11, r: N })),
  ],
};
export const DOOR = { x: 9.6, z: 11.6 }, LIFT = { x: 16.6, z: 8.3 };
export const deskAt = i => ({ x: -5.6 + (i % 4) * 4, z: -5.6 + (Math.floor(i / 4) % 4) * 3.4 });

// Simple matte materials, shared by colour, keep this quick on built-in graphics.
const matCache = new Map();
function mat(color, { map, ...o } = {}) {
  if (map) return new T.MeshLambertMaterial({ color, map });
  const k = color + JSON.stringify(o);
  if (!matCache.has(k)) matCache.set(k, new T.MeshLambertMaterial({ color, ...o }));
  return matCache.get(k);
}

// Join furniture that shares a material, so the whole building is a few dozen draws.
function mergeStill(scene, skip, kit) {
  const groups = new Map();
  for (const o of [...scene.children]) {
    if (!o.isMesh || o.isInstancedMesh || skip.includes(o) || o.userData.keep || o.material.transparent) continue;
    const k = o.material.uuid + o.castShadow;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(o);
  }
  for (const list of groups.values()) {
    const metres = kit && list[0].material.userData.world;
    if (list.length < 2 && !metres) continue;
    const parts = list.map(o => { o.updateMatrix(); const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.clearGroups(); return g.applyMatrix4(o.matrix); });
    const joined = mergeGeometries(parts), m = new T.Mesh(metres ? kit.metres(joined) : joined, list[0].material);
    m.castShadow = list[0].castShadow; m.receiveShadow = true;
    scene.remove(...list); scene.add(m);
  }
}
const geoCache = new Map();
let fine = false;                           // high-poly edges for the realistic levels
function rbox(w, h, d, r = 0.05) {
  const k = [w, h, d, r].join();
  if (!geoCache.has(k)) geoCache.set(k, new RoundedBoxGeometry(w, h, d, fine ? (r > 0.05 ? 3 : 1) : r > 0.05 ? 2 : 1, Math.min(r, w / 2.01, h / 2.01, d / 2.01)));
  return geoCache.get(k);
}

export function canvasTexture(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
  return { c, g: c.getContext('2d'), t };
}
const FONT = 'Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';

export function buildOffice(scene, kit) {
  fine = Boolean(kit);
  const nav = new Nav(W, D), live = { screens: [], racks: [] };
  const put = (geo, m, x, y, z, ry = 0, cast = true) => {
    const o = new T.Mesh(geo, m); o.position.set(x, y, z); o.rotation.y = ry;
    o.castShadow = cast; o.receiveShadow = true; scene.add(o); return o;
  };
  const box = (w, h, d, m, x, y, z, r, cast) => put(rbox(w, h, d, r), m, x, y + h / 2, z, 0, cast);

  const wood = mat(0xb98a5a), pale = mat(0xdfe3dc), ink = mat(0x1d282d), metal = mat(0x8d999c);
  const wallM = mat(0x2f6168), leaf = mat(0x3f8a58), pot = mat(0xd9dcd2);
  Object.entries({ wood, ink, metal, wall: wallM }).forEach(([name, m]) => { m.name = name; });

  // floor
  const planks = canvasTexture(1024, 1024);
  planks.g.fillStyle = '#c79c6b'; planks.g.fillRect(0, 0, 1024, 1024);
  for (let r = 0; r < 16; r++) for (let c = 0; c < 4; c++) {
    planks.g.fillStyle = `hsl(${29 + (r * 7 + c * 5) % 5} ${38 + (r * c) % 7}% ${56 + ((r * 13 + c * 29) % 9)}%)`;
    planks.g.fillRect(c * 256 + (r % 2) * 128 - 128, r * 64, 254, 62);
    if (c === 3) planks.g.fillRect(4 * 256 + (r % 2) * 128 - 128, r * 64, 254, 62);
  }
  planks.t.wrapS = planks.t.wrapT = T.RepeatWrapping; planks.t.repeat.set(5, 3.4);
  box(W + 0.8, 0.7, D + 0.8, ink, 0, -0.72, 0, 0.15);
  const boards = mat(0xffffff, { map: planks.t }); boards.name = 'floor';
  put(new T.BoxGeometry(W, 0.04, D), boards, 0, 0, 0, 0, false);

  // walls (the two sides nearest you are left open)
  const inside = kit ? kit.interior = new Interior(kit, scene) : null;
  if (kit) { inside.shell(W, D); inside.city(); } else {
    box(W + 0.6, 3.6, 0.3, wallM, 0, 0, -D / 2 - 0.15, 0.04); box(0.3, 3.6, D + 0.3, wallM, -W / 2 - 0.15, 0, 0, 0.04); box(0.3, 0.5, D + 0.3, wallM, W / 2 + 0.15, 0, 0, 0.04);
  }
  const sky = new T.MeshBasicMaterial({ color: 0xbfe3ea });
  live.sky = sky;
  const windowAt = (x, z, ry) => {
    put(rbox(2.5, 1.7, 0.1), pale, x, 2.1, z, ry, false);
    put(rbox(2.3, 1.5, 0.12), sky, x, 2.1, z, ry, false);
    put(rbox(0.06, 1.5, 0.14), pale, x, 2.1, z, ry, false);
  };
  if (!kit) { for (const z of [6, 9.6, -7]) windowAt(-W / 2 + 0.02, z, E); windowAt(6, -D / 2 + 0.02, 0); }

  // coloured floor areas with painted names
  const area = (name, sub, color, x, z, w, d, lx, lz, dark) => {
    const rug = mat(color); rug.name = 'rug';
    put(rbox(w, 0.05, d, 0.02), rug, x, 0.025, z, 0, false);
    const tx = canvasTexture(kit ? 2048 : 1024, kit ? 512 : 256), g = tx.g; if (kit) { g.scale(2, 2); tx.t.anisotropy = 16; }
    g.fillStyle = dark ? '#1d282d' : '#ffffff';
    g.font = `700 104px ${FONT}`; g.fillText(name, 8, 118);
    g.globalAlpha = 0.85; g.font = `400 58px ${FONT}`; g.fillText(sub, 10, 200);
    const p = new T.Mesh(new T.PlaneGeometry(5.6, 1.4), new T.MeshBasicMaterial({ map: tx.t, transparent: true, depthWrite: false, toneMapped: false }));
    p.rotation.x = -N / 2; p.position.set(lx + 2.8, 0.065, lz); scene.add(p);
  };
  area('Library', 'reading files, searching', 0x35684f, -12.7, -9.6, 10, 4.4, -17.2, -8.1);
  area('Planning', 'to-do board', 0x7d4460, 0, -9.7, 9, 4.2, -4.1, -8.3);
  area('Server room', 'running commands', 0x2c3c48, 12.8, -9, 9.8, 5.6, 8.3, -7);
  area('Web room', 'browsing and search', 0x28609a, -14.4, -1.4, 6.6, 8.4, -17.3, 2.1);
  area('Connections', 'Slack, Drive, WordPress…', 0x8a5a1f, 15.2, 0, 5, 9.2, 12.8, 4);
  area('Break area', 'waiting for your next task', 0x99504a, -12, 7.6, 11, 8.4, -14.9, 5);
  area('Needs you', 'waiting for your answer', 0xf2bb3b, 3, 10.5, 11.4, 2.8, 0.2, 11.4, true);
  area('Agent dock', 'helpers arrive and leave', 0x4b4f8c, 14, 8.6, 7.6, 6.2, 10.4, 11);

  // library
  const covers = [0xd95f43, 0xe9b949, 0x3f7fb0, 0xf1ece0, 0x5a9a78, 0x6d4a7c];
  const books = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), mat(0xffffff), 6 * 4 * 13);
  const m4 = new T.Matrix4(), q = new T.Quaternion(), col = new T.Color();
  let b = 0;
  for (let s = 0; s < 6; s++) {
    const x = -16.6 + s * 1.55;
    box(1.5, 2.6, 0.1, wood, x, 0, -11.9);
    for (const e of [-0.72, 0.72]) box(0.07, 2.6, 0.5, wood, x + e, 0, -11.65);
    for (let l = 0; l < 5; l++) box(1.45, 0.06, 0.5, wood, x, 0.08 + l * 0.6, -11.65);
    for (let l = 0; l < 4; l++) for (let i = 0; i < 13; i++, b++) {
      const h = 0.3 + ((i * 7 + l * 3 + s * 5) % 6) * 0.03;
      m4.compose(new T.Vector3(x - 0.62 + i * 0.103, 0.14 + l * 0.6 + h / 2, -11.64), q, new T.Vector3(0.085, h, 0.32));
      books.setMatrixAt(b, m4); books.setColorAt(b, col.setHex(covers[(i * 5 + l * 3 + s) % 6]));
    }
  }
  books.castShadow = books.receiveShadow = true; scene.add(books);
  nav.block(-12.7, -11.6, 9.6, 0.9);

  // planning board
  const board = canvasTexture(kit ? 2800 : 1400, kit ? 1120 : 560); if (kit) { board.g.scale(2, 2); board.t.anisotropy = 16; } board.w = 1400; board.h = 560; live.board = board;
  box(7.4, 3, 0.12, pale, 0, 0.55, -11.85);
  const bp = put(new T.PlaneGeometry(7.1, 2.75), new T.MeshBasicMaterial({ map: board.t, toneMapped: false }), 0, 2.05, -11.77, 0, false);
  nav.block(0, -11.8, 7.4, 0.5);

  // server room
  const leds = new T.InstancedMesh(new T.BoxGeometry(0.07, 0.05, 0.03), new T.MeshBasicMaterial(), 6 * 40);
  let n = 0;
  for (let s = 0; s < 6; s++) {
    const x = 9.4 + s * 1.35;
    box(1.15, 2.6, 0.9, ink, x, 0, -11.45, 0.05);
    for (let l = 0; l < 8; l++) {
      box(1, 0.24, 0.05, mat(0x32434d), x, 0.2 + l * 0.29, -10.99, 0.02, false);
      for (let i = 0; i < 5; i++, n++) { m4.compose(new T.Vector3(x - 0.36 + i * 0.13, 0.32 + l * 0.29, -10.95), q, new T.Vector3(1, 1, 1)); leds.setMatrixAt(n, m4); leds.setColorAt(n, col.setHex(0x3ddc97)); }
    }
  }
  scene.add(leds); live.leds = leds;
  nav.block(12.8, -11.4, 8.4, 1.2);
  const glass = mat(0xa9dbe0, { transparent: true, opacity: 0.22 });
  box(0.08, 2.4, 4, glass, 8, 0, -9.8, 0.02, false); nav.block(8, -9.8, 0.2, 4);
  box(4.4, 2.4, 0.08, glass, 15.6, 0, -6.2, 0.02, false); nav.block(15.6, -6.2, 4.4, 0.2);

  // web room: globe and wall screen
  const wallScreen = canvasTexture(kit ? 2400 : 1200, kit ? 960 : 480); if (kit) { wallScreen.g.scale(2, 2); wallScreen.t.anisotropy = 16; } live.wall = wallScreen;
  put(rbox(6.2, 2.6, 0.12), ink, -17.9, 2, -1.2, E, false);
  const ws = put(new T.PlaneGeometry(5.95, 2.38), new T.MeshBasicMaterial({ map: wallScreen.t, toneMapped: false }), -17.8, 2, -1.2, E, false);
  const map = canvasTexture(512, 256);
  map.g.fillStyle = '#2b7fb8'; map.g.fillRect(0, 0, 512, 256); map.g.fillStyle = '#7fc48a';
  for (const [x, y, w, h, a] of [[110, 85, 52, 34, .3], [150, 165, 24, 46, -.2], [270, 80, 36, 24, 0], [275, 145, 32, 48, .1], [370, 85, 80, 40, .1], [432, 178, 28, 18, 0], [205, 40, 22, 14, 0]]) {
    map.g.beginPath(); map.g.ellipse(x, y, w, h, a, 0, 7); map.g.fill();
  }
  live.globe = put(new T.SphereGeometry(1.15, 40, 24), mat(0xffffff, { map: map.t}), -14.4, 1.75, -0.4);
  put(new T.TorusGeometry(1.35, 0.045, 10, 60), metal, -14.4, 1.75, -0.4);
  put(new T.CylinderGeometry(0.5, 0.75, 0.5, 28), ink, -14.4, 0.25, -0.4);
  nav.block(-14.4, -0.4, 2.2, 2.2); nav.block(-17.9, -1.2, 0.4, 6.2);

  // connections: a patch wall with coloured sockets and cables
  box(0.3, 2.5, 8.8, ink, 17.75, 0, 0, 0.05); nav.block(17.7, 0, 0.6, 8.8);
  const wires = [0xe05d44, 0xf2bb3b, 0x3ddc97, 0x4aa8ff, 0xc678dd, 0xf1ece0];
  for (let s = 0; s < 6; s++) {
    const z = -3.3 + s * 1.4, m = mat(wires[s], { emissive: wires[s], emissiveIntensity: 0.25 });
    for (let l = 0; l < 3; l++) put(new T.CylinderGeometry(0.13, 0.13, 0.12, 14), m, 17.56, 0.8 + l * 0.6, z).rotation.z = N / 2;
    const c = new T.CatmullRomCurve3([[17.5, 2, z], [17.1, 1.4, z + 0.25], [17.15, 0.7, z + 0.55], [17.5, 0.8, z + 1.4 > 4.3 ? z - 1.4 : z + 1.4]].map(v => new T.Vector3(...v)));
    put(new T.TubeGeometry(c, 20, 0.04, 6), m, 0, 0, 0);
  }

  // break area
  const sofa = (x, z, len, along, back) => {
    if (kit) { nav.block(x, z, along === 'z' ? 1.1 : len, along === 'z' ? len : 1.1); inside.sofa(x, z, along === 'z' ? 6.4 : 6.4, along === 'z' ? (back[0] < 0 ? E : WEST) : N); return; }
    const m = mat(0xe3d3b8); m.name = 'fabric'; const [w, d] = along === 'z' ? [1.1, len] : [len, 1.1];
    box(w, 0.42, d, m, x, 0.05, z, 0.12);
    const [bx, bz] = back;
    box(along === 'z' ? 0.32 : len, 0.95, along === 'z' ? len : 0.32, m, x + bx * 0.55, 0.05, z + bz * 0.55, 0.12);
    nav.block(x, z, w, d);
  };
  sofa(-16.6, 7, 6.6, 'z', [-1, 0]); sofa(-7.4, 7, 6.6, 'z', [1, 0]); sofa(-12, 11.2, 6.4, 'x', [0, 1]);
  if (kit) inside.table(-12, 8.2); else {
  put(new T.CylinderGeometry(1.1, 1.1, 0.1, 36), wood, -12, 0.5, 8.2); put(new T.CylinderGeometry(0.12, 0.4, 0.45, 16), ink, -12, 0.23, 8.2);
  for (const [x, z] of [[-12.5, 8], [-11.6, 8.6], [-11.8, 7.6]]) put(new T.CylinderGeometry(0.09, 0.07, 0.16, 14), pale, x, 0.63, z);
  }
  nav.block(-12, 8.2, 2, 2);

  // agent dock: lift doors
  box(0.5, 2.9, 3.4, mat(0x4b4f8c), 17.6, 0, 8.3, 0.1);
  live.lift = put(rbox(0.08, 2.3, 2.3), new T.MeshBasicMaterial({ color: 0x8f96ff }), 17.33, 1.2, 8.3, 0, false);
  box(0.12, 2.3, 0.06, ink, 17.3, 0.05, 8.3, 0.01, false);

  // "needs you" lamp
  put(new T.CylinderGeometry(0.06, 0.06, 2, 10), ink, 8.2, 1, 9.9); put(new T.CylinderGeometry(0.3, 0.35, 0.08, 20), ink, 8.2, 0.08, 9.9);
  live.beacon = put(new T.SphereGeometry(0.26, 20, 14), mat(0xf2bb3b, { emissive: 0xffb000, emissiveIntensity: 0.1 }), 8.2, 2.15, 9.9);
  nav.block(8.2, 9.9, 0.3, 0.3);

  // plants
  const plants = live.plants = [[-17, -4.9, 1.1], [-7, -11.1, 1.2], [5.2, -11.1, 1.1], [-17, 11.2, 1.3], [17, -5.2, 1], [11.4, 4.9, 1], [-7.9, 1.6, .9]];
  for (const [x, z, k] of plants) {
    nav.block(x, z, 0.6, 0.6);
    if (kit) continue;
    put(new T.CylinderGeometry(0.32 * k, 0.24 * k, 0.5 * k, 18), pot, x, 0.25 * k, z);
    for (let i = 0; i < 7; i++) {
      const l = put(new T.SphereGeometry(0.22 * k, 10, 8), leaf, x + Math.cos(i * 2.4) * 0.24 * k, (0.8 + i * 0.12) * k, z + Math.sin(i * 2.4) * 0.24 * k);
      l.scale.set(1, 1.7, 0.6); l.rotation.set(0.3, i, 0.5);
    }
  }

  // desks: the worker sits on the east side and faces west
  const desks = [];
  function addDesk(i) {
    if (desks[i]) return desks[i];
    const { x, z } = deskAt(i), had = scene.children.length, low = kit ? -0.09 : 0, sx = kit ? 0.87 : 1.05;   // real desk and chair heights for real people
    if (kit) {
      inside.placeDesk(x, z, x + sx, i); if (i > 11) inside.finishDesks();
      const scr = canvasTexture(512, 240), sm = new T.MeshBasicMaterial({ map: scr.t }); sm.color.setScalar(1.5);
      const p = put(new T.PlaneGeometry(0.89, 0.415), sm, x - 0.239, 1.2, z, E, false); p.castShadow = false; nav.block(x, z, 1, 2);
      return desks[i] = { i, scr, on: null, seat: { x: x + sx, z, r: WEST } };
    }
    box(1, 0.07, 2, wood, x, 0.76 + low, z, 0.03);
    for (const [a, c] of [[-.42, -.9], [.42, -.9], [-.42, .9], [.42, .9]]) box(0.07, 0.76 + low, 0.07, ink, x + a, 0, z + c, 0.02);
    const scr = canvasTexture(192, 112), sm = new T.MeshBasicMaterial({ map: scr.t, toneMapped: false });
    box(0.07, 0.72, 1.16, ink, x - 0.25, 1 + low, z, 0.03); box(0.2, 0.2, 0.2, ink, x - 0.27, 0.83 + low, z, 0.02);
    const p = put(new T.PlaneGeometry(1.08, 0.63), sm, x - 0.205, 1.36 + low, z, E, false);
    p.castShadow = false;
    box(0.2, 0.03, 0.55, pale, x + (kit ? 0.3 : 0.2), 0.83 + low, z, 0.01); put(new T.CylinderGeometry(0.06, 0.05, 0.13, 12), pale, x + 0.15, 0.9 + low, z + 0.65);
    const seat = mat(0x35464e);
    box(0.58, 0.1, 0.58, seat, x + sx, 0.48 + low, z, 0.05); box(0.1, 0.6, 0.54, seat, x + sx + 0.32, 0.62 + low, z, 0.05);
    put(new T.CylinderGeometry(0.05, 0.28, 0.46 + low, 12), ink, x + sx, 0.24 + low / 2, z);
    nav.block(x, z, 1, 2);
    sm.color.setScalar(kit ? 1.7 : 1);
    kit?.dress(scene.children.slice(had));
    return desks[i] = { i, scr, on: null, seat: { x: x + sx, z, r: WEST } };
  }
  for (let i = 0; i < 12; i++) addDesk(i);
  inside?.finishDesks();

  // warm pools of light on the floor, shown at night
  const glow = canvasTexture(128, 128), gr = glow.g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,.42)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  glow.g.fillStyle = gr; glow.g.fillRect(0, 0, 128, 128);
  live.pools = [[-12, 7.5, 13, 0xffb070], [-3.6, -2, 12, 0xffd49a], [4.4, -2, 12, 0xffd49a], [12.7, -8.6, 10, 0x6fd0ff], [-14, -1, 10, 0x6fb0ff], [14.6, 1, 9, 0xffc070], [14, 8.4, 9, 0xa9adff], [3, 9.8, 10, 0xffd070], [-12.6, -9, 9, 0xffd49a], [0, -9.6, 9, 0xffd0c0]].map(([x, z, s, c]) => {
    const w = Math.min(s, W - 2 * Math.abs(x)), d = Math.min(s, D - 2 * Math.abs(z));
    const p = new T.Mesh(new T.PlaneGeometry(Math.max(w, s * 0.6), Math.max(d, s * 0.45)), new T.MeshBasicMaterial({ map: glow.t, color: c, transparent: true, opacity: 0.45, blending: T.AdditiveBlending, depthWrite: false }));
    p.rotation.x = -N / 2; p.position.set(x, 0.06, z); scene.add(p); return p;
  });

  if (kit) {
    kit.dress(scene.children);
    ws.material.color.setScalar(1.3); live.lift.material.color.multiplyScalar(2.2); leds.material.color.setScalar(3);
    live.pools.forEach(p => { p.material.opacity = 0.3; });
    kit.furnish(nav, plants);
    live.pools.forEach(p => scene.remove(p)); live.pools = [];
  }
  mergeStill(scene, [live.globe], kit);
  return { nav, live, desks, addDesk };
}

// ---------- drawings on screens ----------

export function drawDesk(desk, color, seed) {
  const { g, t, c } = desk.scr; g.setTransform(c.width / 192, 0, 0, c.height / 112, 0, 0);
  g.fillStyle = color ? '#10222a' : '#26343a'; g.fillRect(0, 0, 192, 112);
  if (color) {
    g.fillStyle = color; g.fillRect(0, 0, 192, 12);
    for (let i = 0; i < 8; i++) {
      const s = (i * 37 + seed * 23) % 50;
      g.fillStyle = ['#8fe3c5', '#f2d38b', '#9cc7ff', '#dfe8e4'][(i + seed) % 4];
      g.fillRect(12 + (s % 3) * 14, 22 + i * 11, 46 + s * 1.7, 5);
    }
  }
  t.needsUpdate = true;
}

const fit = (g, s, w) => { if (g.measureText(s).width <= w) return s; while (s && g.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; };

export function drawBoard({ g, t }, agent) {
  g.fillStyle = '#f7f8f4'; g.fillRect(0, 0, 1400, 560);
  g.fillStyle = '#1d282d'; g.font = `700 50px ${FONT}`;
  g.fillText(fit(g, agent ? agent.name : 'No plan on the board', 1300), 44, 74);
  if (agent) {
    const items = agent.plan.slice(0, 12), two = items.length > 6;
    items.forEach((it, i) => {
      const x = 44 + (two && i >= Math.ceil(items.length / 2) ? 680 : 0), y = 146 + (two ? i % Math.ceil(items.length / 2) : i) * 68;
      const done = it.status === 'completed', now = it.status === 'in_progress';
      if (now) { g.fillStyle = '#ffd766'; g.fillRect(x - 14, y - 40, two ? 660 : 1320, 58); }
      g.strokeStyle = '#1d282d'; g.lineWidth = 4; g.strokeRect(x, y - 27, 32, 32);
      if (done) { g.strokeStyle = '#1e8a5b'; g.lineWidth = 8; g.beginPath(); g.moveTo(x + 5, y - 12); g.lineTo(x + 14, y - 2); g.lineTo(x + 32, y - 32); g.stroke(); }
      g.fillStyle = done ? '#66757a' : '#1d282d'; g.font = `${now ? 700 : 400} 38px ${FONT}`;
      g.fillText(fit(g, it.text, two ? 580 : 1230), x + 52, y + 4);
    });
  }
  t.needsUpdate = true;
}

export function drawWall({ g, t }, lines) {
  g.fillStyle = '#0f2738'; g.fillRect(0, 0, 1200, 480);
  g.fillStyle = '#8fd0ff'; g.font = `700 54px ${FONT}`; g.fillText(lines.length ? 'On the web now' : 'Nobody is browsing', 50, 92);
  g.fillStyle = '#ffffff'; g.font = `400 46px ${FONT}`;
  lines.slice(0, 5).forEach((l, i) => g.fillText(fit(g, l, 1100), 50, 180 + i * 66));
  t.needsUpdate = true;
}
