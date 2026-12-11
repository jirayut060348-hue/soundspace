const multer = require('multer');
const crypto = require('crypto');
const { serverError } = require('./errors');
const { saveFile, deleteFile } = require('./fileStore');

// รูปภาพของประกาศ เก็บในฐานข้อมูลที่ path /uploads/announcements/img-xxxx.jpg
// (ประกาศเก่าที่แนบ PDF ไว้ยังเปิดได้ตามเดิม แต่แนบ PDF ใหม่ไม่ได้แล้ว)
const IMAGE_MAX_MB = 5;
const IMAGE_MAX_COUNT = 6;
const IMAGE_URL_RE = /^\/uploads\/announcements\/img-[\w-]+\.(jpg|png|webp|gif)$/;
const PDF_URL_RE   = /^\/uploads\/announcements\/[\w.-]+\.pdf$/;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMAGE_MAX_MB * 1024 * 1024, files: IMAGE_MAX_COUNT },
  fileFilter: (req, file, cb) => {
    const ok = /^image\//.test(file.mimetype);
    if (!ok) req.rejectedFile = true;  // แจ้งกลับว่าไฟล์ผิดชนิด แทนที่จะทิ้งไฟล์ไปเงียบ ๆ
    cb(null, ok);
  }
});

// ชนิดรูปจาก "magic bytes" ต้นไฟล์ (ไม่เชื่อชื่อ/ชนิดไฟล์ที่เบราว์เซอร์ส่งมา) — ไม่ใช่รูปที่รองรับ → null
function imageType(buffer) {
  const b = buffer.subarray(0, 12);
  if (b.length < 12) return null;
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return { ext: 'jpg', mime: 'image/jpeg' };
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return { ext: 'png', mime: 'image/png' };
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (b.subarray(0, 6).toString() === 'GIF87a' || b.subarray(0, 6).toString() === 'GIF89a') return { ext: 'gif', mime: 'image/gif' };
  return null;
}

// รับรูป (ช่อง images ได้หลายไฟล์) → ตรวจ → บันทึกลงฐานข้อมูล → ส่ง url ต่อให้ route ใน req.imageUrls
function uploadImages(req, res, next) {
  upload.array('images', IMAGE_MAX_COUNT)(req, res, async (err) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE')
      return res.status(400).json({ message: `รูปแต่ละรูปต้องไม่เกิน ${IMAGE_MAX_MB}MB` });
    if (err instanceof multer.MulterError && (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE'))
      return res.status(400).json({ message: `แนบรูปได้ไม่เกิน ${IMAGE_MAX_COUNT} รูป` });
    if (err) return serverError(res, err, 'image upload');
    if (req.rejectedFile) return res.status(400).json({ message: 'แนบได้เฉพาะไฟล์รูปภาพ (JPG, PNG, WEBP, GIF)' });

    const files = req.files || [];
    const types = files.map(f => imageType(f.buffer));
    if (types.some(t => !t)) return res.status(400).json({ message: 'มีไฟล์ที่ไม่ใช่รูปภาพ (รองรับ JPG, PNG, WEBP, GIF)' });

    req.imageUrls = [];
    try {
      for (let i = 0; i < files.length; i++) {
        // ตั้งชื่อไฟล์เอง ไม่ใช้ชื่อที่ผู้ใช้ส่งมา
        const url = `/uploads/announcements/img-${Date.now()}-${crypto.randomInt(1e9)}.${types[i].ext}`;
        await saveFile(url, types[i].mime, files[i].buffer);
        req.imageUrls.push(url);
      }
    } catch (e) {
      removeImages(req.imageUrls);
      return serverError(res, e, 'image save');
    }
    next();
  });
}

// อ่านคอลัมน์ images (JSON) ให้เป็น array ของ url ที่ถูกต้องเท่านั้น
function parseImages(value) {
  try {
    const arr = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(arr) ? arr.filter(u => IMAGE_URL_RE.test(u)) : [];
  } catch { return []; }
}

function removeImages(urls) {
  for (const u of urls || []) if (IMAGE_URL_RE.test(u)) deleteFile(u);
}

// ลบไฟล์ PDF เก่าของประกาศ (เฉพาะไฟล์ในโฟลเดอร์ประกาศเท่านั้น)
function removePdf(url) {
  if (PDF_URL_RE.test(url || '')) deleteFile(url);
}

module.exports = { uploadImages, parseImages, removeImages, removePdf, IMAGE_MAX_COUNT, IMAGE_MAX_MB };
