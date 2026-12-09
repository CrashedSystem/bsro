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
    ok(mf.theme_color === '#0f131a' && mf.background_color === '#0f131a', 'manifest 색상 != #0f131a');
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
ok(/name="theme-color" content="#0f131a"/.test(html), 'index.html theme-color 없음');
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
ok(/지형:/.test(app), 'app.js 에 맵 지형 이유 표시 없음');
// 추가 개편: 추천 카드 밴됨 버튼 · 스네이크 드래프트 · 한글 자모 검색
ok(/data-rec-ban/.test(app) && /function banFromRec/.test(app), 'app.js 추천 카드에 밴됨 버튼/재계산 없음');
ok(/id="slotSeg"/.test(html) && /function renderDraftSlot/.test(app) && /const DRAFT = \{/.test(app),
  '실제 스네이크 드래프트(1-2-2-1) 연동 없음');
ok(/function decompose/.test(app) && /JONG_PART/.test(app) && /function searchHit/.test(app),
  '한글 자모·겹받침·초성 검색 없음');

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

if (errs.length) {
  console.error('검증 실패', errs.length, '건');
  errs.slice(0, 30).forEach(e => console.error('  -', e));
  process.exit(1);
}
console.log(`검증 OK — ${meta.version} · 브롤러 ${meta.brawlers.length} · 맵 ${meta.maps.length} · 초상화 ${meta.brawlers.length}`);
