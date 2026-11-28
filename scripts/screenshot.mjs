#!/usr/bin/env node
// 用假数据渲染 popup 并截图，便于快速看 UI（不会访问真实 Gemini）。
import { chromium } from '@playwright/test';
import path from 'node:path';

const extensionPath = path.resolve('dist');

const futureIso = (hoursFromNow) =>
  new Date(Date.now() + hoursFromNow * 3_600_000).toISOString();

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
                gxu: { windowRefreshesAt: futureIso(96) },
              },
              {
                poolType: 'GXU_FIVE_HOURLY',
                percentageUsed: 0,
                gxu: { windowRefreshesAt: futureIso(3) },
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
  viewport: { width: 328, height: 360 },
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
await popup.waitForFunction(() => {
  const percent = document.querySelector('#weekly-percent')?.textContent?.trim();
  const refreshBtn = document.querySelector('#refresh');
  return percent && percent !== '—' && !(refreshBtn instanceof HTMLButtonElement && refreshBtn.disabled);
});
await popup.locator('.popup').screenshot({ path: 'docs/popup-preview.png' });

console.log(
  '[screenshot] docs/popup-preview.png',
  await popup.locator('#tier').textContent(),
  await popup.locator('#weekly-percent').textContent(),
  await popup.locator('#five-percent').textContent(),
);

await context.close();
