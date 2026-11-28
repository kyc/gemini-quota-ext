# gemini-quota-ext

Chrome Manifest V3 扩展：在 popup 里看 Gemini 的用量限额（每周限额 + 当前 5 小时窗口），
数据直接取自 Gemini 页面自己的用量接口。

## 安装

```bash
pnpm install
pnpm build
```

打开 `chrome://extensions` → 开发者模式 → 「加载已解压的扩展程序」→ 选 `dist/`。

打开任意 `gemini.google.com` 页面后，扩展会自动拉取一次用量；之后点 popup 里的「刷新」即可。

## 命令

| 命令 | 作用 |
|---|---|
| `pnpm build` | 生成 `dist/` |
| `pnpm dev` | esbuild watch |
| `pnpm typecheck` | tsc 检查 |
| `pnpm test` | Playwright 端到端（加载真实扩展 + 路由伪造接口） |
| `pnpm package` | 打包 `release/gemini-quota-ext-<version>.zip` |
| `pnpm screenshot` | 用假数据渲染 popup，输出 `docs/popup-preview.png` |
| `pnpm icons` | 重新生成占位图标 |

## 结构

```
manifest.json           权限：storage + gemini.google.com host
src/content/            同源拉取用量接口，写入 chrome.storage
src/background/         转发 popup 的刷新请求到各 Gemini 标签页
src/popup/              展示百分比、重置时间、状态
src/shared/usage.ts     接口常量、类型、响应解析
docs/gemini-usage-api.md 接口实测记录（签名、字段、失败模式）
tests/                  Playwright 用例（正常 / 404 / 无数据 / 刷新）
```

## 行为约定

- 接口返回 404 → 提示「接口签名已失效」，不显示 0%。
- 200 但响应不是 JSON / 含 GraphQL `errors` → 提示「获取失败」，不误报成「无数据」。
- 200 但响应里没有 `getUsageInfo` → 提示「无数据」，同样不显示 0%。
- 刷新时按「页面是否应答」计数，失败也算应答；只有页面完全没响应才提示「还没准备好」。
- 百分比按 Gemini 自己的方式向上取整（0.85% 显示 1%）。
- 重置时间按本地时区渲染，附相对时间。

## 权限

只有 `storage` 和 `https://gemini.google.com/*`。不申请 `tabs`、`scripting`、`webRequest`，
也不读取 Cookie。
