// จัดไฟล์อัปโหลดให้ตรงกันระหว่างฐานข้อมูลกับโฟลเดอร์ uploads/
//   1) ไฟล์เก่าใน public/uploads (เวอร์ชันก่อน) ที่ยังไม่อยู่ในฐานข้อมูล → นำเข้าฐานข้อมูล
//   2) ไฟล์ทุกไฟล์ในฐานข้อมูล → เขียนสำเนาลงโฟลเดอร์ uploads/ แบบจัดระเบียบ
//        uploads/slips/<YYYY-MM>/<รหัสการจอง>_slip-xxx.jpg   สลิปที่ผูกกับการจอง
//        uploads/slips/unlinked/slip-xxx.jpg                  สลิปที่ไม่มีการจองอ้างถึง (เช่น ถูกส่งใหม่แทน)
//        uploads/announcements/doc-xxx.pdf                    PDF ประกาศ
//   ไฟล์ที่มีอยู่แล้วและเหมือนกันจะข้าม · ไม่ลบอะไรในฐานข้อมูล
//
// วิธีใช้:
//   npm run files:sync                    ทำข้อ 1–2
//   npm run files:sync -- --remove-legacy ทำข้อ 1–2 แล้วลบไฟล์ใน public/uploads ที่มีสำเนาเหมือนกันทุกไบต์แล้ว
require('dotenv').config();
const fs   = require('fs');
const path = require('path');
const db   = require('../config/db');
const { diskPath, SLIP_DIR } = require('../config/fileStore');

const LEGACY = path.join(__dirname, '..', 'public', 'uploads');
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };

function legacyFiles() {
  const found = [];
  for (const sub of ['', 'announcements']) {
    const dir = path.join(LEGACY, sub);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const mime = MIME[path.extname(name).toLowerCase()];
      const file = path.join(dir, name);
      if (mime && /^[\w.-]+$/.test(name) && fs.statSync(file).isFile())
        found.push({ url: '/uploads/' + (sub ? sub + '/' : '') + name, file, mime });
    }
  }
  return found;
}

function sameContent(file, buffer) {
  try { return fs.readFileSync(file).equals(buffer); } catch { return false; }
}

async function main() {
  const { migrate } = require('../config/migrate');
  await migrate();  // ให้แน่ใจว่ามีตาราง files แล้ว

  // 1) นำเข้าไฟล์เก่า
  const legacy = legacyFiles();
  let imported = 0;
  for (const f of legacy) {
    const data = fs.readFileSync(f.file);
    const [r] = await db.query('INSERT IGNORE INTO files (path, mime, size, data) VALUES (?, ?, ?, ?)', [f.url, f.mime, data.length, data]);
    imported += r.affectedRows;
  }
  console.log(`1) public/uploads: พบ ${legacy.length} ไฟล์ · นำเข้าฐานข้อมูลใหม่ ${imported} ไฟล์`);

  // 2) เขียนสำเนาจากฐานข้อมูลลงโฟลเดอร์ uploads/
  const [codes] = await db.query('SELECT slip_url, confirm_code FROM bookings WHERE slip_url IS NOT NULL');
  const codeOf = new Map(codes.map(c => [c.slip_url, c.confirm_code]));
  const [paths] = await db.query('SELECT path FROM files');
  let written = 0, skipped = 0;
  for (const { path: url } of paths) {
    const [[row]] = await db.query('SELECT data FROM files WHERE path = ?', [url]);
    const isSlip = !url.startsWith('/uploads/announcements/');
    const file = isSlip && !codeOf.has(url)
      ? path.join(SLIP_DIR, 'unlinked', path.basename(url))
      : diskPath(url, codeOf.get(url));
    if (sameContent(file, row.data)) { skipped++; continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, row.data);
    written++;
  }
  console.log(`2) uploads/: เขียนสำเนาใหม่ ${written} ไฟล์ · มีอยู่แล้ว ${skipped} ไฟล์`);

  // 3) (ถ้าสั่ง) ลบไฟล์เก่าที่มีสำเนาเหมือนกันทั้งในฐานข้อมูลแล้ว
  if (process.argv.includes('--remove-legacy')) {
    let removed = 0, kept = 0;
    for (const f of legacy) {
      const [[row]] = await db.query('SELECT data FROM files WHERE path = ?', [f.url]);
      if (row && sameContent(f.file, row.data)) { fs.unlinkSync(f.file); removed++; } else kept++;
    }
    console.log(`3) ลบไฟล์เก่าใน public/uploads ${removed} ไฟล์ · เก็บไว้ (ไม่ตรงกับฐานข้อมูล) ${kept} ไฟล์`);
  }
  await db.end();
}

main().catch(err => {
  console.error('จัดไฟล์ไม่สำเร็จ:', err.message);
  process.exit(1);
});
