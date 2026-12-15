// Render the installer at both Finder display scales using the app's existing illustration.
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')

async function render(dir) {
  const image = fs.readFileSync(path.join(__dirname, '../../web/public/art/quad.svg'))
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    for (const scale of [1, 2]) {
      const page = await browser.newPage({
        viewport: { width: 660, height: 424 },
        deviceScaleFactor: scale,
        offline: true,
      })
      await page.setContent(`<!doctype html>
        <html lang="zh-CN"><meta charset="utf-8">
        <style>
        body { margin:0; color:#122946; text-align:center; background:linear-gradient(180deg,#ecf6ff,#f8fbff 47%,#fff);
          font:15px -apple-system, "PingFang SC", sans-serif; height:424px; overflow:hidden }
        h1 { font-size:27px; letter-spacing:-0.65px; padding-top:36px; margin:0; font-weight:650 }
        p { margin:9px auto; color:#435d7c; font-weight:450 }
        img { width:100%; height:191px; position:absolute; display:block; bottom:0; object-fit:cover;
          object-position:center 55%; mask-image:linear-gradient(to bottom,transparent 0%,#000 65%) }
        svg { width:82px; height:46px; position:absolute; top:164px; left:289px; color:#1477ef }
        </style>
        <h1>安装 Shortlist</h1>
        <p>将左侧的应用拖到右侧的「应用程序」文件夹</p>
        <svg viewBox="0 0 82 46" fill="none"><path d="M7 23H73M56 6L73 23L56 40"
          stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <img alt="" src="data:image/svg+xml;base64,${image.toString('base64')}">
        </html>`)
      await page.locator('img').evaluate(img => img.decode())
      await page.screenshot({ path: path.join(dir, scale === 1 ? 'install.png' : 'install@2x.png') })
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
render(process.argv[2]).catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
