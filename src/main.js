import {
  WebGLRenderer, Scene, PerspectiveCamera, InstancedMesh, BoxGeometry,
  MeshStandardMaterial, Object3D, Color, AmbientLight, DirectionalLight,
  PointLight, FogExp2, PMREMGenerator, ACESFilmicToneMapping, SRGBColorSpace,
  Euler, Quaternion, Vector3, Matrix4
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import Lenis from 'lenis';
import * as VOX from './shapes-data.js';

const N = 2000;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Smooth scroll ---------- */
let lenis = null;
if (!reduceMotion) {
  lenis = new Lenis({ lerp: 0.09, smoothWheel: true });
  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener('click', (e) => {
      const id = a.getAttribute('href');
      if (id.length < 2) return;
      const el = document.querySelector(id);
      if (!el) return;
      e.preventDefault();
      lenis.scrollTo(el, { offset: -70 });
    });
  });
}

/* ---------- WebGL check ---------- */
const canvas = document.getElementById('scene');
let renderer;
try {
  renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  renderer = null;
}
if (!renderer) {
  document.documentElement.classList.add('no-webgl');
  const loop = (t) => { lenis && lenis.raf(t); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
} else {
  start();
}

function start() {
  document.documentElement.classList.add('has-webgl');
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0x000000, 1);

  const scene = new Scene();
  scene.fog = new FogExp2(0x000000, 0.045);
  const camera = new PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(0, 0, 12);

  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  scene.add(new AmbientLight(0xffffff, 0.35));
  const key = new DirectionalLight(0xffffff, 1.6);
  key.position.set(5, 6, 8);
  scene.add(key);
  const blue = new PointLight(0x3d5afe, 60, 30, 1.6);
  blue.position.set(-5, -3, 4);
  scene.add(blue);
  const rim = new PointLight(0x8aa0ff, 25, 25, 1.6);
  rim.position.set(4, -2, -5);
  scene.add(rim);

  /* ---------- Instanced cubes ---------- */
  const geo = new BoxGeometry(1, 1, 1);
  const mat = new MeshStandardMaterial({ roughness: 0.32, metalness: 0.55, envMapIntensity: 0.9 });
  const mesh = new InstancedMesh(geo, mat, N);
  scene.add(mesh);

  const rnd = mulberry(20180);
  const palette = [new Color('#ffffff'), new Color('#f0f0f0'), new Color('#3d5afe'), new Color('#6b6b6b')];
  const delay = new Float32Array(N);
  const burst = new Float32Array(N * 3);
  const spinAxis = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const r = rnd();
    const c = r < 0.7 ? palette[0] : r < 0.8 ? palette[1] : r < 0.94 ? palette[2] : palette[3];
    mesh.setColorAt(i, c);
    delay[i] = rnd() * 0.35;
    const v = randomUnit(rnd);
    burst[i * 3] = v[0]; burst[i * 3 + 1] = v[1]; burst[i * 3 + 2] = v[2] * 0.6;
    spinAxis[i * 3] = rnd() * 6 - 3; spinAxis[i * 3 + 1] = rnd() * 6 - 3; spinAxis[i * 3 + 2] = rnd() * 6 - 3;
  }
  mesh.instanceColor.needsUpdate = true;

  /* ---------- Shapes (normalized ~ -1..1) ---------- */
  const shapes = buildShapes(rnd);

  /* ---------- Anchors from DOM ---------- */
  const anchorEls = [...document.querySelectorAll('[data-shape]')];
  let view = { halfH: 1, halfW: 1, mobile: false };

  function layoutFor(el) {
    const shape = shapes[el.dataset.shape];
    const fx = parseFloat(el.dataset.x || '0');
    const fy = parseFloat(el.dataset.y || '0');
    const fs = parseFloat(el.dataset.s || '0.6');
    if (view.mobile) {
      const my = parseFloat(el.dataset.my || el.dataset.y || '0');
      return { shape, x: 0, y: my * view.halfH, s: Math.min(fs * view.halfH, view.halfW * 0.82) * (shape.mScale || 1) };
    }
    return { shape, x: fx * view.halfW, y: fy * view.halfH, s: fs * view.halfH };
  }
  let anchors = [];
  function measure() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    view.halfH = Math.tan((camera.fov * Math.PI) / 360) * camera.position.z;
    view.halfW = view.halfH * camera.aspect;
    view.mobile = w < 860;
    anchors = anchorEls.map((el) => ({ el, ...layoutFor(el) }));
  }
  measure();
  window.addEventListener('resize', measure);

  function anchorCenter(a) {
    const r = a.el.getBoundingClientRect();
    return r.top + Math.min(r.height, window.innerHeight) / 2;
  }

  /* ---------- Pointer parallax ---------- */
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  window.addEventListener('pointermove', (e) => {
    pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
  }, { passive: true });

  /* ---------- Frame loop ---------- */
  const dummy = new Object3D();
  const pa = new Vector3(), pb = new Vector3(), ps = new Vector3();
  const eu = new Euler();
  const ra = new Matrix4(), rb = new Matrix4();
  const introStart = performance.now();
  const INTRO = reduceMotion ? 0 : 2600;
  const scatter = shapes.scatter;

  function frame(now) {
    lenis && lenis.raf(now);
    const time = reduceMotion ? 0 : now / 1000;

    // Which pair of anchors brackets the middle of the viewport?
    const mid = window.innerHeight / 2;
    let ia = 0, ib = 0, t = 0;
    const centers = anchors.map(anchorCenter);
    if (mid <= centers[0]) { ia = ib = 0; }
    else if (mid >= centers[centers.length - 1]) { ia = ib = centers.length - 1; }
    else {
      for (let k = 0; k < centers.length - 1; k++) {
        if (mid >= centers[k] && mid < centers[k + 1]) {
          ia = k; ib = k + 1;
          t = (mid - centers[k]) / (centers[k + 1] - centers[k]);
          break;
        }
      }
    }
    // hold each shape while its section is centered
    t = smooth(clamp01((t - 0.28) / 0.44));

    const A = anchors[ia], B = anchors[ib];
    A.shape.rot(time, ra);
    B.shape.rot(time, rb);
    const cubeA = A.shape.cube * A.s, cubeB = B.shape.cube * B.s;
    const introT = INTRO ? clamp01((now - introStart) / INTRO) : 1;

    pointer.x += (pointer.tx - pointer.x) * 0.05;
    pointer.y += (pointer.ty - pointer.y) * 0.05;
    mesh.rotation.y = pointer.x * 0.18;
    mesh.rotation.x = pointer.y * 0.12;

    for (let i = 0; i < N; i++) {
      A.shape.get(i, time, pa); pa.applyMatrix4(ra).multiplyScalar(A.s); pa.x += A.x; pa.y += A.y;
      B.shape.get(i, time, pb); pb.applyMatrix4(rb).multiplyScalar(B.s); pb.x += B.x; pb.y += B.y;

      const ti = smooth(clamp01((t - delay[i]) / 0.65));
      const chaos = Math.sin(Math.PI * ti);
      const bx = burst[i * 3], by = burst[i * 3 + 1], bz = burst[i * 3 + 2];
      const amp = chaos * 1.0;
      let x = pa.x + (pb.x - pa.x) * ti + bx * amp;
      let y = pa.y + (pb.y - pa.y) * ti + by * amp;
      let z = pa.z + (pb.z - pa.z) * ti + bz * amp;
      let size = cubeA + (cubeB - cubeA) * ti;
      let tumble = chaos;

      if (introT < 1) {
        const k = smooth(clamp01((introT - delay[i] * 1.4) / 0.5));
        scatter.get(i, time, ps);
        ps.multiplyScalar(view.halfH * 1.4);
        x = ps.x + (x - ps.x) * k;
        y = ps.y + (y - ps.y) * k;
        z = ps.z + (z - ps.z) * k;
        tumble = Math.max(tumble, 1 - k);
      }

      dummy.position.set(x, y, z);
      eu.set(
        spinAxis[i * 3] * tumble + time * 0.4 * tumble,
        spinAxis[i * 3 + 1] * tumble,
        spinAxis[i * 3 + 2] * tumble
      );
      dummy.quaternion.setFromEuler(eu);
      dummy.scale.setScalar(size);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;

    blue.position.x = -5 + Math.sin(time * 0.4) * 2;
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

/* ================= Shapes ================= */
function buildShapes(rnd) {
  const shapes = {};

  // Voxel shapes from images: gentle sway so they stay readable
  const vox = (data, cube, swayAmt = 0.35) => ({
    cube: data.step * 0.82,
    get(i, _t, out) { const p = data.p; out.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); return out; },
    rot(t, m) { m.makeRotationFromEuler(new Euler(Math.sin(t * 0.35) * 0.12, Math.sin(t * 0.5) * swayAmt, 0)); }
  });
  shapes.logo = vox(VOX.logo);
  shapes.hundred = vox(VOX.hundred, 0, 0.28);
  shapes.browser = vox(VOX.browser);
  shapes.browser.rot = (t, m) => m.makeRotationFromEuler(new Euler(0.18 + Math.sin(t * 0.4) * 0.08, -0.45 + Math.sin(t * 0.5) * 0.25, 0));

  const fromArray = (arr, cube, rot, mScale) => ({
    cube, mScale,
    get(i, _t, out) { out.set(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]); return out; },
    rot
  });
  const spinY = (speed, tiltX = 0.35) => (t, m) => m.makeRotationFromEuler(new Euler(tiltX, t * speed, 0));

  // Database: three stacked discs
  {
    const a = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const disc = i % 3;
      const yc = (disc - 1) * 0.7;
      const r = rnd();
      const ang = rnd() * Math.PI * 2;
      let x, y, z;
      if (r < 0.55) { // side wall
        x = Math.cos(ang) * 0.82; z = Math.sin(ang) * 0.82; y = yc + (rnd() - 0.5) * 0.36;
      } else if (r < 0.85) { // top cap
        const rr = Math.sqrt(rnd()) * 0.82;
        x = Math.cos(ang) * rr; z = Math.sin(ang) * rr; y = yc + 0.18;
      } else { // data rows on side
        x = Math.cos(ang) * 0.86; z = Math.sin(ang) * 0.86; y = yc + (Math.floor(rnd() * 3) - 1) * 0.11;
      }
      a[i * 3] = x; a[i * 3 + 1] = y; a[i * 3 + 2] = z;
    }
    shapes.database = fromArray(a, 0.042, spinY(0.35, 0.42));
  }

  // AI core: sphere shell + three orbit rings
  {
    const a = new Float32Array(N * 3);
    const shell = Math.floor(N * 0.58);
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < shell; i++) {
      const y = 1 - (i / (shell - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const th = golden * i;
      a[i * 3] = Math.cos(th) * r * 0.62; a[i * 3 + 1] = y * 0.62; a[i * 3 + 2] = Math.sin(th) * r * 0.62;
    }
    const tilts = [[0.3, 0], [1.2, 0.8], [-0.9, -0.6]].map(([x, y]) => new Matrix4().makeRotationFromEuler(new Euler(x, y, 0)));
    const ringAng = new Float32Array(N), ringR = new Float32Array(N);
    for (let i = shell; i < N; i++) {
      ringAng[i] = rnd() * Math.PI * 2;
      ringR[i] = 0.95 + (rnd() - 0.5) * 0.06;
    }
    const base = a;
    shapes.brain = {
      cube: 0.036,
      get(i, t, out) {
        if (i >= shell) { // rings orbit the core
          const k = i % 3;
          const ang = ringAng[i] + t * (0.5 + k * 0.2);
          out.set(Math.cos(ang) * ringR[i], 0, Math.sin(ang) * ringR[i]).applyMatrix4(tilts[k]);
        } else {
          out.set(base[i * 3], base[i * 3 + 1], base[i * 3 + 2]);
          const pulse = 1 + Math.sin(t * 2 + base[i * 3 + 1] * 6) * 0.03;
          out.multiplyScalar(pulse);
        }
        return out;
      },
      rot: spinY(0.18, 0.2)
    };
  }

  // Workflow graph (n8n): nodes connected by curved links
  {
    const nodes = [[-0.95, 0.35, 0], [-0.25, -0.45, 0.15], [0.35, 0.5, -0.1], [1.0, -0.2, 0.1], [0.3, -0.95, -0.2]];
    const links = [[0, 1], [0, 2], [1, 2], [2, 3], [1, 4], [4, 3]];
    const a = new Float32Array(N * 3);
    const nodeCount = Math.floor(N * 0.55);
    for (let i = 0; i < N; i++) {
      if (i < nodeCount) {
        const n = nodes[i % nodes.length];
        const v = randomUnit(rnd);
        const r = (i % nodes.length === 2 ? 0.3 : 0.22) * Math.cbrt(rnd() * 0.3 + 0.7);
        a[i * 3] = n[0] + v[0] * r; a[i * 3 + 1] = n[1] + v[1] * r; a[i * 3 + 2] = n[2] + v[2] * r;
      } else {
        const l = links[i % links.length];
        const p = nodes[l[0]], q = nodes[l[1]];
        const s = rnd();
        const bow = Math.sin(Math.PI * s) * 0.12;
        a[i * 3] = p[0] + (q[0] - p[0]) * s;
        a[i * 3 + 1] = p[1] + (q[1] - p[1]) * s + bow;
        a[i * 3 + 2] = p[2] + (q[2] - p[2]) * s + bow;
      }
    }
    const base = a;
    shapes.graph = {
      cube: 0.036,
      get(i, t, out) {
        out.set(base[i * 3], base[i * 3 + 1], base[i * 3 + 2]);
        if (i >= nodeCount) { // data pulses travel along links
          const wave = Math.sin(t * 3 - i * 0.05);
          out.z += wave > 0.92 ? 0.06 : 0;
        }
        return out;
      },
      rot: (t, m) => m.makeRotationFromEuler(new Euler(0.25 + Math.sin(t * 0.3) * 0.1, Math.sin(t * 0.35) * 0.5, 0))
    };
  }

  // Double helix (portfolio)
  {
    const a = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const s = i / N;
      const y = (s - 0.5) * 3.2;
      const ang = s * Math.PI * 7;
      const strand = i % 5;
      if (strand < 2) {
        const off = strand ? Math.PI : 0;
        a[i * 3] = Math.cos(ang + off) * 0.7; a[i * 3 + 1] = y; a[i * 3 + 2] = Math.sin(ang + off) * 0.7;
      } else if (strand < 4) {
        const u = rnd() * 2 - 1;
        a[i * 3] = Math.cos(ang) * 0.7 * u; a[i * 3 + 1] = y; a[i * 3 + 2] = Math.sin(ang) * 0.7 * u;
      } else {
        const v = randomUnit(rnd);
        a[i * 3] = v[0] * 1.6; a[i * 3 + 1] = y + v[1] * 0.3; a[i * 3 + 2] = v[2] * 1.6;
      }
    }
    shapes.helix = fromArray(a, 0.03, (t, m) => m.makeRotationFromEuler(new Euler(0.15, t * 0.25, 0.35)), 0.55);
  }

  // Undulating surface (workflow / alur kerja)
  {
    const side = Math.ceil(Math.sqrt(N));
    shapes.wave = {
      cube: 0.034,
      get(i, t, out) {
        const gx = (i % side) / (side - 1) * 2 - 1;
        const gz = Math.floor(i / side) / (side - 1) * 2 - 1;
        const y = Math.sin(gx * 3 + t * 1.2) * 0.12 + Math.cos(gz * 2.5 + t * 0.9) * 0.12;
        return out.set(gx * 1.6, y, gz * 1.2);
      },
      rot: (t, m) => m.makeRotationFromEuler(new Euler(0.55, Math.sin(t * 0.2) * 0.3, 0))
    };
  }

  // Starfield
  {
    const a = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      a[i * 3] = (rnd() * 2 - 1) * 1.8;
      a[i * 3 + 1] = (rnd() * 2 - 1) * 1.1;
      a[i * 3 + 2] = (rnd() * 2 - 1) * 0.5 - 0.5;
    }
    shapes.scatter = {
      cube: 0.012,
      get(i, t, out) {
        out.set(a[i * 3], a[i * 3 + 1] + Math.sin(t * 0.3 + i) * 0.02, a[i * 3 + 2]);
        return out;
      },
      rot: (t, m) => m.makeRotationFromEuler(new Euler(0, t * 0.03, 0))
    };
  }
  return shapes;
}

/* ================= Utils ================= */
function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
function smooth(v) { return v * v * (3 - 2 * v); }
function mulberry(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function randomUnit(rnd) {
  const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
  return [r * Math.cos(th), u, r * Math.sin(th)];
}
