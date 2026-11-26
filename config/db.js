const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     process.env.DB_PORT     || 3306,
  user:     process.env.DB_USER     || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME     || 'soundspace_db',
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: ['DATE'],
  // ฐานข้อมูลบนคลาวด์ (Aiven, TiDB ฯลฯ) บังคับใช้ SSL — ตั้ง DB_SSL=true
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined
});

module.exports = pool;
