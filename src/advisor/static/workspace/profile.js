// Keep edits separate from the shared profile until Save.
let editing, section;
const profileTabs = () => ({
  personal:t("Personal details","基本信息"), contact:t("Contact & address","联系与地址"),
  education:t("Education","教育背景"), exams:t("Test scores","考试成绩"),
  work:t("Work experience","工作经历"), goals:privateMode ? t("CV & motivation","简历与动机") : t("Motivation","申请动机"),
  other:t("Other applications","其他申请"), sources:t("Referral sources","信息来源"),
  criminal:t("Criminal record","刑事记录"), health:t("Health disclosure","健康披露"),
});

const conditions = [
  ["tb","Tuberculosis","结核病"], ["hepatitis","Hepatitis B carrier","乙肝病毒携带"],
  ["epilepsy","Epilepsy","癫痫"], ["dyslexia","Dyslexia","阅读障碍"],
  ["autism","Autism spectrum disorder","孤独症谱系障碍"], ["attention","Attention deficit / hyperactivity","注意缺陷或多动"],
  ["vision","Blindness or visual impairment","失明或视力障碍"], ["physical","Physical impairment","肢体障碍"],
  ["otherCondition","Other conditions","其他情况"],
];
const referrals = [
  ["print","Newspapers or magazines","报纸或杂志","Publication name","报刊名称"],
  ["webAd","Online advertisement","网络广告","Website or platform","网站或平台"],
  ["fair","Education fair or exhibition","教育展会","Event name","展会名称"],
  ["professor","University professor","大学教授","Details of referral","推荐详情"],
  ["website","NTU website","南洋理工大学官网"], ["wordOfMouth","Friends, family or colleagues","亲友或同事"],
  ["otherSource","Other source","其他渠道","Specify source","请说明其他渠道"],
];
function profileGroups(data) {
  const study = (record, index) => ({
    title:index ? t(`Qualification ${index+1}`,`教育经历 ${index+1}`) : t("Undergraduate study","本科经历"),
    record, remove:index ? index-1 : undefined,
    fields:[
      ["location","Institution country / region","院校国家或地区"],
      ["school",index ? "Institution" : "Undergraduate institution",index ? "院校" : "本科院校"],
      ["major",index ? "Major" : "Undergraduate major",index ? "专业" : "本科专业"],
      ["otherSchool","Other institution name","其他院校名称"],
      ["level","Qualification level","学历层次"], ["otherLevel","Other qualification level","其他学历层次"],
      ["degree","Degree type","学位类型"], ["otherDegree","Other degree type","其他学位类型"], ["studying","Currently studying","是否在读","yesno"],
      ["started","Year started","入学年份","year"],
      record.studying === "yes" ? ["expected","Expected graduation","预计毕业日期","date"] :
        ["completed","Year completed","毕业年份","year"],
      ["score","GPA on transcript","成绩单绩点","score"], ["scale","GPA scale maximum","绩点满分","score"],
      ["average","Average mark","平均分","score"], ["grade","Grade / classification","成绩等级"],
      ["rank","Class rank","班级排名","integer"], ["size","Class size","班级人数","integer"],
      ...(!index ? [["gpa","Matching GPA (4.0 scale)","选校绩点（4 分制）"]] : []),
    ],
  });
  const languageTest = id => ({
    title:id.toUpperCase(), record:data[id],
    fields:[["date","Test month","考试年月","month"],["total","Total","总分","score"],
      ["reading","Reading","阅读","score"],["listening","Listening","听力","score"],
      ["writing","Writing","写作","score"],["speaking","Speaking","口语","score"]],
  });
  return {
    personal:[{record:data, fields:[
      ["title","Title","称谓"], ["name","Full name as on ID","证件姓名"],
      ["surname","Family name","姓"], ["given","Given name","名"],
      ["citizenship","Citizenship","国籍"], ["birth","Date of birth","出生日期","date"],
      ["gender","Gender","性别"], ["marital","Marital status","婚姻状况"],
      ["passport","Passport number","护照号码","private"],
      ["pass","Hold a Dependant’s Pass, Employment Pass or Work Permit?","是否持有家属准证、就业准证或工作准证？","yesno"],
    ]}],
    contact:[{record:data, fields:[
      ["email","Email","邮箱"], ["mobile","Mobile (with country code)","手机（含国家区号）","tel"],
      ["homePhone","Home phone","住宅电话","tel"], ["officePhone","Office phone","办公电话","tel"],
      ["messenger","WeChat / Telegram / Line","微信 / Telegram / Line"], ["country","Country / region","通讯地址所在国家或地区"],
      ["address","Street address","街道地址"], ["city","City / province","城市或省份"], ["postal","Postal code","邮政编码"],
    ]}],
    education:[data,...data.studies].map(study),
    exams:[languageTest("ielts"),languageTest("toefl"),{
      title:"GRE",record:data.gre,fields:[
        ["year","Test year","考试年份","year"],["total","Total","总分","score"],
        ["verbal","Verbal","语文","score"],["verbalPct","Verbal percentile","语文百分位","percent"],
        ["quant","Quantitative","数学","score"],["quantPct","Quantitative percentile","数学百分位","percent"],
        ["writing","Analytical writing","分析性写作","score"],["writingPct","Writing percentile","写作百分位","percent"],
      ],
    }],
    work:data.jobs.map((record,i)=>({
      title:t(`Position ${i+1}`,`工作经历 ${i+1}`), record, remove:i,
      fields:[["organisation","Organisation","公司或机构"],["position","Position","职位"],
        ["from","Start date","入职日期","date"],["current","Currently employed here","是否在职","yesno"],
        ...(record.current === "yes" ? [] : [["until","End date","离职日期","date"]]),
        ["duties","Responsibilities","工作职责","long"]],
    })),
    goals:[{record:data,fields:[["experience","Experience in your own words","个人经历","long"],
      ["motivation","Reason for pursuing this programme","攻读此项目的原因","long"],
      ["assignment","Work assignment","工作任务说明","long"],
      ["goal","Career goal","职业目标","long"],
      ...(privateMode ? [["cvText","CV text · local only","简历正文 · 仅存本机","long"],
        ["cv_summary","CV summary for optional sharing · remove personal details","简历摘要 · 可选共享，请先去除个人信息","long"]] : [])]}],
    other:[{record:data,fields:[["otherCountry","Country / region","院校国家或地区"],
      ["otherUniversity","Other university applied to","已申请的另一所院校"]]}],
    sources:[{record:data,fields:referrals.flatMap(([key,en,cn,detail,detailCN])=>[
      [key,en,cn,"yesno"], ...(data[key]==="yes" && detail ? [[key+"Detail",detail,detailCN]] : []),
    ])}],
    criminal:[{record:data,fields:[["criminalRecord","Criminal record to declare","是否有需披露的刑事记录","yesno"]]}],
    health:[{record:data,fields:[
      ...conditions.map(item=>[...item,"yesno"]),["none","Nothing to declare","无须披露的健康情况","yesno"],
      ["assistance","Special assistance required","是否需要特别协助","yesno"],
      ["conditionNote","Other condition remarks","其他健康情况说明","long"],
    ]}],
  };
}

function profileError([key,,,kind], record) {
  const v = (record[key] || "").trim();
  if (!v) return "";
  if (key === "cv_summary" && v.length > 800) return t("Limit the summary to 800 characters.","摘要最多 800 个字符。");
  if (key === "none" && v === "yes" && (conditions.some(([k])=>record[k]==="yes") || record.conditionNote?.trim()))
    return t("Check the conflicting health answers.","与已填写的健康情况冲突，请本人核对。");
  if (kind === "month" && !/^\d{4}-(0[1-9]|1[0-2])$/.test(v))
    return t("Use YYYY-MM.","请输入年和月，格式为 YYYY-MM。");
  if (kind === "year" && !/^\d{4}$/.test(v)) return t("Use a four-digit year.","请输入四位年份。");
  if (kind === "integer" && !/^[1-9]\d*$/.test(v)) return t("Use a positive whole number.","请输入正整数。");
  if (["score","percent"].includes(kind) && (!/^\d+(\.\d+)?$/.test(v) || !Number.isFinite(+v)))
    return t("Enter a non-negative number.","请输入非负数。");
  if (kind === "percent" && +v > 100) return t("Enter a value from 0 to 100.","请输入 0 至 100 的数值。");
  if (key === "scale" && +v <= 0) return t("Maximum must be positive.","满分必须大于零。");
  if (key === "score" && record.scale?.trim() && +v > +record.scale)
    return t("GPA exceeds the scale maximum.","绩点不能超过满分。");
  if (key === "rank" && record.size?.trim() && +v > +record.size)
    return t("Rank exceeds class size.","排名不能超过班级人数。");
  if (key === "until" && record.from && v < record.from) return t("Check the end date.","离职日期不能早于入职日期。");
  if (["expected","completed"].includes(key) && +v.slice(0,4) < +record.started)
    return t("Check the graduation year.","毕业年份不能早于入学年份。");
  return invalid(key,v);
}

function profileInput(spec,record) {
  const [key,en,cn,kind] = spec;
  const title = t(en,cn), value = record[key] || "";
  if (key === "school" || key === "major") return picker(key,title,value);
  const error = profileError(spec,record);
  const attrs = `name="${key}" aria-invalid="${!!error}"`;
  let control;
  if (kind === "long") control = `<textarea ${attrs} rows="4">${escape(value)}</textarea>`;
  else if (kind === "yesno") control = `<select ${attrs}><option value="">—</option>
    <option value="yes" ${value==="yes"?"selected":""}>${t("Yes","是")}</option>
    <option value="no" ${value==="no"?"selected":""}>${t("No","否")}</option></select>`;
  else {
    const type = kind === "private" ? "password" : ["tel","date"].includes(kind) ? kind : "text";
    const mode = ["score","percent"].includes(kind) || key==="gpa" ? "decimal" :
      ["integer","year"].includes(kind) ? "numeric" : key==="email" ? "email" : "text";
    control = `<input ${attrs} type="${type}" inputmode="${mode}" value="${escape(value)}" ${kind==="month"?'placeholder="YYYY-MM"':""}>`;
  }
  return `<label class="${kind==="long"?"wide":""}">${title}${control}<span class="error">${error}</span></label>`;
}

function openProfile(tab="personal") {
  editing = structuredClone(profile);
  section = tab;
  drawProfile();
  dialog.showModal();
  revealTab();
}
function revealTab() {
  $('.profile-tabs [aria-pressed="true"]').scrollIntoView({block:"nearest",inline:"nearest"});
}
function drawProfile() {
  const tabs = profileTabs(), groups = profileGroups(editing)[section];
  const help = {
    personal:t("Use the spelling on your identification document. Passport numbers stay masked in the summary.",
      "请按身份证件填写姓名。护照号码不会在核对页显示。"),
    contact:t("Include the country code for calls from overseas.","境外来电需要国家区号。"),
    education:t("Only the 4.0 GPA is used for matching. Leave it blank if unknown. No conversion is applied.",
      "选校仅使用四分制绩点，系统不会自动换算。未知请留空。"),
    exams:t("Enter only tests you have taken. Leave unreported scores blank.","只填写参加过的考试，尚未出分请留空。"),
    other:t("List one other university you applied to for a taught postgraduate programme.","填写另一所已申请授课型研究生项目的院校。"),
    sources:t("How did you hear about NTU’s programmes? Leave unknown answers blank.","你是从哪些渠道了解到南洋理工大学项目的？不确定的选项请留空。"),
    criminal:t("Private notes only. Read and answer the official declaration yourself on the university portal.","此处仅保存个人填报准备信息。正式声明须本人在院校官网阅读并作答。"),
    health:t("Only a completion status is shown outside this section. Review the official questions yourself.","仅在本分组查看或编辑健康信息。核对页仅显示填写状态，正式披露须本人在官网确认。"),
    work:t("Add a separate entry for each job or internship.","每段工作或实习经历单独填写。"),
    goals:t("Use English for an English draft. Saved changes do not replace existing statements.",
      "如需英文初稿，请用英文填写。保存档案不会覆盖已有文书。"),
  };
  const add = section==="education" ? t("Add education","添加教育经历") : section==="work" ? t("Add position","添加工作经历") : "";
  dialog.innerHTML = `<form id="profile" autocomplete="off" novalidate>
    <div class="row profile-head"><h2 id="dialog-title">${t("Applicant profile","申请人档案")}</h2>
      ${dialogLanguage()}<button type="button" class="text" data-action="cancel" aria-label="${t("Close","关闭")}">${icon("close")}</button></div>
    <div class="profile-body"><div class="profile-tabs">${Object.entries(tabs).map(([id,title]) =>
      `<button type="button" data-section="${id}" aria-pressed="${section===id}">${title}</button>`).join("")}</div>
    <section class="profile-content"><h3>${tabs[section]}</h3><p class="muted">${help[section]}</p>
      ${groups.map(({title,record,fields,remove},i)=>`<div data-record="${i}">
        ${title ? `<div class="row"><strong>${title}</strong>
          ${remove!==undefined ? `<button type="button" class="text" data-remove="${remove}">${t("Remove","移除")}</button>` : ""}</div>` : ""}
        <div class="grid">${fields.map(spec=>profileInput(spec,record)).join("")}</div></div>`).join("")}
      ${add ? `<button type="button" class="outline" data-add>＋ ${add}</button>` : ""}
    </section></div>
    <div class="row profile-foot"><small>${icon("lock")} ${privateMode ? t("Encrypted on this device","本机加密保存") : t("Demo only · Clears on reload","仅供演示 · 刷新后清空")}</small>
      <button type="button" class="text" data-action="cancel">${t("Cancel","取消")}</button>
      <button class="primary">${t("Save profile","保存档案")}</button></div></form>`;
  if (dialog.open) revealTab();
}

function editProfileField(el) {
  const block = el.closest("[data-record]");
  const {record,fields} = profileGroups(editing)[section][block.dataset.record];
  record[el.name] = el.value;
  if (el.tagName === "SELECT") {
    if (el.name === "studying") delete record[el.value === "yes" ? "completed" : "expected"];
    if (el.name === "current" && el.value === "yes") delete record.until;
    if (section === "sources" && el.value !== "yes") delete record[el.name+"Detail"];
    const pos = $(".profile-content").scrollTop;
    drawProfile();
    $(".profile-content").scrollTop = pos;
    return;
  }
  for (const spec of fields) {
    const input = block.querySelector(`[name="${spec[0]}"]`);
    if (input.type === "hidden") continue;
    const error = profileError(spec,record);
    input.setAttribute("aria-invalid",String(!!error));
    input.parentElement.querySelector(".error").textContent = error;
  }
}
function profileAction(button) {
  if (button.dataset.section) {
    section = button.dataset.section;
    drawProfile();
  } else {
    const records = section === "education" ? editing.studies : editing.jobs;
    if (button.hasAttribute("data-add")) records.push({});
    else records.splice(Number(button.dataset.remove),1);
    drawProfile();
    if (button.hasAttribute("data-add")) $(".profile-content [data-record]:last-of-type input:not([type=hidden])").focus();
  }
}
async function saveProfile() {
  for (const [id,groups] of Object.entries(profileGroups(editing))) {
    if (groups.some(({fields,record})=>fields.some(spec=>profileError(spec,record)))) {
      section = id;
      drawProfile();
      $('#profile [aria-invalid="true"]').focus();
      return;
    }
  }
  const refresh = profile.gpa !== editing.gpa && (!selected || !step);
  if (privateMode) {
    const form = $("#profile");
    form.inert = true;
    try {
      await saveVault(editing);
    } catch {
      form.inert = false;
      $(".profile-foot small").textContent = t("Save failed. Check space or changes in another tab.","保存失败，请检查存储空间或其他标签页的修改。");
      return;
    }
    form.inert = false;
  }
  for (const key of Object.keys(profile)) delete profile[key];
  Object.assign(profile, editing);
  modified = true;
  dialog.close();
  if (refresh) findPrograms();
  else render();
}

// Reuse the editor's field definitions so only visible, populated fields are prefilled.
function profileSummary() {
  const tabs = profileTabs();
  return `<div class="profile-summary"><div class="row"><h3>${t("Profile details","档案补充信息")}</h3>
    <button class="text" data-action="profile">${icon("edit")}${t("Edit profile","编辑档案")}</button></div>
    <small>${t("Confirm requirements and complete formal declarations on the university portal.","必填要求请以院校官网为准，正式声明须本人确认。")}</small>
    ${Object.entries(profileGroups(profile)).map(([id,groups])=>{
      if (id==="health" || id==="criminal") {
        const count = groups[0].fields.filter(([key])=>profile[key]?.trim()).length;
        return `<div class="row private-status"><span>${tabs[id]} · ${count?t("Recorded privately","已填写（私密）"):t("Unanswered","未填写")}</span>
          <button class="text" data-action="profile" data-tab="${id}">${t("Review","查看")}</button></div>`;
      }
      const entries = groups.map(({title,fields,record})=>{
        const rows = fields.filter(([key])=>!["cvText","cv_summary"].includes(key) && record[key]?.trim() && !(record===profile && applicantFields.includes(key)));
        if (!rows.length) return "";
        return (title ? `<strong>${title}</strong>` : "") + `<dl>${rows.map(([key,en,cn,kind])=>{
          const value = record[key];
          const text = kind==="private" ? "••••••••" : kind==="yesno" ? (value==="yes"?t("Yes","是"):t("No","否")) :
            ["major","school"].includes(key) ? optionName(key,value) : escape(value);
          return `<dt>${t(en,cn)}</dt><dd>${text}</dd>`;
        }).join("")}</dl>`;
      }).join("");
      return entries ? `<details><summary>${tabs[id]}</summary>${entries}
        <button class="text" data-action="profile" data-tab="${id}">${icon("edit")}${t("Edit","编辑")}</button></details>` : "";
    }).join("")}</div>`;
}
