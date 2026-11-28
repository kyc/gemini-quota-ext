import {
  readCount,
  STORAGE_COUNT_KEY,
  STORAGE_LAST_PING_KEY,
  type PingReply,
  type Request,
} from '../shared/messages';

// MV3 service worker 会被随时挂起，任何状态都放 chrome.storage，不要放模块级变量。

chrome.runtime.onInstalled.addListener(() => {
  void (async () => {
    const stored = await chrome.storage.local.get(STORAGE_COUNT_KEY);
    if (typeof stored[STORAGE_COUNT_KEY] !== 'number') {
      await chrome.storage.local.set({ [STORAGE_COUNT_KEY]: 0 });
    }
  })();
});

chrome.runtime.onMessage.addListener(
  (
    message: Request,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (reply: PingReply) => void,
  ): boolean => {
    if (message?.type !== 'ping') return false;

    void (async () => {
      const count = (await readCount()) + 1;
      const at = Date.now();
      await chrome.storage.local.set({
        [STORAGE_COUNT_KEY]: count,
        [STORAGE_LAST_PING_KEY]: at,
      });
      sendResponse({ count, at });
    })();

    // 必须同步返回 true，否则异步 sendResponse 会因为通道关闭而丢失。
    return true;
  },
);
