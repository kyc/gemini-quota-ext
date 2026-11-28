#!/usr/bin/env node
// 构建 dist/：三个入口分别打包（content/popup 为 IIFE，background 为 ESM），再拷贝静态资源。
import { build, context } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { watch as watchFs } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dist = path.join(root, 'dist');
const watch = process.argv.includes('--watch');

/** @type {{entry: string, file: string, format: 'iife' | 'esm'}[]} */
const entries = [
  { entry: 'src/background/index.ts', file: 'background.js', format: 'esm' },
  { entry: 'src/content/index.ts', file: 'content.js', format: 'iife' },
  { entry: 'src/popup/index.ts', file: 'popup.js', format: 'iife' },
];

const common = {
  bundle: true,
  platform: 'browser',
  target: 'chrome120',
  sourcemap: false,
  logLevel: 'info',
};

async function copyStatic() {
  const distIcons = path.join(dist, 'icons');
  await rm(distIcons, { recursive: true, force: true });
  await mkdir(distIcons, { recursive: true });
  await cp(path.join(root, 'manifest.json'), path.join(dist, 'manifest.json'));
  await cp(path.join(root, 'src/popup/index.html'), path.join(dist, 'popup.html'));
  await cp(path.join(root, 'src/popup/popup.css'), path.join(dist, 'popup.css'));
  await cp(path.join(root, 'icons'), distIcons, { recursive: true });
}

/**
 * watch 模式下同步静态资源（manifest / popup html+css / icons）。
 * 监听目录而不是单个文件：编辑器常见的「写临时文件再 rename」会让文件级 watcher 失效。
 */
function watchStatic() {
  let timer;

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void copyStatic()
        .then(() => console.log('[build] static copied'))
        .catch((error) => console.error('[build] static copy failed:', error));
    }, 80);
  };

  const watchers = [
    watchFs(path.join(root, 'src/popup'), { recursive: true }, (_event, filename) => {
      if (filename === null || /\.(html|css)$/.test(filename)) schedule();
    }),
    watchFs(path.join(root, 'icons'), { recursive: true }, schedule),
    watchFs(root, (_event, filename) => {
      if (filename === null || filename === 'manifest.json') schedule();
    }),
  ];

  return () => {
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  };
}

if (watch) {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await copyStatic();
  const stopStaticWatch = watchStatic();

  const contexts = await Promise.all(
    entries.map((item) =>
      context({
        ...common,
        entryPoints: [item.entry],
        outfile: path.join(dist, item.file),
        format: item.format,
      }),
    ),
  );
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log('[build] watching for changes…');

  const shutdown = async () => {
    stopStaticWatch();
    await Promise.all(contexts.map((ctx) => ctx.dispose()));
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
} else {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await copyStatic();
  await Promise.all(
    entries.map((item) =>
      build({
        ...common,
        entryPoints: [item.entry],
        outfile: path.join(dist, item.file),
        format: item.format,
      }),
    ),
  );
  console.log('[build] dist/ ready');
}
