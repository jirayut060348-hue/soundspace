// ตั้งค่า Gmail SMTP แบบถามตอบ: npm run mail:setup
// ถามอีเมล Gmail + App Password แล้วเขียนลง .env จากนั้นส่งอีเมลทดสอบไปที่อีเมลเดียวกัน
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ENV = path.join(__dirname, '..', '.env');

function ask(question, { hidden = false } = {}) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = s => { if (s.includes(question)) rl.output.write(s); else if (!/[\r\n]/.test(s)) rl.output.write('*'); };
    }
    rl.question(question, answer => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer.trim()); });
  });
}

function setKey(text, key, value) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^\\s*${key}\\s*=.*$`, 'm');
  return re.test(text) ? text.replace(re, () => line) : text.replace(/\n?$/, '\n') + line + '\n';
}

(async () => {
  console.log('ตั้งค่า Gmail SMTP สำหรับ SoundSpace\n');
  const user = await ask('อีเมล Gmail ของร้าน: ');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) { console.log('อีเมลไม่ถูกต้อง — ยกเลิก'); process.exit(1); }
  const pass = (await ask('App Password 16 ตัว (ตัวอักษรจะแสดงเป็น *): ', { hidden: true })).replace(/\s+/g, '');
  if (pass.length !== 16) { console.log(`App Password ต้องมี 16 ตัว (ที่พิมพ์มี ${pass.length} ตัว) — ยกเลิก`); process.exit(1); }

  let text = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  text = setKey(text, 'SMTP_HOST', 'smtp.gmail.com');
  text = setKey(text, 'SMTP_PORT', '465');
  text = setKey(text, 'SMTP_USER', user);
  text = setKey(text, 'SMTP_PASS', pass);
  text = setKey(text, 'MAIL_FROM', `SoundSpace <${user}>`);
  if (!/^\s*SITE_URL\s*=\s*\S/m.test(text)) text = setKey(text, 'SITE_URL', 'http://localhost:5200');
  fs.writeFileSync(ENV, text);
  console.log('บันทึกลง .env แล้ว ✓\n');

  // ส่งอีเมลทดสอบด้วยค่าใหม่
  require('dotenv').config({ path: ENV, override: true });
  process.argv[2] = user;
  require('./mail-test');
})();
