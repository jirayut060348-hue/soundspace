const multer = require('multer');
const crypto = require('crypto');
const { serverError } = require('./errors');
const { saveFile, deleteFile } = require('./fileStore');

// รูปป๊อปอัปหน้าแรก เก็บในฐานข้อมูลที่ path /uploads/popup/popup-xxxx.jpg
const POPUP_MAX_MB = 8;
const POPUP_URL_RE = /^\/uploads\/popup\/popup-[\w-]+\.(jpg|png|webp|gif)$/;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: POPUP_MAX_MB * 1024 * 1024, files: 1 }
});

// ชนิดรูปจาก "magic bytes" ต้นไฟล์ (ไม่เชื่อชื่อ/ชนิดไฟล์ที่เบราว์เซอร์ส่งมา)
function imageType(buffer) {
  const b = buffer.subarray(0, 12);
  if (b.length < 12) return null;
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return { ext: 'jpg', mime: 'image/jpeg' };
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return { ext: 'png', mime: 'image/png' };
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString())) return { ext: 'gif', mime: 'image/gif' };
  return null;
}

// รับรูป (ช่อง image, ไม่บังคับ) → ตรวจ → บันทึกลงฐานข้อมูลที่ /uploads/<kind>/<kind>-xxxx.ext → url ใน req.imageUrl
function imageUploader(kind) {
  return (req, res, next) => upload.single('image')(req, res, async (err) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE')
      return res.status(400).json({ message: `รูปต้องไม่เกิน ${POPUP_MAX_MB}MB` });
    if (err instanceof multer.MulterError) return res.status(400).json({ message: 'อัปโหลดได้ครั้งละ 1 รูป' });
    if (err) return serverError(res, err, `${kind} upload`);
    req.imageUrl = null;
    if (!req.file) return next();
    const type = imageType(req.file.buffer);
    if (!type) return res.status(400).json({ message: 'ไฟล์นี้ไม่ใช่รูปภาพ (รองรับ JPG, PNG, WEBP, GIF)' });
    const url = `/uploads/${kind}/${kind}-${Date.now()}-${crypto.randomInt(1e9)}.${type.ext}`;
    try {
      await saveFile(url, type.mime, req.file.buffer);
    } catch (e) {
      return serverError(res, e, `${kind} save`);
    }
    req.imageUrl = url;
    next();
  });
}

const popupUploader = imageUploader('popup');
function uploadPopupImage(req, res, next) {
  popupUploader(req, res, () => { req.popupUrl = req.imageUrl; next(); });
}

function removePopupImage(url) {
  if (POPUP_URL_RE.test(url || '')) deleteFile(url);
}

// รูปในหน้า "โอนเงินแล้วแนบสลิป" (เช่น QR พร้อมเพย์) — /uploads/payment/payment-xxxx.jpg
const PAY_IMAGE_URL_RE = /^\/uploads\/payment\/payment-[\w-]+\.(jpg|png|webp|gif)$/;
const uploadPayImage = imageUploader('payment');
function removePayImage(url) {
  if (PAY_IMAGE_URL_RE.test(url || '')) return deleteFile(url);
}

// รูปโปรไฟล์เครื่องดนตรีให้เช่า — /uploads/instrument/instrument-xxxx.jpg
const INSTRUMENT_IMAGE_URL_RE = /^\/uploads\/instrument\/instrument-[\w-]+\.(jpg|png|webp|gif)$/;
const uploadInstrumentImage = imageUploader('instrument');
function removeInstrumentImage(url) {
  if (INSTRUMENT_IMAGE_URL_RE.test(url || '')) return deleteFile(url);
}

module.exports = {
  uploadPopupImage, removePopupImage, POPUP_URL_RE, POPUP_MAX_MB, uploadPayImage, removePayImage, PAY_IMAGE_URL_RE,
  uploadInstrumentImage, removeInstrumentImage
};
