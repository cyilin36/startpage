/** Trusted Node plugins. Backend entry files are never served to browsers. */
import { stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  DATA_NAV_PERMISSION,
  cloneNavData,
  mergeSettingsData,
  schemaHasSecretFields,
  splitSettingsBySecret,
  validateManifest,
  validateNavData,
} from '@shared';
import type {
  BackendActionHandler,
  BackendHandler,
  BackendPluginContext,
  BackendPluginModule,
  BackendRouteParams,
  NavData,
  NavWriteResult,
  PluginActionInvocation,
  PluginActionResult,
  PluginActionReturn,
  PluginConfig,
  PluginEntry,
  PluginManifest,
} from '@shared';
import type { DataStore } from './store';

const importRuntimeModule = new Function('specifier', 'return import(specifier)') as (
  specifier: string,
) => Promise<unknown>;

interface ResolvedBackendModule {
  manifest: PluginManifest;
  mount?(ctx: BackendPluginContext): void | Promise<void>;
  update?(ctx: BackendPluginContext): void | Promise<void>;
  onAction?(invocation: PluginActionInvocation, ctx: BackendPluginContext): PluginActionReturn | Promise<PluginActionReturn>;
  unmount?(): void | Promise<void>;
}

interface RegisteredRoute {
  method: string;
  pattern: string;
  exact: boolean;
  handler: BackendHandler;
}

interface Running {
  entry: string;
  entryObj: PluginEntry;
  module: ResolvedBackendModule;
  routes: RegisteredRoute[];
  actions: Map<string, BackendActionHandler>;
  cleanups: Array<() => void | Promise<void>>;
  config: PluginConfig;
  configSignature: string;
}

function normalizeActionResult(raw: PluginActionReturn): PluginActionResult {
  if (raw === undefined || raw === null) return { ok: true };
  if (typeof raw === 'string') return { ok: true, message: raw };
  if (typeof raw === 'object') return { ok: raw.ok ?? true, ...raw };
  return { ok: true };
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function matchRoutePattern(pattern: string, subpath: string): BackendRouteParams | null {
  const cleanPattern = pattern.replace(/^\/+/, '');
  const cleanPath = subpath.replace(/^\/+/, '');
  if (cleanPattern === '*') return { '*': cleanPath };
  const patternParts = cleanPattern ? cleanPattern.split('/') : [];
  const pathParts = cleanPath ? cleanPath.split('/') : [];
  const params: BackendRouteParams = {};

  for (let i = 0; i < patternParts.length; i += 1) {
    const part = patternParts[i]!;
    if (part === '*' && i === patternParts.length - 1) {
      params['*'] = pathParts.slice(i).join('/');
      return params;
    }
    if (i >= pathParts.length) return null;
    const actual = pathParts[i]!;
    if (part.startsWith(':') && part.length > 1) {
      params[part.slice(1)] = decodeSegment(actual);
    } else if (part !== actual) {
      return null;
    }
  }
  return pathParts.length === patternParts.length ? params : null;
}

export class BackendPlugins {
  private readonly running = new Map<string, Running>();
  private readonly errors = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly store: DataStore) {}

  status(id: string): { state: 'ready' | 'error' | 'disabled'; error?: string } {
    const error = this.errors.get(id);
    if (error) return { state: 'error', error };
    return { state: this.running.has(id) ? 'ready' : 'disabled' };
  }

  sync(): Promise<void> {
    const task = this.queue.then(() => this.reconcile());
    this.queue = task.catch(error => console.error('[backend-plugins] sync failed', error));
    return task;
  }

  async reload(id: string): Promise<void> {
    await this.queue;
    await this.stop(id);
    await this.sync();
  }

  async readManifest(backendPath: string): Promise<PluginManifest> {
    const candidate = await this.loadModule(backendPath);
    const checked = validateManifest(candidate.manifest);
    if (!checked.ok) throw new Error(`后端清单无效：${checked.errors.join('; ')}`);
    return checked.value;
  }

  private async loadModule(backendPath: string): Promise<ResolvedBackendModule> {
    const target = path.resolve(backendPath);
    const metadata = await stat(target);
    if (!metadata.isFile()) throw new Error(`后端入口不是文件：${target}`);
    const imported: unknown = await importRuntimeModule(`${pathToFileURL(target).href}?mtime=${Math.trunc(metadata.mtimeMs)}-${metadata.size}`);
    const candidate = (imported as { default?: BackendPluginModule }).default;
    if (!candidate) throw new Error('后端模块缺少默认导出');
    if (candidate.server && (typeof candidate.server.mount === 'function' || typeof candidate.server.onAction === 'function')) {
      const serverHooks = candidate.server;
      const mount = typeof serverHooks.mount === 'function' ? serverHooks.mount.bind(serverHooks) : undefined;
      const update = typeof serverHooks.update === 'function' ? serverHooks.update.bind(serverHooks) : undefined;
      const onAction = typeof serverHooks.onAction === 'function' ? serverHooks.onAction.bind(serverHooks) : undefined;
      const unmount = typeof serverHooks.unmount === 'function' ? serverHooks.unmount.bind(serverHooks) : undefined;
      return {
        manifest: candidate.manifest,
        ...(mount ? { mount } : {}),
        ...(update ? { update } : {}),
        ...(onAction ? { onAction } : {}),
        ...(unmount ? { unmount } : {}),
      };
    }
    if (typeof candidate.mount === 'function' || typeof candidate.onAction === 'function') {
      const mount = typeof candidate.mount === 'function' ? candidate.mount.bind(candidate) : undefined;
      const update = typeof candidate.update === 'function' ? candidate.update.bind(candidate) : undefined;
      const onAction = typeof candidate.onAction === 'function' ? candidate.onAction.bind(candidate) : undefined;
      const unmount = typeof candidate.unmount === 'function' ? candidate.unmount.bind(candidate) : undefined;
      return {
        manifest: candidate.manifest,
        ...(mount ? { mount } : {}),
        ...(update ? { update } : {}),
        ...(onAction ? { onAction } : {}),
        ...(unmount ? { unmount } : {}),
      };
    }
    throw new Error('后端模块缺少默认导出 server.mount/onAction 或 mount/onAction');
  }

  private async reconcile(): Promise<void> {
    const state = this.store.getState();
    const active = new Map(state.plugins.filter(entry => entry.backend && entry.enabled).map(entry => [entry.id, entry]));
    for (const [id, running] of this.running) {
      if (active.get(id)?.backend !== running.entry) await this.stop(id);
    }
    for (const entry of active.values()) {
      try {
        const settingsEnabled = state.settings.pluginSettings[entry.id]?.enabled !== false;
        const mergedConfig = settingsEnabled
          ? mergeSettingsData(state.settings.pluginSettings[entry.id]?.data, await this.store.readPluginSecrets(entry.id))
          : {};
        const signature = JSON.stringify(mergedConfig);
        const running = this.running.get(entry.id);
        if (!running) await this.start(entry, mergedConfig, signature);
        else {
          running.entryObj = entry;
          running.config = mergedConfig;
          if (running.configSignature !== signature) {
            if (running.module.update) {
              running.configSignature = signature;
              await running.module.update(this.context(entry, mergedConfig, running));
            } else {
              await this.stop(entry.id);
              await this.start(entry, mergedConfig, signature);
            }
          }
        }
        this.errors.delete(entry.id);
      } catch (error) {
        this.errors.set(entry.id, error instanceof Error ? error.message : String(error));
        console.error(`[backend-plugins] ${entry.id}`, error);
        await this.stop(entry.id);
      }
    }
    for (const id of this.errors.keys()) if (!active.has(id)) this.errors.delete(id);
  }

  private async start(entry: PluginEntry, config: PluginConfig, signature: string): Promise<void> {
    const candidate = await this.loadModule(entry.backend!);
    const checked = validateManifest(candidate.manifest);
    if (!checked.ok || checked.value.id !== entry.id) throw new Error(`后端清单无效或 ID 不匹配：${checked.ok ? entry.id : checked.errors.join('; ')}`);
    const running: Running = {
      entry: entry.backend!,
      entryObj: entry,
      module: candidate,
      routes: [],
      actions: new Map(),
      cleanups: [],
      config,
      configSignature: signature,
    };
    this.running.set(entry.id, running);
    await candidate.mount?.(this.context(entry, config, running));
  }

  private context(entry: PluginEntry, config: PluginConfig, running: Running): BackendPluginContext {
    const id = entry.id;
    const permissions = running.module.manifest.permissions ?? entry.manifest?.permissions ?? [];
    const canWriteNav = permissions.includes(DATA_NAV_PERMISSION);
    return {
      pluginId: id,
      manifest: running.module.manifest,
      config,
      setConfig: async patch => {
        const currentState = this.store.getState();
        const currentPublic = currentState.settings.pluginSettings[id]?.data ?? {};
        const currentSecrets = await this.store.readPluginSecrets(id);
        const nextMerged: PluginConfig = { ...mergeSettingsData(currentPublic, currentSecrets), ...patch };
        const schema = running.module.manifest.settings ?? entry.manifest?.settings;
        const { publicData, secretData } = splitSettingsBySecret(schema, nextMerged);
        if (schemaHasSecretFields(schema) || Object.keys(secretData).length > 0) {
          await this.store.writePluginSecrets(id, secretData);
        }
        await this.store.updateState(draft => {
          const existing = draft.settings.pluginSettings[id];
          draft.settings.pluginSettings[id] = {
            enabled: existing ? existing.enabled : true,
            data: publicData,
          };
        });
      },
      nav: {
        canWrite: () => canWriteNav,
        read: () => cloneNavData(this.store.getState().nav),
        write: async (next: NavData): Promise<NavWriteResult> => {
          if (!canWriteNav) return { ok: false, reason: 'no-permission', message: '未声明 data.nav 权限' };
          const check = validateNavData(next);
          if (!check.ok) return { ok: false, reason: 'invalid-data', message: check.errors.join('；') };
          await this.store.updateState(draft => {
            draft.nav = check.value;
          });
          return { ok: true };
        },
        update: async (updater): Promise<NavWriteResult> => {
          if (!canWriteNav) return { ok: false, reason: 'no-permission', message: '未声明 data.nav 权限' };
          let validationError: string | null = null;
          await this.store.updateState(draft => {
            const next = updater(cloneNavData(draft.nav));
            if (!next) return;
            const check = validateNavData(next);
            if (!check.ok) {
              validationError = check.errors.join('；');
              return;
            }
            draft.nav = check.value;
          });
          return validationError ? { ok: false, reason: 'invalid-data', message: validationError } : { ok: true };
        },
      },
      storage: {
        read: () => this.store.readPluginStorage(id),
        write: data => this.store.writePluginStorage(id, data),
      },
      route: (method, route, handler) => {
        const normalizedMethod = method.toUpperCase();
        const normalizedPattern = route.replace(/^\/+/, '');
        const exact = !normalizedPattern.includes(':') && !normalizedPattern.includes('*');
        const record: RegisteredRoute = { method: normalizedMethod, pattern: normalizedPattern, exact, handler };
        const existingIndex = running.routes.findIndex(
          (item) => item.method === normalizedMethod && item.pattern === normalizedPattern,
        );
        if (existingIndex >= 0) running.routes[existingIndex] = record;
        else running.routes.push(record);
        return () => {
          const index = running.routes.indexOf(record);
          if (index >= 0) running.routes.splice(index, 1);
        };
      },
      action: (actionId, handler) => {
        const key = actionId.trim();
        if (!key) throw new Error('actionId 不能为空');
        running.actions.set(key, handler);
        return () => {
          if (running.actions.get(key) === handler) running.actions.delete(key);
        };
      },
      onCleanup: fn => { running.cleanups.push(fn); },
      log: (...args) => console.log(`[plugin:${id}]`, ...args),
    };
  }

  async invokeAction(
    id: string,
    invocation: PluginActionInvocation,
  ): Promise<PluginActionResult | null> {
    await this.queue;
    const running = this.running.get(id);
    if (!running) return null;
    const registered = running.actions.get(invocation.actionId);
    if (registered) {
      return normalizeActionResult(await registered(invocation));
    }
    if (running.module.onAction) {
      const ctx = this.context(running.entryObj, running.config, running);
      return normalizeActionResult(await running.module.onAction(invocation, ctx));
    }
    return null;
  }

  async handle(id: string, req: IncomingMessage, res: ServerResponse, url: URL, subpath: string): Promise<boolean> {
    const running = this.running.get(id);
    if (!running) return false;
    const method = (req.method ?? 'GET').toUpperCase();
    const cleanPath = subpath.replace(/^\/+/, '');

    // 匹配优先级：精确方法精确路径 > 精确方法动态模式 > 通配方法精确路径 > 通配方法动态模式。
    const candidates: Array<{ route: RegisteredRoute; params: BackendRouteParams; rank: number }> = [];
    for (const route of running.routes) {
      if (route.method !== method && route.method !== '*') continue;
      const methodRank = route.method === method ? 0 : 2;
      if (route.exact) {
        if (route.pattern === cleanPath) {
          candidates.push({ route, params: {}, rank: methodRank });
        }
        continue;
      }
      const params = matchRoutePattern(route.pattern, cleanPath);
      if (params) candidates.push({ route, params, rank: methodRank + 1 });
    }
    if (candidates.length === 0) return false;
    candidates.sort((a, b) => a.rank - b.rank);
    const matched = candidates[0]!;
    await matched.route.handler(req, res, url, matched.params);
    return true;
  }

  async stop(id: string): Promise<void> {
    const running = this.running.get(id);
    if (!running) return;
    this.running.delete(id);
    try { await running.module.unmount?.(); } catch (error) { console.error(`[backend-plugins] unmount ${id}`, error); }
    for (const fn of running.cleanups.reverse()) {
      try { await fn(); } catch (error) { console.error(`[backend-plugins] cleanup ${id}`, error); }
    }
    running.routes.length = 0;
    running.actions.clear();
  }

  async close(): Promise<void> {
    await this.queue;
    for (const id of [...this.running.keys()]) await this.stop(id);
  }
}
