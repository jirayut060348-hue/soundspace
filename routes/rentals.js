// ระบบเช่าเครื่องดนตรี — ฝั่งลูกค้า
// จอง → โอนมัดจำแล้วแนบสลิป (ภายในเวลาเดียวกับการจองห้อง) → ร้านตรวจ/ถือมัดจำไว้ → รับเครื่อง จ่ายค่าเช่าที่ร้าน → คืนเครื่อง ร้านคืนมัดจำ
const express = require('express');
const crypto  = require('crypto');
const db      = require('../config/db');
const { authMiddleware } = require('./auth');
const { serverError }    = require('../config/errors');
const { isValidDate } = require('../config/booking-rules');
const { SLIP_DEADLINE_MINUTES } = require('../config/expireBookings');
const { saveFile, deleteFile } = require('../config/fileStore');
const { SLIP_TYPES, looksLikeImage, uploadSlip } = require('../config/slipUpload');
const { getPromptPaySettings, promptPayQrDataUrl } = require('../config/promptpay');
const { notifyAdminsRentalLater } = require('../config/adminNotify');
const { rentalDays, freeCounts, rentalRangeError, expireStaleRentals } = require('../config/rentals');
const router = express.Router();

const genCode = () => 'RNT-' + crypto.randomBytes(3).toString('hex').toUpperCase();

// GET /api/rentals/instruments?start=YYYY-MM-DD&end=YYYY-MM-DD — รายการเครื่องดนตรี (+ จำนวนที่ว่างในช่วงนั้นถ้าส่งวันที่มา)
router.get('/instruments', async (req, res) => {
  const { start, end } = req.query;
  try {
    const [items] = await db.query('SELECT * FROM instruments WHERE archived = 0 ORDER BY status = \'available\' DESC, category, id');
    if (start || end) {
      if (!isValidDate(start) || !isValidDate(end))
        return res.status(400).json({ message: 'รูปแบบวันที่ไม่ถูกต้อง' });
      const err = rentalRangeError(start, end);
      if (err) return res.status(400).json({ message: err });
      await expireStaleRentals();
      const free = await freeCounts(items, start, end);
      items.forEach(i => { i.free = i.status === 'available' ? free[i.id] : 0; });
    }
    res.json(items);
  } catch (err) {
    serverError(res, err, 'rentals/instruments');
  }
});

// POST /api/rentals — จองเช่า { instrument_id, start_date, end_date }
router.post('/', authMiddleware, async (req, res) => {
  const { instrument_id, start_date, end_date } = req.body;
  if (!instrument_id || !start_date || !end_date)
    return res.status(400).json({ message: 'กรุณาเลือกเครื่องดนตรี วันรับ และวันคืน' });
  if (!isValidDate(start_date) || !isValidDate(end_date))
    return res.status(400).json({ message: 'รูปแบบวันที่ไม่ถูกต้อง' });
  const rangeErr = rentalRangeError(start_date, end_date);
  if (rangeErr) return res.status(400).json({ message: rangeErr });

  let conn;
  try {
    await expireStaleRentals();
    conn = await db.getConnection();
    await conn.beginTransaction();

    // ล็อกแถวเครื่องดนตรีนี้ — คำขอเช่าชิ้นเดียวกันที่เข้ามาพร้อมกันต้องรอคิว จึงไม่เกินจำนวนที่มี
    const [[inst]] = await conn.query('SELECT * FROM instruments WHERE id = ? AND archived = 0 FOR UPDATE', [instrument_id]);
    if (!inst) { await conn.rollback(); return res.status(404).json({ message: 'ไม่พบเครื่องดนตรีนี้' }); }
    if (inst.status !== 'available') { await conn.rollback(); return res.status(400).json({ message: 'เครื่องดนตรีนี้งดให้เช่าชั่วคราว' }); }

    const free = (await freeCounts([inst], start_date, end_date, conn))[inst.id];
    if (free < 1) {
      await conn.rollback();
      return res.status(409).json({ message: 'ช่วงวันที่เลือก เครื่องนี้ถูกเช่าเต็มแล้ว กรุณาเลือกวันอื่น' });
    }

    const days = rentalDays(start_date, end_date);
    const rent_price = Math.round(Number(inst.price_per_day) * days * 100) / 100;
    const deposit_amount = Number(inst.deposit);

    let result, confirm_code;
    for (let attempt = 0; attempt < 5; attempt++) {
      confirm_code = genCode();
      try {
        [result] = await conn.query(
          `INSERT INTO rentals (user_id, instrument_id, start_date, end_date, days, rent_price, deposit_amount, confirm_code)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [req.user.id, inst.id, start_date, end_date, days, rent_price, deposit_amount, confirm_code]
        );
        break;
      } catch (err) {
        if (err.code !== 'ER_DUP_ENTRY' || attempt === 4) throw err;
      }
    }
    await conn.commit();
    notifyAdminsRentalLater('admin_new_rental', result.insertId);

    res.status(201).json({
      message: `จองเช่าสำเร็จ! กรุณาโอนมัดจำแล้วแนบสลิปภายใน ${SLIP_DEADLINE_MINUTES} นาที`,
      rental_id: result.insertId, confirm_code, days, rent_price, deposit_amount
    });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    serverError(res, err, 'create rental');
  } finally {
    if (conn) conn.release();
  }
});

// GET /api/rentals/my — การเช่าของฉัน
router.get('/my', authMiddleware, async (req, res) => {
  try {
    await expireStaleRentals();
    const [rows] = await db.query(
      `SELECT r.*, i.name AS instrument_name, i.category,
              EXISTS (SELECT 1 FROM notifications n WHERE n.rental_id = r.id AND n.type = 'rental_cancelled') AS cancelled_by_shop
       FROM rentals r JOIN instruments i ON r.instrument_id = i.id
       WHERE r.user_id = ? ORDER BY r.created_at DESC`,
      [req.user.id]
    );
    res.json(rows);
  } catch (err) {
    serverError(res, err, 'my rentals');
  }
});

// GET /api/rentals/:id/promptpay-qr — QR พร้อมเพย์ยอดมัดจำ (ยอดจากฐานข้อมูลเสมอ)
router.get('/:id/promptpay-qr', authMiddleware, async (req, res) => {
  try {
    const pp = await getPromptPaySettings();
    if (!pp.promptpay_id) return res.json({ enabled: false });
    const [[r]] = await db.query('SELECT deposit_amount, status FROM rentals WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!r) return res.status(404).json({ message: 'ไม่พบการเช่านี้' });
    if (r.status !== 'pending') return res.json({ enabled: false });
    res.set('Cache-Control', 'no-store');
    res.json({
      enabled: true,
      amount: Number(r.deposit_amount),
      name: pp.promptpay_name,
      display_id: pp.display_id,
      qr: await promptPayQrDataUrl(pp.promptpay_id, r.deposit_amount)
    });
  } catch (err) {
    serverError(res, err, 'rental promptpay qr');
  }
});

// PATCH /api/rentals/:id/cancel — ลูกค้ายกเลิกเอง (ได้เฉพาะก่อนร้านยืนยันมัดจำ)
router.patch('/:id/cancel', authMiddleware, async (req, res) => {
  try {
    const [[r]] = await db.query('SELECT status, start_date FROM rentals WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!r) return res.status(404).json({ message: 'ไม่พบการเช่านี้' });
    if (r.status === 'cancelled') return res.status(400).json({ message: 'ยกเลิกการเช่านี้ไปแล้ว' });
    if (r.status !== 'pending')
      return res.status(400).json({ message: 'ร้านยืนยันมัดจำแล้ว ไม่สามารถยกเลิกเองได้ กรุณาติดต่อร้าน' });

    const [result] = await db.query(
      "UPDATE rentals SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'pending'",
      [req.params.id, req.user.id]
    );
    if (!result.affectedRows) return res.status(409).json({ message: 'สถานะการเช่าเปลี่ยนไปแล้ว กรุณารีเฟรชหน้า' });
    notifyAdminsRentalLater('admin_rental_cancelled', req.params.id);
    res.json({ message: 'ยกเลิกการเช่าแล้ว' });
  } catch (err) {
    serverError(res, err, 'cancel rental');
  }
});

// POST /api/rentals/:id/slip — แนบสลิปมัดจำ (ส่งใหม่แทนใบเดิมได้ระหว่างรอร้านตรวจ)
router.post('/:id/slip', authMiddleware, uploadSlip, async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'กรุณาแนบไฟล์สลิป (JPG, PNG หรือ WEBP)' });
  let slip_url = null;
  try {
    if (!looksLikeImage(req.file.buffer))
      return res.status(400).json({ message: 'ไฟล์นี้ไม่ใช่รูปภาพ กรุณาแนบรูปสลิป' });

    await expireStaleRentals();
    const [[r]] = await db.query(
      'SELECT status, confirm_code, slip_url FROM rentals WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (!r) return res.status(404).json({ message: 'ไม่พบการเช่านี้' });
    if (r.status !== 'pending')
      return res.status(400).json({
        message: r.status === 'cancelled'
          ? `การเช่านี้ถูกยกเลิกแล้ว (เกิน ${SLIP_DEADLINE_MINUTES} นาทีหรือยกเลิกเอง) กรุณาจองใหม่`
          : 'ร้านยืนยันมัดจำของการเช่านี้แล้ว'
      });

    const filename = 'slip-' + Date.now() + '-' + crypto.randomInt(1e6) + SLIP_TYPES[req.file.mimetype];
    slip_url = '/uploads/' + filename;
    await saveFile(slip_url, req.file.mimetype, req.file.buffer, { label: r.confirm_code });
    await db.query('UPDATE rentals SET slip_url = ? WHERE id = ? AND user_id = ?', [slip_url, req.params.id, req.user.id]);
    if (r.slip_url && r.slip_url !== slip_url) deleteFile(r.slip_url);

    notifyAdminsRentalLater('admin_rental_slip', req.params.id);
    res.json({ message: 'ส่งสลิปมัดจำแล้ว รอร้านตรวจสอบ', slip_url });
  } catch (err) {
    if (slip_url) deleteFile(slip_url);
    serverError(res, err, 'rental slip');
  }
});

module.exports = router;
