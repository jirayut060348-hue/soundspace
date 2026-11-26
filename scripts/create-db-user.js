// สร้างบัญชีฐานข้อมูลเฉพาะของแอป (แทนการใช้ root) แล้วบันทึกลง .env ให้เอง
// วิธีใช้: npm run db:user            (รันซ้ำ = เปลี่ยนรหัสผ่านใหม่)
// สิทธิ์: อ่าน/เขียนข้อมูล + ปรับโครงสร้างตาราง (ให้ migrate ทำงานได้) เฉพาะฐานข้อมูลของแอปเท่านั้น
//        ลบตาราง/ลบฐานข้อมูล/จัดการผู้ใช้ MySQL ไม่ได้
require('dotenv').config();
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const mysql  = require('mysql2/promise');

const ENV_PATH = path.join(__dirname, '..', '.env');
const DB_NAME  = process.env.DB_NAME || 'soundspace_db';
const APP_USER = 'soundspace_app';
// node ต่อ "localhost" ได้ทั้งแบบ IPv4 และ IPv6 จึงสร้างให้ครบทุกแบบ
const HOSTS    = ['localhost', '127.0.0.1', '::1'];
const PRIVILEGES = 'SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES';

// แก้/เพิ่มค่าใน .env โดยไม่แตะบรรทัดอื่น
function updateEnv(values) {
  const original = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const lines = original.split(/\r?\n/);
  for (const [key, value] of Object.entries(values)) {
    const i = lines.findIndex(l => l.startsWith(key + '='));
    if (i >= 0) lines[i] = `${key}=${value}`;
    else lines.splice(lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length, 0, `${key}=${value}`);
  }
  const backup = `${ENV_PATH}.backup-${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}`;
  if (original) fs.copyFileSync(ENV_PATH, backup);
  fs.writeFileSync(ENV_PATH, lines.join(eol));
  return original ? backup : null;
}

async function main() {
  if (!/^\w+$/.test(DB_NAME)) throw new Error(`DB_NAME "${DB_NAME}" ใช้ได้เฉพาะ a-z 0-9 _`);
  const host = process.env.DB_HOST || 'localhost';
  const port = process.env.DB_PORT || 3306;

  // บัญชีผู้ดูแล: ใช้ DB_ADMIN_* ถ้ามี ไม่งั้นใช้ DB_USER เดิม (ครั้งแรกคือ root ของ XAMPP)
  const adminUser = process.env.DB_ADMIN_USER || (process.env.DB_USER !== APP_USER && process.env.DB_USER) || 'root';
  const adminPass = process.env.DB_ADMIN_USER ? (process.env.DB_ADMIN_PASSWORD || '')
                  : (process.env.DB_USER !== APP_USER ? process.env.DB_PASSWORD || '' : '');
  const admin = await mysql.createConnection({ host, port, user: adminUser, password: adminPass });

  const [[{ n }]] = await admin.query('SELECT COUNT(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [DB_NAME]);
  if (!n) throw new Error(`ยังไม่มีฐานข้อมูล ${DB_NAME} — รัน npm run db:init ก่อน`);

  const password = crypto.randomBytes(18).toString('base64url');
  for (const h of HOSTS) {
    await admin.query('CREATE USER IF NOT EXISTS ?@? IDENTIFIED BY ?', [APP_USER, h, password]);
    await admin.query('ALTER USER ?@? IDENTIFIED BY ?', [APP_USER, h, password]);
    await admin.query(`GRANT ${PRIVILEGES} ON \`${DB_NAME}\`.* TO ?@?`, [APP_USER, h]);
  }
  await admin.query('FLUSH PRIVILEGES');
  await admin.end();

  // ลองเชื่อมต่อด้วยบัญชีใหม่จริงก่อนเขียน .env — ถ้าต่อไม่ได้ .env ยังเป็นค่าเดิม
  const app = await mysql.createConnection({ host, port, user: APP_USER, password, database: DB_NAME });
  const [[{ rooms }]] = await app.query('SELECT COUNT(*) rooms FROM rooms');
  await app.end();

  const backup = updateEnv({
    DB_USER: APP_USER,
    DB_PASSWORD: password,
    DB_ADMIN_USER: adminUser,
    DB_ADMIN_PASSWORD: adminPass
  });

  console.log(`สร้างบัญชี ${APP_USER} แล้ว — เชื่อมต่อ ${DB_NAME} ได้ (เห็นห้อง ${rooms} ห้อง)`);
  console.log('บันทึก DB_USER / DB_PASSWORD ลง .env เรียบร้อย' + (backup ? ` (ไฟล์เดิมสำรองไว้ที่ ${path.basename(backup)})` : ''));
  console.log('รีสตาร์ตเซิร์ฟเวอร์เพื่อให้ใช้บัญชีใหม่');
}

main().catch((err) => {
  console.error('สร้างบัญชีฐานข้อมูลไม่สำเร็จ:', err.message);
  if (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT') console.error('→ เปิด MySQL ใน XAMPP แล้วหรือยัง?');
  if (err.code === 'ER_ACCESS_DENIED_ERROR') console.error('→ ตั้ง DB_ADMIN_USER / DB_ADMIN_PASSWORD ใน .env ให้เป็นบัญชีที่มีสิทธิ์จัดการผู้ใช้ (เช่น root)');
  process.exit(1);
});
