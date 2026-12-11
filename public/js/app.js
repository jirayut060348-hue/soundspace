// ==================== CONFIG ====================
const API = '';  // ถ้า deploy แยก ให้ใส่ URL เช่น 'http://localhost:5200'

// ค่าเริ่มต้น — โหลดค่าจริงจาก /api/config ตอนเปิดเว็บ (ต้องตรงกับ config/booking-rules.js ฝั่งเซิร์ฟเวอร์)
const CFG = {
  open_hour: 9, close_hour: 21, max_duration_hrs: 3, slip_deadline_minutes: 30,
  payment: {}, contact: {}
};
let CLOSE_HOUR = CFG.close_hour;

// ==================== STATE ====================
let token       = localStorage.getItem('token') || null;
let currentUser = JSON.parse(localStorage.getItem('user') || 'null');
let roomsById   = {};
let roomsList   = [];
let usersById   = {};
let myBookings  = [];

// ขั้นตอนการจอง: วัน → ระยะเวลา → ห้อง → เวลา
const BOOK = { date: '', dur: 1, roomId: null, time: null, avail: {}, seq: 0, loading: false, scrollToTime: false };

// ==================== HELPERS ====================
const byId = id => document.getElementById(id);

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

const hh = h => String(h).padStart(2, '0') + ':00';
const fmtClock = ms => new Date(ms).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
const smoothScroll = el => el?.scrollIntoView({
  behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start'
});

// เรียก API: แนบ token ถ้ามี · แปลง error เป็นข้อความภาษาไทย (มี .status ไว้แยกกรณี)
async function api(method, path, body) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  const opts = { method, headers };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(API + path, opts); }
  catch { throw Object.assign(new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่'), { status: 0 }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || 'เกิดข้อผิดพลาด กรุณาลองใหม่'), { status: res.status });
  return data;
}

// ==================== INIT ====================
let newsPromise = null;

document.addEventListener('DOMContentLoaded', () => {
  const today = localDateStr();
  // เลยรอบสุดท้ายของวันนี้แล้ว → เริ่มที่วันพรุ่งนี้เลย
  BOOK.date = new Date().getHours() >= CLOSE_HOUR - 1 ? addDaysStr(today, 1) : today;
  const dateEl = byId('searchDate');
  dateEl.min = today;
  dateEl.value = BOOK.date;
  dateEl.addEventListener('change', () => { if (dateEl.value) setBookDate(dateEl.value); });

  byId('date-strip').addEventListener('click', e => {
    const chip = e.target.closest('.date-chip');
    if (chip && !chip.disabled) setBookDate(chip.dataset.date);
  });
  byId('dur-group').addEventListener('change', e => setBookDur(Number(e.target.value)));
  byId('time-body').addEventListener('click', e => {
    const slot = e.target.closest('.time-slot');
    if (slot && !slot.disabled) selectTime(slot.dataset.t);
    if (e.target.closest('[data-next-day]')) goNextDay();
  });

  setupAuthForms();
  setupUserMenu();
  setupNotifications();
  setupSlipPicker();

  renderDateStrip();
  updateNavbar();
  loadConfig();
  loadRooms();
  newsPromise = loadNews();
  refreshSession();
  startNotifications();

  window.addEventListener('hashchange', route);
  route();

  // กลับมาที่แท็บนี้หลังทิ้งไว้ → รีเฟรชเวลาว่าง (เวลาที่ผ่านไปแล้วจะได้เลือกไม่ได้)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (currentPage === 'home' && roomsList.length) loadAvailability({ quiet: true });
    loadNotifications();
  });
});

async function loadConfig() {
  try {
    const res = await fetch(API + '/api/config');
    if (res.ok) Object.assign(CFG, await res.json());
  } catch { /* ใช้ค่าเริ่มต้น */ }
  CLOSE_HOUR = CFG.close_hour;
  byId('hero-hours').textContent =
    `เปิดทุกวัน ${hh(CFG.open_hour)}–${hh(CFG.close_hour)} น. · จองได้ครั้งละ 1–${CFG.max_duration_hrs} ชั่วโมง · โอนเงินแล้วแนบสลิปภายใน ${CFG.slip_deadline_minutes} นาที`;
  const c = CFG.contact || {};
  const contact = [c.phone && `โทร ${c.phone}`, c.line && `LINE ${c.line}`].filter(Boolean).join(' · ');
  byId('login-contact').textContent = contact ? `(${contact})` : '';
  if (currentPage === 'forgot-password') applyForgotMailState();
  renderDateStrip();
}

// เปิดเว็บมาแล้วมี token เดิมค้างอยู่ → เช็กกับเซิร์ฟเวอร์ว่ายังใช้ได้ไหม และอัปเดตสิทธิ์ล่าสุด (เช่น ถูกตั้งเป็น admin)
async function refreshSession() {
  if (!token) return;
  try {
    // ใช้ rawFetch: token หมดอายุตอนเพิ่งเปิดเว็บ แค่ออกจากระบบเงียบ ๆ ไม่ต้องเด้งไปหน้า login
    const res = await rawFetch(API + '/api/auth/me', { headers: { Authorization: 'Bearer ' + token } });
    if (res.status === 401) { logout({ quiet: true }); return; }
    if (!res.ok) return;
    currentUser = await res.json();
    localStorage.setItem('user', JSON.stringify(currentUser));
    updateNavbar();
    if (currentPage === 'admin' && currentUser.role !== 'admin') showPage('home');
    loadMyBookings();
  } catch { /* เซิร์ฟเวอร์ปิดอยู่ ใช้ข้อมูลเดิมไปก่อน */ }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// ==================== ROUTING (#hash → ปุ่มย้อนกลับของเบราว์เซอร์ใช้ได้ / แชร์ลิงก์ได้) ====================
const PAGES = ['home', 'doc', 'login', 'register', 'change-password', 'forgot-password', 'reset-password', 'history', 'admin'];
const AUTH_PAGES = ['login', 'register', 'change-password', 'forgot-password', 'reset-password'];
const PAGE_TITLES = {
  home: 'จองห้องซ้อม', doc: 'เอกสาร', login: 'เข้าสู่ระบบ', register: 'สมัครสมาชิก',
  'change-password': 'เปลี่ยนรหัสผ่าน', 'forgot-password': 'ลืมรหัสผ่าน', 'reset-password': 'ตั้งรหัสผ่านใหม่',
  history: 'การจองของฉัน', admin: 'ผู้ดูแล'
};
const NEED_LOGIN = {
  history: 'เข้าสู่ระบบเพื่อดูการจองของคุณ',
  admin: 'เข้าสู่ระบบด้วยบัญชีผู้ดูแล'
};
let currentPage = null;
let afterLogin  = null;   // หน้าที่จะพากลับไปหลังเข้าสู่ระบบสำเร็จ
let loginMsg    = '';     // ข้อความบอกว่าทำไมต้องเข้าสู่ระบบ

function showPage(name, arg) {
  const hash = '#' + name + (arg != null ? '/' + arg : '');
  if (location.hash === hash) route();
  else location.hash = hash;
}

function replaceHash(name) {
  history.replaceState(null, '', '#' + name);
  route();
}

function needLogin(dest, msg) {
  afterLogin = dest;
  loginMsg = msg;
  showPage('login');
}

async function route() {
  let [name, arg] = location.hash.slice(1).split('/');
  // ลิงก์เก่า #news (หน้าประชาสัมพันธ์เดิม) → หน้าหลัก แล้วเปิดป๊อปอัปประกาศแทน
  if (name === 'news') {
    history.replaceState(null, '', '#home');
    name = 'home';
    NEWSPOP.openWhenReady = true;
  }
  if (!PAGES.includes(name)) name = 'home';

  if (NEED_LOGIN[name] && !token) { afterLogin = name; loginMsg = NEED_LOGIN[name]; return replaceHash('login'); }
  if (name === 'admin' && currentUser?.role !== 'admin') return replaceHash('home');
  if ((name === 'login' || name === 'register') && token) return replaceHash('home');

  if (AUTH_PAGES.includes(name)) {
    if (!afterLogin && currentPage && !AUTH_PAGES.includes(currentPage)) afterLogin = currentPage;
  } else {
    afterLogin = null;
    loginMsg = '';
  }

  if (name === 'doc') {
    if (!newsItems.length && newsPromise) await newsPromise;
    if (!renderDocPage(Number(arg))) return replaceHash('home');
  }

  const changed = name !== currentPage;
  currentPage = name;
  document.body.dataset.page = name;
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + name));
  document.querySelectorAll('[data-nav]').forEach(a => {
    const on = a.dataset.nav === name;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = `${PAGE_TITLES[name]} · DD MUSIC`;
  closeUserMenu();
  closeNotifPanel();
  if (changed) window.scrollTo(0, 0);

  // ออกจากหน้าอ่านเอกสาร → ปิด PDF ที่เปิดค้างไว้ ไม่ให้กินหน่วยความจำ
  if (name !== 'doc') {
    const frame = byId('doc-frame');
    if (frame.src && frame.src !== 'about:blank') frame.src = 'about:blank';
  }

  if (name === 'home' && changed && roomsList.length) loadAvailability({ quiet: true });
  if (name !== 'home') { closeNewsPopup({ silent: true }); closePoster({ silent: true }); }
  if (name === 'home') maybeOpenNewsPopup();
  if (name === 'history') loadHistory();
  if (name === 'admin') loadAdmin();
  if (name === 'login') {
    byId('login-context').textContent = loginMsg;
    byId('login-context').hidden = !loginMsg;
    focusFirst('login-form');
  }
  if (name === 'register') focusFirst('reg-form');
  if (name === 'change-password') {
    if (currentUser?.email && !byId('cp-email').value) byId('cp-email').value = currentUser.email;
    focusFirst('cp-form');
  }
  if (name === 'forgot-password' && changed) openForgotPage();
  if (name === 'reset-password') openResetPage(arg);
}

// โฟกัสช่องแรกที่ยังว่าง (เฉพาะจอที่มีเมาส์ — มือถือจะได้ไม่เด้งคีย์บอร์ดขึ้นมาบังหน้าจอทันที)
function focusFirst(formId) {
  if (!matchMedia('(hover: hover)').matches) return;
  const input = [...byId(formId).querySelectorAll('input')].find(i => !i.value) || byId(formId).querySelector('input');
  input?.focus();
}

// ==================== NAVBAR ====================
function updateNavbar() {
  const loggedIn = !!token;
  byId('btn-login').hidden = loggedIn;
  byId('user-menu').hidden = !loggedIn;
  byId('nav-admin').hidden = !(loggedIn && currentUser?.role === 'admin');
  renderNewsStrip();   // แอดมินเห็นปุ่ม "ดู / แก้ไข" ส่วนลูกค้าเห็น "อ่านต่อ"
  if (!byId('news-popup').hidden) renderNewsPopup();
  if (!byId('poster-popup').hidden) renderPoster();
  if (loggedIn) {
    const name = currentUser?.name || 'บัญชีของฉัน';
    byId('user-name').textContent = name;
    byId('user-avatar').textContent = name.trim().charAt(0).toUpperCase() || '?';
    byId('dd-name').textContent = name;
    byId('dd-email').textContent = currentUser?.email || '';
  }
  updatePendingDot();
  renderNotifications();
  renderCheckout();
}

function setupUserMenu() {
  const chip = byId('user-chip'), dd = byId('user-dropdown');
  chip.addEventListener('click', e => {
    e.stopPropagation();
    const open = dd.hidden;
    closeNotifPanel();
    dd.hidden = !open;
    chip.setAttribute('aria-expanded', open);
    if (open) dd.querySelector('a, button')?.focus();
  });
  document.addEventListener('click', e => { if (!dd.hidden && !dd.contains(e.target)) closeUserMenu(); });
  dd.addEventListener('keydown', e => { if (e.key === 'Escape') { closeUserMenu(); chip.focus(); } });
}

function closeUserMenu() {
  byId('user-dropdown').hidden = true;
  byId('user-chip').setAttribute('aria-expanded', 'false');
}

// จุดแจ้งเตือนที่เมนู "การจองของฉัน" = จำนวนการจองที่ยังต้องแนบสลิป
function updatePendingDot() {
  const n = token ? myBookings.filter(needsSlip).length : 0;
  const dot = byId('nav-pending');
  dot.hidden = !n;
  dot.textContent = n;
  dot.title = n ? `มี ${n} รายการที่ยังไม่ได้แนบสลิป` : '';
}

// ==================== การแจ้งเตือน (กระดิ่ง) ====================
// ร้านยกเลิกการจอง → เซิร์ฟเวอร์สร้างแจ้งเตือนไว้ · เว็บเช็กทุก 1 นาทีและตอนกลับมาที่แท็บนี้
const NOTIF = { items: [], unread: 0, timer: null, loading: false };
const NOTIF_POLL_MS = 60 * 1000;
const notifSeenKey = () => 'notifSeen:' + (currentUser?.id ?? '');

async function loadNotifications() {
  if (!token || NOTIF.loading) return;
  NOTIF.loading = true;
  try {
    const data = await api('GET', '/api/notifications');
    NOTIF.items = data.items;
    NOTIF.unread = data.unread;
    renderNotifications();
    announceNewNotifications();
  } catch { /* เงียบไว้ — ลองใหม่รอบถัดไป */ }
  finally { NOTIF.loading = false; }
}

function startNotifications() {
  clearInterval(NOTIF.timer);
  if (!token) return;
  loadNotifications();
  NOTIF.timer = setInterval(() => { if (document.visibilityState === 'visible') loadNotifications(); }, NOTIF_POLL_MS);
}

function stopNotifications() {
  clearInterval(NOTIF.timer);
  Object.assign(NOTIF, { items: [], unread: 0, timer: null });
  renderNotifications();
}

// แจ้งเตือนใหม่ที่ยังไม่เคยเด้ง → แสดง toast ครั้งเดียว (จำ id ล่าสุดที่เห็นไว้ในเครื่อง)
function announceNewNotifications() {
  const seen = Number(localStorage.getItem(notifSeenKey()) || 0);
  const fresh = NOTIF.items.filter(n => !n.read_at && Number(n.id) > seen);
  if (!NOTIF.items.length) return;
  localStorage.setItem(notifSeenKey(), Math.max(seen, ...NOTIF.items.map(n => Number(n.id))));
  if (!fresh.length) return;
  const msg = fresh.length === 1 ? fresh[0].title : `ร้านยกเลิกการจองของคุณ ${fresh.length} รายการ`;
  toast(msg, 'error', { label: 'ดูรายละเอียด', fn: () => openNotification(fresh[0].id) });
  if (currentPage === 'history') loadHistory();
}

function renderNotifications() {
  const wrap = byId('notif');
  wrap.hidden = !token;
  const count = byId('notif-count');
  count.hidden = !NOTIF.unread;
  count.textContent = NOTIF.unread > 9 ? '9+' : NOTIF.unread;
  byId('notif-btn').setAttribute('aria-label', NOTIF.unread ? `การแจ้งเตือน (ยังไม่อ่าน ${NOTIF.unread})` : 'การแจ้งเตือน');
  byId('notif-readall').hidden = !NOTIF.unread;
  byId('notif-list').innerHTML = NOTIF.items.length ? NOTIF.items.map(n => `
    <button type="button" class="notif-item${n.read_at ? '' : ' unread'}" data-id="${Number(n.id)}">
      <span class="notif-icon" aria-hidden="true">${n.type === 'booking_cancelled' ? '❌' : '🔔'}</span>
      <span class="notif-text">
        <b>${esc(n.title)}</b>
        <span class="notif-body">${esc(n.body || '')}</span>
        <span class="notif-time">${esc(timeAgo(n.created_at))}</span>
      </span>
      ${n.read_at ? '' : '<span class="notif-dot" aria-label="ยังไม่อ่าน"></span>'}
    </button>`).join('')
    : '<p class="notif-empty">ยังไม่มีการแจ้งเตือน</p>';
}

function setupNotifications() {
  const btn = byId('notif-btn'), panel = byId('notif-panel');
  btn.addEventListener('click', e => {
    e.stopPropagation();
    const open = panel.hidden;
    closeUserMenu();
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', open);
    if (open) {
      loadNotifications();
      [...panel.querySelectorAll('button')].find(b => !b.hidden)?.focus();
    }
  });
  document.addEventListener('click', e => { if (!panel.hidden && !panel.contains(e.target)) closeNotifPanel(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) { closeNotifPanel(); btn.focus(); }
  });
  byId('notif-list').addEventListener('click', e => {
    const item = e.target.closest('.notif-item');
    if (item) openNotification(Number(item.dataset.id));
  });
  byId('notif-readall').addEventListener('click', async e => {
    e.stopPropagation();
    NOTIF.items.forEach(n => { n.read_at ??= new Date().toISOString(); });
    NOTIF.unread = 0;
    renderNotifications();
    await api('PATCH', '/api/notifications/read-all').catch(() => {});
    if (currentPage === 'history') renderHistory();
  });
}

function closeNotifPanel() {
  byId('notif-panel').hidden = true;
  byId('notif-btn').setAttribute('aria-expanded', 'false');
}

// เปิดแจ้งเตือน → อ่านแล้ว + พาไปดูการจองนั้นในหน้า "การจองของฉัน"
function openNotification(id) {
  const n = NOTIF.items.find(x => Number(x.id) === id);
  closeNotifPanel();
  // เปิดดูแล้ว → toast แจ้งเตือนที่ค้างอยู่ไม่จำเป็นอีก
  document.querySelectorAll('.toast .toast-action').forEach(b => b.closest('.toast').remove());
  if (n) markNotificationsRead([n]);
  HIST.filter = n?.type === 'booking_cancelled' ? 'cancelled' : HIST.filter;
  HIST.focusBooking = n?.booking_id ?? null;
  showPage('history');
}

function markNotificationsRead(list) {
  const unread = list.filter(n => !n.read_at);
  if (!unread.length) return;
  unread.forEach(n => { n.read_at = new Date().toISOString(); });
  NOTIF.unread = Math.max(0, NOTIF.unread - unread.length);
  renderNotifications();
  unread.forEach(n => api('PATCH', `/api/notifications/${Number(n.id)}/read`).catch(() => {}));
}

// แจ้งเตือนที่ยังไม่อ่านของการจองนี้ (ใช้ติดป้าย "ใหม่" ในหน้าการจองของฉัน)
const unreadNoticeFor = bookingId => NOTIF.items.filter(n => !n.read_at && Number(n.booking_id) === Number(bookingId));

// ==================== NEWS (ประชาสัมพันธ์) ====================
let newsItems = [];

// อนุญาตเฉพาะ PDF ที่อยู่ในโฟลเดอร์ /uploads/announcements/ ของเว็บเราเอง
function safePdfUrl(url) {
  return /^\/uploads\/announcements\/[\w.-]+\.pdf$/.test(url || '') ? url : null;
}

// รูปของประกาศ — อนุญาตเฉพาะรูปในโฟลเดอร์ /uploads/announcements/ ของเว็บเราเอง
const newsImages = n => (Array.isArray(n?.images) ? n.images : [])
  .filter(u => /^\/uploads\/announcements\/img-[\w-]+\.(jpg|png|webp|gif)$/.test(u));

function newsGallery(n) {
  const imgs = newsImages(n);
  if (!imgs.length) return '';
  return `
    <div class="news-imgs ${imgs.length === 1 ? 'one' : imgs.length % 2 ? 'grid lead' : 'grid'}">
      ${imgs.map((u, i) => `
        <a href="${esc(u)}" target="_blank" rel="noopener" class="news-img" aria-label="ดูรูปที่ ${i + 1} ขนาดเต็ม">
          <img src="${esc(u)}" alt="รูปประกอบ ${i + 1} — ${esc(n.title)}" loading="lazy" />
        </a>`).join('')}
    </div>`;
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
  NEWSPOP.loaded = true;
  renderNewsStrip();
  if (!byId('news-popup').hidden) renderNewsPopup();
  maybeOpenNewsPopup();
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

function openPdf(id) {
  closeNewsPopup({ silent: true });
  showPage('doc', id);
}

// หน้าอ่าน PDF ในเว็บ — คืนค่า false ถ้าไม่พบเอกสาร
function renderDocPage(id) {
  const n = newsItems.find(x => Number(x.id) === id);
  const url = n && safePdfUrl(n.pdf_url);
  if (!url) return false;
  const name = n.pdf_name || 'เอกสาร.pdf';

  byId('doc-title').textContent = n.title;
  byId('doc-name').textContent  = name;
  byId('doc-open').href          = url;
  byId('doc-fallback-open').href = url;
  const dl = byId('doc-download');
  dl.href = url;
  dl.setAttribute('download', name);

  // navigator.pdfViewerEnabled = false เช่น Chrome บน Android → แสดงปุ่มเปิดไฟล์แทนกรอบว่าง ๆ
  const canEmbed = navigator.pdfViewerEnabled !== false;
  const frame = byId('doc-frame');
  frame.style.display = canEmbed ? '' : 'none';
  byId('doc-fallback').style.display = canEmbed ? 'none' : '';
  const src = canEmbed ? url + '#view=FitH' : 'about:blank';
  if (frame.getAttribute('src') !== src) frame.src = src;
  return true;
}

// ปิดหน้าอ่านเอกสาร → กลับหน้าหลักแล้วเปิดป๊อปอัปประกาศต่อจากที่อ่านค้างไว้
function closePdf() {
  NEWSPOP.openWhenReady = true;
  showPage('home');
}

// ---------- ป๊อปอัปประกาศบนหน้าหลัก ----------
// เด้งเองเมื่อมีประกาศที่ผู้ใช้ยังไม่เคยเห็น (จำ id ล่าสุดที่เห็นไว้ในเครื่อง) · ปิดแล้วไม่เด้งซ้ำจนกว่าจะมีประกาศใหม่
const NEWSPOP = { loaded: false, openWhenReady: false, returnAfterDrawer: false, seenAtOpen: 0, returnFocus: null };
const NEWS_SEEN_KEY = 'newsSeen';
const newsSeenId = () => Number(localStorage.getItem(NEWS_SEEN_KEY) || 0);
const newestNewsId = () => Math.max(0, ...newsItems.map(n => Number(n.id)));
const isAdminUser = () => !!token && currentUser?.role === 'admin';

function anotherLayerOpen() {
  return !byId('pay-modal').hidden || !byId('paid-modal').hidden || !byId('drawer').hidden ||
    byId('confirm-dialog').style.display === 'flex' || byId('slip-modal').style.display === 'flex';
}

function maybeOpenNewsPopup() {
  if (!NEWSPOP.loaded || currentPage !== 'home' || !byId('news-popup').hidden || !byId('poster-popup').hidden || anotherLayerOpen()) return;
  const unseen = newestNewsId() > newsSeenId();
  if (NEWSPOP.openWhenReady) {
    NEWSPOP.openWhenReady = false;
    if (newsItems.length || isAdminUser()) openNewsPopup();
  } else if (unseen) {
    // มีประกาศที่แนบรูป → เด้งเป็นโปสเตอร์รูปเต็ม ๆ · ไม่มีรูป → กล่องรายการประกาศแบบเดิม
    if (posterSlides().length) openPoster();
    else openNewsPopup();
  }
}

// ---------- ป๊อปอัปโปสเตอร์ (รูปภาพเต็มจอ) ----------
const POSTER = { slides: [], i: 0, timer: null, touchX: null };

// มือถือ: ปัดซ้าย/ขวาเพื่อเปลี่ยนรูป
document.addEventListener('DOMContentLoaded', () => {
  const stage = document.querySelector('#poster-popup .poster-stage');
  stage.addEventListener('touchstart', e => { POSTER.touchX = e.touches[0].clientX; }, { passive: true });
  stage.addEventListener('touchend', e => {
    if (POSTER.touchX == null) return;
    const dx = e.changedTouches[0].clientX - POSTER.touchX;
    POSTER.touchX = null;
    if (Math.abs(dx) > 40) posterGo(dx < 0 ? 1 : -1);
  });
});

// ทุกรูปของทุกประกาศที่แนบรูป เรียงตามลำดับประกาศ (ปักหมุดก่อน แล้วใหม่สุด)
function posterSlides() {
  return newsItems.flatMap(n => newsImages(n).map(url => ({ n, url }))).slice(0, 12);
}

function openPoster() {
  POSTER.slides = posterSlides();
  if (!POSTER.slides.length) return openNewsPopup();
  POSTER.i = 0;
  NEWSPOP.returnFocus = document.activeElement;
  const pop = byId('poster-popup');
  pop.hidden = false;
  pop.classList.toggle('single', POSTER.slides.length === 1);
  document.body.classList.add('no-scroll');
  renderPoster();
  requestAnimationFrame(() => pop.classList.add('open'));
  byId('poster-ok').focus({ preventScroll: true });
  startPosterTimer();
}

function renderPoster() {
  const s = POSTER.slides[POSTER.i];
  if (!s) return;
  const img = byId('poster-img');
  img.src = s.url;
  img.alt = s.n.title;
  byId('poster-caption').textContent = s.n.title;
  byId('poster-dots').innerHTML = POSTER.slides.length > 1 ? POSTER.slides.map((_, k) =>
    `<button type="button" class="poster-dot${k === POSTER.i ? ' on' : ''}" onclick="posterGo(${k - POSTER.i})" aria-label="รูปที่ ${k + 1} จาก ${POSTER.slides.length}"${k === POSTER.i ? ' aria-current="true"' : ''}></button>`).join('') : '';
  byId('poster-edit').hidden = !isAdminUser();
  // โหลดรูปถัดไปไว้ก่อน เลื่อนแล้วขึ้นทันที
  const next = POSTER.slides[(POSTER.i + 1) % POSTER.slides.length];
  if (next) new Image().src = next.url;
}

function posterGo(delta) {
  const len = POSTER.slides.length;
  if (len < 2 || !delta) return;
  POSTER.i = (POSTER.i + delta + len) % len;
  renderPoster();
  startPosterTimer();   // กดเองแล้วเริ่มนับเวลาใหม่
}

// หลายรูป → เลื่อนเองทุก 6 วินาที (หยุดเมื่อเอาเมาส์ไปชี้)
function startPosterTimer() {
  clearInterval(POSTER.timer);
  if (POSTER.slides.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches)
    POSTER.timer = setInterval(() => { if (!byId('poster-popup').matches(':hover')) posterGo(1); }, 6000);
}

function closePoster({ silent = false } = {}) {
  const pop = byId('poster-popup');
  if (pop.hidden) return;
  clearInterval(POSTER.timer);
  pop.classList.remove('open');
  pop.hidden = true;
  document.body.classList.remove('no-scroll');
  localStorage.setItem(NEWS_SEEN_KEY, Math.max(newsSeenId(), newestNewsId()));
  renderNewsStrip();
  if (!silent) NEWSPOP.returnFocus?.focus?.({ preventScroll: true });
}

// "อ่านรายละเอียด" → เปิดกล่องรายการประกาศ (มีข้อความเต็ม + ไฟล์แนบ)
function posterToList() {
  const focus = NEWSPOP.returnFocus;
  const seenBefore = newsSeenId();
  closePoster({ silent: true });
  NEWSPOP.returnFocus = focus;
  openNewsPopup();
  NEWSPOP.seenAtOpen = seenBefore;   // ยังแสดงป้าย "ใหม่" ให้ประกาศที่เพิ่งเห็นในโปสเตอร์
  renderNewsPopup();
}

function posterEdit() {
  const s = POSTER.slides[POSTER.i];
  if (!s || !isAdminUser()) return;
  closePoster({ silent: true });
  newsPopupEdit(Number(s.n.id));
}

function openNewsPopup() {
  const pop = byId('news-popup');
  NEWSPOP.seenAtOpen = newsSeenId();
  if (pop.hidden) NEWSPOP.returnFocus = document.activeElement;
  renderNewsPopup();
  pop.hidden = false;
  document.body.classList.add('no-scroll');
  byId('news-popup').querySelector('.news-modal-body').scrollTop = 0;
  byId('np-ok').focus({ preventScroll: true });
}

// silent = ปิดเพราะไปทำอย่างอื่นต่อ (เปิด PDF / แก้ไข) — ไม่ต้องคืนโฟกัส
function closeNewsPopup({ silent = false } = {}) {
  const pop = byId('news-popup');
  if (pop.hidden) return;
  pop.hidden = true;
  document.body.classList.remove('no-scroll');
  // ปิดแล้ว = เห็นประกาศทั้งหมดที่มีตอนนี้แล้ว
  localStorage.setItem(NEWS_SEEN_KEY, Math.max(newsSeenId(), newestNewsId()));
  renderNewsStrip();
  if (!silent) NEWSPOP.returnFocus?.focus?.({ preventScroll: true });
}

function renderNewsPopup() {
  const admin = isAdminUser();
  byId('np-admin').hidden = !admin;
  byId('np-title').textContent = newsItems.length > 1 ? `ประกาศ ${newsItems.length} เรื่อง` : 'ข่าวประชาสัมพันธ์';
  byId('np-list').innerHTML = newsItems.length ? newsItems.map(n => {
    const id = Number(n.id);
    const fresh = id > NEWSPOP.seenAtOpen || isNew(n);
    return `
    <article class="news-card${n.pinned ? ' pinned' : ''}">
      <div class="news-meta">
        ${n.pinned ? '<span class="news-tag pin">📌 ปักหมุด</span>' : ''}
        ${fresh ? '<span class="news-tag new">ใหม่</span>' : ''}
        <span title="${esc(new Date(n.created_at).toLocaleString('th-TH'))}">${esc(timeAgo(n.created_at))}</span>
      </div>
      <h3>${esc(n.title)}</h3>
      ${n.body ? `<p class="news-body">${esc(n.body)}</p>` : ''}
      ${newsGallery(n)}
      ${pdfButton(n)}
      ${admin ? `
        <div class="np-item-admin">
          <label class="np-pin">
            <span class="switch small"><input type="checkbox" ${n.pinned ? 'checked' : ''} onchange="toggleNewsPin(${id}, this)" aria-label="ปักหมุด ${esc(n.title)}" /><span class="slider" aria-hidden="true"></span></span>
            ปักหมุด
          </label>
          <button type="button" class="btn-ghost btn-sm" onclick="newsPopupEdit(${id})">แก้ไข</button>
          <button type="button" class="btn-ghost btn-sm danger-text" onclick="adminDeleteNews(${id})">ลบ</button>
        </div>` : ''}
    </article>`;
  }).join('')
    : emptyState('📭', 'ยังไม่มีประกาศ', admin ? 'กด "+ เพิ่มประกาศ" เพื่อแจ้งข่าวถึงลูกค้า' : 'แวะมาดูใหม่นะ');
}

// แอดมินแก้ไขจากป๊อปอัป: ปิดป๊อปอัปไว้ชั่วคราว เปิดแผงแก้ไข แล้วกลับมาที่ป๊อปอัปเมื่อแก้เสร็จ/ปิดแผง
function newsPopupEdit(id) {
  if (!isAdminUser()) return;
  NEWSPOP.returnAfterDrawer = true;
  closeNewsPopup({ silent: true });
  openNewsDrawer(id);
}

// แถบประกาศบนหน้าหลัก — กดเปิดป๊อปอัปได้ทุกเมื่อ (มีจุดบอกถ้ามีประกาศที่ยังไม่ได้ดู)
function renderNewsStrip() {
  const el = byId('news-strip');
  const top = newsItems[0];
  if (!top) {
    el.innerHTML = isAdminUser() ? `
      <button type="button" class="news-strip empty" onclick="newsPopupEdit(null)">
        <span class="news-strip-icon" aria-hidden="true">📢</span>
        <span class="news-strip-text"><b>ยังไม่มีประกาศ</b><span>ลูกค้าจะเห็นประกาศเป็นป๊อปอัปเมื่อเปิดหน้านี้</span></span>
        <span class="news-strip-cta">+ เพิ่มประกาศ</span>
      </button>` : '';
    return;
  }
  const unseen = newestNewsId() > newsSeenId();
  el.innerHTML = `
    <button type="button" class="news-strip" onclick="openNewsPopup()" aria-haspopup="dialog">
      <span class="news-strip-icon" aria-hidden="true">📢</span>
      <span class="news-strip-text">
        <b>${esc(top.title)}</b>
        <span>${esc(timeAgo(top.created_at))}${newsImages(top).length ? ` · มีรูป ${newsImages(top).length} รูป` : top.pdf_url ? ' · มีเอกสารแนบ' : ''}${newsItems.length > 1 ? ` · ประกาศทั้งหมด ${newsItems.length} เรื่อง` : ''}</span>
      </span>
      ${unseen ? '<span class="news-tag new">ใหม่</span>' : ''}
      <span class="news-strip-cta">${isAdminUser() ? 'ดู / แก้ไข ›' : 'อ่านต่อ ›'}</span>
    </button>`;
}

// ==================== AUTH ====================
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function setupAuthForms() {
  byId('login-form').addEventListener('submit', doLogin);
  byId('reg-form').addEventListener('submit', doRegister);
  byId('cp-form').addEventListener('submit', doChangePassword);
  byId('fp-form').addEventListener('submit', doForgotPassword);
  byId('rp-form').addEventListener('submit', doResetPassword);
  byId('fp-again').addEventListener('click', () => { showForgotStep('ask'); byId('fp-email').focus(); });

  // แก้ช่องที่ผิดแล้ว → ลบข้อความ error ของช่องนั้นทันที
  for (const id of ['login-form', 'reg-form', 'cp-form', 'fp-form', 'rp-form']) {
    byId(id).addEventListener('input', e => {
      if (e.target.getAttribute('aria-invalid')) {
        e.target.removeAttribute('aria-invalid');
        const err = byId(e.target.id + '-err');
        if (err) err.textContent = '';
      }
    });
  }

  // ปุ่ม แสดง/ซ่อน รหัสผ่าน
  document.addEventListener('click', e => {
    const btn = e.target.closest('.pw-toggle');
    if (!btn) return;
    const input = btn.parentElement.querySelector('input');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'ซ่อน' : 'แสดง';
    btn.setAttribute('aria-pressed', show);
    btn.setAttribute('aria-label', show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน');
  });
}

function clearFormErrors(form) {
  form.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  form.querySelectorAll('.form-error-inline').forEach(el => { el.textContent = ''; });
  form.querySelectorAll('.form-alert').forEach(el => { el.hidden = true; el.textContent = ''; });
}

function formAlert(id, msg) {
  const el = byId(id);
  el.textContent = msg;
  el.hidden = !msg;
}

// ตรวจหลายช่องพร้อมกัน แสดง error ทุกช่องที่ผิด แล้วโฟกัสช่องแรกที่ผิด
function checkFields(rules) {
  let first = null;
  for (const [id, msg] of rules) {
    if (!msg) continue;
    byId(id).setAttribute('aria-invalid', 'true');
    byId(id + '-err').textContent = msg;
    first ??= id;
  }
  if (first) byId(first).focus();
  return !first;
}

async function submitForm(form, busyText, fn) {
  const btn = form.querySelector('button[type=submit]');
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = busyText;
  try { await fn(); }
  finally { btn.disabled = false; btn.textContent = old; }
}

async function signIn(newToken, welcome) {
  token = newToken;
  localStorage.setItem('token', token);
  currentUser = await api('GET', '/api/auth/me');
  localStorage.setItem('user', JSON.stringify(currentUser));
  updateNavbar();
  loadMyBookings();
  toast(welcome.replace('{name}', currentUser.name));
  startNotifications();
  const dest = afterLogin && afterLogin !== 'login' ? afterLogin : 'home';
  afterLogin = null;
  loginMsg = '';
  showPage(dest === 'admin' && currentUser.role !== 'admin' ? 'home' : dest);
  if (dest === 'home' && BOOK.time) setTimeout(() => byId('btn-book').focus({ preventScroll: true }), 50);
}

async function doLogin(e) {
  e.preventDefault();
  const form = byId('login-form');
  clearFormErrors(form);
  const email = byId('login-email').value.trim();
  const password = byId('login-password').value;
  if (!checkFields([
    ['login-email', !email ? 'กรุณากรอกอีเมล' : !EMAIL_RE.test(email) ? 'รูปแบบอีเมลไม่ถูกต้อง เช่น name@gmail.com' : ''],
    ['login-password', !password ? 'กรุณากรอกรหัสผ่าน' : '']
  ])) return;

  await submitForm(form, 'กำลังเข้าสู่ระบบ…', async () => {
    try {
      const data = await api('POST', '/api/auth/login', { email, password });
      byId('login-password').value = '';
      await signIn(data.token, 'ยินดีต้อนรับ {name}');
    } catch (err) {
      formAlert('login-error', err.message);
      byId('login-password').select();
    }
  });
}

async function doRegister(e) {
  e.preventDefault();
  const form = byId('reg-form');
  clearFormErrors(form);
  const name     = byId('reg-name').value.trim();
  const email    = byId('reg-email').value.trim();
  const phone    = byId('reg-phone').value.trim();
  const password = byId('reg-password').value;
  if (!checkFields([
    ['reg-name', !name ? 'กรุณากรอกชื่อ' : ''],
    ['reg-email', !email ? 'กรุณากรอกอีเมล' : !EMAIL_RE.test(email) ? 'รูปแบบอีเมลไม่ถูกต้อง เช่น name@gmail.com' : ''],
    ['reg-phone', phone && !/^[0-9+\-\s]{9,20}$/.test(phone) ? 'เบอร์โทรควรเป็นตัวเลข 9–10 หลัก เช่น 0812345678' : ''],
    ['reg-password', password.length < 6 ? 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร' : '']
  ])) return;

  await submitForm(form, 'กำลังสมัคร…', async () => {
    try {
      const data = await api('POST', '/api/auth/register', { name, email, phone, password });
      form.reset();
      await signIn(data.token, 'สมัครสมาชิกสำเร็จ ยินดีต้อนรับ {name}');
    } catch (err) {
      if (err.status === 409) checkFields([['reg-email', 'อีเมลนี้มีบัญชีอยู่แล้ว — ลองเข้าสู่ระบบแทน']]);
      else formAlert('reg-error', err.message);
    }
  });
}

async function doChangePassword(e) {
  e.preventDefault();
  const form = byId('cp-form');
  clearFormErrors(form);
  const email        = byId('cp-email').value.trim();
  const old_password = byId('cp-old').value;
  const new_password = byId('cp-new').value;
  const confirmPw    = byId('cp-confirm').value;
  if (!checkFields([
    ['cp-email', !email ? 'กรุณากรอกอีเมล' : !EMAIL_RE.test(email) ? 'รูปแบบอีเมลไม่ถูกต้อง' : ''],
    ['cp-old', !old_password ? 'กรุณากรอกรหัสผ่านเดิม' : ''],
    ['cp-new', new_password.length < 6 ? 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร'
      : new_password === old_password ? 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม' : ''],
    ['cp-confirm', confirmPw !== new_password ? 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน' : '']
  ])) return;

  await submitForm(form, 'กำลังบันทึก…', async () => {
    try {
      await api('POST', '/api/auth/change-password', { email, old_password, new_password });
      ['cp-old', 'cp-new', 'cp-confirm'].forEach(id => { byId(id).value = ''; });
      if (token) {
        toast('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว ครั้งหน้าใช้รหัสใหม่เข้าสู่ระบบ');
        showPage('home');
      } else {
        toast('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว เข้าสู่ระบบด้วยรหัสใหม่ได้เลย');
        byId('login-email').value = email;
        byId('login-password').value = '';
        showPage('login');
      }
    } catch (err) {
      formAlert('cp-error', err.message);
    }
  });
}

// ==================== ลืมรหัสผ่าน / ตั้งรหัสผ่านใหม่จากลิงก์ในอีเมล ====================
function showForgotStep(step) {
  byId('fp-ask').hidden  = step !== 'ask';
  byId('fp-sent').hidden = step !== 'sent';
}

function openForgotPage() {
  clearFormErrors(byId('fp-form'));
  showForgotStep('ask');
  const email = byId('login-email').value.trim() || currentUser?.email || '';
  if (email && !byId('fp-email').value) byId('fp-email').value = email;
  applyForgotMailState();
  focusFirst('fp-form');
}

// ยังไม่ได้ตั้งค่า SMTP → ส่งอีเมลไม่ได้ บอกให้ติดต่อร้านแทน (เรียกซ้ำหลังโหลด /api/config เสร็จ)
function applyForgotMailState() {
  const noMail = CFG.email_enabled === false;
  byId('fp-ask').querySelector('button[type=submit]').disabled = noMail;
  if (noMail) formAlert('fp-error', 'ตอนนี้ร้านยังไม่เปิดระบบส่งอีเมล กรุณาติดต่อร้านเพื่อให้ผู้ดูแลตั้งรหัสผ่านใหม่ให้');
}

async function doForgotPassword(e) {
  e.preventDefault();
  const form = byId('fp-form');
  clearFormErrors(form);
  const email = byId('fp-email').value.trim();
  if (!checkFields([
    ['fp-email', !email ? 'กรุณากรอกอีเมล' : !EMAIL_RE.test(email) ? 'รูปแบบอีเมลไม่ถูกต้อง เช่น name@gmail.com' : '']
  ])) return;

  await submitForm(form, 'กำลังส่ง…', async () => {
    try {
      await api('POST', '/api/auth/forgot-password', { email });
      byId('fp-sent-email').textContent = email;
      showForgotStep('sent');
      byId('fp-again').focus({ preventScroll: true });
    } catch (err) {
      formAlert('fp-error', err.message);
    }
  });
}

let resetToken = '';
async function openResetPage(tokenArg) {
  resetToken = tokenArg || '';
  const form = byId('rp-form');
  clearFormErrors(form);
  ['rp-new', 'rp-confirm'].forEach(id => { byId(id).value = ''; });
  byId('rp-loading').hidden = false;
  byId('rp-fields').hidden = true;
  byId('rp-bad').hidden = true;
  const bad = msg => {
    byId('rp-loading').hidden = true;
    byId('rp-bad-msg').textContent = msg || 'ลิงก์นี้หมดอายุหรือถูกใช้ไปแล้ว กรุณาขอลิงก์ใหม่';
    byId('rp-bad').hidden = false;
  };
  if (!/^[a-f0-9]{64}$/.test(resetToken)) return bad('ลิงก์ไม่ถูกต้อง กรุณาเปิดลิงก์จากอีเมลอีกครั้ง หรือขอลิงก์ใหม่');
  try {
    const data = await api('GET', '/api/auth/reset-password/' + resetToken);
    if (currentPage !== 'reset-password') return;
    byId('rp-email').textContent = data.email;
    byId('rp-loading').hidden = true;
    byId('rp-fields').hidden = false;
    focusFirst('rp-form');
  } catch (err) {
    bad(err.status === 410 ? err.message : 'ตรวจสอบลิงก์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
  }
}

async function doResetPassword(e) {
  e.preventDefault();
  if (byId('rp-fields').hidden) return;
  const form = byId('rp-form');
  clearFormErrors(form);
  const new_password = byId('rp-new').value;
  const confirmPw    = byId('rp-confirm').value;
  if (!checkFields([
    ['rp-new', new_password.length < 6 ? 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' : ''],
    ['rp-confirm', confirmPw !== new_password ? 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน' : '']
  ])) return;

  await submitForm(form, 'กำลังบันทึก…', async () => {
    try {
      const data = await api('POST', '/api/auth/reset-password', { token: resetToken, new_password });
      ['rp-new', 'rp-confirm'].forEach(id => { byId(id).value = ''; });
      resetToken = '';
      // ถ้าล็อกอินบัญชีอื่นค้างอยู่ ออกก่อน จะได้เข้าด้วยบัญชีที่เพิ่งตั้งรหัส
      if (token && currentUser?.email !== data.email) logout({ quiet: true });
      if (token) {
        toast('ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว');
        replaceHash('home');
      } else {
        toast('ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว เข้าสู่ระบบด้วยรหัสใหม่ได้เลย');
        byId('login-email').value = data.email;
        byId('login-password').value = '';
        replaceHash('login');
      }
    } catch (err) {
      if (err.status === 410) {
        byId('rp-fields').hidden = true;
        byId('rp-bad-msg').textContent = err.message;
        byId('rp-bad').hidden = false;
      } else formAlert('rp-error', err.message);
    }
  });
}

function logout({ quiet = false } = {}) {
  token = null;
  currentUser = null;
  myBookings = [];
  HIST.filter = null;
  stopNotifications();
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  updateNavbar();
  if (quiet) return;
  toast('ออกจากระบบแล้ว', 'info');
  if (NEED_LOGIN[currentPage]) showPage('home');
}

// token หมดอายุ (อายุ 7 วัน) หรือใช้ไม่ได้แล้ว → ออกจากระบบให้เอง แล้วพาไปหน้าเข้าสู่ระบบ
function sessionExpired() {
  const here = currentPage;
  logout({ quiet: true });
  needLogin(AUTH_PAGES.includes(here) ? 'home' : here, 'หมดเวลาการเข้าสู่ระบบแล้ว กรุณาเข้าสู่ระบบอีกครั้ง');
}

// ดักทุกคำขอที่แนบ token ไป: ถ้าเซิร์ฟเวอร์ตอบ 401 แปลว่า token ใช้ไม่ได้แล้ว
// เช็กว่าเป็น token ปัจจุบัน — คำขอเก่าที่ค้างอยู่ตอน login ใหม่จะได้ไม่เตะผู้ใช้ออก
const rawFetch = window.fetch.bind(window);
window.fetch = async (url, opts = {}) => {
  const res = await rawFetch(url, opts);
  if (res.status === 401 && token && opts.headers?.Authorization === 'Bearer ' + token) sessionExpired();
  return res;
};

// ==================== จองห้อง ====================
const ROOM_COLORS = ['green', 'purple', 'amber', 'coral'];
const ROOM_EMOJIS = ['🎸', '🎹', '🥁', '🎤'];

function renderDateStrip() {
  const today = localDateStr();
  const closedToday = new Date().getHours() >= CLOSE_HOUR - 1;
  byId('date-strip').innerHTML = Array.from({ length: 7 }, (_, i) => {
    const d = addDaysStr(today, i);
    const dt = new Date(d + 'T00:00:00');
    const top = i === 0 ? 'วันนี้' : i === 1 ? 'พรุ่งนี้' : dt.toLocaleDateString('th-TH', { weekday: 'short' });
    const off = i === 0 && closedToday;
    const on = d === BOOK.date;
    return `
      <button type="button" class="date-chip${on ? ' active' : ''}" data-date="${d}" aria-pressed="${on}"
              ${off ? 'disabled title="วันนี้ปิดรับจองแล้ว"' : ''}
              aria-label="${esc(dt.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long' }))}${off ? ' (ปิดรับจองแล้ว)' : ''}">
        <span>${top}</span><b>${dt.getDate()}</b><span>${dt.toLocaleDateString('th-TH', { month: 'short' })}</span>
      </button>`;
  }).join('');
}

function setBookDate(d) {
  if (d < localDateStr()) d = localDateStr();
  BOOK.date = d;
  BOOK.time = null;
  byId('searchDate').value = d;
  renderDateStrip();
  loadAvailability();
}

function setBookDur(n) {
  BOOK.dur = n;
  // เวลาที่เลือกไว้ยังจองต่อเนื่องได้ครบไหม — ไม่ได้ก็ล้างทิ้ง
  const a = BOOK.avail[BOOK.roomId];
  if (BOOK.time && !(a && canStartAt(BOOK.time, n, a.taken, BOOK.date))) BOOK.time = null;
  renderRooms();
  renderTimeSlots();
  renderCheckout();
}

function goNextDay() { setBookDate(addDaysStr(BOOK.date, 1)); }

async function loadRooms() {
  const grid = byId('rooms-grid');
  if (!roomsList.length) grid.innerHTML = '<p class="loading">กำลังโหลดห้อง…</p>';
  try {
    const res = await fetch(API + '/api/rooms');
    if (!res.ok) throw new Error();
    roomsList = await res.json();
    roomsById = Object.fromEntries(roomsList.map(r => [r.id, r]));
    if (BOOK.roomId && roomsById[BOOK.roomId]?.status !== 'available') { BOOK.roomId = null; BOOK.time = null; }
    await loadAvailability();
  } catch {
    grid.innerHTML = `<div class="inline-error">โหลดรายชื่อห้องไม่ได้ <button class="btn-ghost btn-sm" onclick="loadRooms()">ลองใหม่</button></div>`;
  }
}

// เช็กเวลาว่างของทุกห้องในวันที่เลือก → การ์ดห้องบอกได้เลยว่าว่างกี่ช่วง ไม่ต้องกดเข้าไปดูทีละห้อง
async function loadAvailability({ quiet = false } = {}) {
  const seq = ++BOOK.seq;
  const date = BOOK.date;
  if (!quiet) { BOOK.avail = {}; BOOK.loading = true; renderRooms(); renderTimeSlots(); }
  const open = roomsList.filter(r => r.status === 'available');
  const results = await Promise.all(open.map(r =>
    fetch(API + `/api/rooms/${encodeURIComponent(r.id)}/availability?date=${encodeURIComponent(date)}`)
      .then(res => (res.ok ? res.json() : null)).catch(() => null)
  ));
  if (seq !== BOOK.seq) return;  // ผู้ใช้เปลี่ยนวันไปแล้ว ทิ้งผลเก่า
  BOOK.loading = false;
  BOOK.avail = {};
  open.forEach((r, i) => { if (results[i]) BOOK.avail[r.id] = results[i]; });
  const a = BOOK.avail[BOOK.roomId];
  if (BOOK.time && !(a && canStartAt(BOOK.time, BOOK.dur, a.taken, BOOK.date))) {
    BOOK.time = null;
    if (quiet) toast('เวลาที่เลือกไว้ไม่ว่างแล้ว กรุณาเลือกใหม่', 'info');
  }
  renderRooms();
  renderTimeSlots();
  renderCheckout();
  if (BOOK.scrollToTime && BOOK.roomId) { BOOK.scrollToTime = false; smoothScroll(byId('time-section')); }
}

// เวลาเริ่มที่เลือกได้ = ทุกชั่วโมงที่จองต่อเนื่องได้ครบตามระยะเวลา ไม่เกินเวลาปิด และยังไม่ผ่านไป
function canStartAt(slot, dur, taken, date) {
  return !slotBlockReason(slot, dur, taken, date);
}

function slotBlockReason(slot, dur, taken, date) {
  const h = Number(slot.slice(0, 2));
  if (date === localDateStr() && h <= new Date().getHours()) return 'เลยเวลาแล้ว';
  for (let i = 0; i < dur; i++) {
    if (taken.includes(hh(h + i))) return i === 0 ? 'มีคนจองแล้ว' : `ช่วง ${hh(h + i)} มีคนจองแล้ว`;
  }
  if (h + dur > CLOSE_HOUR) return `เกินเวลาปิด ${hh(CLOSE_HOUR)} น.`;
  return '';
}

const freeStarts = a => a.slots.filter(t => canStartAt(t, BOOK.dur, a.taken, BOOK.date)).length;

function renderRooms() {
  const grid = byId('rooms-grid');
  if (!roomsList.length) return;
  const isToday = BOOK.date === localDateStr();
  byId('rooms-date-label').textContent = fmtDate(BOOK.date) + ` · ${BOOK.dur} ชม.`;
  grid.innerHTML = roomsList.map((r, i) => {
    const id = Number(r.id);
    const open = r.status === 'available';
    const a = BOOK.avail[r.id];
    const n = open && a ? freeStarts(a) : null;
    const sel = BOOK.roomId === r.id;
    const [cls, label] = !open ? ['badge-busy', 'ปิดปรับปรุง']
      : !a ? (BOOK.loading ? ['badge-wait', 'กำลังเช็ก…'] : ['badge-wait', 'เช็กไม่ได้'])
      : n === 0 ? ['badge-busy', isToday ? 'วันนี้เต็มแล้ว' : 'เต็มแล้ว']
      : ['badge-available', `ว่าง ${n} รอบ`];
    return `
      <button type="button" role="radio" aria-checked="${sel}" class="room-card${sel ? ' selected' : ''}${!open || n === 0 ? ' unavailable' : ''}"
              ${open ? `onclick="selectRoom(${id})"` : 'disabled'}>
        <span class="room-emoji ${ROOM_COLORS[i % ROOM_COLORS.length]}" aria-hidden="true">
          ${ROOM_EMOJIS[i % ROOM_EMOJIS.length]}
        </span>
        <span class="room-badge ${cls}">${label}</span>
        <span class="room-body">
          <b class="room-name">${esc(r.name)}</b>
          <span class="room-meta">${esc(r.capacity || '')}${r.capacity && r.equipment ? ' · ' : ''}${esc(r.equipment || '')}</span>
          <span class="room-price">฿${parseFloat(r.price).toLocaleString()} <small>/ ชม.</small></span>
        </span>
        ${sel ? '<span class="room-check" aria-hidden="true">✓</span>' : ''}
      </button>`;
  }).join('');
  byId('step2-num').classList.toggle('done', !!BOOK.roomId);
}

function selectRoom(id) {
  const room = roomsById[id];
  if (!room || room.status !== 'available') return;
  const changed = BOOK.roomId !== room.id;
  BOOK.roomId = room.id;
  if (changed) BOOK.time = null;
  renderRooms();
  renderTimeSlots();
  renderCheckout();
  if (changed) smoothScroll(byId('time-section'));
}

const SLOT_GROUPS = [['ช่วงเช้า', 0, 12], ['ช่วงบ่าย', 12, 17], ['ช่วงเย็น', 17, 24]];

function renderTimeSlots() {
  const body = byId('time-body');
  const room = roomsById[BOOK.roomId];
  byId('step3-num').classList.toggle('done', !!BOOK.time);
  if (!room) {
    byId('selected-room-label').textContent = '';
    body.innerHTML = '<p class="step-placeholder">เลือกห้องด้านบนก่อน แล้วช่วงเวลาที่ว่างจะแสดงที่นี่</p>';
    return;
  }
  byId('selected-room-label').textContent = `${room.name} · ${fmtDate(BOOK.date)}`;
  const a = BOOK.avail[room.id];
  if (!a) {
    body.innerHTML = BOOK.loading
      ? '<p class="loading">กำลังโหลดเวลาว่าง…</p>'
      : '<div class="inline-error">โหลดเวลาว่างไม่ได้ <button class="btn-ghost btn-sm" onclick="loadAvailability()">ลองใหม่</button></div>';
    return;
  }

  const dur = BOOK.dur;
  const isToday = BOOK.date === localDateStr();
  let notice = '';
  if (!freeStarts(a)) {
    const closedToday = isToday && new Date().getHours() >= CLOSE_HOUR - dur;
    const reason = closedToday
      ? `วันนี้ปิดรับจองแล้ว (ร้านปิด ${hh(CLOSE_HOUR)} น.)`
      : `${isToday ? 'วันนี้' : 'วันที่เลือก'}ไม่มีช่วงว่างต่อกัน ${dur} ชั่วโมงแล้ว${dur > 1 ? ' — ลองลดระยะเวลา หรือ' : ''}`;
    notice = `<div class="slot-notice">${reason} <button type="button" data-next-day>ดูวันถัดไป →</button></div>`;
  }

  const groups = SLOT_GROUPS.map(([label, from, to]) => {
    const slots = a.slots.filter(t => { const h = Number(t.slice(0, 2)); return h >= from && h < to; });
    if (!slots.length) return '';
    return `
      <div class="slot-group">
        <h3 class="slot-group-title">${label}</h3>
        <div class="time-grid">
          ${slots.map(t => {
            const why = slotBlockReason(t, dur, a.taken, BOOK.date);
            const end = hh(Number(t.slice(0, 2)) + dur);
            const sel = t === BOOK.time;
            return `
              <button type="button" class="time-slot${sel ? ' selected-time' : ''}" data-t="${esc(t)}" aria-pressed="${sel}"
                      ${why ? `disabled title="${esc(why)}"` : ''}
                      aria-label="${esc(t)} ถึง ${end} น.${why ? ' — ' + esc(why) : ''}">
                <b>${esc(t)}</b><span>${why ? esc(why.length > 12 ? 'ไม่ว่าง' : why) : `ถึง ${end}`}</span>
              </button>`;
          }).join('')}
        </div>
      </div>`;
  }).join('');

  body.innerHTML = notice + `
    <div class="slot-legend" aria-hidden="true">
      <span><i class="lg free"></i>ว่าง</span><span><i class="lg sel"></i>ที่เลือก</span><span><i class="lg taken"></i>ไม่ว่าง</span>
    </div>` + groups;
}

function selectTime(t) {
  BOOK.time = t;
  renderTimeSlots();
  renderCheckout();
  byId('time-body').querySelector(`[data-t="${CSS.escape(t)}"]`)?.focus({ preventScroll: true });
}

function bookingWhen(date, start, dur) {
  const end = hh(Number(String(start).slice(0, 2)) + Number(dur));
  return `${fmtDate(date)} · ${String(start).slice(0, 5)}–${end} น. (${dur} ชม.)`;
}

function renderCheckout() {
  const bar = byId('checkout-bar');
  const room = roomsById[BOOK.roomId];
  const ready = !!(room && BOOK.time);
  bar.hidden = !ready;
  document.body.classList.toggle('has-checkout', ready);
  if (!ready) return;
  byId('sum-room').textContent = room.name;
  byId('sum-when').textContent = bookingWhen(BOOK.date, BOOK.time, BOOK.dur);
  byId('sum-total').textContent = baht(parseFloat(room.price) * BOOK.dur);
  byId('btn-book').textContent = token ? 'จองเลย' : 'เข้าสู่ระบบเพื่อจอง';
}

async function submitBooking() {
  const room = roomsById[BOOK.roomId];
  if (!room || !BOOK.time) return;
  if (!token) {
    needLogin('home', 'เข้าสู่ระบบก่อนยืนยันการจอง — ห้องและเวลาที่เลือกไว้จะยังอยู่');
    return;
  }
  const btn = byId('btn-book');
  const { date, time, dur } = BOOK;
  await runAction(btn, 'กำลังจอง…', async () => {
    let data;
    try {
      data = await api('POST', '/api/bookings', { room_id: room.id, booking_date: date, start_time: time, duration_hrs: dur });
    } catch (e) {
      if (e.status === 409 || e.status === 400) {
        toast(e.message, 'error');
        BOOK.time = null;
        loadAvailability();
        return;
      }
      throw e;
    }
    BOOK.time = null;
    renderCheckout();
    loadAvailability({ quiet: true });
    loadMyBookings();
    openPayModal({
      id: data.booking_id, code: data.confirm_code, price: data.total_price,
      createdAt: Date.now(), when: `${room.name} · ${bookingWhen(date, time, dur)}`, fresh: true
    });
  });
}

// ==================== ชำระเงิน / แนบสลิป ====================
const PAY = { id: null, code: '', price: null, deadline: 0, hasSlip: false, file: null, url: null, timer: null, fresh: false };
const SLIP_MIME = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

function openPayModal({ id, code, price, createdAt, when = '', fresh = false, hasSlip = false }) {
  Object.assign(PAY, { id, code, price, fresh, hasSlip, deadline: new Date(createdAt).getTime() + CFG.slip_deadline_minutes * 60000 });
  byId('pay-kicker').textContent = fresh ? 'จองสำเร็จ · เหลือขั้นตอนสุดท้าย' : hasSlip ? 'ส่งสลิปใหม่' : 'แนบสลิปการโอนเงิน';
  byId('pay-title').textContent = hasSlip ? 'เปลี่ยนรูปสลิป' : 'โอนเงินแล้วแนบสลิป';
  byId('pay-code').textContent = code;
  byId('pay-amount').textContent = price != null ? baht(price) : '—';
  byId('pay-when').textContent = when;
  byId('pay-when-row').hidden = !when;
  renderPayInfo();
  resetSlipPicker();
  clearInterval(PAY.timer);
  tickDeadline();
  if (!hasSlip) PAY.timer = setInterval(tickDeadline, 1000);
  byId('pay-modal').hidden = false;
  document.body.classList.add('no-scroll');
  byId('slip-file').focus({ preventScroll: true });
}

function tickDeadline() {
  const el = byId('pay-deadline');
  if (PAY.hasSlip) {
    el.className = 'pay-deadline ok';
    el.textContent = 'ส่งสลิปแล้ว ระหว่างรอร้านตรวจ ส่งรูปใหม่แทนใบเดิมได้';
    return;
  }
  const left = PAY.deadline - Date.now();
  if (left <= 0) {
    clearInterval(PAY.timer);
    el.className = 'pay-deadline late';
    el.textContent = 'หมดเวลาแนบสลิปแล้ว ระบบจะยกเลิกการจองนี้อัตโนมัติ — กรุณาจองใหม่';
    byId('slip-btn').disabled = true;
    return;
  }
  const m = Math.floor(left / 60000), s = Math.floor(left / 1000) % 60;
  el.className = 'pay-deadline' + (left < 5 * 60000 ? ' late' : '');
  el.innerHTML = `⏳ แนบสลิปภายใน <b>${fmtClock(PAY.deadline)} น.</b> <span class="mono">(เหลือ ${m}:${String(s).padStart(2, '0')})</span>`;
}

function renderPayInfo() {
  const p = CFG.payment || {};
  const rows = [
    p.bank && ['ธนาคาร', esc(p.bank)],
    p.account_no && ['เลขบัญชี', `<b class="mono">${esc(p.account_no)}</b> <button type="button" class="link-btn inline" data-copy="${esc(p.account_no)}">คัดลอก</button>`],
    p.account_name && ['ชื่อบัญชี', esc(p.account_name)],
    p.promptpay && ['พร้อมเพย์', `<b class="mono">${esc(p.promptpay)}</b> <button type="button" class="link-btn inline" data-copy="${esc(p.promptpay)}">คัดลอก</button>`]
  ].filter(Boolean);
  const box = byId('pay-info');
  box.hidden = !rows.length;
  box.innerHTML = rows.length ? `<b class="pay-info-title">โอนเงินเข้าบัญชีร้าน</b><dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : '';
}

function setupSlipPicker() {
  const input = byId('slip-file'), drop = byId('slip-drop');
  input.addEventListener('change', () => setSlipFile(input.files[0]));
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', e => setSlipFile(e.dataTransfer.files[0]));
  byId('slip-preview').addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('label[for=slip-file]')) { e.preventDefault(); input.click(); }
  });
  byId('pay-copy').addEventListener('click', () => copyToClipboard(PAY.code, 'คัดลอกรหัสการจองแล้ว'));
  byId('pay-info').addEventListener('click', e => {
    const b = e.target.closest('[data-copy]');
    if (b) copyToClipboard(b.dataset.copy, 'คัดลอกแล้ว');
  });
  byId('pay-modal').addEventListener('click', e => { if (e.target.id === 'pay-modal') closePayModal(); });
}

async function copyToClipboard(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { toast('คัดลอกไม่ได้ กรุณาจดไว้: ' + text, 'info'); }
}

function resetSlipPicker() {
  if (PAY.url) URL.revokeObjectURL(PAY.url);
  PAY.file = null; PAY.url = null;
  byId('slip-file').value = '';
  byId('slip-drop').hidden = false;
  byId('slip-preview').hidden = true;
  byId('slip-msg').textContent = '';
  byId('slip-btn').disabled = true;
  byId('slip-btn').textContent = 'ส่งสลิป';
}

function setSlipFile(file) {
  const msg = byId('slip-msg');
  msg.textContent = '';
  if (!file) return;
  if (!SLIP_MIME[file.type]) { msg.textContent = 'รองรับเฉพาะรูปภาพ JPG, PNG หรือ WEBP'; return; }
  if (file.size > 5 * 1024 * 1024) { msg.textContent = 'ไฟล์ใหญ่เกิน 5MB — ลองแคปหน้าจอสลิปใหม่ หรือย่อรูปก่อน'; return; }
  if (PAY.url) URL.revokeObjectURL(PAY.url);
  PAY.file = file;
  PAY.url = URL.createObjectURL(file);
  byId('slip-preview-img').src = PAY.url;
  byId('slip-preview-name').textContent = file.name;
  byId('slip-preview-size').textContent = Math.max(1, Math.round(file.size / 1024)).toLocaleString('th-TH') + ' KB';
  byId('slip-drop').hidden = true;
  byId('slip-preview').hidden = false;
  byId('slip-btn').disabled = !PAY.hasSlip && PAY.deadline <= Date.now();
  byId('slip-btn').focus();
}

async function uploadSlip() {
  if (!PAY.file) { byId('slip-msg').textContent = 'กรุณาเลือกรูปสลิปก่อน'; return; }
  const form = new FormData();
  // ตั้งชื่อไฟล์ตามชนิดจริง — รูปจากมือถือบางรุ่นมีนามสกุลแปลก ๆ (.jfif, .heic) ที่เซิร์ฟเวอร์ไม่รับ
  form.append('slip', PAY.file, 'slip' + SLIP_MIME[PAY.file.type]);
  const btn = byId('slip-btn');
  btn.disabled = true;
  btn.textContent = 'กำลังส่ง…';
  try {
    await api('POST', `/api/bookings/${encodeURIComponent(PAY.id)}/slip`, form);
    closePayModal({ silent: true });
    if (PAY.hasSlip) { toast('เปลี่ยนสลิปเรียบร้อยแล้ว'); loadHistory(); }
    else showPaidSuccess();
    loadMyBookings();
  } catch (e) {
    byId('slip-msg').textContent = e.message;
    btn.disabled = false;
    btn.textContent = 'ส่งสลิปอีกครั้ง';
  }
}

function closePayModal({ silent = false } = {}) {
  const m = byId('pay-modal');
  if (m.hidden) return;
  m.hidden = true;
  document.body.classList.remove('no-scroll');
  clearInterval(PAY.timer);
  if (PAY.url) { URL.revokeObjectURL(PAY.url); PAY.url = null; }
  if (!silent && !PAY.hasSlip && PAY.deadline > Date.now())
    toast(`อย่าลืมแนบสลิปภายใน ${fmtClock(PAY.deadline)} น. ที่เมนู "การจองของฉัน"`, 'info');
  if (currentPage === 'history') loadHistory();
}

// หน้า "ส่งสลิปสำเร็จ" → นับถอยหลังแล้วพาไปหน้าการจองของฉันให้เอง
const PAID_REDIRECT_SECONDS = 4;
let paidTimer = null;

function showPaidSuccess() {
  byId('paid-code').textContent = PAY.code;
  const hasAmount = PAY.price != null;
  byId('paid-amount-row').style.display = hasAmount ? '' : 'none';
  if (hasAmount) byId('paid-amount').textContent = baht(PAY.price);

  const bar = byId('paid-bar');
  bar.style.transition = 'none';
  bar.style.width = '0%';
  byId('paid-modal').hidden = false;
  void bar.offsetWidth;  // ให้เบราว์เซอร์รีเซ็ตแถบก่อนเริ่มวิ่งใหม่
  bar.style.transition = `width ${PAID_REDIRECT_SECONDS}s linear`;
  bar.style.width = '100%';
  byId('paid-modal').querySelector('.btn-primary').focus();

  let left = PAID_REDIRECT_SECONDS;
  const countdown = byId('paid-countdown');
  countdown.textContent = `กำลังพาไปที่ "การจองของฉัน" ใน ${left} วินาที…`;
  clearInterval(paidTimer);
  paidTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) return goToHistory();
    countdown.textContent = `กำลังพาไปที่ "การจองของฉัน" ใน ${left} วินาที…`;
  }, 1000);
}

function goToHistory() {
  clearInterval(paidTimer);
  paidTimer = null;
  byId('paid-modal').hidden = true;
  showPage('history');
}

// ==================== การจองของฉัน ====================
const STATUS_LABEL = { pending: '⏳ รอยืนยัน', confirmed: '✅ ยืนยันแล้ว', cancelled: '❌ ยกเลิก' };
const VALID_STATUS = s => (s in STATUS_LABEL ? s : 'pending');
const HIST = { filter: null };
const HIST_TABS = [['upcoming', 'กำลังจะถึง'], ['past', 'ผ่านมาแล้ว'], ['cancelled', 'ยกเลิก'], ['all', 'ทั้งหมด']];

const slipDeadlineMs = b => new Date(b.created_at).getTime() + CFG.slip_deadline_minutes * 60000;
const needsSlip = b => b.status === 'pending' && !b.slip_url && slipDeadlineMs(b) > Date.now();
const startHour = b => Number(String(b.start_time).slice(0, 2));
const endHour = b => Number(String(b.end_time).slice(0, 2));

function hasStarted(b) {
  const today = localDateStr();
  return b.booking_date < today || (b.booking_date === today && startHour(b) <= new Date().getHours());
}

function phaseOf(b) {
  if (b.status === 'cancelled') return 'cancelled';
  const today = localDateStr();
  const over = b.booking_date < today || (b.booking_date === today && endHour(b) <= new Date().getHours());
  return over ? 'past' : 'upcoming';
}

// strict = ส่ง error ต่อ (หน้าการจองของฉันต้องแสดงว่าโหลดไม่ได้) · ไม่ strict = ใช้อัปเดตจุดแจ้งเตือนเงียบ ๆ
async function loadMyBookings({ strict = false } = {}) {
  try {
    myBookings = token ? await api('GET', '/api/bookings/my') : [];
  } catch (e) {
    if (strict) throw e;
  }
  updatePendingDot();
  return myBookings;
}

async function loadHistory() {
  const list = byId('history-list');
  if (!myBookings.length) list.innerHTML = '<p class="loading">กำลังโหลด…</p>';
  try {
    await loadMyBookings({ strict: true });
  } catch (e) {
    list.innerHTML = `<div class="inline-error">${esc(e.message)} <button class="btn-ghost btn-sm" onclick="loadHistory()">ลองใหม่</button></div>`;
    return;
  }
  if (!HIST.filter) HIST.filter = myBookings.some(b => phaseOf(b) === 'upcoming') ? 'upcoming' : 'all';
  renderHistory();
}

function setHistFilter(f) {
  HIST.filter = f;
  renderHistory();
}

function renderHistory() {
  const counts = { upcoming: 0, past: 0, cancelled: 0, all: myBookings.length };
  myBookings.forEach(b => { counts[phaseOf(b)]++; });
  byId('history-chips').innerHTML = myBookings.length ? HIST_TABS.map(([k, label]) => `
    <button type="button" class="chip${HIST.filter === k ? ' active' : ''}" aria-pressed="${HIST.filter === k}" onclick="setHistFilter('${k}')">
      ${label} <span class="chip-count">${counts[k]}</span>
    </button>`).join('') : '';

  const list = byId('history-list');
  if (!myBookings.length) {
    list.innerHTML = emptyState('🎸', 'ยังไม่มีการจอง', 'จองห้องซ้อมครั้งแรกได้เลย ใช้เวลาไม่ถึงนาที') +
      '<p class="center"><a href="#home" class="btn-primary">จองห้องซ้อม</a></p>';
    return;
  }
  const key = b => b.booking_date + String(b.start_time);
  let items = myBookings.filter(b => HIST.filter === 'all' || phaseOf(b) === HIST.filter);
  // ที่กำลังจะถึง: ใกล้สุดขึ้นก่อน · อื่น ๆ: ล่าสุดขึ้นก่อน
  items = items.sort((a, b) => (HIST.filter === 'upcoming' ? key(a).localeCompare(key(b)) : key(b).localeCompare(key(a))));
  if (HIST.filter === 'all') {
    // รายการที่ต้องทำอะไรต่อ (แนบสลิป) ขึ้นบนสุด
    items.sort((a, b) => needsSlip(b) - needsSlip(a));
  }
  const EMPTY = {
    upcoming: ['📅', 'ไม่มีการจองที่กำลังจะถึง', '<a href="#home">จองห้องซ้อม ›</a>'],
    past: ['🕘', 'ยังไม่มีการจองที่ผ่านมา', ''],
    cancelled: ['👍', 'ไม่มีการจองที่ถูกยกเลิก', '']
  };
  list.innerHTML = items.length ? items.map(historyCard).join('') : emptyState(...EMPTY[HIST.filter]);

  // มาจากการกดแจ้งเตือน → เลื่อนไปที่การจองนั้นและไฮไลต์ให้เห็น
  if (HIST.focusBooking) {
    const card = list.querySelector(`[data-booking="${Number(HIST.focusBooking)}"]`);
    HIST.focusBooking = null;
    if (card) {
      card.classList.add('flash');
      requestAnimationFrame(() => card.scrollIntoView({ block: 'center' }));
    }
  }
  // ลูกค้าเห็นการจองที่ถูกยกเลิกในหน้านี้แล้ว = อ่านแจ้งเตือนของการจองนั้นแล้ว
  markNotificationsRead(items.flatMap(b => unreadNoticeFor(b.id)));
}

// สถานะในมุมของลูกค้า: บอกว่าตอนนี้อยู่ขั้นไหน และต้องทำอะไรต่อ
function customerStatus(b) {
  const phase = phaseOf(b);
  if (b.status === 'cancelled') {
    const byShop = Number(b.cancelled_by_shop) === 1 || !!b.admin_note;
    return {
      cls: 'cancelled', label: byShop ? 'ร้านยกเลิก' : 'ยกเลิกแล้ว',
      note: !byShop ? 'ยกเลิกเอง หรือไม่ได้แนบสลิปภายในเวลาที่กำหนด'
        : (b.admin_note ? `เหตุผลจากร้าน: ${b.admin_note}` : 'ร้านไม่ได้ระบุเหตุผล หากสงสัยกรุณาติดต่อร้าน') +
          (b.slip_url ? ' · หากโอนเงินไปแล้ว กรุณาติดต่อร้านเรื่องการคืนเงิน' : ''),
      tone: byShop ? 'warn' : ''
    };
  }
  if (b.status === 'confirmed') return {
    cls: 'confirmed', label: phase === 'past' ? 'ใช้ห้องแล้ว' : 'ยืนยันแล้ว',
    note: phase === 'past' ? '' : 'การจองเรียบร้อย พบกันตามวันและเวลาด้านบน', tone: 'ok'
  };
  if (b.slip_url) return { cls: 'review', label: 'รอร้านตรวจสลิป', note: 'ได้รับสลิปแล้ว ร้านจะยืนยันให้โดยเร็วที่สุด', tone: '' };
  const dl = slipDeadlineMs(b);
  if (dl <= Date.now()) return { cls: 'pending', label: 'หมดเวลาชำระ', note: 'ไม่ได้แนบสลิปภายในเวลา ระบบกำลังยกเลิกอัตโนมัติ', tone: 'warn' };
  return { cls: 'pending', label: 'รอชำระเงิน', note: `โอนเงินแล้วแนบสลิปภายใน ${fmtClock(dl)} น. ไม่เช่นนั้นระบบจะยกเลิกอัตโนมัติ`, tone: 'warn' };
}

function historyCard(b) {
  const id = Number(b.id);
  const st = customerStatus(b);
  const phase = phaseOf(b);
  const dt = new Date(b.booking_date + 'T00:00:00');
  const slip = safeSlipUrl(b.slip_url);
  const c = CFG.contact || {};
  const actions = [];
  if (needsSlip(b)) actions.push(`<button class="btn-primary btn-sm" onclick="payFor(${id})">แนบสลิป</button>`);
  if (slip) actions.push(`<button class="btn-ghost btn-sm" onclick="viewSlip('${esc(slip)}')">ดูสลิป</button>`);
  if (b.status === 'pending' && slip && !hasStarted(b)) actions.push(`<button class="btn-ghost btn-sm" onclick="payFor(${id})">เปลี่ยนสลิป</button>`);
  if (b.status === 'pending' && !hasStarted(b)) actions.push(`<button class="btn-ghost btn-sm danger-text" onclick="cancelBooking(${id})">ยกเลิกการจอง</button>`);
  if (b.status === 'cancelled' || phase === 'past') actions.push(`<button class="btn-ghost btn-sm" onclick="bookAgain(${Number(b.room_id)}, ${Number(b.duration_hrs)})">จองห้องนี้อีกครั้ง</button>`);
  const contactLine = b.status === 'confirmed' && phase === 'upcoming'
    ? `<p class="bc-help">ต้องการยกเลิกหรือเลื่อนเวลา กรุณาติดต่อร้าน${c.phone ? ` โทร ${esc(c.phone)}` : ''}${c.line ? ` · LINE ${esc(c.line)}` : ''}</p>` : '';
  return `
    <article class="booking-card bc-${st.cls}" data-booking="${id}">
      <div class="bc-date" aria-hidden="true">
        <span>${dt.toLocaleDateString('th-TH', { weekday: 'short' })}</span>
        <b>${dt.getDate()}</b>
        <span>${dt.toLocaleDateString('th-TH', { month: 'short', year: '2-digit' })}</span>
      </div>
      <div class="bc-main">
        <div class="bc-top">
          <h3>${esc(b.room_name)}${unreadNoticeFor(b.id).length ? ' <span class="news-tag new-alert">ใหม่</span>' : ''}</h3>
          <span class="status-badge st-${st.cls}">${st.label}</span>
        </div>
        <p class="bc-when">${esc(fmtDate(b.booking_date))} · <b>${esc(String(b.start_time).slice(0, 5))}–${esc(String(b.end_time).slice(0, 5))} น.</b> · ${Number(b.duration_hrs)} ชม.</p>
        <p class="bc-meta">${baht(b.total_price)}${Number(b.discount) > 0 ? ` <span class="ok-text">(ลด ${baht(b.discount)})</span>` : ''} · รหัส <span class="mono">${esc(b.confirm_code)}</span></p>
        ${st.note ? `<p class="bc-note ${st.tone}">${esc(st.note)}</p>` : ''}
        ${contactLine}
        ${actions.length ? `<div class="bc-actions">${actions.join('')}</div>` : ''}
      </div>
    </article>`;
}

function payFor(id) {
  const b = myBookings.find(x => Number(x.id) === id);
  if (!b) return;
  openPayModal({
    id: b.id, code: b.confirm_code, price: Number(b.total_price), createdAt: b.created_at,
    when: `${b.room_name} · ${bookingWhen(b.booking_date, b.start_time, b.duration_hrs)}`, hasSlip: !!b.slip_url
  });
}

async function cancelBooking(id) {
  const b = myBookings.find(x => Number(x.id) === id);
  if (!b) return;
  const r = await askConfirm({
    title: 'ยกเลิกการจองนี้?',
    message: `${b.room_name} · ${bookingWhen(b.booking_date, b.start_time, b.duration_hrs)}\n` +
      (b.slip_url ? 'คุณแนบสลิปไว้แล้ว หากโอนเงินไปแล้วกรุณาติดต่อร้านเรื่องการคืนเงิน ' : '') +
      'ยกเลิกแล้วย้อนกลับไม่ได้ และเวลานี้จะเปิดให้คนอื่นจองทันที',
    confirmText: 'ยกเลิกการจอง', cancelText: 'ไม่ยกเลิก', danger: true
  });
  if (!r.ok) return;
  try {
    await api('PATCH', `/api/bookings/${encodeURIComponent(id)}/cancel`);
    toast('ยกเลิกการจองแล้ว');
  } catch (e) {
    toast(e.message, 'error');
  }
  loadHistory();
  if (roomsList.length) loadAvailability({ quiet: true });
}

function bookAgain(roomId, dur) {
  const room = roomsById[roomId];
  BOOK.time = null;
  if (dur >= 1 && dur <= CFG.max_duration_hrs) {
    BOOK.dur = dur;
    const radio = document.querySelector(`input[name=dur][value="${dur}"]`);
    if (radio) radio.checked = true;
  }
  if (room && room.status === 'available') { BOOK.roomId = room.id; BOOK.scrollToTime = true; }
  else if (room) toast('ห้องนี้ปิดให้บริการชั่วคราว กรุณาเลือกห้องอื่น', 'info');
  showPage('home');
}

// ==================== ADMIN ====================
// โครงหน้าแอดมิน: แท็บ (ภาพรวม / การจอง / ห้อง / สมาชิก / ประกาศ / รายงาน)
// แก้ไขข้อมูลในแผงด้านข้าง (drawer) · ผลการทำงานแจ้งด้วย toast · การกระทำที่ย้อนไม่ได้ถามยืนยันด้วยกล่องของเว็บเอง

// อนุญาตเฉพาะลิงก์สลิปที่อยู่ในโฟลเดอร์ /uploads/ ของเว็บเราเอง
function safeSlipUrl(url) {
  return /^\/uploads\/[\w.-]+$/.test(url || '') ? url : null;
}


const ADMIN = {
  tab: 'overview',
  loaded: false,
  summary: null, bookings: [], users: [], rooms: [],
  bookingFilter: { status: 'pending', date: '', q: '' },
  bookingLimit: 25,
  userFilter: { role: 'all', q: '' }
};
const ADMIN_TABS = ['overview', 'bookings', 'rooms', 'users', 'news', 'report'];
const BOOKING_STATUS_TABS = [['all', 'ทั้งหมด'], ['pending', 'รอยืนยัน'], ['confirmed', 'ยืนยันแล้ว'], ['cancelled', 'ยกเลิก']];
const USER_ROLE_TABS = [['all', 'ทั้งหมด'], ['user', 'สมาชิก'], ['admin', 'แอดมิน']];
const CANCEL_PRESETS = ['สลิปไม่ชัด อ่านยอดเงินไม่ได้', 'ยอดเงินไม่ตรงกับราคา', 'ไม่พบยอดโอนเข้าบัญชี', 'ลูกค้าแจ้งขอยกเลิก', 'ห้องไม่พร้อมให้บริการ'];
const SLIP_DEADLINE_MIN = 30;  // ต้องตรงกับ config/expireBookings.js

// ---------- เรียก API ของแอดมิน: แปลง error เป็นข้อความภาษาไทยที่อ่านเข้าใจ ----------
async function adminApi(method, path, body) {
  const headers = { Authorization: 'Bearer ' + token };
  const opts = { method, headers };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(API + path, opts); }
  catch { throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'เกิดข้อผิดพลาด กรุณาลองใหม่');
  return data;
}

// ปุ่มที่กดแล้วรอผล: ปิดปุ่ม + เปลี่ยนข้อความระหว่างทำงาน กันกดซ้ำ
async function runAction(btn, busyText, fn) {
  const old = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = busyText; }
  try { await fn(); }
  catch (e) { toast(e.message, 'error'); }
  finally { if (btn?.isConnected) { btn.disabled = false; btn.textContent = old; } }
}

// ---------- รูปแบบการแสดงผล ----------
const fmtDate = d => new Date(d + 'T00:00:00').toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: '2-digit' });
const fmtTime = b => `${String(b.start_time).slice(0, 5)}–${String(b.end_time).slice(0, 5)}`;
const fmtDateTime = dt => new Date(dt).toLocaleString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const statusBadge = s => { const st = VALID_STATUS(s); return `<span class="status-badge status-${st}">${STATUS_LABEL[st]}</span>`; };
const emptyState = (icon, title, sub = '') => `
  <div class="empty-state"><div class="empty-icon" aria-hidden="true">${icon}</div><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;

function debounce(fn, ms = 180) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// ---------- Toast ----------
// action = { label, fn } → มีปุ่มให้กดใน toast (แสดงนานขึ้นให้ทันกด)
function toast(message, type = 'success', action = null) {
  const el = document.createElement('div');
  el.className = 'toast toast-' + type;
  el.innerHTML = `<span aria-hidden="true">${type === 'error' ? '⚠️' : type === 'info' ? 'ℹ️' : '✓'}</span><span></span>`;
  el.lastChild.textContent = message;
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 300); };
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-action';
    b.textContent = action.label;
    b.onclick = () => { close(); action.fn(); };
    el.appendChild(b);
  }
  byId('toasts').appendChild(el);
  setTimeout(close, action ? 10000 : type === 'error' ? 6000 : 3500);
}

// ---------- กล่องยืนยัน (คืนค่า Promise<{ ok, reason }>) ----------
let confirmFinish = null;
function askConfirm({ title, message = '', confirmText = 'ยืนยัน', cancelText = 'ยกเลิก', danger = false, reason = null }) {
  return new Promise(resolve => {
    const dlg = byId('confirm-dialog'), ok = byId('cd-ok'), cancel = byId('cd-cancel');
    const wrap = byId('cd-reason-wrap'), ta = byId('cd-reason'), presets = byId('cd-presets');
    byId('cd-title').textContent = title;
    byId('cd-message').textContent = message;
    ok.textContent = confirmText;
    ok.className = danger ? 'btn-danger' : 'btn-primary';
    cancel.textContent = cancelText;
    wrap.hidden = !reason;
    ta.value = '';
    if (reason) {
      ta.placeholder = reason.placeholder || '';
      presets.innerHTML = (reason.presets || []).map((p, i) => `<button type="button" class="chip" data-i="${i}">${esc(p)}</button>`).join('');
      presets.onclick = e => {
        const chip = e.target.closest('.chip');
        if (!chip) return;
        ta.value = reason.presets[chip.dataset.i];
        ta.focus();
      };
    }
    const returnFocus = document.activeElement;
    const finish = result => {
      dlg.style.display = 'none';
      ok.onclick = cancel.onclick = dlg.onclick = null;
      confirmFinish = null;
      returnFocus?.focus?.();
      resolve(result);
    };
    confirmFinish = finish;
    ok.onclick = () => finish({ ok: true, reason: ta.value.trim() });
    cancel.onclick = () => finish({ ok: false });
    dlg.onclick = e => { if (e.target === dlg) finish({ ok: false }); };
    dlg.style.display = 'flex';
    (reason ? ta : cancel).focus();  // ปุ่มที่โฟกัสก่อน = ปุ่มปลอดภัย กด Enter พลาดก็ไม่เสียหาย
  });
}

// ---------- แผงด้านข้าง (drawer) ----------
let drawerDirty = false;
let drawerReturnFocus = null;

function openDrawer(title, bodyHtml, footHtml = '') {
  const d = byId('drawer');
  byId('drawer-title').textContent = title;
  byId('drawer-body').innerHTML = bodyHtml;
  byId('drawer-foot').innerHTML = footHtml;
  byId('drawer-foot').hidden = !footHtml;
  byId('drawer-body').scrollTop = 0;
  drawerDirty = false;
  if (d.hidden) drawerReturnFocus = document.activeElement;
  d.hidden = false;
  document.body.classList.add('no-scroll');
  requestAnimationFrame(() => d.classList.add('open'));
  const first = byId('drawer-body').querySelector('input:not([type=hidden]):not([disabled]):not([type=radio]), textarea, select');
  (first || d.querySelector('.icon-btn')).focus({ preventScroll: true });
}

async function closeDrawer(force = false) {
  const d = byId('drawer');
  if (d.hidden) return;
  if (!force && drawerDirty) {
    const r = await askConfirm({
      title: 'ยังไม่ได้บันทึก',
      message: 'มีข้อมูลที่แก้ไขไว้แต่ยังไม่ได้บันทึก ต้องการปิดโดยไม่บันทึกใช่ไหม?',
      confirmText: 'ปิดโดยไม่บันทึก', cancelText: 'กลับไปแก้ไขต่อ', danger: true
    });
    if (!r.ok) return;
  }
  drawerDirty = false;
  d.classList.remove('open');
  document.body.classList.remove('no-scroll');
  setTimeout(() => { if (!d.classList.contains('open')) { d.hidden = true; byId('drawer-body').innerHTML = ''; } }, 220);
  // แก้ประกาศจากป๊อปอัปหน้าหลัก → ปิดแผงแล้วกลับไปที่ป๊อปอัปเดิม
  if (NEWSPOP.returnAfterDrawer) {
    NEWSPOP.returnAfterDrawer = false;
    if (currentPage === 'home') return openNewsPopup();
  }
  drawerReturnFocus?.focus?.({ preventScroll: true });
}

// ช่องกรอกในฟอร์ม
function formField({ id, label, value = '', type = 'text', max, required = false, hint = '', attrs = '' }) {
  return `
    <label class="form-field" for="${id}">
      <span class="form-label">${label}${required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</span>
      <input id="${id}" class="field" type="${type}" value="${esc(value ?? '')}" ${max ? `maxlength="${max}"` : ''} ${required ? 'required' : ''} ${attrs}
             aria-describedby="${id}-hint ${id}-err" />
      <span class="form-hint" id="${id}-hint">${hint}${max ? ` <span class="counter" data-for="${id}"></span>` : ''}</span>
      <span class="form-error-inline" id="${id}-err" role="alert"></span>
    </label>`;
}

function fieldError(id, msg) {
  const input = byId(id);
  input.setAttribute('aria-invalid', 'true');
  byId(id + '-err').textContent = msg;
  input.focus();
  return false;
}

function clearFieldErrors() {
  byId('drawer-body').querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  byId('drawer-body').querySelectorAll('.form-error-inline').forEach(el => { el.textContent = ''; });
}

function updateCounters(root = byId('drawer-body')) {
  root.querySelectorAll('.counter').forEach(c => {
    const input = byId(c.dataset.for);
    if (input) c.textContent = `${input.value.length}/${input.maxLength}`;
  });
}

const val = id => byId(id).value.trim();

// ---------- ตั้งค่าครั้งเดียวตอนโหลดหน้า ----------
document.addEventListener('DOMContentLoaded', () => {
  // แท็บ: คลิก + ปุ่มลูกศรซ้าย/ขวา/Home/End ตามแบบแผน tablist
  const tablist = document.querySelector('.admin-tabs');
  tablist.addEventListener('click', e => {
    const tab = e.target.closest('[role=tab]');
    if (tab) setAdminTab(tab.dataset.tab);
  });
  tablist.addEventListener('keydown', e => {
    const i = ADMIN_TABS.indexOf(ADMIN.tab);
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: ADMIN_TABS.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setAdminTab(ADMIN_TABS[(next + ADMIN_TABS.length) % ADMIN_TABS.length], { focus: true });
  });

  byId('booking-search').addEventListener('input', debounce(e => {
    ADMIN.bookingFilter.q = e.target.value.trim();
    ADMIN.bookingLimit = 25;
    renderBookings();
  }));
  byId('booking-date').addEventListener('change', e => setBookingDate(e.target.value));
  byId('user-search').addEventListener('input', debounce(e => {
    ADMIN.userFilter.q = e.target.value.trim();
    renderUsers();
  }));

  // drawer: จำว่ามีการแก้ไขในฟอร์ม + ตัวนับตัวอักษร
  const drawerBody = byId('drawer-body');
  const markDirty = e => {
    if (e.target.closest('form')) drawerDirty = true;
    updateCounters();
    if (e.target.getAttribute('aria-invalid')) {
      e.target.removeAttribute('aria-invalid');
      const err = byId(e.target.id + '-err');
      if (err) err.textContent = '';
    }
  };
  drawerBody.addEventListener('input', markDirty);
  drawerBody.addEventListener('change', markDirty);
  byId('drawer').addEventListener('click', e => { if (e.target.id === 'drawer') closeDrawer(); });

  // Esc ปิดกล่องบนสุด · Tab วนอยู่ในกล่องที่เปิดอยู่ (ไม่หลุดไปหน้าด้านหลัง)
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (confirmFinish) return confirmFinish({ ok: false });
      if (byId('slip-modal').style.display === 'flex') return closeSlipModal();
      if (!byId('drawer').hidden) return closeDrawer();
      if (!byId('pay-modal').hidden) return closePayModal();
      if (!byId('paid-modal').hidden) return goToHistory();
      if (!byId('news-popup').hidden) return closeNewsPopup();
      if (!byId('poster-popup').hidden) return closePoster();
    }
    if (!byId('poster-popup').hidden && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      return posterGo(e.key === 'ArrowLeft' ? -1 : 1);
    }
    if (e.key === 'Tab') {
      const box = confirmFinish ? byId('confirm-dialog')
        : byId('slip-modal').style.display === 'flex' ? byId('slip-modal')
        : !byId('drawer').hidden ? byId('drawer')
        : !byId('news-popup').hidden ? byId('news-popup')
        : !byId('poster-popup').hidden ? byId('poster-popup')
        : !byId('pay-modal').hidden ? byId('pay-modal')
        : !byId('paid-modal').hidden ? byId('paid-modal') : null;
      if (!box) return;
      const items = [...box.querySelectorAll('button, a[href], input, textarea, select, [tabindex="0"]')]
        .filter(el => !el.disabled && el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
});

// ---------- แท็บ ----------
function setAdminTab(tab, { focus = false } = {}) {
  if (!ADMIN_TABS.includes(tab)) tab = 'overview';
  ADMIN.tab = tab;
  sessionStorage.setItem('adminTab', tab);
  for (const t of ADMIN_TABS) {
    const on = t === tab;
    const btn = byId('tab-' + t);
    btn.setAttribute('aria-selected', on);
    btn.tabIndex = on ? 0 : -1;
    byId('panel-' + t).hidden = !on;
  }
  if (focus) byId('tab-' + tab).focus();
  if (tab === 'report') loadMonthlyReport();
}

// ---------- โหลดข้อมูลทั้งหมดของหน้าแอดมิน ----------
async function loadAdmin({ quiet = false } = {}) {
  if (!quiet) setAdminTab(sessionStorage.getItem('adminTab') || ADMIN.tab);
  const btn = byId('admin-refresh');
  btn.disabled = true;
  try {
    const [summary, bookings, users, rooms] = await Promise.all([
      adminApi('GET', '/api/admin/summary'),
      adminApi('GET', '/api/admin/bookings'),
      adminApi('GET', '/api/admin/users'),
      adminApi('GET', '/api/rooms')
    ]);
    // เข้าหน้าแอดมินครั้งแรก: มีงานค้างก็เปิดที่ "รอยืนยัน" ไม่มีก็แสดงทั้งหมด
    if (!ADMIN.loaded) ADMIN.bookingFilter.status = Number(summary.pending_bookings) ? 'pending' : 'all';
    Object.assign(ADMIN, { summary, bookings, users, rooms, loaded: true });
    usersById = Object.fromEntries(users.map(u => [u.id, u]));
    renderAdmin();
    byId('admin-updated').textContent = 'อัปเดตล่าสุด ' + new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
  } catch (e) {
    byId('admin-updated').textContent = 'โหลดข้อมูลไม่สำเร็จ — กด "รีเฟรช" เพื่อลองใหม่';
    toast(e.message, 'error');
  } finally {
    btn.disabled = false;
  }
  loadNews().then(renderAdminNews);
  if (ADMIN.tab === 'report' && quiet) loadMonthlyReport();
}

function renderAdmin() {
  renderStats();
  renderSlipQueue();
  renderToday();
  renderBookings();
  renderRoomsAdmin();
  renderUsers();
  const pending = Number(ADMIN.summary?.pending_bookings || 0);
  const badge = byId('tab-count-pending');
  badge.hidden = !pending;
  badge.textContent = pending;
}

// ---------- ภาพรวม ----------
function renderStats() {
  const s = ADMIN.summary;
  const today = localDateStr();
  const todayCount = ADMIN.bookings.filter(b => b.booking_date === today && b.status !== 'cancelled').length;
  const pending = Number(s.pending_bookings);
  const cards = [
    { num: pending, label: 'รอยืนยัน', hint: pending ? 'ตรวจสลิป' : 'ไม่มีงานค้าง', act: "goBookings('pending')", warn: pending > 0 },
    { num: todayCount, label: 'การจองวันนี้', hint: 'ดูรายการ', act: "goBookings('all', localDateStr())" },
    { num: baht(s.confirmed_revenue), label: 'รายได้ที่ยืนยันแล้ว', hint: 'ดูรายงาน', act: "setAdminTab('report')" },
    { num: Number(s.total_members), label: 'สมาชิก', hint: 'จัดการสมาชิก', act: "setAdminTab('users')" }
  ];
  byId('admin-stats').innerHTML = cards.map(c => `
    <button class="stat-card stat-btn${c.warn ? ' warn' : ''}" onclick="${c.act}">
      <div class="stat-num">${c.num}</div>
      <div class="stat-label">${c.label}</div>
      <div class="stat-hint">${c.hint} ›</div>
    </button>`).join('');
}

function renderSlipQueue() {
  const queue = ADMIN.bookings
    .filter(b => b.status === 'pending' && safeSlipUrl(b.slip_url))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));  // มาก่อนตรวจก่อน
  const waiting = ADMIN.bookings.filter(b => b.status === 'pending' && !b.slip_url).length;
  byId('queue-note').textContent = waiting ? `อีก ${waiting} รายการรอลูกค้าส่งสลิป` : '';
  byId('slip-queue').innerHTML = queue.length
    ? queue.map(b => {
        const id = Number(b.id), slip = safeSlipUrl(b.slip_url);
        return `
        <div class="queue-item">
          <button class="queue-thumb" onclick="viewSlip('${esc(slip)}')" aria-label="ขยายสลิปของ ${esc(b.confirm_code)}">
            <img src="${esc(slip)}" alt="" loading="lazy" />
          </button>
          <div class="queue-info" onclick="openBookingDrawer(${id})">
            <div><b>${esc(b.user_name)}</b> <span class="mono">${esc(b.confirm_code)}</span></div>
            <div class="cell-sub">${esc(b.room_name)} · ${esc(fmtDate(b.booking_date))} · ${esc(fmtTime(b))} น.${b.booking_date < localDateStr() ? '<span class="past-tag">เลยวันใช้ห้องแล้ว</span>' : ''}</div>
            <div class="queue-price">${baht(b.total_price)} <span class="cell-sub">· ส่งมา ${esc(timeAgo(b.created_at))}</span></div>
          </div>
          <div class="queue-actions">
            <button class="btn-success btn-sm" onclick="adminConfirm(${id}, this)">✓ ยืนยัน</button>
            <button class="btn-ghost btn-sm" onclick="adminCancelBooking(${id})">ปฏิเสธ</button>
          </div>
        </div>`;
      }).join('')
    : emptyState('✅', 'ไม่มีสลิปค้างตรวจ', 'สลิปใหม่จะขึ้นที่นี่ทันทีที่ลูกค้าส่งเข้ามา');
}

function renderToday() {
  const today = localDateStr();
  byId('today-label').textContent = fmtDate(today);
  const list = ADMIN.bookings
    .filter(b => b.booking_date === today && b.status !== 'cancelled')
    .sort((a, b) => a.start_time.localeCompare(b.start_time) || a.room_name.localeCompare(b.room_name));
  const nowH = new Date().getHours();
  byId('today-schedule').innerHTML = list.length ? `
    <ul class="today-list">
      ${list.map(b => {
        const s = Number(b.start_time.slice(0, 2)), e = Number(b.end_time.slice(0, 2));
        const state = e <= nowH ? 'done' : s <= nowH ? 'now' : '';
        return `
        <li class="${state}">
          <button class="today-row" onclick="openBookingDrawer(${Number(b.id)})">
            <span class="today-time">${esc(fmtTime(b))}</span>
            <span class="today-main"><b>${esc(b.room_name)}</b><span class="cell-sub">${esc(b.user_name)}</span></span>
            ${state === 'now' ? '<span class="now-tag">กำลังใช้ห้อง</span>' : statusBadge(b.status)}
          </button>
        </li>`;
      }).join('')}
    </ul>` : emptyState('🎵', 'วันนี้ยังไม่มีการจอง');
}

// ---------- การจอง ----------
function goBookings(status = 'all', date = '', q = '') {
  ADMIN.bookingFilter = { status, date, q };
  ADMIN.bookingLimit = 25;
  byId('booking-search').value = q;
  byId('booking-date').value = date;
  setAdminTab('bookings');
  renderBookings();
}

function setBookingStatus(status) {
  ADMIN.bookingFilter.status = status;
  ADMIN.bookingLimit = 25;
  renderBookings();
}

function setBookingDate(date) {
  ADMIN.bookingFilter.date = date || '';
  byId('booking-date').value = date || '';
  // เลือกวันที่ = อยากดูตารางวันนั้นทั้งหมด ไม่ใช่เฉพาะที่รอยืนยัน
  if (date && ADMIN.bookingFilter.status === 'pending') ADMIN.bookingFilter.status = 'all';
  ADMIN.bookingLimit = 25;
  renderBookings();
}

function clearBookingFilters() {
  goBookings('all');
  byId('booking-search').focus();
}

function bookingMatches(b, f, ignoreStatus = false) {
  if (!ignoreStatus && f.status !== 'all' && b.status !== f.status) return false;
  if (f.date && b.booking_date !== f.date) return false;
  if (f.q) {
    const hay = [b.confirm_code, b.user_name, b.phone, b.user_email, b.room_name].join(' ').toLowerCase();
    if (!hay.includes(f.q.toLowerCase())) return false;
  }
  return true;
}

function renderBookings() {
  const f = ADMIN.bookingFilter;
  const base = ADMIN.bookings.filter(b => bookingMatches(b, f, true));
  byId('booking-chips').innerHTML = BOOKING_STATUS_TABS.map(([key, label]) => {
    const n = key === 'all' ? base.length : base.filter(b => b.status === key).length;
    return `<button class="chip${f.status === key ? ' active' : ''}" aria-pressed="${f.status === key}" onclick="setBookingStatus('${key}')">${label} <span class="chip-count">${n}</span></button>`;
  }).join('');
  byId('booking-clear').hidden = !(f.date || f.q || f.status !== 'all');

  const list = base.filter(b => f.status === 'all' || b.status === f.status);
  if (f.status === 'pending') list.sort((a, b) => (!!b.slip_url - !!a.slip_url) || (new Date(a.created_at) - new Date(b.created_at)));

  const shown = list.slice(0, ADMIN.bookingLimit);
  byId('booking-count').textContent = list.length
    ? `พบ ${list.length} รายการ${list.length > shown.length ? ` · แสดง ${shown.length} รายการแรก` : ''}`
    : '';
  const el = byId('admin-bookings');
  if (!list.length) {
    el.innerHTML = f.status === 'pending' && !f.q && !f.date
      ? emptyState('✅', 'ไม่มีการจองรอยืนยัน', 'งานตรวจสลิปเคลียร์หมดแล้ว')
      : emptyState('🔍', 'ไม่พบการจองที่ตรงกับตัวกรอง', 'ลองเปลี่ยนสถานะ วันที่ หรือคำค้นหา');
    return;
  }
  el.innerHTML = `
    <table class="admin-table data-table">
      <thead><tr>
        <th>รหัส</th><th>ลูกค้า</th><th>ห้อง / เวลา</th><th class="num">ยอด</th><th>สถานะ</th><th>สลิป</th><th><span class="sr-only">จัดการ</span></th>
      </tr></thead>
      <tbody>${shown.map(bookingRow).join('')}</tbody>
    </table>
    ${list.length > shown.length
      ? `<button class="btn-ghost load-more" onclick="ADMIN.bookingLimit += 25; renderBookings()">แสดงเพิ่มอีก ${Math.min(25, list.length - shown.length)} รายการ</button>`
      : ''}`;
}

function bookingRow(b) {
  const id = Number(b.id), st = VALID_STATUS(b.status), slip = safeSlipUrl(b.slip_url);
  return `
    <tr class="click-row" tabindex="0" onclick="openBookingDrawer(${id})"
        onkeydown="if(event.key==='Enter' && event.target===this) openBookingDrawer(${id})">
      <td data-label="รหัส"><span class="mono">${esc(b.confirm_code)}</span></td>
      <td data-label="ลูกค้า"><b>${esc(b.user_name)}</b><div class="cell-sub">${esc(b.phone || b.user_email || '')}</div></td>
      <td data-label="ห้อง / เวลา">${esc(b.room_name)}<div class="cell-sub">${esc(fmtDate(b.booking_date))} · ${esc(fmtTime(b))} น.${st === 'pending' && b.booking_date < localDateStr() ? '<span class="past-tag">เลยวันแล้ว</span>' : ''}</div></td>
      <td data-label="ยอด" class="num">${baht(b.total_price)}</td>
      <td data-label="สถานะ">${statusBadge(st)}${st === 'pending' && !slip ? '<div class="cell-sub">ยังไม่ส่งสลิป</div>' : ''}</td>
      <td data-label="สลิป">${slip
        ? `<img class="slip-thumb" src="${esc(slip)}" alt="ดูสลิป" loading="lazy" onclick="event.stopPropagation(); viewSlip('${esc(slip)}')" />`
        : '<span class="muted">—</span>'}</td>
      <td class="row-actions" onclick="event.stopPropagation()">${bookingActions(b)}</td>
    </tr>`;
}

function bookingActions(b) {
  const id = Number(b.id);
  if (b.status === 'pending') return `
    <button class="btn-success btn-sm" onclick="adminConfirm(${id}, this)">✓ ยืนยัน</button>
    <button class="btn-ghost btn-sm" onclick="adminCancelBooking(${id})">ปฏิเสธ</button>`;
  if (b.status === 'confirmed') return `
    <button class="btn-ghost btn-sm danger-text" onclick="adminCancelBooking(${id})">ยกเลิกการจอง</button>`;
  return '';
}

function openBookingDrawer(id) {
  const b = ADMIN.bookings.find(x => Number(x.id) === id);
  if (!b) return;
  const st = VALID_STATUS(b.status), slip = safeSlipUrl(b.slip_url);
  const deadline = st === 'pending' && !slip ? new Date(new Date(b.created_at).getTime() + SLIP_DEADLINE_MIN * 60000) : null;
  const body = `
    <div class="detail-status">${statusBadge(st)} <span class="mono big">${esc(b.confirm_code)}</span></div>
    ${b.admin_note ? `<div class="note-box">เหตุผลที่ยกเลิก (ลูกค้าเห็น): ${esc(b.admin_note)}</div>` : ''}
    ${slip
      ? `<button class="slip-large" onclick="viewSlip('${esc(slip)}')"><img src="${esc(slip)}" alt="สลิปโอนเงิน" /><span>แตะเพื่อขยาย</span></button>`
      : `<div class="note-box muted-box">${st === 'pending'
          ? `ลูกค้ายังไม่ส่งสลิป${deadline ? ` — ถ้าไม่ส่ง ระบบจะยกเลิกให้อัตโนมัติเวลา ${deadline.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.` : ''}`
          : 'ไม่มีสลิป'}</div>`}
    <dl class="detail-list">
      <dt>ห้อง</dt><dd>${esc(b.room_name)}</dd>
      <dt>วันที่ใช้ห้อง</dt><dd>${esc(fmtDate(b.booking_date))}</dd>
      <dt>เวลา</dt><dd>${esc(fmtTime(b))} น. (${Number(b.duration_hrs)} ชม.)</dd>
      <dt>ยอดชำระ</dt><dd><b>${baht(b.total_price)}</b></dd>
      <dt>จองเมื่อ</dt><dd>${esc(fmtDateTime(b.created_at))}</dd>
    </dl>
    <h4 class="drawer-section">ลูกค้า</h4>
    <dl class="detail-list">
      <dt>ชื่อ</dt><dd>${esc(b.user_name)}</dd>
      <dt>เบอร์โทร</dt><dd>${b.phone ? `<a href="tel:${esc(b.phone)}">${esc(b.phone)}</a>` : '—'}</dd>
      <dt>อีเมล</dt><dd>${b.user_email ? `<a href="mailto:${esc(b.user_email)}">${esc(b.user_email)}</a>` : '—'}</dd>
    </dl>
    <button class="link-btn" onclick="openUserDrawer(${Number(b.user_id)})">ดู / แก้ไขข้อมูลสมาชิกคนนี้ ›</button>`;
  openDrawer('รายละเอียดการจอง', body, bookingActions(b));
}

async function adminConfirm(id, btn) {
  const b = ADMIN.bookings.find(x => Number(x.id) === id);
  if (b && !b.slip_url) {
    const r = await askConfirm({
      title: 'ยืนยันโดยไม่มีสลิป?',
      message: `ลูกค้ายังไม่ได้ส่งสลิปของ ${b.confirm_code} — ยืนยันเฉพาะเมื่อได้รับเงินแล้ว เช่น จ่ายเงินสดที่ร้าน`,
      confirmText: 'ได้รับเงินแล้ว ยืนยันเลย'
    });
    if (!r.ok) return;
  }
  await runAction(btn, 'กำลังยืนยัน…', async () => {
    await adminApi('PATCH', `/api/admin/bookings/${encodeURIComponent(id)}/confirm`);
    toast(`ยืนยันการจอง ${b?.confirm_code || ''} แล้ว`);
    closeDrawer(true);
    await loadAdmin({ quiet: true });
  });
}

async function adminCancelBooking(id) {
  const b = ADMIN.bookings.find(x => Number(x.id) === id);
  if (!b) return;
  const pending = b.status === 'pending';
  const r = await askConfirm({
    title: `${pending ? 'ปฏิเสธ' : 'ยกเลิก'}การจอง ${b.confirm_code}?`,
    message: `${b.user_name} · ${b.room_name} ${fmtDate(b.booking_date)} ${fmtTime(b)} น. — ช่วงเวลานี้จะกลับมาว่างให้คนอื่นจองได้${pending ? '' : ' (ถ้าลูกค้าจ่ายเงินแล้ว ต้องคืนเงินเอง)'}\nลูกค้าจะได้รับแจ้งเตือนในเว็บ${CFG.email_enabled ? 'และทางอีเมล' : ''}พร้อมเหตุผลด้านล่าง`,
    confirmText: pending ? 'ปฏิเสธการจอง' : 'ยกเลิกการจอง',
    cancelText: 'กลับ',
    danger: true,
    reason: { placeholder: 'เหตุผล (ไม่บังคับ แต่ควรใส่ — ลูกค้าจะเห็นในแจ้งเตือน)', presets: CANCEL_PRESETS }
  });
  if (!r.ok) return;
  try {
    const res = await adminApi('PATCH', `/api/admin/bookings/${encodeURIComponent(id)}/cancel`, { reason: r.reason });
    const how = { sent: 'แจ้งลูกค้าในเว็บและทางอีเมลแล้ว', skipped: 'แจ้งลูกค้าในเว็บแล้ว', failed: 'แจ้งในเว็บแล้ว แต่ส่งอีเมลไม่สำเร็จ' }[res.email] || 'แจ้งลูกค้าแล้ว';
    toast(`${pending ? 'ปฏิเสธ' : 'ยกเลิก'}การจอง ${b.confirm_code} แล้ว · ${how}`, res.email === 'failed' ? 'info' : 'success');
    closeDrawer(true);
    await loadAdmin({ quiet: true });
  } catch (e) {
    toast(e.message, 'error');
  }
}

// ---------- ห้องซ้อม ----------
function upcomingCount(roomId) {
  const today = localDateStr();
  return ADMIN.bookings.filter(b => Number(b.room_id) === roomId && b.status !== 'cancelled' && b.booking_date >= today).length;
}

function renderRoomsAdmin() {
  byId('admin-rooms').innerHTML = ADMIN.rooms.length ? ADMIN.rooms.map(r => {
    const id = Number(r.id), on = r.status === 'available';
    return `
    <article class="room-admin${on ? '' : ' off'}">
      <div class="room-admin-head">
        <div>
          <h3>${esc(r.name)}</h3>
          <div class="cell-sub">${esc(r.type || '—')} · ${esc(r.capacity || '—')}</div>
        </div>
        <label class="switch">
          <input type="checkbox" ${on ? 'checked' : ''} onchange="toggleRoom(${id}, this)" aria-label="เปิดให้จอง ${esc(r.name)}" />
          <span class="slider" aria-hidden="true"></span>
        </label>
      </div>
      <div class="room-admin-price">${baht(r.price)} <span class="cell-sub">/ ชั่วโมง</span></div>
      <p class="room-admin-eq">${esc(r.equipment || 'ยังไม่ได้ระบุอุปกรณ์')}</p>
      <div class="room-admin-foot">
        <span class="cell-sub"><span class="dot ${on ? 'on' : 'off'}"></span>${on ? 'เปิดให้จอง' : 'ปิดชั่วคราว'} · จองล่วงหน้า ${upcomingCount(id)} รายการ</span>
        <button class="btn-ghost btn-sm" onclick="openRoomDrawer(${id})">แก้ไข</button>
      </div>
    </article>`;
  }).join('') : emptyState('🎸', 'ยังไม่มีห้องซ้อม');
}

async function toggleRoom(id, input) {
  const r = ADMIN.rooms.find(x => Number(x.id) === id);
  if (!r) return;
  const next = input.checked ? 'available' : 'unavailable';
  if (next === 'unavailable') {
    const upcoming = upcomingCount(id);
    const c = await askConfirm({
      title: `ปิด ${r.name} ชั่วคราว?`,
      message: upcoming
        ? `ลูกค้าจะจองห้องนี้เพิ่มไม่ได้ ส่วนการจองล่วงหน้าที่มีอยู่ ${upcoming} รายการยังคงอยู่ — ถ้าต้องยกเลิก ให้ยกเลิกที่แท็บ "การจอง"`
        : 'ลูกค้าจะจองห้องนี้ไม่ได้จนกว่าจะเปิดอีกครั้ง',
      confirmText: 'ปิดห้อง', danger: true
    });
    if (!c.ok) { input.checked = true; return; }
  }
  input.disabled = true;
  try {
    await adminApi('PATCH', `/api/admin/rooms/${encodeURIComponent(id)}`, { status: next });
    r.status = next;
    toast(next === 'available' ? `เปิด ${r.name} ให้จองแล้ว` : `ปิด ${r.name} ชั่วคราวแล้ว`);
    renderRoomsAdmin();
    loadRooms();
  } catch (e) {
    input.checked = !input.checked;
    toast(e.message, 'error');
  } finally {
    if (input.isConnected) input.disabled = false;
  }
}

function openRoomDrawer(id) {
  const r = ADMIN.rooms.find(x => Number(x.id) === id);
  if (!r) return;
  const on = r.status === 'available';
  const body = `
    <form id="room-form" class="form" novalidate onsubmit="event.preventDefault(); saveRoom(${id})">
      ${formField({ id: 'rf-name', label: 'ชื่อห้อง', value: r.name, max: 50, required: true })}
      <div class="form-row">
        ${formField({ id: 'rf-type', label: 'ประเภท', value: r.type, max: 50, hint: 'เช่น Basic, Studio' })}
        ${formField({ id: 'rf-capacity', label: 'จำนวนคน', value: r.capacity, max: 20, hint: 'เช่น 2–4 คน' })}
      </div>
      ${formField({ id: 'rf-price', label: 'ราคาต่อชั่วโมง (บาท)', value: Number(r.price), type: 'number', required: true,
        attrs: 'min="0" max="999999" step="1" inputmode="decimal"', hint: 'การจองที่มีอยู่แล้วยังคิดราคาเดิม' })}
      <label class="form-field" for="rf-equipment">
        <span class="form-label">อุปกรณ์ในห้อง</span>
        <textarea id="rf-equipment" class="field" rows="3" maxlength="1000">${esc(r.equipment || '')}</textarea>
        <span class="form-hint">คั่นแต่ละรายการด้วยจุลภาค (,) <span class="counter" data-for="rf-equipment"></span></span>
      </label>
      <fieldset class="form-field">
        <legend class="form-label">สถานะ</legend>
        <div class="segmented">
          <label><input type="radio" name="rf-status" value="available" ${on ? 'checked' : ''} /> <span>เปิดให้จอง</span></label>
          <label><input type="radio" name="rf-status" value="unavailable" ${on ? '' : 'checked'} /> <span>ปิดชั่วคราว</span></label>
        </div>
      </fieldset>
      <button type="submit" hidden></button>
    </form>`;
  openDrawer(`แก้ไขห้อง: ${r.name}`, body, `
    <button class="btn-secondary" onclick="closeDrawer()">ยกเลิก</button>
    <button class="btn-primary" id="rf-save" onclick="saveRoom(${id})">บันทึก</button>`);
  updateCounters();
}

async function saveRoom(id) {
  const r = ADMIN.rooms.find(x => Number(x.id) === id);
  if (!r) return;
  clearFieldErrors();
  const data = {
    name: val('rf-name'), type: val('rf-type'), capacity: val('rf-capacity'),
    price: byId('rf-price').value.trim(), equipment: val('rf-equipment'),
    status: document.querySelector('input[name=rf-status]:checked').value
  };
  if (!data.name) return fieldError('rf-name', 'กรุณาใส่ชื่อห้อง');
  if (data.price === '' || !(Number(data.price) >= 0) || Number(data.price) > 999999)
    return fieldError('rf-price', 'ใส่ราคาเป็นตัวเลข 0–999,999');

  // ส่งเฉพาะช่องที่เปลี่ยน
  const changed = {};
  for (const k of ['name', 'type', 'capacity', 'equipment', 'status'])
    if (data[k] !== String(r[k] ?? '')) changed[k] = data[k];
  if (Number(data.price) !== Number(r.price)) changed.price = Number(data.price);
  if (!Object.keys(changed).length) { closeDrawer(true); toast('ไม่มีข้อมูลที่เปลี่ยนแปลง', 'info'); return; }

  await runAction(byId('rf-save'), 'กำลังบันทึก…', async () => {
    await adminApi('PATCH', `/api/admin/rooms/${encodeURIComponent(id)}`, changed);
    toast(`บันทึกข้อมูล ${data.name} แล้ว`);
    closeDrawer(true);
    await loadAdmin({ quiet: true });
    loadRooms();
  });
}

// ---------- สมาชิก ----------
function setUserRole(role) {
  ADMIN.userFilter.role = role;
  renderUsers();
}

function renderUsers() {
  const f = ADMIN.userFilter;
  const q = f.q.toLowerCase();
  const base = ADMIN.users.filter(u => !q || [u.name, u.email, u.phone].join(' ').toLowerCase().includes(q));
  byId('user-chips').innerHTML = USER_ROLE_TABS.map(([key, label]) => {
    const n = key === 'all' ? base.length : base.filter(u => u.role === key).length;
    return `<button class="chip${f.role === key ? ' active' : ''}" aria-pressed="${f.role === key}" onclick="setUserRole('${key}')">${label} <span class="chip-count">${n}</span></button>`;
  }).join('');
  const list = base.filter(u => f.role === 'all' || u.role === f.role);
  byId('user-count').textContent = list.length ? `พบ ${list.length} คน` : '';
  byId('admin-users').innerHTML = list.length ? `
    <table class="admin-table data-table">
      <thead><tr><th>ชื่อ</th><th>ติดต่อ</th><th>สิทธิ์</th><th>สมัครเมื่อ</th><th class="num">การจอง</th><th><span class="sr-only">จัดการ</span></th></tr></thead>
      <tbody>
        ${list.map(u => {
          const id = Number(u.id);
          return `
          <tr class="click-row" tabindex="0" onclick="openUserDrawer(${id})"
              onkeydown="if(event.key==='Enter' && event.target===this) openUserDrawer(${id})">
            <td data-label="ชื่อ"><span class="avatar" aria-hidden="true">${esc((u.name || '?').trim().charAt(0).toUpperCase())}</span><b>${esc(u.name)}</b>${id === currentUser?.id ? ' <span class="cell-sub">(คุณ)</span>' : ''}</td>
            <td data-label="ติดต่อ">${esc(u.email)}<div class="cell-sub">${esc(u.phone || '—')}</div></td>
            <td data-label="สิทธิ์">${u.role === 'admin' ? '<span class="role-badge admin">แอดมิน</span>' : '<span class="role-badge">สมาชิก</span>'}</td>
            <td data-label="สมัครเมื่อ" class="cell-sub">${new Date(u.created_at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' })}</td>
            <td data-label="การจอง" class="num">${Number(u.total_bookings)}</td>
            <td class="row-actions" onclick="event.stopPropagation()"><button class="btn-ghost btn-sm" onclick="openUserDrawer(${id})">แก้ไข</button></td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>` : emptyState('🔍', 'ไม่พบสมาชิกที่ตรงกับคำค้นหา');
}

function openUserDrawer(id) {
  const u = ADMIN.users.find(x => Number(x.id) === id);
  if (!u) return;
  const self = id === currentUser?.id;
  const body = `
    <form id="user-form" class="form" novalidate onsubmit="event.preventDefault(); saveUser(${id})">
      ${formField({ id: 'uf-name', label: 'ชื่อ-นามสกุล', value: u.name, max: 100, required: true })}
      ${formField({ id: 'uf-email', label: 'อีเมล (ใช้เข้าสู่ระบบ)', value: u.email, type: 'email', max: 100, required: true, attrs: 'autocomplete="off"' })}
      ${formField({ id: 'uf-phone', label: 'เบอร์โทร', value: u.phone || '', type: 'tel', max: 20, attrs: 'inputmode="tel"' })}
      <label class="form-field" for="uf-role">
        <span class="form-label">สิทธิ์</span>
        <select id="uf-role" class="field" ${self ? 'disabled' : ''}>
          <option value="user" ${u.role === 'user' ? 'selected' : ''}>สมาชิก — จองห้องได้</option>
          <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>แอดมิน — เข้าหน้าผู้ดูแลได้</option>
        </select>
        <span class="form-hint">${self ? 'เปลี่ยนสิทธิ์ของบัญชีตัวเองไม่ได้' : 'แอดมินจัดการการจอง ห้อง และสมาชิกได้ทั้งหมด'}</span>
      </label>
      <button type="submit" hidden></button>
    </form>

    <dl class="detail-list">
      <dt>สมัครเมื่อ</dt><dd>${esc(fmtDateTime(u.created_at))}</dd>
      <dt>การจองทั้งหมด</dt><dd>${Number(u.total_bookings)} ครั้ง ${Number(u.total_bookings)
        ? `· <button class="link-btn inline" onclick="closeDrawer(true); goBookings('all', '', usersById[${id}]?.email || '')">ดูการจอง ›</button>` : ''}</dd>
    </dl>

    <h4 class="drawer-section">ตั้งรหัสผ่านใหม่</h4>
    <p class="form-hint">ใช้เมื่อสมาชิกลืมรหัสผ่าน — รหัสเดิมจะใช้ไม่ได้ทันที แจ้งรหัสใหม่ให้สมาชิกด้วยตัวเอง</p>
    <div class="pw-row">
      <input id="uf-pw" class="field mono" type="text" autocomplete="new-password" placeholder="อย่างน้อย 6 ตัวอักษร" aria-label="รหัสผ่านใหม่" aria-describedby="uf-pw-err" />
      <button type="button" class="btn-ghost btn-sm" onclick="byId('uf-pw').value = genPassword(); byId('uf-pw').focus()">สุ่มรหัส</button>
    </div>
    <span class="form-error-inline" id="uf-pw-err" role="alert"></span>
    <button type="button" class="btn-secondary btn-sm" id="uf-pw-btn" onclick="resetUserPassword(${id})">ตั้งรหัสผ่านนี้</button>
    <div id="uf-pw-result"></div>`;
  openDrawer(`สมาชิก: ${u.name}`, body, `
    <button class="btn-secondary" onclick="closeDrawer()">ยกเลิก</button>
    <button class="btn-primary" id="uf-save" onclick="saveUser(${id})">บันทึก</button>`);
}

async function saveUser(id) {
  const u = ADMIN.users.find(x => Number(x.id) === id);
  if (!u) return;
  clearFieldErrors();
  const data = { name: val('uf-name'), email: val('uf-email'), phone: val('uf-phone'), role: byId('uf-role').value };
  if (!data.name) return fieldError('uf-name', 'กรุณาใส่ชื่อ');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return fieldError('uf-email', 'รูปแบบอีเมลไม่ถูกต้อง เช่น name@example.com');

  const changed = {};
  for (const k of ['name', 'email', 'phone']) if (data[k] !== String(u[k] ?? '')) changed[k] = data[k];
  if (!byId('uf-role').disabled && data.role !== u.role) changed.role = data.role;
  if (!Object.keys(changed).length) { closeDrawer(true); toast('ไม่มีข้อมูลที่เปลี่ยนแปลง', 'info'); return; }

  if (changed.role) {
    const c = await askConfirm({
      title: changed.role === 'admin' ? `ให้ ${data.name} เป็นแอดมิน?` : `ถอดสิทธิ์แอดมินของ ${data.name}?`,
      message: changed.role === 'admin'
        ? 'แอดมินดูและแก้ไขข้อมูลการจอง ห้อง และสมาชิกทุกคนได้'
        : 'บัญชีนี้จะเข้าหน้าผู้ดูแลไม่ได้อีก มีผลทันที',
      confirmText: changed.role === 'admin' ? 'ให้สิทธิ์แอดมิน' : 'ถอดสิทธิ์', danger: changed.role !== 'admin'
    });
    if (!c.ok) return;
  }

  await runAction(byId('uf-save'), 'กำลังบันทึก…', async () => {
    try {
      await adminApi('PATCH', `/api/admin/users/${encodeURIComponent(id)}`, changed);
    } catch (e) {
      if (/อีเมล/.test(e.message)) return fieldError('uf-email', e.message);
      throw e;
    }
    if (id === currentUser?.id) {
      currentUser = { ...currentUser, name: data.name, email: data.email, phone: data.phone };
      localStorage.setItem('user', JSON.stringify(currentUser));
    }
    toast(`บันทึกข้อมูล ${data.name} แล้ว`);
    closeDrawer(true);
    await loadAdmin({ quiet: true });
  });
}

// รหัสผ่านสุ่ม 10 ตัว ไม่มีตัวที่สับสนง่าย (0/O, 1/l/I)
function genPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rnd = crypto.getRandomValues(new Uint32Array(10));
  return Array.from(rnd, n => chars[n % chars.length]).join('');
}

async function resetUserPassword(id) {
  const u = ADMIN.users.find(x => Number(x.id) === id);
  const pw = byId('uf-pw').value;
  byId('uf-pw-err').textContent = '';
  if (pw.length < 6) { byId('uf-pw-err').textContent = 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร'; byId('uf-pw').focus(); return; }
  const c = await askConfirm({
    title: `ตั้งรหัสผ่านใหม่ให้ ${u?.name || 'สมาชิก'}?`,
    message: 'รหัสผ่านเดิมจะใช้เข้าสู่ระบบไม่ได้ทันที',
    confirmText: 'ตั้งรหัสผ่านใหม่'
  });
  if (!c.ok) return;
  await runAction(byId('uf-pw-btn'), 'กำลังบันทึก…', async () => {
    await adminApi('PATCH', `/api/admin/users/${encodeURIComponent(id)}/password`, { new_password: pw });
    byId('uf-pw').value = '';
    byId('uf-pw-result').innerHTML = `
      <div class="pw-result">
        <span>รหัสผ่านใหม่ของ <b>${esc(u?.email || '')}</b></span>
        <code class="mono" id="uf-pw-show"></code>
        <button type="button" class="btn-ghost btn-sm" onclick="copyText(byId('uf-pw-show').textContent, this)">คัดลอก</button>
      </div>`;
    byId('uf-pw-show').textContent = pw;
    toast('ตั้งรหัสผ่านใหม่แล้ว อย่าลืมแจ้งสมาชิก');
  });
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) { btn.textContent = 'คัดลอกแล้ว ✓'; setTimeout(() => { if (btn.isConnected) btn.textContent = 'คัดลอก'; }, 1800); }
  } catch {
    toast('คัดลอกอัตโนมัติไม่ได้ กรุณาเลือกข้อความแล้วคัดลอกเอง', 'info');
  }
}

// ---------- ประกาศ ----------
let newsRemovePdf = false;

function renderAdminNews() {
  const el = byId('admin-news');
  el.innerHTML = newsItems.length ? `
    <table class="admin-table data-table">
      <thead><tr><th>ประกาศ</th><th>รูป / ไฟล์</th><th>ปักหมุด</th><th>เผยแพร่เมื่อ</th><th><span class="sr-only">จัดการ</span></th></tr></thead>
      <tbody>
        ${newsItems.map(n => {
          const id = Number(n.id), pdf = safePdfUrl(n.pdf_url), imgs = newsImages(n);
          return `
          <tr class="click-row" tabindex="0" onclick="openNewsDrawer(${id})"
              onkeydown="if(event.key==='Enter' && event.target===this) openNewsDrawer(${id})">
            <td data-label="ประกาศ"><b>${esc(n.title)}</b>${n.body ? `<div class="cell-sub clamp">${esc(n.body)}</div>` : ''}</td>
            <td data-label="รูป / ไฟล์" onclick="event.stopPropagation()">
              ${imgs.length ? `<a href="${esc(imgs[0])}" target="_blank" rel="noopener" class="img-cell"><img src="${esc(imgs[0])}" alt="" loading="lazy" />${imgs.length > 1 ? `<span>+${imgs.length - 1}</span>` : ''}</a>` : ''}
              ${pdf ? `<a href="${esc(pdf)}" target="_blank" rel="noopener" class="pdf-link"><span class="news-pdf-icon">PDF</span> ${esc(n.pdf_name || 'เปิดไฟล์')}</a>` : ''}
              ${!imgs.length && !pdf ? '<span class="muted">—</span>' : ''}
            </td>
            <td data-label="ปักหมุด" onclick="event.stopPropagation()">
              <label class="switch small"><input type="checkbox" ${n.pinned ? 'checked' : ''} onchange="toggleNewsPin(${id}, this)" aria-label="ปักหมุด ${esc(n.title)}" /><span class="slider" aria-hidden="true"></span></label>
            </td>
            <td data-label="เผยแพร่เมื่อ" class="cell-sub" title="${esc(new Date(n.created_at).toLocaleString('th-TH'))}">${esc(timeAgo(n.created_at))}</td>
            <td class="row-actions" onclick="event.stopPropagation()">
              <button class="btn-ghost btn-sm" onclick="openNewsDrawer(${id})">แก้ไข</button>
              <button class="btn-ghost btn-sm danger-text" onclick="adminDeleteNews(${id})">ลบ</button>
            </td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>`
    : emptyState('📢', 'ยังไม่มีประกาศ', 'กด "+ เพิ่มประกาศ" เพื่อแจ้งข่าวถึงลูกค้า');
}

function newsFormData(n, { pinned = n.pinned } = {}) {
  const form = new FormData();
  form.append('title', n.title);
  form.append('body', n.body || '');
  form.append('pinned', pinned ? '1' : '0');
  return form;
}

async function toggleNewsPin(id, input) {
  const n = newsItems.find(x => Number(x.id) === id);
  if (!n) return;
  input.disabled = true;
  try {
    await adminApi('PUT', `/api/admin/announcements/${encodeURIComponent(id)}`, newsFormData(n, { pinned: input.checked }));
    toast(input.checked ? 'ปักหมุดประกาศแล้ว' : 'เลิกปักหมุดแล้ว');
    await loadNews();
    renderAdminNews();
  } catch (e) {
    input.checked = !input.checked;
    toast(e.message, 'error');
  } finally {
    if (input.isConnected) input.disabled = false;
  }
}

function renderCurrentPdf(n) {
  const box = byId('nf-current-pdf');
  if (!box) return;
  const pdf = n && !newsRemovePdf ? safePdfUrl(n.pdf_url) : null;
  box.hidden = !pdf;
  box.innerHTML = pdf ? `
    <span class="news-pdf-icon">PDF</span>
    <a href="${esc(pdf)}" target="_blank" rel="noopener">${esc(n.pdf_name || 'เอกสาร.pdf')}</a>
    <span class="muted">(ไฟล์แนบเดิม)</span>
    <button type="button" class="btn-ghost btn-sm danger-text" onclick="newsRemovePdf = true; drawerDirty = true; renderCurrentPdf(null)">เอาไฟล์ออก</button>` : '';
}

function openNewsDrawer(id = null) {
  const n = id ? newsItems.find(x => Number(x.id) === id) : null;
  newsRemovePdf = false;
  const body = `
    <form id="news-form" class="form" novalidate onsubmit="event.preventDefault(); adminSaveNews(${n ? Number(n.id) : 'null'})">
      ${formField({ id: 'nf-title', label: 'หัวข้อ', value: n?.title || '', max: 150, required: true, hint: 'สั้น ชัด เช่น "ปิดปรับปรุงห้อง C วันที่ 5 ธ.ค."' })}
      <label class="form-field" for="nf-body">
        <span class="form-label">รายละเอียด</span>
        <textarea id="nf-body" class="field" rows="6" maxlength="5000" placeholder="เขียนเหมือนคุยกับลูกค้า เช่น ช่วงนี้ห้อง C ขอปิดเปลี่ยนชุดกลองใหม่ 1 วันนะครับ">${esc(n?.body || '')}</textarea>
        <span class="form-hint"><span class="counter" data-for="nf-body"></span></span>
      </label>
      <div class="form-field">
        <span class="form-label">รูปภาพ</span>
        <div class="img-drop" id="nf-drop" tabindex="0" role="button" aria-describedby="nf-images-hint nf-images-err"
             onclick="byId('nf-images').click()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();byId('nf-images').click()}">
          <span class="img-drop-icon" aria-hidden="true">🖼️</span>
          <b>ลากรูปมาวางที่นี่</b>
          <span>หรือ <u>คลิกเพื่อเลือกรูป</u> · กด Ctrl+V วางรูปที่คัดลอกไว้ก็ได้</span>
        </div>
        <input type="file" id="nf-images" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onchange="nfAddFiles(this.files); this.value = ''" />
        <div class="img-thumbs" id="nf-thumbs"></div>
        <span class="form-hint" id="nf-images-hint">ไม่บังคับ · สูงสุด ${NF_MAX_IMAGES} รูป · JPG, PNG, WEBP, GIF · รูปใหญ่จะย่อให้อัตโนมัติ</span>
        <span class="form-error-inline" id="nf-images-err" role="alert"></span>
        <div class="file-current" id="nf-current-pdf" hidden></div>
      </div>
      <label class="check-row"><input type="checkbox" id="nf-pinned" ${n?.pinned ? 'checked' : ''} /> 📌 ปักหมุดไว้บนสุด (แสดงเป็นแถบบนหน้าหลัก)</label>
      <button type="submit" hidden></button>
    </form>`;
  openDrawer(n ? 'แก้ไขประกาศ' : 'เพิ่มประกาศใหม่', body, `
    ${n ? `<button class="btn-ghost danger-text push-left" onclick="adminDeleteNews(${Number(n.id)})">ลบประกาศ</button>` : ''}
    <button class="btn-secondary" onclick="closeDrawer()">ยกเลิก</button>
    <button class="btn-primary" id="nf-save" onclick="adminSaveNews(${n ? Number(n.id) : 'null'})">${n ? 'บันทึก' : 'เผยแพร่'}</button>`);
  renderCurrentPdf(n);
  nfSetImages(n ? newsImages(n).map(url => ({ url })) : []);
  updateCounters();
}

// ---------- รูปภาพในฟอร์มประกาศ: ลากวาง / คลิกเลือก / Ctrl+V ----------
const NF_MAX_IMAGES = 6;
const NF_MAX_BYTES  = 5 * 1024 * 1024;
let nfImages = [];   // [{ url } = รูปเดิม | { file, preview } = รูปใหม่]

function nfSetImages(list) {
  nfImages.forEach(i => i.preview && URL.revokeObjectURL(i.preview));
  nfImages = list;
  renderNfThumbs();
}

function renderNfThumbs() {
  const box = byId('nf-thumbs');
  if (!box) return;
  box.innerHTML = nfImages.map((img, i) => `
    <figure class="img-thumb">
      <img src="${esc(img.url || img.preview)}" alt="รูปที่ ${i + 1}" />
      <button type="button" class="img-thumb-del" onclick="nfRemoveImage(${i})" aria-label="เอารูปที่ ${i + 1} ออก">✕</button>
      ${i === 0 && nfImages.length > 1 ? '<span class="img-thumb-tag">รูปแรก</span>' : ''}
    </figure>`).join('');
  const full = nfImages.length >= NF_MAX_IMAGES;
  byId('nf-drop').classList.toggle('full', full);
  byId('nf-drop').querySelector('b').textContent = full ? `ครบ ${NF_MAX_IMAGES} รูปแล้ว` : nfImages.length ? 'ลากรูปมาเพิ่มได้อีก' : 'ลากรูปมาวางที่นี่';
}

function nfRemoveImage(i) {
  const [img] = nfImages.splice(i, 1);
  if (img?.preview) URL.revokeObjectURL(img.preview);
  drawerDirty = true;
  renderNfThumbs();
}

// รูปใหญ่ (เช่น ถ่ายจากมือถือ) → ย่อด้านยาวเหลือ 1920px ก่อนอัปโหลด เร็วขึ้นและไม่ติดลิมิต 5MB
async function nfShrink(file) {
  if (file.type === 'image/gif' || file.size < 1.5 * 1024 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

async function nfAddFiles(fileList) {
  if (!byId('nf-thumbs')) return;
  const files = [...(fileList || [])];
  const images = files.filter(f => /^image\/(jpeg|png|webp|gif)$/.test(f.type));
  const err = byId('nf-images-err');
  err.textContent = '';
  const problems = [];
  if (images.length < files.length) problems.push('แนบได้เฉพาะรูป JPG, PNG, WEBP หรือ GIF');
  const room = NF_MAX_IMAGES - nfImages.length;
  if (images.length > room) problems.push(`แนบได้สูงสุด ${NF_MAX_IMAGES} รูป${room > 0 ? ` (เพิ่มได้อีก ${room} รูป)` : ''}`);
  for (const f of images.slice(0, Math.max(0, room))) {
    const file = await nfShrink(f);
    if (file.size > NF_MAX_BYTES) { problems.push(`"${f.name}" ใหญ่เกิน 5MB`); continue; }
    nfImages.push({ file, preview: URL.createObjectURL(file) });
    drawerDirty = true;
  }
  err.textContent = problems.join(' · ');
  renderNfThumbs();
}

// ลากรูปมาวางตรงไหนก็ได้ในแผงแก้ไขประกาศ · วางรูปจากคลิปบอร์ด (Ctrl+V)
document.addEventListener('dragover', e => {
  if (!byId('nf-drop') || !e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  byId('nf-drop').classList.add('drag');
});
document.addEventListener('dragleave', e => {
  if (byId('nf-drop') && !e.relatedTarget) byId('nf-drop').classList.remove('drag');
});
document.addEventListener('drop', e => {
  if (!byId('nf-drop') || !e.dataTransfer?.files?.length) return;
  e.preventDefault();
  byId('nf-drop').classList.remove('drag');
  nfAddFiles(e.dataTransfer.files);
});
document.addEventListener('paste', e => {
  if (!byId('nf-drop')) return;
  const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
  if (!files.length) return;
  e.preventDefault();
  nfAddFiles(files);
});

async function adminSaveNews(id) {
  clearFieldErrors();
  const title = val('nf-title');
  if (!title) return fieldError('nf-title', 'กรุณาใส่หัวข้อ');

  const form = new FormData();
  form.append('title', title);
  form.append('body', val('nf-body'));
  form.append('pinned', byId('nf-pinned').checked ? '1' : '0');
  if (id) form.append('keep_images', JSON.stringify(nfImages.filter(i => i.url).map(i => i.url)));
  nfImages.filter(i => i.file).forEach(i => form.append('images', i.file, i.file.name));
  if (id && newsRemovePdf) form.append('remove_pdf', '1');

  await runAction(byId('nf-save'), 'กำลังบันทึก…', async () => {
    await adminApi(id ? 'PUT' : 'POST', '/api/admin/announcements' + (id ? '/' + encodeURIComponent(id) : ''), form);
    toast(id ? 'บันทึกประกาศแล้ว' : 'เผยแพร่ประกาศแล้ว');
    closeDrawer(true);
    await loadNews();
    renderAdminNews();
  });
}

async function adminDeleteNews(id) {
  const n = newsItems.find(x => Number(x.id) === id);
  if (!n) return;
  const c = await askConfirm({
    title: 'ลบประกาศนี้?',
    message: `"${n.title}"${newsImages(n).length ? ' และรูปที่แนบไว้' : ''}${n.pdf_url ? ' และไฟล์ PDF ที่แนบไว้' : ''} จะถูกลบถาวร ลูกค้าจะไม่เห็นอีก`,
    confirmText: 'ลบประกาศ', danger: true
  });
  if (!c.ok) return;
  try {
    await adminApi('DELETE', `/api/admin/announcements/${encodeURIComponent(id)}`);
    toast('ลบประกาศแล้ว');
    closeDrawer(true);
    await loadNews();
    renderAdminNews();
  } catch (e) {
    toast(e.message, 'error');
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
  byId('slip-modal-img').src = url;
  byId('slip-modal-open').href = url;
  byId('slip-modal').style.display = 'flex';
  byId('slip-modal').querySelector('.btn-primary').focus();
}

function closeSlipModal() {
  byId('slip-modal').style.display = 'none';
  byId('slip-modal-img').src = '';
}
