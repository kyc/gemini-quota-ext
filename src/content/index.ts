// content script 运行在页面隔离世界，只能用 DOM / chrome.runtime，不要 import 页面代码。
// 打包成 IIFE：Chrome 的 content script 不支持 ESM import。

document.documentElement.dataset.geminiQuota = 'ready';
console.info('[gemini-quota] content script ready:', location.href);

// TODO: 接入真正的配额读取逻辑（DOM 解析或页面接口），通过 chrome.runtime.sendMessage
// 上报给 background 持久化；解析失败时不要抛错中断整段脚本。
