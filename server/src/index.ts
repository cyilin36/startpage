/**
 * 服务端入口。
 *
 * 作为模块导入时只导出 `createApp` / `startServer`，不监听端口；
 * 以 `node dist/server.mjs` 直接运行或运行于单二进制（SEA）时读取环境变量并启动。
 */
import { pathToFileURL } from 'node:url';
import { createApp, startServer } from './app';
import type { App, ServerHandle } from './app';
import type { AppOptions } from './config';
import { loadEnvOptions } from './config';

export { createApp, startServer, loadEnvOptions };
export type { App, ServerHandle, AppOptions };

/** 当前模块是否是进程主模块；单二进制内一律视为主模块。 */
async function isMainModule(): Promise<boolean> {
  const entry = process.argv[1];
  if (entry) {
    try {
      if (import.meta.url === pathToFileURL(entry).href) return true;
    } catch {
      // argv[1] 不是合法路径时忽略。
    }
  }
  try {
    const sea = await import('node:sea');
    return sea.isSea();
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const handle = await startServer();
  const dataDir = handle.app.options.dataDir;
  console.log(`[server] ${'起始页'}服务端已启动：${handle.url}`);
  console.log(`[server] 数据目录：${dataDir}`);
  console.log(`[server] 静态资源目录：${handle.app.options.staticDir}`);
  const shutdown = (signal: string): void => {
    console.log(`[server] 收到 ${signal}，正在关闭`);
    void handle
      .close()
      .catch((error: unknown) => console.error('[server] 关闭失败：', error))
      .finally(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (await isMainModule()) {
  main().catch((error: unknown) => {
    console.error('[server] 启动失败：', error);
    process.exitCode = 1;
  });
}
