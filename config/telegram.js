// แจ้งเตือนแอดมินผ่าน Telegram Bot
// ตั้งค่าใน .env: TELEGRAM_BOT_TOKEN และ TELEGRAM_CHAT_ID (หลายคนคั่นด้วย , ได้)
// ถ้าไม่ได้ตั้งค่า ระบบจะข้ามการแจ้งเตือนไปเฉย ๆ — การจองยังทำงานปกติ
const db   = require('./db');
const { SLIP_DEADLINE_MINUTES } = require('./expireBookings');

const TIMEOUT_MS = 8000;

function config() {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chats = (process.env.TELEGRAM_CHAT_ID || '').split(',').map(s => s.trim()).filter(Boolean);
  return token && chats.length ? { token, chats } : null;
}

let warned = false;
function enabled() {
  const cfg = config();
  if (!cfg && !warned) {
    console.log('Telegram: ยังไม่ได้ตั้ง TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID — ข้ามการแจ้งเตือน');
    warned = true;
  }
  return cfg;
}

// ข้อความใช้ parse_mode HTML จึงต้อง escape ข้อมูลที่มาจากผู้ใช้ทุกครั้ง
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

async function callApi(method, body) {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    body,
    headers: body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(data.description || `HTTP ${res.status}`);
  return data.result;
}

async function sendMessage(text) {
  const cfg = enabled();
  if (!cfg) return;
  await Promise.all(cfg.chats.map(chat_id =>
    callApi('sendMessage', JSON.stringify({ chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true }))
  ));
}

// ส่งรูปพร้อมคำบรรยาย ถ้าส่งรูปไม่ได้ (ไฟล์หาย/ใหญ่เกิน) ส่งเป็นข้อความแทน
async function sendPhoto(buffer, filename, caption) {
  const cfg = enabled();
  if (!cfg) return;
  await Promise.all(cfg.chats.map(async chat_id => {
    try {
      const form = new FormData();
      form.append('chat_id', chat_id);
      form.append('caption', caption);
      form.append('parse_mode', 'HTML');
      form.append('photo', new Blob([buffer]), filename);
      await callApi('sendPhoto', form);
    } catch {
      await callApi('sendMessage', JSON.stringify({ chat_id, text: caption, parse_mode: 'HTML' }));
    }
  }));
}

// ---- ข้อความแจ้งเตือน ----
async function bookingDetails(id) {
  const [[b]] = await db.query(
    `SELECT b.*, u.name AS user_name, u.phone, r.name AS room_name
     FROM bookings b JOIN users u ON b.user_id = u.id JOIN rooms r ON b.room_id = r.id
     WHERE b.id = ?`,
    [id]
  );
  return b;
}

function thaiDate(dateStr) {
  return new Date(dateStr + 'T00:00:00Z').toLocaleDateString('th-TH', {
    weekday: 'short', day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC'
  });
}

const thaiTime = d => new Date(d).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
const baht = n => '฿' + Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });

function summaryLines(b) {
  return [
    `👤 คุณ${esc(b.user_name)}${b.phone ? ` · ${esc(b.phone)}` : ''}`,
    `🚪 ${esc(b.room_name)}`,
    `📅 ${esc(thaiDate(b.booking_date))}  ⏰ ${b.start_time.slice(0, 5)}–${b.end_time.slice(0, 5)} น. (${b.duration_hrs} ชม.)`,
    `💰 ${baht(b.total_price)}  ·  รหัส <code>${esc(b.confirm_code)}</code>`
  ].join('\n');
}

async function notifyNewBooking(id) {
  const b = await bookingDetails(id);
  if (!b) return;
  const deadline = thaiTime(new Date(b.created_at).getTime() + SLIP_DEADLINE_MINUTES * 60000);
  await sendMessage(
    `🎸 <b>มีคนจองห้องเข้ามาใหม่!</b>\n\n${summaryLines(b)}\n\n` +
    `⏳ รอลูกค้าส่งสลิปภายใน ${deadline} น. ถ้าไม่ส่ง ระบบจะยกเลิกให้เอง`
  );
}

async function notifySlipUploaded(id, buffer, filename) {
  const b = await bookingDetails(id);
  if (!b) return;
  await sendPhoto(buffer, filename,
    `📎 <b>คุณ${esc(b.user_name)} ส่งสลิปแล้ว</b>\n\n${summaryLines(b)}\n\n` +
    `✅ เช็กยอดโอนให้ตรง ${baht(b.total_price)} แล้วกดยืนยันในหน้า Admin ได้เลย`
  );
}

async function notifyCancelled(id) {
  const b = await bookingDetails(id);
  if (!b) return;
  await sendMessage(`❌ <b>คุณ${esc(b.user_name)} ยกเลิกการจอง</b>\n\n${summaryLines(b)}\n\nช่วงเวลานี้ว่างให้คนอื่นจองได้แล้ว`);
}

// เรียกแบบไม่ต้องรอ — แจ้งเตือนล้มเหลวต้องไม่ทำให้การจองของลูกค้าพัง
function notify(fn, ...args) {
  if (!enabled()) return;
  fn(...args).catch(err => console.error('Telegram notify failed:', err.message));
}

module.exports = { notify, notifyNewBooking, notifySlipUploaded, notifyCancelled, sendMessage, callApi, config };
