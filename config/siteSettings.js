// ช่องทางติดต่อร้าน + สีธีมของเว็บ — เก็บในตาราง shop_settings แอดมินแก้ได้จากหน้าเว็บ
// ช่องทางที่ยังไม่เคยตั้งในหน้าเว็บ ใช้ค่าจาก .env (SHOP_PHONE / SHOP_LINE) แทน — ติดตั้งเดิมจะได้ไม่หาย
const db = require('./db');

const DEFAULT_THEME = '#5F56C9';
const HEX_RE = /^#[0-9a-f]{6}$/i;

// ลิงก์ต้องเป็น http/https เท่านั้น (กัน javascript: และลิงก์แปลก ๆ)
function httpUrl(v) {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
}

// ชื่อฟิลด์ → [ความยาวสูงสุด, ตรวจรูปแบบ (คืนค่าที่จัดรูปแล้ว หรือ null = ไม่ถูกต้อง), ข้อความเมื่อผิด]
const CONTACT_FIELDS = {
  phone:     [30,  v => /^[0-9+\-\s().]{6,30}$/.test(v) && /\d{6,}/.test(v.replace(/\D/g, '')) ? v : null,
              'เบอร์โทรใช้ได้เฉพาะตัวเลข เว้นวรรค + - ( ) อย่างน้อย 6 หลัก'],
  line:      [40,  v => /^@?[A-Za-z0-9._-]{2,40}$/.test(v) ? v : null,
              'LINE ID ใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข . _ - (LINE OA ขึ้นต้นด้วย @)'],
  facebook:  [200, v => /^https?:\/\//i.test(v) ? httpUrl(v) : (/^[A-Za-z0-9.\-]{2,80}$/.test(v) ? v : null),
              'Facebook ใส่ลิงก์เพจ (https://facebook.com/...) หรือชื่อเพจภาษาอังกฤษ'],
  instagram: [40,  v => /^@?[A-Za-z0-9._]{1,30}$/.test(v) ? v.replace(/^@/, '') : null,
              'Instagram ใส่ชื่อบัญชีภาษาอังกฤษ เช่น ddmusic'],
  email:     [100, v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null,
              'รูปแบบอีเมลไม่ถูกต้อง'],
  address:   [200, v => v, ''],
  map_url:   [255, v => httpUrl(v), 'ลิงก์แผนที่ต้องขึ้นต้นด้วย https:// (คัดลอกจากปุ่ม "แชร์" ใน Google Maps)'],
  hours:     [100, v => v, '']
};
const CONTACT_KEYS = Object.keys(CONTACT_FIELDS);
const ENV_FALLBACK = { phone: 'SHOP_PHONE', line: 'SHOP_LINE' };

async function readRows() {
  const names = [...CONTACT_KEYS.map(k => 'contact_' + k), 'theme_color'];
  const [rows] = await db.query('SELECT name, value FROM shop_settings WHERE name IN (?)', [names]);
  return new Map(rows.map(r => [r.name, r.value ?? '']));
}

async function getSiteSettings() {
  const rows = await readRows();
  const contact = {};
  for (const k of CONTACT_KEYS) {
    const key = 'contact_' + k;
    contact[k] = rows.has(key) ? rows.get(key) : String(process.env[ENV_FALLBACK[k]] || '').trim();
  }
  const t = rows.get('theme_color');
  return { contact, theme_color: HEX_RE.test(t || '') ? t.toUpperCase() : DEFAULT_THEME };
}

// ตรวจข้อมูลจากฟอร์ม → { contact, theme_color } หรือ { error, field }
// ส่งมาเฉพาะส่วนที่จะแก้ก็ได้ (เช่น แค่ theme_color)
function readSiteSettings(body) {
  const out = {};
  if (body.contact !== undefined) {
    if (!body.contact || typeof body.contact !== 'object') return { error: 'ข้อมูลช่องทางติดต่อไม่ถูกต้อง' };
    out.contact = {};
    for (const k of CONTACT_KEYS) {
      const raw = body.contact[k];
      if (raw == null) { out.contact[k] = ''; continue; }
      if (typeof raw !== 'string') return { error: 'ข้อมูลช่องทางติดต่อไม่ถูกต้อง', field: k };
      const v = raw.trim().replace(/\s+/g, ' ');
      const [max, check, msg] = CONTACT_FIELDS[k];
      if (v.length > max) return { error: `ยาวเกิน ${max} ตัวอักษร`, field: k };
      if (!v) { out.contact[k] = ''; continue; }
      const ok = check(v);
      if (ok == null) return { error: msg, field: k };
      out.contact[k] = ok;
    }
  }
  if (body.theme_color !== undefined) {
    const c = String(body.theme_color || '').trim();
    if (!HEX_RE.test(c)) return { error: 'รหัสสีต้องเป็นแบบ #RRGGBB', field: 'theme_color' };
    out.theme_color = c.toUpperCase();
  }
  if (!out.contact && !out.theme_color) return { error: 'ไม่มีข้อมูลที่จะบันทึก' };
  return out;
}

async function saveSiteSettings({ contact, theme_color }) {
  const pairs = [];
  if (contact) for (const k of CONTACT_KEYS) pairs.push(['contact_' + k, contact[k] || '']);
  if (theme_color) pairs.push(['theme_color', theme_color]);
  if (!pairs.length) return;
  await db.query(
    'INSERT INTO shop_settings (name, value) VALUES ? ON DUPLICATE KEY UPDATE value = VALUES(value)',
    [pairs]
  );
}

module.exports = { getSiteSettings, readSiteSettings, saveSiteSettings, DEFAULT_THEME, CONTACT_KEYS };
