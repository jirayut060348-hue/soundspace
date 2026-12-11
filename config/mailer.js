// ส่งอีเมลถึงลูกค้าผ่าน SMTP (เช่น Gmail)
// ตั้งค่าใน .env: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM (ไม่บังคับ), SITE_URL (ไม่บังคับ)
// ถ้าไม่ได้ตั้งค่า ระบบจะข้ามการส่งอีเมลไปเฉย ๆ — แจ้งเตือนในเว็บยังทำงานปกติ
const nodemailer = require('nodemailer');

const SEND_TIMEOUT_MS = 10000;

function config() {
  const env = k => String(process.env[k] || '').trim();
  const host = env('SMTP_HOST');
  if (!host) return null;
  const port = Number(env('SMTP_PORT')) || 587;
  const user = env('SMTP_USER');
  return {
    host, port,
    secure: port === 465,            // 465 = SSL ตั้งแต่ต้น · 587 = STARTTLS
    auth: user ? { user, pass: env('SMTP_PASS') } : undefined,
    from: env('MAIL_FROM') || (user ? `DD MUSIC <${user}>` : 'DD MUSIC <no-reply@localhost>')
  };
}

let transporter = null, transporterKey = '';
let warned = false;

function getTransport() {
  const cfg = config();
  if (!cfg) {
    if (!warned) { console.log('Email: ยังไม่ได้ตั้ง SMTP_HOST — ข้ามการส่งอีเมลแจ้งลูกค้า'); warned = true; }
    return null;
  }
  const key = JSON.stringify(cfg);
  if (!transporter || key !== transporterKey) {
    transporter = nodemailer.createTransport({
      host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.auth,
      connectionTimeout: SEND_TIMEOUT_MS, greetingTimeout: SEND_TIMEOUT_MS, socketTimeout: SEND_TIMEOUT_MS
    });
    transporterKey = key;
  }
  return { transporter, from: cfg.from };
}

const enabled = () => !!config();

// คืนค่า 'sent' | 'skipped' (ไม่ได้ตั้งค่า) — ส่งไม่สำเร็จจะ throw
async function sendMail({ to, subject, text, html }) {
  const t = getTransport();
  if (!t) return 'skipped';
  await t.transporter.sendMail({ from: t.from, to, subject, text, html });
  return 'sent';
}

// ---- อีเมลแจ้งลูกค้าว่าร้านยกเลิกการจอง ----
const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function cancelEmail({ name, code, room, date, time, reason, paid, siteUrl }) {
  const historyUrl = siteUrl ? siteUrl.replace(/\/+$/, '') + '/#history' : '';
  const reasonText = reason || 'ร้านไม่ได้ระบุเหตุผล หากสงสัยกรุณาติดต่อร้าน';
  const subject = `ร้านยกเลิกการจอง ${code} — DD MUSIC`;
  const text = [
    `สวัสดีคุณ${name}`,
    '',
    `ทางร้านขออภัย การจองห้องซ้อมของคุณถูกยกเลิก`,
    '',
    `รหัสการจอง: ${code}`,
    `ห้อง: ${room}`,
    `วันที่: ${date}`,
    `เวลา: ${time} น.`,
    `เหตุผล: ${reasonText}`,
    paid ? '\nหากโอนเงินไปแล้ว กรุณาติดต่อร้านเรื่องการคืนเงิน' : '',
    historyUrl ? `\nดูรายละเอียดหรือจองเวลาใหม่: ${historyUrl}` : '',
    '',
    'DD MUSIC',
    '(อีเมลนี้ส่งอัตโนมัติ)'
  ].join('\n');

  const row = (k, v) => `<tr><td style="padding:6px 0;color:#6b6b6b;width:110px;vertical-align:top">${k}</td><td style="padding:6px 0;color:#1a1a1a">${v}</td></tr>`;
  const html = `
<!DOCTYPE html><html lang="th"><body style="margin:0;background:#f5f5f7;font-family:'Segoe UI',Tahoma,sans-serif">
  <div style="max-width:520px;margin:0 auto;padding:24px 16px">
    <div style="font-size:18px;font-weight:700;color:#3C3489;margin-bottom:14px">🎵 DD MUSIC</div>
    <div style="background:#fff;border:1px solid #e8e8e8;border-radius:14px;padding:22px 22px 18px">
      <div style="display:inline-block;background:#FDF1EC;color:#8F2F10;font-size:13px;font-weight:600;border-radius:20px;padding:3px 12px;margin-bottom:10px">การจองถูกยกเลิก</div>
      <p style="margin:0 0 6px;font-size:16px;color:#1a1a1a">สวัสดีคุณ${escHtml(name)}</p>
      <p style="margin:0 0 14px;font-size:14px;color:#444;line-height:1.7">ทางร้านขออภัย การจองห้องซ้อมของคุณถูกยกเลิก รายละเอียดดังนี้</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        ${row('รหัสการจอง', `<b style="font-family:Consolas,monospace">${escHtml(code)}</b>`)}
        ${row('ห้อง', escHtml(room))}
        ${row('วันที่', escHtml(date))}
        ${row('เวลา', escHtml(time) + ' น.')}
      </table>
      <div style="background:#FFF6E5;color:#6B4600;border-radius:10px;padding:10px 14px;font-size:14px;margin:14px 0 0;line-height:1.6">
        <b>เหตุผล:</b> ${escHtml(reasonText)}
        ${paid ? '<br>หากโอนเงินไปแล้ว กรุณาติดต่อร้านเรื่องการคืนเงิน' : ''}
      </div>
      ${historyUrl ? `<p style="margin:18px 0 4px;text-align:center"><a href="${escHtml(historyUrl)}" style="display:inline-block;background:#5F56C9;color:#fff;text-decoration:none;font-weight:600;font-size:14px;border-radius:10px;padding:11px 22px">ดูการจองของฉัน / จองเวลาใหม่</a></p>` : ''}
    </div>
    <p style="font-size:12px;color:#888;text-align:center;margin:14px 0 0">อีเมลนี้ส่งอัตโนมัติจากระบบจองห้อง DD MUSIC</p>
  </div>
</body></html>`;
  return { subject, text, html };
}

// ---- อีเมลลิงก์ตั้งรหัสผ่านใหม่ (ลืมรหัสผ่าน) ----
function resetEmail({ name, url, minutes }) {
  const subject = 'ตั้งรหัสผ่านใหม่ — DD MUSIC';
  const text = [
    `สวัสดีคุณ${name}`,
    '',
    'เราได้รับคำขอตั้งรหัสผ่านใหม่สำหรับบัญชีของคุณ',
    `กดลิงก์ด้านล่างเพื่อตั้งรหัสผ่านใหม่ (ใช้ได้ ${minutes} นาที และใช้ได้ครั้งเดียว)`,
    '',
    url,
    '',
    'ถ้าคุณไม่ได้ขอ ไม่ต้องทำอะไร รหัสผ่านเดิมยังใช้ได้ตามปกติ',
    '',
    'DD MUSIC',
    '(อีเมลนี้ส่งอัตโนมัติ)'
  ].join('\n');

  const html = `
<!DOCTYPE html><html lang="th"><body style="margin:0;background:#f5f5f7;font-family:'Segoe UI',Tahoma,sans-serif">
  <div style="max-width:520px;margin:0 auto;padding:24px 16px">
    <div style="font-size:18px;font-weight:700;color:#3C3489;margin-bottom:14px">🎵 DD MUSIC</div>
    <div style="background:#fff;border:1px solid #e8e8e8;border-radius:14px;padding:22px 22px 18px">
      <div style="display:inline-block;background:#EEEDFE;color:#3C3489;font-size:13px;font-weight:600;border-radius:20px;padding:3px 12px;margin-bottom:10px">ตั้งรหัสผ่านใหม่</div>
      <p style="margin:0 0 6px;font-size:16px;color:#1a1a1a">สวัสดีคุณ${escHtml(name)}</p>
      <p style="margin:0 0 16px;font-size:14px;color:#444;line-height:1.7">เราได้รับคำขอตั้งรหัสผ่านใหม่สำหรับบัญชีของคุณ กดปุ่มด้านล่างเพื่อตั้งรหัสผ่านใหม่</p>
      <p style="margin:0 0 16px;text-align:center"><a href="${escHtml(url)}" style="display:inline-block;background:#5F56C9;color:#fff;text-decoration:none;font-weight:600;font-size:15px;border-radius:10px;padding:12px 26px">ตั้งรหัสผ่านใหม่</a></p>
      <p style="margin:0 0 10px;font-size:13px;color:#6b6b6b;line-height:1.6">ลิงก์นี้ใช้ได้ ${minutes} นาที และใช้ได้ครั้งเดียว ถ้ากดปุ่มไม่ได้ ให้คัดลอกลิงก์นี้ไปเปิดในเบราว์เซอร์:<br><span style="word-break:break-all;color:#5F56C9">${escHtml(url)}</span></p>
      <div style="background:#F5F5F7;color:#444;border-radius:10px;padding:10px 14px;font-size:13px;line-height:1.6">ถ้าคุณไม่ได้ขอ ไม่ต้องทำอะไร รหัสผ่านเดิมยังใช้ได้ตามปกติ</div>
    </div>
    <p style="font-size:12px;color:#888;text-align:center;margin:14px 0 0">อีเมลนี้ส่งอัตโนมัติจากระบบจองห้อง DD MUSIC</p>
  </div>
</body></html>`;
  return { subject, text, html };
}

module.exports = { sendMail, cancelEmail, resetEmail, enabled, config };
