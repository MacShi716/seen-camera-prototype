/* 所见相机 · 色度学小工具（3D 实验室用，不参与定帧/导出像素）
 * CIE 1931 2° 光谱轨迹（380–700nm，每 10nm，公开表值）、sRGB ↔ XYZ ↔ xyY、
 * BT.709 / Display-P3 基色、黑体色温 → 色度（Kim 等 2002 普朗克轨迹三次近似）→ 线性 sRGB、白平衡增益。
 */
(function (global) {
  'use strict';
  var LOCUS = [
    [380, 0.1741, 0.0050], [390, 0.1738, 0.0049], [400, 0.1733, 0.0048], [410, 0.1726, 0.0048], [420, 0.1714, 0.0051],
    [430, 0.1689, 0.0069], [440, 0.1644, 0.0109], [450, 0.1566, 0.0177], [460, 0.1440, 0.0297], [470, 0.1241, 0.0578],
    [480, 0.0913, 0.1327], [490, 0.0454, 0.2950], [500, 0.0082, 0.5384], [510, 0.0139, 0.7502], [520, 0.0743, 0.8338],
    [530, 0.1547, 0.8059], [540, 0.2296, 0.7543], [550, 0.3016, 0.6923], [560, 0.3731, 0.6245], [570, 0.4441, 0.5547],
    [580, 0.5125, 0.4866], [590, 0.5752, 0.4242], [600, 0.6270, 0.3725], [610, 0.6658, 0.3340], [620, 0.6915, 0.3083],
    [630, 0.7079, 0.2920], [640, 0.7190, 0.2809], [650, 0.7260, 0.2740], [660, 0.7300, 0.2700], [670, 0.7320, 0.2680],
    [680, 0.7334, 0.2666], [690, 0.7344, 0.2656], [700, 0.7347, 0.2653]
  ];
  var D65 = [0.3127, 0.3290];
  var SRGB = [[0.64, 0.33], [0.30, 0.60], [0.15, 0.06]];
  var P3 = [[0.680, 0.320], [0.265, 0.690], [0.150, 0.060]];
  // ColorChecker 24 色公开 sRGB 近似参考值（D65），第 4 行为 6 级中性灰
  var CHECKER = [
    ['深肤色', 115, 82, 68], ['浅肤色', 194, 150, 130], ['蓝天', 98, 122, 157], ['植物绿', 87, 108, 67], ['蓝花', 133, 128, 177], ['蓝绿', 103, 189, 170],
    ['橙', 214, 126, 44], ['紫蓝', 80, 91, 166], ['中红', 193, 90, 99], ['紫', 94, 60, 108], ['黄绿', 157, 188, 64], ['橙黄', 224, 163, 46],
    ['蓝', 56, 61, 150], ['绿', 70, 148, 73], ['红', 175, 54, 60], ['黄', 231, 199, 31], ['品红', 187, 86, 149], ['青', 8, 133, 161],
    ['白 9.5', 243, 243, 242], ['中性 8', 200, 200, 200], ['中性 6.5', 160, 160, 160], ['中性 5', 122, 122, 121], ['中性 3.5', 85, 85, 85], ['黑 2', 52, 52, 52]
  ];

  function s2l(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function l2s(v) { v = Math.max(0, Math.min(1, v)); return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055); }
  function linToXYZ(r, g, b) { return [0.4124 * r + 0.3576 * g + 0.1805 * b, 0.2126 * r + 0.7152 * g + 0.0722 * b, 0.0193 * r + 0.1192 * g + 0.9505 * b]; }
  function xyzToLin(X, Y, Z) { return [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.2040 * Y + 1.0570 * Z]; }
  function srgbToXyY(r8, g8, b8) {
    var X = linToXYZ(s2l(r8), s2l(g8), s2l(b8)), s = X[0] + X[1] + X[2];
    if (s < 1e-9) return [D65[0], D65[1], 0];
    return [X[0] / s, X[1] / s, X[1]];
  }
  function xyYToXYZ(x, y, Y) { return [x * Y / y, Y, (1 - x - y) * Y / y]; }
  // 色度点的可显示近似颜色（超出 sRGB 时截断并归一，只用于上色）
  function xyToDisplay(x, y) {
    var c = xyzToLin.apply(null, xyYToXYZ(x, y, 1)), mn = Math.min(c[0], c[1], c[2]);
    if (mn < 0) c = c.map(function (v) { return v - mn; });
    var mx = Math.max(c[0], c[1], c[2]) || 1; return c.map(function (v) { return v / mx; });
  }
  function polyArea(p) { var a = 0; for (var i = 0; i < p.length; i++) { var j = (i + 1) % p.length; a += p[i][0] * p[j][1] - p[j][0] * p[i][1]; } return Math.abs(a) / 2; }
  function locusPoly() { return LOCUS.map(function (l) { return [l[1], l[2]]; }); }
  function bary(p, t) {
    var d = (t[1][1] - t[2][1]) * (t[0][0] - t[2][0]) + (t[2][0] - t[1][0]) * (t[0][1] - t[2][1]);
    var a = ((t[1][1] - t[2][1]) * (p[0] - t[2][0]) + (t[2][0] - t[1][0]) * (p[1] - t[2][1])) / d;
    var b = ((t[2][1] - t[0][1]) * (p[0] - t[2][0]) + (t[0][0] - t[2][0]) * (p[1] - t[2][1])) / d;
    return [a, b, 1 - a - b];
  }
  function inTri(p, t, eps) { var w = bary(p, t), e = eps || 0; return w[0] >= -e && w[1] >= -e && w[2] >= -e; }
  // 黑体（普朗克轨迹）色度：Kim 等 2002 三次近似，适用 1667–25000K
  function cctToXy(T) {
    T = Math.max(1667, Math.min(25000, T));
    var t = 1e3 / T, x, y;
    if (T <= 4000) x = -0.2661239 * t * t * t - 0.2343589 * t * t + 0.8776956 * t + 0.179910;
    else x = -3.0258469 * t * t * t + 2.1070379 * t * t + 0.2226347 * t + 0.240390;
    if (T <= 2222) y = -1.1063814 * x * x * x - 1.34811020 * x * x + 2.18555832 * x - 0.20219683;
    else if (T <= 4000) y = -0.9549476 * x * x * x - 1.37418593 * x * x + 2.09137015 * x - 0.16748867;
    else y = 3.0817580 * x * x * x - 5.87338670 * x * x + 3.75112997 * x - 0.37001483;
    return [x, y];
  }
  // 黑体色温 → 线性 sRGB 光色（最大通道归一为 1）
  function cctToLinear(T) {
    var xy = cctToXy(T), c = xyzToLin.apply(null, xyYToXYZ(xy[0], xy[1], 1));
    c = c.map(function (v) { return Math.max(0, v); }); var mx = Math.max(c[0], c[1], c[2]); return c.map(function (v) { return v / mx; });
  }
  // 白平衡增益（von Kries，线性 sRGB 通道增益，以 G 为基准）：灯光色 × 增益 = 中性
  function wbGains(light) { return [light[1] / light[0], 1, light[1] / light[2]]; }
  // 受光后读数（漫反射近似）：反射率(sRGB) × 光色 × 增益 × 曝光 → sRGB
  function litReading(rgb8, light, gains, k) {
    gains = gains || [1, 1, 1]; k = k == null ? 1 : k;
    return [0, 1, 2].map(function (i) { return Math.round(l2s(s2l(rgb8[i]) * light[i] * gains[i] * k)); });
  }
  var api = { LOCUS: LOCUS, D65: D65, SRGB: SRGB, P3: P3, CHECKER: CHECKER, s2l: s2l, l2s: l2s, srgbToXyY: srgbToXyY, xyYToXYZ: xyYToXYZ, xyToDisplay: xyToDisplay,
    polyArea: polyArea, locusPoly: locusPoly, bary: bary, inTri: inTri, cctToXy: cctToXy, cctToLinear: cctToLinear, wbGains: wbGains, litReading: litReading };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.SeenColor = api;
})(typeof window !== 'undefined' ? window : globalThis);
