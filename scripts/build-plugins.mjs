#!/usr/bin/env node
/**
 * 构建插件：将 plugins/<id>/src/index.ts 打包为单文件 ES 模块，
 * 输出到 web/public/plugins/<id>.js，由核心统一按同源地址装载。
 *
 * 用法：node scripts/build-plugins.mjs [--watch]
 */
import { context } from 'esbuild';
import { existsSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pluginsDir = path.join(root, 'plugins');
const outDir = path.join(root, 'web/public/plugins');
const backendOutDir = path.join(root, 'dist/backend-plugins');
const sharedEntry = path.join(root, 'shared/src/index.ts');
const watch = process.argv.includes('--watch');

async function discover() {
  let dirs = [];
  try {
    dirs = await readdir(pluginsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const entries = [];
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const entry = path.join(pluginsDir, dir.name, 'src/index.ts');
    const backend = path.join(pluginsDir, dir.name, 'src/backend.ts');
    if (existsSync(entry)) entries.push({ name: dir.name, entry, side: 'frontend' });
    if (existsSync(backend)) entries.push({ name: dir.name, entry: backend, side: 'backend' });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

function optionsFor(name, entry, side) {
  const server = side === 'backend';
  return {
    entryPoints: [entry],
    outfile: server ? path.join(backendOutDir, `${name}.mjs`) : path.join(outDir, `${name}.js`),
    bundle: true,
    ...(server ? { platform: 'node', packages: 'external' } : {}),
    format: 'esm',
    target: server ? 'node22' : 'es2022',
    minify: !watch,
    sourcemap: false,
    legalComments: 'none',
    alias: { '@shared': sharedEntry },
    define: {
      'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production'),
    },
    logLevel: 'warning',
  };
}

const entries = await discover();
if (entries.length === 0) {
  console.warn('[plugins] 未发现插件源码：plugins/<id>/src/index.ts');
  process.exit(0);
}
await Promise.all([mkdir(outDir, { recursive: true }), mkdir(backendOutDir, { recursive: true })]);

if (watch) {
  const contexts = [];
  for (const { name, entry, side } of entries) {
    const ctx = await context(optionsFor(name, entry, side));
    await ctx.watch();
    contexts.push(ctx);
    console.log(`[plugins] watch ${name} ${side}`);
  }
  const dispose = async () => {
    await Promise.all(contexts.map((ctx) => ctx.dispose()));
    process.exit(0);
  };
  process.on('SIGINT', dispose);
  process.on('SIGTERM', dispose);
} else {
  const { build } = await import('esbuild');
  for (const { name, entry, side } of entries) {
    await build(optionsFor(name, entry, side));
    console.log(`[plugins] ${name} ${side} -> ${side === 'backend' ? `dist/backend-plugins/${name}.mjs` : `web/public/plugins/${name}.js`}`);
  }
}
