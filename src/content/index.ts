import { REFRESH_MESSAGE } from '../shared/messages';
import {
  parseUsageResponse,
  USAGE_ENDPOINT,
  USAGE_STATE_KEY,
  type UsageSnapshot,
  type UsageState,
} from '../shared/usage';

// content script 运行在页面隔离世界，但 fetch 用的是页面源：同源请求自动带 Cookie，
// 所以这里直接请求 Gemini 自己的 GraphQL 接口，不需要 background 代发。

let inFlight: Promise<UsageSnapshot | null> | null = null;

async function fetchUsage(): Promise<UsageSnapshot | null> {
  const fetchedAt = Date.now();
  let state: UsageState;

  try {
    const response = await fetch(USAGE_ENDPOINT, {
      credentials: 'include',
      headers: { accept: 'application/json' },
    });

    if (response.status === 404) {
      // persisted query 的签名随前端构建轮换，失效时 Google 返回 404 错误页。
      state = { kind: 'signature-expired', status: 404, fetchedAt };
    } else if (!response.ok) {
      state = { kind: 'error', message: `HTTP ${response.status}`, fetchedAt };
    } else {
      const snapshot = parseUsageResponse(await response.text(), fetchedAt);
      state = snapshot ? { kind: 'ok', snapshot } : { kind: 'no-data', fetchedAt };
    }
  } catch (error) {
    state = {
      kind: 'error',
      message: error instanceof Error ? error.message : String(error),
      fetchedAt,
    };
  }

  await chrome.storage.local.set({ [USAGE_STATE_KEY]: state });
  return state.kind === 'ok' ? state.snapshot : null;
}

function refresh(): Promise<UsageSnapshot | null> {
  // 页面加载和 popup 手动刷新可能同时触发，合并成一次请求。
  if (!inFlight) {
    inFlight = fetchUsage().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

chrome.runtime.onMessage.addListener(
  (
    message: { type?: string } | undefined,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (snapshot: UsageSnapshot | null) => void,
  ): boolean => {
    if (message?.type !== REFRESH_MESSAGE.type) return false;
    void refresh().then(sendResponse);
    return true;
  },
);

void refresh();
