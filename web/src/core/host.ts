/**
 * 核心宿主：`StartpageHost` 的实现。
 *
 * 职责：
 * - 维护服务端状态（插件列表、私有配置、导航数据）与宿主状态；
 * - 计算标识冲突与 `data.nav` 写权；
 * - 编排插件运行时（装载 / 挂载 / 更新 / 卸载 / 降级）；
 * - 主题、安全模式、系统层设置入口、鉴权与恢复通道。
 *
 * 系统层界面只依赖 `StartpageHost` 接口；插件只依赖 `PluginContext`。
 */
import {
  ApiError,
  APP_VERSION,
  createDefaultPlugins,
  SAFE_MODE_STORAGE_KEY,
  cloneNavData,
  createDefaultNav,
  findBuiltin,
  isBaseLayerPlugin,
  isSafeHref,
  mergePluginInfo,
  pluginInfoFromManifest,
  validateNavData,
} from '@shared';
import type {
  AuthState,
  LoginSubmission,
  ConflictReport,
  GlobalConfigPackage,
  HostState,
  ImportMode,
  ImportResult,
  InstallResult,
  NavData,
  NavWriteResult,
  OpenSettingsOptions,
  PluginActionInvocation,
  PluginActionPlacement,
  PluginActionResult,
  PluginActionSpec,
  PluginArchiveUpload,
  PluginConfig,
  PluginEntry,
  PluginManifest,
  PluginOrigin,
  PluginRuntimeView,
  PluginToolbarActionView,
  PluginUpdateResult,
  PluginUnmountReason,
  RepositoryInstallResult,
  RepositoryPreview,
  RuntimePluginAction,
  ServerState,
  SettingsPanelId,
  StartpageApi,
  StartpageHost,
  SystemLayerHandle,
  ThemeName,
  SettingsStyleResult,
  SettingsPackage,
  NavPackage,
  SettingsDataSnapshot,
  PluginSettingsView,
  SettingsWriteResult,
  PluginSettingsStateView,
  PluginSettingsEntryView,
  PluginStorageReadResult,
  PluginStorageWriteResult,
} from '@shared';
import { DATA_SETTINGS_PERMISSION } from '@shared';
import { PluginEventBus } from './bus';
import { detectConflicts, type ConflictPluginInput } from './conflicts';
import { HttpStartpageApi } from './http';
import { LayerStack } from './layers';
import { createPluginLoader, type PluginLoader } from './loader';
import { decideNavWrite } from './nav-access';
import { clearNavPreview, saveNavPreview, showNavPreview } from './nav-preview';
import { movePlugin, reorderPlugins } from './order';
import { PluginRuntime, type RuntimeEnvironment } from './runtime';
import { resolveSafeMode, shouldLoadPlugin } from './safe-mode';
import { SettingsStyleController } from './settings-style';
import { ThemeController } from './theme';
import { ToastLayer } from './toast';

export type HostPhase = HostState['phase'];

export interface StartpageHostOptions {
  api: StartpageApi;
  /** 核心挂载根节点，默认 `#app`。 */
  root?: HTMLElement;
  /** 覆盖存储；传 null 表示禁用持久化。默认使用 `localStorage`。 */
  storage?: Storage | null;
  /** 覆盖插件加载器，便于测试。 */
  loader?: PluginLoader;
  /** 覆盖 document，便于测试。 */
  document?: Document;
  /** 覆盖 fetch（用于默认插件加载器）。 */
  fetchImpl?: typeof fetch;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

/** 预览结果的仓库地址（含引用），用于记录原始安装输入。 */
function repositorySource(preview: RepositoryPreview): string {
  return repositorySourceFor({
    kind: 'git',
    source: preview.repository.url,
    repo: preview.repository.url,
    ...(preview.repository.ref ? { ref: preview.repository.ref } : {}),
  });
}

/** 由安装来源记录还原可重新拉取的仓库地址。 */
function repositorySourceFor(origin: PluginOrigin): string {
  if (!origin.repo) return origin.source;
  return origin.ref ? `${origin.repo}#${origin.ref}` : origin.repo;
}

/** 推断插件安装来源；旧数据缺少 `origin` 时按来源字符串兼容。 */
function originOfEntry(entry: PluginEntry): PluginOrigin | undefined {
  if (entry.origin) return entry.origin;
  if (entry.source === 'builtin' || findBuiltin(entry.id)) {
    return { kind: 'builtin', source: 'builtin' };
  }
  if (/^https?:\/\//i.test(entry.source)) {
    return { kind: 'url', source: entry.source };
  }
  return undefined;
}

function resolveStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function resolveLocationSearch(): string {
  try {
    return typeof globalThis.location === 'undefined' ? '' : globalThis.location.search;
  } catch {
    return '';
  }
}

/** 根节点缺失时补建 `#app`，保证启动流程不会因宿主页面结构缺失而失败。 */
function ensureRoot(documentImpl: Document): HTMLElement {
  const existing = documentImpl.getElementById('app');
  if (existing) return existing;
  const root = documentImpl.createElement('div');
  root.id = 'app';
  documentImpl.body.appendChild(root);
  return root;
}

function toSerializableActionSpec(
  action: PluginActionSpec | RuntimePluginAction,
  defaultPlacements: PluginActionPlacement[],
): PluginActionSpec {
  const spec: PluginActionSpec = {
    id: action.id,
    label: action.label,
    placements: action.placements && action.placements.length > 0
      ? [...action.placements]
      : [...defaultPlacements],
  };
  if (action.description) spec.description = action.description;
  if (action.tone) spec.tone = action.tone;
  if (action.icon) spec.icon = action.icon;
  if (action.confirm !== undefined) spec.confirm = action.confirm;
  if (action.busyLabel) spec.busyLabel = action.busyLabel;
  if (action.backendRoute) spec.backendRoute = action.backendRoute;
  if (action.method) spec.method = action.method;
  if (action.openUrl) spec.openUrl = action.openUrl;
  if (action.openSettings !== undefined) spec.openSettings = action.openSettings;
  if (action.closeSettingsAfter) spec.closeSettingsAfter = true;
  if (action.disabled) spec.disabled = true;
  if (action.active) spec.active = true;
  if (action.badge) spec.badge = action.badge;
  return spec;
}

export class StartpageHostRuntime implements StartpageHost, RuntimeEnvironment {
  private readonly api: StartpageApi;
  private readonly root: HTMLElement;
  private readonly documentImpl: Document;
  private readonly storage: Storage | null;
  private readonly previewStorage: Storage | null;
  private readonly fetchImpl: typeof fetch | undefined;
  private removePreview?: () => void;
  private readonly loader: PluginLoader;
  private readonly layers: LayerStack;
  private readonly toasts: ToastLayer;
  private readonly theme: ThemeController;
  /** 设置页样式令牌控制器（`style.settings` 权限）。 */
  private readonly settingsStyle: SettingsStyleController;

  /** 全局事件总线，插件通过 `ctx.bus` 的受控视图访问。 */
  readonly bus = new PluginEventBus();

  private readonly runtimes = new Map<string, PluginRuntime>();
  private readonly runtimeActions = new Map<string, RuntimePluginAction[]>();
  private readonly listeners = new Set<(state: HostState) => void>();
  private readonly navListeners = new Set<() => void>();
  private readonly settingsListeners = new Set<() => void>();

  private serverState: ServerState | null = null;
  /** 首次启动的一次性状态；旧鉴权轮次不得复用。 */
  private bootstrapState?: { generation: number; state: ServerState };
  private phase: HostPhase = 'booting';
  private auth: AuthState = { required: false, authenticated: false, method: 'none' };
  private safeMode = false;
  private started = false;
  private error: string | undefined;
  private systemLayer: SystemLayerHandle | null = null;
  private authGeneration = 0;
  private updateAllScheduled = false;

  constructor(options: StartpageHostOptions) {
    this.api = options.api;
    this.documentImpl = options.document ?? document;
    this.root = options.root ?? ensureRoot(this.documentImpl);
    this.storage = options.storage === undefined ? resolveStorage() : options.storage;
    this.fetchImpl = options.fetchImpl;
    try { this.previewStorage = this.documentImpl.defaultView?.sessionStorage ?? null; }
    catch { this.previewStorage = null; }
    this.theme = new ThemeController({ storage: this.storage, document: this.documentImpl });
    // 构造即应用主题，尽量在首屏渲染前完成，避免闪烁。
    this.theme.init();
    this.settingsStyle = new SettingsStyleController({ document: this.documentImpl });
    this.loader = options.loader ?? createPluginLoader(options.fetchImpl);
    this.layers = new LayerStack(this.root);
    this.toasts = new ToastLayer(this.root, this.documentImpl);
  }

  // ---------------------------------------------------------------- 状态

  getState(): HostState {
    const conflicts = this.currentConflicts();
    const plugins = (this.serverState?.plugins ?? []).map((entry, order) =>
      this.toRuntimeView(entry, order, conflicts),
    );
    const toolbarActions: PluginToolbarActionView[] = [];
    for (const plugin of plugins) {
      if (!plugin.enabled) continue;
      for (const action of plugin.actions ?? []) {
        if (!action.placements?.includes('toolbar')) continue;
        toolbarActions.push({
          ...action,
          pluginId: plugin.id,
          pluginName: plugin.name,
        });
      }
    }
    const state: HostState = {
      phase: this.phase,
      auth: { ...this.auth },
      plugins,
      conflicts,
      safeMode: this.safeMode,
      theme: this.theme.get(),
      version: this.serverState?.meta.version ?? APP_VERSION,
      settings: this.buildSettingsView(),
      ...(toolbarActions.length > 0 ? { toolbarActions } : {}),
    };
    if (this.error) state.error = this.error;
    return state;
  }

  private mergedActionsFor(
    pluginId: string,
    manifest: PluginManifest | undefined,
  ): PluginActionSpec[] {
    const byId = new Map<string, PluginActionSpec>();
    for (const action of manifest?.actions ?? []) {
      const spec = toSerializableActionSpec(action, ['plugins-row']);
      byId.set(spec.id, spec);
    }
    for (const action of this.runtimeActions.get(pluginId) ?? []) {
      const spec = toSerializableActionSpec(action, ['plugins-row']);
      byId.set(spec.id, spec);
    }
    return [...byId.values()];
  }

  private settingsActionsFor(
    pluginId: string,
    manifest: PluginManifest | undefined,
  ): PluginActionSpec[] {
    const byId = new Map<string, PluginActionSpec>();
    for (const action of manifest?.settings?.actions ?? []) {
      const spec = toSerializableActionSpec(action, ['settings-footer']);
      byId.set(spec.id, spec);
    }
    for (const action of this.mergedActionsFor(pluginId, manifest)) {
      if (
        action.placements?.includes('settings-header') ||
        action.placements?.includes('settings-footer')
      ) {
        byId.set(action.id, action);
      }
    }
    return [...byId.values()];
  }

  /** 构造设置数据视图：包含所有插件设置项与孤立项。 */
  private buildSettingsView(): PluginSettingsStateView {
    const state = this.serverState;
    if (!state) return { pluginOrder: [], entries: [] };
    const settings = state.settings;
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const id of [
      ...settings.pluginOrder,
      ...state.plugins.map((plugin) => plugin.id),
      ...Object.keys(settings.pluginSettings),
    ]) {
      if (seen.has(id)) continue;
      seen.add(id);
      ordered.push(id);
    }
    const entries: PluginSettingsEntryView[] = [];
    for (const id of ordered) {
      const entry = settings.pluginSettings[id];
      const plugin = state.plugins.find((item) => item.id === id);
      const manifest = this.runtimes.get(id)?.manifest ?? plugin?.manifest;
      const permissions = manifest?.permissions ?? [];
      const hasSettingsPermission = permissions.includes(DATA_SETTINGS_PERMISSION);
      const settingsActions = plugin ? this.settingsActionsFor(id, manifest) : [];
      if (!entry && (!plugin || (!manifest?.settings && settingsActions.length === 0 && !hasSettingsPermission))) {
        continue;
      }
      const name = manifest?.name ?? findBuiltin(id)?.name ?? id;
      const view: PluginSettingsEntryView = {
        pluginId: id,
        name,
        exists: Boolean(plugin),
        pluginEnabled: Boolean(plugin?.enabled),
        enabled: entry ? entry.enabled : true,
        data: entry ? { ...entry.data } : {},
      };
      if (manifest?.settings) view.schema = manifest.settings;
      if (settingsActions.length > 0) view.actions = settingsActions;
      if (hasSettingsPermission) view.hasSettingsPermission = true;
      if (plugin?.backend) view.hasBackend = true;
      entries.push(view);
    }
    return { pluginOrder: [...settings.pluginOrder], entries };
  }

  subscribe(listener: (state: HostState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    // 保持设置页样式令牌的写权归属与最新状态一致；持有者变化会清除旧令牌。
    this.settingsStyle.syncMounters(this.currentConflicts().settingsStyleMounters);
    const state = this.getState();
    for (const listener of [...this.listeners]) {
      try {
        listener(state);
      } catch (error) {
        console.error('[startpage] 宿主状态监听器异常', error);
      }
    }
  }

  private toRuntimeView(
    entry: PluginEntry,
    order: number,
    conflicts: ConflictReport,
  ): PluginRuntimeView {
    const runtime = this.runtimes.get(entry.id);
    const manifest: PluginManifest | undefined = runtime?.manifest ?? entry.manifest;
    const builtin = findBuiltin(entry.id);
    const view: PluginRuntimeView = {
      id: entry.id,
      name: manifest?.name ?? builtin?.name ?? entry.id,
      version: manifest?.version ?? (builtin ? APP_VERSION : '0.0.0'),
      enabled: entry.enabled,
      order,
      source: entry.source,
      identifiers: this.identifiersFor(entry),
      permissions: [...(manifest?.permissions ?? [])],
      state: runtime?.state ?? (entry.enabled ? 'idle' : 'disabled'),
      hasNavWriteLock: entry.enabled && conflicts.navMounters.includes(entry.id),
      hasSettingsStyleWriteLock:
        entry.enabled && conflicts.settingsStyleMounters.includes(entry.id),
      baseLayer: isBaseLayerPlugin(entry.id),
      dynamicWorkArea: manifest?.dynamicWorkArea === true,
    };
    const info = mergePluginInfo(pluginInfoFromManifest(manifest), entry.info);
    if (info) view.info = info;
    if (entry.origin) view.origin = { ...entry.origin };
    if (info?.description) view.description = info.description;
    else if (manifest?.description) view.description = manifest.description;
    if (entry.entry) view.entry = entry.entry;
    if (entry.backend) view.backend = entry.backend;
    if (manifest?.workArea) view.workArea = manifest.workArea;
    if (runtime?.error) view.error = { ...runtime.error };
    const actions = this.mergedActionsFor(entry.id, manifest);
    if (actions.length > 0) view.actions = actions;
    const settingsActions = this.settingsActionsFor(entry.id, manifest);
    const hasSettingsData = Object.keys(this.serverState?.settings.pluginSettings[entry.id]?.data ?? {}).length > 0;
    if (
      manifest?.settings ||
      settingsActions.length > 0 ||
      view.permissions.includes(DATA_SETTINGS_PERMISSION) ||
      hasSettingsData
    ) {
      view.hasSettings = true;
    }
    return view;
  }

  private identifiersFor(entry: PluginEntry): string[] {
    const builtin = findBuiltin(entry.id);
    return builtin ? [builtin.identifier] : this.runtimes.get(entry.id)?.manifest?.identifiers ?? entry.manifest?.identifiers ?? [];
  }

  private permissionsFor(entry: PluginEntry): string[] {
    return this.runtimes.get(entry.id)?.manifest?.permissions ?? entry.manifest?.permissions ?? [];
  }

  private conflictInputs(): ConflictPluginInput[] {
    return (this.serverState?.plugins ?? []).map((entry) => ({
      id: entry.id,
      enabled: entry.enabled,
      identifiers: this.identifiersFor(entry),
      permissions: this.permissionsFor(entry),
    }));
  }

  private currentConflicts(): ConflictReport {
    return detectConflicts(this.conflictInputs());
  }

  private orderOf(pluginId: string): number {
    const index = this.serverState?.plugins.findIndex((plugin) => plugin.id === pluginId) ?? -1;
    return index < 0 ? 0 : index;
  }

  private requireState(): ServerState {
    if (!this.serverState) throw new Error('宿主状态尚未加载');
    return this.serverState;
  }

  private requireEntry(pluginId: string): PluginEntry {
    const entry = this.requireState().plugins.find((plugin) => plugin.id === pluginId);
    if (!entry) throw new Error(`插件不存在：${pluginId}`);
    return entry;
  }

  private dismissPreview(): void {
    this.removePreview?.();
    this.removePreview = undefined;
  }

  private rememberNav(): void {
    const scope = this.auth.navPreviewScope;
    if (scope && this.auth.authenticated && this.serverState && !this.safeMode)
      saveNavPreview(this.previewStorage, scope, this.serverState);
  }

  private applyServerState(state: ServerState): void {
    if (this.phase === 'auth-required') return; // 丢弃锁屏前发出的请求的迟到响应。
    const orderedPlugins = reorderPlugins(
      state.plugins,
      state.plugins.map((entry) => entry.id),
    );
    this.serverState = {
      meta: { ...state.meta },
      plugins: orderedPlugins.map((entry) => ({
        ...entry,
        ...(entry.manifest ? { manifest: { ...entry.manifest } } : {}),
      })),
      settings: {
        version: state.settings.version,
        pluginOrder: [...state.settings.pluginOrder],
        pluginSettings: Object.fromEntries(
          Object.entries(state.settings.pluginSettings).map(([id, entry]) => [
            id,
            { enabled: entry.enabled, data: { ...entry.data } },
          ]),
        ),
      },
      nav: cloneNavData(state.nav),
    };
    this.rememberNav();
    this.notify();
  }

  /**
   * 统一包裹 API 调用：401 时切换登录流程并继续抛出，由调用方决定如何反馈。
   */
  private async request<T>(operation: () => Promise<T>): Promise<T> {
    const generation = this.authGeneration;
    try {
      return await operation();
    } catch (error) {
      if (generation === this.authGeneration && error instanceof ApiError && error.status === 401) this.handleUnauthorized();
      throw error;
    }
  }

  // ---------------------------------------------------------------- 启动与鉴权

  /** 读取鉴权状态与安全模式；需要登录时 phase 进入 auth-required。 */
  async init(): Promise<void> {
    const generation = this.authGeneration;
    this.bootstrapState = undefined;
    this.safeMode = resolveSafeMode(this.storage, resolveLocationSearch());
    this.phase = 'booting';
    this.error = undefined;
    this.notify();
    try {
      const result = this.api.bootstrap
        ? await this.api.bootstrap()
        : { auth: await this.api.authStatus(), state: undefined };
      if (generation !== this.authGeneration) return;
      this.auth = result.auth;
      if (result.auth.authenticated && result.state) this.bootstrapState = { generation, state: result.state };
    } catch (error) {
      if (generation !== this.authGeneration) return;
      this.phase = 'fatal';
      this.error = `获取启动状态失败：${errorMessage(error)}`;
      this.notify();
      throw error;
    }
    if (this.auth.required && !this.auth.authenticated) await this.enterLocked(this.auth);
    else this.notify();
  }

  /** 拉取服务端状态并装载全部可运行插件，成功后 phase 进入 ready。 */
  async start(): Promise<void> {
    if (this.started || this.phase === 'auth-required') return;
    const generation = this.authGeneration;
    this.phase = 'booting';
    this.error = undefined;
    this.notify();
    try {
      const scope = this.auth.navPreviewScope;
      if (!this.safeMode && this.auth.authenticated && scope) {
        this.dismissPreview();
        this.removePreview = showNavPreview(this.root, this.previewStorage, scope);
      }
      const initial = this.bootstrapState;
      this.bootstrapState = undefined;
      const state = initial?.generation === generation ? initial.state : await this.api.getState();
      if (generation !== this.authGeneration) return;
      this.applyServerState(state);
      if (!state.plugins.some(entry => entry.enabled && entry.id === 'builtin-nav' && entry.entry === '/plugins/builtin-nav.js')) this.dismissPreview();
      await this.syncRuntimes();
      if (generation !== this.authGeneration) return;
      this.started = true;
      this.phase = 'ready';
      this.notify();
    } catch (error) {
      if (generation !== this.authGeneration) return;
      if (error instanceof ApiError && error.status === 401) {
        this.handleUnauthorized();
      } else {
        this.phase = 'fatal';
        this.error = `启动失败：${errorMessage(error)}`;
        this.notify();
      }
      throw error;
    } finally {
      if (generation === this.authGeneration) this.dismissPreview();
    }
  }

  /** 401 统一处理入口（HTTP 客户端与主流程均可调用）。 */
  private async enterLocked(auth?: AuthState): Promise<void> {
    this.bootstrapState = undefined;
    this.dismissPreview();
    clearNavPreview(this.previewStorage);
    const generation = ++this.authGeneration;
    this.phase = 'auth-required';
    this.started = false;
    this.error = undefined;
    this.serverState = null;
    this.auth = auth ?? { ...this.auth, authenticated: false };
    this.systemLayer?.destroy();
    this.detachSystemLayer();
    await this.teardownRuntimes();
    try {
      const status = auth ?? await this.api.authStatus();
      if (generation !== this.authGeneration) return;
      this.auth = status;
    } catch (error) {
      if (generation !== this.authGeneration) return;
      console.warn('[startpage] 无法读取登录插件列表', error);
    }
    await this.syncRuntimes();
  }

  handleUnauthorized(): void {
    if (this.phase !== 'auth-required') void this.enterLocked();
  }

  private async teardownRuntimes(): Promise<void> {
    const runtimes = [...this.runtimes.values()];
    this.runtimes.clear();
    this.runtimeActions.clear();
    await Promise.allSettled(runtimes.map((runtime) => runtime.unmount('shutdown')));
    this.layers.clear();
    this.notify();
  }

  async login(password: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const generation = this.authGeneration;
      const auth = await this.api.login(password);
      if (generation !== this.authGeneration || !auth.authenticated) return { ok: false, error: '登录会话已失效，请重试' };
      if (this.phase === 'auth-required') {
        // 用启动所需的同源请求确认 Cookie 已生效，失败时保留登录表单。
        let state: ServerState;
        try {
          state = await this.api.getState();
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) {
            return { ok: false, error: '密码已验证，但会话未生效。请确认浏览器允许此站点使用 Cookie。' };
          }
          throw error;
        }
        if (generation !== this.authGeneration) return { ok: false, error: '登录会话已失效，请重试' };
        this.bootstrapState = { generation: ++this.authGeneration, state };
        this.phase = 'booting';
        await this.teardownRuntimes();
      }
      this.auth = auth;
      this.error = undefined;
      this.notify();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async logout(): Promise<void> {
    await this.api.logout();
    ++this.authGeneration;
    this.dismissPreview();
    clearNavPreview(this.previewStorage);
    this.started = false;
    await this.teardownRuntimes();
    // 以服务端鉴权状态为准：仍有密码时进入登录流程；未启用密码时直接重新装载。
    try {
      this.auth = await this.api.authStatus();
    } catch {
      this.auth = { ...this.auth, authenticated: false };
    }
    if (this.auth.required && !this.auth.authenticated) {
      await this.enterLocked(this.auth);
      return;
    }
    this.phase = 'booting';
    this.notify();
    try {
      await this.start();
    } catch {
      // start 内部已记录失败原因（401 时进入 auth-required）。
    }
  }

  async refreshAuth(): Promise<AuthState> {
    this.auth = await this.request(() => this.api.authStatus());
    if (this.auth.required && !this.auth.authenticated) {
      if (this.phase !== 'auth-required') await this.enterLocked(this.auth);
    } else if (this.phase === 'auth-required') {
      this.phase = 'booting';
    }
    this.notify();
    return this.auth;
  }

  async setPassword(password: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.request(() => this.api.setPassword(password));
      this.auth = await this.request(() => this.api.authStatus());
      this.notify();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  // ---------------------------------------------------------------- 插件列表

  async setOrder(ids: string[]): Promise<void> {
    const state = this.requireState();
    await this.persistPlugins(reorderPlugins(state.plugins, ids));
  }

  async move(pluginId: string, delta: -1 | 1): Promise<void> {
    const state = this.requireState();
    await this.persistPlugins(movePlugin(state.plugins, pluginId, delta));
  }

  private async persistPlugins(plugins: PluginEntry[]): Promise<void> {
    const state = await this.request(() => this.api.putPlugins(plugins));
    this.applyServerState(state);
    if (this.started) await this.syncRuntimes();
    this.notify();
  }

  async setEnabled(pluginId: string, enabled: boolean): Promise<void> {
    const state = this.requireState();
    if (!state.plugins.some((plugin) => plugin.id === pluginId)) return;
    const plugins = state.plugins.map((plugin) =>
      plugin.id === pluginId ? { ...plugin, enabled } : plugin,
    );
    await this.persistPlugins(plugins);
  }

  async reload(pluginId: string): Promise<void> {
    const entry = this.requireEntry(pluginId);
    if (entry.backend && this.api.reloadBackend) await this.request(() => this.api.reloadBackend!(pluginId));
    if (entry.entry) this.loader.invalidate(entry.entry);
    await this.removeRuntime(pluginId, 'reload');
    this.notify();
    if (this.started) await this.syncRuntimes();
    this.notify();
  }

  async install(
    source: string,
    options: { enabled?: boolean } = {},
  ): Promise<InstallResult> {
    const raw = typeof source === 'string' ? source.trim() : '';
    if (!raw) return { ok: false, error: '安装来源不能为空' };
    try {
      let id: string;
      let entryUrl: string;
      let sourceValue: string;
      let manifest: PluginManifest | undefined;

      if (raw.startsWith('builtin:')) {
        const builtinId = raw.slice('builtin:'.length).trim();
        const builtin = findBuiltin(builtinId);
        if (!builtin) return { ok: false, error: `未知的内置插件：${builtinId || '（空）'}` };
        id = builtin.id;
        entryUrl = builtin.entry;
        sourceValue = 'builtin';
      } else if (/^https?:\/\//i.test(raw)) {
        const mirror = await this.request(() => this.api.mirrorPlugin(raw));
        if (!mirror.ok || !mirror.entry) {
          return { ok: false, error: mirror.error ?? '插件镜像失败' };
        }
        const loaded = await this.loader.load(mirror.entry, { force: true });
        id = loaded.manifest.id;
        entryUrl = mirror.entry;
        sourceValue = raw;
        manifest = loaded.manifest;
      } else if (raw.startsWith('/')) {
        const loaded = await this.loader.load(raw, { force: true });
        id = loaded.manifest.id;
        entryUrl = raw;
        sourceValue = raw;
        manifest = loaded.manifest;
      } else {
        return {
          ok: false,
          error: '来源格式无效：仅支持 builtin:<id>、以 / 开头的同源路径或 http(s) URL',
        };
      }

      const existing = this.requireState().plugins;
      const previous = existing.find((plugin) => plugin.id === id);
      const entry: PluginEntry = {
        id,
        enabled: options.enabled ?? previous?.enabled ?? true,
        source: sourceValue,
        entry: entryUrl,
      };
      if (manifest) entry.manifest = manifest;
      else if (previous?.manifest) entry.manifest = previous.manifest;

      const nextPlugins = [...existing.filter((plugin) => plugin.id !== id), entry];
      const state = await this.request(() => this.api.putPlugins(nextPlugins));
      this.applyServerState(state);
      if (this.started) await this.syncRuntimes();
      this.notify();
      if (!manifest) void this.persistManifestSnapshot(id);
      return { ok: true, id, entry: entryUrl };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  /** 首次安装后把清单元数据写回列表，便于插件缺失时展示占位。 */
  private async persistManifestSnapshot(pluginId: string): Promise<void> {
    const runtime = this.runtimes.get(pluginId);
    const manifest = runtime?.manifest;
    if (!manifest) return;
    try {
      const state = await this.request(() => this.api.patchPlugin(pluginId, { manifest }));
      this.applyServerState(state);
    } catch (error) {
      console.warn('[startpage] 插件清单快照保存失败', error);
    }
  }

  // ---------------------------------------------------------------- 仓库安装与更新

  async previewRepository(source: string): Promise<RepositoryPreview> {
    const raw = typeof source === 'string' ? source.trim() : '';
    if (!raw) throw new Error('仓库地址不能为空');
    return this.api.previewRepository(raw);
  }

  async installRepository(
    preview: RepositoryPreview,
    entryPaths: string[],
  ): Promise<RepositoryInstallResult> {
    const paths = [...new Set((entryPaths ?? []).map((path) => String(path).trim()).filter(Boolean))];
    if (paths.length === 0) {
      return { ok: false, installed: [], errors: ['请选择要安装的插件'] };
    }
    try {
      const response = await this.api.installRepositoryPlugins(preview.token, paths);
      const candidates = new Map(preview.plugins.map((item) => [item.entryPath, item]));
      const installed: string[] = [];
      const errors: string[] = [];
      const entries: PluginEntry[] = [];
      for (const item of response.plugins) {
        const candidate = candidates.get(item.entryPath);
        try {
          const manifest: PluginManifest = item.entry
            ? (await this.loader.load(item.entry, { force: true })).manifest
            : item.manifest ?? { id: item.id, name: item.info?.name ?? candidate?.info.name ?? item.id,
                version: item.info?.version ?? candidate?.info.version ?? '1.0.0', identifiers: [] };
          const expectedId = candidate?.id ?? item.id;
          if (manifest.id !== expectedId) {
            errors.push(
              `${item.entryPath}：清单 ID 为 ${manifest.id}，与仓库索引 ${expectedId} 不一致`,
            );
            continue;
          }
          const existing = this.requireState().plugins.find(
            (plugin) => plugin.id === manifest.id,
          );
          const now = new Date().toISOString();
          const info = mergePluginInfo(
            pluginInfoFromManifest(manifest),
            candidate?.info,
            item.info,
          );
          const origin: PluginOrigin = {
            kind: 'git',
            source: repositorySource(preview),
            repo: preview.repository.url,
            ...(preview.repository.ref ? { ref: preview.repository.ref } : {}),
            path: item.entryPath,
            commit: preview.repository.commit,
            installedAt: existing?.origin?.installedAt ?? now,
            ...(existing ? { updatedAt: now } : {}),
          };
          entries.push({
            id: manifest.id,
            enabled: existing?.enabled ?? true,
            source: origin.source,
            ...(item.entry ? { entry: item.entry } : {}),
            ...(item.backend ? { backend: item.backend } : {}),
            manifest,
            ...(info ? { info } : {}),
            origin,
          });
          installed.push(manifest.id);
        } catch (error) {
          errors.push(`${item.entryPath}：${errorMessage(error)}`);
        }
      }
      if (entries.length > 0) {
        const installedIds = new Set(entries.map((entry) => entry.id));
        const current = this.requireState().plugins;
        const nextPlugins = [
          ...current.filter((plugin) => !installedIds.has(plugin.id)),
          ...entries,
        ];
        const state = await this.request(() => this.api.putPlugins(nextPlugins));
        this.applyServerState(state);
        if (this.started) await this.syncRuntimes();
        this.notify();
      }
      return { ok: errors.length === 0, installed, errors };
    } catch (error) {
      return { ok: false, installed: [], errors: [errorMessage(error)] };
    }
  }

  async uploadPluginArchive(file: File): Promise<PluginArchiveUpload> {
    if (!this.api.uploadPluginArchive) {
      throw new Error('当前客户端不支持上传插件压缩包');
    }
    const response = await this.request(() => this.api.uploadPluginArchive!(file, file.name));
    return {
      archiveName: response.archiveName,
      archiveHash: response.archiveHash,
      ...(response.name ? { name: response.name } : {}),
      ...(response.description ? { description: response.description } : {}),
      plugins: response.plugins,
    };
  }

  async installUploadedPlugins(
    upload: PluginArchiveUpload,
    entryPaths: string[],
  ): Promise<RepositoryInstallResult> {
    const paths = [...new Set((entryPaths ?? []).map((item) => String(item).trim()).filter(Boolean))];
    if (paths.length === 0) {
      return { ok: false, installed: [], errors: ['请选择要安装的插件'] };
    }
    try {
      const byPath = new Map(upload.plugins.map((item) => [item.entryPath, item]));
      const installed: string[] = [];
      const errors: string[] = [];
      const entries = new Map<string, PluginEntry>();
      const existingById = new Map(this.requireState().plugins.map((plugin) => [plugin.id, plugin]));
      const now = new Date().toISOString();

      for (const entryPath of paths) {
        const item = byPath.get(entryPath);
        if (!item) {
          errors.push(`${entryPath}：不在上传压缩包解析结果中`);
          continue;
        }
        try {
          const manifest: PluginManifest | undefined = item.entry
            ? (await this.loader.load(item.entry, { force: true })).manifest
            : item.manifest;
          if (!manifest) {
            errors.push(`${entryPath}：缺少插件清单`);
            continue;
          }
          if (item.id && manifest.id !== item.id) {
            errors.push(`${entryPath}：清单 ID 为 ${manifest.id}，与压缩包声明 ${item.id} 不一致`);
            continue;
          }
          if (isBaseLayerPlugin(manifest.id)) {
            errors.push(`${entryPath}：不能覆盖基础层内置插件 ${manifest.id}`);
            continue;
          }
          const existing = existingById.get(manifest.id);
          const info = mergePluginInfo(pluginInfoFromManifest(manifest), item.info);
          const origin: PluginOrigin = {
            kind: 'upload',
            source: `upload:${upload.archiveName}`,
            path: item.entryPath,
            installedAt: existing?.origin?.installedAt ?? now,
            ...(existing ? { updatedAt: now } : {}),
          };
          entries.set(manifest.id, {
            id: manifest.id,
            enabled: existing?.enabled ?? true,
            source: origin.source,
            ...(item.entry ? { entry: item.entry } : {}),
            ...(item.backend ? { backend: item.backend } : {}),
            manifest,
            ...(info ? { info } : {}),
            origin,
          });
          installed.push(manifest.id);
        } catch (error) {
          errors.push(`${entryPath}：${errorMessage(error)}`);
        }
      }

      if (entries.size > 0) {
        const current = this.requireState().plugins;
        const replaced = current.map((plugin) => entries.get(plugin.id) ?? plugin);
        const existingIds = new Set(current.map((plugin) => plugin.id));
        const appended = [...entries.values()].filter((entry) => !existingIds.has(entry.id));
        const state = await this.request(() => this.api.putPlugins([...replaced, ...appended]));
        this.applyServerState(state);
        if (this.started) await this.syncRuntimes();
        this.notify();
      }
      return { ok: errors.length === 0, installed, errors };
    } catch (error) {
      return { ok: false, installed: [], errors: [errorMessage(error)] };
    }
  }

  async updatePlugin(pluginId: string): Promise<PluginUpdateResult> {
    let entry: PluginEntry;
    try {
      entry = this.requireEntry(pluginId);
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
    const fromVersion = this.versionOf(entry);
    const origin = originOfEntry(entry);
    if (!origin) {
      return { ok: false, id: pluginId, fromVersion, error: '该插件没有可用的安装来源，无法更新' };
    }
    if (origin.kind === 'builtin') {
      return {
        ok: false,
        id: pluginId,
        fromVersion,
        error: '内置插件随核心版本更新，不支持单独更新',
      };
    }
    if (origin.kind === 'upload') {
      return {
        ok: false,
        id: pluginId,
        fromVersion,
        error: '本地上传的插件请通过重新上传压缩包更新',
      };
    }
    try {
      let nextEntry: PluginEntry;
      if (origin.kind === 'url') {
        const mirror = await this.request(() => this.api.mirrorPlugin(origin.source));
        if (!mirror.ok || !mirror.entry) {
          return {
            ok: false,
            id: pluginId,
            fromVersion,
            error: mirror.error ?? '重新拉取插件失败',
          };
        }
        const loaded = await this.loader.load(mirror.entry, { force: true });
        const manifest = loaded.manifest;
        if (manifest.id !== entry.id) {
          return {
            ok: false,
            id: pluginId,
            fromVersion,
            error: `更新包插件 ID 为 ${manifest.id}，与已安装插件 ${entry.id} 不一致`,
          };
        }
        // 单文件的清单字段随新版整体替换；仅保留不由模块声明的附加信息。
        const { license, repository, tags, changelog } = entry.info ?? {};
        const info = mergePluginInfo({ license, repository, tags, changelog }, pluginInfoFromManifest(manifest));
        nextEntry = {
          id: entry.id,
          enabled: entry.enabled,
          source: origin.source,
          entry: mirror.entry,
          manifest,
          ...(info ? { info } : {}),
          origin: { ...origin, updatedAt: new Date().toISOString() },
        };
      } else {
        const source = repositorySourceFor(origin);
        const preview = await this.api.previewRepository(source);
        const target = preview.plugins.find(
          (item) => (origin.path ? item.entryPath === origin.path : false) || item.id === entry.id,
        );
        if (!target) {
          return {
            ok: false,
            id: pluginId,
            fromVersion,
            error: '原安装仓库中已不存在该插件',
          };
        }
        const response = await this.api.installRepositoryPlugins(preview.token, [
          target.entryPath,
        ]);
        const item = response.plugins.find((plugin) => plugin.entryPath === target.entryPath);
        if (!item) {
          return { ok: false, id: pluginId, fromVersion, error: '仓库未返回插件入口' };
        }
        const manifest: PluginManifest = item.entry
          ? (await this.loader.load(item.entry, { force: true })).manifest
          : item.manifest ?? { id: item.id, name: item.info?.name ?? target.info.name ?? item.id,
              version: item.info?.version ?? target.info.version ?? '1.0.0', identifiers: [] };
        if (manifest.id !== entry.id) {
          return {
            ok: false,
            id: pluginId,
            fromVersion,
            error: `更新包插件 ID 为 ${manifest.id}，与已安装插件 ${entry.id} 不一致`,
          };
        }
        const now = new Date().toISOString();
        const info = mergePluginInfo(
          pluginInfoFromManifest(manifest),
          target.info,
          item.info,
        );
        nextEntry = {
          id: entry.id,
          enabled: entry.enabled,
          source,
          ...(item.entry ? { entry: item.entry } : {}),
          ...(item.backend ? { backend: item.backend } : {}),
          manifest,
          ...(info ? { info } : {}),
          origin: {
            ...origin,
            source,
            repo: preview.repository.url,
            ...(preview.repository.ref ? { ref: preview.repository.ref } : {}),
            path: target.entryPath,
            commit: preview.repository.commit,
            installedAt: origin.installedAt ?? now,
            updatedAt: now,
          },
        };
      }
      const state = this.requireState();
      const current = state.plugins.find((plugin) => plugin.id === entry.id);
      if (!current || current.source !== entry.source || current.entry !== entry.entry) {
        return { ok: false, id: pluginId, fromVersion, error: '插件已移除或安装来源已变更，请重新检查后更新' };
      }
      const nextPlugins = state.plugins.map((plugin) =>
        plugin.id === entry.id ? { ...nextEntry, enabled: plugin.enabled } : plugin,
      );
      const applied = await this.request(() => this.api.putPlugins(nextPlugins));
      this.applyServerState(applied);
      if (this.started) await this.syncRuntimes();
      this.notify();
      return {
        ok: true,
        id: entry.id,
        ...(fromVersion ? { fromVersion } : {}),
        ...(nextEntry.manifest?.version ? { toVersion: nextEntry.manifest.version } : {}),
      };
    } catch (error) {
      return { ok: false, id: pluginId, fromVersion, error: errorMessage(error) };
    }
  }

  private versionOf(entry: PluginEntry): string | undefined {
    return (
      this.runtimes.get(entry.id)?.manifest?.version ??
      entry.manifest?.version ??
      entry.info?.version
    );
  }

  async uninstall(pluginId: string): Promise<void> {
    const entry = this.requireEntry(pluginId);
    // 基础层插件固定存在，只允许禁用，不允许卸载。
    if (isBaseLayerPlugin(entry.id)) return;
    await this.removeRuntime(pluginId, 'uninstall');
    const state = await this.request(() => this.api.deletePlugin(entry.id));
    this.applyServerState(state);
    if (this.started) await this.syncRuntimes();
    this.notify();
  }

  // ---------------------------------------------------------------- 插件设置（data.settings）

  getPluginConfig(pluginId: string): PluginConfig {
    const entry = this.serverState?.settings.pluginSettings[pluginId];
    if (!entry || !entry.enabled) return {};
    return { ...entry.data };
  }

  async setPluginConfig(pluginId: string, patch: PluginConfig): Promise<void> {
    const merged: PluginConfig = { ...this.getPluginConfig(pluginId), ...(patch ?? {}) };
    const state = await this.request(() => this.api.putPluginConfig(pluginId, merged));
    this.applyServerState(state);
    this.broadcastSettingsChange();
    const runtime = this.runtimes.get(pluginId);
    if (runtime?.state === 'ready') await runtime.update(this.orderOf(pluginId));
    this.notify();
  }

  async getPluginSecrets(pluginId: string): Promise<PluginConfig> {
    if (!this.api.getPluginSecrets) return {};
    return this.request(() => this.api.getPluginSecrets!(pluginId));
  }

  /** 设置数据只读快照（不含密码）。 */
  getSettingsData(): SettingsDataSnapshot {
    const settings = this.serverState?.settings;
    const pluginSettings: Record<string, PluginSettingsView> = {};
    if (settings) {
      for (const [id, entry] of Object.entries(settings.pluginSettings)) {
        pluginSettings[id] = { enabled: entry.enabled, data: { ...entry.data } };
      }
      return { pluginOrder: [...settings.pluginOrder], pluginSettings };
    }
    return { pluginOrder: [], pluginSettings };
  }

  /** 自身设置项视图。 */
  getOwnSettings(pluginId: string): PluginSettingsView {
    const entry = this.serverState?.settings.pluginSettings[pluginId];
    return { enabled: entry ? entry.enabled : false, data: entry ? { ...entry.data } : {} };
  }

  /** 自身设置是否生效：插件存在、插件启用、设置项启用。 */
  isSettingsEffective(pluginId: string): boolean {
    const state = this.serverState;
    if (!state) return false;
    const plugin = state.plugins.find((entry) => entry.id === pluginId);
    const settingsEntry = state.settings.pluginSettings[pluginId];
    return Boolean(plugin && plugin.enabled && settingsEntry && settingsEntry.enabled);
  }

  /** 插件写入自身设置数据（需 `data.settings` 权限）。 */
  async writeOwnSettings(pluginId: string, patch: PluginConfig): Promise<SettingsWriteResult> {
    const manifest = this.runtimes.get(pluginId)?.manifest ?? this.requireEntry(pluginId).manifest;
    const permissions = manifest?.permissions ?? [];
    if (!permissions.includes(DATA_SETTINGS_PERMISSION)) {
      return { ok: false, reason: 'no-permission' };
    }
    try {
      await this.setPluginConfig(pluginId, patch);
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: 'network', message: errorMessage(error) };
    }
  }

  // -------------------------------------------------- 插件私有数据（data.storage）

  /** 读取插件私有数据；仅返回该插件自身文档。 */
  async readPluginStorage(pluginId: string): Promise<PluginStorageReadResult> {
    try {
      const response = await this.request(() => this.api.getPluginStorage(pluginId));
      return {
        ok: true,
        data: { ...response.data },
        ...(response.updatedAt ? { updatedAt: response.updatedAt } : {}),
      };
    } catch (error) {
      return { ok: false, reason: 'network', message: errorMessage(error) };
    }
  }

  /** 整体写入插件私有数据；不设体积配额，失败时返回网络/权限原因。 */
  async writePluginStorage(
    pluginId: string,
    data: PluginConfig,
  ): Promise<PluginStorageWriteResult> {
    try {
      const response = await this.request(() => this.api.putPluginStorage(pluginId, data));
      return { ok: true, updatedAt: response.updatedAt };
    } catch (error) {
      return { ok: false, reason: 'network', message: errorMessage(error) };
    }
  }

  onSettingsChange(listener: () => void): () => void {
    this.settingsListeners.add(listener);
    return () => {
      this.settingsListeners.delete(listener);
    };
  }

  private broadcastSettingsChange(): void {
    for (const listener of [...this.settingsListeners]) {
      try {
        listener();
      } catch (error) {
        console.error('[startpage] 设置数据订阅者异常', error);
      }
    }
  }

  // ---------------------------------------------------------------- 导航数据

  getNav(): NavData {
    return this.serverState
      ? cloneNavData(this.serverState.nav)
      : cloneNavData(createDefaultNav());
  }

  private async persistNav(next: NavData): Promise<{ ok: boolean; conflict?: boolean; error?: string; details?: string[] }> {
    const base = this.getNav();
    try {
      return await this.request(() => this.api.putNav(next, base));
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const state = await this.request(() => this.api.getState());
        this.commitNav(state.nav);
        return { ok: false, conflict: true, error: '导航数据已更新，请核对后重新保存' };
      }
      throw error;
    }
  }

  /** 系统层写入不受插件权限限制。 */
  async writeNav(nav: NavData): Promise<{ ok: boolean; error?: string }> {
    const validation = validateNavData(nav);
    if (!validation.ok) {
      return { ok: false, error: `导航数据非法：${validation.errors.join('；')}` };
    }
    try {
      const response = await this.persistNav(validation.value);
      if (!response.ok) {
        return { ok: false, error: response.error ?? '导航数据写入失败' };
      }
      this.commitNav(validation.value);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  /** 插件写入：任意已启用且声明 `data.nav` 权限的插件均可协作写入。 */
  async writeNavAs(pluginId: string, next: NavData): Promise<NavWriteResult> {
    const mounters = this.currentConflicts().navMounters;
    const decision = decideNavWrite(pluginId, mounters, next);
    if (!decision.ok) {
      return decision.reason === 'no-permission'
        ? { ok: false, reason: 'no-permission', message: decision.message }
        : { ok: false, reason: 'invalid-data', message: decision.message };
    }
    try {
      const response = await this.persistNav(decision.nav);
      if (!response.ok) {
        return {
          ok: false,
          reason: response.conflict ? 'conflict' : 'network',
          message: response.error ?? response.details?.join('；') ?? '导航数据写入失败',
        };
      }
      this.commitNav(decision.nav);
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: 'network', message: errorMessage(error) };
    }
  }

  /** 插件原子更新导航：基于最新快照执行更新，遇到服务端 409 并发冲突自动重试。 */
  async updateNavAs(
    pluginId: string,
    updater: (current: NavData) => NavData | null | undefined,
  ): Promise<NavWriteResult> {
    const mounters = this.currentConflicts().navMounters;
    if (!mounters.includes(pluginId)) {
      return { ok: false, reason: 'no-permission', message: '未声明 data.nav 权限' };
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const next = updater(this.getNav());
      if (!next) return { ok: true };
      const result = await this.writeNavAs(pluginId, next);
      if (result.ok || result.reason !== 'conflict') return result;
    }
    return { ok: false, reason: 'conflict', message: '导航数据并发冲突，请稍后重试' };
  }

  canWriteNav(pluginId: string): boolean {
    return this.currentConflicts().navMounters.includes(pluginId);
  }

  getNavWriteLockHolder(): string | null {
    return this.currentConflicts().navWriteLockHolder;
  }

  // ------------------------------------------------- 设置页样式令牌（style.settings）

  /** 插件写入设置页样式令牌；非写权持有者被拒绝。 */
  setSettingsStyleTokens(pluginId: string, tokens: Record<string, string>): SettingsStyleResult {
    this.settingsStyle.syncMounters(this.currentConflicts().settingsStyleMounters);
    return this.settingsStyle.set(pluginId, tokens);
  }

  /** 清除插件写入的设置页样式令牌。 */
  clearSettingsStyleTokens(pluginId: string): void {
    this.settingsStyle.clear(pluginId);
  }

  canWriteSettingsStyle(pluginId: string): boolean {
    return this.currentConflicts().settingsStyleMounters.includes(pluginId);
  }

  getSettingsStyleLockHolder(): string | null {
    return this.currentConflicts().settingsStyleWriteLockHolder;
  }

  onNavChange(listener: () => void): () => void {
    this.navListeners.add(listener);
    return () => {
      this.navListeners.delete(listener);
    };
  }

  /** 持久化成功后提交本地状态、广播订阅者并刷新插件。 */
  private commitNav(nav: NavData): void {
    if (this.serverState) this.serverState.nav = cloneNavData(nav);
    this.rememberNav();
    for (const listener of [...this.navListeners]) {
      try {
        listener();
      } catch (error) {
        console.error('[startpage] 导航订阅者异常', error);
      }
    }
    this.scheduleUpdateAll();
    this.notify();
  }

  private scheduleUpdateAll(): void {
    if (this.updateAllScheduled) return;
    this.updateAllScheduled = true;
    Promise.resolve()
      .then(async () => {
        this.updateAllScheduled = false;
        for (const [id, runtime] of [...this.runtimes]) {
          if (runtime.state !== 'ready') continue;
          try {
            await runtime.update(this.orderOf(id));
          } catch (error) {
            console.error(`[startpage] 插件更新失败（${id}）`, error);
          }
        }
      })
      .catch((error: unknown) => {
        this.updateAllScheduled = false;
        console.error('[startpage] 批量更新插件失败', error);
      });
  }

  async exportConfig(): Promise<GlobalConfigPackage> {
    return this.request(() => this.api.exportConfig());
  }

  async importConfig(pkg: unknown, mode: ImportMode): Promise<ImportResult> {
    try {
      const result = await this.request(() =>
        this.api.importConfig(pkg as GlobalConfigPackage, mode),
      );
      if (result.ok) {
        const state = await this.request(() => this.api.getState());
        this.applyServerState(state);
        if (this.started) await this.syncRuntimes();
        await this.resumeIfFatal();
        this.notify();
      }
      return result;
    } catch (error) {
      return {
        ok: false,
        mode,
        missingPlugins: [],
        warnings: [],
        error: errorMessage(error),
      };
    }
  }

  async setPluginSettingsEnabled(pluginId: string, enabled: boolean): Promise<void> {
    const state = await this.request(() => this.api.patchPluginSettings(pluginId, { enabled }));
    this.applyServerState(state);
    this.broadcastSettingsChange();
    const runtime = this.runtimes.get(pluginId);
    if (runtime?.state === 'ready') await runtime.update(this.orderOf(pluginId));
    this.notify();
  }

  async setPluginSettingsData(pluginId: string, data: PluginConfig, secrets?: PluginConfig): Promise<void> {
    const state = await this.request(() => this.api.putPluginConfig(pluginId, data, secrets));
    this.applyServerState(state);
    this.broadcastSettingsChange();
    const runtime = this.runtimes.get(pluginId);
    if (runtime?.state === 'ready') await runtime.update(this.orderOf(pluginId));
    this.notify();
  }

  async deletePluginSettings(pluginId: string): Promise<void> {
    const state = await this.request(() => this.api.deletePluginSettings(pluginId));
    this.applyServerState(state);
    this.broadcastSettingsChange();
    this.notify();
  }

  async exportSettings(): Promise<SettingsPackage> {
    return this.request(() => this.api.exportSettings());
  }

  async importSettings(pkg: unknown): Promise<ImportResult> {
    try {
      const result = await this.request(() => this.api.importSettings(pkg));
      if (result.ok) {
        const state = await this.request(() => this.api.getState());
        this.applyServerState(state);
        if (this.started) await this.syncRuntimes();
        await this.resumeIfFatal();
        this.notify();
      }
      return result;
    } catch (error) {
      return {
        ok: false,
        mode: 'settings',
        missingPlugins: [],
        warnings: [],
        error: errorMessage(error),
      };
    }
  }

  async exportNav(): Promise<NavPackage> {
    return this.request(() => this.api.exportNav());
  }

  async importNav(pkg: unknown): Promise<ImportResult> {
    try {
      const result = await this.request(() => this.api.importNav(pkg));
      if (result.ok) {
        const state = await this.request(() => this.api.getState());
        this.applyServerState(state);
        if (this.started) await this.syncRuntimes();
        await this.resumeIfFatal();
        this.notify();
      }
      return result;
    } catch (error) {
      return {
        ok: false,
        mode: 'nav',
        missingPlugins: [],
        warnings: [],
        error: errorMessage(error),
      };
    }
  }

  async resetToDefault(): Promise<void> {
    const state = await this.request(() => this.api.resetConfig());
    this.applyServerState(state);
    if (this.started) await this.syncRuntimes();
    await this.resumeIfFatal();
    this.notify();
  }

  /** fatal 状态下的一次性恢复：系统层恢复操作成功后尝试重新启动。 */
  private async resumeIfFatal(): Promise<void> {
    if (this.phase !== 'fatal') return;
    this.started = false;
    try {
      await this.start();
    } catch {
      // start 内部已记录 fatal 原因。
    }
  }

  // ---------------------------------------------------------------- 安全模式

  isSafeMode(): boolean {
    return this.safeMode;
  }

  async setSafeMode(enabled: boolean): Promise<void> {
    this.safeMode = enabled;
    try {
      if (enabled) this.storage?.setItem(SAFE_MODE_STORAGE_KEY, '1');
      else this.storage?.removeItem(SAFE_MODE_STORAGE_KEY);
    } catch (error) {
      console.warn('[startpage] 安全模式标记持久化失败', error);
    }
    this.notify();
    if (this.started) await this.syncRuntimes();
    this.notify();
  }

  // ---------------------------------------------------------------- 系统层与主题

  openSettings(panel?: SettingsPanelId, options?: OpenSettingsOptions): void {
    if (!this.systemLayer) {
      console.warn('[startpage] 系统层尚未挂载，无法打开设置面板');
      return;
    }
    try {
      this.systemLayer.open(panel, options);
    } catch (error) {
      console.error('[startpage] 打开设置面板失败', error);
    }
  }

  syncPluginActions(pluginId: string, actions: RuntimePluginAction[]): void {
    if (actions.length === 0) this.runtimeActions.delete(pluginId);
    else this.runtimeActions.set(pluginId, [...actions]);
    this.notify();
  }

  async invokePluginAction(
    pluginId: string,
    invocation: PluginActionInvocation,
    specOverride?: PluginActionSpec,
  ): Promise<PluginActionResult> {
    const entry = this.serverState?.plugins.find((plugin) => plugin.id === pluginId);
    const runtime = this.runtimes.get(pluginId);
    const manifest = runtime?.manifest ?? entry?.manifest;
    const spec =
      specOverride ??
      this.mergedActionsFor(pluginId, manifest).find((item) => item.id === invocation.actionId) ??
      this.settingsActionsFor(pluginId, manifest).find((item) => item.id === invocation.actionId);

    const dynamic = runtime?.getRuntimeAction(invocation.actionId);
    let result: PluginActionResult;
    try {
      if (dynamic?.onClick) {
        result = (await runtime!.invokeAction(invocation)) ?? { ok: true };
      } else if (spec?.openUrl) {
        if (!isSafeHref(spec.openUrl)) {
          return { ok: false, tone: 'error', message: '链接协议不受支持' };
        }
        if (typeof window !== 'undefined' && typeof window.open === 'function') {
          window.open(spec.openUrl, '_blank', 'noopener,noreferrer');
        }
        result = { ok: true };
      } else if (spec?.openSettings !== undefined) {
        if (spec.openSettings === true) {
          this.openSettings('plugin-settings', { pluginId });
        } else if (typeof spec.openSettings === 'string') {
          this.openSettings(
            spec.openSettings,
            spec.openSettings === 'plugin-settings' ? { pluginId } : undefined,
          );
        }
        result = { ok: true };
      } else if (spec?.backendRoute) {
        const method = (spec.method ?? 'POST').toUpperCase();
        const routePath = spec.backendRoute.replace(/^\/+/, '');
        const url = `/api/plugins/${encodeURIComponent(pluginId)}/backend/${routePath}`;
        const fetchFn = this.fetchImpl ?? globalThis.fetch;
        if (typeof fetchFn !== 'function') {
          return { ok: false, tone: 'error', message: '当前环境不支持网络请求' };
        }
        const init: RequestInit = {
          method,
          credentials: 'same-origin',
        };
        if (method !== 'GET' && method !== 'HEAD') {
          init.headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
          init.body = JSON.stringify(invocation);
        } else {
          init.headers = { Accept: 'application/json' };
        }
        const response = await fetchFn(url, init);
        const text = await response.text();
        let parsed: unknown;
        if (text.trim()) {
          try {
            parsed = JSON.parse(text) as unknown;
          } catch {
            parsed = text;
          }
        }
        if (isRecord(parsed)) {
          result = {
            ok: response.ok && (typeof parsed.ok === 'boolean' ? parsed.ok : true),
            ...(typeof parsed.message === 'string'
              ? { message: parsed.message }
              : typeof parsed.error === 'string'
                ? { message: parsed.error }
                : {}),
            ...(typeof parsed.tone === 'string'
              ? { tone: parsed.tone as PluginActionResult['tone'] }
              : !response.ok
                ? { tone: 'error' as const }
                : {}),
            ...(isRecord(parsed.patch) ? { patch: parsed.patch as PluginConfig } : {}),
            ...(parsed.refresh === true ? { refresh: true } : {}),
            ...(parsed.closeSettings === true ? { closeSettings: true } : {}),
          };
        } else {
          result = {
            ok: response.ok,
            ...(typeof parsed === 'string' && parsed.trim()
              ? { message: parsed.trim() }
              : !response.ok
                ? { message: `请求失败（HTTP ${response.status}）` }
                : {}),
            ...(!response.ok ? { tone: 'error' as const } : {}),
          };
        }
      } else if (runtime?.hasActionHandler(invocation.actionId)) {
        result = (await runtime.invokeAction(invocation)) ?? { ok: true };
      } else if (entry?.backend && this.api.invokePluginAction) {
        result = await this.request(() => this.api.invokePluginAction!(pluginId, invocation));
      } else {
        return { ok: false, tone: 'warn', message: '插件未实现该动作处理器' };
      }
    } catch (error) {
      return { ok: false, tone: 'error', message: errorMessage(error) };
    }

    if (spec?.closeSettingsAfter || result.closeSettings) {
      this.closeSettings();
    }
    if (result.refresh) {
      try {
        const state = await this.request(() => this.api.getState());
        this.applyServerState(state);
        if (this.started) await this.syncRuntimes();
        this.notify();
      } catch (error) {
        console.warn('[startpage] 动作执行后刷新状态失败', error);
      }
    }
    return result;
  }

  closeSettings(): void {
    try {
      this.systemLayer?.close();
    } catch (error) {
      console.error('[startpage] 关闭设置面板失败', error);
    }
  }

  /** 启动入口挂载系统层后回填句柄，`ctx.openSettings` 才能生效。 */
  attachSystemLayer(handle: SystemLayerHandle): void {
    this.systemLayer = handle;
  }

  hasSystemLayer(): boolean {
    return this.systemLayer !== null;
  }

  detachSystemLayer(): void {
    this.systemLayer = null;
  }

  getTheme(): ThemeName {
    return this.theme.get();
  }

  setTheme(theme: ThemeName): void {
    this.theme.set(theme);
    this.notify();
  }

  onThemeChange(listener: (theme: ThemeName) => void): () => void {
    return this.theme.onChange(listener);
  }

  // ---------------------------------------------------------------- 运行时环境

  getConfig(pluginId: string): PluginConfig {
    return this.getPluginConfig(pluginId);
  }

  async saveConfig(pluginId: string, patch: PluginConfig): Promise<void> {
    if (this.serverState?.settings.pluginSettings[pluginId]?.enabled === false) {
      throw new Error('插件设置已禁用，请先启用设置');
    }
    await this.setPluginConfig(pluginId, patch);
  }

  private asRuntimeEnvironment(): RuntimeEnvironment {
    return this;
  }

  private activeEntries(): PluginEntry[] {
    if (this.phase === 'auth-required') {
      const builtinLogin = createDefaultPlugins().filter(entry => this.identifiersFor(entry).includes('login'));
      if (this.safeMode) return builtinLogin.slice(-1);
      const candidates = this.auth.loginPlugins ?? builtinLogin;
      const active = candidates.filter(entry => shouldLoadPlugin(entry, false)).slice(-1);
      return active.length > 0 ? active : builtinLogin.slice(-1);
    }
    return (this.serverState?.plugins ?? []).filter(entry => entry.entry && shouldLoadPlugin(entry, this.safeMode) &&
      !this.identifiersFor(entry).includes('login'));
  }

  submitLogin(runtime: PluginRuntime, raw: unknown): void {
    if (!isRecord(raw) || typeof raw.password !== 'string' || typeof raw.respond !== 'function') return;
    const { password, respond } = raw as unknown as LoginSubmission;
    if (this.phase !== 'auth-required' || this.runtimes.get(runtime.id) !== runtime || runtime.state !== 'ready' ||
        this.activeEntries()[0]?.id !== runtime.id) {
      respond({ ok: false, error: '当前插件不是生效的登录入口' });
      return;
    }
    void this.login(password).then(async result => {
      try { respond(result); } finally { if (result.ok) await this.start(); }
    }).catch(error => console.error('[startpage] 登录后启动失败', error));
  }

  private async syncRuntimes(depth = 0): Promise<void> {
    const generation = this.authGeneration;
    const active = this.activeEntries();
    const activeIds = new Set(active.map((entry) => entry.id));

    // 卸载禁用 / 安全模式过滤 / 入口变化的运行时。
    for (const [id, runtime] of [...this.runtimes]) {
      const entry = active.find((plugin) => plugin.id === id);
      const stillActive = Boolean(entry && activeIds.has(id) && runtime.entry === entry.entry);
      if (stillActive) continue;
      await this.removeRuntime(id, entry && activeIds.has(id) ? 'reload' : 'disable');
    }

    if (generation !== this.authGeneration) return;
    const tasks: Promise<void>[] = [];
    active.forEach((entry, order) => {
      const existing = this.runtimes.get(entry.id);
      if (existing) {
        const layer = this.layers.getOrCreate(entry.id);
        existing.attachLayer(layer);
        tasks.push(existing.update(order));
        return;
      }
      const runtime = new PluginRuntime(
        this.asRuntimeEnvironment(),
        entry.id,
        entry.entry,
        this.loader,
      );
      this.runtimes.set(entry.id, runtime);
      const layer = this.layers.getOrCreate(entry.id);
      tasks.push(runtime.loadAndMount(layer, order, { manifestHint: entry.manifest,
        requiredIdentifier: this.phase === 'auth-required' ? 'login' : undefined }));
    });

    this.layers.retain(activeIds);
    this.layers.applyOrder(active.map((entry) => entry.id));
    await Promise.allSettled(tasks);
    if (generation !== this.authGeneration) return;
    this.notify();

    // 装载过程中配置可能再次变化（例如快速禁用 / 排序），以当前状态为准再对齐一次。
    if (depth < 2) {
      const desired = this.activeEntries()
        .map((entry) => entry.id)
        .sort()
        .join('|');
      const actual = [...this.runtimes.keys()].sort().join('|');
      if (desired !== actual) await this.syncRuntimes(depth + 1);
    }
  }

  private async removeRuntime(pluginId: string, reason: PluginUnmountReason): Promise<void> {
    const runtime = this.runtimes.get(pluginId);
    this.runtimes.delete(pluginId);
    this.runtimeActions.delete(pluginId);
    if (runtime) await runtime.unmount(reason);
    // 卸载后清除该插件写入的设置页样式令牌，恢复主题默认外观。
    this.settingsStyle.clear(pluginId);
    this.layers.remove(pluginId);
  }

  toast(message: string, tone?: 'info' | 'success' | 'warn' | 'error'): void {
    this.toasts.show(message, tone ?? 'info');
  }

  disablePlugin(pluginId: string): void {
    void this.setEnabled(pluginId, false).catch((error: unknown) => {
      console.error(`[startpage] 禁用插件失败（${pluginId}）`, error);
      this.toast(`禁用插件失败：${errorMessage(error)}`, 'error');
    });
  }

  uninstallPlugin(pluginId: string): void {
    void this.uninstall(pluginId).catch((error: unknown) => {
      console.error(`[startpage] 卸载插件失败（${pluginId}）`, error);
      this.toast(`卸载插件失败：${errorMessage(error)}`, 'error');
    });
  }

  notifyState(): void {
    if (this.removePreview) {
      const nav = this.runtimes.get('builtin-nav');
      if (nav && nav.state !== 'idle' && nav.state !== 'loading') this.dismissPreview();
    }
    this.notify();
  }

  // ---------------------------------------------------------------- 销毁

  destroy(): void {
    this.dismissPreview();
    ++this.authGeneration;
    void this.teardownRuntimes();
    this.toasts.dispose();
    try {
      this.systemLayer?.destroy();
    } catch (error) {
      console.error('[startpage] 系统层销毁失败', error);
    }
    this.systemLayer = null;
    this.listeners.clear();
    this.navListeners.clear();
    this.bus.clear();
  }
}

/** 创建核心宿主。 */
export function createStartpageHost(options: StartpageHostOptions): StartpageHostRuntime {
  return new StartpageHostRuntime(options);
}

/** 创建同源 HTTP 客户端与宿主，供启动入口一次性装配。 */
export function createHostFromBrowser(options: {
  root?: HTMLElement;
  document?: Document;
  fetchImpl?: typeof fetch;
  storage?: Storage | null;
} = {}): StartpageHostRuntime {
  const api = new HttpStartpageApi({ fetchImpl: options.fetchImpl });
  const host = new StartpageHostRuntime({
    api,
    ...(options.root ? { root: options.root } : {}),
    ...(options.document ? { document: options.document } : {}),
    ...(options.storage !== undefined ? { storage: options.storage } : {}),
  });
  api.setUnauthorizedHandler(() => host.handleUnauthorized());
  return host;
}
