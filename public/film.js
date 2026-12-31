// The film pipeline: ambient occlusion, contact shadows, light in the air, steam, heat haze,
// a touch of depth of field, bloom, ACES tone mapping, colour grading and edge smoothing.
import * as T from './vendor/three.module.js';
import { SUN, WINDOWS, NOISE } from './real.js';

const VS = 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const WORLD = `uniform sampler2D tDepth; uniform mat4 invVP; vec3 worldAt(vec2 q, float d){ vec4 p = invVP * vec4(vec3(q, d) * 2. - 1., 1.); return p.xyz / p.w; }
  float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }`;
const mat = (fragmentShader, uniforms, defines = {}) => new T.ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, blending: T.NoBlending });
const val = value => ({ value });

// A tiling 3D cloud, made once on the processor.
function cloud(n = 32) {
  const data = new Uint8Array(n ** 3), g = {}; let s = 11;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, grid = f => g[f] ||= Float32Array.from({ length: f ** 3 }, rnd);
  const at = (f, x, y, z) => {
    const a = grid(f), X = x * f / n, Y = y * f / n, Z = z * f / n, i = X | 0, j = Y | 0, k = Z | 0, e = t => t * t * (3 - 2 * t), fx = e(X - i), fy = e(Y - j), fz = e(Z - k);
    const v = (p, q, r) => a[((r % f) * f + (q % f)) * f + p % f], l = (p, q, t) => p + (q - p) * t;
    return l(l(l(v(i, j, k), v(i + 1, j, k), fx), l(v(i, j + 1, k), v(i + 1, j + 1, k), fx), fy), l(l(v(i, j, k + 1), v(i + 1, j, k + 1), fx), l(v(i, j + 1, k + 1), v(i + 1, j + 1, k + 1), fx), fy), fz);
  };
  for (let z = 0, p = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) data[p++] = 255 * (at(4, x, y, z) * 0.55 + at(8, x, y, z) * 0.3 + at(16, x, y, z) * 0.15);
  const t = new T.Data3DTexture(data, n, n, n);
  t.format = T.RedFormat; t.minFilter = t.magFilter = T.LinearFilter; t.wrapS = t.wrapT = t.wrapR = T.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

export class Film {
  constructor(renderer, scene, camera, kit) {
    Object.assign(this, { r: renderer, scene, camera, kit, cinema: kit.cinema, first: true });
    renderer.autoClear = true;
    const rt = (o = {}) => new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, depthBuffer: false, ...o });
    this.main = rt({ depthBuffer: true }); this.main.depthTexture = new T.DepthTexture(4, 4, T.UnsignedIntType);
    this.ao = rt({ type: T.UnsignedByteType }); this.ldr = rt({ type: T.UnsignedByteType });
    this.down = Array.from({ length: 5 }, () => rt());
    if (this.cinema) { this.air = rt(); }
    this.quad = new T.Mesh(new T.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const depth = val(this.main.depthTexture), invVP = this.invVP = val(new T.Matrix4());
    const px = this.px = val(new T.Vector2()), time = kit.time, cloudMap = val(cloud()), cam = this.camPos = val(new T.Vector3()), night = this.night = val(0);

    this.aoMat = mat(`varying vec2 u; ${WORLD} uniform vec2 px; uniform vec3 cam, toLight; uniform mat4 vp; uniform float scale;
      void main(){ float d = texture2D(tDepth, u).r; if (d >= 1.) { gl_FragColor = vec4(1.); return; }
        vec3 p = worldAt(u, d), r = worldAt(u + vec2(px.x, 0.), texture2D(tDepth, u + vec2(px.x, 0.)).r), l = worldAt(u - vec2(px.x, 0.), texture2D(tDepth, u - vec2(px.x, 0.)).r);
        vec3 t = worldAt(u + vec2(0., px.y), texture2D(tDepth, u + vec2(0., px.y)).r), b = worldAt(u - vec2(0., px.y), texture2D(tDepth, u - vec2(0., px.y)).r);
        vec3 dx = distance(r, p) < distance(l, p) ? r - p : p - l, dy = distance(t, p) < distance(b, p) ? t - p : p - b, n = normalize(cross(dx, dy));
        float dist = distance(p, cam), rad = scale * .75 / dist, a0 = ign(gl_FragCoord.xy) * 6.283, occ = 0.;
        for (int i = 0; i < TAPS; i++) { float f = (float(i) + .5) / float(TAPS), a = a0 + float(i) * 2.4; vec2 q = u + vec2(cos(a), sin(a)) * sqrt(f) * rad * vec2(px.x / px.y, 1.);
          vec3 v = worldAt(q, textureLod(tDepth, q, 0.).r) - p; float len2 = dot(v, v);
          occ += max(0., dot(v, n) / sqrt(len2 + .0001) - .08) * smoothstep(.75, .1, sqrt(len2)); }
        // contact shadow: a short walk through the depth picture towards the light
        float hit = 0., st = .3 / 7.; vec3 rp = p + n * .012;
        for (int i = 0; i < 7; i++) { rp -= toLight * -st; vec4 cp = vp * vec4(rp + toLight * st * (ign(gl_FragCoord.xy + 3.) - .5), 1.); vec2 cu = cp.xy / cp.w * .5 + .5; float sd = textureLod(tDepth, cu, 0.).r;
          vec3 sp = worldAt(cu, sd); float gap = distance(rp, cam) - distance(sp, cam); if (gap > .015 && gap < .22) { hit = 1. - float(i) / 9.; break; } }
        gl_FragColor = vec4(clamp(1. - occ * 2.4 / float(TAPS), 0., 1.), 1. - hit * smoothstep(0., .25, dot(n, toLight)), 0., 1.); }`,
    { tDepth: depth, invVP, px, cam, scale: this.scale = val(1), vp: this.vp = val(new T.Matrix4()), toLight: this.toLight = val(new T.Vector3()) }, { TAPS: this.cinema ? 14 : 8 });

    // Fog, sunbeams through the windows, lamp cones at night, and steam over the coffee table.
    if (this.cinema) this.airMat = mat(`precision highp sampler3D; varying vec2 u; ${WORLD}
      uniform vec3 cam, sun; uniform float time, night; uniform sampler3D tCloud; uniform float win[3];
      float sunAt(vec3 p){ float t = (p.x + 18.) / sun.x; if (t < 0.) return 0.; float y = p.y - sun.y * t, z = p.z - sun.z * t;
        if (y > 3.6) return .008; float s = 0.;
        for (int i = 0; i < 3; i++) s += smoothstep(1.5, 1.4, abs(z - win[i])) * smoothstep(1.3, 1.2, abs(y - 1.85)) * smoothstep(.015, .05, abs(abs(z - win[i]) - .5));
        return s; }
      float lamp(vec3 p, vec2 c){ float h = 4.6 - p.y; return smoothstep(h * .55 + .1, h * .2, length(p.xz - c)) / (1. + h * h * .35) * step(0., h); }
      vec2 box(vec3 o, vec3 d, vec3 a, vec3 b){ vec3 i = 1. / d, x = (a - o) * i, y = (b - o) * i, mn = min(x, y), mx = max(x, y); return vec2(max(max(mn.x, mn.y), mn.z), min(min(mx.x, mx.y), mx.z)); }
      void main(){ float dep = texture2D(tDepth, u).r; vec3 e = worldAt(u, dep), rd = e - cam; float len = length(rd); rd /= len; if (dep >= 1.) len = 200.;
        float j = ign(gl_FragCoord.xy + fract(time) * 60.), tr = 1.; vec3 li = vec3(0.);
        vec2 b = box(cam, rd, vec3(-18., 0., -12.), vec3(18., 3.6, 12.)); b.x = max(b.x, 0.); b.y = min(b.y, len);
        if (b.y > b.x) { float st = (b.y - b.x) / 20.;
          for (int i = 0; i < 20; i++) { vec3 p = cam + rd * (b.x + st * (float(i) + j));
            float n = texture(tCloud, p * .11 + vec3(time * .012, 0., time * .007)).r, den = (.35 + n * 1.3) * mix(1.15, .45, p.y / 4.8);
            vec3 c = mix(vec3(1., .86, .62) * sunAt(p) * 2.6 + vec3(.6, .72, .8) * .02, vec3(.45, .62, 1.) * sunAt(p) * .7 + vec3(.2, .3, .45) * .06, night);
            li += tr * c * den * st * .045; tr *= exp(-den * st * .003); } }
        vec2 s = box(cam, rd, vec3(-12.75, .55, 7.45), vec3(-11.25, 3.1, 8.95)); s.x = max(s.x, 0.); s.y = min(s.y, len);
        if (s.y > s.x) { float st = (s.y - s.x) / 14.;
          for (int i = 0; i < 14; i++) { vec3 p = cam + rd * (s.x + st * (float(i) + j)); float h = (p.y - .55) / 2.55;
            vec2 o = p.xz - vec2(-12., 8.2) - vec2(sin(p.y * 2.6 + time), cos(p.y * 2.1 + time * .8)) * .13 * h;
            float den = smoothstep(.1 + h * .42, 0., length(o)) * smoothstep(1., .35, h) * smoothstep(0., .06, h) * smoothstep(.33, .72, texture(tCloud, vec3(p.x, p.y - time * .42, p.z) * vec3(.75, .5, .75)).r + .12) * 1.1;
            li += tr * den * st * mix(vec3(.95), vec3(.6, .5, .42), night); tr *= exp(-den * st); } }
        gl_FragColor = vec4(li, tr); }`,
    { tDepth: depth, invVP, cam, time, night, sun: val(SUN), tCloud: cloudMap, win: val(WINDOWS) });

    this.downMat = mat(`varying vec2 u; uniform sampler2D t; uniform vec2 s; uniform float cut;
      vec3 g(vec2 o){ vec3 c = min(texture2D(t, u + o * s).rgb, vec3(12.)); float l = max(c.r, max(c.g, c.b)); return cut > 0. ? c * smoothstep(cut, cut * 1.8, l) / (1. + l * .12) : c; }
      void main(){ gl_FragColor = vec4((g(vec2(-1.)) + g(vec2(1.)) + g(vec2(-1., 1.)) + g(vec2(1., -1.))) * .2 + g(vec2(0.)) * .2, 1.); }`, { t: val(null), s: val(new T.Vector2()), cut: val(0) });
    this.upMat = mat(`varying vec2 u; uniform sampler2D t; uniform vec2 s;
      void main(){ vec3 c = texture2D(t, u).rgb * 4.; for (int i = 0; i < 4; i++) { float a = float(i) * 1.5708; vec2 d = vec2(cos(a), sin(a)); c += texture2D(t, u + d * s).rgb * 2. + texture2D(t, u + (d + d.yx * vec2(-1., 1.)) * s).rgb; } gl_FragColor = vec4(c / 16., 1.); }`, { t: val(null), s: val(new T.Vector2()) });
    this.upMat.blending = T.AdditiveBlending; this.upMat.transparent = true;

    this.mix = mat(`varying vec2 u; ${WORLD} ${NOISE} uniform sampler2D tMain, tAO, tBloom, tAir; uniform vec2 px; uniform vec3 cam; uniform float time, heat, focus, night, expo;
      vec3 aces(vec3 v){ v = mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777) * v; vec3 a = v * (v + .0245786) - .000090537, b = v * (.983729 * v + .4329510) + .238081;
        return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602) * (a / b), 0., 1.); }
      void main(){ vec2 q = u; float d = texture2D(tDepth, u).r; vec3 w = worldAt(u, d);
      #ifdef CINEMA
        // hot air above the server racks: bends whatever is behind it
        vec3 rd = normalize(w - cam); float th = (-11.1 - cam.z) / rd.z; vec3 hp = cam + rd * th;
        float hm = step(0., th) * step(w.z, -10.95) * smoothstep(8.4, 9.4, hp.x) * smoothstep(17.6, 16.6, hp.x) * smoothstep(2.35, 2.8, hp.y) * smoothstep(5.2, 3., hp.y) * heat;
        q += (vec2(vnoise(hp.xy * vec2(5., 3.5) - vec2(0., time * 3.)), vnoise(hp.xy * vec2(6., 4.) + vec2(9., -time * 3.4))) - .5) * hm * .32 / max(8., distance(cam, hp));
        vec3 c = texture2D(tMain, q).rgb;
      #else
        vec3 c = texture2D(tMain, q).rgb;
      #endif
        if (focus > 0.) { float far = distance(w, cam), blurPx = clamp(abs(far - focus) / far * 3.2 - .55, 0., 1.6);
          if (blurPx > .05) { vec3 s = c * 2.; for (int i = 0; i < 6; i++) { float a = float(i) * 1.047 + .4; s += min(textureLod(tMain, q + vec2(cos(a), sin(a)) * px * blurPx, 0.).rgb, vec3(4.)); } c = s / 8.; } }
        if (d < 1.) { vec2 o = px * 2.; vec2 sh = (texture2D(tAO, u + o * vec2(-.5)).rg + texture2D(tAO, u + o * vec2(1.5, -.5)).rg + texture2D(tAO, u + o * vec2(-.5, 1.5)).rg + texture2D(tAO, u + o * vec2(1.5)).rg) * .25; float ao = sh.r; ao = mix(ao, 1., step(w.y, -.02)); c *= mix(vec3(.12, .1, .09), vec3(1.), ao) * mix(.62, 1., sh.g); }
      #ifdef CINEMA
        vec4 air = (texture2D(tAir, u + px * vec2(-1.)) + texture2D(tAir, u + px * vec2(3., -1.)) + texture2D(tAir, u + px * vec2(-1., 3.)) + texture2D(tAir, u + px * vec2(3.))) * .25; c = c * air.a + air.rgb;
      #endif
        // height fog: thickest at the floor, solved exactly along the ray
        { vec3 fr = normalize(w - cam); float y0 = clamp(w.y, 0., 3.), inside = step(abs(w.x), 18.4) * step(abs(w.z), 12.4) * step(d, .99999);
          float od = (exp(-1.5 * y0) - exp(-4.5)) / 1.5 / max(.18, abs(fr.y)); c = mix(c, mix(vec3(.6, .62, .6), vec3(.12, .11, .1), night), (1. - exp(-od * .014)) * inside); }
        c += texture2D(tBloom, u).rgb * mix(.07, .1, night);
        c = aces(c * expo);
        // grade: cool shadows, warm highlights, a little extra contrast and colour
        float l = dot(c, vec3(.2126, .7152, .0722)); c = mix(vec3(l), c, 1.02); c += mix(vec3(-.003, .001, .005), vec3(.007, .002, -.006), smoothstep(0., .7, l));
        c = mix(c, c * c * (3. - 2. * c), .1); vec2 vg = (u - .5) * 1.1; c *= 1. - dot(vg, vg) * .14;
        c = mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(.41667)) - .055, step(.0031308, c));
        gl_FragColor = vec4(c + (ign(gl_FragCoord.xy + 5.) - .5) / 128., 1.); }`,
    { tMain: val(this.main.texture), tAO: val(this.ao.texture), tBloom: val(this.down[0].texture), tAir: val(this.air?.texture), tDepth: depth, invVP, px, cam, time, heat: this.heat = val(0), focus: this.focus = val(0), night, expo: this.expo = val(1) }, this.cinema ? { CINEMA: 1 } : {});

    this.smooth = rt({ type: T.UnsignedByteType }); this.quality = 1;
    // Enlarge with a five-tap bicubic, then sharpen by local contrast so flat areas stay clean.
    this.sharpen = mat(`varying vec2 u; uniform sampler2D t; uniform vec2 size; uniform float amount;
      void main(){ vec2 p = u * size, c = floor(p - .5) + .5, f = p - c, w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f), w12 = w1 + w2;
        vec2 a = (c - 1.) / size, b = (c + w2 / w12) / size, d = (c + 2.) / size;
        vec4 s = vec4(texture2D(t, vec2(b.x, a.y)).rgb, 1.) * w12.x * w0.y + vec4(texture2D(t, vec2(a.x, b.y)).rgb, 1.) * w0.x * w12.y + vec4(texture2D(t, b).rgb, 1.) * w12.x * w12.y + vec4(texture2D(t, vec2(d.x, b.y)).rgb, 1.) * w3.x * w12.y + vec4(texture2D(t, vec2(b.x, d.y)).rgb, 1.) * w12.x * w3.y;
        vec3 m = s.rgb / s.a; vec2 e = 1. / size; vec3 n = texture2D(t, u + vec2(0., e.y)).rgb, o = texture2D(t, u - vec2(0., e.y)).rgb, l = texture2D(t, u - vec2(e.x, 0.)).rgb, r = texture2D(t, u + vec2(e.x, 0.)).rgb;
        vec3 lo = min(m, min(min(n, o), min(l, r))), hi = max(m, max(max(n, o), max(l, r))); vec3 k = sqrt(clamp(min(lo, 1. - hi) / max(hi, .001), 0., 1.)) * amount;
        gl_FragColor = vec4(clamp(m + (m * 4. - n - o - l - r) * k * .25, lo, hi), 1.); }`, { t: val(this.smooth.texture), size: this.inner = val(new T.Vector2()), amount: val(0.75) });
    this.edge = mat(`varying vec2 u; uniform sampler2D t; uniform vec2 px; float L(vec3 c){ return dot(c, vec3(.299, .587, .114)); }
      void main(){ vec3 m = texture2D(t, u).rgb; float a = L(texture2D(t, u - px).rgb), b = L(texture2D(t, u + vec2(px.x, -px.y)).rgb), c = L(texture2D(t, u + vec2(-px.x, px.y)).rgb), d = L(texture2D(t, u + px).rgb), e = L(m);
        float lo = min(e, min(min(a, b), min(c, d))), hi = max(e, max(max(a, b), max(c, d))); if (hi - lo < max(.09, hi * .24)) { gl_FragColor = vec4(m, 1.); return; }
        vec2 g = vec2(-((a + b) - (c + d)), (a + c) - (b + d)); float k = 1. / (min(abs(g.x), abs(g.y)) + max((a + b + c + d) * .03125, .0078)); g = clamp(g * k, -3., 3.) * px;
        vec3 A = .5 * (texture2D(t, u - g / 6.).rgb + texture2D(t, u + g / 6.).rgb), B = A * .5 + .25 * (texture2D(t, u - g * .5).rgb + texture2D(t, u + g * .5).rgb); float l = L(B);
        gl_FragColor = vec4(l < lo || l > hi ? A : B, 1.); }`, { t: val(this.ldr.texture), px });
  }

  setSize() {
    const s = this.r.getDrawingBufferSize(new T.Vector2()), w = Math.ceil(s.x * this.quality), h = Math.ceil(s.y * this.quality);
    if (this.w === w && this.h === h) return;
    this.w = w; this.h = h; this.px.value.set(1 / w, 1 / h);
    this.inner.value.set(w, h); this.smooth.setSize(w, h); this.main.setSize(w, h); this.ldr.setSize(w, h); this.ao.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    this.air?.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
    this.down.forEach((d, i) => d.setSize(Math.max(2, w >> i + 1), Math.max(2, h >> i + 1)));
  }

  pass(m, target) { this.quad.material = m; this.r.setRenderTarget(target); this.r.render(this.quad, this.flat); }

  render(movers, dt, calm) {
    const { r, scene, camera: c } = this; this.setSize();
    const vp = new T.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    this.invVP.value.copy(vp).invert(); this.camPos.value.copy(c.position); this.scale.value = 1 / Math.tan(c.fov * Math.PI / 360) / 2;
    this.vp.value.copy(vp); this.toLight.value.copy(this.kit.csm.lightDirection).negate();
    r.setRenderTarget(this.main); r.render(scene, c);

    if (this.cinema) this.pass(this.airMat, this.air);
    this.pass(this.aoMat, this.ao);
    const dn = this.downMat.uniforms;
    this.down.forEach((d, i) => { const from = i ? this.down[i - 1] : this.main; dn.t.value = from.texture; dn.s.value.set(1 / from.width, 1 / from.height); dn.cut.value = i ? 0 : 1.6; this.pass(this.downMat, d); });
    r.autoClear = false;
    for (let i = this.down.length - 1; i > 0; i--) { const d = this.down[i]; this.upMat.uniforms.t.value = d.texture; this.upMat.uniforms.s.value.set(1 / d.width, 1 / d.height); this.pass(this.upMat, this.down[i - 1]); }
    r.autoClear = true;
    this.pass(this.mix, this.ldr); this.pass(this.edge, this.smooth); this.pass(this.sharpen, null);

  }

  track() { return []; }
}
