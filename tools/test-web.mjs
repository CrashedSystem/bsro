// jsdom 통합 테스트 — 실제 index.html + app.js 를 그대로 띄워 화면·입력·태그 조회·플로팅 토글을 확인한다.
// 실행: node tools/test-web.mjs   (tools/package.json devDependencies: jsdom)
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const metaText = fs.readFileSync(path.join(ROOT, 'data/meta.json'), 'utf8');
const meta = JSON.parse(metaText);

// 공식 API 응답 흉내: Chuck(파워 11, 스타파워 2·가젯 1) / Shelly(파워 9)
const API_FIXTURE = {
  tag: '#TESTTAG', name: '테스트', brawlers: [
    { id: 16000073, name: 'CHUCK', power: 11, starPowers: [{ id: 1 }, { id: 2 }], gadgets: [{ id: 3 }] },
    { id: 16000000, name: 'SHELLY', power: 9, starPowers: [{ id: 1 }], gadgets: [] }
  ]
};

const dom = new JSDOM(html, {
  runScripts: 'outside-only',
  url: 'https://crashedsystem.github.io/bsro/',
  resources: undefined
});
const { window } = dom;
window.localStorage.clear();
window.__apiCalls = [];
window.fetch = async (url) => {
  const u = String(url);
  if (u.endsWith('data/meta.json')) return { ok: true, status: 200, text: async () => metaText };
  if (u.includes('/v1/players/')) {
    window.__apiCalls.push(u);
    if (u.includes('FAILTAG')) return { ok: false, status: 404, json: async () => ({ reason: 'notFound' }) };
    return { ok: true, status: 200, json: async () => API_FIXTURE };
  }
  return { ok: false, status: 404, text: async () => '' };
};
window.eval(fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8'));
window.eval(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
await new Promise(r => setTimeout(r, 400));

const $ = (s) => window.document.querySelector(s);
const $$ = (s) => [...window.document.querySelectorAll(s)];
const body = window.document.body;
const tick = () => new Promise(r => setTimeout(r, 30));
const fail = [];
const check = (name, cond, extra = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''));
  if (!cond) fail.push(name);
};

// ── 기본 화면 ───────────────────────────────────────────────────────────
check('modes rendered 6', $$('#modeTabs button').length === 6, String($$('#modeTabs button').length));
check('maps rendered 4 for gem', $$('#mapGrid button').length === 4, String($$('#mapGrid button').length));
check('map info has top4', /실측 상위 4픽/.test($('#mapInfoBar').textContent));
check('map info shows sample', /표본/.test($('#mapInfoBar').textContent));
check('data version shown', /데이터 \d{4}-/.test($('#dataVersion').textContent), $('#dataVersion').textContent);
check('status hidden', $('#loadStatus').style.display === 'none', $('#loadStatus').textContent);
check('3 recommendations', $$('#recList .rec-card').length === 3);
check('top1 has portrait', !!$('#recList .rec-card.top1 img.pt'));
check('trio box filled', $('#trioBox').textContent.includes('3인 조합'));
check('3 phase buttons', $$('#phaseSeg button').length === 3);
check('fact line has best pick', /최적 픽/.test($('#factLine').textContent), $('#factLine').textContent.slice(0, 60));
console.log('  recs:', $$('#recList .rec-name').map(e => e.textContent).join(', '));

// ── 공개 기본 상태: 미로그인 = 전체 109종 ───────────────────────────────
check('기본은 전체 109종(미로그인)', $$('#poolSeg button')[0].classList.contains('active') &&
  /전체 109종/.test($('#poolBadge').textContent) && /전체 만렙/.test($('#poolLine').textContent),
  $('#poolBadge').textContent);
check('개인 태그 흔적 없음(localStorage 기본값)', !JSON.stringify(window.localStorage).includes('TAG-REMOVED'));
check('api 기본 주소 = GitHub Pages → 공개 파이 주소',
  /indev\.asuscomm\.com\/bsro-api/.test($('#poolStatus').textContent), $('#poolStatus').textContent.slice(0, 80));

// ── 밴 TOP 3 ────────────────────────────────────────────────────────────
const banRows = $$('#banBox .ban-row');
check('밴 TOP 3 = 3행', banRows.length === 3, String(banRows.length));
check('밴 TOP 3 에 승률·픽률', banRows.every(r => /승률 \d+\.\d+% · 픽률 \d+\.\d+%/.test(r.textContent)),
  banRows[0] ? banRows[0].textContent.trim() : '');
const firstBanBtn = $('#banBox [data-qban]');
const firstBanId = firstBanBtn.dataset.qban;
firstBanBtn.onclick();
await tick();
check('원탭 밴 → 1/6', $('#banCount').textContent === '1/6', $('#banCount').textContent);
check('밴한 픽은 추천에서 제외', !$$('#recList .rec-name').map(e => e.textContent.replace('11렙', '').trim())
  .includes($('#banSlots .slot-chip').textContent.replace(' ✕', '').replace(/\s+/g, '')));
check('밴 TOP 3 에서 밴한 픽 제거', $$('#banBox [data-qban]').every(b => b.dataset.qban !== firstBanId));

// ── 픽 순서 3단 ─────────────────────────────────────────────────────────
$$('#phaseSeg button')[2].onclick();
await tick();
check('막픽 토글 → 문맥 표시', /막픽 5~6픽 기준/.test($('#recContext').textContent), $('#recContext').textContent);
check('막픽 저장', window.localStorage.getItem('bsro_phase_v2') === 'late');
$$('#phaseSeg button')[0].onclick();
await tick();

// ── 11렙 풀: 수동 편집 ───────────────────────────────────────────────────
$('#btnPoolEdit').onclick();
check('풀 패널 열림', $('#poolPanel').style.display === 'block');
check('풀 칩 109개', $$('#poolGrid [data-pool-id]').length === 109, String($$('#poolGrid [data-pool-id]').length));
// 밴하지 않은 브롤러 하나를 풀에 넣는다
const chipId = $$('#recList .rec-name').length ? $$('#poolGrid [data-pool-id]')
  .find(b => b.dataset.poolId === 'Surge') : null;
chipId.onclick();
await tick();
check('수동 편집 → 내 11렙 모드', $$('#poolSeg button')[1].classList.contains('active'));
check('풀 1종 표시', /11렙 1종/.test($('#poolBadge').textContent), $('#poolBadge').textContent);
check('추천 문맥에 내 11렙', /내 11렙 1종/.test($('#recContext').textContent), $('#recContext').textContent);
check('추천은 풀 안에서만', $$('#recList .rec-name').every(n => n.textContent.includes('서지')),
  $$('#recList .rec-name').map(n => n.textContent).join(','));
check('실측 팩트 한 줄', /11렙 풀에선 이게 최선/.test($('#factLine').textContent), $('#factLine').textContent.slice(0, 80));

// ── 11렙 풀: 태그 조회 ──────────────────────────────────────────────────
const tagInput = $('#tagInput');
tagInput.value = 'TESTTAG';
tagInput.oninput({ target: tagInput });
$('#btnLoadTag').onclick();
await tick();
await tick();
check('태그 API 호출 경로', window.__apiCalls.some(u => u.endsWith('/v1/players/%23TESTTAG')), window.__apiCalls.join(','));
check('태그 성공 상태', /반영 완료/.test($('#poolStatus').textContent) && $('#poolStatus').className.includes('ok'),
  $('#poolStatus').textContent.slice(0, 60));
check('파워 11만 남김(1종)', /11렙 1종/.test($('#poolBadge').textContent), $('#poolBadge').textContent);
check('보유 스타파워/가젯 표시', /내 보유<\/b> 스타파워 2\/2 · 가젯 1\/2/.test($('#recList').innerHTML));
check('태그 저장(localStorage)', window.localStorage.getItem('bsro_tag_v2') === 'TESTTAG');

// 태그 실패 → 안내만, 기존 풀 유지
tagInput.value = 'FAILTAG';
tagInput.oninput({ target: tagInput });
$('#btnLoadTag').onclick();
await tick();
await tick();
check('태그 실패 안내', /조회 실패/.test($('#poolStatus').textContent), $('#poolStatus').textContent.slice(0, 60));
check('실패해도 풀 유지', /11렙 1종/.test($('#poolBadge').textContent), $('#poolBadge').textContent);

// ── 플로팅(초컴팩트) 토글 ───────────────────────────────────────────────
$('#btnCompact').onclick();
check('플로팅 모드 켜짐', body.classList.contains('compact'));
check('플로팅 상태 저장', window.localStorage.getItem('bsro_compact_v2') === '1');
$('#btnCompact').onclick();
check('플로팅 모드 꺼짐', !body.classList.contains('compact'));

// ── PWA ─────────────────────────────────────────────────────────────────
check('manifest 링크(상대 경로)', [...window.document.querySelectorAll('link')]
  .some(l => l.rel === 'manifest' && l.getAttribute('href') === 'manifest.webmanifest'));
check('theme-color 메타', [...window.document.querySelectorAll('meta')]
  .some(m => m.name === 'theme-color' && m.content === '#0f131a'));

// ── 밴픽 입력 (모달) ─────────────────────────────────────────────────────
$$('#enemySlots [data-act="add-enemy"]')[0].onclick();
await tick();
check('모달 열림', $('#modalBackdrop').classList.contains('open'));
check('모달 그리드 109', $$('#brawlerGrid .b-item').length === 109, String($$('#brawlerGrid .b-item').length));
check('모달 초상화 109', $$('#brawlerGrid .b-item img.pt').length === 109);
const firstEnemy = $('#brawlerGrid .b-item');
firstEnemy.onclick();
await tick();
check('상대 1명 추가', $('#enemyCount').textContent === '1/3', $('#enemyCount').textContent);
check('추천 문맥에 상대 반영', /상대 1명 반영/.test($('#recContext').textContent), $('#recContext').textContent);

$('#searchInput').oninput({ target: { value: '에드거' } });
await tick();
check('한글 이름 검색', $$('#brawlerGrid .b-item').length >= 1 && $$('#brawlerGrid .b-name').some(e => e.textContent.includes('에드거')));
$('#searchInput').oninput({ target: { value: '' } });
$('#btnCloseModal').onclick();

// ── 새 판 초기화 ────────────────────────────────────────────────────────
$('#btnReset').onclick();
await tick();
check('초기화 → 밴/상대 0', $('#banCount').textContent === '0/6' && $('#enemyCount').textContent === '0/3');

// ── 데이터에 개인정보 없음 ──────────────────────────────────────────────
const sources = ['index.html', 'app.js', 'engine.js', 'sw.js', 'manifest.webmanifest', 'README.md']
  .map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
check('소스에 개인 태그/닉네임 없음', !/TAG-REMOVED/i.test(sources) && !sources.includes('NICK-REMOVED'));

console.log(fail.length ? `\n실패 ${fail.length}건: ${fail.join(' / ')}` : '\nALL PASS');
process.exit(fail.length ? 1 : 0);
