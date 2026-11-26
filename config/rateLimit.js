// จำกัดจำนวนครั้งที่เรียก API ต่อ IP (เก็บในหน่วยความจำ ไม่ต้องติดตั้งแพ็กเกจเพิ่ม)
// ใช้กับ login / change-password เพื่อกันการสุ่มเดารหัสผ่าน
function rateLimit({ windowMs, max, message }) {
  const hits = new Map();

  // ล้างรายการที่หมดเวลาแล้ว ไม่ให้ Map โตไปเรื่อย ๆ
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.reset <= now) hits.delete(key);
  }, windowMs).unref();

  return (req, res, next) => {
    const key = req.ip;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    if (entry.count > max) {
      res.set('Retry-After', Math.ceil((entry.reset - now) / 1000));
      return res.status(429).json({ message });
    }
    next();
  };
}

module.exports = { rateLimit };
