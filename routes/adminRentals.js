// ระบบเช่าเครื่องดนตรี — ฝั่งแอดมิน (mount ที่ /api/admin)
// ยืนยันมัดจำ → ส่งมอบเครื่อง (เก็บค่าเช่า) → รับคืน + คืนมัดจำ (หักได้) · ยกเลิก · จัดการรายการเครื่องดนตรี
const express = require('express');
const db      = require('../config/db');
const { authMiddleware } = require('./auth');
const { adminOnly }      = require('./admin');
const { serverError }    = require('../config/errors');
const { markRentalHandled } = require('../config/adminNotify');
const { expireStaleRentals, ACTIVE_STATUSES } = require('../config/rentals');
const { uploadInstrumentImage, removeInstrumentImage } = require('../config/popupUpload');
const router = express.Router();

const guard = [authMiddleware, adminOnly];

const thaiDate = d => new Date(String(d).slice(0, 10) + 'T00:00:00Z')
  .toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
const baht = n => '฿' + Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });

async function getRental(id, conn = db) {
  const [[r]] = await conn.query(
    `SELECT r.*, i.name AS instrument_name FROM rentals r JOIN instruments i ON r.instrument_id = i.id WHERE r.id = ?`,
    [id]
  );
  return r;
}

// แจ้งลูกค้าในเว็บ (กระดิ่ง) — แจ้งไม่สำเร็จไม่กระทบรายการที่บันทึกไปแล้ว
async function notifyCustomer(r, type, title, lines, conn = db) {
  await conn.query(
    'INSERT INTO notifications (user_id, rental_id, type, title, body) VALUES (?, ?, ?, ?, ?)',
    [r.user_id, r.id, type, title.slice(0, 150), lines.filter(Boolean).join('\n').slice(0, 500)]
  );
}
const rentalLine = r => `${r.instrument_name} · ${thaiDate(r.start_date)} – ${thaiDate(r.end_date)} (${r.days} วัน)`;

// อ่าน "หักมัดจำ" + หมายเหตุจาก body → { deduct, note } หรือ { error }
function readSettlement(body, deposit) {
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  const deduct = body.deduct === undefined || body.deduct === '' ? 0 : Number(body.deduct);
  if (!Number.isFinite(deduct) || deduct < 0) return { error: 'ยอดหักมัดจำต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป' };
  if (deduct > Number(deposit)) return { error: `หักได้ไม่เกินมัดจำ ${baht(deposit)}` };
  if (note.length > 255) return { error: 'หมายเหตุยาวเกิน 255 ตัวอักษร' };
  if (deduct > 0 && !note) return { error: 'กรุณาใส่เหตุผลที่หักมัดจำ (ลูกค้าจะเห็น)' };
  return { deduct: Math.round(deduct * 100) / 100, note };
}

// GET /api/admin/rentals — การเช่าทั้งหมด
router.get('/rentals', guard, async (req, res) => {
  try {
    await expireStaleRentals();
    const [rows] = await db.query(
      `SELECT r.*, i.name AS instrument_name, i.category,
              u.name AS user_name, u.phone, u.email AS user_email
       FROM rentals r
       JOIN instruments i ON r.instrument_id = i.id
       JOIN users u ON r.user_id = u.id
       ORDER BY r.start_date DESC, r.id DESC`
    );
    res.json(rows);
  } catch (err) {
    serverError(res, err, 'admin/rentals');
  }
});

// PATCH /api/admin/rentals/:id/confirm — ได้รับมัดจำแล้ว → จองสำเร็จ ร้านถือมัดจำไว้
router.patch('/rentals/:id/confirm', guard, async (req, res) => {
  try {
    const r = await getRental(req.params.id);
    if (!r) return res.status(404).json({ message: 'ไม่พบการเช่านี้' });
    if (r.status !== 'pending') return res.status(400).json({ message: 'การเช่านี้ไม่ได้อยู่ในสถานะรอตรวจมัดจำ' });
    const [result] = await db.query(
      "UPDATE rentals SET status = 'reserved', deposit_status = 'held' WHERE id = ? AND status = 'pending'",
      [r.id]
    );
    if (!result.affectedRows) return res.status(409).json({ message: 'สถานะการเช่าเปลี่ยนไปแล้ว กรุณารีเฟรชหน้า' });
    await markRentalHandled(r.id);
    await notifyCustomer(r, 'rental_confirmed', `จองเช่าสำเร็จ ${r.confirm_code}`, [
      rentalLine(r),
      `ร้านได้รับมัดจำ ${baht(r.deposit_amount)} แล้ว · ชำระค่าเช่า ${baht(r.rent_price)} วันรับเครื่อง`
    ]).catch(err => console.error('Rental confirm notice failed:', err.message));
    res.json({ message: 'ยืนยันมัดจำแล้ว แจ้งลูกค้าในเว็บแล้ว' });
  } catch (err) {
    serverError(res, err, 'admin/rentals/confirm');
  }
});

// PATCH /api/admin/rentals/:id/pickup — ลูกค้ารับเครื่องแล้ว (ร้านเก็บค่าเช่าแล้ว)
router.patch('/rentals/:id/pickup', guard, async (req, res) => {
  try {
    const [result] = await db.query(
      "UPDATE rentals SET status = 'picked_up', picked_up_at = NOW() WHERE id = ? AND status = 'reserved'",
      [req.params.id]
    );
    if (!result.affectedRows) {
      const r = await getRental(req.params.id);
      if (!r) return res.status(404).json({ message: 'ไม่พบการเช่านี้' });
      return res.status(400).json({ message: 'ส่งมอบได้เฉพาะการเช่าที่ยืนยันมัดจำแล้ว' });
    }
    res.json({ message: 'บันทึกการส่งมอบเครื่องแล้ว' });
  } catch (err) {
    serverError(res, err, 'admin/rentals/pickup');
  }
});

// PATCH /api/admin/rentals/:id/return — รับเครื่องคืน + คืนมัดจำ { deduct, note }
router.patch('/rentals/:id/return', guard, async (req, res) => {
  let conn;
  try {
    const r = await getRental(req.params.id);
    if (!r) return res.status(404).json({ message: 'ไม่พบการเช่านี้' });
    if (r.status !== 'picked_up') return res.status(400).json({ message: 'รับคืนได้เฉพาะการเช่าที่ส่งมอบเครื่องไปแล้ว' });
    const s = readSettlement(req.body, r.deposit_amount);
    if (s.error) return res.status(400).json({ message: s.error });
    const refund = Number(r.deposit_amount) - s.deduct;

    conn = await db.getConnection();
    await conn.beginTransaction();
    const [result] = await conn.query(
      `UPDATE rentals SET status = 'returned', returned_at = NOW(), deposit_status = ?, deposit_deduct = ?, admin_note = ?
       WHERE id = ? AND status = 'picked_up'`,
      [refund > 0 ? 'refunded' : 'forfeited', s.deduct, s.note || null, r.id]
    );
    if (!result.affectedRows) { await conn.rollback(); return res.status(409).json({ message: 'สถานะการเช่าเปลี่ยนไปแล้ว กรุณารีเฟรชหน้า' }); }
    await notifyCustomer(r, 'rental_returned', `คืนเครื่องเรียบร้อย ${r.confirm_code}`, [
      rentalLine(r),
      s.deduct > 0
        ? `คืนมัดจำ ${baht(refund)} (หัก ${baht(s.deduct)}: ${s.note})`
        : `คืนมัดจำเต็มจำนวน ${baht(r.deposit_amount)}`,
      s.deduct === 0 && s.note ? `หมายเหตุ: ${s.note}` : ''
    ], conn);
    await conn.commit();
    res.json({ message: `รับคืนแล้ว · คืนมัดจำ ${baht(refund)}`, refund });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    serverError(res, err, 'admin/rentals/return');
  } finally {
    if (conn) conn.release();
  }
});

// PATCH /api/admin/rentals/:id/cancel — ยกเลิก { reason/note, deduct }
// ยังไม่ยืนยันมัดจำ = ปฏิเสธ · ยืนยันแล้ว (ร้านถือมัดจำ) = คืนมัดจำ หรือหักบางส่วน/ทั้งหมด (เช่น ไม่มารับเครื่อง)
router.patch('/rentals/:id/cancel', guard, async (req, res) => {
  let conn;
  try {
    const r = await getRental(req.params.id);
    if (!r) return res.status(404).json({ message: 'ไม่พบการเช่านี้' });
    if (!['pending', 'reserved'].includes(r.status))
      return res.status(400).json({ message: r.status === 'cancelled' ? 'การเช่านี้ถูกยกเลิกไปแล้ว' : 'ส่งมอบเครื่องไปแล้ว ใช้ "รับคืน" แทนการยกเลิก' });

    const held = r.deposit_status === 'held';
    const s = readSettlement({ note: req.body.note ?? req.body.reason, deduct: held ? req.body.deduct : 0 }, r.deposit_amount);
    if (s.error) return res.status(400).json({ message: s.error });
    const refund = Number(r.deposit_amount) - s.deduct;

    conn = await db.getConnection();
    await conn.beginTransaction();
    const [result] = await conn.query(
      `UPDATE rentals SET status = 'cancelled', admin_note = ?, deposit_deduct = ?, deposit_status = ?
       WHERE id = ? AND status = ?`,
      [s.note || null, s.deduct, held ? (refund > 0 ? 'refunded' : 'forfeited') : r.deposit_status, r.id, r.status]
    );
    if (!result.affectedRows) { await conn.rollback(); return res.status(409).json({ message: 'สถานะการเช่าเปลี่ยนไปแล้ว กรุณารีเฟรชหน้า' }); }
    await notifyCustomer(r, 'rental_cancelled', `ร้านยกเลิกการเช่า ${r.confirm_code}`, [
      rentalLine(r),
      s.note ? `เหตุผล: ${s.note}` : 'ร้านไม่ได้ระบุเหตุผล หากสงสัยกรุณาติดต่อร้าน',
      held ? (s.deduct > 0 ? `คืนมัดจำ ${baht(refund)} (หัก ${baht(s.deduct)})` : `คืนมัดจำเต็มจำนวน ${baht(r.deposit_amount)}`)
        : r.slip_url ? 'หากโอนมัดจำไปแล้ว กรุณาติดต่อร้านเรื่องการคืนเงิน' : ''
    ], conn);
    await conn.commit();
    conn.release();
    conn = null;
    await markRentalHandled(r.id);
    res.json({ message: held ? `ยกเลิกแล้ว · คืนมัดจำ ${baht(refund)}` : 'ยกเลิกการเช่าแล้ว แจ้งลูกค้าในเว็บแล้ว', refund: held ? refund : 0 });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    serverError(res, err, 'admin/rentals/cancel');
  } finally {
    if (conn) conn.release();
  }
});

// ---- รายการเครื่องดนตรี ----
const TEXT_FIELDS = {
  name:        { label: 'ชื่อเครื่องดนตรี', max: 100, required: true },
  category:    { label: 'หมวดหมู่', max: 50 },
  description: { label: 'รายละเอียด', max: 1000 }
};
const NUM_FIELDS = {
  price_per_day: { label: 'ค่าเช่าต่อวัน', min: 0, max: 999999 },
  deposit:       { label: 'มัดจำ', min: 1, max: 999999 },
  quantity:      { label: 'จำนวนที่มี', min: 0, max: 999, int: true }
};

// ตรวจข้อมูลเครื่องดนตรี → { sets, vals } หรือ { error } · requireAll = ตอนเพิ่มใหม่
function readInstrument(b, requireAll) {
  const sets = [], vals = [];
  for (const [f, rule] of Object.entries(TEXT_FIELDS)) {
    if (!(f in b)) { if (requireAll && rule.required) return { error: `กรุณาใส่${rule.label}` }; continue; }
    if (typeof b[f] !== 'string') return { error: `${rule.label}ไม่ถูกต้อง` };
    const v = b[f].trim();
    if (rule.required && !v) return { error: `กรุณาใส่${rule.label}` };
    if (v.length > rule.max) return { error: `${rule.label}ยาวเกิน ${rule.max} ตัวอักษร` };
    sets.push(f); vals.push(v || null);
  }
  for (const [f, rule] of Object.entries(NUM_FIELDS)) {
    if (!(f in b)) { if (requireAll) return { error: `กรุณาใส่${rule.label}` }; continue; }
    const n = Number(b[f]);
    if (b[f] === '' || !Number.isFinite(n) || n < rule.min || n > rule.max || (rule.int && !Number.isInteger(n)))
      return { error: `${rule.label}ต้องเป็น${rule.int ? 'จำนวนเต็ม' : 'ตัวเลข'} ${rule.min}–${rule.max.toLocaleString()}` };
    sets.push(f); vals.push(rule.int ? n : Math.round(n * 100) / 100);
  }
  if ('status' in b) {
    if (!['available', 'unavailable'].includes(b.status)) return { error: 'status ต้องเป็น available หรือ unavailable' };
    sets.push('status'); vals.push(b.status);
  }
  return { sets, vals };
}

// POST /api/admin/instruments — เพิ่มเครื่องดนตรี
router.post('/instruments', guard, async (req, res) => {
  const d = readInstrument(req.body, true);
  if (d.error) return res.status(400).json({ message: d.error });
  try {
    const [result] = await db.query(
      `INSERT INTO instruments (${d.sets.join(', ')}) VALUES (${d.sets.map(() => '?').join(', ')})`,
      d.vals
    );
    res.status(201).json({ message: 'เพิ่มเครื่องดนตรีแล้ว', id: result.insertId });
  } catch (err) {
    serverError(res, err, 'admin/instruments/add');
  }
});

// PATCH /api/admin/instruments/:id — แก้ไข (ส่งมาเฉพาะช่องที่ต้องการแก้)
router.patch('/instruments/:id', guard, async (req, res) => {
  const d = readInstrument(req.body, false);
  if (d.error) return res.status(400).json({ message: d.error });
  if (!d.sets.length) return res.status(400).json({ message: 'ไม่มีข้อมูลให้แก้ไข' });
  try {
    const [result] = await db.query(
      `UPDATE instruments SET ${d.sets.map(f => `${f} = ?`).join(', ')} WHERE id = ? AND archived = 0`,
      [...d.vals, req.params.id]
    );
    if (!result.affectedRows) return res.status(404).json({ message: 'ไม่พบเครื่องดนตรีนี้' });
    res.json({ message: 'บันทึกข้อมูลเครื่องดนตรีแล้ว' });
  } catch (err) {
    serverError(res, err, 'admin/instruments/update');
  }
});

// PUT /api/admin/instruments/:id/image — เปลี่ยนรูปโปรไฟล์ (multipart: image)
router.put('/instruments/:id/image', guard, uploadInstrumentImage, async (req, res) => {
  const url = req.imageUrl;
  try {
    if (!url) return res.status(400).json({ message: 'กรุณาเลือกรูป' });
    const [[inst]] = await db.query('SELECT image_url FROM instruments WHERE id = ? AND archived = 0', [req.params.id]);
    if (!inst) { await removeInstrumentImage(url); return res.status(404).json({ message: 'ไม่พบเครื่องดนตรีนี้' }); }
    await db.query('UPDATE instruments SET image_url = ? WHERE id = ?', [url, req.params.id]);
    if (inst.image_url && inst.image_url !== url) removeInstrumentImage(inst.image_url);
    res.json({ message: 'เปลี่ยนรูปแล้ว', image_url: url });
  } catch (err) {
    removeInstrumentImage(url);
    serverError(res, err, 'admin/instruments/image');
  }
});

// DELETE /api/admin/instruments/:id/image — เอารูปออก (กลับไปใช้ไอคอน)
router.delete('/instruments/:id/image', guard, async (req, res) => {
  try {
    const [[inst]] = await db.query('SELECT image_url FROM instruments WHERE id = ? AND archived = 0', [req.params.id]);
    if (!inst) return res.status(404).json({ message: 'ไม่พบเครื่องดนตรีนี้' });
    await db.query('UPDATE instruments SET image_url = NULL WHERE id = ?', [req.params.id]);
    removeInstrumentImage(inst.image_url);
    res.json({ message: 'เอารูปออกแล้ว' });
  } catch (err) {
    serverError(res, err, 'admin/instruments/image-remove');
  }
});

// DELETE /api/admin/instruments/:id — ลบเครื่องดนตรี
// มีการจอง/เช่าที่ยังไม่จบ → ลบไม่ได้ · มีประวัติการเช่า → ซ่อนไว้ (ประวัติลูกค้ายังเห็นชื่อเครื่อง) · ไม่มีเลย → ลบจริง
router.delete('/instruments/:id', guard, async (req, res) => {
  try {
    const [[inst]] = await db.query('SELECT id, name, image_url FROM instruments WHERE id = ? AND archived = 0', [req.params.id]);
    if (!inst) return res.status(404).json({ message: 'ไม่พบเครื่องดนตรีนี้' });
    const [[{ active, total }]] = await db.query(
      'SELECT COALESCE(SUM(status IN (?)), 0) AS active, COUNT(*) AS total FROM rentals WHERE instrument_id = ?',
      [ACTIVE_STATUSES, inst.id]
    );
    if (Number(active))
      return res.status(409).json({ message: `ลบไม่ได้ — ยังมีการจอง/เช่าที่ยังไม่จบ ${active} รายการ ให้จัดการที่แท็บ "การเช่า" ก่อน หรือปิดให้เช่าไว้แทน` });
    if (Number(total)) {
      await db.query("UPDATE instruments SET archived = 1, status = 'unavailable', image_url = NULL WHERE id = ?", [inst.id]);
    } else {
      await db.query('DELETE FROM instruments WHERE id = ?', [inst.id]);
    }
    removeInstrumentImage(inst.image_url);
    res.json({ message: `ลบ ${inst.name} แล้ว` });
  } catch (err) {
    serverError(res, err, 'admin/instruments/delete');
  }
});

module.exports = router;
