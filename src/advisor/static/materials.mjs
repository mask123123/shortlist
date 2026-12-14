// This module receives names only. It also runs under node --test without a DOM.
const categories = {
  essays: "Essays",
  cv: "CVs & résumés",
  references: "Recommendations",
  grades: "Transcripts & scores",
  offers: "Possible offers",
  other: "Other",
};
const limit = 500;
const pageSize = 30;
const documentType = /\.(pdf|docx?|rtf|md|txt|jpe?g|png|webp|heic)$/i;
const skip = [
  /\b(?:pass(?:word|code)s?|passwd|pwd|secret\w*|credentials?|logins?|sign in|auth|oauth|tokens?|cookies?)\b/,
  /\b(?:api ?keys?|private keys?|keys?|recovery codes?|otp|2 ?fa|ssh|id rsa|passport|bank statement)\b/,
  /密[码碼]|口令|登录|登入|帳號|账号|凭[据證]|憑證|授权码|验证码|秘钥|密[钥鑰]|护照|護照|身份证|身份證/,
  /\b(?:back ?ups?|bak|copies|copy|archives?|temp|tmp|node modules)\b|备份|備份|副本/,
  /\b(?:jobs?|employment|employer|employee|internships?|hiring|recruitment|salary|payroll|work offer|work contract)\b/,
  /\b(?:offer (?:of )?work|career offers?|company offers?|offer of appointment|commercial offer|special offer)\b/,
  /求职|求職|招聘|入职|入職|实习|實習|[录錄]用|薪[资資]|工作\s*(?:邀请|邀請|通知|offer)|offer\s*工作/,
  /\b(?:vacation|holidays?|family|groceries|recipes?|invoices?|readme|shopping|screenshots?|taxes|homework|songs?)\b/,
  /旅游|旅行照|家庭照|发票|截[图圖]/,
];
const blockedTypes = new Set([
  "bak","bk","old","tmp","temp","swp","zip","rar","7z","tar","gz","sql","db","key","pem","p12","pfx","kdbx","env",
  "js","cjs","mjs","ts","jsx","tsx","py","rb","php","sh","bash","zsh","command","ps1","bat","cmd","vbs","exe","dll",
  "app","dmg","lnk","url","html","htm","svg","xml","docm","xlsm",
]);

// Give negative decisions and interview prep precedence over an "Offers" or "CV" folder.
const reviewOnly = [
  /\b(?:reject(?:ed|ions?)?|deni(?:ed|als?)|declin(?:e|ed)|unsuccessful|unable|withdrawn|appeals?)\b/,
  /\b(?:no|not|regrets?|refus(?:ed|al)|non admission|wait ?list\w*|interviews?)\b/,
  /拒[绝絕信]|[拒未][录錄]|未[获獲]|不予|(?:[没沒]有|未被|不[会會]?|未能)[录錄]取|候[补補]|面[试試]|面[谈談]/,
];
const draft = /\b(?:notes?|mock|samples?|templates?|examples?|pending)\b|[笔筆][记記]|模板|范文|範文|样例|樣例/;
const labels = [
  ["references", /\b(?:lor|lors|references?|referees?|recommendation\w*)\b|推[荐薦]信|推[荐薦]人/],
  ["grades", /\b(?:transcripts?|grades?|marksheets?|mark sheets?|gpa|ielts|toefl|gre|gmat|pte|scores?)\b/],
  ["grades", /\b(?:diplomas?|degree certificates?|academic records?|proof of (?:degree|enrol+ment))\b/],
  ["grades", /成[绩績]|学位|學位|[毕畢][业業][证證]|在[读讀][证證]明|雅思|托福/],
  ["essays", /\b(?:ps|sop|essays?|(?:personal|purpose|research|motivation) statements?|statement of (?:purpose|intent))\b/],
  ["essays", /\b(?:motivation(?:al)? letters?|research proposals?|study plans?)\b/],
  ["essays", /文[书書]|[个個]人[陈陳]述|[动動][机機]信|研究[计計][划劃]|[读讀][书書][计計][划劃]/],
  ["cv", /\b(?:cvs?|resumes?|curriculum vitae)\b|[简簡][历歷]|履[历歷]/],
  ["offers", /\b(?:offers?|admission letters?|letters? of admission|acceptance letters?|letters? of acceptance|admitted)\b/],
  ["offers", /[录錄]取|入[学學]通知/],
  ["other", /\b(?:applications?|admissions?|scholarships?|portfolios?|enrol+ment|visa|financial aid|study permit)\b/],
  ["other", /申[请請]|留[学學]|[奖獎][学學]金|作品集|[签簽][证證]/],
];

function blocked(part) {
  const clean = part.trim().toLowerCase();
  return !clean || /^[.~#]/.test(clean) || clean.includes(":") ||
    clean.split(".").slice(1).some(extension => blockedTypes.has(extension.trim()));
}

function words(part) {
  return part.normalize("NFD").replace(/\p{M}/gu, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .replace(/([A-Za-z])([0-9])/g, "$1 $2").replace(/([0-9])([A-Za-z])/g, "$1 $2")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
}

export function classify(path) {
  if (typeof path !== "string" || path.length > 2048 || /[\p{Cc}\p{Cf}]/u.test(path)) return null;
  const parts = path.normalize("NFKC").split(/[\\/]/);
  if (parts.some(blocked)) return null;
  const file = parts.pop();
  if (!documentType.test(file)) return null;
  const name = words(file.replace(documentType, ""));
  const folders = parts.map(words).reverse();
  const context = [name, ...folders].join(" ");
  if (!name || skip.some(pattern => pattern.test(context))) return null;
  const needsReview = reviewOnly.some(pattern => pattern.test(context));
  for (const part of [name, ...folders]) {
    if (reviewOnly.some(pattern => pattern.test(part))) return "other";
    const category = labels.find(([, pattern]) => pattern.test(part))?.[0];
    if (category) {
      if ((category === "offers" || category === "cv") && (needsReview || draft.test(context))) return "other";
      return category;
    }
  }
  return null;
}

function setup() {
  const $ = id => document.getElementById(id);
  const items = [];
  let skipped = 0;
  let visible = pageSize;
  const filter = $("filter");
  const options = Object.entries(categories);
  for (const [key, label] of [["all", "All categories"], ...options]) {
    filter.add(new Option(label, key));
  }

  function row(item) {
    const li = document.createElement("li");
    const file = document.createElement("div");
    file.className = "file";
    const name = document.createElement("bdi");
    name.textContent = item.name;
    file.append(name);
    if (item.folder) {
      const folder = document.createElement("bdi");
      folder.className = "path";
      folder.textContent = item.folder;
      file.append(folder);
    }
    const category = document.createElement("select");
    category.autocomplete = "off";
    category.setAttribute("aria-label", "Category for " + item.name);
    for (const [key, label] of options) category.add(new Option(label, key));
    category.value = item.category;
    category.addEventListener("change", () => {
      item.category = category.value;
      $("announcement").textContent = "Changed category to " + categories[item.category] + ".";
      if (filter.value === "all") {
        counts();
      } else {
        render();
        filter.focus();
      }
    });
    li.append(file, category);
    return li;
  }

  function counts() {
    for (const option of filter.options) {
      const key = option.value;
      const count = key === "all" ? items.length : items.filter(i => i.category === key).length;
      option.text = (categories[key] || "All categories") + " (" + count + ")";
    }
  }

  function render() {
    $("review").hidden = !items.length && !skipped;
    $("results").hidden = !items.length;
    $("summary").textContent = items.length
      ? items.length + (items.length === 1 ? " file. " : " files. ") + "Change any label that looks wrong. Confirm possible offers with the school."
      : "No application files recognized. Try a descriptive filename or folder.";
    $("skipped").hidden = !skipped;
    $("skipped").textContent = skipped + " skipped. " + (items.length === limit
      ? "This list holds 500 files. Clear it to review another batch."
      : "Hidden, sensitive, unrelated or unsupported names are excluded.");
    counts();
    const shown = items.filter(i => filter.value === "all" || i.category === filter.value);
    $("list").replaceChildren(...shown.slice(0, visible).map(row));
    $("empty").hidden = shown.length > 0;
    $("more").hidden = shown.length <= visible;
  }

  function add(input) {
    if (!input.files.length) return;
    for (const file of input.files) {
      const path = file.webkitRelativePath || file.name;
      const category = items.length < limit && classify(path);
      if (category) {
        items.push({ name: file.name, folder: path.slice(0, -file.name.length), category });
      } else {
        skipped++;
      }
    }
    input.value = ""; // release File references and let the user select the same file again
    filter.value = "all";
    visible = pageSize;
    render();
    $("announcement").textContent = $("summary").textContent + (skipped ? " " + $("skipped").textContent : "");
  }

  function clear() {
    items.length = skipped = 0;
    $("files").value = $("folder").value = "";
    filter.value = "all";
    visible = pageSize;
    render();
    $("announcement").textContent = "List cleared. Your files are unchanged.";
  }

  for (const id of ["files", "folder"]) {
    const input = $(id);
    const button = $("choose-" + id);
    if (id === "folder" && !("webkitdirectory" in input)) {
      button.hidden = true;
      $("hint").textContent = "Choose several files. This browser does not support folder selection.";
      continue;
    }
    button.disabled = false;
    button.addEventListener("click", () => input.click());
    input.addEventListener("change", () => add(input));
  }
  filter.addEventListener("change", () => { visible = pageSize; render(); });
  $("more").addEventListener("click", () => {
    visible += pageSize;
    render();
    $("list").children[visible - pageSize]?.querySelector("select").focus();
  });
  $("clear").addEventListener("click", () => { clear(); $("choose-files").focus(); });
  window.addEventListener("pagehide", clear);
}

if (typeof document !== "undefined") setup();
