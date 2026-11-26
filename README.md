                    # 🎵 SoundSpace — ระบบจองห้องซ้อมดนตรี

โปรเจกต์นี้พัฒนาตาม D02 หลักสูตรวิทยาศาสตรบัณฑิต สาขาวิทยาการคอมพิวเตอร์

---

## 📁 โครงสร้างโปรเจกต์

```
soundspace/
├── server.js              ← Express server หลัก
├── package.json
├── .env                   ← ตั้งค่า DB / JWT
├── config/
│   ├── db.js              ← เชื่อมต่อ MySQL
│   ├── schema.sql         ← สร้าง Database (รันซ้ำได้)
│   ├── migrate.js         ← ปรับฐานข้อมูลเดิมอัตโนมัติตอนเปิดเซิร์ฟเวอร์
│   ├── booking-rules.js   ← เวลาเปิด-ปิด / ระยะเวลาจองสูงสุด
│   ├── expireBookings.js  ← ยกเลิกการจองที่ไม่ส่งสลิปใน 30 นาที
│   ├── rateLimit.js       ← จำกัดการเดารหัสผ่าน
│   └── errors.js          ← ตอบ error โดยไม่เปิดเผยรายละเอียดภายใน
├── routes/
│   ├── auth.js            ← /api/auth (register, login, me)
│   ├── rooms.js           ← /api/rooms
│   ├── bookings.js        ← /api/bookings
│   └── admin.js           ← /api/admin
└── public/
    ├── index.html         ← หน้า Frontend
    ├── css/style.css
    ├── js/app.js
    └── uploads/           ← สลิปที่อัปโหลด
```

---

## ⚙️ วิธีติดตั้ง

### 1. ติดตั้ง dependencies
```bash
npm install
```

### 2. ตั้งค่า .env
```env
DB_HOST=localhost
DB_PORT=3306
DB_NAME=soundspace_db
PORT=3000
JWT_SECRET=your_secret_key
```
(`DB_USER` / `DB_PASSWORD` ไม่ต้องใส่เอง — ขั้นที่ 3 สร้างให้)

### 3. สร้าง Database และเชื่อมต่อ
เปิด MySQL ใน XAMPP (กด Start **ครั้งเดียว**) แล้วรัน:
```bash
npm run db:init    # สร้างฐานข้อมูล + 5 ตาราง + ห้องตัวอย่าง (รันซ้ำได้ ไม่ทับข้อมูลเดิม)
npm run db:user    # สร้างบัญชีฐานข้อมูลของแอป (soundspace_app) แล้วเขียน DB_USER / DB_PASSWORD ลง .env ให้เอง
npm run db:check   # เช็กว่าเชื่อมต่อได้และโครงสร้างครบ
```
- `db:init` และ `db:user` ใช้บัญชีผู้ดูแล `DB_ADMIN_USER` / `DB_ADMIN_PASSWORD` (ไม่ตั้ง = root ไม่มีรหัสผ่านแบบ XAMPP)
- บัญชี `soundspace_app` อ่าน/เขียนได้เฉพาะ `soundspace_db` — ลบตาราง/ฐานข้อมูล หรือเข้าฐานข้อมูลอื่นไม่ได้
- `db:user` สำรอง .env เดิมไว้เป็น `.env.backup-<เวลา>` ก่อนแก้ทุกครั้ง และรันซ้ำได้ (= เปลี่ยนรหัสผ่านใหม่)
- ฐานข้อมูลเดิมที่มีอยู่แล้ว: เปิดเซิร์ฟเวอร์ครั้งแรก ระบบจะเพิ่ม index / ตารางที่ขาดให้เอง (`config/migrate.js`)

### 4. ตั้งรหัสผ่านแอดมิน (จำเป็น)
`schema.sql` ใส่ hash ตัวอย่างให้บัญชี `admin@soundspace.com` ไว้ ซึ่ง **login ไม่ได้** ต้องตั้งรหัสผ่านจริงก่อน:
```bash
npm run admin:password -- รหัสผ่านใหม่
```

> ไฟล์ที่อัปโหลด (สลิป / PDF ประกาศ) เก็บในตาราง `files` ของฐานข้อมูล ไม่ใช่ในโฟลเดอร์
> ถ้ามีไฟล์เก่าใน `public/uploads` จากเวอร์ชันก่อน รัน `npm run files:import` ครั้งเดียวเพื่อย้ายเข้าฐานข้อมูล

### 4.1 แจ้งเตือนแอดมินผ่าน Telegram (ไม่บังคับ)
ระบบจะทักแอดมินทาง Telegram เมื่อ **มีคนจองใหม่**, **ลูกค้าส่งสลิป** (แนบรูปสลิปมาด้วย) และ **ลูกค้ายกเลิก**
1. ใน Telegram ทัก **@BotFather** → พิมพ์ `/newbot` → ตั้งชื่อ → จะได้ token มา
2. ใส่ใน `.env`:
   ```env
   TELEGRAM_BOT_TOKEN=123456:ABC-xxxx
   ```
3. เปิดแชตกับบอทตัวเองแล้วพิมพ์อะไรก็ได้ 1 ข้อความ (หรือเพิ่มบอทเข้ากลุ่มแอดมิน) แล้วรัน
   ```bash
   npm run telegram:test
   ```
   คำสั่งจะแสดงเลข Chat ID ให้ — ใส่ลง `.env` (หลายคน/หลายกลุ่มคั่นด้วย `,`)
   ```env
   TELEGRAM_CHAT_ID=123456789
   ```
4. รัน `npm run telegram:test` อีกครั้ง ถ้าได้ข้อความทดสอบใน Telegram = เรียบร้อย แล้วรีสตาร์ตเซิร์ฟเวอร์

ถ้าไม่ได้ตั้งค่า หรือ Telegram ล่ม การจองยังทำงานปกติ แค่ไม่มีแจ้งเตือน

### 5. รัน Server
```bash
# Development (auto-reload)
npm run dev

# Production
npm start
```

เปิดเบราว์เซอร์ที่ http://localhost:3000

---

## 🌐 ขึ้นเว็บจริง (ให้คนอื่นเข้าใช้ได้)
ใช้ **Aiven** (ฐานข้อมูล MySQL ฟรี) + **Render** (รันเว็บฟรี) — ไม่ต้องเปิดคอมทิ้งไว้

1. **ฐานข้อมูล** — สมัคร aiven.io → Create service → MySQL → แพ็กเกจ Free → จดค่า Host, Port, User, Password, Database (ปกติชื่อ `defaultdb`)
2. **อัปโค้ดขึ้น GitHub** — ใช้ GitHub Desktop สร้าง repository จากโฟลเดอร์นี้ (`.env` และ `node_modules` จะไม่ถูกอัปเพราะอยู่ใน `.gitignore`)
3. **เว็บ** — สมัคร render.com → New → Blueprint → เลือก repository นี้ (Render อ่าน `render.yaml` ให้เอง) → กรอก
   `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` จาก Aiven และ `ADMIN_PASSWORD` (รหัสแอดมิน 8 ตัวขึ้นไป)
4. รอ deploy เสร็จ จะได้ลิงก์ `https://soundspace-xxxx.onrender.com` ส่งให้คนอื่นใช้ได้เลย

ตอนเปิดครั้งแรก เซิร์ฟเวอร์สร้างตาราง ห้องตัวอย่าง และตั้งรหัสผ่านแอดมินจาก `ADMIN_PASSWORD` ให้เอง ไม่ต้องรันคำสั่งเพิ่ม

ข้อควรรู้ของแพ็กเกจฟรี
- Render หลับเมื่อไม่มีคนใช้ 15 นาที คนแรกที่เข้าจะรอประมาณ 1 นาที (ก่อนนำเสนอให้เปิดเว็บทิ้งไว้ก่อน)
- ระหว่างหลับ งานยกเลิกการจองอัตโนมัติไม่ได้รัน แต่ระบบเช็กซ้ำทุกครั้งก่อนจอง/ดูเวลาว่าง/ส่งสลิป ผลลัพธ์จึงยังถูกต้อง
- `/api/health` ใช้เช็กว่าเว็บและฐานข้อมูลทำงานอยู่

---

## 🔌 API Endpoints

| Method | Endpoint | คำอธิบาย | Auth |
|--------|----------|-----------|------|
| POST | /api/auth/register | สมัครสมาชิก | ❌ |
| POST | /api/auth/login | เข้าสู่ระบบ | ❌ |
| POST | /api/auth/change-password | เปลี่ยนรหัสผ่าน (ใช้อีเมล + รหัสผ่านเดิม) | ❌ |
| GET  | /api/auth/me | ข้อมูลตัวเอง | ✅ |
| GET  | /api/rooms | ดูห้องทั้งหมด | ❌ |
| GET  | /api/rooms/:id/availability?date= | เช็กเวลาว่าง | ❌ |
| GET  | /api/announcements | ข่าวประชาสัมพันธ์ (ปักหมุดขึ้นก่อน) | ❌ |
| POST | /api/bookings | จองห้อง | ✅ |
| GET  | /api/bookings/my | ประวัติการจอง | ✅ |
| PATCH | /api/bookings/:id/cancel | ยกเลิกการจอง | ✅ |
| POST | /api/bookings/:id/slip | อัปโหลดสลิป | ✅ |
| GET  | /api/admin/bookings | รายการจองทั้งหมด | 👑 Admin |
| GET  | /api/admin/summary | สถิติภาพรวม | 👑 Admin |
| GET  | /api/admin/monthly-report?month=YYYY-MM | รายงานรายเดือน (เทียบเดือนก่อน, แยกห้อง, รายวัน, ช่วงเวลา, ลูกค้าประจำ) | 👑 Admin |
| PATCH | /api/admin/bookings/:id/confirm | ยืนยันการจอง | 👑 Admin |
| POST | /api/admin/announcements | เพิ่มประกาศ (multipart: title, body, pinned, pdf) | 👑 Admin |
| PUT / DELETE | /api/admin/announcements/:id | แก้ไข (แนบ pdf ใหม่ = แทนที่, remove_pdf=1 = เอาไฟล์ออก) / ลบประกาศพร้อมไฟล์ | 👑 Admin |
| PATCH | /api/admin/rooms/:id | แก้ไขสถานะห้อง | 👑 Admin |
| GET  | /api/admin/users | รายชื่อผู้ใช้ทั้งหมด | 👑 Admin |
| PATCH | /api/admin/users/:id/password | รีเซ็ตรหัสผ่านผู้ใช้ | 👑 Admin |

---

## 🔒 ความปลอดภัยและกติกาการจอง

- รหัสผ่านเก็บเป็น **bcrypt hash เท่านั้น** แอดมินดูรหัสผ่านผู้ใช้ไม่ได้ ทำได้แค่รีเซ็ตให้ใหม่
- login / เปลี่ยนรหัสผ่าน จำกัด **10 ครั้งต่อ 15 นาทีต่อ IP**
- ข้อความจากผู้ใช้ถูก escape ก่อนแสดงผล (กัน XSS)
- สลิปรับเฉพาะ JPG / PNG / WEBP ไม่เกิน 5MB และตรวจเนื้อไฟล์ว่าเป็นรูปจริง
- จองได้ 09:00–21:00 ครั้งละ 1–3 ชั่วโมง ห้ามจองเวลาที่ผ่านไปแล้ว หรือห้องที่ปิดอยู่
- การจองห้องเดียวกันพร้อมกันใช้ transaction + row lock จึงไม่เกิดการจองซ้อน

---

## 🛠️ เทคโนโลยีที่ใช้

- **Frontend:** HTML, CSS, JavaScript (Vanilla)
- **Backend:** Node.js + Express.js
- **Database:** MySQL
- **Auth:** JWT (JSON Web Token) + bcryptjs
- **File Upload:** Multer
