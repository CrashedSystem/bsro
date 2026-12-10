#!/usr/bin/env node
// meta.json 무결성 검증. CI 와 로컬에서 같은 규칙을 본다.
//   - 필수 필드/개수
//   - 24맵 × 109종 승률표
//   - top/trio/bans 가 실제 브롤러를 가리키는지
//   - 초상화 파일이 로스터의 모든 공식 ID 에 대해 존재하는지
//   - 한국어 이름이 비어 있지 않고 중복이 없는지
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'meta.json'), 'utf8'));
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };

ok(meta.schema === 1, 'schema != 1');
ok(typeof meta.hash === 'string' && meta.hash.length === 64, 'hash 없음/형식 오류');
ok(meta.maps.length === 24, `맵 ${meta.maps.length}개 (24 기대)`);
ok(meta.brawlers.length === 109, `브롤러 ${meta.brawlers.length}종 (109 기대)`);

const ids = new Set(meta.brawlers.map(b => b.id));
const kos = new Set();
for (const b of meta.brawlers) {
  ok(b.id && b.ko && b.name && b.role && b.tier, `필드 누락: ${b.id}`);
  ok(!!b.officialId, `공식 ID 없음: ${b.id}`);
  ok(!kos.has(b.ko), `한국어 이름 중복: ${b.ko}`);
  kos.add(b.ko);
  for (const r of [...(b.beats || []), ...(b.loses || [])]) ok(ids.has(r), `상성 대상 없음: ${b.id} → ${r}`);
  ok(Array.isArray(b.build) && b.build.length === 2, `빌드 누락: ${b.id}`);
  if (Array.isArray(b.build)) {
    // '강화'는 정식 명칭에도 들어간다(예: 지지 '플리에 강화').
    // 자리표시 문구만 잡는다: '... 스타파워', '... 가젯', '추천 ...'
    const bad = b.build.some(v => /스타파워$|가젯$|^추천|강화 스타파워|보조 가젯|유틸 가젯/.test(v));
    ok(!bad, `임시 빌드 명칭: ${b.ko} ${JSON.stringify(b.build)}`);
  }
}
const curated = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'curated-ko.json'), 'utf8'));
for (const m of meta.maps) {
  const official = curated.mapNames && curated.mapNames[m.id];
  ok(!official || official === m.ko, `맵 이름 불일치: ${m.id} (${m.ko} != ${official})`);
  ok(meta.mapWr[m.id], `승률표 없음: ${m.id}`);
  const t = meta.mapWr[m.id] || {};
  ok(Object.keys(t).length === 109, `${m.id} 승률 항목 ${Object.keys(t).length}개 (109 기대)`);
  for (const key of [...m.top, ...m.trio, ...m.bans]) ok(ids.has(key), `${m.id} 목록에 없는 브롤러: ${key}`);
  ok(m.top.length === 5, `${m.id} top ${m.top.length}개 (5 기대)`);
  ok(m.trio.length === 3, `${m.id} trio ${m.trio.length}개 (3 기대)`);
  ok(m.bans.length === 4, `${m.id} bans ${m.bans.length}개 (4 기대)`);
}
const portraitDir = path.join(ROOT, 'assets', 'portraits');
for (const b of meta.brawlers) {
  const f = path.join(portraitDir, `${b.officialId}.png`);
  ok(fs.existsSync(f), `초상화 없음: ${b.officialId}.png (${b.ko})`);
}
const extra = fs.readdirSync(portraitDir).filter(f => f.endsWith('.png') &&
  !meta.brawlers.some(b => `${b.officialId}.png` === f));
if (extra.length) console.log('참고: 로스터에 없는 초상화 파일', extra.length, '개');

// ── PWA / 공개 웹 불변 조건 ───────────────────────────────────────────────
// 이 사이트는 GitHub Pages(/bsro/)와 라즈베리파이(/bsro/) 두 서브패스에서 같은 파일로 돈다.
// 그래서 ① 모든 경로는 상대 경로 ② 개인 계정 흔적 없음 ③ PWA 필수 파일이 실제로 있는지 본다.
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const manifestPath = path.join(ROOT, 'manifest.webmanifest');
ok(fs.existsSync(manifestPath), 'manifest.webmanifest 없음');
if (fs.existsSync(manifestPath)) {
  let mf = null;
  try { mf = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (e) { ok(false, 'manifest.webmanifest JSON 오류: ' + e.message); }
  if (mf) {
    ok(mf.short_name === 'bsro', 'manifest short_name != bsro');
    ok(mf.start_url === './', 'manifest start_url != "./"');
    ok(mf.scope === './', 'manifest scope != "./"');
    ok(mf.display === 'standalone', 'manifest display != standalone');
    // 2026-12-10 Apple HIG 개편: 기본 배경이 순수 검정(#000)이다.
    ok(mf.theme_color === '#000000' && mf.background_color === '#000000', 'manifest 색상 != #000000');
    ok(Array.isArray(mf.icons) && mf.icons.length >= 2, 'manifest icons 부족');
    for (const ic of mf.icons || []) {
      ok(!String(ic.src).startsWith('/'), `manifest 아이콘 절대 경로: ${ic.src}`);
      ok(fs.existsSync(path.join(ROOT, ic.src)), `manifest 아이콘 파일 없음: ${ic.src}`);
    }
  }
}

// PNG 헤더(IHDR)에서 실제 크기 확인 — sizes 문자열만 믿지 않는다
function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
for (const [file, want] of [['assets/icon-192.png', 192], ['assets/icon-512.png', 512]]) {
  const f = path.join(ROOT, file);
  ok(fs.existsSync(f), `${file} 없음`);
  if (fs.existsSync(f)) {
    const s = pngSize(f);
    ok(!!s && s.w === want && s.h === want, `${file} 크기 ${s ? s.w + 'x' + s.h : '?'} (${want}x${want} 기대)`);
  }
}

// sw.js: 상대 경로 프리캐시 + meta.json network-first
ok(fs.existsSync(path.join(ROOT, 'sw.js')), 'sw.js 없음');
if (fs.existsSync(path.join(ROOT, 'sw.js'))) {
  const sw = read('sw.js');
  ok(/PRECACHE/.test(sw) && /'\.\/index\.html'/.test(sw), 'sw.js 프리캐시 목록이 상대 경로가 아님');
  ok(/data\/meta\.json/.test(sw), 'sw.js 가 data/meta.json 을 다루지 않음');
  // pathname.endsWith('/data/meta.json') 처럼 URL 판별용 문자열은 리소스 경로가 아니다
  const swPaths = sw.replace(/endsWith\(\s*'[^']*'\s*\)/g, 'endsWith(url)');
  ok(!/['"]\/(index|app|engine|assets|data)\b/.test(swPaths), 'sw.js 에 절대 경로가 있음');
}

// index.html: PWA 연결 + 상대 경로
const html = read('index.html');
ok(/rel="manifest" href="manifest\.webmanifest"/.test(html), 'index.html 에 manifest 링크 없음');
ok(/name="theme-color" content="#000000"/.test(html), 'index.html theme-color 없음');
ok(/src="engine\.js"/.test(html) && /src="app\.js"/.test(html), 'index.html 엔진/앱 스크립트 경로 이상');
ok(/@media \(max-width: 420px\)/.test(html), 'index.html 에 420px 이하(플로팅) 미디어 쿼리 없음');
ok(!/(href|src)="\/(?!\/)/.test(html.replace(/\/\/bsro-api/g, '')), 'index.html 에 절대 경로 링크가 있음');

const app = read('app.js');
ok(app.includes("'./data/meta.json'"), 'app.js 가 상대 경로로 meta.json 을 부르지 않음');
ok(/register\('sw\.js'/.test(app), 'app.js 가 sw.js 를 등록하지 않음');
ok(/POOL_MIN_POWER = 11/.test(app), 'app.js 에 11레벨 강제 상수 없음');
ok(/bsro-api/.test(app), 'app.js 에 bsro-api 기본 주소 없음');

// ── 2026-12-10 개편: 지형 · 메이저 메타 그리드 · 어거지 추천 · 카드 스텝 ──
// 4가지가 화면과 엔진에서 실제로 연결돼 있는지만 본다(동작은 parity/test-web 이 검사).
const engineSrc = read('engine.js');
// 역할군은 브롤스타즈 한국어 공식 표기 — 탱커 · 저격수 · 투척수 (옛 표기 금지)
const roleSet = new Set(meta.roles);
ok(!['탱크', '마크스맨', '아틸러리'].some(r => roleSet.has(r)), `역할군에 옛 표기: ${meta.roles.join(',')}`);
ok(meta.brawlers.every(b => roleSet.has(b.role)), '브롤러 role 이 roles 목록 밖');
ok(/'저격수'/.test(engineSrc) && /'투척수'/.test(engineSrc) && !/'(마크스맨|아틸러리|탱크)'/.test(engineSrc),
  'engine.js 역할군 표기가 공식 표기가 아님');
const frogs = meta.brawlers.find(b => b.id === 'Thunder Frogs');
ok(frogs && frogs.role === '투척수', `선더 프로그 역할군이 투척수가 아님: ${frogs && frogs.role}`);
ok(/SEARCH_ALIAS/.test(app) && /썬더 프로그/.test(app), '선더 프로그 검색 별칭(썬더) 없음');
// 데이터 생성 스크립트(legacy-seed)도 같은 표기여야 다음 meta.json 재생성에서 되돌아가지 않는다.
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'seeds', 'legacy-seed.json'), 'utf8'));
ok(JSON.stringify(seed.roles) === JSON.stringify(meta.roles), 'legacy-seed.json roles 가 meta.json 과 다름');
const seedById = new Map(seed.brawlers.map(b => [b.id, b]));
ok(seedById.get('Thunder Frogs') && seedById.get('Thunder Frogs').role === '투척수',
  'legacy-seed 선더 프로그 역할군이 투척수가 아님');
const seedOld = seed.brawlers.filter(b => ['탱크', '마크스맨', '아틸러리'].includes(b.role)).map(b => b.id);
ok(seedOld.length === 0, `legacy-seed 에 옛 역할군 표기: ${seedOld.join(',')}`);
ok(/TERRAIN\s*=\s*\{/.test(engineSrc) && /function majorMeta/.test(engineSrc),
  'engine.js 에 지형 사전/메이저 메타 구현 없음');
ok(/opts\.terrain/.test(engineSrc), 'engine.js 지형 가산이 opts.terrain 로만 켜지지 않음');
ok(/id="stepNav"/.test(html) && /id="stepPrev"/.test(html) && /id="stepNext"/.test(html),
  'index.html 에 카드 스텝(◀/▶) 없음');
ok(/id="banMajor"/.test(html) && /id="allyMajor"/.test(html) && /id="enemyMajor"/.test(html),
  'index.html 에 메이저 메타 그리드 없음');
ok(/body\.compact\[data-step="1"\] \.s1/.test(html), 'index.html 에 단계별 카드 표시 규칙 없음');
ok(/function goStep/.test(app) && /majorMeta\(/.test(app), 'app.js 에 스텝/메이저 그리드 로직 없음');
ok(/어거지 추천/.test(app) && /underdog/.test(app), 'app.js 에 어거지 추천 배지 없음');
ok(/mi-terrain/.test(app) && /E\.terrainInfo\(/.test(app), 'app.js 에 맵 지형 표시 없음');
ok(/mi-strategy/.test(app) && /mi-meta/.test(app), 'app.js 에 핵심 전략/부가 메타 분리 없음');
// 추가 개편: 추천 카드 밴됨 버튼 · 스네이크 드래프트 · 한글 자모 검색
ok(/data-rec-ban/.test(app) && /function banFromRec/.test(app), 'app.js 추천 카드에 밴됨 버튼/재계산 없음');
ok(/id="slotSeg"/.test(html) && /function renderDraftSlot/.test(app) && /const DRAFT = \(\(\) => \{/.test(app),
  '실제 스네이크 드래프트(1-2-2-1) 연동 없음');
// 스네이크 순서에서 턴을 계산해 "지금 아군/상대 몇 번째"와 선공/후공을 자동으로 보여 준다
ok(/const DRAFT_ORDER = \['first', 'second', 'second', 'first', 'first', 'second'\]/.test(app) &&
  /function turnInfo/.test(app) && /id="turnLine"/.test(html),
  '스네이크 자동 차례(선공/후공·아군/상대 자동 전환) 없음');
ok(/state\.targetOverride/.test(app), '수동 [아군/상대] 토글 덮어쓰기(자동 차례 복귀) 없음');
ok(/function decompose/.test(app) && /JONG_PART/.test(app) && /function searchHit/.test(app),
  '한글 자모·겹받침·초성 검색 없음');

// ── 2026-12-10 플로팅 280×460 초압축 · 검색/정렬 · QR · 무료 만렙 ─────────
// 화면 구조가 실제로 연결돼 있는지만 본다(동작은 test-web / test-qr 이 검사).
ok(/class="fhead"/.test(html) && /id="fPoolMode"/.test(html) && /id="fExit"/.test(html),
  '플로팅 1줄 도구막대(11렙/전체·태그·새 판·일반뷰) 없음');
ok(/body\.compact \.fhead/.test(html) && /body\.compact header \{ display: none; \}/.test(html),
  '플로팅에서 긴 제목 헤더를 접는 규칙 없음');
ok(/body\.compact \.pool-card \{ display: none; \}/.test(html) && /body\.compact\.pool-sheet \.pool-card/.test(html),
  '플로팅에서 내 풀 카드를 시트로 접는 규칙 없음');
ok(/id="pickTargetSeg"/.test(html) && /body\.compact \.picks-card\[data-target/.test(html),
  '플로팅 2단계 아군/상대 넣기 전환 없음');
ok(/id="floatSearch"/.test(html) && /id="sortSeg"/.test(html) && /data-sort="korean"/.test(html) && /data-sort="role"/.test(html),
  '픽 선택 검색줄 / 정렬 세그(추천순·가나다·역할군) 없음');
ok(/\.role-filters \{ display: flex; flex-wrap: wrap;/.test(html), '역할군 칩이 줄바꿈되지 않아 잘릴 수 있음');
ok(/function syncModalMajor/.test(app) && /state\.searchFocus/.test(app), '검색 중 메이저 그리드를 접는 로직 없음');
ok(/data-sort|state\.sort/.test(app) && /localeCompare\(String\(b\.ko\)/.test(app), '정렬 구현 없음');
// QR: 브라우저 판독 + jsQR 폴백 번들 + 프리캐시 + 친구 링크 파싱
ok(/id="qrFile"/.test(html) && /accept="image\/\*"/.test(html) && /id="btnQrPaste"/.test(html),
  'QR 스샷 업로드/클립보드 버튼 없음');
ok(/src="vendor\/jsQR\.js"/.test(html), 'index.html 에 jsQR 폴백 번들이 연결되지 않음');
const jsqrPath = path.join(ROOT, 'vendor', 'jsQR.js');
ok(fs.existsSync(jsqrPath), 'vendor/jsQR.js 없음');
if (fs.existsSync(jsqrPath)) {
  const jsqr = fs.readFileSync(jsqrPath, 'utf8');
  ok(jsqr.length > 50000 && /jsQR/.test(jsqr), 'vendor/jsQR.js 가 jsQR 번들이 아님');
  ok(!/(src|href)="https?:/.test(jsqr), 'vendor/jsQR.js 가 외부 자원을 부름');
}
ok(/BarcodeDetector/.test(app) && /window\.jsQR\(/.test(app), 'BarcodeDetector→jsQR 폴백 판독 경로 없음');
ok(/function decodeQr/.test(app) && /function tagFromText/.test(app) && /function normTag/.test(app),
  'QR→태그 추출 구현 없음');
ok(/\[\?&\]tag=/.test(app), '친구 초대 링크(?tag=) 파싱 없음');
ok(/q\.get\('tag'\)/.test(app), '?tag= 쿼리로 풀 자동 조회하는 경로 없음');
ok(/addEventListener\('paste'/.test(app) && /clipboard\.read/.test(app), '클립보드 이미지 붙여넣기/읽기 없음');
const swSrc = read('sw.js');
ok(/'\.\/vendor\/jsQR\.js'/.test(swSrc), 'sw.js 프리캐시에 vendor/jsQR.js 없음');
// 이달의 무료 만렙(경쟁전 6종)
ok(/id="freeGrid"/.test(html) && /이달의 무료 만렙/.test(html), '이달의 무료 만렙 UI 없음');
ok(/function monthKey/.test(app) && /function myPoolIds/.test(app) && /function toggleFree/.test(app),
  '무료 만렙(월별 6종) 로직 없음');
ok(/class="lv free/.test(app) && /\.lv\.free \{/.test(html), '무료 만렙 배지 없음');
ok(/state\.free\.length >= 6/.test(app), '무료 만렙 6종 상한 없음');
// 스파/가젯 세팅을 1·2번 자리 + 실제 아이콘으로 표기(플로팅 1·2·3순위 전부)
ok(/function buildSlots/.test(app) && /\$\{slot\}\$\{word\}/.test(app) &&
  /function buildCell/.test(app) && /function buildRow/.test(app) && /class="rec-builds"/.test(app),
  '스파/가젯 1·2번 자리(빌드 줄) 표기 없음');
ok(/assets\/builds\/\$\{folder\}\/\$\{id\}\.png/.test(app) && /cdn\.brawlify\.com\/\$\{dir\}\/regular/.test(app),
  '스파/가젯 아이콘(로컬 + CDN 폴백) 경로 없음');
for (const b of meta.brawlers) {
  if (!Array.isArray(b.sp) || !b.sp.length) continue;
  for (const id of b.sp) ok(fs.existsSync(path.join(ROOT, 'assets', 'builds', 'star', `${id}.png`)), `스파 아이콘 없음: ${b.ko} ${id}`);
  for (const id of b.gd || []) ok(fs.existsSync(path.join(ROOT, 'assets', 'builds', 'gadget', `${id}.png`)), `가젯 아이콘 없음: ${b.ko} ${id}`);
}
ok(meta.counts.withBuilds >= 108, `스파/가젯 매핑 ${meta.counts.withBuilds}종 (108 이상 기대)`);
// 플레이스타일 설명은 기본 접힘 · 버튼/카드 탭으로 펼침(2026-12-10)
ok(/class="rec-tip-btn/.test(app) && /class="rec-tip"/.test(app) && /function toggleRecCard/.test(app),
  '접이식 운영법(버튼 + 접힘 영역) 없음');
ok(/\.rec-tip \{[^}]*grid-template-rows: 0fr/.test(html) && /\.rec-card\.open \.rec-tip \{ grid-template-rows: 1fr/.test(html),
  '운영법 기본 접힘/펼침 CSS 없음');
ok(/data-rec-more/.test(app) && /aria-expanded/.test(app), '운영법 버튼 접근성(aria-expanded) 없음');
ok(/data\/curated-ko\.json/.test(app), '스파/가젯 순서 공식 명칭 목록을 읽지 않음');
ok(!/\.build-row,|#recList[^{}]*\.build-row[^{}]*\{[^}]*display:\s*none/.test(html),
  '플로팅 2·3순위에서 스파/가젯 줄을 숨기고 있음');
// 플로팅 미리보기: 실제 팝업 크기 프레임
const fp = fs.existsSync(path.join(ROOT, 'dev', 'float-preview.html')) ? read('dev/float-preview.html') : '';
ok(/300[×x]460/.test(fp) && /280[×x]450/.test(fp), 'dev/float-preview.html 에 300×460 / 280×450 프레임 없음');
ok(/scrollHeight/.test(fp) && /clientHeight/.test(fp), 'dev/float-preview.html 에 스크롤 실측 없음');

// 개인 계정 비노출 — 코드/데이터/문서에 플레이어 태그가 박혀 있으면 안 된다.
// 이 사이트는 "방문자가 자기 태그를 넣는" 구조라 어떤 태그도 기본값으로 들어가지 않는다.
// 검사는 특정 태그를 적지 않고 **브롤스타즈 태그 문자셋**([0289PYLQGRJCUV], O 제외) 8~12자
// 대문자 토큰이 소스에 있는지만 본다 — 이 검사 파일 자체가 개인 태그를 담지 않게 하기 위해서다.
const scanFiles = ['index.html', 'app.js', 'engine.js', 'sw.js', 'manifest.webmanifest', 'README.md',
  'data/curated-ko.json', 'data/meta-meta.json'];
const TAG_LIKE = /\b[0289PYLQGRJCUV]{8,12}\b/;
for (const f of scanFiles) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) continue;
  ok(!TAG_LIKE.test(fs.readFileSync(p, 'utf8')), `플레이어 태그로 보이는 문자열이 있음: ${f}`);
}
// 태그 프리셋/계정 내장 금지(공개 웹은 미로그인으로 시작)
const appAndEngine = read('app.js') + read('engine.js');
ok(!/power11\s*:/.test(appAndEngine) && !/\bACCOUNT\s*=/.test(appAndEngine),
  '계정/11렙 프리셋이 코드에 내장돼 있음');
ok(/localStorage\.getItem\(LS\.tag\) \|\| ''/.test(read('app.js')), '태그 기본값이 비어 있지 않음');

// ── 2026-12-10 긴급 수정: 스크롤 튐 · 소프트웨어 키보드 · 맵별 팁 ─────────
// 증상: "버튼 하나 누를 때마다 위로 튀고, 키보드 올라오면 개판" / "젬 그랩인데
// 하이스트 팁(금고)". 동작은 test-web(jsdom)과 test-mobile(진짜 크로미움)이 본다.
// 여기서는 코드가 실제로 그 구조를 갖고 있는지만 본다.
ok(/function captureScroll/.test(app) && /function restoreScroll/.test(app),
  'app.js 에 렌더 전/후 스크롤 보존 없음(버튼마다 화면 튐)');
ok(!/act\.scrollIntoView|\.scrollIntoView\(\{ block: 'nearest', inline: 'nearest' \}\)/.test(app),
  'app.js 가 맵 버튼에 scrollIntoView 를 써서 페이지까지 굴림');
ok(/function inputFocused/.test(app) && /pendingCompact/.test(app),
  'app.js 에 입력(키보드) 중 레이아웃 재판정 잠금 없음');
ok(/visualViewport/.test(app) && /--vvh/.test(app),
  'app.js 가 visualViewport 로 --vvh 를 갱신하지 않음');
ok(/function renderModalList/.test(app) && /function renderModalControls/.test(app),
  '검색 입력과 목록 갱신이 분리되지 않음(검색창 innerHTML 재생성 위험)');
ok(/interactive-widget=resizes-content/.test(html), 'viewport meta 에 interactive-widget 없음');
ok(/body\.kb-open \.modal/.test(html) && /--vvh/.test(html), 'index.html 에 키보드(kb-open) 모달 규칙 없음');
ok(/overscroll-behavior/.test(html), 'index.html 에 overscroll-behavior 없음(배경 스크롤 튐)');
ok(!/<button(?![^>]*type=)/.test(html), 'index.html 에 type 없는 <button> 이 있음');
ok(/font-family/.test(html) && !/height:\s*100dvh/.test(html.replace(/min-height:\s*100dvh/g, '')),
  'index.html 이 100dvh 로 높이를 고정해 키보드에서 찌그러짐');
// 맵별 팁: 24맵 전부 문장이 있고, 화면은 engine 의 tip 을 그린다.
const mapIds = meta.maps.map(m => m.id);
const tacticBlock = (engineSrc.match(/var MAP_TACTIC = \{([\s\S]*?)\n  \};/) || [])[1] || '';
const missingTactic = mapIds.filter(id => !new RegExp("'" + id + "'\\s*:").test(tacticBlock));
ok(!missingTactic.length, `MAP_TACTIC 에 없는 맵: ${missingTactic.join(',')}`);
ok(/var MODE_FORBID = \{/.test(engineSrc) && /function tipFor/.test(engineSrc) && /function modeLeak/.test(engineSrc),
  'engine.js 에 모드 금지어·맵별 팁 계산 없음');
ok(/tipFor\(model, b, mapId, state\)/.test(engineSrc) && /tip:\s*tipFor\(/.test(engineSrc),
  'engine.js 가 추천 결과에 맵별 tip 을 넣지 않음');
ok(/item\.tip \|\| item\.tactic/.test(app), 'app.js 가 화면에 맵별 tip 을 쓰지 않음');
ok(/플레이스타일 제안 · \$\{esc\(cur\.ko\)\}/.test(app), '추천 카드 제목에 지금 맵 이름이 없음');

// ── 2026-12-10 정보 구조 개편: 대문/요약 · 큰 모드→큰 맵 · 17+검색 · 자동 전환 ──
// 상단 유틸은 아이콘 보조 바(본 작업에 시선이 먼저 가게)
ok(/class="ico-btn/.test(html) && /\.ico-btn \{/.test(html), '상단 유틸이 아이콘 보조 바로 정리되지 않음');
// 내 풀: 설정 전 대문 · 설정 뒤 요약(새로고침) · 설정은 접힘
ok(/id="poolHero"/.test(html) && /id="poolSummary"/.test(html) && /id="btnRefreshPool"/.test(html),
  '내 풀 대문/요약(새로고침) 구조 없음');
// 서버(프록시) 주소는 기본 화면에 노출하지 않는다 — 접이식 고급 설정 안에만 둔다.
ok(/<details class="adv"[^>]*id="apiAdvHero"/.test(html) && /<details class="adv"[^>]*id="apiAdvPanel"/.test(html),
  'API 서버 주소가 접이식(고급 설정) 안에 없음');
ok(/id="apiBaseInput"/.test(html) && !/id="apiBaseInput"[^>]*placeholder="https?:/.test(html),
  'API 주소 입력칸 placeholder 에 주소가 그대로 보임');
ok(!/pool-status[^>]*>[^<]*https?:\/\//.test(html), '기본 안내문에 API 주소가 그대로 보임');
ok(/<p class="adv-note">태그 조회에 쓰는 주소/.test(html), '고급 설정 안내문 없음');
ok(/class="pool-panel" id="poolPanel" style="display:none;"/.test(html),
  '설정(풀 편집·무료 만렙)이 기본으로 펼쳐져 있음');
ok(/function poolConfigured/.test(app) && /state\.heroDismissed/.test(app) && /LS\.hero/.test(app),
  '대문을 처음 한 번만 보여 주는 로직 없음');
ok(/function refreshPool/.test(app) && /btnRefreshPool/.test(app), '새로고침 동작 없음');
// 큰 모드 → 큰 맵 + 모드별 프라이머리 컬러
ok(/id="modeBanner"/.test(html) && /\.mode-banner \{/.test(html), '선택된 모드 배너 없음');
ok(/state\.modePicker/.test(app) && /modePicker: !localStorage\.getItem\(LS\.map\)/.test(app),
  '모드 선택기 ↔ 배너 전환 로직 없음');
// 모드 색은 이제 --accent(주요 동작 파랑)가 아니라 모드 카드의 표시등 --m 이다.
ok(/body\[data-mode="gem"\]\s*\{ --m:/.test(html) && /\.mode-pill\[data-mode="gem"\]\s*\{ --m:/.test(html) &&
  /document\.body\.dataset\.mode = state\.mode/.test(app),
  '모드별 표시등 색(--m) 연결 없음');
ok(!/var\(--gold\)/.test(html), '강조색이 --accent 가 아니라 --gold 를 직접 씀');
// 부가 메타 축소 + 핵심 전략 강조
ok(/\.mi-terrain \{/.test(html) && /\.mi-strategy \{/.test(html) && /\.mi-meta \{/.test(html),
  '맵 정보 계층(지형·전략 크게 / 메타 작게) 없음');
// 밴 가이드 + 17+검색 그리드
ok(/id="banGuide"/.test(html) && /TOP 3/.test(html) && /17종/.test(html), '밴 코너 가이드 문구 없음');
ok(/majorMeta\(model, cur\.id, 17\)/.test(app) && /data-mj-search/.test(app) && /mj-search/.test(html),
  '메이저 17종 + 17번째(18칸) 검색 타일 없음');
// 기대 픽 수를 찾으면 자동으로 추천 화면
ok(/function maybeAutoAdvance/.test(app) && /maybeAutoAdvance\(\)/.test(app), '자동 단계 전환 없음');
// 밴 6칸 완료 → '2 · 픽' 자동 전환은 모바일·플로팅 **둘 다** (데스크톱 2단은 그대로)
ok(/function afterBanChange/.test(app) && /isStepwise\(\)/.test(app) &&
  /state\.bans\.length < 6/.test(app) && !/state\.bans\.length >= limit && isCompact\(\)/.test(app),
  '밴 6칸 자동 전환이 스텝 UI(모바일·플로팅) 전체에 걸려 있지 않음');
ok(/if \(kind === 'ban' && afterBanChange\(\)\) return;/.test(app), '초상화 원탭 밴이 자동 전환을 부르지 않음');
ok(/state\.bans\.push\(id\);\s*\n\s*setStatus[\s\S]{0,400}afterBanChange\(\)/.test(app),
  '추천 카드 밴됨이 자동 전환을 부르지 않음');
ok(/data-qban[\s\S]{0,200}afterBanChange\(\)/.test(app), '밴 TOP 3 원탭이 자동 전환을 부르지 않음');
ok(/closeModal\(\);\s*\n\s*renderAll\(\);\s*\n\s*afterBanChange\(\);/.test(app),
  '109종 모달에서 밴할 때 자동 전환을 부르지 않음');
// ? 버튼 — 도구막대 버튼 안내(반투명 콜아웃, 4초 자동 닫힘)
ok(/id="btnHelp"/.test(html) && /id="fHelp"/.test(html) && /id="helpLayer"/.test(html),
  '? 버튼·안내 레이어 없음');
ok(/function openHelp/.test(app) && /function closeHelp/.test(app) && /HELP_MS = 4000/.test(app) && /\.help-panel \{/.test(html),
  '? 버튼 안내 오버레이 구현 없음');
// 다크 테마 고정(밝은 모드로 뒤집히지 않음) + 저채도 액센트
ok(!/prefers-color-scheme/.test(html), 'prefers-color-scheme(라이트 뒤집힘) 블록이 남아 있음');
ok(/color-scheme: dark/.test(html) && /--bg: #000000/.test(html) && /--surface-1: #1c1c1e/.test(html) &&
  /--surface-2: #2c2c2e/.test(html),
  'iOS 다크 기본 팔레트(#000/#1c1c1e/#2c2c2e) 아님');
// 여섯 모드가 각자 저채도 표시등 색을 갖는다(라벤더·골드·코랄 …).
ok(/--m: #bfa8ff/.test(html) && /--m: #e8b04b/.test(html) && /--m: #ff8f85/.test(html),
  '모드별 표시등 색(라벤더·골드·코랄) 아님');
// 계층은 테두리가 아니라 명도와 hairline 구분선으로 만든다.
ok(/--separator: rgba\(255, 255, 255, 0\.09\)/.test(html), 'hairline 구분선 토큰(--separator) 없음');
ok(!/border: 1px solid var\(--border\)/.test(html) && !/--border:/.test(html),
  '예전 1px 테두리(--border) 시스템이 남아 있음');
// 스크롤: body 가 스크롤 컨테이너가 되지 않게(overscroll-behavior 는 html 에만)
ok(/body \{[^}]*overflow-x: clip;[^}]*overscroll-behavior-y: auto;/.test(html) &&
  !/body \{[^}]*overscroll-behavior-y: none/.test(html),
  'body 스크롤 차단(overscroll-behavior/overflow) 규칙 남아 있음');
// 기어 각주 — '기어 자유' 표기는 사라지고 맨 아래 작은 각주만
ok(/id="gearNote"/.test(html) && /피해 \+ 보호막/.test(html) && /조정하시면 됩니다/.test(html), '기어 각주 없음');
ok(!/알빠/.test(html + app + read('README.md')), "기어 각주에 비속어('알빠')가 남아 있음");
ok(!/기어 자유/.test(html + app + read('README.md')), "'기어 자유' 표기가 남아 있음");

// ── 2026-12-10 3단 레이아웃: 플로팅(≤340폭·≤580높이) · 모바일(≤900) · 데스크톱(≥901) ──
ok(/FLOAT_MAX_W = 340/.test(app) && /FLOAT_MAX_H = 580/.test(app) && /MOBILE_MAX_W = 900/.test(app),
  '세 단 경계(340폭·580높이·900폭) 없음');
ok(/function computeLayout/.test(app) && /document\.body\.classList\.toggle\('mobile'/.test(app) &&
  /dataset\.layout = layout/.test(app),
  '모바일 레이아웃 판정(body.mobile·data-layout) 없음');
ok(/body\.mobile \.steps \{/.test(html) && /body\.mobile\[data-step="1"\] \.s1/.test(html),
  '모바일이 1·2·3 단계 넘기기를 쓰지 않음');
ok(/body\.mobile \.mj \.pt \{ width: 42px/.test(html) &&
  /body\.mobile \.step-tabs button \{[^}]*min-height: 44px/.test(html) &&
  /body\.mobile \.map-btn \{ min-height: 78px/.test(html),
  '모바일 터치 타깃·카드 크기(44px) 아님');
ok(/@media \(min-width: 901px\) \{\s*\.layout \{ grid-template-columns: minmax\(0, 1\.02fr\)/.test(html),
  '데스크톱 2단 시작 폭이 901px 이 아님');
ok(/id="btnPool"/.test(html) && /body\.mobile\.pool-sheet \.pool-card \{/.test(html),
  '모바일 내 11렙 풀(헤더 버튼·시트) 없음');

// 소형 인라인 검색 — 검색창에 **타이핑**할 때만 목록이 뜨고, 검색 타일은 109종 모달을 연다
// (2026-12-10) 예전에는 아군/상대 검색 타일까지 검색창 포커스로 바뀌어, 초상화+역할군으로
// 전체 109종을 찾아보는 경로가 사라졌다. 둘을 다시 분리한다.
ok(/id="floatSearchResults"/.test(html) && /\.inline-results \{/.test(html), '인라인 검색 결과 컨테이너 없음');
ok(/function renderInlineSearch/.test(app) && /function addFromInline/.test(app) && /INLINE_MAX = 8/.test(app),
  '인라인 검색 로직 없음');
ok(/fs\.oninput = \(\) => renderInlineSearch/.test(app) && !/openModal\(state\.pickTarget/.test(app),
  '검색창 타이핑이 인라인 목록이 아니라 모달로 이어짐');
ok(/data-mj-search/.test(app) && /btn\.onclick = \(\) => openModal\(btn\.dataset\.mjSearch\)/.test(app),
  '검색 타일이 109종 모달(초상화·역할군 필터·정렬)을 열지 않음');
ok(/id="searchInput"/.test(html) && /id="roleFilters"/.test(html) && /id="modalTitle"/.test(html),
  '모달 검색창·역할군 필터 없음');

// 새 판 — 밴·픽뿐 아니라 모드·맵 선택까지 초기 화면으로
ok(/state\.modePicker = true/.test(app) && /localStorage\.removeItem\(LS\.map\)/.test(app) &&
  /state\.slot = null/.test(app),
  '새 판이 모드·맵·픽 번호를 초기화하지 않음');

if (errs.length) {
  console.error('검증 실패', errs.length, '건');
  errs.slice(0, 30).forEach(e => console.error('  -', e));
  process.exit(1);
}
console.log(`검증 OK — ${meta.version} · 브롤러 ${meta.brawlers.length} · 맵 ${meta.maps.length} · 초상화 ${meta.brawlers.length}`);
