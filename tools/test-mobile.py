#!/usr/bin/env python3
"""실기기 레이아웃 회귀 테스트 — 진짜 크로미움으로 모바일/플로팅/키보드 상황을 만든다.

jsdom(tools/test-web.mjs)은 scrollY·getBoundingClientRect 를 계산하지 못한다. 그래서
"버튼을 누르면 화면이 위로 튄다", "키보드가 올라오면 결과 목록이 찌그러진다" 같은
증상은 여기서만 잡힌다. 브라우저가 없으면 SKIP 으로 끝난다(푸시를 막지 않는다).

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
  compact: document.body.classList.contains('compact'),
  kb: document.body.classList.contains('kb-open'),
  step: document.body.dataset.step || '',
  active: (document.activeElement && (document.activeElement.id || document.activeElement.tagName)) || ''
})"""


def wait_ready(page):
    page.wait_for_function("document.querySelectorAll('#recList .rec-card').length > 0", timeout=25000)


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
    for step in (1, 2, 3):
        if mobile:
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


def run_layout(browser, tag, width, height, mobile, query=''):
    """한 화면 크기에서 '버튼을 누를 때마다 화면이 튀지 않는가'를 전수 확인."""
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=mobile, has_touch=mobile, device_scale_factor=2)
    page = ctx.new_page()
    page.on('pageerror', lambda e: check(f'{tag} 페이지 오류 없음', False, e))
    page.goto(BASE + query, wait_until='networkidle')
    wait_ready(page)
    st = page.evaluate(STATE)
    print(f'  · {tag} {width}x{height} compact={st["compact"]} docH={st["docH"]} vh={st["vh"]}')
    check(f'{tag} 가로 넘침 없음', st['docW'] <= st['vw'] + 1, f'docW {st["docW"]} vw {st["vw"]}')

    targets = [
        ('맵 버튼', '#mapGrid button:nth-child(2)', None),
        ('모드 탭', '#modeTabs button:nth-child(2)', None),
        ('밴 초상화', '#banMajor [data-mj]', None),
        ('밴 TOP3', '#banBox [data-qban]', None),
        ('픽 번호', '#slotSeg button[data-slot="3"]', 2),
        ('선픽/막픽', '#phaseSeg button:nth-child(2)', 2),
        ('아군 초상화', '#allyMajor [data-mj]', 2),
        ('픽 대상 전환', '#pickTargetSeg button[data-target="enemy"]', 2),
        ('추천 밴됨', '#recList [data-rec-ban]', 3),
    ]
    jumps = []
    for label, sel, step in targets:
        if step:
            goto_step(page, step)
        scroll_bottom(page)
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
    if st['compact']:
        page.evaluate("document.querySelector('#fTag').click()")
    else:
        page.evaluate("document.querySelector('#btnTagEdit') ? 0 : document.querySelector('#btnPoolEdit').click()")
    page.wait_for_timeout(200)
    page.evaluate("document.querySelector('#poolGrid').scrollTop = 420")
    page.wait_for_timeout(120)
    top0 = page.evaluate("document.querySelector('#poolGrid').scrollTop")
    if tap_at(page, '#poolGrid .pool-chip', mobile) and top0 > 0:
        page.wait_for_timeout(240)
        top1 = page.evaluate("document.querySelector('#poolGrid').scrollTop")
        check(f'{tag} 11렙 목록 스크롤 유지', abs(top1 - top0) <= 2, f'{top0} → {top1}')
    page.evaluate("document.querySelector('#poolGrid') && (document.querySelector('#poolGrid').scrollTop = 0)")

    # 모달: 열고, 정렬·역할 칩을 눌러도 페이지가 안 튐
    goto_step(page, 2) if st['compact'] else None
    page.evaluate("document.querySelector('[data-act=\"add-ban\"]').click()")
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


def run_keyboard(browser, width, height, kb_height, tag):
    """키보드가 올라온 상황(보이는 영역만 줄어듦 / 레이아웃까지 줄어듦)을 모두 재현."""
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=True, has_touch=True, device_scale_factor=2)
    page = ctx.new_page()
    page.goto(BASE, wait_until='networkidle')
    wait_ready(page)
    goto_step(page, 1)
    page.evaluate("document.querySelector('[data-act=\"add-ban\"]').click()")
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

    # ② 입력 중에는 레이아웃(플로팅 모드) 재판정·재렌더 금지
    node_before = page.evaluate("!!document.querySelector('#brawlerGrid button')")
    page.set_viewport_size({'width': 900, 'height': kb_height})
    page.wait_for_timeout(300)
    st2 = page.evaluate(STATE)
    check(f'{tag} 입력 중 창이 커져도 포커스 유지', st2['active'] == 'searchInput', st2['active'])
    check(f'{tag} 입력 중에는 플로팅 모드로 재판정하지 않음', st2['compact'] == st['compact'],
          f'{st["compact"]} → {st2["compact"]}')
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

    # ④ ②와 별개로 작은 높이(플로팅 240px)에서도 목록이 보이는가
    page.set_viewport_size({'width': width, 'height': min(kb_height, 240)})
    page.wait_for_timeout(300)
    h = page.evaluate("Math.round(document.querySelector('#brawlerGrid').getBoundingClientRect().height)")
    check(f'{tag} 극단적으로 낮은 높이에서도 목록 높이 > 40', h > 40, h)
    ctx.close()


def run_keyboard_sheet(browser, width, height, kb_height, tag):
    """플로팅 '태그' 시트에서 태그를 칠 때 — 키보드가 올라와도 입력칸과 풀 목록이 보이나."""
    ctx = browser.new_context(viewport={'width': width, 'height': height},
                              is_mobile=True, has_touch=True, device_scale_factor=2)
    page = ctx.new_page()
    page.goto(BASE, wait_until='networkidle')
    wait_ready(page)
    page.evaluate("document.querySelector('#fTag').click()")
    page.wait_for_timeout(250)
    check(f'{tag} 태그 시트 열림', page.evaluate("document.body.classList.contains('pool-sheet')"))
    # 설정이 없으면 대문(히어로)이, 있으면 요약 바가 보인다.
    check(f'{tag} 시트: 대문(태그·QR) 또는 요약 바가 보임', page.evaluate(
        "!document.querySelector('#poolHero').classList.contains('hidden') || "
        "!document.querySelector('#poolSummary').classList.contains('hidden')"))
    check(f'{tag} 시트: 설정은 자동으로 펼치지 않음', page.evaluate(
        "document.querySelector('#poolPanel').style.display === 'none'"))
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
    check(f'{tag} 시트: 스크롤하면 11렙 목록이 보임', g[1] <= boxes['vvh'] + 1 and g[0] >= 0, g)
    ctx.close()


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=not os.environ.get('HEADED'))
        print('[모바일 360×740]')
        run_layout(browser, '모바일', 360, 740, True)
        print('[플로팅 300×460]')
        run_layout(browser, '플로팅', 300, 460, True)
        print('[플로팅 280×450]')
        run_layout(browser, '초압축', 280, 450, True)
        print('[폰 일반뷰(compact=0)]')
        run_layout(browser, '폰일반', 360, 740, True, '?compact=0')
        print('[데스크톱 1080×800]')
        run_layout(browser, '데스크톱', 1080, 800, False)
        print('[키보드]')
        run_keyboard(browser, 360, 740, 340, '모바일')
        run_keyboard(browser, 300, 460, 240, '플로팅')
        run_keyboard_sheet(browser, 360, 740, 340, '모바일')
        run_keyboard_sheet(browser, 300, 460, 240, '플로팅')
        print('[스크롤 — 사용자 입력으로 실제로 굴러가는가]')
        run_scroll(browser, '일반', 360, 740, '?compact=0')
        run_scroll(browser, '플로팅', 300, 300)
        run_scroll(browser, '초압축', 280, 260)
        run_scroll(browser, '데스크톱', 1080, 800, '', mobile=False)
        print('[? 버튼 안내]')
        run_help(browser, '모바일', 360, 740)
        run_help(browser, '초압축', 280, 450)
        run_help(browser, '데스크톱', 1080, 800, mobile=False)
        browser.close()

    print()
    if fails:
        print(f'실패 {len(fails)}건:', ', '.join(fails))
        sys.exit(1)
    print('ALL PASS — 모바일/플로팅/키보드 레이아웃 회귀 없음')


if __name__ == '__main__':
    main()
