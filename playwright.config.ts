import { defineConfig } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const directory = mkdtempSync(join(tmpdir(), 'mini-workflow-e2e-'))
const browser = process.env.CHROMIUM_PATH
const port = 3217
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  fullyParallel: false,
  timeout: 45_000,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:' + port,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    launchOptions: browser
      ? {
          executablePath: browser,
          args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
        }
      : undefined,
  },
  webServer: {
    command: 'node tests/fixtures/studio-server.ts',
    url: 'http://127.0.0.1:' + port + '/api/health',
    env: { PORT: String(port), STUDIO_DB: join(directory, 'test.sqlite') },
    reuseExistingServer: false,
    timeout: 20000,
  },
})
