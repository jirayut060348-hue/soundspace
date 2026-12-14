const express = require('express');
const bcrypt  = require('bcryptjs');
const db      = require('../config/db');
const { authMiddleware, EMAIL_RE } = require('./auth');
const { serverError }    = require('../config/errors');
const { OPEN_HOUR, CLOSE_HOUR, ALL_SLOTS, todayInBangkok } = require('../config/booking-rules');
const { sendMail, cancelEmail } = require('../config/mailer');
const { uploadPopupImage, removePopupImage, uploadPayImage, removePayImage } = require('../config/popupUpload');
const { getPopup } = require('./popup');
const { listPayImages, PAY_IMAGES_MAX } = require('./payImages');
const { getPromptPaySettings, setPromptPaySettings, parsePromptPayId, promptPayQrDataUrl } = require('../config/promptpay');
const { markBookingHandled } = require('../config/adminNotify');
const router  = express.Router();

// Middleware: เฉพาะ Admin — เช็กสิทธิ์จากฐานข้อมูล ไม่เชื่อ role ใน token อย่างเดียว
// (แอดมินที่ถูกปลดสิทธิ์จะหมดสิทธิ์ทันที ไม่ต้องรอ token หมดอายุ 7 วัน)
async function adminOnly(req, res, next) {
  try {
    const [[u]] = await db.query('SELECT role FROM users WHERE id = ?', [req.user.id]);
    if (!u || u.role !== 'admin')
      return res.status(403).json({ message: 'สงวนสิทธิ์สำหรับผู้ดูแลระบบ' });
    next();
  } catch (err) {
    serverError(res, err, 'adminOnly');
  }
}

// GET /api/admin/bookings — ดูการจองทั้งหมด
router.get('/bookings', authMiddleware, adminOnly, async (req, res) => {
  const { status, date } = req.query;
  let query = `SELECT b.*, u.name AS user_name, u.phone, u.email AS user_email, r.name AS room_name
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
    await markBookingHandled(req.params.id);

    // แจ้งลูกค้าว่าจองสำเร็จ → เว็บของลูกค้าเด้งป๊อปอัป "จองห้องสำเร็จแล้ว" + กระดิ่ง
    // แจ้งไม่สำเร็จก็ไม่กระทบการยืนยัน (การจองยืนยันไปแล้ว)
    let notified = true;
    try {
      const [[b]] = await db.query(
        `SELECT b.user_id, b.confirm_code, b.booking_date, b.start_time, b.end_time, r.name AS room_name
         FROM bookings b JOIN rooms r ON b.room_id = r.id WHERE b.id = ?`,
        [req.params.id]
      );
      const n = confirmNotice(b);
      await db.query(
        "INSERT INTO notifications (user_id, booking_id, type, title, body) VALUES (?, ?, 'booking_confirmed', ?, ?)",
        [b.user_id, req.params.id, n.title, n.body]
      );
    } catch (err) {
      notified = false;
      console.error('Confirm notice failed:', err.message);
    }
    res.json({ message: notified ? 'ยืนยันการจองแล้ว แจ้งลูกค้าในเว็บแล้ว' : 'ยืนยันการจองสำเร็จ' });
  } catch (err) {
    serverError(res, err, 'admin/confirm');
  }
});

// PATCH /api/admin/bookings/:id/cancel — แอดมินยกเลิก/ปฏิเสธการจอง พร้อมเหตุผลที่ลูกค้าจะเห็น
router.patch('/bookings/:id/cancel', authMiddleware, adminOnly, async (req, res) => {
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length > 255)
    return res.status(400).json({ message: 'เหตุผลยาวเกิน 255 ตัวอักษร' });
  let conn;
  try {
    const [rows] = await db.query(
      `SELECT b.status, b.user_id, b.confirm_code, b.booking_date, b.start_time, b.end_time, b.slip_url,
              r.name AS room_name, u.name AS user_name, u.email AS user_email
       FROM bookings b JOIN rooms r ON b.room_id = r.id JOIN users u ON b.user_id = u.id WHERE b.id = ?`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ message: 'ไม่พบการจองนี้' });
    const b = rows[0];
    if (b.status === 'cancelled')
      return res.status(400).json({ message: 'การจองนี้ถูกยกเลิกไปแล้ว' });

    // ยกเลิก + แจ้งเตือนลูกค้า ทำพร้อมกันในธุรกรรมเดียว — สำเร็จทั้งคู่หรือไม่เกิดทั้งคู่
    conn = await db.getConnection();
    await conn.beginTransaction();
    // เงื่อนไขสถานะเดิม กันกรณีสถานะเปลี่ยนระหว่างที่แอดมินกำลังกด
    const [result] = await conn.query(
      "UPDATE bookings SET status = 'cancelled', admin_note = ? WHERE id = ? AND status = ?",
      [reason || null, req.params.id, b.status]
    );
    if (!result.affectedRows) {
      await conn.rollback();
      return res.status(409).json({ message: 'สถานะการจองเปลี่ยนไปแล้ว กรุณารีเฟรชหน้า' });
    }
    const n = cancelNotice(b, reason);
    const [ins] = await conn.query(
      "INSERT INTO notifications (user_id, booking_id, type, title, body) VALUES (?, ?, 'booking_cancelled', ?, ?)",
      [b.user_id, req.params.id, n.title, n.body]
    );
    await conn.commit();
    conn.release();
    conn = null;
    await markBookingHandled(req.params.id);

    // ส่งอีเมลหลังบันทึกเสร็จ — ส่งไม่ผ่านก็ไม่กระทบการยกเลิก (ลูกค้ายังเห็นแจ้งเตือนในเว็บ)
    const email = await emailCancel(b, reason, req);
    await db.query('UPDATE notifications SET email_status = ? WHERE id = ?', [email, ins.insertId]).catch(() => {});
    const MSG = {
      sent: 'ยกเลิกการจองแล้ว แจ้งลูกค้าในเว็บและทางอีเมลแล้ว',
      skipped: 'ยกเลิกการจองแล้ว แจ้งลูกค้าในเว็บแล้ว (ยังไม่ได้ตั้งค่าการส่งอีเมล)',
      failed: 'ยกเลิกการจองแล้ว แจ้งลูกค้าในเว็บแล้ว แต่ส่งอีเมลไม่สำเร็จ'
    };
    res.json({ message: MSG[email], email });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    serverError(res, err, 'admin/cancel');
  } finally {
    if (conn) conn.release();
  }
});

const thaiBookingDate = (d, weekday = 'short') => new Date(String(d).slice(0, 10) + 'T00:00:00')
  .toLocaleDateString('th-TH', { weekday, day: 'numeric', month: weekday === 'long' ? 'long' : 'short', year: weekday === 'long' ? 'numeric' : '2-digit' });

// อีเมลแจ้งลูกค้า → 'sent' | 'skipped' | 'failed'
async function emailCancel(b, reason, req) {
  if (!b.user_email) return 'skipped';
  try {
    const mail = cancelEmail({
      name: b.user_name, code: b.confirm_code, room: b.room_name,
      date: thaiBookingDate(b.booking_date, 'long'),
      time: `${String(b.start_time).slice(0, 5)}–${String(b.end_time).slice(0, 5)}`,
      reason, paid: !!b.slip_url || b.status === 'confirmed',
      siteUrl: process.env.SITE_URL || `${req.protocol}://${req.get('host')}`
    });
    return await sendMail({ to: b.user_email, ...mail });
  } catch (err) {
    console.error('Email cancel notice failed:', err.message);
    return 'failed';
  }
}

// ข้อความแจ้งลูกค้าเมื่อร้านยืนยันการจอง
function confirmNotice(b) {
  return {
    title: `จองห้องสำเร็จแล้ว ${b.confirm_code}`,
    body: `${b.room_name} · ${thaiBookingDate(b.booking_date)} · ${String(b.start_time).slice(0, 5)}–${String(b.end_time).slice(0, 5)} น.`
  };
}

// ข้อความแจ้งลูกค้าเมื่อร้านยกเลิกการจอง
function cancelNotice(b, reason) {
  const date = thaiBookingDate(b.booking_date);
  const lines = [
    `${b.room_name} · ${date} · ${String(b.start_time).slice(0, 5)}–${String(b.end_time).slice(0, 5)} น.`,
    reason ? `เหตุผล: ${reason}` : 'ร้านไม่ได้ระบุเหตุผล หากสงสัยกรุณาติดต่อร้าน'
  ];
  if (b.slip_url || b.status === 'confirmed') lines.push('หากโอนเงินไปแล้ว กรุณาติดต่อร้านเรื่องการคืนเงิน');
  return { title: `ร้านยกเลิกการจอง ${b.confirm_code}`, body: lines.join('\n') };
}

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

// PATCH /api/admin/users/:id — แก้ไขข้อมูลผู้ใช้ (ส่งมาเฉพาะช่องที่ต้องการแก้)
router.patch('/users/:id', authMiddleware, adminOnly, async (req, res) => {
  const id = Number(req.params.id);
  const b  = req.body;
  const sets = [], vals = [];
  const str = v => (typeof v === 'string' ? v.trim() : null);

  try {
    const [[user]] = await db.query('SELECT id, role FROM users WHERE id = ?', [id]);
    if (!user) return res.status(404).json({ message: 'ไม่พบผู้ใช้นี้' });

    if ('name' in b) {
      const name = str(b.name);
      if (!name) return res.status(400).json({ message: 'กรุณาใส่ชื่อ' });
      if (name.length > 100) return res.status(400).json({ message: 'ชื่อยาวเกิน 100 ตัวอักษร' });
      sets.push('name = ?'); vals.push(name);
    }
    if ('email' in b) {
      const email = str(b.email);
      if (!email || email.length > 100 || !EMAIL_RE.test(email))
        return res.status(400).json({ message: 'รูปแบบอีเมลไม่ถูกต้อง' });
      const [dup] = await db.query('SELECT id FROM users WHERE email = ? AND id <> ?', [email, id]);
      if (dup.length) return res.status(409).json({ message: 'อีเมลนี้มีผู้ใช้อื่นใช้อยู่แล้ว' });
      sets.push('email = ?'); vals.push(email);
    }
    if ('phone' in b) {
      const phone = str(b.phone) ?? '';
      if (phone.length > 20) return res.status(400).json({ message: 'เบอร์โทรยาวเกิน 20 ตัวอักษร' });
      sets.push('phone = ?'); vals.push(phone || null);
    }
    if ('role' in b && b.role !== user.role) {
      if (!['user', 'admin'].includes(b.role))
        return res.status(400).json({ message: 'สิทธิ์ต้องเป็น user หรือ admin' });
      if (id === req.user.id)
        return res.status(400).json({ message: 'เปลี่ยนสิทธิ์ของบัญชีตัวเองไม่ได้' });
      if (user.role === 'admin') {
        const [[{ admins }]] = await db.query("SELECT COUNT(*) AS admins FROM users WHERE role = 'admin'");
        if (admins <= 1) return res.status(400).json({ message: 'ต้องมีแอดมินอย่างน้อย 1 คน' });
      }
      sets.push('role = ?'); vals.push(b.role);
    }
    if (!sets.length) return res.json({ message: 'ไม่มีข้อมูลที่เปลี่ยนแปลง' });

    await db.query(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
    res.json({ message: 'บันทึกข้อมูลผู้ใช้แล้ว' });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'อีเมลนี้มีผู้ใช้อื่นใช้อยู่แล้ว' });
    serverError(res, err, 'admin/update-user');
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

// ---- ป๊อปอัปรูปภาพหน้าแรก ----
// GET /api/admin/popup — สถานะปัจจุบัน (รวมตอนปิดอยู่)
router.get('/popup', authMiddleware, adminOnly, async (req, res) => {
  try {
    const p = await getPopup();
    const [[row]] = await db.query('SELECT enabled FROM site_popup WHERE id = 1');
    res.json({ ...p, enabled: !!row?.enabled });
  } catch (err) {
    serverError(res, err, 'admin/popup');
  }
});

// PUT /api/admin/popup — multipart: image (รูปใหม่, ไม่บังคับ) · enabled ('1' / '0') · remove_image ('1')
router.put('/popup', authMiddleware, adminOnly, uploadPopupImage, async (req, res) => {
  const newUrl = req.popupUrl;
  try {
    const [[row]] = await db.query('SELECT image_url, enabled FROM site_popup WHERE id = 1');
    const oldUrl = row?.image_url || null;
    const image = newUrl || (req.body.remove_image === '1' ? null : oldUrl);
    const enabled = req.body.enabled === undefined ? !!row?.enabled : req.body.enabled === '1';
    if (enabled && !image) {
      removePopupImage(newUrl);
      return res.status(400).json({ message: 'อัปโหลดรูปก่อน แล้วค่อยเปิดแสดงป๊อปอัป' });
    }
    await db.query(
      `INSERT INTO site_popup (id, image_url, enabled, updated_at) VALUES (1, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE image_url = VALUES(image_url), enabled = VALUES(enabled), updated_at = NOW()`,
      [image, enabled ? 1 : 0]
    );
    if (oldUrl && oldUrl !== image) removePopupImage(oldUrl);
    res.json({ message: enabled ? 'บันทึกแล้ว ลูกค้าจะเห็นป๊อปอัปเมื่อเปิดหน้าแรก' : 'บันทึกแล้ว ป๊อปอัปปิดอยู่', ...(await getPopup()), enabled });
  } catch (err) {
    removePopupImage(newUrl);
    serverError(res, err, 'admin/popup-save');
  }
});

// ---- QR พร้อมเพย์อัตโนมัติ ----
// GET /api/admin/promptpay — ค่าปัจจุบัน + QR ตัวอย่าง (ยอด 100 บาท)
router.get('/promptpay', authMiddleware, adminOnly, async (req, res) => {
  try {
    const s = await getPromptPaySettings();
    res.json({ ...s, preview: s.promptpay_id ? await promptPayQrDataUrl(s.promptpay_id, 100) : null });
  } catch (err) {
    serverError(res, err, 'admin/promptpay');
  }
});

// PUT /api/admin/promptpay — { promptpay_id, promptpay_name } · เว้นว่างเลขพร้อมเพย์ = ปิด QR อัตโนมัติ
router.put('/promptpay', authMiddleware, adminOnly, async (req, res) => {
  const rawId = typeof req.body.promptpay_id === 'string' ? req.body.promptpay_id.trim() : '';
  const name  = typeof req.body.promptpay_name === 'string' ? req.body.promptpay_name.trim() : '';
  if (rawId && !parsePromptPayId(rawId))
    return res.status(400).json({ message: 'เลขพร้อมเพย์ต้องเป็นเบอร์มือถือ 10 หลัก หรือเลขบัตรประชาชน/เลขผู้เสียภาษี 13 หลัก' });
  if (name.length > 100) return res.status(400).json({ message: 'ชื่อบัญชียาวเกิน 100 ตัวอักษร' });
  try {
    await setPromptPaySettings({ promptpay_id: rawId.replace(/\D/g, ''), promptpay_name: name });
    const s = await getPromptPaySettings();
    res.json({
      message: s.promptpay_id ? 'บันทึกแล้ว ลูกค้าจะเห็น QR พร้อมเพย์พร้อมยอดเงินในหน้าโอนเงิน' : 'ปิด QR พร้อมเพย์อัตโนมัติแล้ว',
      ...s,
      preview: s.promptpay_id ? await promptPayQrDataUrl(s.promptpay_id, 100) : null
    });
  } catch (err) {
    serverError(res, err, 'admin/promptpay-save');
  }
});

// ---- รูปในหน้า "โอนเงินแล้วแนบสลิป" ----
// POST /api/admin/pay-images — multipart: image (บังคับ) · caption (ไม่บังคับ, ≤ 100 ตัว)
router.post('/pay-images', authMiddleware, adminOnly, uploadPayImage, async (req, res) => {
  const url = req.imageUrl;
  const caption = typeof req.body.caption === 'string' ? req.body.caption.trim() : '';
  try {
    if (!url) return res.status(400).json({ message: 'กรุณาเลือกรูป' });
    if (caption.length > 100) { await removePayImage(url); return res.status(400).json({ message: 'คำอธิบายยาวเกิน 100 ตัวอักษร' }); }
    const [[{ n }]] = await db.query('SELECT COUNT(*) AS n FROM pay_images');
    if (n >= PAY_IMAGES_MAX) { await removePayImage(url); return res.status(400).json({ message: `ใส่รูปได้สูงสุด ${PAY_IMAGES_MAX} รูป ลบรูปเดิมก่อน` }); }
    await db.query('INSERT INTO pay_images (image_url, caption) VALUES (?, ?)', [url, caption || null]);
    res.status(201).json({ message: 'เพิ่มรูปแล้ว ลูกค้าจะเห็นในหน้าโอนเงิน', images: await listPayImages() });
  } catch (err) {
    removePayImage(url);
    serverError(res, err, 'admin/pay-images-add');
  }
});

// DELETE /api/admin/pay-images/:id
router.delete('/pay-images/:id', authMiddleware, adminOnly, async (req, res) => {
  try {
    const [[row]] = await db.query('SELECT image_url FROM pay_images WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).json({ message: 'ไม่พบรูปนี้' });
    await db.query('DELETE FROM pay_images WHERE id = ?', [req.params.id]);
    await removePayImage(row.image_url);
    res.json({ message: 'ลบรูปแล้ว', images: await listPayImages() });
  } catch (err) {
    serverError(res, err, 'admin/pay-images-delete');
  }
});

// PATCH /api/admin/rooms/:id — แก้ไขข้อมูลห้อง (ส่งมาเฉพาะช่องที่ต้องการแก้)
const ROOM_TEXT_FIELDS = {
  name:      { label: 'ชื่อห้อง', max: 50, required: true },
  type:      { label: 'ประเภท', max: 50 },
  capacity:  { label: 'จำนวนคน', max: 20 },
  equipment: { label: 'อุปกรณ์', max: 1000 }
};
router.patch('/rooms/:id', authMiddleware, adminOnly, async (req, res) => {
  const b = req.body;
  const sets = [], vals = [];

  for (const [field, rule] of Object.entries(ROOM_TEXT_FIELDS)) {
    if (!(field in b)) continue;
    if (typeof b[field] !== 'string') return res.status(400).json({ message: `${rule.label}ไม่ถูกต้อง` });
    const v = b[field].trim();
    if (rule.required && !v) return res.status(400).json({ message: `กรุณาใส่${rule.label}` });
    if (v.length > rule.max) return res.status(400).json({ message: `${rule.label}ยาวเกิน ${rule.max} ตัวอักษร` });
    sets.push(`${field} = ?`); vals.push(v || null);
  }
  if ('price' in b) {
    const price = Number(b.price);
    if (b.price === '' || !Number.isFinite(price) || price < 0 || price > 999999)
      return res.status(400).json({ message: 'ราคาต้องเป็นตัวเลข 0–999,999' });
    sets.push('price = ?'); vals.push(Math.round(price * 100) / 100);
  }
  if ('status' in b) {
    if (!['available', 'unavailable'].includes(b.status))
      return res.status(400).json({ message: 'status ต้องเป็น available หรือ unavailable' });
    sets.push('status = ?'); vals.push(b.status);
  }
  if (!sets.length) return res.status(400).json({ message: 'ไม่มีข้อมูลให้แก้ไข' });

  try {
    const [result] = await db.query(`UPDATE rooms SET ${sets.join(', ')} WHERE id = ?`, [...vals, req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ message: 'ไม่พบห้องนี้' });
    res.json({ message: 'บันทึกข้อมูลห้องแล้ว' });
  } catch (err) {
    serverError(res, err, 'admin/rooms');
  }
});

module.exports = router;
module.exports.adminOnly = adminOnly;
