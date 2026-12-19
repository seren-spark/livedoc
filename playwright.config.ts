import { defineConfig } from '@playwright/test';

const port = Number(process.env.LIVEDOC_E2E_PORT ?? 4178);
const baseURL = `http://127.0.0.1:${port}`;
const recordDemo = process.env.LIVEDOC_E2E_DEMO === '1';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.pw.ts',
  workers: 1,
  reporter: [
    ['list'],
    ['junit', { outputFile: 'test-results/junit.xml' }],
    ...(recordDemo ? [['html', { outputFolder: 'playwright-report', open: 'never' }] as const] : []),
  ],
  use: {
    baseURL,
    channel: process.env.LIVEDOC_E2E_BROWSER || undefined,
    screenshot: 'only-on-failure',
    trace: recordDemo ? 'on' : 'retain-on-failure',
  },
  webServer: {
    command: `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${port} --strictPort`,
    url: `${baseURL}/e2e/editor.html`,
    env: { VITE_RAG_API_BASE_URL: `${baseURL}/e2e-api` },
    timeout: 60_000,
  },
});
