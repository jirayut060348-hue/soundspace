// ทดสอบการแจ้งเตือน Telegram / หา Chat ID
// วิธีใช้: npm run telegram:test
require('dotenv').config();
const { callApi, sendMessage, config } = require('../config/telegram');

async function main() {
  if (!process.env.TELEGRAM_BOT_TOKEN) {
    console.log('ยังไม่ได้ใส่ TELEGRAM_BOT_TOKEN ใน .env (ขอได้จาก @BotFather ใน Telegram)');
    process.exit(1);
  }

  const me = await callApi('getMe');
  console.log(`เชื่อมต่อบอทได้: @${me.username}`);

  if (!config()) {
    // ยังไม่มี Chat ID — ดึงจากข้อความล่าสุดที่มีคนทักบอท
    const updates = await callApi('getUpdates');
    const chats = new Map();
    for (const u of updates) {
      const chat = (u.message || u.channel_post || u.my_chat_member || {}).chat;
      if (chat) chats.set(chat.id, chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username);
    }
    if (!chats.size) {
      console.log(`ยังไม่เจอแชตไหนเลย — เปิด Telegram แล้วพิมพ์อะไรก็ได้หา @${me.username} (หรือเพิ่มบอทเข้ากลุ่ม) แล้วรันคำสั่งนี้ใหม่`);
    } else {
      console.log('เจอแชตเหล่านี้ เอาเลขไปใส่ TELEGRAM_CHAT_ID ใน .env:');
      for (const [id, name] of chats) console.log(`  ${id}   (${name})`);
    }
    process.exit(0);
  }

  await sendMessage('🔔 <b>ทดสอบแจ้งเตือน SoundSpace</b>\nถ้าเห็นข้อความนี้ แปลว่าตั้งค่าเรียบร้อย มีคนจองห้องเมื่อไหร่จะเด้งมาที่นี่ทันที');
  console.log('ส่งข้อความทดสอบแล้ว ลองเปิด Telegram ดูได้เลย');
  process.exit(0);
}

main().catch(err => {
  console.error('ทดสอบไม่สำเร็จ:', err.message);
  process.exit(1);
});
