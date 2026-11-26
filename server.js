const express = require('express');
const cors    = require('cors');
const path    = require('path');
const fs      = require('fs');
require('dotenv').config();

// โฟลเดอร์เก็บสลิปไม่ได้อยู่ใน git — สร้างให้เองเมื่อรันบนเซิร์ฟเวอร์ใหม่
fs.mkdirSync(path.join(__dirname, 'public', 'uploads'), { recursive: true });

const authRoutes    = require('./routes/auth');
const roomRoutes    = require('./routes/rooms');
const bookingRoutes = require('./routes/bookings');
const adminRoutes   = require('./routes/admin');
const newsRoutes    = require('./routes/announcements');
const { expireStaleBookings } = require('./config/expireBookings');
const { migrate } = require('./config/migrate');
const { filesRouter } = require('./config/fileStore');
const db = require('./config/db');

// ไม่มี JWT_SECRET = ไม่มีใคร login ได้ — หยุดพร้อมบอกสาเหตุ ดีกว่าเปิดเว็บที่พังแบบเงียบ ๆ
if (!process.env.JWT_SECRET) {
  console.error('ยังไม่ได้ตั้ง JWT_SECRET ใน .env (หรือ Environment ของโฮสต์)');
  process.exit(1);
}

const app  = express();
const PORT = process.env.PORT || 3000;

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

// Routes
app.use('/api/auth',     authRoutes);
app.use('/api/rooms',    roomRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/admin',    adminRoutes);
app.use('/api/announcements', newsRoutes);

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
