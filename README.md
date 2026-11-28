# gemini-quota-ext

Chrome Manifest V3 扩展脚手架。构建产物 `dist/` 直接作为「已解压的扩展程序」加载。

## 快速开始

```bash
pnpm install
pnpm build          # 生成 dist/
pnpm test           # Playwright 加载 dist/ 跑冒烟测试
```

手动加载：打开 `chrome://extensions` → 打开「开发者模式」→「加载已解压的扩展程序」→ 选 `dist/`。

## 结构

```
manifest.json          MV3 清单（权限、content script、service worker）
src/background/        service worker（ESM）
src/content/           content script（打包成 IIFE）
src/popup/             popup 页面与逻辑
src/shared/messages.ts 消息协议与 storage 读写
scripts/build.mjs      esbuild 构建 + 静态资源拷贝
scripts/icons.mjs      生成占位图标
tests/                 Playwright 扩展测试
```

## 约定

见 `AGENTS.md`。改动 manifest 权限时务必说明理由——扩展权限直接决定用户看到的风险提示。
