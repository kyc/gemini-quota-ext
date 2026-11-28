import path from 'node:path';

import { chromium, test as base, expect, type BrowserContext } from '@playwright/test';

// Chrome / Edge 新版移除了 --load-extension 侧载开关，必须用 Playwright 自带的
// Chromium（Chrome for Testing，channel: 'chromium'），不能用系统 Chrome。
// Playwright 以配置文件所在目录为 cwd 运行。
const extensionPath = path.resolve(process.cwd(), 'dist');

export const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
      ],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) serviceWorker = await context.waitForEvent('serviceworker');
    await use(new URL(serviceWorker.url()).host);
  },
});

export { expect };

test('扩展加载并注册 service worker', async ({ extensionId }) => {
  expect(extensionId).toMatch(/^[a-p]{32}$/);
});

test('popup 读取计数，并能通过消息让 background 自增', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);

  await expect(page.locator('#count')).toHaveText('0');
  await page.click('#ping');
  await expect(page.locator('#count')).toHaveText('1');
  await expect(page.locator('#hint')).toHaveText('已记录');
});

test('content script 注入 gemini 页面', async ({ context }) => {
  const page = await context.newPage();
  // 用路由拦截离线伪造页面：URL 仍匹配 manifest 的 matches，content script 会注入。
  await page.route('https://gemini.google.com/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><h1>fake gemini</h1></body></html>',
    }),
  );

  await page.goto('https://gemini.google.com/app');
  await expect(page.locator('html')).toHaveAttribute('data-gemini-quota', 'ready');
});
