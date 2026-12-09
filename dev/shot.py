#!/usr/bin/env python3
"""로컬 index.html 을 여러 크기로 찍어 dev/shots/ 에 저장한다 (디자인 검토용)."""
import functools, http.server, pathlib, socketserver, sys, threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'dev' / 'shots'
OUT.mkdir(exist_ok=True)

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

srv = Server(('127.0.0.1', 0), functools.partial(Handler, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
PORT = srv.server_address[1]
BASE = f'http://127.0.0.1:{PORT}/index.html'

def ready(page):
    page.wait_for_function("document.querySelectorAll('#recList .rec-card').length > 0", timeout=25000)
    page.wait_for_timeout(400)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    shots = [
        ('desktop', 1280, 900, False, ''),
        ('desktop_full', 1280, 900, False, 'full'),
        ('phone', 390, 844, True, ''),
        ('float1', 300, 460, True, ''),
        ('float2', 300, 460, True, 'step2'),
        ('float3', 300, 460, True, 'step3'),
        ('tiny1', 280, 450, True, ''),
        ('tiny3', 280, 450, True, 'step3'),
        ('modal', 390, 844, True, 'modal'),
    ]
    for name, w, h, mobile, mode in shots:
        ctx = browser.new_context(viewport={'width': w, 'height': h}, is_mobile=mobile,
                                  has_touch=mobile, device_scale_factor=2)
        page = ctx.new_page()
        page.goto(BASE, wait_until='networkidle')
        ready(page)
        if mode == 'step2':
            page.evaluate("document.querySelector('#stepTabs button[data-step=\"2\"]').click()")
            page.wait_for_timeout(250)
        elif mode == 'step3':
            page.evaluate("document.querySelector('#stepTabs button[data-step=\"3\"]').click()")
            page.wait_for_timeout(250)
        elif mode == 'modal':
            page.evaluate("document.querySelector('[data-act=\"add-ban\"]').click()")
            page.wait_for_timeout(350)
        full = mode == 'full'
        page.screenshot(path=str(OUT / f'{name}.png'), full_page=full)
        print('saved', name, page.evaluate("document.documentElement.scrollHeight"))
        ctx.close()
    browser.close()
