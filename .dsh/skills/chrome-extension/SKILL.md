---
name: chrome-extension
description: Chrome MV3 扩展的开发与验证约定：manifest 权限最小化、service worker 生命周期、content script 注入范围、install/reload 验证流程。
whenToUse: 改动 manifest.json、content script、service worker、popup，或在 Chrome 里验证扩展行为时
---

# Chrome MV3 扩展规矩

## 构建结构

- `manifest.json` 输出到 `dist/` 根；`background.service_worker` 用 `"type": "module"`。
- content script 必须是 IIFE：Chrome 不支持在 content script 里用 ESM `import`。
- popup 是普通 HTML + 打包后的 IIFE；不要依赖未打包的 ESM 路径。

## 必须

- 权限最小化：能不申请 host permission 就不申请；新增权限要能说清为什么。
- service worker 无状态：消息处理里现读 `chrome.storage`，不要用模块级变量缓存状态。
- 异步消息处理函数同步 `return true`，否则 `sendResponse` 因通道关闭静默丢失。
- content script 解析失败要 `try/catch`，一段脚本抛错不影响后续逻辑。
- 改动 `permissions` / `host_permissions` 后扩展会被禁用，需要重新在
  `chrome://extensions` 确认，重载不一定够。

## 验证

- 交互调试：`mcp__chrome__install_extension(<abs>/dist)` → `list_extensions` 拿 id →
  改完 `reload_extension(<id>)` → `list_console_messages` 看 content script 日志。
- 回归：`pnpm test`（Playwright + 自带 Chromium）。
- content script 可离线测：用 `page.route('https://gemini.google.com/**', fulfill)` 伪造页面，
  再断言 `document.documentElement.dataset.geminiQuota === 'ready'`。

## 常见坑

- `chrome.runtime.lastError` 不读会被静默忽略，回调里必须先判。
- MV3 service worker 空闲约 30 秒挂起；Playwright 的 Worker 句柄透明续用，但别缓存 evaluate 结果当状态。
- 扩展 id 由加载路径决定（未签名的 unpacked 扩展），不要写死，从 service worker URL 里取。
