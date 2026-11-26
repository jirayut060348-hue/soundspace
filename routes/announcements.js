const express = require('express');
const db      = require('../config/db');
const { serverError } = require('../config/errors');
const router  = express.Router();

// GET /api/announcements — ข่าวประชาสัมพันธ์ (ปักหมุดขึ้นก่อน แล้วเรียงใหม่สุด)
router.get('/', async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT id, title, body, pdf_url, pdf_name, pinned, created_at, updated_at
       FROM announcements
       ORDER BY pinned DESC, created_at DESC`
    );
    res.json(rows);
  } catch (err) {
    serverError(res, err, 'announcements');
  }
});

module.exports = router;
