#!/usr/bin/env python3
"""실기기 레이아웃 회귀 테스트 — 진짜 크로미움으로 모바일/플로팅/데스크톱/키보드 상황을 만든다.

jsdom(tools/test-web.mjs)은 scrollY·getBoundingClientRect 를 계산하지 못한다. 그래서
"버튼을 누르면 화면이 위로 튄다", "키보드가 올라오면 결과 목록이 찌그러진다",
"모바일 한 단계가 화면을 넘친다" 같은 증상은 여기서만 잡힌다.

세 단(2026-12-10):
    플로팅  ≤340 폭 또는 ≤580 높이(또는 [플로팅] 직접) — 280×450·300×460 스크롤 0
    모바일  341~900 폭 · 580 초과 높이 — 1·2·3 단계를 큼직하게, 단계마다 한 화면
    데스크톱 ≥901 폭 — 좌(입력)·우(추천) 2단

브라우저가 없으면 SKIP 으로 끝난다(푸시를 막지 않는다).

필요:
    pip install playwright && python -m playwright install chromium

실행:
    python3 tools/test-mobile.py            # 헤드리스
    HEADED=1 python3 tools/test-mobile.py   # 화면 보며
"""
import functools
import http.server
import os
import pathlib
import socketserver
import sys
import threading

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT.parent.parent / 'downloads' / 'bsro-2026-12-10'

# 이 저장소 밖(root 없는) 환경에서 크로미움 라이브러리를 .tools/sysroot 에 풀어 두면 쓴다.
_SYS = ROOT / '.tools' / 'sysroot'
if (_SYS / 'usr' / 'lib' / 'x86_64-linux-gnu').is_dir():
    _libs = f"{_SYS / 'usr/lib/x86_64-linux-gnu'}:{_SYS / 'lib/x86_64-linux-gnu'}"
    os.environ['LD_LIBRARY_PATH'] = _libs + ':' + os.environ.get('LD_LIBRARY_PATH', '')

try:
    from playwright.sync_api import sync_playwright
except Exception:                                    # pragma: no cover
    print('SKIP playwright 없음 — pip install playwright && python -m playwright install chromium')
    sys.exit(0)

fails = []


def check(name, cond, extra=''):
    print(('PASS ' if cond else 'FAIL ') + name + (('  ' + str(extra)) if extra else ''))
    if not cond:
        fails.append(name)


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    class Server(socketserver.ThreadingTCPServer):
        allow_reuse_address = True
        daemon_threads = True
    srv = Server(('127.0.0.1', 0), functools.partial(Handler, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv.server_address[1]


PORT = serve()
BASE = f'http://127.0.0.1:{PORT}/index.html'

STATE = """() => ({
  y: Math.round(window.scrollY), x: Math.round(window.scrollX),
  docH: document.documentElement.scrollHeight,
  docW: document.documentElement.scrollWidth,
  vw: window.innerWidth, vh: window.innerHeight,
  vv: window.visualViewport ? Math.round(window.visualViewport.height) : null,
  layout: document.body.dataset.layout || '',
  compact: document.body.classList.contains('compact'),
  mobile: document.body.classList.contains('mobile'),
  kb: document.body.classList.contains('kb-open'),
  step: document.body.dataset.step || '',
  active: (document.activeElement && (document.activeElement.id || document.activeElement.tagName)) || ''
})"""


def wait_ready(page):
    page.wait_for_function("document.querySelectorAll('#recList .rec-card').length > 0", timeout=25000)


def ensure_mode(page):
    """첫 방문이면 모드 6개 선택 화면이다 — 테스트는 젬 그랩을 골라 맵·밴을 연다."""
    page.evaluate("(() => { const t = document.querySelector('#modeTabs');"
                  " if (t && !t.hidden) document.querySelectorAll('#modeTabs button')[0].click(); })()")
    page.wait_for_timeout(180)


def scroll_bottom(page):
    page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
    page.wait_for_timeout(120)


def swipe(page, x, y0, y1, steps=12):
    """진짜 손가락 드래그(CDP 터치) — window.scrollTo 가 아니라 사용자 입력으로 굴린다."""
    cdp = page.context.new_cdp_session(page)
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart',
             'touchPoints': [{'x': x, 'y': y0, 'radiusX': 5, 'radiusY': 5, 'force': 1}]})
    for i in range(1, steps + 1):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove',
                 'touchPoints': [{'x': x, 'y': y0 + (y1 - y0) * i / steps,
                                  'radiusX': 5, 'radiusY': 5, 'force': 1}]})
        page.wait_for_timeout(16)
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    page.wait_for_timeout(320)
    cdp.detach()


def run_tips(browser, tag, width, height):
    """추천 카드 펼치기 — 잘린 플레이스타일 전체 보기 · 2·3순위 근거+팁 · 1번 픽 즉시 추천.

    기본은 접힘(2·3순위 한 줄 · 1순위 2~3줄 클램프)이라 한 화면 0스크롤은 그대로이고,
    사용자가 탭한 카드만 근거·전체 설명이 열린다. 밴됨은 펼침과 겹치지 않는다.
    """
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=True, has_touch=True, device_scale_factor=2)
    page = ctx.new_page()
    page.on('pageerror', lambda e: check(f'{tag} 페이지 오류 없음', False, e))
    page.goto(BASE, wait_until='networkidle')
    wait_ready(page)
    ensure_mode(page)

    # 1번 픽 — 내가 선픽 1번이라 기대 픽이 0·0 이다. 번호를 고르면 바로 추천으로.
    goto_step(page, 2)
    tap_at(page, '#slotSeg button[data-slot="1"]', True)
    page.wait_for_timeout(300)
    step = page.evaluate("document.body.dataset.step")
    check(f'{tag} 1번 픽 선택 → 바로 3 · 추천', step == '3', step)
    tap_at(page, '#stepTabs button[data-step="2"]', True)
    page.wait_for_timeout(220)
    check(f'{tag} 1번 픽 뒤에도 2 · 픽 으로 돌아옴', page.evaluate("document.body.dataset.step") == '2')

    goto_step(page, 3)
    page.evaluate('window.scrollTo(0, 0)')
    page.wait_for_timeout(200)

    TOP1 = """() => {
        const card = document.querySelector('#recList .rec-card.top1');
        const tip = card.querySelector('.rec-tip');
        const btn = card.querySelector('[data-rec-more]');
        const cs = getComputedStyle(tip);
        return { open: card.classList.contains('open'),
                 tipH: Math.round(tip.getBoundingClientRect().height),
                 rows: cs.gridTemplateRows,
                 aria: btn.getAttribute('aria-expanded'),
                 label: btn.querySelector('.rtb-label').textContent.trim(),
                 hidden: tip.getAttribute('aria-hidden'),
                 builds: card.querySelectorAll('.rec-build').length,
                 icons: [...card.querySelectorAll('.rb-img')].map(i => ({src: i.getAttribute('src'),
                        w: i.naturalWidth, shown: i.getBoundingClientRect().width})),
                 docH: document.documentElement.scrollHeight, vh: innerHeight };
    }"""
    a = page.evaluate(TOP1)
    check(f'{tag} 1순위 운영법은 기본 접힘(높이 0) + 버튼', a['tipH'] == 0 and a['aria'] == 'false' and a['hidden'] == 'true', a)
    check(f'{tag} 스파/가젯 아이콘 두 장이 실제로 로드됨',
          a['builds'] == 2 and len(a['icons']) == 2 and all(i['w'] > 0 and i['shown'] > 10 for i in a['icons']), a['icons'])
    check(f'{tag} 접힌 기본 화면은 여전히 한 화면', a['docH'] <= a['vh'] + 1, f'docH {a["docH"]} / vh {a["vh"]}')
    tap_at(page, '#recList .rec-card.top1 [data-rec-more]', True)
    page.wait_for_timeout(380)
    b = page.evaluate(TOP1)
    check(f'{tag} 1순위 운영법 보기 → 펼침',
          b['open'] and b['tipH'] > 40 and b['aria'] == 'true' and b['hidden'] == 'false' and b['label'] == '접기', b)
    check(f'{tag} 펼치면 설명만큼 길어진다', b['docH'] > a['docH'], f'{a["docH"]} → {b["docH"]}')
    tap_at(page, '#recList .rec-card.top1 [data-rec-more]', True)
    page.wait_for_timeout(380)
    c = page.evaluate(TOP1)
    check(f'{tag} 1순위 운영법 다시 눌러 접힘',
          not c['open'] and c['tipH'] == 0 and c['aria'] == 'false' and c['docH'] <= a['docH'] + 1, c)

    # 2·3순위 — 기본은 접힘. 카드 어디를 탭해도(또는 빌드 줄 끝 버튼) 근거 + 설명이 열린다.
    CARD2 = """() => {
        const card = document.querySelectorAll('#recList .rec-card')[1];
        const tip = card.querySelector('.rec-tip');
        const pill = card.querySelector('.rec-meta .reason-pill');
        return { open: card.classList.contains('open'),
                 tipH: Math.round(tip.getBoundingClientRect().height),
                 pillShown: pill ? getComputedStyle(pill).display !== 'none' : false,
                 aria: card.querySelector('[data-rec-more]').getAttribute('aria-expanded') };
    }"""
    d = page.evaluate(CARD2)
    check(f'{tag} 2순위는 기본이 접힘(근거·설명 숨김)',
          not d['open'] and d['tipH'] == 0 and not d['pillShown'] and d['aria'] == 'false', d)
    tap_at(page, '#recList .rec-card:nth-child(2) .rec-builds', True)
    page.wait_for_timeout(380)
    e = page.evaluate(CARD2)
    check(f'{tag} 2순위 카드 탭 → 근거 + 플레이스타일 펼침',
          e['open'] and e['tipH'] > 40 and e['pillShown'] and e['aria'] == 'true', e)
    tap_at(page, '#recList .rec-card:nth-child(2) .rec-builds', True)
    page.wait_for_timeout(380)
    f2 = page.evaluate(CARD2)
    check(f'{tag} 2순위 카드 다시 탭 → 접힘',
          not f2['open'] and f2['tipH'] == 0 and f2['aria'] == 'false', f2)

    # 밴됨은 카드 펼침을 건드리지 않는다 — 밴만 처리된다.
    bans0 = page.evaluate("document.querySelector('#banCount').textContent")
    if tap_at(page, '#recList .rec-card:not(.top1) [data-rec-ban]', True):
        page.wait_for_timeout(320)
        bans1 = page.evaluate("document.querySelector('#banCount').textContent")
        opened = page.evaluate("document.querySelectorAll('#recList .rec-card.open').length")
        check(f'{tag} 밴됨 탭은 카드를 펼치지 않음', opened == 0, opened)
        check(f'{tag} 밴됨 탭은 밴만 처리', bans1 != bans0, f'{bans0} → {bans1}')
    ctx.close()


COLOR = """(sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  const cs = getComputedStyle(el);
  const parse = (s) => (s.match(/[\\d.]+/g) || []).slice(0, 3).map(Number);
  const lin = (c) => { c = c / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const L = (rgb) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  const bg = parse(cs.backgroundColor), fg = parse(cs.color);
  if (bg.length < 3 || fg.length < 3) return null;
  const l1 = L(bg), l2 = L(fg);
  return { bg: cs.backgroundColor, fg: cs.color,
           ratio: Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100,
           chroma: Math.max(...bg) - Math.min(...bg), rgb: bg };
}"""


def run_active_colors(browser, tag, width, height):
    """활성 세그먼트는 회색이 아니라 유채색으로 채운다 — 고른 것이 한눈에 보여야 한다.

    "편해보이려고 투명 계열로 표시했는데 이런 건 유채색으로 내가 뭘 눌렀는지
    직관적으로 알 필요가 있습니다."
    """
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=True, has_touch=True, device_scale_factor=2)
    page = ctx.new_page()
    page.goto(BASE, wait_until='networkidle')
    wait_ready(page)
    ensure_mode(page)
    goto_step(page, 2)
    if not page.evaluate("!!document.querySelector('#pickTargetSeg button[data-target=\"ally\"].active')"):
        tap_at(page, '#pickTargetSeg button[data-target="ally"]', True)
        page.wait_for_timeout(200)
    step = page.evaluate(COLOR, '#stepTabs button.active')
    ally = page.evaluate(COLOR, '#pickTargetSeg button[data-target="ally"].active')
    check(f'{tag} 활성 단계 탭 = 유채색 채움', step and step['chroma'] >= 40 and step['ratio'] >= 4.5, step)
    check(f'{tag} 아군 넣기 활성 = 파란 채움', ally and ally['chroma'] >= 40 and ally['ratio'] >= 4.5
          and ally['rgb'][2] > ally['rgb'][0], ally)
    tap_at(page, '#pickTargetSeg button[data-target="enemy"]', True)
    page.wait_for_timeout(250)
    enemy = page.evaluate(COLOR, '#pickTargetSeg button[data-target="enemy"].active')
    check(f'{tag} 상대 넣기 활성 = 붉은 채움(아군과 구분)',
          enemy and enemy['chroma'] >= 40 and enemy['ratio'] >= 4.5 and enemy['rgb'][0] > enemy['rgb'][2], enemy)
    tap_at(page, '#slotSeg button[data-slot="3"]', True)
    page.wait_for_timeout(250)
    num = page.evaluate(COLOR, '#slotSeg button.active')
    check(f'{tag} 활성 픽 번호 = 유채색 채움', num and num['chroma'] >= 40 and num['ratio'] >= 4.5, num)
    ctx.close()


def run_scroll(browser, tag, width, height, query='', mobile=True):
    """사용자 입력(휠 · 터치 드래그)으로 스크롤이 실제로 먹는지 — 1·2·3단계 전부.

    예전에는 body 의 overscroll-behavior-y: none + overflow-x: hidden 때문에 body 가 스크롤
    컨테이너가 되면서 휠·터치가 페이지로 넘어가지 않아 "스크롤이 안 먹었다".
    """
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=mobile, has_touch=mobile, device_scale_factor=2)
    page = ctx.new_page()
    page.goto(BASE + query, wait_until='networkidle')
    wait_ready(page)
    ensure_mode(page)
    stepwise = page.evaluate("document.body.dataset.layout") != 'desktop'
    for step in (1, 2, 3):
        if stepwise:
            goto_step(page, step)
        page.evaluate('window.scrollTo(0, 0)')
        page.wait_for_timeout(180)
        info = page.evaluate("() => ({max: document.documentElement.scrollHeight - innerHeight, "
                                    "docH: document.documentElement.scrollHeight, vh: innerHeight})")
        if info['max'] < 40:
            print(f'  · {tag} step{step}: 넘치는 내용 없음 (docH {info["docH"]} / vh {info["vh"]})')
            continue
        print(f'  · {tag} step{step}: docH {info["docH"]} vh {info["vh"]} max {info["max"]}')
        # ① 휠(데스크톱 감각)
        page.mouse.move(width / 2, height / 2)
        page.mouse.wheel(0, 260)
        page.wait_for_timeout(260)
        y1 = page.evaluate('Math.round(scrollY)')
        check(f'{tag} step{step} 휠로 내려감', y1 > 20, f'scrollY {y1}')
        page.mouse.wheel(0, -400)
        page.wait_for_timeout(260)
        y2 = page.evaluate('Math.round(scrollY)')
        check(f'{tag} step{step} 휠로 올라감', y2 <= max(2, y1 - 200), f'{y1} → {y2}')
        if not mobile:
            continue
        # ② 터치 드래그(손가락) — 아래로 굴리기 / 다시 위로
        page.evaluate('window.scrollTo(0, 0)')
        page.wait_for_timeout(150)
        swipe(page, width / 2, height * 0.85, height * 0.25)
        y3 = page.evaluate('Math.round(scrollY)')
        check(f'{tag} step{step} 손가락으로 내려감', y3 > 20, f'scrollY {y3}')
        swipe(page, width / 2, height * 0.25, height * 0.85)
        y4 = page.evaluate('Math.round(scrollY)')
        check(f'{tag} step{step} 손가락으로 올라감', y4 < y3, f'{y3} → {y4}')
    # 본문이 스크롤을 막는 규칙이 남았는지(회귀 방지)
    css = page.evaluate("() => { const b = getComputedStyle(document.body), h = getComputedStyle(document.documentElement);"
                        "return {bodyOy: b.overflowY, bodySob: b.overscrollBehaviorY, htmlOy: h.overflowY}; }")
    check(f'{tag} body 가 세로 스크롤을 막지 않음',
          not (css['bodyOy'] in ('hidden', 'auto', 'scroll') and css['bodySob'] == 'none'), css)
    ctx.close()


def run_help(browser, tag, width, height, mobile=True):
    """? 버튼 → 도구막대 버튼 안내(반투명 오버레이). 4초 자동 닫힘·아무 데나 탭하면 닫힘."""
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=mobile, has_touch=mobile, device_scale_factor=2)
    page = ctx.new_page()
    page.goto(BASE, wait_until='networkidle')
    wait_ready(page)
    btn = '#fHelp' if page.evaluate("document.body.classList.contains('compact')") else '#btnHelp'
    tap_at(page, btn, mobile)
    page.wait_for_timeout(220)
    shown = page.evaluate("!document.querySelector('#helpLayer').hidden")
    check(f'{tag} ? 누르면 안내가 뜸', shown)
    txt = page.evaluate("document.querySelector('#helpLayer').innerText")
    check(f'{tag} 안내에 새 판·내 풀·플로팅 설명',
          '새 판' in txt and ('풀' in txt or '태그' in txt) and ('플로팅' in txt or '일반' in txt), txt[:90])
    box = page.evaluate("(() => { const p = document.querySelector('.help-panel'); if (!p) return null;"
                        "const r = p.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top),"
                        "Math.round(r.right), Math.round(r.bottom), innerWidth, innerHeight]; })()")
    check(f'{tag} 안내 패널이 화면 안', box and box[0] >= -1 and box[2] <= box[4] + 1 and box[3] <= box[5] + 1, box)
    targets = page.evaluate("document.querySelectorAll('.help-target').length")
    check(f'{tag} 설명 중인 버튼에 링', targets >= 3, targets)
    # 아무 데나 탭 → 즉시 닫힘
    page.touchscreen.tap(width * 0.5, height * 0.9) if mobile else page.mouse.click(width * 0.5, height * 0.9)
    page.wait_for_timeout(200)
    check(f'{tag} 아무 데나 탭하면 닫힘', page.evaluate("document.querySelector('#helpLayer').hidden"))
    # 다시 열면 4초 뒤 스스로 닫힌다
    tap_at(page, btn, mobile)
    page.wait_for_timeout(200)
    check(f'{tag} 다시 열림', page.evaluate("!document.querySelector('#helpLayer').hidden"))
    page.wait_for_timeout(4300)
    check(f'{tag} 4초 뒤 자동으로 닫힘', page.evaluate("document.querySelector('#helpLayer').hidden"))
    ctx.close()


# Playwright 의 el.click() 은 누르기 전에 스스로 "보이게" 스크롤한다(CDP
# scrollIntoViewIfNeeded). 그러면 앱이 튄 것인지 테스트 도구가 튄 것인지 구분이 안 된다.
# 그래서 **사용자가 실제로 누를 좌표**를 계산해 마우스/터치를 그 자리에 보낸다.
BRING = """(sel) => {
  const e = document.querySelector(sel);
  if (!e) return null;
  const r0 = e.getBoundingClientRect();
  if (!r0.width || !r0.height) return null;
  if (r0.top < 60 || r0.bottom > innerHeight - 20) {
    window.scrollTo(0, Math.max(0, r0.top + window.scrollY - 120));
  }
  const r = e.getBoundingClientRect();
  if (r.top < 0 || r.bottom > innerHeight) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}"""


def bring(page, sel):
    """요소를 화면 안으로 가져온다(테스트가 하는 스크롤 — 앱 점프와 구분해야 한다)."""
    if not page.evaluate(BRING, sel):
        return False
    page.wait_for_timeout(150)
    return True


def center(page, sel):
    return page.evaluate("""(sel) => { const r = document.querySelector(sel).getBoundingClientRect();
        return {x: r.left + r.width/2, y: r.top + r.height/2}; }""", sel)


def tap_at(page, sel, mobile=True):
    """요소를 화면 안으로 가져온 뒤 그 좌표를 실제로 누른다. 누를 수 없으면 None."""
    box = page.evaluate(BRING, sel)
    if not box:
        return None
    page.wait_for_timeout(80)
    (page.touchscreen.tap(box['x'], box['y']) if mobile else page.mouse.click(box['x'], box['y']))
    return box


def goto_step(page, n):
    page.evaluate(f"document.querySelector('#stepTabs button[data-step=\"{n}\"]').click()")
    page.wait_for_timeout(160)


def open_pool_edit(page, layout):
    """풀 편집(109칩)·무료 만렙을 연다 — 모바일은 헤더 [내 풀] 시트를 먼저 올린다."""
    if layout == 'float':
        page.evaluate("document.querySelector('#fTag').click()")
    elif layout == 'mobile':
        page.evaluate("document.querySelector('#btnPool').click()")
    page.wait_for_timeout(240)
    page.evaluate("document.querySelector('#btnPoolEdit').click()")
    page.wait_for_timeout(240)


def close_pool(page, layout):
    if layout == 'float':
        page.evaluate("document.querySelector('#fTag').click()")   # 시트 접기
        page.evaluate("document.querySelector('#btnPoolSheetClose').click()")
    elif layout == 'mobile':
        page.evaluate("const b=document.querySelector('#btnPoolSheetClose'); if (b) b.click();")
    page.wait_for_timeout(160)


def run_layout(browser, tag, width, height, mobile, query='', expect=''):
    """한 화면 크기에서 '버튼을 누를 때마다 화면이 튀지 않는가'를 전수 확인."""
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=mobile, has_touch=mobile, device_scale_factor=2)
    page = ctx.new_page()
    page.on('pageerror', lambda e: check(f'{tag} 페이지 오류 없음', False, e))
    page.goto(BASE + query, wait_until='networkidle')
    wait_ready(page)
    st = page.evaluate(STATE)
    layout = st['layout']
    print(f'  · {tag} {width}x{height} layout={layout} compact={st["compact"]} docH={st["docH"]} vh={st["vh"]}')
    if expect:
        check(f'{tag} 레이아웃 = {expect}', layout == expect, layout)
    check(f'{tag} 가로 넘침 없음', st['docW'] <= st['vw'] + 1, f'docW {st["docW"]} vw {st["vw"]}')
    ensure_mode(page)

    stepwise = layout != 'desktop'
    targets = [
        ('맵 버튼', '#mapGrid button:nth-child(2)', 1 if stepwise else None),
        ('밴 초상화', '#banMajor [data-mj]', 1 if stepwise else None),
        ('밴 TOP3', '#banBox [data-qban]', None),
        ('픽 번호', '#slotSeg button[data-slot="3"]', 2 if stepwise else None),
        ('아군 초상화', '#allyMajor [data-mj]', 2 if stepwise else None),
        ('픽 대상 전환', '#pickTargetSeg button[data-target="enemy"]', 2 if stepwise else None),
        ('추천 밴됨', '#recList [data-rec-ban]', 3 if stepwise else None),
    ]
    jumps = []
    for label, sel, step in targets:
        if step:
            goto_step(page, step)
        scroll_bottom(page) if not stepwise else None
        if not bring(page, sel):          # 테스트가 요소를 화면 안으로 가져온 뒤
            continue
        before = page.evaluate(STATE)     # 그 상태를 기준점으로 삼는다
        pt = center(page, sel)
        (page.touchscreen.tap(pt['x'], pt['y']) if mobile else page.mouse.click(pt['x'], pt['y']))
        page.wait_for_timeout(260)
        after = page.evaluate(STATE)
        dy = after['y'] - before['y']
        if abs(dy) > 2:
            jumps.append(f'{label} {before["y"]}→{after["y"]}')
        if page.evaluate("document.querySelector('#modalBackdrop').classList.contains('open')"):
            tap_at(page, '#btnCloseModal', mobile)
            page.wait_for_timeout(120)
    check(f'{tag} 버튼 연속 탭 시 scrollY 안 튐', not jumps, ' / '.join(jumps) or 'jump 0')

    # 내부 목록 스크롤 보존 — 풀 편집 시트에서 칩을 눌러도 보던 자리 유지
    if stepwise:
        goto_step(page, 1) if layout == 'mobile' else None
    open_pool_edit(page, layout)
    page.evaluate("document.querySelector('#poolGrid').scrollTop = 420")
    page.wait_for_timeout(120)
    top0 = page.evaluate("document.querySelector('#poolGrid').scrollTop")
    if tap_at(page, '#poolGrid .pool-chip', mobile) and top0 > 0:
        page.wait_for_timeout(240)
        top1 = page.evaluate("document.querySelector('#poolGrid').scrollTop")
        check(f'{tag} 11렙 목록 스크롤 유지', abs(top1 - top0) <= 2, f'{top0} → {top1}')
    page.evaluate("document.querySelector('#poolGrid') && (document.querySelector('#poolGrid').scrollTop = 0)")
    close_pool(page, layout)

    # 모달: 열고, 정렬·역할 칩을 눌러도 페이지가 안 튐
    if stepwise:
        goto_step(page, 1)
    page.evaluate("document.querySelector('[data-act=\\\"add-ban\\\"]').click()")
    page.wait_for_timeout(220)
    open_ok = page.evaluate("document.querySelector('#modalBackdrop').classList.contains('open')")
    check(f'{tag} 모달 열림', open_ok)
    scroll_bottom(page)
    before = page.evaluate(STATE)
    page.evaluate("document.querySelector('#roleFilters button:nth-child(2)').click()")
    page.evaluate("document.querySelector('#sortSeg button:nth-child(2)').click()")
    page.wait_for_timeout(220)
    after = page.evaluate(STATE)
    check(f'{tag} 모달 칩 탭 시 scrollY 안 튐', abs(after['y'] - before['y']) <= 2,
          f'{before["y"]} → {after["y"]}')
    check(f'{tag} 모달 목록이 잘리지 않음', page.evaluate(
        "document.querySelector('#brawlerGrid').getBoundingClientRect().height > 60"),
        page.evaluate("Math.round(document.querySelector('#brawlerGrid').getBoundingClientRect().height)"))
    ctx.close()


def run_views(browser, tag, width, height, mobile, expect, shot=None):
    """세 단 검증의 핵심 — 단계마다 '한 화면'에 들어오는가 + 스크린샷."""
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=mobile, has_touch=mobile, device_scale_factor=2)
    page = ctx.new_page()
    page.on('pageerror', lambda e: check(f'{tag} 페이지 오류 없음', False, e))
    page.goto(BASE, wait_until='networkidle')
    wait_ready(page)
    st = page.evaluate(STATE)
    print(f'  · {tag} {width}x{height} layout={st["layout"]}')
    check(f'{tag} 레이아웃 = {expect}', st['layout'] == expect, st['layout'])
    if expect == 'desktop':
        cols = page.evaluate("getComputedStyle(document.querySelector('.layout')).gridTemplateColumns")
        check(f'{tag} 좌·우 2단', len(cols.split()) == 2, cols)
        check(f'{tag} 단계 탭은 숨김(한 화면에 전부)', page.evaluate(
            "getComputedStyle(document.querySelector('#stepNav')).display") == 'none')
        check(f'{tag} 풀 카드가 늘 보임', page.evaluate(
            "getComputedStyle(document.querySelector('.pool-card')).display") != 'none')
        check(f'{tag} [내 풀] 헤더 버튼은 숨김', page.evaluate(
            "getComputedStyle(document.querySelector('#btnPool')).display") == 'none')
        if shot:
            page.screenshot(path=str(shot))
        ctx.close()
        return

    # 플로팅·모바일: 단계 탭이 보이고, 단계마다 한 화면
    check(f'{tag} 단계 탭 보임', page.evaluate(
        "getComputedStyle(document.querySelector('#stepNav')).display") != 'none')
    check(f'{tag} 단계 탭 3개', page.evaluate("document.querySelectorAll('#stepTabs button').length") == 3)
    # 첫 방문(모드 6개 선택) 화면도 한 화면에
    m0 = page.evaluate("() => ({docH: document.documentElement.scrollHeight, vh: innerHeight,"
                      " picking: document.body.dataset.picking})")
    check(f'{tag} step1(모드 선택) 한 화면', m0['docH'] <= m0['vh'] + 1, f'docH {m0["docH"]} / vh {m0["vh"]}')
    if shot:
        page.screenshot(path=str(shot).replace('.png', '-mode-picker.png'))
    ensure_mode(page)
    steps = [1, 2, 3]
    for s in steps:
        goto_step(page, s)
        page.evaluate('window.scrollTo(0, 0)')
        page.wait_for_timeout(150)
        m = page.evaluate("() => ({docH: document.documentElement.scrollHeight, vh: innerHeight,"
                          " step: document.body.dataset.step})")
        check(f'{tag} step{s} 한 화면에 들어옴', m['docH'] <= m['vh'] + 1, f'docH {m["docH"]} / vh {m["vh"]}')
        if shot:
            page.screenshot(path=str(shot).replace('.png', f'-step{s}.png'))
    # 단계 탭·화살표
    goto_step(page, 1)
    check(f'{tag} 1단계에서 ◀ 비활성', page.evaluate("document.querySelector('#stepPrev').disabled") is True)
    page.evaluate("document.querySelector('#stepNext').click()")
    page.wait_for_timeout(150)
    check(f'{tag} ▶ 로 2단계', page.evaluate("document.body.dataset.step") == '2')
    page.evaluate("document.querySelector('#stepNext').click()")
    page.wait_for_timeout(150)
    check(f'{tag} ▶ 로 3단계', page.evaluate("document.body.dataset.step") == '3')
    check(f'{tag} 3단계에서 ▶ 비활성', page.evaluate("document.querySelector('#stepNext').disabled") is True)

    # 터치 타깃 44px 이상 — 1단계(맵·밴)에서 잰다
    if expect == 'mobile':
        goto_step(page, 1)
        ensure_mode(page)
        sizes = page.evaluate("""() => {
            const h = (s) => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().height) : 0; };
            return { tab: h('#stepTabs button'), arrow: h('#stepNext'), map: h('#mapGrid button'),
                     tile: h('#banMajor [data-mj]'), ico: h('#btnCompact') };
        }""")
        check(f'{tag} 단계 탭 44px 이상', sizes['tab'] >= 44, sizes)
        check(f'{tag} 헤더 아이콘 버튼 44px', sizes['ico'] >= 44, sizes)
        check(f'{tag} 맵 카드 큰 타일', sizes['map'] >= 68, sizes)
        check(f'{tag} 초상화 타일 50px 이상', sizes['tile'] >= 50, sizes)

    # 새 판 — 모드·맵까지 초기 화면으로
    goto_step(page, 1)
    ensure_mode(page)
    page.evaluate("document.querySelector('#mapGrid button').click()")
    page.wait_for_timeout(150)
    page.evaluate("document.querySelector('#banMajor [data-mj]').click()")
    page.wait_for_timeout(150)
    before_reset = page.evaluate("({picking: document.body.dataset.picking, bans: document.querySelector('#banCount').textContent,"
                                " map: localStorage.getItem('bsro_map_v2')})")
    check(f'{tag} 초기화 전 밴·맵 있음', before_reset['bans'] == '1/6' and bool(before_reset['map']), before_reset)
    reset_sel = '#fReset' if expect == 'float' else '#btnReset'
    page.evaluate(f"document.querySelector('{reset_sel}').click()")
    page.wait_for_timeout(250)
    after_reset = page.evaluate("({picking: document.body.dataset.picking, mode: document.body.dataset.mode,"
                               " bans: document.querySelector('#banCount').textContent, step: document.body.dataset.step,"
                               " tabs: !document.querySelector('#modeTabs').hidden, banner: !document.querySelector('#modeBanner').hidden,"
                               " map: localStorage.getItem('bsro_map_v2')})")
    check(f'{tag} 새 판 → 모드·맵 선택 화면', after_reset['picking'] == '1' and after_reset['tabs'] and
          not after_reset['banner'] and after_reset['mode'] == 'gem' and not after_reset['map'], after_reset)
    check(f'{tag} 새 판 → 밴·단계 초기화', after_reset['bans'] == '0/6' and after_reset['step'] == '1', after_reset)
    ctx.close()


def run_inline(browser, tag, width, height, expect):
    """소형 인라인 검색 — 큰 모달 없이 검색창 아래/위 목록, 항목 탭 = 바로 픽."""
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=True, has_touch=True, device_scale_factor=2)
    page = ctx.new_page()
    page.on('pageerror', lambda e: check(f'{tag} 페이지 오류 없음', False, e))
    page.goto(BASE, wait_until='networkidle')
    wait_ready(page)
    ensure_mode(page)
    goto_step(page, 2)
    page.evaluate("document.querySelector('#floatSearch').focus()")
    page.keyboard.type('그', delay=35)
    page.wait_for_timeout(350)
    info = page.evaluate("""() => { const b = document.querySelector('#floatSearchResults');
        const r = b.getBoundingClientRect();
        return { open: !b.hidden, n: b.querySelectorAll('.ih').length, top: Math.round(r.top),
                 bottom: Math.round(r.bottom), vh: innerHeight, up: b.classList.contains('up'),
                 modal: document.querySelector('#modalBackdrop').classList.contains('open') }; }""")
    print(f'  · {tag} 인라인 목록 {info}')
    check(f'{tag} 인라인 결과가 뜸', info['open'] and 1 <= info['n'] <= 8, info)
    check(f'{tag} 인라인 검색은 모달을 열지 않음', not info['modal'], info)
    check(f'{tag} 인라인 목록이 보이는 영역 안', info['top'] >= 0 and info['bottom'] <= info['vh'] + 1, info)
    if width > 340:
        page.screenshot(path=str(SHOTS / 'inline_search.png') if width == 390
                        else str(SHOTS / f'inline-{width}x{height}.png'))
    ally_before = page.evaluate("document.querySelectorAll('#allySlots .slot-chip.filled').length")
    pt = page.evaluate("""() => { const e = document.querySelector('#floatSearchResults .ih:not([disabled])');
        if (!e) return null; const r = e.getBoundingClientRect();
        return {x: r.left + r.width / 2, y: r.top + r.height / 2}; }""")
    check(f'{tag} 인라인 항목 있음', pt is not None, pt)
    if pt:
        page.touchscreen.tap(pt['x'], pt['y'])
        page.wait_for_timeout(300)
        after = page.evaluate("({ally: document.querySelectorAll('#allySlots .slot-chip.filled').length,"
                             " value: document.querySelector('#floatSearch').value,"
                             " hidden: document.querySelector('#floatSearchResults').hidden})")
        check(f'{tag} 항목 탭 → 슬롯에 바로 들어감', after['ally'] == ally_before + 1, after)
        check(f'{tag} 픽 뒤 검색어·목록 초기화', after['value'] == '' and after['hidden'], after)
    # 검색 타일 → 109종 모달(초상화 · 역할군 필터 · 정렬).
    # 2026-12-10: 타이핑은 인라인 그대로, 검색 타일은 모든 팀에서 모달 — 이 창 크기에서도 쓸 수 있어야 한다.
    page.evaluate("document.querySelectorAll('#stepTabs button')[1].click()")
    page.wait_for_timeout(150)
    page.evaluate("document.querySelector('#enemyMajor .mj-search').click()")
    page.wait_for_timeout(320)
    st = page.evaluate("""() => { const g = document.querySelector('#brawlerGrid').getBoundingClientRect();
        const chips = [...document.querySelectorAll('#roleFilters button')];
        const cols = getComputedStyle(document.querySelector('#brawlerGrid')).gridTemplateColumns.split(' ').length;
        return { modal: document.querySelector('#modalBackdrop').classList.contains('open'),
                 n: document.querySelectorAll('#brawlerGrid .b-item').length,
                 title: document.querySelector('#modalTitle').textContent,
                 cols: cols, gridH: Math.round(g.height),
                 gridTop: Math.round(g.top), gridBottom: Math.round(g.bottom),
                 chips: chips.length, chipH: chips[0] ? Math.round(chips[0].getBoundingClientRect().height) : 0,
                 sort: document.querySelectorAll('#sortSeg button').length,
                 vv: Math.round(window.visualViewport ? window.visualViewport.height : innerHeight) }; }""")
    print(f'  · {tag} 검색 모달 {st}')
    check(f'{tag} 검색 타일 → 109종 모달', st['modal'] and st['n'] == 109 and '상대' in st['title'], st)
    check(f'{tag} 모달 역할군 칩 8개(탱커·저격수·투척수)', st['chips'] == 8 and st['chipH'] >= 20, st)
    check(f'{tag} 모달 정렬 3개 · 목록이 화면 안에서 스크롤 가능',
          st['sort'] == 3 and st['gridH'] > 60 and st['gridTop'] >= 0 and st['gridBottom'] <= st['vv'] + 1, st)
    # 역할군 필터(투척수 9종) → 검색 별칭(썬더) → 고르면 그 팀 슬롯에
    page.evaluate("document.querySelector('#roleFilters button[data-role=\"투척수\"]').click()")
    page.wait_for_timeout(220)
    n_arti = page.evaluate("document.querySelectorAll('#brawlerGrid .b-item').length")
    check(f'{tag} 투척수 필터 = 9종', n_arti == 9, n_arti)
    page.evaluate("""() => { const i = document.querySelector('#searchInput');
        i.value = '썬더'; i.dispatchEvent(new Event('input', { bubbles: true })); }""")
    page.wait_for_timeout(260)
    names = page.evaluate("[...document.querySelectorAll('#brawlerGrid .b-name')].map(e => e.textContent)")
    check(f'{tag} 모달 검색 썬더 → 선더 프로그', names == ['선더 프로그'], names)
    enemy_before = page.evaluate("document.querySelectorAll('#enemySlots .slot-chip.filled').length")
    page.evaluate("document.querySelector('#brawlerGrid .b-item').click()")
    page.wait_for_timeout(300)
    after2 = page.evaluate("({enemy: document.querySelectorAll('#enemySlots .slot-chip.filled').length,"
                           " modal: document.querySelector('#modalBackdrop').classList.contains('open')})")
    check(f'{tag} 모달에서 고르면 상대 슬롯에 추가', after2['enemy'] == enemy_before + 1 and not after2['modal'], after2)
    ctx.close()


def run_ban_advance(browser, tag, width, height, stepwise=True):
    """밴 6칸을 채우면 모바일·플로팅은 '2 · 픽' 으로 자동 전환, 데스크톱은 2단 그대로."""
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=stepwise, has_touch=stepwise, device_scale_factor=2)
    page = ctx.new_page()
    page.on('pageerror', lambda e: check(f'{tag} 페이지 오류 없음', False, e))
    page.goto(BASE, wait_until='networkidle')
    wait_ready(page)
    ensure_mode(page)
    if stepwise:
        goto_step(page, 1)

    def ban(n):
        for _ in range(n):
            clicked = page.evaluate("""() => { const b = [...document.querySelectorAll('#banMajor .mj[data-mj]')]
                .find(x => !x.disabled); if (!b) return false; b.click(); return true; }""")
            if not clicked:
                break
            page.wait_for_timeout(130)

    ban(6)
    st = page.evaluate("""() => ({ bans: document.querySelector('#banCount').textContent,
        step: document.body.dataset.step,
        active: [...document.querySelectorAll('#stepTabs button')].findIndex(b => b.classList.contains('active')) })""")
    print(f'  · {tag} 6밴 {st}')
    check(f'{tag} 초상화 원탭 6밴', st['bans'] == '6/6', st)
    check(f'{tag} 밴 6개 → ' + ('자동 2 · 픽' if stepwise else '단계 그대로'),
          st['step'] == ('2' if stepwise else '1'), st)
    if stepwise:
        check(f'{tag} 2 · 픽 탭이 활성', st['active'] == 1, st)
        check(f'{tag} 2단계 카드가 실제로 보임', page.evaluate(
            """getComputedStyle(document.querySelector('[data-step-panel="2"]')).display !== 'none'"""))

    # 다른 경로 — 5밴 뒤 109종 모달로 6번째를 채우는 경우
    page.evaluate("document.querySelector('#btnReset').click()")
    page.wait_for_timeout(220)
    ensure_mode(page)
    if stepwise:
        goto_step(page, 1)
    ban(5)
    mid = page.evaluate("({bans: document.querySelector('#banCount').textContent, step: document.body.dataset.step})")
    check(f'{tag} 5밴이면 아직 1단계', mid['bans'] == '5/6' and mid['step'] == '1', mid)
    page.evaluate("document.querySelector('#banMajor .mj-search').click()")
    page.wait_for_timeout(320)
    check(f'{tag} 밴 검색 타일 → 109종 모달', page.evaluate(
        "document.querySelectorAll('#brawlerGrid .b-item').length") == 109)
    page.evaluate("document.querySelector('#brawlerGrid .b-item').click()")
    page.wait_for_timeout(320)
    st2 = page.evaluate("""() => ({ bans: document.querySelector('#banCount').textContent,
        step: document.body.dataset.step,
        modal: document.querySelector('#modalBackdrop').classList.contains('open') })""")
    check(f'{tag} 모달로 6밴 → ' + ('자동 2 · 픽' if stepwise else '단계 그대로'),
          st2['bans'] == '6/6' and st2['step'] == ('2' if stepwise else '1') and not st2['modal'], st2)
    ctx.close()


def run_keyboard(browser, width, height, kb_height, tag):
    """키보드가 올라온 상황(보이는 영역만 줄어듦)에서 모달이 찌그러지지 않는가."""
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=True, has_touch=True, device_scale_factor=2)
    page = ctx.new_page()
    page.goto(BASE, wait_until='networkidle')
    wait_ready(page)
    ensure_mode(page)
    if page.evaluate("document.body.dataset.layout") != 'desktop':
        goto_step(page, 1)
    page.evaluate("document.querySelector('[data-act=\\\"add-ban\\\"]').click()")
    page.wait_for_timeout(250)

    card_before = page.evaluate("!!document.querySelector('#recList .rec-card')")
    page.evaluate("document.querySelector('#searchInput').focus()")
    page.wait_for_timeout(120)

    # ① 레이아웃 viewport 까지 줄어드는 키보드(interactive-widget=resizes-content)
    page.set_viewport_size({'width': width, 'height': kb_height})
    page.wait_for_timeout(350)
    st = page.evaluate(STATE)
    boxes = page.evaluate("""() => {
        const r = (s) => { const e = document.querySelector(s); if (!e) return null;
            const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom), Math.round(b.height)]; };
        return { vvh: Math.round(window.visualViewport ? window.visualViewport.height : innerHeight),
                 modal: r('.modal'), search: r('#searchInput'), grid: r('#brawlerGrid'), vh: innerHeight };
    }""")
    print(f'  · {tag} {width}x{height}→{kb_height}: vv={boxes["vvh"]} modal={boxes["modal"]} search={boxes["search"]} grid={boxes["grid"]}')
    check(f'{tag} 키보드 상태 감지(kb-open)', st['kb'], st['kb'])
    check(f'{tag} 키보드 위에서도 검색창이 화면 안', boxes['search'] and boxes['search'][0] >= -1
          and boxes['search'][1] <= boxes['vvh'] + 1, boxes['search'])
    check(f'{tag} 키보드 위에서도 결과 목록 높이 확보', boxes['grid'] and boxes['grid'][2] >= 80, boxes['grid'])
    check(f'{tag} 키보드 위에서도 목록 항목 있음',
          page.evaluate("document.querySelectorAll('#brawlerGrid button').length") > 0)
    check(f'{tag} 입력 포커스 유지', page.evaluate(
        "document.activeElement && document.activeElement.id") == 'searchInput',
        page.evaluate("(document.activeElement||{}).id"))

    # ② 입력 중에는 레이아웃(플로팅/모바일) 재판정·재렌더 금지
    page.set_viewport_size({'width': 900, 'height': kb_height})
    page.wait_for_timeout(300)
    st2 = page.evaluate(STATE)
    check(f'{tag} 입력 중 창이 커져도 포커스 유지', st2['active'] == 'searchInput', st2['active'])
    check(f'{tag} 입력 중에는 레이아웃을 다시 판정하지 않음', st2['layout'] == st['layout'],
          f'{st["layout"]} → {st2["layout"]}')
    page.set_viewport_size({'width': width, 'height': kb_height})
    page.wait_for_timeout(200)

    # ③ 검색어를 쳐도 검색창 노드가 살아 있어야 한다(키보드·IME 유지)
    alive = page.evaluate("""() => {
        const before = document.querySelector('#searchInput');
        before.__mark = 'x';
        before.dispatchEvent(new Event('input', {bubbles: true}));
        return document.querySelector('#searchInput').__mark === 'x';
    }""")
    page.keyboard.type('에드', delay=45)
    page.wait_for_timeout(400)
    check(f'{tag} 입력 후에도 검색창 노드 그대로', alive and page.evaluate(
        "document.querySelector('#searchInput').__mark === 'x'"))
    check(f'{tag} 입력 후에도 포커스 유지', page.evaluate("(document.activeElement||{}).id") == 'searchInput',
          page.evaluate("(document.activeElement||{}).id"))
    check(f'{tag} 검색 결과가 실제로 나옴',
          page.evaluate("document.querySelectorAll('#brawlerGrid button').length") >= 1,
          page.evaluate("document.querySelectorAll('#brawlerGrid button').length"))
    check(f'{tag} 재판정 전 카드가 살아 있었음', card_before)

    # ④ 극단적으로 낮은 높이(플로팅 240px)에서도 목록이 보이는가
    page.set_viewport_size({'width': width, 'height': min(kb_height, 240)})
    page.wait_for_timeout(300)
    h = page.evaluate("Math.round(document.querySelector('#brawlerGrid').getBoundingClientRect().height)")
    check(f'{tag} 극단적으로 낮은 높이에서도 목록 높이 > 40', h > 40, h)
    ctx.close()


def run_keyboard_sheet(browser, width, height, kb_height, tag):
    """'내 풀' 시트에서 태그를 칠 때 — 키보드가 올라와도 입력칸과 풀 목록이 보이나."""
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=True, has_touch=True, device_scale_factor=2)
    page = ctx.new_page()
    page.goto(BASE, wait_until='networkidle')
    wait_ready(page)
    layout = page.evaluate("document.body.dataset.layout")
    page.evaluate("document.querySelector('#fTag').click()" if layout == 'float'
                  else "document.querySelector('#btnPool').click()")
    page.wait_for_timeout(250)
    check(f'{tag} 태그 시트 열림', page.evaluate("document.body.classList.contains('pool-sheet')"))
    # 설정이 없으면 대문(히어로)이, 있으면 요약 바가 보인다.
    check(f'{tag} 시트: 대문(태그·QR) 또는 요약 바가 보임', page.evaluate(
        "!document.querySelector('#poolHero').classList.contains('hidden') || "
        "!document.querySelector('#poolSummary').classList.contains('hidden')"))
    check(f'{tag} 시트: 설정은 자동으로 펼치지 않음', page.evaluate(
        "document.querySelector('#poolPanel').style.display === 'none'"))
    check(f'{tag} 시트: 닫기 버튼 있음', page.evaluate(
        "getComputedStyle(document.querySelector('#btnPoolSheetClose')).display") != 'none')
    page.evaluate("document.querySelector('#tagInput').focus()")
    page.wait_for_timeout(120)
    page.set_viewport_size({'width': width, 'height': kb_height})
    page.wait_for_timeout(350)
    boxes = page.evaluate("""() => {
        const r = (s) => { const e = document.querySelector(s); if (!e) return null;
            const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom), Math.round(b.height)]; };
        return { vvh: Math.round(window.visualViewport ? window.visualViewport.height : innerHeight),
                 input: r('#tagInput'), grid: r('#poolGrid'), sheet: r('.pool-card') };
    }""")
    print(f'  · {tag} 태그시트 {width}x{kb_height}: vv={boxes["vvh"]} input={boxes["input"]} grid={boxes["grid"]} sheet={boxes["sheet"]}')
    check(f'{tag} 시트: 태그 입력칸이 보이는 영역 안', boxes['input'] and boxes['input'][0] >= -1
          and boxes['input'][1] <= boxes['vvh'] + 1, boxes['input'])
    check(f'{tag} 시트: 시트가 키보드 위로 넘치지 않음', boxes['sheet'] and boxes['sheet'][1] <= boxes['vvh'] + 1
          and page.evaluate("const c=document.querySelector('.pool-card'); c.scrollHeight >= c.clientHeight"),
          boxes['sheet'])
    check(f'{tag} 시트: 입력 포커스 유지', page.evaluate("(document.activeElement||{}).id") == 'tagInput')
    # ⚙ 설정을 누르면 그때 풀 편집(109종)·무료 만렙이 열린다.
    page.evaluate("document.querySelector('#btnPoolSettings').click()")
    page.wait_for_timeout(250)
    check(f'{tag} 시트: ⚙ 눌러야 설정이 열림', page.evaluate(
        "document.querySelector('#poolPanel').style.display === 'block'"))
    page.evaluate("const c=document.querySelector('.pool-card'); c.scrollTop = c.scrollHeight")
    page.wait_for_timeout(220)
    g = page.evaluate("(()=>{const b=document.querySelector('#poolGrid').getBoundingClientRect();return [Math.round(b.top),Math.round(b.bottom)];})()")
    check(f'{tag} 시트: 스크롤하면 11렙 목록이 보임',
          g[1] <= boxes['vvh'] + 1 and g[1] - max(g[0], 0) > 40, g)
    ctx.close()


def main():
    SHOTS.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=not os.environ.get('HEADED'))
        print('[세 단 — 한 화면에 들어오는가]')
        run_views(browser, '모바일 360', 360, 740, True, 'mobile', SHOTS / 'mobile-360x740.png')
        run_views(browser, '모바일 390', 390, 844, True, 'mobile', SHOTS / 'mobile-390x844.png')
        run_views(browser, '플로팅 280', 280, 450, True, 'float', SHOTS / 'float-280x450.png')
        run_views(browser, '플로팅 300', 300, 460, True, 'float', SHOTS / 'float-300x460.png')
        run_views(browser, '데스크톱', 1280, 900, False, 'desktop', SHOTS / 'desktop-1280x900.png')
        print('[버튼 탭 · 스크롤 튐]')
        run_layout(browser, '모바일', 360, 740, True, '', 'mobile')
        run_layout(browser, '플로팅', 300, 460, True, '', 'float')
        run_layout(browser, '초압축', 280, 450, True, '', 'float')
        run_layout(browser, '폰일반', 360, 740, True, '?compact=0', 'mobile')
        run_layout(browser, '데스크톱', 1280, 900, False, '', 'desktop')
        print('[소형 인라인 검색 · 검색 타일 모달]')
        run_inline(browser, '모바일', 390, 844, 'mobile')
        run_inline(browser, '초압축', 280, 450, 'float')
        run_inline(browser, '키보드 300×240', 300, 240, 'float')
        print('[밴 6칸 완료 → 2 · 픽 자동 전환]')
        run_ban_advance(browser, '모바일 390', 390, 844)
        run_ban_advance(browser, '플로팅 300', 300, 460)
        run_ban_advance(browser, '플로팅 280', 280, 450)
        run_ban_advance(browser, '데스크톱', 1280, 900, stepwise=False)
        print('[키보드]')
        run_keyboard(browser, 360, 740, 340, '모바일')
        run_keyboard(browser, 300, 460, 240, '플로팅')
        run_keyboard_sheet(browser, 360, 740, 340, '모바일')
        run_keyboard_sheet(browser, 300, 460, 240, '플로팅')
        print('[스크롤 — 사용자 입력으로 실제로 굴러가는가]')
        run_scroll(browser, '데스크톱', 1280, 900, '', mobile=False)
        print('[추천 카드 펼치기 · 1번 픽 즉시 추천]')
        run_tips(browser, '모바일 390', 390, 844)
        run_tips(browser, '플로팅 300', 300, 460)
        run_tips(browser, '플로팅 280', 280, 450)
        print('[활성 세그먼트 색]')
        run_active_colors(browser, '모바일 390', 390, 844)
        run_active_colors(browser, '플로팅 300', 300, 460)
        print('[? 버튼 안내]')
        run_help(browser, '모바일', 390, 844)
        run_help(browser, '초압축', 280, 450)
        run_help(browser, '데스크톱', 1280, 900, mobile=False)
        browser.close()

    print()
    if fails:
        print(f'실패 {len(fails)}건:', ', '.join(fails))
        sys.exit(1)
    print('ALL PASS — 모바일/플로팅/데스크톱/키보드 레이아웃 회귀 없음')


if __name__ == '__main__':
    main()
