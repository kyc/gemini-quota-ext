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

/** 将本地缓存快照的 fetchedAt 调整为已过期，模拟超过 60 秒后再打开 popup。 */
async function expireStoredSnapshot(popup: Page, ageMs = 65_000): Promise<void> {
  await popup.evaluate(async (age) => {
    const stored = await chrome.storage.local.get('usageState');
    const state = stored.usageState as
      | { kind: 'ok'; snapshot: { fetchedAt: number } }
      | undefined;
    if (state?.kind !== 'ok') throw new Error('expected ok usageState in storage');
    await chrome.storage.local.set({
      usageState: {
        ...state,
        snapshot: { ...state.snapshot, fetchedAt: Date.now() - age },
      },
    });
  }, ageMs);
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

test('打开 popup 在 60 秒内复用缓存不请求接口，超过 60 秒自动刷新', async ({
  context,
  extensionId,
}) => {
  let weeklyUsed = 0.0085;
  let calls = 0;
  const page = await context.newPage();
  await openFakeGemini(page, (route) => {
    calls += 1;
    return fulfillJson(route, usagePayload(weeklyUsed));
  });

  const firstPopup = await openPopup(context, extensionId);
  await expect(firstPopup.locator('#weekly-percent')).toHaveText('1%');
  await expect(firstPopup.locator('#refresh')).toBeEnabled();
  expect(calls).toBe(1);

  // 60 秒内再次打开 popup：复用本地缓存，不发接口请求。
  weeklyUsed = 0.42;
  const cachedPopup = await openPopup(context, extensionId);
  await expect(cachedPopup.locator('#weekly-percent')).toHaveText('1%');
  await expect(cachedPopup.locator('#refresh')).toBeEnabled();
  expect(calls).toBe(1);
  await cachedPopup.close();

  // 缓存超过 60 秒后再打开 popup：自动刷新并展示最新配额。
  await expireStoredSnapshot(firstPopup);
  await firstPopup.close();

  const refreshedPopup = await openPopup(context, extensionId);
  await expect(refreshedPopup.locator('#weekly-percent')).toHaveText('42%');
  await expect(refreshedPopup.locator('#refresh')).toBeEnabled();
  await expect(refreshedPopup.locator('#hint')).toHaveText('');
  expect(calls).toBe(2);
});

test('点击刷新会重新拉取并更新数值，且提示刷新了几个标签页', async ({
  context,
  extensionId,
}) => {
  let weeklyUsed = 0.0085;
  const page = await context.newPage();
  await openFakeGemini(page, (route) => fulfillJson(route, usagePayload(weeklyUsed)));

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#weekly-percent')).toHaveText('1%');
  await expect(popup.locator('#refresh')).toBeEnabled();

  weeklyUsed = 0.5;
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
  await expect(popup.locator('#refresh')).toBeEnabled();
  const callsAfterOpen = calls.count;

  const second = await context.newPage();
  await openFakeGemini(second, (route) => {
    calls.count += 1;
    return fulfillJson(route, usagePayload(0.5));
  });

  // 关闭第一个标签页后再手动刷新：若 second 的 content script 已注入且自动加载跳过了请求，
  // 手动刷新前 calls 应保持不变，刷新后由 second 应答使 calls +1 并更新为 50%。
  await first.close();
  expect(calls.count).toBe(callsAfterOpen);

  await popup.click('#refresh');
  await expect(popup.locator('#weekly-percent')).toHaveText('50%');
  expect(calls.count).toBe(callsAfterOpen + 1);
});

test('没有打开 Gemini 标签页时点击刷新给出明确提示', async ({ context, extensionId }) => {
  const popup = await openPopup(context, extensionId);
  await popup.click('#refresh');
  await expect(popup.locator('#hint')).toContainText('没有打开的 Gemini 标签页');
});

test('没有打开 Gemini 标签页但已有缓存时：60 秒内静默复用，过期后保留缓存并提示', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openFakeGemini(page, (route) => fulfillJson(route, usagePayload(0.0085)));

  const firstPopup = await openPopup(context, extensionId);
  await expect(firstPopup.locator('#weekly-percent')).toHaveText('1%');
  await expect(firstPopup.locator('#refresh')).toBeEnabled();
  await page.close();

  // 60 秒内直接复用缓存，不弹出无标签页提示。
  const freshPopup = await openPopup(context, extensionId);
  await expect(freshPopup.locator('#weekly-percent')).toHaveText('1%');
  await expect(freshPopup.locator('#hint')).toHaveText('');
  await freshPopup.close();

  // 超过 60 秒后尝试自动刷新，无 Gemini 标签页时保留缓存并给出提示。
  await expireStoredSnapshot(firstPopup);
  await firstPopup.close();

  const stalePopup = await openPopup(context, extensionId);
  await expect(stalePopup.locator('#weekly-percent')).toHaveText('1%');
  await expect(stalePopup.locator('#hint')).toContainText('未打开 Gemini 标签页');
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
  await expect(popup.locator('#refresh')).toBeEnabled();
  const callsBeforeManual = totalCalls;

  const second = await context.newPage();
  await openFakeGemini(second, (route) => {
    totalCalls += 1;
    return fulfillJson(route, usagePayload(0.25));
  });

  await popup.click('#refresh');
  await expect(popup.locator('#hint')).toHaveText('已刷新 1 个标签页。');
  expect(totalCalls).toBe(callsBeforeManual + 1);
});

test('已有有效快照后遇到瞬时 500 错误，保留上次数值并显示错误状态', async ({
  context,
  extensionId,
}) => {
  let failNext = false;
  const page = await context.newPage();
  await openFakeGemini(page, (route) => {
    if (!failNext) return fulfillJson(route, usagePayload(0.14));
    return route.fulfill({ status: 500, contentType: 'text/plain', body: 'Internal Error' });
  });

  const popup = await openPopup(context, extensionId);
  await expect(popup.locator('#weekly-percent')).toHaveText('14%');
  await expect(popup.locator('#refresh')).toBeEnabled();

  failNext = true;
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
