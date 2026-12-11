// QR พร้อมเพย์แบบระบุยอดเงิน (มาตรฐาน EMVCo / Thai QR Payment) — สแกนด้วยแอปธนาคารแล้วยอดขึ้นให้เลย
const QRCode = require('qrcode');
const db     = require('./db');

const AID_PROMPTPAY = 'A000000677010111';

const tlv = (tag, value) => tag + String(value.length).padStart(2, '0') + value;

// CRC-16/CCITT-FALSE (poly 0x1021, เริ่ม 0xFFFF) ตามที่มาตรฐานกำหนด
function crc16(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

// รับเบอร์มือถือ 10 หลัก / เลขบัตรประชาชน-เลขผู้เสียภาษี 13 หลัก / e-Wallet 15 หลัก
// คืน { tag, value, kind } หรือ null ถ้ารูปแบบไม่ถูกต้อง
function parsePromptPayId(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  if (/^0\d{9}$/.test(d)) return { tag: '01', value: '0066' + d.slice(1), kind: 'phone', digits: d };
  if (/^66\d{9}$/.test(d)) return { tag: '01', value: '00' + d, kind: 'phone', digits: '0' + d.slice(2) };
  if (/^\d{13}$/.test(d)) return { tag: '02', value: d, kind: 'id', digits: d };
  if (/^\d{15}$/.test(d)) return { tag: '03', value: d, kind: 'ewallet', digits: d };
  return null;
}

function promptPayPayload(id, amount) {
  const target = parsePromptPayId(id);
  if (!target) throw new Error('เลขพร้อมเพย์ไม่ถูกต้อง');
  const hasAmount = Number(amount) > 0;
  const body =
    tlv('00', '01') +
    tlv('01', hasAmount ? '12' : '11') +                       // 12 = ใช้ครั้งเดียว (มียอด), 11 = ใช้ซ้ำได้
    tlv('29', tlv('00', AID_PROMPTPAY) + tlv(target.tag, target.value)) +
    tlv('53', '764') +                                         // สกุลเงินบาท
    (hasAmount ? tlv('54', Number(amount).toFixed(2)) : '') +
    tlv('58', 'TH') +
    '6304';
  return body + crc16(body);
}

// แสดงเลขแบบอ่านง่าย: 081-234-5678 / 1-2345-67890-12-3
function formatPromptPayId(raw) {
  const t = parsePromptPayId(raw);
  if (!t) return '';
  const d = t.digits;
  if (t.kind === 'phone') return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  if (t.kind === 'id') return `${d[0]}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d[12]}`;
  return d;
}

async function promptPayQrDataUrl(id, amount) {
  return QRCode.toDataURL(promptPayPayload(id, amount), { errorCorrectionLevel: 'M', margin: 2, width: 480 });
}

// ตั้งค่าร้าน (เลข/ชื่อบัญชีพร้อมเพย์) เก็บในตาราง shop_settings — แอดมินเปลี่ยนได้จากหน้าเว็บ
async function getPromptPaySettings() {
  const [rows] = await db.query("SELECT name, value FROM shop_settings WHERE name IN ('promptpay_id', 'promptpay_name')");
  const s = Object.fromEntries(rows.map(r => [r.name, r.value || '']));
  const id = parsePromptPayId(s.promptpay_id) ? s.promptpay_id : '';
  return { promptpay_id: id, promptpay_name: s.promptpay_name || '', display_id: formatPromptPayId(id) };
}

async function setPromptPaySettings({ promptpay_id, promptpay_name }) {
  for (const [name, value] of [['promptpay_id', promptpay_id], ['promptpay_name', promptpay_name]]) {
    await db.query(
      'INSERT INTO shop_settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)',
      [name, value]
    );
  }
}

module.exports = { promptPayPayload, parsePromptPayId, formatPromptPayId, promptPayQrDataUrl, getPromptPaySettings, setPromptPaySettings, crc16 };
