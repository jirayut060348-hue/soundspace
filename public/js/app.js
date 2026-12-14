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

// ==================== THEME (สีหลักของเว็บ — แอดมินเลือกได้) ====================
const DEFAULT_THEME = '#5F56C9';
// [สี, ชื่อ, กลุ่ม] — โทนสบายตา = สีหม่น ความอิ่มตัวต่ำ ไม่แสบตาเวลาดูนาน ๆ
const THEME_PRESETS = [
  ['#557A66', 'เขียวเสจ', 'soft'], ['#4E6E8E', 'ฟ้าหม่น', 'soft'], ['#6E6399', 'ลาเวนเดอร์', 'soft'], ['#9A5468', 'กุหลาบหม่น', 'soft'],
  ['#A35D45', 'ส้มดินเผา', 'soft'], ['#7D6250', 'มอคค่า', 'soft'], ['#5F6F45', 'เขียวมะกอก', 'soft'], ['#5B6770', 'เทาฟ้า', 'soft'],
  ['#5F56C9', 'ม่วง (เริ่มต้น)', 'vivid'], ['#2563EB', 'น้ำเงิน', 'vivid'], ['#0E7C86', 'เขียวอมฟ้า', 'vivid'], ['#15803D', 'เขียว', 'vivid'],
  ['#C2410C', 'ส้ม', 'vivid'], ['#C8333F', 'แดง', 'vivid'], ['#C2417F', 'ชมพู', 'vivid'], ['#8A5A2B', 'น้ำตาล', 'vivid'], ['#3F4656', 'เทาเข้ม', 'vivid']
];
const THEME_GROUPS = { soft: 'โทนสบายตา · แนะนำสำหรับดูนาน ๆ', vivid: 'โทนสด' };
const THEME_VAR_NAMES = ['--brand', '--brand-dark', '--brand-deep', '--brand-g1', '--brand-g0', '--brand-light', '--brand-hover',
  '--brand-soft', '--brand-line', '--brand-50', '--brand-tint', '--brand-wash', '--brand-rgb', '--brand-dark-rgb', '--bg'];
const isHex = h => /^#[0-9a-f]{6}$/i.test(h || '');
const hexToRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
const mixRgb = (c, to, t) => c.map((v, i) => v + (to[i] - v) * t);
function luminance(c) {
  const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrastWithWhite = c => 1.05 / (luminance(c) + 0.05);

// สีที่เลือก → ชุดสีทั้งหมดของเว็บ (เข้ม/อ่อน/พื้นจาง) · vars = null คือใช้สีเดิมใน CSS
// สีที่อ่อนเกินไปจะถูกทำให้เข้มขึ้นจนตัวหนังสือสีขาวบนปุ่มอ่านได้ (contrast ≥ 4.5:1 ตาม WCAG)
function themeVars(hex) {
  hex = isHex(hex) ? hex.toUpperCase() : DEFAULT_THEME;
  if (hex === DEFAULT_THEME) return { base: hex, vars: null };
  const W = [255, 255, 255], K = [0, 0, 0];
  let c = hexToRgb(hex);
  for (let i = 0; i < 40 && contrastWithWhite(c) < 4.6; i++) c = mixRgb(c, K, 0.05);
  const dark = mixRgb(c, K, 0.37);
  const m = (to, t) => rgbToHex(mixRgb(c, to, t));
  return {
    base: rgbToHex(c),
    vars: {
      '--brand': rgbToHex(c), '--brand-dark': rgbToHex(dark), '--brand-deep': m(K, 0.26),
      '--brand-g1': m(W, 0.12), '--brand-g0': m(W, 0.16), '--brand-light': m(W, 0.2), '--brand-hover': m(W, 0.3),
      '--brand-soft': m(W, 0.5), '--brand-line': m(W, 0.65), '--brand-50': m(W, 0.9), '--brand-tint': m(W, 0.93),
      '--brand-wash': m(W, 0.955),
      // พื้นหลังหน้า: ขาวนวลอมสีธีมนิดเดียว — ไม่ขาวจ้า กลมกลืนกับสีที่เลือก
      '--bg': rgbToHex(mixRgb([246, 245, 241], c, 0.045)),
      '--brand-rgb': c.map(Math.round).join(', '), '--brand-dark-rgb': dark.map(Math.round).join(', ')
    }
  };
}

// ใส่สีให้ทั้งหน้า · persist = จำไว้ใช้ตอนเปิดเว็บครั้งหน้า (สคริปต์ใน <head> ใส่ให้ก่อนวาดหน้า)
function applyTheme(hex, { persist = false } = {}) {
  const { base, vars } = themeVars(hex);
  const st = document.documentElement.style;
  for (const k of THEME_VAR_NAMES) vars ? st.setProperty(k, vars[k]) : st.removeProperty(k);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', vars ? vars['--brand-light'] : '#7F77DD');
  if (persist) {
    try { vars ? localStorage.setItem('themeVars', JSON.stringify(vars)) : localStorage.removeItem('themeVars'); } catch { /* โหมดส่วนตัว */ }
  }
  return base;
}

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
  loadPayImages();
  loadSitePopup();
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
  // แอดมินกำลังลองสีอยู่ → ไม่ทับสีที่กำลังดูตัวอย่าง
  if (!themePreviewing()) applyTheme(CFG.theme_color, { persist: true });
  renderContact();
  if (currentPage === 'forgot-password') applyForgotMailState();
  renderDateStrip();
}

// ==================== CONTACT (ช่องทางติดต่อร้าน) ====================
const openHoursText = () => `ทุกวัน ${hh(CFG.open_hour)}–${hh(CFG.close_hour)} น.`;
const httpHref = u => (/^https?:\/\//i.test(u || '') ? u : '');
const lineHref = id => id.startsWith('@')
  ? 'https://line.me/R/ti/p/' + encodeURIComponent(id)
  : 'https://line.me/ti/p/~' + encodeURIComponent(id);

// ช่องทางที่ร้านตั้งไว้ → รายการพร้อมลิงก์ (ช่องว่าง = ไม่แสดง)
function contactChannels(c = CFG.contact || {}) {
  const list = [];
  if (c.phone) list.push({ key: 'phone', icon: '📞', label: 'โทรศัพท์', value: c.phone, href: 'tel:' + c.phone.replace(/[^\d+]/g, ''), action: 'โทรเลย' });
  if (c.line) list.push({ key: 'line', icon: '💬', label: 'LINE', value: c.line, href: lineHref(c.line), action: 'เพิ่มเพื่อน' });
  if (c.facebook) {
    const url = httpHref(c.facebook) || 'https://www.facebook.com/' + encodeURIComponent(c.facebook);
    const shown = httpHref(c.facebook) ? c.facebook.replace(/^https?:\/\/(www\.|m\.)?/i, '').replace(/\/$/, '') : c.facebook;
    list.push({ key: 'facebook', icon: '📘', label: 'Facebook', value: shown, href: url, action: 'เปิดเพจ' });
  }
  if (c.instagram) list.push({ key: 'instagram', icon: '📷', label: 'Instagram', value: '@' + c.instagram, href: 'https://www.instagram.com/' + encodeURIComponent(c.instagram), action: 'ดูโปรไฟล์' });
  if (c.email) list.push({ key: 'email', icon: '✉️', label: 'อีเมล', value: c.email, href: 'mailto:' + c.email, action: 'ส่งอีเมล' });
  if (c.address || httpHref(c.map_url)) {
    list.push({ key: 'address', icon: '📍', label: 'ที่ตั้งร้าน', value: c.address || 'ดูตำแหน่งร้านบนแผนที่', href: httpHref(c.map_url), action: 'เปิดแผนที่' });
  }
  return list;
}

// ข้อความสั้นในการ์ดการจอง/การเช่า: "โทร 08x · LINE @xx" เป็นลิงก์กดได้
function contactInlineHtml() {
  const parts = contactChannels().filter(ch => ch.key === 'phone' || ch.key === 'line')
    .map(ch => `<a href="${esc(ch.href)}"${ch.key === 'line' ? ' target="_blank" rel="noopener"' : ''}>${ch.key === 'phone' ? 'โทร' : 'LINE'} ${esc(ch.value)}</a>`);
  return parts.length ? ' ' + parts.join(' · ') : ' (<a href="#contact">ดูช่องทางติดต่อ</a>)';
}

function renderContact() {
  const c = CFG.contact || {};
  const channels = contactChannels(c);
  const hours = c.hours || openHoursText();

  // หน้าลืมรหัสผ่าน
  const short = [c.phone && `โทร ${c.phone}`, c.line && `LINE ${c.line}`].filter(Boolean).join(' · ');
  byId('login-contact').textContent = short ? `(${short})` : '';

  // หน้า "ติดต่อเรา"
  const card = ch => `
    <article class="contact-card">
      <span class="contact-ico" aria-hidden="true">${ch.icon}</span>
      <div class="contact-body">
        <span class="contact-label">${esc(ch.label)}</span>
        <b class="contact-value">${esc(ch.value)}</b>
      </div>
      ${ch.href ? `<a class="btn-primary btn-sm contact-go" href="${esc(ch.href)}"${ch.key === 'phone' || ch.key === 'email' ? '' : ' target="_blank" rel="noopener"'}
          aria-label="${esc(ch.action + ' ' + ch.label)}">${esc(ch.action)}</a>` : ''}
    </article>`;
  byId('contact-list').innerHTML = (channels.length
    ? channels.map(card).join('')
    : emptyState('📭', 'ร้านยังไม่ได้ใส่ช่องทางติดต่อ', 'แวะมาที่ร้านได้ตามเวลาทำการด้านล่าง'))
    + card({ key: 'hours', icon: '🕘', label: 'เวลาทำการ', value: hours });

  // ท้ายเว็บ
  byId('footer-hours').textContent = 'เปิด' + hours.replace(/^เปิด/, '');
  byId('footer-links').innerHTML = channels.map(ch => ch.href
    ? `<a href="${esc(ch.href)}"${ch.key === 'phone' || ch.key === 'email' ? '' : ' target="_blank" rel="noopener"'}><span aria-hidden="true">${ch.icon}</span> ${esc(ch.key === 'address' ? 'แผนที่ร้าน' : ch.value)}</a>`
    : `<span><span aria-hidden="true">${ch.icon}</span> ${esc(ch.value)}</span>`).join('')
    + `<a href="#contact" class="footer-more">ช่องทางติดต่อทั้งหมด ›</a>`;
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
    if (currentPage !== 'rentals') loadMyRentals();   // หน้าเช่าโหลดเองอยู่แล้ว
  } catch { /* เซิร์ฟเวอร์ปิดอยู่ ใช้ข้อมูลเดิมไปก่อน */ }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// ==================== ROUTING (#hash → ปุ่มย้อนกลับของเบราว์เซอร์ใช้ได้ / แชร์ลิงก์ได้) ====================
const PAGES = ['home', 'login', 'register', 'change-password', 'forgot-password', 'reset-password', 'history', 'rentals', 'contact', 'admin'];
const AUTH_PAGES = ['login', 'register', 'change-password', 'forgot-password', 'reset-password'];
const PAGE_TITLES = {
  home: 'จองห้องซ้อม', login: 'เข้าสู่ระบบ', register: 'สมัครสมาชิก',
  'change-password': 'เปลี่ยนรหัสผ่าน', 'forgot-password': 'ลืมรหัสผ่าน', 'reset-password': 'ตั้งรหัสผ่านใหม่',
  history: 'การจองของฉัน', rentals: 'เช่าเครื่องดนตรี', contact: 'ติดต่อเรา', admin: 'ผู้ดูแล'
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
  if (!PAGES.includes(name)) name = 'home';   // ลิงก์ที่ไม่รู้จัก (รวม #news / #doc เดิม) → หน้าหลัก

  if (NEED_LOGIN[name] && !token) { afterLogin = name; loginMsg = NEED_LOGIN[name]; return replaceHash('login'); }
  if (name === 'admin' && currentUser?.role !== 'admin') return replaceHash('home');
  if ((name === 'login' || name === 'register') && token) return replaceHash('home');

  if (AUTH_PAGES.includes(name)) {
    if (!afterLogin && currentPage && !AUTH_PAGES.includes(currentPage)) afterLogin = currentPage;
  } else {
    afterLogin = null;
    loginMsg = '';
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
  if (name !== 'admin') revertThemePreview();
  byId('site-footer').hidden = name === 'admin';
  syncAdminNav();
  closeUserMenu();
  closeNotifPanel();
  if (changed) window.scrollTo(0, 0);

  if (name === 'home' && changed && roomsList.length) loadAvailability({ quiet: true });
  if (name === 'home') maybeShowSitePopup(); else closeSitePopup({ silent: true });
  if (name === 'history') loadHistory();
  if (name === 'rentals') openRentalsPage(arg, changed);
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

// ==================== ANIMATION ====================
// รายการที่โหลดใหม่ค่อย ๆ ลอยขึ้นทีละใบ — ใช้ Web Animations กับ element ชุดปัจจุบันเท่านั้น
// วาดซ้ำ (เช่นกดเลือกห้อง) จะได้ element ใหม่ที่ไม่มีแอนิเมชัน จึงไม่กระตุกเล่นซ้ำ
const REDUCE_MOTION = matchMedia('(prefers-reduced-motion: reduce)');

function playEnter(el, { step = 45, max = 10 } = {}) {
  if (!el || REDUCE_MOTION.matches || !Element.prototype.animate) return;
  [...el.children].slice(0, 40).forEach((child, i) => child.animate(
    [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
    { duration: 380, delay: Math.min(i, max) * step, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }
  ));
}

function playSlotsEnter() {
  document.querySelectorAll('#time-body .time-grid').forEach(g => playEnter(g, { step: 20, max: 14 }));
}

// ==================== NAVBAR ====================
function updateNavbar() {
  const loggedIn = !!token;
  byId('btn-login').hidden = loggedIn;
  byId('user-menu').hidden = !loggedIn;
  byId('nav-admin').hidden = !(loggedIn && currentUser?.role === 'admin');
  byId('nav-admin-group').hidden = byId('nav-admin').hidden;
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
  const r = token ? RENT.my.filter(rentalNeedsSlip).length : 0;
  const rdot = byId('nav-rent-pending');
  rdot.hidden = !r;
  rdot.textContent = r;
  rdot.title = r ? `มี ${r} การเช่าที่ยังไม่ได้แนบสลิปมัดจำ` : '';
}

// ==================== การแจ้งเตือน (กระดิ่ง) ====================
// ลูกค้า: ร้านยกเลิกการจอง · แอดมิน: จองใหม่ / ส่งสลิป / ลูกค้ายกเลิก
// เซิร์ฟเวอร์สร้างแจ้งเตือนไว้ · เว็บเช็กทุก 1 นาทีและตอนกลับมาที่แท็บนี้
const NOTIF = { items: [], unread: 0, timer: null, loading: false };
const NOTIF_POLL_MS = 60 * 1000;
const notifSeenKey = () => 'notifSeen:' + (currentUser?.id ?? '');
const NOTIF_ICON = {
  booking_confirmed: '✅',
  booking_cancelled: '❌',
  admin_new_booking: '🎸',
  admin_slip_uploaded: '📎',
  admin_user_cancelled: '↩️',
  rental_confirmed: '✅',
  rental_cancelled: '❌',
  rental_returned: '💰',
  admin_new_rental: '🎸',
  admin_rental_slip: '📎',
  admin_rental_cancelled: '↩️'
};
const isAdminNotice = n => String(n?.type || '').startsWith('admin_');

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
  const newOnes = NOTIF.items.filter(n => !n.read_at && Number(n.id) > seen);
  if (!NOTIF.items.length) return;
  localStorage.setItem(notifSeenKey(), Math.max(seen, ...NOTIF.items.map(n => Number(n.id))));
  if (!newOnes.length) return;
  if (currentPage === 'history') loadHistory();
  if (newOnes.some(n => n.rental_id)) loadMyRentals();

  // ร้านยืนยันการจอง → เด้งป๊อปอัป "จองห้องสำเร็จแล้ว!" (เรื่องอื่นยังแจ้งด้วย toast เหมือนเดิม)
  const confirmed = newOnes.filter(n => n.type === 'booking_confirmed');
  if (confirmed.length) showBookedModal(confirmed);
  const fresh = newOnes.filter(n => n.type !== 'booking_confirmed');
  if (!fresh.length) return;
  const forAdmin = fresh.some(isAdminNotice);
  const allCancelled = fresh.every(n => /_cancelled$/.test(n.type));
  const msg = fresh.length === 1 ? fresh[0].title
    : forAdmin || !allCancelled ? `มีแจ้งเตือนใหม่ ${fresh.length} รายการ` : `ร้านยกเลิกการจอง/การเช่าของคุณ ${fresh.length} รายการ`;
  const tone = forAdmin ? 'info' : fresh.some(n => /_cancelled$/.test(n.type)) ? 'error' : 'success';
  toast(msg, tone, { label: 'ดูรายละเอียด', fn: () => openNotification(fresh[0].id) });
  // แอดมินเปิดหน้าจัดการอยู่ → ดึงข้อมูลใหม่ให้รายการจอง/คิวสลิปตรงกับแจ้งเตือน
  if (forAdmin && currentPage === 'admin') loadAdmin({ quiet: true });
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
      <span class="notif-icon" aria-hidden="true">${NOTIF_ICON[n.type] || '🔔'}</span>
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
  // แจ้งเตือนของแอดมิน → ไปหน้าจัดการ แล้วเปิดรายละเอียดการจองนั้น
  if (isAdminNotice(n) && n.rental_id) {
    ADMIN.openRentalAfterLoad = Number(n.rental_id);
    sessionStorage.setItem('adminTab', 'rentals');
    if (currentPage === 'admin') { setAdminTab('rentals'); loadAdmin({ quiet: true }); }
    else showPage('admin');
    return;
  }
  // แจ้งเตือนเรื่องการเช่าของลูกค้า → หน้าเช่าเครื่องดนตรี แล้วเลื่อนไปที่การเช่านั้น
  if (n?.rental_id) {
    RENT.focus = Number(n.rental_id);
    showPage('rentals', 'my');
    return;
  }
  if (isAdminNotice(n)) {
    ADMIN.openAfterLoad = n.booking_id ? Number(n.booking_id) : null;
    if (currentPage === 'admin') loadAdmin({ quiet: true });
    else showPage('admin');
    return;
  }
  HIST.filter = n?.type === 'booking_cancelled' ? 'cancelled' : n?.type === 'booking_confirmed' ? 'upcoming' : HIST.filter;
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

// ---------- ป๊อปอัป "จองห้องสำเร็จแล้ว!" ----------
// list = แจ้งเตือน booking_confirmed ที่เพิ่งเข้ามา (ใหม่สุดก่อน) — แสดงรายการล่าสุด ที่เหลือบอกเป็นจำนวน
const BOOKED = { list: [] };

function showBookedModal(list) {
  BOOKED.list = list;
  const n = list[0];
  const code = String(n.title || '').match(/SND-[A-Z0-9]+/)?.[0] || '';
  const [room = '', date = '', time = ''] = String(n.body || '').split(' · ');
  const rows = [['รหัสการจอง', code], ['ห้อง', room], ['วันที่', date], ['เวลา', time]].filter(([, v]) => v);
  byId('booked-detail').innerHTML = rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  const more = byId('booked-more');
  more.hidden = list.length < 2;
  more.textContent = list.length > 1 ? `และยืนยันแล้วอีก ${list.length - 1} รายการ ดูได้ในหน้าการจองของฉัน` : '';
  byId('booked-view').onclick = () => { closeBookedModal(); openNotification(Number(n.id)); };
  if (!byId('site-popup').hidden) closeSitePopup({ silent: true, keepUnseen: true });
  byId('booked-modal').hidden = false;
  byId('booked-view').focus();
}

// ปิด = ลูกค้ารับทราบแล้ว → นับเป็นอ่านแล้ว
function closeBookedModal() {
  byId('booked-modal').hidden = true;
  markNotificationsRead(BOOKED.list);
  BOOKED.list = [];
  maybeShowSitePopup();   // ป๊อปอัปรูปหน้าแรกที่ถูกเลื่อนไว้ แสดงต่อได้
}

// แจ้งเตือนที่ยังไม่อ่านของการจองนี้ (ใช้ติดป้าย "ใหม่" ในหน้าการจองของฉัน)
const unreadNoticeFor = bookingId => NOTIF.items.filter(n => !n.read_at && Number(n.booking_id) === Number(bookingId));

// ==================== เวลาแบบอ่านง่าย ====================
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

// ==================== ป๊อปอัปรูปภาพหน้าแรก ====================
// รูปเต็ม ๆ บนพื้นหลังมืด แตะตรงไหนก็ได้เพื่อปิด · แสดงครั้งเดียวต่อการเปิดเว็บ (sessionStorage)
// แอดมินเปลี่ยนรูป/เปิดใหม่ → version เปลี่ยน → ลูกค้าเห็นอีกครั้ง
const SITEPOP = { data: null, returnFocus: null, preview: false };
const popupSeenKey = v => 'popupSeen:' + v;

async function loadSitePopup() {
  try {
    const res = await fetch(API + '/api/popup');
    SITEPOP.data = res.ok ? await res.json() : null;
  } catch { SITEPOP.data = null; }
  maybeShowSitePopup();
}

function sitePopupBlocked() {
  return !byId('pay-modal').hidden || !byId('paid-modal').hidden || !byId('booked-modal').hidden || !byId('drawer').hidden ||
    byId('confirm-dialog').style.display === 'flex' || byId('slip-modal').style.display === 'flex';
}

function maybeShowSitePopup() {
  const p = SITEPOP.data;
  if (!p?.enabled || !p.image_url || currentPage !== 'home' || !byId('site-popup').hidden || sitePopupBlocked()) return;
  if (sessionStorage.getItem(popupSeenKey(p.version))) return;
  showSitePopup(p.image_url);
}

function showSitePopup(url, { preview = false } = {}) {
  const pop = byId('site-popup');
  const img = byId('site-popup-img');
  SITEPOP.preview = preview;
  // รอรูปโหลดเสร็จก่อนค่อยเด้ง — ไม่ให้เห็นกล่องว่าง ๆ · รูปเสีย = ไม่แสดง
  img.onload = () => {
    // ระหว่างรอรูป มีกล่องอื่นเด้งขึ้นมาก่อน (เช่น "จองห้องสำเร็จแล้ว") → ไม่ซ้อน ไว้แสดงหลังปิดกล่องนั้น
    if (!preview && (currentPage !== 'home' || sitePopupBlocked())) return;
    SITEPOP.returnFocus = document.activeElement;
    pop.hidden = false;
    document.body.classList.add('no-scroll');
    requestAnimationFrame(() => pop.classList.add('open'));
    pop.focus({ preventScroll: true });
  };
  img.onerror = () => { img.onload = null; };
  img.src = url;
}

// keepUnseen = ถูกกล่องอื่นแทรก (ลูกค้ายังไม่ได้ดูจริง) → ไม่จำว่าเห็นแล้ว จะขึ้นใหม่หลังกล่องนั้นปิด
function closeSitePopup({ silent = false, keepUnseen = false } = {}) {
  const pop = byId('site-popup');
  if (pop.hidden) return;
  pop.classList.remove('open');
  pop.hidden = true;
  document.body.classList.remove('no-scroll');
  if (!keepUnseen && !SITEPOP.preview && SITEPOP.data?.version) sessionStorage.setItem(popupSeenKey(SITEPOP.data.version), '1');
  SITEPOP.preview = false;
  if (!silent) SITEPOP.returnFocus?.focus?.({ preventScroll: true });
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
  loadMyRentals();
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
  RENT.my = [];
  HIST.filter = null;
  stopNotifications();
  if (currentPage === 'rentals') renderMyRentals();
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
  if (!quiet) { playEnter(byId('rooms-grid')); playSlotsEnter(); }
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
  if (changed) { playSlotsEnter(); smoothScroll(byId('time-section')); }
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
const PAY = { id: null, code: '', price: null, deadline: 0, hasSlip: false, file: null, url: null, timer: null, fresh: false, kind: 'booking' };
const SLIP_MIME = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
// หน้าต่างโอนเงินใช้ร่วมกัน: จองห้อง (จ่ายเต็ม) และเช่าเครื่องดนตรี (จ่ายมัดจำ)
const payBase = () => (PAY.kind === 'rental' ? '/api/rentals' : '/api/bookings');

function openPayModal({ id, code, price, createdAt, when = '', fresh = false, hasSlip = false, kind = 'booking' }) {
  Object.assign(PAY, { id, code, price, fresh, hasSlip, kind, deadline: new Date(createdAt).getTime() + CFG.slip_deadline_minutes * 60000 });
  const rental = kind === 'rental';
  byId('pay-kicker').textContent = fresh ? (rental ? 'จองเช่าสำเร็จ · เหลือขั้นตอนสุดท้าย' : 'จองสำเร็จ · เหลือขั้นตอนสุดท้าย') : hasSlip ? 'ส่งสลิปใหม่' : 'แนบสลิปการโอนเงิน';
  byId('pay-title').textContent = hasSlip ? 'เปลี่ยนรูปสลิป' : rental ? 'โอนมัดจำแล้วแนบสลิป' : 'โอนเงินแล้วแนบสลิป';
  byId('pay-when-label').textContent = rental ? 'เครื่อง / วันที่' : 'ห้อง / เวลา';
  byId('pay-amount-label').textContent = rental ? 'มัดจำที่ต้องโอน' : 'ยอดที่ต้องโอน';
  byId('pay-note').textContent = rental
    ? 'แนบสลิปภายหลังได้ที่ "การเช่าของฉัน" ก่อนหมดเวลา · ค่าเช่าชำระที่ร้านวันรับเครื่อง'
    : 'แนบสลิปภายหลังได้ที่เมนู "การจองของฉัน" ก่อนหมดเวลา';
  byId('pay-code').textContent = code;
  byId('pay-amount').textContent = price != null ? baht(price) : '—';
  byId('pay-when').textContent = when;
  byId('pay-when-row').hidden = !when;
  renderPayInfo();
  renderPayImages();
  loadPayImages().then(renderPayImages);   // เผื่อแอดมินเพิ่งเปลี่ยนรูป
  loadPayQr(id);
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

// รูปที่แอดมินใส่ไว้ (เช่น QR พร้อมเพย์) — แตะเพื่อเปิดรูปเต็มในแท็บใหม่ บันทึกไปสแกนได้
let payImages = [];
async function loadPayImages() {
  try {
    const res = await fetch(API + '/api/pay-images', { cache: 'no-store' });
    if (res.ok) payImages = await res.json();
  } catch { /* ใช้ชุดเดิม */ }
}

function renderPayImages() {
  const box = byId('pay-images');
  box.hidden = !payImages.length;
  box.classList.toggle('single', payImages.length === 1);
  box.innerHTML = payImages.map(p => `
    <figure class="pay-image">
      <a href="${esc(p.image_url)}" target="_blank" rel="noopener" aria-label="เปิดรูป${p.caption ? ' ' + esc(p.caption) : ''}ขนาดเต็ม">
        <img src="${esc(p.image_url)}" alt="${esc(p.caption || 'รูปสำหรับชำระเงิน')}" loading="lazy" />
      </a>
      ${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}
    </figure>`).join('');
}

// QR พร้อมเพย์พร้อมยอดเงินของการจองนี้ — เซิร์ฟเวอร์สร้างจากเลขพร้อมเพย์ที่แอดมินตั้งไว้ (ไม่ได้ตั้ง = ซ่อน)
async function loadPayQr(bookingId) {
  const box = byId('pay-qr');
  box.hidden = true;
  box.innerHTML = '';
  let d;
  const base = payBase();
  try { d = await api('GET', `${base}/${encodeURIComponent(bookingId)}/promptpay-qr`); } catch { return; }
  if (base !== payBase()) return;
  if (PAY.id !== bookingId || !d?.enabled) return;   // ผู้ใช้ปิด/เปิดการจองอื่นไปแล้ว
  box.innerHTML = `
    <div class="pay-qr-head"><span class="pp-mark" aria-hidden="true">PromptPay</span> สแกนจ่ายด้วยแอปธนาคาร</div>
    <img src="${d.qr}" alt="QR พร้อมเพย์ ยอด ${esc(baht(d.amount))}" width="220" height="220" />
    <b class="pay-qr-amount">${esc(baht(d.amount))}</b>
    ${d.name ? `<span class="pay-qr-name">${esc(d.name)}</span>` : ''}
    <span class="pay-qr-id mono">พร้อมเพย์ ${esc(d.display_id)}</span>
    <a class="btn-ghost btn-sm" href="${d.qr}" download="promptpay-${esc(PAY.code || 'qr')}.png">⬇ บันทึกรูป QR</a>`;
  box.hidden = false;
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
    await api('POST', `${payBase()}/${encodeURIComponent(PAY.id)}/slip`, form);
    closePayModal({ silent: true });
    if (PAY.kind === 'rental') {
      toast(PAY.hasSlip ? 'เปลี่ยนสลิปมัดจำเรียบร้อยแล้ว' : 'ส่งสลิปมัดจำแล้ว รอร้านตรวจสอบและยืนยัน');
      RENT.focus = PAY.id;
      showPage('rentals', 'my');
      return;
    }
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
    toast(`อย่าลืมแนบสลิปภายใน ${fmtClock(PAY.deadline)} น. ที่${PAY.kind === 'rental' ? ' "การเช่าของฉัน"' : 'เมนู "การจองของฉัน"'}`, 'info');
  if (currentPage === 'history') loadHistory();
  if (currentPage === 'rentals') loadMyRentals();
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
  playEnter(byId('history-list'));
}

function setHistFilter(f) {
  HIST.filter = f;
  renderHistory();
  playEnter(byId('history-list'));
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
  const actions = [];
  if (needsSlip(b)) actions.push(`<button class="btn-primary btn-sm" onclick="payFor(${id})">แนบสลิป</button>`);
  if (slip) actions.push(`<button class="btn-ghost btn-sm" onclick="viewSlip('${esc(slip)}')">ดูสลิป</button>`);
  if (b.status === 'pending' && slip && !hasStarted(b)) actions.push(`<button class="btn-ghost btn-sm" onclick="payFor(${id})">เปลี่ยนสลิป</button>`);
  if (b.status === 'pending' && !hasStarted(b)) actions.push(`<button class="btn-ghost btn-sm danger-text" onclick="cancelBooking(${id})">ยกเลิกการจอง</button>`);
  if (b.status === 'cancelled' || phase === 'past') actions.push(`<button class="btn-ghost btn-sm" onclick="bookAgain(${Number(b.room_id)}, ${Number(b.duration_hrs)})">จองห้องนี้อีกครั้ง</button>`);
  const contactLine = b.status === 'confirmed' && phase === 'upcoming'
    ? `<p class="bc-help">ต้องการยกเลิกหรือเลื่อนเวลา กรุณาติดต่อร้าน${contactInlineHtml()}</p>` : '';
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

// ==================== เช่าเครื่องดนตรี ====================
// ลูกค้าเลือกวันรับ–วันคืน → เลือกเครื่อง → โอนมัดจำแนบสลิป → ร้านยืนยัน (ถือมัดจำไว้) → รับเครื่อง จ่ายค่าเช่าที่ร้าน → คืนเครื่อง ได้มัดจำคืน
const RENT = {
  start: '', end: '', items: [], cat: 'all', seq: 0, loading: false, error: '',
  my: [], myLoaded: false, myError: '', focus: null, resume: null
};
const INST_EMOJI = [
  [/เบส|bass/i, '🎸'], [/กีตาร์|guitar|อูคูเลเล่|ukulele/i, '🎸'], [/คีย์บอร์ด|เปียโน|keyboard|piano|synth/i, '🎹'],
  [/กลอง|คาฮอง|drum|cajon/i, '🥁'], [/ไมค์|ไมโครโฟน|mic/i, '🎤'], [/ไวโอลิน|เชลโล|violin|cello/i, '🎻'],
  [/แซก|ทรัมเป็ต|ฟลุต|เป่า|sax|trumpet|flute/i, '🎷']
];
const instEmoji = (category, name) => (INST_EMOJI.find(([re]) => re.test(`${category || ''} ${name || ''}`)) || [null, '🎶'])[1];
// รูปโปรไฟล์เครื่องดนตรี (อนุญาตเฉพาะไฟล์ในเว็บเราเอง) — ไม่มีรูปใช้ไอคอนแทน
const safeInstImg = url => (/^\/uploads\/instrument\/[\w.-]+$/.test(url || '') ? url : null);
const instPic = i => {
  const img = safeInstImg(i.image_url);
  return img ? `<img src="${esc(img)}" alt="" loading="lazy" />` : instEmoji(i.category, i.name);
};
// จำนวนวันเช่า นับรวมวันรับและวันคืน (ต้องตรงกับ config/rentals.js)
const rentalDaysOf = (s, e) => Math.round((new Date(e + 'T00:00:00') - new Date(s + 'T00:00:00')) / 86400000) + 1;
const rentalNeedsSlip = r => r.status === 'pending' && !r.slip_url && slipDeadlineMs(r) > Date.now();
const unreadRentalNotice = id => NOTIF.items.filter(n => !n.read_at && Number(n.rental_id) === Number(id));
const fmtDay = d => new Date(d + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });

document.addEventListener('DOMContentLoaded', () => {
  byId('rent-start').addEventListener('change', e => { if (e.target.value) setRentDates(e.target.value, null); });
  byId('rent-end').addEventListener('change', e => { if (e.target.value) setRentDates(null, e.target.value); });
  byId('inst-grid').addEventListener('click', e => {
    const b = e.target.closest('[data-rent]');
    if (b && !b.disabled) reserveInstrument(Number(b.dataset.rent));
  });
  byId('rent-cats').addEventListener('click', e => {
    const chip = e.target.closest('[data-cat]');
    if (!chip) return;
    RENT.cat = chip.dataset.cat;
    renderInstruments();
    playEnter(byId('inst-grid'));
  });
});

function openRentalsPage(arg, changed) {
  if (!RENT.start || RENT.start < localDateStr()) {
    RENT.start = localDateStr();
    RENT.end = addDaysStr(RENT.start, 1);
  }
  syncRentDates();
  if (changed || !RENT.items.length) loadInstruments();
  renderMyRentals();
  // มี RENT.focus = renderMyRentals เลื่อนไปที่การเช่านั้นเอง · ไม่มี + มาจากลิงก์ #rentals/my = เลื่อนไปหัวข้อ "การเช่าของฉัน"
  const focus = RENT.focus;
  if (token) loadMyRentals().then(() => { if (!focus && arg === 'my') scrollToMyRentals(); });
}

function scrollToMyRentals() {
  smoothScroll(byId('my-rentals-section'));
}

function setRentDates(start, end) {
  const maxDays = CFG.max_rental_days || 30;
  if (start) {
    // เลื่อนวันรับ → คงจำนวนวันเช่าเดิมไว้ (สะดวกกว่าให้เลือกวันคืนใหม่ทุกครั้ง)
    const days = RENT.start && RENT.end >= RENT.start ? rentalDaysOf(RENT.start, RENT.end) : 2;
    RENT.start = start;
    RENT.end = addDaysStr(start, Math.min(days, maxDays) - 1);
  }
  if (end) RENT.end = end;
  syncRentDates();
  loadInstruments();
}

// ค่าในช่องวันที่ + ขอบเขตที่เลือกได้ + ข้อความสรุป/ข้อผิดพลาด
function syncRentDates() {
  const today = localDateStr();
  const maxDays = CFG.max_rental_days || 30, adv = CFG.max_rental_advance_days || 90;
  const s = byId('rent-start'), e = byId('rent-end');
  s.min = today; s.max = addDaysStr(today, adv); s.value = RENT.start;
  e.min = RENT.start; e.max = addDaysStr(RENT.start, maxDays - 1); e.value = RENT.end;
  const err = RENT.start < today ? 'วันรับเครื่องต้องเป็นวันนี้หรือหลังจากนี้'
    : RENT.start > s.max ? `จองล่วงหน้าได้ไม่เกิน ${adv} วัน`
    : RENT.end < RENT.start ? 'วันคืนต้องไม่ก่อนวันรับเครื่อง'
    : rentalDaysOf(RENT.start, RENT.end) > maxDays ? `เช่าได้ครั้งละไม่เกิน ${maxDays} วัน` : '';
  byId('rent-date-err').textContent = err;
  byId('rent-days-label').textContent = err ? '' : `${fmtDay(RENT.start)} → ${fmtDay(RENT.end)} · ${rentalDaysOf(RENT.start, RENT.end)} วัน`;
  return !err;
}

async function loadInstruments() {
  const seq = ++RENT.seq;
  const valid = syncRentDates();
  RENT.loading = true;
  RENT.error = '';
  renderInstruments();
  try {
    const q = valid ? `?start=${RENT.start}&end=${RENT.end}` : '';
    const items = await api('GET', '/api/rentals/instruments' + q);
    if (seq !== RENT.seq) return;
    RENT.items = items;
    if (!valid) RENT.error = byId('rent-date-err').textContent;
  } catch (e) {
    if (seq !== RENT.seq) return;
    RENT.error = e.message;
  }
  RENT.loading = false;
  renderInstruments();
  playEnter(byId('inst-grid'));
  // เพิ่งเข้าสู่ระบบมาจากการกด "จองเช่า" → ทำต่อให้เลย
  if (RENT.resume && token) {
    const id = RENT.resume;
    RENT.resume = null;
    reserveInstrument(id);
  }
}

function renderInstruments() {
  const grid = byId('inst-grid');
  const cats = [...new Set(RENT.items.map(i => i.category).filter(Boolean))];
  if (RENT.cat !== 'all' && !cats.includes(RENT.cat)) RENT.cat = 'all';
  byId('rent-cats').innerHTML = cats.length > 1 ? [['all', 'ทั้งหมด'], ...cats.map(c => [c, c])].map(([k, label]) =>
    `<button type="button" class="chip${RENT.cat === k ? ' active' : ''}" aria-pressed="${RENT.cat === k}" data-cat="${esc(k)}">${esc(label)}</button>`
  ).join('') : '';

  if (!RENT.items.length) {
    grid.innerHTML = RENT.loading ? '<p class="loading">กำลังโหลด…</p>'
      : RENT.error ? `<div class="inline-error">${esc(RENT.error)} <button class="btn-ghost btn-sm" onclick="loadInstruments()">ลองใหม่</button></div>`
      : emptyState('🎸', 'ยังไม่มีเครื่องดนตรีให้เช่า', 'กรุณาติดต่อร้าน');
    return;
  }
  const days = RENT.error ? 0 : rentalDaysOf(RENT.start, RENT.end);
  const list = RENT.items.filter(i => RENT.cat === 'all' || i.category === RENT.cat);
  grid.innerHTML = list.map((i, idx) => {
    const id = Number(i.id), open = i.status === 'available';
    const known = !RENT.loading && !RENT.error && i.free !== undefined;
    const free = Number(i.free);
    const [cls, label] = !open ? ['badge-busy', 'งดให้เช่า']
      : !known ? ['badge-wait', RENT.loading ? 'กำลังเช็ก…' : 'เลือกวันก่อน']
      : free < 1 ? ['badge-busy', 'เต็มช่วงนี้'] : ['badge-available', `ว่าง ${free} ชิ้น`];
    const can = open && known && free > 0;
    return `
      <article class="room-card inst-card${can ? '' : ' unavailable'}">
        <span class="room-emoji ${ROOM_COLORS[idx % ROOM_COLORS.length]}${safeInstImg(i.image_url) ? ' has-img' : ''}" aria-hidden="true">${instPic(i)}</span>
        <span class="room-badge ${cls}">${label}</span>
        <span class="room-body">
          <b class="room-name">${esc(i.name)}</b>
          <span class="room-meta">${esc(i.description || i.category || '')}</span>
          <span class="room-price">${baht(i.price_per_day)} <small>/ วัน</small></span>
          <span class="inst-deposit">มัดจำ ${baht(i.deposit)}</span>
          ${can && days ? `<span class="inst-total">${days} วัน · ค่าเช่ารวม ${baht(Number(i.price_per_day) * days)}</span>` : ''}
          <button type="button" class="btn-primary btn-sm inst-btn" data-rent="${id}" ${can ? '' : 'disabled'}
                  aria-label="จองเช่า ${esc(i.name)}">${!open ? 'งดให้เช่า' : known && free < 1 ? 'เต็มแล้ว' : 'จองเช่า'}</button>
        </span>
      </article>`;
  }).join('') || emptyState('🔍', 'ไม่มีเครื่องดนตรีในหมวดนี้');
}

async function reserveInstrument(id) {
  const i = RENT.items.find(x => Number(x.id) === id);
  if (!i) return;
  if (!token) {
    RENT.resume = id;
    return needLogin('rentals', 'เข้าสู่ระบบเพื่อจองเช่าเครื่องดนตรี');
  }
  if (!syncRentDates()) return toast(byId('rent-date-err').textContent, 'error');
  const days = rentalDaysOf(RENT.start, RENT.end);
  const r = await askConfirm({
    title: `จองเช่า ${i.name}?`,
    message: `รับเครื่อง ${fmtDate(RENT.start)} · คืน ${fmtDate(RENT.end)} (${days} วัน)\n\n` +
      `• มัดจำ ${baht(i.deposit)} — โอนตอนนี้ แล้วแนบสลิปภายใน ${CFG.slip_deadline_minutes} นาที\n` +
      `• ค่าเช่า ${baht(Number(i.price_per_day) * days)} — ชำระที่ร้านวันรับเครื่อง\n` +
      '• ได้มัดจำคืนเมื่อคืนเครื่องครบและสภาพดี (ชำรุด สูญหาย หรือคืนช้า ร้านหักจากมัดจำได้)',
    confirmText: 'ยืนยันจองเช่า', cancelText: 'กลับ'
  });
  if (!r.ok) return;
  try {
    const res = await api('POST', '/api/rentals', { instrument_id: id, start_date: RENT.start, end_date: RENT.end });
    loadInstruments();
    loadMyRentals();
    openPayModal({
      id: res.rental_id, code: res.confirm_code, price: Number(res.deposit_amount), createdAt: Date.now(),
      when: `${i.name} · ${fmtDay(RENT.start)} – ${fmtDay(RENT.end)} (${days} วัน)`, fresh: true, kind: 'rental'
    });
  } catch (e) {
    toast(e.message, 'error');
    if (e.status === 409) loadInstruments();
  }
}

async function loadMyRentals() {
  if (!token) { RENT.my = []; updatePendingDot(); return RENT.my; }
  try {
    RENT.my = await api('GET', '/api/rentals/my');
    RENT.myError = '';
  } catch (e) {
    RENT.myError = e.message;
  }
  RENT.myLoaded = true;
  updatePendingDot();
  if (currentPage === 'rentals') renderMyRentals();
  return RENT.my;
}

function renderMyRentals() {
  byId('my-rentals-section').hidden = !token;
  byId('rent-my-link').hidden = !token || !RENT.my.length;
  if (!token) return;
  const el = byId('my-rentals');
  if (!RENT.myLoaded) { el.innerHTML = '<p class="loading">กำลังโหลด…</p>'; return; }
  if (RENT.myError && !RENT.my.length) {
    el.innerHTML = `<div class="inline-error">${esc(RENT.myError)} <button class="btn-ghost btn-sm" onclick="loadMyRentals()">ลองใหม่</button></div>`;
    return;
  }
  if (!RENT.my.length) { el.innerHTML = emptyState('🎸', 'ยังไม่มีการเช่า', 'เลือกวันและเครื่องดนตรีด้านบนได้เลย'); return; }
  // ที่ต้องทำอะไรต่อขึ้นก่อน แล้วตามด้วยที่จบแล้ว
  const order = { pending: 0, picked_up: 1, reserved: 2, returned: 3, cancelled: 4 };
  const list = [...RENT.my].sort((a, b) => (order[a.status] - order[b.status]) || b.start_date.localeCompare(a.start_date));
  el.innerHTML = list.map(rentalCard).join('');
  if (RENT.focus) {
    const card = el.querySelector(`[data-rental="${Number(RENT.focus)}"]`);
    RENT.focus = null;
    if (card) {
      card.classList.add('flash');
      requestAnimationFrame(() => card.scrollIntoView({ block: 'center' }));
    }
  }
  markNotificationsRead(list.flatMap(r => unreadRentalNotice(r.id)));
}

// สถานะในมุมของลูกค้า: อยู่ขั้นไหน · มัดจำอยู่ที่ไหน · ต้องทำอะไรต่อ
function rentalStatus(r) {
  const dep = baht(r.deposit_amount);
  const deduct = Number(r.deposit_deduct);
  const refund = baht(Number(r.deposit_amount) - deduct);
  switch (r.status) {
    case 'cancelled': {
      const byShop = Number(r.cancelled_by_shop) === 1 || !!r.admin_note;
      let note = !byShop ? 'ยกเลิกเอง หรือไม่ได้แนบสลิปมัดจำภายในเวลาที่กำหนด'
        : r.admin_note ? `เหตุผลจากร้าน: ${r.admin_note}` : 'ร้านไม่ได้ระบุเหตุผล หากสงสัยกรุณาติดต่อร้าน';
      if (r.deposit_status === 'refunded') note += ` · คืนมัดจำ ${refund}${deduct > 0 ? ` (หัก ${baht(deduct)})` : ''}`;
      else if (r.deposit_status === 'forfeited') note += ` · ร้านหักมัดจำทั้งหมด ${dep}`;
      else if (byShop && r.slip_url) note += ' · หากโอนมัดจำไปแล้ว กรุณาติดต่อร้านเรื่องการคืนเงิน';
      return { cls: 'cancelled', label: byShop ? 'ร้านยกเลิก' : 'ยกเลิกแล้ว', note, tone: byShop ? 'warn' : '' };
    }
    case 'returned':
      if (r.deposit_status === 'forfeited')
        return { cls: 'done', label: 'คืนเครื่องแล้ว', tone: 'warn', note: `ร้านหักมัดจำทั้งหมด ${dep}${r.admin_note ? ` — ${r.admin_note}` : ''}` };
      return {
        cls: 'done', label: 'คืนเครื่องแล้ว', tone: deduct > 0 ? 'warn' : 'ok',
        note: deduct > 0 ? `คืนมัดจำ ${refund} (หัก ${baht(deduct)}${r.admin_note ? ` — ${r.admin_note}` : ''})`
          : `คืนมัดจำเต็มจำนวน ${dep} แล้ว ขอบคุณที่ใช้บริการ${r.admin_note ? ` · หมายเหตุ: ${r.admin_note}` : ''}`
      };
    case 'picked_up': {
      const today = localDateStr();
      if (r.end_date < today) return {
        cls: 'rented', label: 'เลยกำหนดคืน', tone: 'warn',
        note: `เลยกำหนดคืนมา ${rentalDaysOf(r.end_date, today) - 1} วัน กรุณานำเครื่องมาคืนโดยเร็ว — ร้านอาจหักค่าเช่าวันที่เกินจากมัดจำ`
      };
      return { cls: 'rented', label: 'กำลังเช่า', tone: '', note: `กำหนดคืน ${fmtDate(r.end_date)} · ร้านถือมัดจำ ${dep} ไว้ คืนให้เมื่อส่งเครื่องคืนครบ` };
    }
    case 'reserved':
      return {
        cls: 'confirmed', label: 'จองแล้ว · รอรับเครื่อง', tone: 'ok',
        note: `มารับเครื่องที่ร้าน ${fmtDate(r.start_date)} · ชำระค่าเช่า ${baht(r.rent_price)} วันรับเครื่อง · ร้านได้รับมัดจำ ${dep} แล้ว`
      };
    default: {
      if (r.slip_url) return { cls: 'review', label: 'รอร้านตรวจมัดจำ', note: 'ได้รับสลิปมัดจำแล้ว ร้านจะยืนยันให้โดยเร็วที่สุด', tone: '' };
      const dl = slipDeadlineMs(r);
      if (dl <= Date.now()) return { cls: 'pending', label: 'หมดเวลาชำระ', note: 'ไม่ได้แนบสลิปมัดจำภายในเวลา ระบบกำลังยกเลิกอัตโนมัติ', tone: 'warn' };
      return { cls: 'pending', label: 'รอโอนมัดจำ', note: `โอนมัดจำ ${dep} แล้วแนบสลิปภายใน ${fmtClock(dl)} น. ไม่เช่นนั้นระบบจะยกเลิกอัตโนมัติ`, tone: 'warn' };
    }
  }
}

function rentalCard(r) {
  const id = Number(r.id), st = rentalStatus(r), slip = safeSlipUrl(r.slip_url);
  const dt = new Date(r.start_date + 'T00:00:00');
  const actions = [];
  if (rentalNeedsSlip(r)) actions.push(`<button class="btn-primary btn-sm" onclick="payRental(${id})">แนบสลิปมัดจำ</button>`);
  if (slip) actions.push(`<button class="btn-ghost btn-sm" onclick="viewSlip('${esc(slip)}')">ดูสลิป</button>`);
  if (r.status === 'pending' && slip) actions.push(`<button class="btn-ghost btn-sm" onclick="payRental(${id})">เปลี่ยนสลิป</button>`);
  if (r.status === 'pending') actions.push(`<button class="btn-ghost btn-sm danger-text" onclick="cancelRental(${id})">ยกเลิกการเช่า</button>`);
  if (r.status === 'returned' || r.status === 'cancelled') actions.push(`<button class="btn-ghost btn-sm" onclick="rentAgain(${Number(r.instrument_id)})">เช่าอีกครั้ง</button>`);
  const contactLine = r.status === 'reserved' || r.status === 'picked_up'
    ? `<p class="bc-help">ต้องการยกเลิก เลื่อนวัน หรือขยายเวลาเช่า กรุณาติดต่อร้าน${contactInlineHtml()}</p>` : '';
  return `
    <article class="booking-card bc-${st.cls}" data-rental="${id}">
      <div class="bc-date" aria-hidden="true">
        <span>${dt.toLocaleDateString('th-TH', { weekday: 'short' })}</span>
        <b>${dt.getDate()}</b>
        <span>${dt.toLocaleDateString('th-TH', { month: 'short', year: '2-digit' })}</span>
      </div>
      <div class="bc-main">
        <div class="bc-top">
          <h3><span aria-hidden="true">${instEmoji(r.category, r.instrument_name)}</span> ${esc(r.instrument_name)}${unreadRentalNotice(id).length ? ' <span class="news-tag new-alert">ใหม่</span>' : ''}</h3>
          <span class="status-badge st-${st.cls}">${st.label}</span>
        </div>
        <p class="bc-when">รับ <b>${esc(fmtDate(r.start_date))}</b> → คืน <b>${esc(fmtDate(r.end_date))}</b> · ${Number(r.days)} วัน</p>
        <p class="bc-meta">ค่าเช่า ${baht(r.rent_price)} · มัดจำ ${baht(r.deposit_amount)} · รหัส <span class="mono">${esc(r.confirm_code)}</span></p>
        ${st.note ? `<p class="bc-note ${st.tone}">${esc(st.note)}</p>` : ''}
        ${contactLine}
        ${actions.length ? `<div class="bc-actions">${actions.join('')}</div>` : ''}
      </div>
    </article>`;
}

function payRental(id) {
  const r = RENT.my.find(x => Number(x.id) === id);
  if (!r) return;
  openPayModal({
    id: r.id, code: r.confirm_code, price: Number(r.deposit_amount), createdAt: r.created_at, kind: 'rental',
    when: `${r.instrument_name} · ${fmtDay(r.start_date)} – ${fmtDay(r.end_date)} (${Number(r.days)} วัน)`, hasSlip: !!r.slip_url
  });
}

async function cancelRental(id) {
  const r = RENT.my.find(x => Number(x.id) === id);
  if (!r) return;
  const c = await askConfirm({
    title: 'ยกเลิกการเช่านี้?',
    message: `${r.instrument_name} · ${fmtDate(r.start_date)} – ${fmtDate(r.end_date)}\n` +
      (r.slip_url ? 'คุณแนบสลิปมัดจำไว้แล้ว หากโอนเงินไปแล้วกรุณาติดต่อร้านเรื่องการคืนเงิน ' : '') +
      'ยกเลิกแล้วย้อนกลับไม่ได้',
    confirmText: 'ยกเลิกการเช่า', cancelText: 'ไม่ยกเลิก', danger: true
  });
  if (!c.ok) return;
  try {
    await api('PATCH', `/api/rentals/${encodeURIComponent(id)}/cancel`);
    toast('ยกเลิกการเช่าแล้ว');
  } catch (e) {
    toast(e.message, 'error');
  }
  loadMyRentals();
  loadInstruments();
}

function rentAgain(instrumentId) {
  RENT.cat = 'all';
  renderInstruments();
  const btn = byId('inst-grid').querySelector(`[data-rent="${Number(instrumentId)}"]`);
  smoothScroll(byId('inst-grid').closest('.step-card'));
  if (btn) {
    btn.closest('.inst-card').classList.add('flash');
    btn.focus({ preventScroll: true });
  } else toast('เครื่องดนตรีนี้ไม่มีให้เช่าแล้ว', 'info');
}

// ==================== ADMIN ====================
// โครงหน้าแอดมิน: แท็บ (ภาพรวม / การจอง / ห้อง / สมาชิก / รายงาน)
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
  userFilter: { role: 'all', q: '' },
  rentals: [], instruments: [],
  rentalFilter: { status: 'active', q: '' },
  rentalLimit: 25,
  openAfterLoad: null,        // id การจองที่จะเปิดรายละเอียดหลังโหลดเสร็จ (มาจากกดแจ้งเตือน)
  openRentalAfterLoad: null   // id การเช่าที่จะเปิดรายละเอียดหลังโหลดเสร็จ
};
const ADMIN_TABS = ['overview', 'bookings', 'rentals', 'instruments', 'rooms', 'users', 'popup', 'payimg', 'site', 'report'];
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
  if (!res.ok) throw Object.assign(new Error(data.message || 'เกิดข้อผิดพลาด กรุณาลองใหม่'), { status: res.status, field: data.field });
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
  byId('rental-search').addEventListener('input', debounce(e => {
    ADMIN.rentalFilter.q = e.target.value.trim();
    ADMIN.rentalLimit = 25;
    renderRentalsAdmin();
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
      if (!byId('booked-modal').hidden) return closeBookedModal();
      if (!byId('site-popup').hidden) return closeSitePopup();
    }
    if (e.key === 'Tab') {
      const box = confirmFinish ? byId('confirm-dialog')
        : byId('slip-modal').style.display === 'flex' ? byId('slip-modal')
        : !byId('drawer').hidden ? byId('drawer')
        : !byId('site-popup').hidden ? byId('site-popup')
        : !byId('pay-modal').hidden ? byId('pay-modal')
        : !byId('paid-modal').hidden ? byId('paid-modal')
        : !byId('booked-modal').hidden ? byId('booked-modal') : null;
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
// ชื่อกลุ่ม / หัวข้อ / คำอธิบายสั้น ๆ ของแต่ละส่วน — แสดงที่หัวหน้าแอดมิน ให้รู้ว่าอยู่ตรงไหนและหน้านี้ทำอะไร
const ADMIN_SECTIONS = {
  overview:    ['งานประจำวัน', 'ภาพรวม', 'สิ่งที่ต้องทำวันนี้: สลิปรอตรวจ และตารางการใช้ห้อง'],
  bookings:    ['งานประจำวัน', 'การจองห้อง', 'ตรวจสลิป ยืนยัน หรือยกเลิกการจองห้องซ้อม'],
  rentals:     ['งานประจำวัน', 'การเช่าเครื่องดนตรี', 'ยืนยันมัดจำ → ส่งมอบเครื่อง → รับคืนและคืนมัดจำ'],
  instruments: ['จัดการข้อมูล', 'เครื่องดนตรี', 'เพิ่ม แก้ไข ลบ เปลี่ยนรูป ราคาเช่า และมัดจำ'],
  rooms:       ['จัดการข้อมูล', 'ห้องซ้อม', 'แก้ชื่อ ราคา อุปกรณ์ และเปิด/ปิดห้อง'],
  users:       ['จัดการข้อมูล', 'สมาชิก', 'ดู แก้ไขข้อมูล และรีเซ็ตรหัสผ่านสมาชิก'],
  payimg:      ['ตั้งค่าและรายงาน', 'รับเงิน / QR', 'QR พร้อมเพย์อัตโนมัติ และรูปในหน้าโอนเงิน'],
  site:        ['ตั้งค่าและรายงาน', 'ติดต่อและธีมสี', 'ช่องทางติดต่อร้านที่ลูกค้าเห็น และสีหลักของเว็บ'],
  popup:       ['ตั้งค่าและรายงาน', 'ป๊อปอัปหน้าแรก', 'รูปประกาศที่เด้งเมื่อลูกค้าเปิดเว็บ'],
  report:      ['ตั้งค่าและรายงาน', 'รายงาน', 'สรุปรายได้และการใช้ห้องรายเดือน']
};

// เมนูผู้ดูแลในแถบซ้าย: อยู่หน้าแอดมินแล้ว = สลับส่วนเลย · อยู่หน้าอื่น = จำส่วนไว้แล้วเปิดหน้าแอดมิน
document.addEventListener('DOMContentLoaded', () => {
  byId('nav-admin-group').addEventListener('click', e => {
    const a = e.target.closest('[data-admin-tab]');
    if (!a) return;
    e.preventDefault();
    const tab = a.dataset.adminTab;
    sessionStorage.setItem('adminTab', tab);
    if (currentPage === 'admin') { setAdminTab(tab); window.scrollTo(0, 0); }
    else showPage('admin');
  });
});

function syncAdminNav() {
  // แถบเมนูด้านซ้ายใช้เฉพาะหน้าผู้ดูแล — หน้าของลูกค้าใช้แถบด้านบนแบบเดิม
  document.body.classList.toggle('side-nav', currentPage === 'admin');
  document.querySelectorAll('[data-admin-tab]').forEach(a => {
    const on = currentPage === 'admin' && a.dataset.adminTab === ADMIN.tab;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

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
  const [group, title, desc] = ADMIN_SECTIONS[tab];
  byId('admin-crumb-group').textContent = group;
  byId('admin-title').textContent = title;
  byId('admin-desc').textContent = desc;
  if (currentPage === 'admin') document.title = `${title} · ผู้ดูแล · DD MUSIC`;
  syncAdminNav();
  if (focus) byId('tab-' + tab).focus();
  if (tab === 'report') loadMonthlyReport();
  if (tab === 'popup') loadPopupAdmin();
  if (tab === 'payimg') loadPayImagesAdmin();
  if (tab === 'site') loadSiteAdmin(); else revertThemePreview();
}

// ---------- ติดต่อและธีมสี (แอดมิน) ----------
const SITE = { saved: null, pick: null };   // saved = สีที่บันทึกแล้ว · pick = สีที่กำลังดูตัวอย่าง
const themePreviewing = () => SITE.pick != null && SITE.saved != null && SITE.pick !== SITE.saved;
const themeName = hex => THEME_PRESETS.find(([h]) => h === hex)?.[1] || hex;

// ออกจากหน้าตั้งค่าโดยยังไม่กด "ใช้สีนี้" → กลับเป็นสีเดิม
function revertThemePreview() {
  if (!themePreviewing()) return;
  SITE.pick = SITE.saved;
  applyTheme(SITE.saved);
  toast('ยังไม่ได้บันทึกสีใหม่ — กลับเป็นสีเดิมแล้ว', 'info');
}

const CONTACT_FORM = [
  // [ชื่อ, ป้าย, ชนิดช่อง, ตัวอย่าง, ความยาวสูงสุด, คำแนะนำ]
  ['phone', 'เบอร์โทร', 'tel', 'เช่น 081-234-5678', 30, ''],
  ['line', 'LINE ID', 'text', 'เช่น @ddmusic', 40, 'LINE Official Account ขึ้นต้นด้วย @ · ลูกค้ากดแล้วเปิดหน้าเพิ่มเพื่อน'],
  ['facebook', 'Facebook', 'text', 'เช่น https://facebook.com/ddmusic', 200, 'ลิงก์เพจ หรือชื่อเพจภาษาอังกฤษ'],
  ['instagram', 'Instagram', 'text', 'เช่น ddmusic', 40, ''],
  ['email', 'อีเมล', 'email', 'เช่น hello@ddmusic.com', 100, ''],
  ['hours', 'เวลาทำการ', 'text', '', 100, ''],
  ['address', 'ที่อยู่ร้าน', 'textarea', 'บ้านเลขที่ ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด', 200, ''],
  ['map_url', 'ลิงก์ Google Maps', 'url', 'https://maps.app.goo.gl/...', 255, 'เปิด Google Maps › ค้นหาร้าน › แชร์ › คัดลอกลิงก์']
];

async function loadSiteAdmin() {
  try {
    const s = await adminApi('GET', '/api/admin/site-settings');
    CFG.contact = s.contact;
    renderContact();
    renderContactForm(s.contact);
    SITE.saved = s.theme_color;
    if (SITE.pick == null || !themePreviewing()) SITE.pick = s.theme_color;
    renderThemeSwatches();
    setThemePick(SITE.pick);
  } catch (e) { toast(e.message, 'error'); }
}

function renderContactForm(c) {
  byId('contact-fields').innerHTML = CONTACT_FORM.map(([k, label, type, ph, max, hint]) => {
    const id = 'cf-' + k;
    if (k === 'hours') { ph = 'เว้นว่าง = ' + openHoursText(); hint = 'เว้นว่างจะใช้เวลาเปิด-ปิดของระบบจองห้อง'; }
    if (type === 'textarea') return `
      <label class="form-field cf-wide" for="${id}">
        <span class="form-label">${label}</span>
        <textarea id="${id}" class="field" rows="2" maxlength="${max}" placeholder="${esc(ph)}" aria-describedby="${id}-hint ${id}-err">${esc(c[k] || '')}</textarea>
        <span class="form-hint" id="${id}-hint">${hint} <span class="counter" data-for="${id}"></span></span>
        <span class="form-error-inline" id="${id}-err" role="alert"></span>
      </label>`;
    return formField({
      id, label, value: c[k] || '', type, max, hint,
      attrs: `placeholder="${esc(ph)}" autocomplete="off"${type === 'tel' ? ' inputmode="tel"' : ''}`
    }).replace('class="form-field"', `class="form-field${k === 'map_url' ? ' cf-wide' : ''}"`);
  }).join('');
  updateCounters(byId('contact-fields'));
}

byId('contact-fields')?.addEventListener('input', e => {
  e.target.removeAttribute('aria-invalid');
  const err = byId(e.target.id + '-err');
  if (err) err.textContent = '';
  updateCounters(byId('contact-fields'));
});

byId('contact-form')?.addEventListener('submit', async e => {
  e.preventDefault();
  const btn = byId('contact-save');
  byId('contact-err').textContent = '';
  const contact = Object.fromEntries(CONTACT_FORM.map(([k]) => [k, byId('cf-' + k).value.trim()]));
  btn.disabled = true;
  try {
    const s = await adminApi('PUT', '/api/admin/site-settings', { contact });
    CFG.contact = s.contact;
    renderContactForm(s.contact);
    renderContact();
    toast(s.message);
  } catch (ex) {
    // ข้อความจากเซิร์ฟเวอร์บอกว่าช่องไหนผิด → ชี้ที่ช่องนั้น
    if (CONTACT_FORM.some(([key]) => key === ex.field)) fieldError('cf-' + ex.field, ex.message);
    else byId('contact-err').textContent = ex.message;
  } finally {
    btn.disabled = false;
  }
});

function renderThemeSwatches() {
  byId('theme-swatches').innerHTML = Object.entries(THEME_GROUPS).map(([g, title]) => `
    <p class="theme-group-title">${esc(title)}</p>
    ${THEME_PRESETS.filter(p => p[2] === g).map(([hex, name]) => `
    <button type="button" class="theme-swatch" role="radio" aria-checked="false" data-hex="${hex}" title="${esc(name)}">
      <span class="theme-dot" style="background:${hex}" aria-hidden="true"></span>
      <span class="theme-swatch-name">${esc(name)}</span>
    </button>`).join('')}`).join('');
}

// ดูตัวอย่างสี (ยังไม่บันทึก): ทั้งหน้าเปลี่ยนสีให้เห็นทันที
function setThemePick(hex) {
  hex = String(hex).toUpperCase();
  SITE.pick = hex;
  const base = applyTheme(hex);
  byId('theme-swatches').querySelectorAll('.theme-swatch').forEach(b => {
    const on = b.dataset.hex === hex;
    b.setAttribute('aria-checked', on);
    b.tabIndex = on || (!THEME_PRESETS.some(([h]) => h === hex) && b === b.parentNode.firstElementChild) ? 0 : -1;
  });
  byId('theme-color').value = hex.toLowerCase();
  if (document.activeElement !== byId('theme-hex')) byId('theme-hex').value = hex;
  byId('theme-hex').removeAttribute('aria-invalid');
  byId('theme-err').textContent = '';
  const adj = byId('theme-adjusted');
  adj.hidden = base === hex;
  adj.innerHTML = base === hex ? '' :
    `<span class="theme-dot sm" style="background:${base}" aria-hidden="true"></span> สีนี้อ่อนไป ระบบจะใช้ <b>${base}</b> แทน เพื่อให้ตัวหนังสือบนปุ่มอ่านง่าย`;
  const dirty = themePreviewing();
  byId('theme-save').disabled = !dirty;
  byId('theme-cancel').hidden = !dirty;
  byId('theme-default').hidden = hex === DEFAULT_THEME;
  byId('theme-current').textContent = 'ใช้อยู่: ' + themeName(SITE.saved) + (dirty ? ' · กำลังดูตัวอย่าง' : '');
}

document.addEventListener('DOMContentLoaded', () => {
  const sw = byId('theme-swatches');
  sw.addEventListener('click', e => {
    const b = e.target.closest('.theme-swatch');
    if (b) setThemePick(b.dataset.hex);
  });
  // ปุ่มลูกศรเลื่อนเลือกสี (radiogroup)
  sw.addEventListener('keydown', e => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = THEME_PRESETS.findIndex(([h]) => h === SITE.pick);
    const next = THEME_PRESETS[(i + step + THEME_PRESETS.length) % THEME_PRESETS.length][0];
    setThemePick(next);
    sw.querySelector(`[data-hex="${next}"]`).focus();
  });
  byId('theme-color').addEventListener('input', e => setThemePick(e.target.value));
  byId('theme-hex').addEventListener('input', e => {
    let v = e.target.value.trim();
    if (v && v[0] !== '#') v = '#' + v;
    if (isHex(v)) setThemePick(v);
  });
  byId('theme-hex').addEventListener('change', e => {
    let v = e.target.value.trim();
    if (v && v[0] !== '#') v = '#' + v;
    if (!isHex(v)) {
      e.target.setAttribute('aria-invalid', 'true');
      byId('theme-err').textContent = 'รหัสสีต้องเป็นแบบ #RRGGBB เช่น #2F6FDB';
    } else e.target.value = v.toUpperCase();
  });
  byId('theme-cancel').addEventListener('click', () => setThemePick(SITE.saved));
  byId('theme-default').addEventListener('click', () => setThemePick(DEFAULT_THEME));
  byId('theme-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (!themePreviewing()) return;
    const btn = byId('theme-save');
    btn.disabled = true;
    try {
      const s = await adminApi('PUT', '/api/admin/site-settings', { theme_color: themeVars(SITE.pick).base });
      SITE.saved = SITE.pick = s.theme_color;
      CFG.theme_color = s.theme_color;
      applyTheme(s.theme_color, { persist: true });
      setThemePick(s.theme_color);
      toast(s.message);
    } catch (ex) {
      byId('theme-err').textContent = ex.message;
      btn.disabled = false;
    }
  });
});

// ---------- โหลดข้อมูลทั้งหมดของหน้าแอดมิน ----------
async function loadAdmin({ quiet = false } = {}) {
  if (!quiet) setAdminTab(sessionStorage.getItem('adminTab') || ADMIN.tab);
  const btn = byId('admin-refresh');
  btn.disabled = true;
  try {
    const [summary, bookings, users, rooms, rentals, instruments] = await Promise.all([
      adminApi('GET', '/api/admin/summary'),
      adminApi('GET', '/api/admin/bookings'),
      adminApi('GET', '/api/admin/users'),
      adminApi('GET', '/api/rooms'),
      adminApi('GET', '/api/admin/rentals'),
      adminApi('GET', '/api/rentals/instruments')
    ]);
    // เข้าหน้าแอดมินครั้งแรก: มีงานค้างก็เปิดที่ "รอยืนยัน" ไม่มีก็แสดงทั้งหมด
    if (!ADMIN.loaded) {
      ADMIN.bookingFilter.status = Number(summary.pending_bookings) ? 'pending' : 'all';
      ADMIN.rentalFilter.status = rentals.some(r => r.status === 'pending' && r.slip_url) ? 'pending' : 'active';
    }
    Object.assign(ADMIN, { summary, bookings, users, rooms, rentals, instruments, loaded: true });
    usersById = Object.fromEntries(users.map(u => [u.id, u]));
    renderAdmin();
    if (!quiet) playEnter(byId('admin-stats'), { step: 60 });
    // มาจากการกดแจ้งเตือน → เปิดรายละเอียดการจองนั้นเลย
    if (ADMIN.openAfterLoad) {
      const id = ADMIN.openAfterLoad;
      ADMIN.openAfterLoad = null;
      if (ADMIN.bookings.some(b => Number(b.id) === id)) openBookingDrawer(id);
      else toast('ไม่พบการจองนี้แล้ว', 'error');
    }
    if (ADMIN.openRentalAfterLoad) {
      const id = ADMIN.openRentalAfterLoad;
      ADMIN.openRentalAfterLoad = null;
      if (ADMIN.rentals.some(r => Number(r.id) === id)) openRentalDrawer(id);
      else toast('ไม่พบการเช่านี้แล้ว', 'error');
    }
    byId('admin-updated').textContent = 'อัปเดตล่าสุด ' + new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
  } catch (e) {
    byId('admin-updated').textContent = 'โหลดข้อมูลไม่สำเร็จ — กด "รีเฟรช" เพื่อลองใหม่';
    toast(e.message, 'error');
  } finally {
    btn.disabled = false;
  }
  if (ADMIN.tab === 'report' && quiet) loadMonthlyReport();
}

function renderAdmin() {
  renderStats();
  renderSlipQueue();
  renderToday();
  renderBookings();
  renderRoomsAdmin();
  renderUsers();
  renderRentalsAdmin();
  renderInstrumentsAdmin();
  const pending = Number(ADMIN.summary?.pending_bookings || 0);
  const badge = byId('tab-count-pending');
  badge.hidden = !pending;
  badge.textContent = pending;
  const rentPending = rentalsToCheck().length;
  const rbadge = byId('tab-count-rentals');
  rbadge.hidden = !rentPending;
  rbadge.textContent = rentPending;
  rbadge.title = rentPending ? `สลิปมัดจำรอตรวจ ${rentPending} รายการ` : '';
  // ตัวเลขงานค้างในเมนูซ้ายด้วย
  for (const [id, n] of [['side-count-bookings', pending], ['side-count-rentals', rentPending]]) {
    byId(id).hidden = !n;
    byId(id).textContent = n;
  }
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
    { num: rentalsToCheck().length, label: 'มัดจำเช่าเครื่องรอตรวจ', hint: 'ดูการเช่า', act: "goRentals('pending')", warn: rentalsToCheck().length > 0 },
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
    <table class="admin-table data-table booking-table">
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
      <td data-label="รหัส" class="bk-code"><span class="mono">${esc(b.confirm_code)}</span></td>
      <td data-label="ลูกค้า" class="bk-who"><b>${esc(b.user_name)}</b><div class="cell-sub">${esc(b.phone || b.user_email || '')}</div></td>
      <td data-label="ห้อง / เวลา" class="bk-room">${esc(b.room_name)}<div class="cell-sub">${esc(fmtDate(b.booking_date))} · ${esc(fmtTime(b))} น.${st === 'pending' && b.booking_date < localDateStr() ? '<span class="past-tag">เลยวันแล้ว</span>' : ''}</div></td>
      <td data-label="ยอด" class="num bk-price">${baht(b.total_price)}</td>
      <td data-label="สถานะ" class="bk-status">${statusBadge(st)}${st === 'pending' && !slip ? '<div class="cell-sub">ยังไม่ส่งสลิป</div>' : ''}</td>
      <td data-label="สลิป" class="bk-slip${slip ? '' : ' empty'}">${slip
        ? `<img class="slip-thumb" src="${esc(slip)}" alt="ดูสลิป" loading="lazy" onclick="event.stopPropagation(); viewSlip('${esc(slip)}')" />`
        : '<span class="muted">—</span>'}</td>
      <td class="row-actions${bookingActions(b) ? '' : ' empty'}" onclick="event.stopPropagation()">${bookingActions(b)}</td>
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
    const res = await adminApi('PATCH', `/api/admin/bookings/${encodeURIComponent(id)}/confirm`);
    toast(`ยืนยันการจอง ${b?.confirm_code || ''} แล้ว${/แจ้งลูกค้า/.test(res?.message || '') ? ' · ลูกค้าจะเห็นป๊อปอัปแจ้งว่าจองสำเร็จ' : ''}`);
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

// ---------- การเช่าเครื่องดนตรี ----------
const RENTAL_TABS = [
  ['active', 'กำลังดำเนินการ'], ['pending', 'รอตรวจมัดจำ'], ['reserved', 'รอรับเครื่อง'],
  ['picked_up', 'กำลังเช่า'], ['returned', 'คืนแล้ว'], ['cancelled', 'ยกเลิก'], ['all', 'ทั้งหมด']
];
const RENTAL_ACTIVE = ['pending', 'reserved', 'picked_up'];
const RENT_REJECT_PRESETS = ['สลิปไม่ชัด อ่านยอดเงินไม่ได้', 'ยอดมัดจำไม่ตรง', 'ไม่พบยอดโอนเข้าบัญชี', 'เครื่องไม่พร้อมให้เช่า', 'ลูกค้าแจ้งขอยกเลิก'];
const SETTLE_PRESETS = {
  return: ['เครื่องมีรอยขีดข่วน/ชำรุด', 'อุปกรณ์เสริมไม่ครบ', 'คืนช้ากว่ากำหนด', 'สภาพเครื่องปกติ ขอบคุณที่ใช้บริการ'],
  cancel: ['ลูกค้าไม่มารับเครื่องตามนัด', 'ลูกค้าแจ้งขอยกเลิก', 'เครื่องไม่พร้อมให้เช่า']
};
const rentalsToCheck = () => ADMIN.rentals.filter(r => r.status === 'pending' && r.slip_url);
const daysLate = r => (r.status === 'picked_up' && r.end_date < localDateStr() ? rentalDaysOf(r.end_date, localDateStr()) - 1 : 0);

function rentalBadge(r) {
  const [cls, label] = {
    pending: r.slip_url ? ['review', 'รอตรวจมัดจำ'] : ['pending', 'รอโอนมัดจำ'],
    reserved: ['confirmed', 'รอรับเครื่อง'],
    picked_up: daysLate(r) ? ['pending', 'เลยกำหนดคืน'] : ['rented', 'กำลังเช่า'],
    returned: ['done', 'คืนแล้ว'],
    cancelled: ['cancelled', 'ยกเลิก']
  }[r.status] || ['pending', r.status];
  return `<span class="status-badge st-${cls}">${label}</span>`;
}

function depositLabel(r) {
  const deduct = Number(r.deposit_deduct);
  return {
    unpaid: 'ยังไม่ได้รับมัดจำ',
    held: `ร้านถือมัดจำ ${baht(r.deposit_amount)}`,
    refunded: deduct > 0 ? `คืนมัดจำ ${baht(r.deposit_amount - deduct)} (หัก ${baht(deduct)})` : 'คืนมัดจำเต็มจำนวนแล้ว',
    forfeited: 'ริบมัดจำทั้งหมด'
  }[r.deposit_status] || '';
}

function goRentals(status = 'active') {
  ADMIN.rentalFilter = { status, q: '' };
  byId('rental-search').value = '';
  setAdminTab('rentals');
  renderRentalsAdmin();
}

function setRentalStatus(status) {
  ADMIN.rentalFilter.status = status;
  ADMIN.rentalLimit = 25;
  renderRentalsAdmin();
}

function renderRentalStats() {
  const today = localDateStr();
  const held = ADMIN.rentals.filter(r => r.deposit_status === 'held').reduce((s, r) => s + Number(r.deposit_amount), 0);
  const check = rentalsToCheck().length;
  const pickupToday = ADMIN.rentals.filter(r => r.status === 'reserved' && r.start_date <= today).length;
  const late = ADMIN.rentals.filter(daysLate).length;
  const dueToday = ADMIN.rentals.filter(r => r.status === 'picked_up' && r.end_date === today).length;
  const cards = [
    { num: check, label: 'สลิปมัดจำรอตรวจ', hint: check ? 'ตรวจสลิป' : 'ไม่มีงานค้าง', act: "setRentalStatus('pending')", warn: check > 0 },
    { num: pickupToday, label: 'ถึงวันรับเครื่อง', hint: 'ดูรายการ', act: "setRentalStatus('reserved')" },
    { num: late ? `${dueToday} · <span class="danger-text">${late} เลย</span>` : dueToday, label: 'ต้องคืนวันนี้ · เลยกำหนด', hint: 'ดูที่กำลังเช่า', act: "setRentalStatus('picked_up')", warn: late > 0 },
    { num: baht(held), label: 'มัดจำที่ร้านถือไว้', hint: 'ต้องคืนเมื่อรับเครื่องคืน', act: "setRentalStatus('active')" }
  ];
  byId('rental-stats').innerHTML = cards.map(c => `
    <button class="stat-card stat-btn${c.warn ? ' warn' : ''}" onclick="${c.act}">
      <div class="stat-num">${c.num}</div>
      <div class="stat-label">${c.label}</div>
      <div class="stat-hint">${c.hint} ›</div>
    </button>`).join('');
}

function renderRentalsAdmin() {
  renderRentalStats();
  const f = ADMIN.rentalFilter;
  const q = f.q.toLowerCase();
  const base = ADMIN.rentals.filter(r => !q || [r.confirm_code, r.user_name, r.phone, r.user_email, r.instrument_name]
    .some(v => String(v || '').toLowerCase().includes(q)));
  const inTab = (r, key) => key === 'all' || (key === 'active' ? RENTAL_ACTIVE.includes(r.status) : r.status === key);
  byId('rental-chips').innerHTML = RENTAL_TABS.map(([key, label]) => {
    const n = base.filter(r => inTab(r, key)).length;
    return `<button class="chip${f.status === key ? ' active' : ''}" aria-pressed="${f.status === key}" onclick="setRentalStatus('${key}')">${label} <span class="chip-count">${n}</span></button>`;
  }).join('');

  const list = base.filter(r => inTab(r, f.status));
  // งานที่ต้องทำก่อน: สลิปรอตรวจ → เลยกำหนดคืน → ใกล้วันรับเครื่อง
  if (f.status !== 'returned' && f.status !== 'cancelled' && f.status !== 'all') {
    const rank = r => (r.status === 'pending' && r.slip_url ? 0 : daysLate(r) ? 1 : r.status === 'reserved' ? 2 : r.status === 'picked_up' ? 3 : 4);
    list.sort((a, b) => rank(a) - rank(b) || a.start_date.localeCompare(b.start_date));
  }
  const shown = list.slice(0, ADMIN.rentalLimit);
  byId('rental-count').textContent = list.length
    ? `พบ ${list.length} รายการ${list.length > shown.length ? ` · แสดง ${shown.length} รายการแรก` : ''}` : '';
  const el = byId('admin-rentals');
  if (!list.length) {
    el.innerHTML = !ADMIN.rentals.length ? emptyState('🎸', 'ยังไม่มีการเช่าเครื่องดนตรี', 'ลูกค้าจองเช่าได้ที่เมนู "เช่าเครื่อง"')
      : f.status === 'pending' && !q ? emptyState('✅', 'ไม่มีมัดจำรอตรวจ', 'งานตรวจสลิปมัดจำเคลียร์หมดแล้ว')
      : emptyState('🔍', 'ไม่พบการเช่าที่ตรงกับตัวกรอง', 'ลองเปลี่ยนสถานะหรือคำค้นหา');
    return;
  }
  el.innerHTML = `
    <table class="admin-table data-table booking-table">
      <thead><tr>
        <th>รหัส</th><th>ลูกค้า</th><th>เครื่อง / วันที่</th><th class="num">มัดจำ / ค่าเช่า</th><th>สถานะ</th><th>สลิป</th><th><span class="sr-only">จัดการ</span></th>
      </tr></thead>
      <tbody>${shown.map(rentalRow).join('')}</tbody>
    </table>
    ${list.length > shown.length
      ? `<button class="btn-ghost load-more" onclick="ADMIN.rentalLimit += 25; renderRentalsAdmin()">แสดงเพิ่มอีก ${Math.min(25, list.length - shown.length)} รายการ</button>` : ''}`;
}

function rentalRow(r) {
  const id = Number(r.id), slip = safeSlipUrl(r.slip_url), late = daysLate(r), actions = rentalActions(r);
  return `
    <tr class="click-row" tabindex="0" onclick="openRentalDrawer(${id})"
        onkeydown="if(event.key==='Enter' && event.target===this) openRentalDrawer(${id})">
      <td data-label="รหัส" class="bk-code"><span class="mono">${esc(r.confirm_code)}</span></td>
      <td data-label="ลูกค้า" class="bk-who"><b>${esc(r.user_name)}</b><div class="cell-sub">${esc(r.phone || r.user_email || '')}</div></td>
      <td data-label="เครื่อง / วันที่" class="bk-room">${esc(r.instrument_name)}<div class="cell-sub">${esc(fmtDay(r.start_date))} → ${esc(fmtDay(r.end_date))} · ${Number(r.days)} วัน${late ? `<span class="past-tag">เลย ${late} วัน</span>` : ''}</div></td>
      <td data-label="มัดจำ" class="num bk-price">${baht(r.deposit_amount)}<div class="cell-sub">ค่าเช่า ${baht(r.rent_price)}</div></td>
      <td data-label="สถานะ" class="bk-status">${rentalBadge(r)}<div class="cell-sub">${esc(depositLabel(r))}</div></td>
      <td data-label="สลิป" class="bk-slip${slip ? '' : ' empty'}">${slip
        ? `<img class="slip-thumb" src="${esc(slip)}" alt="ดูสลิปมัดจำ" loading="lazy" onclick="event.stopPropagation(); viewSlip('${esc(slip)}')" />`
        : '<span class="muted">—</span>'}</td>
      <td class="row-actions${actions ? '' : ' empty'}" onclick="event.stopPropagation()">${actions}</td>
    </tr>`;
}

function rentalActions(r) {
  const id = Number(r.id);
  if (r.status === 'pending') return `
    <button class="btn-success btn-sm" onclick="adminRentalConfirm(${id}, this)">✓ ยืนยันมัดจำ</button>
    <button class="btn-ghost btn-sm" onclick="adminRentalReject(${id})">ปฏิเสธ</button>`;
  if (r.status === 'reserved') return `
    <button class="btn-success btn-sm" onclick="adminRentalPickup(${id}, this)">ส่งมอบเครื่อง</button>
    <button class="btn-ghost btn-sm danger-text" onclick="openSettleDrawer(${id}, 'cancel')">ยกเลิก</button>`;
  if (r.status === 'picked_up') return `
    <button class="btn-success btn-sm" onclick="openSettleDrawer(${id}, 'return')">รับคืน / คืนมัดจำ</button>`;
  return '';
}

function rentalDetailList(r) {
  return `
    <dl class="detail-list">
      <dt>เครื่องดนตรี</dt><dd>${esc(r.instrument_name)}</dd>
      <dt>วันรับเครื่อง</dt><dd>${esc(fmtDate(r.start_date))}</dd>
      <dt>วันคืนเครื่อง</dt><dd>${esc(fmtDate(r.end_date))} (${Number(r.days)} วัน)${daysLate(r) ? ` <span class="past-tag">เลยกำหนด ${daysLate(r)} วัน</span>` : ''}</dd>
      <dt>ค่าเช่า</dt><dd><b>${baht(r.rent_price)}</b> <span class="cell-sub">ชำระที่ร้านวันรับเครื่อง</span></dd>
      <dt>มัดจำ</dt><dd><b>${baht(r.deposit_amount)}</b> <span class="cell-sub">${esc(depositLabel(r))}</span></dd>
    </dl>`;
}

function openRentalDrawer(id) {
  const r = ADMIN.rentals.find(x => Number(x.id) === id);
  if (!r) return;
  const slip = safeSlipUrl(r.slip_url);
  const deadline = r.status === 'pending' && !slip ? new Date(new Date(r.created_at).getTime() + SLIP_DEADLINE_MIN * 60000) : null;
  const body = `
    <div class="detail-status">${rentalBadge(r)} <span class="mono big">${esc(r.confirm_code)}</span></div>
    ${r.admin_note ? `<div class="note-box">หมายเหตุถึงลูกค้า: ${esc(r.admin_note)}</div>` : ''}
    ${slip
      ? `<button class="slip-large" onclick="viewSlip('${esc(slip)}')"><img src="${esc(slip)}" alt="สลิปมัดจำ" /><span>แตะเพื่อขยาย</span></button>`
      : `<div class="note-box muted-box">${r.status === 'pending'
          ? `ลูกค้ายังไม่ส่งสลิปมัดจำ${deadline ? ` — ถ้าไม่ส่ง ระบบจะยกเลิกให้อัตโนมัติเวลา ${deadline.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.` : ''}`
          : 'ไม่มีสลิป'}</div>`}
    ${rentalDetailList(r)}
    <dl class="detail-list">
      <dt>จองเมื่อ</dt><dd>${esc(fmtDateTime(r.created_at))}</dd>
      ${r.picked_up_at ? `<dt>ส่งมอบเมื่อ</dt><dd>${esc(fmtDateTime(r.picked_up_at))}</dd>` : ''}
      ${r.returned_at ? `<dt>รับคืนเมื่อ</dt><dd>${esc(fmtDateTime(r.returned_at))}</dd>` : ''}
    </dl>
    <h4 class="drawer-section">ลูกค้า</h4>
    <dl class="detail-list">
      <dt>ชื่อ</dt><dd>${esc(r.user_name)}</dd>
      <dt>เบอร์โทร</dt><dd>${r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : '—'}</dd>
      <dt>อีเมล</dt><dd>${r.user_email ? `<a href="mailto:${esc(r.user_email)}">${esc(r.user_email)}</a>` : '—'}</dd>
    </dl>
    <button class="link-btn" onclick="openUserDrawer(${Number(r.user_id)})">ดู / แก้ไขข้อมูลสมาชิกคนนี้ ›</button>`;
  openDrawer('รายละเอียดการเช่า', body, rentalActions(r));
}

async function adminRentalConfirm(id, btn) {
  const r = ADMIN.rentals.find(x => Number(x.id) === id);
  if (!r) return;
  if (!r.slip_url) {
    const c = await askConfirm({
      title: 'ยืนยันมัดจำโดยไม่มีสลิป?',
      message: `ลูกค้ายังไม่ได้ส่งสลิปของ ${r.confirm_code} — ยืนยันเฉพาะเมื่อได้รับมัดจำ ${baht(r.deposit_amount)} แล้ว เช่น จ่ายเงินสดที่ร้าน`,
      confirmText: 'ได้รับมัดจำแล้ว ยืนยันเลย'
    });
    if (!c.ok) return;
  }
  await runAction(btn, 'กำลังยืนยัน…', async () => {
    await adminApi('PATCH', `/api/admin/rentals/${encodeURIComponent(id)}/confirm`);
    toast(`ยืนยันมัดจำ ${r.confirm_code} แล้ว · ลูกค้าได้รับแจ้งเตือนในเว็บ`);
    closeDrawer(true);
    await loadAdmin({ quiet: true });
  });
}

async function adminRentalReject(id) {
  const r = ADMIN.rentals.find(x => Number(x.id) === id);
  if (!r) return;
  const c = await askConfirm({
    title: `ปฏิเสธการเช่า ${r.confirm_code}?`,
    message: `${r.user_name} · ${r.instrument_name} ${fmtDay(r.start_date)} – ${fmtDay(r.end_date)} — เครื่องจะกลับมาว่างให้คนอื่นเช่าได้` +
      `${r.slip_url ? '\nลูกค้าแนบสลิปไว้แล้ว ถ้าได้รับเงินจริง ต้องคืนเงินเอง' : ''}\nลูกค้าจะได้รับแจ้งเตือนในเว็บพร้อมเหตุผลด้านล่าง`,
    confirmText: 'ปฏิเสธการเช่า', cancelText: 'กลับ', danger: true,
    reason: { placeholder: 'เหตุผล (ไม่บังคับ แต่ควรใส่ — ลูกค้าจะเห็นในแจ้งเตือน)', presets: RENT_REJECT_PRESETS }
  });
  if (!c.ok) return;
  try {
    await adminApi('PATCH', `/api/admin/rentals/${encodeURIComponent(id)}/cancel`, { note: c.reason });
    toast(`ปฏิเสธการเช่า ${r.confirm_code} แล้ว · แจ้งลูกค้าในเว็บแล้ว`);
    closeDrawer(true);
    await loadAdmin({ quiet: true });
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function adminRentalPickup(id, btn) {
  const r = ADMIN.rentals.find(x => Number(x.id) === id);
  if (!r) return;
  const early = r.start_date > localDateStr();
  const c = await askConfirm({
    title: `ส่งมอบ ${r.instrument_name} ให้คุณ${r.user_name}?`,
    message: `${early ? `⚠️ ยังไม่ถึงวันรับที่จองไว้ (${fmtDate(r.start_date)})\n` : ''}` +
      `เก็บค่าเช่า ${baht(r.rent_price)} (${Number(r.days)} วัน) จากลูกค้าแล้ว\n` +
      `ร้านยังถือมัดจำ ${baht(r.deposit_amount)} ไว้จนกว่าลูกค้าจะคืนเครื่อง — กำหนดคืน ${fmtDate(r.end_date)}`,
    confirmText: 'เก็บค่าเช่าแล้ว ส่งมอบเลย', cancelText: 'กลับ'
  });
  if (!c.ok) return;
  await runAction(btn, 'กำลังบันทึก…', async () => {
    await adminApi('PATCH', `/api/admin/rentals/${encodeURIComponent(id)}/pickup`);
    toast(`ส่งมอบ ${r.confirm_code} แล้ว · กำหนดคืน ${fmtDay(r.end_date)}`);
    closeDrawer(true);
    await loadAdmin({ quiet: true });
  });
}

// รับคืน (mode = 'return') หรือยกเลิกหลังรับมัดจำแล้ว (mode = 'cancel') — ตัดสินว่าจะคืนมัดจำเท่าไร
function openSettleDrawer(id, mode) {
  const r = ADMIN.rentals.find(x => Number(x.id) === id);
  if (!r) return;
  const dep = Number(r.deposit_amount), isReturn = mode === 'return';
  const late = daysLate(r);
  const lateFee = Math.min(dep, late * Number(r.rent_price) / Number(r.days));
  const quick = [
    ['คืนเต็มจำนวน', 0],
    ...(late ? [[`หักค่าเช่าที่เกิน ${late} วัน (${baht(lateFee)})`, lateFee]] : []),
    ['ริบมัดจำทั้งหมด', dep]
  ];
  const body = `
    ${rentalDetailList(r)}
    <p class="cell-sub">ลูกค้า: ${esc(r.user_name)}${r.phone ? ` · ${esc(r.phone)}` : ''}</p>
    ${late ? `<div class="note-box">คืนช้ากว่ากำหนด ${late} วัน — คิดตามค่าเช่าวันละ ${baht(Number(r.rent_price) / Number(r.days))} = ${baht(lateFee)}</div>` : ''}
    <form id="settle-form" class="form" novalidate oninput="updateSettleSum(${dep})"
          onsubmit="event.preventDefault(); submitSettle(${Number(r.id)}, '${isReturn ? 'return' : 'cancel'}')">
      <div class="chips chips-wrap" role="group" aria-label="เลือกยอดหักแบบเร็ว">
        ${quick.map(([label, v]) => `<button type="button" class="chip" onclick="setDeduct(${Number(v)}, ${dep})">${esc(label)}</button>`).join('')}
      </div>
      ${formField({ id: 'st-deduct', label: 'หักจากมัดจำ (บาท)', type: 'number', value: '0',
        attrs: `min="0" max="${dep}" step="1" inputmode="decimal"`, hint: `0 = คืนเต็มจำนวน · หักได้ไม่เกิน ${baht(dep)}` })}
      <label class="form-field" for="st-note">
        <span class="form-label">เหตุผล / หมายเหตุ (ลูกค้าเห็น)</span>
        <div class="chips chips-wrap">${SETTLE_PRESETS[isReturn ? 'return' : 'cancel'].map((p, i) =>
          `<button type="button" class="chip" onclick="byId('st-note').value = SETTLE_PRESETS['${isReturn ? 'return' : 'cancel'}'][${i}]; byId('st-note').focus()">${esc(p)}</button>`).join('')}</div>
        <textarea id="st-note" class="field" rows="2" maxlength="255" aria-describedby="st-note-err"></textarea>
        <span class="form-error-inline" id="st-note-err" role="alert"></span>
      </label>
      <div class="settle-sum" id="st-sum" aria-live="polite"></div>
      <button type="submit" hidden></button>
    </form>`;
  openDrawer(isReturn ? `รับคืน ${r.confirm_code}` : `ยกเลิกการเช่า ${r.confirm_code}`, body, `
    <button class="btn-secondary" onclick="closeDrawer()">กลับ</button>
    <button class="${isReturn ? 'btn-primary' : 'btn-danger'}" id="st-save" onclick="submitSettle(${Number(r.id)}, '${isReturn ? 'return' : 'cancel'}')">
      ${isReturn ? 'ยืนยันรับคืน' : 'ยืนยันยกเลิก'}</button>`);
  updateSettleSum(dep);
}

function setDeduct(v, dep) {
  byId('st-deduct').value = Math.round(v);
  drawerDirty = true;
  updateSettleSum(dep);
}

function updateSettleSum(dep) {
  const raw = byId('st-deduct')?.value.trim();
  const d = raw === '' ? 0 : Number(raw);
  const el = byId('st-sum');
  if (!el) return;
  el.innerHTML = Number.isFinite(d) && d >= 0 && d <= dep
    ? `<span>คืนมัดจำให้ลูกค้า</span><b>${baht(dep - d)}</b>`
    : `<span class="danger-text">ยอดหักต้องอยู่ระหว่าง 0–${baht(dep)}</span>`;
}

async function submitSettle(id, mode) {
  const r = ADMIN.rentals.find(x => Number(x.id) === id);
  if (!r) return;
  clearFieldErrors();
  const dep = Number(r.deposit_amount);
  const raw = byId('st-deduct').value.trim();
  const deduct = raw === '' ? 0 : Number(raw);
  const note = val('st-note');
  if (!Number.isFinite(deduct) || deduct < 0 || deduct > dep) return fieldError('st-deduct', `ใส่ตัวเลข 0–${dep}`);
  if (deduct > 0 && !note) return fieldError('st-note', 'กรุณาใส่เหตุผลที่หักมัดจำ (ลูกค้าจะเห็น)');
  await runAction(byId('st-save'), 'กำลังบันทึก…', async () => {
    const res = await adminApi('PATCH', `/api/admin/rentals/${encodeURIComponent(id)}/${mode}`, { deduct, note });
    toast(`${r.confirm_code}: ${res.message} · แจ้งลูกค้าในเว็บแล้ว`);
    closeDrawer(true);
    await loadAdmin({ quiet: true });
  });
}

// ---------- รายการเครื่องดนตรี ----------
const activeRentalCount = instId => ADMIN.rentals.filter(r => Number(r.instrument_id) === instId && RENTAL_ACTIVE.includes(r.status)).length;

function renderInstrumentsAdmin() {
  byId('admin-instruments').innerHTML = ADMIN.instruments.length ? ADMIN.instruments.map(i => {
    const id = Number(i.id), on = i.status === 'available';
    return `
    <article class="room-admin${on ? '' : ' off'}">
      <button type="button" class="inst-admin-pic${safeInstImg(i.image_url) ? ' has-img' : ''}" onclick="openInstrumentDrawer(${id})"
              aria-label="เปลี่ยนรูป ${esc(i.name)}">${instPic(i)}<span class="inst-pic-hint">${safeInstImg(i.image_url) ? 'เปลี่ยนรูป' : '＋ ใส่รูป'}</span></button>
      <div class="room-admin-head">
        <div>
          <h3>${esc(i.name)}</h3>
          <div class="cell-sub">${esc(i.category || '—')} · มี ${Number(i.quantity)} ชิ้น</div>
        </div>
        <label class="switch">
          <input type="checkbox" ${on ? 'checked' : ''} onchange="toggleInstrument(${id}, this)" aria-label="เปิดให้เช่า ${esc(i.name)}" />
          <span class="slider" aria-hidden="true"></span>
        </label>
      </div>
      <div class="room-admin-price">${baht(i.price_per_day)} <span class="cell-sub">/ วัน · มัดจำ ${baht(i.deposit)}</span></div>
      <p class="room-admin-eq">${esc(i.description || 'ยังไม่ได้ระบุรายละเอียด')}</p>
      <div class="room-admin-foot">
        <span class="cell-sub"><span class="dot ${on ? 'on' : 'off'}"></span>${on ? 'เปิดให้เช่า' : 'งดให้เช่า'} · จอง/เช่าอยู่ ${activeRentalCount(id)} รายการ</span>
        <span class="inst-admin-btns">
          <button class="btn-ghost btn-sm" onclick="openInstrumentDrawer(${id})">แก้ไข</button>
          <button class="btn-ghost btn-sm danger-text" onclick="deleteInstrument(${id})" aria-label="ลบ ${esc(i.name)}">ลบ</button>
        </span>
      </div>
    </article>`;
  }).join('') : emptyState('🎸', 'ยังไม่มีเครื่องดนตรี', 'กด "＋ เพิ่มเครื่องดนตรี" เพื่อเริ่มให้เช่า');
}

async function toggleInstrument(id, input) {
  const i = ADMIN.instruments.find(x => Number(x.id) === id);
  if (!i) return;
  const next = input.checked ? 'available' : 'unavailable';
  if (next === 'unavailable') {
    const n = activeRentalCount(id);
    const c = await askConfirm({
      title: `งดให้เช่า ${i.name}?`,
      message: n ? `ลูกค้าจะจองเพิ่มไม่ได้ ส่วนการเช่าที่มีอยู่ ${n} รายการยังคงอยู่ — ถ้าต้องยกเลิก ให้ทำที่แท็บ "การเช่า"`
        : 'ลูกค้าจะจองเช่าเครื่องนี้ไม่ได้จนกว่าจะเปิดอีกครั้ง',
      confirmText: 'งดให้เช่า', danger: true
    });
    if (!c.ok) { input.checked = true; return; }
  }
  input.disabled = true;
  try {
    await adminApi('PATCH', `/api/admin/instruments/${encodeURIComponent(id)}`, { status: next });
    i.status = next;
    toast(next === 'available' ? `เปิดให้เช่า ${i.name} แล้ว` : `งดให้เช่า ${i.name} แล้ว`);
    renderInstrumentsAdmin();
  } catch (e) {
    input.checked = !input.checked;
    toast(e.message, 'error');
  } finally {
    if (input.isConnected) input.disabled = false;
  }
}

// id ไม่ส่งมา = เพิ่มใหม่
function openInstrumentDrawer(id) {
  const i = id ? ADMIN.instruments.find(x => Number(x.id) === id) : null;
  if (id && !i) return;
  const v = i || { name: '', category: '', description: '', price_per_day: '', deposit: '', quantity: 1, status: 'available' };
  const on = v.status === 'available';
  const idArg = i ? Number(i.id) : 'null';
  const save = `saveInstrument(${idArg})`;
  if (INST_PIC.url) URL.revokeObjectURL(INST_PIC.url);
  Object.assign(INST_PIC, { file: null, url: null });
  const body = `
    <div class="inst-pic-edit">
      <div class="inst-pic-preview" id="if-pic"></div>
      <div class="inst-pic-side">
        <b>รูปโปรไฟล์เครื่องดนตรี</b>
        <span class="form-hint">ลูกค้าเห็นในหน้าเช่าเครื่อง · JPG, PNG, WEBP, GIF · รูปใหญ่ย่อให้อัตโนมัติ${i ? ' · เปลี่ยนแล้วบันทึกทันที' : ''}</span>
        <div class="inst-pic-actions">
          <button type="button" class="btn-secondary btn-sm" id="if-pic-btn" onclick="byId('if-file').click()">เลือกรูป</button>
          <button type="button" class="btn-ghost btn-sm danger-text" id="if-pic-remove" onclick="removeInstrumentPic(${idArg})" hidden>เอารูปออก</button>
        </div>
      </div>
    </div>
    <form id="inst-form" class="form" novalidate onsubmit="event.preventDefault(); ${save}">
      ${formField({ id: 'if-name', label: 'ชื่อเครื่องดนตรี', value: v.name, max: 100, required: true, hint: 'เช่น กีตาร์โปร่ง 41 นิ้ว' })}
      <div class="form-row">
        ${formField({ id: 'if-category', label: 'หมวดหมู่', value: v.category, max: 50, hint: 'เช่น กีตาร์, กลอง, คีย์บอร์ด' })}
        ${formField({ id: 'if-quantity', label: 'จำนวนที่มี (ชิ้น)', value: v.quantity, type: 'number', required: true,
          attrs: 'min="0" max="999" step="1" inputmode="numeric"', hint: 'ให้เช่าพร้อมกันได้กี่ชิ้น' })}
      </div>
      <div class="form-row">
        ${formField({ id: 'if-price', label: 'ค่าเช่าต่อวัน (บาท)', value: v.price_per_day === '' ? '' : Number(v.price_per_day), type: 'number', required: true,
          attrs: 'min="0" max="999999" step="1" inputmode="decimal"', hint: 'ลูกค้าจ่ายที่ร้านวันรับเครื่อง' })}
        ${formField({ id: 'if-deposit', label: 'มัดจำ (บาท)', value: v.deposit === '' ? '' : Number(v.deposit), type: 'number', required: true,
          attrs: 'min="1" max="999999" step="1" inputmode="decimal"', hint: 'ลูกค้าโอนตอนจอง ได้คืนเมื่อคืนเครื่อง' })}
      </div>
      <label class="form-field" for="if-description">
        <span class="form-label">รายละเอียด / อุปกรณ์ที่ให้</span>
        <textarea id="if-description" class="field" rows="3" maxlength="1000">${esc(v.description || '')}</textarea>
        <span class="form-hint">เช่น พร้อมกระเป๋า สายแจ็ก <span class="counter" data-for="if-description"></span></span>
      </label>
      <fieldset class="form-field">
        <legend class="form-label">สถานะ</legend>
        <div class="segmented">
          <label><input type="radio" name="if-status" value="available" ${on ? 'checked' : ''} /> <span>เปิดให้เช่า</span></label>
          <label><input type="radio" name="if-status" value="unavailable" ${on ? '' : 'checked'} /> <span>งดให้เช่า</span></label>
        </div>
      </fieldset>
      <button type="submit" hidden></button>
    </form>
    <input type="file" id="if-file" accept="image/jpeg,image/png,image/webp,image/gif" hidden
           onchange="pickInstrumentPic(${idArg}, this.files[0]); this.value = ''" />`;
  openDrawer(i ? `แก้ไข: ${i.name}` : 'เพิ่มเครื่องดนตรี', body, `
    ${i ? `<button class="btn-ghost danger-text foot-left" onclick="deleteInstrument(${idArg})">ลบเครื่องนี้</button>` : ''}
    <button class="btn-secondary" onclick="closeDrawer()">ยกเลิก</button>
    <button class="btn-primary" id="if-save" onclick="${save}">${i ? 'บันทึก' : 'เพิ่มเครื่องดนตรี'}</button>`);
  setInstPicPreview(i ? safeInstImg(i.image_url) : null, v);
  updateCounters();
}

// ---------- รูปโปรไฟล์เครื่องดนตรี ----------
// แก้ไขเครื่องที่มีอยู่ = อัปโหลดทันที · เพิ่มใหม่ = เก็บไว้ก่อน อัปโหลดหลังบันทึกเครื่องเสร็จ
const INST_PIC = { file: null, url: null };

function setInstPicPreview(src, i) {
  const box = byId('if-pic');
  if (!box) return;
  box.innerHTML = src ? `<img src="${esc(src)}" alt="รูปเครื่องดนตรี" />`
    : `<span aria-hidden="true">${instEmoji(i?.category, i?.name)}</span>`;
  byId('if-pic-remove').hidden = !src;
  byId('if-pic-btn').textContent = src ? 'เปลี่ยนรูป' : 'เลือกรูป';
}

async function pickInstrumentPic(id, file) {
  if (!file) return;
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return toast('ใช้ได้เฉพาะรูป JPG, PNG, WEBP หรือ GIF', 'error');
  const small = await shrinkPopupImage(file);
  if (small.size > 8 * 1024 * 1024) return toast('รูปใหญ่เกิน 8MB', 'error');
  if (!id) {
    if (INST_PIC.url) URL.revokeObjectURL(INST_PIC.url);
    INST_PIC.file = small;
    INST_PIC.url = URL.createObjectURL(small);
    drawerDirty = true;
    setInstPicPreview(INST_PIC.url, { name: val('if-name'), category: val('if-category') });
    return;
  }
  const box = byId('if-pic');
  box.classList.add('busy');
  try {
    const form = new FormData();
    form.append('image', small, small.name);
    const res = await adminApi('PUT', `/api/admin/instruments/${encodeURIComponent(id)}/image`, form);
    const i = ADMIN.instruments.find(x => Number(x.id) === id);
    if (i) i.image_url = res.image_url;
    setInstPicPreview(safeInstImg(res.image_url), i);
    renderInstrumentsAdmin();
    toast('เปลี่ยนรูปแล้ว ลูกค้าเห็นรูปใหม่ทันที');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    box.classList.remove('busy');
  }
}

async function removeInstrumentPic(id) {
  if (!id) {
    if (INST_PIC.url) URL.revokeObjectURL(INST_PIC.url);
    Object.assign(INST_PIC, { file: null, url: null });
    setInstPicPreview(null, { name: val('if-name'), category: val('if-category') });
    return;
  }
  const i = ADMIN.instruments.find(x => Number(x.id) === id);
  try {
    await adminApi('DELETE', `/api/admin/instruments/${encodeURIComponent(id)}/image`);
    if (i) i.image_url = null;
    setInstPicPreview(null, i);
    renderInstrumentsAdmin();
    toast('เอารูปออกแล้ว');
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function deleteInstrument(id) {
  const i = ADMIN.instruments.find(x => Number(x.id) === id);
  if (!i) return;
  const active = activeRentalCount(id);
  if (active) {
    toast(`ลบ ${i.name} ไม่ได้ — ยังมีการจอง/เช่าที่ยังไม่จบ ${active} รายการ ให้จัดการที่แท็บ "การเช่า" ก่อน หรือปิดสวิตช์ให้เช่าไว้แทน`, 'error');
    return;
  }
  const hasHistory = ADMIN.rentals.some(r => Number(r.instrument_id) === id);
  const c = await askConfirm({
    title: `ลบ ${i.name}?`,
    message: 'ลูกค้าจะไม่เห็นเครื่องนี้ในหน้าเช่าอีก และย้อนกลับไม่ได้' +
      (hasHistory ? '\nประวัติการเช่าเดิมของเครื่องนี้ยังเก็บไว้ (ลูกค้าและรายงานยังเห็นชื่อเครื่อง)' : ''),
    confirmText: 'ลบเครื่องดนตรี', cancelText: 'กลับ', danger: true
  });
  if (!c.ok) return;
  try {
    const res = await adminApi('DELETE', `/api/admin/instruments/${encodeURIComponent(id)}`);
    toast(res.message);
    closeDrawer(true);
    await loadAdmin({ quiet: true });
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function saveInstrument(id) {
  const i = id ? ADMIN.instruments.find(x => Number(x.id) === id) : null;
  clearFieldErrors();
  const data = {
    name: val('if-name'), category: val('if-category'), description: val('if-description'),
    price_per_day: byId('if-price').value.trim(), deposit: byId('if-deposit').value.trim(),
    quantity: byId('if-quantity').value.trim(),
    status: document.querySelector('input[name=if-status]:checked').value
  };
  if (!data.name) return fieldError('if-name', 'กรุณาใส่ชื่อเครื่องดนตรี');
  const q = Number(data.quantity);
  if (data.quantity === '' || !Number.isInteger(q) || q < 0 || q > 999) return fieldError('if-quantity', 'ใส่จำนวนเต็ม 0–999');
  if (data.price_per_day === '' || !(Number(data.price_per_day) >= 0) || Number(data.price_per_day) > 999999)
    return fieldError('if-price', 'ใส่ค่าเช่าเป็นตัวเลข 0–999,999');
  if (data.deposit === '' || !(Number(data.deposit) >= 1) || Number(data.deposit) > 999999)
    return fieldError('if-deposit', 'ใส่มัดจำเป็นตัวเลข 1–999,999');
  const nums = { price_per_day: Number(data.price_per_day), deposit: Number(data.deposit), quantity: q };

  let payload;
  if (i) {
    payload = {};
    for (const k of ['name', 'category', 'description', 'status'])
      if (data[k] !== String(i[k] ?? '')) payload[k] = data[k];
    for (const k of Object.keys(nums)) if (nums[k] !== Number(i[k])) payload[k] = nums[k];
    if (!Object.keys(payload).length) { closeDrawer(true); toast('ไม่มีข้อมูลที่เปลี่ยนแปลง', 'info'); return; }
    if ('quantity' in payload && q < activeRentalCount(id)) {
      const c = await askConfirm({
        title: 'จำนวนน้อยกว่าที่ถูกจองไว้',
        message: `ตอนนี้มีการจอง/เช่าค้างอยู่ ${activeRentalCount(id)} รายการ — ระบบจะไม่ยกเลิกให้อัตโนมัติ แต่ลูกค้าจะจองเพิ่มไม่ได้จนกว่าจะว่าง`,
        confirmText: 'บันทึกต่อ'
      });
      if (!c.ok) return;
    }
  } else payload = { ...data, ...nums };

  await runAction(byId('if-save'), 'กำลังบันทึก…', async () => {
    let picFailed = false;
    if (i) await adminApi('PATCH', `/api/admin/instruments/${encodeURIComponent(id)}`, payload);
    else {
      const res = await adminApi('POST', '/api/admin/instruments', payload);
      // รูปที่เลือกไว้ตอนเพิ่มใหม่ → อัปโหลดหลังได้ id ของเครื่องแล้ว
      if (INST_PIC.file) {
        const form = new FormData();
        form.append('image', INST_PIC.file, INST_PIC.file.name);
        await adminApi('PUT', `/api/admin/instruments/${encodeURIComponent(res.id)}/image`, form).catch(() => { picFailed = true; });
      }
    }
    if (picFailed) toast(`เพิ่ม ${data.name} แล้ว แต่อัปโหลดรูปไม่สำเร็จ — กด "แก้ไข" เพื่อใส่รูปอีกครั้ง`, 'info');
    else toast(i ? `บันทึก ${data.name} แล้ว` : `เพิ่ม ${data.name} แล้ว ลูกค้าเห็นในหน้าเช่าเครื่องทันที`);
    closeDrawer(true);
    await loadAdmin({ quiet: true });
  });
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

// ---------- ป๊อปอัป (แอดมิน) ----------
let popupAdmin = null;

async function loadPopupAdmin() {
  try {
    popupAdmin = await adminApi('GET', '/api/admin/popup');
  } catch (e) {
    return toast(e.message, 'error');
  }
  renderPopupAdmin();
}

function renderPopupAdmin() {
  const p = popupAdmin || {};
  const has = !!p.image_url;
  byId('pp-img').hidden = !has;
  if (has && byId('pp-img').getAttribute('src') !== p.image_url) byId('pp-img').src = p.image_url;
  byId('pp-drop').hidden = has;
  byId('pp-preview').classList.toggle('has-image', has);
  for (const id of ['pp-change', 'pp-preview-btn', 'pp-remove']) byId(id).hidden = !has;
  const on = has && p.enabled;
  byId('pp-enabled').checked = on;
  byId('pp-enabled').disabled = !has;
  byId('pp-status').textContent = on ? 'เปิดแสดงอยู่' : 'ปิดอยู่';
  byId('pp-status-sub').textContent = !has ? 'อัปโหลดรูปก่อน แล้วค่อยเปิดแสดง' : on ? 'ลูกค้าจะเห็นเมื่อเปิดหน้าแรก (ครั้งเดียวต่อการเปิดเว็บ)' : 'ลูกค้าจะไม่เห็นป๊อปอัป';
  byId('pp-updated').textContent = has && p.version ? 'แก้ไขล่าสุด ' + timeAgo(p.version) : '';
}

async function savePopup(form, okMsg) {
  const data = await adminApi('PUT', '/api/admin/popup', form);
  popupAdmin = data;
  renderPopupAdmin();
  toast(okMsg || data.message);
  // ให้หน้าแรกของแอดมินเองใช้ข้อมูลล่าสุดด้วย (แต่ไม่เด้งใส่แอดมินทันที)
  SITEPOP.data = data.enabled ? data : { enabled: false };
  if (data.version) sessionStorage.setItem(popupSeenKey(data.version), '1');
}

// รูปใหญ่ → ย่อด้านยาวเหลือ 2000px ก่อนอัปโหลด (GIF ไม่ย่อ จะได้ยังขยับได้)
async function shrinkPopupImage(file) {
  if (file.type === 'image/gif' || file.size < 2 * 1024 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
    return blob && blob.size < file.size ? new File([blob], 'popup.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

async function popupUpload(file) {
  if (!file) return;
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return toast('ใช้ได้เฉพาะรูป JPG, PNG, WEBP หรือ GIF', 'error');
  const small = await shrinkPopupImage(file);
  if (small.size > 8 * 1024 * 1024) return toast('รูปใหญ่เกิน 8MB', 'error');
  const form = new FormData();
  form.append('image', small, small.name);
  // อัปโหลดรูปแรก → เปิดแสดงให้เลย (ปิดได้จากสวิตช์)
  if (!popupAdmin?.image_url) form.append('enabled', '1');
  byId('pp-preview').classList.add('busy');
  try {
    await savePopup(form, popupAdmin?.image_url ? 'เปลี่ยนรูปป๊อปอัปแล้ว' : 'อัปโหลดแล้ว ป๊อปอัปเปิดแสดงให้ลูกค้าแล้ว');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    byId('pp-preview').classList.remove('busy');
  }
}

async function popupToggle(input) {
  const form = new FormData();
  form.append('enabled', input.checked ? '1' : '0');
  input.disabled = true;
  try {
    await savePopup(form, input.checked ? 'เปิดแสดงป๊อปอัปแล้ว' : 'ปิดป๊อปอัปแล้ว');
  } catch (e) {
    input.checked = !input.checked;
    toast(e.message, 'error');
  } finally {
    input.disabled = !popupAdmin?.image_url;
  }
}

async function popupRemove() {
  const c = await askConfirm({ title: 'เอารูปป๊อปอัปออก?', message: 'รูปจะถูกลบ และป๊อปอัปจะปิดแสดง', confirmText: 'เอารูปออก', danger: true });
  if (!c.ok) return;
  const form = new FormData();
  form.append('remove_image', '1');
  form.append('enabled', '0');
  try { await savePopup(form, 'เอารูปป๊อปอัปออกแล้ว'); } catch (e) { toast(e.message, 'error'); }
}

function previewSitePopup() {
  if (popupAdmin?.image_url) showSitePopup(popupAdmin.image_url, { preview: true });
}

// ---------- รูปหน้าโอนเงิน (แอดมิน) ----------
const PAY_IMAGES_MAX = 6;

async function loadPayImagesAdmin() {
  loadPromptPayAdmin();
  await loadPayImages();
  renderPayImagesAdmin();
}

// ---------- QR พร้อมเพย์อัตโนมัติ (แอดมิน) ----------
function renderPromptPayAdmin(s) {
  byId('ppq-id').value = s.promptpay_id || '';
  byId('ppq-name').value = s.promptpay_name || '';
  byId('ppq-preview').hidden = !s.preview;
  if (s.preview) byId('ppq-img').src = s.preview;
  byId('ppq-who').textContent = s.promptpay_id ? [s.promptpay_name, 'พร้อมเพย์ ' + s.display_id].filter(Boolean).join(' · ') : '';
}

async function loadPromptPayAdmin() {
  try { renderPromptPayAdmin(await adminApi('GET', '/api/admin/promptpay')); }
  catch (e) { toast(e.message, 'error'); }
}

byId('ppq-form')?.addEventListener('submit', async e => {
  e.preventDefault();
  const err = byId('ppq-error'), btn = byId('ppq-save');
  const id = byId('ppq-id').value.trim();
  const digits = id.replace(/\D/g, '');
  err.textContent = '';
  if (id && !/^(0\d{9}|66\d{9}|\d{13}|\d{15})$/.test(digits)) {
    err.textContent = 'เลขพร้อมเพย์ต้องเป็นเบอร์มือถือ 10 หลัก หรือเลขบัตรประชาชน 13 หลัก';
    return byId('ppq-id').focus();
  }
  btn.disabled = true;
  try {
    const s = await adminApi('PUT', '/api/admin/promptpay', { promptpay_id: id, promptpay_name: byId('ppq-name').value.trim() });
    renderPromptPayAdmin(s);
    toast(s.message);
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    btn.disabled = false;
  }
});

function renderPayImagesAdmin() {
  const n = payImages.length;
  byId('pi-count').textContent = n ? `${n} / ${PAY_IMAGES_MAX} รูป` : '';
  byId('pi-add-btn').disabled = n >= PAY_IMAGES_MAX;
  byId('pi-add-btn').textContent = n >= PAY_IMAGES_MAX ? `ครบ ${PAY_IMAGES_MAX} รูปแล้ว` : '＋ เพิ่มรูป';
  byId('pi-grid').innerHTML = n ? payImages.map(p => `
    <figure class="payimg-card">
      <a href="${esc(p.image_url)}" target="_blank" rel="noopener"><img src="${esc(p.image_url)}" alt="${esc(p.caption || 'รูปหน้าโอนเงิน')}" loading="lazy" /></a>
      <figcaption>
        <span class="${p.caption ? '' : 'cell-sub'}">${esc(p.caption || 'ไม่มีคำอธิบาย')}</span>
        <button type="button" class="btn-ghost btn-sm danger-text" onclick="payImageRemove(${Number(p.id)})">ลบ</button>
      </figcaption>
    </figure>`).join('')
    : emptyState('🖼️', 'ยังไม่มีรูปในหน้าโอนเงิน', 'ไม่บังคับ — ใส่รูปบัญชีธนาคาร หรือ QR จากแอปธนาคารเพิ่มได้');
}

async function payImageUpload(file) {
  if (!file) return;
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return toast('ใช้ได้เฉพาะรูป JPG, PNG, WEBP หรือ GIF', 'error');
  const small = await shrinkPopupImage(file);
  if (small.size > 8 * 1024 * 1024) return toast('รูปใหญ่เกิน 8MB', 'error');
  const form = new FormData();
  form.append('caption', byId('pi-caption').value.trim());
  form.append('image', small, small.name);
  const btn = byId('pi-add-btn');
  btn.disabled = true;
  btn.textContent = 'กำลังอัปโหลด…';
  try {
    const data = await adminApi('POST', '/api/admin/pay-images', form);
    payImages = data.images;
    byId('pi-caption').value = '';
    toast(data.message);
  } catch (e) {
    toast(e.message, 'error');
  }
  renderPayImagesAdmin();
}

async function payImageRemove(id) {
  const c = await askConfirm({ title: 'ลบรูปนี้?', message: 'ลูกค้าจะไม่เห็นรูปนี้ในหน้าโอนเงินอีก', confirmText: 'ลบรูป', danger: true });
  if (!c.ok) return;
  try {
    const data = await adminApi('DELETE', `/api/admin/pay-images/${id}`);
    payImages = data.images;
    toast(data.message);
  } catch (e) {
    toast(e.message, 'error');
  }
  renderPayImagesAdmin();
}

// ลากรูปมาวาง / Ctrl+V — เฉพาะตอนเปิดแท็บป๊อปอัปของหน้าแอดมิน
const popupTabOpen = () => currentPage === 'admin' && ADMIN.tab === 'popup' && byId('drawer').hidden;
document.addEventListener('dragover', e => {
  if (!popupTabOpen() || !e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  byId('pp-preview').classList.add('drag');
});
document.addEventListener('dragleave', e => { if (!e.relatedTarget) byId('pp-preview')?.classList.remove('drag'); });
document.addEventListener('drop', e => {
  if (!popupTabOpen() || !e.dataTransfer?.files?.length) return;
  e.preventDefault();
  byId('pp-preview').classList.remove('drag');
  popupUpload(e.dataTransfer.files[0]);
});
document.addEventListener('paste', e => {
  if (!popupTabOpen()) return;
  const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
  if (!file) return;
  e.preventDefault();
  popupUpload(file);
});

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
