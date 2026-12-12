const C = require('../colorsci.js');
const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); };
const near = (a, b, e) => Math.abs(a - b) <= e;
// sRGB 白 → D65
let w = C.srgbToXyY(255, 255, 255); ok(near(w[0], 0.3127, 0.001) && near(w[1], 0.3290, 0.001) && near(w[2], 1, 0.002), 'white xy ' + w);
let r = C.srgbToXyY(255, 0, 0); ok(near(r[0], 0.64, 0.002) && near(r[1], 0.33, 0.002), 'red primary ' + r);
let g = C.srgbToXyY(0, 255, 0); ok(near(g[0], 0.30, 0.002) && near(g[1], 0.60, 0.002), 'green primary');
let gr = C.srgbToXyY(128, 128, 128); ok(near(gr[0], 0.3127, 0.001) && near(gr[2], C.s2l(128), 1e-6), 'gray luminance');
// 面积占比
const A = C.polyArea(C.locusPoly()), As = C.polyArea(C.SRGB), Ap = C.polyArea(C.P3);
console.log('xy area locus', A.toFixed(4), 'sRGB', As.toFixed(4), (As / A * 100).toFixed(1) + '%', 'P3', Ap.toFixed(4), (Ap / A * 100).toFixed(1) + '%');
ok(As / A > 0.30 && As / A < 0.40 && Ap / A > 0.40 && Ap / A < 0.50 && Ap > As, 'area ratios');
// 色域包含关系
ok(C.inTri(C.D65, C.SRGB) && C.inTri(C.D65, C.P3), 'D65 inside');
ok(!C.inTri([0.0743, 0.8338], C.SRGB) && !C.inTri([0.0743, 0.8338], C.P3), '520nm outside both');
ok(C.inTri([0.67, 0.32], C.P3) && !C.inTri([0.67, 0.32], C.SRGB), 'deep red in P3 only');
// 黑体
const k27 = C.cctToXy(2700), k65 = C.cctToXy(6500);
console.log('2700K xy', k27.map(v => v.toFixed(4)), '6500K xy', k65.map(v => v.toFixed(4)));
ok(near(k27[0], 0.4599, 0.003) && near(k27[1], 0.4106, 0.003), '2700K locus');
ok(near(k65[0], 0.3135, 0.003) && near(k65[1], 0.3237, 0.003), '6500K locus');
const L27 = C.cctToLinear(2700), L65 = C.cctToLinear(6500);
console.log('2700K lin', L27.map(v => v.toFixed(3)), '6500K lin', L65.map(v => v.toFixed(3)));
ok(L27[0] === 1 && L27[2] < 0.35, '2700K warm'); ok(Math.min(...L65) > 0.85, '6500K near neutral');
for (let T = 2700; T < 6500; T += 400) { const a = C.cctToLinear(T), b = C.cctToLinear(T + 400); ok(b[2] / b[0] > a[2] / a[0], 'monotonic blue/red ' + T); }
// 白平衡方向
const G = C.wbGains(L27); ok(G[2] > G[0] && G[2] > 1 && G[0] < 1, 'wb boosts blue, cuts red at 2700K');
const before = C.litReading([243, 243, 242], L27, null, 1), after = C.litReading([243, 243, 242], L27, G, 1);
console.log('white patch 2700K before', before, 'after', after);
ok(before[0] - before[2] > 60 && Math.abs(after[0] - after[2]) <= 3, 'wb neutralizes white patch');
ok(C.CHECKER.length === 24, 'checker 24');
console.log('ALL COLORSCI TESTS OK');
