// Room lighting for the realistic levels.
// Bounced light is baked once into a 3D grid of probes (tools/bake.mjs) and stored in
// assets/light-day.bin and light-night.bin, so global illumination costs almost nothing to show.
import * as T from './vendor/three.module.js';
import { LightProbeGridWebGL } from './vendor/LightProbeGridWebGL.js';

export const GRID = [18, 5, 12];
const SIZE = [35.8, 3.5, 23.8], LAYERS = 7 * (GRID[2] + 2);

// Colour of a lamp from its temperature in kelvin (Tanner Helland's fit), as linear light.
function blackbody(k) {
  const t = k / 100, c = v => Math.max(0, Math.min(255, v)) / 255;
  return new T.Color().setRGB(t <= 66 ? 1 : c(329.7 * (t - 60) ** -0.1332), c(t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * (t - 60) ** -0.0755), t >= 66 ? 1 : t <= 19 ? 0 : c(138.52 * Math.log(t - 10) - 305.04), T.SRGBColorSpace);
}

// The shadow add-on carries an older copy of the engine's lighting code: give it the current grid lookup,
// and let the baked light replace the sky map's flat diffuse light (the sky still gives reflections).
export function prepareShaders() {
  const from = T.ShaderChunk.lights_fragment_begin, a = from.lastIndexOf('#if', from.indexOf('int probeGrid')), b = from.indexOf('#endif', from.indexOf('probesIntensity[ i ]')) + 6;
  const block = from.slice(a, b);
  return () => {
    const c = T.ShaderChunk, i = c.lights_fragment_begin.indexOf('#ifdef USE_LIGHT_PROBES_GRID');
    if (a < 0 || i < 0) throw new Error('Light grid code not found');
    const j = c.lights_fragment_begin.indexOf('#endif', i) + 6;
    c.lights_fragment_begin = c.lights_fragment_begin.slice(0, i) + block + c.lights_fragment_begin.slice(j);
    c.lights_fragment_maps = c.lights_fragment_maps.replace('irradiance += getIBLIrradiance( geometryNormal );', 'irradiance += getIBLIrradiance( geometryNormal ) * .08;');
  };
}

// The same, as a camera set to `white` kelvin would show it. Day is balanced for daylight, night for the panels.
export function kelvin(k, white = 5400) {
  const c = blackbody(k), w = blackbody(white); c.setRGB(c.r / w.r, c.g / w.g, c.b / w.b); return c.multiplyScalar(1 / Math.max(c.r, c.g, c.b));
}

export class RoomLight {
  constructor(kit, scene) {
    this.kit = kit; this.scene = scene;
    const add = (g, m, x, y, z) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); scene.add(o); return o; };

    // Neutral 4000 K ceiling panels. They face down, so from above you look straight past them.
    this.panel = new T.MeshBasicMaterial({ color: kelvin(4000) }); this.panels = [];
    const pg = new T.PlaneGeometry(2.4, 0.6).rotateX(Math.PI / 2);
    for (const [x, z] of [[-13, -8], [-9, -8], [-2, -8.6], [2, -8.6], [11, -8.6], [15, -8.6], [-14.2, -1], [-4, -4], [0.2, -4], [4.4, -4], [-4, 0], [0.2, 0], [4.4, 0], [14, -1.6], [14, 2], [-1, 6], [3.5, 6], [8, 6], [14, 8.2], [1, 10], [5, 10]]) this.panels.push(add(pg, this.panel, x, 3.58, z));

    // Lamps light the room through the bake: these small bulbs are what the probes see.
    this.bulb = new T.MeshBasicMaterial({ color: kelvin(3000) });
    add(new T.SphereGeometry(0.16, 16, 12), this.bulb, -6.2, 1.8, 10.9);
    // Screen glow: up to three lit monitors nearest the camera (xyz = place, w = strength).
    kit.glow.value = Array.from({ length: 3 }, () => new T.Vector4(0, 0, 0, 0));

    this.grid = new LightProbeGridWebGL(...SIZE, ...GRID); this.grid.position.set(0, SIZE[1] / 2 + 0.05, 0); this.grid.updateBoundingBox(); scene.add(this.grid);
    this.baked = kit.assets.baked?.map(buf => {
      const t = new T.Data3DTexture(new Uint16Array(buf), GRID[0], GRID[1], LAYERS);
      t.format = T.RGBAFormat; t.type = T.HalfFloatType; t.minFilter = t.magFilter = T.LinearFilter; t.needsUpdate = true; return t;
    });
    this.grid.visible = Boolean(this.baked);
  }

  setNight(on) {
    this.night = on;
    const white = on ? 4400 : 5400;
    this.panel.color.copy(kelvin(4000, white)).multiplyScalar(on ? 13 : 9);
    this.bulb.color.copy(kelvin(3000, white)).multiplyScalar(on ? 90 : 6);
    if (this.baked) { this.grid.texture = this.baked[on ? 1 : 0]; this.grid.intensity = 1; }
  }

  // Lend the three glow lights to whoever sits nearest the camera at a lit screen.
  update(workers, camera) {
    const on = [...workers.values()].filter(w => w.desk && w.desk.owner === w.id && w.desk.on?.startsWith('on'))
      .sort((a, b) => a.root.position.distanceToSquared(camera.position) - b.root.position.distanceToSquared(camera.position));
    this.kit.glow.value.forEach((g, i) => { const w = on[i]; if (w) g.set(w.desk.seat.x - 1.08, 1.2, w.desk.seat.z, this.night ? 0.8 : 0.25); else g.w = 0; });
  }

  // Used by tools/bake.mjs only.
  async bake(renderer, night, report = () => {}) {
    const s = this.scene, hidden = [], kit = this.kit, hide = o => { if (o.visible) { o.visible = false; hidden.push(o); } };
    s.traverse(o => { if (o.isSkinnedMesh || (o.isInstancedMesh && o.geometry.attributes.position.count > 20000) || o.userData.noBake) hide(o); });
    kit.mirror.on.value = 0;
    const env = s.environment, bg = s.background, grid = this.grid; s.environment = null; kit.glow.value.forEach(g => { g.w = 0; });
    kit.interior.night.value = night ? 1 : 0; kit.interior.cut.forEach(([l]) => l.forEach(o => { o.visible = true; })); s.background = night ? new T.Color(0x070d18) : new T.Color(1.5, 1.66, 1.85); s.backgroundIntensity = night ? 1 : 0.9;
    const keep = kit.lights.map(l => [l, l.position.clone(), l.target.position.clone(), l.shadow.camera.clone()]);
    for (const l of kit.lights) {                         // one fixed shadow box around the whole room
      l.target.position.set(0, 0, 0); l.position.copy(kit.csm.lightDirection).multiplyScalar(-60);
      Object.assign(l.shadow.camera, { left: -26, right: 26, top: 22, bottom: -22, near: 1, far: 140 }); l.shadow.camera.updateProjectionMatrix();
    }
    s.matrixWorldAutoUpdate = true; s.updateMatrixWorld(true); grid.visible = true; grid.intensity = 1;
    const total = GRID[0] * GRID[1] * GRID[2], step = 60;      // small batches keep the computer responsive
    for (let pass = 0; pass <= 2; pass++) for (let start = 0; start < total; start += step) {
      grid.bake(renderer, s, { cubemapSize: 16, near: 0.05, far: 700, start, count: Math.min(step, total - start), pass });
      renderer.getContext().finish(); report(`pass ${pass + 1} of 3, ${Math.min(total, start + step)} of ${total} points`);
      await new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
    }
    const gl = renderer.getContext(), rt = grid._renderTarget, out = new Uint16Array(GRID[0] * GRID[1] * LAYERS * 4), px = new Float32Array(GRID[0] * GRID[1] * 4);
    for (let z = 0; z < LAYERS; z++) {
      renderer.setRenderTarget(rt, z); gl.readPixels(0, 0, GRID[0], GRID[1], gl.RGBA, gl.FLOAT, px);
      for (let i = 0; i < px.length; i++) out[z * px.length + i] = T.DataUtils.toHalfFloat(Number.isFinite(px[i]) ? Math.max(-60, Math.min(60, px[i])) : 0);
    }
    renderer.setRenderTarget(null); hidden.forEach(o => { o.visible = true; }); s.environment = env; s.background = bg; s.backgroundIntensity = 1;
    for (const [l, p, t, c] of keep) { l.position.copy(p); l.target.position.copy(t); l.shadow.camera.copy(c); }
    return out;
  }
}
