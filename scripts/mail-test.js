// ทดสอบการส่งอีเมล: npm run mail:test -- you@example.com
// ส่งอีเมลตัวอย่าง "ร้านยกเลิกการจอง" ไปยังอีเมลที่ระบุ เพื่อเช็กว่าตั้งค่า SMTP ใน .env ถูกต้อง
require('dotenv').config();
const { sendMail, cancelEmail, config } = require('../config/mailer');

(async () => {
  const to = process.argv[2];
  if (!to) { console.log('ใช้: npm run mail:test -- you@example.com'); process.exit(1); }
  const cfg = config();
  if (!cfg) { console.log('ยังไม่ได้ตั้ง SMTP_HOST ใน .env — ดูวิธีตั้งค่าใน README.md'); process.exit(1); }
  console.log(`ส่งผ่าน ${cfg.host}:${cfg.port} ในชื่อ ${cfg.from} → ${to}`);
  try {
    const mail = cancelEmail({
      name: 'ทดสอบระบบ', code: 'SND-TEST01', room: 'ห้อง A — Basic',
      date: new Date().toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      time: '14:00–16:00', reason: 'นี่คืออีเมลทดสอบ ไม่ใช่การยกเลิกจริง', paid: true,
      siteUrl: process.env.SITE_URL || `http://localhost:${process.env.PORT || 5200}`
    });
    await sendMail({ to, ...mail, subject: '[ทดสอบ] ' + mail.subject });
    console.log('ส่งสำเร็จ ✓ ลองเปิดกล่องจดหมาย (ถ้าไม่เจอให้ดูในจดหมายขยะ)');
  } catch (err) {
    console.error('ส่งไม่สำเร็จ:', err.message);
    if (/Invalid login|535|Username and Password/i.test(err.message))
      console.error('→ ถ้าใช้ Gmail ต้องใช้ "รหัสผ่านสำหรับแอป" (App Password) ไม่ใช่รหัสผ่าน Gmail ปกติ');
    process.exit(1);
  }
})();
