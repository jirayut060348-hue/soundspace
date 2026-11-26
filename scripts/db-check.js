// เช็กว่าเชื่อมต่อฐานข้อมูลได้ และโครงสร้างครบตามที่แอปต้องใช้
// วิธีใช้: npm run db:check
require('dotenv').config();
const db = require('../config/db');

// ตาราง → คอลัมน์ที่โค้ดใช้งานจริง
const REQUIRED = {
  users:         ['id', 'name', 'email', 'password', 'phone', 'role', 'created_at'],
  rooms:         ['id', 'name', 'price', 'status'],
  bookings:      ['id', 'user_id', 'room_id', 'booking_date', 'start_time', 'end_time', 'duration_hrs', 'total_price', 'status', 'slip_url', 'confirm_code', 'created_at'],
  announcements: ['id', 'title', 'body', 'pdf_url', 'pdf_name', 'pinned', 'created_at', 'updated_at'],
  files:         ['path', 'mime', 'size', 'data', 'created_at']
};
const INDEXES = { bookings: ['idx_room_date', 'idx_status_created'] };

async function main() {
  const problems = [];
  const t0 = Date.now();
  const [[info]] = await db.query('SELECT VERSION() version, DATABASE() db, CURRENT_USER() user, @@character_set_database charset');
  console.log(`✅ เชื่อมต่อได้ (${Date.now() - t0} ms) — ${info.version}`);
  console.log(`   ฐานข้อมูล: ${info.db} · บัญชี: ${info.user} · charset: ${info.charset}`);
  if (info.user.startsWith('root@')) problems.push('ยังใช้บัญชี root อยู่ — แนะนำให้รัน npm run db:user');
  if (!info.charset.startsWith('utf8mb4')) problems.push(`charset เป็น ${info.charset} — ควรเป็น utf8mb4 เพื่อเก็บภาษาไทย/อีโมจิ`);

  for (const [table, cols] of Object.entries(REQUIRED)) {
    const [rows] = await db.query(
      'SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [table]);
    if (!rows.length) { problems.push(`ไม่มีตาราง ${table} — รัน npm run db:init`); continue; }
    const have = new Set(rows.map(r => r.c));
    const missing = cols.filter(c => !have.has(c));
    if (missing.length) problems.push(`ตาราง ${table} ขาดคอลัมน์: ${missing.join(', ')}`);
    const [[{ n }]] = await db.query(`SELECT COUNT(*) n FROM \`${table}\``);
    console.log(`${missing.length ? '⚠️ ' : '✅'} ${table.padEnd(14)} ${String(n).padStart(5)} แถว`);
  }

  for (const [table, names] of Object.entries(INDEXES)) {
    const [rows] = await db.query(
      'SELECT DISTINCT INDEX_NAME i FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [table]);
    const have = new Set(rows.map(r => r.i));
    const missing = names.filter(i => !have.has(i));
    if (missing.length) problems.push(`ตาราง ${table} ยังไม่มี index: ${missing.join(', ')} — เปิดเซิร์ฟเวอร์ 1 ครั้ง ระบบจะเพิ่มให้เอง`);
  }

  const [[admin]] = await db.query("SELECT COUNT(*) n, SUM(password LIKE '$2a$10$example%') placeholder FROM users WHERE role = 'admin'");
  if (!admin.n) problems.push('ยังไม่มีบัญชี Admin');
  else if (Number(admin.placeholder)) problems.push('บัญชี Admin ยังใช้รหัสผ่านตัวอย่าง (login ไม่ได้) — รัน npm run admin:password -- <รหัสผ่าน>');

  console.log(problems.length ? `\nสิ่งที่ควรแก้ (${problems.length}):\n` + problems.map(p => '  • ' + p).join('\n')
                              : '\nทุกอย่างพร้อมใช้งาน 🎉');
  process.exit(problems.length ? 1 : 0);
}

main().catch((err) => {
  console.error('❌ เชื่อมต่อฐานข้อมูลไม่ได้:', err.code || '', err.message);
  if (['ECONNREFUSED', 'ETIMEDOUT'].includes(err.code)) console.error('→ เปิด MySQL ใน XAMPP (กด Start ครั้งเดียว) แล้วลองใหม่');
  if (err.code === 'ER_ACCESS_DENIED_ERROR') console.error('→ DB_USER / DB_PASSWORD ใน .env ไม่ถูกต้อง — รัน npm run db:user เพื่อตั้งใหม่');
  if (err.code === 'ER_BAD_DB_ERROR') console.error('→ ยังไม่มีฐานข้อมูลนี้ — รัน npm run db:init');
  process.exit(1);
});
