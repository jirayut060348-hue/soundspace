const express = require('express');
const db      = require('../config/db');
const { serverError } = require('../config/errors');
const { PAY_IMAGE_URL_RE } = require('../config/popupUpload');
const router  = express.Router();

const PAY_IMAGES_MAX = 6;

// รูปในหน้า "โอนเงินแล้วแนบสลิป" เรียงตามลำดับที่เพิ่ม — ใช้ร่วมกับหน้าแอดมิน
async function listPayImages() {
  const [rows] = await db.query('SELECT id, image_url, caption FROM pay_images ORDER BY id');
  return rows.filter(r => PAY_IMAGE_URL_RE.test(r.image_url));
}

// GET /api/pay-images
router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await listPayImages());
  } catch (err) {
    serverError(res, err, 'pay-images');
  }
});

module.exports = router;
module.exports.listPayImages = listPayImages;
module.exports.PAY_IMAGES_MAX = PAY_IMAGES_MAX;
