import { STORAGE_COUNT_KEY, STORAGE_LAST_PING_KEY, type PingReply } from '../shared/messages';

function must<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`popup 缺少元素: ${selector}`);
  return element;
}

const countEl = must<HTMLElement>('#count');
const lastEl = must<HTMLElement>('#last');
const hintEl = must<HTMLElement>('#hint');
const pingButton = must<HTMLButtonElement>('#ping');

function formatTime(timestamp: unknown): string {
  if (typeof timestamp !== 'number') return '—';
  return new Date(timestamp).toLocaleTimeString('zh-CN', { hour12: false });
}

async function render(): Promise<void> {
  const stored = await chrome.storage.local.get([STORAGE_COUNT_KEY, STORAGE_LAST_PING_KEY]);
  countEl.textContent = String(stored[STORAGE_COUNT_KEY] ?? 0);
  lastEl.textContent = formatTime(stored[STORAGE_LAST_PING_KEY]);
}

pingButton.addEventListener('click', () => {
  pingButton.disabled = true;
  chrome.runtime.sendMessage({ type: 'ping' }, (reply: PingReply | undefined) => {
    pingButton.disabled = false;

    if (chrome.runtime.lastError || !reply) {
      hintEl.textContent = chrome.runtime.lastError?.message ?? '没有收到后台响应';
      return;
    }

    countEl.textContent = String(reply.count);
    lastEl.textContent = formatTime(reply.at);
    hintEl.textContent = '已记录';
  });
});

void render();
