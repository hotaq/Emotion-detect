# เห็นใจ · HENJAI — เวอร์ชัน Vercel

Gemini อย่างเดียว ไม่มีโมเดลในเครื่อง — เว็บเป็นไฟล์ static บน Vercel ไม่มีเซิร์ฟเวอร์ของเรา
**ผู้ใช้แต่ละคนใส่ Gemini API key ของตัวเอง** (เก็บใน localStorage ของเครื่อง ส่งตรงไป Google ด้วย header `x-goog-api-key`)

## deploy
```bash
npm i -g vercel        # ครั้งแรกเท่านั้น
cd web
vercel                 # deploy preview
vercel --prod          # ขึ้นจริง
```
ไม่ต้องตั้ง env ใด ๆ บน Vercel (ไม่มี API key ฝั่งเซิร์ฟเวอร์)

`?dev=1` ต่อท้าย URL = โชว์เวลา/โหมด/ค่าความเปลี่ยนแปลง + ภาพกล้องมุมล่างขวา

## ทำไมต้องกลับด้านสถาปัตยกรรม

| | เครื่องตัวเอง (`poc/`) | Vercel (`web/`) |
|---|---|---|
| กล้อง | OpenCV ฝั่งเซิร์ฟเวอร์ | **getUserMedia ในเบราว์เซอร์** |
| วิดีโอ | MJPEG stream | ไม่ต้องส่ง อยู่ในเครื่องผู้ใช้อยู่แล้ว |
| วัดภาพเปลี่ยน | numpy | **canvas 64x36 ใน JS** |
| ความจำ | ตัวแปรใน Session | **เก็บ recent[] + summary ในเบราว์เซอร์ ใส่ใน prompt ทุกครั้ง** |
| กันพูดซ้ำ | difflib | เทียบคำซ้ำใน JS |
| เสียงไทย | edge-tts + afplay | **speechSynthesis ของเบราว์เซอร์** |
| สายเร็ว FER+Pose | 110 ms | **ไม่มี** — torch+ultralytics ใหญ่เกินลิมิต Vercel |

ไม่มี process ค้างบนเซิร์ฟเวอร์ — ความจำและการเรียก Gemini (`public/gemini.js`) อยู่ฝั่งเบราว์เซอร์ทั้งหมด

## ที่หายไปเทียบกับ poc/
- **สายเร็ว 110 ms** (FER + YOLO11-Pose) — เหลือแค่ Gemini ~2.9 วิ
- ทำงานตอนเน็ตหลุดไม่ได้
- YOLO overlay หน้า /dev

## ที่ได้เพิ่ม
- เปิดจากมือถือได้ทันที ใช้กล้องหลัง (`facingMode: environment`)
- key อยู่ในเครื่องผู้ใช้เท่านั้น ไม่ผ่านเซิร์ฟเวอร์ของเรา (CSP ใน `vercel.json` อนุญาตเชื่อมต่อเฉพาะ `generativelanguage.googleapis.com`)
- ติดตั้งเป็นแอปได้ (PWA: `manifest.webmanifest` + `sw.js` ที่เก็บเฉพาะหน้าเว็บ ไม่เก็บคำขอไป Gemini)
- ไม่ต้องลง python/torch/opencv อะไรเลย

## ข้อควรระวัง
- **ต้องเป็น https** ไม่งั้น `getUserMedia` ไม่ทำงาน (Vercel ให้ https อยู่แล้ว · localhost ก็ได้)
- เสียงไทยขึ้นกับเครื่องผู้ใช้ — iOS/macOS มี Kanya, Android ส่วนใหญ่มี, Windows อาจไม่มี
- ต้องแตะหน้าจอก่อนเสียงถึงจะออก (นโยบาย autoplay ของเบราว์เซอร์)
- แต่ละคนใช้โควตา free tier ของ key ตัวเอง (ราว 500 ครั้ง/วัน · ถามทุก 5 วิ = ใช้ได้ ~40 นาที/วัน)
- เปิดในเบราว์เซอร์ของแอปอื่น (Instagram, LINE ฯลฯ) กล้องมักใช้ไม่ได้ — แอปจะเตือนให้เปิดใน Safari/Chrome
