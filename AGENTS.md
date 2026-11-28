# gemini-quota-ext

Chrome Manifest V3 扩展：popup 展示 Gemini 用量限额（每周 + 5 小时窗口）。
数据来自 Gemini 页面自己的 GraphQL 接口，接口实测记录见 `docs/gemini-usage-api.md`。

## 常用命令

- `pnpm build` — 生成 `dist/`（manifest、background.js、content.js、popup.html/js/css、icons/）
- `pnpm dev` — esbuild watch；改完去 `chrome://extensions` 点刷新
- `pnpm typecheck`
- `pnpm test` — Playwright 加载真实扩展，路由伪造接口跑端到端
- `pnpm package` — 打 `release/*.zip`
- `pnpm screenshot` — 假数据渲染 popup 截图

## 数据流

1. content script 在 `gemini.google.com` 上同源 `fetch(USAGE_ENDPOINT)`，自动带页面 Cookie。
2. 解析结果写入 `chrome.storage.local` 的 `usageState`（`ok` / `signature-expired` / `no-data` / `error`）。
3. popup 读 storage 渲染，并监听 `storage.onChanged` 实时更新。
4. popup 的「刷新」→ background 查询所有 Gemini 标签页 → 转发给 content script → 重新拉取。

## 必须遵守

- **不要用 background 跨站 fetch**：接口依赖页面同源 Cookie（SameSite），Service Worker 里不等价。
- **404 必须单列**：`query_signature` 是 persisted query 哈希，会随 Gemini 前端构建轮换；失效返回 404 而不是 JSON error。
- **非 JSON / 含 `errors` → `error`**：Google 返回登录页或错误页时是 200 + HTML，不能归成「无数据」。
- **200 但无 `getUsageInfo` ≠ 0%**：账号不可见/未登录时响应正常但缺该字段，必须显示「无数据」。
- **刷新计数按「应答」而不是「成功」**：content script 失败也要回 ack，否则 popup 会把签名失效误报成「页面还没准备好」。
- **variables 不能省**：那串 upsell 变量是用量数据的开关，删掉任何一个都不会返回 `getUsageInfo`（实测）。
- 百分比按 Gemini 的方式向上取整（`Math.ceil`）；时间戳是 UTC，按本地时区渲染。
- manifest 权限保持最小：只有 `storage` + `https://gemini.google.com/*`；不读 Cookie、不申请 `tabs`。

## 验证扩展

1. **DSH 内交互调试**：`mcp__chrome__install_extension("<项目绝对路径>/dist")` 拿扩展 id；
   改代码后 `pnpm build` → `mcp__chrome__reload_extension(<id>)` → `mcp__chrome__list_console_messages`。
2. **回归**：`pnpm test`。用 Playwright 自带 Chromium（`playwright install chromium`），
   系统 Chrome 已移除 `--load-extension`，不能用来跑测试。
3. **真实接口**：`docs/gemini-usage-api.md` 里有可直接粘贴到控制台的验证脚本。

## 约定

- content script 只注入 `https://gemini.google.com/*`，不扩大 `matches`。
- service worker 不持有状态（空闲约 30s 挂起），状态一律放 `chrome.storage`。
- 异步消息处理必须同步 `return true`，否则 `sendResponse` 会丢。
- 不改 `dist/`（构建产物，不入库）；新消息类型先改 `src/shared/messages.ts`。
