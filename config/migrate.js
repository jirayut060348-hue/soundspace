const fs     = require('fs');
const path   = require('path');
const bcrypt = require('bcryptjs');
const db     = require('./db');

// hash ตัวอย่างใน schema.sql (login ไม่ได้) — ใช้ตรวจว่าแอดมินยังไม่ได้ตั้งรหัสผ่าน
const PLACEHOLDER_HASH = '$2a$10$examplehashedpassword';

async function columnExists(table, column) {
  const [cols] = await db.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  return cols.length > 0;
}

async function indexExists(table, index) {
  const [rows] = await db.query(
    `SELECT 1 FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
    [table, index]
  );
  return rows.length > 0;
}

// สร้างตาราง + ข้อมูลตัวอย่างจาก schema.sql ในฐานข้อมูลที่เชื่อมต่ออยู่ (DB_NAME)
// รันได้ทุกครั้งที่เปิดเซิร์ฟเวอร์: CREATE TABLE IF NOT EXISTS และ INSERT แบบไม่ทับข้อมูลเดิม
// ทำให้ deploy บนคลาวด์ได้เลยโดยไม่ต้องรัน npm run db:init เอง
async function ensureSchema() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')
    .split('\n').filter(line => !line.trim().startsWith('--')).join('\n');
  const statements = sql.split(/;\s*(?:\n|$)/).map(s => s.trim()).filter(Boolean)
    // ข้าม CREATE DATABASE / USE — บนคลาวด์ใช้ฐานข้อมูลที่ผู้ให้บริการสร้างไว้แล้ว
    .filter(s => !/^(CREATE\s+DATABASE|USE)\b/i.test(s));
  for (const stmt of statements) await db.query(stmt);
}

// ตั้งรหัสผ่านแอดมินจาก ADMIN_PASSWORD (ตั้งใน Environment ของโฮสต์)
// ทำเฉพาะตอนที่แอดมินยังใช้ hash ตัวอย่าง — เปลี่ยนรหัสผ่านทีหลังแล้วจะไม่ถูกเขียนทับ
// ลืมรหัสแอดมิน: ตั้ง ADMIN_PASSWORD_RESET=true แล้วรีสตาร์ต ระบบจะเขียนทับด้วย ADMIN_PASSWORD
// (login ได้แล้วให้ลบ ADMIN_PASSWORD_RESET ออก ไม่งั้นทุกครั้งที่รีสตาร์ตจะถูกตั้งกลับ)
async function ensureAdminPassword() {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) return;
  if (password.length < 8) {
    console.warn('ADMIN_PASSWORD สั้นเกินไป (ต้อง 8 ตัวขึ้นไป) — ข้ามการตั้งรหัสแอดมิน');
    return;
  }
  const hash = await bcrypt.hash(password, 10);
  if (process.env.ADMIN_PASSWORD_RESET === 'true') {
    const [result] = await db.query("UPDATE users SET password = ? WHERE role = 'admin'", [hash]);
    console.warn(`Migration: รีเซ็ตรหัสผ่านแอดมิน ${result.affectedRows} บัญชีจาก ADMIN_PASSWORD — ลบ ADMIN_PASSWORD_RESET ออกเมื่อ login ได้แล้ว`);
    return;
  }
  const [result] = await db.query(
    "UPDATE users SET password = ? WHERE role = 'admin' AND password = ?",
    [hash, PLACEHOLDER_HASH]
  );
  if (result.affectedRows) console.log('Migration: ตั้งรหัสผ่านแอดมินจาก ADMIN_PASSWORD แล้ว');
}

// ปรับฐานข้อมูลเดิมให้ตรงกับโค้ดปัจจุบัน โดยไม่ต้องสร้างใหม่
async function migrate() {
  await ensureSchema();

  // เลิกเก็บรหัสผ่านแบบอ่านได้: ลบคอลัมน์ password_plain ที่โค้ดเวอร์ชันเก่าเคยสร้างไว้
  // (รหัสผ่านจริงยังอยู่ในคอลัมน์ password แบบ bcrypt hash ผู้ใช้ login ได้ตามปกติ)
  if (await columnExists('users', 'password_plain')) {
    await db.query('ALTER TABLE users DROP COLUMN password_plain');
    console.log('Migration: removed users.password_plain (plaintext passwords deleted)');
  }

  // เหตุผลที่แอดมินยกเลิก/ปฏิเสธการจอง (ลูกค้าเห็นในหน้าประวัติ)
  if (!(await columnExists('bookings', 'admin_note'))) {
    await db.query('ALTER TABLE bookings ADD COLUMN admin_note VARCHAR(255) NULL AFTER confirm_code');
    console.log('Migration: added bookings.admin_note');
  }

  // สถานะการส่งอีเมลของแต่ละแจ้งเตือน (ตารางที่สร้างไว้ก่อนมีระบบอีเมลยังไม่มีคอลัมน์นี้)
  if (!(await columnExists('notifications', 'email_status'))) {
    await db.query('ALTER TABLE notifications ADD COLUMN email_status VARCHAR(10) NULL AFTER read_at');
    console.log('Migration: added notifications.email_status');
  }

  // แจ้งเตือนเรื่องการเช่าเครื่องดนตรี (ตาราง rentals สร้างใน schema.sql แล้ว)
  if (!(await columnExists('notifications', 'rental_id'))) {
    await db.query(
      `ALTER TABLE notifications ADD COLUMN rental_id INT NULL AFTER booking_id,
       ADD CONSTRAINT fk_notifications_rental FOREIGN KEY (rental_id) REFERENCES rentals(id) ON DELETE CASCADE`
    );
    console.log('Migration: added notifications.rental_id');
  }

  // รูปโปรไฟล์เครื่องดนตรี + ลบแบบซ่อน (เครื่องที่มีประวัติการเช่า)
  if (!(await columnExists('instruments', 'image_url'))) {
    await db.query('ALTER TABLE instruments ADD COLUMN image_url VARCHAR(255) NULL AFTER status');
    console.log('Migration: added instruments.image_url');
  }
  if (!(await columnExists('instruments', 'archived'))) {
    await db.query('ALTER TABLE instruments ADD COLUMN archived TINYINT(1) NOT NULL DEFAULT 0 AFTER image_url');
    console.log('Migration: added instruments.archived');
  }

  // รูปภาพของประกาศ (แทนการแนบ PDF)
  if (!(await columnExists('announcements', 'images'))) {
    await db.query('ALTER TABLE announcements ADD COLUMN images TEXT NULL AFTER body');
    console.log('Migration: added announcements.images');
  }

  // index ช่วยให้คิวรีที่เรียกบ่อยไม่ต้องไล่อ่านทั้งตารางเมื่อการจองเยอะขึ้น
  const bookingIndexes = {
    idx_room_date:      '(room_id, booking_date)',   // เช็กเวลาว่าง / กันจองซ้อน
    idx_status_created: '(status, created_at)'       // ยกเลิกอัตโนมัติเมื่อไม่ส่งสลิป
  };
  for (const [name, cols] of Object.entries(bookingIndexes)) {
    if (!(await indexExists('bookings', name))) {
      await db.query(`ALTER TABLE bookings ADD INDEX ${name} ${cols}`);
      console.log(`Migration: added index bookings.${name}`);
    }
  }

  await ensureAdminPassword();

  // ไฟล์เก็บในฐานข้อมูล: ต้องรับข้อมูลก้อนใหญ่ได้ (PDF สูงสุด 10MB) — XAMPP ตั้งมาแค่ 1MB
  const [[{ packet }]] = await db.query('SELECT @@max_allowed_packet AS packet');
  if (packet < 16 * 1024 * 1024)
    console.warn(`คำเตือน: max_allowed_packet ของฐานข้อมูลเป็น ${Math.round(packet / 1048576)}MB ` +
      '— ไฟล์ใหญ่จะอัปโหลดไม่ได้ ให้ตั้ง max_allowed_packet=32M ใน my.ini แล้วรีสตาร์ต MySQL');
}

module.exports = { migrate };
