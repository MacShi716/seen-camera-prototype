/* 所见相机 · 3D 实验室第 3 视角「感知色域与暗房标板」（ES module，由 lab3d.js 按需加载）
 * A 感知色域体：底面为 CIE 1931 2° 真实光谱轨迹，向上收敛到 D65 的亮度包络是近似示意；内嵌 sRGB / Display-P3 色度棱柱；
 *   叠加 renderFrame() 预览缓冲抽样的 xyY 点（只读）。
 * B 暗房 24 色标板：程序建模的 ColorChecker（公开 sRGB 近似参考值）+ 可调色温/角度的虚拟主灯 + 白平衡补偿。
 * 只读预览缓冲，不改 pipeline.js，不参与定帧和导出。
 */
const C = window.SeenColor;
const S = 3.2, H = 1.7, W = C.D65;
const mapXZ = (x, y) => [(x - 0.33) * S, -(y - 0.36) * S];

export function createGamut(THREE, ctx) {
  const root = new THREE.Group(), vol = new THREE.Group(), chk = new THREE.Group();
  root.add(vol, chk); root.visible = false;
  const st = { sub: 'volume', K: 6500, az: -35, el: 40, wb: false, srgb: true, p3: true, pts: true, dark: true };
  const out = { sub: 'volume', K: 6500, az: -35, el: 40, wb: false, srgb: true, p3: true, areas: {}, frame: {}, lampPos: [0, 0, 0], readings: null, measures: 0 };

  // ================= A：感知色域体 =================
  const loop = C.LOCUS.map((l) => [l[1], l[2]]);
  const a = loop[loop.length - 1], b = loop[0];
  for (let i = 1; i < 8; i++) { const t = i / 8; loop.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } // 紫线
  const NT = 16, NC = loop.length, pos = [], col = [], idx = [];
  for (let r = 0; r <= NT; r++) {
    const t = r / NT, k = 1 - Math.pow(t, 1.35);
    for (let c = 0; c < NC; c++) {
      const x = W[0] + (loop[c][0] - W[0]) * k, y = W[1] + (loop[c][1] - W[1]) * k, p = mapXZ(x, y);
      pos.push(p[0], t * H, p[1]);
      const d = C.xyToDisplay(loop[c][0], loop[c][1]); col.push(...d.map((v) => v * (1 - t * 0.7) + t * 0.7));
    }
  }
  for (let r = 0; r < NT; r++) for (let c = 0; c < NC; c++) { const c2 = (c + 1) % NC, i0 = r * NC + c, i1 = r * NC + c2, j0 = i0 + NC, j1 = i1 + NC; idx.push(i0, i1, j0, i1, j1, j0); }
  const envGeo = new THREE.BufferGeometry(); envGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); envGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); envGeo.setIndex(idx); envGeo.computeVertexNormals();
  const env = new THREE.Mesh(envGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
  env.renderOrder = 2; vol.add(env);
  // 底面马蹄（色度图）
  const bp = [], bc = [], bi = []; const wp = mapXZ(W[0], W[1]); bp.push(wp[0], 0.002, wp[1]); bc.push(1, 1, 1);
  loop.forEach((q) => { const p = mapXZ(q[0], q[1]); bp.push(p[0], 0.002, p[1]); bc.push(...C.xyToDisplay(q[0], q[1])); });
  for (let c = 0; c < NC; c++) bi.push(0, 1 + c, 1 + (c + 1) % NC);
  const baseGeo = new THREE.BufferGeometry(); baseGeo.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); baseGeo.setAttribute('color', new THREE.Float32BufferAttribute(bc, 3)); baseGeo.setIndex(bi);
  const baseMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
  vol.add(new THREE.Mesh(baseGeo, baseMat));
  const outlineMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
  vol.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(loop.map((q) => { const p = mapXZ(q[0], q[1]); return new THREE.Vector3(p[0], 0.004, p[1]); })), outlineMat));
  // 包络脊线
  const ridgeMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22 });
  [0, 8, 10, 12, 14, 16, 20, 24, 27, 32].forEach((c) => { const pts = []; for (let r = 0; r <= NT; r++) { const i = (r * NC + c) * 3; pts.push(new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2])); } vol.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ridgeMat)); });
  // 波长与白点标注
  const lblCol = [];
  [460, 520, 580, 650].forEach((nm) => {
    const l = C.LOCUS.find((q) => q[0] === nm), p = mapXZ(l[1], l[2]), dx = p[0] - wp[0], dz = p[1] - wp[1], n = Math.hypot(dx, dz);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(...C.xyToDisplay(l[1], l[2]), THREE.SRGBColorSpace) })); dot.position.set(p[0], 0.01, p[1]); vol.add(dot);
    ctx.label(nm + 'nm', [p[0] + dx / n * 0.28, 0.06, p[1] + dz / n * 0.28], 0.11, vol);
  });
  const wdot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })); wdot.position.set(wp[0], H, wp[1]); vol.add(wdot);
  ctx.label('D65 白点（Y=1）', [wp[0] + 0.05, H + 0.16, wp[1]], 0.11, vol);
  const wline = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(wp[0], 0, wp[1]), new THREE.Vector3(wp[0], H, wp[1])]), new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.05, gapSize: 0.04, transparent: true, opacity: 0.6 }));
  wline.computeLineDistances(); vol.add(wline);
  ctx.label('近似示意：底面为 CIE 1931 2° 光谱轨迹，亮度包络为示意', [0, H + 0.42, 0.2], 0.1, vol);
  ctx.label('Y 亮度 ↑', [-1.25, H * 0.75, 1.2], 0.1, vol);
  // 棱柱
  function prism(tri, color, h) {
    const g = new THREE.Group(), v = tri.map((q) => mapXZ(q[0], q[1]));
    const P = [], I = [];
    v.forEach((p) => P.push(p[0], 0.006, p[1])); v.forEach((p) => P.push(p[0], h, p[1]));
    I.push(0, 1, 2, 3, 5, 4); for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; I.push(i, j, i + 3, j, j + 3, i + 3); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setIndex(I);
    const face = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false })); face.renderOrder = 3;
    const E = []; const e = (i, j) => E.push(new THREE.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]), new THREE.Vector3(P[j * 3], P[j * 3 + 1], P[j * 3 + 2]));
    for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; e(i, j); e(i + 3, j + 3); e(i, i + 3); }
    const wire = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(E), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 1 }));
    wire.renderOrder = 4; g.add(face, wire); return g;
  }
  const pS = prism(C.SRGB, 0x35c8ff, H * 0.5), pP = prism(C.P3, 0xff4fa0, H * 0.42);
  vol.add(pS, pP);
  { const q = mapXZ(0.30, 0.60); ctx.label('sRGB（BT.709）', [q[0] - 0.6, H * 0.5 + 0.1, q[1] + 0.1], 0.1, pS); }
  { const q = mapXZ(0.265, 0.69); ctx.label('Display-P3', [q[0] + 0.45, H * 0.42 + 0.06, q[1] - 0.1], 0.1, pP); }
  // 预览帧色度点
  const MAXP = 5000, ppos = new Float32Array(MAXP * 3), pcol = new Float32Array(MAXP * 3);
  const pgeo = new THREE.BufferGeometry(); pgeo.setAttribute('position', new THREE.BufferAttribute(ppos, 3)); pgeo.setAttribute('color', new THREE.BufferAttribute(pcol, 3)); pgeo.setDrawRange(0, 0);
  const fpts = new THREE.Points(pgeo, new THREE.PointsMaterial({ size: 0.028, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false })); fpts.renderOrder = 5; vol.add(fpts);
  const A0 = C.polyArea(C.locusPoly()); out.areas = { locus: +A0.toFixed(4), srgbPct: +(C.polyArea(C.SRGB) / A0 * 100).toFixed(1), p3Pct: +(C.polyArea(C.P3) / A0 * 100).toFixed(1) };

  function updateFrame(f) {
    const img = f && (f.image || f); if (!img || !img.data) return;
    const w = img.width, h = img.height, d = img.data, step = Math.max(1, Math.sqrt(w * h / 4000));
    let n = 0, inS = 0, inP = 0, edge = 0, sat = 0, dark = 0, Ysum = 0;
    for (let yy = step / 2; yy < h && n < MAXP; yy += step) for (let xx = step / 2; xx < w && n < MAXP; xx += step) {
      const i = ((yy | 0) * w + (xx | 0)) * 4, r = d[i], g = d[i + 1], bb = d[i + 2], q = C.srgbToXyY(r, g, bb);
      if (q[2] < 0.004) { dark++; continue; }
      const p = mapXZ(q[0], q[1]); ppos[n * 3] = p[0]; ppos[n * 3 + 1] = q[2] * H; ppos[n * 3 + 2] = p[1];
      pcol[n * 3] = C.s2l(r); pcol[n * 3 + 1] = C.s2l(g); pcol[n * 3 + 2] = C.s2l(bb);
      const ws = C.bary([q[0], q[1]], C.SRGB); if (ws[0] >= -1e-3 && ws[1] >= -1e-3 && ws[2] >= -1e-3) inS++;
      if (C.inTri([q[0], q[1]], C.P3, 1e-3)) inP++;
      if (Math.min(ws[0], ws[1], ws[2]) < 0.1) edge++;
      sat += Math.hypot(q[0] - W[0], q[1] - W[1]); Ysum += q[2]; n++;
    }
    pgeo.setDrawRange(0, n); pgeo.attributes.position.needsUpdate = true; pgeo.attributes.color.needsUpdate = true;
    out.frame = { points: n, darkSkipped: dark, inSrgbPct: n ? +(inS / n * 100).toFixed(1) : 0, inP3Pct: n ? +(inP / n * 100).toFixed(1) : 0, nearEdgePct: n ? +(edge / n * 100).toFixed(1) : 0, meanSat: n ? +(sat / n).toFixed(4) : 0, meanY: n ? +(Ysum / n).toFixed(3) : 0, version: (out.frame.version || 0) + 1 };
  }

  // ================= B：暗房 24 色标板 =================
  const CEN = new THREE.Vector3(0, 0.95, 0), TILT = -0.22;
  const tableMat = new THREE.MeshStandardMaterial({ color: 0x26262b, roughness: 0.96, metalness: 0 });
  const table = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.12, 4.6), tableMat); table.position.y = -0.06; table.receiveShadow = true; chk.add(table);
  const backMat = new THREE.MeshStandardMaterial({ color: 0x141418, roughness: 1 });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 3.6), backMat); back.position.set(0, 1.8, -2.3); back.receiveShadow = true; chk.add(back);
  const metal = new THREE.MeshStandardMaterial({ color: 0x9a9ca3, roughness: 0.35, metalness: 0.85 });
  const easel = new THREE.Group(); easel.position.copy(CEN); easel.rotation.x = TILT; chk.add(easel);
  const board = new THREE.Mesh(new THREE.BoxGeometry(2.16, 1.5, 0.05), new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.9 })); board.castShadow = true; board.receiveShadow = true; easel.add(board);
  const patches = [], PS = 0.29, GAP = 0.05;
  C.CHECKER.forEach((p, i) => {
    const r = Math.floor(i / 6), c = i % 6;
    const m = new THREE.Mesh(new THREE.BoxGeometry(PS, PS, 0.026), new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(p[1] / 255, p[2] / 255, p[3] / 255, THREE.SRGBColorSpace), roughness: 0.88, metalness: 0 }));
    m.position.set((c - 2.5) * (PS + GAP), (1.5 - r) * (PS + GAP), 0.038); m.castShadow = true; m.receiveShadow = true; m.userData = { name: p[0], ref: [p[1], p[2], p[3]] };
    easel.add(m); patches.push(m);
  });
  const ledge = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.06, 0.16), metal); ledge.position.set(0, -0.78, 0.05); ledge.castShadow = true; easel.add(ledge);
  // 支架：两条前腿 + 后撑
  function rod(a, b, r, mat) { const v = new THREE.Vector3().subVectors(b, a), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, v.length(), 12), mat); m.position.copy(a).addScaledVector(v, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.clone().normalize()); m.castShadow = true; return m; }
  const toW = (x, y, z) => new THREE.Vector3(x, y, z).applyEuler(new THREE.Euler(TILT, 0, 0)).add(CEN);
  [-0.85, 0.85].forEach((x) => { const top = toW(x, 0.7, -0.05), bot = new THREE.Vector3(x * 1.05, 0, top.z + 0.45 * Math.tan(-TILT) * 0 + 0.12); chk.add(rod(bot, top, 0.022, metal)); });
  chk.add(rod(toW(0, 0.5, -0.06), new THREE.Vector3(0, 0, -0.95), 0.024, metal));
  ctx.label('ColorChecker 24 色（公开 sRGB 近似参考值，非仪器标定）', [0, 1.95, 0.1], 0.1, chk);
  ctx.label('底行 6 级中性灰', [1.55, 0.32, 0.35], 0.09, chk);
  // 虚拟主灯
  const rig = new THREE.Group(); chk.add(rig);
  const head = new THREE.Group(); rig.add(head);
  const fabric = new THREE.MeshStandardMaterial({ color: 0x1c1c20, roughness: 0.8, side: THREE.DoubleSide });
  const box = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.14, 0.42, 4, 1, true), fabric); box.rotation.x = Math.PI / 2; box.rotation.y = Math.PI / 4; box.position.z = 0.0; head.add(box);
  const diffMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const diff = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.58), diffMat); diff.position.z = 0.21; head.add(diff);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.025, 10, 32), metal); ring.position.z = -0.24; head.add(ring);
  const coneLen = 2.2, coneMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.75, coneLen, 40, 1, true), coneMat); cone.rotation.x = -Math.PI / 2; cone.position.z = coneLen / 2 + 0.2; head.add(cone);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1, 10), metal); pole.castShadow = true; rig.add(pole);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.04, 24), metal); rig.add(foot);
  const spot = new THREE.SpotLight(0xffffff, 3.2, 0, 0.5, 0.45, 0); spot.castShadow = true; spot.shadow.mapSize.set(1024, 1024); spot.shadow.bias = -0.0006; spot.shadow.normalBias = 0.01;
  chk.add(spot); chk.add(spot.target); spot.target.position.copy(CEN);
  const fill = new THREE.AmbientLight(0xffffff, 0.35); chk.add(fill);
  const DIST = 2.7;
  let lampLin = [1, 1, 1], illum = [1, 1, 1];
  function lum(c) { return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  function corrected(L) { const g = C.wbGains(L), c = L.map((v, i) => v * g[i]), s = lum(L) / lum(c); return c.map((v) => v * s); }
  function setIllum(c) { spot.color.setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace); fill.color.setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace); }
  function updateLamp() {
    lampLin = C.cctToLinear(st.K); illum = st.wb ? corrected(lampLin) : lampLin;
    setIllum(illum);
    diffMat.color.setRGB(lampLin[0], lampLin[1], lampLin[2], THREE.LinearSRGBColorSpace); coneMat.color.setRGB(lampLin[0], lampLin[1], lampLin[2], THREE.LinearSRGBColorSpace);
    const az = st.az * Math.PI / 180, el = st.el * Math.PI / 180;
    const p = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(DIST).add(CEN);
    head.position.copy(p); head.lookAt(CEN); spot.position.copy(p);
    pole.position.set(p.x, (p.y - 0.25) / 2, p.z); pole.scale.y = Math.max(0.05, p.y - 0.25); foot.position.set(p.x, 0.02, p.z);
    out.lampPos = [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)]; out.K = st.K; out.az = st.az; out.el = st.el; out.wb = st.wb;
    out.lampLinear = lampLin.map((v) => +v.toFixed(4)); out.illum = illum.map((v) => +v.toFixed(4)); out.gains = C.wbGains(lampLin).map((v) => +v.toFixed(4));
  }
  updateLamp();

  // 读画布上色块的真实像素（测试与状态条用）
  const rd = document.createElement('canvas'), rx = rd.getContext('2d', { willReadFrequently: true }), v3 = new THREE.Vector3();
  function readPatches(canvas, camera) {
    if (rd.width !== canvas.width || rd.height !== canvas.height) { rd.width = canvas.width; rd.height = canvas.height; }
    rx.clearRect(0, 0, rd.width, rd.height); rx.drawImage(canvas, 0, 0);
    return patches.map((m) => {
      m.getWorldPosition(v3); v3.project(camera);
      const px = Math.round((v3.x + 1) / 2 * rd.width), py = Math.round((1 - v3.y) / 2 * rd.height);
      if (px < 3 || py < 3 || px > rd.width - 4 || py > rd.height - 4 || v3.z > 1) return null;
      const d = rx.getImageData(px - 2, py - 2, 5, 5).data; let r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      return [Math.round(r / 25), Math.round(g / 25), Math.round(b / 25)];
    });
  }
  function summarize(rs) {
    const gray = rs.slice(18, 24).filter(Boolean); if (!gray.length || !rs[18]) return null;
    const rb = gray.reduce((s, c) => s + (c[0] - c[2]), 0) / gray.length, chroma = gray.reduce((s, c) => s + (Math.max(...c) - Math.min(...c)), 0) / gray.length;
    return { white: rs[18], grayRB: +rb.toFixed(1), grayChroma: +chroma.toFixed(1), patches: rs };
  }
  function measure(renderer, scene, camera) {
    const cv = renderer.domElement; let before = null;
    if (st.wb) { setIllum(lampLin); renderer.render(scene, camera); before = summarize(readPatches(cv, camera)); setIllum(illum); renderer.render(scene, camera); }
    const now = summarize(readPatches(cv, camera));
    out.readings = st.wb ? { before, after: now } : { before: now, after: null };
    out.measures++;
  }

  // ================= 灯光模式 =================
  function applyLighting(dark) {
    st.dark = dark;
    tableMat.color.set(dark ? 0x26262b : 0xcfcfd4); backMat.color.set(dark ? 0x141418 : 0xe2e2e6);
    outlineMat.color.set(dark ? 0xffffff : 0x222226); ridgeMat.color.set(dark ? 0xffffff : 0x333338); ridgeMat.opacity = dark ? 0.22 : 0.35;
    env.material.opacity = dark ? 0.22 : 0.3; baseMat.opacity = dark ? 0.55 : 0.7; fpts.material.size = dark ? 0.028 : 0.024;
    wline.material.color.set(dark ? 0xffffff : 0x333338); wdot.material.color.set(dark ? 0xffffff : 0x333338);
  }
  function setSub(s) { st.sub = s; out.sub = s; vol.visible = s === 'volume'; chk.visible = s === 'checker'; }
  function set(k, v) { st[k] = v; out[k] = v; if (k === 'srgb') pS.visible = v; if (k === 'p3') pP.visible = v; if (k === 'pts') fpts.visible = v; if (['K', 'az', 'el', 'wb'].includes(k)) updateLamp(); }
  setSub('volume');
  return { root, st, out, setSub, set, updateFrame, measure, applyLighting, center: CEN };
}
