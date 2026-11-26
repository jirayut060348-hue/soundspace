// เก็บไฟล์ที่อัปโหลด (สลิป / PDF ประกาศ) ไว้ในฐานข้อมูลแทนดิสก์
// เหตุผล: โฮสต์บนคลาวด์ส่วนใหญ่ (เช่น Render) ล้างดิสก์ทุกครั้งที่รีสตาร์ต/deploy ใหม่
// ไฟล์ในฐานข้อมูลจึงไม่หาย และย้ายเซิร์ฟเวอร์ได้โดยไม่ต้องย้ายโฟลเดอร์ uploads
// URL ยังเป็นรูปแบบเดิม (/uploads/xxx) — ไฟล์เก่าที่อยู่บนดิสก์ยังเปิดได้ตามปกติ
const fs      = require('fs');
const path    = require('path');
const express = require('express');
const db      = require('./db');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

async function saveFile(url, mime, buffer) {
  await db.query('INSERT INTO files (path, mime, size, data) VALUES (?, ?, ?, ?)', [url, mime, buffer.length, buffer]);
}

// ลบไฟล์ทั้งในฐานข้อมูลและบนดิสก์ (ไฟล์เก่าก่อนย้ายมาเก็บในฐานข้อมูล) — เฉพาะใต้ /uploads/ เท่านั้น
async function deleteFile(url) {
  if (!/^\/uploads\/(announcements\/)?[\w.-]+$/.test(url || '')) return;
  await db.query('DELETE FROM files WHERE path = ?', [url]).catch(() => {});
  fs.unlink(path.join(PUBLIC_DIR, url), () => {});
}

// เสิร์ฟไฟล์จากฐานข้อมูล (วางหลัง express.static — ถ้าไม่มีบนดิสก์จึงมาหาที่นี่)
// ไม่พบ → 404 (ไม่ส่งหน้าเว็บกลับไปแทนรูป/PDF)
const router = express.Router();
router.get(/^\/uploads\/(announcements\/)?[\w.-]+$/, async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT mime, data FROM files WHERE path = ?', [req.path]);
    if (!rows.length) return res.status(404).send('ไม่พบไฟล์');
    res.set({
      'Content-Type': rows[0].mime,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      // ชื่อไฟล์สุ่มใหม่ทุกครั้ง เนื้อไฟล์ไม่เปลี่ยน จึงให้เบราว์เซอร์ cache ได้นาน
      'Cache-Control': 'public, max-age=31536000, immutable'
    });
    res.send(rows[0].data);
  } catch (err) {
    next(err);
  }
});

module.exports = { saveFile, deleteFile, filesRouter: router };
