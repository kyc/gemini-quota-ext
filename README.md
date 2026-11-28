# gemini-quota-ext

Chrome Manifest V3 扩展：在 popup 中展示 Gemini 的用量限额（每周限额 + 当前 5 小时窗口），数据直接取自 Gemini 页面同源 GraphQL 接口。

![Popup 预览](docs/popup-preview.png)

## 安装与使用

### 方式一：下载 Release 安装（推荐）

1. 前往本仓库的 **Releases** 页面，下载最新版 `gemini-quota-ext-<version>.zip` 并解压。
2. 打开 `chrome://extensions`，启用右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择解压后的目录（包含 `manifest.json` 的一层）。

### 方式二：从源码构建

需要 Node.js >= 20 与 pnpm：

```bash
pnpm install
pnpm build
```

打开 `chrome://extensions` → 开发者模式 → 「加载已解压的扩展程序」→ 选择生成的 `dist/` 目录。

### 使用方式

1. 打开任意 `https://gemini.google.com` 页面（支持 `/u/1/` 等多账号路径），扩展会自动拉取一次用量；60 秒内新开标签页会复用缓存跳过重复请求。
2. 点击扩展图标查看当前限额：60 秒内直接复用本地缓存不重复请求；缓存过期或暂无有效数据时自动向已打开的 Gemini 标签页刷新一次。点击「刷新」可随时强制重拉，点击「打开用量页面」跳转至官方 `/usage` 页面。

## 常用命令

| 命令 | 作用 |
|---|---|
| `pnpm build` | 打包扩展到 `dist/` |
| `pnpm dev` | esbuild watch，并同步监听 `manifest.json`、popup 静态资源与 `icons/` |
| `pnpm typecheck` | TypeScript 类型检查（`tsc --noEmit`） |
| `pnpm test` | 运行解析/工具单元测试（`tests/usage.spec.ts`）与 Playwright 真实扩展端到端测试（`tests/extension.spec.ts`） |
| `pnpm package` | 校验 `package.json` 与 `manifest.json` 版本一致后，打包 `release/gemini-quota-ext-<version>.zip` |
| `pnpm screenshot` | 使用假数据渲染 popup 并生成 `docs/popup-preview.png` |
| `pnpm icons` | 重新生成占位图标到 `icons/` |

## 项目结构

```
manifest.json                 最小权限声明（storage + gemini.google.com host）
src/shared/usage.ts           接口地址拼装、类型定义、响应解析与百分比取整
src/shared/messages.ts        popup / background / content 消息协议
src/content/index.ts          同源拉取（15s 超时、60s 缓存、请求合并），落盘 chrome.storage
src/background/index.ts       按活动/非休眠优先级顺序转发刷新请求到 Gemini 标签页
src/popup/                    配额卡片、语义色阶、状态提示、重置倒计时与深浅色主题
scripts/                      构建、打包、截图、图标生成脚本
docs/gemini-usage-api.md      接口抓包与实测记录（签名、字段、失败模式与同站 RPC）
docs/popup-preview.png        popup 渲染预览图
tests/usage.spec.ts           解析器、浮点取整、多账号路径单元测试
tests/extension.spec.ts       Playwright 加载真实扩展的端到端回归测试
.github/workflows/            CI 回归与 Tag 自动发布 Release 流水线
```

## 行为约定

- **签名失效（404）**：单独识别为「接口签名已失效」，不显示 `0%`；若存在历史有效快照则保留原数值并在状态条提示失效时间。
- **错误与无数据区分**：非 JSON、非对象 JSON 或缺失 `getUsageInfo` 且含 GraphQL `errors` 归为「获取失败」；部分无关 upsell 字段报错但 `getUsageInfo` 完整时仍正常展示；响应正常但缺少 `getUsageInfo` 归为「无数据」，同样不显示 `0%`。
- **瞬时错误保留快照**：网络超时（15s）或 5xx 等瞬时失败不会清空已有的有效配额数据，会在状态条展示错误原因并标注上次成功时间。
- **多标签页与多账号**：手动刷新优先命中当前活动且未休眠的 Gemini 标签页，首个应答即止，避免重复请求私有接口与存储写入竞态；失败应答同样计入已响应，避免误报「页面还没准备好」；副账号路径（`/u/<n>/`）自动请求对应前缀接口。
- **数值与时间展示**：百分比按 Gemini 规则向上取整并消除浮点尾差，按占用比例区分正常（`<70%`）、预警（`70–89%`）与高危（`>=90%`）色阶；重置时间按本地时区渲染并附相对时间（区分「即将重置」与「已重置」），跨天快照更新时间附带日期。

## 权限与隐私说明

- 仅申请 `storage` 与 `https://gemini.google.com/*` host 权限；不申请 `tabs`、`scripting`、`webRequest`，也不直接读取 Cookie。
- 所有请求均在浏览器本地直接发往 `https://gemini.google.com`，不经过任何第三方服务器，不采集或上报任何遥测数据。
- 本项目与 Google 无关，依赖 Gemini 网页端未公开的内部 GraphQL 接口；若上游变更接口结构或轮换 `query_signature`，扩展可能暂时不可用。

## 故障排查

- **提示「接口签名已失效（HTTP 404）」**：Gemini 前端构建会轮换 persisted query 的 `query_signature`。可在登录态浏览器访问 `https://gemini.google.com/usage` 抓包获取新签名，按 [docs/gemini-usage-api.md](docs/gemini-usage-api.md) 中的控制台脚本复验后更新 [src/shared/usage.ts](src/shared/usage.ts)，或通过 Issue 模板反馈。
- **运行 `pnpm test` 失败**：系统 Chrome 已移除 `--load-extension`，必须使用 Playwright 自带 Chromium（首次执行 `npx playwright install chromium`）。

## 发版流程

1. 同步更新 `package.json`、`manifest.json` 版本号与 `CHANGELOG.md`。
2. 提交并推送到 `main`，确认 CI 全部通过。
3. 打标签并推送（如 `git tag v0.1.0 && git push origin v0.1.0`），GitHub Actions 将自动校验版本、跑测试并发布带 zip 附件的 Release。

## License

[MIT](LICENSE)
