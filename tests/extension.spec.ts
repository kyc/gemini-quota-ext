import {
  chromium,
  test as base,
  expect,
  type BrowserContext,
  type Page,
  type Route,
} from '@playwright/test';
import path from 'node:path';

// Chrome / Edge 新版移除了 --load-extension 侧载开关，必须用 Playwright 自带的
// Chromium（Chrome for Testing，channel: 'chromium'），不能用系统 Chrome。
// Playwright 以配置文件所在目录为 cwd 运行。
const extensionPath = path.resolve(process.cwd(), 'dist');

const FAKE_PAGE = '<!doctype html><html lang="zh-CN"><body><h1>fake gemini</h1></body></html>';

const futureIso = (hoursFromNow: number): string =>
  new Date(Date.now() + hoursFromNow * 3_600_000).toISOString();

function usagePayload(weeklyUsed: number): unknown {
  return [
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
                  percentageUsed: weeklyUsed,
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
}

const USAGE_WITHOUT_INFO = [{ data: { viewer: { rpcs: {} } } }];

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

const isUsageRequest = (url: URL): boolean => url.pathname.endsWith('/executeQuery');

type UsageResponder = (route: Route, call: number) => Promise<void>;

/** 打开一个被路由拦截的假 Gemini 页面，content script 会照常注入并请求用量接口。 */
async function openFakeGemini(
  page: Page,
  respond: UsageResponder,
  pathname = '/app',
): Promise<void> {
  let calls = 0;
  const targetUrl = `https://gemini.google.com${pathname}`;

  await page.route(targetUrl, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: FAKE_PAGE }),
  );
  await page.route(isUsageRequest, async (route) => {
    calls += 1;
    await respond(route, calls);
  });

  await page.goto(targetUrl);
}

async function openPopup(context: BrowserContext, extensionId: string): Promise<Page> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  return popup;
}

const fulfillJson = (route: Route, payload: unknown) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
  });

test('扩展加载并注册 service worker', async ({ extensionId }) => {
  expect(extensionId).toMatch(/^[a-p]{32}$/);
});

test('popup 显示真实配额（每周 1%、5 小时 0%）', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await openFakeGemini(page, (route) => fulfillJson(route, usagePayload(0.0085)));

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#tier')).toHaveText('免费版');
  await expect(popup.locator('#weekly-percent')).toHaveText('1%');
  await expect(popup.locator('#five-percent')).toHaveText('0%');
  await expect(popup.locator('#weekly-bar')).toHaveAttribute('aria-valuenow', '1');
});

test('接口签名失效时给出明确提示，而不是显示 0%', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await openFakeGemini(page, (route) =>
    route.fulfill({
      status: 404,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><title>Error 404</title>',
    }),
  );

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#status')).toContainText('接口签名已失效');
  await expect(popup.locator('#weekly-percent')).toHaveText('—');
});

test('响应缺少 getUsageInfo 时按“无数据”处理，不显示 0%', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await openFakeGemini(page, (route) => fulfillJson(route, USAGE_WITHOUT_INFO));

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#status')).toContainText('没有返回用量数据');
  await expect(popup.locator('#weekly-percent')).toHaveText('—');
});

test('200 但返回 HTML 错误页时归为错误，而不是“无数据”', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await openFakeGemini(page, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><title>Sign in</title>',
    }),
  );

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#status')).toContainText('响应不是 JSON');
  await expect(popup.locator('#status')).toContainText('获取失败');
});

test('点击刷新会重新拉取并更新数值，且提示刷新了几个标签页', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openFakeGemini(page, (route, call) =>
    fulfillJson(route, usagePayload(call === 1 ? 0.0085 : 0.5)),
  );

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#weekly-percent')).toHaveText('1%');

  await popup.click('#refresh');
  await expect(popup.locator('#weekly-percent')).toHaveText('50%');
  await expect(popup.locator('#hint')).toHaveText('已刷新 1 个标签页。');
});

test('刷新失败（404）时仍算作“已响应”，不误报“页面没准备好”', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openFakeGemini(page, (route) =>
    route.fulfill({
      status: 404,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><title>Error 404</title>',
    }),
  );

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#status')).toContainText('接口签名已失效');

  await popup.click('#refresh');
  await expect(popup.locator('#hint')).toHaveText('已刷新 1 个标签页。');
  await expect(popup.locator('#status')).toContainText('接口签名已失效');
  await expect(popup.locator('#hint')).not.toContainText('还没准备好');
});

test('60 秒内重复打开的标签页跳过接口请求', async ({ context, extensionId }) => {
  const calls = { count: 0 };

  const first = await context.newPage();
  await openFakeGemini(first, (route) => {
    calls.count += 1;
    return fulfillJson(route, usagePayload(0.0085));
  });

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#weekly-percent')).toHaveText('1%');
  expect(calls.count).toBe(1);

  const second = await context.newPage();
  await openFakeGemini(second, (route) => {
    calls.count += 1;
    return fulfillJson(route, usagePayload(0.5));
  });

  // 关闭第一个标签页后再手动刷新：若 second 的 content script 已注入且自动加载跳过了请求，
  // 手动刷新前 calls 应仍为 1，刷新后由 second 应答使 calls 变为 2 并更新为 50%。
  await first.close();
  expect(calls.count).toBe(1);

  await popup.click('#refresh');
  await expect(popup.locator('#weekly-percent')).toHaveText('50%');
  expect(calls.count).toBe(2);
});

test('没有打开 Gemini 标签页时点击刷新给出明确提示', async ({ context, extensionId }) => {
  const popup = await openPopup(context, extensionId);
  await popup.click('#refresh');
  await expect(popup.locator('#hint')).toContainText('没有打开的 Gemini 标签页');
});

test('多个 Gemini 标签页打开时手动刷新只发一次接口请求', async ({ context, extensionId }) => {
  let totalCalls = 0;

  const first = await context.newPage();
  await openFakeGemini(first, (route) => {
    totalCalls += 1;
    return fulfillJson(route, usagePayload(0.0085));
  });

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#weekly-percent')).toHaveText('1%');
  expect(totalCalls).toBe(1);

  const second = await context.newPage();
  await openFakeGemini(second, (route) => {
    totalCalls += 1;
    return fulfillJson(route, usagePayload(0.25));
  });

  await popup.click('#refresh');
  await expect(popup.locator('#hint')).toHaveText('已刷新 1 个标签页。');
  expect(totalCalls).toBe(2);
});

test('已有有效快照后遇到瞬时 500 错误，保留上次数值并显示错误状态', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openFakeGemini(page, (route, call) => {
    if (call === 1) return fulfillJson(route, usagePayload(0.14));
    return route.fulfill({ status: 500, contentType: 'text/plain', body: 'Internal Error' });
  });

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#weekly-percent')).toHaveText('14%');

  await popup.click('#refresh');
  await expect(popup.locator('#status')).toContainText('HTTP 500');
  await expect(popup.locator('#weekly-percent')).toHaveText('14%');
});

test('副账号路径 /u/1/app 请求对应的 /u/1/ 接口前缀', async ({ context, extensionId }) => {
  let requestedPath = '';
  const page = await context.newPage();
  await openFakeGemini(
    page,
    (route) => {
      requestedPath = new URL(route.request().url()).pathname;
      return fulfillJson(route, usagePayload(0.28));
    },
    '/u/1/app',
  );

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#weekly-percent')).toHaveText('28%');
  expect(requestedPath.startsWith('/u/1/_/BardChatUi/')).toBe(true);
});
