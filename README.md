# brawlpicker — bsro ↔ Android 연동 통합

브롤스타즈 경쟁전 밴픽 도우미. **데이터는 하나(`data/meta.json`)**, **공식은 하나**
(`engine.js` ↔ `Engine.kt`), **초상화는 하나**(`assets/portraits/{공식ID}.png`)를 웹과 앱이 함께 쓴다.

```
brawlpicker/
├─ bsro/                        # 웹 + 단일 데이터 소스 (GitHub Pages 루트)
│  ├─ index.html  engine.js  app.js
│  ├─ data/meta.json            # 24맵 × 109종 승률·상성·시너지·빌드 (자동 생성)
│  ├─ data/curated-ko.json      # 한국어 공식명 1:1 매핑 (발번역 금지 원칙)
│  ├─ assets/portraits/*.png    # 109개 초상화 (공식 ID 파일명)
│  ├─ tools/build-meta.mjs      # Draft Lookout + 매핑 → meta.json
│  ├─ tools/validate.mjs        # 무결성 검사 (CI)
│  ├─ tools/check-sync.sh       # 웹 ↔ APK 자산 어긋남 검사
│  └─ .github/workflows/update-data.yml
├─ android/                     # Kotlin 앱 (오버레이 + 단독 모드)
│  ├─ build.sh                  # kotlinc → d8 → aapt2 → apksigner (Gradle 없음)
│  ├─ app/src/main/kotlin/…
│  ├─ tools/parity.sh           # JS ↔ Kotlin 15,696점 대조
│  └─ tools/calibrate-matcher.mjs
└─ docs/                        # engine-spec / meta-schema / overlay-design
```

## 웹

```bash
cd bsro
node tools/build-meta.mjs        # Draft Lookout + 초상화로 meta.json 갱신
node tools/validate.mjs
node tools/test-web.mjs          # jsdom 통합 테스트 (tools/package.json devDeps)
python3 -m http.server 8000      # 로컬 확인 → http://localhost:8000
```

GitHub Pages 는 **main 브랜치 루트**를 그대로 배포한다(빌드 산출물 없음).
`.github/workflows/update-data.yml` 이 6시간마다 `meta.json` 을 갱신·커밋한다.

> 배포 전에는 `https://crashedsystem.github.io/bsro/data/meta.json` 이 404 다.
> 이때 앱은 번들된 `assets/meta.json` 으로 정상 동작하고, 갱신만 조용히 건너뛴다.
> 한 번 push 해 두면 이후로는 앱 재배포 없이 데이터가 따라온다.

## Android

```bash
cd android
KOTLIN_HOME=../.tools/kotlinc ./build.sh        # → build/brawlpicker.apk
KOTLIN_HOME=../.tools/kotlinc bash tools/parity.sh   # JS ↔ Kotlin 대조
KOTLIN_HOME=../.tools/kotlinc ./tools/test.sh        # 로직/보드 테스트
```

### 두 가지 사용 방식

1. **[밴픽] 탭 — 단독 모드 (기본)**: 오버레이 권한 없이 앱만으로 완전 동작.
   맵 선택 → 밴/아군/상대 입력 → 추천 3픽·상위 3인 조합. 검색·역할 필터·밴 추천·상태 저장 포함.
2. **[오버레이] 탭**: 게임 위에 떠서 밴픽 화면을 자동으로 읽는다.
   `docs/overlay-design.md` 참고.

### 빌드 도구 메모

이 저장소에는 Gradle/AGP 를 쓰지 않는다. 플랫폼 도구를 직접 호출한다
(`aapt2 → kotlinc → d8 → apksigner`). Compose 대신 플랫폼 View 로 UI 를 그렸다
(오프라인 환경에서 AGP+Compose 의존성을 받을 수 없어서다). 언어는 Kotlin 이다.
Kotlin 컴파일러는 `../.tools/kotlinc` 에 있다(`tools/fetch-kotlinc.sh` 로 재설치 가능).

## 일치 보장

| 검사 | 범위 |
|---|---|
| `android/tools/parity.sh` | 전 브롤러 × 24맵 × 선픽/후픽 × 초안 3종 = **15,696점**, 오차 1e-9 |
| `bsro/tools/test-web.mjs` | jsdom 으로 실제 화면 렌더·입력·검색·필터 |
| `android/tools/test.sh` | 맵 화이트리스트·표시 포맷·단독 보드 동작 |
| `bsro/tools/validate.mjs` | 스키마 불변 조건 + 초상화 존재 |
| `bsro/tools/check-sync.sh` | 웹 자산 ↔ APK 자산 동일성 |

## 데이터 출처

- 로스터/공식 ID: `draftlookout.com/brawlers`
- 맵별 승률·표본: `draftlookout.com/maps` (Legendary+ 랭크전)
- 초상화: `draftlookout.com/assets/brawlers/{공식ID}.png`
- 한국어 공식명: `data/curated-ko.json` (수동 검증, 기계번역 금지)
