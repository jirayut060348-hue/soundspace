const express = require('express');
const db      = require('../config/db');
const { serverError } = require('../config/errors');
const { POPUP_URL_RE } = require('../config/popupUpload');
const router  = express.Router();

// อ่านป๊อปอัป (แถวเดียว id = 1) — ใช้ร่วมกับหน้าแอดมิน
async function getPopup() {
  const [[row]] = await db.query('SELECT image_url, enabled, updated_at FROM site_popup WHERE id = 1');
  const image = row && POPUP_URL_RE.test(row.image_url || '') ? row.image_url : null;
  return {
    image_url: image,
    enabled: !!(row && row.enabled && image),
    // เปลี่ยนรูป/เปิดใหม่ → version เปลี่ยน → ลูกค้าที่ปิดไปแล้วจะเห็นอีกครั้ง
    version: row ? new Date(row.updated_at).getTime() : 0
  };
}

// GET /api/popup — ป๊อปอัปหน้าแรก (ปิดอยู่ = { enabled: false })
router.get('/', async (req, res) => {
  try {
    const p = await getPopup();
    res.set('Cache-Control', 'no-store');
    res.json(p.enabled ? p : { enabled: false });
  } catch (err) {
    serverError(res, err, 'popup');
  }
});

module.exports = router;
module.exports.getPopup = getPopup;
