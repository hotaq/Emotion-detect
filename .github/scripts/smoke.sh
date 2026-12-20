#!/usr/bin/env bash
# ติดตั้ง APK บน emulator -> เปิดแอป -> รอโหลดเว็บ -> เก็บภาพหน้าจอ แล้วเช็กว่าแอปยังไม่ crash
set -euo pipefail
adb install -r henjai.apk
adb shell am start -W -n app.henjai/.MainActivity
sleep 20
adb exec-out screencap -p > smoke-launch.png
adb shell pidof app.henjai
# ขอสิทธิ์กล้องแบบ runtime ต้องผ่านเมื่อเว็บเรียก getUserMedia; ที่นี่เช็กแค่ว่าแอปประกาศสิทธิ์ CAMERA/INTERNET
adb shell dumpsys package app.henjai | grep -E "android.permission.(CAMERA|INTERNET)"
