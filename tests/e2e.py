import json, sys, time, subprocess, os, re, math
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARG = sys.argv[1] if len(sys.argv) > 1 else 'local'
SHOT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'screenshots')
TAG = sys.argv[3] if len(sys.argv) > 3 else ('local' if ARG == 'local' else 'online')
LOCAL = ARG == 'local'
os.makedirs(SHOT, exist_ok=True)
CHECKS = []
def chk(name, cond, detail=''):
    CHECKS.append((name, bool(cond), str(detail)))
    if not cond: print('  FAIL', name, detail, flush=True)

CARDS = [('warm', '室内暖光基准卡'), ('backlit', '逆光人像基准卡'), ('neon', '夜景霓虹基准卡'), ('white', '白纸校色基准卡')]
EDGE_JS = """() => {
  const de = window.__seenDE, c = document.getElementById('cmpPreview');
  const w = c.width, h = c.height, d = c.getContext('2d').getImageData(0, 0, w, h).data;
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = 0.2126 * d[i*4] + 0.7152 * d[i*4+1] + 0.0722 * d[i*4+2];
  let eS = 0, eN = 0, fS = 0, fN = 0;
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x, g = Math.abs(L[i+1] - L[i]) + Math.abs(L[i+w] - L[i]), v = de.map[i];
    if (g >= 30) { eS += v; eN++; } else if (g <= 3) { fS += v; fN++; }
  }
  return { edgeMean: eN ? eS / eN : 0, edgeN: eN, flatMean: fN ? fS / fN : 0, flatN: fN };
}"""
CANVAS_STATS_JS = """(id) => {
  const c = document.getElementById(id), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const seen = new Map(); let nonBase = 0, maxR = 0, maxG = 0, maxB = 0;
  const r0 = d[0], g0 = d[1], b0 = d[2];
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] !== r0 || d[i+1] !== g0 || d[i+2] !== b0) nonBase++;
    if (d[i] > maxR) maxR = d[i]; if (d[i+1] > maxG) maxG = d[i+1]; if (d[i+2] > maxB) maxB = d[i+2];
    if (seen.size < 5000) seen.set((d[i] >> 3) * 1024 + (d[i+1] >> 3) * 32 + (d[i+2] >> 3), 1);
  }
  return { w: c.width, h: c.height, base: [r0, g0, b0], nonBasePixels: nonBase, distinctColors: seen.size, maxR, maxG, maxB };
}"""

def setslider(page, key, v):
    page.evaluate("([k,v])=>{const e=document.getElementById('sl-'+k);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))}", [key, v])
def wait_live(page, text='实时预览', t=20000):
    page.wait_for_function("(t)=>document.getElementById('vfStatus').textContent.includes(t)", arg=text, timeout=t)
def toast_after(page, label, action, expect):
    action()
    try:
        page.wait_for_function("(e)=>{const t=document.getElementById('toast');return t.textContent.includes(e)&&t.classList.contains('show')}", arg=expect, timeout=5000)
        txt = page.evaluate("document.getElementById('toast').textContent"); chk('toast:' + label, True, txt); return txt
    except Exception as e:
        chk('toast:' + label, False, expect + ' | now=' + page.evaluate("document.getElementById('toast').textContent")); return None
def pick_scene(page, sid, name):
    page.click('#btnScene'); page.wait_for_selector('#sceneSheet:not([hidden])')
    page.click('#sceneList button[data-id=' + sid + ']')
    wait_live(page, name)
    page.wait_for_timeout(150)
def capture(page, expect_fmt=None):
    page.click('#shutter')
    page.wait_for_selector('#result:not([hidden])', timeout=30000)
    m = page.evaluate('window.__seenLast')
    if expect_fmt: chk('format ' + expect_fmt, m['format'] == expect_fmt, m['format'])
    return m
def views(page, m, shot=None):
    out = {}
    page.click('.viewtabs button[data-view=heat]'); page.wait_for_timeout(120)
    out['heat'] = page.evaluate(CANVAS_STATS_JS, 'cmpHeat')
    out['legendVisible'] = page.evaluate("!document.getElementById('legend').hidden")
    if shot: page.screenshot(path=shot + '-热力图.png', full_page=True)
    page.click('.viewtabs button[data-view=amp]'); page.wait_for_timeout(120)
    out['amp'] = page.evaluate(CANVAS_STATS_JS, 'cmpAmp')
    if shot: page.screenshot(path=shot + '-差异x10.png', full_page=True)
    out['edge'] = page.evaluate(EDGE_JS)
    page.click('.viewtabs button[data-view=split]')
    return out

def judge_views(label, m, v):
    if m['format'] == 'png':
        chk(label + ' PNG MAE=0', m['mae'] == 0, m['mae']); chk(label + ' PNG dE=0', m['dE'] == 0, m['dE'])
        chk(label + ' PNG PSNR=inf', m['psnr'] in (float('inf'), 'Infinity', None) or m['psnr'] == float('inf'), m['psnr'])
        chk(label + ' PNG PASS', m['badge'] == 'PASS', m['badge'])
        chk(label + ' PNG heat all-zero', v['heat']['nonBasePixels'] == 0 and v['heat']['base'] == [8, 8, 28] and m['p99'] == 0 and m['deMax'] == 0, v['heat'])
        chk(label + ' PNG amp all-black', v['amp']['nonBasePixels'] == 0 and v['amp']['base'] == [0, 0, 0] and m['ampNonZeroCells'] == 0, v['amp'])
    else:
        chk(label + ' JPEG PASS', m['badge'] == 'PASS', m['badge'])
        chk(label + ' JPEG MAE<=2', m['mae'] <= 2.0 and m['mae'] > 0, m['mae']); chk(label + ' JPEG dE<=2', m['dE'] <= 2.0 and m['dE'] > 0, m['dE'])
        chk(label + ' JPEG heat non-zero', v['heat']['nonBasePixels'] > 0 and v['heat']['distinctColors'] >= 5 and m['p99'] > 0, v['heat'])
        chk(label + ' JPEG amp non-zero', v['amp']['nonBasePixels'] > 0 and m['ampNonZeroCells'] > 0, v['amp'])
        e = v['edge']; ratio = e['edgeMean'] / max(e['flatMean'], 1e-6)
        chk(label + ' JPEG hot spots on edges (edge/flat dE >= 2)', e['edgeN'] > 100 and ratio >= 2.0, {**e, 'ratio': round(ratio, 2)})


LAB_JS = "(()=>{const d=window.__seenLab;return {ready:d.ready,points:d.points,centroid:d.centroid,grayDist:d.grayDist,cast:d.cast,v:d.cloudVersion,mode:d.mode,lighting:d.lighting,locked:d.locked,status:d.status,frames:d.frames,cam:d.camera,auto:d.autoRotate,anim:d.particlesAnimating,webgl:d.webgl,rays:d.rays,raysBlocked:d.raysBlocked,focusY:d.focusY,fallback:d.fallback||null}})()"
def lab(page): return page.evaluate(LAB_JS)
def labpx(page): return page.evaluate("window.__seenLab.pixelStats()")
def pxdiff(a, b): g1, g2 = a['grid'], b['grid']; return sum(abs(x - y) for x, y in zip(g1, g2)) / len(g1)
def open_lab(page):
    page.click('#btnLab'); page.wait_for_selector('#lab:not([hidden])')
    page.wait_for_function("window.__seenLab && window.__seenLab.ready", timeout=30000)
    page.wait_for_function("window.__seenLab.webgl===false || window.__seenLab.frames>3", timeout=30000)
def lab_slider(page, key, v):
    page.evaluate("([k,v])=>{const e=document.getElementById('lab-sl-'+k);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))}", [key, v])
def wait_cloud(page, v0, t=8000):
    page.wait_for_function("(v)=>window.__seenLab.cloudVersion>v", arg=v0, timeout=t); page.wait_for_timeout(250)

def lab_tests(page, pre, R, mobile):
    L = {}
    open_lab(page)
    s0 = lab(page); L['open'] = s0
    chk('3D lab: WebGL renderer ready', s0['webgl'] is True and s0['ready'], s0)
    page.wait_for_timeout(500)
    p0 = labpx(page); L['cloud_px'] = {'mean': p0['mean'], 'distinct': p0['distinct']}
    chk('3D cloud canvas not black / not single color', p0['distinct'] >= 30 and sum(p0['mean']) > 15, L['cloud_px'])
    chk('3D cloud sample count 4k-8k', 4000 <= s0['points'] <= 8000, s0['points'])
    # 曝光联动
    v = lab(page)['v']; lab_slider(page, 'exposure', 1.0); wait_cloud(page, v)
    s1 = lab(page); p1 = labpx(page)
    main_exp = page.evaluate("+document.getElementById('sl-exposure').value")
    chk('3D cloud follows exposure +1EV (centroid mean up >10)', sum(s1['centroid']) / 3 - sum(s0['centroid']) / 3 > 10, [s0['centroid'], s1['centroid']])
    chk('lab slider drives the same main parameter', abs(main_exp - 1.0) < 1e-9, main_exp)
    chk('3D canvas pixels change after exposure', pxdiff(p0, p1) > 0.5, round(pxdiff(p0, p1), 2))
    v = s1['v']; lab_slider(page, 'exposure', 0); wait_cloud(page, v)
    s2 = lab(page); v = s2['v']; lab_slider(page, 'temperature', 60); wait_cloud(page, v); s3 = lab(page)
    chk('3D cloud follows color temp +60 (centroid R-B up >10)', (s3['centroid'][0] - s3['centroid'][2]) - (s2['centroid'][0] - s2['centroid'][2]) > 10, [s2['centroid'], s3['centroid']])
    v = s3['v']; lab_slider(page, 'temperature', 0); wait_cloud(page, v)
    L['exposure'] = [s0['centroid'], s1['centroid']]; L['temperature'] = [s2['centroid'], s3['centroid']]
    # 4 张基准卡切换
    cents = {}; pxs = {}
    for sid, nm in CARDS:
        v = lab(page)['v']; page.select_option('#labScene', sid); wait_cloud(page, v)
        page.wait_for_function("(n)=>window.__seenLab.status.includes(n)", arg=nm, timeout=8000)
        s = lab(page); cents[sid] = {'centroid': s['centroid'], 'grayDist': s['grayDist'], 'cast': s['cast'], 'points': s['points']}; pxs[sid] = labpx(page)
        if sid == 'warm': page.screenshot(path=pre + '-10-3D点云-暖光卡.png')
        if sid == 'neon': page.screenshot(path=pre + '-10-3D点云-霓虹卡.png')
    L['cards'] = cents
    ids = [c[0] for c in CARDS]
    dmin = min(math.dist(cents[a]['centroid'], cents[b]['centroid']) for i, a in enumerate(ids) for b in ids[i + 1:])
    chk('3D cloud differs across the 4 cards (min centroid distance >3)', dmin > 3, round(dmin, 2))
    chk('3D canvas pixels differ across cards', min(pxdiff(pxs[a], pxs[b]) for i, a in enumerate(ids) for b in ids[i + 1:]) > 0.5)
    chk('warm card cloud reads warm cast', cents['warm']['cast'].startswith('偏暖'), cents['warm'])
    # 旋转 / 缩放 / 重置
    bb = page.locator('#labCanvas').bounding_box(); c0 = lab(page)['cam']
    page.mouse.move(bb['x'] + bb['width'] * 0.4, bb['y'] + bb['height'] * 0.5); page.mouse.down()
    page.mouse.move(bb['x'] + bb['width'] * 0.7, bb['y'] + bb['height'] * 0.35, steps=8); page.mouse.up()
    c1 = lab(page)['cam']
    chk('drag rotates the 3D view (theta & phi change)', abs(c1['theta'] - c0['theta']) > 0.3 and abs(c1['phi'] - c0['phi']) > 0.05, [c0, c1])
    d0 = lab(page)['cam']['dist']; page.click('#labZoomIn'); page.wait_for_timeout(300); d1 = lab(page)['cam']['dist']
    page.mouse.move(bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2); page.mouse.wheel(0, 400); page.wait_for_timeout(300); d2 = lab(page)['cam']['dist']
    chk('zoom button + wheel change distance', d1 < d0 and d2 > d1, [d0, d1, d2])
    toast_after(page, '3D reset view', lambda: page.click('#labReset'), '已重置视角')
    page.wait_for_timeout(300); c2 = lab(page)['cam']; chk('reset view restores default angle', abs(c2['phi'] - 1.15) < 0.01 and abs(c2['theta'] - 0.75) < 0.2, c2)
    # 镜头剖面
    toast_after(page, '3D mode lens', lambda: page.click('.lab-tabs button[data-mode=lens]'), '已切换到镜头剖面')
    page.wait_for_timeout(300)
    pre_lock = lab(page); L['lens_entry_locked_from_capture'] = pre_lock['status']
    chk('lens entry shows recorded capture lock from earlier main-UI captures', pre_lock['locked'] and '来自主界面定帧' in pre_lock['status'], pre_lock['status'])
    toast_after(page, '3D unlock (recorded capture)', lambda: page.click('#labLock'), '已解除锁定')
    page.wait_for_timeout(700)
    sl = lab(page); pd = labpx(page); L['lens'] = {'rays': sl['rays'], 'blocked': sl['raysBlocked'], 'focusY': sl['focusY'], 'status': sl['status'], 'px': {'mean': pd['mean'], 'distinct': pd['distinct']}}
    chk('lens cutaway renders (distinct colors >=60)', pd['distinct'] >= 60, pd['distinct'])
    chk('lens: 9 traced rays, none blocked', sl['rays'] == 9 and sl['raysBlocked'] == 0, [sl['rays'], sl['raysBlocked']])
    chk('lens live status + flowing particles', '实时取景光路' in sl['status'] and sl['anim'] is True, sl['status'])
    page.screenshot(path=pre + '-11-镜头剖面-暗室.png')
    toast_after(page, '3D lighting clay', lambda: page.click('#labLight'), '已切换到白模')
    page.wait_for_timeout(400); pc = labpx(page); sc = lab(page)
    chk('clay lighting changes canvas (brighter, pixels differ)', sum(pc['mean']) > sum(pd['mean']) + 60 and pxdiff(pd, pc) > 20 and sc['lighting'] == 'clay', [round(sum(pd['mean'])), round(sum(pc['mean'])), round(pxdiff(pd, pc), 1)])
    page.screenshot(path=pre + '-11-镜头剖面-白模.png')
    toast_after(page, '3D lock light path', lambda: page.click('#labLock'), '光路已锁定')
    page.wait_for_timeout(400); sk = lab(page); pk = labpx(page)
    chk('lock: status text + state + particles stop', '定帧锁定光路' in sk['status'] and sk['locked'] and sk['anim'] is False and page.evaluate("document.getElementById('labLock').textContent") == '解除锁定', sk['status'])
    chk('lock changes canvas pixels', pxdiff(pc, pk) > 0.5, round(pxdiff(pc, pk), 2))
    page.screenshot(path=pre + '-11-镜头剖面-白模-锁定.png')
    toast_after(page, '3D unlock', lambda: page.click('#labLock'), '已解除锁定')
    chk('unlock returns to live', lab(page)['locked'] is False and '实时取景光路' in lab(page)['status'])
    toast_after(page, '3D lighting dark', lambda: page.click('#labLight'), '已切换到暗室')
    toast_after(page, '3D mode cloud', lambda: page.click('.lab-tabs button[data-mode=cloud]'), '已切换到 RGB 点云')
    page.click('#labClose'); page.wait_for_selector('#lab', state='hidden')
    # 主界面真实定帧 → 实验室同步锁定态
    cur = page.evaluate("document.getElementById('formatLabel').textContent")
    if cur.startswith('JPG'): page.click('#btnFormat')
    m = capture(page, 'png'); chk('PNG capture while lab loaded MAE=0 dE=0', m['mae'] == 0 and m['dE'] == 0 and m['badge'] == 'PASS', [m['mae'], m['dE']])
    page.click('#btnBack')
    open_lab(page); page.click('.lab-tabs button[data-mode=lens]'); page.wait_for_timeout(500)
    sx = lab(page); L['capture_sync'] = sx['status']
    chk('real capture syncs lab lock state (status shows MAE/ΔE)', sx['locked'] and '来自主界面定帧' in sx['status'] and 'MAE 0.00' in sx['status'] and 'ΔE 0.00' in sx['status'], sx['status'])
    page.screenshot(path=pre + '-11-镜头剖面-主界面定帧锁定.png')
    page.click('#labLock'); page.click('.lab-tabs button[data-mode=cloud]'); page.click('#labClose')
    R['lab'] = L

def gmo(page): return page.evaluate('JSON.parse(JSON.stringify(window.__seenLab.gamut))')
def gm_set(page, id_, v):
    page.evaluate("([i,v])=>{const e=document.getElementById(i);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))}", [id_, v])
def gm_wait(page, n=2):
    n0 = gmo(page)['measures']; page.wait_for_function("(n)=>window.__seenLab.gamut.measures>n && window.__seenLab.gamut.readings && window.__seenLab.gamut.readings.before", arg=n0 + n - 1, timeout=15000); return gmo(page)
def gm_volume(page):
    page.click('.lab-tabs button[data-mode=gamut]'); page.wait_for_timeout(300)
    if gmo(page)['sub'] != 'volume': page.click('#gmSub button[data-sub=volume]')
    page.wait_for_function("window.__seenLab.gamut.frame && window.__seenLab.gamut.frame.points>0", timeout=15000); page.wait_for_timeout(500)
def gm_checker(page):
    page.click('#gmSub button[data-sub=checker]'); page.wait_for_timeout(300); return gm_wait(page)

def gamut_tests(page, pre, R, mobile):
    G = {}
    open_lab(page)
    toast_after(page, '3D mode gamut', lambda: page.click('.lab-tabs button[data-mode=gamut]'), '已切换到感知色域与暗房标板')
    gm_volume(page)
    lay = page.evaluate("""(()=>{const r=e=>e.getBoundingClientRect();const tabs=[...document.querySelectorAll('.lab-tabs button,#gmSub button')].map(b=>{const q=r(b);return {t:b.textContent,w:q.width,h:q.height,sw:b.scrollWidth,cw:b.clientWidth,right:q.right}});
      return {tabs, docOver: document.documentElement.scrollWidth>innerWidth, labOver:[...document.querySelectorAll('#lab *')].filter(e=>{const q=r(e);return q.width&&(q.right>innerWidth+1||q.left<-1)}).length, stageH:r(document.getElementById('labStage')).height}})()""")
    chk('3rd tab + sub tabs fit without overflow', len(lay['tabs']) == 5 and not lay['docOver'] and lay['labOver'] == 0 and all(t['sw'] <= t['cw'] + 1 for t in lay['tabs']) and lay['stageH'] >= 240, lay)
    o = gmo(page); px0 = labpx(page); G['areas'] = o['areas']; G['frame_white'] = o['frame']
    chk('gamut volume renders (not black / not mono)', px0['distinct'] >= 40 and sum(px0['mean']) > 12, [px0['distinct'], [round(x, 1) for x in px0['mean']]])
    chk('areas vs CIE1931: sRGB ~33.9%, P3 ~46%', abs(o['areas']['srgbPct'] - 33.9) < 0.6 and abs(o['areas']['p3Pct'] - 46.0) < 0.6, o['areas'])
    chk('frame xyY points sampled from renderFrame buffer, all inside sRGB', o['frame']['points'] >= 1000 and o['frame']['inSrgbPct'] >= 99.0 and o['frame']['inP3Pct'] >= 99.0, o['frame'])
    stx = page.inner_text('#labStats'); chk('gamut stats bar shows areas + distribution', 'sRGB 33.9%' in stx and 'Display-P3 46%' in stx and '色度点' in stx, stx)
    page.wait_for_timeout(200); a = labpx(page)
    toast_after(page, 'toggle sRGB prism off', lambda: page.click('#gmSrgb'), '隐藏 sRGB 棱柱'); page.wait_for_timeout(300); b = labpx(page)
    toast_after(page, 'toggle P3 prism off', lambda: page.click('#gmP3'), '隐藏 Display-P3 棱柱'); page.wait_for_timeout(300); c = labpx(page)
    page.click('#gmSrgb'); page.click('#gmP3'); page.wait_for_timeout(300); d = labpx(page); oo = gmo(page)
    G['prism_pxdiff'] = {'srgb_off': round(pxdiff(a, b), 2), 'p3_off': round(pxdiff(b, c), 2), 'both_on_again': round(pxdiff(c, d), 2)}
    chk('sRGB prism toggle changes canvas', pxdiff(a, b) > 0.3, G['prism_pxdiff']); chk('P3 prism toggle changes canvas', pxdiff(b, c) > 0.3, G['prism_pxdiff'])
    chk('prisms back on', oo['srgb'] is True and oo['p3'] is True and pxdiff(c, d) > 0.3, G['prism_pxdiff'])
    bb = page.locator('#labCanvas').bounding_box(); c0 = lab(page)['cam']
    page.mouse.move(bb['x'] + bb['width'] * 0.35, bb['y'] + bb['height'] * 0.5); page.mouse.down(); page.mouse.move(bb['x'] + bb['width'] * 0.7, bb['y'] + bb['height'] * 0.45, steps=6); page.mouse.up()
    page.wait_for_timeout(200); c1 = lab(page)['cam']; chk('gamut volume drag-rotates', abs(c1['theta'] - c0['theta']) > 0.3, [c0, c1])
    page.click('#labZoomIn'); page.wait_for_timeout(300); chk('gamut zoom in', lab(page)['cam']['dist'] < c1['dist'], lab(page)['cam'])
    toast_after(page, 'gamut reset view', lambda: page.click('#labReset'), '已重置视角')
    v0 = gmo(page)['frame']['version']; page.select_option('#labScene', 'neon')
    page.wait_for_function("(v)=>window.__seenLab.gamut.frame.version>v", arg=v0, timeout=10000); page.wait_for_timeout(900); fn = gmo(page)['frame']
    page.select_option('#labScene', 'warm'); page.wait_for_timeout(1200); fw = gmo(page)['frame']
    G['frame_neon'] = fn; G['frame_warm'] = fw
    chk('gamut points follow card switch (neon vs warm distribution differs)', abs(fn['meanSat'] - fw['meanSat']) > 0.005 or abs(fn['meanY'] - fw['meanY']) > 0.02, [fn, fw])
    v1 = gmo(page)['frame']['version']; lab_slider(page, 'temperature', 60); page.wait_for_function("(v)=>window.__seenLab.gamut.frame.version>v", arg=v1, timeout=10000); page.wait_for_timeout(600)
    ft = gmo(page)['frame']; lab_slider(page, 'temperature', 0); page.wait_for_timeout(600)
    chk('gamut points follow main params (temperature +60 shifts chroma)', ft['meanSat'] != fw['meanSat'], [fw['meanSat'], ft['meanSat']])
    page.screenshot(path=pre + '-13-感知色域体.png')
    # ---- 暗房 24 色标板 ----
    toast_after(page, 'sub checker', lambda: page.click('#gmSub button[data-sub=checker]'), '暗房 24 色标板'); o = gm_wait(page)
    p65 = labpx(page); r65 = o['readings']['before']
    chk('checker renders (not black / not mono)', p65['distinct'] >= 40 and sum(p65['mean']) > 15, [p65['distinct'], [round(x, 1) for x in p65['mean']]])
    chk('6500K white patch near neutral (|R-B|<=12, not clipped)', abs(r65['white'][0] - r65['white'][2]) <= 12 and max(r65['white']) < 252 and min(r65['white']) > 150, r65['white'])
    chk('checker auto-rotate off (stable readings)', lab(page)['auto'] is False, lab(page)['auto'])
    gm_set(page, 'gmK', 2700); o = gm_wait(page); r27 = o['readings']['before']; p27 = labpx(page)
    page.screenshot(path=pre + '-14-暗房色卡-2700K-未校准.png')
    chk('2700K: patches/white warm (R-B > 60, grayRB > 50)', r27['white'][0] - r27['white'][2] > 60 and r27['grayRB'] > 50 and pxdiff(p65, p27) > 2, {'white65': r65['white'], 'white27': r27['white'], 'grayRB': [r65['grayRB'], r27['grayRB']], 'pxdiff': round(pxdiff(p65, p27), 2)})
    chk('status shows 2700K + WB off', '2700K' in lab(page)['status'] and '白平衡关' in lab(page)['status'], lab(page)['status'])
    lp0 = o['lampPos']; pa = labpx(page)
    gm_set(page, 'gmAz', 60); o = gm_wait(page); lp1 = o['lampPos']; pb = labpx(page)
    gm_set(page, 'gmEl', 72); o = gm_wait(page); lp2 = o['lampPos']; pc = labpx(page)
    G['lamp'] = {'az-35_el40': lp0, 'az60_el40': lp1, 'az60_el72': lp2, 'pxdiff_az': round(pxdiff(pa, pb), 2), 'pxdiff_el': round(pxdiff(pb, pc), 2)}
    chk('azimuth moves lamp head + canvas changes', lp1[0] - lp0[0] > 2.0 and pxdiff(pa, pb) > 1, G['lamp'])
    chk('elevation moves lamp head up + canvas changes', lp2[1] - lp1[1] > 0.6 and pxdiff(pb, pc) > 0.5, G['lamp'])
    gm_set(page, 'gmAz', -35); gm_set(page, 'gmEl', 40); gm_wait(page)
    toast_after(page, 'WB on', lambda: page.click('#gmWb'), '白平衡校准已开'); o = gm_wait(page)
    rb, ra = o['readings']['before'], o['readings']['after']; pw = labpx(page)
    page.screenshot(path=pre + '-14-暗房色卡-2700K-已校准.png')
    stx = page.inner_text('#labStats')
    G['wb2700'] = {'before': {k: rb[k] for k in ('white', 'grayRB', 'grayChroma')}, 'after': {k: ra[k] for k in ('white', 'grayRB', 'grayChroma')}, 'gains': o['gains'], 'stats': stx}
    chk('WB on: neutral grays converge (|R-B| < 8 and < 15% of before)', abs(ra['grayRB']) < 8 and abs(ra['grayRB']) < 0.15 * rb['grayRB'] and ra['grayChroma'] < 8, G['wb2700'])
    chk('WB on: white patch neutral (|R-B|<=6)', abs(ra['white'][0] - ra['white'][2]) <= 6, ra['white'])
    chk('status bar shows before vs after readings', '校准前' in stx and '校准后' in stx and 'RGB(' in stx and '白平衡校准开' in lab(page)['status'], stx)
    chk('WB on changes canvas', pxdiff(p27, pw) > 2, round(pxdiff(p27, pw), 2))
    toast_after(page, 'checker clay', lambda: page.click('#labLight'), '已切换到白模'); page.wait_for_timeout(500); pk = labpx(page)
    chk('checker clay lighting changes canvas', pxdiff(pw, pk) > 5, round(pxdiff(pw, pk), 2))
    page.click('#labLight'); page.wait_for_timeout(200)
    page.click('#gmWb'); gm_set(page, 'gmK', 6500); gm_wait(page)
    G['readings_6500'] = {k: r65[k] for k in ('white', 'grayRB', 'grayChroma')}; G['readings_2700_off'] = {k: r27[k] for k in ('white', 'grayRB', 'grayChroma')}
    page.click('#gmSub button[data-sub=volume]'); page.click('.lab-tabs button[data-mode=cloud]'); page.click('#labClose')
    if page.evaluate("document.getElementById('formatLabel').textContent").startswith('JPG'): page.click('#btnFormat')
    m = capture(page, 'png'); chk('PNG capture after gamut lab MAE=0 dE=0', m['mae'] == 0 and m['dE'] == 0 and m['badge'] == 'PASS', [m['mae'], m['dE']]); page.click('#btnBack')
    R['gamut'] = G

def run(p, name, vp, mobile, port):
    import socket as _s
    _so = _s.socket(); _so.bind(('127.0.0.1', 0)); port = _so.getsockname()[1]; _so.close()
    srv = None
    if LOCAL:
        srv = subprocess.Popen(['python3', '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1); BASE = 'http://127.0.0.1:%d/' % port
    else: BASE = ARG if ARG.endswith('/') else ARG + '/'
    pre = f'{SHOT}/{TAG}-{name}'
    b = p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'])
    ctx = b.new_context(viewport=vp, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile, permissions=['camera'], accept_downloads=True, reduced_motion='no-preference')
    page = ctx.new_page(); errs, perrs = [], []
    page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: perrs.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    R = {'base': BASE}
    resp = page.goto(BASE, wait_until='load'); R['http'] = resp.status; chk('http 200', resp.status == 200, resp.status)
    wait_live(page)
    # ---- 场景选择器 ----
    page.click('#btnScene'); page.wait_for_selector('#sceneSheet:not([hidden])')
    R['scene_groups'] = page.evaluate("[...document.querySelectorAll('#sceneList h3')].map(h=>h.textContent)")
    R['scene_buttons'] = page.evaluate("[...document.querySelectorAll('#sceneList button')].map(b=>b.dataset.id)")
    chk('scene selector lists 4 cards + 4 originals', len(R['scene_buttons']) == 8 and all(c[0] in R['scene_buttons'] for c in CARDS), R['scene_buttons'])
    page.screenshot(path=pre + '-1-场景选择.png'); page.click('#sceneClose')
    # ---- 基准卡 + 直方图 ----
    pick_scene(page, 'warm', '室内暖光基准卡')
    h0 = page.evaluate("({l:Array.from(__seenHist.l), r:Array.from(__seenHist.r), b:Array.from(__seenHist.b), px:__seenHist.pixels, hi:__seenHist.highlightClip, lo:__seenHist.shadowClip, draws:__seenHist.draws, txt:document.getElementById('histoStats').textContent})")
    mean = lambda a: sum(i * v for i, v in enumerate(a)) / max(1, sum(a))
    chk('histogram drawn + sums == pixels', h0['draws'] > 0 and sum(h0['l']) == h0['px'] and sum(h0['r']) == h0['px'], {k: h0[k] for k in ('draws', 'px')})
    hc = page.evaluate("(()=>{const c=document.getElementById('histoCanvas');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i]+d[i+1]+d[i+2]>60)n++;return n})()")
    chk('histogram canvas has content', hc > 500, hc)
    page.screenshot(path=pre + '-2-暖光基准卡+直方图.png')
    page.click('#btnTune')
    setslider(page, 'exposure', 1.0); page.wait_for_timeout(250)
    h1 = page.evaluate("({l:Array.from(__seenHist.l), r:Array.from(__seenHist.r), b:Array.from(__seenHist.b), hi:__seenHist.highlightClip, lo:__seenHist.shadowClip, txt:document.getElementById('histoStats').textContent})")
    chk('histogram follows exposure +1EV (luma mean up >8)', mean(h1['l']) - mean(h0['l']) > 8, [round(mean(h0['l']), 1), round(mean(h1['l']), 1)])
    chk('histogram highlight clip % changes', h1['hi'] != h0['hi'], [h0['hi'], h1['hi']])
    setslider(page, 'exposure', 0); setslider(page, 'temperature', -60); page.wait_for_timeout(250)
    h2 = page.evaluate("({r:Array.from(__seenHist.r), b:Array.from(__seenHist.b)})")
    d0 = mean(h0['r']) - mean(h0['b']); d2 = mean(h2['r']) - mean(h2['b'])
    chk('histogram follows color temp (R-B mean shifts >10)', d0 - d2 > 10, [round(d0, 1), round(d2, 1)])
    R['hist'] = {'lumaMean': [round(mean(h0['l']), 2), round(mean(h1['l']), 2)], 'RminusB': [round(d0, 2), round(d2, 2)], 'clip': [h0['hi'], h1['hi']], 'stats': [h0['txt'], h1['txt']]}
    page.screenshot(path=pre + '-3-调色+气泡.png')
    # 折叠
    page.click('#btnHisto'); chk('histogram collapses', page.evaluate("document.getElementById('histo').classList.contains('collapsed')")); page.click('#btnHisto')
    setslider(page, 'temperature', 0)
    # ---- 滑块气泡 ----
    setslider(page, 'temperature', 25)
    bub = page.evaluate("(()=>{const b=document.querySelector('#sl-temperature').parentNode.querySelector('.bubble');return {t:b.textContent,show:b.classList.contains('show'),left:b.style.left}})()")
    chk('slider bubble shows +25 while dragging', bub['t'] == '+25' and bub['show'], bub)
    setslider(page, 'exposure', 0.3)
    bub2 = page.evaluate("(()=>{const b=document.querySelector('#sl-exposure').parentNode.querySelector('.bubble');return {t:b.textContent,show:b.classList.contains('show')}})()")
    chk('exposure bubble +0.30 EV', bub2['t'] == '+0.30 EV' and bub2['show'], bub2)
    page.wait_for_timeout(1300)
    bub3 = page.evaluate("(()=>{const b=document.querySelector('#sl-temperature').parentNode.querySelector('.bubble');return {show:b.classList.contains('show'),op:getComputedStyle(b).opacity}})()")
    chk('bubble fades out after release', (not bub3['show']) and float(bub3['op']) < 0.05, bub3)
    # 真实指针拖动（鼠标/触摸模拟）：按下时气泡出现
    box = page.locator('#sl-contrast').bounding_box()
    page.mouse.move(box['x'] + box['width'] * 0.5, box['y'] + box['height'] / 2); page.mouse.down(); page.mouse.move(box['x'] + box['width'] * 0.62, box['y'] + box['height'] / 2, steps=4)
    pd = page.evaluate("(()=>{const b=document.querySelector('#sl-contrast').parentNode.querySelector('.bubble');return {t:b.textContent,show:b.classList.contains('show')}})()")
    chk('bubble visible during real pointer drag', pd['show'] and pd['t'] != '', pd)
    page.screenshot(path=pre + '-3b-拖动气泡.png'); page.mouse.up()
    setslider(page, 'contrast', 12); setslider(page, 'temperature', 25); setslider(page, 'exposure', 0.3)
    # ---- 预设：新建/重载 ----
    page.click('#btnTune')
    page.click('#btnPresets')
    page.fill('#newPresetName', '测试预设')
    toast_after(page, 'preset create', lambda: page.click('#btnNewPreset'), '已保存预设')
    page.screenshot(path=pre + '-4-预设.png')
    page.click('#presetClose'); page.reload(wait_until='load'); wait_live(page)
    rs = page.evaluate("({sel:document.getElementById('presetSelect').selectedOptions[0].textContent, t:+document.getElementById('sl-temperature').value, e:+document.getElementById('sl-exposure').value, c:+document.getElementById('sl-contrast').value})")
    chk('preset restored after reload', rs['sel'].startswith('测试预设') and rs['t'] == 25 and abs(rs['e'] - 0.3) < 1e-9 and rs['c'] == 12, rs); R['restore'] = rs
    # 覆盖 / 导出 / 导入 / 删除 / 还原
    page.click('#btnPresets')
    toast_after(page, 'preset overwrite', lambda: page.click('#presetList li:has-text("测试预设") button:text("覆盖")'), '已用当前参数覆盖')
    with page.expect_download() as dl: toast_after(page, 'json export', lambda: page.click('#btnExportJson'), '已导出 JSON')
    path = dl.value.path()
    toast_after(page, 'json import', lambda: page.set_input_files('#jsonInput', path), '已导入')
    toast_after(page, 'preset delete', lambda: page.click('#presetList li:has-text("测试预设") button:text("删除")'), '已删除')
    page.click('#presetClose')
    toast_after(page, 'reset default', lambda: page.click('#btnReset'), '已还原')
    # ---- 4 张基准卡：PNG + JPEG 定帧校验、热力图、×10 ----
    R['cards'] = {}
    for fmt in ('png', 'jpeg'):
        cur = page.evaluate("document.getElementById('formatLabel').textContent")
        if (fmt == 'jpeg') != cur.startswith('JPG'): page.click('#btnFormat')
        for sid, nm in CARDS:
            pick_scene(page, sid, nm)
            if sid == 'neon' and fmt == 'png': setslider(page, 'saturation', 20)  # 带参数的定帧也要一致
            m = capture(page, fmt)
            shot = pre + '-5-%s-%s' % (sid, fmt) if (sid in ('warm', 'neon') or fmt == 'png' and sid == 'white') else None
            if shot: page.screenshot(path=shot + '-分屏.png', full_page=True)
            v = views(page, m, shot)
            judge_views('%s/%s' % (sid, fmt), m, v)
            R['cards'].setdefault(sid, {})[fmt] = {'mae': m['mae'], 'psnr': m['psnr'], 'dE': m['dE'], 'p99': m['p99'], 'deMax': m['deMax'], 'dL': m['dL'], 'diffPixels': m['diffPixels'], 'badge': m['badge'], 'size': [m['width'], m['height']], 'bytes': m['bytes'], 'edge': v['edge'], 'heatDistinct': v['heat']['distinctColors'], 'ampNonZeroCells': m['ampNonZeroCells'], 'ampMax': m['ampMaxChannelDiff']}
            page.click('#btnBack'); 
            if sid == 'neon' and fmt == 'png': setslider(page, 'saturation', 0)
    lab_tests(page, pre, R, mobile)
    gamut_tests(page, pre, R, mobile)
    # 原有示例仍可用
    pick_scene(page, 'kitchen', '暖光厨房'); mk = capture(page); chk('kitchen JPEG PASS', mk['badge'] == 'PASS', mk['mae']); page.click('#btnBack')
    # ---- 快门闪光 / 定帧环 + 定时 ----
    if page.evaluate("document.getElementById('formatLabel').textContent").startswith('JPG'): page.click('#btnFormat')  # 回 PNG
    pick_scene(page, 'white', '白纸校色基准卡')
    fxs = page.evaluate("""() => { const n0 = (window.__seenFx||{shutter:0}).shutter; document.getElementById('shutter').click();
       const f = document.getElementById('flash'), r = document.getElementById('focusRing');
       return { flashAnims: f.getAnimations().length, ringAnims: r.getAnimations().length, n: window.__seenFx.shutter - n0,
                overlayPointerEvents: [getComputedStyle(f).pointerEvents, getComputedStyle(r).pointerEvents], flashParent: f.parentElement.id, notCanvasChild: !f.closest('canvas') }; }""")
    page.wait_for_selector('#result:not([hidden])', timeout=30000)
    fm = page.evaluate('window.__seenLast'); R['fx_normal'] = fxs
    chk('shutter flash+ring animate (normal motion)', fxs['flashAnims'] > 0 and fxs['ringAnims'] > 0 and fxs['n'] == 1, fxs)
    chk('fx overlays are pointer-events:none DOM, outside canvas', fxs['overlayPointerEvents'] == ['none', 'none'] and fxs['notCanvasChild'], fxs)
    chk('capture with fx still PNG MAE=0 / dE=0', fm['mae'] == 0 and fm['dE'] == 0 and fm['badge'] == 'PASS', [fm['mae'], fm['dE']])
    page.click('#btnBack')
    page.click('#btnTimer')  # 3s
    t0 = time.time(); page.click('#shutter'); page.wait_for_selector('#countdown:not([hidden])', timeout=2000)
    n_before = page.evaluate('window.__seenFx.shutter'); page.wait_for_selector('#result:not([hidden])', timeout=30000)
    R['timer3_s'] = round(time.time() - t0, 2); mt = page.evaluate('window.__seenLast')
    chk('timer 3s capture PNG MAE=0 dE=0 PASS', mt['mae'] == 0 and mt['dE'] == 0 and mt['badge'] == 'PASS' and 3 <= R['timer3_s'] < 8, [mt['mae'], mt['dE'], R['timer3_s']])
    chk('shutter fx fires when countdown ends (fx count +1 after countdown start)', page.evaluate('window.__seenFx.shutter') == n_before + 1, [n_before, page.evaluate('window.__seenFx.shutter')])
    page.click('#btnBack'); page.click('#btnTimer'); page.click('#btnTimer')  # 5s -> off
    # ---- 校准向导 ----
    page.click('#btnCalib'); page.wait_for_selector('#calib:not([hidden])')
    page.wait_for_timeout(400)  # 校准会尝试打开相机，等它稳定
    bars = []
    for i in range(6):
        a = page.evaluate("() => { document.getElementById('calibNext').click(); const b = document.getElementById('calibBody'); return { anims: b.getAnimations().length, cls: b.className, bar: window.__seenCalib.bar, step: window.__seenCalib.step }; }")
        bars.append(a)
    R['calib_bars'] = bars
    chk('calib progress bar advances monotonically to 100%', [round(float(x['bar'][:-1]), 1) for x in bars] == [28.6, 42.9, 57.1, 71.4, 85.7, 100.0], [x['bar'] for x in bars])
    chk('calib step transition animates (in-next)', all(x['anims'] > 0 and 'in-next' in x['cls'] for x in bars), bars[0])
    pv = page.evaluate("() => { document.getElementById('calibPrev').click(); const b = document.getElementById('calibBody'); return { anims: b.getAnimations().length, cls: b.className, bar: window.__seenCalib.bar }; }")
    chk('calib back step uses in-prev + bar retreats', 'in-prev' in pv['cls'] and pv['anims'] > 0 and pv['bar'].startswith('85.7'), pv)
    page.click('#calibNext'); page.screenshot(path=pre + '-6-校准保存步.png')
    page.fill('#calibName', '我的眼睛')
    toast_after(page, 'calibration saved', lambda: page.click('#calibNext'), '已保存校准档')
    # ---- 摄像头 ----
    page.click('.sources button[data-src=camera]'); wait_live(page, '相机')
    mc = capture(page, 'png'); chk('camera PNG MAE=0 dE=0', mc['mae'] == 0 and mc['dE'] == 0, [mc['mae'], mc['dE']]); R['camera_png'] = {'mae': mc['mae'], 'dE': mc['dE'], 'size': [mc['width'], mc['height']]}
    page.click('#btnBack')
    R['flip_disabled_single_camera'] = page.evaluate("document.getElementById('btnFlip').disabled")
    page.evaluate("document.getElementById('btnFlip').disabled = false")
    toast_after(page, 'flip lens', lambda: page.click('#btnFlip'), '已切换到前置镜头')
    wait_live(page, '前置'); page.evaluate("document.getElementById('btnFlip').disabled = false"); page.click('#btnFlip'); wait_live(page, '后置')
    # ---- PWA ----
    pwa = {}
    for u in ['manifest.webmanifest', 'sw.js', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png']:
        rr = ctx.request.get(BASE + u); pwa[u] = rr.status; chk('GET ' + u + ' 200', rr.status == 200, rr.status)
    mf = ctx.request.get(BASE + 'manifest.webmanifest').json()
    chk('manifest fields', mf.get('start_url') == './' and mf.get('scope') == './' and mf.get('display') == 'standalone' and mf.get('name') == '所见相机' and mf.get('theme_color') and mf.get('background_color') and len(mf['icons']) >= 3, {k: mf.get(k) for k in ('name', 'start_url', 'scope', 'display')})
    page.wait_for_function("window.__seenPWA && window.__seenPWA.state === 'ready'", timeout=30000)
    R['pwa_state'] = page.evaluate('window.__seenPWA'); R['pwa_chip'] = page.evaluate("document.getElementById('pwaChip').textContent")
    chk('sw version seen-cam-v3.1.1', R['pwa_state'].get('version') == 'seen-cam-v3.1.1', R['pwa_state'].get('version'))
    chk('PWA offline cache ready', R['pwa_state']['state'] == 'ready' and R['pwa_state']['cached'] == R['pwa_state']['total'], R['pwa_state'])
    sw = page.evaluate("navigator.serviceWorker.getRegistration().then(r=>({active:r&&r.active&&r.active.state, scope:r&&r.scope, controller:!!navigator.serviceWorker.controller}))")
    chk('service worker activated + controlling page', sw['active'] == 'activated' and sw['controller'], sw); pwa['sw'] = sw
    pick_scene(page, 'warm', '室内暖光基准卡'); page.screenshot(path=pre + '-7-PWA在线就绪.png')
    # ---- 离线刷新 ----
    if LOCAL: srv.terminate(); srv.wait(); time.sleep(0.5)
    ctx.set_offline(True)
    sw_hits = {}
    page.on('response', lambda r: sw_hits.__setitem__(r.url.split('/')[-1] or 'index', r.from_service_worker))
    if LOCAL:
        import socket; s = socket.socket(); s.settimeout(1)
        try: s.connect(('127.0.0.1', port)); up = True
        except Exception: up = False
        s.close(); chk('local server really stopped', not up)
    page.reload(wait_until='load'); wait_live(page)
    R['offline_sw_hits'] = sw_hits
    chk('offline reload served by service worker', sw_hits.get('index') is True or sw_hits.get('') is True or any(v for v in sw_hits.values()), sw_hits)
    chk('offline: navigator.onLine false', page.evaluate('navigator.onLine') is False)
    R['offline'] = {}
    for sid, nm in CARDS[:2]:
        pick_scene(page, sid, nm)
        for fmt in ('png', 'jpeg'):
            cur = page.evaluate("document.getElementById('formatLabel').textContent")
            if (fmt == 'jpeg') != cur.startswith('JPG'): page.click('#btnFormat')
            m = capture(page, fmt)
            if sid == 'warm' and fmt == 'jpeg': views(page, m, None); page.click('.viewtabs button[data-view=heat]'); page.screenshot(path=pre + '-8-离线运行-JPEG热力图.png', full_page=True); page.click('.viewtabs button[data-view=split]')
            if sid == 'warm' and fmt == 'png': page.screenshot(path=pre + '-8-离线运行-PNG一致.png', full_page=True)
            R['offline'][sid + '/' + fmt] = {'mae': m['mae'], 'psnr': m['psnr'], 'dE': m['dE'], 'badge': m['badge']}
            if fmt == 'png': chk('offline %s PNG MAE=0 dE=0 PASS' % sid, m['mae'] == 0 and m['dE'] == 0 and m['badge'] == 'PASS', [m['mae'], m['dE']])
            else: chk('offline %s JPEG PASS' % sid, m['badge'] == 'PASS' and 0 < m['mae'] <= 2, [m['mae'], m['dE']])
            page.click('#btnBack')
    page.screenshot(path=pre + '-8-离线取景.png')
    open_lab(page); so = lab(page)
    chk('offline: 3D lab loads from cache (three.js vendor)', so['webgl'] is True and so['points'] >= 4000, so)
    po = labpx(page); chk('offline: cloud renders', po['distinct'] >= 30, po['distinct'])
    page.click('.lab-tabs button[data-mode=lens]'); page.wait_for_timeout(600); pl = labpx(page)
    chk('offline: lens cutaway renders', pl['distinct'] >= 60, pl['distinct'])
    page.screenshot(path=pre + '-12-离线-镜头剖面.png')
    gm_volume(page); pv = labpx(page); fo = gmo(page)['frame']
    chk('offline: gamut volume renders + frame points', pv['distinct'] >= 40 and fo['points'] >= 1000, [pv['distinct'], fo['points']])
    page.screenshot(path=pre + '-15-离线-感知色域体.png')
    o = gm_checker(page); gm_set(page, 'gmK', 2700); o = gm_wait(page); r27 = o['readings']['before']
    page.click('#gmWb'); o = gm_wait(page); ra = o['readings']['after']
    chk('offline: checker renders, 2700K warm, WB converges', r27['grayRB'] > 50 and abs(ra['grayRB']) < 8, [r27['grayRB'], ra['grayRB']])
    page.screenshot(path=pre + '-15-离线-暗房色卡-已校准.png')
    page.click('#gmWb'); gm_set(page, 'gmK', 6500); gm_wait(page)
    R['offline_gamut'] = {'volume_distinct': pv['distinct'], 'points': fo['points'], 'grayRB_2700_off': r27['grayRB'], 'grayRB_2700_wb': ra['grayRB']}
    page.click('#gmSub button[data-sub=volume]'); page.click('.lab-tabs button[data-mode=cloud]'); page.click('#labClose')
    R['offline_lab'] = {'points': so['points'], 'cloud_distinct': po['distinct'], 'lens_distinct': pl['distinct'], 'vendor_from_sw': {k: v for k, v in sw_hits.items() if 'three' in k or 'lab3d' in k or 'optics' in k or 'gamut3d' in k or 'colorsci' in k}}
    chk('offline: three.js + lab3d served by service worker', all(R['offline_lab']['vendor_from_sw'].get(k) for k in ('three.module.js', 'three.core.js', 'lab3d.js', 'gamut3d.js', 'colorsci.js')), R['offline_lab']['vendor_from_sw'])
    ctx.set_offline(False)
    R['pwa'] = pwa
    R['console_errors'] = errs; R['page_errors'] = perrs
    chk('0 console errors', not errs, errs); chk('0 page errors', not perrs, perrs)
    ctx.close(); b.close()
    # ---- reduced motion 单独验证 ----
    b2 = p.chromium.launch(); c2 = b2.new_context(viewport=vp, reduced_motion='reduce', is_mobile=mobile, has_touch=mobile)
    if LOCAL: srv = subprocess.Popen(['python3', '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    pg = c2.new_page(); e2, pe2 = [], []
    pg.on('dialog', lambda d: d.accept())
    pg.on('console', lambda m: e2.append(m.text) if m.type == 'error' else None); pg.on('pageerror', lambda e: pe2.append(str(e)))
    pg.goto(BASE, wait_until='load'); wait_live(pg)
    pick_scene(pg, 'backlit', '逆光人像基准卡')
    rm = pg.evaluate("""() => { document.getElementById('shutter').click(); const f = document.getElementById('flash'), r = document.getElementById('focusRing');
        return { mq: matchMedia('(prefers-reduced-motion: reduce)').matches, flashAnims: f.getAnimations().length, ringAnims: r.getAnimations().length,
                 flashDisplay: getComputedStyle(f).display, ringOpacity: getComputedStyle(r).opacity, ringClass: r.className }; }""")
    pg.wait_for_selector('#result:not([hidden])', timeout=30000); mr = pg.evaluate('window.__seenLast'); R['reduced_motion'] = rm
    chk('reduced-motion: media query active', rm['mq'])
    chk('reduced-motion: flash/ring animations off, ring still visible as static state', rm['flashAnims'] == 0 and rm['ringAnims'] == 0 and rm['flashDisplay'] == 'none' and float(rm['ringOpacity']) == 1.0, rm)
    chk('reduced-motion: capture PNG MAE=0 dE=0', mr['mae'] == 0 and mr['dE'] == 0, [mr['mae'], mr['dE']])
    pg.click('#btnBack')
    pg.click('#btnTune'); setslider(pg, 'temperature', 40)
    bub = pg.evaluate("(()=>{const b=document.querySelector('#sl-temperature').parentNode.querySelector('.bubble');return {t:b.textContent,show:b.classList.contains('show'),tr:getComputedStyle(b).transitionDuration}})()")
    chk('reduced-motion: bubble still shows value, no transition', bub['t'] == '+40' and bub['show'] and bub['tr'] in ('0s', '0s, 0s'), bub)
    pg.click('#btnCalib'); pg.wait_for_selector('#calib:not([hidden])')
    ca = pg.evaluate("() => { document.getElementById('calibNext').click(); return { anims: document.getElementById('calibBody').getAnimations().length, bar: window.__seenCalib.bar, step: window.__seenCalib.step }; }")
    chk('reduced-motion: calibration steps switch instantly (0 animations), progress still updates', ca['anims'] == 0 and ca['bar'].startswith('28.57') and ca['step'] == 2, ca)
    R['reduced_motion_calib'] = ca
    pg.click('#calibClose')
    open_lab(pg); pg.wait_for_timeout(3500)
    a1 = lab(pg); chk('reduced-motion: 3D auto-rotate off', a1['auto'] is False and '已关闭自动旋转' in a1['status'], a1['status'])
    bb = pg.locator('#labCanvas').bounding_box(); c0 = lab(pg)['cam']
    pg.mouse.move(bb['x'] + bb['width'] * 0.4, bb['y'] + bb['height'] * 0.5); pg.mouse.down(); pg.mouse.move(bb['x'] + bb['width'] * 0.7, bb['y'] + bb['height'] * 0.5, steps=6); pg.mouse.up()
    chk('reduced-motion: manual rotate still works', abs(lab(pg)['cam']['theta'] - c0['theta']) > 0.3, [c0, lab(pg)['cam']])
    pg.click('.lab-tabs button[data-mode=lens]'); pg.wait_for_timeout(300)
    if lab(pg)['locked']: pg.click('#labLock')
    pg.wait_for_timeout(400); a2 = lab(pg)
    chk('reduced-motion: light-path pulse/particles off, status kept', a2['anim'] is False and '已关闭光路动画' in a2['status'] and '实时取景光路' in a2['status'], a2['status'])
    pg.click('#labLock'); chk('reduced-motion: lock still works', lab(pg)['locked'] is True)
    pg.click('#labLock'); gm_volume(pg); pg.wait_for_timeout(3300); ga = lab(pg)
    chk('reduced-motion: gamut volume no auto-rotate, status notes it', ga['auto'] is False and '已关闭自动旋转' in ga['status'], ga['status'])
    o = gm_checker(pg); lp0 = o['lampPos']; gm_set(pg, 'gmAz', 50); o = gm_wait(pg)
    chk('reduced-motion: lamp angle still adjustable', o['lampPos'][0] - lp0[0] > 1.5, [lp0, o['lampPos']])
    gm_set(pg, 'gmAz', -35); pg.click('#gmSub button[data-sub=volume]')
    pg.screenshot(path=pre + '-9-减少动态-3D镜头.png')
    R['reduced_motion_lab'] = {'auto': a1['auto'], 'anim': a2['anim'], 'status': a2['status']}
    pg.screenshot(path=pre + '-9-减少动态效果.png')
    chk('reduced-motion run: 0 console errors / page errors', not e2 and not pe2, [e2, pe2])
    R['reduced_console'] = e2; R['reduced_pageerrors'] = pe2
    b2.close()
    # ---- 没有 WebGL 时的降级 ----
    b3 = p.chromium.launch(args=['--disable-webgl', '--disable-webgl2', '--disable-3d-apis']); c3 = b3.new_context(viewport=vp, is_mobile=mobile, has_touch=mobile)
    pg3 = c3.new_page(); e3, pe3 = [], []
    pg3.on('console', lambda m: e3.append(m.text) if m.type == 'error' else None); pg3.on('pageerror', lambda e: pe3.append(str(e)))
    pg3.goto(BASE, wait_until='load'); wait_live(pg3); open_lab(pg3)
    f3 = lab(pg3); vis = pg3.evaluate("(()=>{const f=document.getElementById('labFallback');return {hidden:f.hidden,text:f.textContent,display:getComputedStyle(f).display}})()")
    chk('no-WebGL: clear text fallback, no crash', f3['webgl'] is False and not vis['hidden'] and 'WebGL' in vis['text'] and vis['display'] != 'none', vis)
    pg3.click('#labClose'); m3 = capture(pg3, 'png')
    chk('no-WebGL: capture still PNG MAE=0', m3['mae'] == 0 and m3['dE'] == 0, [m3['mae'], m3['dE']])
    chk('no-WebGL run: 0 console errors / page errors', not e3 and not pe3, [e3, pe3])
    R['no_webgl'] = {'fallback': vis['text'], 'console': e3, 'pageerrors': pe3}
    b3.close()
    if LOCAL and srv: srv.terminate()
    return R

results = {}
with sync_playwright() as p:
    results['mobile_390x844'] = run(p, 'mobile', {'width': 390, 'height': 844}, True, 8781)
    results['desktop_1280x800'] = run(p, 'desktop', {'width': 1280, 'height': 800}, False, 8782)
results['checks'] = [{'name': n, 'ok': o, 'detail': d} for n, o, d in CHECKS]
bad = [c for c in CHECKS if not c[1]]
results['summary'] = {'total': len(CHECKS), 'passed': len(CHECKS) - len(bad), 'failed': [c[0] for c in bad]}
out = os.path.join(ROOT, 'tests', 'results-%s.json' % TAG)
json.dump(results, open(out, 'w'), ensure_ascii=False, indent=1, default=str)
print('SUMMARY', json.dumps(results['summary'], ensure_ascii=False))
sys.exit(1 if bad else 0)
