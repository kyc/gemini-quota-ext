# gemini-quota-ext

Chrome Manifest V3 扩展：popup 展示 Gemini 用量限额（每周 + 5 小时窗口）。
数据来自 Gemini 页面自己的 GraphQL 接口，接口实测记录见 `docs/gemini-usage-api.md`。

## 常用命令

- `pnpm build` — 生成 `dist/`（manifest、background.js、content.js、popup.html/js/css、icons/）
- `pnpm dev` — esbuild watch；同步监听静态资源，改完去 `chrome://extensions` 点刷新
- `pnpm typecheck` — `tsc --noEmit`
- `pnpm test` — 运行单元测试（`tests/usage.spec.ts`）与 Playwright 真实扩展端到端测试（`tests/extension.spec.ts`）
- `pnpm package` — 校验 `package.json` 与 `manifest.json` 版本一致后打 `release/*.zip`
- `pnpm screenshot` — 假数据渲染 popup 截图至 `docs/popup-preview.png`

## 数据流

1. content script 在 `gemini.google.com` 上按当前路径调用 `usageEndpointForPath(location.pathname)`（兼容 `/u/<n>/` 多账号），带 15s 超时同源 `fetch`，自动携带页面 Cookie。
2. 解析结果经时间戳防乱序校验后写入 `chrome.storage.local` 的 `usageState`（`ok` / `signature-expired` / `no-data` / `error`）；瞬时错误与签名失效时继承 `lastSnapshot`。
3. popup 打开时先读 storage 渲染缓存并监听 `storage.onChanged` 实时更新；若有效快照仍在 60 秒内则直接复用，否则发送自动刷新（`force: false`）。
4. popup 自动刷新（`force: false`）或手动点击「刷新」（默认 `force: true`）→ background 查询 Gemini 标签页并按活动/非休眠优先级排序 → 顺序转发给 content script，首个应答即止 → 重新拉取并落盘。

## 必须遵守

- **不要用 background 跨站 fetch**：接口依赖页面同源 Cookie（SameSite），Service Worker 里不等价。
- **404 必须单列**：`query_signature` 是 persisted query 哈希，会随 Gemini 前端构建轮换；失效返回 404 而不是 JSON error。
- **非 JSON / 非对象 JSON / 缺失数据且含 `errors` → `error`**：Google 返回登录页或错误页时是 200 + HTML，不能归成「无数据」；但若 `getUsageInfo` 已完整返回，无关 upsell 字段的部分 GraphQL `errors` 不应丢弃有效数据。
- **200 但无 `getUsageInfo` ≠ 0%**：账号不可见/未登录时响应正常但缺该字段，必须显示「无数据」。
- **刷新计数按「应答」而不是「成功」**：content script 失败也要回 ack，否则 popup 会把签名失效误报成「页面还没准备好」。
- **手动刷新不得被缓存检查吞并**：仅在真正发起网络请求（`runFetch`）时复用 `inFlight`，避免 `refresh(true)` 复用 `refresh(false)` 的 60s 缓存跳过逻辑；请求必须带超时，防止 `inFlight` 永久锁死。
- **variables 不能省**：那串 upsell 变量是用量数据的开关，删掉任何一个都不会返回 `getUsageInfo`（实测）。
- 百分比按 Gemini 规则向上取整并通过 `toDisplayPercent` 消除浮点乘法尾差；时间戳是 UTC，按本地时区渲染。
- manifest 权限保持最小：只有 `storage` + `https://gemini.google.com/*`；不读 Cookie、不申请 `tabs`。

## 验证扩展

1. **浏览器交互调试**：执行 `pnpm build` 后在 `chrome://extensions` 加载 `dist/`，改完代码重新构建并在扩展管理页点击刷新，通过 Service Worker 检查视图与页面 DevTools 核对日志。
2. **回归**：`pnpm test`。用 Playwright 自带 Chromium（`playwright install chromium`），
   系统 Chrome 已移除 `--load-extension`，不能用来跑测试。
3. **真实接口**：`docs/gemini-usage-api.md` 里有可直接粘贴到控制台的验证脚本。

## 约定

- content script 只注入 `https://gemini.google.com/*`，不扩大 `matches`。
- service worker 不持有状态（空闲约 30s 挂起），状态一律放 `chrome.storage`。
- 异步消息处理必须同步 `return true`，否则 `sendResponse` 会丢；异步体需捕获异常保证 `sendResponse` 必达。
- 不改 `dist/`（构建产物，不入库）；新消息类型先改 `src/shared/messages.ts`；发版同步修改 `package.json` 与 `manifest.json` 版本号。
