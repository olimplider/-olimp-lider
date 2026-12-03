// ---------- ONLAYN TEST (QUIZ) MODULI ----------
// O'qituvchi onlayn test tuzadi → ota-ona panelidan o'quvchi topshiradi →
// server o'zi baholaydi → natija mavjud tests.results jadvaliga yoziladi.
//
// Xavfsizlik qoidalari (bu faylga tegishli):
//  1) Ota-ona/ovoz beruvchi API JAVOBLARNI (correct) HECH QACHON qaytarmaydi.
//  2) Vaqt chegarasi server tomonida: startedAt + timeLimitSec (client taymer ishonilmaydi).
//  3) Urinishlar soni server tomonida majburiy (maxAttempts, default 1).
//  4) Baholash faqat serverda (submit paytida).
//
// Ulanishi (index.js):
//   const quiz = require('./quiz');
//   ...
//   quiz.register(app, authRequired);

const db = require('./db');

// ---------- Yordamchilar ----------

// Ota-ona JWT sididagi farzand ID lari (bitta login — ko'p farzand)
function parentStudentIds(req) {
  const u = req.user || {};
  if (Array.isArray(u.studentIds) && u.studentIds.length) return u.studentIds.map(Number);
  return u.studentId ? [Number(u.studentId)] : [];
}

// Ota-ona shu o'quvchining ota-onasimi?
function parentOwnsStudent(req, studentId) {
  return parentStudentIds(req).includes(Number(studentId));
}

// Onlayn testni ID bo'yicha olish (mode='online' bo'lishi shart)
function getOnlineTest(id) {
  const test = db.store.tests.find((t) => t.id === Number(id));
  if (!test || test.mode !== 'online') return null;
  return test;
}

// Savolni "javobsiz" ko'rinishda qaytarish (correct olib tashlanadi!)
function publicQuestions(test) {
  return (Array.isArray(test.questions) ? test.questions : []).map((q, i) => ({
    index: i,
    text: q.text,
    options: Array.isArray(q.options) ? q.options : [],
    ball: Number(q.ball) || 0,
    // DIQQAT: correct bu yerda YO'Q — javob sızmasligi uchun.
  }));
}

// Testning umumiy balli
function totalBall(test) {
  if (Array.isArray(test.questions) && test.questions.length) {
    return test.questions.reduce((s, q) => s + (Number(q.ball) || 0), 0);
  }
  return Number(test.maxScore) || 0;
}

// O'quvchi barcha urinishlari
function attemptsOf(testId, studentId) {
  return db.store.quiz_attempts.filter(
    (a) => a.testId === Number(testId) && a.studentId === Number(studentId)
  );
}

// Rejalashtirilgan (server tomonidagi) vaqt chegarasi:
// bitirishga ruxsat etilgan oxirgi vaqt (ms).
// timeLimitSec bo'lmasa — chegarasiz (null).
function deadlineOf(test, attempt) {
  const limit = Number(test.timeLimitSec) || 0;
  if (!limit || !attempt.startedAt) return null;
  return new Date(attempt.startedAt).getTime() + limit * 1000;
}

// ---------- Ota-ona: onlayn testlar ro'yxati ----------
// Faqat ota-onaning o'z farzandi sinfiga tegishli onlayn testlar.
// Savollar (va ayniqsa correct) BU yerda ham qaytarilmaydi — faqat meta.
function listForParent(req) {
  const ids = parentStudentIds(req);
  if (!ids.length) return [];
  const myStudents = db.store.students.filter((s) => ids.includes(Number(s.id)));
  const myClasses = new Set(myStudents.map((s) => s.className));
  return db.store.tests
    .filter((t) => t.mode === 'online' && myClasses.has(t.className))
    .map((t) => ({
      id: t.id,
      title: t.title,
      className: t.className,
      subject: t.subject,
      date: t.date,
      timeLimitSec: Number(t.timeLimitSec) || 0,
      maxAttempts: Number(t.maxAttempts) || 1,
      totalBall: totalBall(t),
      questionsCount: Array.isArray(t.questions) ? t.questions.length : 0,
      // Har bir farzand uchun oxirgi natija (bitta login — ko'p farzand)
      attempts: ids.map((sid) => {
        const list = attemptsOf(t.id, sid);
        const last = list.length ? list[list.length - 1] : null;
        return {
          studentId: sid,
          count: list.filter((a) => a.finishedAt).length,
          best: list.length ? Math.max(...list.map((a) => Number(a.score) || 0)) : null,
          lastScore: last && last.finishedAt ? Number(last.score) : null,
          lastFinishedAt: last && last.finishedAt ? last.finishedAt : null,
        };
      }),
    }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

// ---------- Router ----------
// index.js dan authRequired olinadi (u yerda JWT_SECRET bilan ishlaydi).
function register(app, authRequired) {
  // ---- Ota-ona uchun onlayn test oqimi ----

  // Ro'yxat (meta, javobsiz)
  app.get('/api/parent/tests', authRequired, (req, res) => {
    if (req.user.role !== 'parent') return res.status(403).json({ error: 'Ruxsat yo`q' });
    res.json(listForParent(req));
  });

  // Savollar — correct HOLDsiz (maxfiylik: javob sızmasligi shart)
  app.get('/api/parent/tests/:id/quiz', authRequired, (req, res) => {
    if (req.user.role !== 'parent') return res.status(403).json({ error: 'Ruxsat yo`q' });
    const test = getOnlineTest(req.params.id);
    if (!test) return res.status(404).json({ error: 'Onlayn test topilmadi' });

    // O'quvchi sinfi test sinfiga mos bo'lishi shart
    const ids = parentStudentIds(req);
    const ok = db.store.students.some(
      (s) => ids.includes(Number(s.id)) && s.className === test.className
    );
    if (!ok) return res.status(403).json({ error: 'Bu test sizga tegishli emas' });

    res.json({
      id: test.id,
      title: test.title,
      subject: test.subject,
      className: test.className,
      timeLimitSec: Number(test.timeLimitSec) || 0,
      maxAttempts: Number(test.maxAttempts) || 1,
      totalBall: totalBall(test),
      questions: publicQuestions(test), // <- correct yo'q
    });
  });

  // Attempt ochish (yoki davom etayotganini qaytarish)
  app.post('/api/parent/tests/:id/start', authRequired, (req, res) => {
    if (req.user.role !== 'parent') return res.status(403).json({ error: 'Ruxsat yo`q' });
    const test = getOnlineTest(req.params.id);
    if (!test) return res.status(404).json({ error: 'Onlayn test topilmadi' });

    const studentId = Number((req.body || {}).studentId);
    if (!parentOwnsStudent(req, studentId)) {
      return res.status(403).json({ error: 'Bu o`quvchi sizga tegishli emas' });
    }
    const student = db.store.students.find((s) => s.id === studentId);
    if (!student || student.className !== test.className) {
      return res.status(403).json({ error: 'O`quvchi bu sinfga tegishli emas' });
    }

    const maxAttempts = Number(test.maxAttempts) || 1;
    const all = attemptsOf(test.id, studentId);
    const finished = all.filter((a) => a.finishedAt);

    // Davom etayotgan attempt bor va hali muddati tugmagan — shuni qaytaramiz
    const active = all.find((a) => {
      if (a.finishedAt) return false;
      const dl = deadlineOf(test, a);
      return !dl || Date.now() <= dl;
    });
    if (active) {
      return res.json({ attemptId: active.id, startedAt: active.startedAt, resumed: true });
    }

    if (finished.length >= maxAttempts) {
      return res.status(403).json({ error: `Urinishlar soni tugagan (max ${maxAttempts})` });
    }

    const attempt = {
      id: db.nextId('quiz_attempts'),
      testId: test.id,
      studentId,
      answers: [],
      score: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    db.store.quiz_attempts.push(attempt);
    db.saveCollection('quiz_attempts');
    res.status(201).json({ attemptId: attempt.id, startedAt: attempt.startedAt, resumed: false });
  });

  // Javob yuborish — BAHO faqat serverda
  app.post('/api/parent/tests/:id/submit', authRequired, (req, res) => {
    if (req.user.role !== 'parent') return res.status(403).json({ error: 'Ruxsat yo`q' });
    const test = getOnlineTest(req.params.id);
    if (!test) return res.status(404).json({ error: 'Onlayn test topilmadi' });

    const b = req.body || {};
    const attemptId = Number(b.attemptId);
    const attempt = db.store.quiz_attempts.find(
      (a) => a.id === attemptId && a.testId === test.id
    );
    if (!attempt || !parentOwnsStudent(req, attempt.studentId)) {
      return res.status(404).json({ error: 'Urinish topilmadi' });
    }
    if (attempt.finishedAt) return res.status(409).json({ error: 'Allaqachon topshirilgan' });

    // Vaqt chegarasi — SERVER taymeri (client taymeri ishonilmaydi)
    const dl = deadlineOf(test, attempt);
    if (dl && Date.now() > dl) {
      // Muddat o'tgan: javoblar qabul qilinmaydi, attempt yopiladi (ball 0)
      attempt.finishedAt = new Date().toISOString();
      attempt.score = 0;
      attempt.expired = true;
      db.saveCollection('quiz_attempts');
      return res.status(400).json({ error: 'Vaqt tugagan', expired: true });
    }

    const questions = Array.isArray(test.questions) ? test.questions : [];
    if (!questions.length) return res.status(400).json({ error: 'Savollar topilmadi' });

    // Javoblar: massiv (index → tanlangan variant indexi), noto'g'ri/no'malum — rad etiladi
    const raw = Array.isArray(b.answers) ? b.answers : [];
    const answers = questions.map((_, i) => {
      const v = Number(raw[i]);
      const optCount = Array.isArray(q_options(questions[i])) ? q_options(questions[i]).length : 0;
      return Number.isInteger(v) && v >= 0 && v < optCount ? v : null;
    });

    // Server baholaydi
    let score = 0;
    let correctCount = 0;
    questions.forEach((q, i) => {
      const ball = Number(q.ball) || 0;
      if (answers[i] !== null && Number(q.correct) === answers[i]) {
        score += ball;
        correctCount += 1;
      }
    });

    attempt.answers = answers;
    attempt.score = score;
    attempt.finishedAt = new Date().toISOString();
    db.saveCollection('quiz_attempts');

    // Natijani mavjud tests.results ga yozish (qo'lda kiritilgan natijalar bilan bir xil format)
    const results = Array.isArray(test.results) ? test.results : [];
    const idx = results.findIndex((r) => r.studentId === attempt.studentId);
    const prev = idx >= 0 ? Number(results[idx].score) || 0 : 0;
    // Eng yuqori ball saqlanadi (qayta topshirish pastga tushirmasligi uchun)
    const newScore = Math.max(prev, score);
    if (idx >= 0) results[idx].score = newScore;
    else results.push({ studentId: attempt.studentId, score: newScore });
    test.results = results;
    db.saveCollection('tests');

    res.json({
      ok: true,
      score,
      savedScore: newScore,
      total: totalBall(test),
      correctCount,
      questionsCount: questions.length,
    });
  });

  // Savol variantlari soni (yordamchi, submit ichida)
  function q_options(q) {
    return q && Array.isArray(q.options) ? q.options : [];
  }
}

module.exports = {
  register,
  // Test uchun (keyingi vazifalarda export qilinadi):
  parentStudentIds,
  parentOwnsStudent,
  getOnlineTest,
  publicQuestions,
  totalBall,
  attemptsOf,
  deadlineOf,
};
