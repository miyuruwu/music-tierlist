import fs from 'node:fs';
import { chromium, defineConfig, devices } from '@playwright/test';

const MSEDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const hasBundledChromium = fs.existsSync(chromium.executablePath());
const hasSystemEdge = fs.existsSync(MSEDGE_PATH);

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'on-first-retry',
  },
  projects: [
    hasBundledChromium
      ? {
          name: 'chromium',
          use: { ...devices['Desktop Chrome'] },
        }
      : hasSystemEdge
        ? {
            name: 'msedge',
            use: {
              ...devices['Desktop Edge'],
              channel: 'msedge',
            },
          }
        : {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
          },
  ],
  webServer: {
    command: 'npx next start -p 3100 -H 127.0.0.1',
    url: 'http://127.0.0.1:3100',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
