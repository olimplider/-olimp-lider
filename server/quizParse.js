// Word (.docx) va matndan onlayn test savollarini parse qilish.
// Format: "1. Savol?" / "A) variant" / "Javob: B" (yoki "To'g'ri javob: B", "*B").
// Bu modul faqat PREVIEW uchun — hech qanday ma'lumot yozmaydi.

// --- .docx -> matn ---
// docx = ZIP; ichidagi word/document.xml da <w:p> (paragraf) va <w:t> (matn) yacheykalari.
async function docxToText(buffer) {
  if (!buffer || buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new Error("Bu .docx fayl emas (yoki fayl buzilgan). Eski .doc bo'lsa, Word'da .docx formatida saqlang.");
  }
  const JSZip = require('jszip');
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (e) {
    throw new Error("Faylni ochib bo'lmadi (buzilgan .docx?): " + e.message);
  }
  const entry = zip.file('word/document.xml');
  if (!entry) throw new Error("Fayl ichida word/document.xml topilmadi — bu Word hujjati emas.");
  const xml = await entry.async('string');
  return xmlToText(xml);
}

// XML dan matn: paragraflar (\n), jadval/yacheyka ichidagi matn ketma-ket.
function xmlToText(xml) {
  return String(xml)
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')          // paragraf tugashi -> yangi qator
    .replace(/<\/w:tc>/g, '\n')         // jadval hujaychasi tugashi -> yangi qator
    .replace(/<[^>]+>/g, '')            // qolgan teglar olib tashlanadi
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')         // ortiqcha bo'sh qatorlar
    .trim();
}

// --- Matn -> savollar ---
// Qatordagi birinchi harf: A) B) C) D) ... (1) 2) ham variant sifatida qabul qilinadi,
// lekin savol boshida faqat raqamli nomerlash ishlatiladi: "1." yoki "1)" yoki "1-".
const RE_OPT = /^\s*([A-Da-d])\s*[).\-]\s*(.+)$/;
const RE_OPT_NUM = /^\s*([1-9])\s*\)\s*(.+)$/;              // 1) 2) 3) 4) raqamli variantlar
const RE_OPT_STAR = /^\s*\*\s*([A-Da-d])\s*[).\-]\s*(.+)$/;   // *B) to'g'ri belgilangan variant
const RE_OPT_STAR_NUM = /^\s*\*\s*([1-9])\s*\)\s*(.+)$/;
const RE_QNUM = /^\s*(\d{1,3})\s*[.\-]\s*(.+)$/;             // "1." yoki "1-" — savol boshi
const RE_ANS = /^\s*(?:Javob|To'g'ri javob|Tog'ri javob|JAVOB)\s*[:\-]\s*([A-Da-d1-9])\s*[).]?\s*$/i;
const RE_ANS_INLINE = /^\s*(?:Javob|To'g'ri javob|Tog'ri javob|JAVOB)\s*[:\-]\s*([A-Da-d1-9])\s*[).]?\s*(.*)$/i;

function letterIndex(letter) {
  return letter.toUpperCase().charCodeAt(0) - 65; // A=0, B=1, C=2, D=3
}

/**
 * Matndan savollarni ajratib oladi.
 * @param {string} text
 * @returns {{questions:Array, errors:string[], warnings:string[]}}
 *  questions: {text, options:[], correct:number|-1, ball:number}
 *  correct = -1 bo'lsa — javob aniqlanmagan (saqlashda o'qituvchi belgilaydi).
 */
function parseQuizText(text) {
  const errors = [];
  const warnings = [];
  const questions = [];
  if (!text || !String(text).trim()) {
    return { questions, errors: ['Matn bo\'sh'], warnings };
  }

  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  let cur = null; // {text, opts:[{letter,text,star}], answer:letter|null}

  function flush() {
    if (!cur) return;
    const opts = cur.opts.filter((o) => o.text.trim());
    if (!cur.text || !cur.text.trim()) {
      if (opts.length) warnings.push(`Savol matni yo'q (${opts.length} ta variant tashlab qoldirildi)`);
      cur = null;
      return;
    }
    if (opts.length < 2) {
      warnings.push(`"${cur.text.slice(0, 40)}..." — kamida 2 ta variant topilmadi, savol o'tkazib yuborildi`);
      cur = null;
      return;
    }
    // To'g'ri javobni aniqlash: 1) "Javob: X" qatori, 2) *X belgisi, 3) yo'q -> -1
    let correct = -1;
    if (cur.answer) {
      const idx = opts.findIndex((o) => o.letter.toUpperCase() === cur.answer.toUpperCase());
      if (idx >= 0) correct = idx;
      else warnings.push(`"${cur.text.slice(0, 30)}..." — Javob: ${cur.answer} variantlar orasida topilmadi`);
    }
    if (correct < 0) {
      const starIdx = opts.findIndex((o) => o.star);
      if (starIdx >= 0) correct = starIdx;
    }
    if (correct < 0) warnings.push(`"${cur.text.slice(0, 30)}..." — to'g'ri javob aniqlanmadi (qo'lda belgilang)`);
    questions.push({
      text: cur.text.trim(),
      options: opts.map((o) => o.text.trim()),
      correct,
      ball: 0, // ball preview'da o'qituvchi tomonidan tahrirlanadi
    });
    cur = null;
  }

  for (const raw of lines) {
    const line = raw.replace(/\u00a0/g, ' ');
    if (!line.trim()) continue;

    const ansM = line.match(RE_ANS_INLINE);
    if (ansM && cur) {
      // "Javob: B" yoki "Javob: B" qolgan matn bilan
      if (!ansM[2] || !ansM[2].trim()) cur.answer = ansM[1];
      // aks holda (masalan "Javob: B varianti") — javob sifatida emas, savol matni davomi deb o'tamiz
      if (ansM[2] && ansM[2].trim() && RE_ANS.test(line)) cur.answer = ansM[1];
      continue;
    }

    const starM = line.match(RE_OPT_STAR);
    if (starM && cur) {
      cur.opts.push({ letter: starM[1], text: starM[2], star: true });
      continue;
    }
    const starNumM = line.match(RE_OPT_STAR_NUM);
    if (starNumM && cur) {
      cur.opts.push({ letter: starNumM[1], text: starNumM[2], star: true });
      continue;
    }

    const optM = line.match(RE_OPT);
    if (optM && cur) {
      // "A) 10" — variant. Savol matni ham "1) savol" ko'rinishida bo'lishi mumkin:
      // variant faqat savol allaqachon boshlanganda qabul qilinadi (cur !== null).
      cur.opts.push({ letter: optM[1], text: optM[2], star: false });
      continue;
    }

    // Raqamli qator: "1) 5" variantmi yoki "1) Savol?" yangi savolmi?
    // Agar savol ochiq va raqam navbatdagi variant raqamiga teng bo'lsa -> variant.
    // Aks holda (savol yopiq / raqam katta) -> yangi savol.
    const numM = line.match(/^\s*(\d{1,3})\s*\)\s*(.+)$/);
    if (numM) {
      const n = Number(numM[1]);
      const isNextOption = cur && n === cur.opts.length + 1 && n <= 9;
      if (isNextOption) {
        cur.opts.push({ letter: numM[1], text: numM[2], star: false });
        continue;
      }
      flush();
      cur = { text: numM[2], opts: [], answer: null };
      continue;
    }

    const qM = line.match(RE_QNUM);
    if (qM) {
      // Yangi savol boshlandi (raqamli nomerlash)
      flush();
      cur = { text: qM[2], opts: [], answer: null };
      continue;
    }

    if (cur) {
      // "Javob: X" qatoridan keyin kelgan erkin matn — savol emas (izoh/sarlavha):
      // savolga yopishmaydi, tashlab ketiladi.
      if (cur.answer) continue;
      // Savol matnining davomi (yoki variant sifatida tanilmagan qator)
      cur.text += ' ' + line.trim();
    }
    // cur === null bo'lsa — nazorat nomi/sarlavhasi kabi qatorlar tashlab ketiladi
  }
  flush();

  if (!questions.length) errors.push("Savollar topilmadi. Format: \"1. Savol?\" / \"A) variant\" / \"Javob: B\"");
  return { questions, errors, warnings };
}

module.exports = { docxToText, xmlToText, parseQuizText };
