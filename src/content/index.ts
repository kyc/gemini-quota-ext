import { REFRESH_MESSAGE, type RefreshAck } from '../shared/messages';
import {
  parseUsageResponse,
  USAGE_ENDPOINT,
  USAGE_FRESH_MS,
  USAGE_STATE_KEY,
  type UsageState,
} from '../shared/usage';

// content script 运行在页面隔离世界，但 fetch 用的是页面源：同源请求自动带 Cookie，
// 所以这里直接请求 Gemini 自己的 GraphQL 接口，不需要 background 代发。

const ERROR_ACK: RefreshAck = { kind: 'error' };
const OK_ACK: RefreshAck = { kind: 'ok' };

let inFlight: Promise<RefreshAck> | null = null;

async function resolveState(): Promise<UsageState> {
  const fetchedAt = Date.now();

  try {
    const response = await fetch(USAGE_ENDPOINT, {
      credentials: 'include',
      headers: { accept: 'application/json' },
    });

    if (response.status === 404) {
      // persisted query 的签名随前端构建轮换，失效时 Google 返回 404 错误页。
      return { kind: 'signature-expired', status: 404, fetchedAt };
    }
    if (!response.ok) {
      return { kind: 'error', message: `HTTP ${response.status}`, fetchedAt };
    }

    const result = parseUsageResponse(await response.text(), fetchedAt);
    if (result.kind === 'ok') return { kind: 'ok', snapshot: result.snapshot };
    if (result.kind === 'no-data') return { kind: 'no-data', fetchedAt };
    return { kind: 'error', message: result.message, fetchedAt };
  } catch (error) {
    return {
      kind: 'error',
      message: error instanceof Error ? error.message : String(error),
      fetchedAt,
    };
  }
}

/** 拉取一次并落盘；任何失败都收敛成 state，不向外抛。 */
async function fetchUsage(): Promise<RefreshAck> {
  const state = await resolveState();

  try {
    await chrome.storage.local.set({ [USAGE_STATE_KEY]: state });
  } catch {
    // 写失败不影响本次应答；popup 会继续显示上一次的快照。
  }

  return { kind: state.kind };
}

/** 页面自动触发时，若 60s 内已有成功快照就跳过请求，避免多标签页重复打接口。 */
async function fetchUsageIfStale(): Promise<RefreshAck> {
  try {
    const stored = await chrome.storage.local.get(USAGE_STATE_KEY);
    const state = stored[USAGE_STATE_KEY] as UsageState | undefined;
    if (state?.kind === 'ok' && Date.now() - state.snapshot.fetchedAt < USAGE_FRESH_MS) {
      return OK_ACK;
    }
  } catch {
    // 读失败就走正常拉取。
  }
  return fetchUsage();
}

function refresh(force: boolean): Promise<RefreshAck> {
  // 页面加载和 popup 手动刷新可能同时触发，合并成一次请求。
  if (!inFlight) {
    inFlight = (force ? fetchUsage() : fetchUsageIfStale()).finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

chrome.runtime.onMessage.addListener(
  (
    message: { type?: string } | undefined,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (ack: RefreshAck) => void,
  ): boolean => {
    if (message?.type !== REFRESH_MESSAGE.type) return false;

    // 显式刷新一定重新请求；失败也要应答，否则 background 分不清「没响应」和「响应了但失败」。
    void refresh(true).then(sendResponse, () => sendResponse(ERROR_ACK));
    return true;
  },
);

// 页面打开时自动拉一次；失败也已收敛为 state，不会产生 unhandled rejection。
void refresh(false);
