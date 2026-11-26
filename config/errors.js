// ตอบกลับ error แบบไม่เปิดเผยรายละเอียดภายใน (บันทึกรายละเอียดไว้ใน log ฝั่งเซิร์ฟเวอร์แทน)
function serverError(res, err, where = '') {
  console.error(`[${new Date().toISOString()}] ${where}`, err);
  res.status(500).json({ message: 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง' });
}

module.exports = { serverError };
