/* 所见相机 · 基准测试卡（程序生成，1600×1200）
 * 这些不是实拍照片，是按已知光照和已知反射率画出来的参照图：每个分区都有标注，方便用来检查偏色、曝光和对比度。
 * 暖光卡里的光源色是按 ~2800K 钨丝灯的相对光谱（线性光里 R:G:B ≈ 1 : 0.55 : 0.26）模拟的。
 */
(function (global) {
  'use strict';
  var W = 1600, H = 1200;
  var FONT = '"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif';

  function s2l(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function l2s(v) { v = Math.max(0, Math.min(1, v)); return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055); }
  function lit(rgb, m, gain) { m = m || [1, 1, 1]; gain = gain == null ? 1 : gain; return 'rgb(' + [0, 1, 2].map(function (i) { return Math.round(l2s(s2l(rgb[i]) * m[i] * gain)); }).join(',') + ')'; }
  function g(v) { return [v, v, v]; }
  function rgbs(c) { return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; }

  function canvas() { var c = document.createElement('canvas'); c.width = W; c.height = H; return c; }
  function label(x, px, py, txt, size, align) {
    size = size || 28; x.save();
    x.font = '600 ' + size + 'px ' + FONT; x.textBaseline = 'top';
    var w = Math.ceil(x.measureText(txt).width) + 20;
    if (align === 'right') px -= w; else if (align === 'center') px -= w / 2;
    x.fillStyle = 'rgba(0,0,0,0.66)'; x.fillRect(px, py, w, size + 14);
    x.fillStyle = '#fff'; x.fillText(txt, px + 10, py + 7);
    x.restore();
  }
  function rect(x, fill, px, py, w, h, shadow) {
    x.save();
    if (shadow) { x.shadowColor = 'rgba(0,0,0,0.55)'; x.shadowBlur = shadow; x.shadowOffsetY = shadow / 3; }
    x.fillStyle = fill; x.fillRect(px, py, w, h); x.restore();
  }
  // 固定种子的颗粒，让 JPEG 压缩和暗部噪声更接近实拍
  function grain(c, amp, seed) {
    var x = c.getContext('2d'), im = x.getImageData(0, 0, W, H), d = im.data, s = seed >>> 0;
    for (var i = 0; i < d.length; i += 4) {
      s = (s * 1664525 + 1013904223) >>> 0; var n = ((s >>> 8) & 255) / 255 - 0.5;
      s = (s * 1664525 + 1013904223) >>> 0; n += ((s >>> 8) & 255) / 255 - 0.5; // 近似高斯
      n *= amp; d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    x.putImageData(im, 0, 0);
  }
  function vignette(x, cx, cy, r, strength) {
    var v = x.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,' + strength + ')');
    x.fillStyle = v; x.fillRect(0, 0, W, H);
  }

  // ---------- 1. 室内暖光基准卡 ----------
  function makeWarm() {
    var c = canvas(), x = c.getContext('2d'), L = [1, 0.55, 0.26];
    // 墙
    var wall = x.createLinearGradient(0, 0, 0, 560); wall.addColorStop(0, lit([205, 196, 182], L, 0.85)); wall.addColorStop(1, lit([228, 218, 202], L, 1.0));
    x.fillStyle = wall; x.fillRect(0, 0, W, 560);
    // 木桌
    var tb = x.createLinearGradient(0, 560, 0, H); tb.addColorStop(0, lit([156, 104, 62], L, 1.0)); tb.addColorStop(1, lit([128, 82, 48], L, 0.8));
    x.fillStyle = tb; x.fillRect(0, 560, W, H - 560);
    for (var i = 0; i < 110; i++) {
      var y0 = 566 + i * 5.8, ph = i * 1.7;
      x.beginPath(); x.moveTo(0, y0);
      for (var px = 0; px <= W; px += 40) x.lineTo(px, y0 + Math.sin(px / 210 + ph) * 3 + Math.sin(px / 53 + ph * 2) * 1.2);
      x.strokeStyle = i % 3 ? 'rgba(60,32,14,' + (0.05 + (i % 5) * 0.015) + ')' : 'rgba(255,214,160,0.05)'; x.lineWidth = 1 + (i % 4) * 0.5; x.stroke();
    }
    x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(0, 556, W, 8); // 桌沿
    // 灯：灯罩剪影 + 灯泡 + 光晕
    x.fillStyle = '#17110c'; x.beginPath(); x.moveTo(190, 0); x.lineTo(410, 0); x.lineTo(360, 74); x.lineTo(240, 74); x.closePath(); x.fill();
    x.globalCompositeOperation = 'lighter';
    var glow = x.createRadialGradient(300, 100, 8, 300, 100, 980);
    glow.addColorStop(0, 'rgba(255,205,130,0.78)'); glow.addColorStop(0.15, 'rgba(255,170,90,0.34)'); glow.addColorStop(1, 'rgba(255,140,60,0)');
    x.fillStyle = glow; x.fillRect(0, 0, W, H);
    x.globalCompositeOperation = 'source-over';
    var bulb = x.createRadialGradient(300, 96, 4, 300, 96, 34); bulb.addColorStop(0, '#fff6dc'); bulb.addColorStop(0.55, '#ffd89a'); bulb.addColorStop(1, 'rgba(255,190,110,0)');
    x.fillStyle = bulb; x.beginPath(); x.arc(300, 96, 34, 0, 6.2832); x.fill();
    vignette(x, 420, 260, 1500, 0.5);

    // 白纸（略微旋转）
    x.save(); x.translate(130, 640); x.rotate(-0.035);
    rect(x, lit(g(240), L, 1.05), 0, 0, 500, 340, 26);
    x.fillStyle = 'rgba(0,0,0,0.05)'; for (var k = 1; k < 8; k++) x.fillRect(24, k * 40, 452, 1);
    x.restore();
    label(x, 140, 984, '白纸（应偏白）', 26);
    // 中性灰/白平衡参考条：11 级
    var vals = [242, 216, 190, 165, 140, 118, 96, 74, 52, 32, 14];
    for (var j = 0; j < 11; j++) rect(x, lit(g(vals[j]), L, 1.0), 700 + j * 74, 640, 74, 150, j === 0 ? 14 : 0);
    x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = 3; x.strokeRect(700, 640, 814, 150);
    label(x, 700, 800, '中性灰 / 白平衡参考条（反射率 242→14，11 级）', 26);
    // 第二行
    rect(x, lit(g(119), L, 1.0), 700, 880, 170, 120, 10); label(x, 700, 1008, '18% 中灰', 24);
    var skins = [[245, 206, 184], [205, 150, 120], [125, 85, 62]];
    for (var s = 0; s < 3; s++) rect(x, lit(skins[s], L, 1.0), 900 + s * 130, 880, 120, 120, 10);
    label(x, 900, 1008, '肤色（浅/中/深）', 24);
    var wd = x.createLinearGradient(1300, 0, 1500, 0); wd.addColorStop(0, lit([176, 118, 70], L, 1)); wd.addColorStop(1, lit([150, 98, 56], L, 1));
    rect(x, wd, 1300, 880, 110, 120, 10);
    for (var q = 0; q < 14; q++) { x.fillStyle = 'rgba(70,38,16,0.22)'; x.fillRect(1300, 886 + q * 8.5, 110, 1.4); }
    label(x, 1300, 1008, '暖木', 24);
    rect(x, lit([232, 214, 170], L, 1.0), 1420, 880, 94, 120, 10); label(x, 1530, 1008, '米色纸', 24, 'right');
    // 标题条
    label(x, 24, 24, '室内暖光基准卡 · 程序生成，模拟约 2800K 钨丝灯', 30);
    label(x, 24, 76, '目标：把中性灰条和白纸校成无色偏，肤色和木头保持温暖', 24);
    label(x, 380, 124, '光源 ≈2800K（模拟）', 22);
    grain(c, 2.2, 7);
    return c;
  }

  // ---------- 2. 逆光人像基准卡 ----------
  function makeBacklit() {
    var c = canvas(), x = c.getContext('2d');
    var room = x.createLinearGradient(0, 0, W, 0); room.addColorStop(0, rgbs([36, 31, 28])); room.addColorStop(1, rgbs([66, 58, 52]));
    x.fillStyle = room; x.fillRect(0, 0, W, H);
    // 窗：天空渐变（基本过曝）
    var sky = x.createLinearGradient(0, 70, 0, 760); sky.addColorStop(0, '#f2f7ff'); sky.addColorStop(0.55, '#ffffff'); sky.addColorStop(1, '#fff1d6');
    x.fillStyle = sky; x.fillRect(900, 70, 620, 700);
    x.globalCompositeOperation = 'lighter';
    var bloom = x.createRadialGradient(1210, 400, 40, 1210, 400, 760); bloom.addColorStop(0, 'rgba(255,245,225,0.55)'); bloom.addColorStop(1, 'rgba(255,235,205,0)');
    x.fillStyle = bloom; x.fillRect(0, 0, W, H);
    x.globalCompositeOperation = 'source-over';
    x.fillStyle = 'rgba(48,38,32,0.92)'; x.fillRect(1200, 70, 18, 700); x.fillRect(900, 400, 620, 18);
    x.fillStyle = 'rgb(58,48,42)'; x.fillRect(884, 54, 652, 16); x.fillRect(884, 770, 652, 24); x.fillRect(884, 54, 16, 740); x.fillRect(1520, 54, 16, 740);
    // 人像：身体
    x.save(); x.shadowColor = 'rgba(0,0,0,0.5)'; x.shadowBlur = 30;
    x.fillStyle = 'rgb(30,34,42)'; x.beginPath(); x.moveTo(430, 1000); x.bezierCurveTo(440, 800, 520, 730, 700, 700); x.lineTo(940, 700); x.bezierCurveTo(1120, 730, 1200, 800, 1210, 1000); x.closePath(); x.fill(); x.restore();
    // 衣服受窗光的边缘光
    x.save(); x.strokeStyle = 'rgba(255,238,205,0.85)'; x.lineWidth = 5; x.shadowColor = 'rgba(255,230,190,0.9)'; x.shadowBlur = 16;
    x.beginPath(); x.moveTo(1210, 1000); x.bezierCurveTo(1200, 800, 1120, 730, 940, 700); x.stroke(); x.restore();
    // 脖子
    x.fillStyle = 'rgb(88,62,50)'; x.fillRect(745, 600, 150, 120);
    // 头：脸（暗部中间调）
    var face = x.createLinearGradient(700, 400, 940, 640); face.addColorStop(0, 'rgb(122,88,72)'); face.addColorStop(1, 'rgb(84,58,47)');
    x.fillStyle = face; x.beginPath(); x.ellipse(820, 520, 118, 150, 0, 0, 6.2832); x.fill();
    // 头发
    x.fillStyle = 'rgb(26,20,18)'; x.beginPath(); x.ellipse(820, 462, 126, 138, 0, Math.PI, 6.2832); x.fill(); x.fillRect(694, 462, 22, 80); x.fillRect(924, 462, 22, 80);
    // 五官（低对比）
    x.fillStyle = 'rgba(40,26,22,0.55)'; x.beginPath(); x.ellipse(782, 520, 14, 7, 0, 0, 6.2832); x.fill(); x.beginPath(); x.ellipse(858, 520, 14, 7, 0, 0, 6.2832); x.fill();
    x.fillStyle = 'rgba(60,34,30,0.5)'; x.beginPath(); x.ellipse(820, 600, 28, 8, 0, 0, 6.2832); x.fill();
    x.fillStyle = 'rgba(50,30,24,0.28)'; x.beginPath(); x.ellipse(820, 560, 12, 22, 0, 0, 6.2832); x.fill();
    // 头发和脸的边缘光
    x.save(); x.strokeStyle = 'rgba(255,240,215,0.9)'; x.lineWidth = 6; x.shadowColor = 'rgba(255,235,200,0.95)'; x.shadowBlur = 22;
    x.beginPath(); x.ellipse(820, 482, 124, 168, 0, -1.2, 0.5); x.stroke(); x.restore();
    // 暗部细节条
    var dk = [8, 16, 24, 32];
    for (var i = 0; i < 4; i++) rect(x, rgbs(g(dk[i])), 80 + i * 96, 640, 90, 150);
    label(x, 80, 800, '暗部细节 8 / 16 / 24 / 32', 24);
    // 灰阶动态范围标尺 21 级
    for (var k = 0; k < 21; k++) { var v = Math.round(k * 255 / 20); rect(x, rgbs(g(v)), 100 + k * 67, 1020, 67, 80); }
    x.strokeStyle = '#000'; x.lineWidth = 2; x.strokeRect(100, 1020, 1407, 80);
    [0, 64, 128, 192, 255].forEach(function (v) { label(x, 100 + (v / 255) * 1340 + 33, 1108, String(v), 22, 'center'); });
    label(x, 24, 24, '逆光人像基准卡 · 程序生成', 30);
    label(x, 24, 76, '目标：窗口高光不再死白，脸部提到中间调，暗部不死黑', 24);
    label(x, 1208, 800, '窗口高光（应接近溢出 ≥254）', 24, 'center');
    label(x, 560, 300, '人像面部（中间调偏暗）', 24);
    label(x, 100, 960, '灰阶动态范围标尺 0–255（死黑 ≤1，溢出 ≥254）', 24);
    grain(c, 2.6, 11);
    return c;
  }

  // ---------- 3. 夜景霓虹基准卡 ----------
  function makeNeon() {
    var c = canvas(), x = c.getContext('2d');
    var sky = x.createLinearGradient(0, 0, 0, 700); sky.addColorStop(0, rgbs([4, 6, 16])); sky.addColorStop(1, rgbs([18, 12, 34]));
    x.fillStyle = sky; x.fillRect(0, 0, W, 700);
    // 楼
    var seed = 5; function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    for (var b = 0; b < 14; b++) {
      var bx = b * 118 - 20, bh = 260 + rnd() * 330, bw = 100 + rnd() * 40;
      x.fillStyle = rgbs([10 + (b % 3) * 3, 10 + (b % 3) * 2, 20 + (b % 4) * 3]); x.fillRect(bx, 700 - bh, bw, bh);
      for (var wy = 700 - bh + 16; wy < 680; wy += 26) for (var wx = bx + 10; wx < bx + bw - 12; wx += 20) {
        var r = rnd();
        if (r < 0.12) { x.fillStyle = 'rgba(235,175,75,' + (0.5 + rnd() * 0.4) + ')'; x.fillRect(wx, wy, 9, 13); }
        else if (r < 0.5) { x.fillStyle = 'rgba(60,56,72,0.55)'; x.fillRect(wx, wy, 9, 13); }
      }
    }
    // 地面（湿路面）
    var st = x.createLinearGradient(0, 700, 0, H); st.addColorStop(0, rgbs([14, 12, 22])); st.addColorStop(1, rgbs([5, 5, 9]));
    x.fillStyle = st; x.fillRect(0, 700, W, H - 700);
    function neon(color, core, draw, bloomR) {
      x.save(); x.lineCap = 'round'; x.lineJoin = 'round';
      x.globalCompositeOperation = 'lighter';
      x.shadowColor = color; x.shadowBlur = 90; x.strokeStyle = color.replace('rgb', 'rgba').replace(')', ',0.35)'); x.lineWidth = 26; draw(); x.stroke();
      x.shadowBlur = 36; x.strokeStyle = color; x.lineWidth = 12; draw(); x.stroke();
      x.globalCompositeOperation = 'source-over'; x.shadowBlur = 8; x.shadowColor = color; x.strokeStyle = core; x.lineWidth = 5; draw(); x.stroke();
      x.restore();
    }
    var MAG = 'rgb(255,30,170)', CY = 'rgb(0,230,255)', AM = 'rgb(255,168,30)';
    function reflect(cx, w, color, y0, hh) {
      var rg = x.createLinearGradient(0, y0, 0, y0 + hh); rg.addColorStop(0, color.replace('rgb', 'rgba').replace(')', ',0.38)')); rg.addColorStop(1, color.replace('rgb', 'rgba').replace(')', ',0)'));
      x.fillStyle = rg; x.fillRect(cx - w / 2, y0, w, hh);
      for (var i = 0; i < 16; i++) { x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(cx - w / 2 - 20, y0 + 10 + i * (hh / 16), w + 40, 2 + (i % 3)); }
    }
    x.globalCompositeOperation = 'lighter'; reflect(360, 400, MAG, 720, 300); reflect(900, 240, CY, 720, 300); reflect(1300, 300, AM, 720, 260); x.globalCompositeOperation = 'source-over';
    // 招牌 1：品红框 + 斜杠
    neon(MAG, 'rgb(255,214,236)', function () { x.beginPath(); x.moveTo(190, 220); x.lineTo(530, 220); x.lineTo(530, 420); x.lineTo(190, 420); x.closePath(); x.moveTo(230, 400); x.lineTo(490, 240); });
    // 招牌 2：青色双环
    neon(CY, 'rgb(214,252,255)', function () { x.beginPath(); x.arc(900, 320, 110, 0, 6.2832); x.moveTo(960, 320); x.arc(900, 320, 60, 0, 6.2832); });
    // 招牌 3：琥珀折线
    neon(AM, 'rgb(255,240,200)', function () { x.beginPath(); x.moveTo(1130, 400); x.lineTo(1210, 250); x.lineTo(1290, 400); x.lineTo(1370, 250); x.lineTo(1450, 400); });
    // 暗部细节区：砖墙 + 阶梯
    rect(x, rgbs([12, 11, 16]), 60, 770, 700, 170);
    for (var row = 0; row < 7; row++) for (var col = 0; col < 14; col++) {
      var off = row % 2 ? 25 : 0, bv = 14 + ((row * 7 + col * 3) % 5) * 4;
      x.fillStyle = rgbs([bv + 4, bv, bv + 2]); x.fillRect(60 + col * 50 + off - (row % 2 ? 50 : 0) + 2, 770 + row * 24 + 2, 46, 20);
    }
    x.fillStyle = 'rgb(12,11,16)'; x.fillRect(0, 770, 60, 170);
    var wedge = [4, 8, 14, 22, 34];
    for (var w = 0; w < 5; w++) rect(x, rgbs(g(wedge[w])), 60 + w * 140, 960, 130, 90);
    label(x, 60, 1058, '暗部细节区：砖墙 + 阶梯 4 / 8 / 14 / 22 / 34', 24);
    // 色彩溢出参考块：同一块 18% 中灰被不同霓虹照亮
    var spill = [[1.0, 0.12, 0.62, 0.55, '品红溢出'], [0.0, 0.85, 1.0, 0.45, '青色溢出'], [1.0, 0.55, 0.06, 0.5, '琥珀溢出']];
    for (var s = 0; s < 3; s++) { rect(x, lit(g(119), [spill[s][0], spill[s][1], spill[s][2]], spill[s][3]), 880 + s * 230, 780, 210, 170, 12); label(x, 880 + s * 230, 958, spill[s][4], 22); }
    rect(x, rgbs(g(40)), 880, 1000, 210, 80); label(x, 880, 1088, '中灰（无霓虹光）', 22);
    x.fillStyle = 'rgba(255,255,255,0.0)';
    label(x, 24, 24, '夜景霓虹基准卡 · 程序生成', 30);
    label(x, 24, 76, '目标：霓虹不过曝成死白，天空和暗部不糊成一片', 24);
    label(x, 190, 436, '品红霓虹', 22); label(x, 900, 450, '青色霓虹', 22, 'center'); label(x, 1130, 416, '琥珀霓虹', 22);
    grain(c, 3.2, 23);
    return c;
  }

  // ---------- 4. 白纸校色基准卡 ----------
  function makeWhite() {
    var c = canvas(), x = c.getContext('2d');
    x.fillStyle = rgbs(g(66)); x.fillRect(0, 0, W, H);
    // 白纸：D65 参考白（纸面反射率约 90% → sRGB 243）
    rect(x, rgbs(g(243)), 60, 60, 960, 700, 30);
    x.fillStyle = 'rgba(0,0,0,0.035)'; for (var k = 1; k < 28; k++) x.fillRect(60, 60 + k * 25, 960, 1);
    label(x, 80, 80, '标准白纸区 · D65 参考白 sRGB 243/243/243', 26);
    label(x, 80, 700, '把真实白纸放在屏幕旁，两张纸应同色', 24);
    // 18% 中灰
    rect(x, rgbs(g(119)), 1060, 60, 480, 250, 16); label(x, 1070, 70, '18% 中灰 sRGB 119/119/119', 24);
    // 24 色
    var CC = [[115,82,68],[194,150,130],[98,122,157],[87,108,67],[133,128,177],[103,189,170],[214,126,44],[80,91,166],[193,90,99],[94,60,108],[157,188,64],[224,163,46],[56,61,150],[70,148,73],[175,54,60],[231,199,31],[187,86,149],[8,133,161],[243,243,242],[200,200,200],[160,160,160],[122,122,121],[85,85,85],[52,52,52]];
    rect(x, '#101010', 1050, 340, 500, 440, 14);
    CC.forEach(function (rgb, i) { var col = i % 6, row = Math.floor(i / 6); x.fillStyle = rgbs(rgb); x.fillRect(1064 + col * 80, 380 + row * 80, 72, 72); });
    label(x, 1064, 345, '24 色色块（近似 ColorChecker 公开值）', 22);
    // 灰阶渐变 + 阶梯
    var gr = x.createLinearGradient(60, 0, 1540, 0); gr.addColorStop(0, '#000'); gr.addColorStop(1, '#fff');
    x.fillStyle = gr; x.fillRect(60, 830, 1480, 110);
    [0, 64, 128, 192, 255].forEach(function (v) { label(x, 60 + (v / 255) * 1480, 944, String(v), 22, v === 0 ? 'left' : v === 255 ? 'right' : 'center'); });
    for (var s = 0; s < 21; s++) { var v = Math.round(s * 255 / 20); x.fillStyle = rgbs(g(v)); x.fillRect(60 + s * (1480 / 21), 1000, 1480 / 21 + 1, 90); }
    label(x, 60, 780, '灰阶渐变 0→255（连续）', 22); label(x, 60, 1094, '21 级灰阶（每级 12.75）', 22);
    label(x, 24, 1150, '白纸校色基准卡 · 程序生成（标注的是 sRGB 数值，不是仪器测量值）', 26);
    // 不加颗粒：保持纯色区数值可核对
    return c;
  }

  global.SeenCards = {
    list: [
      { id: 'warm', name: '室内暖光基准卡', desc: '≈2800K 钨丝灯 · 灰阶/白纸/肤色/木头', make: makeWarm },
      { id: 'backlit', name: '逆光人像基准卡', desc: '窗口高光 · 面部中间调 · 灰阶标尺', make: makeBacklit },
      { id: 'neon', name: '夜景霓虹基准卡', desc: '霓虹品红/青/琥珀 · 暗部细节 · 色彩溢出', make: makeNeon },
      { id: 'white', name: '白纸校色基准卡', desc: 'D65 白 · 18% 灰 · 24 色 · 灰阶渐变', make: makeWhite }
    ]
  };
})(window);
