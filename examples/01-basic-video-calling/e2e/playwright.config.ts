import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    permissions: ['camera', 'microphone'],
    launchOptions: {
      // Set CHROME_PATH to use an installed Chrome instead of `npx playwright install chromium`.
      executablePath: process.env.CHROME_PATH || undefined,
      // A generated test pattern and a beep replace the real camera and microphone.
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
  },
  webServer: {
    command: 'npm run build && npm start',
    cwd: '../backend',
    url: `http://localhost:${PORT}`,
    env: { PORT: String(PORT), AUTH_SECRET: 'e2e-only-secret-not-used-anywhere-else-0123456789' },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
