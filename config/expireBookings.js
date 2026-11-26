const db = require('./db');

// เวลาที่ให้อัปโหลดสลิปหลังจากจอง (นาที)
const SLIP_DEADLINE_MINUTES = 30;

// ยกเลิกการจองที่ยังรอยืนยันและไม่ได้อัปโหลดสลิปภายในเวลาที่กำหนด
async function expireStaleBookings() {
  const [result] = await db.query(
    `UPDATE bookings SET status = 'cancelled'
     WHERE status = 'pending' AND slip_url IS NULL
       AND created_at < NOW() - INTERVAL ? MINUTE`,
    [SLIP_DEADLINE_MINUTES]
  );
  if (result.affectedRows)
    console.log(`Auto-cancelled ${result.affectedRows} booking(s) without slip`);
  return result.affectedRows;
}

module.exports = { expireStaleBookings, SLIP_DEADLINE_MINUTES };
