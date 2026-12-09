#!/usr/bin/env python3
"""dev/hig.css + dev/hig-body.html 을 index.html 에 합친다 (재생성용)."""
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
src = (ROOT / 'index.html').read_text()
css = (ROOT / 'dev/hig.css').read_text()
body = (ROOT / 'dev/hig-body.html').read_text()

head_end = src.index('<style>') + len('<style>')
head = src[:head_end]
new = head + '\n' + css + '</style>\n</head>\n' + body
(ROOT / 'index.html').write_text(new)
print('index.html lines:', new.count('\n') + 1)
