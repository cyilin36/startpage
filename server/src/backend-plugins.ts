/** Trusted Node plugins. Backend entry files are never served to browsers. */
import { stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { validateManifest } from '@shared';
import type { BackendHandler, BackendPluginContext, BackendPluginModule, PluginConfig, PluginEntry, ServerState } from '@shared';
import type { DataStore } from './store';

interface Running {
  entry: string;
  module: BackendPluginModule;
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

  private async reconcile(): Promise<void> {
    const state = this.store.getState();
    const active = new Map(state.plugins.filter(entry => entry.backend && entry.enabled && state.settings.pluginSettings[entry.id]?.enabled !== false).map(entry => [entry.id, entry]));
    for (const [id, running] of this.running) {
      if (active.get(id)?.backend !== running.entry) await this.stop(id);
    }
    for (const entry of active.values()) {
      try {
        const signature = JSON.stringify([state.settings.pluginSettings[entry.id]?.data ?? {}, await this.store.readBackendConfig(entry.id)]);
        const running = this.running.get(entry.id);
        if (!running) await this.start(entry, state, signature);
        else if (running.configSignature !== signature) {
          await this.stop(entry.id);
          await this.start(entry, state, signature);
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

  private async start(entry: PluginEntry, state: ServerState, signature: string): Promise<void> {
    const target = path.resolve(entry.backend!);
    const metadata = await stat(target);
    if (!metadata.isFile()) throw new Error(`后端入口不是文件：${target}`);
    const imported: unknown = await import(`${pathToFileURL(target).href}?v=${metadata.mtimeMs}`);
    const candidate = (imported as { default?: BackendPluginModule }).default;
    if (!candidate || typeof candidate.mount !== 'function') throw new Error('后端模块缺少默认导出 mount(ctx)');
    const checked = validateManifest(candidate.manifest);
    if (!checked.ok || checked.value.id !== entry.id) throw new Error(`后端清单无效或 ID 不匹配：${checked.ok ? entry.id : checked.errors.join('; ')}`);
    const running: Running = { entry: entry.backend!, module: candidate, routes: new Map(), cleanups: [], configSignature: signature };
    this.running.set(entry.id, running);
    await candidate.mount(await this.context(entry, state, running));
  }

  private async context(entry: PluginEntry, state: ServerState, running: Running): Promise<BackendPluginContext> {
    const id = entry.id;
    return {
      pluginId: id,
      manifest: running.module.manifest,
      config: await this.store.readBackendConfig(id),
      frontendConfig: state.settings.pluginSettings[id]?.data ?? {},
      setConfig: async patch => {
        const current = await this.store.readBackendConfig(id);
        await this.store.writeBackendConfig(id, { ...current, ...patch });
        void this.sync();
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
