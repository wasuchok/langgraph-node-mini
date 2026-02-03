# LangGraph Node Mini — เวอร์ชันตัวอย่าง (ภาษาไทย)

สวัสดีเพื่อน 👋

ไฟล์นี้เป็น README แบบสั้น ๆ เข้าใจง่าย เหมือนเพื่อนสอนเพื่อน สำหรับโปรเจคตัวอย่าง `langgraph-node-mini` — เป็นตัวอย่างการใช้ LangGraph + LangChain (Google Generative AI) เพื่อสร้าง Q&A flow แบบมีการแยกเส้นทาง (ง่าย/ยาก), มี in-memory cache, timeout controls และ CLI เล็ก ๆ

## สรุปสั้น ๆ

- ภาษา: Node.js (ESM)
- สิ่งที่ทำได้: วิเคราะห์คำถาม → เลือก flow (ง่าย/ยาก) → สร้างคำตอบ (สั้น/ละเอียด) → เก็บผลใน memory cache
- คุณสมบัติเด่นที่เพิ่มเข้ามา: in-memory cache, timeouts configurable, CLI (--question, --history, --clear-cache)

## ของที่ต้องมี (Prerequisites)

- Node.js >= 18 (โครงการทดสอบกับ Node.js v22)
- บัญชี Google Cloud ที่เปิดใช้งาน Generative Language API (ถ้าใช้ Google)
- ค่า environment:
  - `GOOGLE_API_KEY` (ง่ายสุด) หรือ `GOOGLE_APPLICATION_CREDENTIALS` (service account)

ถ้าต้องการใช้ .env ให้ติดตั้ง dotenv (แต่โค้ดใน repo โหลด `dotenv/config` แล้ว):

```cmd
npm install
npm i dotenv
```

(ถ้ามี `package.json` อยู่แล้ว ให้รัน `npm install` ตามปกติ)

## การตั้งค่า environment (Windows CMD)

ชั่วคราว (สำหรับเทส):

```cmd
set GOOGLE_API_KEY=your_api_key_here
node index.js --question "คืนสินค้าได้ภายในกี่วัน"
```

ถ้าจะตั้งถาวร (ต้องเปิด terminal ใหม่หลัง setx):

```cmd
setx GOOGLE_API_KEY "your_api_key_here"
```

หรือใช้ไฟล์ `.env` ที่มีบรรทัด:

```
GOOGLE_API_KEY=your_api_key_here
```

## รันแบบ CLI

คำสั่งที่มีประโยชน์:

- รันคำถาม: node index.js --question "คำถามของคุณ"
- ดู history (JSON): node index.js --history
- เคลียร์ cache: node index.js --clear-cache

ตัวอย่าง:

```cmd
set GOOGLE_API_KEY=your_api_key_here
node index.js --question "บรรพบุรุษของไก่ คืออะไร?"
node index.js --question "บรรพบุรุษของไก่ คืออะไร?"  # รอบสองจะได้จาก cache
node index.js --history
node index.js --clear-cache
```

## ตั้งค่า Timeout (ปรับได้ทาง CLI หรือ ENV)

โค้ดรองรับการกำหนด timeout เป็นมิลลิวินาทีจาก flag หรือ environment:

- `--list-timeout` หรือ env `LISTMODELS_TIMEOUT` (default: 5000)
- `--timeout` หรือ env `INVOKE_TIMEOUT` (default: 10000)
- `--simple-timeout` หรือ env `SIMPLE_TIMEOUT` (default: 8000)
- `--detailed-timeout` หรือ env `DETAILED_TIMEOUT` (default: 15000)

ตัวอย่างปรับ:

```cmd
node index.js --timeout 8000 --list-timeout 3000 --question "คืนสินค้าได้ภายในกี่วัน"
```

ถ้ารู้สึกว่าช้า ให้ลด `--timeout` ลงเพื่อให้โปรแกรมตัดการรอ แต่ระวังว่าอาจ timeout ก่อนโมเดลตอบได้

## โครงสร้างและการออกแบบ (เพื่อนอธิบายให้ฟังง่าย ๆ)

หลักการของโค้ดมี 3 ขั้นสั้น ๆ:

1. analyze: เอาคำถามไปให้ LLM วิเคราะห์ว่า "ง่าย" หรือ "ยาก"
2. generate_simple_answer / generate_detailed_answer: ตามผลการวิเคราะห์ไปยัง flow ที่เหมาะสม
3. finalize: รวบผลแล้วคืนคำตอบสุดท้าย

นอกจากนี้มี `runQuestion()` ที่เป็น wrapper รอบ ๆ graph: จะเช็ค cache ก่อน หากไม่มีถึงค่อยเรียก graph และบันทึกผลลง `memoryStore.history` และ cache

memoryStore มี 2 อย่าง:
- `cache` (Map): question -> answer
- `history` (Array): เก็บ record ของแต่ละคำถาม (question, answer, intent, model, ts, error? )

## Troubleshooting — ปัญหาทั่วไปและวิธีแก้ (แบบเพื่อนสอนเพื่อน)

- Error: Model not found / 404
  - สาเหตุ: โมเดลที่ตั้งค่า (`model`) อาจไม่รองรับ account หรือ API version
  - แก้: เรียก ListModels (`--list-timeout`) หรือใช้ `GOOGLE_API_KEY` แล้วรัน `curl "https://generativelanguage.googleapis.com/v1beta/models?key=YOUR_KEY"` เพื่อตรวจดูชื่อโมเดลที่มี

- Error: API key not found
  - ตรวจ env ให้ถูกต้อง `GOOGLE_API_KEY` หรือตั้ง `GOOGLE_APPLICATION_CREDENTIALS` สำหรับ service account

- LLM invoke timeout
  - ลดโอกาส timeout: เพิ่ม `--timeout`/`--detailed-timeout` หรือเลือกโมเดลที่เร็วกว่าจาก ListModels
  - ระบบมี cache ดังนั้นคำถามเดิมจะเร็วขึ้นเมื่อเรียกซ้ำ

- อยาก debug เพิ่ม: เปิดไฟล์ `index.js` จะมี log แบบ debug (เวลาที่ LLM ตอบกลับ)

## ถ้าจะขยายต่อ (ไอเดียเพื่อน ๆ)

- เก็บ cache แบบ persistent (ไฟล์ หรือ Redis) แทน in-memory
- เพิ่ม retry/backoff เมื่อ timeout เกิดขึ้น
- ทำให้ analyze ตอบกลับในรูปแบบที่ parse ได้ชัดเจน (เช่น JSON { difficulty: "easy" })
- เพิ่มชุด unit tests สำหรับ nodes ของ LangGraph

## License

แนะนำใช้ MIT ใส่ไฟล์ `LICENSE` ถ้าต้องการ — ถ้าให้ผม ผมจะเพิ่มให้ด้วย

## สรุปสั้น ๆ

โครงนี้ออกแบบให้เป็นตัวอย่างทำความเข้าใจ LangGraph + LLM flow แบบง่าย ๆ — ถ้าต้องการผมช่วยเพิ่ม `LICENSE`, `.gitignore`, หรือ push ขึ้น GitHub ให้ (คุณต้องระบุ remote หรือผมจะสร้างไฟล์ใน workspace ให้ก่อน)

ต้องการให้ผมสร้างไฟล์ `LICENSE` (MIT) และ `.gitignore` ที่เหมาะสมให้ด้วยไหม? หรือจะให้ผมช่วยตั้งชื่อ repo ที่จะใช้บน GitHub และสร้าง remote ให้ด้วย? บอกมาได้เลย :)