const fs = require('fs');
const path = require('path');
const { parsePDF } = require('./parse_and_test_all_new_exams.cjs');

const baseDir = 'C:/Users/boony/Downloads/นวก พัฒนาชุมชน (พัฒนากร)';
const examOutDir = path.join(__dirname, '../data/cdd/exams');
const cardOutFile = path.join(__dirname, '../data/cdd/cards.json');
const metaOutFile = path.join(__dirname, '../data/cdd/new_parts_meta.json');

const LATIN_TO_THAI = { A: 'ก', B: 'ข', C: 'ค', D: 'ง' };
const THAI_TO_LATIN = { ก: 'A', ข: 'B', ค: 'C', ง: 'D' };

function normalize(str) {
  // Join split digits produced by PDF text extraction (e.g. "1 1" -> "11", "2 0" -> "20")
  let prev;
  let s = str;
  do {
    prev = s;
    s = s.replace(/(\d)\s+(\d)/g, '$1$2');
  } while (s !== prev);
  return s.replace(/\s+/g, ' ').trim();
}

function isNoiseLine(line) {
  if (!line) return true;
  if (line.includes('ความรู้ความสามารถเฉพาะตำแหน่งที่ใช้ในการปฏิบัติงาน')) return true;
  if (/^-{4,}\s*-*$/.test(line)) return true;
  if (/^\d{1,3}$/.test(line)) return true; // stray page number
  return false;
}

function parseGridLine(line) {
  // Strip punctuation used as separators (dots, parentheses) but keep letters/digits
  const cleaned = line.replace(/[\.\)\(]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  const tokens = cleaned.split(' ');
  if (tokens.length < 2 || tokens.length % 2 !== 0) return null;
  const pairs = [];
  for (let i = 0; i < tokens.length; i += 2) {
    if (!/^\d{1,3}$/.test(tokens[i])) return null;
    if (!/^[ก-ง]$/.test(tokens[i + 1])) return null;
    pairs.push({ num: parseInt(tokens[i], 10), ans: THAI_TO_LATIN[tokens[i + 1]] });
  }
  return pairs;
}

const SET_HEADER_RE = /^ชุด\s*(?:ที่|ที)?\s*(\d+)\s*$/;
const ANSWER_HEADER_RE = /^เฉ\s*ล\s*ย/;
const QUESTION_RE = /^(\d{1,3})\s*[\.\)](?!\d)\s*(.*)$/;
const CHOICE_RE = /^([ก-ง])(?:\s*[\.\)]\s*|\s+)(.*)$/;
const INLINE_ANSWER_RE = /^(?:ข้อ\s*)?(\d{1,3})\s*[\.\)]\s*(?:ตอบ\s*)?([ก-ง])\s*(?:\.|\)|:)?\s*(.*)$/;
const INLINE_ANSWER_START_RE = /^(?:ข้อ\s*)?\d{1,3}\s*[\.\)]\s*(?:ตอบ\s*[ก-ง]|[ก-ง]\s*[\.\):])/;
const INLINE_ANSWER_WITH_TAO_RE = /^(?:ข้อ\s*)?\d{1,3}\s*[\.\)]\s*ตอบ\s*[ก-ง]/;

function parseCddPages(pages, fileName = '') {
  const allLines = [];
  for (let p = 0; p < pages.length; p++) {
    for (const rawLine of pages[p].split('\n')) {
      const raw = rawLine.trim();
      if (!raw) continue;
      const line = normalize(raw);
      if (isNoiseLine(line)) continue;
      allLines.push({ raw, line, page: p + 1 });
    }
  }

  const sets = new Map();
  let currentSetNum = 1;
  function ensureSet(num) {
    if (!sets.has(num)) {
      sets.set(num, { setNum: num, questions: [], answers: new Map() });
    }
    return sets.get(num);
  }
  ensureSet(1);

  let mode = 'questions'; // 'questions' | 'answers'
  let answerSetNum = null;
  let currentInlineQ = null;
  let pendingHeader = null;
  let lastQId = 0;
  const warnings = [];

  const resetQuestionState = () => {
    lastQId = 0;
  };

  const enterAnswerMode = (sNum) => {
    ensureSet(sNum);
    mode = 'answers';
    answerSetNum = sNum;
    currentInlineQ = null;
  };

  for (let i = 0; i < allLines.length; i++) {
    const { line, page } = allLines[i];
    const lineNo = i + 1;

    // 0. Resolve a pending "เฉลย..." header. Some PDFs mislabel the next question set header
    // as "เฉลย N" (followed immediately by questions), while real answer sections start with an
    // answer grid line or an inline answer line.
    if (pendingHeader) {
      const pending = pendingHeader;
      pendingHeader = null;
      const isAnswerStart = !!parseGridLine(line) || INLINE_ANSWER_START_RE.test(line);
      if (isAnswerStart) {
        enterAnswerMode(pending.sNum);
      } else if (!SET_HEADER_RE.test(line) && !ANSWER_HEADER_RE.test(line)) {
        currentSetNum = pending.sNum;
        ensureSet(pending.sNum);
        mode = 'questions';
        answerSetNum = null;
        currentInlineQ = null;
        resetQuestionState();
      }
    }

    // 1. Set header in question body: "ชุดที่ N" / "ชุด N"
    const setHeaderMatch = line.match(SET_HEADER_RE);
    if (setHeaderMatch) {
      const sNum = parseInt(setHeaderMatch[1], 10);
      currentSetNum = sNum;
      ensureSet(sNum);
      mode = 'questions';
      answerSetNum = null;
      currentInlineQ = null;
      resetQuestionState();
      continue;
    }

    // 2. Answer section header: lines starting with "เฉลย" (including spaced/OCR variants)
    if (ANSWER_HEADER_RE.test(line)) {
      let sNum = null;
      const mSet = line.match(/ชุด\s*(?:ที่|ที)?\s*(\d+)/);
      if (mSet) sNum = parseInt(mSet[1], 10);
      else {
        const mTrail = line.match(/(\d+)\s*$/);
        if (mTrail) sNum = parseInt(mTrail[1], 10);
      }
      if (sNum === null) sNum = currentSetNum;
      pendingHeader = { sNum, lineNum: lineNo };
      continue;
    }

    // 3. Grid answer key line (checked before inline answer to avoid "1. ค 2. ค ..." being read as 1 answer)
    const grid = parseGridLine(line);
    if (grid) {
      const targetNum = mode === 'answers' && answerSetNum !== null ? answerSetNum : currentSetNum;
      const target = ensureSet(targetNum);
      for (const { num, ans } of grid) {
        if (target.answers.has(num) && target.answers.get(num).ans !== ans) {
          warnings.push(`L${lineNo} page ${page}: conflicting grid answer set ${targetNum} q${num}: ${target.answers.get(num).ans} vs ${ans}`);
        }
        target.answers.set(num, { ans, explanation: target.answers.get(num)?.explanation || '' });
      }
      currentInlineQ = null;
      continue;
    }

    // 4. Inline answer line: "N. ตอบ ก . ...", "ข้อ N. ตอบ ก . ...", "N. ง . ..."
    const inlineAnsMatch = line.match(INLINE_ANSWER_RE);
    const looksLikeInlineAnswer = inlineAnsMatch && (
      mode === 'answers' ||
      INLINE_ANSWER_WITH_TAO_RE.test(line)
    );
    if (looksLikeInlineAnswer) {
      if (mode !== 'answers') {
        enterAnswerMode(currentSetNum);
      }
      const qNum = parseInt(inlineAnsMatch[1], 10);
      const ans = THAI_TO_LATIN[inlineAnsMatch[2]];
      const expl = (inlineAnsMatch[3] || '').trim();
      const target = ensureSet(answerSetNum ?? currentSetNum);
      const existing = target.answers.get(qNum);
      if (existing && existing.ans && existing.ans !== ans) {
        warnings.push(`L${lineNo} page ${page}: conflicting inline answer set ${answerSetNum} q${qNum}: ${existing.ans} vs ${ans}`);
      }
      target.answers.set(qNum, { ans, explanation: expl || existing?.explanation || '' });
      currentInlineQ = { setNum: answerSetNum ?? currentSetNum, num: qNum };
      continue;
    }

    // 5. In answer mode, any non-answer line is explanation continuation (unless it is a set header handled above)
    if (mode === 'answers') {
      if (currentInlineQ) {
        const target = ensureSet(currentInlineQ.setNum);
        const a = target.answers.get(currentInlineQ.num);
        if (a) {
          a.explanation = (a.explanation ? a.explanation + ' ' : '') + line;
        }
      }
      continue;
    }

    // 6. Question line
    const qMatch = line.match(QUESTION_RE);
    if (qMatch) {
      const qNum = parseInt(qMatch[1], 10);
      const rest = qMatch[2] || '';
      const cur = ensureSet(currentSetNum);

      // If an inline answer block appears without a เฉลย header right after a completed set,
      // switch to answer mode for the current set instead of starting a new question set.
      if (qNum === 1 && cur.questions.length >= 10 && INLINE_ANSWER_START_RE.test(line) && !rest.includes('?')) {
        enterAnswerMode(currentSetNum);
        const inlineAnsMatch2 = line.match(INLINE_ANSWER_RE);
        if (inlineAnsMatch2) {
          const ans = THAI_TO_LATIN[inlineAnsMatch2[2]];
          const expl = (inlineAnsMatch2[3] || '').trim();
          const target = ensureSet(currentSetNum);
          target.answers.set(1, { ans, explanation: expl });
          currentInlineQ = { setNum: currentSetNum, num: 1 };
          continue;
        }
      }

      // Implicit new set when numbering restarts at 1 (some PDFs omit the "ชุดที่ N" header)
      if (qNum === 1 && cur.questions.length > 0) {
        if (cur.questions.length >= 10) {
          currentSetNum = Math.max(...sets.keys()) + 1;
          ensureSet(currentSetNum);
          resetQuestionState();
        }
      }
      const active = ensureSet(currentSetNum);
      if (active.questions.length === 0) {
        if (qNum !== 1) warnings.push(`L${lineNo} page ${page}: set ${currentSetNum} first question number is ${qNum}`);
      } else if (qNum !== lastQId + 1) {
        if (qNum > lastQId && qNum <= lastQId + 3) {
          warnings.push(`L${lineNo} page ${page}: set ${currentSetNum} question number jump ${lastQId} -> ${qNum}`);
        } else {
          // Not a real question (e.g. numbered list / decimal like "1.8" in content); treat as continuation
          const lastQ = active.questions[active.questions.length - 1];
          if (lastQ) {
            const keys = Object.keys(lastQ.choices);
            if (keys.length > 0) lastQ.choices[keys[keys.length - 1]] += ' ' + line;
            else lastQ.q += ' ' + line;
          }
          continue;
        }
      }
      lastQId = qNum;
      active.questions.push({
        origId: qNum,
        q: rest,
        choices: {},
        answer: null,
        explanation: null,
        page,
      });
      continue;
    }

    // 7. Choice line: "ก . ...", "ข . ...", or "ก ..." (no dot)
    const choiceMatch = line.match(CHOICE_RE);
    if (choiceMatch) {
      const active = ensureSet(currentSetNum);
      if (active.questions.length > 0) {
        const lastQ = active.questions[active.questions.length - 1];
        const key = THAI_TO_LATIN[choiceMatch[1]];
        const rest = choiceMatch[2] || '';
        // Lines beginning with a Thai abbreviation such as "ก . พ . ร ." or "ก . บ . อ ."
        // collide with the "ก ." choice label. Distinguish continuation lines from real
        // choice A lines using context: if choice A already exists (duplicate label), or
        // the following line is itself a "ก ." choice, treat this as continuation text.
        let isAbbrContinuation = false;
        if (choiceMatch[1] === 'ก' && /^[ก-ฮ]\s*\./.test(rest)) {
          const hasA = lastQ.choices.A !== undefined;
          const nextLine = allLines[i + 1]?.line || '';
          const nextStartsA = /^ก\s*[\.\)]\s*/.test(nextLine);
          if (hasA || nextStartsA) isAbbrContinuation = true;
        }
        if (isAbbrContinuation) {
          const keys = Object.keys(lastQ.choices);
          if (keys.length > 0) {
            lastQ.choices[keys[keys.length - 1]] += ' ' + line;
          } else {
            lastQ.q += ' ' + line;
          }
          continue;
        }
        if (lastQ.choices[key] !== undefined) {
          warnings.push(`L${lineNo} page ${page}: set ${currentSetNum} q${lastQ.origId} duplicate choice ${key} (text: ${line.slice(0, 60)})`);
          lastQ.choices[key] += ' ' + rest;
        } else {
          lastQ.choices[key] = rest;
        }
        continue;
      }
    }

    // 8. Continuation line
    const active = ensureSet(currentSetNum);
    if (active.questions.length > 0) {
      const lastQ = active.questions[active.questions.length - 1];
      const keys = Object.keys(lastQ.choices);
      if (keys.length > 0) {
        lastQ.choices[keys[keys.length - 1]] += ' ' + line;
      } else {
        lastQ.q += ' ' + line;
      }
    } else if (!/^[-=]+/.test(line)) {
      warnings.push(`L${lineNo} page ${page}: leading text before first question: ${line.slice(0, 80)}`);
    }
  }

  const sortedSetNums = [...sets.keys()].sort((a, b) => a - b);
  const questions = [];
  const dropped = [];
  const setReports = [];
  let globalId = 1;
  for (const sNum of sortedSetNums) {
    const s = sets.get(sNum);
    let answered = 0;
    for (const q of s.questions) {
      const ansInfo = s.answers.get(q.origId);
      const answer = ansInfo?.ans || null;
      if (answer) answered++;
      else warnings.push(`set ${sNum} q${q.origId}: missing answer`);
      const cleanChoices = {};
      for (const k of ['A', 'B', 'C', 'D']) {
        if (q.choices[k] !== undefined) cleanChoices[k] = q.choices[k].replace(/\s+/g, ' ').trim();
        else warnings.push(`set ${sNum} q${q.origId}: missing choice ${k}`);
      }
      for (const k of Object.keys(q.choices)) {
        if (!['A', 'B', 'C', 'D'].includes(k)) warnings.push(`set ${sNum} q${q.origId}: unexpected choice ${k}`);
      }
      if (answer && !cleanChoices[answer]) warnings.push(`set ${sNum} q${q.origId}: answer ${answer} has empty choice`);
      const qText = q.q.replace(/\s+/g, ' ').trim();
      if (!qText) warnings.push(`set ${sNum} q${q.origId}: empty question text`);
      // Drop empty questions (missing text in source PDF) and questions with no answer key
      if (!qText || !answer) {
        dropped.push({
          setNum: sNum,
          origId: q.origId,
          reason: !qText ? 'empty question text' : 'no answer key',
          q: qText.slice(0, 80),
        });
        continue;
      }
      questions.push({
        id: globalId++,
        q: qText,
        choices: cleanChoices,
        answer,
        passage: null,
        explanation: ansInfo?.explanation ? ansInfo.explanation.replace(/\s+/g, ' ').trim() : null,
      });
    }
    for (const [num, a] of s.answers.entries()) {
      if (!s.questions.some(q => q.origId === num)) {
        warnings.push(`set ${sNum}: extra answer entry for q${num} (${a.ans})`);
      }
    }
    setReports.push({ setNum: sNum, questionCount: s.questions.length, answerCount: s.answers.size, answeredQuestions: answered });
  }

  return { fileName, questions, setReports, warnings, dropped };
}

async function run() {
  console.log('=== STARTING IMPORT OF CDD (พัฒนากร) EXAMS & FLASHCARDS ===');

  if (!fs.existsSync(examOutDir)) {
    fs.mkdirSync(examOutDir, { recursive: true });
  }
  // Clean existing generated exam files so re-runs stay deterministic
  for (const f of fs.readdirSync(examOutDir).filter(f => f.endsWith('.json'))) {
    fs.unlinkSync(path.join(examOutDir, f));
  }

  const newCards = {};
  const collectedSets = new Map();
  let totalQuestions = 0;

  const categories = [
    { name: 'ข้อสอบ', prefix: 'ex', idPrefix: 'cdd-ex', cardPrefix: 'rawCards_cdd_ex' },
    { name: 'ชุดแนวข้อสอบเสริม', prefix: 'supp', idPrefix: 'cdd-supp', cardPrefix: 'rawCards_cdd_supp' },
  ];

  // Order of study sets following the official exam blueprint (5.1 - 5.5)
  const blueprintParts = [
    {
      catName: '5.1 แนวความคิด ปรัชญา หลักการ กระบวนการ และวิธีการปฏิบัติงานพัฒนาชุมชน',
      shortTitle: '5.1 แนวความคิด',
      prefix: 'p1',
      items: [
        ['ข้อสอบ', 'แนวความคิด'],
        ['ชุดแนวข้อสอบเสริม', 'หลักปรัชญาของเศรษฐกิจพอพียง'],
        ['ข้อสอบ', 'การพัฒนาชุมชน'],
        ['ชุดแนวข้อสอบเสริม', 'วิธีการและกระบวน การพัฒนาชุมชน'],
        ['ชุดแนวข้อสอบเสริม', 'พัฒนาศักยภาพชุมชนและผู้นำชุมชน'],
        ['ชุดแนวข้อสอบเสริม', 'การมีส่วนร่วม'],
        ['ชุดแนวข้อสอบเสริม', 'ข้อมูลชุมชน'],
        ['ชุดแนวข้อสอบเสริม', 'การวางแผน จัดทำโครงการ'],
        ['ชุดแนวข้อสอบเสริม', 'การจัดทำแผนและการประสานแผนพัฒนาพื้นที่'],
      ],
    },
    {
      catName: '5.2 ความรู้ทั่วไปเกี่ยวกับกรมการพัฒนาชุมชน',
      shortTitle: '5.2 กรม พช.',
      prefix: 'p2',
      items: [
        ['ข้อสอบ', 'กรมการพัฒนาชุมชน', 'ประวัติความเป็นมา ภารกิจ วิสัยทัศน์ ค่านิยมองค์กร'],
        ['ชุดแนวข้อสอบเสริม', 'กรมการพัฒนาชุมชน', 'ประวัติความเป็นมา ภารกิจ วิสัยทัศน์ ค่านิยมองค์กร'],
        ['ข้อสอบ', 'ประเด็นการพัฒนา', 'ประเด็นการพัฒนาและโครงการสำคัญ'],
        ['ชุดแนวข้อสอบเสริม', 'ประเด็นการพัฒนากรมการพัฒนาชุมชน', 'ประเด็นการพัฒนาและโครงการสำคัญ'],
        ['ข้อสอบ', 'โครงการ_กิจกรรม', 'ประเด็นการพัฒนาและโครงการสำคัญ'],
        ['ชุดแนวข้อสอบเสริม', 'พรบ กองทุนหมู่บ้าน', 'กฎหมายและระเบียบที่เกี่ยวข้อง'],
        ['ชุดแนวข้อสอบเสริม', 'พรบ ผู้สูงอายุ', 'กฎหมายและระเบียบที่เกี่ยวข้อง'],
        ['ชุดแนวข้อสอบเสริม', 'ระเบียบ พัฒนาสตรี', 'กฎหมายและระเบียบที่เกี่ยวข้อง'],
      ],
    },
    {
      catName: '5.3 กฎหมายและระเบียบที่เกี่ยวข้องกับการปฏิบัติราชการทั่วไป',
      shortTitle: '5.3 กฎหมาย',
      prefix: 'p3',
      items: [
        ['ข้อสอบ', 'รัฐธรรมนูญ', 'รัฐธรรมนูญแห่งราชอาณาจักรไทย พ.ศ. 2560'],
        ['ชุดแนวข้อสอบเสริม', 'กฎหมายรัฐธรรมนูญ', 'รัฐธรรมนูญแห่งราชอาณาจักรไทย พ.ศ. 2560'],
        ['ข้อสอบ', 'พรบ การแผ่นดิน', 'พระราชบัญญัติระเบียบบริหารราชการแผ่นดิน พ.ศ. 2534 และที่แก้ไขเพิ่มเติม'],
        ['ชุดแนวข้อสอบเสริม', 'พรบ บริหารราชการแผ่นดิน', 'พระราชบัญญัติระเบียบบริหารราชการแผ่นดิน พ.ศ. 2534 และที่แก้ไขเพิ่มเติม'],
        ['ข้อสอบ', 'พรบ ข้อมูลข่าวสาร', 'พระราชบัญญัติข้อมูลข่าวสารของราชการ พ.ศ. 2540 และที่แก้ไขเพิ่มเติม'],
        ['ชุดแนวข้อสอบเสริม', 'พรบ ข้อมูลข่าวสาร', 'พระราชบัญญัติข้อมูลข่าวสารของราชการ พ.ศ. 2540 และที่แก้ไขเพิ่มเติม'],
        ['ข้อสอบ', 'พรบ ข้าราชการพลเรือน', 'พระราชบัญญัติระเบียบข้าราชการพลเรือน พ.ศ. 2551 และที่แก้ไขเพิ่มเติม'],
        ['ชุดแนวข้อสอบเสริม', 'พรบ ข้าราชการพลเรือน', 'พระราชบัญญัติระเบียบข้าราชการพลเรือน พ.ศ. 2551 และที่แก้ไขเพิ่มเติม'],
        ['ข้อสอบ', 'พรบ คุ้มครองข้อมูล', 'พระราชบัญญัติคุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562'],
        ['ชุดแนวข้อสอบเสริม', 'พรบ คุ้มครองข้อมูลส่วนบุคคล', 'พระราชบัญญัติคุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562'],
        ['ข้อสอบ', 'พรบ จัดซื้อพัสดุ', 'พระราชบัญญัติการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560'],
        ['ชุดแนวข้อสอบเสริม', 'พรบ พัสดุ', 'พระราชบัญญัติการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560'],
        ['ข้อสอบ', 'พรฎ บ้านเมืองที่ดี', 'พระราชกฤษฎีกาว่าด้วยหลักเกณฑ์และวิธีการบริหารกิจการบ้านเมืองที่ดี พ.ศ. 2546 และที่แก้ไขเพิ่มเติม'],
        ['ชุดแนวข้อสอบเสริม', 'พรฎ กิจการบ้านเมืองที่ดี', 'พระราชกฤษฎีกาว่าด้วยหลักเกณฑ์และวิธีการบริหารกิจการบ้านเมืองที่ดี พ.ศ. 2546 และที่แก้ไขเพิ่มเติม'],
        ['ข้อสอบ', 'ระเบียบ จัดซื้อพัสดุ', 'ระเบียบกระทรวงการคลังว่าด้วยหลักเกณฑ์การจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560 และที่แก้ไขเพิ่มเติม'],
        ['ชุดแนวข้อสอบเสริม', 'ระเบียบพัสดุ', 'ระเบียบกระทรวงการคลังว่าด้วยหลักเกณฑ์การจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560 และที่แก้ไขเพิ่มเติม'],
        ['ข้อสอบ', 'ระเบียบ ความลับ', 'ระเบียบว่าด้วยการรักษาความลับของทางราชการ พ.ศ. 2544 และที่แก้ไขเพิ่มเติม'],
        ['ชุดแนวข้อสอบเสริม', 'ระเบียบรักษาความลับ', 'ระเบียบว่าด้วยการรักษาความลับของทางราชการ พ.ศ. 2544 และที่แก้ไขเพิ่มเติม'],
        ['ข้อสอบ', 'ระเบียบ สารบรรณ', 'ระเบียบสำนักนายกรัฐมนตรีว่าด้วยงานสารบรรณ พ.ศ. 2526 และที่แก้ไขเพิ่มเติม'],
        ['ข้อสอบ', 'ระเบียบ สารบรรณ ฉ.4', 'ระเบียบสำนักนายกรัฐมนตรีว่าด้วยงานสารบรรณ พ.ศ. 2526 และที่แก้ไขเพิ่มเติม'],
        ['ชุดแนวข้อสอบเสริม', 'ระเบียบสารบรรณ', 'ระเบียบสำนักนายกรัฐมนตรีว่าด้วยงานสารบรรณ พ.ศ. 2526 และที่แก้ไขเพิ่มเติม'],
        ['ชุดแนวข้อสอบเสริม', 'ระบบสารบรรณอิเล็กทรอนิกส์', 'ระเบียบสำนักนายกรัฐมนตรีว่าด้วยงานสารบรรณ พ.ศ. 2526 และที่แก้ไขเพิ่มเติม'],
        ['ข้อสอบ', 'การเขียนหนังสือราชการ', 'ระเบียบสำนักนายกรัฐมนตรีว่าด้วยงานสารบรรณ พ.ศ. 2526 และที่แก้ไขเพิ่มเติม'],
        ['ข้อสอบ', 'คำขึ้นต้น สรรพนาม คำลงท้าย', 'ระเบียบสำนักนายกรัฐมนตรีว่าด้วยงานสารบรรณ พ.ศ. 2526 และที่แก้ไขเพิ่มเติม'],
        ['ข้อสอบ', 'ประมวลจริยธรรม', 'ประมวลจริยธรรมข้าราชการพลเรือน พ.ศ. 2564'],
        ['ชุดแนวข้อสอบเสริม', 'ประมวลจริยธรรมข้าราชการพลเรือน', 'ประมวลจริยธรรมข้าราชการพลเรือน พ.ศ. 2564'],
        ['ข้อสอบ', 'ข้อกำหนดจริยธรรม', 'ข้อกำหนดจริยธรรมข้าราชการกรมการพัฒนาชุมชน พ.ศ. 2564'],
        ['ชุดแนวข้อสอบเสริม', 'ข้อกำหนดจริยธรรม พช', 'ข้อกำหนดจริยธรรมข้าราชการกรมการพัฒนาชุมชน พ.ศ. 2564'],
      ],
    },
    {
      catName: '5.4 ยุทธศาสตร์ชาติ 20 ปี นโยบายรัฐบาล และแผนปฏิบัติราชการกระทรวงมหาดไทย',
      shortTitle: '5.4 ยุทธศาสตร์',
      prefix: 'p4',
      items: [
        ['ข้อสอบ', 'แผนยุทธศาสตร์ชาติ 20 ปี', 'ยุทธศาสตร์ชาติ 20 ปี'],
        ['ชุดแนวข้อสอบเสริม', 'ยุทธศาสตร์ชาติ 20 ปี', 'ยุทธศาสตร์ชาติ 20 ปี'],
        ['ชุดแนวข้อสอบเสริม', 'แผนแม่บทภายใต้ยุทธศาสตร์ชาติ', 'ยุทธศาสตร์ชาติ 20 ปี'],
        ['ชุดแนวข้อสอบเสริม', 'แผนพัฒนาเศรษฐกิจและสังคม', 'ยุทธศาสตร์ชาติ 20 ปี'],
        ['ข้อสอบ', 'นโยบายรัฐบาล', 'นโยบายรัฐบาลและแผนปฏิบัติราชการ'],
        ['ชุดแนวข้อสอบเสริม', 'นโยบายรัฐบาล', 'นโยบายรัฐบาลและแผนปฏิบัติราชการ'],
        ['ข้อสอบ', 'แผนปฏิบัติราชการ', 'นโยบายรัฐบาลและแผนปฏิบัติราชการ'],
      ],
    },
    {
      catName: '5.5 ความรู้ทั่วไปเกี่ยวกับเศรษฐกิจ สังคม การเมือง และเหตุการณ์ปัจจุบัน',
      shortTitle: '5.5 ปัจจุบัน',
      prefix: 'p5',
      items: [
        ['ข้อสอบ', 'เศรษฐกิจ สังคม การเมือง'],
        ['ชุดแนวข้อสอบเสริม', 'เหตุการณ์ปัจจุบัน'],
      ],
    },
  ];

  for (const cat of categories) {
    const dir = path.join(baseDir, cat.name);
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.pdf')).sort((a, b) => a.localeCompare(b, 'th'));
    console.log(`\nProcessing ${cat.name} (${files.length} files)...`);

    let fileIdx = 0;

    for (const file of files) {
      fileIdx++;
      const filePath = path.join(dir, file);
      const cleanTitle = file.replace(/\.pdf$/i, '').trim();
      const examTitle = `[${cat.name}] ${cleanTitle}`;
      const examOutPath = path.join(examOutDir, `${examTitle}.json`);

      const pages = await parsePDF(filePath);
      const res = parseCddPages(pages, examTitle);

      const droppedPrefixes = res.dropped.map(d => `set ${d.setNum} q${d.origId}:`);
      const hardProblems = res.warnings.filter(w =>
        !w.includes('leading text before first question') &&
        !droppedPrefixes.some(p => w.startsWith(p))
      );
      if (hardProblems.length) {
        throw new Error(`Parsing problems in ${examTitle}: ${hardProblems.join(' || ')}`);
      }
      if (res.dropped.length) {
        console.log(`  ! Dropped ${res.dropped.length} unanswerable/empty item(s) from ${cleanTitle}: ${JSON.stringify(res.dropped)}`);
      }

      fs.writeFileSync(examOutPath, JSON.stringify(res.questions, null, 2), 'utf8');

      const cardKey = `${cat.cardPrefix}_${fileIdx}`;
      const cards = res.questions.map(q => {
        const ansKey = q.answer || '';
        const thaiLetter = LATIN_TO_THAI[ansKey] || ansKey;
        const choiceText = q.choices[ansKey] || '';
        let answerHtml = `<span class='hl'>${thaiLetter ? `${thaiLetter}. ` : ''}${choiceText}</span>`;
        if (q.explanation && q.explanation.trim()) {
          answerHtml += `<br/><span style="color: #94a3b8; font-size: 13px;">${q.explanation.trim()}</span>`;
        }
        return {
          q: q.q,
          a: answerHtml,
        };
      });

      newCards[cardKey] = cards;
      collectedSets.set(`${cat.name}|${cleanTitle}`, {
        id: `${cat.idPrefix}-${fileIdx}`,
        label: `[${cat.name}] ${cleanTitle}`,
        cardKey: cardKey,
        count: cards.length,
      });
      totalQuestions += res.questions.length;

      console.log(`  ✓ ${examTitle}: ${res.questions.length} ข้อ -> ${cardKey}`);
    }
  }

  const usedKeys = new Set();
  const partMetadata = blueprintParts.map((bp, idx) => ({
    catName: bp.catName,
    shortTitle: bp.shortTitle,
    partNum: idx + 1,
    prefix: bp.prefix,
    sets: bp.items.map(([catName, cleanTitle, topic]) => {
      const key = `${catName}|${cleanTitle}`;
      if (usedKeys.has(key)) throw new Error(`Duplicate blueprint entry: ${key}`);
      const setInfo = collectedSets.get(key);
      if (!setInfo) throw new Error(`Blueprint item not found in source PDFs: ${key}`);
      usedKeys.add(key);
      return topic ? { ...setInfo, topic } : setInfo;
    }),
  }));
  for (const key of collectedSets.keys()) {
    if (!usedKeys.has(key)) throw new Error(`Source PDF not assigned to any blueprint part: ${key}`);
  }

  fs.writeFileSync(cardOutFile, JSON.stringify(newCards, null, 2), 'utf8');
  console.log(`\nSaved cards.json with ${Object.keys(newCards).length} card sets (${totalQuestions} cards total)`);
  fs.writeFileSync(metaOutFile, JSON.stringify(partMetadata, null, 2), 'utf8');
  console.log(`Saved metadata to ${metaOutFile}`);
  console.log('\n=== IMPORT COMPLETE ===');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
