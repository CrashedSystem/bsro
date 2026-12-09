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

1. 맵을 고른다 (6모드 × 24맵). 맵 정보줄에 **지형**(예: `부쉬 밀집 · 중근거리 교전 — 풀숲 시야·암살 각`)이 함께 나온다.
2. 밴을 넣는다. 밴 카드 맨 위 **메이저 메타 18종** 초상화를 한 번 누르면 바로 밴 슬롯에 들어간다(검색 없음).
   아래 **밴 TOP 3**(승률 × 픽률)도 원탭이다. 나머지 브롤러는 `+ 밴`이나 모달 검색에서 고른다.
3. 픽 순서를 고른다 — **선픽 1~2 / 일반 3~4 / 막픽 5~6**. 같은 브롤러라도 순서에 따라 점수가 달라집니다.
   - 선픽: 맞카운터 당하는 위험을 크게 보고, 무상성·맵 승률이 높은 픽을 올립니다.
   - 막픽: 카운터 가점·아군 시너지를 키우고, 물려도 되는 픽에 가점합니다.
4. 이미 뽑힌 아군·상대 픽을 넣으면 추천이 다시 계산됩니다. 메이저 메타 그리드로 한 탭 입력.
5. `내 풀`에서 태그를 넣거나 11렙 브롤러를 직접 체크하면 그 풀 안에서만 추천합니다(기본은 전체 109종).

### 읽는 법 — 지형 · 어거지 추천

- **지형 보조 가점**: 그 맵 태그(부쉬·벽·개활지 등)의 맵들에서 그 브롤러가 **자기 전체 평균보다** 몇 %p 더 이기는지를
  실측으로 계산해 ±4점(≈0.7%p)만 더한다. 맵 승률 1%p = 6점이므로 **실측 승률을 뒤집지 않는 넛지**다.
  이유 줄에 `지형 중근거리 교전 +2.4%p`처럼 근거가 붙는다. `opts.terrain` 이 켜진 웹에서만 적용된다(아래 API 참고).
- **⚠ 어거지 추천 (맵 승률 XX.X%)**: 내 11렙 풀·밴 때문에 후보가 좁아져, **그 맵 실측(원값) 승률이 50.0% 미만인 픽**이
  목록에 오르면 붙는 주황·빨강 배지다. 이유에도 "내 11렙 풀 안에서 어쩔 수 없이 고른 차선책"이라고 적고,
  실측 팩트 줄도 `⚠ 맵 실측 50% 미만`으로 바뀐다. 좋은 픽인 척하지 않는다.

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
3. 폭 420px 이하(팝업 창)는 자동으로 초컴팩트 레이아웃이 되고, 우측 상단 **플로팅** 버튼으로 언제든
   직접 켜고 끌 수 있습니다.
4. 초컴팩트에서는 세로로 긴 페이지 대신 **3단계 카드 스텝**으로 바뀝니다 — 위의 스텝 탭이나 양 끝 **◀ / ▶**
   (키보드 ←/→ 도 됨)로 넘깁니다.
   - **1 · 맵&밴**: 맵 칩 + 지형 이유 + 밴 슬롯 + 메이저 메타 원탭 밴 + TOP 3 추천 밴
   - **2 · 아군/상대**: 선픽·일반·막픽 선택 + 메이저 메타 원탭 픽
   - **3 · 추천**: 최적 픽 3장 + ⚠ 어거지 추천 여부 + 스파/가젯 + 플레이스타일
   밴 6개를 초상화로 다 채우면 다음 단계로 자동으로 넘어갑니다. 각 카드는 화면 높이 안에 들어가게
   여백·초상화 크기를 줄여 두어, 게임 중 스크롤 없이 밴픽을 끝낼 수 있습니다.
   넓은 화면(PC)은 지금처럼 2컬럼 전체 뷰 그대로입니다.

## 개발

```bash
node tools/validate.mjs     # 데이터·PWA·개인정보·개편 연결 불변 조건 검사
node tools/parity.mjs       # engine.js 기본 경로 parity + 확장(phase/pool/밴TOP3/지형/메이저)
node tools/test-web.mjs     # jsdom 통합 테스트 (지형·그리드·어거지 배지·카드 스텝 포함)
node tools/build-meta.mjs   # Draft Lookout + 초상화로 meta.json 재생성
python3 -m http.server 8000 # 로컬 확인 → http://localhost:8000
```

플로팅(팝업) 창 크기 확인용 페이지가 따로 있습니다 — `/dev/float-preview.html` 이 같은 페이지를
260·320·380px iframe 과 3단계(step=1·2·3)로 띄웁니다(`?compact=1&step=3` 로 단계·초컴팩트를 강제).
각 폭·단계에서 가로 스크롤과 세로 스크롤 없이 카드가 들어오는지 눈으로 확인할 때 씁니다.

`tools/parity.mjs`는 `tools/fixtures/engine-1.0.0.cjs`(Android `Engine.kt`가 옮긴 1.0.0 사양)와
**옵션 없는** `recommend()` 결과가 24맵 × 2픽순서 × 3드래프트 상태에서 점수·순위·이유까지 같은지
비교합니다. `phase`·`poolIds`는 네 번째 인자 `opts`로만 켜지므로 기존 호출부(Android)는 그대로입니다.

```js
// 기존 그대로 (1.0.0과 동일 — 지형 가산도 꺼진 경로)
E.recommend(model, { mapId, turn: 'early', bans, allies, enemies }, 3);

// 확장: 픽 순서 + 내 11렙 풀 + 지형 가산(웹 기본)
E.recommend(model, state, 3, { phase: 'late', poolIds: ['Chuck', 'Mr. P', ...] });
E.recommend(model, state, 3, { phase: 'late', terrain: false });   // 지형 가산 끄기

// 맵별 밴 TOP 3 (승률 × 픽률)
E.banCandidates(model, mapId, 3);   // [{ id, wr, share, sets, score }, ...]

// 플로팅 원탭 그리드용 메이저 메타 18종 (픽률 × 승률)
E.majorMeta(model, mapId, 18);      // [{ id, wr, raw, share, sets, score }, ...]

// 지형 정보·적합도
E.terrainInfo(model, mapId);        // { tags:[{key,ko,why}], text, why }
E.terrainFit(model, brawlerId, mapId); // { bonus: ±4, lift, tag } — lift = 그 지형 맵들에서의 승률 − 자기 전체 평균
```

지형 가산은 `opts.terrain === true` 이거나, 웹처럼 `opts.phase`/`opts.poolIds` 를 넘겼을 때만 켜진다.
`opts` 없이 부르는 Android `Engine.kt` 경로는 1.0.0 점수 그대로다(parity 0 오차).
`tools/parity.mjs` 는 지형을 켜고 끈 점수 차이가 `terrainFit().bonus` 뿐인지, 지형으로 1순위가
바뀌는 경우가 사전 격차 1점 미만(통계적 동점)뿐인지까지 확인한다.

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
