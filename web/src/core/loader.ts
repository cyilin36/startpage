/**
 * 插件装载：`fetch(entry)` → Blob URL → 动态 `import()` → 校验默认导出与清单。
 *
 * 插件是单文件自包含 ES 模块（docs/plugin-protocol.md 第 1 节），因此 Blob URL
 * 中不应再出现相对路径依赖。加载失败抛 `PluginLoadError`，由运行时降级为 missing。
 */
import { validateManifest } from '@shared';
import type { PluginManifest, PluginModule } from '@shared';

export type PluginLoadErrorCode = 'fetch' | 'empty' | 'import' | 'module' | 'manifest';

export class PluginLoadError extends Error {
  readonly code: PluginLoadErrorCode;

  constructor(message: string, code: PluginLoadErrorCode, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PluginLoadError';
    this.code = code;
  }
}

export interface LoadedPlugin {
  /** 入口地址（同源）。 */
  entry: string;
  /** 经严格校验的清单。 */
  manifest: PluginManifest;
  /** 插件模块（默认导出）。 */
  module: PluginModule;
}

export interface LoadPluginOptions {
  /** 跳过缓存，强制重新抓取（reload / 入口变更时使用）。 */
  force?: boolean;
}

export interface PluginLoader {
  load(entry: string, options?: LoadPluginOptions): Promise<LoadedPlugin>;
  /** 清除缓存；不传参数时清空全部。 */
  invalidate(entry?: string): void;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * 从 `import()` 结果中取出并校验插件模块。
 * 兼容 `export default {...}` 与 `export default` 包装差异。
 */
export function extractPluginModule(imported: unknown): PluginModule {
  const candidate =
    isRecord(imported) && isRecord((imported as { default?: unknown }).default)
      ? (imported as { default: Record<string, unknown> }).default
      : imported;
  if (!isRecord(candidate)) {
    throw new PluginLoadError('插件模块没有默认导出对象', 'module');
  }

  const manifestResult = validateManifest(candidate.manifest);
  if (!manifestResult.ok) {
    throw new PluginLoadError(
      `插件清单无效：${manifestResult.errors.join('；')}`,
      'manifest',
    );
  }
  if (candidate.mount !== undefined && typeof candidate.mount !== 'function') {
    throw new PluginLoadError('插件的 mount 必须是函数', 'module');
  }
  if (candidate.onAction !== undefined && typeof candidate.onAction !== 'function') {
    throw new PluginLoadError('插件的 onAction 必须是函数', 'module');
  }

  return {
    manifest: manifestResult.value,
    ...(typeof candidate.mount === 'function'
      ? { mount: candidate.mount as NonNullable<PluginModule['mount']> }
      : {}),
    ...(typeof candidate.update === 'function'
      ? { update: candidate.update as NonNullable<PluginModule['update']> }
      : {}),
    ...(typeof candidate.unmount === 'function'
      ? { unmount: candidate.unmount as NonNullable<PluginModule['unmount']> }
      : {}),
    ...(typeof candidate.onAction === 'function'
      ? { onAction: candidate.onAction as NonNullable<PluginModule['onAction']> }
      : {}),
  };
}

/** 基于 Blob URL 的插件加载器，带按入口缓存。 */
export class BlobPluginLoader implements PluginLoader {
  private readonly cache = new Map<string, Promise<LoadedPlugin>>();
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = globalThis.fetch) {
    if (typeof fetchImpl !== 'function') {
      throw new Error('当前环境不支持 fetch，无法创建插件加载器');
    }
    this.fetchImpl = fetchImpl.bind(globalThis) as typeof fetch;
  }

  load(entry: string, options: LoadPluginOptions = {}): Promise<LoadedPlugin> {
    if (options.force) this.cache.delete(entry);
    const cached = this.cache.get(entry);
    if (cached) return cached;
    const promise = this.loadUncached(entry).catch((error: unknown) => {
      this.cache.delete(entry);
      throw error;
    });
    this.cache.set(entry, promise);
    return promise;
  }

  invalidate(entry?: string): void {
    if (entry === undefined) this.cache.clear();
    else this.cache.delete(entry);
  }

  private async loadUncached(entry: string): Promise<LoadedPlugin> {
    let response: Response;
    try {
      response = await this.fetchImpl(entry, {
        credentials: 'same-origin',
        headers: { Accept: 'text/javascript, application/javascript, */*' },
      });
    } catch (error) {
      throw new PluginLoadError(`插件入口请求失败：${errorMessage(error)}`, 'fetch', {
        cause: error,
      });
    }
    if (!response.ok) {
      throw new PluginLoadError(`插件入口请求失败（HTTP ${response.status}）`, 'fetch');
    }

    let source: string;
    try {
      source = await response.text();
    } catch (error) {
      throw new PluginLoadError(`插件源码读取失败：${errorMessage(error)}`, 'fetch', {
        cause: error,
      });
    }
    if (!source.trim()) {
      throw new PluginLoadError('插件源码为空', 'empty');
    }

    const blob = new Blob([source], { type: 'text/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    let imported: unknown;
    try {
      imported = await import(/* @vite-ignore */ blobUrl);
    } catch (error) {
      throw new PluginLoadError(`插件模块执行失败：${errorMessage(error)}`, 'import', {
        cause: error,
      });
    } finally {
      URL.revokeObjectURL(blobUrl);
    }

    const module = extractPluginModule(imported);
    return { entry, manifest: module.manifest, module };
  }
}

export function createPluginLoader(fetchImpl?: typeof fetch): PluginLoader {
  return new BlobPluginLoader(fetchImpl);
}
