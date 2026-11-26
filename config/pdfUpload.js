const multer = require('multer');
const path   = require('path');
const crypto = require('crypto');
const { serverError } = require('./errors');
const { saveFile, deleteFile } = require('./fileStore');

// ไฟล์ PDF ของประกาศ เก็บในฐานข้อมูลที่ path /uploads/announcements/doc-xxxx.pdf
const PDF_MAX_MB = 10;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PDF_MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = file.mimetype === 'application/pdf' && path.extname(file.originalname).toLowerCase() === '.pdf';
    if (!ok) req.rejectedFile = true;  // แจ้งกลับว่าไฟล์ผิดชนิด แทนที่จะทิ้งไฟล์ไปเงียบ ๆ
    cb(null, ok);
  }
});

// ตรวจเนื้อไฟล์จริงว่าขึ้นต้นด้วย %PDF-
function looksLikePdf(buffer) {
  return buffer.subarray(0, 5).toString() === '%PDF-';
}

// multer อ่านชื่อไฟล์เป็น latin1 — แปลงกลับเป็น UTF-8 ให้ชื่อภาษาไทยไม่เพี้ยน
function originalName(file) {
  return Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200);
}

// รับไฟล์ → ตรวจ → บันทึกลงฐานข้อมูล → ส่ง url ต่อให้ route ใน req.pdfUrl
function uploadPdf(req, res, next) {
  upload.single('pdf')(req, res, async (err) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE')
      return res.status(400).json({ message: `ไฟล์ใหญ่เกิน ${PDF_MAX_MB}MB` });
    if (err) return serverError(res, err, 'pdf upload');
    if (req.rejectedFile) return res.status(400).json({ message: 'แนบได้เฉพาะไฟล์ PDF' });
    req.pdfUrl = null;
    if (req.file) {
      if (!looksLikePdf(req.file.buffer)) return res.status(400).json({ message: 'ไฟล์นี้ไม่ใช่ PDF' });
      // ตั้งชื่อไฟล์เอง ไม่ใช้ชื่อที่ผู้ใช้ส่งมา (ชื่อเดิมเก็บไว้แสดงผลใน announcements.pdf_name)
      const url = '/uploads/announcements/doc-' + Date.now() + '-' + crypto.randomInt(1e6) + '.pdf';
      try {
        await saveFile(url, 'application/pdf', req.file.buffer);
      } catch (e) {
        return serverError(res, e, 'pdf save');
      }
      req.pdfUrl = url;
    }
    next();
  });
}

// ลบไฟล์ PDF จาก url ที่เก็บในฐานข้อมูล (เฉพาะไฟล์ในโฟลเดอร์ประกาศเท่านั้น)
function removePdf(url) {
  if (/^\/uploads\/announcements\/[\w.-]+\.pdf$/.test(url || '')) deleteFile(url);
}

module.exports = { uploadPdf, removePdf, originalName, PDF_MAX_MB };
