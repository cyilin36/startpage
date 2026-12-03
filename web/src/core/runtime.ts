/**
 * 单插件运行时：装载、挂载、更新、卸载与错误边界。
 *
 * 每个运行时独占一个 Shadow DOM 层；生命周期异常收敛在本插件内部：
 * - 模块加载 / 清单校验失败 → `missing`；
 * - `mount` / `update` 抛错或插件调用 `ctx.fail` → `degraded`；
 * 两种降级都在 Shadow 内渲染错误卡片（含禁用 / 卸载入口），不影响其他插件。
 */
import type {
  EventBus,
  NavData,
  NavWriteResult,
  OpenSettingsOptions,
  PluginActionInvocation,
  PluginActionResult,
  PluginActionReturn,
  PluginActionsAccess,
  PluginConfig,
  PluginContext,
  PluginManifest,
  PluginModule,
  PluginRunState,
  PluginStorageReadResult,
  PluginStorageWriteResult,
  PluginUnmountReason,
  Rect,
  RuntimePluginAction,
  SettingsPanelId,
  SettingsStyleResult,
  SettingsDataSnapshot,
  PluginSettingsView,
  SettingsWriteResult,
  ThemeName,
} from '@shared';
import { LOGIN_SUBMIT_EVENT, PLUGIN_STORAGE_PERMISSION, isBaseLayerPlugin } from '@shared';
import type { PluginEventBus } from './bus';
import type { PluginLayerView } from './layers';
import type { LoadedPlugin, PluginLoader } from './loader';
import { normalizeWorkAreaRect } from './work-area';

/** 动态工作区域上报节流窗口（毫秒）。 */
export const WORK_AREA_THROTTLE_MS = 200;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function normalizeActionReturn(raw: PluginActionReturn): PluginActionResult {
  if (raw === undefined || raw === null) return { ok: true };
  if (typeof raw === 'string') return { ok: true, message: raw };
  if (typeof raw === 'object') return { ok: raw.ok ?? true, ...raw };
  return { ok: true };
}

/** 运行时与宿主之间的交互接口，由 `StartpageHostRuntime` 实现。 */
export interface RuntimeEnvironment {
  getConfig(pluginId: string): PluginConfig;
  saveConfig(pluginId: string, patch: PluginConfig): Promise<void>;
  getNav(): NavData;
  writeNavAs(pluginId: string, next: NavData): Promise<NavWriteResult>;
  updateNavAs(
    pluginId: string,
    updater: (current: NavData) => NavData | null | undefined,
  ): Promise<NavWriteResult>;
  canWriteNav(pluginId: string): boolean;
  getNavWriteLockHolder(): string | null;
  onNavChange(listener: () => void): () => void;
  getSettingsData(): SettingsDataSnapshot;
  getOwnSettings(pluginId: string): PluginSettingsView;
  writeOwnSettings(pluginId: string, patch: PluginConfig): Promise<SettingsWriteResult>;
  isSettingsEffective(pluginId: string): boolean;
  onSettingsChange(listener: () => void): () => void;
  readPluginStorage(pluginId: string): Promise<PluginStorageReadResult>;
  writePluginStorage(pluginId: string, data: PluginConfig): Promise<PluginStorageWriteResult>;
  bus: PluginEventBus;
  getTheme(): ThemeName;
  onThemeChange(listener: (theme: ThemeName) => void): () => void;
  setSettingsStyleTokens(pluginId: string, tokens: Record<string, string>): SettingsStyleResult;
  clearSettingsStyleTokens(pluginId: string): void;
  canWriteSettingsStyle(pluginId: string): boolean;
  getSettingsStyleLockHolder(): string | null;
  openSettings(panel?: SettingsPanelId, options?: OpenSettingsOptions): void;
  closeSettings(): void;
  toast(message: string, tone?: 'info' | 'success' | 'warn' | 'error'): void;
  syncPluginActions(pluginId: string, actions: RuntimePluginAction[]): void;
  disablePlugin(pluginId: string): void;
  uninstallPlugin(pluginId: string): void;
  submitLogin(runtime: PluginRuntime, payload: unknown): void;
  notifyState(): void;
}

export interface MountOptions {
  /** 已加载的模块，安装流程可复用，避免重复抓取。 */
  preloaded?: LoadedPlugin;
  /** 强制重新抓取入口。 */
  forceLoad?: boolean;
  /** 尚未拿到清单时的占位清单（用于提前应用 workArea 与展示名称）。 */
  /** 限制阶段入口必须与安装时声明的区域及身份一致。 */
  requiredIdentifier?: string;
  manifestHint?: PluginManifest;
}

export class PluginRuntime {
  readonly id: string;
  entry: string | undefined;
  state: PluginRunState = 'idle';
  error: { message: string; at: number } | undefined;
  manifest: PluginManifest | undefined;
  workArea: Rect | null = null;

  private readonly env: RuntimeEnvironment;
  private readonly loader: PluginLoader;
  private layer: PluginLayerView | undefined;
  private module: PluginModule | undefined;
  private order = 0;
  private mounted = false;
  private cleanups: Array<() => void> = [];
  private busUnsubscribes: Array<() => void> = [];
  private runtimeActions = new Map<string, RuntimePluginAction>();
  private workAreaTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingWorkArea: Rect | null | undefined;
  private lastWorkAreaAt = 0;
  private updating = false;
  private updateQueued = false;
  /** 装载代次：卸载 / 重载会使其自增，用于丢弃过期的异步装载结果。 */
  private mountGeneration = 0;

  constructor(env: RuntimeEnvironment, id: string, entry: string | undefined, loader: PluginLoader) {
    this.env = env;
    this.id = id;
    this.entry = entry;
    this.loader = loader;
  }

  get displayName(): string {
    return this.manifest?.name ?? this.id;
  }

  /** 已拥有渲染层时绑定层并同步顺序 / 工作区域。 */
  attachLayer(layer: PluginLayerView): void {
    this.layer = layer;
    layer.setOrder(this.order);
    if (this.state === 'ready' || this.state === 'degraded' || this.state === 'missing') {
      layer.setWorkArea(this.manifest?.workArea);
    }
    if (this.state === 'degraded' || this.state === 'missing') {
      this.renderErrorCard();
    }
  }

  setOrder(order: number): void {
    this.order = order;
    this.layer?.setOrder(order);
  }

  /** 装载并挂载插件。所有异常在此收敛，不向宿主抛出。 */
  async loadAndMount(layer: PluginLayerView, order: number, options: MountOptions = {}): Promise<void> {
    const generation = (this.mountGeneration += 1);
    this.layer = layer;
    this.order = order;
    layer.setOrder(order);
    layer.setWorkArea(options.manifestHint?.workArea ?? this.manifest?.workArea);
    this.setState('loading');

    let loaded: LoadedPlugin;
    try {
      if (options.preloaded) {
        loaded = options.preloaded;
      } else if (this.entry) {
        loaded = await this.loader.load(this.entry, { force: options.forceLoad });
      } else {
        throw new Error('插件缺少入口地址');
      }
    } catch (error) {
      if (generation !== this.mountGeneration) return;
      this.degrade(error, 'missing');
      return;
    }
    // 装载期间被禁用 / 卸载 / 重载：丢弃本次结果。
    if (generation !== this.mountGeneration) return;

    if (options.requiredIdentifier && (loaded.manifest.id !== this.id || !loaded.manifest.identifiers.includes(options.requiredIdentifier))) {
      this.degrade('插件入口与已安装的登录清单不符', 'missing');
      return;
    }
    if (loaded.manifest.id !== this.id) {
      console.error(
        `[startpage] 插件列表 ID（${this.id}）与清单 ID（${loaded.manifest.id}）不一致，按列表 ID 处理`,
      );
    }
    this.manifest =
      loaded.manifest.id === this.id ? loaded.manifest : { ...loaded.manifest, id: this.id };
    this.module = loaded.module;
    layer.setWorkArea(this.manifest.workArea);

    try {
      const ctx = this.createContext();
      await this.module.mount?.(layer.container, ctx);
    } catch (error) {
      if (generation !== this.mountGeneration) return;
      this.degrade(error, 'degraded');
      return;
    }

    // 挂载期间被卸载：立即清理刚建立的插件副作用，避免悬挂在已移除的层中。
    if (generation !== this.mountGeneration) {
      try {
        await loaded.module.unmount?.();
      } catch (error) {
        console.error(`[startpage] 插件 ${this.id} 卸载异常`, error);
      }
      this.runCleanups();
      return;
    }

    // mount 期间插件可能已调用 ctx.fail 自行降级，不再提升为 ready。
    if (this.state !== 'loading') return;
    this.mounted = true;
    this.error = undefined;
    layer.clearErrorCard();
    this.setState('ready');
  }

  /** 通知插件更新。同一时刻只执行一次，避免插件在 update 中写配置造成递归。 */
  async update(order: number): Promise<void> {
    this.setOrder(order);
    if (!this.mounted || this.state !== 'ready' || !this.module) return;
    if (this.updating) {
      this.updateQueued = true;
      return;
    }
    this.updating = true;
    try {
      do {
        this.updateQueued = false;
        const ctx = this.createContext();
        try {
          await this.module.update?.(ctx);
        } catch (error) {
          this.degrade(error, 'degraded');
          break;
        }
        if (this.state !== 'ready') break;
      } while (this.updateQueued);
    } finally {
      this.updating = false;
    }
  }

  /** 卸载：调用插件 `unmount`（异常只记录），执行清理函数并移除层内容引用。 */
  async unmount(reason: PluginUnmountReason): Promise<void> {
    // 使任何进行中的异步装载失效。
    this.mountGeneration += 1;
    if (this.module && this.mounted) {
      try {
        await this.module.unmount?.();
      } catch (error) {
        console.error(`[startpage] 插件 ${this.id} unmount 异常（${reason}）`, error);
      }
    }
    this.mounted = false;
    this.module = undefined;
    this.runCleanups();
    this.cancelWorkAreaTimer();
    this.error = undefined;
    this.workArea = null;
    this.state = 'idle';
  }

  /** 动态工作区域上报：视口收敛 + 200ms 节流，仅用于展示与调试。 */
  reportWorkArea(rect: Rect | null): void {
    const viewport =
      typeof window === 'undefined'
        ? { width: 0, height: 0 }
        : { width: window.innerWidth, height: window.innerHeight };
    const normalized = normalizeWorkAreaRect(rect, viewport);
    const now = Date.now();
    const elapsed = now - this.lastWorkAreaAt;
    if (elapsed >= WORK_AREA_THROTTLE_MS) {
      this.commitWorkArea(normalized);
      return;
    }
    this.pendingWorkArea = normalized;
    if (this.workAreaTimer) return;
    this.workAreaTimer = setTimeout(() => {
      this.workAreaTimer = null;
      const pending = this.pendingWorkArea;
      this.pendingWorkArea = undefined;
      if (pending !== undefined) this.commitWorkArea(pending);
    }, WORK_AREA_THROTTLE_MS - elapsed);
  }

  private commitWorkArea(rect: Rect | null): void {
    this.lastWorkAreaAt = Date.now();
    this.workArea = rect;
  }

  private cancelWorkAreaTimer(): void {
    if (this.workAreaTimer) {
      clearTimeout(this.workAreaTimer);
      this.workAreaTimer = null;
    }
    this.pendingWorkArea = undefined;
  }

  private setState(state: PluginRunState): void {
    this.state = state;
    this.env.notifyState();
  }

  private degrade(error: unknown, state: 'missing' | 'degraded'): void {
    this.state = state;
    this.error = { message: errorMessage(error), at: Date.now() };
    this.mounted = false;
    this.module = undefined;
    this.runCleanups();
    this.cancelWorkAreaTimer();
    this.renderErrorCard();
    this.env.notifyState();
  }

  private renderErrorCard(): void {
    if (!this.layer) return;
    const missing = this.state === 'missing';
    this.layer.showErrorCard({
      title: missing
        ? `插件「${this.displayName}」加载失败`
        : `插件「${this.displayName}」运行异常`,
      message: this.error?.message ?? '未知错误',
      hint: missing
        ? '插件入口不可达或模块校验失败，列表已保留占位，可重试或卸载。'
        : '该插件已被隔离，不影响其他插件与系统层。',
      actions: isBaseLayerPlugin(this.id)
        ? [{ label: '禁用', onClick: () => this.env.disablePlugin(this.id) }]
        : [
            { label: '禁用', onClick: () => this.env.disablePlugin(this.id) },
            { label: '卸载', danger: true, onClick: () => this.env.uninstallPlugin(this.id) },
          ],
    });
  }

  private registerCleanup(fn: () => void): void {
    if (typeof fn === 'function') this.cleanups.push(fn);
  }

  getRuntimeAction(actionId: string): RuntimePluginAction | undefined {
    return this.runtimeActions.get(actionId);
  }

  hasActionHandler(actionId: string): boolean {
    return Boolean(this.runtimeActions.get(actionId)?.onClick || this.module?.onAction);
  }

  async invokeAction(invocation: PluginActionInvocation): Promise<PluginActionResult | null> {
    const registered = this.runtimeActions.get(invocation.actionId);
    if (registered?.onClick) {
      return normalizeActionReturn(await registered.onClick(invocation));
    }
    if (this.module?.onAction) {
      return normalizeActionReturn(await this.module.onAction(invocation, this.createContext()));
    }
    return null;
  }

  private runCleanups(): void {
    if (this.runtimeActions.size > 0) {
      this.runtimeActions.clear();
      this.env.syncPluginActions(this.id, []);
    }
    const cleanups = this.cleanups.splice(0).reverse();
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch (error) {
        console.error(`[startpage] 插件清理函数异常（${this.id}）`, error);
      }
    }
    for (const off of this.busUnsubscribes.splice(0)) {
      try {
        off();
      } catch (error) {
        console.error(`[startpage] 插件事件退订异常（${this.id}）`, error);
      }
    }
  }

  private createContext(): PluginContext {
    const pluginId = this.id;
    const manifest =
      this.manifest ?? ({ id: pluginId, name: pluginId, version: '0.0.0', identifiers: [] } as PluginManifest);
    const config: Readonly<PluginConfig> = Object.freeze({ ...this.env.getConfig(pluginId) });
    const scopedBus = this.env.bus.scope((off) => this.busUnsubscribes.push(off));
    const bus: EventBus = {
      on: scopedBus.on,
      // 登录提交只送达宿主，不向任何插件订阅者分发密码。
      emit: (event, payload) => event === LOGIN_SUBMIT_EVENT ? this.env.submitLogin(this, payload) : scopedBus.emit(event, payload),
    };
    const canUseStorage = (manifest.permissions ?? []).includes(PLUGIN_STORAGE_PERMISSION);
    const actions: PluginActionsAccess = {
      register: (action) => {
        if (!action || typeof action.id !== 'string' || !action.id.trim()) {
          throw new Error('动作 id 必填');
        }
        const normalized: RuntimePluginAction = { ...action, id: action.id.trim() };
        this.runtimeActions.set(normalized.id, normalized);
        this.env.syncPluginActions(pluginId, [...this.runtimeActions.values()]);
        return () => {
          if (this.runtimeActions.get(normalized.id) === normalized) {
            this.runtimeActions.delete(normalized.id);
            this.env.syncPluginActions(pluginId, [...this.runtimeActions.values()]);
          }
        };
      },
      set: (items) => {
        this.runtimeActions.clear();
        for (const item of items) {
          if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
          const normalized: RuntimePluginAction = { ...item, id: item.id.trim() };
          this.runtimeActions.set(normalized.id, normalized);
        }
        this.env.syncPluginActions(pluginId, [...this.runtimeActions.values()]);
      },
      remove: (actionId) => {
        if (!this.runtimeActions.delete(actionId)) return;
        this.env.syncPluginActions(pluginId, [...this.runtimeActions.values()]);
      },
      clear: () => {
        if (this.runtimeActions.size === 0) return;
        this.runtimeActions.clear();
        this.env.syncPluginActions(pluginId, []);
      },
    };

    return {
      pluginId,
      manifest,
      order: this.order,
      config,
      setConfig: (patch: PluginConfig) => this.env.saveConfig(pluginId, patch),
      backend: {
        request: (route: string, init?: RequestInit) =>
          fetch(`/api/plugins/${encodeURIComponent(pluginId)}/backend/${route.replace(/^\/+/, '')}`, {
            ...init,
            credentials: 'same-origin',
          }),
      },
      data: {
        nav: {
          read: () => this.env.getNav(),
          write: (next: NavData) => this.env.writeNavAs(pluginId, next),
          update: (updater) => this.env.updateNavAs(pluginId, updater),
          canWrite: () => this.env.canWriteNav(pluginId),
          getWriteLockHolder: () => this.env.getNavWriteLockHolder(),
          onChange: (listener: () => void) => {
            const off = this.env.onNavChange(listener);
            this.registerCleanup(off);
            return off;
          },
        },
        settings: {
          read: () => this.env.getSettingsData(),
          getOwn: () => this.env.getOwnSettings(pluginId),
          writeOwn: (patch: PluginConfig) => this.env.writeOwnSettings(pluginId, patch),
          isEffective: () => this.env.isSettingsEffective(pluginId),
          onChange: (listener: () => void) => {
            const off = this.env.onSettingsChange(listener);
            this.registerCleanup(off);
            return off;
          },
        },
        storage: {
          read: () =>
            canUseStorage
              ? this.env.readPluginStorage(pluginId)
              : Promise.resolve({ ok: false, reason: 'no-permission' as const }),
          write: (data: PluginConfig) =>
            canUseStorage
              ? this.env.writePluginStorage(pluginId, data)
              : Promise.resolve({ ok: false, reason: 'no-permission' as const }),
        },
      },
      bus,
      actions,
      style: {
        setSettingsTokens: (tokens: Record<string, string>) =>
          this.env.setSettingsStyleTokens(pluginId, tokens),
        clearSettingsTokens: () => this.env.clearSettingsStyleTokens(pluginId),
        canWrite: () => this.env.canWriteSettingsStyle(pluginId),
        getWriteLockHolder: () => this.env.getSettingsStyleLockHolder(),
      },
      reportWorkArea: (rect: Rect | null) => this.reportWorkArea(rect),
      theme: {
        get: () => this.env.getTheme(),
        onChange: (listener: (theme: ThemeName) => void) => {
          const off = this.env.onThemeChange(listener);
          this.registerCleanup(off);
          return off;
        },
      },
      openSettings: (panel?: SettingsPanelId, options?: OpenSettingsOptions) =>
        this.env.openSettings(panel, options),
      closeSettings: () => this.env.closeSettings(),
      toast: (message: string, tone?: 'info' | 'success' | 'warn' | 'error') =>
        this.env.toast(message, tone),
      onCleanup: (fn: () => void) => this.registerCleanup(fn),
      fail: (error: unknown) => this.degrade(error, 'degraded'),
      log: (...args: unknown[]) => console.log(`[plugin:${pluginId}]`, ...args),
    };
  }
}
