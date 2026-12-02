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
  BackendHandler,
  BackendPluginContext,
  BackendPluginModule,
  NavData,
  NavWriteResult,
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
  mount(ctx: BackendPluginContext): void | Promise<void>;
  unmount?(): void | Promise<void>;
}

interface Running {
  entry: string;
  module: ResolvedBackendModule;
  routes: Map<string, BackendHandler>;
  cleanups: Array<() => void | Promise<void>>;
  configSignature: string;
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
    if (candidate.server && typeof candidate.server.mount === 'function') {
      const serverHooks = candidate.server;
      const mount = serverHooks.mount.bind(serverHooks);
      const unmount = typeof serverHooks.unmount === 'function' ? serverHooks.unmount.bind(serverHooks) : undefined;
      return {
        manifest: candidate.manifest,
        mount,
        ...(unmount ? { unmount } : {}),
      };
    }
    if (typeof candidate.mount === 'function') {
      const mount = candidate.mount.bind(candidate);
      const unmount = typeof candidate.unmount === 'function' ? candidate.unmount.bind(candidate) : undefined;
      return {
        manifest: candidate.manifest,
        mount,
        ...(unmount ? { unmount } : {}),
      };
    }
    throw new Error('后端模块缺少默认导出 server.mount(ctx) 或 mount(ctx)');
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
        else if (running.configSignature !== signature) {
          await this.stop(entry.id);
          await this.start(entry, mergedConfig, signature);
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
    const running: Running = { entry: entry.backend!, module: candidate, routes: new Map(), cleanups: [], configSignature: signature };
    this.running.set(entry.id, running);
    await candidate.mount(this.context(entry, config, running));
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
        const normalized = route.replace(/^\/+/, '');
        const key = `${method.toUpperCase()} /${normalized}`;
        running.routes.set(key, handler);
        return () => { if (running.routes.get(key) === handler) running.routes.delete(key); };
      },
      onCleanup: fn => { running.cleanups.push(fn); },
      log: (...args) => console.log(`[plugin:${id}]`, ...args),
    };
  }

  async handle(id: string, req: IncomingMessage, res: ServerResponse, url: URL, subpath: string): Promise<boolean> {
    const handler = this.running.get(id)?.routes.get(`${(req.method ?? 'GET').toUpperCase()} /${subpath}`);
    if (!handler) return false;
    await handler(req, res, url);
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
    running.routes.clear();
  }

  async close(): Promise<void> {
    await this.queue;
    for (const id of [...this.running.keys()]) await this.stop(id);
  }
}
