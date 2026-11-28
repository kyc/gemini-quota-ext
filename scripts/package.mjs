#!/usr/bin/env node
// 把 dist/ 打成 Chrome Web Store 可直接上传的 zip（扩展根目录必须是 manifest.json 所在层）。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dist = path.join(root, 'dist');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

if (!existsSync(path.join(dist, 'manifest.json'))) {
  console.error('[package] dist/manifest.json 不存在，先跑 pnpm build');
  process.exit(1);
}

const outDir = path.join(root, 'release');
mkdirSync(outDir, { recursive: true });

const zipPath = path.join(outDir, `gemini-quota-ext-${version}.zip`);
rmSync(zipPath, { force: true });

execFileSync('zip', ['-qr', zipPath, '.'], { cwd: dist });
console.log(`[package] ${path.relative(root, zipPath)}`);
