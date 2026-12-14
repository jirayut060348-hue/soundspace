// ตั้งค่าหน้าร้าน (แอดมิน): ช่องทางติดต่อ + สีธีม — mount ที่ /api/admin
const express = require('express');
const { authMiddleware } = require('./auth');
const { adminOnly }      = require('./admin');
const { serverError }    = require('../config/errors');
const { getSiteSettings, readSiteSettings, saveSiteSettings } = require('../config/siteSettings');
const router = express.Router();

const guard = [authMiddleware, adminOnly];

// GET /api/admin/site-settings
router.get('/site-settings', guard, async (req, res) => {
  try {
    res.json(await getSiteSettings());
  } catch (err) {
    serverError(res, err, 'admin/site-settings');
  }
});

// PUT /api/admin/site-settings — { contact?: {phone, line, ...}, theme_color?: '#RRGGBB' }
router.put('/site-settings', guard, async (req, res) => {
  const data = readSiteSettings(req.body || {});
  if (data.error) return res.status(400).json({ message: data.error, field: data.field });
  try {
    await saveSiteSettings(data);
    const s = await getSiteSettings();
    res.json({
      ...s,
      message: data.contact && data.theme_color ? 'บันทึกแล้ว'
        : data.contact ? 'บันทึกช่องทางติดต่อแล้ว ลูกค้าเห็นทันที'
        : 'เปลี่ยนสีธีมแล้ว ลูกค้าเห็นสีใหม่เมื่อเปิดเว็บครั้งถัดไป'
    });
  } catch (err) {
    serverError(res, err, 'admin/site-settings-save');
  }
});

module.exports = router;
