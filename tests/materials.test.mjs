import assert from "node:assert/strict";
import test from "node:test";
import { classify } from "../src/advisor/static/materials.mjs";

test("English and Chinese document names, abbreviations and extensions", () => {
  const examples = {
    essays: ["Statement_of_purpose.pdf", "PersonalStatement.docx", "SOP-2.md", "研究计划.txt", "文書_初稿.doc"],
    cv: ["Alex-CV2027.pdf", "Curriculum vitae.rtf", "ＲＥＳＵＭＥ.PDF", "Résumé.docx", "个人简历.pdf"],
    references: ["LOR_1.pdf", "Reference letter.docx", "推荐信.pdf", "推薦人.pdf"],
    grades: ["雅思成绩证明.JPEG", "IELTS7.png", "Transcript.PDF", "在讀證明.heic", "GPA.webp"],
    offers: ["conditional_offer.pdf", "Letter of admission.docx", "錄取通知書.pdf", "offer.PDF"],
    other: ["master_application.pdf", "portfolio.pdf", "签证资料.doc", "奖学金申请.pdf"],
  };
  for (const [category, paths] of Object.entries(examples)) {
    for (const path of paths) assert.equal(classify(path), category, path);
  }
});

test("relative folder names supply context while explicit file labels win", () => {
  assert.equal(classify("Admissions/Transcripts/scan.png"), "grades");
  assert.equal(classify("研究生申请/文书/第二稿.md"), "essays");
  assert.equal(classify("文书\\成绩单\\scan-03.pdf"), "grades");
  assert.equal(classify("Essays/Reference letter.pdf"), "references");
  assert.equal(classify("Offers/录取/001.pdf"), "offers");
  assert.equal(classify("Applications/Checklist.docx"), "other");
});

test("rejections, waitlists, drafts and interview notes never establish admission or CV status", () => {
  for (const path of [
    "Offers/拒信.pdf", "未獲錄取通知.pdf", "不予录取.pdf", "没有录取.docx", "Offers/rejection.pdf",
    "Denied offer.pdf", "Not admitted.pdf", "No offer.docx", "Waitlisted/offer letter.pdf",
    "Not an offer.pdf", "录取通知/未被录取.pdf", "不錄取通知.docx", "Offer refused.pdf",
    "Application unsuccessful.pdf", "录取通知书模板.docx", "Offers/Interview.png", "CV interview notes.txt",
    "InterviewNotesForCV.md", "CV/面试笔记.docx", "CV_mock.docx", "McVay_interview.md",
  ]) assert.equal(classify(path), "other", path);
  for (const path of [
    "Job offer.pdf", "Employment/Offer.docx", "Work offer.doc", "工作 offer.pdf", "求职/offer.pdf",
    "录用通知书.pdf", "offer-实习.pdf", "Recruitment/Offer Letter.pdf", "McVay.pdf", "mycvsample.txt",
  ]) assert.equal(classify(path), null, path);
});

test("ignore hidden, sensitive, backup, script, unsupported and unrelated names", () => {
  for (const path of [
    "", null, "/CV.pdf", "C:\\Files\\CV.pdf", "../CV.pdf", "Apps//CV.pdf", "Apps/.repo/CV.pdf",
    "．hidden/成绩单.pdf", "~$CV.docx", ".credentials.txt", "CV/.DS_Store", "offer.pdf\u202eexe",
    "Applications/keys.txt", "Admissions/2fa.pdf", "密码/CV.docx", "Essays/token.pdf", "API_Key_SOP.txt",
    "CV.credentials.pdf", "档案备份/成绩单.pdf", "Backup/offer.pdf", "CV.bak.pdf", "CV.old.docx",
    "CV.js.pdf", "SOP.py.txt", "CV.sh", "CV.docm", "CV.html", "CV.zip", "offer.exe.pdf",
    "holiday.jpg", "music.mp3", "Shopping.txt", "Photos/IMG_112.png", "Applications/Family.jpg",
    "random.pdf", "notes.md", "unknown.doc", "CV.pdf" + "x".repeat(2048),
  ]) assert.equal(classify(path), null, path);
});
