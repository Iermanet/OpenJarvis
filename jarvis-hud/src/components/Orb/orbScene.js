// Offline 3D particle orb (three.js 0.180.0, bundled by Vite — no CDN, no network).
// Adapted from the J.A.R.V.I.S. scene: orb particles + glowing core + HUD rings.
// Renders on a transparent canvas (additive blending) so it composes over any
// theme; the bloom halo is faked with a CSS drop-shadow on the canvas.
import * as THREE from 'three';

// Simplex noise 3D (Ashima Arts / Stefan Gustavson, MIT)
const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.0-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;vec4 s1=floor(b1)*2.0+1.0;vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const SOFT_DOT = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d);
  a = a * a * 1.4 + smoothstep(0.18, 0.0, d) * 0.6;
  gl_FragColor = vec4(uColor, a * vAlpha);
}`;

const gauss = () => {
  let u = 0;
  let v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));

const BASE_COLOR = '#7df9ff';
const ERROR_COLOR = '#ff8a8a';

function dotsMaterial(color, uniforms) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uOpacity: { value: 1 },
      uPx: { value: 1 },
      uColor: { value: new THREE.Color(color) },
      ...uniforms,
    },
    vertexShader: /* glsl */ `
      attribute float aAlpha; attribute float aSize;
      uniform float uOpacity; uniform float uPx;
      varying float vAlpha;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uPx * (12.0 / -mv.z);
        vAlpha = aAlpha * uOpacity;
      }`,
    fragmentShader: SOFT_DOT,
  });
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.18, 'rgba(255,255,255,.45)');
  gr.addColorStop(0.45, 'rgba(255,255,255,.08)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr;
  x.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/**
 * Create the orb scene bound to a canvas.
 * @param {HTMLCanvasElement} canvas
 * @param {{ color?: string, count?: number, dprCap?: number, animate?: boolean }} [options]
 */
export function createOrbScene(canvas, options = {}) {
  const opts = {
    color: BASE_COLOR,
    count: 6000,
    dprCap: 1.75,
    animate: true,
    ...options,
  };

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch {
    return null;
  }

  const px = Math.min(window.devicePixelRatio || 1, opts.dprCap);
  renderer.setPixelRatio(px);
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
  camera.position.set(0, 0, 8);

  const group = new THREE.Group();
  scene.add(group);

  // ---------- orb particles ----------
  const N = Math.max(1200, opts.count | 0);
  const orbUniforms = {
    uTime: { value: 0 },
    uLevel: { value: 0 },
    uAwake: { value: 0 },
    uThink: { value: 0 },
    uSwirl: { value: 0 },
    uPx: { value: px },
    uColor: { value: new THREE.Color(opts.color) },
  };

  const dirArr = new Float32Array(N * 3);
  const rndArr = new Float32Array(N);
  const shellArr = new Float32Array(N);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const th = golden * i;
    const j = 0.035;
    const v = new THREE.Vector3(
      Math.cos(th) * r + gauss() * j,
      y + gauss() * j,
      Math.sin(th) * r + gauss() * j,
    ).normalize();
    dirArr[i * 3] = v.x;
    dirArr[i * 3 + 1] = v.y;
    dirArr[i * 3 + 2] = v.z;
    rndArr[i] = Math.random();
    const k = Math.random();
    shellArr[i] = k < 0.78 ? 1 + gauss() * 0.012 : k < 0.94 ? Math.pow(Math.random(), 0.6) * 0.95 : 1 + Math.random() * 0.22;
  }

  const orbGeo = new THREE.BufferGeometry();
  orbGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  orbGeo.setAttribute('aDir', new THREE.BufferAttribute(dirArr, 3));
  orbGeo.setAttribute('aRand', new THREE.BufferAttribute(rndArr, 1));
  orbGeo.setAttribute('aShell', new THREE.BufferAttribute(shellArr, 1));
  orbGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 50);

  const orbMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: orbUniforms,
    vertexShader: /* glsl */ `
      ${NOISE}
      uniform float uTime, uLevel, uAwake, uThink, uSwirl, uPx;
      attribute vec3 aDir; attribute float aRand; attribute float aShell;
      varying float vAlpha;
      vec3 rotY(vec3 p, float a){ float c=cos(a), s=sin(a); return vec3(c*p.x+s*p.z, p.y, -s*p.x+c*p.z); }
      void main(){
        vec3 d = rotY(aDir, uSwirl * (0.35 + 0.9 * (1.0 - abs(aDir.y))) + aRand * 0.02);
        float t = uTime;
        float n1 = snoise(d * 1.6 + vec3(0.0, t * 0.22, t * 0.13));
        float n2 = snoise(d * 4.2 - vec3(t * 0.45));
        float amp = 0.045 + uLevel * 0.55 + uThink * 0.12;
        float r = 1.0 + n1 * amp + n2 * amp * 0.38;
        r += sin(d.y * 11.0 - t * 7.0) * uLevel * 0.035;
        r += sin(d.x * 7.0 + d.z * 7.0 + t * 3.0) * uThink * 0.03;
        float base = mix(0.42, 1.0, uAwake) * 1.6;
        vec3 p = d * r * aShell * base;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float nz = (modelViewMatrix * vec4(d, 0.0)).z;
        float facing = 0.18 + 0.82 * smoothstep(-0.7, 0.9, nz);
        float rim = pow(1.0 - abs(nz), 3.0) * 0.55;
        float peak = max(n1, 0.0) * (uLevel * 1.4 + uThink * 0.5);
        float inner = aShell < 0.97 ? 0.45 : 1.0;
        vAlpha = (facing + rim + peak) * inner * (0.35 + 0.4 * aRand) * mix(0.5, 0.42, uAwake);
        gl_PointSize = (0.8 + aRand * 1.3 + uLevel * 1.1 + peak * 1.0) * uPx * (12.0 / -mv.z);
      }`,
    fragmentShader: SOFT_DOT,
  });
  const orbPoints = new THREE.Points(orbGeo, orbMat);
  group.add(orbPoints);

  // ---------- inner glow + outer halo ----------
  const glowTex = glowTexture();
  const core = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex,
    color: new THREE.Color(opts.color),
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    opacity: 0.2,
  }));
  core.scale.setScalar(3);
  group.add(core);

  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex,
    color: new THREE.Color(opts.color),
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    opacity: 0.12,
  }));
  halo.scale.setScalar(6.5);
  group.add(halo);

  // ---------- HUD rings ----------
  const rings = [];
  [
    [2.25, 0.35, 0.0, 520, 0.12],
    [2.55, -0.25, 0.6, 440, -0.08],
    [3.05, 1.2, 0.2, 660, 0.05],
  ].forEach(([R, tiltX, tiltZ, count, speed], k) => {
    const pos = new Float32Array(count * 3);
    const a = new Float32Array(count);
    const s = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const th = (i / count) * Math.PI * 2;
      pos[i * 3] = Math.cos(th) * R;
      pos[i * 3 + 1] = 0;
      pos[i * 3 + 2] = Math.sin(th) * R;
      const seg = Math.floor((i / count) * (k === 2 ? 90 : 24));
      const on = k === 2 ? seg % 2 === 0 : (seg * 7919) % 5 !== 0;
      a[i] = on ? (k === 2 ? 0.35 : 0.5) : 0.0;
      s[i] = k === 2 ? 1.0 : 1.4;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(a, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(s, 1));
    const mat = dotsMaterial(opts.color);
    mat.uniforms.uPx.value = px;
    const pts = new THREE.Points(geo, mat);
    const holder = new THREE.Group();
    holder.rotation.set(tiltX, 0, tiltZ);
    holder.add(pts);
    group.add(holder);
    rings.push({ pts, mat, speed, holder });
  });

  // ---------- animated state ----------
  const S = {
    awake: 0,
    awakeT: 1,
    think: 0,
    thinkT: 0,
    level: 0,
    levelT: 0,
    swirl: 0,
    responding: false,
    color: new THREE.Color(opts.color),
    colorT: new THREE.Color(opts.color),
  };
  const errorColor = new THREE.Color(ERROR_COLOR);

  const clock = new THREE.Clock();
  let time = 0;
  let rafId = 0;
  let running = false;
  let width = 0;
  let height = 0;

  function resize(w, h) {
    if (!w || !h) return;
    width = w;
    height = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function renderFrame() {
    const dt = Math.min(clock.getDelta(), 0.05);

    S.awake = damp(S.awake, S.awakeT, 1.6, dt);
    S.think = damp(S.think, S.thinkT, 3, dt);
    const autoLevel = S.responding ? Math.max(0, Math.sin(time * 7.5) * 0.5 + 0.35) : 0;
    S.level = damp(S.level, Math.max(S.levelT, autoLevel), S.levelT > S.level ? 18 : 9, dt);
    S.swirl += dt * (0.06 + S.think * 1.6 + S.level * 0.25);
    S.color.lerp(S.colorT, 1 - Math.exp(-4 * dt));

    time += dt;
    orbUniforms.uTime.value = time;
    orbUniforms.uLevel.value = S.level;
    orbUniforms.uAwake.value = S.awake;
    orbUniforms.uThink.value = S.think;
    orbUniforms.uSwirl.value = S.swirl;
    orbUniforms.uColor.value.copy(S.color);
    core.material.color.copy(S.color);
    halo.material.color.copy(S.color);

    group.rotation.y += dt * (0.08 + S.think * 0.35);
    group.rotation.x = Math.sin(time * 0.13) * 0.18;
    group.scale.setScalar(1 + Math.sin(time * 1.4) * 0.015 * (1 - S.awake * 0.5));

    core.material.opacity = 0.04 + S.awake * 0.06 + S.level * 0.22 + S.think * 0.06;
    core.scale.setScalar(1.4 + S.awake * 1.2 + S.level * 1.5);
    halo.material.opacity = 0.06 + S.awake * 0.05 + S.level * 0.1 + S.think * 0.05;

    rings.forEach((r, k) => {
      r.pts.rotation.y += dt * r.speed * (1 + S.think * 6 + S.level * 2);
      r.mat.uniforms.uOpacity.value = S.awake * (0.55 + S.level * 0.6 + S.think * 0.4) * (k === 2 ? 0.9 : 1);
      r.mat.uniforms.uColor.value.copy(S.color);
    });

    renderer.render(scene, camera);
  }

  function loop() {
    rafId = requestAnimationFrame(loop);
    renderFrame();
  }

  function start() {
    if (running) return;
    running = true;
    clock.getDelta();
    if (opts.animate) loop();
    else renderFrame();
  }

  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function setState(next) {
    if (next === 'thinking') {
      S.thinkT = 1;
      S.responding = false;
      S.levelT = 0;
      S.colorT.copy(new THREE.Color(opts.color));
    } else if (next === 'responding' || next === 'active') {
      S.thinkT = 0.35;
      S.responding = true;
      S.colorT.copy(new THREE.Color(opts.color));
    } else if (next === 'error') {
      S.thinkT = 0.6;
      S.responding = false;
      S.levelT = 0;
      S.colorT.copy(errorColor);
    } else {
      S.thinkT = 0;
      S.responding = false;
      S.levelT = 0;
      S.colorT.copy(new THREE.Color(opts.color));
    }
  }

  function dispose() {
    stop();
    orbGeo.dispose();
    orbMat.dispose();
    glowTex.dispose();
    core.material.dispose();
    halo.material.dispose();
    rings.forEach((r) => {
      r.pts.geometry.dispose();
      r.mat.dispose();
    });
    renderer.dispose();
  }

  return {
    setState,
    setLevel(value) {
      S.levelT = Math.min(1, Math.max(0, value));
    },
    resize,
    setRunning(next) {
      if (next) start();
      else stop();
    },
    renderOnce: renderFrame,
    dispose,
    get size() {
      return { width, height };
    },
  };
}
