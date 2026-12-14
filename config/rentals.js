// กติกาและการคำนวณของระบบเช่าเครื่องดนตรี (ใช้ทั้งฝั่งลูกค้าและแอดมิน)
const db = require('./db');
const { todayInBangkok } = require('./booking-rules');
const { SLIP_DEADLINE_MINUTES } = require('./expireBookings');

const MAX_RENTAL_DAYS  = 30;  // เช่าได้นานสุดต่อครั้ง
const MAX_ADVANCE_DAYS = 90;  // จองล่วงหน้าได้ไม่เกิน

// การเช่าที่ยังกันเครื่องไว้ (ยังไม่จบ)
const ACTIVE_STATUSES = ['pending', 'reserved', 'picked_up'];

const toUTC = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const addDays = (s, n) => new Date(toUTC(s) + n * 86400000).toISOString().slice(0, 10);
// จำนวนวันเช่า นับรวมวันรับและวันคืน (รับ 1 → คืน 3 = 3 วัน)
const rentalDays = (start, end) => Math.round((toUTC(end) - toUTC(start)) / 86400000) + 1;

// จำนวนชิ้นที่ว่างตลอดช่วง start..end ของเครื่องดนตรีแต่ละชิ้น → { [instrument_id]: ว่างกี่ชิ้น }
// นับรายวัน (วันที่มีคนเช่ามากที่สุดในช่วงนั้น) — เครื่องที่ลูกค้ารับไปแล้วแต่ยังไม่คืน ถือว่าไม่ว่างจนกว่าจะคืนจริง
// conn: ส่ง connection ของ transaction มาเมื่อต้องล็อกแถว (ตอนสร้างการเช่า)
async function freeCounts(instruments, start, end, conn = db) {
  if (!instruments.length) return {};
  const today = todayInBangkok();
  const ids = instruments.map(i => i.id);
  const [rows] = await conn.query(
    `SELECT instrument_id, start_date, end_date, status FROM rentals
     WHERE instrument_id IN (?) AND status IN (?)
       AND start_date <= ? AND (end_date >= ? OR status = 'picked_up')`,
    [ids, ACTIVE_STATUSES, end, start]
  );
  const days = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
  const result = {};
  for (const inst of instruments) {
    const mine = rows.filter(r => r.instrument_id === inst.id).map(r => ({
      s: r.start_date,
      e: r.status === 'picked_up' && r.end_date < today ? today : r.end_date   // เลยกำหนดคืน = ยังไม่ว่าง
    }));
    let peak = 0;
    for (const d of days) peak = Math.max(peak, mine.filter(r => r.s <= d && d <= r.e).length);
    result[inst.id] = Math.max(0, Number(inst.quantity) - peak);
  }
  return result;
}

// ตรวจช่วงวันที่ที่ลูกค้าเลือก → ข้อความ error หรือ null ถ้าใช้ได้
function rentalRangeError(start, end) {
  const today = todayInBangkok();
  if (start < today) return 'วันรับเครื่องต้องเป็นวันนี้หรือหลังจากนี้';
  if (start > addDays(today, MAX_ADVANCE_DAYS)) return `จองล่วงหน้าได้ไม่เกิน ${MAX_ADVANCE_DAYS} วัน`;
  if (end < start) return 'วันคืนต้องไม่ก่อนวันรับเครื่อง';
  if (rentalDays(start, end) > MAX_RENTAL_DAYS) return `เช่าได้ครั้งละไม่เกิน ${MAX_RENTAL_DAYS} วัน`;
  return null;
}

// ยกเลิกการเช่าที่ยังไม่แนบสลิปมัดจำภายในเวลาที่กำหนด (เวลาเดียวกับการจองห้อง)
async function expireStaleRentals() {
  const [result] = await db.query(
    `UPDATE rentals SET status = 'cancelled'
     WHERE status = 'pending' AND slip_url IS NULL
       AND created_at < NOW() - INTERVAL ? MINUTE`,
    [SLIP_DEADLINE_MINUTES]
  );
  if (result.affectedRows)
    console.log(`Auto-cancelled ${result.affectedRows} rental(s) without deposit slip`);
  return result.affectedRows;
}

module.exports = {
  MAX_RENTAL_DAYS, MAX_ADVANCE_DAYS, ACTIVE_STATUSES,
  addDays, rentalDays, freeCounts, rentalRangeError, expireStaleRentals
};
