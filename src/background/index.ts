import {
  AUTO_REFRESH_MESSAGE,
  REFRESH_MESSAGE,
  type RefreshAck,
  type RefreshReply,
  type RefreshRequest,
} from '../shared/messages';

// background 只做转发：用量接口要的是页面同源请求携带的 Cookie，
// 在 Service Worker 里跨站请求并不等价（SameSite 限制），所以抓取放在 content script。

function tabPriority(tab: chrome.tabs.Tab): number {
  let score = 0;
  if (tab.active) score += 2;
  if (!tab.discarded) score += 1;
  return score;
}

chrome.runtime.onMessage.addListener(
  (
    message: Partial<RefreshRequest> | undefined,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (reply: RefreshReply) => void,
  ): boolean => {
    if (message?.type !== REFRESH_MESSAGE.type) return false;
    const forwardMessage = message.force === false ? AUTO_REFRESH_MESSAGE : REFRESH_MESSAGE;

    void (async () => {
      try {
        const tabs = await chrome.tabs.query({ url: ['https://gemini.google.com/*'] });
        // 优先命中当前激活且未休眠的标签页，只要有一个标签页应答就停止，
        // 避免多标签页并发重复打私有接口及 storage 写入竞态。
        const ordered = [...tabs].sort((a, b) => tabPriority(b) - tabPriority(a));

        for (const tab of ordered) {
          if (tab.id === undefined) continue;
          try {
            // content script 对成功/失败都会应答；没有应答才是「页面没准备好」。
            const ack = (await chrome.tabs.sendMessage(tab.id, forwardMessage)) as
              | RefreshAck
              | undefined;
            if (ack) {
              sendResponse({ refreshed: 1, tabs: tabs.length, kind: ack.kind });
              return;
            }
          } catch {
            // 当前标签页未注入或已关闭，继续尝试下一个。
          }
        }

        sendResponse({ refreshed: 0, tabs: tabs.length });
      } catch (error) {
        console.warn('[gemini-quota] 刷新转发失败:', error);
        sendResponse({ refreshed: 0, tabs: 0 });
      }
    })();

    return true;
  },
);
