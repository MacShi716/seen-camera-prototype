(function () {
  'use strict';
  var P = window.SeenPipeline;
  var LIVE_MAX = 720, CAPTURE_MAX = 1920, STORE_KEY = 'seenCam.v1';
  var $ = function (id) { return document.getElementById(id); };

  var BUILTIN = [
    { id: 'b-standard', name: '肉眼标准', builtin: true, params: { temperature: 0, tint: 0, exposure: 0, contrast: 0, saturation: 0 } },
    { id: 'b-warm', name: '室内暖光校正', builtin: true, params: { temperature: -35, tint: 4, exposure: 0.15, contrast: 0, saturation: -5 } },
    { id: 'b-cloudy', name: '阴天自然', builtin: true, params: { temperature: 18, tint: -3, exposure: 0.25, contrast: 10, saturation: 8 } }
  ];
  var SLIDERS = [
    { key: 'temperature', label: '色温', min: -100, max: 100, step: 1, fmt: function (v) { return (v > 0 ? '+' : '') + v; }, ends: ['冷', '暖'] },
    { key: 'tint', label: '色调', min: -100, max: 100, step: 1, fmt: function (v) { return (v > 0 ? '+' : '') + v; }, ends: ['绿', '品红'] },
    { key: 'exposure', label: '曝光', min: -2, max: 2, step: 0.05, fmt: function (v) { return (v > 0 ? '+' : '') + v.toFixed(2) + 'EV'; }, ends: ['暗', '亮'] },
    { key: 'contrast', label: '对比度', min: -100, max: 100, step: 1, fmt: function (v) { return (v > 0 ? '+' : '') + v; }, ends: ['柔', '硬'] },
    { key: 'saturation', label: '饱和度', min: -100, max: 100, step: 1, fmt: function (v) { return (v > 0 ? '+' : '') + v; }, ends: ['淡', '浓'] }
  ];
  var SAMPLES = [
    { id: 'chart', name: '色卡+光影' },
    { id: 'kitchen', name: '暖光厨房', url: 'img/kitchen.jpg' },
    { id: 'night', name: '夜景高对比', url: 'img/night.jpg' },
    { id: 'sunset', name: '日落', url: 'img/sunset.jpg' }
  ];

  // ---------- 状态 ----------
  var state = loadState();
  var params = P.normalizeParams(state.params);
  var source = { kind: 'sample', sampleId: 'chart', image: null, liveData: null, label: '' };
  var stream = null, facing = 'environment';
  var preview = $('preview'), pctx = preview.getContext('2d', { willReadFrequently: true });
  var work = document.createElement('canvas'), wctx = work.getContext('2d', { willReadFrequently: true });
  var frozen = false, dirty = true, countdownTimer = null, lastResult = null;

  function loadState() {
    var d = { version: 1, params: BUILTIN[0].params, activePresetId: 'b-standard', presets: [], format: 'png', timer: 0 };
    try {
      var s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (s && s.version === 1) {
        d.params = P.normalizeParams(s.params);
        d.presets = Array.isArray(s.presets) ? s.presets.filter(validPreset).map(cleanPreset) : [];
        d.activePresetId = typeof s.activePresetId === 'string' ? s.activePresetId : null;
        d.format = s.format === 'jpeg' ? 'jpeg' : 'png';
        d.timer = [0, 3, 5].indexOf(s.timer) >= 0 ? s.timer : 0;
      }
    } catch (e) { /* 损坏的存档直接忽略 */ }
    return d;
  }
  function validPreset(p) { return p && typeof p.name === 'string' && p.name.trim() && p.params && typeof p.params === 'object'; }
  function cleanPreset(p) { return { id: typeof p.id === 'string' && p.id.indexOf('u-') === 0 ? p.id : newId(), name: p.name.trim().slice(0, 20), calib: !!p.calib, params: P.normalizeParams(p.params) }; }
  function newId() { return 'u-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function saveState() {
    state.params = params;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { toast('保存失败：浏览器存储不可用'); }
  }
  function allPresets() { return BUILTIN.concat(state.presets); }
  function findPreset(id) { return allPresets().filter(function (p) { return p.id === id; })[0] || null; }
  function sameParams(a, b) { return SLIDERS.every(function (s) { return Math.abs(a[s.key] - b[s.key]) < 1e-9; }); }

  // ---------- 提示 ----------
  var toastT = null;
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('show'); }, 2200); }
  function showMsg(html, actions) {
    var m = $('vfMsg'); m.innerHTML = '<p>' + html + '</p>'; m.hidden = false;
    (actions || []).forEach(function (a) { var b = document.createElement('button'); b.className = 'btn'; b.textContent = a.label; b.onclick = a.fn; m.appendChild(b); });
  }
  function hideMsg() { $('vfMsg').hidden = true; }
  function status(t) { $('vfStatus').textContent = t; }

  // ---------- 滑杆 ----------
  var sliderEls = {};
  function buildSliders() {
    var box = $('sliders');
    SLIDERS.forEach(function (s) {
      var row = document.createElement('div'); row.className = 'sl';
      row.innerHTML = '<label for="sl-' + s.key + '">' + s.label + '</label><input type="range" id="sl-' + s.key + '" min="' + s.min + '" max="' + s.max + '" step="' + s.step + '"><output></output>';
      var input = row.querySelector('input'), out = row.querySelector('output');
      input.addEventListener('input', function () { setParam(s.key, parseFloat(input.value)); });
      input.addEventListener('dblclick', function () { setParam(s.key, 0); });
      sliderEls[s.key] = { input: input, out: out, def: s };
      box.appendChild(row);
    });
  }
  function syncSliders() {
    SLIDERS.forEach(function (s) { var e = sliderEls[s.key]; e.input.value = params[s.key]; e.out.textContent = s.fmt(params[s.key]); });
    if (calib.active) syncCalibSlider();
  }
  function setParam(key, v) {
    var next = Object.assign({}, params); next[key] = v; params = P.normalizeParams(next);
    var act = findPreset(state.activePresetId);
    if (act && !sameParams(act.params, params)) state.activePresetId = null;
    syncSliders(); renderPresetSelect(); saveState(); dirty = true;
  }
  function applyParams(p, presetId) { params = P.normalizeParams(p); state.activePresetId = presetId || null; syncSliders(); renderPresetSelect(); saveState(); dirty = true; }

  // ---------- 预设 ----------
  function renderPresetSelect() {
    var sel = $('presetSelect'); sel.innerHTML = '';
    if (!state.activePresetId) { var o = document.createElement('option'); o.value = ''; o.textContent = '当前参数（未保存）'; sel.appendChild(o); }
    allPresets().forEach(function (p) {
      var o = document.createElement('option'); o.value = p.id; o.textContent = p.name + (p.builtin ? ' · 内置' : p.calib ? ' · 校准档' : '');
      sel.appendChild(o);
    });
    sel.value = state.activePresetId || '';
    if (!$('presetSheet').hidden) renderPresetList();
  }
  $('presetSelect').addEventListener('change', function () { var p = findPreset(this.value); if (p) { applyParams(p.params, p.id); toast('已切换到「' + p.name + '」'); } });

  function renderPresetList() {
    var ul = $('presetList'); ul.innerHTML = '';
    allPresets().forEach(function (p) {
      var li = document.createElement('li'); if (p.id === state.activePresetId) li.className = 'active';
      var nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = p.name;
      var sm = document.createElement('small'); sm.textContent = p.builtin ? '内置' : p.calib ? '校准档' : '自定义'; nm.appendChild(sm);
      li.appendChild(nm);
      li.appendChild(btn('使用', function () { applyParams(p.params, p.id); toast('已切换到「' + p.name + '」'); }));
      if (!p.builtin) {
        li.appendChild(btn('覆盖', function () { p.params = P.normalizeParams(params); state.activePresetId = p.id; saveState(); renderPresetSelect(); toast('已用当前参数覆盖「' + p.name + '」'); }));
        li.appendChild(btn('删除', function () {
          if (!confirm('删除预设「' + p.name + '」？')) return;
          state.presets = state.presets.filter(function (x) { return x.id !== p.id; });
          if (state.activePresetId === p.id) state.activePresetId = null;
          saveState(); renderPresetSelect(); toast('已删除');
        }));
      }
      ul.appendChild(li);
    });
  }
  function btn(label, fn) { var b = document.createElement('button'); b.textContent = label; b.onclick = fn; return b; }
  function addPreset(name, calibFlag) {
    name = (name || '').trim().slice(0, 20);
    if (!name) { toast('先起个名字'); return null; }
    var exist = state.presets.filter(function (p) { return p.name === name; })[0];
    if (exist) { exist.params = P.normalizeParams(params); exist.calib = exist.calib || !!calibFlag; state.activePresetId = exist.id; }
    else { exist = { id: newId(), name: name, calib: !!calibFlag, params: P.normalizeParams(params) }; state.presets.push(exist); state.activePresetId = exist.id; }
    saveState(); renderPresetSelect(); return exist;
  }
  $('btnPresets').onclick = function () { closeSheets(); renderPresetList(); $('presetSheet').hidden = false; };
  $('presetClose').onclick = function () { $('presetSheet').hidden = true; };
  $('btnNewPreset').onclick = function () { var p = addPreset($('newPresetName').value); if (p) { $('newPresetName').value = ''; toast('已保存预设「' + p.name + '」'); } };
  $('btnClearCustom').onclick = function () {
    if (!state.presets.length) { toast('没有自定义预设'); return; }
    if (!confirm('删除全部 ' + state.presets.length + ' 个自定义预设？内置预设不受影响。')) return;
    if (state.presets.some(function (p) { return p.id === state.activePresetId; })) state.activePresetId = null;
    state.presets = []; saveState(); renderPresetSelect(); toast('已清空自定义预设');
  };
  $('btnReset').onclick = function () { applyParams(BUILTIN[0].params, BUILTIN[0].id); toast('已还原为「肉眼标准」'); };
  $('btnExportJson').onclick = function () {
    var data = { app: 'seen-camera', version: 1, exportedAt: new Date().toISOString(), activePresetId: state.activePresetId, params: params, presets: state.presets };
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'seen-camera-presets.json');
  };
  $('btnImportJson').onclick = function () { $('jsonInput').click(); };
  $('jsonInput').onchange = function () {
    var f = this.files[0]; this.value = ''; if (!f) return;
    f.text().then(function (txt) {
      var d = JSON.parse(txt);
      if (!d || d.app !== 'seen-camera' || !Array.isArray(d.presets)) throw new Error('不是所见相机的预设文件');
      var n = 0;
      d.presets.filter(validPreset).forEach(function (p) {
        var c = cleanPreset(p);
        var i = state.presets.findIndex(function (x) { return x.id === c.id || x.name === c.name; });
        if (i >= 0) { c.id = state.presets[i].id; state.presets[i] = c; } else state.presets.push(c);
        n++;
      });
      saveState(); renderPresetSelect(); toast('已导入 ' + n + ' 个预设');
    }).catch(function (e) { toast('导入失败：' + e.message); });
  };

  // ---------- 画面来源 ----------
  function fitSize(w, h, max) { var s = Math.min(1, max / Math.max(w, h)); return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) }; }
  function grab(img, w, h, max) {
    var sz = fitSize(w, h, max); work.width = sz.w; work.height = sz.h;
    wctx.drawImage(img, 0, 0, sz.w, sz.h);
    return wctx.getImageData(0, 0, sz.w, sz.h);
  }
  function setSourceTab(kind) { document.querySelectorAll('.sources button').forEach(function (b) { b.classList.toggle('on', b.dataset.src === kind); }); }

  function useImage(img, label, kind) {
    stopCamera(); hideMsg();
    source.kind = kind; source.image = img; source.label = label;
    source.liveData = grab(img, img.width, img.height, LIVE_MAX);
    setSourceTab(kind); $('btnFlip').disabled = true; dirty = true;
    $('samples').hidden = kind !== 'sample';
  }
  function makeChart() {
    var W = 1600, H = 1200, c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d');
    // 桌面：左上暖光，右下渐暗
    var bg = x.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#d9c3a3'); bg.addColorStop(0.55, '#8d7a64'); bg.addColorStop(1, '#2e2722');
    x.fillStyle = bg; x.fillRect(0, 0, W, H);
    var spot = x.createRadialGradient(260, 160, 20, 260, 160, 900); spot.addColorStop(0, 'rgba(255,236,200,0.65)'); spot.addColorStop(1, 'rgba(255,236,200,0)');
    x.fillStyle = spot; x.fillRect(0, 0, W, H);
    // 卡片投影 + 卡片
    x.fillStyle = 'rgba(0,0,0,0.45)'; x.filter = 'blur(18px)'; x.fillRect(250, 230, 1140, 780); x.filter = 'none';
    x.fillStyle = '#141414'; x.fillRect(220, 190, 1140, 780);
    var CC = [[115,82,68],[194,150,130],[98,122,157],[87,108,67],[133,128,177],[103,189,170],[214,126,44],[80,91,166],[193,90,99],[94,60,108],[157,188,64],[224,163,46],[56,61,150],[70,148,73],[175,54,60],[231,199,31],[187,86,149],[8,133,161],[243,243,242],[200,200,200],[160,160,160],[122,122,121],[85,85,85],[52,52,52]];
    var pw = 160, gap = 24, ox = 220 + 48, oy = 190 + 48;
    CC.forEach(function (rgb, i) { var col = i % 6, row = Math.floor(i / 6); x.fillStyle = 'rgb(' + rgb.join(',') + ')'; x.fillRect(ox + col * (pw + gap), oy + row * (pw + gap), pw, pw); });
    // 灰阶条
    for (var i = 0; i < 32; i++) { var v = Math.round(i * 255 / 31); x.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; x.fillRect(220 + i * (1140 / 32), 1010, 1140 / 32 + 1, 70); }
    // 一张白纸
    x.save(); x.translate(1180, 1110); x.rotate(-0.08); x.fillStyle = '#f4f2ee'; x.fillRect(-150, -60, 300, 110); x.restore();
    // 整体光照渐变（右下更暗）
    var shade = x.createLinearGradient(0, 0, W, H); shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.38)');
    x.fillStyle = shade; x.fillRect(0, 0, W, H);
    return c;
  }
  function loadSample(id) {
    var s = SAMPLES.filter(function (x) { return x.id === id; })[0] || SAMPLES[0];
    source.sampleId = s.id;
    document.querySelectorAll('#samples button').forEach(function (b) { b.classList.toggle('on', b.dataset.id === s.id); });
    if (!s.url) { useImage(makeChart(), '示例 · ' + s.name, 'sample'); return Promise.resolve(); }
    return new Promise(function (res) {
      var im = new Image();
      im.onload = function () { useImage(im, '示例 · ' + s.name, 'sample'); res(); };
      im.onerror = function () { toast('样图加载失败，改用色卡'); useImage(makeChart(), '示例 · 色卡+光影', 'sample'); res(); };
      im.src = s.url;
    });
  }
  function buildSampleButtons() {
    var box = $('samples');
    SAMPLES.forEach(function (s) { var b = document.createElement('button'); b.textContent = s.name; b.dataset.id = s.id; b.onclick = function () { if (!frozen) loadSample(s.id); }; box.appendChild(b); });
  }

  function stopCamera() {
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    var v = $('video'); v.srcObject = null;
  }
  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showMsg('这个浏览器不能调用摄像头（需要 HTTPS 和支持 getUserMedia 的浏览器）。可以先用示例场景或上传照片测试。', [{ label: '用示例', fn: function () { loadSample(source.sampleId); } }]);
      return Promise.resolve(false);
    }
    stopCamera(); status('正在打开摄像头…');
    return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } } })
      .then(function (s) {
        stream = s; var v = $('video'); v.srcObject = s;
        return v.play().then(function () {
          hideMsg(); source.kind = 'camera'; source.image = null; source.liveData = null;
          source.label = facing === 'user' ? '相机 · 前置（不镜像）' : '相机 · 后置';
          setSourceTab('camera'); $('samples').hidden = true; dirty = true;
          navigator.mediaDevices.enumerateDevices().then(function (ds) {
            var cams = ds.filter(function (d) { return d.kind === 'videoinput'; }).length;
            $('btnFlip').disabled = cams < 2;
          }).catch(function () { $('btnFlip').disabled = false; });
          return true;
        });
      })
      .catch(function (e) {
        var n = e && e.name, msg;
        if (n === 'NotAllowedError' || n === 'SecurityError') msg = '摄像头权限被拒绝。请在浏览器地址栏或系统设置里允许本网站使用相机，然后再点「相机」。';
        else if (n === 'NotFoundError' || n === 'OverconstrainedError') msg = '没有找到可用的摄像头。';
        else if (n === 'NotReadableError') msg = '摄像头被别的应用占用了，关掉它再试。';
        else msg = '打开摄像头失败：' + (e && e.message || n || '未知错误');
        showMsg(msg + '<br>现在可以先用示例场景或上传照片测试。', [{ label: '用示例', fn: function () { loadSample(source.sampleId); } }, { label: '重试', fn: startCamera }]);
        status('摄像头不可用');
        return false;
      });
  }
  $('btnFlip').onclick = function () { if (source.kind !== 'camera' || frozen) return; facing = facing === 'environment' ? 'user' : 'environment'; $('flipLabel').textContent = facing === 'user' ? '前置' : '后置'; startCamera(); };
  document.querySelectorAll('.sources button').forEach(function (b) {
    b.onclick = function () {
      if (frozen) return;
      if (b.dataset.src === 'camera') startCamera();
      else if (b.dataset.src === 'sample') loadSample(source.sampleId);
      else $('fileInput').click();
    };
  });
  $('fileInput').onchange = function () {
    var f = this.files[0]; this.value = ''; if (!f) return;
    createImageBitmap(f, { imageOrientation: 'from-image' }).then(function (bmp) { useImage(bmp, '上传 · ' + f.name.slice(0, 24), 'upload'); toast('已载入照片 ' + bmp.width + '×' + bmp.height); })
      .catch(function () { toast('这张图片打不开，换一张试试'); });
  };

  // ---------- 实时预览（同一管线，低分辨率） ----------
  var liveOut = null, lastMs = 0;
  function loop() {
    requestAnimationFrame(loop);
    if (frozen) return;
    var src = null;
    if (source.kind === 'camera') {
      var v = $('video');
      if (!stream || v.readyState < 2 || !v.videoWidth) return;
      src = grab(v, v.videoWidth, v.videoHeight, LIVE_MAX);
    } else {
      if (!source.liveData || !dirty) return;
      src = source.liveData;
    }
    dirty = false;
    var t0 = performance.now();
    if (!liveOut || liveOut.width !== src.width || liveOut.height !== src.height) liveOut = new ImageData(src.width, src.height);
    P.renderInto(src, liveOut, params);
    lastMs = performance.now() - t0;
    if (preview.width !== src.width || preview.height !== src.height) { preview.width = src.width; preview.height = src.height; }
    pctx.putImageData(liveOut, 0, 0);
    status(source.label + ' · 实时预览 ' + src.width + '×' + src.height + ' · ' + lastMs.toFixed(0) + 'ms');
  }

  // ---------- 定时 / 格式 ----------
  function syncToggles() {
    $('timerLabel').textContent = state.timer ? state.timer + 's' : '关';
    $('formatLabel').textContent = state.format === 'jpeg' ? 'JPG95' : 'PNG';
  }
  $('btnTimer').onclick = function () { state.timer = state.timer === 0 ? 3 : state.timer === 3 ? 5 : 0; saveState(); syncToggles(); toast(state.timer ? '定时 ' + state.timer + ' 秒' : '定时关闭'); };
  $('btnFormat').onclick = function () { state.format = state.format === 'png' ? 'jpeg' : 'png'; saveState(); syncToggles(); toast(state.format === 'png' ? '导出：无损 PNG' : '导出：JPEG 质量 95%'); };

  $('shutter').onclick = function () {
    if (frozen) return;
    if (countdownTimer) { cancelCountdown(); toast('已取消定时'); return; }
    if (source.kind === 'camera' && !stream) { toast('摄像头还没打开'); return; }
    if (!state.timer) { capture(); return; }
    var left = state.timer, cd = $('countdown');
    cd.hidden = false; cd.textContent = left; $('shutter').classList.add('counting');
    countdownTimer = setInterval(function () {
      left--;
      if (left > 0) { cd.textContent = left; return; }
      cancelCountdown(); capture();
    }, 1000);
  };
  function cancelCountdown() { clearInterval(countdownTimer); countdownTimer = null; $('countdown').hidden = true; $('shutter').classList.remove('counting'); }

  // ---------- 定帧 → 导出 → 解码 → 比对 ----------
  function capture() {
    frozen = true;
    var lockedParams = P.normalizeParams(params);  // 锁定参数快照
    var lockedSrc;                                   // 锁定同一帧源缓冲
    try {
      if (source.kind === 'camera') { var v = $('video'); v.pause(); lockedSrc = grab(v, v.videoWidth, v.videoHeight, CAPTURE_MAX); }
      else lockedSrc = grab(source.image, source.image.width, source.image.height, CAPTURE_MAX);
    } catch (e) { frozen = false; toast('定帧失败：' + e.message); return; }

    var t0 = performance.now();
    var frozenPreview = P.renderFrame(lockedSrc, lockedParams);   // a) 预览定帧
    var tRender = performance.now() - t0;
    preview.width = frozenPreview.width; preview.height = frozenPreview.height;
    pctx.putImageData(frozenPreview, 0, 0);
    status('已定帧 ' + frozenPreview.width + '×' + frozenPreview.height + ' · 正在导出并校验…');

    var exportImg = P.renderFrame(lockedSrc, lockedParams);       // b) 导出：同一函数、同一源帧、同一参数重新渲染
    var reRender = P.compareImages(frozenPreview, exportImg);
    var fmt = state.format, mime = fmt === 'jpeg' ? 'image/jpeg' : 'image/png';
    var ec = document.createElement('canvas'); ec.width = exportImg.width; ec.height = exportImg.height;
    var ectx = ec.getContext('2d'); ectx.putImageData(exportImg, 0, 0);
    var t1 = performance.now();
    new Promise(function (res, rej) { ec.toBlob(function (b) { b ? res(b) : rej(new Error('编码失败')); }, mime, fmt === 'jpeg' ? 0.95 : undefined); })
      .then(function (blob) {
        var tEncode = performance.now() - t1;
        return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).then(function (bmp) {
          var dc = document.createElement('canvas'); dc.width = bmp.width; dc.height = bmp.height;
          var dctx = dc.getContext('2d', { willReadFrequently: true }); dctx.drawImage(bmp, 0, 0);
          var decoded = dctx.getImageData(0, 0, bmp.width, bmp.height);
          var t2 = performance.now();
          var m = P.compareImages(frozenPreview, decoded);         // c) 逐像素比对
          var tCmp = performance.now() - t2;
          var j = P.judge(m, fmt);
          lastResult = { blob: blob, format: fmt, metrics: m, judge: j, reRenderDiffPixels: reRender.diffPixels, params: lockedParams, timing: { render: tRender, encode: tEncode, compare: tCmp }, source: source.label };
          window.__seenLast = { format: fmt, mae: m.mae, psnr: m.psnr, dE: m.dE, maxDE: m.maxDE, dL: m.dL, dR: m.dR, dG: m.dG, dB: m.dB, diffPixels: m.diffPixels, maxAbs: m.maxAbs, width: m.width, height: m.height, badge: j.badge, reRenderDiffPixels: reRender.diffPixels, bytes: blob.size };
          showResult(frozenPreview, decoded);
        });
      })
      .catch(function (e) { toast('导出失败：' + e.message); resume(); });
  }

  function n2(v) { return (v >= 0 ? '+' : '') + v.toFixed(2); }
  function showResult(frozenPreview, decoded) {
    var r = lastResult, m = r.metrics;
    var cp = $('cmpPreview'), ce = $('cmpExport');
    cp.width = ce.width = m.width; cp.height = ce.height = m.height;
    cp.getContext('2d').putImageData(frozenPreview, 0, 0);
    ce.getContext('2d').putImageData(decoded, 0, 0);
    setSplit(50); $('cmpRange').value = 50;
    var b = $('badge'); b.textContent = r.judge.badge; b.className = 'badge ' + (r.judge.pass ? 'pass' : 'warn');
    $('rule').textContent = '判定阈值 · ' + r.judge.rule;
    var rows = [
      ['导出格式', r.format === 'png' ? 'PNG 无损' : 'JPEG 95%'],
      ['尺寸 / 文件大小', m.width + '×' + m.height + ' / ' + (r.blob.size / 1024).toFixed(0) + ' KB'],
      ['平均绝对误差 MAE (0–255)', m.mae.toFixed(2)],
      ['峰值信噪比 PSNR', isFinite(m.psnr) ? m.psnr.toFixed(2) + ' dB' : '∞'],
      ['亮度均值差 ΔL*', n2(m.dL)],
      ['RGB 均值差 ΔR / ΔG / ΔB', n2(m.dR) + ' / ' + n2(m.dG) + ' / ' + n2(m.dB)],
      ['平均色差 ΔE (CIE76)', m.dE.toFixed(2) + ' <span class="hint">最大 ' + m.maxDE.toFixed(2) + '</span>'],
      ['有差异的像素', m.diffPixels + ' / ' + m.pixels + ' <span class="hint">最大单通道差 ' + m.maxAbs + '</span>'],
      ['管线复算差异像素', r.reRenderDiffPixels + ' <span class="hint">同源帧同参数再算一遍</span>'],
      ['耗时 渲染/编码/比对', r.timing.render.toFixed(0) + ' / ' + r.timing.encode.toFixed(0) + ' / ' + r.timing.compare.toFixed(0) + ' ms']
    ];
    $('metrics').innerHTML = rows.map(function (x) { return '<tr><td>' + x[0] + '</td><td>' + x[1] + '</td></tr>'; }).join('');
    $('metrics').dataset.badge = r.judge.badge;
    closeSheets(); $('result').hidden = false;
    status('已定帧 ' + m.width + '×' + m.height + ' · ' + r.judge.badge);
  }
  function setSplit(pct) { $('cmpPreview').style.clipPath = 'inset(0 ' + (100 - pct) + '% 0 0)'; $('cmpLine').style.left = pct + '%'; }
  $('cmpRange').addEventListener('input', function () { setSplit(+this.value); });
  function resume() {
    $('result').hidden = true; frozen = false; dirty = true;
    if (source.kind === 'camera' && stream) $('video').play().catch(function () {});
  }
  $('btnBack').onclick = resume; $('btnBack2').onclick = resume;
  $('btnSave').onclick = function () {
    if (!lastResult) return;
    var d = new Date(), p = function (x) { return String(x).padStart(2, '0'); };
    var name = 'seen-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + (lastResult.format === 'jpeg' ? '.jpg' : '.png');
    download(lastResult.blob, name); toast('已保存 ' + name);
  };
  function download(blob, name) {
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  // ---------- 人眼校准向导 ----------
  var CALIB_STEPS = [
    { title: '准备', text: '找一张白纸，旁边放一件彩色东西，在你平时的光线下。手机屏幕亮度固定在常用档，关掉自动亮度、原彩显示和护眼模式。把手机举到眼前，让屏幕里的纸和真的纸挨着，一眼能同时看到。没有摄像头也可以用示例场景先熟悉流程。' },
    { title: '色温', key: 'temperature', text: '只看白纸：屏幕里的纸比真的纸黄，就往「冷」拉；偏蓝，就往「暖」拉。调到两张纸一样白。' },
    { title: '色调', key: 'tint', text: '还是看白纸：屏幕里偏绿就往「品红」拉，偏粉就往「绿」拉。看不出差别就保持 0。' },
    { title: '亮度', key: 'exposure', text: '比较纸和周围：屏幕里比肉眼看到的亮，就往「暗」拉；更暗就往「亮」拉。' },
    { title: '对比度', key: 'contrast', text: '看最暗的影子和最亮的地方：屏幕里影子发死、亮处发白就往「柔」拉；画面发灰就往「硬」拉。' },
    { title: '饱和度', key: 'saturation', text: '看那件彩色东西：屏幕里颜色比肉眼浓就往「淡」拉，淡就往「浓」拉。' },
    { title: '保存', text: '起个名字，保存成你的个人校准档。以后在「预设」里一键切换，换了光线环境可以再校一次。' }
  ];
  var calib = { active: false, i: 0, backup: null };
  function openCalib() {
    if (frozen) return;
    closeSheets(); calib.active = true; calib.i = 0; calib.backup = { params: params, id: state.activePresetId };
    $('calib').hidden = false; renderCalib();
    if (source.kind !== 'camera') startCamera();
  }
  function renderCalib() {
    var s = CALIB_STEPS[calib.i], box = $('calibControl');
    $('calibTitle').textContent = '人眼校准 · ' + s.title;
    $('calibStep').textContent = (calib.i + 1) + ' / ' + CALIB_STEPS.length;
    $('calibText').textContent = s.text;
    $('calibPrev').disabled = calib.i === 0;
    $('calibNext').textContent = calib.i === CALIB_STEPS.length - 1 ? '保存校准档' : '下一步';
    box.innerHTML = '';
    if (s.key) {
      var def = SLIDERS.filter(function (x) { return x.key === s.key; })[0];
      box.innerHTML = '<div class="calib-slider"><input type="range" id="calibRange" min="' + def.min + '" max="' + def.max + '" step="' + def.step + '" aria-label="' + def.label + '"><output id="calibOut"></output><div class="ends"><span>' + def.ends[0] + '</span><span>' + def.ends[1] + '</span></div></div>';
      $('calibRange').addEventListener('input', function () { setParam(s.key, parseFloat(this.value)); });
      syncCalibSlider();
    } else if (calib.i === CALIB_STEPS.length - 1) {
      box.innerHTML = '<input class="calib-name" id="calibName" maxlength="20" value="我的眼睛">';
    }
  }
  function syncCalibSlider() {
    var s = CALIB_STEPS[calib.i], r = $('calibRange'); if (!s || !s.key || !r) return;
    var def = SLIDERS.filter(function (x) { return x.key === s.key; })[0];
    r.value = params[s.key]; $('calibOut').textContent = def.fmt(params[s.key]);
  }
  $('btnCalib').onclick = openCalib;
  $('calibPrev').onclick = function () { if (calib.i > 0) { calib.i--; renderCalib(); } };
  $('calibNext').onclick = function () {
    if (calib.i < CALIB_STEPS.length - 1) { calib.i++; renderCalib(); return; }
    var p = addPreset($('calibName').value, true);
    if (p) { calib.active = false; $('calib').hidden = true; toast('已保存校准档「' + p.name + '」'); }
  };
  $('calibClose').onclick = function () {
    if (calib.backup && !confirm('不保存就退出？参数会回到校准前。')) return;
    calib.active = false; $('calib').hidden = true;
    if (calib.backup) applyParams(calib.backup.params, calib.backup.id);
  };
  function closeSheets() { $('presetSheet').hidden = true; if (calib.active) { calib.active = false; $('calib').hidden = true; } }

  $('btnTune').onclick = function () { var s = $('sliders'); s.hidden = !s.hidden; this.setAttribute('aria-expanded', String(!s.hidden)); };

  // ---------- 启动 ----------
  buildSliders(); buildSampleButtons(); syncSliders(); syncToggles(); renderPresetSelect();
  loadSample('chart');
  requestAnimationFrame(loop);
})();
