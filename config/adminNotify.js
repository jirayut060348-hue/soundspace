// แจ้งเตือนแอดมินในเว็บ (ไอคอนกระดิ่ง) — สร้างแจ้งเตือน 1 แถวต่อแอดมิน 1 คน แต่ละคนอ่าน/ยังไม่อ่านแยกกัน
// ใช้คู่กับ Telegram (config/telegram.js): Telegram ไว้ดูบนมือถือ กระดิ่งไว้ดูตอนเปิดหน้าเว็บ
const db = require('./db');

const ADMIN_TYPES = {
  admin_new_booking:    b => `มีการจองใหม่ · ${b.confirm_code}`,
  admin_slip_uploaded:  b => `คุณ${b.user_name} ส่งสลิปแล้ว · รอตรวจ`,
  admin_user_cancelled: b => `คุณ${b.user_name} ยกเลิกการจอง`
};

const thaiDate = d => new Date(String(d).slice(0, 10) + 'T00:00:00Z')
  .toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const baht = n => '฿' + Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });

async function notifyAdmins(type, bookingId) {
  const makeTitle = ADMIN_TYPES[type];
  if (!makeTitle) throw new Error('unknown admin notification type: ' + type);
  const [[b]] = await db.query(
    `SELECT b.*, u.name AS user_name, r.name AS room_name
     FROM bookings b JOIN users u ON b.user_id = u.id JOIN rooms r ON b.room_id = r.id WHERE b.id = ?`,
    [bookingId]
  );
  if (!b) return;
  const title = makeTitle(b).slice(0, 150);
  const body = [
    type === 'admin_new_booking' ? `คุณ${b.user_name}` : b.confirm_code,
    b.room_name,
    `${thaiDate(b.booking_date)} ${String(b.start_time).slice(0, 5)}–${String(b.end_time).slice(0, 5)} น.`,
    baht(b.total_price)
  ].join(' · ').slice(0, 500);
  // ลูกค้ายกเลิกเอง → แจ้งเตือน "จองใหม่/ส่งสลิป" ของรายการนี้ไม่ต้องจัดการแล้ว
  if (type === 'admin_user_cancelled') await markBookingHandled(bookingId);
  // ไม่แจ้งแอดมินที่เป็นคนทำรายการเอง (เช่น แอดมินจองห้องให้ตัวเอง)
  await db.query(
    `INSERT INTO notifications (user_id, booking_id, type, title, body)
     SELECT id, ?, ?, ?, ? FROM users WHERE role = 'admin' AND id <> ?`,
    [bookingId, type, title, body, b.user_id]
  );
}

// เรียกแบบไม่ต้องรอ — แจ้งเตือนล้มเหลวต้องไม่ทำให้การจองของลูกค้าพัง
function notifyAdminsLater(type, bookingId) {
  notifyAdmins(type, bookingId).catch(err => console.error('Admin notify failed:', err.message));
}

// แอดมินจัดการการจองนี้แล้ว (ยืนยัน/ยกเลิก) → แจ้งเตือนเรื่องนี้ของแอดมินทุกคนถือว่าอ่านแล้ว
function markBookingHandled(bookingId) {
  return db.query(
    "UPDATE notifications SET read_at = NOW() WHERE booking_id = ? AND type LIKE 'admin\\_%' AND read_at IS NULL",
    [bookingId]
  ).catch(err => console.error('Admin notify mark-read failed:', err.message));
}

module.exports = { notifyAdmins, notifyAdminsLater, markBookingHandled, ADMIN_TYPES };
