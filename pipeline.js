/* 所见相机 · 统一渲染管线
 * renderFrame(src, params) -> 新 ImageData
 * 实时预览、定帧预览、最终导出三处都只调用这一个函数，参数对象也是同一份。
 * 纯 JS 逐像素计算，不用 CSS filter，不用 GPU，结果在同一浏览器里可逐位复现。
 */
(function (global) {
  'use strict';

  var DEFAULT_PARAMS = Object.freeze({ temperature: 0, tint: 0, exposure: 0, contrast: 0, saturation: 0 });

  // sRGB <-> 线性
  var S2L = new Float32Array(256);
  for (var i = 0; i < 256; i++) {
    var c = i / 255;
    S2L[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function lin2srgb(v) {
    if (v <= 0) return 0;
    if (v >= 1) return 1;
    return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  }

  function clampNum(v, lo, hi, d) {
    v = Number(v);
    if (!isFinite(v)) return d;
    return Math.min(hi, Math.max(lo, v));
  }

  function normalizeParams(p) {
    p = p || {};
    return {
      temperature: clampNum(p.temperature, -100, 100, 0), // + 暖  - 冷
      tint: clampNum(p.tint, -100, 100, 0),               // + 品红 - 绿
      exposure: clampNum(p.exposure, -2, 2, 0),           // EV
      contrast: clampNum(p.contrast, -100, 100, 0),
      saturation: clampNum(p.saturation, -100, 100, 0)
    };
  }

  // 由参数生成三条通道查找表（白平衡增益 + 曝光在线性光里做，对比度在显示空间做）
  function buildLuts(p) {
    var t = p.temperature / 100, g = p.tint / 100;
    var gr = Math.pow(2, 0.35 * t), gb = Math.pow(2, -0.35 * t), gg = Math.pow(2, -0.25 * g);
    var norm = 0.2126 * gr + 0.7152 * gg + 0.0722 * gb; // 保持亮度大致不变
    var ev = Math.pow(2, p.exposure);
    var gains = [gr / norm * ev, gg / norm * ev, gb / norm * ev];
    var k = 1 + p.contrast / 100;
    var luts = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
    for (var ch = 0; ch < 3; ch++) {
      for (var i = 0; i < 256; i++) {
        var v = lin2srgb(S2L[i] * gains[ch]);
        v = (v - 0.5) * k + 0.5;
        luts[ch][i] = v * 255;
      }
    }
    return luts;
  }

  function renderInto(src, dst, params) {
    var p = normalizeParams(params);
    var L = buildLuts(p), LR = L[0], LG = L[1], LB = L[2];
    var s = 1 + p.saturation / 100;
    var a = src.data, o = dst.data, n = a.length;
    for (var i = 0; i < n; i += 4) {
      var r = LR[a[i]], g = LG[a[i + 1]], b = LB[a[i + 2]];
      if (s !== 1) {
        var y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = y + (r - y) * s; g = y + (g - y) * s; b = y + (b - y) * s;
      }
      o[i] = r; o[i + 1] = g; o[i + 2] = b; // Uint8ClampedArray 自动截断并取整
      o[i + 3] = 255;
    }
    return dst;
  }

  function renderFrame(src, params) {
    var dst = (typeof ImageData !== 'undefined')
      ? new ImageData(src.width, src.height)
      : { width: src.width, height: src.height, data: new Uint8ClampedArray(src.width * src.height * 4) };
    return renderInto(src, dst, params);
  }

  // ---------- 一致性指标 ----------
  function f(t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; }
  function lab(r, g, b, out) {
    var R = S2L[r], G = S2L[g], B = S2L[b];
    var X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
    var Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    var Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
    var fx = f(X), fy = f(Y), fz = f(Z);
    out[0] = 116 * fy - 16; out[1] = 500 * (fx - fy); out[2] = 200 * (fy - fz);
  }

  function compareImages(A, B) {
    if (A.width !== B.width || A.height !== B.height) throw new Error('尺寸不一致: ' + A.width + 'x' + A.height + ' vs ' + B.width + 'x' + B.height);
    var a = A.data, b = B.data, n = a.length, px = n / 4;
    var sumAbs = 0, sumSq = 0, diffPx = 0, maxAbs = 0;
    var mA = [0, 0, 0], mB = [0, 0, 0];
    var sumLA = 0, sumLB = 0, sumDE = 0, maxDE = 0;
    var la = [0, 0, 0], lb = [0, 0, 0];
    for (var i = 0; i < n; i += 4) {
      var same = true;
      for (var c = 0; c < 3; c++) {
        var d = a[i + c] - b[i + c];
        if (d !== 0) same = false;
        var ad = d < 0 ? -d : d;
        sumAbs += ad; sumSq += d * d; if (ad > maxAbs) maxAbs = ad;
        mA[c] += a[i + c]; mB[c] += b[i + c];
      }
      lab(a[i], a[i + 1], a[i + 2], la);
      sumLA += la[0];
      if (same) { sumLB += la[0]; continue; }
      diffPx++;
      lab(b[i], b[i + 1], b[i + 2], lb);
      sumLB += lb[0];
      var de = Math.sqrt((la[0] - lb[0]) * (la[0] - lb[0]) + (la[1] - lb[1]) * (la[1] - lb[1]) + (la[2] - lb[2]) * (la[2] - lb[2]));
      sumDE += de; if (de > maxDE) maxDE = de;
    }
    var mse = sumSq / (px * 3);
    return {
      width: A.width, height: A.height, pixels: px,
      mae: sumAbs / (px * 3),
      mse: mse,
      psnr: mse === 0 ? Infinity : 10 * Math.log10(255 * 255 / mse),
      maxAbs: maxAbs,
      diffPixels: diffPx,
      dL: sumLB / px - sumLA / px,
      dR: (mB[0] - mA[0]) / px, dG: (mB[1] - mA[1]) / px, dB: (mB[2] - mA[2]) / px,
      dE: sumDE / px, maxDE: maxDE
    };
  }

  // 判定阈值：PNG 是无损，必须逐位一致；JPEG 95% 允许编码噪声，但要低于人眼可察觉门槛（ΔE≈2.3）
  var THRESHOLDS = {
    png: { mae: 0, dE: 0, dL: 0, label: 'PNG 无损：MAE = 0 且 ΔE = 0（逐位一致）' },
    jpeg: { mae: 2.0, dE: 2.0, dL: 0.5, label: 'JPEG 95%：MAE ≤ 2.0、平均 ΔE ≤ 2.0、|ΔL| ≤ 0.5' }
  };
  function judge(m, format) {
    var t = THRESHOLDS[format] || THRESHOLDS.png;
    var ok = m.mae <= t.mae && m.dE <= t.dE && Math.abs(m.dL) <= t.dL;
    return { pass: ok, badge: ok ? 'PASS' : 'WARN', rule: t.label };
  }

  var api = { DEFAULT_PARAMS: DEFAULT_PARAMS, normalizeParams: normalizeParams, renderFrame: renderFrame, renderInto: renderInto, compareImages: compareImages, judge: judge, THRESHOLDS: THRESHOLDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.SeenPipeline = api;
})(typeof window !== 'undefined' ? window : globalThis);
