#!/usr/bin/env node
/**
 * 打包单文件可执行程序（Node SEA）。
 *
 * 前置：pnpm build 已生成 dist/web 与 dist/server.mjs。
 *
 * 实现说明：Node SEA 的内嵌入口按 CommonJS 执行，且只支持内置模块 require，
 * 因此这里用一个 CJS 入口把服务端与启动逻辑整体打包成单文件，再把 dist/web
 * 作为 SEA assets 内嵌（key 形如 `web/index.html`）；服务端在静态目录缺失时
 * 通过 node:sea 的 getAsset() 读取。
 *
 * 用法：node scripts/build-binary.mjs [--verify]
 */
import { spawn, spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const distDir = path.join(root, 'dist');
const distWeb = path.join(distDir, 'web');
const serverFile = path.join(distDir, 'server.mjs');
const seaDir = path.join(distDir, 'sea');
const entryFile = path.join(seaDir, 'entry.ts');
const bundleFile = path.join(seaDir, 'startpage.cjs');
const blobFile = path.join(seaDir, 'sea-prep.blob');
const configFile = path.join(seaDir, 'sea-config.json');
const outFile = path.join(distDir, 'startpage');
const SENTINEL = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const verify = process.argv.includes('--verify');

function fail(message) {
  console.error(`[binary] ${message}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.status !== 0) fail(`命令失败：${command} ${args.join(' ')}`);
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function walk(dir, prefix) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(dir, entry.name);
    const key = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await walk(absolute, key)));
    } else if (entry.isFile()) {
      files.push({ key, absolute });
    }
  }
  return files;
}

/** CJS 入口：SEA 内只能 require 内置模块，故服务端整体打进来。 */
const ENTRY_SOURCE = `'use strict';
import { startServer } from '../../server/src/app';

async function main(): Promise<void> {
  const handle = await startServer();
  console.log('[server] 起始页服务端已启动：' + handle.url);
  console.log('[server] 数据目录：' + handle.app.options.dataDir);
  console.log('[server] 静态资源目录：' + handle.app.options.staticDir);
  const shutdown = (signal: string): void => {
    console.log('[server] 收到 ' + signal + '，正在关闭');
    void handle.close().catch((error: unknown) => console.error('[server] 关闭失败：', error)).finally(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  console.error('[server] 启动失败：', error);
  process.exitCode = 1;
});
`;

if (!(await exists(serverFile)) || !(await exists(path.join(distWeb, 'index.html')))) {
  fail('缺少 dist/web 或 dist/server.mjs，请先执行 pnpm build');
}

await rm(seaDir, { recursive: true, force: true });
await mkdir(seaDir, { recursive: true });

const assets = {};
for (const file of await walk(distWeb, 'web')) {
  assets[file.key] = file.absolute;
}
console.log(`[binary] 内嵌前端资源 ${Object.keys(assets).length} 个`);

await writeFile(entryFile, ENTRY_SOURCE);

const esbuild = await import('esbuild');
await esbuild.build({
  entryPoints: [entryFile],
  outfile: bundleFile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  alias: { '@shared': path.join(root, 'shared/src/index.ts') },
  logLevel: 'warning',
});
console.log(`[binary] CJS 入口已打包：${path.relative(root, bundleFile)}`);

const seaConfig = {
  main: bundleFile,
  output: blobFile,
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
  assets,
};
await writeFile(configFile, `${JSON.stringify(seaConfig, null, 2)}\n`);

run(process.execPath, ['--experimental-sea-config', configFile]);

await cp(process.execPath, outFile);
await chmod(outFile, 0o755);

run(path.join(root, 'node_modules/.bin/postject'), [
  outFile,
  'NODE_SEA_BLOB',
  blobFile,
  '--sentinel-fuse',
  SENTINEL,
]);

if (process.platform === 'darwin') {
  console.warn('[binary] macOS 需要重新签名：codesign --sign - dist/startpage');
}

const info = await stat(outFile);
console.log(`[binary] 生成 dist/startpage（${(info.size / 1024 / 1024).toFixed(1)} MB）`);

if (verify) {
  await verifyBinary();
}

async function verifyBinary() {
  // 在空目录中运行，确认内嵌资源生效（避免优先读取磁盘上的 dist/web）。
  const workDir = path.join(seaDir, 'verify-cwd');
  await rm(workDir, { recursive: true, force: true });
  await mkdir(workDir, { recursive: true });
  const port = 18099;
  const child = spawn(outFile, [], {
    cwd: workDir,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: path.join(workDir, 'data'),
      STARTPAGE_AUTH: 'off',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += String(chunk);
  });
  child.stderr.on('data', (chunk) => {
    output += String(chunk);
  });
  const deadline = Date.now() + 25_000;
  let health = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) {
        health = await response.json();
        break;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  let pageOk = false;
  try {
    const page = await fetch(`http://127.0.0.1:${port}/`);
    pageOk = page.ok && (await page.text()).includes('id="app"');
  } catch {
    pageOk = false;
  }
  child.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 500));
  await rm(workDir, { recursive: true, force: true });
  if (!health) fail(`单二进制冒烟失败：/api/health 无响应\n${output}`);
  if (!pageOk) fail(`单二进制冒烟失败：内嵌前端首页不可用\n${output}`);
  console.log(`[binary] 冒烟通过：health=${JSON.stringify(health)}，内嵌首页可访问`);
}
