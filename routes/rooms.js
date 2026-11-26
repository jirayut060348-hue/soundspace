const express = require('express');
const db      = require('../config/db');
const { expireStaleBookings } = require('../config/expireBookings');
const { ALL_SLOTS, isValidDate } = require('../config/booking-rules');
const { serverError } = require('../config/errors');
const router  = express.Router();

// GET /api/rooms — ดูห้องทั้งหมด
router.get('/', async (req, res) => {
  try {
    const [rooms] = await db.query('SELECT * FROM rooms ORDER BY id ASC');
    res.json(rooms);
  } catch (err) {
    serverError(res, err, 'rooms');
  }
});

// GET /api/rooms/:id/availability?date=YYYY-MM-DD — เช็กเวลาว่าง
router.get('/:id/availability', async (req, res) => {
  const { id } = req.params;
  const { date } = req.query;
  if (!date || !isValidDate(date))
    return res.status(400).json({ message: 'กรุณาระบุวันที่ (date=YYYY-MM-DD)' });

  try {
    await expireStaleBookings();

    const [booked] = await db.query(
      `SELECT start_time, end_time FROM bookings
       WHERE room_id = ? AND booking_date = ? AND status != 'cancelled'`,
      [id, date]
    );

    const takenSlots = ALL_SLOTS.filter(slot => booked.some(b => {
      const start = b.start_time.slice(0, 5);
      const end   = b.end_time.slice(0, 5);
      return slot >= start && slot < end;
    }));
    const available  = ALL_SLOTS.filter(s => !takenSlots.includes(s));

    res.json({ date, room_id: id, slots: ALL_SLOTS, available, taken: takenSlots });
  } catch (err) {
    serverError(res, err, 'availability');
  }
});

module.exports = router;
