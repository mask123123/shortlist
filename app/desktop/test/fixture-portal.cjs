// Test-only entry. No school request leaves Electron, including failed assertions.
const { app, dialog, shell } = require('electron')
const { launch } = require('../src/workbench.cjs')
app.setPath('userData', process.env.SHORTLIST_TEST_HOME)
const fixture = (globalThis.fixture = { prompts: [], requests: [], accept: false, external: [] })
dialog.showMessageBox = async (_win, options) => {
  const { message, detail, defaultId, cancelId, buttons } = options
  const response = fixture.accept ? 1 : 0
  fixture.accept = false
  fixture.prompts.push({ message, detail, defaultId, cancelId, buttons, response })
  return { response }
}
shell.openExternal = async (url) => {
  fixture.external.push(url)
}

const form = `<!doctype html><html lang="en">
<head><meta charset="utf-8"><title>Local application fixture</title></head>
<body>
<form action="/submit" method="POST">
<label>Full name<input id="full" name="fullName" required></label>
<label>Email address<input id="email" type="email" name="email" required></label>
<label>GPA<input name="gpa" id="gpa"></label>
<label>Major<input name="major" id="major"></label>
<label>University<input name="university" value="Existing" id="university"></label>
<fieldset><legend>Referee</legend><label>Email<input type="email" id="ref"></label></fieldset>
<label><input type="checkbox" id="declare" name="declaration" required> I certify my information</label>
<button type="submit" id="submitApplication">Submit Application</button>
</form>
<form action="/save" method="post"><button name="stage" value="draft" id="save">Save draft</button></form>
<button type="button" id="fee">Pay application fee</button>
<a href="https://www.hku.hk/other" id="other">External school</a>
<p id="receipt"></p>
<script>
  window.calls={payment:0,submit:0}
  document.querySelector('#fee').onclick=()=>window.calls.payment++
  document.forms[0].addEventListener('submit', e=>{
    e.preventDefault()
    window.calls.submit++
    fetch('/submit',{method:'POST',body:new URLSearchParams(new FormData(e.target))})
      .then(r=>r.text()).then(t=>document.querySelector('#receipt').textContent=t)
      .catch(()=>document.querySelector('#receipt').textContent='Stopped')
  })
</script></body></html>`
launch('http://127.0.0.1:' + Number(process.env.SHORTLIST_TEST_PORT) + '/', {
  schoolSession(ses) {
    ses.protocol.handle('https', async (request) => {
      const { url, method } = request
      const data =
        method === 'POST' ? Object.fromEntries(new URLSearchParams(await request.text())) : null
      fixture.requests.push({ url, method, data })
      if (url === 'https://www.cityu.edu.hk/fixture' && method === 'GET')
        return new Response(form, { headers: { 'content-type': 'text/html; charset=utf-8' } })
      if (url === 'https://www.cityu.edu.hk/submit' && method === 'POST')
        return new Response('Local receipt')
      if (url === 'https://www.cityu.edu.hk/save' && method === 'POST')
        return new Response('<p id="draft">Local draft saved</p>', {
          headers: { 'content-type': 'text/html' },
        })
      return new Response('Unexpected fixture request', { status: 400 })
    })
  },
})
