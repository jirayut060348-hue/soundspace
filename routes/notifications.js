const express = require('express');
const db      = require('../config/db');
const { authMiddleware } = require('./auth');
const { serverError }    = require('../config/errors');
const router  = express.Router();

// รายการแจ้งเตือนที่แสดงในกระดิ่ง (ล่าสุดก่อน) — เก่ากว่านี้ไม่ต้องโหลดมา
const LIST_LIMIT = 20;

// GET /api/notifications — แจ้งเตือนของฉัน + จำนวนที่ยังไม่อ่าน
router.get('/', authMiddleware, async (req, res) => {
  try {
    const [items] = await db.query(
      `SELECT n.id, n.booking_id, n.rental_id, n.type, n.title, n.body, n.read_at, n.created_at
       FROM notifications n WHERE n.user_id = ? ORDER BY n.created_at DESC, n.id DESC LIMIT ?`,
      [req.user.id, LIST_LIMIT]
    );
    const [[{ unread }]] = await db.query(
      'SELECT COUNT(*) AS unread FROM notifications WHERE user_id = ? AND read_at IS NULL',
      [req.user.id]
    );
    res.json({ unread: Number(unread), items });
  } catch (err) {
    serverError(res, err, 'notifications');
  }
});

// PATCH /api/notifications/read-all — ทำเครื่องหมายว่าอ่านแล้วทั้งหมด
router.patch('/read-all', authMiddleware, async (req, res) => {
  try {
    await db.query('UPDATE notifications SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL', [req.user.id]);
    res.json({ message: 'อ่านแล้วทั้งหมด' });
  } catch (err) {
    serverError(res, err, 'notifications/read-all');
  }
});

// PATCH /api/notifications/:id/read — อ่านแล้ว 1 รายการ (เฉพาะของตัวเอง)
router.patch('/:id/read', authMiddleware, async (req, res) => {
  try {
    await db.query(
      'UPDATE notifications SET read_at = NOW() WHERE id = ? AND user_id = ? AND read_at IS NULL',
      [req.params.id, req.user.id]
    );
    res.json({ message: 'อ่านแล้ว' });
  } catch (err) {
    serverError(res, err, 'notifications/read');
  }
});

module.exports = router;
