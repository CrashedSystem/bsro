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
// jsdom 은 레이아웃이 없어 scrollTo/scrollIntoView 가 "Not implemented" 만 찍는다.
// 진짜 스크롤 검사는 tools/test-mobile.py(크로미움) 가 하고, 여기서는 호출만 막아 둔다.
window.scrollTo = () => {};
window.Element.prototype.scrollIntoView = () => {};
window.__apiCalls = [];
window.fetch = async (url) => {
  const u = String(url);
  if (u.endsWith('data/meta.json')) return { ok: true, status: 200, text: async () => metaText };
  if (u.endsWith('data/curated-ko.json')) return { ok: true, status: 200,
    json: async () => JSON.parse(fs.readFileSync(path.join(ROOT, 'data/curated-ko.json'), 'utf8')) };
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
// 플로팅 2단계 '상대 넣기'로 전환(모달 없이 그리드가 상대 팀에 꽂히게)
const page_set_enemy = () => { const b = $('#pickTargetSeg button[data-target="enemy"]'); if (b) b.onclick(); };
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
check('50% 이상 픽에는 어거지 배지 없음', $$('#recList .underdog').length === 0,
  $$('#recList .rec-name').map(e => e.textContent).join(','));
check('top1 has portrait', !!$('#recList .rec-card.top1 img.pt'));
check('trio box filled', $('#trioBox').textContent.includes('3인 조합'));
check('3 phase buttons', $$('#phaseSeg button').length === 3);
check('fact line has best pick', /최적 픽/.test($('#factLine').textContent), $('#factLine').textContent.slice(0, 60));

// ── 첫 방문 상태: 내 풀 대문 · 모드 6개 선택기 · 설정은 접힘 ──────────
check('상단 유틸은 아이콘 보조 바', $$('.head-actions .ico-btn').length >= 3 &&
  $$('.head-actions .ico-btn .ico').length >= 3);
check('첫 방문은 내 풀 대문', !$('#poolHero').classList.contains('hidden') &&
  $('#poolSummary').classList.contains('hidden'));
check('대문에 QR·태그 입력', !!$('#poolHero #qrFile') && !!$('#poolHero #tagInput') && !!$('#poolHero #btnLoadTag'));
check('설정은 기본으로 접혀 있음', $('#poolPanel').style.display === 'none');
check('모드 6개 큰 카드(룰 설명 포함)', $$('#modeTabs button.mode-pill').length === 6 &&
  $$('#modeTabs .mp-rule').length === 6);
check('첫 방문은 모드 선택기(모드 카드 보임)', !$('#modeTabs').hidden && $('#modeBanner').hidden);

console.log('  recs:', $$('#recList .rec-name').map(e => e.textContent).join(', '));

// ── 지형 특성(맵 태그 기반 이유) ────────────────────────────────────────
check('맵 지형 한 줄(부쉬·중근거리)', !!$('#mapInfoBar .mi-terrain') && /부쉬 밀집/.test($('#mapInfoBar').textContent),
  $('#mapInfoBar').textContent.replace(/\s+/g, ' ').slice(0, 90));
check('맵 핵심 전략은 크게, 출처·표본은 작게', !!$('#mapInfoBar .mi-strategy') && !!$('#mapInfoBar .mi-meta') &&
  /실측 상위 4픽/.test($('#mapInfoBar .mi-meta').textContent));
check('추천 이유에 지형 가점 근거', [...$$('#recList .reason-pill')].some(e => /^✓ 지형 /.test(e.textContent)),
  [...$$('#recList .reason-pill')].map(e => e.textContent).join(' / '));

// ── 역할군 · 검색 별칭 (2026-12-10) ──────────────────────────────────────
// 사용자 지적: 화면에 '탱크·마크스맨·아틸러리'가 남아 있었다 — 브롤스타즈 한국어 공식 표기는
// 탱커·저격수·투척수다. 데이터(mata.json)에서 끝까지 고쳤는지 본다.
check('역할군 = 공식 표기(탱커·저격수·투척수)',
  ['전체', '탱커', '저격수', '투척수', '대미지 딜러', '어쌔신', '서포터', '컨트롤러'].every(r => meta.roles.includes(r)) &&
  !['탱크', '마크스맨', '아틸러리'].some(r => meta.roles.includes(r)), meta.roles.join(','));
check('브롤러 role 값에도 옛 표기 없음',
  meta.brawlers.every(b => !['탱크', '마크스맨', '아틸러리'].includes(b.role)) &&
  meta.brawlers.every(b => meta.roles.includes(b.role)),
  [...new Set(meta.brawlers.map(b => b.role))].join(','));
const frogs = meta.brawlers.find(b => b.id === 'Thunder Frogs');
check('선더 프로그 역할군 = 투척수', frogs && frogs.role === '투척수', frogs && frogs.role);

// ── 메이저 메타 원탭 그리드 ─────────────────────────────────────────────
const mjBan = $$('#banMajor .mj');
check('밴 메이저 그리드 18종', mjBan.length === 18, String(mjBan.length));
check('메이저 그리드 = 픽률×승률 상위(1위 서지)', mjBan[0] && mjBan[0].dataset.mj === 'Surge', mjBan[0] && mjBan[0].dataset.mj);
check('메이저 그리드에 초상화·승률', !!mjBan[0] && !!mjBan[0].querySelector('img.pt') && /\d+%/.test(mjBan[0].textContent));
check('하위 픽은 그리드에 없음(릴리 41위)', !mjBan.some(b => b.dataset.mj === 'Lily'));
check('아군/상대 그리드도 존재', $$('#allyMajor .mj').length === 18 && $$('#enemyMajor .mj').length === 18);

// ── 공개 기본 상태: 미로그인 = 전체 109종 ───────────────────────────────
check('기본은 전체 109종(미로그인)', $$('#poolSeg button')[0].classList.contains('active') &&
  /전체 109종/.test($('#poolBadge').textContent) && /전체 만렙/.test($('#poolLine').textContent),
  $('#poolBadge').textContent);
check('개인 태그 흔적 없음(localStorage 기본값)', !/\b[0289PYLQGRJCUV]{8,12}\b/.test(JSON.stringify(window.localStorage)));
// 서버(프록시) 주소는 기본 화면에 드러내지 않는다 — 접이식 고급 설정 안에서만 확인한다.
check('기본 화면 안내문에 프록시 주소 없음',
  !/asuscomm|https?:\/\//.test($('#poolStatus').textContent + $('#poolStatus2').textContent),
  $('#poolStatus').textContent.slice(0, 80));
check('대문 안내는 "태그나 QR 스샷 → 11레벨" 한 줄',
  /QR 스샷/.test($('#poolHero .hero-sub').textContent) && /11레벨/.test($('#poolHero .hero-sub').textContent),
  $('#poolHero .hero-sub').textContent.slice(0, 60));
check('API 주소는 접이식(고급 설정) 안에만 — 기본은 접힘',
  !!$('#apiAdvHero') && !!$('#apiAdvPanel') && $('#apiAdvPanel').open === false &&
  /indev\.asuscomm\.com\/bsro-api/.test($('#apiBaseNow2').textContent),
  $('#apiBaseNow2') && $('#apiBaseNow2').textContent);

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

// ── 어거지 추천 배지(맵 실측 50% 미만) ──────────────────────────────────
// 이 맵(이중 곡선)에서 그리프 48.7% — 50% 미만이라 배지가 붙어야 한다.
const griffChip = $$('#poolGrid [data-pool-id]').find(b => b.dataset.poolId === 'Griff');
griffChip.onclick();
await tick();
check('어거지 추천 배지(맵 승률 48.7%)', /어거지 추천 \(맵 승률 48\.7%\)/.test($('#recList').textContent),
  ($('#recList .underdog') || {}).textContent || '배지 없음');
check('어거지 이유에 차선책 문구', /내 11렙 풀 안에서 어쩔 수 없이 고른 차선책/.test($('#recList').textContent));
check('팩트 한 줄도 50% 미만 경고', /맵 실측 50% 미만/.test($('#factLine').textContent), $('#factLine').textContent.slice(0, 90));
check('어거지 카드에 data-rec-wr 기록', [...$$('#recList .rec-card')].every(c => +c.dataset.recWr < 50));

// ── 플로팅(초컴팩트) 토글 ───────────────────────────────────────────────
$('#btnCompact').onclick();
check('플로팅 모드 켜짐', body.classList.contains('compact'));
check('플로팅 상태 저장', window.localStorage.getItem('bsro_compact_v2') === '1');
$('#btnCompact').onclick();
check('플로팅 모드 꺼짐', !body.classList.contains('compact'));

// ── 소형 인라인 검색 — 큰 모달 없이 검색창 아래 목록 ─────────────────
$('#btnCompact').onclick();   // 플로팅
await tick();
check('플로팅: 검색 입력칸·인라인 컨테이너', !!$('#floatSearch') && !!$('#floatSearchResults'));
page_set_enemy();             // 상대 팀에 넣기
await tick();
const finp = $('#floatSearch');
const enemyBefore = $('#enemyCount').textContent;
finp.value = '에드';
finp.oninput();
await tick();
check('인라인 결과가 뜸', $('#floatSearchResults').hidden === false && $$('#floatSearchResults .ih').length >= 1,
  String($$('#floatSearchResults .ih').length));
check('인라인 검색은 큰 모달을 열지 않음', !$('#modalBackdrop').classList.contains('open'));
check('인라인 결과 = 에드거', $$('#floatSearchResults .ih-n').some(e => e.textContent.includes('에드거')),
  $$('#floatSearchResults .ih-n').map(e => e.textContent).join(','));
check('인라인 결과에 초상화·역할/승률', !!$('#floatSearchResults .ih img.pt') &&
  /\d+\.\d+%/.test($('#floatSearchResults .ih .ih-m').textContent), $('#floatSearchResults .ih .ih-m').textContent);
const hitBtn = $$('#floatSearchResults .ih:not([disabled])')[0];
const hitName = hitBtn.querySelector('.ih-n').textContent;
hitBtn.onclick();
await tick();
check('인라인 항목 탭 → 상대 슬롯에 추가', $('#enemyCount').textContent !== enemyBefore &&
  $('#enemySlots').textContent.includes(hitName), $('#enemyCount').textContent + ' ' + hitName);
check('추가 뒤 검색어·목록이 닫힘', finp.value === '' && $('#floatSearchResults').hidden === true);
// 이미 픽한 브롤러는 다시 찾으면 디밍/비활성
finp.value = hitName;
finp.oninput();
await tick();
check('이미 픽한 브롤러는 디밍', $$('#floatSearchResults .ih.off').length === 1 &&
  $$('#floatSearchResults .ih.off')[0].disabled === true, String($$('#floatSearchResults .ih.off').length));
finp.value = '';
finp.oninput();
await tick();
check('검색어 비우면 목록 닫힘', $('#floatSearchResults').hidden === true);
// ── 검색 타일 = 109종 모달(초상화 · 역할군 필터 · 정렬) ─────────────
// 사용자 지적: 아군/상대 검색 타일까지 인라인 검색창으로 바뀌면서 109종을 초상화로 돌아보는
// 경로가 사라졌다. 이제 타이핑은 인라인 그대로이고, **검색 타일을 누르면** 모든 팀에서 모달이 뜬다.
check('검색 타일 클릭 전 모달 닫힘', !$('#modalBackdrop').classList.contains('open'));
$('#allyMajor .mj-search').onclick();
await tick();
check('아군 검색 타일 → 109종 모달', $('#modalBackdrop').classList.contains('open') &&
  /아군/.test($('#modalTitle').textContent) && $$('#brawlerGrid .b-item').length === 109,
  $('#modalTitle').textContent + ' / ' + $$('#brawlerGrid .b-item').length);
check('모달에 역할군 필터(공식 표기)',
  ['탱커', '저격수', '투척수'].every(r => $$('#roleFilters button').some(b => b.dataset.role === r)),
  $$('#roleFilters button').map(b => b.textContent).join(','));
check('모달에 초상화 109 · 정렬 세그 3개', $$('#brawlerGrid .b-item img.pt').length === 109 &&
  $$('#sortSeg button').length === 3, $$('#sortSeg button').length);
check('검색 타일은 인라인 목록을 열지 않음', $('#floatSearchResults').hidden === true);
// 역할군 필터 = 투척수(선더 프로그 포함)
const arti = meta.brawlers.filter(b => b.role === '투척수').map(b => b.ko).sort();
$('#roleFilters button[data-role="투척수"]').onclick();
await tick();
check('투척수 필터 = 9종 · 선더 프로그 포함',
  $$('#brawlerGrid .b-item').length === arti.length && arti.includes('선더 프로그') &&
  $$('#brawlerGrid .b-name').map(e => e.textContent).sort().join(',') === arti.join(','),
  $$('#brawlerGrid .b-name').map(e => e.textContent).join(','));
// 검색 별칭 — 썬더로 처도 선더 프로그가 나온다(발음 차이)
$('#searchInput').oninput({ target: { value: '썬더' } });
await tick();
check('모달 검색 "썬더" → 선더 프로그', $$('#brawlerGrid .b-name').some(e => e.textContent === '선더 프로그'),
  $$('#brawlerGrid .b-name').map(e => e.textContent).join(','));
$('#searchInput').oninput({ target: { value: '' } });
await tick();
$('#btnCloseModal').onclick();
await tick();
check('모달 닫힘', !$('#modalBackdrop').classList.contains('open'));
$('#enemyMajor .mj-search').onclick();
await tick();
check('상대 검색 타일 → 같은 109종 모달', $('#modalBackdrop').classList.contains('open') &&
  /상대/.test($('#modalTitle').textContent) && $$('#brawlerGrid .b-item').length === 109,
  $('#modalTitle').textContent);
$('#btnCloseModal').onclick();
await tick();
$('#banMajor .mj-search').onclick();
await tick();
check('밴 검색 타일 → 109종 모달', $('#modalBackdrop').classList.contains('open') &&
  /밴/.test($('#modalTitle').textContent), $('#modalTitle').textContent);
$('#btnCloseModal').onclick();
await tick();
check('알파벳 입력도 인라인 결과', (() => { finp.value = 'edg'; finp.oninput(); return !$('#floatSearchResults').hidden &&
  $$('#floatSearchResults .ih-n').some(e => e.textContent.includes('에드거')); })(),
  $$('#floatSearchResults .ih-n').map(e => e.textContent).join(','));
// 검색 별칭은 소형 인라인 목록에서도 같다 — 썬더 / 선더 어느 쪽이든 선더 프로그
finp.value = '썬더';
finp.oninput();
await tick();
check('인라인 검색 "썬더" → 선더 프로그', !$('#floatSearchResults').hidden &&
  $$('#floatSearchResults .ih-n').some(e => e.textContent.includes('선더 프로그')),
  $$('#floatSearchResults .ih-n').map(e => e.textContent).join(','));
check('인라인 검색은 여전히 모달을 열지 않음', !$('#modalBackdrop').classList.contains('open'));
// Enter = 지금 팀 슬롯에 첫 결과 — 아군으로 바꿔서 확인한다(대상은 자동 차례가 정한다)
const allyTargetBtn = $('#pickTargetSeg button[data-target="ally"]');
if (allyTargetBtn) allyTargetBtn.onclick();
await tick();
finp.value = '그리';
finp.oninput();
await tick();
finp.onkeydown({ key: 'Enter', preventDefault() {} });
await tick();
check('Enter → 첫 결과가 픽된다', $('#allyCount').textContent === '1/2' && finp.value === '',
  $('#allyCount').textContent);
if (window.document.activeElement && window.document.activeElement.blur) window.document.activeElement.blur();
await tick();
$('#btnCompact').onclick();
await tick();
check('인라인 검색 뒤 플로팅 끔', !body.classList.contains('compact'), String(body.classList.contains('compact')));
$('#btnReset').onclick();
await tick();

// ── PWA ─────────────────────────────────────────────────────────────────
check('manifest 링크(상대 경로)', [...window.document.querySelectorAll('link')]
  .some(l => l.rel === 'manifest' && l.getAttribute('href') === 'manifest.webmanifest'));
check('theme-color 메타', [...window.document.querySelectorAll('meta')]
  .some(m => m.name === 'theme-color' && m.content === '#000000'));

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

// ── 새 판 = 모드·맵까지 초기 상태로 ──────────────────────────────────
// (사용자 지시: 밴·픽·슬롯·차례뿐 아니라 모드·맵 선택도 초기 화면으로)
$$('#modeTabs button')[3].onclick();   // 브롤 볼
await tick();
$$('#mapGrid button')[1].onclick();    // 그 모드의 두 번째 맵
await tick();
check('모드·맵을 골라 둔 상태', body.dataset.mode === 'ball' && !!window.localStorage.getItem('bsro_map_v2'),
  body.dataset.mode + ' / ' + window.localStorage.getItem('bsro_map_v2'));
$('#banMajor [data-mj]').onclick();
await tick();
$$('#slotSeg button')[3].onclick();
await tick();
check('초기화 전 밴·픽번호 있음', $('#banCount').textContent === '1/6' &&
  $$('#slotSeg button').some(b => b.classList.contains('active')));
$('#btnReset').onclick();
await tick();
check('새 판 → 모드 6개 선택 화면 복귀', !$('#modeTabs').hidden && $('#modeBanner').hidden);
check('새 판 → 모드 기본(젬 그랩)', body.dataset.mode === 'gem', body.dataset.mode);
check('새 판 → 맵 기억도 지움', !window.localStorage.getItem('bsro_map_v2'));
check('새 판 → 밴·픽·픽번호 모두 초기화', $('#banCount').textContent === '0/6' &&
  $('#allyCount').textContent === '0/2' && $('#enemyCount').textContent === '0/3' &&
  !$$('#slotSeg button').some(b => b.classList.contains('active')), $('#banCount').textContent);
check('새 판 → 1단계로', body.dataset.step === '1', body.dataset.step);
check('새 판 → 차례도 처음(아군 1번째)', /아군 1번째/.test($('#turnLine').textContent), $('#turnLine').textContent);
$$('#modeTabs button')[0].onclick();   // 젬 그랩으로 다시 골라 둔다
await tick();

// ── 플로팅 카드 스텝(◀ / ▶) ──────────────────────────────────────────────
$$('#poolSeg button')[0].onclick();   // 전체 109종으로 돌려 추천 3종 기준으로
await tick();
$('#btnCompact').onclick();
check('플로팅: 스텝 탭 3개', $$('#stepTabs button').length === 3, String($$('#stepTabs button').length));
check('플로팅: 1단계로 시작', body.dataset.step === '1' && $$('#stepTabs button')[0].classList.contains('active'), body.dataset.step);
check('플로팅: 1단계 ◀ 비활성', $('#stepPrev').disabled === true);
$('#stepNext').onclick();
check('▶ → 2단계', body.dataset.step === '2' && $$('#stepTabs button')[1].classList.contains('active'), body.dataset.step);
$('#stepNext').onclick();
check('▶ → 3단계(▶ 비활성)', body.dataset.step === '3' && $('#stepNext').disabled === true, body.dataset.step);
$('#stepPrev').onclick();
check('◀ → 2단계 복귀', body.dataset.step === '2', body.dataset.step);
$$('#stepTabs button')[2].onclick();
check('스텝 탭으로 3단계', body.dataset.step === '3', body.dataset.step);
check('3단계 카드에 추천 3종', $$('#recList .rec-card').length === 3);

// 1단계에서 초상화 원탭만으로 6밴 완료 → 자동 2단계
$$('#stepTabs button')[0].onclick();
for (let i = 0; i < 6; i++) {
  const tile = $$('#banMajor .mj').find(b => !b.disabled);
  if (!tile) break;
  tile.onclick();
  await tick();
}
check('원탭만으로 6밴(검색창 없음)', $('#banCount').textContent === '6/6', $('#banCount').textContent);
check('원탭 밴은 모달을 열지 않음', !$('#modalBackdrop').classList.contains('open'));
check('밴 6개 → 자동 2단계', body.dataset.step === '2', body.dataset.step);
check('밴한 픽은 그리드에서 디밍', $$('#banMajor .mj.used').length === 6, String($$('#banMajor .mj.used').length));
$$('#stepTabs button')[1].onclick();
const allyTile = $$('#allyMajor .mj').find(b => !b.disabled);
allyTile.onclick();
await tick();
check('원탭 아군 픽 1명', $('#allyCount').textContent === '1/2', $('#allyCount').textContent);
const enemyTile = $$('#enemyMajor .mj').find(b => !b.disabled);
enemyTile.onclick();
await tick();
check('원탭 상대 픽 1명', $('#enemyCount').textContent === '1/3', $('#enemyCount').textContent);
check('스텝 카드 3개 존재', $$('[data-step-panel]').length === 4, String($$('[data-step-panel]').length));
$('#btnCompact').onclick();
check('플로팅 끄면 넓은 화면 전체 뷰', !body.classList.contains('compact') && window.localStorage.getItem('bsro_compact_v2') === '0');

// ── 메이저 밴 즉각 대응: 밴된 픽은 빼고 다음 순위로 3줄 유지 ──────────────
$('#btnReset').onclick();
await tick();
const bannedSeq = [];
for (let i = 0; i < 5; i++) {
  const btn = $('#banBox .ban-row [data-qban]');
  if (!btn) break;
  bannedSeq.push(btn.dataset.qban);
  btn.onclick();
  await tick();
  const rows = $$('#banBox .ban-row');
  check(`밴 ${i + 1}개 → 추천 밴 3줄 유지`, rows.length === 3, String(rows.length));
  check(`밴 ${i + 1}개 → 밴한 픽은 추천 밴에서 제외`,
    rows.every(r => !bannedSeq.includes(r.querySelector('[data-qban]').dataset.qban)),
    rows.map(r => r.querySelector('.bn').textContent).join(','));
}
check('밴 5개 뒤에도 서로 다른 3픽을 계속 보여 줌', new Set(bannedSeq).size === 5 && $$('#banBox .ban-row').length === 3);

// ── 실제 스네이크 드래프트(1-2-2-1) 연동 ───────────────────────────────
$('#btnReset').onclick();
await tick();
check('내 픽 번호 6칸', $$('#slotSeg button').length === 6, String($$('#slotSeg button').length));
$$('#slotSeg button')[3].onclick();   // 4번 픽 = 선공팀 2번째
await tick();
check('4번 픽 → 일반(중반) 가중치 자동', $$('#phaseSeg button')[1].classList.contains('active'), $('#slotHint').textContent);
check('4번 픽 힌트(선공팀 2번째·아군 1·상대 2)',
  /4번 픽/.test($('#slotHint').textContent) && /선공팀 2번째/.test($('#slotHint').textContent) && /아군 1·상대 2/.test($('#slotHint').textContent),
  $('#slotHint').textContent);
check('슬롯 라벨에 기대 인원', $('#allyExpect').textContent === '기대 1' && $('#enemyExpect').textContent === '기대 2',
  $('#allyExpect').textContent + ' / ' + $('#enemyExpect').textContent);
check('추천 문맥에 픽 번호·가중치', /내 4번 픽/.test($('#recContext').textContent) && /일반 3~4픽 기준/.test($('#recContext').textContent),
  $('#recContext').textContent);
$$('#slotSeg button')[5].onclick();   // 6번 픽 = 후공팀 3번째
await tick();
check('6번 픽 → 막픽 가중치 자동', $$('#phaseSeg button')[2].classList.contains('active'), $('#slotHint').textContent);
check('6번 픽 힌트(후공팀 3번째·아군 2·상대 3)',
  /후공팀 3번째/.test($('#slotHint').textContent) && /아군 2·상대 3/.test($('#slotHint').textContent), $('#slotHint').textContent);
$$('#phaseSeg button')[0].onclick();   // 수동 선픽
await tick();
check('수동 선픽 클릭도 호환 — 연동만 해제',
  !$$('#slotSeg button').some(b => b.classList.contains('active')) &&
  /내 픽 번호를 고르면/.test($('#slotHint').textContent) &&
  $$('#phaseSeg button')[0].classList.contains('active'));

// ── 스네이크 자동 차례 — 선공/후공 판별 + 아군/상대 자동 전환 큐 ────────
const targetActive = () => ($('#pickTargetSeg .active') || {}).dataset;
// 이미 켜져 있으면 다시 누르면 꺼지므로, 원하는 번호가 아닐 때만 누른다
const selectSlot = (n) => {
  const b = $$('#slotSeg button')[n - 1];
  if (!b.classList.contains('active')) b.onclick();
};
$('#btnReset').onclick();
await tick();
selectSlot(4);                        // 4번 = 우리 팀(선공) 2번째 픽
await tick();
check('4번 픽 = 우리 팀 선픽 (선공)', /우리 팀 선픽 \(선공\)/.test($('#slotHint').textContent + $('#turnLine').textContent),
  $('#turnLine').textContent);
check('4번 시작 = 아군 1번째 차례', /아군 1번째/.test($('#turnLine').textContent), $('#turnLine').textContent);
check('4번 시작 자동 대상 = 아군', (targetActive() || {}).target === 'ally', JSON.stringify(targetActive()));
$('#allyMajor [data-mj]').onclick();
await tick();
check('아군 1명 뒤 = 상대 1번째 차례(자동 전환)', /상대 1번째/.test($('#turnLine').textContent),
  $('#turnLine').textContent);
check('아군 1명 뒤 자동 대상 = 상대', (targetActive() || {}).target === 'enemy' &&
  $('.picks-card').dataset.target === 'enemy', JSON.stringify(targetActive()));
$$('#enemyMajor [data-mj]')[1].onclick();   // 방금 쓴 1순위는 disabled — 2번째로
await tick();
check('상대 1명 뒤 = 상대 2번째 차례', /상대 2번째/.test($('#turnLine').textContent), $('#turnLine').textContent);
$$('#enemyMajor [data-mj]')[2].onclick();
await tick();
check('선공→후공→후공이 끝나면 내 픽 차례', /지금 내 4번 픽 차례/.test($('#turnLine').textContent),
  $('#turnLine').textContent);
// 수동 토글은 그 턴만 덮어쓰고, 다음 픽부터 자동으로 돌아간다
$('#btnReset').onclick();
await tick();
selectSlot(4);
await tick();
page_set_enemy();
await tick();
check('수동으로 상대를 골라 덮어쓸 수 있음', (targetActive() || {}).target === 'enemy');
$('#enemyMajor [data-mj]').onclick();
await tick();
check('수동 덮어쓰기는 그 턴만 — 다음은 자동 차례(상대 2번째)', /상대 2번째/.test($('#turnLine').textContent),
  $('#turnLine').textContent);
// 후공(2·3·6번)은 상대 팀 선픽
$('#btnReset').onclick();
await tick();
selectSlot(2);                       // 2번 = 후공팀 1번째
await tick();
check('2번 픽 = 상대 팀 선픽 (후공)', /상대 팀 선픽 \(후공\)/.test($('#slotHint').textContent), $('#slotHint').textContent);
check('2번 = 상대 1번째부터 시작', /상대 1번째/.test($('#turnLine').textContent), $('#turnLine').textContent);
selectSlot(6);                       // 6번 = 후공팀 3번째
await tick();
check('6번 픽 = 상대 팀 선픽 (후공)', /상대 팀 선픽 \(후공\)/.test($('#slotHint').textContent), $('#slotHint').textContent);
check('6번 = 상대 1번째부터 시작', /상대 1번째/.test($('#turnLine').textContent), $('#turnLine').textContent);
$('#btnReset').onclick();
await tick();

// ── 추천 카드에서 바로 밴(Exception) ──────────────────────────────────────
$('#btnReset').onclick();
await tick();
check('추천 카드마다 밴됨 버튼 3개', $$('#recList [data-rec-ban]').length === 3, String($$('#recList [data-rec-ban]').length));
const topName = $('#recList .rec-card .rec-name').textContent.replace('11렙', '').trim();
const topId = $('#recList .rec-card [data-rec-ban]').dataset.recBan;
$('#recList .rec-card [data-rec-ban]').onclick();
await tick();
check('밴됨 → 밴 1/6', $('#banCount').textContent === '1/6', $('#banCount').textContent);
check('밴됨 → 추천에서 즉시 제외', !$$('#recList .rec-name').map(n => n.textContent.replace('11렙', '').trim()).includes(topName),
  $$('#recList .rec-name').map(n => n.textContent).join(','));
check('밴됨 → 다음 순위가 올라와 3장 유지', $$('#recList .rec-card').length === 3);
check('밴됨 → 밴 슬롯에도 반영', $$('#banSlots [data-act="rm-ban"]').some(b => b.dataset.i === '0') && $('#banSlots').textContent.includes(topName));
check('밴됨 → 그 픽은 다시 추천/밴 추천에 없음', !$$('#banSlots [data-act="rm-ban"]').map(b => b.dataset.i).includes('-1'));
// 6칸이 가득 차면 추가하지 않고 알린다
for (let i = 0; i < 5; i++) { const b = $('#recList [data-rec-ban]'); if (!b) break; b.onclick(); await tick(); }
check('추천 밴으로 6/6까지 참', $('#banCount').textContent === '6/6', $('#banCount').textContent);
const fullNames = $$('#recList .rec-name').map(n => n.textContent).join(',');
const fullBtn = $('#recList [data-rec-ban]');
if (fullBtn) fullBtn.onclick();
await tick();
check('빈 칸 없으면 밴 추가 없이 알림', $('#banCount').textContent === '6/6' && /가득/.test($('#loadStatus').textContent),
  $('#loadStatus').textContent);
check('빈 칸 없어도 추천은 그대로', $$('#recList .rec-name').map(n => n.textContent).join(',') === fullNames);
$('#btnReset').onclick();
await tick();

// ── 한글 자모·초성·부분 검색 ───────────────────────────────────────────
$$('#enemySlots [data-act="add-enemy"]')[0].onclick();
await tick();
async function searchFor(q) {
  $('#searchInput').oninput({ target: { value: q } });
  await tick();
  return $$('#brawlerGrid .b-name').map(e => e.textContent);
}
let hits = await searchFor('콡');
check('콡(ㅋㅗㄹㅌ) → 콜트', hits.includes('콜트'), hits.join(','));
hits = await searchFor('쉐');
check('쉐(ㅅㅞ) → 쉘리', hits.includes('쉘리'), hits.join(','));
hits = await searchFor('스프');
check('스프 → 스프라우트(부분)', hits.includes('스프라우트'), hits.slice(0, 6).join(','));
hits = await searchFor('드거');
check('드거 → 에드거(부분 음절)', hits.includes('에드거'), hits.join(','));
hits = await searchFor('ㅅㄹ');
check('ㅅㄹ → 쉘리(초성)', hits.includes('쉘리'), hits.join(','));
hits = await searchFor('ㅇㄷㄱ');
check('ㅇㄷㄱ → 에드거(초성)', hits.includes('에드거'), hits.join(','));
hits = await searchFor('chuck');
check('chuck → 척(영문 부분)', hits.includes('척'), hits.join(','));
$('#searchInput').oninput({ target: { value: '' } });
$('#btnCloseModal').onclick();

// ── 정렬 세그(추천순 | 가나다 | 역할군) ──────────────────────────────────
$('#btnReset').onclick();
await tick();
$$('#enemySlots [data-act="add-enemy"]')[0].onclick();
await tick();
check('정렬 세그 3개', $$('#sortSeg button').length === 3, String($$('#sortSeg button').length));
check('정렬 기본 = 추천순', $$('#sortSeg button')[0].classList.contains('active') && $$('#sortSeg button')[0].dataset.sort === 'reco');
const namesOf = () => $$('#brawlerGrid .b-name').map(e => e.textContent);
const sortTo = async (k) => { const b = $$('#sortSeg button').find(x => x.dataset.sort === k); b.onclick(); await tick(); };
const recoOrder = namesOf();
await sortTo('korean');
const koOrder = namesOf();
const koSorted = koOrder.slice().sort((a, b) => a.localeCompare(b, 'ko'));
check('가나다 정렬', JSON.stringify(koOrder) === JSON.stringify(koSorted), koOrder.slice(0, 6).join(','));
await sortTo('role');
const roleOfKo = {};
meta.brawlers.forEach(b => { roleOfKo[b.ko] = meta.roles.indexOf(b.role); });
const roleSeq = namesOf().map(n => roleOfKo[n]);
check('역할군 정렬(역할 순서대로 묶임)', roleSeq.every((v, i) => i === 0 || roleSeq[i - 1] <= v),
  namesOf().slice(0, 6).map((n, i) => n + '(' + roleSeq[i] + ')').join(','));
check('역할군 정렬은 역할 필터와 무관하게 109종 유지', namesOf().length === 109, String(namesOf().length));
await sortTo('reco');
check('추천순 복귀 = 처음 순서', JSON.stringify(namesOf()) === JSON.stringify(recoOrder));

// ── 검색 중 메이저 메타 그리드는 접는다(검색 결과를 위로) ────────────────
check('검색 전 메이저 그리드 보임', $('#modalMajor').style.display !== 'none');
$('#searchInput').oninput({ target: { value: '에드거' } });
await tick();
check('검색 중 메이저 그리드 숨김', $('#modalMajor').style.display === 'none', $('#modalMajor').style.display);
check('검색 중 브롤러 목록은 1건', $$('#brawlerGrid .b-item').length === 1, String($$('#brawlerGrid .b-item').length));
$('#searchInput').oninput({ target: { value: '' } });
await tick();
check('검색 비우면 메이저 그리드 복귀', $('#modalMajor').style.display !== 'none', $('#modalMajor').style.display);
$('#btnCloseModal').onclick();

// ── 친구 초대 링크 통째 붙여넣기 → tag= 만 추출 + 조회 ──────────────────
const linkInput = $('#tagInput');
linkInput.value = 'https://link.brawlstars.com/invite/friend/kr?tag=TESTQRTAG&token=faketoken123';
linkInput.oninput({ target: linkInput });
check('친구 링크 붙여넣기 → 입력창이 태그만 남김', linkInput.value === 'TESTQRTAG', linkInput.value);
check('친구 링크 → localStorage 태그', window.localStorage.getItem('bsro_tag_v2') === 'TESTQRTAG');
$('#btnLoadTag').onclick();
await tick(); await tick();
check('링크의 tag= 로 API 조회', window.__apiCalls.some(u => u.endsWith('/v1/players/%23TESTQRTAG')), window.__apiCalls.join(','));
// token 은 어디에도 남기지 않는다
check('token 은 저장/전송하지 않음', !/faketoken/.test(JSON.stringify(window.localStorage) + $('#poolStatus').textContent));

// ── 이달의 무료 만렙(경쟁ퟄ 6종) — 내 풀 밖이어도 11렙 후보 ──────────────
$('#btnNone11').onclick();
await tick();
$$('#poolGrid [data-pool-id]').find(b => b.dataset.poolId === 'Surge').onclick();
await tick();
check('11렙 풀 1종', /11렙 1종/.test($('#poolBadge').textContent), $('#poolBadge').textContent);
check('무료 만렙 그리드 = 109종', $$('#freeGrid [data-free-id]').length === 109, String($$('#freeGrid [data-free-id]').length));
$$('#freeGrid [data-free-id]').find(b => b.dataset.freeId === 'Chester').onclick();
await tick();
check('무료 만렙 1/6 표시', $('#freeCount').textContent === '1/6', $('#freeCount').textContent);
check('무료 만렙 저장(localStorage)', /Chester/.test(window.localStorage.getItem('bsro_free_v3') || ''), String(window.localStorage.getItem('bsro_free_v3')));
check('무료 만렙은 풀 밖이어도 추천 후보', $$('#recList .rec-name').some(n => n.textContent.includes('체스터')),
  $$('#recList .rec-name').map(n => n.textContent).join(','));
check('무료 만렙 배지(🎁 무료)', !!$('#recList .lv.free') && /무료/.test($('#recList .lv.free').textContent),
  ($('#recList .lv.free') || {}).textContent || '배지 없음');
check('풀 뱃지는 11렙 1종 + 무료 1종 = 2종', /11렙 2종/.test($('#poolBadge').textContent), $('#poolBadge').textContent);
for (const id of ['Griff', 'Lily', 'Bo', 'Emz', 'Darryl', 'Frank']) {
  const c = $$('#freeGrid [data-free-id]').find(b => b.dataset.freeId === id);
  if (c && !c.classList.contains('on')) { c.onclick(); await tick(); }
}
check('무료 만렙 6종 상한', $('#freeCount').textContent === '6/6', $('#freeCount').textContent);
const spare = $$('#freeGrid [data-free-id]').find(b => !b.classList.contains('on'));
spare.onclick();
await tick();
check('7번째는 막고 알림', $('#freeCount').textContent === '6/6' && /6종까지/.test($('#loadStatus').textContent),
  $('#loadStatus').textContent);
// 무료 만렙을 빼면 다시 후보에서 빠진다
$$('#freeGrid [data-free-id]').find(b => b.dataset.freeId === 'Chester').onclick();
await tick();
check('무료 만렙 해제 → 5/6', $('#freeCount').textContent === '5/6', $('#freeCount').textContent);

// ── 태그 파싱 단위 검사(QR·링크·#태그) ────────────────────────────────
const D = window.BsroDebug;
check('BsroDebug 노출', !!D && typeof D.normTag === 'function');
check('normTag: 친구 초대 링크 → tag만', D.normTag('https://link.brawlstars.com/invite/friend/kr?tag=abc123xy&token=zzz') === 'ABC123XY',
  D.normTag('https://link.brawlstars.com/invite/friend/kr?tag=abc123xy&token=zzz'));
check('normTag: #붙은 태그', D.normTag('#ABC123') === 'ABC123', D.normTag('#ABC123'));
check('normTag: 소문자·O→0', D.normTag(' abcp0y ' ) === 'ABCP0Y', D.normTag(' abcp0y '));
check('tagFromText: QR 문자열에서 태그 추출', D.tagFromText('https://link.brawlstars.com/invite/friend/kr?tag=TESTQRTAG&token=x') === 'TESTQRTAG',
  D.tagFromText('https://link.brawlstars.com/invite/friend/kr?tag=TESTQRTAG&token=x'));
check('tagFromText: QR 이 아닌 문자열은 버림', D.tagFromText('그냥 아무 글자') === '', D.tagFromText('그냥 아무 글자'));

// ── 스파/가젯 세팅에 1·2번 자리 표기 ────────────────────────────────
// 빌드는 원진님이 고른 스파 하나·가젯 하나다. 게임 안에서는 두 개씩 보여 주므로
// 어느 것이 '1스파 / 1가젯'인지 번호를 붙여 한눈에 세팅하게 한다.
const builds = $$('#recList .rec-card').map(c => [...c.querySelectorAll('.rec-build')].map(p => ({
  slot: p.querySelector('.rb-slot').textContent.trim(),
  name: p.querySelector('.rb-name').textContent.trim(),
  img: p.querySelector('.rb-img') && p.querySelector('.rb-img').getAttribute('src'),
})));
check('추천 카드마다 스파/가젯 두 칸', builds.length === 3 && builds.every(p => p.length === 2), JSON.stringify(builds.map(b => b.length)));
check('스파/가젯에 1·2번 자리 표기', builds.every(p => /^[12]스파$/.test(p[0].slot) && /^[12]가젯$/.test(p[1].slot)),
  JSON.stringify(builds[0].map(b => b.slot)));
check('스파/가젯 아이콘을 로컬 assets/builds 에서 읽음',
  builds.every(p => p[0].img && p[1].img && /^assets\/builds\/star\/\d+\.png$/.test(p[0].img) &&
    /^assets\/builds\/gadget\/\d+\.png$/.test(p[1].img)),
  JSON.stringify(builds[0].map(b => b.img)));
check('아이콘 ID가 meta.json 의 sp/gd 와 일치',
  builds.every((p, i) => {
    const card = $$('#recList .rec-card')[i];
    const b = meta.brawlers.find(x => x.id === card.dataset.recId);
    return b && b.sp && p[0].img === `assets/builds/star/${b.sp[0]}.png` && p[1].img === `assets/builds/gadget/${b.gd[0]}.png`;
  }), JSON.stringify(builds[0].map(b => b.img)));
check('빌드 이름과 번호가 맞물림(척 1스파 정차·1가젯 경로 변경)',
  D.buildSlots({ ko: '척', build: ['정차', '경로 변경'] }).star === 1 &&
  D.buildSlots({ ko: '척', build: ['정차', '경로 변경'] }).gadget === 1, JSON.stringify(D.buildSlots({ ko: '척', build: ['정차', '경로 변경'] })));
check('두 번째 스파/가젯이면 2로 표기',
  D.buildSlots({ ko: '척', build: ['티켓 검사', '고스트 열차'] }).star === 2 &&
  D.buildSlots({ ko: '척', build: ['티켓 검사', '고스트 열차'] }).gadget === 2,
  JSON.stringify(D.buildSlots({ ko: '척', build: ['티켓 검사', '고스트 열차'] })));

// ── 플레이스타일 팁: 맵별·모드별 ──────────────────────────────────────
// 제보: "젬 그랩인데 하이스트 팁(금고)이 적혀 있다", "팁이 너무 획일화".
// 추천 카드의 팁은 ① 지금 맵 이름으로 시작하고 ② 타 모드 낱말이 없고
// ③ 맵을 바꾸면 문장이 바뀌어야 한다.
const engineMod = window.BrawlEngine;
const tipOf = (card) => { const box = card.querySelector('.playstyle-box'); return box ? box.querySelector('.ps-text').textContent : ''; };
const tipBody = (t) => t.split(' — ').slice(1).join(' — ');   // 머리말(모드·맵 이름) 제외
const gemMapKo = $('#mapGrid button.active .map-name').textContent;
const gemTips = $$('#recList .rec-card').map(tipOf);
check('팁이 모드·맵으로 시작(젬 그랩 · 이중 곡선)', gemTips.every(t => t.startsWith('젬 그랩 · ' + gemMapKo)),
  gemTips[0] && gemTips[0].slice(0, 40));
check('젬 그랩 팁에 타 모드 낱말(금고·골대·현상금·거점) 없음',
  gemTips.every(t => engineMod.modeLeak(tipBody(t), 'gem') === ''),
  gemTips.map(t => engineMod.modeLeak(tipBody(t), 'gem')).join(','));
check('플레이스타일 제목에 지금 맵', $$('#recList .ps-title').every(e => e.textContent.includes(gemMapKo)),
  $$('#recList .ps-title')[0] && $$('#recList .ps-title')[0].textContent);
// 히이스트 맵으로 바꾸면 팁이 바뀌고, 거기서는 금고 이야기가 나와도 된다.
$$('#modeTabs button')[1].onclick();
await tick();
const heistMapKo = $('#mapGrid button.active .map-name').textContent;
const heistTips = $$('#recList .rec-card').map(tipOf);
check('맵을 바꾸면 팁도 바뀜(히이스트 · 맵 이름)', heistTips.every(t => t.startsWith('하이스트 · ' + heistMapKo)),
  heistTips[0] && heistTips[0].slice(0, 40));
check('맵이 바뀌면 문장 자체가 바뀜', gemTips.join() !== heistTips.join());
check('팁이 서로 다른 문장(카드 3장)', new Set(gemTips).size === 3);
// 젬 그랩으로 되돌리기
$$('#modeTabs button')[0].onclick();
await tick();
check('engine.tipFor 노출', typeof engineMod.tipFor === 'function' && typeof engineMod.modeLeak === 'function');check('modeLeak: 젬 그랩에 금고 → 걸림', engineMod.modeLeak('금고 딜을 넣으세요', 'gem') === '금고');
check('modeLeak: 젬 그랩에 보석 → 통과', engineMod.modeLeak('보석을 챙기세요', 'gem') === '');

// ── 새 정보 구조: 대문 → 요약 바, 모드 큰 카드 → 배너 + 맵 큰 카드 ──────
// 3) 모드 6개 큰 카드 ↔ 선택 배너 + 맵 카드
$$('#modeTabs button')[3].onclick();      // 브롤 볼
await tick();
check('모드를 고르면 배너 + 맵 카드', !$('#modeBanner').hidden && $('#modeTabs').hidden && !$('#mapGrid').hidden);
check('배너에 선택된 모드 이름', /브롤 볼/.test($('#modeBannerName').textContent), $('#modeBannerName').textContent);
check('맵 카드가 지형을 보여 줌', $$('#mapGrid .map-terr').length === 4 &&
  $('#mapGrid .map-terr').textContent.trim().length > 0, $('#mapGrid .map-terr') && $('#mapGrid .map-terr').textContent);
check('모드별 프라이머리 컬러 적용(data-mode)', body.dataset.mode === 'ball', body.dataset.mode);
$('#modeBanner').onclick();
await tick();
check('배너 누르면 모드 6개 선택 화면으로 복귀', !$('#modeTabs').hidden && $('#modeBanner').hidden);
$$('#modeTabs button')[0].onclick();
await tick();

// 4) 밴 18칸 = 메이저 17 + 🔍 검색
check('메이저 그리드 17칸 + 검색 타일 = 18칸', $$('#banMajor .mj').length === 18 &&
  $$('#banMajor [data-mj]').length === 17 && $$('#banMajor .mj-search').length === 1,
  `${$$('#banMajor [data-mj]').length}+search`);
check('아군/상대도 17+검색', $$('#allyMajor [data-mj]').length === 17 && $$('#allyMajor .mj-search').length === 1 &&
  $$('#enemyMajor [data-mj]').length === 17 && $$('#enemyMajor .mj-search').length === 1);
check('밴 가이드 한 줄', /TOP 3/.test($('#banGuide').textContent) && /17종/.test($('#banGuide').textContent));
$('#banMajor .mj-search').onclick();
await tick();
check('검색 타일 → 검색 모달', $('#modalBackdrop').classList.contains('open') && /밴/.test($('#modalTitle').textContent),
  $('#modalTitle').textContent);
$('#btnCloseModal').onclick();
await tick();

// 5) 기어 각주 — '기어 자유'는 없고, 맨 아래 작은 각주 한 줄
check('카드 제목에 "기어 자유" 없음', $$('.ps-title').every(e => !/기어/.test(e.textContent)),
  $$('.ps-title')[0] && $$('.ps-title')[0].textContent);
check('추천 영역 맨 아래 기어 각주(피해+보호막)', /피해 \+ 보호막/.test($('#gearNote').textContent) &&
  /조정하시면 됩니다/.test($('#gearNote').textContent) && !/알빠/.test($('#gearNote').textContent),
  $('#gearNote').textContent.slice(0, 40));
check('기어 각주에 비속어 없음', !/알빠/.test(html) && !/알빠/.test(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')));

// 6) 내 픽 번호 기대치가 맞으면 추천 화면으로 자동 전환
//    (jsdom 은 레이아웃이 없어 플로팅 모드를 직접 켜서 확인한다)
if (!body.classList.contains('compact')) { $('#btnCompact').onclick(); await tick(); }
$$('#slotSeg button')[2].onclick();       // 3번 픽 = 아군 1 · 상대 1 기대
await tick();
check('3번 픽 기대치 (아군 1·상대 1)', /아군 1·상대 1/.test($('#slotHint').textContent), $('#slotHint').textContent);
$('#allyMajor [data-mj]').onclick();
await tick();
check('아군만 넣었을 땐 자동 전환 안 함', body.dataset.step !== '3', body.dataset.step);
page_set_enemy();
$('#enemyMajor [data-mj]').onclick();
await tick();
check('기대치를 다 찾으면 추천으로 자동 전환', body.dataset.step === '3', body.dataset.step);
if (body.classList.contains('compact')) { $('#btnCompact').onclick(); await tick(); }
$('#btnReset').onclick();
await tick();

// ── 1번 픽 = 선픽 1번 → 바로 추천 · 추천 카드 펼치기(플로팅·모바일) ────────
// "1번 픽을 고르면 바로 선픽을 박아야 하는데 바로 추천으로 넘겨."
// "1순위 설명이 …로 잘려서 못 읽는다. 2·3순위는 근거도 팁도 아예 안 보인다."
if (!body.classList.contains('compact')) { $('#btnCompact').onclick(); await tick(); }
$$('#modeTabs button')[0].onclick();      // (새 판 뒤) 모드 다시 고르기
await tick();
$$('#stepTabs button')[1].onclick();      // 2 · 픽
await tick();
check('픽 번호를 안 고르면 자동 전환 없음', body.dataset.step === '2', body.dataset.step);
$('#slotSeg button[data-slot="1"]').onclick();
await tick();
check('1번 픽 선택 → 바로 3 · 추천', body.dataset.step === '3' &&
  $$('#stepTabs button')[2].classList.contains('active'), body.dataset.step);
$$('#stepTabs button')[1].onclick();      // 사용자는 2 · 픽 으로 돌아올 수 있다
await tick();
check('1번 픽 뒤에도 2 · 픽 으로 돌아옴', body.dataset.step === '2', body.dataset.step);
$('#slotSeg button[data-slot="3"]').onclick();
await tick();
check('3번 픽(기대 아군1·상대1)은 픽 입력 전이라 자동 전환 없음', body.dataset.step === '2', body.dataset.step);

// 추천 카드 펼치기 — 1순위는 잘린 팁 박스, 2·3순위는 카드 자체를 탭
$$('#stepTabs button')[2].onclick();
await tick();
const ariaOf = (card) => card.querySelector('[data-rec-more]').getAttribute('aria-expanded');
const card1 = $('#recList .rec-card.top1');
check('1순위 운영법 버튼(접힘 상태)', !!card1.querySelector('[data-rec-more]') && ariaOf(card1) === 'false',
  ariaOf(card1));
check('접힌 설명은 aria-hidden', card1.querySelector('.rec-tip').getAttribute('aria-hidden') === 'true');
check('1순위 팁 전체 문장이 DOM 에 있음', card1.querySelector('.ps-text').textContent.length > 60,
  String(card1.querySelector('.ps-text').textContent.length));
card1.querySelector('[data-rec-more]').onclick();
await tick();
check('1순위 운영법 보기 → 펼침', card1.classList.contains('open') && ariaOf(card1) === 'true' &&
  card1.querySelector('.rec-tip').getAttribute('aria-hidden') === 'false',
  `${card1.classList.contains('open')} ${ariaOf(card1)}`);
check('펼치면 버튼 글자가 접기', card1.querySelector('.rtb-label').textContent === '접기');
card1.querySelector('[data-rec-more]').onclick();
await tick();
check('1순위 운영법 다시 눌러 접힘', !card1.classList.contains('open') && ariaOf(card1) === 'false',
  `${card1.classList.contains('open')} ${ariaOf(card1)}`);
const card2 = $$('#recList .rec-card')[1];
check('2순위 카드도 운영법 버튼 + 기본은 접힘', !!card2.querySelector('[data-rec-more]') &&
  !card2.classList.contains('open'));
card2.click();
await tick();
check('2순위 카드 탭 → 근거 + 플레이스타일 펼침', card2.classList.contains('open') && ariaOf(card2) === 'true' &&
  card2.querySelectorAll('.rec-meta .reason-pill').length >= 1 &&
  / — /.test(card2.querySelector('.ps-text').textContent), ariaOf(card2));
card2.click();
await tick();
check('2순위 카드 다시 탭 → 접힘', !card2.classList.contains('open') && ariaOf(card2) === 'false');
// 밴됨은 카드 펼침을 건드리지 않는다(stopPropagation) — 밴만 처리된다.
const bansBefore = $('#banCount').textContent;
$$('#recList .rec-card')[1].querySelector('[data-rec-ban]')
  .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await tick();
check('밴됨 탭은 카드를 펼치지 않음', $$('#recList .rec-card.open').length === 0,
  String($$('#recList .rec-card.open').length));
check('밴됨 탭은 밴만 처리', $('#banCount').textContent !== bansBefore,
  `${bansBefore} → ${$('#banCount').textContent}`);
if (body.classList.contains('compact')) { $('#btnCompact').onclick(); await tick(); }
$('#btnReset').onclick();
await tick();
$$('#modeTabs button')[0].onclick();
await tick();

// ── 입력 중 재렌더·모드 전환 잠금(키보드 보호) ──────────────────────────
// 검색어를 처도 검색창 노드가 그대로여야 안드로이드 키보드/IME 가 안 끊긴다.
$('[data-act="add-ban"]').onclick();
await tick();
const searchEl = $('#searchInput');
searchEl.focus();
searchEl.value = '에드';
searchEl.dispatchEvent(new window.Event('input', { bubbles: true }));
await tick(); await tick();
check('입력 후에도 검색창 노드 그대로', $('#searchInput') === searchEl);
check('입력 후에도 검색 결과가 나옴', $$('#brawlerGrid button').length > 0, String($$('#brawlerGrid button').length));
check('입력 후 검색어가 유지됨', $('#searchInput').value === '에드');
// 키보드가 올라온 상태(입력 포커스)에서는 플로팅 모드를 바꾸지 않는다.
const wasCompact = body.classList.contains('compact');
$('#btnCompact').onclick();
await tick();
check('입력 중에는 플로팅 모드 전환 보류', body.classList.contains('compact') === wasCompact, String(body.classList.contains('compact')));
searchEl.blur();
await tick(); await new Promise(r => setTimeout(r, 200));
check('입력을 마치면 미뤄 둔 모드 전환이 적용', body.classList.contains('compact') !== wasCompact, String(body.classList.contains('compact')));
if (body.classList.contains('compact') !== wasCompact) $('#btnCompact').onclick();
await tick();
$('#btnCloseModal').onclick();
await tick();

// 모든 버튼은 type="button" — 폼 submit/페이지 점프 방지
const noType = $$('button').filter(b => b.getAttribute('type') !== 'button');
check('모든 버튼에 type="button"', noType.length === 0, noType.map(b => b.id || b.className).join(','));
check('index.html 원본에도 type 없는 <button> 없음',
  !/<button(?![^>]*type=)/.test(html), 'index.html');

// ── 데이터에 개인정보 없음 ──────────────────────────────────────────────
const sources = ['index.html', 'app.js', 'engine.js', 'sw.js', 'manifest.webmanifest', 'README.md']
  .map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
check('소스에 플레이어 태그로 보이는 문자열 없음', !/\b[0289PYLQGRJCUV]{8,12}\b/.test(sources));

// ── 모바일 단(341~900px) — 밴 6칸 자동 전환 · 검색 타일 모달 ─────────────────
// jsdom 기본 창은 1024×768(데스크톱)이라, 모바일 단은 창 크기를 바꾼 새 문서로 본다.
// (스크롤·레이아웃 실측은 test-mobile.py 가 진짜 크로미움으로 본다 — 여기서는 로직만.)
async function mobileScenario() {
  const mdom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://crashedsystem.github.io/bsro/' });
  const w = mdom.window;
  Object.defineProperty(w, 'innerWidth', { value: 390, configurable: true });
  Object.defineProperty(w, 'innerHeight', { value: 844, configurable: true });
  w.localStorage.clear();
  w.scrollTo = () => {};
  w.Element.prototype.scrollIntoView = () => {};
  w.fetch = window.fetch;                 // 위의 meta/curated 픽스처를 그대로 쓴다
  w.eval(fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
  await new Promise(r => setTimeout(r, 400));
  const q = (s) => w.document.querySelector(s);
  const qa = (s) => [...w.document.querySelectorAll(s)];
  const t = () => new Promise(r => setTimeout(r, 30));
  const step = () => w.document.body.dataset.step;

  check('모바일 390: 레이아웃 mobile', w.document.body.dataset.layout === 'mobile',
    w.document.body.dataset.layout);
  check('모바일 390: 단계 탭 3개(스텝 UI)', qa('#stepTabs button').length === 3);
  qa('#modeTabs button')[0].click();          // 젬 그랩
  await t();
  check('모바일: 1 · 맵 에서 시작', step() === '1', step());
  for (let i = 0; i < 6; i++) {
    const tile = qa('#banMajor .mj').find(b => !b.disabled);
    if (!tile) break;
    tile.click();
    await t();
  }
  check('모바일: 원탭만으로 6밴', q('#banCount').textContent === '6/6', q('#banCount').textContent);
  check('모바일: 밴 6개 → 자동 2 · 픽', step() === '2', step());
  check('모바일: 2단계 탭이 활성', qa('#stepTabs button')[1].classList.contains('active'));

  // 검색 모달로 6번째를 채우는 경우에도 자동 전환
  q('#btnReset').click();
  await t();
  qa('#modeTabs button')[0].click();
  await t();
  for (let i = 0; i < 5; i++) {
    const tile = qa('#banMajor .mj').find(b => !b.disabled);
    if (!tile) break;
    tile.click();
    await t();
  }
  check('모바일: 5밴이면 아직 1 · 맵', q('#banCount').textContent === '5/6' && step() === '1',
    q('#banCount').textContent + '/' + step());
  q('#banMajor .mj-search').click();
  await t();
  q('#brawlerGrid .b-item').click();          // 109종 모달에서 여섯 번째 밴
  await t();
  check('모바일: 모달로 6밴 + 자동 2 · 픽', q('#banCount').textContent === '6/6' && step() === '2',
    q('#banCount').textContent + '/' + step());

  // 2 · 픽 검색 타일 → 109종 모달, 모달에서 고르면 그 팀 슬롯에 들어간다
  qa('#stepTabs button')[1].click();
  await t();
  q('#enemyMajor .mj-search').click();
  await t();
  check('모바일: 검색 타일 → 109종 모달', q('#modalBackdrop').classList.contains('open') &&
    qa('#brawlerGrid .b-item').length === 109 && /상대/.test(q('#modalTitle').textContent),
    q('#modalTitle').textContent + ' / ' + qa('#brawlerGrid .b-item').length);
  q('#searchInput').oninput({ target: { value: '썬더' } });
  await t();
  check('모바일 모달: \'썬더\' → 선더 프로그',
    qa('#brawlerGrid .b-name').some(e => e.textContent === '선더 프로그'),
    qa('#brawlerGrid .b-name').map(e => e.textContent).join(','));
  q('#brawlerGrid .b-item').click();
  await t();
  check('모바일: 모달에서 고르면 상대 슬롯에 추가', q('#enemyCount').textContent === '1/3',
    q('#enemyCount').textContent);
  // 타이핑은 그대로 인라인 — 큰 모달을 띄우지 않는다
  const finp2 = q('#floatSearch');
  finp2.focus();
  finp2.value = '썬더';
  finp2.oninput();
  await t();
  check('모바일: 타이핑은 인라인 목록(모달 아님)', !q('#floatSearchResults').hidden &&
    !q('#modalBackdrop').classList.contains('open') &&
    qa('#floatSearchResults .ih-n').some(e => e.textContent.includes('선더 프로그')),
    qa('#floatSearchResults .ih-n').map(e => e.textContent).join(','));
  finp2.blur();
  await t();

  // 데스크톱(≥901)은 2단 그대로 — 밴 6개로 단계를 옮기지 않는다
  Object.defineProperty(w, 'innerWidth', { value: 1280, configurable: true });
  Object.defineProperty(w, 'innerHeight', { value: 900, configurable: true });
  w.dispatchEvent(new w.Event('resize'));
  await new Promise(r => setTimeout(r, 220));
  check('데스크톱 1280: 레이아웃 desktop', w.document.body.dataset.layout === 'desktop',
    w.document.body.dataset.layout);
  q('#btnReset').click();
  await t();
  qa('#modeTabs button')[0].click();
  await t();
  for (let i = 0; i < 6; i++) {
    const tile = qa('#banMajor .mj').find(b => !b.disabled);
    if (!tile) break;
    tile.click();
    await t();
  }
  check('데스크톱: 6밴 처리', q('#banCount').textContent === '6/6', q('#banCount').textContent);
  check('데스크톱: 단계는 그대로(2단 유지)', step() === '1', step());
  w.close();
}
await mobileScenario();

console.log(fail.length ? `\n실패 ${fail.length}건: ${fail.join(' / ')}` : '\nALL PASS');
process.exit(fail.length ? 1 : 0);
