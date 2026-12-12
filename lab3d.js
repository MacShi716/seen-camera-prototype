/* 所见相机 · 3D 色彩与光学实验室（ES module，按需加载）
 * 只读：从 SeenBridge.getFrame() 拿 renderFrame 输出的预览缓冲做抽样；改参数走主界面同一个 setParam。
 * 不改 pipeline.js，不参与定帧和导出。
 */
import * as THREE from './vendor/three.module.js';
import { createGamut } from './gamut3d.js';

const B = window.SeenBridge, O = window.SeenOptics;
const $ = (id) => document.getElementById(id);
const RM = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
const S2L = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; S2L[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
const MAXP = 8000, TARGET = 6000;

const st = { mode: 'cloud', lighting: 'dark', locked: false, lockSource: null, lastCapture: null, open: false, frameKind: 'live' };
const dbg = window.__seenLab = { ready: false, webgl: null, mode: 'cloud', lighting: 'dark', locked: false, cloudVersion: 0, points: 0, centroid: [0, 0, 0], grayDist: 0, cast: '', frames: 0, autoRotate: false, particlesAnimating: false, camera: {}, rays: 0, focusY: 0, sensorUpdates: 0 };

let gm = null, lastMeasure = 0, lastGamutAt = 0;
let renderer = null, scene, camera, cloud, lens, built = false, failed = false, raf = 0, lastT = 0, lastInteract = 0;
const reg = []; // [obj, darkMat, clayMat]
const edgeLines = [], labelSprites = [];
const orbit = { theta: 0.75, phi: 1.15, dist: 2.9, target: new THREE.Vector3() };
const DEF = { cloud: { theta: 0.75, phi: 1.15, dist: 2.9, t: [0, 0, 0] }, lens: { theta: -0.42, phi: 1.24, dist: 6.6, t: [0.55, 0, 0] }, gamut_volume: { theta: 0.55, phi: 1.0, dist: 4.9, t: [0, 0.55, 0] }, gamut_checker: { theta: 0.3, phi: 1.2, dist: 6.0, t: [0, 0.85, 0] } };

// ---------- 小工具 ----------
function textTex(txt, color, bg) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), f = 'bold 30px "PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif';
  x.font = f; const w = Math.ceil(x.measureText(txt).width) + 24; c.width = w; c.height = 46;
  x.font = f; if (bg) { x.fillStyle = bg; x.fillRect(0, 0, w, 46); }
  x.fillStyle = color; x.textBaseline = 'middle'; x.fillText(txt, 12, 24);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.userData = { aspect: w / 46 }; return t;
}
function label(txt, pos, size, parent) {
  const dark = textTex(txt, '#ffffff', 'rgba(0,0,0,0.55)'), clay = textTex(txt, '#1b1b1f', 'rgba(255,255,255,0.75)');
  const m = new THREE.SpriteMaterial({ map: dark, depthTest: false, transparent: true });
  const s = new THREE.Sprite(m); s.position.set(pos[0], pos[1], pos[2]); s.scale.set(size * dark.userData.aspect, size, 1); s.renderOrder = 10;
  s.userData = { dark, clay }; labelSprites.push(s); parent.add(s); return s;
}
function addReg(obj, dark, clay, edges, parent) {
  obj.material = st.lighting === 'dark' ? dark : clay; reg.push([obj, dark, clay]); parent.add(obj);
  if (edges) { const e = new THREE.LineSegments(new THREE.EdgesGeometry(obj.geometry, 28), new THREE.LineBasicMaterial({ color: 0x2b2b30, transparent: true, opacity: 0.55 })); e.position.copy(obj.position); e.rotation.copy(obj.rotation); e.visible = st.lighting === 'clay'; edgeLines.push(e); parent.add(e); }
  return obj;
}

// ---------- 初始化 ----------
function init() {
  if (built) return true; if (failed) return false;
  const canvas = $('labCanvas');
  let gl = null;
  try { gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true, alpha: false }); } catch (e) { gl = null; }
  if (!gl) return fail('这个浏览器或设备没有可用的 WebGL2，3D 实验室无法显示。拍照、校准和一致性校验不受影响。');
  try {
    renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
    buildLights(); buildCloud(); buildLens();
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    gm = createGamut(THREE, { label }); scene.add(gm.root); dbg.gamut = gm.out;
  } catch (e) { return fail('3D 初始化失败：' + (e && e.message || e) + '。拍照和校验不受影响。'); }
  built = true; dbg.ready = true; dbg.webgl = true;
  bindOrbit(canvas); new ResizeObserver(resize).observe($('labStage'));
  applyLighting(); setMode('cloud', true);
  return true;
}
function fail(msg) {
  failed = true; dbg.webgl = false; dbg.ready = true; dbg.fallback = msg;
  const f = $('labFallback'); f.textContent = msg; f.hidden = false; $('labStatus').textContent = '3D 不可用';
  return false;
}
let lights = {};
function buildLights() {
  lights.amb = new THREE.AmbientLight(0xffffff, 0.25); lights.hemi = new THREE.HemisphereLight(0xffffff, 0x404048, 0.5);
  lights.key = new THREE.DirectionalLight(0xffffff, 1.6); lights.key.position.set(3, 4, 5);
  lights.rim = new THREE.PointLight(0x66ccff, 6, 12); lights.rim.position.set(-3, 2, -2);
  lights.warm = new THREE.PointLight(0xffb060, 4, 10); lights.warm.position.set(2.5, -1.5, 3);
  Object.values(lights).forEach((l) => scene.add(l));
}

// ---------- 模式 A：RGB 点云 ----------
let pts, ptsGeo, centroidMark, castLine, cloudLineMats = [];
function buildCloud() {
  cloud = new THREE.Group(); scene.add(cloud);
  ptsGeo = new THREE.BufferGeometry();
  ptsGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAXP * 3), 3));
  ptsGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAXP * 3), 3));
  ptsGeo.setDrawRange(0, 0);
  pts = new THREE.Points(ptsGeo, new THREE.PointsMaterial({ size: 0.024, vertexColors: true, sizeAttenuation: true, transparent: true, opacity: 0.95 }));
  pts.frustumCulled = false; cloud.add(pts);
  const cubeMat = new THREE.LineBasicMaterial({ color: 0x8a8a96, transparent: true, opacity: 0.7 }); cloudLineMats.push(cubeMat);
  cloud.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), cubeMat));
  const o = new THREE.Vector3(-0.5, -0.5, -0.5);
  [[1, 0, 0, 0xff3b3b], [0, 1, 0, 0x33dd55], [0, 0, 1, 0x4a7dff]].forEach((a) => cloud.add(new THREE.ArrowHelper(new THREE.Vector3(a[0], a[1], a[2]), o, 1.18, a[3], 0.07, 0.04)));
  const gm = new THREE.LineDashedMaterial({ color: 0xbfbfbf, dashSize: 0.04, gapSize: 0.025 }); cloudLineMats.push(gm);
  const gl = new THREE.Line(new THREE.BufferGeometry().setFromPoints([o, new THREE.Vector3(0.5, 0.5, 0.5)]), gm); gl.computeLineDistances(); cloud.add(gl);
  label('R', [0.76, -0.5, -0.5], 0.07, cloud); label('G', [-0.5, 0.76, -0.5], 0.07, cloud); label('B', [-0.5, -0.5, 0.76], 0.07, cloud);
  label('黑 (0,0,0)', [-0.5, -0.62, -0.5], 0.05, cloud); label('白 (1,1,1)', [0.5, 0.62, 0.5], 0.05, cloud); label('灰轴 R=G=B', [0.12, 0.05, 0.12], 0.045, cloud);
  centroidMark = new THREE.Mesh(new THREE.SphereGeometry(0.03, 20, 14), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  cloud.add(centroidMark);
  castLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0xffcc33 }));
  cloud.add(castLine);
}
function updateCloud(frame) {
  if (!frame || !frame.image) return;
  const img = frame.image, w = img.width, h = img.height, d = img.data;
  const step = Math.max(1, Math.sqrt(w * h / TARGET));
  const P = ptsGeo.attributes.position.array, C = ptsGeo.attributes.color.array;
  let n = 0, sr = 0, sg = 0, sb = 0, sd = 0;
  for (let fy = step / 2; fy < h && n < MAXP; fy += step) {
    const y = fy | 0;
    for (let fx = step / 2; fx < w && n < MAXP; fx += step) {
      const i = (y * w + (fx | 0)) * 4, r = d[i], g = d[i + 1], b = d[i + 2], k = n * 3;
      P[k] = r / 255 - 0.5; P[k + 1] = g / 255 - 0.5; P[k + 2] = b / 255 - 0.5;
      C[k] = S2L[r]; C[k + 1] = S2L[g]; C[k + 2] = S2L[b];
      sr += r; sg += g; sb += b;
      const m = (r + g + b) / 3; sd += Math.sqrt((r - m) * (r - m) + (g - m) * (g - m) + (b - m) * (b - m));
      n++;
    }
  }
  ptsGeo.setDrawRange(0, n); ptsGeo.attributes.position.needsUpdate = true; ptsGeo.attributes.color.needsUpdate = true;
  const cr = sr / n, cg = sg / n, cb = sb / n, gd = sd / n, cm = (cr + cg + cb) / 3;
  centroidMark.position.set(cr / 255 - 0.5, cg / 255 - 0.5, cb / 255 - 0.5);
  centroidMark.material.color.setRGB(S2L[Math.round(cr)], S2L[Math.round(cg)], S2L[Math.round(cb)], THREE.LinearSRGBColorSpace);
  const foot = new THREE.Vector3(cm / 255 - 0.5, cm / 255 - 0.5, cm / 255 - 0.5);
  castLine.geometry.setFromPoints([centroidMark.position.clone(), foot]);
  let cast = '接近中性';
  const rb = cr - cb, gm = cg - (cr + cb) / 2;
  if (Math.abs(rb) > 8 || Math.abs(gm) > 6) cast = (Math.abs(rb) >= Math.abs(gm) * 1.2) ? (rb > 0 ? '偏暖（R>B）' : '偏冷（B>R）') : (gm > 0 ? '偏绿' : '偏品红');
  Object.assign(dbg, { points: n, centroid: [+cr.toFixed(2), +cg.toFixed(2), +cb.toFixed(2)], grayDist: +gd.toFixed(3), cast, cloudVersion: dbg.cloudVersion + 1, frameKind: frame.kind, step: +step.toFixed(2) });
  if (st.mode === 'cloud') $('labStats').textContent = '采样 ' + n.toLocaleString() + ' 点（每 ' + step.toFixed(1) + 'px 取 1 点）· 质心 RGB(' + cr.toFixed(0) + ', ' + cg.toFixed(0) + ', ' + cb.toFixed(0) + ') · 离灰轴平均 ' + gd.toFixed(1) + ' · ' + cast;
}

// ---------- 模式 B：镜头剖面 ----------
const sensorCanvas = mkCanvas(), lockCanvas = mkCanvas();
function mkCanvas() { const c = document.createElement('canvas'); c.width = 320; c.height = 240; return c; }
let sensorTex, lockTex, sensorFrameMat, rayObjs = [], particles = [], lockPanels, focusY = 2;
function lathe(profile, seg) { return new THREE.LatheGeometry(profile.map((p) => new THREE.Vector2(p[0], p[1])), seg || 64, 0, Math.PI); }
function caps(profile) {
  const shp = new THREE.Shape(profile.map((p) => new THREE.Vector2(p[0], p[1]))), g = new THREE.ShapeGeometry(shp);
  const a = new THREE.Mesh(g), b = new THREE.Mesh(g); a.rotation.y = -Math.PI / 2; b.rotation.y = Math.PI / 2; return [a, b];
}
function buildLens() {
  lens = new THREE.Group(); scene.add(lens); lens.position.x = -0.3;
  const outer = new THREE.Group(); outer.rotation.x = Math.PI / 2; lens.add(outer);
  const inner = new THREE.Group(); inner.rotation.z = -Math.PI / 2; outer.add(inner);
  focusY = O.backFocus(); dbg.focusY = +focusY.toFixed(4);
  // 材质（暗室 / 白模）
  const metal = new THREE.MeshStandardMaterial({ color: 0x2b2c31, metalness: 0.85, roughness: 0.35, side: THREE.DoubleSide });
  const machined = new THREE.MeshStandardMaterial({ color: 0x8b8e96, metalness: 0.6, roughness: 0.42, side: THREE.DoubleSide });
  const clayM = new THREE.MeshStandardMaterial({ color: 0xf3f3f1, metalness: 0, roughness: 0.92, side: THREE.DoubleSide });
  const claySec = new THREE.MeshStandardMaterial({ color: 0xd9d9d6, metalness: 0, roughness: 0.95, side: THREE.DoubleSide });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xa8dcff, metalness: 0, roughness: 0.04, clearcoat: 1, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false, emissive: 0x0a2236 });
  const glassSec = new THREE.MeshPhysicalMaterial({ color: 0x6ec6ff, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, emissive: 0x0b3350 });
  const clayGlass = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, transparent: true, opacity: 0.82, side: THREE.DoubleSide });
  const flint = glass.clone(); flint.color.set(0xd2b8ff); flint.emissive.set(0x1e1036);
  // 半剖镜筒 + 卡口
  const fy = focusY;
  const barrel = [[0.80, -1.65], [1.00, -1.65], [1.00, fy - 0.47], [1.17, fy - 0.47], [1.17, fy - 0.27], [0.98, fy - 0.27], [0.98, fy - 0.17], [0.86, fy - 0.17], [0.86, -1.50], [0.80, -1.50]];
  addReg(new THREE.Mesh(lathe(barrel.concat([barrel[0]]), 72)), metal, clayM, true, inner);
  caps(barrel).forEach((m) => addReg(m, machined, claySec, false, inner));
  label('半剖镜筒', [0, -1.2, 1.25], 0.11, inner);
  label('卡口', [0, fy - 0.37, 1.45], 0.11, inner);
  // 卡口爪（只在剖开后保留的半边）
  [0.6, 2.5].forEach((ang) => { const lug = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.1)); lug.position.set(Math.sin(ang) * 1.2, fy - 0.31, Math.cos(ang) * 1.2); lug.rotation.y = ang; addReg(lug, machined, claySec, true, inner); });
  // 镜片 + 压圈
  O.ELEMENTS.forEach((e) => {
    const prof = O.profile(e, 28);
    const gMat = e.id === 'L2' ? flint : glass;
    addReg(new THREE.Mesh(lathe(prof, 64)), gMat, clayGlass, true, inner);
    caps(prof).forEach((m) => addReg(m, glassSec, clayGlass, false, inner));
    const ring = [[e.a - 0.015, e.y0 - 0.07], [0.86, e.y0 - 0.07], [0.86, e.y0 + 0.07], [e.a - 0.015, e.y0 + 0.07]];
    addReg(new THREE.Mesh(lathe(ring.concat([ring[0]]), 48)), metal, clayM, false, inner);
    caps(ring).forEach((m) => addReg(m, machined, claySec, false, inner));
    label(e.name, [-0.02, e.y0, -(e.a + 0.32)], 0.1, inner);
  });
  // 光圈叶片（保留半边，4 片交错）
  const bladeD = new THREE.MeshStandardMaterial({ color: 0x141518, metalness: 0.7, roughness: 0.45, side: THREE.DoubleSide });
  const bladeD2 = new THREE.MeshStandardMaterial({ color: 0x24262b, metalness: 0.7, roughness: 0.45, side: THREE.DoubleSide });
  for (let k = 0; k < 4; k++) {
    const g = new THREE.RingGeometry(O.STOP.r, 0.86, 16, 1, -Math.PI / 2 + k * Math.PI / 4 - 0.04, Math.PI / 4 + 0.08);
    const m = new THREE.Mesh(g); m.rotation.x = -Math.PI / 2; m.rotation.z = k * 0.06; m.position.y = O.STOP.y + (k % 2) * 0.012;
    addReg(m, k % 2 ? bladeD2 : bladeD, k % 2 ? claySec : clayM, true, inner);
  }
  label('光圈叶片（开口半径 ' + O.STOP.r + '）', [-0.02, O.STOP.y, 1.3], 0.1, inner);
  // CMOS 传感器：微像素网格 + 当前场景倒立成像
  sensorTex = new THREE.CanvasTexture(sensorCanvas); sensorTex.colorSpace = THREE.SRGBColorSpace;
  lockTex = new THREE.CanvasTexture(lockCanvas); lockTex.colorSpace = THREE.SRGBColorSpace;
  drawSensor(null);
  const sMat = new THREE.MeshBasicMaterial({ map: sensorTex, side: THREE.DoubleSide });
  const sensor = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.8), sMat); sensor.rotation.x = Math.PI / 2; sensor.rotation.z = Math.PI / 2; sensor.position.y = fy; inner.add(sensor);
  sensorFrameMat = new THREE.LineBasicMaterial({ color: 0xffcc33 });
  const sf = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(0.6, 0.8)), sensorFrameMat); sf.rotation.copy(sensor.rotation); sf.position.copy(sensor.position); inner.add(sf);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.16, 1.1)); body.position.y = fy + 0.1; addReg(body, metal, clayM, true, inner);
  label('CMOS 传感器（像是倒立的）', [0, fy + 0.05, -0.75], 0.1, inner);
  // 光路：3 个视场 × 主光线 + 上下边缘光线
  const fan = O.rayFan([0, 7, -7], fy, -2.4); dbg.rays = fan.length; dbg.raysBlocked = fan.filter((r) => r.blocked).length;
  const colors = { 0: 0xffd34d, 7: 0x4de3ff, '-7': 0xff4dc4 };
  fan.forEach((r) => {
    const v = r.points.map((p) => new THREE.Vector3(-0.004, p[1], p[0]));
    const path = new THREE.CurvePath(); for (let i = 0; i < v.length - 1; i++) path.add(new THREE.LineCurve3(v[i], v[i + 1]));
    const mat = new THREE.MeshBasicMaterial({ color: colors[r.field], transparent: true, opacity: r.kind === 'chief' ? 0.95 : 0.75 });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(path, 64, r.kind === 'chief' ? 0.011 : 0.007, 6, false), mat);
    tube.userData = { base: colors[r.field], baseOpacity: mat.opacity }; inner.add(tube); rayObjs.push(tube);
    let len = 0; const segs = []; for (let i = 0; i < v.length - 1; i++) { const l = v[i].distanceTo(v[i + 1]); segs.push([v[i], v[i + 1], len, l]); len += l; }
    for (let q = 0; q < 2; q++) { const p = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), new THREE.MeshBasicMaterial({ color: colors[r.field] })); p.userData = { segs, len, off: q / 2 + (r.field === 7 ? 0.17 : r.field === -7 ? 0.33 : 0) }; inner.add(p); particles.push(p); }
  });
  label('入射光', [-0.02, -2.25, 0.62], 0.1, inner);
  // 锁定后的「预览定帧 / 成片」两块面板：用同一张纹理（同一帧缓冲）
  lockPanels = new THREE.Group(); lens.add(lockPanels); lockPanels.visible = false;
  const pm = new THREE.MeshBasicMaterial({ map: lockTex, side: THREE.DoubleSide });
  [[0.62, '预览定帧'], [-0.12, '成片']].forEach((a) => {
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.465), pm); pl.position.set(fy + 0.95, a[0], 0.2); lockPanels.add(pl);
    const fr = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(0.62, 0.465)), new THREE.LineBasicMaterial({ color: 0x33d17a })); fr.position.copy(pl.position); lockPanels.add(fr);
    label(a[1], [fy + 0.95, a[0] + 0.3, 0.2], 0.075, lockPanels);
    lockPanels.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(fy, 0, 0), new THREE.Vector3(fy + 0.64, a[0], 0.2)]), new THREE.LineBasicMaterial({ color: 0x33d17a })));
  });
  label('同一帧缓冲 → 预览 = 成片', [fy + 0.95, -0.55, 0.2], 0.07, lockPanels);
}
function drawSensor(frame) { drawFrameTo(sensorCanvas, frame); if (sensorTex) sensorTex.needsUpdate = true; dbg.sensorUpdates++; }
function drawFrameTo(c, frame) {
  const x = c.getContext('2d');
  x.fillStyle = '#101418'; x.fillRect(0, 0, c.width, c.height);
  if (frame && frame.image) {
    const img = frame.image, t = document.createElement('canvas'); t.width = img.width; t.height = img.height; t.getContext('2d').putImageData(img, 0, 0);
    x.save(); x.translate(c.width, c.height); x.rotate(Math.PI); // 镜头成倒像
    const s = Math.min(c.width / img.width, c.height / img.height), w = img.width * s, h = img.height * s;
    x.drawImage(t, (c.width - w) / 2, (c.height - h) / 2, w, h); x.restore();
  }
  x.fillStyle = 'rgba(0,0,0,0.32)';
  for (let i = 0; i < c.width; i += 4) x.fillRect(i, 0, 1, c.height);
  for (let j = 0; j < c.height; j += 4) x.fillRect(0, j, c.width, 1);
  x.strokeStyle = 'rgba(255,204,51,0.9)'; x.lineWidth = 3; x.strokeRect(1.5, 1.5, c.width - 3, c.height - 3);
}

// ---------- 状态切换 ----------
function setMode(m, silent) {
  st.mode = m; dbg.mode = m;
  if (built) { cloud.visible = m === 'cloud'; lens.visible = m === 'lens'; gm.root.visible = m === 'gamut'; resetView(true); applyLighting(); }
  $('gmSub').hidden = m !== 'gamut'; syncGamutUI();
  document.querySelectorAll('.lab-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $('labLock').hidden = m !== 'lens';
  if (m === 'cloud') updateCloud(B.getFrame()); else if (m === 'gamut') { if (built && gm.st.sub === 'volume') gm.updateFrame(B.getFrame()); gamutStats(); } else $('labStats').textContent = '镜组：前组双凸（n=1.517）· 中组双凹火石（n=1.620，色散校正）· 光圈 · 后组会聚 · 后焦 ' + focusY.toFixed(3) + ' · 3 个视场 × 主光线 + 上下边缘光线（斯涅尔定律追迹）';
  updateStatus();
  if (!silent) B.toast(m === 'cloud' ? '已切换到 RGB 点云' : m === 'lens' ? '已切换到镜头剖面' : '已切换到感知色域与暗房标板');
}
function applyLighting() {
  const dark = st.lighting === 'dark'; dbg.lighting = st.lighting;
  $('lab').classList.toggle('clay', !dark);
  const b = $('labLight'); b.textContent = dark ? '暗室' : '白模'; b.setAttribute('aria-pressed', String(!dark));
  if (!built) return;
  scene.background = new THREE.Color(dark ? 0x07070a : 0xe7e7ea);
  lights.amb.intensity = dark ? 0.18 : 0.75; lights.hemi.intensity = dark ? 0.35 : 1.1; lights.key.intensity = dark ? 1.5 : 1.9;
  lights.rim.intensity = dark ? 7 : 0; lights.warm.intensity = dark ? 4 : 0;
  reg.forEach(([o, d, c]) => { o.material = dark ? d : c; });
  edgeLines.forEach((e) => { e.visible = !dark; });
  labelSprites.forEach((s) => { s.material.map = dark ? s.userData.dark : s.userData.clay; s.material.needsUpdate = true; });
  cloudLineMats.forEach((m) => m.color.set(dark ? 0x9a9aa6 : 0x55555c));
  pts.material.size = dark ? 0.026 : 0.02; pts.material.opacity = dark ? 0.95 : 1;
  rayObjs.forEach((t) => { if (!st.locked) t.material.color.set(dark ? t.userData.base : new THREE.Color(t.userData.base).multiplyScalar(0.7)); });
  gm.applyLighting(dark);
  if (st.mode === 'gamut' && gm.st.sub === 'checker') { lights.amb.intensity = 0; lights.hemi.intensity = 0; lights.key.intensity = 0; lights.rim.intensity = 0; lights.warm.intensity = 0; if (dark) scene.background = new THREE.Color(0x050506); }
}
function setLock(on, source, silent) {
  st.locked = on; st.lockSource = on ? source : null; dbg.locked = on; dbg.lockSource = st.lockSource;
  if (built) {
    if (on && source !== '拍照') { const lx = lockCanvas.getContext('2d'); lx.clearRect(0, 0, 320, 240); lx.drawImage(sensorCanvas, 0, 0); }
    lockTex.needsUpdate = true;
    lockPanels.visible = on;
    rayObjs.forEach((t) => { t.material.color.set(on ? 0x33d17a : t.userData.base); t.material.opacity = on ? 1 : t.userData.baseOpacity; });
    sensorFrameMat.color.set(on ? 0x33d17a : 0xffcc33);
    applyLighting();
  }
  const btn = $('labLock'); btn.textContent = on ? '解除锁定' : '锁定光路'; btn.classList.toggle('on', on);
  updateStatus();
  if (!on && built) drawSensor(B.getFrame());
  if (!silent) B.toast(on ? '光路已锁定：预览 = 成片（同一帧缓冲）' : '已解除锁定，回到实时取景光路');
}
function updateStatus() {
  const s = $('labStatus'); if (failed) return;
  const src = (B.currentSample() ? (B.samples.find((x) => x.id === B.currentSample()) || {}).name : B.sourceKind() === 'camera' ? '相机' : '上传照片') || '—';
  if (st.mode === 'cloud') { s.textContent = 'RGB 点云 · ' + src + ' · ' + (B.isFrozen() ? '定帧缓冲' : '实时预览缓冲') + (RM.matches ? ' · 已关闭自动旋转' : ''); s.classList.remove('locked'); }
  else if (st.mode === 'gamut') {
    const g = gm ? gm.st : { sub: 'volume' };
    s.textContent = g.sub === 'volume' ? '感知色域体 · ' + src + ' · ' + (B.isFrozen() ? '定帧缓冲' : '实时预览缓冲') + ' · 近似示意模型' + (RM.matches ? ' · 已关闭自动旋转' : '')
      : '暗房 24 色标板 · 主灯 ' + g.K + 'K · 方位 ' + g.az + '° 俯仰 ' + g.el + '° · 白平衡' + (g.wb ? '校准开' : '关（真实色偏）') + ' · 不自动旋转';
    s.classList.remove('locked');
  }
  else {
    let t = st.locked ? '定帧锁定光路（预览 = 成片同源帧缓冲）' + (st.lockSource === '拍照' ? ' · 来自主界面定帧' : ' · 演示锁定') : '实时取景光路（动态）· 传感器显示当前预览';
    if (st.locked && st.lastCapture) { const c = st.lastCapture; t += ' · 最近定帧 ' + (c.format === 'png' ? 'PNG' : 'JPEG95') + ' MAE ' + c.mae.toFixed(2) + ' / ΔE ' + c.dE.toFixed(2) + ' ' + c.badge; }
    if (RM.matches) t += ' · 已关闭光路动画';
    s.textContent = t; s.classList.toggle('locked', st.locked);
  }
  dbg.status = s.textContent;
}

// ---------- 视角 ----------
function resetView(silent) {
  const d = DEF[st.mode === 'gamut' ? 'gamut_' + (gm ? gm.st.sub : 'volume') : st.mode], asp = camera ? camera.aspect : 1.4; orbit.theta = d.theta; orbit.phi = d.phi; orbit.dist = Math.min(12, d.dist * (asp < 1.4 ? (st.mode === 'gamut' ? 1.15 : 1.4) / Math.max(asp, 0.55) : 1)); orbit.target.set(d.t[0], d.t[1], d.t[2]);
  if (!silent) B.toast('已重置视角');
}
function applyCam() {
  const o = orbit, sp = Math.sin(o.phi);
  camera.position.set(o.target.x + o.dist * sp * Math.sin(o.theta), o.target.y + o.dist * Math.cos(o.phi), o.target.z + o.dist * sp * Math.cos(o.theta));
  camera.lookAt(o.target);
  dbg.camera = { theta: +o.theta.toFixed(4), phi: +o.phi.toFixed(4), dist: +o.dist.toFixed(4) };
}
function zoom(f) { orbit.dist = Math.min(12, Math.max(1.2, orbit.dist * f)); lastInteract = performance.now(); }
function bindOrbit(cv) {
  const ptrs = new Map(); let pinch = 0;
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); lastInteract = performance.now(); });
  cv.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); lastInteract = performance.now();
    if (ptrs.size === 1) {
      orbit.theta -= (e.clientX - prev[0]) * 0.008;
      orbit.phi = Math.min(Math.PI - 0.12, Math.max(0.12, orbit.phi - (e.clientY - prev[1]) * 0.008));
    } else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], dd = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) zoom(pinch / dd); pinch = dd;
    }
  });
  const up = (e) => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = 0; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
}
function resize() {
  if (!built) return; const el = $('labStage'), w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}

// ---------- 循环 ----------
function tick(t) {
  raf = requestAnimationFrame(tick);
  const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0; lastT = t;
  const auto = !RM.matches && performance.now() - lastInteract > 3000 && !(st.mode === 'gamut' && gm.st.sub === 'checker');
  dbg.autoRotate = auto; if (auto) orbit.theta += dt * 0.18;
  const anim = st.mode === 'lens' && !st.locked && !RM.matches;
  dbg.particlesAnimating = anim;
  particles.forEach((p) => {
    p.visible = anim; if (!anim) return;
    const u = p.userData, s = ((t / 2600 + u.off) % 1) * u.len;
    for (const sg of u.segs) if (s <= sg[2] + sg[3]) { p.position.lerpVectors(sg[0], sg[1], (s - sg[2]) / sg[3]); break; }
  });
  if (anim) { const k = 0.75 + 0.25 * Math.sin(t / 380); rayObjs.forEach((r) => { r.material.opacity = r.userData.baseOpacity * k; }); }
  else if (!st.locked) rayObjs.forEach((r) => { r.material.opacity = r.userData.baseOpacity; });
  applyCam(); renderer.render(scene, camera); dbg.frames++;
  if (st.mode === 'gamut' && gm.st.sub === 'checker' && t - lastMeasure > 300) { lastMeasure = t; gm.measure(renderer, scene, camera); gamutStats(); }
}

// ---------- 第 3 视角：感知色域与暗房标板 ----------
const rgb = (c) => c ? 'RGB(' + c.join(', ') + ')' : '—';
const sg = (v) => (v > 0 ? '+' : '') + v;
function gamutStats() {
  if (!gm || st.mode !== 'gamut') return; const o = gm.out, el = $('labStats');
  if (o.sub === 'volume') {
    const f = o.frame;
    el.textContent = '面积占比（CIE 1931 xy 马蹄 = 100%）：sRGB ' + o.areas.srgbPct + '% · Display-P3 ' + o.areas.p3Pct + '% ｜ 当前画面 ' + (f.points || 0) + ' 个色度点：落在 sRGB 内 ' + (f.inSrgbPct || 0) + '% · P3 内 ' + (f.inP3Pct || 0) + '% · 贴近 sRGB 边界（高饱和）' + (f.nearEdgePct || 0) + '% · 平均离白点 ' + (f.meanSat || 0);
  } else {
    const r = o.readings; if (!r) { el.textContent = '测量中…'; return; }
    const b = r.before, a = r.after;
    el.textContent = o.wb && b && a ? '中性白块（第 19 块）校准前 ' + rgb(b.white) + ' → 校准后 ' + rgb(a.white) + ' ｜ 6 级灰条 R−B 偏色 ' + sg(b.grayRB) + ' → ' + sg(a.grayRB) + '，色度差 ' + b.grayChroma + ' → ' + a.grayChroma + '（画布实测）'
      : b ? '中性白块（第 19 块）' + rgb(b.white) + ' ｜ 6 级灰条 R−B 偏色 ' + sg(b.grayRB) + ' · 色度差 ' + b.grayChroma + '（画布实测，未校准）' : '色卡不在视野内，点「重置视角」';
  }
}
function syncGamutUI() {
  const sub = gm ? gm.st.sub : 'volume', on = st.mode === 'gamut';
  document.querySelectorAll('#gmSub button').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  $('gmVolCtl').hidden = !(on && sub === 'volume'); $('gmChkCtl').hidden = !(on && sub === 'checker');
  document.querySelector('.lab-quick').hidden = on && sub === 'checker';
  $('lab').classList.toggle('gm-checker', on && sub === 'checker');
}
function setSub(sub, silent) {
  if (!gm) return; gm.setSub(sub); dbg.gamutSub = sub; resetView(true); applyLighting(); syncGamutUI();
  if (sub === 'volume') gm.updateFrame(B.getFrame()); else gm.out.readings = null;
  gamutStats(); updateStatus(); if (built) resize();
  if (!silent) B.toast(sub === 'volume' ? '感知色域体：底面为真实光谱轨迹，包络为示意' : '暗房 24 色标板：可调主灯色温、角度和白平衡');
}
function bindGamutUI() {
  document.querySelectorAll('#gmSub button').forEach((b) => { b.onclick = () => setSub(b.dataset.sub); });
  [['gmSrgb', 'srgb', 'sRGB 棱柱'], ['gmP3', 'p3', 'Display-P3 棱柱'], ['gmPts', 'pts', '画面色度点']].forEach(([id, k, nm]) => {
    $(id).onchange = (e) => { if (gm) gm.set(k, e.target.checked); B.toast((e.target.checked ? '显示 ' : '隐藏 ') + nm); };
  });
  const sls = [['gmK', 'K', (v) => v + 'K'], ['gmAz', 'az', (v) => v + '°'], ['gmEl', 'el', (v) => v + '°']];
  sls.forEach(([id, k, fmt]) => {
    const inp = $(id); B.attachBubble(inp, fmt);
    inp.addEventListener('input', () => { const v = parseInt(inp.value, 10); inp.parentNode.nextElementSibling.textContent = fmt(v); lastInteract = performance.now(); if (gm) { gm.set(k, v); updateStatus(); } });
  });
  $('gmWb').onclick = () => {
    if (!gm) return; const on = !gm.st.wb; gm.set('wb', on); const b = $('gmWb'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '白平衡校准：开' : '白平衡校准：关';
    gm.out.readings = null; updateStatus(); gamutStats();
    B.toast(on ? '白平衡校准已开：按 ' + gm.st.K + 'K 灯温补偿' : '白平衡校准已关：显示真实色偏');
  };
}

// ---------- 快捷调参条 ----------
let quickBuilt = false;
function buildQuick() {
  if (quickBuilt) return; quickBuilt = true;
  const sel = $('labScene');
  [['card', '基准卡'], ['photo', '色卡与照片']].forEach(([g, nm]) => {
    const og = document.createElement('optgroup'); og.label = nm;
    B.samples.filter((s) => s.group === g).forEach((s) => { const o = document.createElement('option'); o.value = s.id; o.textContent = s.name; og.appendChild(o); });
    sel.appendChild(og);
  });
  const cam = document.createElement('option'); cam.value = ''; cam.textContent = '相机 / 上传（在主界面切换）'; cam.disabled = true; sel.appendChild(cam);
  sel.onchange = () => { if (sel.value) B.loadSample(sel.value); };
  const box = $('labSliders');
  B.sliders.filter((s) => ['temperature', 'exposure', 'saturation'].includes(s.key)).forEach((s) => {
    const row = document.createElement('div'); row.className = 'sl';
    row.innerHTML = '<label for="lab-sl-' + s.key + '">' + s.label + '</label><div class="sl-wrap"><input type="range" id="lab-sl-' + s.key + '" min="' + s.min + '" max="' + s.max + '" step="' + s.step + '"></div><output></output>';
    const inp = row.querySelector('input'); inp.addEventListener('input', () => B.setParam(s.key, parseFloat(inp.value)));
    box.appendChild(row); B.attachBubble(inp, s.fmt);
  });
  syncQuick();
}
function syncQuick() {
  const p = B.getParams();
  B.sliders.forEach((s) => { const i = $('lab-sl-' + s.key); if (i) { i.value = p[s.key]; i.parentNode.nextSibling.textContent = s.fmt(p[s.key]); } });
  $('labScene').value = B.currentSample() || '';
}

// ---------- 事件 ----------
let lastCloudAt = 0, lastSensorAt = 0, pend = null;
window.addEventListener('seen:frame', (e) => {
  const f = e.detail; st.frameKind = f.kind;
  if (!built) return;
  const now = performance.now();
  if (st.mode === 'gamut' && st.open && gm.st.sub === 'volume') { if (now - lastGamutAt > 120 || f.kind === 'frozen') { lastGamutAt = now; gm.updateFrame(f); gamutStats(); } else { clearTimeout(pend); pend = setTimeout(() => { gm.updateFrame(B.getFrame()); gamutStats(); }, 130); } }
  if (st.mode === 'cloud' && st.open) { if (now - lastCloudAt > 90 || f.kind === 'frozen') { lastCloudAt = now; updateCloud(f); } else { clearTimeout(pend); pend = setTimeout(() => updateCloud(B.getFrame()), 100); } }
  if (!st.locked && (now - lastSensorAt > 250 || f.kind === 'frozen')) { lastSensorAt = now; drawSensor(f); }
  if (st.open) { updateStatus(); syncQuick(); }
});
window.addEventListener('seen:params', () => { if (st.open) syncQuick(); });
function recordCapture(info, frame) { st.lastCapture = info; dbg.lastCapture = info; if (frame) drawFrameTo(lockCanvas, frame); setLock(true, '拍照', true); }
window.addEventListener('seen:capture', (e) => { const f = B.getFrame(); recordCapture(e.detail, f && f.kind === 'frozen' ? f : null); });
// 回到取景后保留「最近一次定帧」的锁定记录，用户可手动解除
{ const lc = B.lastCapture && B.lastCapture(); if (lc) recordCapture(lc.info, lc.frame); }
if (RM.addEventListener) RM.addEventListener('change', updateStatus);

document.querySelectorAll('.lab-tabs button').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
$('labLight').onclick = () => { st.lighting = st.lighting === 'dark' ? 'clay' : 'dark'; applyLighting(); B.toast(st.lighting === 'dark' ? '已切换到暗室灯光' : '已切换到白模（工作室白）'); };
$('labLock').onclick = () => setLock(!st.locked, '演示');
$('labReset').onclick = () => resetView(false);
$('labZoomIn').onclick = () => zoom(0.8); $('labZoomOut').onclick = () => zoom(1.25);
$('labClose').onclick = closeLab;
bindGamutUI();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st.open) closeLab(); });

// 像素统计（只读，测试和自检用）
dbg.pixelStats = function () {
  const cv = $('labCanvas'), t = document.createElement('canvas'); t.width = 96; t.height = 64;
  const x = t.getContext('2d'); x.drawImage(cv, 0, 0, 96, 64); const d = x.getImageData(0, 0, 96, 64).data;
  let sr = 0, sg = 0, sb = 0; const seen = new Set(), grid = [];
  for (let i = 0; i < d.length; i += 4) { sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; seen.add((d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3)); grid.push(d[i], d[i + 1], d[i + 2]); }
  const n = d.length / 4; return { mean: [sr / n, sg / n, sb / n], distinct: seen.size, grid };
};

export function openLab() {
  $('lab').hidden = false; st.open = true; buildQuick();
  if (init()) {
    const first = !dbg.opened; dbg.opened = true; resize(); if (first) resetView(true); updateCloud(B.getFrame()); drawSensor(B.getFrame()); setLock(st.locked, st.lockSource, true);
    if (!raf) { lastT = 0; raf = requestAnimationFrame(tick); }
  }
  updateStatus(); syncQuick();
}
export function closeLab() {
  $('lab').hidden = true; st.open = false; if (raf) { cancelAnimationFrame(raf); raf = 0; }
}
