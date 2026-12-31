// Furniture, walls, windows and everything outside them, for the realistic levels.
// Real-world sizes in metres. Repeated furniture is instanced; small desk items share one mesh.
import * as T from './vendor/three.module.js';
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js';
import { ParametricGeometry } from './vendor/ParametricGeometry.js';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';

const PI = Math.PI, MAX_DESKS = 16;
const bevel = (w, h, d, r = 0.008, s = 2) => new RoundedBoxGeometry(w, h, d, s, Math.min(r, w / 2.02, h / 2.02, d / 2.02));
const at = (g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => g.applyMatrix4(new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(1, 1, 1)));
const cyl = (a, b, h, n = 24) => new T.CylinderGeometry(a, b, h, n);
const tube = (pts, r = 0.003, n = 24) => new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p))), n, r, 6);
const random = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// Collects shapes by material, then joins each group into one mesh.
class Parts {
  constructor(kit) { this.kit = kit; this.by = new Map(); }
  add(material, geometry, color) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry; g.clearGroups();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (material.vertexColors) { const c = new T.Color(color ?? 0xffffff), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3); g.setAttribute('color', new T.BufferAttribute(a, 3)); }
    if (!this.by.has(material)) this.by.set(material, []);
    this.by.get(material).push(g); return this;
  }
  joined() { return [...this.by].map(([m, l]) => { const g = mergeGeometries(l); return [m, m.userData.world ? this.kit.metres(g) : g]; }); }
  meshes(scene) { return this.joined().map(([m, g]) => { const o = new T.Mesh(g, m); o.castShadow = !m.transparent; o.receiveShadow = true; scene.add(o); return o; }); }
  instances(scene, n) { return this.joined().map(([m, g]) => { const o = new T.InstancedMesh(g, m, n); o.castShadow = o.receiveShadow = true; o.count = 0; o.frustumCulled = false; scene.add(o); return o; }); }
}

export class Interior {
  constructor(kit, scene) {
    this.kit = kit; this.scene = scene; const a = kit.assets, P = o => kit.physical(o), world = m => { m.userData.world = true; return m; };
    const scan = (s, n = 1) => ({ map: s.color, normalMap: s.normal, roughnessMap: s.arm, aoMap: s.arm, roughness: 1, normalScale: new T.Vector2(n, n) });
    const M = this.m = {
      oak: kit.screenGlow(world(P({ ...scan(a.oak, 0.7), color: 0xf3e6d2, roughness: 0.72}))),
      steel: P({ color: 0x1b1d1f, roughness: 0.42, metalness: 0.75 }),
      brushed: P({ color: 0xb9bcbd, roughness: 0.32, metalness: 1 }),
      fabric: world(P({ normalMap: a.carpet.normal, roughness: 0.95, color: 0xcfc8bb, normalScale: new T.Vector2(0.7, 0.7) })),
      seat: world(P({ normalMap: a.carpet.normal, roughness: 0.9, color: 0x3b4146, normalScale: new T.Vector2(0.5, 0.5) })),
      mesh: P({ color: 0x24282b, roughness: 0.8, side: T.DoubleSide, transparent: true, opacity: 0.9 }),
      plastic: P({ color: 0x202224, roughness: 0.5 }),
      small: P({ vertexColors: true, roughness: 0.48 }),
      cloth: P({ vertexColors: true, roughness: 0.92, normalMap: a.carpet.normal }),
      plaster: world(P({ normalMap: a.plaster.normal, roughnessMap: a.plaster.arm, aoMap: a.plaster.arm, color: 0xe9e4da, roughness: 0.95, normalScale: new T.Vector2(0.55, 0.55) })),
      accent: world(P({ normalMap: a.plaster.normal, roughnessMap: a.plaster.arm, aoMap: a.plaster.arm, color: 0x52696a, roughness: 0.92, normalScale: new T.Vector2(0.6, 0.6) })),
      trim: P({ color: 0xf1eee8, roughness: 0.4 }),
      bronze: P({ color: 0x2b2622, roughness: 0.38, metalness: 0.8 }),
      glass: P({ color: 0xdfeeee, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.1, envMapIntensity: 1.6, depthWrite: false, side: T.DoubleSide }),
      tile: world(P({ color: 0xf2f0ea, roughness: 0.95, normalMap: a.plaster.normal, normalScale: new T.Vector2(0.3, 0.3) })),
    };
    M.accent.name = 'wall';
  }

  // ---------- walls, windows, ceiling ----------

  shell(W, D) {
    const M = this.m, p = new Parts(this.kit), H = 3.6;
    const wall = (len, holes, mat, place) => {
      const s = new T.Shape([[-len / 2, 0], [len / 2, 0], [len / 2, H], [-len / 2, H]].map(v => new T.Vector2(...v)));
      for (const [c, w, y0, y1] of holes) s.holes.push(new T.Path([[c - w / 2, y0], [c - w / 2, y1], [c + w / 2, y1], [c + w / 2, y0]].map(v => new T.Vector2(...v))));
      p.add(mat, place(new T.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: false })));
      for (const [c, w, y0, y1] of holes) {
        const h = y1 - y0, m = (y0 + y1) / 2;
        for (const [x, y, fw, fh] of [[c, y0 + 0.03, w, 0.06], [c, y1 - 0.03, w, 0.06], [c - w / 2 + 0.03, m, 0.06, h], [c + w / 2 - 0.03, m, 0.06, h], [c - w / 6, m, 0.04, h], [c + w / 6, m, 0.04, h], [c, y0 + h * 0.72, w, 0.035]]) p.add(M.bronze, place(at(bevel(fw, fh, 0.09), x, y, 0.12)));
        p.add(M.trim, place(at(bevel(w + 0.16, 0.04, 0.24, 0.012), c, y0 - 0.02, 0.36)));                                    // sill
        p.add(M.glass, place(at(new T.PlaneGeometry(w - 0.08, h - 0.08), c, m, 0.13)));
      }
    };
    wall(W + 0.6, [[6, 2.6, 0.9, 3.05]], M.accent, g => at(g, 0, 0, -D / 2 - 0.3));
    wall(D + 0.3, [[-6, 3, 0.55, 3.15], [-9.6, 3, 0.55, 3.15], [7, 3, 0.55, 3.15]], M.plaster, g => at(g, -W / 2 - 0.3, 0, 0, 0, PI / 2));
    // glass front and side, with slim posts
    // (hidden while you look in from that side, like a cutaway drawing)
    const south = new Parts(this.kit), east = new Parts(this.kit);
    for (let x = -W / 2; x <= W / 2 + 0.01; x += 3) south.add(M.bronze, at(bevel(0.06, H, 0.1), x, H / 2, D / 2 + 0.2));
    for (let z = -D / 2 + 3; z < D / 2; z += 3) east.add(M.bronze, at(bevel(0.1, H, 0.06), W / 2 + 0.2, H / 2, z));
    for (const y of [0.05, H - 0.04]) { south.add(M.bronze, at(bevel(W + 0.5, 0.08, 0.12), 0, y, D / 2 + 0.2)); east.add(M.bronze, at(bevel(0.12, 0.08, D + 0.4), W / 2 + 0.2, y, 0)); }
    south.add(M.glass, at(new T.PlaneGeometry(W, H), 0, H / 2, D / 2 + 0.2)); east.add(M.glass, at(new T.PlaneGeometry(D, H), W / 2 + 0.2, H / 2, 0, 0, PI / 2));
    // entrance: frame, handles and a mat
    for (const x of [8.7, 10.5]) south.add(M.bronze, at(bevel(0.12, 2.5, 0.18), x, 1.25, D / 2 + 0.2));
    south.add(M.bronze, at(bevel(1.92, 0.12, 0.18), 9.6, 2.5, D / 2 + 0.2));
    for (const x of [9.5, 9.7]) south.add(M.brushed, at(cyl(0.015, 0.015, 0.7, 12), x, 1.1, D / 2 + 0.12));
    // skirting boards along the solid walls
    p.add(M.trim, at(bevel(W, 0.12, 0.025, 0.006), 0, 0.06, -D / 2 + 0.012)).add(M.trim, at(bevel(0.025, 0.12, D, 0.006), -W / 2 + 0.012, 0.06, 0));
    p.meshes(this.scene); this.cut = [[south.meshes(this.scene), c => c.z < D / 2 + 0.2], [east.meshes(this.scene), c => c.x < W / 2 + 0.2]];
    for (const [list] of this.cut) for (const o of list) o.userData.keep = true;
    // the ceiling faces down only, so from above you look straight into the room
    const c = new T.Mesh(this.kit.metres(new T.PlaneGeometry(W, D).rotateX(PI / 2).toNonIndexed()), M.tile); c.position.y = H; c.receiveShadow = false; this.scene.add(c);
    const g = new Parts(this.kit), beam = (w, d, x, z) => { const q = new T.PlaneGeometry(w, d).rotateX(PI / 2); g.add(M.trim, at(q, x, H - 0.012, z)); };
    for (let x = -W / 2 + 2; x < W / 2; x += 2) beam(0.025, D, x, 0); for (let z = -D / 2 + 2; z < D / 2; z += 2) beam(W, 0.025, 0, z);
    for (const o of g.meshes(this.scene)) o.castShadow = false;
  }

  view(camera) { for (const [list, inside] of this.cut) { const v = inside(camera.position) && camera.position.y < 3.6; for (const o of list) o.visible = v; } }

  // ---------- desks and chairs ----------

  desks() {
    const M = this.m, d = new Parts(this.kit), c = new Parts(this.kit);
    d.add(M.oak, at(bevel(1, 0.036, 2, 0.01), 0, 0.722, 0));
    for (const z of [-0.86, 0.86]) { for (const x of [-0.42, 0.42]) d.add(M.steel, at(bevel(0.045, 0.7, 0.045), x, 0.352, z)); d.add(M.steel, at(bevel(0.885, 0.04, 0.045), 0, 0.684, z)).add(M.steel, at(bevel(0.885, 0.03, 0.045), 0, 0.03, z)); }
    d.add(M.steel, at(bevel(0.03, 0.05, 1.7), -0.36, 0.67, 0)).add(M.steel, at(bevel(0.16, 0.05, 1), -0.32, 0.6, 0));
    // 34 inch monitor on a stand
    d.add(M.plastic, at(bevel(0.028, 0.44, 0.92, 0.01), -0.255, 1.2, 0)).add(M.plastic, at(bevel(0.05, 0.2, 0.34, 0.02), -0.285, 1.2, 0));
    d.add(M.brushed, at(bevel(0.03, 0.34, 0.06), -0.3, 0.92, 0)).add(M.brushed, at(bevel(0.2, 0.012, 0.3, 0.005), -0.28, 0.746, 0));
    // task chair: five feet, gas lift, padded seat, curved mesh back, armrests
    for (let i = 0; i < 5; i++) { const a = i / 5 * PI * 2; c.add(M.brushed, at(bevel(0.3, 0.028, 0.045, 0.01), Math.cos(a) * 0.15, 0.085, -Math.sin(a) * 0.15, 0, a, 0)).add(M.plastic, at(cyl(0.03, 0.03, 0.045, 16), Math.cos(a) * 0.29, 0.03, -Math.sin(a) * 0.29, PI / 2, a, 0)); }
    c.add(M.brushed, at(cyl(0.024, 0.024, 0.3), 0, 0.23, 0)).add(M.plastic, at(cyl(0.04, 0.05, 0.12), 0, 0.14, 0)).add(M.plastic, at(bevel(0.3, 0.04, 0.24, 0.015), 0, 0.385, 0));
    c.add(M.seat, at(bevel(0.5, 0.085, 0.5, 0.04, 6), 0, 0.438, 0));
    const curve = (u, v, o) => { const s = (u - 0.5) * 2, h = v; o.set(0.25 + h * h * 0.09 - s * s * 0.055 - Math.sin(h * PI) * 0.028, 0.56 + h * 0.55, s * (0.235 - h * h * 0.035)); };
    c.add(M.mesh, new ParametricGeometry(curve, 10, 12));
    const rim = []; for (let i = 0; i <= 40; i++) { const t = i / 40 * 4, o = new T.Vector3(), k = Math.min(3, Math.floor(t)), f = t - k; [() => curve(f, 0, o), () => curve(1, f, o), () => curve(1 - f, 1, o), () => curve(0, 1 - f, o)][k](); rim.push(o.toArray()); }
    c.add(M.plastic, tube(rim, 0.011, 44)).add(M.plastic, tube([[0.05, 0.38, 0], [0.24, 0.42, 0], [0.265, 0.6, 0], [0.255, 0.8, 0]], 0.017, 20));
    for (const z of [-0.29, 0.29]) c.add(M.plastic, tube([[0.02, 0.4, z * 0.8], [0.02, 0.43, z], [0.03, 0.64, z]], 0.013, 16)).add(M.seat, at(bevel(0.25, 0.026, 0.075, 0.012), -0.01, 0.655, z));
    this.deskSets = d.instances(this.scene, MAX_DESKS); this.chairSets = c.instances(this.scene, MAX_DESKS);
  }
  placeDesk(x, z, seatX, i) {
    if (!this.deskSets) this.desks();
    const m = new T.Matrix4().makeTranslation(x, 0, z), r = random(i * 31 + 7), k = this.deskSets[0].count;
    for (const o of this.deskSets) { o.setMatrixAt(k, m); o.count = k + 1; o.instanceMatrix.needsUpdate = true; }
    m.makeRotationY((r() - 0.5) * 0.3).setPosition(seatX, 0, z);
    for (const o of this.chairSets) { o.setMatrixAt(k, m); o.count = k + 1; o.instanceMatrix.needsUpdate = true; }
    this.clutter(x, z, i, r);
  }

  // Keyboard, mouse, notebook, mug, headphones, phone, papers, cables: different on every desk.
  clutter(x, z, i, r) {
    const p = this.bits ||= new Parts(this.kit), S = this.m.small, C = this.m.cloth, Y = 0.741, put = (g, a, y, b, ry = 0) => at(g, x + a, Y + y, z + b, 0, ry, 0);
    const dark = 0x26282b, pale = 0xe4e2dc, paint = [0x37586b, 0x8a4b3c, 0x5d6f4d, 0xb58a45, 0x6d5a78][i % 5];
    const keys = i % 3 ? dark : pale; p.add(S, put(bevel(0.135, 0.016, 0.44, 0.005), 0.3, 0.008, 0), i % 3 ? 0x3a3d41 : 0xc9c9c6);
    for (let a = 0; a < 5; a++) for (let b = 0; b < 15; b++) if (a < 4 || b < 4 || b > 9) p.add(S, put(new T.BoxGeometry(0.0205, 0.007, 0.0235), 0.247 + a * 0.0255, 0.0195, -0.196 + b * 0.028), keys);
    p.add(S, put(new T.BoxGeometry(0.0205, 0.007, 0.16), 0.349, 0.0195, -0.014), keys);
    p.add(C, put(bevel(0.24, 0.003, 0.22, 0.0014, 1), 0.31, 0.0015, -0.4), 0x2f3336).add(S, put(new T.SphereGeometry(0.032, 18, 12).scale(1.7, 0.62, 1), 0.3, 0.018, -0.4), keys);
    const nz = 0.42 + r() * 0.2, turn = (r() - 0.5) * 0.5;
    p.add(C, put(bevel(0.21, 0.014, 0.15, 0.004), 0.24, 0.007, nz, turn), paint).add(S, put(cyl(0.0045, 0.0045, 0.14, 10).rotateZ(PI / 2), 0.24, 0.019, nz + 0.02, turn + 0.5), dark);
    if (i % 2) for (let k = 0; k < 4; k++) p.add(S, put(new T.BoxGeometry(0.21, 0.0012, 0.297), -0.05 + r() * 0.02, 0.001 + k * 0.0014, 0.68, (r() - 0.5) * 0.25), 0xf4f2ec);
    if (i % 3 === 0) p.add(S, put(new T.TorusGeometry(0.075, 0.009, 10, 30, PI).rotateX(PI / 2), 0.02, 0.03, -0.66), dark).add(C, put(cyl(0.036, 0.036, 0.03).rotateX(PI / 2), 0.02, 0.036, -0.735), 0x1f2123).add(C, put(cyl(0.036, 0.036, 0.03).rotateX(PI / 2), 0.02, 0.036, -0.585).translate(0, 0, 0), 0x1f2123);
    if (i % 3 === 1) p.add(S, put(bevel(0.15, 0.009, 0.074, 0.004), 0.15, 0.005, -0.62, 0.3), 0x111315);
    if (i % 3 === 2) for (let k = 0; k < 3; k++) p.add(C, put(bevel(0.23, 0.026, 0.16, 0.004), -0.1, 0.013 + k * 0.027, -0.72, k * 0.12), [0x8a4b3c, 0xd9cfb8, 0x37586b][k]);
    const mx = 0.05, mz = 0.33, mug = [0xf0ede6, 0x4c6470, 0xc27a50][i % 3], L = (a, b) => new T.Vector2(a, b);
    p.add(S, put(new T.LatheGeometry([L(0, 0), L(0.036, 0), L(0.041, 0.006), L(0.042, 0.095), L(0.038, 0.096), L(0.036, 0.012), L(0, 0.01)], 24), mx, 0, mz), mug).add(S, put(new T.TorusGeometry(0.025, 0.0055, 8, 18, PI).rotateZ(-PI / 2), mx + 0.041, 0.05, mz), mug).add(S, put(cyl(0.037, 0.037, 0.002), mx, 0.075, mz), 0x2a1509);
    p.add(S, at(tube([[-0.29, 0.93, 0.03], [-0.36, 0.8, 0.06], [-0.4, 0.735, 0.1], [-0.52, 0.66, 0.12], [-0.4, 0.62, 0.2]], 0.0035, 20), x, 0, z), dark).add(S, at(tube([[0.23, 0.75, 0.1], [0.05, 0.745, 0.16], [-0.2, 0.745, 0.09], [-0.5, 0.742, 0.17], [-0.52, 0.66, 0.2], [-0.4, 0.62, 0.3]], 0.0025, 30), x, 0, z), dark);
  }
  finishDesks() { if (this.bits) { for (const o of this.bits.meshes(this.scene)) o.castShadow = o.material !== this.m.small ? true : this.kit.cinema; this.bits = null; } }

  // ---------- break area ----------

  sofa(x, z, len, turn) {
    const M = this.m, p = new Parts(this.kit), put = (m, g, color) => p.add(m, g.applyMatrix4(new T.Matrix4().makeRotationY(turn).setPosition(x, 0, z)), color), n = Math.round(len / 1.6), w = len / n, r = random(Math.round(x * 7 + z * 3) & 1023 | 1);
    put(M.fabric, at(bevel(len, 0.2, 0.98, 0.04, 4), 0, 0.2, 0)); put(M.fabric, at(bevel(len, 0.5, 0.2, 0.07, 5), 0, 0.52, -0.42, -0.06));
    for (const s of [-1, 1]) put(M.fabric, at(bevel(0.18, 0.44, 1, 0.07, 5), s * (len / 2 + 0.02), 0.36, 0));
    for (let i = 0; i < n; i++) {
      const cx = -len / 2 + w * (i + 0.5);
      put(M.fabric, at(bevel(w - 0.025, 0.17, 0.8, 0.055, 4), cx, 0.385, 0.08)); put(M.fabric, at(bevel(w - 0.05, 0.42, 0.18, 0.08, 4), cx, 0.66, -0.27, -0.2));
      for (const y of [0.315, 0.455]) { const a = w / 2 - 0.035, b = 0.375, o = []; for (let k = 0; k <= 32; k++) { const t = k / 32 * PI * 2, c = Math.cos(t), s = Math.sin(t), e = 0.18; o.push([cx + Math.sign(c) * Math.abs(c) ** e * a, y, 0.08 + Math.sign(s) * Math.abs(s) ** e * b]); } put(M.fabric, tube(o, 0.0055, 44)); }     // piped seams
    }
    for (const [cx, color] of [[-len / 2 + 0.32, 0x9a5b45], [len / 2 - 0.32, 0x4f6a6c], [len / 2 - 0.62, 0xc9a262]]) {
      const g = new T.SphereGeometry(1, 20, 14), q = g.attributes.position; for (let i = 0; i < q.count; i++) { const f = v => Math.sign(v) * Math.abs(v) ** 0.45; q.setXYZ(i, f(q.getX(i)) * 0.21, f(q.getY(i)) * 0.21, q.getZ(i) * 0.085 * (1 - 0.5 * Math.max(Math.abs(q.getX(i)), Math.abs(q.getY(i))) ** 4)); }
      g.computeVertexNormals(); put(M.cloth, at(g, cx, 0.68, -0.11, -0.32, 0, (r() - 0.5) * 0.4), color);
    }
    for (const a of [-1, 1]) for (const b of [-1, 1]) put(M.steel, at(cyl(0.018, 0.014, 0.1, 14), a * (len / 2 - 0.15), 0.05, b * 0.38));
    p.meshes(this.scene);
  }
  table(x, z) {
    const M = this.m, p = new Parts(this.kit);
    p.add(M.oak, at(new T.CylinderGeometry(0.95, 0.95, 0.04, 72), x, 0.4, z)).add(M.steel, at(new T.TorusGeometry(0.62, 0.014, 10, 60).rotateX(PI / 2), x, 0.03, z));
    for (let i = 0; i < 4; i++) { const a = i / 4 * PI * 2 + 0.5; p.add(M.steel, at(cyl(0.013, 0.013, 0.37, 12), x + Math.cos(a) * 0.62, 0.2, z + Math.sin(a) * 0.62)); }
    for (const [a, b, r, c] of [[0.42, -0.3, 0.4, 0x33505c], [0.44, -0.28, 0.2, 0xe8e2d4]]) p.add(M.small, at(new T.BoxGeometry(0.29, 0.008, 0.21), x + a, 0.424 + (c === 0xe8e2d4 ? 0.008 : 0), z + b, 0, r), c);
    const L = (a, b) => new T.Vector2(a, b); p.add(M.small, at(new T.LatheGeometry([L(0, 0), L(0.042, 0), L(0.05, 0.008), L(0.052, 0.11), L(0.047, 0.112), L(0.044, 0.014), L(0, 0.012)], 26), x, 0.42, z), 0xf0ede6).add(M.small, at(cyl(0.046, 0.046, 0.002), x, 0.508, z), 0x2a1509);
    p.meshes(this.scene);
  }

  // ---------- outside: a city seen from a high floor ----------

  city() {
    const k = this.kit, night = this.night = { value: 0 }, r = random(4242), n = k.cinema ? 620 : 380, m = new T.Matrix4(), G = -96;
    const sky = `vec3 skyAt(vec3 d, float night){ float h = clamp(d.y, 0., 1.); vec3 day = mix(vec3(.80, .84, .86), vec3(.30, .48, .72), pow(h, .55)); float s = max(0., dot(d, normalize(vec3(-.8, .42, .25)))); day += vec3(1., .78, .5) * (pow(s, 6.) * .28 + pow(s, 400.) * 6.);
      vec3 dark = mix(vec3(.10, .085, .10), vec3(.008, .013, .032), pow(h, .4)); return mix(day, dark, night); }`;
    const dome = new T.Mesh(new T.SphereGeometry(760, 32, 20), new T.ShaderMaterial({ side: T.BackSide, depthWrite: false, uniforms: { night }, vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec3 d; uniform float night; ${sky} float h(vec3 p){ return fract(sin(dot(p, vec3(12.9, 78.2, 37.7))) * 43758.5); }
        void main(){ vec3 q = normalize(d); vec3 c = skyAt(q, night); vec3 g = floor(q * 190.); c += night * step(.9975, h(g)) * smoothstep(.12, .5, q.y) * .5; gl_FragColor = vec4(c, 1.); }` }));
    dome.renderOrder = -2; dome.frustumCulled = false; this.scene.add(dome);
    const box = new T.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), tower = this.tower = new T.InstancedMesh(box, new T.ShaderMaterial({ uniforms: { night },
      vertexShader: `varying vec3 wp, wn; varying float id; void main(){ vec4 p = instanceMatrix * vec4(position, 1.); wp = (modelMatrix * p).xyz; wn = normalize(mat3(instanceMatrix) * (normal / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz)))); id = fract(instanceMatrix[3].x * .137 + instanceMatrix[3].z * .071); gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.); }`,
      fragmentShader: `varying vec3 wp, wn; varying float id; uniform float night; ${sky} float h2(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1)) + id * 17.) * 43758.5); }
        void main(){ vec3 N = normalize(wn), V = normalize(wp - cameraPosition); float side = step(abs(N.y), .5); vec2 u = vec2(dot(wp, vec3(-N.z, 0., N.x)), wp.y); vec2 size = vec2(1.5 + floor(id * 3.) * .75, 3.4), c = floor(u / size), f = fract(u / size);
          float px = max(fwidth(u.x / size.x), fwidth(u.y / size.y)), far = smoothstep(.35, 1.1, px), gx = mix(.03, .14, step(.5, fract(id * 5.))), gy = mix(.1, .3, step(.45, fract(id * 11.))), pane = smoothstep(gx, gx + px, f.x) * smoothstep(gx, gx + px, 1. - f.x) * smoothstep(gy, gy + px, f.y) * smoothstep(.03, .03 + px, 1. - f.y); pane = mix(pane, (1. - gx * 2.) * (1. - gy), far) * side;
          vec3 base = mix(mix(vec3(.30, .29, .28), vec3(.40, .34, .28), id), vec3(.17, .20, .22), step(.5, fract(id * 7.))); float sun = max(0., dot(N, normalize(vec3(-.8, .75, .25))));
          vec3 day = base * (.42 + sun * .85); vec3 mirror = skyAt(reflect(V, N), 0.) * (.16 + .5 * pow(1. - abs(dot(V, N)), 3.)); day = mix(day, mirror * mix(vec3(.62, .8, .9), vec3(.95, .95, .9), id) * (.8 + .4 * h2(c)), pane * .92); day = mix(day * 1.15, day, side); day *= mix(.72, 1., smoothstep(-96., -20., wp.y));
          float on = step(.74 - .16 * fract(id * 3.), h2(c)); vec3 lamp = mix(vec3(1., .66, .34), vec3(.8, .9, 1.), step(.72, h2(c + 9.))); vec3 dark = base * .018 + pane * mix(on, .3, far) * lamp * (.1 + h2(c + 3.) * .42) * mix(.55, 1.15, smoothstep(.1, .95, f.y)) * mix(1., step(h2(c + 5.) * .7, f.y) * .6 + .4, step(.5, h2(c + 7.)));
          vec3 col = mix(day, dark, night); float d = distance(wp, cameraPosition); vec3 haze = skyAt(normalize(vec3(V.x, .02, V.z)), night); col = mix(col, haze, (1. - exp(-max(0., d - 90.) * .0021)) * mix(.9, .75, night)); gl_FragColor = vec4(col, 1.); }` }), n + 1);
    let i = 0; while (i < n) {
      const a = r() * PI * 2, d = 62 + r() ** 0.75 * 430, x = Math.round(Math.cos(a) * d / 34) * 34 + (r() - 0.5) * 7, z = Math.round(Math.sin(a) * d / 34) * 34 + (r() - 0.5) * 7; if (Math.hypot(x, z) < 52) continue;
      const near = Math.hypot(x, z) < 130, h = near ? 30 + r() * 66 : 38 + r() ** 2.2 * 190; m.makeScale(15 + r() * 13, h, 15 + r() * 13).setPosition(x, G, z); tower.setMatrixAt(i++, m);
    }
    m.makeScale(37.4, 95.1, 25.4).setPosition(0, G, 0); tower.setMatrixAt(n, m); tower.frustumCulled = false; this.scene.add(tower);
    const ground = new T.Mesh(new T.CircleGeometry(740, 48).rotateX(-PI / 2), new T.ShaderMaterial({ uniforms: { night }, vertexShader: 'varying vec3 w; void main(){ w = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }',
      fragmentShader: `varying vec3 w; uniform float night; ${sky} void main(){ vec2 s = abs(fract(w.xz / 34. + .5) - .5) * 34.; float road = 1. - smoothstep(3.4, 4.2, 17. - max(s.x, s.y)); road = max(road, 0.); vec2 q = fract(w.xz / 34.); float edge = min(min(q.x, 1. - q.x), min(q.y, 1. - q.y)) * 34.; float r = 1. - smoothstep(4., 4.6, edge);
        vec3 day = mix(vec3(.36, .37, .33), vec3(.24, .245, .25), r); vec3 dark = vec3(.012) + r * vec3(.9, .5, .2) * .11; float d = distance(w, cameraPosition); vec3 V = normalize(w - cameraPosition); gl_FragColor = vec4(mix(mix(day, dark, night), skyAt(normalize(vec3(V.x, .02, V.z)), night), (1. - exp(-max(0., d - 90.) * .0021)) * .9), 1.); }` }));
    ground.position.y = G + 0.2; this.scene.add(ground);
  }
}
