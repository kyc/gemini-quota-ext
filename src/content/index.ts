import { REFRESH_MESSAGE, type RefreshAck, type RefreshRequest } from '../shared/messages';
import {
  isFreshUsageState,
  parseUsageResponse,
  USAGE_STATE_KEY,
  usageEndpointForPath,
  type UsageSnapshot,
  type UsageState,
} from '../shared/usage';

// content script 运行在页面隔离世界，但 fetch 用的是页面源：同源请求自动带 Cookie，
// 所以这里直接请求 Gemini 自己的 GraphQL 接口，不需要 background 代发。

const ERROR_ACK: RefreshAck = { kind: 'error' };
const OK_ACK: RefreshAck = { kind: 'ok' };
const FETCH_TIMEOUT_MS = 15_000;

let inFlight: Promise<RefreshAck> | null = null;

function stateFetchedAt(state: UsageState): number {
  return state.kind === 'ok' ? state.snapshot.fetchedAt : state.fetchedAt;
}

function previousSnapshotOf(state: UsageState | undefined): UsageSnapshot | undefined {
  if (!state) return undefined;
  if (state.kind === 'ok') return state.snapshot;
  if (state.kind === 'error' || state.kind === 'signature-expired') return state.lastSnapshot;
  return undefined;
}

async function resolveState(): Promise<UsageState> {
  const fetchedAt = Date.now();

  try {
    const response = await fetch(usageEndpointForPath(window.location.pathname), {
      credentials: 'include',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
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
    const message =
      error instanceof DOMException && error.name === 'TimeoutError'
        ? '请求超时'
        : error instanceof Error
          ? error.message
          : String(error);
    return { kind: 'error', message, fetchedAt };
  }
}

/** 拉取一次并落盘；任何失败都收敛成 state，不向外抛。 */
async function fetchUsage(): Promise<RefreshAck> {
  const state = await resolveState();

  try {
    const stored = await chrome.storage.local.get(USAGE_STATE_KEY);
    const prev = stored[USAGE_STATE_KEY] as UsageState | undefined;

    // 避免较慢的旧请求覆盖其他标签页刚写入的新状态。
    if (prev && stateFetchedAt(prev) > stateFetchedAt(state)) {
      return { kind: prev.kind };
    }

    const nextState: UsageState =
      state.kind === 'error' || state.kind === 'signature-expired'
        ? { ...state, lastSnapshot: previousSnapshotOf(prev) }
        : state;

    await chrome.storage.local.set({ [USAGE_STATE_KEY]: nextState });
  } catch (error) {
    // 写失败不影响本次应答；popup 会继续显示上一次的快照。
    console.warn('[gemini-quota] storage 写入失败:', error);
  }

  return { kind: state.kind };
}

function runFetch(): Promise<RefreshAck> {
  if (!inFlight) {
    inFlight = fetchUsage().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

/**
 * 发起刷新。
 * - 仅在真正进入网络请求时合并 inFlight，避免手动 force 刷新被自动刷新的缓存检查吞并。
 */
async function refresh(force: boolean): Promise<RefreshAck> {
  if (!force) {
    if (inFlight) return inFlight;

    try {
      const stored = await chrome.storage.local.get(USAGE_STATE_KEY);
      const state = stored[USAGE_STATE_KEY] as UsageState | undefined;
      if (isFreshUsageState(state)) {
        return OK_ACK;
      }
    } catch {
      // 读失败就走正常拉取。
    }
  }

  return runFetch();
}

chrome.runtime.onMessage.addListener(
  (
    message: Partial<RefreshRequest> | undefined,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (ack: RefreshAck) => void,
  ): boolean => {
    if (message?.type !== REFRESH_MESSAGE.type) return false;

    // 手动刷新（force !== false）绕过缓存检查；自动刷新允许复用 60s 缓存与 inFlight。
    // 失败也要应答，否则 background 分不清「没响应」和「响应了但失败」。
    const force = message.force !== false;
    void refresh(force).then(sendResponse, () => sendResponse(ERROR_ACK));
    return true;
  },
);

// 页面打开时自动拉一次；失败也已收敛为 state，不会产生 unhandled rejection。
void refresh(false);
