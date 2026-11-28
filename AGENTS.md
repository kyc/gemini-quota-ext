# gemini-quota-ext

Chrome Manifest V3 扩展。构建产物 `dist/` 直接作为「已解压的扩展程序」使用。

## 常用命令

- `pnpm install`
- `pnpm build` — 生成 `dist/`（manifest、background.js、content.js、popup.html/js/css、icons/）
- `pnpm dev` — esbuild watch；改完去 `chrome://extensions` 点刷新
- `pnpm typecheck`
- `pnpm test` — Playwright 加载 `dist/`，跑 popup 与 content script 断言
- `pnpm icons` — 重新生成占位图标

## 验证扩展

1. **DSH 内交互调试**：`mcp__chrome__install_extension("<项目绝对路径>/dist")` 拿扩展 id；
   改代码后 `pnpm build` → `mcp__chrome__reload_extension(<id>)` → `mcp__chrome__list_console_messages`
   （能拿到 content script 的日志）。首次使用前确认 profile 里 MCP 行已生效。
2. **回归**：`pnpm test`。必须用 Playwright 自带 Chromium（`playwright install chromium`）——
   新版 Chrome 已移除 `--load-extension` 侧载开关，系统 Chrome 会静默不加载扩展。

## 约定

- manifest 权限最小化：新增 `permissions` / `host_permissions` 必须在提交说明里给理由。
- content script 只注入 `https://gemini.google.com/*`，不扩大 `matches`。
- service worker 不长期持有状态（MV3 空闲约 30s 挂起），状态放 `chrome.storage`。
- 异步消息处理必须同步 `return true` 保持通道，否则 `sendResponse` 会丢。
- 不改 `dist/`（构建产物，不入库）。
- 新增消息类型先改 `src/shared/messages.ts`，两端共用同一份类型。
