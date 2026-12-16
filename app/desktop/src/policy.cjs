const schools = require('./domains.json')
const DEFAULT_URL = 'http://127.0.0.1:18377/'

function parse(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[\s\\\u0000-\u001f]/.test(value)) return null
  try {
    const url = new URL(value)
    if (url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

function serviceUrl(value) {
  if (!value) return DEFAULT_URL
  const url = parse(value)
  if (!url || (url.href !== DEFAULT_URL && url.protocol !== 'https:') || url.search || url.hash) {
    throw new Error('SHORTLIST_URL 仅接受 HTTPS 服务地址或默认本机地址。')
  }
  return url.href
}

function sameOrigin(value, origin) {
  const url = parse(value)
  return !!url && ['http:', 'https:'].includes(url.protocol) && url.origin === origin
}

// Inspect both the spelling sent by the browser and nested encoded action names.
// Reject malformed or excessively nested encodings instead of guessing at the server decoder.
function decoded(value) {
  let text = value
  for (let i = 0; i < 4; i++) {
    const next = text
      .normalize('NFKC')
      .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '')
      .replace(/(?:%[a-f\d]{2})+/gi, (token) => decodeURIComponent(token))
      .replace(/(?:\\u|%u)([a-f\d]{4})/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
      .replace(/&#(x[a-f\d]{1,6}|\d{1,7});/gi, (_, n) =>
        String.fromCodePoint(/^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n)),
      )
      .replace(
        /&(?:sol|bsol|colon);/gi,
        (entity) => ({ '&sol;': '/', '&bsol;': '\\', '&colon;': ':' })[entity.toLowerCase()],
      )
    if (next === text) return next
    text = next
  }
  if (/%[a-f\d]{2}|(?:\\u|%u)[a-f\d]{4}|&#/i.test(text)) throw Error('Nested encoding')
  return text
}

function paymentToken(text) {
  // Check individual words as well as split identifiers such as "credit_card[number]".
  // Bare "fee" is not a payment instruction (e.g. an application fee waiver).
  const words = text.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase()
  const compact = words.replace(/payload/g, ' ').replace(/[^a-z\d]/g, '')
  return (
    /(?:^|[^a-z])(?:pay|charge|cvv\d?|cvc\d?)(?:[^a-z]|$)/.test(words) ||
    /payment|checkout|cashier|deposit|billing|settlefee|chargefee|makecharge|chargecard/.test(compact) ||
    /creditcard|debitcard|card(?:pay|number|num|holder|security|expir|verification|cvv|cvc|type)|cc(?:number|expir|cvc|cvv)/.test(
      compact,
    ) ||
    /paypal|alipay|wechatpay|applepay|googlepay|unionpay|worldpay|cybersource|stripe|epay|weixinpay|octopuspay|paymehk|paydollar/.test(
      compact,
    ) ||
    /pay(?:fee|now|online|gateway|order|bill|amount|tuition|application|confirm|submit|with|link|button|form|portal|transaction)|(?:fee|tuition|order)pay/.test(
      compact,
    ) ||
    /(?:^|[^a-z])(?:cc[\W_]*(?:exp|name|num|csc)|card[\W_]*(?:no|exp)|exp[\W_]*(?:month|year))(?:[^a-z]|$)/.test(
      words,
    ) ||
    /支付|付款|[缴繳交付][费費款]|[缴繳](?:[纳納交])?(?:申[请請]|[学學])[费費]|信用卡|[银銀]行卡|留位[费費]|收[银銀]台|扣款/.test(
      words.replace(/[\s._-]/g, ''),
    )
  )
}

function paymentOrRedirect(url) {
  try {
    const text = decoded(url.href)
    return (
      paymentToken(text) ||
      /(?:\/\/|\\|(?:javascript|data|file|https?):|[\0-\x1f\x7f])/i.test(text.slice('https://'.length))
    )
  } catch {
    return true
  }
}

function schoolUrl(value, restrictTo) {
  const url = parse(value)
  if (
    !url ||
    !/^https:\/\/[^/]/i.test(value) ||
    url.protocol !== 'https:' ||
    url.port ||
    paymentOrRedirect(url)
  )
    return null
  const school = schools.find((root) => url.hostname === root || url.hostname.endsWith('.' + root))
  if (!school || (restrictTo && school !== restrictTo)) return null
  return { href: url.href, school, host: url.hostname }
}

let directory
function directoryUrl(value) {
  const url = parse(value)
  if (!url || url.protocol !== 'https:' || paymentOrRedirect(url)) return null
  directory ??= new Set(require('./directory-links.json'))
  return directory.has(url.href) ? { href: url.href } : null
}

function portalRequestAllowed(details, school) {
  return ['GET', 'HEAD'].includes(details.method) && !!schoolUrl(details.url, school)
}

module.exports = {
  DEFAULT_URL,
  serviceUrl,
  sameOrigin,
  schoolUrl,
  directoryUrl,
  portalRequestAllowed,
  decoded,
  paymentToken,
}
