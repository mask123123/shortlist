// One encrypted profile per browser origin. Only the unlocked tab holds a CryptoKey.
const privateMode = new URLSearchParams(location.search).get("private") === "1";
const vault = {key:null, saved:null, db:null};
const maxBytes = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const from64 = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));
function to64(bytes) {
  let text = "";
  for (let i=0; i<bytes.length; i+=8192) text += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(text);
}
function emptyProfile() {
  return {studies:[], jobs:[], ielts:{}, toefl:{}, gre:{}, name:"", school:"", major:"",
    gpa:"", email:"", experience:"", motivation:"", goal:""};
}
function validatedProfile(data) {
  const clean = emptyProfile();
  const groups = profileGroups(data);
  // Copy only known fields from the authenticated backup, including repeated records.
  clean.jobs = data.jobs.map(()=>({}));
  clean.studies = data.studies.map(()=>({}));
  const targets = profileGroups(clean);
  for (const [id,records] of Object.entries(groups)) {
    records.forEach(({fields,record},i)=>{
      const dest = targets[id][i].record;
      for (const [key,,,kind] of fields) {
        if (!Object.hasOwn(record,key)) continue;
        if (typeof record[key] !== "string" || profileError([key,"","",kind],record) ||
            (kind==="yesno" && !["","yes","no"].includes(record[key]))) throw Error();
        dest[key] = record[key];
      }
    });
  }
  return clean;
}
async function derive(pass,salt) {
  const input = await crypto.subtle.importKey("raw",encoder.encode(pass),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600000,hash:"SHA-256"},
    input,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
function storage(next) {
  return new Promise((resolve,reject)=>{
    const tx = vault.db.transaction("profiles",next ? "readwrite" : "readonly");
    const records = tx.objectStore("profiles");
    const read = records.get("applicant");
    read.onsuccess = ()=>{
      if (!next) return;
      // Refuse to overwrite a newer save from another tab.
      if (read.result?.iv !== vault.saved?.iv) return tx.abort();
      records.put(next,"applicant");
    };
    tx.oncomplete = ()=>resolve(read.result);
    tx.onabort = ()=>reject(Error());
  });
}
async function saveVault(data,key=vault.key,salt=vault.saved.salt) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = encoder.encode(JSON.stringify(data));
  if (plain.byteLength > 1500000) throw Error();
  const cipher = await crypto.subtle.encrypt({name:"AES-GCM",iv},key,plain);
  const next = {version:1,salt,iv:to64(iv),cipher:to64(new Uint8Array(cipher))};
  await storage(next);
  vault.saved = next;
}
function downloadVault() {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(vault.saved)],{type:"application/json"}));
  a.download = "shortlist-profile.json";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function lockVault() {
  vault.key = null;
  document.body.replaceChildren();
  location.reload();
}
let timeout, lastActivity;
function active() {
  if (!vault.key) return;
  if (Date.now()-lastActivity >= 900000) return lockVault();
  lastActivity = Date.now();
  clearTimeout(timeout);
  timeout = setTimeout(lockVault,900000);
}
async function initVault() {
  try {
    if (!crypto.subtle) throw Error();
    vault.db = await new Promise((resolve,reject)=>{
      const open = indexedDB.open("shortlist-private",1);
      open.onupgradeneeded = ()=>open.result.createObjectStore("profiles");
      open.onsuccess = ()=>resolve(open.result);
      open.onerror = ()=>reject(Error());
    });
    vault.saved = await storage();
  } catch {
    vault.db = null;
  }
  render();
  dialog.addEventListener("cancel",e=>{ if (dialog.querySelector("form")?.inert) e.preventDefault(); });
  for (const event of ["pointerdown","keydown","input","scroll"]) document.addEventListener(event,active,true);
  document.addEventListener("visibilitychange",()=>{
    if (vault.key && !document.hidden && Date.now()-lastActivity >= 900000) lockVault();
  });
  window.addEventListener("pagehide",()=>{ vault.key=null; document.body.replaceChildren(); });
  window.addEventListener("pageshow",e=>{ if (e.persisted) location.reload(); });
}
function renderGate() {
  const exists = !!vault.saved;
  const heading = exists ? t("Unlock your profile","解锁个人档案") : t("Private profile","本机加密档案");
  document.title = heading+" · Shortlist";
  $("#heading").innerHTML = `<div class="eyebrow">Shortlist · ${t("On this device","仅限本机")}</div>
    <h1>${heading}</h1><p>${t("Your profile stays in this browser. You choose what your iMessage advisor can use.",
    "档案保存在当前浏览器中。由你决定哪些信息可供 iMessage 顾问使用。")}</p>`;
  if (!vault.db) {
    $("main").textContent = t("Use HTTPS or localhost and allow browser storage.","请使用 HTTPS 或 localhost 并允许浏览器存储。");
    return;
  }
  const old = $("#vault-form");
  const restore = old?.querySelector("#restore")?.files[0];
  const pass = old?.querySelector("#passphrase")?.value || "";
  const repeat = old?.querySelector("#repeat")?.value || "";
  $("main").innerHTML = `<div class="gate"><form class="panel pad" id="vault-form" autocomplete="off" novalidate>
    <h2>${exists ? t("Welcome back","欢迎回来") : t("Create a passphrase","设置解锁口令")}</h2>
    <label>${t("Passphrase · at least 12 characters","解锁口令 · 至少 12 位")}<input type="password" id="passphrase" autocomplete="${exists?"current":"new"}-password"></label>
    ${exists ? "" : `<label id="repeat-label">${t("Confirm passphrase","确认解锁口令")}<input id="repeat" type="password" autocomplete="new-password"></label>
      <details><summary>${t("Restore an encrypted backup","从加密备份恢复")}</summary>
      <label>${t("Choose your file and enter its original passphrase above.","请选择备份文件，在上方输入备份时的口令。")}<input type="file" id="restore" accept=".json"></label></details>`}
    <span role="alert" class="error"></span>
    <button class="primary full">${icon("lock")}<span>${exists ? t("Unlock","解锁") : t("Create profile","创建加密档案")}</span></button>
    <a href="./">${t("Back to demo","返回演示工作台")}</a></form>
    <section><h3>${t("Keep a backup","请保留备份")}</h3>
    <p class="muted">${t("One profile per browser and site. Clearing site data removes it. Keep an encrypted backup and store the passphrase separately. We cannot reset it.",
      "每个浏览器在本站保存一份档案。清除网站数据会删除档案，请下载加密备份并单独保管口令。口令遗失无法找回。")}</p>
    <h3>${t("What gets saved","保存范围")}</h3>
    <p class="muted">${t("Save edits in the profile editor. The workspace locks after 15 idle minutes. Unsaved edits, drafts and program selections clear on lock or reload.",
      "请在档案编辑器内主动保存。闲置 15 分钟后自动锁定，锁定或刷新时会清空未保存的编辑、文书和项目选择。")}</p>
    <h3>${t("Private by default","默认不共享")}</h3>
    <p class="muted">${t("Matching runs locally. Your passport, address, health answers and full CV text have no sharing option.",
      "选校在本机计算。护照、住址、健康披露和简历正文均没有共享选项。")}</p></section></div>`;
  $("#passphrase").value = pass;
  if (!exists) {
    $("#repeat").value = repeat;
    $("#restore").onchange = ()=>{
      const importing = !!$("#restore").files.length;
      $("#repeat-label").hidden = importing;
      $("#vault-form .primary span").textContent = importing ? t("Restore profile","恢复档案") : t("Create profile","创建加密档案");
    };
    if (restore) {
      $("#restore").files = old.querySelector("#restore").files;
      $("#restore").closest("details").open = true;
      $("#restore").onchange();
    }
  }
  $("#vault-form").onsubmit = unlock;
}
async function unlock(e) {
  e.preventDefault();
  const form = e.target, error = form.querySelector(".error");
  const pass = $("#passphrase").value, file = $("#restore")?.files[0];
  const creating = !vault.saved && !file;
  if (pass.trim().length<12) {
    error.textContent = t("Use at least 12 characters.","请至少输入 12 位。");
    return;
  }
  if (creating && pass!==$("#repeat").value) {
    error.textContent = t("The passphrases do not match.","两次口令不一致。");
    return;
  }
  form.inert = $("#language").disabled = true;
  try {
    if (file?.size>maxBytes) throw Error();
    const envelope = file ? JSON.parse(await file.text()) : vault.saved;
    const salt = creating ? crypto.getRandomValues(new Uint8Array(16)) : from64(envelope.salt);
    if (salt.length!==16) throw Error();
    const key = await derive(pass,salt);
    let data = emptyProfile();
    if (!creating) {
      if (envelope.version!==1 || from64(envelope.iv).length!==12) throw Error();
      const plain = await crypto.subtle.decrypt({name:"AES-GCM",iv:from64(envelope.iv)},key,from64(envelope.cipher));
      data = validatedProfile(JSON.parse(new TextDecoder().decode(plain)));
    }
    if (!vault.saved) await saveVault(data,key,to64(salt));
    Object.assign(profile,data);
    vault.key = key;
  } catch {
    error.textContent = t("Could not open profile. Check the passphrase, backup and browser storage.",
      "无法打开档案，请检查口令、备份文件及浏览器存储。");
    return;
  } finally {
    form.inert = $("#language").disabled = false;
  }
  active();
  findPrograms();
  if (creating) openProfile();
}
function renderPrivateBar() {
  $("#private-bar").innerHTML = `<button class="text" data-action="profile">${icon("edit")}${t("Private profile","个人档案")}</button>
    <button class="text" data-action="share">${t("iMessage sharing","iMessage 授权")}</button>
    <button class="text" data-action="backup">${t("Encrypted backup","加密备份")}</button>
    <button class="outline" data-action="lock">${icon("lock")}${t("Lock","锁定")}</button>`;
}
function matchLocally(data,gpa,budget) {
  data.matches = data.matches.filter(p=>
    (!filters.field.length || filters.field.includes(p.field)) &&
    (!filters.country.length || filters.country.includes(p.country)) &&
    (!budget || !p.tuition || p.tuition<=+budget));
  if (gpa) for (const p of data.matches) {
    const gap = +gpa - p.typical_gpa;
    p.fit = p.selective || gap<-.15 ? "Reach" : gap>=.15 ? "Safety" : "Target";
  }
}

function unsafeText(value) {
  if (typeof value!=="string") return false;
  if (/@|https?:\/\/|(?:\d[ .()+-]*){7}|\b[a-z]{1,3}\d{6,}\b|SL-[a-f0-9]{10,}/i.test(value)) return true;
  // Also block private details copied into a free-text field, before making a request.
  const normalize = text => (text || "").normalize("NFKC").toLowerCase().replace(/[\s.,()+-]/g,"");
  const text = normalize(value);
  return ["passport","address","mobile","homePhone","officePhone","conditionNote","cvText"].some(key=>{
    const detail = normalize(profile[key]);
    return detail.length>=4 && text.includes(detail);
  });
}

// Explicit snapshot. Never serialize a profile, a form, or a CV attachment to the sharing endpoint.
function shareDialog() {
  const old = $("#share-form");
  const items = [
    ["undergrad_major",label("major"),profile.major.trim()],
    ["gpa",label("gpa"),profile.gpa.trim()],
    ["target_field",t("First selected field","首选申请方向"),filters.field[0]],
    ["cv_summary",t("CV summary","简历摘要"),profile.cv_summary?.trim()],
  ];
  dialog.innerHTML = `<form id="share-form" autocomplete="off" novalidate>
    <div class="row"><h2 id="dialog-title">${t("Share with iMessage","授权 iMessage 顾问")}</h2>${dialogLanguage()}</div>
    <p class="muted">${t("Review each value. Only checked items are encrypted on the server for your iMessage advisor. Exclude addresses, identifiers and health information from all text.",
      "请逐项核对。仅勾选的内容会在服务器加密保存，供 iMessage 顾问调取。请先移除文本中的住址、证件号码和健康信息。")}</p>
    ${items.map(([key,title,value])=>`<label class="check"><input type="checkbox" data-share="${key}" ${value?"":"disabled"}>
      <span>${title}<small>${value ? (key==="target_field" ? translate(value) : escape(value)) : t("Not set","未填写")}</small></span></label>`).join("")}
    <small>${t("Edit the CV summary under CV & motivation. Changes stay local until you share again. A new grant replaces all previously shared fields. Text UNLINK to revoke.",
      "简历摘要可在「简历与动机」中编辑。本机修改后需重新授权才会更新。新授权会替换上次的全部共享字段，发送 UNLINK 可撤销。")}</small>
    <p class="notice" id="pair-info"></p>
    <label>${t("One-time code","一次性配对码")}<input id="pair-code" type="password" autocomplete="off" spellcheck="false" disabled></label>
    <label class="check"><input type="checkbox" id="consent">${t("I authorize sharing the checked values with my own iMessage account.","我同意将勾选内容共享给我自己的 iMessage 账号。")}</label>
    <div class="error" role="alert"></div><div class="row bottom">
      <button type="button" data-action="cancel" class="text">${t("Close","关闭")}</button>
      <button class="primary" disabled>${t("Confirm sharing","确认授权")}</button>
    </div></form>`;
  const form = $("#share-form"), code = $("#pair-code"), submit = form.querySelector(".primary");
  const info = $("#pair-info");
  if (old) {
    code.value = old.querySelector("#pair-code").value;
    for (const el of old.querySelectorAll("[data-share]:checked")) form.querySelector(`[data-share="${el.dataset.share}"]`).checked=true;
    $("#consent").checked = old.querySelector("#consent").checked;
  }
  if (!dialog.open) dialog.showModal();
  info.textContent = t("Checking availability…","正在检查可用性…");
  fetch("/api/sharing",{cache:"no-store"}).then(r=>r.json()).catch(()=>({})).then(({phone})=>{
    info.textContent = phone ? t(`Text LINK to ${phone} from your own iMessage account. Only use the code you requested. It expires in 10 minutes.`,
      `请用自己的 iMessage 向 ${phone} 发送 LINK。只使用本人申请的配对码，10 分钟内有效。`) :
      t("Preview only. This server has no private iMessage connection. Nothing can be shared.",
        "当前服务未配置 iMessage 私密连接，仅供预览，无法发送。");
    code.disabled = submit.disabled = !phone;
  });
  form.onsubmit = async e=>{
    e.preventDefault();
    if (submit.disabled) return;
    const fields = {}, error = form.querySelector(".error");
    for (const [key,,v] of items) if (v && form.querySelector(`[data-share="${key}"]`).checked) fields[key] = key==="gpa" ? +v : v;
    if (!Object.keys(fields).length || !$("#consent").checked) {
      error.textContent = t("Select fields and confirm consent.","请选择要共享的字段并确认授权。");
      return;
    }
    if (Object.values(fields).some(unsafeText)) {
      error.textContent = t("Remove private details or complete CV text first.","请先移除敏感信息或简历全文。");
      return;
    }
    const token = code.value.trim().toUpperCase();
    if (!/^SL-[A-F0-9]{32}$/.test(token)) {
      error.textContent = t("Check the pairing code.","请检查配对码格式。");
      return;
    }
    form.inert = true;
    try {
      const r = await fetch("/api/sharing",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({code:token,consent:true,fields})});
      if (!r.ok) throw Error();
      form.innerHTML = `<h2 id="dialog-title">${t("Sharing enabled","授权成功")}</h2>
        <p>${t("Text START to use your preferences, CV to see a shared summary or UNLINK to revoke access.",
        "发送 START 使用选校偏好，CV 查看已共享的摘要，UNLINK 撤销授权。")}</p>
        <button class="primary" type="button" data-action="cancel">${t("Done","完成")}</button>`;
    } catch {
      error.textContent = t("Sharing not confirmed. Check your fields and request a fresh code.","未能确认授权。请检查内容并重新获取配对码。");
    } finally {
      form.inert = false;
    }
  };
}
