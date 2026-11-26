// ตั้งรหัสผ่านบัญชีแอดมิน (ใช้หลังสร้างฐานข้อมูลใหม่ เพราะ schema.sql ใส่ hash ตัวอย่างไว้)
// วิธีใช้: node scripts/set-admin.js <รหัสผ่านใหม่> [อีเมล]
require('dotenv').config();
const bcrypt = require('bcryptjs');
const db     = require('../config/db');

async function main() {
  const [password, email = 'admin@soundspace.com'] = process.argv.slice(2);
  if (!password || password.length < 6) {
    console.error('Usage: node scripts/set-admin.js <password (6+ chars)> [email]');
    process.exit(1);
  }

  const hashed = await bcrypt.hash(password, 10);
  const [result] = await db.query(
    "UPDATE users SET password = ?, role = 'admin' WHERE email = ?",
    [hashed, email]
  );
  console.log(result.affectedRows ? `Admin password set for ${email}` : `No user with email ${email}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Failed to set admin password:', err.message);
  process.exit(1);
});
