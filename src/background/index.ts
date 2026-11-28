import { REFRESH_MESSAGE, type RefreshAck, type RefreshReply } from '../shared/messages';

// background 只做转发：用量接口要的是页面同源请求携带的 Cookie，
// 在 Service Worker 里跨站请求并不等价（SameSite 限制），所以抓取放在 content script。

chrome.runtime.onMessage.addListener(
  (
    message: { type?: string } | undefined,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (reply: RefreshReply) => void,
  ): boolean => {
    if (message?.type !== REFRESH_MESSAGE.type) return false;

    void (async () => {
      const tabs = await chrome.tabs.query({ url: ['https://gemini.google.com/*'] });

      const replies = await Promise.all(
        tabs.map(async (tab): Promise<RefreshAck | null> => {
          if (tab.id === undefined) return null;
          try {
            // content script 对成功/失败都会应答；没有应答才是「页面没准备好」。
            return ((await chrome.tabs.sendMessage(tab.id, REFRESH_MESSAGE)) as
              | RefreshAck
              | undefined) ?? null;
          } catch {
            return null;
          }
        }),
      );

      sendResponse({
        refreshed: replies.filter((reply) => reply !== null).length,
        tabs: tabs.length,
      });
    })();

    return true;
  },
);
