const express = require('express');
const cors    = require('cors');
const path    = require('path');
const fs      = require('fs');
require('dotenv').config();

const authRoutes   = require('./routes/auth');
const roomRoutes    = require('./routes/rooms');
const bookingRoutes = require('./routes/bookings');
const adminRoutes   = require('./routes/admin');
const notifyRoutes  = require('./routes/notifications');
const popupRoutes   = require('./routes/popup');
const { expireStaleBookings } = require('./config/expireBookings');
const { migrate } = require('./config/migrate');
const { filesRouter, SLIP_DIR, ANNOUNCE_DIR, POPUP_DIR, PAYMENT_DIR } = require('./config/fileStore');

// โฟลเดอร์สำเนาไฟล์อัปโหลดไม่ได้อยู่ใน git — สร้างให้เองเมื่อรันบนเครื่อง/เซิร์ฟเวอร์ใหม่
for (const dir of [SLIP_DIR, ANNOUNCE_DIR, POPUP_DIR, PAYMENT_DIR]) fs.mkdirSync(dir, { recursive: true });
const db = require('./config/db');

// ไม่มี JWT_SECRET = ไม่มีใคร login ได้ — หยุดพร้อมบอกสาเหตุ ดีกว่าเปิดเว็บที่พังแบบเงียบ ๆ
if (!process.env.JWT_SECRET) {
  console.error('ยังไม่ได้ตั้ง JWT_SECRET ใน .env (หรือ Environment ของโฮสต์)');
  process.exit(1);
}

const app  = express();
const PORT = process.env.PORT || 5200;

// ถ้า deploy หลัง proxy (Render, Railway, Nginx ฯลฯ) ให้ req.ip เป็น IP จริงของผู้ใช้ — ใช้กับ rate limit
app.set('trust proxy', 1);

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(filesRouter);  // ไฟล์อัปโหลดที่เก็บในฐานข้อมูล (/uploads/...)

// ให้โฮสต์ (เช่น Render) เช็กว่าเว็บและฐานข้อมูลยังทำงานอยู่
app.get('/api/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false, message: 'เชื่อมต่อฐานข้อมูลไม่ได้' });
  }
});

// ค่าที่หน้าเว็บต้องรู้: เวลาเปิด-ปิด กติกาการจอง และช่องทางโอนเงิน (ตั้งใน .env — ไม่ตั้งก็ไม่แสดง)
const { OPEN_HOUR, CLOSE_HOUR, MAX_DURATION_HRS } = require('./config/booking-rules');
const { SLIP_DEADLINE_MINUTES } = require('./config/expireBookings');
app.get('/api/config', (req, res) => {
  const env = k => String(process.env[k] || '').trim();
  res.json({
    open_hour: OPEN_HOUR,
    close_hour: CLOSE_HOUR,
    max_duration_hrs: MAX_DURATION_HRS,
    slip_deadline_minutes: SLIP_DEADLINE_MINUTES,
    payment: {
      bank: env('PAYMENT_BANK'),
      account_no: env('PAYMENT_ACCOUNT_NO'),
      account_name: env('PAYMENT_ACCOUNT_NAME'),
      promptpay: env('PAYMENT_PROMPTPAY')
    },
    contact: { phone: env('SHOP_PHONE'), line: env('SHOP_LINE') },
    email_enabled: !!env('SMTP_HOST')
  });
});

// Routes
app.use('/api/auth',     authRoutes);
app.use('/api/rooms',    roomRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/admin',    adminRoutes);
app.use('/api/notifications', notifyRoutes);
app.use('/api/popup',    popupRoutes);
app.use('/api/pay-images', require('./routes/payImages'));

// API ที่ไม่มีอยู่ (เช่น /api/announcements ของระบบประกาศที่เอาออกแล้ว) → 404 แทนการส่งหน้าเว็บกลับไป
app.use('/api', (req, res) => res.status(404).json({ message: 'ไม่พบ API นี้' }));

// Serve frontend
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ตรวจการจองที่ไม่อัปโหลดสลิปเกินเวลาทุก 1 นาที
function runExpireJob() {
  expireStaleBookings().catch(err => console.error('Expire job failed:', err.message));
}

// เตรียมตารางให้พร้อมก่อน แล้วค่อยเปิดรับผู้ใช้ (ฐานข้อมูลใหม่บนคลาวด์จะถูกสร้างตารางให้อัตโนมัติ)
migrate()
  .catch(err => console.error('Migration failed:', err.message))
  .finally(() => {
    app.listen(PORT, () => {
      console.log(`SoundSpace server running at http://localhost:${PORT}`);
    });
    runExpireJob();
    setInterval(runExpireJob, 60 * 1000);
  });
