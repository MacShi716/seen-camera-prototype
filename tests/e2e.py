import json, sys, time
from playwright.sync_api import sync_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
SHOT = sys.argv[2] if len(sys.argv) > 2 else 'screenshots'
TAG = sys.argv[3] if len(sys.argv) > 3 else 'local'
results = {}

def setslider(page, key, v):
    page.evaluate("([k,v])=>{const e=document.getElementById('sl-'+k);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))}", [key, v])

def capture(page):
    page.click('#shutter')
    page.wait_for_selector('#result:not([hidden])', timeout=20000)
    return page.evaluate('window.__seenLast')

def run(p, name, vp, mobile):
    b = p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'])
    ctx = b.new_context(viewport=vp, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile, permissions=['camera'], accept_downloads=True)
    page = ctx.new_page()
    errs, perrs = [], []
    page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: perrs.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    r = {}
    resp = page.goto(BASE, wait_until='load')
    r['http'] = resp.status
    page.wait_for_function("document.getElementById('vfStatus').textContent.includes('实时预览')", timeout=15000)
    page.screenshot(path=f'{SHOT}/{TAG}-{name}-1-取景.png')
    # 调参 + 保存预设
    page.click('#btnTune')
    setslider(page, 'temperature', 25); setslider(page, 'exposure', 0.3); setslider(page, 'contrast', 12)
    page.wait_for_timeout(300)
    page.screenshot(path=f'{SHOT}/{TAG}-{name}-2-调色.png')
    page.click('#btnPresets'); page.fill('#newPresetName', '测试预设'); page.click('#btnNewPreset')
    page.screenshot(path=f'{SHOT}/{TAG}-{name}-3-预设.png')
    page.click('#presetClose')
    page.reload(wait_until='load')
    page.wait_for_function("document.getElementById('vfStatus').textContent.includes('实时预览')", timeout=15000)
    restored = page.evaluate("({sel:document.getElementById('presetSelect').selectedOptions[0].textContent, t:+document.getElementById('sl-temperature').value, e:+document.getElementById('sl-exposure').value, c:+document.getElementById('sl-contrast').value})")
    r['restore'] = restored
    r['restore_ok'] = restored['sel'].startswith('测试预设') and restored['t'] == 25 and abs(restored['e'] - 0.3) < 1e-9 and restored['c'] == 12
    # PNG 定帧
    r['png'] = capture(page)
    page.screenshot(path=f'{SHOT}/{TAG}-{name}-4-PNG结果.png', full_page=True)
    page.click('#btnBack')
    # 定时 3 秒
    page.click('#btnTimer')
    t0 = time.time(); page.click('#shutter')
    page.wait_for_selector('#countdown:not([hidden])', timeout=2000)
    page.wait_for_selector('#result:not([hidden])', timeout=20000)
    r['timer3_elapsed_s'] = round(time.time() - t0, 2)
    r['timer3'] = page.evaluate('window.__seenLast')
    page.click('#btnBack'); page.click('#btnTimer'); page.click('#btnTimer')  # 3->5->关
    # JPEG 95%
    page.click('#btnFormat')
    r['jpeg_chart'] = capture(page)
    page.screenshot(path=f'{SHOT}/{TAG}-{name}-5-JPEG结果.png', full_page=True)
    page.click('#btnBack')
    page.click('#samples button[data-id=kitchen]'); page.wait_for_function("document.getElementById('vfStatus').textContent.includes('暖光厨房')", timeout=15000)
    r['jpeg_kitchen'] = capture(page); page.click('#btnBack')
    page.click('#samples button[data-id=night]'); page.wait_for_function("document.getElementById('vfStatus').textContent.includes('夜景')", timeout=15000)
    page.click('#btnFormat')  # 回 PNG
    r['png_night'] = capture(page); page.click('#btnBack')
    # 下载成片
    page.click('#samples button[data-id=chart]'); page.wait_for_timeout(300)
    capture(page)
    with page.expect_download() as dl: page.click('#btnSave')
    r['download_name'] = dl.value.suggested_filename
    page.click('#btnBack')
    # 摄像头（Chromium 假摄像头）
    page.click('.sources button[data-src=camera]')
    page.wait_for_function("document.getElementById('vfStatus').textContent.includes('相机')&&document.getElementById('vfStatus').textContent.includes('实时预览')", timeout=15000)
    page.screenshot(path=f'{SHOT}/{TAG}-{name}-6-相机.png')
    r['camera_png'] = capture(page); page.click('#btnBack')
    # 校准向导
    page.click('#btnCalib')
    page.wait_for_selector('#calib:not([hidden])')
    page.click('#calibNext')
    page.evaluate("()=>{const e=document.getElementById('calibRange');e.value=-20;e.dispatchEvent(new Event('input',{bubbles:true}))}")
    page.screenshot(path=f'{SHOT}/{TAG}-{name}-7-校准.png')
    for _ in range(5): page.click('#calibNext')
    page.fill('#calibName', '我的眼睛'); page.click('#calibNext')
    page.wait_for_timeout(200)
    r['calib_saved'] = page.evaluate("JSON.parse(localStorage.getItem('seenCam.v1')).presets.map(p=>[p.name,p.calib,p.params.temperature])")
    r['console_errors'] = errs; r['page_errors'] = perrs
    b.close()
    return r

with sync_playwright() as p:
    results['mobile_390x844'] = run(p, 'mobile', {'width': 390, 'height': 844}, True)
    results['desktop_1280x800'] = run(p, 'desktop', {'width': 1280, 'height': 800}, False)
print(json.dumps(results, ensure_ascii=False, indent=1, default=str))
