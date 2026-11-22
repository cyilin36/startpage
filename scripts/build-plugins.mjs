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
    if (existsSync(entry)) entries.push({ name: dir.name, entry });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

function optionsFor(name, entry) {
  return {
    entryPoints: [entry],
    outfile: path.join(outDir, `${name}.js`),
    bundle: true,
    format: 'esm',
    target: 'es2022',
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
await mkdir(outDir, { recursive: true });

if (watch) {
  const contexts = [];
  for (const { name, entry } of entries) {
    const ctx = await context(optionsFor(name, entry));
    await ctx.watch();
    contexts.push(ctx);
    console.log(`[plugins] watch ${name}`);
  }
  const dispose = async () => {
    await Promise.all(contexts.map((ctx) => ctx.dispose()));
    process.exit(0);
  };
  process.on('SIGINT', dispose);
  process.on('SIGTERM', dispose);
} else {
  const { build } = await import('esbuild');
  for (const { name, entry } of entries) {
    await build(optionsFor(name, entry));
    console.log(`[plugins] ${name} -> web/public/plugins/${name}.js`);
  }
}
