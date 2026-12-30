// The realistic look: scanned materials, cascaded shadows, water, reflections, plants.
// Used by the "Real" and "Cinema" graphics levels. "Smooth" never loads this file.
import * as T from './vendor/three.module.js';
import { CSM } from './vendor/CSM.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { HDRLoader } from './vendor/HDRLoader.js';
import { People } from './humans.js';
import { RoomLight, prepareShaders, kelvin } from './light.js';

const MIRROR_Y = 0.055;                     // height of the mirror plane just above the floor
export const SUN = new T.Vector3(0.8, -0.75, -0.25).normalize();
export const WINDOWS = [6, 9.6, -7];        // z of the real openings in the west wall
const POND = { x: 10.9, z: 0, w: 2.5, d: 4.4, y: 0.27 };

// Add shader code after whatever is already attached (the shadow cascades attach first).
function patch(m, key, fn) {
  const before = m.onBeforeCompile, k0 = m.userData.patchKey || '';
  m.onBeforeCompile = function (s, r) { before.call(this, s, r); fn(s); };
  m.userData.patchKey = k0 + key; m.customProgramCacheKey = () => m.userData.patchKey;
}
const after = (s, part, chunk, code) => {
  const tag = `#include <${chunk}>`;
  if (!s[part].includes(tag)) throw new Error(`Shader part ${chunk} not found`);
  s[part] = s[part].replace(tag, `${tag}\n${code}`);
};

export const NOISE = /* glsl */`
  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 7.1; a *= .5; } return s; }`;

export async function loadKit(level) {
  const tl = new T.TextureLoader(), gl = new GLTFLoader();
  const tex = async (name, repeat, srgb) => {
    const t = await tl.loadAsync(`assets/${name}.jpg`);
    t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.setScalar(repeat); t.anisotropy = 4;
    if (srgb) t.colorSpace = T.SRGBColorSpace;
    return t;
  };
  const set = async (id, repeat, names) => Object.fromEntries(await Promise.all(names.map(async n => [n, await tex(`${id}/${n}`, repeat, n === 'color')])));
  const [floor, brick, cloth, plant, cactus, bust, sky] = await Promise.all([
    set('wood_floor', 1 / 3, ['color', 'normal', 'arm']), set('red_brick', 1 / 2.4, ['color', 'normal', 'arm', 'height']),
    set('hessian_230', 1.6, ['normal', 'arm']),
    ...['potted_plant_02', 'potted_plant_04', 'marble_bust_01'].map(i => gl.loadAsync(`assets/${i}/${i}.gltf`)),
    new HDRLoader().loadAsync('assets/lebombo_1k.hdr'),
  ]);
  const baked = await Promise.all(['day', 'night'].map(n => fetch(`assets/light-${n}.bin`).then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error(`light-${n}.bin is missing`))))).catch(e => { console.error(e); return null; });
  const kit = new Kit(level, { floor, brick, cloth, plant, cactus, bust, sky, baked });
  kit.humans = await new People(kit).load();
  return kit;
}

class Kit {
  constructor(level, assets) {
    this.level = level; this.cinema = level === 'cinema'; this.assets = assets;
    this.time = { value: 0 }; this.sunView = { value: new T.Vector3() }; this.sunPower = { value: 1 }; this.wind = { value: 1 }; this.glow = { value: [] };
    this.mirror = { map: { value: null }, matrix: { value: new T.Matrix4() }, on: { value: 0 } };
    this.done = new Map(); this.frameNo = 0; this.heat = 0;
  }

  start(renderer, scene, camera) {
    this.renderer = renderer; this.scene = scene; this.camera = camera;
    const pm = new T.PMREMGenerator(renderer);
    this.assets.sky.mapping = T.EquirectangularReflectionMapping;
    scene.environment = pm.fromEquirectangular(this.assets.sky).texture; pm.dispose();
    const finish = prepareShaders();
    this.csm = new CSM({ camera, parent: scene, cascades: this.cinema ? 3 : 2, maxFar: 90, mode: 'practical',
      shadowMapSize: this.cinema ? 2048 : 1024, shadowBias: -0.0004, lightDirection: SUN.clone(), lightIntensity: 1, lightMargin: 60, lightFar: 260 });
    finish();
    for (const l of this.csm.lights) { l.shadow.radius = 3.5; l.shadow.normalBias = 0.04; }
    this.lights = this.csm.lights;
    if (this.cinema) this.startMirror();
  }

  // ---------- materials ----------

  lit(m) { this.csm.setupMaterial(m); return m; }

  physical(o) { return this.lit(new T.MeshPhysicalMaterial(o)); }

  convert(old) {
    if (!old.isMeshLambertMaterial || old.userData.kept) return old;
    if (this.done.has(old)) return this.done.get(old);
    const a = this.assets, color = old.color, c = { color, vertexColors: old.vertexColors };
    const arm = s => ({ aoMap: s.arm, roughnessMap: s.arm, normalMap: s.normal, roughness: 1 });
    let m;
    switch (old.name) {
      case 'floor': m = this.floor(); break;
      case 'wall': m = this.wall(color); break;
      case 'wood':
        m = this.physical({ color: 0xffd9ae, map: a.floor.color, ...arm(a.floor), clearcoat: 0.55, clearcoatRoughness: 0.18 }); this.screenGlow(m); break;
      case 'rug': m = this.physical({ ...c, ...arm(a.cloth), normalScale: new T.Vector2(1.4, 1.4), envMapIntensity: 0.6 }); break;
      case 'fabric': m = this.physical({ ...c, ...arm(a.cloth), sheen: 0.5, sheenRoughness: 0.6, sheenColor: new T.Color(0xfff2dc) }); break;
      case 'metal': m = this.physical({ ...c, roughness: 0.25, metalness: 0.9 }); break;
      case 'books': m = this.physical({ ...c, roughness: 0.6 }); break;
      case 'ink': m = this.physical({ ...c, roughness: 0.38, metalness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.25 }); break;
      default:
        m = this.physical({ ...c, map: old.map, roughness: old.map ? 0.3 : 0.55, emissive: old.emissive, emissiveIntensity: old.emissiveIntensity,
          transparent: old.transparent, opacity: old.opacity });
        if (old.transparent) { m.roughness = 0.05; m.envMapIntensity = 1.5; m.depthWrite = false; }
    }
    m.name = old.name; m.userData.world = ['floor', 'wall', 'wood', 'rug', 'fabric'].includes(old.name);
    this.done.set(old, m);
    return m;
  }

  // Varnished boards: scanned wood, worn patches from procedural noise, mirror reflections.
  floor() {
    const f = this.assets.floor;
    const m = this.physical({ map: f.color, normalMap: f.normal, roughnessMap: f.arm, aoMap: f.arm, roughness: 0.85, normalScale: new T.Vector2(0.8, 0.8),
      clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: this.cinema ? 0.45 : 0.8, color: 0xffe9d2 });
    const u = this.mirror;
    patch(m, 'floor', s => {
      Object.assign(s.uniforms, { tMirror: u.map, mMirror: u.matrix, mirrorOn: u.on });
      after(s, 'vertexShader', 'common', 'uniform mat4 mMirror; varying vec4 vMir; varying vec3 vWp;');
      after(s, 'vertexShader', 'project_vertex', 'vWp = (modelMatrix * vec4(transformed, 1.)).xyz; vMir = mMirror * vec4(vWp, 1.);');
      after(s, 'fragmentShader', 'common', `uniform sampler2D tMirror; uniform float mirrorOn; varying vec4 vMir; varying vec3 vWp; ${NOISE}`);
      after(s, 'fragmentShader', 'roughnessmap_fragment', `
        float wear = fbm(vWp.xz * .55); roughnessFactor = clamp(roughnessFactor * mix(.65, 1.35, wear), .08, 1.);
        diffuseColor.rgb *= mix(.86, 1.08, fbm(vWp.xz * 1.7 + 9.));`);
      s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `
        if (mirrorOn > .5) {
          vec2 muv = vMir.xy / vMir.w + (normal - normalize(vNormal)).xy * .035;
          float fres = .05 + .95 * pow(1. - saturate(dot(normal, normalize(vViewPosition))), 5.);
          outgoingLight += min(textureLod(tMirror, muv, roughnessFactor * 4. + .6).rgb, vec3(1.8)) * fres * mix(1.5, .5, wear);
        }
        #include <opaque_fragment>`);
    });
    return m;
  }

  // Painted brick with parallax occlusion mapping: the height scan is marched so joints sink in.
  wall(color) {
    const b = this.assets.brick;
    const m = this.physical({ color, map: b.color, normalMap: b.normal, roughnessMap: b.arm, aoMap: b.arm, roughness: 0.85, normalScale: new T.Vector2(1.2, 1.2) });
    patch(m, 'wall', s => {
      s.uniforms.tHeight = { value: b.height };
      after(s, 'fragmentShader', 'uv_pars_fragment', `
        uniform sampler2D tHeight; vec2 pUv; vec2 flatUv() { return vMapUv; }
        #define vMapUv pUv
        #define vNormalMapUv pUv
        #define vRoughnessMapUv pUv
        #define vAoMapUv pUv`);
      s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `
        { vec2 uv0 = flatUv(); vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition), N = normalize(vNormal);
          vec2 sx = dFdx(uv0), sy = dFdy(uv0); vec3 px = cross(dy, N), py = cross(N, dx);
          vec3 TT = normalize(px * sx.x + py * sy.x), BB = normalize(px * sx.y + py * sy.y), V = normalize(vViewPosition);
          vec3 vt = vec3(dot(V, TT), dot(V, BB), max(.25, dot(V, N)));
          vec2 stepUv = -vt.xy / vt.z * .075 / 2.4 / 12.; float layer = 1., h = textureGrad(tHeight, uv0, sx, sy).r, ph = h; vec2 q = uv0;
          for (int i = 0; i < 12 && h < layer; i++) { ph = h - layer; q += stepUv; layer -= 1. / 12.; h = textureGrad(tHeight, q, sx, sy).r; }
          float a = h - layer; pUv = mix(q, q - stepUv, clamp(a / max(.0001, a - min(ph, 0.)), 0., 1.)); }
        #include <map_fragment>
        diffuseColor.rgb = diffuse * clamp(dot(sampledDiffuseColor.rgb, vec3(.33)) * 7.5, .35, 2.4);`);
    });
    return m;
  }

  // Car paint for the robots: clear coat over tiny metal flakes that glint as they move.
  carPaint() {
    const m = this.physical({ vertexColors: true, roughness: 0.42, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.1 });
    patch(m, 'flake', s => {
      after(s, 'vertexShader', 'common', 'varying vec3 vOp;'); after(s, 'vertexShader', 'begin_vertex', 'vOp = position;');
      after(s, 'fragmentShader', 'common', `varying vec3 vOp;
        vec3 h33(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }`);
      after(s, 'fragmentShader', 'normal_fragment_maps', `
        { vec3 fp = vOp * 130.; float fade = 1. - smoothstep(.4, 1.6, length(fwidth(fp)));
          normal = normalize(normal + (h33(floor(fp)) - .5) * .55 * fade); }`);
      after(s, 'fragmentShader', 'emissivemap_fragment', 'if (vColor.g > .8 && vColor.r < .5) totalEmissiveRadiance += vColor.rgb * 2.5;');
    });
    return m;
  }

  people() { return this.screenGlow(this.physical({ vertexColors: true, roughness: 0.72, sheen: 0.35, sheenRoughness: 0.5 })); }

  // One material of a scanned person: skin, cloth or hair.
  person(src) {
    if (src.name === 'lanyard') return src;
    if (src.name === 'glasses') return this.lit(new T.MeshStandardMaterial({ name: 'glasses', color: 0x2a2522, roughness: 0.08, side: T.DoubleSide, transparent: true, opacity: 0.38, envMapIntensity: 1.6 }));
    const hair = src.name === 'opacity', head = src.name === 'head';
    for (const t of [src.map, src.normalMap, src.roughnessMap]) if (t) t.anisotropy = 8;
    const m = this.lit(new T.MeshStandardMaterial({ name: src.name, map: src.map, normalMap: src.normalMap, roughnessMap: src.roughnessMap, roughness: hair ? 0.55 : 1, side: hair ? T.DoubleSide : T.FrontSide, alphaTest: hair ? 0.38 : 0, envMapIntensity: head ? 0.7 : 0.6 }));
    if (!hair) patch(m, head ? 'skin' : 'cloth', s => {
      Object.assign(s.uniforms, { sunView: this.sunView, sunPower: this.sunPower });
      after(s, 'vertexShader', 'common', 'attribute vec4 mask; varying vec2 vMask;'); after(s, 'vertexShader', 'begin_vertex', 'vMask = mask.xy;');
      after(s, 'fragmentShader', 'common', 'uniform vec3 sunView; uniform float sunPower; varying vec2 vMask;');
      after(s, 'fragmentShader', 'roughnessmap_fragment', `float eye = step(.5, vMask.x), skin = ${head ? '1. - eye' : 'smoothstep(.4, .7, vMask.y)'};
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(dot(diffuseColor.rgb, vec3(.3, .6, .1))), diffuseColor.rgb, .78) * vec3(.97, 1.03, 1.06), skin);
        roughnessFactor = mix(roughnessFactor, clamp(roughnessFactor * .72, .34, .62), skin); roughnessFactor = mix(roughnessFactor, .06, eye);`);
      // Subsurface scattering: light wraps past the edge of shadow and comes back red; thin edges glow a little.
      after(s, 'fragmentShader', 'lights_fragment_end', `
        { float nl = dot(normal, sunView), wrap = saturate((nl + .45) / 1.45) - saturate(nl), rim = pow(1. - saturate(dot(normal, normalize(vViewPosition))), 3.) * saturate(dot(-normalize(vViewPosition), sunView) + .3);
          reflectedLight.directDiffuse += diffuseColor.rgb * skin * sunPower * .3 * (wrap * vec3(.62, .2, .1) + rim * vec3(.5, .14, .07));
          reflectedLight.indirectDiffuse *= mix(vec3(1.), vec3(1.07, .985, .96), skin); }`);
    });
    return hair ? m : this.screenGlow(m);
  }

  // Coffee mug with a band in the agent's colour; hollow, with a handle and coffee inside.
  mug(color) {
    const g = new T.Group(), P = (x, y) => new T.Vector2(x, y);
    this.mugShape ||= [new T.LatheGeometry([P(0, 0), P(.034, 0), P(.039, .006), P(.041, .095), P(.038, .097), P(.036, .09), P(.034, .012), P(0, .01)], 28), new T.TorusGeometry(.024, .0055, 10, 20, Math.PI), new T.CircleGeometry(.0365, 24)];
    this.mugGlaze ||= new Map(); if (!this.mugGlaze.has(color)) this.mugGlaze.set(color, this.lit(new T.MeshStandardMaterial({ color, roughness: 0.22 })));
    this.coffee ||= this.lit(new T.MeshStandardMaterial({ color: 0x2a1408, roughness: 0.08 }));
    const cup = new T.Mesh(this.mugShape[0], this.mugGlaze.get(color)), ear = new T.Mesh(this.mugShape[1], this.mugGlaze.get(color)), top = new T.Mesh(this.mugShape[2], this.coffee);
    ear.position.set(-.04, .05, 0); ear.rotation.z = Math.PI / 2; top.position.y = .078; top.rotation.x = -Math.PI / 2; cup.castShadow = true; g.add(cup, ear, top); return g;
  }

  // Lanyard and ID badge in the agent's own colour.
  lanyard(color) {
    const m = this.lit(new T.MeshStandardMaterial({ name: 'lanyard', color, roughness: 0.55, side: T.DoubleSide, emissive: color, emissiveIntensity: 0.16, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -40 }));
    patch(m, 'badge', s => {
      after(s, 'vertexShader', 'common', 'attribute vec4 mask; varying float vCard; varying vec2 vC;'); after(s, 'vertexShader', 'begin_vertex', 'vCard = mask.y; vC = uv;');
      after(s, 'fragmentShader', 'common', 'varying float vCard; varying vec2 vC;');
      after(s, 'fragmentShader', 'color_fragment', `if (vCard > .5) { vec3 card = vec3(.86); if (vC.y > .72) card = diffuse;
        else if (length((vC - vec2(.5, .5)) * vec2(1., 1.5)) < .19) card = diffuse * .45; else if (vC.y > .1 && vC.y < .16 && abs(vC.x - .5) < .3) card = vec3(.3); diffuseColor.rgb = card; }`);
      after(s, 'fragmentShader', 'emissivemap_fragment', 'if (vCard > .5) totalEmissiveRadiance *= step(.72, vC.y);');
    });
    return m;
  }

  // Soft bluish light from nearby monitors, added only to people and desks.
  screenGlow(m) {
    patch(m, 'glow', s => {
      s.uniforms.glow = this.glow;
      after(s, 'fragmentShader', 'common', 'uniform vec4 glow[3];');
      after(s, 'fragmentShader', 'lights_fragment_end', `
        { vec3 wp = (inverse(viewMatrix) * vec4(-vViewPosition, 1.)).xyz, wn = normalize((vec4(normal, 0.) * viewMatrix).xyz);
          for (int i = 0; i < 3; i++) { vec3 d = glow[i].xyz - wp; float r2 = dot(d, d); d /= sqrt(r2);
            reflectedLight.directDiffuse += diffuseColor.rgb * vec3(.72, .86, 1.) * glow[i].w * saturate(dot(wn, d) * .7 + .3) * saturate(d.x * -1.4 + .1) / (.25 + r2); } }`);
    });
    return m;
  }

  // Thin leaves glow when the sun is behind them.
  leaf(m) {
    m.side = T.DoubleSide; m.alphaTest = 0.4; m.transparent = false; this.lit(m);
    patch(m, 'leaf', s => {
      Object.assign(s.uniforms, { sunView: this.sunView, sunPower: this.sunPower, time: this.time, wind: this.wind });
      after(s, 'vertexShader', 'common', 'attribute float sway; uniform float time, wind;');
      after(s, 'vertexShader', 'begin_vertex', 'transformed.xz += sin(time * vec2(1.7, 1.3) + position.yx * 9. + float(gl_InstanceID)) * sway * wind;');
      after(s, 'fragmentShader', 'common', 'uniform vec3 sunView; uniform float sunPower;');
      after(s, 'fragmentShader', 'lights_fragment_end', `
        { float back = saturate(dot(-normal, sunView)) * .55 + pow(saturate(dot(normalize(vViewPosition), -sunView)), 4.) * .7;
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(.75, 1.15, .3) * back * sunPower * .5; }`);
    });
    return m;
  }

  // Loose leaves: curl and size come from custom vertex attributes.
  leafLitter() {
    const m = this.physical({ roughness: 0.6, side: T.DoubleSide });
    patch(m, 'litter', s => {
      after(s, 'vertexShader', 'common', 'attribute float curl, leafSize;');
      after(s, 'vertexShader', 'begin_vertex', 'transformed.z += curl * .045; transformed *= leafSize;');
    });
    return m;
  }

  dress(objects) {
    for (const o of objects) if (o.isMesh && o.material.isMeshLambertMaterial) o.material = this.convert(o.material);
  }

  // Texture coordinates in metres, so boards and bricks keep one size on every object.
  static metres(g) {
    const p = g.attributes.position, uv = new Float32Array(p.count * 2), a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a);
      const n = b.cross(c), x = Math.abs(n.x), y = Math.abs(n.y), z = Math.abs(n.z);
      for (let k = i; k < i + 3; k++) {
        a.fromBufferAttribute(p, k);
        const [u, v] = y >= x && y >= z ? [a.x, -a.z] : x >= z ? [a.z, a.y] : [a.x, a.y];
        uv[k * 2] = u; uv[k * 2 + 1] = v;
      }
    }
    g.setAttribute('uv', new T.BufferAttribute(uv, 2));
    return g;
  }
  metres(g) { return Kit.metres(g); }

  // The west wall with real openings, so sunlight falls through them.
  windowWall(depth, wallMat, frameMat) {
    const s = new T.Shape([[-depth / 2, 0], [depth / 2, 0], [depth / 2, 3.6], [-depth / 2, 3.6]].map(v => new T.Vector2(...v)));
    const out = [];
    for (const z of WINDOWS) {
      const h = new T.Path([[-1.15, 1.35], [-1.15, 2.85], [1.15, 2.85], [1.15, 1.35]].map(([x, y]) => new T.Vector2(-z + x, y)));
      s.holes.push(h);
      for (const [w, hh, dz, y] of [[2.5, 0.1, 0, 1.35], [2.5, 0.1, 0, 2.85], [0.1, 1.5, -1.15, 2.1], [0.1, 1.5, 1.15, 2.1], [0.06, 1.5, 0, 2.1], [2.3, 0.05, 0, 2.1]]) {
        const f = new T.Mesh(new T.BoxGeometry(0.16, hh, w), frameMat); f.position.set(-18.1, y, z + dz); out.push(f);
      }
    }
    const g = new T.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: false });
    g.rotateY(Math.PI / 2); g.translate(-18.3, 0, 0);
    out.push(new T.Mesh(g, wallMat));
    for (const o of out) o.castShadow = o.receiveShadow = true;
    return out;
  }

  // ---------- scanned and scattered things ----------

  instances(gltf, spots, tweak) {
    gltf.scene.updateMatrixWorld(true);
    const m = new T.Matrix4(), q = new T.Quaternion(), up = new T.Vector3(0, 1, 0);
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      if (/leaves/.test(o.material.name)) {          // leaves higher up the plant sway more
        const p = o.geometry.attributes.position, sway = new Float32Array(p.count);
        for (let i = 0; i < p.count; i++) sway[i] = Math.max(0, p.getY(i) + 0.05) * 0.03;
        o.geometry.setAttribute('sway', new T.BufferAttribute(sway, 1));
      }
      const mat = tweak(o.material), i = new T.InstancedMesh(o.geometry, mat, spots.length);
      spots.forEach(([x, y, z, k, r], n) => i.setMatrixAt(n, m.compose(new T.Vector3(x, y, z), q.setFromAxisAngle(up, r), new T.Vector3(k, k, k)).multiply(o.matrixWorld)));
      i.castShadow = i.receiveShadow = true; this.scene.add(i);
    });
  }

  furnish(nav, plants) {
    const a = this.assets, seen = new Set();
    const std = m => { if (!seen.has(m)) { seen.add(m); /leaves/.test(m.name) ? this.leaf(m) : this.lit(m); } return m; };
    this.instances(a.plant, plants.map(([x, z, k], i) => [x, 0, z, 2.1 * k, i * 1.9]), std);
    this.instances(a.cactus, [[-12.45, 0.55, 7.75, 1.7, 0.5], [2.55, 0.75, -5, 1.2, 1], [-1.45, 0.75, -1.6, 1.2, 2]], std);

    const plinth = new T.Mesh(new T.BoxGeometry(0.75, 0.95, 0.75), this.physical({ color: 0xd8d6cf, roughness: 0.4, clearcoat: 0.3 }));
    plinth.position.set(9.3, 0.475, 5); plinth.castShadow = plinth.receiveShadow = true; this.scene.add(plinth);
    this.instances(a.bust, [[9.3, 0.95, 5, 2.3, 0.3]], std);
    nav.block(9.3, 5, 0.75, 0.75);
    this.pond(nav);
  }

  pond(nav) {
    const { x, z, w, d, y } = POND, stone = this.physical({ color: 0x8c9290, normalMap: this.assets.cloth.normal, roughness: 0.6 });
    const add = (g, m, px, py, pz) => { const o = new T.Mesh(g, m); o.position.set(px, py, pz); o.castShadow = o.receiveShadow = true; this.scene.add(o); return o; };
    for (const s of [-1, 1]) {
      add(new T.BoxGeometry(0.22, 0.36, d + 0.44), stone, x + s * (w / 2 + 0.11), 0.18, z);
      add(new T.BoxGeometry(w, 0.36, 0.22), stone, x, 0.18, z + s * (d / 2 + 0.11));
    }
    add(new T.BoxGeometry(w, 0.05, d), this.physical({ color: 0x2a4644, roughness: 0.9 }), x, 0.045, z);
    // pebbles scattered by a formula, drawn as one instanced mesh
    const n = this.cinema ? 520 : 260, g = new T.SphereGeometry(0.075, 14, 10), p = g.attributes.position, v = new T.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); v.multiplyScalar(1 + 0.18 * Math.sin(v.x * 60 + 1) * Math.cos(v.z * 50)); p.setXYZ(i, v.x, v.y * 0.6, v.z); }
    g.computeVertexNormals();
    const peb = new T.InstancedMesh(g, this.physical({ roughness: 0.45, clearcoat: 0.6 }), n), m = new T.Matrix4(), c = new T.Color(), e = new T.Euler(), q = new T.Quaternion();
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < n; i++) {
      const k = 0.6 + rnd() * 1.1;
      peb.setMatrixAt(i, m.compose(v.set(x + (rnd() - 0.5) * (w - 0.1), 0.08 + rnd() * 0.06, z + (rnd() - 0.5) * (d - 0.1)), q.setFromEuler(e.set(rnd(), rnd() * 6, rnd())), new T.Vector3(k, k, k)));
      peb.setColorAt(i, c.setHSL(0.08 + rnd() * 0.08, 0.16, 0.12 + rnd() * 0.3));
    }
    peb.receiveShadow = true; this.scene.add(peb);
    nav.block(x, z, w + 0.44, d + 0.44);

    // ripples: a small wave simulation that runs on the graphics chip
    const size = [96, 168], rt = () => new T.WebGLRenderTarget(...size, { type: T.HalfFloatType, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter });
    this.wave = [rt(), rt()]; this.drops = [];
    this.waveMat = new T.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null }, px: { value: new T.Vector2(1 / size[0], 1 / size[1]) }, drop: { value: new T.Vector4() }, ratio: { value: d / w } },
      vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `varying vec2 u; uniform sampler2D t; uniform vec2 px; uniform vec4 drop; uniform float ratio;
        void main(){ vec2 s = texture2D(t, u).rg;
          float a = (texture2D(t, u + vec2(px.x, 0.)).r + texture2D(t, u - vec2(px.x, 0.)).r + texture2D(t, u + vec2(0., px.y)).r + texture2D(t, u - vec2(0., px.y)).r) * .25;
          s.g = (s.g + (a - s.r) * 1.6) * .988; s.r = (s.r + s.g) * .998;
          vec2 q = (u - drop.xy) * vec2(1., ratio); s.r -= drop.w * exp(-dot(q, q) * 900.);
          gl_FragColor = vec4(s, 0., 1.); }` });
    const mt = this.mirror, wave = this.waveMap = { value: this.wave[0].texture };
    const water = this.physical({ color: 0x0a5560, roughness: 0.03, transparent: true, opacity: 0.66, envMapIntensity: 1.2 });
    patch(water, 'water', s => {
      Object.assign(s.uniforms, { tWave: wave, tMirror: mt.map, mMirror: mt.matrix, mirrorOn: mt.on, px: { value: new T.Vector2(1 / size[0], 1 / size[1]) } });
      after(s, 'vertexShader', 'common', 'uniform mat4 mMirror; varying vec4 vMir; varying vec2 vW;');
      after(s, 'vertexShader', 'project_vertex', 'vW = uv; vMir = mMirror * modelMatrix * vec4(transformed, 1.);');
      after(s, 'fragmentShader', 'common', 'uniform sampler2D tWave, tMirror; uniform vec2 px; uniform float mirrorOn; varying vec4 vMir; varying vec2 vW;');
      after(s, 'fragmentShader', 'normal_fragment_maps', `
        vec2 slope = vec2(texture2D(tWave, vW + vec2(px.x, 0.)).r - texture2D(tWave, vW - vec2(px.x, 0.)).r, texture2D(tWave, vW + vec2(0., px.y)).r - texture2D(tWave, vW - vec2(0., px.y)).r);
        normal = normalize(mat3(viewMatrix) * normalize(vec3(-slope.x * 9., 1., slope.y * 9.)));`);
      s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `
        float fr = .03 + .97 * pow(1. - saturate(dot(normal, normalize(vViewPosition))), 5.);
        if (mirrorOn > .5) outgoingLight += textureLod(tMirror, vMir.xy / vMir.w + slope * .25, .5).rgb * (fr + .22);
        outgoingLight += vec3(.7, .9, 1.) * abs(slope.x + slope.y) * 1.6; diffuseColor.a = mix(diffuseColor.a, 1., fr);
        #include <opaque_fragment>`);
    });
    const o = add(new T.PlaneGeometry(w, d), water, x, y, z); o.rotation.x = -Math.PI / 2; o.castShadow = false;
    this.quad = new T.Mesh(new T.PlaneGeometry(2, 2), this.waveMat); this.quad.frustumCulled = false;
    this.flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  // Every real step a worker takes drops a pebble in the pond.
  drop(strength = 0.35) { if (this.drops && this.drops.length < 6) this.drops.push([0.12 + Math.random() * 0.76, 0.1 + Math.random() * 0.8, strength]); }

  stepWater(calm) {
    const r = this.renderer, old = r.getRenderTarget(), u = this.waveMat.uniforms;
    if (!calm && (this.nextDrop -= 1) < 0 || this.nextDrop === undefined) { this.drop(0.12); this.nextDrop = 110; }
    const dr = this.drops.shift(); u.drop.value.set(dr?.[0] || 0, dr?.[1] || 0, 0, dr ? dr[2] : 0);
    for (let i = 0; i < 2; i++) {
      u.t.value = this.wave[0].texture; r.setRenderTarget(this.wave[1]); r.render(this.quad, this.flat); this.wave.reverse(); u.drop.value.w = 0;
    }
    this.waveMap.value = this.wave[0].texture; r.setRenderTarget(old);
  }

  // ---------- reflections ----------

  startMirror() {
    this.mirrorRT = new T.WebGLRenderTarget(64, 64, { type: T.HalfFloatType, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter });
    this.mirrorCam = new T.PerspectiveCamera(); this.mirror.map.value = this.mirrorRT.texture;
    this.probeRT = new T.WebGLCubeRenderTarget(96, { type: T.HalfFloatType });
    this.probe = new T.CubeCamera(0.4, 60, this.probeRT); this.probe.position.set(2, 2.6, 2); this.scene.add(this.probe);
  }

  drawMirror(w, h) {
    const r = this.renderer, cam = this.camera, v = this.mirrorCam;
    if (cam.position.y < 0.3) return;
    const W2 = Math.ceil(w / 2), H2 = Math.ceil(h / 2);
    if (this.mirrorRT.width !== W2 || this.mirrorRT.height !== H2) this.mirrorRT.setSize(W2, H2);
    const n = new T.Vector3(0, 1, 0), o = new T.Vector3(0, MIRROR_Y, 0), pos = cam.position.clone(), rot = new T.Matrix4().extractRotation(cam.matrixWorld);
    v.position.copy(o.clone().sub(pos).reflect(n).negate().add(o));
    const look = new T.Vector3(0, 0, -1).applyMatrix4(rot).add(pos);
    v.up.set(0, 1, 0).applyMatrix4(rot).reflect(n); v.lookAt(o.clone().sub(look).reflect(n).negate().add(o));
    v.far = cam.far; v.updateMatrixWorld(); v.projectionMatrix.copy(cam.projectionMatrix);
    this.mirror.matrix.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    // cut away everything under the floor
    const pl = new T.Plane().setFromNormalAndCoplanarPoint(n, o).applyMatrix4(v.matrixWorldInverse), c = new T.Vector4(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant);
    const e = v.projectionMatrix.elements, q = new T.Vector4((Math.sign(c.x) + e[8]) / e[0], (Math.sign(c.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    c.multiplyScalar(2 / c.dot(q)); e[2] = c.x; e[6] = c.y; e[10] = c.z + 1; e[14] = c.w;
    this.mirror.on.value = 0; const keep = r.shadowMap.needsUpdate; r.shadowMap.needsUpdate = false;
    this.room.panels.forEach(p => { p.visible = false; });       // no ceiling yet, so no panels in the floor
    r.setRenderTarget(this.mirrorRT); r.clear(); r.render(this.scene, v);
    this.room.panels.forEach(p => { p.visible = true; });
    r.shadowMap.needsUpdate = keep; this.mirror.on.value = 1;
  }

  // The room seen by shiny things, one side of the cube at a time to spread the cost.
  drawProbe() {
    const r = this.renderer, f = Math.floor(this.frameNo / 5) % 6;
    if (this.frameNo % 5) return;
    if (this.probe.coordinateSystem !== r.coordinateSystem) { this.probe.coordinateSystem = r.coordinateSystem; this.probe.updateCoordinateSystem(); }
    this.probe.updateMatrixWorld(true);
    r.setRenderTarget(this.probeRT, f); r.clear(); r.render(this.scene, this.probe.children[f]);
    if (f === 5) {
      this.probeRT.texture.needsPMREMUpdate = true;
      for (const m of this.shiny || []) if (m.envMap !== this.probeRT.texture) { m.envMap = this.probeRT.texture; m.needsUpdate = true; }
    }
  }

  // ---------- every frame ----------

  setNight(on, hemi) {
    // Day: low sun through the windows. Night: the shadow light stands in for the ceiling panels, straight down and soft.
    this.night = on; const k = on ? 1.7 : 3.6;
    this.csm.lightDirection.copy(on ? new T.Vector3(0.16, -1, -0.12).normalize() : SUN);
    for (const l of this.lights) { l.intensity = k; l.color.copy(on ? kelvin(4000, 4400) : kelvin(5000)); l.shadow.radius = on ? 7 : 3.5; }
    this.room.setNight(on);
    this.sunPower.value = on ? 0.2 : k; hemi.intensity = this.assets.baked ? 0 : 0.6; this.scene.environmentIntensity = on ? 0.35 : 0.75;
  }

  before(dt, dist, calm, size, moving) {
    this.time.value += dt; this.frameNo++;
    const far = Math.ceil((dist + 26) / 6) * 6;
    if (far !== this.csm.maxFar || this.aspect !== this.camera.aspect) { this.aspect = this.camera.aspect; this.csm.maxFar = far; this.csm.updateFrustums(); }
    this.camera.updateMatrixWorld();
    if (moving || this.frameNo % 3 === 1) { this.csm.update(); this.renderer.shadowMap.needsUpdate = true; }
    this.sunView.value.copy(SUN).negate().transformDirection(this.camera.matrixWorldInverse);
    this.stepWater(calm);
    if (this.cinema) { this.drawProbe(); if (moving || this.frameNo % 2) this.drawMirror(size.x, size.y); }
  }
}
