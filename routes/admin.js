const express = require('express');
const bcrypt  = require('bcryptjs');
const db      = require('../config/db');
const { authMiddleware } = require('./auth');
const { serverError }    = require('../config/errors');
const { OPEN_HOUR, CLOSE_HOUR, ALL_SLOTS, todayInBangkok } = require('../config/booking-rules');
const { uploadPdf, removePdf, originalName } = require('../config/pdfUpload');
const router  = express.Router();

// Middleware: เฉพาะ Admin
function adminOnly(req, res, next) {
  if (req.user.role !== 'admin')
    return res.status(403).json({ message: 'สงวนสิทธิ์สำหรับผู้ดูแลระบบ' });
  next();
}

// GET /api/admin/bookings — ดูการจองทั้งหมด
router.get('/bookings', authMiddleware, adminOnly, async (req, res) => {
  const { status, date } = req.query;
  let query = `SELECT b.*, u.name AS user_name, u.phone, r.name AS room_name
               FROM bookings b
               JOIN users u ON b.user_id = u.id
               JOIN rooms r ON b.room_id = r.id
               WHERE 1=1`;
  const params = [];

  if (status) { query += ' AND b.status = ?'; params.push(status); }
  if (date)   { query += ' AND b.booking_date = ?'; params.push(date); }

  query += ' ORDER BY b.booking_date DESC, b.start_time ASC';

  try {
    const [rows] = await db.query(query, params);
    res.json(rows);
  } catch (err) {
    serverError(res, err, 'admin/bookings');
  }
});

// PATCH /api/admin/bookings/:id/confirm — ยืนยันการจอง (เฉพาะที่ยังรอยืนยันอยู่)
router.patch('/bookings/:id/confirm', authMiddleware, adminOnly, async (req, res) => {
  try {
    const [rows] = await db.query('SELECT status FROM bookings WHERE id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ message: 'ไม่พบการจองนี้' });
    if (rows[0].status === 'cancelled')
      return res.status(400).json({ message: 'การจองนี้ถูกยกเลิกแล้ว ยืนยันไม่ได้' });
    if (rows[0].status === 'confirmed')
      return res.status(400).json({ message: 'การจองนี้ยืนยันไปแล้ว' });

    // เงื่อนไข status = 'pending' กันกรณีถูกยกเลิกระหว่างที่แอดมินกำลังกดยืนยัน
    const [result] = await db.query(
      "UPDATE bookings SET status = 'confirmed' WHERE id = ? AND status = 'pending'",
      [req.params.id]
    );
    if (!result.affectedRows)
      return res.status(409).json({ message: 'สถานะการจองเปลี่ยนไปแล้ว กรุณารีเฟรชหน้า' });
    res.json({ message: 'ยืนยันการจองสำเร็จ' });
  } catch (err) {
    serverError(res, err, 'admin/confirm');
  }
});

// GET /api/admin/summary — สถิติภาพรวม
router.get('/summary', authMiddleware, adminOnly, async (req, res) => {
  try {
    const [[{ total }]]     = await db.query("SELECT COUNT(*) AS total FROM bookings WHERE status != 'cancelled'");
    const [[{ revenue }]]   = await db.query("SELECT SUM(total_price) AS revenue FROM bookings WHERE status = 'confirmed'");
    const [[{ pending }]]   = await db.query("SELECT COUNT(*) AS pending FROM bookings WHERE status = 'pending'");
    const [[{ members }]]   = await db.query("SELECT COUNT(*) AS members FROM users WHERE role = 'user'");

    res.json({ total_bookings: total, confirmed_revenue: revenue || 0, pending_bookings: pending, total_members: members });
  } catch (err) {
    serverError(res, err, 'admin/summary');
  }
});

// GET /api/admin/daily-summary — สรุปค่าใช้จ่าย (รายได้) รายวัน
router.get('/daily-summary', authMiddleware, adminOnly, async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT booking_date,
              COUNT(*) AS total_bookings,
              SUM(total_price) AS revenue
       FROM bookings
       WHERE status = 'confirmed'
       GROUP BY booking_date
       ORDER BY booking_date DESC
       LIMIT 30`
    );
    res.json(rows);
  } catch (err) {
    serverError(res, err, 'admin/daily-summary');
  }
});

// เดือนในรูปแบบ YYYY-MM → { start, end } (end คือวันแรกของเดือนถัดไป) และจำนวนวันในเดือน
function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const pad  = n => String(n).padStart(2, '0');
  const next = m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
  const prev = m === 1  ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
  return { start: `${month}-01`, end: `${next}-01`, prev, days: new Date(Date.UTC(y, m, 0)).getUTCDate() };
}

async function monthTotals(start, end) {
  const [[t]] = await db.query(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(status = 'confirmed'), 0) AS confirmed,
            COALESCE(SUM(status = 'pending'), 0)   AS pending,
            COALESCE(SUM(status = 'cancelled'), 0) AS cancelled,
            COALESCE(SUM(CASE WHEN status = 'confirmed' THEN total_price  END), 0) AS revenue,
            COALESCE(SUM(CASE WHEN status = 'confirmed' THEN duration_hrs END), 0) AS hours
     FROM bookings WHERE booking_date >= ? AND booking_date < ?`,
    [start, end]
  );
  const [[{ members }]] = await db.query(
    "SELECT COUNT(*) AS members FROM users WHERE role = 'user' AND created_at >= ? AND created_at < ?",
    [start, end]
  );
  return {
    total: Number(t.total), confirmed: Number(t.confirmed), pending: Number(t.pending),
    cancelled: Number(t.cancelled), revenue: Number(t.revenue), hours: Number(t.hours),
    new_members: Number(members)
  };
}

// GET /api/admin/monthly-report?month=YYYY-MM — รายงานรายเดือน (นับตามวันที่ใช้ห้อง)
router.get('/monthly-report', authMiddleware, adminOnly, async (req, res) => {
  const month = req.query.month || todayInBangkok().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    return res.status(400).json({ message: 'รูปแบบเดือนต้องเป็น YYYY-MM' });

  const { start, end, prev, days } = monthRange(month);
  const prevRange = monthRange(prev);

  try {
    const [current, previous] = await Promise.all([
      monthTotals(start, end),
      monthTotals(prevRange.start, prevRange.end)
    ]);

    const [rooms] = await db.query(
      `SELECT r.id, r.name,
              COUNT(b.id) AS bookings,
              COALESCE(SUM(b.duration_hrs), 0) AS hours,
              COALESCE(SUM(b.total_price), 0)  AS revenue
       FROM rooms r
       LEFT JOIN bookings b ON b.room_id = r.id AND b.status = 'confirmed'
                           AND b.booking_date >= ? AND b.booking_date < ?
       GROUP BY r.id, r.name
       ORDER BY revenue DESC, r.id`,
      [start, end]
    );

    const [confirmedRows] = await db.query(
      `SELECT booking_date, start_time, duration_hrs, total_price
       FROM bookings
       WHERE status = 'confirmed' AND booking_date >= ? AND booking_date < ?`,
      [start, end]
    );

    const [topCustomers] = await db.query(
      `SELECT u.name, COUNT(*) AS bookings,
              SUM(b.duration_hrs) AS hours, SUM(b.total_price) AS spent
       FROM bookings b JOIN users u ON b.user_id = u.id
       WHERE b.status = 'confirmed' AND b.booking_date >= ? AND b.booking_date < ?
       GROUP BY u.id, u.name
       ORDER BY spent DESC
       LIMIT 5`,
      [start, end]
    );

    // รายวัน / ชั่วโมงที่ใช้ห้อง (นับทุกชั่วโมงที่จองครอบคลุม) / วันในสัปดาห์
    const daily    = Array.from({ length: days }, (_, i) => ({ day: i + 1, bookings: 0, revenue: 0 }));
    const byHour   = Object.fromEntries(ALL_SLOTS.map(s => [Number(s.slice(0, 2)), 0]));
    const byWeekday = [0, 0, 0, 0, 0, 0, 0];  // 0 = อาทิตย์
    for (const b of confirmedRows) {
      const d = daily[Number(b.booking_date.slice(8, 10)) - 1];
      d.bookings += 1;
      d.revenue  += Number(b.total_price);
      const startHour = Number(b.start_time.slice(0, 2));
      for (let h = startHour; h < startHour + b.duration_hrs; h++) if (h in byHour) byHour[h] += 1;
      byWeekday[new Date(b.booking_date + 'T00:00:00Z').getUTCDay()] += b.duration_hrs;
    }

    const roomCapacityHrs = days * (CLOSE_HOUR - OPEN_HOUR);
    res.json({
      month, prev_month: prev, days_in_month: days, hours_per_day: CLOSE_HOUR - OPEN_HOUR,
      current, previous,
      rooms: rooms.map(r => ({
        name: r.name, bookings: Number(r.bookings), hours: Number(r.hours), revenue: Number(r.revenue),
        occupancy: roomCapacityHrs ? Number(r.hours) / roomCapacityHrs : 0
      })),
      daily,
      by_hour: Object.entries(byHour).map(([hour, count]) => ({ hour: Number(hour), count })),
      by_weekday: byWeekday,
      top_customers: topCustomers.map(c => ({
        name: c.name, bookings: Number(c.bookings), hours: Number(c.hours), spent: Number(c.spent)
      }))
    });
  } catch (err) {
    serverError(res, err, 'admin/monthly-report');
  }
});

// GET /api/admin/users — รายชื่อผู้ใช้ทั้งหมด (ไม่ส่งรหัสผ่านออกไป)
router.get('/users', authMiddleware, adminOnly, async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT u.id, u.name, u.email, u.phone, u.role, u.created_at,
              COUNT(b.id) AS total_bookings
       FROM users u
       LEFT JOIN bookings b ON b.user_id = u.id
       GROUP BY u.id
       ORDER BY u.created_at DESC`
    );
    res.json(rows);
  } catch (err) {
    serverError(res, err, 'admin/users');
  }
});

// PATCH /api/admin/users/:id/password — แอดมินตั้งรหัสผ่านใหม่ให้ผู้ใช้
router.patch('/users/:id/password', authMiddleware, adminOnly, async (req, res) => {
  const { new_password } = req.body;
  if (typeof new_password !== 'string' || new_password.length < 6)
    return res.status(400).json({ message: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' });

  try {
    const hashed = await bcrypt.hash(new_password, 10);
    const [result] = await db.query('UPDATE users SET password = ? WHERE id = ?', [hashed, req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ message: 'ไม่พบผู้ใช้นี้' });
    res.json({ message: 'รีเซ็ตรหัสผ่านสำเร็จ' });
  } catch (err) {
    serverError(res, err, 'admin/reset-password');
  }
});

// ---- ข่าวประชาสัมพันธ์ ----
// ส่งเป็น multipart/form-data: title, body, pinned, pdf (ไฟล์, ไม่บังคับ), remove_pdf (ตอนแก้ไข)
function parseAnnouncement(body) {
  const title = String(body.title || '').trim();
  const text  = String(body.body || '').trim();
  if (!title || title.length > 150) return { error: 'กรุณาใส่หัวข้อ (ไม่เกิน 150 ตัวอักษร)' };
  if (text.length > 5000)           return { error: 'เนื้อหายาวเกิน 5,000 ตัวอักษร' };
  return { title, text, pinned: body.pinned === '1' || body.pinned === 'true' ? 1 : 0 };
}

// POST /api/admin/announcements — เพิ่มประกาศ
router.post('/announcements', authMiddleware, adminOnly, uploadPdf, async (req, res) => {
  const pdfUrl = req.pdfUrl;
  const a = parseAnnouncement(req.body);
  if (a.error) {
    removePdf(pdfUrl);
    return res.status(400).json({ message: a.error });
  }
  try {
    const [result] = await db.query(
      'INSERT INTO announcements (title, body, pdf_url, pdf_name, pinned) VALUES (?, ?, ?, ?, ?)',
      [a.title, a.text || null, pdfUrl, req.file ? originalName(req.file) : null, a.pinned]
    );
    res.status(201).json({ message: 'เผยแพร่ประกาศแล้ว', id: result.insertId });
  } catch (err) {
    removePdf(pdfUrl);
    serverError(res, err, 'admin/create-announcement');
  }
});

// PUT /api/admin/announcements/:id — แก้ไขประกาศ (แนบ PDF ใหม่ = แทนที่ไฟล์เดิม)
router.put('/announcements/:id', authMiddleware, adminOnly, uploadPdf, async (req, res) => {
  const newPdf = req.pdfUrl;
  const a = parseAnnouncement(req.body);
  if (a.error) { removePdf(newPdf); return res.status(400).json({ message: a.error }); }

  try {
    const [rows] = await db.query('SELECT pdf_url, pdf_name FROM announcements WHERE id = ?', [req.params.id]);
    if (!rows.length) { removePdf(newPdf); return res.status(404).json({ message: 'ไม่พบประกาศนี้' }); }

    const removeOld = req.file || req.body.remove_pdf === '1';
    const pdfUrl  = req.file ? newPdf : removeOld ? null : rows[0].pdf_url;
    const pdfName = req.file ? originalName(req.file) : removeOld ? null : rows[0].pdf_name;

    await db.query(
      'UPDATE announcements SET title = ?, body = ?, pdf_url = ?, pdf_name = ?, pinned = ? WHERE id = ?',
      [a.title, a.text || null, pdfUrl, pdfName, a.pinned, req.params.id]
    );
    if (removeOld) removePdf(rows[0].pdf_url);
    res.json({ message: 'บันทึกการแก้ไขแล้ว' });
  } catch (err) {
    removePdf(newPdf);
    serverError(res, err, 'admin/update-announcement');
  }
});

// DELETE /api/admin/announcements/:id — ลบประกาศพร้อมไฟล์ PDF
router.delete('/announcements/:id', authMiddleware, adminOnly, async (req, res) => {
  try {
    const [rows] = await db.query('SELECT pdf_url FROM announcements WHERE id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ message: 'ไม่พบประกาศนี้' });
    await db.query('DELETE FROM announcements WHERE id = ?', [req.params.id]);
    removePdf(rows[0].pdf_url);
    res.json({ message: 'ลบประกาศแล้ว' });
  } catch (err) {
    serverError(res, err, 'admin/delete-announcement');
  }
});

// PATCH /api/admin/rooms/:id — แก้ไขสถานะห้อง
router.patch('/rooms/:id', authMiddleware, adminOnly, async (req, res) => {
  const { status } = req.body;
  if (!['available','unavailable'].includes(status))
    return res.status(400).json({ message: 'status ต้องเป็น available หรือ unavailable' });

  try {
    const [result] = await db.query('UPDATE rooms SET status = ? WHERE id = ?', [status, req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ message: 'ไม่พบห้องนี้' });
    res.json({ message: 'อัปเดตสถานะห้องสำเร็จ' });
  } catch (err) {
    serverError(res, err, 'admin/rooms');
  }
});

module.exports = router;
