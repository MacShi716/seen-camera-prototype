/* 所见相机 · 光学示意计算（二维子午面光线追迹，球面 + 斯涅尔定律）
 * 只用于 3D 实验室里的镜头剖面演示，不参与任何像素处理。
 * 坐标：r = 离光轴距离，y = 沿光轴（光从 y 小的一侧射入）。R > 0 表示球心在顶点的 +y 侧。
 */
(function (global) {
  'use strict';
  // 镜组：前组双凸（冕牌玻璃）、中组双凹（火石玻璃，色散校正）、光圈、后组会聚
  var ELEMENTS = [
    { id: 'L1', name: '前组双凸', y0: -1.15, t: 0.40, a: 0.74, R1: 1.55, R2: -2.6, n: 1.517 },
    { id: 'L2', name: '中组双凹（色散校正）', y0: -0.55, t: 0.12, a: 0.60, R1: -1.9, R2: 1.7, n: 1.620 },
    { id: 'L3', name: '后组会聚', y0: 0.45, t: 0.34, a: 0.58, R1: 1.25, R2: -2.2, n: 1.517 }
  ];
  var STOP = { y: -0.05, r: 0.24 };

  function surfaces() {
    var s = [];
    ELEMENTS.forEach(function (e) {
      s.push({ yv: e.y0 - e.t / 2, R: e.R1, a: e.a, n2: e.n, el: e.id });
      s.push({ yv: e.y0 + e.t / 2, R: e.R2, a: e.a, n2: 1.0, el: e.id });
    });
    return s;
  }
  // 面形：顶点 yv、半径 R 的球面在高度 r 处的 y
  function sagY(yv, R, r) { var s = R - Math.sign(R) * Math.sqrt(Math.max(0, R * R - r * r)); return yv + s; }

  function refract(d, n, eta) {
    var cosi = -(d[0] * n[0] + d[1] * n[1]);
    if (cosi < 0) { n = [-n[0], -n[1]]; cosi = -cosi; }
    var k = 1 - eta * eta * (1 - cosi * cosi);
    if (k < 0) return null; // 全反射
    var f = eta * cosi - Math.sqrt(k);
    var o = [eta * d[0] + f * n[0], eta * d[1] + f * n[1]], L = Math.hypot(o[0], o[1]);
    return [o[0] / L, o[1] / L];
  }
  // 追迹一条光线：p=[r,y], d=[dr,dy]。返回经过的点和是否被挡住
  function trace(p, d, sensorY) {
    var pts = [p.slice()], n1 = 1.0, S = surfaces(), stopChecked = false, blocked = null;
    for (var i = 0; i < S.length; i++) {
      var s = S[i];
      if (!stopChecked && s.yv > STOP.y) {
        var ts = (STOP.y - p[1]) / d[1], rs = p[0] + ts * d[0];
        if (Math.abs(rs) > STOP.r) blocked = blocked || 'stop';
        stopChecked = true;
      }
      var c = [0, s.yv + s.R], ox = p[0] - c[0], oy = p[1] - c[1];
      var b = ox * d[0] + oy * d[1], cc = ox * ox + oy * oy - s.R * s.R, disc = b * b - cc;
      if (disc < 0) { blocked = blocked || 'miss'; break; }
      var sq = Math.sqrt(disc), t1 = -b - sq, t2 = -b + sq, best = null;
      [t1, t2].forEach(function (t) { if (t > 1e-9) { var yy = p[1] + t * d[1]; if (best === null || Math.abs(yy - s.yv) < Math.abs(p[1] + best * d[1] - s.yv)) best = t; } });
      if (best === null) { blocked = blocked || 'miss'; break; }
      p = [p[0] + best * d[0], p[1] + best * d[1]]; pts.push(p.slice());
      if (Math.abs(p[0]) > s.a) blocked = blocked || 'edge';
      var nrm = [(p[0] - c[0]) / Math.abs(s.R), (p[1] - c[1]) / Math.abs(s.R)];
      var nd = refract(d, nrm, n1 / s.n2); if (!nd) { blocked = blocked || 'tir'; break; }
      d = nd; n1 = s.n2;
    }
    if (!stopChecked) { var ts2 = (STOP.y - p[1]) / d[1]; if (Math.abs(p[0] + ts2 * d[0]) > STOP.r) blocked = blocked || 'stop'; }
    if (sensorY != null) { var tt = (sensorY - p[1]) / d[1]; p = [p[0] + tt * d[0], p[1] + tt * d[1]]; pts.push(p); }
    return { points: pts, dir: d, blocked: blocked, end: p };
  }
  // 近轴焦点：平行光在后焦面与光轴交点
  function backFocus() {
    var r = trace([0.02, -2.2], [0, 1], null), p = r.end, d = r.dir;
    return p[1] + (-p[0] / d[0]) * d[1];
  }
  // 找一条从 yStart 以角度 ang 入射、在光圈面上高度为 target 的光线入射高度（二分）
  function aimAtStop(ang, target, yStart) {
    var d = [Math.sin(ang), Math.cos(ang)];
    function stopHeight(h) {
      var p = [h, yStart], S = surfaces(), n1 = 1;
      for (var i = 0; i < S.length && S[i].yv < STOP.y; i++) {
        var s = S[i], c = [0, s.yv + s.R], ox = p[0] - c[0], oy = p[1] - c[1];
        var b = ox * d[0] + oy * d[1], disc = b * b - (ox * ox + oy * oy - s.R * s.R); if (disc < 0) return NaN;
        var sq = Math.sqrt(disc), t1 = -b - sq, t2 = -b + sq;
        var t = Math.abs(p[1] + t1 * d[1] - s.yv) < Math.abs(p[1] + t2 * d[1] - s.yv) ? t1 : t2;
        p = [p[0] + t * d[0], p[1] + t * d[1]];
        var nd = refract(d, [(p[0] - c[0]) / Math.abs(s.R), (p[1] - c[1]) / Math.abs(s.R)], n1 / s.n2); if (!nd) return NaN; d = nd; n1 = s.n2;
      }
      var ts = (STOP.y - p[1]) / d[1]; var out = p[0] + ts * d[0]; d = [Math.sin(ang), Math.cos(ang)]; return out;
    }
    var lo = -1.2, hi = 1.2;
    for (var k = 0; k < 60; k++) { var mid = (lo + hi) / 2, v = stopHeight(mid); if (isNaN(v)) { hi = mid; continue; } if (v < target) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  // 生成演示光束：每个视场一条主光线 + 上下两条边缘光线
  function rayFan(fieldsDeg, sensorY, yStart) {
    yStart = yStart == null ? -2.2 : yStart;
    var out = [];
    fieldsDeg.forEach(function (fd) {
      var ang = fd * Math.PI / 180;
      [['chief', 0], ['upper', 0.9], ['lower', -0.9]].forEach(function (k) {
        var h = aimAtStop(ang, k[1] * STOP.r, yStart);
        var r = trace([h, yStart], [Math.sin(ang), Math.cos(ang)], sensorY);
        out.push({ field: fd, kind: k[0], points: r.points, blocked: r.blocked, end: r.end });
      });
    });
    return out;
  }
  function profile(e, steps) {
    steps = steps || 24; var pts = [], i, r;
    for (i = 0; i <= steps; i++) { r = e.a * i / steps; pts.push([r, sagY(e.y0 - e.t / 2, e.R1, r)]); }
    for (i = steps; i >= 0; i--) { r = e.a * i / steps; pts.push([r, sagY(e.y0 + e.t / 2, e.R2, r)]); }
    return pts;
  }
  var api = { ELEMENTS: ELEMENTS, STOP: STOP, trace: trace, backFocus: backFocus, rayFan: rayFan, profile: profile, sagY: sagY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.SeenOptics = api;
})(typeof window !== 'undefined' ? window : globalThis);
