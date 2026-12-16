import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5173'

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  timeout: 30000,
  use: {
    baseURL,
    trace: 'retain-on-failure',
    // Graph interaction tests start as a returning visitor.
    storageState: {
      cookies: [],
      origins: [{ origin: baseURL, localStorage: [{ name: 'felidae-guide-completed', value: 'true' }] }],
    },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
})
