// =============================================================================
// LOKAL ISHGA TUSHIRISH (production'siz) — DEZINFECTED RUNNER
//
// Nima uchun bu skript kerak:
//   .env.local da DATABASE_URL (production Neon) va TELEGRAM_BOT_TOKEN
//   (production bot) bor. Oddiy `npm start` shularni o'qib, production'ga
//   YOZISHI va production bot bilan POLLING boshlashi mumkin.
//
// Bu skript ularni oldindan bloklaydi:
//   - DATABASE_URL  -> lokal port (ulanmasdan rad etiladi) -> JSON fayl rejimi
//   - TELEGRAM_BOT_TOKEN -> yaroqsiz qiymat -> bot ishlamaydi (polling yo'q)
//
// Ishlatish:  node start-local.js   (repo ildizidan)
// Port:       http://localhost:3000
// Ma'lumot:   ./data/*..json (production DB ga YOZILMAYDI)
// =============================================================================
const path = require('path');

// 1) Muhitni blokla (load-env faqat BO'SH qiymatni qayta yozadi — shuning uchun
//    bu qiymatlar bo'sh emas, "rad etuvchi" bo'lishi shart)
process.env.DATABASE_URL = 'postgres://127.0.0.1:1/none'; // lokal port -> tez rad etiladi
delete process.env.DB_URL;
process.env.TELEGRAM_BOT_TOKEN = 'lokal-token-yaroqsiz'; // getMe xato -> polling yo'q
process.env.PORT = process.env.PORT || '3000';
// Lokal admin yaratish uchun (faqat lokal data/ uchun, production uchun emas)
if (!process.env.ADMIN_BOOTSTRAP_PASSWORD) process.env.ADMIN_BOOTSTRAP_PASSWORD = 'lokal-admin-2026';

console.log('=== LOKAL REJIM (production DB va Telegram OCHIRILGAN) ===');
console.log('DB: JSON fayl ->', path.join(__dirname, 'data'));
console.log('Telegram: o`chirilgan');

// 2) Serverni yukla (load-env shu qiymatlarni o`zgartirmaydi — ular bo`sh emas)
require('./server/index.js');
