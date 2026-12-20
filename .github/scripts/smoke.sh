#!/usr/bin/env bash
# ติดตั้ง APK บน emulator -> รอ DNS -> เปิดแอป -> เช็กว่าหน้าเว็บโหลดจริง -> เก็บภาพ + UI dump เป็นหลักฐาน
# ผ่านได้ก็ต่อเมื่อเห็นข้อความของหน้าเว็บ (ไม่ใช่แค่ process ยังอยู่) ถ้าเจอหน้า error ของ WebView จะเปิดใหม่ 1 ครั้ง
# ปรับเวลาได้ด้วย env (ใช้ในเทสต์): SMOKE_HOST SMOKE_DNS_TIMEOUT SMOKE_LOAD_TIMEOUT SMOKE_POLL
set -euo pipefail

PKG=app.henjai
HOST="${SMOKE_HOST:-henjai.vercel.app}"
DNS_TIMEOUT="${SMOKE_DNS_TIMEOUT:-90}"
LOAD_TIMEOUT="${SMOKE_LOAD_TIMEOUT:-45}"
POLL="${SMOKE_POLL:-3}"
# หน้าแรกของแอปตอนยังไม่มี key คือฟอร์ม "ใส่ Gemini API key" (ใช้ข้อความ ASCII กัน encoding เพี้ยน)
OK_RE='Gemini API key|Google AI Studio'
# หน้า error ของ Android WebView เช่น "Webpage not available ... net::ERR_NAME_NOT_RESOLVED"
BAD_RE='Webpage not available|net::ERR_|ERR_[A-Z_]{6,}'

log() { echo "smoke: $*"; }

adb install -r henjai.apk

# 1) emulator เพิ่งบูตมักยังไม่มี DNS: รอจน resolve ชื่อได้ ถ้าไม่ได้ให้ล้มพร้อมข้อความชัด
# ping ใช้แค่ตรวจว่าชื่อ resolve ได้ (บรรทัด "PING host (ip)") ไม่ต้องให้ ICMP ตอบกลับ
wait_dns() {
  local start=$SECONDS out=""
  while :; do
    out=$(adb shell ping -c1 -W2 "$HOST" 2>&1 || true)
    if grep -qE '^PING .*\([0-9a-fA-F.:]+\)' <<<"$out"; then
      log "DNS ok for $HOST after $((SECONDS - start))s"
      return 0
    fi
    if (( SECONDS - start >= DNS_TIMEOUT )); then
      log "FAIL: emulator cannot resolve $HOST after ${DNS_TIMEOUT}s (no DNS). Last ping output: ${out//$'\n'/ | }"
      return 1
    fi
    sleep "$POLL"
  done
}
wait_dns || exit 1

# 2) เปิดแอปแล้วดูข้อความในหน้า (uiautomator) แทนการเช็กแค่ pidof
ui_dump() { # $1 = ไฟล์ปลายทาง; ล้มเหลวชั่วคราวได้ (ระบบยังไม่ idle) ให้ลองใหม่รอบหน้า
  adb shell uiautomator dump /sdcard/smoke-ui.xml >/dev/null 2>&1 || return 1
  adb exec-out cat /sdcard/smoke-ui.xml >"$1" 2>/dev/null || return 1
  [[ -s "$1" ]]
}

state="timeout"
for attempt in 1 2; do
  log "launch attempt $attempt"
  adb shell am force-stop "$PKG"
  adb shell am start -W -n "$PKG/.MainActivity"
  state="timeout"
  rm -f smoke-ui.xml
  deadline=$((SECONDS + LOAD_TIMEOUT))
  while (( SECONDS < deadline )); do
    sleep "$POLL"
    if ui_dump smoke-ui.xml; then
      if grep -qE "$BAD_RE" smoke-ui.xml; then state=error; break; fi
      if grep -qE "$OK_RE" smoke-ui.xml; then state=ok; break; fi
    fi
  done
  adb exec-out screencap -p >smoke-launch.png
  log "attempt $attempt: $state"
  [[ $state == ok ]] && break
  # เก็บหลักฐานของรอบที่ล้มไว้ด้วย
  cp smoke-launch.png "smoke-attempt$attempt.png"
  [[ -f smoke-ui.xml ]] && cp smoke-ui.xml "smoke-attempt$attempt.xml"
done

if [[ $state != ok ]]; then
  case $state in
    error) log "FAIL: the app shows an Android error page (web not loaded), see smoke-launch.png" ;;
    *) log "FAIL: no page text found within ${LOAD_TIMEOUT}s (expected: $OK_RE), see smoke-launch.png" ;;
  esac
  exit 1
fi

# 3) แอปต้องยังรันอยู่ และประกาศสิทธิ์ที่ต้องใช้
adb shell pidof "$PKG"
# ขอสิทธิ์กล้องแบบ runtime ต้องผ่านเมื่อเว็บเรียก getUserMedia; ที่นี่เช็กแค่ว่าแอปประกาศสิทธิ์ CAMERA/INTERNET
adb shell dumpsys package "$PKG" | grep -E "android.permission.(CAMERA|INTERNET)"
log "OK: page loaded"
