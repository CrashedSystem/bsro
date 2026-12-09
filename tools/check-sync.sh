#!/data/data/com.termux/files/usr/bin/bash
# 웹(data/meta.json, engine.js)과 APK 자산(android/app/src/main/assets)이 어긋났는지 확인한다.
# 어긋나면 exit 1 — CI 에서 "앱이 옛 데이터를 들고 배포되는" 사고를 막는다.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
APP=$(cd "$ROOT/../android/app/src/main/assets" && pwd)
fail=0

cmp -s "$ROOT/data/meta.json" "$APP/meta.json" || { echo "meta.json 다름 (웹 ↔ APK)"; fail=1; }
cmp -s "$ROOT/engine.js" "$APP/engine.js" || { echo "engine.js 다름 (웹 ↔ APK)"; fail=1; }

missing=0
for f in "$ROOT"/assets/portraits/*.png; do
  b=$(basename "$f")
  [ -f "$APP/portraits/$b" ] || { echo "APK 에 초상화 없음: $b"; missing=$((missing+1)); }
done
[ "$missing" -eq 0 ] || fail=1

if [ "$fail" -eq 0 ]; then
  echo "동기화 OK — 아직 빌드 전이면 이 결과는 '마지막 빌드 기준'입니다"
fi
exit $fail
