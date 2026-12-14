-- =========================================
-- SoundSpace Database Schema
-- ระบบจองห้องซ้อมดนตรี
-- รันซ้ำได้: ตาราง/ข้อมูลที่มีอยู่แล้วจะไม่ถูกเขียนทับ
--   npm run db:init   (หรือ mysql -u root -p < config/schema.sql)
-- =========================================

CREATE DATABASE IF NOT EXISTS soundspace_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE soundspace_db;

-- ตารางผู้ใช้งาน
CREATE TABLE IF NOT EXISTS users (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(100) NOT NULL,
  email       VARCHAR(100) NOT NULL UNIQUE,
  password    VARCHAR(255) NOT NULL,  -- bcrypt hash เท่านั้น ห้ามเก็บรหัสผ่านจริง
  phone       VARCHAR(20),
  role        ENUM('user', 'admin') DEFAULT 'user',
  created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ตารางห้องซ้อม
CREATE TABLE IF NOT EXISTS rooms (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(50)  NOT NULL,
  type        VARCHAR(50),
  capacity    VARCHAR(20),
  price       DECIMAL(8,2) NOT NULL,
  equipment   TEXT,
  status      ENUM('available', 'unavailable') DEFAULT 'available',
  image_url   VARCHAR(255),
  created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ตารางการจอง
CREATE TABLE IF NOT EXISTS bookings (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  user_id       INT NOT NULL,
  room_id       INT NOT NULL,
  booking_date  DATE NOT NULL,
  start_time    TIME NOT NULL,
  end_time      TIME NOT NULL,
  duration_hrs  INT NOT NULL DEFAULT 1,
  total_price   DECIMAL(8,2) NOT NULL,
  status      ENUM('pending', 'confirmed', 'cancelled') DEFAULT 'pending',
  slip_url      VARCHAR(255),
  confirm_code  VARCHAR(20) UNIQUE,
  admin_note    VARCHAR(255),                         -- เหตุผลที่แอดมินยกเลิก/ปฏิเสธ (ลูกค้าเห็น)
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (room_id) REFERENCES rooms(id),
  INDEX idx_room_date (room_id, booking_date),       -- เช็กเวลาว่าง / กันจองซ้อน
  INDEX idx_status_created (status, created_at)      -- งานยกเลิกอัตโนมัติเมื่อไม่ส่งสลิป
);

-- ตารางข่าวประชาสัมพันธ์ (แนบรูปได้สูงสุด 6 รูปต่อประกาศ)
CREATE TABLE IF NOT EXISTS announcements (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  title       VARCHAR(150) NOT NULL,
  body        TEXT,
  images      TEXT,                  -- JSON: ["/uploads/announcements/img-xxxx.jpg", ...]
  pdf_url     VARCHAR(255),          -- ประกาศรุ่นเก่าที่แนบ PDF (แนบใหม่ไม่ได้แล้ว แต่ยังเปิดอ่านได้)
  pdf_name    VARCHAR(255),          -- ชื่อไฟล์เดิมที่แอดมินอัปโหลด (ไว้แสดงผล)
  pinned      TINYINT(1) NOT NULL DEFAULT 0,
  created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- ไฟล์ที่อัปโหลด (สลิป / PDF ประกาศ) เก็บในฐานข้อมูล — ไม่หายเมื่อเซิร์ฟเวอร์บนคลาวด์รีสตาร์ต
CREATE TABLE IF NOT EXISTS files (
  path        VARCHAR(255) PRIMARY KEY,   -- เช่น /uploads/slip-xxxx.jpg
  mime        VARCHAR(100) NOT NULL,
  size        INT NOT NULL,
  data        LONGBLOB NOT NULL,
  created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- เครื่องดนตรีให้เช่า (เช่าเป็นวัน) — quantity = จำนวนชิ้นที่ร้านมี · deposit = มัดจำต่อการเช่า 1 ครั้ง
CREATE TABLE IF NOT EXISTS instruments (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  category      VARCHAR(50),
  description   TEXT,
  price_per_day DECIMAL(8,2) NOT NULL,
  deposit       DECIMAL(8,2) NOT NULL,
  quantity      INT NOT NULL DEFAULT 1,
  status        ENUM('available', 'unavailable') DEFAULT 'available',
  image_url     VARCHAR(255) NULL,                -- รูปโปรไฟล์ /uploads/instrument/instrument-xxxx.jpg
  archived      TINYINT(1) NOT NULL DEFAULT 0,    -- ลบแล้วแต่มีประวัติการเช่า → ซ่อนไว้ ไม่ลบจริง
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- การเช่าเครื่องดนตรี
-- ขั้นตอน: pending (รอโอนมัดจำ/รอร้านตรวจ) → reserved (ร้านถือมัดจำไว้ รอรับเครื่อง) → picked_up (รับเครื่องแล้ว จ่ายค่าเช่าที่ร้าน)
--          → returned (คืนเครื่องแล้ว คืนมัดจำ) · ยกเลิกได้ก่อนรับเครื่อง → cancelled
-- มัดจำ: unpaid → held (ร้านถือไว้) → refunded (คืนแล้ว อาจหักบางส่วน = deposit_deduct) / forfeited (ริบทั้งหมด)
CREATE TABLE IF NOT EXISTS rentals (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  user_id         INT NOT NULL,
  instrument_id   INT NOT NULL,
  start_date      DATE NOT NULL,                       -- วันรับเครื่อง
  end_date        DATE NOT NULL,                       -- วันคืนเครื่อง (นับรวมเป็นวันเช่า)
  days            INT NOT NULL,
  rent_price      DECIMAL(10,2) NOT NULL,              -- ค่าเช่าทั้งหมด (จ่ายที่ร้านวันรับเครื่อง)
  deposit_amount  DECIMAL(10,2) NOT NULL,              -- มัดจำ (โอนตอนจอง แนบสลิป)
  status          ENUM('pending', 'reserved', 'picked_up', 'returned', 'cancelled') DEFAULT 'pending',
  deposit_status  ENUM('unpaid', 'held', 'refunded', 'forfeited') DEFAULT 'unpaid',
  deposit_deduct  DECIMAL(10,2) NOT NULL DEFAULT 0,    -- ส่วนที่หักจากมัดจำ (เสียหาย / คืนช้า / ไม่มารับ)
  slip_url        VARCHAR(255),
  confirm_code    VARCHAR(20) UNIQUE,
  admin_note      VARCHAR(255),                        -- เหตุผลที่ยกเลิก / หักมัดจำ (ลูกค้าเห็น)
  picked_up_at    DATETIME NULL,
  returned_at     DATETIME NULL,
  created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (instrument_id) REFERENCES instruments(id),
  INDEX idx_inst_dates (instrument_id, start_date, end_date),  -- เช็กจำนวนที่ว่าง
  INDEX idx_rent_status_created (status, created_at)            -- ยกเลิกอัตโนมัติเมื่อไม่ส่งสลิปมัดจำ
);

-- การแจ้งเตือนในเว็บ (ไอคอนกระดิ่ง) — ถึงลูกค้า (ร้านยกเลิกการจอง) และถึงแอดมิน (จองใหม่ / ส่งสลิป / ลูกค้ายกเลิก)
CREATE TABLE IF NOT EXISTS notifications (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NOT NULL,
  booking_id  INT NULL,
  rental_id   INT NULL,                   -- แจ้งเตือนเรื่องการเช่าเครื่องดนตรี
  type        VARCHAR(30) NOT NULL,       -- ลูกค้า: booking_cancelled · แอดมิน: admin_new_booking / admin_slip_uploaded / admin_user_cancelled
  title       VARCHAR(150) NOT NULL,
  body        VARCHAR(500),
  read_at     DATETIME NULL,
  email_status VARCHAR(10) NULL,           -- sent / failed / skipped (ยังไม่ตั้งค่า SMTP)
  created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  FOREIGN KEY (rental_id) REFERENCES rentals(id) ON DELETE CASCADE,
  INDEX idx_user_created (user_id, created_at)
);

-- ป๊อปอัปรูปภาพหน้าแรก (มีแถวเดียว id = 1) — แอดมินอัปโหลดรูป/เปิด-ปิดได้
CREATE TABLE IF NOT EXISTS site_popup (
  id          INT PRIMARY KEY,
  image_url   VARCHAR(255) NULL,       -- /uploads/popup/popup-xxxx.jpg
  enabled     TINYINT(1) NOT NULL DEFAULT 0,
  updated_at  DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- รูปในหน้า "โอนเงินแล้วแนบสลิป" (เช่น QR พร้อมเพย์, รูปบัญชีธนาคาร) — แอดมินเพิ่ม/ลบได้
CREATE TABLE IF NOT EXISTS pay_images (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  image_url   VARCHAR(255) NOT NULL,   -- /uploads/payment/payment-xxxx.jpg
  caption     VARCHAR(100) NULL,
  created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ค่าตั้งของร้านที่แอดมินแก้ได้จากหน้าเว็บ (เช่น promptpay_id, promptpay_name)
CREATE TABLE IF NOT EXISTS shop_settings (
  name        VARCHAR(50) PRIMARY KEY,
  value       VARCHAR(255) NULL,
  updated_at  DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- ลิงก์ตั้งรหัสผ่านใหม่ (ลืมรหัสผ่าน) — เก็บแค่ hash ของ token ใช้ได้ครั้งเดียว หมดอายุใน 30 นาที
CREATE TABLE IF NOT EXISTS password_resets (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NOT NULL,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expires_at  DATETIME NOT NULL,
  used_at     DATETIME NULL,
  created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_user_created (user_id, created_at)
);

-- =========================================
-- ข้อมูลตัวอย่าง (ใส่เฉพาะตอนที่ยังไม่มีข้อมูล)
-- =========================================

INSERT INTO rooms (name, type, capacity, price, equipment, status)
SELECT * FROM (
  SELECT 'ห้อง A — Basic',  'Basic',  '2–4 คน', 150.00, 'ระบบเสียงมาตรฐาน, แอมป์กีตาร์', 'available' UNION ALL
  SELECT 'ห้อง B — Studio', 'Studio', '4–8 คน', 250.00, 'มิกเซอร์, มอนิเตอร์, DI Box', 'available' UNION ALL
  SELECT 'ห้อง C — Band',   'Band',   '4–6 คน', 200.00, 'กลองชุด, แอมป์กีตาร์, แอมป์เบส', 'available' UNION ALL
  SELECT 'ห้อง D — Vocal',  'Vocal',  '1–3 คน', 180.00, 'ห้องเสียง ISO, ไมโครโฟน Condenser', 'available'
) AS sample
WHERE NOT EXISTS (SELECT 1 FROM rooms);

INSERT INTO instruments (name, category, description, price_per_day, deposit, quantity, status)
SELECT * FROM (
  SELECT 'กีตาร์โปร่ง 41 นิ้ว',          'กีตาร์',     'พร้อมกระเป๋า ปิ๊ก และคาโป้', 150.00, 1000.00, 3, 'available' UNION ALL
  SELECT 'กีตาร์ไฟฟ้า + แอมป์ 20W',      'กีตาร์',     'พร้อมสายแจ็ก กระเป๋า และสายสะพาย', 250.00, 2000.00, 2, 'available' UNION ALL
  SELECT 'เบสไฟฟ้า 4 สาย',               'เบส',        'พร้อมสายแจ็กและกระเป๋า', 250.00, 2000.00, 1, 'available' UNION ALL
  SELECT 'คีย์บอร์ด 61 คีย์ + ขาตั้ง',     'คีย์บอร์ด',  'พร้อมอะแดปเตอร์และที่วางโน้ต', 300.00, 2500.00, 2, 'available' UNION ALL
  SELECT 'กลองไฟฟ้า',                    'กลอง',       'พร้อมเก้าอี้ ไม้กลอง และหูฟัง', 500.00, 5000.00, 1, 'available' UNION ALL
  SELECT 'คาฮอง',                        'กลอง',       'พร้อมกระเป๋า', 120.00, 800.00, 2, 'available' UNION ALL
  SELECT 'ไมโครโฟนไดนามิก + สาย',         'ไมโครโฟน',   'สาย XLR 5 เมตร พร้อมขาตั้ง', 100.00, 500.00, 4, 'available'
) AS sample
WHERE NOT EXISTS (SELECT 1 FROM instruments);

-- hash ด้านล่างเป็นค่าตัวอย่าง login ไม่ได้ — หลังสร้างฐานข้อมูลให้รัน:
--   npm run admin:password -- <รหัสผ่านใหม่>
-- (INSERT IGNORE: ถ้ามีบัญชีนี้อยู่แล้ว จะไม่ทับรหัสผ่านเดิม)
INSERT IGNORE INTO users (name, email, password, phone, role) VALUES
  ('Admin SoundSpace', 'admin@soundspace.com', '$2a$10$examplehashedpassword', '099-999-9999', 'admin');
