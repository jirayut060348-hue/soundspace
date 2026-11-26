// กติกาการจองที่ใช้ร่วมกันทั้งฝั่งจองและฝั่งเช็กเวลาว่าง
const OPEN_HOUR  = 9;   // เปิด 09:00
const CLOSE_HOUR = 21;  // ปิด 21:00 (รอบสุดท้ายเริ่ม 20:00)
const MAX_DURATION_HRS = 3;

const ALL_SLOTS = [];
for (let h = OPEN_HOUR; h < CLOSE_HOUR; h++) ALL_SLOTS.push(String(h).padStart(2, '0') + ':00');

// วันที่ปัจจุบันตามเวลาไทย ในรูปแบบ YYYY-MM-DD
function todayInBangkok() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
}

// ชั่วโมงปัจจุบันตามเวลาไทย (0–23)
function currentHourInBangkok() {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
}

function isValidDate(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const d = new Date(str + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === str;
}

module.exports = { OPEN_HOUR, CLOSE_HOUR, MAX_DURATION_HRS, ALL_SLOTS, todayInBangkok, currentHourInBangkok, isValidDate };
