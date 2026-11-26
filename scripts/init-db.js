// สร้างฐานข้อมูล + ตาราง + ข้อมูลตัวอย่าง (รันซ้ำได้ ไม่ทับข้อมูลเดิม)
// วิธีใช้: npm run db:init
// ใช้บัญชีที่มีสิทธิ์สร้างฐานข้อมูล: DB_ADMIN_USER / DB_ADMIN_PASSWORD (ถ้าไม่ตั้ง ใช้ root ไม่มีรหัสผ่านแบบ XAMPP)
// แล้วสร้างบัญชีสำหรับแอปด้วย npm run db:user
require('dotenv').config();
const fs    = require('fs');
const path  = require('path');
const mysql = require('mysql2/promise');

const DB_NAME = process.env.DB_NAME || 'soundspace_db';

async function main() {
  if (!/^\w+$/.test(DB_NAME)) throw new Error(`DB_NAME "${DB_NAME}" ใช้ได้เฉพาะ a-z 0-9 _`);
  const sql = fs.readFileSync(path.join(__dirname, '..', 'config', 'schema.sql'), 'utf8')
    .replace(/soundspace_db/g, DB_NAME);  // รองรับการตั้งชื่อฐานข้อมูลอื่นใน .env

  const host = process.env.DB_HOST || 'localhost';
  const port = process.env.DB_PORT || 3306;
  const connection = await mysql.createConnection({
    host, port,
    user:     process.env.DB_ADMIN_USER     || 'root',
    password: process.env.DB_ADMIN_PASSWORD || '',
    ssl:      process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    multipleStatements: true
  });

  console.log(`กำลังสร้างฐานข้อมูล ${DB_NAME} ที่ ${host}:${port} ...`);
  await connection.query(sql);
  const [[c]] = await connection.query(
    `SELECT (SELECT COUNT(*) FROM \`${DB_NAME}\`.rooms) rooms, (SELECT COUNT(*) FROM \`${DB_NAME}\`.users) users`
  );
  console.log(`เรียบร้อย: ตารางครบ · ห้อง ${c.rooms} ห้อง · ผู้ใช้ ${c.users} บัญชี`);
  console.log('ขั้นต่อไป: npm run db:user  (สร้างบัญชีฐานข้อมูลของแอป)  แล้ว  npm run admin:password -- <รหัสผ่าน>');
  await connection.end();
}

main().catch((err) => {
  console.error('สร้างฐานข้อมูลไม่สำเร็จ:', err.message);
  if (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT') console.error('→ เปิด MySQL ใน XAMPP แล้วหรือยัง?');
  if (err.code === 'ER_ACCESS_DENIED_ERROR') console.error('→ ตั้ง DB_ADMIN_USER / DB_ADMIN_PASSWORD ใน .env ให้เป็นบัญชีที่มีสิทธิ์สร้างฐานข้อมูล');
  process.exit(1);
});
