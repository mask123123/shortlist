import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  retries: 0,
  timeout: 65000,
  expect: { timeout: 9000 },
  use: {
    baseURL: process.env.TEST_URL || 'http://127.0.0.1:18377',
    channel: process.env.PLAYWRIGHT_BUNDLED ? 'chromium' : 'chrome',
    viewport: { width: 1440, height: 930 },
    screenshot: 'only-on-failure',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  },
  reporter: [['list'], ['html', { open: 'never' }]],
})
