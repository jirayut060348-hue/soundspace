// เก็บไฟล์ที่อัปโหลด (สลิป / PDF ประกาศ)
// 1) ฐานข้อมูล (ตาราง files) = ที่เก็บหลัก — โฮสต์บนคลาวด์ (เช่น Render) ล้างดิสก์ทุกครั้งที่รีสตาร์ต
//    ไฟล์ในฐานข้อมูลจึงไม่หาย และย้ายเซิร์ฟเวอร์ได้โดยไม่ต้องย้ายโฟลเดอร์
// 2) โฟลเดอร์ uploads/ = สำเนาบนเครื่อง ไว้เปิดดู/สำรองได้ง่าย จัดเป็นระเบียบ:
//      uploads/slips/2026-12/SND-C48FD2_slip-1796962121988-464141.png   (เดือนที่อัปโหลด, ขึ้นต้นด้วยรหัสการจอง)
//      uploads/announcements/doc-1795707011406-889557.pdf
//    เขียนสำเนาไม่สำเร็จ (เช่น ดิสก์เต็ม) ไม่กระทบการทำงาน เพราะไฟล์หลักอยู่ในฐานข้อมูลแล้ว
// URL ที่ใช้ในเว็บยังเป็นรูปแบบเดิม /uploads/xxx — เสิร์ฟจากฐานข้อมูล (โฟลเดอร์ uploads/ ไม่เปิดให้เข้าตรง)
const fs      = require('fs');
const path    = require('path');
const express = require('express');
const db      = require('./db');

const UPLOAD_DIR  = path.join(__dirname, '..', 'uploads');
const SLIP_DIR    = path.join(UPLOAD_DIR, 'slips');
const ANNOUNCE_DIR = path.join(UPLOAD_DIR, 'announcements');
const POPUP_DIR   = path.join(UPLOAD_DIR, 'popup');
const PAYMENT_DIR = path.join(UPLOAD_DIR, 'payment');
const INSTRUMENT_DIR = path.join(UPLOAD_DIR, 'instrument');
const URL_RE = /^\/uploads\/((announcements|popup|payment|instrument)\/)?[\w.-]+$/;

// เดือน (YYYY-MM เวลาไทย) จากเวลาในชื่อไฟล์ slip-<มิลลิวินาที>-xxx.jpg
function slipMonth(name) {
  const ms = Number((name.match(/^slip-(\d{10,})-/) || [])[1]);
  const d  = ms ? new Date(ms) : new Date();
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit' }).format(d);
}

// ตำแหน่งสำเนาบนดิสก์ของ url — label (เช่น รหัสการจอง) ใส่หน้าชื่อไฟล์สลิป
function diskPath(url, label) {
  const name = path.basename(url);
  if (url.startsWith('/uploads/announcements/')) return path.join(ANNOUNCE_DIR, name);
  if (url.startsWith('/uploads/popup/')) return path.join(POPUP_DIR, name);
  if (url.startsWith('/uploads/payment/')) return path.join(PAYMENT_DIR, name);
  if (url.startsWith('/uploads/instrument/')) return path.join(INSTRUMENT_DIR, name);
  const safeLabel = String(label || '').replace(/[^\w-]/g, '');
  return path.join(SLIP_DIR, slipMonth(name), safeLabel ? `${safeLabel}_${name}` : name);
}

// หาสำเนาของ url บนดิสก์ (ชื่ออาจมีรหัสการจองนำหน้า)
function findDiskCopies(url) {
  const name = path.basename(url);
  if (url.startsWith('/uploads/announcements/')) return [path.join(ANNOUNCE_DIR, name)];
  if (url.startsWith('/uploads/popup/')) return [path.join(POPUP_DIR, name)];
  if (url.startsWith('/uploads/payment/')) return [path.join(PAYMENT_DIR, name)];
  if (url.startsWith('/uploads/instrument/')) return [path.join(INSTRUMENT_DIR, name)];
  const dir = path.join(SLIP_DIR, slipMonth(name));
  try {
    return fs.readdirSync(dir).filter(f => f === name || f.endsWith('_' + name)).map(f => path.join(dir, f));
  } catch { return []; }
}

// งานเขียนสำเนาที่ยังไม่เสร็จ — ให้การลบรอก่อน ไม่งั้นไฟล์อาจถูกเขียนลงมาหลังจากลบไปแล้ว
const pendingWrites = new Map();

function writeDiskCopy(url, buffer, label) {
  const file = diskPath(url, label);
  const job = fs.promises.mkdir(path.dirname(file), { recursive: true })
    .then(() => fs.promises.writeFile(file, buffer))
    .catch(err => console.error('เขียนสำเนาไฟล์ลงโฟลเดอร์ uploads ไม่ได้:', err.message))
    .finally(() => pendingWrites.delete(url));
  pendingWrites.set(url, job);
}

// ลบไฟล์บนดิสก์ — ลองซ้ำเมื่อไฟล์ถูกล็อกชั่วคราว (เช่น โปรแกรมสแกนไวรัสบน Windows กำลังเปิดไฟล์ใหม่อยู่)
function removeDiskFile(file) {
  return fs.promises.rm(file, { force: true, maxRetries: 5, retryDelay: 200 })
    .catch(err => console.error('ลบสำเนาไฟล์ในโฟลเดอร์ uploads ไม่ได้:', file, err.message));
}

// บันทึกไฟล์ลงฐานข้อมูล + สำเนาในโฟลเดอร์ uploads/  (options.label = รหัสการจอง สำหรับตั้งชื่อสลิป)
async function saveFile(url, mime, buffer, options = {}) {
  await db.query('INSERT INTO files (path, mime, size, data) VALUES (?, ?, ?, ?)', [url, mime, buffer.length, buffer]);
  writeDiskCopy(url, buffer, options.label);
}

// ลบไฟล์ทั้งในฐานข้อมูลและสำเนาบนดิสก์ — เฉพาะใต้ /uploads/ เท่านั้น
async function deleteFile(url) {
  if (!URL_RE.test(url || '')) return;
  await db.query('DELETE FROM files WHERE path = ?', [url]).catch(() => {});
  await pendingWrites.get(url);
  await Promise.all(findDiskCopies(url).map(removeDiskFile));
}

// เสิร์ฟไฟล์จากฐานข้อมูล ไม่พบ → 404 (ไม่ส่งหน้าเว็บกลับไปแทนรูป/PDF)
const router = express.Router();
router.get(URL_RE, async (req, res, next) => {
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

module.exports = { saveFile, deleteFile, diskPath, filesRouter: router, UPLOAD_DIR, SLIP_DIR, ANNOUNCE_DIR, POPUP_DIR, PAYMENT_DIR, INSTRUMENT_DIR };
