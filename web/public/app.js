const DEV = new URLSearchParams(location.search).has("dev");
if (DEV) document.body.classList.add("dev");
wave.innerHTML = Array.from({length:12},(_,i)=>`<i style="animation-delay:${(i*.07).toFixed(2)}s"></i>`).join("");

const W = 768, EVERY = 500, STILL = .02, SCENE = .18, ALERT = .45;   // 0.5 วิ นับจาก 'พูดจบ'
let on=false, busy=false, speaking=false, stream=null, tLast=0, prevGray=null;
let recent=[], summary="", lastSpoken="", nOk=0, nDup=0;
let gen=0, blind=false, unseen=false;       // gen: เพิ่มทุกครั้งที่หยุด -> คิวเสียงเก่าเลิกทำงานทันที
const BLIND = "มองไม่เห็นภาพ กล้องมืดหรือถูกบัง";
const UNSEEN = "มองไม่ชัด ภาพมืดหรือเบลอเกินไป";
const IAB_MSG = "เปิดในแอปนี้กล้องอาจใช้ไม่ได้ กรุณาเปิดใน Safari หรือ Chrome";

const ctx = cv.getContext("2d", { willReadFrequently:true });

// ---- เสียงไทยในเบราว์เซอร์ ----
// รายชื่อเสียงโหลดแบบ async ต้องรอ voiceschanged ไม่งั้นรอบแรกได้ลิสต์ว่าง
let voices = [], thVoice = null, unlocked = false;
function loadVoices(){
  voices = speechSynthesis?.getVoices?.() || [];
  thVoice = voices.find(v => v.lang?.toLowerCase().startsWith("th")) || null;
  return thVoice;
}
if (window.speechSynthesis){
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
}

// Android WebView (APK) ไม่มี speechSynthesis -> ใช้ปลั๊กอิน TextToSpeech ของ Capacitor แทน ถ้ามี
// หน้าเว็บที่โหลดจาก server.url ไม่มี Capacitor.Plugins.* ให้ใช้ตรง ๆ -> เรียกผ่าน nativePromise ของ bridge
const NT = () => {
  const C = window.Capacitor;
  if (C?.Plugins?.TextToSpeech) return C.Plugins.TextToSpeech;
  if (typeof C?.nativePromise !== "function" || !C.PluginHeaders?.some(h => h.name === "TextToSpeech")) return null;
  const call = m => o => C.nativePromise("TextToSpeech", m, o);
  return { speak: call("speak"), stop: call("stop"), isLanguageSupported: call("isLanguageSupported") };
};
let ntThai = null;
NT()?.isLanguageSupported?.({ lang:"th-TH" }).then(r => { ntThai = !!r.supported; }, () => {});

// iOS/Safari ต้อง speak ครั้งแรกภายใน user gesture ไม่งั้นบล็อกทุกครั้งถัดไป
function unlockSpeech(){
  if (unlocked || NT() || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0; speechSynthesis.speak(u);
  unlocked = true;
}

function voiceStatus(){
  if (NT()) return ntThai === false ? "ไม่มีเสียงไทยในเครื่อง — ติดตั้งเสียงไทยใน Google Text-to-speech" : "เสียงพูดไทยของเครื่อง";
  if (!window.speechSynthesis) return "เบราว์เซอร์นี้ไม่รองรับเสียงพูด";
  if (!voices.length) return "ยังโหลดรายชื่อเสียงไม่เสร็จ";
  if (!thVoice) return `ไม่มีเสียงไทยในเครื่อง (มี ${voices.length} เสียง) — จะพูดไม่ออก`;
  return `เสียง ${thVoice.name}`;
}

// เบราว์เซอร์ตัดเสียงถ้าข้อความยาวเกิน -> ซอยเป็นท่อน แล้วได้จังหวะหายใจด้วย
function chunk(t, max = 170) {
  const out = [];
  for (const line of String(t).split(/\n+/)) {
    let s = line.trim();
    while (s.length > max) {
      let cut = s.lastIndexOf(" ", max);
      if (cut < max * 0.5) cut = max;
      out.push(s.slice(0, cut)); s = s.slice(cut).trim();
    }
    if (s) out.push(s);
  }
  return out;
}

function speakAll(parts) {
  const list = parts.flatMap(p => (p ? chunk(p) : []));
  const nt = NT();
  if (!list.length || (!nt && !window.speechSynthesis)) return;
  if (!nt && !thVoice) loadVoices();
  const my = gen;                                // หยุดเมื่อไหร่ gen เปลี่ยน -> ท่อนที่เหลือไม่พูดต่อ
  let i = 0;
  const fail = e => {                            // interrupted/canceled = เราสั่งหยุดเอง ไม่ใช่ error
    if (my !== gen) return;
    const code = e?.error || e?.message || "";
    if (!/interrupted|canceled|cancelled/i.test(code)) paint(false, "เสียงพูดไม่ออก: " + code);
    next();
  };
  const next = () => {
    if (my !== gen) return;
    if (i >= list.length) { speaking = false; tLast = Date.now(); paint(false); return; }
    if (nt) {
      speaking = true; paint(true);
      nt.speak({ text: list[i++], lang: "th-TH", rate: 1.05, pitch: 1, volume: 1 }).then(next, fail);
      return;
    }
    const u = new SpeechSynthesisUtterance(list[i++]);
    u.lang = "th-TH"; u.rate = 1.05;
    if (thVoice) u.voice = thVoice;
    u.onstart = () => { if (my === gen) { speaking = true; paint(true); } };
    u.onend = next;
    u.onerror = fail;
    speechSynthesis.speak(u);
  };
  next();
}

const speak = t => speakAll([t]);

// ---- วัดความต่างของเฟรมในเบราว์เซอร์ ไม่เปลืองโควตา ----
function grayOf(img){
  const s = 64, h = 36, c = document.createElement("canvas");
  c.width = s; c.height = h;
  c.getContext("2d").drawImage(img, 0, 0, s, h);
  const d = c.getContext("2d").getImageData(0,0,s,h).data, g = new Uint8Array(s*h);
  for (let i=0;i<g.length;i++) g[i] = (d[i*4]*.299 + d[i*4+1]*.587 + d[i*4+2]*.114)|0;
  return g;
}
const change = (a,b) => { let s=0; for (let i=0;i<a.length;i++) s += Math.abs(a[i]-b[i]); return s/a.length/255; };

const sim = (a,b) => {                        // กันพูดซ้ำแบบหยาบ ๆ พอ
  const A=new Set(a.split(/\s+/)), B=new Set(b.split(/\s+/));
  const hit=[...A].filter(x=>B.has(x)).length;
  return hit / Math.max(A.size, B.size, 1);
};

async function start(){
  stream = await navigator.mediaDevices.getUserMedia(
    { video:{ facingMode:{ideal:"environment"}, width:{ideal:1280} }, audio:false });
  vid.srcObject = stream; await vid.play(); vid.classList.add("live");
  cv.width = W;
  tLast = 0; prevGray = null; loop();
}
function stop(){ stream?.getTracks().forEach(t=>t.stop()); stream=null;
  vid.srcObject=null; vid.classList.remove("live","sending"); speaking=false;
  gen++; blind=false; unseen=false;                    // ตัดคิวเสียงทั้งหมด (ท่อนที่รอพูดต่อจะไม่พูด)
  window.speechSynthesis?.cancel(); NT()?.stop?.().catch(() => {}); }   // cancel เฉพาะตอนหยุด

// ภาพมืดสนิท/เรียบเกิน (กล้องถูกบังหรือจอดำ) -> ห้ามส่ง Gemini เพราะมันจะแต่งเรื่องเอง
const isBlank = g => {
  let m=0; for (let i=0;i<g.length;i++) m += g[i]; m /= g.length;
  let v=0; for (let i=0;i<g.length;i++) v += (g[i]-m)**2;
  return m < 20 || Math.sqrt(v/g.length) < 3;        // mean < ~0.08 หรือ stddev แทบเป็นศูนย์
};

async function loop(){
  if (!on) return;
  const now = Date.now();
  if (!busy && !speaking && now - tLast >= EVERY){
    let g = null;
    if (vid.readyState >= 2 && vid.videoWidth){
      cv.height = Math.round(vid.videoHeight * W / vid.videoWidth);
      ctx.drawImage(vid, 0, 0, cv.width, cv.height);
      g = grayOf(cv);
    }
    if (!g || isBlank(g)){                    // วิดีโอยังไม่พร้อม หรือภาพดำ -> บอกครั้งเดียว แล้วรอภาพกลับมา
      tLast = now; prevGray = null;
      if (!blind){ blind = true; narr.textContent = BLIND; speak(BLIND); }
      paint(false, BLIND);
    } else {
    const back = blind; blind = false;
    const ch = prevGray ? change(prevGray, g) : 1;
    if ((nOk || unseen) && !back && ch < STILL){   // ภาพนิ่ง -> ไม่ต้องถาม
      tLast = now; paint(false, "ภาพนิ่ง ไม่มีอะไรใหม่");
    } else {
      prevGray = g; tLast = now; busy = true;
      vid.classList.add("sending"); sent.classList.add("on");
      setTimeout(() => { vid.classList.remove("sending"); sent.classList.remove("on"); }, 600);
      const mode = !nOk ? "first" : back ? "scene" : ch >= ALERT ? "alert" : ch >= SCENE ? "scene" : "delta";
      paint(false, "กำลังคิด…");
      try {
        const d = await analyze({ image: cv.toDataURL("image/jpeg",.8).split(",")[1],
                                  recent, summary, mode }, getKey());
        if (!on) { busy = false; return; }      // กดหยุดระหว่างรอ Gemini -> ทิ้งคำตอบ ไม่พูด
        if (d.badKey) { busy = false; badKey(); return; }
        if (d.error) { paint(false, d.error); }
        else if (d.visible === false) {          // Gemini บอกว่ามองไม่ชัด -> พูดครั้งเดียว ไม่แตะ memory
          if (!unseen){ unseen = true; narr.textContent = UNSEEN; speak(UNSEEN); }
          paint(false, DEV ? `${d._ms} ms · มองไม่ชัด` : UNSEEN);
        }
        else {
          unseen = false;
          nOk++;
          if (d.memory_th) summary = String(d.memory_th).slice(0,600);
          const n = (d.narrative_th||"").trim();
          const docText = (d.reading && d.reading.is_document) ? (d.reading.text||"").trim() : "";
          if (docText) {                        // ผู้ใช้ยกเอกสารมาให้อ่าน -> อ่านให้จบ ไม่เช็คซ้ำ
            narr.textContent = docText;
            speakAll([n, docText]);
            paint(false, DEV ? `${d._ms} ms · อ่านเอกสาร ${docText.length} ตัวอักษร` : "");
          } else if (n && !recent.some(p => sim(n,p) > .8)) {
            lastSpoken = n; recent = [...recent, n].slice(-5);
            narr.textContent = n; speak(n);
            paint(false, DEV ? `${d._ms} ms · ${mode} · เปลี่ยน ${ch.toFixed(3)}` : "");
          } else { nDup++; paint(false, DEV ? `ซ้ำ ${nDup} ครั้ง` : ""); }
        }
      } catch(e){ paint(false, "ต่อเน็ตไม่ได้"); }
      busy = false;
    }
    }
  }
  setTimeout(loop, 300);
}

function paint(speaking, hintText){
  wave.style.display = speaking ? "flex" : "none";
  label.style.display = speaking ? "none" : "block";
  label.textContent = on ? "แตะเพื่อหยุด" : "แตะเพื่อเริ่ม";
  if (hintText !== undefined) hint.textContent = hintText;
}

// ---- Gemini API key: เก็บในเครื่องนี้เท่านั้น (localStorage) ไม่ส่งไปเซิร์ฟเวอร์ของเรา ----
const KEY_NAME = "henjai_gemini_key";
const getKey = () => { try { return localStorage.getItem(KEY_NAME) || ""; } catch { return ""; } };
const setKey = k => { try { k ? localStorage.setItem(KEY_NAME, k) : localStorage.removeItem(KEY_NAME); } catch {} };
const lockUI = v => [hit, keybtn, iab, fast, narr, hint].forEach(e => { e.inert = v; });

function openKeyForm(err = ""){
  if (on){ on = false; stop(); narr.textContent = ""; }
  const k = getKey();
  kt.textContent = k ? "เปลี่ยน / ลบ Gemini API key" : "ใส่ Gemini API key ของคุณ";
  kcur.textContent = k ? `key ที่ใช้อยู่ ลงท้ายด้วย ${k.slice(-4)}` : "";
  kdel.hidden = kcancel.hidden = !k;
  kerr.textContent = err; kin.value = "";
  lockUI(true); kdlg.hidden = false; kin.focus();
}
function closeKeyForm(){
  kdlg.hidden = true; kin.value = ""; lockUI(false);
  (getKey() ? hit : keybtn).focus();
}
function badKey(){
  on = false; stop(); narr.textContent = "";
  paint(false, "API key ใช้ไม่ได้");
  openKeyForm("API key ใช้ไม่ได้ ตรวจว่าวางครบ แล้วกดบันทึกใหม่");
  setTimeout(() => speak("API key ใช้ไม่ได้"), 100);    // stop() เพิ่ง cancel() ไป ต้องรอก่อนค่อยพูด
}
kform.onsubmit = e => {
  e.preventDefault();
  const k = kin.value.trim();
  if (!k || /\s/.test(k)) { kerr.textContent = "key ต้องไม่ว่างและไม่มีช่องว่าง"; kin.focus(); return; }
  unlockSpeech(); setKey(k); closeKeyForm();
  paint(false, `บันทึก key แล้ว (ลงท้าย ${k.slice(-4)}) แตะหน้าจอเพื่อเริ่ม`);
};
kdel.onclick = () => { setKey(""); openKeyForm(); paint(false, "ลบ key แล้ว"); };
kcancel.onclick = closeKeyForm;
kdlg.onkeydown = e => { if (e.key === "Escape" && getKey()) closeKeyForm(); };
keybtn.onclick = () => openKeyForm();

// ---- เบราว์เซอร์ในแอป (Instagram, Facebook, LINE ฯลฯ) กล้องมักใช้ไม่ได้/เป็นจอดำ ----
const IAB = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|\bLine\/|MicroMessenger|TikTok|musical_ly|BytedanceWebview|Snapchat|KAKAOTALK|Pinterest/i
  .test(navigator.userAgent);
if (IAB){
  iab.hidden = false;
  iabcopy.onclick = async () => {
    const url = location.origin + "/";
    try { await navigator.clipboard.writeText(url); iabcopy.textContent = "คัดลอกแล้ว"; }
    catch {
      const t = document.createElement("textarea"); t.value = url; document.body.append(t); t.select();
      let ok = false; try { ok = document.execCommand("copy"); } catch {}
      t.remove(); iabcopy.textContent = ok ? "คัดลอกแล้ว" : url;
    }
  };
}

hit.onclick = async () => {
  unlockSpeech();                             // ต้องเรียกใน gesture เท่านั้น
  if (on){
    on = false; stop(); narr.textContent = "";
    paint(false, "แตะหน้าจอเพื่อเริ่ม");
    setTimeout(() => speak("หยุดแล้ว"), 100);   // stop() เพิ่ง cancel() ไป ต้องรอก่อนค่อยพูด
    return;
  }
  if (!getKey()) { openKeyForm(); return; }
  if (IAB) speak(IAB_MSG);
  try {
    on=true; paint(false,"กำลังเปิดกล้อง…");
    await start();
    if (!blind) narr.textContent="กำลังดูสิ่งรอบตัว…";
    speak("เริ่มทำงาน");                       // พิสูจน์ว่าเสียงออกได้ ไม่ต้องรอ Gemini
    paint(false, DEV ? voiceStatus() : "");
  } catch(e){ on=false; paint(false,"เปิดกล้องไม่ได้ — ต้องอนุญาตกล้อง และต้องเป็น https"); }
};

// ปุ่มทดสอบเสียงอย่างเดียว แยกจากกล้องและ Gemini
addEventListener("keydown", e => {                         // ทางลัดทดสอบเสียง: ไม่ทำงานตอนพิมพ์ในช่องกรอก หรือมีปุ่ม modifier
  const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  if (e.key === "s" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && kdlg.hidden) { unlockSpeech(); speak("ทดสอบเสียงภาษาไทย"); }
});
paint(false, "แตะหน้าจอเพื่อเริ่ม");
setTimeout(() => { if (!on && kdlg.hidden) hint.textContent = voiceStatus(); }, 800);
if (!getKey()) openKeyForm();                  // เปิดครั้งแรกยังไม่มี key -> ขึ้นฟอร์มทันที
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
