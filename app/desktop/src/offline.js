const retry = document.querySelector('button')
window.offlineLanguage().then((language) => {
  document.documentElement.lang = language
  if (language !== 'en') return
  document.querySelector('h1').textContent = 'Cannot connect to the workspace'
  document.querySelector('p').textContent =
    'Check your connection. If you use a local server, make sure it is running and try again.'
  retry.textContent = 'Reconnect'
})
retry.addEventListener('click', async () => {
  retry.disabled = true
  document.querySelector('[role=status]').textContent =
    document.documentElement.lang === 'en' ? 'Connecting…' : '正在连接…'
  try {
    await window.reconnect()
  } finally {
    retry.disabled = false
  }
})
