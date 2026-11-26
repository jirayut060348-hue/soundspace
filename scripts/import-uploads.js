// ย้ายไฟล์เก่าในโฟลเดอร์ public/uploads (สลิป + PDF ประกาศ) เข้าไปเก็บในฐานข้อมูล
// ใช้ครั้งเดียวหลังอัปเดตโค้ด — ไฟล์ที่มีในฐานข้อมูลแล้วจะข้าม · ไม่ลบไฟล์บนดิสก์
// วิธีใช้: npm run files:import
require('dotenv').config();
const fs   = require('fs');
const path = require('path');
const db   = require('../config/db');

const UPLOADS = path.join(__dirname, '..', 'public', 'uploads');
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };

async function main() {
  const { migrate } = require('../config/migrate');
  await migrate();  // ให้แน่ใจว่ามีตาราง files แล้ว

  const found = [];
  for (const sub of ['', 'announcements']) {
    const dir = path.join(UPLOADS, sub);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const mime = MIME[path.extname(name).toLowerCase()];
      if (mime && /^[\w.-]+$/.test(name) && fs.statSync(path.join(dir, name)).isFile())
        found.push({ url: '/uploads/' + (sub ? sub + '/' : '') + name, file: path.join(dir, name), mime });
    }
  }

  let added = 0;
  for (const f of found) {
    const data = fs.readFileSync(f.file);
    const [r] = await db.query('INSERT IGNORE INTO files (path, mime, size, data) VALUES (?, ?, ?, ?)', [f.url, f.mime, data.length, data]);
    added += r.affectedRows;
  }
  console.log(`พบไฟล์ ${found.length} ไฟล์ · เพิ่มเข้าฐานข้อมูล ${added} ไฟล์ · มีอยู่แล้ว ${found.length - added} ไฟล์`);
  process.exit(0);
}

main().catch(err => {
  console.error('ย้ายไฟล์ไม่สำเร็จ:', err.message);
  process.exit(1);
});
