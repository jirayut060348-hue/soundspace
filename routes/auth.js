const express  = require('express');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const db       = require('../config/db');
const { rateLimit }   = require('../config/rateLimit');
const { serverError } = require('../config/errors');
const router   = express.Router();

// จำกัดการเดารหัสผ่านตอนเปลี่ยนรหัสผ่าน: 10 ครั้ง / 15 นาที / IP
// (หน้า login ไม่จำกัดจำนวนครั้งแล้ว)
const passwordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'พยายามหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่'
});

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
router.post('/change-password', passwordLimiter, async (req, res) => {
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
