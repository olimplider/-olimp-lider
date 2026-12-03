#!/usr/bin/env node
/**
 * Ota-ona hisoblarining fullName'ini student.parentName bilan sinxronlash.
 *
 * Muammo: admin o'quvchini tahrirlaganda (PUT /api/students/:id) endi
 * fullName sinxronlanadi, lekin tarixdagi 15+ ta noto'g'ri yozuv qolgan.
 *
 * Qoidalar (xavfsizlik):
 *  - Faqat avtomatik ismlar yangilanadi: bo'sh, "... ning ota-onasi" yoki
 *    eski parentName ga teng. Qo'lda kiritilgan ism (masalan "Sherzod")
 *    buzilmaydi.
 *  - student.parentName bo'sh bo'lsa — hech narsa qilmaydi.
 *  - Avval DRY-RUN (default): o'zgarishlar CHIQARILADI, yozilmaydi.
 *
 * Ishga tushirish:
 *   node deploy/fix-parent-fullnames.js           # dry-run (xavfsiz)
 *   node deploy/fix-parent-fullnames.js --apply   # haqiqiy yozuv
 *
 * MUHIM: ishga tushirishdan oldin backup oling (deploy/backup.sh).
 *
 * MUHIM 2: server (PM2) ma'lumotni xotirada saqlaydi va har qanday
 * o'zgarishda DB ga qayta yozadi. Shuning uchun script server TO'XTATILGAN
 * holatda ishga tushirilishi kerak:
 *   pm2 stop olimp && node deploy/fix-parent-fullnames.js --apply && pm2 start olimp
 */
require('../server/load-env');
const { Pool } = require('pg');

const APPLY = process.argv.includes('--apply');

function isAutoName(fn) {
  const v = String(fn || '').trim();
  return !v || /ning ota-onasi$/i.test(v);
}

(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  const q = async (k) => (await pool.query('SELECT value FROM app_kv WHERE key=$1', [k])).rows.map((r) => r.value)[0] || [];

  const users = await q('users');
  const students = await q('students');
  const sById = {};
  students.forEach((s) => { sById[s.id] = s; });

  const changes = [];
  const skippedManual = [];
  const skippedNoParentName = [];

  for (const u of users) {
    if (u.role !== 'parent') continue;
    const kids = (Array.isArray(u.studentIds) && u.studentIds.length ? u.studentIds : (u.studentId ? [u.studentId] : []))
      .map((id) => sById[id]).filter(Boolean);
    if (!kids.length) continue;

    // Ko'p farzandli hisobda: parentName bir xil bo'lsa yangilaymiz, aks holda o'tkazamiz
    const parentNames = [...new Set(kids.map((s) => String(s.parentName || '').trim()).filter(Boolean))];
    if (parentNames.length === 0) { skippedNoParentName.push(u.username); continue; }
    if (parentNames.length > 1) { skippedManual.push({ username: u.username, reason: 'farzandlarda turli parentName', values: parentNames }); continue; }

    const target = parentNames[0];
    const current = String(u.fullName || '').trim();
    if (current === target) continue;
    if (!isAutoName(current)) { skippedManual.push({ username: u.username, reason: 'qo`lda kiritilgan ism', current, target }); continue; }

    changes.push({ userId: u.id, username: u.username, from: current || '(bo`sh)', to: target });
  }

  console.log(`\n=== DRY-RUN: ${APPLY ? 'YOZUV REJIMI (--apply)' : 'ozgartirish yozilmaydi'} ===`);
  console.log(`Yangilanadi: ${changes.length} | Qo'lda ism (tegilmaydi): ${skippedManual.length} | parentName bosh: ${skippedNoParentName.length}`);
  for (const c of changes) console.log(`  [${c.username}] "${c.from}"  ->  "${c.to}"`);
  if (skippedManual.length) {
    console.log("\nQo'lda ismlar (saqlanadi):");
    for (const s of skippedManual) console.log(`  [${s.username}] ${s.reason}: "${s.current}" -> "${s.target}"`);
  }

  if (!APPLY) {
    console.log('\nYozuv uchun: node deploy/fix-parent-fullnames.js --apply');
    await pool.end();
    return;
  }

  // --- YOZUV ---
  const byId = {};
  changes.forEach((c) => { byId[c.userId] = c.to; });
  const updated = users.map((u) => (byId[u.id] !== undefined ? { ...u, fullName: byId[u.id] } : u));
  await pool.query(
    'UPDATE app_kv SET value = $1::jsonb WHERE key = $2',
    [JSON.stringify(updated), 'users']
  );
  console.log(`\nYazildi: ${changes.length} ta ota-ona fullName yangilandi.`);
  await pool.end();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
