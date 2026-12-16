// Serialized by the main process into the school document's isolated world. Keep
// all helpers inside the function. Nothing is installed on the page's window.
function portalFields(action, input) {
  const slot = Symbol.for('shortlist.portal.pending')
  const prior = globalThis[slot]
  prior?.watch.abort()
  delete globalThis[slot] // every fill attempt consumes its preview, including cancellation
  const profile = input?.profile || {}
  const selected = Array.isArray(input?.fields) ? input.fields : []
  const result = { fields: [], missing: [], filled: 0, skipped: 0 }
  const reject = (blocked) => ({ ...result, blocked })
  if (window !== window.top || !['scan', 'fill'].includes(action))
    return reject('请在网申主页面操作。')
  if (action === 'fill' && (!prior || prior.url !== location.href || prior.expires < Date.now()))
    return reject('页面已变化或预览已过期，请重新识别。')

  const clean = (text) =>
    String(text || '')
      .normalize('NFKC')
      .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 240)
  const words = (s) =>
    clean(s)
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z0-9\p{Script=Han}]+/gu, ' ')
      .trim()
  const norm = (s) => words(s).replace(/\s/g, '')
  const names = {
    name: 'full name|name|name in full|legal name|name as in passport|full name as in passport|name of applicant|姓名|全名|英文全名|申请人姓名|申請人姓名|申请者姓名|申請者姓名',
    email:
      'email|email address|personal email|personal email address|contact email|contact email address|primary email|primary email address|邮箱|電郵|电邮|电子邮件|電郵地址|電子郵件|電子郵箱|电子邮箱|电子邮件地址|電子郵件地址|联系邮箱|聯絡電郵|常用邮箱',
    university:
      'university|school|school name|university name|institution|institution name|name of university|name of institution|college or university|university college|university institution|institution attended|university attended|awarding institution|degree awarding institution|current university|undergraduate university|毕业院校|畢業院校|学校|學校|院校|大学名称|大學名稱|院校名称|院校名稱|本科院校|就读院校|就讀院校|学校名称|學校名稱',
    major:
      'major|major subject|major field|major subject of study|major field of study|field of study|major discipline|undergraduate major|current major|专业|專業|专业名称|專業名稱|主修|主修科目|主修专业|主修專業|本科专业|本科專業|所学专业|所學專業',
    degree:
      'degree|degree title|name of degree|title of degree|academic degree|degree awarded|undergraduate degree|current degree|学位|學位|学位名称|學位名稱|本科学位|本科學位',
    graduation_year:
      'graduation year|expected graduation year|year of graduation|expected year of graduation|grad year|毕业年份|畢業年份|毕业年度|畢業年度|预计毕业年份|預計畢業年份',
    graduation_month:
      'graduation month|expected graduation month|month of graduation|expected month of graduation|grad month|毕业月份|畢業月份|预计毕业月份|預計畢業月份',
    gpa: 'gpa|cgpa|cumulative gpa|overall gpa|current gpa|final gpa|grade point average|cumulative grade point average|average score|平均绩点|平均績點|平均成绩|平均成績|均分|绩点|績點',
    gpa_scale:
      'gpa scale|gpa out of|gpa maximum|maximum gpa|max gpa|cgpa scale|gpa full score|绩点满分|績點滿分|gpa 满分|gpa 滿分',
    rank: 'class rank|class ranking|academic rank|academic ranking|专业排名|專業排名|班级排名|班級排名',
    ielts:
      'ielts|ielts score|ielts overall|ielts overall score|ielts band score|ielts overall band|ielts overall band score|ielts academic overall band score|雅思|雅思总分|雅思總分|雅思成绩|雅思成績',
    ielts_min: 'ielts minimum band score|ielts min|雅思最低单项|雅思最低單項',
    ielts_date:
      'ielts date|ielts test date|ielts exam date|ielts date of test|雅思考试日期|雅思考試日期',
    toefl:
      'toefl|toefl ibt|toefl score|toefl overall|toefl total score|toefl ibt score|toefl ibt total score|托福|托福总分|托福總分',
    gre: 'gre|gre score|gre total|gre total score|gre 总分|gre 總分',
    gre_writing:
      'gre writing|gre analytical writing|gre analytical writing score|gre 作文|gre 写作|gre 寫作',
    gmat: 'gmat|gmat score|gmat total|gmat total score|gmat 总分|gmat 總分',
    work_months:
      'work months|work experience months|work experience in months|full time work experience months|full time work experience in months|全职工作月数|全職工作月數|工作经验月数|工作經驗月數',
  }
  const keys = new Map()
  for (const [key, list] of Object.entries(names)) {
    for (const term of list.split('|')) keys.set(norm(term), key)
  }
  for (const [key, title] of Object.entries({
    listening: '听力|聽力',
    reading: '阅读|閱讀',
    writing: '写作|寫作',
    speaking: '口语|口語',
  })) {
    for (const term of [key, ...title.split('|')]) {
      for (const label of [
        'ielts ' + term,
        'ielts ' + term + ' score',
        'ielts ' + term + ' band score',
        '雅思' + term,
      ]) {
        keys.set(norm(label), 'ielts_' + key)
      }
    }
  }
  // Do not use substring matching. In particular, "recommender email", "first
  // name" and "intended major" are different answers from the profile fields.
  const unsafe =
    /\b(?:referee\w*|referrer\w*|reference\w*|recommen\w*|supervisor|guarantor|parent\w*|father|mother|relative|first ?name|last ?name|middle ?name|given ?name|surname|forename|guardian|family|spouse|sponsor|emergency|employer|agent|other|secondary|alternate|alternative|confirm\w*|repeat|retype|verify|verification|code|otp|password|captcha|signature|sign|agreement|consent|attest\w*|declaration|newsletter|subscribe|subscription|mailing|search|feedback|contact us|contact form|enquiry|inquiry|login|username|user id|security|passport number|proposed|preferred|target|intended|desired|applied|applying|ref\d*|cvv|cvc|cc|billing|payment|card|bank|honeypot|trap)\b|推荐|推薦|緊急|紧急|联络人|聯絡人|联系人|父亲|父親|母亲|母親|家长|家長|监护|監護|担保|擔保|亲属|親屬|雇主|僱主|导师|導師|密码|密碼|驗證|验证|簽名|签名|确认|確認|聲明|声明|本人同意|订阅|訂閱|拟申请|擬申請|申请专业|申請專業|申请学位|申請學位|志愿|志願|缴费|付款|支付/i
  const payment =
    /\b(?:credit card|debit card|card (?:number|holder|expiry|verification)|cardholder|cvv\d?|cvc\d?|cc (?:name|number|csc|exp)|checkout|pay now|make payment|payment (?:method|details|information))\b|信用卡|银行卡|銀行卡|持卡人|确认付款|確認付款|支付方式/i
  const visible = (el) => {
    if (
      !el.isConnected ||
      el.matches(':disabled') ||
      el.closest('[hidden],[inert],[aria-hidden=true],[aria-disabled=true],[aria-readonly=true]')
    )
      return false
    if (
      !el.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
        contentVisibilityAuto: true,
      })
    )
      return false
    const r = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return (
      r.width >= 8 &&
      r.height >= 8 &&
      r.right + scrollX > 0 &&
      r.left < innerWidth &&
      r.bottom + scrollY > 0 &&
      style.pointerEvents !== 'none' &&
      style.clipPath === 'none' &&
      style.clip === 'auto'
    )
  }
  const text = (node) => {
    if (!node) return ''
    const tree = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    let s = ''
    for (let t = tree.nextNode(); t && s.length < 240; t = tree.nextNode()) {
      if (!t.parentElement.closest('select,textarea,button,script,style,[hidden]'))
        s += ' ' + t.data
    }
    return clean(s)
  }
  const labels = (el) => {
    const refs = clean(el.getAttribute('aria-labelledby')).split(' ').filter(Boolean)
    return [
      ...Array.from(el.labels || []).map(text),
      el.getAttribute('aria-label'),
      ...refs.map((id) => text(document.getElementById(id))),
    ]
      .map(clean)
      .filter(Boolean)
  }
  const context = (el) => {
    const out = []
    // Separate applicant and referee sections even on a page with only one form.
    for (let child = el; child && child !== document.body; child = child.parentElement) {
      const p = child.parentElement
      if (!p) break
      let previous = child.previousElementSibling
      for (let i = 0; previous && i < 24; i++, previous = previous.previousElementSibling) {
        if (previous.matches('legend,h1,h2,h3,h4,h5,h6,[role=heading]')) {
          out.push(text(previous))
          break
        }
      }
      out.push(p.id, p.getAttribute('name'), p.getAttribute('aria-label'))
      if (p.matches('fieldset')) out.push(text(p.querySelector(':scope > legend')))
    }
    return out.map(words).filter(Boolean).join(' ')
  }
  const identifiers = (el) =>
    [
      el.getAttribute('name'),
      el.id,
      el.getAttribute('placeholder'),
      el.getAttribute('autocomplete'),
    ].map(clean)
  function describe(el) {
    const titles = labels(el)
    const attrs = identifiers(el)
    const group = context(el)
    const label = titles[0] || attrs[2] || attrs[0] || attrs[1] || '未命名字段'
    const info = [...titles, ...attrs].map(words).join(' ') + ' ' + group
    const lookup = (s) => {
      const q = norm(s).replace(/(?:required|必填项?|必填項)$/, '')
      if (!q) return
      const k = keys.get(q) || keys.get(q.replace(/^(?:applicant|student|申请人|申請人)/, ''))
      if (k) return k
      if (/\bielts\b|雅思/.test(group)) return keys.get('ielts' + q) || keys.get('雅思' + q)
    }
    const matches = new Set([...titles, ...attrs].map(lookup).filter(Boolean))
    const key =
      matches.size === 1 && (!titles.length || titles.some(lookup)) && !unsafe.test(info)
        ? [...matches][0]
        : null
    return {
      key,
      label,
      signature: JSON.stringify([titles, attrs, group, el.type, el.form?.action, el.form?.method]),
    }
  }
  function suggestion(el, key) {
    const raw = profile[key]
    if (
      !['string', 'number'].includes(typeof raw) ||
      (typeof raw === 'number' && !Number.isFinite(raw))
    )
      return
    const value = String(raw).trim()
    if (!value || value.length > 240 || clean(value) !== value.normalize('NFKC')) return
    if (el instanceof HTMLSelectElement) {
      if (el.multiple || el.options.length > 3000) return
      const options = Array.from(el.options).filter(
        (o) => o.value && !o.matches(':disabled') && !o.hidden,
      )
      const terms = [value.toLowerCase()]
      if (key === 'graduation_month' && Number(value) >= 1 && Number(value) <= 12) {
        const month =
          'january february march april may june july august september october november december'.split(
            ' ',
          )[Number(value) - 1]
        if (month) terms.push(month, month.slice(0, 3), value.padStart(2, '0'), value + '月')
      }
      const candidates = options.filter(
        (o) =>
          terms.includes(clean(o.label).toLowerCase()) || terms.includes(o.value.toLowerCase()),
      )
      if (candidates.length !== 1) return
      const option = candidates[0]
      if (Array.from(el.options).filter((o) => o.value === option.value).length !== 1) return
      return { value: clean(option.label) || value, option }
    }
    if (el instanceof HTMLInputElement) {
      if (!['text', 'email', 'number', 'date', 'month'].includes(el.type)) return
      if (el.type === 'email' && key !== 'email') return
      if (el.type === 'date' && key !== 'ielts_date') return
      if (el.type === 'month' && key !== 'ielts_date') return
      if (el.type === 'number' && !/^\d+(?:\.\d+)?$/.test(value)) return
      // Use a detached probe. Running validation on the live form can fire invalid handlers.
      const probe = document.createElement('input')
      for (const attr of ['type', 'min', 'max', 'step', 'pattern']) {
        const setting = el.getAttribute(attr)
        if (setting !== null) probe.setAttribute(attr, setting)
      }
      probe.value = value
      if (probe.value !== value || !probe.validity.valid) return
    }
    if ((el.maxLength >= 0 && value.length > el.maxLength) || value.length < el.minLength) return
    return { value }
  }
  const controls = Array.from(document.querySelectorAll('input,select,textarea'))
  if (controls.length > 1200) return reject('表单过大，请分段核对并手动填写。')
  if (
    payment.test(words(document.title)) ||
    controls.some((el) => payment.test([...identifiers(el), ...labels(el)].map(words).join(' ')))
  ) {
    return reject('当前页面包含支付信息，已停用填写。')
  }
  const excludedForms = new Set(
    controls.filter((el) => el.type === 'password' && visible(el)).map((el) => el.form),
  )
  const allowed = (el) =>
    visible(el) &&
    !excludedForms.has(el.form) &&
    !el.readOnly &&
    !el.value &&
    !el.validity.badInput &&
    (el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement ||
      ['text', 'email', 'number', 'date', 'month'].includes(el.type))
  if (action === 'scan') {
    const watch = new AbortController()
    const changed = new WeakSet()
    const pending = {
      url: location.href,
      expires: Date.now() + 300000,
      entries: new Map(),
      changed,
      watch,
    }
    // Clearing a field after reviewing it is an edit too. Do not fill it again.
    const signal = AbortSignal.any([watch.signal, AbortSignal.timeout(300000)])
    for (const name of ['input', 'change']) {
      document.addEventListener(name, (e) => changed.add(e.target), { capture: true, signal })
    }
    for (const el of controls) {
      if (
        !visible(el) ||
        el.readOnly ||
        ['button', 'submit', 'reset', 'image', 'password'].includes(el.type)
      )
        continue
      const { key, label, signature } = describe(el)
      if (
        (el.required || el.getAttribute('aria-required') === 'true') &&
        (el.validity.valueMissing || (!['radio', 'checkbox'].includes(el.type) && !el.value)) &&
        result.missing.length < 50
      )
        result.missing.push(label)
      if (!allowed(el) || !key || result.fields.length >= 100) {
        result.skipped++
        continue
      }
      const item = suggestion(el, key)
      if (!item) {
        result.skipped++
        continue
      }
      const id = Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) =>
        n.toString(16).padStart(8, '0'),
      ).join('')
      pending.entries.set(id, {
        el,
        key,
        signature,
        option: item.option,
        optionValue: item.option?.value,
        form: el.form,
      })
      result.fields.push({ id, key, label, value: item.value })
    }
    globalThis[slot] = pending
    return result
  }
  if (selected.length > 100) return reject('请选择预览中的字段。')
  for (const field of selected) {
    const entry = prior.entries.get(field?.id)
    prior.entries.delete(field?.id)
    const el = entry?.el
    if (
      !el ||
      prior.changed.has(el) ||
      prior.url !== location.href ||
      el.form !== entry.form ||
      !allowed(el)
    ) {
      result.skipped++
      continue
    }
    const { key, label, signature } = describe(el)
    const item = key && key === entry.key && signature === entry.signature && suggestion(el, key)
    if (
      !item ||
      key !== field.key ||
      field.label !== label ||
      field.value !== item.value ||
      item.option !== entry.option ||
      item.option?.value !== entry.optionValue
    ) {
      result.skipped++
      continue
    }
    const proto =
      el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype
    const value = item.option?.value ?? item.value
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
    if (el.isConnected && el.value === value)
      el.dispatchEvent(new Event('change', { bubbles: true }))
    if (el.isConnected && el.value === value) result.filled++
    else result.skipped++
  }
  return result
}

module.exports = { portalFields }
