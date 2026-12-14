// อัปโหลดรูปสลิป — ใช้ร่วมกันระหว่างการจองห้อง (routes/bookings.js) และการเช่าเครื่องดนตรี (routes/rentals.js)
const multer = require('multer');
const path   = require('path');
const { serverError } = require('./errors');

// รับเฉพาะรูป และตั้งนามสกุลไฟล์เองจากชนิดไฟล์ (ไม่เชื่อชื่อไฟล์ที่ผู้ใช้ส่งมา)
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

module.exports = { SLIP_TYPES, looksLikeImage, uploadSlip };
