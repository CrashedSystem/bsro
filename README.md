# bsro — 브롤스타즈 경쟁전 밴픽 도우미 (공개 웹 · PWA)

누구나 자기 폰에서 쓰는 밴픽 도우미입니다. 24개 맵의 **실측 랭크전 승률**과 상성·시너지로
추천을 계산하고, 자기 플레이어 태그를 넣으면 **파워 11 브롤러만** 후보로 남깁니다.

- GitHub Pages: https://crashedsystem.github.io/bsro/
- 라즈베리파이(같은 파일): https://indev.asuscomm.com/bsro/

두 주소 모두 `main` 브랜치 루트를 그대로 서빙합니다(빌드 산출물 없음). 서브패스가 `/bsro/`로
같으므로 코드의 모든 경로는 **상대 경로**입니다. 절대 경로(`/app.js`)를 쓰면 라즈베리파이에서
루트를 보게 됩니다.

## 무엇이 들어 있나

```
bsro/
├─ index.html            # 화면 (플로팅 창용 초컴팩트 CSS 포함)
├─ app.js                # UI · 태그 조회 · localStorage · 서비스워커 등록
├─ engine.js             # 추천 엔진 (웹·Android 공통 사양, UMD)
├─ sw.js                 # 서비스워커 (셸 cache-first, meta.json network-first)
├─ manifest.webmanifest  # PWA 매니페스트
├─ assets/
│  ├─ icon-192.png icon-512.png   # PWA 아이콘 (maskable 겸용)
│  └─ portraits/{공식ID}.png      # 브롤러 초상화 109개
├─ data/
│  ├─ meta.json          # 24맵 × 109종 승률·상성·시너지·빌드 (자동 갱신)
│  ├─ curated-ko.json    # 한국어 공식명 매핑 (기계번역 금지)
│  └─ meta-meta.json     # 생성 메타데이터
├─ tools/                # 데이터 생성·검증·테스트 (배포물 아님)
└─ .github/workflows/update-data.yml   # 6시간마다 meta.json 갱신
```

## 쓰는 법

1. 맵을 고른다 (6모드 × 24맵).
2. 픽 순서를 고른다 — **선픽 1~2 / 일반 3~4 / 막픽 5~6**. 같은 브롤러라도 순서에 따라 점수가 달라집니다.
   - 선픽: 맞카운터 당하는 위험을 크게 보고, 무상성·맵 승률이 높은 픽을 올립니다.
   - 막픽: 카운터 가점·아군 시너지를 키우고, 물려도 되는 픽에 가점합니다.
3. 밴을 넣는다. 드래프트 전에는 **밴 TOP 3**(승률 × 픽률)을 원탭으로 넣을 수 있습니다.
4. 이미 뽑힌 아군·상대 픽을 넣으면 추천이 다시 계산됩니다.
5. `내 풀`에서 태그를 넣거나 11렙 브롤러를 직접 체크하면 그 풀 안에서만 추천합니다(기본은 전체 109종).

### 내 11렙 풀 (플레이어 태그)

`내 풀 → 태그로 갱신`에 태그(`#` 없이, 예: `2AB3CD4EF`)를 넣고 **태그 불러오기**를 누르면
`{API}/v1/players/%23TAG` 응답에서 `power === 11` 인 브롤러만 풀로 저장합니다. 10레벨 이하·미보유는
점수 계산 전에 후보에서 완전히 빠지고, 보유 스타파워/가젯 수가 추천 카드에 표시됩니다.

- 기본 API 주소: 같은 서버에서 열면(`indev.asuscomm.com`, 사설 IP) `/bsro-api`,
  바깥(GitHub Pages·localhost)에서 열면 `https://indev.asuscomm.com/bsro-api`.
  입력칸에서 바꿀 수 있고 localStorage에 저장됩니다.
- API가 막히거나 태그가 틀려도 앱은 그대로 동작합니다. `11렙 풀 편집`에서 직접 체크하면 됩니다.
- 이 저장소에는 **어떤 개인 계정 정보도 넣지 않습니다**(태그·닉네임·계정 JSON 금지).
  태그는 방문자 브라우저의 localStorage에만 남습니다.

### 플로팅(팝업 화면)으로 쓰기

1. 안드로이드 크롬에서 페이지를 열고 **설치**(또는 메뉴 → 홈 화면에 추가)합니다. `manifest` + 서비스워커라
   오프라인에서도 뜹니다.
2. 최근 앱 목록에서 bsro 아이콘을 **길게 눌러 '팝업 화면으로 열기'**를 고르면 게임 옆에 작게 뜹니다.
3. 폭 380px 이하(팝업 창)는 자동으로 초컴팩트 레이아웃이 되고, 우측 상단 **플로팅** 버튼으로 언제든
   직접 켜고 끌 수 있습니다. 초컴팩트에서는 맵이 한 줄 칩으로 접히고, 추천 카드가 밴픽 입력보다
   위에 오며, 여백·초상화·칩 크기가 줄어 가로 스크롤이 생기지 않습니다.

## 개발

```bash
node tools/validate.mjs     # 데이터·PWA·개인정보 불변 조건 검사
node tools/parity.mjs       # engine.js 기본 경로 parity + 확장(phase/pool/밴TOP3) 검증
node tools/test-web.mjs     # jsdom 통합 테스트 (tools/package.json devDeps: jsdom)
node tools/build-meta.mjs   # Draft Lookout + 초상화로 meta.json 재생성
python3 -m http.server 8000 # 로컬 확인 → http://localhost:8000
```

플로팅(팝업) 창 크기 확인용 페이지가 따로 있습니다 — `/dev/float-preview.html` 이 같은 페이지를
260·320·380px iframe 으로 띄웁니다(`?compact=1` 로 초컴팩트를 강제). 각 폭에서 가로 스크롤이
생기지 않는지 눈으로 확인할 때 씁니다.

`tools/parity.mjs`는 `tools/fixtures/engine-1.0.0.cjs`(Android `Engine.kt`가 옮긴 1.0.0 사양)와
**옵션 없는** `recommend()` 결과가 24맵 × 2픽순서 × 3드래프트 상태에서 점수·순위·이유까지 같은지
비교합니다. `phase`·`poolIds`는 네 번째 인자 `opts`로만 켜지므로 기존 호출부(Android)는 그대로입니다.

```js
// 기존 그대로 (1.0.0과 동일)
E.recommend(model, { mapId, turn: 'early', bans, allies, enemies }, 3);

// 확장: 픽 순서 + 내 11렙 풀
E.recommend(model, state, 3, { phase: 'late', poolIds: ['Chuck', 'Mr. P', ...] });

// 맵별 밴 TOP 3 (승률 × 픽률)
E.banCandidates(model, mapId, 3);   // [{ id, wr, share, sets, score }, ...]
```

## 데이터 출처

- 로스터/공식 ID: `draftlookout.com/brawlers`
- 맵별 승률·표본: `draftlookout.com/maps` (Legendary+ 랭크전)
- 초상화: `draftlookout.com/assets/brawlers/{공식ID}.png`
- 한국어 공식명: `data/curated-ko.json` (수동 검증, 기계번역 금지)
- 실시간 태그 조회: `CrashedSystem/webrunos-infra`의 `bsro-proxy` (`/bsro-api`)

## 라즈베리파이에 서빙

`webrunos-infra`의 `bsro-web`(nginx:alpine)이 이 저장소를 `~/webrunos/bsro`로 clone 해서
`/usr/share/nginx/html`로 읽기 전용 마운트합니다. 라우팅(`/bsro` → `/bsro/` 301 포함)은
`webrunos-traefik/dynamic/dynamic.yml`에 있습니다.

```bash
~/bin/setup-bsro-web.sh        # 최초 1회: clone + up -d --force-recreate + 헬스·라우팅 확인 (멱등)
~/bin/git-sync.sh --rebuild    # 이후 갱신: origin → 서버 동기화 (정적 파일이라 재시작 불필요)
```
