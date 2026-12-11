const express = require('express');
const multer  = require('multer');
const path    = require('path');
const crypto  = require('crypto');
const db      = require('../config/db');
const { saveFile, deleteFile } = require('../config/fileStore');
const { expireStaleBookings, SLIP_DEADLINE_MINUTES } = require('../config/expireBookings');
const { CLOSE_HOUR, MAX_DURATION_HRS, ALL_SLOTS, todayInBangkok, currentHourInBangkok, isValidDate } = require('../config/booking-rules');
const { authMiddleware } = require('./auth');
const { serverError }    = require('../config/errors');
const { notify, notifyNewBooking, notifySlipUploaded, notifyCancelled } = require('../config/telegram');
const { notifyAdminsLater } = require('../config/adminNotify');
const { getPromptPaySettings, promptPayQrDataUrl } = require('../config/promptpay');
const router  = express.Router();

// Multer: อัปโหลดสลิป — รับเฉพาะรูป และตั้งนามสกุลไฟล์เองจากชนิดไฟล์ (ไม่เชื่อชื่อไฟล์ที่ผู้ใช้ส่งมา)
const SLIP_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const SLIP_EXTS  = ['.jpg', '.jpeg', '.png', '.webp'];

// เก็บไฟล์ไว้ในหน่วยความจำก่อน ตรวจผ่านแล้วจึงบันทึกลงฐานข้อมูล (ดู config/fileStore.js)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, Boolean(SLIP_TYPES[file.mimetype]) && SLIP_EXTS.includes(ext));
  }
});

// ตรวจไฟล์จริงจาก "magic bytes" ต้นไฟล์ ว่าเป็นรูป JPEG / PNG / WEBP จริง
function looksLikeImage(buffer) {
  const buf = buffer.subarray(0, 12);
  if (buf.length < 12) return false;
  const jpg  = buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
  const png  = buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
  const webp = buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP';
  return jpg || png || webp;
}

// แปลง error ของ multer (เช่น ไฟล์ใหญ่เกิน) เป็นข้อความที่ผู้ใช้อ่านเข้าใจ
function uploadSlip(req, res, next) {
  upload.single('slip')(req, res, (err) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE')
      return res.status(400).json({ message: 'ไฟล์ใหญ่เกิน 5MB กรุณาย่อรูปก่อนอัปโหลด' });
    if (err) return serverError(res, err, 'slip upload');
    next();
  });
}

// สร้างรหัสการจอง เช่น SND-7F3A9C (16 ล้านแบบ)
function genCode() {
  return 'SND-' + crypto.randomBytes(3).toString('hex').toUpperCase();
}

// POST /api/bookings — จองห้อง
router.post('/', authMiddleware, async (req, res) => {
  const { room_id, booking_date, start_time } = req.body;
  const duration_hrs = Number(req.body.duration_hrs ?? 1);

  // ---- ตรวจข้อมูลที่ส่งมา ----
  if (!room_id || !booking_date || !start_time)
    return res.status(400).json({ message: 'กรุณากรอกข้อมูลให้ครบ' });
  if (!isValidDate(booking_date))
    return res.status(400).json({ message: 'รูปแบบวันที่ไม่ถูกต้อง' });
  if (!ALL_SLOTS.includes(start_time))
    return res.status(400).json({ message: 'เวลาเริ่มไม่ถูกต้อง' });
  if (!Number.isInteger(duration_hrs) || duration_hrs < 1 || duration_hrs > MAX_DURATION_HRS)
    return res.status(400).json({ message: `ระยะเวลาต้องเป็น 1–${MAX_DURATION_HRS} ชั่วโมง` });

  const startH = Number(start_time.slice(0, 2));
  const endH   = startH + duration_hrs;
  if (endH > CLOSE_HOUR)
    return res.status(400).json({ message: `ร้านปิด ${CLOSE_HOUR}:00 น. กรุณาเลือกเวลาเริ่มหรือระยะเวลาใหม่` });

  const today = todayInBangkok();
  if (booking_date < today || (booking_date === today && startH <= currentHourInBangkok()))
    return res.status(400).json({ message: 'ไม่สามารถจองเวลาที่ผ่านไปแล้ว' });

  const end_time = String(endH).padStart(2, '0') + ':00';

  let conn;
  try {
    // ปล่อยช่วงเวลาของการจองที่ไม่อัปโหลดสลิปเกินเวลาก่อนเช็กห้องว่าง
    await expireStaleBookings();

    conn = await db.getConnection();
    await conn.beginTransaction();

    // ล็อกแถวของห้องนี้ไว้ — คำขอจองห้องเดียวกันที่เข้ามาพร้อมกันจะต้องรอคิว จึงจองซ้อนกันไม่ได้
    const [roomRows] = await conn.query('SELECT price, status FROM rooms WHERE id = ? FOR UPDATE', [room_id]);
    if (!roomRows.length) {
      await conn.rollback();
      return res.status(404).json({ message: 'ไม่พบห้องนี้' });
    }
    if (roomRows[0].status !== 'available') {
      await conn.rollback();
      return res.status(400).json({ message: 'ห้องนี้ปิดให้บริการชั่วคราว' });
    }

    // เช็กช่วงเวลาทับซ้อนกัน (ไม่ใช่แค่เวลาเริ่มตรงกัน)
    const [conflict] = await conn.query(
      `SELECT id FROM bookings
       WHERE room_id = ? AND booking_date = ? AND status != 'cancelled'
         AND start_time < ? AND end_time > ?`,
      [room_id, booking_date, end_time, start_time]
    );
    if (conflict.length) {
      await conn.rollback();
      return res.status(409).json({ message: 'เวลานี้ถูกจองแล้ว กรุณาเลือกเวลาอื่น' });
    }

    const total_price = roomRows[0].price * duration_hrs;

    // สุ่มรหัสใหม่ถ้าบังเอิญซ้ำกับที่มีอยู่
    let result, confirm_code;
    for (let attempt = 0; attempt < 5; attempt++) {
      confirm_code = genCode();
      try {
        [result] = await conn.query(
          `INSERT INTO bookings
           (user_id, room_id, booking_date, start_time, end_time, duration_hrs, total_price, confirm_code)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [req.user.id, room_id, booking_date, start_time, end_time, duration_hrs, total_price, confirm_code]
        );
        break;
      } catch (err) {
        if (err.code !== 'ER_DUP_ENTRY' || attempt === 4) throw err;
      }
    }

    await conn.commit();
    notify(notifyNewBooking, result.insertId);
    notifyAdminsLater('admin_new_booking', result.insertId);

    res.status(201).json({
      message: `จองสำเร็จ! กรุณาอัปโหลดสลิปภายใน ${SLIP_DEADLINE_MINUTES} นาที`,
      booking_id: result.insertId,
      confirm_code,
      total_price
    });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    serverError(res, err, 'create booking');
  } finally {
    if (conn) conn.release();
  }
});

// GET /api/bookings/my — ดูประวัติการจองของตัวเอง
router.get('/my', authMiddleware, async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT b.*, r.name AS room_name, r.price AS room_price,
              EXISTS (SELECT 1 FROM notifications n
                      WHERE n.booking_id = b.id AND n.type = 'booking_cancelled') AS cancelled_by_shop
       FROM bookings b
       JOIN rooms r ON b.room_id = r.id
       WHERE b.user_id = ?
       ORDER BY b.created_at DESC`,
      [req.user.id]
    );
    res.json(rows);
  } catch (err) {
    serverError(res, err, 'my bookings');
  }
});

// GET /api/bookings/:id/promptpay-qr — QR พร้อมเพย์ของร้าน พร้อมยอดเงินของการจองนี้ (เฉพาะเจ้าของการจอง)
// ยอดเงินมาจากฐานข้อมูลเสมอ ไม่รับจากเบราว์เซอร์
router.get('/:id/promptpay-qr', authMiddleware, async (req, res) => {
  try {
    const pp = await getPromptPaySettings();
    if (!pp.promptpay_id) return res.json({ enabled: false });
    const [[b]] = await db.query('SELECT total_price, status FROM bookings WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!b) return res.status(404).json({ message: 'ไม่พบการจองนี้' });
    if (b.status === 'cancelled') return res.json({ enabled: false });
    res.set('Cache-Control', 'no-store');
    res.json({
      enabled: true,
      amount: Number(b.total_price),
      name: pp.promptpay_name,
      display_id: pp.display_id,
      qr: await promptPayQrDataUrl(pp.promptpay_id, b.total_price)
    });
  } catch (err) {
    serverError(res, err, 'promptpay qr');
  }
});

// PATCH /api/bookings/:id/cancel — ยกเลิกการจอง
router.patch('/:id/cancel', authMiddleware, async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM bookings WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ message: 'ไม่พบการจองนี้' });
    const b = rows[0];
    if (b.status === 'cancelled')
      return res.status(400).json({ message: 'ยกเลิกการจองนี้ไปแล้ว' });
    // จองที่ยืนยันแล้ว = ชำระเงินแล้ว ต้องให้ร้านดำเนินการ (เรื่องคืนเงิน) — ลูกค้ายกเลิกเองไม่ได้
    if (b.status === 'confirmed')
      return res.status(400).json({ message: 'การจองนี้ยืนยันแล้ว ไม่สามารถยกเลิกเองได้ กรุณาติดต่อร้าน' });

    // ห้ามยกเลิกการจองที่ถึงเวลาเริ่มใช้ห้องแล้ว
    const date  = String(b.booking_date).slice(0, 10);
    const today = todayInBangkok();
    const startH = Number(String(b.start_time).slice(0, 2));
    if (date < today || (date === today && startH <= currentHourInBangkok()))
      return res.status(400).json({ message: 'เลยเวลาเริ่มใช้ห้องแล้ว ไม่สามารถยกเลิกได้' });

    // เงื่อนไข status = 'pending' กันกรณีแอดมินกดยืนยันพร้อมกันกับที่ลูกค้ากดยกเลิก
    const [result] = await db.query(
      "UPDATE bookings SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'pending'",
      [req.params.id, req.user.id]
    );
    if (!result.affectedRows)
      return res.status(409).json({ message: 'สถานะการจองเปลี่ยนไปแล้ว กรุณารีเฟรชหน้า' });
    notify(notifyCancelled, req.params.id);
    notifyAdminsLater('admin_user_cancelled', req.params.id);
    res.json({ message: 'ยกเลิกการจองสำเร็จ' });
  } catch (err) {
    serverError(res, err, 'cancel booking');
  }
});

// POST /api/bookings/:id/slip — อัปโหลดสลิป
router.post('/:id/slip', authMiddleware, uploadSlip, async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'กรุณาแนบไฟล์สลิป (JPG, PNG หรือ WEBP)' });
  let slip_url = null;

  try {
    if (!looksLikeImage(req.file.buffer)) {
      return res.status(400).json({ message: 'ไฟล์นี้ไม่ใช่รูปภาพ กรุณาแนบรูปสลิป' });
    }

    await expireStaleBookings();

    // อัปโหลดได้เฉพาะการจองของตัวเองที่ยังรอยืนยัน (ไม่ถูกยกเลิก/หมดเวลา)
    const [rows] = await db.query(
      'SELECT status, confirm_code FROM bookings WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (!rows.length || rows[0].status !== 'pending') {
      if (!rows.length) return res.status(404).json({ message: 'ไม่พบการจองนี้' });
      return res.status(400).json({
        message: rows[0].status === 'cancelled'
          ? `การจองนี้ถูกยกเลิกแล้ว (เกิน ${SLIP_DEADLINE_MINUTES} นาทีหรือยกเลิกเอง) กรุณาจองใหม่`
          : 'การจองนี้ได้รับการยืนยันแล้ว'
      });
    }

    // ตั้งชื่อไฟล์เองจากชนิดไฟล์จริง (ไม่ใช้ชื่อที่ผู้ใช้ส่งมา)
    const filename = 'slip-' + Date.now() + '-' + crypto.randomInt(1e6) + SLIP_TYPES[req.file.mimetype];
    slip_url = '/uploads/' + filename;
    // สำเนาในโฟลเดอร์ uploads/slips/<เดือน>/ ตั้งชื่อขึ้นต้นด้วยรหัสการจอง ค้นหาง่าย
    await saveFile(slip_url, req.file.mimetype, req.file.buffer, { label: rows[0].confirm_code });

    // ส่งสลิปใหม่ซ้ำได้ระหว่างรอยืนยัน — ลบไฟล์เก่าทิ้งไม่ให้ค้างในฐานข้อมูล
    const [[old]] = await db.query('SELECT slip_url FROM bookings WHERE id = ?', [req.params.id]);
    await db.query(
      'UPDATE bookings SET slip_url = ? WHERE id = ? AND user_id = ?',
      [slip_url, req.params.id, req.user.id]
    );
    if (old?.slip_url && old.slip_url !== slip_url) deleteFile(old.slip_url);

    notify(notifySlipUploaded, req.params.id, req.file.buffer, filename);
    notifyAdminsLater('admin_slip_uploaded', req.params.id);
    res.json({ message: 'อัปโหลดสลิปสำเร็จ รอการยืนยัน', slip_url });
  } catch (err) {
    if (slip_url) deleteFile(slip_url);
    serverError(res, err, 'upload slip');
  }
});

module.exports = router;
