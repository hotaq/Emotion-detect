#!/usr/bin/env bash
# ทดสอบตรรกะของ smoke.sh ด้วย adb ปลอม (ไม่ต้องมี emulator): DNS ไม่มา, หน้า error + retry, หน้าว่าง, แอปตาย
# ใช้: bash .github/scripts/test-smoke.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"

cat >"$TMP/bin/adb" <<'FAKE'
#!/usr/bin/env bash
# adb ปลอม: พฤติกรรมกำหนดด้วย env ของเทสต์ (FAKE_DIR เก็บตัวนับ)
d="$FAKE_DIR"; inc() { local n; n=$(cat "$d/$1" 2>/dev/null || echo 0); echo $((n+1)) >"$d/$1"; }
cnt() { cat "$d/$1" 2>/dev/null || echo 0; }
case "$1" in
  install) exit 0 ;;
  exec-out)
    case "$2" in
      screencap) printf '\x89PNG fake' ;;
      cat) # หน้าที่เห็น ขึ้นกับครั้งที่เปิดแอป (starts) และ FAKE_PAGES เช่น "error,ok"
        IFS=, read -ra pages <<<"$FAKE_PAGES"; i=$(( $(cnt starts) - 1 )); (( i >= ${#pages[@]} )) && i=$(( ${#pages[@]} - 1 ))
        case "${pages[$i]}" in
          ok) echo '<node text="ใส่ Gemini API key ของคุณ" />' ;;
          error) echo '<node text="Webpage not available" /><node text="net::ERR_NAME_NOT_RESOLVED" />' ;;
          blank) echo '<node text="" />' ;;
        esac ;;
    esac ;;
  shell)
    case "$2" in
      ping) inc pings
            if (( $(cnt pings) > ${FAKE_DNS_AFTER:-0} )); then echo "PING henjai.vercel.app (76.76.21.21) 56(84) bytes of data."; else echo "ping: unknown host henjai.vercel.app"; exit 1; fi ;;
      am) if [[ $3 == start ]]; then inc starts; fi ;;
      uiautomator) [[ -n "${FAKE_NO_DUMP:-}" ]] && exit 1; echo "UI hierchary dumped to: /sdcard/smoke-ui.xml" ;;
      pidof) [[ -n "${FAKE_DEAD:-}" ]] && exit 1; echo 1234 ;;
      dumpsys) echo "android.permission.INTERNET: granted=true"; echo "android.permission.CAMERA: granted=false" ;;
    esac ;;
esac
FAKE
chmod +x "$TMP/bin/adb"

fails=0
run() { # name expected_exit "env..." [grep-in-output]
  local name=$1 want=$2 envs=$3 pat=${4:-}
  local w="$TMP/w-$name"; mkdir -p "$w/fake"; : >"$w/henjai.apk"
  local out rc
  local -a ev; read -ra ev <<<"$envs"  # "A=1 B=2" -> ["A=1","B=2"]
  out=$(cd "$w" && env FAKE_DIR="$w/fake" SMOKE_DNS_TIMEOUT=2 SMOKE_LOAD_TIMEOUT=2 SMOKE_POLL=0.2 "${ev[@]}" PATH="$TMP/bin:$PATH" bash "$HERE/smoke.sh" 2>&1); rc=$?
  local ok=1
  [[ $rc == "$want" ]] || ok=0
  [[ -z $pat ]] || grep -qE "$pat" <<<"$out" || ok=0
  if [[ $ok == 1 ]]; then echo "PASS $name"; else echo "FAIL $name (exit $rc, want $want)"; echo "    ${out//$'\n'/$'\n'    }"; fails=$((fails+1)); fi
  LAST_DIR="$w"
}
have() { local n=0 f; for f in "$@"; do [[ -s "$LAST_DIR/$f" ]] && n=$((n+1)); done; echo $n; }
starts() { cat "$LAST_DIR/fake/starts" 2>/dev/null || echo 0; }
check() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; fails=$((fails+1)); fi; }

run ok 0 "FAKE_PAGES=ok FAKE_DNS_AFTER=2" "OK: page loaded"
check "ok: one launch" "$(starts)" 1
check "ok: screenshot + ui dump kept" "$(have smoke-launch.png smoke-ui.xml)" 2

run dns_never 1 "FAKE_PAGES=ok FAKE_DNS_AFTER=999" "cannot resolve henjai.vercel.app"
check "dns_never: app never launched" "$(starts)" 0

run error_then_ok 0 "FAKE_PAGES=error,ok" ""
check "error_then_ok: relaunched once" "$(starts)" 2
check "error_then_ok: failed attempt kept as evidence" "$(have smoke-attempt1.png smoke-attempt1.xml)" 2

run error_twice 1 "FAKE_PAGES=error,error" "Android error page"
check "error_twice: exactly 2 launches" "$(starts)" 2

run blank_page 1 "FAKE_PAGES=blank" "no page text found"
check "blank_page: retried once" "$(starts)" 2

run dump_never_works 1 "FAKE_PAGES=ok FAKE_NO_DUMP=1" "no page text found"

run app_dead 1 "FAKE_PAGES=ok FAKE_DEAD=1" ""

echo
if (( fails == 0 )); then echo "all smoke tests passed"; else echo "$fails smoke test(s) FAILED"; exit 1; fi
