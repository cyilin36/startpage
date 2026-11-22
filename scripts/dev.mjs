#!/usr/bin/env node
/**
 * 开发模式：插件构建（watch）+ 服务端构建（watch）+ 服务端进程 + 前端 Vite 开发服务器。
 * 前端地址 http://127.0.0.1:5173 ，/api 反向代理至服务端 http://127.0.0.1:8787。
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const children = [];

function start(label, command, args) {
  const child = spawn(command, args, {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });
  const prefix = `[${label}]`;
  const pipe = (stream, target) => {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      for (const line of chunk.split('\n')) {
        if (line.trim()) target.write(`${prefix} ${line}\n`);
      }
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`${prefix} 退出：${code}`);
      shutdown(code);
    }
  });
  children.push(child);
  return child;
}

function shutdown(code = 0) {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(code), 300);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

start('plugins', 'node', ['scripts/build-plugins.mjs', '--watch']);
start('server-build', 'node', ['scripts/build-server.mjs', '--watch']);

// 等待服务端产物出现后再启动服务端进程；node --watch 负责热重启。
const serverFile = path.join(root, 'dist/server.mjs');
async function waitForServerBuild() {
  const deadline = Date.now() + 60_000;
  while (!existsSync(serverFile)) {
    if (Date.now() > deadline) {
      console.error('[dev] 等待服务端构建超时');
      shutdown(1);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  start('server', 'node', ['--watch', serverFile]).on('exit', (code) => {
    if (code !== 0) shutdown(code ?? 1);
  });
}
await waitForServerBuild();

start('web', 'node', ['./node_modules/vite/bin/vite.js', '--config', 'web/vite.config.ts']);

if (!existsSync(path.join(root, 'web/public/plugins'))) {
  console.warn('[dev] 插件产物目录尚未生成，等待首次构建完成');
}
