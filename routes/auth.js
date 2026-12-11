const express  = require('express');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const db       = require('../config/db');
const crypto   = require('crypto');
const mailer   = require('../config/mailer');
const { serverError } = require('../config/errors');
const router   = express.Router();

// ลืมรหัสผ่าน: ลิงก์ใช้ได้ 30 นาที · ขอซ้ำบัญชีเดิมได้ทุก 60 วินาที (กันอีเมลรัว ไม่ได้บล็อกผู้ใช้)
const RESET_MINUTES  = 30;
const RESET_COOLDOWN = 60;
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const TOKEN_RE = /^[a-f0-9]{64}$/;

// Middleware: ตรวจ JWT Token
function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ message: 'กรุณาเข้าสู่ระบบ' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ message: 'Token ไม่ถูกต้องหรือหมดอายุ' });
  }
}

// รูปแบบอีเมลพื้นฐาน: ชื่อ@โดเมน.นามสกุล ไม่มีช่องว่าง
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// hash สำหรับเทียบเมื่อไม่พบอีเมล — ให้ใช้เวลาตอบเท่ากับกรณีรหัสผิด จะได้เดาไม่ได้ว่าอีเมลไหนมีบัญชี
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);
const BAD_LOGIN  = 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';

// POST /api/auth/register
router.post('/register', async (req, res) => {
  const { password, phone } = req.body;
  const name  = typeof req.body.name  === 'string' ? req.body.name.trim()  : req.body.name;
  const email = typeof req.body.email === 'string' ? req.body.email.trim() : req.body.email;
  if (!name || !email || !password || [name, email, password].some(v => typeof v !== 'string'))
    return res.status(400).json({ message: 'กรุณากรอกข้อมูลให้ครบ' });
  if (email.length > 100 || !EMAIL_RE.test(email))
    return res.status(400).json({ message: 'รูปแบบอีเมลไม่ถูกต้อง' });
  if (name.length > 100)
    return res.status(400).json({ message: 'ชื่อยาวเกิน 100 ตัวอักษร' });
  if (typeof phone === 'string' && phone.length > 20)
    return res.status(400).json({ message: 'เบอร์โทรยาวเกิน 20 ตัวอักษร' });
  if (password.length < 6)
    return res.status(400).json({ message: 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร' });

  try {
    const [existing] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length) return res.status(409).json({ message: 'อีเมลนี้ถูกใช้แล้ว' });

    const hashed = await bcrypt.hash(password, 10);
    const [result] = await db.query(
      'INSERT INTO users (name, email, password, phone) VALUES (?, ?, ?, ?)',
      [name, email, hashed, typeof phone === 'string' && phone ? phone : null]
    );

    const token = jwt.sign(
      { id: result.insertId, name, email, role: 'user' },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(201).json({ message: 'สมัครสมาชิกสำเร็จ', token });
  } catch (err) {
    serverError(res, err, 'register');
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password)
    return res.status(400).json({ message: 'กรุณากรอก email และ password' });

  try {
    const [rows] = await db.query('SELECT * FROM users WHERE email = ?', [email]);
    const user  = rows[0];
    const match = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);
    if (!user || !match) return res.status(401).json({ message: BAD_LOGIN });

    const token = jwt.sign(
      { id: user.id, name: user.name, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({ message: 'เข้าสู่ระบบสำเร็จ', token, role: user.role });
  } catch (err) {
    serverError(res, err, 'login');
  }
});

// POST /api/auth/change-password
router.post('/change-password', async (req, res) => {
  const { email, old_password, new_password } = req.body;
  if (!email || !old_password || !new_password || [email, old_password, new_password].some(v => typeof v !== 'string'))
    return res.status(400).json({ message: 'กรุณากรอกข้อมูลให้ครบ' });
  if (new_password.length < 6)
    return res.status(400).json({ message: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' });
  if (new_password === old_password)
    return res.status(400).json({ message: 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม' });

  try {
    const [rows] = await db.query('SELECT id, password FROM users WHERE email = ?', [email]);
    const match = await bcrypt.compare(old_password, rows.length ? rows[0].password : DUMMY_HASH);
    if (!rows.length || !match) return res.status(401).json({ message: 'อีเมลหรือรหัสผ่านเดิมไม่ถูกต้อง' });

    const hashed = await bcrypt.hash(new_password, 10);
    await db.query('UPDATE users SET password = ? WHERE id = ?', [hashed, rows[0].id]);

    res.json({ message: 'เปลี่ยนรหัสผ่านสำเร็จ' });
  } catch (err) {
    serverError(res, err, 'change-password');
  }
});

// POST /api/auth/forgot-password — ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่อีเมล
// ตอบข้อความเดียวกันเสมอ ไม่ว่าจะมีบัญชีหรือไม่ จะได้เดาไม่ได้ว่าอีเมลไหนสมัครไว้
const FORGOT_OK = 'ถ้าอีเมลนี้มีบัญชีอยู่ เราได้ส่งลิงก์ตั้งรหัสผ่านใหม่ไปให้แล้ว';
router.post('/forgot-password', async (req, res) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim() : '';
  if (!email || email.length > 100 || !EMAIL_RE.test(email))
    return res.status(400).json({ message: 'รูปแบบอีเมลไม่ถูกต้อง' });
  if (!mailer.enabled())
    return res.status(503).json({ message: 'ระบบส่งอีเมลยังไม่พร้อมใช้งาน กรุณาติดต่อร้านเพื่อให้ผู้ดูแลตั้งรหัสผ่านใหม่ให้' });

  try {
    await db.query('DELETE FROM password_resets WHERE expires_at < NOW() - INTERVAL 1 DAY');
    const [[user]] = await db.query('SELECT id, name, email FROM users WHERE email = ?', [email]);
    if (!user) return res.json({ message: FORGOT_OK });

    const [[recent]] = await db.query(
      'SELECT id FROM password_resets WHERE user_id = ? AND created_at > NOW() - INTERVAL ? SECOND LIMIT 1',
      [user.id, RESET_COOLDOWN]
    );
    if (recent) return res.json({ message: FORGOT_OK });   // เพิ่งส่งไป ไม่ต้องส่งซ้ำ

    const token = crypto.randomBytes(32).toString('hex');
    // ขอลิงก์ใหม่ → ลิงก์เก่าที่ยังไม่ได้ใช้ใช้ไม่ได้อีก
    await db.query('UPDATE password_resets SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL', [user.id]);
    await db.query(
      'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, NOW() + INTERVAL ? MINUTE)',
      [user.id, sha256(token), RESET_MINUTES]
    );

    const site = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const mail = mailer.resetEmail({ name: user.name, url: `${site}/#reset-password/${token}`, minutes: RESET_MINUTES });
    try {
      await mailer.sendMail({ to: user.email, ...mail });
    } catch (err) {
      console.error('forgot-password: ส่งอีเมลไม่สำเร็จ —', err.message);
      await db.query('DELETE FROM password_resets WHERE token_hash = ?', [sha256(token)]);
      return res.status(502).json({ message: 'ส่งอีเมลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง หรือติดต่อร้าน' });
    }
    res.json({ message: FORGOT_OK });
  } catch (err) {
    serverError(res, err, 'forgot-password');
  }
});

async function findReset(token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  const [[row]] = await db.query(
    `SELECT r.id, r.user_id, u.email FROM password_resets r JOIN users u ON u.id = r.user_id
     WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > NOW()`,
    [sha256(token)]
  );
  return row || null;
}
const BAD_RESET = 'ลิงก์นี้หมดอายุหรือถูกใช้ไปแล้ว กรุณาขอลิงก์ใหม่';

// GET /api/auth/reset-password/:token — เช็กว่าลิงก์ยังใช้ได้ (หน้าเว็บจะได้บอกทันทีถ้าหมดอายุ)
router.get('/reset-password/:token', async (req, res) => {
  try {
    const row = await findReset(req.params.token);
    if (!row) return res.status(410).json({ message: BAD_RESET });
    res.json({ email: row.email });
  } catch (err) {
    serverError(res, err, 'reset-password/check');
  }
});

// POST /api/auth/reset-password — ตั้งรหัสผ่านใหม่ด้วยลิงก์จากอีเมล
router.post('/reset-password', async (req, res) => {
  const { token, new_password } = req.body;
  if (typeof new_password !== 'string' || new_password.length < 6)
    return res.status(400).json({ message: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' });

  try {
    const row = await findReset(token);
    if (!row) return res.status(410).json({ message: BAD_RESET });

    // ปิดลิงก์ก่อน (เช็ก used_at IS NULL อีกรอบ) — กดซ้ำพร้อมกันจะสำเร็จแค่ครั้งเดียว
    const [claim] = await db.query('UPDATE password_resets SET used_at = NOW() WHERE id = ? AND used_at IS NULL', [row.id]);
    if (!claim.affectedRows) return res.status(410).json({ message: BAD_RESET });

    await db.query('UPDATE users SET password = ? WHERE id = ?', [await bcrypt.hash(new_password, 10), row.user_id]);
    await db.query('UPDATE password_resets SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL', [row.user_id]);
    res.json({ message: 'ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว', email: row.email });
  } catch (err) {
    serverError(res, err, 'reset-password');
  }
});

// GET /api/auth/me
router.get('/me', authMiddleware, async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT id, name, email, phone, role, created_at FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ message: 'ไม่พบบัญชีผู้ใช้นี้' });
    res.json(rows[0]);
  } catch (err) {
    serverError(res, err, 'me');
  }
});

module.exports = router;
module.exports.authMiddleware = authMiddleware;
module.exports.EMAIL_RE = EMAIL_RE;
