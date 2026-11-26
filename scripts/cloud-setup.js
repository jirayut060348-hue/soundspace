// เตรียมฐานข้อมูลบนคลาวด์ (Aiven ฯลฯ) จากเครื่องตัวเอง: npm run cloud:setup
// อ่านค่าจาก .env.cloud → ทดสอบเชื่อมต่อ → สร้างตาราง/ห้องตัวอย่าง → สรุปค่าที่ต้องกรอกใน Render
const path = require('path');
const fs   = require('fs');
const file = path.join(__dirname, '..', '.env.cloud');
if (!fs.existsSync(file)) { console.error('ไม่พบไฟล์ .env.cloud'); process.exit(1); }
require('dotenv').config({ path: file, override: true });

if (!process.env.DB_PASSWORD) {
  console.error('ยังไม่ได้ใส่ DB_PASSWORD ใน .env.cloud — คัดลอกรหัสผ่านจากหน้า Aiven มาวางแล้วบันทึกไฟล์');
  process.exit(1);
}

async function main() {
  const db = require('../config/db');
  const t0 = Date.now();
  const [[v]] = await db.query('SELECT VERSION() AS v, DATABASE() AS d');
  console.log(`✅ เชื่อมต่อได้ (${Date.now() - t0} ms) — MySQL ${v.v} · ฐานข้อมูล ${v.d}`);

  const { migrate } = require('../config/migrate');
  await migrate();

  const counts = {};
  for (const t of ['users', 'rooms', 'bookings', 'announcements', 'files'])
    counts[t] = (await db.query(`SELECT COUNT(*) n FROM \`${t}\``))[0][0].n;
  console.log('✅ ตารางพร้อม:', Object.entries(counts).map(([t, n]) => `${t} ${n}`).join(' · '));

  const [[{ packet }]] = await db.query('SELECT @@max_allowed_packet AS packet');
  console.log(`✅ รับไฟล์ได้ครั้งละ ${Math.round(packet / 1048576)}MB`);

  console.log('\nค่าที่ต้องกรอกใน Render:');
  for (const k of ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_NAME'])
    console.log(`  ${k.padEnd(12)} = ${process.env[k]}`);
  console.log(`  ${'DB_PASSWORD'.padEnd(12)} = (รหัสเดียวกับใน .env.cloud, ${process.env.DB_PASSWORD.length} ตัวอักษร)`);
  await db.end();
}

main().catch(err => {
  console.error('❌ ไม่สำเร็จ:', err.message);
  if (err.code === 'ER_ACCESS_DENIED_ERROR') console.error('→ รหัสผ่านไม่ถูกต้อง คัดลอกจาก Aiven ใหม่อีกครั้ง');
  if (['ENOTFOUND', 'ETIMEDOUT', 'ECONNREFUSED'].includes(err.code)) console.error('→ ฐานข้อมูลบน Aiven อาจยัง Building อยู่ รอให้ขึ้น Running ก่อน');
  process.exit(1);
});
