#!/usr/bin/env node
// 用假数据渲染 popup 并截图，便于快速看 UI（不会访问真实 Gemini）。
import { chromium } from '@playwright/test';
import path from 'node:path';

const extensionPath = path.resolve('dist');

const payload = [
  {
    data: {
      viewer: {
        rpcs: {
          getUsageInfo: {
            subscriptionTier: 'TIER0',
            advancedSettings: null,
            useOverageAiCredits: false,
            pools: [
              {
                poolType: 'GXU_WEEKLY',
                percentageUsed: 0.0085,
                gxu: { windowRefreshesAt: '2026-12-01T00:00:00Z' },
              },
              {
                poolType: 'GXU_FIVE_HOURLY',
                percentageUsed: 0,
                gxu: { windowRefreshesAt: '2026-11-28T12:00:00Z' },
              },
            ],
          },
        },
      },
    },
  },
];

const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  viewport: { width: 300, height: 430 },
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
  ],
});

let [serviceWorker] = context.serviceWorkers();
if (!serviceWorker) serviceWorker = await context.waitForEvent('serviceworker');
const extensionId = new URL(serviceWorker.url()).host;

const page = await context.newPage();
await page.route('https://gemini.google.com/app', (route) =>
  route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><body>fake</body></html>',
  }),
);
await page.route(
  (url) => url.pathname.endsWith('/executeQuery'),
  (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(payload),
    }),
);
await page.goto('https://gemini.google.com/app');

const popup = await context.newPage();
await popup.goto(`chrome-extension://${extensionId}/popup.html`);
await popup.locator('#weekly-percent').waitFor();
await popup.waitForTimeout(300);
await popup.screenshot({ path: 'docs/popup-preview.png' });

console.log(
  '[screenshot] docs/popup-preview.png',
  await popup.locator('#tier').textContent(),
  await popup.locator('#weekly-percent').textContent(),
  await popup.locator('#five-percent').textContent(),
);

await context.close();
