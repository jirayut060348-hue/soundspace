// ==================== CONFIG ====================
const API = '';  // ถ้า deploy แยก ให้ใส่ URL เช่น 'http://localhost:3000'
const CLOSE_HOUR = 21;  // ต้องตรงกับ config/booking-rules.js ฝั่งเซิร์ฟเวอร์

// ==================== STATE ====================
let token      = localStorage.getItem('token') || null;
let currentUser = JSON.parse(localStorage.getItem('user') || 'null');
let selRoom    = null;
let selTime    = null;
let lastBookingId = null;
let lastBookingPrice = null;
let roomsById  = {};
let usersById  = {};
let lastAvailability = null;

// ==================== HELPERS ====================
// กัน XSS: แปลงอักขระพิเศษก่อนนำข้อความจากฐานข้อมูลไปใส่ใน innerHTML ทุกครั้ง
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// วันที่วันนี้ตามเวลาเครื่องผู้ใช้ (ไม่ใช้ toISOString ซึ่งเป็นเวลา UTC และจะเพี้ยนช่วงเช้ามืด)
function localDateStr(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function addDaysStr(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return localDateStr(new Date(y, m - 1, d + n));
}

// ==================== INIT ====================
document.addEventListener('DOMContentLoaded', () => {
  const today = localDateStr();
  const dateEl = document.getElementById('searchDate');
  // เลยรอบสุดท้ายของวันนี้แล้ว → เริ่มที่วันพรุ่งนี้เลย
  dateEl.value = new Date().getHours() >= CLOSE_HOUR - 1 ? addDaysStr(today, 1) : today;
  dateEl.min   = today;

  // เปลี่ยนวันที่หรือระยะเวลา → โหลดช่องเวลาใหม่ของห้องที่เลือกอยู่
  dateEl.addEventListener('change', () => { if (selRoom) selectRoom(selRoom.id); });
  document.getElementById('searchDur').addEventListener('change', () => {
    if (selRoom && lastAvailability) { selTime = null; renderTimeSlots(); }
  });

  updateNavbar();
  loadRooms();
  loadNews();
  refreshSession();
});

// เปิดเว็บมาแล้วมี token เดิมค้างอยู่ → เช็กกับเซิร์ฟเวอร์ว่ายังใช้ได้ไหม และอัปเดตสิทธิ์ล่าสุด (เช่น ถูกตั้งเป็น admin)
async function refreshSession() {
  if (!token) return;
  try {
    // ใช้ rawFetch: token หมดอายุตอนเพิ่งเปิดเว็บ แค่ออกจากระบบเงียบ ๆ อยู่หน้าหลักต่อ ไม่ต้องเด้งไปหน้า login
    const res = await rawFetch(API + '/api/auth/me', { headers: { Authorization: 'Bearer ' + token } });
    if (res.status === 401) { logout(); return; }
    if (!res.ok) return;
    currentUser = await res.json();
    localStorage.setItem('user', JSON.stringify(currentUser));
    updateNavbar();
  } catch { /* เซิร์ฟเวอร์ปิดอยู่ ใช้ข้อมูลเดิมไปก่อน */ }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// ==================== NAVBAR ====================
function updateNavbar() {
  const loggedIn = !!token;
  document.getElementById('btn-login').style.display    = loggedIn ? 'none' : '';
  document.getElementById('btn-logout').style.display   = loggedIn ? '' : 'none';
  document.getElementById('nav-history').style.display  = loggedIn ? '' : 'none';
  document.getElementById('nav-admin').style.display    = (loggedIn && currentUser?.role === 'admin') ? '' : 'none';
}

function showPage(name) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.getElementById('page-' + name).classList.add('active');
  if (name === 'history') loadHistory();
  if (name === 'admin')   loadAdmin();
  if (name === 'news')    loadNews();
  // ออกจากหน้าอ่านเอกสาร → ปิด PDF ที่เปิดค้างไว้ ไม่ให้กินหน่วยความจำ
  if (name !== 'doc') {
    const frame = document.getElementById('doc-frame');
    if (frame && frame.src && frame.src !== 'about:blank') frame.src = 'about:blank';
  }
}

// ==================== NEWS (ประชาสัมพันธ์) ====================
let newsItems = [];

// อนุญาตเฉพาะ PDF ที่อยู่ในโฟลเดอร์ /uploads/announcements/ ของเว็บเราเอง
function safePdfUrl(url) {
  return /^\/uploads\/announcements\/[\w.-]+\.pdf$/.test(url || '') ? url : null;
}

// "เมื่อสักครู่ / 3 ชั่วโมงที่แล้ว / เมื่อวาน / 12 พ.ย. 69" — อ่านง่ายกว่าวันที่เต็ม
function timeAgo(dt) {
  const d = new Date(dt);
  const mins = Math.floor((Date.now() - d) / 60000);
  if (mins < 1)  return 'เมื่อสักครู่';
  if (mins < 60) return `${mins} นาทีที่แล้ว`;
  if (mins < 60 * 24) return `${Math.floor(mins / 60)} ชั่วโมงที่แล้ว`;
  if (mins < 60 * 48) return 'เมื่อวาน';
  if (mins < 60 * 24 * 7) return `${Math.floor(mins / 1440)} วันที่แล้ว`;
  return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
}

const isNew = n => Date.now() - new Date(n.created_at) < 3 * 86400000;

async function loadNews() {
  try {
    const res = await fetch(API + '/api/announcements');
    newsItems = res.ok ? await res.json() : [];
  } catch {
    newsItems = [];
  }
  renderNewsStrip();
  renderNewsPage();
}

function pdfButton(n) {
  const url = safePdfUrl(n.pdf_url);
  if (!url) return '';
  // href ไว้ให้คลิกขวา/กดค้างเปิดแท็บใหม่ได้ ส่วนคลิกปกติเปิดหน้าอ่านเอกสารในเว็บ
  return `
    <a class="news-pdf" href="${esc(url)}" onclick="event.preventDefault(); openPdf(${Number(n.id)})">
      <span class="news-pdf-icon">PDF</span>
      <span class="news-pdf-name">${esc(n.pdf_name || 'เอกสาร.pdf')}</span>
      <span class="news-pdf-open">อ่านเอกสาร ›</span>
    </a>`;
}

// หน้าอ่าน PDF ในเว็บ
function openPdf(id) {
  const n = newsItems.find(x => Number(x.id) === id);
  const url = n && safePdfUrl(n.pdf_url);
  if (!url) return;
  const name = n.pdf_name || 'เอกสาร.pdf';

  document.getElementById('doc-title').textContent = n.title;
  document.getElementById('doc-name').textContent  = name;
  document.getElementById('doc-open').href          = url;
  document.getElementById('doc-fallback-open').href = url;
  const dl = document.getElementById('doc-download');
  dl.href = url;
  dl.setAttribute('download', name);

  // navigator.pdfViewerEnabled = false เช่น Chrome บน Android → แสดงปุ่มเปิดไฟล์แทนกรอบว่าง ๆ
  const canEmbed = navigator.pdfViewerEnabled !== false;
  const frame = document.getElementById('doc-frame');
  frame.style.display = canEmbed ? '' : 'none';
  document.getElementById('doc-fallback').style.display = canEmbed ? 'none' : '';
  frame.src = canEmbed ? url + '#view=FitH' : 'about:blank';

  showPage('doc');
  window.scrollTo(0, 0);
}

function closePdf() {
  showPage('news');
  window.scrollTo(0, 0);
}

function renderNewsPage() {
  const el = document.getElementById('news-list');
  el.innerHTML = newsItems.length ? newsItems.map(n => `
    <article class="news-card${n.pinned ? ' pinned' : ''}">
      <div class="news-meta">
        ${n.pinned ? '<span class="news-tag pin">📌 ปักหมุด</span>' : ''}
        ${isNew(n) ? '<span class="news-tag new">ใหม่</span>' : ''}
        <span title="${esc(new Date(n.created_at).toLocaleString('th-TH'))}">${esc(timeAgo(n.created_at))}</span>
      </div>
      <h3>${esc(n.title)}</h3>
      ${n.body ? `<p class="news-body">${esc(n.body)}</p>` : ''}
      ${pdfButton(n)}
    </article>`).join('')
    : '<p class="loading">ยังไม่มีประกาศตอนนี้ แวะมาดูใหม่นะ</p>';
}

// แถบข่าวบนหน้าหลัก — โชว์ประกาศที่ปักหมุด หรือประกาศล่าสุด
function renderNewsStrip() {
  const el = document.getElementById('news-strip');
  const top = newsItems[0];
  if (!top) { el.innerHTML = ''; return; }
  el.innerHTML = `
    <div class="news-strip" onclick="showPage('news')">
      <span class="news-strip-icon">📢</span>
      <div class="news-strip-text">
        <b>${esc(top.title)}</b>
        <span>${esc(timeAgo(top.created_at))}${top.pdf_url ? ' · มีเอกสารแนบ' : ''}${newsItems.length > 1 ? ` · ประกาศทั้งหมด ${newsItems.length} เรื่อง` : ''}</span>
      </div>
      <span class="news-strip-cta">อ่านต่อ ›</span>
    </div>`;
}

// ==================== AUTH ====================
async function doLogin() {
  const email    = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const errEl    = document.getElementById('login-error');
  errEl.textContent = '';

  try {
    const res  = await fetch(API + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) { errEl.textContent = data.message; return; }

    token = data.token;
    localStorage.setItem('token', token);

    // ดึงข้อมูล user
    const me = await fetch(API + '/api/auth/me', {
      headers: { Authorization: 'Bearer ' + token }
    });
    currentUser = await me.json();
    localStorage.setItem('user', JSON.stringify(currentUser));

    updateNavbar();
    showPage('home');
  } catch {
    errEl.textContent = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้';
  }
}

async function doRegister() {
  const name     = document.getElementById('reg-name').value.trim();
  const email    = document.getElementById('reg-email').value.trim();
  const phone    = document.getElementById('reg-phone').value.trim();
  const password = document.getElementById('reg-password').value;
  const errEl    = document.getElementById('reg-error');
  errEl.textContent = '';

  try {
    const res  = await fetch(API + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, phone, password })
    });
    const data = await res.json();
    if (!res.ok) { errEl.textContent = data.message; return; }
    alert('สมัครสมาชิกสำเร็จ! กรุณาเข้าสู่ระบบ');
    showPage('login');
  } catch {
    errEl.textContent = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้';
  }
}

async function doChangePassword() {
  const email        = document.getElementById('cp-email').value.trim();
  const old_password = document.getElementById('cp-old').value;
  const new_password = document.getElementById('cp-new').value;
  const confirmPw    = document.getElementById('cp-confirm').value;
  const errEl        = document.getElementById('cp-error');
  errEl.textContent = '';

  if (new_password !== confirmPw) { errEl.textContent = 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน'; return; }

  try {
    const res  = await fetch(API + '/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, old_password, new_password })
    });
    const data = await res.json();
    if (!res.ok) { errEl.textContent = data.message; return; }

    alert('เปลี่ยนรหัสผ่านสำเร็จ! กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่');
    ['cp-old', 'cp-new', 'cp-confirm'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('login-email').value    = email;
    document.getElementById('login-password').value = '';
    showPage('login');
  } catch {
    errEl.textContent = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้';
  }
}

function logout() {
  token = null;
  currentUser = null;
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  updateNavbar();
  showPage('home');
}

// token หมดอายุ (อายุ 7 วัน) หรือใช้ไม่ได้แล้ว → ออกจากระบบให้เอง แล้วพาไปหน้าเข้าสู่ระบบ
function sessionExpired() {
  logout();
  showPage('login');
  document.getElementById('login-error').textContent = 'หมดเวลาการเข้าสู่ระบบแล้ว กรุณาเข้าสู่ระบบใหม่อีกครั้ง';
}

// ดักทุกคำขอที่แนบ token ไป: ถ้าเซิร์ฟเวอร์ตอบ 401 แปลว่า token ใช้ไม่ได้แล้ว
// เช็กว่าเป็น token ปัจจุบัน — คำขอเก่าที่ค้างอยู่ตอน login ใหม่จะได้ไม่เตะผู้ใช้ออก
const rawFetch = window.fetch.bind(window);
window.fetch = async (url, opts = {}) => {
  const res = await rawFetch(url, opts);
  if (res.status === 401 && token && opts.headers?.Authorization === 'Bearer ' + token) sessionExpired();
  return res;
};

// ==================== ROOMS ====================
async function loadRooms() {
  const grid = document.getElementById('rooms-grid');
  grid.innerHTML = '<p class="loading">กำลังโหลดห้อง...</p>';
  selRoom = null; selTime = null;
  document.getElementById('time-section').style.display    = 'none';
  document.getElementById('booking-summary').style.display = 'none';

  try {
    const res   = await fetch(API + '/api/rooms');
    const rooms = await res.json();
    const colors = ['green','purple','amber','coral'];
    const emojis = ['🎸','🎹','🥁','🎤'];
    roomsById = Object.fromEntries(rooms.map(r => [r.id, r]));

    grid.innerHTML = rooms.map((r, i) => {
      const available = r.status === 'available';
      return `
      <div class="room-card ${available ? '' : 'unavailable'}"
           id="room-card-${Number(r.id)}"
           ${available ? `onclick="selectRoom(${Number(r.id)})"` : ''}>
        <div class="room-emoji ${colors[i % colors.length]}">
          ${emojis[i % emojis.length]}
          <span class="room-badge ${available ? 'badge-available' : 'badge-busy'}">
            ${available ? 'ว่าง' : 'ไม่ว่าง'}
          </span>
        </div>
        <div class="room-body">
          <h3>${esc(r.name)}</h3>
          <p>${esc(r.capacity)} · ${esc(r.equipment)}</p>
          <div class="room-price">฿${parseFloat(r.price).toLocaleString()} / ชม.</div>
        </div>
      </div>`;
    }).join('');
  } catch {
    grid.innerHTML = '<p class="loading">โหลดห้องไม่ได้ กรุณาลองใหม่</p>';
  }
}

async function selectRoom(id) {
  const room = roomsById[id];
  if (!room || room.status !== 'available') return;
  selRoom = { id: room.id, name: room.name, price: parseFloat(room.price) };
  selTime = null;
  lastAvailability = null;
  document.querySelectorAll('.room-card').forEach(c => c.classList.remove('selected'));
  document.getElementById('room-card-' + id)?.classList.add('selected');

  const date = document.getElementById('searchDate').value;
  document.getElementById('selected-room-label').textContent = room.name;
  document.getElementById('time-section').style.display    = 'block';
  document.getElementById('booking-summary').style.display = 'none';

  // โหลดเวลาว่าง
  const grid = document.getElementById('time-grid');
  grid.innerHTML = '<p class="loading" style="grid-column:1/-1">กำลังโหลดเวลาว่าง...</p>';

  try {
    const res  = await fetch(API + `/api/rooms/${encodeURIComponent(id)}/availability?date=${encodeURIComponent(date)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.message);
    lastAvailability = data;
    renderTimeSlots();
  } catch {
    grid.innerHTML = '<p class="loading" style="grid-column:1/-1">โหลดเวลาไม่ได้</p>';
  }

  document.getElementById('time-section').scrollIntoView({ behavior: 'smooth' });
}

// เวลาเริ่มที่เลือกได้ = ทุกชั่วโมงที่จองต่อเนื่องได้ครบตามระยะเวลา ไม่เกินเวลาปิด และยังไม่ผ่านไป
function canStartAt(slot, dur, taken, date) {
  const h = Number(slot.slice(0, 2));
  if (h + dur > CLOSE_HOUR) return false;
  if (date === localDateStr() && h <= new Date().getHours()) return false;
  for (let i = 0; i < dur; i++) {
    if (taken.includes(String(h + i).padStart(2, '0') + ':00')) return false;
  }
  return true;
}

function renderTimeSlots() {
  const grid = document.getElementById('time-grid');
  const dur  = parseInt(document.getElementById('searchDur').value);
  const date = document.getElementById('searchDate').value;
  const { slots, taken } = lastAvailability;
  document.getElementById('booking-summary').style.display = 'none';

  // ไม่มีช่วงไหนเลือกได้ → บอกเหตุผลและพาไปวันถัดไป แทนที่จะปล่อยให้เห็นแต่ช่องที่ถูกขีดฆ่า
  let notice = '';
  if (!slots.some(t => canStartAt(t, dur, taken, date))) {
    const closedToday = date === localDateStr() && new Date().getHours() >= CLOSE_HOUR - dur;
    const reason = closedToday
      ? `วันนี้ปิดรับจองแล้ว (ร้านปิด ${CLOSE_HOUR}:00 น.)`
      : `${date === localDateStr() ? 'วันนี้' : 'วันที่เลือก'}ไม่มีช่วงว่างต่อกัน ${dur} ชั่วโมงแล้ว${dur > 1 ? ' ลองลดจำนวนชั่วโมงดู หรือ' : ''}`;
    notice = `<div class="slot-notice">${reason} <button type="button" onclick="goNextDay()">ดูวันถัดไป →</button></div>`;
  }

  grid.innerHTML = notice + slots.map(t => {
    const ok = canStartAt(t, dur, taken, date);
    return `
      <div class="time-slot ${ok ? '' : 'taken'}" ${ok ? `onclick="selectTime('${esc(t)}', this)"` : ''}
           title="${ok ? '' : (taken.includes(t) ? 'ถูกจองแล้ว' : 'เลือกไม่ได้ (เวลาผ่านไปแล้ว ชนการจองอื่น หรือเกินเวลาปิด)')}">
        ${esc(t)}
      </div>`;
  }).join('');
}

function goNextDay() {
  const dateEl = document.getElementById('searchDate');
  dateEl.value = addDaysStr(dateEl.value, 1);
  if (selRoom) selectRoom(selRoom.id);
}

function selectTime(t, el) {
  if (!token) { alert('กรุณาเข้าสู่ระบบก่อนจองห้อง'); showPage('login'); return; }
  selTime = t;
  document.querySelectorAll('.time-slot').forEach(s => s.classList.remove('selected-time'));
  el.classList.add('selected-time');

  const dur  = parseInt(document.getElementById('searchDur').value);
  const date = document.getElementById('searchDate').value;
  const dateStr = new Date(date + 'T00:00:00').toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });
  const endH = Number(t.slice(0, 2)) + dur;

  document.getElementById('sum-room').textContent  = selRoom.name;
  document.getElementById('sum-date').textContent  = dateStr;
  document.getElementById('sum-time').textContent  = `${t} – ${String(endH).padStart(2, '0')}:00 น.`;
  document.getElementById('sum-dur').textContent   = dur + ' ชั่วโมง';
  document.getElementById('sum-total').textContent = '฿' + (selRoom.price * dur).toLocaleString();
  document.getElementById('booking-summary').style.display = 'block';
  document.getElementById('booking-summary').scrollIntoView({ behavior: 'smooth' });
}

async function submitBooking() {
  if (!selRoom || !selTime) return;
  const dur  = document.getElementById('searchDur').value;
  const date = document.getElementById('searchDate').value;

  try {
    const res  = await fetch(API + '/api/bookings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token
      },
      body: JSON.stringify({
        room_id: selRoom.id,
        booking_date: date,
        start_time: selTime,
        duration_hrs: parseInt(dur)
      })
    });
    const data = await res.json();
    if (!res.ok) { alert(data.message); return; }

    lastBookingId = data.booking_id;
    lastBookingPrice = data.total_price;
    document.getElementById('modal-code').textContent = data.confirm_code;
    document.getElementById('slip-file').value = '';
    document.getElementById('modal').style.display = 'flex';
    document.getElementById('slip-msg').textContent = '';
  } catch {
    alert('เกิดข้อผิดพลาด กรุณาลองใหม่');
  }
}

// ==================== SLIP UPLOAD ====================
async function uploadSlip() {
  const file = document.getElementById('slip-file').files[0];
  const msg  = document.getElementById('slip-msg');
  if (!file) { msg.textContent = 'กรุณาเลือกไฟล์สลิป'; return; }
  if (file.size > 5 * 1024 * 1024) {
    msg.style.color = '#D85A30';
    msg.textContent = 'ไฟล์ใหญ่เกิน 5MB กรุณาย่อรูปก่อนอัปโหลด';
    return;
  }

  const form = new FormData();
  form.append('slip', file);

  // กันกดซ้ำระหว่างอัปโหลด
  const btn = document.getElementById('slip-btn');
  btn.disabled = true;
  btn.textContent = 'กำลังอัปโหลด...';
  msg.textContent = '';

  try {
    const res  = await fetch(API + `/api/bookings/${encodeURIComponent(lastBookingId)}/slip`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: form
    });
    const data = await res.json();
    if (res.ok) {
      document.getElementById('modal').style.display = 'none';
      showPaidSuccess();
      return;
    }
    msg.style.color = '#D85A30';
    msg.textContent = data.message;
  } catch {
    msg.style.color = '#D85A30';
    msg.textContent = 'อัปโหลดไม่สำเร็จ กรุณาลองใหม่';
  } finally {
    btn.disabled = false;
    btn.textContent = 'อัปโหลดสลิป';
  }
}

// หน้า "ชำระเงินสำเร็จ" → นับถอยหลังแล้วพาไปหน้าประวัติให้เอง
const PAID_REDIRECT_SECONDS = 4;
let paidTimer = null;

function showPaidSuccess() {
  document.getElementById('paid-code').textContent = document.getElementById('modal-code').textContent;
  const hasAmount = lastBookingPrice != null;
  document.getElementById('paid-amount-row').style.display = hasAmount ? '' : 'none';
  if (hasAmount) document.getElementById('paid-amount').textContent = '฿' + Number(lastBookingPrice).toLocaleString();

  const bar = document.getElementById('paid-bar');
  bar.style.transition = 'none';
  bar.style.width = '0%';
  document.getElementById('paid-modal').style.display = 'flex';
  void bar.offsetWidth;  // ให้เบราว์เซอร์รีเซ็ตแถบก่อนเริ่มวิ่งใหม่
  bar.style.transition = `width ${PAID_REDIRECT_SECONDS}s linear`;
  bar.style.width = '100%';

  let left = PAID_REDIRECT_SECONDS;
  const countdown = document.getElementById('paid-countdown');
  countdown.textContent = `กำลังพาไปหน้าประวัติการจองใน ${left} วินาที...`;
  clearInterval(paidTimer);
  paidTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) return goToHistory();
    countdown.textContent = `กำลังพาไปหน้าประวัติการจองใน ${left} วินาที...`;
  }, 1000);
}

function goToHistory() {
  clearInterval(paidTimer);
  paidTimer = null;
  document.getElementById('paid-modal').style.display = 'none';
  showPage('history');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function closeModal() {
  document.getElementById('modal').style.display = 'none';
  if (document.getElementById('page-history').classList.contains('active')) loadHistory();
  else loadRooms();
}

// เปิดหน้าต่างอัปโหลดสลิปอีกครั้งจากหน้าประวัติ
function openSlipUpload(id, code, price) {
  lastBookingId = id;
  lastBookingPrice = price ?? null;
  document.getElementById('modal-code').textContent = code;
  document.getElementById('slip-file').value = '';
  document.getElementById('slip-msg').textContent = '';
  document.getElementById('modal').style.display = 'flex';
}

// เวลาสุดท้ายที่อัปโหลดสลิปได้ (ต้องตรงกับ SLIP_DEADLINE_MINUTES ฝั่งเซิร์ฟเวอร์)
const SLIP_DEADLINE_MINUTES = 30;
function slipDeadline(createdAt) {
  const d = new Date(new Date(createdAt).getTime() + SLIP_DEADLINE_MINUTES * 60 * 1000);
  return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
}

const STATUS_LABEL = { pending: '⏳ รอยืนยัน', confirmed: '✅ ยืนยันแล้ว', cancelled: '❌ ยกเลิก' };
const VALID_STATUS = s => (s in STATUS_LABEL ? s : 'pending');

// ==================== HISTORY ====================
async function loadHistory() {
  const list = document.getElementById('history-list');
  list.innerHTML = '<p class="loading">กำลังโหลด...</p>';

  try {
    const res   = await fetch(API + '/api/bookings/my', {
      headers: { Authorization: 'Bearer ' + token }
    });
    const items = await res.json();

    if (!items.length) {
      list.innerHTML = '<p class="loading">ยังไม่มีประวัติการจอง</p>';
      return;
    }

    list.innerHTML = items.map(b => {
      const id = Number(b.id);
      const status = VALID_STATUS(b.status);
      return `
      <div class="history-item">
        <div>
          <h4>${esc(b.room_name)}</h4>
          <p>${esc(b.booking_date)} · ${esc(b.start_time.slice(0,5))}–${esc(b.end_time.slice(0,5))} น. · ${Number(b.duration_hrs)} ชม.</p>
          <p>฿${parseFloat(b.total_price).toLocaleString()}${Number(b.discount) > 0 ? ` <span style="color:#1D9E75">(ลด ฿${parseFloat(b.discount).toLocaleString()})</span>` : ''} · รหัส: ${esc(b.confirm_code)}</p>
          ${status === 'pending' && !b.slip_url
            ? `<p style="color:#D85A30">⚠️ กรุณาอัปโหลดสลิปภายใน ${slipDeadline(b.created_at)} น. มิฉะนั้นระบบจะยกเลิกอัตโนมัติ</p>`
            : ''}
          ${status === 'pending' && b.slip_url ? '<p style="color:#1D9E75">📎 อัปโหลดสลิปแล้ว รอแอดมินยืนยัน</p>' : ''}
        </div>
        <div style="text-align:right">
          <span class="status-badge status-${status}">${STATUS_LABEL[status]}</span>
          ${status === 'pending' && !b.slip_url ? `<br><button style="margin-top:8px;font-size:12px;padding:4px 10px;border:1px solid #1D9E75;color:#1D9E75;border-radius:6px;cursor:pointer;background:none;font-family:inherit" onclick="openSlipUpload(${id}, '${esc(b.confirm_code)}', ${Number(b.total_price) || 'null'})">อัปโหลดสลิป</button>` : ''}
          ${status === 'pending' ? `<br><button style="margin-top:8px;font-size:12px;padding:4px 10px;border:1px solid #ddd;border-radius:6px;cursor:pointer;background:none;font-family:inherit" onclick="cancelBooking(${id})">ยกเลิก</button>` : ''}
        </div>
      </div>`;
    }).join('');
  } catch {
    list.innerHTML = '<p class="loading">โหลดข้อมูลไม่ได้</p>';
  }
}

async function cancelBooking(id) {
  if (!confirm('ยืนยันการยกเลิกการจองนี้?')) return;
  try {
    const res  = await fetch(API + `/api/bookings/${encodeURIComponent(id)}/cancel`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + token }
    });
    const data = await res.json();
    alert(data.message);
    loadHistory();
  } catch {
    alert('เกิดข้อผิดพลาด');
  }
}

// ==================== ADMIN ====================
// อนุญาตเฉพาะลิงก์สลิปที่อยู่ในโฟลเดอร์ /uploads/ ของเว็บเราเอง
function safeSlipUrl(url) {
  return /^\/uploads\/[\w.-]+$/.test(url || '') ? url : null;
}

async function loadAdmin() {
  try {
    loadMonthlyReport();
    loadAdminNews();
    const [sumRes, bookRes, userRes] = await Promise.all([
      fetch(API + '/api/admin/summary', { headers: { Authorization: 'Bearer ' + token } }),
      fetch(API + '/api/admin/bookings', { headers: { Authorization: 'Bearer ' + token } }),
      fetch(API + '/api/admin/users', { headers: { Authorization: 'Bearer ' + token } })
    ]);
    const sum   = await sumRes.json();
    const books = await bookRes.json();
    const users = await userRes.json();
    usersById = Object.fromEntries(users.map(u => [u.id, u]));

    document.getElementById('admin-users').innerHTML = `
      <table class="admin-table">
        <thead><tr>
          <th>ชื่อ</th><th>อีเมล</th><th>เบอร์โทร</th><th>สิทธิ์</th><th>สมัครเมื่อ</th><th>จำนวนการจอง</th><th></th>
        </tr></thead>
        <tbody>
          ${users.map(u => `
            <tr>
              <td>${esc(u.name)}</td>
              <td>${esc(u.email)}</td>
              <td>${esc(u.phone || '—')}</td>
              <td>${u.role === 'admin' ? '👑 Admin' : 'User'}</td>
              <td>${new Date(u.created_at).toLocaleDateString('th-TH')}</td>
              <td>${Number(u.total_bookings)}</td>
              <td><button class="confirm-btn" onclick="adminResetPassword(${Number(u.id)})">รีเซ็ตรหัสผ่าน</button></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    document.getElementById('admin-stats').innerHTML = `
      <div class="stat-card"><div class="stat-num">${Number(sum.total_bookings)}</div><div class="stat-label">การจองทั้งหมด</div></div>
      <div class="stat-card"><div class="stat-num">${Number(sum.pending_bookings)}</div><div class="stat-label">รอยืนยัน</div></div>
      <div class="stat-card"><div class="stat-num">฿${parseFloat(sum.confirmed_revenue||0).toLocaleString()}</div><div class="stat-label">รายได้</div></div>
      <div class="stat-card"><div class="stat-num">${Number(sum.total_members)}</div><div class="stat-label">สมาชิก</div></div>
    `;

    document.getElementById('admin-bookings').innerHTML = `
      <table class="admin-table">
        <thead><tr>
          <th>รหัส</th><th>ผู้ใช้</th><th>ห้อง</th><th>วันที่</th><th>เวลา</th><th>สถานะ</th><th>สลิป</th><th></th>
        </tr></thead>
        <tbody>
          ${books.map(b => {
            const status = VALID_STATUS(b.status);
            const slip   = safeSlipUrl(b.slip_url);
            return `
            <tr>
              <td style="font-family:monospace">${esc(b.confirm_code)}</td>
              <td>${esc(b.user_name)}<br><span style="font-size:11px;color:#aaa">${esc(b.phone)}</span></td>
              <td>${esc(b.room_name)}</td>
              <td>${esc(b.booking_date)}</td>
              <td>${esc(b.start_time.slice(0,5))}–${esc(b.end_time.slice(0,5))} น.</td>
              <td><span class="status-badge status-${status}">${STATUS_LABEL[status]}</span></td>
              <td>${slip ? `<img class="slip-thumb" src="${esc(slip)}" alt="สลิป" onclick="viewSlip('${esc(slip)}')">` : '<span style="color:#bbb">—</span>'}</td>
              <td>${status === 'pending' ? `<button class="confirm-btn" onclick="adminConfirm(${Number(b.id)})">ยืนยัน</button>` : ''}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    `;
  } catch {
    document.getElementById('admin-bookings').innerHTML = '<p class="loading">โหลดข้อมูลไม่ได้</p>';
  }
}

// ==================== ADMIN: NEWS ====================
// ฟอร์มเดียวใช้ทั้งเพิ่มและแก้ไข — editingNewsId = null คือโหมดเพิ่มใหม่
let editingNewsId = null;
let removePdfOnSave = false;

async function loadAdminNews() {
  await loadNews();
  const el = document.getElementById('admin-news');
  el.innerHTML = newsItems.length ? `
    <table class="admin-table report-table">
      <thead><tr><th>ประกาศ</th><th>PDF</th><th>เผยแพร่เมื่อ</th><th></th></tr></thead>
      <tbody>
        ${newsItems.map(n => {
          const id  = Number(n.id);
          const pdf = safePdfUrl(n.pdf_url);
          return `
          <tr>
            <td>${n.pinned ? '📌 ' : ''}<b>${esc(n.title)}</b>${n.body ? `<br><span class="cell-sub">${esc(n.body.length > 80 ? n.body.slice(0, 80) + '…' : n.body)}</span>` : ''}</td>
            <td>${pdf ? `<a href="${esc(pdf)}" target="_blank" rel="noopener">${esc(n.pdf_name || 'เปิดไฟล์')}</a>` : '<span style="color:#bbb">—</span>'}</td>
            <td class="cell-sub">${new Date(n.created_at).toLocaleDateString('th-TH')}</td>
            <td style="white-space:nowrap">
              <button class="confirm-btn edit-btn" onclick="adminEditNews(${id})">แก้ไข</button>
              <button class="confirm-btn danger-btn" onclick="adminDeleteNews(${id})">ลบ</button>
            </td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>` : '<p class="loading">ยังไม่มีประกาศ กด "เพิ่มประกาศใหม่" ด้านล่างได้เลย</p>';
}

function renderCurrentPdf(n) {
  const box = document.getElementById('nf-current-pdf');
  const pdf = n && !removePdfOnSave ? safePdfUrl(n.pdf_url) : null;
  box.style.display = pdf ? '' : 'none';
  box.innerHTML = pdf ? `
    <span class="cell-sub">ไฟล์ปัจจุบัน: <a href="${esc(pdf)}" target="_blank" rel="noopener">${esc(n.pdf_name || 'เอกสาร.pdf')}</a>
    (เลือกไฟล์ใหม่ = แทนที่ไฟล์นี้)</span>
    <button class="confirm-btn danger-btn" onclick="removePdfOnSave = true; renderCurrentPdf(null)">เอาไฟล์ออก</button>` : '';
}

function resetNewsForm() {
  editingNewsId = null;
  removePdfOnSave = false;
  document.getElementById('nf-title').value   = '';
  document.getElementById('nf-body').value    = '';
  document.getElementById('nf-pdf').value     = '';
  document.getElementById('nf-pinned').checked = false;
  document.getElementById('nf-msg').textContent = '';
  document.getElementById('nf-heading').textContent = '+ เพิ่มประกาศใหม่';
  document.getElementById('nf-save').textContent    = 'เผยแพร่';
  document.getElementById('nf-cancel').style.display = 'none';
  renderCurrentPdf(null);
  document.getElementById('news-form').open = false;
}

function adminEditNews(id) {
  const n = newsItems.find(x => Number(x.id) === id);
  if (!n) return;
  editingNewsId = id;
  removePdfOnSave = false;
  document.getElementById('nf-title').value    = n.title;
  document.getElementById('nf-body').value     = n.body || '';
  document.getElementById('nf-pdf').value      = '';
  document.getElementById('nf-pinned').checked = !!n.pinned;
  document.getElementById('nf-msg').textContent = '';
  document.getElementById('nf-heading').textContent = `✏️ แก้ไข: ${n.title}`;
  document.getElementById('nf-save').textContent    = 'บันทึกการแก้ไข';
  document.getElementById('nf-cancel').style.display = '';
  renderCurrentPdf(n);
  const form = document.getElementById('news-form');
  form.open = true;
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function adminSaveNews() {
  const msg  = document.getElementById('nf-msg');
  const file = document.getElementById('nf-pdf').files[0];
  msg.textContent = '';
  if (!document.getElementById('nf-title').value.trim()) { msg.textContent = 'กรุณาใส่หัวข้อ'; return; }
  if (file && !/\.pdf$/i.test(file.name)) { msg.textContent = 'แนบได้เฉพาะไฟล์ PDF'; return; }
  if (file && file.size > 10 * 1024 * 1024) { msg.textContent = 'ไฟล์ใหญ่เกิน 10MB'; return; }

  const form = new FormData();
  form.append('title',  document.getElementById('nf-title').value.trim());
  form.append('body',   document.getElementById('nf-body').value.trim());
  form.append('pinned', document.getElementById('nf-pinned').checked ? '1' : '0');
  if (file) form.append('pdf', file);
  if (removePdfOnSave) form.append('remove_pdf', '1');

  const btn = document.getElementById('nf-save');
  btn.disabled = true;
  try {
    const path = editingNewsId ? '/' + encodeURIComponent(editingNewsId) : '';
    const res  = await fetch(API + '/api/admin/announcements' + path, {
      method: editingNewsId ? 'PUT' : 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: form
    });
    const data = await res.json();
    if (!res.ok) { msg.textContent = data.message; return; }
    resetNewsForm();
    loadAdminNews();
  } catch {
    msg.textContent = 'บันทึกไม่สำเร็จ กรุณาลองใหม่';
  } finally {
    btn.disabled = false;
  }
}

async function adminDeleteNews(id) {
  const n = newsItems.find(x => Number(x.id) === id);
  if (!n || !confirm(`ลบประกาศ "${n.title}"${n.pdf_url ? ' พร้อมไฟล์ PDF' : ''} ?`)) return;
  try {
    const res  = await fetch(API + `/api/admin/announcements/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ' + token }
    });
    const data = await res.json();
    if (!res.ok) { alert(data.message); return; }
    if (editingNewsId === id) resetNewsForm();
    loadAdminNews();
  } catch {
    alert('เกิดข้อผิดพลาด');
  }
}

// ==================== MONTHLY REPORT ====================
const WEEKDAY_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const baht = n => '฿' + Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 });
const pct  = n => (n * 100).toLocaleString('th-TH', { maximumFractionDigits: 0 }) + '%';

function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
}

function shiftReportMonth(delta) {
  const el = document.getElementById('report-month');
  const [y, m] = el.value.split('-').map(Number);
  el.value = localDateStr(new Date(y, m - 1 + delta, 1)).slice(0, 7);
  loadMonthlyReport();
}

// เทียบกับเดือนก่อน → ป้ายลูกศรขึ้น/ลง
function deltaBadge(cur, prev, { invert = false } = {}) {
  if (!prev) return cur ? '<span class="delta">ใหม่เดือนนี้</span>' : '<span class="delta">—</span>';
  const change = (cur - prev) / prev;
  if (Math.abs(change) < 0.005) return '<span class="delta">เท่าเดือนก่อน</span>';
  const good = invert ? change < 0 : change > 0;
  return `<span class="delta ${good ? 'up' : 'down'}">${change > 0 ? '▲' : '▼'} ${pct(Math.abs(change))}</span>`;
}

// สรุปเป็นประโยคให้อ่านเข้าใจได้ทันทีโดยไม่ต้องไล่ดูตาราง
function reportNarrative(r) {
  const c = r.current, p = r.previous;
  const name = monthLabel(r.month).split(' ')[0];
  if (!c.total) return [`เดือน${name}ยังไม่มีการจองเข้ามาเลย`];

  const lines = [];
  let line = `เดือน${name}ปิดยอดได้ <b>${baht(c.revenue)}</b> จากการจองที่ยืนยันแล้ว ${c.confirmed} รายการ รวม ${c.hours} ชั่วโมง`;
  if (!p.revenue) line += ' (เดือนก่อนยังไม่มีรายได้ให้เทียบ)';
  else {
    const change = (c.revenue - p.revenue) / p.revenue;
    line += Math.abs(change) < 0.005 ? ' พอ ๆ กับเดือนก่อน'
      : change > 0 ? ` เพิ่มขึ้น ${pct(change)} จากเดือนก่อน`
      : ` ลดลง ${pct(-change)} จากเดือนก่อน`;
  }
  lines.push(line);

  const used = r.rooms.filter(x => x.hours > 0);
  if (used.length) {
    const best = used[0];
    let roomLine = `ห้องที่ทำเงินมากที่สุดคือ <b>${esc(best.name)}</b> (${baht(best.revenue)}, ใช้ไป ${pct(best.occupancy)} ของเวลาที่เปิด)`;
    const idle = r.rooms.filter(x => x.hours === 0);
    if (idle.length) roomLine += ` ส่วน${idle.map(x => esc(x.name)).join(', ')} ยังไม่มีใครจองเลย`;
    lines.push(roomLine);
  }

  const peakHour = r.by_hour.reduce((a, b) => (b.count > a.count ? b : a), r.by_hour[0]);
  const peakDay  = r.by_weekday.indexOf(Math.max(...r.by_weekday));
  if (peakHour && peakHour.count)
    lines.push(`ลูกค้ามาเยอะสุดวัน<b>${WEEKDAY_TH[peakDay]}</b> และช่วง <b>${String(peakHour.hour).padStart(2, '0')}:00 น.</b> เป็นเวลาที่ห้องเต็มบ่อยที่สุด`);

  if (c.cancelled && c.cancelled / c.total >= 0.2)
    lines.push(`มีการยกเลิก ${c.cancelled} จาก ${c.total} รายการ (${pct(c.cancelled / c.total)}) ถือว่าค่อนข้างสูง อาจลองดูว่าลูกค้าติดขั้นตอนโอนเงินหรือไม่`);
  if (c.pending)
    lines.push(`ยังมี <b>${c.pending} รายการรอยืนยัน</b> ถ้าตรวจสลิปแล้ว รายได้เดือนนี้จะเพิ่มขึ้นอีก`);
  if (c.new_members)
    lines.push(`มีสมาชิกใหม่ ${c.new_members} คน`);
  return lines;
}

function barList(items, max) {
  return items.map(it => `
    <div class="bar-row">
      <span class="bar-label">${it.label}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${max ? (it.value / max) * 100 : 0}%"></span></span>
      <span class="bar-value">${it.text}</span>
    </div>`).join('');
}

async function loadMonthlyReport() {
  const el    = document.getElementById('report-body');
  const input = document.getElementById('report-month');
  if (!input.value) input.value = localDateStr().slice(0, 7);
  document.getElementById('report-title').textContent = 'ข้อมูลเดือน' + monthLabel(input.value);

  try {
    const res = await fetch(API + '/api/admin/monthly-report?month=' + encodeURIComponent(input.value), {
      headers: { Authorization: 'Bearer ' + token }
    });
    const r = await res.json();
    if (!res.ok) { el.innerHTML = `<p class="loading">${esc(r.message)}</p>`; return; }

    const c = r.current, p = r.previous;
    const avg = c.confirmed ? c.revenue / c.confirmed : 0;
    const prevAvg = p.confirmed ? p.revenue / p.confirmed : 0;
    const cancelRate = c.total ? c.cancelled / c.total : 0;
    const maxDay  = Math.max(...r.daily.map(d => d.revenue));
    const maxHour = Math.max(...r.by_hour.map(h => h.count));
    const maxWd   = Math.max(...r.by_weekday);
    const today   = localDateStr();

    el.innerHTML = `
      <div class="report-story">${reportNarrative(r).map(l => `<p>${l}</p>`).join('')}</div>

      <div class="kpi-row">
        <div class="kpi"><div class="kpi-label">รายได้ (ยืนยันแล้ว)</div><div class="kpi-num">${baht(c.revenue)}</div>${deltaBadge(c.revenue, p.revenue)}</div>
        <div class="kpi"><div class="kpi-label">การจองที่ยืนยัน</div><div class="kpi-num">${c.confirmed}</div>${deltaBadge(c.confirmed, p.confirmed)}</div>
        <div class="kpi"><div class="kpi-label">ชั่วโมงที่ใช้ห้อง</div><div class="kpi-num">${c.hours} ชม.</div>${deltaBadge(c.hours, p.hours)}</div>
        <div class="kpi"><div class="kpi-label">เฉลี่ยต่อการจอง</div><div class="kpi-num">${baht(avg)}</div>${deltaBadge(avg, prevAvg)}</div>
        <div class="kpi"><div class="kpi-label">อัตรายกเลิก</div><div class="kpi-num">${pct(cancelRate)}</div><span class="delta">${c.cancelled} จาก ${c.total} รายการ</span></div>
        <div class="kpi"><div class="kpi-label">สมาชิกใหม่</div><div class="kpi-num">${c.new_members}</div>${deltaBadge(c.new_members, p.new_members)}</div>
      </div>

      <div class="report-card">
        <h4>รายได้รายวัน</h4>
        ${maxDay ? `
        <div class="day-chart">
          ${r.daily.map(d => {
            const date = `${r.month}-${String(d.day).padStart(2, '0')}`;
            return `<div class="day-col${date === today ? ' today' : ''}" title="${d.day} ${esc(monthLabel(r.month))}: ${baht(d.revenue)} · ${d.bookings} การจอง">
              <span class="day-bar" style="height:${(d.revenue / maxDay) * 100}%"></span>
              <span class="day-num">${d.day}</span>
            </div>`;
          }).join('')}
        </div>
        <p class="report-note">วันที่ขายดีที่สุด: ${(() => { const b = r.daily.reduce((a, x) => (x.revenue > a.revenue ? x : a)); return `${b.day} ${esc(monthLabel(r.month))} (${baht(b.revenue)})`; })()}</p>
        ` : '<p class="loading">ยังไม่มีรายได้ในเดือนนี้</p>'}
      </div>

      <div class="report-grid">
        <div class="report-card">
          <h4>แยกตามห้อง</h4>
          <table class="admin-table report-table">
            <thead><tr><th>ห้อง</th><th>การจอง</th><th>ชั่วโมง</th><th>รายได้</th><th>อัตราการใช้ห้อง</th></tr></thead>
            <tbody>
              ${r.rooms.map(x => `
                <tr>
                  <td>${esc(x.name)}</td>
                  <td>${x.bookings}</td>
                  <td>${x.hours}</td>
                  <td>${baht(x.revenue)}</td>
                  <td><span class="occ"><span class="bar-track"><span class="bar-fill" style="width:${Math.min(x.occupancy, 1) * 100}%"></span></span>${pct(x.occupancy)}</span></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>

        <div class="report-card">
          <h4>ลูกค้าประจำ</h4>
          ${r.top_customers.length ? `
          <ol class="top-list">
            ${r.top_customers.map(t => `<li><span>${esc(t.name)}</span><span>${t.bookings} ครั้ง · ${t.hours} ชม. · <b>${baht(t.spent)}</b></span></li>`).join('')}
          </ol>` : '<p class="loading">ยังไม่มีข้อมูล</p>'}
        </div>

        <div class="report-card">
          <h4>ช่วงเวลาที่คนจองเยอะ</h4>
          ${maxHour ? barList(r.by_hour.map(h => ({ label: String(h.hour).padStart(2, '0') + ':00', value: h.count, text: h.count + ' ชม.' })), maxHour) : '<p class="loading">ยังไม่มีข้อมูล</p>'}
        </div>

        <div class="report-card">
          <h4>วันในสัปดาห์</h4>
          ${maxWd ? barList([1, 2, 3, 4, 5, 6, 0].map(i => ({ label: WEEKDAY_TH[i], value: r.by_weekday[i], text: r.by_weekday[i] + ' ชม.' })), maxWd) : '<p class="loading">ยังไม่มีข้อมูล</p>'}
        </div>
      </div>

      <p class="report-note">นับตามวันที่ใช้ห้อง รายได้และชั่วโมงนับเฉพาะการจองที่ยืนยันแล้ว · อัตราการใช้ห้อง = ชั่วโมงที่ถูกจอง ÷ ชั่วโมงที่เปิดทั้งเดือน (${r.days_in_month} วัน × ${r.hours_per_day} ชม.)</p>
    `;
  } catch {
    el.innerHTML = '<p class="loading">โหลดรายงานไม่ได้</p>';
  }
}

function viewSlip(url) {
  if (!safeSlipUrl(url)) return;
  document.getElementById('slip-modal-img').src = url;
  document.getElementById('slip-modal').style.display = 'flex';
}

function closeSlipModal() {
  document.getElementById('slip-modal').style.display = 'none';
  document.getElementById('slip-modal-img').src = '';
}

async function adminResetPassword(id) {
  const email = usersById[id]?.email || `ผู้ใช้ #${id}`;
  const new_password = prompt(`ตั้งรหัสผ่านใหม่ให้ ${email} (อย่างน้อย 6 ตัวอักษร)`);
  if (new_password === null) return;
  try {
    const res  = await fetch(API + `/api/admin/users/${encodeURIComponent(id)}/password`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ new_password })
    });
    const data = await res.json();
    alert(res.ok ? `${data.message}\nแจ้งรหัสผ่านใหม่ให้ผู้ใช้: ${new_password}` : data.message);
    if (res.ok) loadAdmin();
  } catch {
    alert('เกิดข้อผิดพลาด');
  }
}

async function adminConfirm(id) {
  try {
    const res  = await fetch(API + `/api/admin/bookings/${encodeURIComponent(id)}/confirm`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + token }
    });
    const data = await res.json();
    alert(data.message);
    loadAdmin();
  } catch {
    alert('เกิดข้อผิดพลาด');
  }
}
