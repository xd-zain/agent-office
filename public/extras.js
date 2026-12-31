// Living details for the realistic levels: cloth, wind, falling leaves, sculpture, decals.
import * as T from './vendor/three.module.js';
import { LoftGeometry } from './vendor/LoftGeometry.js';
import { DecalGeometry } from './vendor/DecalGeometry.js';
import { ParametricGeometry } from './vendor/ParametricGeometry.js';
import { canvasTexture } from './office.js';
import { RoomLight, kelvin } from './light.js';

const WIND = { x: 0.62, z: -0.2 };                    // air coming in through the west windows
const unseen = new T.MeshBasicMaterial({ visible: false });

// Bumpy grey picture used as a bump map (height only, no scan needed).
function grain(size, cells, line) {
  const t = canvasTexture(size, size), g = t.g; let s = 5; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.fillStyle = '#777'; g.fillRect(0, 0, size, size);
  for (let i = 0; i < cells; i++) { g.fillStyle = `rgba(${r() > 0.5 ? '255,255,255' : '0,0,0'},.16)`; g.beginPath(); g.ellipse(r() * size, r() * size, 3 + r() * line, 3 + r() * line, 0, 0, 7); g.fill(); }
  t.t.colorSpace = T.NoColorSpace; t.t.wrapS = t.t.wrapT = T.RepeatWrapping; return t.t;
}

// A sheet of points joined by threads (Verlet integration), pinned along its top edge.
class Cloth {
  constructor(at, w, h, nx, ny, material, gather = 1) {
    Object.assign(this, { nx, ny, at }); this.p = []; this.old = []; this.links = []; this.rest = 0;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const v = [at.x + Math.sin(i * 1.9) * 0.05 * (gather < 1 ? 1.6 : 0.3), at.y - j / ny * h, at.z + (i / nx - 0.5) * w * gather];
      this.p.push(v); this.old.push([...v]);
      const k = j * (nx + 1) + i;
      if (i) this.links.push([k, k - 1, w / nx * (gather < 1 ? gather * 1.12 : 1)]);
      if (j) this.links.push([k, k - nx - 1, h / ny]);
      if (i && j) { const d = Math.hypot(w / nx * gather, h / ny); this.links.push([k, k - nx - 2, d], [k - 1, k - nx - 1, d]); }
    }
    const g = this.g = new T.PlaneGeometry(1, 1, nx, ny); this.mesh = new T.Mesh(g, material);
    this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.kick = 0;
  }
  poke(point) { for (const [i, v] of this.p.entries()) { const d = Math.hypot(v[1] - point.y, v[2] - point.z); if (d < 0.7) this.old[i][0] -= 0.09 * (1 - d / 0.7); } }
  step(t, wind) {
    const h = 1 / 30, top = this.nx + 1;
    for (let i = top; i < this.p.length; i++) {
      const v = this.p[i], o = this.old[i], gust = wind * (0.55 + 0.45 * Math.sin(t * 1.3 + v[2] * 2 + v[1])) * (0.7 + 0.3 * Math.sin(t * 4.1 + i));
      for (let a = 0; a < 3; a++) { const n = v[a] + (v[a] - o[a]) * 0.97 + (a === 0 ? gust * 2.4 : a === 1 ? -7 : Math.sin(t * 2 + i) * 0.25) * h * h; o[a] = v[a]; v[a] = n; }
    }
    for (let k = 0; k < 3; k++) for (const [a, b, len] of this.links) {
      const p = this.p[a], q = this.p[b], dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2], d = Math.hypot(dx, dy, dz) || 1, f = (d - len) / d, fa = a < top ? 0 : b < top ? 1 : 0.5, fb = b < top ? 0 : a < top ? 1 : 0.5;
      p[0] += dx * f * fa; p[1] += dy * f * fa; p[2] += dz * f * fa; q[0] -= dx * f * fb; q[1] -= dy * f * fb; q[2] -= dz * f * fb;
    }
    for (const v of this.p) if (v[0] < -17.9) v[0] = -17.9;          // the wall
  }
  draw() { const a = this.g.attributes.position; this.p.forEach((v, i) => a.setXYZ(i, ...v)); a.needsUpdate = true; this.g.computeVertexNormals(); }
}

export class Extras {
  constructor(kit, scene, nav, live, camera) {
    kit.room = new RoomLight(kit, scene);
    Object.assign(this, { kit, scene, live, camera, clock: 0, left: 0, gust: 0, lobes: 0, targets: [] });
    const bump = grain(256, 900, 9); bump.repeat.set(3, 3);
    const add = (g, m, x, y, z, cast = true) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; scene.add(o); return o; };

    // Lofted shapes: a skin pulled over cross-sections that twist from square to star.
    const loft = (h, n, radius, twist, star) => new LoftGeometry(Array.from({ length: n + 1 }, (_, i) => {
      const v = i / n; return Array.from({ length: 48 }, (_, j) => { const a = j / 48 * Math.PI * 2, r = radius(v) * (1 + star(v) * Math.cos(a * 5)); return new T.Vector3(Math.sin(a + v * twist) * r, v * h, Math.cos(a + v * twist) * r); });
    }), { capStart: true });
    const glaze = c => kit.physical({ color: c, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08, bumpMap: bump, bumpScale: 2.5, side: T.DoubleSide });
    add(loft(1.15, 40, v => 0.16 + 0.2 * Math.sin(v * 2.6 + 0.25), 1.5, v => 0.13 * v), glaze(0xd98a3d), -4.9, 0, -11.3); nav.block(-4.9, -11.3, 0.6, 0.6);
    add(loft(0.7, 30, v => 0.12 + 0.15 * Math.sin(v * 2.5 + 0.4), -1.1, v => 0.1 * v), glaze(0x3b7f8c), 5.9, 0, -11.45);
    this.shade = kit.physical({ color: 0xfff0d6, roughness: 0.8, emissive: kelvin(3000, 4400), emissiveIntensity: 0.1, side: T.DoubleSide });
    add(loft(0.55, 24, v => 0.42 - 0.2 * v, 0.9, () => 0.07), this.shade, -6.2, 1.55, 10.9);
    const dark = kit.physical({ color: 0x23282b, roughness: 0.3, metalness: 0.8 });
    add(new T.CylinderGeometry(0.025, 0.025, 1.7, 10), dark, -6.2, 0.85, 10.9); add(new T.CylinderGeometry(0.24, 0.27, 0.05, 28), dark, -6.2, 0.03, 10.9); nav.block(-6.2, 10.9, 0.5, 0.5);

    // Parametric sculpture in polished metal. Its number of petals is the number of people at work.
    this.chrome = kit.physical({ color: 0xf2e3c6, roughness: 0.05, metalness: 1, side: T.DoubleSide, envMapIntensity: 1.3 });
    add(new T.CylinderGeometry(0.42, 0.48, 0.55, 40), kit.physical({ color: 0x23282b, roughness: 0.5, bumpMap: bump, bumpScale: 1.5 }), 10.9, 0.275, -4.4); nav.block(10.9, -4.4, 1, 1);
    this.art = add(new T.BufferGeometry(), this.chrome, 10.9, 1.3, -4.4);
    kit.shiny?.push(this.chrome); this.sculpt(3);

    this.globe(live.globe);

    // Decals projected onto the brick and the floor boards.
    let wall, boards; scene.traverse(o => { if (o.isMesh && o.material.name === 'wall') wall = o; if (o.isMesh && o.material.name === 'floor') boards = o; });
    const decal = (on, w, h, pos, rot, size, paint, rough) => {
      const t = canvasTexture(w, h); paint(t.g); t.t.needsUpdate = true; on.updateMatrixWorld();
      const m = kit.physical({ map: t.t, transparent: true, depthWrite: false, roughness: rough, polygonOffset: true, polygonOffsetFactor: -4 });
      add(new DecalGeometry(on, new T.Vector3(...pos), new T.Euler(...rot), new T.Vector3(...size)), m, 0, 0, 0, false);
    };
    const type = (g, s, px, x, y, c) => { g.fillStyle = c; g.font = `700 ${px}px Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif`; g.fillText(s, x, y); };
    decal(wall, 512, 256, [-5.6, 2.6, -12], [0, 0, 0], [2.5, 1.25, 0.6], g => {
      type(g, 'AGENT', 120, 20, 110, '#f4efe0'); type(g, 'OFFICE', 120, 20, 222, '#f2bb3b');
      g.globalCompositeOperation = 'destination-out'; let s = 3; for (let i = 0; i < 500; i++) { s = (s * 16807) % 2147483647; g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(s % 512, (s >> 9) % 256, 1 + s % 5, 1 + s % 3); }   // worn paint
    }, 0.8);
    decal(boards, 256, 256, [2.6, 0.02, 7.2], [-Math.PI / 2, 0, 0], [1.3, 1.3, 0.4], g => {
      g.strokeStyle = '#f2bb3b'; g.lineWidth = 22; g.lineCap = g.lineJoin = 'round'; g.beginPath(); g.moveTo(128, 30); g.lineTo(128, 220); g.moveTo(50, 145); g.lineTo(128, 222); g.lineTo(206, 145); g.stroke();
    }, 0.4);

    // Cloth: a banner, and a thin curtain at the library window.
    const flag = canvasTexture(256, 448), g = flag.g;
    g.fillStyle = '#b5443a'; g.fillRect(0, 0, 256, 448); g.fillStyle = '#f2bb3b'; g.fillRect(0, 0, 256, 34); g.fillRect(0, 414, 256, 34);
    g.fillStyle = '#f4efe0'; g.beginPath(); g.arc(128, 170, 40, 0, 7); g.fill(); g.beginPath(); g.arc(128, 310, 74, Math.PI, 0); g.fill();
    const cloth = kit.assets.cloth, weave = cloth.normal.clone(); weave.repeat.set(5, 9);
    this.cloths = [
      new Cloth(new T.Vector3(-17.62, 3.25, 3.4), 1.35, 2.35, 12, 18, kit.physical({ map: flag.t, normalMap: weave, roughness: 0.8, side: T.DoubleSide })),
      new Cloth(new T.Vector3(-17.7, 3.3, -8.1), 1.7, 3.0, 14, 16, kit.physical({ color: 0xf5efe2, transparent: true, opacity: 0.8, roughness: 0.9, side: T.DoubleSide }), 0.62),
    ];
    for (const c of this.cloths) { scene.add(c.mesh); c.mesh.userData.act = h => { c.poke(h.point); }; this.targets.push(c.mesh); }
    add(new T.CylinderGeometry(0.03, 0.03, 1.6, 10), dark, -17.62, 3.26, 3.4).rotation.x = Math.PI / 2;
    add(new T.CylinderGeometry(0.02, 0.02, 3.5, 10), dark, -17.7, 3.32, -7).rotation.x = Math.PI / 2;

    // Click targets: pond and plants.
    const water = new T.Mesh(new T.BoxGeometry(2.5, 0.05, 4.4), unseen); water.position.set(10.9, 0.27, 0); scene.add(water);
    water.userData.act = h => { kit.drops.push([(h.point.x - 9.65) / 2.5, 1 - (h.point.z + 2.2) / 4.4, 0.8]); }; this.targets.push(water);
    this.plants = live.plants;
    for (const [x, z, k] of live.plants) { const b = new T.Mesh(new T.BoxGeometry(1.2 * k, 1.8 * k, 1.2 * k), unseen); b.position.set(x, 0.9 * k, z); scene.add(b); b.userData.act = () => { for (let i = 0; i < 9; i++) this.shed(x, z, k); this.gust = 1; }; this.targets.push(b); }

    // Leaves: one instanced mesh; each has its own colour and size stored as an instance attribute.
    const n = this.count = kit.cinema ? 26 : 16, s = new T.Shape(); s.moveTo(0, -0.09); s.quadraticCurveTo(0.065, -0.01, 0, 0.1); s.quadraticCurveTo(-0.065, -0.01, 0, -0.09);
    const lg = new T.ShapeGeometry(s, 8), pos = lg.attributes.position, bend = new Float32Array(pos.count), size = new Float32Array(n);
    for (let i = 0; i < pos.count; i++) bend[i] = Math.abs(pos.getX(i)) * 9 + pos.getY(i) * pos.getY(i) * 22;       // custom vertex attribute: how far each point curls
    for (let i = 0; i < n; i++) size[i] = 0.8 + Math.random() * 0.8;
    lg.setAttribute('curl', new T.BufferAttribute(bend, 1)); lg.setAttribute('leafSize', new T.InstancedBufferAttribute(size, 1));
    const lm = kit.leafLitter(); this.leaves = new T.InstancedMesh(lg, lm, n); this.leaves.castShadow = true; this.leaves.userData.noBake = true; this.leaves.frustumCulled = false; scene.add(this.leaves);
    const c = new T.Color(); this.bits = Array.from({ length: n }, (_, i) => { this.leaves.setColorAt(i, c.setHSL(0.07 + Math.random() * 0.2, 0.6, 0.3 + Math.random() * 0.15)); const b = {}; this.reset(b, true); return b; });
  }

  // Globe with a full set of maps: shiny metal-tinted sea, rough raised land, city lights at night.
  globe(mesh) {
    const src = mesh.material.map.image, w = src.width, h = src.height, px = src.getContext('2d').getImageData(0, 0, w, h).data;
    const make = f => { const t = canvasTexture(w, h), d = t.g.createImageData(w, h); for (let i = 0; i < w * h; i++) { const c = f(px[i * 4 + 1] > 160 && px[i * 4 + 2] < 170, i); d.data.set([...c, 255], i * 4); } t.g.putImageData(d, 0, 0); t.t.colorSpace = T.NoColorSpace; return t.t; };
    const maps = make(land => [land ? 255 : 0, land ? 235 : 45, land ? 0 : 130]);
    const lights = make((land, i) => land && Math.abs(Math.sin(i * 127.1) * 43758.5) % 1 < 0.022 ? [230, 160, 70] : [0, 0, 0]);
    mesh.material = this.globeMat = this.kit.physical({ map: mesh.material.map, roughnessMap: maps, metalnessMap: maps, bumpMap: make(land => land ? [200, 200, 200] : [60, 60, 60]), bumpScale: 5, roughness: 1, metalness: 1, emissiveMap: lights, emissive: 0xffffff, emissiveIntensity: 0 });
  }

  sculpt(n) {
    n = Math.max(2, Math.min(9, n)); if (n === this.lobes) return; this.lobes = n; this.art.geometry.dispose();
    this.art.geometry = new ParametricGeometry((u, v, o) => {
      const a = u * Math.PI * 2, b = v * Math.PI, r = 0.42 + 0.2 * Math.sin(n * a + b * 3) * Math.sin(b);
      o.set(r * Math.sin(b) * Math.cos(a + b * 0.8), Math.cos(b) * 0.72, r * Math.sin(b) * Math.sin(a + b * 0.8));
    }, 72, 36);
  }

  // Wind around obstacles as ideal potential flow: a steady stream plus one doublet per round obstacle.
  flow(x, z, out) {
    let vx = WIND.x * (1 + this.gust * 2.2), vz = WIND.z * (1 + this.gust); const ux = vx, uz = vz;
    for (const [ox, oz, a] of this.round) {
      const dx = x - ox, dz = z - oz, r2 = Math.max(dx * dx + dz * dz, 0.0001); if (r2 > a * a * 60) continue;
      if (r2 < a * a) { const r = Math.sqrt(r2); vx += dx / r * 0.8; vz += dz / r * 0.8; continue; }
      const k = a * a / r2, d = 2 * (ux * dx + uz * dz) / r2; vx += k * (ux - d * dx); vz += k * (uz - d * dz);
    }
    out[0] = vx; out[1] = vz; return out;
  }

  reset(b, any) {
    const side = Math.random() < 0.55;
    if (side) { const z = [6, 9.6, -7][Math.floor(Math.random() * 3)]; Object.assign(b, { x: -17.7, y: 1.5 + Math.random() * 1.2, z: z + Math.random() * 2 - 1 }); }
    else { const [x, z, k] = this.plants[Math.floor(Math.random() * this.plants.length)]; Object.assign(b, { x: x + Math.random() * 0.6 - 0.3, y: k * (0.9 + Math.random() * 0.6), z: z + Math.random() * 0.6 - 0.3 }); }
    if (any) { b.x = -17 + Math.random() * 34; b.z = -10 + Math.random() * 21; b.y = Math.random() * 2; }
    Object.assign(b, { a: Math.random() * 6, spin: 1 + Math.random() * 2, life: 8 + Math.random() * 26, ground: 0 });
  }
  shed(x, z, k) { const b = this.bits[this.nextBit = ((this.nextBit || 0) + 1) % this.count]; this.reset(b); Object.assign(b, { x: x + Math.random() * 0.8 - 0.4, z: z + Math.random() * 0.8 - 0.4, y: k * (1 + Math.random() * 0.8) }); }

  update(dt, workers, calm) {
    this.kit.room.update(workers, this.camera);
    this.clock += dt; this.gust *= Math.exp(-dt * 1.1);
    const list = [...workers.values()];
    this.sculpt(list.filter(w => !w.robot && !w.helper && w.data.status === 'working').length);
    if (!calm) this.art.rotation.y += dt * 0.25;
    const night = this.kit.night; this.shade.emissiveIntensity = night ? 3.2 : 0.25; this.globeMat.emissiveIntensity = night ? 3 : 0;
    this.kit.wind.value = calm ? 0 : 1 + this.gust * 3;
    if (this.drawn && (calm || !dt)) return;
    this.round = [...this.plants.map(([x, z, k]) => [x, z, 0.45 * k]), ...list.map(w => [w.root.position.x, w.root.position.z, 0.4]), [-14.4, -0.4, 0.8], [10.9, -4.4, 0.5]];
    this.left = Math.min(this.left + dt, 0.07); if (!this.drawn) this.left = 1;
    let moved = false;
    for (; this.left >= 1 / 30; this.left -= 1 / 30) { moved = true; this.cloths.forEach(c => c.step(this.clock, 1 + this.gust * 3)); }
    if (moved) this.cloths.forEach(c => c.draw());

    const m = this.m ||= new T.Matrix4(), q = this.q ||= new T.Quaternion(), e = this.e ||= new T.Euler(), v = this.v ||= new T.Vector3(), one = this.one ||= new T.Vector3(1, 1, 1), f = [0, 0];
    this.bits.forEach((b, i) => {
      this.flow(b.x, b.z, f); b.life -= dt;
      const air = b.y > 0.09; b.a += dt * b.spin * (air ? 1 : 0);
      const slide = air ? 1 : 0.05 + this.gust * 0.5;
      b.x += (f[0] + (air ? Math.sin(b.a * 2) * 0.35 : 0)) * slide * dt; b.z += (f[1] + (air ? Math.cos(b.a * 1.7) * 0.3 : 0)) * slide * dt;
      if (air) b.y = Math.max(0.085, b.y - dt * (0.34 + 0.2 * Math.sin(b.a * 2)));
      if (b.life < 0 || b.x > 17.4 || Math.abs(b.z) > 11.6) this.reset(b);
      const s = Math.min(1, b.life / 1.5);
      m.compose(v.set(b.x, b.y, b.z), q.setFromEuler(air ? e.set(b.a, b.a * 0.7, Math.sin(b.a)) : e.set(-1.5, 0, b.a)), one.setScalar(s)); this.leaves.setMatrixAt(i, m);
    });
    this.leaves.instanceMatrix.needsUpdate = true; this.drawn = true;
  }
}
