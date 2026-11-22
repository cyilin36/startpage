#!/usr/bin/env node
/**
 * 构建服务端：Node 零依赖实现打包为单文件 dist/server.mjs。
 *
 * 用法：node scripts/build-server.mjs [--watch]
 */
import { context } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = path.join(root, 'server/src/index.ts');
const outfile = path.join(root, 'dist/server.mjs');
const watch = process.argv.includes('--watch');

await mkdir(path.dirname(outfile), { recursive: true });

const options = {
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  alias: { '@shared': path.join(root, 'shared/src/index.ts') },
  logLevel: 'warning',
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log(`[server] watching -> ${path.relative(root, outfile)}`);
  const dispose = async () => {
    await ctx.dispose();
    process.exit(0);
  };
  process.on('SIGINT', dispose);
  process.on('SIGTERM', dispose);
} else {
  const { build } = await import('esbuild');
  await build(options);
  console.log(`[server] -> ${path.relative(root, outfile)}`);
}
