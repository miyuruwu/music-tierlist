import fs from 'node:fs';
import { chromium, defineConfig, devices } from '@playwright/test';

const MSEDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const hasBundledChromium = fs.existsSync(chromium.executablePath());
const hasSystemEdge = fs.existsSync(MSEDGE_PATH);

function mergeNoProxy(...values: Array<string | undefined>): string {
  const entries = values
    .flatMap((value) => (value ?? '').split(','))
    .map((entry) => entry.trim())
    .filter(Boolean);
  const unique = Array.from(new Set(entries));
  for (const host of ['127.0.0.1', 'localhost']) {
    if (!unique.includes(host)) {
      unique.push(host);
    }
  }
  return unique.join(',');
}

const loopbackNoProxy = mergeNoProxy(process.env.NO_PROXY, process.env.no_proxy);
process.env.NO_PROXY = loopbackNoProxy;
process.env.no_proxy = loopbackNoProxy;

const webServerEnv: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) {
  if (value !== undefined) {
    webServerEnv[key] = value;
  }
}
webServerEnv.NO_PROXY = loopbackNoProxy;
webServerEnv.no_proxy = loopbackNoProxy;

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
    env: webServerEnv,
  },
});
