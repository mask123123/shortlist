const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

const DOCKER_URL = 'http://127.0.0.1:18379/'
const dockerHelp =
  '请部署者在项目根目录运行 scripts/beta.sh issue 24，输入受邀邮箱生成 24 小时专属码。若已开启共享邀请，也可用 scripts/beta.sh invite 查看共享码。若由他人部署，请向部署者索取。客户端不会读取 Docker 的配置或自动启动容器。'

function partition(origin, mode) {
  const digest = createHash('sha256').update(origin).digest('hex').slice(0, 16)
  return 'persist:shortlist-' + (mode === 'docker' ? 'docker-' : '') + digest
}

function services(app) {
  const file = path.join(app.getPath('userData'), 'service.json')
  // This preference is only an enum. Never accept a URL from disk.
  const mode =
    fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8'))?.mode === 'docker' ? 'docker' : 'local'
  function switchTo(next) {
    if (!['local', 'docker'].includes(next) || next === mode) return
    const temp = file + '.' + randomUUID()
    fs.writeFileSync(temp, JSON.stringify({ mode: next }), { flag: 'wx', mode: 0o600 })
    fs.renameSync(temp, file)
    app.relaunch()
    app.quit()
  }
  return { mode, switchTo }
}

module.exports = { DOCKER_URL, dockerHelp, services, partition }
