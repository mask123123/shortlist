const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
let zh = false;
try { zh = /^zh(-|$)/.test(localStorage.getItem("shortlist.language") || ""); } catch { /* Storage disabled. */ }
const t = (en, cn) => zh ? cn : en;

const paths = {
  programs: "M2 8l10-5 10 5-10 5zM6 10v7q6 4 12 0v-7m4-2v8",
  form: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3",
  review: "M21 12a9 9 0 1 1-9-9q3 0 5 1.5M8 11l4 4 10-10",
  globe: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  back: "M20 12H4m7-7-7 7 7 7",
  edit: "M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  pin: "M20 10q0 5-8 12-8-7-8-12a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  calendar: "M3 5h18v16H3zM3 10h18M7 3v4m10-4v4",
  cash: "M3 5h18v14H3zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M6 12h.1m11.8 0h.1",
  time: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  link: "M14 3h7v7m0-7L10 14m0-10H4v16h16v-6",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",
  check: "m4 12 5 5L20 6",
  down: "m6 9 6 6 6-6",
  sliders: "M3 7h5m4 0h9M3 17h9m4 0h5M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M16 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  close: "M5 5l14 14M19 5 5 19",
};
const icon = name => `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="${paths[name]}"/></svg>`;

const translations = {
  "Data Science":"数据科学", "Quantitative Finance":"量化金融", "Business Analytics":"商业分析",
  "Computer Science":"计算机科学", Economics:"经济学", "Electrical Engineering":"电气工程",
  Finance:"金融学", Management:"管理学", "Mechanical Engineering":"机械工程", "Civil Engineering":"土木工程",
  "Chemical Engineering":"化学工程", "Biomedical Engineering":"生物医学工程", "Materials Science":"材料科学",
  "Industrial Engineering":"工业工程", Statistics:"统计学", Mathematics:"数学", Physics:"物理学",
  Accounting:"会计学", Marketing:"市场营销", "Information Systems":"信息系统",
  USA:"美国", Canada:"加拿大", UK:"英国", Switzerland:"瑞士", "Hong Kong":"中国香港",
  Singapore:"新加坡", France:"法国", Netherlands:"荷兰", Australia:"澳大利亚", Germany:"德国",
  "South Korea":"韩国", Japan:"日本", Belgium:"比利时", "New Zealand":"新西兰",
  "Saudi Arabia":"沙特阿拉伯", Sweden:"瑞典", Ireland:"爱尔兰", Italy:"意大利", Denmark:"丹麦",
  Reach:"冲刺", Target:"匹配", Safety:"保底", "Fit unknown":"待评估",
};
const translate = key => escape(t(key, translations[key] || key));

const profile = privateMode ? emptyProfile() : {
  studies:[], jobs:[], ielts:{}, toefl:{}, gre:{}, motivation:"",
  name: "Maya Chen", major: "Statistics", gpa: "3.60", email: "", school: "Westbridge College",
  experience: "For my final statistics project, I built a model to predict bus delays. It looked accurate until I checked the routes with the fewest passengers. On those routes, a missed connection could mean an extra half hour of waiting.",
  goal: "I want to design forecasting tools that help transport planners improve service on overlooked routes.",
};
const filters = privateMode ? {field:[],country:[],budget:""} : {field:["Data Science"], country:[], budget:"70000"};
let catalog = {fields:[], schools:[], countries:[], matches:[]};
let step = 0, query = "", limit = 6, selected, application;
let loading = false, failed = false, modified = privateMode, filtersOpen = false;
const applications = new Map();
const dialog = $("dialog");

function label(key) {
  return {
    name:t("Full name","姓名"), major:t("Undergraduate major","本科专业"), school:t("Undergraduate institution","本科院校"),
    gpa:t("GPA (4.0 scale)","绩点（4 分制）"), email:t("Email","邮箱"),
    experience:t("Your experience · in your own words","个人经历 · 请用第一人称描述"),
    goal:t("Career goal · in your own words","职业目标 · 请用第一人称描述"),
    budget:t("Tuition limit (USD)","学费上限（美元）"), statement:t("Personal statement","个人陈述"),
    transcript:t("Transcript","成绩单"), cv:t("Résumé","简历"),
  }[key];
}
function invalid(key, value) {
  const v = value.trim();
  if (!v) return "";
  if (key === "gpa" && (!/^(?:\d+\.?\d*|\.\d+)$/.test(v) || Number(v) > 4))
    return t("Enter a GPA from 0 to 4.","请输入 0 到 4 之间的绩点。");
  if (key === "budget" && (!/^\d+$/.test(v) || +v < 1 || !Number.isSafeInteger(+v)))
    return t("Enter a positive whole number.","请输入正整数。");
  if (key === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
    return t("Check the email address.","请检查邮箱格式。");
  return "";
}
function field(key, value) {
  if (key === "school" || key === "major") return picker(key,label(key),value);
  const err = invalid(key, value);
  const long = ["experience", "goal"].includes(key);
  const attrs = `name="${key}" aria-invalid="${!!err}"`;
  return `<label class="${long ? "wide" : ""}">${label(key)}
    ${long ? `<textarea ${attrs} rows="${key === "goal" ? 3 : 5}">${escape(value)}</textarea>` :
      `<input ${attrs} value="${escape(value)}" inputmode="${{gpa:"decimal",budget:"numeric",email:"email"}[key] || "text"}">`}
    <span class="error">${err}</span></label>`;
}
function optionName(key, value) {
  if (key === "field" || key === "country") return translate(value);
  const names = key === "school" ? schools : majors;
  return escape(t(value, names[value]?.[0] || (key === "major" && translations[value]) || value));
}
function summary(key, values) {
  if (!values.length) {
    if (key === "field") return t("All fields","不限方向");
    if (key === "country") return t("Anywhere","不限地区");
    return t("Search or select","搜索或选择");
  }
  return values.map(v => optionName(key,v)).join(t(", ","、"));
}
function picker(key, title, value) {
  const multi = Array.isArray(value);
  return `<div class="picker" data-key="${key}">
    <span>${title}</span>${multi ? `<small>${t("Multi-select","可多选")}</small>` : ""}
    ${multi ? "" : `<input type="hidden" name="${key}" value="${escape(value)}">`}
    <details>
      <summary aria-label="${title}"><span>${summary(key,multi ? value : [value].filter(Boolean))}</span>${icon("down")}</summary>
      <div class="menu">
        <input type="search" autocomplete="off" aria-label="${title}" placeholder="${t("Search","搜索")}…">
        <div class="choices"></div>
        <div class="row">
          <button type="button" class="text" data-action="clear">${t("Clear","清空")}</button>
          <button type="button" class="text" data-action="done">${t("Done","完成")}</button>
        </div>
      </div>
    </details>
  </div>`;
}
const countryAliases = {"Hong Kong":["HK","香港"], Singapore:["SG"], UK:["United Kingdom"], USA:["United States"]};
function showOptions(box) {
  const key = box.dataset.key;
  const search = box.querySelector("input[type=search]").value.trim();
  const single = box.querySelector("input[type=hidden]");
  const aliases = key === "school" ? schools : key === "country" ? countryAliases : majors;
  let options = {school:catalog.schools, major:catalog.fields, field:catalog.fields, country:catalog.countries}[key];
  if (single) {
    // Merge catalog spellings such as "The University of Hong Kong" and "University of Hong Kong".
    options = [...new Set([...Object.keys(aliases), ...options.filter(v => !aliases["The "+v] && v !== "UCLA" && v !== "UC San Diego")])].sort();
  }
  const term = search.toLowerCase();
  const names = v => [v, translations[v], ...(aliases[v] || [])].filter(Boolean).map(n => n.toLowerCase());
  const matches = options.filter(v => names(v).some(n => n.includes(term)));
  if (term) matches.sort((a,b) => names(b).includes(term) - names(a).includes(term));
  const choices = box.querySelector(".choices");
  choices.innerHTML = matches.map(v => single ?
    `<button type="button" data-value="${escape(v)}">${optionName(key,v)}${v === single.value ? icon("check") : ""}</button>` :
    `<label><input type="checkbox" value="${escape(v)}" ${filters[key].includes(v) ? "checked" : ""}>${translate(v)}</label>`
  ).join("");
  if (!matches.length) {
    choices.innerHTML = `<small>${t("No matches","未找到匹配项")}</small>`;
    if (single && search) choices.innerHTML += `<button type="button" data-value="${escape(search)}">${t("Use","使用自填内容")} “${escape(search)}”</button>`;
  }
  choices.scrollTop = 0;
}
function choose(box, value) {
  const key = box.dataset.key;
  const single = box.querySelector("input[type=hidden]");
  if (single) {
    single.value = value;
    single.dispatchEvent(new Event("input",{bubbles:true}));
  } else {
    filters[key] = value;
    pendingFilters = true;
    results();
    $(".mobile-filters span").innerHTML = filterSummary();
  }
  box.querySelector("summary span").innerHTML = summary(key,single ? [value].filter(Boolean) : value);
}
function filterSummary() {
  const {field,country} = filters;
  return [
    field.length > 1 ? t(field.length+" fields",field.length+" 个方向") : summary("field",field),
    country.length > 1 ? t(country.length+" destinations",country.length+" 个地区") : summary("country",country),
  ].join(" · ");
}
document.addEventListener("toggle", e => {
  const box = e.target.closest(".picker");
  if (!box) return;
  const input = box.querySelector("input[type=search]");
  if (!e.target.open) {
    input.value = "";
    return;
  }
  showOptions(box);
  input.focus({preventScroll:true});
  box.querySelector(".menu").scrollIntoView({block:"nearest"});
}, true);
document.addEventListener("keydown", e => {
  const box = e.target.closest(".picker");
  if (!box || e.isComposing || !box.querySelector("details").open) return;
  if (e.key === "Escape") {
    e.preventDefault();
    box.querySelector("details").open = false;
    box.querySelector("summary").focus();
  }
  if (e.target.type !== "search") return;
  const first = box.querySelector(".choices button, .choices input");
  if (e.key === "ArrowDown") { e.preventDefault(); first?.focus(); }
  if (e.key === "Enter") { e.preventDefault(); first?.click(); }
});

let request = 0, pendingFilters = false;
async function findPrograms() {
  const id = ++request;
  const gpa = profile.gpa.trim(), budget = filters.budget.trim();
  if (invalid("gpa", gpa) || invalid("budget", budget)) {
    filtersOpen = true;
    loading = failed = false;
    render();
    return;
  }
  filtersOpen = pendingFilters = false;
  loading = true;
  failed = false;
  limit = 6;
  render();
  try {
    const response = await fetch("/api/programs", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify(privateMode ? {} : {...filters, gpa:gpa ? +gpa : null, budget:budget ? +budget : null}),
    });
    if (!response.ok) throw Error();
    const data = await response.json();
    if (id !== request) return;
    catalog = data;
    if (privateMode) matchLocally(catalog, gpa, budget);
  } catch {
    if (id === request) failed = filtersOpen = true;
  } finally {
    if (id === request) {
      loading = false;
      render();
    }
  }
}

function preferences() {
  const initials = profile.name.trim().split(/\s+/).slice(0,2).map(s => s.charAt(0)).join("");
  return `<aside>
    <div class="panel">
      <div class="row identity">
        <span class="avatar">${escape(initials || "—")}</span>
        <div><strong>${escape(profile.name) || t("Applicant","申请人")}</strong>
        <small>${modified ? t("Your profile","个人档案") : t("Sample profile","示例档案")}</small></div>
        <button class="text" data-action="profile">${icon("edit")}${t("Edit","编辑")}</button>
      </div>
      ${privateMode ? "" : `<a class="vault-entry" target="_blank" rel="noopener" href="?private=1">${icon("lock")}${t("Open private profile","打开本机加密档案")} ${icon("arrow")}</a>`}
      <button class="mobile-filters full" data-action="filters" aria-expanded="${filtersOpen}" aria-controls="filters">
        ${icon("sliders")}${t("Filters","筛选")} · <span>${filterSummary()}</span>${icon("down")}
      </button>
      <form id="filters" class="${filtersOpen ? 'open' : ''}" autocomplete="off">
        <h3>${icon("sliders")}${t("Preferences","选校偏好")}</h3>
        ${picker("field", t("Field of study","申请方向"), filters.field)}
        ${picker("country", t("Destinations","国家或地区"), filters.country)}
        ${privateMode ? `<button class="text" type="button" data-action="profile" data-tab="education">${icon("edit")}${label("gpa")} · ${escape(profile.gpa) || "—"}</button>` : field("gpa",profile.gpa)}
        ${field("budget",filters.budget)}
        <button class="primary full">${t("Update matches","更新匹配结果")}${icon("arrow")}</button>
        <small>${t("Programs with unknown tuition are included.","结果包含学费未知的项目。")}</small>
      </form>
    </div>
  </aside>`;
}
function link(url, text) {
  return /^https?:\/\//i.test(url) ? `<a href="${escape(url)}" target="_blank" rel="noreferrer">${text} ${icon("link")}</a>` : "";
}
function evidence(p) {
  return `<div class="evidence">
    ${link(p.url, t("Program website","项目官网"))}
    ${p.fees_url ? `<div>${link(p.fees_url,t("Fees & dates","学费与日期"))} ${escape(p.fees_date)}</div>` : ""}
    ${p.cycle ? `<div>${t("Published intake","官网入学季")} · ${escape(p.cycle)}</div>` : ""}
    ${p.courses.length ? `<div>${link(p.courses_url,t("Course source","课程来源"))} ${escape(p.courses_date)}</div>
    <ul>${p.courses.map(c => `<li>${escape(c)}</li>`).join("")}</ul>` :
    t("No course list on file. Check the program website.","暂无课程列表，请查阅官网。")}
  </div>`;
}
function programTitle(p, showFit = true) {
  const letters = p.school.replace(/^(The )?University of /,"").match(/[A-Z]/g)?.slice(0,2).join("") || p.school[0];
  return `<div class="program-title">
    <span class="crest" aria-hidden="true">${escape(letters)}</span>
    <div><div class="school">${escape(p.school)}</div><h3>${escape(p.name)}</h3></div>
    ${showFit ? `<span class="fit ${p.fit.split(" ")[0]}">${translate(p.fit)}</span>` : ""}
  </div>`;
}
function programCard(p) {
  const action = [null, t("Start draft","起草文书"), t("Prefill application","预填申请表"), t("Review application","核对申请")][step];
  const cost = p.tuition == null ? "—" : "≈ $" + Math.round(p.tuition).toLocaleString("en-US");
  const date = p.deadline ? new Date(p.deadline+"T00:00:00").toLocaleDateString(zh ? "zh-CN" : "en-US",
    {month:"short", day:"numeric", year:"numeric"}) : "—";
  return `<article class="panel program ${selected?.slug === p.slug ? "chosen" : ""}">
    ${programTitle(p)}
    <div class="facts">
      ${filters.field.length !== 1 ? `<span>${icon("programs")}${translate(p.field)}</span>` : ""}
      <span>${icon("pin")}${translate(p.country)}</span>
      ${p.months ? `<span>${icon("time")}${p.months} ${t("months","个月")}</span>` : ""}
      <span>${icon("cash")}${t("Tuition","学费")} <b>${cost}</b></span>
      <span>${icon("calendar")}${t("Deadline","截止日")} <b>${date}</b></span>
    </div>
    <div class="row actions">
      <button class="text" data-info="${escape(p.slug)}" aria-expanded="false">${t("Details & sources","详情与来源")}${icon("down")}</button>
      <button class="primary" data-pick="${escape(p.slug)}">${action || (applications.has(p.slug) ? t("Resume draft","继续编辑") : t("Start draft","起草文书"))}${icon("arrow")}</button>
    </div>
    <div hidden></div>
  </article>`;
}
const expanded = new Set();
function results() {
  const rows = catalog.matches.filter(p => (p.school+" "+p.name+" "+p.slug).toLowerCase().includes(query.trim().toLowerCase()));
  let message = "";
  if (invalid("gpa",profile.gpa) || invalid("budget",filters.budget)) message = t("Correct the filters to see matches.","请修正筛选条件。");
  else if (pendingFilters) message = t("Select Update matches to apply your filters.","点击「更新匹配结果」应用新条件。");
  else if (loading) message = t("Finding programs…","正在查找项目…");
  else if (failed) message = t("Could not load programs. Try updating matches again.","项目加载失败，请点击「更新匹配结果」重试。");
  else if (!rows.length) message = t("No matches. Try a different search or broaden your filters.","没有找到项目，请更换关键词或放宽筛选条件。");
  $("#total").textContent = message ? "—" : rows.length;
  $("#list").innerHTML = message ? `<div class="panel empty">${message}</div>` :
    rows.slice(0,limit).map(programCard).join("") +
    (rows.length > limit ? `<button class="outline full" data-action="more">${t("Show more programs","显示更多项目")}</button>` : "");
  for (const button of document.querySelectorAll("[data-info]")) {
    if (expanded.has(button.dataset.info)) showDetails(button);
  }
}
function showDetails(button) {
  const slug = button.dataset.info;
  const box = button.parentElement.nextElementSibling;
  box.hidden = !expanded.has(slug);
  button.setAttribute("aria-expanded", String(!box.hidden));
  if (!box.hidden) box.innerHTML = evidence(catalog.matches.find(p => p.slug === slug));
}
function discovery() {
  return `<div class="layout">${preferences()}<section>
    <div class="row tools">
      <h2>${t("Program matches","匹配项目")} <span id="total"></span></h2>
      <label class="search">${icon("search")}<input id="query" type="search" value="${escape(query)}"
        placeholder="${t("Search schools or programs","搜索院校或项目")}" aria-label="${t("Search","搜索")}"></label>
    </div>
    <p class="muted">${t("Fit is an estimate based on GPA. Confirm dates and fees with each school.","分档根据绩点估算，不保证录取。请向学校核实日期和学费。")}</p>
    <div id="list" aria-live="polite"></div>
  </section></div>`;
}

function draft() {
  const {major,experience,goal,motivation} = profile;
  const course = application.course;
  return [
    experience.trim(),
    `I am applying to the ${selected.name} program at ${selected.school}.` +
      (major.trim() ? ` My undergraduate background is in ${major.trim()}.` : ""),
    course ? `I am particularly interested in ${course}.` + (experience.trim()
      ? " I would like to revisit the choices I made in that work, test which assumptions mattered most, and see how a different approach would change the outcome."
      : "") : "",
    motivation.trim(),
    goal.trim(),
  ].filter(Boolean).join("\n\n");
}
function pick(slug) {
  selected = catalog.matches.find(p => p.slug === slug);
  if (!applications.has(slug)) {
    application = {course:selected.courses[0] || "", cv:false, transcript:false};
    application.statement = draft();
    applications.set(slug, application);
  }
  application = applications.get(slug);
  go(step || 1);
}
function context() {
  return `<aside><div class="panel pad context">
    ${programTitle(selected, false)}
    <button class="text" data-step="0">${icon("back")}${t("Change program","更换项目")}</button>
    <hr>
    <div class="row"><h3>${t("Applicant","申请人")}</h3>
      <button class="text" data-action="profile">${icon("edit")}${t("Edit","编辑")}</button></div>
    <p>${escape(profile.name) || "—"}<br>${optionName("major",profile.major) || "—"}</p>
    <details ${expanded.has(selected.slug) ? "open" : ""}>
      <summary>${t("Details & sources","详情与来源")}</summary>${evidence(selected)}
    </details>
  </div></aside>`;
}
function buttons(next) {
  return `<div class="row bottom">
    <button class="text" data-step="${step-1}">${icon("back")}${t("Back","上一步")}</button>
    ${next ? `<button class="primary" data-step="${step+1}">${next}${icon("arrow")}</button>` : ""}
  </div>`;
}
function wordCount() {
  const count = application.statement.trim().split(/\s+/).filter(Boolean).length;
  return t(`${count} words`,`${count} 词`);
}
function editor() {
  return `<div class="panel pad">
    <div class="row"><h2>${label("statement")}</h2><span class="tag">${t("Local template","本地模板")}</span></div>
    <p class="muted">${t("This template uses your profile and available course data. Write your inputs in English for an English draft. No AI model is called. Check the school’s writing and AI policies before use.",
      "模板使用档案和已有课程，未调用 AI 模型。请用英文填写经历与目标以获得英文初稿。使用前请核对院校的文书和 AI 使用规定。")}</p>
    ${selected.courses.length ? `<label>${t("Course to highlight","重点课程")}
      <select name="course">${selected.courses.map(c => `<option ${c === application.course ? "selected" : ""}>${escape(c)}</option>`).join("")}</select></label>` :
      `<p class="notice">${t("No sourced courses available. The template omits course references.","暂无有来源的课程，模板会省略课程内容。")}</p>`}
    <div class="row toolbar"><button class="text" data-action="profile" data-tab="goals">${icon("edit")}${t("Edit experience","修改经历")}</button>
      <button class="outline" data-action="regenerate">${t("Regenerate draft","重新生成初稿")}</button></div>
    <textarea name="statement" aria-label="${label("statement")}" rows="14"></textarea>
    <div class="row hint"><small>${t("Regenerate to use profile or course changes.","修改档案或课程后，重新生成即可更新初稿。")}</small>
      <small id="count">${wordCount()}</small></div>
    ${buttons(t("Prefill application","预填申请表"))}
  </div>`;
}
const applicantFields = ["name","email","school","major","gpa"];
const materials = ["transcript","cv"];
function form() {
  return `<div class="panel pad">
    <div class="row"><h2>${t("Applicant details","申请人信息")}</h2><span class="tag">${t("Demo form","演示表单")}</span></div>
    <p class="muted">${privateMode ? t("Prefilled locally. Use Edit to change your saved details.","本机预填。点击「编辑」可修改加密档案。") : t("Prefilled from your profile. Edits here also update your profile. Use fictional details only.",
      "已根据档案预填。此处修改会同步到档案，请仅使用虚构信息。")}</p>
    <form class="grid" id="application" autocomplete="off">
      ${applicantFields.map(key => privateMode ? `<label>${label(key)}<input readonly value="${escape(profile[key])}"></label>` : field(key,profile[key])).join("")}
      <label>${t("Intended intake","意向入学季")}<input readonly value="${t("Fall 2027","2027 年秋季")}"></label>
    </form>
    <hr>${profileSummary()}
    <hr><h3>${t("Supporting documents","申请材料")}</h3>
    <p class="muted">${t("Tick items you have ready. This sample checklist does not upload files or represent school requirements.",
      "勾选已备齐的材料。此处仅为示例清单，不上传文件，具体要求以院校官网为准。")}</p>
    ${materials.map(k => `<label class="check"><input type="checkbox" name="${k}" ${application[k] ? "checked" : ""}>${label(k)}</label>`).join("")}
    <div class="row toolbar"><strong>${label("statement")} · ${wordCount()}</strong>
      <button class="text" data-step="1">${icon("edit")}${t("Edit","编辑")}</button></div>
    ${buttons(t("Review application","核对申请"))}
  </div>`;
}
function review() {
  const missing = [...applicantFields.filter(k => !profile[k].trim() || invalid(k, profile[k])),
    ...materials.filter(k => !application[k])];
  if (!application.statement.trim()) missing.push("statement");
  const info = [...applicantFields,...materials].map(k => {
    const value = materials.includes(k) ? t("Ready","已备齐") : ["major","school"].includes(k) ? optionName(k,profile[k]) : escape(profile[k]);
    const problem = missing.includes(k) ? invalid(k,profile[k] || "") || t("Missing","缺失") : "";
    const invalidValue = problem && profile[k]?.trim() ? value+" · " : "";
    return `<dt>${label(k)}</dt><dd>${invalidValue}${problem ? `<span class="error">${problem}</span>` : value}</dd>`;
  }).join("");
  return `<div class="panel pad">
    <div class="row"><h2>${t("Final review","最终核对")}</h2><span class="tag">${t("Demo only","仅供演示")}</span></div>
    <div class="notice ${missing.length ? "" : "ready"}" role="status">
      <strong>${missing.length ? t(`Items to check (${missing.length})`,`待补充或修正（${missing.length}）`) :
        t("All demo items complete","演示项目已填齐")}</strong>
      <div>${missing.map(label).join(t(", ","、"))}</div>
    </div>
    <p>${t("This is the last step of the demo. Nothing has been sent to a university.","演示到此结束，未向任何院校递交资料。")}</p>
    <hr><div class="row"><h3>${t("Application","申请表")}</h3>
    <button class="text" data-step="2">${icon("edit")}${t("Edit","编辑")}</button></div>
    <dl><dt>${t("Program","申请项目")}</dt><dd>${escape(selected.school)} · ${escape(selected.name)}</dd>
    <dt>${t("Intended intake","意向入学季")}</dt><dd>${t("Fall 2027","2027 年秋季")}</dd>${info}</dl>
    <hr>${profileSummary()}
    <hr><div class="row"><h3>${label("statement")}</h3>
      <button class="text" data-step="1">${icon("edit")}${t("Edit","编辑")}</button></div>
    <div class="prose">${escape(application.statement) || t("Missing","缺失")}</div>
    ${buttons()}
  </div>`;
}

function dialogLanguage() {
  return `<button type="button" class="text" data-action="language">${icon("globe")}${t("中文","English")}</button>`;
}
function regenerate() {
  dialog.innerHTML = `<div class="row"><h2 id="dialog-title">${t("Replace this draft?","替换当前文书？")}</h2>${dialogLanguage()}</div>
    <p>${t("Regenerating with the current profile and course will discard your edits.","将按最新档案和课程重新生成初稿，现有编辑将丢失。")}</p>
    <div class="row bottom"><button class="text" data-action="cancel">${t("Cancel","取消")}</button>
      <button class="primary" data-action="replace">${t("Replace draft","替换文书")}</button></div>`;
  dialog.showModal();
}

function render() {
  const steps = [t("Programs","选校"),t("Statement","文书"),t("Application","申请表"),t("Review","核对")];
  const titles = [t("Find your program","选择硕士项目"), t("Write your statement","撰写个人陈述"),
    t("Prepare your application","准备申请表"), t("Check your application","核对申请信息")];
  const subtitles = [
    t("Compare master's programs and choose one to start your draft.","比较硕士项目，选择一个项目开始撰写文书。"),
    t("Connect your experience to the program in your own words.","用自己的话说明个人经历与目标项目的联系。"),
    t("Check your prefilled details and mark documents ready.","检查预填信息，标记已备齐的材料。"),
    t("Review the details and your latest statement together.","逐项核对申请信息和最新版文书。"),
  ];
  const choosing = !selected || step === 0;
  if (step && !selected) {
    subtitles[step] = t("Choose a program below to open this workspace.","先从下方选一个项目，即可进入当前工作台。");
  }
  document.documentElement.lang = zh ? "zh-CN" : "en";
  document.title = titles[step]+" · Shortlist";
  $("#language").innerHTML = icon("globe")+t("中文","English");
  if (privateMode && !vault.key) return renderGate();
  if (privateMode) renderPrivateBar();
  $("nav").setAttribute("aria-label", t("Workspaces","工作台"));
  $("nav").innerHTML = steps.map((name,i) =>
    `<button data-step="${i}" ${i === step ? 'aria-current="page"' : ""}>
      ${icon(["programs","edit","form","review"][i])}${name}</button>`).join("");
  $("#heading").innerHTML = `<div class="eyebrow">${t("Fall 2027 · Application workspace","2027 秋季 · 申请工作台")}</div>
    <h1>${titles[step]}</h1><p>${subtitles[step]}</p>`;
  $("main").innerHTML = choosing ? discovery() : `<div class="layout">${context()}${[null,editor,form,review][step]()}</div>`;
  if (!choosing && step === 1) $('[name="statement"]').value = application.statement;
  if (choosing) results();
  else $(".context details").ontoggle = e => {
    if (!e.target.isConnected) return;
    if (e.target.open) expanded.add(selected.slug);
    else expanded.delete(selected.slug);
  };
  $("footer").innerHTML = `<span>${icon("lock")}${privateMode ? t("Only saved profile fields persist. Drafts and checklists clear on lock or reload.","仅保存已加密的档案。锁定或刷新后，文书和材料勾选会清空。") : t("Demo only. Your application stays in this tab and clears on reload.","仅供演示。申请内容仅保留在此标签页，刷新后清空。")}</span>
    <a href="/">${t("iMessage advisor","iMessage 顾问")} ${icon("arrow")}</a>`;
}

function go(i) {
  if (i !== step && selected) expanded.delete(selected.slug);
  step = i;
  if (!i && selected) findPrograms();
  else render();
  window.scrollTo(0,0);
}
function updateField(e) {
  const el = e.target, key = el.name;
  const box = el.closest(".picker");
  if (box && el.type === "search") return showOptions(box);
  if (box && el.type === "checkbox") {
    const values = filters[box.dataset.key];
    return choose(box,el.checked ? [...values,el.value] : values.filter(v => v !== el.value));
  }
  if (el.id === "query") {
    query = el.value;
    limit = 6;
    results();
    return;
  }
  if (!key) return;
  if (el.form?.id === "profile") return editProfileField(el);
  if (el.form) {
    const err = invalid(key,el.value);
    el.setAttribute("aria-invalid",String(!!err));
    el.parentElement.querySelector(".error")?.replaceChildren(err);
    if (key in filters) filters[key] = el.value;
    else {
      profile[key] = el.value;
      modified = true;
      if (key === "name" || key === "major") $("aside p").innerHTML = (escape(profile.name) || "—")+"<br>"+(optionName("major",profile.major) || "—");
    }
    if (el.form.id === "filters") {
      pendingFilters = true;
      results();
    }
  } else {
    application[key] = el.type === "checkbox" ? el.checked : el.value;
    if (key === "statement") $("#count").textContent = wordCount();
  }
}
document.addEventListener("input", updateField);
document.addEventListener("change", e => {
  if (e.target.tagName === "SELECT") updateField(e);
});
document.addEventListener("submit", e => {
  e.preventDefault();
  if (e.target.id === "filters") return findPrograms();
  if (e.target.id === "profile") saveProfile();
});
dialog.addEventListener("close", () => {
  if (!dialog.open) {
    editing = null;
    dialog.replaceChildren();
  }
});
document.addEventListener("click", e => {
  const box = e.target.closest(".picker");
  for (const open of document.querySelectorAll(".picker details[open]")) {
    if (!open.contains(e.target)) open.open = false;
  }
  const button = e.target.closest("button");
  if (box && button) {
    if (button.dataset.action === "clear") choose(box, box.closest("#filters") ? [] : "");
    if (button.hasAttribute("data-value")) choose(box,button.dataset.value);
    box.querySelector("details").open = false;
    box.querySelector("summary").focus({preventScroll:true});
    return;
  }
  if (!button) return;
  if (button.matches("[data-section],[data-add],[data-remove]")) return profileAction(button);
  if (button.id === "language" || button.dataset.action === "language") {
    zh = !zh;
    try { localStorage.setItem("shortlist.language",zh ? "zh" : "en"); } catch { /* Session only. */ }
    if (dialog.open) {
      if ($("#profile")) drawProfile();
      else if ($("#share-form")) shareDialog();
      else regenerate();
    }
    render();
    return;
  }
  const {pick:slug, info, step:next, action} = button.dataset;
  if (next !== undefined) return go(+next);
  if (slug) return pick(slug);
  if (info) {
    if (expanded.has(info)) expanded.delete(info);
    else expanded.add(info);
    showDetails(button);
  }
  if (action === "share") return shareDialog();
  if (action === "lock") return lockVault();
  if (action === "backup") return downloadVault();
  if (action === "filters") {
    filtersOpen = !filtersOpen;
    button.setAttribute("aria-expanded",String(filtersOpen));
    $("#filters").classList.toggle("open", filtersOpen);
  }
  if (action === "more") { limit += 6; results(); }
  if (action === "profile") openProfile(button.dataset.tab);
  if (action === "cancel") dialog.close();
  if (action === "regenerate") regenerate();
  if (action === "replace") {
    application.statement = draft();
    dialog.close();
    render();
  }
});
if (privateMode) initVault();
else findPrograms();
