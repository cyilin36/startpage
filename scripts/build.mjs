#!/usr/bin/env node
/**
 * 完整构建：插件 -> 前端 -> 服务端。产物位于 dist/。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: false });
  if (result.status !== 0) {
    console.error(`[build] 失败：${command} ${args.join(' ')}`);
    process.exit(result.status ?? 1);
  }
}

const steps = [
  ['node', ['scripts/build-plugins.mjs']],
  ['node', ['./node_modules/vite/bin/vite.js', 'build', '--config', 'web/vite.config.ts']],
  ['node', ['scripts/build-server.mjs']],
];

for (const [command, args] of steps) {
  run(command, args);
}
console.log('[build] 完成：dist/web 与 dist/server.mjs');
console.log(`[build] 启动：node ${path.join('dist', 'server.mjs')}`);
